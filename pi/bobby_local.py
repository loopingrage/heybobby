"""Local place search, posted hours, and the clock's short-lived forecast."""
import datetime as dt
import json
import math
import re
import subprocess
import time
from pathlib import Path

import requests

from bobby_turns import selection, words

DIRECTORY = Path.home() / ".config/heybobby/places.json"
CATEGORIES = {
    "ice cream": ("ice cream", "gelato"),
    "library": ("library", "libraries"),
    "restaurant": ("restaurant", "restaurants", "pizza"),
    "park": ("park", "parks", "playground"),
    "store": ("store", "stores", "grocery"),
    "cafe": ("coffee", "cafe", "cafes"),
}


def wifi_area():
    """One explicit request. Never send SSIDs, child data or a precise device fix."""
    result = subprocess.run(["nmcli", "-t", "-e", "no", "-f", "BSSID,SIGNAL,SSID",
                             "device", "wifi", "list", "--rescan", "auto"],
                            capture_output=True, timeout=6, check=True)
    radios = {}
    for line in result.stdout.decode(errors="replace").splitlines():
        match = re.fullmatch(r"(([a-fA-F0-9]{2}:){5}[a-fA-F0-9]{2}):(\d+):(.*)", line)
        if not match or match[4].lower().endswith("_nomap") or int(match[1][:2], 16) & 3:
            continue
        radios[match[1]] = int(match[3])
    if len(radios) < 2:
        return None
    points = [{"macAddress": mac} for mac in sorted(radios, key=radios.get, reverse=True)[:12]]
    reply = requests.post("https://api.beacondb.net/v1/geolocate",
                          json={"wifiAccessPoints": points, "considerIp": False,
                                "fallbacks": {"ipf": False, "lacf": False}},
                          timeout=6, allow_redirects=False)
    reply.raise_for_status()
    data = reply.json()
    if data.get("fallback") or not 0 < float(data["accuracy"]) <= 5000:
        return None
    lat, lon = point([data["location"]["lat"], data["location"]["lng"]])
    return {"latitude": round(lat, 1), "longitude": round(lon, 1)}


def point(value):
    lat, lon = map(float, value)
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ValueError("Invalid coordinates")
    return lat, lon


def distance(origin, target):
    a, b = map(math.radians, point(origin))
    x, y = map(math.radians, point(target))
    return math.sin((x-a)/2)**2 + math.cos(a)*math.cos(x)*math.sin((y-b)/2)**2


def load_directory(path):
    data = json.loads(Path(path).read_text())
    point(data["reference"])
    if not isinstance(data["places"], list) or len(data["places"]) > 5000:
        raise ValueError("Invalid directory")
    names = set()
    for place in data["places"]:
        point(place["point"])
        if not isinstance(place.get("area", ""), str):
            raise ValueError("Invalid area")
        if place["category"] not in CATEGORIES or not isinstance(place["name"], str) or not 1 <= len(place["name"]) <= 70:
            raise ValueError("Check place name or category")
        if not words(place["name"]) or words(place["name"]) in names:
            raise ValueError("Use distinct place names")
        names.add(words(place["name"]))
    return data


def posted(place, now):
    """Use local civil time and only today's confirmed schedule."""
    unknown = "I can't confirm today's hours."
    try:
        age = (now.date() - dt.date.fromisoformat(place["verified"])).days
        if not 0 <= age <= 30:
            return unknown
        date = now.date().isoformat()
        hours = place.get("exceptions", {}).get(date)
        if hours is None:
            if date > place["exceptions_checked_through"]:
                return unknown
            hours = place["hours"][str(now.weekday())]
        if hours == "closed":
            return "Its posted hours say it's closed today."
        start, end = [dt.datetime.strptime(t, "%H:%M").time() for t in hours.split("-")]
        if end <= start:
            return unknown
        status = "open" if start <= now.time() < end else "closed"
        fmt = lambda t: t.strftime("%I:%M %p").lstrip("0")
        return f"Its posted hours say it's {status} now. Today is {fmt(start)} to {fmt(end)}."
    except (ValueError, TypeError, KeyError, AttributeError):
        return unknown


def is_weather(query):
    return re.search(r"\b(weather|forecast|temperature|raining|umbrella|jacket|will it rain|how cold|how hot)\b", words(query))


