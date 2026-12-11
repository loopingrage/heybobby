const express = require('express');
const { Client } = require('ssh2');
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

app.use(express.json({ limit: '25mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/hud', express.static(path.join(PI_DIR, 'hud')));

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
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Test SSH & gather live Pi telemetry + audio devices
app.post('/api/test-ssh', async (req, res) => {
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
    res.end();
  } catch (err) {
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
    res.json({
      ok: true,
      message: `Uploaded ${filename || 'hey_bobby.onnx'} (${(buffer.length / 1024).toFixed(1)} KB) to ${targetPath}!`,
    });
  } catch (err) {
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
      return res.status(r.status).json({ ok: false, error: `ElevenLabs error (${r.status}): ${txt.slice(0, 180)}` });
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
    res.json({ ok: true, voices });
  } catch (err) {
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
      return res.status(r.status).json({ ok: false, error: `ElevenLabs narration error (${r.status}): ${errTxt.slice(0, 180)}` });
    }

    const data = await r.json();
    const words = alignmentToWords(data.alignment || data.normalized_alignment);
    const payload = { audioBase64: data.audio_base64, words };
    fs.writeFileSync(cacheFile, JSON.stringify(payload));
    res.json({ ok: true, ...payload, cached: false });
  } catch (err) {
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
      return res.status(r.status).json({ ok: false, error: `ElevenLabs TTS failed (${r.status}): ${txt.slice(0, 180)}` });
    }

    const audioBuf = Buffer.from(await r.arrayBuffer());
    res.setHeader('Content-Type', 'audio/mpeg');
    res.send(audioBuf);
  } catch (err) {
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
    if (!apiKey) return res.status(400).json({ ok: false, error: 'Enter your Gemini API Key in Slide 8 first.' });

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
      return res.status(r.status).json({ ok: false, error: data?.error?.message || `Gemini error ${r.status}` });
    }
    const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
    res.json({ ok: true, reply: reply.trim() });
  } catch (err) {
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

function extractBobbyCard(markdownText) {
  const m = markdownText.match(/```(?:bobby-card|json)\s*([\s\S]*?)```/i);
  if (!m) return null;
  try {
    const parsed = JSON.parse(m[1].trim());
    if (parsed && typeof parsed.html === 'string' && parsed.title) {
      return {
        title: String(parsed.title).slice(0, 60),
        icon: String(parsed.icon || '⚡').slice(0, 8),
        accent: /^#[0-9a-fA-F]{3,8}$/.test(String(parsed.accent || '')) ? parsed.accent : '#38bdf8',
        html: String(parsed.html),
        css: String(parsed.css || ''),
        js: String(parsed.js || ''),
      };
    }
  } catch (_) {}
  return null;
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
      send('error', 'Enter your Gemini API Key on Slide 8 (Cloud Keys Vault) first!');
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

    const studioSystemPrompt = [
      'You are Gemini, Myles’s fun, encouraging AI coding partner inside the BOBBY-DEX Mini App Studio!',
      'Myles (an 11-12 year old inventor) is building custom interactive cards & mini-apps for his 7-inch (1024x600) Pokémon-themed Raspberry Pi assistant (BOBBY-DEX OS).',
      mylesProfile ? `\nAbout Myles:\n${mylesProfile}\n` : '',
      'When Myles asks you to create or update a card or mini-app:',
      '1. Give a brief, excited 1-3 sentence explanation of what you built or changed.',
      '2. Output ONE fenced code block labeled ```bobby-card containing STRICT VALID JSON with this exact schema:',
      '{',
      '  "title": "Short Card Title",',
      '  "icon": "Single emoji like 🏀 or ⚡",',
      '  "accent": "#38bdf8",',
      '  "html": "<div class=\\"wrap\\">...clean HTML markup...</div>",',
      '  "css": "/* Scoped CSS for dark theme (#060913), large 44px+ touch buttons, colorful neon style */",',
      '  "js": "/* Vanilla JS using root (document.getElementById(\'app-root\')) and optional api.save(k,v)/api.load(k,def) */"',
      '}',
      'CRITICAL RULES:',
      '- Keep everything 100% self-contained (zero external URLs/CDNs so it works offline on the Raspberry Pi).',
      '- Design for a 7-inch touchscreen card (~440px wide x 260-380px tall): big touchable buttons, crisp contrast on dark background, zero clutter.',
      '- Make sure the JSON inside ```bobby-card is strictly valid JSON (properly escaped quotes and \\n newlines inside strings!).',
      existingApp
        ? `\nCURRENT CARD IN THIS SESSION (update and return the full improved JSON when Myles asks for changes):\n${JSON.stringify(existingApp, null, 2)}`
        : '',
    ].join('\n');

    session.messages.push({ role: 'user', text: userPrompt, timestamp: Date.now() });

    const contents = session.messages.slice(-14).map((m) => ({
      role: m.role === 'model' ? 'model' : 'user',
      parts: [{ text: m.text }],
    }));

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: studioSystemPrompt }] },
        contents,
        generationConfig: { temperature: 0.7 },
      }),
    });

    if (!r.ok || !r.body) {
      const errTxt = await r.text();
      send('error', `Gemini API error (${r.status}): ${errTxt.slice(0, 200)}`);
      return res.end();
    }

    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    let fullReply = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      const events = sseBuf.split('\n\n');
      sseBuf = events.pop() || '';
      for (const raw of events) {
        const lines = raw.split('\n').filter((l) => l.startsWith('data:'));
        for (const line of lines) {
          const jsonStr = line.slice(5).trim();
          if (!jsonStr || jsonStr === '[DONE]') continue;
          try {
            const parsed = JSON.parse(jsonStr);
            const delta = parsed?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
            if (delta) {
              fullReply += delta;
              send('chunk', delta);
            }
          } catch (_) {}
        }
      }
    }

    let updatedApp = null;
    const cardData = extractBobbyCard(fullReply);
    if (cardData) {
      const appId = session.appId || `app-${crypto.randomBytes(4).toString('hex')}`;
      session.appId = appId;
      updatedApp = { id: appId, ...cardData, updatedAt: Date.now() };
      const idx = apps.findIndex((a) => a.id === appId);
      if (idx >= 0) apps[idx] = updatedApp;
      else apps.unshift(updatedApp);
      writeJsonSafe(CUSTOM_APPS_PATH, apps);
    }

    session.messages.push({
      role: 'model',
      text: fullReply.trim(),
      appTitle: updatedApp?.title || null,
      timestamp: Date.now(),
    });
    session.updatedAt = Date.now();
    writeJsonSafe(SESSIONS_PATH, sessions);

    send('done', {
      session,
      sessions: sessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
      app: updatedApp,
      apps,
    });
    res.end();
  } catch (err) {
    send('error', err.message);
    res.end();
  }
});

app.listen(PORT, () => {
  console.log(`\n🚀 Project BOBBY Mission Control is live at http://localhost:${PORT}\n`);
});
