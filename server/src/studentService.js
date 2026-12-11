const { ATTENDANCE_SHEET, STUDENT_LIST_SHEET } = require('./config');
const { getSheetRows, updateRange, appendRows, deleteRow, invalidateSheetRowsCache } = require('./sheets');
const { formatSheetDate } = require('./dateUtils');
const { cacheDeletePrefix } = require('./cache');
const { invalidateWorkCache } = require('./workCacheService');
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');

function normalizeVocabScore(val) {
  if (val === '' || val == null) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function vocabForStorage(val) {
  const n = normalizeVocabScore(val);
  return n == null ? null : n;
}

function findAttendanceRowIndexes(data, classId, studentId, dateStr) {
  const rows = [];
  for (let i = 1; i < data.length; i++) {
    if (formatSheetDate(data[i][0]) === dateStr &&
        String(data[i][1]) === classId &&
        String(data[i][2]) === studentId) {
      rows.push(i + 1);
    }
  }
  return rows;
}

async function loadAttendanceRecord(classId, studentId, dateStr) {
  if (isSupabaseEnabled()) {
    const db = getSupabase();
    const { data, error } = await db
      .from('attendance_records')
      .select('attendance, vocab_score')
      .eq('record_date', dateStr)
      .eq('class_id', classId)
      .eq('student_id', studentId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }

  const data = await getSheetRows(ATTENDANCE_SHEET, { skipCache: true });
  const rows = findAttendanceRowIndexes(data, classId, studentId, dateStr);
  if (!rows.length) return null;
  const row = data[rows[rows.length - 1] - 1];
  return {
    attendance: row[3] || '',
    vocab_score: normalizeVocabScore(row[4])
  };
}

async function upsertAttendanceSupabase(classId, studentId, dateStr, attendance, vocabScore) {
  const db = getSupabase();
  const { error } = await db.from('attendance_records').upsert({
    record_date: dateStr,
    class_id: classId,
    student_id: studentId,
    attendance: String(attendance || ''),
    vocab_score: vocabForStorage(vocabScore)
  }, { onConflict: 'record_date,class_id,student_id' });
  if (error) throw new Error(error.message);
}

async function deleteAttendanceSupabase(classId, studentId, dateStr) {
  const db = getSupabase();
  const { error } = await db.from('attendance_records').delete().match({
    record_date: dateStr,
    class_id: classId,
    student_id: studentId
  });
  if (error) throw new Error(error.message);
}

function afterAttendanceWrite(classId, dateStr) {
  cacheDeletePrefix('sidebar_v1_');
  invalidateWorkCache(classId, dateStr);
  invalidateSheetRowsCache(ATTENDANCE_SHEET);
}

function historyRank(rec) {
  let score = 0;
  if (String(rec.attendance || '').trim()) score += 2;
  if (rec.vocabScore != null && Number(rec.vocabScore) > 0) score += 1;
  return score;
}

function mergeHistoryByDate(records) {
  const map = new Map();
  records.forEach(function(rec) {
    const prev = map.get(rec.dateStr);
    if (!prev || historyRank(rec) > historyRank(prev)) map.set(rec.dateStr, rec);
  });
  return Array.from(map.values()).sort(function(a, b) {
    return a.dateStr < b.dateStr ? -1 : a.dateStr > b.dateStr ? 1 : 0;
  });
}

async function studentIsEnrolledIn(classId, studentId) {
  const students = await getSheetRows(STUDENT_LIST_SHEET);
  for (let i = 1; i < students.length; i++) {
    if (String(students[i][0]) !== studentId) continue;
    if (String(students[i][2]) !== classId) continue;
    if (String(students[i][3] || '').trim() === 'Enrolled') return true;
  }
  return false;
}

async function getStudentHistory(classId, studentId) {
  classId = String(classId);
  studentId = String(studentId);
  const [data, enrolledHere] = await Promise.all([
    getSheetRows(ATTENDANCE_SHEET, { skipCache: true }),
    studentIsEnrolledIn(classId, studentId)
  ]);
  const records = [];
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][2]) !== studentId) continue;
    const rowClass = String(data[i][1]);
    if (!enrolledHere && rowClass !== classId) continue;
    records.push({
      dateStr: formatSheetDate(data[i][0]),
      classId: rowClass,
      attendance: data[i][3],
      vocabScore: normalizeVocabScore(data[i][4])
    });
  }
  return mergeHistoryByDate(records);
}

