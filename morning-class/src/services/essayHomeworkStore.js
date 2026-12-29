'use strict';

const fs = require('fs');
const path = require('path');
const { isOpsDbEnabled, query, table } = require('../db/pool');

const FILE_PATH = process.env.ESSAY_HOMEWORK_STORE
  || path.join(__dirname, '..', '..', '.data', 'essay-homework.json');

let schemaReady = false;
let fileCache = null;

function emptyFile() {
  return { assignments: {}, drafts: {}, comments: {}, reviews: {} };
}

function draftKey(homeworkId, studentId, draftNo) {
  return String(homeworkId) + ':' + String(studentId) + ':' + String(draftNo);
}

function reviewKey(homeworkId, studentId) {
  return String(homeworkId) + ':' + String(studentId);
}

function readFile() {
  if (fileCache) return fileCache;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE_PATH, 'utf8'));
    fileCache = {
      assignments: raw.assignments || {},
      drafts: raw.drafts || {},
      comments: raw.comments || {},
      reviews: raw.reviews || {}
    };
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[essay] store read failed', e.message);
    fileCache = emptyFile();
  }
  return fileCache;
}

function writeFile(next) {
  fileCache = next;
  fs.mkdirSync(path.dirname(FILE_PATH), { recursive: true });
  const tmp = FILE_PATH + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(next));
  fs.renameSync(tmp, FILE_PATH);
}

function resetForTests() {
  fileCache = emptyFile();
  schemaReady = false;
  try { fs.unlinkSync(FILE_PATH); } catch (_) { /* ignore */ }
}

async function ensureSchema() {
  if (schemaReady || !isOpsDbEnabled()) return;
  await query(
    'CREATE TABLE IF NOT EXISTS ' + table('essay_assignments') + ' (' +
      'homework_id TEXT PRIMARY KEY,' +
      'class_id TEXT NOT NULL,' +
      'prompt TEXT NOT NULL DEFAULT \'\',' +
      'writing_level TEXT NOT NULL DEFAULT \'elementary_upper\',' +
      'revision_required BOOLEAN NOT NULL DEFAULT TRUE,' +
      'created_at TIMESTAMPTZ NOT NULL DEFAULT now()' +
    ')'
  );
  await query(
    'CREATE TABLE IF NOT EXISTS ' + table('essay_drafts') + ' (' +
      'draft_id TEXT PRIMARY KEY,' +
      'homework_id TEXT NOT NULL,' +
      'student_id TEXT NOT NULL,' +
      'draft_no INTEGER NOT NULL,' +
      'body TEXT NOT NULL DEFAULT \'\',' +
      'word_count INTEGER NOT NULL DEFAULT 0,' +
      'status TEXT NOT NULL DEFAULT \'draft\',' +
      'submitted_at TIMESTAMPTZ,' +
      'updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),' +
      'UNIQUE (homework_id, student_id, draft_no)' +
    ')'
  );
  await query(
    'CREATE TABLE IF NOT EXISTS ' + table('essay_comments') + ' (' +
      'comment_id TEXT PRIMARY KEY,' +
      'homework_id TEXT NOT NULL,' +
      'student_id TEXT NOT NULL,' +
      'draft_no INTEGER NOT NULL,' +
      'category TEXT NOT NULL,' +
      'quote TEXT NOT NULL DEFAULT \'\',' +
      'start_offset INTEGER,' +
      'end_offset INTEGER,' +
      'hint TEXT NOT NULL,' +
      'teacher_note TEXT NOT NULL DEFAULT \'\',' +
      'error_code TEXT NOT NULL DEFAULT \'\',' +
      'status TEXT NOT NULL DEFAULT \'draft\',' +
      'source TEXT NOT NULL DEFAULT \'teacher\',' +
      'created_at TIMESTAMPTZ NOT NULL DEFAULT now()' +
    ')'
  );
  await query(
    'CREATE TABLE IF NOT EXISTS ' + table('essay_reviews') + ' (' +
      'homework_id TEXT NOT NULL,' +
      'student_id TEXT NOT NULL,' +
      'stage TEXT NOT NULL DEFAULT \'writing\',' +
      'encouragement TEXT NOT NULL DEFAULT \'\',' +
      'send_mode TEXT NOT NULL DEFAULT \'\',' +
      'current_draft_no INTEGER NOT NULL DEFAULT 1,' +
      'ai_status TEXT NOT NULL DEFAULT \'idle\',' +
      'updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),' +
      'PRIMARY KEY (homework_id, student_id)' +
    ')'
  );
  schemaReady = true;
}

