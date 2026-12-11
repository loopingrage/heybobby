const express = require('express');
const { Client } = require('ssh2');
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 4321;
const PI_DIR = path.join(__dirname, 'pi');
const TTS_CACHE_DIR = path.join(__dirname, '.tts-cache');
const STUDIO_DATA_DIR = path.join(__dirname, 'studio-data');
const SESSIONS_PATH = path.join(STUDIO_DATA_DIR, 'sessions.json');
const CUSTOM_APPS_PATH = path.join(PI_DIR, 'hud', 'custom_apps.json');
const LOGS_DIR = path.join(__dirname, 'logs');
const SERVER_LOG_FILE = path.join(LOGS_DIR, 'mission-control.log');

// ===== SERVER LOGGER (DISK + LIVE SSE STREAM TO MISSION CONTROL PANEL) =====
const logClients = new Set();
const logHistory = [];
const MAX_LOG_HISTORY = 200;

function serverLog(level, msg) {
  const ts = new Date().toISOString();
  const timeShort = new Date().toLocaleTimeString([], { hour12: false });
  const entry = { ts, time: timeShort, level, msg: String(msg) };
  logHistory.push(entry);
  if (logHistory.length > MAX_LOG_HISTORY) logHistory.shift();

  const fileLine = `[${ts}] [${level.toUpperCase()}] ${entry.msg}\n`;
  try {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
    fs.appendFileSync(SERVER_LOG_FILE, fileLine);
  } catch (_) {}

  if (level === 'error') console.error(fileLine.trim());
  else console.log(fileLine.trim());

  const ssePayload = `data: ${JSON.stringify({ type: 'log', data: entry })}\n\n`;
  for (const res of logClients) {
    try {
      res.write(ssePayload);
    } catch (_) {
      logClients.delete(res);
    }
  }
}

process.on('uncaughtException', (err) => {
  serverLog('error', `Uncaught exception: ${err.stack || err.message}`);
});
process.on('unhandledRejection', (reason) => {
  serverLog('error', `Unhandled promise rejection: ${reason?.stack || reason}`);
});

app.use(express.json({ limit: '25mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/hud', express.static(path.join(PI_DIR, 'hud')));

// Live Server Logs SSE Stream for Mission Control Console Panel
app.get('/api/server-logs/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`data: ${JSON.stringify({ type: 'history', data: logHistory.slice(-60) })}\n\n`);
  logClients.add(res);

  const keepalive = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch (_) {}
  }, 15000);

  req.on('close', () => {
    clearInterval(keepalive);
    logClients.delete(res);
  });
});

// Return recent server logs as JSON (and disk file path)
app.get('/api/server-logs', (req, res) => {
  res.json({ ok: true, logFile: SERVER_LOG_FILE, entries: logHistory });
});

function resolveSSHConfig(ssh = {}) {
  const host = (ssh.host || '').trim();
  const username = (ssh.username || 'pi').trim();
  const port = Number(ssh.port) || 22;

  if (!host) throw new Error('Please enter your Raspberry Pi hostname or IP address.');

  const cfg = {
    host,
    port,
    username,
    readyTimeout: 12000,
  };

  if (ssh.authMode === 'key' && ssh.keyPath) {
    const expanded = ssh.keyPath.trim().replace(/^~(?=$|\/|\\)/, os.homedir());
    if (!fs.existsSync(expanded)) {
      throw new Error(`SSH key not found at ${expanded}`);
    }
    cfg.privateKey = fs.readFileSync(expanded);
    if (ssh.passphrase) cfg.passphrase = ssh.passphrase;
  } else {
    cfg.password = ssh.password || '';
  }
  return cfg;
}

function runSSHCommand(sshConfig, command, onChunk) {
  return new Promise((resolve, reject) => {
    let resolvedCfg;
    try {
      resolvedCfg = resolveSSHConfig(sshConfig);
    } catch (e) {
      return reject(e);
    }

    const conn = new Client();
    let stdout = '';
    let stderr = '';

    conn
      .on('ready', () => {
        conn.exec(command, (err, stream) => {
          if (err) {
            conn.end();
            return reject(err);
          }
          stream
            .on('close', (code) => {
              conn.end();
              resolve({ code, stdout, stderr });
            })
            .on('data', (data) => {
              const text = data.toString();
              stdout += text;
              if (onChunk) onChunk('stdout', text);
            })
            .stderr.on('data', (data) => {
              const text = data.toString();
              stderr += text;
              if (onChunk) onChunk('stderr', text);
            });
        });
      })
      .on('error', (err) => reject(err))
      .connect(resolvedCfg);
  });
}

function uploadFilesSFTP(sshConfig, files) {
  return new Promise((resolve, reject) => {
    let resolvedCfg;
    try {
      resolvedCfg = resolveSSHConfig(sshConfig);
    } catch (e) {
      return reject(e);
    }

    const conn = new Client();
    conn
      .on('ready', () => {
        conn.sftp((err, sftp) => {
          if (err) {
            conn.end();
            return reject(err);
          }
          const entries = Object.entries(files);
          let idx = 0;

          function next() {
            if (idx >= entries.length) {
              conn.end();
              return resolve();
            }
            const [remotePath, content] = entries[idx++];
            const stream = sftp.createWriteStream(remotePath);
            stream.on('close', next);
            stream.on('error', (e) => {
              conn.end();
              reject(e);
            });
            stream.end(content);
          }
          next();
        });
      })
      .on('error', reject)
      .connect(resolvedCfg);
  });
}

function buildEnvFile(keys = {}) {
  const persona =
    keys.persona ||
    'You are Bobby, a sharp, funny, curious AI robot sidekick built by Myles and his Papa. Keep answers punchy (2 to 3 sentences) so they sound awesome spoken out loud!';
  const mylesProfile = (keys.mylesProfile || '').trim();
  const lines = [
    `GEMINI_API_KEY=${(keys.geminiKey || '').trim()}`,
    `GEMINI_MODEL=${(keys.geminiModel || 'gemini-3.5-flash-lite').trim()}`,
    `WIT_AI_TOKEN=${(keys.witToken || '').trim()}`,
    `ELEVENLABS_API_KEY=${(keys.elevenKey || '').trim()}`,
    `ELEVENLABS_VOICE_ID=${(keys.elevenVoiceId || 'JBFqnCBsd6RMkjVDRZzb').trim()}`,
    `WAKE_WORD_MODEL=${(keys.wakeModel || 'hey_jarvis').trim()}`,
    `WAKE_THRESHOLD=${keys.wakeThreshold || '0.5'}`,
    `BOBBY_PERSONA=${JSON.stringify(persona)}`,
    `BOBBY_MYLES_PROFILE=${JSON.stringify(mylesProfile)}`,
    `MIC_DEVICE=${(keys.micDevice || 'default').trim()}`,
    `SPEAKER_DEVICE=${(keys.speakerDevice || 'default').trim()}`,
  ];
  return lines.join('\n') + '\n';
}

