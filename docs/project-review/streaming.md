# Can I just keep talking?

> Use synthetic speech for replays. Before live use, confirm that your provider agreement covers the intended users. See [provider eligibility](location.md).

Try saying **“Hey Bobby set a timer for five minutes”** in one breath. Then say **“Hey Bobby”** on its own, wait for the rising chime, and ask a question. This experiment handles both with the same wake detector. The first path stays quiet while you speak. The second gives you a clear cue.

## Why the first word disappeared

Bobby used to stop the mic at detection, flush the model, pause playback and play a chime before starting a new recording. The detector can fire after the command has already started. Even perfect transcription can't recover samples we dropped.

[Google describes](https://support.google.com/googlehome/answer/7072285?hl=en) detecting activation locally with short snippets, without specifying the exact handoff. [Amazon's Alexa researchers](https://assets.amazon.science/db/e3/571c26744b2d9c94f77969b1277e/accurate-detection-of-wake-word-start-and-end-using-a-cnn.pdf) explain why a whole-word score alone gives a poor estimate of the keyword boundary. Their paper evaluates learned boundary estimates. The published [Alexa SDK audio processor](https://github.com/alexa/avs-device-sdk/blob/master/CapabilityAgents/AIP/src/AudioInputProcessor.cpp) uses keyword indices and 500 ms of pre-roll. [Apple's account of Hey Siri](https://machinelearning.apple.com/research/hey-siri) also describes the challenge of truncated audio during activation.

## What Bobby does

1. The Pi runs openWakeWord locally. In continuous mode a rolling queue holds three original-rate blocks in memory, 240 ms including the trigger. No idle websocket. No on-disk recording.
2. On wake, pause media, light the halo and keep reading for 320 ms. Ignore the first block when checking for a trailing vowel. Two of the remaining three blocks above 420 RMS count as continuing speech. Replay the queue once into the same live input, without a chime. That short overlap can include the tail of the wake phrase or nearby sound and is **sent to the selected provider**. Strip an initial “Hey Bobby” or “Bobby” only from this path.
3. With a pause, discard the queue, play the chime and resume cleanly. Tapping the mic still uses a cue. Voice follow-ups keep the softer cue, local onset gate and short answer window. Quiet follow-ups open no connection. A touch interruption, microphone mute or superseding turn invalidates the result.
4. [Deepgram Flux](https://developers.deepgram.com/docs/flux/quickstart) receives 80 ms chunks of raw mono 16 kHz linear16 audio over TLS. The scanner can supply up to 20 public species terms. Only a final EndOfTurn can produce a command. Interim guesses never run tools. The 12-second capture limit drops unfinished requests. Ring-only stop checks and the Studio WAV simulator use Deepgram Nova-3. The Pi sends raw PCM during a ring. No cloud retry goes to another provider.
5. The activity ledger records capture mode, provider and transcript under the existing turn. Duration counts captured blocks and excludes waiting for a follow-up to begin. The URL requests model improvement opt-out. This still sends audio to a cloud service.

The onset and continuation checks are heuristics. Background TV, a sustained last syllable, a quiet voice, or a very short command can fool them. This implementation has no acoustic echo canceller. Speech that begins during the chime can still be missed. Try different distances and real pauses before changing the default.

## Synthetic Pi replay

The same five synthesized clips went through both capture paths at microphone speed on the Pi. These are the final paired run's milliseconds from the last sample above magnitude 420 to a returned transcript, including network time. They exclude wake, Gemini, playback and room acoustics.

| Clip | Wit.ai | Flux | What came back |
| --- | ---: | ---: | --- |
| What time is it? | 2304 | 729 | Both correct |
| Scan Charizard | 2354 | 1233 | Wit joined the words, Flux separated them |
| Scan Rayquaza | 2415 | 1052 | Wit heard “Scan rake was up”, Flux got Rayquaza |
| Number one | 2008 | 1544 | Both correct in a follow-up window |
| Remind me … to bring my book | 2302 | 1557 | Wit returned “Remind me”, Flux kept both halves |
| **Median** | **2304** | **1233** | **About 1.07 seconds earlier** |

The reminder included a 700 ms synthesis pause. A first Flux pass at 0.70 confidence and 1500 ms timeout had a 1473 ms median. The [faster settings](https://developers.deepgram.com/docs/flux/configuration) of 0.55 and 1000 ms kept the reminder intact in three replays. These small samples can't establish a real-world accuracy rate. Lower confidence can end a hesitant request too early.

A separate replay through the installed Hey Bobby ONNX model selected the cue for wake alone and continuous capture for the timer, scanner and time questions. The joined scan produced “Scancharizard.” in one run, which the scanner parser handles. These tests never invoked an action or opened the physical mic or speakers.

## Run it again

Use the Pi Python environment with websockets 14 or newer. The benchmark now uses only the selected provider and prints synthetic transcripts. The older comparison above is historical. Supply only synthetic clips. On macOS, generate fixtures with the following commands and copy the WAVs into an isolated test directory.

```sh
say --file-format=WAVE --data-format=LEI16@16000 -o timer.wav 'Hey Bobby set a timer for five minutes'
say --file-format=WAVE --data-format=LEI16@16000 -o wake.wav 'Hey Bobby'
say --file-format=WAVE --data-format=LEI16@16000 -o Charizard.wav 'Scan Charizard'
say --file-format=WAVE --data-format=LEI16@16000 -o Rayquaza.wav 'Scan Rayquaza'
say --file-format=WAVE --data-format=LEI16@16000 -o choice.wav 'Number one'
say --file-format=WAVE --data-format=LEI16@16000 -o pause.wav 'Remind me [[slnc 700]] to bring my book'
say --file-format=WAVE --data-format=LEI16@16000 -o command.wav 'What time is it?'
```

From a checkout on the test Pi with the keys in the process environment, run

```sh
PYTHONPATH=pi ~/bobby/venv/bin/python -m unittest discover -s tests
~/bobby/venv/bin/python scripts/bench-flux.py command.wav Charizard.wav Rayquaza.wav choice.wav pause.wav
BOBBY_STT_PROVIDER=deepgram ~/bobby/venv/bin/python scripts/bench-flux.py --wake wake.wav timer.wav
```

## Choose a voice path

Deepgram Flux is the default for eligible cloud testing. In Mission Control step 8, paste a Deepgram key once and choose Save privately on laptop and Pi. The Pi reads DEEPGRAM_API_KEY from ~/.config/heybobby/deepgram.env, ~/.config/heybobby/speech.env (owner-only) or the service environment. Set BOBBY_CONTINUOUS_WAKE=0 to always chime. The laptop simulator uses the key in its local .env. The Pi does not need a legacy speech token.

For offline family commands, install vosk in the Pi venv, unpack the [small US English model](https://alphacephei.com/vosk/models) into ~/bobby/models/vosk-model-small-en-us-0.15, install espeak-ng and set BOBBY_STT_PROVIDER=local in speech.env. Restart the engine after a provider change. This disables Gemini in the Pi assistant and uses offline speech input and output. School, weather, places, scanner and built-in instant controls work without a general chat model. Unsupported questions get a local reply. Other features such as music search and weather still require their own network services. The laptop simulator is a separate cloud test surface.

In a fresh QA Lab the optional **Quick command in one breath** scenario pairs with **Wake Word, Chime & HomePod Halo**. Existing saved scenario lists are left untouched. To try the quick path there, use a single speak step containing the entire phrase and check for exactly one answer and no overlapping chime.