function assignmentFromRow(row) {
  if (!row) return null;
  return {
    homeworkId: String(row.homework_id || row.homeworkId || ''),
    classId: String(row.class_id || row.classId || ''),
    prompt: String(row.prompt || ''),
    writingLevel: String(row.writing_level || row.writingLevel || 'elementary_upper'),
    revisionRequired: row.revision_required != null ? !!row.revision_required : row.revisionRequired !== false,
    createdAt: row.created_at || row.createdAt || ''
  };
}

function draftFromRow(row) {
  if (!row) return null;
  return {
    draftId: String(row.draft_id || row.draftId || ''),
    homeworkId: String(row.homework_id || row.homeworkId || ''),
    studentId: String(row.student_id || row.studentId || ''),
    draftNo: Number(row.draft_no || row.draftNo || 1),
    body: String(row.body || ''),
    wordCount: Number(row.word_count || row.wordCount || 0),
    status: String(row.status || 'draft'),
    submittedAt: row.submitted_at || row.submittedAt || '',
    updatedAt: row.updated_at || row.updatedAt || ''
  };
}

function commentFromRow(row) {
  if (!row) return null;
  return {
    commentId: String(row.comment_id || row.commentId || ''),
    homeworkId: String(row.homework_id || row.homeworkId || ''),
    studentId: String(row.student_id || row.studentId || ''),
    draftNo: Number(row.draft_no || row.draftNo || 1),
    category: String(row.category || 'grammar'),
    quote: String(row.quote || ''),
    start: row.start_offset != null ? Number(row.start_offset) : (row.start != null ? Number(row.start) : null),
    end: row.end_offset != null ? Number(row.end_offset) : (row.end != null ? Number(row.end) : null),
    hint: String(row.hint || ''),
    teacherNote: String(row.teacher_note || row.teacherNote || ''),
    errorCode: String(row.error_code || row.errorCode || ''),
    status: String(row.status || 'draft'),
    source: String(row.source || 'teacher'),
    createdAt: row.created_at || row.createdAt || ''
  };
}

function reviewFromRow(row) {
  if (!row) return null;
  return {
    homeworkId: String(row.homework_id || row.homeworkId || ''),
    studentId: String(row.student_id || row.studentId || ''),
    stage: String(row.stage || 'writing'),
    encouragement: String(row.encouragement || ''),
    sendMode: String(row.send_mode || row.sendMode || ''),
    currentDraftNo: Number(row.current_draft_no || row.currentDraftNo || 1),
    aiStatus: String(row.ai_status || row.aiStatus || 'idle'),
    updatedAt: row.updated_at || row.updatedAt || ''
  };
}

