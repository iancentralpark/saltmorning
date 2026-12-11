const { STUDENT_LIST_SHEET, STUDENT_WITHDRAWN_SHEET } = require('./config');
const { getSheetRows, appendRows, updateRange } = require('./sheets');
const { cacheDelete, cacheDeletePrefix } = require('./cache');
const { invalidateWorkCache } = require('./workCacheService');

const LOGIN_ID_COL = 4;
const LOGIN_PW_COL = 5;

async function ensureStudentLoginColumns() {
  const { isSupabaseEnabled } = require('./supabaseClient');
  if (isSupabaseEnabled()) return;
  const data = await getSheetRows(STUDENT_LIST_SHEET);
  if (!data.length) return;
  const header = data[0] || [];
  const needsId = String(header[LOGIN_ID_COL] || '').trim() !== 'LoginID';
  const needsPw = String(header[LOGIN_PW_COL] || '').trim() !== 'LoginPassword';
  if (!needsId && !needsPw) return;
  const next = header.slice();
  while (next.length <= LOGIN_PW_COL) next.push('');
  if (needsId) next[LOGIN_ID_COL] = 'LoginID';
  if (needsPw) next[LOGIN_PW_COL] = 'LoginPassword';
  await updateRange(STUDENT_LIST_SHEET, 'A1:F1', [next]);
}

async function buildClassStudentDirectory(classId, ctx) {
  classId = String(classId);
  const nameMap = {};
  const statusMap = {};

  async function loadStudents() {
    if (ctx && typeof ctx.sheetRows === 'function') {
      return ctx.sheetRows(STUDENT_LIST_SHEET);
    }
    return getSheetRows(STUDENT_LIST_SHEET);
  }

  async function loadWithdrawn() {
    if (ctx && typeof ctx.sheetRows === 'function') {
      return ctx.sheetRows(STUDENT_WITHDRAWN_SHEET);
    }
    return getSheetRows(STUDENT_WITHDRAWN_SHEET);
  }

  const data = await loadStudents();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][2]) !== classId) continue;
    const sid = String(data[i][0]);
    nameMap[sid] = String(data[i][1] || sid);
    statusMap[sid] = String(data[i][3] || '').trim() || 'Enrolled';
  }

  try {
    const withdrawn = await loadWithdrawn();
    for (let i = 1; i < withdrawn.length; i++) {
      if (String(withdrawn[i][3]) !== classId) continue;
      const sid = String(withdrawn[i][1]);
      if (!nameMap[sid]) nameMap[sid] = String(withdrawn[i][2] || sid);
      if (!statusMap[sid] || statusMap[sid] === 'Withdrawn') statusMap[sid] = 'Withdrawn';
    }
  } catch (e) { /* sheet may not exist yet */ }

  return { nameMap, statusMap };
}

function parseStudentIdNumber_(studentId) {
  const m = String(studentId || '').match(/^S(\d+)$/i);
  return m ? parseInt(m[1], 10) : null;
}

async function collectUsedStudentIds_() {
  const used = new Set();
  let maxNum = 0;

  const data = await getSheetRows(STUDENT_LIST_SHEET);
  for (let i = 1; i < data.length; i++) {
    const sid = String(data[i][0] || '').trim();
    if (!sid) continue;
    used.add(sid);
    const num = parseStudentIdNumber_(sid);
    if (num != null) maxNum = Math.max(maxNum, num);
  }

  try {
    const withdrawn = await getSheetRows(STUDENT_WITHDRAWN_SHEET);
    for (let i = 1; i < withdrawn.length; i++) {
      const sid = String(withdrawn[i][1] || '').trim();
      if (!sid) continue;
      used.add(sid);
      const num = parseStudentIdNumber_(sid);
      if (num != null) maxNum = Math.max(maxNum, num);
    }
  } catch (e) { /* sheet may not exist yet */ }

  return { used, maxNum };
}

/** Next Student_ID across all classes — never reuse an existing S### id. */
async function generateNextStudentId() {
  const { used, maxNum } = await collectUsedStudentIds_();
  let nextNum = maxNum + 1;
  let candidate;
  do {
    candidate = 'S' + String(nextNum).padStart(3, '0');
    nextNum += 1;
  } while (used.has(candidate));
  return candidate;
}

