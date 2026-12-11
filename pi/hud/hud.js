(() => {
  const $ = (id) => document.getElementById(id);
  const IS_PREVIEW = window.location.pathname.startsWith('/hud');

  const STATE_COLORS = {
    IDLE: { color: '#38bdf8', glow: 'rgba(56, 189, 248, 0.45)', tag: 'STANDBY' },
    LISTENING: { color: '#34d399', glow: 'rgba(52, 211, 153, 0.52)', tag: 'LISTENING // SPEAK NOW' },
    THINKING: { color: '#fbbf24', glow: 'rgba(251, 191, 36, 0.5)', tag: 'POKÉ-CORE // THINKING' },
    SPEAKING: { color: '#a855f7', glow: 'rgba(168, 85, 247, 0.55)', tag: 'SPEAKING' },
    MUTED: { color: '#64748b', glow: 'rgba(100, 116, 139, 0.35)', tag: 'MIC MUTED' },
    ERROR: { color: '#fb7185', glow: 'rgba(251, 113, 133, 0.5)', tag: 'SYSTEM ALERT' },
  };

  let appState = 'IDLE';
  let isMuted = false;
  let audioLevel = 0;
  let wakeWord = 'Hey Bobby';
  let latestResponse = null;
  let sheetPinned = false;
  let autoDismissTimer = null;
  let activeModalKind = null;
  let triggeredAlarms = new Set();
  let triggeredTimers = new Set();
  let ringInterval = null;

  const SIM_CARDS_STORAGE_KEY = 'bobby_sim_cards_v1';
  const DEFAULT_PREVIEW_CARDS = {
    alarms: [
      { id: 'alm-1', time: '07:15', label: 'Wake Up for School', enabled: true },
      { id: 'alm-2', time: '20:30', label: 'Pack Backpack', enabled: false },
    ],
    timers: [],
    homework: [
      { id: 'hw-1', title: 'Fractions & Ratios Worksheet', subject: 'Math', due: 'Tomorrow', done: false },
      { id: 'hw-2', title: 'Solar System Slide Deck', subject: 'Science', due: 'Friday', done: false },
    ],
    reminders: [
      { id: 'rem-1', text: 'Test "Hey Bobby" wake word', time_hint: 'Today', done: false },
      { id: 'rem-2', text: 'Bring gym shoes for PE', time_hint: 'Tomorrow AM', done: false },
    ],
    memories: [],
  };

  function loadPreviewCards() {
    const fresh = JSON.parse(JSON.stringify(DEFAULT_PREVIEW_CARDS));
    if (!IS_PREVIEW) return fresh;
    try {
      const raw = localStorage.getItem(SIM_CARDS_STORAGE_KEY);
      if (!raw) return fresh;
      const parsed = JSON.parse(raw);
      return {
        alarms: Array.isArray(parsed.alarms) ? parsed.alarms : fresh.alarms,
        timers: Array.isArray(parsed.timers) ? parsed.timers.filter((t) => (t.end_ts || 0) > Date.now() / 1000 - 30) : [],
        homework: Array.isArray(parsed.homework) ? parsed.homework : fresh.homework,
        reminders: Array.isArray(parsed.reminders) ? parsed.reminders : fresh.reminders,
        memories: Array.isArray(parsed.memories) ? parsed.memories : [],
      };
    } catch (_) {
      return fresh;
    }
  }

  function savePreviewCards() {
    if (!IS_PREVIEW) return;
    try {
      localStorage.setItem(SIM_CARDS_STORAGE_KEY, JSON.stringify(cardsData));
    } catch (_) {}
  }

  let cardsData = loadPreviewCards();

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ===== HORIZONTAL SWIPE PAGER (Touch + Mouse Drag + Dots) =====
  const pager = $('pager');
  const dots = Array.from(document.querySelectorAll('.page-dot'));

  function goToPage(index) {
    const target = Math.max(0, Math.min(dots.length - 1, index));
    pager.scrollTo({ left: target * pager.clientWidth, behavior: 'smooth' });
  }

  dots.forEach((dot) => {
    dot.addEventListener('click', () => goToPage(Number(dot.dataset.goto)));
  });

  let lastReportedPage = -1;
  let pageReportTimer = null;
  pager.addEventListener('scroll', () => {
    const idx = Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth));
    dots.forEach((d, i) => d.classList.toggle('active', i === idx));
    clearTimeout(pageReportTimer);
    pageReportTimer = setTimeout(() => {
      const settled = Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth));
      if (settled !== lastReportedPage && window.parent && window.parent !== window) {
        lastReportedPage = settled;
        window.parent.postMessage({ type: 'bobbyPageChanged', page: settled }, '*');
      }
    }, 220);
  });

  // Enable horizontal drag-to-swipe with mouse as well (great for testing on laptop!)
  let dragStartX = 0;
  let dragStartScroll = 0;
  let dragging = false;
  pager.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') return; // native touch scroll-snap handles touch cleanly
    if (e.target.closest('button, input, [role="button"]')) return;
    dragging = true;
    dragStartX = e.clientX;
    dragStartScroll = pager.scrollLeft;
    pager.style.scrollBehavior = 'auto';
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    pager.scrollLeft = dragStartScroll - (e.clientX - dragStartX);
  });
  window.addEventListener('pointerup', () => {
    if (!dragging) return;
    dragging = false;
    pager.style.scrollBehavior = 'smooth';
    const idx = Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth));
    goToPage(idx);
  });

  // ===== EQUALIZER BARS & EYE BLINKING =====
  const bigEqBars = [];
  for (let i = 0; i < 20; i++) {
    const b = document.createElement('div');
    b.className = 'big-eq-bar';
    $('bigEq').appendChild(b);
    bigEqBars.push(b);
  }
  const sheetEqBars = [];
  for (let i = 0; i < 14; i++) {
    const b = document.createElement('div');
    b.className = 'sheet-eq-bar';
    $('sheetEq').appendChild(b);
    sheetEqBars.push(b);
  }

  let tick = 0;
  let studioDrivingAudio = false;
  function animateWaves() {
    tick++;
    const active = appState === 'LISTENING' || appState === 'SPEAKING';
    const lvl = IS_PREVIEW && !studioDrivingAudio && active ? 0.55 + Math.sin(tick * 0.14) * 0.3 : audioLevel;

    const midBig = (bigEqBars.length - 1) / 2;
    bigEqBars.forEach((bar, i) => {
      let h = 6;
      if (active) {
        const falloff = 1 - Math.abs(i - midBig) / (midBig + 2);
        const w = Math.abs(Math.sin(tick * 0.24 + i * 0.55));
        h = Math.max(6, Math.min(44, (8 + (lvl * 34 + 12) * w) * falloff + 4));
      } else if (appState === 'THINKING') {
        h = 8 + ((Math.sin(tick * 0.18 - i * 0.45) + 1) * 0.5) * 18;
      }
      bar.style.height = `${h.toFixed(1)}px`;
    });

    const midSh = (sheetEqBars.length - 1) / 2;
    sheetEqBars.forEach((bar, i) => {
      let h = 4;
      if (appState === 'SPEAKING') {
        const falloff = 1 - Math.abs(i - midSh) / (midSh + 2);
        const w = Math.abs(Math.sin(tick * 0.25 + i * 0.6));
        h = Math.max(4, Math.min(22, (4 + (lvl * 18 + 8) * w) * falloff + 3));
      }
      bar.style.height = `${h.toFixed(1)}px`;
    });

    requestAnimationFrame(animateWaves);
  }
  requestAnimationFrame(animateWaves);

  setInterval(() => {
    if (appState === 'IDLE') {
      $('miniVisor').classList.add('blink');
      setTimeout(() => $('miniVisor').classList.remove('blink'), 130);
    }
  }, 4500);

  // ===== VOICE OVERLAY & RESPONSE SUMMARY =====
  function openOverlay(mode) {
    const ov = $('voiceOverlay');
    ov.classList.add('open');
    $('listenStage').classList.toggle('active', mode === 'listen');
    $('summarySheet').classList.toggle('active', mode === 'summary');
  }

  function closeOverlay() {
    clearTimeout(autoDismissTimer);
    sheetPinned = false;
    $('pinSheetBtn').classList.remove('pinned');
    $('pinSheetBtn').textContent = 'Pin';
    $('voiceOverlay').classList.remove('open');
    $('listenStage').classList.remove('active');
    $('summarySheet').classList.remove('active');
  }

  function scheduleAutoDismiss() {
    clearTimeout(autoDismissTimer);
    if (sheetPinned) return;
    autoDismissTimer = setTimeout(() => {
      if (!sheetPinned && appState === 'IDLE') closeOverlay();
    }, 16000);
  }

  function setVisualState(state, subtitle, muted) {
    const prevState = appState;
    appState = state || 'IDLE';
    if (typeof muted === 'boolean') isMuted = muted;
    const cfg = STATE_COLORS[appState] || STATE_COLORS.IDLE;

    document.documentElement.style.setProperty('--state-color', cfg.color);
    document.documentElement.style.setProperty('--state-glow', cfg.glow);

    $('mutedPill').classList.toggle('visible', isMuted);
    $('muteSwitch').classList.toggle('on', !isMuted);
    $('ambientStatusText').textContent = isMuted
      ? 'MIC MUTED'
      : `STANDBY • ${wakeWord.toUpperCase()}`;

    if (appState === 'LISTENING' || appState === 'THINKING' || appState === 'ERROR') {
      clearTimeout(autoDismissTimer);
      $('listenStateTag').textContent = cfg.tag;
      $('listenText').textContent = subtitle || (appState === 'LISTENING' ? 'Ask Bobby anything...' : 'Thinking...');
      $('bigVisor').classList.toggle('thinking', appState === 'THINKING');
      openOverlay('listen');
    } else if (appState === 'SPEAKING') {
      clearTimeout(autoDismissTimer);
      if (latestResponse) {
        openOverlay('summary');
      } else {
        $('listenStateTag').textContent = cfg.tag;
        $('listenText').textContent = subtitle || 'Speaking...';
        openOverlay('listen');
      }
    } else if (appState === 'IDLE') {
      if (prevState === 'SPEAKING' && $('summarySheet').classList.contains('active')) {
        scheduleAutoDismiss();
      } else if ($('listenStage').classList.contains('active')) {
        closeOverlay();
      }
    }
  }

  function renderResponseSummary(entry, showOverlayNow = true) {
    if (!entry) return;
    latestResponse = entry;
    const num = String(entry.entry_num || 1).padStart(3, '0');
    const cat = (entry.category || 'CHAT').toUpperCase();

    $('sheetEntryNum').textContent = `DEX ENTRY #${num} • ${entry.timestamp || 'NOW'}`;
    const catEl = $('sheetCategory');
    catEl.textContent = cat;
    catEl.className = `type-badge type-${cat}`;

    $('sheetPrompt').textContent = entry.prompt ? `You asked: "${entry.prompt}"` : '';
    $('sheetTitle').textContent = entry.summary_title || 'Bobby Summary';

    const list = $('sheetBullets');
    list.innerHTML = '';
    const bullets = Array.isArray(entry.bullets) && entry.bullets.length ? entry.bullets : [entry.spoken];
    bullets.forEach((b) => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="sheet-bolt">⚡</span><span>${escapeHtml(b)}</span>`;
      list.appendChild(li);
    });

    const toast = $('sheetToast');
    if (entry.action && entry.action.type) {
      const labels = {
        add_homework: `Added Homework: ${entry.action.title || ''}`,
        add_reminder: `Saved Reminder: ${entry.action.text || ''}`,
        add_alarm: `Set Alarm: ${entry.action.time || ''} ${entry.action.label || ''}`,
        start_timer: `Started ${entry.action.minutes || ''}m Timer`,
      };
      toast.textContent = `⚡ ${labels[entry.action.type] || entry.action.type}`;
      toast.classList.add('visible');
    } else {
      toast.classList.remove('visible');
    }

    const fullBox = $('sheetFullText');
    fullBox.textContent = entry.spoken || '';
    fullBox.classList.remove('open');

    renderGlanceCard();
    if (showOverlayNow) {
      openOverlay('summary');
      if (appState === 'IDLE') scheduleAutoDismiss();
    }
  }

  $('pinSheetBtn').addEventListener('click', () => {
    sheetPinned = !sheetPinned;
    $('pinSheetBtn').classList.toggle('pinned', sheetPinned);
    $('pinSheetBtn').textContent = sheetPinned ? 'Pinned ★' : 'Pin';
    if (sheetPinned) clearTimeout(autoDismissTimer);
    else if (appState === 'IDLE') scheduleAutoDismiss();
  });

  $('closeSheetBtn').addEventListener('click', closeOverlay);
  $('dismissListenBtn').addEventListener('click', () => {
    closeOverlay();
    if (IS_EMBEDDED) {
      window.parent.postMessage({ type: 'bobbyStudioVoiceCancel' }, '*');
    }
  });
  $('toggleFullSpokenBtn').addEventListener('click', () => {
    $('sheetFullText').classList.toggle('open');
  });
  $('followUpBtn').addEventListener('click', () => {
    apiPost('/api/trigger');
  });

  // ===== PAGE 1 GLANCE CARD & SECONDARY PAGES RENDERING =====
  function renderGlanceCard() {
    const dueHw = (cardsData.homework || []).filter((h) => !h.done);
    const dueRem = (cardsData.reminders || []).filter((r) => !r.done);

    if (latestResponse) {
      const cat = (latestResponse.category || 'CHAT').toUpperCase();
      $('glanceKicker').textContent = `LAST DEX ENTRY • ${latestResponse.timestamp || 'RECENT'}`;
      const badge = $('glanceBadge');
      badge.textContent = cat;
      badge.className = `type-badge type-${cat}`;
      $('glanceTitle').textContent = latestResponse.summary_title || 'Bobby Summary';
      $('glanceSub').textContent = (latestResponse.bullets && latestResponse.bullets[0]) || latestResponse.spoken || '';
      $('glanceFootLeft').textContent = 'Tap to expand full summary';
      $('glanceFootRight').textContent = '⤢';
      return;
    }

    $('glanceKicker').textContent = "TODAY'S QUESTS";
    const badge = $('glanceBadge');
    badge.textContent = `${dueHw.length} HOMEWORK`;
    badge.className = 'type-badge type-HOMEWORK';

    if (dueHw.length > 0) {
      const top = dueHw[0];
      $('glanceTitle').textContent = top.title;
      $('glanceSub').textContent = `${top.subject || 'School'} • Due ${top.due || 'Soon'}${dueRem.length ? `  •  Plus ${dueRem.length} reminder${dueRem.length > 1 ? 's' : ''}` : ''}`;
    } else if (dueRem.length > 0) {
      $('glanceTitle').textContent = dueRem[0].text;
      $('glanceSub').textContent = `Reminder • ${dueRem[0].time_hint || 'Today'}`;
    } else {
      $('glanceTitle').textContent = 'All Quests Clear!';
      $('glanceSub').textContent = 'No homework or reminders pending. Ask Bobby anything!';
    }
    $('glanceFootLeft').textContent = 'Swipe left or tap for Quests';
    $('glanceFootRight').textContent = '→';
  }

  $('glanceCard').addEventListener('click', () => {
    if (latestResponse) {
      openOverlay('summary');
    } else {
      goToPage(1);
    }
  });

  function renderAllCards() {
    renderGlanceCard();

    // Next enabled alarm pill on Page 1
    const activeAlarms = (cardsData.alarms || []).filter((a) => a.enabled);
    if (activeAlarms.length) {
      $('nextAlarmPill').style.display = 'inline-flex';
      $('nextAlarmText').textContent = `${activeAlarms[0].time} • ${activeAlarms[0].label}`;
    } else {
      $('nextAlarmPill').style.display = 'none';
    }

    // Page 2: Homework
    const hw = cardsData.homework || [];
    $('hwCount').textContent = `${hw.filter((h) => !h.done).length} DUE`;
    $('homeworkList').innerHTML = hw.length
      ? hw
          .map(
            (h) => `
          <div class="row-card ${h.done ? 'done' : ''}">
            <button class="poke-check ${h.done ? 'checked' : ''}" data-toggle="homework:${h.id}" type="button" aria-label="Toggle homework"></button>
            <div class="row-body">
              <div class="row-title">${escapeHtml(h.title)}</div>
              <div class="row-meta">
                <span class="subj-pill">${escapeHtml(h.subject || 'School')}</span>
                <span>Due ${escapeHtml(h.due || 'Soon')}</span>
              </div>
            </div>
            <button class="del-icon" data-del="homework:${h.id}" type="button">✕</button>
          </div>`
          )
          .join('')
      : '<div class="empty-state">All homework caught!<br/>Say "Hey Bobby, add math homework due Friday"</div>';

    // Page 2: Reminders
    const rems = cardsData.reminders || [];
    $('remCount').textContent = `${rems.filter((r) => !r.done).length}`;
    $('reminderList').innerHTML = rems.length
      ? rems
          .map(
            (r) => `
          <div class="row-card ${r.done ? 'done' : ''}">
            <button class="poke-check ${r.done ? 'checked' : ''}" data-toggle="reminder:${r.id}" type="button" aria-label="Toggle reminder"></button>
            <div class="row-body">
              <div class="row-title">${escapeHtml(r.text)}</div>
              <div class="row-meta"><span>${escapeHtml(r.time_hint || 'Today')}</span></div>
            </div>
            <button class="del-icon" data-del="reminder:${r.id}" type="button">✕</button>
          </div>`
          )
          .join('')
      : '<div class="empty-state">No reminders yet.<br/>Say "Hey Bobby, remind me to..."</div>';

    // Page 3: Active Timers
    const timers = cardsData.timers || [];
    const nowSec = Date.now() / 1000;
    $('timersList').innerHTML = timers.length
      ? timers
          .map((t) => {
            const rem = Math.max(0, Math.ceil(t.end_ts - nowSec));
            const mm = String(Math.floor(rem / 60)).padStart(2, '0');
            const ss = String(rem % 60).padStart(2, '0');
            return `
              <div class="timer-active-card">
                <div>
                  <div style="font-size:0.84rem; color:#fde68a; font-weight:700;">⏱️ ${escapeHtml(t.label)}</div>
                  <div class="timer-big-val" data-end-ts="${t.end_ts}">${mm}:${ss}</div>
                </div>
                <button class="del-icon" data-del="timer:${t.id}" type="button" title="Cancel timer">✕</button>
              </div>`;
          })
          .join('')
      : '<div class="empty-state">No running timers.<br/>Say "Hey Bobby, set a 10 minute timer" or tap above.</div>';

    // Page 3: Alarms
    const alarms = cardsData.alarms || [];
    $('almCount').textContent = `${activeAlarms.length} ON`;
    $('alarmsList').innerHTML = alarms.length
      ? alarms
          .map(
            (a) => `
          <div class="row-card">
            <div class="row-body">
              <div class="alarm-big">${escapeHtml(a.time)}</div>
              <div class="row-meta">${escapeHtml(a.label)}</div>
            </div>
            <button class="switch ${a.enabled ? 'on' : ''}" data-toggle="alarm:${a.id}" type="button" aria-label="Toggle alarm"></button>
            <button class="del-icon" data-del="alarm:${a.id}" type="button">✕</button>
          </div>`
          )
          .join('')
      : '<div class="empty-state">No alarms set yet.</div>';

    updateLiveTimerPill();
    savePreviewCards();
  }

  function updateLiveTimerPill() {
    const timers = cardsData.timers || [];
    const pill = $('liveTimerPill');
    if (!timers.length) {
      pill.classList.remove('active');
      return;
    }
    const next = [...timers].sort((a, b) => a.end_ts - b.end_ts)[0];
    const rem = Math.max(0, Math.ceil(next.end_ts - Date.now() / 1000));
    const mm = String(Math.floor(rem / 60)).padStart(2, '0');
    const ss = String(rem % 60).padStart(2, '0');
    $('liveTimerVal').textContent = `${mm}:${ss}`;
    $('liveTimerLabel').textContent = next.label || '';
    pill.classList.add('active');
  }

  $('nextAlarmPill').addEventListener('click', () => goToPage(2));
  $('liveTimerPill').addEventListener('click', () => goToPage(2));

  // Delegate clicks on Pages 2 & 3
  pager.addEventListener('click', (e) => {
    const qTimer = e.target.closest('[data-quick-timer]');
    if (qTimer) {
      const m = Number(qTimer.dataset.quickTimer);
      apiPost('/api/cards/timer', { minutes: m, label: `${m}m Timer` });
      return;
    }
    const toggle = e.target.closest('[data-toggle]');
    if (toggle) {
      const [kind, id] = toggle.dataset.toggle.split(':');
      apiPost('/api/cards/toggle', { kind, id });
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      const [kind, id] = del.dataset.del.split(':');
      apiPost('/api/cards/delete', { kind, id });
      return;
    }
    const openM = e.target.closest('[data-open-modal]');
    if (openM) {
      openComplexModal(openM.dataset.openModal);
    }
  });

  // ===== COMPLEX INPUT MODAL =====
  function openComplexModal(kind) {
    activeModalKind = kind;
    const fields = $('modalFields');
    if (kind === 'homework') {
      $('modalTitle').textContent = 'Add Homework Quest';
      fields.innerHTML = `
        <input name="title" placeholder="Assignment name (e.g. Chapter 4 Lab)" required />
        <input name="subject" placeholder="Subject (Math, Science, ELA...)" />
        <input name="due" placeholder="Due date (Tomorrow, Friday...)" />`;
    } else if (kind === 'reminder') {
      $('modalTitle').textContent = 'Add Reminder';
      fields.innerHTML = `
        <input name="text" placeholder="What should Bobby remind you?" required />
        <input name="time_hint" placeholder="When? (Today, Tonight, Tomorrow AM)" />`;
    } else if (kind === 'alarm') {
      $('modalTitle').textContent = 'Set New Alarm';
      fields.innerHTML = `
        <input name="time" type="time" value="07:30" required />
        <input name="label" placeholder="Alarm label (e.g. School Wake Up)" required />`;
    }
    $('modalBackdrop').classList.add('open');
  }

  function closeComplexModal() {
    activeModalKind = null;
    $('modalBackdrop').classList.remove('open');
  }

  $('modalCancelBtn').addEventListener('click', closeComplexModal);
  $('modalBackdrop').addEventListener('click', (e) => {
    if (e.target === $('modalBackdrop')) closeComplexModal();
  });

  $('complexModalForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (activeModalKind === 'homework') {
      apiPost('/api/cards/homework', { title: fd.get('title'), subject: fd.get('subject') || 'School', due: fd.get('due') || 'Soon' });
    } else if (activeModalKind === 'reminder') {
      apiPost('/api/cards/reminder', { text: fd.get('text'), time_hint: fd.get('time_hint') || 'Today' });
    } else if (activeModalKind === 'alarm') {
      apiPost('/api/cards/alarm', { time: fd.get('time'), label: fd.get('label') || 'Alarm' });
    }
    closeComplexModal();
  });

  // ===== SLIDE-OVER SETTINGS DRAWER =====
  function toggleDrawer(open) {
    $('settingsDrawer').classList.toggle('open', open);
    $('drawerBackdrop').classList.toggle('open', open);
  }
  $('menuFab').addEventListener('click', () => toggleDrawer(true));
  $('closeDrawerBtn').addEventListener('click', () => toggleDrawer(false));
  $('drawerBackdrop').addEventListener('click', () => toggleDrawer(false));

  $('muteSwitch').addEventListener('click', () => apiPost('/api/mute'));

  // Night Mode
  const savedNight = localStorage.getItem('bobby_hud_night') === '1';
  if (savedNight) {
    document.body.classList.add('night-mode');
    $('nightSwitch').classList.add('on');
  }
  $('nightSwitch').addEventListener('click', () => {
    const on = document.body.classList.toggle('night-mode');
    $('nightSwitch').classList.toggle('on', on);
    localStorage.setItem('bobby_hud_night', on ? '1' : '0');
  });

  // Pokémon Type Accent Theme
  const savedTheme = localStorage.getItem('bobby_hud_theme') || 'crimson';
  function applyTheme(theme) {
    document.body.dataset.theme = theme;
    localStorage.setItem('bobby_hud_theme', theme);
    document.querySelectorAll('.swatch').forEach((s) => s.classList.toggle('active', s.dataset.setTheme === theme));
  }
  applyTheme(savedTheme);
  $('themeSwatches').addEventListener('click', (e) => {
    const sw = e.target.closest('.swatch');
    if (sw) applyTheme(sw.dataset.setTheme);
  });

  $('resetChatBtn').addEventListener('click', () => {
    latestResponse = null;
    apiPost('/api/reset-chat');
    renderGlanceCard();
    toggleDrawer(false);
  });

  $('exitKioskBtn').addEventListener('click', () => {
    if (!IS_PREVIEW) apiPost('/api/exit');
    else toggleDrawer(false);
  });

  // ===== CLOCK, TIMERS & POKÉ-CHIME ALERT =====
  function playPokeChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const notes = [587.33, 587.33, 587.33, 493.88, 783.99];
      const times = [0, 0.16, 0.32, 0.48, 0.66];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.18, ctx.currentTime + times[i]);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + times[i] + 0.2);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + times[i]);
        osc.stop(ctx.currentTime + times[i] + 0.22);
      });
    } catch (_) {}
  }

  function triggerRing(title, sub) {
    $('ringTitle').textContent = title;
    $('ringSub').textContent = sub;
    $('ringOverlay').classList.add('active');
    playPokeChime();
    if (ringInterval) clearInterval(ringInterval);
    ringInterval = setInterval(playPokeChime, 2400);
  }

  $('ringDismissBtn').addEventListener('click', () => {
    $('ringOverlay').classList.remove('active');
    if (ringInterval) {
      clearInterval(ringInterval);
      ringInterval = null;
    }
  });

  const clockTickListeners = new Set();
  let lastClockMin = -1;
  let lastClockHour = -1;

  function tickClock() {
    const now = new Date();
    let h = now.getHours();
    const min = now.getMinutes();
    const sec = now.getSeconds();
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hh24 = String(h).padStart(2, '0');
    const mm = String(min).padStart(2, '0');
    const h12 = h % 12 || 12;

    $('heroTime').textContent = `${h12}:${mm}`;
    $('heroAmPm').textContent = ampm;
    $('heroDate').textContent = now.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });

    const minuteChanged = lastClockMin !== -1 && min !== lastClockMin;
    const hourChanged = lastClockHour !== -1 && h !== lastClockHour;
    lastClockMin = min;
    lastClockHour = h;

    if (clockTickListeners.size > 0) {
      const tickInfo = { now, hours: h, minutes: min, seconds: sec, minuteChanged, hourChanged };
      clockTickListeners.forEach((fn) => {
        try {
          fn(tickInfo);
        } catch (err) {
          console.error('Clock mod listener error:', err);
        }
      });
    }

    const hhmm = `${hh24}:${mm}`;
    const dayKey = `${now.toDateString()}-${hhmm}`;
    (cardsData.alarms || []).forEach((a) => {
      if (a.enabled && a.time === hhmm && !triggeredAlarms.has(`${a.id}-${dayKey}`)) {
        triggeredAlarms.add(`${a.id}-${dayKey}`);
        triggerRing(`ALARM • ${a.time}`, a.label || 'Wake up!');
      }
    });

    const nowSec = Date.now() / 1000;
    document.querySelectorAll('.timer-big-val').forEach((el) => {
      const rem = Math.max(0, Math.ceil(Number(el.dataset.endTs || 0) - nowSec));
      el.textContent = `${String(Math.floor(rem / 60)).padStart(2, '0')}:${String(rem % 60).padStart(2, '0')}`;
    });
    updateLiveTimerPill();

    (cardsData.timers || []).forEach((t) => {
      if (t.end_ts <= nowSec && !triggeredTimers.has(t.id)) {
        triggeredTimers.add(t.id);
        triggerRing('TIMER COMPLETE', t.label || 'Bobby-Dex Timer');
        apiPost('/api/cards/delete', { kind: 'timer', id: t.id });
      }
    });
  }
  setInterval(tickClock, 1000);
  tickClock();

  // ===== VOICE TRIGGER CONTROLS =====
  $('talkCard').addEventListener('click', () => apiPost('/api/trigger'));
  $('cornerBrand').addEventListener('click', () => apiPost('/api/trigger'));

  // ===== API BRIDGE (LIVE PI vs LAPTOP PREVIEW) =====
  async function apiPost(path, body = {}) {
    if (IS_PREVIEW) return handlePreview(path, body);
    const res = await fetch(`.${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.json();
  }

  function runDemoSummary() {
    renderResponseSummary(
      {
        entry_num: 42,
        prompt: 'Why do black holes bend time?',
        summary_title: 'Gravity Warps Spacetime Near Black Holes',
        category: 'SCIENCE',
        bullets: [
          'Extreme mass curves spacetime like a bowling ball on a trampoline.',
          'Stronger gravity slows clocks down compared to space far away.',
          'Past the event horizon, not even light can escape the pull!',
        ],
        spoken:
          'Black holes pack insane mass into a tiny space, bending spacetime like a bowling ball on a trampoline! Because gravity is so intense near one, time literally ticks slower there than it does back on Earth.',
        timestamp: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
      },
      true
    );
    setVisualState('SPEAKING', '');
  }

  function handlePreview(path, body) {
    if (path === '/api/trigger') {
      // When running inside Slide 15 Studio, delegate to the REAL laptop voice pipeline!
      if (IS_EMBEDDED) {
        window.parent.postMessage({ type: 'bobbyStudioVoiceTrigger' }, '*');
        return { ok: true };
      }
      setVisualState('LISTENING', 'Listening... ask Bobby anything!');
      setTimeout(() => setVisualState('THINKING', '"Why do black holes bend time?"'), 1500);
      setTimeout(() => runDemoSummary(), 2800);
      setTimeout(() => setVisualState('IDLE', ''), 6500);
      return { ok: true };
    }
    if (path === '/api/mute') {
      isMuted = !isMuted;
      setVisualState(isMuted ? 'MUTED' : 'IDLE', '', isMuted);
      if (IS_EMBEDDED) window.parent.postMessage({ type: 'bobbyStudioMuteChanged', muted: isMuted }, '*');
      return { ok: true };
    }
    if (path === '/api/reset-chat') {
      latestResponse = null;
      renderGlanceCard();
      if (IS_EMBEDDED) window.parent.postMessage({ type: 'bobbyStudioResetHistory' }, '*');
      return { ok: true };
    }
    if (path === '/api/cards/homework') {
      cardsData.homework.unshift({ id: 'hw-' + Date.now(), title: body.title, subject: body.subject || 'School', due: body.due || 'Soon', done: false });
      renderAllCards();
    } else if (path === '/api/cards/reminder') {
      cardsData.reminders.unshift({ id: 'rem-' + Date.now(), text: body.text, time_hint: body.time_hint || 'Today', done: false });
      renderAllCards();
    } else if (path === '/api/cards/alarm') {
      cardsData.alarms.push({ id: 'alm-' + Date.now(), time: body.time, label: body.label || 'Alarm', enabled: true });
      renderAllCards();
    } else if (path === '/api/cards/timer') {
      const secs = Math.max(5, Math.round(Number(body.minutes || 5) * 60));
      cardsData.timers.unshift({ id: 'tmr-' + Date.now(), label: body.label || `${body.minutes}m Timer`, duration_sec: secs, end_ts: Date.now() / 1000 + secs });
      renderAllCards();
    } else if (path === '/api/cards/toggle') {
      const key = body.kind === 'alarm' ? 'alarms' : body.kind === 'homework' ? 'homework' : 'reminders';
      const item = (cardsData[key] || []).find((i) => i.id === body.id);
      if (item) {
        if (body.kind === 'alarm') item.enabled = !item.enabled;
        else item.done = !item.done;
      }
      renderAllCards();
    } else if (path === '/api/cards/delete') {
      const key = body.kind === 'alarm' ? 'alarms' : body.kind === 'timer' ? 'timers' : body.kind === 'homework' ? 'homework' : 'reminders';
      cardsData[key] = (cardsData[key] || []).filter((i) => i.id !== body.id);
      renderAllCards();
    }
    return { ok: true };
  }

  // ===== CUSTOM MINI-APPS & BUILT-IN CARD MODS (FROM custom_apps.json) =====
  const TARGET_MAP = {
    'home-clock': { page: 0, slotId: 'homeClockMods', cardId: 'homeClockCard' },
    'home-glance': { page: 0, slotId: 'homeGlanceMods', cardId: 'glanceCard' },
    quests: { page: 1, slotId: 'questsMods', cardId: 'questsCard' },
    alarms: { page: 2, slotId: 'alarmsMods', cardId: 'alarmsCard' },
  };
  let modCleanups = [];
  const voiceCommandListeners = new Map(); // appId -> Set<(command, params) => any>
  const reportedAppStates = {}; // appId -> latest reported JSON state

  function sendToolResultOut(requestId, appId, tool, result, error = null) {
    if (!requestId) return;
    if (IS_EMBEDDED) {
      window.parent.postMessage({ type: 'bobbyToolResult', requestId, appId, tool, result, error }, '*');
    }
    if (!IS_PREVIEW) {
      apiPost('/api/apps/tool-result', { requestId, result, error }).catch(() => {});
    }
  }

  function publishAppState(appId, state) {
    if (!appId) return;
    const cleanState = state && typeof state === 'object' ? state : { value: state };
    reportedAppStates[appId] = cleanState;
    if (IS_EMBEDDED) {
      window.parent.postMessage({ type: 'bobbyAppState', appId, state: cleanState }, '*');
    }
    if (!IS_PREVIEW) {
      apiPost('/api/apps/state', { appId, state: cleanState }).catch(() => {});
    }
  }

  function runPreviewBuiltinQuery(appId, tool, params = {}) {
    const t = String(tool || '').toLowerCase();
    if (t === 'query_homework') {
      let items = cardsData.homework || [];
      if (!params.include_done) items = items.filter((h) => !h.done);
      if (params.subject) items = items.filter((h) => String(h.subject || '').toLowerCase().includes(String(params.subject).toLowerCase()));
      if (String(params.range || '').toLowerCase() === 'today') items = items.filter((h) => String(h.due || '').toLowerCase().includes('today'));
      return { count: items.length, range: params.range || 'all', homework: items };
    }
    if (t === 'query_reminders') {
      let items = cardsData.reminders || [];
      if (!params.include_done) items = items.filter((r) => !r.done);
      return { count: items.length, reminders: items };
    }
    if (t === 'query_timers') {
      const nowSec = Date.now() / 1000;
      const timers = (cardsData.timers || []).map((tm) => ({
        id: tm.id,
        label: tm.label,
        seconds_left: Math.max(0, Math.round((tm.end_ts || 0) - nowSec)),
      }));
      return { count: timers.length, timers };
    }
    if (t === 'query_alarms') {
      const alarms = cardsData.alarms || [];
      return { count: alarms.length, active_count: alarms.filter((a) => a.enabled).length, alarms };
    }
    if (t === 'get_current_time') {
      const now = new Date();
      return { time: now.toLocaleTimeString(), date: now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) };
    }
    if (t === 'query_memories') {
      const mems = cardsData.memories || [];
      return { count: mems.length, memories: mems };
    }
    return { error: `Unknown built-in tool ${tool}` };
  }

  async function dispatchUiCommand(cmd) {
    if (!cmd || typeof cmd !== 'object') return;
    const t = String(cmd.type || '').toLowerCase();

    if (t === 'dismiss_ring' || t === 'stop_timer' || t === 'cancel_timer' || t === 'dismiss_alarm' || t === 'stop_alarm') {
      $('ringOverlay')?.classList.remove('active');
      if (ringInterval) {
        clearInterval(ringInterval);
        ringInterval = null;
      }
      if (IS_PREVIEW && (t === 'stop_timer' || t === 'cancel_timer')) {
        const needle = String(cmd.label || '').toLowerCase().trim();
        if (cmd.id) {
          cardsData.timers = (cardsData.timers || []).filter((x) => x.id !== cmd.id);
        } else if (needle) {
          const filtered = (cardsData.timers || []).filter((x) => !String(x.label || '').toLowerCase().includes(needle));
          cardsData.timers = filtered.length === (cardsData.timers || []).length ? [] : filtered;
        } else {
          cardsData.timers = [];
        }
        renderAllCards();
      }
      return;
    }

    // Built-in card mutations when running in Studio Simulator preview mode
    if (IS_PREVIEW) {
      if (t === 'start_timer' && cmd.minutes) {
        handlePreview('/api/cards/timer', { minutes: cmd.minutes, label: cmd.label || `${cmd.minutes}m Timer` });
        return;
      }
      if (t === 'add_homework' && cmd.title) {
        handlePreview('/api/cards/homework', { title: cmd.title, subject: cmd.subject || 'School', due: cmd.due || 'Soon' });
        return;
      }
      if (t === 'complete_homework') {
        const needle = String(cmd.title || '').toLowerCase().trim();
        const found = (cardsData.homework || []).find((h) => (cmd.id && h.id === cmd.id) || (needle && String(h.title || '').toLowerCase().includes(needle)));
        if (found) { found.done = true; renderAllCards(); }
        return;
      }
      if (t === 'add_reminder' && cmd.text) {
        handlePreview('/api/cards/reminder', { text: cmd.text, time_hint: cmd.time_hint || 'Today' });
        return;
      }
      if (t === 'complete_reminder') {
        const needle = String(cmd.text || '').toLowerCase().trim();
        const found = (cardsData.reminders || []).find((r) => (cmd.id && r.id === cmd.id) || (needle && String(r.text || '').toLowerCase().includes(needle)));
        if (found) { found.done = true; renderAllCards(); }
        return;
      }
      if (t === 'add_alarm' && cmd.time) {
        handlePreview('/api/cards/alarm', { time: cmd.time, label: cmd.label || 'Bobby Alarm' });
        return;
      }
      if (t === 'toggle_alarm') {
        const needle = String(cmd.label || '').toLowerCase().trim();
        const found = (cardsData.alarms || []).find((a) => (cmd.id && a.id === cmd.id) || (needle && String(a.label || '').toLowerCase().includes(needle))) || (cardsData.alarms || [])[0];
        if (found) {
          found.enabled = typeof cmd.enabled === 'boolean' ? cmd.enabled : !found.enabled;
          renderAllCards();
        }
        return;
      }
      if (t === 'delete_alarm') {
        const needle = String(cmd.label || '').toLowerCase().trim();
        cardsData.alarms = (cardsData.alarms || []).filter((a) => !((cmd.id && a.id === cmd.id) || (needle && String(a.label || '').toLowerCase().includes(needle))));
        renderAllCards();
        return;
      }
      if (t === 'remember_fact' && cmd.fact) {
        const clean = String(cmd.fact).trim();
        if (!Array.isArray(cardsData.memories)) cardsData.memories = [];
        if (clean && !cardsData.memories.some((m) => String(m.fact || '').toLowerCase() === clean.toLowerCase())) {
          cardsData.memories.unshift({
            id: `mem-${Date.now().toString(36).slice(-6)}`,
            fact: clean,
            category: String(cmd.category || 'personal').toLowerCase(),
            saved_at: new Date().toLocaleString(),
          });
          savePreviewCards();
        }
        return;
      }
      if (t === 'forget_fact') {
        const needle = String(cmd.fact || '').toLowerCase().trim();
        cardsData.memories = (cardsData.memories || []).filter(
          (m) => !((cmd.id && m.id === cmd.id) || (needle && String(m.fact || '').toLowerCase().includes(needle)))
        );
        savePreviewCards();
        return;
      }
    }

    if (t === 'open_page' && typeof cmd.page === 'number') {
      goToPage(cmd.page);
      return;
    }
    if (cmd.type === 'app_tool_call' || (cmd.type === 'app_command' && cmd.appId)) {
      const requestId = cmd.requestId || null;
      const appId = String(cmd.appId || '');
      const tool = String(cmd.tool || cmd.command || '');
      const params = cmd.params && typeof cmd.params === 'object' ? cmd.params : {};

      // Built-in card query (used in Studio preview simulator)
      if (appId.startsWith('builtin-')) {
        const res = runPreviewBuiltinQuery(appId, tool, params);
        const pageForBuiltin = appId === 'builtin-quests' ? 1 : appId === 'builtin-alarms' ? 2 : 0;
        goToPage(pageForBuiltin);
        sendToolResultOut(requestId, appId, tool, res, null);
        return;
      }

      // Switch to the app's page and pulse it so Myles sees it react!
      highlightCustomCards([appId]);

      // 1. Built-in card mod handler
      const handlers = voiceCommandListeners.get(appId);
      if (handlers && handlers.size > 0) {
        let lastResult = { ok: true, handled: true };
        for (const fn of handlers) {
          try {
            const ret = await fn(tool, params);
            if (ret !== undefined) lastResult = ret;
          } catch (err) {
            console.error(`Tool error (${appId}:${tool}):`, err);
            sendToolResultOut(requestId, appId, tool, null, err.message);
            return;
          }
        }
        sendToolResultOut(requestId, appId, tool, lastResult, null);
        return;
      }

      // 2. Standalone custom card iframe
      const escaped = CSS.escape(appId);
      const iframe = document.querySelector(`.custom-app-card[data-app-id="${escaped}"] iframe`);
      if (iframe && iframe.contentWindow) {
        iframe.contentWindow.postMessage({ type: 'bobbyToolCall', requestId, appId, tool, command: tool, params }, '*');
        return;
      }

      sendToolResultOut(requestId, appId, tool, null, `App "${appId}" is not mounted or has no tool handler.`);
    }
  }

  function buildAppSrcDoc(app) {
    const safeCss = String(app.css || '');
    const safeHtml = String(app.html || '');
    const safeJs = String(app.js || '').replace(/<\/script>/gi, '<\\/script>');
    const accent = String(app.accent || '#38bdf8');
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Inter:wght@400;600;700&family=JetBrains+Mono:wght@600;700;800&display=swap" rel="stylesheet" />
<style>
  :root {
    --accent: ${accent};
    --app-accent: ${accent};
    --surface: rgba(15, 22, 41, 0.72);
    --border: rgba(148, 163, 184, 0.2);
    --text: #f8fafc;
    --text-dim: #94a3b8;
    --emerald: #34d399;
    --gold: #fbbf24;
    --coral: #fb7185;
    --font-display: "Fredoka", "Inter", system-ui, sans-serif;
    --font-body: "Inter", -apple-system, BlinkMacSystemFont, sans-serif;
    --font-mono: "JetBrains Mono", monospace;
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body {
    margin: 0; padding: 12px 16px; width: 100%; height: 100%;
    background: transparent; color: var(--text);
    font-family: var(--font-body);
    overflow: auto;
  }
  #app-root { width: 100%; height: 100%; }
  button {
    font-family: var(--font-display); cursor: pointer; border-radius: 999px;
    border: 1px solid rgba(148,163,184,0.28); background: rgba(255,255,255,0.06);
    color: var(--text); padding: 9px 16px; font-weight: 700; font-size: 0.9rem;
    transition: transform 0.12s, background 0.15s, border-color 0.15s;
  }
  button:hover { border-color: var(--accent); background: rgba(255,255,255,0.11); }
  button:active { transform: scale(0.96); }
  .dex-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .dex-label { font-family: var(--font-display); font-size: 0.95rem; font-weight: 700; color: var(--text); display: inline-flex; align-items: center; gap: 8px; }
  .dex-sub { font-size: 0.8rem; color: var(--text-dim); }
  .dex-btn { min-height: 40px; padding: 0 16px; border-radius: 999px; }
  .dex-btn-accent {
    background: linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--accent) 72%, #000));
    border-color: color-mix(in srgb, var(--accent) 65%, #fff);
    color: #fff;
    box-shadow: 0 6px 18px color-mix(in srgb, var(--accent) 35%, transparent);
  }
  .dex-switch {
    width: 50px; height: 28px; border-radius: 999px; border: none; background: #334155;
    position: relative; cursor: pointer; flex-shrink: 0; padding: 0; transition: background 0.2s;
  }
  .dex-switch::after {
    content: ""; position: absolute; top: 4px; left: 4px; width: 20px; height: 20px;
    border-radius: 50%; background: #fff; transition: transform 0.2s;
  }
  .dex-switch.on, .dex-switch[aria-checked="true"] { background: var(--emerald); }
  .dex-switch.on::after, .dex-switch[aria-checked="true"]::after { transform: translateX(22px); }
  ${safeCss}
</style>
</head>
<body>
  <div id="app-root">${safeHtml}</div>
  <script>
    window.root = document.getElementById('app-root');
    const __toolHandlers = [];
    const __appId = ${JSON.stringify(app.id || 'x')};
    window.addEventListener('message', async function(ev) {
      if (!ev.data || (ev.data.type !== 'bobbyToolCall' && ev.data.type !== 'bobbyVoiceCommand')) return;
      const toolName = ev.data.tool || ev.data.command;
      const params = ev.data.params || {};
      const requestId = ev.data.requestId || null;
      let lastResult = { ok: true, handled: __toolHandlers.length > 0 };
      let errMsg = null;
      for (const fn of __toolHandlers) {
        try {
          const ret = await fn(toolName, params);
          if (ret !== undefined) lastResult = ret;
        } catch (err) {
          errMsg = err && err.message ? err.message : String(err);
        }
      }
      if (requestId) {
        window.parent.postMessage({ type: 'bobbyInnerToolResult', requestId, appId: __appId, tool: toolName, result: lastResult, error: errMsg }, '*');
      }
    });
    window.api = {
      accent: ${JSON.stringify(accent)},
      save(key, val) { try { localStorage.setItem('bobby_app_' + __appId + '_' + key, JSON.stringify(val)); } catch(e) {} },
      load(key, fallback) { try { const v = localStorage.getItem('bobby_app_' + __appId + '_' + key); return v !== null ? JSON.parse(v) : fallback; } catch(e) { return fallback; } },
      reportState(state) { window.parent.postMessage({ type: 'bobbyInnerAppState', appId: __appId, state: state || {} }, '*'); },
      onToolCall(fn) { if (typeof fn === 'function') __toolHandlers.push(fn); },
      onVoiceCommand(fn) { if (typeof fn === 'function') __toolHandlers.push(fn); }
    };
    window.addEventListener('error', function(ev) {
      var box = document.createElement('div');
      box.style.cssText = 'margin-top:8px;padding:8px 10px;border-radius:10px;background:rgba(244,63,94,0.18);border:1px solid rgba(244,63,94,0.5);color:#fda4af;font-family:monospace;font-size:12px;';
      box.textContent = 'App Error: ' + (ev.message || 'Unknown script error');
      document.body.appendChild(box);
    });
  <\/script>
  <script>
    ${safeJs}
  <\/script>
</body>
</html>`;
  }

  const IS_EMBEDDED = window.parent && window.parent !== window;

  function highlightCustomCards(highlightIds = []) {
    if (!Array.isArray(highlightIds) || !highlightIds.length) return;
    const matched = [];
    let firstTargetPage = null;

    highlightIds.forEach((id) => {
      const escaped = CSS.escape(String(id));
      const customEl = document.querySelector(`.custom-app-card[data-app-id="${escaped}"]`);
      if (customEl) {
        matched.push(customEl);
        if (firstTargetPage === null) firstTargetPage = 3;
      }
      const modEl = document.querySelector(`.card-mod-item[data-app-id="${escaped}"]`);
      if (modEl) {
        matched.push(modEl);
        const hostCardId = modEl.dataset.hostCard;
        const hostCard = hostCardId ? $(hostCardId) : null;
        if (hostCard && !matched.includes(hostCard)) matched.push(hostCard);
        if (firstTargetPage === null && modEl.dataset.targetPage !== undefined) {
          firstTargetPage = Number(modEl.dataset.targetPage);
        }
      }
    });

    if (firstTargetPage !== null) {
      goToPage(firstTargetPage);
    }
    if (!matched.length) return;

    // Scroll smoothly to the first touched custom card (built-in page cards are already full-frame)
    const firstScrollable = matched.find((el) => el.classList.contains('custom-app-card'));
    if (firstScrollable) {
      setTimeout(() => {
        firstScrollable.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }, 120);
    }

    // Pulse all touched cards for ~2.8 seconds
    matched.forEach((el) => {
      el.classList.remove('just-updated');
      void el.offsetWidth;
      el.classList.add('just-updated');
      setTimeout(() => el.classList.remove('just-updated'), 2900);
    });
  }

  function mountBuiltInCardMod(app, targetCfg) {
    const slot = $(targetCfg.slotId);
    if (!slot) return;

    const item = document.createElement('div');
    item.className = 'card-mod-item';
    item.dataset.appId = app.id || '';
    item.dataset.hostCard = targetCfg.cardId;
    item.dataset.targetPage = String(targetCfg.page);
    item.style.setProperty('--app-accent', app.accent || '#38bdf8');
    // Keep interactive controls inside a mod from triggering parent card clicks
    item.addEventListener('click', (e) => e.stopPropagation());

    if (IS_EMBEDDED) {
      const bar = document.createElement('div');
      bar.className = 'card-mod-bar';
      bar.innerHTML = `
        <div class="card-mod-title"><span>${escapeHtml(app.icon || '⚡')}</span><span>${escapeHtml(app.title || 'Card Mod')}</span></div>
        <button class="custom-code-btn" type="button" title="View syntax-highlighted code">&lt;/&gt; Code</button>`;
      bar.querySelector('.custom-code-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        window.parent.postMessage({ type: 'bobbyInspectCard', appId: app.id }, '*');
      });
      item.appendChild(bar);
    }

    const body = document.createElement('div');
    body.className = 'card-mod-body';
    body.id = `mod-root-${app.id || 'x'}`;
    body.innerHTML = String(app.html || '');
    item.appendChild(body);
    slot.appendChild(item);

    if (app.css && String(app.css).trim()) {
      const styleEl = document.createElement('style');
      styleEl.dataset.bobbyMod = app.id || 'mod';
      styleEl.textContent = String(app.css);
      document.head.appendChild(styleEl);
    }

    if (app.js && String(app.js).trim()) {
      const modListeners = [];
      const modApi = {
        accent: app.accent || '#38bdf8',
        save(key, val) {
          try {
            localStorage.setItem(`bobby_app_${app.id || 'x'}_${key}`, JSON.stringify(val));
          } catch (_) {}
        },
        load(key, fallback) {
          try {
            const v = localStorage.getItem(`bobby_app_${app.id || 'x'}_${key}`);
            return v !== null ? JSON.parse(v) : fallback;
          } catch (_) {
            return fallback;
          }
        },
        onClockTick(fn) {
          if (typeof fn === 'function') {
            clockTickListeners.add(fn);
            modListeners.push(fn);
          }
        },
        reportState(state) {
          publishAppState(app.id, state);
        },
        onToolCall(fn) {
          if (typeof fn === 'function' && app.id) {
            if (!voiceCommandListeners.has(app.id)) voiceCommandListeners.set(app.id, new Set());
            voiceCommandListeners.get(app.id).add(fn);
          }
        },
        onVoiceCommand(fn) {
          if (typeof fn === 'function' && app.id) {
            if (!voiceCommandListeners.has(app.id)) voiceCommandListeners.set(app.id, new Set());
            voiceCommandListeners.get(app.id).add(fn);
          }
        },
        onCleanup(fn) {
          if (typeof fn === 'function') modCleanups.push(fn);
        },
      };

      modCleanups.push(() => {
        modListeners.forEach((fn) => clockTickListeners.delete(fn));
        if (app.id) voiceCommandListeners.delete(app.id);
      });

      try {
        const rawJs = String(app.js);
        const declaresRoot = /\b(?:const|let|var)\s+root\b/.test(rawJs);
        const patchedJs = rawJs.replace(/document\.getElementById\(\s*['"]app-root['"]\s*\)/g, '__bobbyRoot');
        const preamble = declaresRoot ? '' : 'const root = __bobbyRoot;\n';
        const runner = new Function('__bobbyRoot', 'api', preamble + patchedJs);
        runner(body, modApi);
      } catch (err) {
        const errDiv = document.createElement('div');
        errDiv.style.cssText = 'margin-top:6px;color:#fda4af;font-family:monospace;font-size:12px;';
        errDiv.textContent = `Mod Error: ${err.message}`;
        body.appendChild(errDiv);
      }
    }
  }

  async function loadCustomApps(highlightIds = []) {
    const grid = $('customAppsGrid');
    if (!grid) return;

    // Clean up previous built-in card mods before re-mounting
    modCleanups.forEach((fn) => {
      try { fn(); } catch (_) {}
    });
    modCleanups = [];
    document.querySelectorAll('style[data-bobby-mod]').forEach((el) => el.remove());
    Object.values(TARGET_MAP).forEach((cfg) => {
      const slot = $(cfg.slotId);
      if (slot) slot.innerHTML = '';
    });

    try {
      const res = await fetch(`./custom_apps.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('No custom apps file');
      const apps = await res.json();
      const allApps = Array.isArray(apps) ? apps : [];

      const builtInMods = [];
      const standaloneApps = [];
      allApps.forEach((app) => {
        if (app.target && TARGET_MAP[app.target]) builtInMods.push(app);
        else standaloneApps.push(app);
      });

      builtInMods.forEach((mod) => mountBuiltInCardMod(mod, TARGET_MAP[mod.target]));

      if (standaloneApps.length === 0) {
        grid.innerHTML = `
          <div class="custom-empty">
            <div style="font-size:2.4rem;">⚡🧩⚡</div>
            <div style="font-family:var(--font-display); font-size:1.3rem; font-weight:800;">Myles's Custom Mini-Apps Deck</div>
            <div style="color:var(--text-dim); max-width:460px; font-size:0.95rem; line-height:1.5;">
              No standalone mini-apps yet! Ask Gemini to build a basketball shot tracker, Pokémon quiz, or soundboard—or ask it to add cool upgrades to your built-in Clock, Quests, or Alarms!
            </div>
          </div>`;
      } else {
        grid.innerHTML = '';
        standaloneApps.forEach((app) => {
          const card = document.createElement('section');
          card.className = `custom-app-card${IS_EMBEDDED ? ' studio-inspectable' : ''}`;
          card.dataset.appId = app.id || '';
          card.style.setProperty('--app-accent', app.accent || '#38bdf8');
          card.innerHTML = `
            <div class="custom-app-head" ${IS_EMBEDDED ? 'title="Click to inspect HTML / CSS / JS code"' : ''}>
              <div class="custom-app-title"><span>${escapeHtml(app.icon || '⚡')}</span><span>${escapeHtml(app.title || 'Custom App')}</span></div>
              ${
                IS_EMBEDDED
                  ? `<button class="custom-code-btn" type="button" data-inspect-app="${escapeHtml(app.id || '')}" title="View syntax-highlighted code">&lt;/&gt; Code</button>`
                  : `<span class="custom-app-badge">CUSTOM APP</span>`
              }
            </div>`;

          if (IS_EMBEDDED) {
            const head = card.querySelector('.custom-app-head');
            head.addEventListener('click', () => {
              grid.querySelectorAll('.custom-app-card.inspect-active').forEach((c) => c.classList.remove('inspect-active'));
              card.classList.add('inspect-active');
              window.parent.postMessage({ type: 'bobbyInspectCard', appId: app.id }, '*');
            });
          }

          const iframe = document.createElement('iframe');
          iframe.className = 'custom-app-frame';
          iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
          iframe.srcdoc = buildAppSrcDoc(app);
          card.appendChild(iframe);
          grid.appendChild(card);
        });
      }

      if (Array.isArray(highlightIds) && highlightIds.length > 0) {
        highlightCustomCards(highlightIds);
      }
    } catch (_) {
      grid.innerHTML = `
        <div class="custom-empty">
          <div style="font-size:2rem;">⚡</div>
          <div style="font-family:var(--font-display); font-size:1.15rem; font-weight:800;">Custom Mini-Apps Ready</div>
          <div style="color:var(--text-dim); font-size:0.9rem;">Prompt Gemini in Slide 15 to create your first custom card!</div>
        </div>`;
    }
  }

  loadCustomApps();

  // Support URL ?page=3 and postMessage commands from Slide 15 Studio
  const urlParams = new URLSearchParams(window.location.search);
  const startPage = urlParams.get('page');
  if (startPage !== null && !Number.isNaN(Number(startPage))) {
    setTimeout(() => goToPage(Number(startPage)), 80);
  }
  window.addEventListener('message', (e) => {
    if (!e.data || typeof e.data !== 'object') return;
    if (e.data.type === 'gotoPage') goToPage(Number(e.data.page));
    if (e.data.type === 'reloadCustomApps') {
      loadCustomApps(e.data.highlightIds || []);
    }
    if (e.data.type === 'highlightCards') {
      highlightCustomCards(e.data.highlightIds || []);
    }
    if (e.data.type === 'clearInspectActive') {
      $('customAppsGrid')?.querySelectorAll('.custom-app-card.inspect-active').forEach((c) => c.classList.remove('inspect-active'));
    }
    if (e.data.type === 'uiCommand') {
      dispatchUiCommand(e.data.data);
    }
    if (e.data.type === 'bobbyInnerAppState' && e.data.appId) {
      publishAppState(e.data.appId, e.data.state || {});
    }
    if (e.data.type === 'bobbyInnerToolResult' && e.data.requestId) {
      sendToolResultOut(e.data.requestId, e.data.appId, e.data.tool, e.data.result, e.data.error);
    }
    if (e.data.type === 'getStudioSnapshot' && IS_EMBEDDED) {
      window.parent.postMessage({ type: 'bobbyStudioSnapshot', cards: cardsData, appStates: reportedAppStates }, '*');
    }
    if (e.data.type === 'studioState') {
      if (e.data.state === 'IDLE') studioDrivingAudio = false;
      else studioDrivingAudio = true;
      setVisualState(e.data.state, e.data.subtitle || '', e.data.muted);
    }
    if (e.data.type === 'studioAudioLevel') {
      studioDrivingAudio = true;
      audioLevel = Number(e.data.level || 0);
    }
    if (e.data.type === 'studioResponse' && e.data.entry) {
      renderResponseSummary(e.data.entry, true);
    }
    if (e.data.type === 'factoryResetSimulator') {
      factoryResetSimulator();
    }
  });

  function factoryResetSimulator() {
    if (!IS_PREVIEW) return;
    try {
      localStorage.removeItem(SIM_CARDS_STORAGE_KEY);
      localStorage.removeItem('bobby_hud_night');
      localStorage.removeItem('bobby_hud_theme');
      const toRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('bobby_app_')) toRemove.push(k);
      }
      toRemove.forEach((k) => localStorage.removeItem(k));
    } catch (_) {}

    cardsData = JSON.parse(JSON.stringify(DEFAULT_PREVIEW_CARDS));
    latestResponse = null;
    triggeredAlarms = new Set();
    triggeredTimers = new Set();
    Object.keys(reportedAppStates).forEach((k) => delete reportedAppStates[k]);
    document.body.classList.remove('night-mode');
    $('nightSwitch')?.classList.remove('on');
    applyTheme('crimson');
    closeOverlay();
    toggleDrawer(false);
    setVisualState('IDLE', '', false);
    renderAllCards();
    loadCustomApps();
    if (IS_EMBEDDED) {
      window.parent.postMessage({ type: 'bobbyStudioFactoryResetDone', cards: cardsData }, '*');
    }
  }

  if (IS_PREVIEW && $('factoryResetSimBtn')) {
    $('factoryResetSimBtn').style.display = 'block';
    $('factoryResetSimBtn').addEventListener('click', () => {
      if (confirm('Factory reset the BOBBY-DEX simulator?\n\nThis clears saved memories, conversation history, timers, homework/reminder edits, and custom app data back to fresh defaults (your API keys and installed apps code are kept safe).')) {
        factoryResetSimulator();
      }
    });
  }

  if (IS_EMBEDDED) {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        window.parent.postMessage({ type: 'bobbyExitFullscreen' }, '*');
      }
    });
  }

  // ===== INIT: PREVIEW SIM vs REAL PI SSE =====
  renderAllCards();

  if (IS_PREVIEW) {
    $('previewFabWrap').classList.add('visible');
    $('previewFab').addEventListener('click', () => $('previewPopover').classList.toggle('open'));
    $('previewPopover').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-demo]');
      if (!btn) return;
      $('previewPopover').classList.remove('open');
      const act = btn.dataset.demo;
      if (act === 'listen') setVisualState('LISTENING', 'Listening... ask Bobby anything!');
      else if (act === 'think') setVisualState('THINKING', '"How does Pikachu generate electricity?"');
      else if (act === 'summary') runDemoSummary();
      else if (act === 'timer') {
        handlePreview('/api/cards/timer', { minutes: 5, label: 'Study Timer' });
        goToPage(0);
      } else if (act === 'idle') {
        appState = 'IDLE';
        closeOverlay();
        setVisualState('IDLE', '');
      }
    });
  } else {
    function connectSSE() {
      const es = new EventSource('./events');
      es.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'init') {
            const d = msg.data || {};
            if (d.wakeWord) {
              wakeWord = d.wakeWord;
              $('wakeHint').textContent = `Say "${wakeWord}" or tap`;
              $('settingsWake').textContent = wakeWord;
            }
            if (d.model) $('settingsModel').textContent = d.model;
            if (d.cards) cardsData = d.cards;
            renderAllCards();
            if (d.latestResponse) renderResponseSummary(d.latestResponse, false);
            setVisualState(d.state, d.subtitle, d.muted);
          } else if (msg.type === 'state') {
            setVisualState(msg.data.state, msg.data.subtitle, msg.data.muted);
          } else if (msg.type === 'level') {
            audioLevel = Number(msg.data.level || 0);
          } else if (msg.type === 'response') {
            renderResponseSummary(msg.data, true);
          } else if (msg.type === 'cards') {
            cardsData = msg.data;
            renderAllCards();
          } else if (msg.type === 'ui_command') {
            dispatchUiCommand(msg.data);
          }
        } catch (_) {}
      };
      es.onerror = () => {
        es.close();
        setTimeout(connectSSE, 2000);
      };
    }
    connectSSE();
  }
})();
