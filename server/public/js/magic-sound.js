/**
 * Magic Academy sound: short effects through Web Audio (decoded once, low latency) and one looping
 * background track at a time. Phones block audio until the first touch, so everything waits for that.
 * Settings live in localStorage: effects and music on by default; an explicit music toggle is remembered (bgmChosen).
 */
(function () {
  var V = window.MAGIC_ART_VERSION || '1';
  var KEY = 'ma_sound_v1';
  var SFX_IDS = ['click', 'correct', 'wrong', 'hit', 'crit', 'ult', 'energy', 'ult_ready', 'duel_start', 'fight', 'win', 'lose',
    'coin', 'buy', 'levelup', 'chest', 'hatch', 'feed', 'like', 'place', 'tick', 'cheer'];
  var SFX_GAIN = { click: 0.35, tick: 0.4, place: 0.6, energy: 0.6 };
  var MUSIC_GAIN = 0.35;
  var FADE_MS = 900;

  var prefs = { sfx: true, bgm: true, vol: 0.8 };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* defaults */ }
  if (!prefs.bgmChosen) prefs.bgm = true;

  var ctx = null;
  var buffers = {};
  var loading = {};
  var unlocked = false;
  var wantTrack = null;
  var song = null;
  var songId = null;
  var poolKey = null;
  var poolIdx = {};
  var lastAt = {};

  function save() { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) { /* private mode */ } }

  var waiting = {};
  var queued = [];

  function load(id) {
    if (!ctx) { if (queued.indexOf(id) < 0) queued.push(id); return; }
    if (buffers[id] || loading[id]) return;
    loading[id] = true;
    fetch('/audio/sfx/' + id + '.mp3?v=' + V)
      .then(function (r) { return r.arrayBuffer(); })
      .then(function (b) { return new Promise(function (ok, no) { ctx.decodeAudioData(b, ok, no); }); })
      .then(function (buf) {
        buffers[id] = buf;
        var w = waiting[id];
        delete waiting[id];
        if (w && Date.now() - w.at < 1500) play(id, w.gain);
      })
      .catch(function () { loading[id] = false; });
  }

  function unlock() {
    if (unlocked) return;
    unlocked = true;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      ctx = new AC();
      if (ctx.state === 'suspended') ctx.resume();
      SFX_IDS.concat(queued).forEach(load);
      queued = [];
    }
    if (wantTrack) music(wantTrack);
  }
  ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
    window.addEventListener(ev, unlock, { capture: true, once: false, passive: true });
  });

  /** Same effect again within 60ms is skipped (stops double hooks from doubling the volume). Not loaded yet → plays once it arrives. */
  function play(id, gain) {
    if (!prefs.sfx || !ctx) return;
    if (!buffers[id]) { waiting[id] = { at: Date.now(), gain: gain }; load(id); return; }
    var now = Date.now();
    if (lastAt[id] && now - lastAt[id] < 60) return;
    lastAt[id] = now;
    if (ctx.state === 'suspended') ctx.resume();
    var src = ctx.createBufferSource();
    var g = ctx.createGain();
    g.gain.value = prefs.vol * (gain != null ? gain : (SFX_GAIN[id] || 0.8));
    src.buffer = buffers[id];
    src.connect(g).connect(ctx.destination);
    src.start();
  }

  function fade(audio, to, ms, done) {
    var from = audio.volume;
    var start = Date.now();
    clearInterval(audio._fade);
    audio._fade = setInterval(function () {
      var t = Math.min(1, (Date.now() - start) / ms);
      audio.volume = Math.max(0, Math.min(1, from + (to - from) * t));
      if (t >= 1) { clearInterval(audio._fade); if (done) done(); }
    }, 40);
  }

  /** Crossfades to a track (room, plaza, duel, quiz, event); null = silence. Remembered while music is off.
   *  An array is a pool: the scene keeps one and the next track starts when the current one ends. */
  function music(id) {
    var pool = Array.isArray(id) ? id.join('|') : null;
    wantTrack = pool ? id[poolIdx[pool] || 0] : id;
    if (pool && pool !== poolKey) { poolKey = pool; poolIdx[pool] = 0; wantTrack = id[0]; }
    if (!pool) poolKey = null;
    var target = prefs.bgm && unlocked ? wantTrack : null;
    if (target === songId) return;
    var old = song;
    if (old) fade(old, 0, FADE_MS / 2, function () { old.pause(); });
    song = null;
    songId = target;
    if (!target) return;
    var a = new Audio('/audio/bgm/' + target + '.m4a?v=' + V);
    a.loop = !pool;
    a.volume = 0;
    if (pool) a.onended = function () {
      if (song !== a) return;
      poolIdx[pool] = ((poolIdx[pool] || 0) + 1) % id.length;
      songId = null;
      music(id);
    };
    a.play().then(function () { fade(a, MUSIC_GAIN * prefs.vol, FADE_MS); }).catch(function () { if (songId === target) songId = null; });
    song = a;
  }

  function set(key, val) {
    prefs[key] = val;
    if (key === 'bgm') prefs.bgmChosen = true;
    save();
    if (key === 'vol' && song) song.volume = MUSIC_GAIN * prefs.vol;
    if (key === 'bgm') {
      var want = wantTrack;
      music(null);
      music(want);
    }
  }

  document.addEventListener('visibilitychange', function () {
    if (!song) return;
    if (document.hidden) song.pause();
    else song.play().catch(function () {});
  });

  function preload(ids) { (ids || []).forEach(load); }

  window.MS = { play: play, music: music, set: set, prefs: prefs, preload: preload };
})();
