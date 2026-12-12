# AGENTS.md — Operational Guide for AI Agents Working on Project BOBBY

This document captures critical context, hardware realities, architectural invariants, and hard-won debugging lessons for AI coding agents working in this repository.

---

## 1. Project Context & People
- **Project BOBBY** is a father-son (**Papa** + son **Myles**, always spelled **`Myles`** with a `y`, age 10, birthday `2015-12-28`) Raspberry Pi 4 + 7" (1024×600) touchscreen AI voice assistant.
- **Two Runtime Environments**:
  1. **Laptop Mission Control (`http://localhost:4321`)**: Express server ([`server.js`](server.js)) + Autonomous HIL QA Engine ([`qa-engine.js`](qa-engine.js)) + 16-slide browser app ([`public/`](public/)). Run with `npm run dev` (`node --watch server.js`) so backend edits hot-reload in ~150ms without manual kill/restart.
  2. **Raspberry Pi 4 (`bobby.local`, user `bobby`)**: Debian 13 (Trixie) 64-bit Desktop running **Wayland (`labwc`)** + **PipeWire 1.4 / WirePlumber**. Code in [`pi/`](pi/) deploys to `~/bobby/` and runs under `~/bobby/venv` (`Python 3.13`), serving BOBBY-DEX OS at `http://localhost:8080` ([`pi/bobby_server.py`](pi/bobby_server.py) + [`pi/bobby_engine.py`](pi/bobby_engine.py)) displayed in fullscreen Chromium `--kiosk`.

---

## 2. Strict Security & Git Hygiene Rules
- **NEVER commit or print secrets**: `.env`, `qa-data/`, `studio-data/`, `logs/`, `.tts-cache/`, and `pi/hud/sleep-audio/*.mp3` are gitignored and must stay out of git. Never echo raw API keys or SSH passwords into logs or chat.
- **`/api/local-vault` must remain loopback-only**: It reads/writes the local `0600` `.env` file and enforces `127.0.0.1` / `::1` checks so remote LAN clients can never read laptop secrets.
- **Clean up Auto-Heal branches**: QA Lab's `auto-heal` mode creates `qa-autofix/<runId>` git branches. Keep `main` clean and verify syntax (`node --check`, `python3 -m py_compile`) before committing.

---

## 3. Raspberry Pi Hardware, PipeWire & Wayland Quirks (Do Not Regress!)

### Audio Routing (HDMI Speakers + Movo GM-7 USB Mic)
- The **Movo GM-7** USB microphone exposes *both* an audio capture source and a 3.5mm headphone sink. Without an explicit default-sink guard, PipeWire will route speaker audio into the mic's empty headphone jack instead of the 7" screen's **HDMI stereo speakers**.
- Always preserve the `wpctl` HDMI default-sink selection in `launch` / `autostart` ([`server.js`](server.js)) and `exitQaAudioMode()` ([`qa-engine.js`](qa-engine.js)).
- **Do NOT kill Chromium to switch audio or reload HUD files**:
  - Switch Chromium's live audio output dynamically via `pactl set-default-sink <sink>` + `pactl move-sink-input <id> <sink>`.
  - Hot-reload HUD changes (`index.html`, `hud.css`, `hud.js`, `custom_apps.json`) via [`bobby_server.py`](pi/bobby_server.py)'s `hudVersion` mtime/size hash on SSE reconnect (`500ms` in [`pi/hud/hud.js`](pi/hud/hud.js)) or `POST /api/qa/tap` `{"uiCommand":{"type":"reload_hud"}}`.
- **Self-matching `pkill` / `pgrep` trap over SSH**: When running `pkill -f` or `pgrep -f` inside `bash -c "..."`, always anchor the pattern (e.g., `^[^ ]*python.*bobby_server\.py` or `^[^ ]*chrom.*localhost:8080`) so `bash -c` never matches and kills itself.
- **SSH `sudo` & `PATH`**: Non-interactive SSH sessions on Debian Trixie omit `/usr/sbin:/sbin` (breaking `ldconfig`, etc.). `runSSHCommand` in [`server.js`](server.js) injects `/usr/local/sbin:/usr/sbin:/sbin` and wraps `sudo` cleanly. Also resolve `.local` mDNS hostnames to IPv4 once (`dns.promises.lookup(host, { family: 4 })`) to avoid macOS IPv6 link-local SSH handshake timeouts.

### PipeWire Silent Virtual Audio Loopback (HIL QA Mode)
- On PipeWire 1.4 (Debian Trixie), `pactl load-module module-null-sink media.class=Audio/Source/Virtual` yields silent (`peak=0`) capture when fed via `pw-play`.
- **Verified bit-exact pattern** used by [`qa-engine.js`](qa-engine.js) and [`PipeWireInputStream`](pi/bobby_engine.py):
  1. Create standard null sinks: `pactl load-module module-null-sink sink_name=bobby_test_mic` and `sink_name=bobby_test_speaker`.
  2. Capture monitor streams directly via `pw-record -P stream.capture.sink=true --target bobby_test_mic --format s16 --rate 16000 --channels 1 --raw -` (and `--target bobby_test_speaker` for silent output WAV recording).
  3. Always restore normal HDMI sink + USB mic in a `finally` block (`exitQaAudioMode`).

