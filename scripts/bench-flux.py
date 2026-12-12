"""Replay synthetic 16 kHz mono WAV fixtures in real time. Sends audio to both APIs."""
from collections import deque
import os
import sys
import time
import wave
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pi"))
from bobby_engine import AppToolBroker, BobbyAssistant, CHUNK_SAMPLES, SCANNER_ID, TARGET_RATE, Turn


class Replay:
    def __init__(self, audio):
        self.audio = audio
        self.offset = 0
        self.start = time.monotonic()

    def read(self, count):
        samples = self.audio[self.offset:self.offset + count]
        self.offset += count
        time.sleep(max(0, self.start + self.offset / TARGET_RATE - time.monotonic()))
        return np.pad(samples, (0, count - len(samples))), False

    def stop(self):
        pass


def replay_wake(assistant, audio):
    """Use the installed wake model. Return without sending anything on a pause."""
    if not getattr(assistant, "oww", None):
        assistant._load_wakeword()
    if not assistant.oww:
        raise RuntimeError("Install the Bobby wake model first")
    assistant.oww.reset()
    stream = Replay(np.pad(audio, (TARGET_RATE, 0)))
    frames = deque(maxlen=3)
    threshold = float(os.getenv("WAKE_THRESHOLD", "0.5"))
    while stream.offset < len(stream.audio) + TARGET_RATE:
        block, _ = stream.read(CHUNK_SAMPLES)
        frames.append(block)
        if assistant.oww.predict(block)[assistant.model_key] >= threshold:
            buffered = assistant._wake_handoff(stream, CHUNK_SAMPLES, frames)
            if not buffered:
                return "chime"
            return "continuous", assistant._capture_command(buffered, TARGET_RATE, None)
    return "no trigger"


def compare(path, wake=False):
    with wave.open(path) as source:
        if source.getparams()[:3] != (1, 2, TARGET_RATE):
            raise ValueError("Expected 16 kHz mono 16-bit PCM")
        audio = np.frombuffer(source.readframes(source.getnframes()), dtype="<i2")
    voiced = np.flatnonzero(np.abs(audio.astype(float)) > 420)
    end = (voiced[-1] + 1) / TARGET_RATE if voiced.size else 0
    assistant = BobbyAssistant.__new__(BobbyAssistant)
    assistant.running = True
    assistant.muted = False
    assistant.on_audio_level = assistant.on_state_change = lambda *_: None
    assistant.tool_broker = AppToolBroker()
    if wake:
        assistant.turn = Turn(True)
        assistant.qa_mode = False
        assistant.record = lambda *args, **kwargs: None
        print(Path(path).stem, replay_wake(assistant, audio))
        return
    follow = None
    if Path(path).stem == "choice":
        follow = Turn(True)
        follow.mode = "choose"
    if follow or Path(path).stem in ("Charizard", "Rayquaza"):
        assistant.tool_broker.update_state(SCANNER_ID, {"visible": True, "pokedexId": 25})
    for provider in ("deepgram", "wit"):
        assistant.turn = Turn(True)
        stream = Replay(audio)
        try:
            if provider == "wit":
                data = assistant._record_from_stream(stream, TARGET_RATE, follow=follow)
                result = assistant.transcribe_wit(data) if data else ""
            else:
                result, _ = assistant._stream_deepgram(stream, TARGET_RATE, follow)
            delay = round(1000 * (time.monotonic() - stream.start - end))
            print(Path(path).stem, provider, delay, "ms", repr(result), flush=True)
        except Exception as exc:
            print(provider, str(exc) if type(exc) is RuntimeError else type(exc).__name__, flush=True)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wake", action="store_true",
                        help="Test joined commands using BOBBY_STT_PROVIDER and the installed wake model")
    parser.add_argument("clips", nargs="+")
    args = parser.parse_args()
    for name in args.clips:
        compare(name, args.wake)
