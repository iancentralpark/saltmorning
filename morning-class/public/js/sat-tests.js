(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  var KEYS = ['rw1', 'rw2e', 'rw2h', 'm1', 'm2e', 'm2h'];
  var KEY_LABEL = {
    rw1: ['R&W 모듈 1', '모든 학생'],
    rw2e: ['R&W 모듈 2', '표준 난이도'],
    rw2h: ['R&W 모듈 2', '상위 난이도'],
    m1: ['Math 모듈 1', '모든 학생'],
    m2e: ['Math 모듈 2', '표준 난이도'],
    m2h: ['Math 모듈 2', '상위 난이도']
  };
  var DIFF = { easy: '쉬움', medium: '보통', hard: '어려움' };
  var STEP_OF = { rw1: 'rw1', rw2e: 'rw2', rw2h: 'rw2', m1: 'm1', m2e: 'm2', m2h: 'm2' };
  var SCOPE_LABEL = { full: '전체 (R&W + Math)', rw: 'Reading & Writing만', math: 'Math만' };
  var SCOPE_KEYS = {
    full: KEYS.slice(),
    rw: ['rw1', 'rw2e', 'rw2h'],
    math: ['m1', 'm2e', 'm2h']
  };

  var startView = (new URLSearchParams(location.search).get('view') || 'sets');
  if (['sets', 'practice', 'assigned', 'stats'].indexOf(startView) < 0) startView = 'sets';
  var S = { stats: null, statsFilter: { setId: '', classId: '' }, view: startView, sets: null, pool: null, detail: null, key: 'rw1', assignments: [], busy: false };

  function setScope(set) {
    return (set && set.structure && set.structure.scope) || set.scope || 'full';
  }
  function keysForSet(set) {
    var kind = (set && set.kind) || 'exam';
    if (kind !== 'exam') {
      var sc = setScope(set);
      if (sc === 'rw') return ['rw1'];
      if (sc === 'math') return ['m1'];
      return ['rw1', 'm1'];
    }
    return SCOPE_KEYS[setScope(set)] || KEYS;
  }

  // ------------------------------------------------------------- plumbing

  function token() {
    try {
      return localStorage.getItem('salt_teacher_token') || sessionStorage.getItem('salt_teacher_token') ||
        localStorage.getItem('salt_admin_token') || sessionStorage.getItem('salt_admin_token') ||
        localStorage.getItem('salt_principal_token') || sessionStorage.getItem('salt_principal_token') ||
        localStorage.getItem('salt_staff_token') || sessionStorage.getItem('salt_staff_token') || '';
    } catch (e) { return ''; }
  }

  function api(url, opts) {
    opts = opts || {};
    var headers = { Authorization: 'Bearer ' + token() };
    var body = opts.body;
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
    return fetch('/api/sat' + url, { method: opts.method || 'GET', headers: headers, body: body }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.status === 401) throw new Error('로그인이 필요합니다. 선생님 포털에서 로그인한 뒤 이 창을 새로고침해 주세요.');
        if (!res.ok) throw new Error((data && data.error) || '요청에 실패했습니다.');
        return data;
      });
    });
  }

  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toast.id);
    toast.id = setTimeout(function () { t.classList.add('hidden'); }, 3200);
  }

  function fmt(d) {
    if (!d) return '—';
    return new Date(d).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function toLocalInput(date) {
    var p = function (n) { return String(n).padStart(2, '0'); };
    return date.getFullYear() + '-' + p(date.getMonth() + 1) + '-' + p(date.getDate()) + 'T' + p(date.getHours()) + ':' + p(date.getMinutes());
  }

  function openModal(opts) {
    closeModal();
    var scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.innerHTML = '<div class="modal ' + (opts.wide ? 'wide' : '') + '" role="dialog" aria-modal="true"><header><h3>' + esc(opts.title) +
      '</h3><button class="btn quiet sm" data-close aria-label="닫기">✕</button></header><div class="body">' + opts.body + '</div>' +
      (opts.footer ? '<footer>' + opts.footer + '</footer>' : '') + '</div>';
    $('layer').appendChild(scrim);
    scrim.addEventListener('mousedown', function (e) { if (e.target === scrim) closeModal(); });
    scrim.querySelectorAll('[data-close]').forEach(function (b) { b.onclick = closeModal; });
    return scrim;
  }
  function closeModal() { $('layer').innerHTML = ''; }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });

  function run(btn, fn) {
    if (btn) btn.disabled = true;
    return Promise.resolve().then(fn).catch(function (e) { toast(e.message || '실패했습니다.'); }).then(function (r) { if (btn) btn.disabled = false; return r; });
  }

  // ---------------------------------------------------------------- views

  function setNav(view) {
    document.querySelectorAll('#nav button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-view') === view); });
  }
  document.querySelectorAll('#nav button').forEach(function (b) {
    b.onclick = function () { S.view = b.getAttribute('data-view'); render(); };
  });

  function render() {
    setNav(S.view === 'set' ? 'sets' : S.view);
    if (S.view === 'set') return renderSet();
    if (S.view === 'practice') return renderPractice();
    if (S.view === 'assigned') return renderAssigned();
    if (S.view === 'stats') return renderStats();
    return renderSets();
  }

  function statusPill(st) {
    if (st === 'published') return '<span class="pill ok">배포됨</span>';
    if (st === 'archived') return '<span class="pill">보관</span>';
    return '<span class="pill warn">초안</span>';
  }

  function loadSets() {
    return api('/sets').then(function (d) { S.sets = d.sets; S.pool = d.pool; });
  }

  function renderSets() {
    var main = $('main');
    if (!S.sets) {
      main.innerHTML = '<p class="muted">불러오는 중…</p>';
      loadSets().then(render).catch(function (e) { main.innerHTML = '<div class="banner bad">' + esc(e.message) + '</div>'; });
      return;
    }
    var pool = S.pool || { bySection: {} };
    var cards = S.sets.map(function (s) {
      var pct = s.itemTarget ? Math.round((s.itemCount / s.itemTarget) * 100) : 0;
      return '<article class="set-card" data-open="' + esc(s.id) + '">' +
        '<div class="top"><h3>' + esc(s.name) + '</h3>' + statusPill(s.status) +
        ' <span class="pill blue">' + esc(SCOPE_LABEL[setScope(s)] || '전체') + '</span></div>' +
        '<div class="facts"><div><b>' + s.studentQuestions + '</b>학생이 푸는 문항</div><div><b>' + s.studentMinutes + '분</b>총 시간</div><div><b>' + s.assignmentCount + '</b>배정</div><div><b>' + s.sessionCount + '</b>응시</div></div>' +
        '<div><div class="meter ' + (pct >= 100 ? 'full' : '') + '"><span style="width:' + Math.min(100, pct) + '%"></span></div>' +
        '<div class="small muted" style="margin-top:.3rem">문항 채움 ' + s.itemCount + ' / ' + s.itemTarget + '</div></div>' +
        '<div class="foot"><span class="small muted">' + esc(fmt(s.updatedAt)) + ' 수정</span><span class="grow"></span><button class="btn sm" data-open="' + esc(s.id) + '">열기</button></div></article>';
    }).join('');
    main.innerHTML =
      '<div class="toolbar"><div><h2>시험 세트</h2><div class="small muted" style="margin-top:.2rem">전체 · Reading만 · Math만 세트를 만들 수 있습니다. 모듈 1 성적에 따라 모듈 2 난이도가 정해집니다.</div></div>' +
      '<span class="grow"></span><button class="btn primary" id="newSet">+ 새 세트 만들기</button></div>' +
      '<div class="pool" style="margin-bottom:1.2rem"><span class="pill blue">승인된 R&amp;W ' + (pool.bySection.rw || 0) + '문항</span><span class="pill blue">승인된 Math ' + (pool.bySection.math || 0) + '문항</span>' +
      '<span class="small muted" style="align-self:center">문제은행에서 “승인”한 문항만 시험에 들어갑니다.</span></div>' +
      (cards ? '<div class="grid">' + cards + '</div>' :
        '<div class="card empty"><b>아직 만든 세트가 없습니다</b>“새 세트 만들기”를 누르면 승인된 문항에서 영역·난이도 비율에 맞춰 자동으로 채워 줍니다.</div>');
    $('newSet').onclick = openCreate;
    main.querySelectorAll('[data-open]').forEach(function (el) {
      el.onclick = function (e) { e.stopPropagation(); openSet(el.getAttribute('data-open')); };
    });
  }

  function openCreate() {
    var pool = S.pool && S.pool.bySection || {};
    var m = openModal({
      title: '새 시험 세트',
      body: '<label class="f" style="margin-top:.4rem">세트 이름</label><input id="cName" style="width:100%" placeholder="예: SAT Practice Test 1" maxlength="120">' +
        '<label class="f">영역</label>' +
        '<label class="opt"><input type="radio" name="scope" value="full" checked><b>전체 (R&amp;W + Math)</b><div class="small muted">실제 Digital SAT처럼 두 영역을 이어서 봅니다.</div></label>' +
        '<label class="opt"><input type="radio" name="scope" value="rw"><b>Reading &amp; Writing만</b><div class="small muted">R&amp;W 모듈 1·2만 응시합니다. Math는 포함되지 않습니다.</div></label>' +
        '<label class="opt"><input type="radio" name="scope" value="math"><b>Math만</b><div class="small muted">Math 모듈 1·2만 응시합니다. Reading은 포함되지 않습니다.</div></label>' +
        '<label class="f">길이</label>' +
        '<label class="opt"><input type="radio" name="preset" value="full" checked><b>정식 (실제 시험 구성)</b><div class="small muted">모듈당 R&amp;W 27문항 / Math 22문항</div></label>' +
        '<label class="opt"><input type="radio" name="preset" value="mini"><b>미니 (연습용)</b><div class="small muted">모듈당 R&amp;W 9문항 / Math 8문항</div></label>' +
        '<div class="banner info small">현재 승인된 문항: R&amp;W ' + (pool.rw || 0) + '개, Math ' + (pool.math || 0) + '개. 모자라면 가능한 만큼만 채우고 알려 드립니다.</div>',
      footer: '<button class="btn" data-close>취소</button><button class="btn primary" id="cGo">만들기</button>'
    });
    var name = $('cName');
    name.focus();
    m.querySelectorAll('[data-close]').forEach(function (b) { b.onclick = closeModal; });
    $('cGo').onclick = function () {
      var preset = m.querySelector('input[name=preset]:checked').value;
      var scope = m.querySelector('input[name=scope]:checked').value;
      if (!name.value.trim()) { name.focus(); return; }
      run($('cGo'), function () {
        return api('/sets', { method: 'POST', body: { name: name.value.trim(), preset: preset, scope: scope } }).then(function (r) {
          closeModal();
          S.sets = null;
          var notes = r.composed || {};
          return openSet(r.id).then(function () {
            if (notes.short && Object.keys(notes.short).length) toast('문항이 모자란 모듈이 있습니다. 승인된 문항을 더 늘려 주세요.');
            else toast('세트를 만들었습니다.');
          });
        });
      });
    };
  }

  // ------------------------------------------------------------- set view

  function openSet(id) {
    return api('/sets/' + encodeURIComponent(id)).then(function (d) {
      S.detail = d;
      S.view = 'set';
      if (KEYS.indexOf(S.key) < 0) S.key = 'rw1';
      return api('/assignments?setId=' + encodeURIComponent(id)).then(function (a) { S.assignments = a.assignments; }, function () { S.assignments = []; });
    }).then(render, function (e) { toast(e.message); });
  }

  function keyTarget(set, key) {
    return set.structure.modules[STEP_OF[key]].count;
  }

  function renderSet() {
    var d = S.detail;
    var set = d.set;
    var editable = set.status === 'draft';
    var main = $('main');
    var scope = setScope(set);
    var activeKeys = keysForSet(set);
    if (activeKeys.indexOf(S.key) < 0) S.key = activeKeys[0];
    var tabs = activeKeys.map(function (k) {
      var have = (d.items[k] || []).length;
      var want = keyTarget(set, k);
      return '<button class="tab ' + (k === S.key ? 'on' : '') + (have < want ? ' short' : '') + '" data-key="' + k + '"><b>' + KEY_LABEL[k][0] + '</b><small>' + KEY_LABEL[k][1] + ' · ' + have + ' / ' + want + '</small></button>';
    }).join('');
    var problems = d.problems.length
      ? '<div class="banner warn"><b>배포하기 전에 확인해 주세요</b><ul>' + d.problems.slice(0, 6).map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + (d.problems.length > 6 ? '<li>…외 ' + (d.problems.length - 6) + '건</li>' : '') + '</ul></div>' : '';
    var publishBtn = set.status === 'published'
      ? '<button class="btn" id="unpub">초안으로 되돌리기</button>'
      : '<button class="btn primary" id="pub"' + (d.problems.length ? ' disabled title="먼저 위의 문제를 해결해 주세요"' : '') + '>학생에게 배포 가능하게 하기</button>';
    var breakNote = scope === 'full' ? ' (+ 쉬는 시간 ' + set.structure.breakMinutes + '분)' : '';
    main.innerHTML =
      '<div class="crumb"><button id="back">← 세트 목록</button></div>' +
      '<div class="head"><div class="title"><h2><span class="name" id="rename" title="이름 바꾸기">' + esc(set.name) + '</span>' + statusPill(set.status) +
      ' <span class="pill blue">' + esc(SCOPE_LABEL[scope] || scope) + '</span></h2>' +
      '<div class="small muted" style="margin-top:.3rem">' + set.studentQuestions + '문항 · ' + set.studentMinutes + '분' + breakNote + ' · 응시 ' + set.sessionCount + '명</div></div>' +
      '<div class="actions"><button class="btn" id="preview">미리보기</button>' + publishBtn +
      (editable ? '<button class="btn" id="reorder" title="College Board 순서 규칙으로 다시 정렬">문항 순서 정비</button>' : '') +
      '<button class="btn primary" id="assign"' + (set.status === 'published' ? '' : ' disabled title="배포 가능 상태로 바꾼 뒤에 부여할 수 있습니다"') + '>시험 부여</button>' +
      '<button class="btn" id="dup">복제</button><button class="btn danger" id="del">삭제</button></div></div>' +
      problems +
      (editable ? '' : '<div class="banner info">배포된 세트는 문항을 고칠 수 없습니다. 고치려면 “초안으로 되돌리기” 또는 “복제”를 사용하세요.' + (set.sessionCount ? ' 이미 응시한 학생이 있어 되돌릴 수 없으면 복제해서 고치세요.' : '') + '</div>') +
      '<div class="tabs">' + tabs + '</div>' +
      '<div class="editor"><div class="card" style="padding:.3rem 0"><div id="items"></div></div><aside class="card side" id="side"></aside></div>' +
      '<div class="card" style="margin-top:1.2rem"><h3>이 세트의 배정</h3><div id="assigns"></div></div>';
    $('back').onclick = function () { S.view = 'sets'; S.sets = null; render(); };
    main.querySelectorAll('[data-key]').forEach(function (b) { b.onclick = function () { S.key = b.getAttribute('data-key'); renderSet(); }; });
    if ($('reorder')) {
      $('reorder').onclick = function () {
        run($('reorder'), function () {
          return api('/sets/' + encodeURIComponent(set.id) + '/reorder', { method: 'POST' }).then(function (r) {
            S.detail = r;
            renderSet();
            toast('College Board 규칙(R&W 도메인→스킬→난이도 / Math 난이도순)으로 정렬했습니다.');
          });
        });
      };
    }
    $('rename').onclick = renameSet;
    $('preview').onclick = function () { runPreview(this); };
    var pub = $('pub'); if (pub) pub.onclick = function () { setStatus(this, 'publish'); };
    var unpub = $('unpub'); if (unpub) unpub.onclick = function () { setStatus(this, 'unpublish'); };
    $('assign').onclick = openAssign;
    $('dup').onclick = function () {
      run(this, function () { return api('/sets/' + set.id + '/duplicate', { method: 'POST' }).then(function (r) { S.sets = null; toast('복제했습니다.'); return openSet(r.id); }); });
    };
    $('del').onclick = deleteSet;
    renderItems();
    renderAssignList();
  }

  function renderItems() {
    var d = S.detail;
    var set = d.set;
    var editable = set.status === 'draft';
    var key = S.key;
    var want = keyTarget(set, key);
    var byPos = {};
    (d.items[key] || []).forEach(function (q) { byPos[q.position] = q; });
    var rows = '';
    for (var p = 1; p <= want; p++) {
      var q = byPos[p];
      if (!q) {
        rows += '<div class="qrow blank"><div class="no">' + p + '</div><div class="sid">빈 칸</div><div class="mid"><div class="l2">이 자리에 들어갈 문항이 없습니다.</div></div><div>' +
          (editable ? '<button class="btn sm primary" data-pick="' + p + '">채우기</button>' : '') + '</div></div>';
      } else {
        rows += '<div class="qrow"><div class="no">' + p + '</div><div class="sid">' + esc(q.sourceId || q.id) + '</div><div class="mid"><div class="l1"><span class="pill ' + q.difficulty + '">' + (DIFF[q.difficulty] || q.difficulty) + '</span>' +
          '<span class="pill">' + esc(q.qtype === 'spr' ? '주관식' : '객관식') + '</span><span class="muted">' + esc(q.domain) + ' · ' + esc(q.skill) + '</span></div><div class="l2">' + esc(q.snippet) + '</div></div>' +
          '<div class="row" style="gap:.3rem">' + (editable ? '<button class="btn sm" data-pick="' + p + '">교체</button><button class="btn sm quiet" data-rm="' + p + '">제거</button>' : '') + '</div></div>';
      }
    }
    $('items').innerHTML = rows;
    $('items').querySelectorAll('[data-pick]').forEach(function (b) { b.onclick = function () { openPicker(parseInt(b.getAttribute('data-pick'), 10)); }; });
    $('items').querySelectorAll('[data-rm]').forEach(function (b) {
      b.onclick = function () {
        run(b, function () {
          return api('/sets/' + set.id + '/items?module=' + key + '&position=' + b.getAttribute('data-rm'), { method: 'DELETE' }).then(function (r) { S.detail = r; renderSet(); });
        });
      };
    });

    var dom = {};
    var diff = { easy: 0, medium: 0, hard: 0 };
    (d.items[key] || []).forEach(function (q) { dom[q.domain] = (dom[q.domain] || 0) + 1; diff[q.difficulty] = (diff[q.difficulty] || 0) + 1; });
    var have = (d.items[key] || []).length;
    var domHtml = Object.keys(dom).sort().map(function (k) {
      return '<div class="dom"><div class="l"><span>' + esc(k) + '</span><b>' + dom[k] + '</b></div><div class="meter"><span style="width:' + Math.round(dom[k] / Math.max(1, have) * 100) + '%"></span></div></div>';
    }).join('') || '<p class="small muted">아직 문항이 없습니다.</p>';
    var note = key.slice(-1) === 'e' ? '모듈 1에서 정답이 적었던 학생에게 나옵니다. 쉬운 문항 비중이 높습니다.'
      : key.slice(-1) === 'h' ? '모듈 1에서 정답이 많았던 학생에게 나옵니다. 어려운 문항 비중이 높습니다.' : '모든 학생이 먼저 푸는 모듈입니다. 난이도가 고르게 섞입니다.';
    $('side').innerHTML = '<h3>' + KEY_LABEL[key][0] + ' · ' + KEY_LABEL[key][1] + '</h3><p class="small muted" style="margin-top:0">' + note + '</p>' +
      '<div class="row" style="gap:.35rem;margin-bottom:.4rem"><span class="pill easy">쉬움 ' + diff.easy + '</span><span class="pill medium">보통 ' + diff.medium + '</span><span class="pill hard">어려움 ' + diff.hard + '</span></div>' +
      domHtml +
      (editable ? '<button class="btn" id="recompose" style="width:100%;margin-top:.8rem">이 모듈 다시 뽑기</button>' : '');
    var rc = $('recompose');
    if (rc) rc.onclick = function () {
      if (have && !confirm('이 모듈의 문항을 모두 새로 뽑을까요? 지금 문항은 사라집니다.')) return;
      run(rc, function () {
        return api('/sets/' + set.id + '/compose', { method: 'POST', body: { module: key } }).then(function (r) {
          S.detail = { set: r.set, items: r.items, problems: r.problems };
          renderSet();
          toast(r.notes && r.notes.short && r.notes.short[key] ? '문항이 모자라 일부만 채웠습니다.' : '다시 뽑았습니다.');
        });
      });
    };
  }

  function renameSet() {
    var set = S.detail.set;
    var m = openModal({
      title: '세트 이름 바꾸기',
      body: '<input id="rn" style="width:100%" maxlength="120" value="' + esc(set.name) + '">',
      footer: '<button class="btn" data-close>취소</button><button class="btn primary" id="rnGo">저장</button>'
    });
    m.querySelectorAll('[data-close]').forEach(function (b) { b.onclick = closeModal; });
    $('rn').focus(); $('rn').select();
    var go = function () {
      run($('rnGo'), function () {
        return api('/sets/' + set.id, { method: 'PATCH', body: { name: $('rn').value } }).then(function (r) { S.detail = r; closeModal(); renderSet(); });
      });
    };
    $('rnGo').onclick = go;
    $('rn').onkeydown = function (e) { if (e.key === 'Enter') go(); };
  }

  function setStatus(btn, what) {
    var set = S.detail.set;
    run(btn, function () {
      return api('/sets/' + set.id + '/' + what, { method: 'POST' }).then(function (r) {
        S.detail = Object.assign({}, S.detail, r);
        renderSet();
        toast(what === 'publish' ? '배포 가능 상태로 바꿨습니다. 이제 반에 부여할 수 있습니다.' : '초안으로 되돌렸습니다.');
      });
    });
  }

  function deleteSet() {
    var set = S.detail.set;
    var msg = set.sessionCount ? '이미 응시한 학생이 있어 보관 처리됩니다(기록은 남고, 배정은 모두 취소됩니다). 계속할까요?' : '이 세트를 삭제할까요?';
    if (!confirm(msg)) return;
    run($('del'), function () {
      return api('/sets/' + set.id, { method: 'DELETE' }).then(function () { S.sets = null; S.view = 'sets'; render(); toast('삭제했습니다.'); });
    });
  }

  function runPreview(btn) {
    var set = S.detail.set;
    run(btn, function () {
      return api('/sets/' + set.id + '/preview', { method: 'POST', body: {} }).then(function (r) {
        window.open('/sat-exam.html?preview=1&session=' + encodeURIComponent(r.sessionId), '_blank');
      });
    });
  }

  // ----------------------------------------------------------- picker modal

  function openPicker(position) {
    var d = S.detail;
    var key = S.key;
    var domains = {};
    (d.items[key] || []).forEach(function (q) { domains[q.domain] = 1; });
    var m = openModal({
      title: KEY_LABEL[key][0] + ' · ' + KEY_LABEL[key][1] + ' — ' + position + '번 문항 고르기',
      wide: true,
      body: '<div class="row"><input id="pSearch" class="grow" placeholder="문항 ID나 본문으로 검색"><select id="pDiff"><option value="">모든 난이도</option><option value="easy">쉬움</option><option value="medium">보통</option><option value="hard">어려움</option></select>' +
        '<select id="pDom"><option value="">모든 영역</option>' + Object.keys(domainOptions(key)).map(function (x) { return '<option>' + esc(x) + '</option>'; }).join('') + '</select></div>' +
        '<div class="small muted" style="margin-top:.5rem">승인된 문항만 보입니다. 이미 이 세트에 있는 문항을 고르면 두 문항의 자리가 서로 바뀝니다.</div><div class="cand" id="cand"><p class="muted" style="padding:1rem">불러오는 중…</p></div>'
    });
    var timer;
    var load = function () {
      var q = '?module=' + key + '&domain=' + encodeURIComponent($('pDom').value) + '&difficulty=' + $('pDiff').value + '&search=' + encodeURIComponent($('pSearch').value.trim());
      api('/sets/' + d.set.id + '/candidates' + q).then(function (r) {
        $('cand').innerHTML = r.questions.map(function (c) {
          var tag = c.inModule ? '<span class="pill blue">' + (KEY_LABEL[c.inModule] ? KEY_LABEL[c.inModule][0] + ' · ' + KEY_LABEL[c.inModule][1] : c.inModule) + '</span>' : '';
          var other = c.otherSets ? '<span class="pill warn">다른 세트 ' + c.otherSets + '곳</span>' : '';
          return '<div class="qrow"><div class="sid">' + esc(c.sourceId || c.id) + '</div><div class="mid"><div class="l1"><span class="pill ' + c.difficulty + '">' + (DIFF[c.difficulty] || '') + '</span><span class="muted">' + esc(c.domain) + ' · ' + esc(c.skill) + '</span>' + tag + other + '</div><div class="l2">' + esc(c.snippet) + '</div></div>' +
            '<button class="btn sm primary" data-q="' + esc(c.id) + '">선택</button></div>';
        }).join('') || '<p class="muted" style="padding:1rem">조건에 맞는 문항이 없습니다.</p>';
        $('cand').querySelectorAll('[data-q]').forEach(function (b) {
          b.onclick = function () {
            run(b, function () {
              return api('/sets/' + d.set.id + '/items', { method: 'PUT', body: { module: key, position: position, questionId: b.getAttribute('data-q') } }).then(function (r) {
                S.detail = r; closeModal(); renderSet();
              });
            });
          };
        });
      }).catch(function (e) { $('cand').innerHTML = '<p class="error" style="padding:1rem;color:#b42318">' + esc(e.message) + '</p>'; });
    };
    $('pSearch').oninput = function () { clearTimeout(timer); timer = setTimeout(load, 250); };
    $('pDiff').onchange = load;
    $('pDom').onchange = load;
    $('pSearch').focus();
    load();
    void m;
  }

  function domainOptions(key) {
    var rw = ['Craft and Structure', 'Information and Ideas', 'Standard English Conventions', 'Expression of Ideas'];
    var math = ['Algebra', 'Advanced Math', 'Problem-Solving and Data Analysis', 'Geometry and Trigonometry'];
    var out = {};
    (key.indexOf('rw') === 0 ? rw : math).forEach(function (x) { out[x] = 1; });
    return out;
  }

  // ------------------------------------------------------------ assignments

  function assignTarget(a) {
    return a.targetType === 'student' ? esc(a.studentName) + ' <span class="muted small">(' + esc(a.className) + ')</span>' : esc(a.className) + ' <span class="muted small">전체</span>';
  }

  function renderAssignList() {
    var box = $('assigns');
    if (!box) return;
    if (!S.assignments.length) { box.innerHTML = '<p class="muted small" style="margin:0">아직 배정한 반이 없습니다. 세트를 배포 가능 상태로 바꾼 뒤 “시험 부여”를 눌러 주세요.</p>'; return; }
    box.innerHTML = assignTable(S.assignments, false);
    bindAssignRows(box);
  }

  function assignTable(list, withSet) {
    return '<table class="tbl"><thead><tr>' + (withSet ? '<th>세트</th>' : '') + '<th>대상</th><th>시작</th><th>마감</th><th class="num">응시</th><th class="num">완료</th></tr></thead><tbody>' +
      list.map(function (a) {
        var kindPill = a.kind && a.kind !== 'exam' ? ' <span class="pill blue">' + esc(a.kind === 'drill' ? '드릴' : '연습') + '</span>' : '';
        return '<tr class="click" data-a="' + esc(a.id) + '">' + (withSet ? '<td><b>' + esc(a.setName) + '</b>' + kindPill + '</td>' : '') + '<td>' + assignTarget(a) + '</td><td>' + fmt(a.availableFrom) + '</td><td>' + fmt(a.dueAt) + '</td><td class="num">' + (a.started || 0) + '</td><td class="num">' + (a.completed || 0) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function groupPractice(list) {
    var groups = [];
    var map = {};
    (list || []).forEach(function (a) {
      var key = String(a.setId || '') + '|' + String(a.classId || '');
      if (!map[key]) {
        map[key] = {
          setId: a.setId, classId: a.classId, className: a.className, setName: a.setName,
          kind: a.kind, availableFrom: a.availableFrom, dueAt: a.dueAt,
          students: 0, started: 0, completed: 0, percentSum: 0, percentN: 0
        };
        groups.push(map[key]);
      }
      var g = map[key];
      g.students += 1;
      g.started += a.started || 0;
      g.completed += a.completed || 0;
      if (a.avgPercent != null) { g.percentSum += Number(a.avgPercent); g.percentN += 1; }
    });
    return groups;
  }

  function practiceGroupTable(list) {
    var groups = groupPractice(list);
    if (!groups.length) return '<p class="muted small" style="margin:0">아직 연습 배정이 없습니다.</p>';
    return '<table class="tbl"><thead><tr><th>세트</th><th>대상</th><th>시작</th><th>마감</th><th class="num">완료</th><th class="num">평균 정답률</th></tr></thead><tbody>' +
      groups.map(function (g) {
        var avg = g.percentN ? Math.round(g.percentSum / g.percentN) + '%' : '—';
        var kindPill = ' <span class="pill blue">' + esc(g.kind === 'drill' ? '드릴' : '연습') + '</span>';
        return '<tr class="click" data-set="' + esc(g.setId) + '" data-class="' + esc(g.classId) + '"><td><b>' + esc(g.setName) + '</b>' + kindPill + '</td>' +
          '<td>' + esc(g.className) + ' <span class="muted small">' + g.students + '명</span></td>' +
          '<td>' + fmt(g.availableFrom) + '</td><td>' + fmt(g.dueAt) + '</td>' +
          '<td class="num">' + g.completed + ' / ' + g.students + '</td><td class="num">' + avg + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function bindAssignRows(box) {
    box.querySelectorAll('[data-a]').forEach(function (tr) { tr.onclick = function () { openAssignment(tr.getAttribute('data-a')); }; });
    box.querySelectorAll('[data-set]').forEach(function (tr) {
      tr.onclick = function () { openAssignmentGroup(tr.getAttribute('data-set'), tr.getAttribute('data-class')); };
    });
  }

  function renderAssigned() {
    var main = $('main');
    main.innerHTML = '<div class="toolbar"><div><h2>배정 현황</h2><div class="small muted" style="margin-top:.2rem">연습은 반 단위로 묶여 있습니다. 줄을 누르면 학생별 결과가 열립니다.</div></div></div><div class="card" id="allAssigns"><p class="muted">불러오는 중…</p></div>';
    api('/assignments').then(function (r) {
      var box = $('allAssigns');
      if (!r.assignments.length) { box.innerHTML = '<div class="empty"><b>배정한 시험이 없습니다</b>시험 세트에서 “시험 부여”를 눌러 반이나 학생에게 시험을 내 보세요.</div>'; return; }
      var practice = r.assignments.filter(function (a) { return a.kind && a.kind !== 'exam'; });
      var exams = r.assignments.filter(function (a) { return !a.kind || a.kind === 'exam'; });
      box.innerHTML =
        (practice.length ? '<h3>연습</h3>' + practiceGroupTable(practice) : '') +
        (exams.length ? '<h3' + (practice.length ? ' style="margin-top:1.2rem"' : '') + '>모의고사</h3>' + assignTable(exams, true) : '');
      bindAssignRows(box);
    }).catch(function (e) { $('allAssigns').innerHTML = '<div class="banner bad">' + esc(e.message) + '</div>'; });
  }

  function openAssign() {
    var set = S.detail.set;
    var m = openModal({
      title: '시험 부여 — ' + set.name,
      body: '<label class="f" style="margin-top:.2rem">반</label><select id="aClass" style="width:100%"><option value="">불러오는 중…</option></select>' +
        '<label class="f">대상</label><label class="opt"><input type="radio" name="scope" value="class" checked><b>반 전체</b></label><label class="opt"><input type="radio" name="scope" value="students"><b>학생 선택</b></label>' +
        '<div id="rosterBox" class="hidden" style="margin-top:.6rem"></div>' +
        '<div class="row" style="margin-top:.2rem"><div class="grow"><label class="f">시작</label><input type="datetime-local" id="aFrom" style="width:100%"></div><div class="grow"><label class="f">마감</label><input type="datetime-local" id="aDue" style="width:100%"></div></div>' +
        '<div id="aWarn"></div>' +
        '<p class="small muted">학생은 마감 전까지 언제든 시작할 수 있고, 시작하면 모듈마다 정해진 시간이 서버에서 흘러갑니다. 마감 시각은 한국 시간(KST)으로 안내됩니다.</p>',
      footer: '<button class="btn" data-close>취소</button><button class="btn primary" id="aGo">부여하기</button>'
    });
    m.querySelectorAll('[data-close]').forEach(function (b) { b.onclick = closeModal; });
    var now = new Date();
    $('aFrom').value = toLocalInput(now);
    var due = new Date(now.getTime() + 7 * 86400000); due.setHours(23, 59, 0, 0);
    $('aDue').value = toLocalInput(due);
    var roster = [];
    api('/classes').then(function (r) {
      $('aClass').innerHTML = '<option value="">반을 선택하세요</option>' + r.classes.map(function (c) { return '<option value="' + esc(c.classId) + '" data-name="' + esc(c.className) + '">' + esc(c.className) + '</option>'; }).join('');
    }).catch(function (e) { $('aClass').innerHTML = '<option value="">' + esc(e.message) + '</option>'; });

    var scope = function () { return m.querySelector('input[name=scope]:checked').value; };
    var loadRoster = function () {
      var cid = $('aClass').value;
      $('aWarn').innerHTML = '';
      roster = [];
      $('rosterBox').innerHTML = '';
      if (!cid) return;
      $('rosterBox').classList.toggle('hidden', scope() !== 'students');
      api('/classes/' + encodeURIComponent(cid) + '/roster').then(function (r) {
        roster = r.students;
        $('rosterBox').innerHTML = '<div class="roster">' + r.students.map(function (s) {
          return '<label><input type="checkbox" value="' + esc(s.studentId) + '"> ' + esc(s.name) + '</label>';
        }).join('') + '</div>';
        checkOverlap();
      }).catch(function (e) { $('rosterBox').innerHTML = '<div class="banner bad small">' + esc(e.message) + '</div>'; });
      checkOverlap();
    };
    var selected = function () {
      return Array.prototype.map.call($('rosterBox').querySelectorAll('input:checked'), function (i) { return i.value; });
    };
    var checkOverlap = function () {
      var cid = $('aClass').value;
      if (!cid) return;
      var ids = scope() === 'students' ? selected() : [];
      var body = ids.length ? { studentIds: ids } : { classId: cid };
      api('/sets/' + set.id + '/overlap', { method: 'POST', body: body }).then(function (r) {
        var hit = r.overlap.filter(function (x) { return x.seen > 0; });
        if (!hit.length) { $('aWarn').innerHTML = ''; return; }
        var names = {};
        roster.forEach(function (s) { names[s.studentId] = s.name; });
        $('aWarn').innerHTML = '<div class="banner warn small"><b>이미 풀어 본 문항이 있는 학생이 ' + hit.length + '명 있습니다.</b><br>' +
          hit.slice(0, 6).map(function (x) { return esc(names[x.studentId] || x.studentId) + ' ' + x.seen + '문항'; }).join(', ') + (hit.length > 6 ? ' 외' : '') + '</div>';
      }).catch(function () { /* the warning is optional */ });
    };
    $('aClass').onchange = loadRoster;
    m.querySelectorAll('input[name=scope]').forEach(function (r) {
      r.onchange = function () { $('rosterBox').classList.toggle('hidden', scope() !== 'students'); checkOverlap(); };
    });
    $('rosterBox').onchange = checkOverlap;
    $('aGo').onclick = function () {
      var cid = $('aClass').value;
      if (!cid) { toast('반을 선택해 주세요.'); return; }
      var ids = scope() === 'students' ? selected() : [];
      if (scope() === 'students' && !ids.length) { toast('학생을 한 명 이상 선택해 주세요.'); return; }
      if (!$('aFrom').value || !$('aDue').value) { toast('시작과 마감 시각을 입력해 주세요.'); return; }
      run($('aGo'), function () {
        return api('/sets/' + set.id + '/assign', {
          method: 'POST',
          body: { classId: cid, studentIds: ids, availableFrom: new Date($('aFrom').value).toISOString(), dueAt: new Date($('aDue').value).toISOString() }
        }).then(function () {
          closeModal();
          toast('시험을 부여했습니다. 학생 홈 화면에 “SAT 모의고사” 카드가 나타납니다.');
          return openSet(set.id);
        });
      });
    };
  }

  function paintAssignmentDetail(m, d, opts) {
    opts = opts || {};
    var a = d.assignment;
    var practice = a.kind && a.kind !== 'exam';
    var pill = function (st) { return st === 'completed' ? '<span class="pill ok">완료</span>' : st === 'in_progress' ? '<span class="pill blue">진행 중</span>' : '<span class="pill">시작 전</span>'; };
    var rows = d.students.map(function (s) {
      var acts = '';
      if (s.status === 'completed') acts += '<button class="btn sm" data-res="' + esc(s.sessionId) + '">결과 보기</button> ';
      if (s.sessionId) acts += '<button class="btn sm danger" data-del-sess="' + esc(s.sessionId) + '">응시 삭제</button>';
      var score = s.percent != null ? s.percent + '%' : (s.total != null ? '<b>' + s.total + '</b>' : '—');
      var rw = s.rw != null ? (practice ? s.rw + '%' : s.rw) : '—';
      var math = s.math != null ? (practice ? s.math + '%' : s.math) : '—';
      return '<tr><td><b>' + esc(s.name) + '</b></td><td>' + pill(s.status) + '</td><td class="num">' + score + '</td>' +
        '<td class="num">' + rw + '</td><td class="num">' + math + '</td><td>' + fmt(s.completedAt || s.startedAt) + '</td>' +
        '<td>' + acts + '</td></tr>';
    }).join('');
    var done = d.students.filter(function (s) { return s.status === 'completed'; });
    var avg = null;
    if (done.length) {
      avg = practice
        ? Math.round(done.reduce(function (t, s) { return t + (s.percent || 0); }, 0) / done.length) + '%'
        : Math.round(done.reduce(function (t, s) { return t + (s.total || 0); }, 0) / done.length);
    }
    var target = opts.group
      ? esc(a.className) + ' <span class="muted small">' + d.students.length + '명</span>'
      : assignTarget(a);
    m.querySelector('.body').innerHTML =
      '<div class="row" style="margin-bottom:.6rem"><div><b style="font-size:1.05rem">' + esc(a.setName) + '</b><div class="small muted">' + target + ' · ' + fmt(a.availableFrom) + ' ~ ' + fmt(a.dueAt) + '</div></div><span class="grow"></span>' +
      '<span class="pill blue">완료 ' + done.length + ' / ' + d.students.length + '</span>' + (avg != null ? '<span class="pill ok">평균 ' + avg + '</span>' : '') +
      '<button class="btn danger sm" id="rmAssign">배정 취소</button></div>' +
      '<div class="small muted" style="margin-bottom:.4rem">' + (practice
        ? '연습 점수는 정답률입니다. 모의고사 400–1600 환산 점수가 아닙니다. 응시 삭제는 점수·답안·복습까지 지우고 학생이 다시 볼 수 있게 합니다.'
        : '점수는 College Board 환산표가 공개되지 않아 추정한 값입니다. 응시 삭제는 점수·답안·복습까지 지우고 학생이 다시 볼 수 있게 합니다.') + '</div>' +
      '<table class="tbl"><thead><tr><th>학생</th><th>상태</th><th class="num">' + (practice ? '정답률' : '총점') + '</th><th class="num">R&amp;W</th><th class="num">Math</th><th>최근</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>';
    m.querySelectorAll('[data-res]').forEach(function (b) {
      b.onclick = function () { openResult(b.getAttribute('data-res'), opts.back || a.id); };
    });
    m.querySelectorAll('[data-del-sess]').forEach(function (b) {
      b.onclick = function () {
        if (!confirm('이 응시 기록을 삭제할까요? 점수·답안·복습이 지워지고, 학생은 다시 응시할 수 있습니다.')) return;
        run(b, function () {
          return api('/sessions/' + encodeURIComponent(b.getAttribute('data-del-sess')), { method: 'DELETE' }).then(function () {
            toast('응시 기록을 삭제했습니다.');
            if (opts.group) openAssignmentGroup(a.setId, a.classId);
            else openAssignment(a.id);
          });
        });
      };
    });
    $('rmAssign').onclick = function () {
      if (!confirm(opts.group ? '이 반의 연습 배정을 모두 취소할까요? 학생 화면에서 사라집니다. 이미 응시한 기록은 남습니다.' : '이 배정을 취소할까요? 학생 화면에서 사라집니다. 이미 응시한 기록은 남습니다.')) return;
      run(this, function () {
        var req = opts.group
          ? api('/assignments/group/' + encodeURIComponent(a.setId) + '?classId=' + encodeURIComponent(a.classId), { method: 'DELETE' })
          : api('/assignments/' + encodeURIComponent(a.id), { method: 'DELETE' });
        return req.then(function () {
          closeModal(); toast('배정을 취소했습니다.');
          if (S.view === 'set') return openSet(S.detail.set.id);
          render();
        });
      });
    };
  }

  function openAssignment(id) {
    var m = openModal({ title: '학생별 진행 상황', wide: true, body: '<p class="muted">불러오는 중…</p>' });
    api('/assignments/' + encodeURIComponent(id)).then(function (d) {
      paintAssignmentDetail(m, d, { back: id });
    }).catch(function (e) { m.querySelector('.body').innerHTML = '<div class="banner bad">' + esc(e.message) + '</div>'; });
  }

  function openAssignmentGroup(setId, classId) {
    var m = openModal({ title: '학생별 진행 상황', wide: true, body: '<p class="muted">불러오는 중…</p>' });
    api('/assignments/group/' + encodeURIComponent(setId) + '?classId=' + encodeURIComponent(classId)).then(function (d) {
      paintAssignmentDetail(m, d, { group: true, back: { setId: setId, classId: classId } });
    }).catch(function (e) { m.querySelector('.body').innerHTML = '<div class="banner bad">' + esc(e.message) + '</div>'; });
  }

  function openResult(sessionId, backId) {
    var m = openModal({
      title: '응시 결과',
      wide: true,
      body: '<p class="muted">불러오는 중…</p>',
      footer: (backId ? '<button class="btn" id="resBack">← 학생 목록</button>' : '') +
        '<span class="grow"></span><button class="btn danger" id="resDel">응시 기록 삭제</button>'
    });
    if (backId) $('resBack').onclick = function () {
      if (backId && backId.setId) openAssignmentGroup(backId.setId, backId.classId);
      else openAssignment(backId);
    };
    if ($('resDel')) {
      $('resDel').onclick = function () {
        if (!confirm('이 응시 기록을 삭제할까요? 점수·답안·복습이 지워지고, 학생은 다시 응시할 수 있습니다.')) return;
        run($('resDel'), function () {
          return api('/sessions/' + encodeURIComponent(sessionId), { method: 'DELETE' }).then(function () {
            toast('응시 기록을 삭제했습니다.');
            if (backId && backId.setId) openAssignmentGroup(backId.setId, backId.classId);
            else if (backId) openAssignment(backId);
            else { closeModal(); if (S.view === 'stats') renderStats(); }
          });
        });
      };
    }
    api('/sessions/' + encodeURIComponent(sessionId) + '/result').then(function (d) {
      var r = d.result;
      if (!r) { m.querySelector('.body').innerHTML = '<p class="muted">아직 끝내지 않은 응시입니다. 아래에서 응시 기록을 삭제할 수 있습니다.</p>'; return; }
      var sum = r.summary || {};
      var route = function (x) { return x === 'hard' ? '상위 난이도' : '표준 난이도'; };
      var domains = (sum.domains || []).slice().sort(function (a, b) { return a.section === b.section ? a.domain.localeCompare(b.domain) : (a.section === 'rw' ? -1 : 1); });
      var bars = domains.map(function (x) {
        var p = x.total ? Math.round(x.correct / x.total * 100) : 0;
        return '<div class="brow"><div>' + esc(x.domain) + ' <span class="muted">(' + (x.section === 'rw' ? 'R&amp;W' : 'Math') + ')</span></div><div class="btrack"><span class="' + (p < 60 ? 'low' : '') + '" style="width:' + p + '%"></span></div><div style="text-align:right"><b>' + x.correct + '/' + x.total + '</b></div></div>';
      }).join('');
      var by = {};
      r.questions.forEach(function (q) { (by[q.step] = by[q.step] || []).push(q); });
      var maps = ['rw1', 'rw2', 'm1', 'm2'].filter(function (s) { return by[s]; }).map(function (s) {
        return '<div class="small" style="font-weight:700;margin-top:.5rem">' + esc(by[s][0].moduleTitle) + '</div><div class="chips">' + by[s].map(function (q) {
          return '<span class="chip ' + (!q.answered ? 'skip' : q.correct ? 'ok' : 'no') + '" title="' + esc(q.sourceId + ' · ' + q.domain + ' · ' + q.skill + ' · ' + Math.round(q.timeMs / 1000) + '초') + '">' + q.position + '</span>';
        }).join('') + '</div>';
      }).join('');
      m.querySelector('header h3').textContent = '응시 결과 — ' + d.session.studentName;
      var scope = sum.scope || (sum.rw && sum.math ? 'full' : sum.rw ? 'rw' : sum.math ? 'math' : 'full');
      var practice = (sum.kind && sum.kind !== 'exam') || sum.scaled === false;
      var asked = sum.asked || ((sum.rw ? sum.rw.total : 0) + (sum.math ? sum.math.total : 0));
      var correctN = sum.correct != null ? sum.correct : ((sum.rw ? sum.rw.correct : 0) + (sum.math ? sum.math.correct : 0));
      var scaleHint = practice ? '원점수 (400–1600 환산 없음)' : (scope === 'full' ? '400–1600' : '200–800 (섹션 전용)');
      var mainScore = practice ? (sum.percent != null ? sum.percent + '%' : '—') : (sum.total != null ? sum.total : '—');
      var rwScore = sum.rw ? (practice ? (sum.rw.percent != null ? sum.rw.percent + '%' : sum.rw.correct + '/' + sum.rw.total) : sum.rw.scaled) : '—';
      var mathScore = sum.math ? (practice ? (sum.math.percent != null ? sum.math.percent + '%' : sum.math.correct + '/' + sum.math.total) : sum.math.scaled) : '—';
      m.querySelector('.body').innerHTML =
        (scope !== 'full' ? '<div class="banner info small" style="margin-bottom:.8rem">이 응시는 <b>' + esc(SCOPE_LABEL[scope] || scope) + '</b> 세트입니다.</div>' : '') +
        (practice ? '<div class="banner info small" style="margin-bottom:.8rem">일일 연습/드릴입니다. 정식 모의고사 환산 점수가 아닙니다.</div>' : '') +
        '<div class="scores"><div class="sc main"><div class="l">' + (practice ? '정답률' : '총점 (추정)') + '</div><div class="v">' + mainScore + '</div><div class="s">' + scaleHint + (asked ? ' · 정답 ' + correctN + '/' + asked : '') + '</div></div>' +
        (sum.rw || (!practice && scope !== 'math') ? '<div class="sc"><div class="l">Reading &amp; Writing</div><div class="v">' + rwScore + '</div><div class="s">' + (sum.rw ? sum.rw.correct + '/' + sum.rw.total + ' 정답' + (practice || !sum.rw.route ? '' : ' · 모듈 2 ' + route(sum.rw.route)) : '') + '</div></div>' : '') +
        (sum.math || (!practice && scope !== 'rw') ? '<div class="sc"><div class="l">Math</div><div class="v">' + mathScore + '</div><div class="s">' + (sum.math ? sum.math.correct + '/' + sum.math.total + ' 정답' + (practice || !sum.math.route ? '' : ' · 모듈 2 ' + route(sum.math.route)) : '') + '</div></div>' : '') +
        '</div>' +
        '<h3 style="margin-top:1rem">영역별 정답률</h3>' + bars +
        '<h3 style="margin-top:1.2rem">문항별 결과 <span class="small muted" style="font-weight:400">(초록 정답 · 빨강 오답 · 회색 무응답, 마우스를 올리면 문항 정보)</span></h3>' + maps +
        '<div class="small muted">풀이에 쓴 시간 약 ' + Math.max(1, Math.round((sum.timeMs || 0) / 60000)) + '분</div>';
    }).catch(function (e) { m.querySelector('.body').innerHTML = '<div class="banner bad">' + esc(e.message) + '</div>'; });
  }

  // ---------------------------------------------------------------- statistics

  function renderStats() {
    var main = $('main');
    main.innerHTML = '<p class="muted">통계를 불러오는 중…</p>';
    var q = [];
    if (S.statsFilter.setId) q.push('setId=' + encodeURIComponent(S.statsFilter.setId));
    if (S.statsFilter.classId) q.push('classId=' + encodeURIComponent(S.statsFilter.classId));
    api('/stats/overview' + (q.length ? '?' + q.join('&') : '')).then(function (d) {
      if (S.view !== 'stats') return;
      S.stats = d;
      drawStats(d);
    }).catch(function (e) { main.innerHTML = '<div class="banner bad">' + esc(e.message) + '</div>'; });
  }

  function rateClass(p) { return p < 50 ? 'bad' : p < 70 ? 'mid' : 'good'; }

  function skillBars(list, limit) {
    if (!list.length) return '<div class="empty">아직 채점된 응시가 없습니다.</div>';
    return list.slice(0, limit).map(function (k) {
      return '<div class="sk"><div class="n" title="' + esc(k.domain) + '">' + esc(k.skill) + ' <small>' + (k.section === 'rw' ? 'R&amp;W' : 'Math') + ' · ' + k.attempts + '문항</small></div>' +
        '<div class="btrack"><span class="' + rateClass(k.correctRate) + '" style="width:' + k.correctRate + '%"></span></div><div style="text-align:right"><b>' + k.correctRate + '%</b></div></div>';
    }).join('');
  }

  function drawStats(d) {
    var c = d.counts, sc = d.scores, f = d.filters || { classes: [], sets: [] };
    var sel = S.statsFilter;
    var opts = function (list, key, name, cur, all) {
      return '<option value="">' + all + '</option>' + list.map(function (x) {
        return '<option value="' + esc(x[key]) + '"' + (String(x[key]) === String(cur) ? ' selected' : '') + '>' + esc(x[name]) + '</option>';
      }).join('');
    };
    var head = '<div class="row"><h2 class="grow">응시 통계</h2><button class="btn" id="stRefresh">새로고침</button></div>' +
      '<div class="filters"><select id="stSet">' + opts(f.sets, 'id', 'name', sel.setId, '모든 시험 세트') + '</select>' +
      '<select id="stClass">' + opts(f.classes, 'classId', 'className', sel.classId, '모든 반') + '</select>' +
      '<span class="small muted">교사 미리보기 응시는 통계에 포함되지 않습니다. 점수는 추정치입니다.</span></div>';
    if (!c.sessions) {
      $('main').innerHTML = head + '<div class="panel empty" style="margin-top:1rem">아직 응시 기록이 없습니다. 학생이 시험을 시작하면 여기에 통계가 채워집니다.</div>';
      bindStatsFilters();
      return;
    }
    var has = sc.avg != null;
    var kpi = function (cls, l, v, s) { return '<div class="kpi ' + cls + '"><div class="l">' + l + '</div><div class="v">' + v + '</div><div class="s">' + (s || '&nbsp;') + '</div></div>'; };
    var partPct = c.sessions ? Math.round(c.completed / c.sessions * 100) : 0;
    var kpis = '<div class="kpis">' +
      kpi('navy', '평균 총점', has ? sc.avg : '—', has ? '중앙값 ' + sc.median : '완료된 응시 없음') +
      kpi('', '응시 완료', c.completed + '<span style="font-size:1rem;color:var(--muted)"> / ' + c.sessions + '</span>', partPct + '% · 응시 중 ' + c.inProgress + '명 · 학생 ' + c.students + '명') +
      kpi('', '최고 / 최저', has ? sc.max + ' / ' + sc.min : '—', '') +
      kpi('', 'R&amp;W 평균', has ? sc.avgRw : '—', has && d.routes.rwHardPct != null ? '상위 모듈 2 ' + d.routes.rwHardPct + '%' : '') +
      kpi('', 'Math 평균', has ? sc.avgMath : '—', has && d.routes.mathHardPct != null ? '상위 모듈 2 ' + d.routes.mathHardPct + '%' : '') +
      kpi('', '평균 풀이 시간', has ? (d.time.avgRwMin + d.time.avgMathMin) + '분' : '—', has ? 'R&amp;W ' + d.time.avgRwMin + '분 · Math ' + d.time.avgMathMin + '분' : '') +
      kpi('', '오답 복습 완료', d.review.total ? d.review.pct + '%' : '—', d.review.total ? d.review.done + ' / ' + d.review.total + '문항' : '복습할 오답 없음') +
      '</div>';
    var maxN = Math.max.apply(null, sc.distribution.map(function (b) { return b.n; }).concat([1]));
    var hist = '<div class="hist">' + sc.distribution.map(function (b) {
      return '<div class="col"><div class="bar' + (b.n ? '' : ' zero') + '" style="height:' + (b.n ? Math.max(4, Math.round(b.n / maxN * 100)) : 2) + '%">' + (b.n ? '<b>' + b.n + '</b>' : '') + '</div><div class="lab">' + b.from + '</div></div>';
    }).join('') + '</div>';
    var weak = d.skills.filter(function (k) { return k.attempts >= 1; });
    var grids = '<div class="grid2"><div class="panel"><h3>총점 분포 <span class="small muted" style="font-weight:400">(100점 구간)</span></h3>' + (has ? hist : '<div class="empty">완료된 응시가 없습니다.</div>') + '</div>' +
      '<div class="panel"><h3>취약 유형 <span class="small muted" style="font-weight:400">(정답률 낮은 순)</span></h3>' + skillBars(weak, 9) + '</div></div>';
    var hard = '<div class="panel"><h3>가장 많이 틀린 문항</h3>' + (d.hardest.length ? '<table class="tbl"><thead><tr><th>문항</th><th>유형</th><th>난이도</th><th class="num">응시</th><th class="num">오답률</th><th>가장 많은 오답</th><th class="num">평균 시간</th></tr></thead><tbody>' +
      d.hardest.slice(0, 15).map(function (h) {
        return '<tr><td><b style="font-family:ui-monospace,monospace">' + esc(h.sourceId) + '</b><div class="small muted" style="max-width:380px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(h.snippet) + '</div></td>' +
          '<td>' + esc(h.skill) + '<div class="small muted">' + (h.section === 'rw' ? 'R&amp;W' : 'Math') + '</div></td><td><span class="pill ' + esc(h.difficulty) + '">' + esc(DIFF[h.difficulty] || h.difficulty) + '</span></td>' +
          '<td class="num">' + h.attempts + '</td><td class="num"><b style="color:' + (h.wrongRate >= 60 ? 'var(--bad)' : 'inherit') + '">' + h.wrongRate + '%</b></td>' +
          '<td>' + (h.topWrong ? esc(h.topWrong.answer) + ' <span class="small muted">(' + h.topWrong.n + '명)</span>' : '—') + (h.blank ? ' <span class="small muted">· 무응답 ' + h.blank + '</span>' : '') + '</td><td class="num">' + h.avgSec + '초</td></tr>';
      }).join('') + '</tbody></table>' : '<div class="empty">아직 데이터가 없습니다.</div>') + '</div>';
    var st = '<div class="panel" style="margin-top:1rem"><h3>학생별 현황 <span class="small muted" style="font-weight:400">(이름을 누르면 상세 · 복습 관리)</span></h3><table class="tbl"><thead><tr><th>학생</th><th>반</th><th>시험</th><th>상태</th><th class="num">총점</th><th class="num">정답</th><th class="num">오답</th><th class="num">R&amp;W</th><th class="num">Math</th><th>일시</th><th class="num">오답 복습</th></tr></thead><tbody>' +
      d.students.map(function (s) {
        var pill = s.status === 'completed' ? '<span class="pill ok">완료</span>' : '<span class="pill warn">응시 중</span>';
        var scopeTag = s.scope && s.scope !== 'full' ? ' <span class="pill">' + esc(s.scope === 'rw' ? 'R&W' : 'Math') + '</span>' : '';
        return '<tr class="click" data-st="' + esc(s.studentId) + '"><td><b>' + esc(s.name) + '</b></td><td>' + esc(s.className || '') + '</td><td>' + esc(s.setName) + scopeTag + '</td><td>' + pill + '</td>' +
          '<td class="num"><b>' + (s.total != null ? s.total : '—') + '</b></td>' +
          '<td class="num">' + (s.correct != null ? s.correct : '—') + '</td><td class="num">' + (s.wrong != null ? s.wrong : '—') + '</td>' +
          '<td class="num">' + (s.rw != null ? s.rw : '—') + '</td><td class="num">' + (s.math != null ? s.math : '—') + '</td>' +
          '<td>' + fmt(s.completedAt || s.startedAt) + '</td><td class="num">' + (s.reviewTotal ? s.reviewDone + ' / ' + s.reviewTotal : '—') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    $('main').innerHTML = head + kpis + grids + hard + st;
    bindStatsFilters();
    document.querySelectorAll('tr[data-st]').forEach(function (r) { r.onclick = function () { openStudentStats(r.getAttribute('data-st')); }; });
  }

  function bindStatsFilters() {
    var go = function () { S.statsFilter = { setId: $('stSet').value, classId: $('stClass').value }; renderStats(); };
    $('stSet').onchange = go;
    $('stClass').onchange = go;
    $('stRefresh').onclick = renderStats;
  }

  function trendSvg(sessions) {
    var pts = sessions.filter(function (s) { return s.total != null; }).slice().reverse();
    if (pts.length < 1) return '<div class="empty">완료된 응시가 없습니다.</div>';
    var W = 760, H = 190, L = 44, R = 18, T = 26, B = 34;
    var x = function (i) { return pts.length === 1 ? (L + W - R) / 2 : L + i * (W - L - R) / (pts.length - 1); };
    var y = function (v) { return T + (1600 - v) / 1200 * (H - T - B); };
    var grid = [400, 800, 1200, 1600].map(function (v) {
      return '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="#e4ebf5"/><text x="' + (L - 8) + '" y="' + (y(v) + 4) + '" text-anchor="end" font-size="11" fill="#5d6b82">' + v + '</text>';
    }).join('');
    var line = pts.map(function (p, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.total).toFixed(1); }).join(' ');
    var dots = pts.map(function (p, i) {
      return '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(p.total).toFixed(1) + '" r="5" fill="#0a58ca" stroke="#fff" stroke-width="2"><title>' + esc(p.setName) + ' · ' + p.total + '</title></circle>' +
        '<text x="' + x(i).toFixed(1) + '" y="' + (y(p.total) - 10).toFixed(1) + '" text-anchor="middle" font-size="11.5" font-weight="700" fill="#14213a">' + p.total + '</text>' +
        '<text x="' + x(i).toFixed(1) + '" y="' + (H - 12) + '" text-anchor="middle" font-size="10.5" fill="#5d6b82">' + esc(new Date(p.completedAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' })) + '</text>';
    }).join('');
    return '<svg class="trend" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="점수 추이">' + grid + (pts.length > 1 ? '<path d="' + line + '" fill="none" stroke="#0a58ca" stroke-width="2.5"/>' : '') + dots + '</svg>';
  }

  function reviewStatusPill(st) {
    if (st === 'done') return '<span class="pill ok">완료</span>';
    if (st === 'verify') return '<span class="pill blue">새 문항</span>';
    if (st === 'blind_started') return '<span class="pill warn">재시도 중</span>';
    return '<span class="pill">미시작</span>';
  }

  function openStudentStats(studentId) {
    var m = openModal({
      title: '학생 통계',
      wide: true,
      body: '<p class="muted">불러오는 중…</p>',
      footer: '<button class="btn" data-close>닫기</button><span class="grow"></span><button class="btn danger" id="delAllSess">이 학생 응시 전부 삭제</button>'
    });
    m.querySelectorAll('[data-close]').forEach(function (b) { b.onclick = closeModal; });
    var qsParts = [];
    if (S.statsFilter.classId) qsParts.push('classId=' + encodeURIComponent(S.statsFilter.classId));
    if (S.statsFilter.setId) qsParts.push('setId=' + encodeURIComponent(S.statsFilter.setId));
    var qs = qsParts.length ? '?' + qsParts.join('&') : '';
    function paint(d) {
      m.querySelector('header h3').textContent = d.student.name + (d.student.className ? ' · ' + d.student.className : '');
      var rows = d.sessions.map(function (s) {
        var scopeTag = s.scope && s.scope !== 'full' ? ' <span class="pill">' + esc(s.scope === 'rw' ? 'R&W' : 'Math') + '</span>' : '';
        return '<tr><td>' + esc(s.setName) + scopeTag + '</td><td>' + (s.status === 'completed' ? '<span class="pill ok">완료</span>' : '<span class="pill warn">응시 중</span>') + '</td>' +
          '<td class="num"><b>' + (s.total != null ? s.total : '—') + '</b></td>' +
          '<td class="num">' + (s.correct != null ? s.correct : '—') + '</td><td class="num">' + (s.wrong != null ? s.wrong : '—') + '</td><td class="num">' + (s.blank != null ? s.blank : '—') + '</td>' +
          '<td class="num">' + (s.rw != null ? s.rw : '—') + '</td><td class="num">' + (s.math != null ? s.math : '—') + '</td>' +
          '<td class="num">' + (s.reviewTotal ? s.reviewDone + '/' + s.reviewTotal : '—') + '</td>' +
          '<td>' + fmt(s.completedAt || s.startedAt) + '</td>' +
          '<td>' + (s.status === 'completed' ? '<button class="btn sm" data-res="' + esc(s.sessionId) + '">결과</button> ' : '') +
          '<button class="btn sm danger" data-del-sess="' + esc(s.sessionId) + '">응시 삭제</button>' +
          (s.reviewTotal ? ' <button class="btn sm danger" data-clr-sess="' + esc(s.sessionId) + '" title="이 응시의 복습 과제 전부 삭제">복습만</button>' : '') +
          '</td></tr>';
      }).join('');
      var rv = d.review;
      var open = (rv.openBySkill || []).slice(0, 6).map(function (k) {
        return '<div class="sk"><div class="n">' + esc(k.skill) + ' <small>' + (k.section === 'rw' ? 'R&amp;W' : 'Math') + '</small></div><div></div><div style="text-align:right"><b>' + k.open + '</b></div></div>';
      }).join('');
      var noteRows = (rv.notes || []).map(function (n) {
        return '<tr><td>' + reviewStatusPill(n.status) + '</td><td>' + esc(n.setName) + '</td>' +
          '<td>' + esc((n.section === 'rw' ? 'R&W' : 'Math') + ' · Q' + n.position) + '<div class="small muted">' + esc(n.skill) + '</div></td>' +
          '<td><span class="small muted" style="font-family:ui-monospace,monospace">' + esc(n.sourceId || '') + '</span><div class="small muted" style="max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(n.snippet) + '</div></td>' +
          '<td><button class="btn sm danger" data-del-note="' + esc(n.id) + '">삭제</button></td></tr>';
      }).join('');
      m.querySelector('.body').innerHTML =
        '<h3>점수 추이</h3>' + trendSvg(d.sessions) +
        '<div class="grid2" style="margin:.4rem 0"><div><h3>취약 유형</h3>' + skillBars(d.skills.filter(function (k) { return k.attempts >= 1; }), 7) + '</div>' +
        '<div><h3>오답 복습 <span class="small muted" style="font-weight:400">' + (rv.total ? rv.done + ' / ' + rv.total + ' 완료' : '') + '</span></h3>' +
        (rv.total ? '<div class="btrack" style="margin:.2rem 0 .8rem"><span style="width:' + Math.round(rv.done / rv.total * 100) + '%"></span></div>' + (open ? '<div class="small muted">남은 문항 (유형별)</div>' + open : '<div class="small" style="color:var(--ok);font-weight:700">모두 복습 완료</div>') : '<div class="empty">복습할 오답이 없습니다.</div>') + '</div></div>' +
        '<h3 style="margin-top:1rem">응시 기록 <span class="small muted" style="font-weight:400">테스트 기록은 「응시 삭제」로 지울 수 있습니다</span></h3><table class="tbl"><thead><tr><th>시험</th><th>상태</th><th class="num">총점</th><th class="num">정답</th><th class="num">오답</th><th class="num">무응답</th><th class="num">R&amp;W</th><th class="num">Math</th><th class="num">복습</th><th>일시</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<h3 style="margin-top:1.2rem">복습 과제 목록 <span class="small muted" style="font-weight:400">삭제하면 학생 복습 목록에서 사라집니다</span></h3>' +
        (noteRows ? '<table class="tbl"><thead><tr><th>상태</th><th>시험</th><th>문항</th><th>내용</th><th></th></tr></thead><tbody>' + noteRows + '</tbody></table>' : '<div class="empty">복습 과제가 없습니다.</div>');
      m.querySelectorAll('[data-res]').forEach(function (b) { b.onclick = function () { openResult(b.getAttribute('data-res')); }; });
      m.querySelectorAll('[data-del-sess]').forEach(function (b) {
        b.onclick = function () {
          if (!confirm('이 응시 기록을 삭제할까요? 점수·답안·복습이 지워지고, 학생은 다시 응시할 수 있습니다.')) return;
          run(b, function () {
            return api('/sessions/' + encodeURIComponent(b.getAttribute('data-del-sess')), { method: 'DELETE' }).then(function () {
              toast('응시 기록을 삭제했습니다.');
              return api('/stats/students/' + encodeURIComponent(studentId) + qs).then(function (next) {
                if (!next.sessions || !next.sessions.length) { closeModal(); renderStats(); return; }
                paint(next);
              }).catch(function () { closeModal(); renderStats(); });
            });
          });
        };
      });
      m.querySelectorAll('[data-del-note]').forEach(function (b) {
        b.onclick = function () {
          if (!confirm('이 복습 과제를 삭제할까요? 학생 화면에서 사라집니다.')) return;
          run(b, function () {
            return api('/review/notes/' + encodeURIComponent(b.getAttribute('data-del-note')), { method: 'DELETE' }).then(function () {
              toast('복습 과제를 삭제했습니다.');
              return api('/stats/students/' + encodeURIComponent(studentId) + qs).then(paint);
            });
          });
        };
      });
      m.querySelectorAll('[data-clr-sess]').forEach(function (b) {
        b.onclick = function () {
          if (!confirm('이 응시에서 생긴 복습 과제를 모두 삭제할까요?')) return;
          run(b, function () {
            return api('/sessions/' + encodeURIComponent(b.getAttribute('data-clr-sess')) + '/reviews', { method: 'DELETE' }).then(function (r) {
              toast('복습 ' + (r.deleted || 0) + '건을 삭제했습니다.');
              return api('/stats/students/' + encodeURIComponent(studentId) + qs).then(paint);
            });
          });
        };
      });
    }
    if ($('delAllSess')) {
      $('delAllSess').onclick = function () {
        if (!confirm('이 학생의 응시 기록을 모두 삭제할까요? (현재 필터: 반/시험)\n점수·답안·복습이 전부 지워집니다.')) return;
        run($('delAllSess'), function () {
          return api('/stats/students/' + encodeURIComponent(studentId) + '/sessions' + qs, { method: 'DELETE' }).then(function (r) {
            toast('응시 ' + (r.deleted || 0) + '건을 삭제했습니다.');
            closeModal();
            renderStats();
          });
        });
      };
    }
    api('/stats/students/' + encodeURIComponent(studentId) + qs).then(paint)
      .catch(function (e) { m.querySelector('.body').innerHTML = '<div class="banner bad">' + esc(e.message) + '</div>'; });
  }

  var BAND_LABEL = { easy: '쉬움', medium: '보통', hard: '어려움', mixed: '혼합' };

  function paintTeacherReport(report, classId, studentId) {
    var p = (report && report.payload) || {};
    var snap = p.snapshot || {};
    var move = p.movement || {};
    var period = (p.period && p.period.label) || '';
    var chips = function (list, cls) {
      return (list || []).map(function (s) {
        var tail = s.previousPercent != null ? ' ' + s.previousPercent + '%→' + s.percent + '%' : '';
        return '<span class="pill ' + cls + '">' + esc(s.skill) + esc(tail) + '</span>';
      }).join(' ');
    };
    var weak = (p.weaknesses || []).map(function (w) {
      return '<div style="border-top:1px solid var(--line);padding:.75rem 0">' +
        '<div class="row"><b>' + esc(w.skill) + '</b>' +
        (w.fresh ? ' <span class="pill warn">이번 기간에 새로 약해짐</span>' : '') +
        '<span class="pill">' + (w.section === 'math' ? 'Math' : 'R&amp;W') + '</span></div>' +
        '<p class="small muted" style="margin:.25rem 0 .4rem">' + esc(w.evidenceKo || '') + '</p>' +
        '<p style="margin:.2rem 0"><b>왜 약한지</b> ' + esc(w.diagnosisKo || w.diagnosis || '') + '</p>' +
        '<p style="margin:.2rem 0"><b>다음 수업에서</b> ' + esc(w.howToPracticeKo || w.howToPractice || '') + '</p>' +
        '<p style="margin:.2rem 0"><b>집에서 할 일</b> ' + esc(w.extraStudyKo || w.howToStudy || '') + '</p></div>';
    }).join('');
    var plan = (p.practicePlan || []).map(function (step, i) {
      return '<li><b>' + (i + 1) + '. ' + esc(step.titleKo || '') + '</b> · ' + (step.minutes || '') + '분<br>' + esc(step.whatKo || '') + '</li>';
    }).join('');
    var stats = snap.asked
      ? snap.asked + '문항 · 정답률 ' + (snap.percent == null ? '—' : snap.percent + '%') +
        (snap.medianSec != null ? ' · 한 문항에 보통 ' + snap.medianSec + '초' : '') +
        ' · 2분 넘김 ' + (snap.slowItems || 0) + ' · 25초 안에 틀림 ' + (snap.rushedWrong || 0) +
        (snap.reviewOpen ? ' · 오답노트 ' + snap.reviewOpen + '개 남음' : '') +
        (snap.capped ? ' · 최근 4000문항만 봄' : '')
      : '이 기간에 끝낸 연습이 없습니다.';
    $('pRepOut').innerHTML =
      '<div class="banner info"><b>' + esc(p.headlineKo || p.headline || '') + '</b>' +
      '<div class="small">' + esc(period) + ' · ' + (report.source === 'ai' ? 'AI가 문장을 다듬음' : '풀이 기록으로 작성') +
      ' · ' + esc(fmt(report.createdAt)) + '</div></div>' +
      '<p class="small">' + esc(p.teacherSummaryKo || '') + '</p>' +
      '<p class="small muted">' + stats + '</p>' +
      (move.overcome && move.overcome.length ? '<p class="small"><b>나아진 유형</b> ' + chips(move.overcome, 'ok') + '</p>' : '') +
      (move.improved && move.improved.length ? '<p class="small"><b>조금 나아지는 중</b> ' + chips(move.improved, 'blue') + '</p>' : '') +
      (weak || '<p class="muted small">이 기간에 크게 약한 유형은 없습니다.</p>') +
      (plan ? '<h3 style="margin-top:.4rem">다음 연습 순서</h3><ol class="small" style="margin:.3rem 0 .8rem;padding-left:1.2rem">' + plan + '</ol>' : '') +
      (p.repeated && p.repeated.length ? '<p class="small muted">같은 문항을 다시 틀린 유형: ' +
        esc(p.repeated.slice(0, 4).map(function (x) { return x.skill + ' ' + x.times + '번'; }).join(', ')) + '</p>' : '') +
      '<label class="f">성적표에 넣을 영어 문장</label>' +
      '<textarea id="pCard" rows="6" style="width:100%" readonly>' + esc(p.reportCardComment || '') + '</textarea>' +
      '<div class="row" style="margin-top:.6rem"><button class="btn sm" id="pCopy">문장 복사</button>' +
      ((p.recommendedSkills || []).length ? '<button class="btn primary sm" id="pAssignRec">이 유형으로 연습 주기</button>' : '') +
      '</div>';
    if ($('pCopy')) {
      $('pCopy').onclick = function () {
        var text = $('pCard').value;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { toast('성적표 문장을 복사했습니다.'); }, function () { toast('복사하지 못했습니다. 문장을 직접 선택해 주세요.'); });
        } else { toast('이 브라우저에서는 문장을 직접 선택해 복사해 주세요.'); }
      };
    }
    if ($('pAssignRec')) {
      $('pAssignRec').onclick = function () {
        run($('pAssignRec'), function () {
          return api('/reports/' + encodeURIComponent(report.id) + '/assign', {
            method: 'POST',
            body: { classId: classId, studentId: studentId }
          }).then(function () {
            toast('추천 연습을 주었습니다.');
            renderPractice();
          });
        });
      };
    }
  }

  function renderPractice() {
    var main = $('main');
    main.innerHTML =
      '<div class="toolbar"><div><h2>연습 부여</h2><div class="small muted" style="margin-top:.2rem">' +
      '난이도 밴드로 짧은 연습 세트를 만듭니다. 모듈 2가 없고 400–1600 점수도 나오지 않습니다. 정식 모의고사 문항은 쓰지 않습니다.</div></div></div>' +
      '<div class="card" style="margin-bottom:1rem">' +
      '<label class="f" style="margin-top:0">반</label><select id="pClass" style="max-width:320px"><option value="">불러오는 중…</option></select>' +
      '<label class="f">영역</label>' +
      '<label class="opt"><input type="radio" name="pScope" value="full" checked><b>R&amp;W + Math</b><div class="small muted">섹션당 아래 문항 수</div></label>' +
      '<label class="opt"><input type="radio" name="pScope" value="rw"><b>Reading &amp; Writing만</b></label>' +
      '<label class="opt"><input type="radio" name="pScope" value="math"><b>Math만</b></label>' +
      '<div class="row" style="margin-top:.4rem"><div><label class="f">섹션당 문항</label><input type="number" id="pCount" min="4" max="27" value="10" style="width:5.5rem"></div>' +
      '<label class="opt" style="margin-top:1.4rem"><input type="checkbox" id="pUntimed"> <b>시간 제한 없음</b></label>' +
      '<div class="grow"><label class="f">마감</label><input type="datetime-local" id="pDue" style="width:100%"></div></div>' +
      '<p class="small muted">학생마다 난이도를 고르면 밴드별로 세트가 따로 만들어집니다. 이미 본 문항과 배포된 모의고사 문항은 빼 줍니다.</p>' +
      '<div id="pRoster" class="muted small" style="margin-top:.6rem">반을 선택하면 명단이 나타납니다.</div>' +
      '<div class="row" style="margin-top:1rem"><button class="btn primary" id="pGo" disabled>연습 부여</button></div>' +
      '</div>' +
      '<div class="card" style="margin-bottom:1rem"><h3>학습 리포트</h3>' +
      '<p class="small muted">기간을 고르면, 그 기간에 아직 약한 유형과 예전에 약했지만 지금은 나아진 유형을 나눠 보여 줍니다. 걸린 시간, 다시 틀린 문항, 망설인 흔적을 모아 연습 방법과 성적표 문장까지 만듭니다.</p>' +
      '<div class="row"><select id="pStu" style="min-width:220px"><option value="">학생 선택</option></select>' +
      '<select id="pRange"><option value="14d">최근 2주</option><option value="28d" selected>최근 4주</option><option value="56d">최근 8주</option><option value="all">전체 기간</option><option value="custom">직접 지정</option></select>' +
      '<span id="pCustom" class="hidden"><input type="date" id="pFrom"><input type="date" id="pTo"></span>' +
      '<button class="btn" id="pRep">리포트 만들기</button></div>' +
      '<div id="pRepOut" style="margin-top:.8rem"></div></div>' +
      '<div class="card"><h3>최근 연습 배정</h3><div id="pRecent"><p class="muted">불러오는 중…</p></div></div>';

    var due = new Date(Date.now() + 2 * 86400000); due.setHours(23, 59, 0, 0);
    $('pDue').value = toLocalInput(due);
    var roster = [];
    var lastReport = null;

    api('/classes').then(function (r) {
      $('pClass').innerHTML = '<option value="">반을 선택하세요</option>' + r.classes.map(function (c) {
        return '<option value="' + esc(c.classId) + '" data-name="' + esc(c.className) + '">' + esc(c.className) + '</option>';
      }).join('');
    }).catch(function (e) { $('pClass').innerHTML = '<option value="">' + esc(e.message) + '</option>'; });

    api('/assignments?kind=practice').then(function (r) {
      var list = r.assignments || [];
      if (!list.length) { $('pRecent').innerHTML = '<p class="muted small" style="margin:0">아직 연습 배정이 없습니다.</p>'; return; }
      $('pRecent').innerHTML = practiceGroupTable(list);
      bindAssignRows($('pRecent'));
    }).catch(function (e) { $('pRecent').innerHTML = '<div class="banner bad">' + esc(e.message) + '</div>'; });

    function paintRoster() {
      if (!roster.length) {
        $('pRoster').innerHTML = '<p class="muted small">이 반에 학생이 없습니다.</p>';
        $('pGo').disabled = true;
        return;
      }
      $('pRoster').innerHTML =
        '<div class="row" style="margin-bottom:.4rem"><span class="small muted">일괄</span>' +
        ['easy', 'medium', 'hard', 'mixed'].map(function (b) {
          return '<button type="button" class="btn sm" data-all="' + b + '">모두 ' + BAND_LABEL[b] + '</button>';
        }).join('') + '</div>' +
        '<div class="roster">' + roster.map(function (s) {
          return '<label><span class="grow">' + esc(s.name) + '</span><select data-stu="' + esc(s.studentId) + '">' +
            ['easy', 'medium', 'hard', 'mixed'].map(function (b) {
              return '<option value="' + b + '"' + (b === 'mixed' ? ' selected' : '') + '>' + BAND_LABEL[b] + '</option>';
            }).join('') + '</select></label>';
        }).join('') + '</div>';
      $('pRoster').querySelectorAll('[data-all]').forEach(function (b) {
        b.onclick = function () {
          $('pRoster').querySelectorAll('select[data-stu]').forEach(function (sel) { sel.value = b.getAttribute('data-all'); });
        };
      });
      $('pGo').disabled = false;
      $('pStu').innerHTML = '<option value="">학생 선택</option>' + roster.map(function (s) {
        return '<option value="' + esc(s.studentId) + '">' + esc(s.name) + '</option>';
      }).join('');
    }

    $('pClass').onchange = function () {
      roster = [];
      lastReport = null;
      $('pRepOut').innerHTML = '';
      var cid = $('pClass').value;
      if (!cid) { $('pRoster').innerHTML = '<p class="muted small">반을 선택하면 명단이 나타납니다.</p>'; $('pGo').disabled = true; return; }
      $('pRoster').innerHTML = '<p class="muted small">불러오는 중…</p>';
      api('/classes/' + encodeURIComponent(cid) + '/roster').then(function (r) {
        roster = r.students || [];
        paintRoster();
      }).catch(function (e) { $('pRoster').innerHTML = '<div class="banner bad small">' + esc(e.message) + '</div>'; });
    };

    $('pGo').onclick = function () {
      var cid = $('pClass').value;
      if (!cid) { toast('반을 선택해 주세요.'); return; }
      var groups = { easy: [], medium: [], hard: [], mixed: [] };
      $('pRoster').querySelectorAll('select[data-stu]').forEach(function (sel) {
        groups[sel.value].push(sel.getAttribute('data-stu'));
      });
      var n = groups.easy.length + groups.medium.length + groups.hard.length + groups.mixed.length;
      if (!n) { toast('학생이 없습니다.'); return; }
      run($('pGo'), function () {
        return api('/practice/assign', {
          method: 'POST',
          body: {
            classId: cid,
            groups: groups,
            scope: document.querySelector('input[name=pScope]:checked').value,
            count: Number($('pCount').value) || 10,
            untimed: $('pUntimed').checked,
            dueAt: $('pDue').value ? new Date($('pDue').value).toISOString() : undefined
          }
        }).then(function (r) {
          var bits = (r.groups || []).map(function (g) {
            return BAND_LABEL[g.band] + ' ' + g.students + '명';
          });
          toast('연습을 부여했습니다. ' + bits.join(', '));
          renderPractice();
        });
      });
    };

    $('pRange').onchange = function () {
      $('pCustom').classList.toggle('hidden', $('pRange').value !== 'custom');
    };
    $('pRep').onclick = function () {
      var sid = $('pStu').value;
      var cid = $('pClass').value;
      if (!sid) { toast('학생을 선택해 주세요.'); return; }
      var preset = $('pRange').value;
      if (preset === 'custom' && (!$('pFrom').value || !$('pTo').value)) { toast('시작일과 종료일을 입력해 주세요.'); return; }
      run($('pRep'), function () {
        return api('/reports/students/' + encodeURIComponent(sid), {
          method: 'POST',
          body: { classId: cid, force: true, preset: preset, from: $('pFrom').value, to: $('pTo').value }
        }).then(function (r) {
          lastReport = r.report;
          paintTeacherReport(lastReport, cid, sid);
        });
      });
    };
  }

  render();
})();
