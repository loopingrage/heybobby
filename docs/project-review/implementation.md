# A quieter Bobby and a better workbench

1. Capture the deck, Studio, QA Lab and six HUD pages at laptop and actual display sizes. Keep a preview on a separate loopback port. Preserve the Pi's audio setup, overlay order, voice interruption and app focus.
2. Give Mission Control stable workspace navigation and a clearer hierarchy for slides, testing, tools and actions. Give Bobby a recognizable face, an illustrated clock, a single focal point per task, generous touch targets and consistent controls. Keep theme choice, support reduced motion and make keyboard focus visible.
3. Make one song a complete request. Give Myles a choice of one quest, a break or leaving. Add a local, finite creative activity. Bring saved facts into Settings and handle ambiguous deletion explicitly on both runtimes.
4. Reduce personal context in prompts. Make generated code review, permissions and recovery visible in Studio. Keep generated code isolated where practical and document remaining trust boundaries.
5. Exercise real interactions in Chromium, syntax-check both runtimes and validate all mini-apps. Compare the Pi against the base, back up before any live update and avoid sound or disruption. Publish a draft PR with verification and rollback notes.

## What shipped in this branch

The [morning tour](morning-tour.md) walks through the new experiences. The first [review](README.md) and [engineering notes](engineering-notes.md) describe the starting point. In the implementation, even a precise voice match needs a tap before deletion. A quiet break uses a local deadline so it never triggers the ringing alarm path. Standalone tracks end after one song. Explicit Next, radio, timed morning steps and sleep playback remain separate.

### Shared boundaries

- The design uses ink backgrounds, coral for selection and mint for action feedback. A two-eyed mark repeats on the laptop, the Pi and the lookout. The display has four local-time palettes and respects bedside mode. The illustration is inline SVG. Noto Emoji from Fontsource 5.3.3 ships with its SIL license for missing Pi glyphs.
- Mission Control keeps the guide, Studio and QA Lab on their original routes. The server binds to IPv4 loopback. For a separate worktree, set `PORT` and optionally `BOBBY_VAULT_FALLBACK` to a trusted local .env path. Only mapped settings are read into the vault. Edits write to the current checkout. SSH passwords are excluded from the browser vault.
- Generated drafts remain in server memory until reviewed, evicted after twelve pending drafts, or lost on restart. Chats still persist on disk. The host syntax-checks JS, compares the current card set with the proposed change's base, and keeps one previous snapshot in ignored studio-data. Undo refuses to overwrite subsequent edits. The review clues are heuristic. Built-in modifications still run as trusted code.
- Standalone frames have opaque origins. Synchronous loads use a per-card snapshot. Save messages and image/JSON lookups go through the HUD. Direct script fetches are blocked in these frames. HTTPS images and media are still permitted. A declared query can still contain poorly written code. Tool labels, filtered searches and media metadata cannot guarantee behavior or content.
- The display validates enabled tool bindings and simple parameter types. The query phase rejects action-only bindings. On-screen buttons and explicit actions still use the normal action path. No new component library is needed to add a card.

### Verification

Run from the repository root on the laptop.

```sh
npm ci
npx playwright install chromium
npm test
npm run test:ui
node --check server.js
node --check studio-revisions.js
node --check qa-engine.js
node --check public/app.js
node --check pi/hud/hud.js
python3 -m py_compile pi/*.py tests/test_memory.py
```

The browser suite serves static files on a temporary loopback port with synthetic audio, search and model responses. In an environment with the Pi dependencies installed, run `PYTHONPATH=pi python3 tests/test_memory.py` for the file-backed memory test. It only touches temporary fixtures.

For a quiet device check, first confirm the Pi is idle and no media, routine, QA run or timer is active. Preserve the previous server and HUD files, including the custom cards. Verify each transfer. Restart only the Python service when changing Python. For HUD-only updates use the existing reload command. Check Home, My moment, the scanner, Morning and Sleep, then return Home. Keep real device captures out of Git. To roll back, restore the saved sources and cards, restart the service and check the HUD version. Do not replace family data or the vault.