async function saveAssignment(assignment) {
  const row = {
    homeworkId: String(assignment.homeworkId),
    classId: String(assignment.classId),
    prompt: String(assignment.prompt || ''),
    writingLevel: String(assignment.writingLevel || 'elementary_upper'),
    revisionRequired: assignment.revisionRequired !== false,
    createdAt: assignment.createdAt || new Date().toISOString()
  };
  if (isOpsDbEnabled()) {
    await ensureSchema();
    await query(
      'INSERT INTO ' + table('essay_assignments') +
        ' (homework_id, class_id, prompt, writing_level, revision_required, created_at)' +
        ' VALUES ($1,$2,$3,$4,$5,$6)' +
        ' ON CONFLICT (homework_id) DO UPDATE SET prompt=EXCLUDED.prompt,' +
        ' writing_level=EXCLUDED.writing_level, revision_required=EXCLUDED.revision_required',
      [row.homeworkId, row.classId, row.prompt, row.writingLevel, row.revisionRequired, row.createdAt]
    );
    return row;
  }
  const data = readFile();
  data.assignments[row.homeworkId] = row;
  writeFile(data);
  return row;
}

async function getAssignment(homeworkId) {
  homeworkId = String(homeworkId || '');
  if (!homeworkId) return null;
  if (isOpsDbEnabled()) {
    await ensureSchema();
    const result = await query(
      'SELECT * FROM ' + table('essay_assignments') + ' WHERE homework_id=$1',
      [homeworkId]
    );
    return assignmentFromRow(result.rows[0]);
  }
  return assignmentFromRow(readFile().assignments[homeworkId]);
}

async function listAssignmentsByClass(classId) {
  classId = String(classId || '');
  if (isOpsDbEnabled()) {
    await ensureSchema();
    const result = await query(
      'SELECT * FROM ' + table('essay_assignments') + ' WHERE class_id=$1',
      [classId]
    );
    return result.rows.map(assignmentFromRow);
  }
  return Object.values(readFile().assignments)
    .filter((row) => String(row.classId) === classId)
    .map(assignmentFromRow);
}

async function saveDraft(draft) {
  const row = {
    draftId: String(draft.draftId),
    homeworkId: String(draft.homeworkId),
    studentId: String(draft.studentId),
    draftNo: Number(draft.draftNo || 1),
    body: String(draft.body || ''),
    wordCount: Number(draft.wordCount || 0),
    status: String(draft.status || 'draft'),
    submittedAt: draft.submittedAt || '',
    updatedAt: draft.updatedAt || new Date().toISOString()
  };
  if (isOpsDbEnabled()) {
    await ensureSchema();
    await query(
      'INSERT INTO ' + table('essay_drafts') +
        ' (draft_id, homework_id, student_id, draft_no, body, word_count, status, submitted_at, updated_at)' +
        ' VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)' +
        ' ON CONFLICT (homework_id, student_id, draft_no) DO UPDATE SET' +
        ' body=EXCLUDED.body, word_count=EXCLUDED.word_count, status=EXCLUDED.status,' +
        ' submitted_at=EXCLUDED.submitted_at, updated_at=EXCLUDED.updated_at',
      [
        row.draftId, row.homeworkId, row.studentId, row.draftNo, row.body, row.wordCount,
        row.status, row.submittedAt || null, row.updatedAt
      ]
    );
    return row;
  }
  const data = readFile();
  data.drafts[draftKey(row.homeworkId, row.studentId, row.draftNo)] = row;
  writeFile(data);
  return row;
}

async function getDraft(homeworkId, studentId, draftNo) {
  if (isOpsDbEnabled()) {
    await ensureSchema();
    const result = await query(
      'SELECT * FROM ' + table('essay_drafts') +
        ' WHERE homework_id=$1 AND student_id=$2 AND draft_no=$3',
      [String(homeworkId), String(studentId), Number(draftNo)]
    );
    return draftFromRow(result.rows[0]);
  }
  return draftFromRow(readFile().drafts[draftKey(homeworkId, studentId, draftNo)]);
}

async function listDrafts(homeworkId, studentId) {
  if (isOpsDbEnabled()) {
    await ensureSchema();
    const result = await query(
      'SELECT * FROM ' + table('essay_drafts') +
        ' WHERE homework_id=$1 AND student_id=$2 ORDER BY draft_no ASC',
      [String(homeworkId), String(studentId)]
    );
    return result.rows.map(draftFromRow);
  }
  return Object.values(readFile().drafts)
    .filter((row) => String(row.homeworkId) === String(homeworkId) && String(row.studentId) === String(studentId))
    .map(draftFromRow)
    .sort((a, b) => a.draftNo - b.draftNo);
}

