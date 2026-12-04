const { CLASS_LOG_TAB_BY_CLASS_ID, TIMEZONE, STUDENT_WITHDRAWN_SHEET } = require('./config');
const { getSheetRows } = require('./sheets');
const { getEnrolledStudents } = require('./homeworkService');
const {
  getClassLogValues,
  getClassLogColumnA,
  invalidateClassLogColumnACache,
  updateClassLogRange,
  batchClassLogUpdate,
  getClassLogSheetId,
  ensureClassLogColumnCount,
  colLetter,
  a1Cell
} = require('./classLogSheets');
const { formatSheetDate } = require('./dateUtils');

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const MONTH_HEADER_RE = /^[A-Za-z]+, 20\d{2}$/;

function getTabConfig(classId) {
  const cfg = CLASS_LOG_TAB_BY_CLASS_ID[String(classId)];
  if (!cfg) return null;
  return cfg;
}

function monthHeaderForDate(dateStr) {
  const p = dateStr.split('-');
  const y = Number(p[0]);
  const m = Number(p[1]) - 1;
  return MONTH_NAMES[m] + ', ' + y;
}

function monthHeaderToFirstDay(monthHeader) {
  const m = String(monthHeader || '').trim().match(/^([A-Za-z]+),\s*(20\d{2})$/);
  if (!m) return '';
  const idx = MONTH_NAMES.indexOf(m[1]);
  if (idx < 0) return '';
  const month = String(idx + 1).padStart(2, '0');
  return m[2] + '-' + month + '-01';
}

function compareDateStr(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function findClassIdForTab(tabName) {
  const target = String(tabName || '').trim();
  for (const classId of Object.keys(CLASS_LOG_TAB_BY_CLASS_ID)) {
    const cfg = CLASS_LOG_TAB_BY_CLASS_ID[classId];
    if (String(cfg.tab || '').trim() === target) return classId;
  }
  return null;
}

function dateFromClassLogLabel(label, monthFirstDay) {
  const short = parseShortDateLabel(label);
  if (short) return short;
  const normalized = normalizeWeekdayLabel(label);
  if (!normalized || !monthFirstDay || !/[a-z]/i.test(normalized)) return '';
  const dayMatch = normalized.match(/(\d{1,2})\s*$/);
  if (!dayMatch) return '';
  const day = Number(dayMatch[1]);
  if (day < 1 || day > 31) return '';
  const ds = monthFirstDay.slice(0, 8) + String(day).padStart(2, '0');
  return normalizeWeekdayLabel(formatLongDateLabel(ds)) === normalized ? ds : '';
}

function parseShortDateLabel(shortLabel, fallbackYear) {
  const m = String(shortLabel || '').trim().match(/^(\d{2})\.(\d{2})\.(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]) >= 70 ? '19' + m[1] : '20' + m[1];
  return y + '-' + m[2] + '-' + m[3];
}

async function getWithdrawalDateMap(classId) {
  classId = String(classId);
  let data;
  try {
    data = await getSheetRows(STUDENT_WITHDRAWN_SHEET);
  } catch (e) {
    return {};
  }
  const map = {};
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][3]) !== classId) continue;
    const sid = String(data[i][1]);
    const wd = formatSheetDate(data[i][7]);
    if (!wd) continue;
    if (!map[sid] || compareDateStr(wd, map[sid]) < 0) map[sid] = wd;
  }
  return map;
}

/** Students who should have a row in this month's class log block. */
async function getClassLogRosterForMonth(classId, monthFirstDayStr) {
  classId = String(classId);
  monthFirstDayStr = formatSheetDate(monthFirstDayStr);
  const rosterMap = {};
  const enrolled = await getEnrolledStudents(classId);
  enrolled.forEach(s => { rosterMap[String(s.id)] = { id: String(s.id), name: s.name }; });

  let data;
  try {
    data = await getSheetRows(STUDENT_WITHDRAWN_SHEET);
  } catch (e) {
    data = [];
  }
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][3]) !== classId) continue;
    const sid = String(data[i][1]);
    const wd = formatSheetDate(data[i][7]);
    if (!wd || compareDateStr(wd, monthFirstDayStr) < 0) continue;
    if (!rosterMap[sid]) {
      rosterMap[sid] = { id: sid, name: String(data[i][2] || sid) };
    }
  }
  return Object.values(rosterMap).sort((a, b) => a.name.localeCompare(b.name));
}

function getChambitMarkForStudent(studentId, dateStr, read, leaveMap, withdrawalMap) {
  const wd = withdrawalMap[String(studentId)];
  if (wd && compareDateStr(dateStr, wd) >= 0) return '퇴원';
  if (leaveMap[String(studentId)]) return '휴원';
  return read ? 'O' : 'X';
}

function formatLongDateLabel(dateStr) {
  const d = new Date(dateStr + 'T12:00:00');
  return DAY_NAMES[d.getDay()] + ', ' + d.getDate();
}

function formatShortDateLabel(dateStr) {
  const p = dateStr.split('-');
  return p[0].slice(-2) + '.' + p[1] + '.' + p[2];
}

function normalizeCell(s) {
  return String(s || '').trim().toLowerCase();
}

