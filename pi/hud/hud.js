(() => {
  const $ = (id) => document.getElementById(id);
  const IS_PREVIEW = window.location.pathname.startsWith('/hud');

  // Only committed interactions cross the frame boundary. Never inspect input values.
  function observeControls(send) {
    for (const type of ['click','change','submit']) document.addEventListener(type, e => {
      if (!e.isTrusted || e.target.closest('#networkPicker')) return;
      if (e.target.closest('#weatherKeys')) return send({event:'tap', control:'weatherKey'});
      const el = e.target.closest('#cornerBrand,#talkCard,button,a,input,form,select,textarea,[role=button],[data-goto]') || e.target;
      const id = el.id || el.dataset.control || (el.dataset.poke && 'chip-'+el.dataset.poke) || (el.dataset.goto ? 'page-'+el.dataset.goto : el.classList[0]) || el.tagName;
      send({ event:type==='click'?'tap':type, input:e.pointerType || (type==='click' && e.detail ? 'pointer':'controls'),
        control:id + (el.parentElement?.children.length>1 && !el.id ? '#'+(1+[...el.parentElement.children].indexOf(el)) : '') });
    }, true);
  }
  function activity(event, fields={}) {
    if (IS_PREVIEW || location.hostname!=='localhost') return;
    const page = Math.round(pager.scrollLeft / Math.max(1,pager.clientWidth));
    const note = $('activityNote');
    fetch('./api/activity',{method:'POST',headers:{'Content-Type':'application/json'},keepalive:true,
      body:JSON.stringify({event,page,...fields})}).then(r=>r.json()).then(data=>{
        note.textContent = data.ok ? 'Family log on' : 'Log unavailable';
      }).catch(()=>{ note.textContent = 'Log unavailable'; });
  }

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
  let activeModalEditId = null;
  let deviceCardsReady = false;
  let ringDeadline;
  const ringContexts = new Set();
  let triggeredAlarms = new Set();
  let triggeredReminders = new Set();
  let triggeredTimers = new Set();
  let snoozedAlarms = []; // [{ alarm, fireTs, snoozeCount }]
  let activeRing = null; // { kind, item, sound, snoozeCount, mathAnswer, title, sub }
  let ringInterval = null;
  let ringAutoLaunchTimer = null;

  const BOBBY_SOUNDS = [
    { id: 'poke_chime', label: '⚡ Poké-Chime' },
    { id: 'start_my_day', label: '☀️ Start My Day (5s Alarm → Routine)', alarmOnly: true },
    { id: 'retro_arcade', label: '🕹️ 8-Bit Arcade' },
    { id: 'laser_alert', label: '🚀 Starship Laser' },
    { id: 'gentle_sunrise', label: '🌅 Gentle Sunrise' },
    { id: 'victory_fanfare', label: '🏆 Victory Fanfare' },
    { id: 'bouncy_marimba', label: '🎵 Bouncy Marimba' },
    { id: 'robot_boop', label: '🤖 Robot Boop' },
    { id: 'mega_toot', label: '💨 Mega Toot' },
  ];

  const SNOOZE_BEHAVIORS = {
    standard: { label: '😴 Standard Snooze', short: 'Standard' },
    escalate: { label: '🔊 Escalating Volume & Tempo', short: 'Escalate' },
    math_challenge: { label: '🧮 Math Challenge to Wake', short: 'Math' },
    no_snooze: { label: '🚀 No Snooze (Instant Wake)', short: 'No Snooze' },
  };

  const MUSIC_STATIONS = [
    { id: 'somafm_groovesalad', name: 'Groove Salad (Chill Morning Lo-Fi)', url: 'https://ice2.somafm.com/groovesalad-128-mp3' },
    { id: 'somafm_secretagent', name: 'Secret Agent (Spy Adventure)', url: 'https://ice5.somafm.com/secretagent-128-mp3' },
    { id: 'somafm_spacestation', name: 'Space Station Soma (Sci-Fi Vibes)', url: 'https://ice2.somafm.com/spacestation-128-mp3' },
    { id: 'somafm_cliqhop', name: 'Cliqhop IDM (Upbeat Electro Beats)', url: 'https://ice5.somafm.com/cliqhop-128-mp3' },
    { id: 'somafm_vaporwaves', name: 'Vaporwaves (Retro 80s/90s Synth)', url: 'https://ice2.somafm.com/vaporwaves-128-mp3' },
    { id: 'somafm_fluid', name: 'Fluid (Instrumental Hip-Hop)', url: 'https://ice2.somafm.com/fluid-128-mp3' },
  ];

  const MORNING_STEP_META = {
    bed_roll: { icon: '🛏️', label: 'Rolling Around in Bed', accent: '#c084fc' },
    music: { icon: '🎵', label: 'Play Music', accent: '#38bdf8' },
    news: { icon: '📰', label: 'Kid-Friendly News', accent: '#34d399' },
    joke: { icon: '😂', label: 'Tell Jokes', accent: '#fbbf24' },
    message: { icon: '💬', label: 'Custom Message', accent: '#fb7185' },
  };

  const DEFAULT_MORNING_ROUTINE = {
    name: "Myles's Morning Sequence",
    music_source: {
      provider: 'radio',
      station_id: 'somafm_groovesalad',
      station_name: 'Groove Salad (Chill Morning Lo-Fi)',
      custom_url: '',
      yt_query: 'Pokemon Lo-Fi morning beats',
    },
    steps: [
      { id: 'st-1', type: 'bed_roll', minutes: 5, label: 'Rolling Around in Bed' },
      { id: 'st-2', type: 'joke', count: 2 },
      { id: 'st-3', type: 'music', minutes: 4, station_id: '' },
      { id: 'st-4', type: 'news', minutes: 3, topics: 'science, space, sports, cool inventions' },
      { id: 'st-5', type: 'message', text: "Let's crush today, Myles! Grab your backpack and let's go!" },
    ],
  };

  const BUILTIN_SLEEP_STORIES = [
    {
      id: 'sleep-starship',
      source: 'builtin',
      icon: '🚀',
      accent: '#818cf8',
      title: 'The Midnight Cloud Starship',
      duration: '~4 min',
      soundscape: 'starship_hum',
      summary: 'Drift gently above the glowing rings of Saturn inside a warm glass-domed starship.',
      segments: [
        { sfx: 'star_sparkle', text: 'Settle deep into your blankets, take one slow, quiet breath in... and let it float all the way out. Tonight, your bed has gently transformed into the observation hammock of the Starlight Voyager, a silent glass-domed starship gliding softly through the calmest sea of stars.' },
        { sfx: 'wind_chime', text: 'Far below the curved glass floor, the golden rings of Saturn turn slowly like rivers of shimmering ice dust. There is no rush, no mission clock, and nowhere to be. Only the warm, steady hum of the stardrive humming beneath the wooden deck.' },
        { sfx: 'star_sparkle', text: 'A tiny lantern robot floats quietly down the hallway, dimming the cabin lights from soft amber to deep twilight blue. Outside the window, a constellation drifts past like silver fireflies resting on dark velvet.' },
        { sfx: 'wind_chime', text: 'Your pillows feel lighter now, as if the ship has switched to low-gravity cloud mode. Every muscle in your shoulders, your hands, and your toes grows warm, heavy, and completely still.' },
        { sfx: 'star_sparkle', text: 'The Voyager sets its autopilot for the Sea of Dreams. The stars keep watch through the glass dome... the engines whisper their gentle lullaby... and you drift peacefully off to sleep.' },
      ],
    },
    {
      id: 'sleep-treehouse',
      source: 'builtin',
      icon: '🌧️',
      accent: '#38bdf8',
      title: 'The Rainy Treehouse in Whispering Woods',
      duration: '~4 min',
      soundscape: 'rain_cabin',
      summary: 'Listen to soft rain tap on a lantern-lit cedar treehouse high in an ancient forest.',
      segments: [
        { sfx: 'soft_thunder', text: 'Close your eyes and listen to the gentle rain beginning to patter across the cedar roof above you. You are tucked inside a warm, secret treehouse built high in the branches of the oldest oak in Whispering Woods.' },
        { sfx: 'wind_chime', text: 'Raindrops slide slowly down the round glass window, catching the cozy golden glow of a tiny paper lantern hanging beside your bunk. Outside, the tall pine needles sway together in a slow, sleepy rhythm.' },
        { sfx: 'soft_thunder', text: 'Far across the misty valley, a very soft rumble rolls past like a sleepy bear turning over in a cave. Inside your loft, the cedar wood smells faintly of cinnamon, pine, and warm blankets.' },
        { sfx: 'wind_chime', text: 'Down on the forest floor, little owls tuck their heads under their wings, and silver mist curls gently around the mossy roots. Everything in the whole woods is slowing down for the night.' },
        { sfx: '', text: 'You pull the quilt up to your chin and listen to the steady, peaceful song of the rain... drop by quiet drop... carrying your thoughts softly into deep, restful dreams.' },
      ],
    },
    {
      id: 'sleep-valley',
      source: 'builtin',
      icon: '⚡',
      accent: '#fbbf24',
      title: 'The Sleepy Electric Valley',
      duration: '~4 min',
      soundscape: 'forest_night',
      summary: 'A quiet twilight walk where glowing fireflies and tiny electric creatures curl up under mossy oaks.',
      segments: [
        { sfx: 'cricket_chirp', text: 'As the sun melts behind the purple hills, the hidden valley grows hushed and cool. Soft golden fireflies rise from the tall clover, blinking slowly like tiny floating stars.' },
        { sfx: 'star_sparkle', text: 'Beside a warm crackling campfire, little electric creatures fold their ears, let out tiny contented yawns, and curl into soft round balls on beds of warm moss. Even their bright sparks dim to a sleepy, gentle glow.' },
        { sfx: 'cricket_chirp', text: 'A cool evening breeze rustles through the willow leaves, carrying the faint scent of wildflowers and pine. In the meadow, a chorus of distant crickets sings a slow, steady evening song.' },
        { sfx: 'wind_chime', text: 'Overhead, the crescent moon climbs slowly across the indigo sky, painting silver ribbons across the quiet creek. Every adventure from today is safely tucked away, and tomorrow can wait.' },
        { sfx: '', text: 'Breathe in slowly... breathe out softly... let your eyelids rest, and drift peacefully alongside the quiet valley until morning.' },
      ],
    },
    {
      id: 'sleep-sub',
      source: 'builtin',
      icon: '🌊',
      accent: '#34d399',
      title: 'The Glass Submarine of Starlight Bay',
      duration: '~4 min',
      soundscape: 'ocean_waves',
      summary: 'Glide quietly beneath midnight waves watching glowing jellyfish and gentle sea turtles drift by.',
      segments: [
        { sfx: 'wave_swell', text: 'Imagine resting in a cozy round bunk inside a silent glass submarine, bobbing gently just beneath the calm midnight surface of Starlight Bay. Above you, soft ocean waves roll back and forth in an endless, soothing rhythm.' },
        { sfx: 'star_sparkle', text: 'Slowly, the submarine sinks a few feet deeper into the velvet blue water. Tiny bioluminescent plankton shimmer like underwater constellations whenever a gentle current drifts past the dome.' },
        { sfx: 'wave_swell', text: 'A giant, peaceful sea turtle glides smoothly over the glass ceiling, moving its flippers in slow, effortless strokes. Behind it, translucent jellyfish glow softly in pale lavender and seafoam green.' },
        { sfx: 'wind_chime', text: 'Inside the cabin, the air is warm and still. With every gentle rise and fall of the ocean tide, your breathing grows slower, deeper, and calmer.' },
        { sfx: 'wave_swell', text: 'The ocean cradles the submarine like a quiet hammock... the glowing bay watches over you... and sleep washes softly over your mind.' },
      ],
    },
    {
      id: 'sleep-web-willows',
      source: 'web',
      icon: '🌿',
      accent: '#34d399',
      title: 'The Wind in the Willows (Ch. 1)',
      duration: '~26 min',
      soundscape: 'rain_cabin',
      summary: 'Classic public-domain LibriVox audiobook reading of "The River Bank" by Kenneth Grahame.',
      audioUrl: 'https://archive.org/download/wind_in_the_willows_solo/wind_willows_01_grahame_64kb.mp3',
    },
    {
      id: 'sleep-web-peterpan',
      source: 'web',
      icon: '✨',
      accent: '#60a5fa',
      title: 'Peter Pan (Ch. 1: Peter Breaks Through)',
      duration: '~22 min',
      soundscape: 'lullaby_music',
      summary: 'Classic public-domain LibriVox bedtime reading of J.M. Barrie’s beloved tale.',
      audioUrl: 'https://archive.org/download/peterpan_1706_librivox/peterpan_01_barrie_64kb.mp3',
    },
  ];

  const DEFAULT_SLEEP_DATA = {
    voice_id: 'nPczCjzI2devNBz1zQrb',
    soundscape: 'rain_cabin',
    after_minutes: 5,
    ambient_volume: 42,
    custom_stories: [],
  };

  const SIM_CARDS_STORAGE_KEY = 'bobby_sim_cards_v1';
  const DEFAULT_PREVIEW_CARDS = {
    alarms: [
      {
        id: 'alm-1',
        time: '07:15',
        label: 'Wake Up for School',
        enabled: true,
        sound: 'poke_chime',
        snooze_minutes: 5,
        max_snoozes: 3,
        snooze_behavior: 'standard',
        run_morning_routine: true,
      },
      {
        id: 'alm-2',
        time: '20:30',
        label: 'Pack Backpack',
        enabled: false,
        sound: 'retro_arcade',
        snooze_minutes: 5,
        max_snoozes: 2,
        snooze_behavior: 'standard',
        run_morning_routine: false,
      },
    ],
    timers: [],
    homework: [
      { id: 'hw-1', title: 'Fractions & Ratios Worksheet', subject: 'Math', due: 'Tomorrow', done: false },
      { id: 'hw-2', title: 'Solar System Slide Deck', subject: 'Science', due: 'Friday', done: false },
    ],
    reminders: [
      { id: 'rem-1', text: 'Test "Hey Bobby" wake word', time_hint: 'Today', alert_time: '', sound: 'bouncy_marimba', done: false },
      { id: 'rem-2', text: 'Bring gym shoes for PE', time_hint: 'Tomorrow AM', alert_time: '', sound: 'robot_boop', done: false },
    ],
    memories: [],
    morning_routine: JSON.parse(JSON.stringify(DEFAULT_MORNING_ROUTINE)),
    sleep_data: JSON.parse(JSON.stringify(DEFAULT_SLEEP_DATA)),
  };

  function normalizeSleepData(raw) {
    const base = JSON.parse(JSON.stringify(DEFAULT_SLEEP_DATA));
    if (!raw || typeof raw !== 'object') return base;
    return {
      voice_id: String(raw.voice_id || base.voice_id),
      soundscape: String(raw.soundscape || base.soundscape),
      after_minutes: Number.isFinite(Number(raw.after_minutes)) ? Number(raw.after_minutes) : base.after_minutes,
      ambient_volume: Number.isFinite(Number(raw.ambient_volume)) ? Number(raw.ambient_volume) : base.ambient_volume,
      custom_stories: Array.isArray(raw.custom_stories) ? raw.custom_stories : [],
    };
  }

  function normalizeMorningRoutine(raw) {
    const base = JSON.parse(JSON.stringify(DEFAULT_MORNING_ROUTINE));
    if (!raw || typeof raw !== 'object') return base;
    return {
      name: String(raw.name || base.name),
      music_source: {
        ...base.music_source,
        ...(raw.music_source && typeof raw.music_source === 'object' ? raw.music_source : {}),
      },
      steps: Array.isArray(raw.steps) ? raw.steps : base.steps,
    };
  }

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
        morning_routine: normalizeMorningRoutine(parsed.morning_routine),
        sleep_data: normalizeSleepData(parsed.sleep_data),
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
    pager.scrollTo({ left: target * pager.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  dots.forEach((dot) => {
    dot.addEventListener('click', () => goToPage(Number(dot.dataset.goto)));
  });

  const SCANNER_ID = 'app-5e873b54';
  let dexRows;
  function scannerVisible() {
    return Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth)) === 5 && !document.hidden;
  }
  function refreshScannerState() {
    const state = reportedAppStates[SCANNER_ID];
    if (state) publishAppState(SCANNER_ID, { ...state, visible:scannerVisible() });
  }
  document.addEventListener('visibilitychange', refreshScannerState);
  if (!IS_PREVIEW && location.hostname==='localhost') {
    $('activityNote').hidden = false;
    observeControls(({event,...fields})=>activity(event,fields));
    activity('view');
    // A swipe is a touch handoff too. Programmatic page changes must stay silent.
    let startX;
    pager.addEventListener('touchstart',e=>{startX=e.touches[0]?.clientX;},{passive:true});
    pager.addEventListener('touchend',e=>{
      if (Math.abs(e.changedTouches[0]?.clientX-startX)>40) activity('change',{input:'swipe',control:'pager'});
    },{passive:true});
  }
  let lastReportedPage = -1;
  let pageReportTimer = null;
  pager.addEventListener('scroll', () => {
    const idx = Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth));
    dots.forEach((d, i) => d.classList.toggle('active', i === idx));
    clearTimeout(pageReportTimer);
    pageReportTimer = setTimeout(() => {
      const settled = Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth));
      refreshScannerState();
      if (settled !== lastReportedPage) {
        activity('page');
        lastReportedPage = settled;
        if (window.parent && window.parent !== window)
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
    if (active || appState === 'THINKING') {
      const boost = appState === 'THINKING' ? 0.3 + Math.sin(tick * 0.12) * 0.2 : Math.min(1, Math.max(0.15, lvl * 1.15));
      document.documentElement.style.setProperty('--halo-boost', boost.toFixed(3));
    }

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
    if (appState === 'IDLE' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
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

  function isNavUiAction(action) {
    const t = String(action?.type || '').toLowerCase();
    return (
      t === 'forget_fact' ||
      t === 'open_app' ||
      t === 'open_page' ||
      t === 'app_command' ||
      t === 'app_tool_call' ||
      t === 'start_morning_routine' ||
      t === 'play_sleep_story'
    );
  }

  let inFollowUp = false;
  function setVisualState(state, subtitle, muted) {
    const follow = state==='LISTENING' && String(subtitle).startsWith('follow:');
    if (state!=='THINKING') inFollowUp = follow;
    const [,mode,seconds] = follow ? subtitle.split(':') : [];
    const hint = {choose:'Say a name or number',confirm:'Say yes or no',answer:'Your turn',
      explore:'Listening for a follow-up',hearing:'Listening…'}[mode];
    if (follow || state==='IDLE' || state==='MUTED') {
      for (const frame of document.querySelectorAll('.custom-app-frame')) {
        frame.contentWindow?.postMessage({type:'bobbyListening',hint:hint || ''},'*');
      }
    }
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
      : state==='MIC_OFFLINE' ? 'RECONNECTING MIC…' : `STANDBY • ${wakeWord.toUpperCase()}`;

    // Auto-duck active music/audio whenever Bobby is listening, thinking, or speaking!
    const voiceBusy = appState === 'LISTENING' || appState === 'THINKING' || appState === 'SPEAKING';
    if (typeof duckBobbyMediaForVoice === 'function') duckBobbyMediaForVoice(voiceBusy);

    // Apple HomePod × Apple Intelligence ambient full-screen pulsing edge halo (always visible on top of any app!)
    const halo = $('bobbyHalo');
    const haloPill = $('bobbyHaloPill');
    const haloLabel = $('bobbyHaloLabel');
    if (halo) {
      halo.classList.remove('active', 'state-LISTENING', 'state-THINKING', 'state-SPEAKING');
      if (voiceBusy) {
        halo.classList.add('active', `state-${appState}`);
      }
      const appCoverOpen = Boolean(
        (typeof morningRunner !== 'undefined' && morningRunner?.active) ||
        (typeof sleepPlayer !== 'undefined' && sleepPlayer?.active)
      );
      if (haloPill && haloLabel) {
        const showPill = appState === 'LISTENING' || appState === 'THINKING';
        haloPill.classList.toggle('visible', showPill && (appCoverOpen || appState === 'LISTENING'));
        haloPill.classList.toggle('follow', Boolean(follow && Number(seconds)));
        haloPill.style.setProperty('--window',(Number(seconds)||0)+'s');
        haloLabel.textContent = hint || (appState === 'LISTENING' ? 'LISTENING… SPEAK NOW' : 'THINKING…');
      }
    }

    if (appState==='MUTED') closeOverlay();
    if (inFollowUp || (scannerVisible() && (appState === 'LISTENING' || appState === 'THINKING'))) {
      closeOverlay();
      return;
    }
    if (appState === 'LISTENING' || appState === 'THINKING' || appState === 'ERROR') {
      clearTimeout(autoDismissTimer);
      $('listenStateTag').textContent = cfg.tag;
      $('listenText').textContent = subtitle || (appState === 'LISTENING' ? 'Ask Bobby anything...' : 'Thinking...');
      $('bigVisor').classList.toggle('thinking', appState === 'THINKING');
      openOverlay('listen');
    } else if (appState === 'SPEAKING') {
      clearTimeout(autoDismissTimer);
      if (subtitle==='private' || (latestResponse && isNavUiAction(latestResponse.action))) {
        closeOverlay();
      } else if (latestResponse) {
        openOverlay('summary');
      } else {
        $('listenStateTag').textContent = cfg.tag;
        $('listenText').textContent = subtitle || 'Speaking...';
        openOverlay('listen');
      }
    } else if (appState === 'IDLE' || appState === 'MIC_OFFLINE') {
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
    if (isNavUiAction(entry.action)) {
      closeOverlay();
    } else if (showOverlayNow) {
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

  $('closeSheetBtn').addEventListener('click', () => {
    if (appState === 'SPEAKING' || appState === 'THINKING') {
      stopRoutineSpeech();
      if (IS_EMBEDDED) window.parent.postMessage({ type: 'bobbyStudioVoiceCancel' }, '*');
    }
    closeOverlay();
  });
  $('dismissListenBtn').addEventListener('click', () => {
    stopRoutineSpeech();
    closeOverlay();
    if (IS_EMBEDDED) {
      window.parent.postMessage({ type: 'bobbyStudioVoiceCancel' }, '*');
    }
  });
  $('toggleFullSpokenBtn').addEventListener('click', () => {
    $('sheetFullText').classList.toggle('open');
  });
  $('followUpBtn').addEventListener('click', () => {
    startVoiceInput();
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
      $('glanceFootLeft').textContent = 'Read more';
      $('glanceFootRight').textContent = '⤢';
      return;
    }

    $('glanceKicker').textContent = "TODAY'S QUESTS";
    const badge = $('glanceBadge');
    const total = dueHw.length + dueRem.length;
    badge.textContent = total ? total + ' OPEN' : 'CLEAR';
    badge.className = 'type-badge type-HOMEWORK';

    if (dueHw.length > 0) {
      const top = dueHw[0];
      $('glanceTitle').textContent = top.title;
      $('glanceSub').textContent = `${top.subject || 'School'} • Due ${top.due || 'Soon'}${dueRem.length ? `  •  Plus ${dueRem.length} reminder${dueRem.length > 1 ? 's' : ''}` : ''}`;
    } else if (dueRem.length > 0) {
      $('glanceTitle').textContent = dueRem[0].text;
      $('glanceSub').textContent = `Reminder • ${dueRem[0].time_hint || 'Today'}`;
    } else {
      $('glanceTitle').textContent = 'All caught up';
      $('glanceSub').textContent = 'Nothing due. Enjoy the time.';
    }
    $('glanceFootLeft').textContent = 'See my quests';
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
          .map((r) => {
            const snd = BOBBY_SOUNDS.find((s) => s.id === (r.sound || 'bouncy_marimba')) || BOBBY_SOUNDS[5];
            return `
          <div class="row-card ${r.done ? 'done' : ''}">
            <button class="poke-check ${r.done ? 'checked' : ''}" data-toggle="reminder:${r.id}" type="button" aria-label="Toggle reminder"></button>
            <div class="row-body">
              <div class="row-title">${escapeHtml(r.text)}</div>
              <div class="row-meta">
                <span>${escapeHtml(r.time_hint || 'Today')}</span>
                ${r.alert_time ? `<span class="meta-tag routine">⏰ ${escapeHtml(r.alert_time)}</span>` : ''}
                <span class="meta-tag sound">${escapeHtml(snd.label)}</span>
              </div>
            </div>
            <button class="row-icon-btn" data-test-sound="${escapeHtml(snd.id)}" type="button" title="Preview reminder sound">🔊</button>
            ${IS_PREVIEW ? `<button class="row-icon-btn" data-test-reminder="${r.id}" type="button" title="Test full reminder alert now">🔔</button>` : ''}
            <button class="row-icon-btn" data-edit="reminder:${r.id}" type="button" title="Customize sound & time">✎</button>
            <button class="del-icon" data-del="reminder:${r.id}" type="button">✕</button>
          </div>`;
          })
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
                <div style="display:flex; align-items:center; gap:6px;">
                  ${IS_PREVIEW ? `<button class="sim-test-pill" data-finish-timer="${t.id}" type="button" title="Skip countdown and ring timer now">⚡ Ring Now</button>` : ''}
                  <button class="del-icon" data-del="timer:${t.id}" type="button" title="Cancel timer">✕</button>
                </div>
              </div>`;
          })
          .join('')
      : '<div class="empty-state">No running timers.<br/>Say "Hey Bobby, set a 10 minute timer" or tap above.</div>';

    // Page 3: Alarms (including any currently snoozed alarms with fast-forward Test button!)
    const alarms = cardsData.alarms || [];
    const activeSnoozes = snoozedAlarms.filter((s) => s.fireTs > nowSec);
    const snoozeHtml = activeSnoozes
      .map((s) => {
        const rem = Math.max(0, Math.ceil(s.fireTs - nowSec));
        const mm = String(Math.floor(rem / 60)).padStart(2, '0');
        const ss = String(rem % 60).padStart(2, '0');
        return `
          <div class="snooze-active-card">
            <div style="min-width:0;">
              <div style="font-size:0.78rem; color:#e9d5ff; font-weight:800;">😴 SNOOZED #${s.snoozeCount} • ${escapeHtml(s.alarm.label || 'Alarm')}</div>
              <div class="snooze-countdown-val" data-fire-ts="${s.fireTs}" style="font-family:var(--font-mono); font-size:1.15rem; font-weight:800; color:#fff;">${mm}:${ss}</div>
            </div>
            <div style="display:flex; align-items:center; gap:5px; flex-shrink:0;">
              ${IS_PREVIEW ? `<button class="sim-test-pill" data-fire-snooze="${s.alarm.id}" type="button" title="Skip snooze wait and re-ring now">⚡ Ring Now</button>` : ''}
              <button class="del-icon" data-cancel-snooze="${s.alarm.id}" type="button" title="Cancel snooze">✕</button>
            </div>
          </div>`;
      })
      .join('');

    $('almCount').textContent = `${activeAlarms.length} ON`;
    $('alarmsList').innerHTML =
      snoozeHtml +
      (alarms.length
        ? alarms
            .map((a) => {
              const snd = BOBBY_SOUNDS.find((s) => s.id === (a.sound || 'poke_chime')) || BOBBY_SOUNDS[0];
              const beh = a.snooze_behavior || 'standard';
              const snMins = typeof a.snooze_minutes === 'number' ? a.snooze_minutes : 5;
              const maxSn = typeof a.max_snoozes === 'number' ? a.max_snoozes : 3;
              const snoozeTxt =
                beh === 'no_snooze' || snMins <= 0
                  ? '🚀 No Snooze'
                  : `${beh === 'math_challenge' ? '🧮 Math' : beh === 'escalate' ? '🔊 Escalate' : '😴'} ${snMins}m${maxSn > 0 ? ` ×${maxSn}` : ' ∞'}`;
              return `
            <div class="row-card">
              <div class="row-body">
                <div class="alarm-big">${escapeHtml(a.time)}</div>
                <div class="row-meta">${escapeHtml(a.label)}</div>
                <div class="row-tags">
                  <span class="meta-tag sound">${escapeHtml(snd.label)}</span>
                  <span class="meta-tag snooze">${escapeHtml(snoozeTxt)}</span>
                  ${a.run_morning_routine ? '<span class="meta-tag routine">☀️ Start My Day</span>' : ''}
                </div>
              </div>
              ${IS_PREVIEW ? `<button class="sim-test-pill" data-test-alarm="${a.id}" type="button" title="Ring this alarm right now to test sound & snooze">🔔 Test</button>` : `<button class="row-icon-btn" data-test-alarm="${a.id}" type="button" title="Test this alarm & snooze">🔔</button>`}
              <button class="row-icon-btn" data-edit="alarm:${a.id}" type="button" title="Edit sound & snooze">✎</button>
              <button class="switch ${a.enabled ? 'on' : ''}" data-toggle="alarm:${a.id}" type="button" aria-label="Toggle alarm"></button>
              <button class="del-icon" data-del="alarm:${a.id}" type="button">✕</button>
            </div>`;
            })
            .join('')
        : '<div class="empty-state">No alarms set yet.</div>');

    renderMorningRoutine();
    renderSleepStories();
    updateLiveTimerPill();
    updateSnoozeStatusPill();
    savePreviewCards();
  }

  function updateSnoozeStatusPill() {
    const pill = $('snoozeStatusPill');
    if (!pill) return;
    const nowSec = Date.now() / 1000;
    const active = snoozedAlarms.filter((s) => s.fireTs > nowSec).sort((a, b) => a.fireTs - b.fireTs);
    if (!active.length) {
      pill.style.display = 'none';
      return;
    }
    const next = active[0];
    const rem = Math.max(0, Math.ceil(next.fireTs - nowSec));
    const mm = String(Math.floor(rem / 60)).padStart(2, '0');
    const ss = String(rem % 60).padStart(2, '0');
    $('snoozeStatusText').textContent = `Snoozed (${next.alarm.label || 'Alarm'}) ${mm}:${ss}`;
    pill.style.display = 'inline-flex';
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
  $('snoozeStatusPill')?.addEventListener('click', () => goToPage(2));
  $('startDayHomePill')?.addEventListener('click', () => goToPage(3));
  $('sleepHomePill')?.addEventListener('click', () => goToPage(4));

  // Delegate clicks on Pages 2, 3 & 4
  pager.addEventListener('click', (e) => {
    const qTimer = e.target.closest('[data-quick-timer]');
    if (qTimer) {
      const m = Number(qTimer.dataset.quickTimer);
      apiPost('/api/cards/timer', { minutes: m, label: `${m}m Timer` });
      return;
    }
    const testSound = e.target.closest('[data-test-sound]');
    if (testSound) {
      playSoundEffect(testSound.dataset.testSound);
      return;
    }
    const testAlarm = e.target.closest('[data-test-alarm]');
    if (testAlarm) {
      const alm = (cardsData.alarms || []).find((a) => a.id === testAlarm.dataset.testAlarm);
      if (alm) triggerAlarmRing(alm, 0);
      return;
    }
    const testRem = e.target.closest('[data-test-reminder]');
    if (testRem) {
      const rem = (cardsData.reminders || []).find((r) => r.id === testRem.dataset.testReminder);
      if (rem) triggerReminderRing(rem);
      return;
    }
    const finishTimer = e.target.closest('[data-finish-timer]');
    if (finishTimer) {
      const tmr = (cardsData.timers || []).find((t) => t.id === finishTimer.dataset.finishTimer);
      if (tmr) {
        triggeredTimers.add(tmr.id);
        triggerRing('TIMER COMPLETE', tmr.label || 'Bobby-Dex Timer', { kind: 'timer', sound: tmr.sound || 'poke_chime' });
        apiPost('/api/cards/delete', { kind: 'timer', id: tmr.id });
      }
      return;
    }
    const fireSnooze = e.target.closest('[data-fire-snooze]');
    if (fireSnooze) {
      const id = fireSnooze.dataset.fireSnooze;
      const entry = snoozedAlarms.find((s) => s.alarm.id === id);
      if (entry) {
        snoozedAlarms = snoozedAlarms.filter((s) => s.alarm.id !== id);
        renderAllCards();
        triggerAlarmRing(entry.alarm, entry.snoozeCount);
      }
      return;
    }
    const cancelSnooze = e.target.closest('[data-cancel-snooze]');
    if (cancelSnooze) {
      const id = cancelSnooze.dataset.cancelSnooze;
      snoozedAlarms = snoozedAlarms.filter((s) => s.alarm.id !== id);
      renderAllCards();
      return;
    }
    const editBtn = e.target.closest('[data-edit]');
    if (editBtn) {
      const [kind, id] = editBtn.dataset.edit.split(':');
      if (kind === 'alarm') {
        const alm = (cardsData.alarms || []).find((a) => a.id === id);
        if (alm) openComplexModal('alarm', alm);
      } else if (kind === 'reminder') {
        const rem = (cardsData.reminders || []).find((r) => r.id === id);
        if (rem) openComplexModal('reminder', rem);
      } else if (kind === 'morning') {
        const step = (cardsData.morning_routine?.steps || []).find((s) => s.id === id);
        if (step) openComplexModal('morning_step', step);
      }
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
      return;
    }
    const addMorning = e.target.closest('[data-add-morning]');
    if (addMorning) {
      openComplexModal('morning_step', { type: addMorning.dataset.addMorning, _isNew: true });
      return;
    }
    const moveMorning = e.target.closest('[data-morning-move]');
    if (moveMorning) {
      const [id, dir] = moveMorning.dataset.morningMove.split(':');
      moveMorningStep(id, dir === 'up' ? -1 : 1);
      return;
    }
    const dupMorning = e.target.closest('[data-morning-dup]');
    if (dupMorning) {
      duplicateMorningStep(dupMorning.dataset.morningDup);
      return;
    }
    const delMorning = e.target.closest('[data-morning-del]');
    if (delMorning) {
      deleteMorningStep(delMorning.dataset.morningDel);
      return;
    }
    const playSleep = e.target.closest('[data-play-sleep]');
    if (playSleep) {
      const story = getAllSleepStories().find((s) => s.id === playSleep.dataset.playSleep);
      if (story) playSleepStory(story);
      return;
    }
    const delSleep = e.target.closest('[data-del-sleep]');
    if (delSleep) {
      deleteCustomSleepStory(delSleep.dataset.delSleep);
      return;
    }
    const sleepIdea = e.target.closest('[data-sleep-idea]');
    if (sleepIdea) {
      if ($('sleepPromptInput')) $('sleepPromptInput').value = sleepIdea.dataset.sleepIdea;
    }
  });

  // ===== COMPLEX INPUT MODAL (Homework, Reminder, Alarm, Start My Day Step) =====
  function buildSoundOptionsHtml(selectedId, forAlarm = false) {
    return BOBBY_SOUNDS.filter((s) => forAlarm || !s.alarmOnly)
      .map((s) => `<option value="${escapeHtml(s.id)}"${s.id === selectedId ? ' selected' : ''}>${escapeHtml(s.label)}</option>`)
      .join('');
  }

  function openComplexModal(kind, editItem = null) {
    activeModalKind = kind;
    activeModalEditId = editItem && !editItem._isNew ? editItem.id : null;
    const fields = $('modalFields');
    if (kind === 'homework') {
      $('modalTitle').textContent = 'Add Homework Quest';
      fields.innerHTML = `
        <input name="title" placeholder="Assignment name (e.g. Chapter 4 Lab)" required />
        <input name="subject" placeholder="Subject (Math, Science, ELA...)" />
        <input name="due" placeholder="Due date (Tomorrow, Friday...)" />`;
    } else if (kind === 'reminder') {
      const r = editItem || {};
      const selSound = r.sound || 'bouncy_marimba';
      $('modalTitle').textContent = activeModalEditId ? 'Customize Reminder' : 'Add Reminder';
      fields.innerHTML = `
        <div>
          <label class="modal-field-label">Reminder Text</label>
          <input name="text" value="${escapeHtml(r.text || '')}" placeholder="What should Bobby remind you?" required />
        </div>
        <div class="modal-row-2">
          <div>
            <label class="modal-field-label">When (Label)</label>
            <input name="time_hint" value="${escapeHtml(r.time_hint || 'Today')}" placeholder="Today, Tonight..." />
          </div>
          <div>
            <label class="modal-field-label">Alert Time (Optional)</label>
            <input name="alert_time" type="time" value="${escapeHtml(r.alert_time || '')}" />
          </div>
        </div>
        <div>
          <label class="modal-field-label">Custom Alert Sound</label>
          <div class="modal-sound-row">
            <select name="sound" id="modalSoundSelect">${buildSoundOptionsHtml(selSound)}</select>
            <button type="button" class="modal-sound-preview" id="modalSoundPreviewBtn">🔊 Test</button>
          </div>
        </div>`;
    } else if (kind === 'alarm') {
      const a = editItem || {};
      const selSound = a.sound || 'poke_chime';
      const snMins = typeof a.snooze_minutes === 'number' ? a.snooze_minutes : 5;
      const maxSn = typeof a.max_snoozes === 'number' ? a.max_snoozes : 3;
      const beh = a.snooze_behavior || 'standard';
      $('modalTitle').textContent = activeModalEditId ? 'Customize Alarm' : 'Set New Alarm';
      fields.innerHTML = `
        <div class="modal-row-2">
          <div>
            <label class="modal-field-label">Alarm Time</label>
            <input name="time" type="time" value="${escapeHtml(a.time || '07:30')}" required />
          </div>
          <div>
            <label class="modal-field-label">Label</label>
            <input name="label" value="${escapeHtml(a.label || '')}" placeholder="e.g. School Wake Up" required />
          </div>
        </div>
        <div>
          <label class="modal-field-label">Alarm Sound</label>
          <div class="modal-sound-row">
            <select name="sound" id="modalSoundSelect">${buildSoundOptionsHtml(selSound, true)}</select>
            <button type="button" class="modal-sound-preview" id="modalSoundPreviewBtn">🔊 Test</button>
          </div>
        </div>
        <div class="modal-row-2">
          <div>
            <label class="modal-field-label">Snooze Duration</label>
            <select name="snooze_minutes">
              ${[0, 3, 5, 9, 10, 15]
                .map((m) => `<option value="${m}"${snMins === m ? ' selected' : ''}>${m === 0 ? 'No Snooze (0m)' : `${m} minutes`}</option>`)
                .join('')}
            </select>
          </div>
          <div>
            <label class="modal-field-label">Max Snoozes</label>
            <select name="max_snoozes">
              ${[1, 2, 3, 5, 0]
                .map((c) => `<option value="${c}"${maxSn === c ? ' selected' : ''}>${c === 0 ? 'Unlimited (∞)' : `${c} time${c > 1 ? 's' : ''}`}</option>`)
                .join('')}
            </select>
          </div>
        </div>
        <div>
          <label class="modal-field-label">Snooze Behavior</label>
          <select name="snooze_behavior">
            ${Object.entries(SNOOZE_BEHAVIORS)
              .map(([k, v]) => `<option value="${k}"${beh === k ? ' selected' : ''}>${escapeHtml(v.label)}</option>`)
              .join('')}
          </select>
        </div>
        <label class="modal-check-row">
          <input type="checkbox" name="run_morning_routine"${a.run_morning_routine ? ' checked' : ''} />
          <span>☀️ Auto-launch <strong>Start My Day</strong> routine when dismissed</span>
        </label>`;
    } else if (kind === 'morning_step') {
      const s = editItem || { type: 'bed_roll' };
      const stType = s.type || 'bed_roll';
      const meta = MORNING_STEP_META[stType] || MORNING_STEP_META.bed_roll;
      $('modalTitle').textContent = `${meta.icon} ${activeModalEditId ? 'Edit' : 'Add'} ${meta.label}`;
      let extraHtml = '';
      if (stType === 'bed_roll') {
        extraHtml = `
          <div>
            <label class="modal-field-label">Rolling Around Duration (minutes)</label>
            <input name="minutes" type="number" min="0.5" max="45" step="0.5" value="${s.minutes ?? 5}" required />
          </div>
          <div>
            <label class="modal-field-label">Custom Step Title (optional)</label>
            <input name="label" value="${escapeHtml(s.label || 'Rolling Around in Bed')}" placeholder="Cozy blanket time" />
          </div>`;
      } else if (stType === 'music') {
        const stationOpts = [
          `<option value="">Use Default Station (${escapeHtml(getActiveMusicLabel())})</option>`,
          ...MUSIC_STATIONS.map((st) => `<option value="${st.id}"${s.station_id === st.id ? ' selected' : ''}>📻 ${escapeHtml(st.name)}</option>`),
          `<option value="lofi_synth"${s.station_id === 'lofi_synth' ? ' selected' : ''}>🎹 Offline Lo-Fi Synth</option>`,
        ].join('');
        extraHtml = `
          <div>
            <label class="modal-field-label">Music Duration (minutes)</label>
            <input name="minutes" type="number" min="0.5" max="60" step="0.5" value="${s.minutes ?? 5}" required />
          </div>
          <div>
            <label class="modal-field-label">Station / Source for This Step</label>
            <select name="station_id">${stationOpts}</select>
          </div>
          <div>
            <label class="modal-field-label">Optional YouTube Music Search (if yt-dlp installed)</label>
            <input name="yt_query" value="${escapeHtml(s.yt_query || '')}" placeholder="e.g. Pokemon Lo-Fi beats, Mario Kart music..." />
          </div>`;
      } else if (stType === 'news') {
        extraHtml = `
          <div>
            <label class="modal-field-label">News Briefing Duration (minutes)</label>
            <input name="minutes" type="number" min="1" max="15" step="0.5" value="${s.minutes ?? 5}" required />
          </div>
          <div>
            <label class="modal-field-label">Kid-Friendly News Topics</label>
            <input name="topics" value="${escapeHtml(s.topics || 'science, space, sports, cool inventions')}" placeholder="science, space, animals, sports..." />
          </div>`;
      } else if (stType === 'joke') {
        extraHtml = `
          <div>
            <label class="modal-field-label">How Many Jokes?</label>
            <input name="count" type="number" min="1" max="5" step="1" value="${s.count ?? 2}" required />
          </div>
          <div>
            <label class="modal-field-label">Joke Theme / Style (optional)</label>
            <input name="style" value="${escapeHtml(s.style || '')}" placeholder="e.g. Pokémon puns, clean fart jokes, robot jokes..." />
          </div>`;
      } else if (stType === 'message') {
        extraHtml = `
          <div>
            <label class="modal-field-label">Custom Message Bobby Will Say Aloud</label>
            <textarea name="text" required placeholder="e.g. You got this Myles! Don't forget your basketball jersey!">${escapeHtml(s.text || '')}</textarea>
          </div>`;
      }
      fields.innerHTML = `<input type="hidden" name="step_type" value="${escapeHtml(stType)}" />${extraHtml}`;
    }
    $('modalBackdrop').classList.add('open');

    const previewBtn = $('modalSoundPreviewBtn');
    if (previewBtn) {
      previewBtn.addEventListener('click', () => {
        const sel = $('modalSoundSelect');
        if (sel) playSoundEffect(sel.value);
      });
    }
  }

  function closeComplexModal() {
    activeModalKind = null;
    activeModalEditId = null;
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
      const payload = {
        text: String(fd.get('text') || '').trim(),
        time_hint: String(fd.get('time_hint') || 'Today').trim(),
        alert_time: String(fd.get('alert_time') || '').trim(),
        sound: String(fd.get('sound') || 'bouncy_marimba'),
      };
      if (activeModalEditId) {
        apiPost('/api/cards/reminder/update', { id: activeModalEditId, ...payload });
      } else {
        apiPost('/api/cards/reminder', payload);
      }
    } else if (activeModalKind === 'alarm') {
      const beh = String(fd.get('snooze_behavior') || 'standard');
      const snMins = beh === 'no_snooze' ? 0 : Math.max(0, Number(fd.get('snooze_minutes') || 0));
      const payload = {
        time: String(fd.get('time') || '07:30'),
        label: String(fd.get('label') || 'Alarm').trim(),
        sound: String(fd.get('sound') || 'poke_chime'),
        snooze_minutes: snMins,
        max_snoozes: Math.max(0, Number(fd.get('max_snoozes') || 0)),
        snooze_behavior: beh,
        run_morning_routine: fd.get('run_morning_routine') === 'on',
      };
      if (activeModalEditId) {
        apiPost('/api/cards/alarm/update', { id: activeModalEditId, ...payload });
      } else {
        apiPost('/api/cards/alarm', payload);
      }
    } else if (activeModalKind === 'morning_step') {
      const stType = String(fd.get('step_type') || 'bed_roll');
      const stepObj = { id: activeModalEditId || `st-${Date.now().toString(36)}`, type: stType };
      if (stType === 'bed_roll') {
        stepObj.minutes = Math.max(0.5, Number(fd.get('minutes') || 5));
        stepObj.label = String(fd.get('label') || 'Rolling Around in Bed').trim();
      } else if (stType === 'music') {
        stepObj.minutes = Math.max(0.5, Number(fd.get('minutes') || 5));
        stepObj.station_id = String(fd.get('station_id') || '');
        stepObj.yt_query = String(fd.get('yt_query') || '').trim();
      } else if (stType === 'news') {
        stepObj.minutes = Math.max(1, Number(fd.get('minutes') || 5));
        stepObj.topics = String(fd.get('topics') || 'science, space, sports, cool inventions').trim();
      } else if (stType === 'joke') {
        stepObj.count = Math.max(1, Math.min(5, Math.round(Number(fd.get('count') || 2))));
        stepObj.style = String(fd.get('style') || '').trim();
      } else if (stType === 'message') {
        stepObj.text = String(fd.get('text') || 'Have an awesome day!').trim();
      }
      upsertMorningStep(stepObj, Boolean(activeModalEditId));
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

  // A local choice sheet. Ringing alarms and the voice halo still take priority.
  let returnFocus = null;
  function closeChoice() {
    if ($('choiceBackdrop').hidden) return;
    $('choiceBackdrop').hidden = true;
    $('choiceActions').replaceChildren();
    returnFocus?.focus({ preventScroll: true });
  }

  function choose(label, title, note, actions) {
    const backdrop = $('choiceBackdrop');
    if (backdrop.hidden) returnFocus = document.activeElement;
    backdrop.hidden = false;
    $('choiceLabel').textContent = label;
    $('choiceTitle').textContent = title;
    $('choiceNote').textContent = note;
    $('choiceActions').replaceChildren(...actions.map(([text, run]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.addEventListener('click', run);
      return button;
    }));
    $('choiceSheet').scrollTop = 0;
    $('choiceClose').focus({ preventScroll: true });
  }
  $('choiceClose').onclick = closeChoice;
  $('choiceBackdrop').onclick = e => { if (e.target === e.currentTarget) closeChoice(); };
  document.addEventListener('keydown', e => {
    if (e.key === 'Tab' && !$('choiceBackdrop').hidden && !activeRing) {
      const buttons = $('choiceSheet').querySelectorAll('button:not(:disabled)');
      const first = buttons[0], last = buttons[buttons.length-1];
      if (document.activeElement === (e.shiftKey ? first : last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
    if (e.key === 'Escape' && !$('choiceBackdrop').hidden) {
      e.stopImmediatePropagation();
      closeChoice();
    }
    if (['Enter', ' '].includes(e.key) && e.target.matches('[role=button][tabindex]')) {
      e.preventDefault();
      e.target.click();
    }
  });

  function showFacts(filter = {}) {
    toggleDrawer(false);
    closeOverlay();
    const facts = cardsData.memories || [];
    const needle = String(filter.fact || '').toLowerCase().trim();
    const matches = facts.filter(m => filter.id ? m.id === filter.id :
      String(m.fact).toLowerCase().includes(needle));
    const actions = matches.map(m => [m.fact, () => {
      choose('Saved facts', 'Forget this fact?', m.fact, [
        ['Keep it', () => showFacts(filter)],
        ['Forget this fact', async e => {
          e.currentTarget.disabled = true;
          let ok = false;
          try { ok = (await apiPost('/api/cards/forget', {id:m.id})).ok; } catch (_) {}
          if (ok) cardsData.memories = (cardsData.memories || []).filter(f => f.id !== m.id);
          if (!$('choiceActions').contains(e.target)) return;
          choose('Saved facts', ok ? 'Fact removed' : 'Couldn’t confirm that change',
            ok ? 'Recent chats are separate.' : 'Check the saved list before trying again.',
            [['See saved facts', () => showFacts()], ['Done', closeChoice]]);
        }],
      ]);
    }]);
    if (filter.id || needle) actions.push(['Show all saved facts', () => showFacts()]);
    choose(IS_PREVIEW ? 'Simulator memory' : 'Device memory', 'What Bobby remembers',
      matches.length ? 'Pick one fact to review. Nothing changes until you confirm.' :
      facts.length ? 'No match. Nothing changed.' : 'No saved facts yet.', actions);
  }
  $('memoryBtn').onclick = () => {
    $('menuFab').focus();
    showFacts();
  };

  // Quiet time lives only on this screen. It never rings or completes homework.
  let quietTick = null;
  let quietUntil = 0;
  function endQuietTime() {
    clearInterval(quietTick);
    quietTick = null;
    $('momentBtn').textContent = 'My moment';
  }
  function startQuietTime(minutes) {
    closeChoice();
    endQuietTime();
    quietUntil = Date.now() + minutes * 60000;
    function tick() {
      const left = Math.ceil((quietUntil - Date.now()) / 1000);
      if (left <= 0) return endQuietTime();
      $('momentBtn').textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2,'0') + ' left';
    }
    quietTick = setInterval(tick, 1000);
    tick();
  }
  const fieldIdeas = [
    'Sketch a creature that lives in the lake on Bobby’s clock. What does it eat?',
    'Make a tiny stadium out of things on your desk. Give the home team a name.',
    'Invent a secret handshake with Papa. Include one sound effect.',
    'Draw the view from inside the little lookout on the clock.',
    'Make a theme song with three sounds you can find in your room.',
    'Design a fourth move for your favorite Pokémon. Try it out on paper.',
  ];
  let lastIdea = '';
  function surprise() {
    const pool = fieldIdeas.filter(idea => idea !== lastIdea);
    lastIdea = pool[Math.floor(Math.random() * pool.length)];
    choose('Off-screen mission', 'Surprise me', lastIdea, [
      ['I’ll try it', closeChoice], ['Another idea', surprise], ['Back', myMoment],
    ]);
  }
  function pickQuest() {
    const tasks = [...cardsData.homework || [], ...cardsData.reminders || []].filter(t => !t.done);
    const actions = tasks.map(t => [t.title || t.text, () =>
      choose('One small step', t.title || t.text, 'Try ten minutes in silence. You decide when it’s done.',
        [['Start 10 minutes', () => startQuietTime(10)], ['Back', pickQuest]])]);
    choose('My moment', 'Pick one quest', tasks.length ? 'What feels doable?' : 'All caught up.',
      [...actions, ['Back', myMoment]]);
  }
  function myMoment() {
    if (quietTick !== null) {
      choose('Quiet time', $('momentBtn').textContent, 'This countdown ends without a sound.',
        [['Keep going', closeChoice], ['End early', () => { endQuietTime(); closeChoice(); }]]);
      return;
    }
    choose('My moment', 'What would help right now?', 'Take five starts a silent break.',
      [['Pick a quest', pickQuest], ['Take five', () => startQuietTime(5)], ['Surprise me', surprise], ['I’m good', closeChoice]]);
  }
  $('momentBtn').onclick = myMoment;

  // The little lookout doubles as a pocket-sized, offline binary drawing lesson.
  const stamp = new Uint8Array([0, 126, 255, 219, 219, 255, 126, 0]);
  function openLookout() {
    const today = new Date();
    const birthday = userProfileConfig.birthday.slice(5) ===
      [today.getMonth()+1, today.getDate()].map(n => String(n).padStart(2, '0')).join('-');
    choose('The lookout  /  8 × 8', birthday ? 'Happy birthday, Myles!' : 'Pixel postcards',
      'Draw something for Papa to guess. Each row is one byte.', []);
    const studio = document.createElement('div');
    studio.className = 'stamp-studio';
    const board = document.createElement('div');
    board.className = 'stamp-board';
    const legend = document.createElement('div');
    const rowCode = document.createElement('output');
    const label = document.createElement('p');
    function paint(row) {
      [...board.children].forEach((button, i) => {
        const y = Math.floor(i / 8);
        button.setAttribute('aria-pressed', String(Boolean(stamp[y] & (128 >> (i % 8)))));
        button.classList.toggle('current', y === row);
      });
      label.textContent = 'Row ' + (row + 1) + ' in binary';
      rowCode.textContent = stamp[row].toString(2).padStart(8, '0');
    }
    for (let i = 0; i < 64; i++) {
      const button = document.createElement('button');
      const y = Math.floor(i / 8);
      const x = i % 8;
      button.type = 'button';
      button.setAttribute('aria-label', 'Row ' + (y+1) + ', column ' + (x+1));
      button.onclick = () => {
        stamp[y] ^= 128 >> x;
        paint(y);
      };
      board.append(button);
    }
    const clear = document.createElement('button');
    clear.textContent = 'Clear drawing';
    let previous;
    clear.onclick = () => {
      if (previous) {
        stamp.set(previous);
        previous = null;
      } else {
        previous = stamp.slice();
        stamp.fill(0);
      }
      clear.textContent = previous ? 'Undo clear' : 'Clear drawing';
      paint(0);
    };
    const hint = document.createElement('p');
    hint.textContent = '1 is lit. 0 is off. Can you draw a heart with matching sides?';
    legend.append(label, rowCode, hint, clear);
    studio.append(board, legend);
    $('choiceActions').append(studio);
    paint(3);
  }
  $('lookoutBtn').onclick = openLookout;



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
    paintSky(new Date());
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

  // Speaker output is independent of wake-word listening and microphone privacy.
  const speaker = $('speakerBtn');
  let speakerMuted = false;
  let speakerReady = false;
  let speakerRequest = 0;
  let noteTimeout;
  function speakerNote(message) {
    clearTimeout(noteTimeout);
    $('speakerNote').textContent = message;
    $('speakerNote').hidden = false;
    noteTimeout = setTimeout(() => { $('speakerNote').hidden = true; }, 4000);
  }

  async function syncSpeaker(change = false) {
    if (speaker.disabled) return;
    const request = ++speakerRequest;
    speaker.disabled = change;
    try {
      const response = await fetch('./api/speaker', {
        signal: AbortSignal.timeout(5000),
        ...(change ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ muted: !speakerMuted }) } : {}),
      });
      const data = await response.json();
      if (!data.ok || typeof data.muted !== 'boolean') throw Error();
      if (request !== speakerRequest) return;
      speakerReady = true;
      speakerMuted = data.muted;
      speaker.classList.toggle('quiet', speakerMuted);
      speaker.querySelector('span').textContent = speakerMuted ? 'Unmute Pi' : 'Mute Pi';
      if (change) speakerNote(speakerMuted ? 'Pi muted, including alarms' : 'Pi sound on');
    } catch {
      if (request !== speakerRequest) return;
      speakerReady = false;
      speaker.querySelector('span').textContent = 'Retry audio';
      if (change) speakerNote('Could not check the Pi speaker. Tap to retry.');
      return;
    } finally {
      if (request === speakerRequest) speaker.disabled = false;
    }
  }

  if (!IS_PREVIEW && location.hostname === 'localhost') {
    $('exitKioskBtn').textContent = 'Exit to desktop · Double-click Open Bobby to return';
    speaker.hidden = false;
    speaker.querySelector('span').textContent = 'Retry audio';
    speaker.addEventListener('click', () => {
      if (activeRing) closeRingOverlay(false);
      syncSpeaker(speakerReady);
    });
    syncSpeaker();
    setInterval(() => syncSpeaker(), 15000);
    window.addEventListener('focus', () => syncSpeaker());
  }

  $('exitKioskBtn').addEventListener('click', () => {
    toggleDrawer(false);
    if (IS_EMBEDDED) {
      window.parent.postMessage({ type: 'bobbyExitFullscreen' }, '*');
      return;
    }
    if (!IS_PREVIEW) {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
      apiPost('/api/exit').catch(() => {});
      setTimeout(() => { try { window.close(); } catch (_) {} }, 150);
    }
  });

  // ===== GLOBAL USER BIRTHDAY, LIVE AGE & CONTENT FILTER CONFIG =====
  const userProfileConfig = {
    birthday: localStorage.getItem('bobby_profile_birthday') || '2015-12-28',
    ageFilter: localStorage.getItem('bobby_profile_ageFilter') || 'strict',
  };

  function getUserAgeYears(dobStr = userProfileConfig.birthday) {
    const m = String(dobStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return 11;
    const now = new Date();
    let age = now.getFullYear() - Number(m[1]);
    const mDiff = now.getMonth() + 1 - Number(m[2]);
    if (mDiff < 0 || (mDiff === 0 && now.getDate() < Number(m[3]))) age -= 1;
    return age >= 0 && age < 120 ? age : 11;
  }

  function syncUserProfileSettingsUi() {
    const age = getUserAgeYears();
    if ($('settingsBirthdayInput')) $('settingsBirthdayInput').value = userProfileConfig.birthday;
    if ($('settingsAgeFilterSelect')) $('settingsAgeFilterSelect').value = userProfileConfig.ageFilter;
    if ($('settingsAgeLabel')) {
      $('settingsAgeLabel').textContent = `Age ${age} • Filter: ${userProfileConfig.ageFilter.toUpperCase()}`;
    }
  }
  syncUserProfileSettingsUi();

  $('settingsBirthdayInput')?.addEventListener('change', (e) => {
    userProfileConfig.birthday = e.target.value || '2015-12-28';
    localStorage.setItem('bobby_profile_birthday', userProfileConfig.birthday);
    syncUserProfileSettingsUi();
    if (IS_EMBEDDED) window.parent.postMessage({ type: 'bobbyProfileConfigChanged', ...userProfileConfig }, '*');
  });
  $('settingsAgeFilterSelect')?.addEventListener('change', (e) => {
    userProfileConfig.ageFilter = e.target.value || 'strict';
    localStorage.setItem('bobby_profile_ageFilter', userProfileConfig.ageFilter);
    syncUserProfileSettingsUi();
    if (IS_EMBEDDED) window.parent.postMessage({ type: 'bobbyProfileConfigChanged', ...userProfileConfig }, '*');
  });

  // ===== PERSISTENT FLOATING MEDIA PLAYER DOCK & UNIFIED AUDIO ENGINE =====
  const bobbyMedia = {
    active: false,
    playing: false,
    loading: false,
    kind: 'music', // 'music' | 'radio' | 'morning' | 'sleep'
    title: '',
    subtitle: '',
    query: '',
    cleanOnly: false,
    provider: 'ytmusic',
    trackIndex: 0,
    url: '',
    audio: null,
    ducked: false,
    lastStream: null,
  };

  let voicePausedMedia = null;

  let previousPlayback;
  function notifyParentMediaActivity() {
    const anyActive = Boolean(
      bobbyMedia.active ||
      bobbyMedia.loading ||
      bobbyMedia.playing ||
      (typeof morningRunner !== 'undefined' && morningRunner?.active) ||
      (typeof sleepPlayer !== 'undefined' && sleepPlayer?.active) ||
      (typeof sleepAmbientEngine !== 'undefined' && sleepAmbientEngine) ||
      (typeof previewMusicAudio !== 'undefined' && previewMusicAudio) ||
      (typeof morningMusicAudio !== 'undefined' && morningMusicAudio) ||
      (typeof lofiSynthNodes !== 'undefined' && lofiSynthNodes) ||
      (typeof wakeAtmosphereNodes !== 'undefined' && wakeAtmosphereNodes) ||
      activeRing
    );
    if (previousPlayback!==anyActive) {
      previousPlayback = anyActive;
      activity('playback',{status:anyActive?'active':'idle'});
    }
    if (!IS_EMBEDDED) return;
    window.parent.postMessage(
      {
        type: 'bobbyMediaActivityChanged',
        active: anyActive,
        musicPlaying: Boolean(
          bobbyMedia.playing ||
          (typeof previewMusicAudio !== 'undefined' && previewMusicAudio && !previewMusicAudio.paused) ||
          (typeof morningMusicAudio !== 'undefined' && morningMusicAudio && !morningMusicAudio.paused) ||
          (typeof lofiSynthNodes !== 'undefined' && lofiSynthNodes)
        ),
        ringing: Boolean(activeRing && (activeRing.kind === 'alarm' || activeRing.kind === 'timer')),
        ringKind: activeRing?.kind || '',
        morningActive: Boolean(typeof morningRunner !== 'undefined' && morningRunner?.active),
        sleepActive: Boolean((typeof sleepPlayer !== 'undefined' && sleepPlayer?.active) || (typeof sleepAmbientEngine !== 'undefined' && sleepAmbientEngine)),
      },
      '*'
    );
  }

  function renderMediaDock() {
    const dock = $('mediaDock');
    if (!dock) return;
    const show = bobbyMedia.active || bobbyMedia.loading || sleepPlayer?.active;
    dock.classList.toggle('visible', Boolean(show));
    const isPlaying = sleepPlayer?.active ? !sleepPlayer.paused : bobbyMedia.playing;
    dock.classList.toggle('paused', !isPlaying && !bobbyMedia.loading);

    if (sleepPlayer?.active && !bobbyMedia.active) {
      $('mediaDockTitle').textContent = sleepPlayer.story?.title || 'Sleep Story';
      $('mediaDockSub').textContent = sleepPlayer.paused ? '🌙 Sleep Story • PAUSED' : '🌙 Sleep Story • PLAYING';
      $('mediaDockToggleBtn').textContent = sleepPlayer.paused ? '▶' : '⏸';
      $('mediaDockNextBtn').style.display = 'grid';
      notifyParentMediaActivity();
      return;
    }

    $('mediaDockTitle').textContent = bobbyMedia.title || 'Bobby Media';
    $('mediaDockSub').textContent = bobbyMedia.loading
      ? '⏳ Loading stream...'
      : `${bobbyMedia.subtitle || '🎵 Music'} • ${bobbyMedia.playing ? 'PLAYING' : 'PAUSED'}`;
    $('mediaDockToggleBtn').textContent = bobbyMedia.playing ? '⏸' : '▶';
    $('mediaDockNextBtn').style.display = bobbyMedia.query ? 'grid' : 'none';
    notifyParentMediaActivity();
  }

  function pauseMediaForVoiceCapture() {
    const snap = {
      bobbyAudio: Boolean(bobbyMedia.audio && !bobbyMedia.audio.paused),
      previewAudio: Boolean(previewMusicAudio && !previewMusicAudio.paused),
      morningAudio: Boolean(morningMusicAudio && !morningMusicAudio.paused),
      sleepAudio: Boolean(sleepNarratorAudio && !sleepNarratorAudio.paused),
      lofi: Boolean(lofiSynthNodes),
      wakeAtm: Boolean(wakeAtmosphereNodes),
      sleepAmb: Boolean(sleepAmbientEngine),
    };
    if (snap.bobbyAudio) try { bobbyMedia.audio.pause(); } catch (_) {}
    if (snap.previewAudio) try { previewMusicAudio.pause(); } catch (_) {}
    if (snap.morningAudio) try { morningMusicAudio.pause(); } catch (_) {}
    if (snap.sleepAudio) try { sleepNarratorAudio.pause(); } catch (_) {}
    if (snap.lofi && lofiSynthNodes?.master) {
      try { lofiSynthNodes.master.gain.setTargetAtTime(0.0001, lofiSynthNodes.ctx.currentTime, 0.03); } catch (_) {}
    }
    if (snap.wakeAtm && wakeAtmosphereNodes?.master) {
      try { wakeAtmosphereNodes.master.gain.setTargetAtTime(0.0001, wakeAtmosphereNodes.ctx.currentTime, 0.03); } catch (_) {}
    }
    if (snap.sleepAmb && sleepAmbientEngine?.master) {
      try { sleepAmbientEngine.master.gain.setTargetAtTime(0.0001, sleepAmbientEngine.ctx.currentTime, 0.03); } catch (_) {}
    }
    if (Object.values(snap).some(Boolean)) {
      voicePausedMedia = snap;
    }
  }

  function resumeMediaAfterVoiceCapture() {
    const snap = voicePausedMedia;
    voicePausedMedia = null;
    if (!snap) return;
    if (snap.bobbyAudio && bobbyMedia.audio && bobbyMedia.active) {
      bobbyMedia.audio.volume = bobbyMedia.ducked ? 0.14 : 0.85;
      bobbyMedia.audio.play().catch(() => {});
    }
    if (snap.previewAudio && previewMusicAudio) {
      previewMusicAudio.play().catch(() => {});
    }
    if (snap.morningAudio && morningMusicAudio && morningRunner.active && !morningRunner.paused) {
      morningMusicAudio.play().catch(() => {});
    }
    if (snap.sleepAudio && sleepNarratorAudio && sleepPlayer.active && !sleepPlayer.paused) {
      sleepNarratorAudio.play().catch(() => {});
    }
    if (snap.lofi && lofiSynthNodes?.master) {
      try { lofiSynthNodes.master.gain.setTargetAtTime(0.22, lofiSynthNodes.ctx.currentTime, 0.15); } catch (_) {}
    }
    if (snap.wakeAtm && wakeAtmosphereNodes?.master) {
      try { wakeAtmosphereNodes.master.gain.setTargetAtTime(0.24, wakeAtmosphereNodes.ctx.currentTime, 0.15); } catch (_) {}
    }
    if (snap.sleepAmb && sleepAmbientEngine?.master) {
      setSleepSoundscapeVolume(getSleepData().ambient_volume ?? 42);
    }
  }

  function stopEverything() {
    closeChoice();
    endQuietTime();
    voicePausedMedia = null;
    stopRoutineSpeech();
    stopStandaloneMediaAudio();
    stopAllMorningMusic();
    if (morningRunner.active) stopMorningRoutine();
    if (sleepPlayer?.active) stopSleepStory();
    sleepAmbientPreviewing = false;
    stopSleepSoundscape(false);
    const ambBtn = $('sleepAmbientPreviewBtn');
    if (ambBtn) {
      ambBtn.classList.remove('playing');
      ambBtn.textContent = '▶ Test Soundscape';
    }
    if (activeRing) closeRingOverlay(false);
    closeOverlay();
    setVisualState('IDLE', '');
    renderMediaDock();
    notifyParentMediaActivity();
  }

  function duckBobbyMediaForVoice(ducked) {
    bobbyMedia.ducked = Boolean(ducked);
    const targetVol = ducked ? 0.14 : 0.85;
    if (bobbyMedia.audio) {
      try { bobbyMedia.audio.volume = targetVol; } catch (_) {}
    }
    if (previewMusicAudio) {
      try { previewMusicAudio.volume = targetVol; } catch (_) {}
    }
    if (morningMusicAudio) {
      try { morningMusicAudio.volume = targetVol; } catch (_) {}
    }
  }

  function getMediaStateSnapshot() {
    if (sleepPlayer?.active && !bobbyMedia.active) {
      return {
        active: true,
        playing: !sleepPlayer.paused,
        kind: 'sleep',
        title: sleepPlayer.story?.title || 'Sleep Story',
        lastStream: bobbyMedia.lastStream,
      };
    }
    return {
      active: bobbyMedia.active,
      playing: bobbyMedia.playing,
      kind: bobbyMedia.kind,
      title: bobbyMedia.title || bobbyMedia.lastStream?.title || '',
      query: bobbyMedia.query || bobbyMedia.lastStream?.query || '',
      ageFilter: userProfileConfig.ageFilter,
      userAge: getUserAgeYears(),
      lastStream: bobbyMedia.lastStream
        ? { title: bobbyMedia.lastStream.title, query: bobbyMedia.lastStream.query, provider: bobbyMedia.lastStream.provider }
        : null,
    };
  }

  let mediaGeneration = 0;
  function stopStandaloneMediaAudio() {
    mediaGeneration++;
    voicePausedMedia = null;
    if (bobbyMedia.audio) {
      try { bobbyMedia.audio.pause(); bobbyMedia.audio.src = ''; } catch (_) {}
      bobbyMedia.audio = null;
    }
    bobbyMedia.active = false;
    bobbyMedia.playing = false;
    bobbyMedia.loading = false;
    renderMediaDock();
  }

  async function playMusicQuery(query, opts = {}) {
    const cleanQ = String(query || '').trim();
    if (!cleanQ) return { ok: false, error: 'Missing song or artist' };
    stopStandaloneMediaAudio();
    const generation = mediaGeneration;
    stopAllMorningMusic();
    if (sleepPlayer?.active) stopSleepStory();

    const cleanOnly = Boolean(opts.cleanOnly || opts.clean_only || userProfileConfig.ageFilter === 'strict');
    const provider = String(opts.provider || 'ytmusic').toLowerCase();
    const trackIndex = Math.max(0, Number(opts.trackIndex || 0));
    const userAge = getUserAgeYears();

    bobbyMedia.loading = true;
    bobbyMedia.active = true;
    bobbyMedia.playing = false;
    bobbyMedia.kind = provider === 'radio' ? 'radio' : 'music';
    bobbyMedia.query = cleanQ;
    bobbyMedia.cleanOnly = cleanOnly;
    bobbyMedia.provider = provider;
    bobbyMedia.trackIndex = trackIndex;
    bobbyMedia.title = cleanQ;
    bobbyMedia.subtitle = provider === 'radio' ? '📻 Live Radio' : '🎵 YouTube Music';
    renderMediaDock();

    try {
      const apiBase = IS_PREVIEW ? '' : '.';
      let streamUrl = '';
      let trackTitle = cleanQ;
      let subtitle = '🎵 YouTube Music';

      if (provider === 'radio') {
        const lower = cleanQ.toLowerCase();
        const preset = MUSIC_STATIONS.find((s) => s.name.toLowerCase().includes(lower) || s.id.includes(lower));
        if (preset) {
          streamUrl = preset.url;
          trackTitle = preset.name;
          subtitle = '📻 SomaFM Radio';
        } else {
          const r = await fetch(`${apiBase}/api/music/stations?q=${encodeURIComponent(cleanQ)}`);
          const d = await r.json();
          if (d.ok && d.stations?.length) {
            const st = d.stations[trackIndex % d.stations.length];
            streamUrl = st.url;
            trackTitle = st.name;
            subtitle = '📻 Live Radio';
          }
        }
      } else {
        const qs = new URLSearchParams({
          q: cleanQ,
          userAge: String(userAge),
          ageFilter: userProfileConfig.ageFilter,
          cleanOnly: cleanOnly ? '1' : '0',
          trackIndex: String(trackIndex),
        });
        const r = await fetch(`${apiBase}/api/music/yt-stream?${qs.toString()}`);
        const d = await r.json();
        if (generation !== mediaGeneration) return { ok: false };
        if (d.blocked) {
          bobbyMedia.loading = false;
          bobbyMedia.active = false;
          renderMediaDock();
          renderResponseSummary(
            {
              entry_num: 99,
              prompt: `Play ${cleanQ}`,
              summary_title: `🛡️ Age Guard Filtered This Track (Age ${userAge})`,
              category: 'CHAT',
              bullets: [
                d.error || 'This track was marked explicit or mature for your age setting.',
                'Try asking for a clean/instrumental version or another awesome artist!',
              ],
              spoken: `Heads up! My Age Guard blocked that track because it's flagged for older listeners. Want a clean or instrumental version instead?`,
              timestamp: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
            },
            true
          );
          return { ok: false, blocked: true, error: d.error };
        }
        if (!d.ok || !d.url) {
          throw new Error(d.error || 'Could not resolve YouTube Music stream');
        }
        streamUrl = d.url;
        trackTitle = d.title || cleanQ;
        subtitle = d.artist ? `🎵 ${d.artist}` : '🎵 YouTube Music';
      }

      if (generation !== mediaGeneration) return { ok: false };
      if (!streamUrl) throw new Error('No playable stream found');

      const audio = new Audio(streamUrl);
      audio.volume = bobbyMedia.ducked ? 0.14 : 0.85;
      bobbyMedia.audio = audio;
      bobbyMedia.url = streamUrl;
      bobbyMedia.title = trackTitle;
      bobbyMedia.subtitle = subtitle;
      bobbyMedia.lastStream = {
        query: cleanQ,
        cleanOnly,
        provider,
        trackIndex,
        title: trackTitle,
        subtitle,
        url: streamUrl,
      };

      audio.onplaying = () => {
        activity('playback',{status:'active',subject:bobbyMedia.title || bobbyMedia.query});
        bobbyMedia.loading = false;
        bobbyMedia.playing = true;
        renderMediaDock();
      };
      audio.onpause = () => {
        if (bobbyMedia.audio === audio) {
          bobbyMedia.playing = false;
          renderMediaDock();
        }
      };
      audio.onended = () => {
        if (bobbyMedia.audio === audio && bobbyMedia.active && bobbyMedia.query && bobbyMedia.provider !== 'radio') {
          stopStandaloneMediaAudio();
        }
      };
      audio.onerror = () => {
        if (bobbyMedia.audio === audio) {
          bobbyMedia.loading = false;
          bobbyMedia.playing = false;
          bobbyMedia.subtitle = '⚠️ Stream ended — tap ▶ or ⏭';
          renderMediaDock();
        }
      };

      renderMediaDock();
      await audio.play();
      if (generation !== mediaGeneration) return { ok: false };
      bobbyMedia.loading = false;
      bobbyMedia.playing = true;
      renderMediaDock();
      return { ok: true, title: trackTitle };
    } catch (err) {
      if (generation !== mediaGeneration) return { ok: false };
      if (err?.name === 'AbortError' || String(err?.message || '').includes('interrupted by a call to pause')) {
        bobbyMedia.loading = false;
        renderMediaDock();
        return { ok: true, pausedForVoice: true };
      }
      bobbyMedia.loading = false;
      bobbyMedia.playing = false;
      bobbyMedia.subtitle = `⚠️ ${String(err.message || 'Playback error').slice(0, 46)}`;
      renderMediaDock();
      return { ok: false, error: err.message };
    }
  }

  function pauseBobbyMedia() {
    voicePausedMedia = null;
    if (sleepPlayer?.active && !sleepPlayer.paused) {
      $('sleepPauseBtn')?.click();
      renderMediaDock();
      return;
    }
    if (bobbyMedia.audio && !bobbyMedia.audio.paused) {
      bobbyMedia.audio.pause();
      bobbyMedia.playing = false;
      renderMediaDock();
    }
    if (previewMusicAudio && !previewMusicAudio.paused) previewMusicAudio.pause();
    if (morningMusicAudio && !morningMusicAudio.paused) morningMusicAudio.pause();
  }

  async function resumeBobbyMedia() {
    voicePausedMedia = null;
    if (sleepPlayer?.active && sleepPlayer.paused) {
      $('sleepPauseBtn')?.click();
      renderMediaDock();
      return;
    }
    if (bobbyMedia.audio) {
      bobbyMedia.active = true;
      await bobbyMedia.audio.play().catch(() => {});
      bobbyMedia.playing = true;
      renderMediaDock();
      return;
    }
    if (bobbyMedia.lastStream?.query) {
      await playMusicQuery(bobbyMedia.lastStream.query, {
        cleanOnly: bobbyMedia.lastStream.cleanOnly,
        provider: bobbyMedia.lastStream.provider,
        trackIndex: bobbyMedia.lastStream.trackIndex,
      });
    }
  }

  async function nextBobbyTrack() {
    if (sleepPlayer?.active && !bobbyMedia.active) {
      $('sleepNextSegBtn')?.click();
      return;
    }
    const base = bobbyMedia.query ? bobbyMedia : bobbyMedia.lastStream;
    if (!base?.query) return;
    await playMusicQuery(base.query, {
      cleanOnly: base.cleanOnly,
      provider: base.provider,
      trackIndex: (Number(base.trackIndex || 0) + 1) % 5,
    });
  }

  function stopBobbyMedia() {
    stopStandaloneMediaAudio();
    stopAllMorningMusic();
    if (sleepPlayer?.active) stopSleepStory();
    renderMediaDock();
  }

  $('mediaDockToggleBtn')?.addEventListener('click', () => {
    if (sleepPlayer?.active && !bobbyMedia.active) {
      $('sleepPauseBtn')?.click();
      renderMediaDock();
      return;
    }
    if (bobbyMedia.playing) pauseBobbyMedia();
    else resumeBobbyMedia();
  });
  $('mediaDockNextBtn')?.addEventListener('click', () => nextBobbyTrack());
  $('mediaDockStopBtn')?.addEventListener('click', () => stopBobbyMedia());

  // ===== 8-SOUND CUSTOM SYNTHESIZER (ALARMS, REMINDERS & TIMERS) =====
  function playSoundEffect(soundId = 'poke_chime', opts = {}) {
    const vol = Math.min(1.8, Math.max(0.25, Number(opts.volume || 1)));
    const tempo = Math.min(1.6, Math.max(0.7, Number(opts.tempo || 1)));
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      if (opts.ring) ringContexts.add(ctx);
      if (ctx.state === 'suspended') ctx.resume();
      const now = ctx.currentTime;

      const playTone = (freq, start, dur, type = 'triangle', gainPeak = 0.2) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now + start / tempo);
        gain.gain.setValueAtTime(0.001, now + start / tempo);
        gain.gain.linearRampToValueAtTime(Math.min(0.45, gainPeak * vol), now + (start + 0.015) / tempo);
        gain.gain.exponentialRampToValueAtTime(0.001, now + (start + dur) / tempo);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + start / tempo);
        osc.stop(now + (start + dur + 0.03) / tempo);
      };

      if (soundId === 'retro_arcade') {
        [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5].forEach((f, i) => playTone(f, i * 0.09, 0.11, 'square', 0.13));
      } else if (soundId === 'laser_alert') {
        for (let i = 0; i < 3; i++) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          const t0 = now + (i * 0.24) / tempo;
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(1100, t0);
          osc.frequency.exponentialRampToValueAtTime(220, t0 + 0.18 / tempo);
          gain.gain.setValueAtTime(Math.min(0.35, 0.16 * vol), t0);
          gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.2 / tempo);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t0);
          osc.stop(t0 + 0.22 / tempo);
        }
      } else if (soundId === 'gentle_sunrise') {
        [392.0, 493.88, 587.33, 783.99].forEach((f, i) => playTone(f, i * 0.22, 0.45, 'sine', 0.17));
      } else if (soundId === 'victory_fanfare') {
        const seq = [
          [523.25, 0, 0.12],
          [523.25, 0.13, 0.12],
          [523.25, 0.26, 0.12],
          [659.25, 0.39, 0.28],
          [587.33, 0.68, 0.16],
          [783.99, 0.85, 0.42],
        ];
        seq.forEach(([f, st, d]) => playTone(f, st, d, 'triangle', 0.2));
      } else if (soundId === 'bouncy_marimba') {
        [659.25, 783.99, 987.77, 1318.5].forEach((f, i) => playTone(f, i * 0.085, 0.16, 'sine', 0.22));
      } else if (soundId === 'robot_boop') {
        [880, 1240, 620, 1480, 990].forEach((f, i) => playTone(f, i * 0.08, 0.09, 'square', 0.11));
      } else if (soundId === 'mega_toot') {
        const dur = 0.65 / tempo;
        const osc = ctx.createOscillator();
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(115, now);
        osc.frequency.exponentialRampToValueAtTime(38, now + dur);
        lfo.frequency.value = 26;
        lfoGain.gain.value = 42;
        lfo.connect(lfoGain);
        lfoGain.connect(osc.frequency);
        filter.type = 'lowpass';
        filter.frequency.value = 460;
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(Math.min(0.45, 0.32 * vol), now + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        lfo.start(now);
        osc.stop(now + dur + 0.04);
        lfo.stop(now + dur + 0.04);
      } else {
        // Default: poke_chime
        const notes = [587.33, 587.33, 587.33, 493.88, 783.99];
        const times = [0, 0.16, 0.32, 0.48, 0.66];
        notes.forEach((f, i) => playTone(f, times[i], 0.2, 'triangle', 0.2));
      }
      setTimeout(() => {
        ringContexts.delete(ctx);
        if (ctx.state !== 'closed') ctx.close().catch(() => {});
      }, 2200);
    } catch (_) {}
  }

  function stopRingSound() {
    clearTimeout(ringDeadline);
    for (const ctx of ringContexts) ctx.close().catch(() => {});
    ringContexts.clear();
    if (ringInterval) {
      clearInterval(ringInterval);
      ringInterval = null;
    }
    if (ringAutoLaunchTimer) {
      clearInterval(ringAutoLaunchTimer);
      ringAutoLaunchTimer = null;
    }
  }

  function closeRingOverlay(launchRoutineIfLinked = false) {
    const prev = activeRing;
    activeRing = null;
    stopRingSound();
    $('ringOverlay').classList.remove('active');
    $('ringMathBox').style.display = 'none';
    $('ringSnoozeBtn').style.display = 'none';
    $('ringDismissBtn').style.display = '';
    if ($('ringVoiceHint')) $('ringVoiceHint').style.display = 'none';
    notifyParentMediaActivity();
    if (!IS_PREVIEW && prev && (prev.kind === 'alarm' || prev.kind === 'timer')) {
      apiPost('/api/ring-state', { ringing: false, kind: prev.kind }).catch(() => {});
    }
    if (launchRoutineIfLinked && prev?.kind === 'alarm' && (prev.item?.run_morning_routine || prev.sound === 'start_my_day')) {
      setTimeout(() => startMorningRoutine(false), 300);
    }
  }

  function buildMathChallenge() {
    const useMult = Math.random() > 0.4;
    const a = useMult ? Math.floor(Math.random() * 7) + 3 : Math.floor(Math.random() * 25) + 12;
    const b = useMult ? Math.floor(Math.random() * 8) + 2 : Math.floor(Math.random() * 19) + 8;
    const answer = useMult ? a * b : a + b;
    const choices = new Set([answer]);
    while (choices.size < 4) {
      const offset = (Math.floor(Math.random() * 9) - 4) || 3;
      const cand = Math.max(1, answer + offset);
      choices.add(cand);
    }
    return {
      prompt: `${a} ${useMult ? '×' : '+'} ${b} = ?`,
      answer,
      choices: Array.from(choices).sort(() => Math.random() - 0.5),
    };
  }

  function triggerRing(title, sub, opts = {}) {
    const sound = opts.sound || 'poke_chime';
    const kind = opts.kind || 'timer';
    const item = opts.item || null;
    const snoozeCount = Number(opts.snoozeCount || 0);
    const sndObj = BOBBY_SOUNDS.find((s) => s.id === sound) || BOBBY_SOUNDS[0];

    activity('alarm',{status:kind});
    activeRing = { kind, item, sound, snoozeCount, title, sub, mathAnswer: null };

    $('ringEmoji').textContent = kind === 'reminder' ? '🔔✨' : kind === 'alarm' ? '⚡⏰⚡' : '⏱️⚡';
    $('ringTitle').textContent = title;
    $('ringSub').textContent = sub;

    const metaEl = $('ringSoundMeta');
    const beh = item?.snooze_behavior || 'standard';
    const snMins = typeof item?.snooze_minutes === 'number' ? item.snooze_minutes : 5;
    const maxSn = typeof item?.max_snoozes === 'number' ? item.max_snoozes : 3;
    const canSnooze = kind === 'alarm' && beh !== 'no_snooze' && snMins > 0 && (maxSn === 0 || snoozeCount < maxSn);

    const isStartMyDaySound = kind === 'alarm' && sound === 'start_my_day';
    const effectiveSound = isStartMyDaySound ? 'poke_chime' : sound;
    const metaParts = [speakerMuted ? 'Pi muted' : isStartMyDaySound ? '☀️ Start My Day (5s Lead-In)' : sndObj.label];
    if (kind === 'alarm' && snoozeCount > 0) metaParts.push(`Snooze #${snoozeCount}`);
    if (kind === 'alarm' && beh === 'escalate') metaParts.push('Escalating!');
    if (kind === 'alarm' && !isStartMyDaySound && item?.run_morning_routine) metaParts.push('Morning routine available');
    metaEl.textContent = metaParts.join(' • ');
    metaEl.style.display = 'inline-block';

    const snoozeBtn = $('ringSnoozeBtn');
    if (canSnooze) {
      snoozeBtn.textContent = `Snooze ${snMins} min`;
      snoozeBtn.style.display = 'inline-block';
    } else {
      snoozeBtn.style.display = 'none';
    }

    const mathBox = $('ringMathBox');
    const dismissBtn = $('ringDismissBtn');
    if (kind === 'alarm' && beh === 'math_challenge' && !isStartMyDaySound) {
      const challenge = buildMathChallenge();
      activeRing.mathAnswer = challenge.answer;
      $('ringMathPrompt').textContent = challenge.prompt;
      $('ringMathChoices').innerHTML = challenge.choices
        .map((c) => `<button class="ring-math-choice" data-math-choice="${c}" type="button">${c}</button>`)
        .join('');
      mathBox.style.display = 'flex';
      dismissBtn.style.display = 'none';
    } else {
      mathBox.style.display = 'none';
      dismissBtn.style.display = kind === 'alarm' && (item?.run_morning_routine || isStartMyDaySound)
        ? 'inline-block' : 'none';
    }

    const voiceHint = $('ringVoiceHint');
    if (voiceHint) {
      if (kind === 'alarm' || kind === 'timer') {
        voiceHint.innerHTML = canSnooze
          ? '🎙️ Just say <strong>"STOP"</strong> or <strong>"SNOOZE"</strong> — no "Hey Bobby" needed!'
          : '🎙️ Just say <strong>"STOP"</strong> — no "Hey Bobby" needed!';
        voiceHint.style.display = 'inline-block';
      } else {
        voiceHint.style.display = 'none';
      }
    }

    $('ringOverlay').classList.add('active');
    notifyParentMediaActivity();
    if (!IS_PREVIEW && (kind === 'alarm' || kind === 'timer')) {
      apiPost('/api/ring-state', { ringing: true, kind }).catch(() => {});
    }

    const vol = beh === 'escalate' ? Math.min(1.8, 1 + snoozeCount * 0.3) : 1;
    const tempo = beh === 'escalate' ? Math.min(1.5, 1 + snoozeCount * 0.14) : 1;
    const intervalMs = beh === 'escalate' ? Math.max(1200, 2400 - snoozeCount * 350) : 2400;

    stopRingSound();
    const chime = () => playSoundEffect(effectiveSound, { volume: vol, tempo, ring: true });
    chime();
    ringInterval = setInterval(chime, intervalMs);
    ringDeadline = setTimeout(() => closeRingOverlay(false), 60000);

    if (isStartMyDaySound && !speakerMuted) {
      let leadLeft = 5;
      metaEl.textContent = `⚡ Default Alarm • Launching Start My Day in ${leadLeft}s...`;
      ringAutoLaunchTimer = setInterval(() => {
        leadLeft -= 1;
        if (!activeRing || activeRing.sound !== 'start_my_day') {
          stopRingSound();
          return;
        }
        if (leadLeft <= 0) {
          closeRingOverlay(true);
        } else {
          metaEl.textContent = `⚡ Default Alarm • Launching Start My Day in ${leadLeft}s...`;
        }
      }, 1000);
    }
  }

  function triggerAlarmRing(alarm, snoozeCount = 0) {
    triggerRing(`ALARM • ${alarm.time}`, alarm.label || 'Wake up!', {
      kind: 'alarm',
      item: alarm,
      sound: alarm.sound || 'poke_chime',
      snoozeCount,
    });
  }

  function triggerReminderRing(rem) {
    triggerRing('🔔 REMINDER', rem.text || 'Bobby-Dex Reminder', {
      kind: 'reminder',
      item: rem,
      sound: rem.sound || 'bouncy_marimba',
    });
  }

  function snoozeActiveAlarm() {
    if (!activeRing || activeRing.kind !== 'alarm' || !activeRing.item) return false;
    const alarm = activeRing.item;
    const beh = alarm.snooze_behavior || 'standard';
    const snMins = typeof alarm.snooze_minutes === 'number' ? alarm.snooze_minutes : 5;
    const maxSn = typeof alarm.max_snoozes === 'number' ? alarm.max_snoozes : 3;
    if (beh === 'no_snooze' || snMins <= 0) return false;
    if (maxSn > 0 && activeRing.snoozeCount >= maxSn) return false;

    const nextCount = activeRing.snoozeCount + 1;
    snoozedAlarms = snoozedAlarms.filter((s) => s.alarm.id !== alarm.id);
    snoozedAlarms.push({
      alarm,
      fireTs: Date.now() / 1000 + snMins * 60,
      snoozeCount: nextCount,
    });
    closeRingOverlay(false);
    renderAllCards();
    return true;
  }

  $('ringSnoozeBtn')?.addEventListener('click', () => snoozeActiveAlarm());
  $('ringStopBtn').addEventListener('click', () => closeRingOverlay(false));
  $('ringDismissBtn')?.addEventListener('click', () => closeRingOverlay(true));
  $('ringMathChoices')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-math-choice]');
    if (!btn || !activeRing) return;
    const val = Number(btn.dataset.mathChoice);
    if (val === activeRing.mathAnswer) {
      playSoundEffect('victory_fanfare');
      closeRingOverlay(true);
    } else {
      btn.classList.remove('wrong');
      void btn.offsetWidth;
      btn.classList.add('wrong');
    }
  });

  // ===== START MY DAY: ROUTINE BUILDER, MUSIC STREAMER & LIVE RUNNER =====
  let radioBrowserResults = [];
  let previewMusicAudio = null;
  let lofiSynthNodes = null;
  let morningMusicAudio = null;
  let morningRunner = {
    active: false,
    paused: false,
    fastMode: false,
    stepIdx: 0,
    steps: [],
    timerInterval: null,
    remainingSec: 0,
    cancelStepFn: null,
    runId: 0,
    stepId: 0,
  };

  function getMorningRoutine() {
    if (!cardsData.morning_routine) {
      cardsData.morning_routine = normalizeMorningRoutine(null);
    }
    return cardsData.morning_routine;
  }

  function saveMorningRoutineToStore(routine) {
    cardsData.morning_routine = normalizeMorningRoutine(routine);
    if (IS_PREVIEW) {
      renderMorningRoutine();
      savePreviewCards();
    } else {
      apiPost('/api/cards/morning', { morning_routine: cardsData.morning_routine }).catch(() => {});
      renderMorningRoutine();
    }
  }

  function getActiveMusicLabel() {
    const src = getMorningRoutine().music_source || {};
    if (src.provider === 'lofi_synth') return 'Offline Lo-Fi Synth';
    if (src.provider === 'ytmusic') return src.yt_query ? `YT: ${src.yt_query}` : 'YouTube Music';
    if (src.provider === 'radiobrowser') return src.station_name || 'Radio Browser Station';
    const found = MUSIC_STATIONS.find((s) => s.id === src.station_id) || MUSIC_STATIONS[0];
    return found.name.split(' (')[0];
  }

  function formatStepSummary(step) {
    if (step.type === 'bed_roll') return `${step.minutes || 5} min cozy wake-up`;
    if (step.type === 'music') {
      const st = MUSIC_STATIONS.find((s) => s.id === step.station_id);
      const srcLabel = step.yt_query
        ? `YT: ${step.yt_query}`
        : step.station_id === 'lofi_synth'
          ? 'Lo-Fi Synth'
          : st
            ? st.name.split(' (')[0]
            : getActiveMusicLabel();
      return `${step.minutes || 5} min • ${srcLabel}`;
    }
    if (step.type === 'news') return `${step.minutes || 5} min • ${step.topics || 'Kid-friendly headlines'}`;
    if (step.type === 'joke') {
      const c = step.count || 1;
      return `${c} joke${c > 1 ? 's' : ''}${step.style ? ` • ${step.style}` : ''}`;
    }
    if (step.type === 'message') return `"${String(step.text || '').slice(0, 56)}${String(step.text || '').length > 56 ? '…' : ''}"`;
    return '';
  }

  function estimateRoutineMinutes(steps) {
    let mins = 0;
    (steps || []).forEach((s) => {
      if (s.type === 'bed_roll' || s.type === 'music' || s.type === 'news') mins += Number(s.minutes || 5);
      else if (s.type === 'joke') mins += Math.max(0.5, Number(s.count || 1) * 0.4);
      else if (s.type === 'message') mins += 0.3;
    });
    return Math.round(mins * 10) / 10;
  }

  function renderMorningRoutine() {
    const listEl = $('morningStepsList');
    if (!listEl) return;
    const routine = getMorningRoutine();
    const steps = routine.steps || [];
    const totalMins = estimateRoutineMinutes(steps);
    if ($('morningTotalChip')) {
      $('morningTotalChip').textContent = `${steps.length} • ~${totalMins}m`;
    }

    listEl.innerHTML = steps.length
      ? steps
          .map((s, i) => {
            const meta = MORNING_STEP_META[s.type] || MORNING_STEP_META.bed_roll;
            const title = s.type === 'bed_roll' && s.label ? s.label : meta.label;
            return `
              <div class="morning-step-card" style="--step-accent:${meta.accent};">
                <div class="morning-step-num">${i + 1}</div>
                <div class="morning-step-ico">${meta.icon}</div>
                <div class="row-body">
                  <div class="row-title" style="font-size:0.9rem;">${escapeHtml(title)}</div>
                  <div class="row-meta">${escapeHtml(formatStepSummary(s))}</div>
                </div>
                <div class="morning-step-actions">
                  <button class="row-icon-btn" data-morning-move="${s.id}:up" type="button" title="Move up"${i === 0 ? ' disabled style="opacity:0.3;"' : ''}>▲</button>
                  <button class="row-icon-btn" data-morning-move="${s.id}:down" type="button" title="Move down"${i === steps.length - 1 ? ' disabled style="opacity:0.3;"' : ''}>▼</button>
                  <button class="row-icon-btn" data-morning-dup="${s.id}" type="button" title="Repeat / duplicate step">⧉</button>
                  <button class="row-icon-btn" data-edit="morning:${s.id}" type="button" title="Edit step">✎</button>
                  <button class="del-icon" data-morning-del="${s.id}" type="button" title="Remove step">✕</button>
                </div>
              </div>`;
          })
          .join('')
      : '<div class="empty-state">No morning steps yet!<br/>Tap any step on the right to build your wake-up sequence.</div>';

    syncMusicSourceUi();
  }

  function upsertMorningStep(stepObj, isEdit) {
    const routine = getMorningRoutine();
    const steps = [...(routine.steps || [])];
    if (isEdit) {
      const idx = steps.findIndex((s) => s.id === stepObj.id);
      if (idx >= 0) steps[idx] = stepObj;
      else steps.push(stepObj);
    } else {
      steps.push(stepObj);
    }
    saveMorningRoutineToStore({ ...routine, steps });
  }

  function moveMorningStep(stepId, delta) {
    const routine = getMorningRoutine();
    const steps = [...(routine.steps || [])];
    const idx = steps.findIndex((s) => s.id === stepId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= steps.length) return;
    [steps[idx], steps[nextIdx]] = [steps[nextIdx], steps[idx]];
    saveMorningRoutineToStore({ ...routine, steps });
  }

  function duplicateMorningStep(stepId) {
    const routine = getMorningRoutine();
    const steps = [...(routine.steps || [])];
    const idx = steps.findIndex((s) => s.id === stepId);
    if (idx < 0) return;
    const copy = { ...steps[idx], id: `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}` };
    steps.splice(idx + 1, 0, copy);
    saveMorningRoutineToStore({ ...routine, steps });
  }

  function deleteMorningStep(stepId) {
    const routine = getMorningRoutine();
    const steps = (routine.steps || []).filter((s) => s.id !== stepId);
    saveMorningRoutineToStore({ ...routine, steps });
  }

  function syncMusicSourceUi() {
    const provEl = $('morningMusicProvider');
    const stSel = $('morningStationSelect');
    const extraRow = $('morningMusicExtraRow');
    const queryEl = $('morningMusicQuery');
    const statusEl = $('morningMusicStatus');
    if (!provEl || !stSel) return;

    const src = getMorningRoutine().music_source || {};
    provEl.value = src.provider || 'radio';

    if (src.provider === 'radio') {
      stSel.style.display = '';
      extraRow.style.display = 'none';
      stSel.innerHTML = MUSIC_STATIONS.map(
        (st) => `<option value="${st.id}"${src.station_id === st.id ? ' selected' : ''}>${escapeHtml(st.name)}</option>`
      ).join('');
      if (statusEl) statusEl.textContent = 'Commercial-free SomaFM streams — zero ads, zero API key needed!';
    } else if (src.provider === 'radiobrowser') {
      stSel.style.display = '';
      extraRow.style.display = 'flex';
      if (queryEl) queryEl.placeholder = 'Search kid pop, disney, lofi, gaming...';
      const list = radioBrowserResults.length
        ? radioBrowserResults
        : src.custom_url
          ? [{ name: src.station_name || 'Saved Station', url: src.custom_url }]
          : [{ name: 'Search below to pick a live station!', url: '' }];
      stSel.innerHTML = list
        .map((st) => `<option value="${escapeHtml(st.url)}"${src.custom_url === st.url ? ' selected' : ''}>${escapeHtml(st.name)}</option>`)
        .join('');
      if (statusEl) statusEl.textContent = 'Powered by Radio Browser (free, no API key) — search any genre!';
    } else if (src.provider === 'ytmusic') {
      stSel.style.display = 'none';
      extraRow.style.display = 'flex';
      if (queryEl) {
        queryEl.placeholder = 'Song, artist, or playlist (e.g. Pokemon Lo-Fi)';
        if (document.activeElement !== queryEl) queryEl.value = src.yt_query || '';
      }
      if (statusEl) statusEl.textContent = 'Streams via yt-dlp when installed on Pi/laptop (auto-falls back to Lo-Fi Synth if unavailable).';
    } else {
      stSel.style.display = 'none';
      extraRow.style.display = 'none';
      if (statusEl) statusEl.textContent = '100% offline warm Lo-Fi morning synth beats — works even with no Wi-Fi!';
    }
  }

  $('morningMusicProvider')?.addEventListener('change', (e) => {
    const routine = getMorningRoutine();
    const provider = e.target.value;
    saveMorningRoutineToStore({
      ...routine,
      music_source: { ...routine.music_source, provider },
    });
  });

  $('morningStationSelect')?.addEventListener('change', (e) => {
    const routine = getMorningRoutine();
    const src = { ...routine.music_source };
    if (src.provider === 'radio') {
      const st = MUSIC_STATIONS.find((s) => s.id === e.target.value) || MUSIC_STATIONS[0];
      src.station_id = st.id;
      src.station_name = st.name;
    } else if (src.provider === 'radiobrowser') {
      src.custom_url = e.target.value;
      src.station_name = e.target.selectedOptions?.[0]?.textContent || 'Radio Station';
    }
    saveMorningRoutineToStore({ ...routine, music_source: src });
  });

  $('morningMusicSearchBtn')?.addEventListener('click', async () => {
    const q = ($('morningMusicQuery')?.value || '').trim();
    const routine = getMorningRoutine();
    const prov = routine.music_source?.provider || 'radio';
    const statusEl = $('morningMusicStatus');
    if (prov === 'ytmusic') {
      saveMorningRoutineToStore({
        ...routine,
        music_source: { ...routine.music_source, yt_query: q || 'Pokemon Lo-Fi beats' },
      });
      if (statusEl) statusEl.textContent = `Saved YouTube Music search: "${q || 'Pokemon Lo-Fi beats'}" — tap Test Music!`;
      return;
    }
    if (prov === 'radiobrowser') {
      if (statusEl) statusEl.textContent = `Searching Radio Browser for "${q || 'kids'}"...`;
      try {
        const apiBase = IS_PREVIEW ? '' : '.';
        const res = await fetch(`${apiBase}/api/music/stations?q=${encodeURIComponent(q || 'kids')}`);
        const data = await res.json();
        if (data.ok && Array.isArray(data.stations) && data.stations.length) {
          radioBrowserResults = data.stations;
          const first = data.stations[0];
          saveMorningRoutineToStore({
            ...routine,
            music_source: { ...routine.music_source, custom_url: first.url, station_name: first.name },
          });
          if (statusEl) statusEl.textContent = `Found ${data.stations.length} stations! Pick one above & tap Test Music.`;
        } else {
          if (statusEl) statusEl.textContent = data.error || 'No playable stations found — try "pop", "lofi", or "kids".';
        }
      } catch (err) {
        if (statusEl) statusEl.textContent = `Station search unavailable (${err.message}). SomaFM & Lo-Fi Synth still work!`;
      }
    }
  });

  // Built-in Offline Lo-Fi Morning Synth (zero external files, warm chords + soft beat!)
  function startLofiSynth() {
    stopLofiSynth();
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') ctx.resume();
      const master = ctx.createGain();
      master.gain.value = 0.22;
      master.connect(ctx.destination);

      const chords = [
        [261.63, 329.63, 392.0, 493.88], // Cmaj7
        [220.0, 261.63, 329.63, 392.0], // Am7
        [174.61, 220.0, 261.63, 329.63], // Fmaj7
        [196.0, 246.94, 293.66, 392.0], // G6
      ];
      let step = 0;

      const playBar = () => {
        if (!lofiSynthNodes) return;
        const now = ctx.currentTime;
        const chord = chords[step % chords.length];
        chord.forEach((freq) => {
          const osc = ctx.createOscillator();
          const filt = ctx.createBiquadFilter();
          const g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.value = freq;
          filt.type = 'lowpass';
          filt.frequency.value = 880;
          g.gain.setValueAtTime(0.001, now);
          g.gain.linearRampToValueAtTime(0.09, now + 0.15);
          g.gain.exponentialRampToValueAtTime(0.001, now + 1.85);
          osc.connect(filt);
          filt.connect(g);
          g.connect(master);
          osc.start(now);
          osc.stop(now + 1.9);
        });
        // Gentle bell melody note
        const melFreq = chord[(step * 2) % chord.length] * 2;
        const mOsc = ctx.createOscillator();
        const mGain = ctx.createGain();
        mOsc.type = 'sine';
        mOsc.frequency.value = melFreq;
        mGain.gain.setValueAtTime(0.001, now + 0.5);
        mGain.gain.linearRampToValueAtTime(0.06, now + 0.54);
        mGain.gain.exponentialRampToValueAtTime(0.001, now + 1.3);
        mOsc.connect(mGain);
        mGain.connect(master);
        mOsc.start(now + 0.5);
        mOsc.stop(now + 1.35);
        step++;
      };

      lofiSynthNodes = { ctx, master, timer: null };
      playBar();
      lofiSynthNodes.timer = setInterval(playBar, 2000);
    } catch (_) {}
  }

  function stopLofiSynth() {
    if (!lofiSynthNodes) return;
    clearInterval(lofiSynthNodes.timer);
    try { lofiSynthNodes.ctx.close(); } catch (_) {}
    lofiSynthNodes = null;
  }

  let wakeAtmosphereNodes = null;
  function startWakeAtmosphere() {
    stopWakeAtmosphere();
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') ctx.resume();
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.001, ctx.currentTime);
      master.gain.linearRampToValueAtTime(0.24, ctx.currentTime + 1.8);
      master.connect(ctx.destination);

      // Upbeat-yet-soothing sunrise chord progression: Fmaj9 -> G6 -> Cmaj9 -> Am9
      const chords = [
        [174.61, 220.0, 261.63, 329.63, 392.0],
        [196.0, 246.94, 293.66, 329.63, 392.0],
        [130.81, 196.0, 246.94, 293.66, 329.63],
        [220.0, 261.63, 329.63, 392.0, 493.88],
      ];
      let bar = 0;

      const playSunriseBar = () => {
        if (!wakeAtmosphereNodes) return;
        const now = ctx.currentTime;
        const chord = chords[bar % chords.length];

        // Warm atmospheric sunrise pad
        chord.slice(0, 4).forEach((freq) => {
          const osc = ctx.createOscillator();
          const lp = ctx.createBiquadFilter();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = freq;
          lp.type = 'lowpass';
          lp.frequency.value = 650;
          g.gain.setValueAtTime(0.001, now);
          g.gain.linearRampToValueAtTime(0.075, now + 0.65);
          g.gain.exponentialRampToValueAtTime(0.001, now + 3.85);
          osc.connect(lp);
          lp.connect(g);
          g.connect(master);
          osc.start(now);
          osc.stop(now + 3.95);
        });

        // Buoyant upbeat kalimba/marimba sunrise arpeggio plucks (gentle, never jarring!)
        const arp = [chord[1] * 2, chord[2] * 2, chord[4] * 2, chord[3] * 2, chord[2] * 2, chord[4] * 2];
        arp.forEach((freq, idx) => {
          const t0 = now + idx * 0.62 + 0.15;
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.value = freq;
          g.gain.setValueAtTime(0.001, t0);
          g.gain.linearRampToValueAtTime(0.055, t0 + 0.025);
          g.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.68);
          osc.connect(g);
          g.connect(master);
          osc.start(t0);
          osc.stop(t0 + 0.72);
        });

        bar++;
      };

      wakeAtmosphereNodes = { ctx, master, timer: null };
      playSunriseBar();
      wakeAtmosphereNodes.timer = setInterval(playSunriseBar, 3800);
    } catch (_) {}
  }

  function duckWakeAtmosphere(ducked) {
    if (!wakeAtmosphereNodes) return;
    try {
      const target = ducked ? 0.055 : 0.24;
      wakeAtmosphereNodes.master.gain.setTargetAtTime(target, wakeAtmosphereNodes.ctx.currentTime, 0.22);
    } catch (_) {}
  }

  function stopWakeAtmosphere() {
    if (!wakeAtmosphereNodes) return;
    clearInterval(wakeAtmosphereNodes.timer);
    try { wakeAtmosphereNodes.ctx.close(); } catch (_) {}
    wakeAtmosphereNodes = null;
  }

  function stopAllMorningMusic() {
    stopLofiSynth();
    stopWakeAtmosphere();
    if (previewMusicAudio) {
      try { previewMusicAudio.pause(); previewMusicAudio.src = ''; } catch (_) {}
      previewMusicAudio = null;
    }
    if (morningMusicAudio) {
      try { morningMusicAudio.pause(); morningMusicAudio.src = ''; } catch (_) {}
      morningMusicAudio = null;
    }
    const pBtn = $('musicPreviewBtn');
    if (pBtn) {
      pBtn.classList.remove('playing');
      pBtn.textContent = '▶ Test Music';
    }
    notifyParentMediaActivity();
  }

  async function resolveMusicPlaySpec(stepOverride = null) {
    const src = getMorningRoutine().music_source || {};
    const stepStation = stepOverride?.station_id || '';
    const stepYt = (stepOverride?.yt_query || '').trim();

    if (stepStation === 'lofi_synth' || (!stepStation && !stepYt && src.provider === 'lofi_synth')) {
      return { mode: 'lofi_synth', label: 'Offline Lo-Fi Morning Synth' };
    }
    if (stepYt || (!stepStation && src.provider === 'ytmusic')) {
      const liveInput = ($('morningMusicQuery')?.value || '').trim();
      const q = stepYt || liveInput || src.yt_query || 'Pokemon Lo-Fi beats';
      if (!stepYt && liveInput && liveInput !== src.yt_query) {
        cardsData.morning_routine.music_source.yt_query = liveInput;
        savePreviewCards();
      }
      try {
        const apiBase = IS_PREVIEW ? '' : '.';
        const qs = new URLSearchParams({
          q,
          userAge: String(getUserAgeYears()),
          ageFilter: userProfileConfig.ageFilter,
          cleanOnly: userProfileConfig.ageFilter === 'strict' ? '1' : '0',
        });
        const res = await fetch(`${apiBase}/api/music/yt-stream?${qs.toString()}`);
        const data = await res.json();
        if (data.ok && data.url) {
          return { mode: 'audio', url: data.url, label: data.title || `YouTube Music: ${q}` };
        }
        return { mode: 'lofi_synth', label: `Lo-Fi Fallback (${data.error || 'yt-dlp error'})` };
      } catch (err) {
        return { mode: 'lofi_synth', label: `Lo-Fi Fallback (${err.message})` };
      }
    }
    if (!stepStation && src.provider === 'radiobrowser' && src.custom_url) {
      return { mode: 'audio', url: src.custom_url, label: src.station_name || 'Live Radio Station' };
    }
    const stationId = stepStation || src.station_id || 'somafm_groovesalad';
    const found = MUSIC_STATIONS.find((s) => s.id === stationId) || MUSIC_STATIONS[0];
    return { mode: 'audio', url: found.url, label: found.name };
  }

  async function playResolvedMusic(spec, isPreviewBtn = false) {
    stopAllMorningMusic();
    if (isPreviewBtn && $('musicPreviewBtn')) {
      $('musicPreviewBtn').classList.add('playing');
      $('musicPreviewBtn').textContent = '⏳ Buffering...';
    }
    if (spec.mode === 'lofi_synth') {
      startLofiSynth();
      notifyParentMediaActivity();
      return { playing: true, label: spec.label };
    }
    return new Promise((resolve) => {
      const audio = new Audio(spec.url);
      audio.volume = 0.85;
      if (isPreviewBtn) previewMusicAudio = audio;
      else morningMusicAudio = audio;
      let settled = false;
      const fallback = () => {
        if (settled) return;
        settled = true;
        try { audio.pause(); } catch (_) {}
        startLofiSynth();
        notifyParentMediaActivity();
        resolve({ playing: true, label: `${spec.label} (Lo-Fi Offline Fallback)` });
      };
      const t = setTimeout(fallback, String(spec.url || '').includes('proxy-stream') ? 32000 : 9000);
      audio.onplaying = () => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        notifyParentMediaActivity();
        resolve({ playing: true, label: spec.label });
      };
      audio.onerror = () => { clearTimeout(t); fallback(); };
      audio.play().catch(() => { clearTimeout(t); fallback(); });
    });
  }

  $('musicPreviewBtn')?.addEventListener('click', async () => {
    const btn = $('musicPreviewBtn');
    if (btn.classList.contains('playing')) {
      stopAllMorningMusic();
      return;
    }
    btn.classList.add('playing');
    btn.textContent = '⏳ Finding song...';
    if ($('morningMusicStatus')) $('morningMusicStatus').textContent = 'Resolving stream...';
    const spec = await resolveMusicPlaySpec(null);
    const res = await playResolvedMusic(spec, true);
    btn.classList.add('playing');
    btn.textContent = '⏹ Stop';
    if ($('morningMusicStatus')) $('morningMusicStatus').textContent = `🎵 Now playing: ${res.label}`;
  });

  // Helper: Ask Bobby to speak a Morning Routine segment (works in Studio ElevenLabs & Real Pi!)
  const pendingMorningCallbacks = new Map();
  let routineSpeakAbort = null;
  function speakRoutineText(text) {
    const clean = String(text || '').trim();
    if (!clean) return Promise.resolve();
    if (IS_EMBEDDED) {
      return new Promise((resolve) => {
        const reqId = `spk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const timer = setTimeout(() => { pendingMorningCallbacks.delete(reqId); resolve(); }, 65000);
        pendingMorningCallbacks.set(reqId, () => { clearTimeout(timer); resolve(); });
        window.parent.postMessage({ type: 'bobbyStudioSpeakRequest', requestId: reqId, text: clean }, '*');
      });
    }
    if (!IS_PREVIEW) {
      if (routineSpeakAbort) {
        try { routineSpeakAbort.abort(); } catch (_) {}
      }
      const ac = new AbortController();
      routineSpeakAbort = ac;
      return fetch('./api/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean, quiet_ui: true }),
        signal: ac.signal,
      })
        .catch(() => {})
        .finally(() => {
          if (routineSpeakAbort === ac) routineSpeakAbort = null;
        });
    }
    if ('speechSynthesis' in window) {
      return new Promise((resolve) => {
        const u = new SpeechSynthesisUtterance(clean);
        u.onend = resolve;
        u.onerror = resolve;
        window.speechSynthesis.speak(u);
      });
    }
    return Promise.resolve();
  }

  function requestMorningBackend(endpoint, payload) {
    if (IS_EMBEDDED) {
      return new Promise((resolve) => {
        const reqId = `morn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const timer = setTimeout(() => { pendingMorningCallbacks.delete(reqId); resolve({ ok: false, error: 'Timed out' }); }, 35000);
        pendingMorningCallbacks.set(reqId, (data) => { clearTimeout(timer); resolve(data || { ok: false }); });
        window.parent.postMessage({ type: 'bobbyMorningApiRequest', requestId: reqId, endpoint, payload }, '*');
      });
    }
    const base = IS_PREVIEW ? '' : '.';
    return fetch(`${base}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then((r) => r.json()).catch((err) => ({ ok: false, error: err.message }));
  }

  function formatMmSs(sec) {
    const s = Math.max(0, Math.ceil(sec));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  function renderMorningEqBars() {
    const eq = $('morningStageEq');
    if (!eq || eq.children.length > 0) return;
    for (let i = 0; i < 16; i++) {
      const sp = document.createElement('span');
      sp.style.animationDelay = `${(i * 0.08).toFixed(2)}s`;
      eq.appendChild(sp);
    }
  }

  function waitCountdown(totalSec, onTick) {
    return new Promise((resolve) => {
      morningRunner.remainingSec = totalSec;
      onTick(morningRunner.remainingSec);
      let done = false;
      const finish = (skipped = false) => {
        if (done) return;
        done = true;
        clearInterval(morningRunner.timerInterval);
        morningRunner.timerInterval = null;
        morningRunner.cancelStepFn = null;
        resolve({ skipped });
      };
      morningRunner.cancelStepFn = () => finish(true);
      morningRunner.timerInterval = setInterval(() => {
        if (!morningRunner.active) return finish(true);
        if (morningRunner.paused) return;
        morningRunner.remainingSec -= 1;
        onTick(morningRunner.remainingSec);
        if (morningRunner.remainingSec <= 0) finish(false);
      }, 1000);
    });
  }

  const BACKUP_JOKES = [
    { setup: 'Why did Pikachu refuse to play hide and seek?', punchline: 'Because he always gets spotted — he is a Pika-boo!' },
    { setup: 'Why are robots never afraid of roller coasters?', punchline: 'Because they have nerves of steel!' },
    { setup: 'What did the astronaut say when he crashed into the moon?', punchline: 'I Apollo-gize!' },
    { setup: 'Why did the math book look so sad in the morning?', punchline: 'Because it had too many problems!' },
    { setup: 'What do you call a dinosaur that takes a really long nap?', punchline: 'A dino-snore!' },
  ];

  const COOL_KID_AFFIRMATIONS = [
    "You've got a sharp brain and serious creative energy—today is a great day to build something cool.",
    "Remember: every pro started as a beginner who kept leveling up one tiny step at a time.",
    "Whatever curveballs show up today, you've got the curiosity and grit to figure them out.",
    "Your ideas matter, your questions are awesome, and today is wide open for a new high score.",
    "Take a solid stretch—when you're ready, you're going to bring great energy into whatever room you walk into.",
    "No need to rush—calm focus beats frantic speed every single time. You've totally got this.",
  ];

  function getTodayScheduleItems() {
    const items = [];
    (cardsData.homework || [])
      .filter((h) => !h.done)
      .forEach((h) => {
        const due = String(h.due || '').toLowerCase();
        if (!due || due.includes('today') || due.includes('tonight') || due.includes('tomorrow') || due.includes('soon')) {
          items.push(`Homework (${h.subject || 'School'}): ${h.title}${h.due ? ` — due ${h.due}` : ''}`);
        }
      });
    (cardsData.reminders || [])
      .filter((r) => !r.done)
      .forEach((r) => {
        const hint = String(r.time_hint || '').toLowerCase();
        if (!hint || hint.includes('today') || hint.includes('morning') || hint.includes('am') || hint.includes('tonight')) {
          items.push(`Reminder: ${r.text}${r.alert_time ? ` at ${r.alert_time}` : r.time_hint ? ` (${r.time_hint})` : ''}`);
        }
      });
    return items.slice(0, 8);
  }

  async function speakBedRollWithDuck(text) {
    if (!morningRunner.active) return;
    duckWakeAtmosphere(true);
    await speakRoutineText(text);
    if (morningRunner.active && !morningRunner.paused) duckWakeAtmosphere(false);
  }

  async function startMorningRoutine(fastMode = false) {
    const routine = getMorningRoutine();
    const steps = routine.steps || [];
    if (!steps.length) {
      goToPage(3);
      return;
    }
    // Cancel any previous run/speech cleanly before starting fresh
    stopMorningRoutine();
    const myRun = ++morningRunner.runId;
    morningRunner.active = true;
    morningRunner.paused = false;
    morningRunner.fastMode = Boolean(fastMode);
    morningRunner.steps = steps;
    morningRunner.stepIdx = 0;
    renderMorningEqBars();

    $('morningRunModeTag').textContent = fastMode ? '⚡ FAST TEST MODE' : '☀️ START MY DAY';
    $('morningPauseBtn').textContent = '⏸ Pause';
    $('morningOverlay').classList.add('active');
    notifyParentMediaActivity();
    playSoundEffect('gentle_sunrise');

    for (let i = 0; i < steps.length; i++) {
      if (!morningRunner.active || morningRunner.runId !== myRun) break;
      const myStep = ++morningRunner.stepId;
      const isCurrent = () => morningRunner.active && morningRunner.runId === myRun && morningRunner.stepId === myStep;
      morningRunner.stepIdx = i;
      const step = steps[i];
      const nextStep = steps[i + 1];
      const meta = MORNING_STEP_META[step.type] || MORNING_STEP_META.bed_roll;

      $('morningRunStepCount').textContent = `Step ${i + 1} of ${steps.length}`;
      $('morningProgressPips').innerHTML = steps
        .map((_, idx) => `<div class="morning-pip${idx < i ? ' done' : idx === i ? ' active' : ''}"></div>`)
        .join('');
      $('morningStageIcon').textContent = meta.icon;
      $('morningStageTitle').textContent = step.type === 'bed_roll' && step.label ? step.label : meta.label;
      $('morningUpNext').textContent = nextStep
        ? `Up next: ${(MORNING_STEP_META[nextStep.type] || {}).icon || ''} ${nextStep.label || (MORNING_STEP_META[nextStep.type] || {}).label || nextStep.type}`
        : 'Final step — almost ready to crush the day!';

      if (step.type === 'bed_roll') {
        $('morningStageEq').style.display = 'flex';
        $('morningStageTimer').style.display = '';
        const minsVal = Number(step.minutes || 5);
        const secs = fastMode ? 14 : Math.max(15, Math.round(minsVal * 60));
        const durLabel = minsVal === 1 ? '1-minute' : `${minsVal}-minute`;
        const introMsg = `Good morning Myles! This is your ${durLabel} rolling around in bed time. Stretch out, stay cozy, and wake up at your own pace!`;
        $('morningStageBody').textContent = `🛏️ ${introMsg}`;

        // Start upbeat-yet-soothing sunrise atmospheric loop & announce bed-roll time!
        startWakeAtmosphere();
        const usedCheckins = [];
        let checkinBusy = false;
        const scheduleItems = getTodayScheduleItems();

        // Fire the opening announcement concurrently while the countdown begins!
        speakBedRollWithDuck(introMsg);

        const triggerMinuteCheckin = async (remSec) => {
          if (checkinBusy || !isCurrent()) return;
          checkinBusy = true;
          try {
            const minsLeft = Math.max(1, Math.round(remSec / 60));
            const res = await requestMorningBackend('/api/morning/checkin', {
              minutesLeft: minsLeft,
              todaySchedule: scheduleItems,
              previousMessages: usedCheckins,
            });
            if (!isCurrent()) return;
            let msg = String(res?.message || '').trim();
            if (!msg) {
              if (scheduleItems.length > 0) {
                const pick = scheduleItems[usedCheckins.length % scheduleItems.length];
                msg = `${minsLeft} minute${minsLeft > 1 ? 's' : ''} left to stretch! Heads up for today: ${pick}. You're going to crush it!`;
              } else {
                msg = COOL_KID_AFFIRMATIONS[usedCheckins.length % COOL_KID_AFFIRMATIONS.length];
              }
            }
            usedCheckins.push(msg);
            if (!isCurrent()) return;
            $('morningStageBody').innerHTML = `<div style="font-size:1.12rem; font-weight:700; color:#fde68a;">✨ ${escapeHtml(msg)}</div>`;
            await speakBedRollWithDuck(msg);
          } finally {
            checkinBusy = false;
          }
        };

        await waitCountdown(secs, (rem) => {
          if (!isCurrent()) return;
          $('morningStageTimer').textContent = formatMmSs(rem);
          const elapsed = secs - rem;
          // Every 60 seconds (or halfway in Fast Test mode) speak a schedule-aware encouragement or cool affirmation!
          if (fastMode && rem === 7) {
            triggerMinuteCheckin(rem);
          } else if (!fastMode && elapsed >= 60 && elapsed % 60 === 0 && rem >= 15) {
            triggerMinuteCheckin(rem);
          }
        });
        stopWakeAtmosphere();
        stopRoutineSpeech();
        if (morningRunner.active && morningRunner.runId === myRun) playSoundEffect('bouncy_marimba');
      } else if (step.type === 'music') {
        $('morningStageTimer').style.display = '';
        $('morningStageEq').style.display = 'flex';
        const secs = fastMode ? 10 : Math.max(15, Math.round(Number(step.minutes || 5) * 60));
        $('morningStageBody').textContent = 'Tuning into your morning music stream...';
        const spec = await resolveMusicPlaySpec(step);
        if (!isCurrent()) continue;
        const playRes = await playResolvedMusic(spec, false);
        if (!isCurrent()) { stopAllMorningMusic(); continue; }
        $('morningStageBody').textContent = `🎵 Now Playing: ${playRes.label}`;
        await waitCountdown(secs, (rem) => {
          if (!isCurrent()) return;
          $('morningStageTimer').textContent = formatMmSs(rem);
          if (rem <= 3 && morningMusicAudio) {
            morningMusicAudio.volume = Math.max(0.1, (rem / 3) * 0.85);
          }
        });
        stopAllMorningMusic();
      } else if (step.type === 'news') {
        $('morningStageTimer').style.display = '';
        $('morningStageEq').style.display = 'flex';
        const mins = fastMode ? 1 : Math.max(1, Number(step.minutes || 3));
        $('morningStageTimer').textContent = formatMmSs(fastMode ? 12 : mins * 60);
        $('morningStageBody').textContent = 'Fetching fresh kid-friendly headlines for Bobby to read...';
        const newsRes = await requestMorningBackend('/api/morning/news', {
          minutes: mins,
          topics: step.topics || 'science, space, sports, cool inventions',
        });
        if (!isCurrent()) continue;
        const stories = Array.isArray(newsRes.stories) && newsRes.stories.length
          ? newsRes.stories
          : [{ headline: 'Good Morning, Explorer!', spoken: newsRes.spoken || "Good morning! Scientists are tracking cool space discoveries, ocean robots, and new inventions all around the world today!" }];
        const spokenFull = newsRes.spoken || stories.map((st) => `${st.headline}. ${st.spoken}`).join(' ');
        $('morningStageBody').innerHTML = stories
          .map((st) => `<div style="text-align:left; margin-bottom:6px;"><strong>📰 ${escapeHtml(st.headline)}</strong> — ${escapeHtml(st.summary || st.spoken || '')}</div>`)
          .join('');
        let skippedNews = false;
        const countdownP = waitCountdown(fastMode ? 12 : mins * 60, (rem) => {
          if (!isCurrent()) return;
          $('morningStageTimer').textContent = formatMmSs(rem);
        }).then((r) => { skippedNews = r.skipped; });
        await Promise.race([speakRoutineText(spokenFull), countdownP]);
        if (morningRunner.cancelStepFn) morningRunner.cancelStepFn();
        if (skippedNews || !isCurrent()) stopRoutineSpeech();
      } else if (step.type === 'joke') {
        $('morningStageTimer').style.display = 'none';
        $('morningStageEq').style.display = 'flex';
        const count = Math.max(1, Math.min(5, Number(step.count || 2)));
        $('morningStageBody').textContent = `Cooking up ${count} fresh joke${count > 1 ? 's' : ''} for Myles...`;
        const jokeRes = await requestMorningBackend('/api/morning/joke', {
          count,
          style: step.style || '',
        });
        if (!isCurrent()) continue;
        const jokes = Array.isArray(jokeRes.jokes) && jokeRes.jokes.length
          ? jokeRes.jokes
          : BACKUP_JOKES.slice(0, count);
        for (let j = 0; j < jokes.length; j++) {
          if (!isCurrent()) break;
          const jk = jokes[j];
          $('morningStageTitle').textContent = `Joke ${j + 1} of ${jokes.length}`;
          $('morningStageBody').innerHTML = `<div style="font-size:1.18rem; font-weight:700; margin-bottom:8px;">${escapeHtml(jk.setup)}</div><div style="color:#fde68a; font-size:1.22rem; font-weight:800;">${escapeHtml(jk.punchline)}</div>`;
          let skippedJ = false;
          morningRunner.cancelStepFn = () => { skippedJ = true; stopRoutineSpeech(); };
          await speakRoutineText(`${jk.setup} ... ${jk.punchline}`);
          morningRunner.cancelStepFn = null;
          if (skippedJ || !isCurrent()) break;
        }
      } else if (step.type === 'message') {
        $('morningStageTimer').style.display = 'none';
        $('morningStageEq').style.display = 'flex';
        const msgText = step.text || 'Have an awesome day, Myles!';
        $('morningStageBody').innerHTML = `<div style="font-size:1.3rem; font-weight:800; color:#fde68a;">"${escapeHtml(msgText)}"</div>`;
        morningRunner.cancelStepFn = () => stopRoutineSpeech();
        await speakRoutineText(msgText);
        morningRunner.cancelStepFn = null;
      }
    }

    if (morningRunner.active && morningRunner.runId === myRun) {
      playSoundEffect('victory_fanfare');
      $('morningStageIcon').textContent = '🚀🏆';
      $('morningStageTitle').textContent = 'Morning Routine Complete!';
      $('morningStageTimer').style.display = 'none';
      $('morningStageEq').style.display = 'none';
      $('morningStageBody').textContent = "You're officially powered up! Go have an epic day!";
      await new Promise((r) => setTimeout(r, 2600));
    }
    if (morningRunner.runId === myRun) stopMorningRoutine();
  }

  function stopRoutineSpeech() {
    if (IS_EMBEDDED) {
      window.parent.postMessage({ type: 'bobbyStudioSpeakCancel' }, '*');
    }
    if (!IS_PREVIEW) {
      if (routineSpeakAbort) {
        try { routineSpeakAbort.abort(); } catch (_) {}
        routineSpeakAbort = null;
      }
      fetch('./api/stop-speaking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }).catch(() => {});
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    pendingMorningCallbacks.forEach((fn, key) => {
      if (key.startsWith('spk-')) {
        pendingMorningCallbacks.delete(key);
        fn();
      }
    });
  }

  function skipMorningStep() {
    if (!morningRunner.active) return;
    morningRunner.stepId++;
    morningRunner.paused = false;
    if ($('morningPauseBtn')) $('morningPauseBtn').textContent = '⏸ Pause';
    stopAllMorningMusic();
    stopRoutineSpeech();
    if (morningRunner.cancelStepFn) morningRunner.cancelStepFn();
  }

  function stopMorningRoutine() {
    voicePausedMedia = null;
    morningRunner.runId++;
    morningRunner.stepId++;
    morningRunner.active = false;
    morningRunner.paused = false;
    stopAllMorningMusic();
    stopRoutineSpeech();
    if (morningRunner.timerInterval) {
      clearInterval(morningRunner.timerInterval);
      morningRunner.timerInterval = null;
    }
    if (morningRunner.cancelStepFn) morningRunner.cancelStepFn();
    $('morningOverlay')?.classList.remove('active');
    notifyParentMediaActivity();
  }

  $('startMorningBtn')?.addEventListener('click', () => startMorningRoutine(false));
  $('morningQuickDemoBtn')?.addEventListener('click', () => startMorningRoutine(true));
  $('morningPauseBtn')?.addEventListener('click', () => {
    morningRunner.paused = !morningRunner.paused;
    $('morningPauseBtn').textContent = morningRunner.paused ? '▶ Resume' : '⏸ Pause';
    if (morningMusicAudio) {
      if (morningRunner.paused) morningMusicAudio.pause();
      else morningMusicAudio.play().catch(() => {});
    }
    if (wakeAtmosphereNodes) {
      try {
        wakeAtmosphereNodes.master.gain.setTargetAtTime(morningRunner.paused ? 0.001 : 0.24, wakeAtmosphereNodes.ctx.currentTime, 0.15);
      } catch (_) {}
    }
  });
  $('morningSkipBtn')?.addEventListener('click', skipMorningStep);
  $('morningStopBtn')?.addEventListener('click', stopMorningRoutine);

  // ===== SLEEP STORIES: SOOTHING SOUNDSCAPES, SFX, PRE-GEN & SLOW-CADENCE PLAYER =====
  const SOUNDSCAPE_LABELS = {
    rain_cabin: '🌧️ Rain & Thunder',
    starship_hum: '🚀 Starship Drift',
    ocean_waves: '🌊 Ocean Waves',
    forest_night: '🌲 Campfire & Crickets',
    lullaby_music: '🎹 Music Box',
    none: '🔇 Voice Only',
  };

  let sleepCachedStoryIds = new Set();
  let sleepAmbientEngine = null;
  let sleepAmbientPreviewing = false;
  let sleepNarratorAudio = null;
  let sleepPlayer = {
    active: false,
    paused: false,
    dimmed: false,
    story: null,
    segIdx: 0,
    skipSegFn: null,
    driftInterval: null,
  };

  function getSleepData() {
    if (!cardsData.sleep_data) cardsData.sleep_data = normalizeSleepData(null);
    return cardsData.sleep_data;
  }

  function saveSleepDataToStore(nextData) {
    cardsData.sleep_data = normalizeSleepData(nextData);
    if (IS_PREVIEW) {
      renderSleepStories();
      savePreviewCards();
    } else {
      apiPost('/api/cards/sleep', { sleep_data: cardsData.sleep_data }).catch(() => {});
      renderSleepStories();
    }
  }

  function getAllSleepStories() {
    const custom = (getSleepData().custom_stories || []).map((s) => ({ ...s, source: 'ai' }));
    return [...custom, ...BUILTIN_SLEEP_STORIES];
  }

  function deleteCustomSleepStory(id) {
    const sd = getSleepData();
    saveSleepDataToStore({
      ...sd,
      custom_stories: (sd.custom_stories || []).filter((s) => s.id !== id),
    });
  }

  async function refreshSleepCacheStatus() {
    try {
      const voiceId = getSleepData().voice_id || 'nPczCjzI2devNBz1zQrb';
      const base = IS_PREVIEW ? '' : '.';
      const r = await fetch(`${base}/api/sleep/cache-status?voiceId=${encodeURIComponent(voiceId)}`);
      if (!r.ok) return;
      const d = await r.json();
      if (d.ok && Array.isArray(d.cachedIds)) {
        sleepCachedStoryIds = new Set(d.cachedIds);
        renderSleepStories();
      }
    } catch (_) {}
  }

  function renderSleepStories() {
    const listEl = $('sleepStoriesList');
    if (!listEl) return;
    const sd = getSleepData();
    const stories = getAllSleepStories();
    if ($('sleepCountChip')) $('sleepCountChip').textContent = `${stories.length} stories`;

    listEl.innerHTML = stories
      .map((s) => {
        const isWeb = s.source === 'web';
        const isAi = s.source === 'ai';
        const isCached = !isWeb && sleepCachedStoryIds.has(s.id);
        const scLabel = SOUNDSCAPE_LABELS[s.soundscape || sd.soundscape] || '🌧️ Ambient';
        return `
          <div class="sleep-story-card" style="--sleep-accent:${escapeHtml(s.accent || '#a78bfa')};">
            <div class="sleep-story-ico">${escapeHtml(s.icon || '🌙')}</div>
            <div class="row-body">
              <div class="row-title" style="font-size:0.9rem;">${escapeHtml(s.title)}</div>
              <div class="row-meta" style="margin-top:2px;">${escapeHtml(s.summary || '')}</div>
              <div class="row-tags">
                <span class="meta-tag">${escapeHtml(s.duration || '~4 min')}</span>
                <span class="meta-tag ${isWeb ? 'sleep-web' : isAi ? 'sleep-ai' : 'snooze'}">${isWeb ? '🌐 Web MP3' : isAi ? '✨ AI Dream' : '📖 Built-In'}</span>
                <span class="meta-tag sound">${escapeHtml(scLabel)}</span>
                ${isCached ? '<span class="meta-tag sleep-ready">✓ Audio Ready</span>' : ''}
              </div>
            </div>
            <button class="sleep-play-pill" data-play-sleep="${escapeHtml(s.id)}" type="button">▶ Play</button>
            ${isAi ? `<button class="del-icon" data-del-sleep="${escapeHtml(s.id)}" type="button" title="Delete custom story">✕</button>` : ''}
          </div>`;
      })
      .join('');

    if ($('sleepVoiceSelect') && $('sleepVoiceSelect').value !== sd.voice_id) $('sleepVoiceSelect').value = sd.voice_id;
    if ($('sleepSoundscapeSelect') && $('sleepSoundscapeSelect').value !== sd.soundscape) $('sleepSoundscapeSelect').value = sd.soundscape;
    if ($('sleepAfterTimerSelect')) $('sleepAfterTimerSelect').value = String(sd.after_minutes ?? 5);
    if ($('sleepAmbVolRange')) $('sleepAmbVolRange').value = String(sd.ambient_volume ?? 42);
    if ($('sleepOverlayVol')) $('sleepOverlayVol').value = String(sd.ambient_volume ?? 42);
  }

  // Procedural Web Audio Soothing Sleep Soundscapes (100% offline, gentle fade-in/out!)
  function createFilteredNoiseBuffer(ctx, brown = false) {
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * w) / 1.02;
        data[i] = last * 3.2;
      } else {
        last = 0.85 * last + 0.15 * w;
        data[i] = last * 1.4;
      }
    }
    return buf;
  }

  function startSleepSoundscape(kind = 'rain_cabin', volPct = 42) {
    stopSleepSoundscape(false);
    if (!kind || kind === 'none') return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') ctx.resume();
      const master = ctx.createGain();
      const targetVol = Math.max(0.01, Math.min(0.65, (Number(volPct) / 100) * 0.55));
      master.gain.setValueAtTime(0.001, ctx.currentTime);
      master.gain.linearRampToValueAtTime(targetVol, ctx.currentTime + 2.2);
      master.connect(ctx.destination);

      const timers = [];
      const nodes = [];

      const addWarmPad = (freqs, gainVal = 0.045) => {
        freqs.forEach((f) => {
          const osc = ctx.createOscillator();
          const filt = ctx.createBiquadFilter();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = f;
          filt.type = 'lowpass';
          filt.frequency.value = 420;
          g.gain.value = gainVal;
          osc.connect(filt);
          filt.connect(g);
          g.connect(master);
          osc.start();
          nodes.push(osc);
        });
      };

      if (kind === 'rain_cabin') {
        const src = ctx.createBufferSource();
        src.buffer = createFilteredNoiseBuffer(ctx, false);
        src.loop = true;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1100;
        bp.Q.value = 0.45;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 2400;
        const g = ctx.createGain();
        g.gain.value = 0.42;
        src.connect(bp);
        bp.connect(lp);
        lp.connect(g);
        g.connect(master);
        src.start();
        nodes.push(src);
        addWarmPad([146.83, 220.0], 0.03);
        timers.push(setInterval(() => {
          if (Math.random() < 0.45) playSleepSfx('soft_thunder', true);
        }, 14000));
      } else if (kind === 'starship_hum') {
        addWarmPad([65.41, 98.0, 130.81, 196.0], 0.055);
        const src = ctx.createBufferSource();
        src.buffer = createFilteredNoiseBuffer(ctx, true);
        src.loop = true;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 220;
        const g = ctx.createGain();
        g.gain.value = 0.35;
        src.connect(lp);
        lp.connect(g);
        g.connect(master);
        src.start();
        nodes.push(src);
        timers.push(setInterval(() => playSleepSfx('star_sparkle', true), 9500));
      } else if (kind === 'ocean_waves') {
        const src = ctx.createBufferSource();
        src.buffer = createFilteredNoiseBuffer(ctx, true);
        src.loop = true;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 460;
        const waveGain = ctx.createGain();
        waveGain.gain.value = 0.32;
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.value = 0.11; // ~9-second breathing ocean swell
        lfoGain.gain.value = 0.24;
        lfo.connect(lfoGain);
        lfoGain.connect(waveGain.gain);
        src.connect(lp);
        lp.connect(waveGain);
        waveGain.connect(master);
        src.start();
        lfo.start();
        nodes.push(src, lfo);
        addWarmPad([130.81, 196.0], 0.025);
      } else if (kind === 'forest_night') {
        const src = ctx.createBufferSource();
        src.buffer = createFilteredNoiseBuffer(ctx, true);
        src.loop = true;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 340;
        const g = ctx.createGain();
        g.gain.value = 0.26;
        src.connect(lp);
        lp.connect(g);
        g.connect(master);
        src.start();
        nodes.push(src);
        addWarmPad([174.61, 261.63], 0.025);
        timers.push(setInterval(() => playSleepSfx('cricket_chirp', true), 4800));
      } else if (kind === 'lullaby_music') {
        addWarmPad([130.81, 196.0, 261.63], 0.032);
        const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 392.0, 329.63];
        let step = 0;
        const playNote = () => {
          if (!sleepAmbientEngine) return;
          const now = ctx.currentTime;
          const freq = scale[step % scale.length];
          const osc = ctx.createOscillator();
          const ng = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = freq;
          ng.gain.setValueAtTime(0.001, now);
          ng.gain.linearRampToValueAtTime(0.11, now + 0.08);
          ng.gain.exponentialRampToValueAtTime(0.001, now + 2.4);
          osc.connect(ng);
          ng.connect(master);
          osc.start(now);
          osc.stop(now + 2.5);
          step++;
        };
        playNote();
        timers.push(setInterval(playNote, 1850));
      }

      sleepAmbientEngine = { ctx, master, nodes, timers, kind };
      notifyParentMediaActivity();
    } catch (_) {}
  }

  function setSleepSoundscapeVolume(volPct) {
    if (!sleepAmbientEngine) return;
    try {
      const target = Math.max(0.001, Math.min(0.65, (Number(volPct) / 100) * 0.55));
      sleepAmbientEngine.master.gain.setTargetAtTime(target, sleepAmbientEngine.ctx.currentTime, 0.25);
    } catch (_) {}
  }

  function stopSleepSoundscape(fade = true) {
    if (!sleepAmbientEngine) return;
    const eng = sleepAmbientEngine;
    sleepAmbientEngine = null;
    notifyParentMediaActivity();
    eng.timers.forEach((t) => clearInterval(t));
    const teardown = () => {
      eng.nodes.forEach((n) => { try { n.stop(); } catch (_) {} });
      try { eng.ctx.close(); } catch (_) {}
    };
    if (fade) {
      try {
        eng.master.gain.setTargetAtTime(0.0005, eng.ctx.currentTime, 0.35);
        setTimeout(teardown, 900);
      } catch (_) { teardown(); }
    } else {
      teardown();
    }
  }

  function playSleepSfx(sfxName, subtle = false) {
    if (!sfxName) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') ctx.resume();
      const now = ctx.currentTime;
      const vol = subtle ? 0.055 : 0.095;

      if (sfxName === 'wind_chime' || sfxName === 'star_sparkle') {
        const notes = sfxName === 'star_sparkle' ? [523.25, 659.25, 783.99, 1046.5] : [392.0, 493.88, 587.33];
        notes.forEach((f, i) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = f;
          const t0 = now + i * 0.24;
          g.gain.setValueAtTime(0.001, t0);
          g.gain.linearRampToValueAtTime(vol, t0 + 0.05);
          g.gain.exponentialRampToValueAtTime(0.0008, t0 + 1.9);
          osc.connect(g);
          g.connect(ctx.destination);
          osc.start(t0);
          osc.stop(t0 + 2.0);
        });
      } else if (sfxName === 'soft_thunder' || sfxName === 'wave_swell') {
        const src = ctx.createBufferSource();
        src.buffer = createFilteredNoiseBuffer(ctx, true);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = sfxName === 'soft_thunder' ? 140 : 380;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(vol * 1.9, now + 0.9);
        g.gain.exponentialRampToValueAtTime(0.001, now + 3.2);
        src.connect(lp);
        lp.connect(g);
        g.connect(ctx.destination);
        src.start(now);
        src.stop(now + 3.3);
      } else if (sfxName === 'cricket_chirp') {
        for (let i = 0; i < 3; i++) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = 3900 + i * 60;
          const t0 = now + i * 0.12;
          g.gain.setValueAtTime(0.001, t0);
          g.gain.linearRampToValueAtTime(vol * 0.35, t0 + 0.015);
          g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.08);
          osc.connect(g);
          g.connect(ctx.destination);
          osc.start(t0);
          osc.stop(t0 + 0.09);
        }
      }
      setTimeout(() => { try { ctx.close(); } catch (_) {} }, 3800);
    } catch (_) {}
  }

  function requestSleepBackend(endpoint, payload) {
    if (IS_EMBEDDED) {
      return new Promise((resolve) => {
        const reqId = `slp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const timer = setTimeout(() => { pendingMorningCallbacks.delete(reqId); resolve({ ok: false, error: 'Timed out' }); }, 45000);
        pendingMorningCallbacks.set(reqId, (data) => { clearTimeout(timer); resolve(data || { ok: false }); });
        window.parent.postMessage({ type: 'bobbySleepApiRequest', requestId: reqId, endpoint, payload }, '*');
      });
    }
    const base = IS_PREVIEW ? '' : '.';
    return fetch(`${base}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then((r) => r.json()).catch((err) => ({ ok: false, error: err.message }));
  }

  function populateSleepStars() {
    const box = $('sleepStars');
    if (!box || box.children.length > 0) return;
    for (let i = 0; i < 42; i++) {
      const st = document.createElement('div');
      st.className = 'sleep-star';
      st.style.left = `${(Math.random() * 100).toFixed(1)}%`;
      st.style.top = `${(Math.random() * 100).toFixed(1)}%`;
      st.style.animationDelay = `${(Math.random() * 4).toFixed(2)}s`;
      st.style.animationDuration = `${(3 + Math.random() * 4).toFixed(2)}s`;
      box.appendChild(st);
    }
  }

  function playSlowBrowserSpeech(text) {
    return new Promise((resolve) => {
      if (!('speechSynthesis' in window)) return setTimeout(resolve, 3500);
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 0.76;
      u.pitch = 0.9;
      u.volume = 0.92;
      let done = false;
      const fin = () => { if (!done) { done = true; resolve(); } };
      sleepPlayer.skipSegFn = () => { window.speechSynthesis.cancel(); fin(); };
      u.onend = fin;
      u.onerror = fin;
      window.speechSynthesis.speak(u);
    });
  }

  function playAudioUrlAwait(url) {
    return new Promise((resolve) => {
      if (sleepNarratorAudio) {
        try { sleepNarratorAudio.pause(); sleepNarratorAudio.src = ''; } catch (_) {}
      }
      const audio = new Audio(url);
      audio.volume = 0.95;
      sleepNarratorAudio = audio;
      let done = false;
      const fin = (ok = true) => {
        if (done) return;
        done = true;
        sleepPlayer.skipSegFn = null;
        resolve(ok);
      };
      sleepPlayer.skipSegFn = () => {
        try { audio.pause(); } catch (_) {}
        fin(true);
      };
      audio.onended = () => fin(true);
      audio.onerror = () => fin(false);
      audio.play().catch(() => fin(false));
    });
  }

  async function sleepPauseWait(ms) {
    let elapsed = 0;
    while (elapsed < ms && sleepPlayer.active) {
      if (!sleepPlayer.paused) elapsed += 150;
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  async function playSleepStory(story) {
    if (!story) return;
    stopSleepStory();
    stopAllMorningMusic();
    populateSleepStars();

    const sd = getSleepData();
    const sc = sd.soundscape === 'none' ? 'none' : (story.soundscape || sd.soundscape || 'rain_cabin');
    sleepPlayer.active = true;
    sleepPlayer.paused = false;
    sleepPlayer.dimmed = false;
    sleepPlayer.story = story;
    sleepPlayer.segIdx = 0;

    $('sleepOverlay').classList.remove('dimmed');
    $('sleepDimBtn').textContent = '🌑 Dim';
    $('sleepPauseBtn').textContent = '⏸ Pause';
    $('sleepStageMoon').textContent = story.icon || '🌙';
    $('sleepStageTitle').textContent = story.title || 'Sleep Story';
    $('sleepPlaySoundTag').textContent = SOUNDSCAPE_LABELS[sc] || '🌧️ Ambient';
    $('sleepPlaySourceTag').textContent = story.source === 'web' ? '🌐 LIBRIVOX AUDIOBOOK' : '🎙️ SLOW CADENCE • 0.80×';
    $('sleepDriftTimer').style.display = 'none';
    $('sleepStageSfx').style.display = 'none';
    $('sleepOverlay').classList.add('active');
    renderMediaDock();

    startSleepSoundscape(sc, sd.ambient_volume ?? 42);

    if (story.source === 'web' && story.audioUrl) {
      $('sleepProgressPips').innerHTML = '<div class="morning-pip active"></div>';
      $('sleepStageText').textContent = `${story.summary || 'Classic bedtime audiobook.'} Streaming softly over ${SOUNDSCAPE_LABELS[sc] || 'ambient soundscape'}...`;
      $('sleepVoiceStatus').textContent = '🌐 Streaming public-domain LibriVox audiobook + layered soundscape';
      const ok = await playAudioUrlAwait(story.audioUrl);
      if (!ok && sleepPlayer.active) {
        $('sleepStageText').textContent = 'Could not reach Archive.org right now — try one of the Built-In Cozy Stories or AI Dream Builder!';
        await sleepPauseWait(3000);
      }
    } else {
      const segs = Array.isArray(story.segments) && story.segments.length
        ? story.segments
        : [{ sfx: 'wind_chime', text: story.summary || 'Close your eyes and drift peacefully into sweet dreams.' }];
      const voiceId = sd.voice_id || 'nPczCjzI2devNBz1zQrb';

      for (let i = 0; i < segs.length; i++) {
        if (!sleepPlayer.active) break;
        sleepPlayer.segIdx = i;
        const seg = segs[i];
        $('sleepProgressPips').innerHTML = segs
          .map((_, idx) => `<div class="morning-pip${idx < i ? ' done' : idx === i ? ' active' : ''}"></div>`)
          .join('');
        $('sleepStageText').style.opacity = '0.25';
        setTimeout(() => {
          if ($('sleepStageText')) {
            $('sleepStageText').textContent = seg.text;
            $('sleepStageText').style.opacity = '1';
          }
        }, 180);

        if (seg.sfx) {
          const sfxLabels = {
            wind_chime: '✨ Gentle wind chimes...',
            soft_thunder: '⛈️ Distant soft thunder...',
            wave_swell: '🌊 Calm ocean swell...',
            cricket_chirp: '🦗 Soft night crickets...',
            star_sparkle: '🌟 Starlight shimmer...',
          };
          $('sleepStageSfx').textContent = sfxLabels[seg.sfx] || '✨ Soft sound effect...';
          $('sleepStageSfx').style.display = 'inline-block';
          playSleepSfx(seg.sfx, false);
        } else {
          $('sleepStageSfx').style.display = 'none';
        }

        $('sleepVoiceStatus').textContent = `🎙️ Narrating part ${i + 1} of ${segs.length} (slow soothing cadence)...`;
        const ttsRes = await requestSleepBackend('/api/sleep/tts', {
          storyId: story.id,
          segIndex: i,
          voiceId,
          text: seg.text,
          speed: 0.80,
        });
        if (!sleepPlayer.active) break;

        if (ttsRes && ttsRes.ok && ttsRes.audioUrl) {
          $('sleepVoiceStatus').textContent = ttsRes.cached
            ? `⚡ Playing pre-generated soothing narration (part ${i + 1}/${segs.length})`
            : `🎙️ Soothing ElevenLabs narration • 0.80× cadence (part ${i + 1}/${segs.length})`;
          const played = await playAudioUrlAwait(ttsRes.audioUrl);
          if (!played && sleepPlayer.active) {
            await playSlowBrowserSpeech(seg.text);
          }
        } else {
          $('sleepVoiceStatus').textContent = `🎙️ Slow browser narrator (add ElevenLabs key on Slide 8 for studio voice!)`;
          await playSlowBrowserSpeech(seg.text);
        }

        if (!sleepPlayer.active) break;
        // Peaceful breathing pause between paragraphs so the ambient soundscape shines!
        await sleepPauseWait(1800);
      }
    }

    // Optional after-story ambient soundscape drift timer!
    const afterMins = Number(getSleepData().after_minutes || 0);
    if (sleepPlayer.active && afterMins > 0 && sc !== 'none') {
      $('sleepStageSfx').style.display = 'none';
      $('sleepStageText').textContent = 'Sweet dreams, Myles... gentle background soundscape will softly fade out.';
      $('sleepDriftTimer').style.display = '';
      $('sleepVoiceStatus').textContent = `🌙 Story finished — ambient drift active (${afterMins}m gentle fade)`;
      let remSec = Math.round(afterMins * 60);
      $('sleepDriftTimer').textContent = formatMmSs(remSec);
      await new Promise((resolve) => {
        let done = false;
        const fin = () => {
          if (done) return;
          done = true;
          clearInterval(sleepPlayer.driftInterval);
          sleepPlayer.driftInterval = null;
          sleepPlayer.skipSegFn = null;
          resolve();
        };
        sleepPlayer.skipSegFn = fin;
        sleepPlayer.driftInterval = setInterval(() => {
          if (!sleepPlayer.active) return fin();
          if (sleepPlayer.paused) return;
          remSec -= 1;
          $('sleepDriftTimer').textContent = formatMmSs(remSec);
          if (remSec <= 12 && remSec > 0) {
            setSleepSoundscapeVolume(((getSleepData().ambient_volume ?? 42) * remSec) / 12);
          }
          if (remSec <= 0) fin();
        }, 1000);
      });
    }

    stopSleepStory();
  }

  function stopSleepStory() {
    sleepPlayer.active = false;
    sleepPlayer.paused = false;
    if (sleepPlayer.driftInterval) {
      clearInterval(sleepPlayer.driftInterval);
      sleepPlayer.driftInterval = null;
    }
    if (sleepPlayer.skipSegFn) sleepPlayer.skipSegFn();
    if (sleepNarratorAudio) {
      try { sleepNarratorAudio.pause(); sleepNarratorAudio.src = ''; } catch (_) {}
      sleepNarratorAudio = null;
    }
    stopRoutineSpeech();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    if (!sleepAmbientPreviewing) stopSleepSoundscape(true);
    $('sleepOverlay')?.classList.remove('active', 'dimmed');
    renderMediaDock();
  }

  $('sleepDimBtn')?.addEventListener('click', () => {
    sleepPlayer.dimmed = !sleepPlayer.dimmed;
    $('sleepOverlay')?.classList.toggle('dimmed', sleepPlayer.dimmed);
    $('sleepDimBtn').textContent = sleepPlayer.dimmed ? '🌕 Bright' : '🌑 Dim';
  });
  $('sleepPauseBtn')?.addEventListener('click', () => {
    sleepPlayer.paused = !sleepPlayer.paused;
    $('sleepPauseBtn').textContent = sleepPlayer.paused ? '▶ Resume' : '⏸ Pause';
    if (sleepNarratorAudio) {
      if (sleepPlayer.paused) sleepNarratorAudio.pause();
      else sleepNarratorAudio.play().catch(() => {});
    }
    if ('speechSynthesis' in window) {
      if (sleepPlayer.paused) window.speechSynthesis.pause();
      else window.speechSynthesis.resume();
    }
  });
  $('sleepNextSegBtn')?.addEventListener('click', () => {
    if (sleepPlayer.skipSegFn) sleepPlayer.skipSegFn();
  });
  $('sleepStopBtn')?.addEventListener('click', stopSleepStory);

  $('sleepVoiceSelect')?.addEventListener('change', (e) => {
    saveSleepDataToStore({ ...getSleepData(), voice_id: e.target.value });
    refreshSleepCacheStatus();
  });
  $('sleepSoundscapeSelect')?.addEventListener('change', (e) => {
    const sc = e.target.value;
    saveSleepDataToStore({ ...getSleepData(), soundscape: sc });
    if (sleepAmbientPreviewing) startSleepSoundscape(sc, getSleepData().ambient_volume ?? 42);
  });
  $('sleepAfterTimerSelect')?.addEventListener('change', (e) => {
    saveSleepDataToStore({ ...getSleepData(), after_minutes: Number(e.target.value) });
  });
  const syncSleepVol = (val) => {
    const v = Number(val);
    if ($('sleepAmbVolRange')) $('sleepAmbVolRange').value = String(v);
    if ($('sleepOverlayVol')) $('sleepOverlayVol').value = String(v);
    setSleepSoundscapeVolume(v);
    cardsData.sleep_data = { ...getSleepData(), ambient_volume: v };
    savePreviewCards();
  };
  $('sleepAmbVolRange')?.addEventListener('input', (e) => syncSleepVol(e.target.value));
  $('sleepOverlayVol')?.addEventListener('input', (e) => syncSleepVol(e.target.value));

  $('sleepAmbientPreviewBtn')?.addEventListener('click', () => {
    const btn = $('sleepAmbientPreviewBtn');
    if (sleepAmbientPreviewing) {
      sleepAmbientPreviewing = false;
      stopSleepSoundscape(true);
      btn.classList.remove('playing');
      btn.textContent = '▶ Test Soundscape';
    } else {
      sleepAmbientPreviewing = true;
      const sd = getSleepData();
      startSleepSoundscape(sd.soundscape || 'rain_cabin', sd.ambient_volume ?? 42);
      btn.classList.add('playing');
      btn.textContent = '⏹ Stop Soundscape';
    }
  });

  // Auto-generate a custom AI Sleep Story
  $('sleepGenForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = $('sleepPromptInput');
    const btn = $('sleepGenBtn');
    const topic = (inp?.value || '').trim() || 'Drifting in a cozy wooden airship over glowing cloud islands at twilight';
    const length = $('sleepLengthSelect')?.value || 'medium';
    const sd = getSleepData();

    btn.disabled = true;
    btn.textContent = '✨ Writing...';
    try {
      const res = await requestSleepBackend('/api/sleep/generate', {
        topic,
        length,
        soundscape: sd.soundscape || 'rain_cabin',
      });
      if (!res.ok || !res.story) throw new Error(res.error || 'Could not generate story');
      const story = {
        id: `sleep-ai-${Date.now().toString(36)}`,
        source: 'ai',
        icon: res.story.icon || '🌙',
        accent: '#f472b6',
        title: res.story.title || 'Midnight Dream Adventure',
        duration: length === 'long' ? '~7 min' : length === 'short' ? '~2 min' : '~4 min',
        soundscape: res.story.soundscape || sd.soundscape || 'rain_cabin',
        summary: res.story.summary || topic.slice(0, 90),
        segments: Array.isArray(res.story.segments) ? res.story.segments : [],
      };
      const nextCustom = [story, ...(sd.custom_stories || [])].slice(0, 8);
      saveSleepDataToStore({ ...sd, custom_stories: nextCustom });
      if (inp) inp.value = '';
      playSleepStory(story);
    } catch (err) {
      const st = $('sleepPregenStatus');
      if (st) {
        st.style.display = 'block';
        st.textContent = `⚠️ ${err.message} (Make sure Gemini key is set on Slide 8!)`;
      }
    } finally {
      btn.disabled = false;
      btn.textContent = '✨ Create & Play';
    }
  });

  // 1-Click Pre-Generate Soothing ElevenLabs MP3s for all Built-In Sleep Stories!
  $('sleepPregenBtn')?.addEventListener('click', async () => {
    const btn = $('sleepPregenBtn');
    const statusEl = $('sleepPregenStatus');
    const voiceId = getSleepData().voice_id || 'nPczCjzI2devNBz1zQrb';
    const builtIns = BUILTIN_SLEEP_STORIES.filter((s) => s.source === 'builtin');
    const totalClips = builtIns.reduce((sum, s) => sum + (s.segments?.length || 0), 0);

    btn.disabled = true;
    btn.textContent = '⏳ Pre-Generating...';
    statusEl.style.display = 'block';

    let done = 0;
    let cachedNow = 0;
    let failed = 0;
    for (const story of builtIns) {
      let storyOk = true;
      for (let i = 0; i < (story.segments || []).length; i++) {
        done++;
        statusEl.textContent = `🎙️ Generating "${story.title}" (${done}/${totalClips}) in soothing 0.80× cadence...`;
        const res = await requestSleepBackend('/api/sleep/tts', {
          storyId: story.id,
          segIndex: i,
          voiceId,
          text: story.segments[i].text,
          speed: 0.80,
        });
        if (res && res.ok) cachedNow++;
        else {
          failed++;
          storyOk = false;
          if (res?.error && failed === 1) {
            statusEl.textContent = `❌ ${res.error}`;
          }
          break;
        }
      }
      if (storyOk) {
        sleepCachedStoryIds.add(story.id);
        renderSleepStories();
      }
      if (failed > 0) break;
    }

    btn.disabled = false;
    btn.textContent = '⚡ Pre-Gen Audio';
    if (failed === 0) {
      statusEl.textContent = `✅ All ${builtIns.length} built-in sleep stories (${cachedNow} soothing audio clips) are cached and ready for instant bedtime playback!`;
    }
  });

  setTimeout(refreshSleepCacheStatus, 400);

  // The lookout works offline. A saved, coarse area opts this device into weather.
  const areaKey = 'bobby_clock_area';
  let area = null;
  let report = null;
  let weatherGeneration = 0;
  const validArea = a => a && Number.isFinite(a.latitude) && Math.abs(a.latitude) <= 90 &&
    Number.isFinite(a.longitude) && Math.abs(a.longitude) <= 180;
  try {
    const saved = JSON.parse(localStorage.getItem(areaKey));
    if (validArea(saved)) area = saved;
  } catch (_) {}

  function skyCondition(code) {
    if (code === 0) return ['Clear', 0];
    if (code === 1) return ['Mostly clear', .12];
    if (code === 2) return ['Partly cloudy', .36];
    if (code === 3) return ['Overcast', .85];
    if ([45,48].includes(code)) return ['Fog', .8, 'mist'];
    if ([71,73,75,77,85,86].includes(code)) return ['Snow', .8, 'flurries'];
    if (code >= 95) return ['Thunderstorms', 1, 'showers'];
    if (code >= 51 && code <= 82) return [code < 60 ? 'Drizzle' : 'Rain', .85, 'showers'];
    return ['', 0];
  }

  // Scene selection changes the artwork only. Time and weather stay local.
  function preference(id, property, fallback) {
    const buttons = [...$(id).querySelectorAll('button')];
    const key = 'bobby_clock_' + property;
    function select(value) {
      for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset[property] === value));
      document.body.dataset[property] = value;
    }
    const saved = localStorage.getItem(key);
    select(buttons.some(btn=>btn.dataset[property]===saved) ? saved : fallback);
    for (const button of buttons) button.onclick = () => {
      select(button.dataset[property]);
      localStorage.setItem(key,button.dataset[property]);
      paintSky(new Date());
    };
  }
  preference('appearance','mode','auto');
  preference('scenes','scene','lake');

  function paintSky(now) {
    const card = $('homeClockCard');
    const minutes = now.getHours()*60 + now.getMinutes();
    const localMinutes = t => new Date(t*1000).getHours()*60 + new Date(t*1000).getMinutes();
    const today = report?.daily?.sunrise?.findIndex(t => t && new Date(t*1000).toDateString() === now.toDateString());
    const rise = today >= 0 ? localMinutes(report.daily.sunrise[today]) : 360;
    const set = today >= 0 && report.daily.sunset?.[today] ? localMinutes(report.daily.sunset[today]) : 1080;
    const day = minutes >= rise && minutes < set;
    const {mode} = document.body.dataset;
    const bedside = document.body.classList.contains('night-mode');
    document.body.dataset.appearance = bedside ? 'dark' : mode==='auto' ? (day?'light':'dark') : mode;
    $('appearanceNote').textContent = bedside ? 'Bedside Night Mode is active.' :
      mode==='auto' ? (today>=0 ? 'Follows local sunrise and sunset.' : 'Light from 6 AM to 6 PM without a forecast.') :
      'Stays ' + mode + ' until you change it.';
    const phase = day ? (minutes-rise)/(set-rise) : ((minutes-set+1440)%1440)/(1440-set+rise);
    const altitude = Math.sin(Math.PI*phase);
    const distance = Math.min(Math.abs(minutes-rise), Math.abs(minutes-set));
    const light = Math.min(1, Math.max(0, (distance-32)/70));
    card.style.setProperty('--scene-light', day ? 1 : 1 - .38*light);
    const [label, cover, effect] = skyCondition(report?.current.weather_code);
    const period = day ? 'day' : 'moon';
    card.classList.toggle('sky-moving', card.dataset.sky === period && distance > 1);
    card.dataset.sky = period;
    const x = 374 + phase*50;
    $('orb').style.transform = 'translate('+ x +'px,'+(307-199*altitude)+'px)';
    $('reflection').style.transform = 'translateX('+(x-378)+'px)';
    $('reflection').style.opacity = (1-cover)*.68;
    $('sun').style.display = day ? '' : 'none';
    $('moon').style.display = day ? 'none' : '';
    $('stars').style.opacity = day ? 0 : Math.min(1,distance/50)*(1-cover);
    $('orb').style.opacity = (1-cover*.87)*Math.min(1,distance/12);
    $('overcast').style.opacity = cover;
    $('mist').style.opacity = effect === 'mist' ? '.28' : '0';
    $('precipitation').setAttribute('fill', effect && effect !== 'mist' ? 'url(#'+effect+')' : 'none');
    const dusk = ['#14283c','#29506a','#cb847a','#ffbc80','#966773','#455572','#214459','#548392'];
    const palette = day
      ? ['#16557e','#46aade','#98daee','#ffedc1','#78aaba','#47869b','#246977','#64bacc']
      : ['#0c172c','#192d51','#454876','#886d96','#4a4666','#303c60','#1a3048','#3a5881'];
    const layers = document.querySelectorAll('#dusk stop,.lookout > .ridge');
    [...layers, document.querySelector('#lake stop')].forEach((el,i) => {
      const color = 'color-mix(in srgb,' + palette[i] + ' ' + light*100 + '%,' + dusk[i] + ')';
      el.style[el.tagName === 'stop' ? 'stopColor' : 'fill'] =
        'color-mix(in srgb,'+color+','+(day ? '#728693' : '#374357')+' '+cover*65+'%)';
    });
    $('clockWeather').textContent = report ? Math.round(report.current.temperature_2m)+'°F  '+label : '';
  }

  async function weatherJSON(endpoint, params) {
    const result = await fetch(endpoint + '?' + new URLSearchParams(params), {
      signal:AbortSignal.timeout(9000), referrerPolicy:'no-referrer', credentials:'omit', cache:'no-store'
    });
    if (!result.ok) throw Error('Weather unavailable');
    return result.json();
  }

  const onKiosk = !IS_PREVIEW && location.origin === 'http://localhost:8080';
  $('autoOptions').hidden = !onKiosk;
  if (onKiosk) area = null;
  $('wifiOptions').hidden = !onKiosk;
  function clockRequest(path, body) {
    return fetch('/api/clock/' + path, {method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(body), signal:AbortSignal.timeout(path==='join'?46000:14000)}).then(r=>{if(!r.ok) throw Error(); return r.json();});
  }
  let cityLabel = '';
  let profile = null;
  let automatic = false;
  let checking = false;
  let retryAt = 0;
  const profileKey = () => areaKey + ':' + profile;
  const picker = $('networkPicker');
  const secret = $('networkSecret');
  let selected, typingTimer;
  function clearSecret() {
    clearTimeout(typingTimer);
    secret.value = '';
    secret.type = 'password';
    $('showNetworkSecret').checked = false;
  }
  function keyboard(upper=false, symbols=false) {
    const rows = symbols ? ['1234567890', '!@#$%^&*()', '-_=+[]{}|', '~`\\:;\'"/?', '.,<>'] :
      ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
    $('networkKeys').replaceChildren();
    for (const row of [...rows.map(s=>[...(upper?s.toUpperCase():s)]),
                       [symbols?'ABC':'#+=', ...(symbols?[]:[upper?'abc':'Shift']), 'Space', '⌫']]) {
      const line = document.createElement('div');
      for (const key of row) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = key;
        btn.onclick = () => {
          if (key==='Shift'||key==='abc') return keyboard(!upper);
          if (key==='ABC'||key==='#+=') return keyboard(false,!symbols);
          secret.value = key==='⌫' ? secret.value.slice(0,-1) :
            (secret.value+(key==='Space'?' ':key)).slice(0,63);
          secret.dispatchEvent(new Event('input'));
        };
        line.append(btn);
      }
      $('networkKeys').append(line);
    }
  }
  secret.oninput = () => {
    clearTimeout(typingTimer);
    typingTimer = setTimeout(()=>picker.close(),90000);
  };
  $('showNetworkSecret').onchange = e => secret.type = e.target.checked ? 'text' : 'password';
  picker.onclose = () => { clearSecret(); $('networks').replaceChildren(); selected=null; };
  $('closeNetwork').onclick = () => picker.close();
  async function scanNetworks() {
    clearSecret();
    $('networkForm').hidden = true;
    $('networkScan').disabled = true;
    $('networks').replaceChildren();
    $('networkMessage').textContent = 'Looking for Wi-Fi…';
    try {
      const {networks} = await clockRequest('scan',{});
      if (!picker.open) return;
      $('networkMessage').textContent = networks.length ? 'Choose a personal WPA2 or WPA3 network.' : 'No networks found. Try scanning again.';
      for (const item of networks) {
        const button = document.createElement('button');
        button.className = 'sheet-btn';
        button.textContent = item.name + '  ·  ' + (item.connected?'Connected':!item.supported?'Unsupported':item.strength+'%');
        button.disabled = item.connected || !item.supported;
        button.onclick = () => {
          selected = item.id;
          $('networkMessage').textContent = item.name;
          $('networks').replaceChildren();
          $('networkForm').hidden = false;
          keyboard();
          secret.focus();
        };
        $('networks').append(button);
      }
    } catch (_) { $('networkMessage').textContent = 'Couldn’t scan. Check that Wi-Fi is on and try again.'; }
    finally { $('networkScan').disabled = false; }
  }
  $('openNetwork').hidden = !onKiosk;
  $('openNetwork').onclick = () => { picker.showModal(); scanNetworks(); };
  $('networkScan').onclick = scanNetworks;
  $('networkForm').onsubmit = async e => {
    e.preventDefault();
    if (!selected || $('networkJoin').disabled) return;
    if (secret.value.length < 8) {
      $('networkMessage').textContent = 'Enter at least 8 characters.';
      return;
    }
    const request = clockRequest('join',{id:selected,password:secret.value});
    clearSecret();
    $('networkForm').hidden = true;
    $('networkJoin').disabled = $('networkScan').disabled = true;
    $('networkMessage').textContent = 'Joining Wi-Fi…';
    try {
      await request;
      $('networkMessage').textContent = 'Connected. Checking weather settings…';
      checkNetwork();
    } catch (_) {
      $('networkMessage').textContent = 'Couldn’t join. Check the password or scan again.';
      $('networkForm').hidden = false;
    } finally { $('networkJoin').disabled = $('networkScan').disabled = false; }
  };

  async function checkNetwork(force=false) {
    if (!onKiosk) return;
    if (checking) {
      if (force) setTimeout(()=>checkNetwork(true),500);
      return;
    }
    checking = true;
    const before = weatherGeneration;
    try {
      const data = await clockRequest('network',{});
      if (before !== weatherGeneration) return;
      const changed = profile !== data.network || automatic !== data.automatic;
      automatic = data.automatic;
      $('autoCity').checked = automatic;
      if (changed || force) {
        profile = data.network;
        weatherGeneration++;
        area = report = null;
        cityLabel = '';
        retryAt = 0;
        paintSky(new Date());
        await shareForecast();
        if (!profile) {
          $('weatherStatus').textContent = 'Waiting for a network…';
          return;
        }
        const saved = JSON.parse(localStorage.getItem(profileKey()) || 'null');
        if (validArea(saved)) {
          area = saved;
          return refreshWeather();
        }
        $('weatherStatus').textContent = 'Off';
      }
      if (!profile || area || !automatic || Date.now()<retryAt) return;
      const version = ++weatherGeneration;
      retryAt = Date.now()+60000;
      $('weatherStatus').textContent = 'Estimating your city…';
      try {
        const city = await clockRequest('city',{network:profile});
        if (version !== weatherGeneration) return;
        if (!validArea(city.area)) throw Error();
        setArea(city.area, true);
      } catch (_) {
        if (version===weatherGeneration) $('weatherStatus').textContent = 'City unavailable. Retrying in a minute, or enter a ZIP.';
      }
    } catch (_) {
      $('weatherStatus').textContent = 'Waiting for Bobby…';
    } finally { checking=false; }
  }
  async function toggleCity(enabled,forget=false) {
    weatherGeneration++;
    try {
      await clockRequest('automatic',{enabled});
      if (forget || enabled) localStorage.removeItem(profileKey());
      if (forget) {
        for (const key of Object.keys(localStorage)) if (key===areaKey || key.startsWith(areaKey+':')) localStorage.removeItem(key);
      }
      await checkNetwork(true);
    } catch (_) {
      $('autoCity').checked = automatic;
      $('weatherStatus').textContent = 'Couldn’t change settings. Try again.';
    }
  }
  $('autoCity').onchange = e => toggleCity(e.target.checked);

  $('weatherWifi').onclick = async () => {
    const version = ++weatherGeneration;
    $('weatherWifi').disabled = true;
    $('weatherStatus').textContent = 'Checking nearby Wi-Fi…';
    try {
      const data = await clockRequest('wifi',{consent:true});
      if (version !== weatherGeneration) return;
      if (!validArea(data.area)) throw Error();
      setArea(data.area);
    } catch (_) {
      if (version === weatherGeneration) $('weatherStatus').textContent = 'No reliable Wi-Fi fix. Try a nearby ZIP.';
    } finally { $('weatherWifi').disabled = false; }
  };
  function shareForecast() {
    if (!onKiosk) return;
    const c = report?.current;
    const forecast = c ? {temp:c.temperature_2m, wind:c.wind_speed_10m,
      rain:c.precipitation_probability, condition:skyCondition(c.weather_code)[0]} : null;
    return clockRequest('forecast', {forecast, network:profile}).catch(()=>{ retryWeather(); });
  }
  let retryTimer;
  function retryWeather() {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(refreshWeather,60000);
  }
  async function refreshWeather() {
    clearTimeout(retryTimer);
    if (!area) return;
    const version = ++weatherGeneration;
    try {
      const data = await weatherJSON('https://api.open-meteo.com/v1/forecast', {
        latitude: area.latitude, longitude: area.longitude, current:'temperature_2m,weather_code,wind_speed_10m,precipitation_probability', wind_speed_unit:'mph',
        temperature_unit:'fahrenheit', daily:'sunrise,sunset', timezone:'auto', timeformat:'unixtime', forecast_days:2
      });
      if (version !== weatherGeneration) return;
      if (!Number.isFinite(data.current?.temperature_2m) || !Number.isInteger(data.current.weather_code)) throw Error();
      report = data;
      $('weatherStatus').textContent = (cityLabel || 'On') + ' · Updated ' + new Date().toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
    } catch (_) {
      if (version !== weatherGeneration) return;
      report = null;
      $('weatherStatus').textContent = 'Weather unavailable. Trying again in a minute.';
      retryWeather();
    }
    shareForecast();
    paintSky(new Date());
  }

  function setArea(coords, estimate=false) {
    if (onKiosk && !profile) { $('weatherStatus').textContent='Connect to Wi-Fi first.'; return; }
    cityLabel = estimate && coords.label ? coords.label + ' (estimated)' : '';
    weatherGeneration++;
    area = validArea(coords) ? {
      latitude: Math.round(coords.latitude*10)/10, longitude: Math.round(coords.longitude*10)/10
    } : null;
    try {
      if (!estimate) {
        const key = onKiosk ? profileKey() : areaKey;
        if (area) localStorage.setItem(key, JSON.stringify(area));
        else localStorage.removeItem(key);
      }
    } catch (_) {}
    report = null;
    shareForecast();
    $('weatherZip').value = '';
    $('weatherStatus').textContent = area ? 'Checking weather…' : 'Off';
    paintSky(new Date());
    refreshWeather();
  }

  $('weatherForget').onclick = () => onKiosk ? toggleCity(false,true) : setArea(null);
  $('weatherLocate').onclick = () => {
    const version = ++weatherGeneration;
    const fail = () => {
      if (version === weatherGeneration) $('weatherStatus').textContent = 'Location unavailable. Try a nearby US ZIP code.';
    };
    if (!navigator.geolocation) return fail();
    $('weatherStatus').textContent = 'Finding your area…';
    navigator.geolocation.getCurrentPosition(pos => {
      if (version === weatherGeneration) setArea(pos.coords);
    }, fail, {enableHighAccuracy:false, timeout:10000});
  };
  for (const digit of '1234567890⌫') {
    const button = document.createElement('button');
    button.textContent = digit;
    button.type = 'button';
    button.onclick = () => {
      const field = $('weatherZip');
      field.value = digit === '⌫' ? field.value.slice(0,-1) : (field.value+digit).slice(0,5);
    };
    $('weatherKeys').append(button);
  }
  $('weatherSearch').onsubmit = async event => {
    event.preventDefault();
    const version = ++weatherGeneration;
    $('weatherStatus').textContent = 'Finding your area…';
    try {
      const data = await weatherJSON('https://geocoding-api.open-meteo.com/v1/search', {
        name:$('weatherZip').value, count:1, countryCode:'US'
      });
      if (version !== weatherGeneration) return;
      if (!validArea(data.results?.[0])) throw Error();
      setArea(data.results[0]);
    } catch (_) {
      if (version === weatherGeneration) $('weatherStatus').textContent = 'Could not look up that ZIP. Try again.';
    }
  };
  if (onKiosk) { checkNetwork(); setInterval(checkNetwork, 10000); }
  else refreshWeather();
  setInterval(refreshWeather, 15*60*1000);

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

    if (h !== lastClockHour || min !== lastClockMin) paintSky(now);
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
    if (!IS_PREVIEW && !deviceCardsReady) return;
    const dayKey = `${now.toDateString()}-${hhmm}`;
    (cardsData.alarms || []).forEach((a) => {
      if (!IS_PREVIEW && a.enabled && a.time === hhmm && !triggeredAlarms.has(`${a.id}-${dayKey}`)) {
        triggeredAlarms.add(`${a.id}-${dayKey}`);
        // A kiosk restart during this minute must not replay an acknowledged alarm.
        const key = 'bobby.lastAlarm.' + a.id;
        try {
          if (localStorage.getItem(key) === dayKey) return;
          localStorage.setItem(key, dayKey);
        } catch (_) { /* in-memory guard still applies */ }
        triggerAlarmRing(a, 0);
      }
    });

    (cardsData.reminders || []).forEach((r) => {
      if (!r.done && r.alert_time && r.alert_time === hhmm && !triggeredReminders.has(`${r.id}-${dayKey}`)) {
        triggeredReminders.add(`${r.id}-${dayKey}`);
        triggerReminderRing(r);
      }
    });

    const nowSec = Date.now() / 1000;
    const dueSnoozes = snoozedAlarms.filter((s) => s.fireTs <= nowSec);
    if (dueSnoozes.length) {
      snoozedAlarms = snoozedAlarms.filter((s) => s.fireTs > nowSec);
      const firstDue = dueSnoozes[0];
      renderAllCards();
      triggerAlarmRing(firstDue.alarm, firstDue.snoozeCount);
    }
    document.querySelectorAll('.snooze-countdown-val').forEach((el) => {
      const rem = Math.max(0, Math.ceil(Number(el.dataset.fireTs || 0) - nowSec));
      el.textContent = `${String(Math.floor(rem / 60)).padStart(2, '0')}:${String(rem % 60).padStart(2, '0')}`;
    });
    updateSnoozeStatusPill();

    document.querySelectorAll('.timer-big-val').forEach((el) => {
      const rem = Math.max(0, Math.ceil(Number(el.dataset.endTs || 0) - nowSec));
      el.textContent = `${String(Math.floor(rem / 60)).padStart(2, '0')}:${String(rem % 60).padStart(2, '0')}`;
    });
    updateLiveTimerPill();

    (cardsData.timers || []).forEach((t) => {
      if (t.end_ts <= nowSec && !triggeredTimers.has(t.id)) {
        triggeredTimers.add(t.id);
        triggerRing('TIMER COMPLETE', t.label || 'Bobby-Dex Timer', { kind: 'timer', sound: t.sound || 'poke_chime' });
        apiPost('/api/cards/delete', { kind: 'timer', id: t.id });
      }
    });
  }
  setInterval(tickClock, 1000);
  tickClock();

  // ===== VOICE TRIGGER CONTROLS =====
  function startVoiceInput() {
    if (isMuted) {
      speakerNote('Mic off · Enable the microphone in Settings');
      return;
    }
    apiPost('/api/trigger');
  }
  $('talkCard').addEventListener('click', startVoiceInput);
  $('cornerBrand').addEventListener('click', startVoiceInput);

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
      cardsData.reminders.unshift({
        id: 'rem-' + Date.now(),
        text: body.text,
        time_hint: body.time_hint || 'Today',
        alert_time: body.alert_time || '',
        sound: body.sound || 'bouncy_marimba',
        done: false,
      });
      renderAllCards();
    } else if (path === '/api/cards/reminder/update') {
      const rem = (cardsData.reminders || []).find((r) => r.id === body.id);
      if (rem) {
        if (body.text !== undefined) rem.text = body.text;
        if (body.time_hint !== undefined) rem.time_hint = body.time_hint;
        if (body.alert_time !== undefined) rem.alert_time = body.alert_time;
        if (body.sound !== undefined) rem.sound = body.sound;
      }
      renderAllCards();
    } else if (path === '/api/cards/alarm') {
      cardsData.alarms.push({
        id: 'alm-' + Date.now(),
        time: body.time,
        label: body.label || 'Alarm',
        enabled: true,
        sound: body.sound || 'poke_chime',
        snooze_minutes: typeof body.snooze_minutes === 'number' ? body.snooze_minutes : 5,
        max_snoozes: typeof body.max_snoozes === 'number' ? body.max_snoozes : 3,
        snooze_behavior: body.snooze_behavior || 'standard',
        run_morning_routine: Boolean(body.run_morning_routine),
      });
      renderAllCards();
    } else if (path === '/api/cards/alarm/update') {
      const alm = (cardsData.alarms || []).find((a) => a.id === body.id);
      if (alm) {
        if (body.time !== undefined) alm.time = body.time;
        if (body.label !== undefined) alm.label = body.label;
        if (body.sound !== undefined) alm.sound = body.sound;
        if (typeof body.snooze_minutes === 'number') alm.snooze_minutes = body.snooze_minutes;
        if (typeof body.max_snoozes === 'number') alm.max_snoozes = body.max_snoozes;
        if (body.snooze_behavior !== undefined) alm.snooze_behavior = body.snooze_behavior;
        if (typeof body.run_morning_routine === 'boolean') alm.run_morning_routine = body.run_morning_routine;
      }
      renderAllCards();
    } else if (path === '/api/cards/morning') {
      cardsData.morning_routine = normalizeMorningRoutine(body.morning_routine);
      renderAllCards();
    } else if (path === '/api/cards/sleep') {
      cardsData.sleep_data = normalizeSleepData(body.sleep_data);
      renderAllCards();
    } else if (path === '/api/cards/timer') {
      const secs = body.seconds ? Math.max(2, Math.round(Number(body.seconds))) : Math.max(5, Math.round(Number(body.minutes || 5) * 60));
      cardsData.timers.unshift({ id: 'tmr-' + Date.now(), label: body.label || (body.seconds ? `${secs}s Timer` : `${body.minutes}m Timer`), duration_sec: secs, end_ts: Date.now() / 1000 + secs });
      renderAllCards();
    } else if (path === '/api/cards/toggle') {
      const key = body.kind === 'alarm' ? 'alarms' : body.kind === 'homework' ? 'homework' : 'reminders';
      const item = (cardsData[key] || []).find((i) => i.id === body.id);
      if (item) {
        if (body.kind === 'alarm') item.enabled = !item.enabled;
        else item.done = !item.done;
      }
      renderAllCards();
    } else if (path === '/api/cards/forget') {
      const facts = cardsData.memories || [];
      const i = facts.findIndex(m => m.id === body.id);
      if (i === -1 || !body.id || facts.some((m,j) => j !== i && m.id === body.id)) return { ok: false };
      facts.splice(i, 1);
      savePreviewCards();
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
    morning: { page: 3, slotId: 'morningMods', cardId: 'morningCard' },
    sleep: { page: 4, slotId: 'sleepMods', cardId: 'sleepCard' },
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
    if (t === 'query_morning_routine') {
      const r = getMorningRoutine();
      return {
        name: r.name,
        step_count: (r.steps || []).length,
        estimated_minutes: estimateRoutineMinutes(r.steps || []),
        music_source: r.music_source,
        running: morningRunner.active,
        steps: r.steps || [],
      };
    }
    if (t === 'query_sleep_stories') {
      const sd = getSleepData();
      return {
        count: getAllSleepStories().length,
        voice_id: sd.voice_id,
        soundscape: sd.soundscape,
        playing: sleepPlayer.active ? sleepPlayer.story?.title : null,
        stories: getAllSleepStories().map((s) => ({ id: s.id, title: s.title, source: s.source, duration: s.duration })),
      };
    }
    if (t === 'query_media_player') {
      return getMediaStateSnapshot();
    }
    return { error: `Unknown built-in tool ${tool}` };
  }

  async function dispatchUiCommand(cmd) {
    if (!cmd || typeof cmd !== 'object') return;
    const t = String(cmd.type || '').toLowerCase();

    if (t === 'forget_fact') {
      showFacts(cmd);
      return;
    }
    if (isNavUiAction(cmd)) closeChoice();
    if (t === 'stop_everything') {
      stopEverything();
      return;
    }

    if (t === 'qa_tap') {
      if (typeof cmd.page === 'number') goToPage(cmd.page);
      if (cmd.uiCommand && typeof cmd.uiCommand === 'object') {
        dispatchUiCommand(cmd.uiCommand);
      }
      if (cmd.selector) {
        const el = document.querySelector(cmd.selector);
        if (el) el.click();
      }
      return;
    }

    if (t === 'voice_capture_pause_media') {
      pauseMediaForVoiceCapture();
      return;
    }

    if (t === 'voice_capture_resume_media') {
      resumeMediaAfterVoiceCapture();
      return;
    }

    if (t === 'reload_hud') {
      setTimeout(() => window.location.reload(), 120);
      return;
    }

    if (t === 'play_music' && cmd.query) {
      playMusicQuery(cmd.query, {
        cleanOnly: cmd.clean_only,
        provider: cmd.provider || 'ytmusic',
        trackIndex: cmd.track_index || 0,
      });
      return;
    }

    if (t === 'pause_music') {
      pauseBobbyMedia();
      return;
    }

    if (t === 'resume_music') {
      resumeBobbyMedia();
      return;
    }

    if (t === 'stop_music') {
      stopBobbyMedia();
      return;
    }

    if (t === 'next_track') {
      if (morningRunner.active) {
        skipMorningStep();
      } else {
        nextBobbyTrack();
      }
      return;
    }

    if (t === 'snooze_alarm') {
      snoozeActiveAlarm();
      return;
    }

    if (t === 'start_morning_routine') {
      goToPage(3);
      startMorningRoutine(Boolean(cmd.fast));
      return;
    }

    if (t === 'stop_morning_routine') {
      stopMorningRoutine();
      return;
    }

    if (t === 'skip_morning_step') {
      skipMorningStep();
      return;
    }

    if (t === 'play_sleep_story') {
      goToPage(4);
      const stories = getAllSleepStories();
      const needle = String(cmd.title || cmd.story_id || '').toLowerCase().trim();
      const topic = String(cmd.topic || '').trim();
      const matched = needle
        ? stories.find((s) => s.id === needle || String(s.title || '').toLowerCase().includes(needle))
        : null;
      if (matched) {
        playSleepStory(matched);
      } else if (topic) {
        if ($('sleepPromptInput')) $('sleepPromptInput').value = topic;
        $('sleepGenForm')?.requestSubmit();
      } else {
        playSleepStory(stories[0]);
      }
      return;
    }

    if (t === 'stop_sleep_story') {
      stopSleepStory();
      return;
    }

    if (t === 'dismiss_ring' || t === 'stop_timer' || t === 'cancel_timer' || t === 'dismiss_alarm' || t === 'stop_alarm') {
      closeRingOverlay(false);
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
        handlePreview('/api/cards/reminder', {
          text: cmd.text,
          time_hint: cmd.time_hint || 'Today',
          alert_time: cmd.alert_time || '',
          sound: cmd.sound || 'bouncy_marimba',
        });
        return;
      }
      if (t === 'complete_reminder') {
        const needle = String(cmd.text || '').toLowerCase().trim();
        const found = (cardsData.reminders || []).find((r) => (cmd.id && r.id === cmd.id) || (needle && String(r.text || '').toLowerCase().includes(needle)));
        if (found) { found.done = true; renderAllCards(); }
        return;
      }
      if (t === 'add_alarm' && cmd.time) {
        handlePreview('/api/cards/alarm', {
          time: cmd.time,
          label: cmd.label || 'Bobby Alarm',
          sound: cmd.sound || 'poke_chime',
          snooze_minutes: typeof cmd.snooze_minutes === 'number' ? cmd.snooze_minutes : 5,
          max_snoozes: typeof cmd.max_snoozes === 'number' ? cmd.max_snoozes : 3,
          snooze_behavior: cmd.snooze_behavior || 'standard',
          run_morning_routine: Boolean(cmd.run_morning_routine),
        });
        return;
      }
      if (t === 'update_alarm') {
        const needle = String(cmd.label || '').toLowerCase().trim();
        const found = (cardsData.alarms || []).find((a) => (cmd.id && a.id === cmd.id) || (needle && String(a.label || '').toLowerCase().includes(needle))) || (cardsData.alarms || [])[0];
        if (found) {
          handlePreview('/api/cards/alarm/update', { id: found.id, ...cmd });
        }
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
      if (t === 'set_morning_routine' && Array.isArray(cmd.steps)) {
        const steps = cmd.steps.map((s, idx) => ({
          id: s.id || `st-${Date.now().toString(36)}-${idx}`,
          ...s,
        }));
        saveMorningRoutineToStore({ ...getMorningRoutine(), steps });
        goToPage(3);
        return;
      }
      if (t === 'remember_fact' && cmd.fact) {
        const clean = String(cmd.fact).trim();
        if (!Array.isArray(cardsData.memories)) cardsData.memories = [];
        if (clean && !cardsData.memories.some((m) => String(m.fact || '').toLowerCase() === clean.toLowerCase())) {
          cardsData.memories.unshift({
            id: 'mem-' + crypto.getRandomValues(new Uint32Array(2)).join('-'),
            fact: clean,
            category: String(cmd.category || 'personal').toLowerCase(),
            saved_at: new Date().toLocaleString(),
          });
          savePreviewCards();
        }
        return;
      }

    }

    if (t === 'open_page' && typeof cmd.page === 'number') {
      closeOverlay();
      goToPage(cmd.page);
      return;
    }

    if (t === 'open_app') {
      closeOverlay();
      let matchedId = String(cmd.appId || '').trim();
      const needle = String(cmd.name || cmd.title || '').toLowerCase().trim();
      if (!matchedId && needle) {
        const cards = Array.from(document.querySelectorAll('.custom-app-card'));
        const found = cards.find((c) => {
          const ttl = (c.querySelector('.custom-app-title')?.textContent || '').toLowerCase();
          return ttl.includes(needle) || needle.split(/\s+/).some((w) => w.length > 3 && ttl.includes(w));
        });
        if (found) matchedId = found.dataset.appId || '';
      }
      goToPage(5);
      if (matchedId) {
        highlightCustomCards([matchedId]);
      } else {
        const firstCard = document.querySelector('.custom-app-card');
        if (firstCard && firstCard.dataset.appId) highlightCustomCards([firstCard.dataset.appId]);
      }
      return;
    }

    if (cmd.type === 'app_tool_call' || (cmd.type === 'app_command' && (cmd.appId || cmd.name))) {
      closeOverlay();
      const requestId = cmd.requestId || null;
      let appId = String(cmd.appId || '').trim();
      const needle = String(cmd.name || '').toLowerCase().trim();
      if (!appId && needle) {
        const found = Array.from(document.querySelectorAll('.custom-app-card')).find((c) =>
          (c.querySelector('.custom-app-title')?.textContent || '').toLowerCase().includes(needle)
        );
        if (found) appId = found.dataset.appId || '';
      }
      const tool = String(cmd.tool || cmd.command || '').trim();
      const params = cmd.params && typeof cmd.params === 'object' ? cmd.params : {};

      // Built-in card query (used in Studio preview simulator)
      if (appId.startsWith('builtin-')) {
        const res = runPreviewBuiltinQuery(appId, tool, params);
        const pageForBuiltin =
          appId === 'builtin-quests' ? 1 : appId === 'builtin-alarms' ? 2 : appId === 'builtin-morning' ? 3 : appId === 'builtin-sleep' ? 4 : 0;
        goToPage(pageForBuiltin);
        sendToolResultOut(requestId, appId, tool, res, null);
        return;
      }

      // Switch to the app's page and pulse it so Myles sees it react!
      if (appId) highlightCustomCards([appId]);
      if (!tool || tool.toLowerCase() === 'open' || tool.toLowerCase() === 'launch') {
        goToPage(5);
        if (appId) highlightCustomCards([appId]);
        sendToolResultOut(requestId, appId, tool || 'open', { ok: true, opened: true }, null);
        return;
      }

      const binding = mountedTools.get(appId)?.find(t => t.name === tool && t.enabled !== false);
      if (!binding || (cmd.queryOnly && binding.kind !== 'query') || Array.isArray(params)) {
        sendToolResultOut(requestId, appId, tool, null, 'Tool unavailable or invalid arguments.');
        return;
      }
      for (const [key, type] of Object.entries(binding.params || {})) {
        if (['number','boolean','string'].includes(type) && key in params && typeof params[key] !== type) {
          sendToolResultOut(requestId, appId, tool, null, 'Check the type of ' + key);
          return;
        }
      }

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

  // A standalone app gets its own snapshot, never access to the HUD's origin.
  const mountedTools = new Map();
  function savedValues(id) {
    const prefix = 'bobby_app_' + id + '_';
    const entries = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key.startsWith(prefix)) entries.push([key.slice(prefix.length), localStorage.getItem(key)]);
    }
    return JSON.stringify(entries).replaceAll('<', '\\u003c');
  }

  async function handleCardMessage(e) {
    const frame = [...document.querySelectorAll('.custom-app-frame')].find(f => f.contentWindow === e.source);
    const appId = frame?.closest('.custom-app-card')?.dataset.appId;
    if (!appId || appId !== e.data.appId) return;
    const { type, requestId, tool, result, error, state, key, value } = e.data;
    if (type === 'bobbyControl') {
      const {event,control,input} = e.data;
      if (['tap','submit','change'].includes(event)) activity(event,{app:appId,control,input});
      return;
    }
    if (type === 'bobbyInnerAppState') {
      if (appId === SCANNER_ID) {
        const prev = reportedAppStates[appId] || {};
        if (state?.pokedexId && prev.pokedexId!==state.pokedexId)
          activity('card',{app:appId,subject:state.currentPokemon,number:state.pokedexId});
        if (state?.choiceCount && state.choiceCount!==prev.choiceCount)
          activity('choices',{app:appId,number:state.choiceCount,choices:state.options?.join(', ')});
      }
      publishAppState(appId, appId === SCANNER_ID
        ? { ...reportedAppStates[appId], ...state, visible:scannerVisible() } : state || {});
    }
    if (type === 'bobbyInnerToolResult' && requestId) sendToolResultOut(requestId, appId, tool, result, error);
    if (type === 'bobbySave' && typeof key === 'string' && typeof value === 'string') {
      try { localStorage.setItem('bobby_app_' + appId + '_' + key, value); } catch (_) {}
    }
    if (type !== 'bobbyLookup') return;
    const { kind, query, limit } = e.data;
    const url = kind === 'images'
      ? '/api/apps/image-search?' + new URLSearchParams({ q: query, limit, source:appId === SCANNER_ID ? 'pokedex' : 'images' })
      : '/api/apps/proxy?' + new URLSearchParams({ url: query });
    const reply = { type: 'bobbyLookupResult', requestId };
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      reply.data = await response.json();
    } catch (_) {
      reply.error = 'Lookup unavailable. Try again later.';
    }
    frame.contentWindow?.postMessage(reply, '*');
  }

  // Tool handlers return a description of the next turn. Only the engine may open a mic.
  function conversationTools() {
    const say = spoken=>({mode:'complete',spoken});
    return {
      say, complete:say,
      ask:spoken=>({mode:'answer',spoken}),
      choose:(spoken,choices)=>({mode:'choose',spoken,choices:choices.slice(0,3)}),
      confirm:spoken=>({mode:'confirm',spoken}),
      present:spoken=>({mode:'explore',spoken})
    };
  }
  function buildAppSrcDoc(app) {
    const fontUrl = new URL('./noto-emoji.woff2', location.href).href;
    const safeCss = String(app.css || '');
    const safeHtml = String(app.html || '');
    const safeJs = String(app.js || '').replace(/<\/script>/gi, '<\\/script>');
    const accent = String(app.accent || '#38bdf8');
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src ${fontUrl}; img-src https: data: blob:; media-src https: blob: data:; base-uri 'none'; form-action 'none'">
<style>
  @font-face { font-family:"Noto Emoji"; src:url("${fontUrl}") format("woff2"); unicode-range:U+2190-2BFF,U+1F000-1FAFF; font-display:swap; }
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
    --font-display: system-ui, "Noto Emoji", sans-serif;
    --font-body: system-ui, "Noto Emoji", sans-serif;
    --font-mono: ui-monospace, "DejaVu Sans Mono", "Noto Emoji", monospace;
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
    (${observeControls.toString()})(data=>parent.postMessage({type:'bobbyControl', appId:__appId, ...data},'*'));

    window.addEventListener('message', async function(ev) {
      if (ev.source !== window.parent || !ev.data || (ev.data.type !== 'bobbyToolCall' && ev.data.type !== 'bobbyVoiceCommand')) return;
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
    window.addEventListener('message',ev=>{
      if (ev.source!==parent || ev.data?.type!=='bobbyListening') return;
      const hint=document.querySelector('.dex-lesson:not([hidden]) > p:last-child');
      if (hint && document.querySelector('.dex-options button img, .dex-options div button')) {
        if (!hint.dataset.rest) hint.dataset.rest=hint.textContent;
        hint.textContent=ev.data.hint || hint.dataset.rest;
      }
    });
    const saved = new Map(${savedValues(app.id)});
    let serial = 0;
    const lookups = new Map();
    function lookup(kind, query, limit) {
      return new Promise((resolve, reject) => {
        const requestId = ++serial;
        lookups.set(requestId, { resolve, reject });
        window.parent.postMessage({ type: 'bobbyLookup', appId: __appId, requestId, kind, query, limit }, '*');
      });
    }
    window.addEventListener('message', ev => {
      if (ev.source !== window.parent || ev.data?.type !== 'bobbyLookupResult') return;
      const { requestId, data, error } = ev.data;
      const pending = lookups.get(requestId);
      if (!pending) return;
      lookups.delete(requestId);
      if (error) pending.reject(Error(error));
      else pending.resolve(data);
    });
    window.api = {
      ...(${conversationTools.toString()})(),
      accent: ${JSON.stringify(accent)},
      save(key, val) {
        const value = JSON.stringify(val);
        saved.set(String(key), value);
        window.parent.postMessage({ type: 'bobbySave', appId: __appId, key: String(key), value }, '*');
      },
      load(key, fallback) {
        try { return JSON.parse(saved.get(String(key))); } catch (_) { return fallback; }
      },
      reportState(state) { window.parent.postMessage({ type: 'bobbyInnerAppState', appId: __appId, state: state || {} }, '*'); },
      onToolCall(fn) { if (typeof fn === 'function') __toolHandlers.push(fn); },
      onVoiceCommand(fn) { if (typeof fn === 'function') __toolHandlers.push(fn); },
      searchImages(query, limit = 4) { return lookup('images', String(query), limit); },
      fetchJson(url) { return lookup('json', String(url)); }
    };
    window.addEventListener('error', function(ev) {
      var box = document.createElement('div');
      box.style.cssText = 'margin-top:8px;padding:8px 10px;border-radius:10px;background:rgba(244,63,94,0.18);border:1px solid rgba(244,63,94,0.5);color:#fda4af;font-family:monospace;font-size:12px;';
      box.textContent = 'App Error: ' + (ev.message || 'Unknown script error');
      document.body.appendChild(box);
    });
  <\/script>
  <script>
    ${app.id === SCANNER_ID && dexRows && typeof scannerControls === 'function'
      ? `window.api.scanner = load => (${scannerControls.toString()})((${createDex.toString()})(${JSON.stringify(dexRows).replaceAll('<', '\\u003c')}),root,api,load);`
      : ''}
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
        if (firstTargetPage === null) firstTargetPage = 5;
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
        ...conversationTools(),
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
        async searchImages(query, limit = 4) {
          const res = await fetch(`${window.location.origin}/api/apps/image-search?q=${encodeURIComponent(String(query || ''))}&limit=${encodeURIComponent(String(limit || 4))}`);
          return res.json();
        },
        async fetchJson(url) {
          const u = String(url || '').trim();
          try {
            const direct = await fetch(u);
            if (direct.ok) return await direct.json();
          } catch (_) {}
          const prox = await fetch(`${window.location.origin}/api/apps/proxy?url=${encodeURIComponent(u)}`);
          return prox.json();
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
      if (!dexRows && allApps.some(a => a.id === SCANNER_ID)) {
        try {
          const rows = await (await fetch('./pokedex.json')).json();
          if (Array.isArray(rows)) dexRows = rows;
        } catch (_) { /* Other mini apps must still mount. */ }
      }

      const builtInMods = [];
      const standaloneApps = [];
      mountedTools.clear();
      allApps.forEach((app) => {
        mountedTools.set(app.id, app.tools || app.voiceCommands || []);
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
          iframe.title = app.title;
          iframe.setAttribute('sandbox', 'allow-scripts');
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
    if (e.source !== window.parent || e.origin !== location.origin) {
      handleCardMessage(e);
      return;
    }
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
    if (e.data.type === 'getStudioSnapshot' && IS_EMBEDDED) {
      window.parent.postMessage(
        { type: 'bobbyStudioSnapshot', cards: cardsData, appStates: reportedAppStates, mediaState: getMediaStateSnapshot() },
        '*'
      );
    }
    if (e.data.type === 'bobbyProfileConfig') {
      if (e.data.birthday) userProfileConfig.birthday = e.data.birthday;
      if (e.data.ageFilter) userProfileConfig.ageFilter = e.data.ageFilter;
      syncUserProfileSettingsUi();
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
    if (e.data.type === 'bobbyStudioSpeakDone' && e.data.requestId) {
      const fn = pendingMorningCallbacks.get(e.data.requestId);
      if (fn) {
        pendingMorningCallbacks.delete(e.data.requestId);
        fn();
      }
    }
    if (e.data.type === 'bobbyMorningApiResponse' && e.data.requestId) {
      const fn = pendingMorningCallbacks.get(e.data.requestId);
      if (fn) {
        pendingMorningCallbacks.delete(e.data.requestId);
        fn(e.data.data);
      }
    }
    if (e.data.type === 'bobbySleepApiResponse' && e.data.requestId) {
      const fn = pendingMorningCallbacks.get(e.data.requestId);
      if (fn) {
        pendingMorningCallbacks.delete(e.data.requestId);
        fn(e.data.data);
      }
    }
    if (e.data.type === 'factoryResetSimulator') {
      factoryResetSimulator();
    }
  });

  function factoryResetSimulator() {
    if (!IS_PREVIEW) return;
    setArea(null);
    closeChoice();
    endQuietTime();
    stopBobbyMedia();
    stopMorningRoutine();
    stopSleepStory();
    sleepAmbientPreviewing = false;
    stopSleepSoundscape(false);
    closeRingOverlay(false);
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
    triggeredReminders = new Set();
    triggeredTimers = new Set();
    snoozedAlarms = [];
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
    if ($('simQuick5sTimerBtn')) {
      $('simQuick5sTimerBtn').style.display = 'inline-block';
      $('simQuick5sTimerBtn').addEventListener('click', () => {
        handlePreview('/api/cards/timer', { seconds: 5, label: '5s Test Timer' });
      });
    }
    $('previewFabWrap').classList.add('visible');
    $('previewFab').addEventListener('click', () => $('previewPopover').classList.toggle('open'));
    $('previewPopover').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-demo]');
      if (!btn) return;
      $('previewPopover').classList.remove('open');
      const act = btn.dataset.demo;
      if (act === 'test-alarm') {
        const snoozed = snoozedAlarms[0];
        if (snoozed) {
          snoozedAlarms = snoozedAlarms.slice(1);
          renderAllCards();
          triggerAlarmRing(snoozed.alarm, snoozed.snoozeCount);
        } else {
          const alm = (cardsData.alarms || []).find((a) => a.enabled) || (cardsData.alarms || [])[0];
          if (alm) triggerAlarmRing(alm, 0);
          else triggerRing('ALARM • TEST', 'Test Wake-Up Alarm', { kind: 'alarm', sound: 'poke_chime' });
        }
      } else if (act === 'timer-5s') {
        handlePreview('/api/cards/timer', { seconds: 5, label: '5s Test Timer' });
        goToPage(2);
      } else if (act === 'ring-timer') {
        const running = (cardsData.timers || [])[0];
        if (running) {
          triggeredTimers.add(running.id);
          triggerRing('TIMER COMPLETE', running.label || 'Bobby-Dex Timer', { kind: 'timer', sound: running.sound || 'poke_chime' });
          apiPost('/api/cards/delete', { kind: 'timer', id: running.id });
        } else {
          triggerRing('TIMER COMPLETE', 'Test Study Timer', { kind: 'timer', sound: 'poke_chime' });
        }
      } else if (act === 'listen') setVisualState('LISTENING', 'Listening... ask Bobby anything!');
      else if (act === 'think') setVisualState('THINKING', '"How does Pikachu generate electricity?"');
      else if (act === 'summary') runDemoSummary();
      else if (act === 'idle') {
        appState = 'IDLE';
        closeOverlay();
        setVisualState('IDLE', '');
      }
    });
  } else {
    let loadedHudVersion = null;
    function connectSSE() {
      const es = new EventSource('./events');
      es.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'init') {
            const d = msg.data || {};
            if (d.hudVersion) {
              if (loadedHudVersion && loadedHudVersion !== d.hudVersion) {
                window.location.reload();
                return;
              }
              if (loadedHudVersion && onKiosk) checkNetwork(true);
              loadedHudVersion = d.hudVersion;
            }
            if (d.wakeWord) {
              wakeWord = d.wakeWord;
              $('wakeHint').textContent = `Say "${wakeWord}" or tap`;
              $('settingsWake').textContent = wakeWord;
            }
            if (d.model) $('settingsModel').textContent = d.model;
            if (d.userBirthday) userProfileConfig.birthday = d.userBirthday;
            if (d.ageFilter) userProfileConfig.ageFilter = d.ageFilter;
            syncUserProfileSettingsUi();
            refreshScannerState();
            previousPlayback = undefined;
            notifyParentMediaActivity();
            if (d.cards) { cardsData = d.cards; deviceCardsReady = true; }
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
        setTimeout(connectSSE, 500);
      };
    }
    connectSSE();
  }
})();
