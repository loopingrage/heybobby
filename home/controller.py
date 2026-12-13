"""One fixed command per connection. Runs under an isolated systemd identity."""
import json
import os
import re
from pathlib import Path
import select
import sys
import time
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPRedirectHandler, Request


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def post(url, body, headers):
    request = Request(url, data=body, headers=headers)
    with build_opener(NoRedirect).open(request, timeout=5) as response:
        return json.load(response)


def google(config):
    token = post("https://oauth2.googleapis.com/token",
                 urlencode(dict(config["auth"], grant_type="refresh_token")).encode(),
                 {"Content-Type": "application/x-www-form-urlencoded"})["access_token"]

    def invoke(name, **args):
        payload = dict(jsonrpc="2.0", id=1, method="tools/call",
                       params=dict(name=name, arguments=dict(structureId=config["structureId"], **args)))
        reply = post("https://home.googleapis.com/mcp", json.dumps(payload).encode(),
                     {"Authorization": "Bearer " + token, "Content-Type": "application/json",
                      "Accept": "application/json, text/event-stream"})
        result = reply["result"]
        if result.get("isError"):
            raise ValueError("Google Home unavailable")
        if "structuredContent" in result:
            return result["structuredContent"]
        return json.loads(next(c["text"] for c in result["content"] if c["type"] == "text"))
    return invoke


def requests_for(config, action, resources):
    action, _, alias = action.partition(":")
    fan = action.startswith("fan-")
    devices = [config.get("fan")] if fan else config["lights"]
    if alias:
        if fan:
            raise ValueError("Unexpected alias")
        devices = [d for d in config.get("outside", []) if d["alias"] == alias]
        rooms = [r for r in resources if r["type"]=="Room" and
                 re.sub("[^a-z0-9]+", " ", r["displayName"].lower()).strip().replace(" ", "_")==alias]
        if len(rooms)!=1 or not all(rooms[0]["id"] in d["parentIds"] for d in devices):
            raise ValueError("Outside room changed")
    if not devices or not all(devices):
        raise ValueError("No binding")
    output = []
    for device in devices:
        actual = next(r for r in resources if r["id"] == device["id"])
        if actual.get("isPart") or any(device.get(k) != actual.get(k) for k in ("type","parentIds","displayName")):
            raise ValueError("Binding changed")
        item = dict(id=device["id"], type=device["type"])
        traits = actual["supportedTraits"]
        if fan:
            if actual["type"] != "ThermostatDevice" or "ThermostatFanControl" not in traits:
                raise ValueError("Fan unavailable")
            item["parameters"] = {"initiatedBy": "HVAC_ACTOR_METHOD_REMOTE"}
            if action == "fan-on":
                item["command"] = "ThermostatFanControl.TurnOnThermostatFan"
                item["parameters"]["durationSeconds"] = 43200
            elif action == "fan-off":
                item["command"] = "ThermostatFanControl.TurnOffThermostatFan"
            else:
                raise ValueError("Unsupported action")
        elif action in ("lights-on", "lights-off") and "Light" in actual["type"] and "OnOff" in traits:
            item["command"] = "OnOff.On" if action == "lights-on" else "OnOff.Off"
        else:
            raise ValueError("Unsupported action")
        output.append(item)
    return output


def run(config, action, invoke, live):
    if not re.fullmatch(r"check|fan-(?:on|off)|lights-(?:on|off)(?::[a-z0-9_]{1,40})?", action):
        return "blocked"
    # Filtered resource requests omit room parents. Verify against the full
    # summary before allowing a command, including when the home spans pages.
    resources = []
    args = {"view": "VIEW_SUMMARY"}
    for _ in range(50):
        page = invoke("list_home_resources", **args)
        resources.extend(page.get("resources", []))
        if not page.get("nextPageToken"):
            break
        args["pageToken"] = page["nextPageToken"]
    else:
        return "unknown"
    checks = [action]
    if action == "check":
        checks = ["lights-on"] if config["lights"] else []
        checks.extend("lights-on:"+alias for alias in {d["alias"] for d in config.get("outside", [])})
        if config.get("fan"):
            checks.append("fan-on")
    commands = [item for op in checks for item in requests_for(config, op, resources)]
    targets = [item["id"] for item in commands]

    def states():
        data = invoke("list_home_states", filter=dict(resourceIds=targets), freshness="DEFAULT")
        return {d["id"]: d["traits"] for d in data["states"] if d["resourceConnectivityState"] == "ONLINE"}

    before = states()
    if any(i not in before for i in targets):
        return "offline"
    if "fan-on" in checks:
        fan = before[config["fan"]["id"]]["ThermostatFanControl"]
        if fan["connectivityState"] != "ONLINE" or fan["state"]["maxTimerDuration"] < 43200:
            return "offline"
    if action == "check":
        return "ready"
    if not live():
        return "cancelled"
    result = invoke("run_home_actions", homeActionRequests=commands)
    replies = result.get("homeActionResponses", [])
    if any(not any(r.get("id")==i and "error" not in r for r in replies) for i in targets):
        return "unknown"
    # Only reads may be repeated. A second write could restart a running timer.
    for delay in (0, .5, 1):
        time.sleep(delay)
        after = states()
        if action.startswith("lights-"):
            if all(after[i]["OnOff"]["state"]["onOff"] is (action.split(":")[0]=="lights-on") for i in targets):
                return "ok"
        else:
            state = after[targets[0]]["ThermostatFanControl"]["state"]
            if action=="fan-off" and state.get("userRequestedFanRunning") is False:
                return "ok"
            if (action=="fan-on" and state.get("userRequestedFanRunning") is True
                    and not state.get("timerIsIndefinite") and state.get("timerDuration")==43200
                    and abs(state.get("timerEnd", 0)-time.time()-43200)<90):
                return "ok"
    return "unknown"


def main():
    try:
        if not select.select([0], [], [], 2)[0]:
            return
        action, timestamp = sys.stdin.buffer.readline(80).decode("ascii").strip().split()
        def live():
            return abs(time.time()-float(timestamp)) < 9 and not select.select([0], [], [], 0)[0]
        if not live():
            return
        config = json.loads((Path(os.environ["CREDENTIALS_DIRECTORY"]) / "home.json").read_text())
        print(run(config, action, google(config), live), flush=True)
    except Exception:
        print("unknown", flush=True)


if __name__ == "__main__":
    main()
