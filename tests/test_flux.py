"""Offline tests for command streaming. No microphone or API key needed."""
import json
import threading
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

import numpy as np

from bobby_engine import AppToolBroker, BobbyAssistant, Turn
from bobby_flux import FluxStream, endpoint


class FluxTests(unittest.TestCase):
    def setUp(self):
        self.bobby = BobbyAssistant.__new__(BobbyAssistant)
        self.bobby.turn = Turn(True)
        self.bobby.running = True
        self.bobby.muted = False
        self.bobby.tool_broker = AppToolBroker()
        self.bobby.on_state_change = Mock()
        self.bobby.on_audio_level = Mock()
        self.bobby.record = Mock()
        self.follow = Turn(True)
        self.follow.mode = "choose"

    def test_protocol(self):
        query = parse_qs(urlsplit(endpoint(["mr mime", "eevee"])).query)
        self.assertEqual(query["keyterm"], ["mr mime", "eevee"])
        self.assertEqual(query["mip_opt_out"], ["true"])
        self.assertEqual(query["encoding"], ["linear16"])
        self.assertNotIn("keyterm", parse_qs(urlsplit(endpoint([])).query))

    def test_only_end_of_turn_commits(self):
        socket = Mock()
        socket.recv.side_effect = [TimeoutError()] + [
            json.dumps(dict(type="TurnInfo", event=event, transcript=text))
            for event, text in [("Update", "one"), ("EagerEndOfTurn", "one"),
                                ("TurnResumed", "one"), ("EndOfTurn", "one more")]]
        with patch("bobby_flux.threading.Thread"):
            flux = FluxStream("test", [], lambda: False)
        flux.send(b"pcm")
        flux._pump(socket)
        socket.send.assert_called_once_with(b"pcm")
        self.assertTrue(flux.done.is_set())
        self.assertEqual(flux.text, "one more")

    @patch("bobby_flux.FluxStream")
    def test_followup_silence_stays_local(self, connect):
        mic = Mock()
        mic.read.return_value = np.zeros(1280, dtype=np.int16), False
        with patch("bobby_engine.time.monotonic", side_effect=[0, 1, 11]):
            self.assertEqual(self.bobby._stream_deepgram(mic, 16000, self.follow), ("", 0))
        connect.assert_not_called()

    @patch("bobby_flux.FluxStream")
    def test_followup_preroll_and_raw_audio(self, connect):
        flux = connect.return_value
        flux.done = threading.Event()
        flux.error = None
        flux.text = "Number one."
        frames = [np.full(1280, level, dtype="<i2") for level in (0, 800, 900)]
        mic = Mock()
        mic.read.side_effect = [(f, False) for f in frames]

        def sent(frame):
            if frame == frames[-1].tobytes():
                flux.done.set()

        flux.send.side_effect = sent
        self.assertEqual(self.bobby._stream_deepgram(mic, 16000, self.follow), ("Number one.", 240))
        self.assertEqual([args[0][0] for args in flux.send.call_args_list],
                         [f.tobytes() for f in frames])

    @patch("bobby_flux.FluxStream")
    def test_mute_or_cancel_discards_late_result(self, connect):
        for mode in ["mute", "touch"]:
            flux = connect.return_value
            flux.done = threading.Event()
            flux.text = "Start music"
            flux.error = None
            self.bobby.muted = False

            def interrupt(_):
                if mode == "mute":
                    self.bobby.muted = True
                else:
                    self.bobby.turn.cancel.set()
                flux.done.set()

            flux.send.side_effect = interrupt
            mic = Mock()
            mic.read.return_value = np.ones(1280, dtype=np.int16), False
            self.assertEqual(self.bobby._stream_deepgram(mic, 16000), ("", 0))

    def test_bounded_backlog(self):
        with patch("bobby_flux.threading.Thread"):
            flux = FluxStream("test", [], lambda: False)
        for _ in range(flux.frames.maxsize):
            flux.send(b"pcm")
        with self.assertRaisesRegex(RuntimeError, "stalled"):
            flux.send(b"pcm")
        self.assertTrue(flux.done.is_set())

    @patch.dict("os.environ", BOBBY_STT_PROVIDER="deepgram")
    def test_no_batch_upload_on_provider_failure(self):
        mic = Mock()
        self.bobby.transcribe_wit = Mock()
        with patch.object(self.bobby, "_stream_deepgram", side_effect=RuntimeError("offline")):
            with self.assertRaisesRegex(RuntimeError, "offline"):
                self.bobby._capture_command(mic, 16000, None)
        mic.stop.assert_called_once()
        self.bobby.transcribe_wit.assert_not_called()

    @patch("bobby_flux.FluxStream")
    def test_timeout_never_dispatches_partial(self, connect):
        flux = connect.return_value
        flux.done = threading.Event()
        flux.text = "Play"
        mic = Mock()
        mic.read.return_value = np.ones(1280, dtype=np.int16), False
        with patch("bobby_engine.time.monotonic", side_effect=[0, 1, 13]):
            self.assertEqual(self.bobby._stream_deepgram(mic, 16000), ("", 80))
        self.assertTrue(flux.done.is_set())
