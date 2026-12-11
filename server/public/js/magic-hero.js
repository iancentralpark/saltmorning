/* Magic Academy heroes — layered SD hero rendering, room wandering / tap-to-walk (A*), duel skill effects (canvas). */
(function () {
  'use strict';

  var IMG = '/img/magic/';

  // Anchors are fractions of each hero image: hat [centerX, brimY, width], hand [x, y], back [centerX, centerY, width].
  var HEROES = {
    wizard: { name: 'Blaze', title: 'Fire Wizard', element: 'fire', w: 341, hat: [0.49, 0.2, 0.86], hand: [0.2, 0.67], back: [0.5, 0.6, 1.1] },
    witch: { name: 'Luna', title: 'Shadow Witch', element: 'shadow', w: 351, hat: [0.5, 0.22, 0.86], hand: [0.2, 0.7], back: [0.5, 0.6, 1.1] },
    cat: { name: 'Mochi', title: 'Thunder Cat', element: 'thunder', w: 358, hat: [0.48, 0.2, 0.8], hand: [0.26, 0.67], back: [0.48, 0.6, 1.1] },
    knight: { name: 'Sir Pip', title: 'Light Knight', element: 'light', w: 339, hat: [0.5, 0.2, 0.86], hand: [0.18, 0.67], back: [0.5, 0.6, 1.1] },
    elf: { name: 'Ivy', title: 'Forest Elf', element: 'nature', w: 363, hat: [0.5, 0.2, 0.8], hand: [0.2, 0.7], back: [0.5, 0.6, 1.1] },
    robot: { name: 'Bolt-E', title: 'Laser Bot', element: 'tech', w: 300, hat: [0.5, 0.3, 0.8], hand: [0.12, 0.7], back: [0.5, 0.6, 1.45] },
    fox: { name: 'Kitsu', title: 'Spirit Fox', element: 'spirit', w: 350, hat: [0.44, 0.22, 0.8], hand: [0.2, 0.7], back: [0.44, 0.62, 1.1] },
    fairy: { name: 'Twinkle', title: 'Star Fairy', element: 'star', w: 360, hat: [0.5, 0.2, 0.8], hand: [0.2, 0.7], back: [0.5, 0.6, 1.1] },
    tiger: { name: 'Baek', title: 'White Tiger', element: 'fire', w: 340, skillNames: ['Ember Swipe', 'Tiger Roar', 'Solar Pounce'], passive: 'Tiger Combo', hat: [0.48, 0.16, 0.8], hand: [0.16, 0.62], back: [0.52, 0.58, 1.1] },
    alien: { name: 'Zig', title: 'Star Visitor', element: 'star', w: 340, skillNames: ['Star Pop', 'Orbit Burst', 'Comet Crash'], passive: 'Lucky Orbit', hat: [0.5, 0.14, 0.72], hand: [0.18, 0.58], back: [0.58, 0.55, 1.05] },
    priestess: {
      name: 'Sera', title: 'Bloom Mage', element: 'light', fxKey: 'moon', w: 340,
      skillNames: ['Petal Beam', 'Sakura Burst', 'Bloom Storm'], skillFx: ['orb', 'triple', 'nova'],
      passive: 'Bloom Combo', shape: 'star', colors: ['#ffffff', '#ffe0f0', '#ff80ab', '#ffd54f'],
      hat: [0.5, 0.12, 0.78], hand: [0.16, 0.64], back: [0.52, 0.58, 1.1]
    },
    ronin: {
      name: 'Kai', title: 'Storm Ronin', element: 'thunder', fxKey: 'storm', w: 340,
      skillNames: ['Bolt Cut', 'Twin Flash', 'Thunder Draw'], skillFx: ['slash', 'slash2', 'sky'],
      passive: 'Storm Combo', shape: 'dot', colors: ['#ffffff', '#b3f5ff', '#18ffff', '#ffd740'],
      hat: [0.48, 0.14, 0.78], hand: [0.16, 0.62], back: [0.5, 0.58, 1.1]
    },
    vampire: {
      name: 'Nox', title: 'Night Count', element: 'shadow', fxKey: 'crimson', w: 340,
      skillNames: ['Crimson Bolt', 'Bat Swarm', 'Eclipse Bite'], skillFx: ['orb', 'spiral', 'vortex'],
      passive: 'Crimson Combo', shape: 'dot', colors: ['#ffe6f0', '#ff80ab', '#e040fb', '#880e4f'],
      hat: [0.5, 0.14, 0.78], hand: [0.18, 0.62], back: [0.52, 0.56, 1.15]
    }
  };
  var HERO_ORDER = ['wizard', 'witch', 'cat', 'knight', 'elf', 'robot', 'fox', 'fairy', 'tiger', 'alien', 'priestess', 'ronin', 'vampire'];

  // Per-item scale / vertical shift on top of the hero anchors.
  var GEAR_FIT = {
    hat_crown: { s: 0.6, dy: 0.02 },
    hat_flower: { s: 0.85, dy: 0.04 },
    hat_bunny: { s: 0.75 },
    hat_pumpkin: { s: 0.85, dy: 0.13 },
    hat_beret: { s: 0.85, dy: 0.03 },
    hat_top: { s: 0.8 },
    back_cape_red: { s: 0.95, dy: 0.1 },
    back_cape_star: { s: 0.95, dy: 0.1 },
    back_backpack: { s: 0.7, dy: 0.05 },
    back_bat: { s: 1.1, dy: -0.05 },
    back_dragon: { s: 1.1, dy: -0.05 }
  };
  var WINGS = { back_fairy: 1, back_angel: 1, back_bat: 1, back_dragon: 1, back_phoenix: 1, back_butterfly: 1, back_ice: 1 };

  // Skill 1 = normal hit, 2 = critical, 3 = ultimate (the winning blow).
  var ELEMENTS = {
    fire: {
      passive: 'Blazing Combo',
      label: 'Fire', icon: '🔥', shape: 'dot', colors: ['#fff6c2', '#ffc400', '#ff7a00', '#ff3d00'],
      skills: [{ name: 'Fireball', fx: 'orb' }, { name: 'Flame Burst', fx: 'triple' }, { name: 'Meteor Crash', fx: 'meteor' }]
    },
    shadow: {
      passive: 'Dark Combo',
      label: 'Shadow', icon: '🌙', shape: 'dot', colors: ['#f6e8ff', '#e040fb', '#9c4dff', '#5b1fb8'],
      skills: [{ name: 'Hex Bolt', fx: 'orb' }, { name: 'Shadow Orbs', fx: 'spiral' }, { name: 'Void Storm', fx: 'vortex' }]
    },
    thunder: {
      passive: 'Static Combo',
      label: 'Thunder', icon: '⚡', shape: 'dot', colors: ['#ffffff', '#fff59d', '#ffe83d', '#4fc3f7'],
      skills: [{ name: 'Spark Paw', fx: 'bolt' }, { name: 'Thunder Pounce', fx: 'bolts' }, { name: 'Storm Call', fx: 'sky' }]
    },
    light: {
      passive: 'Shining Combo',
      label: 'Light', icon: '✨', shape: 'star', colors: ['#ffffff', '#fff8d6', '#ffd54f', '#ffab00'],
      skills: [{ name: 'Holy Slash', fx: 'slash' }, { name: 'Twin Slash', fx: 'slash2' }, { name: 'Radiant Pillar', fx: 'pillar' }]
    },
    nature: {
      passive: 'Bloom Combo',
      label: 'Nature', icon: '🍃', shape: 'leaf', colors: ['#f4ffd9', '#c6ff00', '#64dd17', '#00a83e'],
      skills: [{ name: 'Leaf Dart', fx: 'orb' }, { name: 'Thorn Burst', fx: 'triple' }, { name: 'Forest Wrath', fx: 'vortex' }]
    },
    tech: {
      passive: 'Overclock',
      label: 'Laser', icon: '🤖', shape: 'dot', colors: ['#ffffff', '#c8fbff', '#18ffff', '#00a2ff'],
      skills: [{ name: 'Laser Beam', fx: 'beam' }, { name: 'Rocket Punch', fx: 'orb' }, { name: 'Mega Cannon', fx: 'megabeam' }]
    },
    spirit: {
      passive: 'Spirit Combo',
      label: 'Spirit', icon: '🦊', shape: 'dot', colors: ['#ffffff', '#b3e5fc', '#40c4ff', '#7c4dff'],
      skills: [{ name: 'Fox Fire', fx: 'orb' }, { name: 'Spirit Wisps', fx: 'spiral' }, { name: 'Nine-Tail Blaze', fx: 'nine' }]
    },
    star: {
      passive: 'Lucky Star',
      label: 'Star', icon: '⭐', shape: 'star', colors: ['#ffffff', '#fff59d', '#ffd740', '#ff80ab'],
      skills: [{ name: 'Star Dust', fx: 'orb' }, { name: 'Twinkle Burst', fx: 'triple' }, { name: 'Supernova', fx: 'nova' }]
    }
  };
  /** Same ring as the server: each element beats the next one and is weak to the previous one. */
  var ELEMENT_RING = ['fire', 'nature', 'thunder', 'tech', 'shadow', 'light', 'spirit', 'star'];
  ELEMENT_RING.forEach(function (k) { if (ELEMENTS[k]) ELEMENTS[k].id = k; });
  function matchupOf(attackerHero, defenderHero) {
    var a = ELEMENT_RING.indexOf(heroInfo(attackerHero).element);
    var d = ELEMENT_RING.indexOf(heroInfo(defenderHero).element);
    if (a < 0 || d < 0 || a === d) return 0;
    if ((a + 1) % ELEMENT_RING.length === d) return 1;
    if ((d + 1) % ELEMENT_RING.length === a) return -1;
    return 0;
  }
  function strongWeak(heroIdArg) {
    var i = ELEMENT_RING.indexOf(heroInfo(heroIdArg).element);
    var n = ELEMENT_RING.length;
    return { strong: ELEMENTS[ELEMENT_RING[(i + 1) % n]], weak: ELEMENTS[ELEMENT_RING[(i + n - 1) % n]] };
  }

  var PET_PALETTE = { shape: 'star', colors: ['#ffffff', '#ffd6ec', '#ff80ab', '#f50057'] };
  var SHIELD_PALETTE = { shape: 'dot', colors: ['#ffffff', '#e0fbff', '#80deea', '#26c6da'] };
  var FX_ART = {};
  var FX_WORLD = {};
  var FX_FLY = {};
  var FX_KEYS = ELEMENT_RING.concat(['moon', 'storm', 'crimson']);
  var FX_VER = '20261117a';
  FX_KEYS.forEach(function (k) {
    var hit = new Image();
    hit.src = '/img/magic/fx/fxb_' + k + '.png?v=' + FX_VER;
    FX_ART[k] = hit;
    var sky = new Image();
    sky.src = '/img/magic/fx/fxu_' + k + '.jpg?v=' + FX_VER;
    FX_WORLD[k] = sky;
    FX_FLY[k] = [0, 1, 2].map(function (i) {
      var img = new Image();
      img.src = '/img/magic/fx/fly_' + k + '_' + i + '.png?v=' + FX_VER;
      return img;
    });
  });

  function attr(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function heroId(id) { return HEROES[id] ? id : 'wizard'; }
  function heroInfo(id) { return HEROES[heroId(id)]; }
  function elementOf(id) {
    var h = heroInfo(id);
    var el = ELEMENTS[h.element];
    if (!h.skillNames) return el;
    return {
      id: h.fxKey || el.id,
      passive: h.passive || el.passive,
      label: el.label,
      icon: el.icon,
      shape: h.shape || el.shape,
      colors: h.colors || el.colors,
      skills: h.skillNames.map(function (name, i) {
        return { name: name, fx: (h.skillFx && h.skillFx[i]) || el.skills[i].fx };
      })
    };
  }

  function pct(f) { return (f * 100).toFixed(2) + '%'; }

  /** Pet art facing left: evolved pets use stage stills (animated only at the final stage); legacy shop pets use <name>_<act>.webp. */
  function petAnim(pet, act) {
    if (pet && pet.species) return (pet.anim && pet.anim[act]) || pet.imageUrl;
    var m = pet && /^pet_(\w+)$/.exec(pet.id || '');
    if (!m) return pet && pet.imageUrl;
    return '/img/magic/pet/' + m[1] + '_' + act + '.webp?v=' + (window.MAGIC_ART_VERSION || '1');
  }

  /** look = { character, hat, back, wand } (items are API item views with id + imageUrl). */
  function heroHtml(look, cls) {
    look = look || {};
    var id = heroId(look.character);
    if (window.MagicRig) {
      var gear = [look.hat, look.back, look.wand].filter(function (it) { return it && it.id; })
        .map(function (it) { return it.id; }).join(',');
      return '<div class="ma-hero is-rig ' + (cls || '') + '" data-hero="' + id + '">' +
        '<div class="ma-hero-shadow"></div><div class="ma-hero-flip"><div class="ma-hero-bob">' +
        '<canvas class="ma-hero-rig" data-hero="' + id + '" data-gear="' + attr(gear) + '"></canvas>' +
        '</div></div></div>';
    }
    var h = HEROES[id];
    var k = h.w / 360;
    var bx = function (f) { return pct(0.5 + (f - 0.5) * k); };
    var out = '<div class="ma-hero ' + (cls || '') + '" data-hero="' + id + '">' +
      '<div class="ma-hero-shadow"></div><div class="ma-hero-flip"><div class="ma-hero-bob">';
    if (look.back && look.back.imageUrl) {
      var bf = GEAR_FIT[look.back.id] || {};
      out += '<img class="ma-hero-back' + (WINGS[look.back.id] ? ' is-wings' : '') + '" src="' + attr(look.back.imageUrl) +
        '" alt="" draggable="false" style="left:' + bx(h.back[0]) + ';top:' + pct(h.back[1] + (bf.dy || 0)) +
        ';width:' + pct(h.back[2] * (bf.s || 1) * k) + '">';
    }
    out += '<img class="ma-hero-body" src="' + IMG + 'hero_' + id + '.webp" alt="" draggable="false">';
    if (look.hat && look.hat.imageUrl) {
      var hf = GEAR_FIT[look.hat.id] || {};
      out += '<img class="ma-hero-hat" src="' + attr(look.hat.imageUrl) + '" alt="" draggable="false" style="left:' +
        bx(h.hat[0]) + ';top:' + pct(h.hat[1] + (hf.dy || 0)) + ';width:' + pct(h.hat[2] * (hf.s || 1) * k) + '">';
    }
    if (look.wand && look.wand.imageUrl) {
      out += '<img class="ma-hero-wand" src="' + attr(look.wand.imageUrl) + '" alt="" draggable="false" style="left:' +
        bx(h.hand[0]) + ';top:' + pct(h.hand[1]) + '">';
    }
    return out + '</div></div></div>';
  }

  // ------------------------------------------------------------ Room walker

  var BUBBLES = ['✨', '💜', '🎵', '⭐', '😆', '🪄', 'Hi!', '💤'];

  /**
   * A hero (and pet) living in a room stage. Positions are in grid cells; feet stand on the floor rows.
   * opts.interactive: tap the floor to walk there. Heroes also wander on their own.
   */
  function RoomWalker(stage, grid, look, opts) {
    this.stage = stage;
    this.grid = grid;
    this.look = look || {};
    this.opts = opts || {};
    this.res = 2;
    this.x = this.opts.start ? this.opts.start.x : grid.cols / 2;
    this.y = this.opts.start ? this.opts.start.y : grid.wallRows + (grid.rows - grid.wallRows) * 0.6;
    this.onMove = null;
    this.path = [];
    this.speed = 4.6;
    this.facingLeft = false;
    this.dir = 'front';
    this.stopAt = 0;
    this.idleAt = performance.now() + 1200;
    this.blocked = null;
    this.raf = 0;
    this.last = 0;

    this.el = document.createElement('div');
    this.el.className = 'ma-walker' + (this.opts.mine ? ' is-mine' : '');
    this.el.innerHTML = heroHtml(this.look, '') + '<div class="ma-bubble hidden"></div>' +
      (this.opts.name ? '<div class="ma-walker-name">' +
        (this.opts.title ? '<span class="ma-walker-title">' + attr(this.opts.title.icon + ' ' + this.opts.title.name) + '</span>' : '') +
        attr(this.opts.name) + '</div>' : '');
    this.hero = this.el.firstChild;
    this.bubble = this.el.querySelector('.ma-bubble');

    var party = (this.look.pets && this.look.pets.length ? this.look.pets : (this.look.pet ? [this.look.pet] : []))
      .filter(function (p) { return p && p.imageUrl; });
    this.pets = party.map(function (p, i) {
      var el = document.createElement('div');
      var pa = p.anim;
      el.className = 'ma-walker-pet' + (p.species && !(pa && pa.idle) ? ' is-still' : '') + (pa && pa.walk ? ' has-walk' : '') +
        (this.opts.mine ? ' is-mine' : '') + (p.hungry ? ' is-hungry' : '') +
        (p.mood === 'happy' ? ' is-happy' : (p.mood === 'lonely' ? ' is-lonely' : ''));
      if (p.id) el.setAttribute('data-pet', p.id);
      el.innerHTML = '<img src="' + attr(petAnim(p, 'idle')) + '" alt="" draggable="false">' +
        '<span class="ma-pet-think" aria-hidden="true">🍖</span><span class="ma-pet-miss" aria-hidden="true">📚</span><span class="ma-pet-love" aria-hidden="true">💖</span>';
      new Image().src = petAnim(p, 'walk');
      return { pet: p, el: el, img: el.firstChild, act: 'idle', x: this.x - 1 - i * 0.7, y: this.y + 0.1 + (i % 2) * 0.35 };
    }, this);
    this.petEl = this.pets.length ? this.pets[0].el : null;
    this.marker = document.createElement('div');
    this.marker.className = 'ma-walk-marker hidden';

    var self = this;
    this.onResize = function () { self.size(); };
    window.addEventListener('resize', this.onResize);
    this.setPieces([]);
  }

  RoomWalker.prototype.attach = function () {
    this.stage.appendChild(this.el);
    this.pets.forEach(function (p) { this.stage.appendChild(p.el); }, this);
    this.stage.appendChild(this.marker);
    this.size();
    this.place();
    if (!this.raf) this.start();
  };

  RoomWalker.prototype.size = function () {
    var h = this.stage.clientHeight;
    if (!h) return;
    var cell = h / this.grid.rows;
    var heroH = cell * 2.75;
    this.hero.style.height = heroH + 'px';
    this.hero.style.width = (heroH * 0.75) + 'px';
    this.el.style.width = (heroH * 0.75) + 'px';
    this.el.style.height = heroH + 'px';
    // pet.scale = fraction of hero height (baby ~0.4 → fully grown ~0.75).
    // Fixed square box + object-fit:contain keeps still↔walk the same on-screen size.
    this.pets.forEach(function (p) {
      var s = (heroH * (p.pet.scale || 0.4)) + 'px';
      p.el.style.width = s;
      p.el.style.height = s;
    });
  };

  RoomWalker.prototype.nodeCount = function () {
    return { nx: this.grid.cols * this.res, ny: (this.grid.rows - this.grid.wallRows) * this.res };
  };

  RoomWalker.prototype.nodePos = function (i, j) {
    return { x: (i + 0.5) / this.res, y: this.grid.wallRows + (j + 0.5) / this.res };
  };

  /** Furniture blocks its front row on the floor; rugs and wall decor never block. */
  RoomWalker.prototype.setPieces = function (pieces) {
    var n = this.nodeCount();
    var blocked = [];
    for (var j = 0; j < n.ny; j++) {
      blocked.push([]);
      for (var i = 0; i < n.nx; i++) blocked[j].push(i < 1 || i > n.nx - 2);
    }
    var self = this;
    (pieces || []).forEach(function (p) {
      if (!p.isPlaced || !p.item || p.item.type !== 'FURNITURE' || /^rug_/.test(p.item.id)) return;
      if (/^toy_rc_|^toy_drone/.test(p.item.id)) return;
      var bottom = p.y + p.item.height;
      for (var jj = 0; jj < n.ny; jj++) {
        for (var ii = 0; ii < n.nx; ii++) {
          var q = self.nodePos(ii, jj);
          if (q.y >= bottom - 1 && q.y < bottom && q.x > p.x + 0.15 && q.x < p.x + p.item.width - 0.15) blocked[jj][ii] = true;
        }
      }
    });
    this.blocked = blocked;
  };

  RoomWalker.prototype.nearestFree = function (x, y) {
    var n = this.nodeCount();
    var best = null;
    var bestD = Infinity;
    for (var j = 0; j < n.ny; j++) {
      for (var i = 0; i < n.nx; i++) {
        if (this.blocked[j][i]) continue;
        var q = this.nodePos(i, j);
        var d = (q.x - x) * (q.x - x) + (q.y - y) * (q.y - y);
        if (d < bestD) { bestD = d; best = { i: i, j: j }; }
      }
    }
    return best;
  };

  RoomWalker.prototype.findPath = function (from, to) {
    var n = this.nodeCount();
    var key = function (i, j) { return j * n.nx + i; };
    var open = [{ i: from.i, j: from.j, g: 0, f: 0 }];
    var came = {};
    var gScore = {};
    gScore[key(from.i, from.j)] = 0;
    var closed = {};
    var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    var blocked = this.blocked;
    var h = function (i, j) {
      var dx = Math.abs(i - to.i);
      var dy = Math.abs(j - to.j);
      return Math.max(dx, dy) + 0.414 * Math.min(dx, dy);
    };
    while (open.length) {
      var bi = 0;
      for (var o = 1; o < open.length; o++) if (open[o].f < open[bi].f) bi = o;
      var cur = open.splice(bi, 1)[0];
      var ck = key(cur.i, cur.j);
      if (closed[ck]) continue;
      closed[ck] = true;
      if (cur.i === to.i && cur.j === to.j) {
        var out = [];
        var k2 = ck;
        while (k2 != null && k2 !== key(from.i, from.j)) {
          out.unshift({ i: k2 % n.nx, j: Math.floor(k2 / n.nx) });
          k2 = came[k2];
        }
        return out;
      }
      for (var d = 0; d < dirs.length; d++) {
        var ni = cur.i + dirs[d][0];
        var nj = cur.j + dirs[d][1];
        if (ni < 0 || nj < 0 || ni >= n.nx || nj >= n.ny || blocked[nj][ni]) continue;
        if (dirs[d][0] && dirs[d][1] && (blocked[cur.j][ni] || blocked[nj][cur.i])) continue;
        var nk = key(ni, nj);
        var g = cur.g + (dirs[d][0] && dirs[d][1] ? 1.414 : 1);
        if (gScore[nk] != null && g >= gScore[nk]) continue;
        gScore[nk] = g;
        came[nk] = ck;
        open.push({ i: ni, j: nj, g: g, f: g + h(ni, nj) });
      }
    }
    return [];
  };

  RoomWalker.prototype.walkTo = function (x, y, showMarker) {
    var goal = this.nearestFree(x, y);
    var start = this.nearestFree(this.x, this.y);
    if (!goal || !start) return;
    var self = this;
    this.path = this.findPath(start, goal).map(function (p) { return self.nodePos(p.i, p.j); });
    var gp = this.nodePos(goal.i, goal.j);
    if (this.onMove) this.onMove(gp.x, gp.y);
    if (showMarker) {
      this.marker.style.left = pct(gp.x / this.grid.cols);
      this.marker.style.top = pct(gp.y / this.grid.rows);
      this.marker.classList.remove('hidden');
      this.marker.classList.remove('is-pop');
      void this.marker.offsetWidth;
      this.marker.classList.add('is-pop');
    }
  };

  RoomWalker.prototype.emote = function (text) {
    var hero = this.hero;
    hero.classList.remove('is-emote');
    void hero.offsetWidth;
    hero.classList.add('is-emote');
    var b = this.bubble;
    b.classList.remove('is-chat');
    b.textContent = text || BUBBLES[Math.floor(Math.random() * BUBBLES.length)];
    b.classList.remove('hidden');
    clearTimeout(this.bubbleTimer);
    this.bubbleTimer = setTimeout(function () { b.classList.add('hidden'); hero.classList.remove('is-emote'); }, 1600);
  };

  /** Chat line above the head; stays up longer than an emote. */
  RoomWalker.prototype.say = function (text) {
    var b = this.bubble;
    b.textContent = text;
    b.classList.add('is-chat');
    b.classList.remove('hidden');
    clearTimeout(this.bubbleTimer);
    this.bubbleTimer = setTimeout(function () { b.classList.add('hidden'); b.classList.remove('is-chat'); }, 5000);
  };

  RoomWalker.prototype.petById = function (petId) {
    if (!petId) return this.pets[0] || null;
    for (var i = 0; i < this.pets.length; i++) {
      if (String(this.pets[i].pet.id) === String(petId)) return this.pets[i];
    }
    return null;
  };

  RoomWalker.prototype.setHungry = function (on, petId) {
    var one = petId ? this.petById(petId) : null;
    var list = one ? [one] : this.pets;
    list.forEach(function (p) {
      p.el.classList.toggle('is-hungry', !!on);
      p.pet.hungry = !!on;
    });
  };

  /** The pet munches a food (bites + hearts) for a moment. */
  RoomWalker.prototype.petEat = function (foodUrl, petId) {
    var found = this.petById(petId);
    var el = found ? found.el : this.petEl;
    if (!el) return;
    var food = document.createElement('img');
    food.className = 'ma-pet-food';
    food.src = foodUrl;
    food.alt = '';
    el.appendChild(food);
    el.classList.remove('is-hungry');
    el.classList.add('is-eating');
    clearTimeout(this.eatTimer);
    this.eatTimer = setTimeout(function () {
      el.classList.remove('is-eating');
      if (food.parentNode) food.parentNode.removeChild(food);
      var heart = document.createElement('span');
      heart.className = 'ma-pet-heart';
      heart.textContent = '💕';
      el.appendChild(heart);
      setTimeout(function () { if (heart.parentNode) heart.parentNode.removeChild(heart); }, 1200);
    }, 1800);
  };

  RoomWalker.prototype.destroy = function () {
    this.stop();
    [this.el, this.marker].concat(this.pets.map(function (p) { return p.el; }))
      .forEach(function (n) { if (n && n.parentNode) n.parentNode.removeChild(n); });
  };

  RoomWalker.prototype.isHeroTarget = function (target) {
    return !!(target && target.closest && target.closest('.ma-walker'));
  };

  RoomWalker.prototype.place = function () {
    var g = this.grid;
    this.el.style.left = pct(this.x / g.cols);
    this.el.style.top = pct(this.y / g.rows);
    this.el.style.zIndex = Math.floor(this.y * 10) + 6;
    this.hero.classList.toggle('is-left', this.facingLeft);
    this.pets.forEach(function (p) {
      p.el.style.left = pct(p.x / g.cols);
      p.el.style.top = pct(p.y / g.rows);
      p.el.style.zIndex = Math.floor(p.y * 10) + 6;
    });
  };

  RoomWalker.prototype.tick = function (dt, now) {
    var walking = false;
    if (this.path.length) {
      var t = this.path[0];
      var dx = t.x - this.x;
      var dy = t.y - this.y;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var step = this.speed * dt;
      if (Math.abs(dx) > 0.02) this.facingLeft = dx < 0;
      if (dist > 0.01) this.dir = Math.abs(dy) > Math.abs(dx) * 1.2 ? (dy < 0 ? 'back' : 'front') : 'side';
      if (dist <= step) {
        this.x = t.x;
        this.y = t.y;
        this.path.shift();
        if (!this.path.length) this.idleAt = now + 2500 + Math.random() * 4500;
      } else {
        this.x += dx / dist * step;
        this.y += dy / dist * step;
      }
      walking = true;
    } else if (this.dir !== 'front' && now > this.stopAt + 700) {
      this.dir = 'front';
    } else if (now > this.idleAt && !this.opts.remote) {
      if (Math.random() < 0.25) {
        this.emote();
        this.idleAt = now + 3000 + Math.random() * 3000;
      } else {
        this.walkTo(this.x + (Math.random() * 6 - 3), this.y + (Math.random() * 2 - 1), false);
        if (!this.path.length) this.idleAt = now + 1500;
      }
    }
    if (walking) this.stopAt = now;
    this.hero.classList.toggle('is-walking', walking);
    this.hero.setAttribute('data-dir', this.dir);
    this.pets.forEach(function (p, i) {
      var behind = i % 2 === 0 ? 1 : -1;
      var tx = this.x + (this.facingLeft ? 0.95 : -0.95) * behind + Math.floor(i / 2) * (this.facingLeft ? 0.75 : -0.75);
      var ty = Math.min(this.grid.rows - 0.15, this.y + 0.2 + (i % 2) * 0.45);
      var pdx = tx - p.x;
      var pdy = ty - p.y;
      var f = Math.min(1, dt * 5.2);
      p.x += pdx * f;
      p.y += pdy * f;
      var moving = Math.abs(pdx) + Math.abs(pdy) > 0.12;
      p.el.classList.toggle('is-hopping', moving);
      p.el.classList.toggle('is-left', pdx < -0.05 || (!moving && this.facingLeft));
      var act = moving ? 'walk' : 'idle';
      if (act !== p.act) { p.act = act; p.img.src = petAnim(p.pet, act); }
    }, this);
    this.place();
  };

  RoomWalker.prototype.start = function () {
    var self = this;
    this.last = performance.now();
    var frame = function (now) {
      if (!self.stage.isConnected) { self.stop(); return; }
      var dt = Math.min(0.05, (now - self.last) / 1000);
      self.last = now;
      if (self.el.isConnected) self.tick(dt, now);
      self.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  };

  RoomWalker.prototype.stop = function () {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    window.removeEventListener('resize', this.onResize);
  };

  // ------------------------------------------------------------ Skill effects

  function hexToRgba(hex, a) {
    var h = hex.replace('#', '');
    var n = parseInt(h.length === 3 ? h.split('').map(function (c) { return c + c; }).join('') : h, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  var spriteCache = {};
  function sprite(color, shape) {
    var key = color + shape;
    if (spriteCache[key]) return spriteCache[key];
    var c = document.createElement('canvas');
    c.width = c.height = 64;
    var g = c.getContext('2d');
    var glow = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    if (shape === 'leaf') {
      g.translate(32, 32);
      g.rotate(-0.6);
      g.fillStyle = color;
      g.beginPath();
      g.ellipse(0, 0, 26, 12, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.7)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(-22, 0);
      g.lineTo(22, 0);
      g.stroke();
    } else if (shape === 'star') {
      glow.addColorStop(0, hexToRgba(color, 0.55));
      glow.addColorStop(1, hexToRgba(color, 0));
      g.fillStyle = glow;
      g.fillRect(0, 0, 64, 64);
      g.beginPath();
      for (var i = 0; i < 10; i++) {
        var r = i % 2 ? 9 : 22;
        var a = -Math.PI / 2 + i * Math.PI / 5;
        g.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r);
      }
      g.closePath();
      g.fillStyle = color;
      g.fill();
      g.fillStyle = 'rgba(255,255,255,0.85)';
      g.beginPath();
      g.arc(32, 32, 5, 0, Math.PI * 2);
      g.fill();
    } else {
      glow.addColorStop(0, 'rgba(255,255,255,1)');
      glow.addColorStop(0.22, hexToRgba(color, 1));
      glow.addColorStop(0.55, hexToRgba(color, 0.35));
      glow.addColorStop(1, hexToRgba(color, 0));
      g.fillStyle = glow;
      g.fillRect(0, 0, 64, 64);
    }
    spriteCache[key] = c;
    return c;
  }

  function rand(a, b) { return a + Math.random() * (b - a); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  /** Lightweight particle + timeline engine drawn on a canvas overlay; host gets shake / flash classes. */
  function FX(canvas, host) {
    this.canvas = canvas;
    this.host = host;
    this.ctx = canvas.getContext('2d');
    this.parts = [];
    this.tasks = [];
    this.raf = 0;
    this.timers = [];
    this.resize();
  }

  FX.prototype.resize = function () {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = this.canvas.clientWidth;
    this.h = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  FX.prototype.later = function (ms, fn) {
    var t = setTimeout(fn, ms);
    this.timers.push(t);
  };

  FX.prototype.add = function (p) {
    p.age = 0;
    p.vx = p.vx || 0;
    p.vy = p.vy || 0;
    p.size2 = p.size2 == null ? p.size : p.size2;
    p.alpha = p.alpha == null ? 1 : p.alpha;
    p.rot = p.rot || 0;
    this.parts.push(p);
    this.wake();
  };

  /** task.fn(t 0→1, dt, ctx) is called every frame for task.dur ms after task.delay ms (always once with t = 1). */
  FX.prototype.run = function (task) {
    task.start = performance.now() + (task.delay || 0);
    this.tasks.push(task);
    this.wake();
  };

  FX.prototype.wake = function () {
    if (this.raf) return;
    var self = this;
    var last = performance.now();
    var frame = function (now) {
      var dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      self.step(dt, now);
      if (self.parts.length || self.tasks.length) self.raf = requestAnimationFrame(frame);
      else { self.raf = 0; self.ctx.clearRect(0, 0, self.w, self.h); }
    };
    this.raf = requestAnimationFrame(frame);
  };

  FX.prototype.step = function (dt, now) {
    var ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var keep = [];
    for (var i = 0; i < this.tasks.length; i++) {
      var task = this.tasks[i];
      if (now < task.start) { keep.push(task); continue; }
      var t = Math.min(1, (now - task.start) / Math.max(1, task.dur));
      task.fn.call(this, t, dt, ctx);
      if (t < 1) keep.push(task);
    }
    this.tasks = keep;
    var alive = [];
    for (var j = 0; j < this.parts.length; j++) {
      var p = this.parts[j];
      p.age += dt;
      if (p.age >= p.life) continue;
      var drag = Math.max(0, 1 - (p.drag || 0) * dt);
      p.vx = p.vx * drag + (p.ax || 0) * dt;
      p.vy = p.vy * drag + (p.ay || 0) * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += (p.vr || 0) * dt;
      var k = p.age / p.life;
      var s = p.size + (p.size2 - p.size) * k;
      ctx.globalAlpha = p.alpha * (k < 0.6 ? 1 : (1 - k) / 0.4);
      var img = sprite(p.color, p.shape || 'dot');
      if (p.rot) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.drawImage(img, -s / 2, -s / 2, s, s);
        ctx.restore();
      } else {
        ctx.drawImage(img, p.x - s / 2, p.y - s / 2, s, s);
      }
      alive.push(p);
    }
    this.parts = alive;
    ctx.restore();
  };

  FX.prototype.clear = function () {
    this.parts = [];
    this.tasks = [];
    this.timers.forEach(clearTimeout);
    this.timers = [];
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.ctx.clearRect(0, 0, this.w, this.h);
  };

  FX.prototype.shake = function (level) {
    var host = this.host;
    host.classList.remove('ma-shake-sm', 'ma-shake-lg');
    void host.offsetWidth;
    host.classList.add(level === 'lg' ? 'ma-shake-lg' : 'ma-shake-sm');
    this.later(520, function () { host.classList.remove('ma-shake-sm', 'ma-shake-lg'); });
  };

  FX.prototype.flash = function (color) {
    var el = document.createElement('div');
    el.className = 'ma-flash';
    el.style.background = color || '#fff';
    this.host.appendChild(el);
    this.later(460, function () { if (el.parentNode) el.parentNode.removeChild(el); });
  };

  FX.prototype.burst = function (x, y, pal, n, speed, size) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var v = rand(0.35, 1) * speed;
      this.add({
        x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 2.6, ay: 60,
        life: rand(0.35, 0.8), size: rand(0.6, 1.2) * size, size2: 2, color: pick(pal.colors.slice(1)),
        shape: pal.shape, vr: pal.shape === 'dot' ? 0 : rand(-6, 6), rot: pal.shape === 'dot' ? 0 : 0.01
      });
    }
  };

  FX.prototype.ring = function (x, y, color, maxR, dur, width) {
    this.run({
      dur: dur, fn: function (t, dt, ctx) {
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = color;
        ctx.lineWidth = width * (1 - t) + 1;
        ctx.shadowColor = color;
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(x, y, 6 + maxR * (1 - Math.pow(1 - t, 3)), 0, Math.PI * 2);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
      }
    });
  };

  FX.prototype.impact = function (p, power, pal) {
    var tier = this._tier || 'basic';
    var mul = tier === 'ult' ? 2.4 : (tier === 'power' ? 1.7 : 1.25);
    power *= mul;
    this.burst(p.x, p.y, pal, Math.round(18 + 18 * power), 180 + 140 * power, 14 + 8 * power);
    this.burst(p.x, p.y, { shape: 'dot', colors: ['#fff', '#fff', '#fff'] }, Math.round(8 + 8 * power), 280 * power, 8);
    this.ring(p.x, p.y, pal.colors[2], 40 + 46 * power, 420, 6);
    if (!this._artPlayed) {
      this._artPlayed = true;
      if (tier === 'ult') this.worldArt(pal);
      this.spellArt(p, pal, tier);
    }
    if (tier === 'ult' || power >= 2.2) this.shake('lg');
    else this.shake('sm');
    this.flash(tier === 'ult' ? hexToRgba(pal.colors[1], 0.72) : 'rgba(255,255,255,0.38)');
  };

  /** Painted hit. Basic and power use the burst. Ultimate also swaps the arena sky. */
  FX.prototype.spellArt = function (p, pal, tier) {
    var img = FX_ART[pal && pal.id];
    if (!img || !img.complete || !img.naturalWidth) return;
    var size = tier === 'ult' ? 520 : (tier === 'power' ? 400 : 270);
    this.run({
      dur: tier === 'ult' ? 700 : (tier === 'power' ? 520 : 420),
      fn: function (t, dt, ctx) {
        var s = size * (0.55 + 0.55 * Math.min(1, t * 2.8));
        var fade = t < 0.62 ? 1 : 1 - (t - 0.62) / 0.38;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.98 * Math.max(0, fade);
        ctx.drawImage(img, p.x - s / 2, p.y - s / 2, s, s);
        ctx.restore();
      }
    });
  };

  /** Ultimate: the duel background becomes this element for a moment. Characters stay in front. */
  FX.prototype.worldArt = function (pal) {
    var img = FX_WORLD[pal && pal.id];
    var host = this.host;
    if (!img || !img.complete || !img.naturalWidth || !host) return;
    var sky = host.querySelector('.ma-ult-sky');
    if (!sky) {
      sky = document.createElement('div');
      sky.className = 'ma-ult-sky';
      host.insertBefore(sky, host.firstChild);
    }
    sky.style.backgroundImage = 'url("' + img.src + '")';
    host.classList.remove('is-world');
    void host.offsetWidth;
    host.classList.add('is-world');
    var self = this;
    this.later(820, function () { if (self.host) self.host.classList.remove('is-world'); });
  };

  FX.prototype.shield = function (p) {
    var pal = SHIELD_PALETTE;
    this.run({
      dur: 520, fn: function (t, dt, ctx) {
        var r = 46 + Math.sin(t * Math.PI) * 6;
        ctx.globalAlpha = 1 - t * 0.8;
        var g = ctx.createRadialGradient(p.x, p.y, r * 0.55, p.x, p.y, r);
        g.addColorStop(0, 'rgba(128,222,234,0)');
        g.addColorStop(1, 'rgba(178,235,242,0.55)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#e0fbff';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    });
    this.burst(p.x, p.y, pal, 14, 220, 9);
  };

  FX.prototype.tierScale = function () {
    var tier = this._tier || 'basic';
    if (tier === 'ult') return 1.9;
    if (tier === 'power') return 1.5;
    return 1.25;
  };

  /** The Higgsfield spell for this element and tier, drawn in its real colors, nose pointing along the flight. */
  FX.prototype.paintSpell = function (ctx, pal, x, y, angle, grow) {
    var set = FX_FLY[pal && pal.id];
    if (!set) return false;
    var tier = this._tier || 'basic';
    var img = set[tier === 'ult' ? 2 : (tier === 'power' ? 1 : 0)];
    if (!img || !img.complete || !img.naturalWidth) return false;
    var len = (tier === 'ult' ? 300 : (tier === 'power' ? 210 : 150)) * (0.72 + 0.28 * (grow == null ? 1 : grow));
    var h = len * (img.naturalHeight / img.naturalWidth);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(img, -len * 0.92, -h / 2, len, h);
    ctx.restore();
    return true;
  };

  /** A fat comet. It gathers in the hand, then accelerates and slams into the target. */
  FX.prototype.orb = function (from, to, pal, o, onArrive) {
    var self = this;
    var done = false;
    var scale = this.tierScale();
    var size = Math.min(108, (o.size || 48) * scale);
    var dx = to.x - from.x;
    var dy = to.y - from.y;
    var len = Math.sqrt(dx * dx + dy * dy) || 1;
    var tx = dx / len;
    var ty = dy / len;
    var nx = -ty;
    var ny = tx;
    this.run({
      delay: o.delay || 0, dur: o.dur || 460, fn: function (t, dt, ctx) {
        var fly = t < 0.22 ? 0 : (t - 0.22) / 0.78;
        var e = fly * fly;
        var off = o.wave ? o.wave(Math.max(fly, 0.001)) * fly : 0;
        var x = from.x + dx * e + nx * off;
        var y = from.y + dy * e + ny * off - Math.sin(Math.PI * fly) * (o.arc || 0) * 0.35;
        var grow = t < 0.22 ? (t / 0.22) : 1;
        var tail = size * (2.6 + scale) * Math.max(0.15, fly);
        var angle = Math.atan2(dy, dx);
        if (!self.paintSpell(ctx, pal, x, y, angle, grow)) {
          ctx.save();
          ctx.lineCap = 'round';
          ctx.shadowColor = pal.colors[2];
          ctx.shadowBlur = 26 * scale;
          if (tail > 4) {
            var g = ctx.createLinearGradient(x - tx * tail, y - ty * tail, x, y);
            g.addColorStop(0, hexToRgba(pal.colors[3], 0));
            g.addColorStop(0.45, hexToRgba(pal.colors[2], 0.35));
            g.addColorStop(1, hexToRgba(pal.colors[1], 0.95));
            ctx.strokeStyle = g;
            ctx.lineWidth = size * 0.85 * grow;
            ctx.beginPath();
            ctx.moveTo(x - tx * tail, y - ty * tail);
            ctx.lineTo(x, y);
            ctx.stroke();
          }
          var r = size * (0.42 + 0.16 * grow);
          var cg = ctx.createRadialGradient(x, y, r * 0.1, x, y, r);
          cg.addColorStop(0, '#ffffff');
          cg.addColorStop(0.4, pal.colors[1]);
          cg.addColorStop(1, hexToRgba(pal.colors[3], 0));
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        if (t < 0.22 || Math.random() < 0.9) {
          var back = t < 0.22 ? 0 : rand(0, tail * 0.7);
          self.add({
            x: x - tx * back + rand(-6, 6), y: y - ty * back + rand(-6, 6),
            vx: -tx * rand(30, 160) + rand(-70, 70), vy: -ty * rand(30, 160) + rand(-70, 70),
            drag: 3.2, life: rand(0.16, 0.38), size: rand(10, 18) * scale, size2: 2,
            color: pick(pal.colors), shape: pal.shape, rot: pal.shape === 'dot' ? 0 : 0.01, vr: pal.shape === 'dot' ? 0 : rand(-6, 6)
          });
        }
        if (t >= 1 && !done) { done = true; if (onArrive) onArrive(); }
      }
    });
  };

  /** Lightning that cracks out of the hand and punches the target. The path is fixed so it reads as one bolt. */
  FX.prototype.bolt = function (from, to, pal, o, onArrive) {
    o = o || {};
    var self = this;
    var done = false;
    var scale = this.tierScale();
    var width = (o.width || 16) * scale;
    var pts = [{ f: 0, x: from.x, y: from.y }];
    var segs = 8;
    for (var i = 1; i < segs; i++) {
      var f = i / segs;
      pts.push({
        f: f,
        x: from.x + (to.x - from.x) * f + rand(-18, 18) * scale,
        y: from.y + (to.y - from.y) * f + rand(-18, 18) * scale
      });
    }
    pts.push({ f: 1, x: to.x, y: to.y });
    this.run({
      delay: o.delay || 0, dur: o.dur || 280, fn: function (t, dt, ctx) {
        var fly = t < 0.16 ? 0 : (t - 0.16) / 0.84;
        var e = Math.min(1, fly * fly * 1.15);
        var hx = from.x + (to.x - from.x) * e;
        var hy = from.y + (to.y - from.y) * e;
        var grow = t < 0.16 ? t / 0.16 : 1;
        if (!self.paintSpell(ctx, pal, hx, hy, Math.atan2(to.y - from.y, to.x - from.x), grow)) {
          ctx.save();
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.shadowColor = pal.colors[1];
          ctx.shadowBlur = 28;
          ctx.strokeStyle = pal.colors[2];
          ctx.lineWidth = width * grow;
          ctx.beginPath();
          ctx.moveTo(from.x, from.y);
          for (var k = 1; k < pts.length; k++) {
            if (pts[k].f > e) break;
            ctx.lineTo(pts[k].x, pts[k].y);
          }
          ctx.lineTo(hx, hy);
          ctx.stroke();
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = Math.max(4, width * 0.28);
          ctx.stroke();
          ctx.fillStyle = '#fff';
          ctx.beginPath();
          ctx.arc(hx, hy, width * 0.42, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        if (fly > 0 && Math.random() < 0.75) {
          self.add({ x: hx, y: hy, vx: rand(-120, 120), vy: rand(-120, 120), drag: 2.4, life: 0.22, size: width * 0.7, size2: 3, color: pick(pal.colors), shape: 'dot' });
        }
        if (t >= 1 && !done) { done = true; if (onArrive) onArrive(); }
      }
    });
  };

  /** A thick beam that shoots out and thickens as it lands. */
  FX.prototype.beam = function (from, to, pal, o, onArrive) {
    o = o || {};
    var self = this;
    var done = false;
    var scale = this.tierScale();
    var width = (o.width || 22) * scale;
    this.run({
      delay: o.delay || 0, dur: o.dur || 340, fn: function (t, dt, ctx) {
        var fly = t < 0.12 ? 0.04 : (t - 0.12) / 0.88;
        var e = Math.min(1, fly * fly * 1.2);
        var hx = from.x + (to.x - from.x) * e;
        var hy = from.y + (to.y - from.y) * e;
        if (!self.paintSpell(ctx, pal, hx, hy, Math.atan2(to.y - from.y, to.x - from.x), e)) {
          var w = width * (0.35 + 0.65 * e);
          ctx.save();
          ctx.lineCap = 'round';
          ctx.shadowColor = pal.colors[1];
          ctx.shadowBlur = 32;
          ctx.strokeStyle = hexToRgba(pal.colors[2], 0.9);
          ctx.lineWidth = w;
          ctx.beginPath();
          ctx.moveTo(from.x, from.y);
          ctx.lineTo(hx, hy);
          ctx.stroke();
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = Math.max(4, w * 0.28);
          ctx.stroke();
          ctx.fillStyle = '#fff';
          ctx.beginPath();
          ctx.arc(hx, hy, w * 0.45, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        if (Math.random() < 0.8) {
          self.add({ x: hx + rand(-8, 8), y: hy + rand(-8, 8), vx: rand(-80, 80), vy: rand(-80, 80), life: 0.2, size: width * 0.35, size2: 3, color: pick(pal.colors), shape: 'dot' });
        }
        if (t >= 1 && !done) { done = true; if (onArrive) onArrive(); }
      }
    });
  };

  /** A heavy slash that cuts from the caster into the target. */
  FX.prototype.slashArc = function (from, to, pal, o, onArrive) {
    o = o || {};
    var self = this;
    var done = false;
    var scale = this.tierScale();
    var dx = to.x - from.x;
    var dy = to.y - from.y;
    var len = Math.sqrt(dx * dx + dy * dy) || 1;
    var nx = -dy / len;
    var ny = dx / len;
    var bend = (o.bend == null ? 80 : o.bend) * scale;
    this.run({
      delay: o.delay || 0, dur: 300, fn: function (t, dt, ctx) {
        var e = t * t;
        var x = from.x + dx * e;
        var y = from.y + dy * e;
        if (!self.paintSpell(ctx, pal, x, y, Math.atan2(dy, dx), t)) {
          var bow = bend * Math.sin(Math.PI * t);
          ctx.save();
          ctx.lineCap = 'round';
          ctx.shadowColor = pal.colors[2];
          ctx.shadowBlur = 22;
          ctx.globalAlpha = t < 0.75 ? 1 : 1 - (t - 0.75) / 0.25;
          ctx.strokeStyle = pal.colors[2];
          ctx.lineWidth = 26 * scale;
          ctx.beginPath();
          ctx.moveTo(from.x, from.y);
          ctx.quadraticCurveTo((from.x + x) / 2 + nx * bow, (from.y + y) / 2 + ny * bow, x, y);
          ctx.stroke();
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 7 * scale;
          ctx.stroke();
          ctx.restore();
        }
        if (t > 0.35 && Math.random() < 0.8) {
          self.add({ x: x, y: y, vx: nx * rand(-40, 160), vy: ny * rand(-40, 160), drag: 2, life: 0.28, size: 14 * scale, size2: 3, color: pick(pal.colors), shape: 'star', rot: 0.01, vr: 7 });
        }
        if (t >= 1 && !done) { done = true; if (onArrive) onArrive(); }
      }
    });
  };

  /**
   * Plays one skill from `from` to `to` (canvas px). onHit fires at the moment of impact.
   * Returns the total time in ms the effect needs.
   */
  FX.prototype.cast = function (kind, from, to, pal, opts, onHit) {
    opts = opts || {};
    this._tier = opts.blocked ? 'basic' : (opts.tier || 'basic');
    this._artPlayed = false;
    var self = this;
    var hitDone = false;
    var hit = function (power) {
      if (opts.blocked) self.shield(to);
      else self.impact(to, power, pal);
      if (!hitDone) { hitDone = true; if (onHit) onHit(); }
    };
    var smallHit = function (power) {
      if (opts.blocked) self.shield(to);
      else self.impact(to, power, pal);
    };
    var side = to.x > from.x ? 1 : -1;
    switch (kind) {
      case 'triple':
        [-24, 0, 24].forEach(function (amp, i) {
          self.orb(from, to, pal, {
            delay: i * 120, dur: 480, size: 42, arc: 18,
            wave: function (t) { return amp * Math.sin(Math.PI * t); }
          }, function () { if (i === 2) hit(1.4); else smallHit(0.6); });
        });
        return 900;
      case 'spiral':
        [0, 2.1, 4.2].forEach(function (ph, i) {
          self.orb(from, to, pal, {
            delay: i * 90, dur: 560, size: 42,
            wave: function (t) { return 30 * Math.sin(t * Math.PI * 3 + ph) * Math.sin(Math.PI * t); }
          }, function () { if (i === 2) hit(1.4); else smallHit(0.6); });
        });
        return 900;
      case 'bolt':
        this.bolt(from, to, pal, { width: 18 }, function () { hit(1); });
        return 720;
      case 'bolts':
        [0, 110, 220].forEach(function (d, i) {
          self.bolt(from, to, pal, { delay: d, width: 14 }, function () { if (i === 2) hit(1.4); else smallHit(0.6); });
        });
        return 860;
      case 'sky':
        [0, 130, 260, 400].forEach(function (d, i) {
          var top = { x: to.x + rand(-50, 50), y: -20 };
          self.bolt(top, to, pal, { delay: d, width: i === 3 ? 22 : 14, dur: 320 }, function () { if (i === 3) hit(2.4); else smallHit(0.8); });
        });
        this.later(420, function () { self.flash('rgba(255,255,255,0.7)'); });
        return 1200;
      case 'slash':
        this.slashArc(from, to, pal, {}, function () { hit(1); });
        return 700;
      case 'slash2':
        this.slashArc(from, to, pal, { bend: 90 }, function () { smallHit(0.7); });
        this.slashArc(from, to, pal, { bend: -90, delay: 160 }, function () { hit(1.4); });
        return 860;
      case 'pillar':
        this.orb(from, to, pal, { dur: 480, size: 80 });
        this.run({
          dur: 760, fn: function (t, dt, ctx) {
            var w = 70 * Math.sin(Math.PI * t);
            var g = ctx.createLinearGradient(to.x - w / 2, 0, to.x + w / 2, 0);
            g.addColorStop(0, hexToRgba(pal.colors[3], 0));
            g.addColorStop(0.3, hexToRgba(pal.colors[2], 0.85));
            g.addColorStop(0.5, 'rgba(255,255,255,1)');
            g.addColorStop(0.7, hexToRgba(pal.colors[2], 0.85));
            g.addColorStop(1, hexToRgba(pal.colors[3], 0));
            ctx.fillStyle = g;
            ctx.fillRect(to.x - w / 2, 0, w, to.y + 40);
            if (Math.random() < 0.8) {
              self.add({ x: to.x + rand(-w / 2, w / 2), y: to.y + rand(-20, 30), vy: rand(-260, -120), life: 0.6, size: 14, size2: 2, color: pick(pal.colors), shape: 'star', rot: 0.01, vr: 3 });
            }
          }
        });
        this.later(220, function () { hit(2.4); self.flash('rgba(255,250,220,0.8)'); });
        return 1150;
      case 'beam':
        this.beam(from, to, pal, { width: 20 }, function () { hit(1); });
        return 720;
      case 'megabeam':
        this.run({
          dur: 280, fn: function () {
            var a = Math.random() * Math.PI * 2;
            var r = rand(40, 80);
            self.add({ x: from.x + Math.cos(a) * r, y: from.y + Math.sin(a) * r, vx: -Math.cos(a) * r * 4, vy: -Math.sin(a) * r * 4, life: 0.28, size: 16, size2: 4, color: pick(pal.colors), shape: 'dot' });
          }
        });
        this.beam(from, to, pal, { width: 46, dur: 420, delay: 280 }, function () { hit(2.4); });
        return 1200;
      case 'meteor':
        this.orb({ x: from.x - side * 30, y: -60 }, to, pal, { dur: 600, size: 58, trail: 6 }, function () { hit(2.6); });
        return 1150;
      case 'vortex':
        this.orb(from, to, pal, { dur: 520, size: 80 });
        this.run({
          dur: 780, fn: function (t) {
            for (var i = 0; i < 4; i++) {
              var a = t * 14 + i * Math.PI / 2 + rand(-0.3, 0.3);
              var r = 92 * (1 - t) + 14;
              self.add({
                x: to.x + Math.cos(a) * r, y: to.y + Math.sin(a) * r * 0.75,
                vx: -Math.sin(a) * 120, vy: Math.cos(a) * 90, drag: 3, life: 0.4, size: rand(10, 20), size2: 3,
                color: pick(pal.colors.slice(1)), shape: pal.shape, rot: pal.shape === 'dot' ? 0 : 0.01, vr: 6
              });
            }
          }
        });
        this.later(780, function () { hit(2.4); });
        return 1250;
      case 'nine':
        for (var n = 0; n < 9; n++) {
          (function (i) {
            var a = -Math.PI / 2 + (i - 4) * 0.36;
            var start = { x: from.x + Math.cos(a) * 64 * -side, y: from.y + Math.sin(a) * 64 };
            self.orb(start, to, pal, { delay: i * 70, dur: 420, size: 36, trail: 2 }, function () { if (i === 8) hit(2.2); else smallHit(0.45); });
          })(n);
        }
        return 1300;
      case 'nova':
        this.orb(from, to, pal, { dur: 420, size: 80 });
        this.run({
          dur: 420, fn: function () {
            for (var i = 0; i < 3; i++) {
              var a = Math.random() * Math.PI * 2;
              var r = rand(90, 130);
              self.add({ x: to.x + Math.cos(a) * r, y: to.y + Math.sin(a) * r, vx: -Math.cos(a) * r * 2.6, vy: -Math.sin(a) * r * 2.6, life: 0.36, size: 14, size2: 6, color: pick(pal.colors), shape: 'star', rot: 0.01, vr: 5 });
            }
          }
        });
        this.later(430, function () {
          hit(2.8);
          self.burst(to.x, to.y, { shape: 'star', colors: pal.colors }, 40, 520, 22);
          self.ring(to.x, to.y, '#ffffff', 120, 520, 8);
        });
        return 1250;
      default:
        this.orb(from, to, pal, { dur: 430, size: 30, arc: 22 }, function () { hit(1); });
        return 650;
    }
  };

  FX.prototype.petAssist = function (from, to) {
    var self = this;
    this.orb(from, to, PET_PALETTE, { dur: 420, size: 28, arc: 48, trail: 3 }, function () {
      var prev = self._tier;
      self._tier = 'basic';
      self.impact(to, 0.9, PET_PALETTE);
      self._tier = prev;
    });
  };

  window.MagicHero = {
    HEROES: HEROES,
    HERO_ORDER: HERO_ORDER,
    ELEMENTS: ELEMENTS,
    heroId: heroId,
    heroInfo: heroInfo,
    elementOf: elementOf,
    heroHtml: heroHtml,
    petAnim: petAnim,
    matchupOf: matchupOf,
    strongWeak: strongWeak,
    RoomWalker: RoomWalker,
    FX: FX
  };
})();
