import io
import math
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import wave


def _load_env():
    env_path = os.path.expanduser("~/bobby/.env")
    try:
        from dotenv import load_dotenv
        load_dotenv(env_path)
    except ImportError:
        if os.path.isfile(env_path):
            with open(env_path, "r", encoding="utf-8") as f:
                for line in f:
                    s = line.strip()
                    if not s or s.startswith("#") or "=" not in s:
                        continue
                    k, v = s.split("=", 1)
                    os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def _build_chime_wav_bytes(sample_rate=48000) -> bytes:
    """Build a crisp 3-note ascending startup chime using pure Python stdlib (zero pip deps!)."""
    notes = [523.25, 659.25, 783.99]
    dur = 0.18
    n_samples = int(sample_rate * dur)
    frames = bytearray()
    for freq in notes:
        for i in range(n_samples):
            t = i / sample_rate
            val = 0.32 * math.sin(2.0 * math.pi * freq * t) * math.exp(-5.5 * t)
            pcm = max(-32768, min(32767, int(val * 32767.0)))
            frames.extend(struct.pack("<h", pcm))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(frames))
    return buf.getvalue()


def test_speaker():
    _load_env()
    print("🔊 Playing 3-note startup chime on Raspberry Pi speakers...", flush=True)
    # Prefer sounddevice if Slide 7 AI venv is already installed; otherwise use paplay/aplay directly!
    try:
        import numpy as np
        from bobby_engine import safe_play_pcm

        sr = 24000
        notes = [523.25, 659.25, 783.99]
        parts = []
        for f in notes:
            t = np.linspace(0, 0.16, int(sr * 0.16), False)
            parts.append(0.28 * np.sin(2 * np.pi * f * t) * np.exp(-6 * t))
        pcm = np.clip(np.concatenate(parts) * 32767.0, -32768, 32767).astype(np.int16)
        safe_play_pcm(pcm, sr)
        print("✅ Speaker chime finished! Did you hear 3 ascending tones from the 7-inch screen?", flush=True)
        return
    except (ImportError, OSError):
        pass

    wav_bytes = _build_chime_wav_bytes(48000)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
        tf.write(wav_bytes)
        tmp_path = tf.name

    try:
        env = dict(os.environ)
        env.setdefault("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")
        players = []
        if shutil.which("paplay"):
            players.append(["paplay", tmp_path])
        if shutil.which("aplay"):
            players.append(["aplay", "-q", tmp_path])
            players.append(["aplay", "-q", "-D", "plughw:0,0", tmp_path])

        if not players:
            print("❌ No audio player (paplay/aplay) found. Run Step 1 (Install Audio Drivers) first!", flush=True)
            sys.exit(1)

        last_err = ""
        for cmd in players:
            res = subprocess.run(cmd, capture_output=True, text=True, env=env)
            if res.returncode == 0:
                print(f"✅ Speaker chime finished via {cmd[0]}! Did you hear 3 ascending tones from the 7-inch screen?", flush=True)
                return
            last_err = (res.stderr or res.stdout or f"exit {res.returncode}").strip()

        print(f"❌ Could not play audio on default output: {last_err}", flush=True)
        sys.exit(1)
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


def _discover_alsa_capture_devices():
    """Parse `arecord -l` to find ALSA plughw:card,dev targets, prioritizing USB mics."""
    import re

    devices = []
    try:
        res = subprocess.run(["arecord", "-l"], capture_output=True, text=True)
        for line in (res.stdout or "").splitlines():
            m = re.match(r"^card\s+(\d+):\s+([^,]+),\s+device\s+(\d+):\s+(.+)$", line.strip())
            if m:
                card, card_name, dev, dev_name = m.group(1), m.group(2).strip(), m.group(3), m.group(4).strip()
                label = f"{card_name} — {dev_name}"
                is_usb = "usb" in label.lower() or "mic" in label.lower() or "pnp" in label.lower()
                devices.append((0 if is_usb else 1, f"plughw:{card},{dev}", label))
    except Exception:
        pass
    devices.sort(key=lambda x: x[0])
    return [(dev_id, label) for _, dev_id, label in devices]


