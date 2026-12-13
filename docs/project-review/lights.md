# “Hey Bobby, turn off the lights”

Mission Control handles parent setup. The Pi talks directly to Google Home over the internet, even with the laptop asleep. Every household starts with empty permissions.

## Parent setup in Mission Control

Open **Google Home** in the top bar. The guide checks what to look for in [Google One benefits](https://support.google.com/googlehome/answer/14674938), then links directly to project creation, Home API, consent, test users and the OAuth Web client. Use the exact displayed callback. Download the client JSON and choose it in step 4. Sign in through Google’s window. Never share the JSON or commit it. Keep this workspace on a trusted parent laptop. Credentials are files restricted to the OS user in ~/.config/bobby-parent. The passphrase gates web access and does not encrypt these files.

1. Configure the Pi connection in the laptop’s private `.env` with `SSH_HOST`, `SSH_USER` and `SSH_PASSWORD`. The installer needs sudo and systemd. Verify the SSH fingerprint on first pairing.
2. In **Device access**, select a home and the child’s room. Assign devices to rooms in Google Home first. Check the individual lights Bobby can use when someone says “Hey Bobby, turn off the lights.”
3. Under **Outside this room**, opt in to other lights individually. Use the room name, as in “Hey Bobby, turn on the kitchen lights.” Choose up to twelve devices total, including at most one supported thermostat fan in any room.
4. **Save to Pi** replaces the previous selection. The verification reads device state without operating anything. The laptop-only test option is for checking lights before installation.
5. “Hey Bobby, turn on the fan” requests a 12-hour timer. “Hey Bobby, turn off the fan” cancels that request. Heating and cooling can still run the fan independently.

## Access and troubleshooting

Anyone in earshot can issue a fresh wake command. Bobby checks the device and room before sending a command and reads back the result. A moved device needs parent review. The model has no general Home tool.

Google grants broader access than Bobby exposes. A separate socket-activated service uses renewable credentials in root-owned `/etc/bobby-home`. Keep the Pi and laptop private. Use **Manage access** to remove Pi controls or disconnect, and revoke the Google grant if you lose the Pi. If the testing grant expires, sign in again and **Save to Pi**.

## Other ways to connect

For local Caséta, MCP is optional. [pylutron-caseta](https://pypi.org/project/pylutron-caseta/) can communicate with a paired Smart Hub directly in Python. A small local function could take an explicit power state, look up only the bedroom IDs, and check their state. No separate command-line process, language model or paid Google plan is necessary for that path.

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
- The [Google Home MCP server](https://developers.home.google.com/mcp/home) is a genuine cloud control option. It can discover rooms and devices, query state and run actions including [OnOff](https://developers.home.google.com/mcp/home/supported-traits). Google lists Home Premium Advanced, a Cloud project, access approval and OAuth setup. Its testing mode needs reauthorization every seven days. Google also documents latency and broader access to home information.
- The [Google Assistant SDK](https://developers.google.com/assistant/sdk/overview) is experimental and noncommercial. [Home Assistant’s SDK integration](https://www.home-assistant.io/integrations/google_assistant_sdk/) documents cases where light commands return no usable text. Silence is unreliable evidence of success.
- [Google’s API user data policy](https://developers.google.com/terms/api-services-user-data-policy#child-directed_apps) advises against Google Sign-In and account-linked OAuth APIs in apps primarily directed at children. Review the policy before distributing a child-directed product. This beta uses a parent account and limits commands in the Pi service.
