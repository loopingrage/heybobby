import json
import mimetypes
import os
import queue
import signal
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

from bobby_engine import AppToolBroker, BobbyAssistant, CardStore

HOST = "0.0.0.0"
PORT = int(os.getenv("BOBBY_HUD_PORT", "8080"))
HUD_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "hud")


class EventBus:
    def __init__(self):
        self._lock = threading.Lock()
        self._clients = []

    def subscribe(self):
        q = queue.Queue(maxsize=64)
        with self._lock:
            self._clients.append(q)
        return q

    def unsubscribe(self, q):
        with self._lock:
            if q in self._clients:
                self._clients.remove(q)

    def publish(self, event_type: str, data):
        payload = f"data: {json.dumps({'type': event_type, 'data': data})}\n\n".encode("utf-8")
        with self._lock:
            dead = []
            for q in self._clients:
                try:
                    q.put_nowait(payload)
                except queue.Full:
                    dead.append(q)
            for q in dead:
                self._clients.remove(q)


class BobbyAppRuntime:
    def __init__(self):
        self.bus = EventBus()
        self.state = "IDLE"
        self.subtitle = "Booting Bobby-Dex OS..."
        self.latest_response = None
        self.history = []
        self._last_level_push = 0.0

        self.cards = CardStore(on_change=self._on_cards)
        self.broker = AppToolBroker()
        self.assistant = BobbyAssistant(
            on_state_change=self._on_state,
            on_audio_level=self._on_level,
            on_response=self._on_response,
            card_store=self.cards,
            on_ui_command=self._on_ui_command,
            tool_broker=self.broker,
        )
        self.worker = threading.Thread(target=self.assistant.run_loop, daemon=True)
        self.worker.start()

    def _on_ui_command(self, cmd: dict):
        self.bus.publish("ui_command", cmd)

    def _on_state(self, state: str, subtitle: str):
        self.state = state
        self.subtitle = subtitle
        self.bus.publish("state", {"state": state, "subtitle": subtitle, "muted": self.assistant.muted})

    def _on_level(self, level: float):
        now = time.monotonic()
        if level == 0.0 or (now - self._last_level_push) >= 0.05:
            self._last_level_push = now
            self.bus.publish("level", {"level": round(level, 3)})

    def _on_response(self, entry: dict):
        self.latest_response = entry
        self.history.insert(0, entry)
        self.history = self.history[:10]
        self.bus.publish("response", entry)

    def _on_cards(self, snapshot: dict):
        self.bus.publish("cards", snapshot)

    def snapshot(self):
        return {
            "state": self.state,
            "subtitle": self.subtitle,
            "muted": self.assistant.muted,
            "wakeWord": self.assistant.display_wake,
            "model": self.assistant.gemini_model,
            "latestResponse": self.latest_response,
            "history": self.history,
            "cards": self.cards.snapshot(),
        }


RUNTIME = None


class HudRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        pass

    def _send_json(self, obj, status=200):
        raw = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urlparse(self.path)
        req_path = parsed.path

        if req_path == "/api/state":
            return self._send_json(RUNTIME.snapshot())

        if req_path == "/events":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()

            q = RUNTIME.bus.subscribe()
            try:
                init_msg = f"data: {json.dumps({'type': 'init', 'data': RUNTIME.snapshot()})}\n\n".encode("utf-8")
                self.wfile.write(init_msg)
                self.wfile.flush()
                while True:
                    try:
                        chunk = q.get(timeout=15)
                        self.wfile.write(chunk)
                        self.wfile.flush()
                    except queue.Empty:
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()
            except Exception:
                pass
            finally:
                RUNTIME.bus.unsubscribe(q)
            return

        # Static HUD files
        rel = "index.html" if req_path in ("/", "") else req_path.lstrip("/")
        full_path = os.path.normpath(os.path.join(HUD_DIR, rel))
        if not full_path.startswith(os.path.normpath(HUD_DIR)) or not os.path.isfile(full_path):
            return self._send_json({"ok": False, "error": "Not found"}, 404)

        ctype, _ = mimetypes.guess_type(full_path)
        with open(full_path, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        parsed = urlparse(self.path)
        req_path = parsed.path
        try:
            body = self._read_json()
        except Exception:
            body = {}

        if req_path == "/api/trigger":
            if RUNTIME.assistant.muted:
                RUNTIME.assistant.set_muted(False)
            RUNTIME.assistant.trigger_manual_listen()
            return self._send_json({"ok": True})

        if req_path == "/api/mute":
            target = body.get("muted")
            if target is None:
                target = not RUNTIME.assistant.muted
            RUNTIME.assistant.set_muted(bool(target))
            return self._send_json({"ok": True, "muted": RUNTIME.assistant.muted})

        if req_path == "/api/reset-chat":
            RUNTIME.assistant.reset_history()
            return self._send_json({"ok": True})

        if req_path == "/api/ask-text":
            prompt = str(body.get("prompt") or "").strip()
            if not prompt:
                return self._send_json({"ok": False, "error": "Empty prompt"}, 400)
            RUNTIME.assistant.ask_text_async(prompt)
            return self._send_json({"ok": True})

        if req_path == "/api/apps/state":
            app_id = str(body.get("appId") or "").strip()
            if app_id:
                RUNTIME.broker.update_state(app_id, body.get("state") or {})
            return self._send_json({"ok": True})

        if req_path == "/api/apps/tool-result":
            req_id = str(body.get("requestId") or "").strip()
            resolved = RUNTIME.broker.resolve_result(req_id, result=body.get("result"), error=body.get("error"))
            return self._send_json({"ok": resolved})

        if req_path == "/api/cards/homework":
            item = RUNTIME.cards.add_homework(
                body.get("title", ""), body.get("subject", "School"), body.get("due", "Soon")
            )
            return self._send_json({"ok": True, "item": item})

        if req_path == "/api/cards/reminder":
            item = RUNTIME.cards.add_reminder(body.get("text", ""), body.get("time_hint", "Today"))
            return self._send_json({"ok": True, "item": item})

        if req_path == "/api/cards/alarm":
            item = RUNTIME.cards.add_alarm(body.get("time", "07:30"), body.get("label", "Alarm"))
            return self._send_json({"ok": True, "item": item})

        if req_path == "/api/cards/timer":
            item = RUNTIME.cards.start_timer(body.get("minutes", 5), body.get("label", "Timer"))
            return self._send_json({"ok": True, "item": item})

        if req_path == "/api/cards/toggle":
            kind = body.get("kind")
            item_id = body.get("id")
            if kind == "homework":
                RUNTIME.cards.toggle_homework(item_id)
            elif kind == "reminder":
                RUNTIME.cards.toggle_reminder(item_id)
            elif kind == "alarm":
                RUNTIME.cards.toggle_alarm(item_id)
            return self._send_json({"ok": True})

        if req_path == "/api/cards/delete":
            kind = body.get("kind")
            item_id = body.get("id")
            if kind == "homework":
                RUNTIME.cards.delete_homework(item_id)
            elif kind == "reminder":
                RUNTIME.cards.delete_reminder(item_id)
            elif kind == "alarm":
                RUNTIME.cards.delete_alarm(item_id)
            elif kind == "timer":
                RUNTIME.cards.delete_timer(item_id)
            return self._send_json({"ok": True})

        if req_path == "/api/exit":
            self._send_json({"ok": True})
            threading.Thread(target=lambda: (time.sleep(0.3), os._exit(0)), daemon=True).start()
            return

        return self._send_json({"ok": False, "error": "Unknown route"}, 404)


def main():
    global RUNTIME
    RUNTIME = BobbyAppRuntime()
    server = ThreadingHTTPServer((HOST, PORT), HudRequestHandler)
    print(f"🔴⚡ BOBBY-DEX OS HUD Server running at http://localhost:{PORT}", flush=True)

    def handle_sig(sig, frame):
        RUNTIME.assistant.running = False
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, handle_sig)
    signal.signal(signal.SIGINT, handle_sig)
    server.serve_forever()


if __name__ == "__main__":
    main()
