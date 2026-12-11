const { HOMEWORK_SHEETS, STUDENT_LIST_SHEET, TIMEZONE } = require('./config');
const { getSheetRows, updateRange, appendRows, deleteRows, buildRequestContext, invalidateSheetRowsCache } = require('./sheets');
const { cacheDeletePrefix } = require('./cache');
const { invalidateWorkCache } = require('./workCacheService');
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
const { parseHomeworkDate, formatDateTimeNow, formatDateInTz } = require('./dateUtils');
const { isClassroomConfigured, getClassroomApi, resetClassroomApi } = require('./classroomAuth');

const CLASSROOM_TOKEN_EXPIRED_MSG =
  'Google Classroom login expired (invalid_grant). ' +
  'If the OAuth app is still in Testing, refresh tokens die every ~7 days — ' +
  'Publish the OAuth consent screen to Production, then re-run npm run oauth-setup and update Railway GOOGLE_OAUTH_REFRESH_TOKEN.';

function classroomErrorMessage(err) {
  const msg = String((err && err.message) || err || '');
  if (/invalid_grant/i.test(msg)) {
    resetClassroomApi();
    return CLASSROOM_TOKEN_EXPIRED_MSG;
  }
  return msg || 'Classroom request failed.';
}
const {
  isManualPendingId,
  readManualPendingForClass,
  completeManualPending,
  setManualPendingFixNote,
  getManualPendingCountsByClass
} = require('./manualHomeworkService');
const {
  UNCHECKED_AUTO_DAYS,
  uncheckedAutoCutoff,
  isUncheckedLeftover
} = require('./homeworkUnchecked');

const classroomHomeworkCache = new Map();
const CLASSROOM_HW_CACHE_MS = 5 * 60 * 1000;

function invalidateClassroomHomeworkCache(courseId) {
  if (!courseId) {
    classroomHomeworkCache.clear();
    return;
  }
  const prefix = String(courseId) + '|';
  for (const key of classroomHomeworkCache.keys()) {
    if (key.startsWith(prefix)) classroomHomeworkCache.delete(key);
  }
}

function isCompletedCell(val) {
  return val === true || val === 'TRUE' || val === 'true' || val === 'Y' || val === 'Yes';
}

function homeworkSortTime(entry) {
  if (!entry) return 0;
  if (entry.postedAt) {
    const d = new Date(String(entry.postedAt).replace(' ', 'T'));
    if (!isNaN(d.getTime())) return d.getTime();
  }
  if (entry.assignedDate) {
    return new Date(entry.assignedDate + 'T12:00:00').getTime();
  }
  return 0;
}

function getLastHomeworkFromLog(rows, excludeDateStr) {
  let last = null;
  for (const row of rows) {
    if (row.assignedDate === excludeDateStr) continue;
    if (!last || homeworkSortTime(row) > homeworkSortTime(last)) {
      last = row;
    }
  }
  if (last) last.source = 'app';
  return last;
}

const HOMEWORK_PERSONA_ORDER = ['mrpark', 'brooks'];
const HOMEWORK_SECTION_DIVIDER = '────────';

function homeworkPersona(value) {
  return String(value || '').trim().toLowerCase() === 'brooks' ? 'brooks' : 'mrpark';
}

function homeworkTeacherLabel(persona) {
  return homeworkPersona(persona) === 'brooks' ? 'Ms. Brooks' : 'Mr. Park';
}

function homeworkPersonaRank(persona) {
  const p = String(persona || '').trim().toLowerCase();
  if (p === 'brooks') return 1;
  if (p === 'mrpark') return 0;
  return 2;
}

function parseHomeworkLogRow(row) {
  return {
    homeworkId: String(row[0]),
    classId: row[1],
    assignedDate: parseHomeworkDate(row[2]),
    title: String(row[3] || ''),
    description: String(row[4] || ''),
    classroomWorkId: String(row[5] || ''),
    postedAt: row[6] ? String(row[6]) : '',
    persona: homeworkPersona(row[7])
  };
}

function buildCombinedHomeworkDescription(sections, nameById) {
  const blocks = [];
  sectionsInTeacherOrder(sections).forEach(function(sec) {
    const body = buildClassroomDescriptionFromItems(sec.items || [], nameById);
    if (!body) return;
    blocks.push(sec.label + '\n' + body);
  });
  return blocks.join('\n\n' + HOMEWORK_SECTION_DIVIDER + '\n\n');
}

function buildCombinedClassLogHomework(sections, nameById) {
  const blocks = [];
  sectionsInTeacherOrder(sections).forEach(function(sec) {
    const body = formatHomeworkForClassLog(sec.items || [], nameById);
    if (!body) return;
    blocks.push(sec.label + '\n' + body);
  });
  return blocks.join('\n' + HOMEWORK_SECTION_DIVIDER + '\n');
}

function commonHomeworkRank(title) {
  if (isChambitHomeworkTitle(title)) return 0;
  if (isVocabBoosterHomeworkTitle(title)) return 1;
  return 2;
}

function sectionsInTeacherOrder(sections) {
  const seenAuto = {};
  const commonItems = [];
  const out = [];
  HOMEWORK_PERSONA_ORDER.forEach(function(persona) {
    const sec = (sections || []).find(function(s) { return homeworkPersona(s.persona) === persona; });
    if (!sec) return;
    const items = [];
    (sec.items || []).forEach(function(it) {
      if (!isAutoTrackedHomeworkTitle(it.title)) {
        items.push(it);
        return;
      }
      const key = String(it.title || '').trim();
      if (seenAuto[key]) return;
      seenAuto[key] = true;
      commonItems.push(it);
    });
    if (!items.length) return;
    out.push({
      persona: persona,
      label: sec.label || homeworkTeacherLabel(persona),
      homeworkId: sec.homeworkId || '',
      title: sec.title || '',
      assignedDate: sec.assignedDate || '',
      items: items
    });
  });
  commonItems.sort(function(a, b) {
    return commonHomeworkRank(a.title) - commonHomeworkRank(b.title);
  });
  if (commonItems.length) {
    out.push({
      persona: 'common',
      label: '공통숙제',
      homeworkId: '',
      title: '공통숙제',
      assignedDate: (out[0] && out[0].assignedDate) || ((sections || [])[0] && sections[0].assignedDate) || '',
      items: commonItems
    });
  }
  return out;
}

const CHAMBIT_HOMEWORK_TITLE = '1 Chambit';
const VOCAB_BOOSTER_HOMEWORK_TITLE = '2 Vocab Boosters, 1 Reading Booster';
// Older homework rows were saved with this title — keep treating them as auto-tracked.
const LEGACY_VOCAB_BOOSTER_HOMEWORK_TITLES = ['1 Vocab Booster'];

function homeworkStudentFirstName(fullName) {
  const n = String(fullName || '').trim();
  if (!n) return '';
  const parts = n.split(/\s+/).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    if (/^[A-Za-z][A-Za-z'-]*$/.test(parts[i])) return parts[i];
  }
  return parts[0];
}

function isChambitHomeworkTitle(title) {
  return String(title || '').trim() === CHAMBIT_HOMEWORK_TITLE;
}

function isVocabBoosterHomeworkTitle(title) {
  const t = String(title || '').trim();
  return t === VOCAB_BOOSTER_HOMEWORK_TITLE || LEGACY_VOCAB_BOOSTER_HOMEWORK_TITLES.indexOf(t) >= 0;
}

/** Auto-appended daily items tracked outside normal homework completion. */
function isAutoTrackedHomeworkTitle(title) {
  return isChambitHomeworkTitle(title) || isVocabBoosterHomeworkTitle(title);
}

function formatHomeworkItemDisplayTitle(item, nameById) {
  const base = String((item && item.title) || '').trim();
  const ids = (item && item.targetStudentIds) || [];
  if (!ids.length) return base;
  const names = ids
    .map(id => homeworkStudentFirstName(nameById[String(id)]))
    .filter(Boolean);
  if (!names.length) return base;
  return names.join(', ') + ': ' + base;
}

function normalizeHomeworkItems(raw, options) {
  options = options || {};
  const includeChambit = options.includeChambit !== false;
  const includeVocabBooster = options.includeVocabBooster !== false;
  const rawList = Array.isArray(raw) ? raw : [];
  const items = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i] || {};
    const title = String(item.title || item || '').trim();
    const description = String(item.description || '').trim();
    if (!title) continue;
    let targetStudentIds = [];
    const targetType = String(item.targetType || 'all').toLowerCase();
    if (targetType === 'individual') {
      targetStudentIds = (Array.isArray(item.studentIds) ? item.studentIds : [])
        .map(id => String(id).trim())
        .filter(Boolean);
      if (!targetStudentIds.length) {
        throw new Error('Pick at least one student for homework item ' + (items.length + 1) + '.');
      }
    }
    items.push({
      title,
      description,
      sortOrder: items.length + 1,
      targetStudentIds
    });
  }
  if (includeChambit && !items.some(it => isChambitHomeworkTitle(it.title))) {
    items.push({
      title: CHAMBIT_HOMEWORK_TITLE,
      description: '',
      sortOrder: items.length + 1,
      targetStudentIds: []
    });
  }
  if (includeVocabBooster && !items.some(it => isVocabBoosterHomeworkTitle(it.title))) {
    items.push({
      title: VOCAB_BOOSTER_HOMEWORK_TITLE,
      description: '',
      sortOrder: items.length + 1,
      targetStudentIds: []
    });
  }
  if (!items.length) throw new Error('Add at least one homework item.');
  return items;
}

