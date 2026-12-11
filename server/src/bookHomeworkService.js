/**
 * Extra reading homework.
 * 1. Teacher uploads a book PDF. Text is split into chapters, and short
 *    chapters are grouped so each set still has enough to ask about.
 * 2. Claude writes 4 multiple choice, 2 short answer, and 1 long answer
 *    per group.
 * 3. The teacher assigns a group to students. Students answer on the
 *    portal. Multiple choice is scored here; Claude scores the written
 *    answers, and the student sees that result immediately.
 * 4. The teacher can receive those scores, see who is still working,
 *    and cancel homework that was already given.
 */
const { getSupabase, isSupabaseEnabled } = require('./supabaseClient');
const { askClaude, isClaudeConfigured, teacherClaudeOptions } = require('./claudeService');

const MAX_SOURCE_CHARS = 700000;
const MIN_UNIT_CHARS = 1600;
const MAX_CHAPTERS_PER_UNIT = 4;
const PART_CHARS = 7000;
const PROMPT_CHARS = 14000;
const STORE_CHARS = 24000;

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20
};

const CHAPTER_RE = /(?:^|\n)[ \t]*((?:chapter|ch\.)[ \t]+(?:\d{1,3}|[ivxlcdm]{1,8}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)(?:[ \t]+(?:one|two|three|four|five|six|seven|eight|nine))?)\b([^\n]{0,80})/gi;

function missingTable(error) {
  const msg = error && error.message ? error.message : '';
  if (/book_homework_|schema cache|does not exist/i.test(msg)) {
    return 'Book homework storage is not installed in the database yet.';
  }
  return msg;
}

function requireDb() {
  if (!isSupabaseEnabled()) throw new Error('Book homework needs the class database.');
  return getSupabase();
}

function personaOf(value) {
  return value === 'brooks' ? 'brooks' : 'mrpark';
}

function clean(value, max) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return max ? text.slice(0, max) : text;
}

function newId(prefix) {
  return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function chapterNumber(label) {
  const raw = String(label || '').replace(/^(?:chapter|ch\.)\s+/i, '').trim().toLowerCase();
  const digit = raw.match(/^(\d{1,3})/);
  if (digit) return Number(digit[1]);
  const words = raw.split(/\s+/);
  if (NUMBER_WORDS[words[0]] && words[1] && NUMBER_WORDS[words[1]]) {
    return NUMBER_WORDS[words[0]] + NUMBER_WORDS[words[1]];
  }
  if (NUMBER_WORDS[words[0]]) return NUMBER_WORDS[words[0]];
  return null;
}

function splitIntoChapters(text) {
  const source = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!source) return [];
  const marks = [];
  CHAPTER_RE.lastIndex = 0;
  let match;
  while ((match = CHAPTER_RE.exec(source))) {
    const heading = clean((match[1] || '') + (match[2] || ''), 90);
    const at = match.index + (match[0].charAt(0) === '\n' ? 1 : 0);
    if (!heading || heading.length > 90) continue;
    marks.push({ at: at, title: heading });
    if (match.index === CHAPTER_RE.lastIndex) CHAPTER_RE.lastIndex += 1;
  }
  if (marks.length < 2) return chunkPlain(source);
  const chapters = [];
  for (let i = 0; i < marks.length; i++) {
    const end = i + 1 < marks.length ? marks[i + 1].at : source.length;
    const body = source.slice(marks[i].at, end).trim();
    if (body.length < 40) continue;
    chapters.push({ title: marks[i].title, text: body });
  }
  return chapters.length >= 2 ? chapters : chunkPlain(source);
}

function chunkPlain(source) {
  if (source.length <= 9000) return [{ title: 'Whole book', text: source }];
  const parts = [];
  let cursor = 0;
  while (cursor < source.length) {
    let end = Math.min(source.length, cursor + PART_CHARS);
    if (end < source.length) {
      const breakAt = source.lastIndexOf('\n\n', end);
      if (breakAt > cursor + PART_CHARS * 0.5) end = breakAt;
    }
    const slice = source.slice(cursor, end).trim();
    if (slice) parts.push(slice);
    cursor = end;
  }
  return parts.map(function (text, index) {
    return { title: 'Part ' + (index + 1), text: text };
  });
}

function groupShortChapters(chapters) {
  const units = [];
  let buf = [];
  function sizeOf(list) {
    return list.reduce(function (sum, chapter) { return sum + chapter.text.length; }, 0);
  }
  function flush() {
    if (!buf.length) return;
    units.push(unitFrom(buf));
    buf = [];
  }
  chapters.forEach(function (chapter) {
    buf.push(chapter);
    if (sizeOf(buf) >= MIN_UNIT_CHARS || buf.length >= MAX_CHAPTERS_PER_UNIT) flush();
  });
  flush();
  if (units.length >= 2 && units[units.length - 1].text.length < MIN_UNIT_CHARS) {
    const last = units.pop();
    const prev = units[units.length - 1];
    prev.text = (prev.text + '\n\n' + last.text).slice(0, STORE_CHARS);
    prev.title = rangeTitle(prev.chapters.concat(last.chapters));
    prev.chapters = prev.chapters.concat(last.chapters);
    prev.charCount = prev.text.length;
  }
  return units;
}

