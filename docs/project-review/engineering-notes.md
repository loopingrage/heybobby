# Engineering notes for the next two cards

[Project review](README.md) · Static reading of commit `a6a914b`. These are observations and proposed experiments. I didn't run the simulator, contact model providers, or exercise the Pi.

## Follow one question through Bobby

Try “Which Pokémon am I looking at?” in the [Rotom app](../../pi/hud/custom_apps.json). The app publishes state for the assistant and exposes `get_card` for an explicit read. If the state already answers the question, Bobby may skip the tool. Compare that with `toggle_shiny`, which changes the display and saves a preference. This one app is a compact teaching example for context, reading, acting and persistence.

| Where to look | What to follow |
| --- | --- |
| [Mission Control](../../public/app.js) and [Node server](../../server.js) | Studio preview, profile settings, simulator voice prompt, app generation and deployment. |
| [Pi engine](../../pi/bobby_engine.py) | Gemini gets profile, age guidance, card context and app information. A tool result can feed a second model turn. The final action goes to `apply_voice_action`. |
| [Pi server](../../pi/bobby_server.py) and [shared HUD](../../pi/hud/hud.js) | Device events reach the display. The HUD also implements preview behavior, media, routines, app mounting and tool handlers. |
| [QA Lab](../../qa-engine.js) | Existing scenarios exercise voice, music stop and age filtering. Use these for end-to-end checks after small deterministic tests. |

The shared HUD is valuable. The places I'd watch for drift are the two model prompts, the two music resolvers and the separate preview and device memory handlers. Start by sharing **examples of expected behavior** across those paths. A rewrite can wait.

## First patch I'd make — one song means one song

In the HUD, the standalone audio element's `onended` calls `nextBobbyTrack()` for an active non-radio query. That function advances through search results with a modulo-five index. A single request can therefore keep producing music. Manual Next is useful. Automatic Next deserves a separate decision.

Default a standalone search to one track. At natural completion, clear the finished player's active state and leave Next available on request. Preserve the existing check that the ending audio is still current. Avoid calling the broad `stopBobbyMedia()` for this event because it also stops morning music and sleep stories. Keep radio and explicitly timed routines on their own rules.

Test with a short local audio fixture or a simulated ended event. Check that one request makes no second lookup, tapping Next makes exactly one, and a late event from an old player leaves its replacement alone. Then check the dock and voice Stop on the Pi. Extend the existing `music-play-and-stop` coverage with a natural ending.

Age Guard is a separate concern. The Node resolver's `isTrackBlockedByAge` uses age metadata and explicit markers. The Pi has its own checks. Missing labels can't establish what a recording contains. For unattended morning playback I'd start with specific recordings you've listened to together. If unavailable, offer silence or a familiar local sound. Keep discovery a deliberate activity.

## Second patch — let Myles correct Bobby

Both `forget_fact` in the Pi engine and the preview branch in the HUD remove an item when its ID matches **or** its text contains the supplied phrase. Even a valid ID accompanied by a broad phrase can match additional items. The engine also builds the spoken answer before applying the action, so the wording alone doesn't prove success.

Try these cases in both paths with two fictional facts, “I like blue hats” (A) and “I like blue bikes” (B).

| Request | Expected result |
| --- | --- |
| Forget “blue” | Show both choices on screen. Keep both until one is selected. |
| ID A plus text “blue” | Use only the ID. Remove A and retain B. |
| Stale ID plus text “blue” | Change nothing. Offer to refresh. |
| Cancel, or no match | Change nothing. Say so briefly. |

Return a result from the store before confirming. Check after reload. Don't read a list of personal facts aloud by default. Explain that removing a saved fact affects that store. Recent conversation, Studio sessions, and any provider-side copies have separate lifetimes. Test with fictional data.

The Pi prompt includes a birthday and computed age, even in the off branch. I'd compute age locally and send only the age guidance needed for the task. Show Myles a simple data map together — microphone audio to Deepgram in the documented voice flow, transcript and selected context to Gemini, reply text to ElevenLabs. Review what actually leaves each mode before promising privacy. Keep raw family conversations out of reusable QA fixtures.

## What belongs to the platform?

I'd try these boundaries with Rotom and [Surprise Me](builder-challenges.md) before committing to an API.

| Shared responsibility | Card author's freedom | Check |
| --- | --- | --- |
| HUD owns Home, Stop, microphone state and a way out of errors. Reuse the [48px touch guidance](../smart-display-ux-research.md). | Invent the entire play area. | Can Papa exit with one hand while the card is loading? |
| Host distinguishes reads from changes and validates tool arguments. | Name the tools and decide what the card can do. | Reading Rotom twice leaves shiny mode alone. Surprise Me needs no voice tools. |
| Host gives each app its own saved values and a visible reset. | Choose what is worth remembering. | Rotom can keep shiny mode. Surprise Me can forget everything on close. |
| Host makes outside services and data sharing visible before deployment. | Ask for a capability when a real idea needs it. | A drawing prompt picker works without an app network request. |

**Treat generated cards as code you and Myles review together today.** In the HUD, `mountBuiltInCardMod` executes generated JavaScript with `new Function` in the host page. Standalone frames use both `allow-scripts` and `allow-same-origin`. The helper API is a useful convention, but those paths don't establish isolation from the host. The host would need to enforce a no-network rule even if the prompt already asks for it.

Before letting unreviewed cards run independently, isolate their execution and have the host mediate storage, network and actions. Keep built-in modifications parent-reviewed in the meantime. Start with a small Studio preview of what changed, what the card saves, and how to restore the previous version. Let Myles explain the change and Papa demonstrate the rollback.

I'd defer a component catalog and a new framework until the next two cards reveal what actually repeats. A successful first milestone is when Myles can invent a card, explain one thing it does, catch one mistake and decide whether it deserves a place on his Pi.