function buildClassroomDescriptionFromItems(items, nameById) {
  nameById = nameById || {};
  return items.map((item, i) => {
    const n = i + 1;
    const title = formatHomeworkItemDisplayTitle(item, nameById);
    const desc = String(item.description || '').trim();
    if (!title) return '';
    return desc ? `${n}. ${title}\n   ${desc}` : `${n}. ${title}`;
  }).filter(Boolean).join('\n\n');
}

function formatHomeworkForClassLog(items, nameById) {
  nameById = nameById || {};
  return (items || []).map(item => {
    const title = formatHomeworkItemDisplayTitle(item, nameById);
    const desc = String(item.description || '').trim();
    if (!title) return '';
    if (desc && !title.includes(desc)) return title + ' ' + desc;
    return title;
  }).filter(Boolean).join('\n');
}

function classLogTextsFromItems(ownItems, siblingItems, nameById) {
  const own = [];
  const common = [];
  const seen = {};
  function takeCommon(it) {
    if (!isAutoTrackedHomeworkTitle(it && it.title)) return false;
    const key = String(it.title || '').trim();
    if (!key || seen[key]) return true;
    seen[key] = true;
    common.push(it);
    return true;
  }
  (ownItems || []).forEach(function(it) {
    if (!takeCommon(it)) own.push(it);
  });
  (siblingItems || []).forEach(function(it) { takeCommon(it); });
  common.sort(function(a, b) { return commonHomeworkRank(a.title) - commonHomeworkRank(b.title); });
  return {
    ownText: formatHomeworkForClassLog(own, nameById),
    commonText: formatHomeworkForClassLog(common, nameById)
  };
}

/** Parse Classroom assignment description back into display items (keeps "Name: task" prefixes). */
function parseClassroomDescriptionToItems(description) {
  const text = String(description || '').trim();
  if (!text) return [];

  let blocks = text.split(/\n\n+/).map(b => b.trim()).filter(Boolean);
  if (blocks.length === 1 && /^\d+\.\s/m.test(text)) {
    blocks = text.split(/\n(?=\d+\.\s)/).map(b => b.trim()).filter(Boolean);
  }

  const items = [];
  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const headMatch = lines[0].match(/^\d+\.\s*(.+)$/);
    if (!headMatch) continue;
    const title = headMatch[1].trim();
    const descParts = [];
    for (let i = 1; i < lines.length; i++) {
      descParts.push(lines[i].replace(/^\s{2,}/, '').trim());
    }
    const hasNamePrefix = (() => {
      const colon = title.indexOf(':');
      if (colon <= 0) return false;
      const prefix = title.slice(0, colon).trim();
      return /^[A-Za-z][A-Za-z'-]*(?:\s*,\s*[A-Za-z][A-Za-z'-]*)*$/.test(prefix);
    })();
    items.push({
      title,
      description: descParts.join(' ').trim(),
      targetStudentIds: [],
      targetType: hasNamePrefix ? 'individual' : 'all',
      displayTitle: title
    });
  }
  return items;
}

function enrichHomeworkItemsForDisplay(items, nameById) {
  return (items || []).map(it => ({
    ...it,
    displayTitle: it.displayTitle || formatHomeworkItemDisplayTitle(it, nameById)
  }));
}

function newItemId(homeworkId, sortOrder) {
  return 'HWI_' + homeworkId + '_' + sortOrder;
}

let legacyHomeworkMigrated = false;

async function ensureHomeworkItemsSheet() {
  let data;
  try {
    data = await getSheetRows(HOMEWORK_SHEETS.ITEMS);
  } catch (e) {
    const { google } = require('googleapis');
    const { SPREADSHEET_ID } = require('./config');
    const { getServiceAccountAuthOptions } = require('./googleCredentials');
    const authOpts = getServiceAccountAuthOptions(['https://www.googleapis.com/auth/spreadsheets']);
    const auth = new google.auth.GoogleAuth(authOpts);
    const sheets = google.sheets({ version: 'v4', auth });
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      requestBody: {
        requests: [{ addSheet: { properties: { title: HOMEWORK_SHEETS.ITEMS } } }]
      }
    });
    await appendRows(HOMEWORK_SHEETS.ITEMS, [[
      'ItemID', 'HomeworkID', 'SortOrder', 'Title', 'Description'
    ]]);
    return;
  }
  if (!data.length || String(data[0][0]) !== 'ItemID') {
    if (!data.length) {
      await appendRows(HOMEWORK_SHEETS.ITEMS, [[
        'ItemID', 'HomeworkID', 'SortOrder', 'Title', 'Description'
      ]]);
    }
  }
}

async function ensureCompletionFixNoteColumn() {
  let data;
  try {
    data = await getSheetRows(HOMEWORK_SHEETS.COMPLETION);
  } catch (e) {
    return;
  }
  if (!data.length) {
    await appendRows(HOMEWORK_SHEETS.COMPLETION, [[
      'ItemID', 'StudentID', 'Completed', 'CompletedAt', 'FixNote', 'CheckOutcome'
    ]]);
    return;
  }
  const header = (data[0] || []).map(c => String(c || '').trim());
  if (header[0] !== 'ItemID') return;
  if (header.length < 5 || header[4] !== 'FixNote') {
    await updateRange(HOMEWORK_SHEETS.COMPLETION, 'E1', [['FixNote']]);
  }
  if (header.length < 6 || header[5] !== 'CheckOutcome') {
    await updateRange(HOMEWORK_SHEETS.COMPLETION, 'F1', [['CheckOutcome']]);
  }
}

async function ensureHomeworkTargetStudentColumn() {
  let data;
  try {
    data = await getSheetRows(HOMEWORK_SHEETS.ITEMS);
  } catch (e) {
    return;
  }
  if (!data.length) return;
  const header = (data[0] || []).map(c => String(c || '').trim());
  if (header.length >= 6 && header[5] === 'TargetStudentIDs') return;
  if (header[0] !== 'ItemID') return;
  await updateRange(HOMEWORK_SHEETS.ITEMS, 'F1', [['TargetStudentIDs']]);
}

async function migrateLegacyHomeworkOnce() {
  if (legacyHomeworkMigrated) return;
  const { isSupabaseEnabled } = require('./supabaseClient');
  if (!isSupabaseEnabled()) {
    await ensureHomeworkItemsSheet();
    await ensureCompletionFixNoteColumn();
    await ensureHomeworkTargetStudentColumn();
    await migrateLegacyHomework();
  }
  legacyHomeworkMigrated = true;
}

async function getEnrolledStudents(classId, ctx) {
  const idStr = String(classId);
  let data;
  if (ctx && typeof ctx.sheetRows === 'function') {
    data = await ctx.sheetRows(STUDENT_LIST_SHEET);
  } else {
    data = await getSheetRows(STUDENT_LIST_SHEET);
  }
  const out = [];
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][2]) === idStr && String(data[i][3] || '').trim() === 'Enrolled') {
      out.push({
        id: String(data[i][0]),
        name: String(data[i][1] || ''),
        sortOrder: Number(data[i][6]) || 0
      });
    }
  }
  out.sort(function(a, b) {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.name.localeCompare(b.name);
  });
  return out;
}

async function getClassroomMap(classId) {
  const data = await getSheetRows(HOMEWORK_SHEETS.MAP);
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === classId) {
      return {
        courseId: String(data[i][1] || ''),
        courseName: String(data[i][2] || '')
      };
    }
  }
  return null;
}

async function readHomeworkLogForClass(classId) {
  const data = await getSheetRows(HOMEWORK_SHEETS.LOG);
  const rows = [];
  for (let i = 1; i < data.length; i++) {
    if (data[i][1] !== classId) continue;
    rows.push(parseHomeworkLogRow(data[i]));
  }
  rows.sort((a, b) => {
    if (a.assignedDate !== b.assignedDate) return a.assignedDate < b.assignedDate ? 1 : -1;
    const pr = homeworkPersonaRank(a.persona) - homeworkPersonaRank(b.persona);
    if (pr) return pr;
    return a.homeworkId < b.homeworkId ? 1 : -1;
  });
  return rows;
}

function parseItemsFromRows(itemRows, validHomeworkIds) {
  const byHw = {};
  for (let i = 1; i < itemRows.length; i++) {
    const hid = String(itemRows[i][1]);
    if (validHomeworkIds && !validHomeworkIds[hid]) continue;
    if (!byHw[hid]) byHw[hid] = [];
    byHw[hid].push({
      itemId: String(itemRows[i][0]),
      homeworkId: hid,
      sortOrder: Number(itemRows[i][2]) || 0,
      title: String(itemRows[i][3] || ''),
      description: String(itemRows[i][4] || ''),
      targetStudentIds: String(itemRows[i][5] || '').split(',')
        .map(s => s.trim()).filter(Boolean)
    });
  }
  Object.keys(byHw).forEach(hid => {
    byHw[hid].sort((a, b) => a.sortOrder - b.sortOrder);
  });
  return byHw;
}

async function readItemsMapForClass(classId) {
  const logs = await readHomeworkLogForClass(classId);
  const hwIds = {};
  logs.forEach(r => { hwIds[r.homeworkId] = true; });
  const itemRows = await getSheetRows(HOMEWORK_SHEETS.ITEMS);
  return parseItemsFromRows(itemRows, hwIds);
}

async function readItemsMapFromCtx(ctx, classId) {
  const logRows = await ctx.sheetRows(HOMEWORK_SHEETS.LOG);
  const hwIds = {};
  for (let i = 1; i < logRows.length; i++) {
    if (logRows[i][1] !== classId) continue;
    hwIds[String(logRows[i][0])] = true;
  }
  const itemRows = await ctx.sheetRows(HOMEWORK_SHEETS.ITEMS);
  return parseItemsFromRows(itemRows, hwIds);
}

