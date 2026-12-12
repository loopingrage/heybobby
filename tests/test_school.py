"""Fictional school events only. No real calendar or browser required."""
from datetime import datetime
import tempfile
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

import bobby_school as school


NOW = datetime(2026, 12, 12, 9, tzinfo=school.ZONE)


def event(uid, title="Due: Read chapter 4", **values):
    return ("English", dict(id=uid, summary=title, description="Secret text", attendees=["private"],
                            start=values.pop("start", {"dateTime":"2026-12-14T01:00:00Z"}), **values))


class TestSchool(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name) / "school"
        patcher = patch.object(school, "ROOT", root)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_minimal_deduplicated_snapshot(self):
        data = school.snapshot([event("a"), event("a"), event("b", "Staff meeting"),
                                event("c", status="cancelled"), event("d", start={"date":"2028-01-01"})], now=NOW)
        self.assertEqual(len(data["items"]), 1)
        self.assertNotIn("Secret", str(data))
        self.assertNotIn("private", str(data))
        school.save("agenda.json", data)
        self.assertEqual((school.ROOT / "agenda.json").stat().st_mode & 0o777, 0o600)
        self.assertIn("Tomorrow at 5:00 PM", school.answer("What homework is due tomorrow?", NOW))
        self.assertIn("chapter 4", school.answer("What English assignments are due this week?", NOW))
        self.assertNotIn("chapter 4", school.answer("What math is due?", NOW))
        self.assertIsNone(school.answer("Add homework", NOW))
        self.assertIsNone(school.answer("Tell me a joke", NOW))

    def test_local_completion_and_reschedule(self):
        data = school.snapshot([event("a")], now=NOW)
        school.save("agenda.json", data)
        key = data["items"][0]["id"]
        school.view(key, NOW)
        school.save("agenda.json", school.snapshot([event("a", start={"date":"2026-12-15"})], now=NOW))
        self.assertTrue(school.view(now=NOW)["items"][0]["done"])
        self.assertNotIn("chapter", school.answer("What's due?", NOW))
        school.view(key, NOW)
        self.assertIn("chapter", school.answer("What homework is due Tuesday?", NOW))
        self.assertIn("over a day old", school.answer("What's due?", NOW.replace(day=14)))
        school.save("agenda.json", school.snapshot([], now=NOW))
        self.assertEqual(school.view(now=NOW)["items"], [])

    def test_local_only(self):
        req = Mock(client_address=("127.0.0.1", 5600),
                   headers={"Origin": "http://localhost:8080", "Host":"localhost:8080",
                            "Content-Type":"application/json"})
        school.handle(req, {}, 8080, False)
        req._send_json.assert_called_with({})
        school.handle(req, {}, 8080, True)
        req._send_json.assert_called_with({}, 403)
        req.headers["Origin"] = "https://elsewhere.example"
        school.handle(req, {}, 8080, False)
        req._send_json.assert_called_with({}, 403)
        req.client_address = ("192.0.2.1", 5600)
        req.headers["Origin"] = "http://localhost:8080"
        school.handle(req, {}, 8080, False)
        req._send_json.assert_called_with({}, 403)

    def test_local_refresh_preserves_last_good_copy(self):
        path = school.ROOT.parent / "math.csv"
        today = datetime.now(school.ZONE).date()
        path.write_text(f"id,subject,title,due\nA,Math,Decimals,{today}\n")
        self.assertEqual(school.refresh([path]), 1)
        self.assertIn("Decimals", school.answer("What math homework is due today?"))
        path.write_text("incorrect,columns\n")
        with self.assertRaises(ValueError):
            school.refresh([path])
        self.assertIn("Decimals", school.answer("What's due?"))
        with self.assertRaises(ValueError):
            school.refresh([])

    def test_ics(self):
        try:
            import icalendar
        except ImportError:
            self.skipTest("Optional ICS reader not installed")
        path = school.ROOT.parent / "Science.ics"
        path.write_text("BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:1\n"
                        "DTSTART;VALUE=DATE:20261213\nSUMMARY:Due: Project\nEND:VEVENT\nEND:VCALENDAR\n")
        entry = school.snapshot(school.imported([path]), now=NOW)["items"][0]
        self.assertEqual(entry["subject"], "Science")
        self.assertEqual(entry["title"], "Project")
        self.assertEqual(entry["clock"], "")
