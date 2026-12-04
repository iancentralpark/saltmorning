/**
 * Lesson Plan Generator — AI-assisted daily lesson plans for Novel Study /
 * Non-fiction / Grammar textbooks.
 *
 * Flow:
 *   1) Teacher uploads the novel PDF + novel-study workbook PDF for a class textbook.
 *      Text is extracted (pdf-parse) and stored in lesson_plan_sources.
 *   2) generateLessonPlans() sends the extracted text + current textbook progress to
 *      Gemini, which returns one JSON object per class session (learning objective,
 *      materials, class procedure, discussion questions, assessment, homework...).
 *   3) Plans are editable, can be placed on specific calendar dates, and — if a
 *      session isn't finished — everything after it can be pushed to the next
 *      scheduled class day with pushLessonPlanAndFollowing().
 */
const { getSupabase, isSupabaseEnabled } = require('./supabaseClient');
const { askGemini, isGeminiConfigured } = require('./geminiService');
const { getClassAllowedDays, isClassDay } = require('./plannedAttendanceService');
const { getHolidaysForMonth } = require('./holiday');
const { formatDateStr } = require('./dateUtils');
const { invalidateWorkCache } = require('./workCacheService');
const { cacheDeletePrefix } = require('./cache');

const MAX_SOURCE_CHARS = 700000;
const VALID_KINDS = ['novel', 'workbook'];
const VALID_STATUSES = ['planned', 'done', 'incomplete', 'skipped'];
const VALID_SESSION_TYPES = ['Novel', 'Non-fiction', 'Grammar'];

function requireDb() {
  if (!isSupabaseEnabled()) throw new Error('Lesson Plan Generator requires Supabase.');
  return getSupabase();
}

function newId(prefix, classId) {
  return prefix + '_' + String(classId || '').trim() + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

function cleanStr(v, max) {
  const s = String(v == null ? '' : v).trim();
  return max ? s.slice(0, max) : s;
}

function cleanArray(v, max) {
  const arr = Array.isArray(v) ? v : (v == null ? [] : [v]);
  return arr.map(function (x) { return cleanStr(x, 400); }).filter(Boolean).slice(0, max || 30);
}

async function extractPdfText(buffer) {
  const pdfParse = require('pdf-parse');
  const data = await pdfParse(buffer);
  return String((data && data.text) || '').replace(/\r\n/g, '\n').trim();
}

// ---------------------------------------------------------------------------
// Sources (uploaded PDFs)
// ---------------------------------------------------------------------------

async function uploadLessonPlanSource({ classId, textbookId, kind, fileName, buffer }) {
  const db = requireDb();
  classId = cleanStr(classId);
  textbookId = cleanStr(textbookId) || null;
  kind = VALID_KINDS.includes(kind) ? kind : 'novel';
  if (!classId) throw new Error('classId is required.');
  if (!buffer || !buffer.length) throw new Error('Upload a PDF file.');

  let text = '';
  try {
    text = await extractPdfText(buffer);
  } catch (e) {
    throw new Error('Could not read that PDF. Is it a valid, non-encrypted PDF? (' + (e.message || e) + ')');
  }
  if (!text) throw new Error('No text could be extracted from that PDF (it may be scanned images only).');
  if (text.length > MAX_SOURCE_CHARS) text = text.slice(0, MAX_SOURCE_CHARS);

  const row = {
    id: newId('LPS', classId),
    class_id: classId,
    textbook_id: textbookId,
    kind: kind,
    file_name: cleanStr(fileName, 200) || 'upload.pdf',
    char_count: text.length,
    extracted_text: text
  };
  const { error } = await db.from('lesson_plan_sources').insert(row);
  if (error) throw new Error(error.message || 'Could not save the uploaded file.');
  return {
    id: row.id,
    classId: row.class_id,
    textbookId: row.textbook_id,
    kind: row.kind,
    fileName: row.file_name,
    charCount: row.char_count
  };
}

function mapSourceRow(r) {
  return {
    id: r.id,
    classId: r.class_id,
    textbookId: r.textbook_id,
    kind: r.kind,
    fileName: r.file_name,
    charCount: r.char_count,
    createdAt: r.created_at
  };
}

async function listLessonPlanSources(classId, textbookId) {
  const db = requireDb();
  let q = db
    .from('lesson_plan_sources')
    .select('id, class_id, textbook_id, kind, file_name, char_count, created_at')
    .eq('class_id', cleanStr(classId))
    .order('created_at', { ascending: true });
  if (textbookId) q = q.eq('textbook_id', cleanStr(textbookId));
  const { data, error } = await q;
  if (error) throw new Error(error.message || 'Could not load uploaded sources.');
  return (data || []).map(mapSourceRow);
}

async function deleteLessonPlanSource(sourceId) {
  const db = requireDb();
  const { error } = await db.from('lesson_plan_sources').delete().eq('id', cleanStr(sourceId));
  if (error) throw new Error(error.message || 'Could not remove that file.');
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Gemini generation
// ---------------------------------------------------------------------------

function extractJsonArray(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.sessions)) return parsed.sessions;
    if (parsed && Array.isArray(parsed.lessonPlans)) return parsed.lessonPlans;
  } catch (_) { /* fall through */ }
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    try {
      const parsed = JSON.parse(fence[1].trim());
      if (Array.isArray(parsed)) return parsed;
      if (parsed && Array.isArray(parsed.sessions)) return parsed.sessions;
      if (parsed && Array.isArray(parsed.lessonPlans)) return parsed.lessonPlans;
    } catch (_) { /* ignore */ }
  }
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(raw.slice(start, end + 1));
      if (Array.isArray(parsed)) return parsed;
    } catch (_) { /* ignore */ }
  }
  return null;
}

