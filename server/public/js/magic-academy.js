/* Magic Academy — Magic Room (housing) + Magic Duel (async PVP). Mr.Park student login required. */
(function () {
  'use strict';

  var TOKEN_KEY = 'mrpark_student_token';
  var MASTER_KEY = 'mrpark_master_token';
  var TEACHER_KEY = 'mrpark_teacher_token';
  var PLAZA = 'plaza';
  var WORLDS = {
    plaza: { name: 'Magic Plaza', icon: '🏛️' },
    central: { name: 'Central Park', icon: '🌊' },
    hadoji: { name: 'Haedoji Park', icon: '🌅' },
    mrpark: { name: 'Mr. Park', icon: '🍎' }
  };
  var PORTALS = {
    plaza: [
      { to: 'hadoji', side: 'left', icon: 'fa-chevron-left', label: 'Haedoji Park' },
      { to: 'central', side: 'right', icon: 'fa-chevron-right', label: 'Central Park' },
      { to: 'mrpark', side: 'down', icon: 'fa-chevron-down', label: 'Mr. Park' }
    ],
    central: [{ to: 'plaza', side: 'left', icon: 'fa-chevron-left', label: 'Plaza' }],
    hadoji: [{ to: 'plaza', side: 'right', icon: 'fa-chevron-right', label: 'Plaza' }],
    mrpark: [{ to: 'plaza', side: 'up', icon: 'fa-chevron-up', label: 'Plaza' }]
  };
  /** Teacher "master" mode: opened from the teacher app as MagicAcademy.html?master=1#t=<teacher token>. */
  var MASTER = /[?&]master=1(&|$)/.test(location.search);
  if (MASTER) {
    var handoff = /(?:^#|&)t=([^&]+)/.exec(location.hash || '');
    if (handoff) {
      try { sessionStorage.setItem(MASTER_KEY, decodeURIComponent(handoff[1])); } catch (e) { /* ignore */ }
      history.replaceState(null, '', location.pathname + location.search);
    }
  }
  var API_BASE = (function () {
    var h = location.hostname;
    if (h === 'mrpark.online' || h === 'www.mrpark.online' || h.indexOf('railway.app') !== -1 ||
        h === 'localhost' || h === '127.0.0.1') {
      return location.origin;
    }
    return 'https://mrpark.online';
  })();
  var MH = window.MagicHero;
  var TURN_MS = 1050;
  var CELL_ASPECT = 0.9375; // room art cells are 120 wide x 112.5 tall
  var UNIQUE_TYPES = { WAND: true, EGG: true, ROOM: true, HAT: true, BACK: true };
  var WEARABLE = { HAT: true, BACK: true, WAND: true };
  var SHOP_FILTERS = [
    { id: 'LIMITED', icon: '✨', label: 'Limited', match: function (it) { return !!it.limited; } },
    { id: 'PET', icon: '🥚', label: 'Pet Shop', match: function (it) { return it.type === 'EGG' || it.type === 'NEST' || it.type === 'FOOD'; } },
    { id: 'BOOST', icon: '💡', label: 'Boosts', match: function (it) { return it.type === 'BOOST'; } },
    { id: 'HAT', icon: '🎩', label: 'Hats' },
    { id: 'BACK', icon: '🦋', label: 'Wings' },
    { id: 'WAND', icon: '🪄', label: 'Wands' },
    { id: 'FURNITURE', icon: '🛋️', label: 'Furniture' },
    { id: 'WALL', icon: '🖼️', label: 'Wall' },
    { id: 'ROOM', icon: '🏰', label: 'Rooms' },
    { id: 'SELL', icon: '💰', label: 'Sell' }
  ];
  var SLOT_FIELDS = { WAND: 'wandInv', ROOM: 'roomInv', HAT: 'hatInv', BACK: 'backInv' };
  var SLOT_TITLES = { WAND: 'Choose a wand', ROOM: 'Choose a room', HAT: 'Choose a hat', BACK: 'Choose wings or a cape' };

  function lookOf(src) {
    var eq = src.equipped || src;
    var pets = eq.pets && eq.pets.length ? eq.pets : (eq.pet ? [eq.pet] : []);
    return { character: src.characterId || src.character, hat: eq.hat, back: eq.back, wand: eq.wand, pet: pets[0] || null, pets: pets };
  }

  /** Skills with unlock levels; pass the hero level view to grey out the ones still locked. */
  function skillsHtml(characterId, hero) {
    var el = MH.elementOf(characterId);
    var at = (hero && hero.unlockAt) || { power: 2, ult: 1, passive: 15 };
    var lv = hero ? hero.level : null;
    var list = [
      { name: el.skills[0].name, icon: el.icon, need: 1, how: 'free' },
      { name: el.skills[1].name, icon: el.icon, need: at.power, how: '⚡3' },
      { name: el.skills[2].name, icon: '🌟', need: at.ult, cls: ' ult', how: '⚡6' },
      { name: el.passive, icon: '💫', need: at.passive, cls: ' passive' }
    ];
    var sw = MH.strongWeak(characterId);
    return '<div class="ma-skill-list">' + list.map(function (s) {
      var locked = lv != null && lv < s.need;
      return '<span class="ma-skill' + (s.cls || '') + (locked ? ' is-locked' : '') + '">' + (locked ? '🔒 ' : s.icon + ' ') + esc(s.name) +
        ' <small>Lv ' + s.need + (s.how ? ' · ' + s.how : '') + '</small></span>';
    }).join('') + '</div>' +
      '<div class="ma-matchup-line">💪 Strong vs ' + sw.strong.icon + ' ' + esc(sw.strong.label) +
      ' · 😵 Weak vs ' + sw.weak.icon + ' ' + esc(sw.weak.label) + '</div>';
  }

  function levelBarHtml(hero) {
    if (!hero) return '';
    var max = hero.nextXp == null;
    var pct = max ? 100 : Math.round((hero.xp - hero.levelXp) / Math.max(1, hero.nextXp - hero.levelXp) * 100);
    return '<div class="ma-level"><div class="ma-level-top"><b>Lv ' + esc(hero.level) + '</b>' +
      '<span>' + (max ? 'MAX' : esc(hero.xp - hero.levelXp) + ' / ' + esc(hero.nextXp - hero.levelXp) + ' XP') + '</span></div>' +
      '<div class="ma-level-bar"><span style="width:' + pct + '%"></span></div></div>';
  }

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function readToken() {
    var keys = MASTER ? [MASTER_KEY, TEACHER_KEY] : [TOKEN_KEY];
    for (var i = 0; i < keys.length; i++) {
      try { var s = sessionStorage.getItem(keys[i]); if (s) return s; } catch (e) { /* ignore */ }
      try { var l = localStorage.getItem(keys[i]); if (l) return l; } catch (e) { /* ignore */ }
    }
    return '';
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    var token = readToken();
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(API_BASE + (MASTER ? '/api/game/master' : '/api/student/game') + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: 'no-store'
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = {};
        try { data = text ? JSON.parse(text) : {}; } catch (e) { data = {}; }
        if (res.status === 401) {
          if (MASTER) throw new Error('Teacher login expired. Open Master mode again from the teacher app.');
          location.href = '/student';
          throw new Error('Login required.');
        }
        if (!res.ok) {
          var err = new Error(data.error || ('Request failed (' + res.status + ')'));
          err.code = data.code;
          throw err;
        }
        return data;
      });
    });
  }

  var toastTimer = null;
  function toast(msg, isError) {
    var el = $('maToast');
    el.textContent = msg;
    el.classList.toggle('is-error', !!isError);
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.add('hidden'); }, 2600);
  }

  function openModal(html, onReady) {
    $('maModalCard').innerHTML = html;
    $('maModal').classList.remove('hidden');
    if (onReady) onReady($('maModalCard'));
  }

  function closeModal() {
    $('maModal').classList.add('hidden');
    $('maModalCard').innerHTML = '';
  }

  function askConfirm(message, okLabel, onOk, cancelLabel) {
    openModal('<p class="ma-ask-text">' + esc(message) + '</p>' +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" data-close="1">' + esc(cancelLabel || 'Cancel') + '</button>' +
      '<button type="button" class="ma-btn" id="maAskOk">' + esc(okLabel) + '</button></div>',
    function () {
      $('maAskOk').onclick = function () { closeModal(); onOk(); };
    });
  }

  /** onOk(value, done): call done() to close, done(err) to keep the box open for another try. */
  function askText(title, hint, value, maxLen, onOk) {
    openModal('<h3>' + esc(title) + '</h3>' +
      '<input type="text" class="ma-ask-input" id="maAskInput" maxlength="' + maxLen + '" autocomplete="off" enterkeyhint="done">' +
      '<p class="ma-muted ma-ask-hint">' + esc(hint) + '</p>' +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" data-close="1">Cancel</button>' +
      '<button type="button" class="ma-btn" id="maAskOk">Save</button></div>',
    function () {
      var input = $('maAskInput');
      var ok = $('maAskOk');
      input.value = value || '';
      setTimeout(function () { input.focus(); input.select(); }, 50);
      var submit = function () {
        ok.disabled = true;
        onOk(input.value.trim(), function (e) { if (e) ok.disabled = false; else closeModal(); });
      };
      ok.onclick = submit;
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
      });
    });
  }

  function priceHtml(n) {
    return '<span class="ma-price"><i class="fa-solid fa-coins"></i>' + esc(n) + '</span>';
  }

  function rarityHtml(r) {
    return '<span class="ma-rarity ' + esc(r) + '">' + esc(r.charAt(0) + r.slice(1).toLowerCase()) + '</span>';
  }

  /** An egg sitting in a nest piece; wobble 0-4 shakes harder as it warms up, 5 = ready. */
  function eggOnNestHtml(egg) {
    return '<div class="ma-nest-egg wobble-' + esc(egg.wobble) + (egg.ready ? ' is-ready' : '') + '">' +
      '<img src="' + esc(egg.eggUrl) + '" alt="" draggable="false"></div>';
  }

  // ------------------------------------------------------------ RoomRenderer

  /** Renders a room on a 10×8 CSS grid; optional edit mode with tap-to-place and pointer dragging. */
  function RoomRenderer(stage, grid) {
    this.stage = stage;
    this.grid = grid;
    document.documentElement.style.setProperty('--room-ar', (grid.rows * CELL_ASPECT / grid.cols).toFixed(4));
    this.pieces = [];
    this.editing = false;
    this.selectedId = null;
    this.trayPick = null;
    this.onChange = null;
    this.onSelect = null;
    this.drag = null;
    this.bindPointer();
  }

  RoomRenderer.prototype.depth = function (p) {
    var layer = /^rug_/.test(p.item.id) ? 0 : (p.item.type === 'WALL' ? 1 : 5);
    return (p.y + p.item.height) * 10 + layer;
  };

  /** Snap so furniture stands on the floor and wall decor stays on the wall — never an invalid spot. */
  RoomRenderer.prototype.fit = function (item, x, y) {
    var g = this.grid;
    x = Math.max(0, Math.min(g.cols - item.width, Math.round(x)));
    y = Math.round(y);
    if (/^ceil_/.test(item.id)) {
      y = 0;
    } else if (item.type === 'WALL') {
      y = Math.max(0, Math.min(g.wallRows - item.height, y));
    } else {
      y = Math.max(g.wallRows - item.height + 1, Math.min(g.rows - item.height, y));
    }
    return { x: x, y: Math.max(0, y) };
  };

  RoomRenderer.prototype.cellAt = function (clientX, clientY) {
    var r = this.stage.getBoundingClientRect();
    return {
      cx: (clientX - r.left) / r.width * this.grid.cols,
      cy: (clientY - r.top) / r.height * this.grid.rows
    };
  };

  /** Toys that leave their placed spot and cruise the room. kind floor stays on the ground; air hovers. */
  var ROAM = {
    toy_rc_car: { kind: 'floor', speed: 2.6 },
    toy_drone: { kind: 'air', speed: 2.2 }
  };

  RoomRenderer.prototype.stopRoamers = function () {
    if (this._roamRaf) cancelAnimationFrame(this._roamRaf);
    this._roamRaf = 0;
    this._roamers = [];
  };

  RoomRenderer.prototype.roamBlocked = function (x, y) {
    var pieces = this.pieces || [];
    for (var i = 0; i < pieces.length; i++) {
      var p = pieces[i];
      if (!p.isPlaced || !p.item || p.item.type !== 'FURNITURE') continue;
      if (ROAM[p.item.id] || /^rug_/.test(p.item.id)) continue;
      var bottom = p.y + p.item.height;
      if (y >= bottom - 0.75 && y < bottom + 0.2 && x > p.x + 0.2 && x < p.x + p.item.width - 0.2) return true;
    }
    return false;
  };

  RoomRenderer.prototype.pickRoamTarget = function (kind) {
    var g = this.grid;
    for (var n = 0; n < 16; n++) {
      var x = 0.7 + Math.random() * (g.cols - 1.4);
      var y = kind === 'air'
        ? 1.2 + Math.random() * (g.wallRows + 1.2)
        : g.wallRows + 0.55 + Math.random() * (g.rows - g.wallRows - 0.9);
      if (kind === 'air' || !this.roamBlocked(x, y)) return { x: x, y: y };
    }
    return { x: g.cols / 2, y: kind === 'air' ? g.wallRows * 0.55 : g.wallRows + 2 };
  };

  RoomRenderer.prototype.stepRoamer = function (r, dt, now) {
    var dx = r.tx - r.x;
    var dy = r.ty - r.y;
    var dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 0.08 || now < r.wait) {
      if (dist < 0.08 && now >= r.wait) {
        var next = this.pickRoamTarget(r.spec.kind);
        r.tx = next.x;
        r.ty = next.y;
        r.wait = now + 700 + Math.random() * 1600;
      }
    } else {
      var step = r.spec.speed * dt;
      if (Math.abs(dx) > 0.04) r.left = dx < 0;
      if (dist <= step) { r.x = r.tx; r.y = r.ty; }
      else { r.x += dx / dist * step; r.y += dy / dist * step; }
    }
    var g = this.grid;
    var bob = r.spec.kind === 'air' ? Math.sin(now / 280 + r.bob) * 0.18 : 0;
    r.el.style.left = (r.x / g.cols * 100) + '%';
    r.el.style.top = ((r.y + bob) / g.rows * 100) + '%';
    r.el.style.zIndex = r.spec.kind === 'air' ? 90 : String(Math.floor(r.y * 10) + 8);
    r.el.classList.toggle('is-left', r.left);
  };

  RoomRenderer.prototype.startRoamers = function () {
    var self = this;
    if (this.editing) return;
    var toys = (this.pieces || []).filter(function (p) { return p.isPlaced && p.item && ROAM[p.item.id]; });
    if (!toys.length) return;
    this._roamers = toys.map(function (p) {
      var spec = ROAM[p.item.id];
      var el = document.createElement('div');
      el.className = 'ma-roamer is-' + spec.kind;
      el.innerHTML = '<img src="' + esc(p.item.imageUrl) + '" alt="" draggable="false">';
      var home = self.stage.querySelector('.ma-piece[data-id="' + (window.CSS && CSS.escape ? CSS.escape(p.id) : p.id) + '"]');
      if (home) home.classList.add('is-roam-home');
      self.stage.appendChild(el);
      var x = p.x + p.item.width / 2;
      var y = spec.kind === 'air' ? Math.max(1.4, p.y + 0.4) : p.y + p.item.height - 0.25;
      return { spec: spec, el: el, x: x, y: y, tx: x, ty: y, wait: performance.now() + 500 + Math.random() * 900, left: !!p.flipped, bob: Math.random() * 6 };
    });
    this._roamLast = performance.now();
    var frame = function (now) {
      if (!self.stage.isConnected) { self.stopRoamers(); return; }
      var dt = Math.min(0.05, (now - self._roamLast) / 1000);
      self._roamLast = now;
      (self._roamers || []).forEach(function (r) { self.stepRoamer(r, dt, now); });
      self._roamRaf = requestAnimationFrame(frame);
    };
    this._roamRaf = requestAnimationFrame(frame);
  };

  RoomRenderer.prototype.render = function (roomUrl, pieces, pet) {
    this.stopRoamers();
    var g = this.grid;
    this.pieces = pieces;
    this.stage.style.backgroundImage = roomUrl ? 'url("' + roomUrl + '")' : '';
    this.stage.classList.toggle('is-editing', this.editing);
    var html = '<div class="ma-room-grid" style="background-size:' + (100 / g.cols) + '% ' + (100 / g.rows) + '%"></div>' +
      '<div class="ma-room-wallline" style="top:' + (g.wallRows / g.rows * 100) + '%"></div>';
    var self = this;
    pieces.filter(function (p) { return p.isPlaced; }).forEach(function (p) {
      html += '<div class="ma-piece' + (p.flipped ? ' is-flipped' : '') + (p.id === self.selectedId ? ' is-selected' : '') +
        (p.egg ? ' has-egg' : '') + (pieceFx(p.item) ? ' is-fx' : '') + (PIECE_USE[p.item.id] ? ' is-use' : '') +
        (lightOf(p.item) ? ' is-light' + (p.lightOff ? ' is-off' : '') : '') + (/^ceil_/.test(p.item.id) ? ' is-ceil' : '') +
        '" data-id="' + esc(p.id) + '" style="' + self.boxStyle(p) + (lightOf(p.item) ? '--lc:' + lightOf(p.item).c + ';' : '') + '">' +
        '<img src="' + esc(p.item.imageUrl) + '" alt="' + esc(p.item.name) + '" draggable="false">' +
        (p.egg ? eggOnNestHtml(p.egg) : '') + '</div>';
    });
    if (pet) {
      html += '<div class="ma-room-pet"><img src="' + esc(pet.imageUrl) + '" alt="' + esc(pet.name) + '"></div>';
    }
    this.stage.innerHTML = html;
    if (!this.editing) { preloadPieceSounds(pieces); this.placeLights(); this.startRoamers(); }
    if (this.onRendered) this.onRendered();
  };

  RoomRenderer.prototype.placeLights = function () {
    var self = this;
    this.stage.querySelectorAll('.ma-piece.is-light').forEach(function (el) {
      var img = el.querySelector('img');
      if (img.complete && img.naturalWidth) self.lightUp(el);
      else img.addEventListener('load', function () { self.lightUp(el); }, { once: true });
    });
  };

  /** Redraws one light's glow: a halo at the bulb, plus a soft beam and a pool of light below lamps that shine down. */
  RoomRenderer.prototype.lightUp = function (el) {
    var id = el.getAttribute('data-id'), p = this.find(id), L = p && lightOf(p.item);
    this.stage.querySelectorAll('.ma-glow[data-for="' + id + '"]').forEach(function (g) { g.remove(); });
    var img = el.querySelector('img');
    if (!L || p.lightOff || !el.isConnected || !img.naturalWidth) return;
    var sr = this.stage.getBoundingClientRect(), br = el.getBoundingClientRect(), self = this;
    if (!sr.width || !sr.height) {
      el._lightTry = (el._lightTry || 0) + 1;
      if (el._lightTry < 15) setTimeout(function () { self.lightUp(el); }, 400);
      return;
    }
    var k = Math.min(br.width / img.naturalWidth, br.height / img.naturalHeight);
    var aw = img.naturalWidth * k, ah = img.naturalHeight * k;
    var ax = br.left - sr.left + (br.width - aw) / 2;
    var ay = br.top - sr.top + (el.classList.contains('is-ceil') ? 0 : br.height - ah);
    var X = function (px) { return (px / sr.width * 100).toFixed(2) + '%'; };
    var Y = function (px) { return (px / sr.height * 100).toFixed(2) + '%'; };
    var cx = ax + (p.flipped ? 1 - L.x : L.x) * aw, cy = ay + L.y * ah;
    var d = ' data-for="' + esc(id) + '" style="--lc:' + L.c + ';';
    var html = '<i class="ma-glow ma-glow-halo"' + d + 'left:' + X(cx) + ';top:' + Y(cy) + ';width:' + X(L.r * 2 * sr.width) + '"></i>';
    if (L.beam) {
      var end = L.beam === 'floor' ? br.bottom - sr.top : Math.min(sr.height * 0.97, cy + sr.height * 0.42);
      var topW = Math.max(aw * (L.bw || 0.5), 4), botW = Math.max(topW * 3, sr.width * 0.16);
      var inset = (50 - topW / botW * 50).toFixed(1);
      html += '<i class="ma-glow ma-glow-beam"' + d + 'left:' + X(cx - botW / 2) + ';top:' + Y(cy) + ';width:' + X(botW) +
        ';height:' + Y(Math.max(0, end - cy)) + ';clip-path:polygon(' + inset + '% 0,' + (100 - inset) + '% 0,100% 100%,0 100%)"></i>' +
        '<i class="ma-glow ma-glow-pool"' + d + 'left:' + X(cx) + ';top:' + Y(end) + ';width:' + X(botW * 1.25) + '"></i>';
    }
    el.insertAdjacentHTML('afterend', html);
  };

  RoomRenderer.prototype.boxStyle = function (p) {
    var g = this.grid;
    return 'left:' + (p.x / g.cols * 100) + '%;top:' + (p.y / g.rows * 100) + '%;' +
      'width:' + (p.item.width / g.cols * 100) + '%;height:' + (p.item.height / g.rows * 100) + '%;' +
      'z-index:' + this.depth(p) + ';';
  };

  RoomRenderer.prototype.find = function (id) {
    for (var i = 0; i < this.pieces.length; i++) if (this.pieces[i].id === id) return this.pieces[i];
    return null;
  };

  RoomRenderer.prototype.changed = function () {
    if (this.onChange) this.onChange();
  };

  RoomRenderer.prototype.bindPointer = function () {
    var self = this;
    this.stage.addEventListener('pointerdown', function (e) {
      if (!self.editing) {
        if (self.onTap) self.onTap(e, self.cellAt(e.clientX, e.clientY));
        return;
      }
      var el = e.target.closest('.ma-piece');
      var cell = self.cellAt(e.clientX, e.clientY);
      if (el) {
        var p = self.find(el.getAttribute('data-id'));
        if (!p) return;
        e.preventDefault();
        self.stage.setPointerCapture(e.pointerId);
        self.drag = { piece: p, el: el, offX: cell.cx - p.x, offY: cell.cy - p.y, moved: false, startX: e.clientX, startY: e.clientY };
        el.classList.add('is-dragging');
        return;
      }
      if (self.trayPick) {
        var tp = self.find(self.trayPick);
        if (!tp) return;
        var spot = self.fit(tp.item, cell.cx - tp.item.width / 2, cell.cy - tp.item.height + 0.5);
        tp.x = spot.x;
        tp.y = spot.y;
        tp.isPlaced = true;
        self.trayPick = null;
        self.selectedId = tp.id;
        self.rerender();
        self.changed();
        return;
      }
      if (self.selectedId) {
        self.selectedId = null;
        self.rerender();
      }
    });
    this.stage.addEventListener('pointermove', function (e) {
      var d = self.drag;
      if (!d) return;
      if (!d.moved && Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) < 6) return;
      d.moved = true;
      var cell = self.cellAt(e.clientX, e.clientY);
      var spot = self.fit(d.piece.item, cell.cx - d.offX, cell.cy - d.offY);
      if (spot.x !== d.piece.x || spot.y !== d.piece.y) {
        d.piece.x = spot.x;
        d.piece.y = spot.y;
        d.el.setAttribute('style', self.boxStyle(d.piece));
      }
    });
    function end() {
      var d = self.drag;
      if (!d) return;
      self.drag = null;
      d.el.classList.remove('is-dragging');
      self.selectedId = d.piece.id;
      self.rerender();
      if (d.moved) self.changed();
    }
    this.stage.addEventListener('pointerup', end);
    this.stage.addEventListener('pointercancel', end);
  };

  RoomRenderer.prototype.rerender = function () {
    this.render(this.roomUrl, this.pieces, this.pet);
    if (this.onSelect) this.onSelect(this.selectedId);
  };

  RoomRenderer.prototype.show = function (roomUrl, pieces, pet) {
    this.roomUrl = roomUrl;
    this.pet = pet;
    this.render(roomUrl, pieces, pet);
  };

  // ------------------------------------------------------------ Sound

  function sfx(id) { if (window.MS) MS.play(id); }

  /** Last 3 seconds of a timer tick once per second. */
  function sfxCountdown(holder, secLeft) {
    if (secLeft > 3 || secLeft < 1 || holder.lastTick === secLeft) return;
    holder.lastTick = secLeft;
    sfx('tick');
  }

  /** Picks the tracks for what is on screen: arena → duel, live quiz show → quiz, plaza (by the Seoul sky),
   *  otherwise my/friend room. A pool rotates to the next song each time one ends. */
  function sceneMusic() {
    if (!window.MS) return;
    var m = new Date().getMonth() + 1;
    if (document.querySelector('.ma-bf:not(.is-leaving)')) return MS.music(['duel', 'duel2']);
    if (live.ownerId === PLAZA && quiz.running) return MS.music(['quiz', 'quiz2']);
    if (live.ownerId === PLAZA) return MS.music(['plaza', 'plaza_' + plazaPhase()]);
    if (WORLD_SKY[live.ownerId]) return MS.music([live.ownerId + '_' + plazaPhase(), live.ownerId]);
    MS.music(m === 10 || m === 11 ? ['event', 'event2', 'event3'] : ['room', 'room2', 'room3']);
  }

  function openSoundSettings() {
    var p = window.MS ? MS.prefs : { sfx: false, bgm: false, vol: 0.8 };
    openModal('<h3>🔊 Sound</h3>' +
      '<label class="ma-sound-row"><span>🎵 Music</span><input type="checkbox" id="maSndBgm"' + (p.bgm ? ' checked' : '') + '></label>' +
      '<label class="ma-sound-row"><span>✨ Sound effects</span><input type="checkbox" id="maSndSfx"' + (p.sfx ? ' checked' : '') + '></label>' +
      '<label class="ma-sound-row"><span>🔈 Volume</span><input type="range" id="maSndVol" min="0" max="1" step="0.05" value="' + p.vol + '"></label>' +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn" data-close="1">Done</button></div>', function () {
      $('maSndBgm').onchange = function () { MS.set('bgm', this.checked); paintSoundBtn(); };
      $('maSndSfx').onchange = function () { MS.set('sfx', this.checked); paintSoundBtn(); if (this.checked) sfx('coin'); };
      $('maSndVol').onchange = function () { MS.set('vol', Number(this.value)); sfx('coin'); };
    });
  }

  function paintSoundBtn() {
    var b = $('maSoundBtn');
    if (!b || !window.MS) return;
    var on = MS.prefs.sfx || MS.prefs.bgm;
    b.innerHTML = '<i class="fa-solid ' + (on ? 'fa-volume-high' : 'fa-volume-xmark') + '"></i>';
  }

  // ------------------------------------------------------------ Full-screen battle stage

  /** Covers the whole screen with the arena; opts.onClose shows a ✕ (leaving keeps a ranked duel saved). */
  function battleShell(opts) {
    opts = opts || {};
    battleShellClose(true);
    var el = document.createElement('div');
    el.id = 'maBattleFull';
    el.className = 'ma-bf is-entering' + (opts.cls ? ' ' + opts.cls : '');
    el.innerHTML = '<div class="ma-bf-bg"></div><div class="ma-bf-swirl"><i></i><i></i><i></i></div>' +
      (opts.onClose ? '<button type="button" class="ma-bf-close" id="maBfClose" aria-label="Leave">✕</button>' : '') +
      '<div class="ma-bf-body" id="maBfBody"></div>';
    document.body.appendChild(el);
    document.body.classList.add('ma-bf-open');
    if (opts.onClose) $('maBfClose').onclick = opts.onClose;
    setTimeout(function () { el.classList.remove('is-entering'); }, 1300);
    sceneMusic();
    return $('maBfBody');
  }

  function battleShellClose(instant) {
    var el = $('maBattleFull');
    document.body.classList.remove('ma-bf-open');
    if (!el) return;
    el.id = '';
    el.querySelectorAll('[id]').forEach(function (x) { x.removeAttribute('id'); });
    if (instant) { el.remove(); return; }
    el.classList.add('is-leaving');
    sceneMusic();
    setTimeout(function () { el.remove(); }, 380);
  }

  /** "A VS B" plates slide in, then DUEL START!, then FIGHT! — about 2.6s before cb. */
  function duelIntro(host, left, right, opts, cb) {
    opts = opts || {};
    var box = document.createElement('div');
    box.className = 'ma-intro';
    var plate = function (f, side) {
      var el = MH.elementOf(f.character);
      return '<div class="ma-intro-plate side-' + side + '" style="--aura:' + el.colors[2] + '"><span>' + el.icon + '</span><b>' + esc(f.name) + '</b>' +
        (f.sub ? '<small>' + esc(f.sub) + '</small>' : '') + '</div>';
    };
    box.innerHTML = '<div class="ma-intro-flash"></div>' + plate(left, 'L') + '<div class="ma-intro-vs">VS</div>' + plate(right, 'R') +
      '<div class="ma-intro-title">' + esc(opts.title || 'DUEL START!') + (opts.sub ? '<small>' + esc(opts.sub) + '</small>' : '') + '</div>' +
      '<div class="ma-intro-fight">FIGHT!</div>';
    host.appendChild(box);
    sfx('duel_start');
    setTimeout(function () { box.classList.add('is-title'); }, 900);
    setTimeout(function () { box.classList.add('is-fight'); sfx('fight'); }, 1900);
    setTimeout(function () { box.classList.add('is-out'); }, 2500);
    setTimeout(function () { box.remove(); if (cb) cb(); }, 2850);
  }

  function energyHtml(n, max, label, ultAt) {
    max = max || 9;
    if (ultAt == null) ultAt = max;
    var pips = '';
    for (var i = 0; i < max; i++) pips += '<span class="' + (i < n ? 'on' : '') + '"></span>';
    var ready = n >= ultAt;
    return '<span class="ma-energy' + (ready ? ' is-full' : '') + (max > 6 ? ' is-many' : '') + '" title="Easy words charge 1 energy. Hard words and sentences charge 3. The basic spell is free. 3 casts a power spell. 6 casts your ultimate.">' +
      (label ? '<em>' + label + '</em>' : '⚡') + '<span class="ma-energy-pips">' + pips + '</span>' + (ready ? '<b>ULT READY!</b>' : '') + '</span>';
  }

  // ------------------------------------------------------------ DuelArena

  var SKILL_INDEX = { basic: 0, power: 1, ult: 2 };

  /**
   * Arena visuals: lunges, spell effects, damage pop-ups and HP bars.
   * Replays a stored battle_log, or (opts.manual) plays turns one at a time for a live quiz duel.
   */
  function DuelArena(container, log, opts) {
    this.container = container;
    this.log = log;
    this.opts = opts || {};
    this.timer = null;
    this.index = 0;
  }

  DuelArena.prototype.fighterHtml = function (side, f) {
    var el = MH.elementOf(f.character);
    return '<div class="ma-fighter side-' + side + '" id="maFighter' + side + '" style="--aura:' + el.colors[2] + '">' +
      '<div class="ma-fighter-name">' + esc(f.name) + (f.isBot ? ' 🤖' : '') + '</div>' +
      (f.power ? '<div class="ma-fighter-pow">' + (f.level ? '<b>Lv ' + esc(f.level) + '</b> · ' : '') + el.icon + ' ⚡ ' + esc(f.power.total) +
        (f.power.buff ? ' · 📚 +20%' : '') + '</div>'
        : '<div class="ma-fighter-pow" id="maPow' + side + '">' + (f.sub || el.icon) + '</div>') +
      '<div class="ma-fighter-stage">' +
      MH.heroHtml(lookOf(f), 'size-arena' + (side === 'D' ? ' is-left' : '')) +
      (f.pet ? '<img class="ma-fighter-pet' + (f.pet.species && !(f.pet.anim && f.pet.anim.idle) ? ' is-still' : '') + '" id="maPet' + side + '" src="' + esc(MH.petAnim(f.pet, 'idle')) +
        '" alt="" style="--pet-scale:' + esc((f.pet && f.pet.scale) || 1) + '">' : '') +
      '</div>' +
      '<div class="ma-hp" id="maHp' + side + '"><span></span></div>' +
      '<div class="ma-hp-num" id="maHpNum' + side + '">' + (f.maxHp || this.log.hp) + ' / ' + (f.maxHp || this.log.hp) + '</div>' +
      '</div>';
  };

  DuelArena.prototype.start = function () {
    var L = this.log;
    if (!L.attacker.character) L.attacker.character = 'wizard';
    if (!L.defender.character) L.defender.character = 'witch';
    var manual = !!this.opts.manual;
    this.container.innerHTML =
      '<div class="ma-arena" id="maArena"><div class="ma-arena-stars"></div>' +
      (this.opts.badge || '') +
      '<div class="ma-arena-row">' +
      this.fighterHtml('A', L.attacker) +
      '<div class="ma-vs">VS</div>' +
      this.fighterHtml('D', L.defender) +
      '</div>' +
      '<div class="ma-arena-log" id="maArenaLog">' + (this.opts.logText || (manual ? 'Answer right to charge ⚡ — then pick your spell' : 'Ready… cast!')) + '</div>' +
      '<canvas class="ma-fx" id="maFx"></canvas>' +
      '</div>' +
      (manual ? '<div id="maQuiz"></div>'
        : '<div class="ma-edit-bar"><span class="ma-spacer"></span><button type="button" class="ma-btn ma-btn-ghost ma-btn-sm" id="maSkip">Skip ⏩</button></div>') +
      '<div id="maResult"></div>';
    this.fx = new MH.FX($('maFx'), $('maArena'));
    var self = this;
    if (manual) return;
    $('maSkip').onclick = function () { self.finish(); };
    this.timer = setTimeout(function () { self.step(); }, 800);
  };

  DuelArena.prototype.setHp = function (side, hp) {
    var f = side === 'A' ? this.log.attacker : this.log.defender;
    var max = f.maxHp || this.log.hp;
    var bar = $('maHp' + side);
    if (!bar) return;
    bar.firstChild.style.width = Math.max(0, hp / max * 100) + '%';
    bar.classList.toggle('low', hp / max < 0.35);
    $('maHpNum' + side).textContent = hp + ' / ' + max;
  };

  /** Centre of a hero (or pet) in canvas coordinates. */
  DuelArena.prototype.pointOf = function (el, yFrac) {
    var c = $('maFx').getBoundingClientRect();
    var r = el.getBoundingClientRect();
    return { x: r.left - c.left + r.width / 2, y: r.top - c.top + r.height * (yFrac == null ? 0.55 : yFrac) };
  };

  /** Animates one turn; quiz turns carry t.skill / t.move ('miss' = wrong answer, tiny hit). */
  DuelArena.prototype.playTurn = function (t, ult, done) {
    var L = this.log;
    var self = this;
    var who = t.actor === 'A' ? L.attacker : L.defender;
    var targetSide = t.actor === 'A' ? 'D' : 'A';
    if (this.fx && !this.fx.parts.length) this.fx.resize();
    if (t.move === 'pet') return this.playPet(t, who, targetSide, done);
    var el = MH.elementOf(who.character);
    var miss = t.move === 'miss' || t.move === 'blocked';
    var skill = el.skills[t.skill ? SKILL_INDEX[t.skill] : (ult ? 2 : (t.move === 'crit' ? 1 : 0))];
    var arena = $('maArena');
    var actor = $('maFighter' + t.actor);
    var target = $('maFighter' + targetSide);
    var lead = 0;
    if (ult) {
      lead = 850;
      arena.classList.add('is-ult');
      var banner = document.createElement('div');
      banner.className = 'ma-ult';
      banner.style.setProperty('--aura', el.colors[2]);
      banner.innerHTML = '<small>ULTIMATE</small><b>' + esc(skill.name) + '!</b>';
      arena.appendChild(banner);
      sfx('ult');
      setTimeout(function () { if (banner.parentNode) banner.parentNode.removeChild(banner); }, 1150);
    }
    $('maArenaLog').textContent = t.move === 'miss'
      ? who.name + ' missed the question… tiny spark!'
      : who.name + ' — ' + skill.name + (t.move === 'crit' ? ' (CRITICAL!)' : '') + (t.fast ? ' ⚡ Fast!' : '') + '!';
    this.timer = setTimeout(function () {
      actor.classList.remove('is-casting', 'hit');
      void actor.offsetWidth;
      actor.classList.add('is-casting');
      actor.setAttribute('data-anim', 'c' + Date.now());
      var from = self.pointOf(actor.querySelector('.ma-hero'), 0.5);
      var to = self.pointOf(target.querySelector('.ma-hero'), 0.55);
      var dur = self.fx.cast(skill.fx, from, to, el, { blocked: miss, tier: t.skill || 'basic' }, function () {
        target.classList.remove('hit', 'is-casting');
        void target.offsetWidth;
        if (t.dmg > 0) {
          target.classList.add('hit');
          target.setAttribute('data-anim', 'h' + Date.now());
          if (!ult) sfx(t.move === 'crit' ? 'crit' : 'hit');
        }
        var pop = document.createElement('div');
        pop.className = 'ma-dmg' + (t.move === 'crit' || ult ? ' crit' : '') + (miss ? ' blocked' : '');
        pop.textContent = t.move === 'blocked' ? 'Blocked!' : '-' + t.dmg;
        target.appendChild(pop);
        setTimeout(function () { if (pop.parentNode) pop.parentNode.removeChild(pop); }, 900);
        self.setHp('A', t.hpA);
        self.setHp('D', t.hpD);
        if (ult) setTimeout(function () { arena.classList.remove('is-ult'); }, 350);
      });
      self.timer = setTimeout(done, Math.max(TURN_MS, dur + 380));
    }, lead);
  };

  /** The pet follows up every spell with its own skill: small orb from the pet, no hero cast. */
  DuelArena.prototype.playPet = function (t, who, targetSide, done) {
    var self = this;
    var target = $('maFighter' + targetSide);
    var pet = $('maPet' + t.actor);
    var to = this.pointOf(target.querySelector('.ma-hero'), 0.55);
    var petInfo = who.pet || {};
    var petSkill = (petInfo.skills || []).find(function (s) { return s.id === t.petSkill; });
    $('maArenaLog').textContent = '🐾 ' + (petInfo.name || who.name + '\'s pet') + (petSkill ? ' — ' + petSkill.name : '') + '!';
    if (pet) {
      pet.classList.remove('is-assist');
      void pet.offsetWidth;
      pet.classList.add('is-assist');
      this.fx.petAssist(this.pointOf(pet, 0.4), to);
    }
    this.timer = setTimeout(function () {
      target.classList.remove('hit', 'is-casting');
      void target.offsetWidth;
      target.classList.add('hit');
      var pop = document.createElement('div');
      pop.className = 'ma-dmg pet';
      pop.textContent = '🐾 -' + t.dmg;
      target.appendChild(pop);
      sfx('hit');
      setTimeout(function () { if (pop.parentNode) pop.parentNode.removeChild(pop); }, 900);
      self.setHp('A', t.hpA);
      self.setHp('D', t.hpD);
      self.timer = setTimeout(done, 650);
    }, pet ? 420 : 150);
  };

  DuelArena.prototype.step = function () {
    var L = this.log;
    var t = L.turns[this.index];
    if (!t) return this.finish();
    var isLast = this.index === L.turns.length - 1;
    this.index += 1;
    var self = this;
    var ult = t.skill ? t.skill === 'ult' : (isLast && t.actor === L.winner && t.move !== 'blocked');
    this.playTurn(t, ult, function () { self.step(); });
  };

  /** KO / victory poses and the winner's star burst. */
  DuelArena.prototype.endPose = function (winner, silent) {
    var loser = winner === 'A' ? 'D' : 'A';
    var self = this;
    var L = this.log;
    if (!silent) setTimeout(function () { sfx(winner === (self.opts.meSide || 'A') ? 'win' : 'lose'); }, 450);
    if ($('maArena')) $('maArena').classList.remove('is-ult');
    setTimeout(function () {
      if ($('maFighter' + loser)) $('maFighter' + loser).classList.add('is-ko');
      if ($('maFighter' + winner)) $('maFighter' + winner).classList.add('is-win');
      if (self.fx && $('maFighter' + winner)) {
        var p = self.pointOf($('maFighter' + winner).querySelector('.ma-hero'), 0.3);
        var winEl = MH.elementOf((winner === 'A' ? L.attacker : L.defender).character);
        self.fx.burst(p.x, p.y, { shape: 'star', colors: ['#fff', '#ffe08a', winEl.colors[2], '#ff80ab'] }, 30, 320, 16);
      }
    }, 450);
    $('maArenaLog').textContent = (winner === 'A' ? L.attacker.name : L.defender.name) + ' wins!';
  };

  DuelArena.prototype.finish = function () {
    clearTimeout(this.timer);
    if (this.finished) return;
    this.finished = true;
    var L = this.log;
    var last = L.turns[L.turns.length - 1] || { hpA: L.hp, hpD: L.hp };
    this.setHp('A', last.hpA);
    this.setHp('D', last.hpD);
    var skip = $('maSkip');
    if (skip) skip.parentNode.removeChild(skip);
    this.endPose(L.winner);
    var self = this;
    var meIsAttacker = this.opts.meSide !== 'D';
    var won = meIsAttacker ? L.winner === 'A' : L.winner === 'D';
    var html = '<div class="ma-result ' + (won ? 'win' : 'lose') + '">' +
      '<h3>' + (won ? 'Victory! 🎉' : 'So close! 💫') + '</h3>' +
      (L.quiz && meIsAttacker ? '<div class="ma-troph">📝 ' + esc(L.quiz.correct) + ' / ' + esc(L.quiz.total) + ' correct</div>' : '') +
      '<div class="ma-result-actions"><button type="button" class="ma-btn ma-btn-ghost" id="maDone">Done</button></div></div>';
    $('maResult').innerHTML = html;
    $('maDone').onclick = function () { if (self.opts.onDone) self.opts.onDone(); };
  };

  DuelArena.prototype.stop = function () {
    clearTimeout(this.timer);
    if (this.fx) this.fx.clear();
  };

  // ------------------------------------------------------------ QuizBattle

  function fighterFromSide(s) {
    return Object.assign({ name: s.name, level: s.level, isBot: s.isBot, maxHp: s.maxHp, power: { total: s.power, buff: !!(s.powerInfo && s.powerInfo.buff) } }, s.look);
  }

  var Q_TYPE_LABEL = { meaning: '📖 Meaning', korean: '🇰🇷 Korean → English', sentence: '✍️ Sentence' };

  /**
   * Live quiz duel. A right answer charges energy (easy +1, medium +2, hard or a sentence +3).
   * Then you pick a spell: basic is free, ⚡3 power, ⚡6 ultimate. A wrong answer only makes a tiny spark.
   */
  function QuizBattle(container, view, opts) {
    this.container = container;
    this.view = view;
    this.opts = Object.assign({}, opts);
    var done = this.opts.onDone;
    if (done) this.opts.onDone = function () { battleShellClose(); done.apply(null, arguments); };
    this.timer = null;
    this.busy = false;
    var self = this;
    var path = function (step) { return '/battle/' + encodeURIComponent(self.view.battleId) + '/' + step; };
    this.engine = {
      question: function () { return api(path('question'), { method: 'POST' }); },
      answer: function (choice) { return api(path('answer'), { method: 'POST', body: { choice: choice } }); },
      cast: function (skill) { return api(path('cast'), { method: 'POST', body: { skill: skill } }); }
    };
  }

  QuizBattle.prototype.start = function () {
    var v = this.view;
    var m = v.matchup.mine;
    var badge = (v.practice ? '<div class="ma-matchup practice">🧪 Practice duel — no League XP, just for fun</div>' : '') +
      (m > 1 ? '<div class="ma-matchup good">' + MH.elementOf(v.me.look.character).icon + ' Your element is strong here! +25%</div>'
        : (m < 1 ? '<div class="ma-matchup bad">' + MH.elementOf(v.opp.look.character).icon + ' Careful — their element is strong vs you</div>' : ''));
    this.arena = new DuelArena(this.container, {
      attacker: fighterFromSide(v.me), defender: fighterFromSide(v.opp), hp: v.me.maxHp, turns: []
    }, { manual: true, badge: badge });
    this.arena.start();
    this.arena.setHp('A', v.me.hp);
    this.arena.setHp('D', v.opp.hp);
    if (v.result) return this.showResult(v.result);
    if (v.question) return this.showQuestion(v.question);
    if (v.phase === 'action') return this.showPick();
    if (v.round > 0 || this.opts.noIntro) return this.askNext();
    var self = this;
    $('maQuiz').innerHTML = this.statusHtml(true) + '<div class="ma-q ma-q-wait">⚔️ Get ready…</div>';
    duelIntro($('maArena'), { name: v.me.name, character: v.me.look.character, sub: v.me.level ? 'Lv ' + v.me.level : '' },
      { name: v.opp.name, character: v.opp.look.character, sub: v.opp.level ? 'Lv ' + v.opp.level : '' },
      { title: v.practice ? 'PRACTICE DUEL!' : 'DUEL START!', sub: 'Hard words charge more ⚡ · 3 = power spell · 6 = ultimate' },
      function () { if (!self.stopped) self.askNext(); });
  };

  QuizBattle.prototype.stop = function () {
    clearTimeout(this.timer);
    clearInterval(this.tick);
    this.stopped = true;
    if (this.arena) this.arena.stop();
    battleShellClose();
  };

  QuizBattle.prototype.statusHtml = function (dim) {
    var v = this.view;
    var me = v.me;
    var max = (v.mana && v.mana.max) || 9;
    var ultAt = (v.mana && v.mana.costs && v.mana.costs.ult) || 6;
    return '<div class="ma-quiz-status' + (dim ? ' is-dim' : '') + '"><span>Round ' + Math.min(v.round + 1, v.maxRounds) + ' / ' + v.maxRounds +
      (me.streak > 1 ? ' · 🔥 ' + me.streak : '') + '</span>' + energyHtml(me.mana, max, 'Energy', ultAt) + '</div>';
  };

  QuizBattle.prototype.askNext = function () {
    if (this.stopped) return;
    var self = this;
    this.busy = true;
    $('maQuiz').innerHTML = this.statusHtml(true) + '<div class="ma-q ma-q-wait">📜 Next question…</div>';
    this.engine.question()
      .then(function (view) {
        self.busy = false;
        self.view = view;
        if (self.stopped) return;
        if (view.question) self.showQuestion(view.question);
        else if (view.phase === 'action') self.showPick();
      })
      .catch(function (e) {
        self.busy = false;
        toast(e.message, true);
        if (e.code === 'BATTLE_DONE' || e.code === 'NO_BATTLE') { if (self.opts.onDone) self.opts.onDone(); return; }
        $('maQuiz').innerHTML = self.statusHtml() + '<div class="ma-q ma-q-wait"><button type="button" class="ma-btn" id="maRetryQ">Try again</button></div>';
        $('maRetryQ').onclick = function () { self.askNext(); };
      });
  };

  /** After a right answer, the student picks a spell they can afford. */
  QuizBattle.prototype.showPick = function () {
    var v = this.view;
    var me = v.me;
    var el = MH.elementOf(me.look.character);
    var costs = (v.mana && v.mana.costs) || { basic: 0, power: 3, ult: 6 };
    var skills = [
      { id: 'basic', name: el.skills[0].name, cost: costs.basic, ok: me.mana >= costs.basic, cls: '' },
      { id: 'power', name: el.skills[1].name, cost: costs.power, ok: !!(me.unlocked && me.unlocked.power) && me.mana >= costs.power, locked: !(me.unlocked && me.unlocked.power), cls: '' },
      { id: 'ult', name: el.skills[2].name, cost: costs.ult, ok: !!(me.unlocked && me.unlocked.ult) && me.mana >= costs.ult, locked: !(me.unlocked && me.unlocked.ult), cls: ' is-ult' }
    ];
    var best = null;
    skills.forEach(function (s) { if (s.ok) best = s; });
    this.busy = false;
    $('maQuiz').innerHTML = this.statusHtml() +
      '<div class="ma-q"><div class="ma-q-prompt">Pick a spell</div>' +
      '<div class="ma-spells">' + skills.map(function (s) {
        return '<button type="button" class="ma-spell' + s.cls + (best && best.id === s.id ? ' is-best' : '') + (s.locked ? ' is-locked' : '') + '" data-skill="' + s.id + '"' + (s.ok ? '' : ' disabled') + '>' +
          '<b>' + esc(s.name) + '</b><small>' + (s.locked ? 'Locked' : (s.cost ? '⚡ ' + s.cost : 'Free')) + '</small></button>';
      }).join('') + '</div>' +
      '<p class="ma-muted" style="margin:0.45rem 0 0;text-align:center">The free spell keeps your energy for a bigger one.</p></div>';
    var self = this;
    $('maQuiz').querySelectorAll('.ma-spell').forEach(function (b) {
      b.onclick = function () { self.cast(b.getAttribute('data-skill')); };
    });
  };

  QuizBattle.prototype.cast = function (skill) {
    if (this.busy) return;
    this.busy = true;
    var self = this;
    $('maQuiz').querySelectorAll('.ma-spell').forEach(function (b) { b.disabled = true; });
    this.engine.cast(skill)
      .then(function (res) { if (!self.stopped) self.playEvents(res); })
      .catch(function (e) {
        self.busy = false;
        toast(e.message, true);
        if (e.code === 'BATTLE_DONE') { if (self.opts.onDone) self.opts.onDone(); return; }
        self.askNext();
      });
  };

  /** Size classes for the duel dock so long definitions / sentences still fit a phone screen. */
  function qLenCls(prompt, choices) {
    var longest = (choices || []).reduce(function (m, c) { return Math.max(m, String(c).length); }, 0);
    return (longest > 38 ? ' is-long-choices' : '') + (String(prompt || '').length > 60 ? ' is-long-prompt' : '');
  }

  QuizBattle.prototype.showQuestion = function (q) {
    var self = this;
    var full = q.timeLimit || 15;
    var limit = q.timeLeft != null ? Math.min(full, q.timeLeft) : full;
    $('maQuiz').innerHTML = this.statusHtml() +
      '<div class="ma-q' + qLenCls(q.prompt, q.choices) + '">' +
      '<div class="ma-q-timer"><span id="maQBar"></span></div>' +
      '<div class="ma-q-head"><span class="ma-q-skill">' + (Q_TYPE_LABEL[q.type] || '📖 Question') + ' · ⚡+' + (q.energy || 1) + '</span>' +
      '<span class="ma-q-sec" id="maQSec">' + limit + '</span></div>' +
      '<div class="ma-q-prompt">' + esc(q.prompt) + '</div>' +
      '<div class="ma-q-choices">' + q.choices.map(function (c, i) {
        return '<button type="button" class="ma-choice" data-i="' + i + '">' + esc(c) + '</button>';
      }).join('') + '</div>' +
      '<div class="ma-q-feedback" id="maQFeedback"></div></div>';
    var bar = $('maQBar');
    bar.style.transition = 'none';
    bar.style.width = (limit / full * 100) + '%';
    void bar.offsetWidth;
    bar.style.transition = 'width ' + limit + 's linear';
    bar.style.width = '0%';
    var startAt = Date.now();
    clearInterval(this.tick);
    this.tick = setInterval(function () {
      var left = Math.max(0, limit - Math.floor((Date.now() - startAt) / 1000));
      if ($('maQSec')) $('maQSec').textContent = left;
      if (!self.busy) sfxCountdown(self, left);
      if (Date.now() - startAt >= limit * 1000) self.answer(null, null);
    }, 250);
    $('maQuiz').querySelectorAll('.ma-choice').forEach(function (b) {
      b.onclick = function () { self.answer(q.choices[Number(b.getAttribute('data-i'))], b); };
    });
  };

  QuizBattle.prototype.answer = function (choice, btnEl) {
    if (this.busy) return;
    this.busy = true;
    clearInterval(this.tick);
    var self = this;
    var bar = $('maQBar');
    if (bar) { bar.style.width = getComputedStyle(bar).width; bar.style.transition = 'none'; }
    $('maQuiz').querySelectorAll('.ma-choice').forEach(function (b) { b.disabled = true; });
    if (btnEl) btnEl.classList.add('is-picked');
    if ($('maQFeedback')) $('maQFeedback').textContent = choice == null ? '⏰ Time\'s up!' : 'Checking…';
    this.engine.answer(choice)
      .then(function (res) {
        if (self.stopped) return;
        var rv = res.reveal;
        $('maQuiz').querySelectorAll('.ma-choice').forEach(function (b) {
          if (b.textContent === rv.answer) b.classList.add('is-right');
          else if (b === btnEl) b.classList.add('is-wrong');
        });
        var fb = $('maQFeedback');
        var wordLine = rv.word ? '<div class="ma-q-word"><b>' + esc(rv.word.w) + '</b>' + (rv.word.ko ? ' = ' + esc(rv.word.ko) : '') + '</div>' : '';
        var castLine = ' +' + (rv.energy || 1) + ' ⚡';
        fb.className = 'ma-q-feedback ' + (rv.correct ? 'good' : 'bad');
        fb.innerHTML = (rv.correct ? '✅ Correct!' + castLine
          : (rv.timedOut ? '⏰ Time\'s up!' : '❌ Not quite.') + ' Answer: <b>' + esc(rv.answer) + '</b>') + wordLine;
        sfx(rv.correct ? 'correct' : 'wrong');
        if (rv.correct) setTimeout(function () { sfx('energy'); }, 250);
        self.view = res.battle;
        self.timer = setTimeout(function () {
          if (self.stopped) return;
          if (rv.correct && res.battle.phase === 'action') return self.showPick();
          self.playEvents(res);
        }, rv.correct ? 700 : 2200);
      })
      .catch(function (e) {
        self.busy = false;
        toast(e.message, true);
        if (e.code === 'BATTLE_DONE') { if (self.opts.onDone) self.opts.onDone(); return; }
        if (e.code === 'NO_QUESTION' || e.code === 'BATTLE_BUSY') {
          return api('/battle/active').then(function (res) {
            if (!res.battle || res.battle.battleId !== self.view.battleId) { if (self.opts.onDone) self.opts.onDone(); return; }
            self.view = res.battle;
            if (res.battle.phase === 'action') self.showPick();
            else self.askNext();
          }).catch(function () { if (self.opts.onDone) self.opts.onDone(); });
        }
        var fb = $('maQFeedback');
        if (fb) {
          fb.innerHTML = '📶 Connection problem. <button type="button" class="ma-btn ma-btn-sm" id="maRetryA">Try again</button>';
          $('maRetryA').onclick = function () { self.answer(choice, btnEl); };
        }
      });
  };

  QuizBattle.prototype.playEvents = function (res) {
    var self = this;
    var events = res.events.slice();
    this.view = res.battle;
    var box = $('maQuiz');
    var card = box.querySelector('.ma-q');
    box.innerHTML = this.statusHtml(true) + (card ? card.outerHTML : '<div class="ma-q ma-q-wait"></div>');
    box.querySelector('.ma-q').classList.add('is-resolving');
    function next() {
      if (self.stopped) return;
      var t = events.shift();
      if (!t) {
        self.busy = false;
        self.view = res.battle;
        if (res.battle.result) return self.showResult(res.battle.result);
        return self.askNext();
      }
      self.arena.playTurn(t, t.skill === 'ult' && t.correct && t.move !== 'pet', next);
    }
    next();
  };

  QuizBattle.prototype.showResult = function (r) {
    var self = this;
    $('maQuiz').innerHTML = '';
    this.arena.endPose(r.won ? 'A' : 'D');
    if (this.opts.onFinish) this.opts.onFinish(r);
    var reviewHtml = r.wrongWords && r.wrongWords.length
      ? '<div class="ma-review"><div class="ma-review-title">📚 Words to review (added to your English Booster review)</div>' +
        r.wrongWords.map(function (w) { return '<span><b>' + esc(w.w) + '</b>' + (w.ko ? ' ' + esc(w.ko) : '') + '</span>'; }).join('') + '</div>'
      : '';
    if (r.practice) {
      $('maResult').innerHTML = '<div class="ma-result win"><h3>' + (r.won ? 'Practice clear! 🎉' : 'Nice try! 💪') + '</h3>' +
        '<div class="ma-reward-row"><span>📝 ' + esc(r.quiz.correct) + ' / ' + esc(r.quiz.total) + '</span></div>' + reviewHtml +
        '<p class="ma-muted">' + (this.opts.tutorial ? 'Real duels work the same way — a hard word charges more ⚡. At 3 you can cast a power spell, and at 6 your ultimate!'
          : 'Practice duels give no league XP or rewards — but every word counts!') + '</p>' +
        '<div class="ma-result-actions">' +
        (this.opts.onAgain ? '<button type="button" class="ma-btn" id="maAgain">🧪 Practice again</button>' : '') +
        '<button type="button" class="ma-btn' + (this.opts.onAgain ? ' ma-btn-ghost' : '') + '" id="maDone">' + (this.opts.tutorial ? 'Next ➜' : 'Done') + '</button></div></div>';
      if ($('maAgain')) $('maAgain').onclick = function () { self.opts.onAgain(); };
      $('maDone').onclick = function () { if (self.opts.onDone) self.opts.onDone(); };
      $('maResult').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    var el = MH.elementOf(this.view.me.look.character);
    var unlockNames = { power: el.skills[1].name, ult: el.skills[2].name, passive: el.passive };
    var html = '<div class="ma-result ' + (r.won ? 'win' : 'lose') + '">' +
      '<h3>' + (r.won ? 'Victory! 🎉' : 'So close! 💫') + '</h3>' +
      '<div class="ma-reward-row">' +
      '<span>🏆 ' + (r.leagueXp ? '+' + esc(r.leagueXp) + ' League XP' : '<small>League XP maxed today</small>') + '</span>' +
      '<span>⭐ +' + esc(r.xp) + ' Hero XP' + (r.firstWin ? ' <small>(first win today!)</small>' : '') + '</span>' +
      '<span>📝 ' + esc(r.quiz.correct) + ' / ' + esc(r.quiz.total) + '</span></div>';
    if (r.levelUp) {
      setTimeout(function () { sfx('levelup'); }, 2600);
      html += '<div class="ma-levelup">🎊 Level up! <b>Lv ' + esc(r.level) + '</b>' +
        (r.unlocked && r.unlocked.length ? '<div>New skill: ' + r.unlocked.map(function (k) { return '<b>' + esc(unlockNames[k]) + '</b>'; }).join(', ') + '</div>' : '') +
        '<div class="ma-li-sub">🎁 A level-up chest is waiting in Quests!</div></div>';
    }
    if (r.drop) html += rewardLineHtml(r.drop);
    html += reviewHtml;
    if (!r.won && r.buffState === 'pending') {
      html += '<div class="ma-lose-cta">📚 Study Reading now to get <b>+20% Power</b> for your next duel!</div>';
    }
    html += '<div class="ma-result-actions">';
    if (!r.won && r.buffState === 'pending') html += '<a class="ma-btn ma-btn-gold" href="/student#booster">Go to Reading Booster</a>';
    if (this.opts.onAgain) html += '<button type="button" class="ma-btn" id="maAgain">⚔️ Duel again</button>';
    html += '<button type="button" class="ma-btn ma-btn-ghost" id="maDone">Done</button></div></div>';
    $('maResult').innerHTML = html;
    if ($('maAgain')) $('maAgain').onclick = function () { self.opts.onAgain(); };
    $('maDone').onclick = function () { if (self.opts.onDone) self.opts.onDone(); };
    $('maResult').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  // ------------------------------------------------------------ Practice duel (server, no rewards)

  /** opts.tutorial: first-visit coach flow; otherwise the Duel tab's unlimited practice. */
  function startPractice(onDone, opts) {
    opts = opts || {};
    switchTab('duel');
    var go = function () {
      if (!$('maArenaWrap') || !$('maDuelHome')) return setTimeout(go, 150);
      api('/battle/practice', { method: 'POST' }).then(function (view) {
        state.arena = new QuizBattle(arenaWrap(function () {
          if (state.arena) { state.arena.stop(); state.arena = null; }
          if (onDone) onDone();
        }), view, {
          tutorial: !!opts.tutorial,
          onDone: onDone,
          onAgain: opts.tutorial ? null : function () { startPractice(onDone, opts); }
        });
        state.arena.start();
      }).catch(function (e) { toast(e.message, true); if (!opts.tutorial) renderDuelPanel(); });
    };
    go();
  }

  // ------------------------------------------------------------ Word Trail (see magic-trail.js)

  function apiBlob(path) {
    var headers = {};
    var token = readToken();
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(API_BASE + (MASTER ? '/api/game/master' : '/api/student/game') + path, { headers: headers, cache: 'no-store' })
      .then(function (res) { if (!res.ok) throw new Error('Audio unavailable'); return res.blob(); });
  }

  var trailReady = false;
  function ensureTrailDeps() {
    if (!window.MagicTrail) return false;
    if (!trailReady) {
      MagicTrail.init({
        api: api, apiBlob: apiBlob, esc: esc, toast: toast, sfx: sfx, openChest: openChest,
        rewardLineHtml: rewardLineHtml, qLenCls: qLenCls, Q_TYPE_LABEL: Q_TYPE_LABEL,
        onClose: function () { refreshQuestBadge(); worldTrail.data = {}; if (WORLDS[state.visit]) renderVisit(state.visit, true); }
      });
      trailReady = true;
    }
    return true;
  }
  function openTrail(world, regionId) {
    if (MASTER) return toast('Master mode watches — students explore the trail!', true);
    if (!ensureTrailDeps()) return toast('Word Trail is loading… try again in a moment.', true);
    MagicTrail.open(world || null, regionId || null);
  }

  /**
   * Word Trail on the shared maps. Each park is the entrance to one chapter — region pins, today's
   * sparkle (find all three parks' sparkles for +1 step), and on weekends the festival tent in Central
   * Park. The Trail edge button only shows inside a park, so the trip there means something.
   */
  // Per-park trail data, fetched in parallel with the map itself (and prefetched from the plaza) so the
  // pins appear the moment the park is drawn instead of one round-trip later.
  var worldTrail = { data: {}, inflight: {} };
  function isPark(placeId) { return !!(placeId && placeId !== PLAZA && WORLDS[placeId]); }
  function fetchWorldTrail(placeId, force) {
    if (MASTER || !isPark(placeId)) return Promise.resolve(null);
    if (!force && worldTrail.data[placeId]) return Promise.resolve(worldTrail.data[placeId]);
    if (worldTrail.inflight[placeId]) return worldTrail.inflight[placeId];
    var p = api('/explore/world/' + encodeURIComponent(placeId)).then(function (w) {
      worldTrail.data[placeId] = w;
      delete worldTrail.inflight[placeId];
      return w;
    }).catch(function () { delete worldTrail.inflight[placeId]; return worldTrail.data[placeId] || null; });
    worldTrail.inflight[placeId] = p;
    return p;
  }
  function prefetchWorldTrails() {
    if (MASTER) return;
    Object.keys(WORLDS).forEach(function (id) { if (isPark(id)) fetchWorldTrail(id); });
  }

  function paintExplore(stage, placeId) {
    if (!stage || MASTER) return;
    stage.querySelectorAll('.ma-explore-tip, .ma-explore-spot, .ma-trail-launch, .ma-trail-pin-world, .ma-trail-spark').forEach(function (n) { n.remove(); });
    if (!isPark(placeId)) return;
    var cached = worldTrail.data[placeId];
    if (cached) renderWorldPins(stage, placeId, cached);
    // Fresh copy (already in flight if we came through renderVisit / the plaza)
    fetchWorldTrail(placeId, !cached).then(function (w) {
      if (!w || w === cached) return;
      if (state.visit !== placeId || !stage.isConnected) return;
      renderWorldPins(stage, placeId, w);
    });
  }

  function renderWorldPins(stage, placeId, w) {
    stage.querySelectorAll('.ma-explore-tip, .ma-trail-pin-world, .ma-trail-spark').forEach(function (n) { n.remove(); });
    (function () {
      // Region pins
      w.regions.forEach(function (r) {
        var pin = document.createElement('button');
        pin.type = 'button';
        pin.className = 'ma-trail-pin-world' + (r.complete ? ' is-complete' : (r.unlocked ? ' is-open' : ' is-locked'));
        pin.style.left = r.x + '%';
        pin.style.top = r.y + '%';
        pin.style.setProperty('--rt', r.theme);
        pin.innerHTML = '<b>' + esc(r.icon) + '</b><span>' + esc(r.name) + '</span>' +
          (r.unlocked ? '<small>⭐ ' + esc(r.stars) + '/' + esc(r.maxStars) + '</small>' : '<small>🔒</small>');
        pin.onclick = function (e) {
          e.preventDefault();
          e.stopPropagation();
          if (!r.unlocked) {
            sfx('wrong');
            var l = r.lock || {};
            return toast(l.needBoss ? 'Defeat the boss of ' + l.prev + ' first!' : (l.haveStars < l.needStars ? 'Collect ' + l.needStars + '★ in ' + l.prev + ' first.' : 'Master ' + l.needMastered + ' words first (you have ' + l.haveMastered + ').'), true);
          }
          openTrail(placeId, r.id);
        };
        stage.appendChild(pin);
      });
      // Festival tent (Central Park, weekends)
      if (w.festival && w.festival.open) {
        var tent = document.createElement('button');
        tent.type = 'button';
        tent.className = 'ma-trail-pin-world is-festival' + (w.festival.complete ? ' is-complete' : ' is-open');
        tent.style.left = '50%';
        tent.style.top = '72%';
        tent.innerHTML = '<img src="/img/magic/explore/icon_festival.png?v=20261027q" alt=""><span>' + esc(w.festival.icon + ' ' + w.festival.name) + '</span><small>🎪 Weekend Festival · open!</small>';
        tent.onclick = function (e) { e.preventDefault(); e.stopPropagation(); openTrail(placeId, w.festival.id); };
        stage.appendChild(tent);
      } else if (w.festival && !w.festival.open) {
        var tip = document.createElement('div');
        tip.className = 'ma-explore-tip';
        tip.textContent = '🎪 ' + w.festival.name + ' sets up here ' + (w.festival.daysUntil === 1 ? 'tomorrow' : 'Saturday') + '!';
        stage.appendChild(tip);
      }
      // Today's sparkle
      if (!w.spot.found) {
        var sp = document.createElement('button');
        sp.type = 'button';
        sp.className = 'ma-trail-spark';
        sp.style.left = w.spot.x + '%';
        sp.style.top = w.spot.y + '%';
        sp.title = 'Something sparkles here…';
        sp.innerHTML = '<i>✦</i>';
        sp.onclick = function (e) {
          e.preventDefault();
          e.stopPropagation();
          sp.disabled = true;
          api('/explore/world/' + encodeURIComponent(placeId) + '/spot', { method: 'POST' }).then(function (res) {
            sp.remove();
            w.spot.found = true;
            sfx(res.bonusStep ? 'cheer' : 'correct');
            showSparkleFind(res);
            refreshQuestBadge();
          }).catch(function (e2) { sp.disabled = false; toast(e2.message, true); });
        };
        stage.appendChild(sp);
      }
    })();
  }

  function showSparkleFind(res) {
    var w = res.word;
    openModal('<div class="ma-sparkle-find">' +
      '<div class="ma-sparkle-burst">✨</div>' +
      '<h3>You found a word!</h3>' +
      '<div class="ma-trail-found"><b>' + esc(w.w) + '</b><span>' + esc(w.ko || '') + '</span><small>' + esc(w.def || '') + '</small>' + (w.ex ? '<em>“' + esc(w.ex) + '”</em>' : '') + '</div>' +
      '<div class="ma-reward-row"><span>⭐ +' + esc(res.xp) + ' XP</span><span>✨ ' + esc(res.spots.today) + '/' + esc(res.spots.total) + ' parks today</span>' + (res.bonusStep ? '<span>👣 +1 step</span>' : '') + '</div>' +
      '<p class="ma-sparkle-story">' + esc(res.story) + '</p>' +
      '<button type="button" class="ma-btn ma-btn-gold" id="maSparkleOk">Nice!</button></div>');
    $('maSparkleOk').onclick = closeModal;
  }

  // ------------------------------------------------------------ Quests & chests

  function rewardLineHtml(r) {
    if (!r) return '';
    if (r.type === 'xp') return '<div class="ma-drop">🎁 ' + esc(r.label || 'Reward') + ': <b>+' + esc(r.xp) + ' XP</b></div>';
    return '<div class="ma-drop"><img src="' + esc(r.item.imageUrl) + '" alt=""> 🎁 ' + esc(r.label || 'Reward') + ': <b>' + esc(r.item.name) + '</b></div>';
  }

  /** Chest shakes, pops open, then shows what was inside. */
  function openChest(reward, onClose) {
    state.lockModal = true;
    openModal('<h3>' + esc(reward.label || 'Chest') + '</h3>' +
      '<div class="ma-chest" id="maChest"><img class="ma-chest-box" src="/img/magic/chest_treasure.webp" alt=""></div>' +
      '<div class="ma-chest-prize hidden" id="maChestPrize">' +
      (reward.type === 'item'
        ? '<img src="' + esc(reward.item.imageUrl) + '" alt=""><b>' + esc(reward.item.name) + '</b><span class="ma-muted">' +
          ({ FURNITURE: 'Find it in your decorating tray!', WALL: 'Find it in your decorating tray!', FOOD: 'Added to your pet pantry! 🍽️',
            EGG: 'It goes on a nest in your room — study to hatch it! 🥚' }[reward.item.type] || 'Equip it in My Room → My Hero!') + '</span>'
        : '<div class="ma-chest-xp">⭐ +' + esc(reward.xp) + ' XP</div><span class="ma-muted">' +
          (reward.kind ? 'You already have everything in this chest!' : 'Your hero grows stronger!') + '</span>') +
      '</div>' +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn" id="maChestOk" disabled>Yay! 🎉</button></div>',
      function () {
        setTimeout(function () { if ($('maChest')) { $('maChest').classList.add('is-open'); sfx('chest'); } }, 900);
        setTimeout(function () {
          if (!$('maChestPrize')) return;
          $('maChestPrize').classList.remove('hidden');
          $('maChestOk').disabled = false;
        }, 1300);
        $('maChestOk').onclick = function () { state.lockModal = false; closeModal(); if (onClose) onClose(); };
      });
  }

  function setTabBadge(name, n) {
    var tab = document.querySelector('.ma-tab[data-tab="' + name + '"]');
    if (!tab) return;
    var b = tab.querySelector('.ma-tab-badge');
    if (!n) { if (b) b.parentNode.removeChild(b); return; }
    if (!b) { b = document.createElement('span'); b.className = 'ma-tab-badge'; tab.appendChild(b); }
    b.textContent = n;
  }

  var badgeCounts = { quests: 0, season: 0 };

  function paintQuestBadge() {
    var n = badgeCounts.quests + badgeCounts.season;
    setTabBadge('quests', n);
    var tab = document.querySelector('.ma-tab[data-tab="quests"]');
    if (tab) tab.classList.toggle('has-reward', n > 0);
  }

  function setQuestBadge(n) {
    badgeCounts.quests = n || 0;
    paintQuestBadge();
    paintLeagueChip();
  }

  function setSeasonBadge(n) {
    badgeCounts.season = n || 0;
    paintQuestBadge();
  }

  function rerenderRewards() {
    if (state.tab === 'quests') renderQuestsPanel();
    else if (state.tab === 'duel') renderDuelPanel();
  }

  function checkinHtml(ci) {
    var cells = ci.days.map(function (d) {
      var cls = d.day < ci.day || (ci.claimed && d.day === ci.day) ? ' is-done' : (d.day === ci.day ? ' is-today' : '');
      return '<li class="ma-ci-day' + cls + (d.day === 7 ? ' is-big' : '') + '"><span class="ma-ci-n">Day ' + d.day + '</span>' +
        '<span class="ma-ci-icon">' + d.icon + '</span><span class="ma-ci-label">' + esc(d.label) + '</span></li>';
    }).join('');
    var sub = ci.claimed ? 'Come back tomorrow for Day ' + (ci.day % 7 + 1) + '!'
      : (ci.lostStreak ? 'Your ' + ci.lostStreak + '-day streak ended — start a new one today!' : 'Visit every school day — weekends never break your streak.');
    return '<div class="ma-card ma-checkin" id="maCheckin"><div class="ma-ci-head"><h2>📅 Daily Check-in</h2>' +
      '<span class="ma-ci-streak">🔥 ' + esc(ci.streak) + ' day' + (ci.streak === 1 ? '' : 's') + '</span></div>' +
      '<ul class="ma-ci-row">' + cells + '</ul>' +
      '<div class="ma-ci-foot"><span class="ma-li-sub">' + esc(sub) + '</span>' +
      (ci.claimed ? '<span class="ma-q-done">✓</span>' : '<button type="button" class="ma-btn ma-btn-sm ma-btn-gold" data-claim="checkin">Claim Day ' + esc(ci.day) + '</button>') +
      '</div></div>';
  }

  /** First visit of the day: pop the calendar so the reward is one tap away. */
  function offerCheckin() {
    var q = state.quests;
    if (!q || !q.checkin || q.checkin.claimed || MASTER) return;
    if (!state.me || (state.me.tutorialStep || 0) < 4) return;
    openModal(checkinHtml(q.checkin).replace('ma-card ma-checkin', 'ma-checkin ma-checkin-modal') +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" data-close="1">Later</button></div>',
    function (card) {
      var b = card.querySelector('[data-claim="checkin"]');
      if (!b) return;
      b.onclick = function () {
        b.disabled = true;
        closeModal();
        claimReward('/quests/claim', { questId: 'checkin' }, function (res) {
          state.quests = res.quests;
          setQuestBadge(res.quests.claimable);
          rerenderRewards();
        }).catch(function (e) { toast(e.message, true); });
      };
    });
  }

  function renderQuestsPanel() {
    var panel = $('maPanelQuests');
    if (!panel.innerHTML) panel.innerHTML = '<div class="ma-loading">Opening your quest book…</div>';
    return api('/quests').then(function (q) {
      state.quests = q;
      setQuestBadge(q.claimable);
      if (state.tab !== 'quests') return;
      panel.innerHTML = checkinHtml(q.checkin) + leagueHtml(q.league, true) + questsHtml(q);
      bindQuests(panel);
    }).catch(function (e) { panel.innerHTML = '<div class="ma-card"><p class="ma-muted">' + esc(e.message) + '</p></div>'; });
  }

  function refreshQuestBadge() {
    return api('/quests').then(function (q) { state.quests = q; setQuestBadge(q.claimable); return q; }).catch(function () { return null; });
  }

  /** Shared claim flow: XP-only rewards toast, chests (and labelled XP) open the chest modal. */
  function claimReward(path, body, onAfter) {
    return api(path, { method: 'POST', body: body }).then(function (res) {
      if (res.reward.type === 'xp' && !res.reward.label) { toast('+' + res.reward.xp + ' XP! ⭐'); onAfter(res); }
      else openChest(res.reward, function () { onAfter(res); });
      return res;
    });
  }

  // ---------- Today hub: the 3-minute daily loop on the room screen

  function refreshToday() {
    if (MASTER || !$('maTodayBtn')) return Promise.resolve();
    return Promise.all([api('/quests'), api('/pets').catch(function () { return null; })]).then(function (res) {
      state.quests = res[0];
      setQuestBadge(res[0].claimable);
      state.todayPets = res[1];
      paintToday();
    }).catch(function () { /* the pill just stays as it was */ });
  }

  function todayView() {
    var q = state.quests;
    if (!q || !q.daily) return null;
    var d = {};
    q.daily.forEach(function (x) { d[x.id] = x; });
    var pd = state.todayPets;
    var pet = pd && (pd.pets.find(function (p) { return p.hatched && p.id === pd.activeId; }) || pd.pets.find(function (p) { return p.hatched; }));
    var quest = function (x, go) {
      return { id: x.id, icon: x.icon, title: x.title, progress: x.progress, goal: x.goal, done: x.done, claimed: x.claimed, claim: x.done && !x.claimed, go: go, xp: x.xp };
    };
    var steps = [quest(d.study, 'booster')];
    if (pet) steps.push({ id: 'pet', icon: '🐾', title: 'Feed ' + pet.name, progress: Math.min(1, pet.fedToday), goal: 1, done: pet.fedToday > 0, claimed: pet.fedToday > 0, go: 'feed' });
    steps.push(quest(d.duel, 'duel'), quest(d.correct, 'duel'));
    var done = steps.filter(function (x) { return x.done; }).length;
    return { steps: steps, done: done, chest: q.dailyChest, claimable: steps.some(function (x) { return x.claim; }) || (q.dailyChest.ready && !q.dailyChest.claimed) };
  }

  function paintToday() {
    var b = $('maTodayBtn');
    var v = todayView();
    if (!b || !v) return;
    var all = v.chest.claimed;
    b.classList.remove('hidden');
    b.classList.toggle('has-reward', v.claimable);
    b.classList.toggle('is-done', all);
    b.innerHTML = all ? '✅ <b>Today done!</b>' : '📋 <b>Today</b> <span>' + v.done + ' / ' + v.steps.length + '</span>';
    if ($('maTodayList')) $('maTodayList').innerHTML = todayListHtml(v);
    bindTodayList();
  }

  function todayListHtml(v) {
    var goLabel = { booster: '📚 Study', feed: '🍖 Feed', duel: '⚔️ Duel' };
    return v.steps.map(function (x, i) {
      var right = x.claim ? '<button type="button" class="ma-btn ma-btn-sm ma-btn-gold" data-tclaim="' + x.id + '">+' + esc(x.xp) + ' XP</button>'
        : (x.done ? '<span class="ma-q-done">✓</span>' : '<button type="button" class="ma-btn ma-btn-sm" data-tgo="' + x.go + '">' + goLabel[x.go] + '</button>');
      return '<div class="ma-today-row' + (x.done ? ' is-done' : '') + '"><span class="ma-today-num">' + (i + 1) + '</span><span class="ma-today-icon">' + x.icon + '</span>' +
        '<div class="ma-today-txt"><b>' + esc(x.title) + '</b><div class="ma-quest-bar"><span style="width:' + Math.round(x.progress / x.goal * 100) + '%"></span></div></div>' + right + '</div>';
    }).join('') +
      '<div class="ma-today-chest' + (v.chest.ready && !v.chest.claimed ? ' is-ready' : '') + '"><img src="/img/magic/chest_treasure.webp" alt="">' +
      '<div><b>' + esc(v.chest.label) + '</b><small>' + (v.chest.claimed ? 'Opened today — see you tomorrow!' : 'Claim the 3 quest rewards to open it') + '</small></div>' +
      (v.chest.claimed ? '<span class="ma-q-done">✓</span>'
        : '<button type="button" class="ma-btn ma-btn-sm ma-btn-gold" data-tclaim="daily_chest"' + (v.chest.ready ? '' : ' disabled') + '>Open 🎁</button>') + '</div>';
  }

  function bindTodayList() {
    var list = $('maTodayList');
    if (!list) return;
    list.querySelectorAll('[data-tclaim]').forEach(function (b) {
      b.onclick = function () {
        b.disabled = true;
        var id = b.getAttribute('data-tclaim');
        if (id === 'daily_chest') closeModal();
        claimReward('/quests/claim', { questId: id }, function (res) {
          state.quests = res.quests;
          setQuestBadge(res.quests.claimable);
          if (res.reward.type === 'xp') sfx('coin');
          paintToday();
          if (id === 'daily_chest') loadMe().then(refreshViews);
        }).catch(function (e) { b.disabled = false; toast(e.message, true); });
      };
    });
    list.querySelectorAll('[data-tgo]').forEach(function (b) {
      b.onclick = function () {
        var go = b.getAttribute('data-tgo');
        closeModal();
        if (go === 'booster') location.href = '/student#booster';
        else if (go === 'feed') openFeedPicker(state.tab === 'room' ? state.walker : null);
        else switchTab('duel');
      };
    });
  }

  function openToday() {
    var v = todayView();
    if (!v) return refreshToday();
    openModal('<h3>📋 Today\'s Magic Plan</h3><p class="ma-muted" style="margin:0 0 0.6rem">Finish these, then open your Daily Chest!</p>' +
      '<div id="maTodayList">' + todayListHtml(v) + '</div>' + dexTeaserSlot('ma-today-dex') +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" data-close="1">Close</button></div>', bindTodayList);
    loadDexTeaser();
  }

  function questsHtml(q) {
    function row(item, claimId, rewardLabel) {
      var pct = Math.round(item.progress / item.goal * 100);
      var btn = item.claimed ? '<span class="ma-q-done">✓</span>'
        : '<button type="button" class="ma-btn ma-btn-sm' + (item.done ? ' ma-btn-gold' : '') + '" data-claim="' + claimId + '"' + (item.done ? '' : ' disabled') + '>' + rewardLabel + '</button>';
      return '<li class="ma-quest' + (item.claimed ? ' is-claimed' : '') + '"><span class="ma-quest-icon">' + item.icon + '</span>' +
        '<span class="ma-li-main"><b>' + esc(item.title) + '</b><div class="ma-quest-bar"><span style="width:' + pct + '%"></span></div>' +
        '<div class="ma-li-sub">' + esc(item.progress) + ' / ' + esc(item.goal) + '</div></span>' + btn + '</li>';
    }
    var dc = q.dailyChest;
    var chestBtn = dc.claimed ? '<span class="ma-q-done">✓</span>'
      : '<button type="button" class="ma-btn ma-btn-sm' + (dc.ready ? ' ma-btn-gold' : '') + '" data-claim="daily_chest"' + (dc.ready ? '' : ' disabled') + '>Open</button>';
    var lr = q.levelReward;
    var levelRow = lr ? '<div class="ma-quest-head">Level up</div><ul class="ma-list"><li class="ma-quest is-chest' + (lr.pending ? '' : ' is-waiting') + '">' +
      '<img class="ma-quest-chest" src="/img/magic/chest_treasure.webp" alt="">' +
      '<span class="ma-li-main"><b>' + esc(lr.label) + (lr.big ? ' ✨' : '') + '</b><div class="ma-li-sub">' +
      (lr.pending ? (lr.pending > 1 ? lr.pending + ' chests waiting!' : 'Ready to open!') : 'Reach Lv ' + esc(lr.next) + ' to open' +
        (lr.big ? ' · big chest every 5 levels' : '')) + '</div></span>' +
      (lr.pending ? '<button type="button" class="ma-btn ma-btn-sm ma-btn-gold" data-claim="level">Open</button>' : '<span class="ma-li-sub">🔒</span>') +
      '</li></ul>' : '';
    var ev = q.event;
    var eventRows = ev ? '<div class="ma-quest-head ma-quest-event">' + ev.icon + ' ' + esc(ev.name) + ' event · ' + esc(ev.daysLeft) + ' day' + (ev.daysLeft === 1 ? '' : 's') + ' left</div>' +
      '<ul class="ma-list">' + ev.quests.map(function (e) { return row(e, e.id, ev.icon + ' Chest'); }).join('') + '</ul>' +
      '<p class="ma-muted" style="margin:0.2rem 0 0.4rem;font-size:0.78rem">Event chests hold ' + esc(ev.name) + ' items you can only get this month!</p>' : '';
    return '<div class="ma-card" id="maQuests"><h2>📜 Quests</h2>' + eventRows + levelRow +
      '<div class="ma-quest-head">Today</div><ul class="ma-list">' +
      q.daily.map(function (d) { return row(d, d.id, '+' + d.xp + ' XP'); }).join('') +
      '<li class="ma-quest is-chest' + (dc.claimed ? ' is-claimed' : '') + '"><img class="ma-quest-chest" src="/img/magic/chest_treasure.webp" alt="">' +
      '<span class="ma-li-main"><b>' + esc(dc.label) + '</b><div class="ma-li-sub">Claim all 3 quests to open</div></span>' + chestBtn + '</li></ul>' +
      '<div class="ma-quest-head">This week</div><ul class="ma-list">' + row(q.weekly, 'wins', 'Open chest') + '</ul>' +
      '<p class="ma-muted" style="margin:0.4rem 0 0">Chests have furniture, hats, wings and more — never dollars.</p></div>';
  }

  function bindQuests(container) {
    container.querySelectorAll('[data-claim]').forEach(function (b) {
      b.onclick = function () {
        b.disabled = true;
        claimReward('/quests/claim', { questId: b.getAttribute('data-claim') }, function (res) {
          state.quests = res.quests;
          setQuestBadge(res.quests.claimable);
          rerenderRewards();
        }).catch(function (e) { toast(e.message, true); b.disabled = false; });
      };
    });
  }

  // ------------------------------------------------------------ Weekly League (shared with English Booster)

  function leagueHtml(lg, full) {
    if (!lg) return '';
    var xp = Math.round(lg.myXp);
    var next = lg.steps.find(function (s) { return xp < s.goal; });
    var prevGoal = 0;
    lg.steps.forEach(function (s) { if (xp >= s.goal) prevGoal = s.goal; });
    var pct = next ? Math.round((xp - prevGoal) / (next.goal - prevGoal) * 100) : 100;
    var road = lg.steps.map(function (s) {
      var btn = s.claimed ? '<span class="ma-q-done">✓</span>'
        : (s.done ? '<button type="button" class="ma-btn ma-btn-sm ma-btn-gold" data-claim="' + esc(s.id) + '">Open</button>'
          : '<img class="ma-league-chest" src="/img/magic/chest_treasure.webp" alt="">');
      return '<li class="ma-league-step' + (s.done ? ' is-reached' : '') + (next && next.id === s.id ? ' is-current' : '') + '">' +
        '<b>' + esc(s.goal) + ' XP</b><span class="ma-li-sub">' + esc(s.label) + '</span>' + btn + '</li>';
    }).join('');
    var medals = ['🥇', '🥈', '🥉'];
    var top = lg.top.slice(0, full ? 10 : 5).map(function (r) {
      return '<li class="ma-lg-row' + (r.isMe ? ' is-me' : '') + '"><span class="ma-lg-rank">' + (medals[r.rank - 1] || r.rank) + '</span>' +
        '<span class="ma-lg-name">' + esc(r.name) + '</span><b>' + esc(Math.round(r.weeklyXp)) + ' XP</b></li>';
    }).join('');
    return '<div class="ma-card" id="maLeague"><div class="ma-season-head"><h2>🏆 This Week\'s League</h2>' +
      '<span class="ma-season-days">' + esc(lg.daysLeft) + ' day' + (lg.daysLeft === 1 ? '' : 's') + ' left</span></div>' +
      '<div class="ma-lg-me">' + (lg.myRank ? 'You\'re <b>#' + esc(lg.myRank) + '</b> with <b>' + esc(xp) + ' XP</b>' : 'Earn XP this week to join the League!') + '</div>' +
      '<div class="ma-season-bar"><span style="width:' + pct + '%"></span></div>' +
      '<div class="ma-li-sub">' + (next ? '<b>' + esc(next.goal - xp) + ' XP</b> more to the ' + esc(next.goal) + ' XP chest' : 'All league chests reached this week! 👑') + '</div>' +
      '<ul class="ma-league-road">' + road + '</ul>' +
      (top ? '<ul class="ma-lg-list">' + top + '</ul>' : '') +
      '<p class="ma-muted" style="margin:0.4rem 0 0">League XP = English Booster XP + duels (win +3, loss +1, up to 10 a day). ' +
      'Top 3 on Monday win Lucky Draw tickets. Everyone starts at 0 every Monday.</p></div>';
  }

  function dexTeaserSlot(extraClass) {
    return '<div class="ma-card ma-dex-teaser' + (extraClass ? ' ' + extraClass : '') + '"><h2>🔤 Word Collection</h2><div class="ma-loading">Counting your words…</div></div>';
  }

  function loadDexTeaser() {
    if (MASTER) return;
    api('/words').then(paintDexTeaser).catch(function () {
      document.querySelectorAll('.ma-dex-teaser').forEach(function (el) { el.classList.add('hidden'); });
    });
  }

  // ---------- Word collection: every word met in duels / Booster is a card, 5 right answers = gold

  function dexClaimable(c) {
    return c.milestones.filter(function (m) { return m.done && !m.claimed; }).length;
  }

  function paintDexTeaser(c) {
    state.dex = c;
    var n = dexClaimable(c);
    document.querySelectorAll('.ma-dex-teaser').forEach(function (el) {
      el.innerHTML = '<h2>🔤 Word Collection</h2>' +
        '<div class="ma-dex-sum"><span><b>' + esc(c.total) + '</b> cards</span><span>⭐ <b>' + esc(c.gold) + '</b> gold</span>' +
        '<button type="button" class="ma-btn ma-btn-sm' + (n ? ' ma-btn-gold' : '') + '" data-dex-open="1">' + (n ? '🎁 ' + n + ' reward' + (n > 1 ? 's' : '') : 'Open') + '</button></div>' +
        '<p class="ma-muted" style="margin:0.4rem 0 0">Words from duels and English Booster become cards. Get one right ' + esc(c.goldAt) + ' times to make it gold!</p>';
      el.querySelector('[data-dex-open]').onclick = function () { openWordDex(); };
    });
  }

  function openWordDex() {
    if (MASTER) return;
    openModal('<h3>🔤 Word Collection</h3><div class="ma-loading">Opening your word book…</div>');
    Promise.all([
      api('/words'),
      api('/crossword').catch(function () { return null; })
    ]).then(function (pair) {
      state.dex = pair[0];
      state.crossword = pair[1];
      state.dexFilter = state.dexFilter || 'all';
      paintWordDex();
    }).catch(function (e) { toast(e.message, true); closeModal(); });
  }

  function dexCardHtml(w, goldAt) {
    var dots = '';
    for (var i = 0; i < goldAt; i++) dots += '<i' + (i < w.correct ? ' class="on"' : '') + '></i>';
    return '<button type="button" class="ma-dex-card' + (w.gold ? ' is-gold' : '') + (w.isNew ? ' is-new' : '') + '" data-dex="' + esc(w.id) + '">' +
      '<span class="ma-dex-front"><b>' + esc(w.w) + '</b><small>' + esc(w.ko || w.pos) + '</small><span class="ma-dex-dots">' + dots + '</span></span>' +
      '<span class="ma-dex-back">' + esc(w.def || w.ko) + '</span></button>';
  }

  function dexList(c) {
    var f = state.dexFilter;
    var q = (state.dexQuery || '').trim().toLowerCase();
    return c.cards.filter(function (w) {
      if (f === 'gold' && !w.gold) return false;
      if (f === 'new' && !w.isNew) return false;
      if (f === 'practice' && w.gold) return false;
      return !q || w.w.toLowerCase().indexOf(q) >= 0 || (w.ko || '').indexOf(q) >= 0;
    });
  }

  function paintWordDex() {
    var c = state.dex;
    var card = $('maModalCard');
    if (!c || !card || $('maModal').classList.contains('hidden')) return;
    var miles = c.milestones.filter(function (m) { return !m.claimed; }).slice(0, 3).map(function (m) {
      var rw = m.reward.type === 'xp' ? '+' + m.reward.xp + ' XP' : '🎁 Chest';
      return '<li class="ma-dex-mile' + (m.done ? ' is-done' : '') + '"><span>' + (m.kind === 'gold' ? '⭐' : '🃏') + ' ' + esc(m.label) + '</span>' +
        (m.done ? '<button type="button" class="ma-btn ma-btn-sm ma-btn-gold" data-dexclaim="' + esc(m.id) + '">' + rw + '</button>'
          : '<small>' + esc(m.have) + ' / ' + esc(m.need) + ' · ' + rw + '</small>') + '</li>';
    }).join('');
    var tabs = [['all', 'All'], ['gold', '⭐ Gold'], ['practice', '📖 Practice'], ['new', '🆕 New']].map(function (t) {
      return '<button type="button" class="ma-dex-tab' + (state.dexFilter === t[0] ? ' is-on' : '') + '" data-dexf="' + t[0] + '">' + t[1] + '</button>';
    }).join('');
    var list = dexList(c);
    var cxLeft = state.crossword && state.crossword.dollarLeft != null ? state.crossword.dollarLeft : null;
    var cxLabel = cxLeft == null ? 'Crossword' : ('Crossword · $ · ' + cxLeft + ' left');
    card.innerHTML = '<h3>🔤 Word Collection</h3>' +
      '<div class="ma-dex-sum"><span><b>' + esc(c.total) + '</b> cards</span><span>⭐ <b>' + esc(c.gold) + '</b> gold</span>' +
      '<button type="button" class="ma-btn ma-btn-sm ma-btn-gold" data-crossword="1">' + esc(cxLabel) + '</button></div>' +
      (miles ? '<ul class="ma-dex-miles">' + miles + '</ul>' : '<p class="ma-muted">All collection rewards claimed! 🏆</p>') +
      '<div class="ma-dex-tools"><div class="ma-dex-tabs">' + tabs + '</div>' +
      '<input type="search" class="ma-dex-search" id="maDexSearch" placeholder="Find a word…" value="' + esc(state.dexQuery || '') + '"></div>' +
      '<div class="ma-dex-grid" id="maDexGrid">' + (list.length ? list.map(function (w) { return dexCardHtml(w, c.goldAt); }).join('')
        : '<p class="ma-muted">' + (c.total ? 'No cards here yet.' : 'Win a duel or study in English Booster to get your first cards!') + '</p>') + '</div>' +
      '<p class="ma-muted ma-dex-tip">Tap a card to see its meaning.</p>' +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" data-close="1">Close</button></div>';
    card.querySelectorAll('[data-dexf]').forEach(function (b) {
      b.onclick = function () { state.dexFilter = b.getAttribute('data-dexf'); paintWordDex(); };
    });
    var search = $('maDexSearch');
    search.oninput = function () {
      state.dexQuery = search.value;
      var l = dexList(c);
      $('maDexGrid').innerHTML = l.map(function (w) { return dexCardHtml(w, c.goldAt); }).join('') || '<p class="ma-muted">No cards here yet.</p>';
    };
    $('maDexGrid').onclick = function (e) {
      var b = e.target.closest('[data-dex]');
      if (b) b.classList.toggle('is-flipped');
    };
    card.querySelectorAll('[data-dexclaim]').forEach(function (b) {
      b.onclick = function () {
        b.disabled = true;
        claimReward('/words/claim', { milestoneId: b.getAttribute('data-dexclaim') }, function (res) {
          state.dex = res.collection;
          paintDexTeaser(res.collection);
          if (!$('maModal').classList.contains('hidden') && $('maDexGrid')) paintWordDex();
        }).catch(function (e) { toast(e.message, true); b.disabled = false; });
      };
    });
    var cxBtn = card.querySelector('[data-crossword]');
    if (cxBtn) cxBtn.onclick = function () { openCrosswordPractice(); };
  }

  function openCrosswordPractice() {
    if (MASTER) return;
    if (!window.MagicTrail) return toast('Crossword is loading… try again in a moment.', true);
    ensureTrailDeps();
    closeModal();
    MagicTrail.openPractice();
  }

  // ------------------------------------------------------------ Tutorial

  function coach(html, buttons, img) {
    state.lockModal = true;
    openModal('<div class="ma-coach"><img src="/img/' + (img || 'livi-happy') + '.png" alt=""><div class="ma-coach-bubble">' + html + '</div></div>' +
      '<div class="ma-modal-actions">' + buttons.map(function (b, i) {
        return '<button type="button" class="ma-btn' + (b.ghost ? ' ma-btn-ghost' : '') + '" data-coach="' + i + '">' + b.label + '</button>';
      }).join('') + '</div>', function (card) {
      card.querySelectorAll('[data-coach]').forEach(function (el) {
        el.onclick = function () {
          state.lockModal = false;
          closeModal();
          buttons[Number(el.getAttribute('data-coach'))].fn();
        };
      });
    });
  }

  // ---------- What's New: a short notice that pops up on every visit until `until` (Seoul date),
  // with a "don't show again today" switch. Add a new entry (new id) for the next announcement.
  var NEWS = [{
    id: 'trail-launch-1027',
    until: '2026-10-31',
    html:
      '<div class="ma-news-hero"><img src="/img/magic/explore/villain_inkblot.webp?v=20261027q" alt=""><div><small>New adventure</small><b>🗺️ Word Trail: The Lost Lexicon</b></div></div>' +
      '<p class="ma-news-story"><b>Ink Blot</b> tore the pages out of the magic Lexicon and scattered them across the land. Walk the trail, win word challenges, and bring the pages home!</p>' +
      '<ul class="ma-news-list">' +
      '<li><i>🌅</i><div><b>Haedoji Park</b> → Chapter 1 · Sunrise<br><small>Whispering Meadow · Crystal Caves · Sunken Library</small></div></li>' +
      '<li><i>🌊</i><div><b>Central Park</b> → Chapter 2 · Lake<br><small>Workshop · Thunder Peaks · Shadow Marsh</small></div></li>' +
      '<li><i>🍎</i><div><b>Mr. Park\'s Class</b> → Chapter 3 · Tower<br><small>Starfall Observatory · the Lexicon Tower</small></div></li>' +
      '</ul>' +
      '<div class="ma-news-grid">' +
      '<span>📍 <b>8 regions · 120 stops</b> · 18 kinds of word games</span>' +
      '<span>👑 <b>Bosses</b> · 🍃 hidden paths · 🥚 secret eggs</span>' +
      '<span>👣 <b>6 steps a day</b> · pass a Vocab test for <b>+2</b></span>' +
      '<span>🎪 <b>Weekend Festival</b> in Central Park every Sat &amp; Sun · free steps · ×2 XP</span>' +
      '</div>' +
      '<div class="ma-news-tip">Go to a park and tap a <b>region pin</b> on the ground, or the <b>🗺️ Trail</b> button on the left.</div>' +
      '<div class="ma-news-tip is-gold">✦ <b>Daily sparkle!</b> One hides in each park every day — tap it for a free word (+3 XP). Find all <b>three</b> in one day → <b>+1 step</b>!</div>'
  }];

  function seoulYmd() {
    var d = new Date(Date.now() + 9 * 3600 * 1000);
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
  }

  /** Show the newest active notice; returns true when a popup was opened. */
  function showNews(onDone) {
    var preview = location.hash === '#news'; // teacher preview: MagicAcademy.html#news always shows the latest notice
    if (!preview && (MASTER || !state.me || !state.me.characterId || (state.me.tutorialStep || 0) < 4)) return false;
    var today = seoulYmd();
    var item = NEWS.filter(function (n) {
      if (preview) return true;
      if (today > n.until) return false;
      try { return localStorage.getItem('ma_news_' + n.id) !== today; } catch (e) { return true; }
    })[0];
    if (!item) return false;
    var hideToday = function () { try { localStorage.setItem('ma_news_' + item.id, today); } catch (e) { /* ignore */ } };
    openModal('<div class="ma-news">' + item.html +
      '<div class="ma-modal-actions ma-news-actions">' +
      '<button type="button" class="ma-btn ma-btn-gold" id="maNewsGo">Take me to Haedoji Park 🌅</button>' +
      '<button type="button" class="ma-btn ma-btn-ghost" id="maNewsHide">Don\'t show again today</button>' +
      '<button type="button" class="ma-news-close" id="maNewsClose">Close</button>' +
      '</div></div>', function (card) {
      var finish = function () { closeModal(); if (onDone) onDone(); };
      card.querySelector('#maNewsGo').onclick = function () { hideToday(); finish(); visitRoom('hadoji'); };
      card.querySelector('#maNewsHide').onclick = function () { hideToday(); finish(); };
      card.querySelector('#maNewsClose').onclick = finish;
    });
    return true;
  }

  function tutorialStep(step) {
    state.me.tutorialStep = Math.max(state.me.tutorialStep || 0, step);
    return api('/tutorial/step', { method: 'POST', body: { step: step } }).catch(function () { /* ignore */ });
  }

  function skipTutorial() {
    tutorialStep(4);
    toast('Tutorial skipped. Have fun! ✨');
    offerCheckin();
  }

  function runTutorial() {
    var step = state.me.tutorialStep || 0;
    if (step >= 4 || !state.me.characterId) return;
    var name = MH.heroInfo(state.me.characterId).name;
    if (step <= 1) {
      coach('<b>Hi! I\'m Livi!</b> Let\'s try a <b>practice duel</b> with ' + esc(name) + '.<br>A right answer charges <b>⚡ energy</b>. Easy words give 1, hard words give 3. At <b>3</b> you can cast a power spell, and at <b>6</b> your ultimate! 🪄',
        [{ label: 'Skip', ghost: true, fn: skipTutorial }, { label: 'Start practice ⚔️', fn: function () {
          startPractice(function () { tutorialStep(2).then(runTutorial); }, { tutorial: true });
        } }]);
      return;
    }
    if (step === 2) {
      coach('<b>Amazing!</b> 🎉 Here\'s a <b>Welcome Chest</b> for you. Every day you can earn more chests from <b>Quests</b>!',
        [{ label: 'Open chest 🎁', fn: function () {
          api('/quests/claim', { method: 'POST', body: { questId: 'tutorial' } }).then(function (res) {
            state.me.tutorialStep = 3;
            openChest(res.reward, runTutorial);
          }).catch(function (e) {
            toast(e.message, true);
            if (e.code === 'ALREADY_CLAIMED') tutorialStep(3).then(runTutorial);
          });
        } }], 'livi-cheer');
      return;
    }
    coach('Last thing! Go to <b>My Room</b> → <b>Decorate</b>, place your new things and tap <b>Save</b>. 🏠<br>' +
      'Study English Booster and win duels to climb this week\'s League. Good luck!',
      [{ label: 'Got it! ✨', fn: function () { tutorialStep(4); switchTab('room'); offerCheckin(); } }], 'livi-cheer');
  }

  // ------------------------------------------------------------ App

  var state = {
    me: null,
    shop: null,
    filter: 'LIMITED',
    lockModal: false,
    room: null,
    editPieces: null,
    trayQ: '',
    trayKind: 'ALL',
    dirty: false,
    arena: null,
    visit: null,
    tab: 'room',
    petsFocusId: null
  };

  function placeable(inv) {
    return inv.item && (inv.item.type === 'FURNITURE' || inv.item.type === 'WALL' || inv.item.type === 'NEST');
  }

  function setChips() {
    if (!state.me) return;
    $('maDollars').textContent = Math.round(Number(state.me.dollars) * 10) / 10;
    paintLeagueChip();
  }

  function paintLeagueChip() {
    var lg = state.quests && state.quests.league;
    if (!$('maTrophies')) return;
    $('maTrophies').textContent = lg ? (lg.myRank ? '#' + lg.myRank + ' · ' : '') + Math.round(lg.myXp) : '—';
  }

  function loadMe() {
    return api('/me').then(function (me) {
      state.me = me;
      setChips();
      return me;
    });
  }

  var SHEET_TITLES = { hero: '🧙 My Hero', pets: '🐾 Pets', shop: '🛍️ Shop', duel: '🪄 Magic Duel', quests: '📜 Quests',
    friends: MASTER ? '🏫 All Classes' : '👥 Friends', logs: '📋 Game Logs' };

  /** 'room' shows the full-screen room scene; every other menu opens as a sheet over it. */
  function switchTab(tab) {
    if (state.dirty && tab !== 'room') {
      askConfirm('You have unsaved room changes. Leave without saving?', 'Leave', function () {
        state.dirty = false;
        switchTab(tab);
      }, 'Keep decorating');
      return;
    }
    var wasEditing = !!state.editPieces;
    if (tab !== 'room') { state.dirty = false; state.editPieces = null; }
    if (state.arena) { state.arena.stop(); state.arena = null; battleShellClose(); }
    state.tab = tab;
    document.querySelectorAll('.ma-tab').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-tab') === tab);
    });
    document.querySelectorAll('.ma-sheet .ma-panel').forEach(function (p) { p.classList.remove('is-active'); });
    if (tab === 'room') {
      $('maSheet').classList.add('hidden');
      renderRoomPanel();
      refreshToday();
      return;
    }
    if (wasEditing) renderRoomPanel();
    $('maSheetTitle').textContent = SHEET_TITLES[tab] || '';
    $('maSheet').classList.remove('hidden');
    $('maSheetBody').scrollTop = 0;
    $('maPanel' + tab.charAt(0).toUpperCase() + tab.slice(1)).classList.add('is-active');
    if (tab === 'hero') renderHeroPanel();
    if (tab === 'shop') renderShopPanel();
    if (tab === 'pets') reloadPets();
    if (tab === 'duel') renderDuelPanel();
    if (tab === 'quests') renderQuestsPanel();
    if (tab === 'friends') renderFriendsPanel();
    if (tab === 'logs') renderLogsPanel();
  }

  /** Re-render the room behind any open sheet, plus the hero sheet if it is showing. */
  function refreshViews() {
    renderRoomPanel();
    if (state.tab === 'hero') renderHeroPanel();
  }

  function setBanner(html) {
    $('maRoomBanner').innerHTML = html;
  }

  function setSceneBg(url) {
    $('maSceneBg').style.backgroundImage = url ? 'url("' + url + '")' : '';
  }

  // ---------- My Room

  /** ⭐ room score from placed items + ❤️ likes from classmates. */
  function roomStatsHtml(score, likes, likeBtn) {
    if (!score) return '';
    var stars = '';
    for (var i = 0; i < 5; i++) stars += i < score.stars ? '★' : '☆';
    return '<div class="ma-room-stats"><span class="ma-room-score" title="Different items and rarer items score more">' +
      '<span class="ma-stars">' + stars + '</span> <b>' + esc(score.score) + '</b> pts' +
      (score.next ? ' <small>(' + esc(score.next - score.score) + ' to next ★)</small>' : '') + '</span>' +
      '<span class="ma-room-likes">❤️ <b id="maLikeCount">' + esc(likes ? likes.total : 0) + '</b>' +
      (likes && likes.week ? ' <small>(+' + esc(likes.week) + ' this week)</small>' : '') + '</span>' + (likeBtn || '') + '</div>';
  }

  function setEditing(on) {
    $('maApp').classList.toggle('is-editing', on);
    $('maEditDock').classList.toggle('hidden', !on);
    if (!on) $('maEditDock').innerHTML = '';
  }

  function startDecorate() {
    if (!state.me) return;
    state.visit = null;
    state.editPieces = state.me.inventory.filter(placeable).map(clonePiece);
    state.trayQ = '';
    state.trayKind = 'ALL';
    state.editHistory = [];
    pushEditHistory();
    state.dirty = false;
    renderRoomPanel();
  }

  function editSnapshot() {
    return JSON.stringify(state.editPieces.map(function (p) { return [p.id, p.isPlaced, p.x, p.y, p.flipped]; }));
  }

  function pushEditHistory() {
    var h = state.editHistory;
    var s = editSnapshot();
    if (h[h.length - 1] !== s) h.push(s);
    if (h.length > 50) h.shift();
  }

  function undoEdit() {
    var h = state.editHistory;
    var room = state.room;
    if (!room || h.length < 2) return;
    h.pop();
    var byId = {};
    JSON.parse(h[h.length - 1]).forEach(function (r) { byId[r[0]] = r; });
    state.editPieces.forEach(function (p) {
      var r = byId[p.id];
      if (!r) return;
      p.isPlaced = r[1]; p.x = r[2]; p.y = r[3]; p.flipped = r[4];
    });
    room.selectedId = null;
    room.trayPick = null;
    state.dirty = h.length > 1;
    room.rerender();
  }

  function renderRoomPanel() {
    if (state.visit) return renderVisit(state.visit);
    var me = state.me;
    var panel = $('maPanelRoom');
    var editing = !!state.editPieces;
    $('maApp').classList.remove('is-visiting');
    panel.innerHTML = '<div class="ma-room-stage" id="maStage"></div>';
    setBanner(editing
      ? '<div class="ma-banner-title">🛋️ Decorating</div>'
      : '<div class="ma-banner-title">' + esc(me.name) + '\'s Room</div>' + roomStatsHtml(me.roomScore, me.roomLikes, guestbookBtnHtml()));
    if (!editing) bindGuestbookBtn(me.studentId, me.name, true);
    setEditing(editing);
    if (editing) $('maEditDock').innerHTML = editBarHtml();
    setSceneBg(me.equipped.room && me.equipped.room.imageUrl);

    var pieces = editing ? state.editPieces : me.inventory.filter(placeable).map(clonePiece);
    $('maApp').classList.remove('is-plaza', 'is-park');
    var room = new RoomRenderer($('maStage'), me.grid);
    room.editing = editing;
    state.room = room;
    room.onChange = function () { state.dirty = true; pushEditHistory(); refreshEditBar(); sfx('place'); };
    room.onSelect = function () { refreshEditBar(); };
    if (editing) liveDetach();
    else {
      var walker = myWalker($('maStage'), me.grid, me.studentId);
      walker.setPieces(pieces);
      room.onRendered = function () {
        walker.attach();
        if (live.me !== walker) liveJoin(me.studentId, $('maStage'), me.grid, pieces, walker);
      };
      room.onTap = function (e, cell) { roomTap(e, cell, walker, room, null); };
    }
    room.show(me.equipped.room && me.equipped.room.imageUrl, pieces, null);
    if (editing) refreshEditBar();
  }

  /** Taps in a room: my pet → feed menu, an egg on a nest → egg card, my hero → emote, anywhere else → walk there. */
  function roomTap(e, cell, walker, room, visit) {
    if (e.target.closest('.ma-walker-pet.is-mine')) {
      var petEl = e.target.closest('.ma-walker-pet');
      return openFeedPicker(walker, petEl && petEl.getAttribute('data-pet'));
    }
    var nestEl = e.target.closest('.ma-piece.has-egg');
    var nest = nestEl && room.find(nestEl.getAttribute('data-id'));
    if (nest && nest.egg) {
      if (visit) toast(nest.egg.icon + ' ' + visit.name + '\'s egg is ' + Math.round(nest.egg.pct * 100) + '% warm' + (nest.egg.ready ? ' — ready to hatch!' : '.'));
      else openEggModal(nest);
      return;
    }
    if (e.target.closest('.ma-portal') || e.target.closest('.ma-explore-spot') || e.target.closest('.ma-trail-pin-world') || e.target.closest('.ma-trail-spark')) return;
    var other = e.target.closest('.ma-walker[data-sid]');
    if (other) return openPlayerCard(other.getAttribute('data-sid'));
    if (walker.isHeroTarget(e.target)) return walker.emote();
    var lightEl = e.target.closest('.ma-piece.is-light');
    if (lightEl) return toggleLight(lightEl, room, visit);
    var fxEl = e.target.closest('.ma-piece.is-fx');
    if (fxEl) pieceTap(fxEl, room, visit);
    walker.walkTo(cell.cx, cell.cy, true);
  }

  /** Premium / limited furniture: tap → its own sound, motion and particles. A few pieces also open a feature.
   *  Theme = [sound file f_<id>, particles, motion class fx-<name>, particle path rise|fall|spray|orbit|drift]. */
  var FX_THEMES = {
    throne: ['throne', ['👑', '✨', '⭐'], 'royal'],
    unicorn: ['unicorn', ['🌈', '✨', '💖'], 'rainbow', 'drift'],
    dragonEgg: ['dragon_egg', ['🔥', '✨', '🐉'], 'wobble'],
    xmasTree: ['xmas_tree', ['❄️', '✨', '⭐'], 'twinkle', 'fall'],
    portal: ['portal', ['🌀', '💫', '✨'], 'vortex', 'orbit'],
    haunted: ['haunted', ['👻', '🦇', '💀'], 'haunt', 'drift'],
    bed: ['bed', ['💤', '☁️', '⭐'], 'float', 'drift'],
    cart: ['cart', ['🍎', '🌽', '🍂'], 'roll', 'spray'],
    sleigh: ['sleigh', ['🔔', '❄️', '🎁'], 'roll', 'fall'],
    arcade: ['arcade', ['🎮', '⭐', '💥'], 'rumble'],
    fountain: ['fountain', ['💧', '💦', '🪙'], 'splash', 'spray'],
    telescope: ['telescope', ['⭐', '🌟', '💫'], 'tilt'],
    crystal: ['crystal', ['💎', '✨'], 'glow', 'orbit'],
    mirror: ['mirror', ['✨', '💫'], 'shimmer'],
    orb: ['orb', ['🔮', '✨', '💫'], 'glow', 'orbit'],
    fireplace: ['fireplace', ['🔥', '✨'], 'flicker'],
    bath: ['bath', ['🫧', '🦆', '💧'], 'bubble', 'drift'],
    stained: ['stained', ['✨', '🌟'], 'glow'],
    treasure: ['treasure', ['🪙', '💰', '💎'], 'hop', 'spray'],
    piano: ['piano', ['🎵', '🎶', '🎹'], 'groove', 'drift'],
    snowglobe: ['snowglobe', ['❄️', '✨'], 'shakeup', 'fall'],
    globe: ['globe', ['⭐', '🌍', '💫'], 'spin', 'orbit'],
    shield: ['shield', ['✨', '⚔️'], 'clang'],
    tree: ['tree', ['🍁', '🍂'], 'sway', 'fall'],
    jelly: ['jelly', ['🫧', '🐠'], 'bubble', 'drift'],
    scarecrow: ['scarecrow', ['🐦', '🌾'], 'sway', 'spray'],
    clock: ['clock', ['🔔', '⏰'], 'ding'],
    gramophone: ['gramophone', ['🎵', '🎷', '🎶'], 'groove', 'drift'],
    cauldron: ['cauldron', ['🫧', '🧪', '✨'], 'bubble', 'drift'],
    candy: ['candy', ['🍬', '🍭', '🍫'], 'hop', 'spray'],
    book: ['book', ['📖', '🔤', '✨'], 'flip'],
    plush: ['plush', ['💖', '💕'], 'squish'],
    wardrobe: ['wardrobe', ['👗', '🎩', '✨'], 'creak'],
    halloween: ['halloween', ['🎃', '🦇', '🍬'], 'haunt', 'drift'],
    leaves: ['leaves', ['🍁', '🍂'], 'sway', 'fall'],
    jingle: ['jingle', ['🔔', '❄️', '✨'], 'twinkle', 'fall'],
    sparkle: ['sparkle', ['✨', '🌟'], 'pop']
  };
  var PIECE_FX = {
    throne_wizard: 'throne', statue_unicorn: 'unicorn', egg_dragon_nest: 'dragonEgg', xmas_tree_grand: 'xmasTree', xmas_tree: 'xmasTree',
    wall_portal: 'portal', hw_haunted_house: 'haunted', bed_cloud: 'bed', bed_canopy: 'bed', beanbag_cloud: 'bed',
    fall_harvest_cart: 'cart', fall_cornucopia: 'cart', xmas_sleigh: 'sleigh', arcade_spell: 'arcade', fountain_wish: 'fountain',
    telescope_brass: 'telescope', tree_crystal: 'crystal', wall_magic_mirror: 'mirror', table_crystal_ball: 'orb',
    xmas_fireplace: 'fireplace', bath_bubble: 'bath', wall_stained_glass: 'stained', chest_treasure: 'treasure', piano_magic: 'piano',
    xmas_snowglobe: 'snowglobe', globe_stars: 'globe', wall_gold_shield: 'shield', fall_maple_tree: 'tree', aquarium_jelly: 'jelly',
    hw_scarecrow: 'scarecrow', clock_grandfather: 'clock', wall_kitty_clock: 'clock', wall_moon_clock: 'clock',
    gramophone_magic: 'gramophone', cauldron_bubble: 'cauldron', hw_cauldron: 'cauldron', hw_candy_bucket: 'candy',
    bookshelf_tall: 'book', desk_spellbook: 'book', books_tower: 'book', plush_dragon: 'plush', teddy_wizard: 'plush',
    xmas_reindeer: 'plush', fall_squirrel_plush: 'plush', hw_ghost_plush: 'haunted', wardrobe_star: 'wardrobe', fall_leaf_pile: 'leaves',
    pouf_strawberry: 'plush', basket_yarn: 'plush', cat_tower: 'plush', house_hamster: 'plush', wall_shelf_plush: 'plush',
    rug_cat: 'plush', radio_retro: 'gramophone', drum_set: 'piano', wall_ukulele: 'piano', tv_retro: 'arcade', robot_helper: 'arcade',
    vending_potion: 'treasure', fridge_snack: 'candy', sofa_macaron: 'candy', desk_study: 'book', wall_poster_abc: 'book',
    bed_bunk: 'bed', bed_melon_turtle: 'bed', tent_star: 'bed', balloon_air: 'bed', swing_flower: 'tree', plant_cactus: 'tree', rocket_star: 'portal',
    wall_aquarium: 'jelly', wall_clock_sun: 'clock', wall_chandelier: 'crystal', wall_aurora_window: 'stained',
    wall_window_sakura: 'stained', lamp_lava: 'orb', lamp_mushroom: 'sparkle', wall_neon_moon: 'sparkle', wall_star_sticker: 'sparkle',
    pet_bowl_set: 'plush', pet_bed_cloud: 'bed', pet_scratch_post: 'plush', pet_aquarium_stand: 'jelly', wall_pet_photos: 'plush',
    fountain_candy: 'candy', jukebox_star: 'gramophone', wall_portal_gold: 'portal'
  };
  var PIECE_USE = {
    table_crystal_ball: { hint: '🔮 The crystal ball shows your plan for today…', go: function () { openToday(); } },
    wall_magic_mirror: { hint: '🪞 Mirror, mirror… let\'s change your look!', go: function () { switchTab('hero'); } },
    bookshelf_tall: { hint: '📚 Your word collection!', go: function () { openWordDex(); } },
    desk_spellbook: { hint: '📖 Your word collection!', go: function () { openWordDex(); } },
    books_tower: { hint: '📚 Your word collection!', go: function () { openWordDex(); } },
    wall_poster_abc: { hint: '🔤 Your word collection!', go: function () { openWordDex(); } },
    desk_study: { hint: '📝 Study time! Here\'s your plan for today…', go: function () { openToday(); } }
  };

  /** Lights switch on/off with a tap. x/y = bulb spot in the art, r = glow radius (share of room width), c = light rgb,
   *  beam = light falling to the floor ('floor' = down to the lamp's foot, 'ceil' = from the ceiling), bw = beam width at the bulb. */
  var WARM = '255,214,140', SOFT = '255,236,190';
  var LIGHTS = {
    ceil_bell: { x: 0.5, y: 0.9, r: 0.2, c: WARM, beam: 'ceil', bw: 0.75 },
    ceil_lantern: { x: 0.5, y: 0.58, r: 0.24, c: '255,170,120', beam: 'ceil', bw: 0.6 },
    ceil_cloud: { x: 0.5, y: 0.62, r: 0.24, c: SOFT, beam: 'ceil', bw: 0.7 },
    ceil_star: { x: 0.5, y: 0.75, r: 0.24, c: '255,214,100', beam: 'ceil', bw: 0.6 },
    ceil_moon: { x: 0.42, y: 0.68, r: 0.22, c: '255,240,170', beam: 'ceil', bw: 0.6 },
    ceil_jelly: { x: 0.5, y: 0.42, r: 0.24, c: '240,170,255', beam: 'ceil', bw: 0.7 },
    ceil_flower: { x: 0.5, y: 0.78, r: 0.3, c: '255,190,200', beam: 'ceil', bw: 0.8 },
    lamp_classic: { x: 0.5, y: 0.17, r: 0.18, c: WARM, beam: 'floor', bw: 0.9 },
    lamp_tulip: { x: 0.5, y: 0.17, r: 0.18, c: '255,180,200', beam: 'floor', bw: 0.8 },
    lamp_street: { x: 0.2, y: 0.32, r: 0.2, c: WARM, beam: 'floor', bw: 0.35 },
    lamp_crystal: { x: 0.5, y: 0.2, r: 0.2, c: '160,200,255' },
    lamp_bunny: { x: 0.5, y: 0.5, r: 0.15, c: SOFT },
    lamp_moon: { x: 0.5, y: 0.42, r: 0.16, c: '255,240,190' },
    pot_glowflower: { x: 0.55, y: 0.42, r: 0.14, c: '190,170,255' },
    lamp_candle: { x: 0.5, y: 0.17, r: 0.13, c: '255,190,110' },
    lamp_lava: { x: 0.5, y: 0.45, r: 0.14, c: '220,140,255' },
    lamp_mushroom: { x: 0.5, y: 0.36, r: 0.15, c: WARM, beam: 'floor', bw: 0.6 },
    wall_chandelier: { x: 0.5, y: 0.5, r: 0.26, c: WARM, beam: 'ceil', bw: 0.5 },
    wall_moon_lamp: { x: 0.45, y: 0.3, r: 0.15, c: '255,236,150' },
    wall_blue_torch: { x: 0.5, y: 0.2, r: 0.15, c: '120,190,255' },
    wall_neon_moon: { x: 0.5, y: 0.5, r: 0.18, c: '230,120,255' },
    wall_floating_candles: { x: 0.5, y: 0.3, r: 0.18, c: '255,190,110' },
    wall_fairy_lights: { x: 0.5, y: 0.5, r: 0.2, c: '255,220,150' },
    xmas_lights: { x: 0.5, y: 0.5, r: 0.2, c: '255,200,160' },
    xmas_candy_lamp: { x: 0.5, y: 0.15, r: 0.15, c: WARM, beam: 'floor', bw: 0.8 },
    fall_acorn_lamp: { x: 0.5, y: 0.55, r: 0.14, c: '255,170,90' },
    lantern_pumpkin: { x: 0.5, y: 0.6, r: 0.15, c: '255,150,60' }
  };
  function lightOf(item) { return item ? LIGHTS[item.id] || null : null; }

  function toggleLight(el, room, visit) {
    var p = room.find(el.getAttribute('data-id'));
    if (!p) return;
    var now = Date.now();
    if (el._lightAt && now - el._lightAt < 300) return;
    el._lightAt = now;
    p.lightOff = !p.lightOff;
    el.classList.toggle('is-off', p.lightOff);
    room.lightUp(el);
    sfx('click');
    if (visit) return;
    var inv = state.me && state.me.inventory.filter(function (r) { return r.id === p.id; })[0];
    if (inv) inv.lightOff = p.lightOff;
    api('/room/light', { method: 'POST', body: { inventoryId: p.id, on: !p.lightOff } }).catch(function () { /* stays local */ });
  }

  function pieceFx(item) {
    if (!item) return null;
    var id = PIECE_FX[item.id];
    if (!id && item.limited) id = /^hw_/.test(item.id) ? 'halloween' : /^fall_/.test(item.id) ? 'leaves' : /^xmas_/.test(item.id) ? 'jingle' : 'sparkle';
    if (!id && (item.rarity === 'EPIC' || item.rarity === 'RARE')) id = 'sparkle';
    return id ? FX_THEMES[id] : null;
  }

  /** Fetches the tap sounds of the pieces in a room ahead of time so the first tap isn't silent. */
  function preloadPieceSounds(pieces) {
    if (!window.MS || !MS.preload) return;
    var ids = {};
    (pieces || []).forEach(function (p) { var t = p.isPlaced && pieceFx(p.item); if (t) ids['f_' + t[0]] = true; });
    MS.preload(Object.keys(ids));
  }

  function pieceTap(el, room, visit) {
    var p = room.find(el.getAttribute('data-id'));
    var fx = p && pieceFx(p.item);
    if (!fx) return;
    var now = Date.now();
    if (el._fxAt && now - el._fxAt < 900) return;
    el._fxAt = now;
    sfx('f_' + fx[0]);
    var move = 'fx-' + fx[2];
    el.classList.remove(move);
    void el.offsetWidth;
    el.classList.add(move);
    clearTimeout(el._fxT);
    el._fxT = setTimeout(function () { el.classList.remove(move); }, 1600);
    var parts = fx[1];
    var path = fx[3] || 'rise';
    var stage = room.stage;
    var sr = stage.getBoundingClientRect(), r = el.getBoundingClientRect();
    var x = r.left - sr.left + r.width / 2;
    var y = path === 'fall' ? r.top - sr.top : r.top - sr.top + r.height * (path === 'orbit' ? 0.45 : 0.35);
    var spread = Math.max(80, r.width * 1.2);
    var n = path === 'fall' ? 10 : 8;
    for (var i = 0; i < n; i++) {
      var s = document.createElement('span');
      s.className = 'ma-fx-part is-' + path;
      s.textContent = parts[i % parts.length];
      s.style.left = (path === 'fall' ? x + (Math.random() - 0.5) * r.width : x) + 'px';
      s.style.top = y + 'px';
      s.style.setProperty('--dx', Math.round((Math.random() - 0.5) * spread) + 'px');
      s.style.setProperty('--dy', Math.round(path === 'fall' ? r.height * (0.6 + Math.random() * 0.4) : -40 - Math.random() * 70) + 'px');
      s.style.setProperty('--a', Math.round(i / n * 360) + 'deg');
      s.style.setProperty('--r', Math.round(Math.max(36, r.width * 0.55)) + 'px');
      s.style.animationDelay = (path === 'fall' ? i * 90 : path === 'drift' ? i * 120 : i * 45) + 'ms';
      stage.appendChild(s);
      setTimeout(s.remove.bind(s), 2600);
    }
    var use = PIECE_USE[p.item.id];
    if (use && !visit && !MASTER) {
      toast(use.hint);
      setTimeout(use.go, 650);
    }
  }

  function renderHeroPanel() {
    $('maPanelHero').innerHTML = equipCardHtml() + '<div class="ma-card" id="maTitleCard"><h2>🏷️ My Title</h2><div class="ma-loading">Loading…</div></div>';
    bindEquipSlots();
    if (!MASTER) api('/titles').then(paintTitles).catch(function () { $('maTitleCard').classList.add('hidden'); });
    else $('maTitleCard').classList.add('hidden');
  }

  function paintTitles(t) {
    var card = $('maTitleCard');
    if (!card) return;
    var cur = t.current && t.current.id;
    var got = t.titles.filter(function (x) { return x.unlocked; }).length;
    card.innerHTML = '<h2>🏷️ My Title <small class="ma-muted">' + got + ' / ' + t.titles.length + '</small></h2>' +
      '<p class="ma-muted" style="margin:0 0 0.5rem">Your title shows above your name in rooms and rankings.</p>' +
      '<div class="ma-titles">' + t.titles.map(function (x) {
        return '<button type="button" class="ma-title' + (x.id === cur ? ' is-on' : '') + (x.unlocked ? '' : ' is-locked') + '" data-title="' + esc(x.id) + '"' +
          (x.unlocked ? '' : ' disabled') + '><span class="ma-title-icon">' + (x.unlocked ? x.icon : '🔒') + '</span><b>' + esc(x.name) + '</b>' +
          '<small>' + (x.unlocked ? (x.id === cur ? 'Wearing ✓' : 'Tap to wear') : esc(x.need)) + '</small></button>';
      }).join('') + '</div>';
    card.querySelectorAll('[data-title]:not([disabled])').forEach(function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-title');
        api('/title', { method: 'POST', body: { titleId: id === cur ? null : id } }).then(function (res) {
          paintTitles(res);
          if (state.me) state.me.title = res.current;
          toast(res.current ? 'Now wearing ' + res.current.icon + ' ' + res.current.name + '!' : 'Title removed.');
        }).catch(function (e) { toast(e.message, true); });
      };
    });
  }

  function clonePiece(inv) {
    return { id: inv.id, item: inv.item, isPlaced: !!inv.isPlaced, x: inv.x || 0, y: inv.y || 0, flipped: !!inv.flipped, egg: inv.egg || null,
      lightOff: !!inv.lightOff };
  }

  function editBarHtml() {
    return '<div class="ma-edit-bar" id="maEditTools"></div>' +
      '<p class="ma-edit-hint" id="maEditHint"></p>' +
      '<div class="ma-tray-tools">' +
      '<input type="search" class="ma-tray-search" id="maTraySearch" placeholder="Search items" enterkeyhint="search" autocomplete="off">' +
      '<button type="button" class="ma-btn ma-btn-ghost ma-btn-sm" id="maStoreAll"><i class="fa-solid fa-box-archive"></i> Put all away</button>' +
      '</div>' +
      '<div class="ma-tray-filters" id="maTrayFilters">' +
      '<button type="button" class="ma-tray-chip" data-kind="ALL">All</button>' +
      '<button type="button" class="ma-tray-chip" data-kind="FURNITURE">Furniture</button>' +
      '<button type="button" class="ma-tray-chip" data-kind="WALL">Wall</button>' +
      '<button type="button" class="ma-tray-chip" data-kind="NEST">Nests</button>' +
      '<span class="ma-tray-count" id="maTrayCount"></span>' +
      '</div>' +
      '<div class="ma-tray" id="maTray"></div>' +
      '<div class="ma-edit-bar">' +
      '<button type="button" class="ma-btn ma-btn-ghost" id="maCancelEdit">Cancel</button>' +
      '<button type="button" class="ma-btn ma-btn-ghost" id="maUndoEdit"><i class="fa-solid fa-rotate-left"></i> Undo</button>' +
      '<span class="ma-spacer"></span>' +
      '<button type="button" class="ma-btn ma-btn-green" id="maSaveRoom"><i class="fa-solid fa-floppy-disk"></i> Save room</button>' +
      '</div>';
  }

  function refreshEditBar() {
    var room = state.room;
    if (!room || !state.editPieces) return;
    var sel = room.selectedId ? room.find(room.selectedId) : null;
    $('maEditTools').innerHTML = sel
      ? '<b>' + esc(sel.item.name) + '</b><span class="ma-spacer"></span>' +
        '<button type="button" class="ma-btn ma-btn-ghost ma-btn-sm" id="maFlip"><i class="fa-solid fa-left-right"></i> Flip</button>' +
        '<button type="button" class="ma-btn ma-btn-ghost ma-btn-sm" id="maStore"><i class="fa-solid fa-box-archive"></i> Put away</button>'
      : '';
    $('maEditHint').textContent = room.trayPick
      ? 'Now tap a spot in your room to place it.'
      : (sel ? 'Drag to move it. Furniture stands on the floor, decor hangs on the wall.' : 'Tap an item to flip it or put it away. Drag to move, or tap an item below to add it.');
    $('maUndoEdit').disabled = !(state.editHistory && state.editHistory.length > 1);
    var search = $('maTraySearch');
    if (search && document.activeElement !== search) search.value = state.trayQ || '';
    search.oninput = function () { state.trayQ = search.value; paintTray(); };
    $('maTrayFilters').querySelectorAll('.ma-tray-chip').forEach(function (chip) {
      chip.classList.toggle('is-on', chip.getAttribute('data-kind') === (state.trayKind || 'ALL'));
      chip.onclick = function () {
        state.trayKind = chip.getAttribute('data-kind');
        paintTray();
        $('maTrayFilters').querySelectorAll('.ma-tray-chip').forEach(function (c) {
          c.classList.toggle('is-on', c.getAttribute('data-kind') === state.trayKind);
        });
      };
    });
    $('maStoreAll').onclick = storeAllPieces;
    paintTray();
    if (sel) {
      $('maFlip').onclick = function () { sel.flipped = !sel.flipped; room.rerender(); room.changed(); };
      $('maStore').onclick = function () { sel.isPlaced = false; room.selectedId = null; room.rerender(); room.changed(); };
    }
    $('maUndoEdit').onclick = undoEdit;
    $('maCancelEdit').onclick = function () {
      state.editPieces = null;
      state.dirty = false;
      renderRoomPanel();
    };
    $('maSaveRoom').onclick = saveRoom;
  }

  function paintTray() {
    var room = state.room;
    if (!room || !state.editPieces || !$('maTray')) return;
    var q = String(state.trayQ || '').trim().toLowerCase();
    var kind = state.trayKind || 'ALL';
    var stored = state.editPieces.filter(function (p) { return !p.isPlaced; });
    var tray = stored.filter(function (p) {
      if (kind !== 'ALL' && p.item.type !== kind) return false;
      if (q && String(p.item.name || '').toLowerCase().indexOf(q) === -1) return false;
      return true;
    }).sort(function (a, b) {
      return String(a.item.name).localeCompare(String(b.item.name));
    });
    $('maTrayCount').textContent = tray.length + (tray.length === stored.length ? '' : ' / ' + stored.length);
    $('maTray').innerHTML = tray.length
      ? tray.map(function (p) {
          return '<button type="button" class="ma-tray-item' + (room.trayPick === p.id ? ' is-selected' : '') + '" data-id="' + esc(p.id) + '">' +
            '<img src="' + esc(p.item.imageUrl) + '" alt="">' + esc(p.item.name) + '</button>';
        }).join('')
      : '<div class="ma-tray-empty">' + (stored.length
        ? 'Nothing matches that search.'
        : 'Everything is in your room! Visit the Shop for more. 🛍️') + '</div>';
    $('maTray').querySelectorAll('.ma-tray-item').forEach(function (btn) {
      btn.onclick = function () {
        var id = btn.getAttribute('data-id');
        room.trayPick = room.trayPick === id ? null : id;
        room.selectedId = null;
        room.rerender();
      };
    });
  }

  function storeAllPieces() {
    var room = state.room;
    if (!room || !state.editPieces) return;
    var placed = state.editPieces.filter(function (p) { return p.isPlaced; });
    if (!placed.length) { toast('The room is already empty.'); return; }
    var eggs = placed.some(function (p) { return p.egg; });
    askConfirm('Put all ' + placed.length + ' items back in your inventory?' +
      (eggs ? ' Eggs on nests go back to Pets.' : '') + ' Save the room to keep it.',
      'Put all away', function () {
        state.editPieces.forEach(function (p) { p.isPlaced = false; });
        room.selectedId = null;
        room.trayPick = null;
        room.rerender();
        room.changed();
      });
  }

  function saveRoom() {
    var btn = $('maSaveRoom');
    var label = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = 'Saving…';
    var placements = state.editPieces.map(function (p) {
      return { id: p.id, isPlaced: p.isPlaced, x: p.x, y: p.y, flipped: p.flipped };
    });
    api('/room/save', { method: 'POST', body: { placements: placements } })
      .then(function () {
        state.editPieces = null;
        state.dirty = false;
        toast('Room saved! ✨');
        return loadMe();
      })
      .then(renderRoomPanel)
      .catch(function (e) {
        btn.disabled = false;
        btn.innerHTML = label;
        toast(e.message, true);
      });
  }

  function equipCardHtml() {
    var me = state.me;
    var eq = me.equipped;
    var info = MH.heroInfo(me.characterId);
    var el = MH.elementOf(me.characterId);
    function slot(kind, label, item, emptyIcon) {
      return '<button type="button" class="ma-equip-slot" data-kind="' + kind + '">' +
        '<span class="ma-slot-label">' + label + '</span>' +
        (item ? '<img src="' + esc(item.imageUrl) + '" alt="">' : '<span class="ma-slot-empty">' + emptyIcon + '</span>') +
        '<span class="ma-slot-name">' + (item ? esc(item.name) : 'None') + '</span></button>';
    }
    return '<div class="ma-card">' +
      '<div class="ma-dress"><div class="ma-dress-stage">' + MH.heroHtml(lookOf(me), 'size-preview') + '</div>' +
      '<div class="ma-dress-info"><div class="ma-me-name">' + esc(info.name) + '</div>' +
      '<div class="ma-muted" style="margin-bottom:0.4rem">' + el.icon + ' ' + esc(info.title) + ' · ⚡ ' + esc(me.power.total) + ' power</div>' +
      levelBarHtml(me.hero) +
      skillsHtml(me.characterId, me.hero) +
      '<button type="button" class="ma-btn ma-btn-ghost ma-btn-sm" id="maChangeHero" style="margin-top:0.6rem">🔄 Change hero</button>' +
      '</div></div>' +
      '<div class="ma-equip-row is-six">' +
      slot('HAT', 'Hat', eq.hat, '🎩') +
      slot('BACK', 'Back', eq.back, '🦋') +
      slot('WAND', 'Wand', eq.wand, '🪄') +
      '<button type="button" class="ma-equip-slot" id="maGoPets">' +
        '<span class="ma-slot-label">Pet</span>' +
        (eq.pet ? '<img src="' + esc(eq.pet.imageUrl) + '" alt="">' : '<span class="ma-slot-empty">🥚</span>') +
        '<span class="ma-slot-name">' + (eq.pets && eq.pets.length > 1 ? esc(eq.pets.length) + ' buddies' : (eq.pet ? esc(eq.pet.name) + ' · Lv ' + esc(eq.pet.level) : 'Get an egg')) + '</span></button>' +
      slot('ROOM', 'Room', eq.room, '🏰') +
      '</div><p class="ma-muted" style="margin:0.6rem 0 0">Tap a slot to dress up. Gear adds up to +10% power in duels.</p></div>';
  }

  function bindEquipSlots() {
    document.querySelectorAll('.ma-equip-slot[data-kind]').forEach(function (btn) {
      btn.onclick = function () { openEquipPicker(btn.getAttribute('data-kind')); };
    });
    if ($('maGoPets')) $('maGoPets').onclick = function () { switchTab('pets'); };
    if ($('maChangeHero')) $('maChangeHero').onclick = function () { openHeroPicker(false); };
  }

  function openHeroPicker(first) {
    var me = state.me;
    var selected = MH.heroId(me.characterId || MH.HERO_ORDER[0]);
    var gear = lookOf(me);
    state.lockModal = !!first;
    var hc = me.heroChange || { canChange: true, free: true };
    var blocked = !first && !hc.canChange;
    var price = hc.price || 50;
    var rule = first ? 'Your level stays with you even if you switch later. Your first change is free, then each change costs $' + price + '.'
      : (blocked ? 'You can\'t change your hero right now.'
        : (hc.free ? 'This change is free! After that each change costs $' + price + '. Your level stays the same.'
          : 'Changing your hero costs $' + price + ' (you have $' + (Math.round((Number(me.dollars) || 0) * 10) / 10) + '). Your level stays the same.'));
    function detailHtml() {
      var info = MH.heroInfo(selected);
      var el = MH.elementOf(selected);
      return '<h4>' + esc(info.name) + ' · ' + el.icon + ' ' + esc(info.title) + '</h4>' + skillsHtml(selected, me.hero);
    }
    openModal(
      '<h3>' + (first ? 'Choose your hero! ✨' : 'Change hero') + '</h3>' +
      '<p class="ma-muted" style="text-align:center;margin:0 0 0.6rem">' + esc(rule) + '</p>' +
      '<div class="ma-hero-grid">' + MH.HERO_ORDER.map(function (id) {
        var el = MH.elementOf(id);
        return '<button type="button" class="ma-hero-pick' + (id === selected ? ' is-selected' : '') + '" data-hero="' + id + '">' +
          MH.heroHtml({ character: id, hat: gear.hat, back: gear.back, wand: gear.wand }, 'size-pick') +
          esc(MH.HEROES[id].name) + '<span class="ma-el">' + el.icon + ' ' + esc(el.label) + '</span></button>';
      }).join('') + '</div>' +
      '<div class="ma-hero-detail" id="maHeroDetail">' + detailHtml() + '</div>' +
      '<div class="ma-modal-actions">' +
      (first ? '' : '<button type="button" class="ma-btn ma-btn-ghost" data-close="1">Cancel</button>') +
      '<button type="button" class="ma-btn" id="maHeroOk"' + (blocked ? ' disabled' : '') + '>Choose ' + esc(MH.heroInfo(selected).name) + '</button></div>',
      function (card) {
        card.querySelectorAll('.ma-hero-pick').forEach(function (b) {
          b.onclick = function () {
            selected = b.getAttribute('data-hero');
            card.querySelectorAll('.ma-hero-pick').forEach(function (x) { x.classList.toggle('is-selected', x === b); });
            $('maHeroDetail').innerHTML = detailHtml();
            $('maHeroOk').textContent = 'Choose ' + MH.heroInfo(selected).name;
            $('maHeroOk').classList.remove('ma-btn-gold');
            armed = false;
          };
        });
        var armed = false;
        $('maHeroOk').onclick = function () {
          if (!first && selected === me.characterId) { closeModal(); return; }
          if (!first && !hc.free && !armed) {
            armed = true;
            $('maHeroOk').textContent = 'Pay $' + price + ' & change to ' + MH.heroInfo(selected).name;
            $('maHeroOk').classList.add('ma-btn-gold');
            return;
          }
          $('maHeroOk').disabled = true;
          api('/character', { method: 'POST', body: { characterId: selected } })
            .then(function (res) {
              state.lockModal = false;
              closeModal();
              toast('Welcome, ' + MH.heroInfo(selected).name + '! ✨' + (res && res.paid ? ' (−$' + res.paid + ')' : ''));
              return loadMe();
            })
            .then(function () {
              switchTab(state.tab);
              if (first && !MASTER) tutorialStep(1).then(runTutorial);
            })
            .catch(function (e) { $('maHeroOk').disabled = false; toast(e.message, true); });
        };
      });
  }

  function openEquipPicker(kind) {
    var me = state.me;
    var field = SLOT_FIELDS[kind];
    var owned = me.inventory.filter(function (i) { return i.item && i.item.type === kind; });
    var title = SLOT_TITLES[kind];
    var body = owned.length
      ? '<div class="ma-pick-grid">' + owned.map(function (i) {
          return '<button type="button" class="ma-pick' + (me.equipped[field] === i.id ? ' is-current' : '') + '" data-id="' + esc(i.id) + '">' +
            '<img src="' + esc(i.item.imageUrl) + '" alt="">' + esc(i.item.name) +
            (i.item.combatPower ? '<div class="ma-item-meta">⚡ +' + esc(i.item.combatPower) + '</div>' : '') + '</button>';
        }).join('') + '</div>'
      : '<p class="ma-muted" style="text-align:center">You don\'t have any yet. Check the Shop! 🛍️</p>';
    openModal('<h3>' + title + '</h3>' + body +
      ((kind === 'HAT' || kind === 'BACK') && me.equipped[field] ? '<p class="ma-muted" style="text-align:center">Tap the one you\'re using again to take it off.</p>' : '') +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" data-close="1">Close</button></div>',
      function (card) {
        card.querySelectorAll('.ma-pick').forEach(function (b) {
          b.onclick = function () {
            api('/equip', { method: 'POST', body: { inventoryId: b.getAttribute('data-id') } })
              .then(function () { closeModal(); toast('Equipped! ✨'); return loadMe(); })
              .then(refreshViews)
              .catch(function (e) { toast(e.message, true); });
          };
        });
      });
  }

  // ---------- Shop

  function renderShopPanel() {
    var panel = $('maPanelShop');
    panel.innerHTML = '<div class="ma-filters" id="maFilters"></div><div class="ma-shop-grid" id="maShopGrid"><div class="ma-loading">Opening the shop…</div></div>';
    var draw = function () {
      var ev = state.shop.limited;
      var filters = SHOP_FILTERS.filter(function (f) { return f.id !== 'LIMITED' || ev; }).map(function (f) {
        return f.id === 'LIMITED' ? Object.assign({}, f, { icon: ev.icon, label: ev.name }) : f;
      });
      if (!filters.some(function (f) { return f.id === state.filter; })) state.filter = filters[0].id;
      $('maFilters').innerHTML = filters.map(function (f) {
        return '<button type="button" class="ma-filter' + (state.filter === f.id ? ' is-active' : '') + (f.id === 'LIMITED' ? ' is-limited' : '') + '" data-f="' + f.id + '">' +
          '<span class="ma-filter-icon">' + f.icon + '</span>' + esc(f.label) + '</button>';
      }).join('');
      panel.querySelectorAll('.ma-filter').forEach(function (b) {
        b.onclick = function () { state.filter = b.getAttribute('data-f'); renderShopPanel(); };
      });
      var f = filters.find(function (x) { return x.id === state.filter; }) || filters[0];
      if (f.id === 'SELL') return drawSell();
      var items = state.shop.items.filter(function (it) { return f.match ? f.match(it) : it.type === f.id; })
        .slice().sort(function (a, b) { return (b.isNew ? 1 : 0) - (a.isNew ? 1 : 0); });
      $('maShopGrid').innerHTML = (f.id === 'LIMITED' ? '<div class="ma-limited-banner">' + ev.icon + ' ' + esc(ev.name) + ' collection — only ' +
        esc(ev.daysLeft) + ' day' + (ev.daysLeft > 1 ? 's' : '') + ' left! Back next year.</div>' : '') + items.map(function (it) {
        return '<button type="button" class="ma-item rarity-' + esc(it.rarity) + (it.isNew ? ' is-new' : '') + '" data-id="' + esc(it.id) + '">' +
          (it.owned ? '<span class="ma-owned">Owned' + (it.owned > 1 ? ' ×' + it.owned : '') + '</span>' : '') +
          (it.isNew ? '<span class="ma-new-badge">NEW</span>' : '') +
          (it.limited && ev ? '<span class="ma-limited-tag">' + ev.icon + ' Limited</span>' : '') +
          '<div class="ma-item-img' + (it.type === 'ROOM' ? ' is-room' : '') + '"><img src="' + esc(it.imageUrl) + '" alt="" loading="lazy"></div>' +
          '<div class="ma-item-name">' + esc(it.name) + '</div>' +
          '<div>' + rarityHtml(it.rarity) + '</div>' +
          '<div class="ma-item-meta">' + priceHtml(it.price) + (it.combatPower ? ' · ⚡ +' + esc(it.combatPower) : '') + petShopTag(it) + '</div>' +
          '</button>';
      }).join('');
      $('maShopGrid').querySelectorAll('.ma-item').forEach(function (b) {
        b.onclick = function () { openBuy(b.getAttribute('data-id')); };
      });
    };
    function drawSell() {
      var rows = state.shop.sell || [];
      if (!rows.length) {
        $('maShopGrid').innerHTML = '<p class="ma-muted">Nothing to sell. Eggs, pet food, and pets stay with you.</p>';
        return;
      }
      $('maShopGrid').innerHTML = '<p class="ma-muted" style="grid-column:1/-1;margin:0">The shop pays about half of what you paid. Gifts sell for $1.</p>' +
        rows.map(function (it) {
          var tag = it.nestBusy ? 'Egg on it' : (it.equipped ? 'Wearing' : (it.placed ? 'In room' : ''));
          return '<button type="button" class="ma-item rarity-' + esc(it.rarity) + '" data-inv="' + esc(it.inventoryId) + '">' +
            (tag ? '<span class="ma-owned">' + esc(tag) + '</span>' : '') +
            '<div class="ma-item-img"><img src="' + esc(it.imageUrl) + '" alt="" loading="lazy"></div>' +
            '<div class="ma-item-name">' + esc(it.name) + '</div>' +
            '<div>' + rarityHtml(it.rarity) + '</div>' +
            '<div class="ma-item-meta">Sell ' + priceHtml(it.sellFor) + '</div>' +
            '</button>';
        }).join('');
      $('maShopGrid').querySelectorAll('.ma-item').forEach(function (b) {
        b.onclick = function () { openSell(b.getAttribute('data-inv')); };
      });
    }
    if (state.shop) return draw();
    api('/shop').then(function (shop) {
      state.shop = shop;
      draw();
    }).catch(function (e) { $('maShopGrid').innerHTML = '<p class="ma-muted">' + esc(e.message) + '</p>'; });
  }

  function openSell(inventoryId) {
    var it = (state.shop.sell || []).find(function (x) { return x.inventoryId === inventoryId; });
    if (!it) return;
    var note = it.nestBusy ? 'An egg is sitting on this nest. Move it in Pets first.'
      : (it.paid > 0
        ? 'You paid $' + it.paid + '. The shop buys it back for $' + it.sellFor + ' — about half, so selling never makes you richer than studying.'
        : 'This was a gift. The shop pays $1 for it.');
    var label = 'Sell for ' + priceHtml(it.sellFor);
    openModal(
      '<h3>Sell ' + esc(it.name) + '?</h3>' +
      '<div class="ma-modal-img"><img src="' + esc(it.imageUrl) + '" alt=""></div>' +
      '<p class="ma-muted" style="text-align:center">' + esc(note) + '</p>' +
      '<div class="ma-modal-actions">' +
      '<button type="button" class="ma-btn ma-btn-ghost" data-close="1">Keep it</button>' +
      '<button type="button" class="ma-btn ma-btn-gold" id="maSellBtn"' + (it.nestBusy ? ' disabled' : '') + '>' + label + '</button>' +
      '</div>',
      function () {
        var btn = $('maSellBtn');
        if (!btn) return;
        btn.onclick = function () {
          btn.disabled = true;
          api('/shop/sell', { method: 'POST', body: { inventoryId: it.inventoryId } }).then(function (res) {
            sfx('coin');
            closeModal();
            toast(res.payout > 0 ? ('Sold for $' + res.payout + '!') : 'Given back.');
            state.me.dollars = res.dollars;
            setChips();
            state.shop = null;
            renderShopPanel();
            return loadMe().then(refreshViews);
          }).catch(function (e) {
            toast(e.message, true);
            btn.disabled = false;
          });
        };
      }
    );
  }

  var FOOD_XP_HINT = { food_cookie: 10, food_milk: 12, food_candy: 15, food_fish: 18, food_pie: 25, food_steak: 35, food_feast: 50 };

  function petShopTag(it) {
    if (it.type === 'EGG' && it.hatchSets) return ' · 📚 ' + esc(it.hatchSets) + ' sets';
    if (it.type === 'NEST') return ' · 🔥 ×' + esc(it.speed);
    if (it.type === 'FOOD') return ' · +' + esc(FOOD_XP_HINT[it.id] || 0) + ' XP';
    if (it.type === 'BOOST' && it.pack) return ' · 🔓 ×' + esc(it.pack);
    return '';
  }

  function openBuy(itemId) {
    var it = state.shop.items.find(function (x) { return x.id === itemId; });
    if (!it) return;
    var dollars = Number(state.me.dollars) || 0;
    var ownedUnique = UNIQUE_TYPES[it.type] && it.owned > 0;
    var short = dollars < it.price;
    var BUY_NOTES = {
      FURNITURE: 'It will go to your decorating tray.',
      WALL: 'It will go to your decorating tray.',
      EGG: 'It goes on a free nest in your room. Pass ' + (it.hatchSets || 6) + ' English Booster sets to hatch it (faster on a fancy nest)!',
      NEST: 'Eggs on this nest hatch ' + (it.speed || 1) + '× faster — each Booster set counts as ' + (it.speed || 1) + '.',
      FOOD: 'Goes into your pet pantry. Each one gives +' + (FOOD_XP_HINT[it.id] || 0) + ' pet XP. Pets eat up to 3 meals a day.',
      BOOST: 'Adds ' + (it.pack || 5) + ' letter unlocks for Crossword. Tap 🔓 Letter in a puzzle to open one square.'
    };
    var note = ownedUnique ? 'You already own this.' :
      (short ? 'You need ' + Math.ceil(it.price - dollars) + ' more dollars. Keep studying! 📚' :
        (BUY_NOTES[it.type] || 'Equip it in My Room → My Hero.'));
    var sizeLine = (it.type === 'FURNITURE' || it.type === 'WALL' || it.type === 'NEST') ? ' · ' + it.width + '×' + it.height + ' tiles' : '';
    var preview = '<div class="ma-modal-img"><img src="' + esc(it.imageUrl) + '" alt=""></div>';
    if (WEARABLE[it.type]) {
      var tryLook = lookOf(state.me);
      tryLook[it.type.toLowerCase()] = it;
      preview = '<div class="ma-try"><img class="ma-try-item" src="' + esc(it.imageUrl) + '" alt="">' +
        '<span class="ma-try-arrow">➜</span>' + MH.heroHtml(tryLook, 'size-preview') + '</div>';
    }
    openModal(
      '<h3>' + (it.isNew ? '<span class="ma-new-badge is-inline">NEW</span> ' : '') + esc(it.name) + '</h3>' + preview +
      '<p style="text-align:center;margin:0">' + rarityHtml(it.rarity) + sizeLine +
      (it.combatPower ? ' · ⚡ +' + esc(it.combatPower) + ' power' : '') + '</p>' +
      '<p class="ma-muted" style="text-align:center">' + esc(note) + '</p>' +
      '<div class="ma-modal-actions">' +
      '<button type="button" class="ma-btn ma-btn-ghost" data-close="1">Not now</button>' +
      '<button type="button" class="ma-btn ma-btn-gold" id="maBuyBtn"' + (ownedUnique || short ? ' disabled' : '') + '>' + (MASTER ? '👑 Get it free' : 'Buy for ' + priceHtml(it.price)) + '</button>' +
      '</div>',
      function () {
        $('maBuyBtn').onclick = function () {
          $('maBuyBtn').disabled = true;
          api('/shop/buy', { method: 'POST', body: { itemId: it.id } })
            .then(function (res) {
              sfx('buy');
              closeModal();
              state.pets = null;
              if (it.type === 'EGG') {
                toast(res.pet && res.pet.hatch && res.pet.hatch.inNest
                  ? '🥚 Your egg is on a nest in your room! Study to warm it up 🔥'
                  : '🥚 You got an egg! All nests are busy — get another nest to warm it up.');
              } else if (it.type === 'FOOD') {
                toast('🍽️ +' + (it.pack || 1) + ' in your pet pantry (now ' + res.foodQty + ')');
              } else if (it.type === 'BOOST') {
                toast('🔓 +' + (it.pack || 5) + ' crossword letters (now ' + (res.boostQty || '?') + ')');
              } else {
                toast('You got the ' + res.item.name + '! 🎉');
              }
              if (it.type !== 'FOOD' && it.type !== 'BOOST') it.owned = (it.owned || 0) + 1;
              state.me.dollars = res.dollars;
              setChips();
              renderShopPanel();
              return loadMe().then(function () { if (it.type === 'EGG' || it.type === 'NEST') refreshViews(); });
            })
            .catch(function (e) {
              toast(e.message, true);
              if ($('maBuyBtn')) $('maBuyBtn').disabled = false;
            });
        };
      });
  }

  // ---------- Pets

  function petBarHtml(p) {
    var max = p.nextXp == null;
    var pct = max ? 100 : Math.round((p.xp - p.levelXp) / Math.max(1, p.nextXp - p.levelXp) * 100);
    return '<div class="ma-level"><div class="ma-level-top"><b>Lv ' + esc(p.level) + '</b>' +
      '<span>' + (max ? 'MAX ✨' : esc(p.xp - p.levelXp) + ' / ' + esc(p.nextXp - p.levelXp) + ' XP') + '</span></div>' +
      '<div class="ma-level-bar is-pet"><span style="width:' + pct + '%"></span></div></div>';
  }

  function petPower(p) { return Math.round((p.attack || 0) * 10); }

  function renderPetsPanel() {
    var panel = $('maPanelPets');
    if (state.pets) return drawPets();
    panel.innerHTML = '<div class="ma-loading">Calling your pets…</div>';
    api('/pets').then(function (data) {
      state.pets = data;
      if (state.tab === 'pets') drawPets();
    }).catch(function (e) { panel.innerHTML = '<p class="ma-muted">' + esc(e.message) + '</p>'; });
  }

  function reloadPets() {
    state.pets = null;
    renderPetsPanel();
  }

  function drawPets() {
    var data = state.pets;
    var panel = $('maPanelPets');
    var hatched = data.pets.filter(function (p) { return p.hatched; });
    var eggs = data.pets.filter(function (p) { return !p.hatched; });
    var ids = data.activeIds || (data.activeId ? [data.activeId] : []);
    var buddies = ids.map(function (id) { return hatched.find(function (p) { return p.id === id; }); }).filter(Boolean);
    var focused = hatched.find(function (p) { return p.id === state.petsFocusId; }) ||
      buddies[0] || hatched[0] || null;
    if (focused) state.petsFocusId = focused.id;
    var html = '';
    if (focused) html += activePetHtml(focused, data, buddies.indexOf(focused) >= 0);
    else if (!eggs.length) {
      html += '<div class="ma-card ma-pet-empty"><div class="ma-pet-empty-art">🥚</div><h2>Get your first pet!</h2>' +
        '<p class="ma-muted">Buy an egg in the Pet Shop. It sits on a nest in your room — pass English Booster sets to hatch it, ' +
        'then feed it every day to help it grow and evolve 5 times! 🌟</p></div>';
    }
    if (eggs.length) {
      html += '<div class="ma-card"><h2>🥚 My Eggs</h2><div class="ma-egg-list">' + eggs.map(function (e) { return eggHtml(e, data); }).join('') + '</div>' +
        '<p class="ma-muted" style="margin:0.5rem 0 0">Every English Booster set you pass (vocab or reading) warms up the eggs on your nests. Fancy nests count each set for more!</p></div>';
    }
    if (hatched.length) {
      html += '<div class="ma-card"><h2>🐾 My Pets <small class="ma-muted">' + buddies.length + ' / ' + esc(data.maxBuddies || 5) + ' walking with you</small></h2><div class="ma-pet-list">' + hatched.map(function (p) {
        var slot = buddies.indexOf(p);
        var battle = p.id === data.duelPetId;
        var focus = focused && p.id === focused.id;
        return '<div class="ma-pet-slot"><button type="button" class="ma-pet-mini' + (focus ? ' is-focus' : '') + (slot >= 0 ? ' is-current' : '') + (battle ? ' is-battle' : '') + '" data-focus="' + esc(p.id) + '">' +
          '<img src="' + esc(p.imageUrl) + '" alt="">' + '<b>' + esc(p.name) + (p.hungry ? ' 😢' : '') + '</b><small>Lv ' + esc(p.level) + '</small>' +
          (slot >= 0 ? '<span class="ma-owned">Buddy ' + (slot + 1) + '</span>' : '') +
          (battle ? '<span class="ma-owned">Battle</span>' : '') + '</button>' +
          '<button type="button" class="ma-mini-act ma-mini-walk" data-walk="' + esc(p.id) + '" title="' + (slot >= 0 ? 'Send home' : 'Walk with me') + '">' + (slot >= 0 ? '🏠' : '🐾') + '</button>' +
          '<button type="button" class="ma-mini-act" data-feed="' + esc(p.id) + '" title="Feed">🍖</button></div>';
      }).join('') + '</div><p class="ma-muted" style="margin:0.5rem 0 0">Tap a pet to view & rename. 🐾 brings it along (up to ' + esc(data.maxBuddies || 5) + '), 🏠 sends it home. 🍖 feeds that pet. Pick who fights on the Duel tab.</p></div>';
    }
    html += '<div class="ma-card ma-pet-shoplink"><span>🥚 Eggs, 🪺 nests and 🍪 pet food are in the Pet Shop.</span>' +
      '<button type="button" class="ma-btn ma-btn-gold ma-btn-sm" id="maGoEggs">🛒 Pet Shop</button></div>';
    panel.innerHTML = html;
    bindPets(focused);
  }

  function moodHtml(p) {
    var food = p.hungry ? '<span class="ma-mood is-hungry">😢 Hungry! Feed me today</span>'
      : (p.feedsLeft ? '<span class="ma-mood">😋 Fed today</span>' : '<span class="ma-mood">😴 Full — see you tomorrow</span>');
    if (!p.moodText) return food;
    return food + '<span class="ma-mood is-' + esc(p.mood) + '">' + esc(p.moodText) +
      (p.mood === 'happy' ? ' <b>Meals ×1.5 XP!</b>' : (p.mood === 'lonely' ? ' <a href="/student#booster">Study a set</a>' : '')) + '</span>';
  }

  function activePetHtml(p, data, isBuddy) {
    var learnedNext = p.skills.find(function (s) { return !s.learned; });
    return '<div class="ma-card ma-pet-card rarity-' + esc(p.rarity) + '">' +
      '<div class="ma-pet-show"><div class="ma-pet-stage">' +
      '<img class="ma-pet-big' + (p.anim && p.anim.idle ? '' : ' is-bouncy') + (p.hungry ? ' is-hungry' : '') + '" id="maPetBig" src="' + esc(p.anim && p.anim.idle ? p.anim.idle : p.imageUrl) + '" alt="" style="--pet-scale:' + esc(p.scale) + '">' +
      '<div class="ma-pet-shadow" style="--pet-scale:' + esc(p.scale) + '"></div></div>' +
      '<div class="ma-pet-info"><div class="ma-pet-name">' + esc(p.name) +
      ' <button type="button" class="ma-icon-btn" id="maPetRename" aria-label="Rename"><i class="fa-solid fa-pen"></i></button></div>' +
      '<div class="ma-muted">' + (p.nickname ? esc(p.stageName) + ' · ' : '') + rarityHtml(p.rarity) + ' · Stage ' + esc(p.stage) + ' / 5</div>' +
      petBarHtml(p) +
      '<div class="ma-pet-power">⚔️ Pet power <b>' + esc(petPower(p)) + '</b></div>' +
      '</div></div>' +
      '<div class="ma-evo-road">' + p.stages.map(function (s) {
        return '<div class="ma-evo-step' + (s.reached ? ' is-reached' : '') + (s.stage === p.stage ? ' is-current' : '') + '">' +
          '<img src="' + esc(s.imageUrl) + '" alt="">' +
          '<small>' + (s.reached ? esc(s.name) : '???') + '</small><span>Lv ' + esc(s.at) + '</span></div>';
      }).join('<i class="ma-evo-arrow">›</i>') + '</div>' +
      '<div class="ma-pet-skills">' + p.skills.map(function (s) {
        return '<span class="ma-skill' + (s.learned ? '' : ' is-locked') + (s.id === 'ult' ? ' ult' : '') + '">' + (s.learned ? '✨ ' : '🔒 ') + esc(s.name) +
          ' <small>Lv ' + esc(s.at) + '</small></span>';
      }).join('') + '</div>' +
      '<p class="ma-muted" style="margin:0.3rem 0 0.7rem">🐾 Joins every spell you cast' + (learnedNext ? ' · learns <b>' + esc(learnedNext.name) + '</b> at Lv ' + esc(learnedNext.at) : '') + '</p>' +
      '<div class="ma-feed-head"><b>🍽️ Meals</b>' + moodHtml(p) + '<span class="ma-muted">' + esc(p.fedToday) + ' / ' + esc(data.feedsPerDay) + ' today</span></div>' +
      '<div class="ma-pantry">' + data.foods.map(function (f) {
        return '<span class="ma-pantry-item' + (f.owned ? '' : ' is-empty') + '"><img src="' + esc(f.imageUrl) + '" alt="">×' + esc(f.owned) + '</span>';
      }).join('') + '</div>' +
      '<div class="ma-modal-actions">' +
      '<button type="button" class="ma-btn ma-btn-ghost" id="maPetWalk">' + (isBuddy ? '🏠 Send home' : '🐾 Walk with me') + '</button>' +
      '<button type="button" class="ma-btn ma-btn-ghost" id="maPetBuyFood">🛒 Buy food</button>' +
      '<button type="button" class="ma-btn ma-btn-gold" id="maPetFeed"' + (p.feedsLeft ? '' : ' disabled') + '>🍖 Feed</button></div>' +
      '<p class="ma-muted" style="margin:0.4rem 0 0;font-size:0.78rem">Tip: tap another pet below to switch this card. Tap your pet in the room to feed it too.</p></div>';
  }

  function eggTitle(e) {
    return esc(e.icon) + ' ' + esc(e.species.charAt(0).toUpperCase() + e.species.slice(1)) + ' egg';
  }

  function eggBarHtml(h) {
    return '<div class="ma-egg-bar"><span>📚 Booster sets</span><i><em style="width:' + Math.round(h.pct * 100) + '%"></em></i>' +
      '<small>' + esc(h.points) + ' / ' + esc(h.need) + '</small></div>';
  }

  /** The fastest free nest that beats the current one (to offer a move). */
  function fasterNest(h, data) {
    return data.nests.filter(function (n) { return !n.eggId && n.speed > (h.speed || 0); })
      .sort(function (a, b) { return b.speed - a.speed; })[0] || null;
  }

  function eggHtml(e, data) {
    var h = e.hatch;
    var nest = h.inNest ? data.nests.find(function (n) { return n.invId === h.nestInvId; }) : null;
    var better = fasterNest(h, data);
    return '<div class="ma-egg' + (h.ready ? ' is-ready' : '') + '">' +
      '<div class="ma-egg-pic">' + (nest ? '<img class="ma-egg-pic-nest" src="' + esc(nest.imageUrl) + '" alt="">' : '') +
      eggOnNestHtml({ eggUrl: e.eggUrl, wobble: nest ? h.wobble : 0, ready: h.ready }) + '</div>' +
      '<div class="ma-egg-info"><b>' + eggTitle(e) + '</b>' + eggBarHtml(h) +
      '<small class="ma-muted">' + (nest ? '🪺 On ' + esc(nest.name) + (nest.speed > 1 ? ' · each set counts ×' + esc(nest.speed) : '') : '⚠️ Not on a nest — it can\'t warm up!') + '</small>' +
      '<div class="ma-egg-actions">' +
      (h.ready ? '<button type="button" class="ma-btn ma-btn-gold ma-btn-sm" data-hatch="' + esc(e.id) + '">🐣 Hatch!</button>' : '') +
      (!nest ? '<button type="button" class="ma-btn ma-btn-sm" data-nest-put="' + esc(e.id) + '">🪺 Put on a nest</button>' : '') +
      (nest && better && !h.ready ? '<button type="button" class="ma-btn ma-btn-sm" data-nest-move="' + esc(e.id) + '" data-nest="' + esc(better.invId) + '">⬆️ Move to ' + esc(better.name) + '</button>' : '') +
      '</div></div></div>';
  }

  function moveEgg(petId, nestInvId) {
    var body = nestInvId ? { nestInvId: nestInvId } : {};
    return api('/pets/' + encodeURIComponent(petId) + '/nest', { method: 'POST', body: body }).then(function () {
      toast('🪺 Your egg is on the nest in your room!');
      state.pets = null;
      return loadMe().then(function () {
        refreshViews();
        if (state.tab === 'pets') renderPetsPanel();
      });
    }).catch(function (e) { toast(e.message, true); });
  }

  function hatchEgg(egg, btn) {
    if (btn) btn.disabled = true;
    return api('/pets/' + encodeURIComponent(egg.id) + '/hatch', { method: 'POST' })
      .then(function (res) { showHatch(egg, res.pet); })
      .catch(function (e) { if (btn) btn.disabled = false; toast(e.message, true); });
  }

  function toggleWalkBuddy(id) {
    var on = (state.pets.activeIds || []).indexOf(id) >= 0;
    return api('/pets/' + encodeURIComponent(id) + '/active', { method: 'POST' })
      .then(function (res) {
        state.pets.activeId = res.activeId;
        state.pets.activeIds = res.activeIds;
        toast(on ? 'Sent home. 🏠' : 'Comes along! 🐾');
        drawPets();
        return loadMe().then(refreshViews);
      })
      .catch(function (e) { toast(e.message, true); });
  }

  function bindPets(focused) {
    var panel = $('maPanelPets');
    var eggOf = function (b, attr) { return state.pets.pets.find(function (p) { return p.id === b.getAttribute(attr); }); };
    panel.querySelectorAll('[data-hatch]').forEach(function (b) {
      b.onclick = function () { hatchEgg(eggOf(b, 'data-hatch'), b); };
    });
    panel.querySelectorAll('[data-nest-put]').forEach(function (b) {
      b.onclick = function () { b.disabled = true; moveEgg(b.getAttribute('data-nest-put'), null); };
    });
    panel.querySelectorAll('[data-nest-move]').forEach(function (b) {
      b.onclick = function () { b.disabled = true; moveEgg(b.getAttribute('data-nest-move'), b.getAttribute('data-nest')); };
    });
    panel.querySelectorAll('[data-feed]').forEach(function (b) {
      b.onclick = function (ev) {
        ev.stopPropagation();
        openFeedPicker(state.tab === 'room' ? state.walker : null, b.getAttribute('data-feed'));
      };
    });
    panel.querySelectorAll('[data-walk]').forEach(function (b) {
      b.onclick = function (ev) {
        ev.stopPropagation();
        toggleWalkBuddy(b.getAttribute('data-walk'));
      };
    });
    panel.querySelectorAll('[data-focus]').forEach(function (b) {
      b.onclick = function () {
        state.petsFocusId = b.getAttribute('data-focus');
        drawPets();
      };
    });
    $('maGoEggs').onclick = function () { state.filter = 'PET'; switchTab('shop'); };
    if (!focused) return;
    var big = $('maPetBig');
    if (big) big.onclick = function () {
      big.classList.remove('is-happy');
      void big.offsetWidth;
      big.classList.add('is-happy');
    };
    $('maPetRename').onclick = function () {
      askText('Name your pet 💕', 'Leave it empty to use no nickname.', focused.nickname || '', 16, function (name, done) {
        api('/pets/' + encodeURIComponent(focused.id) + '/name', { method: 'POST', body: { name: name } })
          .then(function () { done(); toast('Nice name! 💕'); reloadPets(); return loadMe(); })
          .catch(function (e) { done(e); toast(e.message, true); });
      });
    };
    $('maPetFeed').onclick = function () { openFeedPicker(null, focused.id); };
    $('maPetBuyFood').onclick = function () { state.filter = 'PET'; switchTab('shop'); };
    var walkBtn = $('maPetWalk');
    if (walkBtn) walkBtn.onclick = function () { toggleWalkBuddy(focused.id); };
  }

  /** Food menu for one pet. petId is the pet that was tapped; otherwise Buddy 1. */
  function openFeedPicker(walker, petId) {
    api('/pets').then(function (data) {
      state.pets = data;
      var pet = (petId && data.pets.find(function (p) { return p.hatched && p.id === petId; })) ||
        data.pets.find(function (p) { return p.hatched && p.id === data.activeId; }) ||
        data.pets.find(function (p) { return p.hatched; });
      if (!pet) { toast('Hatch an egg first! 🥚'); return; }
      var full = !pet.feedsLeft;
      var anyFood = data.foods.some(function (f) { return f.owned > 0; });
      openModal('<div class="ma-feed-pick">' +
        '<div class="ma-feed-pet"><img class="' + (pet.hungry ? 'is-hungry' : '') + '" src="' + esc(pet.imageUrl) + '" alt="">' +
        '<div><b>' + esc(pet.name) + '</b> <small>Lv ' + esc(pet.level) + '</small><div>' + moodHtml(pet) + '</div>' +
        '<small class="ma-muted">Meals today ' + esc(pet.fedToday) + ' / ' + esc(data.feedsPerDay) + '</small></div></div>' +
        petBarHtml(pet) +
        '<div class="ma-feed-row">' + data.foods.map(function (f) {
          return '<button type="button" class="ma-food" data-food="' + esc(f.id) + '"' + (!f.owned || full ? ' disabled' : '') + '>' +
            '<img src="' + esc(f.imageUrl) + '" alt=""><b>' + esc(f.name) + '</b><small>+' + esc(f.xp) + ' XP</small>' +
            '<span class="ma-food-own">×' + esc(f.owned) + '</span></button>';
        }).join('') + '</div>' +
        (full ? '<p class="ma-muted" style="text-align:center">' + esc(pet.name) + ' is full for today. Come back tomorrow! 💤</p>'
          : (!anyFood ? '<p class="ma-muted" style="text-align:center">Your pantry is empty. Buy pet food in the Pet Shop! 🛒</p>' : '')) +
        '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" data-close="1">Close</button>' +
        '<button type="button" class="ma-btn" id="maFeedShop">🛒 Buy food</button></div></div>',
        function (card) {
          $('maFeedShop').onclick = function () { closeModal(); state.filter = 'PET'; switchTab('shop'); };
          card.querySelectorAll('.ma-food').forEach(function (b) {
            b.onclick = function () {
              var food = data.foods.find(function (f) { return f.id === b.getAttribute('data-food'); });
              closeModal();
              feedPet(pet, food, walker);
            };
          });
        });
    }).catch(function (e) { toast(e.message, true); });
  }

  /** Munching in the room (walker) or on the Pets tab, then XP / level-up / evolution. */
  function feedPet(pet, food, walker) {
    api('/pets/' + encodeURIComponent(pet.id) + '/feed', { method: 'POST', body: { foodId: food.id } }).then(function (res) {
      state.pets = null;
      sfx('feed');
      setTimeout(refreshToday, 400);
      if (res.levelUp) setTimeout(function () { sfx('levelup'); }, 700);
      if (state.me && state.me.equipped) {
        [state.me.equipped.pet].concat(state.me.equipped.pets || []).forEach(function (p) {
          if (p && p.id === pet.id) p.hungry = false;
        });
      }
      if (state.walker) state.walker.setHungry(false, pet.id);
      var roomWalker = walker || (state.tab === 'room' ? state.walker : null);
      if (roomWalker) roomWalker.petEat(food.imageUrl, pet.id);
      else eatOnPanel(food.imageUrl);
      setTimeout(function () {
        toast((res.wasHungry ? '😋 Yum! Not hungry anymore. ' : '😋 Yum! ') + (res.gained ? '+' + res.gained + ' XP' : 'Max level ✨') +
          (res.studyBoost && res.gained ? ' 📚 Study boost!' : ''));
        var after = function () {
          if (res.learned && res.learned.length) toast('✨ ' + res.pet.name + ' learned ' + res.learned.join(', ') + '!');
          loadMe().then(function () {
            if (res.evolved) refreshViews();
            if (state.tab === 'pets') renderPetsPanel();
          });
        };
        if (res.evolved) showEvolve(res.evolved, res.pet, after);
        else if (res.levelUp) { toast('⬆️ Level up! ' + res.pet.name + ' is now Lv ' + res.pet.level + '!'); after(); }
        else after();
      }, 1900);
    }).catch(function (e) { toast(e.message, true); });
  }

  function eatOnPanel(foodUrl) {
    var big = $('maPetBig');
    if (!big) return;
    var stage = big.parentNode;
    var bite = document.createElement('img');
    bite.className = 'ma-eat-food';
    bite.src = foodUrl;
    stage.appendChild(bite);
    big.classList.remove('is-hungry', 'is-happy');
    big.classList.add('is-eating');
    setTimeout(function () {
      big.classList.remove('is-eating');
      big.classList.add('is-happy');
      if (bite.parentNode) bite.parentNode.removeChild(bite);
    }, 1800);
  }

  /** Egg card from tapping a nest in my room. */
  function openEggModal(nest) {
    api('/pets').then(function (data) {
      state.pets = data;
      var egg = data.pets.find(function (p) { return p.id === nest.egg.petId; });
      if (!egg || egg.hatched) return;
      var h = egg.hatch;
      var better = fasterNest(h, data);
      var line = h.ready ? 'It\'s cracking! Time to hatch! 🐣'
        : (h.pct >= 0.8 ? 'It\'s wiggling a lot — almost there!' : (h.pct >= 0.4 ? 'It\'s getting warmer… keep studying!' : 'Pass English Booster sets to warm it up. 🔥'));
      openModal('<h3>' + eggTitle(egg) + '</h3>' +
        '<div class="ma-egg-stage"><img class="ma-egg-stage-nest" src="' + esc(nest.item.imageUrl) + '" alt="">' +
        eggOnNestHtml({ eggUrl: egg.eggUrl, wobble: h.wobble, ready: h.ready }) + '</div>' +
        eggBarHtml(h) +
        '<p style="text-align:center;margin:0.4rem 0">' + esc(line) + '</p>' +
        '<p class="ma-muted" style="text-align:center;margin:0">🪺 ' + esc(nest.item.name) + ' · each set counts ×' + esc(h.speed || 1) + '</p>' +
        '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" data-close="1">Close</button>' +
        (better && !h.ready ? '<button type="button" class="ma-btn" id="maEggMove">⬆️ ' + esc(better.name) + ' (×' + esc(better.speed) + ')</button>' : '') +
        (h.ready ? '<button type="button" class="ma-btn ma-btn-gold" id="maEggHatch">🐣 Hatch!</button>' : '') + '</div>',
        function () {
          if ($('maEggMove')) $('maEggMove').onclick = function () { closeModal(); moveEgg(egg.id, better.invId); };
          if ($('maEggHatch')) $('maEggHatch').onclick = function () { hatchEgg(egg, $('maEggHatch')); };
        });
    }).catch(function (e) { toast(e.message, true); });
  }

  /** Egg wobbles, cracks, flashes, and the baby pops out. */
  function showHatch(egg, pet) {
    state.lockModal = true;
    openModal('<div class="ma-hatch" id="maHatch">' +
      '<div class="ma-hatch-glow"></div>' +
      '<img class="ma-hatch-egg" src="' + esc(egg.eggUrl) + '" alt="">' +
      '<img class="ma-hatch-pet" src="' + esc(pet.imageUrl) + '" alt="">' +
      '<div class="ma-hatch-flash"></div></div>' +
      '<h3 id="maHatchTitle">Oh? The egg is moving…</h3>' +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn hidden" id="maHatchOk">Hello, ' + esc(pet.name) + '! 💕</button></div>',
      function () {
        var box = $('maHatch');
        setTimeout(function () { box.classList.add('is-crack'); $('maHatchTitle').textContent = 'Crack… crack…!'; }, 1400);
        setTimeout(function () {
          box.classList.add('is-open');
          $('maHatchTitle').textContent = '🎉 ' + pet.name + ' hatched!';
          sfx('hatch');
          $('maHatchOk').classList.remove('hidden');
        }, 2700);
        $('maHatchOk').onclick = function () {
          state.lockModal = false;
          closeModal();
          state.pets = null;
          loadMe().then(function () {
            refreshViews();
            if (state.tab === 'pets') renderPetsPanel();
          });
        };
      });
  }

  /** Pokémon-style evolution: the pet glows white and flickers between forms, then reveals the new one. */
  function showEvolve(evo, pet, done) {
    state.lockModal = true;
    openModal('<div class="ma-evolve" id="maEvolve">' +
      '<div class="ma-evolve-rays"></div>' +
      '<img class="ma-evolve-from" src="' + esc(evo.fromUrl) + '" alt="">' +
      '<img class="ma-evolve-to" src="' + esc(evo.toUrl) + '" alt="">' +
      '<div class="ma-hatch-flash"></div></div>' +
      '<h3 id="maEvoTitle">What? ' + esc(evo.from) + ' is evolving!</h3>' +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-gold hidden" id="maEvoOk">Awesome! ✨</button></div>',
      function () {
        var box = $('maEvolve');
        box.classList.add('is-glow');
        setTimeout(function () { box.classList.add('is-swap'); }, 1200);
        setTimeout(function () {
          box.classList.add('is-done');
          $('maEvoTitle').innerHTML = '🎉 ' + esc(evo.from) + ' evolved into <b>' + esc(evo.to) + '</b>!';
          $('maEvoOk').classList.remove('hidden');
        }, 3600);
        $('maEvoOk').onclick = function () {
          state.lockModal = false;
          closeModal();
          if (done) done();
        };
      });
  }

  // ---------- Duel

  function duelPetPickerHtml(data) {
    if (!data || !data.pets) return '';
    var hatched = data.pets.filter(function (p) { return p.hatched; });
    if (!hatched.length) return '<p class="ma-muted">Hatch a pet and it will fight beside you.</p>';
    return '<div class="ma-duel-pets"><b>🐾 Battle pet</b><div class="ma-pet-list">' + hatched.map(function (p) {
      var on = p.id === data.duelPetId;
      return '<button type="button" class="ma-pet-mini' + (on ? ' is-current' : '') + '" data-duel-pet="' + esc(p.id) + '">' +
        '<img src="' + esc(p.imageUrl) + '" alt=""><b>' + esc(p.name) + '</b>' +
        (on ? '<span class="ma-owned">In battle</span>' : '<small>Bring</small>') + '</button>';
    }).join('') + '</div><p class="ma-muted" style="margin:0.35rem 0 0">This pet attacks with you. Your walking buddies stay the same.</p></div>';
  }

  function renderDuelPanel() {
    if (state.arena) { state.arena.stop(); state.arena = null; }
    battleShellClose();
    var panel = $('maPanelDuel');
    panel.innerHTML = '<div class="ma-loading">Entering the arena…</div>';
    return Promise.all([loadMe(), api('/duel/history'), api(rankingUrl()), api('/battle/active'), api('/quests'), api('/pets')]).then(function (res) {
      var me = res[0];
      var history = res[1].matches || [];
      var ranking = res[2].ranking || [];
      var live = res[3].battle;
      state.quests = res[4];
      state.pets = res[5];
      setQuestBadge(res[4].claimable);
      paintToday();
      var lg = res[4].league;
      var p = me.power;
      var buff = me.buffState === 'active'
        ? '<div class="ma-buff active">📚 Study Buff ready! Your next duel gets <b>+20% power</b>.</div>'
        : (me.buffState === 'pending'
          ? '<div class="ma-buff pending">💡 Clear 1 Reading Booster set to unlock <b>+20% power</b> for your next duel! <a class="ma-btn ma-btn-gold ma-btn-sm" href="/student#booster">Go</a></div>'
          : '');
      var left = me.duels.left;
      var liveDuel = live && !live.practice;
      var cta = liveDuel
        ? '<button type="button" class="ma-btn ma-btn-block ma-btn-gold" id="maDuelBtn">▶ Continue your duel!</button>'
        : '<button type="button" class="ma-btn ma-btn-block" id="maDuelBtn"' + (left > 0 ? '' : ' disabled') + '>' +
          (left > 0 ? '⚔️ Find a duel! <span style="opacity:.8;font-size:.85em">(' + left + ' left today)</span>' : 'No duels left today — see you tomorrow!') +
          '</button>';
      if (!liveDuel) {
        cta += '<button type="button" class="ma-btn ma-btn-block ' + (left > 0 ? 'ma-btn-ghost' : 'ma-btn-gold') + ' ma-practice-btn" id="maPracticeBtn">' +
          (live && live.practice ? '▶ Continue practice' : '🧪 Practice duel <span style="opacity:.8;font-size:.85em">(unlimited · no rewards)</span>') + '</button>';
      }
      panel.innerHTML =
        '<div class="ma-card" id="maDuelHome">' +
        '<div class="ma-me-card">' +
        '<div class="ma-me-avatar">' + MH.heroHtml(lookOf(me), 'size-avatar') + '</div>' +
        '<div class="ma-me-stats">' +
        '<div class="ma-me-name">' + esc(me.name) + '</div>' +
        '<div class="ma-muted">🏆 ' + (lg && lg.myRank ? 'League #' + esc(lg.myRank) + ' · ' : 'League · ') + esc(lg ? Math.round(lg.myXp) : 0) + ' XP this week</div>' +
        levelBarHtml(me.hero) +
        '<div class="ma-power">⚡ Power <b>' + esc(p.total) + '</b> <span class="ma-muted">(Lv ' + esc(me.hero.level) +
        (p.gearPct ? ' + ' + esc(p.gearPct) + '% gear' : '') + (p.buff ? ' × 1.2 buff' : '') + ')</span></div>' +
        '<div class="ma-record"><span class="w">' + esc(me.wins) + ' W</span><span class="l">' + esc(me.losses) + ' L</span></div>' +
        '</div></div>' +
        '<div style="margin-top:0.6rem">' + skillsHtml(me.characterId, me.hero) + '</div>' + buff +
        duelPetPickerHtml(res[5]) +
        '<div class="ma-duel-cta">' + cta + '</div>' +
        '<div class="ma-howto"><b>How to win</b>' +
        '<span>1️⃣ Answer the English question</span><span>2️⃣ Easy +1 ⚡ · hard or a sentence +3 ⚡</span><span>3️⃣ Basic spell is free · ⚡3 = power spell · ⚡6 = ultimate</span><span>4️⃣ The free spell keeps your energy</span>' +
        '<span>🐾 Your battle pet attacks with every spell</span><span>❌ Wrong = only a tiny spark</span>' +
        '<span>📚 Study English Booster to level up and unlock new skills</span>' +
        '<span>🗺️ In Plaza & parks, tap glowing spots to explore — answer English to cast!</span>' +
        '<span>🏆 Win +3 / lose +1 League XP (up to 10 a day)</span></div>' +
        '</div>' +
        '<div id="maArenaWrap"></div>' +
        leagueHtml(lg, false) +
        questLinkHtml(res[4].claimable) +
        dexTeaserSlot() +
        '<div class="ma-card"><h2>⚔️ Hall of Fame</h2>' + rankTabsHtml() + '<div id="maRankList">' + rankingHtml(ranking, me.studentId) + '</div></div>' +
        '<div class="ma-card"><h2>📜 Recent Duels</h2>' + historyHtml(history) + '</div>';
      bindQuests(panel);
      loadDexTeaser();
      $('maDuelBtn').onclick = liveDuel ? function () { showQuiz(live); } : startDuel;
      if ($('maPracticeBtn')) {
        $('maPracticeBtn').onclick = live && live.practice
          ? function () { showQuiz(live); }
          : function () { startPractice(renderDuelPanel); };
      }
      if ($('maQuestLink')) $('maQuestLink').onclick = function () { switchTab('quests'); };
      bindRankTabs(me.studentId);
      panel.querySelectorAll('[data-duel-pet]').forEach(function (b) {
        b.onclick = function () {
          var id = b.getAttribute('data-duel-pet');
          if (state.pets && state.pets.duelPetId === id) return;
          b.disabled = true;
          api('/pets/' + encodeURIComponent(id) + '/duel', { method: 'POST' })
            .then(function (res) {
              if (state.pets) state.pets.duelPetId = res.duelPetId;
              toast('This pet will fight with you! 🐾');
              return loadMe().then(function () { renderDuelPanel(); });
            })
            .catch(function (e) { b.disabled = false; toast(e.message, true); });
        };
      });
      panel.querySelectorAll('[data-replay]').forEach(function (b) {
        b.onclick = function () { replayDuel(b.getAttribute('data-replay'), b.getAttribute('data-role')); };
      });
    }).catch(function (e) { panel.innerHTML = '<div class="ma-card"><p class="ma-muted">' + esc(e.message) + '</p></div>'; });
  }

  function questLinkHtml(ready) {
    return '<button type="button" class="ma-card ma-quest-link' + (ready ? ' has-reward' : '') + '" id="maQuestLink">' +
      '<span class="ma-quest-link-icon">📜</span><span class="ma-li-main"><b>' + (ready ? ready + ' reward' + (ready > 1 ? 's' : '') + ' ready!' : 'Quests') + '</b>' +
      '<span class="ma-li-sub">Daily quests, check-in and chests</span></span>' +
      '<i class="fa-solid fa-chevron-right"></i></button>';
  }

  var rankView = { scope: 'class', by: 'wins' };
  var RANK_SCOPES = [{ id: 'class', label: 'My Class' }, { id: 'all', label: 'Everyone' }];
  var RANK_BY = [{ id: 'wins', label: '⚔️ Wins' }, { id: 'likes', label: '💖 Room Likes' }];

  function rankingUrl() {
    return '/ranking?scope=' + rankView.scope + '&by=' + rankView.by;
  }

  function rankTabsHtml() {
    var tabs = function (list, key) {
      return list.map(function (t) {
        return '<button type="button" class="ma-rank-tab' + (rankView[key] === t.id ? ' is-active' : '') + '" data-rk="' + key + '" data-rv="' + t.id + '">' + t.label + '</button>';
      }).join('');
    };
    return '<div class="ma-rank-tabs">' + tabs(RANK_SCOPES, 'scope') + '</div><div class="ma-rank-tabs is-sub">' + tabs(RANK_BY, 'by') + '</div>';
  }

  function bindRankTabs(myId) {
    document.querySelectorAll('[data-rk]').forEach(function (b) {
      b.onclick = function () {
        rankView[b.getAttribute('data-rk')] = b.getAttribute('data-rv');
        document.querySelectorAll('[data-rk]').forEach(function (x) {
          x.classList.toggle('is-active', rankView[x.getAttribute('data-rk')] === x.getAttribute('data-rv'));
        });
        var list = $('maRankList');
        list.innerHTML = '<div class="ma-loading">Loading…</div>';
        api(rankingUrl()).then(function (r) {
          if ($('maRankList') === list) list.innerHTML = rankingHtml(r.ranking || [], myId);
        }).catch(function (e) { list.innerHTML = '<p class="ma-muted">' + esc(e.message) + '</p>'; });
      };
    });
  }

  function titleTagHtml(t) {
    return t ? '<span class="ma-title-tag">' + t.icon + ' ' + esc(t.name) + '</span>' : '';
  }

  function rankingHtml(rows, myId) {
    if (!rows.length) return '<p class="ma-muted">' + (rankView.by === 'likes' ? 'No room likes yet — go visit and ❤️ a room!' : 'No duels yet. Be the first champion!') + '</p>';
    var medals = ['🥇', '🥈', '🥉'];
    return '<ul class="ma-list">' + rows.map(function (r, i) {
      var score = rankView.by === 'likes' ? '💖 ' + esc(r.likes) : '⚔️ ' + esc(r.wins);
      return '<li class="' + (r.studentId === myId ? 'is-me' : '') + '"><span class="ma-rank">' + (medals[i] || r.rank) + '</span>' +
        '<span class="ma-li-main"><b>' + esc(r.name) + '</b><div class="ma-li-sub">' + titleTagHtml(r.title) + esc(r.wins) + 'W ' + esc(r.losses) + 'L</div></span>' +
        '<b>' + score + '</b></li>';
    }).join('') + '</ul>';
  }

  function historyHtml(rows) {
    if (!rows.length) return '<p class="ma-muted">Your duels will show up here.</p>';
    return '<ul class="ma-list">' + rows.map(function (m) {
      var when = new Date(m.at);
      var label = (m.role === 'attack' ? 'You challenged ' : 'Challenged by ') + m.opponent + (m.isBot ? ' 🤖' : '');
      return '<li><span class="ma-tag ' + (m.won ? 'win' : 'lose') + '">' + (m.won ? 'WIN' : 'LOSE') + '</span>' +
        '<span class="ma-li-main">' + esc(label) + '<div class="ma-li-sub">' + esc(when.toLocaleDateString()) + '</div></span>' +
        '<button type="button" class="ma-btn ma-btn-ghost ma-btn-sm" data-replay="' + esc(m.id) + '" data-role="' + esc(m.role) + '">▶ Replay</button></li>';
    }).join('') + '</ul>';
  }

  function arenaWrap(onClose) {
    return battleShell({ onClose: onClose || renderDuelPanel });
  }

  function showQuiz(view) {
    state.arena = new QuizBattle(arenaWrap(), view, {
      onFinish: function (r) { if (r.practice) return; refreshQuestBadge(); },
      onAgain: view.practice ? function () { startPractice(renderDuelPanel); } : function () {
        renderDuelPanel().then(function () { if ($('maDuelBtn') && !$('maDuelBtn').disabled) $('maDuelBtn').click(); });
      },
      onDone: renderDuelPanel
    });
    state.arena.start();
  }

  function startDuel() {
    var btn = $('maDuelBtn');
    btn.disabled = true;
    btn.textContent = 'Looking for an opponent…';
    api('/battle/start', { method: 'POST' }).then(showQuiz).catch(function (e) {
      toast(e.message, true);
      renderDuelPanel();
    });
  }

  function replayDuel(id, role) {
    api('/duel/' + encodeURIComponent(id)).then(function (res) {
      state.arena = new DuelArena(arenaWrap(), res.battleLog, { meSide: role === 'defend' ? 'D' : 'A', onDone: renderDuelPanel });
      state.arena.start();
    }).catch(function (e) { toast(e.message, true); });
  }

  // ---------- Friends

  function placeLabel(ownerId, studentId, nameOf) {
    if (!ownerId) return '';
    if (WORLDS[ownerId]) return WORLDS[ownerId].icon + ' ' + WORLDS[ownerId].name;
    if (String(ownerId) === String(studentId)) return '🏠 Home';
    return '🚪 ' + (nameOf[ownerId] || 'a friend') + '\'s room';
  }

  /** Master: every Magic Academy class, who is online right now and where. */
  function renderDirectory() {
    var panel = $('maPanelFriends');
    panel.innerHTML = '<div class="ma-loading">Loading classes…</div>';
    api('/directory').then(function (d) {
      var nameOf = { MASTER: 'Mr. Park', MASTER_BROOKS: 'Ms. Brooks' };
      d.classes.forEach(function (c) { c.students.forEach(function (s) { nameOf[s.studentId] = s.name; }); });
      panel.innerHTML = '<div class="ma-card ma-master-summary"><b>🟢 ' + esc(d.online) + '</b> online now · ' +
        '<b>🏛️ ' + esc(d.plaza.length) + '</b> in the plaza' +
        '<button type="button" class="ma-btn ma-btn-sm" id="maDirPlaza">Go to Plaza</button></div>' +
        d.classes.map(function (c) {
          var on = c.students.filter(function (s) { return s.online; }).length;
          return '<details class="ma-card ma-dir-class"' + (on || d.classes.length <= 4 ? ' open' : '') + '><summary><b>' + esc(c.name) + '</b>' +
            '<span class="ma-li-sub">' + esc(c.students.length) + ' students' + (on ? ' · 🟢 ' + on + ' online' : '') + '</span></summary>' +
            '<ul class="ma-list">' + c.students.map(function (s) {
              return '<li><span class="ma-friend-av">' + MH.heroHtml({ character: s.characterId }, 'size-mini') + '</span>' +
                '<span class="ma-li-main"><b>' + (s.online ? '🟢 ' : '') + esc(s.name) + '</b><div class="ma-li-sub">' +
                (s.online ? placeLabel(s.online, s.studentId, nameOf) : (s.hasRoom ? 'In their room' : 'No room yet')) + '</div></span>' +
                '<button type="button" class="ma-btn ma-btn-ghost ma-btn-sm" data-log="' + esc(s.studentId) + '">📋</button>' +
                (s.hasRoom ? '<button type="button" class="ma-btn ma-btn-sm" data-visit="' + esc(s.studentId) + '">Visit</button>' : '') +
                (s.online && s.online !== s.studentId ? '<button type="button" class="ma-btn ma-btn-gold ma-btn-sm" data-visit="' + esc(s.online) + '">Join</button>' : '') +
                '</li>';
            }).join('') + '</ul></details>';
        }).join('');
      $('maDirPlaza').onclick = function () { visitRoom(PLAZA); };
      panel.querySelectorAll('[data-visit]').forEach(function (b) {
        b.onclick = function () { visitRoom(b.getAttribute('data-visit')); };
      });
      panel.querySelectorAll('[data-log]').forEach(function (b) {
        b.onclick = function () { openStudentLog(b.getAttribute('data-log')); };
      });
    }).catch(function (e) { panel.innerHTML = '<div class="ma-card"><p class="ma-muted">' + esc(e.message) + '</p></div>'; });
  }

  // ---------- Master logs

  var logState = { classId: 'all', days: 7, sort: 'playSeconds', view: 'students' };

  function fmtDur(sec) {
    sec = Math.round(Number(sec) || 0);
    if (!sec) return '—';
    var h = Math.floor(sec / 3600);
    var m = Math.round((sec % 3600) / 60);
    return h ? h + 'h ' + m + 'm' : (m || 1) + 'm';
  }

  function fmtWhen(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function renderLogsPanel() {
    var panel = $('maPanelLogs');
    panel.innerHTML = '<div class="ma-loading">Loading logs…</div>';
    Promise.all([
      logState.classes ? Promise.resolve(null) : api('/directory'),
      logState.view === 'chat' ? api('/chat?limit=150' + (logState.blockedOnly ? '&blocked=1' : ''))
        : logState.view === 'errors' ? api('/errors')
        : api('/logs?classId=' + encodeURIComponent(logState.view === 'classes' ? 'all' : logState.classId) + '&days=' + logState.days)
    ]).then(function (res) {
      if (res[0]) logState.classes = res[0].classes.map(function (c) { return { id: c.classId, name: c.name }; });
      var v = logState.view;
      var daysSel = '<select id="maLogDays">' + [1, 7, 30, 90].map(function (n) {
        return '<option value="' + n + '"' + (n === logState.days ? ' selected' : '') + '>' + (n === 1 ? 'Today (24h)' : 'Last ' + n + ' days') + '</option>';
      }).join('') + '</select>';
      var head = '<div class="ma-card ma-log-controls">' +
        '<div class="ma-seg">' + [['students', '👥 Students'], ['classes', '🏫 Classes'], ['chat', '💬 Chat feed'], ['errors', '⚠️ Errors']].map(function (b) {
          return '<button type="button" data-view="' + b[0] + '" class="' + (v === b[0] ? 'is-on' : '') + '">' + b[1] + '</button>';
        }).join('') + '</div>' +
        (v === 'students'
          ? '<select id="maLogClass"><option value="all">All classes</option>' + logState.classes.map(function (c) {
              return '<option value="' + esc(c.id) + '"' + (c.id === logState.classId ? ' selected' : '') + '>' + esc(c.name) + '</option>';
            }).join('') + '</select>' + daysSel
          : v === 'classes' ? daysSel
          : v === 'chat' ? '<label class="ma-log-check"><input type="checkbox" id="maLogBlocked"' + (logState.blockedOnly ? ' checked' : '') + '> 🚫 Blocked only</label>'
          : '') +
        '</div>';
      panel.innerHTML = head + (v === 'chat' ? chatFeedHtml(res[1]) : v === 'errors' ? errorsHtml(res[1]) : v === 'classes' ? classTableHtml(res[1]) : logTableHtml(res[1]));
      panel.querySelectorAll('[data-class]').forEach(function (tr) {
        tr.onclick = function () { logState.classId = tr.getAttribute('data-class'); logState.view = 'students'; renderLogsPanel(); };
      });
      panel.querySelectorAll('[data-view]').forEach(function (b) {
        b.onclick = function () { logState.view = b.getAttribute('data-view'); renderLogsPanel(); };
      });
      if ($('maLogClass')) $('maLogClass').onchange = function () { logState.classId = this.value; renderLogsPanel(); };
      if ($('maLogDays')) $('maLogDays').onchange = function () { logState.days = Number(this.value); renderLogsPanel(); };
      if ($('maLogBlocked')) $('maLogBlocked').onchange = function () { logState.blockedOnly = this.checked; renderLogsPanel(); };
      panel.querySelectorAll('[data-sort]').forEach(function (th) {
        th.onclick = function () { logState.sort = th.getAttribute('data-sort'); renderLogsPanel(); };
      });
      panel.querySelectorAll('[data-log]').forEach(function (tr) {
        tr.onclick = function () { openStudentLog(tr.getAttribute('data-log')); };
      });
    }).catch(function (e) { panel.innerHTML = '<div class="ma-card"><p class="ma-muted">' + esc(e.message) + '</p></div>'; });
  }

  function logTableHtml(d) {
    var rows = (d.students || []).slice().sort(function (a, b) {
      var k = logState.sort;
      if (k === 'name') return String(a.name).localeCompare(String(b.name));
      return (Number(b[k]) || 0) - (Number(a[k]) || 0) ||
        (b.playSeconds + b.duels * 60 + b.spent) - (a.playSeconds + a.duels * 60 + a.spent);
    });
    var t = d.totals || {};
    var cols = [
      ['name', 'Student'], ['playSeconds', '⏱️ Play'], ['sessions', 'Visits'], ['duels', '🪄 Duels'],
      ['quizzes', '🎤 Quiz'], ['fduels', '⚔️ Friendly'],
      ['spent', '💵 Spent'], ['purchases', '🛍️ Buys'], ['chats', '💬 Chats'], ['pets', '🐾 Pets']
    ];
    return '<div class="ma-card ma-log-totals">' +
      '<span>👥 <b>' + esc(t.players || 0) + '</b> played</span>' +
      '<span>⏱️ <b>' + fmtDur(t.playSeconds) + '</b></span>' +
      '<span>🪄 <b>' + esc(t.duels || 0) + '</b> duels</span>' +
      '<span>🎤 <b>' + esc(t.quizPlays || 0) + '</b> quiz plays</span>' +
      '<span>⚔️ <b>' + esc(t.fduels || 0) + '</b> friendly</span>' +
      '<span>💵 <b>$' + esc(Math.round((t.spent || 0) * 10) / 10) + '</b> spent</span>' +
      '<span>💬 <b>' + esc(t.chats || 0) + '</b>' + (t.blockedChats ? ' <em class="ma-bad">(🚫 ' + esc(t.blockedChats) + ')</em>' : '') + '</span></div>' +
      '<div class="ma-card ma-log-wrap"><table class="ma-log-table"><thead><tr>' + cols.map(function (c) {
        return '<th data-sort="' + c[0] + '" class="' + (logState.sort === c[0] ? 'is-sorted' : '') + '">' + c[1] + '</th>';
      }).join('') + '<th>Last played</th></tr></thead><tbody>' + (rows.length ? rows.map(function (r) {
        return '<tr data-log="' + esc(r.studentId) + '">' +
          '<td><b>' + (r.online ? '🟢 ' : '') + esc(r.name) + '</b>' + (logState.classId === 'all' ? '<small>' + esc(r.className) + '</small>' : '') + '</td>' +
          '<td>' + fmtDur(r.playSeconds) + '</td>' +
          '<td>' + esc(r.sessions || '—') + '</td>' +
          '<td>' + (r.duels ? esc(r.duels) + ' <small>(' + esc(r.duelWins) + 'W)</small>' : '—') + '</td>' +
          '<td>' + (r.quizzes ? esc(r.quizzes) + ' <small>(' + pct(r.quizCorrect, r.quizTotal) + ')</small>' : '—') + '</td>' +
          '<td>' + (r.fduels ? esc(r.fduels) + ' <small>(' + esc(r.fduelWins) + 'W)</small>' : '—') + '</td>' +
          '<td>' + (r.spent ? '$' + esc(Math.round(r.spent * 10) / 10) : '—') + '</td>' +
          '<td>' + esc(r.purchases || '—') + '</td>' +
          '<td>' + (r.chats ? esc(r.chats) : '—') + (r.blockedChats ? ' <em class="ma-bad">🚫' + esc(r.blockedChats) + '</em>' : '') + '</td>' +
          '<td>' + esc(r.pets) + (r.eggs ? ' <small>+' + esc(r.eggs) + '🥚</small>' : '') + '</td>' +
          '<td><small>' + fmtWhen(r.lastPlayed) + '</small></td></tr>';
      }).join('') : '<tr><td colspan="11" class="ma-muted">No students.</td></tr>') + '</tbody></table></div>' +
      '<p class="ma-muted ma-log-note">Play time is counted while the game is open on screen. 🎤 Quiz = plaza quiz shows joined (% correct); ⚔️ Friendly = friendly duels. Tap a student for details.</p>';
  }

  function pct(a, b) { return b ? Math.round((a / b) * 100) + '%' : '—'; }

  function classTableHtml(d) {
    var by = {};
    (d.students || []).forEach(function (r) {
      var c = by[r.classId] || (by[r.classId] = { classId: r.classId, name: r.className || r.classId, students: 0, players: 0, playSeconds: 0,
        duels: 0, quizzes: 0, quizCorrect: 0, quizTotal: 0, fduels: 0, chats: 0, blockedChats: 0, spent: 0, online: 0 });
      c.students += 1;
      if (r.sessions) c.players += 1;
      if (r.online) c.online += 1;
      ['playSeconds', 'duels', 'quizzes', 'quizCorrect', 'quizTotal', 'fduels', 'chats', 'blockedChats', 'spent'].forEach(function (k) { c[k] += Number(r[k]) || 0; });
    });
    var list = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return b.playSeconds - a.playSeconds; });
    return '<div class="ma-card ma-log-wrap"><table class="ma-log-table"><thead><tr><th>Class</th><th>👥 Played</th><th>⏱️ Play</th><th>⏱️ Avg / player</th>' +
      '<th>🪄 Duels</th><th>🎤 Quiz</th><th>⚔️ Friendly</th><th>💬 Chats</th><th>💵 Spent</th></tr></thead><tbody>' +
      (list.length ? list.map(function (c) {
        return '<tr data-class="' + esc(c.classId) + '"><td><b>' + (c.online ? '🟢 ' : '') + esc(c.name) + '</b></td>' +
          '<td>' + esc(c.players) + ' / ' + esc(c.students) + '</td>' +
          '<td>' + fmtDur(c.playSeconds) + '</td>' +
          '<td>' + fmtDur(c.players ? c.playSeconds / c.players : 0) + '</td>' +
          '<td>' + esc(c.duels || '—') + '</td>' +
          '<td>' + (c.quizzes ? esc(c.quizzes) + ' <small>(' + pct(c.quizCorrect, c.quizTotal) + ')</small>' : '—') + '</td>' +
          '<td>' + esc(c.fduels || '—') + '</td>' +
          '<td>' + (c.chats ? esc(c.chats) : '—') + (c.blockedChats ? ' <em class="ma-bad">🚫' + esc(c.blockedChats) + '</em>' : '') + '</td>' +
          '<td>' + (c.spent ? '$' + esc(Math.round(c.spent * 10) / 10) : '—') + '</td></tr>';
      }).join('') : '<tr><td colspan="9" class="ma-muted">No classes.</td></tr>') + '</tbody></table></div>' +
      '<p class="ma-muted ma-log-note">Tap a class to see its students.</p>';
  }

  function errorsHtml(d) {
    var list = d.errors || [];
    return '<div class="ma-card"><ul class="ma-chat-feed ma-err-feed">' + (list.length ? list.map(function (e) {
      return '<li><small>' + fmtWhen(e.at) + ' · ' + esc(e.where) + '</small><div><b class="ma-bad">' + esc(e.message) + '</b></div>' +
        (e.stack ? '<details><summary>Details</summary><pre>' + esc(e.stack) + '</pre></details>' : '') + '</li>';
    }).join('') : '<li class="ma-muted">✅ No server errors since the last deploy.</li>') + '</ul></div>';
  }

  function chatFeedHtml(d) {
    var list = d.messages || [];
    return '<div class="ma-card"><ul class="ma-chat-feed">' + (list.length ? list.map(function (m) {
      return '<li class="' + (m.blocked ? 'is-blocked' : '') + '"><small>' + fmtWhen(m.at) + ' · ' + esc(m.room) + '</small>' +
        '<div><b data-log="' + esc(m.studentId) + '">' + esc(m.name) + '</b> ' + esc(m.text) +
        (m.blocked ? ' <em class="ma-bad">🚫 ' + esc(m.reason || 'blocked') + '</em>' : '') + '</div></li>';
    }).join('') : '<li class="ma-muted">No chat yet.</li>') + '</ul></div>';
  }

  function openStudentLog(studentId) {
    openModal('<div class="ma-loading">Loading…</div>');
    api('/logs/student/' + encodeURIComponent(studentId) + '?days=30').then(function (d) {
      var p = d.profile;
      var section = function (title, body) { return '<h3 class="ma-log-h">' + title + '</h3>' + body; };
      var empty = '<p class="ma-muted">Nothing yet.</p>';
      openModal('<div class="ma-student-log"><h2>📋 ' + esc(d.name) + '</h2>' +
        '<p class="ma-muted">Last ' + esc(d.days) + ' days' + (p ? ' · ' + esc(p.wins) + 'W ' + esc(p.losses) + 'L' : ' · no room yet') + '</p>' +
        '<div class="ma-log-totals"><span>⏱️ <b>' + fmtDur(d.playSeconds) + '</b></span><span>🪄 <b>' + esc(d.matches.length) + '</b> duels</span>' +
        '<span>💵 <b>$' + esc(Math.round(d.spent * 10) / 10) + '</b></span><span>💬 <b>' + esc(d.chats.length) + '</b></span></div>' +
        section('⏱️ Play time by day', d.playByDay.length ? '<ul class="ma-log-list">' + d.playByDay.map(function (x) {
          return '<li><span>' + esc(x.day) + '</span><b>' + fmtDur(x.seconds) + '</b></li>';
        }).join('') + '</ul>' : empty) +
        section('🛍️ Purchases', d.purchases.length ? '<ul class="ma-log-list">' + d.purchases.map(function (x) {
          return '<li><span>' + fmtWhen(x.at) + ' · ' + esc(x.item) + '</span><b>$' + esc(x.amount) + '</b></li>';
        }).join('') + '</ul>' : empty) +
        section('🪄 Duels', d.matches.length ? '<ul class="ma-log-list">' + d.matches.map(function (x) {
          return '<li><span>' + fmtWhen(x.at) + ' · ' + (x.role === 'attack' ? '⚔️ vs ' : '🛡️ by ') + esc(x.opponent) + '</span>' +
            '<b class="' + (x.won ? 'ma-good' : 'ma-bad') + '">' + (x.won ? 'Win' : 'Loss') + '</b></li>';
        }).join('') + '</ul>' : empty) +
        section('💬 Chats', d.chats.length ? '<ul class="ma-chat-feed">' + d.chats.map(function (x) {
          return '<li class="' + (x.blocked ? 'is-blocked' : '') + '"><small>' + fmtWhen(x.at) + ' · ' + esc(x.room) + '</small><div>' + esc(x.text) +
            (x.blocked ? ' <em class="ma-bad">🚫 ' + esc(x.reason || 'blocked') + '</em>' : '') + '</div></li>';
        }).join('') + '</ul>' : empty) +
        section('🐾 Pets', d.pets.length ? '<ul class="ma-log-list">' + d.pets.map(function (x) {
          return '<li><span>' + (x.hatched ? '' : '🥚 ') + esc(x.nickname || x.species) + '</span><b>' + esc(x.hatched ? x.xp + ' XP' : 'egg') + '</b></li>';
        }).join('') + '</ul>' : empty) +
        '<div class="ma-modal-actions"><button type="button" class="ma-btn" id="maLogVisit">Visit room</button>' +
        '<button type="button" class="ma-btn ma-btn-ghost" data-close>Close</button></div></div>', function () {
        $('maLogVisit').onclick = function () { closeModal(); visitRoom(studentId); };
        if (!p) $('maLogVisit').disabled = true;
      });
    }).catch(function (e) {
      openModal('<p class="ma-muted">' + esc(e.message) + '</p><div class="ma-modal-actions"><button type="button" class="ma-btn" data-close>Close</button></div>');
    });
  }

  function renderFriendsPanel() {
    if (MASTER) return renderDirectory();
    var panel = $('maPanelFriends');
    panel.innerHTML = '<div class="ma-loading">Finding classmates…</div>';
    Promise.all([api('/classmates'), api('/friends').catch(function () { return { friends: [], incoming: [] }; })]).then(function (both) {
      var res = both[0];
      var fr = both[1] || { friends: [], incoming: [] };
      var list = res.classmates || [];
      var friendCard = function (c, extra) {
        var join = c.online && c.at && c.at !== c.studentId;
        return '<li><span class="ma-friend-av">' + MH.heroHtml({ character: c.characterId }, 'size-mini') + '</span>' +
          '<span class="ma-li-main"><b>' + (c.online ? '🟢 ' : '') + esc(c.name) + '</b><div class="ma-li-sub">' +
          (c.online ? placeLabel(c.at, c.studentId, {}) : 'Friend') + '</div></span>' + extra +
          (c.hasRoom ? '<button type="button" class="ma-btn ma-btn-sm" data-visit="' + esc(c.studentId) + '">Visit</button>' : '') +
          (join ? '<button type="button" class="ma-btn ma-btn-gold ma-btn-sm" data-visit="' + esc(c.at) + '">Join</button>' : '') + '</li>';
      };
      var incoming = (fr.incoming || []).map(function (c) {
        return friendCard(c, '<button type="button" class="ma-btn ma-btn-gold ma-btn-sm" data-accept="' + esc(c.studentId) + '">Accept</button>');
      }).join('');
      var added = (fr.friends || []).map(function (c) { return friendCard(c, ''); }).join('');
      panel.innerHTML = (incoming || added ? '<div class="ma-card"><h2>🤝 Friends</h2>' +
        (incoming ? '<p class="ma-muted">Someone you met wants to be friends.</p><ul class="ma-list">' + incoming + '</ul>' : '') +
        (added ? '<ul class="ma-list">' + added + '</ul>' : '') +
        '<p class="ma-muted">Meet someone from another class in the plaza, then tap them to add a friend.</p></div>' : '') +
        '<div class="ma-card"><h2>🏡 Visit a classmate</h2>' +
        (list.length ? '<ul class="ma-list">' + list.map(function (c) {
          var join = c.online && c.at && c.at !== c.studentId;
          return '<li><span class="ma-friend-av">' + MH.heroHtml({ character: c.characterId }, 'size-mini') + '</span>' +
            '<span class="ma-li-main"><b>' + (c.online ? '🟢 ' : '') + esc(c.name) + '</b><div class="ma-li-sub">' +
            (c.online ? placeLabel(c.at, c.studentId, {}) : (c.teacher ? '👑 Teacher\'s room' : c.hasRoom ? '🏡 Room open' : 'Hasn\'t opened their room yet')) + '</div></span>' +
            (c.hasRoom ? '<button type="button" class="ma-btn ma-btn-sm" data-visit="' + esc(c.studentId) + '">Visit</button>' : '') +
            (join ? '<button type="button" class="ma-btn ma-btn-gold ma-btn-sm" data-visit="' + esc(c.at) + '">Join</button>' : '') + '</li>';
        }).join('') + '</ul>' : '<p class="ma-muted">No classmates found.</p>') + '</div>';
      panel.querySelectorAll('[data-visit]').forEach(function (b) {
        b.onclick = function () { visitRoom(b.getAttribute('data-visit')); };
      });
      panel.querySelectorAll('[data-accept]').forEach(function (b) {
        b.onclick = function () {
          b.disabled = true;
          api('/friends/' + encodeURIComponent(b.getAttribute('data-accept')) + '/reply', { method: 'POST', body: { accept: true } })
            .then(function () { toast('You are friends now! 🤝'); renderFriendsPanel(); })
            .catch(function (err) { toast(err.message, true); b.disabled = false; });
        };
      });
    }).catch(function (e) { panel.innerHTML = '<div class="ma-card"><p class="ma-muted">' + esc(e.message) + '</p></div>'; });
  }

  function visitRoom(studentId) {
    state.visit = studentId;
    state.editPieces = null;
    state.dirty = false;
    switchTab('room');
  }

  function randomVisit(tries) {
    tries = tries || 0;
    api('/visit/random').then(function (res) {
      if (!res || !res.studentId) { toast('No other rooms to visit yet.'); return; }
      if (String(res.studentId) === String(state.visit) && tries < 4) return randomVisit(tries + 1);
      visitRoom(res.studentId);
    }).catch(function (e) { toast(e.message, true); });
  }

  /** My avatar for whichever room is shown; keeps my spot when the same room re-renders. */
  function myWalker(stage, grid, ownerId) {
    var prev = live.me && live.ownerId === String(ownerId) ? { x: live.me.x, y: live.me.y } : null;
    var w = new MH.RoomWalker(stage, grid, lookOf(state.me), { interactive: true, mine: true, name: state.me.name, title: state.me.title, start: prev });
    state.walker = w;
    return w;
  }

  function goHome() {
    state.visit = null;
    renderRoomPanel();
  }

  function renderVisit(studentId, quiet) {
    var panel = $('maPanelRoom');
    setEditing(false);
    $('maApp').classList.add('is-visiting');
    var world = WORLDS[studentId] || null;
    var plaza = studentId === PLAZA;
    $('maApp').classList.toggle('is-plaza', plaza);
    $('maApp').classList.toggle('is-park', !!world && !plaza);
    // Trail pins load alongside the map; from the plaza, warm all three parks so the next hop is instant.
    if (plaza) prefetchWorldTrails(); else if (world) fetchWorldTrail(studentId);
    if (!quiet) setBanner('<div class="ma-banner-title">' + (world ? 'Walking to ' + world.name + '…' : 'Knocking on the door…') + '</div>');
    api(plaza ? '/plaza' : (world ? '/world/' + encodeURIComponent(studentId) : '/room/' + encodeURIComponent(studentId))).then(function (r) {
      if (state.visit !== studentId) return;
      var sky = skyUrl(studentId);
      if (sky) r.room = { id: studentId, imageUrl: sky };
      setSceneBg(r.room && r.room.imageUrl);
      watchWorldSky(sky ? studentId : null);
      panel.innerHTML = '<div class="ma-room-stage" id="maVisitStage"></div>';
      var homeBtn = '<button type="button" class="ma-btn ma-btn-gold ma-btn-sm ma-home-btn" id="maGoHome"><i class="fa-solid fa-house"></i> Home</button>';
      if (world) setBanner('<div class="ma-banner-title">' + world.icon + ' ' + esc(world.name) + (sky ? ' <small>' + SKY_ICON[plazaPhase()] + '</small>' : '') + '</div><div class="ma-room-stats"><span>' +
        (plaza ? 'Everyone meets here — tap a glowing spot to explore! 🗺️' : 'Walk around · tap glowing spots to adventure! 🗺️') + '</span></div>' + homeBtn);
      else setBanner('<div class="ma-banner-title">' + esc(r.name) + '\'s Room</div>' +
        roomStatsHtml(r.score, r.likes, (r.isMine || MASTER ? '' :
          '<button type="button" class="ma-btn ma-btn-sm ma-like-btn' + (r.likes.likedToday ? ' is-liked' : '') + '" id="maLikeBtn"' +
          (r.likes.likedToday ? ' disabled' : '') + '>' + (r.likes.likedToday ? '❤️ Liked' : '🤍 Like') + '</button>') + guestbookBtnHtml()) + homeBtn);
      if (!world) bindGuestbookBtn(r.studentId, r.name, !!r.isMine);
      if ($('maLikeBtn')) {
        $('maLikeBtn').onclick = function () {
          var b = $('maLikeBtn');
          b.disabled = true;
          api('/room/' + encodeURIComponent(studentId) + '/like', { method: 'POST' }).then(function (res) {
            b.classList.add('is-liked', 'pop');
            sfx('like');
            b.textContent = '❤️ Liked';
            $('maLikeCount').textContent = res.likes.total;
            if (!res.already) toast('You liked ' + r.name + '\'s room! ❤️' + (res.xp ? ' +' + res.xp + ' XP' : ''));
          }).catch(function (e) { toast(e.message, true); b.disabled = false; });
        };
      }
      var room = new RoomRenderer($('maVisitStage'), r.grid);
      var pieces = r.placed.map(function (p) {
        return { id: p.id, item: p.item, isPlaced: true, x: p.x, y: p.y, flipped: p.flipped, egg: p.egg || null, lightOff: !!p.lightOff };
      });
      var walker = myWalker($('maVisitStage'), r.grid, studentId);
      walker.setPieces(pieces);
      room.onRendered = function () {
        paintPortals($('maVisitStage'), studentId);
        if (world) paintExplore($('maVisitStage'), studentId);
        walker.attach();
        if (live.me !== walker) liveJoin(studentId, $('maVisitStage'), r.grid, pieces, walker);
      };
      room.onTap = function (e, cell) { roomTap(e, cell, walker, room, r); };
      room.show(r.room && r.room.imageUrl, pieces, null);
      $('maGoHome').onclick = goHome;
    }).catch(function (e) { toast(e.message, true); goHome(); });
  }

  // ---------- Plaza sky: follows the real time in Seoul, with sunrise / sunset moving through the seasons

  var SEOUL = { lat: 37.5665, lon: 126.978, utcOffset: 9 };
  var SKY_ICON = { dawn: '🌄', day: '☀️', sunset: '🌇', night: '🌙' };
  var PLAZA_SKY = {
    dawn: { img: '/img/magic/plaza_dawn.webp', icon: '🌄' },
    day: { img: '/img/magic/plaza_day.webp', icon: '☀️' },
    sunset: { img: '/img/magic/plaza.webp', icon: '🌇' },
    night: { img: '/img/magic/plaza_night.webp', icon: '🌙' }
  };
  var WORLD_SKY = {
    central: {
      dawn: '/img/magic/central_park_dawn.webp',
      day: '/img/magic/central_park.webp',
      sunset: '/img/magic/central_park_sunset.webp',
      night: '/img/magic/central_park_night.webp'
    },
    hadoji: {
      dawn: '/img/magic/hadoji_park.webp',
      day: '/img/magic/hadoji_park_day.webp',
      sunset: '/img/magic/hadoji_park_sunset.webp',
      night: '/img/magic/hadoji_park_night.webp'
    },
    mrpark: {
      dawn: '/img/magic/mrpark_class_dawn.webp',
      day: '/img/magic/mrpark_class.webp',
      sunset: '/img/magic/mrpark_class_sunset.webp',
      night: '/img/magic/mrpark_class_night.webp'
    }
  };

  /** NOAA sunrise / sunset for Seoul on the given Korean calendar day, in minutes after Korean midnight. */
  function seoulSun(kst) {
    var start = Date.UTC(kst.getUTCFullYear(), 0, 1);
    var dayOfYear = Math.floor((Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) - start) / 86400000);
    var g = 2 * Math.PI / 365 * dayOfYear;
    var eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    var decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) -
      0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    var lat = SEOUL.lat * Math.PI / 180;
    var ha = Math.acos(Math.cos(90.833 * Math.PI / 180) / (Math.cos(lat) * Math.cos(decl)) - Math.tan(lat) * Math.tan(decl)) * 180 / Math.PI;
    var tz = SEOUL.utcOffset * 60;
    return { rise: 720 - 4 * (SEOUL.lon + ha) - eq + tz, set: 720 - 4 * (SEOUL.lon - ha) - eq + tz };
  }

  function plazaPhase(now) {
    var kst = new Date((now || Date.now()) + SEOUL.utcOffset * 3600000);
    var m = kst.getUTCHours() * 60 + kst.getUTCMinutes();
    var sun = seoulSun(kst);
    if (m < sun.rise - 70 || m >= sun.set + 45) return 'night';
    if (m < sun.rise + 40) return 'dawn';
    if (m < sun.set - 60) return 'day';
    return 'sunset';
  }

  function paintPortals(stage, placeId) {
    if (!stage) return;
    stage.querySelectorAll('.ma-portal').forEach(function (n) { n.remove(); });
    (PORTALS[placeId] || []).forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'ma-portal ma-portal-' + p.side;
      b.innerHTML = '<i class="fa-solid ' + p.icon + '"></i><span>' + esc(p.label) + '</span>';
      b.onclick = function (e) {
        e.preventDefault();
        e.stopPropagation();
        visitRoom(p.to);
      };
      stage.appendChild(b);
    });
  }

  function skyUrl(placeId) {
    if (placeId === PLAZA) return PLAZA_SKY[plazaPhase()].img;
    var sky = WORLD_SKY[placeId];
    return sky ? sky[plazaPhase()] : null;
  }

  /** While standing in a shared place, swap the picture as soon as the time of day changes. */
  function watchWorldSky(placeId) {
    clearInterval(state.plazaSkyTimer);
    state.plazaSkyTimer = null;
    if (!placeId) return;
    var phase = plazaPhase();
    state.plazaSkyTimer = setInterval(function () {
      if (state.visit !== placeId) return watchWorldSky(null);
      var next = plazaPhase();
      if (next === phase) return;
      phase = next;
      sceneMusic();
      var url = skyUrl(placeId);
      var img = new Image();
      img.onload = function () {
        if (state.visit !== placeId) return;
        setSceneBg(url);
        var stage = $('maVisitStage');
        if (stage) stage.style.backgroundImage = 'url("' + url + '")';
        var small = document.querySelector('#maRoomBanner .ma-banner-title small');
        if (small) small.textContent = SKY_ICON[next];
      };
      img.src = url;
    }, 60000);
  }

  // ---------- Guestbook

  function guestbookSeenKey(ownerId) {
    return 'ma_gb_seen_' + ownerId;
  }

  function guestbookBtnHtml() {
    return '<button type="button" class="ma-btn ma-btn-sm ma-gb-btn" id="maGuestbookBtn">📖 Guestbook</button>';
  }

  function bindGuestbookBtn(ownerId, ownerName, mine) {
    var b = $('maGuestbookBtn');
    if (!b) return;
    b.onclick = function () { openGuestbook(ownerId, ownerName); };
    if (!mine) return;
    var since = null;
    try { since = localStorage.getItem(guestbookSeenKey(ownerId)); } catch (e) { /* ignore */ }
    api('/guestbook-new' + (since ? '?since=' + encodeURIComponent(since) : '')).then(function (r) {
      if (!r.count || $('maGuestbookBtn') !== b) return;
      b.innerHTML = '📖 Guestbook <span class="ma-gb-new">' + (r.count > 9 ? '9+' : r.count) + '</span>';
      b.classList.add('has-new');
    }).catch(function () { /* ignore */ });
  }

  function guestbookHtml(gb, ownerName, picked) {
    var list = gb.entries.length
      ? '<ul class="ma-gb-list">' + gb.entries.map(function (e) {
          return '<li class="ma-gb-entry' + (e.master ? ' is-master' : '') + '"><span class="ma-gb-sticker">' + esc(e.sticker) + '</span>' +
            '<span class="ma-li-main"><b>' + esc(e.name) + '</b>' + (e.note ? '<span class="ma-gb-note">' + esc(e.note) + '</span>' : '') + '</span>' +
            '<span class="ma-li-sub">' + esc(fmtWhen(e.at)) + '</span></li>';
        }).join('') + '</ul>'
      : '<p class="ma-muted" style="text-align:center">' + (gb.isMine ? 'No visitors yet — invite your friends over! 🏠' : 'Be the first to sign! ✍️') + '</p>';
    var form = gb.canSign
      ? '<div class="ma-gb-form"><div class="ma-gb-pick">' + gb.stickers.map(function (s) {
          return '<button type="button" class="ma-gb-stk' + (s === picked ? ' is-picked' : '') + '" data-stk="' + esc(s) + '">' + esc(s) + '</button>';
        }).join('') + '</div>' +
        '<input type="text" class="ma-ask-input" id="maGbNote" maxlength="' + esc(gb.noteMax) + '" placeholder="Say something nice (optional)" autocomplete="off">' +
        '<button type="button" class="ma-btn ma-btn-block ma-btn-gold" id="maGbSign"' + (picked ? '' : ' disabled') + '>✍️ Sign the guestbook</button>' +
        (MASTER ? '' : '<p class="ma-li-sub" style="text-align:center;margin:0.3rem 0 0">Your first 3 signatures each day give +3 XP!</p>') + '</div>'
      : (gb.isMine ? '' : '<p class="ma-gb-done">✅ You signed today — come back tomorrow!</p>');
    return '<h3>📖 ' + esc(gb.isMine ? 'My Guestbook' : ownerName + '\'s Guestbook') + '</h3>' + form + list +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" data-close="1">Close</button></div>';
  }

  function openGuestbook(ownerId, ownerName) {
    api('/guestbook/' + encodeURIComponent(ownerId)).then(function (gb) {
      if (gb.isMine) {
        try { localStorage.setItem(guestbookSeenKey(ownerId), new Date().toISOString()); } catch (e) { /* ignore */ }
        var b = $('maGuestbookBtn');
        if (b) { b.textContent = '📖 Guestbook'; b.classList.remove('has-new'); }
      }
      var picked = null;
      var draw = function () {
        var note = $('maGbNote') ? $('maGbNote').value : '';
        openModal(guestbookHtml(gb, ownerName, picked), function (card) {
          if ($('maGbNote')) $('maGbNote').value = note;
          card.querySelectorAll('[data-stk]').forEach(function (s) {
            s.onclick = function () { picked = s.getAttribute('data-stk'); draw(); };
          });
          if (!$('maGbSign')) return;
          $('maGbSign').onclick = function () {
            $('maGbSign').disabled = true;
            api('/guestbook/' + encodeURIComponent(ownerId), { method: 'POST', body: { sticker: picked, note: $('maGbNote').value } })
              .then(function (res) {
                gb = res;
                picked = null;
                toast('Signed! ' + (res.xp ? '+' + res.xp + ' XP ⭐' : '✨'));
                draw();
                if (live.me) live.me.emote('✍️');
              })
              .catch(function (e) { toast(e.message, true); if ($('maGbSign')) $('maGbSign').disabled = false; });
          };
        });
      };
      draw();
    }).catch(function (e) { toast(e.message, true); });
  }

  // ---------- Emotes

  var EMOTES = [
    { id: 'wave', icon: '👋' }, { id: 'heart', icon: '❤️' }, { id: 'laugh', icon: '😂' }, { id: 'wow', icon: '😮' },
    { id: 'dance', icon: '💃' }, { id: 'star', icon: '⭐' }, { id: 'think', icon: '🤔' }, { id: 'thumbs', icon: '👍' }
  ];

  function bindEmotes() {
    var tray = $('maEmoteTray');
    tray.innerHTML = EMOTES.map(function (e) {
      return '<button type="button" class="ma-emote" data-emote="' + e.id + '">' + e.icon + '</button>';
    }).join('');
    $('maEmoteBtn').onclick = function () { tray.classList.toggle('hidden'); };
    tray.querySelectorAll('[data-emote]').forEach(function (b) {
      b.onclick = function () {
        tray.classList.add('hidden');
        if (live.socket && live.connected && live.inRoom) live.socket.emit('game:emote', { emote: b.getAttribute('data-emote') });
      };
    });
  }

  function liveShowEmote(p) {
    var w = liveIsMe(p.studentId) ? live.me : live.walkers[p.studentId];
    if (w) w.emote(p.icon);
  }

  // ---------- Plaza Quiz Show

  var quiz = { state: null, idx: -1, picked: null, timer: 0, endsAt: 0, running: false };

  function quizHide() {
    clearInterval(quiz.timer);
    quiz.state = null;
    quiz.running = false;
    $('maQuizShow').classList.add('hidden');
    $('maQuizShow').innerHTML = '';
    paintQuizBtn();
    sceneMusic();
  }

  function paintQuizBtn() {
    var b = $('maEdgeQuiz');
    if (b) b.querySelector('span').textContent = quiz.running ? 'Stop' : 'Quiz';
  }

  function quizBoardHtml(rows, myId) {
    var medals = ['🥇', '🥈', '🥉'];
    return '<ol class="ma-qs-board">' + rows.map(function (r) {
      return '<li class="' + (r.studentId === myId ? 'is-me' : '') + '"><span>' + (medals[r.rank - 1] || r.rank) + '</span><b>' + esc(r.name) + '</b>' +
        '<span class="ma-qs-pts">' + esc(r.points) + '</span></li>';
    }).join('') + '</ol>';
  }

  function quizTick() {
    var bar = $('maQsBar');
    if (!bar) return clearInterval(quiz.timer);
    var left = Math.max(0, quiz.endsAt - Date.now());
    bar.style.width = (left / quiz.msTotal * 100) + '%';
    var s = $('maQsSec');
    if (s) s.textContent = Math.ceil(left / 1000);
    if (!quiz.picked && !MASTER) sfxCountdown(quiz, Math.ceil(left / 1000));
  }

  function quizShowState(p) {
    if (live.ownerId !== PLAZA || !p) return;
    var box = $('maQuizShow');
    var myId = state.me && state.me.studentId;
    if (p.phase === 'stopped') {
      toast(p.reason === 'restart' ? 'Magic Academy is updating — the quiz is paused. Ask your teacher to start again!' : 'The quiz was stopped.');
      return quizHide();
    }
    if (p.phase === 'progress') {
      if ($('maQsAnswered') && p.idx === quiz.idx) $('maQsAnswered').textContent = p.answered + ' answered';
      return;
    }
    quiz.state = p;
    quiz.running = p.phase !== 'done';
    paintQuizBtn();
    sceneMusic();
    if (p.phase === 'done' && myId && p.rewards && p.rewards[myId]) sfx('win');
    box.classList.remove('hidden');
    clearInterval(quiz.timer);
    if (p.phase === 'intro') {
      var modeTxt = p.mode === 'class' ? '🏫 Class vs class — your class average counts!' : (p.mode === 'redblue' ? '🔴🔵 Red vs Blue — you join a team with your first answer!' : '');
      box.innerHTML = '<div class="ma-qs-card ma-qs-intro"><div class="ma-qs-title">🎤 Quiz Show!</div>' +
        (p.label ? '<p class="ma-qs-label">📚 ' + esc(p.label) + '</p>' : '') +
        '<p>' + esc(p.total) + ' English questions · answer fast for more points!</p>' +
        (modeTxt ? '<p class="ma-qs-mode">' + modeTxt + '</p>' : '') + '<div class="ma-qs-go">Get ready…</div></div>';
      return;
    }
    if (p.phase === 'question') {
      if (quiz.idx !== p.idx) quiz.picked = null;
      quiz.idx = p.idx;
      quiz.msTotal = p.msTotal;
      quiz.endsAt = Date.now() + p.msLeft;
      box.innerHTML = '<div class="ma-qs-card"><div class="ma-qs-head"><span>Q' + (p.idx + 1) + ' / ' + esc(p.total) + '</span>' +
        '<span id="maQsAnswered"></span><span class="ma-qs-sec" id="maQsSec"></span></div>' +
        '<div class="ma-qs-timer"><span id="maQsBar"></span></div>' +
        '<div class="ma-qs-prompt">' + esc(p.prompt) + '</div>' +
        '<div class="ma-qs-choices">' + p.choices.map(function (c, i) {
          return '<button type="button" class="ma-qs-choice' + (quiz.picked === c ? ' is-picked' : '') + '" data-qi="' + i + '"' +
            (MASTER || quiz.picked ? ' disabled' : '') + '>' + esc(c) + '</button>';
        }).join('') + '</div>' +
        (MASTER ? '<div class="ma-qs-note">👑 You are hosting — students are answering!</div>' : '') + '</div>';
      box.querySelectorAll('[data-qi]').forEach(function (b) {
        b.onclick = function () {
          var choice = p.choices[Number(b.getAttribute('data-qi'))];
          quiz.picked = choice;
          box.querySelectorAll('[data-qi]').forEach(function (x) { x.disabled = true; });
          b.classList.add('is-picked');
          live.socket.emit('game:quiz:answer', { idx: p.idx, choice: choice }, function (res) {
            if (!res || !res.ok) toast((res && res.error) || 'Not counted.', true);
          });
        };
      });
      quizTick();
      quiz.timer = setInterval(quizTick, 200);
      return;
    }
    if (p.phase === 'reveal') {
      var mine = myId && p.gained ? p.gained[myId] : undefined;
      var verdict = MASTER ? p.right + ' / ' + p.answered + ' got it right'
        : (mine === undefined ? '⏰ No answer this time' : (mine > 0 ? '🎉 Correct! +' + mine : '❌ Not quite'));
      box.innerHTML = '<div class="ma-qs-card"><div class="ma-qs-head"><span>Q' + (p.idx + 1) + ' / ' + esc(p.total) + '</span></div>' +
        '<div class="ma-qs-prompt">' + esc(p.prompt) + '</div>' +
        '<div class="ma-qs-choices">' + p.choices.map(function (c) {
          return '<div class="ma-qs-choice' + (c === p.correct ? ' is-right' : (c === quiz.picked ? ' is-wrong' : '')) + '">' + esc(c) + '</div>';
        }).join('') + '</div>' +
        '<div class="ma-qs-verdict' + (mine > 0 ? ' is-good' : '') + '">' + verdict + '</div>' +
        quizTeamsHtml(p.teams, p.myTeams && p.myTeams[myId], null) + quizBoardHtml(p.board, myId) + '</div>';
      if (mine > 0 && live.me) live.me.emote('🎉');
      if (mine !== undefined && !MASTER) sfx(mine > 0 ? 'correct' : 'wrong');
      return;
    }
    if (p.phase === 'done') {
      var xp = myId && p.rewards ? p.rewards[myId] : 0;
      var myTeam = p.myTeams && p.myTeams[myId];
      var topT = p.topTeam && (p.teams || []).find(function (t) { return t.key === p.topTeam; });
      box.innerHTML = '<div class="ma-qs-card ma-qs-done"><div class="ma-qs-title">🏆 Final Results</div>' +
        (topT ? '<div class="ma-qs-verdict is-good">' + topT.icon + ' ' + esc(topT.name) + ' wins!' + (myTeam === p.topTeam && !MASTER ? ' (+' + esc(p.teamXp) + ' team XP)' : '') + '</div>' : '') +
        quizTeamsHtml(p.teams, myTeam, p.topTeam) +
        quizBoardHtml(p.board, myId) +
        (MASTER ? '<div class="ma-qs-verdict">' + esc(p.players) + ' players took part</div>'
          : '<div class="ma-qs-verdict' + (xp ? ' is-good' : '') + '">' + (xp ? '⭐ You earned +' + xp + ' XP!' : 'Answer right next time to earn XP!') + '</div>') +
        '<button type="button" class="ma-btn ma-btn-sm ma-btn-ghost" id="maQsClose">Close</button></div>';
      $('maQsClose').onclick = quizHide;
      if (xp && live.me) live.me.emote('🏆');
    }
  }

  function openQuizHost() {
    if (quiz.running) {
      return askConfirm('Stop the quiz for everyone?', 'Stop quiz', function () {
        live.socket.emit('game:quiz:stop', {}, function () { quizHide(); });
      });
    }
    if (live.ownerId !== PLAZA || !live.inRoom) return toast('Go to the plaza first!', true);
    (logState.classes ? Promise.resolve(null) : api('/directory').catch(function () { return null; })).then(function (dir) {
      if (dir) logState.classes = dir.classes.map(function (c) { return { id: c.classId, name: c.name }; });
      quizHostForm(logState.classes || []);
    });
  }

  var QS_TIERS = ['Rookie', 'Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Emerald', 'Diamond', 'Ascendant', 'Master', 'Grandmaster', 'Legend'];
  var qsPrefs = { source: 'grade', grade: 3, classId: '', words: '', count: 8, mode: 'solo' };

  function quizHostForm(classes) {
    var p = qsPrefs;
    var opt = function (v, label, cur) { return '<option value="' + esc(v) + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + esc(label) + '</option>'; };
    openModal('<h3>🎤 Host a Quiz Show</h3><p class="ma-muted" style="text-align:center;margin-top:0">Everyone in the plaza plays together. Top 3 earn 30 / 20 / 15 XP, everyone with a right answer earns 5 XP' +
      ' (+10 for the winning team in team mode).</p>' +
      '<div class="ma-qs-form">' +
      '<label>Words from<select id="maQsSource">' + opt('grade', '📚 A word level', p.source) + opt('class', '🏫 What a class studied lately', p.source) +
        opt('custom', '✏️ My own word list', p.source) + '</select></label>' +
      '<label id="maQsClassRow">Class<select id="maQsClass">' + classes.map(function (c) { return opt(c.id, c.name, p.classId); }).join('') + '</select></label>' +
      '<label id="maQsGradeRow"><span id="maQsGradeLbl">Word level</span><select id="maQsGrade">' + QS_TIERS.map(function (t, i) {
        return opt(i + 1, 'Lv ' + (i + 1) + ' · ' + t, p.grade);
      }).join('') + '</select></label>' +
      '<label id="maQsWordsRow" class="ma-qs-wide">Words (comma or one per line)<textarea id="maQsWords" rows="3" placeholder="brave, journey, ancient, ...">' + esc(p.words) + '</textarea></label>' +
      '<label>Questions<select id="maQsCount">' + [5, 8, 10, 15].map(function (n) { return opt(n, n, p.count); }).join('') + '</select></label>' +
      '<label>Mode<select id="maQsMode">' + opt('solo', '👤 Everyone for themselves', p.mode) + opt('class', '🏫 Class vs class', p.mode) +
        opt('redblue', '🔴🔵 Red vs Blue', p.mode) + '</select></label>' +
      '</div>' +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" data-close="1">Cancel</button>' +
      '<button type="button" class="ma-btn ma-btn-gold" id="maQsStart">Start! 🎤</button></div>', function () {
      var sync = function () {
        var src = $('maQsSource').value;
        $('maQsClassRow').style.display = src === 'class' ? '' : 'none';
        $('maQsWordsRow').style.display = src === 'custom' ? '' : 'none';
        $('maQsGradeLbl').textContent = src === 'grade' ? 'Word level' : 'Wrong answers from';
      };
      $('maQsSource').onchange = sync;
      sync();
      $('maQsStart').onclick = function () {
        qsPrefs = {
          source: $('maQsSource').value, grade: Number($('maQsGrade').value), classId: $('maQsClass').value || '',
          words: $('maQsWords').value, count: Number($('maQsCount').value), mode: $('maQsMode').value
        };
        $('maQsStart').disabled = true;
        live.socket.emit('game:quiz:start', qsPrefs, function (res) {
          if (!res || !res.ok) { toast((res && res.error) || 'Could not start.', true); $('maQsStart').disabled = false; return; }
          closeModal();
          if (res.missing) toast(res.missing + ' word(s) were not in the word bank and were skipped.');
          if (state.ghost) setGhost(false);
        });
      };
    });
  }

  function quizTeamsHtml(teams, myTeam, topTeam) {
    if (!teams || !teams.length) return '';
    return '<div class="ma-qs-teams">' + teams.map(function (t) {
      return '<div class="ma-qs-team' + (t.key === myTeam ? ' is-me' : '') + (t.key === topTeam ? ' is-top' : '') + '">' +
        '<span>' + (t.key === topTeam ? '👑 ' : '') + t.icon + ' ' + esc(t.name) + '</span>' +
        '<b>' + esc(t.points) + '</b><small>' + esc(t.players) + ' player' + (t.players === 1 ? '' : 's') + ' · avg</small></div>';
    }).join('') + '</div>';
  }

  // ---------- Friendly duels (challenge someone standing in the same room)

  var fd = { duelId: null, picked: null, skill: null, heard: null, idx: -1, timer: 0, endsAt: 0, msTotal: 1, inviteTimer: 0, waiting: null };

  function openPlayerCard(sid) {
    var m = live.members[sid];
    if (!m || !m.avatar) return;
    var them = m.avatar;
    var canDuel = !fd.duelId && String(sid) !== String(state.me && state.me.studentId);
    var canFriend = !MASTER && !them.master && !!WORLDS[live.ownerId];
    openModal('<div class="ma-pc"><div class="ma-pc-hero">' + MH.heroHtml(lookOf(them), '') + '</div>' +
      '<h3>' + esc(them.name) + '</h3>' + titleTagHtml(them.title) +
      (canDuel ? '<div class="ma-pc-record" id="maPcRecord"></div><p class="ma-muted ma-pc-note">Same questions, same time — a right answer lets you pick a spell. Basic is free, ⚡3 is a power spell, ⚡6 is your ultimate. Your first ' +
        '3 friendly duels each day earn XP. Best of 3 = first to win 2 games.</p>' : '') + '</div>' +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" id="maPcWave">👋 Wave</button>' +
      (canFriend ? '<button type="button" class="ma-btn" id="maPcFriend">➕ Add friend</button>' : '') +
      (canDuel ? '<button type="button" class="ma-btn ma-btn-gold" data-bo="1">⚔️ Duel!</button><button type="button" class="ma-btn ma-btn-gold" data-bo="3">🏅 Best of 3</button>' : '') +
      '</div>', function () {
      $('maPcWave').onclick = function () {
        closeModal();
        if (live.socket && live.connected && live.inRoom) live.socket.emit('game:emote', { emote: 'wave' });
      };
      if (canFriend) bindFriendButton(sid, them.name);
      if (canDuel) {
        api('/duels/friendly?vs=' + encodeURIComponent(sid)).then(function (h) {
          var box = $('maPcRecord');
          if (!box) return;
          var r = h.vs || { w: 0, l: 0, d: 0 };
          box.innerHTML = (r.w + r.l + r.d ? '⚔️ You vs ' + esc(them.name) + ': <b>' + r.w + 'W ' + r.l + 'L' + (r.d ? ' ' + r.d + 'D' : '') + '</b>' : '⚔️ First duel with ' + esc(them.name) + '!') +
            ' · <button type="button" class="ma-link" id="maPcHist">📜 My duels</button>';
          $('maPcHist').onclick = function () { fdHistoryModal(h); };
        }).catch(function () {});
      }
      document.querySelectorAll('[data-bo]').forEach(function (btn) {
        btn.onclick = function () {
          document.querySelectorAll('[data-bo]').forEach(function (x) { x.disabled = true; });
          var bo = Number(btn.getAttribute('data-bo'));
          live.socket.emit('game:duel:invite', { to: sid, bestOf: bo }, function (res) {
            closeModal();
            if (!res || !res.ok) return toast((res && res.error) || 'Could not send the challenge.', true);
            fd.waiting = res.inviteId;
            toast((bo === 3 ? '🏅 Best-of-3 challenge' : '⚔️ Challenge') + ' sent to ' + them.name + '!');
          });
        };
      });
    });
  }

  function fdHistoryModal(h) {
    var r = h.record;
    openModal('<h3>📜 My friendly duels</h3><p class="ma-muted" style="text-align:center;margin-top:0">All time: <b>' + r.w + 'W ' + r.l + 'L ' + r.d + 'D</b></p>' +
      '<ul class="ma-fd-hist">' + (h.recent.length ? h.recent.map(function (x) {
        var res = x.won === true ? '<b class="is-good">WIN</b>' : (x.won === false ? '<b class="is-bad">LOSS</b>' : '<b>DRAW</b>');
        return '<li>' + res + '<span>vs ' + esc(x.vsName) + (x.bestOf === 3 ? ' · 🏅 ' + esc(x.score) : '') + (x.forfeit ? ' · gave up' : '') + '</span>' +
          '<small>' + esc(x.correct) + '/' + esc(x.total) + ' right · ' + fmtWhen(x.at) + '</small></li>';
      }).join('') : '<li class="ma-muted">No friendly duels yet — tap a friend in a room to challenge them!</li>') + '</ul>' +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" data-close="1">Close</button></div>');
  }

  // Spectators: who is dueling in this room, with cheer buttons.
  var fdLive = {};
  var FD_CHEERS = ['📣', '👏', '🔥', '💪', '⭐', '❤️'];

  function fdLiveSet(p) {
    if (!p || !p.duelId) return;
    if (p.ended) delete fdLive[p.duelId]; else fdLive[p.duelId] = p;
    fdLivePaint();
  }

  function fdLivePaint() {
    var bar = $('maDuelLive');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'maDuelLive';
      bar.className = 'ma-fd-live hidden';
      document.body.appendChild(bar);
    }
    var myId = state.me && state.me.studentId;
    var list = Object.keys(fdLive).map(function (k) { return fdLive[k]; }).filter(function (d) {
      return !d.players.some(function (p) { return p.studentId === myId; });
    });
    if (!list.length || !live.inRoom) { bar.classList.add('hidden'); bar.innerHTML = ''; return; }
    var d = list[0];
    var pick = bar.getAttribute('data-for');
    if (!d.players.some(function (p) { return p.studentId === pick; })) pick = d.players[0].studentId;
    bar.setAttribute('data-for', pick);
    bar.innerHTML = '<div class="ma-fd-live-head">⚔️ ' + d.players.map(function (p) {
      return '<button type="button" class="ma-fd-live-side' + (p.studentId === pick ? ' is-on' : '') + '" data-cheer-for="' + esc(p.studentId) + '">' + esc(p.name) +
        (d.bestOf === 3 ? ' <small>' + esc(p.wins) + '</small>' : '') + '</button>';
    }).join('<span>vs</span>') + '</div><div class="ma-fd-live-cheers">' + FD_CHEERS.map(function (e) {
      return '<button type="button" data-cheer="' + e + '">' + e + '</button>';
    }).join('') + '</div><div class="ma-fd-live-float" id="maFdLiveFloat"></div>';
    bar.classList.remove('hidden');
    bar.querySelectorAll('[data-cheer-for]').forEach(function (b) {
      b.onclick = function () { bar.setAttribute('data-for', b.getAttribute('data-cheer-for')); fdLivePaint(); };
    });
    bar.querySelectorAll('[data-cheer]').forEach(function (b) {
      b.onclick = function () {
        live.socket.emit('game:duel:cheer', { duelId: d.duelId, forId: bar.getAttribute('data-for'), emoji: b.getAttribute('data-cheer') }, function (res) {
          if (res && !res.ok && res.error) toast(res.error, true);
        });
      };
    });
  }

  function fdFloat(host, text, left) {
    if (!host) return;
    var el = document.createElement('div');
    el.className = 'ma-fd-cheer';
    el.style.left = left + '%';
    el.textContent = text;
    host.appendChild(el);
    setTimeout(function () { el.remove(); }, 1800);
  }

  function fdCheer(p) {
    var myId = state.me && state.me.studentId;
    if (fd.duelId === p.duelId) sfx('cheer');
    if (fd.duelId === p.duelId && fd.last) {
      var mineSide = fd.last.players.some(function (x) { return x.studentId === p.forId && x.studentId === myId; });
      var card = fd.arena ? $('maArena') : $('maFriendDuel').querySelector('.ma-qs-card');
      if (card) fdFloat(card, p.emoji + ' ' + p.name, mineSide ? 15 + Math.random() * 20 : 60 + Math.random() * 20);
      return;
    }
    var d = fdLive[p.duelId];
    if (!d) return;
    var idx = d.players.findIndex(function (x) { return x.studentId === p.forId; });
    fdFloat($('maFdLiveFloat'), p.emoji, idx === 0 ? 10 + Math.random() * 25 : 60 + Math.random() * 25);
  }

  function bindFriendButton(sid, name) {
    var btn = $('maPcFriend');
    if (!btn) return;
    api('/friends/with/' + encodeURIComponent(sid)).then(function (st) {
      if (!$('maPcFriend')) return;
      if (st.classmate) { btn.remove(); return; }
      if (st.status === 'friends') { btn.textContent = '🤝 Friends'; btn.disabled = true; return; }
      if (st.status === 'outgoing') { btn.textContent = '⏳ Asked'; btn.disabled = true; return; }
      if (st.status === 'incoming') btn.textContent = '🤝 Accept friend';
      btn.onclick = function () {
        btn.disabled = true;
        var path = st.status === 'incoming' ? '/friends/' + encodeURIComponent(sid) + '/reply' : '/friends';
        var body = st.status === 'incoming' ? { accept: true } : { studentId: sid };
        api(path, { method: 'POST', body: body }).then(function (res) {
          btn.textContent = res.status === 'friends' ? '🤝 Friends' : '⏳ Asked';
          toast(res.status === 'friends' ? 'You and ' + name + ' are friends! 🤝' : 'Friend request sent to ' + name + '!');
        }).catch(function (e) { toast(e.message, true); btn.disabled = false; });
      };
    }).catch(function () { if (btn) btn.remove(); });
  }

  function friendInvited(p) {
    if (!p || MASTER) return;
    if (p.accepted) return toast((p.name || 'They') + ' accepted your friend request! 🤝');
    openModal('<div class="ma-pc"><div class="ma-pc-big">🤝</div><h3>' + esc(p.name) + ' wants to be friends!</h3>' +
      '<p class="ma-muted ma-pc-note">You met in the plaza. Friends can visit each other\'s rooms.</p></div>' +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" id="maFrNo">Not now</button>' +
      '<button type="button" class="ma-btn ma-btn-gold" id="maFrYes">Accept 🤝</button></div>', function () {
      var answer = function (accept) {
        closeModal();
        api('/friends/' + encodeURIComponent(p.fromId) + '/reply', { method: 'POST', body: { accept: accept } })
          .then(function () { if (accept) toast('You and ' + p.name + ' are friends! 🤝'); })
          .catch(function (e) { toast(e.message, true); });
      };
      $('maFrYes').onclick = function () { answer(true); };
      $('maFrNo').onclick = function () { answer(false); };
    });
  }

  function fdInvited(p) {
    if (fd.duelId) return;
    clearTimeout(fd.inviteTimer);
    openModal('<div class="ma-pc"><div class="ma-pc-big">' + (p.bestOf === 3 ? '🏅' : '⚔️') + '</div><h3>' + esc(p.name) + ' challenges you!</h3>' +
      '<p class="ma-muted ma-pc-note">' + (p.bestOf === 3 ? 'A best-of-3 duel (first to win 2 games)' : 'A friendly duel') + ' — ' +
        esc(Math.round(p.msLeft / 1000)) + ' seconds to answer.</p></div>' +
      '<div class="ma-modal-actions"><button type="button" class="ma-btn ma-btn-ghost" id="maFdNo">Not now</button>' +
      '<button type="button" class="ma-btn ma-btn-gold" id="maFdYes">Accept! ⚔️</button></div>', function () {
      var answer = function (accept) {
        clearTimeout(fd.inviteTimer);
        closeModal();
        live.socket.emit('game:duel:reply', { inviteId: p.inviteId, accept: accept }, function (res) {
          if (!res || !res.ok) toast((res && res.error) || 'Could not start the duel.', true);
        });
      };
      $('maFdYes').onclick = function () { answer(true); };
      $('maFdNo').onclick = function () { answer(false); };
    });
    fd.inviteTimer = setTimeout(function () { if ($('maFdYes')) closeModal(); }, p.msLeft);
  }

  function fdInviteResult(p) {
    if (fd.waiting !== p.inviteId) return;
    fd.waiting = null;
    if (!p.accepted) toast(p.reason === 'declined' ? p.name + ' said not now.' : p.name + ' didn\'t answer the challenge.');
  }

  function fdHide() {
    clearInterval(fd.timer);
    clearTimeout(fd.closeTimer);
    fd.duelId = null;
    if (fd.arena) { fd.arena.stop(); fd.arena = null; fd.arenaId = null; battleShellClose(); }
    $('maFriendDuel').classList.add('hidden');
    $('maFriendDuel').innerHTML = '';
  }

  function fdFighter(x) {
    var eq = x.avatar || {};
    var f = lookOf(eq);
    f.pet = eq.duelPet || eq.pet || f.pet || null;
    f.name = x.name;
    if (!f.character) f.character = 'wizard';
    return f;
  }

  /** Full-screen arena for a friendly duel: me on the left (A), my friend on the right (D). */
  function fdArena(p, mine, theirs) {
    if (fd.arena && fd.arenaId === p.duelId && $('maArena')) return false;
    if (state.arena) { state.arena.stop(); state.arena = null; }
    if (fd.arena) fd.arena.stop();
    var body = battleShell({ cls: 'is-friendly' });
    fd.arena = new DuelArena(body, { attacker: fdFighter(mine), defender: fdFighter(theirs), hp: p.maxHp, turns: [] }, {
      manual: true,
      badge: '<div class="ma-matchup practice">' + (p.bestOf === 3 ? '🏅 Best of 3 — first to win 2 games' : '⚔️ Friendly Duel') + '</div>',
      logText: 'Right answer, then pick a spell. The basic spell is free.'
    });
    fd.arenaId = p.duelId;
    fd.arena.start();
    return true;
  }

  function fdPaint(p, mine, theirs, answered) {
    if (!fd.arena) return;
    var max = p.energyMax || 9;
    var ultAt = p.energyUlt || 6;
    [['A', mine], ['D', theirs]].forEach(function (s) {
      var x = s[1];
      fd.arena.setHp(s[0], x.hp);
      var stars = p.bestOf === 3 ? '<span class="ma-fd-wins">' + [0, 1].map(function (i) { return i < (x.wins || 0) ? '★' : '☆'; }).join('') + '</span> ' : '';
      var done = answered && answered.indexOf(x.studentId) >= 0 ? '<span class="ma-fd-ok">✅</span> ' : '';
      if ($('maPow' + s[0])) $('maPow' + s[0]).innerHTML = done + stars + energyHtml(x.energy || 0, max, '', ultAt);
    });
  }

  function fdTick() {
    var bar = $('maFdBar');
    if (!bar) return clearInterval(fd.timer);
    var left = Math.max(0, fd.endsAt - Date.now());
    bar.style.width = (left / fd.msTotal * 100) + '%';
    var s = $('maFdSec');
    if (s) s.textContent = Math.ceil(left / 1000);
    if (!fd.picked) sfxCountdown(fd, Math.ceil(left / 1000));
  }

  function fdSides(p, answered) {
    var myId = state.me && state.me.studentId;
    var mine = p.players.filter(function (x) { return x.studentId === myId; })[0] || p.players[0];
    var theirs = p.players.filter(function (x) { return x !== mine; })[0];
    var side = function (x, cls) {
      var done = answered && answered.indexOf(x.studentId) >= 0;
      var dots = p.bestOf === 3 ? ' <span class="ma-fd-wins">' + [0, 1].map(function (i) { return i < (x.wins || 0) ? '★' : '☆'; }).join('') + '</span>' : '';
      return '<div class="ma-fd-side ' + cls + '"><div class="ma-fd-name">' + (done ? '✅ ' : '') + esc(x.studentId === myId ? 'You' : x.name) + dots + '</div>' +
        '<div class="ma-fd-hp"><span style="width:' + Math.max(0, x.hp / p.maxHp * 100) + '%"></span></div><div class="ma-fd-num">' + esc(x.hp) + '</div></div>';
    };
    return { mine: mine, theirs: theirs, html: '<div class="ma-fd-sides">' + side(mine, 'is-me') + '<b class="ma-fd-vs">VS</b>' + side(theirs, 'is-foe') + '</div>' };
  }

  function fdBindQuit() {
    var btn = $('maFdQuit');
    if (!btn || !fd.last) return;
    var myId = state.me && state.me.studentId;
    var foe = (fd.last.players || []).filter(function (x) { return x.studentId !== myId; })[0];
    var name = foe ? foe.name : 'Your friend';
    btn.onclick = function () {
      askConfirm('Give up this duel? ' + name + ' will win.', 'Give up', function () {
        if (live.socket) live.socket.emit('game:duel:quit', {});
      });
    };
  }

  function fdWait(text) {
    var panel = $('maQuiz');
    if (!panel) return;
    panel.innerHTML = '<div class="ma-fd-panel"><div class="ma-qs-head"><span>' + esc(text || 'Waiting…') + '</span>' +
      '<button type="button" class="ma-fd-quit" id="maFdQuit">Give up</button></div></div>';
    fdBindQuit();
  }

  /** After a right answer, the same three spells as a quiz duel. */
  function fdShowPick(info) {
    var panel = $('maQuiz');
    if (!panel || !fd.arena) return;
    if (fd.skill && fd.idx === info.round) return fdWait('Spell locked in. Waiting for the other wizard…');
    var el = MH.elementOf(fd.arena.log.attacker.character);
    var costs = info.costs || { basic: 0, power: 3, ult: 6 };
    var unlocked = info.unlocked || { power: true, ult: true };
    var mana = info.mana || 0;
    var skills = [
      { id: 'basic', name: el.skills[0].name, cost: costs.basic, ok: mana >= costs.basic, cls: '' },
      { id: 'power', name: el.skills[1].name, cost: costs.power, ok: !!unlocked.power && mana >= costs.power, locked: !unlocked.power, cls: '' },
      { id: 'ult', name: el.skills[2].name, cost: costs.ult, ok: !!unlocked.ult && mana >= costs.ult, locked: !unlocked.ult, cls: ' is-ult' }
    ];
    var best = null;
    skills.forEach(function (s) { if (s.ok) best = s; });
    panel.innerHTML = '<div class="ma-fd-panel"><div class="ma-qs-head"><span>Pick a spell' +
      (info.gain ? ' · +' + esc(info.gain) + ' ⚡' : '') + '</span><button type="button" class="ma-fd-quit" id="maFdQuit">Give up</button></div>' +
      '<div class="ma-qs-prompt">Correct! Choose your spell.</div>' +
      '<div class="ma-spells">' + skills.map(function (s) {
        return '<button type="button" class="ma-spell' + s.cls + (best && best.id === s.id ? ' is-best' : '') + (s.locked ? ' is-locked' : '') + '" data-skill="' + s.id + '"' + (s.ok ? '' : ' disabled') + '>' +
          '<b>' + esc(s.name) + '</b><small>' + (s.locked ? 'Locked' : (s.cost ? '⚡ ' + s.cost : 'Free')) + '</small></button>';
      }).join('') + '</div>' +
      '<p class="ma-muted" style="margin:0.45rem 0 0;text-align:center">The free spell keeps your energy.</p></div>';
    panel.querySelectorAll('.ma-spell').forEach(function (b) {
      b.onclick = function () {
        if (fd.skill) return;
        var skill = b.getAttribute('data-skill');
        panel.querySelectorAll('.ma-spell').forEach(function (x) { x.disabled = true; });
        live.socket.emit('game:duel:cast', { duelId: info.duelId, idx: info.round, skill: skill }, function (res) {
          if (!res || !res.ok) {
            toast((res && res.error) || 'Spell not cast.', true);
            fdShowPick(info);
            return;
          }
          fd.skill = res.skill || skill;
          fdWait('Spell locked in. Waiting for the other wizard…');
        });
      };
    });
    fdBindQuit();
  }

  function fdState(p) {
    if (!p) return;
    var box = $('maFriendDuel');
    if (p.phase === 'cancelled') {
      if (fd.duelId === p.duelId) { fdHide(); toast('Magic Academy is updating — the duel was cancelled. Try again in a minute!', true); }
      return;
    }
    if (p.phase === 'progress') {
      if (p.duelId === fd.duelId && fd.last && p.round === fd.idx) {
        var ps = fdSides(fd.last, null);
        fdPaint(fd.last, ps.mine, ps.theirs, p.answered);
      }
      return;
    }
    if (p.phase === 'done' && fd.arenaId !== p.duelId && fd.duelId !== p.duelId) return;
    fd.duelId = p.phase === 'done' ? null : p.duelId;
    fd.last = p;
    clearInterval(fd.timer);
    box.classList.add('hidden');
    box.innerHTML = '';
    var sides = fdSides(p, null);
    var myId = state.me && state.me.studentId;
    var quit = '<button type="button" class="ma-fd-quit" id="maFdQuit">Give up</button>';
    var bo3 = p.bestOf === 3;
    var gr = p.gameRound != null ? p.gameRound : p.round;
    var grs = p.gameRounds || p.rounds;
    var fresh = fdArena(p, sides.mine, sides.theirs);
    var panel = $('maQuiz');
    if (p.phase !== 'reveal') fdPaint(p, sides.mine, sides.theirs, null);
    if (p.phase === 'intro') {
      panel.innerHTML = '<div class="ma-q ma-q-wait">⚔️ Get ready…</div>';
      if (fresh) {
        duelIntro($('maArena'), { name: 'You', character: fd.arena.log.attacker.character },
          { name: sides.theirs.name, character: fd.arena.log.defender.character },
          { title: bo3 ? 'BEST OF 3!' : 'DUEL START!', sub: (bo3 ? 'First to 2 wins · ' + grs + ' questions a game' : p.rounds + ' questions') + ' · free basic · ⚡3 power · ⚡6 ultimate' });
      }
    } else if (p.phase === 'game') {
      var gw = p.gameWinner;
      if (gw) fd.arena.endPose(gw === myId ? 'A' : 'D');
      panel.innerHTML = '<div class="ma-fd-panel ma-qs-intro"><div class="ma-qs-title">' +
        (!gw ? '🤝 Game ' + esc(p.game) + ' is a draw!' : (gw === myId ? '⭐ You win game ' + esc(p.game) + '!' : '💫 ' + esc(sides.theirs.name) + ' wins game ' + esc(p.game) + '!')) + '</div>' +
        '<p>Series: <b>' + esc(sides.mine.wins) + ' – ' + esc(sides.theirs.wins) + '</b> · HP refills for game ' + esc(p.game + 1) + '</p>' +
        '<div class="ma-qs-go">Next game…</div>' + quit + '</div>';
      if (gw === myId && live.me) live.me.emote('⭐');
    } else if (p.phase === 'question') {
      ['A', 'D'].forEach(function (s) { if ($('maFighter' + s)) $('maFighter' + s).classList.remove('is-ko', 'is-win'); });
      if (fd.idx !== p.round) { fd.picked = null; fd.skill = null; fd.heard = null; }
      fd.idx = p.round;
      fd.msTotal = p.msTotal;
      fd.endsAt = Date.now() + p.msLeft;
      panel.innerHTML = '<div class="ma-fd-panel' + qLenCls(p.prompt, p.choices) + '">' +
        '<div class="ma-qs-head"><span>' + (bo3 ? 'Game ' + esc(p.game) + ' · ' : '') + 'Round ' + (gr + 1) + ' / ' + esc(grs) +
        (p.energy ? ' · ⚡+' + esc(p.energy) : '') + '</span>' + quit + '<span class="ma-qs-sec" id="maFdSec"></span></div>' +
        '<div class="ma-qs-timer"><span id="maFdBar"></span></div>' +
        '<div class="ma-qs-prompt">' + esc(p.prompt) + '</div>' +
        '<div class="ma-qs-choices">' + p.choices.map(function (c, i) {
          return '<button type="button" class="ma-qs-choice' + (fd.picked === c ? ' is-picked' : '') + '" data-fi="' + i + '"' + (fd.picked ? ' disabled' : '') + '>' + esc(c) + '</button>';
        }).join('') + '</div></div>';
      panel.querySelectorAll('[data-fi]').forEach(function (b) {
        b.onclick = function () {
          var choice = p.choices[Number(b.getAttribute('data-fi'))];
          fd.picked = choice;
          panel.querySelectorAll('[data-fi]').forEach(function (x) { x.disabled = true; });
          b.classList.add('is-picked');
          live.socket.emit('game:duel:answer', { duelId: p.duelId, idx: p.round, choice: choice }, function (res) {
            if (!res || !res.ok) return toast((res && res.error) || 'Not counted.', true);
            if (!res.correct) { sfx('wrong'); fd.heard = p.round; return; }
            sfx('correct');
            fd.heard = p.round;
            setTimeout(function () { sfx('energy'); }, 250);
            sides.mine.energy = res.mana;
            fdPaint(p, sides.mine, sides.theirs, [sides.mine.studentId]);
            fdShowPick({ duelId: p.duelId, round: p.round, mana: res.mana, gain: res.gain, costs: res.costs, unlocked: res.unlocked });
          });
        };
      });
      fdTick();
      fd.timer = setInterval(fdTick, 200);
    } else if (p.phase === 'pick') {
      clearInterval(fd.timer);
      if (p.mana != null) sides.mine.energy = p.mana;
      fdPaint(p, sides.mine, sides.theirs, null);
      if (p.waiting || (fd.skill && fd.idx === p.round)) fdWait(fd.skill ? 'Spell locked in. Waiting for the other wizard…' : 'Waiting for the other wizard…');
      else fdShowPick({ duelId: p.duelId, round: p.round, mana: p.mana != null ? p.mana : sides.mine.energy, gain: p.gain, costs: p.costs, unlocked: p.unlocked });
    } else if (p.phase === 'reveal') {
      var hitMe = p.hits[sides.theirs.studentId];
      var hitThem = p.hits[sides.mine.studentId];
      var myOrder = (p.order || []).filter(function (h) { return h.studentId === sides.mine.studentId; })[0];
      var foeOrder = (p.order || []).filter(function (h) { return h.studentId === sides.theirs.studentId; })[0];
      var spellTag = function (h) {
        if (!h) return '💥 ';
        if (h.skill === 'ult' || h.ult) return '🌟 ULTIMATE! ';
        if (h.skill === 'power') return '🔥 POWER! ';
        return '💥 ';
      };
      var lines = [];
      if (hitThem) lines.push('<span class="is-good">' + spellTag(myOrder) + 'You hit for ' + esc(hitThem) + '!</span>');
      else lines.push(p.picks[sides.mine.studentId] ? '❌ Not quite' : '⏰ No answer');
      if (hitMe) lines.push('<span class="is-bad">' + spellTag(foeOrder) + esc(sides.theirs.name) + ' hit you for ' + esc(hitMe) + '</span>');
      panel.innerHTML = '<div class="ma-fd-panel' + qLenCls(p.prompt, p.choices) + '">' +
        '<div class="ma-qs-prompt">' + esc(p.prompt) + '</div>' +
        '<div class="ma-qs-choices">' + p.choices.map(function (c) {
          return '<div class="ma-qs-choice' + (c === p.correct ? ' is-right' : (c === fd.picked ? ' is-wrong' : '')) + '">' + esc(c) + '</div>';
        }).join('') + '</div><div class="ma-fd-hits">' + lines.join('') + '</div></div>';
      if (hitThem && live.me) live.me.emote('💥');
      if (fd.heard !== p.round && p.picks[sides.mine.studentId]) sfx(hitThem ? 'correct' : 'wrong');
      var meIdx = p.players.indexOf(sides.mine);
      var hits = (p.order || []).slice();
      var arena = fd.arena;
      var nextHit = function () {
        if (fd.arena !== arena) return;
        var h = hits.shift();
        if (!h) return fdPaint(p, sides.mine, sides.theirs, null);
        var mineHit = h.studentId === sides.mine.studentId;
        var actor = mineHit ? 'A' : 'D';
        var hpA = h.hp[meIdx];
        var hpD = h.hp[1 - meIdx];
        var heroA = hpA;
        var heroD = hpD;
        if (h.petDmg) { if (mineHit) heroD += h.petDmg; else heroA += h.petDmg; }
        arena.playTurn({ actor: actor, move: 'spell', skill: h.skill || (h.ult ? 'ult' : 'basic'), dmg: h.dmg, hpA: heroA, hpD: heroD }, h.skill === 'ult' || h.ult, function () {
          if (!h.petDmg || fd.arena !== arena) return nextHit();
          var who = mineHit ? arena.log.attacker : arena.log.defender;
          arena.playPet({ actor: actor, dmg: h.petDmg, petSkill: h.petSkill || 'tackle', hpA: hpA, hpD: hpD }, who, mineHit ? 'D' : 'A', nextHit);
        });
      };
      if (!hits.length) $('maArenaLog').textContent = 'Nobody got it — next question!';
      nextHit();
    } else if (p.phase === 'done') {
      var won = p.winner === myId;
      var title = !p.winner ? '🤝 It\'s a draw!' : (won ? '🏆 You win!' : '😵 ' + esc(sides.theirs.name) + ' wins!');
      if (bo3 && !p.forfeitBy) title += ' <small>(' + esc(sides.mine.wins) + '–' + esc(sides.theirs.wins) + ')</small>';
      var note = p.forfeitBy ? (p.forfeitBy === myId ? 'You gave up.' : esc(sides.theirs.name) + ' left the duel.') : '';
      var xp = p.xp && p.xp[myId];
      var reward = xp ? '⭐ +' + esc(xp) + ' XP' : (p.capped && p.capped[myId] ? 'XP limit reached for today — still great practice!' : '');
      if (p.winner) setTimeout(function () { if (fd.arena) fd.arena.endPose(won ? 'A' : 'D'); }, 600);
      panel.innerHTML = '';
      $('maResult').innerHTML = '<div class="ma-result ' + (won ? 'win' : 'lose') + '"><h3>' + title + '</h3>' +
        (note ? '<div class="ma-qs-note">' + note + '</div>' : '') +
        '<div class="ma-troph' + (xp ? ' is-good' : '') + '">📝 ' + esc(sides.mine.correct) + ' / ' + esc(Math.min(p.round + 1, p.rounds)) + ' right' + (reward ? ' · ' + reward : '') + '</div>' +
        '<div class="ma-result-actions"><button type="button" class="ma-btn" id="maFdClose">Close</button></div></div>';
      $('maFdClose').onclick = fdHide;
      clearTimeout(fd.closeTimer);
      fd.closeTimer = setTimeout(function () { if (!fd.duelId && $('maFdClose')) fdHide(); }, 15000);
    }
    fdBindQuit();
  }

  // ---------- Live rooms (who is here right now + room chat)

  var live = { socket: null, connected: false, ownerId: null, inRoom: false, stage: null, grid: null, pieces: [], me: null, walkers: {}, members: {}, moveTimer: 0, pendingMove: null, lastMoveAt: 0 };

  function liveIsMe(id) {
    return state.me && String(id) === String(state.me.studentId);
  }

  function liveConnect() {
    if (live.socket || !window.io) return;
    live.socket = window.io(API_BASE || undefined, { path: '/socket.io', auth: { token: readToken() }, transports: ['websocket', 'polling'] });
    live.socket.on('connect', function () {
      live.connected = true;
      if (!MASTER) {
        live.socket.emit('game:duel:sync', {}, function (res) {
          if (res && res.duel) fdState(res.duel);
          else if (fd.duelId) { fdHide(); toast('The duel ended while you were away.'); }
        });
      }
      if (live.ownerId && !document.hidden) liveEnter();
    });
    live.socket.on('disconnect', function () {
      live.connected = false;
      live.inRoom = false;
      liveClearRemotes();
      liveChatState();
      fdLivePaint();
    });
    live.socket.on('game:join', function (m) { live.members[m.studentId] = m; liveAddRemote(m); liveChatState(); });
    live.socket.on('game:leave', function (p) { delete live.members[p.studentId]; liveRemoveRemote(p.studentId); liveChatState(); });
    live.socket.on('game:move', function (p) {
      var m = live.members[p.studentId];
      if (m) { m.x = p.x; m.y = p.y; }
      var w = live.walkers[p.studentId];
      if (w) w.walkTo(p.x, p.y, false);
    });
    live.socket.on('game:chat', liveShowChat);
    live.socket.on('game:emote', liveShowEmote);
    live.socket.on('game:quiz', quizShowState);
    live.socket.on('game:duel:invite', fdInvited);
    live.socket.on('game:friend', friendInvited);
    live.socket.on('game:duel:invite-result', fdInviteResult);
    live.socket.on('game:duel', fdState);
    live.socket.on('game:duel:live', fdLiveSet);
    live.socket.on('game:duel:cheer', fdCheer);
    live.socket.on('game:avatar', liveAvatarChanged);
    live.socket.on('game:room', liveRoomChanged);
  }

  /** Someone here changed hat / wand / wings / pet / hero: redraw them where they stand. */
  function liveAvatarChanged(p) {
    if (!p || liveIsMe(p.studentId)) return;
    var m = live.members[p.studentId];
    if (!m) return;
    var w = live.walkers[p.studentId];
    if (w) { m.x = w.x; m.y = w.y; }
    m.avatar = p.avatar;
    liveAddRemote(m);
  }

  /** The owner of the room I'm visiting saved new decor / room / eggs: reload it, keeping my spot. */
  var roomReloadTimer = 0;
  function liveRoomChanged(p) {
    if (!p || String(p.ownerId) !== String(live.ownerId) || String(state.visit) !== String(p.ownerId)) return;
    clearTimeout(roomReloadTimer);
    roomReloadTimer = setTimeout(function () {
      if (String(state.visit) === String(p.ownerId) && live.me) renderVisit(state.visit, true);
    }, 250);
  }

  /** Called when a room (mine or a classmate's) is on screen with my walker in it. */
  function liveJoin(ownerId, stage, grid, pieces, meWalker) {
    var same = live.ownerId === String(ownerId) && live.inRoom && live.connected;
    liveClearRemotes();
    if (String(ownerId) !== PLAZA) quizHide();
    live.ownerId = String(ownerId);
    sceneMusic();
    live.stage = stage;
    live.grid = grid;
    live.pieces = pieces;
    live.me = meWalker;
    meWalker.onMove = liveSendMove;
    liveConnect();
    if (same) {
      Object.keys(live.members).forEach(function (id) { liveAddRemote(live.members[id]); });
      if (meWalker.x != null) liveSendMove(meWalker.x, meWalker.y);
    } else {
      live.inRoom = false;
      live.members = {};
      $('maChatLog').innerHTML = '';
      if (live.connected) liveEnter();
    }
    liveChatState();
  }

  /** Room hidden (decorating / locked): stop drawing others but stay present. */
  function liveDetach() {
    liveClearRemotes();
    live.stage = null;
    live.me = null;
    liveChatState();
  }

  function liveEnter() {
    var ownerId = live.ownerId;
    var me = live.me;
    live.socket.emit('game:enter', { ownerId: ownerId, x: me ? me.x : null, y: me ? me.y : null, hidden: MASTER && state.ghost }, function (res) {
      if (ownerId !== live.ownerId) return;
      if (!res || !res.ok) { toast((res && res.error) || 'Could not join the room.', true); return; }
      live.inRoom = true;
      if (ownerId === PLAZA && quiz.running && !res.quiz) quizHide();
      fdLive = {};
      (res.duels || []).forEach(function (d) { fdLive[d.duelId] = d; });
      fdLivePaint();
      liveClearRemotes();
      live.members = {};
      (res.members || []).forEach(function (m) { live.members[m.studentId] = m; liveAddRemote(m); });
      liveChatState();
    });
  }

  function liveSendMove(x, y) {
    live.pendingMove = { x: x, y: y };
    if (live.moveTimer) return;
    var wait = Math.max(0, 160 - (Date.now() - live.lastMoveAt));
    live.moveTimer = setTimeout(function () {
      live.moveTimer = 0;
      live.lastMoveAt = Date.now();
      if (live.connected && live.inRoom && live.pendingMove) live.socket.emit('game:move', live.pendingMove);
      live.pendingMove = null;
    }, wait);
  }

  function liveAddRemote(m) {
    if (!m || !m.avatar || liveIsMe(m.studentId)) return;
    if (!live.stage || !live.stage.isConnected) return;
    liveRemoveRemote(m.studentId);
    var w = new MH.RoomWalker(live.stage, live.grid, lookOf(m.avatar), { remote: true, name: m.avatar.name, title: m.avatar.title, start: { x: m.x, y: m.y } });
    w.setPieces(live.pieces);
    w.el.setAttribute('data-sid', m.studentId);
    w.attach();
    live.walkers[m.studentId] = w;
  }

  function liveRemoveRemote(id) {
    var w = live.walkers[id];
    if (w) w.destroy();
    delete live.walkers[id];
  }

  function liveClearRemotes() {
    Object.keys(live.walkers).forEach(liveRemoveRemote);
  }

  function liveChatState() {
    var input = $('maChatInput');
    var send = $('maChatSend');
    if (!input) return;
    var ready = live.connected && live.inRoom && !!live.me;
    var ghost = MASTER && state.ghost;
    input.disabled = !ready || ghost;
    send.disabled = !ready || ghost;
    $('maEmoteBtn').disabled = !ready || ghost;
    if (!ready || ghost) $('maEmoteTray').classList.add('hidden');
    var others = Object.keys(live.walkers).length;
    input.placeholder = !live.me ? 'Chat is paused while decorating'
      : !ready ? 'Connecting…'
      : ghost ? '👻 Ghost mode — no one can see you'
      : others ? (live.ownerId === PLAZA ? 'Say hi to everyone in the plaza…' : 'Say something to the room…')
      : 'No one else is here yet…';
    var who = $('maChatWho');
    who.innerHTML = '💬' + (ready ? '<span class="ma-chat-who">' + (others + 1) + '</span>' : '');
  }

  function liveShowChat(p) {
    var w = liveIsMe(p.studentId) ? live.me : live.walkers[p.studentId];
    if (w) w.say(p.text);
    var log = $('maChatLog');
    var line = document.createElement('div');
    line.className = 'ma-chat-line' + (p.master ? ' is-master' : '');
    line.innerHTML = '<b>' + esc(p.name || '') + '</b>' + esc(p.text);
    log.appendChild(line);
    while (log.children.length > 4) log.removeChild(log.firstChild);
    setTimeout(function () { line.classList.add('is-old'); }, 9000);
    setTimeout(function () { if (line.parentNode) line.parentNode.removeChild(line); }, 9700);
  }

  function liveSendChat() {
    var input = $('maChatInput');
    var text = input.value.trim();
    if (!text || input.disabled) return;
    $('maChatSend').disabled = true;
    live.socket.emit('game:chat', { text: text }, function (res) {
      $('maChatSend').disabled = input.disabled;
      if (res && res.ok) input.value = '';
      else toast((res && res.error) || 'Message not sent.', true);
    });
  }

  function setGhost(on) {
    state.ghost = on;
    try { sessionStorage.setItem('ma_master_ghost', on ? '1' : '0'); } catch (e) { /* ignore */ }
    $('maApp').classList.toggle('is-ghost', on);
    var b = $('maEdgeGhost');
    if (b) b.querySelector('span').textContent = on ? 'Ghost ON' : 'Ghost OFF';
    if (live.connected && live.inRoom) live.socket.emit('game:ghost', { hidden: on }, function () { liveChatState(); });
    liveChatState();
  }

  /** Play time only counts while the game is on screen: step out of the room when the tab is hidden. */
  function bindVisibility() {
    if (MASTER) return;
    document.addEventListener('visibilitychange', function () {
      if (!live.socket || !live.connected) return;
      if (document.hidden) {
        live.socket.emit('game:away');
        live.inRoom = false;
        liveClearRemotes();
        liveChatState();
      } else if (live.ownerId && live.me) {
        liveEnter();
      }
    });
  }

  function bindChat() {
    $('maChatSend').addEventListener('click', liveSendChat);
    $('maChatInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); liveSendChat(); }
    });
  }

  // ---------- Boot

  function showLocked(message) {
    $('maApp').classList.add('is-locked');
    $('maPanelRoom').innerHTML = '<div class="ma-card ma-locked"><img src="/img/livi-think.png" alt="">' +
      '<h2>Magic Academy is closed</h2><p class="ma-muted">' + esc(message) + '</p>' +
      '<a class="ma-btn" href="/student">Back to my page</a></div>';
  }

  function bootMaster() {
    window.__maReady = true;
    $('maApp').classList.add('is-master');
    $('maDoor').onclick = function (e) {
      e.preventDefault();
      window.close();
      setTimeout(function () { location.href = '/'; }, 200);
    };
    var ghost = true;
    try { ghost = sessionStorage.getItem('ma_master_ghost') !== '0'; } catch (e) { /* ignore */ }
    setGhost(ghost);
    $('maEdgeQuiz').onclick = openQuizHost;
    $('maEdgeGhost').onclick = function () {
      setGhost(!state.ghost);
      toast(state.ghost ? '👻 Ghost mode on — students can\'t see you.' : '👑 You are visible — students can see and chat with you.');
    };
    return api('/status').then(loadMe).then(function () {
      renderRoomPanel();
      if (!state.me.characterId) openHeroPicker(true);
    }).catch(function (e) { showLocked(e.message || 'Please try again in a moment.'); });
  }

  function closeOpening() {
    var el = $('maOpen');
    if (!el || el.classList.contains('is-out')) return;
    el.classList.add('is-out');
    var v = $('maOpenVideo');
    if (v) v.pause();
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 420);
  }

  /**
   * The file is already sped up and has the logo sting inside it, so picture and music
   * start together. Phones that block sound still show the picture; a tap turns sound on.
   */
  function bindOpening() {
    var el = $('maOpen');
    var v = $('maOpenVideo');
    if (!el || !v) return;
    var skip = $('maOpenSkip');
    if (skip) skip.onclick = function (e) { e.stopPropagation(); closeOpening(); };
    v.addEventListener('ended', function () { setTimeout(closeOpening, 500); });
    v.addEventListener('error', closeOpening);
    var soundOn = true, vol = 0.8;
    try {
      var prefs = JSON.parse(localStorage.getItem('ma_sound_v1') || '{}');
      if (prefs.sfx === false && prefs.bgm === false) soundOn = false;
      if (typeof prefs.vol === 'number') vol = prefs.vol;
    } catch (e) { /* defaults */ }
    v.volume = Math.max(0, Math.min(1, vol));
    v.muted = !soundOn || vol <= 0;
    v.defaultMuted = v.muted;
    v.src = '/video/academy-open-sound.mp4?v=20261027q';
    var soundBtn = $('maOpenSound');
    var unmute = function (e) {
      if (e.target.closest && e.target.closest('#maOpenSkip')) return;
      v.muted = false;
      var again = v.play();
      if (again && again.catch) again.catch(function () {});
      if (soundBtn) soundBtn.classList.remove('is-on');
      el.removeEventListener('pointerdown', unmute);
    };
    var started = v.play();
    if (started && started.then) started.then(function () {
      if (v.muted && soundOn) {
        if (soundBtn) soundBtn.classList.add('is-on');
        el.addEventListener('pointerdown', unmute);
      }
    });
    if (started && started.catch) started.catch(function () {
      if (!el.isConnected || el.classList.contains('is-out')) return;
      v.muted = true;
      var again = v.play();
      if (again && again.catch) again.catch(closeOpening);
      if (!soundOn) return;
      if (soundBtn) soundBtn.classList.add('is-on');
      el.addEventListener('pointerdown', unmute);
    });
    setTimeout(closeOpening, 12000);
  }

  function boot() {
    if (!readToken()) {
      var splash = $('maOpen');
      if (splash && splash.parentNode) splash.parentNode.removeChild(splash);
      if (MASTER) return showLocked('Open Master mode from the teacher app (Magic Academy tab).');
      location.href = '/student';
      return;
    }
    bindOpening();
    document.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]') && !state.lockModal) closeModal();
      if (e.target.closest('button:not(:disabled), .ma-btn, a.ma-hud-btn')) sfx('click');
    });
    $('maSoundBtn').onclick = openSoundSettings;
    paintSoundBtn();
    document.querySelectorAll('.ma-tab').forEach(function (b) {
      b.onclick = function () { switchTab(b.getAttribute('data-tab')); };
    });
    $('maSheetClose').onclick = function () { switchTab('room'); };
    $('maSheet').addEventListener('click', function (e) { if (e.target === $('maSheet')) switchTab('room'); });
    $('maEdgeDecorate').onclick = startDecorate;
    $('maEdgeRandom').onclick = randomVisit;
    $('maEdgePlaza').onclick = function () { visitRoom(PLAZA); };
    if ($('maEdgeCrossword')) $('maEdgeCrossword').onclick = function () { openCrosswordPractice(); };
    // One fixed place for the Word Trail: inside a park it opens that chapter, elsewhere the whole trail.
    if ($('maEdgeTrail')) $('maEdgeTrail').onclick = function () {
      if (!isPark(state.visit)) return;
      openTrail(state.visit);
    };
    bindChat();
    bindEmotes();
    bindVisibility();
    window.addEventListener('beforeunload', function (e) {
      if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
    });
    if (MASTER) return bootMaster();
    warmRoomArt();
    bootLoadMe(2).then(function () {
      window.__maReady = true;
      saveRoomArt();
      var hash = (location.hash || '').replace('#', '');
      renderRoomPanel();
      if (hash === 'album') hash = 'duel';
      if (['hero', 'pets', 'shop', 'duel', 'quests', 'friends'].indexOf(hash) >= 0) switchTab(hash);
      if (!state.me.characterId) openHeroPicker(true);
      else runTutorial();
      var newsShown = (location.hash === '#news' || $('maModal').classList.contains('hidden')) && showNews(function () { offerCheckin(); });
      refreshToday().then(function () {
        if (newsShown || !$('maModal').classList.contains('hidden')) return;
        offerCheckin();
      });
      $('maTodayBtn').onclick = openToday;
    }).catch(function (e) {
      window.__maReady = true;
      if (e.code === 'GAME_OFF') return showLocked('Your class hasn\'t opened Magic Academy yet. Ask Mr. Park!');
      showBootError(e.message);
    });
  }

  /** A deploy restart or flaky school Wi-Fi can leave /me hanging; give up after 12s and try again. */
  function bootLoadMe(tries) {
    var timer;
    var timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error('The magic server is slow right now.')); }, 12000);
    });
    return Promise.race([loadMe(), timeout]).then(function (me) {
      clearTimeout(timer);
      return me;
    }, function (e) {
      clearTimeout(timer);
      if (e.code || tries <= 1) throw e;
      return bootLoadMe(tries - 1);
    });
  }

  function showBootError(message) {
    $('maPanelRoom').innerHTML = '<div class="ma-card ma-locked"><img src="/img/livi-think.png" alt="">' +
      '<h2>Couldn\'t open your room</h2><p class="ma-muted">' + esc(message || 'Please try again in a moment.') + '</p>' +
      '<button type="button" class="ma-btn" id="maBootRetry">🔄 Try again</button></div>';
    $('maBootRetry').onclick = function () { location.reload(); };
  }

  /** Remembers the room art from the last visit so the next visit starts downloading it before /me answers. */
  var ART_KEY = 'ma_room_art_v2';

  function saveRoomArt() {
    var me = state.me;
    if (!me) return;
    var urls = me.inventory.filter(function (p) { return p.isPlaced && p.item; }).map(function (p) { return p.item.imageUrl; });
    try {
      localStorage.setItem(ART_KEY, JSON.stringify({ sid: me.studentId, bg: me.equipped.room && me.equipped.room.imageUrl, urls: urls.slice(0, 40) }));
    } catch (e) { /* storage full / private mode */ }
  }

  function warmRoomArt() {
    var art;
    try { art = JSON.parse(localStorage.getItem(ART_KEY) || 'null'); } catch (e) { art = null; }
    if (!art) return;
    if (art.bg) setSceneBg(art.bg);
    [art.bg].concat(art.urls || []).forEach(function (u) {
      if (!u) return;
      var img = new Image();
      img.decoding = 'async';
      img.src = u;
    });
  }

  boot();
})();
