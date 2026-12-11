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
    "memories": [],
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
                for key in ("alarms", "timers", "homework", "reminders", "memories"):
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

    def stop_timers(self, item_id: str = "", label: str = ""):
        needle = (label or "").lower().strip()
        with self._lock:
            if item_id:
                self._data["timers"] = [t for t in self._data["timers"] if t["id"] != item_id]
            elif needle:
                remaining = [t for t in self._data["timers"] if needle not in (t.get("label") or "").lower()]
                if len(remaining) == len(self._data["timers"]):
                    remaining = []
                self._data["timers"] = remaining
            else:
                self._data["timers"] = []
            self._save_unlocked(self._data)
        self._notify()

    def complete_homework(self, item_id: str = "", title: str = ""):
        needle = (title or "").lower().strip()
        with self._lock:
            for item in self._data["homework"]:
                if (item_id and item["id"] == item_id) or (needle and needle in (item.get("title") or "").lower()):
                    item["done"] = True
                    break
            self._save_unlocked(self._data)
        self._notify()

    def complete_reminder(self, item_id: str = "", text: str = ""):
        needle = (text or "").lower().strip()
        with self._lock:
            for item in self._data["reminders"]:
                if (item_id and item["id"] == item_id) or (needle and needle in (item.get("text") or "").lower()):
                    item["done"] = True
                    break
            self._save_unlocked(self._data)
        self._notify()

    def set_alarm_state(self, item_id: str = "", label: str = "", enabled=None, delete=False):
        needle = (label or "").lower().strip()
        with self._lock:
            if delete:
                self._data["alarms"] = [
                    a for a in self._data["alarms"]
                    if not ((item_id and a["id"] == item_id) or (needle and needle in (a.get("label") or "").lower()))
                ]
            else:
                for item in self._data["alarms"]:
                    if (item_id and item["id"] == item_id) or (needle and needle in (item.get("label") or "").lower()) or (not item_id and not needle):
                        item["enabled"] = (not item["enabled"]) if enabled is None else bool(enabled)
                        if item_id or needle:
                            break
            self._save_unlocked(self._data)
        self._notify()

    def remember_fact(self, fact: str, category: str = "personal"):
        clean = (fact or "").strip()
        if not clean:
            return None
        item = {
            "id": f"mem-{uuid.uuid4().hex[:6]}",
            "fact": clean,
            "category": (category or "personal").strip().lower(),
            "saved_at": time.strftime("%Y-%m-%d %H:%M"),
        }
        with self._lock:
            mems = self._data.setdefault("memories", [])
            # Avoid exact duplicates
            if not any(m.get("fact", "").lower() == clean.lower() for m in mems):
                mems.insert(0, item)
                self._save_unlocked(self._data)
        self._notify()
        return item

    def forget_fact(self, item_id: str = "", fact: str = ""):
        needle = (fact or "").lower().strip()
        with self._lock:
            mems = self._data.setdefault("memories", [])
            self._data["memories"] = [
                m for m in mems
                if not ((item_id and m.get("id") == item_id) or (needle and needle in str(m.get("fact", "")).lower()))
            ]
            self._save_unlocked(self._data)
        self._notify()

    def apply_voice_action(self, action: dict):
        """Apply a structured voice action and optionally return a UI command dict to broadcast via SSE."""
        if not isinstance(action, dict):
            return None
        atype = (action.get("type") or "").lower().strip()
        if atype == "add_homework" and action.get("title"):
            self.add_homework(action["title"], action.get("subject", "School"), action.get("due", "Soon"))
        elif atype == "complete_homework":
            self.complete_homework(action.get("id", ""), action.get("title", ""))
        elif atype == "add_reminder" and action.get("text"):
            self.add_reminder(action["text"], action.get("time_hint", "Today"))
        elif atype == "complete_reminder":
            self.complete_reminder(action.get("id", ""), action.get("text", ""))
        elif atype == "remember_fact" and action.get("fact"):
            self.remember_fact(action["fact"], action.get("category", "personal"))
        elif atype == "forget_fact":
            self.forget_fact(action.get("id", ""), action.get("fact", ""))
        elif atype == "add_alarm" and action.get("time"):
            self.add_alarm(action["time"], action.get("label", "Bobby Alarm"))
        elif atype == "toggle_alarm":
            self.set_alarm_state(action.get("id", ""), action.get("label", ""), enabled=action.get("enabled"))
        elif atype == "delete_alarm":
            self.set_alarm_state(action.get("id", ""), action.get("label", ""), delete=True)
        elif atype == "start_timer" and action.get("minutes"):
            self.start_timer(action["minutes"], action.get("label", "Timer"))
        elif atype in ("stop_timer", "cancel_timer"):
            self.stop_timers(action.get("id", ""), action.get("label", ""))
            return {"type": "dismiss_ring"}
        elif atype in ("dismiss_alarm", "dismiss_ring", "stop_alarm"):
            return {"type": "dismiss_ring"}
        elif atype == "open_page":
            page = int(action.get("page", 0))
            return {"type": "open_page", "page": max(0, min(3, page))}
        elif atype == "app_command" and action.get("appId") and action.get("command"):
            return {
                "type": "app_command",
                "appId": str(action["appId"]),
                "command": str(action["command"]),
                "params": action.get("params") if isinstance(action.get("params"), dict) else {},
            }
        return None

    def query_builtin_tool(self, app_id: str, tool: str, params: dict = None):
        """Built-in Mini-MCP query tools so Bobby can inspect full card databases on demand."""
        params = params if isinstance(params, dict) else {}
        snap = self.snapshot()
        t = (tool or "").lower().strip()

        if t == "query_homework":
            include_done = bool(params.get("include_done", False))
            subject = str(params.get("subject") or "").lower().strip()
            due_filter = str(params.get("range") or "all").lower().strip()
            items = snap.get("homework", [])
            if not include_done:
                items = [h for h in items if not h.get("done")]
            if subject:
                items = [h for h in items if subject in str(h.get("subject", "")).lower()]
            if due_filter == "today":
                items = [h for h in items if "today" in str(h.get("due", "")).lower()]
            return {"count": len(items), "range": due_filter, "homework": items}

        if t == "query_reminders":
            include_done = bool(params.get("include_done", False))
            items = snap.get("reminders", [])
            if not include_done:
                items = [r for r in items if not r.get("done")]
            return {"count": len(items), "reminders": items}

        if t == "query_timers":
            now_ts = time.time()
            timers = [
                {
                    "id": tm.get("id"),
                    "label": tm.get("label", "Timer"),
                    "seconds_left": max(0, int(tm.get("end_ts", 0) - now_ts)),
                }
                for tm in snap.get("timers", [])
            ]
            return {"count": len(timers), "timers": timers}

        if t == "query_alarms":
            alarms = snap.get("alarms", [])
            return {"count": len(alarms), "active_count": sum(1 for a in alarms if a.get("enabled")), "alarms": alarms}

        if t == "get_current_time":
            return {
                "time": time.strftime("%I:%M:%S %p").lstrip("0"),
                "date": time.strftime("%A, %B %d, %Y"),
            }

        if t == "query_memories":
            mems = snap.get("memories", [])
            return {"count": len(mems), "memories": mems}

        return {"error": f"Unknown built-in tool '{tool}' on '{app_id}'"}

    def context_summary(self) -> str:
        snap = self.snapshot()
        now_ts = time.time()
        hw = [f"[{h['id']}] {h['title']} ({h['subject']}, due {h['due']})" for h in snap["homework"] if not h.get("done")]
        rem = [f"[{r['id']}] {r['text']} ({r['time_hint']})" for r in snap["reminders"] if not r.get("done")]
        alm = [f"[{a['id']}] {a['time']} - {a['label']} ({'ON' if a.get('enabled') else 'OFF'})" for a in snap["alarms"]]
        tmr = [
            f"[{t['id']}] {t.get('label', 'Timer')} ({max(0, int(t.get('end_ts', 0) - now_ts))}s left)"
            for t in snap.get("timers", [])
        ]
        mems = [f"[{m['id']}] {m.get('fact', '')}" for m in snap.get("memories", [])]
        return (
            f"Current Homework Due: {hw or ['None']}\n"
            f"Current Reminders: {rem or ['None']}\n"
            f"Alarms: {alm or ['None']}\n"
            f"Running Timers: {tmr or ['None']}\n"
            f"Long-Term Saved Memories: {mems or ['None']}"
        )


