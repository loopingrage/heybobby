"""One short-lived Flux connection per command. No retries or partial actions."""
import json
import queue
import threading
from urllib.parse import urlencode


def endpoint(keyterms):
    params = dict(model="flux-general-en", encoding="linear16", sample_rate=16000,
                  eot_threshold=0.55, eot_timeout_ms=1000, mip_opt_out="true",
                  keyterm=keyterms)
    return "wss://api.deepgram.com/v2/listen?" + urlencode(params, doseq=True)


class FluxStream:
    """Keep reading the microphone during TLS setup, with a bounded PCM backlog."""

    def __init__(self, key, keyterms, cancelled):
        if not key:
            raise RuntimeError("Missing DEEPGRAM_API_KEY")
        self.cancelled = cancelled
        self.frames = queue.Queue(maxsize=40)
        self.done = threading.Event()
        self.text = ""
        self.error = None
        threading.Thread(target=self._run, args=(key, keyterms), daemon=True).start()

    def send(self, frame):
        if not self.done.is_set() and not self.cancelled():
            try:
                self.frames.put_nowait(frame)
            except queue.Full:
                self.done.set()
                raise RuntimeError("Deepgram stream stalled") from None

    def _run(self, key, keyterms):
        try:
            from websockets.sync.client import connect
            with connect(endpoint(keyterms), additional_headers={"Authorization": "Token " + key},
                         compression=None, open_timeout=3, close_timeout=0.25) as socket:
                self._pump(socket)
        except Exception as exc:
            # Never surface HTTP headers, response bodies or websocket exceptions.
            if not self.done.is_set():
                status = getattr(getattr(exc, "response", None), "status_code", "")
                self.error = f"Deepgram unavailable ({type(exc).__name__} {status})"
        finally:
            self.done.set()

    def _pump(self, socket):
        while not self.done.is_set() and not self.cancelled():
            try:
                message = json.loads(socket.recv(timeout=0))
            except TimeoutError:
                try:
                    frame = self.frames.get(timeout=0.015)
                except queue.Empty:
                    continue
                if not self.done.is_set() and not self.cancelled():
                    socket.send(frame)
                continue
            if message.get("type") == "Error":
                raise RuntimeError("Flux error")
            if message.get("type") == "TurnInfo" and message.get("event") == "EndOfTurn":
                self.text = (message.get("transcript") or "").strip()
                self.done.set()
