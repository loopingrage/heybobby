# “Hey Bobby, turn off the lights”

The bedside experience should be boring in the best way. Myles says the whole sentence from bed. The bedroom lights fade out. No screen, follow-up question or second wake word. If Bobby can’t confirm it worked, he says so quietly.

**Recommendation** · Let a parent pair this Bobby Dex with a fixed list of bedroom lights. Keep the existing Google speaker working. Start with the bulb, switch or bridge already in the room. This is a design and research note. No accounts or lights have been connected.

## Parent setup in Mission Control

Open **Google Home** in the top bar. The guide checks what to look for in [Google One benefits](https://support.google.com/googlehome/answer/14674938), then links directly to project creation, Home API, consent, test users and the OAuth Web client. Use the exact displayed callback. Download the client JSON and choose it in step 4. Sign in through Google’s window. Never share the JSON or commit it. Keep this workspace on a trusted parent laptop. Credentials are files restricted to the OS user in ~/.config/bobby-parent. The passphrase gates web access and does not encrypt these files.

Choose your home, review the list and check the physical switches before saving individual lights. A parent can explicitly test on or off after confirmation. Home state reads can include climate. No thermostat writes, general-purpose tools or child-facing cloud controls are exposed. Commands require a fresh device match and a matching selection. Test-mode consent expires after seven days. Use **Manage access** to disconnect and revoke the grant at Google. The guide has been tested with fictional homes. Real access requires a parent account and eligible subscription.

For a [Lutron Caséta Smart Hub](https://www.home-assistant.io/integrations/lutron_caseta/), the local integration can operate alongside Google Home. Use the hub’s authorized physical pairing process. A separate local integration for the bedside voice command remains future work. The parent workspace does not grant the Pi arbitrary Google access.

## Does Bobby need MCP?

No for local Caséta. [pylutron-caseta](https://pypi.org/project/pylutron-caseta/) can communicate with a paired Smart Hub directly in Python. A small local function could take an explicit power state, look up only the bedroom IDs, and check their state. No separate command-line process, language model or paid Google plan is necessary for that path.

The parent Google Home page calls Google’s hosted service over HTTPS directly. You do not host an MCP daemon. Wrapping the mobile SDK would require an Android or iOS app acting as a bridge. Google’s [HomeGraph REST methods](https://developers.home.google.com/reference/home-graph/rest) serve cloud integration providers and have no command for toggling an arbitrary device already linked by another vendor. For a [supported Nest thermostat](https://developers.google.com/nest/device-access/supported-devices), the [Smart Device Management REST API](https://developers.google.com/nest/device-access/reference/rest) is a separate option. It does not cover Lutron switches.

## Which connection will work?

Check the manufacturer, model and bridge in the Google Home app or the light’s own app. The existing speaker proves Google can reach the light. The model tells us which other controllers can reach it.

| Equipment | First thing to try | What to verify |
| --- | --- | --- |
| Matter bulb, switch or bridge already in Google Home | Use [Matter multi-admin](https://www.home-assistant.io/integrations/matter/#to-share-a-device-from-another-matter-controller-like-apple-or-google-home) to share it with an always-on Home Assistant controller. Keep the original pairing. | The light remains controllable from Google. Check Thread border router requirements for Matter over Thread. |
| A bridge or device with a supported local integration | Connect to the bridge on the home network. For example, [Philips Hue](https://www.home-assistant.io/integrations/hue/) can report changes locally to Home Assistant. | Physically check the individual entities. Some devices expose several lamps or grouped controls. |
| A cloud-only device linked through “Works with Google Home” | Check the manufacturer’s supported integrations and account permissions first. | If no compatible provider exists, retain the speaker. A locally controllable bedside lamp is a small independent experiment. |

Home Assistant is an additional controller. The family would need an always-on host if they don’t already have one. A single compatible local bridge may be simpler. Home Assistant’s standard [Google Home integration](https://www.home-assistant.io/integrations/google_assistant/) sends devices the other way, making Home Assistant devices accessible to Google.

## What Google offers

- The [Google Home APIs](https://developers.home.google.com/apis) provide Android and iOS SDKs. The Pi runs Debian and Python. [Cloud-to-cloud](https://developers.home.google.com/cloud-to-cloud) is for exposing a provider’s own devices to Google.
- The [Google Home MCP server](https://developers.home.google.com/mcp/home) is a genuine cloud control option. It can discover rooms and devices, query state and run actions including [OnOff](https://developers.home.google.com/mcp/home/supported-traits). Google lists Home Premium Advanced, a Cloud project, access approval and OAuth setup. Its testing mode needs reauthorization every seven days. Google also documents latency and broader access to home information. This could be an interesting adult experiment in a separate test home.
- The [Google Assistant SDK](https://developers.google.com/assistant/sdk/overview) is experimental and noncommercial. [Home Assistant’s SDK integration](https://www.home-assistant.io/integrations/google_assistant_sdk/) documents cases where light commands return no usable text. Silence is unreliable evidence of success.
- [Google’s API user data policy](https://developers.google.com/terms/api-services-user-data-policy#child-directed_apps) advises against Google Sign-In and account-linked OAuth APIs in apps primarily directed at children. Papa’s speaker login does not establish permission for Bobby. Keep Google credentials and general home access out of the child-facing assistant. Use local speech recognition for the bedside path.

## Implementation plan

1. **Parent setup, once per device.** In Mission Control, choose “Myles’s bedroom,” select the exact approved lights, and verify each with an adult present. Store stable device IDs in private configuration. The room is a logical assignment. Wi-Fi location, ZIP and weather coordinates play no role. Moving the Pi requires reassignment. Newly added lights never join automatically.
2. **A narrow, local command.** In [the voice engine](../../pi/bobby_engine.py), match a final, wake-initiated turn such as “lights off,” “turn off the lights” or “turn the lights on.” Accept an explicit bedroom alias. Reject negations, compound requests, other rooms and “everything.” Require a fresh wake for these actions, including after a scanner question. Keep bare “Stop” reserved for ringing alarms and timers.
3. **Separate authority.** A small authenticated service on the parent-controlled host accepts only bedroom on or bedroom off from this paired Pi. It owns the approved IDs and controller credentials. No model, mini-app, web page, QA replay, transcript fragment or free-form request can choose devices, set a URL or invoke an arbitrary service. Give the parent a disconnect action.
4. **Set the requested state.** Use [light.turn_off or light.turn_on](https://www.home-assistant.io/integrations/light/) for each approved ID. Repeating “off” should never switch a lamp back on. Coalesce duplicates, discard canceled turns and expire requests within a few seconds. Never queue a delayed command for reconnection.
5. **Check every light.** Read back state, including lamps already off. At night, use the visible change as confirmation with a brief dim HUD indicator. Respect speaker mute. For a partial failure, say “The desk lamp is still on.” For missing feedback, say “I couldn’t check the lights.” Record intent, result and duration locally. Keep credentials, room inventories and provider responses out of the ledger.

## Try it safely

Use fake lights in QA. Test two bedside lamps and a kitchen decoy, repeated commands, “don’t turn off the lights,” an unrelated follow-up, touch cancellation, a stale result, an offline lamp, provider failure and cancellation during playback. Assert that only the two approved lamps can change. A separate supervised daytime check should verify control by Bobby, the existing speaker and the physical switch.

Once the basics work, try **reading mode** with a warm desk lamp, **a sunset timer** with a gradual fade, or **a sunrise routine** that brightens gently after an alarm. Offer only presets the actual hardware supports. A fun project for Myles would be drawing the brightness curve and comparing it to how bright the room feels.