function rangeTitle(chapters) {
  if (chapters.length === 1) return chapters[0].title;
  const first = chapterNumber(chapters[0].title);
  const last = chapterNumber(chapters[chapters.length - 1].title);
  if (first && last && last >= first) return 'Chapters ' + first + '–' + last;
  return chapters[0].title + ' – ' + chapters[chapters.length - 1].title;
}

function unitFrom(chapters) {
  const text = chapters.map(function (chapter) { return chapter.text; }).join('\n\n').slice(0, STORE_CHARS);
  return {
    title: rangeTitle(chapters),
    text: text,
    charCount: text.length,
    chapters: chapters.map(function (chapter) { return { title: chapter.title }; })
  };
}

function parseJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { /* keep looking */ }
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    try { return JSON.parse(fence[1].trim()); } catch (e) { /* keep looking */ }
  }
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)); } catch (e) { /* ignore */ }
  }
  return null;
}

function choiceLetter(value, choices) {
  const text = String(value || '').trim();
  const direct = text.match(/^([A-D])(?:\b|[).:\s-]|$)/i);
  if (direct && text.length <= 4) return direct[1].toUpperCase();
  const found = choices.findIndex(function (choice) {
    return choice.toLowerCase() === text.toLowerCase();
  });
  if (found >= 0) return 'ABCD'[found];
  if (direct) return direct[1].toUpperCase();
  return '';
}

function normalizeQuestions(raw) {
  const parsed = raw && Array.isArray(raw.questions) ? raw.questions : (Array.isArray(raw) ? raw : []);
  const buckets = { mc: [], short: [], long: [] };
  parsed.forEach(function (item) {
    if (!item || typeof item !== 'object') return;
    const kind = String(item.kind || item.type || '').toLowerCase();
    const prompt = clean(item.prompt || item.question, 700);
    if (!prompt) return;
    if (kind === 'mc' || kind === 'multiple' || kind === 'multiple_choice') {
      const choices = (Array.isArray(item.choices) ? item.choices : [])
        .map(function (choice) { return clean(choice, 220); })
        .filter(Boolean)
        .slice(0, 4);
      if (choices.length < 4) return;
      const letter = choiceLetter(item.answer || item.answerKey, choices);
      if (!letter) return;
      buckets.mc.push({ kind: 'mc', prompt: prompt, choices: choices, answerKey: letter, points: 1 });
      return;
    }
    const answer = clean(item.answer || item.modelAnswer || item.answerKey, 900);
    if (!answer) return;
    if (kind === 'long' || kind === 'critical' || kind === 'critical_thinking') {
      buckets.long.push({ kind: 'long', prompt: prompt, choices: [], answerKey: answer, points: 4 });
      return;
    }
    if (kind === 'short' || kind === 'short_answer') {
      buckets.short.push({ kind: 'short', prompt: prompt, choices: [], answerKey: answer, points: 2 });
    }
  });
  if (buckets.mc.length < 4 || buckets.short.length < 2 || buckets.long.length < 1) {
    throw new Error('Claude did not return 4 multiple choice, 2 short answer, and 1 long answer. Try this chapter again.');
  }
  return buckets.mc.slice(0, 4).concat(buckets.short.slice(0, 2), buckets.long.slice(0, 1));
}

async function extractPdfText(buffer) {
  const pdfParse = require('pdf-parse');
  const data = await pdfParse(buffer);
  return String((data && data.text) || '').replace(/\r\n/g, '\n').trim();
}

function splitNoteFor(chapters, units) {
  const plain = chapters.length && /^Part \d+$|^Whole book$/.test(chapters[0].title);
  if (plain && chapters.length > 1) {
    return 'No chapter headings were found, so the book was split into parts of a few pages each.';
  }
  if (plain) return 'No chapter headings were found, so this book is one set.';
  if (units.length < chapters.length) return 'Short chapters were grouped so each set has enough to read.';
  return '';
}

