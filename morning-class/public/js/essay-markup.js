/* Essay Red Pen — Class Tool */
(function () {
  'use strict';

  var RED = '#dc2626';
  var S = {
    stage: 'upload',
    source: null,
    corners: null,
    cropScale: 1,
    croppedUrl: null,
    croppedImg: null,
    words: [],
    fullText: '',
    annotations: [],
    overall: '',
    improved: '',
    selectedId: null,
    showMarkup: true,
    showBoxes: false,
    opacity: 1,
    zoom: 1,
    panX: 0,
    panY: 0,
    layouts: [],
    busy: false,
    abort: null,
    runId: 0
  };

  var cropCanvas = document.getElementById('cropCanvas');
  var cropCtx = cropCanvas.getContext('2d');
  var viewCanvas = document.getElementById('viewCanvas');
  var viewCtx = viewCanvas.getContext('2d');
  var drag = null;

  function token() {
    return localStorage.getItem('salt_teacher_token')
      || sessionStorage.getItem('salt_teacher_token')
      || localStorage.getItem('salt_admin_token')
      || sessionStorage.getItem('salt_admin_token')
      || localStorage.getItem('mrpark_teacher_token')
      || '';
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = opts.headers || {};
    if (token()) headers.Authorization = 'Bearer ' + token();
    if (opts.json) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.json);
    }
    return fetch('/api' + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body,
      signal: opts.signal
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error((d && d.error) || r.statusText || 'Request failed');
        return d;
      });
    });
  }

  function friendlyError(e) {
    if (!e) return 'Something went wrong.';
    if (e.name === 'AbortError') return 'Cancelled.';
    var m = String(e.message || e);
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Network error — check your connection and try again.';
    if (/Gemini is required|GEMINI/i.test(m)) return 'Gemini OCR is not configured. Ask an admin for GEMINI_API_KEY.';
    if (/Claude is required|ANTHROPIC/i.test(m)) return 'Claude marking is not configured. Ask an admin for ANTHROPIC_API_KEY.';
    if (/too large/i.test(m)) return 'Image is too large. Re-crop or use a smaller photo.';
    return m;
  }

  function $(id) { return document.getElementById(id); }
  function show(el, on) { el.classList.toggle('hidden', !on); }
  function setStatus(msg, err) {
    var box = $('statusBox');
    if (!msg) { show(box, false); return; }
    box.textContent = msg;
    box.classList.toggle('err', !!err);
    show(box, true);
  }

  function setBusy(on) {
    S.busy = on;
    $('runBtn').disabled = on || !S.croppedImg;
    $('cropApplyBtn').disabled = on;
    $('downloadBtn').disabled = on || !S.croppedImg;
    show($('cancelBtn'), on);
    $('runBtn').textContent = on ? 'Working…' : 'Run OCR & mark';
  }

  function setStage(name) {
    S.stage = name;
    show($('uploadStage'), name === 'upload');
    show($('cropStage'), name === 'crop');
    show($('viewStage'), name === 'view');
  }

  // ---- image load / crop ----

  function loadImageFromFile(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type)) return reject(new Error('Choose a JPEG, PNG, or WebP image.'));
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var maxEdge = 2800;
        var long = Math.max(img.width, img.height);
        if (long <= maxEdge) return resolve({ img: img, url: url });
        var scale = maxEdge / long;
        var c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (blob) {
          if (!blob) return reject(new Error('Could not resize that image.'));
          var next = URL.createObjectURL(blob);
          var out = new Image();
          out.onload = function () { resolve({ img: out, url: next }); };
          out.onerror = function () { reject(new Error('Could not read that image.')); };
          out.src = next;
        }, 'image/jpeg', 0.9);
      };
      img.onerror = function () { reject(new Error('Could not read that image.')); };
      img.src = url;
    });
  }

  function defaultCorners(w, h) {
    var ix = w * 0.08;
    var iy = h * 0.08;
    return [
      { x: ix, y: iy },
      { x: w - ix, y: iy },
      { x: w - ix, y: h - iy },
      { x: ix, y: h - iy }
    ];
  }

  function fitCropCanvas() {
    if (!S.source) return;
    var vp = $('cropViewport');
    var maxW = vp.clientWidth;
    var maxH = vp.clientHeight;
    var scale = Math.min(maxW / S.source.width, maxH / S.source.height, 1);
    S.cropScale = scale;
    cropCanvas.width = Math.round(S.source.width * scale);
    cropCanvas.height = Math.round(S.source.height * scale);
    cropCanvas.style.left = Math.max(0, (maxW - cropCanvas.width) / 2) + 'px';
    cropCanvas.style.top = Math.max(0, (maxH - cropCanvas.height) / 2) + 'px';
    cropCanvas.style.transform = 'none';
    drawCrop();
  }

  function drawCrop() {
    if (!S.source || !S.corners) return;
    var s = S.cropScale;
    cropCtx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
    cropCtx.drawImage(S.source, 0, 0, cropCanvas.width, cropCanvas.height);
    cropCtx.fillStyle = 'rgba(15,23,42,.35)';
    cropCtx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
    cropCtx.save();
    cropCtx.beginPath();
    S.corners.forEach(function (c, i) {
      var x = c.x * s;
      var y = c.y * s;
      if (i === 0) cropCtx.moveTo(x, y); else cropCtx.lineTo(x, y);
    });
    cropCtx.closePath();
    cropCtx.clip();
    cropCtx.drawImage(S.source, 0, 0, cropCanvas.width, cropCanvas.height);
    cropCtx.restore();
    cropCtx.strokeStyle = '#1f4a98';
    cropCtx.lineWidth = 2;
    cropCtx.beginPath();
    S.corners.forEach(function (c, i) {
      var x = c.x * s;
      var y = c.y * s;
      if (i === 0) cropCtx.moveTo(x, y); else cropCtx.lineTo(x, y);
    });
    cropCtx.closePath();
    cropCtx.stroke();
    S.corners.forEach(function (c) {
      cropCtx.beginPath();
      cropCtx.arc(c.x * s, c.y * s, 8, 0, Math.PI * 2);
      cropCtx.fillStyle = '#fff';
      cropCtx.fill();
      cropCtx.strokeStyle = '#1f4a98';
      cropCtx.lineWidth = 2;
      cropCtx.stroke();
    });
  }

  function hitCorner(mx, my) {
    var s = S.cropScale;
    for (var i = 0; i < 4; i++) {
      var dx = mx - S.corners[i].x * s;
      var dy = my - S.corners[i].y * s;
      if (dx * dx + dy * dy <= 14 * 14) return i;
    }
    return -1;
  }

  function solveHomography(src, dst) {
    var A = [];
    var b = [];
    for (var i = 0; i < 4; i++) {
      var x = src[i].x;
      var y = src[i].y;
      var u = dst[i].x;
      var v = dst[i].y;
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
      b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
      b.push(v);
    }
    var h = solve8(A, b);
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }

  function solve8(A, b) {
    var M = A.map(function (row, i) { return row.concat([b[i]]); });
    var n = 8;
    for (var col = 0; col < n; col++) {
      var pivot = col;
      for (var r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
      var tmp = M[col]; M[col] = M[pivot]; M[pivot] = tmp;
      var div = M[col][col] || 1e-12;
      for (var c = col; c <= n; c++) M[col][c] /= div;
      for (r = 0; r < n; r++) {
        if (r === col) continue;
        var f = M[r][col];
        for (c = col; c <= n; c++) M[r][c] -= f * M[col][c];
      }
    }
    return M.map(function (row) { return row[n]; });
  }

  function invert3(H) {
    var a = H[0]; var b = H[1]; var c = H[2];
    var d = H[3]; var e = H[4]; var f = H[5];
    var g = H[6]; var h = H[7]; var i = H[8];
    var A = e * i - f * h;
    var B = f * g - d * i;
    var C = d * h - e * g;
    var D = c * h - b * i;
    var E = a * i - c * g;
    var F = b * g - a * h;
    var G = b * f - c * e;
    var Hh = c * d - a * f;
    var I = a * e - b * d;
    var det = a * A + b * B + c * C || 1e-12;
    return [A / det, D / det, G / det, B / det, E / det, Hh / det, C / det, F / det, I / det];
  }

  function applyH(H, x, y) {
    var w = H[6] * x + H[7] * y + H[8];
    return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w };
  }

  function warpToBlob() {
    var tl = S.corners[0];
    var tr = S.corners[1];
    var br = S.corners[2];
    var bl = S.corners[3];
    var width = Math.max(40, Math.round((dist(tl, tr) + dist(bl, br)) / 2));
    var height = Math.max(40, Math.round((dist(tl, bl) + dist(tr, br)) / 2));
    var long = Math.max(width, height);
    var cap = 1600;
    if (long > cap) {
      var s = cap / long;
      width = Math.max(40, Math.round(width * s));
      height = Math.max(40, Math.round(height * s));
    }
    var src = S.corners;
    var dst = [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height }
    ];
    var H = solveHomography(dst, src);
    var out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    var ctx = out.getContext('2d');
    var srcCanvas = document.createElement('canvas');
    srcCanvas.width = S.source.width;
    srcCanvas.height = S.source.height;
    srcCanvas.getContext('2d').drawImage(S.source, 0, 0);
    var srcData = srcCanvas.getContext('2d').getImageData(0, 0, srcCanvas.width, srcCanvas.height);
    var dstData = ctx.createImageData(width, height);
    var sw = srcCanvas.width;
    var sh = srcCanvas.height;
    var sd = srcData.data;
    var dd = dstData.data;

    return new Promise(function (resolve, reject) {
      var y = 0;
      var chunk = 24;
      function step() {
        var yEnd = Math.min(height, y + chunk);
        for (; y < yEnd; y++) {
          for (var x = 0; x < width; x++) {
            var p = applyH(H, x + 0.5, y + 0.5);
            var sx = p.x | 0;
            var sy = p.y | 0;
            if (sx < 0 || sy < 0 || sx >= sw || sy >= sh) continue;
            var i = (sy * sw + sx) * 4;
            var o = (y * width + x) * 4;
            dd[o] = sd[i];
            dd[o + 1] = sd[i + 1];
            dd[o + 2] = sd[i + 2];
            dd[o + 3] = 255;
          }
        }
        if (y < height) {
          setStatus('Straightening page… ' + Math.round((y / height) * 100) + '%');
          setTimeout(step, 0);
          return;
        }
        ctx.putImageData(dstData, 0, 0);
        out.toBlob(function (blob) {
          if (!blob) return reject(new Error('Could not straighten the page.'));
          var url = URL.createObjectURL(blob);
          var img = new Image();
          img.onload = function () { resolve({ blob: blob, url: url, img: img }); };
          img.onerror = function () { reject(new Error('Could not straighten the page.')); };
          img.src = url;
        }, 'image/jpeg', 0.9);
      }
      step();
    });
  }

  function dist(a, b) {
    var dx = a.x - b.x;
    var dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  // ---- viewer / markup ----

  function wordBoxPx(w) {
    var box = w.box_2d;
    var W = S.croppedImg.width;
    var H = S.croppedImg.height;
    return {
      x: (box[1] / 1000) * W,
      y: (box[0] / 1000) * H,
      w: ((box[3] - box[1]) / 1000) * W,
      h: ((box[2] - box[0]) / 1000) * H
    };
  }

  function unionBox(indices) {
    var xs = [];
    var ys = [];
    var x2 = [];
    var y2 = [];
    indices.forEach(function (i) {
      var w = S.words[i];
      if (!w) return;
      var b = wordBoxPx(w);
      xs.push(b.x); ys.push(b.y); x2.push(b.x + b.w); y2.push(b.y + b.h);
    });
    if (!xs.length) return null;
    return {
      x: Math.min.apply(null, xs),
      y: Math.min.apply(null, ys),
      w: Math.max.apply(null, x2) - Math.min.apply(null, xs),
      h: Math.max.apply(null, y2) - Math.min.apply(null, ys)
    };
  }

  function buildLayouts() {
    var items = [];
    S.annotations.forEach(function (a) {
      if (a.hidden) return;
      var box = unionBox(a.target_word_indices);
      if (!box) return;
      var label = (a.code === '^' ? '^ ' : a.code + ' ') + (a.correction || '');
      items.push({
        id: a.id,
        a: a,
        box: box,
        label: label.trim(),
        labelX: box.x + box.w / 2,
        labelY: box.y - 8,
        pillW: 0,
        pillH: 22
      });
    });
    viewCtx.font = '700 22px Caveat, cursive';
    items.forEach(function (it) {
      it.pillW = Math.max(28, viewCtx.measureText(it.label).width + 14);
    });
    items.sort(function (x, y) { return x.labelY - y.labelY || x.labelX - y.labelX; });
    for (var i = 0; i < items.length; i++) {
      for (var j = 0; j < i; j++) {
        var A = items[i];
        var B = items[j];
        var ax1 = A.labelX - A.pillW / 2;
        var ax2 = A.labelX + A.pillW / 2;
        var bx1 = B.labelX - B.pillW / 2;
        var bx2 = B.labelX + B.pillW / 2;
        if (ax1 < bx2 && ax2 > bx1 && Math.abs(A.labelY - B.labelY) < 24) {
          A.labelY = B.labelY - 26;
        }
      }
      if (items[i].labelY < 16) items[i].labelY = 16;
    }
    S.layouts = items;
  }

  function fitView() {
    if (!S.croppedImg) return;
    var vp = $('viewViewport');
    var pad = 24;
    var zx = (vp.clientWidth - pad) / S.croppedImg.width;
    var zy = (vp.clientHeight - pad) / S.croppedImg.height;
    S.zoom = Math.min(1.5, Math.max(0.15, Math.min(zx, zy)));
    S.panX = (vp.clientWidth - S.croppedImg.width * S.zoom) / 2;
    S.panY = (vp.clientHeight - S.croppedImg.height * S.zoom) / 2;
    applyViewTransform();
    redrawView();
  }

  function applyViewTransform() {
    viewCanvas.style.transform = 'translate(' + S.panX + 'px,' + S.panY + 'px) scale(' + S.zoom + ')';
  }

  function redrawView() {
    if (!S.croppedImg) return;
    var W = S.croppedImg.width;
    var H = S.croppedImg.height;
    viewCanvas.width = W;
    viewCanvas.height = H;
    viewCtx.clearRect(0, 0, W, H);
    viewCtx.globalAlpha = S.opacity;
    viewCtx.drawImage(S.croppedImg, 0, 0);
    viewCtx.globalAlpha = 1;

    if (S.showBoxes) {
      viewCtx.strokeStyle = 'rgba(31,74,152,.55)';
      viewCtx.lineWidth = 1;
      S.words.forEach(function (w) {
        var b = wordBoxPx(w);
        viewCtx.strokeRect(b.x, b.y, b.w, b.h);
      });
    }

    if (!S.showMarkup) return;
    buildLayouts();
    S.layouts.forEach(function (it) {
      var a = it.a;
      var box = it.box;
      var selected = S.selectedId === a.id;
      viewCtx.save();
      if (selected) {
        viewCtx.shadowColor = 'rgba(220,38,38,.35)';
        viewCtx.shadowBlur = 10;
      }
      if (a.error_type === 'deletion') {
        viewCtx.strokeStyle = RED;
        viewCtx.lineWidth = 2.2;
        viewCtx.beginPath();
        viewCtx.moveTo(box.x - 2, box.y + box.h * 0.55);
        viewCtx.lineTo(box.x + box.w + 2, box.y + box.h * 0.45);
        viewCtx.stroke();
      } else if (a.error_type === 'insertion') {
        viewCtx.fillStyle = RED;
        viewCtx.beginPath();
        var cx = box.x - 2;
        var cy = box.y + box.h;
        viewCtx.moveTo(cx, cy);
        viewCtx.lineTo(cx - 6, cy + 10);
        viewCtx.lineTo(cx + 6, cy + 10);
        viewCtx.closePath();
        viewCtx.fill();
      } else {
        viewCtx.strokeStyle = RED;
        viewCtx.lineWidth = selected ? 2.4 : 1.8;
        viewCtx.beginPath();
        viewCtx.ellipse(box.x + box.w / 2, box.y + box.h / 2, Math.max(10, box.w * 0.62), Math.max(8, box.h * 0.7), -0.12, 0, Math.PI * 2);
        viewCtx.stroke();
      }

      var px = it.labelX - it.pillW / 2;
      var py = it.labelY - 16;
      viewCtx.fillStyle = 'rgba(255,255,255,.82)';
      roundRect(viewCtx, px, py, it.pillW, it.pillH, 8);
      viewCtx.fill();
      viewCtx.fillStyle = RED;
      viewCtx.font = '700 22px Caveat, cursive';
      viewCtx.textAlign = 'center';
      viewCtx.textBaseline = 'middle';
      viewCtx.fillText(it.label, it.labelX, py + it.pillH / 2 + 1);
      viewCtx.restore();
    });
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function canvasPoint(ev) {
    var rect = viewCanvas.getBoundingClientRect();
    return {
      x: (ev.clientX - rect.left) / S.zoom,
      y: (ev.clientY - rect.top) / S.zoom
    };
  }

  function hitAnnotation(pt) {
    for (var i = S.layouts.length - 1; i >= 0; i--) {
      var it = S.layouts[i];
      var px = it.labelX - it.pillW / 2;
      var py = it.labelY - 16;
      if (pt.x >= px && pt.x <= px + it.pillW && pt.y >= py && pt.y <= py + it.pillH) return it.id;
      var b = it.box;
      if (pt.x >= b.x - 4 && pt.x <= b.x + b.w + 4 && pt.y >= b.y - 4 && pt.y <= b.y + b.h + 4) return it.id;
    }
    return null;
  }

  function renderAnnList() {
    var list = $('annList');
    var visible = S.annotations.filter(function (a) { return !a.hidden; }).length;
    $('annCount').textContent = S.annotations.length ? '(' + visible + '/' + S.annotations.length + ')' : '';
    if (!S.annotations.length) {
      list.innerHTML = '<li style="cursor:default;color:#5b6b7c">No corrections yet.</li>';
      return;
    }
    list.innerHTML = S.annotations.map(function (a, i) {
      var words = a.target_word_indices.map(function (idx) {
        return (S.words[idx] && S.words[idx].text) || ('#' + idx);
      }).join(' ');
      var open = S.selectedId === a.id;
      return '<li class="' + (open ? 'on ' : '') + (a.hidden ? 'hidden-ann' : '') + '" data-id="' + a.id + '">' +
        '<div class="row"><span class="num">' + (i + 1) + '</span><div class="meta">' +
        '<span class="code">' + esc(a.code) + '</span><span class="corr">' + esc(a.correction || words) + '</span>' +
        '<div class="exp">' + esc(a.explanation || '') + (words ? ' · “' + esc(words) + '”' : '') + '</div>' +
        (open ? '<div class="edit-grid" data-edit="' + a.id + '">' +
          '<input data-field="code" maxlength="8" value="' + esc(a.code) + '" placeholder="code (sp, t, ^…)">' +
          '<input data-field="correction" maxlength="200" value="' + esc(a.correction || '') + '" placeholder="correction">' +
          '<textarea data-field="explanation" maxlength="500" placeholder="explanation">' + esc(a.explanation || '') + '</textarea>' +
        '</div>' : '') +
        '<div class="acts">' +
        '<button type="button" class="btn ghost sm" data-hide="' + a.id + '">' + (a.hidden ? 'Show' : 'Hide') + '</button>' +
        '<button type="button" class="btn danger sm" data-del="' + a.id + '">Delete</button>' +
        '</div></div></div></li>';
    }).join('');
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function selectAnn(id) {
    S.selectedId = id;
    renderAnnList();
    redrawView();
    var li = listItem(id);
    if (li) li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function listItem(id) {
    return $('annList').querySelector('[data-id="' + id + '"]');
  }

  // ---- pipeline ----

  function blobForOcr() {
    var img = S.croppedImg;
    var maxEdge = 1800;
    var long = Math.max(img.width, img.height);
    var c = document.createElement('canvas');
    if (long <= maxEdge) {
      c.width = img.width;
      c.height = img.height;
    } else {
      var scale = maxEdge / long;
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
    }
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return new Promise(function (resolve, reject) {
      c.toBlob(function (blob) {
        if (!blob) reject(new Error('Could not prepare the image for OCR.'));
        else resolve(blob);
      }, 'image/jpeg', 0.88);
    });
  }

  function cancelRun() {
    if (S.abort) S.abort.abort();
    S.abort = null;
    S.runId += 1;
    setBusy(false);
    setStatus('Cancelled.', true);
  }

  async function runPipeline() {
    if (!S.croppedImg || S.busy) return;
    var rubrics = Array.prototype.slice.call(document.querySelectorAll('#rubricBox input:checked')).map(function (el) { return el.value; });
    if (!rubrics.length) { setStatus('Pick at least one rubric.', true); return; }
    if (S.abort) S.abort.abort();
    S.abort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var signal = S.abort && S.abort.signal;
    var runId = ++S.runId;
    setBusy(true);
    setStatus('1/2 Reading handwriting (Gemini OCR)…');
    try {
      var blob = await blobForOcr();
      if (runId !== S.runId) return;
      var fd = new FormData();
      fd.append('image', blob, 'essay.jpg');
      var ocr = await api('/essay-markup/ocr', { method: 'POST', body: fd, signal: signal });
      if (runId !== S.runId) return;
      S.words = ocr.words || [];
      S.fullText = ocr.full_text || '';
      setStatus('2/2 Marking like an ELA teacher (Claude)…');
      var grade = await api('/essay-markup/grade', {
        method: 'POST',
        signal: signal,
        json: {
          full_text: S.fullText,
          words: S.words.map(function (w) { return { index: w.index, text: w.text }; }),
          grade: Number($('gradeSelect').value),
          rubrics: rubrics
        }
      });
      if (runId !== S.runId) return;
      S.annotations = (grade.annotations || []).map(function (a, i) {
        return Object.assign({}, a, {
          id: a.id || ('ann' + i),
          hidden: !!a.hidden,
          target_word_indices: Array.isArray(a.target_word_indices) ? a.target_word_indices : []
        });
      });
      S.overall = grade.overall_feedback || '';
      S.improved = grade.improved_version || '';
      $('feedbackBox').value = S.overall;
      $('improvedBox').value = S.improved;
      S.selectedId = null;
      renderAnnList();
      redrawView();
      var msg = 'Done — ' + S.annotations.length + ' mark(s).';
      if (ocr.warnings && ocr.warnings.length) msg += ' ' + ocr.warnings.join(' ');
      if (grade.warnings && grade.warnings.length) msg += ' ' + grade.warnings.join(' ');
      setStatus(msg);
    } catch (e) {
      if (runId !== S.runId) return;
      setStatus(friendlyError(e), true);
    } finally {
      if (runId === S.runId) {
        S.abort = null;
        setBusy(false);
      }
    }
  }

  function downloadPng() {
    if (!S.croppedImg) return;
    var prev = S.selectedId;
    S.selectedId = null;
    redrawView();
    var a = document.createElement('a');
    a.href = viewCanvas.toDataURL('image/png');
    a.download = 'essay-red-pen.png';
    a.click();
    S.selectedId = prev;
    redrawView();
  }

  function resetAll() {
    if (S.abort) S.abort.abort();
    S.abort = null;
    S.runId += 1;
    if (S.croppedUrl) URL.revokeObjectURL(S.croppedUrl);
    S.source = null;
    S.corners = null;
    S.croppedUrl = null;
    S.croppedImg = null;
    S.words = [];
    S.annotations = [];
    S.overall = '';
    S.improved = '';
    S.selectedId = null;
    $('feedbackBox').value = '';
    $('improvedBox').value = '';
    renderAnnList();
    setStatus('');
    $('runBtn').disabled = true;
    $('downloadBtn').disabled = true;
    setStage('upload');
  }

  // ---- events ----

  async function startCrop(file) {
    try {
      var loaded = await loadImageFromFile(file);
      if (S.croppedUrl) URL.revokeObjectURL(S.croppedUrl);
      S.source = loaded.img;
      S.corners = defaultCorners(loaded.img.width, loaded.img.height);
      S.words = [];
      S.annotations = [];
      renderAnnList();
      setStage('crop');
      fitCropCanvas();
      setStatus('Adjust the four corners to the page, then straighten.');
    } catch (e) {
      setStatus(e.message, true);
    }
  }

  $('fileInput').addEventListener('change', function (e) {
    var f = e.target.files && e.target.files[0];
    if (f) startCrop(f);
    e.target.value = '';
  });

  ['dragenter', 'dragover'].forEach(function (ev) {
    $('dropZone').addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); });
  });
  $('dropZone').addEventListener('drop', function (e) {
    e.preventDefault();
    var f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) startCrop(f);
  });

  cropCanvas.addEventListener('pointerdown', function (e) {
    var rect = cropCanvas.getBoundingClientRect();
    var i = hitCorner(e.clientX - rect.left, e.clientY - rect.top);
    if (i < 0) return;
    drag = { kind: 'corner', i: i };
    cropCanvas.setPointerCapture(e.pointerId);
  });
  cropCanvas.addEventListener('pointermove', function (e) {
    if (!drag || drag.kind !== 'corner') return;
    var rect = cropCanvas.getBoundingClientRect();
    var x = (e.clientX - rect.left) / S.cropScale;
    var y = (e.clientY - rect.top) / S.cropScale;
    S.corners[drag.i].x = Math.max(0, Math.min(S.source.width, x));
    S.corners[drag.i].y = Math.max(0, Math.min(S.source.height, y));
    drawCrop();
  });
  cropCanvas.addEventListener('pointerup', function () { drag = null; });

  $('cropResetBtn').onclick = function () {
    if (!S.source) return;
    S.corners = defaultCorners(S.source.width, S.source.height);
    drawCrop();
  };

  $('cropApplyBtn').onclick = async function () {
    setBusy(true);
    setStatus('Straightening page…');
    try {
      var out = await warpToBlob();
      if (S.croppedUrl) URL.revokeObjectURL(S.croppedUrl);
      S.croppedUrl = out.url;
      S.croppedImg = out.img;
      S.words = [];
      S.annotations = [];
      renderAnnList();
      setStage('view');
      fitView();
      $('runBtn').disabled = false;
      $('downloadBtn').disabled = false;
      setStatus('Page ready. Choose grade/rubrics, then Run OCR & mark.');
    } catch (e) {
      setStatus(e.message || 'Could not straighten the page.', true);
    } finally {
      setBusy(false);
    }
  };

  $('recropBtn').onclick = function () {
    if (!S.source) return;
    setStage('crop');
    fitCropCanvas();
  };
  $('newImgBtn').onclick = resetAll;
  $('runBtn').onclick = runPipeline;
  $('downloadBtn').onclick = downloadPng;
  $('markupToggle').onchange = function () { S.showMarkup = this.checked; redrawView(); };
  $('boxToggle').onchange = function () { S.showBoxes = this.checked; redrawView(); };
  $('opacityRange').oninput = function () {
    S.opacity = Number(this.value) / 100;
    $('opacityVal').textContent = this.value + '%';
    redrawView();
  };
  $('zoomInBtn').onclick = function () { S.zoom = Math.min(3, S.zoom * 1.15); applyViewTransform(); };
  $('zoomOutBtn').onclick = function () { S.zoom = Math.max(0.15, S.zoom / 1.15); applyViewTransform(); };
  $('zoomFitBtn').onclick = fitView;

  viewCanvas.addEventListener('pointerdown', function (e) {
    var pt = canvasPoint(e);
    var id = hitAnnotation(pt);
    if (id) { selectAnn(id); return; }
    drag = { kind: 'pan', x: e.clientX, y: e.clientY, panX: S.panX, panY: S.panY };
    viewCanvas.classList.add('dragging');
    viewCanvas.setPointerCapture(e.pointerId);
  });
  viewCanvas.addEventListener('pointermove', function (e) {
    if (!drag || drag.kind !== 'pan') return;
    S.panX = drag.panX + (e.clientX - drag.x);
    S.panY = drag.panY + (e.clientY - drag.y);
    applyViewTransform();
  });
  viewCanvas.addEventListener('pointerup', function () {
    drag = null;
    viewCanvas.classList.remove('dragging');
  });
  $('viewViewport').addEventListener('wheel', function (e) {
    if (!S.croppedImg) return;
    e.preventDefault();
    var factor = e.deltaY > 0 ? 0.9 : 1.1;
    S.zoom = Math.max(0.15, Math.min(3, S.zoom * factor));
    applyViewTransform();
  }, { passive: false });

  $('annList').addEventListener('click', function (e) {
    if (e.target.closest('[data-edit]')) return;
    var hide = e.target.getAttribute('data-hide');
    var del = e.target.getAttribute('data-del');
    var li = e.target.closest('[data-id]');
    if (hide) {
      var a = S.annotations.find(function (x) { return x.id === hide; });
      if (a) { a.hidden = !a.hidden; renderAnnList(); redrawView(); }
      return;
    }
    if (del) {
      S.annotations = S.annotations.filter(function (x) { return x.id !== del; });
      if (S.selectedId === del) S.selectedId = null;
      renderAnnList();
      redrawView();
      return;
    }
    if (li) selectAnn(li.getAttribute('data-id'));
  });
  $('annList').addEventListener('input', function (e) {
    var field = e.target.getAttribute('data-field');
    var wrap = e.target.closest('[data-edit]');
    if (!field || !wrap) return;
    var a = S.annotations.find(function (x) { return x.id === wrap.getAttribute('data-edit'); });
    if (!a) return;
    a[field] = e.target.value;
    var corr = wrap.parentElement.querySelector('.corr');
    var code = wrap.parentElement.querySelector('.code');
    var exp = wrap.parentElement.querySelector('.exp');
    if (code && field === 'code') code.textContent = a.code;
    if (corr && field === 'correction') corr.textContent = a.correction;
    if (exp && field === 'explanation') {
      var words = a.target_word_indices.map(function (idx) {
        return (S.words[idx] && S.words[idx].text) || ('#' + idx);
      }).join(' ');
      exp.textContent = (a.explanation || '') + (words ? ' · “' + words + '”' : '');
    }
    redrawView();
  });
  $('cancelBtn').onclick = cancelRun;
  $('feedbackBox').addEventListener('input', function () { S.overall = this.value; });
  $('improvedBox').addEventListener('input', function () { S.improved = this.value; });

  function copyText(id) {
    var t = $(id).value || '';
    if (!t) return;
    navigator.clipboard.writeText(t).catch(function () {});
  }
  $('copyFeedbackBtn').onclick = function () { copyText('feedbackBox'); };
  $('copyImprovedBtn').onclick = function () { copyText('improvedBox'); };

  window.addEventListener('resize', function () {
    if (S.stage === 'crop') fitCropCanvas();
    if (S.stage === 'view') fitView();
  });

  async function boot() {
    if (!token()) {
      setStatus('Sign in as a teacher first, then reopen this tool from Class tools.', true);
      $('aiPill').textContent = 'Not signed in';
      $('aiPill').className = 'pill bad';
      return;
    }
    try {
      var st = await api('/essay-markup/status');
      var ok = st.gemini && st.claude;
      $('aiPill').textContent = ok ? 'Gemini + Claude ready' : (!st.gemini ? 'Gemini missing' : 'Claude missing');
      $('aiPill').className = 'pill ' + (ok ? 'ok' : 'bad');
      if (!ok) setStatus('This tool needs both GEMINI_API_KEY (OCR) and ANTHROPIC_API_KEY (marking).', true);
    } catch (e) {
      $('aiPill').textContent = 'AI status unavailable';
      $('aiPill').className = 'pill bad';
      setStatus(e.message, true);
    }
  }

  boot();
})();
