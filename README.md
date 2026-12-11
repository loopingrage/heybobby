# 🤖 Project BOBBY — Raspberry Pi 4 AI Voice Assistant, BOBBY-DEX OS & Mini App Studio

**Project BOBBY** is a father-son (**Papa + Myles**) weekend engineering adventure that turns a **Raspberry Pi 4 + 7-inch touchscreen** into a custom Pokémon/Rotom-Dex–inspired AI voice assistant—complete with a **15-slide interactive Mission Control deck**, **one-click SSH/SFTP Pi deployment**, **ElevenLabs karaoke narration**, a **live Gemini Mini App Studio**, and a **two-way Mini-MCP tool protocol** so Bobby can both inspect what's on screen and query or control custom apps by voice.

![BOBBY-DEX OS 7-Inch Touchscreen Home View](docs/screenshots/bobby-dex-home.png)

---

## ✨ Highlights & Screenshots

### 1. BOBBY-DEX Mini App Studio, Hands-Free Voice Simulator & Mini-MCP Tools (Slide 15)
Build new standalone cards or attach custom upgrades directly onto built-in cards (like the Home Clock!) just by chatting with Gemini—complete with a **draggable, resizable, collapsible right side panel**, **full-screen BOBBY-DEX mode (`⛶` / `Esc`)**, **true-to-life hands-free `"Hey Bobby"` voice simulation** (real laptop mic → Wit.ai STT → 2-hop Gemini Mini-MCP → ElevenLabs TTS), a **live AI Pipeline Latency X-Ray meter**, full-height syntax-highlighted Code Inspector (`HTML` / `CSS` / `JS` / `JSON`), configurable **Mini-MCP Tools (`QUERY` + `ACTION`)**, **persistent Long-Term Memory** with **one-click Factory Reset**, **`🚀 Push to Pi`**, and conditional **`⬆️ Push to Git`**.

![BOBBY-DEX Custom Card & Mini App Studio](docs/screenshots/slide-15-mini-app-studio.png)

### 2. 90-Minute Interactive Build Deck, Narrated Opening Story & Launch Certificate (Slides 0–14)
Every slide fits comfortably on a laptop screen with zero vertical scrolling, optional ElevenLabs word-by-word karaoke narration (with **1-click Pre-Warm All Narrations** in `★ Papa Prep`), keyboard stepping (`←`/`→` card-by-card, `Space` replay, `Esc` stop), URL address-bar route persistence, **1-click Pi Auto-Start on Boot**, and a confetti-popping **Official Poké-Tech Hardware Certificate** when Bobby launches on the Pi!

| Opening Animated Story (Slide 1) | Interactive Raspberry Pi 4 Hardware Map (Slide 3) |
| :---: | :---: |
| ![Opening Cartoon of Myles, Pikachu, and Bobby](docs/screenshots/slide-01-opening-cartoon.png) | ![Interactive Raspberry Pi 4 Model B Wiring Map](docs/screenshots/slide-03-hardware-map.png) |

| Myles's Personal Profile Builder (Slide 14) | Official Builder Certificate Celebration (Slide 12) |
| :---: | :---: |
| ![Myles Personal Profile Builder](docs/screenshots/slide-14-myles-profile.png) | ![Official Poké-Tech Hardware Certificate for Myles & Papa](docs/screenshots/builder-certificate.png) |

---

## 🚀 Feature List

