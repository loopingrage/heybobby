import json
import tempfile
import unittest
from pathlib import Path
from bobby_activity import Activity


class TestActivity(unittest.TestCase):
    def test_trace_privacy_permissions_and_expiry(self):
        with tempfile.TemporaryDirectory() as root:
            log = Activity(Path(root) / "activity", now=lambda: 1700000000)
            log.write("wake")
            log.write("transcript", text="Scan Charizard", audio="secret")
            log.write("tap", control="item", value="secret")
            log.write("text", text="my password is secret")
            path = next(log.folder.glob("*.jsonl"))
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertNotIn("secret", path.read_text())
            rows = [json.loads(line) for line in path.read_text().splitlines()]
            self.assertEqual(rows[0]["turn"], rows[2]["turn"])
            self.assertNotEqual(rows[0]["turn"], rows[3]["turn"])
            log.now = lambda: 1700000000 + 15 * 86400
            log.write("boot")
            self.assertFalse(path.exists())

    def test_storage_failure_does_not_block_voice(self):
        with tempfile.NamedTemporaryFile() as f:
            self.assertFalse(Activity(f.name).write("wake"))
