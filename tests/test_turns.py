import threading
import unittest
from unittest.mock import Mock

import numpy as np
from bobby_engine import BobbyAssistant, AppToolBroker, SCANNER_ID, scanner_command
from bobby_turns import Turn, selection, result_prompt


def assistant():
    a = BobbyAssistant.__new__(BobbyAssistant)
    a.tool_broker = AppToolBroker()
    a.tool_broker.update_state(SCANNER_ID,dict(visible=True,currentPokemon="Rayquaza",
        choiceCount=3,options=["Charizard","Charmander","Charmeleon"]))
    a.turn = Turn(True)
    a._history = []
    a._entry_num = 1
    a._ringing = a.muted = a.speaker_muted = a.media_active = a.qa_mode = a._tts_speaking = False
    a.running = True
    a.record = Mock()
    a.on_state_change = Mock()
    a.on_audio_level = Mock()
    a.on_response = Mock()
    a.speak_elevenlabs = Mock(return_value=True)
    a.ask_gemini = Mock(side_effect=AssertionError("must not use stale Gemini context"))
    return a


class TestTurns(unittest.TestCase):
    def test_charizard_after_rayquaza(self):
        a = assistant()
        def respond(cmd):
            self.assertFalse(cmd["queryOnly"])
            if cmd["tool"]=="scan_card":
                data = dict(success=False,choices=["Charizard","Charmander","Charmeleon"])
            else:
                self.assertEqual(cmd["params"], dict(position=1,expected="Charizard"))
                data = dict(success=True,loaded="Charizard",hp=160,types=["fire","flying"])
            self.assertTrue(a.tool_broker.resolve_result(cmd["requestId"], data))
        a.on_ui_command = respond
        a._handle_prompt("scan char")
        self.assertTrue(a.turn.ready.wait(1))
        self.assertEqual(a.turn.mode, "choose")
        self.assertIn("Charmander", a.speak_elevenlabs.call_args.args[0])
        first = a.turn
        a.turn = Turn(True)
        a._handle_prompt("number one",first)
        self.assertTrue(a.turn.ready.wait(1))
        self.assertEqual(a.turn.mode,"explore")
        self.assertEqual(a.speak_elevenlabs.call_args.args[0], "Charizard. fire and flying type. 160 card HP.")
        self.assertNotIn("Rayquaza", str(a.on_response.call_args))
        a.turn = Turn(True)
        a._handle_prompt("thanks",first)
        self.assertEqual(a.speak_elevenlabs.call_count,2)

    def test_wake_and_choice(self):
        state = assistant().tool_broker.get_states()[SCANNER_ID]
        for phrase in ("number one","1","the first one","Charizard","Hey Bobby, number 1"):
            self.assertEqual(scanner_command(phrase,state)["params"]["position"],1)
        self.assertIsNone(selection("four", state["options"]))
        self.assertNotIn("Rayquaza",result_prompt("choose_card",None)[0])

    def test_silence_and_touch_cancel(self):
        a = assistant()
        prev = Turn(True)
        prev.arm("choose")
        stream = Mock()
        stream.read.side_effect=lambda n: (np.zeros(n,dtype=np.int16),False)
        from unittest.mock import patch
        with patch("bobby_engine.time.monotonic", side_effect=[0] + [1]*125 + [11]):
            self.assertEqual(a._stream_command(stream,16000,follow=prev), ("",0))
        self.assertEqual(stream.read.call_count,125)
        a.interrupt_dialogue("touch")
        self.assertFalse(a._can_continue(a.turn))
        a._deliver({"spoken":"not allowed"}, a.turn)
        a.speak_elevenlabs.assert_not_called()

    def test_late_result_and_touch_only(self):
        a=assistant()
        def cancel(cmd):
            a.interrupt_dialogue("touch")
            self.assertTrue(a.tool_broker.resolve_result(cmd["requestId"],{"loaded":"wrong"}))
        a.on_ui_command=cancel
        a._handle_prompt("number one")
        a.on_response.assert_not_called()
        a.turn=Turn()
        a._deliver({"spoken":"quiet"},a.turn)
        a.speak_elevenlabs.assert_not_called()

    def test_no_reopening_on_media_or_mute(self):
        a=assistant()
        for key in ("media_active","muted","speaker_muted","_ringing"):
            setattr(a,key,True)
            self.assertFalse(a._can_continue(a.turn))
            setattr(a,key,False)

    def test_builtin_detail_and_timeout(self):
        a=assistant()
        a._deliver({"spoken":"What time?", "mode":"answer"},a.turn)
        self.assertTrue(a.turn.ready.wait(1))
        self.assertTrue(a.turn.pending())
        a.turn.until=0
        self.assertFalse(a.turn.pending())

    def test_entire_audio_loop_with_one_invocation(self):
        from unittest.mock import patch
        import time
        a = assistant()
        a.oww = a.mic_device = a.speaker_device = None
        a.gemini_model = "fake"
        a.display_wake = "Hey Bobby"
        a._manual_trigger = threading.Event()
        a._manual_trigger.set()
        a._text_queue = []
        a._text_lock = threading.Lock()
        a.stop_speaking = Mock()
        a.play_chime = Mock()
        a._stream_command = Mock(side_effect=[("scan char", 1760), ("number one", 1760), ("", 0)])
        frames = 0
        deadline = time.monotonic()+4
        def read(n):
            nonlocal frames
            if time.monotonic()>deadline:
                a.running=False
            time.sleep(.001)
            frames+=1
            return np.full(n,1000 if frames<=5 and a._stream_command.call_count<2 else 0,dtype=np.int16), False
        def start():
            nonlocal frames
            frames=0
        def respond(cmd):
            if cmd.get("tool"):
                data = (dict(choices=["Charizard","Charmander"]) if cmd["tool"]=="scan_card"
                        else dict(loaded="Charizard",types=["fire"],hp=160))
                a.tool_broker.resolve_result(cmd["requestId"],data)
        def record(event, **fields):
            if event=="end" and fields.get("reason")=="silence":
                a.running=False
        a.record = record
        a.on_ui_command = respond
        with patch("bobby_engine.pick_input_rate",return_value=16000), patch("bobby_engine.safe_play_pcm"), \
                patch("bobby_engine.sd.InputStream") as stream:
            fake = stream.return_value.__enter__.return_value
            fake.read.side_effect=read
            fake.start.side_effect=start
            a.run_loop()
        self.assertLess(time.monotonic(), deadline)
        self.assertEqual(a._stream_command.call_count,3)
        self.assertEqual(a.speak_elevenlabs.call_count,2)
        self.assertIn("Charizard", a.speak_elevenlabs.call_args.args[0])
        a.play_chime.assert_called_once()

    def test_missing_duration_is_collected_before_creating_timer(self):
        import json
        import os
        import tempfile
        from bobby_engine import CardStore
        a=assistant()
        del a.ask_gemini
        a.myles_profile=a.persona=""
        a.gemini_model="fake"
        a.age_filter="strict"
        a.gemini_client=Mock()
        a.gemini_client.models.generate_content.side_effect=[
            Mock(text=json.dumps(dict(mode="answer",spoken="How long?",action={"type":"start_timer","minutes":5}))),
            Mock(text=json.dumps(dict(mode="complete",spoken="Wrong guess",action={"type":"start_timer","seconds":2}))),
        ]
        with tempfile.TemporaryDirectory() as folder:
            a.card_store=CardStore(path=os.path.join(folder,"cards.json"))
            a._handle_prompt("Set a timer")
            self.assertTrue(a.turn.ready.wait(1))
            self.assertEqual(a.card_store.snapshot()["timers"],[])
            previous=a.turn
            a.turn=Turn(True)
            a.turn.depth=1
            a.turn.origin="answer"
            a._handle_prompt("Two seconds",previous)
            self.assertEqual(a.card_store.snapshot()["timers"][0]["duration_sec"],5)
            self.assertEqual(a.on_response.call_args.args[0]["spoken"],"Started 5 seconds.")
            self.assertFalse(a.turn.ready.wait(.1))