async function migrateLegacyHomework() {
  const logs = await getSheetRows(HOMEWORK_SHEETS.LOG);
  const items = await getSheetRows(HOMEWORK_SHEETS.ITEMS);
  const comp = await getSheetRows(HOMEWORK_SHEETS.COMPLETION);

  const hwWithItems = {};
  for (let i = 1; i < items.length; i++) {
    hwWithItems[String(items[i][1])] = true;
  }

  const itemAppends = [];
  const compAppends = [];
  const compDeletes = [];

  for (let i = 1; i < logs.length; i++) {
    const homeworkId = String(logs[i][0]);
    if (hwWithItems[homeworkId]) continue;

    const itemId = newItemId(homeworkId, 1);
    itemAppends.push([
      itemId,
      homeworkId,
      1,
      String(logs[i][3] || ''),
      String(logs[i][4] || '')
    ]);

    for (let j = 1; j < comp.length; j++) {
      if (String(comp[j][0]) !== homeworkId) continue;
      compAppends.push([itemId, comp[j][1], comp[j][2], comp[j][3] || '', '', '']);
      compDeletes.push(j + 1);
    }
    hwWithItems[homeworkId] = true;
  }

  if (itemAppends.length) await appendRows(HOMEWORK_SHEETS.ITEMS, itemAppends);
  if (compAppends.length) await appendRows(HOMEWORK_SHEETS.COMPLETION, compAppends);
  if (compDeletes.length) await deleteRows(HOMEWORK_SHEETS.COMPLETION, compDeletes);
}

async function deleteItemsForHomework(homeworkId) {
  const items = await getSheetRows(HOMEWORK_SHEETS.ITEMS);
  const itemIds = [];
  const itemRowDeletes = [];
  for (let i = 1; i < items.length; i++) {
    if (String(items[i][1]) !== homeworkId) continue;
    itemIds.push(String(items[i][0]));
    itemRowDeletes.push(i + 1);
  }
  if (itemRowDeletes.length) await deleteRows(HOMEWORK_SHEETS.ITEMS, itemRowDeletes);

  const comp = await getSheetRows(HOMEWORK_SHEETS.COMPLETION);
  const compDeletes = [];
  for (let i = 1; i < comp.length; i++) {
    const key = String(comp[i][0]);
    if (itemIds.includes(key) || key === homeworkId) compDeletes.push(i + 1);
  }
  if (compDeletes.length) await deleteRows(HOMEWORK_SHEETS.COMPLETION, compDeletes);
}

async function saveHomeworkItems(homeworkId, classId, items, dateStr) {
  await deleteItemsForHomework(homeworkId);
  const rows = items.map(item => [
    newItemId(homeworkId, item.sortOrder),
    homeworkId,
    item.sortOrder,
    item.title,
    item.description || '',
    (item.targetStudentIds || []).join(',')
  ]);
  await appendRows(HOMEWORK_SHEETS.ITEMS, rows);

  const students = await getEnrolledStudents(classId);
  const enrolledIds = new Set(students.map(s => String(s.id)));
  // Students on leave for this homework date do not get pending homework.
  const { getActiveLeavesByClass, getAllActiveLeavesByClass } = require('./leaveService');
  const leaveMap = dateStr
    ? await getActiveLeavesByClass(classId, dateStr)
    : await getAllActiveLeavesByClass(classId);
  const compAppends = [];
  for (const row of rows) {
    if (isAutoTrackedHomeworkTitle(row[3])) continue;
    const itemId = row[0];
    const targetRaw = String(row[5] || '').trim();
    const targetIds = (targetRaw
      ? targetRaw.split(',').map(s => s.trim()).filter(id => enrolledIds.has(id))
      : students.map(s => String(s.id))
    ).filter(sid => !leaveMap[String(sid)]);
    for (const sid of targetIds) {
      compAppends.push([itemId, sid, false, '', '', '']);
    }
  }
  if (compAppends.length) await appendRows(HOMEWORK_SHEETS.COMPLETION, compAppends);
}

async function findHomeworkRow(homeworkId) {
  const data = await getSheetRows(HOMEWORK_SHEETS.LOG);
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === homeworkId) return i + 1;
  }
  return -1;
}

async function findHomeworkByClassDate(classId, dateStr, persona) {
  const rows = await readHomeworkLogForClass(classId);
  const want = homeworkPersona(persona);
  return rows.find(r => r.assignedDate === dateStr && r.persona === want) || null;
}

async function rememberClassroomWorkId(classId, dateStr, workId) {
  workId = String(workId || '').trim();
  if (!workId) return;
  const rows = await readHomeworkLogForClass(classId);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.assignedDate !== dateStr) continue;
    if (row.classroomWorkId === workId) continue;
    const sheetRow = await findHomeworkRow(row.homeworkId);
    if (sheetRow > 0) {
      await updateRange(HOMEWORK_SHEETS.LOG, 'F' + sheetRow, [[workId]]);
    }
  }
}

function classroomTitleForDay(ownTitle, existing, sibling) {
  if (sibling && sibling.classroomWorkId) return '';
  if (existing && existing.classroomWorkId && existing.title) return existing.title;
  return String(ownTitle || '').trim() || 'Homework';
}

async function postHomeworkToClassroom(courseId, title, description) {
  if (!isClassroomConfigured()) {
    return { ok: false, error: 'Classroom OAuth not configured on Node server.' };
  }
  try {
    const classroom = await getClassroomApi();
    const res = await classroom.courses.courseWork.create({
      courseId,
      requestBody: {
        title,
        description: description || '',
        workType: 'ASSIGNMENT',
        state: 'PUBLISHED'
      }
    });
    return { ok: true, workId: res.data.id };
  } catch (e) {
    return { ok: false, error: classroomErrorMessage(e) };
  }
}

async function patchHomeworkToClassroom(courseId, workId, title, description) {
  if (!isClassroomConfigured()) {
    return { ok: false, error: 'Classroom OAuth not configured on Node server.' };
  }
  try {
    const classroom = await getClassroomApi();
    const safeTitle = String(title || '').trim();
    const safeDescription = String(description || '');
    // Patch title and description separately. A combined updateMask sometimes
    // applies only the title on Classroom courseWork updates.
    if (safeTitle) {
      await classroom.courses.courseWork.patch({
        courseId,
        id: workId,
        updateMask: 'title',
        requestBody: { title: safeTitle }
      });
    }
    await classroom.courses.courseWork.patch({
      courseId,
      id: workId,
      updateMask: 'description',
      requestBody: { description: safeDescription }
    });
    return { ok: true, workId };
  } catch (e) {
    return { ok: false, error: classroomErrorMessage(e) };
  }
}

async function syncHomeworkToClassroom(courseId, title, description, existingWorkId) {
  const priorId = String(existingWorkId || '').trim();
  if (priorId) {
    const patched = await patchHomeworkToClassroom(courseId, priorId, title, description);
    if (patched.ok) {
      return { ok: true, workId: priorId, updated: true };
    }
  }
  const created = await postHomeworkToClassroom(courseId, title, description);
  if (created.ok) {
    return { ok: true, workId: created.workId, updated: false };
  }
  return created;
}

async function getLatestClassroomHomework(courseId, excludeDateStr) {
  if (!courseId || !isClassroomConfigured()) return null;

  const cacheKey = String(courseId) + '|' + String(excludeDateStr || '');
  const cached = classroomHomeworkCache.get(cacheKey);
  if (cached && Date.now() < cached.expires) return cached.data;

  try {
    const classroom = await getClassroomApi();
    const resp = await classroom.courses.courseWork.list({
      courseId,
      orderBy: 'updateTime desc',
      pageSize: 40
    });
    let best = null;
    for (const cw of resp.data.courseWork || []) {
      if (cw.state !== 'PUBLISHED' || cw.workType !== 'ASSIGNMENT') continue;
      const created = cw.creationTime ? new Date(cw.creationTime) : null;
      if (!created || isNaN(created.getTime())) continue;
      const assignedDate = formatDateInTz(created, TIMEZONE);
      if (excludeDateStr && assignedDate === excludeDateStr) continue;
      const sortTime = created.getTime();
      if (!best || sortTime > best.sortTime) {
        const description = String(cw.description || '');
        best = {
          title: String(cw.title || ''),
          description,
          assignedDate,
          source: 'classroom',
          classroomWorkId: String(cw.id || ''),
          sortTime,
          items: parseClassroomDescriptionToItems(description)
        };
      }
    }
    classroomHomeworkCache.set(cacheKey, { data: best, expires: Date.now() + CLASSROOM_HW_CACHE_MS });
    return best;
  } catch (e) {
    return null;
  }
}