async function uploadBook(opts) {
  const db = requireDb();
  const persona = personaOf(opts.persona);
  const buffer = opts.buffer;
  if (!buffer || !buffer.length) throw new Error('Upload a PDF.');
  let text = '';
  try {
    text = await extractPdfText(buffer);
  } catch (error) {
    throw new Error('Could not read that PDF. Use a normal PDF, not a scan or a locked file.');
  }
  if (text.length < 400) throw new Error('That PDF has almost no text. A scanned book needs real text.');
  if (text.length > MAX_SOURCE_CHARS) text = text.slice(0, MAX_SOURCE_CHARS);
  const chapters = splitIntoChapters(text);
  const units = groupShortChapters(chapters);
  if (!units.length) throw new Error('Could not find anything to turn into questions.');
  if (units.length > 80) {
    throw new Error('This book split into too many parts (' + units.length + '). Upload a shorter book or one section.');
  }
  const fileName = clean(opts.fileName, 180) || 'book.pdf';
  const title = clean(opts.title, 160) || fileName.replace(/\.pdf$/i, '') || 'Book';
  const bookId = newId('BH');
  const book = {
    id: bookId,
    teacher_persona: persona,
    title: title,
    file_name: fileName,
    char_count: text.length,
    split_note: splitNoteFor(chapters, units),
    extracted_text: text
  };
  const { error } = await db.from('book_homework_books').insert(book);
  if (error) throw new Error(missingTable(error) || 'Could not save the book.');
  const rows = units.map(function (unit, index) {
    return {
      id: newId('BU'),
      book_id: bookId,
      sort_order: index + 1,
      title: unit.title,
      excerpt: unit.text,
      char_count: unit.charCount,
      question_status: 'pending',
      question_error: ''
    };
  });
  const inserted = await db.from('book_homework_units').insert(rows);
  if (inserted.error) throw new Error(inserted.error.message || 'Could not save the chapters.');
  return {
    id: bookId,
    title: title,
    fileName: fileName,
    splitNote: book.split_note,
    units: rows.map(mapUnit)
  };
}

function mapUnit(row) {
  return {
    id: row.id,
    bookId: row.book_id,
    order: row.sort_order,
    title: row.title,
    charCount: row.char_count,
    questionStatus: row.question_status,
    questionError: row.question_error || ''
  };
}

function mapQuestion(row, withKey) {
  const question = {
    id: row.id,
    unitId: row.unit_id,
    order: row.sort_order,
    kind: row.kind,
    prompt: row.prompt,
    choices: Array.isArray(row.choices) ? row.choices : [],
    points: row.points
  };
  if (withKey) question.answerKey = row.answer_key;
  return question;
}

async function listBooks(persona) {
  const db = requireDb();
  const { data, error } = await db
    .from('book_homework_books')
    .select('id, title, file_name, split_note, created_at, book_homework_units(id, question_status)')
    .eq('teacher_persona', personaOf(persona))
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message || 'Could not load books.');
  return (data || []).map(function (row) {
    const units = row.book_homework_units || [];
    return {
      id: row.id,
      title: row.title,
      fileName: row.file_name,
      splitNote: row.split_note || '',
      createdAt: row.created_at,
      unitCount: units.length,
      readyCount: units.filter(function (unit) { return unit.question_status === 'ready'; }).length
    };
  });
}

async function getBook(bookId, persona) {
  const db = requireDb();
  const book = await loadBook(db, bookId, persona);
  const units = await loadUnits(db, book.id);
  const { data, error } = await db
    .from('book_homework_questions')
    .select('id, unit_id, sort_order, kind, prompt, choices, answer_key, points')
    .eq('book_id', book.id)
    .order('sort_order', { ascending: true });
  if (error) throw new Error(error.message || 'Could not load questions.');
  const byUnit = {};
  (data || []).forEach(function (row) {
    if (!byUnit[row.unit_id]) byUnit[row.unit_id] = [];
    byUnit[row.unit_id].push(mapQuestion(row, true));
  });
  return {
    id: book.id,
    title: book.title,
    fileName: book.file_name,
    splitNote: book.split_note || '',
    units: units.map(function (unit) {
      return Object.assign(mapUnit(unit), { questions: byUnit[unit.id] || [] });
    })
  };
}

async function loadBook(db, bookId, persona) {
  const { data, error } = await db
    .from('book_homework_books')
    .select('id, teacher_persona, title, file_name, split_note')
    .eq('id', clean(bookId, 80))
    .maybeSingle();
  if (error) throw new Error(error.message || 'Could not load that book.');
  if (!data || data.teacher_persona !== personaOf(persona)) throw new Error('That book is not on this page.');
  return data;
}

async function loadUnits(db, bookId) {
  const { data, error } = await db
    .from('book_homework_units')
    .select('id, book_id, sort_order, title, char_count, question_status, question_error')
    .eq('book_id', bookId)
    .order('sort_order', { ascending: true });
  if (error) throw new Error(error.message || 'Could not load chapters.');
  return data || [];
}

async function deleteBook(bookId, persona) {
  const db = requireDb();
  await loadBook(db, bookId, persona);
  const { error } = await db.from('book_homework_books').delete().eq('id', clean(bookId, 80));
  if (error) throw new Error(error.message || 'Could not delete that book.');
  return { ok: true };
}

