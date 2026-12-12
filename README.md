# 🤖 Project BOBBY — Raspberry Pi 4 AI Voice Assistant, BOBBY-DEX OS, Mini App Studio & Autonomous HIL QA Lab

**Project BOBBY** is a father-son (**Papa + Myles**) engineering adventure that turns a **Raspberry Pi 4 + 7-inch touchscreen** into a custom Pokémon/Rotom-Dex–inspired AI voice assistant—complete with a **16-slide interactive Mission Control deck**, **one-click SSH/SFTP Pi deployment**, **custom `"Hey Bobby"` neural wake word ([`hey_bobby.onnx`](hey_bobby.onnx))**, **Apple HomePod–inspired pulsing edge halo**, **YouTube Music + Global Age Guard**, **Start My Day & Sleep Stories**, a **live Gemini Mini App Studio with kid-safe internet access**, a **two-way Mini-MCP tool protocol**, and an **Autonomous Hardware-in-the-Loop (HIL) QA Lab** that tests real voice + touchscreen flows silently on the Pi via PipeWire virtual audio loopback and Wayland screen recording.

![BOBBY-DEX OS 7-Inch Touchscreen Home View](docs/screenshots/bobby-dex-home.png)

---

## Start at the lookout

Tap the little house on the clock for an offline drawing challenge. **My moment** offers a silent break, one quest or an idea for something to do away from the screen. Try **Flip card** in Rotom to discover where its numbers come from.

[Take the morning tour](docs/project-review/morning-tour.md) · [Try a builder challenge](docs/project-review/builder-challenges.md) · [Run the checks](docs/project-review/implementation.md)

## ✨ Highlights & Screenshots

### 1. BOBBY-DEX Mini App Studio, Kid-Safe Internet Bridge & Mini-MCP Tools (Slide 15)
Describe a change in plain English. Inspect the draft before installing it locally. Use **Undo install** to restore the previous card set before making other edits. Studio includes **kid-safe live internet & image search (`api.searchImages` + `api.fetchJson`)**, a **draggable, resizable, collapsible right side panel**, **full-screen BOBBY-DEX mode (`⛶` / `Esc`)**, **true-to-life hands-free `"Hey Bobby"` voice simulation**, a **live AI Pipeline Latency X-Ray meter**, full-height syntax-highlighted Code Inspector (`HTML` / `CSS` / `JS` / `JSON`), configurable **Mini-MCP Tools (`QUERY` + `ACTION`)**, **persistent Long-Term Memory** with **one-click Factory Reset**, **`🚀 Push to Pi`**, and conditional **`⬆️ Push to Git`**.

- **Included Custom Mini-App — *Rotom Card Scanner* ([`pi/hud/custom_apps.json`](pi/hud/custom_apps.json))**: Zero-scroll 7" widescreen holographic Pokémon scanner supporting **all 1,025+ Pokémon** with live official high-res PokéAPI artwork, `✨ Shiny` artwork toggle, dynamic 18-type theming, animated `ATK / DEF / SPD` stat bars, and full voice control (*"Hey Bobby, open Rotom Card Scanner"*, *"Scan Mewtwo"*, *"Toggle shiny"*).

![BOBBY-DEX Custom Card & Mini App Studio](docs/screenshots/slide-15-mini-app-studio.png)