async function listDraftsForHomework(homeworkId) {
  if (isOpsDbEnabled()) {
    await ensureSchema();
    const result = await query(
      'SELECT * FROM ' + table('essay_drafts') + ' WHERE homework_id=$1',
      [String(homeworkId)]
    );
    return result.rows.map(draftFromRow);
  }
  return Object.values(readFile().drafts)
    .filter((row) => String(row.homeworkId) === String(homeworkId))
    .map(draftFromRow);
}

async function saveComment(comment) {
  const row = {
    commentId: String(comment.commentId),
    homeworkId: String(comment.homeworkId),
    studentId: String(comment.studentId),
    draftNo: Number(comment.draftNo || 1),
    category: String(comment.category || 'grammar'),
    quote: String(comment.quote || ''),
    start: comment.start == null ? null : Number(comment.start),
    end: comment.end == null ? null : Number(comment.end),
    hint: String(comment.hint || ''),
    teacherNote: String(comment.teacherNote || ''),
    errorCode: String(comment.errorCode || ''),
    status: String(comment.status || 'draft'),
    source: String(comment.source || 'teacher'),
    createdAt: comment.createdAt || new Date().toISOString()
  };
  if (isOpsDbEnabled()) {
    await ensureSchema();
    await query(
      'INSERT INTO ' + table('essay_comments') +
        ' (comment_id, homework_id, student_id, draft_no, category, quote, start_offset, end_offset,' +
        ' hint, teacher_note, error_code, status, source, created_at)' +
        ' VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)' +
        ' ON CONFLICT (comment_id) DO UPDATE SET category=EXCLUDED.category, quote=EXCLUDED.quote,' +
        ' start_offset=EXCLUDED.start_offset, end_offset=EXCLUDED.end_offset, hint=EXCLUDED.hint,' +
        ' teacher_note=EXCLUDED.teacher_note, error_code=EXCLUDED.error_code, status=EXCLUDED.status',
      [
        row.commentId, row.homeworkId, row.studentId, row.draftNo, row.category, row.quote,
        row.start, row.end, row.hint, row.teacherNote, row.errorCode, row.status, row.source, row.createdAt
      ]
    );
    return row;
  }
  const data = readFile();
  data.comments[row.commentId] = row;
  writeFile(data);
  return row;
}

async function getComment(commentId) {
  if (isOpsDbEnabled()) {
    await ensureSchema();
    const result = await query(
      'SELECT * FROM ' + table('essay_comments') + ' WHERE comment_id=$1',
      [String(commentId)]
    );
    return commentFromRow(result.rows[0]);
  }
  return commentFromRow(readFile().comments[String(commentId)]);
}

