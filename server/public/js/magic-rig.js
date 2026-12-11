/* Magic Academy cutout rig.
 * One animation template (ANIM) drives every hero; gear is attached to bones
 * (hat -> head, wand -> main hand, back items -> torso) and every piece has front / side / back art,
 * so it turns and moves with the body.
 * Rig units = pixels of the original parts sheets; root (0,0) = between the feet on the ground.
 * Art: /img/magic/rig/{rig.json, hero_<id>.webp, gear.webp} (built by art/magic-academy/hf/rig/pack_rig.py).
 *
 * Any <canvas class="ma-hero-rig" data-hero="wizard" data-gear="hat_top,wand_star"> inside a .ma-hero is drawn by
 * one shared loop. State comes from classes: .ma-hero.is-walking / .is-emote / .is-left, data-dir="front|side|back",
 * and the enclosing .ma-fighter's .is-casting / .hit / .is-ko / .is-win.
 * Heroes listed in /img/magic/sprite/sprite.json are drawn as frame sprites (SpriteCharacter) instead of the rig.
 */
(function (global) {
  'use strict';

  var BASE = '/img/magic/rig/';
  var TAU = Math.PI * 2;
  var manifest = null;
  var manifestP = null;
  var atlasP = {};
  var crops = {};

  function loadManifest() {
    if (!manifestP) {
      manifestP = fetch(BASE + 'rig.json?v=' + (global.MAGIC_ART_VERSION || '1'))
        .then(function (r) { if (!r.ok) throw new Error('rig.json ' + r.status); return r.json(); })
        .then(function (j) { manifest = j; return j; });
    }
    return manifestP;
  }

  function shade(src, rgba) {
    var c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    var g = c.getContext('2d');
    g.drawImage(src, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = rgba;
    g.fillRect(0, 0, c.width, c.height);
    return c;
  }

  /** Cuts every rect of an atlas into its own canvas: { key: { im, dark, w, h } } with w/h in rig units. */
  function loadAtlas(name) {
    if (!atlasP[name]) {
      atlasP[name] = new Promise(function (res, rej) {
        var im = new Image();
        im.onload = function () {
          var R = manifest.rects[name], k = 1 / manifest.scale, out = {};
          Object.keys(R).forEach(function (key) {
            var r = R[key], c = document.createElement('canvas');
            c.width = r[2]; c.height = r[3];
            c.getContext('2d').drawImage(im, r[0], r[1], r[2], r[3], 0, 0, r[2], r[3]);
            out[key] = { im: c, dark: null, w: r[2] * k, h: r[3] * k };
          });
          crops[name] = out;
          res(out);
        };
        im.onerror = function () { rej(new Error('load ' + name)); };
        im.src = BASE + name + '?v=' + (global.MAGIC_ART_VERSION || '1');
      });
    }
    return atlasP[name];
  }

  function darkOf(src) {
    if (!src.dark) src.dark = shade(src.im, 'rgba(30,20,60,0.28)');
    return src.dark;
  }

  // ---------- gear (shared by every hero; fit is relative to the bone it hangs on) ----------
  // hat: placed relative to the head anchor (hairline center; unit u = face width). dx/dy = brim center offset in u,
  //      w = hat width in u, at = brim center inside the hat image (fy).
  // back: torso-image space. cx/cy = attach point, w = width as fraction of torso width, a = attach point in the image.
  // wand: grip point in image + length in rig units.
  function hat(id, f, sideW, o) {
    o = o || {};
    var g = 'gear/' + id + '_';
    return { slot: 'hat',
      front: { img: g + 'front.png', dx: f[0], dy: f[1], w: f[2], at: f[3] },
      side: { img: g + 'side.png', dx: o.sdx || 0, dy: f[1] + (o.sdy != null ? o.sdy : 0.04), w: sideW, at: f[3], rot: o.rot != null ? o.rot : -0.08 },
      back: { img: g + 'back.png', dx: 0, dy: f[1] + (o.bdy != null ? o.bdy : 0.06), w: f[2], at: f[3] } };
  }
  function back(id, f, s, b, cy, o) {
    var g = 'gear/' + id + '_';
    return { slot: 'back', cape: !!(o && o.cape), wings: !!(o && o.wings),
      front: { img: g + 'front.png', cx: 0.5, cy: cy, w: f[0], a: [f[1], f[2]] },
      side: { img: g + 'side.png', cx: s[1], cy: cy, w: s[0], a: [s[2], s[3]] },
      back: { img: g + 'back.png', cx: 0.5, cy: cy, w: b[0], a: [b[1], b[2]] } };
  }
  function wand(id, len, glow, grip) {
    return { slot: 'hand', img: 'gear/' + id + '.png', grip: grip || [0.5, 0.8], len: len, glow: glow };
  }

  var GEAR = {
    hat_wizard: { slot: 'hat',
      front: { img: 'gear/hat_wizard_front.png', dx: 0.024, dy: -0.17, w: 1.92, at: 0.86 },
      side: { img: 'gear/hat_wizard_side.png', dx: 0, dy: -0.12, w: 1.75, at: 0.86, rot: -0.08 },
      back: { img: 'gear/hat_wizard_back.png', dx: 0, dy: -0.1, w: 1.92, at: 0.86 } },
    hat_crown: { slot: 'hat',
      front: { img: 'gear/hat_crown_front.png', dx: -0.01, dy: -0.36, w: 1.13, at: 0.9 },
      side: { img: 'gear/hat_crown_side.png', dx: 0, dy: -0.39, w: 0.86, at: 0.9, rot: -0.1 },
      back: { img: 'gear/hat_crown_back.png', dx: 0, dy: -0.36, w: 1.13, at: 0.9 } },
    hat_witch: hat('hat_witch', [0, -0.15, 1.95, 0.86], 1.8),
    hat_top: hat('hat_top', [0, -0.24, 1.45, 0.88], 1.35),
    hat_beret: hat('hat_beret', [0.05, -0.27, 1.55, 0.78], 1.45, { rot: -0.14, bdy: 0.1 }),
    hat_flower: hat('hat_flower', [0, -0.24, 1.5, 0.62], 1.35, { rot: -0.12, sdy: 0.1, bdy: 0.12 }),
    hat_bunny: hat('hat_bunny', [0, -0.08, 1.5, 0.92], 0.85, { sdx: -0.1 }),
    hat_pumpkin: hat('hat_pumpkin', [0, 0.32, 2.2, 0.56], 2.1, { sdy: 0, bdy: 0, rot: 0 }),
    hat_grad: hat('hat_grad', [0, -0.22, 1.6, 0.86], 1.45),
    hat_frog: hat('hat_frog', [0, -0.1, 1.55, 0.92], 1.4, { rot: -0.05 }),
    hat_halo: hat('hat_halo', [0, -0.55, 1.3, 0.5], 1.1, { rot: 0, sdy: 0, bdy: 0 }),
    back_dragon: { slot: 'back', wings: true,
      front: { img: 'gear/wings_front.png', cx: 0.5, cy: 0.3, w: 2.3, a: [0.5, 0.42] },
      side: { img: 'gear/wings_side.png', cx: 0.12, cy: 0.3, w: 1.15, a: [0.88, 0.45] },
      back: { img: 'gear/wings_back.png', cx: 0.5, cy: 0.3, w: 2.1, a: [0.5, 0.45] } },
    back_angel: back('back_angel', [2.3, 0.5, 0.45], [1.05, 0.15, 0.85, 0.45], [2.2, 0.5, 0.45], 0.3, { wings: true }),
    back_fairy: back('back_fairy', [2.0, 0.5, 0.42], [0.95, 0.15, 0.85, 0.42], [1.9, 0.5, 0.42], 0.3, { wings: true }),
    back_phoenix: back('back_phoenix', [2.4, 0.5, 0.5], [1.35, 0.15, 0.85, 0.5], [2.3, 0.5, 0.5], 0.3, { wings: true }),
    back_bat: back('back_bat', [2.2, 0.5, 0.4], [1.25, 0.15, 0.85, 0.4], [2.1, 0.5, 0.4], 0.3, { wings: true }),
    back_butterfly: back('back_butterfly', [2.1, 0.5, 0.55], [1.0, 0.15, 0.85, 0.55], [2.0, 0.5, 0.55], 0.3, { wings: true }),
    back_ice: back('back_ice', [2.3, 0.5, 0.72], [1.15, 0.15, 0.85, 0.72], [2.2, 0.5, 0.72], 0.3, { wings: true }),
    back_cape_red: back('back_cape_red', [1.3, 0.5, 0.03], [0.95, 0.3, 0.7, 0.03], [1.25, 0.5, 0.03], 0.04, { cape: true }),
    back_cape_star: back('back_cape_star', [1.3, 0.5, 0.03], [1.0, 0.3, 0.7, 0.03], [1.25, 0.5, 0.03], 0.04, { cape: true }),
    back_backpack: back('back_backpack', [1.0, 0.5, 0.3], [0.7, 0.1, 0.85, 0.35], [0.95, 0.5, 0.3], 0.25),
    wand_twig: wand('wand_twig', 560, '#b6f08a'),
    wand_oak: wand('wand_oak', 580, '#ffd88a'),
    wand_star: wand('wand_star', 620, '#ffe14a'),
    wand_crystal: wand('wand_crystal', 620, '#8fdcff'),
    wand_moon: wand('wand_moon', 640, '#c9b8ff'),
    wand_phoenix: wand('wand_phoenix', 700, '#ff7a2e', [0.5, 0.85]),
    wand_candy: wand('wand_candy', 600, '#ff6b81'),
    wand_rainbow: wand('wand_rainbow', 660, '#ff9ef5')
  };
  // Front-only art: the rig's side / back views reuse the front image.
  ['hat_grad', 'hat_frog', 'hat_halo', 'back_butterfly', 'back_ice'].forEach(function (id) {
    GEAR[id].side.img = GEAR[id].back.img = GEAR[id].front.img;
  });
  // Frame-sprite fits that differ from the rig's front view (sprites are a 3/4 view facing left, so capes and the
  // backpack use the mirrored side art behind the shoulder; a = attach point in the mirrored image).
  GEAR.hat_pumpkin.sprite = { img: 'gear/hat_pumpkin_front.png', dx: 0, dy: -0.3, w: 1.15, at: 0.88 };
  GEAR.hat_bunny.sprite = { img: 'gear/hat_bunny_front.png', dx: 0, dy: -0.32, w: 1.3, at: 0.92 };
  GEAR.back_cape_red.sprite = { img: 'gear/back_cape_red_side.png', mirror: true, cx: 0.82, cy: 0, w: 0.88, a: [0.3, 0.03] };
  GEAR.back_cape_star.sprite = { img: 'gear/back_cape_star_side.png', mirror: true, cx: 0.82, cy: 0, w: 0.88, a: [0.3, 0.03] };
  GEAR.back_backpack.sprite = { img: 'gear/back_backpack_side.png', mirror: true, cx: 0.8, cy: 0.25, w: 0.7, a: [0.15, 0.35] };

  // ---------- animation template (shared by every hero) ----------
  // Values are direction-neutral: arm/leg "swing" > 0 = forward / outward / up; wand > 0 = tip tilts forward.
  function ease(x) { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }
  function seg(k, a, b) { return ease((k - a) / (b - a)); }

  var ANIM = {
    idle: { len: 3.6, loop: true, fn: function (t) {
      var b = Math.sin(t * TAU / 1.8);
      return { y: b * 5, sy: 1 + b * 0.012, armMain: 0.08 + b * 0.03, armOff: 0.08 + b * 0.03,
        head: Math.sin(t * TAU / 3.6) * 0.045, wand: 0.15,
        face: (t % 3.6) > 3.42 ? 'blink' : 'normal' };
    } },
    walk: { len: 0.6, loop: true, fn: function (t, dir) {
      var p = t / 0.6 * TAU, s = Math.sin(p);
      if (dir === 'side') {
        return { y: -Math.abs(Math.cos(p)) * 16 + 8, lean: 0.06,
          legA: 0.5 * s, legB: -0.5 * s, liftA: -Math.max(0, s) * 16, liftB: -Math.max(0, -s) * 16,
          armMain: 0.55 * s, armOff: -0.55 * s, head: 0.02 * Math.sin(p * 2), wand: 0.35 + 0.2 * s, face: 'normal' };
      }
      return { y: -Math.abs(s) * 14, lean: s * 0.035, head: -s * 0.03,
        liftA: -Math.max(0, s) * 48, liftB: -Math.max(0, -s) * 48,
        armMain: 0.14 + 0.16 * s, armOff: 0.14 - 0.16 * s, wand: 0.15, face: 'normal' };
    } },
    cast: { len: 1.3, loop: false, fn: function (t, dir) {
      var k = t / 1.3, up = seg(k, 0, 0.32), fw = seg(k, 0.36, 0.46), back = seg(k, 0.8, 1);
      var hi = dir === 'side' ? 3.4 : 2.5, aim = dir === 'side' ? 1.55 : 1.4;
      var arm = 0.1 + up * (hi - 0.1) + fw * (aim - hi); arm = arm + (0.1 - arm) * back;
      var wnd = 0.15 + up * -0.15 + fw * 1.5; wnd = wnd + (0.15 - wnd) * back;
      var lean = -0.1 * up + 0.22 * fw; lean = lean * (1 - back);
      return { lean: lean, y: -20 * up * (1 - fw), armMain: arm, armOff: 0.1 + 0.6 * up * (1 - back),
        head: -0.06 * up + 0.08 * fw * (1 - back), wand: wnd,
        fx: k > 0.42 && k < 0.7 ? 'spark' : null, fxK: (k - 0.42) / 0.28,
        face: k < 0.9 ? 'focus' : 'normal' };
    } },
    hurt: { len: 0.9, loop: false, fn: function (t) {
      var k = t / 0.9, hit = 1 - seg(k, 0.08, 0.7), shake = Math.sin(k * 60) * 12 * (1 - seg(k, 0, 0.5));
      return { x: -40 * hit + shake, lean: -0.32 * hit, head: -0.22 * hit, armMain: 0.9 * hit + 0.08, armOff: 0.9 * hit + 0.08,
        legA: 0.1 * hit, legB: -0.1 * hit, wand: -0.4 * hit + 0.15, y: 0, tint: k < 0.25 ? 0.45 * (1 - k / 0.25) : 0,
        face: k < 0.75 ? 'hurt' : 'normal' };
    } },
    ko: { len: 1, loop: false, fn: function () {
      return { lean: -0.12, head: -0.2, armMain: 0.5, armOff: 0.5, wand: -0.3, face: 'hurt' };
    } },
    happy: { len: 0.9, loop: true, fn: function (t, dir) {
      var k = t / 0.9, j = Math.max(0, Math.sin(k * TAU)), land = Math.max(0, -Math.sin(k * TAU));
      var up = dir === 'side' ? 3.3 : 2.6;
      return { y: -80 * j, sy: 1 - 0.06 * land + 0.04 * j, sx: 1 + 0.05 * land,
        armMain: up + 0.25 * Math.sin(k * TAU * 2), armOff: up - 0.25 * Math.sin(k * TAU * 2),
        legA: 0.15 * j, legB: -0.15 * j, liftA: -20 * j, liftB: -20 * j,
        head: 0.1 * Math.sin(k * TAU), wand: 0.1, face: 'happy' };
    } }
  };

  // direction-neutral -> canvas rotation sign
  var SIGN = {
    front: { armMain: 1, armOff: -1, wand: -1, legA: 1, legB: -1 },
    side: { armMain: -1, armOff: -1, wand: 1, legA: -1, legB: -1 },
    back: { armMain: -1, armOff: 1, wand: 1, legA: -1, legB: 1 }
  };

  // ---------- character ----------
  function Character(heroId, gear) {
    this.heroId = heroId;
    this.gear = {};
    this.ready = false;
    this.imgs = {};
    var self = this;
    (gear || []).forEach(function (id) { var g = GEAR[id]; if (g) self.gear[g.slot] = id; });
  }

  Character.prototype.load = function () {
    var self = this;
    return loadManifest().then(function (m) {
      self.body = m.heroes[self.heroId] || m.heroes.wizard;
      var jobs = [loadAtlas(self.body.atlas)];
      if (Object.keys(self.gear).length) jobs.push(loadAtlas(m.gear.atlas));
      return Promise.all(jobs);
    }).then(function (sets) {
      sets.forEach(function (s) { Object.keys(s).forEach(function (k) { self.imgs[k] = s[k]; }); });
      self.ready = true;
      return self;
    });
  };

  function part(g, src, p, s, far) {
    if (!src) return;
    var w = src.w * s, h = src.h * s;
    g.drawImage(far ? darkOf(src) : src.im, -p.pivot[0] * w, -p.pivot[1] * h, w, h);
  }

  /** Draws at the current canvas transform (rig units, root at origin). dir: front|side|back; flip mirrors. */
  Character.prototype.draw = function (g, clip, t, dir, flip) {
    if (!this.ready) return;
    var A = ANIM[clip] || ANIM.idle, D = this.body[dir] || this.body.front;
    if (!this.body[dir]) dir = 'front';
    var tt = A.loop ? t % A.len : Math.min(t, A.len - 0.001);
    var P = A.fn(tt, dir), S = SIGN[dir], I = this.imgs, parts = D.parts, J = D.joints, self = this;

    g.save();
    if (flip) g.scale(-1, 1);
    g.translate(P.x || 0, P.y || 0);
    g.scale(P.sx || 1, P.sy || 1);

    function sc(p) { return p.s || 1; }
    function leg(k) {
      var j = J[k], p = parts[k];
      g.save(); g.translate(j[0], j[1] + (P['lift' + k.slice(3)] || 0)); g.rotate((P[k] || 0) * S[k]);
      part(g, I[p.img], p, sc(p), p.far); g.restore();
    }
    function upper(fn) {
      g.save(); g.translate(J.hip[0], J.hip[1]); g.rotate(P.lean || 0); g.translate(-J.hip[0], -J.hip[1]); fn(); g.restore();
    }
    function arm(k, withWand) {
      var j = J[k === 'armMain' ? 'shMain' : 'shOff'], p = parts[k], s = sc(p), rot = (P[k] || 0) * S[k];
      g.save(); g.translate(j[0], j[1]); g.rotate(rot);
      var wandOnTop = withWand && dir === 'front';
      if (withWand && !wandOnTop) wandOf(p, s, rot);
      part(g, I[p.img], p, s, p.far);
      if (wandOnTop) wandOf(p, s, rot);
      g.restore();
    }
    function wandOf(p, s, armRot) {
      var id = self.gear.hand; if (!id) return;
      var W = GEAR[id], src = I[W.img], armSrc = I[p.img]; if (!src || !armSrc) return;
      var hx = (p.hand[0] - p.pivot[0]) * armSrc.w * s;
      var hy = (p.hand[1] - p.pivot[1]) * armSrc.h * s;
      var k = W.len / src.h;
      g.save(); g.translate(hx, hy); g.rotate(-armRot - (P.lean || 0) + (P.wand || 0) * S.wand);
      g.drawImage(p.far ? darkOf(src) : src.im, -W.grip[0] * src.w * k, -W.grip[1] * src.h * k, src.w * k, src.h * k);
      if (P.fx === 'spark') spark(g, 0, -W.grip[1] * src.h * k + 40, P.fxK, W.glow);
      g.restore();
    }
    function torso() {
      var p = parts.torso;
      g.save(); g.translate(J.neck[0], J.neck[1]); part(g, I[p.img], p, sc(p)); g.restore();
    }
    function backItem() {
      var id = self.gear.back; if (!id) return;
      var B = GEAR[id], W = B[dir], src = W && I[W.img]; if (!src) return;
      var tp = parts.torso, ts = sc(tp), tsrc = I[tp.img]; if (!tsrc) return;
      var tw = tsrc.w * ts, th = tsrc.h * ts;
      var ax = J.neck[0] - tp.pivot[0] * tw + W.cx * tw, ay = J.neck[1] - tp.pivot[1] * th + W.cy * th;
      var w = W.w * tw, h = w * src.h / src.w;
      var flap = B.wings ? Math.sin(t * TAU / (clip === 'walk' ? 0.6 : 1.6)) * 0.04 : 0;
      var sway = B.cape && clip === 'walk' ? Math.sin(t * TAU / 0.6) * 0.03 : 0;
      g.save(); g.translate(ax, ay); g.rotate(sway); g.scale(1 + flap, 1 - flap * 0.5);
      g.drawImage(src.im, -W.a[0] * w, -W.a[1] * h, w, h); g.restore();
    }
    // long hair: in front view the part below the chin hangs behind the body
    var longHair = dir === 'front' && parts.head.pivot[1] < 0.88;
    function head(behind) {
      var p = parts.head, s = sc(p), F = D.faces, expr = P.face || 'normal';
      var src = (F && (I[F[expr]] || I[F.normal])) || I[p.img]; if (!src) return;
      var w = src.w * s, h = src.h * s;
      g.save(); g.translate(J.neck[0], J.neck[1]); g.rotate(P.head || 0);
      g.translate(-p.pivot[0] * w, -p.pivot[1] * h);
      if (longHair) {
        var cut = (p.pivot[1] + 0.01) * h;
        g.beginPath();
        if (behind) g.rect(-w, cut, w * 3, h * 2); else g.rect(-w, -h, w * 3, h + cut);
        g.clip();
      }
      g.drawImage(src.im, 0, 0, w, h);
      if (behind) { g.restore(); return; }
      var H = self.gear.hat && GEAR[self.gear.hat][dir], hs = H && I[H.img];
      if (hs) {
        var An = D.anchor, u = An.u * w, hw = H.w * u, hh = hw * hs.h / hs.w;
        g.save(); g.translate(An.cx * w + H.dx * u, An.top * h + H.dy * u); g.rotate(H.rot || 0);
        g.drawImage(hs.im, -hw / 2, -H.at * hh, hw, hh); g.restore();
      }
      g.restore();
    }

    if (dir === 'front') {
      backItem();
      leg('legA'); leg('legB');
      upper(function () { if (longHair) head(true); torso(); arm('armOff'); arm('armMain', true); head(); });
    } else if (dir === 'back') {
      var cape = self.gear.back && GEAR[self.gear.back].cape;
      leg('legA'); leg('legB');
      upper(function () { arm('armMain', true); torso(); arm('armOff'); if (cape) backItem(); head(); if (!cape) backItem(); });
    } else {
      var raised = (P.armMain || 0) > 2;
      upper(function () { arm('armOff'); });
      leg('legA');
      upper(function () { backItem(); });
      leg('legB');
      upper(function () {
        torso();
        if (raised) { arm('armMain', true); head(); } else { head(); arm('armMain', true); }
      });
    }
    g.restore();

    if (P.tint) {
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-atop'; g.fillStyle = 'rgba(255,60,60,' + P.tint + ')';
      g.fillRect(0, 0, g.canvas.width, g.canvas.height); g.restore();
    }
  };

  function spark(g, x, y, k, color) {
    k = Math.max(0, Math.min(1, k));
    g.save(); g.globalCompositeOperation = 'lighter';
    var r = 60 + 160 * k, a = 1 - k;
    var grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(255,255,220,' + a + ')'); grd.addColorStop(0.4, color); grd.addColorStop(1, 'rgba(255,120,0,0)');
    g.globalAlpha = a; g.fillStyle = grd; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    for (var i = 0; i < 8; i++) {
      var an = i / 8 * TAU, d = 40 + 220 * k;
      g.fillStyle = '#fff3b0'; g.beginPath(); g.arc(x + Math.cos(an) * d, y + Math.sin(an) * d, 14 * (1 - k) + 4, 0, TAU); g.fill();
    }
    g.restore();
  }

  // ---------- frame sprites (MapleStory style: one 3/4 view facing left, flipped to face right) ----------
  // /img/magic/sprite/sprite.json (built by art/magic-academy/hf/maple/pack_sprites.py): per hero an atlas of
  // 270x360 frames (stored at `res` scale), clip -> frame indices, and per-frame gear transforms
  // [x, y, rot, s] = where the idle frame's hairline point lands (null = gear hidden, e.g. lying on the floor).
  var SPRITE_BASE = '/img/magic/sprite/';
  var SPRITE_FPS = 8, CHAR_H = 1850;
  var sprites = null, spritesP = null;

  function loadSprites() {
    if (!spritesP) {
      spritesP = fetch(SPRITE_BASE + 'sprite.json?v=' + (global.MAGIC_ART_VERSION || '1'))
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; })
        .then(function (j) { sprites = j; return j; });
    }
    return spritesP;
  }

  function loadImage(src) {
    return new Promise(function (res, rej) {
      var im = new Image();
      im.onload = function () { res(im); };
      im.onerror = function () { rej(new Error('load ' + src)); };
      im.src = src;
    });
  }

  function SpriteCharacter(heroId, gear) {
    this.heroId = heroId;
    this.sprite = true;
    this.gear = {};
    this.imgs = {};
    this.ready = false;
    var self = this;
    (gear || []).forEach(function (id) { var g = GEAR[id]; if (g) self.gear[g.slot] = id; });
  }

  SpriteCharacter.prototype.load = function () {
    var self = this;
    return Promise.all([loadManifest(), loadSprites()]).then(function (r) {
      self.def = sprites.heroes[self.heroId];
      var jobs = [loadImage(SPRITE_BASE + self.def.atlas + '?v=' + (global.MAGIC_ART_VERSION || '1'))];
      if (Object.keys(self.gear).length) jobs.push(loadAtlas(r[0].gear.atlas));
      return Promise.all(jobs);
    }).then(function (res) {
      self.atlas = res[0];
      if (res[1]) self.imgs = res[1];
      self.ready = true;
      return self;
    });
  };

  /** Moves the canvas from idle-frame space into the current frame (gear rides on the tracked head). */
  function viaHead(g, D, tr) {
    g.translate(tr[0], tr[1]); g.rotate(tr[2]); g.scale(tr[3], tr[3]);
    g.translate(-D.head.cx, -D.head.top);
  }

  /** Same contract as Character.draw, except `flip` means "face right" (the art faces left). */
  SpriteCharacter.prototype.draw = function (g, clip, t, dir, flip) {
    if (!this.ready) return;
    var D = this.def, C = D.clips, f = Math.floor(t * SPRITE_FPS), x = 0, sy = 1, tint = 0, fxK = -1, i;
    if (clip === 'walk') i = C.walk[f % C.walk.length];
    else if (clip === 'cast') {
      i = C.cast[Math.min(f, C.cast.length - 1)];
      fxK = (t - C.cast.length / SPRITE_FPS) / 0.35;
    } else if (clip === 'hurt') {
      var k = t / 0.9, hit = 1 - seg(k, 0.08, 0.7);
      i = C.hurt[Math.min(f, C.hurt.length - 1)];
      x = 40 * hit + Math.sin(k * 60) * 12 * (1 - seg(k, 0, 0.5));
      tint = k < 0.25 ? 0.45 * (1 - k / 0.25) : 0;
    } else if (clip === 'ko') i = C.ko[Math.min(f, C.ko.length - 1)];
    else if (clip === 'happy') i = C.happy[[0, 1, 2, 1][f % 4]];
    else { i = C.idle[0]; sy = 1 + 0.012 * Math.sin(t * TAU / 1.8); }

    var FW = sprites.frame[0], FH = sprites.frame[1], res = sprites.res || 1;
    var s = CHAR_H / (D.ground - D.top), tr = D.gear[i], I = this.imgs, self = this;
    g.save();
    if (flip) g.scale(-1, 1);
    g.translate(x, 0);
    g.scale(s, s * sy);
    g.translate(-D.feet, -D.ground);

    var bid = tr && self.gear.back, B = bid && GEAR[bid], BW = B && (B.sprite || B.front), bsrc = BW && I[BW.img];
    if (bsrc) {
      var T = D.torso, bw = BW.w * T.w, bh = bw * bsrc.h / bsrc.w;
      var flap = B.wings ? Math.sin(t * TAU / (clip === 'walk' ? 0.6 : 1.6)) * 0.04 : 0;
      var sway = B.cape && clip === 'walk' ? Math.sin(t * TAU / 0.75) * 0.03 : 0;
      g.save(); viaHead(g, D, tr);
      g.translate(T.cx - T.w / 2 + BW.cx * T.w, T.top + BW.cy * T.h); g.rotate(sway); g.scale(1 + flap, 1 - flap * 0.5);
      if (BW.mirror) { g.scale(-1, 1); g.drawImage(bsrc.im, -(1 - BW.a[0]) * bw, -BW.a[1] * bh, bw, bh); }
      else g.drawImage(bsrc.im, -BW.a[0] * bw, -BW.a[1] * bh, bw, bh);
      g.restore();
    }

    g.drawImage(this.atlas, (i % D.cols) * FW * res, Math.floor(i / D.cols) * FH * res, FW * res, FH * res, 0, 0, FW, FH);

    var hid = tr && self.gear.hat, HG = hid && GEAR[hid], H = HG && (HG.sprite || HG.front), hsrc = H && I[H.img];
    if (hsrc) {
      var u = D.head.u, hw = H.w * u, hh = hw * hsrc.h / hsrc.w;
      g.save(); viaHead(g, D, tr);
      g.drawImage(hsrc.im, D.head.cx + H.dx * u - hw / 2, D.head.top + H.dy * u - H.at * hh, hw, hh);
      g.restore();
    }

    // wand: floats in front of the hero, flies to the casting hand and fires from its tip
    var spk = fxK >= 0 && fxK <= 1, wid = tr && self.gear.hand, WD = wid && GEAR[wid], wsrc = WD && I[WD.img];
    if (wsrc) {
      var Hd = D.head, len = WD.len / 2000 * (D.ground - D.top), wk = len / wsrc.h;
      var fx0 = Hd.cx - 0.95 * Hd.u, fy0 = D.torso.top + 0.35 * D.torso.h + Math.sin(t * TAU / 2) * 6;
      var m = clip === 'cast' ? seg(t, 0.05, C.cast.length / SPRITE_FPS) * (1 - seg(t, 1.05, 1.3)) : 0;
      var wr = -0.35 + Math.sin(t * TAU / 3) * 0.08;
      g.save();
      g.translate(fx0 + (D.hand[0] - fx0) * m, fy0 + (D.hand[1] - fy0) * m);
      g.rotate(wr + (-1.2 - wr) * m);
      g.drawImage(wsrc.im, -WD.grip[0] * wsrc.w * wk, -WD.grip[1] * wsrc.h * wk, wsrc.w * wk, wsrc.h * wk);
      if (spk) { g.translate(0, -WD.grip[1] * wsrc.h * wk); g.scale(1 / s, 1 / s); spark(g, 0, 0, fxK, WD.glow); }
      g.restore();
    } else if (spk) {
      g.save(); g.translate(D.hand[0], D.hand[1]); g.scale(1 / s, 1 / s);
      spark(g, 0, 0, fxK, '#ffe48a');
      g.restore();
    }
    g.restore();

    if (tint) {
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-atop'; g.fillStyle = 'rgba(255,60,60,' + tint + ')';
      g.fillRect(0, 0, g.canvas.width, g.canvas.height); g.restore();
    }
  };

  // ---------- shared render loop for every hero canvas on the page ----------
  // Canvas box is 3:4 (134% of the hero box, overhanging up and sideways for hats and wings); the hero is drawn
  // BOX_H rig units tall with the feet ROOT_UP units above the bottom edge.
  var BOX_H = 2750, ROOT_UP = 130;
  var chars = {};
  var raf = 0;

  function charFor(hero, gearKey) {
    var key = hero + '|' + gearKey;
    if (!chars[key]) {
      var gear = gearKey ? gearKey.split(',') : [];
      var c = sprites && sprites.heroes[hero] ? new SpriteCharacter(hero, gear) : new Character(hero, gear);
      c.load().catch(function (e) { if (global.console) console.warn('[MagicRig]', e.message); });
      chars[key] = c;
    }
    return chars[key];
  }

  function stateOf(cv) {
    var hero = cv.parentNode && cv.closest('.ma-hero');
    var fighter = cv.closest('.ma-fighter');
    var dir = (hero && hero.getAttribute('data-dir')) || (fighter ? 'side' : 'front');
    var flip = !!(hero && hero.classList.contains('is-left')) && dir === 'side';
    var clip = 'idle';
    if (fighter) {
      if (fighter.classList.contains('is-ko')) clip = 'ko';
      else if (fighter.classList.contains('is-win')) clip = 'happy';
      else if (fighter.classList.contains('hit')) clip = 'hurt';
      else if (fighter.classList.contains('is-casting')) clip = 'cast';
    }
    if (hero && clip === 'idle') {
      if (hero.classList.contains('is-emote')) clip = 'happy';
      else if (hero.classList.contains('is-walking')) clip = 'walk';
    }
    var left = !!(hero && hero.classList.contains('is-left'));
    return { clip: clip, dir: dir, flip: flip, left: left, stamp: (fighter && fighter.getAttribute('data-anim')) || '' };
  }

  function frame(now) {
    raf = 0;
    var list = document.querySelectorAll('canvas.ma-hero-rig');
    if (!list.length) return;
    var dpr = Math.min(2, global.devicePixelRatio || 1);
    for (var i = 0; i < list.length; i++) {
      var cv = list[i];
      var cw = cv.clientWidth, ch = cv.clientHeight;
      if (!cw || !ch) continue;
      var W = Math.round(cw * dpr), H = Math.round(ch * dpr);
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      var c = charFor(cv.getAttribute('data-hero') || 'wizard', cv.getAttribute('data-gear') || '');
      if (!c.ready) continue;
      var st = stateOf(cv), key = st.clip + st.stamp;
      if (cv._key !== key) { cv._key = key; cv._t0 = now; }
      if (cv._phase == null) cv._phase = Math.random() * 3;
      var clip = st.clip, t = (now - cv._t0) / 1000;
      var A = ANIM[clip];
      if (A && !A.loop && clip !== 'ko' && t > A.len + 0.15) clip = 'idle';
      if (clip === 'walk') t *= 1.5;
      if (clip === 'idle' || clip === 'walk') t += cv._phase;
      var g = cv.getContext('2d'), k = H / BOX_H;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      g.setTransform(k, 0, 0, k, W / 2, H - ROOT_UP * k);
      c.draw(g, clip, t, st.dir, c.sprite ? !st.left : st.flip);
    }
    raf = requestAnimationFrame(frame);
  }

  function kick() {
    if (!raf) raf = requestAnimationFrame(frame);
  }

  /** Call after inserting hero canvases into the DOM (cheap; the loop stops by itself when none remain). */
  function refresh() {
    Promise.all([loadManifest(), loadSprites()]).then(kick, function (e) { if (global.console) console.warn('[MagicRig]', e.message); });
  }

  function watch() {
    if (document.querySelector('canvas.ma-hero-rig')) refresh();
    new MutationObserver(function () {
      if (!raf && document.querySelector('canvas.ma-hero-rig')) refresh();
    }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.body) watch();
  else document.addEventListener('DOMContentLoaded', watch);

  global.MagicRig = { GEAR: GEAR, ANIM: ANIM, Character: Character, refresh: refresh, hasGear: function (id) { return !!GEAR[id]; } };
})(window);