async function buildClassHomeworkFromCtx(ctx, dateStr, options) {
  options = options || {};
  await migrateLegacyHomeworkOnce();
  const classId = ctx.classId;
  const personaFilter = options.persona ? homeworkPersona(options.persona) : '';
  const mapRows = await ctx.sheetRows(HOMEWORK_SHEETS.MAP);
  let map = null;
  for (let i = 1; i < mapRows.length; i++) {
    if (mapRows[i][0] === classId) {
      map = {
        courseId: String(mapRows[i][1] || ''),
        courseName: String(mapRows[i][2] || '')
      };
      break;
    }
  }

  const logRows = await ctx.sheetRows(HOMEWORK_SHEETS.LOG);
  const rows = [];
  for (let i = 1; i < logRows.length; i++) {
    if (logRows[i][1] !== classId) continue;
    rows.push(parseHomeworkLogRow(logRows[i]));
  }
  rows.sort((a, b) => {
    if (a.assignedDate !== b.assignedDate) return a.assignedDate < b.assignedDate ? 1 : -1;
    const pr = homeworkPersonaRank(a.persona) - homeworkPersonaRank(b.persona);
    if (pr) return pr;
    return a.homeworkId < b.homeworkId ? 1 : -1;
  });

  const itemsByHw = await readItemsMapFromCtx(ctx, classId);
  const dayRows = rows.filter(r => r.assignedDate === dateStr);
  const todayHw = personaFilter
    ? (dayRows.find(r => r.persona === personaFilter) || null)
    : (dayRows.find(r => r.persona === 'mrpark') || dayRows[0] || null);
  const students = await getEnrolledStudents(classId, ctx);
  const nameById = {};
  students.forEach(s => { nameById[String(s.id)] = s.name; });

  let todayHomework = null;
  if (todayHw) {
    let todayRawItems = itemsByHw[todayHw.homeworkId] || [];
    if (todayRawItems.length) {
      todayRawItems = enrichHomeworkItemsForDisplay(todayRawItems, nameById);
    }
    todayHomework = {
      homeworkId: todayHw.homeworkId,
      title: todayHw.title,
      assignedDate: todayHw.assignedDate,
      description: todayHw.description || '',
      items: todayRawItems
    };
  }

  const todayItems = todayHw ? (itemsByHw[todayHw.homeworkId] || []).map(it => ({
    itemId: it.itemId,
    sortOrder: it.sortOrder,
    title: it.title,
    description: it.description,
    targetType: (it.targetStudentIds && it.targetStudentIds.length) ? 'individual' : 'all',
    studentIds: it.targetStudentIds || [],
    isChambit: isChambitHomeworkTitle(it.title),
    isVocabBooster: isVocabBoosterHomeworkTitle(it.title)
  })) : [];

  const historyRows = personaFilter ? rows.filter(r => r.persona === personaFilter) : rows;
  const lastFromLog = getLastHomeworkFromLog(historyRows, dateStr);
  if (lastFromLog && itemsByHw[lastFromLog.homeworkId]) {
    lastFromLog.items = itemsByHw[lastFromLog.homeworkId];
  }

  const lastFromClassroom = (map && map.courseId)
    ? await getLatestClassroomHomework(map.courseId, dateStr)
    : null;

  let last = null;
  if (lastFromLog && lastFromClassroom) {
    last = homeworkSortTime(lastFromLog) >= homeworkSortTime(lastFromClassroom)
      ? lastFromLog
      : lastFromClassroom;
  } else {
    last = lastFromLog || lastFromClassroom;
  }
  if (last && last.sortTime) delete last.sortTime;

  if (last) {
    if (last.items && last.items.length) {
      last.items = enrichHomeworkItemsForDisplay(last.items, nameById);
    } else if (last.description) {
      last.items = parseClassroomDescriptionToItems(last.description);
    }
  }

  function sectionsForDate(assignedDate) {
    const raw = rows.filter(r => r.assignedDate === assignedDate).map(function(row) {
      return {
        persona: row.persona,
        label: homeworkTeacherLabel(row.persona),
        homeworkId: row.homeworkId,
        title: row.title,
        assignedDate: row.assignedDate,
        items: itemsByHw[row.homeworkId] || []
      };
    });
    return sectionsInTeacherOrder(raw).map(function(sec) {
      return {
        persona: sec.persona,
        label: sec.label,
        homeworkId: sec.homeworkId,
        title: sec.title,
        assignedDate: sec.assignedDate,
        items: enrichHomeworkItemsForDisplay(sec.items, nameById)
      };
    });
  }

  const daySections = sectionsForDate(dateStr);
  let lastDate = '';
  rows.forEach(function(row) {
    if (!row.assignedDate || row.assignedDate === dateStr) return;
    if (!lastDate || row.assignedDate > lastDate) lastDate = row.assignedDate;
  });
  const lastDaySections = lastDate ? sectionsForDate(lastDate) : [];

  return {
    classroomLinked: !!(map && map.courseId),
    courseName: map ? map.courseName : '',
    courseId: map ? map.courseId : '',
    lastHomework: last,
    todayHomework,
    todayItems,
    todayHomeworkId: todayHw ? todayHw.homeworkId : '',
    daySections: daySections,
    lastDaySections: lastDaySections
  };
}

async function buildPendingHomeworkCountsFromCtx(ctx, classId) {
  await migrateLegacyHomeworkOnce();
  const today = formatDateInTz(new Date(), TIMEZONE);
  const logRows = await ctx.sheetRows(HOMEWORK_SHEETS.LOG);
  const hwIds = {};
  const hwAssignedDate = {};
  for (let i = 1; i < logRows.length; i++) {
    if (logRows[i][1] !== classId) continue;
    const hid = String(logRows[i][0]);
    hwIds[hid] = true;
    hwAssignedDate[hid] = String(logRows[i][2] || '');
  }

  const counts = {};
  if (Object.keys(hwIds).length) {
    const itemRows = await ctx.sheetRows(HOMEWORK_SHEETS.ITEMS);
    const validKeys = {};
    for (let i = 1; i < itemRows.length; i++) {
      const hid = String(itemRows[i][1]);
      if (!hwIds[hid]) continue;
      if (isAutoTrackedHomeworkTitle(itemRows[i][3])) continue;
      // Today's assignment is due next class — do not count as pending yet.
      if (hwAssignedDate[hid] === today) continue;
      validKeys[String(itemRows[i][0])] = true;
    }

    const compRows = await ctx.sheetRows(HOMEWORK_SHEETS.COMPLETION);
    for (let i = 1; i < compRows.length; i++) {
      const key = String(compRows[i][0]);
      if (!validKeys[key]) continue;
      if (isCompletedCell(compRows[i][2])) continue;
      const sid = String(compRows[i][1]);
      counts[sid] = (counts[sid] || 0) + 1;
    }
  }

  const manualCounts = await getManualPendingCountsByClass(classId, ctx);
  Object.keys(manualCounts).forEach(sid => {
    counts[sid] = (counts[sid] || 0) + manualCounts[sid];
  });
  return counts;
}

async function listMyClassroomCourses() {
  if (!isClassroomConfigured()) {
    throw new Error(
      'Classroom OAuth not configured. Run server/scripts/oauth-setup.js and set GOOGLE_OAUTH_* env vars.'
    );
  }
  const classroom = await getClassroomApi();
  const courses = [];
  let pageToken = null;
  do {
    const resp = await classroom.courses.list({
      teacherId: 'me',
      courseStates: ['ACTIVE'],
      pageSize: 100,
      pageToken: pageToken || undefined
    });
    for (const c of resp.data.courses || []) {
      courses.push({
        id: c.id,
        name: c.name,
        section: c.section || ''
      });
    }
    pageToken = resp.data.nextPageToken;
  } while (pageToken);
  courses.sort((a, b) => a.name.localeCompare(b.name));
  return courses;
}

async function linkClassToClassroom(classId, courseId, courseName) {
  const data = await getSheetRows(HOMEWORK_SHEETS.MAP);
  let found = -1;
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === classId) {
      found = i + 1;
      break;
    }
  }
  const row = [classId, courseId, courseName || ''];
  if (found > 0) {
    await updateRange(HOMEWORK_SHEETS.MAP, `A${found}:C${found}`, [row]);
  } else {
    await appendRows(HOMEWORK_SHEETS.MAP, [row]);
  }
  cacheDeletePrefix('sidebar_v1_');
  return { message: 'Linked to Google Classroom: ' + (courseName || courseId) };
}

async function saveAndPostHomework(classId, dateStr, title, items, options) {
  options = options || {};
  await migrateLegacyHomeworkOnce();
  const students = await getEnrolledStudents(classId);
  const nameById = {};
  students.forEach(s => { nameById[String(s.id)] = s.name; });
  const normalized = normalizeHomeworkItems(items, {
    includeChambit: options.includeChambit !== false,
    includeVocabBooster: options.includeVocabBooster !== false
  });
  title = String(title || '').trim();
  if (!title) throw new Error('Homework title is required.');

  const description = buildClassroomDescriptionFromItems(normalized, nameById);
  const persona = homeworkPersona(options.persona);
  const existing = await findHomeworkByClassDate(classId, dateStr, persona);
  const dayLogs = (await readHomeworkLogForClass(classId)).filter(function(r) {
    return r.assignedDate === dateStr;
  });
  const sibling = dayLogs.find(function(r) { return r.persona !== persona; }) || null;
  const now = formatDateTimeNow(TIMEZONE);
  let homeworkId;
  let classroomWorkId = (existing && existing.classroomWorkId) || (sibling && sibling.classroomWorkId) || '';
  let classroomMsg = '';

  const classroomOnNode = process.env.CLASSROOM_ON_NODE === 'true' && options.skipClassroom !== true;
  const map = await getClassroomMap(classId);
  if (classroomOnNode && map && map.courseId) {
    const itemsByHw = await readItemsMapForClass(classId);
    const combined = buildCombinedHomeworkDescription([
      { persona: persona, items: normalized },
      sibling ? { persona: sibling.persona, items: itemsByHw[sibling.homeworkId] || [] } : null
    ].filter(Boolean), nameById);
    const synced = await syncHomeworkToClassroom(
      map.courseId,
      classroomTitleForDay(title, existing, sibling),
      combined,
      classroomWorkId
    );
    if (synced.ok) {
      classroomWorkId = synced.workId;
      invalidateClassroomHomeworkCache(map.courseId);
      classroomMsg = synced.updated
        ? ' Updated on Google Classroom.'
        : ' Posted to Google Classroom.';
    } else {
      const err = String(synced.error || '');
      if (/invalid_grant/i.test(err)) {
        classroomMsg = ' (Classroom: Google login expired — Publish OAuth to Production, then re-run oauth-setup.)';
      } else {
        classroomMsg = ' (Classroom: ' + err + ')';
      }
    }
  } else if (!map || !map.courseId) {
    classroomMsg = ' (No Classroom link — saved in sheet only.)';
  }

  if (existing) {
    homeworkId = existing.homeworkId;
    const row = await findHomeworkRow(homeworkId);
    if (row > 0) {
      await updateRange(HOMEWORK_SHEETS.LOG, `D${row}:G${row}`, [[
        title,
        description,
        classroomWorkId || existing.classroomWorkId,
        now
      ]]);
    }
  } else {
    homeworkId = 'HW_' + classId + '_' + Date.now();
    await appendRows(HOMEWORK_SHEETS.LOG, [[homeworkId, classId, dateStr, title, description, classroomWorkId, now, persona]]);
  }

  if (classroomWorkId) await rememberClassroomWorkId(classId, dateStr, classroomWorkId);

  await saveHomeworkItems(homeworkId, classId, normalized, dateStr);
  invalidateWorkCache(classId);
  cacheDeletePrefix('sidebar_v1_');

  let classLogMsg = '';
  const { saveClassLogEntry, getTabConfig } = require('./classLogService');
  if (getTabConfig(classId)) {
    try {
      const siblingItems = sibling
        ? ((await readItemsMapForClass(classId))[sibling.homeworkId] || [])
        : [];
      const logTexts = classLogTextsFromItems(normalized, siblingItems, nameById);
      if (logTexts.ownText || logTexts.commonText) {
        await saveClassLogEntry(classId, dateStr, '', logTexts.ownText, '', {
          persona: persona,
          commonHomework: logTexts.commonText
        });
        classLogMsg = ' Class log homework updated.';
      }
    } catch (e) {
      classLogMsg = ' (Class log: ' + (e.message || e) + ')';
    }
  }

  return {
    message: 'Homework saved (' + normalized.length + ' items).' + classroomMsg + classLogMsg,
    classLogHomework: formatHomeworkForClassLog(normalized, nameById)
  };
}

