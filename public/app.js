(() => {
  const $ = (id) => document.getElementById(id);

  // --- State ---
  let currentSlide = 1; // Starts on Slide 1 (Opening Cartoon!); Slide 0 is Dad Prep via top bar
  let authMode = localStorage.getItem('bobby_authMode') || 'pass';
  let autoNarrate = localStorage.getItem('bobby_autoNarrate') !== '0';
  let completedSlides = new Set(JSON.parse(localStorage.getItem('bobby_done_v2') || '[]'));
  let piSourceCache = null;
  let lastSandboxReply = '';

  // Active ElevenLabs narrator playback state
  let narratorAudio = null;
  let narratorRaf = null;
  let activeSpeakBtn = null;
  let activeSpeakBox = null;
  let activeTextEl = null;
  let activeOriginalText = '';

  const slides = Array.from(document.querySelectorAll('.slide'));
  const stepBtns = Array.from(document.querySelectorAll('#sidebarNav .step-btn'));

  // --- Persist Form Fields (Browser localStorage + Local Gitignored .env Vault!) ---
  const persistFields = [
    'sshHost',
    'sshUser',
    'sshKeyPath',
    'geminiKey',
    'geminiModel',
    'geminiModelCustom',
    'elevenKey',
    'elevenVoiceId',
    'wakeModel',
    'wakeThreshold',
    'persona',
    'mylesVoiceSelect',
    'profileLikesExtra',
    'profileDislikes',
    'profileNotes',
  ];

  const VAULT_SYNC_FIELDS = [
    'geminiKey',
    'geminiModel',
    'geminiModelCustom',
    'elevenKey',
    'elevenVoiceId',
    'wakeModel',
    'wakeThreshold',
    'sshHost',
    'sshUser',
    'sshKeyPath',
    'profileBirthday',
    'profileAgeFilter',
    'persona',
  ];

  let vaultSaveTimer = null;
  const pendingVaultPatch = {};

  function updateLocalVaultBadge(text, ok = true) {
    const badge = $('localVaultBadge');
    if (!badge) return;
    badge.textContent = text;
    badge.style.color = ok ? '#6ee7b7' : 'var(--text-dim)';
  }

  function queueLocalVaultSave(field, value, allowClear = false) {
    if (!VAULT_SYNC_FIELDS.includes(field)) return;
    pendingVaultPatch[field] = String(value ?? '');
    clearTimeout(vaultSaveTimer);
    vaultSaveTimer = setTimeout(async () => {
      const fields = { ...pendingVaultPatch };
      Object.keys(pendingVaultPatch).forEach((k) => delete pendingVaultPatch[k]);
      try {
        const res = await fetch('/api/local-vault', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fields, allowClear }),
        });
        if (res.ok) {
          updateLocalVaultBadge('🔒 Auto-saved to local .env (persists across browsers & resets!)', true);
        }
      } catch (_) {}
    }, 350);
  }

  async function hydrateFromLocalVault() {
    try {
      const res = await fetch('/api/local-vault', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const vault = data?.vault || {};
      const seedPatch = {};
      let restoredCount = 0;

      VAULT_SYNC_FIELDS.forEach((id) => {
        const el = $(id);
        const vaultVal = typeof vault[id] === 'string' ? vault[id].trim() : '';
        const storageKey =
          id === 'profileBirthday'
            ? 'bobby_profile_birthday'
            : id === 'profileAgeFilter'
              ? 'bobby_profile_ageFilter'
              : 'bobby_' + id;
        const localVal = String(localStorage.getItem(storageKey) || (el ? el.value : '') || '').trim();

        if (vaultVal && (!localVal || !localStorage.getItem(storageKey))) {
          // Restore from local .env into this browser!
          if (el) el.value = vaultVal;
          localStorage.setItem(storageKey, vaultVal);
          restoredCount++;
        } else if (!vaultVal && localVal && (id === 'geminiKey' || id === 'elevenKey' || localStorage.getItem(storageKey))) {
          // Seed local .env from existing browser localStorage!
          seedPatch[id] = localVal;
        }
      });

      syncCustomModelInput();
      if ($('thresholdVal')) $('thresholdVal').textContent = Number($('wakeThreshold')?.value || 0.5).toFixed(2);
      if (typeof refreshProfilePreview === 'function') refreshProfilePreview();

      if (Object.keys(seedPatch).length > 0) {
        await fetch('/api/local-vault', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fields: seedPatch, allowClear: false }),
        });
        updateLocalVaultBadge('🔒 Backed up your keys to local .env (gitignored!)', true);
      } else if (restoredCount > 0) {
        updateLocalVaultBadge(`🔒 Restored ${restoredCount} saved key(s) from local .env!`, true);
      } else if (data?.hasEnvFile && (vault.geminiKey || vault.elevenKey)) {
        updateLocalVaultBadge('🔒 Keys synced with local .env (gitignored)', true);
      }
    } catch (_) {}
  }

  persistFields.forEach((id) => {
    const el = $(id);
    if (!el) return;
    let saved = localStorage.getItem('bobby_' + id);
    if (id === 'geminiModel' && saved && /^gemini-2\./.test(saved)) {
      saved = 'gemini-3.5-flash-lite';
      localStorage.setItem('bobby_geminiModel', saved);
    }
    if (saved !== null) el.value = saved;
    const evt = el.tagName === 'SELECT' || el.type === 'range' ? 'change' : 'input';
    el.addEventListener(evt, () => {
      localStorage.setItem('bobby_' + id, el.value);
      queueLocalVaultSave(id, el.value, true);
      if (id === 'geminiModel') syncCustomModelInput();
      if (id === 'wakeThreshold') $('thresholdVal').textContent = Number(el.value).toFixed(2);
    });
    if (el.type === 'range') {
      el.addEventListener('input', () => {
        $('thresholdVal').textContent = Number(el.value).toFixed(2);
      });
    }
  });

  const vaultReady = hydrateFromLocalVault();

  function syncCustomModelInput() {
    $('geminiModelCustom').style.display = $('geminiModel').value === 'custom' ? 'block' : 'none';
  }
  syncCustomModelInput();
  $('thresholdVal').textContent = Number($('wakeThreshold').value || 0.5).toFixed(2);

  // --- SSH Auth Popover & Toggle ---
  function renderAuthMode() {
    const isKey = authMode === 'key';
    $('sshPass').style.display = isKey ? 'none' : 'block';
    $('sshKeyPath').style.display = isKey ? 'block' : 'none';
    $('authToggleBtn').textContent = isKey ? 'Pass / Key: Key' : 'Pass / Key: Pass';
  }
  renderAuthMode();
  $('authToggleBtn').addEventListener('click', () => {
    authMode = authMode === 'pass' ? 'key' : 'pass';
    localStorage.setItem('bobby_authMode', authMode);
    renderAuthMode();
  });

  function toggleSshPopover(force) {
    const pop = $('sshPopover');
    const open = typeof force === 'boolean' ? force : !pop.classList.contains('open');
    pop.classList.toggle('open', open);
  }
  $('piStatusBtn').addEventListener('click', () => toggleSshPopover());
  $('closeSshPopBtn').addEventListener('click', () => toggleSshPopover(false));
  if ($('openSshFromSlideBtn')) {
    $('openSshFromSlideBtn').addEventListener('click', () => toggleSshPopover(true));
  }

  // ===== ELEVENLABS NARRATOR ENGINE + LIVE WORD HIGHLIGHTING =====
  function stopNarration() {
    if (narratorRaf) cancelAnimationFrame(narratorRaf);
    narratorRaf = null;
    if (narratorAudio) {
      narratorAudio.pause();
      narratorAudio.src = '';
      narratorAudio = null;
    }
    if (activeSpeakBtn) {
      activeSpeakBtn.classList.remove('speaking', 'loading');
      activeSpeakBtn.textContent = '🔊';
      activeSpeakBtn = null;
    }
    if (activeSpeakBox) {
      activeSpeakBox.classList.remove('is-speaking');
      activeSpeakBox = null;
    }
    if (activeTextEl && activeOriginalText) {
      activeTextEl.textContent = activeOriginalText;
      activeTextEl = null;
      activeOriginalText = '';
    }
    $('narratorEq').classList.remove('speaking');
    $('stopAudioBtn').style.display = 'none';
  }

  async function narrateElement(textEl, btnEl, boxEl) {
    // Clicking the already-playing button stops narration
    if (activeSpeakBtn === btnEl && narratorAudio) {
      stopNarration();
      return;
    }

    stopNarration();

    const elevenKey = $('elevenKey').value.trim();
    const elevenVoiceId = $('elevenVoiceId').value.trim() || 'JBFqnCBsd6RMkjVDRZzb';
    const rawText = (textEl.dataset.rawText || textEl.textContent || '').replace(/\s+/g, ' ').trim();
    if (!rawText) return;
    textEl.dataset.rawText = rawText;

    if (!elevenKey) {
      appendLog('ℹ️ Add your ElevenLabs API key on Slide 8 (Cloud Keys Vault) to enable slide narration!', 'status');
      return;
    }

    activeSpeakBtn = btnEl;
    activeSpeakBox = boxEl;
    activeTextEl = textEl;
    activeOriginalText = rawText;

    if (btnEl) {
      btnEl.classList.add('loading');
      btnEl.textContent = '…';
    }

    try {
      const res = await fetch('/api/elevenlabs/narrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ elevenKey, elevenVoiceId, text: rawText }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Narration failed');

      // Check if user already cancelled/switched slides while fetching
      if (activeTextEl !== textEl) return;

      const words = Array.isArray(data.words) && data.words.length ? data.words : null;
      let wordSpans = [];

      if (words) {
        textEl.innerHTML = '';
        words.forEach((w, idx) => {
          const span = document.createElement('span');
          span.className = 'tts-word';
          span.textContent = w.word;
          textEl.appendChild(span);
          if (idx < words.length - 1) textEl.appendChild(document.createTextNode(' '));
          wordSpans.push({ el: span, start: w.start, end: w.end });
        });
      }

      const audio = new Audio(`data:audio/mpeg;base64,${data.audioBase64}`);
      narratorAudio = audio;

      if (btnEl) {
        btnEl.classList.remove('loading');
        btnEl.classList.add('speaking');
        btnEl.textContent = '⏹';
      }
      if (boxEl) boxEl.classList.add('is-speaking');
      $('narratorEq').classList.add('speaking');
      $('stopAudioBtn').style.display = 'inline-flex';

      function syncHighlight() {
        if (!narratorAudio || narratorAudio !== audio) return;
        const t = audio.currentTime;
        for (let i = 0; i < wordSpans.length; i++) {
          const ws = wordSpans[i];
          const isActive = t >= ws.start - 0.03 && t <= ws.end + 0.06;
          const isPast = t > ws.end + 0.06;
          ws.el.classList.toggle('active-word', isActive);
          ws.el.classList.toggle('spoken', isPast && !isActive);
        }
        if (!audio.paused && !audio.ended) {
          narratorRaf = requestAnimationFrame(syncHighlight);
        }
      }

      audio.addEventListener('play', () => {
        narratorRaf = requestAnimationFrame(syncHighlight);
      });
      audio.addEventListener('ended', () => {
        stopNarration();
      });

      await audio.play();
    } catch (err) {
      appendLog(`⚠️ Narrator: ${err.message}`, 'stderr');
      stopNarration();
    }
  }

  function narrateCurrentSlideIntro() {
    const slide = document.querySelector(`.slide[data-index="${currentSlide}"]`);
    if (!slide) return;
    const box = slide.querySelector('[data-intro-box]');
    if (!box) return;
    const textEl = box.querySelector('[data-narrate-text]');
    const btnEl = box.querySelector('.speak-btn');
    if (textEl) narrateElement(textEl, btnEl, box);
  }

  function renderAutoNarrateBtn() {
    const btn = $('autoNarrateBtn');
    btn.classList.toggle('on', autoNarrate);
    btn.textContent = autoNarrate ? 'Narration on' : 'Narration off';
  }
  renderAutoNarrateBtn();

  $('autoNarrateBtn').addEventListener('click', () => {
    autoNarrate = !autoNarrate;
    localStorage.setItem('bobby_autoNarrate', autoNarrate ? '1' : '0');
    renderAutoNarrateBtn();
    if (!autoNarrate) stopNarration();
  });

  $('replayIntroBtn').addEventListener('click', () => narrateCurrentSlideIntro());
  $('stopAudioBtn').addEventListener('click', () => stopNarration());

  // Delegate speaker clicks on all intros, info cards, hardware detail & pipeline detail
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.speak-btn');
    if (!btn) return;
    const mode = btn.dataset.speakTarget;
    if (mode === 'intro') {
      const box = btn.closest('[data-intro-box]');
      clearCardFocus();
      box.classList.add('card-focused');
      currentStepIdx = 0;
      narrateElement(box.querySelector('[data-narrate-text]'), btn, box);
    } else if (mode === 'card') {
      const card = btn.closest('.info-card');
      const steps = getSlideSteps(currentSlide);
      const found = steps.findIndex((s) => s.box === card);
      if (found >= 0) currentStepIdx = found;
      clearCardFocus();
      card.classList.add('card-focused');
      narrateElement(card.querySelector('[data-narrate-text]'), btn, card);
    } else if (mode === 'hw-detail') {
      const box = $('hwDetailPanel');
      clearCardFocus();
      box.classList.add('card-focused');
      narrateElement($('hwDetailBody'), btn, box);
    } else if (mode === 'pipe-detail') {
      const box = $('pipeDetail');
      clearCardFocus();
      box.classList.add('card-focused');
      narrateElement($('pipeDetailBody'), btn, box);
    }
  });

  // ===== SLIDE & CARD-BY-CARD STEP NAVIGATION =====
  const TOTAL_SLIDES = 15;
  let currentStepIdx = 0; // Active card/beat index on the current slide
  let slide1BeatCursor = -1; // Before first ArrowRight on Slide 1

  const HW_ORDER = ['pi', 'power', 'screen', 'mic', 'wifi'];

  function clearCardFocus() {
    document.querySelectorAll('.card-focused').forEach((el) => el.classList.remove('card-focused'));
  }

  function getSlideSteps(slideIdx) {
    const slide = document.querySelector(`.slide[data-index="${slideIdx}"]`);
    if (!slide) return [];
    const steps = [];
    const introBox = slide.querySelector('[data-intro-box]');
    if (introBox) {
      steps.push({
        type: 'intro',
        box: introBox,
        textEl: introBox.querySelector('[data-narrate-text]'),
        btnEl: introBox.querySelector('.speak-btn'),
      });
    }

    if (slideIdx === 3) {
      HW_ORDER.forEach((hwKey) => steps.push({ type: 'hw', hwKey }));
      return steps;
    }

    if (slideIdx === 4) {
      for (let i = 0; i < 5; i++) steps.push({ type: 'pipe', stageIdx: i });
      return steps;
    }

    slide.querySelectorAll('.info-card').forEach((card) => {
      const textEl = card.querySelector('[data-narrate-text]');
      const btnEl = card.querySelector('.speak-btn');
      if (textEl) steps.push({ type: 'card', box: card, textEl, btnEl });
    });
    return steps;
  }

  function focusAndSpeakStep(stepIdx, shouldSpeak = true) {
    const steps = getSlideSteps(currentSlide);
    if (!steps.length) return;
    currentStepIdx = Math.max(0, Math.min(steps.length - 1, stepIdx));
    const step = steps[currentStepIdx];
    clearCardFocus();

    if (step.type === 'hw') {
      selectHardwareNode(step.hwKey);
      const panel = $('hwDetailPanel');
      panel.classList.add('card-focused');
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      if (shouldSpeak) {
        narrateElement($('hwDetailBody'), panel.querySelector('.speak-btn'), panel);
      }
      return;
    }

    if (step.type === 'pipe') {
      selectStage(step.stageIdx);
      const panel = $('pipeDetail');
      panel.classList.add('card-focused');
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      if (shouldSpeak) {
        narrateElement($('pipeDetailBody'), panel.querySelector('.speak-btn'), panel);
      }
      return;
    }

    if (step.box) {
      step.box.classList.add('card-focused');
      step.box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    if (shouldSpeak && step.textEl) {
      narrateElement(step.textEl, step.btnEl, step.box);
    }
  }

  function updateProgress() {
    const slidePos = Math.max(1, Math.min(TOTAL_SLIDES, currentSlide || 1));
    $('progressLabel').textContent = `${slidePos} / ${TOTAL_SLIDES}`;
    $('progressFill').style.width = `${(slidePos / TOTAL_SLIDES) * 100}%`;
    stepBtns.forEach((btn) => {
      const idx = Number(btn.dataset.slide);
      const done = completedSlides.has(idx);
      btn.classList.toggle('done', done);
      btn.querySelector('.step-num').textContent = done ? '✓' : String(idx);
    });
  }

  function markSlideDone(idx) {
    completedSlides.add(idx);
    localStorage.setItem('bobby_done_v2', JSON.stringify(Array.from(completedSlides)));
    updateProgress();
  }

  const SLIDE_SLUGS = {
    0: 'papa-prep',
    1: '1-intro',
    2: '2-meet-bobby',
    3: '3-hardware-map',
    4: '4-voice-pipeline',
    5: '5-wifi-ssh',
    6: '6-sound-drivers',
    7: '7-python-toolkit',
    8: '8-cloud-keys',
    9: '9-bobby-ears',
    10: '10-hey-bobby',
    11: '11-bobby-brain',
    12: '12-launch-bobby',
    13: '13-voice-lab',
    14: '14-about-myles',
    15: '15-mini-app-studio',
    16: 'qa-lab',
  };
  const HUD_TAB_SLUGS = ['home', 'quests', 'alarms', 'morning', 'sleep', 'apps'];
  let activeStudioHudPage = 0;

  function parseRouteFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const rawSlide = (params.get('slide') || window.location.hash.replace(/^#/, '') || '').trim().toLowerCase();
    let slide = 1;
    if (rawSlide) {
      if (rawSlide === 'papa-prep' || rawSlide === '0' || rawSlide === 'slide-0') {
        slide = 0;
      } else if (rawSlide === 'qa-lab' || rawSlide === '16' || rawSlide === 'slide-16') {
        slide = 16;
      } else {
        const slugMatch = Object.entries(SLIDE_SLUGS).find(([, slug]) => slug === rawSlide);
        if (slugMatch) {
          slide = Number(slugMatch[0]);
        } else {
          const numMatch = rawSlide.match(/(\d+)/);
          if (numMatch) {
            const n = Number(numMatch[1]);
            if (n >= 0 && n <= TOTAL_SLIDES) slide = n;
          }
        }
      }
    }

    const rawTab = (params.get('tab') || '').trim().toLowerCase();
    let hudPage = 0;
    if (rawTab) {
      const idx = HUD_TAB_SLUGS.indexOf(rawTab);
      if (idx >= 0) hudPage = idx;
      else if (/^[0-5]$/.test(rawTab)) hudPage = Number(rawTab);
    }
    return { slide, hudPage };
  }

  function syncUrlToAddressBar(push = false) {
    try {
      const url = new URL(window.location.href);
      url.hash = '';
      url.searchParams.set('slide', SLIDE_SLUGS[currentSlide] || String(currentSlide));
      if (currentSlide === 15) {
        url.searchParams.set('tab', HUD_TAB_SLUGS[activeStudioHudPage] || 'home');
      } else {
        url.searchParams.delete('tab');
      }
      const nextUrl = `${url.pathname}${url.search}`;
      const curUrl = `${window.location.pathname}${window.location.search}`;
      if (nextUrl === curUrl) return;
      if (push) history.pushState({ slide: currentSlide, hudPage: activeStudioHudPage }, '', nextUrl);
      else history.replaceState({ slide: currentSlide, hudPage: activeStudioHudPage }, '', nextUrl);
    } catch (_) {}
  }

  let lastLesson = 1;
  $('deckTopBtn').addEventListener('click', () => goSlide(lastLesson, false));
  $('studioTopBtn').addEventListener('click', () => goSlide(15, false));

  function goSlide(idx, triggerAutoIntro = true, opts = {}) {
    stopNarration();
    stopStoryAnimation();
    clearCardFocus();
    currentSlide = idx === 16 ? 16 : Math.max(0, Math.min(TOTAL_SLIDES, idx));
    currentStepIdx = 0;
    if (currentSlide === 13) loadVoices();
    else stopAudition();
    if (currentSlide === 1) slide1BeatCursor = -1;

    slides.forEach((s) => s.classList.toggle('active', Number(s.dataset.index) === currentSlide));
    stepBtns.forEach((b) => b.classList.toggle('active', Number(b.dataset.slide) === currentSlide));
    if (currentSlide > 0 && currentSlide < 15) lastLesson = currentSlide;
    const workspace = currentSlide === 16 ? 'qaLab' : currentSlide === 15 ? 'studio' : 'deck';
    document.body.dataset.workspace = workspace;
    for (const button of document.querySelectorAll('.workspaces button')) {
      if (button.id === workspace + 'TopBtn') button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    if (workspace === 'deck') {
      document.querySelector('.step-btn.active')?.scrollIntoView({block:'nearest'});
    }
    document.querySelector('.stage')?.classList.toggle('studio-mode', currentSlide === 15);

    $('slideCounter').textContent =
      currentSlide === 0
        ? 'PRE-FLIGHT • PAPA HOMEWORK'
        : currentSlide === 16
          ? 'AUTONOMOUS HIL QA LAB'
          : `SLIDE ${currentSlide} OF ${TOTAL_SLIDES}`;
    $('prevSlideBtn').disabled = currentSlide <= 1 || currentSlide === 16;
    $('nextSlideBtn').disabled = currentSlide >= TOTAL_SLIDES;
    $('nextSlideBtn').textContent = currentSlide === TOTAL_SLIDES ? 'Build Complete! 🎉' : 'Next Slide →';
    updateProgress();
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (!opts.skipUrl) {
      syncUrlToAddressBar(!opts.replaceUrl);
    }

    const steps = getSlideSteps(currentSlide);
    if (steps.length && steps[0].box) {
      steps[0].box.classList.add('card-focused');
    }

    if (triggerAutoIntro && autoNarrate && currentSlide >= 2 && currentSlide <= 14 && $('elevenKey').value.trim()) {
      setTimeout(() => narrateCurrentSlideIntro(), 260);
    }
    if (currentSlide === 16 && typeof loadQaState === 'function') {
      loadQaState();
    }
    if (currentSlide === 15) {
      const targetHudPage = typeof opts.hudPage === 'number' ? opts.hudPage : activeStudioHudPage;
      activeStudioHudPage = targetHudPage;
      setTimeout(() => {
        scaleStudioIframe();
        loadStudioState();
        setStudioHudPageActive(targetHudPage);
        sendStudioHudCmd({ type: 'gotoPage', page: targetHudPage });
      }, 80);
    } else if (studioWakeEnabled) {
      pauseStudioWakeWordTemporarily();
    }
  }

  window.addEventListener('popstate', () => {
    const route = parseRouteFromUrl();
    activeStudioHudPage = route.hudPage;
    goSlide(route.slide, false, { skipUrl: true, hudPage: route.hudPage });
  });

  stepBtns.forEach((btn) => btn.addEventListener('click', () => goSlide(Number(btn.dataset.slide), true)));
  $('prevSlideBtn').addEventListener('click', () => goSlide(currentSlide - 1, true));
  $('nextSlideBtn').addEventListener('click', () => goSlide(currentSlide + 1, true));
  $('dadPrepTopBtn').addEventListener('click', () => goSlide(0, false));
  $('brandHomeBtn').addEventListener('click', () => goSlide(1, false));
  document.querySelectorAll('[data-jump]').forEach((b) =>
    b.addEventListener('click', () => goSlide(Number(b.dataset.jump), true))
  );

  // Keyboard Controls: Escape stops voice; Left/Right steps card-by-card & narrates!
  document.addEventListener('keydown', (e) => {
    if ($('reviewDialog')?.open) return;
    if (e.key === 'Escape') {
      if ($('builderCertModal')?.classList.contains('open')) {
        closeBuilderCertificate();
        return;
      }
      if (studioFullscreenActive) {
        setStudioFullscreen(false);
        return;
      }
      stopNarration();
      stopStoryAnimation();
      toggleSshPopover(false);
      if (studioVoiceBusy) cancelStudioVoicePipeline();
      return;
    }

    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

    if (currentSlide >= 15 || (e.code === 'Space' && document.activeElement?.tagName === 'BUTTON')) return;
    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      if (currentSlide === 1) {
        const beatToPlay = slide1BeatCursor >= 0 ? slide1BeatCursor : 0;
        playSingleStoryBeat(beatToPlay);
      } else if (currentSlide >= 2) {
        stopNarration();
        focusAndSpeakStep(currentStepIdx, true);
      }
      return;
    }

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (currentSlide === 1) {
        if (slide1BeatCursor < STORY_BEATS.length - 1) {
          slide1BeatCursor++;
          playSingleStoryBeat(slide1BeatCursor);
        } else {
          goSlide(2, true);
        }
        return;
      }

      const steps = getSlideSteps(currentSlide);
      if (currentStepIdx < steps.length - 1) {
        focusAndSpeakStep(currentStepIdx + 1, true);
      } else if (currentSlide >= 1 && currentSlide < TOTAL_SLIDES) {
        goSlide(currentSlide + 1, true);
      }
      return;
    }

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (currentSlide === 1) {
        if (slide1BeatCursor > 0) {
          slide1BeatCursor--;
          playSingleStoryBeat(slide1BeatCursor);
        }
        return;
      }

      if (currentStepIdx > 0) {
        focusAndSpeakStep(currentStepIdx - 1, true);
      } else if (currentSlide > 1) {
        goSlide(currentSlide - 1, true);
      }
    }
  });

  // ===== SLIDE 1: ANIMATED STORY DIRECTOR (MYLES, PIKACHU & BOBBY!) =====
  let storyRunId = 0;
  let storyAudio = null;
  let storyRaf = null;

  const STORY_BEATS = [
    {
      speaker: 'myles',
      text: 'Hey Bobby!',
      focus: 'focus-myles',
      afterChime: true,
      pipState: '#34d399',
      pipLabel: 'BOBBY-DEX • LISTENING',
      pipTitle: 'Wake Word Detected!',
      pipLines: '⚡ Heard "Hey Bobby!" • Listening...',
      eqActive: true,
      sparks: true,
    },
    {
      speaker: 'myles',
      text: "What's your name, and who created you?",
      focus: 'focus-myles',
      pipState: '#fbbf24',
      pipLabel: 'BOBBY-DEX • THINKING',
      pipTitle: 'Scanning Neural Core...',
      pipLines: 'You asked: "What’s your name, and who created you?"',
      thinking: true,
      eqActive: true,
    },
    {
      speaker: 'bobby',
      text: "What's up! I'm Bobby—your custom Poké-tech AI sidekick! And I was built right here by the ultimate inventor duo: Myles and his Papa!",
      focus: 'focus-bobby',
      pipState: '#a855f7',
      pipLabel: 'DEX ENTRY #001 • IDENTITY',
      pipTitle: 'BOBBY // Poké-Tech Sidekick',
      pipLines: '⚡ Created by: Myles & Papa<br/>⚡ Powered by: Raspberry Pi 4 + Gemini',
      eqActive: true,
      sparks: true,
    },
    {
      speaker: 'myles',
      text: 'Awesome! Hey Bobby... tell me a fart joke!',
      focus: 'focus-myles',
      afterChime: true,
      pipState: '#fbbf24',
      pipLabel: 'BOBBY-DEX • THINKING',
      pipTitle: 'Loading Comedy Module...',
      pipLines: 'You asked: "Tell me a fart joke!"',
      thinking: true,
      eqActive: true,
    },
    {
      speaker: 'bobby',
      text: "Why should you never fart in an elevator? Because it's wrong on so many levels!",
      focus: 'focus-bobby',
      pipState: '#f43f5e',
      pipLabel: 'DEX ENTRY #002 • COMEDY',
      pipTitle: '💨 Elevator Fart Alert!',
      pipLines: '⚡ Wrong on SO many levels!<br/>😂 Certified Classic',
      eqActive: true,
      sparks: true,
      tootAtEnd: true,
    },
    {
      speaker: 'myles',
      text: "Haha, no way! Alright Papa, let's build him for real!",
      focus: 'focus-myles',
      pipState: '#38bdf8',
      pipLabel: 'BOBBY-DEX • READY',
      pipTitle: 'Mission Ready!',
      pipLines: '⚡ Let’s build the real Bobby together!',
      sparks: true,
    },
  ];

  function playWakeChimeSfx() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [587.33, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        g.gain.setValueAtTime(0.16, ctx.currentTime + i * 0.1);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.1 + 0.18);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.1);
        osc.stop(ctx.currentTime + i * 0.1 + 0.2);
      });
    } catch (_) {}
  }

  function playCartoonTootSfx() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(145, now);
      osc.frequency.exponentialRampToValueAtTime(62, now + 0.42);

      lfo.frequency.value = 34;
      lfoGain.gain.value = 26;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(420, now);

      gain.gain.setValueAtTime(0.01, now);
      gain.gain.linearRampToValueAtTime(0.28, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      lfo.start(now);
      osc.start(now);
      lfo.stop(now + 0.5);
      osc.stop(now + 0.5);
    } catch (_) {}
  }

  function applyBeatVisuals(beatIdx) {
    const b = STORY_BEATS[beatIdx];
    if (!b) return;
    const stage = $('cinemaStage');
    stage.classList.remove('focus-myles', 'focus-bobby', 'shake-laugh');
    if (b.focus) stage.classList.add(b.focus);

    const pip = $('storyBobbyPip');
    pip.style.setProperty('--story-state', b.pipState);
    pip.classList.add('awake');
    $('pipStateLabel').textContent = b.pipLabel;
    $('pipCardTitle').textContent = b.pipTitle;
    $('pipCardLines').innerHTML = b.pipLines;
    $('pipVisor').classList.toggle('thinking', Boolean(b.thinking));
    $('pipEq').classList.toggle('active', Boolean(b.eqActive));
    $('sparkLayer').classList.toggle('active', Boolean(b.sparks));
    $('tootBurst').classList.remove('show');

    const box = $('storyDialogueBox');
    box.classList.toggle('speaker-myles', b.speaker === 'myles');
    box.classList.toggle('speaker-bobby', b.speaker === 'bobby');
    $('storySpeakerPill').textContent = b.speaker === 'myles' ? 'MYLES' : 'BOBBY';
    $('storyLineText').textContent = b.text;

    document.querySelectorAll('#beatDots .beat-dot').forEach((d, i) => {
      d.classList.toggle('active', i === beatIdx);
    });
  }

  function stopStoryAnimation() {
    storyRunId++;
    if (storyRaf) cancelAnimationFrame(storyRaf);
    storyRaf = null;
    if (storyAudio) {
      storyAudio.pause();
      storyAudio.src = '';
      storyAudio = null;
    }
    if ($('stopStoryBtn')) $('stopStoryBtn').style.display = 'none';
    if ($('playStoryBtn')) $('playStoryBtn').disabled = false;
    if ($('pipEq')) $('pipEq').classList.remove('active');
    if ($('narratorEq')) $('narratorEq').classList.remove('speaking');
  }

  async function speakStoryBeat(beat, runId) {
    const elevenKey = $('elevenKey').value.trim();
    const voiceId =
      beat.speaker === 'myles'
        ? $('mylesVoiceSelect').value
        : $('elevenVoiceId').value.trim() || 'JBFqnCBsd6RMkjVDRZzb';
    const textEl = $('storyLineText');

    if (!elevenKey) {
      // Visual fallback timing if ElevenLabs key hasn't been entered yet
      await new Promise((r) => setTimeout(r, Math.max(2200, beat.text.length * 52)));
      return;
    }

    const res = await fetch('/api/elevenlabs/narrate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ elevenKey, elevenVoiceId: voiceId, text: beat.text }),
    });
    const data = await res.json();
    if (runId !== storyRunId) return;
    if (!data.ok) throw new Error(data.error || 'Voice synthesis failed');

    const words = Array.isArray(data.words) && data.words.length ? data.words : null;
    const wordSpans = [];
    if (words) {
      textEl.innerHTML = '';
      words.forEach((w, idx) => {
        const sp = document.createElement('span');
        sp.className = 'tts-word';
        sp.textContent = w.word;
        textEl.appendChild(sp);
        if (idx < words.length - 1) textEl.appendChild(document.createTextNode(' '));
        wordSpans.push({ el: sp, start: w.start, end: w.end });
      });
    }

    await new Promise((resolve) => {
      const audio = new Audio(`data:audio/mpeg;base64,${data.audioBase64}`);
      storyAudio = audio;
      if (beat.speaker === 'myles' && $('mylesPitchBoost').checked) {
        audio.preservesPitch = false;
        audio.playbackRate = 1.12;
      }

      $('narratorEq').classList.add('speaking');

      function syncWords() {
        if (runId !== storyRunId || storyAudio !== audio) return;
        const t = audio.currentTime;
        for (let i = 0; i < wordSpans.length; i++) {
          const ws = wordSpans[i];
          const isAct = t >= ws.start - 0.03 && t <= ws.end + 0.06;
          const isPast = t > ws.end + 0.06;
          ws.el.classList.toggle('active-word', isAct);
          ws.el.classList.toggle('spoken', isPast && !isAct);
        }
        if (!audio.paused && !audio.ended) storyRaf = requestAnimationFrame(syncWords);
      }

      audio.addEventListener('play', () => {
        storyRaf = requestAnimationFrame(syncWords);
      });
      audio.addEventListener('ended', () => {
        $('narratorEq').classList.remove('speaking');
        resolve();
      });
      audio.addEventListener('error', () => resolve());
      audio.play().catch(() => resolve());
    });
  }

  async function playSingleStoryBeat(beatIdx) {
    stopNarration();
    stopStoryAnimation();
    const myRun = ++storyRunId;
    slide1BeatCursor = beatIdx;

    $('cinemaPlayOverlay').classList.add('hidden');
    $('stopStoryBtn').style.display = 'inline-flex';

    try {
      const beat = STORY_BEATS[beatIdx];
      applyBeatVisuals(beatIdx);
      await speakStoryBeat(beat, myRun);
      if (myRun !== storyRunId) return;
      if (beat.afterChime) playWakeChimeSfx();
      if (beat.tootAtEnd) {
        playCartoonTootSfx();
        $('tootBurst').classList.add('show');
        $('cinemaStage').classList.add('shake-laugh');
        await new Promise((r) => setTimeout(r, 1150));
        $('tootBurst').classList.remove('show');
        $('cinemaStage').classList.remove('shake-laugh');
      }
      if (myRun === storyRunId) {
        $('stopStoryBtn').style.display = 'none';
        $('pipEq').classList.remove('active');
        if (beatIdx === STORY_BEATS.length - 1) markSlideDone(1);
      }
    } catch (err) {
      appendLog(`⚠️ Story animation audio: ${err.message}`, 'stderr');
      stopStoryAnimation();
    }
  }

  async function playStoryFrom(startBeat = 0) {
    stopNarration();
    stopStoryAnimation();
    const myRun = ++storyRunId;

    $('cinemaPlayOverlay').classList.add('hidden');
    $('stopStoryBtn').style.display = 'inline-flex';
    $('playStoryBtn').disabled = true;

    try {
      for (let i = startBeat; i < STORY_BEATS.length; i++) {
        if (myRun !== storyRunId) return;
        slide1BeatCursor = i;
        const beat = STORY_BEATS[i];
        applyBeatVisuals(i);
        await speakStoryBeat(beat, myRun);
        if (myRun !== storyRunId) return;

        if (beat.afterChime) {
          playWakeChimeSfx();
          await new Promise((r) => setTimeout(r, 380));
        }
        if (beat.tootAtEnd) {
          playCartoonTootSfx();
          $('tootBurst').classList.add('show');
          $('cinemaStage').classList.add('shake-laugh');
          await new Promise((r) => setTimeout(r, 1150));
          $('tootBurst').classList.remove('show');
          $('cinemaStage').classList.remove('shake-laugh');
        } else {
          await new Promise((r) => setTimeout(r, 360));
        }
      }
      if (myRun === storyRunId) {
        markSlideDone(1);
        $('stopStoryBtn').style.display = 'none';
        $('playStoryBtn').disabled = false;
        $('pipEq').classList.remove('active');
      }
    } catch (err) {
      appendLog(`⚠️ Story animation audio: ${err.message}`, 'stderr');
      stopStoryAnimation();
    }
  }

  $('playStoryBigBtn').addEventListener('click', () => playStoryFrom(0));
  $('playStoryBtn').addEventListener('click', () => playStoryFrom(0));
  $('stopStoryBtn').addEventListener('click', () => stopStoryAnimation());
  document.querySelectorAll('#beatDots .beat-dot').forEach((dot) => {
    dot.addEventListener('click', () => playStoryFrom(Number(dot.dataset.beat)));
  });

  // Initial slide route is restored from the URL at the bottom of app.js after all modules initialize.

  // ===== SLIDE 2: INTERACTIVE HARDWARE WIRING DIAGRAM =====
  const HW_INFO = {
    pi: {
      title: 'Raspberry Pi 4 — The Command Center',
      body: 'Your Raspberry Pi 4 sits right in the middle of everything! It receives 5V power from the wall, listens to your USB microphone, sends video and audio to the 7-inch screen, and talks to both our MacBook and cloud AI over Wi-Fi.',
      wires: ['wire-power', 'wire-mic', 'wire-gpio', 'wire-hdmi', 'wire-wifi'],
      color: '#22d3ee',
    },
    power: {
      title: 'Wall Power Supply (5 Volts • 3 Amps USB-C)',
      body: 'Electricity flows from the wall outlet into the Raspberry Pi 4 through the USB-C power port. Because the red and black jumper wires bridge the Pi GPIO pins to the display board, this single cable powers both the computer AND the 7-inch screen!',
      wires: ['wire-power', 'wire-gpio'],
      color: '#ef4444',
    },
    mic: {
      title: 'USB Microphone — Bobby’s Physical Ears',
      body: 'The Raspberry Pi doesn’t have a built-in microphone, so our USB mic plugs right into one of its USB-A ports. It captures the vibrations of your voice in the air and turns them into 16,000 digital numbers every second!',
      wires: ['wire-mic'],
      color: '#10b981',
    },
    screen: {
      title: '7-Inch IPS Display & Stereo Speakers',
      body: 'The flat black micro-HDMI ribbon cable sends 1024 by 600 crisp pixels AND digital audio straight from the Pi to the display board—powering both BOBBY-DEX OS visuals and the two built-in stereo speakers!',
      wires: ['wire-gpio', 'wire-hdmi'],
      color: '#f59e0b',
    },
    wifi: {
      title: 'Home Wi-Fi Router — Bridge to Laptop & Cloud AI',
      body: 'Over home Wi-Fi, our MacBook beams code directly to the Pi using SSH. And when you ask Bobby a question, the Pi sends tiny secure requests over Wi-Fi to Deepgram, Gemini, and ElevenLabs to get an answer.',
      wires: ['wire-wifi'],
      color: '#a855f7',
    },
  };

  function selectHardwareNode(key) {
    stopNarration();
    const info = HW_INFO[key];
    if (!info) return;
    document.querySelectorAll('.hw-node-g').forEach((n) => n.classList.toggle('selected', n.dataset.hw === key));
    document.querySelectorAll('.hw-wire').forEach((w) => w.classList.toggle('lit', info.wires.includes(w.id)));
    $('hwDetailTitle').textContent = info.title;
    $('hwDetailBody').textContent = info.body;
    $('hwDetailBody').dataset.rawText = info.body;
    $('hwDetailPanel').style.borderLeftColor = info.color;
    const hwIdx = HW_ORDER.indexOf(key);
    if (hwIdx >= 0 && currentSlide === 3) currentStepIdx = hwIdx + 1;
  }

  document.querySelectorAll('.hw-node-g').forEach((node) => {
    node.addEventListener('click', () => selectHardwareNode(node.dataset.hw));
  });

  $('toggleRealPhotoBtn').addEventListener('click', () => {
    const open = $('realPhotoBox').classList.toggle('open');
    $('toggleRealPhotoBtn').textContent = open ? '📷 Hide Real Pi Photo' : '📷 Show Our Actual Pi 4 Photo';
  });

  // ===== SLIDE 3: INTERACTIVE 5-STAGE PIPELINE =====
  const STAGES = [
    {
      title: '1. Offline Wake Word (openWakeWord)',
      body: 'A tiny neural network runs right on the Raspberry Pi’s CPU listening in 80-millisecond slices. Nothing ever leaves your room until it hears "Hey Bobby"!',
      color: '#22d3ee',
    },
    {
      title: '2. Speech-to-Text Ears (Deepgram)',
      body: 'After the wake word, Bobby streams short audio frames to Deepgram Flux. Only the finished sentence becomes a command.',
      color: '#10b981',
    },
    {
      title: '3. Reasoning Super-Brain (Gemini)',
      body: 'Gemini reads your question, remembers your recent chat and homework cards, and thinks up both a hilarious spoken reply AND crisp Pokédex bullet points!',
      color: '#f59e0b',
    },
    {
      title: '4. Silly Custom Voice (ElevenLabs)',
      body: 'ElevenLabs transforms Gemini’s words into realistic or wacky character audio, streamed straight out of the 7-inch display’s built-in stereo speakers.',
      color: '#a855f7',
    },
    {
      title: '5. BOBBY-DEX OS (7-Inch Display)',
      body: 'Your 7-inch screen lights up with Bobby’s glowing Rotom eyes, an animated audio equalizer, and a scannable Pokédex entry card—plus live timers, homework, and reminders!',
      color: '#f43f5e',
    },
  ];

  const pipeNodes = Array.from(document.querySelectorAll('.pipe-node'));
  function selectStage(idx) {
    stopNarration();
    const info = STAGES[idx];
    pipeNodes.forEach((n, i) => n.classList.toggle('selected', i === idx));
    $('pipeDetailTitle').textContent = info.title;
    $('pipeDetailBody').textContent = info.body;
    $('pipeDetailBody').dataset.rawText = info.body;
    $('pipeDetail').style.borderLeftColor = info.color;
    if (currentSlide === 4) currentStepIdx = idx + 1;
  }
  pipeNodes.forEach((n) => n.addEventListener('click', () => selectStage(Number(n.dataset.stage))));

  $('simPipelineBtn').addEventListener('click', async () => {
    const btn = $('simPipelineBtn');
    btn.disabled = true;
    for (let i = 0; i < STAGES.length; i++) {
      selectStage(i);
      pipeNodes[i].classList.add('firing');
      await new Promise((r) => setTimeout(r, 850));
      pipeNodes[i].classList.remove('firing');
    }
    btn.disabled = false;
  });

  // ===== SLIDE 6: LIVE DIGITAL SOUNDWAVE ANIMATION =====
  let waveTick = 0;
  function animateSoundWave() {
    const c = $('soundWaveCanvas');
    if (c && currentSlide === 6) {
      const ctx = c.getContext('2d');
      const w = c.width;
      const h = c.height;
      waveTick += 0.06;
      ctx.clearRect(0, 0, w, h);

      // Center axis
      ctx.strokeStyle = 'rgba(148,163,184,0.18)';
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      // Continuous analog voice wave
      ctx.strokeStyle = 'rgba(34,211,238,0.55)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let x = 0; x < w; x += 3) {
        const y = h / 2 + Math.sin(x * 0.025 + waveTick) * 28 * Math.sin(x * 0.007 + waveTick * 0.4);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Discrete digital sample dots
      for (let x = 16; x < w; x += 24) {
        const y = h / 2 + Math.sin(x * 0.025 + waveTick) * 28 * Math.sin(x * 0.007 + waveTick * 0.4);
        ctx.strokeStyle = 'rgba(168,85,247,0.45)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, h / 2);
        ctx.lineTo(x, y);
        ctx.stroke();

        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    requestAnimationFrame(animateSoundWave);
  }
  requestAnimationFrame(animateSoundWave);

  // ===== CONSOLE DRAWER =====
  const consoleDrawer = $('consoleDrawer');
  const consoleBody = $('consoleBody');

  function openConsole() {
    consoleDrawer.classList.remove('collapsed');
    $('collapseConsoleBtn').textContent = 'Hide';
    $('toggleLogsTopBtn').classList.remove('has-error');
  }

  function appendLog(text, kind = 'stdout') {
    const div = document.createElement('div');
    div.className = `log-line log-${kind}`;
    div.textContent = text;
    consoleBody.appendChild(div);
    consoleBody.scrollTop = consoleBody.scrollHeight;
  }

  function renderServerLogEntry(entry, isLive = true) {
    if (!entry) return;
    const lvl = (entry.level || 'info').toLowerCase();
    const kind = lvl === 'error' ? 'server-err' : lvl === 'warn' ? 'server-warn' : 'server-info';
    const tag = lvl === 'error' ? 'SERVER ERR' : lvl === 'warn' ? 'SERVER WARN' : 'SERVER';
    appendLog(`[${tag} ${entry.time || ''}] ${entry.msg || ''}`, kind);
    if (isLive && lvl === 'error') {
      $('toggleLogsTopBtn').classList.add('has-error');
      openConsole();
    }
  }

  let serverLogStream = null;
  function connectServerLogs() {
    try {
      if (serverLogStream) serverLogStream.close();
      serverLogStream = new EventSource('/api/server-logs/stream');
      serverLogStream.onmessage = (e) => {
        try {
          const payload = JSON.parse(e.data);
          if (payload.type === 'history' && Array.isArray(payload.data)) {
            payload.data.forEach((entry) => renderServerLogEntry(entry, false));
          } else if (payload.type === 'log') {
            renderServerLogEntry(payload.data, true);
          }
        } catch (_) {}
      };
      serverLogStream.onerror = () => {
        // Browser EventSource reconnects automatically
      };
    } catch (_) {}
  }
  connectServerLogs();

  function setBusy(busy, label) {
    $('consolePulse').classList.toggle('busy', busy);
    $('consoleStatus').textContent = label || (busy ? 'Running...' : 'Ready');
  }

  $('toggleLogsTopBtn').addEventListener('click', () => {
    const collapsed = consoleDrawer.classList.toggle('collapsed');
    $('collapseConsoleBtn').textContent = collapsed ? 'Show' : 'Hide';
    if (!collapsed) $('toggleLogsTopBtn').classList.remove('has-error');
  });
  $('collapseConsoleBtn').addEventListener('click', () => {
    const collapsed = consoleDrawer.classList.toggle('collapsed');
    $('collapseConsoleBtn').textContent = collapsed ? 'Show' : 'Hide';
  });
  $('toggleSizeBtn').addEventListener('click', () => {
    openConsole();
    const exp = consoleDrawer.classList.toggle('expanded');
    $('toggleSizeBtn').textContent = exp ? 'Compact' : 'Expand';
  });
  $('clearConsoleBtn').addEventListener('click', () => {
    consoleBody.innerHTML = '';
    appendLog('Console cleared.', 'status');
  });

  // ===== PAYLOAD & PI SSH ACTIONS =====
  function getGeminiModel() {
    const sel = $('geminiModel').value;
    return sel === 'custom' ? $('geminiModelCustom').value.trim() || 'gemini-3.5-flash-lite' : sel || 'gemini-3.5-flash-lite';
  }

  function getPayload(extra = {}) {
    return {
      ssh: {
        host: $('sshHost').value.trim(),
        username: $('sshUser').value.trim() || 'pi',
        authMode,
        password: $('sshPass').value,
        keyPath: $('sshKeyPath').value.trim(),
      },
      keys: {
        geminiKey: $('geminiKey').value.trim(),
        geminiModel: getGeminiModel(),
        elevenKey: $('elevenKey').value.trim(),
        elevenVoiceId: $('elevenVoiceId').value.trim() || 'JBFqnCBsd6RMkjVDRZzb',
        wakeModel: $('wakeModel').value,
        wakeThreshold: $('wakeThreshold').value,
        persona: $('persona').value.trim(),
        mylesProfile: buildMylesProfilePrompt(),
        userBirthday: getUserBirthday(),
        ageFilter: getAgeFilterMode(),
      },
      ...extra,
    };
  }

  $('speechProvision').onclick = async () => {
    const key = $('speechKey').value.trim();
    const {ssh} = getPayload();
    const status = $('speechNotice');
    if (!key || !ssh.host) { status.textContent = 'Enter the key and Pi connection first.'; return; }
    if (!confirm('Save the Deepgram key on this laptop and '+ssh.host+'?')) return;
    $('speechKey').value = '';
    $('speechProvision').disabled = true;
    try {
      const r = await fetch('/api/setup/speech', {method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ssh,key})});
      status.textContent = r.ok ? 'Key saved. Restart the voice service to use it.' : 'Check the key and Pi connection.';
    } catch (_) { status.textContent='Could not reach Mission Control.'; }
    finally { $('speechProvision').disabled = false; }
  };

  async function connectAndScan() {
    openConsole();
    setBusy(true, 'Scanning Pi...');
    appendLog(`Connecting to ${$('sshUser').value || 'pi'}@${$('sshHost').value}...`, 'status');
    const pill = $('piStatusBtn');
    const txt = $('piStatusText');

    try {
      const res = await fetch('/api/test-ssh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(getPayload()),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'SSH failed');

      const t = data.telemetry || {};
      pill.classList.remove('error');
      pill.classList.add('online');
      txt.textContent = `${t.host || 'Pi'} Online${t.temp ? ' • ' + t.temp : ''}`;
      toggleSshPopover(false);

      $('telHost').textContent = `${t.host || '?'} (${t.arch || '?'})`;
      $('telTemp').textContent = t.temp || 'N/A';
      $('telMic').textContent = t.hasUsbMic ? 'Detected ✓' : 'Not Detected';
      $('telMic').className = `stat-val ${t.hasUsbMic ? 'ok' : 'warn'}`;
      $('telWake').textContent = t.hasCustomWake ? 'hey_bobby.onnx ✓' : `Built-in (${$('wakeModel').value})`;

      appendLog(`✅ Connected to ${t.host} (${t.os || t.arch})`, 'done-ok');
      if (t.micsText) appendLog(`--- USB Mics ---\n${t.micsText}`, 'stdout');
      if (t.speakersText) appendLog(`--- Speakers ---\n${t.speakersText}`, 'stdout');

      markSlideDone(5);
      if (t.hasVenv) markSlideDone(7);
      if (t.hasCustomWake) markSlideDone(10);
      if (t.bobbyRunning) markSlideDone(12);

      if (t.hasYtDlp && t.hasYtMusicApi) {
        appendLog('🎵 YouTube Music streaming libraries ready on Pi (yt-dlp + ytmusicapi ✓)', 'done-ok');
        setBusy(false, 'Pi Connected');
      } else {
        const missing = [
          !t.hasYtDlp ? 'yt-dlp' : null,
          !t.hasYtMusicApi ? 'ytmusicapi' : null,
        ].filter(Boolean);
        appendLog(`🎵 Missing YouTube Music libraries on Pi (${missing.join(', ')}) — installing automatically...`, 'status');
        await streamStep('music-deps');
      }
    } catch (err) {
      pill.classList.remove('online');
      pill.classList.add('error');
      txt.textContent = 'Pi Error';
      appendLog(`❌ SSH Error: ${err.message}`, 'done-err');
      setBusy(false, 'SSH Error');
    }
  }

  $('connectBtn').addEventListener('click', connectAndScan);
  $('scanPiCardBtn').addEventListener('click', connectAndScan);
  if ($('dadConnectBtn')) $('dadConnectBtn').addEventListener('click', connectAndScan);

  async function streamStep(step, extra = {}) {
    openConsole();
    setBusy(true, `Running [${step}]...`);
    try {
      const res = await fetch('/api/stream-step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(getPayload({ step, ...extra })),
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let succeeded = false;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';
        for (const raw of events) {
          const line = raw.trim();
          if (!line.startsWith('data:')) continue;
          const p = JSON.parse(line.slice(5).trim());
          if (p.type === 'stdout') appendLog(p.data.replace(/\n$/, ''), 'stdout');
          else if (p.type === 'stderr') appendLog(p.data.replace(/\n$/, ''), 'stderr');
          else if (p.type === 'status') appendLog(`▸ ${p.data}`, 'status');
          else if (p.type === 'done') {
            succeeded = Boolean(p.data?.ok);
            appendLog(`${succeeded ? '✅' : '❌'} ${p.data?.message || ''}`, succeeded ? 'done-ok' : 'done-err');
          }
        }
      }

      if (succeeded) {
        if (step === 'hardware') markSlideDone(6);
        if (step === 'venv') markSlideDone(7);
        if (step === 'code') markSlideDone(currentSlide);
        if (step === 'test-deepgram') markSlideDone(9);
        if (step === 'test-gemini' || step === 'test-tts') markSlideDone(11);
        if (step === 'launch') {
          markSlideDone(12);
          if (currentSlide === 12) setTimeout(() => openBuilderCertificate(), 450);
        }
        if (step === 'persona') markSlideDone(13);
      }
      setBusy(false, succeeded ? `Finished [${step}]` : `Issue in [${step}]`);
      return succeeded;
    } catch (err) {
      appendLog(`❌ Stream error: ${err.message}`, 'done-err');
      setBusy(false, 'Error');
      return false;
    }
  }

  document.querySelectorAll('[data-deploy]').forEach((btn) =>
    btn.addEventListener('click', () => streamStep(btn.dataset.deploy))
  );
  document.querySelectorAll('[data-sync-and-test]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      if (await streamStep('code')) await streamStep(btn.dataset.syncAndTest);
    })
  );

  // --- Dad Homework Checklist ---
  const dadChecks = new Set(JSON.parse(localStorage.getItem('bobby_dad_checks') || '[]'));
  document.querySelectorAll('#dadPrepList .prep-item').forEach((item) => {
    item.classList.toggle('checked', dadChecks.has(item.dataset.prep));
    item.querySelector('.prep-check').addEventListener('click', () => {
      const id = item.dataset.prep;
      if (dadChecks.has(id)) dadChecks.delete(id);
      else dadChecks.add(id);
      localStorage.setItem('bobby_dad_checks', JSON.stringify(Array.from(dadChecks)));
      item.classList.toggle('checked', dadChecks.has(id));
    });
  });

  if ($('useBobbyHostBtn')) {
    $('useBobbyHostBtn').addEventListener('click', () => {
      $('sshHost').value = 'bobby.local';
      $('sshUser').value = 'pi';
      localStorage.setItem('bobby_sshHost', 'bobby.local');
      localStorage.setItem('bobby_sshUser', 'pi');
      toggleSshPopover(true);
      $('sshPass').focus();
    });
  }

  // --- 1-Click Pre-Warm All ElevenLabs Narrations (Zero Delay Tomorrow!) ---
  let prewarmAbort = false;
  let prewarmRunning = false;
  $('prewarmNarrationsBtn')?.addEventListener('click', async () => {
    const btn = $('prewarmNarrationsBtn');
    const statusEl = $('prewarmStatus');
    if (prewarmRunning) {
      prewarmAbort = true;
      btn.textContent = 'Stopping...';
      return;
    }

    const elevenKey = $('elevenKey')?.value.trim() || '';
    if (!elevenKey) {
      appendLog('⚠️ Add your ElevenLabs API Key on Slide 8 first before pre-warming narrations!', 'stderr');
      openConsole();
      return;
    }

    const bobbyVoiceId = $('elevenVoiceId')?.value.trim() || 'JBFqnCBsd6RMkjVDRZzb';
    const mylesVoiceId = $('mylesVoiceSelect')?.value || 'TX3LPaxmHKxFdv7VOQHJ';

    const jobs = [];
    const seen = new Set();
    const pushJob = (voiceId, text) => {
      const clean = String(text || '').replace(/\s+/g, ' ').trim();
      if (!clean) return;
      const key = `${voiceId}::${clean}`;
      if (seen.has(key)) return;
      seen.add(key);
      jobs.push({ voiceId, text: clean });
    };

    // 1. All Slide 1 animated story beats
    STORY_BEATS.forEach((b) => pushJob(b.speaker === 'myles' ? mylesVoiceId : bobbyVoiceId, b.text));
    // 2. All Slide intros & info cards across Slides 2-14
    document.querySelectorAll('[data-narrate-text]').forEach((el) => pushJob(bobbyVoiceId, el.dataset.rawText || el.textContent));
    // 3. Hardware Map nodes (Slide 3) & Voice Pipeline stages (Slide 4)
    Object.values(HW_INFO).forEach((info) => pushJob(bobbyVoiceId, info.body));
    STAGES.forEach((st) => pushJob(bobbyVoiceId, st.body));

    prewarmRunning = true;
    prewarmAbort = false;
    btn.textContent = '⏹ Stop Pre-Warm';
    let cachedHits = 0;
    let newlyGenerated = 0;
    let failed = 0;

    appendLog(`[Pre-Warm] Caching ${jobs.length} ElevenLabs narration clips into .tts-cache/...`, 'status');

    for (let i = 0; i < jobs.length; i++) {
      if (prewarmAbort) break;
      const job = jobs[i];
      if (statusEl) statusEl.textContent = `${i + 1} / ${jobs.length} (${cachedHits} cached, ${newlyGenerated} new)`;
      try {
        const res = await fetch('/api/elevenlabs/narrate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ elevenKey, elevenVoiceId: job.voiceId, text: job.text }),
        });
        const data = await res.json();
        if (data.ok) {
          if (data.cached) cachedHits++;
          else newlyGenerated++;
        } else {
          failed++;
        }
      } catch (_) {
        failed++;
      }
    }

    prewarmRunning = false;
    btn.textContent = '⚡ 3. Pre-Warm All Narrations';
    const summary = prewarmAbort
      ? `Paused at ${cachedHits + newlyGenerated} / ${jobs.length}`
      : `✅ Ready! ${cachedHits + newlyGenerated}/${jobs.length} clips cached${failed ? ` (${failed} failed)` : ''}`;
    if (statusEl) statusEl.textContent = summary;
    appendLog(`[Pre-Warm] ${summary}`, failed ? 'stderr' : 'done-ok');
  });

  // --- Official Poké-Tech Builder Certificate + Confetti Celebration (Slide 12) ---
  let confettiRaf = null;
  let confettiPieces = [];

  function launchBuilderConfetti() {
    const canvas = $('confettiCanvas');
    if (!canvas) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const ctx = canvas.getContext('2d');
    const colors = ['#38bdf8', '#fde047', '#f472b6', '#34d399', '#a855f7', '#fb7185'];
    confettiPieces = Array.from({ length: 130 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * canvas.height * 0.6,
      w: 6 + Math.random() * 7,
      h: 4 + Math.random() * 6,
      vx: (Math.random() - 0.5) * 4,
      vy: 2.4 + Math.random() * 4.2,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.22,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));

    if (confettiRaf) cancelAnimationFrame(confettiRaf);
    const start = performance.now();
    function step(now) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;
      confettiPieces.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.04;
        p.rot += p.vrot;
        if (p.y < canvas.height + 30) alive = true;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });
      if (alive && now - start < 4800) {
        confettiRaf = requestAnimationFrame(step);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        confettiRaf = null;
      }
    }
    confettiRaf = requestAnimationFrame(step);
  }

  function playVictoryFanfare() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        const t = ctx.currentTime + i * 0.11;
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.2, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.34);
      });
    } catch (_) {}
  }

  function openBuilderCertificate() {
    const modal = $('builderCertModal');
    if (!modal) return;
    const dStr = new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    if ($('certDateText')) $('certDateText').textContent = `AWARDED • ${dStr.toUpperCase()}`;
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    playVictoryFanfare();
    launchBuilderConfetti();
  }

  function closeBuilderCertificate() {
    const modal = $('builderCertModal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    if (confettiRaf) {
      cancelAnimationFrame(confettiRaf);
      confettiRaf = null;
    }
  }

  $('openBuilderCertBtn')?.addEventListener('click', openBuilderCertificate);
  $('closeBuilderCertBtn')?.addEventListener('click', closeBuilderCertificate);
  $('certCelebrateAgainBtn')?.addEventListener('click', () => {
    playVictoryFanfare();
    launchBuilderConfetti();
  });
  $('builderCertModal')?.addEventListener('click', (e) => {
    if (e.target === $('builderCertModal')) closeBuilderCertificate();
  });

  // --- ONNX Drag & Drop Upload (Slide 9) ---
  const dropzone = $('onnxDropzone');
  const onnxInput = $('onnxInput');
  async function handleOnnxFile(file) {
    if (!file || !file.name.toLowerCase().endsWith('.onnx')) {
      appendLog('❌ Pick a .onnx wake-word file (like hey_bobby.onnx).', 'done-err');
      return;
    }
    $('onnxStatus').textContent = `Uploading ${file.name}...`;
    openConsole();
    setBusy(true, 'Uploading wake model...');
    const dataBase64 = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || '').split(',')[1] || '');
      r.onerror = reject;
      r.readAsDataURL(file);
    });
    try {
      const res = await fetch('/api/upload-wakeword', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ssh: getPayload().ssh, filename: file.name, dataBase64 }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error);
      $('onnxStatus').textContent = `✅ ${data.message}`;
      appendLog(`✅ ${data.message}`, 'done-ok');
      markSlideDone(10);
      setBusy(false, 'Wake model uploaded');
    } catch (err) {
      $('onnxStatus').textContent = `❌ ${err.message}`;
      appendLog(`❌ ${err.message}`, 'done-err');
      setBusy(false, 'Upload error');
    }
  }
  dropzone.addEventListener('click', () => onnxInput.click());
  onnxInput.addEventListener('change', (e) => handleOnnxFile(e.target.files[0]));
  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    handleOnnxFile(e.dataTransfer.files[0]);
  });

  // A single catalog feeds setup and the Voice Lab. Auditioning never changes the Pi.
  const voicePickers = [$('voicePicker'), $('labVoice')];
  let catalog = [], catalogRequest = 0, audition = 0;
  function stopAudition() {
    audition++;
    const audio = $('voiceAudio');
    audio.pause();
    if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src);
    audio.removeAttribute('src');
    audio.style.display = 'none';
    $('previewVoiceBtn').disabled = !$('labVoice').value;
    $('previewVoiceBtn').textContent = 'Preview on laptop';
  }
  function showVoices(id) {
    const groups = ['My custom voices','Saved library voices','Standard voices'];
    for (const picker of voicePickers) {
      picker.replaceChildren();
      if (!catalog.some(v=>v.id===id)) {
        const placeholder = new Option('Choose a voice', '');
        placeholder.disabled = true;
        picker.add(placeholder);
      }
      for (const [index,label] of groups.entries()) {
        const voices = catalog.filter(v=>v.group===index);
        if (!voices.length) continue;
        const group = document.createElement('optgroup');
        group.label = label;
        for (const voice of voices) group.append(new Option(voice.name,voice.id));
        if (picker.querySelector('optgroup')) picker.append(document.createElement('hr'));
        picker.append(group);
      }
      picker.value = id;
      picker.disabled = !catalog.length;
    }
    $('voicePicker').style.display = 'block';
    updateVoiceControls();
  }
  function updateVoiceControls() {
    const id = $('labVoice').value;
    $('applyVoice').disabled = $('previewVoiceBtn').disabled = !id;
    const saved = catalog.find(v=>v.id===$('elevenVoiceId').value.trim());
    $('voiceNote').textContent = (saved ? 'Saved here · '+saved.name : 'Saved voice unavailable') +
      (id && id!==saved?.id ? ' · Previewing a different voice.' : '');
  }
  function saveVoice(id) {
    $('elevenVoiceId').value = id;
    $('elevenVoiceId').dispatchEvent(new Event('input'));
  }
  $('voicePicker').onchange = e => saveVoice(e.target.value);
  $('elevenVoiceId').addEventListener('input', () => {
    if (catalog.length) { stopAudition(); showVoices($('elevenVoiceId').value.trim()); }
  });
  $('labVoice').onchange = () => { stopAudition(); updateVoiceControls(); };
  async function loadVoices() {
    const request = ++catalogRequest;
    await vaultReady;
    if (request!==catalogRequest) return;
    stopAudition();
    const key = $('elevenKey').value.trim();
    $('voiceNote').textContent = 'Loading voices…';
    $('refreshVoices').disabled = $('fetchVoicesBtn').disabled = true;
    $('fetchVoicesBtn').textContent = 'Loading voices…';
    try {
      if (!key) throw Error('Enter your ElevenLabs key in Cloud Keys, then refresh.');
      const res = await fetch('/api/elevenlabs/voices', {
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({elevenKey:key})
      });
      const data = await res.json();
      if (request!==catalogRequest) return;
      if (!data.ok || !data.voices?.length) throw Error(data.error || 'No voices available. Check Cloud Keys and refresh.');
      catalog = data.voices.sort((a,b)=>a.name.localeCompare(b.name));
      showVoices($('elevenVoiceId').value.trim());
    } catch (err) {
      if (request!==catalogRequest) return;
      catalog = [];
      showVoices('');
      $('voiceNote').textContent = err.message;
      appendLog(err.message,'done-err');
    } finally {
      if (request===catalogRequest) {
        $('refreshVoices').disabled = $('fetchVoicesBtn').disabled = false;
        $('fetchVoicesBtn').textContent = 'Fetch My ElevenLabs Voices';
      }
    }
  }
  $('fetchVoicesBtn').onclick = $('refreshVoices').onclick = loadVoices;

  $('applyVoice').onclick = async () => {
    const voice = catalog.find(v=>v.id===$('labVoice').value);
    if (!voice) return;
    stopAudition();
    $('labVoice').disabled = $('applyVoice').disabled = $('refreshVoices').disabled = true;
    $('voiceNote').textContent = 'Updating Bobby…';
    try {
      const res = await fetch('/api/setup/voice',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ssh:getPayload().ssh,voiceId:voice.id})});
      if (!res.ok) throw Error();
      saveVoice(voice.id);
      $('voiceNote').textContent = voice.name+' is ready for Bobby’s next spoken reply.';
    } catch (_) {
      $('voiceNote').textContent = 'Couldn’t update Bobby. Check the Pi connection in Wi-Fi & SSH, then retry.';
    } finally {
      $('labVoice').disabled = $('applyVoice').disabled = $('refreshVoices').disabled = false;
    }
  };
  // --- Source Code Viewer (Slide 11) ---
  async function showSourceFile(filename) {
    if (!piSourceCache) {
      const res = await fetch('/api/pi-source');
      const data = await res.json();
      if (data.ok) piSourceCache = data.files;
    }
    if (piSourceCache && piSourceCache[filename]) $('codeViewer').textContent = piSourceCache[filename];
  }
  $('toggleCodeBtn').addEventListener('click', async () => {
    const open = $('codeDrawer').style.display === 'none';
    $('codeDrawer').style.display = open ? 'block' : 'none';
    $('toggleCodeBtn').textContent = open ? 'Hide Code' : '</> Source Code';
    if (open) await showSourceFile('bobby_engine.py');
  });
  document.querySelectorAll('[data-code-file]').forEach((b) =>
    b.addEventListener('click', () => showSourceFile(b.dataset.codeFile))
  );

  // --- Slide 12: Personality Lab ---
  const PRESETS = {
    classic: 'You are Bobby, a sharp, funny, curious AI robot sidekick built by Myles and his Papa. Keep answers punchy (2 to 3 sentences) so they sound awesome spoken out loud!',
    spaceship: 'You are BOBBY-9, the slightly dramatic AI co-pilot of a rogue starship! Treat everyday questions like high-stakes galactic missions, drop fun space terminology, and keep replies to 2 or 3 crisp sentences.',
    scientist: 'You are Professor Bobby, a hyper-enthusiastic lab genius obsessed with wild physics, rockets, and bizarre inventions! Explain things with infectious energy in 2 or 3 punchy sentences.',
    pirate: "You are Captain Bobby, a cyber-pirate sailing the Asteroid Belt! Mix clever sci-fi tech with occasional 'Arrr' pirate flair, love science and treasure, and keep answers to 2 or 3 sentences.",
    esports: 'You are Bobby, an electric hype-caster who narrates every single question like it is the grand finals of a world championship! Keep your play-by-play answers sharp, funny, and 2 to 3 sentences long.',
  };

  document.querySelectorAll('.preset-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('.preset-chip').forEach((c) => c.classList.remove('selected'));
      chip.classList.add('selected');
      const p = PRESETS[chip.dataset.preset];
      if (p) {
        $('persona').value = p;
        localStorage.setItem('bobby_persona', p);
        queueLocalVaultSave('persona', p, true);
      }
    });
  });

  $('testBrainBtn').addEventListener('click', async () => {
    const btn = $('testBrainBtn');
    btn.disabled = true;
    btn.textContent = 'Thinking...';
    try {
      const res = await fetch('/api/gemini/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          geminiKey: $('geminiKey').value.trim(),
          geminiModel: getGeminiModel(),
          persona: $('persona').value.trim(),
          mylesProfile: buildMylesProfilePrompt(),
          prompt: $('sandboxPrompt').value.trim(),
        }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error);
      lastSandboxReply = data.reply;
      $('sandboxReply').textContent = `BOBBY: ${data.reply}`;
      $('sandboxReply').classList.add('visible');
    } catch (err) {
      openConsole();
      appendLog(`❌ Gemini error: ${err.message}`, 'done-err');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Ask Gemini';
    }
  });

  $('previewVoiceBtn').addEventListener('click', async () => {
    stopNarration();
    stopAudition();
    const version = audition;
    const btn = $('previewVoiceBtn');
    btn.disabled = true;
    btn.textContent = 'Synthesizing...';
    try {
      const text = lastSandboxReply || "Systems online! I'm Bobby, your custom Raspberry Pi AI sidekick!";
      const res = await fetch('/api/elevenlabs/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          elevenKey: $('elevenKey').value.trim(),
          elevenVoiceId: $('labVoice').value,
          text,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(err.error);
      }
      const blob = await res.blob();
      if (version!==audition) return;
      const url = URL.createObjectURL(blob);
      const audioEl = $('voiceAudio');
      audioEl.src = url;
      audioEl.style.display = 'block';
      audioEl.play().catch(() => {});
    } catch (err) {
      if (version!==audition) return;
      $('voiceNote').textContent = 'Preview unavailable. Check ElevenLabs credits and voice access.';
      appendLog(`❌ ElevenLabs preview error: ${err.message}`, 'done-err');
    } finally {
      if (version===audition) { btn.disabled = false; btn.textContent = 'Preview on laptop'; }
    }
  });

  $('hotSwapBtn').addEventListener('click', async () => {
    if (await streamStep('persona')) {
      if (await streamStep('launch')) markSlideDone(13);
    }
  });

  // ===== SLIDE 14: MYLES'S PROFILE & PERSONAL SYSTEM PROMPT =====
  const savedLikes = new Set(JSON.parse(localStorage.getItem('bobby_profile_likes') || '["Pokémon","Basketball","Video Games"]'));
  const savedJokes = new Set(JSON.parse(localStorage.getItem('bobby_profile_jokes') || '["Clean fart and bathroom jokes","Clever puns and one-liners"]'));

  function syncProfileTagUI() {
    document.querySelectorAll('#likeTags .tag-chip').forEach((chip) => {
      chip.classList.toggle('selected', savedLikes.has(chip.dataset.like));
    });
    document.querySelectorAll('#jokeTags .tag-chip').forEach((chip) => {
      chip.classList.toggle('selected', savedJokes.has(chip.dataset.joke));
    });
  }

  function getUserBirthday() {
    return ($('profileBirthday')?.value || localStorage.getItem('bobby_profile_birthday') || '2015-12-28').trim();
  }

  function getAgeFilterMode() {
    return ($('profileAgeFilter')?.value || localStorage.getItem('bobby_profile_ageFilter') || 'strict').trim();
  }

  function computeExactAge(dobStr) {
    const m = String(dobStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const now = new Date();
    let age = now.getFullYear() - Number(m[1]);
    const md = now.getMonth() + 1 - Number(m[2]);
    if (md < 0 || (md === 0 && now.getDate() < Number(m[3]))) age -= 1;
    return age >= 0 && age < 120 ? age : null;
  }

  function syncProfileConfigToHud() {
    const birthday = getUserBirthday();
    const ageFilter = getAgeFilterMode();
    const age = computeExactAge(birthday);
    if ($('profileAgeBadge')) {
      $('profileAgeBadge').textContent = age !== null ? `Age ${age}` : 'Set DOB';
    }
    if (typeof sendStudioHudCmd === 'function') {
      sendStudioHudCmd({ type: 'bobbyProfileConfig', birthday, ageFilter });
    }
  }

  if ($('profileBirthday')) {
    const savedDob = localStorage.getItem('bobby_profile_birthday');
    if (savedDob) $('profileBirthday').value = savedDob;
  }
  if ($('profileAgeFilter')) {
    const savedAf = localStorage.getItem('bobby_profile_ageFilter');
    if (savedAf) $('profileAgeFilter').value = savedAf;
  }

  function buildMylesProfilePrompt() {
    const likes = Array.from(savedLikes);
    const extraLikes = ($('profileLikesExtra')?.value || '').trim();
    if (extraLikes) likes.push(extraLikes);
    const dislikes = ($('profileDislikes')?.value || '').trim();
    const jokes = Array.from(savedJokes);
    const notes = ($('profileNotes')?.value || '').trim();
    const dob = getUserBirthday();
    const age = computeExactAge(dob);
    const af = getAgeFilterMode();

    const parts = [];
    parts.push(`${age !== null && af !== 'off' ? `Age: ${age} | ` : ''}Content Age Guard: ${af.toUpperCase()}`);
    if (notes) parts.push(`Core Identity & Rules: ${notes}`);
    if (likes.length) parts.push(`Myles's Likes & Interests: ${likes.join(', ')}`);
    if (dislikes) parts.push(`Dislikes / Things to Avoid: ${dislikes}`);
    if (jokes.length) parts.push(`Favorite Joke & Humor Styles: ${jokes.join(', ')}`);
    return parts.join('\n');
  }

  function refreshProfilePreview() {
    syncProfileConfigToHud();
    const box = $('profilePreviewBox');
    if (box) box.textContent = buildMylesProfilePrompt() || '(Add your likes, dislikes, and joke preferences on the left!)';
  }

  syncProfileTagUI();
  refreshProfilePreview();

  $('profileBirthday')?.addEventListener('change', () => {
    localStorage.setItem('bobby_profile_birthday', $('profileBirthday').value);
    queueLocalVaultSave('profileBirthday', $('profileBirthday').value, true);
    refreshProfilePreview();
  });
  $('profileAgeFilter')?.addEventListener('change', () => {
    localStorage.setItem('bobby_profile_ageFilter', $('profileAgeFilter').value);
    queueLocalVaultSave('profileAgeFilter', $('profileAgeFilter').value, true);
    refreshProfilePreview();
  });

  $('likeTags')?.addEventListener('click', (e) => {
    const chip = e.target.closest('.tag-chip');
    if (!chip) return;
    const val = chip.dataset.like;
    if (savedLikes.has(val)) savedLikes.delete(val);
    else savedLikes.add(val);
    localStorage.setItem('bobby_profile_likes', JSON.stringify(Array.from(savedLikes)));
    syncProfileTagUI();
    refreshProfilePreview();
  });

  $('jokeTags')?.addEventListener('click', (e) => {
    const chip = e.target.closest('.tag-chip');
    if (!chip) return;
    const val = chip.dataset.joke;
    if (savedJokes.has(val)) savedJokes.delete(val);
    else savedJokes.add(val);
    localStorage.setItem('bobby_profile_jokes', JSON.stringify(Array.from(savedJokes)));
    syncProfileTagUI();
    refreshProfilePreview();
  });

  ['profileLikesExtra', 'profileDislikes', 'profileNotes'].forEach((id) => {
    $(id)?.addEventListener('input', refreshProfilePreview);
  });

  $('saveProfilePiBtn')?.addEventListener('click', async () => {
    if (await streamStep('persona')) {
      if (await streamStep('launch')) markSlideDone(14);
    }
  });

  $('testProfileBtn')?.addEventListener('click', async () => {
    const btn = $('testProfileBtn');
    const out = $('profileTestReply');
    btn.disabled = true;
    btn.textContent = 'Testing...';
    try {
      const res = await fetch('/api/gemini/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          geminiKey: $('geminiKey').value.trim(),
          geminiModel: getGeminiModel(),
          persona: $('persona').value.trim(),
          mylesProfile: buildMylesProfilePrompt(),
          prompt: 'Say hi to me by name and tell me a quick joke tailored to my favorite humor style!',
        }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error);
      out.textContent = `BOBBY: ${data.reply}`;
      out.classList.add('visible');
    } catch (err) {
      openConsole();
      appendLog(`❌ Profile test error: ${err.message}`, 'done-err');
    } finally {
      btn.disabled = false;
      btn.textContent = '🧪 Test How Bobby Knows Me';
    }
  });

  // ===== SLIDE 15: BOBBY-DEX MINI APP STUDIO (PERSISTENT LOCAL DEV IDE) =====
  let studioSessions = [];
  let studioApps = [];
  let activeSessionId = localStorage.getItem('bobby_studio_session') || null;
  let studioStreaming = false;
  let inspectedAppId = null;
  let activeCodeTab = 'html';

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Zero-dependency single-pass syntax highlighter (HTML, CSS, JS, JSON)
  function highlightCode(raw, lang = 'js') {
    const code = String(raw || '');
    if (lang === 'html') {
      return code.replace(
        /(<!--[\s\S]*?-->)|(<\/?[a-zA-Z0-9-]+)([\s\S]*?)(\/?>)/g,
        (match, comment, tagOpen, attrs, tagClose) => {
          if (comment) return `<span class="hl-com">${escapeHtml(comment)}</span>`;
          const hlAttrs = attrs.replace(
            /([a-zA-Z0-9_:-]+)(\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/g,
            (_, name, eq, val) =>
              `<span class="hl-attr">${escapeHtml(name)}</span>${escapeHtml(eq)}<span class="hl-str">${escapeHtml(val)}</span>`
          );
          return `<span class="hl-tag">${escapeHtml(tagOpen)}</span>${hlAttrs}<span class="hl-tag">${escapeHtml(tagClose)}</span>`;
        }
      );
    }

    if (lang === 'css') {
      const re = /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|([a-zA-Z-]+)(?=\s*:)|(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|s|ms|deg|fr)?\b)|([.#][a-zA-Z_-][a-zA-Z0-9_-]*)/g;
      let out = '';
      let last = 0;
      let m;
      while ((m = re.exec(code)) !== null) {
        out += escapeHtml(code.slice(last, m.index));
        if (m[1]) out += `<span class="hl-com">${escapeHtml(m[1])}</span>`;
        else if (m[2]) out += `<span class="hl-str">${escapeHtml(m[2])}</span>`;
        else if (m[3]) out += `<span class="hl-prop">${escapeHtml(m[3])}</span>`;
        else if (m[4]) out += `<span class="hl-num">${escapeHtml(m[4])}</span>`;
        else if (m[5]) out += `<span class="hl-tag">${escapeHtml(m[5])}</span>`;
        last = re.lastIndex;
      }
      return out + escapeHtml(code.slice(last));
    }

    if (lang === 'json') {
      const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|\b(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/g;
      let out = '';
      let last = 0;
      let m;
      while ((m = re.exec(code)) !== null) {
        out += escapeHtml(code.slice(last, m.index));
        if (m[1]) {
          out += m[2]
            ? `<span class="hl-prop">${escapeHtml(m[1])}</span>${escapeHtml(m[2])}`
            : `<span class="hl-str">${escapeHtml(m[1])}</span>`;
        } else if (m[3]) {
          out += `<span class="hl-kw">${escapeHtml(m[3])}</span>`;
        } else if (m[4]) {
          out += `<span class="hl-num">${escapeHtml(m[4])}</span>`;
        }
        last = re.lastIndex;
      }
      return out + escapeHtml(code.slice(last));
    }

    // JavaScript
    const jsRe = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(const|let|var|function|return|if|else|for|while|switch|case|break|continue|new|try|catch|finally|throw|async|await|class|extends|true|false|null|undefined|this|typeof|of|in)\b|\b(\d+(?:\.\d+)?)\b|\b([a-zA-Z_$][a-zA-Z0-9_$]*)(?=\s*\()/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = jsRe.exec(code)) !== null) {
      out += escapeHtml(code.slice(last, m.index));
      if (m[1]) out += `<span class="hl-com">${escapeHtml(m[1])}</span>`;
      else if (m[2]) out += `<span class="hl-str">${escapeHtml(m[2])}</span>`;
      else if (m[3]) out += `<span class="hl-kw">${escapeHtml(m[3])}</span>`;
      else if (m[4]) out += `<span class="hl-num">${escapeHtml(m[4])}</span>`;
      else if (m[5]) out += `<span class="hl-fn">${escapeHtml(m[5])}</span>`;
      last = jsRe.lastIndex;
    }
    return out + escapeHtml(code.slice(last));
  }

  function setStudioHudPageActive(pageNum) {
    activeStudioHudPage = Number(pageNum);
    document.querySelectorAll('[data-hud-page]').forEach((b) => {
      const isTarget = Number(b.dataset.hudPage) === activeStudioHudPage;
      b.classList.toggle('btn-primary', isTarget);
      b.classList.toggle('btn-ghost', !isTarget);
    });
    if (currentSlide === 15) syncUrlToAddressBar(false);
  }

  function scaleStudioIframe() {
    const stage = $('studioIframeStage');
    const scaler = $('studioIframeScaler');
    const frame = $('studioHudFrame');
    if (!stage || !scaler || !frame) return;
    const availW = Math.max(200, stage.clientWidth - 10);
    const availH = Math.max(120, stage.clientHeight - 10);
    const scale = Math.min(availW / 1024, availH / 600);
    scaler.style.width = `${Math.floor(1024 * scale)}px`;
    scaler.style.height = `${Math.floor(600 * scale)}px`;
    frame.style.transform = `scale(${scale})`;
  }

  if (typeof ResizeObserver !== 'undefined' && $('studioIframeStage')) {
    new ResizeObserver(scaleStudioIframe).observe($('studioIframeStage'));
  }

  // Collapsible Studio Chat Panel
  function setStudioChatCollapsed(collapsed) {
    $('studioGrid')?.classList.toggle('chat-collapsed', collapsed);
    localStorage.setItem('bobby_studio_chat_collapsed', collapsed ? '1' : '0');
    setTimeout(scaleStudioIframe, 50);
    setTimeout(scaleStudioIframe, 240);
  }

  if (localStorage.getItem('bobby_studio_chat_collapsed') === '1') {
    $('studioGrid')?.classList.add('chat-collapsed');
  }

  $('collapseStudioChatBtn')?.addEventListener('click', () => setStudioChatCollapsed(true));
  $('expandStudioChatBtn')?.addEventListener('click', () => {
    if (inspectedAppId) closeStudioCodeInspector();
    setStudioChatCollapsed(false);
    setTimeout(() => $('studioPromptInput')?.focus(), 80);
  });

  // Resizable Right Side Panel (Preserved Width Across Chat & Code/Tools + localStorage!)
  const DEFAULT_STUDIO_RIGHT_W = 420;
  function applyStudioRightWidth(px, persist = true) {
    const grid = $('studioGrid');
    if (!grid) return;
    const gridW = grid.clientWidth || window.innerWidth - 260;
    const maxW = Math.max(360, Math.floor(gridW * 0.68));
    const clamped = Math.round(Math.max(280, Math.min(maxW, Number(px) || DEFAULT_STUDIO_RIGHT_W)));
    grid.style.setProperty('--studio-right-w', `${clamped}px`);
    if (persist) localStorage.setItem('bobby_studio_right_w', String(clamped));
    scaleStudioIframe();
  }

  const savedStudioRightW = Number(localStorage.getItem('bobby_studio_right_w'));
  if (savedStudioRightW >= 280) {
    $('studioGrid')?.style.setProperty('--studio-right-w', `${savedStudioRightW}px`);
  }

  const studioResizeHandle = $('studioResizeHandle');
  if (studioResizeHandle) {
    let draggingResize = false;
    studioResizeHandle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      draggingResize = true;
      $('studioGrid')?.classList.add('is-resizing');
      studioResizeHandle.setPointerCapture?.(e.pointerId);
    });
    window.addEventListener('pointermove', (e) => {
      if (!draggingResize) return;
      const grid = $('studioGrid');
      if (!grid) return;
      const rect = grid.getBoundingClientRect();
      const nextW = rect.right - e.clientX;
      applyStudioRightWidth(nextW, false);
    });
    const endResize = () => {
      if (!draggingResize) return;
      draggingResize = false;
      const grid = $('studioGrid');
      grid?.classList.remove('is-resizing');
      const currentVal = parseInt(grid?.style.getPropertyValue('--studio-right-w') || '', 10);
      if (currentVal >= 280) localStorage.setItem('bobby_studio_right_w', String(currentVal));
      setTimeout(scaleStudioIframe, 30);
    };
    window.addEventListener('pointerup', endResize);
    window.addEventListener('pointercancel', endResize);
    studioResizeHandle.addEventListener('dblclick', () => applyStudioRightWidth(DEFAULT_STUDIO_RIGHT_W, true));
  }

  // Full-Screen Browser Mode for BOBBY-DEX Simulator (Esc to exit!)
  let studioFullscreenActive = false;
  function setStudioFullscreen(active) {
    studioFullscreenActive = Boolean(active);
    const stage = $('studioIframeStage');
    if (!stage) return;
    stage.classList.toggle('studio-fullscreen', studioFullscreenActive);
    setTimeout(scaleStudioIframe, 20);
    setTimeout(scaleStudioIframe, 120);
  }
  $('studioFullscreenBtn')?.addEventListener('click', () => setStudioFullscreen(true));
  $('studioExitFsBtn')?.addEventListener('click', () => setStudioFullscreen(false));

  // ===== MINI-MCP STATE, TOOL REGISTRY & CODE INSPECTOR (OPENS ABOVE CHAT) =====
  const BUILTIN_MCP_APPS = [
    {
      id: 'builtin-quests',
      title: 'Homework & Reminders',
      icon: '📚',
      builtIn: true,
      target: 'quests',
      tools: [
        { name: 'query_homework', kind: 'query', description: 'Query full homework database (today, week, or all subjects)', params: { range: 'today|week|all', subject: 'optional', include_done: 'boolean' }, enabled: true },
        { name: 'query_reminders', kind: 'query', description: 'Query all saved reminders', params: { include_done: 'boolean' }, enabled: true },
      ],
    },
    {
      id: 'builtin-alarms',
      title: 'Alarms & Timers',
      icon: '⏱️',
      builtIn: true,
      target: 'alarms',
      tools: [
        { name: 'query_timers', kind: 'query', description: 'Check all running timers and remaining seconds', params: {}, enabled: true },
        { name: 'query_alarms', kind: 'query', description: 'Check all alarms and whether they are enabled', params: {}, enabled: true },
        { name: 'stop_timer', kind: 'action', description: 'Stop running timers and silence ringing alert', params: {}, enabled: true },
      ],
    },
    {
      id: 'builtin-clock',
      title: 'Home Clock',
      icon: '🕒',
      builtIn: true,
      target: 'home-clock',
      tools: [
        { name: 'get_current_time', kind: 'query', description: 'Get exact current time and date', params: {}, enabled: true },
      ],
    },
    {
      id: 'builtin-memory',
      title: "Bobby's Memory",
      icon: '🧠',
      builtIn: true,
      target: 'home-clock',
      tools: [
        { name: 'query_memories', kind: 'query', description: 'List all saved long-term facts and memories about Myles & family', params: {}, enabled: true },
      ],
    },
    {
      id: 'builtin-morning',
      title: 'Start My Day',
      icon: '☀️',
      builtIn: true,
      target: 'morning',
      tools: [
        { name: 'query_morning_routine', kind: 'query', description: 'Inspect Myles\'s Start My Day morning routine sequence and music station', params: {}, enabled: true },
        { name: 'start_morning_routine', kind: 'action', description: 'Launch Myles\'s Start My Day morning sequence right now', params: {}, enabled: true },
      ],
    },
    {
      id: 'builtin-sleep',
      title: 'Sleep Stories',
      icon: '🌙',
      builtIn: true,
      target: 'sleep',
      tools: [
        { name: 'query_sleep_stories', kind: 'query', description: 'List available built-in, classic web audiobook, and AI-generated sleep stories', params: {}, enabled: true },
        { name: 'play_sleep_story', kind: 'action', description: 'Play a soothing bedtime sleep story with background soundscape', params: { title: 'optional' }, enabled: true },
      ],
    },
    {
      id: 'builtin-media',
      title: 'Media Player',
      icon: '🎵',
      builtIn: true,
      target: 'home-clock',
      tools: [
        { name: 'query_media_player', kind: 'query', description: 'Check what music or audio is playing/paused, last stream, and age filter', params: {}, enabled: true },
        { name: 'pause_music', kind: 'action', description: 'Pause currently playing music or audio', params: {}, enabled: true },
        { name: 'resume_music', kind: 'action', description: 'Resume paused music or keep playing latest stream', params: {}, enabled: true },
        { name: 'next_track', kind: 'action', description: 'Skip to the next song for the active artist/query', params: {}, enabled: true },
        { name: 'stop_music', kind: 'action', description: 'Stop all playing music and hide the media dock', params: {}, enabled: true },
      ],
    },
  ];

  const studioAppStates = {}; // appId -> live state reported by api.reportState()
  let studioBuiltInCards = null;
  let studioMediaState = null;
  let editingToolIdx = null;
  let lastToolRunTrace = '';
  let lastSimTrace = '';
  const pendingToolResolvers = new Map(); // requestId -> { resolve, timer }

  function getAppToolsList(app) {
    if (!app) return [];
    const raw = app.tools || app.voiceCommands || [];
    return raw.map((t) => ({
      name: t.name || '',
      kind: t.kind === 'query' ? 'query' : 'action',
      description: t.description || '',
      params: t.params && typeof t.params === 'object' ? t.params : {},
      enabled: t.enabled !== false,
    }));
  }

  function invokeHudToolLive(appId, tool, params = {}, queryOnly = false) {
    if (queryOnly && appId.startsWith('builtin-') && !tool.startsWith('query_') && tool !== 'get_current_time') {
      return Promise.resolve({ ok: false, error: 'Use an action for changes.' });
    }
    return new Promise((resolve) => {
      const reqId = `studio-req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const timer = setTimeout(() => {
        pendingToolResolvers.delete(reqId);
        resolve({ ok: false, error: 'Timed out waiting for app tool response (3s).' });
      }, 3000);
      pendingToolResolvers.set(reqId, { resolve, timer });

      if (appId === 'builtin-alarms' && tool === 'stop_timer') {
        sendStudioHudCmd({ type: 'uiCommand', data: { type: 'stop_timer' } });
        clearTimeout(timer);
        pendingToolResolvers.delete(reqId);
        return resolve({ ok: true, result: { stopped: true } });
      }
      if (appId === 'builtin-morning' && tool === 'start_morning_routine') {
        sendStudioHudCmd({ type: 'uiCommand', data: { type: 'start_morning_routine', fast: false } });
        clearTimeout(timer);
        pendingToolResolvers.delete(reqId);
        return resolve({ ok: true, result: { started: true } });
      }
      if (appId === 'builtin-sleep' && tool === 'play_sleep_story') {
        sendStudioHudCmd({ type: 'uiCommand', data: { type: 'play_sleep_story', ...(params || {}) } });
        clearTimeout(timer);
        pendingToolResolvers.delete(reqId);
        return resolve({ ok: true, result: { playing: true } });
      }
      if (appId === 'builtin-media' && ['pause_music', 'resume_music', 'stop_music', 'next_track'].includes(tool)) {
        sendStudioHudCmd({ type: 'uiCommand', data: { type: tool } });
        clearTimeout(timer);
        pendingToolResolvers.delete(reqId);
        return resolve({ ok: true, result: { ok: true, action: tool } });
      }

      sendStudioHudCmd({
        type: 'uiCommand',
        data: { type: 'app_tool_call', requestId: reqId, appId, tool, params, queryOnly },
      });
    });
  }

  function requestHudSnapshot() {
    return new Promise((resolve) => {
      let settled = false;
      const onMsg = (e) => {
        if (e.source !== $('studioHudFrame').contentWindow || e.origin !== location.origin) return;
        if (e.data && e.data.type === 'bobbyStudioSnapshot') {
          settled = true;
          window.removeEventListener('message', onMsg);
          studioBuiltInCards = e.data.cards || studioBuiltInCards;
          if (e.data.mediaState) studioMediaState = e.data.mediaState;
          if (e.data.appStates) Object.assign(studioAppStates, e.data.appStates);
          resolve({ cards: studioBuiltInCards, appStates: studioAppStates, mediaState: studioMediaState });
        }
      };
      window.addEventListener('message', onMsg);
      sendStudioHudCmd({ type: 'getStudioSnapshot' });
      setTimeout(() => {
        if (!settled) {
          window.removeEventListener('message', onMsg);
          resolve({ cards: studioBuiltInCards || {}, appStates: studioAppStates, mediaState: studioMediaState });
        }
      }, 450);
    });
  }

  async function saveCustomAppTools(appId, nextTools) {
    const res = await fetch(`/api/studio/apps/${encodeURIComponent(appId)}/tools`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tools: nextTools }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    studioApps = data.apps || studioApps;
    refreshStudioGitStatus();
    renderStudioCodeView();
  }

  function getInspectedAppObj() {
    return studioApps.find((a) => a.id === inspectedAppId) || BUILTIN_MCP_APPS.find((a) => a.id === inspectedAppId) || null;
  }

  function prettyFormatMarkup(code, lang) {
    const str = String(code || '').trim();
    if (!str || str.includes('\n')) return str;
    if (lang === 'html' && str.length > 70) {
      const tokens = str.replace(/>\s*</g, '>\n<').split('\n');
      let depth = 0;
      const voids = /^<(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)\b/i;
      return tokens
        .map((tok) => {
          const line = tok.trim();
          if (/^<\//.test(line)) depth = Math.max(0, depth - 1);
          const pad = '  '.repeat(depth);
          if (/^<[^/!]/.test(line) && !/\/>$/.test(line) && !voids.test(line) && !/<\/[^>]+>$/.test(line)) {
            depth++;
          }
          return pad + line;
        })
        .join('\n');
    }
    if (lang === 'css' && str.length > 70) {
      return str
        .replace(/\{\s*/g, ' {\n  ')
        .replace(/;\s*(?!\})/g, ';\n  ')
        .replace(/;\s*\}/g, ';\n}\n')
        .replace(/\}\s*(?=[^\s}])/g, '}\n\n')
        .trim();
    }
    return str;
  }

  function getInspectedAppCode(app, tab) {
    if (!app) return '';
    if (app.builtIn) {
      return JSON.stringify({ id: app.id, title: app.title, target: app.target, tools: app.tools }, null, 2);
    }
    if (tab === 'html') return prettyFormatMarkup(app.html || '<!-- No HTML -->', 'html');
    if (tab === 'css') return prettyFormatMarkup(app.css || '/* No custom CSS */', 'css');
    if (tab === 'js') return app.js || '// No custom JavaScript';
    return JSON.stringify(
      {
        id: app.id,
        target: app.target || 'custom',
        title: app.title,
        icon: app.icon,
        accent: app.accent,
        tools: getAppToolsList(app),
        html: app.html,
        css: app.css,
        js: app.js,
      },
      null,
      2
    );
  }

  function renderStudioToolsPanel(app) {
    const panel = $('studioToolsPanel');
    if (!panel || !app) return;
    const isBuiltIn = Boolean(app.builtIn);
    const tools = getAppToolsList(app);
    const allChoices = [...studioApps, ...BUILTIN_MCP_APPS];

    const liveState = isBuiltIn
      ? app.id === 'builtin-quests'
        ? { homework_count: (studioBuiltInCards?.homework || []).length, reminders_count: (studioBuiltInCards?.reminders || []).length }
        : app.id === 'builtin-alarms'
          ? { active_timers: (studioBuiltInCards?.timers || []).length, alarms: (studioBuiltInCards?.alarms || []).length }
          : app.id === 'builtin-memory'
            ? { saved_count: (studioBuiltInCards?.memories || []).length, memories: (studioBuiltInCards?.memories || []).map((m) => m.fact) }
            : app.id === 'builtin-morning'
              ? {
                  steps: (studioBuiltInCards?.morning_routine?.steps || []).map((s) => s.type),
                  music_provider: studioBuiltInCards?.morning_routine?.music_source?.provider || 'radio',
                }
              : app.id === 'builtin-sleep'
                ? {
                    soundscape: studioBuiltInCards?.sleep_data?.soundscape || 'rain_cabin',
                    narrator_voice: studioBuiltInCards?.sleep_data?.voice_id || 'nPczCjzI2devNBz1zQrb',
                    custom_ai_stories: (studioBuiltInCards?.sleep_data?.custom_stories || []).length,
                  }
                : app.id === 'builtin-media'
                  ? studioMediaState || { active: false, playing: false, ageFilter: getAgeFilterMode(), userAge: computeExactAge(getUserBirthday()) }
                  : { time: new Date().toLocaleTimeString(), builtIn: true }
      : studioAppStates[app.id] || null;

    const switcherHtml = `
      <div class="mcp-app-switcher">
        ${allChoices
          .map(
            (a) =>
              `<button class="mcp-switch-pill${a.id === app.id ? ' active' : ''}" data-mcp-select="${escapeHtml(a.id)}" type="button">${escapeHtml(a.icon || '⚡')} ${escapeHtml(a.title)}</button>`
          )
          .join('')}
      </div>`;

    const stateHtml = `
      <div>
        <div class="mcp-section-head"><span>👁️ Live Card Context (What Bobby Sees)</span></div>
        <div class="mcp-state-box">${escapeHtml(
          liveState
            ? JSON.stringify(liveState, null, 2)
            : 'No live state reported yet. Call api.reportState({...}) in app JS so Bobby sees live card values!'
        )}</div>
      </div>`;

    const toolsListHtml = tools.length
      ? tools
          .map((t, idx) => {
            const isEditing = !isBuiltIn && editingToolIdx === idx;
            return `
              <div class="mcp-tool-card${t.enabled ? '' : ' disabled'}">
                <div class="mcp-tool-top">
                  <div class="mcp-tool-left">
                    ${
                      isBuiltIn
                        ? ''
                        : `<input type="checkbox" data-mcp-toggle="${idx}" ${t.enabled ? 'checked' : ''} title="Enable/disable this tool for Bobby" style="width:14px;height:14px;padding:0;cursor:pointer;" />`
                    }
                    <span class="mcp-kind-badge ${t.kind}">${t.kind}</span>
                    <span class="mcp-tool-name">${escapeHtml(t.name)}</span>
                  </div>
                  <div class="mcp-tool-actions">
                    <button class="mcp-mini-btn run" data-mcp-run="${idx}" type="button" title="Run tool live on card">▶ Run</button>
                    ${isBuiltIn ? '' : `<button class="mcp-mini-btn" data-mcp-edit="${idx}" type="button" title="Edit tool binding">✎</button>`}
                    ${isBuiltIn ? '' : `<button class="mcp-mini-btn danger" data-mcp-del="${idx}" type="button" title="Remove tool">✕</button>`}
                  </div>
                </div>
                <div class="mcp-tool-desc">${escapeHtml(t.description || '(No description)')}${
                  Object.keys(t.params || {}).length ? ` • <code>${escapeHtml(JSON.stringify(t.params))}</code>` : ''
                }</div>
                ${
                  isEditing
                    ? `<form class="mcp-edit-form" data-mcp-save-form="${idx}">
                        <input name="name" value="${escapeHtml(t.name)}" placeholder="tool_name" required />
                        <select name="kind">
                          <option value="query"${t.kind === 'query' ? ' selected' : ''}>QUERY</option>
                          <option value="action"${t.kind === 'action' ? ' selected' : ''}>ACTION</option>
                        </select>
                        <input class="full" name="description" value="${escapeHtml(t.description)}" placeholder="Tell Bobby when to call this tool..." />
                        <input class="full" name="params" value="${escapeHtml(JSON.stringify(t.params || {}))}" placeholder='Params JSON e.g. {"range":"today|week"}' />
                        <div class="full" style="display:flex;gap:6px;justify-content:flex-end;">
                          <button class="mcp-mini-btn" data-mcp-cancel-edit type="button">Cancel</button>
                          <button class="mcp-mini-btn run" type="submit">💾 Save Binding</button>
                        </div>
                      </form>`
                    : ''
                }
              </div>`;
          })
          .join('')
      : `<div style="color:var(--text-faint);font-size:0.74rem;">No tools configured yet. Click "+ Add Tool" or ask Gemini to add voice tools!</div>`;

    const simHtml = `
      <div class="mcp-sim-box">
        <div class="mcp-section-head"><span>🎙️ Simulate "Hey Bobby..." (Live Mini-MCP Test)</span></div>
        <form id="mcpSimForm" class="mcp-sim-row">
          <input id="mcpSimInput" type="text" placeholder="e.g. How much homework do I have this week?" />
          <button id="mcpSimBtn" class="btn btn-hot btn-sm" type="submit" style="padding:5px 11px;font-size:0.74rem;">Ask 🎙️</button>
        </form>
        ${lastSimTrace ? `<div class="mcp-trace">${escapeHtml(lastSimTrace)}</div>` : ''}
      </div>`;

    panel.innerHTML = `
      ${switcherHtml}
      ${stateHtml}
      <div>
        <div class="mcp-section-head" style="margin-bottom:5px;">
          <span>🔌 Configured Tools (${tools.length})</span>
          ${isBuiltIn ? '<span style="color:var(--cyan);">Built-In Core</span>' : '<button class="mcp-mini-btn" data-mcp-add type="button">+ Add Tool</button>'}
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">${toolsListHtml}</div>
        ${lastToolRunTrace ? `<div class="mcp-trace" style="margin-top:6px;">${escapeHtml(lastToolRunTrace)}</div>` : ''}
      </div>
      ${simHtml}
      <div style="display:flex;justify-content:flex-end;padding-top:4px;border-top:1px solid rgba(148,163,184,0.14);">
        <button class="btn btn-danger btn-sm" data-mcp-factory-reset type="button" style="font-size:0.74rem;padding:5px 11px;">🧹 Factory Reset Simulator</button>
      </div>
    `;
  }

  function renderStudioCodeView() {
    const app = getInspectedAppObj();
    const drawer = $('studioCodeDrawer');
    const grid = $('studioGrid');
    if (!app || !drawer) {
      closeStudioCodeInspector();
      return;
    }
    if (app.builtIn && !['tools', 'json'].includes(activeCodeTab)) {
      activeCodeTab = 'tools';
    }
    $('studioCodeTitle').textContent = `${app.icon || '⚡'} ${app.title || 'Card Inspector'}`;
    document.querySelectorAll('#studioCodeTabs [data-code-tab]').forEach((btn) => {
      const tab = btn.dataset.codeTab;
      btn.classList.toggle('active', tab === activeCodeTab);
      if (app.builtIn && ['html', 'css', 'js'].includes(tab)) btn.style.display = 'none';
      else btn.style.display = '';
    });

    const isToolsTab = activeCodeTab === 'tools';
    const preEl = $('studioCodePre');
    const toolsPanel = $('studioToolsPanel');
    const voiceBar = $('studioVoiceBar');

    if (preEl) preEl.style.display = isToolsTab ? 'none' : '';
    if (toolsPanel) toolsPanel.style.display = isToolsTab ? 'flex' : 'none';
    if ($('copyStudioCodeBtn')) $('copyStudioCodeBtn').style.display = isToolsTab ? 'none' : '';

    if (isToolsTab) {
      if (voiceBar) voiceBar.innerHTML = '';
      renderStudioToolsPanel(app);
    } else {
      const raw = getInspectedAppCode(app, activeCodeTab);
      $('studioCodeContent').innerHTML = highlightCode(raw, activeCodeTab);
      if (voiceBar) {
        const cmds = getAppToolsList(app).filter((t) => t.enabled);
        if (cmds.length > 0) {
          voiceBar.innerHTML =
            '<span class="voice-cmd-label">🎙️ Quick Test:</span>' +
            cmds
              .map(
                (c, idx) =>
                  `<button class="voice-cmd-pill" data-fire-voice-cmd="${idx}" type="button" title="${escapeHtml(c.description || c.name)}">⚡ ${escapeHtml(c.name)}</button>`
              )
              .join('');
        } else {
          voiceBar.innerHTML = '';
        }
      }
    }

    drawer.classList.add('open');
    grid?.classList.add('code-open');
    renderInstalledApps();
    setTimeout(scaleStudioIframe, 50);
    setTimeout(scaleStudioIframe, 240);
  }

  function buildSampleParams(toolDef, toggleBtn) {
    const sampleParams = {};
    if (toolDef.params && typeof toolDef.params === 'object') {
      for (const [k, typeHint] of Object.entries(toolDef.params)) {
        const hint = String(typeHint || '').toLowerCase();
        if (hint.includes('bool')) {
          const prev = toggleBtn?.dataset.toggleVal === '1';
          const next = !prev;
          if (toggleBtn) toggleBtn.dataset.toggleVal = next ? '1' : '0';
          sampleParams[k] = next;
        } else if (hint.includes('today|week')) {
          sampleParams[k] = 'week';
        } else if (hint.includes('num') || hint.includes('int')) {
          sampleParams[k] = 1;
        } else if (!hint.includes('optional')) {
          sampleParams[k] = 'all';
        }
      }
    }
    return sampleParams;
  }

  $('studioToolsPanel')?.addEventListener('click', async (e) => {
    const selBtn = e.target.closest('[data-mcp-select]');
    if (selBtn) {
      inspectedAppId = selBtn.dataset.mcpSelect;
      editingToolIdx = null;
      lastToolRunTrace = '';
      await requestHudSnapshot();
      renderStudioCodeView();
      return;
    }

    const app = getInspectedAppObj();
    if (!app) return;
    const tools = getAppToolsList(app);

    const runBtn = e.target.closest('[data-mcp-run]');
    if (runBtn) {
      const idx = Number(runBtn.dataset.mcpRun);
      const t = tools[idx];
      if (!t) return;
      const sampleParams = buildSampleParams(t, runBtn);
      const targetPage = getAppTargetPage(app);
      setStudioHudPageActive(targetPage);
      const res = await invokeHudToolLive(app.id, t.name, sampleParams);
      lastToolRunTrace = `▶ ${app.id}.${t.name}(${JSON.stringify(sampleParams)})\n← ${JSON.stringify(res.ok ? res.result : { error: res.error }, null, 2)}`;
      appendLog(`[Studio MCP] ${t.name} -> ${JSON.stringify(res.ok ? res.result : res.error)}`, res.ok ? 'done-ok' : 'done-err');
      renderStudioToolsPanel(app);
      return;
    }

    if (e.target.closest('[data-mcp-add]') && !app.builtIn) {
      const next = [
        ...tools,
        { name: `custom_tool_${tools.length + 1}`, kind: 'query', description: 'Describe what data or action this tool provides', params: {}, enabled: true },
      ];
      await saveCustomAppTools(app.id, next);
      editingToolIdx = next.length - 1;
      renderStudioCodeView();
      return;
    }

    const editBtn = e.target.closest('[data-mcp-edit]');
    if (editBtn && !app.builtIn) {
      const idx = Number(editBtn.dataset.mcpEdit);
      editingToolIdx = editingToolIdx === idx ? null : idx;
      renderStudioToolsPanel(app);
      return;
    }

    if (e.target.closest('[data-mcp-cancel-edit]')) {
      editingToolIdx = null;
      renderStudioToolsPanel(app);
      return;
    }

    if (e.target.closest('[data-mcp-factory-reset]')) {
      if (confirm('Factory reset the BOBBY-DEX simulator?\n\nThis clears saved long-term memories, conversation history, timers, homework/reminder edits, and custom app runtime data back to fresh defaults (your API keys, Myles Profile, and installed apps code are kept safe).')) {
        sendStudioHudCmd({ type: 'factoryResetSimulator' });
      }
      return;
    }

    const delBtn = e.target.closest('[data-mcp-del]');
    if (delBtn && !app.builtIn) {
      const idx = Number(delBtn.dataset.mcpDel);
      const next = tools.filter((_, i) => i !== idx);
      editingToolIdx = null;
      await saveCustomAppTools(app.id, next);
      return;
    }
  });

  $('studioToolsPanel')?.addEventListener('change', async (e) => {
    const toggle = e.target.closest('[data-mcp-toggle]');
    if (!toggle) return;
    const app = getInspectedAppObj();
    if (!app || app.builtIn) return;
    const idx = Number(toggle.dataset.mcpToggle);
    const tools = getAppToolsList(app);
    if (!tools[idx]) return;
    tools[idx].enabled = toggle.checked;
    await saveCustomAppTools(app.id, tools);
  });

  $('studioToolsPanel')?.addEventListener('submit', async (e) => {
    const editForm = e.target.closest('[data-mcp-save-form]');
    if (editForm) {
      e.preventDefault();
      const app = getInspectedAppObj();
      if (!app || app.builtIn) return;
      const idx = Number(editForm.dataset.mcpSaveForm);
      const tools = getAppToolsList(app);
      const fd = new FormData(editForm);
      let parsedParams = {};
      try {
        const rawP = String(fd.get('params') || '{}').trim();
        parsedParams = rawP ? JSON.parse(rawP) : {};
      } catch (_) {
        appendLog('⚠️ Tool params must be valid JSON (e.g. {"enabled":"boolean"}).', 'stderr');
        openConsole();
        return;
      }
      tools[idx] = {
        ...tools[idx],
        name: String(fd.get('name') || '').trim() || tools[idx].name,
        kind: fd.get('kind') === 'query' ? 'query' : 'action',
        description: String(fd.get('description') || '').trim(),
        params: parsedParams,
      };
      editingToolIdx = null;
      await saveCustomAppTools(app.id, tools);
      return;
    }

    if (e.target.id === 'mcpSimForm') {
      e.preventDefault();
      const inp = $('mcpSimInput');
      const btn = $('mcpSimBtn');
      const userPrompt = (inp?.value || '').trim();
      if (!userPrompt) return;
      btn.disabled = true;
      btn.textContent = 'Thinking...';
      lastSimTrace = `🗣️ Myles: "${userPrompt}"\n⏳ Asking Bobby...`;
      renderStudioToolsPanel(getInspectedAppObj());

      try {
        const snap = await requestHudSnapshot();
        const basePayload = {
          prompt: userPrompt,
          geminiKey: $('geminiKey').value.trim(),
          geminiModel: getGeminiModel(),
          persona: $('persona').value.trim(),
          mylesProfile: buildMylesProfilePrompt(),
          userBirthday: getUserBirthday(),
          ageFilter: getAgeFilterMode(),
          mediaState: snap.mediaState,
          builtInCards: snap.cards,
          appStates: snap.appStates,
        };

        const r1 = await fetch('/api/studio/simulate-ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(basePayload),
        });
        let d = await r1.json();
        if (!r1.ok || !d.ok) throw new Error(d.error || `HTTP ${r1.status}`);

        const traceLines = [`🗣️ Myles: "${userPrompt}"`];
        if (d.mode === 'tool_call' && d.toolCall) {
          traceLines.push(`🔌 Tool Call: ${d.toolCall.appId}.${d.toolCall.tool}(${JSON.stringify(d.toolCall.params || {})})`);
          const toolRes = await invokeHudToolLive(d.toolCall.appId, d.toolCall.tool, d.toolCall.params || {}, true);
          traceLines.push(`📦 App Returned: ${JSON.stringify(toolRes.ok ? toolRes.result : { error: toolRes.error })}`);
          const r2 = await fetch('/api/studio/simulate-ask', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...basePayload, toolExchange: { toolCall: d.toolCall, result: toolRes } }),
          });
          d = await r2.json();
          if (!r2.ok || !d.ok) throw new Error(d.error || `HTTP ${r2.status}`);
        }

        if (d.action) {
          traceLines.push(`⚡ Action Fired: ${JSON.stringify(d.action)}`);
          if (d.action.type === 'app_command') {
            await invokeHudToolLive(d.action.appId, d.action.command, d.action.params || {});
          } else {
            sendStudioHudCmd({ type: 'uiCommand', data: d.action });
          }
        }
        traceLines.push(`🤖 Bobby: "${d.spoken || ''}"`);
        lastSimTrace = traceLines.join('\n');
        appendLog(`[Mini-MCP Sim] ${traceLines.join(' | ')}`, 'done-ok');
      } catch (err) {
        lastSimTrace = `❌ ${err.message}`;
        appendLog(`[Mini-MCP Sim] ❌ ${err.message}`, 'done-err');
        openConsole();
      } finally {
        await requestHudSnapshot();
        renderStudioToolsPanel(getInspectedAppObj());
      }
    }
  });

  $('studioVoiceBar')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-fire-voice-cmd]');
    if (!btn) return;
    const app = getInspectedAppObj();
    const cmds = getAppToolsList(app).filter((t) => t.enabled);
    const cmdDef = cmds[Number(btn.dataset.fireVoiceCmd)];
    if (!app || !cmdDef) return;

    const sampleParams = buildSampleParams(cmdDef, btn);
    const targetPage = getAppTargetPage(app);
    setStudioHudPageActive(targetPage);
    const res = await invokeHudToolLive(app.id, cmdDef.name, sampleParams);
    appendLog(`[Studio Voice Test] ${cmdDef.name}(${JSON.stringify(sampleParams)}) -> ${JSON.stringify(res.ok ? res.result : res.error)}`, res.ok ? 'done-ok' : 'stderr');
  });

  function openStudioCodeInspector(appId, initialTab = null) {
    const app = studioApps.find((a) => a.id === appId) || BUILTIN_MCP_APPS.find((a) => a.id === appId);
    if (!app) return;
    inspectedAppId = app.id;
    editingToolIdx = null;
    if (initialTab) activeCodeTab = initialTab;
    else if (activeCodeTab === 'tools' && !app.builtIn) activeCodeTab = 'html';
    requestHudSnapshot().then(() => renderStudioCodeView());
  }

  $('openStudioToolsBtn')?.addEventListener('click', () => {
    const targetId = inspectedAppId || studioApps[0]?.id || 'builtin-quests';
    openStudioCodeInspector(targetId, 'tools');
  });

  function closeStudioCodeInspector() {
    inspectedAppId = null;
    editingToolIdx = null;
    $('studioCodeDrawer')?.classList.remove('open');
    $('studioGrid')?.classList.remove('code-open');
    sendStudioHudCmd({ type: 'clearInspectActive' });
    renderInstalledApps();
    setTimeout(scaleStudioIframe, 50);
    setTimeout(scaleStudioIframe, 240);
  }

  $('closeStudioCodeBtn')?.addEventListener('click', closeStudioCodeInspector);
  $('studioCodeTabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-code-tab]');
    if (!btn) return;
    activeCodeTab = btn.dataset.codeTab;
    renderStudioCodeView();
  });
  $('copyStudioCodeBtn')?.addEventListener('click', async () => {
    const app = getInspectedAppObj();
    if (!app) return;
    try {
      await navigator.clipboard.writeText(getInspectedAppCode(app, activeCodeTab));
      const btn = $('copyStudioCodeBtn');
      btn.textContent = '✓';
      setTimeout(() => { btn.textContent = '📋'; }, 1200);
    } catch (_) {}
  });

  // Listen for Card Click, Live App State, Tool Results & Page Changes from inside the BOBBY-DEX iframe
  window.addEventListener('message', (e) => {
    if (e.source !== $('studioHudFrame').contentWindow || e.origin !== location.origin) return;
    if (!e.data || typeof e.data !== 'object') return;
    if (e.data.type === 'bobbyInspectCard' && e.data.appId) {
      openStudioCodeInspector(e.data.appId, 'html');
    }
    if (e.data.type === 'bobbyPageChanged' && typeof e.data.page === 'number' && currentSlide === 15) {
      setStudioHudPageActive(e.data.page);
    }
    if (e.data.type === 'bobbyAppState' && e.data.appId) {
      studioAppStates[e.data.appId] = e.data.state || {};
      if (inspectedAppId === e.data.appId && activeCodeTab === 'tools') {
        renderStudioToolsPanel(getInspectedAppObj());
      }
    }
    if (e.data.type === 'bobbyToolResult' && e.data.requestId) {
      const pending = pendingToolResolvers.get(e.data.requestId);
      if (pending) {
        clearTimeout(pending.timer);
        pendingToolResolvers.delete(e.data.requestId);
        pending.resolve(e.data.error ? { ok: false, error: e.data.error } : { ok: true, result: e.data.result });
      }
    }
    if (e.data.type === 'bobbyStudioVoiceTrigger') {
      startStudioVoiceCapture();
    }
    if (e.data.type === 'bobbyStudioVoiceCancel') {
      cancelStudioVoicePipeline();
    }
    if (e.data.type === 'bobbyMediaActivityChanged') {
      const wasRinging = studioHudActivity.ringing;
      studioHudActivity = {
        active: Boolean(e.data.active),
        musicPlaying: Boolean(e.data.musicPlaying),
        ringing: Boolean(e.data.ringing),
        ringKind: String(e.data.ringKind || ''),
        morningActive: Boolean(e.data.morningActive),
        sleepActive: Boolean(e.data.sleepActive),
      };
      if (studioHudActivity.ringing && !wasRinging) {
        startRingQuickStopListener();
      } else if (!studioHudActivity.ringing && wasRinging) {
        stopRingQuickStopListener();
      }
    }
    if (e.data.type === 'bobbyStudioResetHistory') {
      studioVoiceHistory = [];
      localStorage.removeItem(SIM_HISTORY_STORAGE_KEY);
      studioVoiceEntryNum = 1;
      appendLog('[Studio Voice] Cleared Bobby conversation memory.', 'status');
    }
    if (e.data.type === 'bobbyStudioFactoryResetDone') {
      studioVoiceHistory = [];
      localStorage.removeItem(SIM_HISTORY_STORAGE_KEY);
      studioVoiceEntryNum = 1;
      studioBuiltInCards = e.data.cards || null;
      Object.keys(studioAppStates).forEach((k) => delete studioAppStates[k]);
      lastToolRunTrace = '';
      lastSimTrace = '';
      appendLog('🧹 BOBBY-DEX Simulator reset to factory defaults (memories, cards, timers & app data cleared).', 'done-ok');
      if (activeCodeTab === 'tools' && inspectedAppId) renderStudioToolsPanel(getInspectedAppObj());
    }
    if (e.data.type === 'bobbyStudioMuteChanged') {
      if (e.data.muted && studioWakeEnabled) stopStudioWakeWord();
    }
    if (e.data.type === 'bobbyExitFullscreen' && studioFullscreenActive) {
      setStudioFullscreen(false);
    }
    if (e.data.type === 'bobbyProfileConfigChanged') {
      if (e.data.birthday && $('profileBirthday')) {
        $('profileBirthday').value = e.data.birthday;
        localStorage.setItem('bobby_profile_birthday', e.data.birthday);
      }
      if (e.data.ageFilter && $('profileAgeFilter')) {
        $('profileAgeFilter').value = e.data.ageFilter;
        localStorage.setItem('bobby_profile_ageFilter', e.data.ageFilter);
      }
      refreshProfilePreview();
    }
    if (e.data.type === 'bobbyStudioSpeakRequest' && e.data.requestId) {
      const reqId = e.data.requestId;
      speakStudioBobbyVoice(String(e.data.text || '')).finally(() => {
        sendStudioHudCmd({ type: 'bobbyStudioSpeakDone', requestId: reqId });
      });
    }
    if (e.data.type === 'bobbyStudioSpeakCancel') {
      studioSpeakGen++;
      if (studioVoiceCancelFn) studioVoiceCancelFn();
      if (studioSpeakAudio) {
        try { studioSpeakAudio.pause(); } catch (_) {}
        studioSpeakAudio = null;
      }
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    }
    if (e.data.type === 'bobbyMorningApiRequest' && e.data.requestId) {
      const reqId = e.data.requestId;
      const endpoint = String(e.data.endpoint || '');
      const payload = {
        ...(e.data.payload || {}),
        geminiKey: $('geminiKey')?.value.trim() || '',
        geminiModel: getGeminiModel(),
        mylesProfile: buildMylesProfilePrompt(),
      };
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
        .then((r) => r.json())
        .then((data) => sendStudioHudCmd({ type: 'bobbyMorningApiResponse', requestId: reqId, data }))
        .catch((err) => sendStudioHudCmd({ type: 'bobbyMorningApiResponse', requestId: reqId, data: { ok: false, error: err.message } }));
    }
    if (e.data.type === 'bobbySleepApiRequest' && e.data.requestId) {
      const reqId = e.data.requestId;
      const endpoint = String(e.data.endpoint || '');
      const payload = {
        ...(e.data.payload || {}),
        geminiKey: $('geminiKey')?.value.trim() || '',
        geminiModel: getGeminiModel(),
        elevenKey: $('elevenKey')?.value.trim() || '',
        fallbackVoiceId: $('elevenVoiceId')?.value.trim() || 'JBFqnCBsd6RMkjVDRZzb',
        mylesProfile: buildMylesProfilePrompt(),
      };
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
        .then((r) => r.json())
        .then((data) => sendStudioHudCmd({ type: 'bobbySleepApiResponse', requestId: reqId, data }))
        .catch((err) => sendStudioHudCmd({ type: 'bobbySleepApiResponse', requestId: reqId, data: { ok: false, error: err.message } }));
    }
  });

  // ===== TRUE-TO-LIFE STUDIO VOICE SIMULATOR (WAKE WORD + MIC + DEEPGRAM + GEMINI MINI-MCP + ELEVENLABS!) =====
  const SIM_HISTORY_STORAGE_KEY = 'bobby_sim_voice_history_v1';
  let studioVoiceBusy = false;
  let studioVoiceHistory = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SIM_HISTORY_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch (_) {
      return [];
    }
  })();
  let studioVoiceEntryNum = 1;
  let studioVoiceCancelFn = null;
  let studioSpeakAudio = null;
  let studioSpeakEqRaf = null;
  let studioSpeakGen = 0;
  let studioWakeEnabled = false;
  let studioWakeRec = null;
  let studioWakeRestartTimer = null;
  let studioHudActivity = {
    active: false,
    musicPlaying: false,
    ringing: false,
    ringKind: '',
    morningActive: false,
    sleepActive: false,
  };
  let ringQuickStopRec = null;
  let lastInstantCmdAt = 0;

  const MEDIA_TOUCHING_ACTIONS = new Set([
    'play_music',
    'pause_music',
    'resume_music',
    'stop_music',
    'stop_everything',
    'next_track',
    'start_morning_routine',
    'stop_morning_routine',
    'skip_morning_step',
    'play_sleep_story',
    'stop_sleep_story',
    'dismiss_ring',
    'snooze_alarm',
  ]);

  // Matches commands spoken AFTER "Hey Bobby" (inline or after the wake chime)
  function matchInstantVoiceCommand(text) {
    const clean = String(text || '')
      .toLowerCase()
      .replace(/[.,!?;:'"()]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return null;

    const body = clean.replace(/^(?:(?:hey|ok|okay)\s+)?(?:bobby|bobbie|bobbi|boby|bob)\s+/i, '').trim();
    const stopRe = /^(?:please\s+)?(?:stop|stop\s+(?:it|now|everything|all|playing|the\s+music|music|the\s+song|song|the\s+audio|audio|the\s+story|story|the\s+alarm|alarm|the\s+timer|timer|talking|speaking)|be\s+quiet|quiet|silence|shut\s+up|cancel|cancel\s+everything|turn\s+off(?:\s+the)?\s+(?:music|audio|song|radio|alarm|timer|everything))$/i;
    const pauseRe = /^(?:please\s+)?pause(?:\s+(?:the\s+)?(?:music|song|audio|story|it))?$/i;
    const resumeRe = /^(?:please\s+)?(?:resume|unpause|continue|keep\s+playing)(?:\s+(?:the\s+)?(?:music|song|audio|story|it))?$/i;
    const nextRe = /^(?:please\s+)?(?:(?:skip|next)(?:\s+(?:a|this|the|to\s+(?:the\s+)?)?)?(?:\s*(?:song|track|step|up))?|skip|next)$/i;
    const snoozeRe = /^(?:please\s+)?snooze(?:\s+(?:the\s+)?alarm)?$/i;

    if (stopRe.test(body)) return { type: 'stop_everything' };
    if (pauseRe.test(body)) return { type: 'pause_music' };
    if (resumeRe.test(body)) return { type: 'resume_music' };
    if (nextRe.test(body)) return { type: 'next_track' };
    if (snoozeRe.test(body)) return { type: 'snooze_alarm' };
    return null;
  }

  // Google Assistant-style universal bare "STOP" (and "SNOOZE") ONLY while an alarm or timer is ringing!
  // Never triggers during music or other media playback.
  function matchRingingQuickStop(text, ringKind = '') {
    if (ringKind !== 'alarm' && ringKind !== 'timer') return null;
    const clean = String(text || '')
      .toLowerCase()
      .replace(/[.,!?;:'"()]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return null;

    const body = clean.replace(/^(?:(?:hey|ok|okay)\s+)?(?:bobby|bobbie|bobbi|boby|bob)\s+/i, '').trim();
    const ringStopRe = /^(?:please\s+)?(?:stop|stop\s+(?:it|now|ringing|the\s+alarm|alarm|the\s+timer|timer|that)|dismiss(?:\s+(?:the\s+)?(?:alarm|timer))?|cancel(?:\s+(?:the\s+)?(?:alarm|timer))?|turn\s+off(?:\s+the)?\s+(?:alarm|timer)|i\s*m\s+up|im\s+up|okay\s+stop|ok\s+stop)$/i;
    const ringSnoozeRe = /^(?:please\s+)?snooze(?:\s+(?:the\s+)?alarm)?$/i;

    if (ringStopRe.test(body)) return { type: 'dismiss_ring' };
    if (ringKind === 'alarm' && ringSnoozeRe.test(body)) return { type: 'snooze_alarm' };
    return null;
  }

  function stopRingQuickStopListener() {
    if (ringQuickStopRec) {
      try { ringQuickStopRec.onend = null; ringQuickStopRec.stop(); } catch (_) {}
      ringQuickStopRec = null;
    }
  }

  function startRingQuickStopListener() {
    // If hands-free wake listener is already running, it handles ringing quick-stop directly!
    if (studioWakeEnabled || studioVoiceBusy || !studioHudActivity.ringing || currentSlide !== 15) return;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    stopRingQuickStopListener();

    const rec = new SR();
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    ringQuickStopRec = rec;

    rec.onresult = (ev) => {
      if (!studioHudActivity.ringing) {
        stopRingQuickStopListener();
        return;
      }
      let latest = '';
      let lastSeg = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const seg = ev.results[i][0].transcript || '';
        latest += seg + ' ';
        lastSeg = seg;
      }
      const hit =
        matchRingingQuickStop(lastSeg.trim(), studioHudActivity.ringKind) ||
        matchRingingQuickStop(latest.trim(), studioHudActivity.ringKind);
      if (hit) {
        stopRingQuickStopListener();
        executeInstantVoiceCommand(hit, lastSeg.trim() || latest.trim());
      }
    };
    rec.onerror = () => {
      stopRingQuickStopListener();
    };
    rec.onend = () => {
      ringQuickStopRec = null;
      if (studioHudActivity.ringing && !studioWakeEnabled && !studioVoiceBusy && currentSlide === 15) {
        setTimeout(() => startRingQuickStopListener(), 250);
      }
    };
    try { rec.start(); } catch (_) { ringQuickStopRec = null; }
  }

  function executeInstantVoiceCommand(cmd, heardText = '') {
    if (!cmd || !cmd.type) return false;
    const now = Date.now();
    if (now - lastInstantCmdAt < 650) return true;
    lastInstantCmdAt = now;

    if (cmd.type === 'dismiss_ring') {
      const kindLabel = studioHudActivity.ringKind || 'alarm/timer';
      studioHudActivity.ringing = false;
      studioHudActivity.ringKind = '';
      stopRingQuickStopListener();
      sendStudioHudCmd({ type: 'uiCommand', data: { type: 'dismiss_ring' } });
      playStudioWakeChime(false);
      appendLog(`🛑 [Quick-Stop] Heard "${heardText || 'stop'}" — silenced ringing ${kindLabel}!`, 'done-ok');
    } else if (cmd.type === 'stop_everything') {
      studioSpeakGen++;
      if (studioVoiceCancelFn) studioVoiceCancelFn();
      if (studioSpeakAudio) {
        try { studioSpeakAudio.pause(); } catch (_) {}
        studioSpeakAudio = null;
      }
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      studioVoiceBusy = false;
      studioHudActivity = { active: false, musicPlaying: false, ringing: false, ringKind: '', morningActive: false, sleepActive: false };
      stopRingQuickStopListener();
      sendStudioHudCmd({ type: 'uiCommand', data: { type: 'stop_everything' } });
      sendStudioHudCmd({ type: 'studioState', state: 'IDLE', subtitle: '' });
      playStudioWakeChime(false);
      appendLog(`🛑 [Studio Voice] Heard "${heardText || 'stop'}" — stopped everything immediately!`, 'done-ok');
      updateStudioWakeBtnUi();
    } else if (cmd.type === 'pause_music') {
      sendStudioHudCmd({ type: 'uiCommand', data: { type: 'pause_music' } });
      sendStudioHudCmd({ type: 'studioState', state: 'IDLE', subtitle: '' });
      playStudioWakeChime(false);
      appendLog(`⏸️ [Studio Voice] Instant pause ("${heardText}")`, 'done-ok');
    } else if (cmd.type === 'resume_music') {
      sendStudioHudCmd({ type: 'uiCommand', data: { type: 'resume_music' } });
      sendStudioHudCmd({ type: 'studioState', state: 'IDLE', subtitle: '' });
      playStudioWakeChime(true);
      appendLog(`▶️ [Studio Voice] Instant resume ("${heardText}")`, 'done-ok');
    } else if (cmd.type === 'next_track') {
      const uiType = studioHudActivity.morningActive ? 'skip_morning_step' : 'next_track';
      sendStudioHudCmd({ type: 'uiCommand', data: { type: uiType } });
      sendStudioHudCmd({ type: 'studioState', state: 'IDLE', subtitle: '' });
      playStudioWakeChime(true);
      appendLog(`⏭️ [Studio Voice] Instant skip ("${heardText}")`, 'done-ok');
    } else if (cmd.type === 'snooze_alarm') {
      studioHudActivity.ringing = false;
      studioHudActivity.ringKind = '';
      stopRingQuickStopListener();
      sendStudioHudCmd({ type: 'uiCommand', data: { type: 'snooze_alarm' } });
      sendStudioHudCmd({ type: 'studioState', state: 'IDLE', subtitle: '' });
      playStudioWakeChime(false);
      appendLog(`😴 [Quick-Stop] Heard "${heardText || 'snooze'}" — snoozed alarm!`, 'done-ok');
    }

    // Flush wake-word recognition buffer so the same utterance never re-triggers
    if (studioWakeEnabled && !studioVoiceBusy && currentSlide === 15) {
      pauseStudioWakeWordTemporarily();
      scheduleStudioWakeRestart(300);
    }
    return true;
  }

  // Live AI Pipeline Latency X-Ray Telemetry Strip (Slide 15)
  let xrayState = null;
  function renderStudioXray(state) {
    const bar = $('studioXrayBar');
    if (!bar) return;
    if (!state) {
      bar.style.display = 'none';
      bar.innerHTML = '';
      return;
    }
    const fmt = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`);
    const parts = [];
    const addPill = (icon, label, st, ms) => {
      const cls = st === 'active' ? 'active' : st === 'done' ? 'done' : '';
      const timeTxt = typeof ms === 'number' ? ` <strong>${fmt(ms)}</strong>` : st === 'active' ? ' …' : '';
      parts.push(`<span class="xray-step ${cls}">${icon} ${label}${timeTxt}</span>`);
    };

    if (state.stt) addPill('🗣️', state.stt.label || 'Deepgram', state.stt.status, state.stt.ms);
    if (state.gemini) addPill('🧠', 'Gemini', state.gemini.status, state.gemini.ms);
    if (state.tool) addPill('🔌', state.tool.name || 'Tool', state.tool.status, state.tool.ms);
    if (state.tts) addPill('🔊', state.tts.label || 'ElevenLabs', state.tts.status, state.tts.ms);

    const totalHtml =
      typeof state.totalMs === 'number'
        ? `<span class="xray-total">⚡ ${fmt(state.totalMs)}</span>`
        : '';

    bar.innerHTML = parts.join('<span class="xray-arrow">→</span>') + totalHtml;
    bar.style.display = 'flex';
  }

  function playStudioWakeChime(ascending = true) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const notes = ascending ? [523.25, 783.99] : [783.99, 523.25];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const start = ctx.currentTime + i * 0.11;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.18, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.18);
      });
    } catch (_) {}
  }

  function encodeFloat32ToWav16kBase64(chunks, srcRate) {
    let totalLen = 0;
    chunks.forEach((c) => { totalLen += c.length; });
    const merged = new Float32Array(totalLen);
    let offset = 0;
    chunks.forEach((c) => { merged.set(c, offset); offset += c.length; });

    // Downsample linearly to 16,000 Hz mono Int16 (matches the Studio WAV upload format)
    const dstRate = 16000;
    const ratio = srcRate / dstRate;
    const dstLen = Math.max(1, Math.floor(merged.length / ratio));
    const pcm = new Int16Array(dstLen);
    for (let i = 0; i < dstLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = merged[idx] || 0;
      const s1 = merged[Math.min(merged.length - 1, idx + 1)] || s0;
      const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
      pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }

    const wavBuf = new ArrayBuffer(44 + pcm.length * 2);
    const view = new DataView(wavBuf);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + pcm.length * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, dstRate, true);
    view.setUint32(28, dstRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, pcm[i], true);

    const bytes = new Uint8Array(wavBuf);
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return btoa(bin);
  }

  function recordLaptopMicWav() {
    return new Promise(async (resolve, reject) => {
      let stream = null;
      let ctx = null;
      let proc = null;
      let source = null;
      let finished = false;
      const chunks = [];
      let speechStarted = false;
      let silentMs = 0;
      const startedAt = Date.now();
      let maxTimer = null;

      function cleanup() {
        clearTimeout(maxTimer);
        studioVoiceCancelFn = null;
        try { proc?.disconnect(); } catch (_) {}
        try { source?.disconnect(); } catch (_) {}
        try { stream?.getTracks().forEach((t) => t.stop()); } catch (_) {}
        try { ctx?.close(); } catch (_) {}
        sendStudioHudCmd({ type: 'studioAudioLevel', level: 0 });
      }

      function finish(cancelled = false) {
        if (finished) return;
        finished = true;
        const rate = ctx?.sampleRate || 48000;
        cleanup();
        if (cancelled) return resolve({ cancelled: true });
        if (!chunks.length) return resolve({ wavBase64: '' });
        resolve({ wavBase64: encodeFloat32ToWav16kBase64(chunks, rate) });
      }

      studioVoiceCancelFn = () => finish(true);

      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        ctx = new AudioCtx();
        source = ctx.createMediaStreamSource(stream);
        proc = ctx.createScriptProcessor(4096, 1, 1);

        proc.onaudioprocess = (ev) => {
          if (finished) return;
          const input = ev.inputBuffer.getChannelData(0);
          chunks.push(new Float32Array(input));

          let sumSq = 0;
          for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
          const rms = Math.sqrt(sumSq / input.length);
          const normLevel = Math.min(1, rms * 9.5);
          sendStudioHudCmd({ type: 'studioAudioLevel', level: normLevel });

          const chunkMs = (input.length / ctx.sampleRate) * 1000;
          const elapsed = Date.now() - startedAt;
          if (rms > 0.012) {
            speechStarted = true;
            silentMs = 0;
          } else if (speechStarted) {
            silentMs += chunkMs;
            if (silentMs >= 1300) finish(false);
          } else if (elapsed > 5000) {
            finish(false);
          }
        };

        source.connect(proc);
        proc.connect(ctx.destination);
        maxTimer = setTimeout(() => finish(false), 9500);
      } catch (err) {
        cleanup();
        reject(err);
      }
    });
  }

  function transcribeBrowserFallback() {
    return new Promise((resolve) => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) return resolve('');
      const rec = new SR();
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      let done = false;
      const finish = (txt) => {
        if (done) return;
        done = true;
        studioVoiceCancelFn = null;
        try { rec.stop(); } catch (_) {}
        resolve(txt);
      };
      studioVoiceCancelFn = () => finish('');
      rec.onresult = (ev) => finish(ev.results?.[0]?.[0]?.transcript || '');
      rec.onerror = () => finish('');
      rec.onend = () => finish('');
      try { rec.start(); } catch (_) { finish(''); }
    });
  }

  async function speakStudioBobbyVoice(spokenText, onAudioReady = null) {
    const myGen = ++studioSpeakGen;
    const elevenKey = $('elevenKey')?.value.trim() || '';
    const voiceId = $('elevenVoiceId')?.value.trim() || 'JBFqnCBsd6RMkjVDRZzb';

    if (studioSpeakAudio) {
      try { studioSpeakAudio.pause(); } catch (_) {}
      studioSpeakAudio = null;
    }
    if (studioSpeakEqRaf) cancelAnimationFrame(studioSpeakEqRaf);

    if (elevenKey) {
      try {
        const tStart = performance.now();
        const res = await fetch('/api/elevenlabs/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ elevenKey, elevenVoiceId: voiceId, text: spokenText }),
        });
        if (myGen !== studioSpeakGen) return;
        if (!res.ok) throw new Error(`ElevenLabs HTTP ${res.status}`);
        const blob = await res.blob();
        if (myGen !== studioSpeakGen) return;
        if (onAudioReady) onAudioReady(performance.now() - tStart, 'ElevenLabs');
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        studioSpeakAudio = audio;

        await new Promise((resolve) => {
          let animTick = 0;
          const pulse = () => {
            if (!studioSpeakAudio || audio.paused || audio.ended) return;
            animTick += 0.22;
            sendStudioHudCmd({ type: 'studioAudioLevel', level: 0.45 + Math.abs(Math.sin(animTick)) * 0.45 });
            studioSpeakEqRaf = requestAnimationFrame(pulse);
          };
          studioVoiceCancelFn = () => {
            try { audio.pause(); } catch (_) {}
            URL.revokeObjectURL(url);
            resolve();
          };
          audio.onplay = () => { studioSpeakEqRaf = requestAnimationFrame(pulse); };
          audio.onended = () => { URL.revokeObjectURL(url); resolve(); };
          audio.onerror = () => { URL.revokeObjectURL(url); resolve(); };
          audio.play().catch(() => resolve());
        });
        studioSpeakAudio = null;
        sendStudioHudCmd({ type: 'studioAudioLevel', level: 0 });
        return;
      } catch (err) {
        appendLog(`[Studio Voice] ElevenLabs fallback: ${err.message}`, 'stderr');
      }
    }

    // Fallback to browser SpeechSynthesis if no ElevenLabs key is set
    if ('speechSynthesis' in window) {
      if (onAudioReady) onAudioReady(0, 'Browser TTS');
      await new Promise((resolve) => {
        const u = new SpeechSynthesisUtterance(spokenText);
        u.onend = resolve;
        u.onerror = resolve;
        studioVoiceCancelFn = () => { window.speechSynthesis.cancel(); resolve(); };
        window.speechSynthesis.speak(u);
      });
    }
  }

  async function runStudioBobbyPipeline(userPrompt, { speak = true, xray = null } = {}) {
    const cleanPrompt = String(userPrompt || '').trim();
    if (!cleanPrompt) return;

    const turnStart = performance.now();
    xrayState = xray || {};
    xrayState.gemini = { status: 'active' };
    renderStudioXray(xrayState);

    sendStudioHudCmd({ type: 'studioState', state: 'THINKING', subtitle: `"${cleanPrompt}" — scanning neural database...` });
    const traceLines = [`🗣️ Myles: "${cleanPrompt}"`];
    lastSimTrace = `${traceLines[0]}\n⏳ Thinking...`;
    if (activeCodeTab === 'tools' && inspectedAppId) renderStudioToolsPanel(getInspectedAppObj());

    try {
      const snap = await requestHudSnapshot();
      const basePayload = {
        prompt: cleanPrompt,
        geminiKey: $('geminiKey').value.trim(),
        geminiModel: getGeminiModel(),
        persona: $('persona').value.trim(),
        mylesProfile: buildMylesProfilePrompt(),
        userBirthday: getUserBirthday(),
        ageFilter: getAgeFilterMode(),
        mediaState: snap.mediaState,
        builtInCards: snap.cards,
        appStates: snap.appStates,
        history: studioVoiceHistory,
      };

      const g1Start = performance.now();
      const r1 = await fetch('/api/studio/simulate-ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(basePayload),
      });
      let d = await r1.json();
      let geminiMs = performance.now() - g1Start;
      if (!r1.ok || !d.ok) throw new Error(d.error || `HTTP ${r1.status}`);

      if (d.mode === 'tool_call' && d.toolCall) {
        xrayState.gemini = { status: 'done', ms: geminiMs };
        xrayState.tool = { name: d.toolCall.tool, status: 'active' };
        renderStudioXray(xrayState);

        traceLines.push(`🔌 Tool Call: ${d.toolCall.appId}.${d.toolCall.tool}(${JSON.stringify(d.toolCall.params || {})})`);
        sendStudioHudCmd({ type: 'studioState', state: 'THINKING', subtitle: `Asking ${d.toolCall.appId} → ${d.toolCall.tool}()...` });
        const tToolStart = performance.now();
        const toolRes = await invokeHudToolLive(d.toolCall.appId, d.toolCall.tool, d.toolCall.params || {}, true);
        xrayState.tool = { name: d.toolCall.tool, status: 'done', ms: performance.now() - tToolStart };
        xrayState.gemini = { status: 'active' };
        renderStudioXray(xrayState);

        traceLines.push(`📦 App Returned: ${JSON.stringify(toolRes.ok ? toolRes.result : { error: toolRes.error })}`);
        const g2Start = performance.now();
        const r2 = await fetch('/api/studio/simulate-ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...basePayload, toolExchange: { toolCall: d.toolCall, result: toolRes } }),
        });
        d = await r2.json();
        geminiMs += performance.now() - g2Start;
        if (!r2.ok || !d.ok) throw new Error(d.error || `HTTP ${r2.status}`);
      }

      xrayState.gemini = { status: 'done', ms: geminiMs };
      if (d.action) {
        traceLines.push(`⚡ Action Fired: ${JSON.stringify(d.action)}`);
        const tActStart = performance.now();
        if (d.action.type === 'app_command') {
          await invokeHudToolLive(d.action.appId, d.action.command, d.action.params || {});
          xrayState.tool = { name: d.action.command, status: 'done', ms: performance.now() - tActStart };
        } else {
          sendStudioHudCmd({ type: 'uiCommand', data: d.action });
          if (!xrayState.tool) xrayState.tool = { name: d.action.type, status: 'done', ms: performance.now() - tActStart };
        }
      }
      renderStudioXray(xrayState);

      const spoken = d.spoken || 'Done!';
      studioVoiceHistory.push({ role: 'user', text: cleanPrompt }, { role: 'model', text: spoken });
      if (studioVoiceHistory.length > 12) studioVoiceHistory = studioVoiceHistory.slice(-12);
      try {
        localStorage.setItem(SIM_HISTORY_STORAGE_KEY, JSON.stringify(studioVoiceHistory));
      } catch (_) {}

      const entry = {
        entry_num: studioVoiceEntryNum++,
        prompt: cleanPrompt,
        spoken,
        summary_title: d.summaryTitle || 'Bobby Response',
        category: d.category || 'CHAT',
        bullets: d.bullets || [],
        action: d.action || null,
        timestamp: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
      };

      traceLines.push(`🤖 Bobby: "${spoken}"`);
      lastSimTrace = traceLines.join('\n');
      appendLog(`[Studio Voice] ${traceLines.join(' | ')}`, 'done-ok');
      if (activeCodeTab === 'tools' && inspectedAppId) {
        await requestHudSnapshot();
        renderStudioToolsPanel(getInspectedAppObj());
      }

      sendStudioHudCmd({ type: 'studioResponse', entry });
      sendStudioHudCmd({ type: 'studioState', state: 'SPEAKING', subtitle: spoken });

      if (speak) {
        xrayState.tts = { label: $('elevenKey')?.value.trim() ? 'ElevenLabs' : 'Speech', status: 'active' };
        renderStudioXray(xrayState);
        await speakStudioBobbyVoice(spoken, (ttsMs, label) => {
          xrayState.tts = { label, status: 'done', ms: ttsMs };
          xrayState.totalMs = (xrayState.stt?.ms || 0) + (performance.now() - turnStart);
          renderStudioXray(xrayState);
        });
      } else {
        xrayState.totalMs = (xrayState.stt?.ms || 0) + (performance.now() - turnStart);
        renderStudioXray(xrayState);
      }
      sendStudioHudCmd({ type: 'studioState', state: 'IDLE', subtitle: '' });
      return d.action || null;
    } catch (err) {
      lastSimTrace = `❌ ${err.message}`;
      appendLog(`[Studio Voice] ❌ ${err.message}`, 'done-err');
      openConsole();
      sendStudioHudCmd({ type: 'studioState', state: 'IDLE', subtitle: '' });
      if (activeCodeTab === 'tools' && inspectedAppId) renderStudioToolsPanel(getInspectedAppObj());
      return null;
    }
  }

  function cancelStudioVoicePipeline() {
    studioSpeakGen++;
    if (studioVoiceCancelFn) studioVoiceCancelFn();
    if (studioSpeakAudio) {
      try { studioSpeakAudio.pause(); } catch (_) {}
      studioSpeakAudio = null;
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    studioVoiceBusy = false;
    sendStudioHudCmd({ type: 'studioState', state: 'IDLE', subtitle: '' });
    updateStudioWakeBtnUi();
    if (studioWakeEnabled) scheduleStudioWakeRestart(350);
  }

  async function startStudioVoiceCapture(prefilledCommand = '') {
    const cleanPrefill = String(prefilledCommand || '').trim();
    if (cleanPrefill) {
      const instantPre = matchInstantVoiceCommand(cleanPrefill);
      if (instantPre) {
        executeInstantVoiceCommand(instantPre, cleanPrefill);
        return;
      }
    }
    if (studioVoiceBusy) return;
    studioVoiceBusy = true;
    stopRingQuickStopListener();
    pauseStudioWakeWordTemporarily();
    updateStudioWakeBtnUi();

    let shouldResumePausedMedia = false;

    try {
      stopNarration();
      // Pause any playing music/radio/story cleanly BEFORE opening the mic so it never bleeds into Deepgram!
      sendStudioHudCmd({ type: 'uiCommand', data: { type: 'voice_capture_pause_media' } });
      shouldResumePausedMedia = true;
      playStudioWakeChime(true);

      let transcript = cleanPrefill;
      const xray = {};
      if (!transcript) {
        // Wait briefly for the wake chime & speaker buffer to go completely silent before recording the mic
        await new Promise((r) => setTimeout(r, 260));
        sendStudioHudCmd({ type:'studioState', state:'LISTENING', subtitle:'Listening via laptop mic…' });
        xray.stt = { label:'Deepgram', status:'active' };
        renderStudioXray(xray);
        {
          const rec = await recordLaptopMicWav();
          if (rec.cancelled) return;
          if (!rec.wavBase64) throw new Error('No microphone audio captured.');
          sendStudioHudCmd({ type: 'studioState', state: 'THINKING', subtitle: 'Decoding your voice with Deepgram...' });
          const sttStart = performance.now();
          const sttRes = await fetch('/api/studio/voice-stt', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ wavBase64: rec.wavBase64 }),
          });
          const sttData = await sttRes.json();
          if (!sttRes.ok || !sttData.ok) throw new Error(sttData.error || `STT HTTP ${sttRes.status}`);
          transcript = (sttData.text || '').trim();
          xray.stt = { label: 'Deepgram', status: 'done', ms: performance.now() - sttStart };
          renderStudioXray(xray);
        }
      } else {
        xray.stt = { label: 'Wake Inline', status: 'done', ms: 0 };
        renderStudioXray(xray);
      }

      if (!transcript) {
        appendLog('[Studio Voice] Heard silence—returning to standby.', 'status');
        sendStudioHudCmd({ type: 'studioState', state: 'IDLE', subtitle: '' });
        return;
      }

      // Fast-path instant media/stop commands (0ms — no Gemini delay, never resumes stopped music!)
      const instantPost = matchInstantVoiceCommand(transcript);
      if (instantPost) {
        shouldResumePausedMedia = false;
        executeInstantVoiceCommand(instantPost, transcript);
        return;
      }

      const actionTaken = await runStudioBobbyPipeline(transcript, { speak: true, xray });
      if (actionTaken && MEDIA_TOUCHING_ACTIONS.has(String(actionTaken.type || '').toLowerCase())) {
        shouldResumePausedMedia = false;
      }
    } catch (err) {
      appendLog(`[Studio Voice] ❌ ${err.message}`, 'done-err');
      openConsole();
      sendStudioHudCmd({ type: 'studioState', state: 'IDLE', subtitle: '' });
    } finally {
      if (shouldResumePausedMedia) {
        sendStudioHudCmd({ type: 'uiCommand', data: { type: 'voice_capture_resume_media' } });
      }
      studioVoiceBusy = false;
      studioVoiceCancelFn = null;
      updateStudioWakeBtnUi();
      if (studioWakeEnabled && currentSlide === 15) scheduleStudioWakeRestart(350);
    }
  }

  function updateStudioWakeBtnUi() {
    const btn = $('studioWakeBtn');
    if (!btn) return;
    btn.classList.toggle('active', studioWakeEnabled && !studioVoiceBusy);
    btn.classList.toggle('listening', studioVoiceBusy);
    if (studioVoiceBusy) {
      btn.textContent = '🎙️ Listening...';
    } else if (studioWakeEnabled) {
      btn.textContent = '👂 Hey Bobby: ON';
    } else {
      btn.textContent = '👂 Hey Bobby: OFF';
    }
  }

  function pauseStudioWakeWordTemporarily() {
    clearTimeout(studioWakeRestartTimer);
    if (studioWakeRec) {
      try { studioWakeRec.onend = null; studioWakeRec.stop(); } catch (_) {}
      studioWakeRec = null;
    }
  }

  function scheduleStudioWakeRestart(delay = 300) {
    clearTimeout(studioWakeRestartTimer);
    studioWakeRestartTimer = setTimeout(() => {
      if (studioWakeEnabled && !studioVoiceBusy && currentSlide === 15) {
        launchStudioWakeRecognition();
      }
    }, delay);
  }

  function extractWakeCommand(transcript) {
    const clean = String(transcript || '').trim();
    // Match "Hey Bobby" (plus common speech-recognition variants & starter wake word "Hey Jarvis")
    const m = clean.match(/\b(?:hey|hi|okay|ok|yo|a)\s+(?:bobby|bobbie|bobbi|boby|bob|jarvis)\b[,.:!?]?\s*(.*)$/i);
    if (!m) return null;
    return { trailing: (m[1] || '').trim() };
  }

  function launchStudioWakeRecognition() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      appendLog('❌ Hands-free wake word requires Chrome or Safari SpeechRecognition support.', 'done-err');
      openConsole();
      studioWakeEnabled = false;
      updateStudioWakeBtnUi();
      return;
    }
    pauseStudioWakeWordTemporarily();
    stopRingQuickStopListener();
    const rec = new SR();
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    studioWakeRec = rec;

    let wakeDebounce = null;
    let pendingTrailing = '';

    rec.onresult = (ev) => {
      if (!studioWakeEnabled || studioVoiceBusy) return;
      let latest = '';
      let lastSeg = '';
      let isFinal = false;
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const seg = ev.results[i][0].transcript || '';
        latest += seg + ' ';
        lastSeg = seg;
        if (ev.results[i].isFinal) isFinal = true;
      }
      const trimmedLatest = latest.trim();
      const trimmedSeg = lastSeg.trim();

      // 1) Check "Hey Bobby..." wake word (including instant inline "Hey Bobby, stop the music!")
      const hit = extractWakeCommand(trimmedLatest);
      if (hit) {
        pendingTrailing = hit.trailing;
        clearTimeout(wakeDebounce);

        // Instant zero-latency stop/pause/resume/skip/snooze right after "Hey Bobby"!
        if (pendingTrailing) {
          const instantInline = matchInstantVoiceCommand(pendingTrailing);
          if (instantInline) {
            executeInstantVoiceCommand(instantInline, trimmedLatest);
            return;
          }
        }

        if (isFinal && pendingTrailing) {
          appendLog(`[Studio Wake] Detected "Hey Bobby" + "${pendingTrailing}"!`, 'done-ok');
          startStudioVoiceCapture(pendingTrailing);
        } else {
          // Wait briefly so inline commands like "Hey Bobby, stop the music" aren't split before arriving!
          const waitMs = isFinal ? 320 : 650;
          wakeDebounce = setTimeout(() => {
            if (!studioWakeEnabled || studioVoiceBusy) return;
            appendLog(`[Studio Wake] Detected "Hey Bobby"${pendingTrailing ? ` + "${pendingTrailing}"` : ''}!`, 'done-ok');
            startStudioVoiceCapture(pendingTrailing);
          }, waitMs);
        }
        return;
      }

      // 2) Universal bare "STOP" (and "SNOOZE") ONLY while an alarm or timer is actively ringing!
      //    Never triggers for music or other media (those require "Hey Bobby").
      if (studioHudActivity.ringing) {
        const ringHit =
          matchRingingQuickStop(trimmedSeg, studioHudActivity.ringKind) ||
          matchRingingQuickStop(trimmedLatest, studioHudActivity.ringKind);
        if (ringHit) {
          clearTimeout(wakeDebounce);
          executeInstantVoiceCommand(ringHit, trimmedSeg || trimmedLatest);
        }
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        appendLog('❌ Microphone permission denied—allow mic access in your browser to use hands-free "Hey Bobby".', 'done-err');
        openConsole();
        stopStudioWakeWord();
      }
    };

    rec.onend = () => {
      studioWakeRec = null;
      if (studioWakeEnabled && !studioVoiceBusy && currentSlide === 15) {
        scheduleStudioWakeRestart(250);
      }
    };

    try {
      rec.start();
    } catch (_) {
      scheduleStudioWakeRestart(600);
    }
  }

  function stopStudioWakeWord() {
    studioWakeEnabled = false;
    pauseStudioWakeWordTemporarily();
    updateStudioWakeBtnUi();
    if (studioHudActivity.ringing) startRingQuickStopListener();
  }

  $('studioWakeBtn')?.addEventListener('click', () => {
    if (studioVoiceBusy) {
      cancelStudioVoicePipeline();
      return;
    }
    if (studioWakeEnabled) {
      stopStudioWakeWord();
      appendLog('[Studio Wake] Hands-free "Hey Bobby" listening paused.', 'status');
    } else {
      studioWakeEnabled = true;
      updateStudioWakeBtnUi();
      appendLog('[Studio Wake] Listening hands-free for "Hey Bobby"! Try saying "Hey Bobby, turn on the fart clock" or "Hey Bobby, how much homework do I have?"', 'done-ok');
      launchStudioWakeRecognition();
    }
  });

  function sendStudioHudCmd(msg) {
    const frame = $('studioHudFrame');
    if (frame && frame.contentWindow) {
      frame.contentWindow.postMessage(msg, '*');
    }
  }

  document.querySelectorAll('[data-hud-page]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const page = Number(btn.dataset.hudPage);
      setStudioHudPageActive(page);
      sendStudioHudCmd({ type: 'gotoPage', page });
    });
  });

  $('reloadStudioHudBtn')?.addEventListener('click', () => {
    sendStudioHudCmd({ type: 'reloadCustomApps' });
    refreshStudioGitStatus();
  });

  async function refreshStudioGitStatus() {
    const btn = $('pushGitStudioBtn');
    if (!btn) return;
    try {
      const res = await fetch('/api/studio/git-status', { cache: 'no-store' });
      const data = await res.json();
      if (data.ok && data.canPush) {
        btn.style.display = 'inline-flex';
        btn.disabled = false;
        btn.textContent = data.hasAppChanges ? '⬆️ Push to Git' : `⬆️ Push to Git (${data.aheadCount})`;
        btn.title = data.hasAppChanges
          ? `Commit & push custom app changes to ${data.branch}`
          : `Push ${data.aheadCount} local commit(s) to ${data.branch}`;
      } else {
        btn.style.display = 'none';
      }
    } catch (_) {
      btn.style.display = 'none';
    }
  }

  $('pushGitStudioBtn')?.addEventListener('click', async () => {
    const btn = $('pushGitStudioBtn');
    if (!btn) return;
    btn.disabled = true;
    btn.textContent = '⬆️ Pushing...';
    try {
      const res = await fetch('/api/studio/git-push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      appendLog(`✅ Git: ${data.commitMsg ? `Committed "${data.commitMsg}" & ` : ''}Pushed to GitHub!`, 'done-ok');
      btn.textContent = '✅ Pushed!';
      setTimeout(() => {
        refreshStudioGitStatus();
      }, 1500);
    } catch (err) {
      appendLog(`❌ Git push failed: ${err.message}`, 'done-err');
      openConsole();
      btn.disabled = false;
      btn.textContent = '⬆️ Push to Git';
    }
  });

  const TARGET_PAGE_MAP = {
    'home-clock': 0,
    'home-glance': 0,
    quests: 1,
    alarms: 2,
    morning: 3,
    sleep: 4,
    custom: 5,
  };
  const TARGET_LABEL_MAP = {
    'home-clock': 'Home Clock',
    'home-glance': 'Home',
    quests: 'Quests',
    alarms: 'Alarms',
    morning: '☀️ Start My Day',
    sleep: '🌙 Sleep Stories',
    custom: '★ My Apps',
  };

  function getAppTargetPage(appOrId) {
    const app = typeof appOrId === 'string' ? studioApps.find((a) => a.id === appOrId) : appOrId;
    return TARGET_PAGE_MAP[app?.target || 'custom'] ?? 3;
  }

  function renderInstalledApps() {
    const bar = $('installedAppsBar');
    if (!bar) return;
    if (!studioApps.length) {
      bar.innerHTML = '<span style="font-size:0.76rem; color:var(--text-faint);">Installed Mods &amp; Cards: None yet — prompt Gemini on the right to build or upgrade one!</span>';
      return;
    }
    bar.innerHTML =
      '<span style="font-size:0.74rem; color:var(--text-dim); font-weight:700;">Installed (click for code):</span>' +
      studioApps
        .map((a) => {
          const loc = a.target && a.target !== 'custom' ? ` • ${TARGET_LABEL_MAP[a.target] || a.target}` : '';
          return `<span class="installed-chip${a.id === inspectedAppId ? ' active' : ''}" data-inspect-chip="${escapeHtml(a.id)}" title="Click to view syntax-highlighted code & highlight card">${escapeHtml(a.icon || '⚡')} ${escapeHtml(a.title)}<span class="chip-code-tag">${escapeHtml(loc)} &lt;/&gt;</span> <button data-remove-app="${escapeHtml(a.id)}" type="button" title="Remove">✕</button></span>`;
        })
        .join('');
  }

  $('installedAppsBar')?.addEventListener('click', async (e) => {
    const removeBtn = e.target.closest('[data-remove-app]');
    if (removeBtn) {
      e.stopPropagation();
      const appId = removeBtn.dataset.removeApp;
      if (!confirm('Remove this card from Studio? Your Pi stays unchanged.')) return;
      const res = await fetch(`/api/studio/apps/${encodeURIComponent(appId)}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.ok) {
        studioApps = data.apps || [];
        if (inspectedAppId === appId) closeStudioCodeInspector();
        renderInstalledApps();
        sendStudioHudCmd({ type: 'reloadCustomApps' });
        refreshStudioGitStatus();
      }
      return;
    }
    const chip = e.target.closest('[data-inspect-chip]');
    if (chip) {
      const appId = chip.dataset.inspectChip;
      const targetPage = getAppTargetPage(appId);
      openStudioCodeInspector(appId);
      setStudioHudPageActive(targetPage);
      sendStudioHudCmd({ type: 'gotoPage', page: targetPage });
      sendStudioHudCmd({ type: 'highlightCards', highlightIds: [appId] });
    }
  });

  function renderStreamingStudioText(containerEl, rawText) {
    const fenceIdx = rawText.indexOf('```');
    const prose = (fenceIdx >= 0 ? rawText.slice(0, fenceIdx) : rawText).trim();
    const isBuildingCode = fenceIdx >= 0;
    let html = '';
    if (prose) {
      html += `<div>${escapeHtml(prose)}</div>`;
    } else if (!isBuildingCode) {
      html += `<div style="color:var(--text-dim);">Thinking...</div>`;
    }
    if (isBuildingCode) {
      const codeBytes = rawText.length - fenceIdx;
      const stage =
        codeBytes < 350
          ? 'Designing layout & styles...'
          : codeBytes < 950
            ? 'Wiring interactive logic...'
            : 'Polishing & installing into BOBBY-DEX...';
      html += `<div class="chat-building-pill"><span class="build-spinner"></span><span>${stage}</span></div>`;
    }
    containerEl.innerHTML = html;
  }

  function formatStudioMessageHtml(rawText, appTitle, appId, appTarget) {
    const prose = rawText.replace(/```(?:bobby-card|json)[\s\S]*?```/gi, '').trim();
    let html = `<div class="chat-role">✨ Gemini Co-Pilot</div>`;
    if (prose) html += `<div>${escapeHtml(prose)}</div>`;
    if (appTitle && studioApps.some(a => a.id === appId)) {
      const appObj = appId ? studioApps.find((a) => a.id === appId) : null;
      const targetKey = appTarget || appObj?.target || 'custom';
      const locLabel = TARGET_LABEL_MAP[targetKey] || '★ My Apps';
      const clickableAttr = appId ? ` data-inspect-badge="${escapeHtml(appId)}" style="cursor:pointer;" title="Click to view syntax-highlighted code"` : '';
      html += `<div class="chat-app-badge"${clickableAttr}>Card in ${escapeHtml(locLabel)}: ${escapeHtml(appTitle)}${appId ? ' • &lt;/&gt; View Code' : ''}</div>`;
    }
    return html;
  }

  function renderStudioSessionsDropdown() {
    const sel = $('studioSessionSelect');
    if (!sel) return;
    sel.innerHTML = '';
    if (!studioSessions.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No saved sessions yet';
      sel.appendChild(opt);
      return;
    }
    studioSessions.forEach((s) => {
      const opt = document.createElement('option');
      opt.value = s.id;
      const dateStr = new Date(s.updatedAt || Date.now()).toLocaleDateString([], { month: 'short', day: 'numeric' });
      opt.textContent = `${s.title || 'Untitled'} (${dateStr})`;
      sel.appendChild(opt);
    });
    if (activeSessionId && studioSessions.some((s) => s.id === activeSessionId)) {
      sel.value = activeSessionId;
    } else {
      activeSessionId = studioSessions[0].id;
      sel.value = activeSessionId;
    }
    localStorage.setItem('bobby_studio_session', activeSessionId);
  }

  function renderStudioChat() {
    const stream = $('studioChatStream');
    if (!stream) return;
    const session = studioSessions.find((s) => s.id === activeSessionId);
    if (!session || !session.messages.length) {
      stream.innerHTML = `
        <div class="chat-empty">
          <div class="brand-mark" aria-hidden="true"></div>
          <strong style="font-family:var(--font-display); color:var(--text); font-size:1.05rem;">What should we make, Myles?</strong>
          <p style="font-size:0.84rem; margin:6px 0 0;">Start with a sketch in words. What happens when you tap the screen?</p>
          <div class="idea-chips">
            <button class="idea-chip" data-idea="Build a Basketball Shot Tracker card with +1, +2, +3 buttons, a streak counter, and a Reset button!" type="button">🏀 Shot Tracker</button>
            <button class="idea-chip" data-idea="Create a fun Pokémon Type Matchup Quiz card where I guess which type is super effective and earn points!" type="button">⚡ Poké Type Quiz</button>
            <button class="idea-chip" data-idea="Make a Dice Roller and Coin Flipper card with animated roll results for board games!" type="button">🎲 Dice &amp; Coin</button>
            <button class="idea-chip" data-idea="Build a Soundboard card with 6 funny sci-fi and game sound effects using Web Audio!" type="button">🔊 SFX Soundboard</button>
          </div>
        </div>`;
      return;
    }

    stream.innerHTML = '';
    session.messages.forEach((m) => {
      const div = document.createElement('div');
      div.className = `chat-msg ${m.role === 'model' ? 'model' : 'user'}`;
      if (m.role === 'user') {
        div.innerHTML = `<div class="chat-role">Myles</div><div>${escapeHtml(m.text)}</div>`;
      } else {
        div.innerHTML = formatStudioMessageHtml(m.text, m.appTitle, m.appId || session.appId, m.appTarget);
      }
      stream.appendChild(div);
    });
    stream.scrollTop = stream.scrollHeight;
  }

  async function changeCards(action, body) {
    const response = await fetch('/api/studio/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || 'Unable to update cards.');
    $('undoStudioBtn').hidden = !result.canUndo;
    return result.apps;
  }

  async function reviewCards(draft) {
    const dialog = $('reviewDialog');
    const changes = $('reviewChanges');
    changes.replaceChildren();
    function add(parent, tag, text) {
      const el = document.createElement(tag);
      el.textContent = text;
      parent.append(el);
      return el;
    }
    for (const card of draft.updatedApps) {
      const previous = draft.apps.find(a => a.id === card.id);
      const code = [card.js, card.css, card.html].join('\n');
      const fields = ['html','css','js','tools'].filter(k => JSON.stringify(card[k]) !== JSON.stringify(previous?.[k]));
      const item = add(changes, 'article', '');
      add(item, 'strong', (previous ? 'Update · ' : 'New · ') + card.title);
      add(item, 'p', card.target === 'custom' ? 'Runs inside a separate card.' :
        'Review with Papa. This change runs directly inside Bobby’s ' + card.target + ' screen.');
      const clues = [];
      if (/api\.save|localStorage/.test(code)) clues.push('Saves data');
      if (/fetch|searchImages|https?:|XMLHttpRequest/.test(code)) clues.push('Uses the web');
      if (card.tools.length) clues.push('Voice tools · ' + card.tools.map(t => t.name).join(', '));
      add(item, 'p', clues.join('  /  ') || 'No obvious storage, web or voice calls.');
      const details = add(item, 'details', '');
      add(details, 'summary', 'Inspect code · ' + (fields.join(', ') || 'no source changes'));
      for (const version of [card, previous].filter(Boolean)) {
        add(details, 'h3', version === card ? 'Proposed' : 'Current');
        add(details, 'pre', [version.html, version.css, version.js, JSON.stringify(version.tools, null, 2)].join('\n\n'));
      }
    }
    dialog.returnValue = 'skip';
    const closed = new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
    dialog.showModal();
    await closed;
    const install = dialog.returnValue === 'install';
    draft.apps = await changeCards('review', { token: draft.draftToken, install });
    return install;
  }

  $('undoStudioBtn').onclick = async () => {
    if (!confirm('Restore all Studio cards to just before the last install? Your Pi and chats stay unchanged.')) return;
    try {
      studioApps = await changeCards('undo', { restore: true });
      closeStudioCodeInspector();
      renderInstalledApps();
      renderStudioChat();
      sendStudioHudCmd({ type: 'reloadCustomApps' });
      refreshStudioGitStatus();
    } catch (error) {
      alert(error.message);
    }
  };

  async function loadStudioState() {
    if (studioStreaming) return;
    try {
      const res = await fetch('/api/studio/sessions');
      const data = await res.json();
      if (!data.ok || studioStreaming) return;
      studioSessions = data.sessions || [];
      studioApps = data.apps || [];
      $('undoStudioBtn').hidden = !data.canUndo;
      if (!studioSessions.length) {
        const cr = await fetch('/api/studio/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'First Mini-App Session' }),
        });
        const cd = await cr.json();
        if (cd.ok) {
          studioSessions = cd.sessions;
          activeSessionId = cd.session.id;
        }
      }
      renderStudioSessionsDropdown();
      renderStudioChat();
      renderInstalledApps();
      refreshStudioGitStatus();
    } catch (_) {}
  }

  $('studioSessionSelect')?.addEventListener('change', (e) => {
    activeSessionId = e.target.value;
    localStorage.setItem('bobby_studio_session', activeSessionId);
    renderStudioChat();
  });

  $('newSessionBtn')?.addEventListener('click', async () => {
    const res = await fetch('/api/studio/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'New Mini-App Session' }),
    });
    const data = await res.json();
    if (data.ok) {
      studioSessions = data.sessions;
      activeSessionId = data.session.id;
      renderStudioSessionsDropdown();
      renderStudioChat();
      $('studioPromptInput').focus();
    }
  });

  $('deleteSessionBtn')?.addEventListener('click', async () => {
    if (!activeSessionId) return;
    const cur = studioSessions.find((s) => s.id === activeSessionId);
    if (!confirm(`Delete session "${cur?.title || 'this session'}"?`)) return;
    const res = await fetch(`/api/studio/sessions/${encodeURIComponent(activeSessionId)}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.ok) {
      studioSessions = data.sessions || [];
      activeSessionId = studioSessions[0]?.id || null;
      if (!studioSessions.length) {
        await loadStudioState();
      } else {
        renderStudioSessionsDropdown();
        renderStudioChat();
      }
    }
  });

  $('studioChatStream')?.addEventListener('click', (e) => {
    const badge = e.target.closest('[data-inspect-badge]');
    if (badge) {
      const appId = badge.dataset.inspectBadge;
      const targetPage = getAppTargetPage(appId);
      openStudioCodeInspector(appId);
      setStudioHudPageActive(targetPage);
      sendStudioHudCmd({ type: 'gotoPage', page: targetPage });
      sendStudioHudCmd({ type: 'highlightCards', highlightIds: [appId] });
      return;
    }
    const chip = e.target.closest('[data-idea]');
    if (!chip) return;
    $('studioPromptInput').value = chip.dataset.idea;
    $('studioChatForm').requestSubmit();
  });

  $('studioPromptInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('studioChatForm').requestSubmit();
    }
  });

  $('studioChatForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (studioStreaming) return;
    const input = $('studioPromptInput');
    const prompt = input.value.trim();
    if (!prompt) return;

    const streamEl = $('studioChatStream');
    if (streamEl.querySelector('.chat-empty')) streamEl.innerHTML = '';

    const userBubble = document.createElement('div');
    userBubble.className = 'chat-msg user';
    userBubble.innerHTML = `<div class="chat-role">Myles</div><div>${escapeHtml(prompt)}</div>`;
    streamEl.appendChild(userBubble);

    const modelBubble = document.createElement('div');
    modelBubble.className = 'chat-msg model';
    modelBubble.innerHTML = `<div class="chat-role">✨ Gemini Co-Pilot</div><div class="live-stream-text">Thinking...</div>`;
    streamEl.appendChild(modelBubble);
    streamEl.scrollTop = streamEl.scrollHeight;

    input.value = '';
    studioStreaming = true;
    $('studioSendBtn').disabled = true;
    $('studioSendBtn').textContent = 'Building...';

    let accText = '';
    try {
      const res = await fetch('/api/studio/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: activeSessionId,
          prompt,
          geminiKey: $('geminiKey').value.trim(),
          geminiModel: getGeminiModel(),
          mylesProfile: buildMylesProfilePrompt(),
        }),
      });

      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let gotDone = false;
      let gotError = false;
      const liveTextDiv = modelBubble.querySelector('.live-stream-text');

      async function handleStudioSseBlock(raw) {
        const line = raw.trim();
        if (!line.startsWith('data:')) return;
        const evt = JSON.parse(line.slice(5).trim());
        if (evt.type === 'chunk') {
          accText += evt.data;
          renderStreamingStudioText(liveTextDiv, accText);
          streamEl.scrollTop = streamEl.scrollHeight;
        } else if (evt.type === 'error') {
          gotError = true;
          liveTextDiv.textContent = `❌ ${evt.data}`;
          appendLog(`[Studio] ❌ ${evt.data}`, 'done-err');
          openConsole();
        } else if (evt.type === 'done') {
          gotDone = true;
          studioSessions = evt.data.sessions || studioSessions;
          activeSessionId = evt.data.session?.id || activeSessionId;
          if (evt.data.draftToken && !(await reviewCards(evt.data))) {
            renderStudioSessionsDropdown();
            liveTextDiv.textContent = 'Kept your current version. You can ask for changes to the draft.';
            return;
          }
          studioApps = evt.data.apps || studioApps;
          const touchedIds = Array.isArray(evt.data.touchedAppIds) && evt.data.touchedAppIds.length
            ? evt.data.touchedAppIds
            : evt.data.app?.id
              ? [evt.data.app.id]
              : [];
          const badgeTitle =
            Array.isArray(evt.data.updatedApps) && evt.data.updatedApps.length > 1
              ? evt.data.updatedApps.map((a) => a.title).join(', ')
              : evt.data.app?.title;
          modelBubble.innerHTML = formatStudioMessageHtml(accText, badgeTitle, evt.data.app?.id, evt.data.app?.target);
          renderStudioSessionsDropdown();
          renderInstalledApps();
          if (touchedIds.length > 0) {
            const targetPage =
              typeof evt.data.targetPage === 'number' ? evt.data.targetPage : getAppTargetPage(evt.data.app);
            setStudioHudPageActive(targetPage);
            sendStudioHudCmd({ type: 'gotoPage', page: targetPage });
            sendStudioHudCmd({ type: 'reloadCustomApps', highlightIds: touchedIds });
            if (inspectedAppId && touchedIds.includes(inspectedAppId)) {
              renderStudioCodeView();
            }
            refreshStudioGitStatus();
            markSlideDone(15);
          }
        }
      }

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        const events = buf.split('\n\n');
        buf = events.pop() || '';
        for (const raw of events) await handleStudioSseBlock(raw);
      }
      if (buf.trim()) await handleStudioSseBlock(buf);

      if (!gotDone && !gotError) {
        liveTextDiv.textContent = accText
          ? `${accText}\n\n⚠️ Stream ended unexpectedly—check ⌘ Logs for details.`
          : '❌ Stream ended before Gemini replied. Check ⌘ Logs for details.';
      }
    } catch (err) {
      (modelBubble.querySelector('.live-stream-text') || modelBubble).textContent = `❌ Error: ${err.message}`;
      appendLog(`[Studio] ❌ ${err.message}`, 'done-err');
      openConsole();
    } finally {
      studioStreaming = false;
      $('studioSendBtn').disabled = false;
      $('studioSendBtn').textContent = 'Send ↑';
      streamEl.scrollTop = streamEl.scrollHeight;
    }
  });

  loadStudioState();

  // ===== AUTONOMOUS HARDWARE-IN-THE-LOOP (HIL) QA LAB (SLIDE 16) =====
  let qaScenarios = [];
  let qaRuns = [];
  let qaActiveRunView = null;
  let qaSelectedScenarioId = null;
  let qaRunning = false;
  let qaGitBranch = 'main';

  $('qaLabTopBtn')?.addEventListener('click', () => {
    goSlide(16, false);
  });

  function qaAppendLog(line) {
    const el = $('qaLiveLog');
    if (!el) return;
    const ts = new Date().toLocaleTimeString([], { hour12: false });
    el.textContent += `[${ts}] ${line}\n`;
    el.scrollTop = el.scrollHeight;
  }

  function renderQaBranchBadge() {
    const badge = $('qaBranchBadge');
    const revBtn = $('qaRevertBranchBtn');
    if (badge) badge.textContent = `🌿 branch: ${qaGitBranch || 'main'}`;
    if (revBtn) {
      const isAuto = String(qaGitBranch || '').startsWith('qa-autofix/');
      revBtn.style.display = isAuto ? 'inline-flex' : 'none';
    }
  }

  function renderQaRunHistoryDropdown() {
    const sel = $('qaRunHistorySelect');
    if (!sel) return;
    if (!qaRuns.length) {
      sel.innerHTML = '<option value="">No runs yet</option>';
      return;
    }
    const activeId = qaActiveRunView?.runId || qaRuns[0].runId;
    sel.innerHTML = qaRuns
      .map((r) => {
        const s = r.summary || {};
        const dt = new Date(r.startedAt || Date.now()).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        return `<option value="${escapeHtml(r.runId)}"${r.runId === activeId ? ' selected' : ''}>${dt} • ✅${s.passed || 0} 🛠️${s.healed || 0} ❌${s.failed || 0} (${r.mode})</option>`;
      })
      .join('');
  }

  function renderQaSummaryRow() {
    const row = $('qaRunSummaryRow');
    if (!row) return;
    if (!qaActiveRunView) {
      row.innerHTML = 'No runs yet — connect your Pi and click <strong>▶ Run Selected QA</strong>!';
      return;
    }
    const r = qaActiveRunView;
    const s = r.summary || {};
    row.innerHTML = `<strong>${escapeHtml(r.runId)}</strong> • Mode: <strong>${escapeHtml(r.mode)}</strong> • ✅ ${s.passed || 0} Passed • 🛠️ ${s.healed || 0} Healed • ❌ ${s.failed || 0} Failed${r.gitBranch ? ` • 🌿 ${escapeHtml(r.gitBranch)}` : ''}`;
  }

  function getScenarioResultInView(scenarioId) {
    return (qaActiveRunView?.results || []).find((r) => r.scenarioId === scenarioId) || null;
  }

  function renderQaScenarios() {
    const list = $('qaScenariosList');
    if (!list) return;
    if (!qaScenarios.length) {
      list.innerHTML = '<div class="qa-empty" style="padding:18px;">No scenarios yet. Click ✨ Generate!</div>';
      return;
    }
    list.innerHTML = qaScenarios
      .map((sc) => {
        const res = getScenarioResultInView(sc.id);
        const st = res?.status || 'pending';
        const badgeTxt =
          st === 'healed'
            ? `🛠️ HEALED (${res.attempts}x)`
            : st === 'passed'
              ? `✅ PASS (${res.attempts}x)`
              : st === 'failed'
                ? `❌ FAIL (${res.attempts}x)`
                : st === 'running'
                  ? `⏳ TRY ${res.attempts || 1}`
                  : `${(sc.steps || []).filter((x) => x.type === 'speak').length} spoken`;
        return `
          <div class="qa-scenario-row${sc.id === qaSelectedScenarioId ? ' selected' : ''}" data-qa-select="${escapeHtml(sc.id)}">
            <input type="checkbox" data-qa-check="${escapeHtml(sc.id)}"${sc.enabled !== false ? ' checked' : ''} />
            <div style="flex:1; min-width:0;">
              <div class="qa-scenario-title">${escapeHtml(sc.title)}</div>
              <div class="qa-scenario-meta">${escapeHtml(sc.category || 'general')} • ${(sc.steps || []).length} steps</div>
            </div>
            <span class="qa-badge ${escapeHtml(st)}">${escapeHtml(badgeTxt)}</span>
          </div>`;
      })
      .join('');
  }

  function renderQaInspector() {
    const body = $('qaInspectorBody');
    const titleEl = $('qaInspectorTitle');
    const badgeEl = $('qaInspectorBadge');
    if (!body) return;

    const sc = qaScenarios.find((s) => s.id === qaSelectedScenarioId) || qaScenarios[0];
    if (!sc) return;
    qaSelectedScenarioId = sc.id;
    const res = getScenarioResultInView(sc.id);

    if (titleEl) titleEl.textContent = `🎬 ${sc.title}`;
    if (badgeEl) {
      badgeEl.textContent = res ? `${res.status.toUpperCase()} • ${res.attempts} attempt(s)` : 'Not run yet';
    }

    const attempts = res?.attemptLogs || [];
    const latest = attempts[attempts.length - 1] || null;

    if (!latest) {
      const stepsHtml = (sc.steps || [])
        .map((st, idx) => {
          const desc =
            st.type === 'speak'
              ? `🎙️ Speak: "${escapeHtml(st.text)}" (wait ${st.waitAfterSec ?? 4}s)`
              : st.type === 'tap'
                ? `👆 Tap: ${escapeHtml(st.selector || `Page ${st.page}`)}`
                : st.type === 'screenshot'
                  ? `📸 Screenshot: ${escapeHtml(st.label || 'checkpoint')}`
                  : `⏳ Wait ${st.seconds ?? 2}s`;
          return `<li>${idx + 1}. ${desc}</li>`;
        })
        .join('');
      const expHtml = (sc.expected || []).map((e) => `<li>✓ ${escapeHtml(e)}</li>`).join('');
      body.innerHTML = `
        <div style="font-size:0.84rem; color:#cbd5e1;">
          <strong>Scenario Script:</strong>
          <ul style="margin:6px 0 12px 18px; line-height:1.6;">${stepsHtml}</ul>
          <strong>Expected Outcomes (Graded by Gemini Multimodal Judge):</strong>
          <ul style="margin:6px 0 0 18px; line-height:1.6; color:#94a3b8;">${expHtml}</ul>
        </div>`;
      return;
    }

    const v = latest.verdict || {};
    const art = latest.artifacts || {};
    const shotsHtml = (art.screenshots || []).length
      ? `<div class="qa-shots-strip">${art.screenshots
          .map(
            (sh) => `<a class="qa-shot-card" href="${escapeHtml(sh.url)}" target="_blank" title="Open full 1024×600 PNG">
              <img src="${escapeHtml(sh.url)}" alt="${escapeHtml(sh.label)}" />
              <span>📸 ${escapeHtml(sh.label)}</span>
            </a>`
          )
          .join('')}</div>`
      : '<div style="font-size:0.78rem; color:var(--text-dim);">No screenshots captured.</div>';

    const patchesHtml = attempts
      .filter((a) => a.patch && a.patch.applied)
      .map(
        (a) => `
        <div style="margin-top:8px;">
          <div style="font-size:0.8rem; font-weight:700; color:#7dd3fc;">🛠️ Auto-Heal Patch (Attempt ${a.attempt} • commit ${escapeHtml(a.patch.commit || '')}): ${escapeHtml(a.patch.summary)}</div>
          <pre class="qa-diff-pre">${escapeHtml(a.patch.diff || '')}</pre>
        </div>`
      )
      .join('');

    body.innerHTML = `
      <div class="qa-media-grid">
        <div class="qa-media-card">
          <strong style="font-size:0.8rem;">🎥 Recorded 7" Pi Screen Video (with Muxed Silent Audio)</strong>
          ${art.videoUrl ? `<video controls src="${escapeHtml(art.videoUrl)}"></video>` : '<div style="font-size:0.78rem; color:var(--text-dim); margin-top:8px;">No MP4 captured (install wf-recorder via Run).</div>'}
        </div>
        <div class="qa-media-card">
          <strong style="font-size:0.8rem;">🔊 Recorded Pi Virtual Speaker Audio</strong>
          ${art.audioUrl ? `<audio controls src="${escapeHtml(art.audioUrl)}"></audio>` : '<div style="font-size:0.78rem; color:var(--text-dim); margin-top:8px;">No WAV captured.</div>'}
          <div style="margin-top:10px; font-size:0.78rem; color:#cbd5e1; line-height:1.45;">
            <div><strong>🗣️ Spoken into Virtual Mic:</strong></div>
            <div style="color:#6ee7b7; font-family:var(--font-mono); margin-top:3px;">${(latest.spokenLines || []).map((l) => `"${escapeHtml(l)}"`).join(' → ') || '(touch only)'}</div>
          </div>
        </div>
      </div>

      <div class="qa-media-card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <strong style="font-size:0.84rem;">🧠 Gemini Multimodal Judge Verdict (Attempt ${latest.attempt}/${res.attempts})</strong>
          <span class="qa-badge ${escapeHtml(res.status)}">${v.passed ? '✅ PASSED' : '❌ FAILED'} • Score ${Math.round((v.score || 0) * 100)}%</span>
        </div>
        <div style="font-size:0.81rem; margin-top:8px; line-height:1.5; color:#e2e8f0;">
          <div><strong>👂 Audio Analysis:</strong> ${escapeHtml(v.audioSummary || '—')}</div>
          <div style="margin-top:4px;"><strong>👀 Visual Analysis:</strong> ${escapeHtml(v.visualSummary || '—')}</div>
          ${v.rootCause ? `<div style="margin-top:6px; color:#fda4af;"><strong>🔎 Root Cause:</strong> ${escapeHtml(v.rootCause)}</div>` : ''}
          ${(v.failedExpectations || []).length ? `<ul style="margin:6px 0 0 18px; color:#fda4af;">${v.failedExpectations.map((f) => `<li>✗ ${escapeHtml(f)}</li>`).join('')}</ul>` : ''}
        </div>
      </div>

      <div>
        <strong style="font-size:0.8rem; display:block; margin-bottom:6px;">📸 Keyframe Screenshots (Click to open full size)</strong>
        ${shotsHtml}
      </div>

      ${patchesHtml}
    `;
  }

  async function loadQaState() {
    try {
      const res = await fetch('/api/qa/state', { cache: 'no-store' });
      const data = await res.json();
      if (!data.ok) return;
      qaGitBranch = data.gitBranch || 'main';
      qaScenarios = data.scenarios || [];
      qaRuns = data.runs || [];
      if (!qaActiveRunView && qaRuns.length) qaActiveRunView = qaRuns[0];
      if (!qaSelectedScenarioId && qaScenarios.length) qaSelectedScenarioId = qaScenarios[0].id;
      renderQaBranchBadge();
      renderQaRunHistoryDropdown();
      renderQaSummaryRow();
      renderQaScenarios();
      renderQaInspector();
    } catch (_) {}
  }

  $('qaScenariosList')?.addEventListener('click', (e) => {
    const chk = e.target.closest('[data-qa-check]');
    if (chk) {
      e.stopPropagation();
      const id = chk.dataset.qaCheck;
      const sc = qaScenarios.find((s) => s.id === id);
      if (sc) {
        sc.enabled = chk.checked;
        fetch('/api/qa/scenarios', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenarios: qaScenarios }),
        }).catch(() => {});
      }
      return;
    }
    const row = e.target.closest('[data-qa-select]');
    if (row) {
      qaSelectedScenarioId = row.dataset.qaSelect;
      renderQaScenarios();
      renderQaInspector();
    }
  });

  $('qaRunHistorySelect')?.addEventListener('change', (e) => {
    qaActiveRunView = qaRuns.find((r) => r.runId === e.target.value) || qaRuns[0] || null;
    renderQaSummaryRow();
    renderQaScenarios();
    renderQaInspector();
  });

  $('qaGenBtn')?.addEventListener('click', async () => {
    const btn = $('qaGenBtn');
    btn.disabled = true;
    btn.textContent = '✨ Thinking...';
    qaAppendLog('Asking Gemini to design fresh HIL test scenarios...');
    try {
      const res = await fetch('/api/qa/generate-scenarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          geminiKey: $('geminiKey')?.value.trim() || '',
          geminiModel: 'gemini-3.5-flash-lite',
          focus: $('qaGenFocusInput')?.value.trim() || '',
          replace: false,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      qaScenarios = data.scenarios || qaScenarios;
      qaAppendLog(`✅ Added ${(data.generated || []).length} new Gemini QA scenario(s)!`);
      renderQaScenarios();
      renderQaInspector();
    } catch (err) {
      qaAppendLog(`❌ Scenario generator failed: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = '✨ Generate';
    }
  });

  $('qaRunBtn')?.addEventListener('click', async () => {
    if (qaRunning) return;
    const ssh = getPayload().ssh;
    if (!ssh.host || (ssh.authMode === 'pass' && !ssh.password)) {
      toggleSshPopover(true);
      $('qaLiveStatus').textContent = '⚠️ Enter your Raspberry Pi SSH host & password in the top-right Pi popover first!';
      qaAppendLog('⚠️ Enter your Raspberry Pi SSH host & password in the top-right Pi popover first!');
      return;
    }
    const selectedIds = qaScenarios.filter((s) => s.enabled !== false).map((s) => s.id);
    if (!selectedIds.length) {
      qaAppendLog('⚠️ Check at least one scenario to run!');
      return;
    }

    qaRunning = true;
    $('qaRunBtn').style.display = 'none';
    $('qaAbortBtn').style.display = 'inline-flex';
    $('qaLiveBanner')?.classList.add('running');
    $('qaSilentPill').style.display = 'inline-flex';
    $('qaLiveStatus').textContent = 'Starting silent HIL QA suite on Raspberry Pi...';
    $('qaLiveLog').textContent = '';

    try {
      const res = await fetch('/api/qa/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ssh,
          geminiKey: $('geminiKey')?.value.trim() || '',
          elevenKey: $('elevenKey')?.value.trim() || '',
          elevenVoiceId: $('elevenVoiceId')?.value.trim() || 'JBFqnCBsd6RMkjVDRZzb',
          scenarioIds: selectedIds,
          mode: $('qaModeSelect')?.value || 'audit',
          fixerModel: $('qaFixerModelSelect')?.value || 'gemini-3-flash-preview',
          judgeModel: 'gemini-3-flash-preview',
          maxAttempts: Number($('qaMaxAttemptsSelect')?.value || 3),
          voiceSource: $('qaVoiceSourceSelect')?.value || 'macos',
        }),
      });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      const handleQaEvt = (block) => {
        const line = block.split('\n').find((l) => l.startsWith('data: '));
        if (!line) return;
        const evt = JSON.parse(line.slice(6));
        if (evt.type === 'status') {
          $('qaLiveStatus').textContent = String(evt.data || '');
          qaAppendLog(String(evt.data || ''));
        } else if (evt.type === 'log') {
          qaAppendLog(String(evt.data || ''));
        } else if (evt.type === 'speaking') {
          const box = $('qaSpeakingBox');
          if (evt.data?.active) {
            box.style.display = 'flex';
            $('qaSpeakingText').textContent = `"${evt.data.text}"`;
            qaAppendLog(`🎙️ Speaking into virtual mic: "${evt.data.text}"`);
          } else {
            box.style.display = 'none';
          }
        } else if (evt.type === 'run_start' || evt.type === 'run_done') {
          qaActiveRunView = evt.data;
          if (evt.data?.gitBranch) qaGitBranch = evt.data.gitBranch;
          renderQaBranchBadge();
          renderQaSummaryRow();
          renderQaScenarios();
          renderQaInspector();
          if (evt.type === 'run_done') {
            $('qaLiveStatus').textContent = `Finished ${evt.data.runId} — ✅ ${evt.data.summary.passed} passed, 🛠️ ${evt.data.summary.healed} healed, ❌ ${evt.data.summary.failed} failed!`;
            loadQaState();
          }
        } else if (evt.type === 'scenario_update') {
          qaActiveRunView = evt.data.runRecord;
          qaSelectedScenarioId = evt.data.result?.scenarioId || qaSelectedScenarioId;
          if (qaActiveRunView?.gitBranch) qaGitBranch = qaActiveRunView.gitBranch;
          renderQaBranchBadge();
          renderQaSummaryRow();
          renderQaScenarios();
          renderQaInspector();
        } else if (evt.type === 'error') {
          $('qaLiveStatus').textContent = `❌ ${evt.data}`;
          qaAppendLog(`❌ ${evt.data}`);
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        const blocks = buf.split('\n\n');
        buf = blocks.pop() || '';
        for (const b of blocks) handleQaEvt(b);
      }
      if (buf.trim()) handleQaEvt(buf);
    } catch (err) {
      qaAppendLog(`❌ QA Run error: ${err.message}`);
    } finally {
      qaRunning = false;
      $('qaRunBtn').style.display = 'inline-flex';
      $('qaAbortBtn').style.display = 'none';
      $('qaLiveBanner')?.classList.remove('running');
      $('qaSilentPill').style.display = 'none';
      $('qaSpeakingBox').style.display = 'none';
    }
  });

  $('qaAbortBtn')?.addEventListener('click', async () => {
    await fetch('/api/qa/abort', { method: 'POST' }).catch(() => {});
    qaAppendLog('⏹ Abort requested — finishing current step & restoring normal Pi audio...');
  });

  $('qaRestoreAudioBtn')?.addEventListener('click', async () => {
    const ssh = getPayload().ssh;
    if (!ssh.host || (ssh.authMode === 'pass' && !ssh.password)) {
      toggleSshPopover(true);
      qaAppendLog('⚠️ Enter your Raspberry Pi SSH password in the top-right Pi popover first!');
      return;
    }
    qaAppendLog('🔊 Restoring normal Pi HDMI speakers & Movo GM-7 microphone...');
    const res = await fetch('/api/qa/restore-audio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ssh }),
    });
    const d = await res.json();
    qaAppendLog(d.ok ? '✅ Normal Pi HDMI speakers & Movo GM-7 restored!' : `❌ ${d.error}`);
  });

  $('qaRevertBranchBtn')?.addEventListener('click', async () => {
    const baseBranch = qaActiveRunView?.baseBranch || 'main';
    const branchName = qaGitBranch;
    if (!confirm(`Switch back to "${baseBranch}" and delete auto-fix branch "${branchName}"?`)) return;
    const res = await fetch('/api/qa/revert-branch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseBranch, branchName }),
    });
    const d = await res.json();
    if (d.ok) {
      qaGitBranch = d.currentBranch || baseBranch;
      renderQaBranchBadge();
      qaAppendLog(`↩ Reverted to branch "${qaGitBranch}".`);
    }
  });

  $('qaExportJsonBtn')?.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(qaRuns, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bobby-qa-runs-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  // Restore exact slide & Slide 15 BOBBY-DEX tab from the address bar on page load/refresh
  const initialRoute = parseRouteFromUrl();
  activeStudioHudPage = initialRoute.hudPage;
  goSlide(initialRoute.slide, false, { replaceUrl: true, hudPage: initialRoute.hudPage });
  $('studioHudFrame')?.addEventListener('load', () => {
    syncProfileConfigToHud();
    if (currentSlide === 15) {
      sendStudioHudCmd({ type: 'gotoPage', page: activeStudioHudPage });
    }
  });
})();