/** English word tokens from a name cell (ignores Hangul / punctuation). */
function englishNameTokens(name) {
  return String(name || '')
    .split(/[\s,]+/)
    .map(function(t) { return t.trim(); })
    .filter(function(t) { return /^[A-Za-z][A-Za-z'-]*$/.test(t); })
    .map(function(t) { return t.toLowerCase(); });
}

/** True when sheet English tokens safely align with a roster English name. */
function englishTokensCompatible(rosterToks, sheetToks) {
  if (!rosterToks.length || !sheetToks.length) return false;
  // Historical cells often store only the given name: "호윤혁 Ethan" ↔ "Ethan Ho"
  if (sheetToks.every(function(t) { return rosterToks.includes(t); }) &&
      sheetToks.some(function(t) { return t.length >= 3; })) {
    return true;
  }
  if (rosterToks.every(function(t) { return sheetToks.includes(t); }) &&
      rosterToks.some(function(t) { return t.length >= 3; })) {
    return true;
  }
  return false;
}

/**
 * Match roster name ↔ class-log column A.
 * Exact / full-name contains, plus historical "한글 EnglishFirst" ↔ "EnglishFirst Last"
 * when that English token set uniquely identifies one roster student
 * (so "Paul Lee" must not hit "Sean Lee").
 */
function matchStudentName(backendName, logName, roster) {
  const bn = normalizeCell(backendName);
  const ln = normalizeCell(logName);
  if (!bn || !ln) return false;
  if (ln === bn) return true;
  if (ln.includes(bn)) return true;

  const bToks = englishNameTokens(backendName);
  const lToks = englishNameTokens(logName);
  if (!englishTokensCompatible(bToks, lToks)) return false;

  if (!Array.isArray(roster) || !roster.length) return true;

  const hits = roster.filter(function(s) {
    return englishTokensCompatible(englishNameTokens(s.name), lToks);
  });
  if (hits.length !== 1) return false;
  return normalizeCell(hits[0].name) === bn;
}

async function resolveBlockEnd(tabName, monthStart0) {
  const colA = await getClassLogColumnA(tabName, Math.max(400, monthStart0 + 120));
  return findNextMonthStart(colA, monthStart0);
}

function findMonthBlockStart(colA, monthHeader) {
  const exact = String(monthHeader).trim();
  for (let i = 0; i < colA.length; i++) {
    const cell = colA[i] && colA[i][0];
    if (cell && String(cell).trim() === exact) return i;
  }
  const monthName = exact.split(',')[0].trim();
  const yearPart = (exact.split(',')[1] || '').trim();
  for (let i = 0; i < colA.length; i++) {
    const cell = colA[i] && colA[i][0];
    if (!cell) continue;
    const t = String(cell).trim();
    if (t === monthName) return i;
    if (yearPart && (t === monthName + ' ' + yearPart || t === monthName + ', ' + yearPart)) return i;
  }
  return -1;
}

function findLastMonthBlockStart(colA) {
  let last = -1;
  for (let i = 0; i < colA.length; i++) {
    const cell = colA[i] && colA[i][0];
    if (cell && MONTH_HEADER_RE.test(String(cell).trim())) last = i;
  }
  return last;
}

/** Clone the latest month block when a new month (e.g. July, 2026) is not in column A yet. */
async function ensureMonthBlockStart(tabName, config, monthHeader, classId) {
  let colA = await getClassLogColumnA(tabName, 400);
  let monthStart0 = findMonthBlockStart(colA, monthHeader);
  if (monthStart0 >= 0) return monthStart0;

  const templateStart0 = findLastMonthBlockStart(colA);
  if (templateStart0 < 0) {
    throw new Error(
      'Class log has no month template. Add a row "' + monthHeader + '" in column A of tab "' +
      tabName + '", or copy an existing month block.'
    );
  }

  if (!classId) classId = findClassIdForTab(tabName);
  const monthFirstDay = monthHeaderToFirstDay(monthHeader);
  const roster = classId && monthFirstDay
    ? await getClassLogRosterForMonth(classId, monthFirstDay)
    : [];

  const templateEnd0 = findNextMonthStart(colA, templateStart0);
  const templateStart1 = templateStart0 + 1;
  const templateEnd1 = templateEnd0;
  const insertAt1 = templateEnd0 + 1;
  const blockRows = await getClassLogValues(tabName, `A${templateStart1}:ZZ${templateEnd1}`);
  const studentOffset = rowOffset(config, 'students');

  const headerRows = blockRows.slice(0, studentOffset).map(function(row, idx) {
    const out = row.map(function(cell, c) { return c === 0 ? cell : ''; });
    if (idx === 0) out[0] = monthHeader;
    else out[0] = row[0] || '';
    return out;
  });
  const studentRows = roster.length
    ? roster.map(function(s) { return [s.name]; })
    : blockRows.slice(studentOffset).map(function(row) {
      const out = row.map(function(cell, c) { return c === 0 ? cell : ''; });
      out[0] = row[0] || '';
      return out;
    });
  const newRows = headerRows.concat(studentRows);

  await updateClassLogRange(tabName, `A${insertAt1}`, newRows);
  return templateEnd0;
}

function findNextMonthStart(colA, fromRow) {
  for (let i = fromRow + 1; i < colA.length; i++) {
    const cell = colA[i] && colA[i][0];
    if (cell && MONTH_HEADER_RE.test(String(cell).trim())) return i;
  }
  return colA.length;
}

function rowOffset(config, key, shift) {
  const split = config.layout === 'split';
  const map = {
    date: 1,
    lesson: 2,
    homework: 3,
    writing: 4,
    chambit: 5,
    classLabel: 6,
    shortDate: split ? 7 : 6,
    students: split ? 8 : 7
  };
  let off = map[key];
  if (shift && key !== 'date') off += shift;
  return off;
}

function classLogPersona(value) {
  return String(value || '').trim().toLowerCase() === 'brooks' ? 'brooks' : 'mrpark';
}

function classLogHeaderPersona(value) {
  const t = String(value || '').replace(/[\s.]+/g, '').toLowerCase();
  if (t === 'msbrooks') return 'brooks';
  if (t === 'mrpark') return 'mrpark';
  return '';
}

function classLogTeacherHeader(persona) {
  return classLogPersona(persona) === 'brooks' ? 'Ms.Brooks' : 'Mr.Park';
}

function normalizeWeekdayLabel(value) {
  return String(value || '').trim().toLowerCase()
    .replace(/tueday/g, 'tuesday')
    .replace(/firday/g, 'friday')
    .replace(/\s+/g, ' ');
}

function stripCommonHomework(text) {
  const src = String(text || '').replace(/\r/g, '').trim();
  const match = src.match(/(?:^|\n+)\s*공통숙제\s*(?:\n|$)/);
  if (!match) return src;
  return src.slice(0, match.index).trim();
}

function withCommonHomework(own, common) {
  const base = stripCommonHomework(own);
  const shared = String(common || '').trim();
  if (!shared) return base;
  if (!base) return '공통숙제\n' + shared;
  return base + '\n\n공통숙제\n' + shared;
}

async function readSheetRow(tabName, row1) {
  const rows = await getClassLogValues(tabName, `${row1}:${row1}`);
  return rows[0] || [];
}

function findDateColumnInRow(row, dateStr) {
  const longLabel = formatLongDateLabel(dateStr);
  const shortLabel = formatShortDateLabel(dateStr);
  const want = normalizeWeekdayLabel(longLabel);
  const wantDay = Number(String(dateStr || '').slice(8, 10));
  let dayMatch = -1;
  let dayMatches = 0;
  for (let c = 1; c < row.length; c++) {
    const v = String(row[c] || '').trim();
    if (!v) continue;
    if (v === longLabel || v === shortLabel || normalizeWeekdayLabel(v) === want) return c;
    const day = v.match(/(\d{1,2})\s*$/);
    if (day && Number(day[1]) === wantDay && /[A-Za-z]/.test(v)) {
      dayMatches += 1;
      if (dayMatch < 0) dayMatch = c;
    }
  }
  return dayMatches === 1 ? dayMatch : -1;
}

function findLastUsedColumn(dateRow) {
  let last = 0;
  for (let c = 1; c < dateRow.length; c++) {
    if (String(dateRow[c] || '').trim()) last = c;
  }
  return last;
}

async function findStudentRow(tabName, monthStart0, config, studentName, blockEnd0, roster, shift) {
  const startRow1 = monthStart0 + rowOffset(config, 'students', shift) + 1;
  const endRow1 = blockEnd0 > 0 ? blockEnd0 : await resolveBlockEnd(tabName, monthStart0);
  const rows = await getClassLogValues(tabName, `A${startRow1}:A${endRow1}`);
  const target = normalizeCell(studentName);
  let fuzzy = -1;
  for (let i = 0; i < rows.length; i++) {
    const name = rows[i] && rows[i][0];
    if (!name || !String(name).trim()) continue; // blank rows can appear after bad inserts — skip, don't stop
    const cell = String(name);
    if (normalizeCell(cell) === target) return startRow1 + i;
    if (fuzzy < 0 && matchStudentName(studentName, cell, roster)) fuzzy = startRow1 + i;
  }
  return fuzzy;
}

async function deleteClassLogRows(tabName, row1List) {
  if (!row1List.length) return;
  const sheetId = await getClassLogSheetId(tabName);
  const requests = row1List
    .slice()
    .sort((a, b) => b - a)
    .map(function(row1) {
      return {
        deleteDimension: {
          range: {
            sheetId,
            dimension: 'ROWS',
            startIndex: row1 - 1,
            endIndex: row1
          }
        }
      };
    });
  await batchClassLogUpdate(requests);
  invalidateClassLogColumnACache(tabName);
}

/**
 * Read only the packed student name block (contiguous names from the first
 * student row). Do not treat trailing template blanks as deletable rows —
 * mass-deleting those was wiping Chambit history / formatting in 5Days.
 */
async function readPackedStudentNameRows(tabName, monthStart0, config, shift) {
  const startRow1 = monthStart0 + rowOffset(config, 'students', shift) + 1;
  const end0 = await resolveBlockEnd(tabName, monthStart0);
  if (end0 < startRow1) return { startRow1, end0, nameRows: [] };
  const rows = await getClassLogValues(tabName, `A${startRow1}:A${end0}`);
  const nameRows = [];
  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i] && rows[i][0];
    const name = raw != null && String(raw).trim() ? String(raw).trim() : '';
    if (!name) break; // stop at first blank — preserve padding below
    nameRows.push({ row1: startRow1 + i, name });
  }
  return { startRow1, end0, nameRows };
}

/**
 * Keep one row per roster student. Only delete *duplicate* rows of a matched
 * student. Never delete unmatched historical names (e.g. "호윤혁 Ethan" when
 * the roster says "Ethan Ho") and never delete trailing blank padding.
 * Fuzzy-matched rows are renamed in place so marks stay intact.
 * New students get one row with prior date columns left blank.
 */
async function ensureStudentRows(tabName, monthStart0, config, blockEnd0, classId, monthFirstDay, shift) {
  const roster = await getClassLogRosterForMonth(classId, monthFirstDay);
  const shortRow1 = monthStart0 + rowOffset(config, 'shortDate', shift) + 1;

  let { startRow1, nameRows } = await readPackedStudentNameRows(tabName, monthStart0, config, shift);

  if (nameRows.length) {
    const markCols = Math.max(
      findLastUsedColumn(await readSheetRow(tabName, shortRow1)),
      1
    );
    const markGrid = await getClassLogValues(
      tabName,
      `B${nameRows[0].row1}:${colLetter(markCols)}${nameRows[nameRows.length - 1].row1}`
    );
    function filledMarkCount(idx) {
      const row = markGrid[idx] || [];
      let n = 0;
      for (let c = 0; c < row.length; c++) {
        if (String(row[c] || '').trim()) n++;
      }
      return n;
    }

    // Group by roster student identity (not raw sheet text).
    const bestByRosterKey = new Map();
    const matchedRow1 = new Set();
    for (let i = 0; i < nameRows.length; i++) {
      const entry = nameRows[i];
      const matched = roster.find(s => matchStudentName(s.name, entry.name, roster));
      if (!matched) continue; // keep unmatched historical rows — never delete
      matchedRow1.add(entry.row1);
      const key = normalizeCell(matched.name);
      const marks = filledMarkCount(i);
      const prev = bestByRosterKey.get(key);
      if (!prev || marks > prev.marks || (marks === prev.marks && entry.row1 < prev.row1)) {
        bestByRosterKey.set(key, {
          row1: entry.row1,
          marks,
          sheetName: entry.name,
          rosterName: matched.name
        });
      }
    }

    // Rename fuzzy matches in place BEFORE deletes (row numbers stay stable).
    for (const v of bestByRosterKey.values()) {
      if (normalizeCell(v.sheetName) !== normalizeCell(v.rosterName)) {
        await updateClassLogRange(tabName, `A${v.row1}`, [[v.rosterName]]);
      }
    }

    const keepRows = new Set([...bestByRosterKey.values()].map(v => v.row1));
    // Only remove duplicate matched rows — never blank padding or unmatched history.
    const toDelete = nameRows
      .filter(entry => matchedRow1.has(entry.row1) && !keepRows.has(entry.row1))
      .map(entry => entry.row1);

    if (toDelete.length) {
      if (toDelete.length >= nameRows.length) {
        console.error('ensureStudentRows: aborting wipe of all student rows', {
          tabName, deleteCount: toDelete.length, nameCount: nameRows.length
        });
      } else {
        await deleteClassLogRows(tabName, toDelete);
        ({ startRow1, nameRows } = await readPackedStudentNameRows(tabName, monthStart0, config, shift));
      }
    } else if ([...bestByRosterKey.values()].some(v =>
      normalizeCell(v.sheetName) !== normalizeCell(v.rosterName)
    )) {
      // Names were renamed — refresh local list.
      ({ startRow1, nameRows } = await readPackedStudentNameRows(tabName, monthStart0, config, shift));
    }
  }

  const existing = nameRows.slice();
  const append = [];
  for (const st of roster) {
    const found = existing.some(e => matchStudentName(st.name, e.name, roster));
    if (!found) append.push([st.name]);
  }

  if (append.length) {
    const lastNamed = existing.length ? existing[existing.length - 1].row1 : startRow1 - 1;
    const insertAt = lastNamed + 1;
    const sheetId = await getClassLogSheetId(tabName);
    await batchClassLogUpdate([{
      insertDimension: {
        range: {
          sheetId,
          dimension: 'ROWS',
          startIndex: insertAt - 1,
          endIndex: insertAt - 1 + append.length
        },
        inheritFromBefore: true
      }
    }]);
    await updateClassLogRange(tabName, `A${insertAt}:A${insertAt + append.length - 1}`, append);

    // Clear inherited marks on NEW rows only — do not touch existing students.
    const shortRow = await readSheetRow(tabName, shortRow1);
    const lastCol = findLastUsedColumn(shortRow);
    if (lastCol >= 1) {
      const empty = append.map(function() {
        return Array(lastCol).fill('');
      });
      await updateClassLogRange(
        tabName,
        `B${insertAt}:${colLetter(lastCol)}${insertAt + append.length - 1}`,
        empty
      );
    }
  }

  return resolveBlockEnd(tabName, monthStart0);
}

/** Rebuild O/X marks for a month from chambit_daily (source of truth). */
async function restoreChambitMarksFromDaily(classId, monthFirstDayStr) {
  const config = getTabConfig(classId);
  if (!config) throw new Error('No class log tab for ' + classId);
  monthFirstDayStr = formatSheetDate(monthFirstDayStr);
  const monthHeader = monthHeaderForDate(monthFirstDayStr);
  const colA = await getClassLogColumnA(config.tab, 400);
  const monthStart0 = findMonthBlockStart(colA, monthHeader);
  if (monthStart0 < 0) throw new Error('Month block not found: ' + monthHeader);

  const layout = await prepareMonthLayout(config.tab, monthStart0, config, false);
  const shortRow1 = monthStart0 + rowOffset(config, 'shortDate', layout.shift) + 1;
  const shortRow = await readSheetRow(config.tab, shortRow1);
  const dateCols = [];
  for (let c = 1; c < shortRow.length; c++) {
    const ds = parseShortDateLabel(shortRow[c]);
    if (ds) dateCols.push({ col: c, dateStr: ds });
  }
  if (!dateCols.length) return { restored: 0 };

  const roster = await getClassLogRosterForMonth(classId, monthFirstDayStr);
  const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
  const readSet = {}; // studentId -> Set(dateStr)
  roster.forEach(s => { readSet[s.id] = new Set(); });

  if (isSupabaseEnabled()) {
    const db = getSupabase();
    const monthEnd = monthEndDate(monthFirstDayStr);
    const { data, error } = await db
      .from('chambit_daily')
      .select('record_date, student_id')
      .eq('class_id', String(classId))
      .gte('record_date', monthFirstDayStr)
      .lte('record_date', monthEnd);
    if (error) throw new Error(error.message);
    (data || []).forEach(function(row) {
      const sid = String(row.student_id);
      if (!readSet[sid]) readSet[sid] = new Set();
      readSet[sid].add(formatSheetDate(row.record_date));
    });
  }

  const blockEnd0 = await ensureStudentRows(
    config.tab, monthStart0, config, 0, classId, monthFirstDayStr, layout.shift
  );
  const startCol = dateCols[0].col;
  const endCol = dateCols[dateCols.length - 1].col;
  const studentRows = [];
  let restored = 0;
  for (const st of roster) {
    const row1 = await findStudentRow(config.tab, monthStart0, config, st.name, blockEnd0, roster, layout.shift);
    if (row1 < 0) continue;
    studentRows.push(row1);
    const marks = dateCols.map(function(dc) {
      return readSet[st.id] && readSet[st.id].has(dc.dateStr) ? 'O' : 'X';
    });
    await updateClassLogRange(
      config.tab,
      `${colLetter(startCol)}${row1}:${colLetter(endCol)}${row1}`,
      [marks]
    );
    restored++;
  }
  if (studentRows.length) {
    await applyChambitMarkFormatRange(
      config.tab,
      Math.min.apply(null, studentRows),
      Math.max.apply(null, studentRows),
      startCol,
      endCol
    );
  }
  return { restored, tab: config.tab, monthHeader, dates: dateCols.length };
}

const SHORT_DATE_BLUE = { red: 0.8117647, green: 0.8862745, blue: 0.9529412 };
const SOLID_BORDER_EDGE = { style: 'SOLID', width: 1 };

function cellBorders() {
  return {
    top: { ...SOLID_BORDER_EDGE },
    bottom: { ...SOLID_BORDER_EDGE },
    left: { ...SOLID_BORDER_EDGE },
    right: { ...SOLID_BORDER_EDGE }
  };
}

function withBorders(format) {
  return Object.assign({}, format, { borders: cellBorders() });
}

function repeatCellFormat(sheetId, row1, col, userEnteredFormat, fields) {
  return {
    repeatCell: {
      range: {
        sheetId,
        startRowIndex: row1 - 1,
        endRowIndex: row1,
        startColumnIndex: col,
        endColumnIndex: col + 1
      },
      cell: { userEnteredFormat },
      fields
    }
  };
}

function shortDateCellFormat() {
  return withBorders({
    backgroundColor: SHORT_DATE_BLUE,
    horizontalAlignment: 'CENTER',
    verticalAlignment: 'BOTTOM',
    textFormat: { bold: true, fontFamily: 'Arial', fontSize: 12 },
    wrapStrategy: 'WRAP'
  });
}

function longDateCellFormat() {
  return withBorders({
    horizontalAlignment: 'CENTER',
    verticalAlignment: 'BOTTOM',
    wrapStrategy: 'WRAP'
  });
}

function chambitMarkCellFormat() {
  return withBorders({
    horizontalAlignment: 'CENTER',
    verticalAlignment: 'BOTTOM',
    textFormat: { fontFamily: 'Arial', fontSize: 10 }
  });
}

function lessonCellFormat() {
  return withBorders({
    horizontalAlignment: 'LEFT',
    verticalAlignment: 'MIDDLE',
    wrapStrategy: 'WRAP'
  });
}

function homeworkCellFormat() {
  return withBorders({
    horizontalAlignment: 'LEFT',
    verticalAlignment: 'MIDDLE',
    wrapStrategy: 'WRAP'
  });
}

function writingCellFormat() {
  return withBorders({
    horizontalAlignment: 'LEFT',
    verticalAlignment: 'BOTTOM',
    wrapStrategy: 'WRAP'
  });
}

function classLabelCellFormat() {
  return withBorders({
    verticalAlignment: 'BOTTOM',
    wrapStrategy: 'WRAP'
  });
}

function formatFields(keys) {
  return 'userEnteredFormat(' + keys.concat('borders').join(',') + ')';
}

function borderedColumnRows(monthStart0, config, blockEnd0, shift) {
  const rows = [
    { row1: monthStart0 + rowOffset(config, 'date', shift) + 1, format: longDateCellFormat() },
    { row1: monthStart0 + rowOffset(config, 'lesson', shift) + 1, format: lessonCellFormat() },
    { row1: monthStart0 + rowOffset(config, 'homework', shift) + 1, format: homeworkCellFormat() },
    { row1: monthStart0 + rowOffset(config, 'writing', shift) + 1, format: writingCellFormat() }
  ];
  if (config.layout === 'split') {
    rows.push({
      row1: monthStart0 + rowOffset(config, 'classLabel', shift) + 1,
      format: classLabelCellFormat()
    });
  }
  rows.push({
    row1: monthStart0 + rowOffset(config, 'shortDate', shift) + 1,
    format: shortDateCellFormat()
  });

  const studentStart1 = monthStart0 + rowOffset(config, 'students', shift) + 1;
  return { rows, studentStart1, blockEnd0 };
}

async function applyNewDateColumnFormats(tabName, monthStart0, config, blockEnd0, col, dateRow1, shortRow1, shift) {
  const sheetId = await getClassLogSheetId(tabName);
  const { rows, studentStart1 } = borderedColumnRows(monthStart0, config, blockEnd0, shift);
  const requests = rows.map(function(entry) {
    const keys = Object.keys(entry.format).filter(function(k) { return k !== 'borders'; });
    return repeatCellFormat(sheetId, entry.row1, col, entry.format, formatFields(keys));
  });

  const nameCol = await getClassLogValues(tabName, `A${studentStart1}:A${blockEnd0}`);
  const markFmt = chambitMarkCellFormat();
  const markKeys = ['horizontalAlignment', 'verticalAlignment', 'textFormat'];
  for (let i = 0; i < nameCol.length; i++) {
    if (!nameCol[i] || !nameCol[i][0]) break;
    requests.push(repeatCellFormat(
      sheetId, studentStart1 + i, col, markFmt, formatFields(markKeys)
    ));
  }

  await batchClassLogUpdate(requests);
}

async function applyChambitMarkFormat(tabName, row1, col) {
  const sheetId = await getClassLogSheetId(tabName);
  await batchClassLogUpdate([
    repeatCellFormat(
      sheetId, row1, col, chambitMarkCellFormat(),
      formatFields(['horizontalAlignment', 'verticalAlignment', 'textFormat'])
    )
  ]);
}

async function applyChambitMarkFormatRange(tabName, startRow1, endRow1, startCol, endCol) {
  if (endRow1 < startRow1 || endCol < startCol) return;
  const sheetId = await getClassLogSheetId(tabName);
  const markFmt = chambitMarkCellFormat();
  const nameFmt = withBorders({
    horizontalAlignment: 'LEFT',
    verticalAlignment: 'BOTTOM',
    textFormat: { fontFamily: 'Arial', fontSize: 10 }
  });
  await batchClassLogUpdate([
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: startRow1 - 1,
          endRowIndex: endRow1,
          startColumnIndex: 0,
          endColumnIndex: 1
        },
        cell: { userEnteredFormat: nameFmt },
        fields: formatFields(['horizontalAlignment', 'verticalAlignment', 'textFormat'])
      }
    },
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: startRow1 - 1,
          endRowIndex: endRow1,
          startColumnIndex: startCol,
          endColumnIndex: endCol + 1
        },
        cell: { userEnteredFormat: markFmt },
        fields: formatFields(['horizontalAlignment', 'verticalAlignment', 'textFormat'])
      }
    }
  ]);
}