/** Sync sheet homework for a class/date to Google Classroom (Node OAuth, else client falls back to GAS). */
async function syncHomeworkClassroomForClassDate(classId, dateStr, options) {
  options = options || {};
  await migrateLegacyHomeworkOnce();
  const persona = homeworkPersona(options.persona);
  const existing = await findHomeworkByClassDate(classId, dateStr, persona);
  if (!existing) {
    return { ok: false, error: 'No homework saved for this date.' };
  }
  const map = await getClassroomMap(classId);
  if (!map || !map.courseId) {
    return { ok: true, skipped: true, message: 'No Classroom link.' };
  }
  if (!isClassroomConfigured()) {
    return { ok: false, fallbackGas: true, error: 'Node Classroom OAuth not configured.' };
  }

  const students = await getEnrolledStudents(classId);
  const nameById = {};
  students.forEach(s => { nameById[String(s.id)] = s.name; });

  const dayLogs = (await readHomeworkLogForClass(classId)).filter(function(r) {
    return r.assignedDate === dateStr;
  });
  const sibling = dayLogs.find(function(r) { return r.persona !== persona; }) || null;
  const itemsByHw = await readItemsMapForClass(classId);
  let ownItems = itemsByHw[existing.homeworkId] || [];
  if (Array.isArray(options.items) && options.items.length) {
    ownItems = normalizeHomeworkItems(options.items, {
      includeChambit: options.includeChambit !== false,
      includeVocabBooster: options.includeVocabBooster !== false
    });
  }
  const combined = buildCombinedHomeworkDescription([
    { persona: persona, items: ownItems },
    sibling ? { persona: sibling.persona, items: itemsByHw[sibling.homeworkId] || [] } : null
  ].filter(Boolean), nameById);
  const ownTitle = String(options.title || existing.title || '').trim() || existing.title || 'Homework';
  const title = classroomTitleForDay(ownTitle, existing, sibling);
  const workId = existing.classroomWorkId || (sibling && sibling.classroomWorkId) || '';

  const synced = await syncHomeworkToClassroom(
    map.courseId,
    title,
    combined,
    workId
  );
  if (!synced.ok) {
    const err = String(synced.error || '');
    if (/invalid_grant/i.test(err)) {
      return {
        ok: false,
        fallbackGas: true,
        error: CLASSROOM_TOKEN_EXPIRED_MSG
      };
    }
    if (/oauth|not configured/i.test(err)) {
      return { ok: false, fallbackGas: true, error: err };
    }
    return { ok: false, error: err };
  }
  invalidateClassroomHomeworkCache(map.courseId);
  const savedWorkId = synced.workId || workId || existing.classroomWorkId;
  const row = await findHomeworkRow(existing.homeworkId);
  if (row > 0) {
    const now = formatDateTimeNow(TIMEZONE);
    const ownDescription = buildClassroomDescriptionFromItems(ownItems, nameById);
    await updateRange(HOMEWORK_SHEETS.LOG, `D${row}:G${row}`, [[
      ownTitle,
      ownDescription,
      savedWorkId,
      now
    ]]);
  }
  await rememberClassroomWorkId(classId, dateStr, savedWorkId);
  cacheDeletePrefix('sidebar_v1_');
  return {
    ok: true,
    workId: synced.workId,
    updated: !!synced.updated,
    message: synced.updated ? 'Updated on Google Classroom.' : 'Posted to Google Classroom.'
  };
}

function normalizeCheckOutcome(value) {
  const s = String(value == null ? '' : value).trim().toLowerCase();
  if (s === 'done' || s === 'not_done') return s;
  return '';
}

/** Monthly-report / check-day done rule for one completion row. */
function itemCountsAsHomeworkDone(st) {
  if (!st) return false;
  const outcome = normalizeCheckOutcome(st.checkOutcome);
  if (outcome === 'not_done') return false;
  if (outcome === 'done') return true;
  return !!st.completed;
}

function completionFieldsFromRow(row) {
  return {
    completed: isCompletedCell(row[2]),
    completedAt: row[3] ? String(row[3]) : '',
    fixNote: row[4] ? String(row[4]) : '',
    checkOutcome: normalizeCheckOutcome(row[5])
  };
}

async function getStudentHomeworkStatus(classId, studentId) {
  await migrateLegacyHomeworkOnce();
  const students = await getEnrolledStudents(classId);
  const nameById = {};
  students.forEach(s => { nameById[String(s.id)] = s.name; });
  const logs = await readHomeworkLogForClass(classId);
  const hwById = {};
  logs.forEach(r => { hwById[r.homeworkId] = r; });

  const itemsByHw = await readItemsMapForClass(classId);
  // Class-scoped completion read (same path as attendance badge) — avoids
  // silent truncation of other classes' rows past Supabase's 1000-row default.
  const ctx = await buildRequestContext(classId, { supabaseFilter: true });
  const data = await ctx.sheetRows(HOMEWORK_SHEETS.COMPLETION);
  const pending = [];
  const completed = [];

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][1]) !== String(studentId)) continue;
    const itemId = String(data[i][0]);
    let itemMeta = null;
    let hw = null;
    for (const hid of Object.keys(itemsByHw)) {
      const found = itemsByHw[hid].find(it => it.itemId === itemId);
      if (found) {
        itemMeta = found;
        hw = hwById[hid];
        break;
      }
    }
    if (!itemMeta || !hw) continue;
    if (isAutoTrackedHomeworkTitle(itemMeta.title)) continue;

    const fields = completionFieldsFromRow(data[i]);
    const entry = {
      itemId,
      homeworkId: itemMeta.homeworkId,
      sortOrder: itemMeta.sortOrder,
      title: formatHomeworkItemDisplayTitle(itemMeta, nameById),
      description: itemMeta.description,
      bundleTitle: hw.title,
      assignedDate: hw.assignedDate,
      persona: hw.persona,
      teacherLabel: homeworkTeacherLabel(hw.persona),
      completed: fields.completed,
      completedAt: fields.completedAt,
      fixNote: fields.fixNote,
      checkOutcome: fields.checkOutcome
    };
    if (entry.completed) completed.push(entry);
    else pending.push(entry);
  }

  function statusSort(a, b) {
    if (a.assignedDate !== b.assignedDate) return a.assignedDate < b.assignedDate ? 1 : -1;
    const pr = homeworkPersonaRank(a.persona) - homeworkPersonaRank(b.persona);
    if (pr) return pr;
    return (a.sortOrder || 0) - (b.sortOrder || 0);
  }
  pending.sort(statusSort);
  completed.sort(statusSort);

  const manualByStudent = await readManualPendingForClass(classId);
  const manualItems = manualByStudent[studentId] || [];
  manualItems.forEach(entry => pending.push(entry));
  pending.sort(statusSort);

  return { pending, completed };
}

function itemAppliesToStudent(item, studentId) {
  const ids = (item && item.targetStudentIds) || [];
  if (!ids.length) return true;
  const sid = String(studentId);
  return ids.some(function (id) { return String(id) === sid; });
}

function buildCompletionLookupFromRows(compRows, studentId) {
  const map = {};
  const sid = String(studentId);
  for (let i = 1; i < (compRows || []).length; i++) {
    if (String(compRows[i][1]) !== sid) continue;
    map[String(compRows[i][0])] = completionFieldsFromRow(compRows[i]);
  }
  return map;
}

/**
 * Past homework dates for the class (newest first), excluding today.
 * Used so teachers can re-check an older assignment via date picker.
 */
function listPastHomeworkAssignments(logs, excludeDateStr) {
  const seen = {};
  const out = [];
  for (let i = 0; i < (logs || []).length; i++) {
    const row = logs[i];
    const dateStr = String(row.assignedDate || '');
    if (!dateStr || dateStr === excludeDateStr) continue;
    if (seen[dateStr]) continue;
    seen[dateStr] = true;
    out.push({
      homeworkId: row.homeworkId,
      assignedDate: dateStr,
      title: row.title || 'Homework'
    });
  }
  return out;
}

