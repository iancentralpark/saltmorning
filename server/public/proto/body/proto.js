(function () {
  var FPS = 8, CHAR_H = 1850, BOX_H = 2750, ROOT_UP = 130, TAU = Math.PI * 2;
  var OUTFITS = {
    base: null,
    red: [168, 42, 52],
    mint: [36, 148, 126]
  };
  var state = { who: 'wizard', clip: 'idle', flip: 0, outfit: 'base', t0: 0 };
  var pack = null;
  var images = {};
  var masks = {};
  var scratch = document.createElement('canvas');
  var scratchG = scratch.getContext('2d', { willReadFrequently: true });

  function ease(x) { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }
  function seg(k, a, b) { return ease((k - a) / (b - a)); }

  function loadImage(src) {
    return new Promise(function (res, rej) {
      var im = new Image();
      im.onload = function () { res(im); };
      im.onerror = function () { rej(new Error(src)); };
      im.src = src;
    });
  }

  function skin(r, g, b) { return r > 185 && g > 140 && b > 105 && r > b - 5 && g > b - 25 && r - g < 90; }
  function gold(r, g, b) { return r > 160 && g > 95 && b < 140 && r > b + 30 && r > g - 15; }
  function orange(r, g, b) { return r > 140 && b < 120 && r > g + 20 && r > b + 40; }
  function outline(r, g, b) { return r + g + b < 80; }
  function purple(r, g, b) { return b > 55 && b > r - 5 && b > g - 20 && r < 190 && g < 170; }
  function blue(r, g, b) { return b > 40 && b > r + 8 && r < 160 && g < 170 && b + 25 > g && !orange(r, g, b); }
  function hairPurple(r, g, b) { return b > 60 && b > r && b > g - 8 && r < 175; }

  function hairMask(data, w, h, tr) {
    var hair = new Uint8Array(w * h);
    var hx, hy, rot, sc;
    if (tr) { hx = tr[0]; hy = tr[1]; rot = tr[2]; sc = tr[3]; }
    else {
      var sx = 0, sy = 0, n = 0;
      for (var p = 0; p < w * h; p++) {
        var i = p * 4;
        if (data[i + 3] > 20 && skin(data[i], data[i + 1], data[i + 2])) { sx += p % w; sy += (p / w) | 0; n++; }
      }
      hx = sx / Math.max(n, 1); hy = sy / Math.max(n, 1) - 28; rot = 0; sc = 1;
    }
    var c = Math.cos(-rot), s = Math.sin(-rot);
    function local(x, y) {
      var dx = x - hx, dy = y - hy;
      return [(dx * c - dy * s) / sc, (dx * s + dy * c) / sc];
    }
    var q = [];
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var o = (y * w + x) * 4;
        if (data[o + 3] < 20 || !hairPurple(data[o], data[o + 1], data[o + 2])) continue;
        var L = local(x, y);
        if (L[1] < 16 && Math.abs(L[0]) < 78) { hair[y * w + x] = 1; q.push(x, y); }
      }
    }
    for (var qi = 0; qi < q.length; qi += 2) {
      var x0 = q[qi], y0 = q[qi + 1];
      var ns = [x0 + 1, y0, x0 - 1, y0, x0, y0 + 1, x0, y0 - 1];
      for (var k = 0; k < 8; k += 2) {
        var nx = ns[k], ny = ns[k + 1];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || hair[ny * w + nx]) continue;
        var o2 = (ny * w + nx) * 4;
        var r = data[o2], g = data[o2 + 1], b = data[o2 + 2], a = data[o2 + 3];
        if (a < 20 || skin(r, g, b) || outline(r, g, b) || gold(r, g, b) || !hairPurple(r, g, b)) continue;
        var L2 = local(nx, ny);
        if (L2[1] > 20 && Math.abs(L2[0]) < 40) continue;
        hair[ny * w + nx] = 1;
        q.push(nx, ny);
      }
    }
    return hair;
  }

  function buildMask(hero, data, w, h, tr) {
    var hair = hero === 'witch' ? hairMask(data, w, h, tr) : null;
    var mask = new Uint8Array(w * h);
    for (var p = 0; p < w * h; p++) {
      var o = p * 4;
      var r = data[o], g = data[o + 1], b = data[o + 2], a = data[o + 3];
      if (a < 20 || skin(r, g, b) || gold(r, g, b) || orange(r, g, b) || outline(r, g, b)) continue;
      if (hero === 'wizard') { if (blue(r, g, b)) mask[p] = 1; }
      else if (!hair[p] && purple(r, g, b)) mask[p] = 1;
    }
    for (var pass = 0; pass < 2; pass++) {
      var next = mask.slice();
      for (var y = 1; y < h - 1; y++) {
        for (var x = 1; x < w - 1; x++) {
          var p2 = y * w + x;
          if (mask[p2]) continue;
          var o3 = p2 * 4;
          var r2 = data[o3], g2 = data[o3 + 1], b2 = data[o3 + 2], a2 = data[o3 + 3];
          if (a2 < 20 || skin(r2, g2, b2) || gold(r2, g2, b2) || orange(r2, g2, b2) || outline(r2, g2, b2)) continue;
          if (hair && hair[p2]) continue;
          var near = mask[p2 - 1] + mask[p2 + 1] + mask[p2 - w] + mask[p2 + w];
          if (near >= 3) next[p2] = 1;
        }
      }
      mask = next;
    }
    return mask;
  }

  function prepare() {
    var sw = Math.round(pack.frame[0] * (pack.res || 1));
    var sh = Math.round(pack.frame[1] * (pack.res || 1));
    scratch.width = sw; scratch.height = sh;
    ['wizard', 'witch'].forEach(function (hero) {
      var D = pack.heroes[hero];
      var atlas = images[D.atlas];
      masks[hero] = [];
      for (var i = 0; i < 20; i++) {
        scratchG.clearRect(0, 0, sw, sh);
        scratchG.drawImage(atlas, (i % D.cols) * sw, Math.floor(i / D.cols) * sh, sw, sh, 0, 0, sw, sh);
        var data = scratchG.getImageData(0, 0, sw, sh).data;
        var g = D.gear[i];
        var tr = g ? [g[0] * (pack.res || 1), g[1] * (pack.res || 1), g[2], Math.max(g[3], 0.2)] : null;
        masks[hero][i] = buildMask(hero, data, sw, sh, tr);
      }
    });
  }

  function paintOutfit(hero, frame, rgb) {
    var sw = scratch.width, sh = scratch.height;
    var img = scratchG.getImageData(0, 0, sw, sh);
    var d = img.data, m = masks[hero][frame];
    for (var p = 0; p < m.length; p++) {
      if (!m[p]) continue;
      var o = p * 4;
      var lum = (0.3 * d[o] + 0.59 * d[o + 1] + 0.11 * d[o + 2]) / 255;
      var k = Math.max(0.32, Math.min(1.65, lum / 0.30));
      d[o] = Math.min(255, rgb[0] * k);
      d[o + 1] = Math.min(255, rgb[1] * k);
      d[o + 2] = Math.min(255, rgb[2] * k);
    }
    scratchG.putImageData(img, 0, 0);
  }

  function frameIndex(D, clip, t) {
    var C = D.clips, f = Math.floor(t * FPS);
    if (clip === 'walk') return C.walk[f % C.walk.length];
    if (clip === 'cast') return C.cast[Math.min(f, C.cast.length - 1)];
    if (clip === 'hurt') return C.hurt[Math.min(f, C.hurt.length - 1)];
    if (clip === 'ko') return C.ko[Math.min(f, C.ko.length - 1)];
    if (clip === 'happy') return C.happy[[0, 1, 2, 1][f % 4]];
    return C.idle[0];
  }

  function draw() {
    var cv = document.getElementById('c');
    var g = cv.getContext('2d');
    var now = performance.now() / 1000;
    if (!state.t0) state.t0 = now;
    var t = now - state.t0;
    var clip = state.clip;
    if (clip === 'walk') t *= 1.5;
    var D = pack.heroes[state.who];
    var i = frameIndex(D, clip, t);
    var x = 0, sy = 1, tint = 0;
    if (clip === 'hurt') {
      var k = t / 0.9, hit = 1 - seg(k, 0.08, 0.7);
      x = 40 * hit + Math.sin(k * 60) * 12 * (1 - seg(k, 0, 0.5));
      tint = k < 0.25 ? 0.45 * (1 - k / 0.25) : 0;
    } else if (clip === 'idle') {
      sy = 1 + 0.012 * Math.sin(t * TAU / 1.8);
    }

    var FW = pack.frame[0], FH = pack.frame[1], res = pack.res || 1;
    var sw = Math.round(FW * res), sh = Math.round(FH * res);
    var atlas = images[D.atlas];
    scratchG.clearRect(0, 0, sw, sh);
    scratchG.drawImage(atlas, (i % D.cols) * sw, Math.floor(i / D.cols) * sh, sw, sh, 0, 0, sw, sh);
    var rgb = OUTFITS[state.outfit];
    if (rgb) paintOutfit(state.who, i, rgb);

    var s = CHAR_H / (D.ground - D.top);
    var ksc = cv.height / BOX_H;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    g.setTransform(ksc, 0, 0, ksc, cv.width / 2, cv.height - ROOT_UP * ksc);
    g.save();
    if (state.flip) g.scale(-1, 1);
    g.translate(x, 0);
    g.scale(s, s * sy);
    g.translate(-D.feet, -D.ground);
    g.drawImage(scratch, 0, 0, FW, FH);
    g.restore();
    if (tint) {
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-atop';
      g.fillStyle = 'rgba(255,60,60,' + tint + ')';
      g.fillRect(0, 0, cv.width, cv.height);
      g.restore();
    }
    requestAnimationFrame(draw);
  }

  function bind() {
    document.body.addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var key = btn.getAttribute('data-k');
      state[key] = key === 'flip' ? Number(btn.getAttribute('data-v')) : btn.getAttribute('data-v');
      state.t0 = performance.now() / 1000;
      var row = btn.parentNode.querySelectorAll('button');
      for (var n = 0; n < row.length; n++) row[n].classList.toggle('on', row[n] === btn);
    });
  }

  fetch('../../img/magic/sprite/sprite.json').then(function (r) { return r.json(); }).then(function (j) {
    pack = j;
    return Promise.all(['hero_wizard.webp', 'hero_witch.webp'].map(function (name) {
      return loadImage('../../img/magic/sprite/' + name + '?v=17').then(function (im) { images[name] = im; });
    }));
  }).then(function () {
    prepare();
    bind();
    requestAnimationFrame(draw);
  }).catch(function (e) {
    document.querySelector('p').textContent = '그림을 불러오지 못했습니다. ' + e.message;
  });
})();
