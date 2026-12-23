/**
 * Student Vocab Booster — Placement Test + daily sets + promotion ladder.
 * Expects window.MrParkVocabData from vocab-mock-data.js and Student portal api()/TOKEN patterns via hooks.
 */
(function (root) {
  'use strict';

  // Guest schools load this file from the Mr.Park host, so images must resolve there too.
  var ASSET_BASE = (function () {
    try {
      var src = document.currentScript && document.currentScript.src;
      if (!src) return '';
      var u = new URL(src, location.href);
      return u.origin !== location.origin ? u.origin : '';
    } catch (e) {
      return '';
    }
  })();

  var STORAGE_KEY_PREFIX = 'mrpark_vocab_placement_v2:';
  var LEGACY_STORAGE_KEY = 'mrpark_vocab_placement_v1';
  var PLACEMENT_MIN = 12;
  var PLACEMENT_MAX = 18;
  var QUESTION_COUNT = PLACEMENT_MAX; // progress denominator / legacy label
  var PLACEMENT_STABLE_WINDOW = 5;
  var PLACEMENT_STABLE_SD = 0.3;
  var QUESTION_SECONDS = 60;
  var PLACEMENT_SECONDS = QUESTION_SECONDS;
  var state = {
    view: 'home', // home | quiz | result | quest
    abilityGrade: 6,
    abilityTrail: [],
    avoidWordIds: [],
    questionIndex: 0,
    answers: [],
    currentQ: null,
    qStartedAt: 0,
    timerEndsAt: 0,
    locked: false,
    selectedChoice: null,
    placementTimerId: null,
    placementTickId: null,
    pauseUsed: false,
    paused: false,
    pauseRemainingMs: 0,
    schoolGrade: null,
    placementStartGrade: 4,
    startAbility: 4,
    placement: null,
    placementDone: false,
    deckIndex: 0,
    deck: [],
    mastery: null,
    promotionScore: 0,
    promotionScoreMax: 400,
    promotionPercent: 0,
    shieldCount: 0,
    decayWarning: false,
    promotionTestStatus: 'LOCKED',
    testWins: 0,
    testLosses: 0,
    nextTierName: null,
    notifyUnlock: false,
    notifyRetry: false,
    summary: null,
    sessionStudentId: '',
    _bound: false
  };

  var promoTest = {
    active: false,
    roundId: null,
    roundNumber: 1,
    wins: 0,
    losses: 0,
    questions: [],
    index: 0,
    answers: [],
    locked: false,
    selected: null,
    builtSpelling: '',
    timerId: null,
    tickId: null,
    timerEndsAt: 0,
    qStartedAt: 0,
    board: null,
    meta: null
  };

  function blankQuest() {
    return {
      queue: [],
      masterQueue: [],
      targetCount: 10,
      passThreshold: 100,
      studyIndex: 0,
      studyMaxIndex: 0,
      phase: 'idle',
      testIndex: 0,
      testWords: [],
      testTypes: [],
      testAnswers: [],
      currentTestQ: null,
      locked: false,
      selectedChoice: null,
      qStartedAt: 0,
      timerEndsAt: 0,
      timerId: null,
      tickId: null,
      pauseUsed: false,
      paused: false,
      pauseRemainingMs: 0,
      sessionsCompleted: 0,
      maxSessions: 3,
      forceAnotherSet: false,
      alreadyPassedToday: false,
      dailyComplete: false,
      canRequestMore: false,
      nextMoreGrant: 0,
      selfServeMax: 10,
      isRetryAttempt: false,
      retryWordIds: {},
      dualMode: true,
      snackIndex: 0,
      snackTimerId: null,
      builtSpelling: '',
      matchSelected: null,
      missQueue: [],
      missIndex: 0,
      dungeonActive: false,
      dungeonStage: 0
    };
  }

  function applyMoreTodayFlags(src) {
    if (!src) return;
    if (src.canRequestMore != null) quest.canRequestMore = !!src.canRequestMore;
    if (src.nextMoreGrant != null) quest.nextMoreGrant = Math.max(0, Number(src.nextMoreGrant) || 0);
    if (src.selfServeMax != null) quest.selfServeMax = Math.max(0, Number(src.selfServeMax) || 0);
  }

  function renderDailyMissionCompleteHtml(opts) {
    opts = opts || {};
    var done = opts.sessionsCompleted != null ? opts.sessionsCompleted : (quest.sessionsCompleted || 3);
    var max = opts.maxSessions != null ? opts.maxSessions : (quest.maxSessions || 3);
    var canMore = opts.canRequestMore != null ? !!opts.canRequestMore : !!quest.canRequestMore;
    var nextGrant = opts.nextMoreGrant != null
      ? Math.max(0, Number(opts.nextMoreGrant) || 0)
      : Math.max(0, Number(quest.nextMoreGrant) || 0);
    var meta = done + ' / ' + max + ' sets cleared';
    if (canMore && nextGrant > 0) {
      meta += ' · Want a little more?';
    } else {
      meta += ' · Come back tomorrow.';
    }
    return (
      '<div class="vocab-result vocab-daily-complete">' +
      '<div class="vocab-daily-complete-burst" aria-hidden="true">★</div>' +
      oliInlineHtml('cheer') +
      '<p class="vocab-daily-complete-kicker">' + boosterName() + '</p>' +
      '<h2 class="vocab-daily-complete-title">Mission Complete!</h2>' +
      '<p class="vocab-daily-complete-lead">You finished all <strong>' + max +
      '</strong> ' + boosterName() + ' sets today.</p>' +
      '<p class="vocab-daily-complete-sub">Sharp mind. Strong habit. Absolute legend.</p>' +
      '<p class="vocab-daily-complete-meta">' + meta + '</p>' +
      (canMore && nextGrant > 0
        ? '<button type="button" class="vocab-more-today-btn" id="vocabMoreTodayBtn">' +
          'I want to do more today!</button>'
        : '') +
      '</div>'
    );
  }

  function wireMoreTodayButton(box) {
    var btn = box && box.querySelector ? box.querySelector('#vocabMoreTodayBtn') : $('vocabMoreTodayBtn');
    if (!btn || btn._vocabMoreWired) return;
    btn._vocabMoreWired = true;
    btn.addEventListener('click', function () {
      if (btn.disabled) return;
      btn.disabled = true;
      var label = btn.textContent;
      btn.textContent = 'Unlocking…';
      apiFetch('/api/student/vocab/more-today', { method: 'POST', body: {} })
        .then(function (res) {
          applyMoreTodayFlags(res);
          quest.maxSessions = res.maxSessions != null ? Number(res.maxSessions) : quest.maxSessions;
          quest.sessionsCompleted = res.sessionsCompleted != null
            ? Number(res.sessionsCompleted)
            : quest.sessionsCompleted;
          quest.dailyComplete = false;
          quest.canRequestMore = !!res.canRequestMore;
          quest.nextMoreGrant = Math.max(0, Number(res.nextMoreGrant) || 0);
          quest.forceAnotherSet = true;
          oliReact('cheer', '+' + (res.granted || 0) + ' more sets unlocked!', 3500);
          loadQuestInline();
          refreshServerSummary().catch(function () {});
        })
        .catch(function (err) {
          btn.disabled = false;
          btn.textContent = label;
          oliReact('sad', (err && err.message) || 'Could not unlock more sets.', 4000);
        });
    });
  }

  /**
   * Wipe in-memory vocab UI when the logged-in student changes (logout / switch account).
   * Without this, the previous student's tier hero sticks until a full page reload.
   */
  function resetVocabSession(opts) {
    opts = opts || {};
    clearPlacementTimer();
    clearQuestTestTimer();
    clearReadingTick();
    rd.set = null;
    oliReset();
    resetHallOfFame();
    state.view = 'home';
    state.abilityGrade = 6;
    state.abilityTrail = [];
    state.avoidWordIds = [];
    state.questionIndex = 0;
    state.answers = [];
    state.currentQ = null;
    state.locked = false;
    state.selectedChoice = null;
    state.pauseUsed = false;
    state.paused = false;
    state.pauseRemainingMs = 0;
    state.schoolGrade = null;
    state.placementStartGrade = 4;
    state.startAbility = 4;
    state.placement = null;
    state.placementDone = false;
    state.deckIndex = 0;
    state.deck = [];
    state.mastery = null;
    state.promotionScore = 0;
    state.promotionScoreMax = 400;
    state.promotionPercent = 0;
    state.shieldCount = 0;
    state.decayWarning = false;
    state.weeklyDungeon = null;
    state.summary = null;
    state.summaryLoaded = false;
    state.summaryRequest = null;
    if (!opts.keepSessionId) state.sessionStudentId = '';

    // Replace quest object fields in place so closures keep working.
    var fresh = blankQuest();
    Object.keys(fresh).forEach(function (k) { quest[k] = fresh[k]; });

    var questBody = $('vocabQuestBody');
    if (questBody) questBody.innerHTML = '';
    var quizBody = $('vocabQuizBody');
    if (quizBody) quizBody.innerHTML = '';
    var resultBody = $('vocabResultBody');
    if (resultBody) resultBody.innerHTML = '';
    var masteryWrap = $('vocabMasteryWrap');
    if (masteryWrap) {
      masteryWrap.innerHTML = '';
      masteryWrap.classList.add('hidden');
    }
    var ladder = $('vocabTierLadder');
    if (ladder) {
      ladder.classList.add('hidden');
      ladder.setAttribute('hidden', '');
    }
    try {
      document.querySelectorAll('.vocab-decay-banner').forEach(function (el) {
        if (el && el.parentNode) el.parentNode.removeChild(el);
      });
    } catch (e) { /* ignore */ }

    setView('home');
    renderHomeStats();
    syncPlacementVisibility();
  }

  function ensureStudentSession() {
    var sid = currentStudentId();
    if (!sid) {
      if (state.sessionStudentId || state.placement || state.placementDone) {
        resetVocabSession();
      }
      return false;
    }
    if (state.sessionStudentId && state.sessionStudentId !== sid) {
      resetVocabSession({ keepSessionId: true });
    }
    state.sessionStudentId = sid;
    return true;
  }

  function currentStudentId() {
    try {
      if (typeof root.getLoggedInStudentId === 'function') {
        var fromFn = String(root.getLoggedInStudentId() || '').trim();
        if (fromFn) return fromFn;
      }
    } catch (e) { /* ignore */ }
    try {
      var raw = localStorage.getItem('mrpark_student_profile') || sessionStorage.getItem('mrpark_student_profile') || '';
      if (!raw) return '';
      var p = JSON.parse(raw);
      return String((p && (p.studentId || p.id)) || '').trim();
    } catch (err) {
      return '';
    }
  }

  function storageKeyForStudent() {
    var sid = currentStudentId();
    return sid ? (STORAGE_KEY_PREFIX + sid) : '';
  }

  function data() {
    return root.MrParkVocabData || null;
  }

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * Only when the whole Vocab Booster card scrolled off above the viewport
   * (height-collapse jump into Lucky Draw / homework). Do NOT pull back while
   * the student is reading mid-passage inside the card (top < 0 but bottom still on screen).
   */
  function ensureVocabShellVisible() {
    var shell = $('vocabShell');
    if (!shell || typeof window.scrollBy !== 'function') return;
    var rect = shell.getBoundingClientRect();
    if (rect.bottom < 48) window.scrollBy(0, rect.top - 12);
  }

  function afterVocabDomChange() {
    requestAnimationFrame(function () {
      ensureVocabShellVisible();
      requestAnimationFrame(ensureVocabShellVisible);
    });
  }

  /** Soft in-page scroll — nearest only, no force-to-top. */
  function scrollVocabNode(el) {
    if (!el || typeof el.scrollIntoView !== 'function') return;
    try {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth', inline: 'nearest' });
    } catch (e) {
      try { el.scrollIntoView(false); } catch (e2) { /* ignore */ }
    }
  }

  function loadSaved() {
    try {
      var key = storageKeyForStudent();
      if (!key) return null;
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.result) return null;
      // Ignore cache that belongs to a different login.
      if (parsed.studentId && parsed.studentId !== currentStudentId()) return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function clearSavedPlacement() {
    try {
      var key = storageKeyForStudent();
      if (key) localStorage.removeItem(key);
      // Old shared key leaked one student's tier onto every login on the same device.
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch (e) { /* ignore */ }
  }

  function savePlacement(result) {
    var sid = currentStudentId();
    try {
      var key = storageKeyForStudent();
      if (key) {
        localStorage.setItem(key, JSON.stringify({
          at: Date.now(),
          studentId: sid,
          result: result
        }));
      }
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch (e) { /* ignore */ }
    state.placement = result;
  }

  function apiFetch(path, opts) {
    opts = opts || {};
    if (typeof root.mrParkStudentApi === 'function') {
      // Student portal api() JSON.stringifies object bodies.
      return root.mrParkStudentApi(path, opts);
    }
    var token = '';
    try { token = localStorage.getItem('mrpark_student_token') || ''; } catch (e) {}
    var base = (root.NODE_API || location.origin || '').replace(/\/$/, '');
    var headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (token) headers.Authorization = 'Bearer ' + token;
    var body = opts.body;
    if (body != null && typeof body !== 'string') body = JSON.stringify(body);
    return fetch(base + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: body
    }).then(function (res) {
      return res.json().then(function (payload) {
        if (!res.ok) throw new Error((payload && payload.error) || 'Request failed');
        return payload;
      });
    });
  }

  var quest = blankQuest();

  /* ---------- Oli (Vocab Booster mascot) ---------- */
  var MASCOT_SRC = {
    oli: {
      idle: ASSET_BASE + '/img/oli.png',
      happy: ASSET_BASE + '/img/oli-happy.png',
      cheer: ASSET_BASE + '/img/oli-cheer.png',
      sad: ASSET_BASE + '/img/oli-sad.png',
      think: ASSET_BASE + '/img/oli-think.png'
    },
    livi: {
      idle: ASSET_BASE + '/img/livi.png',
      happy: ASSET_BASE + '/img/livi-happy.png',
      cheer: ASSET_BASE + '/img/livi-cheer.png',
      sad: ASSET_BASE + '/img/livi-sad.png',
      think: ASSET_BASE + '/img/livi-think.png'
    }
  };
  /** English Booster illustrations (public/img/eb/*.webp). */
  function ebImg(name, cls) {
    return '<img class="eb-img ' + (cls || '') + '" src="' + ASSET_BASE + '/img/eb/' + name + '.webp" alt="" aria-hidden="true" draggable="false">';
  }

  var MASCOT_NAMES = { oli: 'Oli', livi: 'Livi' };
  var MASCOT_IDS = ['oli', 'livi'];
  var oliPreloaded = false;
  function oliSrc(mood, who) {
    var set = MASCOT_SRC[who] || MASCOT_SRC.oli;
    return set[mood] || set.idle;
  }
  function preloadOliImages() {
    if (oliPreloaded) return;
    oliPreloaded = true;
    MASCOT_IDS.forEach(function (who) {
      Object.keys(MASCOT_SRC[who]).forEach(function (k) {
        var img = new Image();
        img.src = MASCOT_SRC[who][k];
      });
    });
  }
  var OLI_LINES = {
    happy: ['Nice!', 'You got it!', 'Yes! 🌱', 'Great job!', 'Sharp!', 'Perfect!'],
    sad: ['Oh no…', 'It\u2019s okay!', 'Tricky one…', 'We\u2019ll get it next time!'],
    start: ['Let\u2019s grow some words! 🌱', 'Ready? Let\u2019s go!', 'You\u2019ve got this!'],
    cheerUp: [
      'You\u2019re doing amazing! 🌟',
      'Every word makes you stronger 💪',
      'I believe in you!',
      'Mistakes help us grow 🌱',
      'Your brain is leveling up! 🧠',
      'Keep going, champ!',
      'Small steps, big growth 🌿',
      'I\u2019m so proud of you!',
      'You\u2019re a word wizard! ✨',
      'High five! ✋',
      'Don\u2019t give up — we\u2019re a team!',
      'Legends practice every day 🏆',
      'Let\u2019s grow together! 🌱',
      'You make learning look easy 😎',
      'One word at a time — you\u2019ve got this!'
    ],
    tickle: ['Hehe, that tickles! 😆', 'Okay okay, I\u2019m awake! 😂', 'Wheee! 🌀']
  };
  var oli = {
    moodTimer: null, sayTimer: null, combo: 0, lastPokeAt: 0, pokeStreak: 0, pokeWho: '',
    lastLine: '', lastPokeMood: '', speaker: 'livi', pokeTimers: {}
  };

  function pickLine(list) {
    return list[Math.floor(Math.random() * list.length)];
  }

  function oliFirstName() {
    var full = String((state.summary && state.summary.studentName) || '').trim();
    return full ? full.split(/\s+/)[0] : '';
  }

  /** Oli + Livi side by side (result cards, modals, badge celebration). */
  function oliInlineHtml(mood) {
    mood = mood || 'happy';
    return '<div class="vocab-oli-pair" aria-hidden="true">' +
      MASCOT_IDS.map(function (who) {
        return '<div class="vocab-oli-inline is-' + who + '" data-mood="' + escapeHtml(mood) + '">' +
          '<img src="' + oliSrc(mood, who) + '" alt="" draggable="false"></div>';
      }).join('') +
      '</div>';
  }

  function setCharMood(charEl, mood) {
    mood = mood || 'idle';
    charEl.setAttribute('data-mood', mood);
    var img = charEl.querySelector('img');
    var src = oliSrc(mood, charEl.getAttribute('data-who'));
    if (img && img.getAttribute('src') !== src) img.setAttribute('src', src);
  }

  function setOliMood(dock, mood) {
    mood = mood || 'idle';
    dock.setAttribute('data-mood', mood);
    dock.querySelectorAll('.vocab-oli-char').forEach(function (c) {
      var who = c.getAttribute('data-who');
      if (oli.pokeTimers[who]) {
        clearTimeout(oli.pokeTimers[who]);
        oli.pokeTimers[who] = null;
      }
      setCharMood(c, mood);
    });
  }

  function mascotCharHtml(who) {
    return '<div class="vocab-oli-char is-' + who + '" data-who="' + who + '" data-mood="idle" role="button" tabindex="0" aria-label="Tap ' + MASCOT_NAMES[who] + ' for a cheer">' +
      '<img src="' + oliSrc('idle', who) + '" alt="" draggable="false">' +
      '<span class="vocab-oli-fx"></span></div>';
  }

  var oliDockObserver = null;

  /** The dock element survives card re-renders (it is detached with the old card, then re-placed). */
  function getOliDock() {
    return oli.dockEl || null;
  }

  function sfxToggleHtml() {
    return '<button type="button" class="vocab-sfx-toggle" id="vocabSfxToggle" aria-pressed="' + (sfx.muted ? 'true' : 'false') +
      '" aria-label="' + (sfx.muted ? 'Sound off' : 'Sound on') + '" title="Sound effects">' + (sfx.muted ? '🔇' : '🔊') + '</button>';
  }

  /** Mute toggle sits at the right end of the screen header row (Studying 1/10 · Stage 2 …). */
  function placeSfxToggle(body) {
    var head = body.querySelector(':scope > .vocab-deck-nav, :scope > .d-flex');
    if (!head) return;
    var btn = oli.sfxBtn;
    if (!btn) {
      var tmp = document.createElement('div');
      tmp.innerHTML = sfxToggleHtml();
      btn = tmp.firstChild;
      btn.addEventListener('click', function () { setSfxMuted(!sfx.muted); });
      oli.sfxBtn = btn;
    }
    var slot = head.lastElementChild;
    var target = slot && slot !== btn && slot.tagName === 'SPAN' && !slot.textContent.trim() ? slot : head;
    if (btn.parentNode !== target) target.appendChild(btn);
  }

  function syncOliBubble(dock) {
    var bubble = dock.querySelector('.vocab-oli-bubble');
    if (!bubble) return;
    var say = bubble.querySelector('.vocab-oli-say');
    var hasSay = !!(say && say.textContent);
    bubble.hidden = !(hasSay || dock.classList.contains('has-clock'));
  }

  /**
   * Study card: Oli & Livi float at the bottom-right (text wraps around them, never covered).
   * Question card: they take the top-right corner and hold the countdown in their speech bubble.
   */
  function placeOliDock() {
    var dock = getOliDock();
    var body = $('vocabQuestBody');
    if (!dock || !body || !body.parentNode) return;
    var clock = dock.querySelector('.vocab-oli-clock');
    var prevCard = dock.parentNode && dock.parentNode.classList ? dock.parentNode : null;
    var card = body.querySelector(':scope > .vocab-word-card, :scope > .vocab-q-card');
    if (prevCard && prevCard !== card && prevCard.classList.contains('has-oli')) prevCard.classList.remove('has-oli');
    var isQuiz = !!(card && card.classList.contains('vocab-q-card'));
    if (clock) {
      var timer = isQuiz ? card.querySelector(':scope > .vocab-quiz-timer') : null;
      if (timer || !isQuiz) clock.innerHTML = '';
      if (timer) clock.appendChild(timer);
    }
    dock.classList.toggle('is-in-card', !!card);
    dock.classList.toggle('is-quiz', isQuiz);
    dock.classList.toggle('is-study', !!card && !isQuiz);
    dock.classList.toggle('has-clock', isQuiz && !!(clock && clock.firstChild));
    if (card) {
      card.classList.add('has-oli');
      if (isQuiz) {
        if (card.firstChild !== dock) card.insertBefore(dock, card.firstChild);
      } else {
        var anchor = card.lastElementChild;
        if (anchor === dock) anchor = dock.previousElementSibling;
        if (anchor && anchor.classList.contains('vocab-word-head')) anchor = null;
        if (dock.nextSibling !== anchor || dock.parentNode !== card) card.insertBefore(dock, anchor);
      }
    } else if (dock.nextSibling !== body || dock.parentNode !== body.parentNode) {
      body.parentNode.insertBefore(dock, body);
    }
    placeSfxToggle(body);
    syncOliBubble(dock);
  }

  function watchOliDockPlacement(body) {
    if (oliDockObserver || typeof MutationObserver === 'undefined') return;
    oliDockObserver = new MutationObserver(placeOliDock);
    oliDockObserver.observe(body, { childList: true });
  }

  function ensureOliDock() {
    var body = $('vocabQuestBody');
    var dock = getOliDock();
    if (dock) {
      if (!dock.isConnected) placeOliDock();
      return dock;
    }
    if (!body || !body.parentNode) return null;
    preloadOliImages();
    dock = document.createElement('div');
    dock.id = 'vocabOli';
    dock.className = 'vocab-oli';
    dock.setAttribute('data-mood', 'idle');
    dock.innerHTML =
      '<div class="vocab-oli-bubble" role="status" aria-live="polite" hidden>' +
      '<span class="vocab-oli-clock"></span><span class="vocab-oli-say"></span></div>' +
      '<div class="vocab-oli-cast">' + MASCOT_IDS.map(mascotCharHtml).join('') + '</div>';
    oli.dockEl = dock;
    body.parentNode.insertBefore(dock, body);
    dock.querySelectorAll('.vocab-oli-char').forEach(function (charEl) {
      var who = charEl.getAttribute('data-who');
      charEl.addEventListener('click', function () { oliPoke(who); });
      charEl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          oliPoke(who);
        }
      });
    });
    watchOliDockPlacement(body);
    placeOliDock();
    return dock;
  }

  function pickFreshLine(list) {
    var line = pickLine(list);
    if (list.length > 1 && line === oli.lastLine) line = pickLine(list);
    if (list.length > 1 && line === oli.lastLine) line = list[(list.indexOf(line) + 1) % list.length];
    oli.lastLine = line;
    return line;
  }

  function oliPoke(who) {
    who = MASCOT_SRC[who] ? who : 'oli';
    var dock = getOliDock();
    if (!dock) return;
    var charEl = dock.querySelector('.vocab-oli-char[data-who="' + who + '"]');
    if (!charEl) return;
    var now = Date.now();
    if (now - oli.lastPokeAt < 250) return;
    oli.pokeStreak = (now - oli.lastPokeAt < 1200 && oli.pokeWho === who) ? oli.pokeStreak + 1 : 1;
    oli.lastPokeAt = now;
    oli.pokeWho = who;
    charEl.classList.remove('is-poked');
    void charEl.offsetWidth;
    charEl.classList.add('is-poked');
    var mood;
    var line;
    if (oli.pokeStreak >= 5) {
      oli.pokeStreak = 0;
      mood = 'cheer';
      line = pickFreshLine(OLI_LINES.tickle);
    } else {
      var moods = ['happy', 'cheer', 'think'];
      mood = moods[Math.floor(Math.random() * moods.length)];
      if (mood === oli.lastPokeMood) mood = moods[(moods.indexOf(mood) + 1) % moods.length];
      line = pickFreshLine(OLI_LINES.cheerUp);
    }
    oli.lastPokeMood = mood;
    if (oli.pokeTimers[who]) clearTimeout(oli.pokeTimers[who]);
    charEl.setAttribute('data-mood', 'idle');
    void charEl.offsetWidth;
    setCharMood(charEl, mood);
    if (mood !== 'think') charFx(charEl, mood);
    oliSay(line, 2400, who);
    oli.pokeTimers[who] = setTimeout(function () {
      setCharMood(charEl, 'idle');
      oli.pokeTimers[who] = null;
    }, mood === 'cheer' ? 2200 : 1400);
  }

  function oliSay(text, ms, who) {
    var dock = ensureOliDock();
    if (!dock) return;
    var bubble = dock.querySelector('.vocab-oli-bubble');
    var say = bubble && bubble.querySelector('.vocab-oli-say');
    if (!say) return;
    if (oli.sayTimer) clearTimeout(oli.sayTimer);
    oli.sayTimer = null;
    if (!text) {
      say.innerHTML = '';
      syncOliBubble(dock);
      return;
    }
    if (!MASCOT_SRC[who]) {
      who = oli.speaker === 'oli' ? 'livi' : 'oli';
    }
    oli.speaker = who;
    dock.setAttribute('data-speaker', who);
    say.innerHTML = '<b class="vocab-oli-who">' + MASCOT_NAMES[who] + '</b> ' + escapeHtml(text);
    syncOliBubble(dock);
    bubble.classList.remove('is-pop');
    void bubble.offsetWidth;
    bubble.classList.add('is-pop');
    if (ms) {
      oli.sayTimer = setTimeout(function () {
        say.innerHTML = '';
        syncOliBubble(dock);
        oli.sayTimer = null;
      }, ms);
    }
  }

  function charFx(charEl, mood) {
    var fx = charEl.querySelector('.vocab-oli-fx');
    if (!fx) return;
    var glyphs = mood === 'cheer' ? ['🎉', '✨', '⭐', '✨', '🎉', '⭐'] : ['✨', '✨', '⭐'];
    fx.innerHTML = glyphs.map(function (g, i) {
      return '<span class="vocab-oli-spark s' + i + '">' + g + '</span>';
    }).join('');
    setTimeout(function () { if (fx) fx.innerHTML = ''; }, 1400);
  }

  function oliFx(dock, mood) {
    dock.querySelectorAll('.vocab-oli-char').forEach(function (c) { charFx(c, mood); });
  }

  /** Big answer moment: 'joy' (jump + confetti burst) or 'despair' (slump under a rain cloud). */
  function oliMoment(kind) {
    var dock = getOliDock();
    if (!dock) return;
    if (oli.momentTimer) clearTimeout(oli.momentTimer);
    dock.classList.remove('is-joy', 'is-despair');
    void dock.offsetWidth;
    dock.classList.add(kind === 'joy' ? 'is-joy' : 'is-despair');
    dock.querySelectorAll('.vocab-oli-char').forEach(function (c, ci) {
      var fx = c.querySelector('.vocab-oli-fx');
      if (!fx) return;
      if (kind === 'joy') {
        var glyphs = ['🎉', '✨', '⭐', '🎊', '✨', '💖', '⭐', '🎉'];
        fx.innerHTML = glyphs.map(function (g, i) {
          return '<span class="vocab-oli-burst" style="--a:' + (i * 45 + ci * 20) + 'deg;animation-delay:' + (i * 0.025).toFixed(3) + 's">' + g + '</span>';
        }).join('');
      } else {
        fx.innerHTML = '<span class="vocab-oli-cloud">🌧️</span>' +
          '<span class="vocab-oli-drop d0">💧</span><span class="vocab-oli-drop d1">💧</span><span class="vocab-oli-drop d2">💧</span>';
      }
    });
    oli.momentTimer = setTimeout(function () {
      dock.classList.remove('is-joy', 'is-despair');
      dock.querySelectorAll('.vocab-oli-fx').forEach(function (fx) { fx.innerHTML = ''; });
      oli.momentTimer = null;
    }, 1500);
  }

  /** mood: idle | happy | sad | cheer | think — both mascots react; speaker alternates unless who is set. */
  function oliReact(mood, text, ms, who) {
    var dock = ensureOliDock();
    if (!dock) return;
    if (oli.moodTimer) clearTimeout(oli.moodTimer);
    oli.moodTimer = null;
    setOliMood(dock, 'idle');
    void dock.offsetWidth;
    setOliMood(dock, mood);
    if (mood === 'happy' || mood === 'cheer') oliFx(dock, mood);
    if (text != null) oliSay(text, ms || 1800, who);
    if (mood && mood !== 'idle') {
      var hold = mood === 'think' ? 4000 : mood === 'cheer' ? 2200 : mood === 'sad' ? 1600 : 1400;
      if (ms && mood === 'think') hold = Math.max(hold, ms);
      oli.moodTimer = setTimeout(function () {
        setOliMood(dock, 'idle');
        oli.moodTimer = null;
      }, hold);
    }
  }

  function coachSceneHtml(coach) {
    var lines = coach && coach.lines;
    if (!lines || !lines.length) return '';
    return '<div class="vocab-coach-scene">' + lines.map(function (line) {
      var who = line.speaker === 'livi' ? 'livi' : 'oli';
      var mood = line.mood || 'think';
      return '<div class="vocab-coach-turn is-' + who + '">' +
        '<img class="vocab-coach-face" src="' + oliSrc(mood, who) + '" alt="' + MASCOT_NAMES[who] + '">' +
        '<div class="vocab-coach-bubble" role="status"><b>' + MASCOT_NAMES[who] + '</b>' +
        escapeHtml(line.text) + '</div></div>';
    }).join('') + '</div>';
  }

  function speakCoach(coach, delay) {
    var lines = coach && coach.lines;
    if (!lines || !lines.length) return;
    lines.forEach(function (line, i) {
      setTimeout(function () {
        oliReact(line.mood || 'think', line.text, 7000, line.speaker || 'oli');
      }, (delay || 0) + i * 7400);
    });
  }

  /** Prize withheld: the warning replaces the cheer. A day-long slump speaks after it. */
  function playResultMascot(passed, cheerText, coach, delay) {
    var wait = delay || 0;
    var lines = coach && coach.lines && coach.lines.length;
    if (coach && coach.rewardBlocked && lines) {
      speakCoach(coach, wait + 400);
      return;
    }
    setTimeout(function () {
      if (passed) oliReact('cheer', cheerText, 2200);
      else oliReact('sad', 'So close! Let\u2019s review and try again 💪', 2800);
    }, wait);
    if (lines) speakCoach(coach, wait + (passed ? 2500 : 3200));
  }

  /** Don't cut off the reaction to the last answer. */
  function oliThinkIfIdle() {
    var dock = getOliDock();
    if (!dock || oli.moodTimer) return;
    oliReact('think');
  }

  function oliResetCombo() {
    oli.combo = 0;
    oli.maxCombo = 0;
  }

  /** Returns the sound to play: 'correct' | 'wrong' | 'combo'. */
  function oliOnAnswer(correct) {
    if (!correct) {
      oli.combo = 0;
      oliReact('sad', pickLine(OLI_LINES.sad), 1500);
      oliMoment('despair');
      return 'wrong';
    }
    oli.combo += 1;
    var c = oli.combo;
    oli.maxCombo = Math.max(oli.maxCombo || 0, c);
    if (c >= 3 && (c === 3 || c % 5 === 0)) {
      oliReact('cheer', c === 3 ? '3 in a row! 🔥' : (c + ' combo! Unstoppable! 🔥'), 1900);
      oliMoment('joy');
      return 'combo';
    }
    oliReact('happy', pickLine(OLI_LINES.happy), 1300);
    oliMoment('joy');
    return 'correct';
  }

  function oliGreetSetStart() {
    oliResetCombo();
    quest.setStartedAt = Date.now();
    var name = oliFirstName();
    var left = Math.max(0, (quest.maxSessions || 3) - (quest.sessionsCompleted || 0));
    var streak = (state.summary && state.summary.streak) || null;
    var line;
    if (quest.sessionsCompleted > 0) {
      line = left + (left === 1 ? ' set' : ' sets') + ' left today — let\u2019s go!';
    } else if (streak && streak.atRisk && streak.streakDays > 0) {
      line = (name ? name + ', ' : '') + 'keep your 🔥 ' + streak.streakDays + '-day streak alive today!';
    } else {
      line = (name ? 'Hi ' + name + '! ' : 'Hi! ') + pickLine(OLI_LINES.start);
    }
    oliReact('happy', line, 3200);
  }

  function oliReset() {
    oliResetCombo();
    if (oli.moodTimer) clearTimeout(oli.moodTimer);
    if (oli.sayTimer) clearTimeout(oli.sayTimer);
    oli.moodTimer = null;
    oli.sayTimer = null;
    if (oli.momentTimer) clearTimeout(oli.momentTimer);
    oli.momentTimer = null;
    if (oliDockObserver) oliDockObserver.disconnect();
    oliDockObserver = null;
    var dock = getOliDock();
    if (dock && dock.parentNode) dock.parentNode.removeChild(dock);
    oli.dockEl = null;
    if (oli.sfxBtn && oli.sfxBtn.parentNode) oli.sfxBtn.parentNode.removeChild(oli.sfxBtn);
  }

  var TIER_BADGES = {
    Rookie: { icon: 'fa-seedling', className: 'tier-rookie' },
    Iron: { icon: 'fa-shield-halved', className: 'tier-iron' },
    Bronze: { icon: 'fa-medal', className: 'tier-bronze' },
    Silver: { icon: 'fa-medal', className: 'tier-silver' },
    Gold: { icon: 'fa-medal', className: 'tier-gold' },
    Platinum: { icon: 'fa-gem', className: 'tier-platinum' },
    Emerald: { icon: 'fa-gem', className: 'tier-emerald' },
    Diamond: { icon: 'fa-gem', className: 'tier-diamond' },
    Ascendant: { icon: 'fa-star', className: 'tier-ascendant' },
    Master: { icon: 'fa-crown', className: 'tier-master' },
    Grandmaster: { icon: 'fa-crown', className: 'tier-grandmaster' },
    Legend: { icon: 'fa-trophy', className: 'tier-legend' },
    Mythical: { icon: 'fa-dragon', className: 'tier-mythical' },
    Eternal: { icon: 'fa-infinity', className: 'tier-eternal' },
    Transcendent: { icon: 'fa-bolt', className: 'tier-transcendent' },
    Singularity: { icon: 'fa-circle-dot', className: 'tier-singularity' },
    Omega: { icon: 'fa-atom', className: 'tier-omega' }
  };
  var TIER_LADDER = Object.keys(TIER_BADGES);
  var STANDARD_TIER_LADDER = [
    'Rookie', 'Iron', 'Bronze', 'Silver', 'Gold', 'Platinum',
    'Emerald', 'Diamond', 'Ascendant', 'Master', 'Grandmaster', 'Legend'
  ];
  var HIDDEN_TIER_LADDER = [
    'Mythical', 'Eternal', 'Transcendent', 'Singularity', 'Omega'
  ];
  var HIDDEN_TIER_SET = {
    Mythical: true,
    Eternal: true,
    Transcendent: true,
    Singularity: true,
    Omega: true
  };

  function isHiddenTierName(name) {
    return !!HIDDEN_TIER_SET[String(name || '').trim()];
  }

  /** Secret ladder stays sealed until the student has actually left Legend. */
  function hasUnlockedHiddenTiers() {
    var tierName = String(
      (state.summary && state.summary.tierName) ||
      (state.placement && state.placement.tier && state.placement.tier.name) ||
      ''
    ).trim();
    var grade = Number(
      (state.summary && state.summary.gradeLevel) != null
        ? state.summary.gradeLevel
        : (state.placement && state.placement.gradeLevel)
    );
    // Require a real hidden-tier name (not just a weird grade number).
    return isHiddenTierName(tierName) && Number.isFinite(grade) && grade >= 13;
  }

  /** Hidden tiers reached so far (Mythical … current); later ones stay secret. */
  function revealedHiddenTiers() {
    if (!hasUnlockedHiddenTiers()) return [];
    var current = String(
      (state.summary && state.summary.tierName) ||
      (state.placement && state.placement.tier && state.placement.tier.name) ||
      ''
    ).trim();
    var idx = HIDDEN_TIER_LADDER.indexOf(current);
    return idx < 0 ? [] : HIDDEN_TIER_LADDER.slice(0, idx + 1);
  }

  function hasSecretTierAbove() {
    return hasUnlockedHiddenTiers() && revealedHiddenTiers().length < HIDDEN_TIER_LADDER.length;
  }

  function visibleTierLadder() {
    return STANDARD_TIER_LADDER.concat(revealedHiddenTiers());
  }

  /** Don't spoil hidden tier names the student hasn't reached yet. */
  function publicNextTierName(raw) {
    var name = String(raw || '').trim();
    if (!name) return null;
    if (isHiddenTierName(name) && revealedHiddenTiers().indexOf(name) < 0) return null;
    return name;
  }

  function setView(view) {
    state.view = view;
    ['vocabQuizPane', 'vocabResultPane'].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.classList.toggle('is-active', (id === 'vocabQuizPane' && view === 'quiz') ||
        (id === 'vocabResultPane' && view === 'result'));
    });
    var needs = $('vocabNeedsPlacement');
    var placed = $('vocabPlacedFlow');
    var inPlacementUi = view === 'quiz' || view === 'result';
    // Student portal uses `.hidden` (not Bootstrap `.d-none`).
    if (needs) needs.classList.toggle('hidden', !!state.placementDone || inPlacementUi);
    if (placed) placed.classList.toggle('hidden', !state.placementDone || inPlacementUi);
    renderHomeStats();
    syncPlacementVisibility();
  }

  function syncPlacementVisibility() {
    var placed = !!state.placementDone;
    var needs = $('vocabNeedsPlacement');
    var flow = $('vocabPlacedFlow');
    var inPlacementUi = state.view === 'quiz' || state.view === 'result';
    if (needs) needs.classList.toggle('hidden', placed || inPlacementUi);
    if (flow) flow.classList.toggle('hidden', !placed || inPlacementUi);
  }

  function applyServerSummary(summary) {
    if (!summary) return;
    ensureStudentSession();
    state.summary = summary;
    state.summaryLoaded = true;
    state.mastery = summary.mastery || null;
    state.promotionScore = Number(summary.promotionScore) || 0;
    state.promotionScoreMax = Number(summary.promotionScoreMax) || 400;
    state.promotionPercent = Number(summary.promotionPercent) || 0;
    state.shieldCount = Math.max(0, Math.round(Number(summary.shieldCount) || 0));
    state.decayWarning = !!(summary.decayWarning || summary.decay_warning);
    state.promotionTestStatus = String(summary.promotionTestStatus || 'LOCKED').toUpperCase();
    state.testWins = Math.max(0, Math.round(Number(summary.testWins) || 0));
    state.testLosses = Math.max(0, Math.round(Number(summary.testLosses) || 0));
    state.nextTierName = publicNextTierName(summary.nextTierName || null);
    state.notifyUnlock = !!summary.notifyUnlock;
    state.notifyRetry = !!summary.notifyRetry;
    state.weeklyDungeon = summary.weeklyDungeon || null;
    // Server is authoritative. Never keep a cached tier when placement is unfinished.
    state.placementDone = !!summary.placementDone;
    if (summary.schoolGrade != null) state.schoolGrade = summary.schoolGrade;
    else state.schoolGrade = null;
    state.placementStartGrade = summary.placementStartGrade != null
      ? Number(summary.placementStartGrade)
      : (state.schoolGrade != null ? Number(state.schoolGrade) : 4);
    if (!Number.isFinite(state.placementStartGrade) || state.placementStartGrade < 1 || state.placementStartGrade > 12) {
      state.placementStartGrade = 4;
    }
    if (summary.placementDone) {
      state.placement = {
        gradeLevel: summary.gradeLevel,
        accuracy: summary.placementAccuracy,
        tier: { name: summary.tierName, gradeLevel: summary.gradeLevel }
      };
      savePlacement(state.placement);
    } else {
      clearSavedPlacement();
      state.placement = null;
    }
    if (summary.settings && summary.settings.passThreshold != null) {
      quest.passThreshold = summary.settings.passThreshold;
    }
    if (summary.today) {
      quest.sessionsCompleted = summary.today.sessionsCompleted || 0;
      quest.maxSessions = summary.today.maxSessions != null
        ? Number(summary.today.maxSessions)
        : (summary.settings && summary.settings.maxDailySessions != null
          ? Number(summary.settings.maxDailySessions)
          : 3);
      quest.alreadyPassedToday = !!summary.today.testPassed;
      quest.dailyComplete = !!summary.today.dailyComplete ||
        (quest.sessionsCompleted >= quest.maxSessions);
      applyMoreTodayFlags(summary.today);
    }
    applyBoosterBrand();
    renderHomeStats();
    syncPlacementVisibility();
    maybeShowPromotionNotifications(summary);
    // Don't wipe an in-progress study/test, restudy gate, or post-test reward screen.
    if (
      state.placementDone &&
      state.view !== 'quiz' &&
      state.view !== 'result' &&
      quest.phase === 'idle'
    ) {
      loadQuestInline();
    }
  }

  function refreshServerSummary() {
    ensureStudentSession();
    var sidAtRequest = currentStudentId();
    var req = apiFetch('/api/student/vocab/summary?_=' + Date.now())
      .then(function (summary) {
        // Drop stale responses if the student switched mid-flight.
        if (sidAtRequest && currentStudentId() && sidAtRequest !== currentStudentId()) {
          return summary;
        }
        applyServerSummary(summary);
        return summary;
      })
      .catch(function () {
        var sid = currentStudentId();
        // Never keep another student's in-memory tier after a failed fetch.
        if (state.sessionStudentId && sid && state.sessionStudentId !== sid) {
          resetVocabSession({ keepSessionId: true });
          state.sessionStudentId = sid;
        }
        var saved = loadSaved();
        if (saved && saved.result && (!saved.studentId || saved.studentId === sid)) {
          state.placement = saved.result;
          state.placementDone = true;
        } else if (!sid) {
          resetVocabSession();
        }
        // If we already have this student's placement in memory, keep UI; otherwise show empty.
        renderHomeStats();
        syncPlacementVisibility();
        if (state.placementDone && quest.phase === 'idle') loadQuestInline();
      });
    state.summaryRequest = req;
    return req;
  }

  function tierLevelFromScore(score, promoteAt) {
    var max = Math.max(4, Number(promoteAt) || state.promotionScoreMax || 400);
    var band = max / 4;
    var s = Math.max(0, Number(score) || 0);
    return Math.max(1, Math.min(4, Math.floor(s / band) + 1));
  }

  function formatTierLabel(tierName, score) {
    var name = String(tierName || '').trim();
    if (!name) return '';
    return name + ' ' + tierLevelFromScore(score, state.promotionScoreMax);
  }

  function currentTierLabel() {
    var tierName = (state.placement && state.placement.tier && state.placement.tier.name) || '';
    if (!tierName) return '';
    if (state.summary && state.summary.tierLabel) return state.summary.tierLabel;
    return formatTierLabel(tierName, state.promotionScore);
  }

  function renderHomeStats() {
    var tierEl = $('vocabStatTier');
    var startEl = $('vocabStatStart');
    var mark = $('vocabTierBadgeMark');
    var hero = $('vocabTierHero');
    if (!tierEl) return;
    var tierName = (state.placement && state.placement.tier && state.placement.tier.name) || '';
    var grade = state.placement && state.placement.gradeLevel;
    if (!tierName) {
      tierEl.textContent = '—';
      if (startEl) startEl.textContent = '';
      if (mark) mark.innerHTML = '';
      if (hero) {
        hero.className = 'vocab-tier-hero';
        hero.setAttribute('aria-disabled', 'true');
      }
      renderPromotionBar(null);
      renderTierLadder(null);
      return;
    }
    var label = currentTierLabel();
    var skHome = state.summary && state.summary.skillTier;
    if (skHome && skHome.average != null) {
      tierEl.textContent = skHome.average.toFixed(2);
      if (startEl) startEl.textContent = label || tierName;
    } else {
      tierEl.textContent = label || tierName;
      if (startEl) startEl.textContent = grade ? ('Grade ' + grade) : '';
    }
    var badge = TIER_BADGES[tierName] || TIER_BADGES.Rookie;
    if (mark) mark.innerHTML = '<i class="fa-solid ' + badge.icon + '"></i>';
    if (hero) {
      hero.className = 'vocab-tier-hero is-clickable ' + badge.className;
      hero.setAttribute('aria-disabled', 'false');
      hero.setAttribute('title', 'See all tiers');
    }
    renderPromotionBar(state.summary || {
      promotionScore: state.promotionScore,
      promotionScoreMax: state.promotionScoreMax,
      promotionPercent: state.promotionPercent,
      shieldCount: state.shieldCount,
      decayWarning: state.decayWarning,
      mastery: state.mastery,
      promotionTestStatus: state.promotionTestStatus,
      nextTierName: state.nextTierName,
      testWins: state.testWins,
      testLosses: state.testLosses
    });
    renderTierLadder(tierName);
    renderStreakChip();
    loadHallOfFame();
  }

  /* ---------- Hall of Fame: weekly league + all-time (all classes) ---------- */
  var HOF_OPEN_KEY = 'vocabHofOpen';
  var HOF_TAB_KEY = 'vocabHofTab';
  var HOF_REFRESH_MS = 60 * 1000;
  var hof = {
    tab: 'week',
    loading: false,
    all: { lastAt: 0, top: null },
    week: { lastAt: 0, data: null }
  };
  try { if (localStorage.getItem(HOF_TAB_KEY) === 'all') hof.tab = 'all'; } catch (e) { /* ignore */ }

  function ensureHallOfFameEl() {
    var el = $('vocabHof');
    if (el) return el;
    var hero = $('vocabTierHero');
    if (!hero || !hero.parentNode) return null;
    el = document.createElement('details');
    el.id = 'vocabHof';
    el.className = 'vocab-hof';
    var open = false;
    try { open = localStorage.getItem(HOF_OPEN_KEY) === '1'; } catch (e) { /* ignore */ }
    if (open) el.setAttribute('open', '');
    el.addEventListener('toggle', function () {
      try { localStorage.setItem(HOF_OPEN_KEY, el.open ? '1' : '0'); } catch (e) { /* ignore */ }
    });
    el.addEventListener('click', function (e) {
      var tabBtn = e.target && e.target.closest ? e.target.closest('[data-hof-tab]') : null;
      if (!tabBtn) return;
      e.preventDefault();
      hof.tab = tabBtn.getAttribute('data-hof-tab') === 'all' ? 'all' : 'week';
      try { localStorage.setItem(HOF_TAB_KEY, hof.tab); } catch (err) { /* ignore */ }
      renderHallOfFame();
    });
    var anchor = $('vocabTierLadder') || hero;
    anchor.insertAdjacentElement('afterend', el);
    watchHallOfFameVisibility();
    return el;
  }

  var HOF_HIDDEN_PHASES = {
    test: 1, snack: 1, warmup: 1, exam: 1, miss_feedback: 1, dungeon: 1, submitting: 1
  };

  function syncHallOfFameVisibility() {
    var busy = !!HOF_HIDDEN_PHASES[quest.phase] || !!(promoTest && promoTest.active);
    ['vocabHof', 'vocabBadges'].forEach(function (id) {
      var el = $(id);
      if (el) el.classList.toggle('hidden', busy);
    });
  }

  function watchHallOfFameVisibility() {
    var body = $('vocabQuestBody');
    if (!body || body.getAttribute('data-hof-watch') || typeof MutationObserver === 'undefined') {
      syncHallOfFameVisibility();
      return;
    }
    body.setAttribute('data-hof-watch', '1');
    new MutationObserver(syncHallOfFameVisibility).observe(body, { childList: true });
    syncHallOfFameVisibility();
  }

  var HOF_MEDALS = ['🥇', '🥈', '🥉'];

  function hofRowHtml(t, rightText, tierText) {
    var badge = TIER_BADGES[t.tierName] || TIER_BADGES.Rookie;
    return '<li class="vocab-hof-row' + (t.isMe ? ' is-me' : '') + (t.rank <= 3 ? ' is-podium rank-' + t.rank : '') + '">' +
      '<span class="vocab-hof-rank">' + (HOF_MEDALS[t.rank - 1] || t.rank) + '</span>' +
      '<span class="vocab-hof-name">' + escapeHtml(t.name) +
      (t.isMe ? ' <em class="vocab-hof-me">You</em>' : '') +
      (t.school ? ' <small class="vocab-hof-school">' + escapeHtml(t.school) + '</small>' : '') + '</span>' +
      '<span class="vocab-hof-tier ' + badge.className + '">' +
      '<i class="fa-solid ' + badge.icon + '"></i> ' + escapeHtml(tierText || t.tierName || '') + '</span>' +
      '<span class="vocab-hof-xp">' + escapeHtml(rightText) + '</span>' +
      '</li>';
  }

  function hofWeekHtml() {
    var d = hof.week.data;
    if (!d) return '<li class="vocab-hof-empty">Loading…</li>';
    var rows = (d.top || []).map(function (t) {
      return hofRowHtml(t, Math.round(Number(t.weeklyXp) || 0) + ' XP', t.tierName);
    }).join('') || '<li class="vocab-hof-empty">No XP yet this week — grab the #1 spot!</li>';
    var me = d.me || {};
    var meInTop = (d.top || []).some(function (t) { return t.isMe; });
    var meLine = meInTop ? ''
      : '<li class="vocab-hof-me-line">' + (me.rank
        ? 'You: <strong>#' + me.rank + '</strong> · ' + Math.round(Number(me.weeklyXp) || 0) + ' XP'
        : 'Clear a set to join this week\u2019s league!') + '</li>';
    var ends = d.daysLeft === 0 ? 'Ends tonight' : ('Ends in ' + d.daysLeft + (d.daysLeft === 1 ? ' day' : ' days'));
    return rows + meLine + '<li class="vocab-hof-foot">⏳ ' + ends + ' · Resets every Monday</li>';
  }

  function hofAllHtml() {
    var top = hof.all.top;
    if (!top) return '<li class="vocab-hof-empty">Loading…</li>';
    return top.map(function (t) {
      return hofRowHtml(t, Math.round(Number(t.score) || 0) + ' XP', t.tierLabel || t.tierName);
    }).join('') || '<li class="vocab-hof-empty">No champions yet — be the first!</li>';
  }

  function hofShared() {
    return !!(hof.allShared || (hof.week.data && hof.week.data.shared));
  }

  function renderHallOfFame() {
    var el = ensureHallOfFameEl();
    if (!el) return;
    var week = hof.tab === 'week';
    el.innerHTML =
      '<summary class="vocab-hof-head">' +
      '<span class="vocab-hof-title"><i class="fa-solid fa-crown"></i> Hall of Fame</span>' +
      '<span class="vocab-hof-sub">Top 5 · ' + (hofShared() ? 'All schools' : 'All classes') + '</span>' +
      '<i class="fa-solid fa-chevron-down vocab-hof-caret" aria-hidden="true"></i>' +
      '</summary>' +
      '<div class="vocab-hof-tabs" role="tablist">' +
      '<button type="button" role="tab" data-hof-tab="week" class="' + (week ? 'is-active' : '') + '" aria-selected="' + week + '">⚡ This week</button>' +
      '<button type="button" role="tab" data-hof-tab="all" class="' + (!week ? 'is-active' : '') + '" aria-selected="' + !week + '">👑 All-time</button>' +
      '</div>' +
      '<ol class="vocab-hof-list">' + (week ? hofWeekHtml() : hofAllHtml()) + '</ol>';
  }

  function loadHallOfFame(force) {
    if (hof.loading) return;
    var now = Date.now();
    var needAll = force || !hof.all.top || now - hof.all.lastAt >= HOF_REFRESH_MS;
    var needWeek = force || !hof.week.data || now - hof.week.lastAt >= HOF_REFRESH_MS;
    if (!needAll && !needWeek) {
      if (!$('vocabHof')) renderHallOfFame();
      return;
    }
    hof.loading = true;
    Promise.all([
      needAll
        ? apiFetch('/api/student/vocab/hall-of-fame').then(function (res) {
          hof.all.top = (res && res.top) || [];
          hof.allShared = !!(res && res.shared);
          hof.all.lastAt = Date.now();
        }).catch(function () { /* keep last */ })
        : null,
      needWeek
        ? apiFetch('/api/student/vocab/weekly-league').then(function (res) {
          hof.week.data = res || { top: [], me: null, daysLeft: 0 };
          hof.week.lastAt = Date.now();
        }).catch(function () { /* keep last */ })
        : null
    ]).then(function () {
      hof.loading = false;
      renderHallOfFame();
      loadBadges();
    });
  }

  function resetHallOfFame() {
    hof.all = { lastAt: 0, top: null };
    hof.week = { lastAt: 0, data: null };
    badgesState.data = null;
    badgesState.lastAt = 0;
    ['vocabHof', 'vocabBadges', 'vocabStreakChip'].forEach(function (id) {
      var el = $(id);
      if (el && el.parentNode) el.parentNode.removeChild(el);
    });
  }

  /* ---------- Badges ---------- */
  var BADGES_OPEN_KEY = 'vocabBadgesOpen';
  var badgesState = { loading: false, lastAt: 0, data: null, selected: '', tiles: [] };

  function ensureBadgesEl() {
    var el = $('vocabBadges');
    if (el) return el;
    var anchor = $('vocabHof');
    if (!anchor) return null;
    el = document.createElement('details');
    el.id = 'vocabBadges';
    el.className = 'vocab-badges';
    var open = false;
    try { open = localStorage.getItem(BADGES_OPEN_KEY) === '1'; } catch (e) { /* ignore */ }
    if (open) el.setAttribute('open', '');
    el.addEventListener('toggle', function () {
      try { localStorage.setItem(BADGES_OPEN_KEY, el.open ? '1' : '0'); } catch (e) { /* ignore */ }
    });
    anchor.insertAdjacentElement('afterend', el);
    syncHallOfFameVisibility();
    return el;
  }

  function badgeLevelTier(level, max) {
    if (level >= max) return 'max';
    if (level >= 7) return 'gold';
    if (level >= 4) return 'silver';
    if (level >= 1) return 'bronze';
    return 'none';
  }

  function badgePct(value, goal, prevGoal, maxed) {
    if (maxed) return 100;
    var span = Math.max(1, goal - prevGoal);
    return Math.max(0, Math.min(100, Math.round(((value - prevGoal) / span) * 100)));
  }

  var BADGE_IMG_DIR = ASSET_BASE + '/img/badges/';

  /** Emblem art for a badge id; monthly badges share one frame with the month emoji on top. */
  function badgeArtHtml(id, icon) {
    id = String(id || '');
    if (id.indexOf('month_') === 0) {
      return '<span class="vocab-badge-art is-month"><img src="' + BADGE_IMG_DIR + 'month-frame.webp" alt="" draggable="false">' +
        '<b>' + escapeHtml(icon || '📅') + '</b></span>';
    }
    if (!/^[a-z0-9_]+$/.test(id)) return '<span class="vocab-badge-art is-emoji">' + escapeHtml(icon || '🏅') + '</span>';
    return '<span class="vocab-badge-art"><img src="' + BADGE_IMG_DIR + id + '.webp" alt="" draggable="false"></span>';
  }

  /** One round tile: progress ring around the emblem, level pip, short name. */
  function badgeTileHtml(t) {
    return '<li><button type="button" class="vocab-ach-tile' + (t.locked ? ' is-locked' : '') + (t.key === badgesState.selected ? ' is-selected' : '') +
      '" data-lv="' + t.lv + '" data-key="' + escapeHtml(t.key) + '" style="--p:' + t.pct + '">' +
      '<span class="vocab-ach-ring"><span class="vocab-ach-face">' + badgeArtHtml(t.artId, t.icon) + '</span>' +
      (t.pip ? '<em>' + escapeHtml(t.pip) + '</em>' : '') + '</span>' +
      '<span class="vocab-ach-label">' + escapeHtml(t.name) + '</span>' +
      '</button></li>';
  }

  function badgeTiles(d) {
    var list = [];
    var m = d.monthly && d.monthly.current;
    if (m) {
      list.push({
        section: 'month', key: 'month:' + m.key, artId: 'month_' + m.key, icon: m.icon, name: m.name.replace(' Challenge', ''),
        lv: m.earned ? 'gold' : 'month', pct: badgePct(m.value, m.goal, 0, m.earned), locked: false,
        pip: m.earned ? '✓' : '',
        title: m.name, sub: m.earned ? 'Earned! 🎉' : (m.daysLeft + (m.daysLeft === 1 ? ' day left' : ' days left')),
        desc: m.desc, how: m.how, progress: m.earned ? 'Complete' : (Math.min(m.value, m.goal) + ' / ' + m.goal + ' sets')
      });
      (d.monthly.past || []).forEach(function (p) {
        list.push({
          section: 'month', key: 'month:' + p.key, artId: 'month_' + p.key, icon: p.icon, name: p.key, lv: 'gold', pct: 100, pip: '✓',
          title: p.name, sub: 'Earned', desc: p.desc, how: p.how, progress: 'Complete'
        });
      });
    }
    (d.tiers || []).forEach(function (t) {
      var maxed = t.level >= t.maxLevel;
      var pct = badgePct(t.value, t.goal, t.prevGoal, maxed);
      list.push({
        section: 'tier', key: 'tier:' + t.id, artId: t.id, icon: t.icon, name: t.name, lv: badgeLevelTier(t.level, t.maxLevel),
        pct: pct, locked: !t.level, pip: t.level ? String(t.level) : '',
        title: t.name, sub: 'Level ' + t.level + ' / ' + t.maxLevel,
        desc: maxed ? 'Maxed out! 👑' : 'Next: ' + t.desc, how: t.how,
        progress: maxed ? 'MAX' : t.hideNumbers ? (pct + '% to next level') : (Math.min(t.value, t.goal).toLocaleString('en-US') + ' / ' + t.goal.toLocaleString('en-US'))
      });
    });
    (d.singles || []).forEach(function (b) {
      list.push({
        section: 'single', key: 'single:' + b.id, artId: b.id, icon: b.icon, name: b.name, lv: b.earned ? 'gold' : 'none',
        pct: b.earned ? 100 : 0, locked: !b.earned, pip: b.earned ? '✓' : '🔒',
        title: b.name, sub: b.earned ? 'Earned' : 'Locked', desc: b.desc, how: b.how, progress: ''
      });
    });
    return list;
  }

  function badgeDetailHtml(t) {
    if (!t) return '<p class="vocab-ach-detail-hint">Tap a badge to see how to level it up</p>';
    return '<span class="vocab-ach-detail-icon' + (t.locked ? ' is-locked' : '') + '">' + badgeArtHtml(t.artId, t.icon) + '</span>' +
      '<div class="vocab-ach-detail-main">' +
      '<div class="vocab-ach-detail-top"><b>' + escapeHtml(t.title) + '</b><span>' + escapeHtml(t.sub) + '</span></div>' +
      '<p>' + escapeHtml(t.desc) + '</p>' +
      (t.how ? '<p class="vocab-ach-detail-how"><span aria-hidden="true">💡</span>' + escapeHtml(t.how) + '</p>' : '') +
      (t.progress ? '<div class="vocab-ach-detail-bar"><i style="width:' + t.pct + '%"></i></div><small>' + escapeHtml(t.progress) + '</small>' : '') +
      '</div>';
  }

  function renderBadges() {
    var d = badgesState.data;
    if (!d) return;
    var el = ensureBadgesEl();
    if (!el) return;
    var tiles = badgeTiles(d);
    badgesState.tiles = tiles;
    function section(name, title) {
      var sectionTiles = tiles.filter(function (t) { return t.section === name; });
      if (!sectionTiles.length) return '';
      var items = sectionTiles.filter(function (t) { return !t.locked; })
        .concat(sectionTiles.filter(function (t) { return t.locked; }));
      return '<h4 class="vocab-badges-sub">' + title + '</h4>' +
        '<ul class="vocab-ach-grid">' + items.map(badgeTileHtml).join('') + '</ul>';
    }
    var selected = tiles.filter(function (t) { return t.key === badgesState.selected; })[0] || null;
    el.innerHTML =
      '<summary class="vocab-badges-head">' +
      '<span class="vocab-badges-title">🏅 Badges</span>' +
      '<span class="vocab-badges-count">' + (d.earnedCount || 0) + ' / ' + (d.total || 0) + '</span>' +
      '<i class="fa-solid fa-chevron-down vocab-hof-caret" aria-hidden="true"></i>' +
      '</summary>' +
      '<div class="vocab-ach-detail" id="vocabAchDetail">' + badgeDetailHtml(selected) + '</div>' +
      section('month', 'Monthly') +
      section('tier', 'Achievements') +
      section('single', 'Special');
    if (!el.getAttribute('data-wired')) {
      el.setAttribute('data-wired', '1');
      el.addEventListener('click', function (e) {
        var btn = e.target.closest && e.target.closest('.vocab-ach-tile');
        if (!btn) return;
        var key = btn.getAttribute('data-key');
        badgesState.selected = badgesState.selected === key ? '' : key;
        el.querySelectorAll('.vocab-ach-tile').forEach(function (b) {
          b.classList.toggle('is-selected', b.getAttribute('data-key') === badgesState.selected);
        });
        var t = (badgesState.tiles || []).filter(function (x) { return x.key === badgesState.selected; })[0] || null;
        var box = $('vocabAchDetail');
        if (box) box.innerHTML = badgeDetailHtml(t);
      });
    }
  }

  function loadBadges(force) {
    if (badgesState.loading) return;
    if (!force && badgesState.data && Date.now() - badgesState.lastAt < 5 * 60 * 1000) {
      if (!$('vocabBadges')) renderBadges();
      return;
    }
    badgesState.loading = true;
    apiFetch('/api/student/vocab/badges')
      .then(function (res) {
        badgesState.data = res;
        badgesState.lastAt = Date.now();
        renderBadges();
        if (res && res.newBadges && res.newBadges.length) showNewBadges(res.newBadges);
      })
      .catch(function () { /* keep last */ })
      .then(function () { badgesState.loading = false; });
  }

  var badgeFx = { queue: [], showing: false, timer: null };

  function showNewBadges(list) {
    (list || []).forEach(function (b) { if (b) badgeFx.queue.push(b); });
    if (!badgeFx.showing) showNextBadgeFx();
  }

  function showNextBadgeFx() {
    var b = badgeFx.queue.shift();
    if (!b) {
      badgeFx.showing = false;
      return;
    }
    badgeFx.showing = true;
    var left = badgeFx.queue.length;
    var confetti = '';
    var colors = ['#facc15', '#f472b6', '#60a5fa', '#4ade80', '#fb923c', '#a78bfa'];
    for (var i = 0; i < 28; i++) {
      var angle = (i / 28) * 360;
      var dist = 120 + (i % 4) * 38;
      confetti += '<i style="--a:' + angle + 'deg;--d:' + dist + 'px;--c:' + colors[i % colors.length] +
        ';animation-delay:' + (0.35 + (i % 5) * 0.03).toFixed(2) + 's"></i>';
    }
    var title = (b.name || '') + (b.level ? ' · Level ' + b.level : '');
    var kicker = b.monthly ? 'MONTHLY BADGE!' : (b.level > 1 ? 'LEVEL UP!' : 'NEW BADGE!');
    var el = document.createElement('div');
    el.className = 'vocab-badge-fx';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'New badge: ' + title);
    el.innerHTML =
      '<div class="vocab-badge-fx-rays" aria-hidden="true"></div>' +
      '<div class="vocab-badge-fx-card">' +
      '<p class="vocab-badge-fx-kicker">' + kicker + '</p>' +
      '<div class="vocab-badge-fx-medal has-art" data-lv="' + (b.level ? badgeLevelTier(b.level, b.maxLevel || 10) : 'gold') + '">' + badgeArtHtml(b.id, b.icon) +
      (b.level ? '<em class="vocab-badge-fx-lv">Lv.' + b.level + '</em>' : '') +
      '<div class="vocab-badge-fx-confetti" aria-hidden="true">' + confetti + '</div></div>' +
      '<h3 class="vocab-badge-fx-name">' + escapeHtml(title) + '</h3>' +
      '<p class="vocab-badge-fx-desc">' + escapeHtml(b.desc || '') + '</p>' +
      '<div class="vocab-badge-fx-oli">' + oliInlineHtml('cheer') + '</div>' +
      '<p class="vocab-badge-fx-tap">' + (left ? 'Tap for next badge (' + left + ' more)' : 'Tap to continue') + '</p>' +
      '</div>';
    document.body.appendChild(el);
    playSfx('badge');
    setTimeout(function () { playSfx('clear'); }, 380);
    buzz([30, 60, 30]);
    oliReact('cheer', (b.level > 1 ? b.name + ' Level ' + b.level + '! ' : 'You earned ' + (title || 'a badge') + '! ') + (b.icon || '🏅'), 3200);
    var closed = false;
    function close() {
      if (closed) return;
      closed = true;
      if (badgeFx.timer) clearTimeout(badgeFx.timer);
      el.classList.add('is-out');
      setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
        showNextBadgeFx();
      }, 320);
    }
    el.addEventListener('click', close);
    badgeFx.timer = setTimeout(close, 4800);
  }

  /* ---------- Toasts ---------- */
  function showVocabToast(html, cls, ms) {
    var wrap = $('vocabToastStack');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'vocabToastStack';
      wrap.className = 'vocab-toast-stack';
      wrap.setAttribute('role', 'status');
      wrap.setAttribute('aria-live', 'polite');
      document.body.appendChild(wrap);
    }
    var t = document.createElement('div');
    t.className = 'vocab-toast ' + (cls || '');
    t.innerHTML = html;
    wrap.appendChild(t);
    setTimeout(function () {
      t.classList.add('is-out');
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 400);
    }, ms || 3000);
  }

  /* ---------- Streak ---------- */
  function currentStreak() {
    return (state.summary && state.summary.streak) || null;
  }

  function renderStreakChip() {
    var hero = $('vocabTierHero');
    if (!hero) return;
    var chip = $('vocabStreakChip');
    if (!chip) {
      chip = document.createElement('button');
      chip.type = 'button';
      chip.id = 'vocabStreakChip';
      chip.className = 'vocab-streak-chip';
      chip.addEventListener('click', function (e) {
        e.stopPropagation();
        onStreakChipClick();
      });
      chip.addEventListener('keydown', function (e) { e.stopPropagation(); });
      hero.appendChild(chip);
    }
    var s = currentStreak();
    var days = s ? Number(s.streakDays) || 0 : 0;
    chip.classList.toggle('is-done', !!(s && s.doneToday));
    chip.classList.toggle('is-risk', !!(s && s.atRisk && days > 0));
    chip.classList.toggle('is-zero', !days);
    chip.innerHTML =
      '<span class="vocab-streak-flame" aria-hidden="true">🔥</span>' +
      '<span class="vocab-streak-num">' + days + '</span>' +
      (s && s.freezes ? '<span class="vocab-streak-freeze" aria-hidden="true">❄️' + (s.freezes > 1 ? '×' + s.freezes : '') + '</span>' : '');
    chip.setAttribute('aria-label', days + '-day streak' + (s && s.freezes ? ', ' + s.freezes + ' streak freeze' : ''));
  }

  function streakLine() {
    var s = currentStreak();
    var days = s ? Number(s.streakDays) || 0 : 0;
    var frz = s && s.freezes ? ' You have ❄️×' + s.freezes + ' streak freeze.' : '';
    if (!days) return 'Clear a set today to start a 🔥 streak!';
    if (s.doneToday) return '🔥 ' + days + '-day streak! See you tomorrow!' + frz;
    return 'Clear 1 set today to keep your 🔥 ' + days + '-day streak!' + frz;
  }

  function onStreakChipClick() {
    playSfx('pop');
    var s = currentStreak();
    oliReact(s && s.doneToday ? 'cheer' : 'happy', streakLine(), 3600);
  }

  function celebrateSetResult(res) {
    var st = res && res.streak;
    if (st) {
      if (!state.summary) state.summary = {};
      state.summary.streak = st;
      state.summary.streakDays = st.streakDays;
      renderStreakChip();
    }
    if (st && st.extended) {
      setTimeout(function () {
        playSfx('streak');
        var chip = $('vocabStreakChip');
        if (chip) {
          chip.classList.remove('is-bump');
          void chip.offsetWidth;
          chip.classList.add('is-bump');
        }
        oliReact('cheer', '🔥 ' + st.streakDays + '-day streak!', 3000);
        if (st.freezesUsed) {
          showVocabToast('<span class="vocab-toast-icon">❄️</span><span>A streak freeze saved your streak!</span>', 'is-freeze', 3600);
        }
        if (st.freezeEarned) {
          showVocabToast('<span class="vocab-toast-icon">❄️</span><span><strong>Streak freeze earned!</strong><br>It protects your streak if you miss a day.</span>', 'is-freeze', 4200);
        }
      }, 1100);
    }
    if (res && res.newBadges && res.newBadges.length) {
      setTimeout(function () { showNewBadges(res.newBadges); }, 2200);
      badgesState.lastAt = 0;
    }
    hof.week.lastAt = 0;
  }

  /* ---------- Answer feel: sound, haptics, flash ---------- */
  var SFX_MUTE_KEY = 'vocabSfxMuted';
  var sfx = { ctx: null, muted: false, flashTimer: null };
  try { sfx.muted = localStorage.getItem(SFX_MUTE_KEY) === '1'; } catch (e) { /* ignore */ }
  var SFX_NOTES = {
    correct: [[880, 0, 0.12, 'sine', 0.16], [1320, 0.09, 0.22, 'sine', 0.16]],
    wrong: [[230, 0, 0.16, 'square', 0.06], [175, 0.12, 0.26, 'square', 0.06]],
    combo: [[660, 0, 0.1, 'triangle', 0.16], [880, 0.08, 0.1, 'triangle', 0.16], [1100, 0.16, 0.1, 'triangle', 0.16], [1320, 0.24, 0.28, 'triangle', 0.18]],
    clear: [[523, 0, 0.16, 'triangle', 0.18], [659, 0.13, 0.16, 'triangle', 0.18], [784, 0.26, 0.16, 'triangle', 0.18], [1047, 0.39, 0.45, 'triangle', 0.2]],
    fail: [[392, 0, 0.2, 'sine', 0.12], [330, 0.18, 0.2, 'sine', 0.12], [262, 0.36, 0.4, 'sine', 0.12]],
    badge: [[988, 0, 0.12, 'sine', 0.16], [1319, 0.1, 0.32, 'sine', 0.16]],
    streak: [[392, 0, 0.12, 'triangle', 0.18], [523, 0.1, 0.12, 'triangle', 0.18], [784, 0.2, 0.38, 'triangle', 0.2]],
    pop: [[620, 0, 0.07, 'sine', 0.12]],
    know: [[740, 0, 0.08, 'sine', 0.13], [988, 0.07, 0.14, 'sine', 0.13]],
    fuzzy: [[440, 0, 0.1, 'triangle', 0.1], [392, 0.08, 0.14, 'triangle', 0.1]]
  };

  /** iOS: route Web Audio like media so the ring/silent switch doesn't swallow effects. */
  function preferPlaybackAudio() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback';
    } catch (e) { /* unsupported */ }
  }

  function unlockSfxOnce() {
    function unlock() {
      document.removeEventListener('pointerdown', unlock, true);
      document.removeEventListener('keydown', unlock, true);
      preferPlaybackAudio();
      var ctx = sfxCtx();
      if (!ctx) return;
      try {
        if (ctx.state === 'suspended') ctx.resume();
        var src = ctx.createBufferSource();
        src.buffer = ctx.createBuffer(1, 1, 22050);
        src.connect(ctx.destination);
        src.start(0);
      } catch (e) { /* ignore */ }
    }
    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('keydown', unlock, true);
  }
  unlockSfxOnce();

  function sfxCtx() {
    if (sfx.ctx) return sfx.ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { sfx.ctx = new AC(); } catch (e) { return null; }
    return sfx.ctx;
  }

  function playSfx(name) {
    if (sfx.muted) return;
    preferPlaybackAudio();
    var notes = SFX_NOTES[name];
    var ctx = notes && sfxCtx();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended') ctx.resume();
      var now = ctx.currentTime;
      notes.forEach(function (n) {
        var t0 = now + n[1];
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = n[3] || 'sine';
        osc.frequency.setValueAtTime(n[0], t0);
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(n[4] || 0.15, t0 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n[2]);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + n[2] + 0.03);
      });
    } catch (e) { /* audio is best-effort */ }
  }

  function buzz(pattern) {
    if (sfx.muted) return;
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) { /* ignore */ }
  }

  function setSfxMuted(muted) {
    sfx.muted = !!muted;
    try { localStorage.setItem(SFX_MUTE_KEY, sfx.muted ? '1' : '0'); } catch (e) { /* ignore */ }
    var btn = $('vocabSfxToggle');
    if (btn) {
      btn.textContent = sfx.muted ? '🔇' : '🔊';
      btn.setAttribute('aria-pressed', sfx.muted ? 'true' : 'false');
      btn.setAttribute('aria-label', sfx.muted ? 'Sound off' : 'Sound on');
    }
    if (!sfx.muted) playSfx('pop');
  }

  function flashAnswer(correct) {
    var el = $('vocabAnswerFlash');
    if (!el) {
      el = document.createElement('div');
      el.id = 'vocabAnswerFlash';
      el.setAttribute('aria-hidden', 'true');
      document.body.appendChild(el);
    }
    el.className = 'vocab-answer-flash ' + (correct ? 'is-correct' : 'is-wrong');
    el.textContent = correct ? '✓ Correct!' : '✗ Not quite';
    void el.offsetWidth;
    el.classList.add('is-show');
    if (sfx.flashTimer) clearTimeout(sfx.flashTimer);
    sfx.flashTimer = setTimeout(function () { el.classList.remove('is-show'); }, 750);
  }

  function onAnswerFeedback(correct) {
    var kind = oliOnAnswer(correct);
    playSfx(kind);
    buzz(correct ? 15 : [50, 40, 50]);
    flashAnswer(correct);
  }

  /* ---------- Set result stats ---------- */
  function formatDuration(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  function renderSetStatsHtml(res) {
    var promo = (res && (res.promotion || res.rating)) || {};
    var delta = promo.delta != null ? promo.delta : promo.scoreDelta;
    var cards = [];
    if (delta != null && !isNaN(Number(delta))) {
      var d = Math.round(Number(delta) * 10) / 10;
      cards.push({ cls: 'xp', icon: '⚡', value: (d > 0 ? '+' : '') + d, label: 'XP' });
    }
    if (res && res.score != null) {
      cards.push({ cls: 'acc', icon: '🎯', value: Math.round(Number(res.score)) + '%', label: 'Accuracy' });
    }
    cards.push({ cls: 'combo', icon: '🔥', value: String(oli.maxCombo || 0), label: 'Best combo' });
    if (quest.setStartedAt) {
      cards.push({ cls: 'time', icon: '⏱️', value: formatDuration(Date.now() - quest.setStartedAt), label: 'Time' });
    }
    if (res && res.streak && res.streak.extended) {
      cards.push({ cls: 'streak', icon: '📅', value: String(res.streak.streakDays), label: 'Day streak' });
    }
    return '<div class="vocab-set-stats">' + cards.map(function (c, i) {
      return '<div class="vocab-set-stat is-' + c.cls + '" style="animation-delay:' + (0.12 + i * 0.12).toFixed(2) + 's">' +
        '<span class="vocab-set-stat-icon">' + c.icon + '</span>' +
        '<span class="vocab-set-stat-value">' + escapeHtml(c.value) + '</span>' +
        '<span class="vocab-set-stat-label">' + c.label + '</span></div>';
    }).join('') + '</div>';
  }

  function ensureTierLadderEl() {
    var el = $('vocabTierLadder');
    if (el) return el;
    var hero = $('vocabTierHero');
    if (!hero || !hero.parentNode) return null;
    el = document.createElement('div');
    el.id = 'vocabTierLadder';
    el.className = 'vocab-tier-ladder hidden';
    el.setAttribute('hidden', '');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Vocab tier ladder');
    hero.insertAdjacentElement('afterend', el);
    return el;
  }

  function renderTierLadder(currentTierName) {
    var el = ensureTierLadderEl();
    if (!el) return;
    var current = String(currentTierName || '').trim();
    var ladder = visibleTierLadder();
    var secretAbove = hasSecretTierAbove();
    var currentIdx = ladder.findIndex(function (name) {
      return name.toLowerCase() === current.toLowerCase();
    });
    el.innerHTML =
      '<div class="vocab-tier-ladder-head">' +
      '<strong>Tier ladder</strong>' +
      '<span>Rookie → ' + (secretAbove ? '???' : ladder[ladder.length - 1]) + '</span>' +
      '<button type="button" class="vocab-tier-ladder-close" id="vocabTierLadderClose" aria-label="Close">' +
      '<i class="fa-solid fa-xmark"></i></button>' +
      '</div>' +
      '<ol class="vocab-tier-ladder-list">' +
      ladder.map(function (name, i) {
        var badge = TIER_BADGES[name];
        var isYou = currentIdx >= 0 && i === currentIdx;
        var isBelow = currentIdx >= 0 && i < currentIdx;
        var isNext = currentIdx >= 0 && i === currentIdx + 1;
        var isAbove = currentIdx >= 0 && i > currentIdx + 1;
        var status = isYou ? 'you' : (isBelow ? 'cleared' : (isNext ? 'next' : (isAbove ? 'locked' : '')));
        var meta = isYou ? 'You are here' : (isBelow ? 'Cleared' : (isNext ? 'Next' : ''));
        var displayName = isYou ? (currentTierLabel() || name) : name;
        return (
          '<li class="vocab-tier-ladder-row ' + badge.className +
          (status ? ' is-' + status : '') + '">' +
          '<span class="vocab-tier-ladder-mark" aria-hidden="true">' +
          '<i class="fa-solid ' + badge.icon + '"></i></span>' +
          '<span class="vocab-tier-ladder-name">' + displayName + '</span>' +
          '<span class="vocab-tier-ladder-meta">' + meta + '</span></li>'
        );
      }).join('') +
      (secretAbove
        ? '<li class="vocab-tier-ladder-row tier-secret is-next">' +
          '<span class="vocab-tier-ladder-mark" aria-hidden="true"><i class="fa-solid fa-lock"></i></span>' +
          '<span class="vocab-tier-ladder-name">???</span>' +
          '<span class="vocab-tier-ladder-meta">Next · Hidden</span></li>'
        : '') +
      '</ol>';
    var closeBtn = $('vocabTierLadderClose');
    if (closeBtn) {
      closeBtn.onclick = function (e) {
        e.stopPropagation();
        setTierLadderOpen(false);
      };
    }
  }

  function isTierLadderOpen() {
    var el = $('vocabTierLadder');
    return !!(el && !el.classList.contains('hidden'));
  }

  function setTierLadderOpen(open) {
    var el = ensureTierLadderEl();
    var hero = $('vocabTierHero');
    if (!el) return;
    if (open) {
      var tierName = (state.placement && state.placement.tier && state.placement.tier.name) || '';
      renderTierLadder(tierName);
      el.classList.remove('hidden');
      el.removeAttribute('hidden');
      if (hero) hero.setAttribute('aria-expanded', 'true');
      var you = el.querySelector('.vocab-tier-ladder-row.is-you');
      if (you) {
        // Scroll only the ladder panel — scrollIntoView would move the whole page.
        setTimeout(function () {
          try {
            var y = you.offsetTop - (el.clientHeight / 2) + (you.offsetHeight / 2);
            el.scrollTop = Math.max(0, y);
          } catch (e) { /* ignore */ }
        }, 40);
      }
    } else {
      el.classList.add('hidden');
      el.setAttribute('hidden', '');
      if (hero) hero.setAttribute('aria-expanded', 'false');
    }
  }

  function toggleTierLadder() {
    var hero = $('vocabTierHero');
    if (!hero || hero.getAttribute('aria-disabled') === 'true') return;
    var tierName = (state.placement && state.placement.tier && state.placement.tier.name) || '';
    if (!tierName) return;
    setTierLadderOpen(!isTierLadderOpen());
  }

  function renderPromotionBar(summary) {
    var wrap = $('vocabMasteryWrap');
    if (!wrap) {
      var hero = $('vocabTierHero');
      if (!hero || !hero.parentNode) return;
      wrap = document.createElement('div');
      wrap.id = 'vocabMasteryWrap';
      wrap.className = 'vocab-mastery-wrap';
      hero.insertAdjacentElement('afterend', wrap);
    }
    if (!summary || !state.placementDone) {
      wrap.innerHTML = '';
      wrap.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    var score = Math.max(0, Number(summary.promotionScore) || 0);
    var max = Math.max(1, Number(summary.promotionScoreMax) || 400);
    var pct = Math.min(100, Math.max(0, Number(summary.promotionPercent) || Math.round((score / max) * 1000) / 10));
    var left = Math.max(0, Math.round((max - score) * 10) / 10);
    var shield = Math.max(0, Math.round(Number(summary.shieldCount != null ? summary.shieldCount : state.shieldCount) || 0));
    var testStatus = String(summary.promotionTestStatus || state.promotionTestStatus || 'LOCKED').toUpperCase();
    var testOpen = testStatus === 'AVAILABLE' || testStatus === 'IN_PROGRESS';
    var nextTier = publicNextTierName(summary.nextTierName || state.nextTierName) || 'next tier';
    var mastery = summary.mastery || state.mastery;
    var masteryLine = (mastery && mastery.tierWords)
      ? ('Bank mastery: ' + mastery.mastered + ' / ' + mastery.tierWords + ' (' + (mastery.percent || 0) + '%) — kept even if demoted.')
      : '';
    var tierNameNow = (state.placement && state.placement.tier && state.placement.tier.name) ||
      (summary.tierName || '');
    var autoXpTier = tierNameNow === 'Legend' || isHiddenTierName(tierNameNow);
    var statusLine = testOpen
      ? (' · <strong class="vocab-promo-ready">Promotion Test ready</strong> → ' + escapeHtml(nextTier))
      : (autoXpTier
        ? (left > 0
          ? ' · <strong>' + left + '</strong> XP to next rank'
          : (hasUnlockedHiddenTiers()
            ? ' · Peak of this tier'
            : ' · Keep climbing…'))
        : (left > 0
          ? ' · <strong>' + left + '</strong> to Promotion Test'
          : ' · Ready for Promotion Test!'));
    var sk = summary.skillTier || (state.summary && state.summary.skillTier) || null;
    if (sk && !autoXpTier) {
      var floorGap = sk.average - (sk.unlockAt - 1);
      var danger = floorGap < 0;
      var barPct = danger
        ? Math.min(100, Math.round((-floorGap / 0.5) * 100))
        : Math.min(100, Math.round(floorGap * 100));
      var cooldown = Math.max(0, Number(summary.promoCooldownSets != null ? summary.promoCooldownSets : (state.summary && state.summary.promoCooldownSets)) || 0);
      var skillHint;
      if (sk.belowLine && sk.demoteArmed) {
        skillHint = shield > 0
          ? 'Level ' + sk.average.toFixed(2) + ' is under ' + sk.demoteBelow.toFixed(2) + '. Your shield is holding this tier for now.'
          : 'Level ' + sk.average.toFixed(2) + ' is under ' + sk.demoteBelow.toFixed(2) +
            '. If you finish today under that line, your tier drops at midnight.';
      } else if (sk.belowLine) {
        skillHint = 'Level ' + sk.average.toFixed(2) + ' is under ' + sk.demoteBelow.toFixed(2) +
          '. Your tier stays unless tomorrow ends under the line too.';
      } else if (danger) {
        skillHint = 'Level ' + sk.average.toFixed(2) + '. ' + escapeHtml(tierNameNow || 'This tier') +
          ' holds. The drop line is ' + sk.demoteBelow.toFixed(2) + '.';
      } else if (cooldown > 0 && sk.average >= sk.unlockAt) {
        skillHint = 'Promotion Test opens again after ' + cooldown + ' more set' + (cooldown === 1 ? '' : 's') + '.';
      } else {
        skillHint = 'Words and Reading levels rise with accuracy. Your tier is their average: reach ' +
          sk.unlockAt.toFixed(2) + ' to open the Promotion Test.';
      }
      wrap.innerHTML =
        '<div class="vocab-mastery-label">' +
        ebImg('vocab-set', 'eb-img-xs') + 'Words <strong>' + sk.vocabLevel.toFixed(2) + '</strong> · ' + ebImg('reading-set', 'eb-img-xs') + 'Reading <strong>' + sk.readingLevel.toFixed(2) + '</strong>' +
        ' · Level <strong>' + sk.average.toFixed(2) + '</strong>' +
        (testOpen ? ' · <strong class="vocab-promo-ready">Promotion Test ready</strong> → ' + escapeHtml(nextTier) : '') +
        (shield > 0 ? ' · Shield: ' + shield + ' set' + (shield === 1 ? '' : 's') : '') +
        '</div>' +
        '<div class="vocab-progress vocab-mastery-bar' + (danger ? ' is-danger' : '') + '"><span style="width:' + barPct + '%"></span></div>' +
        (testOpen
          ? '<div class="vocab-actions" style="margin-top:0.55rem;">' +
            '<button type="button" class="vocab-btn vocab-promo-challenge-btn" id="vocabPromoStartBtn">' +
            '🔥 Start Tier Up Challenge</button></div>'
          : '') +
        '<p class="vocab-mastery-hint">' + skillHint + '</p>' +
        (masteryLine ? '<p class="vocab-mastery-hint">' + escapeHtml(masteryLine) + '</p>' : '') +
        renderWeeklyDungeonPanelHtml(summary.weeklyDungeon || state.weeklyDungeon);
      var skStart = $('vocabPromoStartBtn');
      if (skStart) skStart.addEventListener('click', function () { beginPromotionTestFlow(); });
      bindWeeklyDungeonPanel();
      return;
    }
    wrap.innerHTML =
      '<div class="vocab-mastery-label">' +
      'Promotion score · <strong>' + score + ' / ' + max + '</strong> (' + pct + '%)' +
      statusLine +
      (shield > 0 ? ' · Shield: ' + shield + ' set' + (shield === 1 ? '' : 's') : '') +
      '</div>' +
      '<div class="vocab-progress vocab-mastery-bar"><span style="width:' + Math.min(100, Math.round((score / max) * 100)) + '%"></span></div>' +
      (testOpen
        ? '<div class="vocab-actions" style="margin-top:0.55rem;">' +
          '<button type="button" class="vocab-btn vocab-promo-challenge-btn" id="vocabPromoStartBtn">' +
          '🔥 Start Tier Up Challenge</button></div>'
        : '') +
      (summary.decayWarning || summary.decay_warning
        ? '<p class="vocab-mastery-hint" style="color:#b45309;">Rank decay active — study today to stop losing promotion points.</p>'
        : (autoXpTier
          ? '<p class="vocab-mastery-hint">Keep stacking XP — ranks beyond Legend unlock on their own.</p>'
          : '<p class="vocab-mastery-hint">Hit 400 to unlock the Promotion Test (BO3 · 10Q rounds). Score &lt; 0 without a shield demotes (re-entry 390).</p>')) +
      (masteryLine ? '<p class="vocab-mastery-hint">' + escapeHtml(masteryLine) + '</p>' : '') +
      renderWeeklyDungeonPanelHtml(summary.weeklyDungeon || state.weeklyDungeon);
    var startBtn = $('vocabPromoStartBtn');
    if (startBtn) {
      startBtn.addEventListener('click', function () {
        beginPromotionTestFlow();
      });
    }
    bindWeeklyDungeonPanel();
  }

  function renderWeeklyDungeonPanelHtml(weekly) {
    weekly = weekly || {};
    var xp = Math.max(0, Number(weekly.weeklyXp) || 0);
    var need = Math.max(1, Number(weekly.weeklyXpUnlockAt) || 150);
    var words = Math.max(0, Number(weekly.weeklyLearnedWordsCount) || 0);
    var pct = Math.min(100, Math.round((xp / need) * 100));
    var unlocked = !!weekly.dungeonUnlocked;
    var isSunday = !!weekly.isSunday;
    var stage = Math.max(0, Number(weekly.dungeonStageProgress) || 0);
    var cleared = !!weekly.dungeonCleared || stage >= 5;
    var html = '<div class="vocab-weekly-dungeon" id="vocabWeeklyDungeon">';
    html += '<div class="vocab-weekly-dungeon-label">Sunday Bonus Dollar Dungeon · Weekly XP <strong>' + xp + ' / ' + need + '</strong></div>';
    html += '<div class="vocab-progress vocab-weekly-bar"><span style="width:' + pct + '%"></span></div>';
    if (!unlocked) {
      html += '<p class="vocab-mastery-hint">Earn ' + need + ' weekly XP to unlock the Sunday Dollar Dungeon. (Now ' + xp + '/' + need + ' · ' + words + ' words this week)</p>';
    } else if (!isSunday) {
      html += '<p class="vocab-mastery-hint">Unlocked! The 5-stage review dungeon opens on Sunday.</p>';
    } else if (cleared) {
      html += '<p class="vocab-mastery-hint">Dungeon ALL CLEAR this week — see you next week.</p>';
    } else {
      html += '<div class="vocab-actions" style="margin-top:0.55rem;">' +
        '<button type="button" class="vocab-btn vocab-dungeon-btn" id="vocabDungeonStartBtn">' +
        'Dollar Dungeon Stage ' + (stage + 1) + ' / 5</button></div>';
    }
    html += '</div>';
    return html;
  }

  function bindWeeklyDungeonPanel() {
    var btn = $('vocabDungeonStartBtn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      beginDungeonStage();
    });
  }

  /** @deprecated Use renderPromotionBar */
  function renderMasteryBar(mastery) {
    renderPromotionBar(mastery && mastery.promotionScore != null ? mastery : {
      promotionScore: state.promotionScore,
      promotionScoreMax: state.promotionScoreMax,
      promotionPercent: state.promotionPercent,
      shieldCount: state.shieldCount,
      decayWarning: state.decayWarning,
      mastery: mastery || state.mastery
    });
  }

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function pickDistractors(correctWord, pool, n) {
    var others = (pool || []).filter(function (w) {
      return String(w.word_id || w.word) !== String(correctWord.word_id || correctWord.word);
    });
    return shuffle(others).slice(0, n);
  }

  function wordDef(w) {
    if (!w) return '';
    var L = w.levels || {};
    var basic = L.basic || {};
    return String(w.simple_definition || basic.intuitive_definition || '').trim();
  }

  function wordKo(w) {
    return w ? String(w.korean_meaning || '').trim() : '';
  }

  function wordLabel(w) {
    return w ? String(w.word || '').trim() : '';
  }

  var _vocabSpeakVoice = null;
  var _vocabSpeakVoiceTried = false;
  var _vocabAudioEl = null;
  var _pronounceCache = new Map(); // normalized word -> blob URL
  var _pronounceInflight = new Map(); // normalized word -> Promise
  var _pronounceAbort = null;

  function normalizeSpeakWord(text) {
    return String(text || '').trim().toLowerCase().replace(/[^a-z0-9'\- ]/g, '').slice(0, 64);
  }

  function pronounceApiUrl(word) {
    return '/api/student/vocab/pronounce?word=' + encodeURIComponent(word);
  }

  function authHeadersForPronounce() {
    var headers = {};
    try {
      if (root.SaltApp && typeof root.SaltApp.getToken === 'function') {
        var saltTok = root.SaltApp.getToken('student');
        if (saltTok) headers.Authorization = 'Bearer ' + saltTok;
      }
      if (!headers.Authorization) {
        var tok = localStorage.getItem('mrpark_student_token') || '';
        if (tok) headers.Authorization = 'Bearer ' + tok;
      }
    } catch (e) { /* ignore */ }
    return headers;
  }

  function prefetchPronunciation(text) {
    var word = normalizeSpeakWord(text);
    if (!word || _pronounceCache.has(word) || typeof fetch !== 'function') {
      return _pronounceInflight.get(word) || Promise.resolve();
    }
    if (_pronounceInflight.has(word)) return _pronounceInflight.get(word);
    var p = fetch(pronounceApiUrl(word), {
      credentials: 'same-origin',
      headers: authHeadersForPronounce()
    }).then(function (res) {
      if (!res.ok) throw new Error('audio fetch ' + res.status);
      return res.blob();
    }).then(function (blob) {
      if (!blob || !blob.size) throw new Error('empty audio');
      var old = _pronounceCache.get(word);
      if (old) {
        try { URL.revokeObjectURL(old); } catch (e) { /* ignore */ }
      }
      var url = URL.createObjectURL(blob);
      _pronounceCache.set(word, url);
      return url;
    }).catch(function () {
      return null;
    }).finally(function () {
      _pronounceInflight.delete(word);
    });
    _pronounceInflight.set(word, p);
    return p;
  }

  function prefetchPronunciationWords(words) {
    var seen = {};
    (words || []).forEach(function (w) {
      var label = typeof w === 'string' ? w : wordLabel(w);
      var key = normalizeSpeakWord(label);
      if (!key || seen[key]) return;
      seen[key] = true;
      prefetchPronunciation(label);
    });
  }

  function renderQuestSubmitting(message) {
    var box = $('vocabQuestBody');
    if (!box) return;
    quest.phase = 'submitting';
    oliThinkIfIdle();
    box.innerHTML =
      '<div class="vocab-submitting" role="status" aria-live="polite">' +
      '<div class="vocab-submitting-spinner" aria-hidden="true"></div>' +
      '<p class="vocab-submitting-title">' + escapeHtml(message || 'Scoring your set…') + '</p>' +
      '<p class="vocab-submitting-sub">Hang tight — updating your score and rewards.</p>' +
      '</div>';
  }

  function pickEnglishVoice() {
    if (!window.speechSynthesis) return null;
    var voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return null;
    var prefer = [/^en-US$/i, /^en-GB$/i, /^en-/i];
    var namePrefer = /Google US English|Samantha|Karen|Daniel|Microsoft (Aria|Jenny|Guy)|English/i;
    var i;
    var v;
    for (i = 0; i < voices.length; i++) {
      v = voices[i];
      if (/^en(-|$)/i.test(v.lang) && namePrefer.test(v.name)) return v;
    }
    for (i = 0; i < prefer.length; i++) {
      for (var j = 0; j < voices.length; j++) {
        if (prefer[i].test(voices[j].lang)) return voices[j];
      }
    }
    return null;
  }

  function ensureSpeakVoice() {
    if (_vocabSpeakVoice || _vocabSpeakVoiceTried) return _vocabSpeakVoice;
    _vocabSpeakVoice = pickEnglishVoice();
    if (_vocabSpeakVoice) _vocabSpeakVoiceTried = true;
    return _vocabSpeakVoice;
  }

  if (typeof window !== 'undefined' && window.speechSynthesis) {
    window.speechSynthesis.addEventListener('voiceschanged', function () {
      _vocabSpeakVoiceTried = false;
      _vocabSpeakVoice = pickEnglishVoice();
      if (_vocabSpeakVoice) _vocabSpeakVoiceTried = true;
    });
  }

  function stopVocabSpeech() {
    try {
      if (_pronounceAbort) {
        try { _pronounceAbort.abort(); } catch (e) { /* ignore */ }
        _pronounceAbort = null;
      }
    } catch (e) { /* ignore */ }
    try {
      if (window.speechSynthesis) window.speechSynthesis.cancel();
    } catch (e) { /* ignore */ }
    try {
      if (_vocabAudioEl) {
        _vocabAudioEl.pause();
        _vocabAudioEl.removeAttribute('src');
        _vocabAudioEl.load();
      }
    } catch (e) { /* ignore */ }
  }

  function setSpeakBtnState(btn, state) {
    if (!btn) return;
    btn.classList.remove('is-speaking', 'is-loading');
    if (state === 'speaking') btn.classList.add('is-speaking');
    else if (state === 'loading') btn.classList.add('is-loading');
  }

  function playPronunciationBlobUrl(url, btn) {
    return new Promise(function (resolve, reject) {
      try {
        if (!_vocabAudioEl) _vocabAudioEl = new Audio();
        _vocabAudioEl.volume = 1;
        _vocabAudioEl.onended = function () {
          setSpeakBtnState(btn, null);
          resolve(true);
        };
        _vocabAudioEl.onerror = function () {
          setSpeakBtnState(btn, null);
          reject(new Error('audio play failed'));
        };
        setSpeakBtnState(btn, 'speaking');
        _vocabAudioEl.src = url;
        var p = _vocabAudioEl.play();
        if (p && typeof p.catch === 'function') p.catch(reject);
      } catch (e) {
        reject(e);
      }
    });
  }

  function fetchPronunciationBlobUrl(word) {
    var key = normalizeSpeakWord(word);
    if (!key) return Promise.reject(new Error('empty word'));
    if (_pronounceCache.has(key)) return Promise.resolve(_pronounceCache.get(key));
    if (_pronounceInflight.has(key)) {
      return _pronounceInflight.get(key).then(function (url) {
        if (!url) throw new Error('prefetch failed');
        return url;
      });
    }
    if (_pronounceAbort) {
      try { _pronounceAbort.abort(); } catch (e) { /* ignore */ }
    }
    _pronounceAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var p = fetch(pronounceApiUrl(word), {
      credentials: 'same-origin',
      headers: authHeadersForPronounce(),
      signal: _pronounceAbort ? _pronounceAbort.signal : undefined
    }).then(function (res) {
      if (!res.ok) throw new Error('audio fetch ' + res.status);
      return res.blob();
    }).then(function (blob) {
      if (!blob || !blob.size) throw new Error('empty audio');
      var old = _pronounceCache.get(key);
      if (old) {
        try { URL.revokeObjectURL(old); } catch (e) { /* ignore */ }
      }
      var url = URL.createObjectURL(blob);
      _pronounceCache.set(key, url);
      return url;
    }).finally(function () {
      _pronounceInflight.delete(key);
      _pronounceAbort = null;
    });
    _pronounceInflight.set(key, p);
    return p;
  }

  function speakWithBrowserTts(word, btn) {
    if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== 'function') {
      if (btn) {
        btn.classList.add('is-unsupported');
        btn.title = 'Speech not supported on this device';
      }
      return;
    }
    try {
      var utter = new window.SpeechSynthesisUtterance(word);
      utter.lang = 'en-US';
      utter.rate = 0.9;
      utter.pitch = 1;
      utter.volume = 1;
      var voice = ensureSpeakVoice();
      if (voice) {
        utter.voice = voice;
        if (voice.lang) utter.lang = voice.lang;
      }
      setSpeakBtnState(btn, 'speaking');
      utter.onend = function () { setSpeakBtnState(btn, null); };
      utter.onerror = function () { setSpeakBtnState(btn, null); };
      window.speechSynthesis.speak(utter);
      try {
        window.setTimeout(function () {
          try { window.speechSynthesis.resume(); } catch (e) { /* ignore */ }
        }, 40);
      } catch (e) { /* ignore */ }
    } catch (e) {
      setSpeakBtnState(btn, null);
      console.warn('[vocab] speakWord TTS failed', e);
    }
  }

  /** Cached proxy audio; TTS only as fallback. */
  function speakWord(text, btn) {
    var word = String(text || '').trim();
    if (!word) return;
    stopVocabSpeech();
    var cached = _pronounceCache.get(normalizeSpeakWord(word));
    if (cached) {
      playPronunciationBlobUrl(cached, btn).catch(function () {
        speakWithBrowserTts(word, btn);
      });
      return;
    }
    setSpeakBtnState(btn, 'loading');
    fetchPronunciationBlobUrl(word).then(function (url) {
      return playPronunciationBlobUrl(url, btn);
    }).catch(function (err) {
      console.warn('[vocab] pronounce failed, falling back to TTS', err && err.message);
      speakWithBrowserTts(word, btn);
    });
  }

  function speakButtonHtml(wordText) {
    var w = String(wordText || '').trim();
    if (!w) return '';
    return '<button type="button" class="vocab-speak-btn" data-speak="' +
      escapeHtml(w) + '" aria-label="Hear pronunciation of ' + escapeHtml(w) +
      '" title="Hear pronunciation"><i class="fa-solid fa-volume-high" aria-hidden="true"></i></button>';
  }

  function bindSpeakButtons(root) {
    if (!root) return;
    root.querySelectorAll('.vocab-speak-btn[data-speak]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        speakWord(btn.getAttribute('data-speak') || '', btn);
      });
    });
  }

  function clozePromptFor(word) {
    function escapeRegExp(s) {
      return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    function wordFormRegex(w) {
      var lower = String(w || '').trim().toLowerCase();
      if (!lower) return null;
      var forms = {};
      function add(f) { if (f) forms[f] = true; }
      add(lower);
      add(lower + 's');
      add(lower + 'es');
      add(lower + 'ed');
      add(lower + 'd');
      add(lower + 'ing');
      add(lower + 'er');
      add(lower + 'est');
      add(lower + 'ly');
      if (lower.endsWith('y') && lower.length > 1 && !/[aeiou]y$/.test(lower)) {
        add(lower.slice(0, -1) + 'ies');
        add(lower.slice(0, -1) + 'ied');
        add(lower.slice(0, -1) + 'ier');
        add(lower.slice(0, -1) + 'iest');
        add(lower.slice(0, -1) + 'ily');
      }
      if (lower.endsWith('e') && lower.length > 1) {
        add(lower.slice(0, -1) + 'ing');
      }
      if (/[aeiou][bcdfghjklmnpqrstvwxyz]$/.test(lower) && lower.length <= 6) {
        var last = lower.charAt(lower.length - 1);
        add(lower + last + 'ing');
        add(lower + last + 'ed');
      }
      var alts = Object.keys(forms).sort(function (a, b) { return b.length - a.length; }).map(escapeRegExp);
      return new RegExp('\\b(?:' + alts.join('|') + ')\\b', 'gi');
    }
    function blankText(text, w) {
      var raw = String(text || '').trim().replace(/^\s*Fill the blank:\s*/i, '').trim();
      if (!raw) return { prompt: 'Choose the word that fits: ______', leaked: false };
      var re = wordFormRegex(w);
      if (!re) return { prompt: raw, leaked: true };
      var prompt = raw.replace(re, '______').replace(/(?:______)(\s*______)+/g, '______');
      var leaked = wordFormRegex(w).test(prompt);
      return { prompt: prompt, leaked: leaked };
    }
    var w = wordLabel(word);
    var cloze = String(word.cloze_question || '').trim();
    if (cloze) {
      var fromCloze = blankText(cloze, w);
      if (!fromCloze.leaked && fromCloze.prompt.indexOf('______') >= 0) return fromCloze.prompt;
    }
    var example = String(word.example_sentence || '').trim();
    if (!example) {
      var L = word.levels || {};
      var mid = L.intermediate || {};
      example = (mid.examples && mid.examples[0]) || '';
    }
    if (example) {
      var fromEx = blankText(example, w);
      if (!fromEx.leaked && fromEx.prompt.indexOf('______') >= 0) return fromEx.prompt;
    }
    return null;
  }

  function uniqueChoices(correct, wrongs, need) {
    need = need || 4;
    var out = [];
    var seen = {};
    function add(v) {
      var s = String(v == null ? '' : v).trim();
      if (!s || seen[s]) return;
      seen[s] = true;
      out.push(s);
    }
    add(correct);
    (wrongs || []).forEach(add);
    return out.slice(0, need);
  }

  function quizTypeLabel(type) {
    if (type === 'meaning') return 'Meaning';
    if (type === 'sentence' || type === 'cloze') return 'Sentence';
    if (type === 'whichWord' || type === 'spelling') return 'Spelling';
    if (type === 'synonym') return 'Synonym';
    if (type === 'antonym') return 'Antonym';
    if (type === 'secondaryMeaning') return 'Other meaning';
    if (type === 'senseCloze') return 'Sense cloze';
    if (type === 'ox') return 'O / X Speed';
    if (type === 'match') return 'Match';
    if (type === 'SPELLING_BUILD' || type === 'spellingBuild') return 'Spelling Build';
    if (type === 'SENTENCE_CLOZE' || type === 'sentenceCloze') return 'Sentence Cloze';
    return 'Question';
  }

  /** Offline mirror of server placementTypeWeights + pickWeightedPlacementType */
  function localPlacementTypeWeights(abilityGrade) {
    var ability = Number(abilityGrade);
    if (!Number.isFinite(ability)) ability = 4;
    if (ability < 5) return { meaning: 50, sentence: 30, whichWord: 20 };
    if (ability < 8) {
      return { synonym: 20, antonym: 20, whichWord: 30, sentence: 20, meaning: 10 };
    }
    return {
      synonym: 20, antonym: 20, secondaryMeaning: 20, senseCloze: 20, whichWord: 20
    };
  }

  function localPickPlacementType(abilityGrade) {
    var weights = localPlacementTypeWeights(abilityGrade);
    var entries = Object.keys(weights).map(function (k) {
      return { type: k, w: Math.max(0, Number(weights[k]) || 0) };
    }).filter(function (e) { return e.w > 0; });
    var total = entries.reduce(function (s, e) { return s + e.w; }, 0);
    if (!total) return 'meaning';
    var r = Math.random() * total;
    for (var i = 0; i < entries.length; i++) {
      r -= entries[i].w;
      if (r <= 0) return entries[i].type;
    }
    return entries[entries.length - 1].type;
  }

  function buildQuestion(targetGrade, qIndex) {
    var pack = data();
    if (!pack) return null;
    var band = pack.wordsInGrade(targetGrade, 1);
    if (band.length < 4) band = pack.sortedWords();
    var pool = band.length >= 4 ? band : pack.WORDS;
    var word = pack.findNearestGrade(targetGrade);
    if (band.length) {
      word = band[Math.floor(Math.random() * band.length)];
    }
    // Offline fallback — mirror server ability-band type mix (no forced hard Qs).
    var abilityHint = Number(targetGrade) || 4;
    var type = localPickPlacementType(abilityHint);

    var choices = [];
    var prompt = '';
    var correct = '';
    var distractors = pickDistractors(word, pool, 3);
    var syns = Array.isArray(word.synonyms) ? word.synonyms : [];
    var ants = Array.isArray(word.antonyms) ? word.antonyms : [];
    var firstSyn = syns.map(String).map(function (s) { return s.trim(); }).filter(Boolean)[0] || '';
    var firstAnt = ants.map(String).map(function (s) { return s.trim(); }).filter(Boolean)[0] || '';
    var secondary = String(word.secondary_definition || word.secondaryDefinition || '').trim();

    if (type === 'synonym' && firstSyn) {
      prompt = 'Which word is closest in meaning to “' + word.word + '”?';
      correct = firstSyn;
      choices = uniqueChoices(correct, distractors.map(wordLabel));
    } else if (type === 'antonym' && firstAnt) {
      prompt = 'Which word is the opposite of “' + word.word + '”?';
      correct = firstAnt;
      choices = uniqueChoices(correct, distractors.map(wordLabel).concat(firstSyn ? [firstSyn] : []));
    } else if (type === 'secondaryMeaning' && secondary) {
      var primaryDef = wordDef(word);
      if (primaryDef) {
        prompt = 'One meaning of “' + word.word + '” is:\n' + primaryDef +
          '\n\nWhich is ALSO a meaning?';
      } else {
        prompt = 'Which is another common meaning of “' + word.word + '”?';
      }
      correct = secondary;
      // Primary is shown in the stem — distractors are other words' defs only.
      choices = uniqueChoices(correct, distractors.map(wordDef));
    } else if (type === 'senseCloze' && (word.secondary_cloze || word.secondaryCloze || word.secondary_example)) {
      prompt = 'Choose the word that fits this sentence:\n' +
        String(word.secondary_cloze || word.secondaryCloze || clozePromptFor(word) || '______');
      correct = wordLabel(word);
      choices = uniqueChoices(correct, distractors.map(wordLabel));
      type = 'senseCloze';
    } else if (type === 'sentence' || type === 'senseCloze') {
      var cloze = clozePromptFor(word);
      if (!cloze) {
        type = 'meaning';
        prompt = 'What does “' + word.word + '” mean?';
        correct = wordDef(word) || word.word;
        choices = uniqueChoices(correct, distractors.map(wordDef));
      } else {
        type = 'sentence';
        prompt = cloze;
        correct = wordLabel(word);
        choices = uniqueChoices(correct, distractors.map(wordLabel));
      }
    } else if (type === 'whichWord') {
      var def = wordDef(word) || word.word;
      var ko = wordKo(word);
      prompt = ko
        ? ('Which word means this?\n' + ko + '\n(' + def + ')')
        : ('Which word means “' + def + '”?');
      correct = wordLabel(word);
      choices = uniqueChoices(correct, distractors.map(wordLabel));
    } else {
      type = 'meaning';
      prompt = 'What does “' + word.word + '” mean?';
      correct = wordDef(word) || word.word;
      choices = uniqueChoices(correct, distractors.map(wordDef));
    }

    while (choices.length < 4) {
      var filler = pack.WORDS[Math.floor(Math.random() * pack.WORDS.length)];
      var text = (type === 'meaning' || type === 'secondaryMeaning') ? wordDef(filler) : wordLabel(filler);
      if (text && choices.indexOf(text) < 0) choices.push(text);
      else break;
    }

    return {
      type: type,
      word: word,
      prompt: prompt,
      correct: correct,
      choices: shuffle(choices.slice(0, 4)),
      frequencyLevel: word.grade_level
    };
  }

  function stepSizeForQuestion(questionNumber) {
    var n = Math.max(1, Math.round(Number(questionNumber) || 1));
    if (n <= 4) return 1.2;
    if (n <= 10) return 0.6;
    return 0.25;
  }

  function populationStdDev(values) {
    var arr = (values || []).map(Number).filter(function (n) { return Number.isFinite(n); });
    if (arr.length < 2) return Infinity;
    var mean = arr.reduce(function (s, x) { return s + x; }, 0) / arr.length;
    var variance = arr.reduce(function (s, x) {
      var d = x - mean;
      return s + d * d;
    }, 0) / arr.length;
    return Math.sqrt(variance);
  }

  function localShouldStopPlacement(abilityTrail) {
    var n = Array.isArray(abilityTrail) ? abilityTrail.length : 0;
    if (n >= PLACEMENT_MAX) return true;
    if (n < PLACEMENT_MIN) return false;
    var window = abilityTrail.slice(-PLACEMENT_STABLE_WINDOW);
    if (window.length < PLACEMENT_STABLE_WINDOW) return false;
    return populationStdDev(window) <= PLACEMENT_STABLE_SD;
  }

  function localUpdateAbilityDetailed(abilityGrade, item) {
    var prev = Math.max(0.5, Math.min(12.5, Number(abilityGrade) || 4));
    var correct = !!(item && item.correct);
    var itemGrade = Number(item && (item.frequencyLevel != null ? item.frequencyLevel : item.targetGrade));
    var qNum = item && item.questionNumber != null
      ? Math.max(1, Math.round(Number(item.questionNumber)))
      : Math.max(1, Math.round(Number(item && item.questionIndex) || 0) + 1);
    var step = stepSizeForQuestion(qNum);
    var delta = correct ? step : -step;
    delta = Math.round(delta * 100) / 100;
    var ability = Math.round(Math.max(0.5, Math.min(12.5, prev + delta)) * 100) / 100;
    return {
      ability: ability,
      prev: prev,
      step: step,
      delta: delta,
      correct: correct,
      itemGrade: Number.isFinite(itemGrade) ? itemGrade : null,
      questionNumber: qNum
    };
  }

  function logPlacementStep(detail) {
    var g = detail.itemGrade != null ? detail.itemGrade : '?';
    var ox = detail.correct ? 'O' : 'X';
    var stepSigned = detail.delta >= 0 ? ('+' + detail.delta) : String(detail.delta);
    console.log(
      '[Q' + detail.questionNumber + '] Difficulty: Grade ' + g +
      ' | Correct: ' + ox +
      ' | ability: ' + detail.prev + ' -> ' + detail.ability +
      ' (Step: ' + stepSigned + ')'
    );
  }

  function localUpdateAbility(abilityGrade, item) {
    return localUpdateAbilityDetailed(abilityGrade, item).ability;
  }

  function clearPlacementTimer() {
    if (state.placementTimerId) {
      clearTimeout(state.placementTimerId);
      state.placementTimerId = null;
    }
    if (state.placementTickId) {
      clearInterval(state.placementTickId);
      state.placementTickId = null;
    }
  }

  function updatePlacementTimerUi(secondsLeft) {
    var el = $('vocabQuizTimer');
    if (!el) return;
    var sec = Math.max(0, Math.ceil(secondsLeft));
    el.textContent = sec + 's';
    el.classList.toggle('is-urgent', sec <= 10);
  }

  function placementSecondsUsed(timedOut) {
    if (timedOut) return PLACEMENT_SECONDS;
    var remainingMs = state.paused
      ? state.pauseRemainingMs
      : Math.max(0, (state.timerEndsAt || Date.now()) - Date.now());
    return Math.min(PLACEMENT_SECONDS, Math.max(0, (PLACEMENT_SECONDS * 1000 - remainingMs) / 1000));
  }

  function setPlacementPausedUi(paused) {
    var card = document.querySelector('#vocabQuizBody .vocab-q-card');
    var overlay = $('vocabPlacementPauseOverlay');
    var pauseBtn = $('vocabPlacementPauseBtn');
    if (card) card.classList.toggle('is-paused', !!paused);
    if (overlay) overlay.classList.toggle('hidden', !paused);
    if (pauseBtn) pauseBtn.classList.add('hidden');
    var buttons = $('vocabQuizBody') ? $('vocabQuizBody').querySelectorAll('.vocab-choice') : [];
    buttons.forEach(function (btn) {
      btn.disabled = !!paused || state.locked;
    });
    var nextBtn = $('vocabPlacementNextBtn');
    if (nextBtn) nextBtn.disabled = !!paused || state.locked || state.selectedChoice == null;
  }

  function pausePlacementTest() {
    if (state.pauseUsed || state.paused || state.locked || !state.currentQ) return;
    state.pauseUsed = true;
    state.paused = true;
    state.pauseRemainingMs = Math.max(0, (state.timerEndsAt || Date.now()) - Date.now());
    clearPlacementTimer();
    updatePlacementTimerUi(state.pauseRemainingMs / 1000);
    setPlacementPausedUi(true);
  }

  function resumePlacementTest() {
    if (!state.paused) return;
    state.paused = false;
    setPlacementPausedUi(false);
    startPlacementTimer(state.pauseRemainingMs);
  }

  /** @param {number=} remainingMs */
  function startPlacementTimer(remainingMs) {
    clearPlacementTimer();
    var ms = remainingMs != null ? Math.max(0, Number(remainingMs) || 0) : PLACEMENT_SECONDS * 1000;
    state.timerEndsAt = Date.now() + ms;
    updatePlacementTimerUi(ms / 1000);
    if (ms <= 0) {
      onPlacementTimeout();
      return;
    }
    state.placementTickId = setInterval(function () {
      var left = (state.timerEndsAt - Date.now()) / 1000;
      updatePlacementTimerUi(left);
      if (left <= 0) clearInterval(state.placementTickId);
    }, 200);
    state.placementTimerId = setTimeout(function () {
      onPlacementTimeout();
    }, ms);
  }

  function startPlacement() {
    if (state.placementDone) {
      if (typeof root.appAlert === 'function') {
        root.appAlert('Placement is already done. Ask your teacher to reset your tier if you need to retake it.');
      } else {
        window.alert('Placement is already done. Ask your teacher to reset your tier if you need to retake it.');
      }
      setView('home');
      return;
    }
    clearPlacementTimer();
    state.abilityGrade = state.placementStartGrade || 4;
    state.startAbility = state.abilityGrade;
    state.abilityTrail = [];
    state.avoidWordIds = [];
    state.questionIndex = 0;
    state.answers = [];
    state.locked = false;
    state.selectedChoice = null;
    state.pauseUsed = false;
    state.paused = false;
    state.pauseRemainingMs = 0;
    setView('quiz');
    showQuestion();
  }

  function showQuestion() {
    clearPlacementTimer();
    state.locked = false;
    state.selectedChoice = null;
    state.paused = false;
    state.qStartedAt = Date.now();
    var body = $('vocabQuizBody');
    if (body) body.innerHTML = '<p class="vocab-empty">Loading adaptive question…</p>';
    var progress = $('vocabQuizProgress');
    if (progress) {
      progress.style.width = Math.round((state.questionIndex / PLACEMENT_MAX) * 100) + '%';
    }
    var count = $('vocabQuizCount');
    if (count) {
      count.textContent = 'Question ' + (state.questionIndex + 1) + ' · adapting (min ' + PLACEMENT_MIN + ', max ' + PLACEMENT_MAX + ')';
    }

    apiFetch('/api/student/vocab/placement/item', {
      method: 'POST',
      body: {
        abilityGrade: state.abilityGrade,
        questionIndex: state.questionIndex,
        avoidWordIds: state.avoidWordIds,
        abilityTrail: state.abilityTrail
      }
    }).then(function (item) {
      if (item && item.done) {
        finishPlacement();
        return;
      }
      state.currentQ = {
        type: item.type,
        prompt: item.prompt,
        correct: item.correct,
        choices: item.choices || [],
        word: item.word || { word: '' },
        frequencyLevel: item.frequencyLevel || item.targetGrade
      };
      if (item.word && item.word.word_id) {
        state.avoidWordIds.push(String(item.word.word_id));
      }
      renderPlacementQuestionCard(state.currentQ);
    }).catch(function (err) {
      var msg = (err && err.message) || '';
      if (/already completed|PLACEMENT_ALREADY_DONE/i.test(msg)) {
        state.placementDone = true;
        if (typeof root.appAlert === 'function') root.appAlert(msg);
        else window.alert(msg);
        refreshServerSummary().finally(function () {
          setView('home');
          syncPlacementVisibility();
        });
        return;
      }
      // Fallback to local mock pack if bank API fails
      var q = buildQuestion(Math.round(state.abilityGrade), state.questionIndex);
      state.currentQ = q;
      if (!q) {
        if (body) body.innerHTML = '<p class="vocab-empty">Could not load a question: ' + escapeHtml(err.message || 'error') + '</p>';
        return;
      }
      renderPlacementQuestionCard(q);
    });
  }

  function renderPlacementQuestionCard(q) {
    var typeLabel = quizTypeLabel(q.type);
    var html = '<div class="vocab-q-card has-timer">' +
      '<span class="vocab-quiz-timer" id="vocabQuizTimer" aria-live="polite">' + QUESTION_SECONDS + 's</span>' +
      '<span class="vocab-q-type">' + escapeHtml(typeLabel) + '</span>' +
      '<p class="vocab-q-prompt">' + escapeHtml(q.prompt).replace(/\n/g, '<br>') + '</p>' +
      '<div class="vocab-choices">' +
      q.choices.map(function (c, i) {
        return '<button type="button" class="vocab-choice" data-choice-i="' + i + '">' + escapeHtml(c) + '</button>';
      }).join('') +
      '</div>' +
      '<div class="vocab-actions vocab-q-actions">' +
      (!state.pauseUsed
        ? '<button type="button" class="vocab-btn ghost" id="vocabPlacementPauseBtn" title="One pause per test"><i class="fa-solid fa-pause"></i> Pause</button>'
        : '') +
      '<button type="button" class="vocab-btn" id="vocabPlacementNextBtn" disabled>Next</button>' +
      '</div>' +
      '<div class="vocab-pause-overlay hidden" id="vocabPlacementPauseOverlay">' +
      '<div class="vocab-pause-card">' +
      '<strong>Paused</strong>' +
      '<p>Timer is frozen. You get <strong>1 pause</strong> per test — bathroom breaks welcome.</p>' +
      '<button type="button" class="vocab-btn" id="vocabPlacementResumeBtn"><i class="fa-solid fa-play"></i> Resume</button>' +
      '</div></div>' +
      '</div>';
    $('vocabQuizBody').innerHTML = html;
    $('vocabQuizBody').querySelectorAll('.vocab-choice').forEach(function (btn) {
      btn.addEventListener('click', function () {
        onSelectPlacementChoice(Number(btn.getAttribute('data-choice-i')));
      });
    });
    var nextBtn = $('vocabPlacementNextBtn');
    if (nextBtn) nextBtn.addEventListener('click', function () { submitPlacementAnswer(false); });
    var pauseBtn = $('vocabPlacementPauseBtn');
    if (pauseBtn) pauseBtn.addEventListener('click', pausePlacementTest);
    var resumeBtn = $('vocabPlacementResumeBtn');
    if (resumeBtn) resumeBtn.addEventListener('click', resumePlacementTest);
    startPlacementTimer();
  }

  function onSelectPlacementChoice(choiceIndex) {
    if (state.locked || state.paused || !state.currentQ) return;
    state.selectedChoice = choiceIndex;
    var buttons = $('vocabQuizBody').querySelectorAll('.vocab-choice');
    buttons.forEach(function (btn, i) {
      btn.classList.toggle('is-selected', i === choiceIndex);
    });
    var nextBtn = $('vocabPlacementNextBtn');
    if (nextBtn) nextBtn.disabled = false;
  }

  function onPlacementTimeout() {
    if (state.locked || state.paused) return;
    // Time’s up: submit current pick if any, otherwise count as incorrect.
    submitPlacementAnswer(true);
  }

  /** @param {boolean} timedOut */
  function submitPlacementAnswer(timedOut) {
    if (state.locked || state.paused || !state.currentQ) return;
    state.locked = true;
    clearPlacementTimer();

    var q = state.currentQ;
    var choiceIndex = state.selectedChoice;
    var hasPick = choiceIndex != null && choiceIndex >= 0;
    var picked = hasPick ? q.choices[choiceIndex] : null;
    var correct = !!(hasPick && picked === q.correct);
    var seconds = placementSecondsUsed(timedOut);
    var answer = {
      correct: correct,
      seconds: seconds,
      questionType: q.type,
      frequencyLevel: q.frequencyLevel,
      word: q.word.word,
      timedOut: !!timedOut,
      questionIndex: state.questionIndex
    };
    state.answers.push(answer);

    var buttons = $('vocabQuizBody').querySelectorAll('.vocab-choice');
    buttons.forEach(function (btn) { btn.disabled = true; });
    var nextBtn = $('vocabPlacementNextBtn');
    if (nextBtn) nextBtn.disabled = true;
    var pauseBtn = $('vocabPlacementPauseBtn');
    if (pauseBtn) pauseBtn.disabled = true;

    // Server is authoritative for ability (avoid double-stepping).
    apiFetch('/api/student/vocab/placement/next', {
      method: 'POST',
      body: {
        abilityGrade: state.abilityGrade,
        correct: correct,
        seconds: seconds,
        questionType: q.type,
        frequencyLevel: q.frequencyLevel,
        questionIndex: state.questionIndex,
        abilityTrail: state.abilityTrail
      }
    }).then(function (res) {
      if (res && res.abilityGrade != null) {
        logPlacementStep({
          questionNumber: res.questionNumber != null ? res.questionNumber : (state.questionIndex + 1),
          itemGrade: res.itemGrade != null ? res.itemGrade : q.frequencyLevel,
          correct: correct,
          prev: res.prevAbility != null ? res.prevAbility : state.abilityGrade,
          ability: res.abilityGrade,
          delta: res.delta != null ? res.delta : 0
        });
        state.abilityGrade = res.abilityGrade;
      } else {
        var localDetail = localUpdateAbilityDetailed(state.abilityGrade, answer);
        logPlacementStep(localDetail);
        state.abilityGrade = localDetail.ability;
      }
      if (res && Array.isArray(res.abilityTrail)) state.abilityTrail = res.abilityTrail;
      else state.abilityTrail.push(state.abilityGrade);
      state.questionIndex += 1;
      var stop = !!(res && res.stop) || state.questionIndex >= PLACEMENT_MAX;
      if (stop && state.questionIndex >= PLACEMENT_MIN) finishPlacement();
      else if (state.questionIndex >= PLACEMENT_MAX) finishPlacement();
      else showQuestion();
    }).catch(function () {
      var detail = localUpdateAbilityDetailed(state.abilityGrade, answer);
      logPlacementStep(detail);
      state.abilityGrade = detail.ability;
      state.abilityTrail.push(state.abilityGrade);
      state.questionIndex += 1;
      if (localShouldStopPlacement(state.abilityTrail) || state.questionIndex >= PLACEMENT_MAX) {
        finishPlacement();
      } else showQuestion();
    });
  }

  function finishPlacement() {
    clearPlacementTimer();
    var body = {
      answers: state.answers,
      startAbility: state.startAbility != null ? state.startAbility : (state.placementStartGrade || 4)
    };
    apiFetch('/api/student/vocab/placement/score', {
      method: 'POST',
      body: body
    }).then(function (res) {
      savePlacement(res);
      state.placementDone = true;
      renderResult(res);
      setView('result');
      syncPlacementVisibility();
    }).catch(function (err) {
      var msg = (err && err.message) || '';
      if (/already completed|PLACEMENT_ALREADY_DONE/i.test(msg) || (err && err.code === 'PLACEMENT_ALREADY_DONE')) {
        state.placementDone = true;
        if (typeof root.appAlert === 'function') {
          root.appAlert(msg || 'Placement is already done. Ask your teacher to reset if you need a retake.');
        } else {
          window.alert(msg || 'Placement is already done. Ask your teacher to reset if you need a retake.');
        }
        refreshServerSummary().finally(function () {
          setView('home');
          syncPlacementVisibility();
        });
        return;
      }
      // Local fallback score
      var ability = state.abilityGrade;
      var pack = data();
      var gradeLevel = Math.max(1, Math.min(12, Math.round(ability)));
      var tier = pack && typeof pack.tierForGrade === 'function'
        ? pack.tierForGrade(gradeLevel)
        : { name: 'Grade ' + gradeLevel, gradeLevel: gradeLevel };
      var correctCount = state.answers.filter(function (a) { return a.correct; }).length;
      var res = {
        ok: true,
        correctCount: correctCount,
        accuracy: Math.round((correctCount / Math.max(1, state.answers.length)) * 1000) / 10,
        abilityGrade: ability,
        startAbility: state.startAbility,
        gradeLevel: gradeLevel,
        tier: tier,
        message: 'Start at Grade ' + gradeLevel + ' (' + tier.name + ').'
      };
      savePlacement(res);
      // Local-only fallback: do not hide Placement until the server confirms placement_at.
      renderResult(res);
      setView('result');
    });
  }

  function renderResult(res) {
    var box = $('vocabResultBody');
    if (!box) return;
    var tier = res.tier || {};
    box.innerHTML =
      '<div class="vocab-result">' +
      '<div class="vocab-tier-badge"><i class="fa-solid fa-medal"></i> ' +
      escapeHtml(tier.name || 'Tier') + ' · Grade ' + escapeHtml(String(res.gradeLevel || tier.gradeLevel || '')) +
      '</div>' +
      '<h3>Your start point</h3>' +
      '<p>' + escapeHtml(res.message || '') + '</p>' +
      '<div class="vocab-stat-row">' +
      '<div class="vocab-stat"><span class="label">Accuracy</span><span class="value">' +
      escapeHtml(String(res.accuracy)) + '%</span></div>' +
      '<div class="vocab-stat"><span class="label">Grade</span><span class="value">' +
      escapeHtml(String(res.gradeLevel)) + '</span></div>' +
      '<div class="vocab-stat"><span class="label">Tier</span><span class="value">' +
      escapeHtml(tier.name || '—') + '</span></div>' +
      '</div>' +
      '<div class="vocab-actions">' +
      '<button type="button" class="vocab-btn" id="vocabGoQuestBtn">See today\u2019s words</button>' +
      '</div></div>';
    var go = $('vocabGoQuestBtn');
    if (go) go.addEventListener('click', function () {
      setView('home');
      loadQuestInline();
    });
  }

  function buildDeck() {
    var pack = data();
    if (!pack) return [];
    var start = (state.placement && state.placement.gradeLevel) || 6;
    var sorted = pack.sortedWords();
    // Start near placement grade, then walk upward
    var startIdx = 0;
    var best = Math.abs(sorted[0].grade_level - start);
    for (var i = 1; i < sorted.length; i++) {
      var d = Math.abs(sorted[i].grade_level - start);
      if (d < best) { best = d; startIdx = i; }
    }
    return sorted.slice(startIdx).concat(sorted.slice(0, startIdx));
  }

  function openLearnDeck() {
    state.deck = buildDeck();
    state.deckIndex = 0;
    setView('learn');
    renderWordCard();
  }

  function renderWordCard() {
    var box = $('vocabLearnBody');
    if (!box) return;
    if (!state.deck.length) {
      box.innerHTML = '<p class="vocab-empty">No mock words loaded.</p>';
      return;
    }
    var w = state.deck[state.deckIndex];
    var L = w.levels;
    box.innerHTML =
      '<div class="vocab-deck-nav">' +
      '<button type="button" class="vocab-btn secondary" id="vocabPrevWord">Previous</button>' +
      '<span class="vocab-empty">' + (state.deckIndex + 1) + ' / ' + state.deck.length + '</span>' +
      '<button type="button" class="vocab-btn secondary" id="vocabNextWord">Next</button>' +
      '</div>' +
      '<article class="vocab-word-card" data-word-id="' + escapeHtml(String(w.word_id)) + '">' +
      '<div class="vocab-word-head">' +
      '<span class="word">' + escapeHtml(w.word) + '</span>' +
      speakButtonHtml(w.word) +
      '<span class="pos">' + escapeHtml(w.part_of_speech) + '</span>' +
      '<span class="freq">Grade ' + escapeHtml(String(w.grade_level)) + ' · ' + escapeHtml(w.tier_name || '') + '</span>' +
      '</div>' +
      '<p class="vocab-basic-def">' + escapeHtml(L.basic.intuitive_definition) + '</p>' +
      '<p class="vocab-metaphor">' + escapeHtml(L.basic.metaphor || '') + '</p>' +
      '<div class="vocab-expand">' +
      '<button type="button" class="vocab-expand-btn" data-expand="mid">' +
      '<span>Level 2 · Mechanism &amp; nuance</span><i class="fa-solid fa-chevron-down"></i></button>' +
      '<div class="vocab-expand-panel" id="vocabPanelMid">' +
      '<h4>How it works</h4><p>' + escapeHtml(L.intermediate.mechanism_and_nuance) + '</p>' +
      '<h4>Examples</h4><ul>' +
      (L.intermediate.examples || []).map(function (ex) {
        return '<li>' + escapeHtml(ex) + '</li>';
      }).join('') +
      '</ul></div>' +
      '<button type="button" class="vocab-expand-btn" data-expand="adv">' +
      '<span>Level 3 · Exceptions &amp; deep use</span><i class="fa-solid fa-chevron-down"></i></button>' +
      '<div class="vocab-expand-panel" id="vocabPanelAdv">' +
      '<h4>Exceptions</h4><p>' + escapeHtml(L.advanced.exceptions) + '</p>' +
      '<h4>Deep dive</h4><p>' + escapeHtml(L.advanced.deep_dive) + '</p>' +
      '</div></div>' +
      '<div class="vocab-deep">' +
      '<button type="button" class="vocab-btn ghost" id="vocabDeepDiveBtn">' +
      '<i class="fa-solid fa-wand-magic-sparkles"></i> Ask AI for more examples</button>' +
      '<div class="vocab-deep-out" id="vocabDeepOut"></div>' +
      '</div></article>';

    box.querySelectorAll('.vocab-expand-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var which = btn.getAttribute('data-expand');
        var panel = which === 'mid' ? $('vocabPanelMid') : $('vocabPanelAdv');
        if (!panel) return;
        panel.classList.toggle('is-open');
        var icon = btn.querySelector('i');
        if (icon) {
          icon.classList.toggle('fa-chevron-down', !panel.classList.contains('is-open'));
          icon.classList.toggle('fa-chevron-up', panel.classList.contains('is-open'));
        }
      });
    });

    var prev = $('vocabPrevWord');
    var next = $('vocabNextWord');
    if (prev) prev.addEventListener('click', function () {
      state.deckIndex = (state.deckIndex - 1 + state.deck.length) % state.deck.length;
      renderWordCard();
    });
    if (next) next.addEventListener('click', function () {
      state.deckIndex = (state.deckIndex + 1) % state.deck.length;
      renderWordCard();
    });

    var deepBtn = $('vocabDeepDiveBtn');
    if (deepBtn) deepBtn.addEventListener('click', function () {
      requestDeepDive(w);
    });
    bindSpeakButtons(box);
  }

  function requestDeepDive(word) {
    var out = $('vocabDeepOut');
    var btn = $('vocabDeepDiveBtn');
    if (btn) btn.disabled = true;
    if (out) {
      out.classList.add('is-visible');
      out.textContent = 'Asking AI…';
    }
    var tierName = state.placement && state.placement.tier && state.placement.tier.name;
    var tierLabel = currentTierLabel() || tierName;
    apiFetch('/api/student/vocab/deep-dive', {
      method: 'POST',
      body: {
        word: word.word,
        partOfSpeech: word.part_of_speech,
        focus: 'nuance and examples',
        levelHint: word.levels.intermediate.mechanism_and_nuance,
        studentLevel: tierLabel || tierName || ''
      }
    }).then(function (res) {
      var text = (res.explanation || '') +
        ((res.examples && res.examples.length)
          ? '\n\nExamples:\n• ' + res.examples.join('\n• ')
          : '');
      if (res.warning) text += '\n\n(' + res.warning + ')';
      if (out) out.textContent = text || 'No explanation returned.';
    }).catch(function (err) {
      if (out) out.textContent = err.message || 'Deep-dive failed.';
    }).finally(function () {
      if (btn) btn.disabled = false;
    });
  }

  /* ----------------------------- Daily Quest (study N -> pass test -> reward) ----------------------------- */

  function openQuest() {
    setView('home');
    loadQuestInline();
  }

  function loadQuestInline() {
    var box = $('vocabQuestBody');
    if (!box) return;
    // Preserve study/test/restudy-gate/reward screens — summary refresh must not wipe them.
    if (
      quest.phase === 'loading' ||
      quest.phase === 'submitting' ||
      quest.phase === 'study' ||
      quest.phase === 'test' ||
      quest.phase === 'restudy_gate' ||
      quest.phase === 'done' ||
      quest.phase === 'snack' ||
      quest.phase === 'warmup' ||
      quest.phase === 'exam' ||
      quest.phase === 'miss_feedback' ||
      quest.phase === 'dungeon' ||
      quest.phase === 'reading'
    ) {
      return;
    }
    quest.phase = 'loading';
    box.innerHTML = '<p class="vocab-empty">Loading today\u2019s words…</p>';
    // The Vocab/Reading chooser depends on summary.readingEnabled — wait for it before picking a screen.
    var summaryReady = state.summaryLoaded
      ? null
      : (state.summaryRequest || refreshServerSummary()).catch(function () { return null; });
    Promise.all([apiFetch('/api/student/vocab/daily-queue'), summaryReady])
      .then(function (results) {
        var queue = results[0];
        quest.targetCount = queue.targetCount || 10;
        quest.passThreshold = queue.passThreshold || 100;
        quest.sessionsCompleted = queue.sessionsCompleted || 0;
        quest.maxSessions = queue.maxSessions != null ? Number(queue.maxSessions) : 3;
        quest.alreadyPassedToday = !!queue.testPassed;
        quest.dailyComplete = !!queue.dailyComplete ||
          (quest.sessionsCompleted >= quest.maxSessions);
        applyMoreTodayFlags(queue);
        quest.masterQueue = (queue.words || []).slice();
        quest.queue = quest.masterQueue.slice();
        quest.readingRequired = !!queue.readingRequired;
        quest.readingFails = Number(queue.readingFails) || 0;
        if (quest.readingRequired) quest.forceAnotherSet = false;
        prefetchPronunciationWords(quest.queue);

        if (quest.dailyComplete) {
          quest.phase = 'done';
          quest.forceAnotherSet = false;
          box.innerHTML = renderDailyMissionCompleteHtml({
            sessionsCompleted: quest.sessionsCompleted,
            maxSessions: quest.maxSessions,
            canRequestMore: queue.canRequestMore,
            nextMoreGrant: queue.nextMoreGrant
          });
          wireMoreTodayButton(box);
          oliReact(
            'happy',
            queue.canRequestMore
              ? 'Mission complete — more sets waiting if you want them!'
              : 'All done today! See you tomorrow 🌙',
            4000
          );
          return;
        }

        if (readingOn() && !quest.forceAnotherSet) {
          renderSetChooser(box);
          return;
        }

        // After at least one set today, wait for an explicit "another set" click
        // (unless the student just pressed that button).
        if (quest.sessionsCompleted > 0 && !quest.forceAnotherSet) {
          quest.phase = 'done';
          var left = Math.max(0, quest.maxSessions - quest.sessionsCompleted);
          box.innerHTML =
            '<div class="vocab-result">' +
            '<div class="vocab-tier-badge"><i class="fa-solid fa-circle-check"></i> Set complete</div>' +
            '<p>' + quest.sessionsCompleted + ' / ' + quest.maxSessions +
            ' sets done today' +
            (left > 0 ? ' · ' + left + ' left' : '') + '.</p>' +
            (quest.queue.length
              ? '<div class="vocab-actions" style="justify-content:center;margin-top:0.75rem;">' +
                '<button type="button" class="vocab-btn" id="vocabAnotherSetBtn">Study another set</button></div>'
              : '<p class="vocab-empty">No more words available right now.</p>') +
            '</div>';
          oliReact('happy', left > 0
            ? (left + (left === 1 ? ' more set' : ' more sets') + ' to go — ready?')
            : 'Great work today!', 3500);
          var againBtn = $('vocabAnotherSetBtn');
          if (againBtn) againBtn.addEventListener('click', function () {
            quest.forceAnotherSet = true;
            quest.phase = 'idle';
            loadQuestInline();
          });
          return;
        }
        quest.forceAnotherSet = false;

        if (!quest.queue.length) {
          quest.phase = 'idle';
          box.innerHTML = '<p class="vocab-empty">No words available right now. Try again later.</p>';
          return;
        }
        oliGreetSetStart();
        startDualProcessSet();
      })
      .catch(function (err) {
        quest.phase = 'idle';
        box.innerHTML = '<p class="vocab-empty">Could not load today\u2019s words: ' + escapeHtml(err.message || 'error') + '</p>';
      });
  }

  function clearSnackTimer() {
    if (quest.snackTimerId) {
      clearTimeout(quest.snackTimerId);
      quest.snackTimerId = null;
    }
  }

  function scrambleLetters(word) {
    var letters = String(word || '').split('');
    if (letters.length <= 1) return letters;
    var guard = 0;
    do {
      letters = shuffle(letters);
      guard += 1;
    } while (letters.join('') === word && guard < 12);
    return letters;
  }

  function scrambleTileList(tiles) {
    var list = (tiles || []).slice();
    if (list.length <= 1) return list;
    var guard = 0;
    var original = list.join('\u0001');
    do {
      list = shuffle(list);
      guard += 1;
    } while (list.join('\u0001') === original && guard < 12);
    return list;
  }

  function lettersOnlyWord(word) {
    return String(word || '').replace(/[^A-Za-z]/g, '');
  }

  var SPELLING_SYLLABLE_MIN_LEN = 8;

  function splitEnglishSyllables(word) {
    var w = lettersOnlyWord(word).toLowerCase();
    if (!w) return [];
    if (w.length < SPELLING_SYLLABLE_MIN_LEN) return w.split('');
    var parts = [];
    var i = 0;
    while (i < w.length) {
      var left = w.length - i;
      if (left <= 4) {
        parts.push(w.slice(i));
        break;
      }
      var cut = 3;
      var len;
      for (len = 4; len >= 2; len--) {
        var slice = w.slice(i, i + len);
        if (/[aeiouy]$/i.test(slice) || /[aeiouy][^aeiouy]$/i.test(slice)) {
          cut = len;
          break;
        }
      }
      if (w.length - i - cut === 1) cut += 1;
      parts.push(w.slice(i, i + cut));
      i += cut;
    }
    return parts.filter(Boolean);
  }

  function buildSpellingTileSet(label) {
    var raw = lettersOnlyWord(label);
    var lower = raw.toLowerCase();
    if (!lower) {
      return { firstLetter: '', tiles: [], tileMode: 'letter', wordLength: 0, speakWord: String(label || '').trim() };
    }
    var firstLetter = lower.charAt(0);
    var tiles;
    var tileMode;
    if (lower.length >= SPELLING_SYLLABLE_MIN_LEN) {
      var syllables = splitEnglishSyllables(lower);
      tiles = [];
      syllables.forEach(function (syl, i) {
        if (i === 0 && syl.charAt(0) === firstLetter) {
          var tail = syl.slice(1);
          if (tail) tiles.push(tail);
        } else {
          tiles.push(syl);
        }
      });
      tileMode = 'syllable';
    } else {
      tiles = lower.slice(1).split('');
      tileMode = 'letter';
    }
    return {
      firstLetter: firstLetter,
      tiles: scrambleTileList(tiles),
      tileMode: tileMode,
      wordLength: lower.length,
      speakWord: String(label || raw).trim()
    };
  }

  function spellingReplayButtonHtml(wordText) {
    var w = String(wordText || '').trim();
    if (!w) return '';
    return '<button type="button" class="vocab-btn secondary vocab-spell-replay vocab-speak-btn" data-speak="' +
      escapeHtml(w) + '" title="Replay native pronunciation">' +
      '<i class="fa-solid fa-volume-high" aria-hidden="true"></i> Replay native pronunciation</button>';
  }

  /**
   * Spelling Build: fixed first letter + movable tiles (letters or syllable blocks).
   * Click pool → place; click placed → return to pool.
   */
  function wireSpellingMoveTiles(opts) {
    opts = opts || {};
    var fixedPrefix = String(opts.fixedPrefix || opts.firstLetter || '');
    var sourceTiles = (opts.tiles || []).slice();
    var pool = sourceTiles.slice();
    var placed = [];
    var builtEl = $('vocabSpellBuilt');
    var tilesEl = $('vocabSpellTiles');
    var clearBtn = $('vocabSpellClear');
    var nextBtn = opts.nextBtnId ? $(opts.nextBtnId) : null;
    var needLen = Math.max(
      0,
      Number(opts.wordLength) || (fixedPrefix.length + sourceTiles.join('').length) || 0
    );
    if (opts.requireLength === false) needLen = 0;

    function currentBuilt() {
      return fixedPrefix + placed.join('');
    }

    function syncBuilt() {
      var s = currentBuilt();
      if (typeof opts.setBuilt === 'function') opts.setBuilt(s);
      if (nextBtn && needLen) nextBtn.disabled = lettersOnlyWord(s).length < needLen;
      else if (nextBtn && !needLen) nextBtn.disabled = false;
    }

    function paint() {
      if (builtEl) {
        builtEl.innerHTML = '';
        if (fixedPrefix) {
          var locked = document.createElement('button');
          locked.type = 'button';
          locked.className = 'vocab-spell-tile is-fixed';
          locked.textContent = fixedPrefix;
          locked.disabled = true;
          locked.setAttribute('aria-label', 'First letter (fixed)');
          builtEl.appendChild(locked);
        }
        if (!placed.length && !fixedPrefix) {
          var ph = document.createElement('span');
          ph.className = 'vocab-spell-placeholder';
          ph.textContent = 'Your spelling';
          builtEl.appendChild(ph);
        }
        placed.forEach(function (ch, idx) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'vocab-spell-tile is-placed' + (String(ch).length > 1 ? ' is-block' : '');
          btn.textContent = ch;
          btn.setAttribute('aria-label', 'Remove ' + ch);
          btn.addEventListener('click', function () {
            if (opts.getLocked && opts.getLocked()) return;
            placed.splice(idx, 1);
            pool.push(ch);
            paint();
            syncBuilt();
          });
          builtEl.appendChild(btn);
        });
      }
      if (tilesEl) {
        tilesEl.innerHTML = '';
        pool.forEach(function (ch, idx) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'vocab-spell-tile' + (String(ch).length > 1 ? ' is-block' : '');
          btn.textContent = ch;
          btn.addEventListener('click', function () {
            if (opts.getLocked && opts.getLocked()) return;
            pool.splice(idx, 1);
            placed.push(ch);
            paint();
            syncBuilt();
          });
          tilesEl.appendChild(btn);
        });
      }
      syncBuilt();
    }

    paint();
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        if (opts.getLocked && opts.getLocked()) return;
        pool = sourceTiles.slice();
        placed = [];
        paint();
        syncBuilt();
      });
    }
  }

  function startDualProcessSet(words) {
    var list = Array.isArray(words) && words.length ? words : quest.queue;
    if (!list.length) {
      var box = $('vocabQuestBody');
      if (box) box.innerHTML = '<p class="vocab-empty">No words available right now. Try again later.</p>';
      return;
    }
    if (Array.isArray(words) && words.length) {
      quest.isRetryAttempt = true;
      quest.retryWordIds = {};
      words.forEach(function (w) {
        if (w && w.word_id) quest.retryWordIds[String(w.word_id)] = true;
      });
    } else {
      quest.isRetryAttempt = false;
      quest.retryWordIds = {};
    }
    quest.queue = list.slice();
    quest.dualMode = true;
    quest.dungeonActive = false;
    // Manual study cards (Back / Got it) — not the 3s auto snack flashcards.
    clearSnackTimer();
    clearQuestTestTimer();
    quest.studyIndex = 0;
    quest.studyMaxIndex = 0;
    quest.phase = 'study';
    renderQuestStudyCard();
    prefetchPronunciationWords(quest.queue);
  }

  function startWarmupPhase() {
    clearSnackTimer();
    quest.phase = 'warmup';
    quest.testWords = quest.queue.slice();
    quest.testIndex = 0;
    quest.testAnswers = [];
    quest.testTypes = buildDualProcessSchedule(quest.testWords);
    quest.locked = false;
    quest.selectedChoice = null;
    quest.builtSpelling = '';
    quest.matchSelected = null;
    prefetchPronunciationWords(quest.testWords);
    renderDualProcessQuestion();
  }

  function buildDualProcessSchedule(words) {
    var n = (words || []).length;
    var warmupN = Math.min(4, n);
    var types = [];
    var i;
    for (i = 0; i < warmupN; i++) types.push(i % 2 === 0 ? 'ox' : 'match');
    types = shuffle(types);
    for (i = warmupN; i < n; i++) {
      types.push((i - warmupN) % 2 === 0 ? 'SPELLING_BUILD' : 'SENTENCE_CLOZE');
    }
    return types;
  }

  function buildDualProcessQuestion(word, pool, qIndex) {
    var type = (quest.testTypes || [])[qIndex] || 'ox';
    var distractors = pickDistractors(word, pool, 3);
    if (type === 'ox') {
      var truth = Math.random() < 0.5;
      var def = wordDef(word) || wordLabel(word);
      var wrongDef = wordDef(distractors[0]) || 'a different meaning';
      return {
        type: 'ox',
        word: word,
        prompt: '“' + wordLabel(word) + '” = ' + (truth ? def : wrongDef) + ' ?',
        correct: truth ? 'O' : 'X',
        choices: ['O', 'X'],
        seconds: 10
      };
    }
    if (type === 'match') {
      var correct = wordDef(word) || wordLabel(word);
      var choices = uniqueChoices(correct, distractors.map(function (w) {
        return wordDef(w) || wordLabel(w);
      }), 4);
      return {
        type: 'match',
        word: word,
        prompt: 'Match the meaning: ' + wordLabel(word),
        correct: correct,
        choices: shuffle(choices),
        seconds: 17
      };
    }
    if (type === 'SPELLING_BUILD') {
      var spellLabel = wordLabel(word);
      var tileSet = buildSpellingTileSet(spellLabel);
      var spellDef = wordDef(word);
      var spellKo = wordKo(word);
      // English definition is primary; Korean only as an extra line when both exist.
      var spellPrompt = 'Spell this word';
      if (spellDef && spellKo) spellPrompt = spellDef + '\n🇰🇷 ' + spellKo;
      else if (spellDef) spellPrompt = spellDef;
      else if (spellKo) spellPrompt = spellKo;
      return {
        type: 'SPELLING_BUILD',
        word: word,
        prompt: spellPrompt,
        correct: spellLabel,
        firstLetter: tileSet.firstLetter,
        tiles: tileSet.tiles,
        tileMode: tileSet.tileMode,
        wordLength: tileSet.wordLength,
        speakWord: tileSet.speakWord || spellLabel,
        seconds: 50
      };
    }
    var cloze = clozePromptFor(word);
    if (!cloze) {
      return {
        type: 'SENTENCE_CLOZE',
        word: word,
        prompt: 'Choose the word that fits the blank.\n' + (wordDef(word) || wordLabel(word)),
        correct: wordLabel(word),
        choices: uniqueChoices(wordLabel(word), distractors.map(wordLabel), 4),
        seconds: 35
      };
    }
    return {
      type: 'SENTENCE_CLOZE',
      word: word,
      prompt: cloze,
      correct: wordLabel(word),
      choices: uniqueChoices(wordLabel(word), distractors.map(wordLabel), 4),
      seconds: 35
    };
  }

  function renderDualProcessQuestion() {
    var box = $('vocabQuestBody');
    if (!box) return;
    clearQuestTestTimer();
    if (quest.testIndex >= quest.testWords.length) {
      startMissFeedback();
      return;
    }
    if (quest.testIndex === 4 && quest.phase === 'warmup' && !quest.dungeonActive) {
      quest.phase = 'exam';
    }
    quest.locked = false;
    quest.selectedChoice = null;
    quest.builtSpelling = '';
    quest.matchSelected = null;
    quest.paused = false;
    quest.qStartedAt = Date.now();
    var w = quest.testWords[quest.testIndex];
    prefetchPronunciation(wordLabel(w));
    if (quest.testWords[quest.testIndex + 1]) {
      prefetchPronunciation(wordLabel(quest.testWords[quest.testIndex + 1]));
    }
    var q = quest.dungeonActive
      ? buildDungeonQuestion(w, quest.testWords, quest.testIndex)
      : buildDualProcessQuestion(w, quest.testWords, quest.testIndex);
    quest.currentTestQ = q;
    var phaseLabel = quest.dungeonActive
      ? ('Dungeon Stage ' + (quest.dungeonStage || 1))
      : (quest.phase === 'exam' ? 'Stage 3 · Exam' : 'Stage 2 · Warm-up');
    var pct = Math.round((quest.testIndex / Math.max(1, quest.testWords.length)) * 100);
    var body = '';
    if (q.type === 'ox') {
      body = '<div class="vocab-ox-row">' +
        '<button type="button" class="vocab-ox-btn is-o" data-ox="O">O</button>' +
        '<button type="button" class="vocab-ox-btn is-x" data-ox="X">X</button>' +
        '</div>';
    } else if (q.type === 'match') {
      body = '<div class="vocab-match-word" draggable="true" id="vocabMatchChip">' + escapeHtml(wordLabel(q.word)) + '</div>' +
        '<div class="vocab-match-targets">' +
        (q.choices || []).map(function (c, i) {
          return '<button type="button" class="vocab-choice vocab-match-target" data-choice-i="' + i + '">' + escapeHtml(c) + '</button>';
        }).join('') +
        '</div>';
    } else if (q.type === 'SPELLING_BUILD') {
      body = spellingReplayButtonHtml(q.speakWord || wordLabel(q.word)) +
        '<div class="vocab-spell-built" id="vocabSpellBuilt" aria-live="polite"></div>' +
        '<p class="vocab-spell-hint">' +
        (q.tileMode === 'syllable'
          ? 'First letter is fixed · tap syllable blocks to build the word'
          : 'First letter is fixed · tap a letter to place it · tap to return') +
        '</p>' +
        '<div class="vocab-spell-tiles" id="vocabSpellTiles"></div>' +
        '<div class="vocab-actions"><button type="button" class="vocab-btn ghost" id="vocabSpellClear">Clear</button>' +
        '<button type="button" class="vocab-btn" id="vocabSpellNext">Next</button></div>';
    } else {
      body = '<div class="vocab-choices">' +
        (q.choices || []).map(function (c, i) {
          return '<button type="button" class="vocab-choice" data-choice-i="' + i + '">' + escapeHtml(c) + '</button>';
        }).join('') +
        '</div>' +
        '<div class="vocab-actions"><button type="button" class="vocab-btn" id="vocabQuestTestNextBtn" disabled>Next</button></div>';
    }
    box.innerHTML =
      '<div class="d-flex justify-content-between align-items-center" style="gap:0.5rem;flex-wrap:wrap;">' +
      '<strong>' + escapeHtml(phaseLabel) + ' · ' + (quest.testIndex + 1) + ' / ' + quest.testWords.length + '</strong></div>' +
      '<div class="vocab-progress"><span style="width:' + pct + '%"></span></div>' +
      '<div class="vocab-q-card has-timer">' +
      '<span class="vocab-quiz-timer" id="vocabQuestTestTimer" aria-live="polite">' + (q.seconds || 13) + 's</span>' +
      '<span class="vocab-q-type">' + escapeHtml(quizTypeLabel(q.type)) + '</span>' +
      '<p class="vocab-q-prompt">' + escapeHtml(q.prompt || '').replace(/\n/g, '<br>') + '</p>' +
      body +
      '</div>';
    wireDualProcessInputs(q);
    bindSpeakButtons(box);
    startQuestTestTimer((q.seconds || 13) * 1000);
  }

  function wireDualProcessInputs(q) {
    var box = $('vocabQuestBody');
    if (!box) return;
    if (q.type === 'ox') {
      box.querySelectorAll('[data-ox]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (quest.locked) return;
          quest.selectedChoice = btn.getAttribute('data-ox');
          finishDualProcessAnswer(false);
        });
      });
      return;
    }
    if (q.type === 'match' || q.type === 'meaning' || q.type === 'whichWord' || q.type === 'sentence' || q.type === 'SENTENCE_CLOZE') {
      box.querySelectorAll('[data-choice-i]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (quest.locked) return;
          onSelectQuestTestChoice(Number(btn.getAttribute('data-choice-i')));
          if (q.type === 'match' || q.type === 'ox') return;
        });
      });
      if (q.type === 'match') {
        box.querySelectorAll('[data-choice-i]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            if (quest.locked) return;
            quest.selectedChoice = Number(btn.getAttribute('data-choice-i'));
            finishDualProcessAnswer(false);
          });
          btn.addEventListener('dragover', function (ev) { ev.preventDefault(); });
          btn.addEventListener('drop', function (ev) {
            ev.preventDefault();
            if (quest.locked) return;
            quest.selectedChoice = Number(btn.getAttribute('data-choice-i'));
            finishDualProcessAnswer(false);
          });
        });
      }
      var nextBtn = $('vocabQuestTestNextBtn');
      if (nextBtn) nextBtn.addEventListener('click', function () { finishDualProcessAnswer(false); });
      return;
    }
    if (q.type === 'SPELLING_BUILD') {
      quest.builtSpelling = String(q.firstLetter || '');
      wireSpellingMoveTiles({
        firstLetter: q.firstLetter || '',
        tiles: q.tiles || [],
        getLocked: function () { return quest.locked; },
        setBuilt: function (s) { quest.builtSpelling = s; },
        nextBtnId: 'vocabSpellNext',
        requireLength: true,
        wordLength: q.wordLength || lettersOnlyWord(q.correct || wordLabel(q.word)).length
      });
      var spellNext = $('vocabSpellNext');
      if (spellNext) spellNext.addEventListener('click', function () { finishDualProcessAnswer(false); });
    }
  }

  function finishDualProcessAnswer(timedOut) {
    if (quest.locked || !quest.currentTestQ) return;
    quest.locked = true;
    clearQuestTestTimer();
    var q = quest.currentTestQ;
    var correct = false;
    if (q.type === 'ox') {
      correct = !timedOut && quest.selectedChoice === q.correct;
    } else if (q.type === 'SPELLING_BUILD') {
      correct = lettersOnlyWord(quest.builtSpelling).toLowerCase() ===
        lettersOnlyWord(q.correct || wordLabel(q.word)).toLowerCase();
    } else {
      var hasPick = quest.selectedChoice != null && quest.selectedChoice >= 0;
      var picked = hasPick ? q.choices[quest.selectedChoice] : null;
      correct = !!(hasPick && picked === q.correct);
    }
    onAnswerFeedback(correct);
    quest.testAnswers.push({ correct: correct, word: q.word, timedOut: !!timedOut, type: q.type });
    quest.testIndex += 1;
    renderDualProcessQuestion();
  }

  function startMissFeedback() {
    // No auto 3s flashcards — go straight to scoring / dungeon submit.
    clearSnackTimer();
    if (quest.dungeonActive) submitDungeonStageClient();
    else submitQuestTest();
  }

  function buildDungeonQuestion(word, pool, qIndex) {
    var kind = qIndex % 3;
    var distractors = pickDistractors(word, pool, 3);
    if (kind === 0) {
      var truth = Math.random() < 0.5;
      var def = wordDef(word) || wordLabel(word);
      var wrongDef = wordDef(distractors[0]) || 'a different meaning';
      return {
        type: 'ox',
        word: word,
        prompt: '“' + wordLabel(word) + '” = ' + (truth ? def : wrongDef) + ' ?',
        correct: truth ? 'O' : 'X',
        choices: ['O', 'X'],
        seconds: 10
      };
    }
    if (kind === 1) {
      var correctDef = wordDef(word) || wordLabel(word);
      return {
        type: 'match',
        word: word,
        prompt: 'Match the meaning: ' + wordLabel(word),
        correct: correctDef,
        choices: shuffle(uniqueChoices(correctDef, distractors.map(function (w) {
          return wordDef(w) || wordLabel(w);
        }), 4)),
        seconds: 15
      };
    }
    return {
      type: 'meaning',
      word: word,
      prompt: 'What does “' + wordLabel(word) + '” mean?',
      correct: wordDef(word) || wordLabel(word),
      choices: shuffle(uniqueChoices(wordDef(word) || wordLabel(word), distractors.map(function (w) {
        return wordDef(w) || wordLabel(w);
      }), 4)),
      seconds: 13
    };
  }

  function beginDungeonStage() {
    clearSnackTimer();
    clearQuestTestTimer();
    quest.phase = 'dungeon';
    quest.dungeonActive = true;
    oliResetCombo();
    oliReact('happy', 'Into the dungeon! 🗡️', 2500);
    var box = $('vocabQuestBody');
    if (box) box.innerHTML = '<p class="vocab-empty">Loading Dollar Dungeon…</p>';
    apiFetch('/api/student/vocab/dungeon/stage/start', { method: 'POST', body: {} })
      .then(function (res) {
        quest.dungeonStage = res.stage || 1;
        quest.queue = (res.words || []).slice();
        quest.testWords = quest.queue.slice();
        quest.testIndex = 0;
        quest.testAnswers = [];
        quest.testTypes = [];
        quest.locked = false;
        renderDualProcessQuestion();
      })
      .catch(function (err) {
        quest.phase = 'idle';
        quest.dungeonActive = false;
        if (box) {
          box.innerHTML = '<p class="vocab-empty">' + escapeHtml(err.message || 'Could not open the dungeon.') + '</p>' +
            '<div class="vocab-actions"><button type="button" class="vocab-btn" id="vocabDungeonBack">Back</button></div>';
          var b = $('vocabDungeonBack');
          if (b) b.addEventListener('click', function () {
            quest.phase = 'idle';
            loadQuestInline();
          });
        }
      });
  }

  function submitDungeonStageClient() {
    var correctCount = quest.testAnswers.filter(function (a) { return a.correct; }).length;
    renderQuestSubmitting('Scoring dungeon stage…');
    apiFetch('/api/student/vocab/dungeon/stage/submit', {
      method: 'POST',
      body: {
        stage: quest.dungeonStage,
        answers: quest.testAnswers.map(function (a) {
          return {
            wordId: a.word && a.word.word_id,
            correct: !!a.correct
          };
        })
      }
    }).then(function (res) {
      quest.dungeonActive = false;
      quest.phase = 'done';
      var box = $('vocabQuestBody');
      if (!box) return;
      var dollar = res.dollarBonus && res.dollarBonus.amount ? (' +$' + res.dollarBonus.amount) : '';
      var tickets = (res.tickets || []).length;
      box.innerHTML =
        '<div class="vocab-result ' + (res.passed ? 'vocab-result-celebrate' : '') + '">' +
        '<div class="vocab-tier-badge">' + (res.passed ? 'Stage ' + res.stage + ' CLEAR' : 'Stage ' + res.stage + ' failed') + '</div>' +
        '<h3>' + (res.correctCount || correctCount) + ' / ' + (res.totalCount || quest.testAnswers.length) + '</h3>' +
        '<p>' + escapeHtml(res.message || '') + dollar + '</p>' +
        (tickets ? '<p>Bonus Lucky Draw tickets ×' + tickets + '!</p>' : '') +
        '<div class="vocab-actions" style="justify-content:center;">' +
        (res.passed && !res.allClear
          ? '<button type="button" class="vocab-btn vocab-dungeon-btn" id="vocabDungeonNext">Next stage</button>'
          : '') +
        (!res.passed
          ? '<button type="button" class="vocab-btn vocab-dungeon-btn" id="vocabDungeonRetry">Try again</button>'
          : '') +
        '<button type="button" class="vocab-btn secondary" id="vocabDungeonHome">Home</button></div></div>';
      var next = $('vocabDungeonNext') || $('vocabDungeonRetry');
      if (next) next.addEventListener('click', function () {
        quest.phase = 'idle';
        beginDungeonStage();
      });
      var home = $('vocabDungeonHome');
      if (home) home.addEventListener('click', function () {
        quest.phase = 'idle';
        refreshServerSummary().then(function () { loadQuestInline(); });
      });
      if (res.passed && res.dollarBonus && Number(res.dollarBonus.amount) > 0) {
        showVocabDollarClaimButton(res.dollarBonus);
      }
      refreshServerSummary();
    }).catch(function (err) {
      quest.dungeonActive = false;
      quest.phase = 'idle';
      if (box) box.innerHTML = '<p class="vocab-empty">' + escapeHtml(err.message || 'Submit failed') + '</p>';
    });
  }

  function startQuestStudy(words) {
    var box = $('vocabQuestBody');
    var list = Array.isArray(words) && words.length ? words : quest.queue;
    if (!list.length) {
      if (box) box.innerHTML = '<p class="vocab-empty">No words available right now. Try again later.</p>';
      return;
    }
    // Restudy of missed words → next test is scored as retry (오답노트).
    if (Array.isArray(words) && words.length) {
      quest.isRetryAttempt = true;
      quest.retryWordIds = {};
      words.forEach(function (w) {
        if (w && w.word_id) quest.retryWordIds[String(w.word_id)] = true;
      });
    } else {
      quest.isRetryAttempt = false;
      quest.retryWordIds = {};
    }
    quest.queue = list.slice();
    quest.studyIndex = 0;
    quest.studyMaxIndex = 0;
    quest.phase = 'study';
    renderQuestStudyCard();
    prefetchPronunciationWords(list);
  }

  function renderQuestStudyCard() {
    var box = $('vocabQuestBody');
    if (!box) return;
    if (quest.studyIndex >= quest.queue.length) {
      if (quest.dualMode) {
        startWarmupPhase();
        return;
      }
      startQuestTest();
      return;
    }
    var w = quest.queue[quest.studyIndex];
    prefetchPronunciation(w.word);
    if (quest.queue[quest.studyIndex + 1]) {
      prefetchPronunciation(quest.queue[quest.studyIndex + 1].word);
    }
    var L = w.levels || {};
    var basic = L.basic || {};
    var definition = w.simple_definition || basic.intuitive_definition || '';
    var koreanMeaning = w.korean_meaning || '';
    var example = w.example_sentence || (L.intermediate && L.intermediate.examples && L.intermediate.examples[0]) || '';
    var synonyms = Array.isArray(w.synonyms) ? w.synonyms : [];
    var canBack = quest.studyIndex > 0;
    box.innerHTML =
      '<div class="vocab-deck-nav">' +
      '<button type="button" class="vocab-btn secondary" id="vocabQuestBackWordBtn"' + (canBack ? '' : ' disabled') + '>Back</button>' +
      '<span class="vocab-empty">Studying ' + (quest.studyIndex + 1) + ' / ' + quest.queue.length + '</span>' +
      '<span></span></div>' +
      '<article class="vocab-word-card">' +
      '<div class="vocab-word-head">' +
      '<span class="word">' + escapeHtml(w.word) + '</span>' +
      speakButtonHtml(w.word) +
      '<span class="pos">' + escapeHtml(w.part_of_speech || '') + '</span>' +
      (w.pronunciation ? '<span class="pos">[' + escapeHtml(w.pronunciation) + ']</span>' : '') +
      '<span class="freq">Grade ' + escapeHtml(String(w.grade_level || '')) + '</span>' +
      '</div>' +
      '<p class="vocab-basic-def">' + escapeHtml(definition) + '</p>' +
      (koreanMeaning ? '<p class="vocab-metaphor">🇰🇷 ' + escapeHtml(koreanMeaning) + '</p>' : '') +
      (example ? '<h4>Example</h4><p>' + escapeHtml(example) + '</p>' : '') +
      (synonyms.length ? '<h4>Synonyms</h4><p>' + escapeHtml(synonyms.join(', ')) + '</p>' : '') +
      '</article>' +
      '<div class="vocab-actions">' +
      '<button type="button" class="vocab-btn ghost" id="vocabQuestForgotBtn">Still fuzzy</button>' +
      '<button type="button" class="vocab-btn" id="vocabQuestKnowBtn">Got it</button>' +
      '</div>';
    var back = $('vocabQuestBackWordBtn');
    var know = $('vocabQuestKnowBtn');
    var forgot = $('vocabQuestForgotBtn');
    if (back) back.addEventListener('click', function () {
      if (quest.studyIndex <= 0) return;
      quest.studyIndex -= 1;
      renderQuestStudyCard();
    });
    if (know) know.addEventListener('click', function () { playSfx('know'); answerQuestStudy(w, true); });
    if (forgot) forgot.addEventListener('click', function () { playSfx('fuzzy'); answerQuestStudy(w, false); });
    bindSpeakButtons(box);
  }

  function answerQuestStudy(word, gotIt) {
    apiFetch('/api/student/vocab/review', {
      method: 'POST',
      body: { wordId: word.word_id, correct: gotIt }
    }).catch(function () { /* SRS sync is best-effort */ });
    quest.studyIndex += 1;
    if (quest.studyIndex > quest.studyMaxIndex) quest.studyMaxIndex = quest.studyIndex;
    renderQuestStudyCard();
  }

  function buildTestTypeSchedule(n) {
    var base = ['sentence', 'meaning', 'whichWord'];
    var out = [];
    var i;
    for (i = 0; i < n; i++) out.push(base[i % base.length]);
    return shuffle(out);
  }

  function buildTestQuestion(word, pool, qIndex) {
    pool = pool || [];
    var types = quest.testTypes || [];
    var type = types[qIndex] || ['sentence', 'meaning', 'whichWord'][qIndex % 3];
    var distractors = pickDistractors(word, pool, 3);
    var prompt = '';
    var correct = '';
    var choices = [];
    var explanation = '';

    if (type === 'meaning') {
      prompt = 'What does “' + wordLabel(word) + '” mean?';
      correct = wordDef(word) || wordLabel(word);
      choices = uniqueChoices(correct, distractors.map(wordDef));
    } else if (type === 'whichWord') {
      var def = wordDef(word) || wordLabel(word);
      var ko = wordKo(word);
      prompt = ko
        ? ('Which word means this?\n' + ko + '\n(' + def + ')')
        : ('Which word means “' + def + '”?');
      correct = wordLabel(word);
      choices = uniqueChoices(correct, distractors.map(wordLabel));
    } else {
      // Sentence / cloze — always use today's words as choices (blocks "pick today's word" cheat)
      var clozeDaily = clozePromptFor(word);
      if (!clozeDaily) {
        type = 'meaning';
        prompt = 'What does “' + wordLabel(word) + '” mean?';
        correct = wordDef(word) || wordLabel(word);
        choices = uniqueChoices(correct, distractors.map(wordDef));
      } else {
        type = 'sentence';
        prompt = clozeDaily;
        correct = wordLabel(word);
        choices = uniqueChoices(correct, distractors.map(wordLabel));
        explanation = word.explanation_for_wrong || '';
      }
    }

    // If today's pool is short, pad with bank wrong_options (words only) as last resort
    if (choices.length < 4 && Array.isArray(word.wrong_options)) {
      word.wrong_options.forEach(function (opt) {
        if (choices.length >= 4) return;
        if (type === 'meaning') return;
        var s = String(opt || '').trim();
        if (s && choices.indexOf(s) < 0) choices.push(s);
      });
    }
    while (choices.length < 4) {
      var filler = pool[Math.floor(Math.random() * Math.max(1, pool.length))] || word;
      var text = type === 'meaning' ? wordDef(filler) : wordLabel(filler);
      if (text && choices.indexOf(text) < 0) choices.push(text);
      else break;
    }

    return {
      type: type,
      word: word,
      prompt: prompt,
      correct: correct,
      choices: shuffle(choices.slice(0, 4)),
      explanation: explanation
    };
  }

  function startQuestTest() {
    clearQuestTestTimer();
    oliResetCombo();
    if (!quest.setStartedAt) quest.setStartedAt = Date.now();
    quest.phase = 'test';
    quest.testWords = quest.queue.slice();
    quest.testTypes = buildTestTypeSchedule(quest.testWords.length);
    quest.testIndex = 0;
    quest.testAnswers = [];
    quest.locked = false;
    quest.selectedChoice = null;
    quest.pauseUsed = false;
    quest.paused = false;
    quest.pauseRemainingMs = 0;
    prefetchPronunciationWords(quest.testWords);
    renderQuestTestQuestion();
  }

  function clearQuestTestTimer() {
    if (quest.timerId) {
      clearTimeout(quest.timerId);
      quest.timerId = null;
    }
    if (quest.tickId) {
      clearInterval(quest.tickId);
      quest.tickId = null;
    }
    clearSnackTimer();
  }

  function updateQuestTestTimerUi(secondsLeft) {
    var el = $('vocabQuestTestTimer');
    if (!el) return;
    var sec = Math.max(0, Math.ceil(secondsLeft));
    el.textContent = sec + 's';
    el.classList.toggle('is-urgent', sec <= 10);
  }

  function setQuestTestPausedUi(paused) {
    var card = document.querySelector('#vocabQuestBody .vocab-q-card');
    var overlay = $('vocabQuestPauseOverlay');
    var pauseBtn = $('vocabQuestPauseBtn');
    if (card) card.classList.toggle('is-paused', !!paused);
    if (overlay) overlay.classList.toggle('hidden', !paused);
    if (pauseBtn) pauseBtn.classList.add('hidden');
    var box = $('vocabQuestBody');
    var buttons = box ? box.querySelectorAll('.vocab-choice') : [];
    buttons.forEach(function (btn) {
      btn.disabled = !!paused || quest.locked;
    });
    var nextBtn = $('vocabQuestTestNextBtn');
    if (nextBtn) nextBtn.disabled = !!paused || quest.locked || quest.selectedChoice == null;
  }

  function pauseQuestTest() {
    if (quest.pauseUsed || quest.paused || quest.locked || !quest.currentTestQ) return;
    quest.pauseUsed = true;
    quest.paused = true;
    quest.pauseRemainingMs = Math.max(0, (quest.timerEndsAt || Date.now()) - Date.now());
    clearQuestTestTimer();
    updateQuestTestTimerUi(quest.pauseRemainingMs / 1000);
    setQuestTestPausedUi(true);
  }

  function resumeQuestTest() {
    if (!quest.paused) return;
    quest.paused = false;
    setQuestTestPausedUi(false);
    startQuestTestTimer(quest.pauseRemainingMs);
  }

  /** @param {number=} remainingMs */
  function startQuestTestTimer(remainingMs) {
    clearQuestTestTimer();
    var ms = remainingMs != null ? Math.max(0, Number(remainingMs) || 0) : QUESTION_SECONDS * 1000;
    quest.timerEndsAt = Date.now() + ms;
    updateQuestTestTimerUi(ms / 1000);
    if (ms <= 0) {
      if (quest.dungeonActive || quest.phase === 'warmup' || quest.phase === 'exam' || quest.phase === 'dungeon') {
        finishDualProcessAnswer(true);
      } else {
        submitQuestTestAnswer(true);
      }
      return;
    }
    quest.tickId = setInterval(function () {
      var left = (quest.timerEndsAt - Date.now()) / 1000;
      updateQuestTestTimerUi(left);
      if (left <= 0) clearInterval(quest.tickId);
    }, 200);
    quest.timerId = setTimeout(function () {
      if (quest.dungeonActive || quest.phase === 'warmup' || quest.phase === 'exam' || quest.phase === 'dungeon') {
        finishDualProcessAnswer(true);
      } else {
        submitQuestTestAnswer(true);
      }
    }, ms);
  }

  function renderQuestTestQuestion() {
    var box = $('vocabQuestBody');
    if (!box) return;
    clearQuestTestTimer();
    if (quest.testIndex >= quest.testWords.length) {
      submitQuestTest();
      return;
    }
    quest.locked = false;
    quest.selectedChoice = null;
    quest.paused = false;
    quest.qStartedAt = Date.now();
    var w = quest.testWords[quest.testIndex];
    prefetchPronunciation(wordLabel(w));
    if (quest.testWords[quest.testIndex + 1]) {
      prefetchPronunciation(wordLabel(quest.testWords[quest.testIndex + 1]));
    }
    var q = buildTestQuestion(w, quest.testWords, quest.testIndex);
    quest.currentTestQ = q;
    var pct = Math.round((quest.testIndex / Math.max(1, quest.testWords.length)) * 100);
    box.innerHTML =
      '<div class="d-flex justify-content-between align-items-center" style="gap:0.5rem;flex-wrap:wrap;">' +
      '<strong>Daily test ' + (quest.testIndex + 1) + ' / ' + quest.testWords.length + '</strong></div>' +
      '<div class="vocab-progress"><span style="width:' + pct + '%"></span></div>' +
      '<div class="vocab-q-card has-timer">' +
      '<span class="vocab-quiz-timer" id="vocabQuestTestTimer" aria-live="polite">' + QUESTION_SECONDS + 's</span>' +
      '<span class="vocab-q-type">' + escapeHtml(quizTypeLabel(q.type)) + '</span>' +
      '<p class="vocab-q-prompt">' + escapeHtml(q.prompt).replace(/\n/g, '<br>') + '</p>' +
      '<div class="vocab-choices">' +
      q.choices.map(function (c, i) {
        return '<button type="button" class="vocab-choice" data-choice-i="' + i + '">' + escapeHtml(c) + '</button>';
      }).join('') +
      '</div>' +
      '<div class="vocab-actions vocab-q-actions">' +
      (!quest.pauseUsed
        ? '<button type="button" class="vocab-btn ghost" id="vocabQuestPauseBtn" title="One pause per test"><i class="fa-solid fa-pause"></i> Pause</button>'
        : '') +
      '<button type="button" class="vocab-btn" id="vocabQuestTestNextBtn" disabled>Next</button>' +
      '</div>' +
      '<div class="vocab-pause-overlay hidden" id="vocabQuestPauseOverlay">' +
      '<div class="vocab-pause-card">' +
      '<strong>Paused</strong>' +
      '<p>Timer is frozen. You get <strong>1 pause</strong> per test — bathroom breaks welcome.</p>' +
      '<button type="button" class="vocab-btn" id="vocabQuestResumeBtn"><i class="fa-solid fa-play"></i> Resume</button>' +
      '</div></div>' +
      '</div>';
    box.querySelectorAll('.vocab-choice').forEach(function (btn) {
      btn.addEventListener('click', function () {
        onSelectQuestTestChoice(Number(btn.getAttribute('data-choice-i')));
      });
    });
    var nextBtn = $('vocabQuestTestNextBtn');
    if (nextBtn) nextBtn.addEventListener('click', function () { submitQuestTestAnswer(false); });
    var pauseBtn = $('vocabQuestPauseBtn');
    if (pauseBtn) pauseBtn.addEventListener('click', pauseQuestTest);
    var resumeBtn = $('vocabQuestResumeBtn');
    if (resumeBtn) resumeBtn.addEventListener('click', resumeQuestTest);
    startQuestTestTimer();
  }

  function onSelectQuestTestChoice(choiceIndex) {
    if (quest.locked || quest.paused || !quest.currentTestQ) return;
    quest.selectedChoice = choiceIndex;
    var box = $('vocabQuestBody');
    var buttons = box ? box.querySelectorAll('.vocab-choice') : [];
    buttons.forEach(function (btn, i) {
      btn.classList.toggle('is-selected', i === choiceIndex);
    });
    var nextBtn = $('vocabQuestTestNextBtn');
    if (nextBtn) nextBtn.disabled = false;
  }

  /** @param {boolean} timedOut */
  function submitQuestTestAnswer(timedOut) {
    if (quest.locked || quest.paused || !quest.currentTestQ) return;
    quest.locked = true;
    clearQuestTestTimer();

    var q = quest.currentTestQ;
    var choiceIndex = quest.selectedChoice;
    var hasPick = choiceIndex != null && choiceIndex >= 0;
    var picked = hasPick ? q.choices[choiceIndex] : null;
    var correct = !!(hasPick && picked === q.correct);
    onAnswerFeedback(correct);
    quest.testAnswers.push({ correct: correct, word: q.word, timedOut: !!timedOut });

    var box = $('vocabQuestBody');
    var buttons = box ? box.querySelectorAll('.vocab-choice') : [];
    buttons.forEach(function (btn) { btn.disabled = true; });
    var nextBtn = $('vocabQuestTestNextBtn');
    if (nextBtn) nextBtn.disabled = true;
    var pauseBtn = $('vocabQuestPauseBtn');
    if (pauseBtn) pauseBtn.disabled = true;

    quest.testIndex += 1;
    renderQuestTestQuestion();
  }

  function submitQuestTest() {
    clearQuestTestTimer();
    renderQuestSubmitting('Scoring your set…');
    var correctCount = quest.testAnswers.filter(function (a) { return a.correct; }).length;
    var total = quest.testAnswers.length;
    var missed = quest.testAnswers.filter(function (a) { return !a.correct; }).map(function (a) { return a.word; });
    var seen = {};
    missed = missed.filter(function (w) {
      if (!w || !w.word_id || seen[w.word_id]) return false;
      seen[w.word_id] = true;
      return true;
    });

    apiFetch('/api/student/vocab/daily-test/submit', {
      method: 'POST',
      body: {
        correctCount: correctCount,
        totalCount: total,
        answers: quest.testAnswers.map(function (a) {
          var wid = a.word && a.word.word_id;
          var isRetry = !!(quest.isRetryAttempt || (wid && quest.retryWordIds[String(wid)]));
          return {
            wordId: wid,
            correct: !!a.correct,
            attempt: isRetry ? 'retry' : 'first',
            isRetry: isRetry
          };
        })
      }
    }).then(function (res) {
      if (!res.passed && missed.length) {
        renderMissedRestudyGate(res, correctCount, total, missed);
        return;
      }
      quest.isRetryAttempt = false;
      quest.retryWordIds = {};
      renderQuestDone(res, correctCount, total);
    }).catch(function (err) {
      var box = $('vocabQuestBody');
      if (box) box.innerHTML = '<p class="vocab-empty">Could not submit today\u2019s test: ' + escapeHtml(err.message || 'error') + '</p>';
    });
  }

  function renderMissedRestudyGate(res, correctCount, total, missed) {
    var box = $('vocabQuestBody');
    if (!box) return;
    clearQuestTestTimer();
    // Must NOT be 'idle' — refreshServerSummary() would call loadQuestInline()
    // and jump to "Study another set" / a new queue, wiping this restudy gate.
    quest.phase = 'restudy_gate';
    var promo = res.promotion || res.rating || {};
    var promoLine = promo.promotionScore != null
      ? '<p>Promotion score: <strong>' + promo.promotionScore + ' / ' + (promo.promotionScoreMax || 400) + '</strong>' +
        (promo.scoreDelta != null || promo.delta != null
          ? ' (' + ((promo.scoreDelta != null ? promo.scoreDelta : promo.delta) > 0 ? '+' : '') +
            (promo.scoreDelta != null ? promo.scoreDelta : promo.delta) + ')'
          : '') + '</p>'
      : '';
    var setAttempt = Number(res.setAttemptIndex) || 0;
    var maxFull = Number(res.maxFullRewardSetAttempts) || 2;
    // Failed attempt 2 → next pass is attempt 3 → no Lucky Draw / fewer dollars.
    var lucky = luckyDrawOn(res);
    var rewardWarn = (res.coach && res.coach.rewardBlocked)
      ? ''
      : setAttempt >= maxFull
      ? '<p class="vocab-reward-hint vocab-reward-reduced">' +
        (lucky
          ? 'Last Lucky Draw chance used. Clear next try — or this round gets no ticket and fewer dollars.'
          : 'Last full-reward chance used. Clear next try — or this round gets fewer dollars.') +
        '</p>'
      : setAttempt === 1
        ? '<p class="vocab-empty">' +
          (lucky ? 'Lucky Draw stays on' : 'Full dollars stay on') +
          ' for one more clear after this restudy.</p>'
        : '';
    box.innerHTML =
      '<div class="vocab-result">' +
      '<div class="vocab-tier-badge"><i class="fa-solid fa-rotate-left"></i> Review the ones you missed</div>' +
      '<h3>Score: ' + correctCount + ' / ' + total + ' (' + res.score + '%)</h3>' +
      promoLine +
      '<p>You need 100% to finish. Restudy the ' + missed.length +
      ' missed word' + (missed.length === 1 ? '' : 's') + ', then retest them (retry scoring applies).</p>' +
      coachSceneHtml(res.coach) +
      rewardWarn +
      '<div class="vocab-actions">' +
      '<button type="button" class="vocab-btn" id="vocabQuestRestudyBtn">Restudy missed words</button>' +
      '</div></div>';
    playResultMascot(false, '', res.coach);
    var btn = $('vocabQuestRestudyBtn');
    if (btn) btn.addEventListener('click', function () {
      // Keep Dual-Process (snack → speed warmup → hard exam), not the legacy Got-it + 4-choice path.
      startDualProcessSet(missed);
    });
    // Refresh stats/promo bar only — do not reload the quest body.
    refreshServerSummary();
  }

  /** Guest schools (e.g. Salt Morning) have no Lucky Draw. */
  function luckyDrawOn(res) {
    if (res && res.luckyDrawEnabled === false) return false;
    return !(state.summary && state.summary.luckyDrawEnabled === false);
  }

  function renderReducedRewardHint(res, hasDollarReward) {
    if (!(res && res.rewardReduced)) return '';
    var dollarBit = hasDollarReward
      ? ' Half dollars unlocked — claim below.'
      : ' Half dollars rounded down to zero this tier.';
    return '<p class="vocab-reward-hint vocab-reward-reduced">' +
      (luckyDrawOn(res) ? 'Late clear — no Lucky Draw this round.' : 'Late clear.') +
      dollarBit + '</p>';
  }

  function renderQuestDone(res, correctCount, total) {
    var box = $('vocabQuestBody');
    if (!box) return;
    clearQuestTestTimer();
    var passed = !!res.passed;
    var reward = res.reward;
    var dollarBonus = res.dollarBonus;
    quest.phase = passed ? 'done' : 'idle';
    if (passed) {
      quest.sessionsCompleted = res.sessionsCompleted != null ? res.sessionsCompleted : (quest.sessionsCompleted + 1);
      quest.maxSessions = res.maxSessions != null ? Number(res.maxSessions) : (quest.maxSessions || 3);
      quest.alreadyPassedToday = true;
      quest.dailyComplete = !!res.dailyComplete ||
        (quest.sessionsCompleted >= quest.maxSessions);
      applyMoreTodayFlags(res);
    }
    var mastery = res.mastery || (res.rating && res.rating.mastery);
    var promo = res.promotion || res.rating || {};
    var canMore = !!(passed && res.canStartAnother !== false && !quest.dailyComplete);
    var hasSpinReward = !!(passed && reward && (reward.tier || reward.prizeText));
    var hasDollarReward = !!(passed && dollarBonus && Number(dollarBonus.amount) > 0);
    var promoScore = promo.promotionScore != null ? promo.promotionScore : null;
    var promoMax = promo.promotionScoreMax || 400;
    var scoreDelta = promo.scoreDelta != null ? promo.scoreDelta : promo.delta;
    var reducedHint = renderReducedRewardHint(res, hasDollarReward);
    var statsHtml = renderSetStatsHtml(res);
    quest.setStartedAt = 0;
    playSfx(passed ? 'clear' : 'fail');
    celebrateSetResult(res);

    if (passed && quest.dailyComplete) {
      box.innerHTML =
        renderDailyMissionCompleteHtml({
          sessionsCompleted: quest.sessionsCompleted,
          maxSessions: quest.maxSessions,
          canRequestMore: res.canRequestMore,
          nextMoreGrant: res.nextMoreGrant
        }) +
        '<div class="vocab-result" style="margin-top:0.85rem;">' +
        '<h3>Final set: ' + correctCount + ' / ' + total + ' (' + res.score + '%)</h3>' +
        statsHtml +
        coachSceneHtml(res.coach) +
        '<div id="vocabRewardStage" class="vocab-reward-stage">' +
        (hasSpinReward
          ? '<p class="vocab-reward-hint">Your Lucky Draw ticket is ready — open it!</p>' +
            '<div class="vocab-actions" style="justify-content:center;">' +
            '<button type="button" class="vocab-btn vocab-reward-spin-btn" id="vocabOpenLuckyBtn">' +
            '<i class="fa-solid fa-dice"></i> Open Lucky Draw</button></div>'
          : reducedHint) +
        '</div></div>';
      wireMoreTodayButton(box);
      if (res.coach && res.coach.rewardBlocked) playResultMascot(true, '', res.coach);
      else {
        oliReact('cheer', 'MISSION COMPLETE! 🎉', 3500);
        speakCoach(res.coach, 3800);
      }

      if (hasSpinReward) {
        var openBtnDone = $('vocabOpenLuckyBtn');
        if (openBtnDone) {
          openBtnDone.addEventListener('click', function () {
            runVocabRewardCeremony(reward, hasDollarReward ? dollarBonus : null);
          });
        }
      } else if (hasDollarReward) {
        showVocabDollarClaimButton(dollarBonus);
      }
      refreshServerSummary().then(function (sum) {
        var rating = res.rating || res.promotion || {};
        var unlocked = !!(res.rating && res.rating.promotionTestUnlocked);
        if (maybeShowTierChangeFx(rating, { skipPromote: unlocked })) return;
        if (unlocked) maybeShowPromotionNotifications(sum || {
          notifyUnlock: true,
          nextTierName: res.rating.nextTierName || state.nextTierName,
          placementDone: true,
          promotionTestStatus: 'AVAILABLE'
        });
      });
      return;
    }

    playResultMascot(passed, 'Set clear! 🎉', res.coach);
    box.innerHTML =
      '<div class="vocab-result vocab-result-celebrate">' +
      (coachSceneHtml(res.coach) || oliInlineHtml(passed ? 'cheer' : 'sad')) +
      '<div class="vocab-tier-badge"><i class="fa-solid ' + (passed ? 'fa-trophy' : 'fa-rotate-left') + '"></i> ' +
      (passed ? 'Set complete!' : 'Almost there') + '</div>' +
      '<h3>Score: ' + correctCount + ' / ' + total + ' (' + res.score + '%)</h3>' +
      statsHtml +
      '<p>Pass threshold: ' + res.threshold + '%</p>' +
      (passed
        ? '<p class="vocab-empty">' + quest.sessionsCompleted + ' / ' + quest.maxSessions + ' sets today</p>'
        : '') +
      (res.rating && res.rating.promotionTestUnlocked
        ? '<p class="vocab-promo-unlock-line">🔥 Promotion Test unlocked — prove your tier!</p>'
        : '') +
      (res.rating && res.rating.demoted === 'down'
        ? '<p>Tier dropped → ' +
          escapeHtml(res.rating.tierLabel || formatTierLabel(res.rating.tierName, res.rating.promotionScore) || res.rating.tierName) +
          ' · re-entry at 390</p>'
        : '') +
      (res.rating && res.rating.subDemoted === 'down' && res.rating.demoted !== 'down'
        ? '<p>Tier dropped → ' +
          escapeHtml(res.rating.toTierLabel || res.rating.tierLabel || '') + '</p>'
        : '') +
      (res.rating && res.rating.subPromoted === 'up'
        ? '<p>🎉 Tier up! ' +
          escapeHtml(res.rating.fromTierLabel || '') + ' → ' +
          escapeHtml(res.rating.toTierLabel || res.rating.tierLabel || '') + '</p>'
        : '') +
      (promo.skillTier
        ? '<p>' + ebImg('vocab-set', 'eb-img-xs') + 'Words level <strong>' + promo.skillTier.vocabLevel.toFixed(2) + '</strong> · Avg <strong>' +
          promo.skillTier.average.toFixed(2) + ' / ' + promo.skillTier.unlockAt.toFixed(2) + '</strong></p>'
        : '') +
      (promoScore != null && !promo.skillTier
        ? '<p>Promotion score: <strong>' + promoScore + ' / ' + promoMax + '</strong>' +
          (scoreDelta != null ? ' (' + (scoreDelta > 0 ? '+' : '') + scoreDelta + ')' : '') +
          (promo.shieldCount > 0 ? ' · Shield ' + promo.shieldCount + ' set' + (promo.shieldCount === 1 ? '' : 's') : '') + '</p>'
        : '') +
      (mastery
        ? '<p class="vocab-empty">Bank mastery: ' + mastery.mastered + ' / ' + mastery.tierWords + ' (' + mastery.percent + '%)</p>'
        : '') +
      '<div id="vocabRewardStage" class="vocab-reward-stage">' +
      (hasSpinReward
        ? '<p class="vocab-reward-hint">Your Lucky Draw ticket is ready — open it!</p>' +
          '<div class="vocab-actions" style="justify-content:center;">' +
          '<button type="button" class="vocab-btn vocab-reward-spin-btn" id="vocabOpenLuckyBtn">' +
          '<i class="fa-solid fa-dice"></i> Open Lucky Draw</button></div>'
        : (passed
          ? (reducedHint || ((res.coach && res.coach.lines && res.coach.lines.length) ? '' : '<p class="vocab-empty">Set saved.</p>'))
          : '')) +
      '</div>' +
      (canMore
        ? '<div class="vocab-actions" style="justify-content:center;margin-top:0.85rem;" id="vocabAnotherSetWrap">' +
          '<button type="button" class="vocab-btn secondary" id="vocabAnotherSetBtn">Study another set (' +
          (quest.maxSessions - quest.sessionsCompleted) + ' left)</button></div>'
        : '') +
      '</div>';

    if (res.comboDay) {
      setTimeout(function () {
        playSfx('combo');
        showVocabToast('<span class="vocab-toast-icon">' + ebImg('combo-day', 'eb-img-toast') + '</span><span><strong>Combo Day!</strong><br>Vocab + Reading today: +' + (res.comboDay.xp || 10) + ' XP</span>', 'is-combo', 4200);
      }, 1600);
    }

    if (canMore) {
      var again = $('vocabAnotherSetBtn');
      if (again) again.addEventListener('click', function () {
        quest.forceAnotherSet = !readingOn();
        quest.phase = 'idle';
        loadQuestInline();
      });
    }

    if (hasSpinReward) {
      var openBtn = $('vocabOpenLuckyBtn');
      if (openBtn) {
        openBtn.addEventListener('click', function () {
          runVocabRewardCeremony(reward, hasDollarReward ? dollarBonus : null);
        });
      }
    } else if (hasDollarReward) {
      showVocabDollarClaimButton(dollarBonus);
    }

    if (passed || res.rating || res.promotion) {
      refreshServerSummary().then(function (sum) {
        var rating = res.rating || res.promotion || {};
        var unlocked = (res.rating && res.rating.promotionTestUnlocked) ||
          (res.promotion && res.promotion.promotionTestUnlocked) ||
          (sum && sum.notifyUnlock);
        if (maybeShowTierChangeFx(rating, { skipPromote: !!unlocked })) return;
        if (unlocked) {
          maybeShowPromotionNotifications(sum || {
            notifyUnlock: true,
            nextTierName: (res.rating && res.rating.nextTierName) || state.nextTierName,
            placementDone: true,
            promotionTestStatus: 'AVAILABLE',
            studentName: sum && sum.studentName
          });
        }
      });
    }
  }

  function showVocabDollarClaimButton(dollarBonus) {
    var stage = $('vocabRewardStage');
    if (!stage || !dollarBonus) return;
    stage.innerHTML =
      '<p class="vocab-reward-hint">Tier dollar bonus unlocked!</p>' +
      '<div class="vocab-actions" style="justify-content:center;">' +
      '<button type="button" class="vocab-btn vocab-reward-dollar-btn" id="vocabClaimDollarBtn">' +
      '<i class="fa-solid fa-sack-dollar"></i> Claim $' +
      escapeHtml(String(dollarBonus.amount)) + '</button></div>';
    var btn = $('vocabClaimDollarBtn');
    if (btn) {
      btn.addEventListener('click', function () {
        runVocabDollarCeremony(dollarBonus);
      });
    }
  }

  function runVocabRewardCeremony(reward, dollarBonus) {
    var openBtn = $('vocabOpenLuckyBtn');
    if (openBtn) openBtn.disabled = true;
    var tier = (reward && reward.tier) || 'Prize';
    var prize = (reward && reward.prizeText) || 'Mystery Prize';
    var done = function () {
      var stage = $('vocabRewardStage');
      if (stage) {
        stage.innerHTML =
          '<p class="vocab-reward-won"><strong>' + escapeHtml(tier) + '</strong> — “' +
          escapeHtml(prize) + '”</p>';
      }
      if (dollarBonus && Number(dollarBonus.amount) > 0) {
        showVocabDollarClaimButton(dollarBonus);
      }
      try {
        if (typeof root.refreshStudentLuckyDraw === 'function') root.refreshStudentLuckyDraw();
      } catch (e) { /* ignore */ }
    };
    function tryReveal(attempt) {
      var effects = root.MrParkLuckyEffects;
      if (effects && typeof effects.revealSpin === 'function') {
        Promise.resolve(effects.revealSpin(tier, prize, {
          title: 'Vocab reward!',
          sub: 'Feeling lucky?',
          resultSub: 'Ticket added to your Lucky Draw.',
          doneLabel: 'Collect!'
        })).then(done).catch(function () {
          if (openBtn) openBtn.disabled = false;
          done();
        });
        return;
      }
      if (attempt < 8) {
        setTimeout(function () { tryReveal(attempt + 1); }, 150);
        return;
      }
      console.warn('[vocab] MrParkLuckyEffects.revealSpin missing — showing plain reward');
      done();
    }
    tryReveal(0);
  }

  function runVocabDollarCeremony(dollarBonus) {
    var btn = $('vocabClaimDollarBtn');
    if (btn) btn.disabled = true;
    var amount = Number(dollarBonus && dollarBonus.amount) || 0;
    var tierName = (dollarBonus && dollarBonus.tierName) || '';
    var finish = function () {
      var stage = $('vocabRewardStage');
      if (stage) {
        stage.innerHTML =
          '<p class="vocab-reward-won">💵 You collected <strong>+$' +
          escapeHtml(String(amount)) + '</strong>' +
          (tierName ? ' (' + escapeHtml(tierName) + ' tier)' : '') + '!</p>';
      }
    };
    function tryCelebrate(attempt) {
      var effects = root.MrParkLuckyEffects;
      if (effects && typeof effects.celebrateDollars === 'function') {
        Promise.resolve(effects.celebrateDollars(amount, {
          tierName: tierName,
          message: tierName
            ? ('Nice work — ' + tierName + ' tier bonus!')
            : 'Nice work — tier dollar bonus!'
        })).then(finish).catch(finish);
        return;
      }
      if (attempt < 8) {
        setTimeout(function () { tryCelebrate(attempt + 1); }, 150);
        return;
      }
      console.warn('[vocab] MrParkLuckyEffects.celebrateDollars missing — showing plain dollar text');
      finish();
    }
    tryCelebrate(0);
  }

  /* ---------- Reading Booster (English Booster) ---------- */
  var rd = { set: null, idx: 0, answers: {}, qStartedAt: 0, startedAt: 0, tickId: null, lastMinute: 0, submitting: false };

  function readingOn() {
    return !!(state.summary && state.summary.readingEnabled);
  }

  function boosterName() {
    return readingOn() ? 'English Booster' : 'Vocab Booster';
  }

  function applyBoosterBrand() {
    var shell = $('vocabShell');
    if (!shell) return;
    var title = shell.querySelector('.card-title');
    if (title) title.innerHTML = '<i class="fa-solid fa-rocket"></i> ' + boosterName();
    shell.querySelectorAll('.vocab-kicker').forEach(function (el) { el.textContent = boosterName(); });
  }

  function todaySlots() {
    var t = (state.summary && state.summary.today) || {};
    return {
      used: quest.sessionsCompleted || Number(t.sessionsCompleted) || 0,
      max: quest.maxSessions || Number(t.maxSessions) || 3,
      vocab: Number(t.vocabSets) || 0,
      reading: Number(t.readingSets) || 0,
      combo: !!t.comboDayAwarded
    };
  }

  function slotDotsHtml(slots) {
    var dots = '';
    for (var i = 0; i < slots.max; i++) {
      dots += '<span class="eb-slot-dot' + (i < slots.used ? ' is-used' : '') + '"></span>';
    }
    return '<div class="eb-slots" aria-label="' + slots.used + ' of ' + slots.max + ' sets used">' +
      '<span class="eb-slot-dots">' + dots + '</span>' +
      '<span class="eb-slot-split">' + ebImg('vocab-set', 'eb-img-xs') + slots.vocab +
      '<span class="eb-slot-sep">·</span>' + ebImg('reading-set', 'eb-img-xs') + slots.reading + '</span></div>';
  }

  function comboHintHtml(slots) {
    var icon = ebImg('combo-day', 'eb-img-combo');
    if (slots.combo) return '<p class="eb-combo-hint is-done">' + icon + '<span>Combo Day cleared today (+10 XP)</span></p>';
    if (slots.vocab >= 1 && slots.reading === 0) return '<p class="eb-combo-hint">' + icon + '<span>Clear 1 Reading set for <strong>Combo Day +10 XP</strong></span></p>';
    if (slots.reading >= 1 && slots.vocab === 0) return '<p class="eb-combo-hint">' + icon + '<span>Clear 1 Vocab set for <strong>Combo Day +10 XP</strong></span></p>';
    return '<p class="eb-combo-hint">' + icon + '<span>Clear 1 Vocab + 1 Reading today for <strong>Combo Day +10 XP</strong></span></p>';
  }

  function renderSetChooser(box) {
    quest.phase = 'done';
    var slots = todaySlots();
    var left = Math.max(0, slots.max - slots.used);
    var locked = !!quest.readingRequired;
    var reopened = !locked && slots.reading === 0 && left === 1 && quest.readingFails >= 2;
    box.innerHTML =
      '<div class="vocab-result eb-chooser">' +
      '<div class="eb-chooser-head">' + ebImg('todays-sets', 'eb-img-head') + '<span>Today\u2019s sets</span></div>' +
      slotDotsHtml(slots) +
      '<p class="vocab-empty">' + (locked
        ? 'Last set today is a <strong>Reading Booster</strong> — you\u2019ve got this!'
        : left + (left === 1 ? ' set' : ' sets') + ' left today — pick one!') + '</p>' +
      '<div class="eb-choose-grid">' +
      '<button type="button" class="eb-choose-btn is-vocab' + (locked ? ' is-locked' : '') + '" id="ebPickVocab"' + (quest.queue.length ? '' : ' disabled') + '>' +
      ebImg('vocab-set', 'eb-choose-art') + '<strong>Vocab Booster</strong><span class="eb-choose-sub">' +
      (locked ? '<i class="fa-solid fa-lock"></i> Clear 1 Reading first' : (quest.queue.length ? (quest.targetCount || 10) + ' words' : 'No words right now')) + '</span>' +
      (locked ? '' : '<span class="eb-choose-go">Let\u2019s go!</span>') + '</button>' +
      '<button type="button" class="eb-choose-btn is-reading" id="ebPickReading">' +
      ebImg('reading-set', 'eb-choose-art') + '<strong>Reading Booster</strong><span class="eb-choose-sub">5 questions</span>' +
      '<span class="eb-choose-go">Let\u2019s go!</span></button>' +
      '</div>' +
      (reopened ? '<p class="vocab-reward-hint">Tough passages today! Vocab Booster is open again.</p>' : '') +
      comboHintHtml(slots) +
      '</div>';
    oliReact('happy', locked
      ? 'One Reading Booster to finish today!'
      : (slots.used ? 'Next set — words or reading?' : 'Words or reading — your pick!'), 3000);
    var v = $('ebPickVocab');
    if (v) v.addEventListener('click', function () {
      quest.forceAnotherSet = true;
      quest.phase = 'idle';
      loadQuestInline();
    });
    var r = $('ebPickReading');
    if (r) r.addEventListener('click', function () {
      if (state.summary && !state.summary.readingPlacementDone) renderReadingCheckIntro();
      else startReadingSet();
    });
    afterVocabDomChange();
  }

  /* Reading check: adaptive placement for reading_level (no XP, no slot). */
  var rp = { answers: [], item: null, choice: -1, qNo: 1, max: 8, busy: false };

  function renderReadingCheckIntro() {
    var box = $('vocabQuestBody');
    if (!box) return;
    quest.phase = 'reading';
    box.innerHTML =
      '<div class="vocab-result eb-chooser">' +
      oliInlineHtml('think') +
      '<div class="vocab-tier-badge"><i class="fa-solid fa-book-open"></i> Quick reading check</div>' +
      '<p>Up to <strong>10 short passages</strong>, one question each. It finds your reading level so sets feel just right.</p>' +
      '<p class="vocab-empty">No XP, no set used. Take your time — there is no timer.</p>' +
      '<div class="vocab-actions" style="justify-content:center;">' +
      '<button type="button" class="vocab-btn" id="ebCheckStart">Start check</button>' +
      '<button type="button" class="vocab-btn ghost" id="ebCheckSkip">Skip — start at my word level</button>' +
      '<button type="button" class="vocab-btn secondary" id="ebBackBtn">Back</button>' +
      '</div></div>';
    oliReact('think', 'Let\u2019s see how you read! 📖', 3000);
    $('ebCheckStart').addEventListener('click', function () {
      rp.answers = [];
      rp.busy = false;
      readingCheckStep();
    });
    $('ebCheckSkip').addEventListener('click', function () {
      apiFetch('/api/student/reading/placement/skip', { method: 'POST', body: {} })
        .then(function () {
          if (state.summary) state.summary.readingPlacementDone = true;
          startReadingSet();
        })
        .catch(function (e) { showVocabToast('<span>' + escapeHtml(e.message || 'Error') + '</span>', '', 3000); });
    });
    $('ebBackBtn').addEventListener('click', backToChooser);
  }

  function readingCheckStep() {
    var box = $('vocabQuestBody');
    if (!box || rp.busy) return;
    rp.busy = true;
    if (!rp.answers.length) box.innerHTML = '<p class="vocab-empty">Picking a passage…</p>';
    apiFetch('/api/student/reading/placement/next', { method: 'POST', body: { answers: rp.answers } })
      .then(function (res) {
        rp.busy = false;
        if (res.done) {
          renderReadingCheckDone(res);
          return;
        }
        rp.item = res.item;
        rp.qNo = res.questionNumber;
        rp.max = res.maxQuestions || 10;
        rp.choice = -1;
        rp.shownAt = Date.now();
        renderReadingCheckItem();
      })
      .catch(function (e) {
        rp.busy = false;
        box.innerHTML = '<div class="vocab-result"><p class="vocab-empty">' + escapeHtml(e.message || 'Error') + '</p>' +
          '<div class="vocab-actions" style="justify-content:center;"><button type="button" class="vocab-btn secondary" id="ebBackBtn">Back</button></div></div>';
        $('ebBackBtn').addEventListener('click', backToChooser);
      });
  }

  function renderReadingCheckItem() {
    var box = $('vocabQuestBody');
    var it = rp.item;
    if (!box || !it) return;
    var pct = Math.round(((rp.qNo - 1) / rp.max) * 100);
    box.innerHTML =
      '<div class="eb-read-head"><span class="eb-mode-badge is-deep">' + ebImg('reading-set', 'eb-img-xs') + 'Reading check</span>' +
      '<strong>Question ' + rp.qNo + ' / up to ' + rp.max + '</strong></div>' +
      '<div class="vocab-progress"><span style="width:' + pct + '%"></span></div>' +
      passageHtml(it.passage, false) +
      '<div class="vocab-q-card eb-q-card">' +
      '<span class="vocab-q-type">' + escapeHtml(readingTypeLabel(it.type)) + '</span>' +
      '<p class="vocab-q-prompt">' + escapeHtml(it.prompt) + '</p>' +
      '<div class="vocab-choices eb-choices">' +
      it.options.map(function (c, i) {
        return '<button type="button" class="vocab-choice" data-choice-i="' + i + '"><span class="eb-opt-letter">' +
          'ABCD'.charAt(i) + '</span>' + escapeHtml(c) + '</button>';
      }).join('') +
      '</div><div class="vocab-actions vocab-q-actions"><span></span>' +
      '<button type="button" class="vocab-btn" id="ebCheckNext" disabled>Next</button></div></div>';
    box.querySelectorAll('.eb-choices .vocab-choice').forEach(function (btn) {
      btn.addEventListener('click', function () {
        rp.choice = Number(btn.getAttribute('data-choice-i'));
        box.querySelectorAll('.eb-choices .vocab-choice').forEach(function (b, k) { b.classList.toggle('is-selected', k === rp.choice); });
        $('ebCheckNext').disabled = false;
        playSfx('pop');
      });
    });
    $('ebCheckNext').addEventListener('click', function () {
      if (rp.choice < 0) return;
      rp.answers.push({ questionId: it.questionId, choice: rp.choice, ms: Date.now() - (rp.shownAt || Date.now()) });
      this.disabled = true;
      readingCheckStep();
      afterVocabDomChange();
    });
  }

  function renderReadingCheckDone(res) {
    var box = $('vocabQuestBody');
    if (!box) return;
    quest.phase = 'done';
    if (state.summary) state.summary.readingPlacementDone = true;
    playSfx('clear');
    oliReact('cheer', 'Reading level found! 🎉', 3000);
    box.innerHTML =
      '<div class="vocab-result vocab-result-celebrate">' +
      oliInlineHtml('cheer') +
      '<div class="vocab-tier-badge"><i class="fa-solid fa-book-open"></i> Reading check done</div>' +
      '<h3>' + res.correctCount + ' / ' + res.totalCount + ' correct</h3>' +
      '<p>Your reading sets start at <strong>Grade ' + res.contentGrade + '</strong>. They adjust as you read.</p>' +
      (res.tierName ? '<p>Your starting tier: <strong>' + escapeHtml(res.tierName) + '</strong> (words + reading)</p>' : '') +
      '<div class="vocab-actions" style="justify-content:center;">' +
      '<button type="button" class="vocab-btn" id="ebFirstSet">Start a Reading set</button>' +
      '<button type="button" class="vocab-btn secondary" id="ebBackBtn">Back</button></div></div>';
    $('ebFirstSet').addEventListener('click', startReadingSet);
    $('ebBackBtn').addEventListener('click', backToChooser);
    refreshServerSummary();
  }

  function backToChooser() {
    clearReadingTick();
    quest.forceAnotherSet = false;
    quest.phase = 'idle';
    loadQuestInline();
  }

  function clearReadingTick() {
    if (rd.tickId) clearInterval(rd.tickId);
    rd.tickId = null;
  }

  function startReadingTick() {
    clearReadingTick();
    rd.lastMinute = Math.floor((Date.now() - rd.startedAt) / 60000);
    rd.tickId = setInterval(function () {
      var ms = Date.now() - rd.startedAt;
      var clock = $('ebReadClock');
      if (clock) clock.textContent = '⏱ ' + formatDuration(ms);
      var minute = Math.floor(ms / 60000);
      if (minute > rd.lastMinute) {
        rd.lastMinute = minute;
        oliSay('⏱ ' + minute + (minute === 1 ? ' minute' : ' minutes') + ' — no rush, read carefully.', 2600);
      }
    }, 1000);
  }

  function startReadingSet() {
    var box = $('vocabQuestBody');
    if (!box) return;
    quest.phase = 'reading';
    box.innerHTML = '<p class="vocab-empty">Picking your passages…</p>';
    apiFetch('/api/student/reading/set?_=' + Date.now())
      .then(function (set) {
        rd.set = set;
        rd.answers = {};
        rd.checks = {};
        rd.checking = false;
        rd.pendingChoice = null;
        set.questions.forEach(function (q) {
          if (q.check) {
            rd.checks[q.questionId] = q.check;
            rd.answers[q.questionId] = { choice: -1, ms: 0 };
          }
        });
        rd.idx = 0;
        while (rd.idx < set.questions.length - 1 && rd.checks[set.questions[rd.idx].questionId] &&
          rd.checks[set.questions[rd.idx].questionId].done) rd.idx += 1;
        rd.submitting = false;
        rd.startedAt = Date.now();
        quest.setStartedAt = rd.startedAt;
        oliResetCombo();
        oliReact('think', set.mode === 'DEEP'
          ? 'Deep Dive! 🤿 Read the whole passage first.'
          : 'Sprint! ⚡ 5 short reads, 1 question each.', 3200);
        startReadingTick();
        renderReadingQuestion();
      })
      .catch(function (err) {
        quest.phase = 'done';
        box.innerHTML =
          '<div class="vocab-result"><p class="vocab-empty">' + escapeHtml(err.message || 'Could not load a reading set.') + '</p>' +
          '<div class="vocab-actions" style="justify-content:center;"><button type="button" class="vocab-btn secondary" id="ebBackBtn">Back</button></div></div>';
        var b = $('ebBackBtn');
        if (b) b.addEventListener('click', backToChooser);
      });
  }

  /** Regex that finds `quote` in the passage despite whitespace / curly-quote differences. */
  function evidencePattern(quote) {
    var src = String(quote || '').trim().split(/\s+/).map(function (w) {
      return w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['\u2018\u2019]/g, '[\'\u2018\u2019]').replace(/["\u201c\u201d]/g, '["\u201c\u201d]');
    }).join('\\s+');
    return src ? new RegExp(src, 'i') : null;
  }

  function highlightedParagraph(t, re) {
    var m = re ? re.exec(t) : null;
    if (!m) return escapeHtml(t);
    return escapeHtml(t.slice(0, m.index)) + '<mark class="eb-evidence">' + escapeHtml(m[0]) + '</mark>' +
      escapeHtml(t.slice(m.index + m[0].length));
  }

  function passageHtml(p, deep, evidence) {
    if (!p) return '';
    var paras = String(p.text || '').split(/\n\s*\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    var re = evidence ? evidencePattern(evidence) : null;
    return '<article class="eb-passage' + (deep ? ' is-deep' : '') + '">' +
      '<header><span class="eb-passage-genre">' + escapeHtml(p.genre || '') + '</span>' +
      '<h4>' + escapeHtml(p.title || '') + '</h4></header>' +
      paras.map(function (t) { return '<p>' + highlightedParagraph(t, re) + '</p>'; }).join('') +
      '</article>';
  }

  function readingTypeLabel(type) {
    return {
      MAIN_IDEA: 'Main idea', DETAIL: 'Detail', INFERENCE: 'Inference', VOCAB_IN_CONTEXT: 'Word in context',
      AUTHOR_PURPOSE: 'Author\u2019s purpose', CHARACTER: 'Character', SEQUENCE: 'Sequence', TEXT_STRUCTURE: 'Text structure'
    }[type] || 'Reading';
  }

  function noteReadingTime() {
    var q = rd.set && rd.set.questions[rd.idx];
    if (!q || !rd.qStartedAt) return;
    var a = rd.answers[q.questionId] || { choice: -1, ms: 0 };
    a.ms += Date.now() - rd.qStartedAt;
    rd.answers[q.questionId] = a;
    rd.qStartedAt = 0;
  }

  function renderReadingQuestion() {
    var box = $('vocabQuestBody');
    var set = rd.set;
    if (!box || !set) return;
    var q = set.questions[rd.idx];
    var deep = set.mode === 'DEEP';
    var passage = deep ? set.passages[0] : set.passages.filter(function (p) { return p.id === q.passageId; })[0];
    var total = set.questions.length;
    var check = rd.checks[q.questionId] || null;
    var done = !!(check && check.done);
    var wrong = (check && check.wrongChoices) || [];
    var chosen = done ? -1 : (rd.pendingChoice != null ? rd.pendingChoice : -1);
    var showEvidence = !!(check && check.evidence && !(done && check.firstCorrect));
    var last = rd.idx === total - 1;
    rd.qStartedAt = Date.now();
    var dots = set.questions.map(function (x, i) {
      var c = rd.checks[x.questionId];
      var cls = c && c.done ? (c.firstCorrect ? ' is-right' : ' is-miss') : '';
      return '<span class="eb-step' + (i === rd.idx ? ' is-current' : '') + (c && c.done ? ' is-done' : '') + cls + '"></span>';
    }).join('');
    box.innerHTML =
      '<div class="eb-read-head">' +
      '<span class="eb-mode-badge ' + (deep ? 'is-deep' : 'is-sprint') + '">' + (deep ? '🤿 Deep Dive' : '⚡ Sprint') + '</span>' +
      '<strong>Question ' + (rd.idx + 1) + ' / ' + total + '</strong>' +
      '<span class="eb-read-clock" id="ebReadClock">⏱ ' + formatDuration(Date.now() - rd.startedAt) + '</span>' +
      '</div>' +
      '<div class="eb-steps">' + dots + '</div>' +
      passageHtml(passage, deep, showEvidence ? check.evidence : '') +
      '<div class="vocab-q-card eb-q-card">' +
      '<span class="vocab-q-type">' + escapeHtml(readingTypeLabel(q.type)) + '</span>' +
      '<p class="vocab-q-prompt">' + escapeHtml(q.prompt) + '</p>' +
      '<div class="vocab-choices eb-choices">' +
      q.options.map(function (c, i) {
        var cls = '';
        if (done && i === check.correctIndex) cls = ' is-correct';
        else if (wrong.indexOf(i) !== -1) cls = ' is-wrong';
        else if (i === chosen) cls = ' is-selected';
        var off = done || wrong.indexOf(i) !== -1;
        return '<button type="button" class="vocab-choice' + cls + '" data-choice-i="' + i + '"' + (off ? ' disabled' : '') + '>' +
          '<span class="eb-opt-letter">' + 'ABCD'.charAt(i) + '</span>' + escapeHtml(c) + '</button>';
      }).join('') +
      '</div>' +
      readingFeedbackHtml(q, check) +
      '<div class="vocab-actions vocab-q-actions">' +
      (done
        ? '<button type="button" class="vocab-btn" id="ebNextBtn">' + (last ? 'See my results' : 'Next question') +
          ' <i class="fa-solid fa-arrow-right"></i></button>'
        : '<button type="button" class="vocab-btn" id="ebCheckBtn"' + (chosen >= 0 ? '' : ' disabled') + '>' +
          (check && check.tries ? 'Try again' : 'Check') + '</button>') +
      '</div></div>';
    if (showEvidence && !done) {
      var mark = box.querySelector('.eb-evidence');
      if (mark) scrollVocabNode(mark);
    }
    box.querySelectorAll('.eb-choices .vocab-choice').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.disabled || rd.checking) return;
        var i = Number(btn.getAttribute('data-choice-i'));
        rd.pendingChoice = i;
        box.querySelectorAll('.eb-choices .vocab-choice').forEach(function (b, k) {
          if (!b.disabled) b.classList.toggle('is-selected', k === i);
        });
        var cb = $('ebCheckBtn');
        if (cb) cb.disabled = false;
        playSfx('pop');
      });
    });
    var checkBtn = $('ebCheckBtn');
    if (checkBtn) checkBtn.addEventListener('click', function () { checkReadingAnswer(q); });
    var nextBtn = $('ebNextBtn');
    if (nextBtn) nextBtn.addEventListener('click', function () {
      rd.pendingChoice = null;
      if (last) {
        submitReadingSet();
        return;
      }
      rd.idx += 1;
      renderReadingQuestion();
      // Only fix the rare “jumped below the card” case — don’t yank back to the top.
      afterVocabDomChange();
    });
  }

  function readingFeedbackHtml(q, check) {
    if (!check || !check.tries) return '';
    if (!check.done) {
      return '<div class="eb-feedback is-retry"><strong>Not quite — one more try!</strong>' +
        '<span>' + (check.evidence
          ? 'Read the <mark class="eb-evidence">highlighted part</mark> of the passage again, then pick another answer.'
          : 'Read the passage again and think about the whole text. Then pick another answer.') + '</span></div>';
    }
    var why = (check.explanationEn ? '<span class="eb-feedback-why">' + escapeHtml(check.explanationEn) + '</span>' : '') +
      (check.explanationKo ? '<span class="eb-feedback-why is-ko">' + escapeHtml(check.explanationKo) + '</span>' : '');
    if (check.firstCorrect) return '<div class="eb-feedback is-right"><strong>Correct!</strong>' + why + '</div>';
    if (check.finalCorrect) {
      return '<div class="eb-feedback is-fixed"><strong>You found it! +' + ((rd.set.scoring && rd.set.scoring.retryFix) || 1) +
        ' XP for fixing it</strong>' + why + '</div>';
    }
    return '<div class="eb-feedback is-wrong"><strong>The answer is ' + 'ABCD'.charAt(check.correctIndex) + '.</strong>' + why + '</div>';
  }

  function checkReadingAnswer(q) {
    if (rd.checking || rd.pendingChoice == null) return;
    noteReadingTime();
    rd.checking = true;
    var choice = rd.pendingChoice;
    var btn = $('ebCheckBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
    apiFetch('/api/student/reading/check', { method: 'POST', body: { questionId: q.questionId, choice: choice } })
      .then(function (res) {
        rd.checking = false;
        var firstTry = !rd.checks[q.questionId];
        rd.checks[q.questionId] = res;
        var a = rd.answers[q.questionId] || { choice: -1, ms: 0 };
        if (firstTry) a.choice = choice;
        rd.answers[q.questionId] = a;
        rd.pendingChoice = null;
        if (res.correct) {
          if (firstTry) playSfx(oliOnAnswer(true));
          else { playSfx('clear'); oliReact('cheer', 'You found it! 🔍', 1800); }
        } else if (!res.done) {
          playSfx('fuzzy');
          oli.combo = 0;
          oliReact('think', 'Look at the highlighted part 🔍', 2200);
        } else {
          playSfx(oliOnAnswer(false));
        }
        renderReadingQuestion();
      })
      .catch(function (err) {
        rd.checking = false;
        if (btn) { btn.disabled = false; btn.textContent = 'Check'; }
        oliSay(err.message || 'Could not check — try again.', 2400);
      });
  }

  function submitReadingSet() {
    if (rd.submitting || !rd.set) return;
    rd.submitting = true;
    clearReadingTick();
    quest.phase = 'submitting';
    renderQuestSubmitting('Checking your answers…');
    var answers = rd.set.questions.map(function (q) {
      var a = rd.answers[q.questionId] || { choice: -1, ms: 0 };
      return { questionId: q.questionId, choice: a.choice, ms: Math.round(a.ms) };
    });
    apiFetch('/api/student/reading/submit', { method: 'POST', body: { answers: answers } })
      .then(renderReadingDone)
      .catch(function (err) {
        rd.submitting = false;
        quest.phase = 'reading';
        var box = $('vocabQuestBody');
        if (!box) return;
        box.innerHTML =
          '<div class="vocab-result"><p class="vocab-empty">Could not submit: ' + escapeHtml(err.message || 'error') + '</p>' +
          '<div class="vocab-actions" style="justify-content:center;"><button type="button" class="vocab-btn" id="ebRetrySubmit">Try again</button></div></div>';
        var b = $('ebRetrySubmit');
        if (b) b.addEventListener('click', submitReadingSet);
      });
  }

  function readingReviewHtml(review, open) {
    return '<details class="eb-review"' + (open ? ' open' : '') + '><summary>' + (open ? 'Why? Check each answer' : 'Review answers') + '</summary>' +
      review.map(function (r, i) {
        var mine = r.choice >= 0 ? r.options[r.choice] : '(no answer)';
        return '<div class="eb-review-item ' + (r.correct ? 'is-correct' : 'is-wrong') + '" style="animation-delay:' + (0.15 + i * 0.25).toFixed(2) + 's">' +
          '<div class="eb-review-q"><span class="eb-review-mark">' + (r.correct ? '✓' : '✗') + '</span>' + escapeHtml(r.prompt) + '</div>' +
          (r.correct ? '' : '<div class="eb-review-mine">First answer: ' + escapeHtml(mine) +
            (r.retryFixed ? ' <span class="eb-review-fixed">· fixed on 2nd try</span>' : '') + '</div>') +
          '<div class="eb-review-ans">Answer: <strong>' + escapeHtml(r.options[r.correctIndex] || '') + '</strong></div>' +
          (r.explanationEn ? '<div class="eb-review-why">' + escapeHtml(r.explanationEn) + '</div>' : '') +
          (r.explanationKo ? '<div class="eb-review-why is-ko">' + escapeHtml(r.explanationKo) + '</div>' : '') +
          '</div>';
      }).join('') + '</details>';
  }

  function renderReadingDone(res) {
    var box = $('vocabQuestBody');
    rd.submitting = false;
    if (!box) return;
    var passed = !!res.passed;
    var slots = res.slots || todaySlots();
    if (res.slotGranted) {
      quest.sessionsCompleted = slots.used;
      quest.maxSessions = slots.max;
      quest.dailyComplete = slots.used >= slots.max;
    }
    applyMoreTodayFlags(res);
    quest.phase = 'done';
    var reward = res.reward;
    var dollarBonus = res.dollarBonus;
    var hasSpinReward = !!(passed && reward && (reward.tier || reward.prizeText));
    var hasDollarReward = !!(passed && dollarBonus && Number(dollarBonus.amount) > 0);
    var promo = res.promotion || {};
    var xp = Number(res.xp) || 0;
    var cards = [
      { cls: 'xp', icon: '⚡', value: (xp > 0 ? '+' : '') + xp, label: 'XP' },
      { cls: 'acc', icon: '🎯', value: res.correctCount + '/' + res.totalCount, label: 'Correct' },
      { cls: 'time', icon: '⏱️', value: formatDuration(Date.now() - rd.startedAt), label: 'Time' }
    ];
    if (res.streak && res.streak.extended) cards.push({ cls: 'streak', icon: '📅', value: String(res.streak.streakDays), label: 'Day streak' });
    var statsHtml = '<div class="vocab-set-stats">' + cards.map(function (c, i) {
      return '<div class="vocab-set-stat is-' + c.cls + '" style="animation-delay:' + (0.12 + i * 0.12).toFixed(2) + 's">' +
        '<span class="vocab-set-stat-icon">' + c.icon + '</span>' +
        '<span class="vocab-set-stat-value">' + escapeHtml(c.value) + '</span>' +
        '<span class="vocab-set-stat-label">' + c.label + '</span></div>';
    }).join('') + '</div>';
    var hints = '';
    if (res.comboDay) hints += '<p class="eb-combo-hint is-done">' + ebImg('combo-day', 'eb-img-combo') + '<span>Combo Day! +' + (res.comboDay.xp || 10) + ' XP</span></p>';
    if (res.perfect) hints += '<p class="eb-combo-hint is-done">🌟 Perfect 5/5 — +' + (res.perfectBonusXp || 3) + ' bonus XP</p>';
    if (Number(res.retryFixed) > 0) {
      hints += '<p class="vocab-reward-hint">🔍 You fixed ' + res.retryFixed + (res.retryFixed === 1 ? ' answer' : ' answers') +
        ' by rereading — +' + (res.retryFixed * (res.retryFixXp || 1)) + ' XP. Your score counts first tries only.</p>';
    }
    if (res.capReached) hints += '<p class="vocab-reward-hint">Today\u2019s sets are full — XP counted, no reward this time.</p>';
    else if (res.rewardReduced) hints += renderReducedRewardHint(res, hasDollarReward);
    if (!passed && Number(res.attemptIndex) >= 2) {
      hints += '<p class="vocab-reward-hint vocab-reward-reduced">Next clear of this set gets ' +
        (luckyDrawOn(res) ? 'no Lucky Draw and fewer dollars.' : 'fewer dollars.') + '</p>';
    }
    var canMore = passed && res.canStartAnother !== false;
    var done = passed && !res.canStartAnother;
    box.innerHTML =
      (done ? renderDailyMissionCompleteHtml({
        sessionsCompleted: slots.used,
        maxSessions: slots.max,
        canRequestMore: res.canRequestMore,
        nextMoreGrant: res.nextMoreGrant
      }) : '') +
      '<div class="vocab-result vocab-result-celebrate"' + (done ? ' style="margin-top:0.85rem;"' : '') + '>' +
      (done ? '' : (coachSceneHtml(res.coach) || oliInlineHtml(passed ? 'cheer' : 'sad'))) +
      '<div class="vocab-tier-badge"><i class="fa-solid ' + (passed ? 'fa-book-open' : 'fa-rotate-left') + '"></i> ' +
      (passed ? 'Reading clear!' : 'Almost there') + '</div>' +
      '<h3>' + res.correctCount + ' / ' + res.totalCount + ' correct' + (passed ? '' : ' · need ' + (res.passCorrect || 4)) + '</h3>' +
      statsHtml + hints +
      (promo.skillTier
        ? '<p>' + ebImg('reading-set', 'eb-img-xs') + 'Reading level <strong>' + Number(res.readingLevel).toFixed(2) + '</strong> · Avg <strong>' +
          promo.skillTier.average.toFixed(2) + ' / ' + promo.skillTier.unlockAt.toFixed(2) + '</strong></p>'
        : (promo.promotionScore != null
          ? '<p>Promotion score: <strong>' + promo.promotionScore + ' / ' + (promo.promotionScoreMax || 400) + '</strong></p>'
          : '')) +
      slotDotsHtml({ used: slots.used, max: slots.max, vocab: slots.vocab, reading: slots.reading }) +
      '<div id="vocabRewardStage" class="vocab-reward-stage">' +
      (hasSpinReward
        ? '<p class="vocab-reward-hint">Your Lucky Draw ticket is ready — open it!</p>' +
          '<div class="vocab-actions" style="justify-content:center;">' +
          '<button type="button" class="vocab-btn vocab-reward-spin-btn" id="vocabOpenLuckyBtn">' +
          '<i class="fa-solid fa-dice"></i> Open Lucky Draw</button></div>'
        : '') +
      '</div>' +
      readingReviewHtml(res.review || [], false) +
      '<div class="vocab-actions" style="justify-content:center;margin-top:0.85rem;">' +
      (!passed ? '<button type="button" class="vocab-btn" id="ebRetryBtn"><i class="fa-solid fa-rotate-right"></i> Try a new set</button>' : '') +
      (canMore ? '<button type="button" class="vocab-btn secondary" id="ebNextSetBtn">Next set (' + Math.max(0, slots.max - slots.used) + ' left)</button>' : '') +
      (!passed ? '<button type="button" class="vocab-btn ghost" id="ebBackBtn">Back</button>' : '') +
      '</div></div>';

    (res.review || []).forEach(function (r, i) {
      setTimeout(function () { playSfx(r.correct ? 'correct' : 'wrong'); }, 150 + i * 250);
    });
    var revealMs = 150 + (res.review || []).length * 250;
    setTimeout(function () {
      playSfx(passed ? 'clear' : 'fail');
      buzz(passed ? [20, 40, 20] : [60, 40, 60]);
      var cheer = done ? 'MISSION COMPLETE! 🎉' : (res.perfect ? 'PERFECT reading! 🌟' : 'Reading clear! 📖🎉');
      if (res.coach && res.coach.rewardBlocked) speakCoach(res.coach, 0);
      else if (passed) {
        oliReact('cheer', cheer, done ? 3500 : 3000);
        speakCoach(res.coach, 3800);
      } else {
        oliReact('sad', 'Check the reasons, then try a new set 💪', 3600);
        speakCoach(res.coach, 3900);
      }
    }, revealMs);
    if (res.comboDay) {
      setTimeout(function () {
        playSfx('combo');
        showVocabToast('<span class="vocab-toast-icon">' + ebImg('combo-day', 'eb-img-toast') + '</span><span><strong>Combo Day!</strong><br>Vocab + Reading today: +' + (res.comboDay.xp || 10) + ' XP</span>', 'is-combo', 4200);
      }, revealMs + 900);
    }
    celebrateSetResult(res);

    if (done) wireMoreTodayButton(box);
    var retry = $('ebRetryBtn');
    if (retry) retry.addEventListener('click', startReadingSet);
    var back = $('ebBackBtn');
    if (back) back.addEventListener('click', backToChooser);
    var nextSet = $('ebNextSetBtn');
    if (nextSet) nextSet.addEventListener('click', backToChooser);
    if (hasSpinReward) {
      var openBtn = $('vocabOpenLuckyBtn');
      if (openBtn) openBtn.addEventListener('click', function () {
        runVocabRewardCeremony(reward, hasDollarReward ? dollarBonus : null);
      });
    } else if (hasDollarReward) {
      showVocabDollarClaimButton(dollarBonus);
    }
    refreshServerSummary().then(function () {
      maybeShowTierChangeFx(promo, {});
    });
  }

  function bindShell() {
    var start = $('vocabStartTestBtn');
    if (start) start.addEventListener('click', startPlacement);
    var hero = $('vocabTierHero');
    if (hero && !hero.dataset.tierLadderBound) {
      hero.dataset.tierLadderBound = '1';
      hero.setAttribute('role', 'button');
      hero.setAttribute('tabindex', '0');
      hero.setAttribute('aria-expanded', 'false');
      hero.setAttribute('aria-controls', 'vocabTierLadder');
      hero.addEventListener('click', function (e) {
        e.preventDefault();
        toggleTierLadder();
      });
      hero.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleTierLadder();
        } else if (e.key === 'Escape') {
          setTierLadderOpen(false);
        }
      });
    }
    if (!state._tierLadderDocBound) {
      state._tierLadderDocBound = true;
      document.addEventListener('click', function (e) {
        if (!isTierLadderOpen()) return;
        var t = e.target;
        if (hero && hero.contains(t)) return;
        var ladder = $('vocabTierLadder');
        if (ladder && ladder.contains(t)) return;
        setTierLadderOpen(false);
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') setTierLadderOpen(false);
      });
    }
  }

  function hydratePlacementFromCache() {
    var saved = loadSaved();
    if (!saved || !saved.result) return false;
    state.placement = saved.result;
    state.placementDone = true;
    return true;
  }

  function init() {
    if (!data()) {
      console.warn('[vocab] MrParkVocabData missing');
    }
    try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch (e) { /* ignore */ }
    ensureStudentSession();
    hydratePlacementFromCache();
    if (state._bound) {
      // Summary first so loadQuestInline can await the same request (daily-queue still runs in parallel).
      refreshServerSummary();
      if (state.placementDone && quest.phase === 'idle') loadQuestInline();
      return;
    }
    state._bound = true;
    bindShell();
    setView('home');
    refreshServerSummary();
    if (state.placementDone) loadQuestInline();
  }

  function onLogout() {
    resetVocabSession();
  }

  function onLogin() {
    ensureStudentSession();
    setView('home');
    hydratePlacementFromCache();
    var req = refreshServerSummary();
    if (state.placementDone && quest.phase === 'idle') loadQuestInline();
    return req;
  }

  /* ========== Promotion Test (BO3) ========== */

  function ensurePromoOverlay() {
    var el = $('vocabPromoOverlay');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'vocabPromoOverlay';
    el.className = 'vocab-promo-overlay hidden';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    return el;
  }

  function showPromoOverlay(html) {
    var el = ensurePromoOverlay();
    el.innerHTML = html;
    el.classList.remove('hidden');
    el.setAttribute('aria-hidden', 'false');
  }

  function hidePromoOverlay() {
    var el = $('vocabPromoOverlay');
    if (!el) return;
    el.classList.add('hidden');
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '';
  }

  function clearTierFx() {
    var el = $('vocabTierFx');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function burstTierFx(kind) {
    clearTierFx();
    var box = document.createElement('div');
    box.id = 'vocabTierFx';
    box.className = 'vocab-tier-fx' + (kind === 'down' ? ' is-demote' : '');
    box.setAttribute('aria-hidden', 'true');
    if (kind === 'down') {
      var veil = document.createElement('div');
      veil.className = 'vocab-tier-fx-veil';
      box.appendChild(veil);
    }
    var colors = kind === 'down'
      ? ['#475569', '#64748b', '#334155', '#1e293b']
      : ['#f1c40f', '#e74c3c', '#9b59b6', '#3498db', '#2ecc71', '#e67e22', '#fbbf24'];
    var count = kind === 'down' ? 48 : 36;
    for (var i = 0; i < count; i++) {
      var el = document.createElement('span');
      el.style.left = (Math.random() * 100) + '%';
      el.style.background = colors[i % colors.length];
      el.style.animationDelay = (Math.random() * (kind === 'down' ? 0.9 : 0.45)) + 's';
      el.style.animationDuration = (kind === 'down'
        ? (2.1 + Math.random() * 1.4)
        : (1.2 + Math.random() * 1.2)) + 's';
      box.appendChild(el);
    }
    document.body.appendChild(box);
    setTimeout(clearTierFx, kind === 'down' ? 3200 : 2600);
  }

  function showSubTierPromoteModal(fromLabel, toLabel) {
    burstTierFx('up');
    showPromoOverlay(
      '<div class="vocab-promo-modal vocab-promo-modal-subup">' +
      '<div class="vocab-promo-neon" aria-hidden="true"></div>' +
      oliInlineHtml('cheer') +
      '<p class="vocab-promo-kicker">Tier up</p>' +
      '<div class="vocab-promo-emblem">' +
      '<span class="from">' + escapeHtml(fromLabel || '') + '</span>' +
      '<span class="arrow">➔</span>' +
      '<span class="to">' + escapeHtml(toLabel || '') + '</span></div>' +
      '<h2>Congratulations!</h2>' +
      '<p>You moved up a tier. Keep it up all the way to the Promotion Test!</p>' +
      '<div class="vocab-actions" style="justify-content:center;">' +
      '<button type="button" class="vocab-btn" id="vocabSubTierUpOk">OK</button></div></div>'
    );
    var ok = $('vocabSubTierUpOk');
    if (ok) ok.addEventListener('click', function () {
      hidePromoOverlay();
      clearTierFx();
    });
  }

  function showTierDemoteModal(fromLabel, toLabel) {
    burstTierFx('down');
    showPromoOverlay(
      '<div class="vocab-promo-modal vocab-promo-modal-demote">' +
      oliInlineHtml('sad') +
      '<p class="vocab-promo-kicker vocab-promo-kicker-sad">Rank drop</p>' +
      '<div class="vocab-promo-emblem">' +
      '<span class="from">' + escapeHtml(fromLabel || '') + '</span>' +
      '<span class="arrow">➔</span>' +
      '<span class="to">' + escapeHtml(toLabel || '') + '</span></div>' +
      '<h2>You dropped a tier</h2>' +
      '<p>Tough break — but you can climb right back. Keep going!</p>' +
      '<div class="vocab-actions" style="justify-content:center;">' +
      '<button type="button" class="vocab-btn" id="vocabTierDemoteOk">OK</button></div></div>'
    );
    var ok = $('vocabTierDemoteOk');
    if (ok) ok.addEventListener('click', function () {
      hidePromoOverlay();
      clearTierFx();
    });
  }

  /** After a set submit: mourn any demotion; celebrate sub-tier ups (caller handles unlock first). */
  function maybeShowTierChangeFx(rating, opts) {
    opts = opts || {};
    if (!rating || promoTest.active) return false;
    var fromLabel = rating.fromTierLabel || '';
    var toLabel = rating.toTierLabel || rating.tierLabel || '';
    if (rating.demoted === 'down' || rating.subDemoted === 'down') {
      if (!toLabel) {
        toLabel = formatTierLabel(rating.tierName, rating.promotionScore) ||
          ('Grade ' + (rating.gradeLevel != null ? rating.gradeLevel : ''));
      }
      showTierDemoteModal(fromLabel, toLabel);
      return true;
    }
    if (opts.skipPromote) return false;
    if (rating.subPromoted === 'up') {
      showSubTierPromoteModal(fromLabel, toLabel);
      return true;
    }
    return false;
  }

  function fireBrowserPush(title, body) {
    try {
      if (!('Notification' in window)) return;
      if (Notification.permission === 'granted') {
        new Notification(title, { body: body, tag: 'vocab-promo' });
        return;
      }
      if (Notification.permission === 'default') {
        Notification.requestPermission().then(function (perm) {
          if (perm === 'granted') new Notification(title, { body: body, tag: 'vocab-promo' });
        });
      }
    } catch (e) { /* ignore */ }
  }

  function ackPromoFlags(flags) {
    return apiFetch('/api/student/vocab/promotion-test/ack', {
      method: 'POST',
      body: flags || { all: true }
    }).catch(function () { /* best-effort */ });
  }

  function maybeShowPromotionNotifications(summary) {
    if (!summary || !state.placementDone) return;
    if (promoTest.active) return;
    var nextTier = summary.nextTierName || state.nextTierName || 'the next tier';
    var name = (summary.studentName || '').trim() || 'friend';

    if (summary.notifyUnlock) {
      fireBrowserPush(
        '🔥 [Vocab Booster] Promotion Test unlocked!',
        name + '! Your Promotion Test is open — take it now and climb to ' + nextTier + '!'
      );
      showPromotionUnlockModal(nextTier);
      ackPromoFlags({ unlock: true });
      return;
    }
    if (summary.notifyRetry) {
      fireBrowserPush(
        '⚡ [Retry available]',
        'Clear 3 more sets to unlock another Promotion Test attempt. Top up your score now!'
      );
      showPromotionRetryToast();
      ackPromoFlags({ retry: true });
    }
  }

  function showPromotionUnlockModal(nextTier) {
    nextTier = nextTier || state.nextTierName || 'the next tier';
    showPromoOverlay(
      '<div class="vocab-promo-modal vocab-promo-modal-unlock">' +
      '<div class="vocab-promo-neon"></div>' +
      '<p class="vocab-promo-kicker">🔥 TIER UP CHALLENGE</p>' +
      '<h2>Promotion Test unlocked!</h2>' +
      '<p>Prove you have mastered the words in your current tier.<br>' +
      '(Best of 3 rounds · 10 questions each — win <strong>2</strong> to promote → ' + escapeHtml(nextTier) + ')</p>' +
      '<div class="vocab-actions" style="justify-content:center;margin-top:1rem;">' +
      '<button type="button" class="vocab-btn vocab-promo-challenge-btn" id="vocabPromoModalStart">Challenge now!</button>' +
      '<button type="button" class="vocab-btn vocab-btn-ghost" id="vocabPromoModalLater">Later</button>' +
      '</div></div>'
    );
    var start = $('vocabPromoModalStart');
    var later = $('vocabPromoModalLater');
    if (start) start.addEventListener('click', function () {
      hidePromoOverlay();
      beginPromotionTestFlow();
    });
    if (later) later.addEventListener('click', hidePromoOverlay);
  }

  function showPromotionRetryToast() {
    showPromoOverlay(
      '<div class="vocab-promo-modal vocab-promo-modal-retry">' +
      '<p class="vocab-promo-kicker">⚡ Retry available</p>' +
      '<h2>Score restored to 360</h2>' +
      '<p>Clear 3 more sets to unlock another Promotion Test attempt. Top up your score now!</p>' +
      '<div class="vocab-actions" style="justify-content:center;margin-top:1rem;">' +
      '<button type="button" class="vocab-btn" id="vocabPromoRetryOk">Got it</button>' +
      '</div></div>'
    );
    var ok = $('vocabPromoRetryOk');
    if (ok) ok.addEventListener('click', hidePromoOverlay);
  }

  function clearPromoTimers() {
    if (promoTest.timerId) { clearTimeout(promoTest.timerId); promoTest.timerId = null; }
    if (promoTest.tickId) { clearInterval(promoTest.tickId); promoTest.tickId = null; }
  }

  function renderPromoBoard(board, wins, losses, roundNumber) {
    wins = wins != null ? wins : promoTest.wins;
    losses = losses != null ? losses : promoTest.losses;
    roundNumber = roundNumber || promoTest.roundNumber;
    var html = '<div class="vocab-promo-board">';
    for (var i = 1; i <= 3; i++) {
      var label = 'Round ' + i;
      var status = 'Waiting';
      var cls = 'pending';
      if (i < roundNumber) {
        status = 'Done';
        cls = 'done';
      } else if (i === roundNumber) {
        status = 'Live';
        cls = 'active';
      }
      html += '<div class="vocab-promo-board-slot is-' + cls + '"><span>' + label + '</span><strong>' + status + '</strong></div>';
    }
    html += '<div class="vocab-promo-board-score">W ' + wins + ' · L ' + losses + '</div></div>';
    return html;
  }

  function beginPromotionTestFlow() {
    clearPromoTimers();
    promoTest.active = false;
    quest.phase = 'promotion_test';
    var box = $('vocabQuestBody');
    if (box) box.innerHTML = '<p class="vocab-empty">Loading Promotion Test…</p>';
    apiFetch('/api/student/vocab/promotion-test/start', { method: 'POST', body: {} })
      .then(function (res) {
        enterPromoRound(res);
      })
      .catch(function (err) {
        exitPromoSkin();
        if (box) {
          box.innerHTML = '<p class="vocab-empty">' + escapeHtml(err.message || 'Could not start') + '</p>' +
            '<div class="vocab-actions"><button type="button" class="vocab-btn" id="vocabPromoBackHome">Back</button></div>';
          var b = $('vocabPromoBackHome');
          if (b) b.addEventListener('click', function () {
            quest.phase = 'idle';
            loadQuestInline();
          });
        }
      });
  }

  function enterPromoRound(res) {
    promoTest.active = true;
    promoTest.roundId = res.roundId;
    promoTest.roundNumber = res.roundNumber || 1;
    promoTest.wins = res.wins || 0;
    promoTest.losses = res.losses || 0;
    promoTest.questions = res.questions || [];
    promoTest.index = 0;
    promoTest.answers = [];
    promoTest.locked = false;
    promoTest.selected = null;
    promoTest.builtSpelling = '';
    promoTest.board = res.board;
    promoTest.meta = res.meta;
    setView('home');
    var shell = $('vocabShell');
    if (shell) shell.classList.add('is-promo-test');
    renderPromoQuestion();
  }

  function exitPromoSkin() {
    promoTest.active = false;
    clearPromoTimers();
    var shell = $('vocabShell');
    if (shell) shell.classList.remove('is-promo-test');
    quest.phase = 'idle';
  }

  function currentPromoQ() {
    return promoTest.questions[promoTest.index] || null;
  }

  function renderPromoQuestion() {
    clearPromoTimers();
    var box = $('vocabQuestBody');
    if (!box) return;
    var q = currentPromoQ();
    if (!q) {
      submitPromoRound();
      return;
    }
    promoTest.locked = false;
    promoTest.selected = null;
    promoTest.builtSpelling = '';
    promoTest.qStartedAt = Date.now();

    var typeLabel = q.type === 'SPELLING_BUILD' ? 'Spelling Build'
      : q.type === 'SYNONYM_ANTONYM' ? 'Synonym / Antonym'
        : q.type === 'READING' ? ebImg('reading-set', 'eb-img-xs') + 'Reading' : 'Speed Attack · 10s';
    var body = '';
    var limitSec = Number(q.timeLimitSec) || 10;

    if (q.type === 'SPELLING_BUILD') {
      body =
        spellingReplayButtonHtml(q.speakWord || q.stemWord || '') +
        '<p class="vocab-q-prompt">' + escapeHtml(q.prompt || '').replace(/\n/g, '<br>') + '</p>' +
        '<div class="vocab-spell-built" id="vocabSpellBuilt" aria-live="polite"></div>' +
        '<p class="vocab-spell-hint">' +
        (q.tileMode === 'syllable'
          ? 'First letter is fixed · tap syllable blocks to build the word'
          : 'First letter is fixed · tap a letter to place it · tap to return') +
        '</p>' +
        '<div class="vocab-spell-tiles" id="vocabSpellTiles"></div>' +
        '<div class="vocab-actions" style="margin-top:0.75rem;">' +
        '<button type="button" class="vocab-btn vocab-btn-ghost" id="vocabSpellClear">Clear</button>' +
        '<button type="button" class="vocab-btn" id="vocabPromoNextBtn" disabled>Next</button></div>';
    } else if (q.type === 'SPEED_ATTACK') {
      body =
        '<div class="vocab-speed-ox">' +
        '<div class="vocab-speed-word">' + escapeHtml(q.stemWord || '') + '</div>' +
        '<div class="vocab-speed-meaning">' + escapeHtml(q.displayDef || q.displayKo || '') + '</div>' +
        '<p class="vocab-spell-hint">Do they match? Tap O or X within ' + limitSec + 's</p>' +
        '<div class="vocab-ox-row">' +
        '<button type="button" class="vocab-ox-btn is-o" data-ox="O">O</button>' +
        '<button type="button" class="vocab-ox-btn is-x" data-ox="X">X</button>' +
        '</div>' +
        '<div class="vocab-promo-timer" id="vocabPromoTimer">' + limitSec + 's</div>' +
        '</div>';
    } else {
      body =
        (q.passage ? passageHtml(q.passage, false) : '') +
        '<p class="vocab-q-prompt">' + escapeHtml(q.prompt || '').replace(/\n/g, '<br>') + '</p>' +
        '<div class="vocab-choices" id="vocabPromoChoices"></div>' +
        '<div class="vocab-actions" style="margin-top:0.75rem;">' +
        '<button type="button" class="vocab-btn" id="vocabPromoNextBtn" disabled>Next</button></div>';
    }

    box.innerHTML =
      '<div class="vocab-promo-skin">' +
      renderPromoBoard(promoTest.board, promoTest.wins, promoTest.losses, promoTest.roundNumber) +
      '<div class="vocab-q-card vocab-promo-q">' +
      '<div class="vocab-promo-type">' + typeLabel +
      ' · Q' + (promoTest.index + 1) + '/' + promoTest.questions.length + '</div>' +
      body +
      '</div></div>';

    if (q.type === 'SPELLING_BUILD') {
      promoTest.builtSpelling = String(q.firstLetter || '');
      wireSpellingMoveTiles({
        firstLetter: q.firstLetter || '',
        tiles: q.tiles || [],
        getLocked: function () { return promoTest.locked; },
        setBuilt: function (s) { promoTest.builtSpelling = s; },
        nextBtnId: 'vocabPromoNextBtn',
        requireLength: true,
        wordLength: q.wordLength || (String(q.firstLetter || '').length + (q.tiles || []).join('').length)
      });
      var nextSpell = $('vocabPromoNextBtn');
      if (nextSpell) nextSpell.addEventListener('click', commitPromoAnswer);
    } else if (q.type === 'SPEED_ATTACK') {
      box.querySelectorAll('[data-ox]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (promoTest.locked) return;
          promoTest.selected = btn.getAttribute('data-ox');
          commitPromoAnswer({ timedOut: false });
        });
      });
      startPromoSpeedTimer(limitSec);
    } else {
      wirePromoChoices(q);
      var next = $('vocabPromoNextBtn');
      if (next) next.addEventListener('click', commitPromoAnswer);
    }
    bindSpeakButtons(box);
  }

  function wirePromoChoices(q) {
    var wrap = $('vocabPromoChoices');
    var next = $('vocabPromoNextBtn');
    if (!wrap) return;
    (q.choices || []).forEach(function (choice) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vocab-choice';
      btn.textContent = choice;
      btn.addEventListener('click', function () {
        if (promoTest.locked) return;
        promoTest.selected = choice;
        wrap.querySelectorAll('.vocab-choice').forEach(function (b) {
          b.classList.toggle('is-selected', b === btn);
        });
        if (next) next.disabled = false;
      });
      wrap.appendChild(btn);
    });
  }

  function startPromoSpeedTimer(sec) {
    clearPromoTimers();
    var ms = Math.max(1, Number(sec) || 10) * 1000;
    promoTest.timerEndsAt = Date.now() + ms;
    function tick() {
      var left = Math.max(0, promoTest.timerEndsAt - Date.now());
      var el = $('vocabPromoTimer');
      if (el) {
        el.textContent = Math.ceil(left / 1000) + 's';
        el.classList.toggle('is-urgent', left <= 3000);
      }
      if (left <= 0) {
        clearPromoTimers();
        commitPromoAnswer({ timedOut: true });
      }
    }
    tick();
    promoTest.tickId = setInterval(tick, 200);
    promoTest.timerId = setTimeout(function () {
      commitPromoAnswer({ timedOut: true });
    }, ms + 30);
  }

  function commitPromoAnswer(opts) {
    opts = opts || {};
    if (promoTest.locked) return;
    var q = currentPromoQ();
    if (!q) return;
    promoTest.locked = true;
    clearPromoTimers();
    var value = '';
    var timedOut = !!opts.timedOut;
    if (q.type === 'SPELLING_BUILD') value = promoTest.builtSpelling;
    else value = promoTest.selected || '';
    promoTest.answers.push({
      id: q.id,
      value: value,
      timedOut: timedOut,
      elapsedMs: Date.now() - (promoTest.qStartedAt || Date.now())
    });
    promoTest.index += 1;
    if (promoTest.index >= promoTest.questions.length) submitPromoRound();
    else renderPromoQuestion();
  }

  function submitPromoRound() {
    clearPromoTimers();
    var box = $('vocabQuestBody');
    if (box) box.innerHTML = '<p class="vocab-empty">Scoring round…</p>';
    apiFetch('/api/student/vocab/promotion-test/submit', {
      method: 'POST',
      body: {
        roundId: promoTest.roundId,
        answers: promoTest.answers
      }
    }).then(function (res) {
      promoTest.wins = res.wins;
      promoTest.losses = res.losses;
      if (res.final === 'PASSED') {
        showPromoFinalPass(res);
        return;
      }
      if (res.final === 'FAILED') {
        showPromoFinalFail(res);
        return;
      }
      showPromoRoundResult(res);
    }).catch(function (err) {
      if (box) box.innerHTML = '<p class="vocab-empty">' + escapeHtml(err.message || 'Submit failed') + '</p>';
      exitPromoSkin();
    });
  }

  function burstPromoFx(kind) {
    try {
      if (kind === 'clear' && root.MrParkLuckyEffects && typeof root.MrParkLuckyEffects.celebrateDollars === 'function') {
        // light reuse if available — ignore return
      }
    } catch (e) { /* ignore */ }
  }

  function showPromoRoundResult(res) {
    var box = $('vocabQuestBody');
    if (!box) return;
    var passed = !!res.passed;
    burstPromoFx(passed ? 'clear' : 'fail');
    playSfx(passed ? 'combo' : 'fail');
    if (passed) oliReact('cheer', 'Round clear! ⚔️', 2500);
    else oliReact('sad', 'Shake it off — next round!', 2500);
    box.innerHTML =
      '<div class="vocab-promo-skin">' +
      renderPromoBoard(null, res.wins, res.losses, Math.min(3, (res.wins || 0) + (res.losses || 0) + 1)) +
      '<div class="vocab-result vocab-promo-round-result ' + (passed ? 'is-clear' : 'is-fail') + '">' +
      '<div class="vocab-promo-stamp">' + (passed ? 'ROUND CLEAR! ⚔️' : 'ROUND FAILED 💔') + '</div>' +
      '<h3>' + (res.correctCount || 0) + ' / ' + (res.total || 10) + '</h3>' +
      '<p>' + escapeHtml(res.message || (passed
        ? '+1 win!'
        : 'Keep going — you can turn it around next round.')) + '</p>' +
      '<div class="vocab-actions">' +
      '<button type="button" class="vocab-btn vocab-promo-challenge-btn" id="vocabPromoNextRound">Next round</button>' +
      '</div></div></div>';
    var btn = $('vocabPromoNextRound');
    if (btn) btn.addEventListener('click', function () {
      beginPromotionTestFlow();
    });
  }

  function showPromoFinalPass(res) {
    exitPromoSkin();
    var promote = res.promote || {};
    var fromTier = promote.fromTier || '';
    var toTier = promote.toTier || state.nextTierName || '';
    burstTierFx('up');
    playSfx('clear');
    if (res.newBadges && res.newBadges.length) {
      setTimeout(function () { showNewBadges(res.newBadges); }, 1800);
      badgesState.lastAt = 0;
    }
    showPromoOverlay(
      '<div class="vocab-promo-modal vocab-promo-modal-pass">' +
      '<div class="vocab-promo-neon" aria-hidden="true"></div>' +
      oliInlineHtml('cheer') +
      '<div class="vocab-promo-emblem">' +
      '<span class="from">' + escapeHtml(fromTier) + '</span>' +
      '<span class="arrow">➔</span>' +
      '<span class="to">' + escapeHtml(toTier) + '</span></div>' +
      '<h2>New tier unlocked!</h2>' +
      '<p>You earned 3 promotion shields.</p>' +
      '<div class="vocab-actions" style="justify-content:center;">' +
      '<button type="button" class="vocab-btn" id="vocabPromoPassOk">OK</button></div></div>'
    );
    var ok = $('vocabPromoPassOk');
    if (ok) ok.addEventListener('click', function () {
      hidePromoOverlay();
      clearTierFx();
      refreshServerSummary().then(function () { loadQuestInline(); });
    });
    refreshServerSummary();
  }

  function showPromoFinalFail(res) {
    exitPromoSkin();
    playSfx('fail');
    var tier = (res.fail && res.fail.tierName) || (state.placement && state.placement.tier && state.placement.tier.name) || 'your tier';
    showPromoOverlay(
      '<div class="vocab-promo-modal vocab-promo-modal-fail">' +
      oliInlineHtml('sad') +
      '<h2>Promotion failed</h2>' +
      '<p>(' + escapeHtml(tier) + ' restored to 360)</p>' +
      '<p>' + escapeHtml(res.retryHint || ('Review missed words in your ' + tier + ' bank to refill points, then retry!')) + '</p>' +
      '<div class="vocab-actions" style="justify-content:center;">' +
      '<button type="button" class="vocab-btn" id="vocabPromoFailStudy">Study missed words</button>' +
      '<button type="button" class="vocab-btn vocab-btn-ghost" id="vocabPromoFailOk">Close</button>' +
      '</div></div>'
    );
    fireBrowserPush('⚡ [Retry available]', 'Clear 3 more sets to unlock another Promotion Test attempt.');
    var study = $('vocabPromoFailStudy');
    var ok = $('vocabPromoFailOk');
    if (study) study.addEventListener('click', function () {
      hidePromoOverlay();
      refreshServerSummary().then(function () { loadQuestInline(); });
    });
    if (ok) ok.addEventListener('click', function () {
      hidePromoOverlay();
      refreshServerSummary();
    });
  }

  root.MrParkVocabLearn = {
    init: init,
    onLogout: onLogout,
    onLogin: onLogin,
    resetSession: resetVocabSession,
    startPlacement: startPlacement,
    openQuest: openQuest,
    setView: setView,
    refreshServerSummary: refreshServerSummary,
    startPromotionTest: beginPromotionTestFlow
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      if ($('vocabShell')) init();
    });
  } else if ($('vocabShell')) {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