async function fillStatusMarksForDateColumn(tabName, monthStart0, config, blockEnd0, classId, dateStr, col, shift) {
  const { getActiveLeavesByClass } = require('./leaveService');
  const monthFirstDay = monthHeaderToFirstDay(
    String((await getClassLogColumnA(tabName, monthStart0 + 1))[monthStart0][0] || '').trim()
  ) || dateStr.slice(0, 7) + '-01';
  const roster = await getClassLogRosterForMonth(classId, monthFirstDay);
  const leaveMap = await getActiveLeavesByClass(classId, dateStr);
  const withdrawalMap = await getWithdrawalDateMap(classId);

  for (const st of roster) {
    const mark = getChambitMarkForStudent(st.id, dateStr, false, leaveMap, withdrawalMap);
    if (mark !== '휴원' && mark !== '퇴원') continue;
    const row1 = await findStudentRow(tabName, monthStart0, config, st.name, blockEnd0, roster, shift);
    if (row1 < 0) continue;
    await updateClassLogRange(tabName, a1Cell(row1, col), [[mark]]);
    await applyChambitMarkFormat(tabName, row1, col);
  }
}

async function detectTeacherHeader(tabName, monthStart0, config) {
  const dateRow1 = monthStart0 + rowOffset(config, 'date') + 1;
  const underRow1 = dateRow1 + 1;
  const under = await readSheetRow(tabName, underRow1);
  const label = String(under[0] || '').trim();
  const hasHeader = under.some(cell => classLogHeaderPersona(cell));
  if (hasHeader && /^lesson$/i.test(label)) {
    return { shift: 0, namesOnLessonRow: true, dateRow1, teacherRow1: 0 };
  }
  if (hasHeader) {
    return { shift: 1, namesOnLessonRow: false, dateRow1, teacherRow1: underRow1 };
  }
  return { shift: 0, namesOnLessonRow: false, dateRow1, teacherRow1: 0 };
}

