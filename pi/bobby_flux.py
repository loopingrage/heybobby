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


def recognize_burst(pcm, provider):
    """Short ring-only audio. Use the same provider, without opening a command turn."""
    import os
    if provider == "local":
        recognizer = offline_recognizer()
        recognizer.AcceptWaveform(pcm)
        return json.loads(recognizer.FinalResult()).get("text", "")
    key = os.getenv("DEEPGRAM_API_KEY", "").strip()
    if provider != "deepgram" or not key:
        return ""
    import requests
    response = requests.post("https://api.deepgram.com/v1/listen",
                             params=dict(model="nova-3", encoding="linear16", sample_rate=16000,
                                         mip_opt_out="true"),
                             headers={"Authorization": "Token " + key, "Content-Type": "application/octet-stream"},
                             data=pcm, timeout=5, allow_redirects=False)
    response.raise_for_status()
    return response.json()["results"]["channels"][0]["alternatives"][0]["transcript"]


_model = None
_model_lock = threading.Lock()


def offline_recognizer():
    import os
    import vosk
    global _model
    with _model_lock:
        if _model is None:
            path = os.getenv("BOBBY_VOSK_PATH", "~/bobby/models/vosk-model-small-en-us-0.15")
            _model = vosk.Model(os.path.expanduser(path))
    return vosk.KaldiRecognizer(_model, 16000)


class OfflineStream:
    def __init__(self, cancelled):
        self.recognizer = offline_recognizer()
        self.cancelled = cancelled
        self.done = threading.Event()
        self.error = None
        self.text = ""

    def send(self, frame):
        if self.done.is_set() or self.cancelled():
            return
        if self.recognizer.AcceptWaveform(frame):
            self.text = json.loads(self.recognizer.Result()).get("text", "").strip()
            if self.text:
                self.done.set()
