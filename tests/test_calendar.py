"""Synthetic desktop calendars. No real account or D-Bus required."""
import datetime as dt
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import bobby_calendar
import bobby_school as school


@unittest.skipUnless(importlib.util.find_spec("icalendar"), "Requires icalendar")
class CalendarTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        patcher = patch.object(school, "ROOT", Path(temp.name))
        patcher.start()
        self.addCleanup(patcher.stop)
        self.config = {"calendars":[{"uid":"test","subject":"Art"}]}
        school.save("sources.json", self.config)
        self.now = dt.datetime(2026,12,14,10,tzinfo=school.ZONE)
        self.ics = "BEGIN:VEVENT\r\nUID:example\r\nDTSTART;VALUE=DATE:20261215\r\nSUMMARY:Sketch\r\nEND:VEVENT\r\n"

    @patch("bobby_calendar.desktop", return_value=(None, {"test":object()}))
    @patch("bobby_calendar.read_calendar")
    def test_automatic_refresh(self, reader, desktop):
        reader.return_value = [self.ics]
        for _ in range(2):
            self.assertEqual(bobby_calendar.sync(self.config,self.now), 1)
        self.assertIn("Sketch",school.answer("What's due tomorrow?", self.now))
        reader.side_effect = RuntimeError
        with self.assertRaises(RuntimeError):
            bobby_calendar.sync(self.config,self.now)
        self.assertIn("Sketch", school.answer("What's due tomorrow?", self.now))
        self.assertTrue(school.view(now=self.now+dt.timedelta(minutes=65))["stale"])
        reader.side_effect = None
        reader.return_value = []
        bobby_calendar.sync(self.config,self.now)
        self.assertEqual(school.view(now=self.now)["items"], [])

    @patch("bobby_calendar.desktop", return_value=(None, {"test":object()}))
    @patch("bobby_calendar.read_calendar", return_value=[])
    def test_removed_sources_are_not_resurrected(self, reader, desktop):
        (school.ROOT/"sources.json").unlink()
        with self.assertRaises(RuntimeError):
            bobby_calendar.sync(self.config,self.now)
        self.assertIsNone(school.view())