function sessionTypeFlavor(sessionType) {
  if (sessionType === 'Non-fiction') {
    return (
      'This is a NON-FICTION reading class. Each session should: introduce the topic ' +
      '(optionally a short video / brainstorm warm-up), read the assigned passage, guide students to ' +
      'find the Main Idea and write a Summary, then work through Comprehension Questions. ' +
      'discussionQuestions should be the comprehension questions for that passage/topic.'
    );
  }
  if (sessionType === 'Grammar') {
    return (
      'This is a GRAMMAR class. Each session should teach ONE grammar concept clearly with examples, ' +
      'do guided practice in class, and assign grammar practice problems as homework (not in-class problems). ' +
      'discussionQuestions should be example sentences / concept-check questions used to teach the rule.'
    );
  }
  return (
    'This is a NOVEL STUDY class. Each session should cover a specific, sequential chunk of the novel ' +
    '(by chapter or page range — pick natural chapter breaks from the novel text). Typical flow: quick vocab ' +
    'check, present new vocab if any, pre-reading activity, brief review of last session, read aloud / silent ' +
    'reading, comprehension question check, and class discussion. discussionQuestions are the ' +
    'comprehension/discussion questions for that specific chunk of the novel (pull from the workbook if it has ' +
    'matching questions; otherwise write your own that fit the chapter\'s events).'
  );
}

