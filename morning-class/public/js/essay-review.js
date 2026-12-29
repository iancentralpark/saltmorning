(function () {
  const { api, getToken, escapeHtml } = SaltApp;
  const role = 'teacher';
  const params = new URLSearchParams(location.search);
  const classId = params.get('classId') || '';
  const homeworkId = params.get('homeworkId') || '';
  const studentId = params.get('studentId') || '';
  let data = null;
  let activeId = '';
  const hidden = {};

  function $(id) { return document.getElementById(id); }
  function base() {
    return '/api/teacher/class/' + encodeURIComponent(classId) +
      '/homework/' + encodeURIComponent(homeworkId) +
      '/essays/' + encodeURIComponent(studentId);
  }
  function showError(message) { $('reviewError').textContent = message || ''; }

  function visibleComments() {
    return ((data && data.comments) || []).filter(function (c) {
      return c.status !== 'hidden' && !hidden[c.category];
    });
  }

  function render() {
    if (!data) return;
    const student = data.student || {};
    const review = data.review || {};
    const draft = data.focusDraft || {};
    $('reviewTitle').textContent = (student.name || 'Student') + ' · Draft ' + (draft.draftNo || 1);
    $('reviewStatus').textContent = (review.stage || '') + (draft.wordCount ? ' · ' + draft.wordCount + ' words' : '');
    $('reviewPrompt').textContent = (data.assignment && data.assignment.prompt) || '';
    $('reviewAiStatus').textContent = review.aiStatus === 'pending'
      ? 'AI is drafting comments…'
      : (review.aiStatus === 'failed' ? 'AI comments failed. You can retry or write your own.' : '');
    if (!$('reviewEncourage').value) $('reviewEncourage').value = review.encouragement || '';
    const comments = visibleComments();
    $('reviewEssay').innerHTML = SaltEssay.highlightEssay(draft.body || '', comments, activeId);
    $('reviewComments').innerHTML = comments.map(function (c) {
      return '<article class="essay-card ' + escapeHtml(c.category) + (c.commentId === activeId ? ' active' : '') +
        '" data-comment="' + escapeHtml(c.commentId) + '">' +
        '<strong>' + escapeHtml(SaltEssay.categoryLabel(c.category)) + '</strong>' +
        (c.errorCode ? ' <span class="muted small">[' + escapeHtml(c.errorCode) + ']</span>' : '') +
        '<div class="muted small">' + escapeHtml(c.status) + (c.source === 'ai' ? ' · AI draft' : '') + '</div>' +
        (c.quote ? '<p class="essay-quote">“' + escapeHtml(c.quote) + '”</p>' : '') +
        '<p>' + escapeHtml(c.hint) + '</p>' +
        (c.teacherNote ? '<p class="muted small">' + escapeHtml(c.teacherNote) + '</p>' : '') +
        '<div class="essay-actions">' +
        '<button type="button" class="btn btn-ghost" data-act="approve">Approve</button>' +
        '<button type="button" class="btn btn-ghost" data-act="edit">Edit</button>' +
        '<button type="button" class="btn btn-ghost" data-act="delete">Delete</button>' +
        '</div></article>';
    }).join('') || '<p class="muted">No comments yet.</p>';

    document.querySelectorAll('.essay-mark, .essay-card').forEach(function (el) {
      el.addEventListener('click', function (ev) {
        if (ev.target.closest('button')) return;
        activeId = el.getAttribute('data-comment');
        render();
      });
    });
    $('reviewComments').querySelectorAll('[data-act]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        const card = btn.closest('[data-comment]');
        const commentId = card.getAttribute('data-comment');
        const comment = (data.comments || []).find(function (c) { return c.commentId === commentId; });
        showError('');
        try {
          if (btn.dataset.act === 'approve') {
            await api(base() + '/comments/' + encodeURIComponent(commentId), {
              method: 'PATCH', body: { status: 'approved' }
            }, role);
          } else if (btn.dataset.act === 'delete') {
            await api(base() + '/comments/' + encodeURIComponent(commentId), {
              method: 'PATCH', body: { status: 'deleted' }
            }, role);
          } else if (btn.dataset.act === 'edit') {
            const next = prompt('Edit comment', comment ? comment.hint : '');
            if (next == null) return;
            await api(base() + '/comments/' + encodeURIComponent(commentId), {
              method: 'PATCH', body: { hint: next, status: 'approved' }
            }, role);
          }
          await load();
        } catch (e) { showError(e.message); }
      });
    });
  }

  async function load() {
    data = await api(base(), {}, role);
    render();
  }

  async function send(mode) {
    showError('');
    try {
      for (const comment of (data.comments || [])) {
        if (hidden[comment.category] && comment.status !== 'deleted' && comment.status !== 'sent') {
          await api(base() + '/comments/' + encodeURIComponent(comment.commentId), {
            method: 'PATCH', body: { status: 'hidden' }
          }, role);
        } else if (!hidden[comment.category] && comment.status === 'draft') {
          await api(base() + '/comments/' + encodeURIComponent(comment.commentId), {
            method: 'PATCH', body: { status: 'approved' }
          }, role);
        }
      }
      data = await api(base() + '/send', {
        method: 'POST',
        body: { mode: mode, encouragement: $('reviewEncourage').value }
      }, role);
      render();
    } catch (e) { showError(e.message); }
  }

  if (!getToken(role) || !classId || !homeworkId || !studentId) {
    location.replace('/teacher');
    return;
  }
  $('reviewBackLink').href = '/teacher#/class/' + encodeURIComponent(classId) + '/homework';

  $('reviewGenerateBtn').addEventListener('click', async function () {
    showError('');
    $('reviewAiStatus').textContent = 'AI is drafting comments…';
    try {
      data = await api(base() + '/generate', { method: 'POST', body: {} }, role);
      render();
    } catch (e) { showError(e.message); }
  });
  $('reviewApproveBtn').addEventListener('click', async function () {
    showError('');
    try {
      for (const comment of (data.comments || [])) {
        if (hidden[comment.category] && comment.status !== 'deleted' && comment.status !== 'sent') {
          await api(base() + '/comments/' + encodeURIComponent(comment.commentId), {
            method: 'PATCH', body: { status: 'hidden' }
          }, role);
        } else if (!hidden[comment.category] && comment.status === 'draft') {
          await api(base() + '/comments/' + encodeURIComponent(comment.commentId), {
            method: 'PATCH', body: { status: 'approved' }
          }, role);
        }
      }
      await load();
    } catch (e) { showError(e.message); }
  });
  document.querySelectorAll('[data-hide-cat]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      const cat = btn.getAttribute('data-hide-cat');
      hidden[cat] = !hidden[cat];
      btn.classList.toggle('active', hidden[cat]);
      render();
    });
  });
  $('reviewAddBtn').addEventListener('click', async function () {
    const quote = String(window.getSelection() || '').trim();
    const hint = prompt('Comment for the student');
    if (!hint) return;
    showError('');
    try {
      await api(base() + '/comments', {
        method: 'POST',
        body: { quote: quote, hint: hint, category: 'logic' }
      }, role);
      await load();
    } catch (e) { showError(e.message); }
  });
  $('reviewSendAllBtn').addEventListener('click', function () { send('all'); });
  $('reviewSendStageBtn').addEventListener('click', function () { send('stage1'); });
  $('reviewSendStage2Btn').addEventListener('click', function () { send('stage2'); });
  $('reviewCloseBtn').addEventListener('click', async function () {
    showError('');
    try {
      data = await api(base() + '/close', { method: 'POST', body: {} }, role);
      render();
    } catch (e) { showError(e.message); }
  });

  load().catch(function (e) {
    showError(e.message);
    $('reviewStatus').textContent = 'Could not load this essay.';
  });
  if (params) {
    setInterval(function () {
      if (data && data.review && data.review.aiStatus === 'pending') load().catch(function () {});
    }, 2500);
  }
})();
