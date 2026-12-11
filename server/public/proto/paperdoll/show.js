(function () {
  var FPS = 8;
  var state = { clip: 'idle', flip: 0, outfit: 'suit', hair: 'none', t0: 0 };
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
    var list = C[clip] || C.idle;
    if (clip === 'walk') return list[f % list.length];
    if (clip === 'happy') return list[[0, 0, 0, 0][f % 4] ? 0 : 0] || list[0];
    return list[Math.min(f, list.length - 1)];
  }

  function cell(i) {
    var cw = motion.cell[0], ch = motion.cell[1];
    return [(i % motion.cols) * cw, Math.floor(i / motion.cols) * ch, cw, ch];
  }

  function blit(g, im, rect, dx, dy, dw, dh) {
    if (!im) return;
    g.drawImage(im, rect[0], rect[1], rect[2], rect[3], dx, dy, dw, dh);
  }

  function draw() {
    var cv = document.getElementById('c');
    var g = cv.getContext('2d');
    var now = performance.now() / 1000;
    if (!state.t0) state.t0 = now;
    var t = now - state.t0;
    if (state.clip === 'walk') t *= 1.35;
    var i = frameIndex(state.clip, t);
    var rect = cell(i);
    var cw = rect[2], ch = rect[3];
    var scale = Math.min(cv.width / cw, (cv.height - 48) / ch) * 0.9;
    var dw = cw * scale, dh = ch * scale;
    var feet = motion.feet;

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    g.save();
    g.translate(cv.width / 2, cv.height - 28);
    if (state.flip) g.scale(-1, 1);
    g.translate(-feet[0] * scale, -feet[1] * scale);

    blit(g, images.body, rect, 0, 0, dw, dh);
    var outfit = state.outfit;
    if (outfit === 'mint') {
      blit(g, images.mint, rect, 0, 0, dw, dh);
    } else if (outfit === 'both' || outfit === 'top') {
      blit(g, images.top, rect, 0, 0, dw, dh);
    }
    if (outfit === 'both' || outfit === 'bottom') {
      blit(g, images.bottom, rect, 0, 0, dw, dh);
    }
    if (state.hair === 'short') blit(g, images.hairShort, rect, 0, 0, dw, dh);
    if (state.hair === 'spike') blit(g, images.hairSpike, rect, 0, 0, dw, dh);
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

  fetch('show.json?v=2').then(function (r) { return r.json(); }).then(function (j) {
    motion = j;
    var v = '?v=3';
    return Promise.all([
      loadImage('show_body.png' + v),
      loadImage('show_top.png' + v),
      loadImage('show_bottom.png' + v),
      loadImage('show_mint.png' + v),
      loadImage('show_hair_short.png' + v),
      loadImage('show_hair_spike.png' + v)
    ]);
  }).then(function (ims) {
    images.body = ims[0];
    images.top = ims[1];
    images.bottom = ims[2];
    images.mint = ims[3];
    images.hairShort = ims[4];
    images.hairSpike = ims[5];
    bind();
    requestAnimationFrame(draw);
  }).catch(function (e) {
    document.querySelector('p').textContent = '시트를 불러오지 못했습니다. ' + e.message;
  });
})();
