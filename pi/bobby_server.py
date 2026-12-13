import json
import mimetypes
import os
import queue
import re
import signal
import subprocess
import sys
import threading
import time
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import requests
from google.genai import types as genai_types

from bobby_activity import Activity
from bobby_engine import speech_provider, AppToolBroker, BobbyAssistant, CardStore

HOST = "0.0.0.0"
PORT = int(os.getenv("BOBBY_HUD_PORT", "8080"))
HUD_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "hud")
YT_CACHE_DIR = "/tmp/bobby-music-cache"
YT_PROXY_CACHE = {}
YT_DOWNLOAD_LOCKS = {}
YT_LOCK_GUARD = threading.Lock()


def _find_cached_yt_file(video_id: str):
    safe = re.sub(r"[^a-zA-Z0-9_-]", "", str(video_id or ""))
    if not safe or not os.path.isdir(YT_CACHE_DIR):
        return None
    for ext in ("m4a", "webm", "mp3", "opus", "ogg"):
        p = os.path.join(YT_CACHE_DIR, f"{safe}.{ext}")
        if os.path.isfile(p) and os.path.getsize(p) > 4096:
            return p
    return None


def _download_yt_to_cache(video_id: str, yt_bin: str):
    safe = re.sub(r"[^a-zA-Z0-9_-]", "", str(video_id or ""))
    if not safe:
        return None
    with YT_LOCK_GUARD:
        lock = YT_DOWNLOAD_LOCKS.setdefault(safe, threading.Lock())
    with lock:
        found = _find_cached_yt_file(safe)
        if found:
            return found
        os.makedirs(YT_CACHE_DIR, exist_ok=True)
        out_tpl = os.path.join(YT_CACHE_DIR, f"{safe}.%(ext)s")
        subprocess.run(
            [yt_bin, "-f", "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio", "--no-playlist", "--no-warnings", "-o", out_tpl, f"https://www.youtube.com/watch?v={safe}"],
            capture_output=True,
            text=True,
            timeout=65,
        )
        return _find_cached_yt_file(safe)


class EventBus:
    def __init__(self):
        self._lock = threading.Lock()
        self._clients = []

    def subscribe(self):
        q = queue.Queue(maxsize=64)
        with self._lock:
            self._clients.append(q)
        return q

    def unsubscribe(self, q):
        with self._lock:
            if q in self._clients:
                self._clients.remove(q)

    def publish(self, event_type: str, data):
        payload = f"data: {json.dumps({'type': event_type, 'data': data})}\n\n".encode("utf-8")
        with self._lock:
            dead = []
            for q in self._clients:
                try:
                    q.put_nowait(payload)
                except queue.Full:
                    dead.append(q)
            for q in dead:
                self._clients.remove(q)


class BobbyAppRuntime:
    def __init__(self):
        self.bus = EventBus()
        self.state = "IDLE"
        self.subtitle = "Booting Bobby-Dex OS..."
        self.latest_response = None
        self.history = []
        self._last_level_push = 0.0

        self.activity = Activity()
        self.cards = CardStore(on_change=self._on_cards)
        self.broker = AppToolBroker()
        self.assistant = BobbyAssistant(
            on_state_change=self._on_state,
            on_audio_level=self._on_level,
            on_response=self._on_response,
            card_store=self.cards,
            on_ui_command=self._on_ui_command,
            tool_broker=self.broker,
        )
        self.assistant.record = self.log
        self.log("boot")
        self.worker = threading.Thread(target=self.assistant.run_loop, daemon=True)
        self.worker.start()

    def log(self, event, **fields):
        if not self.assistant.qa_mode:
            return self.activity.write(event, **fields)
        return True

    def _on_ui_command(self, cmd: dict):
        params = cmd.get("params") or {}
        if not isinstance(params, dict):
            params = {}
        self.log("action", action=cmd.get("type"), tool=cmd.get("tool") or cmd.get("command"),
                 app=cmd.get("appId"), request=cmd.get("requestId"), position=params.get("position"),
                 subject=params.get("name") if cmd.get("appId") == "app-5e873b54" else None)
        self.bus.publish("ui_command", cmd)

    def _on_state(self, state: str, subtitle: str):
        if self.state != state:
            self.log("state", state=state)
        self.state = state
        self.subtitle = subtitle
        self.bus.publish("state", {"state": state, "subtitle": subtitle, "muted": self.assistant.muted})

    def _on_level(self, level: float):
        now = time.monotonic()
        if level == 0.0 or (now - self._last_level_push) >= 0.05:
            self._last_level_push = now
            self.bus.publish("level", {"level": round(level, 3)})

    def _on_response(self, entry: dict):
        self.log("reply", text=entry.get("spoken"), kind=entry.get("category"), mode=entry.get("mode"))
        self.latest_response = entry
        self.history.insert(0, entry)
        self.history = self.history[:10]
        self.bus.publish("response", entry)

    def _on_cards(self, snapshot: dict):
        if hasattr(self,"assistant"):
            self.log("cards", status=", ".join(f"{key} {len(snapshot.get(key, []))}"
                    for key in ("homework","reminders","alarms","timers")))
        self.bus.publish("cards", snapshot)

    def _hud_version(self) -> str:
        parts = []
        for fn in ("index.html", "hud.css", "hud.js", "scanner.js", "school.js", "pokedex.json", "custom_apps.json"):
            p = os.path.join(HUD_DIR, fn)
            try:
                st = os.stat(p)
                parts.append(f"{fn}:{st.st_mtime_ns}:{st.st_size}")
            except OSError:
                parts.append(f"{fn}:0")
        return "|".join(parts)

    def snapshot(self):
        frame = self.assistant.last_wake_frame
        return {
            "state": self.state,
            "subtitle": self.subtitle,
            "muted": self.assistant.muted,
            "wakeWord": self.assistant.display_wake,
            "speechProvider": speech_provider(),
            "wakeFrameAgeMs": round(1000 * (time.monotonic()-frame)) if frame is not None else None,
            "weatherStatus": self.assistant.local_answers.weather_status(),
            "model": self.assistant.gemini_model,
            "qaMode": bool(self.assistant.qa_mode),
            "hudVersion": self._hud_version(),
            "userBirthday": self.assistant.user_birthday,
            "ageFilter": self.assistant.age_filter,
            "latestResponse": self.latest_response,
            "history": self.history,
            "cards": self.cards.snapshot(),
        }


