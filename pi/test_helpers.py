import io
import os
import sys
import wave
import numpy as np
import requests
import sounddevice as sd
from dotenv import load_dotenv
from bobby_engine import (
    TARGET_RATE,
    parse_wit_response,
    pick_input_rate,
    resample_int16,
    safe_play_pcm,
)

load_dotenv(os.path.expanduser("~/bobby/.env"))


def test_speaker():
    print("🔊 Playing 3-note startup chime on Raspberry Pi speakers...", flush=True)
    sr = 24000
    notes = [523.25, 659.25, 783.99]
    parts = []
    for f in notes:
        t = np.linspace(0, 0.16, int(sr * 0.16), False)
        parts.append(0.28 * np.sin(2 * np.pi * f * t) * np.exp(-6 * t))
    pcm = np.clip(np.concatenate(parts) * 32767.0, -32768, 32767).astype(np.int16)
    safe_play_pcm(pcm, sr)
    print("✅ Speaker chime finished! Did you hear 3 ascending tones from the 7-inch screen?", flush=True)


def test_mic():
    rate = pick_input_rate()
    print(f"🎙️  Testing USB microphone at {rate}Hz for 3 seconds... Say something!", flush=True)
    rec = sd.rec(int(3 * rate), samplerate=rate, channels=1, dtype="int16")
    sd.wait()
    samples = rec.flatten().astype(np.float32)
    peak = float(np.max(np.abs(samples)))
    rms = float(np.sqrt(np.mean(samples ** 2)))
    print(f"   Peak amplitude: {peak:.0f} / 32767  |  Average RMS: {rms:.0f}", flush=True)
    if peak < 150:
        print("⚠️  Very quiet signal detected—check that your USB mic is plugged in and not muted.", flush=True)
    else:
        print("✅ USB microphone is picking up audio loud and clear!", flush=True)


def test_wit():
    token = os.getenv("WIT_AI_TOKEN", "").strip()
    if not token:
        print("❌ WIT_AI_TOKEN is missing in ~/bobby/.env. Sync keys in Mission 3 first.", flush=True)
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
    from google import genai
    from google.genai import types

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        print("❌ GEMINI_API_KEY is missing in ~/bobby/.env. Sync keys in Mission 3 first.", flush=True)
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
    api_key = os.getenv("ELEVENLABS_API_KEY", "").strip()
    voice_id = os.getenv("ELEVENLABS_VOICE_ID", "JBFqnCBsd6RMkjVDRZzb").strip() or "JBFqnCBsd6RMkjVDRZzb"
    if not api_key:
        print("❌ ELEVENLABS_API_KEY is missing in ~/bobby/.env. Sync keys in Mission 3 first.", flush=True)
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
