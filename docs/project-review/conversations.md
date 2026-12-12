# Family activity and conversations

## Try this together

Start with the Pi on Home. Say **Hey Bobby**, wait for the chime and ask to scan a Pokémon. If you get choices, listen for the softer cue and say **number one**, **the second one**, or a name. Bobby reads the card HP. Use **thanks** or **never mind** to end the follow-up. A tap takes over silently. When the listening indicator goes away, the cards can stay on screen. Say **Hey Bobby** again to resume.

Try **scan Nidoran** for a pair of choices. Then try the same name by typing it. A typed scan should stay quiet. Tapping the mic deliberately starts voice input. If the microphone is off, enable it in Settings first. Speaker mute is separate.

## What the family can see

Open **Family** in Mission Control on the Mac. Select a day and enter the Pi SSH password. The page reads that day over SSH, clears the password field and locks after five minutes. Use **Lock** to close it sooner. This covers the whole Pi, including adults and manual tests. It cannot identify a person. The new timeline starts when this version is installed.

Tell everyone who uses Bobby that commands and replies can be read by the family. **Family log on** appears on the display. Transcripts can be wrong and a speech detector can mistake background noise or another speaker for a response. An entry shows what the system received. It isn't evidence of what someone intended.

- Estimated activity counts gaps of at most 30 seconds between inputs and adds five seconds at the end of each burst. It uses voice time as a lower bound.
- Voice time measures recognized turns from wake, mic tap or follow-up through the latest reply or outcome, capped at one minute per turn. It includes waiting for the service and speech playback. An empty follow-up window doesn't count as a voice command.
- These are rough measures of engagement. Time spent reading, listening to a story, playing music or looking at a card isn't measured continuously.
- The ledger stores command and response text, controls, page transitions, scanner subjects, choices, requests, results and failures. It skips raw mic audio, input field values, individual keystrokes and the virtual QA mode. Explicit text prompts and narrated text are included. Redaction of likely secrets is best effort. Don't say passwords to Bobby.
- Logs are ordinary JSON Lines files under `~/bobby/data/activity/YYYY-MM-DD.jsonl` on the Pi. They use the Pi clock, owner-only permissions, 14 calendar days of retention on the next write, and a daily 8 MiB threshold. They are not encrypted. People with Pi account or local project access can read them. A full disk, offline display or network failure can leave gaps. This is not a tamper-proof audit trail.
- The new ledger has no HTTP read endpoint on the Pi. The existing assistant still sends speech to Wit and uses its existing model, voice and content services. Recent responses and card state still flow to the display. The log itself is not sent to an AI provider.

## Diagnosing a mismatch

Expand the relevant interaction in Family. Follow the time and turn identifier through the transcript, action, tool result, confirmed subject and reply. The app request ID connects the dispatch and acknowledgment. A confirmed card and the spoken answer should refer to the same species. A late result after a touch should never start a new listening window. The Family route requires a local Mission Control connection and SSH_HOST, SSH_USER and SSH_PASSWORD in the server vault. The original SSH_PASSOWRD spelling is supported too.

## Building a mini app

Return a result from an enabled action tool. A query stays read-only. Wait for a real result before describing the outcome. For example, an app can return a question to the voice engine and receive the next answer in the same handler.

```js
api.onToolCall(async (tool, params) => {
  if (tool !== 'pick_topic') return { success: false };
  const topics = ['Volcanoes', 'Tides', 'Clouds'];
  if (!params.answer) return api.choose('Which one?', topics);
  if (!topics.includes(params.answer)) return { success: false };
  root.querySelector('h2').textContent = params.answer;
  return api.present('Let’s explore ' + params.answer);
});
```

The helpers return response descriptions for the voice engine. They don't start capture from JavaScript. Render the touch version with the app's normal buttons. `api.say` and `api.complete` finish a turn. `api.ask` accepts a string, `api.confirm` accepts a boolean, and `api.choose` accepts one of up to three labels. Check for false explicitly on confirmation. `api.present` allows an informational follow-up. Apps should keep the choices in the same order until resolved and reject stale selections.

A voice question allows ten seconds to begin answering. Exploration allows six. The clock starts after speech and the cue. Silence is discarded locally. A local level gate cannot perfectly distinguish speech from noise. Media, alarms, speaker mute, microphone mute and touch suppress or cancel continuation. A chain is bounded at six follow-ups. Use a new wake word to control playback or start a separate task. The ringing-only quick stop still has its own path.

Run `npm test`, `npm run test:ui` and, with the Pi dependencies, `PYTHONPATH=pi python3 -m unittest discover -s tests`. The audio loop test uses generated PCM, a simulated speech recognizer, a tool response and a speech stub. An in-room test is still needed for timing, echo and recognition.
