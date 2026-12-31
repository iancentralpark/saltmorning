(function (global) {
  const SECTION_KEYS = {
    basic: 'sr.section.basic',
    parents: 'sr.section.parents',
    gradebook: 'sr.section.gradebook',
    schedule: 'sr.section.schedule',
    medical: 'sr.section.medical'
  };
  const SECTION_FALLBACK = {
    basic: 'Basic info',
    parents: 'Parents',
    gradebook: 'Gradebook',
    schedule: 'Schedule & attendance',
    medical: 'Medical'
  };

  let role = 'admin';
  function isAdminLike() {
    return role === 'admin' || role === 'principal' || role === 'staff';
  }
  let readonly = false;
  let api = null;
  let escapeHtml = null;
  let $ = null;
  let mountEl = null;
  let classes = [];

  let students = [];
  let activeId = null;
  let activeStudent = null;
  let activeSection = 'basic';
  let linkedParents = [];
  let liveGrades = null;
  let listFilter = { q: '', classId: '', status: '' };

  function t(key, fallback) {
    return global.SaltI18n ? SaltI18n.t(key, fallback) : (fallback || key);
  }

  function sectionLabel(key) {
    return t(SECTION_KEYS[key] || key, SECTION_FALLBACK[key] || key);
  }

  function showSaveToast(message, isError) {
    let toast = document.getElementById('srSaveToast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'srSaveToast';
      toast.className = 'sr-save-toast hidden';
      document.body.appendChild(toast);
    }
    toast.textContent = message || t('common.saved', 'Saved.');
    toast.classList.toggle('is-error', !!isError);
    toast.classList.remove('hidden');
    clearTimeout(showSaveToast._timer);
    showSaveToast._timer = setTimeout(() => toast.classList.add('hidden'), 2500);
    const errEl = mountEl && mountEl.querySelector('.sr-save-error');
    if (errEl) {
      errEl.style.color = isError ? '#dc2626' : '#16a34a';
      errEl.textContent = message || '';
    }
  }

  function apiBase() {
    return isAdminLike() ? '/api/admin/students' : '/api/teacher/students';
  }

  function canIssueTranscript() {
    // Teachers never issue official transcripts; Admin always can;
    // Faculty need admin.transcript (plus Students tab access).
    if (!isAdminLike()) return false;
    if (role === 'admin') return true;
    const profile = (global.SaltApp && SaltApp.getProfile)
      ? (SaltApp.getProfile(role) || {})
      : {};
    if (global.SaltApp && typeof SaltApp.hasPermission === 'function') {
      return SaltApp.hasPermission(Object.assign({ role: role }, profile), 'admin.transcript');
    }
    const perms = Array.isArray(profile.permissions) ? profile.permissions : [];
    return perms.includes('*') || perms.indexOf('admin.transcript') >= 0;
  }

  function uiLang() {
    try {
      return (global.SaltI18n && SaltI18n.getLang && SaltI18n.getLang() === 'ko') ? 'ko' : 'en';
    } catch (_) {
      return 'en';
    }
  }

  async function downloadOfficialTranscript() {
    if (!activeStudent || !activeStudent.studentId) return;
    const btn = mountEl && mountEl.querySelector('.sr-transcript-btn');
    const prev = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = t('sr.transcript.working', 'Generating…');
    }
    const lang = uiLang();
    const path = apiBase() + '/' + encodeURIComponent(activeStudent.studentId) +
      '/transcript/pdf?lang=' + encodeURIComponent(lang);
    try {
      const token = global.SaltApp && SaltApp.getToken ? SaltApp.getToken(role) : '';
      const res = await fetch((global.SaltApp && SaltApp.API ? SaltApp.API : '') + path, {
        headers: {
          Accept: 'application/pdf, text/html',
          Authorization: token ? ('Bearer ' + token) : ''
        }
      });
      const contentType = String(res.headers.get('Content-Type') || '');
      if (!res.ok) {
        let msg = 'Could not generate transcript.';
        try {
          const err = await res.json();
          if (err && err.error) msg = err.error;
        } catch (_) { /* ignore */ }
        throw new Error(msg);
      }
      const blob = await res.blob();
      if (contentType.indexOf('application/pdf') >= 0 || (blob.type && blob.type.indexOf('pdf') >= 0)) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const safeName = String(activeStudent.name || 'Student').replace(/[^\w.-]+/g, '_');
        a.href = url;
        a.download = 'Official_Transcript_' + activeStudent.studentId + '_' + safeName + '.pdf';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        showSaveToast(t('sr.transcript.done', 'Transcript downloaded.'));
      } else {
        // HTML fallback — open printable official sheet
        const url = URL.createObjectURL(blob);
        const win = window.open(url, '_blank');
        if (!win) {
          // popup blocked: navigate same tab
          location.href = url;
        } else {
          setTimeout(() => {
            try { win.focus(); win.print(); } catch (_) { /* ignore */ }
          }, 600);
        }
        showSaveToast(t('sr.transcript.printHint', 'Opened printable transcript — use Save as PDF.'));
      }
    } catch (e) {
      showSaveToast(e.message || t('sr.transcript.fail', 'Could not generate transcript.'), true);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prev;
      }
    }
  }

  function photoUrl(path) {
    if (!path) return '';
    return path + (path.includes('?') ? '&' : '?') + 'v=' + Date.now();
  }

  function avatarHtml(student, cls) {
    const name = student && student.name ? student.name : '?';
    const initials = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    if (student && student.photoPath) {
      return '<img class="' + cls + '" src="' + escapeHtml(photoUrl(student.photoPath)) + '" alt="">';
    }
    return '<span class="' + cls + ' sr-avatar-fallback">' + escapeHtml(initials) + '</span>';
  }

  function fieldRowHtml(field, index, canEdit) {
    const label = escapeHtml(field.label || '');
    const value = escapeHtml(field.value || '');
    if (!canEdit) {
      return (
        '<div class="sr-field-read">' +
        '<div class="sr-field-label">' + label + '</div>' +
        '<div class="sr-field-value">' + (value || '<span class="muted">—</span>') + '</div>' +
        '</div>'
      );
    }
    return (
      '<div class="sr-field-edit" data-field-index="' + index + '">' +
      '<input type="text" class="sr-field-label-input" value="' + label + '" placeholder="Label">' +
      '<textarea class="sr-field-value-input" rows="2" placeholder="Value">' + value + '</textarea>' +
      '<button type="button" class="btn btn-ghost sr-field-remove" title="Remove">✕</button>' +
      '</div>'
    );
  }

  function renderSectionFields(section) {
    const fields = (activeStudent && activeStudent.fields && activeStudent.fields[section]) || [];
    const canEdit = !readonly;
    let html = '<div class="sr-fields" data-section="' + section + '">';
    fields.forEach((f, i) => { html += fieldRowHtml(f, i, canEdit); });
    html += '</div>';
    if (canEdit) {
      html += '<button type="button" class="btn btn-ghost sr-add-field" data-section="' + section + '">+ Add field</button>';
    }
    return html;
  }

  function collectFields(section) {
    const wrap = mountEl.querySelector('.sr-fields[data-section="' + section + '"]');
    if (!wrap) return [];
    const out = [];
    wrap.querySelectorAll('.sr-field-edit').forEach((row, idx) => {
      out.push({
        label: row.querySelector('.sr-field-label-input').value.trim(),
        value: row.querySelector('.sr-field-value-input').value.trim(),
        sortOrder: idx
      });
    });
    return out;
  }

  function renderDetail() {
    const detail = mountEl.querySelector('.sr-detail');
    if (!detail) return;

    if (!activeStudent) {
      detail.innerHTML = '<p class="muted sr-detail-empty">Select a student or add a new one.</p>';
      return;
    }

    const s = activeStudent;
    const p = s.profile || {};
    const canEdit = !readonly;

    const sectionKeys = Object.keys(SECTION_KEYS).filter((key) => {
      if (key === 'parents' && !isAdminLike()) return false;
      return true;
    });
    if (activeSection === 'parents' && !isAdminLike()) activeSection = 'basic';

    let tabs = sectionKeys.map((key) =>
      '<button type="button" class="sr-section-tab' + (activeSection === key ? ' active' : '') +
      '" data-section="' + key + '">' + escapeHtml(sectionLabel(key)) + '</button>'
    ).join('');

    let body = '';
    if (activeSection === 'basic') {
      body =
        '<div class="sr-photo-row">' +
        '<div class="sr-photo-box">' + avatarHtml(s, 'sr-photo-lg') + '</div>' +
        (canEdit ? (
          '<label class="btn btn-ghost sr-photo-upload">' +
          'Upload photo' +
          '<input type="file" accept="image/jpeg,image/png,image/webp" class="sr-photo-input hidden">' +
          '</label>'
        ) : '') +
        '<div class="sr-photo-error error"></div>' +
        '</div>' +
        '<div class="sr-form-grid">' +
        (canEdit ? (
          '<input type="hidden" class="sr-input" data-key="studentId" value="' + escapeHtml(s.studentId || '') + '">' +
          nameFieldsHtml(s) +
          '<label>Student ID <input class="sr-input" data-key="studentIdDisplay" value="' + escapeHtml(s.studentId || '') + '" readonly></label>' +
          '<label>Class <select class="sr-input" data-key="classId">' +
          '<option value="">— Not assigned (registry) —</option>' +
          classes.map((c) =>
            '<option value="' + escapeHtml(c.classId) + '"' + (s.classId === c.classId ? ' selected' : '') + '>' +
            escapeHtml(c.name) + ' (' + escapeHtml(c.classId) + ')</option>'
          ).join('') +
          '</select></label>' +
          '<label>Status <select class="sr-input" data-key="status">' +
          ['Enrolled', 'Inactive', 'Withdrawn'].map((st) =>
            '<option value="' + st + '"' + (s.status === st ? ' selected' : '') + '>' + st + '</option>'
          ).join('') +
          '</select></label>' +
          loginFieldsHtml(s) +
          (s.studentId && isAdminLike()
            ? '<div class="sr-span2"><button type="button" class="btn btn-ghost sr-reset-pw" data-role="student" data-id="' +
              escapeHtml(s.studentId) + '">' +
              escapeHtml(t('sr.resetPassword', 'Reset password (temp + force change)')) +
              '</button></div>'
            : '') +
          '<label>Date of birth <input class="sr-input" data-key="dateOfBirth" type="date" value="' + escapeHtml(p.dateOfBirth || '') + '"></label>' +
          '<label>Gender <input class="sr-input" data-key="gender" value="' + escapeHtml(p.gender || '') + '"></label>' +
          '<label>Nationality <input class="sr-input" data-key="nationality" value="' + escapeHtml(p.nationality || '') + '"></label>' +
          '<label>Grade level <input class="sr-input" data-key="gradeLevel" value="' + escapeHtml(p.gradeLevel || '') + '"></label>' +
          '<label>Enrolled date <input class="sr-input" data-key="enrolledDate" type="date" value="' + escapeHtml(p.enrolledDate || '') + '"></label>' +
          '<label>Previous school <input class="sr-input" data-key="previousSchool" value="' + escapeHtml(p.previousSchool || '') + '"></label>' +
          '<label>Phone <input class="sr-input" data-key="phone" value="' + escapeHtml(p.phone || '') + '"></label>' +
          '<label>Email <input class="sr-input" data-key="email" type="email" value="' + escapeHtml(p.email || '') + '"></label>' +
          '<label class="sr-span2">Address <input class="sr-input" data-key="address" value="' + escapeHtml(p.address || '') + '"></label>' +
          '<label class="sr-span2">Notes <textarea class="sr-input" data-key="notes" rows="3">' + escapeHtml(p.notes || '') + '</textarea></label>'
        ) : (
          '<div class="sr-read-grid">' +
          nameReadRows(s) +
          readRow('Student ID', s.studentId) +
          readRow('Class', s.className || s.classId || '—') +
          readRow('Status', s.status) +
          readRow('Date of birth', p.dateOfBirth) +
          readRow('Gender', p.gender) +
          readRow('Nationality', p.nationality) +
          readRow('Grade level', p.gradeLevel) +
          readRow('Previous school', p.previousSchool) +
          readRow('Phone', p.phone) +
          readRow('Email', p.email) +
          readRow('Address', p.address) +
          readRow('Notes', p.notes) +
          '</div>'
        )) +
        '</div>';
    } else if (activeSection === 'parents') {
      const familyContacts = canEdit
        ? ('<div class="sr-family-contacts">' +
          '<h4 class="sr-subsection-title">Family &amp; emergency contacts</h4>' +
          '<p class="muted small">Quick contact info on the student record (separate from parent login accounts below).</p>' +
          '<div class="sr-form-grid">' +
          '<label>Parent name <input class="sr-input" data-key="parentName" value="' + escapeHtml(p.parentName || '') + '"></label>' +
          '<label>Parent phone <input class="sr-input" data-key="parentPhone" value="' + escapeHtml(p.parentPhone || '') + '"></label>' +
          '<label>Parent email <input class="sr-input" data-key="parentEmail" type="email" value="' + escapeHtml(p.parentEmail || '') + '"></label>' +
          '<label>Emergency contact <input class="sr-input" data-key="emergencyContact" value="' + escapeHtml(p.emergencyContact || '') + '"></label>' +
          '<label>Emergency phone <input class="sr-input" data-key="emergencyPhone" value="' + escapeHtml(p.emergencyPhone || '') + '"></label>' +
          '</div></div>')
        : ('<div class="sr-family-contacts">' +
          '<h4 class="sr-subsection-title">Family &amp; emergency contacts</h4>' +
          '<div class="sr-read-grid">' +
          readRow('Parent', p.parentName) +
          readRow('Parent phone', p.parentPhone) +
          readRow('Parent email', p.parentEmail) +
          readRow('Emergency', p.emergencyContact) +
          readRow('Emergency phone', p.emergencyPhone) +
          '</div></div>');
      if (!s.studentId) {
        body = familyContacts + '<p class="muted" style="margin-top:1rem">Save the student first, then link parent accounts.</p>';
      } else if (readonly) {
        body = familyContacts + (linkedParents.length
          ? '<h4 class="sr-subsection-title">Linked parent accounts</h4><div class="sr-parent-list">' + linkedParents.map((lp) =>
            '<div class="sr-parent-card">' +
            '<strong>' + escapeHtml(lp.name || lp.parentId) + '</strong>' +
            '<div class="muted small">' + escapeHtml(lp.relationship || 'Guardian') +
            (lp.loginId ? ' · ' + escapeHtml(lp.loginId) : '') + '</div>' +
            '</div>'
          ).join('') + '</div>'
          : '<p class="muted">No parent accounts linked.</p>');
      } else {
        body =
          familyContacts +
          '<h4 class="sr-subsection-title">Linked parent accounts</h4>' +
          '<div class="sr-parent-list" id="srParentList">' +
          (linkedParents.length
            ? linkedParents.map((p) => {
              const rel = p.relationship || 'Guardian';
              const relOpts = ['Guardian', 'Mother', 'Father', 'Other'].map((r) =>
                '<option value="' + r + '"' + (rel === r ? ' selected' : '') + '>' + r + '</option>'
              ).join('');
              return '<div class="sr-parent-card" data-parent-id="' + escapeHtml(p.parentId) + '">' +
                '<div class="sr-parent-card-main">' +
                '<strong>' + escapeHtml(p.name || p.parentId) + '</strong>' +
                '<div class="muted small">' +
                (p.loginId ? 'login ' + escapeHtml(p.loginId) : escapeHtml(p.parentId)) +
                (p.phone ? ' · ' + escapeHtml(p.phone) : '') +
                '</div>' +
                '<label class="sr-parent-rel-edit muted small">Relationship ' +
                '<select class="sr-parent-rel-select" data-parent-id="' + escapeHtml(p.parentId) + '">' +
                relOpts + '</select></label>' +
                '</div>' +
                '<div style="display:flex;flex-direction:column;gap:0.35rem;align-items:flex-end">' +
                '<button type="button" class="btn btn-ghost sr-unlink-parent" data-parent-id="' +
                escapeHtml(p.parentId) + '">Unlink</button>' +
                (isAdminLike()
                  ? '<button type="button" class="btn btn-ghost sr-reset-pw" data-role="parent" data-id="' +
                    escapeHtml(p.parentId) + '">' +
                    escapeHtml(t('sr.resetPasswordShort', 'Reset PW')) +
                    '</button>' +
                    '<button type="button" class="btn btn-ghost sr-deactivate-parent" data-id="' +
                    escapeHtml(p.parentId) + '">' +
                    escapeHtml(t('sr.deactivateParent', 'Deactivate')) +
                    '</button>'
                  : '') +
                '</div>' +
                '</div>';
            }).join('')
            : '<p class="muted">No parent accounts linked yet.</p>') +
          '</div>' +
          '<h4 class="sr-subsection-title">Link or create parent</h4>' +
          '<p class="muted small">Already have a parent login (e.g. sibling)? Search and link below — do not create again. ' +
          'New family: fill Name + Login ID + Password, then Link parent.</p>' +
          '<div class="sr-form-grid sr-parent-link-form" autocomplete="off">' +
          '<label class="sr-span2">Find existing parent <input class="sr-parent-search" type="search" ' +
          'placeholder="Name / login / phone" list="srParentOptions" autocomplete="off" ' +
          'autocapitalize="off" spellcheck="false">' +
          '<datalist id="srParentOptions"></datalist></label>' +
          '<input type="hidden" class="sr-parent-id" value="" autocomplete="off">' +
          '<label>Name (new only) <input class="sr-parent-name" placeholder="Required if creating" ' +
          'autocomplete="off" name="salt_parent_name"></label>' +
          '<label>Login ID (new only) <input class="sr-parent-login" placeholder="e.g. onyumom" ' +
          'autocomplete="off" name="salt_parent_login" autocapitalize="off" spellcheck="false"></label>' +
          '<label>Password (new only) <input class="sr-parent-password" type="password" ' +
          'placeholder="Required for new" autocomplete="new-password" name="salt_parent_password"></label>' +
          '<label>Relationship <select class="sr-parent-rel" autocomplete="off">' +
          '<option value="Guardian">Guardian</option>' +
          '<option value="Mother">Mother</option>' +
          '<option value="Father">Father</option>' +
          '<option value="Other">Other</option>' +
          '</select></label>' +
          '<label>Phone <input class="sr-parent-phone" type="tel" autocomplete="off" name="salt_parent_phone"></label>' +
          '<label>Email <input class="sr-parent-email" type="email" autocomplete="off" name="salt_parent_email"></label>' +
          '</div>' +
          '<div style="margin-top:0.75rem">' +
          '<button type="button" class="btn btn-primary sr-link-parent-btn">Link parent</button>' +
          '</div>' +
          '<div class="error sr-parent-error" style="margin-top:0.5rem"></div>';
      }
    } else if (activeSection === 'gradebook') {
      body =
        '<div class="sr-grades-live" id="srGradesLive"><p class="muted">' +
        escapeHtml(t('common.loading', 'Loading…')) + '</p></div>' +
        '<h4 class="sr-subsection-title">' + escapeHtml(t('sr.gradebook.notesTitle', 'Placement / admin notes')) + '</h4>' +
        '<p class="muted small">' + escapeHtml(t('sr.gradebook.notesHelp',
          'Optional notes (placement, ESL level). Live class grades are shown above from the teacher gradebook.')) + '</p>' +
        renderSectionFields('gradebook');
    } else if (activeSection === 'schedule') {
      if (!activeStudent.studentId) {
        body = '<p class="muted">Save the student first to add a weekly timetable.</p>' + renderSectionFields('schedule');
      } else {
        body =
          '<div class="sr-tt-mount"></div>' +
          '<h4 class="sr-subsection-title">Attendance &amp; transport notes</h4>' +
          renderSectionFields('schedule');
      }
    } else {
      body = renderSectionFields(activeSection);
      if (!readonly && activeSection !== 'gradebook' && activeSection !== 'medical') {
        body += '<p class="muted small">Additional admin notes for this section.</p>';
      }
    }

    detail.innerHTML =
      '<div class="sr-detail-head">' +
      '<div class="sr-detail-title">' + avatarHtml(s, 'sr-photo-sm') +
      '<div><strong>' + escapeHtml(s.name || 'New student') + '</strong>' +
      '<div class="muted small">' + escapeHtml(s.studentId || 'Not saved yet') +
      (s.className ? ' · ' + escapeHtml(s.className) : '') +
      (s.status ? ' · <span class="sr-status-chip sr-status-' + escapeHtml(String(s.status).toLowerCase()) + '">' +
        escapeHtml(s.status) + '</span>' : '') +
      '</div></div></div>' +
      '<div class="sr-detail-actions">' +
      (s.studentId && canIssueTranscript()
        ? '<button type="button" class="btn btn-ghost sr-transcript-btn" title="' +
          escapeHtml(t('sr.transcript.title', 'Official Transcript (PDF)')) + '">' +
          escapeHtml(t('sr.transcript.btn', '📄 Official Transcript')) + '</button>'
        : '') +
      (canEdit ? '<button type="button" class="btn btn-primary sr-save-btn">' +
        escapeHtml(t('common.save', 'Save')) + '</button>' : '') +
      (canEdit && s.studentId && s.status !== 'Withdrawn'
        ? '<button type="button" class="btn btn-danger sr-withdraw-btn">Delete</button>' : '') +
      (canEdit && s.studentId && s.status === 'Withdrawn'
        ? '<button type="button" class="btn btn-ok sr-restore-btn">Restore</button>' +
          '<button type="button" class="btn btn-danger sr-purge-btn">Permanently delete</button>' : '') +
      '</div>' +
      '</div>' +
      '<div class="sr-section-tabs">' + tabs + '</div>' +
      '<div class="sr-section-body">' + body + '</div>' +
      '<div class="sr-save-error error"></div>';

    bindDetailEvents();
    mountScheduleTimetable();
    if (activeSection === 'gradebook' && activeStudent && activeStudent.studentId) {
      loadLiveGrades(activeStudent.studentId);
    }
  }

  function renderLiveGrades(mount) {
    if (!mount) return;
    if (!liveGrades) {
      mount.innerHTML = '<p class="muted">' + escapeHtml(t('common.loading', 'Loading…')) + '</p>';
      return;
    }
    if (liveGrades.message && !(liveGrades.subjects || []).length) {
      mount.innerHTML = '<p class="muted">' + escapeHtml(liveGrades.message) + '</p>';
      return;
    }
    const terms = liveGrades.terms || [];
    const termOpts = (terms.length ? terms : [liveGrades.term || 'Term1']).map((term) =>
      '<option value="' + escapeHtml(term) + '"' +
      (term === liveGrades.term ? ' selected' : '') + '>' + escapeHtml(term) + '</option>'
    ).join('');
    let html =
      '<div class="sr-grades-live-head">' +
      '<div><strong>' + escapeHtml(t('sr.gradebook.liveTitle', 'Class gradebook')) + '</strong>' +
      '<div class="muted small">' + escapeHtml(liveGrades.className || liveGrades.classId || '') + '</div></div>' +
      '<label class="muted small">' + escapeHtml(t('sr.gradebook.term', 'Term')) + ' ' +
      '<select class="sr-grades-term" id="srGradesTerm">' + termOpts + '</select></label>' +
      '</div>';
    const subjects = liveGrades.subjects || [];
    if (!subjects.length) {
      html += '<p class="muted">' + escapeHtml(t('sr.gradebook.empty', 'No grades recorded yet.')) + '</p>';
    } else {
      html += subjects.map((subj) => {
        const final = subj.finalGrade == null || subj.finalGrade === ''
          ? '—'
          : (Number(subj.finalGrade).toFixed(1) + '%');
        const chips = (subj.recent || []).filter((r) => r.score != null && r.score !== '').map((r) =>
          '<span class="sr-grade-chip" title="' + escapeHtml(r.date || '') + '">' +
          escapeHtml(r.title) + ': ' + escapeHtml(String(r.score)) +
          (r.maxScore != null ? '/' + escapeHtml(String(r.maxScore)) : '') +
          '</span>'
        ).join('');
        return '<div class="sr-grade-subject">' +
          '<div class="sr-grade-subject-head">' +
          '<strong>' + escapeHtml(subj.subject) + '</strong>' +
          '<span class="sr-grade-final">' + escapeHtml(final) + '</span>' +
          '</div>' +
          (chips ? '<div class="sr-grade-recent">' + chips + '</div>' :
            '<div class="muted small">' + escapeHtml(t('sr.gradebook.noScores', 'No scored assessments yet.')) + '</div>') +
          '</div>';
      }).join('');
    }
    mount.innerHTML = html;
    const sel = mount.querySelector('#srGradesTerm');
    if (sel) {
      sel.addEventListener('change', () => {
        if (activeStudent && activeStudent.studentId) {
          loadLiveGrades(activeStudent.studentId, sel.value);
        }
      });
    }
  }

  async function loadLiveGrades(studentId, term) {
    const mount = mountEl && mountEl.querySelector('#srGradesLive');
    if (!mount || !isAdminLike()) return;
    mount.innerHTML = '<p class="muted">' + escapeHtml(t('common.loading', 'Loading…')) + '</p>';
    try {
      const q = term ? ('?term=' + encodeURIComponent(term)) : '';
      liveGrades = await api('/api/admin/students/' + encodeURIComponent(studentId) + '/grades' + q, {}, role);
      if (activeSection === 'gradebook') renderLiveGrades(mount);
    } catch (e) {
      liveGrades = null;
      mount.innerHTML = '<p class="error">' + escapeHtml(e.message || 'Failed to load grades') + '</p>';
    }
  }

  function mountScheduleTimetable() {
    if (activeSection !== 'schedule' || !activeStudent || !activeStudent.studentId) return;
    if (typeof global.SaltTimetable === 'undefined') return;
    const ttMount = mountEl.querySelector('.sr-tt-mount');
    if (!ttMount) return;
    if (!readonly) {
      api(
        (isAdminLike() ? '/api/admin/timetable/students/' : '/api/teacher/timetable/students/') +
        encodeURIComponent(activeStudent.studentId),
        {},
        role
      ).then((data) => {
        global.SaltTimetable.renderEditor(ttMount, {
          ownerType: 'student',
          ownerId: activeStudent.studentId,
          ownerName: activeStudent.name,
          classId: activeStudent.classId || '',
          timetable: data.timetable,
          readonly: false
        });
      }).catch((e) => {
        ttMount.innerHTML = '<p class="muted">' + escapeHtml(e.message) + '</p>';
      });
    } else {
      global.SaltTimetable.renderReadOnly(ttMount, 'student', activeStudent.studentId, activeStudent.name);
    }
  }

  function readRow(label, value) {
    return '<div class="sr-field-read"><div class="sr-field-label">' + escapeHtml(label) +
      '</div><div class="sr-field-value">' + (value ? escapeHtml(value) : '<span class="muted">—</span>') + '</div></div>';
  }

  function renderList() {
    const list = mountEl.querySelector('.sr-list');
    if (!list) return;

    if (!students.length) {
      list.innerHTML = '<p class="muted">No students found.</p>';
      return;
    }

    let html = '<div class="sr-list-items">';
    students.forEach((s) => {
      const active = s.studentId === activeId ? ' active' : '';
      const status = s.status || 'Enrolled';
      html +=
        '<button type="button" class="sr-list-item' + active + '" data-id="' + escapeHtml(s.studentId) + '">' +
        avatarHtml(s, 'sr-photo-xs') +
        '<div class="sr-list-meta">' +
        '<strong>' + escapeHtml(s.name) + '</strong>' +
        '<span class="muted small">' + escapeHtml(s.className || 'Unassigned') +
        (s.gradeLevel ? ' · ' + escapeHtml(s.gradeLevel) : '') + '</span>' +
        (isAdminLike()
          ? '<span class="sr-status-chip sr-status-' + escapeHtml(String(status).toLowerCase()) + '">' +
            escapeHtml(status) + '</span>'
          : '') +
        '</div></button>';
    });
    html += '</div>';
    list.innerHTML = html;

    list.querySelectorAll('.sr-list-item').forEach((btn) => {
      btn.addEventListener('click', () => openStudent(btn.dataset.id));
    });
  }

  function renderShell() {
    if (!mountEl) return;
    const canCreate = !readonly;
    mountEl.innerHTML =
      '<div class="sr-layout">' +
      '<aside class="sr-sidebar">' +
      '<div class="sr-toolbar">' +
      '<input type="search" class="sr-search" placeholder="Search students…">' +
      (isAdminLike() ? (
        '<select class="sr-filter-class"><option value="">All classes</option></select>' +
        '<select class="sr-filter-status"><option value="Enrolled">Enrolled</option>' +
        '<option value="">All statuses</option>' +
        '<option value="Inactive">Inactive</option><option value="Withdrawn">Withdrawn</option></select>'
      ) : (
        '<select class="sr-filter-class"><option value="">All my classes</option></select>'
      )) +
      (canCreate ? '<button type="button" class="btn btn-primary sr-new-btn">+ New student</button>' : '') +
      '</div>' +
      '<div class="sr-list"><p class="muted">Loading…</p></div>' +
      '</aside>' +
      '<section class="sr-detail"><p class="muted sr-detail-empty">Select a student.</p></section>' +
      '</div>';

    const classSelect = mountEl.querySelector('.sr-filter-class');
    if (classSelect) {
      classSelect.innerHTML = '<option value="">' + (isAdminLike() ? 'All classes' : 'All my classes') + '</option>' +
        classes.map((c) => '<option value="' + escapeHtml(c.classId) + '">' + escapeHtml(c.name) + '</option>').join('');
      classSelect.value = listFilter.classId;
    }
    const statusSelect = mountEl.querySelector('.sr-filter-status');
    if (statusSelect) statusSelect.value = listFilter.status;
    mountEl.querySelector('.sr-search').value = listFilter.q;

    mountEl.querySelector('.sr-search').addEventListener('input', (e) => {
      listFilter.q = e.target.value.trim();
      loadList();
    });
    if (classSelect) {
      classSelect.addEventListener('change', (e) => {
        listFilter.classId = e.target.value;
        loadList();
      });
    }
    if (statusSelect) {
      statusSelect.addEventListener('change', (e) => {
        listFilter.status = e.target.value;
        loadList();
      });
    }
    if (canCreate) {
      mountEl.querySelector('.sr-new-btn').addEventListener('click', () => newStudent());
    }
  }

  function bindDetailEvents() {
    mountEl.querySelectorAll('.sr-section-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeSection = btn.dataset.section;
        renderDetail();
        if (activeSection === 'parents' && activeStudent && activeStudent.studentId) {
          loadLinkedParents(activeStudent.studentId);
        }
        if (activeSection === 'gradebook' && activeStudent && activeStudent.studentId) {
          loadLiveGrades(activeStudent.studentId);
        }
      });
    });

    const saveBtn = mountEl.querySelector('.sr-save-btn');
    if (saveBtn) saveBtn.addEventListener('click', saveStudent);

    ['loginId', 'password'].forEach((key) => {
      const el = mountEl.querySelector('.sr-input[data-key="' + key + '"]');
      if (!el) return;
      el.addEventListener('input', () => { el.dataset.userEdited = '1'; });
    });
    clearBrowserLoginFill();
    setTimeout(clearBrowserLoginFill, 250);
    setTimeout(clearBrowserLoginFill, 900);

    const transcriptBtn = mountEl.querySelector('.sr-transcript-btn');
    if (transcriptBtn) transcriptBtn.addEventListener('click', downloadOfficialTranscript);

    const withdrawBtn = mountEl.querySelector('.sr-withdraw-btn');
    if (withdrawBtn) withdrawBtn.addEventListener('click', withdrawActiveStudent);

    const restoreBtn = mountEl.querySelector('.sr-restore-btn');
    if (restoreBtn) restoreBtn.addEventListener('click', restoreActiveStudent);

    const purgeBtn = mountEl.querySelector('.sr-purge-btn');
    if (purgeBtn) purgeBtn.addEventListener('click', purgeActiveStudent);

    const linkBtn = mountEl.querySelector('.sr-link-parent-btn');
    if (linkBtn) linkBtn.addEventListener('click', linkParentToActiveStudent);

    mountEl.querySelectorAll('.sr-unlink-parent').forEach((btn) => {
      btn.addEventListener('click', () => unlinkParent(btn.dataset.parentId));
    });

    mountEl.querySelectorAll('.sr-reset-pw').forEach((btn) => {
      btn.addEventListener('click', () => resetAccountPassword(btn.dataset.role, btn.dataset.id));
    });

    mountEl.querySelectorAll('.sr-deactivate-parent').forEach((btn) => {
      btn.addEventListener('click', () => deactivateParentAccount(btn.dataset.id));
    });

    mountEl.querySelectorAll('.sr-parent-rel-select').forEach((sel) => {
      sel.addEventListener('change', () => {
        updateParentRelationship(sel.dataset.parentId, sel.value);
      });
    });

    const searchInput = mountEl.querySelector('.sr-parent-search');
    if (searchInput) {
      let timer = null;
      searchInput.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => searchParents(searchInput.value), 250);
      });
      searchInput.addEventListener('change', () => {
        const val = searchInput.value.trim();
        const opts = Array.from(mountEl.querySelectorAll('#srParentOptions option'));
        const hit = opts.find((o) => o.value === val);
        const pid = (hit && hit.dataset.parentId) || '';
        const idInput = mountEl.querySelector('.sr-parent-id');
        if (pid && idInput) {
          idInput.value = pid;
          // Linking existing — clear create fields so browser autofill cannot overwrite
          ['sr-parent-name', 'sr-parent-login', 'sr-parent-password', 'sr-parent-phone', 'sr-parent-email']
            .forEach((cls) => {
              const el = mountEl.querySelector('.' + cls);
              if (el) el.value = '';
            });
        }
      });
      // Browsers often autofill admin credentials into the first password field — wipe after paint
      setTimeout(() => {
        const login = mountEl.querySelector('.sr-parent-login');
        const pass = mountEl.querySelector('.sr-parent-password');
        if (login && !login.dataset.userTyped) login.value = '';
        if (pass && !pass.dataset.userTyped) pass.value = '';
      }, 100);
      mountEl.querySelector('.sr-parent-login')?.addEventListener('input', (e) => {
        e.target.dataset.userTyped = '1';
      });
      mountEl.querySelector('.sr-parent-password')?.addEventListener('input', (e) => {
        e.target.dataset.userTyped = '1';
      });
    }

    mountEl.querySelectorAll('.sr-add-field').forEach((btn) => {
      btn.addEventListener('click', () => {
        const section = btn.dataset.section;
        if (!activeStudent.fields) activeStudent.fields = {};
        if (!activeStudent.fields[section]) activeStudent.fields[section] = [];
        activeStudent.fields[section].push({ label: '', value: '', sortOrder: activeStudent.fields[section].length });
        renderDetail();
      });
    });

    mountEl.querySelectorAll('.sr-field-remove').forEach((btn) => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.sr-field-edit');
        const wrap = row.parentElement;
        const idx = Array.from(wrap.querySelectorAll('.sr-field-edit')).indexOf(row);
        const section = wrap.dataset.section;
        if (activeStudent.fields && activeStudent.fields[section]) {
          activeStudent.fields[section].splice(idx, 1);
        }
        renderDetail();
      });
    });

    const photoInput = mountEl.querySelector('.sr-photo-input');
    if (photoInput) {
      photoInput.addEventListener('change', async () => {
        const file = photoInput.files && photoInput.files[0];
        if (!file || !activeStudent || !activeStudent.studentId) return;
        const errEl = mountEl.querySelector('.sr-photo-error');
        errEl.textContent = '';
        try {
          const fd = new FormData();
          fd.append('photo', file);
          const res = await api(apiBase() + '/' + encodeURIComponent(activeStudent.studentId) + '/photo', {
            method: 'POST',
            body: fd
          }, role);
          activeStudent.photoPath = res.photoPath;
          if (activeStudent.profile) activeStudent.profile.photoPath = res.photoPath;
          renderDetail();
          loadList();
        } catch (e) {
          errEl.textContent = e.message;
        }
        photoInput.value = '';
      });
    }
  }

  function nameParts(student) {
    const p = (student && student.profile) || {};
    const korean = String(p.koreanName || student.koreanName || '');
    const english = String(p.englishName || student.englishName || '');
    const preferred = String(p.preferredName || student.preferredName || '');
    const legacy = (!korean && !english && !preferred) ? String((student && student.name) || '') : '';
    return { korean: korean, english: english || legacy, preferred: preferred };
  }

  function nameFieldsHtml(student) {
    const parts = nameParts(student);
    return (
      '<label>Korean name <input class="sr-input" data-key="koreanName" value="' +
      escapeHtml(parts.korean) + '" placeholder="홍길동" autocomplete="off"></label>' +
      '<label>English name <input class="sr-input" data-key="englishName" value="' +
      escapeHtml(parts.english) + '" placeholder="Gildong Hong" autocomplete="off"></label>' +
      '<label>Preferred name <input class="sr-input" data-key="preferredName" value="' +
      escapeHtml(parts.preferred) + '" placeholder="Gildong" autocomplete="off"></label>' +
      '<p class="muted small sr-span2">Lists show the preferred name with the family name, so students are easy to tell apart.</p>'
    );
  }

  function nameReadRows(student) {
    const p = (student && student.profile) || {};
    const parts = nameParts(student);
    if (!p.koreanName && !p.englishName && !p.preferredName && !student.koreanName) {
      return readRow('Name', student.name);
    }
    return readRow('Korean name', parts.korean) +
      readRow('English name', parts.english) +
      readRow('Preferred name', parts.preferred);
  }

  function loginFieldsHtml(student) {
    const isNew = !student.studentId;
    const lock = isNew ? ' readonly onfocus="this.removeAttribute(\'readonly\')"' : '';
    return (
      '<div aria-hidden="true" style="position:absolute;left:-9999px;height:0;width:0;overflow:hidden">' +
      '<input type="text" tabindex="-1" autocomplete="username" name="username" value="">' +
      '<input type="password" tabindex="-1" autocomplete="current-password" name="current-password" value="">' +
      '</div>' +
      '<label>Login ID <input class="sr-input" data-key="loginId" value="' +
      escapeHtml(isNew ? '' : (student.loginId || '')) +
      '" autocomplete="off" name="salt_student_login" autocapitalize="off" spellcheck="false"' + lock + '></label>' +
      '<label>Password <input class="sr-input" data-key="password" type="password" value="" autocomplete="new-password" name="salt_student_new_password" placeholder="' +
      (student.hasPassword ? 'Leave blank to keep' : 'Required for new') + '"' + lock + '></label>'
    );
  }

  function clearBrowserLoginFill() {
    const login = mountEl.querySelector('.sr-input[data-key="loginId"]');
    const pw = mountEl.querySelector('.sr-input[data-key="password"]');
    const isNew = !activeStudent || !activeStudent.studentId;
    if (isNew && login && !login.dataset.userEdited && String(login.value || '').trim().toLowerCase() === 'admin') {
      login.value = '';
    }
    // Existing-student edits must not keep a browser-filled password. Saving that
    // value silently replaces the student's real password.
    if (pw && !pw.dataset.userEdited && pw.value) pw.value = '';
  }

  function inputVal(key) {
    const el = mountEl.querySelector('.sr-input[data-key="' + key + '"]');
    return el ? el.value.trim() : '';
  }

  function profileField(key) {
    const el = mountEl.querySelector('.sr-input[data-key="' + key + '"]');
    if (el) return el.value.trim();
    const prev = (activeStudent && activeStudent.profile) || {};
    return prev[key] != null ? String(prev[key]) : '';
  }

  function fieldsForSave() {
    const out = {};
    ['gradebook', 'schedule', 'medical'].forEach((section) => {
      const wrap = mountEl.querySelector('.sr-fields[data-section="' + section + '"]');
      if (wrap) {
        out[section] = collectFields(section);
      } else if (activeStudent && activeStudent.fields && activeStudent.fields[section]) {
        out[section] = activeStudent.fields[section].map((f) => ({
          fieldId: f.fieldId,
          label: f.label,
          value: f.value,
          sortOrder: f.sortOrder
        }));
      } else {
        out[section] = [];
      }
    });
    return out;
  }

  async function withdrawActiveStudent() {
    if (!activeStudent || !activeStudent.studentId) return;
    if (!confirm('Delete "' + activeStudent.name + '" from the active student list?\n\nThey will be marked Withdrawn and removed from their class. You can restore them later from the Withdrawn filter.')) {
      return;
    }
    const errEl = mountEl.querySelector('.sr-save-error');
    errEl.textContent = '';
    try {
      await api(apiBase() + '/' + encodeURIComponent(activeStudent.studentId) + '/withdraw', {
        method: 'POST',
        body: {}
      }, role);
      activeStudent = null;
      activeId = '';
      await loadList();
      renderDetail();
    } catch (e) {
      errEl.style.color = '#dc2626';
      errEl.textContent = e.message;
    }
  }

  async function restoreActiveStudent() {
    if (!activeStudent || !activeStudent.studentId) return;
    const errEl = mountEl.querySelector('.sr-save-error');
    errEl.textContent = '';
    try {
      const data = await api(apiBase() + '/' + encodeURIComponent(activeStudent.studentId) + '/restore', {
        method: 'POST',
        body: {}
      }, role);
      activeStudent = data.student;
      activeId = activeStudent.studentId;
      listFilter.status = 'Enrolled';
      const statusSelect = mountEl.querySelector('.sr-filter-status');
      if (statusSelect) statusSelect.value = 'Enrolled';
      await loadList();
      renderDetail();
    } catch (e) {
      errEl.style.color = '#dc2626';
      errEl.textContent = e.message;
    }
  }

  async function purgeActiveStudent() {
    if (!activeStudent || !activeStudent.studentId) return;
    if (!confirm('Permanently delete "' + activeStudent.name + '"?\n\nThis cannot be undone.')) return;
    if (!confirm('Final confirmation: permanently erase this student record?')) return;
    const errEl = mountEl.querySelector('.sr-save-error');
    errEl.textContent = '';
    try {
      await api(apiBase() + '/' + encodeURIComponent(activeStudent.studentId), {
        method: 'DELETE'
      }, role);
      activeStudent = null;
      activeId = '';
      await loadList();
      renderDetail();
    } catch (e) {
      errEl.style.color = '#dc2626';
      errEl.textContent = e.message;
    }
  }

  async function saveStudent() {
    const errEl = mountEl.querySelector('.sr-save-error');
    errEl.textContent = '';
    try {
      const namesOnForm = !!mountEl.querySelector('.sr-input[data-key="englishName"]');
      const koreanName = namesOnForm ? inputVal('koreanName') : profileField('koreanName');
      const englishName = namesOnForm ? inputVal('englishName') : profileField('englishName');
      const preferredName = namesOnForm ? inputVal('preferredName') : profileField('preferredName');
      const name = preferredName || englishName || koreanName || ((activeStudent && activeStudent.name) || '');
      if (!name) {
        showSaveToast('Enter a Korean name, English name, or preferred name.', true);
        return;
      }
      const payload = {
        studentId: inputVal('studentId') || (activeStudent && activeStudent.studentId) || undefined,
        name: name,
        classId: mountEl.querySelector('.sr-input[data-key="classId"]')
          ? inputVal('classId')
          : ((activeStudent && activeStudent.classId) || ''),
        status: mountEl.querySelector('.sr-input[data-key="status"]')
          ? (inputVal('status') || 'Enrolled')
          : ((activeStudent && activeStudent.status) || 'Enrolled'),
        loginId: mountEl.querySelector('.sr-input[data-key="loginId"]')
          ? inputVal('loginId')
          : ((activeStudent && activeStudent.loginId) || ''),
        password: (function () {
          const pw = mountEl.querySelector('.sr-input[data-key="password"]');
          return pw && pw.dataset.userEdited ? inputVal('password') : '';
        })(),
        profile: {
          dateOfBirth: profileField('dateOfBirth'),
          gender: profileField('gender'),
          nationality: profileField('nationality'),
          address: profileField('address'),
          phone: profileField('phone'),
          email: profileField('email'),
          parentName: profileField('parentName'),
          parentPhone: profileField('parentPhone'),
          parentEmail: profileField('parentEmail'),
          emergencyContact: profileField('emergencyContact'),
          emergencyPhone: profileField('emergencyPhone'),
          previousSchool: profileField('previousSchool'),
          gradeLevel: profileField('gradeLevel'),
          enrolledDate: profileField('enrolledDate'),
          notes: profileField('notes'),
          koreanName: koreanName,
          englishName: englishName,
          preferredName: preferredName
        },
        fields: fieldsForSave()
      };
      const data = await api(apiBase(), { method: 'POST', body: payload }, role);
      activeStudent = data.student;
      activeId = activeStudent.studentId;
      await loadList();
      renderDetail();
      showSaveToast(t('common.saved', 'Saved.'), false);
    } catch (e) {
      showSaveToast(e.message || 'Save failed', true);
    }
  }

  function newStudent() {
    activeId = null;
    activeSection = 'basic';
    activeStudent = {
      studentId: '',
      name: '',
      classId: '',
      status: 'Enrolled',
      loginId: '',
      profile: {},
      fields: {
        gradebook: [
          { label: 'Previous school grades', value: '' },
          { label: 'Placement level', value: '' },
          { label: 'ESL level', value: '' },
          { label: 'Reading level', value: '' },
          { label: 'Math level', value: '' },
          { label: 'Notes', value: '' }
        ],
        schedule: [
          { label: 'Preferred days', value: '' },
          { label: 'Transport method', value: '' },
          { label: 'Pickup person', value: '' },
          { label: 'Special schedule', value: '' },
          { label: 'Attendance notes', value: '' }
        ],
        medical: [
          { label: 'Allergies', value: '' },
          { label: 'Medications', value: '' },
          { label: 'Medical conditions', value: '' },
          { label: 'Dietary restrictions', value: '' },
          { label: 'Doctor name', value: '' },
          { label: 'Doctor phone', value: '' },
          { label: 'Notes', value: '' }
        ]
      }
    };
    renderDetail();
  }

  async function loadLinkedParents(studentId) {
    if (!isAdminLike() || !studentId) return;
    try {
      const data = await api('/api/admin/students/' + encodeURIComponent(studentId) + '/parents', {}, role);
      linkedParents = Array.isArray(data.parents) ? data.parents : [];
    } catch (_) {
      linkedParents = [];
    }
    if (activeSection === 'parents' && activeStudent && activeStudent.studentId === studentId) {
      renderDetail();
    }
  }

  async function searchParents(query) {
    const q = String(query || '').trim();
    const list = mountEl && mountEl.querySelector('#srParentOptions');
    if (!list) return;
    if (q.length < 1) {
      list.innerHTML = '';
      return;
    }
    try {
      const data = await api('/api/admin/parents?q=' + encodeURIComponent(q), {}, role);
      const parents = Array.isArray(data.parents) ? data.parents : [];
      list.innerHTML = parents.map((p) => {
        const label = (p.name || p.parentId) +
          (p.loginId ? ' (' + p.loginId + ')' : '') +
          ' · ' + p.parentId;
        return '<option value="' + escapeHtml(label) + '" data-parent-id="' +
          escapeHtml(p.parentId) + '"></option>';
      }).join('');
    } catch (_) {
      list.innerHTML = '';
    }
  }

  async function linkParentToActiveStudent() {
    if (!activeStudent || !activeStudent.studentId || !isAdminLike()) return;
    const errEl = mountEl.querySelector('.sr-parent-error');
    if (errEl) errEl.textContent = '';
    const parentId = String((mountEl.querySelector('.sr-parent-id') || {}).value || '').trim();
    const searchVal = String((mountEl.querySelector('.sr-parent-search') || {}).value || '').trim();
    // Resolve parent id from datalist if search selected but hidden id empty
    let resolvedId = parentId;
    if (!resolvedId && searchVal) {
      const hit = Array.from(mountEl.querySelectorAll('#srParentOptions option'))
        .find((o) => o.value === searchVal);
      resolvedId = (hit && hit.dataset.parentId) || '';
    }
    const name = String((mountEl.querySelector('.sr-parent-name') || {}).value || '').trim();
    const loginId = String((mountEl.querySelector('.sr-parent-login') || {}).value || '').trim();
    const password = String((mountEl.querySelector('.sr-parent-password') || {}).value || '');
    const relationship = String((mountEl.querySelector('.sr-parent-rel') || {}).value || 'Guardian').trim() || 'Guardian';
    const phone = String((mountEl.querySelector('.sr-parent-phone') || {}).value || '').trim();
    const email = String((mountEl.querySelector('.sr-parent-email') || {}).value || '').trim();

    let payload;
    if (resolvedId) {
      // Existing parent → link only (do not send autofilled login/password)
      payload = {
        parentId: resolvedId,
        relationship,
        isPrimary: linkedParents.length === 0
      };
    } else {
      if (!name || !loginId) {
        if (errEl) {
          errEl.textContent = 'Search an existing parent above, or enter Name + Login ID to create a new one.';
        }
        return;
      }
      payload = {
        name,
        loginId,
        password: password || undefined,
        relationship,
        phone: phone || undefined,
        email: email || undefined,
        isPrimary: linkedParents.length === 0
      };
    }
    try {
      await api('/api/admin/students/' + encodeURIComponent(activeStudent.studentId) + '/parents', {
        method: 'POST',
        body: payload
      }, role);
      await loadLinkedParents(activeStudent.studentId);
    } catch (e) {
      if (errEl) errEl.textContent = e.message || 'Could not link parent.';
    }
  }

  async function unlinkParent(parentId) {
    if (!activeStudent || !activeStudent.studentId || !parentId) return;
    if (!confirm('Unlink this parent from the student?')) return;
    const errEl = mountEl.querySelector('.sr-parent-error');
    if (errEl) errEl.textContent = '';
    try {
      await api(
        '/api/admin/students/' + encodeURIComponent(activeStudent.studentId) +
        '/parents/' + encodeURIComponent(parentId),
        { method: 'DELETE' },
        role
      );
      await loadLinkedParents(activeStudent.studentId);
    } catch (e) {
      if (errEl) errEl.textContent = e.message || 'Could not unlink parent.';
    }
  }

  async function resetAccountPassword(accountRole, accountId) {
    if (!isAdminLike() || !accountRole || !accountId) return;
    const label = accountRole === 'parent' ? 'parent' : 'student';
    if (!confirm(
      'Reset ' + label + ' password to the default (password123)?\n\nThey must change it on next login.'
    )) return;
    try {
      const res = await api('/api/admin/accounts/reset-password', {
        method: 'POST',
        body: { role: accountRole, accountId, forceChange: true }
      }, role);
      const temp = (res && res.temporaryPassword) || '';
      const login = (res && res.loginId) || '';
      window.alert(
        'Password reset.\n\n' +
        (login ? 'Login: ' + login + '\n' : '') +
        'New password: ' + temp +
        '\n\nShare this securely. They must change it after login.'
      );
    } catch (e) {
      window.alert(e.message || 'Could not reset password.');
    }
  }

  async function deactivateParentAccount(parentId) {
    if (!isAdminLike() || !parentId) return;
    if (!confirm('Deactivate this parent account? They will no longer be able to log in.')) return;
    try {
      await api('/api/admin/parents/' + encodeURIComponent(parentId) + '/deactivate', {
        method: 'POST',
        body: { active: false }
      }, role);
      window.alert('Parent account deactivated.');
    } catch (e) {
      window.alert(e.message || 'Could not deactivate parent account.');
    }
  }

  async function updateParentRelationship(parentId, relationship) {
    if (!activeStudent || !activeStudent.studentId || !parentId) return;
    const errEl = mountEl.querySelector('.sr-parent-error');
    if (errEl) errEl.textContent = '';
    try {
      await api(
        '/api/admin/students/' + encodeURIComponent(activeStudent.studentId) +
        '/parents/' + encodeURIComponent(parentId),
        { method: 'PATCH', body: { relationship: relationship || 'Guardian' } },
        role
      );
      const hit = linkedParents.find((p) => p.parentId === parentId);
      if (hit) hit.relationship = relationship || 'Guardian';
    } catch (e) {
      if (errEl) errEl.textContent = e.message || 'Could not update relationship.';
      await loadLinkedParents(activeStudent.studentId);
    }
  }

  async function openStudent(studentId) {
    activeId = studentId;
    activeSection = 'basic';
    linkedParents = [];
    liveGrades = null;
    try {
      const data = await api(apiBase() + '/' + encodeURIComponent(studentId), {}, role);
      activeStudent = data.student;
      renderList();
      renderDetail();
      if (isAdminLike() && activeStudent && activeStudent.studentId) {
        loadLinkedParents(activeStudent.studentId);
      }
    } catch (e) {
      activeStudent = null;
      renderDetail();
    }
  }

  async function loadList() {
    const q = listFilter.q ? '?q=' + encodeURIComponent(listFilter.q) : '';
    let query = q;
    const params = [];
    if (listFilter.classId) params.push('classId=' + encodeURIComponent(listFilter.classId));
    if (listFilter.status) params.push('status=' + encodeURIComponent(listFilter.status));
    if (listFilter.q) params.push('q=' + encodeURIComponent(listFilter.q));
    if (params.length) query = '?' + params.join('&');

    const data = await api(apiBase() + query, {}, role);
    students = data.students || [];
    renderList();
  }

  function init(opts) {
    role = opts.role || 'admin';
    readonly = !isAdminLike();
    api = opts.api;
    escapeHtml = opts.escapeHtml;
    $ = opts.$;
    classes = opts.classes || [];
    mountEl = typeof opts.mount === 'string' ? document.getElementById(opts.mount) : opts.mount;
    listFilter = { q: '', classId: '', status: isAdminLike() ? 'Enrolled' : '' };
    students = [];
    activeId = null;
    activeStudent = null;
    activeSection = 'basic';
    linkedParents = [];
    liveGrades = null;
    renderShell();
    if (!init._langBound) {
      init._langBound = true;
      window.addEventListener('salt:langchange', () => {
        if (!mountEl) return;
        renderShell();
        renderList();
        renderDetail();
      });
    }
  }

  async function open() {
    if (!mountEl) return;
    await loadList();
  }

  function setClasses(list) {
    classes = list || [];
    if (mountEl && mountEl.querySelector('.sr-filter-class')) {
      const sel = mountEl.querySelector('.sr-filter-class');
      const val = sel.value;
      sel.innerHTML = '<option value="">' + (isAdminLike() ? 'All classes' : 'All my classes') + '</option>' +
        classes.map((c) => '<option value="' + escapeHtml(c.classId) + '">' + escapeHtml(c.name) + '</option>').join('');
      sel.value = val;
    }
  }

  global.SaltStudentRegistry = { init, open, setClasses, loadList };
})(window);