async function addEnrolledStudent(classId, name, loginId, loginPassword) {
  classId = String(classId || '').trim();
  name = String(name || '').trim();
  loginId = String(loginId || '').trim();
  loginPassword = String(loginPassword || '').trim();
  if (!classId || !name) throw new Error('Class and student name are required.');

  await ensureStudentLoginColumns();
  const data = await getSheetRows(STUDENT_LIST_SHEET, { skipCache: true });
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][2]) !== classId) continue;
    if (String(data[i][1] || '').trim().toLowerCase() === name.toLowerCase() &&
        String(data[i][3] || '').trim() === 'Enrolled') {
      throw new Error('A student with this name is already enrolled.');
    }
  }

  const studentId = await generateNextStudentId();
  let maxSort = -1;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][2]) !== classId) continue;
    if (String(data[i][3] || '').trim() !== 'Enrolled') continue;
    maxSort = Math.max(maxSort, Number(data[i][6]) || 0);
  }
  await appendRows(STUDENT_LIST_SHEET, [[studentId, name, classId, 'Enrolled', loginId, loginPassword, maxSort + 1]]);

  invalidateWorkCache(classId);
  cacheDeletePrefix('sidebar_v1_');
  cacheDelete('classes_v1');
  cacheDelete('portal_logins_v1_' + classId);

  return {
    studentId,
    name,
    classId,
    message: name + ' (' + studentId + ') added to the class.'
  };
}

async function renameStudent(classId, studentId, name) {
  classId = String(classId || '').trim();
  studentId = String(studentId || '').trim();
  name = String(name || '').trim();
  if (!classId || !studentId) throw new Error('Class and student are required.');
  if (!name) throw new Error('Student name is required.');
  if (name.length > 60) throw new Error('Name is too long (max 60 characters).');

  const data = await getSheetRows(STUDENT_LIST_SHEET, { skipCache: true });
  let rowIndex = -1;
  let previousName = '';
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) !== studentId) continue;
    if (String(data[i][2]) !== classId) continue;
    rowIndex = i;
    previousName = String(data[i][1] || '');
    break;
  }
  if (rowIndex === -1) throw new Error('Student not found in this class.');

  if (name.toLowerCase() !== previousName.toLowerCase()) {
    for (let i = 1; i < data.length; i++) {
      if (i === rowIndex) continue;
      if (String(data[i][2]) !== classId) continue;
      if (String(data[i][3] || '').trim() !== 'Enrolled') continue;
      if (String(data[i][1] || '').trim().toLowerCase() === name.toLowerCase()) {
        throw new Error('A student with this name is already enrolled.');
      }
    }
  }

  const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
  if (isSupabaseEnabled()) {
    // Sheet-column update for STUDENT_LIST_SHEET only supports columns D-G in Supabase
    // mode (see supabaseSheetAdapterPhase3.js) — write the name straight to `students`.
    const db = getSupabase();
    const { error } = await db.from('students').update({ name: name }).eq('id', studentId).eq('class_id', classId);
    if (error) throw new Error(error.message || 'Could not rename student.');
  } else {
    await updateRange(STUDENT_LIST_SHEET, 'B' + (rowIndex + 1), [[name]]);
  }

  const { invalidateSheetRowsCache } = require('./sheets');
  invalidateSheetRowsCache(STUDENT_LIST_SHEET);
  invalidateWorkCache(classId);
  cacheDeletePrefix('sidebar_v1_');
  cacheDelete('classes_v1');
  cacheDelete('portal_logins_v1_' + classId);

  return {
    studentId: studentId,
    previousName: previousName,
    name: name,
    message: (previousName || studentId) + ' renamed to "' + name + '".'
  };
}

async function reorderClassStudents(classId, studentIds) {
  classId = String(classId || '').trim();
  const orderedIds = (Array.isArray(studentIds) ? studentIds : [])
    .map(function(id) { return String(id || '').trim(); })
    .filter(Boolean);
  if (!classId) throw new Error('classId is required.');
  if (!orderedIds.length) throw new Error('studentIds are required.');

  const data = await getSheetRows(STUDENT_LIST_SHEET, { skipCache: true });
  const enrolledIds = [];
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][2]) !== classId) continue;
    if (String(data[i][3] || '').trim() !== 'Enrolled') continue;
    enrolledIds.push(String(data[i][0]));
  }
  const enrolledSet = new Set(enrolledIds);
  for (let i = 0; i < orderedIds.length; i++) {
    if (!enrolledSet.has(orderedIds[i])) {
      throw new Error('Student not enrolled in this class: ' + orderedIds[i]);
    }
  }
  const finalOrder = orderedIds.slice();
  enrolledIds.forEach(function(id) {
    if (finalOrder.indexOf(id) < 0) finalOrder.push(id);
  });

  const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
  if (isSupabaseEnabled()) {
    const db = getSupabase();
    for (let i = 0; i < finalOrder.length; i++) {
      const { error } = await db
        .from('students')
        .update({ sort_order: i })
        .eq('id', finalOrder[i])
        .eq('class_id', classId);
      if (error) throw new Error(error.message);
    }
  } else {
    const { updateRange } = require('./sheets');
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][2]) !== classId) continue;
      const sid = String(data[i][0]);
      const idx = finalOrder.indexOf(sid);
      if (idx < 0) continue;
      await updateRange(STUDENT_LIST_SHEET, 'G' + (i + 1), [[idx]]);
    }
  }

  const { invalidateSheetRowsCache } = require('./sheets');
  invalidateSheetRowsCache(STUDENT_LIST_SHEET);
  invalidateWorkCache(classId);
  cacheDeletePrefix('sidebar_v1_');
  cacheDelete('portal_logins_v1_' + classId);

  return {
    ok: true,
    classId: classId,
    studentIds: finalOrder,
    message: 'Student order saved.'
  };
}

