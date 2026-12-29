(function () {
  const { api, getToken, escapeHtml } = SaltApp;
  const role = 'student';
  const params = new URLSearchParams(location.search);
  const homeworkId = params.get('homeworkId') || '';
  let workspace = null;
  let activeId = '';
  let saveTimer = null;
  let paraIndex = 0;

  function $(id) { return document.getElementById(id); }

  function wordCount(text) {
    return String(text || '').trim().split(/\s+/).filter(Boolean).length;
  }

  function showError(message) {
    $('essayError').textContent = message || '';
  }

  function renderComments() {
    const box = $('essayComments');
    const comments = (workspace && workspace.comments) || [];
    const stage = workspace && workspace.review ? workspace.review.stage : '';
    if (!comments.length) {
      box.innerHTML = '';
      if (stage === 'submitted' || stage === 'resubmitted') {
        $('essayCommentHelp').textContent = 'Your teacher is reviewing this draft.';
      } else if (stage === 'closed') {
        $('essayCommentHelp').textContent = 'This essay is done.';
      } else {
        $('essayCommentHelp').textContent = 'Your teacher will send comments after you submit.';
      }
      return;
    }
    $('essayCommentHelp').textContent = workspace.canEdit
      ? 'Read each comment, then revise your draft.'
      : 'Your teacher sent these comments.';
    box.innerHTML = comments.map(function (c) {
      return '<article class="essay-card ' + escapeHtml(c.category) + (c.commentId === activeId ? ' active' : '') +
        '" data-comment="' + escapeHtml(c.commentId) + '">' +
        '<strong>' + escapeHtml(SaltEssay.categoryLabel(c.category)) + '</strong>' +
        (c.quote ? '<p class="essay-quote">“' + escapeHtml(c.quote) + '”</p>' : '') +
        '<p>' + escapeHtml(c.hint) + '</p></article>';
    }).join('');
    box.querySelectorAll('[data-comment]').forEach(function (card) {
      card.addEventListener('click', function () {
        activeId = card.getAttribute('data-comment');
        render();
      });
    });
  }

  function renderParagraphTabs(body) {
    const tabs = $('essayParaTabs');
    const parts = SaltEssay.paragraphs(body);
    if (parts.length < 2) {
      tabs.innerHTML = '';
      return parts;
    }
    tabs.innerHTML = parts.map(function (_, i) {
      return '<button type="button" class="btn btn-ghost' + (i === paraIndex ? ' active' : '') +
        '" data-para="' + i + '">Paragraph ' + (i + 1) + '</button>';
    }).join('');
    tabs.querySelectorAll('[data-para]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        paraIndex = Number(btn.getAttribute('data-para')) || 0;
        render();
        focusParagraph(body, paraIndex);
      });
    });
    return parts;
  }

  function focusParagraph(body, index) {
    const target = document.getElementById('essay-para-' + index);
    if (target) target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const editor = $('essayEditor');
    if (!workspace || !workspace.canEdit || editor.classList.contains('hidden')) return;
    const start = SaltEssay.paragraphStart(editor.value || body || '', index);
    editor.focus();
    editor.setSelectionRange(start, start);
    const line = String(editor.value || '').slice(0, start).split('\n').length;
    editor.scrollTop = Math.max(0, (line - 1) * 24);
  }

  function render() {
    if (!workspace) return;
    const review = workspace.review || {};
    const draft = workspace.currentDraft || {};
    const previous = workspace.previousDraft;
    $('essayTitle').textContent = 'Essay homework';
    $('essayStatus').textContent = review.status || '';
    $('essayPrompt').textContent = (workspace.assignment && workspace.assignment.prompt) || '';
    if (review.encouragement) {
      $('essayBanner').textContent = review.encouragement;
      $('essayBanner').classList.remove('hidden');
    } else {
      $('essayBanner').classList.add('hidden');
    }

    const revising = !!(previous && workspace.canEdit);
    const readBody = revising ? previous.body : (draft.body || '');
    renderParagraphTabs(revising ? previous.body : draft.body);
    $('essayLeftTitle').textContent = revising ? 'Draft ' + previous.draftNo : 'Your draft';
    $('essayRead').innerHTML = SaltEssay.highlightEssay(
      revising ? readBody : (workspace.canEdit ? '' : readBody),
      workspace.comments,
      activeId
    );
    if (workspace.canEdit) {
      $('essayEditor').classList.remove('hidden');
      if (revising) $('essayRead').classList.remove('hidden');
      else $('essayRead').classList.add('hidden');
      if ($('essayEditor').dataset.loaded !== String(draft.draftNo)) {
        $('essayEditor').value = draft.body || '';
        $('essayEditor').dataset.loaded = String(draft.draftNo);
      }
    } else {
      $('essayEditor').classList.add('hidden');
      $('essayRead').classList.remove('hidden');
      $('essayRead').innerHTML = SaltEssay.highlightEssay(readBody, workspace.comments, activeId);
    }
    $('essayWordCount').textContent = wordCount(workspace.canEdit ? $('essayEditor').value : readBody) + ' words';
    $('essaySaveBtn').disabled = !workspace.canEdit;
    $('essaySubmitBtn').disabled = !workspace.canSubmit;
    $('essaySaveBtn').classList.toggle('hidden', !workspace.canEdit);
    $('essaySubmitBtn').classList.toggle('hidden', !workspace.canSubmit);
    $('essaySubmitBtn').textContent = (draft.draftNo || 1) > 1 ? 'Submit revision' : 'Submit draft';
    renderComments();
    document.querySelectorAll('.essay-mark').forEach(function (mark) {
      mark.addEventListener('click', function () {
        activeId = mark.getAttribute('data-comment');
        render();
      });
    });
  }

  async function load() {
    workspace = await api('/api/student/essays/' + encodeURIComponent(homeworkId), {}, role);
    render();
  }

  async function saveDraft() {
    if (!workspace || !workspace.canEdit) return;
    showError('');
    await api('/api/student/essays/' + encodeURIComponent(homeworkId) + '/draft', {
      method: 'PUT',
      body: { body: $('essayEditor').value }
    }, role);
    $('essayWordCount').textContent = wordCount($('essayEditor').value) + ' words';
  }

  if (!getToken(role) || !homeworkId) {
    location.replace(homeworkId ? '/' : '/student');
    return;
  }

  $('essayEditor').addEventListener('input', function () {
    $('essayWordCount').textContent = wordCount($('essayEditor').value) + ' words';
    if (workspace && !(workspace.previousDraft && workspace.canEdit)) {
      renderParagraphTabs($('essayEditor').value);
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { saveDraft().catch(function (e) { showError(e.message); }); }, 800);
  });
  $('essaySaveBtn').addEventListener('click', function () {
    saveDraft().catch(function (e) { showError(e.message); });
  });
  $('essaySubmitBtn').addEventListener('click', async function () {
    showError('');
    try {
      if (workspace && workspace.canEdit) await saveDraft();
      workspace = await api('/api/student/essays/' + encodeURIComponent(homeworkId) + '/submit', {
        method: 'POST',
        body: {}
      }, role);
      $('essayEditor').dataset.loaded = '';
      render();
    } catch (e) {
      showError(e.message);
    }
  });

  load().catch(function (e) {
    showError(e.message);
    $('essayStatus').textContent = 'Could not load this essay.';
  });
})();
