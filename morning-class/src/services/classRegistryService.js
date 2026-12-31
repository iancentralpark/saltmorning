const {
  CLASS_LIST_SHEET,
  STUDENT_LIST_SHEET,
  CLASS_TEACHERS_SHEET,
  TEACHER_LIST_SHEET,
  TEACHER_CLASS_SUBJECTS_SHEET
} = require('../config');
const {
  getSheetRows, appendRows, updateRange, invalidateSheetRowsCache, deleteRows
} = require('../sheets');
const { getClassRoster } = require('./teacherPortalService');

const CLASS_COL = { classId: 0, name: 1, scheduleType: 2, allowedDays: 3, portalMode: 4, contentFlags: 5 };
const PORTAL_FULL = 'full';
const PORTAL_CONTENT = 'content';

const LIST_COL = { studentId: 0, name: 1, classId: 2, status: 3, loginId: 4, loginPassword: 5 };

const DEFAULT_SCHEDULE = 'Mon-Fri';
const DEFAULT_ALLOWED = '1,2,3,4,5';

function parseAllowedDays(value) {
  const raw = String(value || DEFAULT_ALLOWED).trim();
  if (!raw) return [1, 2, 3, 4, 5];
  return raw.split(',').map((n) => Number(n.trim())).filter((n) => !isNaN(n));
}

function formatAllowedDays(days) {
  const list = Array.isArray(days) ? days : parseAllowedDays(days);
  return list.length ? list.join(',') : DEFAULT_ALLOWED;
}

function normalizePortalMode(value) {
  const v = String(value || PORTAL_FULL).trim().toLowerCase();
  return v === PORTAL_CONTENT ? PORTAL_CONTENT : PORTAL_FULL;
}

function parseContentFlags(value) {
  const raw = String(value || '').trim();
  if (!raw) return { englishBooster: true, magicAcademy: false };
  if (raw.startsWith('{')) {
    try {
      const j = JSON.parse(raw);
      return {
        englishBooster: j.englishBooster !== false,
        magicAcademy: j.magicAcademy === true
      };
    } catch (_) { /* fall through */ }
  }
  const parts = new Set(raw.split(/[|,]/).map((x) => x.trim().toLowerCase()).filter(Boolean));
  if (!parts.size) return { englishBooster: true, magicAcademy: false };
  return {
    englishBooster: parts.has('booster') || parts.has('englishbooster') || parts.has('english_booster'),
    magicAcademy: parts.has('magic') || parts.has('magicacademy') || parts.has('magic_academy')
  };
}

function formatContentFlags(flags) {
  flags = flags || {};
  return JSON.stringify({
    englishBooster: flags.englishBooster !== false,
    magicAcademy: flags.magicAcademy === true
  });
}

function rowToClass(row) {
  if (!row || !row[CLASS_COL.classId]) return null;
  const flags = parseContentFlags(row[CLASS_COL.contentFlags]);
  return {
    classId: String(row[CLASS_COL.classId]),
    name: String(row[CLASS_COL.name] || ''),
    scheduleType: String(row[CLASS_COL.scheduleType] || DEFAULT_SCHEDULE),
    allowedDays: parseAllowedDays(row[CLASS_COL.allowedDays]),
    portalMode: normalizePortalMode(row[CLASS_COL.portalMode]),
    contentFlags: flags
  };
}

