"""Private, read-only school agenda. Read only local parent-provided files."""
import argparse
import csv
from datetime import date, datetime, timedelta, time
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
import threading
from zoneinfo import ZoneInfo

ROOT = Path.home() / ".config" / "heybobby" / "school"
ZONE = ZoneInfo("America/Los_Angeles")
LOCK = threading.Lock()


def read(name, default=None):
    try:
        return json.loads((ROOT / name).read_text())
    except FileNotFoundError:
        return default


def save(name, value):
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    ROOT.chmod(0o700)
    with tempfile.NamedTemporaryFile(dir=ROOT, mode="w", delete=False) as f:
        json.dump(value, f)
    os.replace(f.name, ROOT / name)


def clean(text):
    return " ".join(re.sub(r"https?://\S+|\S+@\S+", "", str(text)).split())[:110]


def snapshot(events, all_events=False, now=None):
    """Build a complete replacement only after successful retrieval of all pages."""
    now = now or datetime.now(ZONE)
    unique = {}
    for classroom, event in events:
        if event.get("status") == "cancelled":
            continue
        title = clean(event.get("summary", ""))
        assignment = re.match(r"^due\s*:\s*(.+)$", title, re.I)
        if assignment:
            title = assignment[1]
        elif not all_events:
            continue
        start = event.get("start", {})
        value = start.get("dateTime") or start.get("date")
        if not title or not value or not event.get("id"):
            continue
        when = datetime.fromisoformat(value.replace("Z", "+00:00"))
        when = (when.replace(tzinfo=ZONE) if when.tzinfo is None else when.astimezone(ZONE))
        if not -7 <= (when.date() - now.date()).days < 31:
            continue
        uid = event.get("iCalUID") or event["id"]
        instance = event.get("originalStartTime", {})
        raw = json.dumps([uid, instance], sort_keys=True).encode()
        key = hashlib.sha256(raw).hexdigest()[:24]
        unique[key] = dict(id=key, title=title, subject=clean(classroom)[:32],
                           day=when.date().isoformat(), clock=when.strftime("%H:%M") if start.get("dateTime") else "")
    return dict(updated=now.isoformat(), items=sorted(unique.values(), key=lambda x: (x["day"], x["clock"] or "24")))


def view(toggle=None, now=None):
    with LOCK:
        cache = read("agenda.json")
        if not cache:
            return None
        now = now or datetime.now(ZONE)
        updated = datetime.fromisoformat(cache["updated"])
        done = set(read("done.json", []))
        ids = {row["id"] for row in cache["items"]}
        if toggle:
            if toggle not in ids:
                raise ValueError
            done.symmetric_difference_update([toggle])
            save("done.json", sorted(done & ids))
        rows = []
        for row in cache["items"]:
            day = date.fromisoformat(row["day"])
            delta = (day - now.date()).days
            if delta < -7:
                continue
            label = {0: "Today", 1: "Tomorrow"}.get(delta, day.strftime("%a, %b %-d"))
            if row["clock"]:
                label += " at " + time.fromisoformat(row["clock"]).strftime("%-I:%M %p")
            rows.append(dict(row, due=label, done=row["id"] in done))
        return dict(items=rows, updated=updated.strftime("%b %-d, %-I:%M %p"),
                    stale=(ROOT / "failed").exists() or now - updated > timedelta(
                        hours=1 if cache.get("desktop") else 24))


