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

## When the alarm rings

Tap **Stop** to end just this alarm. You can also say “Stop” while it's ringing if the mic is on. **Snooze** gives you more time. **Start my day** runs the linked routine. An unattended chime stops after one minute.

**Mute Pi** in the top right silences the Pi speaker, including future alarms, music and Bobby's voice. Tap **Unmute Pi** before bed if you want to hear the morning alarm. The microphone has its own switch in Settings.

## Back to fullscreen

On the Pi desktop, double-click **Open Bobby**. If the desktop asks, choose **Execute**. You can also find **Open Bobby** under Accessories or run `~/bobby/open-bobby.sh` in a Pi terminal. Leave the display open for scheduled alarms. Closing it stops the clock that checks them, even when the voice service stays on.

Mission Control installs these shortcuts with the full code upload. To recreate them on the Pi, run `bash ~/bobby/open-bobby.sh --install`.

## Teach Bobby a Pokémon name

Say **Hey Bobby**, wait for the chime, then **scan Rayquaza**. Try **scan number 384** too. The star saves favorites. **Family** shows other species from the same evolution family.

Try **scan Nidoran**. When you see two cards, tap one or say **Hey Bobby**, then **the second one**. Just picking a card opens it once.

To make a correction stick, tap **Teach this name**. Check both boxes before saving. You can also open **Teach Bobby** to enter a sound-alike yourself. Try “rain dragon” for Rayquaza. Repeat the scan, then use **Forget** to see what changes. These shortcuts are private to this browser and don't change the shared speech model. A real Pokédex name always wins over a shortcut.

See [Family activity and conversations](conversations.md) for hands-free choices, listening windows and the family timeline.
