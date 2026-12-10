(function () {
  var FPS = 8;
  var state = { clip: 'idle', flip: 0, outfit: 'base', body: 'suit', t0: 0 };
  var motion = null;
  var images = {};

  function loadImage(src) {
    return new Promise(function (res, rej) {
      var im = new Image();
      im.onload = function () { res(im); };
      im.onerror = function () { rej(new Error(src)); };
      im.src = src;
    });
  }

  function frameIndex(clip, t) {
    var C = motion.clips;
    var f = Math.floor(t * FPS);
    if (clip === 'walk') return C.walk[f % C.walk.length];
    if (clip === 'cast') return C.cast[Math.min(f, C.cast.length - 1)];
    if (clip === 'hurt') return C.hurt[Math.min(f, C.hurt.length - 1)];
    if (clip === 'ko') return C.ko[Math.min(f, C.ko.length - 1)];
    if (clip === 'happy') return C.happy[[0, 1, 2, 1][f % 4]];
    return C.idle[0];
  }

  function cell(i) {
    var cw = motion.cell[0], ch = motion.cell[1];
    return [(i % motion.cols) * cw, Math.floor(i / motion.cols) * ch, cw, ch];
  }

  function blit(g, im, rect, dx, dy, dw, dh) {
    g.drawImage(im, rect[0], rect[1], rect[2], rect[3], dx, dy, dw, dh);
  }

  function draw() {
    var cv = document.getElementById('c');
    var g = cv.getContext('2d');
    var now = performance.now() / 1000;
    if (!state.t0) state.t0 = now;
    var t = now - state.t0;
    if (state.clip === 'walk') t *= 1.5;
    var i = frameIndex(state.clip, t);
    var rect = cell(i);
    var cw = rect[2], ch = rect[3];
    var scale = Math.min(cv.width / cw, (cv.height - 40) / ch) * 0.92;
    var dw = cw * scale, dh = ch * scale;
    var suit = state.body === 'suit';
    var feet = suit ? [108, 270] : motion.feet;

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    g.save();
    g.translate(cv.width / 2, cv.height - 36);
    if (state.flip) g.scale(-1, 1);
    g.translate(-feet[0] * scale, -feet[1] * scale);

    blit(g, suit ? images.suit : images.base, rect, 0, 0, dw, dh);
    var punchTop = !suit && (state.outfit === 'top' || state.outfit === 'both' || state.outfit === 'off');
    var punchBottom = !suit && (state.outfit === 'bottom' || state.outfit === 'both' || state.outfit === 'off');
    if (punchTop || punchBottom) {
      g.globalCompositeOperation = 'destination-out';
      if (punchTop) blit(g, images.maskTop, rect, 0, 0, dw, dh);
      if (punchBottom) blit(g, images.maskBottom, rect, 0, 0, dw, dh);
      g.globalCompositeOperation = 'source-over';
    }
    if (!suit && (state.outfit === 'top' || state.outfit === 'both')) blit(g, images.top, rect, 0, 0, dw, dh);
    if (!suit && (state.outfit === 'bottom' || state.outfit === 'both')) blit(g, images.bottom, rect, 0, 0, dw, dh);
    g.restore();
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

  fetch('motion.json').then(function (r) { return r.json(); }).then(function (j) {
    motion = j;
    return Promise.all([
      loadImage(j.sheet + '?v=1'),
      loadImage('blaze_bodysuit_sheet.png?v=3'),
      loadImage('mask_top.png?v=2'),
      loadImage('mask_bottom.png?v=2'),
      loadImage('top_ivory.png?v=2'),
      loadImage('bottom_navy.png?v=2')
    ]);
  }).then(function (ims) {
    images.base = ims[0];
    images.suit = ims[1];
    images.maskTop = ims[2];
    images.maskBottom = ims[3];
    images.top = ims[4];
    images.bottom = ims[5];
    bind();
    requestAnimationFrame(draw);
  }).catch(function (e) {
    document.querySelector('p').textContent = '시트를 불러오지 못했습니다. ' + e.message;
  });
})();
