(function (global) {
  const DAY_OPTIONS = [
    { value: 1, label: 'Mon' },
    { value: 2, label: 'Tue' },
    { value: 3, label: 'Wed' },
    { value: 4, label: 'Thu' },
    { value: 5, label: 'Fri' }
  ];

  let api = null;
  let escapeHtml = null;
  let role = 'admin';
  let mountEl = null;
  let onClassesChanged = null;

  let classes = [];
  let teachers = [];
  let activeClassId = null;
  let activeClass = null;
  let availableStudents = [];
  let importQuery = '';
  let classSearchQuery = '';
  let detailTab = 'settings'; // settings | roster

  function filteredClasses() {
    const q = classSearchQuery.trim().toLowerCase();
    if (!q) return classes;
    return classes.filter((c) =>
      String(c.name || '').toLowerCase().includes(q) ||
      String(c.classId || '').toLowerCase().includes(q)
    );
  }

  function renderList() {
    const list = mountEl.querySelector('.cr-class-list');
    if (!list) return;

    if (!classes.length) {
      list.innerHTML = '<p class="muted">No classes yet. Create one below.</p>';
      return;
    }

    const visible = filteredClasses();
    if (!visible.length) {
      list.innerHTML = '<p class="muted">No classes match “' + escapeHtml(classSearchQuery) + '”.</p>';
      return;
    }

    list.innerHTML = visible.map((c) => {
      const active = c.classId === activeClassId ? ' active' : '';
      return (
        '<button type="button" class="cr-class-item' + active + '" data-id="' + escapeHtml(c.classId) + '">' +
        '<strong>' + escapeHtml(c.name) + '</strong>' +
        '<span class="muted small">' + escapeHtml(c.classId) + ' · ' + c.studentCount + ' students' +
        (c.homeroomTeacherName ? ' · ' + escapeHtml(c.homeroomTeacherName) : '') +
        (c.portalMode === 'content' ? ' · Content' : '') + '</span>' +
        '</button>'
      );
    }).join('');

    list.querySelectorAll('.cr-class-item').forEach((btn) => {
      btn.addEventListener('click', () => openClass(btn.dataset.id));
    });
  }

  function teacherOptionsHtml(selectedId) {
    const selected = String(selectedId || '');
    const rows = (teachers || []).slice();
    if (selected && !rows.some((t) => String(t.teacherId) === selected)) {
      rows.push({ teacherId: selected, name: selected });
    }
    rows.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    return '<option value="">No homeroom teacher</option>' + rows.map((t) =>
      '<option value="' + escapeHtml(t.teacherId) + '"' +
      (t.teacherId === selected ? ' selected' : '') + '>' +
      escapeHtml(t.name || t.teacherId) + '</option>'
    ).join('');
  }

  function isHomeroomRole(assignment) {
    return String(assignment.assignmentType || '').toLowerCase() === 'homeroom' &&
      !String(assignment.subject || '').trim();
  }

  function subjectTeacherHtml(formClass) {
    if (!formClass.classId) return '';
    const rows = (formClass.assignments || []).filter((a) => !isHomeroomRole(a));
    const list = rows.length
      ? rows.map((a) =>
        '<div class="cr-teacher-row">' +
        '<span>' + escapeHtml(a.teacherName || a.teacherId) +
        ' <span class="muted small">' + escapeHtml(a.subject || a.assignmentType || 'Subject') + '</span></span>' +
        '<button type="button" class="btn btn-ghost cr-unassign-btn" data-source="' +
        escapeHtml(a.source || 'admin') + '" data-row="' + a.rowIndex + '">Remove</button>' +
        '</div>'
      ).join('')
      : '<p class="muted small">No subject teachers yet.</p>';
    const options = (teachers || []).map((t) =>
      '<option value="' + escapeHtml(t.teacherId) + '">' + escapeHtml(t.name || t.teacherId) + '</option>'
    ).join('');
    return '<div class="cr-form-card" style="margin-top:0.75rem">' +
      '<h4>Subject teachers</h4>' +
      '<p class="muted small">Homeroom is set above. Add the teachers who teach a subject in this class.</p>' +
      list +
      '<form class="cr-assign-form">' +
      '<label>Teacher <select class="cr-assign-teacher" required>' +
      '<option value="">Select teacher</option>' + options + '</select></label>' +
      '<label>Subject <input class="cr-assign-subject" placeholder="e.g. Math" required></label>' +
      '<button type="submit" class="btn btn-primary">Add teacher</button>' +
      '<div class="cr-assign-error error"></div>' +
      '</form></div>';
  }

  function captureSettingsForm() {
    const detail = mountEl && mountEl.querySelector('.cr-detail');
    if (!detail || !detail.querySelector('.cr-input-name')) return;
    const flags = {
      englishBooster: !!(detail.querySelector('.cr-flag-booster') || {}).checked,
      magicAcademy: !!(detail.querySelector('.cr-flag-magic') || {}).checked
    };
    activeClass = Object.assign({}, activeClass || {}, {
      name: detail.querySelector('.cr-input-name').value,
      scheduleType: detail.querySelector('.cr-input-schedule').value,
      allowedDays: collectAllowedDays(),
      portalMode: (detail.querySelector('.cr-input-portal') || {}).value || 'full',
      contentFlags: flags,
      homeroomTeacherId: (detail.querySelector('.cr-input-homeroom') || {}).value || ''
    });
  }

  function allowedDaysChecked(days) {
    const set = new Set((days || []).map(Number));
    return '<div class="cr-form-days-row">' + DAY_OPTIONS.map((d) =>
      '<label class="cr-day-chip"><input type="checkbox" value="' + d.value + '"' +
      (set.has(d.value) ? ' checked' : '') + '> ' + d.label + '</label>'
    ).join('') + '</div>';
  }

  function collectAllowedDays() {
    // Only day chips — not content-flag checkboxes in .cr-content-flags.
    const boxes = mountEl.querySelectorAll('.cr-form-days-row input[type="checkbox"]:checked');
    const days = Array.from(boxes).map((b) => Number(b.value)).filter((n) => n >= 1 && n <= 7);
    return days.length ? days : [1, 2, 3, 4, 5];
  }

  function renderDetail() {
    const detail = mountEl.querySelector('.cr-detail');
    if (!detail) return;

    const formClass = activeClass || {
      classId: '',
      name: '',
      scheduleType: 'Mon-Fri',
      allowedDays: [1, 2, 3, 4, 5],
      portalMode: 'full',
      contentFlags: { englishBooster: true, magicAcademy: false }
    };
    const roster = (activeClass && activeClass.students) || [];
    const isNew = !formClass.classId;
    const portalMode = formClass.portalMode === 'content' ? 'content' : 'full';
    const flags = formClass.contentFlags || { englishBooster: true, magicAcademy: false };
    if (isNew) detailTab = 'settings';
    const showRoster = detailTab === 'roster';

    let rosterHtml = '';
    if (!isNew) {
      if (!roster.length) {
        rosterHtml = '<p class="muted">No students in this class yet. Import from the registry below.</p>';
      } else {
        rosterHtml = '<div class="cr-roster">' + roster.map((s) =>
          '<div class="cr-roster-row">' +
          '<span>' + escapeHtml(s.name) + ' <span class="muted small">(' + escapeHtml(s.studentId) + ')</span></span>' +
          '<button type="button" class="btn btn-ghost cr-remove-btn" data-student="' + escapeHtml(s.studentId) + '">Remove</button>' +
          '</div>'
        ).join('') + '</div>';
      }
    }

    let importHtml = '';
    if (!isNew) {
      importHtml =
        '<div class="cr-import-panel">' +
        '<h4>Import from student registry</h4>' +
        '<p class="muted small">Only students not assigned to another class appear here.</p>' +
        '<input type="search" class="cr-import-search" placeholder="Search registry…" value="' + escapeHtml(importQuery) + '">' +
        '<div class="cr-import-list">' +
        (availableStudents.length
          ? availableStudents.map((s) =>
            '<div class="cr-import-row">' +
            '<div><strong>' + escapeHtml(s.name) + '</strong><div class="muted small">' + escapeHtml(s.studentId) + '</div></div>' +
            '<button type="button" class="btn btn-primary cr-import-btn" data-student="' + escapeHtml(s.studentId) + '">Add</button>' +
            '</div>'
          ).join('')
          : '<p class="muted">No available students in the registry.</p>') +
        '</div></div>';
    }

    const tabsHtml =
      '<div class="cr-detail-tabs" role="tablist">' +
      '<button type="button" class="cr-detail-tab' + (!showRoster ? ' active' : '') +
      '" data-cr-tab="settings" role="tab">Settings</button>' +
      '<button type="button" class="cr-detail-tab' + (showRoster ? ' active' : '') +
      '" data-cr-tab="roster" role="tab"' + (isNew ? ' disabled title="Save the class first"' : '') +
      '>Students' + (!isNew ? ' (' + roster.length + ')' : '') + '</button>' +
      '</div>';

    const settingsHtml =
      '<div class="cr-form-card">' +
      '<h4>' + (isNew ? 'New class' : 'Class settings') + '</h4>' +
      '<form class="cr-class-form">' +
      '<input type="hidden" class="cr-input-id" value="' + escapeHtml(formClass.classId || '') + '">' +
      '<label>Class name <input class="cr-input-name" value="' + escapeHtml(formClass.name || '') + '" required></label>' +
      '<label>Class ID <input class="cr-input-code" value="' + escapeHtml(formClass.classId || '') + '" readonly placeholder="Auto-generated on save"></label>' +
      '<label>Schedule type <input class="cr-input-schedule" value="' + escapeHtml(formClass.scheduleType || 'Mon-Fri') + '"></label>' +
      '<div class="cr-form-days"><span class="cr-field-label">Class days</span>' +
      allowedDaysChecked(formClass.allowedDays) + '</div>' +
      '<label>Portal mode <select class="cr-input-portal">' +
      '<option value="full"' + (portalMode === 'full' ? ' selected' : '') + '>Full school portal</option>' +
      '<option value="content"' + (portalMode === 'content' ? ' selected' : '') + '>Content only (school tools hidden)</option>' +
      '</select></label>' +
      '<div class="cr-form-days cr-content-flags"><span class="cr-field-label">Content portal links</span>' +
      '<label class="cr-day-chip"><input type="checkbox" class="cr-flag-booster"' +
      (flags.englishBooster !== false ? ' checked' : '') + '> English Booster</label>' +
      '<label class="cr-day-chip"><input type="checkbox" class="cr-flag-magic"' +
      (flags.magicAcademy === true ? ' checked' : '') + '> Magic Academy</label>' +
      '</div>' +
      '<p class="muted small">Homework, Oral Debrief, and Online Lessons are in both portal modes. Content-only classes hide attendance, timetable, and grades, and add Salty plus the external links below.</p>' +
      '<label>Homeroom teacher <select class="cr-input-homeroom">' +
      teacherOptionsHtml(formClass.homeroomTeacherId) + '</select></label>' +
      '<p class="muted small">This is the class teacher. Save the class to apply it. Subject teachers are listed below after the class is saved.</p>' +
      '<button type="submit" class="btn btn-primary">Save class</button>' +
      (isNew ? '' :
        '<button type="button" class="btn btn-danger cr-delete-btn">Delete class</button>') +
      '<div class="cr-form-error error"></div>' +
      '</form>' +
      '</div>';

    const rosterCard =
      '<div class="cr-roster-card' + (isNew ? ' muted-box' : '') + '">' +
      '<h4>Class roster</h4>' +
      (isNew ? '<p class="muted">Save the class first, then import students from the registry.</p>' : rosterHtml + importHtml) +
      '</div>';

    detail.innerHTML =
      tabsHtml +
      '<div class="cr-detail-grid">' +
      (showRoster ? rosterCard : settingsHtml + subjectTeacherHtml(formClass)) +
      '</div>';

    detail.querySelectorAll('.cr-detail-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        detailTab = btn.dataset.crTab === 'roster' ? 'roster' : 'settings';
        renderDetail();
      });
    });

    const form = detail.querySelector('.cr-class-form');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errEl = detail.querySelector('.cr-form-error');
        errEl.textContent = '';
        try {
          const wasNew = !activeClassId;
          const data = await api('/api/admin/classes', {
            method: 'POST',
            body: {
              classId: detail.querySelector('.cr-input-id').value.trim() || undefined,
              name: detail.querySelector('.cr-input-name').value.trim(),
              scheduleType: detail.querySelector('.cr-input-schedule').value.trim(),
              allowedDays: collectAllowedDays(),
              portalMode: (detail.querySelector('.cr-input-portal') || {}).value || 'full',
              contentFlags: {
                englishBooster: !!(detail.querySelector('.cr-flag-booster') || {}).checked,
                magicAcademy: !!(detail.querySelector('.cr-flag-magic') || {}).checked
              }
            }
          }, role);
          activeClass = data.class;
          activeClassId = activeClass.classId;
          const homeroomEl = detail.querySelector('.cr-input-homeroom');
          const nextHomeroom = homeroomEl ? homeroomEl.value : '';
          const prevHomeroom = String((data.class && data.class.homeroomTeacherId) || '');
          if (nextHomeroom !== prevHomeroom) {
            const set = await api('/api/admin/classes/' + encodeURIComponent(activeClassId) + '/homeroom', {
              method: 'POST',
              body: { teacherId: nextHomeroom }
            }, role);
            activeClass = set.class || activeClass;
          }
          if (wasNew) detailTab = 'roster';
          await refreshAll();
          renderDetail();
        } catch (err) {
          errEl.style.color = '#dc2626';
          errEl.textContent = err.message;
        }
      });
    }

    const deleteBtn = detail.querySelector('.cr-delete-btn');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', () => deleteActiveClass());
    }

    detail.querySelectorAll('.cr-remove-btn').forEach((btn) => {
      btn.addEventListener('click', () => removeStudent(btn.dataset.student));
    });

    detail.querySelectorAll('.cr-import-btn').forEach((btn) => {
      btn.addEventListener('click', () => importStudent(btn.dataset.student));
    });

    const assignForm = detail.querySelector('.cr-assign-form');
    if (assignForm) {
      assignForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errEl = assignForm.querySelector('.cr-assign-error');
        errEl.textContent = '';
        try {
          captureSettingsForm();
          const data = await api('/api/admin/classes/' + encodeURIComponent(activeClassId) + '/assignments', {
            method: 'POST',
            body: {
              teacherId: assignForm.querySelector('.cr-assign-teacher').value,
              assignmentType: 'Subject',
              subject: assignForm.querySelector('.cr-assign-subject').value.trim()
            }
          }, role);
          activeClass = Object.assign({}, activeClass || {}, data.class || {});
          await refreshAll();
          renderDetail();
        } catch (err) {
          errEl.textContent = err.message;
        }
      });
    }

    detail.querySelectorAll('.cr-unassign-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Remove this teacher from the class?')) return;
        try {
          captureSettingsForm();
          const data = await api('/api/admin/classes/' + encodeURIComponent(activeClassId) + '/assignments', {
            method: 'DELETE',
            body: { source: btn.dataset.source, rowIndex: Number(btn.dataset.row) }
          }, role);
          activeClass = Object.assign({}, activeClass || {}, data.class || {});
          await refreshAll();
          renderDetail();
        } catch (err) {
          alert(err.message);
        }
      });
    });

    const search = detail.querySelector('.cr-import-search');
    if (search) {
      search.addEventListener('input', (e) => {
        importQuery = e.target.value.trim();
        loadAvailable().then(() => renderDetail());
      });
    }
  }

  async function loadClasses() {
    const data = await api('/api/admin/classes?detailed=1', {}, role);
    classes = data.classes || [];
    renderList();
  }

  async function loadTeachers() {
    const data = await api('/api/admin/classes/teacher-options', {}, role);
    teachers = data.teachers || [];
  }

  async function loadAvailable() {
    if (!activeClassId) {
      availableStudents = [];
      return;
    }
    const q = importQuery ? '?q=' + encodeURIComponent(importQuery) : '';
    const data = await api('/api/admin/classes/' + encodeURIComponent(activeClassId) + '/available-students' + q, {}, role);
    availableStudents = data.students || [];
  }

  async function openClass(classId) {
    activeClassId = classId;
    importQuery = '';
    detailTab = 'settings';
    const data = await api('/api/admin/classes/' + encodeURIComponent(classId), {}, role);
    activeClass = data.class;
    await Promise.all([
      loadAvailable(),
      loadTeachers().catch(() => {})
    ]);
    renderList();
    renderDetail();
  }

  function newClass() {
    activeClassId = null;
    activeClass = null;
    availableStudents = [];
    importQuery = '';
    detailTab = 'settings';
    renderList();
    renderDetail();
  }

  async function importStudent(studentId) {
    if (!activeClassId) return;
    try {
      const data = await api('/api/admin/classes/' + encodeURIComponent(activeClassId) + '/import-student', {
        method: 'POST',
        body: { studentId }
      }, role);
      activeClass = data.class;
      await refreshAll();
      renderDetail();
    } catch (e) {
      alert(e.message);
    }
  }

  async function removeStudent(studentId) {
    if (!activeClassId) return;
    if (!confirm('Remove this student from the class? They will return to the registry (unassigned).')) return;
    try {
      const data = await api('/api/admin/classes/' + encodeURIComponent(activeClassId) + '/remove-student', {
        method: 'POST',
        body: { studentId }
      }, role);
      activeClass = data.class;
      await refreshAll();
      renderDetail();
    } catch (e) {
      alert(e.message);
    }
  }

  async function deleteActiveClass() {
    if (!activeClassId || !activeClass) return;
    const name = activeClass.name || activeClassId;
    const count = (activeClass.students || []).length;
    if (count > 0) {
      alert('Remove all ' + count + ' student(s) from this class first, then delete it.');
      return;
    }
    if (!confirm('Delete class "' + name + '"? This cannot be undone.\n\nTeacher assignments for this class will also be cleared.')) {
      return;
    }
    const errEl = mountEl.querySelector('.cr-form-error');
    try {
      await api('/api/admin/classes/' + encodeURIComponent(activeClassId), { method: 'DELETE' }, role);
      activeClassId = null;
      activeClass = null;
      availableStudents = [];
      await refreshAll();
      renderDetail();
      if (errEl) {
        errEl.style.color = '#16a34a';
        errEl.textContent = 'Class deleted.';
      }
    } catch (e) {
      if (errEl) {
        errEl.style.color = '#dc2626';
        errEl.textContent = e.message;
      } else {
        alert(e.message);
      }
    }
  }

  async function refreshAll() {
    await Promise.all([loadClasses(), loadTeachers()]);
    if (onClassesChanged) onClassesChanged(classes);
    if (activeClassId) await loadAvailable();
  }

  function renderShell() {
    if (!mountEl) return;
    mountEl.innerHTML =
      '<div class="cr-layout">' +
      '<aside class="cr-sidebar">' +
      '<div class="cr-toolbar">' +
      '<input type="search" class="cr-class-search" placeholder="Search classes…" aria-label="Search classes">' +
      '<button type="button" class="btn btn-primary cr-new-btn">+ New class</button>' +
      '</div>' +
      '<div class="cr-class-list"><p class="muted">Loading…</p></div>' +
      '</aside>' +
      '<section class="cr-detail"><p class="muted">Select a class or create a new one.</p></section>' +
      '</div>';

    mountEl.querySelector('.cr-new-btn').addEventListener('click', newClass);
    mountEl.querySelector('.cr-class-search').addEventListener('input', (e) => {
      classSearchQuery = e.target.value || '';
      renderList();
    });
  }

  function init(opts) {
    api = opts.api;
    escapeHtml = opts.escapeHtml;
    role = opts.role || 'admin';
    mountEl = typeof opts.mount === 'string' ? document.getElementById(opts.mount) : opts.mount;
    onClassesChanged = opts.onClassesChanged || null;
    classes = [];
    activeClassId = null;
    activeClass = null;
    renderShell();
  }

  async function open() {
    await refreshAll();
    if (!activeClassId) renderDetail();
  }

  global.SaltClassRegistry = { init, open, refresh: refreshAll };
})(window);
