"""Short-lived conversational state. A new turn invalidates all older work."""
import re
import threading
import time

WINDOWS = {"answer": 10, "choose": 10, "confirm": 10, "explore": 6}


def words(text):
    return re.sub(r"[^\w]+", " ", str(text).lower()).strip()


def selection(text, options):
    phrase = re.sub(r"^(?:hey bobby |bobby )", "", words(text))
    phrase = re.sub(r"^(?:pick |choose |select |option )?(?:the )?(?:number )?", "", phrase)
    phrase = re.sub(r" please$", "", phrase)
    for index, name in enumerate(options[:3], 1):
        synonyms = ("first one 1", "second two 2", "third three 3")[index-1].split()
        if phrase == words(name) or phrase in synonyms or phrase == synonyms[0] + " one":
            return index
    return None


def cancelled(text):
    return words(text) in {"stop", "cancel", "never mind", "nevermind", "no thanks", "thanks",
                           "thank you", "that s all", "that is all", "i m done", "cool thanks"}


class Turn:
    def __init__(self, voice=False):
        self.voice = voice
        self.cancel = threading.Event()
        self.ready = threading.Event()
        self.mode = "complete"
        self.options = []
        self.resume = None
        self.until = 0
        self.depth = 0
        self.origin = "initial"

    def arm(self, mode, options=(), resume=None):
        if self.voice and not self.cancel.is_set() and mode in WINDOWS and self.depth < 6:
            self.mode = mode
            self.options = list(options)[:3]
            self.resume = resume
            self.until = time.monotonic() + WINDOWS[mode]
            self.ready.set()

    def pending(self):
        return self.ready.is_set() and not self.cancel.is_set() and time.monotonic() < self.until


def result_prompt(tool, result):
    """Speak only data from the acknowledged tool invocation."""
    if not isinstance(result, dict):
        return "I couldn't check the result.", "complete", []
    items = result.get("choices")
    choices = [x[:60] for x in items[:3] if isinstance(x, str)] if isinstance(items, list) else []
    if choices:
        names = ". ".join(f"{n}, {name}" for n,name in enumerate(choices,1))
        prompt = str(result.get("spoken") or "Which one?")[:200]
        return f"{names}. {prompt}", "choose", choices
    if result.get("success") is False or result.get("ok") is False:
        if result.get("choices") == []:
            return "I missed that name. Which Pokémon or Pokédex number?", "answer", []
        return "I couldn't load that. Please try again.", "complete", []
    if tool in ("scan_card", "choose_card") and result.get("loaded"):
        name = str(result["loaded"])[:60]
        kinds = " and ".join(result.get("types") or [])
        hp = result.get("hp")
        return f"{name}. " + (f"{kinds} type. " if kinds else "") + (f"{hp} card HP." if hp else ""), "explore", []
    if tool == "toggle_shiny":
        return ("Shiny" if result.get("shiny") else "Normal") + " artwork.", "explore", []
    mode = result.get("mode", "complete")
    return str(result.get("spoken") or "Done.")[:500], mode if mode in WINDOWS else "complete", []
