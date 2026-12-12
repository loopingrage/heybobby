import datetime as dt
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, Mock

from bobby_local import LocalAnswers, wifi_area, posted
from bobby_engine import BobbyAssistant, Turn
import bobby_family
import bobby_school


class LocalTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "places.json"
        self.directory = {"reference":[40,-74],"places":[
            dict(name="B", category="ice cream", point=[42,-74]),
            dict(name="A", category="ice cream", point=[40.2,-74],
                 verified="2026-12-10", exceptions_checked_through="2026-12-31",
                 exceptions={"2026-12-25":"closed"}, hours={"5":"09:00-17:00"})]}
        self.path.write_text(json.dumps(self.directory))
        self.local = LocalAnswers(self.path)

    def test_order_and_followups(self):
        reply, ctx = self.local.answer("Where's the closest ice cream shop?")
        self.assertIn("A is closest", reply)
        self.assertIn("open now", self.local.answer("Is it open?", ctx, dt.datetime(2026,12,12,10))[0])
        self.assertIn("closed today", self.local.answer("Is it open?", ctx, dt.datetime(2026,12,25))[0])
        reply, ctx = self.local.answer("What about the second one?", ctx)
        self.assertTrue(reply.startswith("B."))
        self.assertIn("can't confirm", self.local.answer("When does it close?", ctx)[0])
        self.assertIsNone(self.local.answer("open scanner"))
        self.assertIsNone(self.local.answer("scan Charizard"))
        self.assertIn("can't confirm", posted(self.directory["places"][1], dt.datetime(2027,1,16)))

    def test_weather_offline(self):
        self.local.forecast(dict(temp=50,wind=5,rain=68,condition="Rain"))
        self.assertIn("umbrella",self.local.answer("Do I need an umbrella?")[0])
        self.assertNotIn("50",self.local.answer("Forecast tomorrow?")[0])
        self.local.forecast(None)
        self.assertNotIn("50",self.local.answer("What is the weather?")[0])

    @patch("bobby_local.requests.post")
    @patch("bobby_local.subprocess.run")
    def test_wifi_minimization(self, run, post):
        run.return_value.stdout = (b"00:11:22:33:44:55:90:private\n00:11:22:33:44:56:70:school\n"
                                   b"02:11:22:33:44:57:99:hidden\n00:11:22:33:44:58:99:skip_nomap")
        post.return_value.json.return_value = dict(accuracy=200, location={"lat":40.123,"lng":-74.321})
        self.assertEqual(wifi_area(), dict(latitude=40.1,longitude=-74.3))
        data = post.call_args.kwargs["json"]
        self.assertEqual(len(data["wifiAccessPoints"]), 2)
        self.assertNotIn("school", str(data))
        self.assertFalse(data["considerIp"])
        post.return_value.json.return_value = dict(fallback="ipf")
        self.assertIsNone(wifi_area())

    def test_parent_files(self):
        with patch.object(bobby_family, "DIRECTORY", self.path), patch.object(bobby_school, "ROOT", self.path.parent):
            payload = dict(kind="school", files=[dict(name="class.csv", text="subject,title,due\nArt,Sketch,"+dt.date.today().isoformat())])
            self.assertEqual(bobby_family.apply(payload),1)
            self.assertIn("Sketch", bobby_school.answer("What assignments are due?"))
            self.assertEqual(bobby_family.apply(dict(kind="clear-school")),0)
            payload["files"][0]["name"] = "../unsafe.csv"
            with self.assertRaises(ValueError):
                bobby_family.apply(payload)

    def test_private_reply(self):
        a = BobbyAssistant.__new__(BobbyAssistant)
        a.turn, a.qa_mode = Turn(True), False
        a.local_answers = self.local
        a.ask_gemini, a.on_response, a._deliver = Mock(), Mock(), Mock()
        with patch("bobby_school.answer", return_value="Fictional homework"):
            a._handle_prompt("what homework is due?")
        a.ask_gemini.assert_not_called()
        a.on_response.assert_not_called()
        self.assertTrue(a._deliver.call_args.args[0]["private"])