async function promoteTeacherHeaderRow(tabName, dateRow1) {
  const sheetId = await getClassLogSheetId(tabName);
  const insertAt = dateRow1 + 1;
  await batchClassLogUpdate([{
    insertDimension: {
      range: {
        sheetId,
        dimension: 'ROWS',
        startIndex: insertAt - 1,
        endIndex: insertAt
      },
      inheritFromBefore: false
    }
  }]);
  const lessonRow1 = insertAt + 1;
  const lessonRow = await readSheetRow(tabName, lessonRow1);
  const header = [''];
  const cleared = [lessonRow[0] || ''];
  const width = Math.max(lessonRow.length, 2);
  for (let c = 1; c < width; c++) {
    const who = classLogHeaderPersona(lessonRow[c]);
    if (who) {
      header[c] = classLogTeacherHeader(who);
      cleared[c] = '';
    } else {
      header[c] = '';
      cleared[c] = lessonRow[c] || '';
    }
  }
  const lastCol = Math.max(header.length, cleared.length) - 1;
  await updateClassLogRange(tabName, `A${insertAt}:${colLetter(lastCol)}${insertAt}`, [header]);
  await updateClassLogRange(tabName, `A${lessonRow1}:${colLetter(lastCol)}${lessonRow1}`, [cleared]);
  invalidateClassLogColumnACache(tabName);
}

