import unittest
import threading
from unittest.mock import Mock, patch, call

import numpy as np

from bobby_engine import MicDisconnected, PipeWireInputStream, default_physical_mic
from test_turns import assistant


class MicrophoneTests(unittest.TestCase):
    @patch("bobby_engine.subprocess.check_output")
    def test_never_fall_back_to_speakers(self, query):
        for source in ["alsa_output.hdmi.monitor", "bobby_test_mic", "alsa_input.usb.monitor"]:
            query.return_value = source
            with self.assertRaises(MicDisconnected):
                default_physical_mic()
        query.return_value = "alsa_input.usb-MOVO\n"
        self.assertEqual(default_physical_mic(), "alsa_input.usb-MOVO")

    @patch("bobby_engine.subprocess.Popen")
    @patch("bobby_engine.select.select")
    def test_stall_and_eof_reap_reader(self, select, spawn):
        proc = spawn.return_value
        with PipeWireInputStream("alsa_input.usb") as stream:
            self.assertNotIn("stream.capture.sink=true", spawn.call_args.args[0])
            select.return_value = ([], [], [])
            with self.assertRaises(MicDisconnected):
                stream.read(1280)
        proc.terminate.assert_called_once()
        proc.stdout.close.assert_called_once()
        with PipeWireInputStream() as stream:
            self.assertIn("stream.capture.sink=true", spawn.call_args.args[0])
            select.return_value = ([proc.stdout], [], [])
            proc.stdout.read.side_effect = [b"\x00\x01", b""]
            with self.assertRaises(MicDisconnected):
                stream.read(1280)

    @patch("bobby_engine.time.sleep")
    @patch("bobby_engine.default_physical_mic")
    @patch("bobby_engine.PipeWireInputStream")
    def test_hotplug(self, capture, source, sleep):
        a = assistant()
        a.pipewire_mic = True
        a.display_wake = a.model_key = "Hey Bobby"
        a.wake_threshold = .8
        a._wake_cooldown_until = 0
        a.gemini_model = "test"
        a.oww = Mock()
        a._reset_wakeword = Mock()
        a._manual_trigger = threading.Event()
        a._text_lock = threading.Lock()
        a._text_queue = []
        source.side_effect = ["alsa_input.old", MicDisconnected(), "alsa_input.new"]
        stream = capture.return_value.__enter__.return_value
        stream.read.side_effect = [MicDisconnected(), (np.zeros(1280, dtype=np.int16), False)]
        def predict(frame):
            a.running = False
            return {}
        a.oww.predict.side_effect = predict
        a.run_loop()
        self.assertEqual([c.kwargs["target"] for c in capture.call_args_list], ["alsa_input.old", "alsa_input.new"])
        a._reset_wakeword.assert_called_once()
        self.assertIsNotNone(a.last_wake_frame)
        self.assertIn(call("MIC_OFFLINE","Reconnecting mic…"),a.on_state_change.call_args_list)
        self.assertEqual(a.on_state_change.call_args.args[0], "IDLE")
        a.record.assert_any_call("capture",status="reconnected")
