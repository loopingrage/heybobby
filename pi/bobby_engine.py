import io
import json
import os
import threading
import time
import uuid
import wave
import numpy as np
import requests
import sounddevice as sd
from dotenv import load_dotenv
from google import genai
from google.genai import types

load_dotenv(os.path.expanduser("~/bobby/.env"))

TARGET_RATE = 16000
CHUNK_SAMPLES = 1280  # 80ms @ 16kHz (required by openWakeWord)
DATA_DIR = os.path.expanduser("~/bobby/data")
CARDS_PATH = os.path.join(DATA_DIR, "cards.json")

DEFAULT_CARDS = {
    "alarms": [
        {"id": "alm-1", "time": "07:15", "label": "Wake Up for School", "enabled": True},
        {"id": "alm-2", "time": "20:30", "label": "Wind Down / Pack Bag", "enabled": False},
    ],
    "timers": [],
    "homework": [
        {"id": "hw-1", "title": "Fractions & Ratios Worksheet", "subject": "Math", "due": "Tomorrow", "done": False},
        {"id": "hw-2", "title": "Solar System Slide Deck", "subject": "Science", "due": "Friday", "done": False},
    ],
    "reminders": [
        {"id": "rem-1", "text": "Plug in USB mic & test 'Hey Bobby'", "time_hint": "Today", "done": False},
        {"id": "rem-2", "text": "Bring gym shoes for PE", "time_hint": "Tomorrow AM", "done": False},
    ],
}