function findHomeworkForDate(logs, dateStr) {
  const want = String(dateStr || '');
  if (!want) return null;
  for (let i = 0; i < (logs || []).length; i++) {
    if (String(logs[i].assignedDate || '') === want) return logs[i];
  }
  return null;
}

/**
 * Teacher check modal payload: selected past assignment + unchecked leftovers + pending.
 * Today's assignment is excluded from pending/unchecked (due next class).
 * Optional assignedDate lets teachers check older homework, not only the latest.
 */
async function getStudentHomeworkCheck(classId, studentId, assignedDate) {
  try {
    await autoCheckStaleUncheckedForClass(classId);
  } catch (e) {
    console.error('[homework-autocheck] student check', e.message || e);
  }
  await migrateLegacyHomeworkOnce();
  classId = String(classId);
  studentId = String(studentId);
  const today = formatDateInTz(new Date(), TIMEZONE);
  const students = await getEnrolledStudents(classId);
  const nameById = {};
  let studentName = '';
  students.forEach(function (s) {
    nameById[String(s.id)] = s.name;
    if (String(s.id) === studentId) studentName = s.name;
  });

  const logs = await readHomeworkLogForClass(classId);
  const pastAssignments = listPastHomeworkAssignments(logs, today);
  const requestedDate = String(assignedDate || '').trim();
  let selectedHw = null;
  if (requestedDate && requestedDate !== today) {
    selectedHw = findHomeworkForDate(logs, requestedDate);
  }
  if (!selectedHw) {
    selectedHw = getLastHomeworkFromLog(logs, today);
  }

  const itemsByHw = await readItemsMapForClass(classId);
  const ctx = await buildRequestContext(classId, { supabaseFilter: true });
  const compRows = await ctx.sheetRows(HOMEWORK_SHEETS.COMPLETION);
  const completionByItem = buildCompletionLookupFromRows(compRows, studentId);

  let lastAssigned = null;
  const lastItemIds = {};
  if (selectedHw) {
    const dayLogs = logs.filter(function (row) {
      return String(row.assignedDate || '') === String(selectedHw.assignedDate || '');
    }).sort(function (a, b) {
      return homeworkPersonaRank(a.persona) - homeworkPersonaRank(b.persona);
    });
    const items = [];
    dayLogs.forEach(function (log) {
      const rawItems = (itemsByHw[log.homeworkId] || []).filter(function (it) {
        return !isAutoTrackedHomeworkTitle(it.title) && itemAppliesToStudent(it, studentId);
      });
      rawItems.forEach(function (it) {
        const st = completionByItem[it.itemId] || {
          completed: false, completedAt: '', fixNote: '', checkOutcome: ''
        };
        lastItemIds[it.itemId] = true;
        items.push({
          itemId: it.itemId,
          homeworkId: it.homeworkId,
          sortOrder: it.sortOrder,
          title: formatHomeworkItemDisplayTitle(it, nameById),
          description: it.description || '',
          persona: log.persona,
          teacherLabel: homeworkTeacherLabel(log.persona),
          completed: !!st.completed,
          completedAt: st.completedAt || '',
          fixNote: st.fixNote || '',
          checkOutcome: normalizeCheckOutcome(st.checkOutcome)
        });
      });
    });
    lastAssigned = {
      homeworkId: selectedHw.homeworkId,
      assignedDate: selectedHw.assignedDate,
      title: dayLogs.length > 1 ? 'Homework' : (selectedHw.title || 'Homework'),
      description: selectedHw.description || '',
      items: items
    };
  }

  // Most recent past date — items older than this (and not the selected one) go under Unchecked.
  const newestPast = pastAssignments.length ? pastAssignments[0] : null;
  const newestPastDate = newestPast ? String(newestPast.assignedDate || '') : '';

  const status = await getStudentHomeworkStatus(classId, studentId);
  const unchecked = [];
  const pending = [];
  const selectedDate = lastAssigned ? String(lastAssigned.assignedDate || '') : '';

  (status.pending || []).forEach(function (entry) {
    if (String(entry.assignedDate || '') === today) return; // due next class

    if (entry.isManual || isManualPendingId(entry.itemId)) {
      pending.push(entry);
      return;
    }

    const outcome = normalizeCheckOutcome(entry.checkOutcome);
    if (outcome === 'not_done' || (entry.fixNote && !entry.completed)) {
      pending.push(entry);
      return;
    }

    // Unchecked leftovers from assignments older than the newest past class,
    // excluding whatever is currently shown in the date-selected check panel.
    if (isUncheckedLeftover(entry, today, newestPastDate)) {
      if (lastItemIds[entry.itemId]) return;
      unchecked.push(entry);
    }
  });

  const pendingMap = await buildPendingHomeworkCountsFromCtx(ctx, classId);
  return {
    studentId: studentId,
    studentName: studentName,
    selectedDate: selectedDate,
    pastAssignments: pastAssignments,
    lastAssigned: lastAssigned,
    unchecked: unchecked,
    pending: pending,
    pendingCount: pendingMap[studentId] || 0
  };
}

function sortPendingEntries(list) {
  list.sort((a, b) => {
    if (a.assignedDate !== b.assignedDate) return a.assignedDate < b.assignedDate ? 1 : -1;
    const pr = homeworkPersonaRank(a.persona) - homeworkPersonaRank(b.persona);
    if (pr) return pr;
    return (a.sortOrder || 0) - (b.sortOrder || 0);
  });
  return list;
}

function buildItemMetaLookup(itemsByHw, hwById) {
  const itemMetaById = {};
  for (const hid of Object.keys(itemsByHw)) {
    const hw = hwById[hid];
    if (!hw) continue;
    for (const it of itemsByHw[hid]) {
      itemMetaById[it.itemId] = { itemMeta: it, hw };
    }
  }
  return itemMetaById;
}

async function getClassPendingHomework(classId) {
  await migrateLegacyHomeworkOnce();
  const students = await getEnrolledStudents(classId);
  const nameById = {};
  students.forEach(s => { nameById[String(s.id)] = s.name; });
  const logs = await readHomeworkLogForClass(classId);
  const hwById = {};
  logs.forEach(r => { hwById[r.homeworkId] = r; });
  const itemsByHw = await readItemsMapForClass(classId);
  const itemMetaById = buildItemMetaLookup(itemsByHw, hwById);
  const data = await getSheetRows(HOMEWORK_SHEETS.COMPLETION);
  const pendingByStudent = {};
  students.forEach(s => { pendingByStudent[s.id] = []; });

  const today = formatDateInTz(new Date(), TIMEZONE);
  for (let i = 1; i < data.length; i++) {
    if (isCompletedCell(data[i][2])) continue;
    const studentId = String(data[i][1]);
    if (!Object.prototype.hasOwnProperty.call(pendingByStudent, studentId)) continue;
    const itemId = String(data[i][0]);
    const lookup = itemMetaById[itemId];
    if (!lookup) continue;
    const { itemMeta, hw } = lookup;
    if (isAutoTrackedHomeworkTitle(itemMeta.title)) continue;
    if (String(hw.assignedDate || '') === today) continue;
    pendingByStudent[studentId].push({
      itemId,
      homeworkId: itemMeta.homeworkId,
      sortOrder: itemMeta.sortOrder,
      title: formatHomeworkItemDisplayTitle(itemMeta, nameById),
      description: itemMeta.description,
      bundleTitle: hw.title,
      assignedDate: hw.assignedDate,
      persona: hw.persona,
      teacherLabel: homeworkTeacherLabel(hw.persona),
      fixNote: data[i][4] ? String(data[i][4]) : '',
      checkOutcome: normalizeCheckOutcome(data[i][5])
    });
  }

  const manualByStudent = await readManualPendingForClass(classId);
  Object.keys(manualByStudent).forEach(sid => {
    if (!Object.prototype.hasOwnProperty.call(pendingByStudent, sid)) return;
    manualByStudent[sid].forEach(entry => pendingByStudent[sid].push(entry));
  });

  const result = students.map(s => {
    const pending = sortPendingEntries(pendingByStudent[s.id] || []);
    return {
      studentId: s.id,
      name: s.name,
      pendingCount: pending.length,
      pending
    };
  });
  return { students: result };
}

async function findCompletionRow(itemId, studentId) {
  const data = await getSheetRows(HOMEWORK_SHEETS.COMPLETION);
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(itemId) && String(data[i][1]) === String(studentId)) {
      return i + 1;
    }
  }
  return -1;
}

async function afterHomeworkWrite(classId) {
  if (classId) invalidateWorkCache(classId);
  invalidateSheetRowsCache(HOMEWORK_SHEETS.COMPLETION);
  invalidateSheetRowsCache(HOMEWORK_SHEETS.ITEMS);
  invalidateSheetRowsCache(HOMEWORK_SHEETS.LOG);
  try {
    const { MANUAL_PENDING_SHEET } = require('./config');
    invalidateSheetRowsCache(MANUAL_PENDING_SHEET);
  } catch (e) { /* ignore */ }
}

async function upsertHomeworkCompletionSupabase(itemId, studentId, done, completedAt, fixNote, checkOutcome) {
  const db = getSupabase();
  const payload = {
    item_id: String(itemId),
    student_id: String(studentId),
    completed: !!done,
    completed_at: done && completedAt ? new Date(completedAt).toISOString() : null
  };
  if (fixNote !== undefined) payload.fix_note = String(fixNote);
  else if (done) payload.fix_note = '';
  if (checkOutcome !== undefined) payload.check_outcome = normalizeCheckOutcome(checkOutcome);
  else if (done) payload.check_outcome = 'done';
  const { error } = await db.from('homework_completion').upsert(payload, {
    onConflict: 'item_id,student_id'
  });
  if (error) throw new Error(error.message);
}