async function nextClassId() {
  const rows = await getSheetRows(CLASS_LIST_SHEET);
  let max = 0;
  for (let i = 1; i < rows.length; i++) {
    const m = String(rows[i][0] || '').match(/^C(\d+)$/i);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return 'C' + String(max + 1).padStart(3, '0');
}

async function listClassesDetailed() {
  const [rows, studentRows] = await Promise.all([
    getSheetRows(CLASS_LIST_SHEET),
    getSheetRows(STUDENT_LIST_SHEET)
  ]);

  // Count enrolled students per class in one pass instead of re-scanning
  // the whole student list once per class (was O(classes x students)).
  const countByClass = {};
  for (let i = 1; i < studentRows.length; i++) {
    if (String(studentRows[i][LIST_COL.status] || '').trim() !== 'Enrolled') continue;
    const classId = String(studentRows[i][LIST_COL.classId] || '').trim();
    if (!classId) continue;
    countByClass[classId] = (countByClass[classId] || 0) + 1;
  }

  const classes = [];
  for (let i = 1; i < rows.length; i++) {
    const cls = rowToClass(rows[i]);
    if (!cls) continue;
    classes.push({
      ...cls,
      allowedDaysLabel: cls.allowedDays.join(','),
      studentCount: countByClass[cls.classId] || 0
    });
  }
  const homeroomNames = await homeroomNameByClass();
  classes.sort((a, b) => a.name.localeCompare(b.name));
  classes.forEach((cls) => {
    cls.homeroomTeacherName = homeroomNames[cls.classId] || '';
  });
  return classes;
}

function planHomeroomIds(raw, classId, include) {
  const { parseHomeroomClassIds, serializeHomeroomClassIds } = require('./teacherPortalService');
  const ids = parseHomeroomClassIds(raw);
  const has = ids.includes(classId);
  if (has === !!include) {
    return { changed: false, value: serializeHomeroomClassIds(ids) };
  }
  const next = include ? ids.concat([classId]) : ids.filter((id) => id !== classId);
  return { changed: true, value: serializeHomeroomClassIds(next) };
}

async function homeroomNameByClass() {
  const { parseHomeroomClassIds } = require('./teacherPortalService');
  const { teacherDisplayNameMap } = require('./teacherRegistryService');
  const [teacherRows, assignRows, names] = await Promise.all([
    getSheetRows(TEACHER_LIST_SHEET).catch(() => []),
    getSheetRows(CLASS_TEACHERS_SHEET).catch(() => []),
    teacherDisplayNameMap().catch(() => ({}))
  ]);
  const map = {};
  for (let i = 1; i < teacherRows.length; i++) {
    const teacherId = String(teacherRows[i][0] || '').trim();
    if (!teacherId) continue;
    const label = names[teacherId] || String(teacherRows[i][1] || teacherId);
    parseHomeroomClassIds(teacherRows[i][4]).forEach((classId) => {
      if (!map[classId]) map[classId] = label;
    });
  }
  for (let i = 1; i < assignRows.length; i++) {
    const classId = String(assignRows[i][0] || '').trim();
    if (!classId || map[classId]) continue;
    if (String(assignRows[i][2] || '').trim().toLowerCase() !== 'homeroom') continue;
    const teacherId = String(assignRows[i][1] || '').trim();
    if (!teacherId) continue;
    map[classId] = names[teacherId] || teacherId;
  }
  return map;
}

async function listAssignmentsForClass(classId) {
  classId = String(classId || '').trim();
  const { teacherDisplayNameMap } = require('./teacherRegistryService');
  const names = await teacherDisplayNameMap().catch(() => ({}));
  const [assignRows, customRows] = await Promise.all([
    getSheetRows(CLASS_TEACHERS_SHEET).catch(() => []),
    getSheetRows(TEACHER_CLASS_SUBJECTS_SHEET).catch(() => [])
  ]);
  const out = [];
  for (let i = 1; i < assignRows.length; i++) {
    if (String(assignRows[i][0] || '').trim() !== classId) continue;
    const teacherId = String(assignRows[i][1] || '').trim();
    if (!teacherId) continue;
    out.push({
      source: 'admin',
      rowIndex: i + 1,
      teacherId,
      teacherName: names[teacherId] || teacherId,
      assignmentType: String(assignRows[i][2] || 'Subject'),
      subject: String(assignRows[i][3] || '').trim()
    });
  }
  for (let i = 1; i < customRows.length; i++) {
    if (String(customRows[i][1] || '').trim() !== classId) continue;
    const teacherId = String(customRows[i][0] || '').trim();
    const subject = String(customRows[i][2] || '').trim();
    if (!teacherId || !subject) continue;
    out.push({
      source: 'teacher',
      rowIndex: i + 1,
      teacherId,
      teacherName: names[teacherId] || teacherId,
      assignmentType: 'Subject',
      subject
    });
  }
  out.sort((a, b) =>
    a.teacherName.localeCompare(b.teacherName) ||
    a.subject.localeCompare(b.subject)
  );
  return out;
}

async function getClassById(classId) {
  classId = String(classId || '').trim();
  if (!classId) return null;
  const rows = await getSheetRows(CLASS_LIST_SHEET);
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][CLASS_COL.classId]) === classId) return rowToClass(rows[i]);
  }
  return null;
}

