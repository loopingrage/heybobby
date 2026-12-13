# Hey Bobby 👋

**A Raspberry Pi voice assistant built by Myles and Papa.** It lives on a seven-inch screen, knows the Pokédex, helps us get out the door in the morning, and has a tiny art studio hidden in the clock.

We wanted to answer a question together. If you could build an AI assistant for your own room, what would you actually want it to do?

Myles wanted a Pokémon scanner. Papa wanted a way to test a talking computer in a quiet house. We ended up building both, plus a workshop where we can invent the next thing together.

![Bobby Dex simulator showing sunrise, an eight-by-eight pixel heart, and a ten-minute quest](docs/tour/bobby.gif)

*Try it yourself. Tap the little house with the flag. Each row of the drawing is one byte. How many bytes does the heart need?*

[Features](#features-at-a-glance) · [Run the simulator](#run-the-simulator) · [Explore the silent QA lab](#test-the-pi-without-waking-the-house) · [See how Bobby listens](#one-wake-word-three-ways-to-finish) · [Home Automation](#home-automation) · [Build a mini app](#give-bobby-a-new-trick) · [Wire up a Pi](#build-the-real-thing)

## Features at a glance

### On the seven-inch Bobby Dex

| Feature | What you can do |
| --- | --- |
| 🎙️ **Hands-free conversation** | Say “Hey Bobby” or tap the mic. Answer a question, pick “number two” or ask a follow-up without repeating the wake word. A soft cue and a shrinking indicator tell you when Bobby is listening. |
| 🗣️ **Voice and touch together** | Start by voice and finish with a tap. Browse quietly by touch. Interrupt a spoken reply, mute the speakers or pause microphone listening independently. |
| 💡 **[Home Automation](#home-automation)** | Say “Hey Bobby, turn off the lights” from under the covers or start a 12-hour thermostat fan timer. In Mission Control, parents choose which Google Home devices Bobby can use. |
| 🌤️ **Lookout clock** | Watch the sun cross the lake and the stars come out. Turn on local weather for a tiny temperature reading, real sunrise and sunset times, clouds, fog, rain and snow. |
| 📚 **School calendar** | [Sync approved desktop calendars](docs/project-review/school.md), check off work locally and ask what’s due tomorrow. |
| 🍦 **Around town** | [Find a saved place](docs/project-review/location.md), ask “Is it open?” or check the weather before leaving. |
| 🧭 **Home and quests** | See the next alarm and today's open tasks. Add homework by subject and due date, set timed reminders and check things off as you go. |
| 🌱 **My moment** | Pick one quest for ten quiet minutes, take a five-minute break or get a single idea for something to do away from the screen. |
| ⏰ **Alarms and timers** | Choose sounds and snooze limits, link a wake-up to a routine, or just say “Stop” while it rings. Unattended chimes stop after a minute. |
| ☀️ **Morning routines** | Arrange a few extra minutes in bed, music, news, jokes and personal messages. Test the sequence at high speed, then pause, skip or stop it live. |
| 🎧 **Music** | Search radio stations, stream YouTube Music or play offline lo-fi. Control playback from the floating player or by voice. |
| 🌙 **Bedtime stories** | Pick a story or invent one, choose a narrator, mix in rain or spaceship sounds and let the soundscape drift on for up to 30 minutes. |
| 🔎 **Pokémon scanner** | Look up 1,025 species by name or Pokédex number. Compare stats, switch to shiny artwork, explore evolution families and star favorites. |
| 🧠 **Teach Bobby** | Choose among illustrated matches when speech gets fuzzy. Save a nickname or sound-alike on the device, try it again and forget it whenever you like. |
| 🎨 **Pixel postcards** | Find the hidden 8 × 8 drawing board, pass a mystery picture to a friend and see each row turn into binary as you draw. |
| 🧳 **Travel Wi-Fi** | Join a personal Wi-Fi network on the Pi touchscreen. Let weather follow the network or set a ZIP for each stop. |
| ⚙️ **Personal settings** | Follow sunrise and sunset or keep a light or dark display. Switch on low-glare bedside mode, change accent colors, adjust music filtering, review saved facts individually or clear recent conversation. |

<p align="center">
  <img src="docs/tour/clock-noon.png" width="32%" alt="Noon sunlight over the lookout">
  <img src="docs/tour/clock-rain.png" width="32%" alt="Rain falling over the lake">
  <img src="docs/tour/clock-night.png" width="32%" alt="Moonlight and stars above the cabin">
</p>

*One clock, three skies. These previews use sample weather.* The landscape follows local time offline. In **Settings → Clock weather**, choose **Use my area** or enter a nearby US ZIP. [Open-Meteo](https://open-meteo.com/) receives the ZIP you look up and rounded coordinates for forecast requests. Only the rounded area is saved on the device. **Turn off** clears it.

![The Golden Gate Bridge at dusk, Tokyo Tower at night and a Lake Tahoe ski lift in the morning](docs/tour/clock-scenes.png)

**Pick a view in Settings → Clock scene.** Watch a sailboat cross San Francisco Bay, catch the train below Tokyo Tower, ride the chairlift over Lake Tahoe or return to the original Lookout. Every scene follows your local time and weather. In **Appearance**, Auto uses the forecast’s sunrise and sunset or 6 AM to 6 PM offline. Choose Light or Dark to override it. Bedside Night Mode takes priority until you turn it off.

**Taking Bobby along?** Install Auto-start in Mission Control before leaving. On the Pi, open **Settings → Wi-Fi networks**, pick a WPA2 or WPA3 personal network and enter the password on the touchscreen. NetworkManager saves successful connections. The picker skips the family log. Hotel login pages, hidden networks and enterprise sign-ins need the desktop.

Enable **Settings → Clock weather → Automatic city** to estimate the city at startup and when the network profile changes. [ipwho.is](https://ipwhois.io/documentation) sees the public IP. Open-Meteo gets coordinates rounded to a tenth of a degree. A VPN or ISP can put you in the wrong city. Enter a ZIP to override the estimate for this network. **Turn off** disables automatic lookup and clears saved areas. Weather follows the trip independently of the system time zone, alarms and saved places.

### On the laptop in Mission Control

| Feature | What you can do |
| --- | --- |
| 🛠️ **Guided build** | Follow a narrated hardware and software walkthrough, test the mic and speakers, upload a custom wake-word model and launch the Pi kiosk over SSH. |
| 🎙️ **Voice & Personality** | Open step 13 and refresh after adding a voice in ElevenLabs. Custom voices appear first. **Preview on laptop** uses speech credits. **Use voice on Pi** changes the next ElevenLabs reply over SSH without restarting Bobby. Private local speech and story narrators stay separate. |
| 🖥️ **Browser simulator** | Try all six touchscreen pages with sample data before buying hardware. Test layouts, timers and mini apps at the size of the real display. |
| 🧩 **Mini App Studio** | Describe an idea to Gemini, inspect the proposed changes, install or undo them and push apps to the Pi. Give a card voice tools, saved state and filtered web lookups. |
| 🧪 **Silent hardware QA** | Send synthesized speech and taps to the real Pi, capture the screen and virtual speaker output, then replay the run alongside Gemini's assessment. |
| 🔧 **Optional Auto-Heal** | Let the lab propose a fix on a separate Git branch, redeploy it and repeat a failing scenario within a retry limit. Review the patch yourself. |
| 🏡 **Google Home for parents** | [Follow the guide](docs/project-review/lights.md) to select a child’s room, allow specific lights and optionally grant a thermostat fan for 12 hours at a time. The Pi handles voice commands with the laptop closed. |
| 👪 **Family activity** | Inspect a password-protected daily timeline of commands, replies, taps and outcomes. Compare estimated active time with voice time and trace a surprising answer back to the request. |

> **Before using cloud features with children** · [Google’s Gemini API terms](https://ai.google.dev/gemini-api/terms) exclude apps directed at or likely to be accessed by under-18s. The age filter controls content only. Keep cloud experiments separate from child use. See [location, provider eligibility and the proposed local alternative](docs/project-review/location.md).

## Run the simulator

With [Node.js](https://nodejs.org/) 20 or newer and Git installed, run these commands on your laptop.

```sh
git clone https://github.com/loopingrage/heybobby.git
cd heybobby
npm ci
npm run dev
```

Open [Bobby Dex](http://localhost:4321/hud/) for the touchscreen simulator or [Mission Control](http://localhost:4321/) for the narrated build guide, Studio, Family and QA Lab. The simulator works without a Pi or cloud credentials for the following experiments.

- **Make a pixel postcard.** Open the lookout, clear the board, light the leftmost square and watch the binary readout. Now move it one square right.
- **Pick one small thing.** Open **My moment → Pick a quest**, choose an assignment and start ten quiet minutes. The countdown ends silently. You decide when the work is done.
- **Let chance choose an adventure.** Try **My moment → Surprise me** for one thing to do away from the screen. You can leave with “I'm good.”

The simulator uses sample data and simulated voice states. Live speech, generated apps and narration need their respective services. Card artwork and live stats need a network connection. [Still screenshots and more experiments](docs/project-review/morning-tour.md) are available too.

## Test the Pi without waking the house

Our favorite engineering trick is making a Mac whisper to a Raspberry Pi **without putting any sound into the room**. We can send “Hey Bobby” from the laptop, watch the listening halo appear on the real display, then replay what the Pi said later.

![Animated signal path from a Mac through two virtual PipeWire devices on the Pi and back to the evidence inspector](docs/tour/silent.gif)

[Still version of the signal path](docs/tour/silent.png)

### How a test travels through the hardware

1. **Give the laptop a script.** Mission Control synthesizes each line with macOS `say` or ElevenLabs. It uses `afconvert` to make 16 kHz mono WAV files, adds silence around the words, caches them and uploads them over SFTP.
2. **Give the Pi a pretend microphone.** PipeWire exposes two virtual sinks. The laptop tells `pw-play` to play a file into `bobby_test_mic`. Bobby reads the sink's monitor with `pw-record`. The real wake detector sees actual audio samples.
3. **Wait for Bobby's turn.** The runner checks the Pi's listening state before sending the question. A scenario can also dispatch taps, change pages, wait and collect screenshots. This catches timing problems that a text prompt skips.
4. **Catch the reply.** Python and Chromium send sound to `bobby_test_speaker`. Its monitor records the chime, speech and browser audio. `grim` takes checkpoints, `wf-recorder` records Wayland, and FFmpeg combines the video and audio for replay.
5. **Show your work.** The laptop retrieves the artifacts. Gemini evaluates the screenshots, audio, logs and state against the scenario's expected outcomes. The inspector lets a human check the verdict against the evidence.

The counterintuitive bit is that **both virtual devices are sinks**. On our PipeWire setup, a virtual source produced a beautiful recording of absolutely nothing. Reading a sink's monitor with `stream.capture.sink=true` was the breakthrough. Compare [the writer and recorder](qa-engine.js) with [the Python input stream](pi/bobby_engine.py).

![Mission Control QA Lab showing the six bundled scenarios and the wake-word script before a run](docs/tour/lab.png)

### Run your first experiment

Once the [Pi is running](#build-the-real-thing), open **QA Lab**, choose **Audit Only**, select only **Wake Word, Chime & HomePod Halo**, then click **Run Selected QA**. The [bundled scenario](qa-engine.js) starts with these steps.

```json
[
  { "type": "screenshot", "label": "01-idle" },
  { "type": "speak", "text": "Hey Bobby", "waitAfterSec": 1.4, "captureDuring": "02-listening-halo" },
  { "type": "speak", "text": "What time is it right now?", "waitAfterSec": 8 },
  { "type": "screenshot", "label": "03-after-reply" }
]
```

Listen for the chime in the replay. Did the halo appear before the question? Does the answer agree with the clock? The other bundled scenarios cover morning routines, music, stopping an alarm, bedtime and content filtering.

| Mode | What happens |
| --- | --- |
| **Audit Only** | Runs each selected scenario once and reports the evidence. Use this first. |
| **Auto-Heal** | Can create a local `qa-autofix/<runId>` branch, generate a patch, redeploy and retry within the attempt limit. Start with a clean, dedicated checkout and review the diff yourself. |

> [!IMPORTANT]
> This is a real device test. Even Audit Only syncs code, restarts Bobby, changes audio routing, drives the visible screen and can change app data. Use a dedicated test period, fictional data and a desktop free of private windows. Verify routing before relying on silence. The runner attempts to restore normal audio on exit. **Restore Pi Audio** is the recovery control if a run is interrupted.

The current runner uses macOS audio utilities even with ElevenLabs selected. Install FFmpeg on the Pi to combine video and sound, and on the Mac for judge-audio compression. The lab checks for Pi capture tools during setup. Virtual audio exercises the software path while bypassing room acoustics and the physical mic. Automatic follow-up listening is disabled in hardware QA mode. We test that separately with a [simulated audio loop](tests/test_turns.py) and an in-room conversation.

## One wake word, three ways to finish

Our design test is simple. **Can Myles finish a voice request with his eyes closed?** The display can show a wonderful illustration, but it shouldn't be necessary to answer Bobby's question. When someone starts by tapping around, the controls stay quiet unless they deliberately request audio or tap the mic.

![Turn policy showing a ten-second answer window, a six-second exploration window and standby after completed tasks](docs/tour/turns.png)

A scanner bug taught us why the order matters. We had Rayquaza on screen. Myles asked for Charizard, got three choices and said “number one.” The picture changed to Charizard. The voice described Rayquaza.

Here is the exchange we designed around that bug.

> **Myles** — Hey Bobby, scan Charizard.<br>
> **Bobby** — One, Charizard. Two, Charmander. Three, Charjabug. Which one?<br>
> *A soft cue plays. The cards stay visible.*<br>
> **Myles** — Number one.<br>
> **Bobby** — Charizard. Fire and flying type. 160 card HP.<br>
> **Myles** — Thanks.

The scanner now returns the candidates in display order. The assistant accepts a name or position, checks the expected label and waits for the selected tool's result. The spoken stats come from that result. **Flip card** explains the difference between our homemade card score and base game stats.

- **Answer, choose or confirm.** Myles has ten seconds after the cue to start answering. A tap can take over. Silence never means yes.
- **Explore.** Informational replies can leave six seconds for a related question. “Thanks” and “never mind” close the exchange. A chain is capped at six follow-ups.
- **Complete.** Finished tasks return to standby. The screen can keep the card visible. After the window closes, use “Hey Bobby” again.
- **Give the room back.** A local audio-level check discards a silent follow-up. Noise can still be mistaken for speech. Mic mute, speaker mute, active playback and ringing suppress automatic continuation. A ringing alarm or timer has a separate wake-free **Stop** path.

The [turn policy](pi/bobby_turns.py) and [voice engine](pi/bobby_engine.py) handle this together. A new turn cancels older work so a late answer can't reopen the mic after a touch handoff.

### When “Rayquaza” sounds like “rake was up”

That was an actual transcription from our synthetic speech tests. The scanner uses a local [Pokédex index](pi/hud/pokedex.json) with 1,025 species and 1,351 entries including forms. It tries names, numbers, learned shortcuts, pronunciation aliases and a combination of spelling distance and sound. An uncertain match can offer up to three illustrated choices.

Star a favorite, explore its **Family**, or open **Teach Bobby** and give Rayquaza the nickname “rain dragon.” Try it, then use **Forget** and try again. The shortcut lives in that browser. The [scanner guide](docs/project-review/scanner.md) explains Deepgram keyterms, contextual hints and matching benchmark.

## How the pieces fit

![System map showing Mission Control over SSH and SFTP, the Pi kiosk and Python service, local storage, Deepgram, Gemini and ElevenLabs](docs/tour/system.png)

| Layer | What lives there | Where to start reading |
| --- | --- | --- |
| Laptop | Loopback Express server, interactive build guide, SSH deployment, Studio and family timeline | [server.js](server.js) · [public](public/) |
| Pi audio | Local openWakeWord detection, 16 kHz audio processing, command capture, interruption and speech playback | [bobby_engine.py](pi/bobby_engine.py) · [wake model](hey_bobby.onnx) |
| Pi service | Threaded Python HTTP server on port 8080. The display posts actions and receives state, audio levels and commands over Server-Sent Events. | [bobby_server.py](pi/bobby_server.py) |
| Bobby Dex | Fullscreen Chromium, six touch pages, alarms, music, sleep stories, morning routines and mini apps | [HUD](pi/hud/) · [scanner](pi/hud/scanner.js) |
| Google Home | A separate service on the Pi refreshes Google access, checks room assignments, sends approved commands and reads back device state. | [Parent setup](home.mjs) · [Pi controller](home/controller.py) |
| Cloud | Deepgram Flux transcribes streaming commands. Gemini handles reasoning and tool requests. ElevenLabs voices replies. Some commands take a local shortcut after transcription. | [Voice engine](pi/bobby_engine.py) · [QA engine](qa-engine.js) |

Once installed, the Pi runs independently of the laptop. Keep the kiosk open for scheduled alarms. The browser checks the clock, so the Python process can be healthy while the alarm display is closed.

## Give Bobby a new trick

Open **Studio** and try this prompt.

> Make me a backyard astronomy card. Let me pick the Moon, Mars or Saturn. Give me one observing challenge, then let me put the screen down. Add a voice tool for choosing the target.

Review the proposed changes before installing them. Try the app in the simulator, inspect its code, then push it to the Pi. Studio supports undo. Standalone cards run in sandboxed frames and communicate through the host. Built-in card modifications run with greater access, so read generated code together.

Here is a small tool handler for a card with an `h2` and an enabled action called `pick_target`. The handler returns a question first. The framework hands the answer back in `params.answer`.

```js
api.onToolCall((tool, params) => {
  if (tool !== 'pick_target') return { success: false };
  const targets = ['Moon', 'Mars', 'Saturn'];
  if (!params.answer) return api.choose('Which target?', targets);
  if (!targets.includes(params.answer)) return { success: false };

  root.querySelector('h2').textContent = params.answer;
  api.reportState({ target: params.answer });
  return api.present(`You picked ${params.answer}.`);
});
```

Use `api.ask`, `api.choose` and `api.confirm` for questions, `api.present` for exploration, and `api.say` or `api.complete` to finish. Apps can save small values, report what's visible and request filtered image or JSON lookups. The engine owns the microphone. See the [conversation contract](docs/project-review/conversations.md), [shipped card](pi/hud/custom_apps.json) and [builder challenges](docs/project-review/builder-challenges.md).

## Build the real thing

Our desk setup uses a Raspberry Pi 4 Model B, 5 V / 3 A USB-C supply, a 7-inch 1024 × 600 HDMI touchscreen with speakers and a Movo GM-7 USB mic. We run 64-bit Raspberry Pi OS Desktop on Debian 13 with Wayland, labwc, PipeWire and WirePlumber.

1. **Connect.** Enable SSH, sign in to the Pi desktop and put both machines on a trusted network. In Mission Control, click the Pi connection control and enter the host, username and SSH credentials.
2. **Prepare the Pi.** Follow the build guide through the audio and Python environment steps. Mission Control installs dependencies and builds the virtual environment under `~/bobby/venv`.
3. **Give Bobby a voice.** Choose [local speech or Deepgram](docs/project-review/streaming.md). For eligible cloud tests, configure `DEEPGRAM_API_KEY`, `GEMINI_API_KEY` and `ELEVENLABS_API_KEY`. Select a voice and a model available to your accounts. Sync the code and try the microphone test.
4. **Teach the wake word.** Upload the included [hey_bobby.onnx](hey_bobby.onnx) in the wake-word step. Test Gemini and speaker playback before launching. These hardware checks can play out loud.
5. **Launch.** Sync and launch in the build guide. Chromium opens [the local Pi display](http://localhost:8080/) on the Pi. Autostart is optional.

**Unplugged the USB mic?** With the default Pi configuration, the clock shows “Reconnecting mic” if audio stops arriving. Plug the mic back in and wait for standby before saying “Hey Bobby.” Bobby reopens the physical PipeWire input and clears the wake detector’s old audio. The status endpoint reports `wakeFrameAgeMs` for diagnostics. Explicit PortAudio device overrides use the legacy capture path.

**Lost the kiosk?** Double-click **Open Bobby** on the Pi desktop or run `~/bobby/open-bobby.sh`. **No sound?** Check **Mute Pi** and the HDMI output. Our USB microphone also advertises a headphone jack, which can happily play the entire reply into thin air. **Mic off?** Enable it separately in Settings. Speaker mute silences future alarms too.

## Home Automation

You’re tucked in. The reading lamp is still on. The switch is all the way across the room. This is the moment a voice assistant earns its spot on the nightstand.

**“Hey Bobby, turn off the lights.”** Bobby knows which lights you mean because a parent picked them in [Mission Control → Google Home](http://localhost:4321/home.html). Once you save, close the laptop. The Pi talks directly to Google Home over the internet.

**Google Home is the only home automation system this repo supports today.** The Bobby Dex controls approved lights by room and can run the fan on one thermostat.

| Say “Hey Bobby…” | What happens |
| --- | --- |
| “Turn on the lights.” | Only the approved lights in the child’s room turn on. |
| “Turn off the kitchen lights.” | Bobby looks for lights explicitly approved in the kitchen. Other rooms stay as they were. |
| “Turn on the fan.” | The selected thermostat starts a 12-hour fan timer. Temperature and HVAC mode stay unchanged. |
| “Turn off the fan.” | Bobby cancels the timer. Heating or cooling can still run the fan. |

### Give Bobby the keys to one room

1. Once the [Pi is running](#build-the-real-thing), open **Google Home** on the laptop. The [parent guide](docs/project-review/lights.md) walks you through Home Premium Advanced, the Google Cloud project, OAuth sign-in and Pi pairing.
2. Pick a home and the child’s room. New households start with every device unchecked. Select individual lights and up to one supported thermostat fan. The beta allows twelve devices total.
3. Review **Outside this room** separately. In the example below, Bobby can run the hall fan while the hall light stays off-limits.
4. Click **Save to Pi**. Bobby checks the connection without switching anything. Each save replaces the previous permissions. Use **Manage access** to remove Pi controls.

<details>
<summary>See the permission picker with a fictional home</summary>

![A parent has allowed the bedroom reading lamp and hall thermostat fan, leaving the hall overhead light unchecked.](docs/tour/home-permissions.png)

</details>

**Why say “Hey Bobby” again?** For device commands, Bobby requires a fresh wake word. A follow-up answer, a model suggestion or a silent QA run can’t flip a switch. Anyone within earshot can use the wake word. If a device moves rooms, Bobby refuses the old assignment until a parent reviews it.

### What would you make your room do?

These are project ideas to build together. Start with a pretend lamp on the simulator screen. Give it an on switch, an off switch and a way to tell Bobby it’s offline.

| Project | First experiment | Take it further |
| --- | --- | --- |
| 📚 **Reading fort** | Teach Bobby “reading time” and have the pretend lamp come on when you start a chapter. | Add a 20-minute timer. Can you give the reader a gentle heads-up and a chance to ask for five more minutes? |
| 🚀 **Mission to Mars** | Draw a spaceship window in the pixel studio. Pick a color for launch, orbit and landing. | Add support for a color bulb and make the room match each stage of the story. |
| 🌱 **Plant detective** | Guess which corner of the room gets the most sunlight. Record your guesses for a week. | Connect a light sensor and ask Bobby to graph the readings. Did the sunniest spot change after lunch? |

Try this together before connecting a real lamp. Put two pretend lamps in different rooms and give them the same name. Can you prove that “turn off the lights” leaves the other room alone?

### Connect another home automation system

Want to try Home Assistant, a Philips Hue Bridge or a Lutron Caséta hub? Start with one lamp and one command. The current controller speaks Google’s API, so a new integration needs code on both the laptop and the Pi.

1. **Discover the lamp.** In [Mission Control’s Home setup](home.mjs), look at `summarized()` and `roomPermissions()`. Map the new system’s rooms and devices into the picker. Let a parent choose the lamp and save its ID in private configuration. Keep new devices unchecked.
2. **Reuse the voice command.** Follow `home_action()` in the [voice engine](pi/bobby_engine.py). It already turns “turn off the lights” into `lights-off`. Keep that small vocabulary and the fresh wake-word check.
3. **Teach the Pi to speak to the hub.** Use [the controller](home/controller.py) as a guide. Route the action to the selected provider, verify the saved lamp still belongs to the approved room, send one off command and read back the state. Keep credentials in the [Pi service](home/install.py) so the laptop can sleep.
4. **Try to fool it.** Extend the [simulated device tests](tests/test_home.py). Move the lamp to another room, unplug the pretend hub or have it report that the lamp is still on. Bobby should never claim success in those cases.

## What gets saved

We built this for a family. Before handing it to someone else, explain what the device records and what leaves the house.

- **Family activity.** The display shows **Family log on**. The Pi keeps daily JSON Lines files in `~/bobby/data/activity/` with recognized commands, replies, taps, choices and outcomes. The ledger excludes raw recordings and individual keystrokes. Text can still be sensitive. Files are unencrypted, owner-only, with a 14-day rolling window and an 8 MiB daily threshold.
- **Review.** Open [Family](http://localhost:4321/activity.html) on the laptop. This feature needs `SSH_HOST`, `SSH_USER` and `SSH_PASSWORD` in the local `.env` and prompts for the Pi password. It reads one day over SSH and locks after five minutes. Time estimates cover everyone using that device. [How they're calculated](docs/project-review/conversations.md)
- **Cloud calls.** Cloud commands stream to Deepgram by default. The [streaming voice engine](docs/project-review/streaming.md) supports saying “Hey Bobby, set a timer for five minutes” in one breath or pausing for the chime. Relevant conversation and app context can go to Gemini. Reply text goes to ElevenLabs. These services may charge for use.
- **Google Home.** Home, room and device IDs come from your account. Mission Control keeps private setup files in `~/.config/bobby-parent`. **Save to Pi** installs the selection and renewable Google credentials under `/etc/bobby-home`, readable by root. Google’s grant is broader than the commands Bobby exposes. Protect both machines and keep those files out of Git. If Google’s testing consent expires, sign in again and save to the Pi again.
- **QA evidence.** Test runs can capture the full desktop, sound, logs and app state. Selected evidence goes to the cloud judge. Check recordings and screenshots before sharing. Keep `.env`, `logs/`, `qa-data/`, `studio-data/` and caches out of Git.
- **Network boundary.** Mission Control binds to laptop loopback. The Pi service listens on the network and provides control endpoints. Keep it on a trusted LAN. Don't forward port 8080 to the internet.

## Test a change

```sh
npm test
npx playwright install chromium
npm run test:ui
```

The Node suite checks app revisions, activity estimates, name matching and room permissions. The [Google Home browser test](tests/home-browser.js) uses fictional devices, and [Python tests](tests/test_home.py) simulate device commands and readback. Playwright drives the simulator, scanner, alarm controls, Family view and Studio against disposable services. With the Pi Python dependencies installed, run the following from the repository root.

```sh
PYTHONPATH=pi python3 -m unittest discover -s tests
```

One of those tests feeds a pretend mic through the voice loop, chooses a card with “number one,” then leaves the room silent. It checks that Bobby heard two utterances, played one wake chime and let the conversation end.

---

**A challenge from our workbench** · Pick something you love that Bobby gets wrong. Teach him one example. Then try a different example and see whether your idea worked. That's our favorite part of building this together.