async function setHomeworkCompletion(itemId, studentId, completed, classId, options) {
  options = options || {};
  if (isManualPendingId(itemId)) {
    if (!completed) {
      return {
        message: 'Manual pending item is already open.',
        studentId: String(studentId),
        pendingCount: classId ? await countPendingItemsForStudent(classId, studentId) : null
      };
    }
    const result = await completeManualPending(itemId, classId);
    return {
      message: result.message,
      studentId: result.studentId,
      pendingCount: classId ? await countPendingItemsForStudent(classId, studentId) : null
    };
  }
  await migrateLegacyHomeworkOnce();
  const done = !!completed;
  const at = done ? formatDateTimeNow(TIMEZONE) : '';
  let outcome;
  if (options.checkOutcome !== undefined) {
    outcome = normalizeCheckOutcome(options.checkOutcome);
  } else {
    outcome = done ? 'done' : 'not_done';
  }
  if (isSupabaseEnabled()) {
    await upsertHomeworkCompletionSupabase(itemId, studentId, done, at, done ? '' : undefined, outcome);
    await afterHomeworkWrite(classId);
    const pendingCount = classId
      ? await countPendingItemsForStudent(classId, studentId)
      : null;
    return {
      message: done ? 'Marked complete.' : (outcome === 'not_done' ? 'Marked incomplete.' : 'Marked unchecked.'),
      studentId: String(studentId),
      pendingCount,
      checkOutcome: outcome
    };
  }
  const found = await findCompletionRow(itemId, studentId);
  let existingFix = '';
  if (found > 0) {
    const data = await getSheetRows(HOMEWORK_SHEETS.COMPLETION);
    existingFix = done ? '' : String((data[found - 1] || [])[4] || '');
    await updateRange(HOMEWORK_SHEETS.COMPLETION, `C${found}:F${found}`, [[done, at, existingFix, outcome]]);
  } else {
    await appendRows(HOMEWORK_SHEETS.COMPLETION, [[itemId, studentId, done, at, '', outcome]]);
  }
  await afterHomeworkWrite(classId);
  const pendingCount = classId
    ? await countPendingItemsForStudent(classId, studentId)
    : null;
  return {
    message: done ? 'Marked complete.' : (outcome === 'not_done' ? 'Marked incomplete.' : 'Marked unchecked.'),
    studentId: String(studentId),
    pendingCount,
    checkOutcome: outcome
  };
}

const HOMEWORK_BULK_MAX = 100;

/** Mark many of one student's homework items Completed in one request. */
async function setHomeworkCompletionBulk(itemIds, studentId, classId) {
  const ids = Array.from(new Set((Array.isArray(itemIds) ? itemIds : [])
    .map(function(id) { return String(id || '').trim(); })
    .filter(Boolean)));
  if (!ids.length) throw new Error('No homework items selected.');
  if (ids.length > HOMEWORK_BULK_MAX) {
    throw new Error('Too many items at once (max ' + HOMEWORK_BULK_MAX + ').');
  }
  let updated = 0;
  const failed = [];
  for (const id of ids) {
    try {
      if (isManualPendingId(id)) {
        await completeManualPending(id, classId);
      } else {
        // classId omitted so each write skips the per-item pending recount.
        await setHomeworkCompletion(id, studentId, true, null, { checkOutcome: 'done' });
      }
      updated++;
    } catch (e) {
      failed.push({ itemId: id, error: e.message || String(e) });
    }
  }
  await afterHomeworkWrite(classId);
  return {
    message: 'Marked ' + updated + ' item' + (updated === 1 ? '' : 's') + ' complete.',
    studentId: String(studentId),
    updated,
    failed,
    pendingCount: classId ? await countPendingItemsForStudent(classId, studentId) : null
  };
}

async function setHomeworkFixNote(itemId, studentId, fixNote, classId) {
  if (isManualPendingId(itemId)) {
    const result = await setManualPendingFixNote(itemId, fixNote, classId);
    return {
      ...result,
      pendingCount: classId ? await countPendingItemsForStudent(classId, studentId) : null
    };
  }
  await migrateLegacyHomeworkOnce();
  fixNote = String(fixNote || '').trim();
  const outcome = fixNote ? 'not_done' : 'not_done';
  if (isSupabaseEnabled()) {
    await upsertHomeworkCompletionSupabase(itemId, studentId, false, null, fixNote, outcome);
    await afterHomeworkWrite(classId);
    return {
      message: fixNote ? 'Fix note saved.' : 'Fix note cleared.',
      studentId: String(studentId),
      itemId: String(itemId),
      fixNote,
      pendingCount: classId ? await countPendingItemsForStudent(classId, studentId) : null
    };
  }
  const found = await findCompletionRow(itemId, studentId);
  if (found > 0) {
    await updateRange(HOMEWORK_SHEETS.COMPLETION, `C${found}:F${found}`, [[false, '', fixNote, outcome]]);
  } else {
    await appendRows(HOMEWORK_SHEETS.COMPLETION, [[itemId, studentId, false, '', fixNote, outcome]]);
  }
  await afterHomeworkWrite(classId);
  return {
    message: fixNote ? 'Fix note saved.' : 'Fix note cleared.',
    studentId: String(studentId),
    itemId: String(itemId),
    fixNote,
    pendingCount: classId ? await countPendingItemsForStudent(classId, studentId) : null
  };
}

async function countPendingItemsForStudent(classId, studentId) {
  // Always re-read after a completion change so badge counts stay accurate.
  invalidateSheetRowsCache(HOMEWORK_SHEETS.COMPLETION);
  invalidateSheetRowsCache(HOMEWORK_SHEETS.ITEMS);
  invalidateSheetRowsCache(HOMEWORK_SHEETS.LOG);
  try {
    const { MANUAL_PENDING_SHEET } = require('./config');
    invalidateSheetRowsCache(MANUAL_PENDING_SHEET);
  } catch (e) { /* ignore */ }
  const ctx = await buildRequestContext(classId, { supabaseFilter: true });
  const pendingMap = await buildPendingHomeworkCountsFromCtx(ctx, classId);
  return pendingMap[String(studentId)] || 0;
}

async function loadHomeworkCheckOverrides(classId, monthPrefix) {
  if (!isSupabaseEnabled()) return {};
  const db = getSupabase();
  const start = String(monthPrefix) + '-01';
  const endMonth = Number(String(monthPrefix).slice(5, 7));
  const endYear = Number(String(monthPrefix).slice(0, 4));
  const nextMonth = endMonth === 12 ? 1 : endMonth + 1;
  const nextYear = endMonth === 12 ? endYear + 1 : endYear;
  const end = nextYear + '-' + String(nextMonth).padStart(2, '0') + '-01';
  const { data, error } = await db
    .from('homework_check_override')
    .select('student_id, check_date, done, total')
    .eq('class_id', String(classId))
    .gte('check_date', start)
    .lt('check_date', end);
  if (error) {
    console.error('loadHomeworkCheckOverrides', error.message);
    return {};
  }
  const map = {};
  (data || []).forEach(function (r) {
    const sid = String(r.student_id);
    const d = String(r.check_date).slice(0, 10);
    if (!map[sid]) map[sid] = {};
    const total = Number(r.total) || 0;
    const done = Number(r.done) || 0;
    map[sid][d] = {
      done: done,
      total: total,
      complete: total > 0 && done >= total,
      override: true
    };
  });
  return map;
}

async function setHomeworkCheckOverride(classId, studentId, checkDate, payload) {
  payload = payload || {};
  classId = String(classId);
  studentId = String(studentId);
  checkDate = String(checkDate || '').slice(0, 10);
  if (!classId || !studentId || !/^\d{4}-\d{2}-\d{2}$/.test(checkDate)) {
    throw new Error('classId, studentId, and checkDate (YYYY-MM-DD) are required');
  }
  if (!isSupabaseEnabled()) {
    throw new Error('Homework overrides require Supabase.');
  }
  const db = getSupabase();
  if (payload.clear) {
    const { error } = await db.from('homework_check_override').delete().match({
      class_id: classId,
      student_id: studentId,
      check_date: checkDate
    });
    if (error) throw new Error(error.message);
    return { message: 'Override cleared.', cleared: true, checkDate: checkDate, studentId: studentId };
  }
  const total = Math.max(0, Number(payload.total) || 0);
  const done = Math.max(0, Math.min(total, Number(payload.done) || 0));
  const { error } = await db.from('homework_check_override').upsert({
    class_id: classId,
    student_id: studentId,
    check_date: checkDate,
    done: done,
    total: total,
    updated_at: new Date().toISOString()
  }, { onConflict: 'class_id,student_id,check_date' });
  if (error) throw new Error(error.message);
  return {
    message: 'Override saved.',
    checkDate: checkDate,
    studentId: studentId,
    done: done,
    total: total,
    complete: total > 0 && done >= total,
    override: true
  };
}