function mergeAttendanceFields(dest, src) {
  const destAtt = String((dest && dest.attendance) || '').trim();
  const srcAtt = String((src && src.attendance) || '').trim();
  function positiveVocab(row) {
    if (!row) return null;
    const n = normalizeVocabScore(row.vocab_score != null ? row.vocab_score : row.vocabScore);
    return n != null && n > 0 ? n : null;
  }
  const destVocab = positiveVocab(dest);
  const srcVocab = positiveVocab(src);
  return {
    attendance: destAtt || srcAtt,
    vocab_score: destVocab != null ? destVocab : srcVocab
  };
}

async function fetchAttendanceForClass(studentId, classId) {
  const db = getSupabase();
  const out = [];
  const page = 1000;
  for (let from = 0; from < 20000; from += page) {
    const { data, error } = await db
      .from('attendance_records')
      .select('id, record_date, attendance, vocab_score')
      .eq('student_id', studentId)
      .eq('class_id', classId)
      .range(from, from + page - 1);
    if (error) throw new Error(error.message);
    if (!data || !data.length) break;
    out.push.apply(out, data);
    if (data.length < page) break;
  }
  return out;
}

async function reassignAttendanceSupabase(studentId, fromClassId, toClassId) {
  const db = getSupabase();
  const destRows = await fetchAttendanceForClass(studentId, toClassId);
  const destByDate = {};
  destRows.forEach(function(row) {
    destByDate[formatSheetDate(row.record_date)] = row;
  });

  let merged = 0;
  if (destRows.length) {
    const sourceRows = await fetchAttendanceForClass(studentId, fromClassId);
    for (let i = 0; i < sourceRows.length; i++) {
      const src = sourceRows[i];
      const dateStr = formatSheetDate(src.record_date);
      const dest = destByDate[dateStr];
      if (!dest) continue;
      const fields = mergeAttendanceFields(dest, src);
      const { error: upErr } = await db.from('attendance_records').update({
        attendance: fields.attendance,
        vocab_score: fields.vocab_score
      }).eq('id', dest.id);
      if (upErr) throw new Error(upErr.message);
      const { error: delErr } = await db.from('attendance_records').delete().eq('id', src.id);
      if (delErr) throw new Error(delErr.message);
      dest.attendance = fields.attendance;
      dest.vocab_score = fields.vocab_score;
      merged++;
    }
  }

  const { data: movedRows, error } = await db
    .from('attendance_records')
    .update({ class_id: toClassId })
    .eq('student_id', studentId)
    .eq('class_id', fromClassId)
    .select('id');
  if (error) throw new Error(error.message);
  return { moved: (movedRows || []).length, merged: merged };
}

async function reassignAttendanceSheet(studentId, fromClassId, toClassId) {
  const data = await getSheetRows(ATTENDANCE_SHEET, { skipCache: true });
  const source = [];
  const destByDate = {};
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][2]) !== studentId) continue;
    const dateStr = formatSheetDate(data[i][0]);
    const entry = {
      row: i + 1,
      dateStr: dateStr,
      attendance: data[i][3],
      vocab_score: data[i][4]
    };
    const cid = String(data[i][1]);
    if (cid === fromClassId) source.push(entry);
    else if (cid === toClassId && !destByDate[dateStr]) destByDate[dateStr] = entry;
  }

  const keep = [];
  const removeRows = [];
  let merged = 0;
  source.forEach(function(src) {
    const dest = destByDate[src.dateStr];
    if (!dest) {
      keep.push(src);
      destByDate[src.dateStr] = src;
      return;
    }
    const fields = mergeAttendanceFields(dest, src);
    dest.attendance = fields.attendance;
    dest.vocab_score = fields.vocab_score;
    dest._dirty = true;
    removeRows.push(src.row);
    merged++;
  });

  for (let i = 0; i < keep.length; i++) {
    await updateRange(ATTENDANCE_SHEET, 'B' + keep[i].row, [[toClassId]]);
  }
  const destEntries = Object.keys(destByDate).map(function(k) { return destByDate[k]; });
  for (let i = 0; i < destEntries.length; i++) {
    const dest = destEntries[i];
    if (!dest._dirty) continue;
    const vocabCell = dest.vocab_score == null ? '' : dest.vocab_score;
    await updateRange(ATTENDANCE_SHEET, 'D' + dest.row + ':E' + dest.row, [[dest.attendance || '', vocabCell]]);
  }
  removeRows.sort(function(a, b) { return b - a; });
  for (let i = 0; i < removeRows.length; i++) {
    await deleteRow(ATTENDANCE_SHEET, removeRows[i]);
  }
  return { moved: keep.length, merged: merged };
}