class AppToolBroker:
    """Mini-MCP broker for BOBBY-DEX: stores live card state snapshots and handles two-way app tool queries."""

    def __init__(self):
        self._lock = threading.Lock()
        self._states = {}   # appId -> latest reported dict
        self._pending = {}  # requestId -> {"event": Event, "result": any, "error": str|None}

    def update_state(self, app_id: str, state: dict):
        if not app_id:
            return
        with self._lock:
            self._states[str(app_id)] = state if isinstance(state, dict) else {"value": state}

    def get_states(self) -> dict:
        with self._lock:
            return json.loads(json.dumps(self._states))

    def call_tool(self, app_id: str, tool: str, params: dict, emit_fn, timeout: float = 4.0) -> dict:
        req_id = f"req-{uuid.uuid4().hex[:8]}"
        ev = threading.Event()
        with self._lock:
            self._pending[req_id] = {"event": ev, "result": None, "error": None}

        emit_fn({
            "type": "app_tool_call",
            "requestId": req_id,
            "appId": str(app_id),
            "tool": str(tool),
            "params": params if isinstance(params, dict) else {},
        })

        signaled = ev.wait(timeout=timeout)
        with self._lock:
            entry = self._pending.pop(req_id, None)

        if not signaled or not entry:
            return {"ok": False, "error": f"App '{app_id}' did not respond to tool '{tool}' within {timeout}s."}
        if entry.get("error"):
            return {"ok": False, "error": str(entry["error"])}
        return {"ok": True, "result": entry.get("result")}

    def resolve_result(self, request_id: str, result=None, error=None) -> bool:
        with self._lock:
            entry = self._pending.get(str(request_id))
            if not entry:
                return False
            entry["result"] = result
            entry["error"] = error
            entry["event"].set()
            return True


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
    def __init__(self, on_state_change, on_audio_level=None, on_response=None, card_store=None, on_ui_command=None, tool_broker=None):
        self.on_state_change = on_state_change
        self.on_audio_level = on_audio_level or (lambda lvl: None)
        self.on_response = on_response or (lambda payload: None)
        self.on_ui_command = on_ui_command or (lambda payload: None)
        self.card_store = card_store or CardStore()
        self.tool_broker = tool_broker or AppToolBroker()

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

    def _custom_apps_mcp_summary(self) -> str:
        """Read hud/custom_apps.json + live reported card states to build Bobby's Mini-MCP tool & context manifest."""
        apps_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "hud", "custom_apps.json")
        live_states = self.tool_broker.get_states()
        lines = [
            "--- BUILT-IN QUERY TOOLS (ASK FOR DATA NOT ON SCREEN) ---",
            '- [appId="builtin-quests"] query_homework (Query homework database; params={"range":"today|week|all","subject":"optional","include_done":"boolean"})',
            '- [appId="builtin-quests"] query_reminders (Query all reminders; params={"include_done":"boolean"})',
            '- [appId="builtin-alarms"] query_timers (Get all running timers and remaining seconds)',
            '- [appId="builtin-alarms"] query_alarms (Get all alarms and whether they are enabled)',
            '- [appId="builtin-clock"] get_current_time (Get exact current time and date)',
            '- [appId="builtin-memory"] query_memories (Get all long-term saved facts and memories about Myles & family)',
        ]
        try:
            if os.path.exists(apps_path):
                with open(apps_path, "r", encoding="utf-8") as f:
                    apps = json.load(f)
                if isinstance(apps, list) and apps:
                    custom_lines = []
                    for app in apps:
                        app_id = app.get("id")
                        title = app.get("title", "App")
                        target = app.get("target", "custom")
                        # Support both new `tools` and legacy `voiceCommands`
                        raw_tools = app.get("tools") or app.get("voiceCommands") or []
                        enabled_tools = [t for t in raw_tools if isinstance(t, dict) and t.get("name") and t.get("enabled", True) is not False]
                        state_obj = live_states.get(app_id)
                        state_str = f" | Live State on Card: {json.dumps(state_obj)}" if state_obj else ""
                        tool_parts = []
                        for t in enabled_tools:
                            kind = (t.get("kind") or "action").lower()
                            desc = t.get("description", "")
                            params = t.get("params") or {}
                            pstr = f" params={json.dumps(params)}" if params else ""
                            tool_parts.append(f"[{kind.upper()}] {t['name']} ({desc}{pstr})")
                        if tool_parts or state_str:
                            custom_lines.append(
                                f'- App "{title}" [appId="{app_id}", target="{target}"]{state_str}'
                                + (": " + "; ".join(tool_parts) if tool_parts else "")
                            )
                    if custom_lines:
                        lines.append("\n--- INSTALLED CUSTOM APPS (LIVE STATE & MINI-MCP TOOLS) ---")
                        lines.extend(custom_lines)
        except Exception:
            pass
        return "\n".join(lines) + "\n"

    def _execute_tool_call(self, tool_call: dict) -> dict:
        app_id = str(tool_call.get("appId") or "").strip()
        tool = str(tool_call.get("tool") or tool_call.get("command") or "").strip()
        params = tool_call.get("params") if isinstance(tool_call.get("params"), dict) else {}
        if app_id.startswith("builtin-"):
            return {"ok": True, "result": self.card_store.query_builtin_tool(app_id, tool, params)}
        return self.tool_broker.call_tool(app_id, tool, params, emit_fn=self.on_ui_command, timeout=4.0)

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
        mcp_block = self._custom_apps_mcp_summary()

        system_prompt = (
            f"{self.persona}\n"
            f"{profile_block}\n"
            f"--- USER'S CURRENT BOBBY-DEX CARDS ---\n"
            f"{self.card_store.context_summary()}\n"
            f"{mcp_block}\n"
            "Always respond with a valid JSON object matching ONE of these two shapes:\n"
            "SHAPE A — When you need to QUERY an app for data not shown on screen (or get a return value from a [QUERY] tool BEFORE answering):\n"
            '{\n'
            '  "tool_call": {"appId": "<appId>", "tool": "<tool_name>", "params": {...}}\n'
            '}\n'
            "SHAPE B — Your final response to Myles (after you have all data you need):\n"
            '{\n'
            '  "spoken": "Your fun, natural spoken reply (2-3 punchy sentences).",\n'
            '  "summary_title": "Short 3-6 word headline for the 7-inch Pokédex display",\n'
            '  "category": "SCIENCE|MATH|TRIVIA|HOMEWORK|REMINDER|ALARM|POKEMON|CHAT",\n'
            '  "bullets": ["Short key point 1 (max 10 words)", "Short key point 2 (max 10 words)"],\n'
            '  "action": null\n'
            '}\n'
            "For Shape B, if the user wants to control BOBBY-DEX cards, timers, alarms, pages, or custom [ACTION] tools, set `action` to ONE of:\n"
            '- {"type": "add_homework", "title": "...", "subject": "Math/Science/etc", "due": "Tomorrow/Fri/etc"}\n'
            '- {"type": "complete_homework", "id": "optional", "title": "matching title"}\n'
            '- {"type": "add_reminder", "text": "...", "time_hint": "Today/Tonight/etc"}\n'
            '- {"type": "complete_reminder", "id": "optional", "text": "matching text"}\n'
            '- {"type": "remember_fact", "fact": "e.g. Myles\'s birthday is May 12", "category": "personal|family|school|likes"} (USE THIS whenever Myles asks you to remember a fact, birthday, preference, or name!)\n'
            '- {"type": "forget_fact", "id": "optional", "fact": "matching fact to forget"}\n'
            '- {"type": "add_alarm", "time": "HH:MM (24h)", "label": "..."}\n'
            '- {"type": "toggle_alarm", "id": "optional", "label": "optional", "enabled": true|false}\n'
            '- {"type": "delete_alarm", "id": "optional", "label": "matching label"}\n'
            '- {"type": "start_timer", "minutes": 5, "label": "..."}\n'
            '- {"type": "stop_timer", "id": "optional", "label": "optional (leave blank to stop all timers & silence ringing)"}\n'
            '- {"type": "dismiss_ring"}\n'
            '- {"type": "open_page", "page": 0|1|2|3} (0=Home, 1=Quests, 2=Alarms & Timers, 3=My Apps)\n'
            '- {"type": "app_command", "appId": "<id>", "command": "<tool_name>", "params": {...}}\n'
        )

        # Up to 2 Mini-MCP tool query hops before producing final spoken reply
        working_contents = list(self._history)
        parsed = {}
        raw = ""
        for _hop in range(2):
            response = self.gemini_client.models.generate_content(
                model=self.gemini_model,
                contents=working_contents,
                config=types.GenerateContentConfig(
                    system_instruction=system_prompt,
                    temperature=0.75,
                    response_mime_type="application/json",
                ),
            )
            raw = (response.text or "").strip()
            try:
                parsed = json.loads(raw)
            except Exception:
                parsed = {}
                break

            tool_call = parsed.get("tool_call")
            if isinstance(tool_call, dict) and tool_call.get("appId") and (tool_call.get("tool") or tool_call.get("command")):
                tname = tool_call.get("tool") or tool_call.get("command")
                self.on_state_change("THINKING", f"Asking {tool_call.get('appId')} -> {tname}()...")
                tool_res = self._execute_tool_call(tool_call)
                working_contents.append(types.Content(role="model", parts=[types.Part.from_text(text=raw)]))
                working_contents.append(
                    types.Content(
                        role="user",
                        parts=[
                            types.Part.from_text(
                                text=f"MINI-MCP TOOL RESULT from {tool_call.get('appId')}.{tname}: {json.dumps(tool_res)}\nNow respond to Myles using SHAPE B with the exact answer!"
                            )
                        ],
                    )
                )
                continue
            break

        spoken = str(parsed.get("spoken") or raw or "Whoa, my circuits blinked! Ask me that again?").strip()
        summary_title = str(parsed.get("summary_title") or "Bobby Response").strip()
        category = str(parsed.get("category") or "CHAT").upper().strip()
        bullets = [str(b).strip() for b in (parsed.get("bullets") or []) if str(b).strip()][:3]
        action = parsed.get("action")

        if action:
            ui_cmd = self.card_store.apply_voice_action(action)
            if ui_cmd:
                self.on_ui_command(ui_cmd)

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
