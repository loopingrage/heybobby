"""Run with the Pi's venv. Uses only temporary fictional card data."""
import os
import tempfile
import unittest
from bobby_engine import CardStore


class TestMemory(unittest.TestCase):
    def test_voice_previews_and_tap_deletes_exactly_one(self):
        with tempfile.TemporaryDirectory() as folder:
            file = os.path.join(folder, 'cards.json')
            store = CardStore(path=file)
            hats = store.remember_fact("blue hats")
            bikes = store.remember_fact("blue bikes")
            request = {"type": "forget_fact", "fact": "blue"}
            self.assertEqual(store.apply_voice_action(request), request)
            self.assertEqual(len(store.snapshot()["memories"]), 2)
            self.assertFalse(store.forget_fact(""))
            self.assertFalse(store.forget_fact("stale"))
            self.assertTrue(store.forget_fact(hats["id"]))
            self.assertFalse(store.forget_fact(hats["id"]))
            self.assertEqual(CardStore(path=file).snapshot()["memories"], [bikes])


if __name__ == '__main__':
    unittest.main()