async function getClassDetail(classId) {
  classId = String(classId || '').trim();
  if (!classId) throw new Error('Class ID is required.');

  const rows = await getSheetRows(CLASS_LIST_SHEET);
  let cls = null;
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][CLASS_COL.classId]) === classId) {
      cls = rowToClass(rows[i]);
      break;
    }
  }
  if (!cls) throw new Error('Class not found.');

  const students = await getClassRoster(classId);
  const { getHomeroomTeacherId } = require('./teacherPortalService');
  const [homeroomTeacherId, assignments] = await Promise.all([
    getHomeroomTeacherId(classId).catch(() => ''),
    listAssignmentsForClass(classId)
  ]);
  return {
    ...cls,
    allowedDaysLabel: cls.allowedDays.join(','),
    students,
    homeroomTeacherId: homeroomTeacherId || '',
    assignments
  };
}

async function setClassHomeroom(classId, teacherId) {
  classId = String(classId || '').trim();
  teacherId = String(teacherId || '').trim();
  if (!classId) throw new Error('Class ID is required.');
  const cls = await getClassById(classId);
  if (!cls) throw new Error('Class not found.');

  const teacherRows = await getSheetRows(TEACHER_LIST_SHEET, { skipCache: true });
  if (teacherId) {
    let found = false;
    for (let i = 1; i < teacherRows.length; i++) {
      if (String(teacherRows[i][0] || '').trim() === teacherId) { found = true; break; }
    }
    if (!found) throw new Error('Teacher not found.');
  }

  for (let i = 1; i < teacherRows.length; i++) {
    const id = String(teacherRows[i][0] || '').trim();
    if (!id) continue;
    const next = planHomeroomIds(teacherRows[i][4], classId, id === teacherId);
    if (!next.changed) continue;
    const row = teacherRows[i].slice();
    while (row.length < 8) row.push('');
    row[4] = next.value;
    await updateRange(TEACHER_LIST_SHEET, `A${i + 1}:H${i + 1}`, [row.slice(0, 8)]);
  }
  invalidateSheetRowsCache(TEACHER_LIST_SHEET);

  const assignRows = await getSheetRows(CLASS_TEACHERS_SHEET, { skipCache: true });
  const removeIdx = [];
  let kept = false;
  for (let i = 1; i < assignRows.length; i++) {
    if (String(assignRows[i][0] || '').trim() !== classId) continue;
    if (String(assignRows[i][2] || '').trim().toLowerCase() !== 'homeroom') continue;
    if (String(assignRows[i][3] || '').trim()) continue;
    const rowTeacher = String(assignRows[i][1] || '').trim();
    if (teacherId && rowTeacher === teacherId) {
      kept = true;
      continue;
    }
    removeIdx.push(i + 1);
  }
  if (removeIdx.length) {
    await deleteRows(CLASS_TEACHERS_SHEET, removeIdx);
    invalidateSheetRowsCache(CLASS_TEACHERS_SHEET);
  }
  if (teacherId && !kept) {
    await appendRows(CLASS_TEACHERS_SHEET, [[classId, teacherId, 'Homeroom', '']]);
  }
  return getClassDetail(classId);
}