RUNTIME = None


class HudRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        pass

    def _send_json(self, obj, status=200):
        raw = json.dumps(obj).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _read_json(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def _speaker(self, body=None, *, write=False):
        # Only the local display can control PipeWire. Ignore cross-origin form posts.
        if self.client_address[0] not in ("127.0.0.1", "::1"):
            return self._send_json({"ok": False}, 403)
        if write and (self.headers.get("Origin") != f"http://localhost:{PORT}"
                      or self.headers.get_content_type() != "application/json"
                      or not isinstance(body, dict) or not isinstance(body.get("muted"), bool)):
            return self._send_json({"ok": False}, 400)
        env = dict(os.environ, LC_ALL="C")
        env.setdefault("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")

        def wpctl(command, *args):
            return subprocess.run(["wpctl", command, "@DEFAULT_AUDIO_SINK@", *args],
                                  check=True, capture_output=True, text=True, env=env, timeout=2).stdout

        try:
            if write:
                wpctl("set-mute", "1" if body["muted"] else "0")
            volume = wpctl("get-volume")
            if write:
                RUNTIME.log("speaker", status="muted" if "[MUTED]" in volume else "audible")
            if volume.startswith("Volume:"):
                RUNTIME.assistant.speaker_muted = "[MUTED]" in volume
                if RUNTIME.assistant.speaker_muted:
                    RUNTIME.assistant.interrupt_dialogue("speaker muted")
                return self._send_json({"ok": True, "muted": "[MUTED]" in volume})
        except (OSError, subprocess.SubprocessError):
            pass
        return self._send_json({"ok": False}, 503)

    def do_GET(self):
        parsed = urlparse(self.path)
        req_path = parsed.path

        if req_path == "/api/speaker":
            return self._speaker()

        if req_path == "/api/state":
            return self._send_json(RUNTIME.snapshot())

        if req_path == "/api/sleep/cache-status":
            qs = parse_qs(parsed.query)
            voice_slug = re.sub(r"[^a-zA-Z0-9_-]", "", (qs.get("voiceId", ["nPczCjzI2devNBz1zQrb"])[0] or "x"))[:40]
            audio_dir = os.path.join(HUD_DIR, "sleep-audio")
            counts = {}
            if os.path.isdir(audio_dir):
                for fname in os.listdir(audio_dir):
                    m = re.match(r"^([a-zA-Z0-9_-]+)__([a-zA-Z0-9_-]+)__seg(\d+)\.mp3$", fname)
                    if m and m.group(2) == voice_slug:
                        counts[m.group(1)] = counts.get(m.group(1), 0) + 1
            cached_ids = [sid for sid, cnt in counts.items() if cnt >= 3]
            return self._send_json({"ok": True, "cachedIds": cached_ids})

        if req_path == "/api/music/stations":
            qs = parse_qs(parsed.query)
            q = (qs.get("q", ["kids"])[0] or "kids").strip()
            try:
                r = requests.get(
                    "https://de1.api.radio-browser.info/json/stations/search",
                    params={"tag": q, "limit": 12, "hidebroken": "true", "order": "clickcount", "reverse": "true"},
                    headers={"User-Agent": "ProjectBobby/1.0"},
                    timeout=8,
                )
                rows = r.json() if r.ok else []
                if not rows:
                    r2 = requests.get(
                        "https://de1.api.radio-browser.info/json/stations/search",
                        params={"name": q, "limit": 12, "hidebroken": "true", "order": "clickcount", "reverse": "true"},
                        headers={"User-Agent": "ProjectBobby/1.0"},
                        timeout=8,
                    )
                    rows = r2.json() if r2.ok else []
                stations = [
                    {"name": (st.get("name") or "Station").strip(), "url": st.get("url_resolved") or st.get("url")}
                    for st in rows
                    if (st.get("url_resolved") or st.get("url") or "").startswith(("https://", "http://"))
                ][:10]
                return self._send_json({"ok": True, "stations": stations})
            except Exception as e:
                return self._send_json({"ok": False, "stations": [], "error": str(e)})

        if req_path == "/api/music/proxy-stream":
            qs = parse_qs(parsed.query)
            token = (qs.get("token", [""])[0] or "").strip()
            item = YT_PROXY_CACHE.get(token)
            if not item:
                return self._send_json({"ok": False, "error": "Stream expired"}, 404)
            cached = _find_cached_yt_file(item.get("videoId", ""))
            if not cached and item.get("url"):
                try:
                    hdrs = {"User-Agent": (item.get("headers") or {}).get("User-Agent", "Mozilla/5.0")}
                    if self.headers.get("Range"):
                        hdrs["Range"] = self.headers.get("Range")
                    up = requests.get(item["url"], headers=hdrs, stream=True, timeout=15)
                    if up.status_code in (200, 206):
                        self.send_response(up.status_code)
                        self.send_header("Content-Type", up.headers.get("Content-Type") or "audio/mp4")
                        if up.headers.get("Content-Length"):
                            self.send_header("Content-Length", up.headers["Content-Length"])
                        if up.headers.get("Content-Range"):
                            self.send_header("Content-Range", up.headers["Content-Range"])
                        self.send_header("Accept-Ranges", up.headers.get("Accept-Ranges", "bytes"))
                        self.end_headers()
                        for chunk in up.iter_content(chunk_size=32768):
                            if chunk:
                                self.wfile.write(chunk)
                        return
                except Exception:
                    pass
            if not cached and item.get("videoId"):
                cached = _download_yt_to_cache(item["videoId"], item.get("ytBin", "yt-dlp"))
            if not cached or not os.path.isfile(cached):
                return self._send_json({"ok": False, "error": "Audio unavailable"}, 502)
            size = os.path.getsize(cached)
            ctype, _ = mimetypes.guess_type(cached)
            rng = self.headers.get("Range")
            start, end = 0, size - 1
            status = 200
            if rng and rng.startswith("bytes="):
                parts = rng.replace("bytes=", "").split("-")
                if parts[0].isdigit():
                    start = int(parts[0])
                if len(parts) > 1 and parts[1].isdigit():
                    end = min(size - 1, int(parts[1]))
                status = 206
            length = max(0, end - start + 1)
            self.send_response(status)
            self.send_header("Content-Type", ctype or "audio/mp4")
            self.send_header("Content-Length", str(length))
            self.send_header("Accept-Ranges", "bytes")
            if status == 206:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.end_headers()
            with open(cached, "rb") as f:
                f.seek(start)
                left = length
                while left > 0:
                    buf = f.read(min(65536, left))
                    if not buf:
                        break
                    self.wfile.write(buf)
                    left -= len(buf)
            return

        if req_path == "/api/music/yt-stream":
            qs = parse_qs(parsed.query)
            q = (qs.get("q", [""])[0] or "").strip()
            if not q:
                return self._send_json({"ok": False, "error": "Missing query"}, 400)
            age_filter = (qs.get("ageFilter", [RUNTIME.assistant.age_filter])[0] or "strict").lower()
            try:
                user_age = int(qs.get("userAge", [RUNTIME.assistant.compute_user_age() or 11])[0])
            except Exception:
                user_age = 11
            clean_only = str(qs.get("cleanOnly", ["0"])[0]).lower() in ("1", "true")
            track_index = max(0, int(qs.get("trackIndex", ["0"])[0] or 0))

            is_url = q.startswith(("http://", "https://"))
            search_q = f"{q} clean audio" if (not is_url and clean_only and not re.search(r"\b(clean|instrumental|acoustic|kid)\b", q, re.I)) else q
            search_count = 1 if is_url else max(3, min(6, track_index + 3))
            target = q if is_url else f"ytsearch{search_count}:{search_q}"

            yt_candidates = [
                os.path.expanduser("~/bobby/venv/bin/yt-dlp"),
                os.path.expanduser("~/.local/bin/yt-dlp"),
                "yt-dlp",
            ]
            yt_bin = next((c for c in yt_candidates if c == "yt-dlp" or os.path.isfile(c)), "yt-dlp")
            try:
                proc = subprocess.run(
                    [yt_bin, "-f", "bestaudio[ext=m4a][protocol=https]/bestaudio[ext=webm][protocol=https]/bestaudio[protocol=https]/bestaudio", "--no-playlist", "--dump-json", "--no-warnings", target],
                    capture_output=True,
                    text=True,
                    timeout=28,
                )
                entries = []
                for ln in (proc.stdout or "").splitlines():
                    ln = ln.strip()
                    if ln.startswith("{"):
                        try:
                            entries.append(json.loads(ln))
                        except Exception:
                            pass
                if not entries:
                    return self._send_json({"ok": False, "error": (proc.stderr or "No matching YouTube Music tracks found").strip()[:180]})

                safe = []
                block_reason = ""
                explicit_re = re.compile(r"\b(explicit|parental advisory|uncensored|nsfw|18\+|dirty version|explicit lyrics)\b", re.I)

                def is_direct_https(u, proto):
                    return isinstance(u, str) and u.startswith("https://") and ".m3u8" not in u and (not proto or proto in ("https", "http"))

                for e in entries:
                    age_lim = int(e.get("age_limit") or 0)
                    hay = f"{e.get('title', '')} {e.get('description', '')} {' '.join(e.get('tags') or [])}"
                    if age_filter != "off":
                        if age_lim > 0 and age_lim > user_age:
                            block_reason = f"YouTube age limit ({age_lim}+) exceeds user age ({user_age})"
                            continue
                        if explicit_re.search(hay):
                            block_reason = "Track is marked Explicit / Parental Advisory"
                            continue
                    url = e.get("url") if is_direct_https(e.get("url"), e.get("protocol")) else ""
                    if not url:
                        fmts = e.get("formats") or []
                        audio_only = [
                            f for f in fmts
                            if is_direct_https(f.get("url"), f.get("protocol"))
                            and f.get("vcodec") == "none"
                            and f.get("acodec") not in (None, "none")
                        ]
                        m4a = [f for f in audio_only if f.get("ext") == "m4a" or str(f.get("acodec") or "").startswith("mp4a")]
                        pool = m4a or audio_only
                        pool.sort(key=lambda f: float(f.get("abr") or f.get("tbr") or 0), reverse=True)
                        url = pool[0]["url"] if pool else ""
                    if url:
                        safe.append({
                            "videoId": e.get("id") or "",
                            "title": e.get("title") or q,
                            "artist": e.get("artist") or e.get("uploader") or "",
                            "rawUrl": url,
                            "headers": e.get("http_headers") or {},
                            "ageLimit": age_lim,
                        })

                if not safe:
                    return self._send_json({"ok": False, "blocked": True, "error": block_reason or f"Blocked by Age Guard for age {user_age}"})
                chosen = safe[track_index % len(safe)]
                tok = f"{int(time.time())}-{abs(hash(chosen['rawUrl'])) % 999999}"
                YT_PROXY_CACHE[tok] = {
                    "videoId": chosen["videoId"],
                    "url": chosen["rawUrl"],
                    "headers": chosen["headers"],
                    "ytBin": yt_bin,
                }
                return self._send_json({
                    "ok": True,
                    "title": chosen["title"],
                    "artist": chosen["artist"],
                    "url": f"./api/music/proxy-stream?token={tok}",
                    "ageLimit": chosen["ageLimit"],
                    "safeCount": len(safe),
                })
            except FileNotFoundError:
                return self._send_json({"ok": False, "error": "yt-dlp is not installed on Pi (pip install yt-dlp)"})
            except Exception as e:
                return self._send_json({"ok": False, "error": str(e)})

        if req_path == "/events":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()

            q = RUNTIME.bus.subscribe()
            try:
                init_msg = f"data: {json.dumps({'type': 'init', 'data': RUNTIME.snapshot()})}\n\n".encode("utf-8")
                self.wfile.write(init_msg)
                self.wfile.flush()
                while True:
                    try:
                        chunk = q.get(timeout=15)
                        self.wfile.write(chunk)
                        self.wfile.flush()
                    except queue.Empty:
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()
            except Exception:
                pass
            finally:
                RUNTIME.bus.unsubscribe(q)
            return

        if req_path == "/api/apps/image-search":
            qs = parse_qs(parsed.query)
            q = (qs.get("q", [""])[0] or "").strip()
            limit = max(1, min(8, int((qs.get("limit", ["4"])[0] or "4"))))
            if not q:
                return self._send_json({"ok": False, "error": "Missing search query", "images": []}, 400)
            nsfw_re = re.compile(r"\b(nsfw|porn|xxx|nude|naked|hentai|gore|bloody|suicide|cocaine|heroin|meth|explicit|erotic|sexy|boobs|dick|cock|pussy|fuck|shit)\b", re.I)
            if nsfw_re.search(q):
                return self._send_json({"ok": False, "blocked": True, "error": "Search blocked by Age Guard!", "images": []})

            images = []
            seen = set()
            def push_img(item):
                if item and item.get("url") and item["url"] not in seen:
                    seen.add(item["url"])
                    images.append(item)

            # 1) Smart PokéAPI lookup for Pokémon names
            slug = re.sub(r"\b(pokemon|pokémon|card|artwork|sprite|picture|image|photo)\b", "", q.lower()).strip()
            slug = re.sub(r"[^a-z0-9-]+", "-", slug).strip("-")
            if 2 <= len(slug) <= 28 and "--" not in slug:
                try:
                    pr = requests.get(f"https://pokeapi.co/api/v2/pokemon/{slug}", timeout=4)
                    if pr.ok:
                        pd = pr.json()
                        other = (pd.get("sprites") or {}).get("other") or {}
                        official = (other.get("official-artwork") or {}).get("front_default")
                        shiny = (other.get("official-artwork") or {}).get("front_shiny")
                        home_art = (other.get("home") or {}).get("front_default")
                        meta = {
                            "id": pd.get("id"),
                            "name": pd.get("name"),
                            "types": [t["type"]["name"] for t in (pd.get("types") or []) if t.get("type")],
                            "stats": {s["stat"]["name"]: s["base_stat"] for s in (pd.get("stats") or []) if s.get("stat")},
                            "moves": [m["move"]["name"] for m in (pd.get("moves") or [])[:6] if m.get("move")],
                            "height": pd.get("height"),
                            "weight": pd.get("weight"),
                        }
                        if official:
                            push_img({"url": official, "thumb": official, "title": f"{pd.get('name')} (Official Artwork)", "source": "PokéAPI", "meta": meta})
                        if shiny:
                            push_img({"url": shiny, "thumb": shiny, "title": f"{pd.get('name')} (Shiny Artwork)", "source": "PokéAPI", "meta": meta})
                        if home_art:
                            push_img({"url": home_art, "thumb": home_art, "title": f"{pd.get('name')} (3D Home)", "source": "PokéAPI", "meta": meta})
                except Exception:
                    pass

            if qs.get("source") == ["pokedex"]:
                return self._send_json({"ok": True, "query": q, "images": images[:limit]})

            # 2) Openverse (SafeSearch mature=false)
            if len(images) < limit:
                try:
                    or_res = requests.get(
                        "https://api.openverse.org/v1/images/",
                        params={"q": q, "mature": "false", "page_size": limit + 4},
                        headers={"User-Agent": "ProjectBobby/1.0 (Kid-Safe Mini App Studio)"},
                        timeout=6,
                    )
                    if or_res.ok:
                        for row in (or_res.json().get("results") or []):
                            if len(images) >= limit:
                                break
                            if row.get("mature") or nsfw_re.search(str(row.get("title") or "")):
                                continue
                            u = row.get("url") or ""
                            if u.startswith(("https://", "http://")):
                                push_img({"url": u, "thumb": row.get("thumbnail") or u, "title": row.get("title") or q, "source": "Openverse"})
                except Exception:
                    pass

            # 3) Wikimedia Commons fallback
            if len(images) < limit:
                try:
                    wr = requests.get(
                        "https://commons.wikimedia.org/w/api.php",
                        params={
                            "action": "query", "format": "json", "generator": "search", "gsrnamespace": "6",
                            "gsrsearch": q, "gsrlimit": limit + 4, "prop": "imageinfo", "iiprop": "url|mime", "iiurlwidth": "640",
                        },
                        headers={"User-Agent": "ProjectBobby/1.0 (Kid-Safe Mini App Studio)"},
                        timeout=6,
                    )
                    if wr.ok:
                        pages = ((wr.json().get("query") or {}).get("pages") or {}).values()
                        for pg in pages:
                            if len(images) >= limit:
                                break
                            info = (pg.get("imageinfo") or [None])[0]
                            if not info or not re.match(r"^image/(jpeg|png|webp|gif)$", str(info.get("mime") or ""), re.I):
                                continue
                            title = str(pg.get("title") or q)
                            if nsfw_re.search(title):
                                continue
                            u = info.get("thumburl") or info.get("url")
                            if u:
                                clean_title = re.sub(r"\.[^.]+$", "", re.sub(r"^File:", "", title, flags=re.I))
                                push_img({"url": u, "thumb": u, "title": clean_title, "source": "Wikimedia Commons"})
                except Exception:
                    pass

            return self._send_json({"ok": True, "query": q, "images": images[:limit]})

        if req_path == "/api/apps/proxy":
            qs = parse_qs(parsed.query)
            target_url = (qs.get("url", [""])[0] or "").strip()
            u_parsed = urlparse(target_url)
            host = (u_parsed.hostname or "").lower()
            nsfw_re = re.compile(r"\b(nsfw|porn|xxx|nude|naked|hentai|gore|explicit|erotic)\b", re.I)
            if u_parsed.scheme not in ("http", "https") or not host or host in ("localhost", "::1") or host.endswith(".local") or host.startswith(("127.", "10.", "192.168.", "169.254.")) or nsfw_re.search(target_url):
                return self._send_json({"ok": False, "error": "URL blocked by safety guard"}, 403)
            try:
                up = requests.get(target_url, headers={"User-Agent": "ProjectBobby/1.0", "Accept": "application/json, text/plain, */*"}, timeout=10)
                raw = up.content
                self.send_response(up.status_code)
                self.send_header("Content-Type", up.headers.get("Content-Type") or "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(raw)
                return
            except Exception as e:
                return self._send_json({"ok": False, "error": str(e)}, 502)

        # Static HUD files
        rel = "index.html" if req_path in ("/", "") else req_path.lstrip("/")
        full_path = os.path.normpath(os.path.join(HUD_DIR, rel))
        if not full_path.startswith(os.path.normpath(HUD_DIR)) or not os.path.isfile(full_path):
            return self._send_json({"ok": False, "error": "Not found"}, 404)

        ctype, _ = mimetypes.guess_type(full_path)
        with open(full_path, "rb") as f:
            data = f.read()
        self.send_response(200)
        if rel == "noto-emoji.woff2":
            self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Type", ctype or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        parsed = urlparse(self.path)
        req_path = parsed.path
        try:
            body = self._read_json()
        except Exception:
            body = {}

        if req_path == "/api/school":
            from bobby_school import handle
            return handle(self, body, PORT, RUNTIME.assistant.qa_mode)

        if req_path.startswith("/api/clock/"):
            if (self.client_address[0] not in ("127.0.0.1", "::1") or RUNTIME.assistant.qa_mode
                    or self.headers.get("Host") != f"localhost:{PORT}"
                    or self.headers.get("Origin") != f"http://localhost:{PORT}" or not isinstance(body, dict)):
                return self._send_json({"ok": False}, 403)
            try:
                if req_path.endswith("/wifi"):
                    from bobby_local import wifi_area
                    if body.get("consent") is not True:
                        return self._send_json({"ok": False}, 400)
                    return self._send_json({"area": wifi_area()})
                import bobby_network
                if req_path != "/api/clock/forecast":
                    return self._send_json(bobby_network.handle(req_path.split("/")[-1], body))
                if body["forecast"] and (not body.get("network") or body["network"] != bobby_network.network()):
                    return self._send_json({"ok": False}, 409)
                RUNTIME.assistant.local_answers.forecast(body["forecast"], body.get("network"))
                return self._send_json({"ok": True})
            except Exception:
                return self._send_json({"ok": False}, 503)

        if req_path == "/api/activity":
            if (self.client_address[0] not in ("127.0.0.1", "::1")
                    or self.headers.get("Origin") != f"http://localhost:{PORT}"
                    or not isinstance(body, dict)):
                return self._send_json({"ok": False}, 403)
            event = body.get("event")
            if event not in ("tap", "change", "submit", "page", "card", "choices", "playback", "view", "alarm"):
                return self._send_json({"ok": False}, 400)
            if event in ("tap", "change", "submit", "view") and body.get("control") not in ("cornerBrand","followUpBtn","talkCard"):
                RUNTIME.assistant.interrupt_dialogue("touch" if event != "view" else "reload")
            if event == "playback":
                RUNTIME.assistant.media_active = body.get("status") == "active"
                if RUNTIME.assistant.media_active and RUNTIME.assistant.turn.depth:
                    RUNTIME.assistant.interrupt_dialogue("playback")
            fields = {k: body[k] for k in ("input", "control", "app", "page", "subject", "number", "choices", "status") if k in body}
            return self._send_json({"ok": RUNTIME.log(event, **fields)})

        if req_path.startswith("/api/cards/") or req_path in ("/api/mute", "/api/reset-chat", "/api/exit",
                "/api/stop-speaking", "/api/ring-state", "/api/sleep/generate"):
            RUNTIME.log("request", action=req_path[5:], kind=body.get("kind"), status=body.get("ringing"))
        if req_path == "/api/trigger":
            if RUNTIME.assistant.muted:
                return self._send_json({"ok": False, "error": "Mic is off"}, 409)
            RUNTIME.assistant.trigger_manual_listen()
            return self._send_json({"ok": True})

        if req_path == "/api/speaker":
            return self._speaker(body, write=True)

        if req_path == "/api/mute":
            target = body.get("muted")
            if target is None:
                target = not RUNTIME.assistant.muted
            RUNTIME.assistant.set_muted(bool(target))
            return self._send_json({"ok": True, "muted": RUNTIME.assistant.muted})

        if req_path == "/api/reset-chat":
            RUNTIME.assistant.reset_history()
            return self._send_json({"ok": True})

        if req_path == "/api/ring-state":
            RUNTIME.assistant.set_ringing(bool(body.get("ringing")), str(body.get("kind") or ""))
            return self._send_json({"ok": True})

        if req_path == "/api/qa/tap":
            cmd = {
                "type": "qa_tap",
                "selector": str(body.get("selector") or ""),
                "page": body.get("page"),
                "uiCommand": body.get("uiCommand"),
            }
            RUNTIME.bus.publish("ui_command", cmd)
            return self._send_json({"ok": True})

        if req_path == "/api/ask-text":
            prompt = str(body.get("prompt") or "").strip()
            if not prompt:
                return self._send_json({"ok": False, "error": "Empty prompt"}, 400)
            RUNTIME.assistant.ask_text_async(prompt)
            return self._send_json({"ok": True})

        if req_path == "/api/apps/state":
            app_id = str(body.get("appId") or "").strip()
            if app_id:
                RUNTIME.broker.update_state(app_id, body.get("state") or {})
            return self._send_json({"ok": True})

        if req_path == "/api/apps/tool-result":
            req_id = str(body.get("requestId") or "").strip()
            resolved = RUNTIME.broker.resolve_result(req_id, result=body.get("result"), error=body.get("error"))
            RUNTIME.log("tool_result", request=req_id, status="late" if not resolved else
                        "error" if body.get("error") else "received")
            return self._send_json({"ok": resolved})

        if req_path == "/api/cards/homework":
            item = RUNTIME.cards.add_homework(
                body.get("title", ""), body.get("subject", "School"), body.get("due", "Soon")
            )
            return self._send_json({"ok": True, "item": item})

        if req_path == "/api/cards/reminder":
            item = RUNTIME.cards.add_reminder(
                body.get("text", ""),
                body.get("time_hint", "Today"),
                body.get("alert_time", ""),
                body.get("sound", "bouncy_marimba"),
            )
            return self._send_json({"ok": True, "item": item})

        if req_path == "/api/cards/reminder/update":
            RUNTIME.cards.update_reminder(
                body.get("id", ""),
                text=body.get("text"),
                time_hint=body.get("time_hint"),
                alert_time=body.get("alert_time"),
                sound=body.get("sound"),
            )
            return self._send_json({"ok": True})

        if req_path == "/api/cards/alarm":
            item = RUNTIME.cards.add_alarm(
                body.get("time", "07:30"),
                body.get("label", "Alarm"),
                sound=body.get("sound", "poke_chime"),
                snooze_minutes=body.get("snooze_minutes", 5),
                max_snoozes=body.get("max_snoozes", 3),
                snooze_behavior=body.get("snooze_behavior", "standard"),
                run_morning_routine=bool(body.get("run_morning_routine", False)),
            )
            return self._send_json({"ok": True, "item": item})

        if req_path == "/api/cards/alarm/update":
            RUNTIME.cards.update_alarm(
                body.get("id", ""),
                time=body.get("time"),
                label=body.get("label"),
                sound=body.get("sound"),
                snooze_minutes=body.get("snooze_minutes"),
                max_snoozes=body.get("max_snoozes"),
                snooze_behavior=body.get("snooze_behavior"),
                run_morning_routine=body.get("run_morning_routine"),
            )
            return self._send_json({"ok": True})

        if req_path == "/api/cards/morning":
            saved = RUNTIME.cards.save_morning_routine(body.get("morning_routine") or {})
            return self._send_json({"ok": True, "morning_routine": saved})

        if req_path == "/api/cards/sleep":
            saved = RUNTIME.cards.save_sleep_data(body.get("sleep_data") or {})
            return self._send_json({"ok": True, "sleep_data": saved})

        if req_path == "/api/sleep/generate":
            topic = str(body.get("topic") or "A quiet cloud ship drifting above Saturn").strip()
            length = str(body.get("length") or "medium").lower()
            soundscape = str(body.get("soundscape") or "rain_cabin")
            seg_count = 8 if length == "long" else 4 if length == "short" else 6
            if not RUNTIME.assistant.gemini_client:
                return self._send_json({"ok": False, "error": "Missing GEMINI_API_KEY in ~/bobby/.env"}, 400)
            try:
                profile = RUNTIME.assistant.myles_profile or ""
                prompt = (
                    "You are a master children's sleep story author writing for an 11-year-old boy named Myles.\n"
                    + (f"About Myles:\n{profile}\n" if profile else "")
                    + f'Write a deeply calming, cozy, slow-paced bedtime sleep story about: "{topic}".\n'
                    + f'Break the story into {seg_count} gentle paragraphs ("segments") of 3-4 smooth, soothing sentences each, becoming sleepier toward the end.\n'
                    + 'Zero action, zero scary moments. For each segment pick optional sfx from: "wind_chime", "soft_thunder", "wave_swell", "cricket_chirp", "star_sparkle", or "".\n'
                    + 'Also pick best soundscape from: "rain_cabin", "starship_hum", "ocean_waves", "forest_night", "lullaby_music".\n'
                    + 'Respond ONLY with valid JSON: {"title":"Short title","icon":"single emoji","summary":"1-sentence description","soundscape":"rain_cabin","segments":[{"sfx":"star_sparkle","text":"..."}]}'
                )
                resp = RUNTIME.assistant.gemini_client.models.generate_content(
                    model=RUNTIME.assistant.gemini_model,
                    contents=prompt,
                    config=genai_types.GenerateContentConfig(temperature=0.75, response_mime_type="application/json"),
                )
                story = json.loads((resp.text or "{}").strip())
                story.setdefault("soundscape", soundscape)
                return self._send_json({"ok": True, "story": story})
            except Exception as e:
                return self._send_json({"ok": False, "error": str(e)}, 500)

        if req_path == "/api/sleep/tts" and speech_provider() == "local":
            return self._send_json({"ok": False, "error": "Cloud speech is off"}, 403)
        if req_path == "/api/sleep/tts":
            story_id = re.sub(r"[^a-zA-Z0-9_-]", "", str(body.get("storyId") or "story"))[:40] or "story"
            seg_idx = max(0, int(body.get("segIndex") or 0))
            req_voice = str(body.get("voiceId") or "nPczCjzI2devNBz1zQrb").strip()
            fallback_voice = os.getenv("ELEVENLABS_VOICE_ID", "JBFqnCBsd6RMkjVDRZzb").strip() or "JBFqnCBsd6RMkjVDRZzb"
            voice_id = fallback_voice if req_voice == "bobby" else req_voice
            voice_slug = re.sub(r"[^a-zA-Z0-9_-]", "", req_voice)[:40] or "v"
            text = str(body.get("text") or "").strip()
            speed = max(0.7, min(1.0, float(body.get("speed") or 0.80)))
            if not text:
                return self._send_json({"ok": False, "error": "Missing text"}, 400)

            audio_dir = os.path.join(HUD_DIR, "sleep-audio")
            os.makedirs(audio_dir, exist_ok=True)
            fname = f"{story_id}__{voice_slug}__seg{seg_idx}.mp3"
            fpath = os.path.join(audio_dir, fname)
            rel_url = f"./sleep-audio/{fname}"
            if os.path.isfile(fpath) and os.path.getsize(fpath) > 500:
                return self._send_json({"ok": True, "audioUrl": rel_url, "cached": True})

            api_key = os.getenv("ELEVENLABS_API_KEY", "").strip()
            if not api_key:
                return self._send_json({"ok": False, "error": "Missing ELEVENLABS_API_KEY in ~/bobby/.env"})
            try:
                def call_el(vid, mid):
                    return requests.post(
                        f"https://api.elevenlabs.io/v1/text-to-speech/{vid}",
                        headers={"xi-api-key": api_key, "Content-Type": "application/json", "Accept": "audio/mpeg"},
                        json={
                            "text": text,
                            "model_id": mid,
                            "voice_settings": {
                                "stability": 0.84,
                                "similarity_boost": 0.78,
                                "style": 0.0,
                                "use_speaker_boost": True,
                                "speed": speed,
                            },
                        },
                        timeout=40,
                    )
                r = call_el(voice_id, "eleven_multilingual_v2")
                if not r.ok and fallback_voice and fallback_voice != voice_id:
                    r = call_el(fallback_voice, "eleven_flash_v2_5")
                if not r.ok:
                    return self._send_json({"ok": False, "error": f"ElevenLabs HTTP {r.status_code}"}, r.status_code)
                with open(fpath, "wb") as f:
                    f.write(r.content)
                return self._send_json({"ok": True, "audioUrl": rel_url, "cached": False})
            except Exception as e:
                return self._send_json({"ok": False, "error": str(e)}, 500)

        if req_path == "/api/stop-speaking":
            RUNTIME.assistant.interrupt_dialogue("stop")
            RUNTIME.assistant.stop_speaking()
            return self._send_json({"ok": True})

        if req_path == "/api/speak":
            txt = str(body.get("text") or "").strip()
            if not txt:
                return self._send_json({"ok": False, "error": "Empty text"}, 400)
            quiet_ui = bool(body.get("quiet_ui", False))
            RUNTIME.log("narration", text=txt)
            try:
                if speech_provider() == "local":
                    completed = RUNTIME.assistant._speak_local(txt, RUNTIME.assistant.turn)
                else:
                    completed = RUNTIME.assistant.speak_elevenlabs(txt, quiet_ui=quiet_ui)
                if not quiet_ui:
                    RUNTIME.assistant.on_state_change("IDLE", RUNTIME.assistant._idle_prompt())
                return self._send_json({"ok": True, "cancelled": not completed})
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                if not quiet_ui:
                    RUNTIME.assistant.on_state_change("IDLE", RUNTIME.assistant._idle_prompt())
                return
            except Exception as e:
                if not quiet_ui:
                    RUNTIME.assistant.on_state_change("IDLE", RUNTIME.assistant._idle_prompt())
                return self._send_json({"ok": False, "error": str(e)}, 500)

        if req_path == "/api/morning/news":
            minutes = max(1.0, min(10.0, float(body.get("minutes") or 3)))
            topics = str(body.get("topics") or "science, space, sports, cool inventions").strip()
            headlines = []
            for feed_url in (
                "https://www.nasa.gov/rss/dyn/breaking_news.rss",
                "https://feeds.npr.org/1007/rss.xml",
                "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml",
            ):
                try:
                    rf = requests.get(feed_url, headers={"User-Agent": "ProjectBobby/1.0"}, timeout=5)
                    if rf.ok:
                        root = ET.fromstring(rf.text)
                        for item in root.findall(".//item")[:4]:
                            t = (item.findtext("title") or "").strip()
                            d = re.sub(r"<[^>]+>", "", (item.findtext("description") or "")).strip()
                            if t:
                                headlines.append(f"- {t}: {d[:140]}")
                except Exception:
                    pass
            target_words = int(min(480, max(90, minutes * 115)))
            if RUNTIME.assistant.gemini_client:
                try:
                    prompt = (
                        f"You are Bobby, an upbeat kid-friendly morning radio host for an 11-year-old boy named Myles.\n"
                        f"Write a {minutes:g}-minute (~{target_words} words) 100% kid-friendly, positive, exciting morning news briefing covering topics like: {topics}.\n"
                        f"Avoid scary violence or upsetting politics; highlight science, space, wildlife, sports, tech, and fun discoveries.\n"
                        + (f"Use these real current headlines where relevant:\n" + "\n".join(headlines[:10]) + "\n" if headlines else "")
                        + 'Respond ONLY with valid JSON: {"stories":[{"headline":"Short headline","summary":"1-sentence visual summary"}], "spoken":"Full upbeat spoken radio script"}'
                    )
                    resp = RUNTIME.assistant.gemini_client.models.generate_content(
                        model=RUNTIME.assistant.gemini_model,
                        contents=prompt,
                        config=genai_types.GenerateContentConfig(temperature=0.7, response_mime_type="application/json"),
                    )
                    parsed = json.loads((resp.text or "{}").strip())
                    return self._send_json({"ok": True, "stories": parsed.get("stories") or [], "spoken": parsed.get("spoken") or ""})
                except Exception as e:
                    print(f"[Morning News] Gemini fallback: {e}", flush=True)
            fallback_stories = [{"headline": h.lstrip("- ").split(":")[0], "summary": h.lstrip("- ")} for h in headlines[:4]] or [
                {"headline": "Good Morning, Explorer!", "summary": "NASA scientists, robotics engineers, and athletes around the world are making cool discoveries today!"}
            ]
            spoken = "Good morning Myles! Here is your Bobby-Dex Morning News! " + " ".join(s["summary"] for s in fallback_stories)
            return self._send_json({"ok": True, "stories": fallback_stories, "spoken": spoken})

        if req_path == "/api/morning/joke":
            count = max(1, min(5, int(body.get("count") or 2)))
            style = str(body.get("style") or "").strip()
            if RUNTIME.assistant.gemini_client:
                try:
                    profile = RUNTIME.assistant.myles_profile or ""
                    prompt = (
                        f"Generate {count} fresh, hilarious, 100% kid-friendly morning jokes for an 11-year-old boy named Myles.\n"
                        + (f"Myles's humor profile:\n{profile}\n" if profile else "")
                        + (f"Requested joke theme/style: {style}\n" if style else "")
                        + 'Respond ONLY with valid JSON: {"jokes":[{"setup":"...","punchline":"..."}]}'
                    )
                    resp = RUNTIME.assistant.gemini_client.models.generate_content(
                        model=RUNTIME.assistant.gemini_model,
                        contents=prompt,
                        config=genai_types.GenerateContentConfig(temperature=0.9, response_mime_type="application/json"),
                    )
                    parsed = json.loads((resp.text or "{}").strip())
                    return self._send_json({"ok": True, "jokes": parsed.get("jokes") or []})
                except Exception as e:
                    print(f"[Morning Joke] Gemini fallback: {e}", flush=True)
            return self._send_json({"ok": True, "jokes": []})

        if req_path == "/api/morning/checkin":
            mins_left = max(1, int(round(float(body.get("minutesLeft") or 3))))
            today_sched = body.get("todaySchedule") if isinstance(body.get("todaySchedule"), list) else []
            prev_msgs = body.get("previousMessages") if isinstance(body.get("previousMessages"), list) else []
            if RUNTIME.assistant.gemini_client:
                try:
                    profile = RUNTIME.assistant.myles_profile or ""
                    has_sched = len(today_sched) > 0
                    prompt = (
                        f'You are Bobby, an encouraging, cool, funny AI robot sidekick waking up an 11-year-old boy named Myles during his "rolling around in bed" time ({mins_left} minute(s) left).\n'
                        + (f"About Myles:\n{profile}\n" if profile else "")
                        + (
                            "Today's scheduled items for Myles:\n" + "\n".join(f"- {s}" for s in today_sched[:8])
                            + f"\nWrite ONE short, upbeat 1-2 sentence check-in encouraging him about one of today's items and mentioning about {mins_left} minute(s) left to stretch.\n"
                            if has_sched
                            else "Myles has nothing scheduled yet today! Write ONE genuinely cool, confident, NOT-lame, kid-friendly daily affirmation (1-2 punchy sentences) for an 11-year-old boy—think leveling up, curiosity, sports, or adventure, never cheesy baby talk.\n"
                        )
                        + ("Do NOT repeat:\n" + "\n".join(f"- {m}" for m in prev_msgs[-6:]) + "\n" if prev_msgs else "")
                        + 'Respond ONLY with valid JSON: {"message":"..."}'
                    )
                    resp = RUNTIME.assistant.gemini_client.models.generate_content(
                        model=RUNTIME.assistant.gemini_model,
                        contents=prompt,
                        config=genai_types.GenerateContentConfig(temperature=0.9, response_mime_type="application/json"),
                    )
                    parsed = json.loads((resp.text or "{}").strip())
                    return self._send_json({"ok": True, "message": str(parsed.get("message") or "").strip()})
                except Exception as e:
                    print(f"[Morning Checkin] Gemini fallback: {e}", flush=True)
            return self._send_json({"ok": True, "message": ""})

        if req_path == "/api/cards/timer":
            item = RUNTIME.cards.start_timer(body.get("minutes", 5), body.get("label", "Timer"))
            return self._send_json({"ok": True, "item": item})

        if req_path == "/api/cards/toggle":
            kind = body.get("kind")
            item_id = body.get("id")
            if kind == "homework":
                RUNTIME.cards.toggle_homework(item_id)
            elif kind == "reminder":
                RUNTIME.cards.toggle_reminder(item_id)
            elif kind == "alarm":
                RUNTIME.cards.toggle_alarm(item_id)
            return self._send_json({"ok": True})

        if req_path == "/api/cards/forget":
            removed = RUNTIME.cards.forget_fact(body.get("id"))
            return self._send_json({"ok": removed})

        if req_path == "/api/cards/delete":
            kind = body.get("kind")
            item_id = body.get("id")
            if kind == "homework":
                RUNTIME.cards.delete_homework(item_id)
            elif kind == "reminder":
                RUNTIME.cards.delete_reminder(item_id)
            elif kind == "alarm":
                RUNTIME.cards.delete_alarm(item_id)
            elif kind == "timer":
                RUNTIME.cards.delete_timer(item_id)
            return self._send_json({"ok": True})

        if req_path == "/api/exit":
            RUNTIME.assistant.interrupt_dialogue("exit")
            RUNTIME.assistant.set_ringing(False)
            self._send_json({"ok": True})
            def _close_kiosk():
                time.sleep(0.15)
                try:
                    subprocess.run(["pkill", "-f", "^[^ ]*chrom.*localhost:8080"], check=False)
                except Exception:
                    pass
            threading.Thread(target=_close_kiosk, daemon=True).start()
            return

        return self._send_json({"ok": False, "error": "Unknown route"}, 404)


class QuietThreadingHTTPServer(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        _, exc, _ = sys.exc_info()
        if isinstance(exc, (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)):
            return
        super().handle_error(request, client_address)


def main():
    global RUNTIME
    RUNTIME = BobbyAppRuntime()
    server = QuietThreadingHTTPServer((HOST, PORT), HudRequestHandler)
    print(f"🔴⚡ BOBBY-DEX OS HUD Server running at http://localhost:{PORT}", flush=True)

    def handle_sig(sig, frame):
        RUNTIME.assistant.running = False
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, handle_sig)
    signal.signal(signal.SIGINT, handle_sig)
    server.serve_forever()


if __name__ == "__main__":
    main()
