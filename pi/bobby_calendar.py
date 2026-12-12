"""Read selected desktop calendars via Evolution Data Server. No Google credentials."""
import argparse
import datetime as dt
import os
from pathlib import Path
import subprocess
import sys

import bobby_school as school


def desktop():
    import gi
    gi.require_version("ECal", "2.0")
    gi.require_version("EDataServer", "1.2")
    from gi.repository import ECal, EDataServer
    registry = EDataServer.SourceRegistry.new_sync(None)
    sources = registry.list_sources(EDataServer.SOURCE_EXTENSION_CALENDAR)
    return ECal, {s.get_uid(): s for s in sources if registry.check_enabled(s)}


def read_calendar(api, source, now):
    client = api.Client.connect_sync(source, api.ClientSourceType.EVENTS, 15, None)
    if not client or not client.is_online():
        raise RuntimeError("Desktop calendar offline")
    if client.check_refresh_supported() and not client.refresh_sync(None):
        raise RuntimeError("Refresh failed")
    # Read a bounded window from the desktop cache. Background provider updates
    # may first appear on the next poll.
    def stamp(days):
        return (now + dt.timedelta(days=days)).astimezone(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    query = f'(occur-in-time-range? (make-time "{stamp(-9)}") (make-time "{stamp(33)}"))'
    ok, events = client.get_object_list_sync(query, None)
    if not ok:
        raise RuntimeError("Calendar read failed")
    for event in events:
        yield event.as_ical_string()


def rows(ical, subject, uid):
    from icalendar import Calendar
    for event in Calendar.from_ical(ical).walk("VEVENT"):
        if "DTSTART" not in event or "UID" not in event:
            continue
        start = event.decoded("DTSTART")
        key = "dateTime" if isinstance(start, dt.datetime) else "date"
        instance = str(event.get("RECURRENCE-ID", ""))
        yield subject, dict(id=uid + ":" + str(event["UID"]) + ":" + instance,
                            summary=str(event.get("SUMMARY", "")),
                            status=str(event.get("STATUS", "")).lower(),
                            start={key: start.isoformat()})


def sync(config, now=None):
    now = now or dt.datetime.now(school.ZONE)
    api, available = desktop()
    events = []
    for item in config["calendars"]:
        uid = item["uid"]
        for ical in read_calendar(api, available[uid], now):
            events.extend(rows(ical, item["subject"], uid))
    # Never publish a partial calendar or resurrect a disconnected account.
    data = school.snapshot(events, all_events=True, now=now)
    if not config["calendars"] or school.read("sources.json") != config:
        raise RuntimeError("Calendar selection changed")
    data["desktop"] = True
    school.save("agenda.json", data)
    (school.ROOT / "failed").unlink(missing_ok=True)
    return len(data["items"])


def timer(enable):
    unit = "bobby-school"
    if not enable:
        subprocess.run(["systemctl", "--user", "disable", "--now", unit + ".timer"], check=False)
        return
    folder = Path.home() / ".config/systemd/user"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (unit + ".service")).write_text("""[Unit]
Description=Refresh selected school calendars for Bobby

[Service]
Type=oneshot
ExecStart=/usr/bin/python3 %h/bobby/bobby_calendar.py --sync
TimeoutStartSec=120
UMask=0077
NoNewPrivileges=true
""")
    (folder / (unit + ".timer")).write_text("""[Unit]
Description=Read school calendars every 15 minutes

[Timer]
OnStartupSec=2min
OnUnitActiveSec=15min
AccuracySec=30s

[Install]
WantedBy=timers.target
""")
    subprocess.run(["systemctl", "--user", "daemon-reload"], check=True)
    subprocess.run(["systemctl", "--user", "enable", "--now", unit + ".timer"], check=True)


def setup():
    print("Use only a school-approved calendar account. Enable Calendars, then close account settings.")
    if input("Open desktop Online Accounts now? [y/N] ").lower() == "y":
        subprocess.run(["gnome-online-accounts-gtk"], check=True)
    _, available = desktop()
    entries = list(available.items())
    for i, (_, source) in enumerate(entries, 1):
        print(i, school.clean(source.get_display_name()))
    choice = input("Class calendar numbers separated by spaces (blank cancels): ").split()
    if not choice:
        return
    selected = []
    for n in dict.fromkeys(map(int, choice)):
        if not 1 <= n <= len(entries):
            raise ValueError
        uid, _ = entries[n-1]
        label = school.clean(input(f"Short subject label for calendar {n}: "))
        if not label:
            raise ValueError
        selected.append(dict(uid=uid, subject=label))
    if input("Use all dated events from these calendars and replace the saved copy? [y/N] ").lower() != "y":
        return
    config = dict(calendars=selected)
    school.save("sources.json", config)
    timer(True)
    print(sync(config), "items copied. Automatic checks are on.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    for name in ("setup", "sync", "disconnect"):
        action.add_argument("--" + name, action="store_true")
    args = parser.parse_args()
    if args.disconnect:
        timer(False)
        for name in ("sources.json", "agenda.json", "done.json", "failed"):
            (school.ROOT / name).unlink(missing_ok=True)
        return
    if args.setup:
        setup()
        return
    config = school.read("sources.json")
    if config:
        sync(config)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except Exception as exc:
        if (school.ROOT / "sources.json").exists():
            (school.ROOT / "failed").touch()
        sys.exit(f"Calendar update failed ({type(exc).__name__}). Check Online Accounts or run setup again.")