function questionPrompt(title, passage) {
  return (
    'Write reading comprehension questions for English learners (about ages 10–15) about this part of a book.\n' +
    'Section: ' + title + '\n\n' +
    'PASSAGE:\n' + passage + '\n\n' +
    'Rules:\n' +
    '- Use only facts a student can find in this passage.\n' +
    '- Write 4 multiple choice questions. Each has exactly 4 choices. One choice is clearly best.\n' +
    '- Write 2 short answer questions a student can answer in one or two sentences.\n' +
    '- Write 1 long critical-thinking question that still has to be supported by the passage.\n' +
    '- Vocabulary should match the passage. Do not ask about other chapters.\n' +
    'Return only JSON:\n' +
    '{"questions":[{"kind":"mc","prompt":"...","choices":["...","...","...","..."],"answer":"A"},' +
    '{"kind":"short","prompt":"...","answer":"model answer"},' +
    '{"kind":"long","prompt":"...","answer":"what a strong answer includes"}]}'
  );
}

async function generateUnitQuestions(unitId, persona) {
  const db = requireDb();
  if (!isClaudeConfigured()) throw new Error('Claude is not configured on the server.');
  const { data: unit, error } = await db
    .from('book_homework_units')
    .select('id, book_id, title, excerpt')
    .eq('id', clean(unitId, 80))
    .maybeSingle();
  if (error) throw new Error(error.message || 'Could not load that chapter.');
  if (!unit) throw new Error('That chapter was not found.');
  await loadBook(db, unit.book_id, persona);
  const assigned = await db
    .from('book_homework_assignments')
    .select('id')
    .eq('unit_id', unit.id)
    .limit(1);
  if (assigned.error) throw new Error(assigned.error.message || 'Could not check assignments.');
  if (assigned.data && assigned.data.length) {
    throw new Error('Students already have this chapter, so the questions stay as they are.');
  }
  const passage = String(unit.excerpt || '').slice(0, PROMPT_CHARS);
  if (passage.length < 200) throw new Error('That chapter is too short to write questions.');
  const result = await askClaude(questionPrompt(unit.title, passage), [], Object.assign({}, teacherClaudeOptions(), {
    maxOutputTokens: 2800,
    timeoutMs: 70000,
    temperature: 0.4,
    systemInstruction: 'You write reading questions for an English class. Return only the JSON object, with no markdown.'
  }));
  if (!result.ok) {
    await db.from('book_homework_units').update({
      question_status: 'failed',
      question_error: clean(result.error, 240)
    }).eq('id', unit.id);
    throw new Error(result.error || 'Claude could not write questions.');
  }
  let questions;
  try {
    questions = normalizeQuestions(parseJson(result.answer));
  } catch (parseError) {
    await db.from('book_homework_units').update({
      question_status: 'failed',
      question_error: clean(parseError.message, 240)
    }).eq('id', unit.id);
    throw parseError;
  }
  await db.from('book_homework_questions').delete().eq('unit_id', unit.id);
  const rows = questions.map(function (question, index) {
    return {
      id: newId('BQ'),
      unit_id: unit.id,
      book_id: unit.book_id,
      sort_order: index + 1,
      kind: question.kind,
      prompt: question.prompt,
      choices: question.choices,
      answer_key: question.answerKey,
      points: question.points
    };
  });
  const saved = await db.from('book_homework_questions').insert(rows);
  if (saved.error) throw new Error(saved.error.message || 'Could not save the questions.');
  await db.from('book_homework_units').update({
    question_status: 'ready',
    question_error: ''
  }).eq('id', unit.id);
  return { unitId: unit.id, questions: rows.map(function (row) { return mapQuestion(row, true); }) };
}

async function listClassStudents(classId) {
  const db = requireDb();
  const { data, error } = await db
    .from('students')
    .select('id, name, sort_order')
    .eq('class_id', clean(classId, 40))
    .eq('status', 'Enrolled')
    .order('sort_order', { ascending: true });
  if (error) throw new Error(error.message || 'Could not load students.');
  return (data || []).map(function (row) { return { id: row.id, name: row.name }; });
}

