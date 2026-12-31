/* SAT practice test: modelled on the Digital SAT test screen. The server owns the clock and the answer key. */
(function () {
  'use strict';

  var app = document.getElementById('app');
  var esc = window.SatRender.esc;
  var params = new URLSearchParams(location.search);
  var role = '';
  var sid = '';

  var S = {
    gate: false,
    data: null,
    offset: 0,
    view: 'loading',
    qi: 0,
    review: false,
    elim: false,
    hlMode: null,
    pending: {},
    enteredAt: null,
    timerHidden: false,
    timerId: null,
    flushId: null,
    navOpen: false,
    dirOpen: false,
    moreOpen: false,
    submitting: false,
    timeUpShown: false,
    saveBad: false,
    ann: {},
    notes: {}
  };
  var calc = { win: null, obj: null, loading: false };
  var ref = { win: null };
  var notesWin = null;

  // ------------------------------------------------------------ helpers

  function icon(name, cls) {
    var paths = {
      flag: '<path d="M6 21V4h11l-2 4 2 4H6"/>',
      calc: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2M12 12h2M16 12h0M8 16h2M12 16h2M16 16h0"/>',
      book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 21V5M9 7h6"/>',
      pen: '<path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 6l3 3"/>',
      marker: '<path d="M4 20h6M9 14l-2 3 3 1 2-2M9 14L17 6l3 3-8 8z"/>',
      trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6"/>',
      more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
      down: '<path d="M6 9l6 6 6-6"/>',
      up: '<path d="M6 15l6-6 6 6"/>',
      user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
      check: '<path d="M5 12l5 5 9-10"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
      help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7M12 17h0"/>',
      list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h0M4 12h0M4 18h0"/>'
    };
    return '<svg class="i ' + (cls || '') + '" viewBox="0 0 24 24" aria-hidden="true">' + (paths[name] || '') + '</svg>';
  }

  function tex(s, display) {
    try {
      return window.katex.renderToString(s, { displayMode: !!display, throwOnError: false, strict: 'ignore' });
    } catch (e) { return esc(s); }
  }

  function fmtClock(ms) {
    var total = Math.max(0, Math.ceil(ms / 1000));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    var mm = h ? String(m).padStart(2, '0') : String(m);
    return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
  }

  function now() { return Date.now() + S.offset; }
  function remaining() { return S.data && S.data.session.stepDeadline ? S.data.session.stepDeadline - now() : 0; }
  function kindOf() { return (S.data && S.data.config && S.data.config.kind) || (S.data && S.data.session && S.data.session.kind) || 'exam'; }
  function isExamKind() { return kindOf() === 'exam'; }
  function isUntimed() {
    if (!S.data) return false;
    if (S.data.config && S.data.config.untimed) return true;
    if (S.data.session && S.data.session.untimed) return true;
    return !!(S.data.info && S.data.info.minutes === 0);
  }
  function brandLine() {
    var k = kindOf();
    if (k === 'drill') return 'Salt Academy · Wrong-answer drill';
    if (k === 'practice') return 'Salt Academy · Daily SAT practice';
    return 'Salt Academy · SAT Practice Test';
  }

  function api(path, opts) {
    return window.SaltApp.api('/api/sat-exam' + path, opts || {}, role);
  }

  function token() { return window.SaltApp.getToken(role); }

  function fmtDate(ms) {
    return new Date(ms).toLocaleString('en-GB', { timeZone: 'Asia/Seoul', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  function detectRole() {
    var order = params.get('preview') ? ['teacher', 'admin', 'principal', 'staff', 'student'] : ['student', 'teacher', 'admin', 'principal', 'staff'];
    for (var i = 0; i < order.length; i++) if (window.SaltApp.getToken(order[i])) return order[i];
    return '';
  }

  function homeUrl() { return role === 'student' ? '/student.html' : '/teacher.html'; }

  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full */ } }

  // -------------------------------------------------------------- state

  function questions() { return S.data && S.data.module ? S.data.module.questions : []; }
  function cur() { return questions()[S.qi]; }
  function ans(qid) {
    var a = S.data.answers[qid];
    if (!a) { a = S.data.answers[qid] = { answer: '', marked: false, eliminated: [] }; }
    return a;
  }

  function applyState(d, sentAt) {
    var prevStep = S.data && S.data.session.step;
    S.data = d;
    S.offset = d.session.serverNow - (sentAt + Date.now()) / 2;
    var step = d.session.step;
    if (step === 'done') S.view = 'done';
    else if (step === 'break') S.view = 'break';
    else if (d.module && d.session.started) S.view = 'module';
    else S.view = 'intro';
    if (step !== prevStep || S.view !== 'module') {
      S.qi = 0;
      S.review = false;
      S.navOpen = S.dirOpen = S.moreOpen = false;
      S.timeUpShown = false;
      if (S.view === 'module') {
        var saved = parseInt(sessionStorage.getItem('satq:' + sid + ':' + step) || '0', 10);
        if (saved >= 0 && saved < d.module.questions.length) S.qi = saved;
      }
    }
    S.ann = lsGet('satann:' + sid) || {};
    S.notes = lsGet('satnotes:' + sid) || {};
    render();
  }

  async function refresh() {
    var t0 = Date.now();
    var d = await api('/sessions/' + encodeURIComponent(sid));
    applyState(d, t0);
  }

  // ------------------------------------------------------ saving answers

  function queue(qid, patch) {
    var p = S.pending[qid] || (S.pending[qid] = {});
    Object.keys(patch).forEach(function (k) {
      if (k === 'spentMs') p.spentMs = (p.spentMs || 0) + patch[k];
      else p[k] = patch[k];
    });
    setSaveState('Saving…');
  }

  function setSaveState(text, bad) {
    var el = document.getElementById('saveState');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('bad', !!bad);
  }

  function commitSpent() {
    var q = cur();
    if (!q || S.enteredAt == null || S.view !== 'module' || S.review) { S.enteredAt = null; return; }
    var spent = Math.min(Date.now() - S.enteredAt, 10 * 60 * 1000);
    S.enteredAt = Date.now();
    if (spent > 0) queue(q.id, { spentMs: spent });
  }

  function takePending() {
    var items = Object.keys(S.pending).map(function (qid) { return Object.assign({ questionId: qid }, S.pending[qid]); });
    S.pending = {};
    return items;
  }

  function putBack(items) {
    items.forEach(function (it) {
      var qid = it.questionId;
      var rest = Object.assign({}, it);
      delete rest.questionId;
      var p = S.pending[qid] || (S.pending[qid] = {});
      Object.keys(rest).forEach(function (k) {
        if (k === 'spentMs') p.spentMs = (p.spentMs || 0) + rest[k];
        else if (p[k] === undefined) p[k] = rest[k];
      });
    });
  }

  async function flush() {
    if (S.view !== 'module' || S.submitting) return;
    commitSpent();
    var items = takePending();
    if (!items.length) { if (!S.saveBad) setSaveState('Saved'); return; }
    try {
      await api('/sessions/' + encodeURIComponent(sid) + '/save', { method: 'POST', body: { items: items } });
      S.saveBad = false;
      setSaveState('Saved');
    } catch (e) {
      putBack(items);
      S.saveBad = true;
      setSaveState('Not saved — check your connection', true);
    }
  }

  function snapshotItems() {
    commitSpent();
    var spent = S.pending;
    S.pending = {};
    return questions().map(function (q) {
      var a = ans(q.id);
      return { questionId: q.id, answer: a.answer, marked: !!a.marked, eliminated: a.eliminated || [], spentMs: (spent[q.id] && spent[q.id].spentMs) || 0 };
    });
  }

  // ---------------------------------------------------------- rendering

  function render() {
    clearInterval(S.timerId);
    clearInterval(S.flushId);
    S.timerId = S.flushId = null;
    if (S.view === 'module' && S.gate) return renderGate();
    if (S.view === 'module') return renderModule();
    closeWindows();
    if (S.view === 'intro') return renderIntro();
    if (S.view === 'break') return renderBreak();
    if (S.view === 'done') return renderDone();
    app.innerHTML = '<div class="screen"><div class="sheet center"><p>Loading…</p></div></div>';
  }

  function previewBar() {
    return S.data && S.data.session.isPreview
      ? '<div class="preview-bar">Teacher preview — this run is not counted in any student’s record.</div>'
      : '';
  }

  function errorScreen(msg) {
    closeWindows();
    app.innerHTML = '<div class="screen"><div class="sheet center"><div class="brand" style="justify-content:center"><span class="logo">S</span>Salt Academy</div>' +
      '<h1>We couldn’t open this test</h1><p class="sub">' + esc(msg) + '</p>' +
      '<a class="btn" style="display:inline-block;text-decoration:none" href="' + homeUrl() + '">Back to home</a></div></div>';
  }

  function modsTable(curStep) {
    var rows = (S.data.overview || []).map(function (m) {
      var name = m.kind === 'break' ? 'Break' : m.title;
      var detail = m.kind === 'break' ? '' : m.count;
      var time = m.kind === 'break' ? m.minutes + ' min' : (m.minutes ? m.minutes + ' min' : 'Untimed');
      return '<tr class="' + (m.step === curStep ? 'cur' : '') + '"><td>' + esc(name) + '</td><td class="num">' + detail + '</td><td class="num">' + time + '</td></tr>';
    }).join('');
    return '<table class="mods"><thead><tr><th>Part</th><th style="text-align:right">Questions</th><th style="text-align:right">Time</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function renderGate() {
    var d = S.data;
    var qs = questions();
    var done = qs.filter(function (q) { var a = d.answers[q.id]; return a && a.answer; }).length;
    closeWindows();
    app.innerHTML = previewBar() +
      '<div class="screen"><div class="sheet center">' +
      '<div class="brand" style="justify-content:center"><span class="logo">S</span>' + brandLine() + '</div>' +
      '<h1>' + (isExamKind() ? 'Resume Test' : (kindOf() === 'drill' ? 'Resume drill' : 'Resume practice')) + '</h1>' +
      '<div class="sub">' + esc(d.session.setName) + ' · ' + esc(d.module.title) + '</div>' +
      '<div class="break-clock" id="gateClock">--:--</div>' +
      '<p class="fine" style="margin-top:0">' + (isUntimed() ? 'Untimed practice' : 'Time left in this module') + '</p>' +
      '<div class="note" style="text-align:left;max-width:560px;margin:22px auto">' + (isUntimed() ? 'You can take your time. ' : 'The module timer kept running while you were away. ') +
      'You have answered <b>' + done + ' of ' + qs.length + '</b> questions. Press the button when you are ready to continue.</div>' +
      '<button class="btn big" id="resumeTestBtn">' + (isExamKind() ? 'Resume Test' : (kindOf() === 'drill' ? 'Resume drill' : 'Resume practice')) + '</button>' +
      '<p class="fine"><a href="' + homeUrl() + '">Leave for now</a></p>' +
      '</div></div>';
    document.getElementById('resumeTestBtn').onclick = function () {
      S.gate = false;
      clearInterval(S.timerId);
      render();
    };
    var tick = function () {
      var el = document.getElementById('gateClock');
      if (!el) return;
      var left = remaining();
      el.textContent = isUntimed() ? 'Untimed' : fmtClock(left);
      if (!isUntimed() && left <= 0) {
        clearInterval(S.timerId);
        S.gate = false;
        refresh().catch(function () {});
      }
    };
    tick();
    S.timerId = setInterval(tick, 500);
  }

  function renderIntro() {
    var d = S.data;
    var info = d.info;
    var first = d.overview && d.overview[0] ? d.overview[0].step === info.step : info.step === 'rw1';
    var lateNote = d.session.dueAt && !d.session.isPreview
      ? '<div class="note">Due ' + esc(fmtDate(d.session.dueAt)) + ' (KST). Once you start, the timer keeps running even if you close this page.</div>' : '';
    var exam = isExamKind();
    var untimed = isUntimed();
    var rules = first
      ? '<ul class="rules">' +
        (untimed
          ? '<li>' + icon('clock') + '<span>This set is <b>untimed</b>. Take the time you need; your answers still save as you go.</span></li>'
          : '<li>' + icon('clock') + '<span>Each module has its own timer. The clock runs on our server, so closing the page or losing your connection does <b>not</b> pause it.</span></li>') +
        '<li>' + icon('save') + '<span>Your answers are saved as you go. When you submit a module' + (untimed ? '' : ' — or when time runs out') + ' — you can’t go back to it.</span></li>' +
        (exam ? '<li>' + icon('calc') + '<span>In the Math sections you can use the built-in Desmos graphing calculator and the reference sheet.</span></li>' : '<li>' + icon('calc') + '<span>Math questions include the graphing calculator and reference sheet.</span></li>') +
        '<li>' + icon('flag') + '<span>Use <b>Mark for Review</b> to flag a question and the question number button at the bottom to move around the module.</span></li>' +
        '<li>' + icon('pen') + '<span>Use <b>Highlight</b> to mark text (or select text and pick a color, underline, or <b>Add note</b>); <b>Annotate</b> shows them all. Use <b>ABC</b> to cross out answer choices you have ruled out.</span></li>' +
        (exam ? '<li>' + icon('list') + '<span>Take it on a laptop or tablet in a quiet place. 시험 중에는 다른 창이나 자료를 보지 마세요.</span></li>' : '<li>' + icon('list') + '<span>This is daily practice, not a scored mock. You will see a percent correct, not a 400–1600 estimate.</span></li>') +
        '</ul>'
      : '<ul class="rules">' +
        '<li>' + icon('clock') + '<span>' + (untimed ? 'There is no timer on this module.' : 'The timer for this module starts when you press the button below.') + '</span></li>' +
        '<li>' + icon('save') + '<span>You can’t return to earlier modules.</span></li>' +
        '</ul>';
    var btn = first ? (exam ? 'Start Test' : (kindOf() === 'drill' ? 'Start drill' : 'Start practice')) : 'Start ' + (info.title.split(': ')[0] || info.title);
    app.innerHTML = previewBar() +
      '<div class="screen"><div class="sheet">' +
      '<div class="brand"><span class="logo">S</span>' + brandLine() + '</div>' +
      '<h1>' + (first ? esc(d.session.setName) : esc(info.title)) + '</h1>' +
      '<div class="sub">' + (first ? 'Hello, ' + esc(d.session.studentName) + '. Here is how this set works.' :
        info.count + ' questions · ' + (info.minutes ? info.minutes + ' minutes' : 'untimed')) + '</div>' +
      (first ? modsTable(info.step) : '') + lateNote + rules +
      '<div class="center"><button class="btn big" id="startBtn">' + esc(btn) + '</button></div>' +
      '<p class="fine center"><a href="' + homeUrl() + '">Leave for now</a></p>' +
      '</div></div>';
    document.getElementById('startBtn').onclick = function () { startStep(this, info.step); };
  }

  async function startStep(btn, step) {
    if (btn) { btn.disabled = true; btn.textContent = 'Starting…'; }
    try {
      var t0 = Date.now();
      var d = await api('/sessions/' + encodeURIComponent(sid) + '/start-step', { method: 'POST', body: { step: step } });
      applyState(d, t0);
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = 'Try again'; }
      toast(e.message || 'Could not start. Please try again.');
    }
  }

  function renderBreak() {
    var d = S.data;
    if (!d.session.started) {
      app.innerHTML = '<div class="screen"><div class="sheet center"><p>Starting your break…</p></div></div>';
      startStep(null, 'break');
      return;
    }
    var next = d.next;
    app.innerHTML = previewBar() +
      '<div class="screen"><div class="sheet center">' +
      '<div class="brand" style="justify-content:center"><span class="logo">S</span>' + brandLine() + '</div>' +
      '<h1>Practice Test Break</h1>' +
      '<div class="sub">Section 1 is complete. Take a short rest.</div>' +
      '<div class="break-clock" id="breakClock">--:--</div>' +
      '<p class="fine" style="margin-top:0">Remaining break time</p>' +
      '<div class="note" style="text-align:left;max-width:560px;margin:22px auto">Next: <b>' + esc(next ? next.title : 'Section 2') + '</b> — ' +
      (next ? next.count + ' questions, ' + next.minutes + ' minutes' : '') + '. When the break ends, you can start the module whenever you are ready; its own timer begins only when you press Start.</div>' +
      '<button class="btn big" id="resumeBtn">Resume Testing</button>' +
      '</div></div>';
    document.getElementById('resumeBtn').onclick = function () {
      this.disabled = true;
      startStep(this, 'break');
    };
    var tick = function () {
      var el = document.getElementById('breakClock');
      if (!el) return;
      var left = remaining();
      el.textContent = fmtClock(left);
      if (left <= 0) { clearInterval(S.timerId); refresh().catch(function () {}); }
    };
    tick();
    S.timerId = setInterval(tick, 500);
  }

  // ---------------------------------------------------------- module UI

  function sectionKind() { return S.data.module.section; }

  function renderModule() {
    var d = S.data;
    var isMath = sectionKind() === 'math';
    var tools = '<button class="tool" id="hlBtn" aria-pressed="' + !!S.hlMode + '" title="Turn on, then drag over text to highlight it">' + icon('marker') + 'Highlight</button>' +
      '<button class="tool" id="notesBtn" aria-pressed="false" title="Notes and a list of your highlights">' + icon('pen') + 'Annotate</button>' +
      (isMath
        ? '<button class="tool" id="calcBtn" aria-pressed="false">' + icon('calc') + 'Calculator</button>' +
          '<button class="tool" id="refBtn" aria-pressed="false">' + icon('book') + 'Reference</button>'
        : '');
    app.innerHTML =
      '<div class="exam">' + previewBar() +
      '<header class="hdr">' +
      '<div class="left"><div class="title">' + esc(d.module.title) + '</div>' +
      '<button class="dir-btn" id="dirBtn" aria-expanded="false">Directions ' + icon('down', 'sm') + '</button></div>' +
      '<div class="timer"><div class="t" id="timeText">--:--</div><button class="hide-btn" id="hideBtn">Hide</button></div>' +
      '<div class="tools">' + tools +
      '<button class="tool" id="moreBtn" aria-expanded="false">' + icon('more') + 'More</button></div>' +
      '</header><div class="stripe"></div>' +
      '<main class="work" id="work"></main>' +
      '<div class="stripe thin"></div>' +
      '<footer class="ftr"><div class="who">' + icon('user') + '<span>' + esc(d.session.studentName) + '</span><span class="save-state" id="saveState">Saved</span></div>' +
      '<div id="centerBtn"></div><div class="btns" id="navBtns"></div></footer>' +
      '</div>';
    document.getElementById('dirBtn').onclick = toggleDirections;
    document.getElementById('hideBtn').onclick = toggleTimer;
    document.getElementById('moreBtn').onclick = toggleMore;
    document.getElementById('hlBtn').onclick = toggleHlMode;
    var nb = document.getElementById('notesBtn');
    if (nb) nb.onclick = toggleAnnotWin;
    var cb = document.getElementById('calcBtn');
    if (cb) cb.onclick = toggleCalc;
    var rb = document.getElementById('refBtn');
    if (rb) rb.onclick = toggleRef;
    renderWork();
    if (window.innerWidth < 560 && !sessionStorage.getItem('satsmall')) {
      sessionStorage.setItem('satsmall', '1');
      toast('The test works best on a laptop or tablet. Try turning your phone sideways.');
    }
    updateTimer(true);
    syncHlPal();
    S.timerId = setInterval(updateTimer, 250);
    S.flushId = setInterval(flush, 4000);
  }

  function updateTimer(first) {
    if (S.view !== 'module') return;
    var left = remaining();
    var el = document.getElementById('timeText');
    if (!el) return;
    if (isUntimed()) {
      el.textContent = 'Untimed';
      el.className = 't';
      return;
    }
    if (S.timerHidden) {
      el.textContent = 'Timer hidden';
      el.className = 't off';
    } else {
      el.textContent = fmtClock(left);
      el.className = 't' + (left <= 60000 ? ' warn' : '');
    }
    if (!first && left <= 300000 && left > 295000 && !S.fiveShown) {
      S.fiveShown = true;
      toast('5 minutes remaining in this module');
    }
    if (left <= 0 && !S.timeUpShown) timeUp();
  }

  function toggleTimer() {
    S.timerHidden = !S.timerHidden;
    document.getElementById('hideBtn').textContent = S.timerHidden ? 'Show' : 'Hide';
    updateTimer(true);
  }

  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3800);
  }

  function rich(text) {
    var assets = (cur() && cur().assets) || {};
    return window.SatRender.html(text, {
      figureUrl: function (r) {
        var id = assets[r];
        return id ? '/api/sat-exam/sessions/' + encodeURIComponent(sid) + '/assets/' + encodeURIComponent(id) + '?access_token=' + encodeURIComponent(token()) : '';
      }
    });
  }

  function renderWork() {
    var work = document.getElementById('work');
    if (!work) return;
    closePops(true);
    if (S.review) renderReview(work); else renderQuestion(work);
    renderFooter();
    refreshAnnotWin();
  }

  function renderQuestion(work) {
    var q = cur();
    var a = ans(q.id);
    var isRW = sectionKind() === 'rw';
    var head =
      '<div class="q-head"><div class="q-num">' + (S.qi + 1) + '</div>' +
      '<button class="mark-btn' + (a.marked ? ' on' : '') + '" id="markBtn" aria-pressed="' + !!a.marked + '">' + icon('flag', 'sm') + 'Mark for Review</button>' +
      (q.qtype === 'mcq' ? '<span class="elim-hint' + (S.elim ? ' on' : '') + '">' + (S.elim ? 'Click ✕ to cross out a choice' : 'Rule out choices') + '</span>' +
        '<button class="elim-toggle" id="elimBtn" aria-pressed="' + S.elim + '" aria-label="Option eliminator" title="Option eliminator — cross out answer choices">ABC</button>' : '') +
      '</div>';
    var leftHtml = '';
    var rightTop = '';
    if (isRW) {
      leftHtml = q.passage ? '<div class="passage sat-rich" data-annot="p">' + rich(q.passage) + '</div>' : '';
      rightTop = '<div class="stem sat-rich" data-annot="s">' + rich(q.stem) + '</div>';
    } else {
      leftHtml = '<div class="stem sat-rich" data-annot="s" style="margin-top:0">' + (q.passage ? rich(q.passage) + '<br>' : '') + rich(q.stem) + '</div>';
    }
    var body = q.qtype === 'spr' ? sprHtml(q, a) : choicesHtml(q, a);
    var right = '<section class="pane right" id="rightPane">' + head + rightTop + body + '</section>';
    if (leftHtml) {
      var split = parseFloat(localStorage.getItem('satsplit') || '50');
      work.innerHTML = '<section class="pane left" id="leftPane" style="--split:' + split + '%">' + leftHtml + '</section>' +
        '<div class="divider" id="divider" role="separator" aria-orientation="vertical" tabindex="0"></div>' + right;
      initDivider();
    } else {
      work.innerHTML = '<section class="pane right solo" id="rightPane" style="margin:0 auto">' + head.replace('class="q-head"', 'class="q-head" style="margin-left:-40px;margin-right:-40px"') + rightTop + body + '</section>';
    }
    bindQuestion(q);
    paintAnnotations();
  }

  function choicesHtml(q, a) {
    var elim = a.eliminated || [];
    return '<ul class="choices" role="radiogroup" aria-label="Answer choices">' + q.choices.map(function (c) {
      var gone = elim.indexOf(c.label) >= 0;
      var sel = a.answer === c.label;
      return '<li class="choice-row">' +
        '<button class="choice' + (sel ? ' sel' : '') + (gone ? ' gone' : '') + '" role="radio" aria-checked="' + sel + '" data-pick="' + c.label + '">' +
        '<span class="letter">' + c.label + '</span><span class="ctext sat-rich">' + rich(c.text) + '</span></button>' +
        (S.elim ? '<button class="elim-x" data-elim="' + c.label + '" aria-label="' + (gone ? 'Undo cross-out of ' : 'Cross out ') + c.label + '">' + (gone ? 'Undo' : '✕') + '</button>' : '') +
        '</li>';
    }).join('') + '</ul>';
  }

  function sprPreview(v) {
    if (!v) return '';
    var m = v.match(/^(-?)(\d+)\/(\d+)$/);
    if (m) return tex((m[1] ? '-' : '') + '\\frac{' + m[2] + '}{' + m[3] + '}');
    return esc(v);
  }

  function sprHtml(q, a) {
    return '<div class="spr-box"><label for="sprInput">Enter your answer</label>' +
      '<input id="sprInput" type="text" inputmode="decimal" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(a.answer) + '" aria-describedby="sprNote">' +
      '<div class="spr-preview"><div class="cap">Answer Preview:</div><div class="val" id="sprVal">' + sprPreview(a.answer) + '</div></div>' +
      '<p class="spr-note" id="sprNote">Up to 5 characters (6 if negative). Use <b>/</b> for fractions. Don’t enter symbols such as %, commas, or $.</p></div>';
  }

  function cleanSpr(v) {
    var t = String(v || '').replace(/[\u2212\u2013\u2014]/g, '-').replace(/[^0-9./-]/g, '');
    var neg = t.charAt(0) === '-';
    return (neg ? '-' : '') + t.replace(/-/g, '').slice(0, 5);
  }

  function bindQuestion(q) {
    var a = ans(q.id);
    var mark = document.getElementById('markBtn');
    mark.onclick = function () {
      a.marked = !a.marked;
      mark.classList.toggle('on', a.marked);
      mark.setAttribute('aria-pressed', a.marked);
      queue(q.id, { marked: a.marked });
      renderFooter();
    };
    var eb = document.getElementById('elimBtn');
    if (eb) eb.onclick = function () { S.elim = !S.elim; renderQuestion(document.getElementById('work')); };
    var work = document.getElementById('work');
    work.querySelectorAll('[data-pick]').forEach(function (b) {
      b.onclick = function () {
        var letter = b.getAttribute('data-pick');
        if ((a.eliminated || []).indexOf(letter) >= 0) return;
        a.answer = letter;
        queue(q.id, { answer: letter });
        work.querySelectorAll('[data-pick]').forEach(function (x) {
          var on = x.getAttribute('data-pick') === letter;
          x.classList.toggle('sel', on);
          x.setAttribute('aria-checked', on);
        });
        renderFooter();
      };
    });
    work.querySelectorAll('[data-elim]').forEach(function (b) {
      b.onclick = function () {
        var letter = b.getAttribute('data-elim');
        var list = (a.eliminated || []).slice();
        var i = list.indexOf(letter);
        if (i >= 0) list.splice(i, 1); else list.push(letter);
        a.eliminated = list;
        if (a.answer === letter && i < 0) { a.answer = ''; queue(q.id, { answer: '' }); }
        queue(q.id, { eliminated: list });
        renderQuestion(work);
      };
    });
    var inp = document.getElementById('sprInput');
    if (inp) {
      inp.oninput = function () {
        var v = cleanSpr(inp.value);
        if (v !== inp.value) inp.value = v;
        a.answer = v;
        document.getElementById('sprVal').innerHTML = sprPreview(v);
        queue(q.id, { answer: v });
      };
    }
    S.enteredAt = document.hidden ? null : Date.now();
  }

  function initDivider() {
    var dv = document.getElementById('divider');
    var left = document.getElementById('leftPane');
    if (!dv || !left) return;
    var drag = function (clientX) {
      var box = document.getElementById('work').getBoundingClientRect();
      var pct = Math.max(25, Math.min(75, ((clientX - box.left) / box.width) * 100));
      left.style.setProperty('--split', pct + '%');
      localStorage.setItem('satsplit', String(pct.toFixed(1)));
    };
    dv.addEventListener('pointerdown', function (e) {
      dv.setPointerCapture(e.pointerId);
      dv.classList.add('drag');
      document.body.style.userSelect = 'none';
    });
    dv.addEventListener('pointermove', function (e) { if (dv.classList.contains('drag')) drag(e.clientX); });
    var stop = function () { dv.classList.remove('drag'); document.body.style.userSelect = ''; };
    dv.addEventListener('pointerup', stop);
    dv.addEventListener('pointercancel', stop);
  }

  function qStatus(q) {
    var a = ans(q.id);
    return { done: !!a.answer, marked: !!a.marked };
  }

  function renderFooter() {
    var qs = questions();
    var last = S.qi === qs.length - 1;
    var center = document.getElementById('centerBtn');
    var btns = document.getElementById('navBtns');
    if (!center || !btns) return;
    if (S.review) {
      center.innerHTML = '';
      btns.innerHTML = '<button class="btn ghost" id="backBtn">Back</button><button class="btn" id="nextBtn">Next</button>';
      document.getElementById('backBtn').onclick = function () { goto(qs.length - 1); };
      document.getElementById('nextBtn').onclick = confirmSubmit;
      return;
    }
    center.innerHTML = '<button class="nav-pill" id="navPill" aria-expanded="' + S.navOpen + '" aria-haspopup="dialog">Question ' + (S.qi + 1) + ' of ' + qs.length + ' ' + icon('up', 'sm') + '</button>';
    document.getElementById('navPill').onclick = toggleNav;
    btns.innerHTML = (S.qi > 0 ? '<button class="btn" id="backBtn">Back</button>' : '') + '<button class="btn" id="nextBtn">Next</button>';
    var back = document.getElementById('backBtn');
    if (back) back.onclick = function () { goto(S.qi - 1); };
    document.getElementById('nextBtn').onclick = function () { if (last) showReview(); else goto(S.qi + 1); };
    if (S.navOpen) renderNavPop();
  }

  function goto(i) {
    commitSpent();
    S.review = false;
    S.qi = Math.max(0, Math.min(questions().length - 1, i));
    sessionStorage.setItem('satq:' + sid + ':' + S.data.session.step, String(S.qi));
    S.navOpen = false;
    renderWork();
    flush();
    var pane = document.getElementById('rightPane');
    if (pane) pane.scrollTop = 0;
  }

  function showReview() {
    commitSpent();
    S.enteredAt = null;
    S.review = true;
    S.navOpen = false;
    renderWork();
    flush();
  }

  function gridHtml(withCurrent) {
    return '<div class="grid">' + questions().map(function (q, i) {
      var st = qStatus(q);
      return '<button class="cell' + (st.done ? ' done' : '') + (withCurrent && i === S.qi && !S.review ? ' cur' : '') + '" data-go="' + i + '" aria-label="Question ' + (i + 1) +
        (st.done ? ', answered' : ', unanswered') + (st.marked ? ', marked for review' : '') + '">' + (i + 1) +
        (st.marked ? icon('flag', 'flag') : '') + '</button>';
    }).join('') + '</div>';
  }

  function legendHtml() {
    return '<div class="legend"><span><span class="cell done"></span>Answered</span><span><span class="cell"></span>Unanswered</span>' +
      '<span>' + icon('flag', 'sm').replace('class="i sm"', 'class="i sm" style="color:#c62828;fill:#c62828"') + 'For Review</span></div>';
  }

  function toggleNav() { S.navOpen = !S.navOpen; closePops(false, 'nav'); renderFooter(); }

  function renderNavPop() {
    var old = document.getElementById('navPop');
    if (old) old.remove();
    var el = document.createElement('div');
    el.className = 'pop nav-pop';
    el.id = 'navPop';
    el.setAttribute('role', 'dialog');
    el.innerHTML = '<h3>' + esc(S.data.module.title) + ' Questions</h3>' + legendHtml() + gridHtml(true) +
      '<button class="btn ghost go" id="goReview">Go to Review Page</button>';
    document.body.appendChild(el);
    el.querySelectorAll('[data-go]').forEach(function (b) { b.onclick = function () { goto(parseInt(b.getAttribute('data-go'), 10)); }; });
    document.getElementById('goReview').onclick = showReview;
  }

  function renderReview(work) {
    var qs = questions();
    var un = qs.filter(function (q) { return !qStatus(q).done; }).length;
    var mk = qs.filter(function (q) { return qStatus(q).marked; }).length;
    work.innerHTML = '<div class="review" style="flex:1;overflow:auto"><h2>Check Your Work</h2>' +
      '<p>On test day, you won’t be able to move on to the next module until time expires.<br>For these practice questions, you can submit the module whenever you’re ready.</p>' +
      '<div class="panel"><h3>' + esc(S.data.module.title) + ' Questions</h3>' + legendHtml() + gridHtml(false) + '</div>' +
      '<p style="margin-top:18px">' + (un ? '<b style="color:#c62828">' + un + ' unanswered</b>' : 'All questions answered') + (mk ? ' · ' + mk + ' marked for review' : '') + '</p></div>';
    work.querySelectorAll('[data-go]').forEach(function (b) { b.onclick = function () { goto(parseInt(b.getAttribute('data-go'), 10)); }; });
  }

  // ------------------------------------------------------- submit / time

  function confirmSubmit() {
    var qs = questions();
    var un = qs.filter(function (q) { return !qStatus(q).done; }).length;
    dialog('Submit this module?',
      (un ? '<b>' + un + ' question' + (un > 1 ? 's are' : ' is') + ' unanswered.</b> ' : '') +
      'After you submit, you can’t return to this module.',
      [{ text: 'Keep working', ghost: true }, { text: 'Submit', danger: !!un, run: submit }]);
  }

  async function submit() {
    if (S.submitting) return;
    S.submitting = true;
    var step = S.data.session.step;
    var items = snapshotItems();
    showBusy('Submitting your answers…');
    for (var attempt = 0; attempt < 4; attempt++) {
      try {
        var t0 = Date.now();
        var d = await api('/sessions/' + encodeURIComponent(sid) + '/submit', { method: 'POST', body: { items: items, step: step } });
        S.submitting = false;
        S.pending = {};
        hideBusy();
        applyState(d, t0);
        return;
      } catch (e) {
        await new Promise(function (r) { setTimeout(r, 1500 * (attempt + 1)); });
      }
    }
    S.submitting = false;
    hideBusy();
    dialog('Connection problem', 'We couldn’t reach the server. Your answers are still on this screen. Check your connection and try again.',
      [{ text: 'Try again', run: function () { S.pending = {}; submit(); } }]);
  }

  function timeUp() {
    S.timeUpShown = true;
    closePops(true);
    dialog('Time’s up', 'Time for this module has ended. Your answers are being submitted.', [], true);
    submit();
  }

  function dialog(title, html, buttons, locked) {
    hideBusy();
    var wrap = document.createElement('div');
    wrap.className = 'scrim';
    wrap.id = 'dlg';
    wrap.innerHTML = '<div class="dialog" role="alertdialog" aria-modal="true"><h2>' + esc(title) + '</h2><p>' + html + '</p><div class="row">' +
      buttons.map(function (b, i) { return '<button class="btn' + (b.ghost ? ' ghost' : '') + (b.danger ? ' danger' : '') + '" data-i="' + i + '">' + esc(b.text) + '</button>'; }).join('') +
      '</div></div>';
    document.body.appendChild(wrap);
    wrap.querySelectorAll('button').forEach(function (btn) {
      btn.onclick = function () {
        var b = buttons[parseInt(btn.getAttribute('data-i'), 10)];
        wrap.remove();
        if (b.run) b.run();
      };
    });
    if (!locked) wrap.addEventListener('click', function (e) { if (e.target === wrap) wrap.remove(); });
    var first = wrap.querySelector('button');
    if (first) first.focus();
  }

  function showBusy(text) {
    var old = document.getElementById('dlg');
    if (old) old.remove();
    var el = document.createElement('div');
    el.className = 'scrim';
    el.id = 'busy';
    el.innerHTML = '<div class="dialog" style="text-align:center"><h2>' + esc(text) + '</h2><p>Please wait.</p></div>';
    document.body.appendChild(el);
  }
  function hideBusy() { var b = document.getElementById('busy'); if (b) b.remove(); }

  // --------------------------------------------------- popovers & tools

  function closePops(all, except) {
    if (except !== 'nav') { var n = document.getElementById('navPop'); if (n) n.remove(); if (all) S.navOpen = false; }
    if (all || except === 'nav') {
      var d = document.getElementById('dirPop'); if (d) d.remove();
      var m = document.getElementById('morePop'); if (m) m.remove();
      S.dirOpen = S.moreOpen = false;
      var db = document.getElementById('dirBtn'); if (db) db.setAttribute('aria-expanded', 'false');
    }
    removeTip();
    closeNoteCard();
  }

  function closeWindows() {
    removeHlPal();
    closePops(true);
    [calc.win, ref.win, notesWin].forEach(function (w) { if (w) w.remove(); });
    calc.win = ref.win = notesWin = null;
    calc.obj = null;
  }

  var DIRECTIONS = {
    rw: '<h3>Reading and Writing — Directions</h3>' +
      '<p>The questions in this section address a number of important reading and writing skills. Each question includes one or more passages, which may include a table or graph. Read each passage and question carefully, and then choose the best answer to the question based on the passage(s).</p>' +
      '<p>All questions in this section are multiple-choice with four answer choices. Each question has a single best answer.</p>',
    math: '<h3>Math — Directions</h3>' +
      '<p>The questions in this section address a number of important math skills. Use of a calculator is permitted for all questions. A reference sheet, calculator, and these directions can be accessed throughout the test.</p>' +
      '<p>Unless otherwise indicated:</p><ul><li>All variables and expressions represent real numbers.</li><li>Figures provided are drawn to scale.</li><li>All figures lie in a plane.</li>' +
      '<li>The domain of a given function <i>f</i> is the set of all real numbers <i>x</i> for which <i>f</i>(<i>x</i>) is a real number.</li></ul>' +
      '<p>For multiple-choice questions, solve each problem, choose the best answer from the choices provided, and then mark your answer.</p>' +
      '<p>For student-produced response questions, solve each problem and enter your answer as described below.</p>' +
      '<ul><li>If you find <b>more than one correct answer</b>, enter only one answer.</li>' +
      '<li>You can enter up to 5 characters for a <b>positive</b> answer and up to 6 characters (including the negative sign) for a <b>negative</b> answer.</li>' +
      '<li>If your answer is a <b>fraction</b> that doesn’t fit in the provided space, enter the decimal equivalent.</li>' +
      '<li>If your answer is a <b>decimal</b> that doesn’t fit in the provided space, enter it by truncating or rounding at the fourth digit.</li>' +
      '<li>If your answer is a <b>mixed number</b> (such as 3 1/2), enter it as an improper fraction (7/2) or its decimal equivalent (3.5).</li>' +
      '<li>Don’t enter <b>symbols</b> such as a percent sign, comma, or dollar sign.</li></ul>'
  };

  function toggleDirections() {
    var open = !!document.getElementById('dirPop');
    closePops(false, 'nav');
    var btn = document.getElementById('dirBtn');
    if (open) { btn.setAttribute('aria-expanded', 'false'); return; }
    var el = document.createElement('div');
    el.className = 'pop dir-pop';
    el.id = 'dirPop';
    el.innerHTML = DIRECTIONS[sectionKind()] + '<div style="text-align:right"><button class="btn ghost" id="dirClose">Close</button></div>';
    document.body.appendChild(el);
    btn.setAttribute('aria-expanded', 'true');
    document.getElementById('dirClose').onclick = toggleDirections;
  }

  function toggleMore() {
    var old = document.getElementById('morePop');
    closePops(false, 'nav');
    if (old) return;
    var el = document.createElement('div');
    el.className = 'pop more-menu';
    el.id = 'morePop';
    el.innerHTML = '<button id="mHelp">' + icon('help', 'sm') + 'Help</button><button id="mExit">' + icon('save', 'sm') + 'Save &amp; exit</button>';
    document.body.appendChild(el);
    document.getElementById('mHelp').onclick = function () { el.remove(); showHelp(); };
    document.getElementById('mExit').onclick = function () {
      el.remove();
      dialog('Leave the test?', 'Your answers are saved, but <b>the timer keeps running</b>. You can come back from your home page until time runs out.',
        [{ text: 'Keep testing', ghost: true }, { text: 'Save & exit', run: function () { flush().then(function () { location.href = homeUrl(); }); } }]);
    };
  }

  function showHelp() {
    var wrap = document.createElement('div');
    wrap.className = 'scrim';
    wrap.innerHTML = '<div class="dialog help-card"><h2>Test tools</h2>' +
      '<ul style="line-height:1.8;color:#334155;padding-left:20px;margin:0 0 6px">' +
      '<li><b>Mark for Review</b> flags a question so you can find it on the Check Your Work page.</li>' +
      '<li><b>ABC</b> (option eliminator) turns on a <b>✕</b> beside each answer choice so you can cross out the ones you have ruled out. Click <b>Undo</b> to bring one back. Your cross-outs are saved.</li>' +
      '<li>The <b>question number</b> button at the bottom opens a map of the module.</li>' +
      '<li><b>Highlight</b>: press the button, pick a color (or underline), then drag over text in the passage or question — it is highlighted as soon as you let go. Press <b>Done</b> to turn it off. You can also just select text without the button and choose a color, underline, or <b>Add note</b> from the pop-up. Click any highlight to change it, edit its note, or remove it.</li>' +
      '<li><b>Annotate</b> lists every highlight and note on the current question and has a scratch-notes box.</li>' +
      '<li><b>Calculator</b> and <b>Reference</b> (Math): drag the title bar to move them; drag the bottom-right corner to resize.</li>' +
      '<li>Drag the vertical bar between the two panels to change how much room each gets.</li></ul>' +
      '<div class="row"><button class="btn" id="helpClose">Close</button></div></div>';
    document.body.appendChild(wrap);
    wrap.querySelector('#helpClose').onclick = function () { wrap.remove(); };
    wrap.addEventListener('click', function (e) { if (e.target === wrap) wrap.remove(); });
  }

  // ---- floating windows

  function makeWindow(id, title, body, opts) {
    var el = document.createElement('div');
    el.className = 'float' + (opts.resizable ? ' resizable' : '');
    el.id = id;
    el.style.width = opts.w + 'px';
    el.style.height = opts.h + 'px';
    el.style.left = (opts.left != null ? opts.left : Math.max(8, window.innerWidth - opts.w - 28)) + 'px';
    el.style.top = (opts.top != null ? opts.top : 86) + 'px';
    el.innerHTML = '<div class="fh"><span>' + esc(title) + '</span><span class="sp"></span><button aria-label="Close">×</button></div><div class="fb">' + body + '</div>';
    document.body.appendChild(el);
    var fh = el.querySelector('.fh');
    fh.addEventListener('pointerdown', function (e) {
      if (e.target.tagName === 'BUTTON') return;
      var sx = e.clientX - el.offsetLeft;
      var sy = e.clientY - el.offsetTop;
      fh.setPointerCapture(e.pointerId);
      var move = function (ev) {
        el.style.left = Math.max(0, Math.min(window.innerWidth - 80, ev.clientX - sx)) + 'px';
        el.style.top = Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - sy)) + 'px';
      };
      var up = function () { fh.removeEventListener('pointermove', move); fh.removeEventListener('pointerup', up); };
      fh.addEventListener('pointermove', move);
      fh.addEventListener('pointerup', up);
    });
    el.querySelector('.fh button').onclick = function () { opts.onClose(); };
    return el;
  }

  function setPressed(id, on) {
    var b = document.getElementById(id);
    if (b) { b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
  }

  function toggleCalc() {
    if (calc.win) {
      var hidden = calc.win.classList.toggle('hidden');
      setPressed('calcBtn', !hidden);
      if (!hidden && calc.obj) calc.obj.resize();
      return;
    }
    calc.win = makeWindow('calcWin', 'Calculator', '<div id="calcMount"></div>', {
      w: 440, h: 540, resizable: true,
      onClose: function () { calc.win.classList.add('hidden'); setPressed('calcBtn', false); }
    });
    setPressed('calcBtn', true);
    loadDesmos();
    if (window.ResizeObserver) new ResizeObserver(function () { if (calc.obj) calc.obj.resize(); }).observe(calc.win);
  }

  function loadDesmos() {
    var mount = document.getElementById('calcMount');
    var fallback = function () {
      mount.innerHTML = '<div class="calc-fallback"><b>The built-in calculator couldn’t load.</b><br>You can use the Desmos test-mode calculator in a new window instead — it works the same way and keeps its own state.<br><br>' +
        '<a class="btn" style="display:inline-block;text-decoration:none" target="_blank" rel="noopener" href="https://www.desmos.com/testing/collegeboard/graphing">Open Desmos calculator</a></div>';
    };
    var start = function () {
      try {
        calc.obj = window.Desmos.GraphingCalculator(mount, { keypad: true, expressions: true, settingsMenu: true, zoomButtons: true, border: false, lockViewport: false });
      } catch (e) { fallback(); }
    };
    if (window.Desmos) return start();
    var timer = setTimeout(fallback, 12000);
    var s = document.createElement('script');
    s.src = 'https://www.desmos.com/api/v1.9/calculator.js?apiKey=' + encodeURIComponent(S.data.config.desmosKey || '');
    s.onload = function () { clearTimeout(timer); if (window.Desmos) start(); else fallback(); };
    s.onerror = function () { clearTimeout(timer); fallback(); };
    document.head.appendChild(s);
  }

  var REF_FIGS = [
    ['<svg viewBox="0 0 120 110" width="120"><circle cx="60" cy="55" r="42" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.6"/><line x1="60" y1="55" x2="102" y2="55" stroke="#0f172a" stroke-width="1.6"/><circle cx="60" cy="55" r="2" fill="#0f172a"/><text x="76" y="49" font-size="13" font-style="italic">r</text></svg>', 'A = \\pi r^2 \\qquad C = 2\\pi r'],
    ['<svg viewBox="0 0 130 90" width="130"><rect x="14" y="14" width="102" height="56" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.6"/><text x="60" y="84" font-size="13" font-style="italic">w</text><text x="2" y="46" font-size="13" font-style="italic">ℓ</text></svg>', 'A = \\ell w'],
    ['<svg viewBox="0 0 130 100" width="130"><polygon points="12,82 118,82 76,14" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.6"/><line x1="76" y1="14" x2="76" y2="82" stroke="#0f172a" stroke-dasharray="4 3"/><text x="62" y="97" font-size="13" font-style="italic">b</text><text x="80" y="54" font-size="13" font-style="italic">h</text></svg>', 'A = \\tfrac{1}{2}bh'],
    ['<svg viewBox="0 0 130 100" width="130"><polygon points="14,82 114,82 14,16" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.6"/><path d="M14 70h12v12" fill="none" stroke="#0f172a"/><text x="2" y="52" font-size="13" font-style="italic">a</text><text x="60" y="96" font-size="13" font-style="italic">b</text><text x="70" y="44" font-size="13" font-style="italic">c</text></svg>', 'c^2 = a^2 + b^2'],
    ['<svg viewBox="0 0 140 100" width="140"><polygon points="12,84 124,84 12,19" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.6"/><path d="M12 72h12v12" fill="none" stroke="#0f172a"/><text x="84" y="79" font-size="10">30°</text><text x="18" y="38" font-size="11">60°</text><text x="-1" y="56" font-size="12" font-style="italic">x</text><text x="50" y="98" font-size="11"><tspan font-style="italic">x</tspan>√3</text><text x="64" y="42" font-size="12" font-style="italic">2x</text></svg>', 'x,\\; x\\sqrt{3},\\; 2x'],
    ['<svg viewBox="0 0 130 100" width="130"><polygon points="14,82 100,82 14,18" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.6"/><path d="M14 70h12v12" fill="none" stroke="#0f172a"/><text x="62" y="77" font-size="10">45°</text><text x="20" y="46" font-size="10">45°</text><text x="2" y="54" font-size="12" font-style="italic">s</text><text x="50" y="96" font-size="12" font-style="italic">s</text><text x="58" y="40" font-size="11"><tspan font-style="italic">s</tspan>√2</text></svg>', 's,\\; s,\\; s\\sqrt{2}'],
    ['<svg viewBox="0 0 140 110" width="140"><polygon points="20,40 100,40 100,92 20,92" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.6"/><polygon points="20,40 44,18 124,18 100,40" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.6"/><polygon points="100,40 124,18 124,70 100,92" fill="#e8edf5" stroke="#0f172a" stroke-width="1.6"/><text x="52" y="106" font-size="12" font-style="italic">ℓ</text><text x="126" y="48" font-size="12" font-style="italic">w</text><text x="6" y="70" font-size="12" font-style="italic">h</text></svg>', 'V = \\ell w h'],
    ['<svg viewBox="0 0 120 120" width="110"><ellipse cx="60" cy="24" rx="38" ry="11" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.6"/><path d="M22 24v68a38 11 0 0 0 76 0V24" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.6"/><line x1="60" y1="92" x2="98" y2="92" stroke="#0f172a" stroke-dasharray="4 3"/><text x="74" y="88" font-size="12" font-style="italic">r</text><text x="102" y="62" font-size="12" font-style="italic">h</text></svg>', 'V = \\pi r^2 h'],
    ['<svg viewBox="0 0 120 120" width="110"><circle cx="60" cy="60" r="44" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.6"/><ellipse cx="60" cy="60" rx="44" ry="12" fill="none" stroke="#0f172a" stroke-dasharray="4 3"/><line x1="60" y1="60" x2="104" y2="60" stroke="#0f172a" stroke-width="1.6"/><text x="78" y="55" font-size="12" font-style="italic">r</text></svg>', 'V = \\tfrac{4}{3}\\pi r^3'],
    ['<svg viewBox="0 0 120 120" width="110"><path d="M60 10L102 98a42 11 0 0 1-84 0z" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.6"/><ellipse cx="60" cy="98" rx="42" ry="11" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.6"/><line x1="60" y1="10" x2="60" y2="98" stroke="#0f172a" stroke-dasharray="4 3"/><text x="64" y="58" font-size="12" font-style="italic">h</text><text x="78" y="112" font-size="12" font-style="italic">r</text></svg>', 'V = \\tfrac{1}{3}\\pi r^2 h'],
    ['<svg viewBox="0 0 130 110" width="120"><polygon points="20,80 90,80 112,62 42,62" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.6"/><polygon points="65,14 20,80 90,80" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.6"/><polygon points="65,14 90,80 112,62" fill="#e8edf5" stroke="#0f172a" stroke-width="1.6"/><line x1="65" y1="14" x2="65" y2="71" stroke="#0f172a" stroke-dasharray="4 3"/><text x="70" y="50" font-size="12" font-style="italic">h</text></svg>', 'V = \\tfrac{1}{3}\\ell w h']
  ];

  function toggleRef() {
    if (ref.win) {
      var hidden = ref.win.classList.toggle('hidden');
      setPressed('refBtn', !hidden);
      return;
    }
    var figs = REF_FIGS.map(function (f) { return '<figure>' + f[0] + '<figcaption>' + tex(f[1]) + '</figcaption></figure>'; }).join('');
    var body = '<div class="ref-body"><h4>Geometry</h4><div class="ref-figs">' + figs + '</div>' +
      '<h4>Facts</h4><ul class="ref-facts"><li>The number of degrees of arc in a circle is 360.</li><li>The number of radians of arc in a circle is ' + tex('2\\pi') + '.</li>' +
      '<li>The sum of the measures in degrees of the angles of a triangle is 180.</li></ul></div>';
    ref.win = makeWindow('refWin', 'Reference', body, {
      w: 520, h: 560, left: 36, top: 100, resizable: true,
      onClose: function () { ref.win.classList.add('hidden'); setPressed('refBtn', false); }
    });
    setPressed('refBtn', true);
  }

  // ---- annotations: highlight, underline and notes on the passage and question text

  var annSeq = 0;
  var noteDirty = false;
  var ANN_MAX = 80;
  var SKIP_TAGS = { TABLE: 1, THEAD: 1, TBODY: 1, TFOOT: 1, TR: 1, COLGROUP: 1 };

  function annId() { annSeq += 1; return 'a' + Date.now().toString(36) + annSeq.toString(36); }
  function annList(qid) { return S.ann[qid] || (S.ann[qid] = []); }
  function annFind(qid, id) {
    var list = S.ann[qid] || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function annSave() {
    Object.keys(S.ann).forEach(function (k) { if (!S.ann[k].length) delete S.ann[k]; });
    lsSet('satann:' + sid, S.ann);
  }
  function annRootOf(node) {
    var el = node && (node.nodeType === 1 ? node : node.parentElement);
    return el && el.closest ? el.closest('[data-annot]') : null;
  }

  /* Offsets are counted over the root's text, skipping rendered math, so they stay valid after re-rendering. */
  function annTextNodes(root) {
    var out = [];
    var pos = 0;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var p = n.parentElement;
        if (!p || p.closest('.katex') || SKIP_TAGS[p.tagName]) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var n;
    while ((n = walker.nextNode())) {
      out.push({ node: n, start: pos, end: pos + n.nodeValue.length });
      pos += n.nodeValue.length;
    }
    return out;
  }

  function annRootText(root) {
    return root ? annTextNodes(root).map(function (t) { return t.node.nodeValue; }).join('') : '';
  }

  function annOffsets(root, range) {
    var s = -1;
    var e = -1;
    annTextNodes(root).forEach(function (t) {
      if (!range.intersectsNode(t.node)) return;
      var a = t.node === range.startContainer ? range.startOffset : 0;
      var b = t.node === range.endContainer ? range.endOffset : t.node.nodeValue.length;
      if (b <= a) return;
      if (s < 0 || t.start + a < s) s = t.start + a;
      if (t.start + b > e) e = t.start + b;
    });
    return s >= 0 && e > s ? { s: s, e: e } : null;
  }

  function annUnwrap(root) {
    root.querySelectorAll('mark.hl').forEach(function (m) {
      var p = m.parentNode;
      while (m.firstChild) p.insertBefore(m.firstChild, m);
      p.removeChild(m);
    });
    root.normalize();
  }

  function annWrap(root, a) {
    var cls = 'hl' + (a.c ? ' ' + a.c : '') + (a.u ? ' u' : '');
    var last = null;
    annTextNodes(root).forEach(function (t) {
      var s = Math.max(a.s, t.start);
      var e = Math.min(a.e, t.end);
      if (e <= s) return;
      var mid = t.node;
      if (s > t.start) mid = mid.splitText(s - t.start);
      if (e - s < mid.nodeValue.length) mid.splitText(e - s);
      var mark = document.createElement('mark');
      mark.className = cls;
      mark.setAttribute('data-aid', a.id);
      if (a.n) mark.title = a.n;
      mid.parentNode.insertBefore(mark, mid);
      mark.appendChild(mid);
      last = mark;
    });
    if (last && a.n) last.classList.add('has-note');
  }

  function paintAnnotations() {
    var q = cur();
    document.querySelectorAll('[data-annot]').forEach(function (root) {
      annUnwrap(root);
      if (!q) return;
      var kind = root.getAttribute('data-annot');
      (S.ann[q.id] || []).forEach(function (a) { if (a.k === kind) annWrap(root, a); });
    });
  }

  function annChanged() {
    annSave();
    paintAnnotations();
    refreshAnnotWin();
  }

  function annAdd(q, kind, s, e, props) {
    var out = [];
    var note = props.n || '';
    annList(q.id).forEach(function (a) {
      if (a.k !== kind || a.e <= s || a.s >= e) { out.push(a); return; }
      var keep = a.n;
      if (a.s < s) { out.push(Object.assign({}, a, { id: annId(), e: s })); keep = ''; }
      if (a.e > e) { out.push(Object.assign({}, a, { id: annId(), s: e, n: keep })); keep = ''; }
      if (keep && a.s >= s && a.e <= e) note = note ? note + '\n' + keep : keep;
    });
    var created = { id: annId(), k: kind, s: s, e: e, c: props.c || '', u: !!props.u, n: note.slice(0, 1000) };
    out.push(created);
    out.sort(function (x, y) { return x.k === y.k ? x.s - y.s : (x.k < y.k ? -1 : 1); });
    S.ann[q.id] = out.slice(0, ANN_MAX);
    annChanged();
    return created;
  }

  function annRemove(qid, id) {
    S.ann[qid] = (S.ann[qid] || []).filter(function (a) { return a.id !== id; });
    annChanged();
  }

  // ---- selection toolbar and note card

  function removeTip() { var t = document.getElementById('selTip'); if (t) t.remove(); }

  function closeNoteCard() {
    var c = document.getElementById('noteCard');
    if (c) c.remove();
    if (noteDirty) { noteDirty = false; paintAnnotations(); refreshAnnotWin(); }
  }

  function placeNear(el, rect, width) {
    var left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left + (rect.width || 0) / 2 - width / 2));
    el.style.left = left + 'px';
    var below = rect.top < 70;
    var top = below ? rect.bottom + 8 : rect.top - el.offsetHeight - 8;
    el.style.top = Math.max(8, Math.min(window.innerHeight - el.offsetHeight - 8, top)) + 'px';
  }

  function openNoteCard(aid, anchor) {
    closeNoteCard();
    var q = cur();
    var a = q && annFind(q.id, aid);
    if (!a) return;
    var el = document.createElement('div');
    el.className = 'note-card';
    el.id = 'noteCard';
    el.innerHTML = '<div class="nc-h">Note</div><textarea maxlength="1000" placeholder="Type your note here."></textarea>' +
      '<div class="nc-f"><button class="link" id="ncDel">Delete note</button><button class="btn sm" id="ncDone">Done</button></div>';
    document.body.appendChild(el);
    var mark = anchor || document.querySelector('mark[data-aid="' + aid + '"]');
    placeNear(el, mark ? mark.getBoundingClientRect() : { left: 120, top: 120, bottom: 140, width: 0 }, 280);
    var ta = el.querySelector('textarea');
    ta.value = a.n || '';
    ta.oninput = function () { a.n = ta.value; annSave(); noteDirty = true; };
    el.querySelector('#ncDone').onclick = closeNoteCard;
    el.querySelector('#ncDel').onclick = function () { a.n = ''; annSave(); noteDirty = true; closeNoteCard(); };
    ta.focus();
  }

  function showAnnTip(rect, actions, existing) {
    removeTip();
    var el = document.createElement('div');
    el.className = 'sel-tip';
    el.id = 'selTip';
    el.innerHTML = '<button class="y' + (existing && existing.c === 'y' ? ' on' : '') + '" data-c="y" aria-label="Yellow highlight" title="Yellow highlight"></button>' +
      '<button class="b' + (existing && existing.c === 'b' ? ' on' : '') + '" data-c="b" aria-label="Blue highlight" title="Blue highlight"></button>' +
      '<button class="p' + (existing && existing.c === 'p' ? ' on' : '') + '" data-c="p" aria-label="Pink highlight" title="Pink highlight"></button>' +
      '<button class="u' + (existing && existing.u ? ' on' : '') + '" data-u="1" aria-label="Underline" title="Underline">U</button>' +
      '<button class="note">' + (existing && existing.n ? 'Edit note' : 'Add note') + '</button>' +
      (existing ? '<button class="del" aria-label="Remove highlight" title="Remove highlight">' + icon('trash', 'sm') + '</button>' : '');
    el.addEventListener('mousedown', function (e) { e.preventDefault(); });
    document.body.appendChild(el);
    placeNear(el, rect, el.offsetWidth);
    el.querySelectorAll('[data-c]').forEach(function (b) { b.onclick = function () { actions.color(b.getAttribute('data-c')); }; });
    el.querySelector('[data-u]').onclick = actions.underline;
    el.querySelector('.note').onclick = actions.note;
    var del = el.querySelector('.del');
    if (del) del.onclick = actions.remove;
  }

  function handleSelection(q, sel, apply) {
    removeTip();
    var range = sel.getRangeAt(0);
    var root = annRootOf(range.commonAncestorContainer);
    var off = root && annOffsets(root, range);
    if (!off) return;
    var kind = root.getAttribute('data-annot');
    var make = function (props) {
      var made = annAdd(q, kind, off.s, off.e, props);
      sel.removeAllRanges();
      return made;
    };
    if (apply && S.hlMode) {
      make(S.hlMode === 'u' ? { u: true } : { c: S.hlMode });
      return;
    }
    showAnnTip(range.getBoundingClientRect(), {
      color: function (c) { make({ c: c }); removeTip(); },
      underline: function () { make({ u: true }); removeTip(); },
      note: function () { var made = make({ c: 'y' }); removeTip(); openNoteCard(made.id); },
      remove: function () {}
    });
  }

  function onSelect(target) {
    if (target && target.closest && (target.closest('#selTip') || target.closest('#noteCard'))) return;
    removeTip();
    if (!(target && target.closest && target.closest('.float'))) closeNoteCard();
    if (S.view !== 'module' || S.review || !S.data) return;
    var q = cur();
    if (!q) return;
    var sel = window.getSelection();

    if (sel && !sel.isCollapsed && sel.rangeCount) {
      handleSelection(q, sel, !!S.hlMode);
      return;
    }

    var m = target && target.closest && target.closest('mark.hl');
    if (!m || !annRootOf(m)) return;
    var a = annFind(q.id, m.getAttribute('data-aid'));
    if (!a) return;
    var aid = a.id;
    var rects = m.getClientRects();
    showAnnTip(rects.length ? rects[0] : m.getBoundingClientRect(), {
      color: function (c) { a.c = c; annChanged(); removeTip(); },
      underline: function () { a.u = !a.u; if (!a.c && !a.u) a.c = 'y'; annChanged(); removeTip(); },
      note: function () { removeTip(); openNoteCard(aid); },
      remove: function () { removeTip(); annRemove(q.id, aid); }
    }, a);
  }

  var mouseDown = false;
  var selTimer = null;
  document.addEventListener('mousedown', function () { mouseDown = true; });
  document.addEventListener('mouseup', function (e) { mouseDown = false; var t = e.target; setTimeout(function () { onSelect(t); }, 0); });
  document.addEventListener('selectionchange', function () {
    clearTimeout(selTimer);
    if (S.view !== 'module' || S.review || S.hlMode) return;
    selTimer = setTimeout(function () {
      if (mouseDown) return;
      var sel = window.getSelection();
      var q = cur();
      if (!q || !sel || sel.isCollapsed || !sel.rangeCount || !annRootOf(sel.getRangeAt(0).commonAncestorContainer)) return;
      handleSelection(q, sel, false);
    }, 450);
  });
  document.addEventListener('touchend', function (e) { var t = e.target; setTimeout(function () { onSelect(t); }, 300); });
  document.addEventListener('click', function (e) {
    if (S.navOpen && !e.target.closest('#navPop') && !e.target.closest('#navPill')) {
      S.navOpen = false;
      var np = document.getElementById('navPop'); if (np) np.remove();
      var pill = document.getElementById('navPill'); if (pill) pill.setAttribute('aria-expanded', 'false');
    }
    var mp = document.getElementById('morePop');
    if (mp && !e.target.closest('#morePop') && !e.target.closest('#moreBtn')) mp.remove();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closePops(true); renderFooterSafe(); }
  });
  function renderFooterSafe() { if (S.view === 'module') renderFooter(); }

  // ---- highlight mode: a visible toolbar button; while on, selecting text highlights it right away

  var HL_TOOLS = [['y', 'Yellow'], ['b', 'Blue'], ['p', 'Pink'], ['u', 'Underline']];

  function removeHlPal() { var p = document.getElementById('hlPal'); if (p) p.remove(); document.body.classList.remove('hl-mode'); }

  function syncHlPal() {
    removeHlPal();
    var btn = document.getElementById('hlBtn');
    if (!S.hlMode || !btn || S.view !== 'module') return;
    document.body.classList.add('hl-mode');
    var el = document.createElement('div');
    el.className = 'hl-pal';
    el.id = 'hlPal';
    el.innerHTML = '<span class="cap">Drag over text to highlight</span>' + HL_TOOLS.map(function (t) {
      return '<button class="sw ' + t[0] + (S.hlMode === t[0] ? ' on' : '') + '" data-hl="' + t[0] + '" aria-label="' + t[1] + '" title="' + t[1] + '">' + (t[0] === 'u' ? 'U' : '') + '</button>';
    }).join('') + '<button class="off" id="hlOff">Done</button>';
    document.body.appendChild(el);
    el.addEventListener('mousedown', function (e) { e.preventDefault(); });
    el.querySelectorAll('[data-hl]').forEach(function (b) { b.onclick = function () { S.hlMode = b.getAttribute('data-hl'); syncHlPal(); }; });
    document.getElementById('hlOff').onclick = toggleHlMode;
  }

  function toggleHlMode() {
    S.hlMode = S.hlMode ? null : 'y';
    removeTip();
    setPressed('hlBtn', !!S.hlMode);
    syncHlPal();
  }

  // ---- Annotate window: every highlight on this question plus free-form scratch notes

  function toggleAnnotWin() {
    if (notesWin) { closeAnnotWin(); return; }
    notesWin = makeWindow('notesWin', 'Annotate', '<div class="annot-body" id="annotBody"></div>', {
      w: 380, h: 460, left: Math.max(8, window.innerWidth - 420), top: 130, resizable: true,
      onClose: closeAnnotWin
    });
    setPressed('notesBtn', true);
    refreshAnnotWin();
  }

  function closeAnnotWin() {
    if (notesWin) notesWin.remove();
    notesWin = null;
    setPressed('notesBtn', false);
  }

  function refreshAnnotWin() {
    if (!notesWin) return;
    var body = document.getElementById('annotBody');
    var q = cur();
    if (!body) return;
    var title = notesWin.querySelector('.fh span');
    if (!q || S.review) {
      if (title) title.textContent = 'Annotate';
      body.innerHTML = '<p class="annot-empty">Open a question to highlight text and take notes.</p>';
      return;
    }
    if (title) title.textContent = 'Annotate — Question ' + (S.qi + 1);
    var texts = { p: annRootText(document.querySelector('[data-annot="p"]')), s: annRootText(document.querySelector('[data-annot="s"]')) };
    var items = S.ann[q.id] || [];
    var list = items.length
      ? '<ul class="annot-list">' + items.map(function (a) {
        var snip = (texts[a.k] || '').slice(a.s, a.e).replace(/\s+/g, ' ').trim();
        if (snip.length > 90) snip = snip.slice(0, 90) + '…';
        return '<li><div class="al-top"><button class="snip" data-go="' + a.id + '"><span class="chip ' + (a.c || 'none') + (a.u ? ' u' : '') + '"></span>' + esc(snip || '(highlighted text)') + '</button>' +
          '<button class="x" data-del="' + a.id + '" aria-label="Remove highlight" title="Remove highlight">' + icon('trash', 'sm') + '</button></div>' +
          '<textarea data-note="' + a.id + '" maxlength="1000" placeholder="Add a note…">' + esc(a.n || '') + '</textarea></li>';
      }).join('') + '</ul>'
      : '<p class="annot-empty">Press <b>Highlight</b> in the top bar and drag over text, or select text and use the pop-up. Click a highlight to change or remove it.</p>';
    body.innerHTML = list +
      '<label class="scratch-l" for="notesText">Scratch notes</label>' +
      '<textarea class="notes" id="notesText" placeholder="Type your notes for this question here."></textarea>';
    var ta = document.getElementById('notesText');
    ta.value = S.notes[q.id] || '';
    ta.oninput = function () { S.notes[q.id] = ta.value; lsSet('satnotes:' + sid, S.notes); };
    body.querySelectorAll('[data-go]').forEach(function (b) {
      b.onclick = function () {
        var m = document.querySelector('mark[data-aid="' + b.getAttribute('data-go') + '"]');
        if (!m) return;
        m.scrollIntoView({ block: 'center', behavior: 'smooth' });
        document.querySelectorAll('mark[data-aid="' + b.getAttribute('data-go') + '"]').forEach(function (x) {
          x.classList.add('flash');
          setTimeout(function () { x.classList.remove('flash'); }, 1400);
        });
      };
    });
    body.querySelectorAll('[data-del]').forEach(function (b) { b.onclick = function () { annRemove(q.id, b.getAttribute('data-del')); }; });
    body.querySelectorAll('[data-note]').forEach(function (t) {
      var a = annFind(q.id, t.getAttribute('data-note'));
      t.oninput = function () { if (a) { a.n = t.value; annSave(); } };
      t.onchange = function () { paintAnnotations(); };
    });
  }

  document.addEventListener('visibilitychange', function () {
    if (S.view !== 'module' || S.review) return;
    if (document.hidden) { commitSpent(); S.enteredAt = null; flush(); } else { S.enteredAt = Date.now(); }
  });
  window.addEventListener('pagehide', function () {
    if (S.view !== 'module' || !S.data) return;
    commitSpent();
    var items = takePending();
    if (items.length && navigator.sendBeacon) {
      /* the next page load re-reads saved answers from the server; unsent items are lost only if offline */
      try { fetch('/api/sat-exam/sessions/' + encodeURIComponent(sid) + '/save', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() }, body: JSON.stringify({ items: items }) }); } catch (e) { /* ignore */ }
    }
  });

  // ------------------------------------------------------------ results

  function pct(c, t) { return t ? Math.round((c / t) * 100) : 0; }

  function renderDone() {
    var d = S.data;
    var r = d.result;
    var sum = r.summary || {};
    var rw = sum.rw;
    var math = sum.math;
    var routeName = function (x) { return x === 'hard' ? 'Higher-difficulty second module' : 'Standard second module'; };
    var practice = (sum.kind && sum.kind !== 'exam') || sum.scaled === false;
    var cards = practice
      ? '<div class="scores">' +
        '<div class="score-card main"><div class="lab">Score</div><div class="big">' + (sum.percent != null ? sum.percent + '%' : '—') + '</div><div class="small">' + (sum.correct != null ? sum.correct + ' of ' + sum.asked + ' correct' : 'Raw score · not a 1600 estimate') + '</div></div>' +
        (rw ? '<div class="score-card"><div class="lab">Reading and Writing</div><div class="big">' + (rw.percent != null ? rw.percent + '%' : '—') + '</div><div class="small">' + rw.correct + ' of ' + rw.total + ' correct</div></div>' : '') +
        (math ? '<div class="score-card"><div class="lab">Math</div><div class="big">' + (math.percent != null ? math.percent + '%' : '—') + '</div><div class="small">' + math.correct + ' of ' + math.total + ' correct</div></div>' : '') +
        '</div>'
      : '<div class="scores">' +
      '<div class="score-card main"><div class="lab">Total score<span class="est">Estimate</span></div><div class="big">' + (sum.total != null ? sum.total : '—') + '</div><div class="small">400 – 1600 scale</div></div>' +
      '<div class="score-card"><div class="lab">Reading and Writing</div><div class="big">' + (rw ? rw.scaled : '—') + '</div><div class="small">' + (rw ? rw.correct + ' of ' + rw.total + ' correct · ' + routeName(rw.route) : '') + '</div></div>' +
      '<div class="score-card"><div class="lab">Math</div><div class="big">' + (math ? math.scaled : '—') + '</div><div class="small">' + (math ? math.correct + ' of ' + math.total + ' correct · ' + routeName(math.route) : '') + '</div></div></div>';
    var domains = (sum.domains || []).slice().sort(function (a, b) { return a.section === b.section ? a.domain.localeCompare(b.domain) : (a.section === 'rw' ? -1 : 1); });
    var bars = domains.map(function (x) {
      var p = pct(x.correct, x.total);
      return '<div class="bar-row"><div>' + esc(x.domain) + ' <span style="color:#64748b">(' + (x.section === 'rw' ? 'R&amp;W' : 'Math') + ')</span></div>' +
        '<div class="bar-track"><div class="bar-fill' + (p < 60 ? ' low' : '') + '" style="width:' + p + '%"></div></div><div class="pct">' + x.correct + '/' + x.total + '</div></div>';
    }).join('');
    var byStep = {};
    (r.questions || []).forEach(function (q) { (byStep[q.step] = byStep[q.step] || []).push(q); });
    var order = ['rw1', 'rw2', 'm1', 'm2'];
    var maps = order.filter(function (s) { return byStep[s]; }).map(function (s) {
      var list = byStep[s];
      return '<div><h4>' + esc(list[0].moduleTitle) + '</h4><div class="qchips">' + list.map(function (q) {
        return '<span class="chip ' + (!q.answered ? 'skip' : q.correct ? 'ok' : 'no') + '" title="' + esc(q.domain + ' · ' + q.skill) + '">' + q.position + '</span>';
      }).join('') + '</div></div>';
    }).join('');
    var mins = Math.round((sum.timeMs || 0) / 60000);
    app.innerHTML = previewBar() +
      '<div class="screen"><div class="sheet">' +
      '<div class="brand"><span class="logo">S</span>' + brandLine() + '</div>' +
      '<h1>' + (practice ? (kindOf() === 'drill' ? 'Drill complete' : 'Practice complete') : 'Test complete') + '</h1><div class="sub">' + esc(d.session.setName) + ' · ' + esc(d.session.studentName) + '</div>' +
      cards +
      '<p class="fine" style="margin-top:0">' + (practice
        ? 'This is a <b>raw score</b> for daily practice. It is not a 400–1600 SAT estimate.'
        : 'This is an <b>estimated</b> score. The College Board does not publish its conversion tables, so your teacher may see slightly different numbers. 예상 점수이며 실제 SAT 점수와 다를 수 있습니다.') + '</p>' +
      '<h3 class="sec-title">Performance by content domain</h3><div class="bars">' + bars + '</div>' +
      '<h3 class="sec-title">Your answers</h3><div class="legend" style="justify-content:flex-start"><span><span class="chip ok" style="width:18px;height:18px;font-size:0"></span>Correct</span><span><span class="chip no" style="width:18px;height:18px;font-size:0"></span>Incorrect</span><span><span class="chip skip" style="width:18px;height:18px;font-size:0"></span>Left blank</span></div>' +
      '<div class="qmap">' + maps + '</div>' +
      '<p class="fine">Time spent on questions: about ' + Math.max(1, mins) + ' minute' + (mins > 1 ? 's' : '') + '.</p>' +
      '<div class="center" id="doneActs" style="margin-top:22px;display:flex;gap:12px;justify-content:center;flex-wrap:wrap">' +
      (d.session.isPreview ? '' : (practice
        ? '<a class="btn big" id="drillAgain" style="display:inline-block;text-decoration:none" href="/sat-exam.html?drill=1">Retake missed questions</a>' +
          '<a class="btn big ghost" style="display:inline-block;text-decoration:none" href="/sat-review.html">Review one by one</a>'
        : '<a class="btn big" style="display:inline-block;text-decoration:none" href="/sat-review.html">Review your mistakes</a>')) +
      '<a class="btn big ghost" style="display:inline-block;text-decoration:none" href="' + homeUrl() + '">Back to home</a></div>' +
      '</div></div>';
    if (practice && !d.session.isPreview) {
      api('/review/summary').then(function (rv) {
        var btn = document.getElementById('drillAgain');
        if (btn && !(rv && rv.open)) btn.remove();
      }).catch(function () { /* drill button stays available */ });
    }
  }

  // --------------------------------------------------------------- boot

  async function boot() {
    role = detectRole();
    if (!role) { location.replace('/'); return; }
    try {
      var assignment = params.get('assignment');
      sid = params.get('session') || '';
      if (!sid && params.get('drill')) {
        try {
          var drill = await api('/drill/start', { method: 'POST', body: {} });
          sid = drill.sessionId;
          history.replaceState(null, '', '/sat-exam.html?session=' + encodeURIComponent(sid));
        } catch (drillErr) {
          errorScreen(drillErr.message || 'No missed questions to retake.');
          return;
        }
      }
      if (!sid && assignment) {
        var r = await api('/assignments/' + encodeURIComponent(assignment) + '/start', { method: 'POST' });
        sid = r.sessionId;
        history.replaceState(null, '', '/sat-exam.html?session=' + encodeURIComponent(sid));
      }
      if (!sid) { errorScreen('This link is missing the test it belongs to.'); return; }
      S.gate = !assignment;
      await refresh();
    } catch (e) {
      errorScreen(e.message || 'Something went wrong.');
    }
  }

  window.addEventListener('beforeunload', function (e) {
    if (S.view === 'module' && Object.keys(S.pending).length && S.saveBad) { e.preventDefault(); e.returnValue = ''; }
  });

  boot();
})();