async function listComments(homeworkId, studentId, draftNo) {
  if (isOpsDbEnabled()) {
    await ensureSchema();
    const params = [String(homeworkId), String(studentId)];
    let sql = 'SELECT * FROM ' + table('essay_comments') +
      ' WHERE homework_id=$1 AND student_id=$2';
    if (draftNo != null) {
      params.push(Number(draftNo));
      sql += ' AND draft_no=$3';
    }
    sql += ' ORDER BY created_at ASC';
    const result = await query(sql, params);
    return result.rows.map(commentFromRow);
  }
  return Object.values(readFile().comments)
    .filter((row) => String(row.homeworkId) === String(homeworkId) && String(row.studentId) === String(studentId))
    .filter((row) => draftNo == null || Number(row.draftNo) === Number(draftNo))
    .map(commentFromRow)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

async function saveReview(review) {
  const row = {
    homeworkId: String(review.homeworkId),
    studentId: String(review.studentId),
    stage: String(review.stage || 'writing'),
    encouragement: String(review.encouragement || ''),
    sendMode: String(review.sendMode || ''),
    currentDraftNo: Number(review.currentDraftNo || 1),
    aiStatus: String(review.aiStatus || 'idle'),
    updatedAt: review.updatedAt || new Date().toISOString()
  };
  if (isOpsDbEnabled()) {
    await ensureSchema();
    await query(
      'INSERT INTO ' + table('essay_reviews') +
        ' (homework_id, student_id, stage, encouragement, send_mode, current_draft_no, ai_status, updated_at)' +
        ' VALUES ($1,$2,$3,$4,$5,$6,$7,$8)' +
        ' ON CONFLICT (homework_id, student_id) DO UPDATE SET stage=EXCLUDED.stage,' +
        ' encouragement=EXCLUDED.encouragement, send_mode=EXCLUDED.send_mode,' +
        ' current_draft_no=EXCLUDED.current_draft_no, ai_status=EXCLUDED.ai_status,' +
        ' updated_at=EXCLUDED.updated_at',
      [
        row.homeworkId, row.studentId, row.stage, row.encouragement, row.sendMode,
        row.currentDraftNo, row.aiStatus, row.updatedAt
      ]
    );
    return row;
  }
  const data = readFile();
  data.reviews[reviewKey(row.homeworkId, row.studentId)] = row;
  writeFile(data);
  return row;
}

async function getReview(homeworkId, studentId) {
  if (isOpsDbEnabled()) {
    await ensureSchema();
    const result = await query(
      'SELECT * FROM ' + table('essay_reviews') + ' WHERE homework_id=$1 AND student_id=$2',
      [String(homeworkId), String(studentId)]
    );
    return reviewFromRow(result.rows[0]);
  }
  return reviewFromRow(readFile().reviews[reviewKey(homeworkId, studentId)]);
}

async function listReviews(homeworkId) {
  if (isOpsDbEnabled()) {
    await ensureSchema();
    const result = await query(
      'SELECT * FROM ' + table('essay_reviews') + ' WHERE homework_id=$1',
      [String(homeworkId)]
    );
    return result.rows.map(reviewFromRow);
  }
  return Object.values(readFile().reviews)
    .filter((row) => String(row.homeworkId) === String(homeworkId))
    .map(reviewFromRow);
}

async function deleteHomeworkData(homeworkId) {
  homeworkId = String(homeworkId || '');
  if (!homeworkId) return;
  if (isOpsDbEnabled()) {
    await ensureSchema();
    await query('DELETE FROM ' + table('essay_comments') + ' WHERE homework_id=$1', [homeworkId]);
    await query('DELETE FROM ' + table('essay_drafts') + ' WHERE homework_id=$1', [homeworkId]);
    await query('DELETE FROM ' + table('essay_reviews') + ' WHERE homework_id=$1', [homeworkId]);
    await query('DELETE FROM ' + table('essay_assignments') + ' WHERE homework_id=$1', [homeworkId]);
    return;
  }
  const data = readFile();
  delete data.assignments[homeworkId];
  Object.keys(data.drafts).forEach((key) => {
    if (key.indexOf(homeworkId + ':') === 0) delete data.drafts[key];
  });
  Object.keys(data.comments).forEach((key) => {
    if (String(data.comments[key].homeworkId) === homeworkId) delete data.comments[key];
  });
  Object.keys(data.reviews).forEach((key) => {
    if (key.indexOf(homeworkId + ':') === 0) delete data.reviews[key];
  });
  writeFile(data);
}

module.exports = {
  resetForTests,
  saveAssignment,
  getAssignment,
  listAssignmentsByClass,
  saveDraft,
  getDraft,
  listDrafts,
  listDraftsForHomework,
  saveComment,
  getComment,
  listComments,
  saveReview,
  getReview,
  listReviews,
  deleteHomeworkData
};
