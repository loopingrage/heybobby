# Morning tour for Myles and Papa

Try these in any order. The first two work without a network connection.

## A little house with eyes

Tap the lookout with the flag on the clock. Papa closes his eyes. Myles draws a mystery object on the grid, then Papa gets three guesses. Switch roles. **Clear drawing** has an undo if someone gets a little too quick with the button.

![Pixel postcards on the simulated display](../screenshots/pixel-postcards.png)

Try lighting just the leftmost square of an empty row. The readout says `10000000`. Move the light one square right. What changed? There are eight switches in a row. That's eight bits, or one byte. How many bytes would it take to store this whole picture?

Your drawing stays on the device until you clear or reload it. There's no send button. Pass the screen to the other player.

## My moment

Open **My moment** when you get home. Pick one quest for ten quiet minutes, take five for yourself, or get one idea for something to do away from the screen. **I'm good** works too.

Tap the countdown to end early. It doesn't ring, mark work finished, or keep score. Use **Alarms** if you need an audible timer. The quiet countdown resets when the display reloads.

## Who made the rules?

Open **My Apps → Rotom Card Scanner**. Scan a Pokémon and guess which numbers the app looked up. Tap **Flip card** to check. Card HP and damage are rules in the app. If you and Papa designed a tournament, what would make the game fair?

## Make a change together

Open **Studio**. Ask for one small change. Try “Make a card that gives me one drawing idea when I tap. Use only ideas we write together. Wait for me to tap again.”

1. Read the proposed change together. Look for things it saves, services it calls and voice tools it offers. Open **Inspect code** to see the proposed and current sources.
2. Pick **Keep current version** or **Install in Studio**. Installing runs the code on the laptop. A built-in screen change runs with the display's own access. Review those especially carefully.
3. Try one unexpected input. If the change doesn't feel right, **Undo install** restores the previous local set of cards while it still matches the last install. It leaves chats, saved app data and the Pi alone.
4. Use **Push to Pi** when the two of you want the installed cards on the display. The Git button is a separate publishing action.

## What goes where?

The Pi listens for its wake word locally. The normal cloud voice path sends a short audio clip to Wit.ai, then words and selected context to Gemini, and reply text to ElevenLabs. Studio uses cloud services too. Leave passwords and private details out of conversations and test prompts.

**Settings → Review saved facts** lets you pick one saved fact. Voice requests to forget something open this same review. Confirm on screen. Recent conversation, Studio sessions, the other device and provider records are separate. Clearing one doesn't erase the others.

[More challenges](builder-challenges.md) · [Implementation and checks](implementation.md)
