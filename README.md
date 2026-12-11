# Project BOBBY — Interactive Raspberry Pi 4 AI Assistant & Build Deck

A father-son interactive 90-minute build guide, one-click SSH/SFTP deployer, and Pokémon-inspired **BOBBY-DEX OS** (1024×600 7-inch touchscreen interface) powered by:

- **Offline Wake Word:** `openWakeWord` (`hey_bobby.onnx` or starter wake word) running locally on Raspberry Pi 4
- **Speech-to-Text:** Wit.ai
- **AI Brain:** Google Gemini (`google-genai`)
- **Custom Silly Voices & Slide Narration:** ElevenLabs (with word-level karaoke highlighting)

## Quick Start (On Your Laptop)

```bash
npm install
npm start
```

Open **http://localhost:4321** for the 15-slide interactive build deck & Mini App Studio, or **http://localhost:4321/hud/** to preview the 7-inch **BOBBY-DEX OS** touchscreen UI directly.

## Secrets & Local Data

No API keys, SSH passwords, `.env` files, `.tts-cache/`, or `studio-data/` sessions are committed to this repository. Credentials entered in Mission Control are saved in your browser's `localStorage` and pushed privately to `~/bobby/.env` on your Raspberry Pi over SSH/SFTP.
