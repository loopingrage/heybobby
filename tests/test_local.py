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

    def test_weather_voice_and_network_switch(self):
        from test_turns import assistant
        a = assistant()
        a.local_answers = self.local
        with self.assertRaises(ValueError):
            self.local.forecast(dict(temp=70,wind=4,rain=1,condition="private text"))
        self.local.forecast(dict(temp=70,wind=4,rain=1,condition="Clear"),"one")
        with patch("bobby_network.network",return_value="one"), patch("bobby_engine.speech_provider",return_value="deepgram"):
            a._handle_prompt("what's the weather at private address?")
            self.assertTrue(a.turn.cancel.wait(2))
            self.assertIn("70 degrees",a.speak_elevenlabs.call_args.args[0])
            self.assertNotIn("private address",str(a.on_response.call_args))
        with patch("bobby_network.network",return_value="two"):
            self.assertNotIn("70",self.local.answer("weather")[0])

    def test_private_speech_finishes(self):
        from test_turns import assistant
        a = assistant()
        a.display_wake = "Hey Bobby"
        a._speak_local = Mock(return_value=True)
        a._deliver(dict(private=True,spoken="secret",mode="complete"),a.turn)
        self.assertTrue(a.turn.cancel.wait(2))
        self.assertEqual([c.args[0] for c in a.on_state_change.call_args_list],["SPEAKING","IDLE"])
        self.assertNotIn("secret",str(a.on_state_change.call_args_list))
        a.speak_elevenlabs.assert_not_called()

    def test_ip_consent_and_roaming(self):
        import bobby_network as net
        with patch.object(net,"AUTO",self.path.parent / "consent"), patch.object(net,"network",return_value="one") as network, patch.object(net,"city_area") as city:
            with self.assertRaises(ValueError):
                net.handle("city",{"network":"one"})
            city.assert_not_called()
            net.handle("automatic",{"enabled":True})
            network.side_effect = ["one","two"]
            with self.assertRaises(ValueError):
                net.handle("city",{"network":"one"})
            net.handle("automatic",{"enabled":False})
            self.assertFalse(net.AUTO.exists())

    def test_password_not_in_argv(self):
        import bobby_network as net
        with patch.object(net.subprocess,"run") as run:
            run.return_value.stdout = b'{"ok":true}'
            net.handle("join",dict(id="fake",password="test password"))
            self.assertNotIn("test password",str(run.call_args.args))
            self.assertIn(b"test password",run.call_args.kwargs["input"])

    def test_voice_refresh_between_turns(self):
        from bobby_engine import current_voice_id
        with patch("bobby_engine.os.path.expanduser",return_value=str(self.path)):
            for voice in ("first_voice","second_voice"):
                self.path.write_text("ELEVENLABS_VOICE_ID="+voice+"\n")
                self.assertEqual(current_voice_id(), voice)
