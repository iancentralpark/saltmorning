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
    structure: '',
    keys: '',
    improved: '',
    preferAiRender: true,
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
    runId: 0,
    pages: [],
    pageIndex: 0,
    addingPage: false
  };

  var cropCanvas = document.getElementById('cropCanvas');
  var cropCtx = cropCanvas.getContext('2d');
  var viewCanvas = document.getElementById('viewCanvas');
  var viewCtx = viewCanvas.getContext('2d');
  var drag = null;

  function uid(prefix) { return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  function blankPage() {
    return {
      id: uid('p'),
      source: null,
      corners: null,
      croppedUrl: null,
      croppedImg: null,
      words: [],
      fullText: '',
      annotations: []
    };
  }

  function curPage() { return S.pages[S.pageIndex] || null; }

  function saveToPage() {
    var pg = curPage();
    if (!pg) return;
    pg.source = S.source;
    pg.corners = S.corners ? S.corners.map(function (c) { return { x: c.x, y: c.y }; }) : null;
    pg.croppedUrl = S.croppedUrl;
    pg.croppedImg = S.croppedImg;
    pg.words = S.words;
    pg.fullText = S.fullText;
  }

  function loadFromPage() {
    var pg = curPage();
    if (!pg) return;
    S.source = pg.source;
    S.corners = pg.corners ? pg.corners.map(function (c) { return { x: c.x, y: c.y }; }) : null;
    S.croppedUrl = pg.croppedUrl;
    S.croppedImg = pg.croppedImg;
    S.words = pg.words || [];
    S.fullText = pg.fullText || '';
    S.selectedId = null;
  }

  function pageAnnotations() {
    return (S.annotations || []).filter(function (a) {
      var pg = a.page == null ? 0 : a.page;
      return pg === S.pageIndex && !a.hidden;
    });
  }

  function renderPageTabs() {
    var el = $('pageTabs');
    if (!el) return;
    if (!S.pages.length) { el.innerHTML = ''; return; }
    el.innerHTML = S.pages.map(function (pg, i) {
      var n = (S.annotations || []).filter(function (a) {
        return (a.page == null ? 0 : a.page) === i && !a.hidden;
      }).length;
      var label = 'Page ' + (i + 1) + (n ? ' · ' + n : '');
      return '<button type="button" class="' + (i === S.pageIndex ? 'on' : '') + '" data-page="' + i + '">' + label + '</button>';
    }).join('');
  }

  function switchPage(i) {
    if (i < 0 || i >= S.pages.length || i === S.pageIndex) return;
    saveToPage();
    S.pageIndex = i;
    loadFromPage();
    renderPageTabs();
    renderAnnList();
    if (S.croppedImg) { setStage('view'); fitView(); }
    else if (S.source) { setStage('crop'); fitCropCanvas(); }
    else setStage('upload');
    var anyReady = S.pages.some(function (p) { return !!p.croppedImg; });
    $('runBtn').disabled = !anyReady || S.busy;
    syncDownloadEnabled();
  }

  function syncDownloadEnabled() {
    var any = S.pages.some(function (p) { return p.croppedImg; }) || !!S.croppedImg;
    $('downloadBtn').disabled = !S.croppedImg || S.busy;
    var allBtn = $('downloadAllBtn');
    if (allBtn) allBtn.disabled = !any || S.busy;
  }

  /** Bright-paper corner finder (no OpenCV). Returns TL,TR,BR,BL in image pixels or null. */
  function detectDocumentCorners(img) {
    try {
      var maxW = 420;
      var scale = Math.min(1, maxW / img.width);
      var w = Math.max(32, Math.round(img.width * scale));
      var h = Math.max(32, Math.round(img.height * scale));
      var c = document.createElement('canvas');
      c.width = w; c.height = h;
      var ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      var data = ctx.getImageData(0, 0, w, h).data;
      var gray = new Float32Array(w * h);
      var hist = new Uint32Array(256);
      for (var i = 0, p = 0; i < data.length; i += 4, p++) {
        var g = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) | 0;
        gray[p] = g;
        hist[g] += 1;
      }
      // Otsu threshold
      var total = w * h;
      var sumAll = 0;
      for (i = 0; i < 256; i++) sumAll += i * hist[i];
      var sumB = 0, wB = 0, maxVar = -1, thr = 128;
      for (i = 0; i < 256; i++) {
        wB += hist[i];
        if (!wB) continue;
        var wF = total - wB;
        if (!wF) break;
        sumB += i * hist[i];
        var mB = sumB / wB;
        var mF = (sumAll - sumB) / wF;
        var v = wB * wF * (mB - mF) * (mB - mF);
        if (v > maxVar) { maxVar = v; thr = i; }
      }
      // Paper is the brighter class
      var meanBright = 0, nBright = 0, meanDark = 0, nDark = 0;
      for (p = 0; p < gray.length; p++) {
        if (gray[p] >= thr) { meanBright += gray[p]; nBright++; }
        else { meanDark += gray[p]; nDark++; }
      }
      if (nBright < total * 0.08 || nBright > total * 0.97) return null;
      var paperHigh = (meanBright / Math.max(1, nBright)) >= (meanDark / Math.max(1, nDark));
      var tl = { x: 0, y: 0, s: Infinity };
      var tr = { x: w - 1, y: 0, s: Infinity };
      var br = { x: w - 1, y: h - 1, s: -Infinity };
      var bl = { x: 0, y: h - 1, s: -Infinity };
      var found = 0;
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var on = paperHigh ? (gray[y * w + x] >= thr) : (gray[y * w + x] < thr);
          if (!on) continue;
          found++;
          var s1 = x + y;
          var s2 = -x + y;
          if (s1 < tl.s) { tl = { x: x, y: y, s: s1 }; }
          if (s2 < tr.s) { tr = { x: x, y: y, s: s2 }; }
          if (s1 > br.s) { br = { x: x, y: y, s: s1 }; }
          if (s2 > bl.s) { bl = { x: x, y: y, s: s2 }; }
        }
      }
      if (found < total * 0.08) return null;
      var inv = 1 / scale;
      var corners = [
        { x: tl.x * inv, y: tl.y * inv },
        { x: tr.x * inv, y: tr.y * inv },
        { x: br.x * inv, y: br.y * inv },
        { x: bl.x * inv, y: bl.y * inv }
      ];
      // Reject degenerate quads
      var area = Math.abs(
        (corners[0].x * corners[1].y + corners[1].x * corners[2].y + corners[2].x * corners[3].y + corners[3].x * corners[0].y) -
        (corners[0].y * corners[1].x + corners[1].y * corners[2].x + corners[2].y * corners[3].x + corners[3].y * corners[0].x)
      ) / 2;
      if (area < img.width * img.height * 0.12) return null;
      corners.forEach(function (c) {
        c.x = Math.max(0, Math.min(img.width, c.x));
        c.y = Math.max(0, Math.min(img.height, c.y));
      });
      return corners;
    } catch (e) {
      return null;
    }
  }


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
    syncDownloadEnabled();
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

  /** On-page text = natural replacement only (no sp/wc codes). */
  function aboveText(a) {
    var c = String((a && (a.above_text || a.correction)) || '').trim().replace(/\s+/g, ' ');
    if (!c) return a && a.code === 'del' ? '' : '';
    if (c.length > 42) c = c.slice(0, 40) + '…';
    return c;
  }

  function buildLayouts() {
    var items = [];
    var pageW = S.croppedImg ? S.croppedImg.width : 1000;
    pageAnnotations().forEach(function (a) {
      var box = unionBox(a.target_word_indices);
      if (!box) return;
      var label = aboveText(a);
      var labelX = box.x + box.w / 2;
      var labelY = Math.max(12, box.y - Math.max(14, box.h * 0.35));
      items.push({
        id: a.id,
        a: a,
        box: box,
        label: label,
        labelX: labelX,
        labelY: labelY,
        pillW: 0,
        pillH: 18
      });
    });
    viewCtx.font = '600 15px Caveat, cursive';
    items.forEach(function (it) {
      it.pillW = Math.max(16, viewCtx.measureText(it.label || '·').width + 6);
      if (it.labelX + it.pillW / 2 > pageW - 4) it.labelX = pageW - 4 - it.pillW / 2;
      if (it.labelX - it.pillW / 2 < 4) it.labelX = 4 + it.pillW / 2;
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
        if (ax1 < bx2 && ax2 > bx1 && Math.abs(A.labelY - B.labelY) < 16) {
          A.labelY = B.labelY - 16;
        }
      }
      if (items[i].labelY < 11) items[i].labelY = 11;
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

    // If Gemini already painted red pen into the photo, skip browser overlay.
    var curPage = S.pages[S.pageIndex];
    if (curPage && curPage.aiRendered) return;
    if (!S.showMarkup) return;
    buildLayouts();
    S.layouts.forEach(function (it) {
      var a = it.a;
      var box = it.box;
      var selected = S.selectedId === a.id;
      viewCtx.save();
      if (selected) {
        viewCtx.shadowColor = 'rgba(220,38,38,.28)';
        viewCtx.shadowBlur = 8;
      }

      // Teacher style: light red horizontal strike through the student ink.
      var doStrike = a.strike !== false && a.error_type !== 'insertion';
      if (doStrike || a.error_type === 'deletion' || a.code === 'del') {
        viewCtx.strokeStyle = selected ? 'rgba(220,38,38,.92)' : 'rgba(220,38,38,.72)';
        viewCtx.lineWidth = Math.max(1.4, Math.min(2.4, box.h * 0.12));
        viewCtx.lineCap = 'round';
        viewCtx.beginPath();
        var midY = box.y + box.h * 0.55;
        viewCtx.moveTo(box.x - 1, midY);
        viewCtx.lineTo(box.x + box.w + 1, midY);
        viewCtx.stroke();
      }
      if (a.error_type === 'insertion' || a.code === '^') {
        viewCtx.fillStyle = RED;
        viewCtx.beginPath();
        var cx = box.x + 2;
        var cy = box.y + box.h;
        viewCtx.moveTo(cx, cy);
        viewCtx.lineTo(cx - 5, cy + 8);
        viewCtx.lineTo(cx + 5, cy + 8);
        viewCtx.closePath();
        viewCtx.fill();
      }

      // Small natural replacement above the strike (Final Draft copy source).
      if (it.label) {
        var ly = it.labelY;
        viewCtx.font = '600 15px Caveat, cursive';
        viewCtx.textAlign = 'center';
        viewCtx.textBaseline = 'middle';
        viewCtx.lineJoin = 'round';
        viewCtx.lineWidth = 1.35;
        viewCtx.strokeStyle = 'rgba(255,252,245,.7)';
        viewCtx.strokeText(it.label, it.labelX, ly);
        viewCtx.fillStyle = RED;
        viewCtx.fillText(it.label, it.labelX, ly);
      }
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
      var py = it.labelY - 12;
      if (pt.x >= px && pt.x <= px + it.pillW && pt.y >= py && pt.y <= py + it.pillH + 6) return it.id;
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
      var page = a.page == null ? 0 : a.page;
      var wordSrc = (page === S.pageIndex) ? S.words : ((S.pages[page] && S.pages[page].words) || []);
      var words = a.target_word_indices.map(function (idx) {
        return (wordSrc[idx] && wordSrc[idx].text) || ('#' + idx);
      }).join(' ');
      var open = S.selectedId === a.id;
      return '<li class="' + (open ? 'on ' : '') + (a.hidden ? 'hidden-ann' : '') + '" data-id="' + a.id + '" data-ann-page="' + page + '">' +
        '<div class="row"><span class="num">' + (i + 1) + '</span><div class="meta">' +
        '<span class="code">' + esc(a.code) + '</span><span class="corr">' + esc(a.above_text || a.correction || words) + '</span>' +
        '<span class="pg">p' + (page + 1) + '</span>' +
        '<div class="exp">' + esc(a.explanation || '') + (words ? ' · strike “' + esc(words) + '”' : '') + '</div>' +
        (open ? '<div class="edit-grid" data-edit="' + a.id + '">' +
          '<input data-field="code" maxlength="8" value="' + esc(a.code) + '" placeholder="code (sp, t, wc…)">' +
          '<input data-field="correction" maxlength="200" value="' + esc(a.above_text || a.correction || '') + '" placeholder="above text (Final Draft)">' +
          '<textarea data-field="explanation" maxlength="500" placeholder="sidebar note">' + esc(a.explanation || '') + '</textarea>' +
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
    var a = S.annotations.find(function (x) { return x.id === id; });
    if (a && a.page != null && a.page !== S.pageIndex) {
      saveToPage();
      S.pageIndex = a.page;
      loadFromPage();
      renderPageTabs();
      if (S.croppedImg) { setStage('view'); fitView(); }
    }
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
    saveToPage();
    var ready = S.pages.filter(function (p) { return p.croppedImg; });
    if (!ready.length || S.busy) return;
    var rubrics = Array.prototype.slice.call(document.querySelectorAll('#rubricBox input:checked')).map(function (el) { return el.value; });
    if (!rubrics.length) { setStatus('Pick at least one rubric.', true); return; }
    if (S.abort) S.abort.abort();
    S.abort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var signal = S.abort && S.abort.signal;
    var runId = ++S.runId;
    setBusy(true);
    try {
      var pagePayloads = [];
      var warn = [];
      for (var i = 0; i < S.pages.length; i++) {
        var pg = S.pages[i];
        if (!pg.croppedImg) continue;
        setStatus('OCR ' + (pagePayloads.length + 1) + '/' + ready.length + ' — page ' + (i + 1) + '…');
        S.pageIndex = i;
        loadFromPage();
        renderPageTabs();
        if (S.croppedImg) { setStage('view'); fitView(); }
        var blob = await blobForOcr();
        if (runId !== S.runId) return;
        var fd = new FormData();
        fd.append('image', blob, 'essay-p' + (i + 1) + '.jpg');
        var ocr = await api('/essay-markup/ocr', { method: 'POST', body: fd, signal: signal });
        if (runId !== S.runId) return;
        pg.words = ocr.words || [];
        pg.fullText = ocr.full_text || '';
        pg.annotations = [];
        if (ocr.warnings && ocr.warnings.length) warn = warn.concat(ocr.warnings.map(function (w) { return 'p' + (i + 1) + ': ' + w; }));
        pagePayloads.push({
          page: i,
          full_text: pg.fullText,
          words: pg.words.map(function (w) { return { index: w.index, text: w.text }; })
        });
      }
      if (!pagePayloads.length) throw new Error('Straighten at least one page first.');
      // Map Claude's payload index → real S.pages index (skips empty slots).
      var pageMap = pagePayloads.map(function (p) { return p.page; });
      setStatus('Marking ' + pagePayloads.length + ' page(s) like an ELA teacher (Claude)…');
      var grade = await api('/essay-markup/grade', {
        method: 'POST',
        signal: signal,
        json: {
          pages: pagePayloads,
          grade: Number($('gradeSelect').value),
          rubrics: rubrics
        }
      });
      if (runId !== S.runId) return;
      var all = [];
      (grade.annotations || []).forEach(function (a, idx) {
        var payloadPage = a.page == null ? 0 : Number(a.page);
        var realPage = pageMap[payloadPage];
        if (realPage == null && payloadPage >= 0 && payloadPage < S.pages.length) realPage = payloadPage;
        if (realPage == null || realPage < 0 || realPage >= S.pages.length) return;
        var wordCount = (S.pages[realPage].words || []).length;
        var idxs = (Array.isArray(a.target_word_indices) ? a.target_word_indices : [])
          .map(Number)
          .filter(function (n) { return Number.isInteger(n) && n >= 0 && n < wordCount; });
        if (!idxs.length) return;
        var corr = String(a.correction || a.above_text || '').trim();
        all.push(Object.assign({}, a, {
          id: a.id || ('ann' + idx),
          page: realPage,
          hidden: !!a.hidden,
          target_word_indices: idxs,
          correction: corr,
          above_text: corr,
          strike: a.strike !== false
        }));
      });

      // AI red-pen placement: Gemini looks at each page photo and locks strike + above-text.
      for (var mi = 0; mi < S.pages.length; mi++) {
        var mpg = S.pages[mi];
        if (!mpg.croppedImg) continue;
        var pageAnns = all.filter(function (a) { return a.page === mi; });
        if (!pageAnns.length) continue;
        setStatus('Red-pen placement (AI) — page ' + (mi + 1) + '…');
        S.pageIndex = mi;
        loadFromPage();
        var mblob = await blobForOcr();
        if (runId !== S.runId) return;
        var mfd = new FormData();
        mfd.append('image', mblob, 'essay-markup-p' + (mi + 1) + '.jpg');
        mfd.append('words', JSON.stringify((mpg.words || []).map(function (w) {
          return { index: w.index, text: w.text };
        })));
        mfd.append('annotations', JSON.stringify(pageAnns.map(function (a) {
          return {
            id: a.id,
            target_word_indices: a.target_word_indices,
            correction: a.correction || a.above_text || '',
            code: a.code,
            error_type: a.error_type,
            explanation: a.explanation || ''
          };
        })));
        try {
          var laid = await api('/essay-markup/markup', { method: 'POST', body: mfd, signal: signal });
          if (runId !== S.runId) return;
          if (laid.warnings && laid.warnings.length) warn = warn.concat(laid.warnings.map(function (w) { return 'p' + (mi + 1) + ': ' + w; }));
          var byId = {};
          pageAnns.forEach(function (a) { byId[a.id] = a; });
          (laid.marks || []).forEach(function (m) {
            var base = byId[m.id];
            if (!base) return;
            var idxs2 = (Array.isArray(m.target_word_indices) ? m.target_word_indices : [])
              .map(Number)
              .filter(function (n) { return Number.isInteger(n) && n >= 0 && n < (mpg.words || []).length; });
            if (idxs2.length) base.target_word_indices = idxs2;
            var above = String(m.above_text || m.correction || '').trim();
            if (above) {
              base.above_text = above;
              base.correction = above;
            }
            base.strike = m.strike !== false;
          });
        } catch (me) {
          warn.push('p' + (mi + 1) + ': red-pen AI skipped — ' + friendlyError(me));
        }

        // AI paints strikes onto the photo (more tokens than canvas). Fallback = browser overlay.
        if (S.preferAiRender) {
          var pageMarks = all.filter(function (a) { return a.page === mi && !a.hidden; });
          if (pageMarks.length) {
            setStatus('AI red-pen drawing — page ' + (mi + 1) + '…');
            try {
              var rfd = new FormData();
              rfd.append('image', mblob, 'essay-render-p' + (mi + 1) + '.jpg');
              rfd.append('marks', JSON.stringify(pageMarks.map(function (a) {
                var phrase = (a.target_word_indices || []).map(function (idx) {
                  return (mpg.words[idx] && mpg.words[idx].text) || '';
                }).filter(Boolean).join(' ');
                return {
                  id: a.id,
                  target_word_indices: a.target_word_indices,
                  above_text: a.above_text || a.correction || '',
                  _phrase: phrase
                };
              })));
              var rendered = await api('/essay-markup/render', { method: 'POST', body: rfd, signal: signal });
              if (runId !== S.runId) return;
              if (rendered && rendered.data) {
                var dataUrl = 'data:' + (rendered.mimeType || 'image/png') + ';base64,' + rendered.data;
                var img = await new Promise(function (resolve, reject) {
                  var im = new Image();
                  im.onload = function () { resolve(im); };
                  im.onerror = reject;
                  im.src = dataUrl;
                });
                mpg.aiRendered = true;
                mpg.croppedImg = img;
                mpg._aiRenderDataUrl = dataUrl;
                // Canvas overlay off for this page — red pen is already in the AI image.
                // Sidebar corrections stay visible.
              }
            } catch (re) {
              warn.push('p' + (mi + 1) + ': AI draw failed, using overlay — ' + friendlyError(re));
            }
          }
        }
      }

      S.annotations = all;
      S.pages.forEach(function (pg, pi) {
        pg.annotations = all.filter(function (a) { return a.page === pi; });
      });
      S.overall = grade.overall_feedback || '';
      S.structure = grade.structure_feedback || '';
      S.keys = Array.isArray(grade.key_corrections)
        ? grade.key_corrections.map(function (s, i) { return (i + 1) + '. ' + s; }).join('\n')
        : (grade.key_corrections || '');
      S.improved = grade.improved_version || '';
      $('feedbackBox').value = S.overall;
      if ($('structureBox')) $('structureBox').value = S.structure;
      if ($('keysBox')) $('keysBox').value = S.keys;
      $('improvedBox').value = S.improved;
      // Land on first page that has marks (fallback: first ready page).
      var jump = 0;
      for (var pi = 0; pi < S.pages.length; pi++) {
        if (all.some(function (a) { return a.page === pi; })) { jump = pi; break; }
      }
      S.pageIndex = jump;
      loadFromPage();
      S.selectedId = null;
      renderPageTabs();
      renderAnnList();
      redrawView();
      var perPage = S.pages.map(function (pg, pi) {
        return 'p' + (pi + 1) + '=' + all.filter(function (a) { return a.page === pi; }).length;
      }).join(', ');
      var msg = 'Done — ' + all.length + ' strike(s) (' + perPage + ').';
      if (warn.length) msg += ' ' + warn.join(' ');
      if (grade.warnings && grade.warnings.length) msg += ' ' + grade.warnings.join(' ');
      setStatus(msg);
    } catch (e) {
      if (runId !== S.runId) return;
      setStatus(friendlyError(e), true);
    } finally {
      if (runId === S.runId) {
        S.abort = null;
        setBusy(false);
        syncDownloadEnabled();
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
    a.download = 'essay-red-pen-p' + (S.pageIndex + 1) + '.png';
    a.click();
    S.selectedId = prev;
    redrawView();
  }

  async function downloadAllPng() {
    saveToPage();
    var ready = S.pages.filter(function (p) { return p.croppedImg; });
    if (!ready.length) return;
    var gap = 24;
    var width = Math.max.apply(null, ready.map(function (p) { return p.croppedImg.width; }));
    var height = ready.reduce(function (s, p) { return s + p.croppedImg.height; }, 0) + gap * (ready.length - 1);
    var c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, width, height);
    var y = 0;
    var prevIdx = S.pageIndex;
    var prevSel = S.selectedId;
    S.selectedId = null;
    for (var i = 0; i < S.pages.length; i++) {
      if (!S.pages[i].croppedImg) continue;
      S.pageIndex = i;
      loadFromPage();
      redrawView();
      var x = Math.round((width - S.croppedImg.width) / 2);
      ctx.drawImage(viewCanvas, x, y);
      y += S.croppedImg.height + gap;
    }
    S.pageIndex = prevIdx;
    loadFromPage();
    S.selectedId = prevSel;
    renderPageTabs();
    redrawView();
    var a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = 'essay-red-pen-all.png';
    a.click();
  }

  function resetAll() {
    if (S.abort) S.abort.abort();
    S.abort = null;
    S.runId += 1;
    S.pages.forEach(function (pg) { if (pg.croppedUrl) URL.revokeObjectURL(pg.croppedUrl); });
    S.pages = [];
    S.pageIndex = 0;
    S.addingPage = false;
    S.source = null;
    S.corners = null;
    S.croppedUrl = null;
    S.croppedImg = null;
    S.words = [];
    S.annotations = [];
    S.overall = '';
    S.structure = '';
    S.keys = '';
    S.improved = '';
    S.selectedId = null;
    $('feedbackBox').value = '';
    if ($('structureBox')) $('structureBox').value = '';
    if ($('keysBox')) $('keysBox').value = '';
    $('improvedBox').value = '';
    renderPageTabs();
    renderAnnList();
    setStatus('');
    $('runBtn').disabled = true;
    syncDownloadEnabled();
    setStage('upload');
  }

  // ---- events ----

  async function startCrop(file, asNewPage) {
    try {
      var loaded = await loadImageFromFile(file);
      if (asNewPage) {
        saveToPage();
        S.pages.push(blankPage());
        S.pageIndex = S.pages.length - 1;
      } else if (!S.pages.length) {
        S.pages = [blankPage()];
        S.pageIndex = 0;
      }
      S.source = loaded.img;
      var auto = detectDocumentCorners(loaded.img);
      S.corners = auto || defaultCorners(loaded.img.width, loaded.img.height);
      S.croppedUrl = null;
      S.croppedImg = null;
      S.words = [];
      S.fullText = '';
      S.annotations = S.annotations || [];
      saveToPage();
      // Keep other pages' annotations in flat list only after grading; while cropping clear current page marks
      if (!asNewPage && S.pages.length === 1) S.annotations = [];
      renderPageTabs();
      renderAnnList();
      setStage('crop');
      fitCropCanvas();
      setStatus(auto
        ? 'Corners auto-detected — drag to fine-tune, then straighten.'
        : 'Could not auto-detect the page. Drag the four corners, then straighten.');
      S.addingPage = false;
    } catch (e) {
      setStatus(e.message, true);
      S.addingPage = false;
    }
  }

  async function straightenLoadedPage() {
    var out = await warpToBlob();
    if (S.croppedUrl) URL.revokeObjectURL(S.croppedUrl);
    S.croppedUrl = out.url;
    S.croppedImg = out.img;
    S.words = [];
    S.fullText = '';
    saveToPage();
  }

  /** Import one or many photos. Multiple files are auto-detected + straightened. */
  async function ingestImages(fileList, append) {
    var files = Array.prototype.slice.call(fileList || []).filter(function (f) { return f && /^image\//.test(f.type); });
    if (!files.length) return;
    if (S.busy) return;

    // Single new photo → keep the manual crop UI so the teacher can nudge corners.
    if (!append && files.length === 1) {
      await startCrop(files[0], false);
      return;
    }
    // Single add-page photo → also allow manual crop.
    if (append && files.length === 1) {
      S.addingPage = true;
      await startCrop(files[0], true);
      return;
    }

    setBusy(true);
    try {
      if (!append) {
        S.pages.forEach(function (pg) { if (pg.croppedUrl) URL.revokeObjectURL(pg.croppedUrl); });
        S.pages = [];
        S.pageIndex = 0;
        S.annotations = [];
        S.overall = '';
        S.structure = '';
        S.keys = '';
        S.improved = '';
        $('feedbackBox').value = '';
        if ($('structureBox')) $('structureBox').value = '';
        if ($('keysBox')) $('keysBox').value = '';
        $('improvedBox').value = '';
        renderAnnList();
      } else {
        saveToPage();
      }
      var startCount = S.pages.length;
      for (var i = 0; i < files.length; i++) {
        setStatus('Importing page ' + (i + 1) + ' of ' + files.length + '…');
        var loaded = await loadImageFromFile(files[i]);
        S.pages.push(blankPage());
        S.pageIndex = S.pages.length - 1;
        S.source = loaded.img;
        S.corners = detectDocumentCorners(loaded.img) || defaultCorners(loaded.img.width, loaded.img.height);
        S.croppedUrl = null;
        S.croppedImg = null;
        S.words = [];
        S.fullText = '';
        await straightenLoadedPage();
      }
      S.pageIndex = append ? S.pages.length - 1 : startCount;
      if (S.pageIndex >= S.pages.length) S.pageIndex = S.pages.length - 1;
      loadFromPage();
      renderPageTabs();
      setStage('view');
      fitView();
      $('runBtn').disabled = false;
      syncDownloadEnabled();
      setStatus(files.length + ' page(s) imported. Review tabs, then Run OCR & mark — or Re-crop a page to adjust corners.');
    } catch (e) {
      setStatus(friendlyError(e), true);
    } finally {
      setBusy(false);
      S.addingPage = false;
    }
  }

  $('fileInput').addEventListener('change', function (e) {
    if (e.target.files && e.target.files.length) ingestImages(e.target.files, false);
    e.target.value = '';
  });

  ['dragenter', 'dragover'].forEach(function (ev) {
    $('dropZone').addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); });
  });
  $('dropZone').addEventListener('drop', function (e) {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length) ingestImages(e.dataTransfer.files, false);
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
  $('cropAutoBtn').onclick = function () {
    if (!S.source) return;
    var auto = detectDocumentCorners(S.source);
    if (!auto) { setStatus('Auto-detect could not find a page. Drag the corners yourself.', true); return; }
    S.corners = auto;
    drawCrop();
    setStatus('Corners auto-detected — drag to fine-tune if needed.');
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
      // keep other pages' annotations; clear marks for this page only
      S.annotations = (S.annotations || []).filter(function (a) { return a.page != null && a.page !== S.pageIndex; });
      saveToPage();
      renderAnnList();
      setStage('view');
      fitView();
      renderPageTabs();
      $('runBtn').disabled = false;
      syncDownloadEnabled();
      setStatus('Page ' + (S.pageIndex + 1) + ' ready. Add more pages or Run OCR & mark.');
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
  $('downloadAllBtn').onclick = downloadAllPng;
  $('pageTabs').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-page]');
    if (!btn) return;
    switchPage(Number(btn.getAttribute('data-page')));
  });
  $('addPageInput').addEventListener('change', function (e) {
    if (e.target.files && e.target.files.length) ingestImages(e.target.files, true);
    e.target.value = '';
  });
  $('delPageBtn').onclick = function () {
    if (S.pages.length <= 1) { resetAll(); return; }
    var gone = S.pages[S.pageIndex];
    if (gone && gone.croppedUrl) URL.revokeObjectURL(gone.croppedUrl);
    S.pages.splice(S.pageIndex, 1);
    S.annotations = (S.annotations || []).filter(function (a) { return a.page !== S.pageIndex; }).map(function (a) {
      if (a.page > S.pageIndex) a.page -= 1;
      return a;
    });
    S.pages.forEach(function (pg, i) {
      pg.annotations = (pg.annotations || []).filter(Boolean);
    });
    S.pageIndex = Math.min(S.pageIndex, S.pages.length - 1);
    loadFromPage();
    // Rebuild flat annotations from pages if graded per-page stored — use remaining flat list
    renderPageTabs();
    renderAnnList();
    if (S.croppedImg) { setStage('view'); fitView(); }
    else if (S.source) { setStage('crop'); fitCropCanvas(); }
    syncDownloadEnabled();
  };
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
    if (field === 'correction') a.above_text = a.correction;
    if (code && field === 'code') code.textContent = a.code;
    if (corr && field === 'correction') corr.textContent = a.above_text || a.correction;
    if (exp && field === 'explanation') {
      var page = a.page == null ? S.pageIndex : a.page;
      var wordSrc = (page === S.pageIndex) ? S.words : ((S.pages[page] && S.pages[page].words) || []);
      var words = a.target_word_indices.map(function (idx) {
        return (wordSrc[idx] && wordSrc[idx].text) || ('#' + idx);
      }).join(' ');
      exp.textContent = (a.explanation || '') + (words ? ' · strike “' + words + '”' : '');
    }
    // persist edit onto page bucket
    if (S.pages[a.page == null ? S.pageIndex : a.page]) {
      var bucket = S.pages[a.page == null ? S.pageIndex : a.page].annotations || [];
      var hit = bucket.find(function (x) { return x.id === a.id; });
      if (hit) {
        hit[field] = a[field];
        if (field === 'correction') hit.above_text = a.correction;
      }
    }
    redrawView();
  });
  $('cancelBtn').onclick = cancelRun;
  $('feedbackBox').addEventListener('input', function () { S.overall = this.value; });
  if ($('structureBox')) $('structureBox').addEventListener('input', function () { S.structure = this.value; });
  if ($('keysBox')) $('keysBox').addEventListener('input', function () { S.keys = this.value; });
  $('improvedBox').addEventListener('input', function () { S.improved = this.value; });

  function copyText(id) {
    var t = $(id).value || '';
    if (!t) return;
    navigator.clipboard.writeText(t).catch(function () {});
  }
  $('copyFeedbackBtn').onclick = function () { copyText('feedbackBox'); };
  if ($('copyStructureBtn')) $('copyStructureBtn').onclick = function () { copyText('structureBox'); };
  if ($('copyKeysBtn')) $('copyKeysBtn').onclick = function () { copyText('keysBox'); };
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