### 2. Autonomous Hardware-in-the-Loop (HIL) QA Lab & Self-Healing Loop (Slide 16 — `🧪 QA Lab`)
Drive end-to-end automated voice + touchscreen tests directly against the real Raspberry Pi 4 from Mission Control:
- **Silent PipeWire Virtual Audio Loopback**: Dynamically loads `bobby_test_mic` and `bobby_test_speaker` PipeWire null-sinks on the Pi (`BOBBY_QA_MODE=1`), injects synthesized voice commands (`macOS say` or `ElevenLabs`) into the virtual mic, and records Bobby's exact output audio (wake chimes, ElevenLabs TTS, YouTube Music, alarms) with **0% sound out of the physical HDMI speakers**—automatically restoring HDMI speakers and the USB microphone in `finally`.
- **Wayland Screen Video + Checkpoints**: Records full Wayland MP4 video (`wf-recorder` muxed with virtual speaker WAV via `ffmpeg`) + `grim` PNG checkpoints at key steps, without ever killing the running Chromium kiosk browser (uses live `pactl move-sink-input` + SSE `hudVersion` hot-reload).
- **Multimodal Gemini Judge + Ground-Truth Audio Stats**: Measures programmatic WAV RMS/peak/duration stats (`analyzeWav16kStats`) alongside compressed 32kbps MP3 audio, PNG screenshots, `/api/state`, and `bobby.log` tail, graded by `gemini-3-flash-preview` (`MEDIA_RESOLUTION_LOW`, `thinkingLevel: "LOW"`, strict `responseSchema`).
- **Optional Git-Isolated Auto-Heal Mode**: Creates an isolated `qa-autofix/<runId>` branch, generates minimal surgical patches for allowlisted files, enforces mandatory `node --check` / `python3 -m py_compile` syntax gates (with atomic rollback on failure), hot-deploys to the Pi, and re-verifies automatically.

### 3. 90-Minute Interactive Build Deck, Narrated Opening Story & Launch Certificate (Slides 0–14)
Every slide fits comfortably on a laptop screen with zero vertical scrolling, optional ElevenLabs word-by-word karaoke narration (with **1-click Pre-Warm All Narrations** in `★ Papa Prep`), keyboard stepping (`←`/`→` card-by-card, `Space` replay, `Esc` stop), URL address-bar route persistence, **local `.env` vault auto-persistence**, **1-click Pi Auto-Start on Boot**, and a confetti-popping **Official Poké-Tech Hardware Certificate** when Bobby launches on the Pi!

| Opening Animated Story (Slide 1) | Interactive Raspberry Pi 4 Hardware Map (Slide 3) |
| :---: | :---: |
| ![Opening Cartoon of Myles, Pikachu, and Bobby](docs/screenshots/slide-01-opening-cartoon.png) | ![Interactive Raspberry Pi 4 Model B Wiring Map](docs/screenshots/slide-03-hardware-map.png) |

| Myles's Personal Profile Builder (Slide 14) | Official Builder Certificate Celebration (Slide 12) |
| :---: | :---: |
| ![Myles Personal Profile Builder](docs/screenshots/slide-14-myles-profile.png) | ![Official Poké-Tech Hardware Certificate for Myles & Papa](docs/screenshots/builder-certificate.png) |

---

## 🚀 Feature List

### Laptop Mission Control (`http://localhost:4321`)
- **16-Slide Interactive Presentation + Pre-Flight Papa Prep (`Slide 0`)**: Teaches hardware wiring, wake-word neural networks, speech-to-text, LLM reasoning, `.env` security, voice synthesis, custom app building (`Slide 15`), and autonomous HIL QA (`Slide 16`).
- **Local Gitignored `.env` Vault (`/api/local-vault`)**: Loopback-only (`127.0.0.1` / `::1`), `0600`-permissioned local `.env` sync + server-side key fallback so API keys survive browser refreshes, profile changes, and simulator resets without ever exposing raw secrets outside localhost.
- **Hot-Reload Dev Server (`npm run dev`)**: Uses Node 22/24 native `node --watch server.js` so backend edits to `server.js` or `qa-engine.js` reload in ~150ms without restarting or interrupting active UI state.
- **One-Click SSH/SFTP Pi Deployer + Zero-Dep Hardware Diagnostics**: Non-interactive `sudo -S` wrapper, IPv4 `.local` mDNS caching, zero-dependency ALSA/stdlib speaker & USB mic diagnostics (`pi/test_helpers.py`), PipeWire HDMI default-sink guard (prevents USB mics with 3.5mm jacks like the Movo GM-7 from hijacking speaker output), and **`🔌 Auto-Start on Boot`**.
- **Personal System Prompt & Global Age Guard Builder (Slide 14)**: Configures Myles's birthday, computed age, strict/moderate/off **Global Content Age Guard**, likes, dislikes, and humor style—used for voice guidance and music filtering. Metadata and search filters can miss unsuitable material.
- **BOBBY-DEX Mini App Studio (Slide 15)** & **Autonomous HIL QA Lab (Slide 16)**.

