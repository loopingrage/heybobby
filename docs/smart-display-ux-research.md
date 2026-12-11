# Smart Display & Voice Assistant UX Research — Project BOBBY (7" 1024×600)

*Recorded: December 10, 2026*

This document captures core UX patterns from **Apple (StandBy / HomePod / Siri)**, **Amazon (Echo Show / Alexa Multimodal Guidelines)**, **Google (Nest Hub)**, and **Smart TV Voice Overlays (Apple TV / Google TV)**, and translates them into concrete design rules for **BOBBY-DEX OS** on a 7-inch (1024×600) Raspberry Pi touchscreen.

---

## 1. Key Findings Across Industry Leaders

### Apple (iOS StandBy, HomePod & Siri Overlays)
- **"Intelligence without Intrusion"**: Stationary home displays are passive environmental companions, not miniature laptops. They avoid persistent navigation headers, toolbars, or dense multi-column dashboards.
- **Distance-First Legibility (5–10 ft)**: Oversized, heavy-weight typography on deep black/dark canvases so time, active timers, and key alerts are readable from across a bedroom or desk without squinting.
- **Swipeable Single-Purpose Views**: Horizontal swiping between focused screens (e.g., Clock view, Glanceable Widget Stack, Photo/Ambient view) rather than packing every feature onto Screen 1.
- **Live Activities**: Ongoing events (like a running countdown timer or active alarm) dynamically elevate to prominent glanceable pills on the Home screen *only while active*—and disappear when idle.
- **Night / Bedside Mode**: Low-glare warm crimson tint on pure black preserves night vision in a dark bedroom.
- **Transitory Siri Overlay**: Summoning the assistant overlays smoothly on top of whatever is on screen, communicates Listening/Thinking/Speaking clearly with motion and glow, and returns smoothly to ambient mode afterward.

### Amazon (Echo Show & Alexa Multimodal Visual Design)
- **Voice-First, Screen-as-Reinforcement**: Voice is the primary modality; the display exists to *clarify, reinforce, and summarize*, never to mirror a full mobile app.
- **Asymmetric Voice vs. Visual Output**: Spoken TTS should be conversational and punchy; the screen should show a crisp headline + 2–3 high-contrast bullet points, never a wall of verbatim text.
- **Touch for Complex Input**: Reserve touch UI for tasks where voice is clumsy—browsing/checking off lists (homework, reminders), picking exact alarm times, or configuring settings.
- **Not Every Voice Action Needs a Home Button**: Common voice triggers (like starting a 5-minute timer or muting) do *not* need permanent buttons cluttering the primary screen.

### Google Nest Hub & Smart TV Overlays
- **The 2-Second Glance Rule**: A viewer should absorb everything on the idle screen in under 2 seconds from arm's length to across the room.
- **Dynamic Visual States**: Expressive motion (glowing orbs, animated eyes, reactive waveforms) bridges the latency gap between speech, transcription, LLM reasoning, and TTS playback.
- **Deterministic Touch Fallback**: Even in a voice-first assistant, provide one compact, obvious Tap-to-Talk target for quiet rooms, muted mics, or wake-word fallback.
- **Progressive Disclosure**: Seldom-used settings and system controls belong behind a slide-over drawer or menu, keeping the primary canvas calm.

---

## 2. Design Principles Adopted for BOBBY-DEX OS (1024×600)

1. **Zero Heavy Chrome / No Big Top Header Bar**
   - Reclaim the full 600px vertical canvas.
   - Replace the top bar with two ultra-clean, subtle floating corner controls: a compact **Menu / Settings** trigger (top-right) and a minimal **Pokédex Status Orb** (top-left) that doubles as a compact **Tap-to-Talk** trigger.

2. **Calm, Glanceable 3-Page Horizontal Swipe Deck (with Pagination Dots)**
   - **Page 1 — Ambient Home (Default)**:
     - **2-Card Balanced Layout** with generous breathing room:
       - **Left Hero Card — Clock & Ambient Status**: Oversized, distance-legible time & date, next alarm pill, and an active **Live Activity Timer Pill** (only shown when a timer is actually ticking!).
       - **Right Glanceable Card — At a Glance**: Shows the single most relevant snapshot—either Bobby's **Last Dex Summary** (compact tap-to-expand) or **Next Homework Due / Reminders Count**, plus a subtle **Tap to Talk** Poké-orb action.
   - **Page 2 — Quests & Reminders (Swipe Left)**:
     - Clean, spacious touchable lists for **Homework Due** and **Reminders** with large Pokéball checkboxes (`>= 48px` targets) and `+ Add` touch sheet for complex input.
   - **Page 3 — Alarms & Timers (Swipe Left Again)**:
     - Manual alarm toggles, `+ Alarm` time picker, and quick timer triggers (`+1m`, `+5m`, `+10m`, `+15m`)—kept off Page 1 because Myles will usually start timers by voice.
   - **Extensible Page & Card Architecture**: Additional pages/cards (Weather, Pokémon of the Day, Calendar, Music) plug straight into the horizontal swipe deck without ever crowding Page 1.

3. **Full-Focus Voice & Response Overlay (Active State Takeover)**
   - Whenever Bobby wakes up (`LISTENING`, `THINKING`, `SPEAKING`), a clean, high-contrast **Rotom-Dex Overlay** smoothly takes center stage:
     - **Listening / Thinking**: Expressive animated Rotom-Bobby cyber-eyes + sleek glowing reactive waveform + live status text (huge, legible from across the room).
     - **Speaking / Summary**: Crisp **Pokédex Entry Summary Card** with Pokémon-Type category pill, bold headline, 2–3 large scannable bullet points, optional voice-action confirmation badge, and compact waveform footer.
     - Automatically fades back to calm **Ambient Home** ~18 seconds after Bobby finishes speaking (unless the user taps **Pin** to keep reading, or taps **Done / Swipes down** to dismiss early).

4. **Slide-Over Settings & System Drawer**
   - Seldom-used controls tucked neatly behind the corner Menu button:
     - **Mic Mute Toggle**
     - **New Chat (Clear Memory)**
     - **Night Mode (Red Low-Glare Bedside Tint, inspired by Apple StandBy)**
     - **Pokémon Type Accent Theme** (Pokédex Crimson / Electric Gold / Psychic Violet / Water Cyan)
     - **Wake Word & Model Status**
     - **Preview Simulator Controls** (shown only when previewing in Mission Control on laptop, hidden on the real Pi!)