async function saveClass(payload) {
  let classId = String(payload.classId || '').trim();
  const isNew = !classId;
  if (!classId) classId = await nextClassId();

  const name = String(payload.name || '').trim();
  const scheduleType = String(payload.scheduleType || DEFAULT_SCHEDULE).trim() || DEFAULT_SCHEDULE;
  const allowedDays = formatAllowedDays(payload.allowedDays);
  const portalMode = normalizePortalMode(payload.portalMode);
  const contentFlags = formatContentFlags(payload.contentFlags || {
    englishBooster: payload.englishBooster !== false,
    magicAcademy: payload.magicAcademy === true
  });

  if (!name) throw new Error('Class name is required.');

  const rows = await getSheetRows(CLASS_LIST_SHEET, { skipCache: true });
  let rowIndex = -1;
  for (let i = 1; i < rows.length; i++) {
    const id = String(rows[i][CLASS_COL.classId] || '');
    if (id === classId) { rowIndex = i + 1; continue; }
    if (String(rows[i][CLASS_COL.name]).trim().toLowerCase() === name.toLowerCase() && id !== classId) {
      throw new Error('Another class already uses this name.');
    }
  }

  const row = [classId, name, scheduleType, allowedDays, portalMode, contentFlags];
  if (rowIndex > 0) {
    await updateRange(CLASS_LIST_SHEET, `A${rowIndex}:F${rowIndex}`, [row]);
  } else {
    await appendRows(CLASS_LIST_SHEET, [row]);
  }
  invalidateSheetRowsCache(CLASS_LIST_SHEET);
  return getClassDetail(classId);
}

async function listAvailableStudents(options) {
  options = options || {};
  const classId = String(options.classId || '').trim();
  const query = String(options.q || '').trim().toLowerCase();

  const rows = await getSheetRows(STUDENT_LIST_SHEET);
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const studentId = String(rows[i][LIST_COL.studentId] || '').trim();
    if (!studentId) continue;
    const name = String(rows[i][LIST_COL.name] || '');
    const currentClassId = String(rows[i][LIST_COL.classId] || '').trim();
    const status = String(rows[i][LIST_COL.status] || 'Enrolled').trim();

    if (status !== 'Enrolled') continue;
    if (currentClassId && currentClassId !== classId) continue;
    if (currentClassId === classId) continue;

    if (query) {
      const hay = [studentId, name, currentClassId].join(' ').toLowerCase();
      if (!hay.includes(query)) continue;
    }

    out.push({
      studentId,
      name,
      classId: currentClassId,
      status,
      inRegistry: !currentClassId
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

async function findStudentRow(studentId) {
  const rows = await getSheetRows(STUDENT_LIST_SHEET, { skipCache: true });
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][LIST_COL.studentId]) === String(studentId)) {
      return { rowIndex: i + 1, row: rows[i] };
    }
  }
  return null;
}

async function importStudentToClass(classId, studentId) {
  classId = String(classId || '').trim();
  studentId = String(studentId || '').trim();
  if (!classId || !studentId) throw new Error('Class and student are required.');

  await getClassDetail(classId);

  const found = await findStudentRow(studentId);
  if (!found) throw new Error('Student not found.');

  const currentClassId = String(found.row[LIST_COL.classId] || '').trim();
  const status = String(found.row[LIST_COL.status] || '').trim();
  if (status !== 'Enrolled') throw new Error('Only enrolled students can be added to a class.');
  if (currentClassId === classId) throw new Error('Student is already in this class.');
  if (currentClassId) {
    throw new Error('Student is assigned to ' + currentClassId + '. Remove them from that class first.');
  }

  const row = found.row.slice();
  row[LIST_COL.classId] = classId;
  await updateRange(STUDENT_LIST_SHEET, `A${found.rowIndex}:F${found.rowIndex}`, [row]);
  invalidateSheetRowsCache(STUDENT_LIST_SHEET);

  return getClassDetail(classId);
}