async function prepareMonthLayout(tabName, monthStart0, config, mutate) {
  let layout = await detectTeacherHeader(tabName, monthStart0, config);
  if (mutate && layout.namesOnLessonRow) {
    await promoteTeacherHeaderRow(tabName, layout.dateRow1);
    layout = await detectTeacherHeader(tabName, monthStart0, config);
  }
  return layout;
}

async function ensureBrooksColumn(tabName, dateRow1, teacherRow1, dateCol) {
  const teacherRow = await readSheetRow(tabName, teacherRow1);
  if (classLogHeaderPersona(teacherRow[dateCol + 1]) === 'brooks') return dateCol + 1;
  const dateRow = await readSheetRow(tabName, dateRow1);
  const nextOccupied = String(teacherRow[dateCol + 1] || '').trim() || String(dateRow[dateCol + 1] || '').trim();
  const sheetId = await getClassLogSheetId(tabName);
  if (nextOccupied) {
    await ensureClassLogColumnCount(tabName, dateCol + 3);
    await batchClassLogUpdate([{
      insertDimension: {
        range: {
          sheetId,
          dimension: 'COLUMNS',
          startIndex: dateCol + 1,
          endIndex: dateCol + 2
        },
        inheritFromBefore: false
      }
    }]);
  } else {
    await ensureClassLogColumnCount(tabName, dateCol + 2);
  }
  const left = classLogHeaderPersona(teacherRow[dateCol]);
  const writes = [];
  if (!left) writes.push(updateClassLogRange(tabName, a1Cell(teacherRow1, dateCol), [['Mr.Park']]));
  writes.push(updateClassLogRange(tabName, a1Cell(teacherRow1, dateCol + 1), [['Ms.Brooks']]));
  await Promise.all(writes);
  await batchClassLogUpdate([{
    mergeCells: {
      range: {
        sheetId,
        startRowIndex: dateRow1 - 1,
        endRowIndex: dateRow1,
        startColumnIndex: dateCol,
        endColumnIndex: dateCol + 2
      },
      mergeType: 'MERGE_ALL'
    }
  }]);
  return dateCol + 1;
}

function columnAfterLastPair(dateRow, teacherRow) {
  let last = 0;
  for (let c = 1; c < dateRow.length; c++) {
    if (String(dateRow[c] || '').trim()) last = c;
  }
  if (teacherRow && classLogHeaderPersona(teacherRow[last + 1]) === 'brooks') return last + 2;
  return Math.max(last + 1, 1);
}

async function ensureDateColumn(tabName, monthStart0, config, blockEnd0, dateStr, classId, shift) {
  const dateRow1 = monthStart0 + rowOffset(config, 'date', shift) + 1;
  const dateRow = await readSheetRow(tabName, dateRow1);
  let col = findDateColumnInRow(dateRow, dateStr);
  if (col >= 0) return { col, dateRow1, created: false, blockEnd0 };

  const shortRow1 = monthStart0 + rowOffset(config, 'shortDate', shift) + 1;
  const shortRow = await readSheetRow(tabName, shortRow1);
  col = findDateColumnInRow(shortRow, dateStr);
  if (col >= 0) return { col, dateRow1, created: false, blockEnd0 };

  const teacherRow1 = shift ? dateRow1 + 1 : 0;
  let teacherRow = teacherRow1 ? await readSheetRow(tabName, teacherRow1) : null;
  if (shift && teacherRow) {
    let last = 0;
    for (let c = 1; c < dateRow.length; c++) {
      if (String(dateRow[c] || '').trim()) last = c;
    }
    if (last > 0 && classLogHeaderPersona(teacherRow[last]) === 'mrpark' &&
        classLogHeaderPersona(teacherRow[last + 1]) !== 'brooks') {
      await ensureBrooksColumn(tabName, dateRow1, teacherRow1, last);
      teacherRow = await readSheetRow(tabName, teacherRow1);
    }
  }
  col = shift ? columnAfterLastPair(dateRow, teacherRow) : findLastUsedColumn(dateRow) + 1;
  if (col < 1) col = 1;
  await ensureClassLogColumnCount(tabName, col + (shift ? 2 : 1));

  const longLabel = formatLongDateLabel(dateStr);
  const shortLabel = formatShortDateLabel(dateStr);
  const monthFirstDay = monthHeaderToFirstDay(monthHeaderForDate(dateStr));

  await updateClassLogRange(tabName, a1Cell(dateRow1, col), [[longLabel]]);
  await updateClassLogRange(tabName, a1Cell(shortRow1, col), [[shortLabel]]);
  if (shift && teacherRow1) {
    await updateClassLogRange(tabName, a1Cell(teacherRow1, col), [['Mr.Park']]);
    await updateClassLogRange(tabName, a1Cell(teacherRow1, col + 1), [['Ms.Brooks']]);
    const sheetId = await getClassLogSheetId(tabName);
    await batchClassLogUpdate([{
      mergeCells: {
        range: {
          sheetId,
          startRowIndex: dateRow1 - 1,
          endRowIndex: dateRow1,
          startColumnIndex: col,
          endColumnIndex: col + 2
        },
        mergeType: 'MERGE_ALL'
      }
    }]);
  }

  blockEnd0 = await ensureStudentRows(
    tabName, monthStart0, config, blockEnd0, classId, monthFirstDay, shift
  );
  await applyNewDateColumnFormats(
    tabName, monthStart0, config, blockEnd0, col, dateRow1, shortRow1, shift
  );
  if (shift) {
    await applyNewDateColumnFormats(
      tabName, monthStart0, config, blockEnd0, col + 1, dateRow1, shortRow1, shift
    );
  }
  await fillStatusMarksForDateColumn(
    tabName, monthStart0, config, blockEnd0, classId, dateStr, col, shift
  );

  return { col, dateRow1, created: true, blockEnd0 };
}