class LocalAnswers:
    def __init__(self, path=DIRECTORY):
        self.path = path
        self.weather = None
        self.weather_network = None

    def weather_status(self):
        if not self.weather:
            return "unavailable"
        return "ready" if time.monotonic() - self.weather[0] <= 1200 else "stale"

    def forecast(self, data, network_id=None):
        if data is None:
            self.weather = None
            return
        temp, wind, rain = (float(data[k]) for k in ("temp", "wind", "rain"))
        if not (-150 < temp < 160 and 0 <= wind < 300 and 0 <= rain <= 100):
            raise ValueError("Invalid forecast")
        label = data["condition"]
        if label not in ("Clear", "Mostly clear", "Partly cloudy", "Overcast", "Fog", "Snow", "Thunderstorms", "Drizzle", "Rain"):
            raise ValueError("Invalid weather")
        self.weather_network = network_id
        self.weather = (time.monotonic(), round(temp), round(wind), round(rain), label)

    def answer(self, text, context=None, now=None):
        query = words(text)
        now = now or dt.datetime.now()
        if is_weather(query):
            if re.search(r"\b(tomorrow|tonight|later|evening|weekend|next|yesterday)\b", query):
                return "I only have current weather for our area.", None
            report = self.weather
            if report and self.weather_network is not None:
                from bobby_network import network
                try:
                    if network() != self.weather_network:
                        report = None
                except (OSError, subprocess.SubprocessError):
                    report = None
            if not report or time.monotonic() - report[0] > 1200:
                return "I don't have fresh weather. Check Clock weather in Settings.", None
            _, temp, wind, rain, label = report
            tip = ""
            if "jacket" in query or "umbrella" in query:
                tip = "I'd bring a jacket. " if temp < 60 or wind >= 15 else ""
                if rain >= 40 or label in ("Rain", "Drizzle"):
                    tip += "Take an umbrella. "
            return f"{tip}It's {temp} degrees Fahrenheit and {label.lower()}. Wind is {wind} miles per hour, with a {rain} percent chance of rain this hour.", None
        category = next((k for k, terms in CATEGORIES.items() if any(
            f" {t} " in f" {query} " for t in terms)), None)
        wants_hours = bool(re.search(r"\b(open|closed|close|closes|hours|closing|opens)\b", query))
        nearby = re.search(r"\b(nearest|closest|nearby|near me|around here|where is|where s|find a)\b", query)
        if not (context or nearby or wants_hours or category):
            return None
        try:
            data = load_directory(self.path)
        except (ValueError, KeyError, TypeError, OSError):
            data = {"places": []}
        places = data["places"]
        chosen = next((p for p in places if f' {words(p["name"])} ' in f" {query} "), None)
        index = 0
        if chosen:
            results = [chosen]
        elif category and (nearby or wants_hours or "show" in query):
            matches = [p for p in places if p["category"] == category]
            results = sorted(matches, key=lambda p: distance(data["reference"], p["point"]))[:3]
        elif context:
            names = context["names"]
            results = [p for name in names for p in places if p["name"] == name]
            pick = selection(re.sub(r"^(what about|how about) ", "", query), names)
            if not (pick or wants_hours):
                return None
            if [p["name"] for p in results] != names:
                return "The saved list changed. Please ask again.", None
            index = pick - 1 if pick else context["index"]
        elif (nearby and re.search(r"\b(nearby|closest|nearest|near me|around here)\b", query)) or (
                wants_hours and not query.startswith("open ") and not re.search(r"\b(timer|alarm|remind|sleep)\b", query)):
            return "I can only check places in our saved list.", None
        else:
            return None
        if not results:
            return "We haven't saved a place like that yet.", None
        place = results[index]
        names = [p["name"] for p in results]
        reply = place["name"] + "."
        if not context and not chosen:
            reply = f"Of our saved places, {place['name']} is closest to our reference point."
        if place.get("area"):
            reply += " It's in " + str(place["area"])[:50] + "."
        if wants_hours:
            reply += " " + (posted(place, now) if not re.search(r"tomorrow|weekend|next|yesterday", query)
                             else "I can only check today's hours.")
        elif len(results) > 1 and not context:
            reply += " Next is " + names[1] + "."
        return reply, dict(appId="local-places", names=names, index=index)
