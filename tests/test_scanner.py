import unittest
from unittest.mock import Mock, patch
from bobby_engine import BobbyAssistant, SCANNER_ID, scanner_command, scanner_hints


class TestScanner(unittest.TestCase):
    def test_context(self):
        state = dict(visible=True, pokedexId=25, favoriteIds=[384, "private"], choiceCount=2)
        self.assertEqual(scanner_command("Hey Bobby, scan Ray Quasar!", state)["params"]["name"], "Ray Quasar")
        self.assertEqual(scanner_command("the second one", state)["params"]["position"], 2)
        for phrase in ("third", "play the second one", "stop", "what time is it"):
            self.assertIsNone(scanner_command(phrase, state))
        for phrase, name in [('Scancharizard','charizard'),('Scandragonite','dragonite'),
                             ('Scand Greninja','Greninja'),('Scan rake was up','rake was up')]:
            self.assertEqual(scanner_command(phrase,state)['params']['name'], name)
        for phrase in ('scanner', 'scanning', 'scanned', 'scandal'):
            self.assertIsNone(scanner_command(phrase,state))
        hints = scanner_hints(state)
        self.assertIn("raichu", hints)
        self.assertIn("rayquaza", hints)
        self.assertNotIn("private", hints)
        state["visible"] = False
        self.assertIsNone(scanner_command("second", state))
        self.assertFalse(scanner_hints(state))

    @patch("bobby_engine.requests.post")
    def test_rejected_hints_retry_plain_speech(self, post):
        assistant = BobbyAssistant.__new__(BobbyAssistant)
        assistant.on_state_change = Mock()
        assistant.tool_broker = Mock()
        assistant.tool_broker.get_states.return_value = {SCANNER_ID: {"visible": True}}
        post.side_effect = [Mock(status_code=400), Mock(text='{"text":"scan mew"}')]
        with patch.dict("os.environ", WIT_AI_TOKEN="test"):
            self.assertEqual(assistant.transcribe_wit(b"speech"), "scan mew")
        self.assertIn("entities=", post.call_args_list[0].args[0])
        self.assertNotIn("entities=", post.call_args_list[1].args[0])


if __name__ == '__main__':
    unittest.main()