async function loadUncheckedForClass(classId, options) {
  options = options || {};
  await migrateLegacyHomeworkOnce();
  classId = String(classId);
  const today = options.today || formatDateInTz(options.now || new Date(), TIMEZONE);
  const students = await getEnrolledStudents(classId);
  const nameById = {};
  const enrolled = {};
  students.forEach(function (s) {
    nameById[String(s.id)] = s.name;
    enrolled[String(s.id)] = true;
  });
  const logs = await readHomeworkLogForClass(classId);
  const pastAssignments = listPastHomeworkAssignments(logs, today);
  const newestPastDate = pastAssignments.length ? String(pastAssignments[0].assignedDate || '') : '';
  const hwById = {};
  logs.forEach(function (r) { hwById[r.homeworkId] = r; });
  const itemsByHw = await readItemsMapForClass(classId);
  const itemMetaById = buildItemMetaLookup(itemsByHw, hwById);
  const ctx = await buildRequestContext(classId, { supabaseFilter: true });
  const data = await ctx.sheetRows(HOMEWORK_SHEETS.COMPLETION);
  const byStudent = {};
  students.forEach(function (s) { byStudent[String(s.id)] = []; });
  const items = [];

  for (let i = 1; i < data.length; i++) {
    const studentId = String(data[i][1]);
    if (!enrolled[studentId]) continue;
    const itemId = String(data[i][0]);
    const lookup = itemMetaById[itemId];
    if (!lookup) continue;
    const itemMeta = lookup.itemMeta;
    const hw = lookup.hw;
    if (isAutoTrackedHomeworkTitle(itemMeta.title)) continue;
    const fields = completionFieldsFromRow(data[i]);
    const entry = {
      itemId: itemId,
      studentId: studentId,
      studentName: nameById[studentId] || '',
      homeworkId: itemMeta.homeworkId,
      sortOrder: itemMeta.sortOrder,
      title: formatHomeworkItemDisplayTitle(itemMeta, nameById),
      assignedDate: String(hw.assignedDate || ''),
      completed: fields.completed,
      fixNote: fields.fixNote,
      checkOutcome: fields.checkOutcome
    };
    if (!isUncheckedLeftover(entry, today, newestPastDate)) continue;
    byStudent[studentId].push(entry);
    items.push(entry);
  }

  const studentGroups = students.map(function (s) {
    const list = byStudent[String(s.id)] || [];
    return {
      studentId: String(s.id),
      name: s.name,
      count: list.length
    };
  }).filter(function (group) { return group.count > 0; });

  return {
    classId: classId,
    today: today,
    newestPastDate: newestPastDate,
    items: items,
    students: studentGroups
  };
}

async function markHomeworkPairsDone(pairs, classId) {
  const seen = {};
  const unique = [];
  (pairs || []).forEach(function (pair) {
    const itemId = String((pair && pair.itemId) || '').trim();
    const studentId = String((pair && pair.studentId) || '').trim();
    if (!itemId || !studentId || isManualPendingId(itemId)) return;
    const key = itemId + '\n' + studentId;
    if (seen[key]) return;
    seen[key] = true;
    unique.push({ itemId: itemId, studentId: studentId });
  });
  if (!unique.length) return { updated: 0 };
  if (unique.length > 2000) throw new Error('Too many homework items at once (max 2000).');

  const at = formatDateTimeNow(TIMEZONE);
  if (isSupabaseEnabled()) {
    const db = getSupabase();
    const completedAt = new Date(at).toISOString();
    const chunkSize = 200;
    for (let i = 0; i < unique.length; i += chunkSize) {
      const rows = unique.slice(i, i + chunkSize).map(function (pair) {
        return {
          item_id: pair.itemId,
          student_id: pair.studentId,
          completed: true,
          completed_at: completedAt,
          fix_note: '',
          check_outcome: 'done'
        };
      });
      const { error } = await db.from('homework_completion').upsert(rows, {
        onConflict: 'item_id,student_id'
      });
      if (error) throw new Error(error.message);
    }
  } else {
    for (let i = 0; i < unique.length; i++) {
      await setHomeworkCompletion(unique[i].itemId, unique[i].studentId, true, null, {
        checkOutcome: 'done'
      });
    }
  }
  await afterHomeworkWrite(classId);
  return { updated: unique.length };
}

async function pendingCountsForEnrolledClass(classId) {
  const ctx = await buildRequestContext(classId, { supabaseFilter: true });
  const counts = await buildPendingHomeworkCountsFromCtx(ctx, classId);
  const students = await getEnrolledStudents(classId);
  const out = {};
  students.forEach(function (s) {
    out[String(s.id)] = counts[String(s.id)] || 0;
  });
  return out;
}

async function autoCheckStaleUncheckedForClass(classId, options) {
  options = options || {};
  const today = options.today || formatDateInTz(options.now || new Date(), TIMEZONE);
  const cutoff = uncheckedAutoCutoff(today, options.days);
  const bundle = await loadUncheckedForClass(classId, { today: today });
  const stale = bundle.items.filter(function (item) {
    return String(item.assignedDate || '') <= cutoff;
  });
  if (!stale.length) {
    return { updated: 0, cutoff: cutoff, today: today, classId: String(classId) };
  }
  const marked = await markHomeworkPairsDone(stale, classId);
  return {
    updated: marked.updated,
    cutoff: cutoff,
    today: today,
    classId: String(classId)
  };
}

async function listHomeworkClassIds() {
  if (isSupabaseEnabled()) {
    const db = getSupabase();
    const ids = [];
    const seen = {};
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await db.from('homework_log')
        .select('class_id')
        .range(from, from + pageSize - 1);
      if (error) throw new Error(error.message);
      (data || []).forEach(function (row) {
        const id = String(row.class_id || '');
        if (!id || seen[id]) return;
        seen[id] = true;
        ids.push(id);
      });
      if (!data || data.length < pageSize) break;
    }
    return ids;
  }
  const rows = await getSheetRows(HOMEWORK_SHEETS.LOG);
  const ids = [];
  const seen = {};
  for (let i = 1; i < rows.length; i++) {
    const id = String(rows[i][1] || '');
    if (!id || seen[id]) continue;
    seen[id] = true;
    ids.push(id);
  }
  return ids;
}

async function autoCheckStaleUncheckedAll(options) {
  const ids = await listHomeworkClassIds();
  let updated = 0;
  const classes = [];
  for (let i = 0; i < ids.length; i++) {
    const result = await autoCheckStaleUncheckedForClass(ids[i], options);
    updated += result.updated;
    if (result.updated) classes.push({ classId: ids[i], updated: result.updated });
  }
  const today = (options && options.today) || formatDateInTz((options && options.now) || new Date(), TIMEZONE);
  return {
    updated: updated,
    classes: classes,
    cutoff: uncheckedAutoCutoff(today, options && options.days)
  };
}

let uncheckedAutoCheckRunning = false;

function startUncheckedHomeworkScheduler() {
  async function tick() {
    if (uncheckedAutoCheckRunning) return;
    uncheckedAutoCheckRunning = true;
    try {
      const result = await autoCheckStaleUncheckedAll();
      if (result.updated) {
        console.log('[homework-autocheck] marked ' + result.updated + ' item(s) done (assigned on or before ' + result.cutoff + ')');
      }
    } catch (e) {
      console.error('[homework-autocheck]', e.message || e);
    } finally {
      uncheckedAutoCheckRunning = false;
    }
  }
  setTimeout(tick, 20 * 1000);
  setInterval(tick, 60 * 60 * 1000);
  console.log('[homework-autocheck] scheduler armed (unchecked homework older than ' + UNCHECKED_AUTO_DAYS + ' days)');
}

async function getClassUncheckedHomework(classId) {
  if (!classId) throw new Error('classId is required');
  const swept = await autoCheckStaleUncheckedForClass(classId);
  const bundle = await loadUncheckedForClass(classId, { today: swept.today });
  const pendingCounts = await pendingCountsForEnrolledClass(classId);
  return {
    classId: String(classId),
    count: bundle.items.length,
    autoChecked: swept.updated,
    autoCheckDays: UNCHECKED_AUTO_DAYS,
    cutoff: swept.cutoff,
    students: bundle.students,
    pendingCounts: pendingCounts
  };
}

async function checkClassUncheckedHomework(classId) {
  if (!classId) throw new Error('classId is required');
  const bundle = await loadUncheckedForClass(classId);
  const marked = await markHomeworkPairsDone(bundle.items, classId);
  const pendingCounts = await pendingCountsForEnrolledClass(classId);
  const n = marked.updated;
  return {
    message: 'Marked ' + n + ' unchecked item' + (n === 1 ? '' : 's') + ' complete.',
    updated: n,
    classId: String(classId),
    pendingCounts: pendingCounts
  };
}

module.exports = {
  buildClassHomeworkFromCtx,
  buildPendingHomeworkCountsFromCtx,
  listMyClassroomCourses,
  linkClassToClassroom,
  saveAndPostHomework,
  syncHomeworkClassroomForClassDate,
  getStudentHomeworkStatus,
  getStudentHomeworkCheck,
  getClassPendingHomework,
  setHomeworkCompletion,
  setHomeworkCompletionBulk,
  getClassUncheckedHomework,
  checkClassUncheckedHomework,
  autoCheckStaleUncheckedForClass,
  autoCheckStaleUncheckedAll,
  startUncheckedHomeworkScheduler,
  setHomeworkFixNote,
  setHomeworkCheckOverride,
  loadHomeworkCheckOverrides,
  itemCountsAsHomeworkDone,
  normalizeCheckOutcome,
  isClassroomConfigured,
  migrateLegacyHomework,
  readHomeworkLogForClass,
  readItemsMapForClass,
  getEnrolledStudents,
  formatHomeworkForClassLog,
  parseClassroomDescriptionToItems,
  formatHomeworkItemDisplayTitle,
  itemAppliesToStudent,
  isChambitHomeworkTitle,
  isVocabBoosterHomeworkTitle,
  isAutoTrackedHomeworkTitle,
  isCompletedCell,
  CHAMBIT_HOMEWORK_TITLE,
  VOCAB_BOOSTER_HOMEWORK_TITLE
};