async function assignUnits(opts) {
  const db = requireDb();
  const persona = personaOf(opts.persona);
  const classId = clean(opts.classId, 40);
  const studentIds = uniqueIds(opts.studentIds);
  const unitIds = uniqueIds(opts.unitIds);
  if (!classId) throw new Error('Choose a class.');
  if (!studentIds.length) throw new Error('Choose at least one student.');
  if (!unitIds.length) throw new Error('Choose at least one chapter.');
  const students = await listClassStudents(classId);
  const allowed = {};
  students.forEach(function (student) { allowed[student.id] = true; });
  studentIds.forEach(function (id) {
    if (!allowed[id]) throw new Error('One of those students is not in that class.');
  });
  const { data: units, error } = await db
    .from('book_homework_units')
    .select('id, book_id, title, question_status')
    .in('id', unitIds);
  if (error) throw new Error(error.message || 'Could not load those chapters.');
  const byId = {};
  (units || []).forEach(function (unit) { byId[unit.id] = unit; });
  const bookIds = {};
  unitIds.forEach(function (id) {
    const unit = byId[id];
    if (!unit) throw new Error('A chapter could not be found.');
    if (unit.question_status !== 'ready') throw new Error(unit.title + ' does not have questions yet.');
    bookIds[unit.book_id] = true;
  });
  for (const bookId of Object.keys(bookIds)) {
    await loadBook(db, bookId, persona);
  }
  const { data: openRows, error: openError } = await db
    .from('book_homework_assignments')
    .select('unit_id, student_id')
    .eq('status', 'assigned')
    .in('unit_id', unitIds)
    .in('student_id', studentIds);
  if (openError) throw new Error(openError.message || 'Could not check current homework.');
  const open = {};
  (openRows || []).forEach(function (row) { open[row.unit_id + '|' + row.student_id] = true; });
  const created = [];
  for (let u = 0; u < unitIds.length; u++) {
    for (let s = 0; s < studentIds.length; s++) {
      const key = unitIds[u] + '|' + studentIds[s];
      if (open[key]) continue;
      created.push({
        id: newId('BA'),
        book_id: byId[unitIds[u]].book_id,
        unit_id: unitIds[u],
        student_id: studentIds[s],
        class_id: classId,
        teacher_persona: persona,
        status: 'assigned',
        score: 0,
        max_score: 0
      });
    }
  }
  if (created.length) {
    const inserted = await db.from('book_homework_assignments').insert(created);
    if (inserted.error) throw new Error(inserted.error.message || 'Could not assign the homework.');
  }
  return { created: created.length, skipped: unitIds.length * studentIds.length - created.length };
}

function uniqueIds(value) {
  const list = Array.isArray(value) ? value : [];
  const seen = {};
  return list.map(function (id) { return clean(id, 80); }).filter(function (id) {
    if (!id || seen[id]) return false;
    seen[id] = true;
    return true;
  }).slice(0, 200);
}

async function listResults(bookId, persona) {
  const db = requireDb();
  const book = await loadBook(db, bookId, persona);
  const { data, error } = await db
    .from('book_homework_assignments')
    .select('id, unit_id, student_id, class_id, status, score, max_score, assigned_at, graded_at, teacher_closed_at')
    .eq('book_id', book.id)
    .order('assigned_at', { ascending: false });
  if (error) throw new Error(error.message || 'Could not load results.');
  const rows = data || [];
  const studentIds = uniqueIds(rows.map(function (row) { return row.student_id; }));
  const unitIds = uniqueIds(rows.map(function (row) { return row.unit_id; }));
  const names = {};
  const titles = {};
  const orders = {};
  if (studentIds.length) {
    const students = await db.from('students').select('id, name').in('id', studentIds);
    (students.data || []).forEach(function (student) { names[student.id] = student.name; });
  }
  if (unitIds.length) {
    const units = await db.from('book_homework_units').select('id, title, sort_order').in('id', unitIds);
    (units.data || []).forEach(function (unit) {
      titles[unit.id] = unit.title;
      orders[unit.id] = Number(unit.sort_order) || 0;
    });
  }
  return {
    bookId: book.id,
    assignments: rows.map(function (row) {
      return {
        id: row.id,
        unitId: row.unit_id,
        unitTitle: titles[row.unit_id] || 'Chapter',
        unitOrder: orders[row.unit_id] || 0,
        studentId: row.student_id,
        studentName: names[row.student_id] || 'Student',
        classId: row.class_id,
        status: row.status,
        closed: !!row.teacher_closed_at,
        score: Number(row.score) || 0,
        maxScore: Number(row.max_score) || 0,
        assignedAt: row.assigned_at,
        gradedAt: row.graded_at
      };
    })
  };
}