function buildSystemPrompt(sessionType) {
  return (
    'You are a curriculum designer for Salt Academy, an after-school English academy for Korean students. ' +
    'You write daily lesson plans that are copy-paste ready for a teacher to run in class. ' +
    sessionTypeFlavor(sessionType) + '\n\n' +
    'CRITICAL — Learning Objective rules:\n' +
    '- Exactly ONE specific, concrete learning objective per session — what students should be able to DO by ' +
    'the end of class, tied to that session\'s specific content (not generic like "improve reading skills").\n' +
    '- Good example: "Students will be able to explain why the crocodile\'s plan failed by citing two clues ' +
    'from Chapter 4." Bad example: "Students will improve comprehension."\n\n' +
    'Return ONLY a raw JSON array (no markdown fences, no commentary, no trailing text). Each element:\n' +
    '{\n' +
    '  "sequence": number (1-based, in class order),\n' +
    '  "chapterRange": string (e.g. "Ch. 4" or "p. 24-31" or "Unit 3: Main Idea"),\n' +
    '  "timelineLabel": string (e.g. "Week 2, Day 1"),\n' +
    '  "learningObjective": string (one specific sentence),\n' +
    '  "materials": string[] (short items, e.g. ["novel", "workbook"]),\n' +
    '  "preReading": string (pre-reading / warm-up activity, empty string if none),\n' +
    '  "procedureSteps": string[] (ordered class-procedure steps, short phrases),\n' +
    '  "discussionQuestions": string[] (comprehension/discussion questions for this session),\n' +
    '  "assessment": string (how you will assess/evaluate students that day),\n' +
    '  "homework": string (empty string if none)\n' +
    '}\n' +
    'Output valid JSON only.'
  );
}

function buildUserPrompt({ sessionType, novelTitle, arLevel, grade, sessionsToGenerate, startHint, alreadyCovered, novelText, workbookText }) {
  const parts = [];
  parts.push('Class: Salt Academy, Grade ' + (grade || 'N/A') + '.');
  parts.push('Textbook / Novel title: ' + (novelTitle || 'Untitled'));
  if (arLevel) parts.push('AR (Accelerated Reader) level: ' + arLevel);
  parts.push('Generate exactly ' + sessionsToGenerate + ' sequential class sessions, sequence 1..' + sessionsToGenerate + '.');
  if (alreadyCovered) {
    parts.push('Already covered in previous sessions (do NOT repeat, continue right after this): ' + alreadyCovered);
  } else if (startHint) {
    parts.push('Start from: ' + startHint);
  } else {
    parts.push('Start from the very beginning of the material.');
  }
  if (novelText) {
    parts.push('\n--- MAIN TEXT (novel / reading passages / textbook content) ---\n' + novelText);
  }
  if (workbookText) {
    parts.push('\n--- WORKBOOK / QUESTION BANK (use for discussion & comprehension questions when relevant) ---\n' + workbookText);
  }
  if (!novelText && !workbookText) {
    parts.push('\nNo source PDF text was provided — use the title/level above and general grade-appropriate judgment.');
  }
  return parts.join('\n');
}