### `openWakeWord` 0.4.0+ & Custom `"Hey Bobby"` Model
- Custom trained model [`hey_bobby.onnx`](hey_bobby.onnx) deploys to `~/bobby/models/hey_bobby.onnx` (default wake phrase: **`"Hey Bobby"`**).
- `openwakeword` `0.4.0` renamed `wakeword_models` → `wakeword_model_paths` and removed `openwakeword.utils.download_models()`; [`pi/bobby_engine.py`](pi/bobby_engine.py) inspects `Model.__init__` signature so both `0.4.x` and `0.6.x` work seamlessly.
- **Ghost-wake bug in `0.4.0`**: `oww.reset()` alone does *not* clear internal melspectrogram feature buffers, causing an immediate false wake (`score > 0.99`) on the next frame. Always call `_reset_wakeword()` (which flushes 25 zero-PCM chunks through `oww.predict()` + sets a `1.0s` `_wake_cooldown_until`).
- **Guaranteed Wake Chime During Speech**: Always call `self.stop_speaking()` + `time.sleep(0.09)` *before* `self.play_chime()` so ALSA/PipeWire releases playback cleanly and the user always hears the wake chime when interrupting Bobby.

---

## 4. Gemini API Model Rules (API-Key Tier!)

Mission Control and the Pi run against the user's **Gemini API key** (`generativelanguage.googleapis.com/v1beta`), *not* a consumer chat subscription. Follow these empirically benchmarked rules:
- **NEVER use `gemini-2.5-*` models**: They return HTTP `404` (*"no longer available to new users"*) on current API keys.
- **Right model per task**:
  - **Pi Voice Engine & Text-Only Scenario Generation**: `gemini-3.5-flash-lite` (~0.5s latency, highest RPM/RPD quota).
  - **Multimodal HIL QA Judge (PNG screenshots + recorded audio)**: **`gemini-3-flash-preview`** with `mediaResolution: "MEDIA_RESOLUTION_LOW"`, `thinkingConfig: { thinkingLevel: "LOW" }`, strict `responseSchema`, no custom `temperature` override, and `ffmpeg` 32kbps mono MP3 compression (`~150KB` vs `1.2MB` WAV). *(Note: `gemini-3.5-flash` and `gemini-3.5-flash-lite` currently hang/timeout on inline audio payloads, whereas `gemini-3-flash-preview` completes in ~2.5s.)*
  - **Code Generation / Auto-Heal Fixer**: `gemini-3.1-pro-preview` or `gemini-3-flash-preview` (note: `gemini-3.5-pro` is not a valid `/v1beta/models` ID; `thinkingLevel: "MINIMAL"` returns HTTP 400 on `3.7/3.8` models—prefer `"LOW"` or `"MEDIUM"`).

---

## 5. BOBBY-DEX HUD (`pi/hud/*`) UX & Z-Index Invariants

- **Strict Screen ↔ Voice Synchronization**:
  - Stopping or exiting any routine/story/app (`#morningStopBtn`, `#sleepStopBtn`, `stopEverything()`) MUST immediately cancel server-side ElevenLabs speech via `POST /api/stop-speaking` (~40ms cutoff) and guard async steps with `runId` / `stepId` tokens so stale steps never keep talking.
  - Benign client disconnects when Chromium aborts `/api/speak` on Stop must be swallowed cleanly (`QuietThreadingHTTPServer` + `_send_json` in [`pi/bobby_server.py`](pi/bobby_server.py)) so `BrokenPipeError` tracebacks never pollute `bobby.log`.
- **Bare `"STOP"` Quick-Stop Scope**:
  - Bare `"Stop"` (and `"Snooze"` for alarms) **without** `"Hey Bobby"` is active **ONLY** while an alarm or timer is actively ringing (`self._ringing == True`). Music and other media **must** require `"Hey Bobby"` first.
- **Overlay Z-Index Stack ([`pi/hud/hud.css`](pi/hud/hud.css))**:
  - `.voice-overlay` (DEX summary modal): `z-index: 40`
  - `.media-dock` (floating Dynamic Island music controls): **`z-index: 48`** *(must stay above `.voice-overlay` so Play/Pause/Next/Stop controls are never hidden behind the "Now Playing" DEX card!)*
  - Settings drawer: `z-index: 50–55` | Morning / Sleep / Alarm Ring overlays: `z-index: 60–70`
  - `#bobbyHalo` & `#bobbyHaloPill` (HomePod × Apple Intelligence pulsing border): **`z-index: 95`** *(always visible at the screen edges above every app/overlay while listening/thinking/speaking)*.
- **Voice-to-Custom-App Focus (`isNavUiAction`)**:
  - When a voice turn triggers `open_app`, `open_page`, `app_command`, `app_tool_call`, `start_morning_routine`, or `play_sleep_story` (including Hop-1 Mini-MCP `tool_call`s on custom apps, where [`ask_gemini`](pi/bobby_engine.py) attaches `action: {"type": "open_app", "appId": ...}`), [`hud.js`](pi/hud/hud.js) keeps `#voiceOverlay` **closed** so the fullscreen DEX summary card never obscures the app Myles just asked to see or use.
- **Mini-App Studio Kid-Safe Internet & JS Validation**:
  - Myles asks for Studio features in plain kid English (e.g., *"find pictures on Google Images"*). Keep the Studio system prompt in [`server.js`](server.js) smart enough to automatically select `await api.searchImages(query, limit)` and `await api.fetchJson(url)` without asking Myles for technical API names.
  - Always validate custom app JavaScript in [`pi/hud/custom_apps.json`](pi/hud/custom_apps.json) with `new Function("root", "api", app.js)` (watch out for unescaped `"` inches marks like `5'7"` inside double-quoted strings—use `5'7″`).
