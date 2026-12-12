"""Audio routing regression checks. No real microphone or speaker required."""
import os
import unittest
from unittest.mock import patch

import numpy as np
from bobby_engine import safe_play_pcm


class TestAudio(unittest.TestCase):
    def test_mixer_and_isolated_qa(self):
        for qa in ("0", "1"):
            with self.subTest(qa=qa), patch.dict(os.environ, BOBBY_QA_MODE=qa), \
                    patch("shutil.which", return_value="/usr/bin/pw-play"), \
                    patch("subprocess.Popen") as launch:
                launch.return_value.returncode = 0
                self.assertTrue(safe_play_pcm(np.zeros(240, dtype=np.int16), 24000))
                args = launch.call_args.args[0]
                self.assertEqual(args[0], "pw-play")
                self.assertEqual("--target" in args, qa == "1")
                self.assertEqual("bobby_test_speaker" in args, qa == "1")

    def test_failed_player_is_not_a_successful_chime(self):
        with patch.dict(os.environ, BOBBY_QA_MODE="0"), patch("shutil.which", return_value="pw-play"), \
                patch("subprocess.Popen") as launch:
            launch.return_value.returncode = 1
            with self.assertRaises(RuntimeError):
                safe_play_pcm(np.zeros(240, dtype=np.int16), 24000)


if __name__ == "__main__":
    unittest.main()