async function removeStudentFromClass(classId, studentId) {
  classId = String(classId || '').trim();
  studentId = String(studentId || '').trim();
  if (!classId || !studentId) throw new Error('Class and student are required.');

  const found = await findStudentRow(studentId);
  if (!found) throw new Error('Student not found.');

  const currentClassId = String(found.row[LIST_COL.classId] || '').trim();
  if (currentClassId !== classId) {
    throw new Error('Student is not in this class.');
  }

  const row = found.row.slice();
  row[LIST_COL.classId] = '';
  await updateRange(STUDENT_LIST_SHEET, `A${found.rowIndex}:F${found.rowIndex}`, [row]);
  invalidateSheetRowsCache(STUDENT_LIST_SHEET);

  return getClassDetail(classId);
}

async function blankMatchingRows(sheetName, colIndex, classId) {
  const rows = await getSheetRows(sheetName, { skipCache: true }).catch(() => []);
  if (!rows.length) return 0;
  const deletes = [];
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][colIndex] || '').trim() !== classId) continue;
    deletes.push(i + 1);
  }
  if (!deletes.length) return 0;
  await deleteRows(sheetName, deletes);
  invalidateSheetRowsCache(sheetName);
  return deletes.length;
}

async function clearHomeroomAssignments(classId) {
  const { parseHomeroomClassIds, serializeHomeroomClassIds } = require('./teacherPortalService');
  const rows = await getSheetRows(TEACHER_LIST_SHEET, { skipCache: true }).catch(() => []);
  let cleared = 0;
  for (let i = 1; i < rows.length; i++) {
    const raw = String(rows[i][4] || '').trim();
    if (!raw) continue;
    const ids = parseHomeroomClassIds(raw);
    if (!ids.includes(classId)) continue;
    const next = serializeHomeroomClassIds(ids.filter((id) => id !== classId));
    // Exact-match alone missed multi-homeroom values like "C001, C003".
    if (next === raw) continue;
    const row = rows[i].slice();
    while (row.length < 8) row.push('');
    row[4] = next;
    await updateRange(TEACHER_LIST_SHEET, `A${i + 1}:H${i + 1}`, [row.slice(0, 8)]);
    cleared += 1;
  }
  if (cleared) invalidateSheetRowsCache(TEACHER_LIST_SHEET);
  return cleared;
}

/**
 * Delete a class. Requires an empty roster first (students must be removed).
 * Also clears teacher assignments linked to this class.
 */
async function deleteClass(classId) {
  classId = String(classId || '').trim();
  if (!classId) throw new Error('Class ID is required.');

  const detail = await getClassDetail(classId);
  const roster = detail.students || [];
  if (roster.length) {
    throw new Error(
      'Remove all ' + roster.length + ' student(s) from this class before deleting it.'
    );
  }

  const classRows = await getSheetRows(CLASS_LIST_SHEET, { skipCache: true });
  let classRowIndex = -1;
  for (let i = 1; i < classRows.length; i++) {
    if (String(classRows[i][CLASS_COL.classId] || '') === classId) {
      classRowIndex = i + 1;
      break;
    }
  }
  if (classRowIndex < 0) throw new Error('Class not found.');

  const teacherLinks = await blankMatchingRows(CLASS_TEACHERS_SHEET, 0, classId);
  const subjectLinks = await blankMatchingRows(TEACHER_CLASS_SUBJECTS_SHEET, 1, classId);
  const homeroomsCleared = await clearHomeroomAssignments(classId);

  await deleteRows(CLASS_LIST_SHEET, [classRowIndex]);
  invalidateSheetRowsCache(CLASS_LIST_SHEET);

  return {
    deleted: true,
    classId,
    name: detail.name,
    teacherLinksCleared: teacherLinks,
    subjectLinksCleared: subjectLinks,
    homeroomsCleared
  };
}

module.exports = {
  PORTAL_FULL,
  PORTAL_CONTENT,
  normalizePortalMode,
  listClassesDetailed,
  getClassDetail,
  planHomeroomIds,
  setClassHomeroom,
  saveClass,
  getClassById,
  deleteClass,
  listAvailableStudents,
  importStudentToClass,
  removeStudentFromClass,
  nextClassId,
  parseAllowedDays,
  formatAllowedDays
};