### BOBBY-DEX OS on Raspberry Pi 4 (`http://<pi-ip>:8080`)
- **6-Page Swipeable 7-Inch (1024×600) Touchscreen UX** (see [`docs/smart-display-ux-research.md`](docs/smart-display-ux-research.md)):
  - **Page 0 — Home**: Illustrated clock, quiet breaks, a pixel drawing challenge, live alarm and timer controls, morning and sleep shortcuts, a glance card and tap-to-talk.
  - **Page 1 — Quests**: Homework Due & Reminders lists with Pokéball checkboxes, custom alert times, and 8 synthesized alert sounds.
  - **Page 2 — Alarms & Timers**: Quick-tap timers (`+1m` to `+30m`) + voice second/minute timers, live countdowns, smart snooze modes (`Standard`, `Escalate`, `Math Challenge`, `No Snooze`), and optional *"Auto-launch Start My Day"* on alarm dismiss.
  - **Page 3 — ☀️ Start My Day**: Customizable multi-step morning sequence (`Bed Roll` timer, `Tell Jokes`, `Play Music`, `Kid-Friendly News` from NASA/NPR/BBC RSS + Gemini radio host, `Custom Message`) with strict `runId`/`stepId` screen↔voice sync, voice `"Next step"` / `"Skip step"`, and instant ~40ms speech cutoff on Stop.
  - **Page 4 — 🌙 Sleep Stories**: Starlit bedtime story player with slow-cadence narration, ambient soundscapes, dim mode, and AI custom dream-story generator.
  - **Page 5 — ★ My Apps**: Standalone custom mini-apps built in the Studio (automatically focused without modal obstruction via `isNavUiAction` when opened or controlled by voice!).
- **Apple HomePod × Apple Intelligence Pulsing Edge Halo (`#bobbyHalo`, `z-index: 95`)**: Full-screen ambient glowing border + `LISTENING… SPEAK NOW` / `THINKING…` top pill visible above every overlay and mini-app whenever Bobby is listening, thinking, or speaking.
- **Persistent Dynamic Island Media Dock (`#mediaDock`, `z-index: 48`)**: Floating animated-EQ pill with Track Title + Pause / Next / Stop controls for YouTube Music (`yt-dlp` clean audio stream proxy) and commercial-free SomaFM radio, floating cleanly above the DEX response overlay (`z-index: 40`).
- **Universal Bare `"STOP"` / `"SNOOZE"` Quick-Stop for Ringing Alarms & Timers**: When an alarm or timer is actively ringing, Bobby's mic loop detects voice bursts and accepts bare `"Stop"` (or `"Snooze"` for alarms) **without** requiring `"Hey Bobby"`—intentionally inactive during music/media playback so background lyrics or conversation never stop music accidentally.
- **Automatic SSE `hudVersion` Browser Hot-Reload**: `bobby_server.py` computes an mtime/size fingerprint across `index.html`, `hud.css`, `hud.js`, and `custom_apps.json`; on SSE reconnect (`500ms`), Chromium automatically reloads in place whenever HUD assets or custom apps change.