function lessonHomeworkFormatRequest(sheetId, row1, col, isHomework) {
  const format = isHomework ? homeworkCellFormat() : lessonCellFormat();
  const keys = ['horizontalAlignment', 'verticalAlignment', 'wrapStrategy'];
  return repeatCellFormat(sheetId, row1, col, format, formatFields(keys));
}

async function applyLessonHomeworkFormat(tabName, lessonRow1, hwRow1, col) {
  const sheetId = await getClassLogSheetId(tabName);
  await batchClassLogUpdate([
    lessonHomeworkFormatRequest(sheetId, lessonRow1, col, false),
    lessonHomeworkFormatRequest(sheetId, hwRow1, col, true)
  ]);
}

async function findDateColumnForDate(tabName, monthStart0, config, dateStr, shift) {
  const dateRow1 = monthStart0 + rowOffset(config, 'date', shift) + 1;
  const dateRow = await readSheetRow(tabName, dateRow1);
  let col = findDateColumnInRow(dateRow, dateStr);
  if (col >= 0) return col;

  const shortRow1 = monthStart0 + rowOffset(config, 'shortDate', shift) + 1;
  const shortRow = await readSheetRow(tabName, shortRow1);
  return findDateColumnInRow(shortRow, dateStr);
}

async function syncChambitToClassLogSupabase(classId, studentName, dateStr, read) {
  const config = getTabConfig(classId);
  if (!config) return { synced: false, reason: 'no_tab_config' };

  dateStr = formatSheetDate(dateStr);
  const monthFirstDay = monthHeaderToFirstDay(monthHeaderForDate(dateStr));
  const roster = await getClassLogRosterForMonth(classId, monthFirstDay);
  const student = roster.find(s => matchStudentName(s.name, studentName, roster));
  if (!student) return { synced: false, reason: 'not_in_roster', studentName };

  const { getActiveLeavesByClass } = require('./leaveService');
  const [leaveMap, withdrawalMap] = await Promise.all([
    getActiveLeavesByClass(classId, dateStr),
    getWithdrawalDateMap(classId)
  ]);
  const mark = getChambitMarkForStudent(student.id, dateStr, read, leaveMap, withdrawalMap);
  const store = require('./supabaseClassLogStore');
  await store.upsertStudentMark(classId, student.name, dateStr, mark);
  return { synced: true, tab: config.tab, mark, source: 'supabase' };
}

async function syncChambitToClassLog(classId, studentName, dateStr, read) {
  const config = getTabConfig(classId);
  if (!config) return { synced: false, reason: 'no_tab_config' };

  dateStr = formatSheetDate(dateStr);
  const monthHeader = monthHeaderForDate(dateStr);
  const monthFirstDay = monthHeaderToFirstDay(monthHeader);

  async function mirrorSupabaseSafe(mark) {
    const { isSupabaseEnabled } = require('./supabaseClient');
    if (!isSupabaseEnabled()) return false;
    try {
      await syncChambitToClassLogSupabase(classId, studentName, dateStr, read);
      return true;
    } catch (err) {
      console.error('syncChambitToClassLog supabase mirror', err.message || err);
      return false;
    }
  }

  async function writeMarkAt(studentRow1, col, student, leaveMap, withdrawalMap) {
    const mark = getChambitMarkForStudent(student.id, dateStr, read, leaveMap, withdrawalMap);
    await updateClassLogRange(config.tab, a1Cell(studentRow1, col), [[mark]]);
    // Skip per-cell format on the hot path to avoid Sheets write-quota spikes.
    const mirroredToSupabase = await mirrorSupabaseSafe(mark);
    return {
      synced: true,
      tab: config.tab,
      cell: a1Cell(studentRow1, col),
      mark,
      mirroredToSupabase
    };
  }

  try {
    let colA = await getClassLogColumnA(config.tab, 400);
    let monthStart0 = findMonthBlockStart(colA, monthHeader);
    if (monthStart0 < 0) {
      monthStart0 = await ensureMonthBlockStart(config.tab, config, monthHeader, classId);
      invalidateClassLogColumnACache(config.tab);
      colA = await getClassLogColumnA(config.tab, 400);
      monthStart0 = findMonthBlockStart(colA, monthHeader);
      if (monthStart0 < 0) {
        return { synced: false, reason: 'month_block_not_found', monthHeader };
      }
    }
    const layout = await prepareMonthLayout(config.tab, monthStart0, config, true);
    const shift = layout.shift;
    if (layout.shift) {
      invalidateClassLogColumnACache(config.tab);
      colA = await getClassLogColumnA(config.tab, 400);
    }
    let blockEnd0 = findNextMonthStart(colA, monthStart0);

    const roster = await getClassLogRosterForMonth(classId, monthFirstDay);
    const student = roster.find(s => matchStudentName(s.name, studentName, roster));
    if (!student) return { synced: false, reason: 'not_in_roster', studentName };

    const { getActiveLeavesByClass } = require('./leaveService');
    const [leaveMap, withdrawalMap] = await Promise.all([
      getActiveLeavesByClass(classId, dateStr),
      getWithdrawalDateMap(classId)
    ]);

    // Hot path: date column + student row already exist → one read + one write.
    const existingCol = await findDateColumnForDate(config.tab, monthStart0, config, dateStr, shift);
    if (existingCol >= 0) {
      const studentRow1 = await findStudentRow(
        config.tab, monthStart0, config, student.name, blockEnd0, roster, shift
      );
      if (studentRow1 >= 0) {
        return writeMarkAt(studentRow1, existingCol, student, leaveMap, withdrawalMap);
      }
    }

    // Cold path: reconcile roster / create date column only when needed.
    blockEnd0 = await ensureStudentRows(
      config.tab, monthStart0, config, blockEnd0, classId, monthFirstDay, shift
    );

    const dateInfo = await ensureDateColumn(
      config.tab, monthStart0, config, blockEnd0, dateStr, classId, shift
    );
    const col = dateInfo.col;
    if (dateInfo.blockEnd0) blockEnd0 = dateInfo.blockEnd0;
    else blockEnd0 = await resolveBlockEnd(config.tab, monthStart0);

    blockEnd0 = await ensureStudentRows(
      config.tab, monthStart0, config, blockEnd0, classId, monthFirstDay, shift
    );
    const studentRow1 = await findStudentRow(
      config.tab, monthStart0, config, student.name, blockEnd0, roster, shift
    );
    if (studentRow1 < 0) {
      return { synced: false, reason: 'student_row_not_found', studentName };
    }

    return writeMarkAt(studentRow1, col, student, leaveMap, withdrawalMap);
  } catch (e) {
    const msg = e && e.message ? String(e.message) : String(e);
    console.warn('syncChambitToClassLog sheet error:', msg);
    let mirroredToSupabase = false;
    try {
      mirroredToSupabase = !!(await syncChambitToClassLogSupabase(classId, studentName, dateStr, read));
    } catch (err) {
      console.error('syncChambitToClassLog supabase fallback', err.message || err);
    }
    const quota = /quota exceeded/i.test(msg);
    return {
      synced: false,
      reason: quota ? 'sheets_quota' : 'sheet_error',
      error: msg,
      mirroredToSupabase
    };
  }
}