function namesWouldCollide(movedName, otherName, roster) {
  const { matchStudentName } = require('./classLogService');
  if (matchStudentName(movedName, otherName, roster)) return true;
  if (matchStudentName(otherName, movedName, roster)) return true;
  return false;
}

async function retargetClassRows(spec) {
  const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
  if (isSupabaseEnabled()) {
    const db = getSupabase();
    const { error } = await db
      .from(spec.table)
      .update({ class_id: spec.toClassId })
      .eq(spec.studentColumn || 'student_id', spec.studentId)
      .eq('class_id', spec.fromClassId);
    if (error) throw new Error(error.message || ('Could not update ' + spec.table));
    return;
  }
  const data = await getSheetRows(spec.sheet, { skipCache: true });
  const col = String.fromCharCode(65 + spec.classCol);
  let changed = false;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][spec.studentCol]) !== spec.studentId) continue;
    if (String(data[i][spec.classCol]) !== spec.fromClassId) continue;
    await updateRange(spec.sheet, col + (i + 1), [[spec.toClassId]]);
    changed = true;
  }
  if (changed) {
    const { invalidateSheetRowsCache } = require('./sheets');
    invalidateSheetRowsCache(spec.sheet);
  }
}

async function moveStudentToClass(fromClassId, studentId, toClassId) {
  const {
    CLASS_LIST_SHEET,
    MESSAGES_SHEET,
    STUDENT_LEAVE_SHEET,
    STUDENT_PLANNED_ATTENDANCE_SHEET,
    MAKEUP_SHEET
  } = require('./config');
  const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
  const { invalidateSheetRowsCache } = require('./sheets');
  const { getEnrolledStudents } = require('./homeworkService');
  const { reassignStudentAttendance } = require('./studentService');

  fromClassId = String(fromClassId || '').trim();
  toClassId = String(toClassId || '').trim();
  studentId = String(studentId || '').trim();
  if (!fromClassId || !toClassId || !studentId) throw new Error('Class and student are required.');
  if (fromClassId === toClassId) throw new Error('Choose a different class.');
  if (fromClassId === 'SYS' || toClassId === 'SYS') throw new Error('That class cannot be used.');
  if (toClassId === 'ONLINE' && isSupabaseEnabled()) {
    await require('./supabaseStudentService').ensureOnlineClass();
  }

  const classRows = await getSheetRows(CLASS_LIST_SHEET, { skipCache: true });
  let fromClass = null;
  let toClass = null;
  for (let i = 1; i < classRows.length; i++) {
    const id = String(classRows[i][0] || '');
    if (id === fromClassId) fromClass = { id: id, name: String(classRows[i][1] || id) };
    if (id === toClassId) toClass = { id: id, name: String(classRows[i][1] || id) };
  }
  if (!fromClass) throw new Error('Current class was not found.');
  if (!toClass) throw new Error('That class was not found.');

  const students = await getSheetRows(STUDENT_LIST_SHEET, { skipCache: true });
  let rowIndex = -1;
  let name = '';
  let status = '';
  let currentClassId = '';
  for (let i = 1; i < students.length; i++) {
    if (String(students[i][0]) !== studentId) continue;
    rowIndex = i;
    name = String(students[i][1] || '').trim();
    currentClassId = String(students[i][2] || '');
    status = String(students[i][3] || '').trim();
    break;
  }
  if (rowIndex < 0) throw new Error('Student not found.');
  if (status !== 'Enrolled') throw new Error('Only an enrolled student can move to another class.');

  const alreadyThere = currentClassId === toClassId;
  if (!alreadyThere && currentClassId !== fromClassId) {
    throw new Error('This student is not in the class you have open.');
  }

  const destStudents = await getEnrolledStudents(toClassId);
  const roster = destStudents.map(function(s) { return { id: s.id, name: s.name }; });
  if (!alreadyThere) roster.push({ id: studentId, name: name });
  for (let i = 0; i < destStudents.length; i++) {
    const other = destStudents[i];
    if (String(other.id) === studentId) continue;
    if (namesWouldCollide(name, other.name, roster)) {
      throw new Error(
        'That class already has a student named "' + other.name +
        '". Rename one of them first so the class log does not mix their rows.'
      );
    }
  }

  if (!alreadyThere) {
    let nextSort = 0;
    destStudents.forEach(function(s) {
      const n = Number(s.sortOrder) || 0;
      if (n >= nextSort) nextSort = n + 1;
    });
    if (isSupabaseEnabled()) {
      const db = getSupabase();
      const { data, error } = await db
        .from('students')
        .update({ class_id: toClassId, sort_order: nextSort })
        .eq('id', studentId)
        .eq('class_id', fromClassId)
        .select('id');
      if (error) throw new Error(error.message || 'Could not move student.');
      if (!data || !data.length) throw new Error('This student is not in the class you have open.');
    } else {
      const sheetRow = rowIndex + 1;
      await updateRange(STUDENT_LIST_SHEET, 'C' + sheetRow, [[toClassId]]);
      await updateRange(STUDENT_LIST_SHEET, 'G' + sheetRow, [[nextSort]]);
    }
    invalidateSheetRowsCache(STUDENT_LIST_SHEET);
  }

  const warnings = [];
  let attendance = { moved: 0, merged: 0 };
  try {
    attendance = await reassignStudentAttendance(studentId, fromClassId, toClassId);
  } catch (err) {
    warnings.push(err.message || 'Attendance records could not be moved.');
    console.error('moveStudentToClass attendance', err);
  }

  const follow = [
    { table: 'messages', sheet: MESSAGES_SHEET, studentCol: 3, classCol: 2, label: 'Messages' },
    { table: 'student_leaves', sheet: STUDENT_LEAVE_SHEET, studentCol: 1, classCol: 3, label: 'Leave' },
    { table: 'student_planned_attendance', sheet: STUDENT_PLANNED_ATTENDANCE_SHEET, studentCol: 1, classCol: 3, label: 'Advance notice' },
    { table: 'makeup_lessons', sheet: MAKEUP_SHEET, studentCol: 2, classCol: 1, label: 'Makeup' }
  ];
  for (let i = 0; i < follow.length; i++) {
    const spec = follow[i];
    try {
      await retargetClassRows({
        table: spec.table,
        sheet: spec.sheet,
        studentCol: spec.studentCol,
        classCol: spec.classCol,
        studentId: studentId,
        fromClassId: fromClassId,
        toClassId: toClassId
      });
    } catch (err) {
      warnings.push(spec.label + ': ' + (err.message || 'could not move'));
      console.error('moveStudentToClass ' + spec.table, err);
    }
  }

  let classLog = null;
  try {
    classLog = await require('./classLogService').addStudentToCurrentClassLog(toClassId);
  } catch (err) {
    warnings.push('Class log: ' + (err.message || 'could not add a row'));
    console.error('moveStudentToClass class log', err);
  }

  if (toClassId === 'ONLINE' && fromClassId !== 'ONLINE') {
    try {
      const { formatSheetDate } = require('./dateUtils');
      const { backfillWithdrawnInClassLog } = require('./classLogService');
      await backfillWithdrawnInClassLog(fromClassId, name, formatSheetDate(new Date()));
    } catch (err) {
      warnings.push('Class log: ' + (err.message || 'could not mark 퇴원'));
      console.error('moveStudentToClass withdrawn mark', err);
    }
  }

  invalidateSheetRowsCache(STUDENT_LIST_SHEET);
  invalidateSheetRowsCache(CLASS_LIST_SHEET);
  invalidateWorkCache(fromClassId);
  invalidateWorkCache(toClassId);
  cacheDeletePrefix('sidebar_v1_');
  cacheDelete('classes_v1');
  cacheDelete('portal_logins_v1_' + fromClassId);
  cacheDelete('portal_logins_v1_' + toClassId);

  let message = (name || studentId) + ' moved to ' + toClass.name + '.';
  if (warnings.length) message += ' ' + warnings.join(' ');

  return {
    ok: true,
    studentId: studentId,
    name: name,
    fromClassId: fromClassId,
    fromClassName: fromClass.name,
    toClassId: toClassId,
    toClassName: toClass.name,
    attendanceMoved: attendance.moved,
    attendanceMerged: attendance.merged,
    classLog: classLog,
    warnings: warnings,
    message: message
  };
}

module.exports = {
  buildClassStudentDirectory,
  addEnrolledStudent,
  renameStudent,
  reorderClassStudents,
  ensureStudentLoginColumns,
  moveStudentToClass
};
