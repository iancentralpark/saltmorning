/**
 * CER homework for strong elementary readers.
 * One paragraph, one comprehension question, then Claim, Evidence, and Reasoning.
 * Claim answers the question. Evidence is a sentence from the paragraph.
 * Reasoning says what that sentence lets the student infer or expect.
 * Claude writes the set and grades the three parts. The teacher can change a score.
 */
const { getSupabase, isSupabaseEnabled } = require('./supabaseClient');
const { askClaude, isClaudeConfigured, teacherClaudeOptions } = require('./claudeService');

const MIN_ITEMS = 1;
const MAX_ITEMS = 6;
const MIN_WORDS = 60;
const MAX_WORDS = 180;

function missingTable(error) {
  const msg = error && error.message ? error.message : '';
  if (/cer_homework_|schema cache|does not exist/i.test(msg)) {
    return 'CER homework storage is not installed in the database yet.';
  }
  return msg;
}

function requireDb() {
  if (!isSupabaseEnabled()) throw new Error('CER homework needs the class database.');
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

function wordCount(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

function squash(text) {
  return String(text || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function evidenceInPassage(passage, evidence) {
  const quote = squash(evidence);
  if (quote.split(' ').length < 6) return false;
  return squash(passage).includes(quote);
}

function clampScore(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(2, n));
}

function clampCount(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 3;
  return Math.max(MIN_ITEMS, Math.min(MAX_ITEMS, n));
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

function itemFromRaw(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const passage = clean(raw.passage, 1600);
  const prompt = clean(raw.prompt || raw.question, 300);
  const claim = clean(raw.claim || raw.keyClaim, 400);
  const evidence = clean(raw.evidence || raw.keyEvidence, 400);
  const reasoning = clean(raw.reasoning || raw.keyReasoning, 500);
  const words = wordCount(passage);
  if (words < MIN_WORDS || words > MAX_WORDS) return null;
  if (prompt.length < 8 || !claim || !evidence || !reasoning) return null;
  if (!evidenceInPassage(passage, evidence)) return null;
  return { passage: passage, prompt: prompt, claim: claim, evidence: evidence, reasoning: reasoning };
}

function normalizeGenerated(raw, count) {
  const list = raw && Array.isArray(raw.items) ? raw.items : (Array.isArray(raw) ? raw : []);
  const out = [];
  list.forEach(function (item) {
    const next = itemFromRaw(item);
    if (next) out.push(next);
  });
  return out.slice(0, clampCount(count));
}

function partGrade(part) {
  const body = part && typeof part === 'object' ? part : {};
  return {
    score: clampScore(body.score),
    feedback: clean(body.feedback, 240)
  };
}

function applyGrades(items, parsed) {
  const list = parsed && Array.isArray(parsed.items) ? parsed.items : [];
  const byId = {};
  list.forEach(function (item) {
    if (!item || !item.id) return;
    byId[String(item.id)] = item;
  });
  return items.map(function (item) {
    const got = byId[item.id];
    if (!got) throw new Error('Claude did not grade every answer. Submit once more.');
    const claim = partGrade(got.claim);
    const evidence = partGrade(got.evidence);
    const reasoning = partGrade(got.reasoning);
    if (!claim.feedback) claim.feedback = claim.score === 2 ? 'That answers the question.' : 'Look again at what the question asks.';
    if (!evidence.feedback) evidence.feedback = evidence.score === 2 ? 'That sentence is in the passage.' : 'Copy a sentence from the passage that shows your claim.';
    if (!reasoning.feedback) reasoning.feedback = reasoning.score === 2 ? 'That is a fair inference.' : 'Say something new the passage lets you figure out.';
    return {
      itemId: item.id,
      claimScore: claim.score,
      evidenceScore: evidence.score,
      reasoningScore: reasoning.score,
      claimFeedback: claim.feedback,
      evidenceFeedback: evidence.feedback,
      reasoningFeedback: reasoning.feedback
    };
  });
}

function generatePrompt(count, topic) {
  const focus = topic
    ? 'The topic is: ' + topic + '. Stay on that topic.'
    : 'Choose a concrete story or a short informational scene. Vary the subject.';
  return (
    'Write ' + count + ' reading items for strong elementary students (Star Reading about 7 to 10).\n' +
    focus + '\n' +
    'Each item is one paragraph of 90 to 140 words, then one comprehension question.\n' +
    'Claim is the direct answer to that question.\n' +
    'Evidence is one sentence copied exactly from the paragraph.\n' +
    'Reasoning is something a reader can infer, figure out, or predict from that sentence. It must not merely repeat the claim.\n' +
    'The question must have an answer a student can find in the paragraph. Do not ask for a feeling that the paragraph never supports.\n' +
    'Return only JSON:\n' +
    '{"items":[{"passage":"...","prompt":"...","claim":"...","evidence":"...","reasoning":"..."}]}'
  );
}

function gradePrompt(items) {
  const payload = items.map(function (item) {
    return {
      id: item.id,
      passage: item.passage,
      prompt: item.prompt,
      guide: { claim: item.keyClaim, evidence: item.keyEvidence, reasoning: item.keyReasoning },
      student: { claim: item.claim, evidence: item.evidence, reasoning: item.reasoning }
    };
  });
  return (
    'Grade CER answers from strong elementary English students. Meaning matters more than spelling.\n' +
    'Each part is 0, 1, or 2.\n' +
    'Claim: 2 if it answers the question, 1 if it is only partly right, 0 if it misses the question. Another wording can still be a 2.\n' +
    'Evidence: 2 if the words are in the passage and support the claim, 1 if they are in the passage but barely help, 0 if they are not in the passage.\n' +
    'Reasoning: 2 if it infers or predicts something new that the passage supports, 1 if it mostly repeats the claim, 0 if it contradicts the passage.\n' +
    'The guide is one good answer, not the only answer.\n' +
    'Feedback is one short sentence a child can read.\n' +
    JSON.stringify(payload) + '\n' +
    'Return only JSON: {"items":[{"id":"...","claim":{"score":2,"feedback":"..."},"evidence":{"score":2,"feedback":"..."},"reasoning":{"score":2,"feedback":"..."}}]}'
  );
}

function mapItem(row, withKey) {
  const item = {
    id: row.id,
    sortOrder: row.sort_order,
    passage: row.passage,
    prompt: row.prompt
  };
  if (withKey) {
    item.claim = row.key_claim;
    item.evidence = row.key_evidence;
    item.reasoning = row.key_reasoning;
  }
  return item;
}

function rowFromItem(setId, item, index) {
  return {
    id: newId('CEI'),
    set_id: setId,
    sort_order: index + 1,
    passage: item.passage,
    prompt: item.prompt,
    key_claim: item.claim,
    key_evidence: item.evidence,
    key_reasoning: item.reasoning
  };
}

async function classRecord(db, classId) {
  const { data, error } = await db.from('classes').select('id, name').eq('id', classId).maybeSingle();
  if (error) throw new Error(missingTable(error) || 'Could not load that class.');
  if (!data) throw new Error('That class was not found.');
  return data;
}

async function loadSet(db, setId, persona) {
  const { data, error } = await db
    .from('cer_homework_sets')
    .select('id, teacher_persona, class_id, title, topic, status, created_at, assigned_at')
    .eq('id', clean(setId, 80))
    .maybeSingle();
  if (error) throw new Error(missingTable(error) || 'Could not load that homework.');
  if (!data || data.teacher_persona !== personaOf(persona)) throw new Error('That homework was not found.');
  return data;
}

async function loadItems(db, setId) {
  const { data, error } = await db
    .from('cer_homework_items')
    .select('id, set_id, sort_order, passage, prompt, key_claim, key_evidence, key_reasoning')
    .eq('set_id', setId)
    .order('sort_order', { ascending: true });
  if (error) throw new Error(error.message || 'Could not load the passages.');
  return data || [];
}

async function askForItems(count, topic, avoid) {
  if (!isClaudeConfigured()) throw new Error('Claude is not configured on the server.');
  const extra = avoid ? '\nDo not reuse this passage:\n' + clean(avoid, 400) : '';
  const result = await askClaude(generatePrompt(count, topic) + extra, [], Object.assign({}, teacherClaudeOptions(), {
    maxOutputTokens: count > 1 ? 5000 : 1400,
    timeoutMs: 90000,
    temperature: 0.7,
    systemInstruction: 'You write short reading passages and CER answer keys. Return only JSON.'
  }));
  if (!result.ok) throw new Error(result.error || 'Claude could not write the passages.');
  return normalizeGenerated(parseJson(result.answer), count);
}

async function generateDraft(opts) {
  const db = requireDb();
  const persona = personaOf(opts.persona);
  const classId = clean(opts.classId, 40);
  const count = clampCount(opts.count);
  const topic = clean(opts.topic, 80);
  if (!classId) throw new Error('Choose a class.');
  const cls = await classRecord(db, classId);
  let items = await askForItems(count, topic, '');
  if (items.length < count) items = await askForItems(count, topic, '');
  if (items.length < count) {
    throw new Error('Claude did not return ' + count + ' usable passages. Try again.');
  }
  const date = new Date().toLocaleDateString('en-US', { timeZone: 'Asia/Seoul', month: 'short', day: 'numeric' });
  const setId = newId('CER');
  const title = 'CER · ' + (topic || cls.name || 'Reading') + ' · ' + date;
  const inserted = await db.from('cer_homework_sets').insert({
    id: setId,
    teacher_persona: persona,
    class_id: classId,
    title: title,
    topic: topic,
    status: 'draft'
  });
  if (inserted.error) throw new Error(missingTable(inserted.error) || 'Could not save the homework.');
  const rows = items.map(function (item, index) { return rowFromItem(setId, item, index); });
  const saved = await db.from('cer_homework_items').insert(rows);
  if (saved.error) {
    await db.from('cer_homework_sets').delete().eq('id', setId);
    throw new Error(saved.error.message || 'Could not save the passages.');
  }
  return getSet(setId, persona);
}

async function regenerateItem(setId, itemId, persona) {
  const db = requireDb();
  const set = await loadSet(db, setId, persona);
  if (set.status !== 'draft') throw new Error('This homework is already assigned, so the passage stays as it is.');
  const items = await loadItems(db, set.id);
  const current = items.find(function (item) { return item.id === clean(itemId, 80); });
  if (!current) throw new Error('That passage was not found.');
  const next = await askForItems(1, set.topic, current.passage);
  if (!next.length) throw new Error('Claude did not write a usable passage. Try again.');
  const item = next[0];
  const updated = await db.from('cer_homework_items').update({
    passage: item.passage,
    prompt: item.prompt,
    key_claim: item.claim,
    key_evidence: item.evidence,
    key_reasoning: item.reasoning
  }).eq('id', current.id);
  if (updated.error) throw new Error(updated.error.message || 'Could not replace that passage.');
  return getSet(set.id, persona);
}

async function updateItem(setId, itemId, persona, body) {
  const db = requireDb();
  const set = await loadSet(db, setId, persona);
  if (set.status !== 'draft') throw new Error('This homework is already assigned, so the passage stays as it is.');
  const items = await loadItems(db, set.id);
  const current = items.find(function (item) { return item.id === clean(itemId, 80); });
  if (!current) throw new Error('That passage was not found.');
  const source = body || {};
  const next = itemFromRaw({
    passage: source.passage != null ? source.passage : current.passage,
    prompt: source.prompt != null ? source.prompt : current.prompt,
    claim: source.claim != null ? source.claim : current.key_claim,
    evidence: source.evidence != null ? source.evidence : current.key_evidence,
    reasoning: source.reasoning != null ? source.reasoning : current.key_reasoning
  });
  if (!next) throw new Error('Keep one paragraph, a question, and evidence that is copied from the paragraph.');
  const updated = await db.from('cer_homework_items').update({
    passage: next.passage,
    prompt: next.prompt,
    key_claim: next.claim,
    key_evidence: next.evidence,
    key_reasoning: next.reasoning
  }).eq('id', current.id);
  if (updated.error) throw new Error(updated.error.message || 'Could not save that passage.');
  return getSet(set.id, persona);
}

async function listClassStudents(db, classId) {
  const { data, error } = await db
    .from('students')
    .select('id, name, sort_order')
    .eq('class_id', classId)
    .eq('status', 'Enrolled')
    .order('sort_order', { ascending: true });
  if (error) throw new Error(error.message || 'Could not load students.');
  return data || [];
}

async function assignSet(setId, persona) {
  const db = requireDb();
  const who = personaOf(persona);
  const set = await loadSet(db, setId, who);
  if (set.status === 'assigned') throw new Error('This homework is already assigned.');
  const items = await loadItems(db, set.id);
  if (!items.length) throw new Error('Write the passages before assigning.');
  const students = await listClassStudents(db, set.class_id);
  if (!students.length) throw new Error('That class has no students.');
  const maxScore = items.length * 6;
  const now = new Date().toISOString();
  const rows = students.map(function (student) {
    return {
      id: newId('CES'),
      set_id: set.id,
      student_id: student.id,
      class_id: set.class_id,
      teacher_persona: who,
      status: 'assigned',
      score: 0,
      max_score: maxScore,
      assigned_at: now
    };
  });
  const inserted = await db.from('cer_homework_submissions').insert(rows);
  if (inserted.error) throw new Error(inserted.error.message || 'Could not assign the homework.');
  const marked = await db.from('cer_homework_sets').update({
    status: 'assigned',
    assigned_at: now
  }).eq('id', set.id);
  if (marked.error) throw new Error(marked.error.message || 'Could not mark the homework assigned.');
  return getSet(set.id, who);
}

async function listSets(persona) {
  const db = requireDb();
  const who = personaOf(persona);
  const { data, error } = await db
    .from('cer_homework_sets')
    .select('id, class_id, title, topic, status, created_at, assigned_at')
    .eq('teacher_persona', who)
    .order('created_at', { ascending: false })
    .limit(30);
  if (error) throw new Error(missingTable(error) || 'Could not load CER homework.');
  const classIds = Array.from(new Set((data || []).map(function (row) { return row.class_id; })));
  const names = {};
  if (classIds.length) {
    const classes = await db.from('classes').select('id, name').in('id', classIds);
    (classes.data || []).forEach(function (row) { names[row.id] = row.name; });
  }
  return (data || []).map(function (row) {
    return {
      id: row.id,
      classId: row.class_id,
      className: names[row.class_id] || row.class_id,
      title: row.title,
      topic: row.topic,
      status: row.status,
      createdAt: row.created_at,
      assignedAt: row.assigned_at
    };
  });
}

async function getSet(setId, persona) {
  const db = requireDb();
  const set = await loadSet(db, setId, persona);
  const items = await loadItems(db, set.id);
  const cls = await db.from('classes').select('id, name').eq('id', set.class_id).maybeSingle();
  return {
    id: set.id,
    classId: set.class_id,
    className: cls.data ? cls.data.name : set.class_id,
    title: set.title,
    topic: set.topic,
    status: set.status,
    createdAt: set.created_at,
    assignedAt: set.assigned_at,
    maxScore: items.length * 6,
    items: items.map(function (row) { return mapItem(row, true); })
  };
}

async function progressForSet(setId, persona) {
  const db = requireDb();
  const set = await loadSet(db, setId, persona);
  const { data, error } = await db
    .from('cer_homework_submissions')
    .select('id, student_id, status, score, max_score, graded_at, teacher_closed_at')
    .eq('set_id', set.id);
  if (error) throw new Error(error.message || 'Could not load progress.');
  const ids = (data || []).map(function (row) { return row.student_id; });
  const names = {};
  if (ids.length) {
    const students = await db.from('students').select('id, name').in('id', ids);
    (students.data || []).forEach(function (row) { names[row.id] = row.name; });
  }
  const students = (data || []).map(function (row) {
    return {
      submissionId: row.id,
      studentId: row.student_id,
      name: names[row.student_id] || row.student_id,
      status: row.status,
      score: Number(row.score) || 0,
      maxScore: Number(row.max_score) || 0,
      gradedAt: row.graded_at,
      closed: !!row.teacher_closed_at
    };
  }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
  const submitted = students.filter(function (row) { return row.status === 'graded'; }).length;
  return {
    setId: set.id,
    title: set.title,
    status: set.status,
    submitted: submitted,
    waiting: students.length - submitted,
    students: students
  };
}

async function answersFor(db, submissionId) {
  const { data, error } = await db
    .from('cer_homework_answers')
    .select('item_id, claim, evidence, reasoning, claim_score, evidence_score, reasoning_score, claim_feedback, evidence_feedback, reasoning_feedback')
    .eq('submission_id', submissionId);
  if (error) throw new Error(error.message || 'Could not load answers.');
  const byItem = {};
  (data || []).forEach(function (row) { byItem[row.item_id] = row; });
  return byItem;
}

async function submissionView(db, submission, withKey) {
  const set = await db.from('cer_homework_sets').select('id, title, class_id').eq('id', submission.set_id).maybeSingle();
  const items = await loadItems(db, submission.set_id);
  const answers = submission.status === 'graded' ? await answersFor(db, submission.id) : {};
  return {
    id: submission.id,
    setId: submission.set_id,
    title: set.data ? set.data.title : 'CER Homework',
    status: submission.status,
    closed: !!submission.teacher_closed_at,
    score: Number(submission.score) || 0,
    maxScore: Number(submission.max_score) || items.length * 6,
    items: items.map(function (row) {
      const item = mapItem(row, withKey);
      const answer = answers[row.id];
      if (answer) {
        item.response = {
          claim: answer.claim,
          evidence: answer.evidence,
          reasoning: answer.reasoning
        };
        item.scores = {
          claim: answer.claim_score,
          evidence: answer.evidence_score,
          reasoning: answer.reasoning_score
        };
        item.feedback = {
          claim: answer.claim_feedback,
          evidence: answer.evidence_feedback,
          reasoning: answer.reasoning_feedback
        };
      }
      return item;
    })
  };
}

async function loadSubmission(db, submissionId) {
  const { data, error } = await db
    .from('cer_homework_submissions')
    .select('id, set_id, student_id, class_id, teacher_persona, status, score, max_score, graded_at, teacher_closed_at')
    .eq('id', clean(submissionId, 80))
    .maybeSingle();
  if (error) throw new Error(missingTable(error) || 'Could not load that homework.');
  if (!data) throw new Error('That homework was not found.');
  return data;
}

async function getSubmissionForTeacher(submissionId, persona) {
  const db = requireDb();
  const submission = await loadSubmission(db, submissionId);
  if (submission.teacher_persona !== personaOf(persona)) throw new Error('That homework was not found.');
  const student = await db.from('students').select('id, name').eq('id', submission.student_id).maybeSingle();
  const view = await submissionView(db, submission, true);
  view.studentName = student.data ? student.data.name : submission.student_id;
  return view;
}

async function recomputeScore(db, submissionId) {
  const answers = await db
    .from('cer_homework_answers')
    .select('claim_score, evidence_score, reasoning_score')
    .eq('submission_id', submissionId);
  if (answers.error) throw new Error(answers.error.message || 'Could not total the score.');
  const score = (answers.data || []).reduce(function (sum, row) {
    return sum + Number(row.claim_score) + Number(row.evidence_score) + Number(row.reasoning_score);
  }, 0);
  const updated = await db.from('cer_homework_submissions').update({ score: score }).eq('id', submissionId);
  if (updated.error) throw new Error(updated.error.message || 'Could not save the score.');
  return score;
}

async function overrideScores(submissionId, persona, body) {
  const db = requireDb();
  const submission = await loadSubmission(db, submissionId);
  if (submission.teacher_persona !== personaOf(persona)) throw new Error('That homework was not found.');
  if (submission.status !== 'graded') throw new Error('That student has not submitted yet.');
  const itemId = clean(body && body.itemId, 80);
  if (!itemId) throw new Error('Choose an answer to rescore.');
  const updated = await db.from('cer_homework_answers').update({
    claim_score: clampScore(body.claimScore),
    evidence_score: clampScore(body.evidenceScore),
    reasoning_score: clampScore(body.reasoningScore)
  }).eq('submission_id', submission.id).eq('item_id', itemId);
  if (updated.error) throw new Error(updated.error.message || 'Could not change that score.');
  await recomputeScore(db, submission.id);
  return getSubmissionForTeacher(submission.id, persona);
}

async function closeSubmissions(persona, submissionIds) {
  const db = requireDb();
  const who = personaOf(persona);
  const ids = Array.from(new Set((Array.isArray(submissionIds) ? submissionIds : []).map(function (id) {
    return clean(id, 80);
  }).filter(Boolean)));
  if (!ids.length) throw new Error('Choose homework the student already submitted.');
  const { data, error } = await db
    .from('cer_homework_submissions')
    .select('id, status, teacher_persona, teacher_closed_at')
    .in('id', ids);
  if (error) throw new Error(error.message || 'Could not close that homework.');
  const open = (data || []).filter(function (row) {
    return row.teacher_persona === who && row.status === 'graded' && !row.teacher_closed_at;
  });
  if (!open.length) throw new Error('That student has not submitted yet.');
  const updated = await db.from('cer_homework_submissions').update({
    teacher_closed_at: new Date().toISOString()
  }).in('id', open.map(function (row) { return row.id; }));
  if (updated.error) throw new Error(updated.error.message || 'Could not hide that banner.');
  return { closed: open.length };
}

async function deleteSet(setId, persona) {
  const db = requireDb();
  const set = await loadSet(db, setId, persona);
  const removed = await db.from('cer_homework_sets').delete().eq('id', set.id);
  if (removed.error) throw new Error(removed.error.message || 'Could not delete that homework.');
  return { ok: true, id: set.id };
}

async function listForStudent(studentId) {
  const db = requireDb();
  const { data, error } = await db
    .from('cer_homework_submissions')
    .select('id, set_id, status, score, max_score, assigned_at, teacher_closed_at')
    .eq('student_id', clean(studentId, 80))
    .order('assigned_at', { ascending: false })
    .limit(20);
  if (error) throw new Error(missingTable(error) || 'Could not load CER homework.');
  const setIds = Array.from(new Set((data || []).map(function (row) { return row.set_id; })));
  const titles = {};
  if (setIds.length) {
    const sets = await db.from('cer_homework_sets').select('id, title').in('id', setIds);
    (sets.data || []).forEach(function (row) { titles[row.id] = row.title; });
  }
  return (data || []).map(function (row) {
    return {
      id: row.id,
      title: titles[row.set_id] || 'CER Homework',
      status: row.status,
      closed: !!row.teacher_closed_at,
      score: Number(row.score) || 0,
      maxScore: Number(row.max_score) || 0
    };
  });
}

async function getForStudent(submissionId, studentId) {
  const db = requireDb();
  const submission = await loadSubmission(db, submissionId);
  if (submission.student_id !== clean(studentId, 80)) throw new Error('That homework is not yours.');
  return submissionView(db, submission, false);
}

async function gradeAnswers(items) {
  if (!isClaudeConfigured()) throw new Error('Claude is not configured, so this homework cannot be graded yet.');
  const result = await askClaude(gradePrompt(items), [], Object.assign({}, teacherClaudeOptions(), {
    maxOutputTokens: 1800,
    timeoutMs: 70000,
    temperature: 0.2,
    systemInstruction: 'You grade CER homework. Return only JSON.'
  }));
  if (!result.ok) throw new Error(result.error || 'Claude could not grade the answers.');
  return applyGrades(items, parseJson(result.answer));
}

async function submitForStudent(submissionId, studentId, responses) {
  const db = requireDb();
  const submission = await loadSubmission(db, submissionId);
  if (submission.student_id !== clean(studentId, 80)) throw new Error('That homework is not yours.');
  if (submission.teacher_closed_at) throw new Error('Mr. Park already finished checking this.');
  if (submission.status === 'graded') {
    const cleared = await db.from('cer_homework_answers').delete().eq('submission_id', submission.id);
    if (cleared.error) throw new Error(cleared.error.message || 'Could not replace the old answers.');
  }
  const items = await loadItems(db, submission.set_id);
  const given = {};
  (Array.isArray(responses) ? responses : []).forEach(function (row) {
    if (!row || !row.itemId) return;
    given[String(row.itemId)] = {
      claim: clean(row.claim, 800),
      evidence: clean(row.evidence, 800),
      reasoning: clean(row.reasoning, 800)
    };
  });
  const gradingItems = items.map(function (item) {
    const answer = given[item.id] || { claim: '', evidence: '', reasoning: '' };
    if (!answer.claim || !answer.evidence || !answer.reasoning) {
      throw new Error('Write Claim, Evidence, and Reasoning for every passage.');
    }
    return {
      id: item.id,
      passage: item.passage,
      prompt: item.prompt,
      keyClaim: item.key_claim,
      keyEvidence: item.key_evidence,
      keyReasoning: item.key_reasoning,
      claim: answer.claim,
      evidence: answer.evidence,
      reasoning: answer.reasoning
    };
  });
  const grades = await gradeAnswers(gradingItems);
  const byId = {};
  grades.forEach(function (grade) { byId[grade.itemId] = grade; });
  const rows = gradingItems.map(function (item) {
    const grade = byId[item.id];
    return {
      id: newId('CEA'),
      submission_id: submission.id,
      item_id: item.id,
      claim: item.claim,
      evidence: item.evidence,
      reasoning: item.reasoning,
      claim_score: grade.claimScore,
      evidence_score: grade.evidenceScore,
      reasoning_score: grade.reasoningScore,
      claim_feedback: grade.claimFeedback,
      evidence_feedback: grade.evidenceFeedback,
      reasoning_feedback: grade.reasoningFeedback
    };
  });
  const saved = await db.from('cer_homework_answers').insert(rows);
  if (saved.error) throw new Error(saved.error.message || 'Could not save the answers.');
  const score = grades.reduce(function (sum, grade) {
    return sum + grade.claimScore + grade.evidenceScore + grade.reasoningScore;
  }, 0);
  const marked = await db.from('cer_homework_submissions').update({
    status: 'graded',
    score: score,
    max_score: items.length * 6,
    graded_at: new Date().toISOString()
  }).eq('id', submission.id).is('teacher_closed_at', null);
  if (marked.error) throw new Error(marked.error.message || 'Could not finish grading.');
  const result = await getForStudent(submission.id, studentId);
  try {
    const { notifyTeacherHomeworkSubmit } = require('./homeworkNotify');
    let classLabel = submission.class_id || '';
    try {
      const cls = await db.from('classes').select('name').eq('id', submission.class_id).maybeSingle();
      if (cls.data && cls.data.name) classLabel = cls.data.name;
    } catch (_) { /* ignore */ }
    let studentName = submission.student_id;
    try {
      const st = await db.from('students').select('name').eq('id', submission.student_id).maybeSingle();
      if (st.data && st.data.name) studentName = st.data.name;
    } catch (_) { /* ignore */ }
    let hwTitle = '';
    try {
      const set = await db.from('cer_homework_sets').select('title').eq('id', submission.set_id).maybeSingle();
      if (set.data && set.data.title) hwTitle = set.data.title;
    } catch (_) { /* ignore */ }
    await notifyTeacherHomeworkSubmit({
      kind: 'CER',
      studentName: studentName,
      classLabel: classLabel,
      title: hwTitle,
      score: score,
      maxScore: items.length * 6
    });
  } catch (e) {
    console.warn('[cer] teacher notify', e.message || e);
  }
  return result;
}

module.exports = {
  MIN_ITEMS,
  MAX_ITEMS,
  wordCount,
  evidenceInPassage,
  clampScore,
  clampCount,
  parseJson,
  normalizeGenerated,
  applyGrades,
  generateDraft,
  regenerateItem,
  updateItem,
  assignSet,
  listSets,
  getSet,
  progressForSet,
  getSubmissionForTeacher,
  overrideScores,
  closeSubmissions,
  deleteSet,
  listForStudent,
  getForStudent,
  submitForStudent
};