async function loadTextbookMeta(db, textbookId) {
  if (!textbookId) return null;
  const { data, error } = await db
    .from('class_textbooks')
    .select('textbook_id, class_id, name, book_type, unit_type, total_units')
    .eq('textbook_id', textbookId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

async function loadSourceText(db, classId, textbookId, kind) {
  const { data, error } = await db
    .from('lesson_plan_sources')
    .select('extracted_text')
    .eq('class_id', classId)
    .eq('textbook_id', textbookId)
    .eq('kind', kind)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? data.extracted_text : '';
}

async function generateLessonPlans({
  classId, textbookId, novelTitle, arLevel, grade, teacherName,
  sessionsToGenerate, startHint
}) {
  const db = requireDb();
  classId = cleanStr(classId);
  textbookId = cleanStr(textbookId);
  if (!classId) throw new Error('classId is required.');
  if (!textbookId) throw new Error('Select a textbook first.');
  if (!isGeminiConfigured()) throw new Error('Gemini API key is not configured on the server.');

  const count = Math.max(1, Math.min(20, Number(sessionsToGenerate) || 5));

  const book = await loadTextbookMeta(db, textbookId);
  const sessionType = VALID_SESSION_TYPES.includes(book && book.book_type) ? book.book_type : 'Novel';

  const [novelText, workbookText] = await Promise.all([
    loadSourceText(db, classId, textbookId, 'novel'),
    loadSourceText(db, classId, textbookId, 'workbook')
  ]);

  const { data: existingRows, error: existErr } = await db
    .from('lesson_plans')
    .select('sequence_order, chapter_range')
    .eq('class_id', classId)
    .eq('textbook_id', textbookId)
    .order('sequence_order', { ascending: true });
  if (existErr) throw new Error(existErr.message);

  const maxSeq = (existingRows || []).reduce(function (m, r) { return Math.max(m, r.sequence_order || 0); }, 0);
  const alreadyCovered = (existingRows || []).map(function (r) { return r.chapter_range; }).filter(Boolean).join(', ');

  const prompt = buildUserPrompt({
    sessionType,
    novelTitle: novelTitle || (book && book.name) || '',
    arLevel,
    grade,
    sessionsToGenerate: count,
    startHint,
    alreadyCovered,
    novelText,
    workbookText
  });

  const result = await askGemini(prompt, [], {
    model: process.env.LESSON_PLAN_GEN_MODEL || 'gemini-2.5-flash',
    fallbackModels: ['gemini-2.5-flash-lite'],
    systemInstruction: buildSystemPrompt(sessionType),
    temperature: 0.5,
    maxOutputTokens: Math.min(8192, count * 500 + 1500),
    timeoutMs: 90000,
    overloadRetries: 2,
    overloadRetryDelayMs: 3000,
    audience: 'teacher'
  });

  if (!result || !result.ok) {
    throw new Error((result && result.error) || 'Gemini could not generate lesson plans.');
  }

  const sessions = extractJsonArray(result.answer);
  if (!sessions || !sessions.length) {
    throw new Error('Gemini response could not be parsed as lesson plans. Try again.');
  }

  const rows = sessions.slice(0, count).map(function (s, i) {
    return {
      id: newId('LP', classId),
      class_id: classId,
      textbook_id: textbookId,
      session_type: sessionType,
      sequence_order: maxSeq + i + 1,
      planned_date: null,
      status: 'planned',
      novel_title: cleanStr(novelTitle || (book && book.name) || s.novelTitle, 200),
      ar_level: cleanStr(arLevel, 40),
      grade: cleanStr(grade, 40),
      teacher_name: cleanStr(teacherName, 80),
      timeline_label: cleanStr(s.timelineLabel, 80),
      chapter_range: cleanStr(s.chapterRange, 120),
      materials: cleanArray(s.materials, 20),
      learning_objective: cleanStr(s.learningObjective, 600),
      pre_reading: cleanStr(s.preReading, 600),
      procedure_steps: cleanArray(s.procedureSteps, 20),
      discussion_questions: cleanArray(s.discussionQuestions, 20),
      assessment: cleanStr(s.assessment, 600),
      homework: cleanStr(s.homework, 600),
      notes: ''
    };
  });

  const { data: inserted, error: insErr } = await db.from('lesson_plans').insert(rows).select('*');
  if (insErr) throw new Error(insErr.message || 'Could not save generated lesson plans.');

  invalidateWorkCache(classId);
  return (inserted || []).map(mapPlanRow).sort(function (a, b) { return a.sequenceOrder - b.sequenceOrder; });
}

// ---------------------------------------------------------------------------
// CRUD + status/date management
// ---------------------------------------------------------------------------

function mapPlanRow(r) {
  return {
    id: r.id,
    classId: r.class_id,
    textbookId: r.textbook_id,
    sessionType: r.session_type,
    sequenceOrder: r.sequence_order,
    plannedDate: r.planned_date,
    status: r.status,
    novelTitle: r.novel_title,
    arLevel: r.ar_level,
    grade: r.grade,
    teacherName: r.teacher_name,
    timelineLabel: r.timeline_label,
    chapterRange: r.chapter_range,
    materials: Array.isArray(r.materials) ? r.materials : [],
    learningObjective: r.learning_objective,
    preReading: r.pre_reading,
    procedureSteps: Array.isArray(r.procedure_steps) ? r.procedure_steps : [],
    discussionQuestions: Array.isArray(r.discussion_questions) ? r.discussion_questions : [],
    assessment: r.assessment,
    homework: r.homework,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

async function listLessonPlans(classId, textbookId) {
  const db = requireDb();
  let q = db.from('lesson_plans').select('*').eq('class_id', cleanStr(classId));
  if (textbookId) q = q.eq('textbook_id', cleanStr(textbookId));
  q = q.order('sequence_order', { ascending: true });
  const { data, error } = await q;
  if (error) throw new Error(error.message || 'Could not load lesson plans.');
  return (data || []).map(mapPlanRow);
}

async function getLessonPlan(id) {
  const db = requireDb();
  const { data, error } = await db.from('lesson_plans').select('*').eq('id', cleanStr(id)).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('Lesson plan not found.');
  return mapPlanRow(data);
}

const EDITABLE_FIELDS = {
  novelTitle: 'novel_title',
  arLevel: 'ar_level',
  grade: 'grade',
  teacherName: 'teacher_name',
  timelineLabel: 'timeline_label',
  chapterRange: 'chapter_range',
  learningObjective: 'learning_objective',
  preReading: 'pre_reading',
  assessment: 'assessment',
  homework: 'homework',
  notes: 'notes'
};
const EDITABLE_ARRAY_FIELDS = {
  materials: 'materials',
  procedureSteps: 'procedure_steps',
  discussionQuestions: 'discussion_questions'
};

async function updateLessonPlan(id, fields) {
  const db = requireDb();
  fields = fields || {};
  const patch = {};
  Object.keys(EDITABLE_FIELDS).forEach(function (key) {
    if (fields[key] != null) patch[EDITABLE_FIELDS[key]] = cleanStr(fields[key], 2000);
  });
  Object.keys(EDITABLE_ARRAY_FIELDS).forEach(function (key) {
    if (fields[key] != null) patch[EDITABLE_ARRAY_FIELDS[key]] = cleanArray(fields[key], 30);
  });
  if (!Object.keys(patch).length) throw new Error('No editable fields provided.');
  const { data, error } = await db.from('lesson_plans').update(patch).eq('id', cleanStr(id)).select('*').maybeSingle();
  if (error) throw new Error(error.message || 'Could not update lesson plan.');
  if (!data) throw new Error('Lesson plan not found.');
  invalidateWorkCache(data.class_id);
  return mapPlanRow(data);
}

async function deleteLessonPlan(id) {
  const db = requireDb();
  const { data, error } = await db.from('lesson_plans').delete().eq('id', cleanStr(id)).select('class_id').maybeSingle();
  if (error) throw new Error(error.message || 'Could not delete lesson plan.');
  if (data && data.class_id) invalidateWorkCache(data.class_id);
  return { ok: true };
}

async function setLessonPlanStatus(id, status) {
  const db = requireDb();
  status = VALID_STATUSES.includes(status) ? status : 'planned';
  const { data, error } = await db.from('lesson_plans').update({ status: status }).eq('id', cleanStr(id)).select('*').maybeSingle();
  if (error) throw new Error(error.message || 'Could not update status.');
  if (!data) throw new Error('Lesson plan not found.');
  invalidateWorkCache(data.class_id);
  return mapPlanRow(data);
}

function ymd(date) {
  return formatDateStr(date);
}

function addDaysStr(dateStr, days) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return ymd(d);
}

/** Next date strictly after fromDateStr that is a scheduled class day for this class. */
async function nextScheduledDate(fromDateStr, allowedDays) {
  let cursor = fromDateStr;
  for (let i = 0; i < 400; i++) {
    cursor = addDaysStr(cursor, 1);
    const parts = cursor.split('-');
    const holidays = await getHolidaysForMonth(Number(parts[0]), Number(parts[1]));
    const holiday = holidays[cursor] || '';
    if (isClassDay(cursor, allowedDays, holiday)) return cursor;
  }
  throw new Error('Could not find a scheduled class day within a year of ' + fromDateStr + '.');
}

/** Assign sequential scheduled-class dates to every undated plan for a class+textbook, starting from startDate. */
async function assignSequentialDates(classId, textbookId, startDate) {
  const db = requireDb();
  classId = cleanStr(classId);
  textbookId = cleanStr(textbookId);
  const allowedDays = await getClassAllowedDays(classId);

  const { data: rows, error } = await db
    .from('lesson_plans')
    .select('id, planned_date, sequence_order')
    .eq('class_id', classId)
    .eq('textbook_id', textbookId)
    .is('planned_date', null)
    .order('sequence_order', { ascending: true });
  if (error) throw new Error(error.message);
  if (!rows || !rows.length) return [];

  let start = ymd(startDate || new Date());
  const parts = start.split('-');
  const holidays = await getHolidaysForMonth(Number(parts[0]), Number(parts[1]));
  let cursor = isClassDay(start, allowedDays, holidays[start] || '') ? start : await nextScheduledDate(start, allowedDays);

  const updated = [];
  for (let i = 0; i < rows.length; i++) {
    const dateForRow = i === 0 ? cursor : await nextScheduledDate(cursor, allowedDays);
    cursor = dateForRow;
    const { data, error: upErr } = await db
      .from('lesson_plans')
      .update({ planned_date: dateForRow })
      .eq('id', rows[i].id)
      .select('*')
      .maybeSingle();
    if (upErr) throw new Error(upErr.message);
    if (data) updated.push(mapPlanRow(data));
  }
  invalidateWorkCache(classId);
  return updated;
}

async function setLessonPlanDate(id, dateStr) {
  const db = requireDb();
  const { data, error } = await db
    .from('lesson_plans')
    .update({ planned_date: dateStr ? ymd(dateStr) : null })
    .eq('id', cleanStr(id))
    .select('*')
    .maybeSingle();
  if (error) throw new Error(error.message || 'Could not set the date.');
  if (!data) throw new Error('Lesson plan not found.');
  invalidateWorkCache(data.class_id);
  return mapPlanRow(data);
}

/**
 * Mark a session "didn't finish" and push it + every later dated session in the same
 * class/textbook sequence to the next scheduled class day (cascading).
 */
async function pushLessonPlanAndFollowing(id) {
  const db = requireDb();
  const target = await getLessonPlan(id);
  if (!target.plannedDate) throw new Error('Assign a date to this lesson plan before pushing it forward.');

  const allowedDays = await getClassAllowedDays(target.classId);

  const { data: rows, error } = await db
    .from('lesson_plans')
    .select('id, planned_date, sequence_order')
    .eq('class_id', target.classId)
    .eq('textbook_id', target.textbookId)
    .not('planned_date', 'is', null)
    .gte('sequence_order', target.sequenceOrder)
    .order('sequence_order', { ascending: true });
  if (error) throw new Error(error.message);

  const chain = (rows || []).filter(function (r) { return r.id === target.id || r.planned_date >= target.plannedDate; });
  if (!chain.length) return [];

  const updated = [];
  let cursor = null;
  for (let i = 0; i < chain.length; i++) {
    const newDate = await nextScheduledDate(cursor || chain[i].planned_date, allowedDays);
    cursor = newDate;
    const patch = { planned_date: newDate };
    if (chain[i].id === target.id) patch.status = 'incomplete';
    const { data, error: upErr } = await db
      .from('lesson_plans')
      .update(patch)
      .eq('id', chain[i].id)
      .select('*')
      .maybeSingle();
    if (upErr) throw new Error(upErr.message);
    if (data) updated.push(mapPlanRow(data));
  }
  invalidateWorkCache(target.classId);
  cacheDeletePrefix('sidebar_v1_');
  return updated;
}

module.exports = {
  uploadLessonPlanSource,
  listLessonPlanSources,
  deleteLessonPlanSource,
  generateLessonPlans,
  listLessonPlans,
  getLessonPlan,
  updateLessonPlan,
  deleteLessonPlan,
  setLessonPlanStatus,
  assignSequentialDates,
  setLessonPlanDate,
  pushLessonPlanAndFollowing,
  VALID_SESSION_TYPES
};