### Voice AI Pipeline & Mini-MCP Engine (`pi/`)
- **Offline Custom Wake Word**: `openWakeWord` (`onnxruntime`, compatible with `0.4.0+` `wakeword_model_paths` & `wakeword_models`) running [`hey_bobby.onnx`](hey_bobby.onnx) locally (`~/bobby/models/hey_bobby.onnx`), with `_reset_wakeword()` 25-zero-chunk feature-buffer flushing + 1.0s cooldown to prevent ghost re-triggers, and guaranteed wake chime playback during active speech (`stop_speaking()` + 90ms ALSA release before `play_chime()`).
- **Barge-In Non-Blocking TTS**: ElevenLabs `eleven_flash_v2_5` (`24 kHz` PCM) streams on a background thread with `_tts_speaking` state tracking and ~40ms `cancel_event` interruption so saying `"Hey Bobby"` mid-sentence immediately cuts speech and plays the wake chime.
- **Speech-to-Text**: Wit.ai (`16 kHz` WAV capture with 2-frame speech debounce and automatic ALSA sample-rate fallback/resampling).
- **LLM Brain**: Google Gemini (`gemini-3.5-flash-lite` default on Pi for sub-second voice responses) with 2-hop Mini-MCP tool execution, phonetic transcript tolerance, and instant local command matching (`stop`, `pause`, `resume`, `next step`, `next song`, `snooze`).

---

## 🏗️ System Architecture

```mermaid
flowchart LR
  subgraph Laptop["Laptop — Mission Control (Node.js :4321)"]
    Deck["16-Slide Deck + Studio + QA Lab<br/>(public/index.html, app.js)"]
    MCServer["Express Server<br/>(server.js)"]
    QAEngine["Autonomous HIL QA Engine<br/>(qa-engine.js)"]
    Vault["Local .env Vault + Logs<br/>(.env, qa-data/, logs/)"]
    Deck --> MCServer
    MCServer <--> QAEngine
    MCServer --> Vault
  end

  subgraph Pi["Raspberry Pi 4 — BOBBY-DEX OS (PipeWire + Wayland)"]
    Mic["Movo GM-7 USB Mic<br/>(or bobby_test_mic in QA)"] --> OWW["openWakeWord<br/>(hey_bobby.onnx)"]
    OWW --> Engine["Python Voice Engine<br/>(pi/bobby_engine.py)"]
    Broker["AppToolBroker<br/>(Mini-MCP State + Queries)"] <--> Engine
    Store["CardStore<br/>(data/cards.json)"] <--> Engine
    PyHTTP["QuietThreadingHTTPServer (:8080)<br/>(pi/bobby_server.py)"] <--> Engine
    PyHTTP <--> Broker
    PyHTTP -- "SSE /events (hudVersion)" --> Kiosk["Chromium Kiosk<br/>(pi/hud/* + custom_apps.json)"]
    Kiosk -- "POST /api/apps/*<br/>GET /api/apps/image-search & proxy" --> PyHTTP
    Engine --> Spk["7\" IPS HDMI Speakers<br/>(or bobby_test_speaker in QA)"]
  end

  subgraph Cloud["Cloud APIs & Safe Web Sources"]
    Wit["Wit.ai STT"]
    GemLite["Gemini 3.5 Flash-Lite<br/>(Pi Voice & Generator)"]
    GemJudge["Gemini 3 Flash Preview<br/>(Multimodal QA Judge)"]
    EL["ElevenLabs TTS"]
    SafeWeb["PokéAPI / Openverse /<br/>Wikimedia / YouTube (yt-dlp)"]
  end

  MCServer -- "SSH / SFTP Deploy & Hot-Reload" --> Pi
  QAEngine -- "pw-play / pw-record / wf-recorder / grim" --> Pi
  QAEngine <--> GemJudge
  MCServer <--> SafeWeb
  PyHTTP <--> SafeWeb
  Engine <--> Wit
  Engine <--> GemLite
  Engine <--> EL
```

---

## 🔌 BOBBY-DEX Mini-MCP & Kid-Safe Internet Reference

Every custom app or built-in card mod stored in [`pi/hud/custom_apps.json`](pi/hud/custom_apps.json) receives `root` and `api` automatically in scope:

- `root` — The app's DOM container element (`root.querySelector(...)`).
- `api.save(key, value)` / `api.load(key, fallback)` — Namespaced `localStorage` persistence with automatic JSON serialization.
- `api.reportState(stateObj)` — Publishes live card context so Bobby always knows what's currently displayed on the card.
- `api.onToolCall(async (tool, params) => result)` — Handles both `[QUERY]` tools (return JSON data to Bobby) and `[ACTION]` tools (update UI / trigger actions).
- `await api.searchImages(query, limit = 4)` — **Built-in Kid-Safe Image Search** (`GET /api/apps/image-search`): Age-Guard filtered, CORS-free, zero API keys. Automatically returns official + shiny high-res artwork, stats, types, and moves from **PokéAPI** for Pokémon queries, and SafeSearch-enforced **Openverse (`mature=false`)** / **Wikimedia Commons** images for general topics.
- `await api.fetchJson(url)` — **Built-in Safe JSON Fetcher** (`GET /api/apps/proxy`): Standalone cards ask the host to fetch JSON through the filtered proxy. Trusted built-in mods can also make direct requests. Review the sources you use.
- `api.onClockTick(({ hours, minutes, seconds, minuteChanged, hourChanged, now }) => ...)` — Syncs built-in clock mods (`target: "home-clock"`) to BOBBY-DEX's real clock.
- `api.onCleanup(fn)` — Optional teardown hook before reloading/removing a mod.

### Built-In Voice Actions & Query Tools
- **Queries (`builtin-*`)**: `query_homework`, `query_reminders`, `query_timers`, `query_alarms`, `get_current_time`, `query_memories`, `query_morning_routine`, `query_sleep_stories`, `query_media_player`.
- **Actions**: `play_music`, `pause_music`, `resume_music`, `stop_music`, `stop_everything`, `next_track`, `add_homework`, `complete_homework`, `add_reminder`, `complete_reminder`, `remember_fact`, `forget_fact`, `add_alarm`, `update_alarm`, `toggle_alarm`, `delete_alarm`, `snooze_alarm`, `start_morning_routine`, `stop_morning_routine`, `skip_morning_step`, `set_morning_routine`, `play_sleep_story`, `stop_sleep_story`, `start_timer` (`minutes` or `seconds`), `stop_timer`, `dismiss_ring`, `open_page` (`0–5`), `open_app`, and `app_command`.

---

## 🛠️ Hardware Setup

- **Computer**: Raspberry Pi 4 Model B (Debian 13 Trixie / Raspberry Pi OS 64-bit Desktop, Wayland `labwc` + PipeWire 1.4 + WirePlumber)
- **Display & Audio Out**: 7-inch IPS Touchscreen (1024×600) via Micro-HDMI 0 (video + built-in stereo HDMI speakers)
- **Microphone**: Movo GM-7 (or any plug-and-play USB microphone; resampled automatically from native 48 kHz → 16 kHz)
- **Power**: 5V 3A USB-C power supply

---

## ⚡ Quick Start

### 1. Run Mission Control on Your Laptop
Requires **Node.js 20+** (`npm run dev` uses native `--watch` for zero-restart hot reload).

```bash
npm install
npm run dev     # or: npm start
```

- Open **http://localhost:4321** for the 16-slide interactive deck, Mini App Studio (`Slide 15`), and Autonomous HIL QA Lab (`Slide 16`).
- Open **http://localhost:4321/hud/** to preview the 7-inch **BOBBY-DEX OS** UI directly in a browser tab.

