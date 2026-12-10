/* Magic Academy — Word Trail ("The Lost Lexicon"). Region hub → scrolling map → landmark activities.
 * Loaded before magic-academy.js, which calls MagicTrail.init({...}) with its helpers. */
(function () {
  'use strict';

  var D = null; // injected helpers: api, esc, toast, sfx, openChest, rewardLineHtml, qLenCls, Q_TYPE_LABEL, apiBlob
  var T = { regionId: null, run: null, tick: null, audio: null, busy: false, overview: null, practice: false };

  function $(id) { return document.getElementById(id); }
  function esc(s) { return D.esc(s); }

  function init(deps) { D = deps; }

  // ------------------------------------------------------------ shell

  function removeEl() {
    stopTimer();
    var el = $('maTrail');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function close() {
    removeEl();
    if (T.practice) {
      D.api('/crossword/abandon', { method: 'POST', body: {} }).catch(function () {});
      T.practice = false;
      T.run = null;
      if (D.onClose) D.onClose();
      return;
    }
    if (T.run) D.api('/explore/abandon', { method: 'POST' }).catch(function () {});
    T.run = null;
    T.regionId = null;
    if (D.onClose) D.onClose();
  }

  function shell(title, sub, bodyHtml, opts) {
    opts = opts || {};
    var ov = T.overview || {};
    var steps = opts.steps || ov.steps || null;
    removeEl();
    var box = document.createElement('div');
    box.id = 'maTrail';
    box.className = 'ma-trail';
    box.innerHTML =
      '<div class="ma-trail-frame">' +
      '<header class="ma-trail-head">' +
      '<button type="button" class="ma-trail-back" id="maTrailBack">' + (opts.backLabel || '✕') + '</button>' +
      '<div class="ma-trail-title"><b>' + title + '</b><small>' + sub + '</small></div>' +
      (steps ? '<div class="ma-trail-steps" title="Steps left today">👣 <b>' + esc(steps.left) + '</b>/' + esc(steps.max) + (steps.bonus ? '<i title="Vocab test bonus">+' + esc(steps.bonus) + '</i>' : '') + (steps.spotBonus ? '<i title="Park sparkles bonus">✨+' + esc(steps.spotBonus) + '</i>' : '') + '</div>' : '') +
      '</header>' +
      '<div class="ma-trail-body" id="maTrailBody">' + bodyHtml + '</div>' +
      '</div>';
    document.body.appendChild(box);
    $('maTrailBack').onclick = opts.onBack || close;
    return box;
  }

  function stars(n, cls) {
    var out = '';
    for (var i = 0; i < 3; i++) out += '<i class="' + (i < n ? 'on' : '') + '">★</i>';
    return '<span class="ma-trail-stars ' + (cls || '') + '">' + out + '</span>';
  }

  // ------------------------------------------------------------ hub (regions)

  /**
   * open()                → whole trail (plaza).
   * open(world)           → only that park's chapter (hadoji / central / mrpark).
   * open(world, regionId) → straight into a region map (pin on the park floor).
   */
  function open(world, regionId) {
    if (world !== undefined) T.world = world || null;
    D.api('/explore').then(function (ov) {
      T.overview = ov;
      if (regionId && !(ov.active && ov.active.runId)) return openRegion(regionId);
      if (ov.active && ov.active.runId) {
        T.regionId = ov.active.region.id;
        T.run = ov.active;
        shell(esc(ov.active.region.name), 'Continuing your adventure…', '', { onBack: function () { T.run = null; D.api('/explore/abandon', { method: 'POST' }).catch(function () {}); openRegion(T.regionId); }, backLabel: '← Map' });
        return renderActivity(ov.active);
      }
      paintHub(ov);
    }).catch(function (e) { D.toast(e.message, true); });
  }

  function festivalCard(f) {
    if (!f) return '';
    if (!f.open) {
      var when = f.daysUntil === 1 ? 'opens tomorrow' : 'opens Saturday';
      return '<div class="ma-trail-festival is-closed" style="--rt:' + esc(f.theme) + '">' +
        '<div class="ma-trail-festival-info"><b>🎪 Weekend Festival · ' + esc(when) + '</b>' +
        '<span>' + esc(f.icon) + ' ' + esc(f.name) + ' with ' + esc(f.host) + '</span>' +
        '<small>' + esc(f.blurb) + ' Free steps · double pages.</small></div></div>';
    }
    return '<button type="button" class="ma-trail-festival' + (f.complete ? ' is-complete' : '') + '" data-region="' + esc(f.id) + '" style="--rt:' + esc(f.theme) + '">' +
      '<div class="ma-trail-region-art" style="background-image:url(\'' + esc(f.map) + '\')"></div>' +
      '<div class="ma-trail-festival-info"><b>🎪 Weekend Festival · OPEN</b>' +
      '<span>' + esc(f.icon) + ' ' + esc(f.name) + '</span>' +
      '<small>' + esc(f.blurb) + '</small>' +
      '<div class="ma-trail-region-meta"><span>📍 ' + esc(f.cleared) + '/' + esc(f.total) + '</span><span>⭐ ' + esc(f.stars) + '/' + esc(f.maxStars) + '</span><span>🆓 0 steps · ×2 XP</span>' +
      (f.complete ? '<span>🎀 done</span>' : '') + '</div></div>' +
      '<img class="ma-trail-region-npc" src="' + esc(f.npc.img) + '" alt="">' +
      '</button>';
  }

  function worldOf(ov, id) {
    return (ov.worlds || []).filter(function (w) { return w.id === id; })[0] || null;
  }

  /** Small "other chapters" strip shown under a park's chapter list. */
  function chaptersStrip(ov, currentId) {
    var ws = ov.worlds || [];
    if (!ws.length) return '';
    return '<div class="ma-trail-chapters">' + ws.map(function (w) {
      var cls = 'ma-trail-chapter' + (w.id === currentId ? ' is-here' : '') + (w.unlocked ? '' : ' is-locked') + (w.complete ? ' is-complete' : '');
      return '<div class="' + cls + '"><b>' + esc(w.icon) + ' Ch.' + esc(w.chapter) + '</b><span>' + esc(w.name) + '</span><small>' + (w.id === currentId ? 'you are here' : (w.complete ? 'complete' : (w.unlocked ? 'open' : '🔒 locked'))) + '</small></div>';
    }).join('') + '</div>';
  }

  function sparkleLine(ov) {
    var s = ov.spots;
    if (!s) return '';
    return '<span>✨ ' + esc(s.today) + '/' + esc(s.total) + ' park sparkles' + (s.bonusStep ? ' · +1 step!' : '') + '</span>';
  }

  function paintHub(ov) {
    var world = T.world ? worldOf(ov, T.world) : null;
    var regions = world ? ov.regions.filter(function (r) { return r.world === world.id; }) : ov.regions;
    var showFestival = !world || world.festival;
    // Where the story continues after this chapter (shown on park floors so kids know where to go next)
    var nextHint = '';
    if (world) {
      var nextW = (ov.worlds || []).filter(function (w) { return w.chapter === world.chapter + 1; })[0];
      if (world.complete && nextW) nextHint = '<p class="ma-trail-foot">🎉 Chapter complete! The story continues in ' + esc(nextW.icon + ' ' + nextW.name) + '.</p>';
      else if (nextW) nextHint = '<p class="ma-trail-foot">Finish this chapter to open ' + esc(nextW.icon + ' ' + nextW.name) + '.</p>';
      else if (world.complete) nextHint = '<p class="ma-trail-foot">🏆 The Lexicon Tower stands restored. Replay for perfect stars!</p>';
    }
    var html = '<div class="ma-trail-hub">' +
      '<div class="ma-trail-lexicon"><div><b>📜 Lexicon pages</b><small>' + esc(ov.pages) + ' restored · 🔤 ' + esc(ov.found) + ' found · 🏅 ' + esc(ov.mastered || 0) + ' mastered</small></div>' +
      '<button type="button" class="ma-btn ma-btn-sm ma-btn-ghost" id="maTrailBook">Trail Book</button></div>' +
      (world ? '<div class="ma-trail-chapter-head" style="--rt:' + esc((regions[0] || {}).theme || '#7c5cff') + '"><b>' + esc(world.icon) + ' Chapter ' + esc(world.chapter) + ' · ' + esc(world.title) + '</b><small>' + esc(world.blurb) + '</small></div>' : '') +
      (showFestival ? festivalCard(ov.festival) : (ov.festival && ov.festival.open ? '<p class="ma-trail-foot">🎪 The Weekend Festival is open in 🌊 Central Park!</p>' : '')) +
      regions.map(function (r) {
        var lock = r.lock;
        var lockTxt = '';
        if (lock) {
          if (lock.needBoss) lockTxt = 'Defeat the boss of ' + esc(lock.prev);
          else if (lock.haveStars < lock.needStars) lockTxt = 'Need ' + esc(lock.needStars) + '★ in ' + esc(lock.prev) + ' (you have ' + esc(lock.haveStars) + ')';
          else lockTxt = 'Master ' + esc(lock.needMastered) + ' words (you have ' + esc(lock.haveMastered) + ') — gold Word Dex cards and Vocab Booster words count';
        }
        return '<button type="button" class="ma-trail-region' + (r.unlocked ? '' : ' is-locked') + (r.complete ? ' is-complete' : '') + '" data-region="' + esc(r.id) + '" style="--rt:' + esc(r.theme) + '">' +
          '<div class="ma-trail-region-art" style="background-image:url(\'' + esc(r.map) + '\')"></div>' +
          '<div class="ma-trail-region-info"><b>' + esc(r.icon) + ' ' + esc(r.name) + '</b>' +
          '<small>' + (r.unlocked ? esc(r.blurb) : '🔒 ' + lockTxt) + '</small>' +
          '<div class="ma-trail-region-meta"><span>⭐ ' + esc(r.stars) + '/' + esc(r.maxStars) + '</span><span>📍 ' + esc(r.cleared) + '/' + esc(r.total) + '</span>' +
          (r.hiddenFound ? '<span>🍃 ' + esc(r.hiddenFound) + '/' + esc(r.hiddenTotal) + '</span>' : '') +
          (!world && worldOf(ov, r.world) ? '<span title="Enter from this park">' + esc(worldOf(ov, r.world).icon + ' ' + worldOf(ov, r.world).name) + '</span>' : '') +
          (r.bossCleared ? '<span>👑 boss</span>' : '') + '</div></div>' +
          (r.unlocked ? '<img class="ma-trail-region-npc" src="' + esc(r.npc.img) + '" alt="">' : '') +
          '</button>';
      }).join('') +
      nextHint +
      (world ? chaptersStrip(ov, world.id) : '') +
      '<p class="ma-trail-foot">Each landmark costs 1 step (bosses 2). Pass a Vocab test today for +' + esc(ov.steps.bonusMax) + ' bonus steps. ' + (ov.spots ? 'Find the ✨ sparkle in all three parks for +' + esc(ov.spots.bonusMax) + ' more.' : '') + '</p>' +
      '</div>';
    shell(world ? esc(world.icon) + ' Word Trail · Ch.' + esc(world.chapter) : '🗺️ Word Trail', world ? esc(world.title) : 'The Lost Lexicon', html);
    $('maTrailBook').onclick = openBook;
    var fb = document.querySelector('button.ma-trail-festival');
    if (fb) fb.onclick = function () { D.sfx('click'); openRegion(fb.getAttribute('data-region')); };
    document.querySelectorAll('.ma-trail-region').forEach(function (b) {
      b.onclick = function () {
        if (b.classList.contains('is-locked')) { D.sfx('wrong'); return D.toast(b.querySelector('small').textContent, true); }
        openRegion(b.getAttribute('data-region'));
      };
    });
  }

  // ------------------------------------------------------------ Trail Book

  function openBook() {
    D.api('/explore/book').then(function (b) {
      var html = '<div class="ma-trail-book">' +
        '<div class="ma-trail-lexicon"><div><b>📜 ' + esc(b.pages) + ' pages restored</b><small>' + esc(b.found.length) + ' words found on the trail</small></div></div>' +
        '<div class="ma-trail-book-regions">' + b.regions.map(function (r) {
          return '<div class="ma-trail-book-region' + (r.unlocked ? '' : ' is-locked') + '"><b>' + esc(r.icon) + ' ' + esc(r.name) + '</b><span>⭐ ' + esc(r.stars) + '/' + esc(r.maxStars) + ' · 📍 ' + esc(r.cleared) + '/' + esc(r.total) + (r.bossCleared ? ' · 👑' : '') + '</span></div>';
        }).join('') + '</div>' +
        '<h4>🔤 Found words</h4>' +
        (b.found.length ? '<ul class="ma-trail-words">' + b.found.map(function (w) {
          return '<li><b>' + esc(w.w) + '</b><span>' + esc(w.ko || w.def || '') + '</span><small>' + esc(w.where) + '</small></li>';
        }).join('') + '</ul>' : '<p class="ma-trail-foot">Find words at sparkling landmarks to fill this book.</p>') +
        '</div>';
      shell('📖 Trail Book', 'Everything you have found', html, { backLabel: '← Back', onBack: function () { paintHub(T.overview); } });
    }).catch(function (e) { D.toast(e.message, true); });
  }

  // ------------------------------------------------------------ region map

  function openRegion(id) {
    T.regionId = id;
    return D.api('/explore/region/' + encodeURIComponent(id)).then(function (data) {
      if (T.overview) T.overview.steps = data.steps;
      paintRegion(data);
      return data;
    }).catch(function (e) { D.toast(e.message, true); });
  }

  function pathSvg(allNodes) {
    // viewBox follows the 9:16 map so % positions map straight onto it.
    var nodes = allNodes.filter(function (n) { return !n.hidden; });
    var pts = nodes.map(function (n) { return [n.x * 0.9, n.y * 1.6]; });
    if (pts.length < 2) return '';
    // Discovered hidden paths branch off their parent stop as short dashed trails.
    var byId = {};
    nodes.forEach(function (n) { byId[n.id] = n; });
    var branches = allNodes.filter(function (n) { return n.hidden && byId[n.from]; }).map(function (h) {
      var a = byId[h.from];
      return '<path class="branch" d="M' + (a.x * 0.9) + ',' + (a.y * 1.6) + ' Q' + ((a.x + h.x) / 2 * 0.9) + ',' + (Math.min(a.y, h.y) * 1.6 - 4) + ' ' + (h.x * 0.9) + ',' + (h.y * 1.6) + '"/>';
    }).join('');
    var d = 'M' + pts[0][0] + ',' + pts[0][1];
    for (var i = 1; i < pts.length; i++) {
      var p0 = pts[i - 1], p1 = pts[i];
      var cx = (p0[0] + p1[0]) / 2;
      d += ' C' + cx + ',' + p0[1] + ' ' + cx + ',' + p1[1] + ' ' + p1[0] + ',' + p1[1];
    }
    var lastCleared = -1;
    nodes.forEach(function (n, i) { if (n.cleared) lastCleared = i; });
    var dDone = '';
    if (lastCleared > 0) {
      dDone = 'M' + pts[0][0] + ',' + pts[0][1];
      for (var j = 1; j <= lastCleared; j++) {
        var a = pts[j - 1], b = pts[j], cxx = (a[0] + b[0]) / 2;
        dDone += ' C' + cxx + ',' + a[1] + ' ' + cxx + ',' + b[1] + ' ' + b[0] + ',' + b[1];
      }
    }
    return '<svg class="ma-trail-path" viewBox="0 0 90 160" preserveAspectRatio="none">' +
      '<path class="shadow" d="' + d + '"/><path class="dots" d="' + d + '"/>' +
      (dDone ? '<path class="done" d="' + dDone + '"/>' : '') + branches + '</svg>';
  }

  function paintRegion(data) {
    var r = data.region;
    var html = '<div class="ma-trail-scroll" id="maTrailScroll">' +
      '<div class="ma-trail-map" style="background-image:url(\'' + esc(r.map) + '\')">' +
      pathSvg(data.nodes) +
      data.nodes.map(function (n) {
        var cls = 'ma-trail-node t-' + n.type + (n.cleared ? ' is-cleared' : '') + (n.unlocked && !n.cleared ? ' is-open' : '') + (!n.unlocked ? ' is-locked' : '') + (n.type === 'boss' ? ' is-boss' : '') + (n.hidden ? ' is-hidden' : '');
        return '<button type="button" class="' + cls + '" data-node="' + esc(n.id) + '" style="left:' + n.x + '%;top:' + n.y + '%"' + (n.unlocked ? '' : ' disabled') + '>' +
          '<span class="ma-trail-pin"><img src="' + esc(n.icon) + '" alt="">' + (n.hidden ? '<i class="ma-trail-leaf">🍃</i>' : '') + '</span>' +
          (n.cleared ? stars(n.stars, 'on-map') : '') +
          '<em>' + esc(n.name) + '</em></button>';
      }).join('') +
      '</div></div>' +
      '<div class="ma-trail-panel hidden" id="maTrailPanel"></div>';
    shell(esc(r.icon) + ' ' + esc(r.name), '⭐ ' + esc(r.stars) + '/' + esc(r.maxStars) + ' · 📍 ' + esc(r.cleared) + '/' + esc(r.total) + (r.festival ? ' · 🎪 free steps · ×2 XP' : ''), html,
      { steps: data.steps, backLabel: '← Regions', onBack: function () { open(); } });
    document.querySelectorAll('.ma-trail-node').forEach(function (b) {
      b.onclick = function () {
        if (b.disabled) return;
        startNode(b.getAttribute('data-node'));
      };
    });
    // Scroll to the current stop.
    var target = document.querySelector('.ma-trail-node.is-open') || document.querySelector('.ma-trail-node.is-cleared:last-of-type');
    var sc = $('maTrailScroll');
    if (target && sc) {
      requestAnimationFrame(function () {
        var top = target.offsetTop - sc.clientHeight * 0.55;
        sc.scrollTop = Math.max(0, top);
      });
    } else if (sc) {
      requestAnimationFrame(function () { sc.scrollTop = sc.scrollHeight; });
    }
    if (data.intro && data.intro.length) {
      showDialogue(r.npc, data.intro, function () {
        D.api('/explore/region/' + encodeURIComponent(r.id) + '/intro', { method: 'POST' }).catch(function () {});
      });
    }
  }

  // ------------------------------------------------------------ dialogue

  function showDialogue(npc, lines, onDone) {
    var panel = $('maTrailPanel');
    if (!panel) return onDone && onDone();
    var i = 0;
    panel.classList.remove('hidden');
    function paint() {
      var l = lines[i];
      panel.innerHTML = '<div class="ma-trail-talk">' +
        '<img class="ma-trail-talk-img" src="' + esc(npc.img) + '" alt="">' +
        '<div class="ma-trail-bubble"><b>' + esc(l.who || npc.name) + '</b><p>' + esc(l.text) + '</p>' +
        '<button type="button" class="ma-btn ma-btn-gold ma-btn-sm" id="maTalkNext">' + (i < lines.length - 1 ? 'Next ▸' : 'Let\'s go!') + '</button></div></div>';
      $('maTalkNext').onclick = function () {
        D.sfx('click');
        i += 1;
        if (i < lines.length) return paint();
        panel.classList.add('hidden');
        panel.innerHTML = '';
        if (onDone) onDone();
      };
    }
    paint();
  }

  // ------------------------------------------------------------ activities

  function startNode(nodeId) {
    if (T.busy) return;
    T.busy = true;
    D.api('/explore/start', { method: 'POST', body: { nodeId: nodeId } }).then(function (res) {
      T.busy = false;
      if (T.overview && res.steps) T.overview.steps = res.steps;
      var chip = document.querySelector('.ma-trail-steps b');
      if (chip && res.steps) chip.textContent = res.steps.left;
      T.run = res.run;
      if (res.result) return showResult(res.result, res.run);
      renderActivity(res.run);
    }).catch(function (e) { T.busy = false; D.sfx('wrong'); D.toast(e.message, true); });
  }

  function panel() {
    var p = $('maTrailPanel');
    if (!p) {
      var body = $('maTrailBody');
      if (!body) return null;
      p = document.createElement('div');
      p.id = 'maTrailPanel';
      p.className = 'ma-trail-panel';
      body.appendChild(p);
    }
    p.classList.remove('hidden');
    return p;
  }

  function sceneHead(run, extra) {
    return '<div class="ma-trail-scene">' +
      (run.scene ? '<img class="ma-trail-art" src="' + esc(run.scene) + '" alt="">' : '') +
      '<div class="ma-trail-copy"><span class="ma-trail-kind">' + esc(run.label) + (run.replay ? ' · replay' : '') + '</span>' +
      '<h3>' + esc(run.name) + '</h3>' + (run.story ? '<p>' + esc(run.story) + '</p>' : '') + (extra || '') + '</div></div>';
  }

  function renderActivity(run) {
    T.run = run;
    stopTimer();
    var v = run.view || {};
    switch (run.type) {
      case 'npc': return renderNpc(run);
      case 'match': return renderMatch(run);
      case 'spell': return renderSpell(run);
      case 'cloze': case 'boss': case 'sound': case 'synant': case 'odd': case 'ghost': return renderQuestion(run);
      case 'scroll': case 'deep': return renderScroll(run);
      case 'sentence': return renderSentence(run);
      case 'sort': return renderSort(run);
      case 'speed': return renderSpeed(run);
      case 'evidence': return renderEvidence(run);
      case 'sequence': return renderSequence(run);
      case 'crossword': return renderCrossword(run);
      default:
        // find / treasure finish server-side on start; if we got here just finish.
        return send({});
    }
  }

  function send(body) {
    if (T.busy || !T.run) return Promise.resolve(null);
    T.busy = true;
    return D.api('/explore/' + encodeURIComponent(T.run.runId) + '/answer', { method: 'POST', body: body }).then(function (res) {
      T.busy = false;
      return res;
    }).catch(function (e) {
      T.busy = false;
      D.toast(e.message, true);
      if (e.code === 'NO_RUN' || e.code === 'DONE' || e.code === 'NO_NODE') { T.run = null; openRegion(T.regionId); }
      return null;
    });
  }

  function afterStep(res) {
    if (!res) return;
    if (res.result) return showResult(res.result, res.run);
    renderActivity(res.run);
  }

  // ---- npc
  function renderNpc(run) {
    var p = panel();
    if (!p) return;
    p.innerHTML = '';
    showDialogue(run.npc, run.view.lines || [], function () {
      send({}).then(afterStep);
    });
  }

  // ---- match pairs
  function renderMatch(run) {
    var p = panel();
    if (!p) return;
    var v = run.view;
    var picked = null;
    p.innerHTML = sceneHead(run, '<div class="ma-trail-progress">' + esc(v.remaining) + ' pairs left · ' + esc(v.mistakes) + ' slips</div>') +
      '<div class="ma-trail-match">' +
      '<div class="col">' + v.left.map(function (c) { return '<button type="button" class="ma-match-card' + (c.done ? ' is-done' : '') + '" data-t="' + esc(c.t) + '" data-side="a"' + (c.done ? ' disabled' : '') + '>' + esc(c.text) + '</button>'; }).join('') + '</div>' +
      '<div class="col">' + v.right.map(function (c) { return '<button type="button" class="ma-match-card is-meaning' + (c.done ? ' is-done' : '') + '" data-t="' + esc(c.t) + '" data-side="b"' + (c.done ? ' disabled' : '') + '>' + esc(c.text) + '</button>'; }).join('') + '</div>' +
      '</div>';
    p.querySelectorAll('.ma-match-card').forEach(function (b) {
      b.onclick = function () {
        if (T.busy || b.disabled) return;
        var side = b.getAttribute('data-side');
        if (picked && picked.side === side) { picked.el.classList.remove('is-picked'); picked = null; }
        if (!picked) { picked = { side: side, el: b, t: b.getAttribute('data-t') }; b.classList.add('is-picked'); D.sfx('click'); return; }
        var a = picked.side === 'a' ? picked.t : b.getAttribute('data-t');
        var bb = picked.side === 'b' ? picked.t : b.getAttribute('data-t');
        var first = picked.el;
        picked = null;
        b.classList.add('is-picked');
        send({ a: a, b: bb }).then(function (res) {
          if (!res) return;
          if (res.step.correct) {
            D.sfx('correct');
            first.classList.add('is-right'); b.classList.add('is-right');
            setTimeout(function () { afterStep(res); }, 350);
          } else {
            D.sfx('wrong');
            first.classList.add('is-wrong'); b.classList.add('is-wrong');
            setTimeout(function () {
              first.classList.remove('is-wrong', 'is-picked'); b.classList.remove('is-wrong', 'is-picked');
              T.run = res.run;
              var pr = p.querySelector('.ma-trail-progress');
              if (pr) pr.textContent = res.run.view.remaining + ' pairs left · ' + res.run.view.mistakes + ' slips';
            }, 500);
          }
        });
      };
    });
  }

  // ---- spell forge
  function renderSpell(run) {
    var p = panel();
    if (!p) return;
    var v = run.view, h = v.hint;
    if (!h) return send({}).then(afterStep);
    var built = [];
    p.innerHTML = sceneHead(run, '<div class="ma-trail-progress">Word ' + esc(v.round) + ' / ' + esc(v.rounds) + (h.tries ? ' · tries left ' + (3 - h.tries) : '') + '</div>') +
      '<div class="ma-spell">' +
      '<div class="ma-spell-hint"><button type="button" class="ma-audio-btn" id="maSpellAudio" title="Listen">🔊</button>' +
      '<div><b>' + esc(h.ko || '') + '</b><span>' + esc(h.def || '') + '</span></div></div>' +
      '<div class="ma-spell-slots" id="maSpellSlots">' + Array.apply(null, Array(h.len)).map(function () { return '<span class="ma-slot"></span>'; }).join('') + '</div>' +
      '<div class="ma-spell-tiles" id="maSpellTiles">' + h.tiles.map(function (t) { return '<button type="button" class="ma-tile" data-t="' + esc(t.t) + '" data-c="' + esc(t.c) + '">' + esc(t.c.toUpperCase()) + '</button>'; }).join('') + '</div>' +
      '<div class="ma-spell-actions"><button type="button" class="ma-btn ma-btn-ghost ma-btn-sm" id="maSpellUndo">⌫ Undo</button>' +
      '<button type="button" class="ma-btn ma-btn-gold" id="maSpellGo" disabled>Forge! 🔨</button></div>' +
      '<div class="ma-q-feedback" id="maSpellFb"></div></div>';
    function paintSlots() {
      var slots = p.querySelectorAll('.ma-slot');
      slots.forEach(function (s, i) { s.textContent = built[i] ? built[i].c.toUpperCase() : ''; s.classList.toggle('is-filled', !!built[i]); });
      $('maSpellGo').disabled = built.length !== h.len;
    }
    p.querySelectorAll('.ma-tile').forEach(function (t) {
      t.onclick = function () {
        if (built.length >= h.len || t.disabled) return;
        D.sfx('click');
        t.disabled = true;
        built.push({ c: t.getAttribute('data-c'), el: t });
        paintSlots();
      };
    });
    $('maSpellUndo').onclick = function () {
      var last = built.pop();
      if (last) last.el.disabled = false;
      paintSlots();
    };
    $('maSpellAudio').onclick = function () { playAudio(); };
    $('maSpellGo').onclick = function () {
      var text = built.map(function (b) { return b.c; }).join('');
      send({ text: text }).then(function (res) {
        if (!res) return;
        var fb = $('maSpellFb');
        if (res.step.correct) {
          D.sfx('correct');
          fb.className = 'ma-q-feedback good';
          fb.innerHTML = '✅ <b>' + esc(res.step.answerWord) + '</b>' + (res.step.example ? '<br><small>' + esc(res.step.example) + '</small>' : '');
          setTimeout(function () { afterStep(res); }, 1300);
        } else if (res.step.reveal) {
          D.sfx('wrong');
          fb.className = 'ma-q-feedback bad';
          fb.innerHTML = '❌ It was <b>' + esc(res.step.reveal) + '</b>' + (res.step.example ? '<br><small>' + esc(res.step.example) + '</small>' : '');
          setTimeout(function () { afterStep(res); }, 1800);
        } else {
          D.sfx('wrong');
          fb.className = 'ma-q-feedback bad';
          fb.textContent = '❌ Not quite — try again!';
          p.querySelector('.ma-spell').classList.add('is-shake');
          setTimeout(function () { p.querySelector('.ma-spell').classList.remove('is-shake'); }, 400);
          built.forEach(function (b) { b.el.disabled = false; });
          built = [];
          paintSlots();
          T.run = res.run;
        }
      });
    };
    setTimeout(playAudio, 300);
  }

  function playAudio() {
    if (!T.run) return;
    var btn = document.querySelector('.ma-audio-btn');
    if (btn) btn.classList.add('is-playing');
    D.apiBlob('/explore/' + encodeURIComponent(T.run.runId) + '/audio').then(function (blob) {
      if (T.audio) { try { T.audio.pause(); } catch (e) { /* ignore */ } }
      var url = URL.createObjectURL(blob);
      T.audio = new Audio(url);
      T.audio.onended = function () { if (btn) btn.classList.remove('is-playing'); URL.revokeObjectURL(url); };
      T.audio.play().catch(function () { if (btn) btn.classList.remove('is-playing'); });
    }).catch(function () { if (btn) btn.classList.remove('is-playing'); });
  }

  // ---- question-style: cloze / sound / boss / synant / odd / ghost
  var SKILL = { cloze: '✍️ Sentence', synonym: '🟰 Same meaning', antonym: '↔️ Opposite', odd: '🔎 Odd one out', listen: '🔊 Listen', 'listen-meaning': '🔊 Listen' };
  function skillLabel(type) {
    return D.Q_TYPE_LABEL[type] || SKILL[type] || '📖 Question';
  }

  function heartsHtml(n, max, cls) {
    var out = '';
    for (var i = 0; i < max; i++) out += '<i class="' + (i < n ? 'on' : '') + '">' + (cls === 'boss' ? '🟣' : '❤️') + '</i>';
    return '<span class="ma-hearts ' + cls + '">' + out + '</span>';
  }

  function renderQuestion(run) {
    var p = panel();
    if (!p) return;
    var v = run.view, q = v.question;
    if (!q) return send({}).then(afterStep);
    var head;
    if (run.type === 'boss') {
      head = '<div class="ma-boss">' +
        '<div class="ma-boss-side me"><b>You</b>' + heartsHtml(v.myHp, v.myMax, 'me') + '</div>' +
        '<img class="ma-boss-img" id="maBossImg" src="' + esc(run.boss.img) + '" alt="">' +
        '<div class="ma-boss-side boss"><b>' + esc(run.boss.name) + '</b>' + heartsHtml(v.bossHp, v.bossMax, 'boss') + '</div>' +
        '</div>' + (v.round === 1 && run.story ? '<p class="ma-boss-story">' + esc(run.story) + '</p>' : '');
    } else {
      head = sceneHead(run, '<div class="ma-trail-progress">Question ' + esc(v.round) + ' / ' + esc(v.rounds) + ' · ✅ ' + esc(v.correctSoFar) + '</div>' +
        (run.type === 'ghost' && v.quiet ? '<p class="ma-trail-note">The marsh is quiet — no missed words haunt you today. Here are fresh ones instead.</p>' : '') +
        (run.type === 'ghost' && !v.quiet ? '<p class="ma-trail-note">👻 These are words you missed before. Catch them for good!</p>' : ''));
    }
    var full = q.timeLimit || 18;
    p.innerHTML = head +
      '<div class="ma-q' + D.qLenCls(q.prompt, q.choices) + ' ma-trail-q">' +
      '<div class="ma-q-timer"><span id="maTrailBar"></span></div>' +
      '<div class="ma-q-head"><span class="ma-q-skill">' + (q.audio ? '🔊 Listen' : skillLabel(q.type)) + '</span><span class="ma-q-sec" id="maTrailSec">' + full + '</span></div>' +
      (q.audio ? '<div class="ma-sound-row"><button type="button" class="ma-audio-btn big" id="maSoundPlay">🔊</button><span>Tap to listen again</span></div>' : '') +
      '<div class="ma-q-prompt">' + esc(q.prompt) + '</div>' +
      '<div class="ma-q-choices">' + q.choices.map(function (c, i) { return '<button type="button" class="ma-choice" data-i="' + i + '">' + esc(c) + '</button>'; }).join('') + '</div>' +
      '<div class="ma-q-feedback" id="maTrailFb"></div></div>';
    startTimer(full, function () { answerChoice(null, null, q); });
    if (q.audio) { $('maSoundPlay').onclick = playAudio; setTimeout(playAudio, 250); }
    p.querySelectorAll('.ma-choice').forEach(function (b) {
      b.onclick = function () { answerChoice(q.choices[Number(b.getAttribute('data-i'))], b, q); };
    });
  }

  function answerChoice(choice, btn, q) {
    if (T.busy) return;
    stopTimer();
    var p = $('maTrailPanel');
    if (!p) return;
    p.querySelectorAll('.ma-choice').forEach(function (b) { b.disabled = true; });
    if (btn) btn.classList.add('is-picked');
    send({ choice: choice }).then(function (res) {
      if (!res) return;
      var st = res.step;
      p.querySelectorAll('.ma-choice').forEach(function (b) {
        if (b.textContent === String(st.answer)) b.classList.add('is-right');
        else if (b === btn) b.classList.add('is-wrong');
      });
      var fb = $('maTrailFb');
      if (fb) {
        fb.className = 'ma-q-feedback ' + (st.correct ? 'good' : 'bad');
        fb.innerHTML = (st.correct ? '✅ ' + (T.run.type === 'boss' ? 'Direct hit!' : 'Correct!') : (choice == null ? '⏰ Time\'s up! ' : '❌ ') + 'Answer: <b>' + esc(st.answer) + '</b>') +
          (st.why ? '<br><small>' + esc(st.why) + '</small>' : '');
      }
      D.sfx(st.correct ? (T.run.type === 'boss' ? 'hit' : 'correct') : 'wrong');
      if (T.run.type === 'boss') {
        var img = $('maBossImg');
        if (img) img.classList.add(st.correct ? 'is-hurt' : 'is-attack');
      }
      var wait = st.correct ? (st.why ? 1400 : 700) : (st.why ? 2600 : 1500);
      setTimeout(function () { afterStep(res); }, wait);
    });
  }

  // ---- sentence builder: tap the word tiles in order
  function renderSentence(run) {
    var p = panel();
    if (!p) return;
    var v = run.view, h = v.hint;
    if (!h) return send({}).then(afterStep);
    var built = [];
    p.innerHTML = sceneHead(run, '<div class="ma-trail-progress">Sentence ' + esc(v.round) + ' / ' + esc(v.rounds) + (h.tries ? ' · tries left ' + (3 - h.tries) : '') + '</div>') +
      '<div class="ma-spell ma-sentence">' +
      '<div class="ma-spell-hint"><div><b>' + esc(h.w) + '</b><span>' + esc(h.ko || h.def || '') + '</span></div></div>' +
      '<div class="ma-sentence-line" id="maSentLine"><span class="ma-sentence-ph">Tap the words in order…</span></div>' +
      '<div class="ma-sentence-tiles">' + h.tiles.map(function (t) { return '<button type="button" class="ma-word-tile" data-t="' + esc(t.t) + '">' + esc(t.c) + '</button>'; }).join('') + '</div>' +
      '<div class="ma-spell-actions"><button type="button" class="ma-btn ma-btn-ghost ma-btn-sm" id="maSentUndo">⌫ Undo</button>' +
      '<button type="button" class="ma-btn ma-btn-gold" id="maSentGo" disabled>Build! 🧱</button></div>' +
      '<div class="ma-q-feedback" id="maSentFb"></div></div>';
    function paintLine() {
      var line = $('maSentLine');
      line.innerHTML = built.length ? built.map(function (b, i) { return '<span class="ma-word-slot" data-i="' + i + '">' + esc(b.c) + '</span>'; }).join('') : '<span class="ma-sentence-ph">Tap the words in order…</span>';
      $('maSentGo').disabled = built.length !== h.len;
    }
    p.querySelectorAll('.ma-word-tile').forEach(function (t) {
      t.onclick = function () {
        if (t.disabled) return;
        D.sfx('click');
        t.disabled = true;
        built.push({ t: t.getAttribute('data-t'), c: t.textContent, el: t });
        paintLine();
      };
    });
    $('maSentUndo').onclick = function () {
      var last = built.pop();
      if (last) last.el.disabled = false;
      paintLine();
    };
    $('maSentGo').onclick = function () {
      send({ order: built.map(function (b) { return b.t; }) }).then(function (res) {
        if (!res) return;
        var fb = $('maSentFb'), st = res.step;
        if (st.correct) {
          D.sfx('correct');
          fb.className = 'ma-q-feedback good';
          fb.innerHTML = '✅ <b>' + esc(st.sentence) + '</b>';
          setTimeout(function () { afterStep(res); }, 1300);
        } else if (st.reveal) {
          D.sfx('wrong');
          fb.className = 'ma-q-feedback bad';
          fb.innerHTML = '❌ It was: <b>' + esc(st.reveal) + '</b>';
          setTimeout(function () { afterStep(res); }, 2200);
        } else {
          D.sfx('wrong');
          fb.className = 'ma-q-feedback bad';
          var inPlace = (st.right || []).filter(Boolean).length;
          fb.textContent = '❌ Not yet — ' + inPlace + ' of ' + h.len + ' words are in the right place. Try again!';
          p.querySelectorAll('.ma-word-slot').forEach(function (s, i) { s.classList.add(st.right && st.right[i] ? 'is-right' : 'is-wrong'); });
          setTimeout(function () {
            built.forEach(function (b) { b.el.disabled = false; });
            built = [];
            paintLine();
            T.run = res.run;
          }, 1100);
        }
      });
    };
  }

  // ---- word sort: pick a word, then a basket
  function renderSort(run) {
    var p = panel();
    if (!p) return;
    var v = run.view;
    var picked = null;
    p.innerHTML = sceneHead(run, '<div class="ma-trail-progress">' + esc(v.remaining) + ' words left · ' + esc(v.mistakes) + ' slips</div>') +
      '<div class="ma-sort">' +
      '<div class="ma-sort-words">' + v.items.map(function (it) { return '<button type="button" class="ma-word-tile' + (it.done ? ' is-done' : '') + '" data-t="' + esc(it.t) + '"' + (it.done ? ' disabled' : '') + '>' + esc(it.w) + '</button>'; }).join('') + '</div>' +
      '<p class="ma-trail-note" id="maSortHint">Tap a word, then tap its basket.</p>' +
      '<div class="ma-sort-baskets">' + v.baskets.map(function (b) {
        var inside = v.items.filter(function (it) { return it.done && it.basket === b.id; });
        return '<button type="button" class="ma-basket b-' + esc(b.id) + '" data-b="' + esc(b.id) + '"><b>' + esc(b.label) + '</b><small>' + esc(b.desc) + '</small>' +
          '<span class="ma-basket-in">' + inside.map(function (it) { return '<i>' + esc(it.w) + '</i>'; }).join('') + '</span></button>';
      }).join('') + '</div>' +
      '<div class="ma-q-feedback" id="maSortFb"></div></div>';
    p.querySelectorAll('.ma-word-tile').forEach(function (t) {
      t.onclick = function () {
        if (t.disabled) return;
        p.querySelectorAll('.ma-word-tile').forEach(function (x) { x.classList.remove('is-picked'); });
        t.classList.add('is-picked');
        picked = t;
        D.sfx('click');
        $('maSortHint').textContent = 'Where does “' + t.textContent + '” go?';
      };
    });
    p.querySelectorAll('.ma-basket').forEach(function (b) {
      b.onclick = function () {
        if (!picked || T.busy) { if (!picked) D.toast('Pick a word first!'); return; }
        var tile = picked;
        send({ t: tile.getAttribute('data-t'), basket: b.getAttribute('data-b') }).then(function (res) {
          if (!res) return;
          var st = res.step, fb = $('maSortFb');
          if (st.correct) {
            D.sfx('correct');
            b.classList.add('is-right');
            fb.className = 'ma-q-feedback good';
            fb.innerHTML = '✅ <b>' + esc(st.word) + '</b> is ' + esc(String(st.pos).toLowerCase()) + (st.def ? ' — <small>' + esc(st.def) + '</small>' : '');
            setTimeout(function () { afterStep(res); }, st.finished ? 900 : 650);
          } else {
            D.sfx('wrong');
            b.classList.add('is-wrong');
            fb.className = 'ma-q-feedback bad';
            fb.innerHTML = '❌ Not there. <b>' + esc(st.word) + '</b> is ' + esc(String(st.pos).toLowerCase()) + '.';
            setTimeout(function () { b.classList.remove('is-wrong'); if (st.finished) afterStep(res); else { T.run = res.run; renderSort(res.run); } }, 1400);
          }
        });
      };
    });
  }

  // ---- speed run
  function renderSpeed(run) {
    var p = panel();
    if (!p) return;
    var v = run.view;
    if (!v.started) {
      p.innerHTML = sceneHead(run, '<div class="ma-trail-progress">⏱️ ' + esc(v.seconds) + ' seconds · goals ' + v.goals.join(' / ') + ' correct</div>') +
        '<div class="ma-speed-ready"><p>Answer as many as you can. Wrong answers don\'t cost time — just keep going!</p>' +
        '<button type="button" class="ma-btn ma-btn-gold" id="maSpeedGo">Ready… Go! ⚡</button></div>';
      $('maSpeedGo').onclick = function () {
        send({ start: true }).then(function (res) {
          if (!res) return;
          T.speedEnd = Date.now() + (res.run.view.left || res.run.view.seconds) * 1000;
          afterStep(res);
        });
      };
      return;
    }
    var q = v.question;
    if (!q) return send({ stop: true }).then(afterStep);
    if (!T.speedEnd) T.speedEnd = Date.now() + v.left * 1000;
    var left = Math.max(0, Math.round((T.speedEnd - Date.now()) / 1000));
    var goals = v.goals, got = v.correctSoFar;
    var starsNow = got >= goals[2] ? 3 : (got >= goals[1] ? 2 : (got >= goals[0] ? 1 : 0));
    p.innerHTML = '<div class="ma-speed-head">' +
      '<div class="ma-speed-clock" id="maSpeedClock">' + left + '</div>' +
      '<div class="ma-speed-score"><b>' + esc(got) + '</b> correct' + stars(starsNow, 'small') + '<small>next ★ at ' + esc(goals.find(function (g) { return g > got; }) || goals[2]) + '</small></div></div>' +
      '<div class="ma-q' + D.qLenCls(q.prompt, q.choices) + ' ma-trail-q ma-speed-q">' +
      '<div class="ma-q-head"><span class="ma-q-skill">' + skillLabel(q.type) + '</span></div>' +
      '<div class="ma-q-prompt">' + esc(q.prompt) + '</div>' +
      '<div class="ma-q-choices">' + q.choices.map(function (c, i) { return '<button type="button" class="ma-choice" data-i="' + i + '">' + esc(c) + '</button>'; }).join('') + '</div>' +
      '<div class="ma-q-feedback" id="maTrailFb"></div></div>';
    clearInterval(T.tick);
    T.tick = setInterval(function () {
      var l = Math.max(0, Math.round((T.speedEnd - Date.now()) / 1000));
      var c = $('maSpeedClock');
      if (c) { c.textContent = l; c.classList.toggle('is-low', l <= 10); }
      if (l <= 5 && l >= 1) D.sfx('tick');
      if (l <= 0) { clearInterval(T.tick); T.tick = null; T.speedEnd = null; send({ stop: true }).then(afterStep); }
    }, 250);
    p.querySelectorAll('.ma-choice').forEach(function (b) {
      b.onclick = function () {
        if (T.busy) return;
        p.querySelectorAll('.ma-choice').forEach(function (x) { x.disabled = true; });
        send({ choice: q.choices[Number(b.getAttribute('data-i'))] }).then(function (res) {
          if (!res) return;
          var st = res.step;
          if (st.finished) { T.speedEnd = null; return afterStep(res); }
          b.classList.add(st.correct ? 'is-right' : 'is-wrong');
          if (!st.correct) p.querySelectorAll('.ma-choice').forEach(function (x) { if (x.textContent === String(st.answer)) x.classList.add('is-right'); });
          D.sfx(st.correct ? 'correct' : 'wrong');
          setTimeout(function () { renderSpeed(res.run); }, st.correct ? 250 : 900);
        });
      };
    });
  }

  // ---- evidence hunt: answer, then tap the proof sentence
  function renderEvidence(run) {
    var p = panel();
    if (!p) return;
    var v = run.view, q = v.question;
    if (!q) return send({}).then(afterStep);
    var choose = v.phase === 'choose';
    var full = q.timeLimit || 45;
    p.innerHTML = '<div class="ma-scroll ma-evidence">' +
      '<div class="ma-trail-progress">🔍 ' + esc(run.name) + ' · Question ' + esc(v.round) + ' / ' + esc(v.rounds) + ' · ' + esc(v.points) + '/' + esc(v.maxPoints) + ' pts</div>' +
      '<article class="ma-scroll-paper' + (choose ? '' : ' is-tappable') + '"><h4>' + esc(v.passage.title || 'A short story') + '</h4><p>' +
      v.passage.sentences.map(function (s, i) { return '<span class="ma-sent" data-i="' + i + '">' + esc(s) + '</span> '; }).join('') + '</p></article>' +
      '<div class="ma-q' + (choose ? D.qLenCls(q.prompt, q.choices) : '') + ' ma-trail-q">' +
      '<div class="ma-q-timer"><span id="maTrailBar"></span></div>' +
      '<div class="ma-q-head"><span class="ma-q-skill">' + (choose ? '📖 ' + esc(String(q.type || '').replace(/_/g, ' ').toLowerCase()) : '🔍 Find the proof') + '</span><span class="ma-q-sec" id="maTrailSec">' + full + '</span></div>' +
      '<div class="ma-q-prompt">' + esc(q.prompt) + (choose ? '' : '<br><small>Answer: <b>' + esc(q.answer) + '</b> — now tap the sentence in the story that proves it.</small>') + '</div>' +
      (choose ? '<div class="ma-q-choices">' + q.choices.map(function (c, i) { return '<button type="button" class="ma-choice" data-i="' + i + '">' + esc(c) + '</button>'; }).join('') + '</div>' : '') +
      '<div class="ma-q-feedback" id="maTrailFb"></div></div></div>';
    function finishStep(res, delay) { setTimeout(function () { afterStep(res); }, delay); }
    if (choose) {
      var pick = function (i, btn) {
        if (T.busy) return;
        stopTimer();
        p.querySelectorAll('.ma-choice').forEach(function (b) { b.disabled = true; });
        if (btn) btn.classList.add('is-picked');
        send({ choice: i }).then(function (res) {
          if (!res) return;
          var st = res.step;
          p.querySelectorAll('.ma-choice').forEach(function (b, k) {
            if (k === st.answerIndex) b.classList.add('is-right');
            else if (b === btn) b.classList.add('is-wrong');
          });
          var fb = $('maTrailFb');
          fb.className = 'ma-q-feedback ' + (st.correct ? 'good' : 'bad');
          fb.innerHTML = st.correct ? '✅ Correct! Now find the proof…' : '❌ The answer was <b>' + esc(st.answer) + '</b>. Now find the proof…';
          D.sfx(st.correct ? 'correct' : 'wrong');
          finishStep(res, st.correct ? 1000 : 1800);
        });
      };
      startTimer(full, function () { pick(-1, null); });
      p.querySelectorAll('.ma-choice').forEach(function (b) { b.onclick = function () { pick(Number(b.getAttribute('data-i')), b); }; });
    } else {
      var tap = function (i, el) {
        if (T.busy) return;
        stopTimer();
        p.querySelectorAll('.ma-sent').forEach(function (s) { s.classList.add('is-locked'); });
        if (el) el.classList.add('is-picked');
        send({ sentence: i }).then(function (res) {
          if (!res) return;
          var st = res.step;
          p.querySelectorAll('.ma-sent').forEach(function (s, k) {
            if (k === st.evIdx) s.classList.add('is-right');
            else if (s === el) s.classList.add('is-wrong');
          });
          var fb = $('maTrailFb');
          fb.className = 'ma-q-feedback ' + (st.correct ? 'good' : 'bad');
          fb.innerHTML = (st.correct ? '✅ That\'s the proof! ' : '❌ The proof is highlighted in green. ') + (st.explain ? '<small>' + esc(st.explain) + '</small>' : '');
          D.sfx(st.correct ? 'correct' : 'wrong');
          finishStep(res, st.correct ? 1400 : 2800);
        });
      };
      startTimer(full, function () { tap(-1, null); });
      p.querySelectorAll('.ma-sent').forEach(function (s) { s.onclick = function () { tap(Number(s.getAttribute('data-i')), s); }; });
    }
  }

  // ---- sequence stones: order the sentences
  function renderSequence(run) {
    var p = panel();
    if (!p) return;
    var v = run.view;
    var built = [];
    p.innerHTML = sceneHead(run, '<div class="ma-trail-progress">📜 ' + esc(v.title || 'A story') + ' · try ' + esc(v.tries + 1) + ' / ' + esc(v.triesMax) + '</div>') +
      '<div class="ma-seq">' +
      '<p class="ma-trail-note">Tap the sentences in story order — first to last.</p>' +
      '<ol class="ma-seq-line" id="maSeqLine"></ol>' +
      '<div class="ma-seq-tiles">' + v.tiles.map(function (t) { return '<button type="button" class="ma-seq-tile" data-t="' + esc(t.t) + '">' + esc(t.c) + '</button>'; }).join('') + '</div>' +
      '<div class="ma-spell-actions"><button type="button" class="ma-btn ma-btn-ghost ma-btn-sm" id="maSeqUndo">⌫ Undo</button>' +
      '<button type="button" class="ma-btn ma-btn-gold" id="maSeqGo" disabled>Cross! 🪨</button></div>' +
      '<div class="ma-q-feedback" id="maSeqFb"></div></div>';
    function paintLine() {
      $('maSeqLine').innerHTML = built.map(function (b) { return '<li>' + esc(b.c) + '</li>'; }).join('');
      $('maSeqGo').disabled = built.length !== v.len;
    }
    p.querySelectorAll('.ma-seq-tile').forEach(function (t) {
      t.onclick = function () {
        if (t.disabled) return;
        D.sfx('click');
        t.disabled = true;
        built.push({ t: t.getAttribute('data-t'), c: t.textContent, el: t });
        paintLine();
      };
    });
    $('maSeqUndo').onclick = function () {
      var last = built.pop();
      if (last) last.el.disabled = false;
      paintLine();
    };
    $('maSeqGo').onclick = function () {
      send({ order: built.map(function (b) { return b.t; }) }).then(function (res) {
        if (!res) return;
        var st = res.step, fb = $('maSeqFb');
        p.querySelectorAll('#maSeqLine li').forEach(function (li, i) { li.classList.add(st.right && st.right[i] ? 'is-right' : 'is-wrong'); });
        if (st.correct) {
          D.sfx('cheer');
          fb.className = 'ma-q-feedback good';
          fb.textContent = '✅ Perfect order!';
          setTimeout(function () { afterStep(res); }, 1200);
        } else if (st.reveal) {
          D.sfx('wrong');
          fb.className = 'ma-q-feedback bad';
          fb.innerHTML = '❌ The right order was:<ol class="ma-seq-reveal">' + st.reveal.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
          setTimeout(function () { afterStep(res); }, 3500);
        } else {
          D.sfx('wrong');
          fb.className = 'ma-q-feedback bad';
          fb.textContent = '❌ ' + st.inPlace + ' of ' + v.len + ' stones are in place. Try again!';
          setTimeout(function () { T.run = res.run; renderSequence(res.run); }, 1600);
        }
      });
    };
  }

  // ---- crossword (pick a clue → type the whole word → auto-check)
  function crosswordGridHtml(v) {
    var html = '<div class="ma-xword-grid" style="--xc:' + v.cols + '">';
    for (var r = 0; r < v.rows; r++) {
      for (var c = 0; c < v.cols; c++) {
        var cell = v.grid[r][c];
        if (!cell) { html += '<i class="ma-xword-block"></i>'; continue; }
        var cls = 'ma-xword-cell' + (cell.ch ? ' is-ok' : '');
        html += '<button type="button" class="' + cls + '" data-r="' + r + '" data-c="' + c + '">' +
          (cell.num ? '<sup>' + cell.num + '</sup>' : '') +
          '<span>' + esc((cell.ch || '').toUpperCase()) + '</span></button>';
      }
    }
    return html + '</div>';
  }

  function crosswordCluesHtml(v) {
    function list(title, arr) {
      return '<div class="ma-xword-clue-col"><b>' + title + '</b><ul>' + arr.map(function (cl) {
        return '<li class="' + (cl.done ? 'is-done' : '') + '" data-num="' + cl.num + '" data-dir="' + esc(cl.dir) + '">' +
          '<em>' + cl.num + '.</em> ' + esc(cl.def) +
          (cl.ko ? ' <small class="ma-xword-ko">🇰🇷 ' + esc(cl.ko) + '</small>' : '') +
          ' <small>(' + cl.len + ')</small></li>';
      }).join('') + '</ul></div>';
    }
    return '<div class="ma-xword-clues">' + list('Across', v.clues.across || []) + list('Down', v.clues.down || []) + '</div>';
  }

  function crosswordAnswerHtml(run) {
    var letters = run && run.lettersLeft != null ? run.lettersLeft : 0;
    return '<div class="ma-xword-answer" id="maXwordAnswer">' +
      '<div class="ma-xword-cluebox" id="maXwordClue">Tap a clue below</div>' +
      '<div class="ma-xword-typewrap">' +
      '<input class="ma-xword-type" id="maXwordType" type="text" inputmode="text" enterkeyhint="go" ' +
      'autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" ' +
      'placeholder="Type the whole word…" disabled>' +
      '<button type="button" class="ma-btn ma-btn-gold ma-btn-sm" id="maXwordGo" disabled>Go</button>' +
      '</div>' +
      '<div class="ma-xword-actions">' +
      '<button type="button" class="ma-btn ma-btn-ghost ma-btn-sm" data-x-hint>🇰🇷 KO</button>' +
      '<button type="button" class="ma-btn ma-btn-ghost ma-btn-sm" data-x-letter>🔓 Letter (<span data-x-letters>' + esc(letters) + '</span>)</button>' +
      '<button type="button" class="ma-btn ma-btn-ghost ma-btn-sm" data-x-reveal>Reveal</button>' +
      '<span class="ma-xword-progress" id="maXwordProg"></span>' +
      '</div>' +
      '<div class="ma-q-feedback" data-x-fb"></div>' +
      '</div>';
  }

  function bindCrossword(host, run, sendFn, afterFn) {
    var v = run.view;
    var entries = v.entries || [];
    var selected = null;
    var busy = false;
    var typeIn = host.querySelector('#maXwordType');
    var goBtn = host.querySelector('#maXwordGo');
    var clueBox = host.querySelector('#maXwordClue');
    var prog = host.querySelector('#maXwordProg');
    var fb = host.querySelector('[data-x-fb]');

    function entryKey(e) { return e.num + ':' + e.dir; }

    function findEntry(num, dir) {
      return entries.find(function (e) { return e.num === num && e.dir === dir; }) || null;
    }

    function entriesAt(r, c) {
      return entries.filter(function (e) {
        return e.cells.some(function (rc) { return rc[0] === r && rc[1] === c; });
      });
    }

    function paintProgress() {
      if (prog) prog.textContent = (v.left != null ? (v.total - v.left) : 0) + ' / ' + (v.total || entries.length) + ' words';
      var letterEl = host.querySelector('[data-x-letters]');
      if (letterEl && run.lettersLeft != null) letterEl.textContent = String(run.lettersLeft);
    }

    function highlight(entry) {
      host.querySelectorAll('.ma-xword-cell.is-focus, .ma-xword-cell.is-word').forEach(function (el) {
        el.classList.remove('is-focus', 'is-word');
      });
      host.querySelectorAll('.ma-xword-clues li').forEach(function (li) {
        var on = entry && Number(li.getAttribute('data-num')) === entry.num && li.getAttribute('data-dir') === entry.dir;
        li.classList.toggle('is-on', !!on);
      });
      if (!entry) return;
      entry.cells.forEach(function (rc, i) {
        var el = host.querySelector('.ma-xword-cell[data-r="' + rc[0] + '"][data-c="' + rc[1] + '"]');
        if (!el) return;
        el.classList.add('is-word');
        if (i === 0) el.classList.add('is-focus');
      });
    }

    function selectEntry(entry, openKb) {
      if (!entry) return;
      selected = entry;
      host.setAttribute('data-hint-num', String(entry.num));
      host.setAttribute('data-hint-dir', entry.dir);
      if (clueBox) {
        clueBox.innerHTML = '<b>' + entry.num + ' ' + (entry.dir === 'across' ? 'Across' : 'Down') +
          '</b> · ' + entry.len + ' letters<br><span>' + esc(entry.def) + '</span>' +
          (entry.ko ? '<br><small class="ma-xword-ko">🇰🇷 ' + esc(entry.ko) + '</small>' : '') +
          (entry.done ? '<br><small>✅ Solved</small>' : '');
      }
      highlight(entry);
      if (typeIn) {
        typeIn.disabled = !!entry.done;
        typeIn.maxLength = entry.len;
        typeIn.placeholder = entry.done ? 'Already solved' : ('Type ' + entry.len + ' letters…');
        typeIn.value = '';
        if (openKb && !entry.done) {
          try { typeIn.focus({ preventScroll: true }); } catch (e) { try { typeIn.focus(); } catch (e2) { /* ignore */ } }
        }
      }
      if (goBtn) goBtn.disabled = !!entry.done;
      paintProgress();
    }

    function nextUnsolved(after) {
      var list = entries.filter(function (e) { return !e.done; });
      if (!list.length) return null;
      if (!after) return list[0];
      var i = list.findIndex(function (e) { return entryKey(e) === entryKey(after); });
      return list[(i + 1) % list.length] || list[0];
    }

    function submitGuess() {
      if (busy || !selected || selected.done || !typeIn) return;
      var text = String(typeIn.value || '').toLowerCase().replace(/[^a-z]/g, '');
      if (!text) { D.toast('Type the whole word!'); return; }
      if (text.length !== selected.len) {
        if (fb) {
          fb.className = 'ma-q-feedback bad';
          fb.textContent = 'Need ' + selected.len + ' letters (you typed ' + text.length + ')';
        }
        return;
      }
      busy = true;
      if (goBtn) goBtn.disabled = true;
      sendFn({ action: 'guess', num: selected.num, dir: selected.dir, text: text }).then(function (res) {
        busy = false;
        if (!res) { if (goBtn) goBtn.disabled = false; return; }
        if (res.step && res.step.finished) {
          D.sfx('cheer');
          return afterFn(res);
        }
        if (res.run) {
          run = res.run;
          v = run.view;
          entries = v.entries || [];
        }
        if (res.step && res.step.correct) {
          D.sfx('correct');
          if (fb) { fb.className = 'ma-q-feedback good'; fb.textContent = '✅ ' + text.toUpperCase() + '!'; }
          paintCrosswordHost(host, run, sendFn, afterFn, { after: selected.num + ':' + selected.dir });
        } else {
          D.sfx('wrong');
          if (fb) { fb.className = 'ma-q-feedback bad'; fb.textContent = '❌ Not quite — try again!'; }
          typeIn.value = '';
          if (goBtn) goBtn.disabled = false;
          try { typeIn.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
          var box = host.querySelector('#maXwordAnswer');
          if (box) {
            box.classList.add('is-shake');
            setTimeout(function () { box.classList.remove('is-shake'); }, 400);
          }
        }
      });
    }

    host.querySelectorAll('.ma-xword-clues li').forEach(function (li) {
      li.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        var entry = findEntry(Number(li.getAttribute('data-num')), li.getAttribute('data-dir'));
        selectEntry(entry, true);
      });
    });

    host.querySelectorAll('.ma-xword-cell').forEach(function (b) {
      b.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        var r = Number(b.getAttribute('data-r'));
        var c = Number(b.getAttribute('data-c'));
        var hits = entriesAt(r, c);
        if (!hits.length) return;
        var pick = hits.find(function (h) { return !h.done; }) || hits[0];
        if (selected && hits.length > 1) {
          var cur = hits.findIndex(function (h) { return entryKey(h) === entryKey(selected); });
          if (cur >= 0) pick = hits[(cur + 1) % hits.length];
        }
        selectEntry(pick, true);
      });
    });

    if (typeIn) {
      typeIn.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); submitGuess(); }
      });
      typeIn.addEventListener('input', function () {
        typeIn.value = String(typeIn.value || '').replace(/[^a-zA-Z]/g, '').slice(0, selected ? selected.len : 20);
        if (selected && typeIn.value.length === selected.len) submitGuess();
      });
    }
    if (goBtn) goBtn.onclick = submitGuess;

    var hintBtn = host.querySelector('[data-x-hint]');
    if (hintBtn) hintBtn.onclick = function () {
      if (!selected) { D.toast('Pick a clue first.'); return; }
      sendFn({ action: 'hint', num: selected.num, dir: selected.dir }).then(function (res) {
        if (!res) return;
        D.sfx('click');
        if (res.run) { run = res.run; v = run.view; entries = v.entries || []; }
        paintCrosswordHost(host, run, sendFn, afterFn, { keep: selected.num + ':' + selected.dir });
        if (res.step && res.step.ko) D.toast('🇰🇷 ' + res.step.ko);
        else D.toast('No Korean hint for that clue.');
      });
    };

    var letterBtn = host.querySelector('[data-x-letter]');
    if (letterBtn) letterBtn.onclick = function () {
      if (!selected) { D.toast('Pick a clue first.'); return; }
      if (!(run.lettersLeft > 0)) {
        D.toast('Buy Crossword Letters ×5 in the Shop for $1!');
        return;
      }
      if (busy) return;
      busy = true;
      sendFn({ action: 'letter', num: selected.num, dir: selected.dir }).then(function (res) {
        busy = false;
        if (!res) return;
        if (res.step && res.step.lettersLeft != null) run.lettersLeft = res.step.lettersLeft;
        if (res.lettersLeft != null) run.lettersLeft = res.lettersLeft;
        if (res.step && res.step.finished) {
          D.sfx('cheer');
          if (res.step.view) showRevealThenFinish(host, run, res, afterFn);
          else afterFn(res);
          return;
        }
        D.sfx('click');
        if (res.run) {
          res.run.lettersLeft = run.lettersLeft;
          run = res.run; v = run.view; entries = v.entries || [];
        }
        if (res.step && res.step.letter) {
          if (fb) {
            fb.className = 'ma-q-feedback good';
            fb.textContent = '🔓 ' + String(res.step.ch || '').toUpperCase();
          }
        } else if (res.step && res.step.full) {
          D.toast('That word is already filled!');
        }
        paintCrosswordHost(host, run, sendFn, afterFn, { keep: selected.num + ':' + selected.dir });
      });
    };

    var revealBtn = host.querySelector('[data-x-reveal]');
    if (revealBtn) revealBtn.onclick = function () {
      if (!confirm('Show all answers? You\'ll get 1★.')) return;
      sendFn({ action: 'reveal' }).then(function (res) {
        if (!res) return;
        D.sfx('wrong');
        showRevealThenFinish(host, run, res, afterFn);
      });
    };

    paintProgress();
    var start = null;
    var opts = host._xwordOpts || {};
    if (opts.after) {
      var afterParts = String(opts.after).split(':');
      var afterEntry = { num: Number(afterParts[0]), dir: afterParts[1] };
      start = nextUnsolved(afterEntry);
    } else if (opts.keep) {
      var keepParts = String(opts.keep).split(':');
      start = findEntry(Number(keepParts[0]), keepParts[1]) || nextUnsolved(null);
    } else {
      start = nextUnsolved(null);
    }
    host._xwordOpts = null;
    if (start) selectEntry(start, !!(opts.after || opts.keep));
  }

  function showRevealThenFinish(host, run, res, afterFn) {
    var view = (res.step && res.step.view) || (res.run && res.run.view) || null;
    if (!view) { afterFn(res); return; }
    var shown = {
      practice: !!run.practice,
      dollarLeft: run.dollarLeft,
      lettersLeft: run.lettersLeft || 0,
      view: view,
      label: 'Answers'
    };
    host.innerHTML = '<div class="ma-xword">' +
      '<div class="ma-trail-progress">📖 Here are the answers…</div>' +
      crosswordGridHtml(view) +
      crosswordCluesHtml(view) +
      '<p class="ma-muted" style="text-align:center;margin:0.4rem 0 0">Finishing in a moment…</p>' +
      '</div>';
    host.querySelectorAll('.ma-xword-cell').forEach(function (el) { el.disabled = true; });
    setTimeout(function () { afterFn(res); }, 2800);
  }

  function paintCrosswordHost(host, run, sendFn, afterFn, opts) {
    var v = run.view;
    var head = run.practice
      ? '<div class="ma-trail-progress">Crossword · $ left today: ' + esc(run.dollarLeft != null ? run.dollarLeft : '?') +
        ' · 🔓 ' + esc(run.lettersLeft != null ? run.lettersLeft : 0) +
        ' · ' + esc(v.left != null ? v.left : '?') + ' words left</div>'
      : '';
    host.innerHTML = (run.practice ? '' : sceneHead(run, head)) +
      (run.practice ? head : '') +
      '<div class="ma-xword">' +
      crosswordAnswerHtml(run) +
      crosswordGridHtml(v) +
      crosswordCluesHtml(v) +
      '</div>';
    host._xwordOpts = opts || null;
    bindCrossword(host, run, sendFn, afterFn);
  }

  function renderCrossword(run) {
    var p = panel();
    if (!p) return;
    paintCrosswordHost(p, run, send, afterStep);
  }

  /** WordDex entry: same UI in a trail shell, rewards via /game/crossword. */
  function openPractice() {
    D.api('/crossword/start', { method: 'POST', body: {} }).then(function (run) {
      T.practice = true;
      T.run = run;
      shell('Crossword', 'Practice · your vocab level', '', {
        backLabel: '✕',
        onBack: close
      });
      var body = $('maTrailBody');
      var p = document.createElement('div');
      p.id = 'maTrailPanel';
      p.className = 'ma-trail-panel';
      body.appendChild(p);
      function practiceSend(body) {
        if (T.busy) return Promise.resolve(null);
        T.busy = true;
        return D.api('/crossword/answer', { method: 'POST', body: body }).then(function (res) {
          T.busy = false;
          return res;
        }).catch(function (e) {
          T.busy = false;
          D.toast(e.message, true);
          return null;
        });
      }
      function practiceDone(res) {
        var result = res && res.result;
        T.run = null;
        if (!result) { close(); return; }
        var revealed = !!result.revealed;
        p.innerHTML = '<div class="ma-trail-result ' + (revealed ? 'lose' : 'win') + '">' +
          '<h3>' + (revealed ? 'Answers revealed' : 'Crossword clear!') + '</h3>' +
          (revealed ? '' : stars(result.stars, 'big')) +
          '<p>' + esc(result.story) + '</p>' +
          '<div class="ma-reward-row">' +
          (result.xp ? '<span>⭐ +' + esc(result.xp) + ' XP</span>' : '') +
          (result.dollars ? '<span>💵 +$' + esc(result.dollars) + '</span>' : '') +
          (result.dollarTomorrow ? '<span>💵 tomorrow</span>' : '') +
          (revealed ? '<span>No reward</span>' : '') +
          '</div>' +
          '<div class="ma-result-actions">' +
          '<button type="button" class="ma-btn ma-btn-gold" id="maCxAgain">Play again</button>' +
          '<button type="button" class="ma-btn ma-btn-ghost" id="maCxClose">Done</button>' +
          '</div></div>';
        D.sfx(revealed ? 'wrong' : (result.stars >= 3 ? 'cheer' : 'correct'));
        $('maCxClose').onclick = function () { T.practice = false; removeEl(); if (D.onClose) D.onClose(); };
        $('maCxAgain').onclick = function () { openPractice(); };
      }
      paintCrosswordHost(p, run, practiceSend, practiceDone);
    }).catch(function (e) { D.toast(e.message, true); });
  }

  // ---- story scroll
  function renderScroll(run) {
    var p = panel();
    if (!p) return;
    var v = run.view, q = v.question;
    if (!q) return send({}).then(afterStep);
    var full = q.timeLimit || 45;
    p.innerHTML = '<div class="ma-scroll">' +
      '<div class="ma-trail-progress">📜 ' + esc(run.name) + ' · Question ' + esc(v.round) + ' / ' + esc(v.rounds) + '</div>' +
      '<article class="ma-scroll-paper"><h4>' + esc(v.passage.title || 'A short story') + '</h4><p>' + esc(v.passage.text).replace(/\n+/g, '</p><p>') + '</p></article>' +
      '<div class="ma-q' + D.qLenCls(q.prompt, q.choices) + ' ma-trail-q">' +
      '<div class="ma-q-timer"><span id="maTrailBar"></span></div>' +
      '<div class="ma-q-head"><span class="ma-q-skill">📖 ' + esc(String(q.type || '').replace(/_/g, ' ').toLowerCase()) + '</span><span class="ma-q-sec" id="maTrailSec">' + full + '</span></div>' +
      '<div class="ma-q-prompt">' + esc(q.prompt) + '</div>' +
      '<div class="ma-q-choices">' + q.choices.map(function (c, i) { return '<button type="button" class="ma-choice" data-i="' + i + '">' + esc(c) + '</button>'; }).join('') + '</div>' +
      '<div class="ma-q-feedback" id="maTrailFb"></div></div></div>';
    function pick(i, btn) {
      if (T.busy) return;
      stopTimer();
      p.querySelectorAll('.ma-choice').forEach(function (b) { b.disabled = true; });
      if (btn) btn.classList.add('is-picked');
      send({ choice: i }).then(function (res) {
        if (!res) return;
        var st = res.step;
        p.querySelectorAll('.ma-choice').forEach(function (b, k) {
          if (k === st.answerIndex) b.classList.add('is-right');
          else if (b === btn) b.classList.add('is-wrong');
        });
        var fb = $('maTrailFb');
        fb.className = 'ma-q-feedback ' + (st.correct ? 'good' : 'bad');
        fb.innerHTML = (st.correct ? '✅ Correct! ' : '❌ ') + (st.explain ? '<small>' + esc(st.explain) + '</small>' : '');
        D.sfx(st.correct ? 'correct' : 'wrong');
        setTimeout(function () { afterStep(res); }, st.correct ? 1200 : 2600);
      });
    }
    startTimer(full, function () { pick(-1, null); });
    p.querySelectorAll('.ma-choice').forEach(function (b) {
      b.onclick = function () { pick(Number(b.getAttribute('data-i')), b); };
    });
  }

  // ---- timer
  function startTimer(full, onEnd) {
    stopTimer();
    var bar = $('maTrailBar');
    if (bar) {
      bar.style.transition = 'none'; bar.style.width = '100%';
      void bar.offsetWidth;
      bar.style.transition = 'width ' + full + 's linear'; bar.style.width = '0%';
    }
    var startAt = Date.now();
    T.tick = setInterval(function () {
      var left = Math.max(0, full - Math.floor((Date.now() - startAt) / 1000));
      var sec = $('maTrailSec');
      if (sec) sec.textContent = left;
      if (left <= 3 && left >= 1) D.sfx('tick');
      if (Date.now() - startAt >= full * 1000) { stopTimer(); onEnd(); }
    }, 250);
  }

  function stopTimer() {
    clearInterval(T.tick);
    T.tick = null;
    var bar = $('maTrailBar');
    if (bar) { bar.style.width = getComputedStyle(bar).width; bar.style.transition = 'none'; }
  }

  // ------------------------------------------------------------ result

  function showResult(result, run) {
    stopTimer();
    T.run = null;
    var p = panel();
    if (!p) return;
    var title = !result.won ? 'Knocked back… 💨' : (result.final ? 'The Lexicon is restored! 📖✨' : (run.nodeType === 'boss' ? 'Boss defeated! 👑' : (result.found ? 'You found a word! ✨' : (run.hidden ? 'Secret found! 🍃' : 'Landmark cleared!'))));
    var scene = run.scene;
    p.innerHTML = '<div class="ma-trail-result ' + (result.won ? 'win' : 'lose') + (result.final ? ' is-final' : '') + '">' +
      (scene ? '<img class="ma-trail-art" src="' + esc(scene) + '" alt="">' : '') +
      '<h3>' + title + '</h3>' +
      (result.won ? stars(result.stars, 'big') : '') +
      '<p>' + esc(result.story) + '</p>' +
      (result.found ? '<div class="ma-trail-found"><b>' + esc(result.found.w) + '</b><span>' + esc(result.found.ko || '') + '</span><small>' + esc(result.found.def || '') + '</small></div>' : '') +
      '<div class="ma-reward-row">' +
      (result.xp ? '<span>⭐ +' + esc(result.xp) + ' XP</span>' : '') +
      (result.page ? '<span>📜 +1 page</span>' : '') +
      (result.dollars ? '<span>💵 +$' + esc(result.dollars) + '</span>' : '') +
      '</div>' +
      (result.reward ? D.rewardLineHtml(result.reward) : '') +
      (result.egg ? '<div class="ma-trail-egg">🥚 <b>' + esc(result.egg.item.name) + '</b><small>A new pet egg is warming in your room!</small></div>' : '') +
      (result.discovered ? '<div class="ma-trail-discover">🍃 <b>Hidden path discovered!</b><small>' + esc(result.discovered.name) + ' · ' + esc(result.discovered.label) + ' — look for it on the map.</small></div>' : '') +
      (result.final ? '<div class="ma-trail-discover">🏆 <b>New title: Lexicon Keeper</b><small>Equip it from your profile.</small></div>' : '') +
      (result.festivalDone ? '<div class="ma-trail-egg">🎀 <b>Festival finished!</b><small>Come back next weekend for a new festival.</small></div>' : '') +
      '<div class="ma-result-actions">' +
      (result.won && result.next && !result.regionComplete ? '<button type="button" class="ma-btn ma-btn-gold" id="maTrailNextNode">Next: ' + esc(result.next.name) + ' ➜</button>' : '') +
      '<button type="button" class="ma-btn' + (result.won && result.next && !result.regionComplete ? ' ma-btn-ghost' : ' ma-btn-gold') + '" id="maTrailBackMap">Back to the map</button>' +
      '</div></div>';
    D.sfx(result.won ? (run.nodeType === 'boss' ? 'win' : (result.stars === 3 ? 'cheer' : 'correct')) : 'wrong');
    if (result.discovered) setTimeout(function () { D.sfx('cheer'); }, 500);
    var back = function () { openRegion(T.regionId); };
    var go = function (fn) {
      if (result.reward && result.reward.type === 'item' && result.reward.item) D.openChest(result.reward, fn);
      else fn();
    };
    $('maTrailBackMap').onclick = function () { go(back); };
    var nx = $('maTrailNextNode');
    if (nx) nx.onclick = function () { go(function () { openRegion(T.regionId).then(function () { startNode(result.next.id); }); }); };
    if (result.regionComplete && result.won && !result.festival) {
      setTimeout(function () { D.toast('🎉 ' + esc(run.region.name) + ' complete! A new region may have opened.'); }, 600);
    }
  }

  window.MagicTrail = { init: init, open: open, close: close, openPractice: openPractice };
})();
