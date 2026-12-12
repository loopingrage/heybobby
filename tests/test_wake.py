"""Wake handoff tests with synthetic input blocks and no physical audio."""
import unittest
from unittest.mock import Mock, patch

import numpy as np

from bobby_engine import BobbyAssistant, Turn, after_wake, scanner_command


class WakeTests(unittest.TestCase):
    def setUp(self):
        self.a = BobbyAssistant.__new__(BobbyAssistant)
        self.a.running = True
        self.a.muted = False
        self.a.turn = Turn(True)
        self.mic = Mock()
        self.history = [np.full((3840, 1), value, dtype=np.int16) for value in (10, 20, 30)]

    def handoff(self, levels, overflow=-1):
        self.mic.read.side_effect = [(np.full((3840, 1), level, dtype=np.int16), i == overflow)
                                     for i, level in enumerate(levels)]
        return self.a._wake_handoff(self.mic, 3840, self.history)

    def test_continuous_preserves_order_and_original_rate(self):
        stream = self.handoff([2100, 2400, 0, 1800, 1700])
        self.mic.stop.assert_not_called()
        self.assertEqual([stream.read(3840)[0][0, 0] for _ in range(8)],
                         [10, 20, 30, 2100, 2400, 0, 1800, 1700])
        stream.stop()
        self.mic.stop.assert_called_once()

    def test_pause_or_single_click_uses_chime(self):
        self.assertIsNone(self.handoff([1200, 0, 900, 0]))
        self.assertIsNone(self.handoff([0, 0, 0, 0]))

    def test_interruption_discards_buffer(self):
        self.a.turn.cancel.set()
        self.assertIsNone(self.handoff([900] * 4))
        self.mic.read.assert_not_called()

    def test_overflow_drops_stale_blocks(self):
        stream = self.handoff([1000, 1100, 1200, 1300], overflow=2)
        self.assertEqual(stream.read(3840)[0][0, 0], 1200)

    def test_scanner_and_prefix(self):
        self.assertEqual(after_wake("Hey Bobby, set a timer."), "set a timer.")
        self.assertEqual(after_wake("Tell me about Bobby."), "Tell me about Bobby.")
        self.assertEqual(after_wake("Bobby!"), "")
        result = scanner_command(after_wake("Scancharizard."), {"visible": True})
        self.assertEqual(result["params"]["name"], "charizard")

    @patch.dict("os.environ", BOBBY_STT_PROVIDER="deepgram")
    def test_quick_capture_skips_chime_and_wav(self):
        self.a.qa_mode = False
        self.a.on_state_change = self.a.record = Mock()
        self.a._stream_deepgram = Mock(return_value=("Hey Bobby, what time is it?", 1440))
        self.a._record_from_stream = Mock()
        stream = self.handoff([1100] * 4)
        self.assertEqual(self.a._capture_command(stream, 48000, None), "what time is it?")
        self.a._record_from_stream.assert_not_called()