async function saveClassLogEntry(classId, dateStr, lesson, homework, writing, options) {
  options = options || {};
  const config = getTabConfig(classId);
  if (!config) throw new Error('No class log tab configured for this class.');

  dateStr = formatSheetDate(dateStr);
  const persona = classLogPersona(options.persona);
  const monthHeader = monthHeaderForDate(dateStr);
  const monthFirstDay = monthHeaderToFirstDay(monthHeader);
  const monthStart0 = await ensureMonthBlockStart(config.tab, config, monthHeader, classId);
  const layout = await prepareMonthLayout(config.tab, monthStart0, config, true);
  const shift = layout.shift;
  invalidateClassLogColumnACache(config.tab);
  let blockEnd0 = await resolveBlockEnd(config.tab, monthStart0);
  blockEnd0 = await ensureStudentRows(
    config.tab, monthStart0, config, blockEnd0, classId, monthFirstDay, shift
  );
  const dateInfo = await ensureDateColumn(
    config.tab, monthStart0, config, blockEnd0, dateStr, classId, shift
  );
  const dateCol = dateInfo.col;
  let col = dateCol;
  let brooksCol = -1;
  if (shift && layout.teacherRow1) {
    brooksCol = await ensureBrooksColumn(config.tab, layout.dateRow1, layout.teacherRow1, dateCol);
    col = persona === 'brooks' ? brooksCol : dateCol;
  }

  const lessonRow1 = monthStart0 + rowOffset(config, 'lesson', shift) + 1;
  const hwRow1 = monthStart0 + rowOffset(config, 'homework', shift) + 1;
  const writingRow1 = monthStart0 + rowOffset(config, 'writing', shift) + 1;
  const commonHomework = String(options.commonHomework || '').trim();
  const homeworkText = commonHomework
    ? withCommonHomework(homework, commonHomework)
    : String(homework || '').trim();

  let wroteLessonOrHw = false;
  if (lesson != null && String(lesson).trim()) {
    await updateClassLogRange(config.tab, a1Cell(lessonRow1, col), [[String(lesson).trim()]]);
    wroteLessonOrHw = true;
  }
  if (homeworkText) {
    await updateClassLogRange(config.tab, a1Cell(hwRow1, col), [[homeworkText]]);
    wroteLessonOrHw = true;
  }
  if (writing != null && String(writing).trim()) {
    await updateClassLogRange(config.tab, a1Cell(writingRow1, col), [[String(writing).trim()]]);
  }
  if (shift && commonHomework && brooksCol >= 0) {
    const otherCol = persona === 'brooks' ? dateCol : brooksCol;
    if (otherCol !== col) {
      const hwRow = await readSheetRow(config.tab, hwRow1);
      const updated = withCommonHomework(hwRow[otherCol], commonHomework);
      if (updated !== String(hwRow[otherCol] || '').trim()) {
        await updateClassLogRange(config.tab, a1Cell(hwRow1, otherCol), [[updated]]);
      }
    }
  }
  if (wroteLessonOrHw) {
    await applyLessonHomeworkFormat(config.tab, lessonRow1, hwRow1, col);
  }

  const result = {
    message: 'Class log saved.',
    tab: config.tab,
    date: dateStr,
    column: colLetter(col),
    source: 'sheet'
  };

  const { isSupabaseEnabled } = require('./supabaseClient');
  if (isSupabaseEnabled()) {
    try {
      await require('./supabaseClassLogStore').saveClassLogEntry(
        classId, dateStr, lesson, homework, writing
      );
      result.mirroredToSupabase = true;
    } catch (err) {
      console.error('saveClassLogEntry supabase mirror', err.message || err);
    }
  }

  return result;
}

async function getClassLogEntry(classId, dateStr, options) {
  options = options || {};
  const config = getTabConfig(classId);
  if (!config) {
    return { configured: false, found: false, lesson: '', homework: '', writing: '' };
  }

  dateStr = formatSheetDate(dateStr);
  const persona = classLogPersona(options.persona);
  const monthHeader = monthHeaderForDate(dateStr);
  const colA = await getClassLogColumnA(config.tab, 250);
  const monthStart0 = findMonthBlockStart(colA, monthHeader);
  if (monthStart0 >= 0) {
    const layout = await prepareMonthLayout(config.tab, monthStart0, config, false);
    const shift = layout.shift;
    const dateRow1 = monthStart0 + rowOffset(config, 'date', shift) + 1;
    let dateRow = await readSheetRow(config.tab, dateRow1);
    let col = findDateColumnInRow(dateRow, dateStr);
    if (col < 0) {
      const shortRow1 = monthStart0 + rowOffset(config, 'shortDate', shift) + 1;
      const shortRow = await readSheetRow(config.tab, shortRow1);
      col = findDateColumnInRow(shortRow, dateStr);
    }
    if (col >= 0 && persona === 'brooks') {
      const headerRow1 = layout.teacherRow1 || (layout.namesOnLessonRow ? layout.dateRow1 + 1 : 0);
      if (headerRow1) {
        const teacherRow = await readSheetRow(config.tab, headerRow1);
        if (classLogHeaderPersona(teacherRow[col + 1]) === 'brooks') col += 1;
      }
    }
    if (col >= 0) {
      const lessonRow1 = monthStart0 + rowOffset(config, 'lesson', shift) + 1;
      const hwRow1 = monthStart0 + rowOffset(config, 'homework', shift) + 1;
      const writingRow1 = monthStart0 + rowOffset(config, 'writing', shift) + 1;
      const lessonRow = await readSheetRow(config.tab, lessonRow1);
      const hwRow = await readSheetRow(config.tab, hwRow1);
      const writingRow = await readSheetRow(config.tab, writingRow1);
      let lesson = String(lessonRow[col] || '').trim();
      if (classLogHeaderPersona(lesson)) lesson = '';
      const homework = String(hwRow[col] || '').trim();
      const writing = String(writingRow[col] || '').trim();
      if (lesson || homework || writing) {
        return { configured: true, found: true, lesson, homework, writing, source: 'sheet' };
      }
      if (shift || layout.namesOnLessonRow) {
        return { configured: true, found: false, lesson: '', homework: '', writing: '', source: 'sheet' };
      }
    }
  }

  const { isSupabaseEnabled } = require('./supabaseClient');
  if (isSupabaseEnabled()) {
    return require('./supabaseClassLogStore').getDaily(classId, dateStr);
  }

  return { configured: true, found: false, lesson: '', homework: '', writing: '' };
}