async function reassignStudentAttendance(studentId, fromClassId, toClassId) {
  studentId = String(studentId || '').trim();
  fromClassId = String(fromClassId || '').trim();
  toClassId = String(toClassId || '').trim();
  if (!studentId || !fromClassId || !toClassId) throw new Error('Class and student are required.');
  if (fromClassId === toClassId) return { moved: 0, merged: 0 };

  const result = isSupabaseEnabled()
    ? await reassignAttendanceSupabase(studentId, fromClassId, toClassId)
    : await reassignAttendanceSheet(studentId, fromClassId, toClassId);
  afterAttendanceWrite(fromClassId);
  afterAttendanceWrite(toClassId);
  return result;
}

async function updateStudentRecord(classId, studentId, dateStr, attendance, vocabScore) {
  classId = String(classId);
  studentId = String(studentId);
  dateStr = formatSheetDate(dateStr);

  const existing = await loadAttendanceRecord(classId, studentId, dateStr);
  let attVal = String(attendance || '');
  let vocabVal = vocabForStorage(vocabScore);

  if (!attVal && existing && existing.attendance) attVal = String(existing.attendance);
  if (vocabVal == null && existing && existing.vocab_score != null) {
    vocabVal = normalizeVocabScore(existing.vocab_score);
  }

  if (!attVal && (vocabVal == null || vocabVal === 0)) {
    return 'Nothing to save.';
  }

  if (isSupabaseEnabled()) {
    await upsertAttendanceSupabase(classId, studentId, dateStr, attVal, vocabVal);
    afterAttendanceWrite(classId, dateStr);
    return existing ? 'Saved changes.' : 'Saved new record.';
  }

  const data = await getSheetRows(ATTENDANCE_SHEET, { skipCache: true });
  const rows = findAttendanceRowIndexes(data, classId, studentId, dateStr);
  const vocabCell = vocabVal == null ? '' : vocabVal;
  if (rows.length) {
    const target = rows[rows.length - 1];
    await updateRange(ATTENDANCE_SHEET, `D${target}:E${target}`, [[attVal, vocabCell]]);
    for (let j = rows.length - 2; j >= 0; j--) {
      await deleteRow(ATTENDANCE_SHEET, rows[j]);
    }
    afterAttendanceWrite(classId, dateStr);
    return 'Saved changes.';
  }
  await appendRows(ATTENDANCE_SHEET, [[dateStr, classId, studentId, attVal, vocabCell]]);
  afterAttendanceWrite(classId, dateStr);
  return 'Saved new record.';
}

async function deleteStudentRecord(classId, studentId, dateStr) {
  classId = String(classId);
  studentId = String(studentId);
  dateStr = formatSheetDate(dateStr);

  if (isSupabaseEnabled()) {
    const existing = await loadAttendanceRecord(classId, studentId, dateStr);
    if (!existing) return 'No record to clear.';
    await deleteAttendanceSupabase(classId, studentId, dateStr);
    afterAttendanceWrite(classId, dateStr);
    return 'Cleared.';
  }

  const data = await getSheetRows(ATTENDANCE_SHEET, { skipCache: true });
  const rows = findAttendanceRowIndexes(data, classId, studentId, dateStr);
  if (!rows.length) return 'No record to clear.';
  for (let j = rows.length - 1; j >= 0; j--) {
    await deleteRow(ATTENDANCE_SHEET, rows[j]);
  }
  afterAttendanceWrite(classId, dateStr);
  return 'Cleared.';
}

module.exports = {
  getStudentHistory,
  updateStudentRecord,
  deleteStudentRecord,
  reassignStudentAttendance,
  mergeAttendanceFields
};