def test_mic():
    _load_env()
    try:
        import numpy as np
        import sounddevice as sd
        from bobby_engine import pick_input_rate

        rate = pick_input_rate()
        print(f"🎙️  Testing USB microphone at {rate}Hz for 3 seconds... Say something!", flush=True)
        rec = sd.rec(int(3 * rate), samplerate=rate, channels=1, dtype="int16")
        sd.wait()
        samples = rec.flatten().astype(np.float32)
        peak = float(np.max(np.abs(samples)))
        rms = float(np.sqrt(np.mean(samples ** 2)))
    except (ImportError, OSError):
        if not shutil.which("arecord") and not shutil.which("pw-record") and not shutil.which("parecord"):
            print("❌ arecord not found and Python audio libs not installed yet. Run Slide 7 first!", flush=True)
            sys.exit(1)

        env = dict(os.environ)
        env.setdefault("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")
        alsa_devs = _discover_alsa_capture_devices()
        if alsa_devs:
            print(f"🔎 Detected mic hardware: {alsa_devs[0][1]} ({alsa_devs[0][0]})", flush=True)
        print("🎙️  Testing USB microphone for 3 seconds... Say something!", flush=True)

        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
            tmp_path = tf.name
        try:
            recorded = False
            used_desc = ""
            last_err = ""

            # 1) Try discovered ALSA hardware capture devices directly (bypasses broken default asym capture slave!)
            for dev_id, label in alsa_devs:
                for rate in (16000, 48000, 44100):
                    res = subprocess.run(
                        ["arecord", "-q", "-D", dev_id, "-d", "3", "-f", "S16_LE", "-r", str(rate), "-c", "1", tmp_path],
                        capture_output=True,
                        text=True,
                        env=env,
                    )
                    if res.returncode == 0 and os.path.getsize(tmp_path) > 100:
                        recorded = True
                        used_desc = f"{label} ({dev_id} @ {rate}Hz)"
                        break
                    last_err = (res.stderr or res.stdout or f"exit {res.returncode}").strip()
                if recorded:
                    break

            # 2) Fallback: PipeWire / PulseAudio default mic capture
            if not recorded and shutil.which("parecord"):
                res = subprocess.run(
                    ["timeout", "3.5", "parecord", "--file-format=wav", "--rate=16000", "--channels=1", tmp_path],
                    capture_output=True,
                    text=True,
                    env=env,
                )
                if os.path.isfile(tmp_path) and os.path.getsize(tmp_path) > 100:
                    recorded = True
                    used_desc = "PulseAudio/PipeWire default mic"

            # 3) Final fallback: bare ALSA default
            if not recorded and shutil.which("arecord"):
                for rate in (16000, 48000, 44100):
                    res = subprocess.run(
                        ["arecord", "-q", "-d", "3", "-f", "S16_LE", "-r", str(rate), "-c", "1", tmp_path],
                        capture_output=True,
                        text=True,
                        env=env,
                    )
                    if res.returncode == 0 and os.path.getsize(tmp_path) > 100:
                        recorded = True
                        used_desc = f"ALSA default @ {rate}Hz"
                        break
                    last_err = (res.stderr or res.stdout or f"exit {res.returncode}").strip()

            if not recorded:
                if not alsa_devs:
                    print("❌ No USB microphone detected by Linux (`arecord -l` is empty).", flush=True)
                    print("🔎 Running USB & audio diagnostics on Pi...", flush=True)
                    for label, dcmd in [
                        ("groups", ["id"]),
                        ("lsusb", ["lsusb"]),
                        ("/proc/asound/cards", ["cat", "/proc/asound/cards"]),
                        ("arecord -l", ["arecord", "-l"]),
                    ]:
                        try:
                            dr = subprocess.run(dcmd, capture_output=True, text=True, env=env)
                            out_txt = (dr.stdout or dr.stderr or "(empty)").strip()
                            print(f"--- {label} ---\n{out_txt}", flush=True)
                        except Exception as ex:
                            print(f"--- {label} --- (error: {ex})", flush=True)
                    print("💡 Tip: If the mic LED is ON but missing from `lsusb`, it's usually plugged into a power-only port (like the display's power port) or using a charge-only USB cable (no data wires)!", flush=True)
                else:
                    print(f"❌ Could not record from USB mic: {last_err}", flush=True)
                sys.exit(1)

            print(f"   Captured via: {used_desc}", flush=True)
            with wave.open(tmp_path, "rb") as wf:
                raw = wf.readframes(wf.getnframes())
            count = len(raw) // 2
            if count == 0:
                peak, rms = 0.0, 0.0
            else:
                vals = struct.unpack(f"<{count}h", raw)
                peak = float(max(abs(v) for v in vals))
                rms = math.sqrt(sum(v * v for v in vals) / count)
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

    print(f"   Peak amplitude: {peak:.0f} / 32767  |  Average RMS: {rms:.0f}", flush=True)
    if peak < 150:
        print("⚠️  Very quiet signal detected—check that your USB mic is plugged in and not muted.", flush=True)
    else:
        print("✅ USB microphone is picking up audio loud and clear!", flush=True)


