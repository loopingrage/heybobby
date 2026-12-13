# “Hey Bobby, where’s the closest ice cream shop?”

**Recommendation for the family build** · Keep the place Bobby lives private. Give the clock a weather lookup and the Pi a local directory of places the family likes. A spoken answer should be possible with no general-purpose model involved. The clock, local directory and voice routes are implemented. A locally hosted general chat model remains future work.

## Set it up

- Under **Settings → Clock weather** choose browser location or a nearby US ZIP. On the Pi, **Locate this Pi over Wi-Fi** offers one explicit [beaconDB](https://beacondb.net/privacy/) lookup using nearby access point identifiers. Bobby excludes locally administered and flagged networks, omits network names and requests no IP fallback. Coverage varies. The result must be within a reported 5 km accuracy radius and is rounded to a tenth of a degree. This lookup is separate from Automatic city, which uses [ipwho.is](https://ipwhois.io/documentation) with no Wi-Fi identifiers. The kiosk checks the local NetworkManager profile every ten seconds and keeps manual overrides under a hash of its UUID. Automatic estimates stay in memory. The voice route verifies the network again before using a report.
- The local clock shares only conditions, temperature, wind and precipitation probability with the voice engine. The engine rejects reports older than 20 minutes. It answers current conditions only.
- Open **Mission Control → Family → School calendar and nearby places**. Download the fictional example and edit your copy outside Git. Choose a public landmark as the reference and use latitude, longitude in that order. Use unique names and the categories ice cream, library, restaurant, park, store or cafe. Monday is day 0. Use local 24-hour times. Only enter exceptions_checked_through after checking holiday exceptions. After 30 days the engine stops claiming posted hours. Import the JSON with the Pi password. Remove it from Family to clear the list.
- Saved places and school answers use a local voice. Weather uses the configured voice with a fixed vocabulary for conditions. All three skip the chat model. A cloud recognizer can still hear the question. For offline input see [speech settings](streaming.md).

## What the API knows

A location tells a model where to look. It does not tell it which shop closed last week, what is open on a holiday or how far away a shop is. In an eligible application, [Gemini’s Maps tool](https://ai.google.dev/gemini-api/docs/maps-grounding) can retrieve nearby businesses and opening hours using an optional location. It is off by default. [Google Search](https://ai.google.dev/gemini-api/docs/google-search) is a separate tool. The consumer assistant and an API client have different capabilities.

In this repo, `BobbyAssistant.ask_gemini` in [bobby_engine.py](../../pi/bobby_engine.py) sends history, a system instruction and a JSON response requirement. Neither Google tool is configured. The app's own tool loop reads mini-app state. Keep coordinates out of that state, prompt, history, activity events, QA screenshots and diagnostic logs. The age prompt focuses on content such as music. It cannot change service eligibility.

## Check eligibility before live use

- [Gemini API Additional Terms, Age Requirements](https://ai.google.dev/gemini-api/terms) exclude clients directed at or likely to be accessed by under-18s. This applies to existing chat and other child-facing Gemini calls, even if a parent holds the key. Pause those paths for Myles. Review the separate calls in [bobby_server.py](../../pi/bobby_server.py) too. Moving the same integration to Vertex does not resolve the [Google Cloud generative AI age restriction](https://cloud.google.com/terms/service-terms).
- [Google Maps Platform terms](https://cloud.google.com/maps-platform/terms) separately restrict child-directed applications under the COPPA definition. Do not assume a standalone Places key solves this.
- [Deepgram’s terms](https://deepgram.com/terms) include account eligibility and end-user provisions in sections 1.1 and 2.6. Confirm coverage for your specific end users under the applicable agreement before enabling live audio. Review transcription and speech output separately from the model provider.
- A location tool alone cannot make the whole interaction local. The microphone may already have sent the request to a speech service. For a private end-to-end family mode, run speech recognition and synthesis locally on the Pi or a trusted laptop, route supported intents deterministically and disable unapproved cloud fallbacks. An optional locally hosted model can help interpret requests after a separate license and safety review.

## Smallest useful implementation

| Question | Data source | What Bobby should do |
| --- | --- | --- |
| “Do I need a jacket?” | The clock’s [Open-Meteo forecast](https://open-meteo.com/en/docs) | Read the temperature, wind and chance of rain for the requested time. Only answer for the present hour. Never infer an evening forecast from current conditions. |
| “Where’s the closest ice cream shop?” | Parent-approved local places with names, categories and map points | Use a parent-selected local landmark as the reference. Rank on the Pi. Say “Of the places we’ve saved, Maple Scoops is closest to our reference point.” |
| “Is it open?” | The last selected shop, its timezone, published schedule, exceptions and last verification date | Resolve “it” within the current turn. Say “Its posted hours say until eight.” With missing, stale or holiday hours, say “I can’t confirm that today.” |
| “What about the second one?” | The same ordered results held only for the active conversation | Read that shop’s information without searching again. A touch selection ends voice listening. |

The names in the examples are fictional. The weather setting rounds coordinates to 0.1°, which can shift the reference point by several kilometres. Never use it to promise the closest store to home. Straight-line distance is not walking distance. Avoid exposing a home address or volunteering a route.

Start with a few family picks in Mission Control. For more coverage, a parent can import an [OpenStreetMap regional extract](https://download.geofabrik.de/), retain approved categories and provide [attribution and licensing information](https://www.openstreetmap.org/copyright). Treat [opening_hours](https://wiki.openstreetmap.org/wiki/Key:opening_hours) as a published schedule with possible gaps. Never describe it as live confirmation.

Gate location features separately. Weather permission does not imply permission to search for places. Keep the landmark in local parent settings. Make location removal clear and immediate. Provide a family-visible explanation of what is saved and sent. If a request cannot be answered locally, say so instead of forwarding it to an unapproved service.

## Acceptance checks

- No coordinates, ZIP, landmark or raw query leave the device for a local places request. Unrelated questions never request location. Test with network calls blocked.
- Turning off weather cancels stale results. An offline answer never invents current conditions.
- Handle two close matches, an empty directory, missing hours, midnight, daylight saving changes, holiday closures and a stale schedule.
- Verify that no child-facing request, including a helper endpoint, falls back to an unapproved cloud model or speech service. Make provider decisions enforceable in code independently of prompts.
