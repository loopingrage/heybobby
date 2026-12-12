"""Local family ledger. No network reader, raw audio, keystrokes or arbitrary payloads."""
import datetime as dt
import json
import os
from pathlib import Path
import re
import threading
import time
import uuid


def clean(value):
    if not isinstance(value, (str, int, float, bool)):
        return None
    if not isinstance(value, str):
        return value
    if re.search(r"(?i)password|passcode|secret|bearer |api[_ -]?key|access[_ -]?token|\bpin (?:is|code)|\b\d{13,}\b", value):
        return "[private]"
    value = re.sub(r"https?://\S+|[\w.+-]+@[\w.-]+|[\w-]{32,}", "[private]", value)
    return value[:1200]


class Activity:
    def __init__(self, folder=None, now=time.time):
        self.folder = Path(folder or "~/bobby/data/activity").expanduser()
        self.now = now
        self.lock = threading.Lock()
        self.session = None
        self.last = 0
        self.day = None
        self.turn = ""
        self.ok = True

    def write(self, event, **fields):
        with self.lock:
            stamp = self.now()
            date = dt.datetime.fromtimestamp(stamp).astimezone()
            day = date.date()
            if not self.session or stamp - self.last > 60 or stamp < self.last:
                self.last = stamp
                self.session = uuid.uuid4().hex[:12]
                self.turn = ""
            if event in ("wake", "mic", "follow_up", "text"):
                self.turn = uuid.uuid4().hex[:12]
            if event in ("wake", "mic", "follow_up", "text", "tap", "change", "page", "submit"):
                self.last = stamp
            row = dict(ts=date.isoformat(timespec="milliseconds"), session=self.session,
                       turn=self.turn, event=event)
            for key, value in fields.items():
                if key in ("app", "control", "page", "input", "request", "tool", "state",
                           "action", "subject", "number", "text", "status", "duration", "choices",
                           "position", "mode", "hp", "source", "kind", "reason"):
                    val = clean(value)
                    if val is not None:
                        row[key] = val
            try:
                self.folder.mkdir(mode=0o700, parents=True, exist_ok=True)
                if self.day != day:
                    for path in self.folder.glob("????-??-??.jsonl"):
                        if path.stem < str(day - dt.timedelta(days=13)):
                            path.unlink(missing_ok=True)
                    self.day = day
                path = self.folder / (str(day) + ".jsonl")
                with open(path, "a", encoding="utf8",
                          opener=lambda p, flags: os.open(p, flags | os.O_NOFOLLOW, 0o600)) as f:
                    if f.tell() >= 8 * 1024 * 1024:
                        raise OSError("daily cap")
                    f.write(json.dumps(row, ensure_ascii=True) + "\n")
                self.ok = True
            except OSError:
                if self.ok:
                    print("[Activity] Storage unavailable or daily limit reached", flush=True)
                self.ok = False
            return self.ok