### 2. Configure API Keys (`.env` or Slide 8 — Cloud Keys Vault)
Keys entered in Slide 8 automatically persist to a local `0600`-permissioned `.env` file (gitignored) and deploy privately to `~/bobby/.env` on the Pi:
- `GEMINI_API_KEY` — Google Gemini API key
- `WIT_AI_TOKEN` — Wit.ai Server Access Token
- `ELEVENLABS_API_KEY` — ElevenLabs API key (powers Bobby's voice + slide narrator)

### 3. Deploy & Verify on Your Raspberry Pi 4
1. Click **Pi Offline** in the top-right bar of Mission Control and enter your Pi's hostname (`bobby.local` or LAN IP), username (`bobby`), and SSH password or key.
2. Follow Slides 5–12 to install audio drivers & `yt-dlp`, build `~/bobby/venv`, upload [`hey_bobby.onnx`](hey_bobby.onnx) to `~/bobby/models/hey_bobby.onnx`, and launch **BOBBY-DEX OS**!
3. Open **Slide 16 (`🧪 QA Lab`)** anytime to run silent Hardware-in-the-Loop audio + screen verification suites against the live Pi.

---

## 📁 Project Structure

```text
heybobby/
├── server.js                     # Mission Control Express server, SSH/SFTP deployer, .env vault,
│                                 # kid-safe image/API proxy, Studio backend & QA Lab SSE routes
├── studio-revisions.js           # Draft review, change detection and one-step undo
├── qa-engine.js                  # Autonomous HIL QA runner (PipeWire virtual audio, wf-recorder/grim,
│                                 # Gemini 3 multimodal judge & Git-isolated Auto-Heal patcher)
├── hey_bobby.onnx                # Custom trained "Hey Bobby" openWakeWord neural model (deployed to Pi)
├── AGENTS.md                     # Operational guide, hardware quirks & architecture rules for AI agents
├── public/                       # Laptop Mission Control web app (Slides 0–16)
│   ├── index.html                # Slide deck, Slide 15 Mini App Studio & Slide 16 QA Lab markup
│   ├── styles.css                # Fit-to-viewport keynote deck, Studio IDE & QA Lab styles
│   ├── app.js                    # Deck navigation, local vault sync, Studio IDE & QA Lab live SSE UI
│   └── assets/                   # Bedroom intro illustration, Pi wiring photo & Pokémon art companions
├── pi/                           # Deployed to ~/bobby/ on the Raspberry Pi 4
│   ├── bobby_engine.py           # openWakeWord + PipeWire QA stream + Wit.ai + 2-hop Gemini + ElevenLabs
│   ├── bobby_server.py           # QuietThreadingHTTPServer (:8080), SSE (hudVersion), music & kid-safe APIs
│   ├── test_helpers.py           # Zero-dep ALSA speaker/mic tests + Wit.ai, Gemini & ElevenLabs checks
│   └── hud/                      # BOBBY-DEX OS (1024x600 7" Touchscreen UI)
│       ├── index.html            # 6-page swipeable layout, #bobbyHalo, #mediaDock & overlays
│       ├── hud.css               # Pokédex glassmorphism, HomePod halo & Dynamic Island media dock styles
│       ├── hud.js                # Swipe pager, Start My Day, Sleep Stories, Music, Mini-MCP & QA tap bridge
│       └── custom_apps.json      # Myles's custom cards (Rotom Card Scanner v3) & built-in card mods
└── docs/
    ├── smart-display-ux-research.md  # Smart display UX research (Apple StandBy, HomePod, Nest Hub)
    └── screenshots/                  # README screenshots
```

---

## 🔒 Security & Privacy

No secrets or runtime capture artifacts are ever committed to this repository (enforced via [`.gitignore`](.gitignore)):
- `.env` / `.env.*` — API keys live only in `0600` local `.env`, browser `localStorage`, and `~/bobby/.env` on the Pi; `/api/local-vault` is strictly restricted to loopback (`127.0.0.1` / `::1`).
- `qa-data/` — Local HIL QA run logs, synthesized speech cache, and recorded Pi MP4/WAV/PNG test artifacts stay private on disk.
- `.tts-cache/`, `studio-data/`, `logs/`, `pi/hud/sleep-audio/*.mp3` — All local caches, chat sessions, and logs remain gitignored.
