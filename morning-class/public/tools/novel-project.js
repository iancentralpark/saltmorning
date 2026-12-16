/* Novel-Linked Cross-Curricular Project Workbook Studio */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var ACCENT_MAP = {
    navy: '#1E3A5F',
    sage: '#2D5A4C',
    terracotta: '#9A4A35',
    ochre: '#8C6226'
  };

  var params = new URLSearchParams(window.location.search);
  var bookId = params.get('bookId') || '';
  var projectId = params.get('projectId') || '';

  var state = {
    book: null,
    proposals: [],
    selectedProposal: null,
    savedProjects: [],
    record: null,
    workbook: null,
    editMode: false,
    dirty: false,
    pollTimer: null,
    photoTarget: null // { type: 'cover' } or { type: 'article', index: number }
  };

  function token() {
    try {
      return localStorage.getItem('salt_teacher_token')
        || localStorage.getItem('salt_admin_token')
        || sessionStorage.getItem('salt_teacher_token')
        || sessionStorage.getItem('salt_admin_token')
        || '';
    } catch (e) { return ''; }
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg, isError) {
    var el = $('studioToast');
    el.textContent = msg;
    el.classList.toggle('error', !!isError);
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.add('hidden'); }, 3400);
  }

  async function api(url, opts) {
    opts = opts || {};
    opts.credentials = 'same-origin';
    var headers = opts.headers || {};
    var t = token();
    if (t) headers.Authorization = 'Bearer ' + t;
    if (opts.body && typeof opts.body === 'object') {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    opts.headers = headers;
    var res = await fetch(url, opts);
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || ('Request failed (HTTP ' + res.status + ')'));
    return data;
  }

  function setAccent(hex) {
    var color = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex : ACCENT_MAP.navy;
    document.documentElement.style.setProperty('--accent', color);
  }

  function setToolbarMode(mode) {
    var inWorkbook = mode === 'workbook';
    $('btnNewIdea').classList.toggle('hidden', !inWorkbook);
    $('btnSavedList').classList.toggle('hidden', !inWorkbook || !state.savedProjects.length);
    $('btnEditToggle').classList.toggle('hidden', !inWorkbook);
    $('btnSaveWorkbook').classList.toggle('hidden', !inWorkbook);
    $('btnPrintStudent').classList.toggle('hidden', !inWorkbook);
    $('btnPrintFull').classList.toggle('hidden', !inWorkbook);
    $('setupView').classList.toggle('hidden', inWorkbook);
    $('workbookView').classList.toggle('hidden', !inWorkbook);
  }

  /* ── Step 1: Proposals & Saved Projects ──────────────────── */

  function renderSavedStrip() {
    var strip = $('savedProjectsStrip');
    if (!state.savedProjects.length) {
      strip.classList.add('hidden');
      return;
    }
    strip.classList.remove('hidden');
    strip.innerHTML = '<span class="mono-kicker" style="margin:0 4px 0 0">SAVED WORKBOOKS</span>' +
      state.savedProjects.map(function (p) {
        return '<button type="button" class="saved-pill" data-open-id="' + esc(p.id) + '">' +
          '<span>' + esc(p.title || 'Untitled') + '</span>' +
          '<span class="tag">' + esc(p.status === 'ready' ? (p.subjectTag || 'Ready') : p.status) + '</span>' +
          '</button>';
      }).join('');
    strip.querySelectorAll('[data-open-id]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        loadProject(btn.getAttribute('data-open-id'));
      });
    });
  }

  function renderProposals() {
    var grid = $('proposalGrid');
    if (!state.proposals.length) {
      grid.innerHTML = '<p class="setup-sub">No proposals loaded yet. Click Regenerate Ideas or enter a custom topic below.</p>';
      return;
    }
    grid.innerHTML = state.proposals.map(function (p, idx) {
      var color = p.accentColor || ACCENT_MAP[p.accentTheme] || ACCENT_MAP.navy;
      return '<article class="proposal-card" style="--card-accent:' + esc(color) + '">' +
        '<div>' +
          '<div class="proposal-meta"><span>' + esc(p.subjectTag) + '</span><span class="proposal-sessions">' + esc(p.estimatedSessions) + '</span></div>' +
          '<h3>' + esc(p.title) + '</h3>' +
          '<p class="proposal-block"><strong>Novel Connection</strong>' + esc(p.novelConnection) + '</p>' +
          '<p class="proposal-block"><strong>Hands-On Activity</strong>' + esc(p.handsOnActivity) + '</p>' +
        '</div>' +
        '<div class="proposal-foot">' +
          '<button type="button" class="sbtn sbtn-primary" data-pick="' + idx + '">Select &amp; Configure</button>' +
        '</div>' +
      '</article>';
    }).join('');
    grid.querySelectorAll('[data-pick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openConfigDialog(state.proposals[Number(btn.getAttribute('data-pick'))]);
      });
    });
  }

  async function fetchProposals() {
    if (!bookId) return;
    $('proposalLoading').classList.remove('hidden');
    $('proposalGrid').innerHTML = '';
    $('btnRefreshProposals').disabled = true;
    try {
      var data = await api('/api/debrief/books/' + encodeURIComponent(bookId) + '/project-proposals', { method: 'POST', body: {} });
      state.proposals = data.proposals || [];
      renderProposals();
    } catch (e) {
      toast(e.message, true);
    } finally {
      $('proposalLoading').classList.add('hidden');
      $('btnRefreshProposals').disabled = false;
    }
  }

  /* ── Step 2: Quick Config Modal ──────────────────────────── */

  function openConfigDialog(proposal) {
    state.selectedProposal = proposal;
    $('cfgProjectTitle').textContent = proposal.title;
    $('cfgProjectConnection').textContent = proposal.novelConnection || proposal.handsOnActivity || '';
    $('cfgAccent').value = proposal.accentTheme && ACCENT_MAP[proposal.accentTheme] ? proposal.accentTheme : 'navy';
    if (state.book && state.book.gradeBand === 'elementary') $('cfgGrade').value = 'g4_5';
    else if (state.book && state.book.gradeBand === 'middle') $('cfgGrade').value = 'g7_8';
    $('configDialog').showModal();
  }

  async function startGeneration(ev) {
    ev.preventDefault();
    if (!state.selectedProposal || !bookId) return;
    var accentTheme = $('cfgAccent').value;
    var proposal = Object.assign({}, state.selectedProposal, {
      accentTheme: accentTheme,
      accentColor: ACCENT_MAP[accentTheme] || ACCENT_MAP.navy
    });
    var config = {
      gradeLevel: $('cfgGrade').value,
      articleDepth: $('cfgDepth').value,
      articleCount: Number($('cfgArticles').value) === 2 ? 2 : 3,
      modules: {
        reading: $('modReading').checked,
        vocabulary: $('modVocab').checked,
        handsOnLab: $('modLab').checked,
        presentation: $('modPres').checked,
        teacherKey: $('modTeacher').checked
      }
    };
    $('configDialog').close();
    setAccent(proposal.accentColor);
    $('proposalSection').classList.add('hidden');
    $('progressPanel').classList.remove('hidden');
    $('progressError').classList.add('hidden');
    $('progressTitle').textContent = proposal.title;
    updateProgressUI(6, 'Starting workbook generation pipeline...');
    try {
      var rec = await api('/api/debrief/books/' + encodeURIComponent(bookId) + '/projects', {
        method: 'POST',
        body: { proposal: proposal, config: config }
      });
      projectId = rec.id;
      syncUrl();
      pollProject(rec.id);
    } catch (e) {
      $('progressError').textContent = e.message;
      $('progressError').classList.remove('hidden');
    }
  }

  function updateProgressUI(pct, label) {
    var clamped = Math.max(4, Math.min(100, Number(pct) || 0));
    $('progressFill').style.width = clamped + '%';
    $('progressStep').textContent = label || '';
    $('progressStages').querySelectorAll('li').forEach(function (li) {
      var th = Number(li.getAttribute('data-threshold')) || 0;
      li.classList.toggle('done', clamped >= th);
    });
  }

  function pollProject(id) {
    clearTimeout(state.pollTimer);
    state.pollTimer = setTimeout(async function () {
      try {
        var rec = await api('/api/novel-projects/' + encodeURIComponent(id));
        if (rec.status === 'running') {
          updateProgressUI(rec.progress, rec.stepLabel);
          pollProject(id);
          return;
        }
        if (rec.status === 'error') {
          $('progressError').textContent = rec.error || 'Workbook generation failed.';
          $('progressError').classList.remove('hidden');
          return;
        }
        state.record = rec;
        state.workbook = rec.workbook;
        await refreshSavedList();
        renderWorkbook();
      } catch (e) {
        $('progressError').textContent = e.message;
        $('progressError').classList.remove('hidden');
      }
    }, 1800);
  }

  async function loadProject(id) {
    try {
      var rec = await api('/api/novel-projects/' + encodeURIComponent(id));
      state.record = rec;
      projectId = rec.id;
      if (!bookId && rec.bookId) bookId = rec.bookId;
      syncUrl();
      if (rec.status === 'running') {
        setToolbarMode('setup');
        $('proposalSection').classList.add('hidden');
        $('progressPanel').classList.remove('hidden');
        $('progressTitle').textContent = rec.title || 'Generating Workbook...';
        updateProgressUI(rec.progress, rec.stepLabel);
        pollProject(rec.id);
        return;
      }
      if (rec.status === 'error' || !rec.workbook) {
        toast(rec.error || 'This workbook could not be opened.', true);
        return;
      }
      state.workbook = rec.workbook;
      renderWorkbook();
    } catch (e) {
      toast(e.message, true);
    }
  }

  function syncUrl() {
    var q = new URLSearchParams();
    if (bookId) q.set('bookId', bookId);
    if (projectId) q.set('projectId', projectId);
    window.history.replaceState(null, '', '/tools/novel-project?' + q.toString());
  }

  /* ── Step 3: Editorial A4 Workbook Renderer ──────────────── */

  function editableAttr(path) {
    return 'data-bind="' + esc(path) + '"' + (state.editMode ? ' contenteditable="true"' : '');
  }

  function writingLinesHtml(count, linePath) {
    var n = Math.min(10, Math.max(1, Number(count) || 3));
    var out = '<div class="writing-lines">';
    for (var i = 0; i < n; i++) out += '<div class="writing-line"></div>';
    out += '<div class="line-controls no-print">' +
      '<button type="button" class="line-btn" data-line-path="' + esc(linePath) + '" data-delta="-1">- Line</button>' +
      '<button type="button" class="line-btn" data-line-path="' + esc(linePath) + '" data-delta="1">+ Line</button>' +
      '</div></div>';
    return out;
  }

  function pageShell(innerHtml, opts) {
    opts = opts || {};
    var wb = state.workbook;
    var cls = 'workbook-page' + (opts.teacherOnly ? ' teacher-only' : '');
    var header = '<div class="running-head">' +
      '<span><span class="rh-brand">SALT ACADEMY</span> &nbsp;|&nbsp; ' + esc(wb.novelTitle) + ' Project</span>' +
      '<span class="rh-name">' + (opts.teacherOnly ? 'TEACHER EDITION' : 'Name: ________________________') + '</span>' +
      '</div>';
    var footer = '<div class="running-foot">' +
      '<span>' + esc(wb.projectTitle) + '</span>' +
      '<span class="page-num-slot"></span>' +
      '</div>';
    return '<article class="' + cls + '">' + header + '<div class="page-body">' + innerHtml + '</div>' + footer + '</article>';
  }

  function renderCoverPage(wb) {
    var photo = wb.cover && wb.cover.photo;
    var photoHtml = photo && photo.url
      ? '<img src="' + esc(photo.url) + '" alt="' + esc(photo.caption || wb.projectTitle) + '">' +
        '<div class="cover-credit">' + esc(photo.credit || '') + '</div>'
      : '<div class="cover-photo-placeholder">NO PHOTOGRAPH SELECTED</div>';
    return '<article class="workbook-page cover-page">' +
      '<div class="cover-photo-wrap">' +
        photoHtml +
        '<button type="button" class="swap-photo-btn no-print" data-swap="cover">Swap Photo</button>' +
        '<div class="cover-wordmark">SALT ACADEMY</div>' +
      '</div>' +
      '<div class="cover-lower">' +
        '<div>' +
          '<div class="cover-tag">' + esc(wb.subjectTag) + ' &nbsp;/&nbsp; ' + esc(wb.gradeLabel) + '</div>' +
          '<h1 class="cover-title" ' + editableAttr('projectTitle') + '>' + esc(wb.projectTitle) + '</h1>' +
          '<p class="cover-subtitle" ' + editableAttr('cover.subtitle') + '>' + esc(wb.cover.subtitle) + '</p>' +
          '<p class="cover-novel-link"><strong>Companion Novel:</strong> ' + esc(wb.novelTitle) +
            (wb.novelAuthor ? ' by ' + esc(wb.novelAuthor) : '') + ' — ' +
            '<span ' + editableAttr('cover.overview') + '>' + esc(wb.cover.overview) + '</span></p>' +
          '<div class="cover-eq">' +
            '<div class="cover-eq-label">ESSENTIAL QUESTION</div>' +
            '<div class="cover-eq-text" ' + editableAttr('cover.essentialQuestion') + '>' + esc(wb.cover.essentialQuestion) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="cover-student-box">' +
          '<span>NAME:</span><span>CLASS:</span><span>DATE:</span>' +
        '</div>' +
      '</div>' +
    '</article>';
  }

  function renderArticlePages(wb) {
    var pages = [];
    (wb.articles || []).forEach(function (art, aIdx) {
      var base = 'articles.' + aIdx;
      var photo = art.photo;
      var figHtml = '<figure class="photo-figure">' +
        '<div class="photo-frame">' +
          (photo && photo.url
            ? '<img src="' + esc(photo.url) + '" alt="' + esc(photo.caption || art.title) + '">'
            : '<div class="cover-photo-placeholder">ADD EDITORIAL PHOTOGRAPH</div>') +
          '<button type="button" class="swap-photo-btn no-print" data-swap="article:' + aIdx + '">Swap Photo</button>' +
        '</div>' +
        '<figcaption class="photo-caption">' +
          '<span ' + editableAttr(base + '.photo.caption') + '>' + esc((photo && photo.caption) || art.subtitle) + '</span>' +
          '<span class="photo-credit">' + esc((photo && photo.credit) || '') + '</span>' +
        '</figcaption></figure>';

      var proseHtml = '<div class="art-prose">' +
        (art.paragraphs || []).map(function (p, pIdx) {
          return '<p ' + editableAttr(base + '.paragraphs.' + pIdx) + '>' + esc(p) + '</p>';
        }).join('') +
        '</div>';

      var vocabHtml = '<div class="vocab-box"><div class="vocab-box-title">KEY VOCABULARY</div><div class="vocab-grid">' +
        (art.keyVocabulary || []).map(function (v, vIdx) {
          return '<div class="vocab-item"><strong ' + editableAttr(base + '.keyVocabulary.' + vIdx + '.word') + '>' + esc(v.word) + '</strong>' +
            '<em>(' + esc(v.partOfSpeech) + ')</em> ' +
            '<span ' + editableAttr(base + '.keyVocabulary.' + vIdx + '.definition') + '>' + esc(v.definition) + '</span></div>';
        }).join('') +
        '</div></div>';

      // Page 1 of Article: Reading Passage
      pages.push(pageShell(
        '<div class="art-kicker">' + esc(art.categoryLabel) + '</div>' +
        '<h2 class="art-title" ' + editableAttr(base + '.title') + '>' + esc(art.title) + '</h2>' +
        '<p class="art-subtitle" ' + editableAttr(base + '.subtitle') + '>' + esc(art.subtitle) + '</p>' +
        figHtml + proseHtml + vocabHtml
      ));

      // Page 2 of Article: Comprehension Part A (5 MCQs + Think & Connect)
      var letters = ['A', 'B', 'C', 'D'];
      var mcqHtml = '<div class="sec-head"><div class="art-kicker">' + esc(art.categoryLabel) + ' / COMPREHENSION PART A</div>' +
        '<h2>Reading Check: Multiple Choice</h2></div>' +
        '<div class="mcq-list">' +
        (art.mcqs || []).map(function (q, qIdx) {
          return '<div class="mcq-item">' +
            '<div class="mcq-stem">' + (qIdx + 1) + '. <span ' + editableAttr(base + '.mcqs.' + qIdx + '.stem') + '>' + esc(q.stem) + '</span></div>' +
            '<div class="mcq-choices">' +
            (q.choices || []).map(function (c, cIdx) {
              return '<div class="mcq-choice"><span class="choice-circle">' + letters[cIdx] + '</span>' +
                '<span ' + editableAttr(base + '.mcqs.' + qIdx + '.choices.' + cIdx) + '>' + esc(c) + '</span></div>';
            }).join('') +
            '</div></div>';
        }).join('') +
        '</div>' +
        '<div class="connect-box">' +
          '<div class="prompt-label">THINK &amp; CONNECT TO ' + esc(wb.novelTitle).toUpperCase() + '</div>' +
          '<div class="prompt-text" ' + editableAttr(base + '.connectPrompt') + '>' + esc(art.connectPrompt) + '</div>' +
          writingLinesHtml(3, base + '.connectLines') +
        '</div>';
      pages.push(pageShell(mcqHtml));

      // Page 3 of Article: Comprehension Part B (CER Guide + 2 Short Answers + 1 Critical Thinking CER)
      var cerHtml = '<div class="sec-head"><div class="art-kicker">' + esc(art.categoryLabel) + ' / COMPREHENSION PART B</div>' +
        '<h2>Constructed Response &amp; Critical Thinking (CER)</h2></div>' +
        '<table class="cer-table"><thead><tr><th>STEP</th><th>HOW TO WRITE A 3-SENTENCE CER RESPONSE</th></tr></thead><tbody>' +
        '<tr><td class="cer-role">C — Claim</td><td>State a direct, clear answer to the question in one sentence.</td></tr>' +
        '<tr><td class="cer-role">E — Evidence</td><td>Cite a specific fact, detail, or quote from the article or novel.</td></tr>' +
        '<tr><td class="cer-role">R — Reasoning</td><td>Explain how your evidence proves or supports your claim.</td></tr>' +
        '</tbody></table>' +
        (art.shortAnswers || []).map(function (sa, sIdx) {
          return '<div class="prompt-block">' +
            '<div class="prompt-label">SHORT ANSWER 0' + (sIdx + 1) + '</div>' +
            '<p class="prompt-q" ' + editableAttr(base + '.shortAnswers.' + sIdx + '.prompt') + '>' + esc(sa.prompt) + '</p>' +
            writingLinesHtml(sa.lines || 4, base + '.shortAnswers.' + sIdx + '.lines') +
            '</div>';
        }).join('') +
        '<div class="prompt-block">' +
          '<div class="prompt-label">CRITICAL THINKING / 3-SENTENCE CER RESPONSE</div>' +
          '<p class="prompt-q" ' + editableAttr(base + '.criticalThinking.prompt') + '>' + esc(art.criticalThinking.prompt) + '</p>' +
          writingLinesHtml(art.criticalThinking.lines || 6, base + '.criticalThinking.lines') +
        '</div>';
      pages.push(pageShell(cerHtml));
    });
    return pages;
  }

  function renderVocabularyPages(wb) {
    var vr = wb.vocabularyReview;
    if (!vr || !(vr.terms || []).length) return [];
    var terms = vr.terms;
    var order = Array.isArray(vr.matchingOrder) && vr.matchingOrder.length === terms.length
      ? vr.matchingOrder
      : terms.map(function (_, i) { return i; });
    var letters = 'ABCDEFGHIJKLMNO';

    var leftCol = terms.map(function (t, i) {
      return '<div class="match-row"><span class="match-blank"></span><span><strong>' + (i + 1) + '.</strong> ' +
        '<span ' + editableAttr('vocabularyReview.terms.' + i + '.word') + '>' + esc(t.word) + '</span> <em>(' + esc(t.partOfSpeech) + ')</em></span></div>';
    }).join('');
    var rightCol = order.map(function (termIdx, pos) {
      var t = terms[termIdx] || {};
      return '<div class="match-row"><span><strong>' + letters[pos] + '.</strong> ' +
        '<span ' + editableAttr('vocabularyReview.terms.' + termIdx + '.definition') + '>' + esc(t.definition) + '</span></span></div>';
    }).join('');

    var page1 = pageShell(
      '<div class="sec-head"><div class="art-kicker">INTEGRATED VOCABULARY REVIEW / PART A</div>' +
      '<h2>Key Term Matching (' + terms.length + ' Terms)</h2></div>' +
      '<p class="setup-sub" style="margin-bottom:10px">Write the letter of the matching definition on the line next to each key term.</p>' +
      '<div class="match-grid"><div>' + leftCol + '</div><div>' + rightCol + '</div></div>'
    );

    var bankHtml = '<div class="word-bank">' + terms.map(function (t) { return '<span>' + esc(t.word) + '</span>'; }).join('') + '</div>';
    var fibHtml = '<div class="fib-list">' +
      (vr.fillInBlank || []).map(function (f, i) {
        return '<div><strong>' + (i + 1) + '.</strong> <span ' + editableAttr('vocabularyReview.fillInBlank.' + i + '.sentence') + '>' + esc(f.sentence) + '</span></div>';
      }).join('') + '</div>';
    var sentHtml = (vr.sentenceWritingPrompts || []).map(function (sp, i) {
      return '<div class="prompt-block">' +
        '<div class="prompt-label">SENTENCE WRITING — ' + esc(sp.word) + '</div>' +
        '<p class="prompt-q" ' + editableAttr('vocabularyReview.sentenceWritingPrompts.' + i + '.prompt') + '>' + esc(sp.prompt) + '</p>' +
        writingLinesHtml(sp.lines || 2, 'vocabularyReview.sentenceWritingPrompts.' + i + '.lines') +
        '</div>';
    }).join('');

    var page2 = pageShell(
      '<div class="sec-head"><div class="art-kicker">INTEGRATED VOCABULARY REVIEW / PARTS B &amp; C</div>' +
      '<h2>Context Practice &amp; Original Sentences</h2></div>' +
      bankHtml +
      '<div class="prompt-label">PART B / FILL IN THE BLANK</div>' + fibHtml +
      '<div class="prompt-label" style="margin-top:10px">PART C / APPLY IN YOUR OWN SENTENCES</div>' + sentHtml
    );
    return [page1, page2];
  }

  function renderHandsOnPages(wb) {
    var hp = wb.handsOnProject;
    if (!hp) return [];
    var page1 = pageShell(
      '<div class="sec-head"><div class="art-kicker">HANDS-ON PROJECT / INVESTIGATION GUIDE</div>' +
      '<h2 ' + editableAttr('handsOnProject.title') + '>' + esc(hp.title) + '</h2></div>' +
      '<div class="prompt-block"><div class="prompt-label">OBJECTIVE</div>' +
      '<p class="prompt-q" style="font-weight:400" ' + editableAttr('handsOnProject.objective') + '>' + esc(hp.objective) + '</p></div>' +
      '<div class="two-col">' +
        '<div><div class="prompt-label">MATERIALS</div><ul class="clean-list">' +
        (hp.materials || []).map(function (m, i) { return '<li ' + editableAttr('handsOnProject.materials.' + i) + '>' + esc(m) + '</li>'; }).join('') +
        '</ul></div>' +
        '<div><div class="prompt-label">PROCEDURE</div><ol class="clean-list">' +
        (hp.procedure || []).map(function (s, i) { return '<li ' + editableAttr('handsOnProject.procedure.' + i) + '>' + esc(s) + '</li>'; }).join('') +
        '</ol></div>' +
      '</div>' +
      '<div class="prompt-block"><div class="prompt-label">HYPOTHESIS / DESIGN PREDICTION</div>' +
      '<p class="prompt-q" ' + editableAttr('handsOnProject.hypothesisPrompt') + '>' + esc(hp.hypothesisPrompt) + '</p>' +
      writingLinesHtml(4, 'handsOnProject.hypothesisLines') + '</div>'
    );

    var headers = hp.dataTableHeaders || ['Trial', 'Observation', 'Notes'];
    var rowsHtml = '';
    for (var r = 0; r < (hp.dataTableRows || 5); r++) {
      rowsHtml += '<tr>' + headers.map(function () { return '<td></td>'; }).join('') + '</tr>';
    }
    var page2 = pageShell(
      '<div class="sec-head"><div class="art-kicker">HANDS-ON PROJECT / STUDENT LAB REPORT</div>' +
      '<h2>Data Log &amp; Analysis</h2></div>' +
      '<div class="prompt-label">OBSERVATION &amp; DATA TABLE</div>' +
      '<table class="ed-table data-table"><thead><tr>' +
      headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + rowsHtml + '</tbody></table>' +
      (hp.reflectionPrompts || []).map(function (rp, i) {
        return '<div class="prompt-block"><div class="prompt-label">ANALYSIS &amp; REFLECTION 0' + (i + 1) + '</div>' +
          '<p class="prompt-q" ' + editableAttr('handsOnProject.reflectionPrompts.' + i + '.prompt') + '>' + esc(rp.prompt) + '</p>' +
          writingLinesHtml(rp.lines || 4, 'handsOnProject.reflectionPrompts.' + i + '.lines') + '</div>';
      }).join('')
    );
    return [page1, page2];
  }

  function renderPresentationPages(wb) {
    var pp = wb.presentationPlanner;
    if (!pp) return [];
    var outlineHtml = (pp.outlineSections || []).map(function (sec, i) {
      return '<div class="prompt-block">' +
        '<div class="prompt-label">' + esc(sec.label) + '</div>' +
        '<p class="prompt-q" style="font-weight:400;font-size:9pt;color:var(--slate)" ' + editableAttr('presentationPlanner.outlineSections.' + i + '.guide') + '>' + esc(sec.guide) + '</p>' +
        writingLinesHtml(sec.lines || 3, 'presentationPlanner.outlineSections.' + i + '.lines') +
        '</div>';
    }).join('');
    var rubricHtml = '<div class="prompt-label" style="margin-top:8px">ASSESSMENT RUBRIC</div>' +
      '<table class="ed-table"><thead><tr><th>Criterion</th><th>Exemplary (4)</th><th>Proficient (3)</th><th>Developing (2)</th></tr></thead><tbody>' +
      (pp.rubric || []).map(function (row) {
        return '<tr><td><strong>' + esc(row.criterion) + '</strong></td><td>' + esc(row.exemplary) + '</td><td>' + esc(row.proficient) + '</td><td>' + esc(row.developing) + '</td></tr>';
      }).join('') + '</tbody></table>';
    return [pageShell(
      '<div class="sec-head"><div class="art-kicker">FINAL SHOWCASE / PRESENTATION PLANNER</div>' +
      '<h2>Presentation Outline &amp; Rubric</h2></div>' +
      '<p class="setup-sub" style="margin-bottom:10px" ' + editableAttr('presentationPlanner.brief') + '>' + esc(pp.brief) + '</p>' +
      outlineHtml + rubricHtml
    )];
  }

  function renderTeacherPages(wb) {
    var tg = wb.teacherGuide;
    if (!tg) return [];
    var pages = [];

    // Teacher Page 1: Prep Guide & Pacing
    pages.push(pageShell(
      '<div class="sec-head"><div class="art-kicker">TEACHER EDITION / CLASSROOM PREP GUIDE</div>' +
      '<h2>Preparation, Pacing &amp; Discussion</h2></div>' +
      '<div class="prompt-block"><div class="prompt-label">PREPARATION CHECKLIST</div><ul class="clean-list">' +
      (tg.prepChecklist || []).map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') +
      '</ul></div>' +
      '<div class="prompt-label">SUGGESTED PACING PLAN</div>' +
      '<table class="ed-table"><thead><tr><th>Session</th><th>Focus</th><th>Instructional Notes</th></tr></thead><tbody>' +
      (tg.pacingPlan || []).map(function (p) {
        return '<tr><td><strong>' + esc(p.session) + '</strong></td><td>' + esc(p.focus) + '</td><td>' + esc(p.notes) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<div class="prompt-block"><div class="prompt-label">WHOLE-CLASS DISCUSSION PROMPTS</div><ol class="clean-list">' +
      (tg.discussionPrompts || []).map(function (d) { return '<li>' + esc(d) + '</li>'; }).join('') +
      '</ol></div>' +
      '<div class="prompt-block"><div class="prompt-label">DIFFERENTIATION NOTES</div><p style="font-size:9pt;line-height:1.5;margin:4px 0 0">' + esc(tg.differentiationNotes) + '</p></div>',
      { teacherOnly: true }
    ));

    // Teacher Page 2: Article Answer Keys & Model CER
    var articleKeys = (wb.articles || []).map(function (art) {
      var mcqPills = (art.mcqs || []).map(function (q, i) {
        return '<div class="key-pill">Q' + (i + 1) + ': <strong>' + esc(q.answer) + '</strong></div>';
      }).join('');
      var saLines = (art.shortAnswers || []).map(function (sa, i) {
        return '<div><strong>SA ' + (i + 1) + ':</strong> ' + esc(sa.sampleAnswer) + '</div>';
      }).join('');
      var cer = (art.criticalThinking && art.criticalThinking.cerSample) || {};
      return '<div class="key-block">' +
        '<h4>' + esc(art.categoryLabel) + ' — ' + esc(art.title) + '</h4>' +
        '<div class="key-grid">' + mcqPills + '</div>' +
        saLines +
        '<div style="margin-top:4px"><strong>Model CER:</strong> ' +
        '<em>Claim:</em> ' + esc(cer.claim) + ' ' +
        '<em>Evidence:</em> ' + esc(cer.evidence) + ' ' +
        '<em>Reasoning:</em> ' + esc(cer.reasoning) + '</div>' +
      '</div>';
    }).join('');

    var vrKey = '';
    if (wb.vocabularyReview && (wb.vocabularyReview.terms || []).length) {
      var order = wb.vocabularyReview.matchingOrder || [];
      var letters = 'ABCDEFGHIJKLMNO';
      var matchMap = wb.vocabularyReview.terms.map(function (_, termIdx) {
        var pos = order.indexOf(termIdx);
        return (termIdx + 1) + '-' + (pos >= 0 ? letters[pos] : '?');
      }).join(', ');
      var fibAns = (wb.vocabularyReview.fillInBlank || []).map(function (f, i) {
        return (i + 1) + '. ' + f.answer;
      }).join('  |  ');
      vrKey = '<div class="key-block"><h4>VOCABULARY REVIEW ANSWER KEY</h4>' +
        '<div><strong>Matching:</strong> ' + esc(matchMap) + '</div>' +
        '<div><strong>Fill-in-the-Blank:</strong> ' + esc(fibAns) + '</div></div>';
    }

    pages.push(pageShell(
      '<div class="sec-head"><div class="art-kicker">TEACHER EDITION / ANSWER KEY</div>' +
      '<h2>Answer Key &amp; Model CER Responses</h2></div>' +
      articleKeys + vrKey,
      { teacherOnly: true }
    ));

    return pages;
  }

  function numberPages(studentOnly) {
    var pages = Array.from(document.querySelectorAll('#workbookPages .workbook-page'));
    var visible = pages.filter(function (el) {
      return !studentOnly || !el.classList.contains('teacher-only');
    });
    visible.forEach(function (el, idx) {
      var slot = el.querySelector('.page-num-slot');
      if (slot) slot.textContent = 'Page ' + (idx + 1) + ' of ' + visible.length;
    });
  }

  /**
   * Zero-clipping safety guard: measures every A4 sheet's .page-body and gently
   * scales typography down (1.0 -> 0.86) if needed. Shows an overflow badge only
   * if content still exceeds safe printable bounds.
   */
  function fitPages() {
    document.querySelectorAll('#workbookPages .workbook-page:not(.cover-page)').forEach(function (page) {
      var body = page.querySelector('.page-body');
      var oldBadge = page.querySelector('.overflow-badge');
      if (oldBadge) oldBadge.remove();
      if (!body) return;
      var scale = 1.0;
      page.style.setProperty('--page-scale', '1');
      while (body.scrollHeight > body.clientHeight + 2 && scale > 0.85) {
        scale = Math.round((scale - 0.02) * 100) / 100;
        page.style.setProperty('--page-scale', String(scale));
      }
      if (body.scrollHeight > body.clientHeight + 2) {
        var badge = document.createElement('div');
        badge.className = 'overflow-badge no-print';
        badge.textContent = 'OVERFLOW — TRIM TEXT OR LINES';
        page.appendChild(badge);
      }
    });
  }

  function renderWorkbook() {
    var wb = state.workbook;
    if (!wb) return;
    setAccent(wb.accentColor);
    $('barNovelTitle').textContent = wb.novelTitle + ' — ' + wb.projectTitle;
    setToolbarMode('workbook');
    $('workbookView').classList.toggle('edit-mode', state.editMode);
    $('editBanner').classList.toggle('hidden', !state.editMode);
    $('btnEditToggle').classList.toggle('sbtn-active', state.editMode);
    $('btnEditToggle').textContent = state.editMode ? 'Exit Quick Edit' : 'Quick Edit Mode';

    var html = [renderCoverPage(wb)]
      .concat(renderArticlePages(wb))
      .concat(renderVocabularyPages(wb))
      .concat(renderHandsOnPages(wb))
      .concat(renderPresentationPages(wb))
      .concat(renderTeacherPages(wb))
      .join('');

    $('workbookPages').innerHTML = html;
    numberPages(false);
    bindWorkbookInteractions();
    requestAnimationFrame(fitPages);
  }

  function setByPath(obj, pathStr, value) {
    var parts = String(pathStr).split('.');
    var cur = obj;
    for (var i = 0; i < parts.length - 1; i++) {
      var k = /^\d+$/.test(parts[i]) ? Number(parts[i]) : parts[i];
      if (cur[k] == null) cur[k] = {};
      cur = cur[k];
    }
    var last = parts[parts.length - 1];
    cur[/^\d+$/.test(last) ? Number(last) : last] = value;
  }

  function getByPath(obj, pathStr) {
    return String(pathStr).split('.').reduce(function (cur, p) {
      if (cur == null) return undefined;
      return cur[/^\d+$/.test(p) ? Number(p) : p];
    }, obj);
  }

  function bindWorkbookInteractions() {
    var root = $('workbookPages');
    root.querySelectorAll('[data-bind]').forEach(function (el) {
      el.addEventListener('input', function () {
        setByPath(state.workbook, el.getAttribute('data-bind'), el.textContent.trim());
        state.dirty = true;
        clearTimeout(root._fitT);
        root._fitT = setTimeout(fitPages, 250);
      });
    });
    root.querySelectorAll('[data-line-path]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var p = btn.getAttribute('data-line-path');
        var delta = Number(btn.getAttribute('data-delta')) || 0;
        var current = Number(getByPath(state.workbook, p)) || 3;
        setByPath(state.workbook, p, Math.min(10, Math.max(1, current + delta)));
        state.dirty = true;
        renderWorkbook();
      });
    });
    root.querySelectorAll('[data-swap]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var spec = btn.getAttribute('data-swap');
        if (spec === 'cover') openPhotoDialog({ type: 'cover' });
        else if (spec.indexOf('article:') === 0) openPhotoDialog({ type: 'article', index: Number(spec.slice(8)) });
      });
    });
  }

  /* ── Swap Photo Modal ────────────────────────────────────── */

  function currentPhotoSlot() {
    if (!state.workbook || !state.photoTarget) return null;
    if (state.photoTarget.type === 'cover') return state.workbook.cover;
    return (state.workbook.articles || [])[state.photoTarget.index] || null;
  }

  function renderPhotoCandidates(list) {
    var box = $('photoCandidates');
    if (!list || !list.length) {
      box.innerHTML = '<p class="photo-hint">No candidate photographs yet. Try searching with English keywords above.</p>';
      return;
    }
    box.innerHTML = list.map(function (p, i) {
      return '<button type="button" class="photo-cand" data-cand="' + i + '">' +
        '<img src="' + esc(p.thumbUrl || p.url) + '" alt="' + esc(p.caption || '') + '">' +
        '<span>' + esc(p.credit || p.source) + '</span>' +
      '</button>';
    }).join('');
    box.querySelectorAll('[data-cand]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var chosen = list[Number(btn.getAttribute('data-cand'))];
        applyPhoto(chosen);
      });
    });
  }

  function openPhotoDialog(target) {
    state.photoTarget = target;
    var slot = currentPhotoSlot();
    $('photoSearchInput').value = (slot && slot.photoQuery) || (state.workbook && state.workbook.projectTitle) || '';
    $('photoCustomUrl').value = '';
    $('photoFileInput').value = '';
    renderPhotoCandidates((slot && slot.photoCandidates) || []);
    $('photoDialog').showModal();
  }

  function applyPhoto(photo) {
    var slot = currentPhotoSlot();
    if (!slot || !photo) return;
    var existingCaption = (slot.photo && slot.photo.caption) || '';
    slot.photo = Object.assign({}, photo, { caption: existingCaption || photo.caption || '' });
    state.dirty = true;
    $('photoDialog').close();
    renderWorkbook();
    toast('Photograph updated. Click Save to persist.');
  }

  async function searchMorePhotos() {
    var q = $('photoSearchInput').value.trim();
    if (!q) return;
    $('btnPhotoSearch').disabled = true;
    try {
      var data = await api('/api/novel-projects/photos/search?q=' + encodeURIComponent(q) + '&limit=6');
      var slot = currentPhotoSlot();
      if (slot) {
        slot.photoQuery = q;
        slot.photoCandidates = data.photos || [];
      }
      renderPhotoCandidates(data.photos || []);
    } catch (e) {
      toast(e.message, true);
    } finally {
      $('btnPhotoSearch').disabled = false;
    }
  }

  function handleLocalPhotoUpload(ev) {
    var file = ev.target.files && ev.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var maxW = 1200;
        var scale = img.width > maxW ? (maxW / img.width) : 1;
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        var ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        var dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        applyPhoto({
          url: dataUrl,
          thumbUrl: dataUrl,
          caption: '',
          credit: 'Teacher Uploaded Image',
          source: 'custom',
          query: 'custom'
        });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  /* ── Save & Print Controls ───────────────────────────────── */

  async function saveWorkbook() {
    if (!state.record || !state.workbook) return;
    $('btnSaveWorkbook').disabled = true;
    try {
      var saved = await api('/api/novel-projects/' + encodeURIComponent(state.record.id), {
        method: 'PUT',
        body: { workbook: state.workbook }
      });
      state.record = saved;
      state.dirty = false;
      toast('Workbook saved.');
    } catch (e) {
      toast(e.message, true);
    } finally {
      $('btnSaveWorkbook').disabled = false;
    }
  }

  function printWorkbook(studentOnly) {
    if (state.editMode) {
      state.editMode = false;
      renderWorkbook();
    }
    document.body.classList.toggle('print-student', !!studentOnly);
    numberPages(!!studentOnly);
    fitPages();
    window.print();
    setTimeout(function () {
      document.body.classList.remove('print-student');
      numberPages(false);
    }, 400);
  }

  async function refreshSavedList() {
    if (!bookId) return;
    try {
      var data = await api('/api/debrief/books/' + encodeURIComponent(bookId) + '/projects');
      state.savedProjects = data.projects || [];
      renderSavedStrip();
    } catch (e) { /* ignore */ }
  }

  /* ── Bootstrap ───────────────────────────────────────────── */

  async function init() {
    $('btnRefreshProposals').addEventListener('click', fetchProposals);
    $('btnCloseConfig').addEventListener('click', function () { $('configDialog').close(); });
    $('btnCancelConfig').addEventListener('click', function () { $('configDialog').close(); });
    $('configForm').addEventListener('submit', startGeneration);

    $('btnUseCustom').addEventListener('click', function () {
      var title = $('customTitle').value.trim();
      if (!title) { toast('Enter a custom project title first.', true); return; }
      openConfigDialog({
        id: 'custom',
        title: title,
        subjectTag: $('customSubject').value.trim() || 'Interdisciplinary Project',
        novelConnection: $('customConnection').value.trim() || ('Cross-curricular investigation connected to ' + ((state.book && state.book.title) || 'the novel') + '.'),
        handsOnActivity: $('customConnection').value.trim() || 'Hands-on student inquiry and report.',
        estimatedSessions: '4–5 Sessions',
        accentTheme: 'navy'
      });
    });

    $('btnClosePhoto').addEventListener('click', function () { $('photoDialog').close(); });
    $('btnPhotoSearch').addEventListener('click', searchMorePhotos);
    $('btnPhotoApplyUrl').addEventListener('click', function () {
      var url = $('photoCustomUrl').value.trim();
      if (!/^https?:\/\//i.test(url)) { toast('Enter a valid http(s) image URL.', true); return; }
      applyPhoto({ url: url, thumbUrl: url, caption: '', credit: 'External Image', source: 'custom', query: 'custom' });
    });
    $('photoFileInput').addEventListener('change', handleLocalPhotoUpload);

    $('btnEditToggle').addEventListener('click', function () {
      state.editMode = !state.editMode;
      renderWorkbook();
    });
    $('btnSaveWorkbook').addEventListener('click', saveWorkbook);
    $('btnPrintStudent').addEventListener('click', function () { printWorkbook(true); });
    $('btnPrintFull').addEventListener('click', function () { printWorkbook(false); });
    $('btnNewIdea').addEventListener('click', function () {
      setToolbarMode('setup');
      $('proposalSection').classList.remove('hidden');
      $('progressPanel').classList.add('hidden');
      if (!state.proposals.length) fetchProposals();
    });
    $('btnSavedList').addEventListener('click', function () {
      setToolbarMode('setup');
      $('proposalSection').classList.remove('hidden');
      $('progressPanel').classList.add('hidden');
    });

    if (projectId) {
      await loadProject(projectId);
    }

    if (bookId) {
      try {
        var book = await api('/api/debrief/books/' + encodeURIComponent(bookId));
        state.book = book;
        $('setupNovelHeading').textContent = book.title + (book.author ? ' — ' + book.author : '');
        $('setupNovelMeta').textContent = (book.debriefProfile && book.debriefProfile.oneSentenceHook)
          || 'Select one of the novel-linked cross-curricular projects below or define your own topic.';
        if (!state.workbook) $('barNovelTitle').textContent = book.title;
        await refreshSavedList();
        if (!projectId) {
          setToolbarMode('setup');
          fetchProposals();
        }
      } catch (e) {
        $('setupNovelHeading').textContent = 'Could not load novel';
        $('setupNovelMeta').textContent = e.message;
      }
    } else if (!projectId) {
      $('setupNovelHeading').textContent = 'Select a Novel First';
      $('setupNovelMeta').textContent = 'Open Oral Debrief Books and click "Generate Project" on any novel.';
    }
  }

  init();
})();