### Laptop Mission Control (`http://localhost:4321`)
- **15-Slide Interactive Presentation + Pre-Flight Papa Prep (`Slide 0`)**: Teaches hardware wiring, wake-word neural networks, speech-to-text, LLM reasoning, `.env` security, voice synthesis, and app building.
- **ElevenLabs Slide Narrator with Karaoke Word Highlighting + 1-Click Pre-Warm**: Requests `/with-timestamps` audio from ElevenLabs, caches results locally in `.tts-cache/`, highlights each word live as spoken, and includes a **1-click `⚡ Pre-Warm All Narrations`** button in `★ Papa Prep` so every slide plays instantaneously with zero delay.
- **One-Click SSH/SFTP Pi Deployer + Auto-Start on Boot**: Streams live `apt`, `venv`, `pip`, file sync, hardware audio tests, Chromium `--kiosk` launch, and **`🔌 Auto-Start on Boot`** (`~/bobby/start_bobby.sh` + `~/.config/autostart/bobby-dex.desktop`) so Bobby boots automatically whenever plugged in.
- **Official Builder Certificate Celebration (Slide 12)**: Pops an animated Pokédex-style **Myles & Papa Poké-Tech Hardware Certificate** with victory fanfare and falling canvas confetti when Bobby goes live on the Pi.
- **Live Server & Pi Logs Drawer (`⌘ Logs`)**: Streams both SSH output and Mission Control Node.js server logs/errors live via SSE while writing timestamped logs to `logs/mission-control.log`.
- **URL State Persistence**: Current slide and Slide 15 BOBBY-DEX tab stay synced in the address bar (`/?slide=15-mini-app-studio&tab=home`), surviving browser reloads and Back/Forward navigation.
- **Personal System Prompt Builder (Slide 14)**: Lets Myles customize his likes, dislikes, favorite joke styles, and rules—automatically attached to Bobby's brain on the Pi and in the Mini App Studio.
- **BOBBY-DEX Mini App Studio & True-to-Life Simulator (Slide 15)**:
  - **Hands-Free `"Hey Bobby"` Voice Simulator**: Toggle **`👂 Hey Bobby: ON`** (or tap **`Ask Bobby`** inside the preview) to run the real end-to-end voice pipeline on your laptop—live mic capture with 20-bar equalizer → 16 kHz WAV → real Wit.ai STT → real 2-hop Gemini Mini-MCP → real ElevenLabs voice output!
  - **Live AI Pipeline Latency X-Ray Meter**: Displays real millisecond timings for every turn (`🗣️ Wit.ai → 🧠 Gemini → 🔌 Tool → 🔊 ElevenLabs • ⚡ Total`) right underneath the preview.
  - **1-to-1 Persistent Simulator Memory & Factory Reset**: Simulated Homework, Reminders, Alarms, Timers, **Long-Term Memories** (`remember_fact` / `forget_fact`), and recent voice turns persist across refreshes in `localStorage`, with a 1-click **`🧹 Factory Reset Simulator`** button in both BOBBY-DEX Settings (`☰`) and `🔌 Tools` (keeps API keys, Myles's Profile, and custom app code safe).
  - **Resizable Full-Height Sidebar & Full-Screen Mode**: Drag the vertical resize handle to size the right panel (saved in `localStorage` and preserved identically across Chat, Code, and `🔌 Tools`), collapse via **`»`**, or click **`⛶`** to run BOBBY-DEX in full-browser fullscreen mode (`Esc` to exit).
  - **Clean Chat Streaming & Persistent Local Sessions**: Sessions persist in `studio-data/sessions.json`; raw JSON code stays hidden behind an animated building status pill while Gemini writes code, then auto-switches BOBBY-DEX to the target page and pulses every created/modified card.
  - **Full-Height Code & `🔌 Tools` Mini-MCP Configurator**: Click any card (`</> Code`) or chip for pretty-formatted, syntax-highlighted `HTML` / `CSS` / `JS` / `JSON`, or open **`🔌 Tools`** to inspect live reported card context (`api.reportState`), browse **`🧠 Bobby's Memory`**, toggle/edit/add/delete `QUERY` and `ACTION` tool bindings, run tools live, and trace *"Hey Bobby..."* queries.
  - **Conditional `⬆️ Push to Git`**: Appears only when `pi/hud/custom_apps.json` has uncommitted changes or unpushed commits, and safely stages/commits only custom app changes.

### BOBBY-DEX OS on Raspberry Pi 4 (`http://<pi-ip>:8080`)
- **Calm, Glanceable 7-Inch (1024×600) Touchscreen UX** (inspired by Apple StandBy, Nest Hub, and Rotom-Dex—see [`docs/smart-display-ux-research.md`](docs/smart-display-ux-research.md)):
  - **Page 1 — Home**: Oversized digital clock, ambient alarm/timer live pills, glanceable latest Pokédex summary or top quest, and compact tap-to-talk visor.
  - **Page 2 — Quests**: Homework Due & Reminders lists with Pokéball checkboxes.
  - **Page 3 — Alarms & Timers**: Quick-tap timers (`+1m` to `+30m`), live countdowns, and alarm switches.
  - **Page 4 — ★ My Apps**: Custom standalone mini-apps built in the Studio.
- **Built-In Card Mod Slots**: Studio mods targeting `"home-clock"`, `"home-glance"`, `"quests"`, or `"alarms"` mount cleanly inside existing built-in cards without overwriting core code.
- **Full-Focus Voice & Pokédex Summary Overlay**: Animated Rotom eyes, live 20-bar audio equalizer, scannable bulleted summary cards, and pin/dismiss controls.
- **Slide-Over Settings Drawer**: Mute toggle, red-light Night Mode, 4 Pokémon-type accent themes, memory reset, and kiosk exit.

### Voice AI Pipeline & Mini-MCP Engine (`pi/`)
- **Offline Wake Word**: `openWakeWord` (`onnxruntime`) running locally on Pi 4 (`hey_bobby.onnx` custom model upload or built-in starter wake word).
- **Speech-to-Text**: Wit.ai (`16 kHz` WAV capture with automatic ALSA sample-rate fallback/resampling).
- **LLM Brain**: Google Gemini (`gemini-3.5-flash-lite` default via `google-genai`) returning structured JSON for spoken replies, Pokédex summaries, built-in actions, and Mini-MCP tool calls.
- **Voice Output**: ElevenLabs `eleven_flash_v2_5` streaming PCM `24 kHz` audio directly to Pi speakers.

---

## 🏗️ System Architecture

```mermaid
flowchart LR
  subgraph Laptop["Laptop — Mission Control (Node.js :4321)"]
    Deck["15-Slide Interactive Deck<br/>(public/index.html, app.js)"]
    Studio["Mini App Studio &<br/>Mini-MCP Configurator"]
    MCServer["Express Server<br/>(server.js)"]
    Logs["Disk Logs<br/>(logs/mission-control.log)"]
    Deck --> MCServer
    Studio --> MCServer
    MCServer --> Logs
  end

  subgraph Pi["Raspberry Pi 4 — BOBBY-DEX OS"]
    Mic["USB Mic (16kHz)"] --> OWW["openWakeWord<br/>(Local ONNX)"]
    OWW --> Engine["Python Voice Engine<br/>(pi/bobby_engine.py)"]
    Broker["AppToolBroker<br/>(Mini-MCP State + Queries)"] <--> Engine
    Store["CardStore<br/>(data/cards.json)"] <--> Engine
    PyHTTP["HUD Server (:8080)<br/>(pi/bobby_server.py)"] <--> Engine
    PyHTTP <--> Broker
    PyHTTP -- "SSE /events" --> Kiosk["Chromium Kiosk<br/>(pi/hud/index.html + custom_apps.json)"]
    Kiosk -- "POST /api/apps/state<br/>POST /api/apps/tool-result" --> PyHTTP
    Engine --> Spk["7\" IPS Speakers (HDMI)"]
  end

  subgraph Cloud["Cloud AI APIs"]
    Wit["Wit.ai STT"]
    Gem["Google Gemini<br/>(gemini-3.5-flash-lite)"]
    EL["ElevenLabs TTS"]
  end

  MCServer -- "SSH / SFTP Deploy &<br/>custom_apps.json Sync" --> Pi
  MCServer <--> Gem
  MCServer <--> EL
  Engine <--> Wit
  Engine <--> Gem
  Engine <--> EL
```

### Two-Way Mini-MCP Tool Loop (How Bobby Queries Hidden App Data)

```mermaid
sequenceDiagram
  participant M as Myles (Voice)
  participant E as bobby_engine.py (Pi)
  participant G as Google Gemini
  participant H as BOBBY-DEX HUD / Custom App

  H->>E: POST /api/apps/state (live card snapshot via api.reportState)
  M->>E: "Hey Bobby, how many toots have played today?"
  E->>G: Prompt + Live Card States + Mini-MCP Tools Manifest
  G-->>E: {"tool_call": {"appId": "app-415ce0dc", "tool": "get_toot_status"}}
  E->>H: SSE app_tool_call (requestId + tool + params)
  H->>H: Runs api.onToolCall("get_toot_status", {})
  H->>E: POST /api/apps/tool-result ({"enabled": true, "tootsPlayed": 7})
  E->>G: Mini-MCP Tool Result JSON
  G-->>E: {"spoken": "You've fired off 7 toots today!", "summary_title": "Toot Report"}
  E->>M: Speaks answer via ElevenLabs + displays Pokédex summary card
```

---

## 🔌 BOBBY-DEX Mini-MCP Developer Reference

Every custom app or built-in card mod stored in [`pi/hud/custom_apps.json`](pi/hud/custom_apps.json) supports:

| Field | Description |
| :--- | :--- |
| `id` | Unique identifier (e.g. `app-415ce0dc`). |
| `target` | Where it mounts: `"home-clock"` (Page 1 Clock), `"home-glance"` (Page 1), `"quests"` (Page 2), `"alarms"` (Page 3), or `"custom"` (Page 4 standalone card). |
| `title`, `icon`, `accent` | Card title, emoji icon, and neon hex accent color. |
| `tools` | Array of `{ name, kind: "query" \| "action", description, params, enabled }` bindings exposed to Gemini. |
| `html`, `css`, `js` | Self-contained markup, scoped styles, and vanilla JavaScript. |

### Runtime `api` Provided to Every Custom App & Mod

- `root` — The app's DOM container element (`root.querySelector(...)`).
- `api.save(key, value)` / `api.load(key, fallback)` — Namespaced `localStorage` persistence with automatic JSON serialization.
- `api.reportState(stateObj)` — Publishes live card context so Bobby always knows what's currently displayed on the card.
- `api.onToolCall(async (tool, params) => result)` — Handles both `[QUERY]` tools (return any JSON object back to Bobby!) and `[ACTION]` tools (update UI/trigger sound effects).
- `api.onClockTick(({ hours, minutes, seconds, minuteChanged, hourChanged, now }) => ...)` — Syncs built-in clock mods directly to BOBBY-DEX's real clock.
- `api.onCleanup(fn)` — Optional teardown hook called before reloading/removing a mod.

### Built-In Voice Actions & Query Tools
- **Queries (`builtin-*`)**: `query_homework`, `query_reminders`, `query_timers`, `query_alarms`, `get_current_time`, `query_memories`.
- **Actions**: `add_homework`, `complete_homework`, `add_reminder`, `complete_reminder`, `remember_fact`, `forget_fact`, `add_alarm`, `toggle_alarm`, `delete_alarm`, `start_timer`, `stop_timer` (also silences ringing alerts), `dismiss_ring`, `open_page` (`0–3`), and `app_command`.

---

## 🛠️ Hardware Setup

- **Computer**: Raspberry Pi 4 Model B (Raspberry Pi OS 64-bit Desktop)
- **Display & Audio Out**: 7-inch IPS Touchscreen (1024×600) via Micro-HDMI 0 (video + stereo speakers) + 5V/GND power bridge (or dedicated 5V+Touch USB)
- **Microphone**: Plug-and-play USB microphone (auto-detected & resampled to 16 kHz)
- **Power**: 5V 3A USB-C power supply
- **Network**: Wi-Fi on the same LAN as your laptop for SSH/SFTP deployment and cloud AI APIs

---

## ⚡ Quick Start

### 1. Run Mission Control on Your Laptop
Requires **Node.js 18+**.

```bash
npm install
npm start
```

- Open **http://localhost:4321** for the 15-slide interactive build deck & Mini App Studio.
- Open **http://localhost:4321/hud/** to preview the 7-inch **BOBBY-DEX OS** touchscreen UI directly in your browser (includes a floating **`⚡ Preview Sim`** demo button).

### 2. Add Your API Keys (Slide 8 — Cloud Keys Vault)
Enter your keys inside Slide 8 in your browser (stored locally in `localStorage` and deployed privately to `~/bobby/.env` on your Pi):
- **Google Gemini API Key** (`gemini-3.5-flash-lite` recommended)
- **Wit.ai Server Access Token**
- **ElevenLabs API Key** (powers both Bobby's voice and the slide deck narrator)

### 3. Deploy to Your Raspberry Pi 4
1. Click **Pi Offline** in the top-right bar of Mission Control and enter your Pi's hostname/IP (`bobby.local` or LAN IP), username (`pi`), and SSH password or key.
2. Follow Slides 5–12 (Install Audio Drivers → Build Python `venv` → Upload Custom Wake Word → Sync Code & Launch **BOBBY-DEX OS** in fullscreen Chromium kiosk!).

### Keyboard Shortcuts (Mission Control)
| Key | Action |
| :--- | :--- |
| `→` / `←` | Step to next / previous card (and narrate it) or slide |
| `Space` | Replay narration from the beginning of the selected card |
| `Esc` | Exit Full-Screen BOBBY-DEX / close Builder Certificate / stop narration or voice capture / close SSH popover |

---

## 📁 Project Structure

```text
heybobby/
├── server.js                     # Mission Control Express server, SSH/SFTP deployer, ElevenLabs cache,
│                                 # Gemini Studio streaming backend, Mini-MCP simulator & Git push API
├── public/                       # Laptop Mission Control web app (15 slides + Slide 0 Papa Prep)
│   ├── index.html                # Slide deck & Slide 15 Mini App Studio markup
│   ├── styles.css                # Fit-to-viewport keynote deck, syntax highlighting & MCP panel styles
│   ├── app.js                    # Deck navigation, URL routing, karaoke narrator, Studio IDE & MCP UI
│   └── assets/                   # Bedroom intro illustration, Pi wiring photo & Pokémon art companions
├── pi/                           # Deployed to ~/bobby/ on the Raspberry Pi 4
│   ├── bobby_engine.py           # openWakeWord + Wit.ai + Gemini 2-hop Mini-MCP + ElevenLabs + CardStore
│   ├── bobby_server.py           # Local HTTP + SSE (:8080) server & Mini-MCP state/tool-result endpoints
│   ├── test_helpers.py           # On-Pi speaker, mic, Wit.ai, Gemini & ElevenLabs diagnostic helpers
│   └── hud/                      # BOBBY-DEX OS (1024x600 7" Touchscreen UI)
│       ├── index.html            # 4-page swipeable layout + voice/summary overlays + settings drawer
│       ├── hud.css               # Pokédex glassmorphism design system & native .dex-* primitives
│       ├── hud.js                # Swipe pager, clock, SSE client, custom app loader & Mini-MCP bridge
│       └── custom_apps.json      # Myles's custom cards & built-in card mods (tracked in git)
└── docs/
    ├── smart-display-ux-research.md  # Smart display UX research (Apple StandBy, Nest Hub, Echo Show)
    └── screenshots/                  # README screenshots
```

---

## 🔒 Security & Privacy

No secrets or personal local files are ever committed to this repository (enforced via [`.gitignore`](.gitignore)):
- `.env` / `.env.*` — API keys live only in browser `localStorage` and `~/bobby/.env` on your Pi.
- `.tts-cache/` — Cached ElevenLabs narration clips stay local.
- `studio-data/` — Local Gemini chat session history stays private on your laptop.
- `logs/` — Mission Control server logs (`logs/mission-control.log`) stay local.
- The Studio's **`⬆️ Push to Git`** button explicitly stages **only** `pi/hud/custom_apps.json`.