def answer(text, now=None):
    """Deterministic local query. Never pass the response into chat history or cloud TTS."""
    q = " ".join(re.findall(r"[a-z0-9]+", text.lower()))
    if not re.search(r"\b(homework|assignments?|classwork|schoolwork|school calendar|what.* due)\b", q):
        return None
    if re.search(r"\b(add|create|finish|complete|delete|mark|remove)\b", q):
        return None
    now = now or datetime.now(ZONE)
    try:
        data = view(now=now)
    except (OSError, ValueError, KeyError, TypeError):
        return "I couldn't read the school calendar."
    if not data:
        return "I don't have a school calendar connected yet."
    first = now.date()
    last = first + timedelta(days=30)
    if "tomorrow" in q:
        first = last = first + timedelta(days=1)
    elif "today" in q or "tonight" in q:
        last = first
    elif "next week" in q:
        first += timedelta(days=7 - first.weekday())
        last = first + timedelta(days=6)
    elif "week" in q:
        last = first + timedelta(days=6 - first.weekday())
    elif "overdue" in q:
        first, last = first - timedelta(days=7), first - timedelta(days=1)
    else:
        for i, weekday in enumerate("monday tuesday wednesday thursday friday saturday sunday".split()):
            if weekday in q:
                first = last = first + timedelta(days=(i - first.weekday()) % 7)
                break
    rows = [x for x in data["items"] if not x["done"] and first.isoformat() <= x["day"] <= last.isoformat()]
    subject = re.search(r"\b(math|science|english|history|spanish|art|biology|algebra|geometry)\b", q)
    if subject:
        rows = [x for x in rows if subject[0] in (x["subject"] + " " + x["title"]).lower()]
    prefix = "My calendar copy may be out of date. " if data["stale"] else ""
    if not rows:
        return prefix + "I don't see anything matching in the saved school calendar. Check Classroom to be sure."
    result = ". ".join(f"{x['subject']}, {x['title']}, {x['due']}" for x in rows[:3])
    if len(rows) > 3:
        result += f". {len(rows) - 3} more in Homework"
    return prefix + "On your school calendar, " + result + "."


def handle(handler, body, port, qa_mode):
    origin = f"http://localhost:{port}"
    if (qa_mode or handler.client_address[0] not in ("127.0.0.1", "::1")
            or handler.headers.get("Origin") != origin or handler.headers.get("Host") != f"localhost:{port}"
            or handler.headers.get("Content-Type") != "application/json" or not isinstance(body, dict)):
        return handler._send_json({}, 403)
    try:
        data = view(body.get("toggle"))
    except (KeyError, ValueError, TypeError, OSError):
        return handler._send_json({}, 400)
    return handler._send_json(data or {})


def csv_events(path):
    with path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        if not {"subject", "title", "due"} <= set(reader.fieldnames or []):
            raise ValueError
        for item in reader:
            due = item["due"].strip()
            title = clean(item["title"])
            subject = clean(item["subject"])
            if not title or not subject or not due:
                raise ValueError
            key = "date" if len(due) == 10 else "dateTime"
            uid = item.get("id") or json.dumps([subject, title, due])
            yield subject, dict(id="csv-" + uid, summary="Due: " + title, start={key: due})


def imported(paths):
    for path in paths:
        path = Path(path)
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 5_000_000:
            raise ValueError
        if path.suffix.lower() == ".csv":
            yield from csv_events(path)
            continue
        if path.suffix.lower() != ".ics":
            raise ValueError
        from icalendar import Calendar
        calendar = Calendar.from_ical(Path(path).read_bytes())
        for event in calendar.walk("VEVENT"):
            if "RRULE" in event or "RECURRENCE-ID" in event:
                continue
            if "DTSTART" not in event:
                continue
            start = event.decoded("DTSTART")
            key = "dateTime" if isinstance(start, datetime) else "date"
            yield Path(path).stem, dict(id=str(event.get("UID", "")), summary=str(event.get("SUMMARY", "")),
                                         status=str(event.get("STATUS", "")).lower(), start={key: start.isoformat()})


def refresh(paths, all_events=False):
    if (ROOT / "sources.json").exists():
        raise ValueError("Disconnect automatic sync before importing")
    if not paths:
        raise ValueError
    updated = datetime.fromtimestamp(max(path.stat().st_mtime for path in paths), ZONE)
    data = snapshot(imported(paths), all_events)
    data["updated"] = updated.isoformat()
    save("agenda.json", data)
    return len(data["items"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--import-files", nargs="+", type=Path, metavar="FILE")
    group.add_argument("--folder", type=Path, help="Refresh from all ICS and CSV files in one local folder")
    group.add_argument("--forget", action="store_true")
    parser.add_argument("--all-events", action="store_true", help="Include non-assignment one-off calendar events")
    args = parser.parse_args()
    if args.forget:
        for name in ("sources.json", "agenda.json", "done.json", "failed"):
            (ROOT / name).unlink(missing_ok=True)
        print("Local school cache cleared.")
        return
    if args.folder:
        paths = sorted(p for p in args.folder.iterdir() if p.suffix.lower() in (".ics", ".csv"))
    else:
        paths = args.import_files
    print(refresh(paths, args.all_events), "school items saved locally.")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        raise SystemExit(f"School update failed ({type(exc).__name__}). Check file format and setup.") from None