class CardStore:
    """Thread-safe JSON persistence for Bobby-Dex modular cards (alarms, timers, homework, reminders)."""

    def __init__(self, path=CARDS_PATH, on_change=None):
        self.path = path
        self.on_change = on_change
        self._lock = threading.Lock()
        self._data = self._load()

    def _load(self):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        if os.path.exists(self.path):
            try:
                with open(self.path, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                for key in ("alarms", "timers", "homework", "reminders"):
                    loaded.setdefault(key, [])
                return loaded
            except Exception as e:
                print(f"[CardStore] Load warning, using defaults: {e}", flush=True)
        data = json.loads(json.dumps(DEFAULT_CARDS))
        self._save_unlocked(data)
        return data

    def _save_unlocked(self, data):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
        os.replace(tmp, self.path)

    def _notify(self):
        if self.on_change:
            self.on_change(self.snapshot())

    def snapshot(self):
        with self._lock:
            now = time.time()
            # Prune expired timers older than 30s past zero
            self._data["timers"] = [t for t in self._data.get("timers", []) if t.get("end_ts", 0) > now - 30]
            return json.loads(json.dumps(self._data))

    def add_homework(self, title: str, subject="General", due="Soon"):
        item = {
            "id": f"hw-{uuid.uuid4().hex[:6]}",
            "title": title.strip(),
            "subject": (subject or "General").strip(),
            "due": (due or "Soon").strip(),
            "done": False,
        }
        with self._lock:
            self._data["homework"].insert(0, item)
            self._save_unlocked(self._data)
        self._notify()
        return item

    def toggle_homework(self, item_id: str):
        with self._lock:
            for item in self._data["homework"]:
                if item["id"] == item_id:
                    item["done"] = not item["done"]
                    break
            self._save_unlocked(self._data)
        self._notify()

    def delete_homework(self, item_id: str):
        with self._lock:
            self._data["homework"] = [i for i in self._data["homework"] if i["id"] != item_id]
            self._save_unlocked(self._data)
        self._notify()

    def add_reminder(self, text: str, time_hint="Today"):
        item = {
            "id": f"rem-{uuid.uuid4().hex[:6]}",
            "text": text.strip(),
            "time_hint": (time_hint or "Today").strip(),
            "done": False,
        }
        with self._lock:
            self._data["reminders"].insert(0, item)
            self._save_unlocked(self._data)
        self._notify()
        return item

    def toggle_reminder(self, item_id: str):
        with self._lock:
            for item in self._data["reminders"]:
                if item["id"] == item_id:
                    item["done"] = not item["done"]
                    break
            self._save_unlocked(self._data)
        self._notify()

    def delete_reminder(self, item_id: str):
        with self._lock:
            self._data["reminders"] = [i for i in self._data["reminders"] if i["id"] != item_id]
            self._save_unlocked(self._data)
        self._notify()

    def add_alarm(self, alarm_time: str, label="Alarm"):
        item = {
            "id": f"alm-{uuid.uuid4().hex[:6]}",
            "time": alarm_time.strip(),
            "label": (label or "Alarm").strip(),
            "enabled": True,
        }
        with self._lock:
            self._data["alarms"].append(item)
            self._save_unlocked(self._data)
        self._notify()
        return item

    def toggle_alarm(self, item_id: str):
        with self._lock:
            for item in self._data["alarms"]:
                if item["id"] == item_id:
                    item["enabled"] = not item["enabled"]
                    break
            self._save_unlocked(self._data)
        self._notify()

    def delete_alarm(self, item_id: str):
        with self._lock:
            self._data["alarms"] = [i for i in self._data["alarms"] if i["id"] != item_id]
            self._save_unlocked(self._data)
        self._notify()

    def start_timer(self, minutes: float, label="Timer"):
        secs = max(5, int(round(float(minutes) * 60)))
        item = {
            "id": f"tmr-{uuid.uuid4().hex[:6]}",
            "label": (label or f"{minutes:g}m Timer").strip(),
            "duration_sec": secs,
            "end_ts": time.time() + secs,
        }
        with self._lock:
            self._data["timers"].insert(0, item)
            self._save_unlocked(self._data)
        self._notify()
        return item

    def delete_timer(self, item_id: str):
        with self._lock:
            self._data["timers"] = [i for i in self._data["timers"] if i["id"] != item_id]
            self._save_unlocked(self._data)
        self._notify()

    def apply_voice_action(self, action: dict):
        if not isinstance(action, dict):
            return
        atype = (action.get("type") or "").lower().strip()
        if atype == "add_homework" and action.get("title"):
            self.add_homework(action["title"], action.get("subject", "School"), action.get("due", "Soon"))
        elif atype == "add_reminder" and action.get("text"):
            self.add_reminder(action["text"], action.get("time_hint", "Today"))
        elif atype == "add_alarm" and action.get("time"):
            self.add_alarm(action["time"], action.get("label", "Bobby Alarm"))
        elif atype == "start_timer" and action.get("minutes"):
            self.start_timer(action["minutes"], action.get("label", "Timer"))

    def context_summary(self) -> str:
        snap = self.snapshot()
        hw = [f"{h['title']} ({h['subject']}, due {h['due']})" for h in snap["homework"] if not h.get("done")]
        rem = [f"{r['text']} ({r['time_hint']})" for r in snap["reminders"] if not r.get("done")]
        alm = [f"{a['time']} - {a['label']}" for a in snap["alarms"] if a.get("enabled")]
        return (
            f"Current Homework Due: {hw or ['None']}\n"
            f"Current Reminders: {rem or ['None']}\n"
            f"Active Alarms: {alm or ['None']}"
        )


def resample_int16(samples: np.ndarray, src_rate: int, dst_rate: int) -> np.ndarray:
    """Linearly resample 1D int16 audio array from src_rate to dst_rate."""
    if src_rate == dst_rate or len(samples) == 0:
        return samples.astype(np.int16)
    dst_len = max(1, int(round(len(samples) * dst_rate / src_rate)))
    x_old = np.linspace(0.0, 1.0, len(samples), endpoint=False)
    x_new = np.linspace(0.0, 1.0, dst_len, endpoint=False)
    out = np.interp(x_new, x_old, samples.astype(np.float32))
    return np.clip(out, -32768, 32767).astype(np.int16)


def pick_input_rate(device=None) -> int:
    """Pick 16kHz if supported by the USB mic, otherwise fall back cleanly."""
    candidates = [16000]
    try:
        info = sd.query_devices(device, "input")
        default_sr = int(info.get("default_samplerate", 48000))
        if default_sr not in candidates:
            candidates.append(default_sr)
    except Exception:
        pass
    for fallback in (48000, 44100):
        if fallback not in candidates:
            candidates.append(fallback)

    for rate in candidates:
        try:
            sd.check_input_settings(device=device, samplerate=rate, channels=1, dtype="int16")
            return rate
        except Exception:
            continue
    return 16000


def safe_play_pcm(pcm: np.ndarray, sample_rate: int, on_level=None, device=None):
    """Play mono int16 or float32 PCM audio, resampling to 48kHz if ALSA rejects the rate."""
    play_rate = sample_rate
    audio = pcm
    try:
        sd.check_output_settings(device=device, samplerate=play_rate, channels=1, dtype=audio.dtype)
    except Exception:
        play_rate = 48000
        if audio.dtype == np.int16:
            audio = resample_int16(audio, sample_rate, play_rate)
        else:
            scaled = np.clip(audio * 32767.0, -32768, 32767).astype(np.int16)
            audio = resample_int16(scaled, sample_rate, play_rate)

    if on_level is None:
        sd.play(audio, play_rate, device=device)
        sd.wait()
        return

    block = max(256, int(play_rate * 0.04))
    with sd.OutputStream(samplerate=play_rate, channels=1, dtype=audio.dtype, device=device) as out:
        for i in range(0, len(audio), block):
            chunk = audio[i : i + block]
            out.write(chunk.reshape(-1, 1))
            if audio.dtype == np.int16:
                rms = float(np.sqrt(np.mean(chunk.astype(np.float32) ** 2))) / 8000.0
            else:
                rms = float(np.sqrt(np.mean(chunk.astype(np.float32) ** 2))) * 3.0
            on_level(min(1.0, max(0.0, rms)))
    on_level(0.0)


def parse_wit_response(text: str) -> str:
    """Parse Wit.ai's concatenated/chunked JSON response and return the final transcript."""
    decoder = json.JSONDecoder()
    idx = 0
    length = len(text)
    best_text = ""
    while idx < length:
        while idx < length and text[idx].isspace():
            idx += 1
        if idx >= length:
            break
        try:
            obj, next_idx = decoder.raw_decode(text, idx)
            idx = next_idx
            if isinstance(obj, dict) and obj.get("text"):
                best_text = obj["text"]
                if obj.get("is_final"):
                    return best_text
        except json.JSONDecodeError:
            idx += 1
    return best_text


class BobbyAssistant:
    def __init__(self, on_state_change, on_audio_level=None, on_response=None, card_store=None):
        self.on_state_change = on_state_change
        self.on_audio_level = on_audio_level or (lambda lvl: None)
        self.on_response = on_response or (lambda payload: None)
        self.card_store = card_store or CardStore()

        self.running = True
        self.muted = False
        self._manual_trigger = threading.Event()
        self._text_queue = []
        self._text_lock = threading.Lock()
        self._history = []
        self._entry_num = 1

        self.wake_name = os.getenv("WAKE_WORD_MODEL", "hey_jarvis").strip() or "hey_jarvis"
        self.wake_threshold = float(os.getenv("WAKE_THRESHOLD", "0.5"))
        self.gemini_model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
        self.persona = os.getenv(
            "BOBBY_PERSONA",
            "You are Bobby, a sharp, funny, curious AI robot sidekick built by Myles and his Papa. Keep answers punchy (2 to 3 sentences) so they sound great spoken out loud!",
        )
        self.myles_profile = os.getenv("BOBBY_MYLES_PROFILE", "").strip()
        self.mic_device = self._parse_device(os.getenv("MIC_DEVICE", ""))
        self.speaker_device = self._parse_device(os.getenv("SPEAKER_DEVICE", ""))

        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        self.gemini_client = genai.Client(api_key=api_key) if api_key else None

        self.oww = None
        self.model_key = self.wake_name
        self.display_wake = "Hey Bobby"
        self._load_wakeword()

    @staticmethod
    def _parse_device(val: str):
        val = (val or "").strip()
        if not val or val.lower() == "default":
            return None
        try:
            return int(val)
        except ValueError:
            return val

    def _load_wakeword(self):
        try:
            from openwakeword.model import Model as OWWModel
            import openwakeword.utils

            custom_onnx = os.path.expanduser("~/bobby/models/hey_bobby.onnx")
            if os.path.exists(custom_onnx):
                self.oww = OWWModel(wakeword_models=[custom_onnx], inference_framework="onnx")
                self.model_key = list(self.oww.models.keys())[0]
                self.display_wake = "Hey Bobby"
            else:
                try:
                    self.oww = OWWModel(wakeword_models=[self.wake_name], inference_framework="onnx")
                except Exception:
                    openwakeword.utils.download_models()
                    self.oww = OWWModel(wakeword_models=[self.wake_name], inference_framework="onnx")
                self.model_key = list(self.oww.models.keys())[0]
                self.display_wake = self.wake_name.replace("_", " ").title()
        except Exception as e:
            print(f"[Bobby] Wake-word init warning (Tap-to-Talk still works!): {e}", flush=True)
            self.oww = None
            self.display_wake = "Tap Screen"

    def trigger_manual_listen(self):
        self._manual_trigger.set()

    def ask_text_async(self, prompt: str):
        with self._text_lock:
            self._text_queue.append(prompt.strip())

    def reset_history(self):
        self._history = []
        self.on_state_change("IDLE", f"Memory cleared! Say '{self.display_wake}' or tap my visor.")

    def set_muted(self, muted: bool):
        self.muted = muted
        if muted:
            self.on_state_change("MUTED", "Mic muted. Tap Unmute to wake Bobby.")
        else:
            self.on_state_change("IDLE", self._idle_prompt())

    def play_chime(self, ascending=True):
        sr = 24000
        # Crisp Poké-tech style two-tone blip
        freqs = (587.33, 880.0) if ascending else (523.25, 392.0)
        parts = []
        for f in freqs:
            t = np.linspace(0, 0.1, int(sr * 0.1), False)
            tone = 0.22 * np.sin(2 * np.pi * f * t) * np.exp(-10 * t)
            parts.append(tone)
        full = np.concatenate(parts)
        pcm = np.clip(full * 32767.0, -32768, 32767).astype(np.int16)
        try:
            safe_play_pcm(pcm, sr, device=self.speaker_device)
        except Exception as e:
            print(f"[Bobby] Chime error: {e}", flush=True)

    def _record_from_stream(self, stream, input_rate: int, max_seconds=7.5) -> bytes:
        self.on_state_change("LISTENING", "Listening... ask me anything!")
        frames = []
        silent_chunks = 0
        speech_started = False
        read_size = max(1, int(round(CHUNK_SAMPLES * input_rate / TARGET_RATE)))
        max_chunks = int((max_seconds * TARGET_RATE) / CHUNK_SAMPLES)

        for _ in range(max_chunks):
            if not self.running:
                break
            audio, _ = stream.read(read_size)
            pcm16 = resample_int16(audio.flatten(), input_rate, TARGET_RATE)
            frames.append(pcm16)

            rms = float(np.sqrt(np.mean(pcm16.astype(np.float32) ** 2)))
            self.on_audio_level(min(1.0, rms / 4500.0))

            if rms > 420:
                speech_started = True
                silent_chunks = 0
            elif speech_started:
                silent_chunks += 1
                if silent_chunks > 16:
                    break

        self.on_audio_level(0.0)
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(TARGET_RATE)
            wf.writeframes(b"".join(f.tobytes() for f in frames))
        return buf.getvalue()

    def transcribe_wit(self, wav_bytes: bytes) -> str:
        self.on_state_change("THINKING", "Decoding your voice with Wit.ai...")
        token = os.getenv("WIT_AI_TOKEN", "").strip()
        if not token:
            raise RuntimeError("Missing WIT_AI_TOKEN in ~/bobby/.env")
        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "audio/wav",
        }
        resp = requests.post(
            "https://api.wit.ai/speech?v=20240304",
            headers=headers,
            data=wav_bytes,
            timeout=25,
        )
        resp.raise_for_status()
        return parse_wit_response(resp.text).strip()

    def ask_gemini(self, user_text: str) -> dict:
        self.on_state_change("THINKING", f'"{user_text}" — scanning neural database...')
        if not self.gemini_client:
            raise RuntimeError("Missing GEMINI_API_KEY in ~/bobby/.env")

        self._history.append(types.Content(role="user", parts=[types.Part.from_text(text=user_text)]))
        if len(self._history) > 12:
            self._history = self._history[-12:]

        profile_block = (
            f"\n--- ABOUT MYLES (PERSONAL PROFILE & PREFERENCES) ---\n{self.myles_profile}\n"
            if self.myles_profile
            else ""
        )

        system_prompt = (
            f"{self.persona}\n"
            f"{profile_block}\n"
            f"--- USER'S CURRENT BOBBY-DEX CARDS ---\n"
            f"{self.card_store.context_summary()}\n\n"
            "Always respond with a valid JSON object matching this exact shape:\n"
            '{\n'
            '  "spoken": "Your fun, natural spoken reply (2-3 punchy sentences).",\n'
            '  "summary_title": "Short 3-6 word headline for the 7-inch Pokédex display",\n'
            '  "category": "SCIENCE|MATH|TRIVIA|HOMEWORK|REMINDER|ALARM|POKEMON|CHAT",\n'
            '  "bullets": ["Short key point 1 (max 10 words)", "Short key point 2 (max 10 words)"],\n'
            '  "action": null\n'
            '}\n'
            "If the user asks to add homework, add a reminder, set an alarm, or start a timer, set `action` to one of:\n"
            '- {"type": "add_homework", "title": "...", "subject": "Math/Science/etc", "due": "Tomorrow/Fri/etc"}\n'
            '- {"type": "add_reminder", "text": "...", "time_hint": "Today/Tonight/etc"}\n'
            '- {"type": "add_alarm", "time": "HH:MM (24h)", "label": "..."}\n'
            '- {"type": "start_timer", "minutes": 5, "label": "..."}\n'
        )

        response = self.gemini_client.models.generate_content(
            model=self.gemini_model,
            contents=self._history,
            config=types.GenerateContentConfig(
                system_instruction=system_prompt,
                temperature=0.8,
                response_mime_type="application/json",
            ),
        )
        raw = (response.text or "").strip()
        try:
            parsed = json.loads(raw)
            spoken = str(parsed.get("spoken") or raw).strip()
            summary_title = str(parsed.get("summary_title") or "Bobby Response").strip()
            category = str(parsed.get("category") or "CHAT").upper().strip()
            bullets = [str(b).strip() for b in (parsed.get("bullets") or []) if str(b).strip()][:3]
            action = parsed.get("action")
        except Exception:
            spoken = raw or "Whoa, my circuits blinked! Ask me that again?"
            summary_title = "Bobby Transmission"
            category = "CHAT"
            bullets = [spoken[:90]]
            action = None

        if action:
            self.card_store.apply_voice_action(action)

        self._history.append(types.Content(role="model", parts=[types.Part.from_text(text=spoken)]))

        entry = {
            "entry_num": self._entry_num,
            "prompt": user_text,
            "spoken": spoken,
            "summary_title": summary_title,
            "category": category,
            "bullets": bullets,
            "action": action,
            "timestamp": time.strftime("%I:%M %p").lstrip("0"),
        }
        self._entry_num += 1
        self.on_response(entry)
        return entry

    def speak_elevenlabs(self, reply_text: str):
        self.on_state_change("SPEAKING", reply_text)
        api_key = os.getenv("ELEVENLABS_API_KEY", "").strip()
        if not api_key:
            raise RuntimeError("Missing ELEVENLABS_API_KEY in ~/bobby/.env")
        voice_id = os.getenv("ELEVENLABS_VOICE_ID", "JBFqnCBsd6RMkjVDRZzb").strip() or "JBFqnCBsd6RMkjVDRZzb"
        url = f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=pcm_24000"
        headers = {
            "xi-api-key": api_key,
            "Content-Type": "application/json",
        }
        payload = {
            "text": reply_text,
            "model_id": "eleven_flash_v2_5",
        }
        resp = requests.post(url, headers=headers, json=payload, timeout=30)
        resp.raise_for_status()
        pcm = np.frombuffer(resp.content, dtype=np.int16)
        safe_play_pcm(pcm, 24000, on_level=self.on_audio_level, device=self.speaker_device)

    def _idle_prompt(self) -> str:
        return f"Say '{self.display_wake}' or tap Bobby's visor to talk"

    def _handle_prompt(self, user_text: str):
        entry = self.ask_gemini(user_text)
        self.speak_elevenlabs(entry["spoken"])

    def run_loop(self):
        input_rate = pick_input_rate(self.mic_device)
        read_size = max(1, int(round(CHUNK_SAMPLES * input_rate / TARGET_RATE)))
        print(
            f"[Bobby] Starting loop | mic_rate={input_rate}Hz | wake={self.display_wake} | model={self.gemini_model}",
            flush=True,
        )
        self.on_state_change("IDLE", self._idle_prompt())

        while self.running:
            try:
                with sd.InputStream(
                    samplerate=input_rate,
                    channels=1,
                    dtype="int16",
                    blocksize=read_size,
                    device=self.mic_device,
                ) as stream:
                    while self.running:
                        # Check queued touch-chip / text prompt first
                        queued_prompt = None
                        with self._text_lock:
                            if self._text_queue:
                                queued_prompt = self._text_queue.pop(0)
                        if queued_prompt:
                            stream.stop()
                            try:
                                self._handle_prompt(queued_prompt)
                            except Exception as e:
                                print(f"[Bobby] Text prompt error: {e}", flush=True)
                                self.on_state_change("ERROR", f"Oops: {e}")
                                time.sleep(3)
                            finally:
                                if self.oww is not None:
                                    self.oww.reset()
                                if self.running:
                                    stream.start()
                                    if not self.muted:
                                        self.on_state_change("IDLE", self._idle_prompt())
                            continue

                        if self.muted:
                            time.sleep(0.1)
                            continue

                        triggered = False
                        if self._manual_trigger.is_set():
                            self._manual_trigger.clear()
                            triggered = True
                        else:
                            audio, _ = stream.read(read_size)
                            if self.oww is not None:
                                pcm16 = resample_int16(audio.flatten(), input_rate, TARGET_RATE)
                                scores = self.oww.predict(pcm16)
                                score = float(scores.get(self.model_key, 0.0))
                                if score >= self.wake_threshold:
                                    triggered = True

                        if triggered:
                            if self.oww is not None:
                                self.oww.reset()
                            stream.stop()
                            self.play_chime(ascending=True)
                            stream.start()

                            try:
                                wav = self._record_from_stream(stream, input_rate)
                                stream.stop()
                                transcript = self.transcribe_wit(wav)
                                if not transcript:
                                    self.play_chime(ascending=False)
                                    self.on_state_change("IDLE", f"Didn't catch that! {self._idle_prompt()}")
                                    stream.start()
                                    continue
                                self._handle_prompt(transcript)
                            except Exception as e:
                                print(f"[Bobby] Turn error: {e}", flush=True)
                                self.on_state_change("ERROR", f"Oops: {e}")
                                time.sleep(3)
                            finally:
                                if self.oww is not None:
                                    self.oww.reset()
                                if self.running:
                                    stream.start()
                                    if not self.muted:
                                        self.on_state_change("IDLE", self._idle_prompt())
            except Exception as e:
                print(f"[Bobby] Audio stream error: {e}", flush=True)
                self.on_state_change("ERROR", f"Mic error: {e} — retrying in 4s...")
                time.sleep(4)