function shellEscape(str) {
  return `'${String(str || '').replace(/'/g, `'\\''`)}'`;
}

function loadPiSourceFiles() {
  return {
    'bobby_engine.py': fs.readFileSync(path.join(PI_DIR, 'bobby_engine.py'), 'utf8'),
    'bobby_server.py': fs.readFileSync(path.join(PI_DIR, 'bobby_server.py'), 'utf8'),
    'test_helpers.py': fs.readFileSync(path.join(PI_DIR, 'test_helpers.py'), 'utf8'),
    'hud/index.html': fs.readFileSync(path.join(PI_DIR, 'hud', 'index.html'), 'utf8'),
    'hud/hud.css': fs.readFileSync(path.join(PI_DIR, 'hud', 'hud.css'), 'utf8'),
    'hud/hud.js': fs.readFileSync(path.join(PI_DIR, 'hud', 'hud.js'), 'utf8'),
    'hud/custom_apps.json': fs.existsSync(CUSTOM_APPS_PATH)
      ? fs.readFileSync(CUSTOM_APPS_PATH, 'utf8')
      : '[]\n',
  };
}

// Return Pi Python source for the "Peek Under the Hood" viewer
app.get('/api/pi-source', (req, res) => {
  try {
    res.json({ ok: true, files: loadPiSourceFiles() });
  } catch (err) {
    serverLog('error', `[/api/pi-source] ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Test SSH & gather live Pi telemetry + audio devices
app.post('/api/test-ssh', async (req, res) => {
  const host = req.body?.ssh?.host || '(unset)';
  serverLog('info', `[SSH] Testing connection to ${req.body?.ssh?.username || 'pi'}@${host}...`);
  try {
    const cmd = [
      'echo "HOST=$(hostname)"',
      'echo "ARCH=$(uname -m)"',
      'echo "OS=$(grep PRETTY_NAME /etc/os-release 2>/dev/null | cut -d= -f2 | tr -d \\")"',
      'echo "TEMP=$(vcgencmd measure_temp 2>/dev/null || cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo unknown)"',
      'echo "VENV=$(test -x ~/bobby/venv/bin/python && echo yes || echo no)"',
      'echo "CUSTOM_WAKE=$(test -f ~/bobby/models/hey_bobby.onnx && echo yes || echo no)"',
      'echo "RUNNING=$(pgrep -f bobby_server.py >/dev/null 2>&1 && echo yes || echo no)"',
      'echo "---MICS---"',
      'arecord -l 2>&1 || true',
      'echo "---SPEAKERS---"',
      'aplay -l 2>&1 || true',
    ].join(' && ');

    const result = await runSSHCommand(req.body.ssh, cmd);
    const out = result.stdout || '';

    const grab = (key) => {
      const m = out.match(new RegExp(`^${key}=(.*)$`, 'm'));
      return m ? m[1].trim() : '';
    };

    const micsMatch = out.match(/---MICS---\n([\s\S]*?)---SPEAKERS---/);
    const speakersMatch = out.match(/---SPEAKERS---\n([\s\S]*)$/);
    const micsText = micsMatch ? micsMatch[1].trim() : '';
    const speakersText = speakersMatch ? speakersMatch[1].trim() : '';

    let tempStr = grab('TEMP');
    if (/^\d{4,6}$/.test(tempStr)) {
      tempStr = `${(Number(tempStr) / 1000).toFixed(1)}°C`;
    } else {
      tempStr = tempStr.replace(/^temp=/, '').replace("'C", '°C');
    }

    serverLog('info', `[SSH] Connected to ${grab('HOST') || host} (${grab('ARCH') || '?'}, ${tempStr || 'N/A'})`);
    res.json({
      ok: true,
      telemetry: {
        host: grab('HOST'),
        arch: grab('ARCH'),
        os: grab('OS'),
        temp: tempStr,
        hasVenv: grab('VENV') === 'yes',
        hasCustomWake: grab('CUSTOM_WAKE') === 'yes',
        bobbyRunning: grab('RUNNING') === 'yes',
        hasUsbMic: /card \d+/i.test(micsText),
        hasSpeaker: /card \d+/i.test(speakersText),
        micsText,
        speakersText,
      },
      output: out || result.stderr,
    });
  } catch (err) {
    serverLog('error', `[SSH] Connection to ${host} failed: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Stream deployment & diagnostic steps over Server-Sent Events (SSE)
app.post('/api/stream-step', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (type, data) => {
    res.write(`data: ${JSON.stringify({ type, data })}\n\n`);
  };

  const { ssh, keys, step, prompt } = req.body || {};

  try {
    serverLog('info', `[Deploy] Starting step [${step}] on ${ssh?.host || 'Pi'}`);
    send('status', `Connecting to ${ssh?.host || 'Pi'} for step [${step}]...`);
    await runSSHCommand(ssh, 'mkdir -p ~/bobby/models ~/bobby/hud ~/bobby/data');

    const streamRun = (cmd) =>
      runSSHCommand(ssh, cmd, (kind, chunk) => {
        send(kind, chunk);
      });

    if (step === 'prep-display') {
      send('status', 'Disabling Raspberry Pi screen blanking so BOBBY-DEX stays awake...');
      const cmd =
        'sudo raspi-config nonint do_blanking 1 && echo "Screen blanking disabled via raspi-config!" && echo "--- AUDIO OUTPUTS ---" && aplay -l || true';
      const out = await streamRun(cmd);
      send('done', {
        ok: out.code === 0,
        message: out.code === 0 ? 'Screen blanking disabled! Your 7" display will stay awake.' : `Exited with code ${out.code}`,
      });
      return res.end();
    }

    if (step === 'hardware') {
      send('status', 'Installing system audio, math, and display packages (this takes 1-2 mins)...');
      const cmd =
        'sudo apt-get update && sudo apt-get install -y python3-venv portaudio19-dev libasound2-dev && (sudo apt-get install -y libopenblas-dev || sudo apt-get install -y libatlas-base-dev || true) && (which chromium || which chromium-browser || sudo apt-get install -y chromium || sudo apt-get install -y chromium-browser || true) && echo "--- AUDIO CAPTURE ---" && arecord -l || true';
      const out = await streamRun(cmd);
      send('done', { ok: out.code === 0, message: out.code === 0 ? 'System audio & Chromium kiosk packages ready!' : `Exited with code ${out.code}` });
      return res.end();
    }

    if (step === 'venv') {
      send('status', 'Creating ~/bobby/venv and installing Python AI libraries (this takes 2-4 mins on Pi 4)...');
      const cmd = [
        'python3 -m venv ~/bobby/venv',
        '~/bobby/venv/bin/pip install --upgrade pip',
        '~/bobby/venv/bin/pip install google-genai openwakeword sounddevice numpy requests python-dotenv onnxruntime',
        '~/bobby/venv/bin/python -c "import openwakeword.utils; openwakeword.utils.download_models(); print(\'OpenWakeWord models ready!\')"',
      ].join(' && ');
      const out = await streamRun(cmd);
      send('done', { ok: out.code === 0, message: out.code === 0 ? 'Python AI environment & wake-word models ready!' : `Exited with code ${out.code}` });
      return res.end();
    }

    if (step === 'code' || step === 'persona' || step === 'sync-apps') {
      send('status', 'Uploading .env, Python engine, BOBBY-DEX HUD, and custom mini-apps via SFTP...');
      const homeRes = await runSSHCommand(ssh, 'echo -n $HOME');
      const home = homeRes.stdout.trim();
      const sources = loadPiSourceFiles();
      const envContent = buildEnvFile(keys);

      const fileMap =
        step === 'sync-apps'
          ? {
              [`${home}/bobby/hud/index.html`]: sources['hud/index.html'],
              [`${home}/bobby/hud/hud.css`]: sources['hud/hud.css'],
              [`${home}/bobby/hud/hud.js`]: sources['hud/hud.js'],
              [`${home}/bobby/hud/custom_apps.json`]: sources['hud/custom_apps.json'],
            }
          : {
              [`${home}/bobby/.env`]: envContent,
              [`${home}/bobby/bobby_engine.py`]: sources['bobby_engine.py'],
              [`${home}/bobby/bobby_server.py`]: sources['bobby_server.py'],
              [`${home}/bobby/test_helpers.py`]: sources['test_helpers.py'],
              [`${home}/bobby/hud/index.html`]: sources['hud/index.html'],
              [`${home}/bobby/hud/hud.css`]: sources['hud/hud.css'],
              [`${home}/bobby/hud/hud.js`]: sources['hud/hud.js'],
              [`${home}/bobby/hud/custom_apps.json`]: sources['hud/custom_apps.json'],
            };

      await uploadFilesSFTP(ssh, fileMap);
      send('stdout', `Synced ${Object.keys(fileMap).length} files to ${home}/bobby/\n`);
      send('done', {
        ok: true,
        message:
          step === 'sync-apps'
            ? 'Custom Mini-Apps pushed to your Raspberry Pi! Swipe to ★ My Apps on the 7" screen.'
            : 'Code, profile, config & BOBBY-DEX OS synced to Raspberry Pi!',
      });
      return res.end();
    }

    if (step === 'launch') {
      send('status', 'Launching BOBBY-DEX OS Server + Fullscreen Kiosk on the 7-inch touchscreen...');
      const cmd = [
        'pkill -f bobby_server.py || true',
        'pkill -f bobby_ui.py || true',
        'pkill -f "http://localhost:8080" || true',
        'sleep 0.6',
        'nohup ~/bobby/venv/bin/python -u ~/bobby/bobby_server.py > ~/bobby/bobby.log 2>&1 < /dev/null &',
        'sleep 2',
        'UID_NUM=$(id -u)',
        'export XDG_RUNTIME_DIR="/run/user/$UID_NUM"',
        'export DISPLAY="${DISPLAY:-:0}"',
        'if [ -S "$XDG_RUNTIME_DIR/wayland-0" ]; then export WAYLAND_DISPLAY="wayland-0"; fi',
        'CHROME=$(which chromium-browser || which chromium || true)',
        'if [ -n "$CHROME" ]; then nohup "$CHROME" --kiosk --app=http://localhost:8080 --noerrdialogs --disable-infobars --disable-session-crashed-bubble --autoplay-policy=no-user-gesture-required > ~/bobby/kiosk.log 2>&1 < /dev/null & echo "KIOSK: Launched $CHROME"; else echo "KIOSK: Chromium not found—open http://localhost:8080 on Pi"; fi',
        'sleep 1.5',
        'if pgrep -f bobby_server.py >/dev/null; then echo "STATUS: BOBBY_RUNNING"; else echo "STATUS: BOBBY_EXITED"; fi',
        'cat ~/bobby/bobby.log',
      ].join('; ');
      const out = await streamRun(cmd);
      const running = out.stdout.includes('STATUS: BOBBY_RUNNING');
      send('done', {
        ok: running,
        message: running
          ? 'BOBBY-DEX OS is LIVE on the 7-inch touchscreen (and at http://<pi-ip>:8080)!'
          : 'Bobby exited during startup—check the log lines above.',
      });
      return res.end();
    }

    if (step === 'autostart') {
      send('status', 'Installing BOBBY-DEX auto-start script & desktop autostart entry on Pi...');
      const homeRes = await runSSHCommand(ssh, 'echo -n $HOME');
      const home = homeRes.stdout.trim();
      await runSSHCommand(ssh, 'mkdir -p ~/.config/autostart ~/bobby');

      const startScript = [
        '#!/usr/bin/env bash',
        '# Auto-launch Project BOBBY + BOBBY-DEX OS fullscreen kiosk on boot',
        'sleep 4',
        'pkill -f bobby_server.py || true',
        'pkill -f "http://localhost:8080" || true',
        'nohup "$HOME/bobby/venv/bin/python" -u "$HOME/bobby/bobby_server.py" > "$HOME/bobby/bobby.log" 2>&1 < /dev/null &',
        'sleep 3',
        'CHROME=$(which chromium-browser || which chromium || true)',
        'if [ -n "$CHROME" ]; then',
        '  exec "$CHROME" --kiosk --app=http://localhost:8080 --noerrdialogs --disable-infobars --disable-session-crashed-bubble --autoplay-policy=no-user-gesture-required > "$HOME/bobby/kiosk.log" 2>&1',
        'fi',
        '',
      ].join('\n');

      const desktopEntry = [
        '[Desktop Entry]',
        'Type=Application',
        'Name=BOBBY-DEX OS',
        'Comment=Auto-launch Project BOBBY AI Assistant Kiosk on boot',
        `Exec=${home}/bobby/start_bobby.sh`,
        'Terminal=false',
        'X-GNOME-Autostart-enabled=true',
        '',
      ].join('\n');

      await uploadFilesSFTP(ssh, {
        [`${home}/bobby/start_bobby.sh`]: startScript,
        [`${home}/.config/autostart/bobby-dex.desktop`]: desktopEntry,
      });
      await streamRun('chmod +x ~/bobby/start_bobby.sh && ls -l ~/bobby/start_bobby.sh ~/.config/autostart/bobby-dex.desktop');
      send('done', {
        ok: true,
        message: 'Auto-Start enabled! Next time Myles plugs Bobby into the wall, BOBBY-DEX will boot straight into fullscreen!',
      });
      return res.end();
    }

    if (step === 'stop') {
      send('status', 'Stopping BOBBY-DEX OS & Kiosk on Raspberry Pi...');
      await streamRun('pkill -f bobby_server.py || true; pkill -f "http://localhost:8080" || true; echo "Stopped BOBBY-DEX OS."');
      send('done', { ok: true, message: 'Bobby stopped.' });
      return res.end();
    }

    if (step === 'logs') {
      send('status', 'Reading ~/bobby/bobby.log...');
      await streamRun('tail -n 60 ~/bobby/bobby.log 2>&1 || echo "No log file yet."');
      send('done', { ok: true, message: 'Loaded latest Pi logs.' });
      return res.end();
    }

    const testMap = {
      'test-speaker': '--test-speaker',
      'test-mic': '--test-mic',
      'test-wit': '--test-wit',
      'test-gemini': `--test-gemini ${shellEscape(prompt || 'Introduce yourself as Bobby in 2 fun sentences!')}`,
      'test-tts': `--test-tts ${shellEscape(prompt || 'Systems online! Hey, I am Bobby, and my speakers are working!')}`,
    };

    if (testMap[step]) {
      send('status', `Running ${step} on Raspberry Pi...`);
      const cmd = `~/bobby/venv/bin/python -u ~/bobby/test_helpers.py ${testMap[step]}`;
      const out = await streamRun(cmd);
      send('done', { ok: out.code === 0, message: out.code === 0 ? `Passed ${step}!` : `${step} failed (exit ${out.code}).` });
      return res.end();
    }

    send('done', { ok: false, message: `Unknown step: ${step}` });
    serverLog('warn', `[Deploy] Unknown step requested: ${step}`);
    res.end();
  } catch (err) {
    serverLog('error', `[Deploy] Step [${step}] failed: ${err.message}`);
    send('stderr', `Error: ${err.message}\n`);
    send('done', { ok: false, message: err.message });
    res.end();
  }
});

// Upload custom hey_bobby.onnx model directly via SFTP
app.post('/api/upload-wakeword', async (req, res) => {
  try {
    const { ssh, filename, dataBase64 } = req.body || {};
    if (!dataBase64) return res.status(400).json({ ok: false, error: 'No file data received.' });

    const buffer = Buffer.from(dataBase64, 'base64');
    await runSSHCommand(ssh, 'mkdir -p ~/bobby/models');
    const homeRes = await runSSHCommand(ssh, 'echo -n $HOME');
    const home = homeRes.stdout.trim();
    const targetPath = `${home}/bobby/models/hey_bobby.onnx`;

    await uploadFilesSFTP(ssh, { [targetPath]: buffer });
    serverLog('info', `[WakeWord] Uploaded ${filename || 'hey_bobby.onnx'} (${(buffer.length / 1024).toFixed(1)} KB) to ${targetPath}`);
    res.json({
      ok: true,
      message: `Uploaded ${filename || 'hey_bobby.onnx'} (${(buffer.length / 1024).toFixed(1)} KB) to ${targetPath}!`,
    });
  } catch (err) {
    serverLog('error', `[WakeWord] Upload failed: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Fetch user's ElevenLabs voices (including custom silly voices!)
app.post('/api/elevenlabs/voices', async (req, res) => {
  try {
    const apiKey = (req.body?.elevenKey || '').trim();
    if (!apiKey) return res.status(400).json({ ok: false, error: 'Enter your ElevenLabs API key first.' });

    const r = await fetch('https://api.elevenlabs.io/v1/voices', {
      headers: { 'xi-api-key': apiKey },
    });
    if (!r.ok) {
      const txt = await r.text();
      const msg = `ElevenLabs error (${r.status}): ${txt.slice(0, 180)}`;
      serverLog('error', `[ElevenLabs] Voices fetch failed: ${msg}`);
      return res.status(r.status).json({ ok: false, error: msg });
    }
    const json = await r.json();
    const voices = (json.voices || []).map((v) => ({
      id: v.voice_id,
      name: v.name,
      category: v.category || 'premade',
      accent: v.labels?.accent || '',
      description: v.labels?.description || v.description || '',
      previewUrl: v.preview_url || '',
    }));
    serverLog('info', `[ElevenLabs] Loaded ${voices.length} voices`);
    res.json({ ok: true, voices });
  } catch (err) {
    serverLog('error', `[ElevenLabs] Voices exception: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Narrate slide intros & info cards with ElevenLabs word-level timestamps (with local disk cache)
function alignmentToWords(alignment) {
  if (!alignment || !Array.isArray(alignment.characters)) return [];
  const chars = alignment.characters;
  const starts = alignment.character_start_times_seconds || [];
  const ends = alignment.character_end_times_seconds || [];
  const words = [];
  let cur = '';
  let wStart = null;
  let wEnd = null;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const s = starts[i] ?? 0;
    const e = ends[i] ?? s;
    if (/\s/.test(ch)) {
      if (cur.length > 0) {
        words.push({ word: cur, start: wStart, end: wEnd });
        cur = '';
        wStart = null;
      }
    } else {
      if (cur.length === 0) wStart = s;
      cur += ch;
      wEnd = e;
    }
  }
  if (cur.length > 0) {
    words.push({ word: cur, start: wStart, end: wEnd });
  }
  return words;
}

app.post('/api/elevenlabs/narrate', async (req, res) => {
  try {
    const apiKey = (req.body?.elevenKey || '').trim();
    const voiceId = (req.body?.elevenVoiceId || 'JBFqnCBsd6RMkjVDRZzb').trim();
    const text = String(req.body?.text || '').trim();
    if (!text) return res.status(400).json({ ok: false, error: 'Missing narration text.' });
    if (!apiKey) return res.status(400).json({ ok: false, error: 'Add your ElevenLabs API key in the Keys Vault to enable narration.' });

    fs.mkdirSync(TTS_CACHE_DIR, { recursive: true });
    const hash = crypto.createHash('sha256').update(`${voiceId}::${text}`).digest('hex').slice(0, 24);
    const cacheFile = path.join(TTS_CACHE_DIR, `${hash}.json`);

    if (fs.existsSync(cacheFile)) {
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      return res.json({ ok: true, audioBase64: cached.audioBase64, words: cached.words, cached: true });
    }

    const r = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text,
          model_id: 'eleven_flash_v2_5',
        }),
      }
    );

    if (!r.ok) {
      const errTxt = await r.text();
      const msg = `ElevenLabs narration error (${r.status}): ${errTxt.slice(0, 180)}`;
      serverLog('error', `[ElevenLabs] ${msg}`);
      return res.status(r.status).json({ ok: false, error: msg });
    }

    const data = await r.json();
    const words = alignmentToWords(data.alignment || data.normalized_alignment);
    const payload = { audioBase64: data.audio_base64, words };
    fs.writeFileSync(cacheFile, JSON.stringify(payload));
    serverLog('info', `[ElevenLabs] Generated & cached narration (${words.length} words, voice=${voiceId.slice(0, 8)}…)`);
    res.json({ ok: true, ...payload, cached: false });
  } catch (err) {
    serverLog('error', `[ElevenLabs] Narrate exception: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Audition a voice right in the laptop browser via ElevenLabs
app.post('/api/elevenlabs/preview', async (req, res) => {
  try {
    const apiKey = (req.body?.elevenKey || '').trim();
    const voiceId = (req.body?.elevenVoiceId || '').trim();
    const text = (req.body?.text || "Systems online! I'm Bobby, ready for whatever wild idea we're building today.").trim();
    if (!apiKey || !voiceId) {
      return res.status(400).json({ ok: false, error: 'Provide both ElevenLabs API Key and Voice ID.' });
    }

    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text,
        model_id: 'eleven_flash_v2_5',
      }),
    });

    if (!r.ok) {
      const txt = await r.text();
      const msg = `ElevenLabs TTS failed (${r.status}): ${txt.slice(0, 180)}`;
      serverLog('error', `[ElevenLabs] Preview error: ${msg}`);
      return res.status(r.status).json({ ok: false, error: msg });
    }

    const audioBuf = Buffer.from(await r.arrayBuffer());
    serverLog('info', `[ElevenLabs] Preview audio generated (${(audioBuf.length / 1024).toFixed(1)} KB)`);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.send(audioBuf);
  } catch (err) {
    serverLog('error', `[ElevenLabs] Preview exception: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Quick laptop-side Gemini test for the Personality Lab
app.post('/api/gemini/test', async (req, res) => {
  try {
    const apiKey = (req.body?.geminiKey || '').trim();
    const model = (req.body?.geminiModel || 'gemini-3.5-flash-lite').trim();
    const persona = (req.body?.persona || 'You are Bobby, a fun robot sidekick.').trim();
    const mylesProfile = (req.body?.mylesProfile || '').trim();
    const prompt = (req.body?.prompt || 'Tell me one awesome science fact!').trim();
    if (!apiKey) {
      serverLog('warn', '[Gemini Test] Missing Gemini API key');
      return res.status(400).json({ ok: false, error: 'Enter your Gemini API Key in Slide 8 first.' });
    }

    serverLog('info', `[Gemini Test] Sending prompt to ${model}: "${prompt.slice(0, 70)}"`);
    const fullSystem = mylesProfile
      ? `${persona}\n\n--- ABOUT MYLES (PERSONAL PROFILE & PREFERENCES) ---\n${mylesProfile}`
      : persona;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: fullSystem }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.85 },
      }),
    });

    const data = await r.json();
    if (!r.ok) {
      const msg = data?.error?.message || `Gemini error ${r.status}`;
      serverLog('error', `[Gemini Test] API error (${r.status}): ${msg}`);
      return res.status(r.status).json({ ok: false, error: msg });
    }
    const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
    serverLog('info', `[Gemini Test] Reply received (${reply.length} chars)`);
    res.json({ ok: true, reply: reply.trim() });
  } catch (err) {
    serverLog('error', `[Gemini Test] Exception: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ===== MINI APP STUDIO: PERSISTENT LOCAL SESSIONS & STREAMING GEMINI BUILDER =====
function readJsonSafe(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {}
  return fallback;
}

function writeJsonSafe(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

function readSessions() {
  const list = readJsonSafe(SESSIONS_PATH, []);
  return Array.isArray(list) ? list : [];
}

function readCustomApps() {
  const list = readJsonSafe(CUSTOM_APPS_PATH, []);
  return Array.isArray(list) ? list : [];
}

const VALID_TARGETS = new Set(['home-clock', 'home-glance', 'quests', 'alarms', 'custom']);
const TARGET_PAGE_MAP = {
  'home-clock': 0,
  'home-glance': 0,
  quests: 1,
  alarms: 2,
  custom: 3,
};

function normalizeToolsList(rawList) {
  const arr = Array.isArray(rawList) ? rawList : [];
  return arr
    .filter((c) => c && typeof c.name === 'string' && c.name.trim())
    .slice(0, 12)
    .map((c) => ({
      name: String(c.name).trim().slice(0, 48),
      kind: String(c.kind || 'action').toLowerCase() === 'query' ? 'query' : 'action',
      description: String(c.description || '').trim().slice(0, 180),
      params: c.params && typeof c.params === 'object' && !Array.isArray(c.params) ? c.params : {},
      enabled: c.enabled !== false,
    }));
}

function normalizeBobbyCard(parsed) {
  if (!parsed || typeof parsed.html !== 'string' || !parsed.title) return null;
  const rawTarget = String(parsed.target || 'custom').trim().toLowerCase();
  const target = VALID_TARGETS.has(rawTarget) ? rawTarget : 'custom';
  const tools = normalizeToolsList(parsed.tools || parsed.voiceCommands);
  return {
    id: parsed.id ? String(parsed.id).slice(0, 40) : null,
    target,
    title: String(parsed.title).slice(0, 60),
    icon: String(parsed.icon || '⚡').slice(0, 8),
    accent: /^#[0-9a-fA-F]{3,8}$/.test(String(parsed.accent || '')) ? parsed.accent : '#38bdf8',
    tools,
    html: String(parsed.html),
    css: String(parsed.css || ''),
    js: String(parsed.js || ''),
  };
}

function extractBobbyCards(markdownText) {
  const matches = Array.from(markdownText.matchAll(/```(?:bobby-card|json)\s*([\s\S]*?)```/gi));
  const found = [];
  for (const m of matches) {
    const raw = m[1].trim();
    try {
      const parsed = JSON.parse(raw);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        const card = normalizeBobbyCard(item);
        if (card) found.push(card);
      }
    } catch (err) {
      serverLog('warn', `Studio card JSON parse failed: ${err.message} (block length ${raw.length})`);
    }
  }
  return found;
}

app.get('/api/studio/sessions', (req, res) => {
  const sessions = readSessions().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const apps = readCustomApps();
  res.json({ ok: true, sessions, apps });
});

app.post('/api/studio/sessions', (req, res) => {
  const sessions = readSessions();
  const now = Date.now();
  const session = {
    id: `sess-${crypto.randomBytes(4).toString('hex')}`,
    title: (req.body?.title || 'New Mini-App Session').trim(),
    appId: null,
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
  sessions.unshift(session);
  writeJsonSafe(SESSIONS_PATH, sessions);
  res.json({ ok: true, session, sessions });
});

app.delete('/api/studio/sessions/:id', (req, res) => {
  const { id } = req.params;
  const deleteApp = req.query.deleteApp === '1';
  let sessions = readSessions();
  const target = sessions.find((s) => s.id === id);
  sessions = sessions.filter((s) => s.id !== id);
  writeJsonSafe(SESSIONS_PATH, sessions);

  let apps = readCustomApps();
  if (deleteApp && target?.appId) {
    apps = apps.filter((a) => a.id !== target.appId);
    writeJsonSafe(CUSTOM_APPS_PATH, apps);
  }
  res.json({ ok: true, sessions, apps });
});

app.delete('/api/studio/apps/:appId', (req, res) => {
  const { appId } = req.params;
  const apps = readCustomApps().filter((a) => a.id !== appId);
  writeJsonSafe(CUSTOM_APPS_PATH, apps);
  res.json({ ok: true, apps });
});

// ===== MINI APP STUDIO: GIT STATUS & ONE-CLICK PUSH FOR CUSTOM APPS =====
function runGit(args) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd: __dirname, timeout: 30000 }, (err, stdout, stderr) => {
      if (err) {
        const detail = (stderr || stdout || err.message || '').trim();
        return reject(new Error(detail || `git ${args[0]} failed`));
      }
      resolve({ stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() });
    });
  });
}

async function getStudioGitStatus() {
  const relAppsPath = 'pi/hud/custom_apps.json';
  const statusRes = await runGit(['status', '--porcelain', '--', relAppsPath]);
  const hasAppChanges = statusRes.stdout.length > 0;

  let branch = 'main';
  try {
    const br = await runGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (br.stdout) branch = br.stdout;
  } catch (_) {}

  let aheadCount = 0;
  try {
    const rev = await runGit(['rev-list', '--count', '@{u}..HEAD']);
    aheadCount = Number(rev.stdout) || 0;
  } catch (_) {}

  return {
    hasAppChanges,
    aheadCount,
    canPush: hasAppChanges || aheadCount > 0,
    branch,
  };
}

app.get('/api/studio/git-status', async (req, res) => {
  try {
    const status = await getStudioGitStatus();
    res.json({ ok: true, ...status });
  } catch (err) {
    serverLog('warn', `[Git] Status check failed: ${err.message}`);
    res.json({ ok: false, canPush: false, hasAppChanges: false, aheadCount: 0, error: err.message });
  }
});

app.post('/api/studio/git-push', async (req, res) => {
  const relAppsPath = 'pi/hud/custom_apps.json';
  try {
    const status = await getStudioGitStatus();
    if (!status.canPush) {
      return res.json({ ok: true, pushed: false, message: 'Already up to date with GitHub!', status });
    }

    let committed = false;
    let commitMsg = '';
    if (status.hasAppChanges) {
      const apps = readCustomApps();
      const customMsg = String(req.body?.message || '').trim();
      const titles = apps.map((a) => a.title).filter(Boolean).slice(0, 4);
      commitMsg =
        customMsg ||
        (titles.length
          ? `Update BOBBY-DEX Studio apps: ${titles.join(', ')}`
          : 'Update BOBBY-DEX Studio custom apps');

      serverLog('info', `[Git] Staging & committing ${relAppsPath}: "${commitMsg}"`);
      await runGit(['add', '--', relAppsPath]);
      await runGit(['commit', '-m', commitMsg, '--', relAppsPath]);
      committed = true;
    }

    serverLog('info', `[Git] Pushing branch "${status.branch}" to origin...`);
    const pushRes = await runGit(['push']);
    const afterStatus = await getStudioGitStatus();
    serverLog('info', `[Git] Push succeeded (${committed ? `committed "${commitMsg}" & ` : ''}pushed to ${status.branch})`);
    res.json({
      ok: true,
      committed,
      pushed: true,
      commitMsg,
      output: pushRes.stderr || pushRes.stdout || 'Pushed to GitHub!',
      status: afterStatus,
    });
  } catch (err) {
    serverLog('error', `[Git] Push failed: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.put('/api/studio/apps/:appId/tools', (req, res) => {
  try {
    const { appId } = req.params;
    const apps = readCustomApps();
    const idx = apps.findIndex((a) => a.id === appId);
    if (idx < 0) return res.status(404).json({ ok: false, error: `App "${appId}" not found.` });

    const tools = normalizeToolsList(req.body?.tools);
    apps[idx].tools = tools;
    delete apps[idx].voiceCommands;
    apps[idx].updatedAt = Date.now();
    writeJsonSafe(CUSTOM_APPS_PATH, apps);
    serverLog('info', `[Studio MCP] Updated ${tools.length} tool binding(s) for "${apps[idx].title}" (${appId})`);
    res.json({ ok: true, app: apps[idx], apps });
  } catch (err) {
    serverLog('error', `[Studio MCP] Failed to save tools: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Real Wit.ai Speech-to-Text for Slide 15 True-to-Life Studio Simulator (same endpoint as Pi!)
function parseWitChunkedJson(rawText) {
  let best = '';
  const text = String(rawText || '');
  let idx = 0;
  while (idx < text.length) {
    while (idx < text.length && /\s/.test(text[idx])) idx++;
    if (idx >= text.length) break;
    if (text[idx] !== '{') {
      idx++;
      continue;
    }
    let depth = 0;
    let inStr = false;
    let esc = false;
    let end = idx;
    for (; end < text.length; end++) {
      const ch = text[end];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
      } else {
        if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            end++;
            break;
          }
        }
      }
    }
    const slice = text.slice(idx, end);
    try {
      const obj = JSON.parse(slice);
      if (obj && typeof obj.text === 'string' && obj.text.trim()) {
        best = obj.text.trim();
      }
    } catch (_) {}
    idx = end;
  }
  return best;
}

app.post('/api/studio/voice-stt', async (req, res) => {
  try {
    const token = String(req.body?.witToken || '').trim();
    const wavBase64 = String(req.body?.wavBase64 || '').trim();
    if (!token) return res.status(400).json({ ok: false, error: 'Missing Wit.ai Server Token on Slide 8.' });
    if (!wavBase64) return res.status(400).json({ ok: false, error: 'No audio captured.' });

    const wavBuf = Buffer.from(wavBase64, 'base64');
    serverLog('info', `[Studio Voice] Sending ${(wavBuf.length / 1024).toFixed(1)} KB WAV to Wit.ai STT...`);
    const r = await fetch('https://api.wit.ai/speech?v=20240304', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'audio/wav',
      },
      body: wavBuf,
      signal: AbortSignal.timeout(25000),
    });

    const raw = await r.text();
    if (!r.ok) {
      const msg = `Wit.ai error (${r.status}): ${raw.slice(0, 180)}`;
      serverLog('error', `[Studio Voice] ${msg}`);
      return res.status(r.status).json({ ok: false, error: msg });
    }
    const transcript = parseWitChunkedJson(raw);
    serverLog('info', `[Studio Voice] Wit.ai transcript: "${transcript || '(silence)'}"`);
    res.json({ ok: true, text: transcript });
  } catch (err) {
    serverLog('error', `[Studio Voice] STT exception: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Live Laptop Mini-MCP "Ask Bobby" Simulator (1-to-1 protocol match with Pi's bobby_engine.py!)
app.post('/api/studio/simulate-ask', async (req, res) => {
  try {
    const { prompt, geminiKey, geminiModel, persona, mylesProfile, builtInCards, appStates, history, toolExchange } = req.body || {};
    const apiKey = (geminiKey || '').trim();
    const model = (geminiModel || 'gemini-3.5-flash-lite').trim();
    if (!apiKey) return res.status(400).json({ ok: false, error: 'Add your Gemini API Key on Slide 8 first!' });
    if (!prompt) return res.status(400).json({ ok: false, error: 'Type or speak something to ask Bobby!' });

    const apps = readCustomApps();
    const statesMap = appStates && typeof appStates === 'object' ? appStates : {};
    const cards = builtInCards && typeof builtInCards === 'object' ? builtInCards : {};
    const nowSec = Date.now() / 1000;
    const hwList = (cards.homework || []).filter((h) => !h.done).map((h) => `[${h.id}] ${h.title} (${h.subject}, due ${h.due})`);
    const remList = (cards.reminders || []).filter((r) => !r.done).map((r) => `[${r.id}] ${r.text} (${r.time_hint})`);
    const almList = (cards.alarms || []).map((a) => `[${a.id}] ${a.time} - ${a.label} (${a.enabled ? 'ON' : 'OFF'})`);
    const tmrList = (cards.timers || []).map((t) => `[${t.id}] ${t.label} (${Math.max(0, Math.round((t.end_ts || 0) - nowSec))}s left)`);
    const memList = (cards.memories || []).map((m) => `[${m.id}] ${m.fact}`);

    const customMcpLines = apps
      .map((a) => {
        const list = normalizeToolsList(a.tools || a.voiceCommands).filter((t) => t.enabled);
        const st = statesMap[a.id] ? ` | Live State on Card: ${JSON.stringify(statesMap[a.id])}` : '';
        const tStr = list
          .map((t) => `[${t.kind.toUpperCase()}] ${t.name} (${t.description}${Object.keys(t.params).length ? ` params=${JSON.stringify(t.params)}` : ''})`)
          .join('; ');
        if (!tStr && !st) return null;
        return `- App "${a.title}" [appId="${a.id}", target="${a.target || 'custom'}"]${st}${tStr ? `: ${tStr}` : ''}`;
      })
      .filter(Boolean);

    const systemPrompt = [
      persona || 'You are Bobby, a sharp, funny, curious AI robot sidekick built by Myles and his Papa. Keep answers punchy (2 to 3 sentences) so they sound awesome spoken out loud!',
      mylesProfile ? `\n--- ABOUT MYLES ---\n${mylesProfile}` : '',
      '\n--- CURRENT BOBBY-DEX CARDS ---',
      `Homework Due: ${hwList.length ? hwList.join(', ') : 'None'}`,
      `Reminders: ${remList.length ? remList.join(', ') : 'None'}`,
      `Alarms: ${almList.length ? almList.join(', ') : 'None'}`,
      `Running Timers: ${tmrList.length ? tmrList.join(', ') : 'None'}`,
      `Long-Term Saved Memories: ${memList.length ? memList.join(' | ') : 'None'}`,
      '\n--- BUILT-IN MINI-MCP QUERY TOOLS ---',
      '- [appId="builtin-quests"] [QUERY] query_homework (Query full homework database; params={"range":"today|week|all","subject":"optional","include_done":"boolean"})',
      '- [appId="builtin-quests"] [QUERY] query_reminders (Query all reminders; params={"include_done":"boolean"})',
      '- [appId="builtin-alarms"] [QUERY] query_timers (Query running timers)',
      '- [appId="builtin-alarms"] [QUERY] query_alarms (Query alarms)',
      '- [appId="builtin-clock"] [QUERY] get_current_time (Get current time and date)',
      '- [appId="builtin-memory"] [QUERY] query_memories (Get all saved long-term memories & facts about Myles and family)',
      customMcpLines.length ? `\n--- INSTALLED CUSTOM APPS (LIVE STATE & MINI-MCP TOOLS) ---\n${customMcpLines.join('\n')}` : '',
      '\nRespond ONLY with valid JSON matching ONE of these shapes:',
      'SHAPE A (when you want to query an app for data or run a [QUERY] tool BEFORE giving your final answer):',
      '{ "tool_call": { "appId": "<appId>", "tool": "<tool_name>", "params": {} } }',
      'SHAPE B (your final answer to Myles):',
      '{ "spoken": "2 punchy spoken sentences", "summary_title": "Short 3-6 word headline", "category": "SCIENCE|MATH|TRIVIA|HOMEWORK|REMINDER|ALARM|POKEMON|CHAT", "bullets": ["Key point 1", "Key point 2"], "action": null }',
      'For Shape B `action`, you can trigger ONE of:',
      '- {"type":"add_homework","title":"...","subject":"Math/Science/etc","due":"Tomorrow/Fri/etc"}',
      '- {"type":"complete_homework","id":"optional","title":"matching title"}',
      '- {"type":"add_reminder","text":"...","time_hint":"Today/Tonight/etc"}',
      '- {"type":"complete_reminder","id":"optional","text":"matching text"}',
      '- {"type":"remember_fact","fact":"e.g. Myles\'s birthday is May 12","category":"personal|family|school|likes"} (ALWAYS use this when asked to remember a fact, birthday, name, or preference!)',
      '- {"type":"forget_fact","id":"optional","fact":"matching fact to forget"}',
      '- {"type":"add_alarm","time":"HH:MM (24h)","label":"..."}',
      '- {"type":"toggle_alarm","id":"optional","label":"optional","enabled":true|false}',
      '- {"type":"delete_alarm","id":"optional","label":"matching label"}',
      '- {"type":"start_timer","minutes":5,"label":"..."}',
      '- {"type":"stop_timer","id":"optional","label":"optional"}',
      '- {"type":"dismiss_ring"}',
      '- {"type":"open_page","page":0|1|2|3}',
      '- {"type":"app_command","appId":"<id>","command":"<tool_name>","params":{}}',
    ].join('\n');

    const contents = [];
    if (Array.isArray(history)) {
      history.slice(-8).forEach((m) => {
        if (m && m.text) {
          contents.push({ role: m.role === 'model' ? 'model' : 'user', parts: [{ text: String(m.text) }] });
        }
      });
    }
    contents.push({ role: 'user', parts: [{ text: String(prompt) }] });
    if (toolExchange && toolExchange.toolCall) {
      contents.push({ role: 'model', parts: [{ text: JSON.stringify({ tool_call: toolExchange.toolCall }) }] });
      contents.push({
        role: 'user',
        parts: [
          {
            text: `MINI-MCP TOOL RESULT from ${toolExchange.toolCall.appId}.${toolExchange.toolCall.tool}: ${JSON.stringify(toolExchange.result)}\nNow respond to Myles using SHAPE B with the exact answer!`,
          },
        ],
      });
    }

    serverLog('info', `[Studio Voice/MCP] ${toolExchange ? 'Hop 2 (final answer)' : `Hop 1: "${String(prompt).slice(0, 70)}"`}`);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(45000),
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { temperature: 0.75, response_mime_type: 'application/json' },
      }),
    });

    const data = await r.json();
    if (!r.ok) {
      const msg = data?.error?.message || `Gemini error ${r.status}`;
      serverLog('error', `[Studio Voice/MCP] ${msg}`);
      return res.status(r.status).json({ ok: false, error: msg });
    }
    const raw = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim() || '{}';
    let parsed = {};
    try {
      parsed = JSON.parse(raw);
    } catch (_) {
      parsed = { spoken: raw };
    }

    if (parsed.tool_call && parsed.tool_call.appId && (parsed.tool_call.tool || parsed.tool_call.command)) {
      return res.json({
        ok: true,
        mode: 'tool_call',
        toolCall: {
          appId: parsed.tool_call.appId,
          tool: parsed.tool_call.tool || parsed.tool_call.command,
          params: parsed.tool_call.params || {},
        },
      });
    }

    res.json({
      ok: true,
      mode: 'final',
      spoken: parsed.spoken || raw,
      summaryTitle: parsed.summary_title || 'Bobby Reply',
      category: String(parsed.category || 'CHAT').toUpperCase(),
      bullets: Array.isArray(parsed.bullets) ? parsed.bullets.slice(0, 3) : [],
      action: parsed.action || null,
    });
  } catch (err) {
    serverLog('error', `[Studio Voice/MCP] Exception: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/studio/chat', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (type, data) => {
    res.write(`data: ${JSON.stringify({ type, data })}\n\n`);
  };

  try {
    const { sessionId, prompt, geminiKey, geminiModel, mylesProfile } = req.body || {};
    const apiKey = (geminiKey || '').trim();
    const model = (geminiModel || 'gemini-3.5-flash-lite').trim();
    const userPrompt = String(prompt || '').trim();
    if (!apiKey) {
      const msg = 'Enter your Gemini API Key on Slide 8 (Cloud Keys Vault) first!';
      serverLog('warn', `[Studio] Blocked chat: ${msg}`);
      send('error', msg);
      return res.end();
    }
    if (!userPrompt) {
      send('error', 'Type a prompt describing the card or mini-app you want to build.');
      return res.end();
    }

    const sessions = readSessions();
    let session = sessions.find((s) => s.id === sessionId);
    if (!session) {
      const now = Date.now();
      session = {
        id: `sess-${crypto.randomBytes(4).toString('hex')}`,
        title: userPrompt.slice(0, 42),
        appId: null,
        createdAt: now,
        updatedAt: now,
        messages: [],
      };
      sessions.unshift(session);
    }

    if (session.messages.length === 0) {
      session.title = userPrompt.slice(0, 44);
    }

    const apps = readCustomApps();
    const existingApp = session.appId ? apps.find((a) => a.id === session.appId) : null;

    const installedSummary = apps.length
      ? `\nINSTALLED APPS/MODS RIGHT NOW:\n${apps.map((a) => `- id="${a.id}" target="${a.target || 'custom'}" title="${a.title}"`).join('\n')}`
      : '';

    const studioSystemPrompt = [
      'You are Gemini, Myles’s fun, encouraging AI coding partner inside the BOBBY-DEX Mini App Studio!',
      'Myles (an 11-12 year old inventor) is customizing his 7-inch (1024x600) Pokémon/Rotom-Dex themed Raspberry Pi assistant (BOBBY-DEX OS).',
      mylesProfile ? `\nAbout Myles:\n${mylesProfile}\n` : '',
      'BOBBY-DEX HAS 4 PAGES AND YOU CAN EITHER MODIFY EXISTING BUILT-IN APPS OR CREATE NEW STANDALONE CARDS:',
      '- target="home-clock"  -> Modifies/enhances the REAL existing Clock app on Page 1 (Home)! Mounts directly inside the existing Clock card right below the live time. NEVER recreate a duplicate clock when Myles asks to modify the existing clock—just add the compact toggle/controls/effects!',
      '- target="home-glance" -> Enhances the Home Glance card on Page 1.',
      '- target="quests"      -> Enhances the Homework & Quests card on Page 2.',
      '- target="alarms"      -> Enhances the Alarms & Timers card on Page 3.',
      '- target="custom"      -> Creates a brand-new standalone mini-app card on Page 4 (★ My Apps).',
      '',
      'RESPONSE FORMAT:',
      '1. Write a short, friendly 1-2 sentence explanation of what you built or upgraded (Myles sees this live in chat!).',
      '2. Then output ONE fenced code block labeled ```bobby-card containing STRICT VALID JSON:',
      '{',
      '  "target": "home-clock" | "home-glance" | "quests" | "alarms" | "custom",',
      '  "title": "Short Polished Title",',
      '  "icon": "Single emoji like 💨 or 🏀",',
      '  "accent": "#38bdf8",',
      '  "tools": [',
      '    { "name": "get_stats", "kind": "query", "description": "Return full app data/history not shown on screen", "params": { "range": "today|week|all" }, "enabled": true },',
      '    { "name": "toggle_feature", "kind": "action", "description": "Turn this feature on or off", "params": { "enabled": "boolean" }, "enabled": true }',
      '  ],',
      '  "html": "...clean HTML markup...",',
      '  "css": "/* Optional scoped CSS */",',
      '  "js": "/* Vanilla JS using the ALREADY-PROVIDED root and api objects */"',
      '}',
      '',
      'BOBBY-DEX MINI-MCP PROTOCOL (SO BOBBY KNOWS WHAT IS ON THE CARD AND CAN ASK OR CONTROL IT BY VOICE!):',
      '- ALWAYS call `api.reportState({ ... })` on startup AND whenever your app state changes so Bobby always knows what is currently displayed on the card!',
      '- ALWAYS declare `tools` (both `"kind": "query"` tools that return hidden/historical data as JSON AND `"kind": "action"` tools that trigger UI actions) AND register `api.onToolCall((tool, params) => { ... return { ... }; })` in your JS!',
      '- Example: a clock mod calls `api.reportState({ enabled, tootsPlayed })` and handles `get_status` (returns `{ enabled, tootsPlayed, lastToot }`), `set_toots`, and `test_toot` inside `api.onToolCall(...)`.',
      '',
      'BOBBY-DEX POLISHED DESIGN SYSTEM (MUST FOLLOW SO APPS LOOK NATIVE & SLEEK):',
      '- NEVER put a solid black or #060913 box background around your container! Leave the wrapper transparent so BOBBY-DEX glassmorphism shines through.',
      '- NEVER use raw HTML <input type="checkbox">! Use our sleek pill switch: <button class="dex-switch" id="mySwitch" type="button" role="switch" aria-checked="false"></button> and toggle .classList.toggle("on", val) + setAttribute("aria-checked", String(val)).',
      '- Use our native pre-styled classes: .dex-row (flex space-between row), .dex-label (Fredoka bold label), .dex-sub (subtle helper text), .dex-btn (glass pill button), .dex-btn-accent (glowing gradient accent pill button).',
      '- Use var(--font-display) for headings/buttons and var(--font-mono) with font-variant-numeric: tabular-nums for numbers/counters.',
      '- For built-in card mods (like target="home-clock"), keep the UI super sleek and compact (1 clean .dex-row with the label, .dex-switch toggle, and a compact .dex-btn-accent Test button!).',
      '',
      'CRITICAL JAVASCRIPT RULES (ZERO BUGS!):',
      '- `root` and `api` are ALREADY provided in scope! NEVER write `const root = ...` or `let root = ...` or `const api = ...`. Always query elements with `root.querySelector(...)`.',
      '- `api.save(key, value)` and `api.load(key, fallback)` automatically JSON-serialize/parse values (so `Boolean(api.load("enabled", false))` works directly—NEVER check `=== "true"`).',
      '- On target="home-clock" mods, use `api.onClockTick(({ hours, minutes, seconds, minuteChanged, hourChanged }) => { ... })` to react cleanly whenever the real BOBBY-DEX clock minute or hour changes!',
      '- For sound effects (100% offline Web Audio API, zero external URLs): unlock/resume AudioContext inside click handlers (`if (ctx.state === "suspended") ctx.resume()`), and synthesize rich, audible sound (e.g. for comical fart sounds, layer a pitch-dropping sawtooth oscillator 120Hz->45Hz modulated by a 26Hz LFO + lowpass-filtered noise burst with gain 0.45 so it sounds hilarious and loud!).',
      '- Always include a fun "Test" button for time-based features so Myles can test it instantly without waiting!',
      '- Ensure the JSON inside ```bobby-card is strictly valid JSON (escape quotes properly, use \\n for newlines).',
      installedSummary,
      existingApp
        ? `\nCURRENT APP/MOD IN THIS SESSION (preserve its id="${existingApp.id}" & target="${existingApp.target || 'custom'}" when updating):\n${JSON.stringify(existingApp, null, 2)}`
        : '',
    ].join('\n');

    const startedAt = Date.now();
    serverLog('info', `[Studio] Prompt (${model}) session=${session.id}: "${userPrompt.slice(0, 90)}"`);

    session.messages.push({ role: 'user', text: userPrompt, timestamp: Date.now() });

    const contents = session.messages
      .filter((m) => m.text && m.text.trim())
      .slice(-14)
      .map((m) => ({
        role: m.role === 'model' ? 'model' : 'user',
        parts: [{ text: m.text }],
      }));

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(90000),
      body: JSON.stringify({
        system_instruction: { parts: [{ text: studioSystemPrompt }] },
        contents,
        generationConfig: { temperature: 0.7 },
      }),
    });

    if (!r.ok || !r.body) {
      const errTxt = await r.text();
      const msg = `Gemini API error (${r.status}): ${errTxt.slice(0, 260)}`;
      serverLog('error', `[Studio] ${msg}`);
      send('error', msg);
      return res.end();
    }

    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    let fullReply = '';
    let chunkCount = 0;
    let firstChunkLogged = false;
    let finishReason = '';
    let blockReason = '';

    function processSseBlock(rawBlock) {
      const lines = rawBlock.split('\n').filter((l) => l.startsWith('data:'));
      for (const line of lines) {
        const jsonStr = line.slice(5).trim();
        if (!jsonStr || jsonStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(jsonStr);
          if (parsed?.promptFeedback?.blockReason) {
            blockReason = parsed.promptFeedback.blockReason;
          }
          const cand = parsed?.candidates?.[0];
          if (cand?.finishReason) finishReason = cand.finishReason;
          const delta = cand?.content?.parts?.map((p) => p.text || '').join('') || '';
          if (delta) {
            if (!firstChunkLogged) {
              firstChunkLogged = true;
              serverLog('info', `[Studio] First Gemini token received in ${Date.now() - startedAt}ms`);
            }
            fullReply += delta;
            chunkCount++;
            send('chunk', delta);
          }
        } catch (parseErr) {
          serverLog('warn', `[Studio] SSE JSON chunk parse warning: ${parseErr.message}`);
        }
      }
    }

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      // Normalize CRLF -> LF so HTTP/2 \r\n\r\n SSE blocks split reliably!
      sseBuf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      const events = sseBuf.split('\n\n');
      sseBuf = events.pop() || '';
      for (const raw of events) processSseBlock(raw);
    }
    if (sseBuf.trim()) processSseBlock(sseBuf);

    const elapsedMs = Date.now() - startedAt;
    if (!fullReply.trim()) {
      const reasonMsg = blockReason
        ? `Gemini blocked the response (${blockReason}). Try rephrasing slightly!`
        : `Gemini returned an empty response (finishReason=${finishReason || 'none'}, ${elapsedMs}ms).`;
      serverLog('error', `[Studio] ${reasonMsg}`);
      // Roll back the user message? Keep it or report cleanly:
      send('error', reasonMsg);
      return res.end();
    }

    const updatedApps = [];
    const cardsData = extractBobbyCards(fullReply);
    if (cardsData.length > 0) {
      cardsData.forEach((cardData, i) => {
        let appId = cardData.id && apps.some((a) => a.id === cardData.id) ? cardData.id : null;
        if (!appId && i === 0 && session.appId && cardsData.length === 1) {
          appId = session.appId;
        }
        if (!appId) {
          const byTitle = apps.find((a) => a.title.toLowerCase() === cardData.title.toLowerCase());
          if (byTitle) appId = byTitle.id;
        }
        if (!appId && i === 0 && session.appId) {
          appId = session.appId;
        }
        if (!appId) {
          appId = `app-${crypto.randomBytes(4).toString('hex')}`;
        }
        if (i === 0) session.appId = appId;

        const { id: _ignored, ...restCard } = cardData;
        const saved = { id: appId, ...restCard, updatedAt: Date.now() };
        const idx = apps.findIndex((a) => a.id === appId);
        if (idx >= 0) apps[idx] = saved;
        else apps.unshift(saved);
        updatedApps.push(saved);
      });
      writeJsonSafe(CUSTOM_APPS_PATH, apps);
      serverLog(
        'info',
        `[Studio] Saved ${updatedApps.length} custom card(s): ${updatedApps.map((a) => `"${a.title}" (${a.id})`).join(', ')} in ${elapsedMs}ms (${chunkCount} chunks)`
      );
    } else {
      serverLog('info', `[Studio] Chat reply completed in ${elapsedMs}ms (${chunkCount} chunks, no card block detected, finishReason=${finishReason || 'ok'})`);
    }

    const updatedApp = updatedApps[0] || null;
    const touchedAppIds = updatedApps.map((a) => a.id);
    const targetPage = updatedApp ? (TARGET_PAGE_MAP[updatedApp.target || 'custom'] ?? 3) : 3;

    session.messages.push({
      role: 'model',
      text: fullReply.trim(),
      appTitle: updatedApps.length > 1 ? updatedApps.map((a) => a.title).join(', ') : updatedApp?.title || null,
      appId: updatedApp?.id || null,
      appTarget: updatedApp?.target || 'custom',
      touchedAppIds,
      timestamp: Date.now(),
    });
    session.updatedAt = Date.now();
    writeJsonSafe(SESSIONS_PATH, sessions);

    send('done', {
      session,
      sessions: sessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
      app: updatedApp,
      updatedApps,
      touchedAppIds,
      targetPage,
      apps,
    });
    res.end();
  } catch (err) {
    serverLog('error', `[Studio] Unhandled chat error: ${err.stack || err.message}`);
    send('error', err.message);
    res.end();
  }
});

// Express catch-all error handler so server errors are always written to disk & live logs
app.use((err, req, res, _next) => {
  serverLog('error', `[HTTP ${req.method} ${req.path}] ${err.stack || err.message}`);
  if (!res.headersSent) {
    res.status(err.status || 500).json({ ok: false, error: err.message || 'Internal server error' });
  }
});

app.listen(PORT, () => {
  serverLog('info', `🚀 Project BOBBY Mission Control is live at http://localhost:${PORT} (logs: ${SERVER_LOG_FILE})`);
});