def test_wit():
    _load_env()
    import requests
    import sounddevice as sd
    from bobby_engine import TARGET_RATE, parse_wit_response, pick_input_rate, resample_int16

    token = os.getenv("WIT_AI_TOKEN", "").strip()
    if not token:
        print("❌ WIT_AI_TOKEN is missing in ~/bobby/.env. Sync keys in Slide 8 first.", flush=True)
        sys.exit(1)
    rate = pick_input_rate()
    print(f"🎙️  Speak a sentence to your Pi for 4 seconds (recording at {rate}Hz)...", flush=True)
    rec = sd.rec(int(4 * rate), samplerate=rate, channels=1, dtype="int16")
    sd.wait()
    pcm16 = resample_int16(rec.flatten(), rate, TARGET_RATE)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(TARGET_RATE)
        wf.writeframes(pcm16.tobytes())
    print("☁️  Sending audio to Wit.ai...", flush=True)
    resp = requests.post(
        "https://api.wit.ai/speech?v=20240304",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "audio/wav"},
        data=buf.getvalue(),
        timeout=25,
    )
    resp.raise_for_status()
    transcript = parse_wit_response(resp.text).strip()
    if transcript:
        print(f'✅ Wit.ai heard: "{transcript}"', flush=True)
    else:
        print("⚠️  Wit.ai returned an empty transcript. Try speaking louder/closer to the mic.", flush=True)


def test_gemini(prompt: str):
    _load_env()
    from google import genai
    from google.genai import types

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        print("❌ GEMINI_API_KEY is missing in ~/bobby/.env. Sync keys in Slide 8 first.", flush=True)
        sys.exit(1)
    model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
    persona = os.getenv("BOBBY_PERSONA", "You are Bobby, a fun robot sidekick.")
    print(f"🧠 Asking Gemini ({model}): {prompt}", flush=True)
    client = genai.Client(api_key=api_key)
    resp = client.models.generate_content(
        model=model,
        contents=prompt,
        config=types.GenerateContentConfig(system_instruction=persona, temperature=0.8),
    )
    print(f"✅ Bobby says: {resp.text.strip()}", flush=True)


def test_tts(text: str):
    _load_env()
    import numpy as np
    import requests
    from bobby_engine import safe_play_pcm

    api_key = os.getenv("ELEVENLABS_API_KEY", "").strip()
    voice_id = os.getenv("ELEVENLABS_VOICE_ID", "JBFqnCBsd6RMkjVDRZzb").strip() or "JBFqnCBsd6RMkjVDRZzb"
    if not api_key:
        print("❌ ELEVENLABS_API_KEY is missing in ~/bobby/.env. Sync keys in Slide 8 first.", flush=True)
        sys.exit(1)
    print(f"🗣️  Synthesizing with ElevenLabs (voice {voice_id})...", flush=True)
    url = f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=pcm_24000"
    resp = requests.post(
        url,
        headers={"xi-api-key": api_key, "Content-Type": "application/json"},
        json={"text": text, "model_id": "eleven_flash_v2_5"},
        timeout=30,
    )
    resp.raise_for_status()
    pcm = np.frombuffer(resp.content, dtype=np.int16)
    safe_play_pcm(pcm, 24000)
    print("✅ ElevenLabs voice playback complete on Pi speakers!", flush=True)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    arg = " ".join(sys.argv[2:]) if len(sys.argv) > 2 else ""
    if cmd == "--test-speaker":
        test_speaker()
    elif cmd == "--test-mic":
        test_mic()
    elif cmd == "--test-wit":
        test_wit()
    elif cmd == "--test-gemini":
        test_gemini(arg or "Introduce yourself in 2 fun sentences!")
    elif cmd == "--test-tts":
        test_tts(arg or "Systems online! Hey, I am Bobby, ready for launch!")
    else:
        print("Usage: test_helpers.py [--test-speaker|--test-mic|--test-wit|--test-gemini PROMPT|--test-tts TEXT]")
        sys.exit(1)