function monthEndDate(dateStr) {
  const p = dateStr.split('-');
  const y = Number(p[0]);
  const m = Number(p[1]);
  const last = new Date(y, m, 0).getDate();
  return y + '-' + String(m).padStart(2, '0') + '-' + String(last).padStart(2, '0');
}

/** Date columns in range, including the Ms.Brooks half of a paired day. */
async function dateColumnsForRange(tabName, monthStart0, config, shift, monthFirstDay, fromDateStr, toDateStr) {
  const dateRow1 = monthStart0 + rowOffset(config, 'date', shift) + 1;
  const shortRow1 = monthStart0 + rowOffset(config, 'shortDate', shift) + 1;
  const teacherRow1 = shift ? dateRow1 + 1 : 0;
  const dateRow = await readSheetRow(tabName, dateRow1);
  const shortRow = await readSheetRow(tabName, shortRow1);
  const teacherRow = teacherRow1 ? await readSheetRow(tabName, teacherRow1) : [];
  const width = Math.max(dateRow.length, shortRow.length, teacherRow.length);
  const cols = [];
  const seen = {};
  function add(col) {
    if (col < 1 || seen[col]) return;
    seen[col] = true;
    cols.push(col);
  }
  for (let c = 1; c < width; c++) {
    const colDate = dateFromClassLogLabel(shortRow[c], monthFirstDay) ||
      dateFromClassLogLabel(dateRow[c], monthFirstDay);
    if (!colDate) continue;
    if (compareDateStr(colDate, fromDateStr) < 0 || compareDateStr(colDate, toDateStr) > 0) continue;
    add(c);
    const partner = c + 1;
    const partnerDate = dateFromClassLogLabel(shortRow[partner], monthFirstDay) ||
      dateFromClassLogLabel(dateRow[partner], monthFirstDay);
    if (!partnerDate && classLogHeaderPersona(teacherRow[partner]) === 'brooks') add(partner);
  }
  return cols;
}

/** Write 퇴원/휴원 (or other mark) across existing date columns from fromDate through toDate. */
async function backfillClassLogMarkRange(classId, studentName, fromDateStr, toDateStr, mark) {
  const config = getTabConfig(classId);
  if (!config) return;

  fromDateStr = formatSheetDate(fromDateStr);
  toDateStr = formatSheetDate(toDateStr);
  if (!fromDateStr || !toDateStr || compareDateStr(fromDateStr, toDateStr) > 0) return;

  const tabName = config.tab;
  const monthHeader = monthHeaderForDate(fromDateStr);
  const colA = await getClassLogColumnA(tabName, 400);
  const monthStart0 = findMonthBlockStart(colA, monthHeader);
  if (monthStart0 < 0) return;

  const blockEnd0 = findNextMonthStart(colA, monthStart0);
  const layout = await prepareMonthLayout(tabName, monthStart0, config, false);
  const monthFirstDay = monthHeaderToFirstDay(monthHeader);
  const roster = monthFirstDay
    ? await getClassLogRosterForMonth(classId, monthFirstDay)
    : null;
  const studentRow1 = await findStudentRow(
    tabName, monthStart0, config, studentName, blockEnd0, roster, layout.shift
  );
  if (studentRow1 < 0) return; // caller should ensureStudentRows first if needed

  const cols = await dateColumnsForRange(
    tabName, monthStart0, config, layout.shift, monthFirstDay, fromDateStr, toDateStr
  );
  for (let i = 0; i < cols.length; i++) {
    await updateClassLogRange(tabName, a1Cell(studentRow1, cols[i]), [[mark]]);
    await applyChambitMarkFormat(tabName, studentRow1, cols[i]);
  }

  const { isSupabaseEnabled } = require('./supabaseClient');
  if (isSupabaseEnabled()) {
    try {
      await require('./supabaseClassLogStore').backfillMarkRange(
        classId, studentName, fromDateStr, toDateStr, mark
      );
    } catch (err) {
      console.error('backfillClassLogMarkRange supabase mirror', err.message || err);
    }
  }
}

async function backfillWithdrawnInClassLog(classId, studentName, fromDateStr) {
  const end = monthEndDate(fromDateStr);
  await backfillClassLogMarkRange(classId, studentName, fromDateStr, end, '퇴원');
}

/** Clear 퇴원 marks from fromDate through month end (reinstate). Leaves other marks alone. */
async function clearWithdrawnMarksInClassLog(classId, studentName, fromDateStr) {
  const config = getTabConfig(classId);
  if (!config) return;

  fromDateStr = formatSheetDate(fromDateStr);
  if (!fromDateStr) return;
  const toDateStr = monthEndDate(fromDateStr);

  const tabName = config.tab;
  const monthHeader = monthHeaderForDate(fromDateStr);
  const colA = await getClassLogColumnA(tabName, 400);
  const monthStart0 = findMonthBlockStart(colA, monthHeader);
  if (monthStart0 < 0) return;

  const blockEnd0 = findNextMonthStart(colA, monthStart0);
  const layout = await prepareMonthLayout(tabName, monthStart0, config, false);
  const monthFirstDay = monthHeaderToFirstDay(monthHeader);
  const roster = monthFirstDay
    ? await getClassLogRosterForMonth(classId, monthFirstDay)
    : null;
  const studentRow1 = await findStudentRow(
    tabName, monthStart0, config, studentName, blockEnd0, roster, layout.shift
  );
  if (studentRow1 < 0) return;

  const studentRow = await readSheetRow(tabName, studentRow1);
  const cols = await dateColumnsForRange(
    tabName, monthStart0, config, layout.shift, monthFirstDay, fromDateStr, toDateStr
  );
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i];
    if (String(studentRow[c] || '').trim() !== '퇴원') continue;
    await updateClassLogRange(tabName, a1Cell(studentRow1, c), [['']]);
    await applyChambitMarkFormat(tabName, studentRow1, c);
  }

  const { isSupabaseEnabled } = require('./supabaseClient');
  if (isSupabaseEnabled()) {
    try {
      await require('./supabaseClassLogStore').clearWithdrawnMarkRange(
        classId, studentName, fromDateStr, toDateStr
      );
    } catch (err) {
      console.error('clearWithdrawnMarksInClassLog supabase', err.message || err);
    }
  }
}

async function backfillLeaveInClassLog(classId, studentName, startDate, endDate) {
  await backfillClassLogMarkRange(classId, studentName, startDate, endDate, '휴원');
}

/**
 * Add the current roster (including a student who just moved in) to this month's
 * class-log block. Does not copy or delete another class's rows.
 */
async function addStudentToCurrentClassLog(classId) {
  const config = getTabConfig(classId);
  if (!config) return { ok: false, skipped: true, reason: 'no_tab' };
  const today = formatSheetDate(new Date());
  const monthHeader = monthHeaderForDate(today);
  const monthFirstDay = monthHeaderToFirstDay(monthHeader) || today.slice(0, 7) + '-01';
  const monthStart0 = await ensureMonthBlockStart(config.tab, config, monthHeader, classId);
  await ensureStudentRows(config.tab, monthStart0, config, 0, classId, monthFirstDay);
  return { ok: true, tab: config.tab, month: monthHeader };
}

module.exports = {
  syncChambitToClassLog,
  saveClassLogEntry,
  getClassLogEntry,
  getTabConfig,
  matchStudentName,
  getClassLogRosterForMonth,
  backfillWithdrawnInClassLog,
  clearWithdrawnMarksInClassLog,
  backfillLeaveInClassLog,
  restoreChambitMarksFromDaily,
  addStudentToCurrentClassLog
};