function roundTenth(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

function summarizeAssignments(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const units = {};
  const students = {};
  list.forEach(function (row) {
    const unitId = row.unitId;
    if (!units[unitId]) {
      units[unitId] = {
        unitId: unitId,
        unitTitle: row.unitTitle || 'Chapter',
        unitOrder: Number(row.unitOrder) || 0,
        assigned: 0,
        graded: 0,
        waiting: 0,
        score: 0,
        maxScore: 0
      };
    }
    const unit = units[unitId];
    unit.assigned += 1;
    const studentId = row.studentId;
    if (!students[studentId]) {
      students[studentId] = {
        studentId: studentId,
        studentName: row.studentName || 'Student',
        classId: row.classId || '',
        assigned: 0,
        graded: 0,
        waiting: 0,
        score: 0,
        maxScore: 0
      };
    }
    const student = students[studentId];
    student.assigned += 1;
    if (row.status === 'graded') {
      unit.graded += 1;
      student.graded += 1;
      unit.score += Number(row.score) || 0;
      unit.maxScore += Number(row.maxScore) || 0;
      student.score += Number(row.score) || 0;
      student.maxScore += Number(row.maxScore) || 0;
    } else {
      unit.waiting += 1;
      student.waiting += 1;
    }
  });
  const unitList = Object.keys(units).map(function (id) {
    const unit = units[id];
    unit.score = roundTenth(unit.score);
    unit.maxScore = roundTenth(unit.maxScore);
    return unit;
  });
  unitList.sort(function (a, b) {
    if (a.unitOrder !== b.unitOrder) return a.unitOrder - b.unitOrder;
    return String(a.unitTitle).localeCompare(String(b.unitTitle));
  });
  const studentList = Object.keys(students).map(function (id) {
    const student = students[id];
    student.score = roundTenth(student.score);
    student.maxScore = roundTenth(student.maxScore);
    return student;
  });
  studentList.sort(function (a, b) {
    return String(a.studentName).localeCompare(String(b.studentName));
  });
  const graded = list.filter(function (row) { return row.status === 'graded'; }).length;
  return {
    assigned: list.length,
    graded: graded,
    waiting: list.length - graded,
    units: unitList,
    students: studentList
  };
}

async function progressForBook(bookId, persona, classId) {
  const results = await listResults(bookId, persona);
  const wantClass = clean(classId, 40);
  const rows = wantClass
    ? results.assignments.filter(function (row) { return row.classId === wantClass; })
    : results.assignments.slice();
  const summary = summarizeAssignments(rows);
  return {
    bookId: results.bookId,
    classId: wantClass,
    otherClassCount: results.assignments.length - rows.length,
    assigned: summary.assigned,
    graded: summary.graded,
    waiting: summary.waiting,
    units: summary.units,
    students: summary.students
  };
}

async function cancelAssignments(persona, assignmentIds) {
  const db = requireDb();
  const ids = uniqueIds(assignmentIds);
  if (!ids.length) throw new Error('Choose homework to cancel.');
  const { data, error } = await db
    .from('book_homework_assignments')
    .select('id, book_id, status')
    .in('id', ids);
  if (error) throw new Error(error.message || 'Could not load that homework.');
  const rows = data || [];
  if (rows.length !== ids.length) throw new Error('Some of that homework was already removed. Receive results and try again.');
  const bookIds = {};
  rows.forEach(function (row) { bookIds[row.book_id] = true; });
  const books = Object.keys(bookIds);
  for (let i = 0; i < books.length; i++) {
    await loadBook(db, books[i], persona);
  }
  const removed = await db.from('book_homework_assignments').delete().in('id', ids);
  if (removed.error) throw new Error(removed.error.message || 'Could not cancel that homework.');
  return {
    cancelled: rows.length,
    gradedRemoved: rows.filter(function (row) { return row.status === 'graded'; }).length
  };
}

async function closeAssignments(persona, assignmentIds) {
  const db = requireDb();
  const who = personaOf(persona);
  const ids = uniqueIds(assignmentIds);
  if (!ids.length) throw new Error('Choose homework the student already submitted.');
  const { data, error } = await db
    .from('book_homework_assignments')
    .select('id, status, teacher_persona, teacher_closed_at')
    .in('id', ids);
  if (error) throw new Error(error.message || 'Could not close that homework.');
  const open = (data || []).filter(function (row) {
    return row.teacher_persona === who && row.status === 'graded' && !row.teacher_closed_at;
  });
  if (!open.length) throw new Error('That student has not submitted yet.');
  const updated = await db.from('book_homework_assignments').update({
    teacher_closed_at: new Date().toISOString()
  }).in('id', open.map(function (row) { return row.id; }));
  if (updated.error) throw new Error(updated.error.message || 'Could not hide that banner.');
  return { closed: open.length };
}

async function getAssignmentForTeacher(assignmentId, persona) {
  const db = requireDb();
  const assignment = await loadAssignment(db, assignmentId);
  await loadBook(db, assignment.book_id, persona);
  return assignmentDetail(db, assignment, true);
}

async function listForStudent(studentId) {
  const db = requireDb();
  const { data, error } = await db
    .from('book_homework_assignments')
    .select('id, book_id, unit_id, status, score, max_score, assigned_at, graded_at, teacher_closed_at')
    .eq('student_id', clean(studentId, 80))
    .order('assigned_at', { ascending: false });
  if (error) throw new Error(error.message || 'Could not load extra homework.');
  const rows = data || [];
  const bookIds = uniqueIds(rows.map(function (row) { return row.book_id; }));
  const unitIds = uniqueIds(rows.map(function (row) { return row.unit_id; }));
  const books = {};
  const units = {};
  if (bookIds.length) {
    const found = await db.from('book_homework_books').select('id, title').in('id', bookIds);
    (found.data || []).forEach(function (book) { books[book.id] = book.title; });
  }
  if (unitIds.length) {
    const found = await db.from('book_homework_units').select('id, title').in('id', unitIds);
    (found.data || []).forEach(function (unit) { units[unit.id] = unit.title; });
  }
  return rows.map(function (row) {
    return {
      id: row.id,
      bookTitle: books[row.book_id] || 'Book',
      unitTitle: units[row.unit_id] || 'Chapter',
      status: row.status,
      closed: !!row.teacher_closed_at,
      score: Number(row.score) || 0,
      maxScore: Number(row.max_score) || 0,
      assignedAt: row.assigned_at,
      gradedAt: row.graded_at
    };
  });
}

async function getAssignmentForStudent(assignmentId, studentId) {
  const db = requireDb();
  const assignment = await loadAssignment(db, assignmentId);
  if (assignment.student_id !== clean(studentId, 80)) throw new Error('That homework is not yours.');
  return assignmentDetail(db, assignment, assignment.status === 'graded');
}

async function loadAssignment(db, assignmentId) {
  const { data, error } = await db
    .from('book_homework_assignments')
    .select('id, book_id, unit_id, student_id, class_id, teacher_persona, status, score, max_score, graded_at, teacher_closed_at')
    .eq('id', clean(assignmentId, 80))
    .maybeSingle();
  if (error) throw new Error(error.message || 'Could not load that homework.');
  if (!data) throw new Error('That homework was not found.');
  return data;
}

async function assignmentDetail(db, assignment, withKey) {
  const unit = await db.from('book_homework_units').select('id, title').eq('id', assignment.unit_id).maybeSingle();
  const book = await db.from('book_homework_books').select('id, title').eq('id', assignment.book_id).maybeSingle();
  const questions = await db
    .from('book_homework_questions')
    .select('id, unit_id, sort_order, kind, prompt, choices, answer_key, points')
    .eq('unit_id', assignment.unit_id)
    .order('sort_order', { ascending: true });
  if (questions.error) throw new Error(questions.error.message || 'Could not load questions.');
  const answers = await db
    .from('book_homework_answers')
    .select('question_id, response, score, max_score, feedback')
    .eq('assignment_id', assignment.id);
  const byQuestion = {};
  (answers.data || []).forEach(function (answer) { byQuestion[answer.question_id] = answer; });
  return {
    id: assignment.id,
    status: assignment.status,
    closed: !!assignment.teacher_closed_at,
    score: Number(assignment.score) || 0,
    maxScore: Number(assignment.max_score) || 0,
    bookTitle: book.data ? book.data.title : 'Book',
    unitTitle: unit.data ? unit.data.title : 'Chapter',
    questions: (questions.data || []).map(function (row) {
      const question = mapQuestion(row, withKey);
      const answer = byQuestion[row.id];
      if (answer) {
        question.response = answer.response;
        question.score = Number(answer.score) || 0;
        question.feedback = answer.feedback || '';
      }
      return question;
    })
  };
}

function scoreChoice(question, response) {
  const letter = choiceLetter(response, question.choices || []);
  const correct = letter && letter === String(question.answer_key || '').toUpperCase();
  return {
    score: correct ? Number(question.points) || 1 : 0,
    maxScore: Number(question.points) || 1,
    feedback: correct ? 'Correct.' : ('The best answer is ' + question.answer_key + '.')
  };
}

async function gradeWritten(excerpt, items) {
  if (!items.length) return {};
  if (!isClaudeConfigured()) throw new Error('Claude is not configured, so written answers cannot be graded yet.');
  const payload = items.map(function (item) {
    return {
      id: item.question.id,
      kind: item.question.kind,
      max: item.question.points,
      prompt: item.question.prompt,
      modelAnswer: item.question.answer_key,
      studentAnswer: item.response
    };
  });
  const prompt = (
    'Grade these reading answers from an English learner. Be fair. Meaning matters more than perfect spelling or grammar.\n' +
    'Give full points when the idea matches the model answer. Give partial points when part of it is right. Give 0 when it misses the passage.\n' +
    'Passage excerpt:\n' + String(excerpt || '').slice(0, 5000) + '\n\n' +
    'Answers:\n' + JSON.stringify(payload) + '\n\n' +
    'Return only JSON: {"items":[{"id":"...","score":0,"feedback":"one short sentence the student can read"}]}'
  );
  const result = await askClaude(prompt, [], Object.assign({}, teacherClaudeOptions(), {
    maxOutputTokens: 1400,
    timeoutMs: 60000,
    temperature: 0.2,
    systemInstruction: 'You grade reading homework. Return only JSON.'
  }));
  if (!result.ok) throw new Error(result.error || 'Claude could not grade the written answers.');
  const parsed = parseJson(result.answer);
  const list = parsed && Array.isArray(parsed.items) ? parsed.items : [];
  const out = {};
  list.forEach(function (item) {
    if (!item || !item.id) return;
    out[String(item.id)] = {
      score: Number(item.score),
      feedback: clean(item.feedback, 280)
    };
  });
  items.forEach(function (item) {
    const got = out[item.question.id];
    const max = Number(item.question.points) || 0;
    if (!got || !Number.isFinite(got.score)) {
      throw new Error('Claude did not grade every written answer. Submit once more.');
    }
    got.score = Math.max(0, Math.min(max, Math.round(got.score * 2) / 2));
    if (!got.feedback) got.feedback = got.score >= max ? 'Nice work.' : 'Look back at the chapter and try to add the missing idea.';
    out[item.question.id] = got;
  });
  return out;
}

async function submitAssignment(assignmentId, studentId, responses) {
  const db = requireDb();
  const assignment = await loadAssignment(db, assignmentId);
  if (assignment.student_id !== clean(studentId, 80)) throw new Error('That homework is not yours.');
  if (assignment.teacher_closed_at) throw new Error('Mr. Park already finished checking this.');
  if (assignment.status === 'graded') {
    const cleared = await db.from('book_homework_answers').delete().eq('assignment_id', assignment.id);
    if (cleared.error) throw new Error(cleared.error.message || 'Could not replace the old answers.');
  }
  const questions = await db
    .from('book_homework_questions')
    .select('id, kind, prompt, choices, answer_key, points')
    .eq('unit_id', assignment.unit_id)
    .order('sort_order', { ascending: true });
  if (questions.error) throw new Error(questions.error.message || 'Could not load questions.');
  const list = questions.data || [];
  if (!list.length) throw new Error('This chapter has no questions yet.');
  const given = {};
  (Array.isArray(responses) ? responses : []).forEach(function (item) {
    if (!item) return;
    given[clean(item.questionId, 80)] = clean(item.response, 2000);
  });
  list.forEach(function (question) {
    if (!given[question.id]) throw new Error('Answer every question before submitting.');
  });
  const unit = await db.from('book_homework_units').select('excerpt').eq('id', assignment.unit_id).maybeSingle();
  const written = [];
  const graded = [];
  list.forEach(function (question) {
    if (question.kind === 'mc') {
      const score = scoreChoice(question, given[question.id]);
      graded.push({ question: question, response: given[question.id], score: score.score, maxScore: score.maxScore, feedback: score.feedback });
    } else {
      written.push({ question: question, response: given[question.id] });
    }
  });
  const writtenScores = await gradeWritten(unit.data && unit.data.excerpt, written);
  written.forEach(function (item) {
    const score = writtenScores[item.question.id];
    graded.push({
      question: item.question,
      response: item.response,
      score: score.score,
      maxScore: Number(item.question.points) || 0,
      feedback: score.feedback
    });
  });
  const rows = graded.map(function (item) {
    return {
      id: newId('BW'),
      assignment_id: assignment.id,
      question_id: item.question.id,
      response: item.response,
      score: item.score,
      max_score: item.maxScore,
      feedback: item.feedback
    };
  });
  const saved = await db.from('book_homework_answers').insert(rows);
  if (saved.error) throw new Error(saved.error.message || 'Could not save your answers.');
  const total = rows.reduce(function (sum, row) { return sum + Number(row.score); }, 0);
  const max = rows.reduce(function (sum, row) { return sum + Number(row.max_score); }, 0);
  const updated = await db.from('book_homework_assignments').update({
    status: 'graded',
    score: total,
    max_score: max,
    graded_at: new Date().toISOString()
  }).eq('id', assignment.id).is('teacher_closed_at', null);
  if (updated.error) {
    await db.from('book_homework_answers').delete().eq('assignment_id', assignment.id);
    throw new Error(updated.error.message || 'Could not save the score.');
  }
  const result = await getAssignmentForStudent(assignment.id, studentId);
  try {
    const { notifyTeacherHomeworkSubmit } = require('./homeworkNotify');
    let classLabel = assignment.class_id || '';
    try {
      const cls = await db.from('classes').select('name').eq('id', assignment.class_id).maybeSingle();
      if (cls.data && cls.data.name) classLabel = cls.data.name;
    } catch (_) { /* ignore */ }
    let studentName = assignment.student_id;
    try {
      const st = await db.from('students').select('name').eq('id', assignment.student_id).maybeSingle();
      if (st.data && st.data.name) studentName = st.data.name;
    } catch (_) { /* ignore */ }
    let hwTitle = '';
    try {
      const unit = await db.from('book_homework_units').select('title, book_id').eq('id', assignment.unit_id).maybeSingle();
      if (unit.data) {
        hwTitle = unit.data.title || '';
        if (unit.data.book_id) {
          const book = await db.from('book_homework_books').select('title').eq('id', unit.data.book_id).maybeSingle();
          if (book.data && book.data.title) {
            hwTitle = book.data.title + (hwTitle ? ' · ' + hwTitle : '');
          }
        }
      }
    } catch (_) { /* ignore */ }
    await notifyTeacherHomeworkSubmit({
      kind: 'Novel Homework',
      studentName: studentName,
      classLabel: classLabel,
      title: hwTitle,
      score: total,
      maxScore: max
    });
  } catch (e) {
    console.warn('[book-hw] teacher notify', e.message || e);
  }
  return result;
}

module.exports = {
  splitIntoChapters,
  groupShortChapters,
  normalizeQuestions,
  uploadBook,
  listBooks,
  getBook,
  deleteBook,
  generateUnitQuestions,
  listClassStudents,
  assignUnits,
  listResults,
  summarizeAssignments,
  progressForBook,
  cancelAssignments,
  closeAssignments,
  getAssignmentForTeacher,
  listForStudent,
  getAssignmentForStudent,
  submitAssignment
};
