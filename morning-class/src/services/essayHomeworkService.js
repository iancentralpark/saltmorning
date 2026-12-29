'use strict';

const crypto = require('crypto');
const store = require('./essayHomeworkStore');
const coach = require('./essayCoachService');
const { getClassRoster } = require('./teacherPortalService');

const LEVELS = ['elementary_basic', 'elementary_upper', 'middle_high'];
const STAGE1 = ['meaning', 'logic'];

function newId(prefix) {
  return prefix + '_' + crypto.randomBytes(6).toString('hex');
}

function httpError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode || 400;
  return err;
}

function normalizeLevel(value) {
  const level = String(value || '').trim();
  return LEVELS.includes(level) ? level : 'elementary_upper';
}

function isEssayType(assignmentType) {
  return String(assignmentType || '').trim().toLowerCase() === 'essay';
}

function publicComment(comment, { teacher }) {
  const out = {
    commentId: comment.commentId,
    category: comment.category,
    quote: comment.quote,
    start: comment.start,
    end: comment.end,
    hint: comment.hint,
    errorCode: teacher ? comment.errorCode : '',
    status: comment.status,
    source: comment.source,
    draftNo: comment.draftNo
  };
  if (teacher) out.teacherNote = comment.teacherNote;
  return out;
}

async function ensureReview(homeworkId, studentId) {
  let review = await store.getReview(homeworkId, studentId);
  if (review) return review;
  review = await store.saveReview({
    homeworkId,
    studentId,
    stage: 'writing',
    currentDraftNo: 1,
    aiStatus: 'idle'
  });
  return review;
}

async function ensureDraft(homeworkId, studentId, draftNo, seedBody) {
  let draft = await store.getDraft(homeworkId, studentId, draftNo);
  if (draft) return draft;
  draft = await store.saveDraft({
    draftId: newId('esd'),
    homeworkId,
    studentId,
    draftNo,
    body: seedBody || '',
    wordCount: coach.wordCount(seedBody || ''),
    status: 'draft'
  });
  return draft;
}

async function createAssignmentFromHomework(homeworkId, classId, payload) {
  const prompt = String(payload.prompt || payload.description || '').trim();
  if (!prompt) throw httpError('Essay prompt is required.');
  return store.saveAssignment({
    homeworkId,
    classId,
    prompt,
    writingLevel: normalizeLevel(payload.writingLevel),
    revisionRequired: payload.revisionRequired !== false && payload.revisionRequired !== 'false'
  });
}

async function updateAssignmentFromHomework(homeworkId, classId, payload) {
  const current = await store.getAssignment(homeworkId);
  if (!current) return null;
  if (String(current.classId) !== String(classId)) throw httpError('Essay assignment not found.', 404);
  return store.saveAssignment({
    ...current,
    prompt: payload.description != null || payload.prompt != null
      ? String(payload.prompt || payload.description || current.prompt).trim() || current.prompt
      : current.prompt,
    writingLevel: payload.writingLevel != null ? normalizeLevel(payload.writingLevel) : current.writingLevel
  });
}

async function deleteAssignment(homeworkId) {
  await store.deleteHomeworkData(homeworkId);
}

async function requireAssignment(homeworkId, classId) {
  const assignment = await store.getAssignment(homeworkId);
  if (!assignment) throw httpError('Essay assignment not found.', 404);
  if (classId && String(assignment.classId) !== String(classId)) {
    throw httpError('Essay assignment not found.', 404);
  }
  return assignment;
}

async function studentStatusMap(homeworkId) {
  const reviews = await store.listReviews(homeworkId);
  const map = {};
  reviews.forEach((review) => { map[review.studentId] = review; });
  return map;
}

function statusLabel(stage) {
  const labels = {
    writing: 'Writing',
    submitted: 'Submitted',
    feedback: 'Feedback ready',
    revising: 'Revising',
    resubmitted: 'Revision submitted',
    closed: 'Done'
  };
  return labels[stage] || 'Not started';
}

async function attachStudentHomework(studentId, homework) {
  const pending = [];
  const completed = [];
  async function decorate(entry) {
    if (!isEssayType(entry.assignmentType)) return entry;
    const assignment = await store.getAssignment(entry.homeworkId);
    const review = await store.getReview(entry.homeworkId, studentId);
    const stage = review ? review.stage : 'writing';
    return {
      ...entry,
      essay: true,
      writingLevel: assignment ? assignment.writingLevel : '',
      essayStage: stage,
      essayStatus: statusLabel(stage),
      essayHref: '/essay/write?homeworkId=' + encodeURIComponent(entry.homeworkId)
    };
  }
  for (const entry of homework.pending || []) pending.push(await decorate(entry));
  for (const entry of homework.completed || []) completed.push(await decorate(entry));
  const today = [];
  for (const entry of homework.today || []) today.push(await decorate(entry));
  return { ...homework, pending, completed, today };
}

async function attachClassHomework(classId, data) {
  const homeworks = [];
  for (const hw of data.homeworks || []) {
    if (!isEssayType(hw.assignmentType)) {
      homeworks.push(hw);
      continue;
    }
    const assignment = await store.getAssignment(hw.homeworkId);
    const reviews = await studentStatusMap(hw.homeworkId);
    const items = (hw.items || []).map((item) => {
      const completions = (item.completions || []).map((c) => {
        const review = reviews[c.studentId];
        const stage = review ? review.stage : 'writing';
        return {
          ...c,
          essayStage: stage,
          essayStatus: statusLabel(stage),
          submitted: ['submitted', 'feedback', 'revising', 'resubmitted', 'closed'].includes(stage)
        };
      });
      return {
        ...item,
        completions,
        submittedCount: completions.filter((c) => c.submitted).length
      };
    });
    homeworks.push({
      ...hw,
      essay: true,
      writingLevel: assignment ? assignment.writingLevel : 'elementary_upper',
      prompt: assignment ? assignment.prompt : hw.description,
      items
    });
  }
  return { ...data, homeworks };
}

async function getStudentWorkspace(studentId, classId, homeworkId) {
  const assignment = await requireAssignment(homeworkId, classId);
  const review = await ensureReview(homeworkId, studentId);
  const drafts = await store.listDrafts(homeworkId, studentId);
  const currentNo = review.currentDraftNo || 1;
  let current = drafts.find((d) => d.draftNo === currentNo);
  if (!current) {
    const previous = drafts.filter((d) => d.status === 'submitted').slice(-1)[0];
    current = await ensureDraft(homeworkId, studentId, currentNo, previous ? previous.body : '');
  }
  const submitted = drafts.filter((d) => d.status === 'submitted');
  const latestSubmitted = submitted.slice(-1)[0] || null;
  const commentDraftNo = latestSubmitted ? latestSubmitted.draftNo : currentNo;
  const commentsVisible = ['feedback', 'revising', 'resubmitted', 'closed'].includes(review.stage);
  let comments = [];
  if (commentsVisible) {
    const draftNos = submitted.map((d) => d.draftNo).reverse();
    if (!draftNos.length) draftNos.push(commentDraftNo);
    for (const draftNo of draftNos) {
      const sent = (await store.listComments(homeworkId, studentId, draftNo))
        .filter((c) => c.status === 'sent');
      if (sent.length) {
        comments = sent.map((c) => publicComment(c, { teacher: false }));
        break;
      }
    }
  }
  const revisionOpen = assignment.revisionRequired !== false;
  const canEdit = revisionOpen && (review.stage === 'writing' || review.stage === 'feedback' || review.stage === 'revising');
  const previousDraft = latestSubmitted && current && latestSubmitted.draftNo !== current.draftNo
    ? latestSubmitted
    : null;
  return {
    assignment: {
      homeworkId: assignment.homeworkId,
      prompt: assignment.prompt,
      writingLevel: assignment.writingLevel,
      revisionRequired: assignment.revisionRequired
    },
    review: {
      stage: review.stage,
      status: statusLabel(review.stage),
      encouragement: commentsVisible ? review.encouragement : '',
      currentDraftNo: currentNo,
      sendMode: review.sendMode
    },
    currentDraft: current,
    previousDraft,
    comments,
    canEdit: canEdit && current.status !== 'submitted',
    canSubmit: canEdit && current.status !== 'submitted'
  };
}

async function saveStudentDraft(studentId, classId, homeworkId, body) {
  const workspace = await getStudentWorkspace(studentId, classId, homeworkId);
  if (!workspace.canEdit) throw httpError('This draft is locked.');
  const text = String(body || '');
  if (text.length > 20000) throw httpError('Essay is too long.');
  const draft = await store.saveDraft({
    ...workspace.currentDraft,
    body: text,
    wordCount: coach.wordCount(text),
    status: 'draft',
    updatedAt: new Date().toISOString()
  });
  const review = await ensureReview(homeworkId, studentId);
  if (review.stage === 'feedback') {
    await store.saveReview({ ...review, stage: 'revising', updatedAt: new Date().toISOString() });
  }
  return { draft, wordCount: draft.wordCount };
}

async function generateForSubmission(homeworkId, studentId, draft) {
  const assignment = await store.getAssignment(homeworkId);
  const review = await ensureReview(homeworkId, studentId);
  if (process.env.ESSAY_SKIP_AI === '1') {
    await store.saveReview({ ...review, aiStatus: 'skipped', updatedAt: new Date().toISOString() });
    return;
  }
  await store.saveReview({ ...review, aiStatus: 'pending', updatedAt: new Date().toISOString() });
  try {
    const generated = await coach.generateCoachingComments({
      prompt: assignment.prompt,
      writingLevel: assignment.writingLevel,
      essayText: draft.body
    });
    const existing = await store.listComments(homeworkId, studentId, draft.draftNo);
    for (const comment of existing) {
      if (comment.source === 'ai' && comment.status === 'draft') {
        await store.saveComment({ ...comment, status: 'deleted' });
      }
    }
    for (const item of generated) {
      await store.saveComment({
        commentId: newId('esc'),
        homeworkId,
        studentId,
        draftNo: draft.draftNo,
        ...item,
        status: 'draft',
        source: 'ai'
      });
    }
    const latest = await store.getReview(homeworkId, studentId);
    await store.saveReview({ ...latest, aiStatus: 'ready', updatedAt: new Date().toISOString() });
  } catch (e) {
    console.warn('[essay] AI comments failed', e.message);
    const latest = await store.getReview(homeworkId, studentId);
    await store.saveReview({ ...latest, aiStatus: 'failed', updatedAt: new Date().toISOString() });
  }
}

async function submitStudentDraft(studentId, classId, homeworkId) {
  const workspace = await getStudentWorkspace(studentId, classId, homeworkId);
  if (!workspace.canSubmit) throw httpError('This draft cannot be submitted.');
  const body = String(workspace.currentDraft.body || '').trim();
  if (coach.wordCount(body) < 20) throw httpError('Write at least 20 words before submitting.');
  const draft = await store.saveDraft({
    ...workspace.currentDraft,
    body,
    wordCount: coach.wordCount(body),
    status: 'submitted',
    submittedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });
  const review = await ensureReview(homeworkId, studentId);
  const nextStage = draft.draftNo > 1 ? 'resubmitted' : 'submitted';
  await store.saveReview({
    ...review,
    stage: nextStage,
    currentDraftNo: draft.draftNo,
    aiStatus: 'pending',
    updatedAt: new Date().toISOString()
  });
  setImmediate(() => {
    generateForSubmission(homeworkId, studentId, draft).catch((e) => {
      console.warn('[essay] background generate failed', e.message);
    });
  });
  return getStudentWorkspace(studentId, classId, homeworkId);
}

async function listInbox(classId, homeworkId) {
  const assignment = await requireAssignment(homeworkId, classId);
  const roster = await getClassRoster(classId);
  const reviews = await studentStatusMap(homeworkId);
  const students = roster.map((student) => {
    const review = reviews[student.studentId];
    const stage = review ? review.stage : 'writing';
    return {
      studentId: student.studentId,
      name: student.name,
      stage,
      status: statusLabel(stage),
      aiStatus: review ? review.aiStatus : 'idle',
      currentDraftNo: review ? review.currentDraftNo : 1
    };
  });
  return { assignment, students };
}

async function getTeacherReview(classId, homeworkId, studentId) {
  const assignment = await requireAssignment(homeworkId, classId);
  const roster = await getClassRoster(classId);
  const student = roster.find((s) => String(s.studentId) === String(studentId));
  if (!student) throw httpError('Student is not in this class.', 404);
  const review = await ensureReview(homeworkId, studentId);
  const drafts = await store.listDrafts(homeworkId, studentId);
  const submitted = drafts.filter((d) => d.status === 'submitted');
  const focus = submitted.slice(-1)[0] || drafts.slice(-1)[0] || null;
  const comments = focus
    ? (await store.listComments(homeworkId, studentId, focus.draftNo))
      .filter((c) => c.status !== 'deleted')
      .map((c) => publicComment(c, { teacher: true }))
    : [];
  return {
    assignment,
    student: { studentId: student.studentId, name: student.name },
    review,
    drafts,
    focusDraft: focus,
    comments
  };
}

async function addTeacherComment(classId, homeworkId, studentId, payload) {
  const data = await getTeacherReview(classId, homeworkId, studentId);
  if (!data.focusDraft || data.focusDraft.status !== 'submitted') {
    throw httpError('Wait for the student to submit a draft.');
  }
  const hint = String(payload.hint || '').trim();
  if (!hint) throw httpError('Comment text is required.');
  const category = coach.CATEGORIES.includes(payload.category) ? payload.category : 'logic';
  const quote = String(payload.quote || '').trim();
  const loc = quote ? coach.locateQuote(data.focusDraft.body, quote) : null;
  if (quote && !loc) throw httpError('Highlight text was not found in the essay.');
  const comment = await store.saveComment({
    commentId: newId('esc'),
    homeworkId,
    studentId,
    draftNo: data.focusDraft.draftNo,
    category,
    quote,
    start: loc ? loc.start : null,
    end: loc ? loc.end : null,
    hint: hint.slice(0, 320),
    teacherNote: String(payload.teacherNote || '').trim().slice(0, 280),
    errorCode: String(payload.errorCode || '').trim().slice(0, 6),
    status: 'approved',
    source: 'teacher'
  });
  return publicComment(comment, { teacher: true });
}

async function updateTeacherComment(classId, homeworkId, studentId, commentId, payload) {
  await requireAssignment(homeworkId, classId);
  const comment = await store.getComment(commentId);
  if (!comment || comment.homeworkId !== homeworkId || comment.studentId !== studentId) {
    throw httpError('Comment not found.', 404);
  }
  const next = { ...comment };
  if (payload.hint != null) next.hint = String(payload.hint || '').trim().slice(0, 320);
  if (payload.teacherNote != null) next.teacherNote = String(payload.teacherNote || '').trim().slice(0, 280);
  if (payload.category && coach.CATEGORIES.includes(payload.category)) next.category = payload.category;
  if (payload.status) {
    const status = String(payload.status);
    if (!['draft', 'approved', 'hidden', 'deleted', 'sent'].includes(status)) {
      throw httpError('Invalid comment status.');
    }
    next.status = status;
  }
  if (!next.hint) throw httpError('Comment text is required.');
  return publicComment(await store.saveComment(next), { teacher: true });
}

async function generateTeacherComments(classId, homeworkId, studentId) {
  const data = await getTeacherReview(classId, homeworkId, studentId);
  if (!data.focusDraft || data.focusDraft.status !== 'submitted') {
    throw httpError('Wait for the student to submit a draft.');
  }
  await generateForSubmission(homeworkId, studentId, data.focusDraft);
  return getTeacherReview(classId, homeworkId, studentId);
}

async function sendFeedback(classId, homeworkId, studentId, payload) {
  const data = await getTeacherReview(classId, homeworkId, studentId);
  if (!data.focusDraft || data.focusDraft.status !== 'submitted') {
    throw httpError('Wait for the student to submit a draft.');
  }
  const mode = payload.mode === 'stage1' ? 'stage1' : (payload.mode === 'stage2' ? 'stage2' : 'all');
  const comments = await store.listComments(homeworkId, studentId, data.focusDraft.draftNo);
  let sentCount = 0;
  for (const comment of comments) {
    if (comment.status === 'deleted' || comment.status === 'hidden') continue;
    const inStage1 = STAGE1.includes(comment.category);
    const shouldSend = mode === 'all' || (mode === 'stage1' && inStage1) || (mode === 'stage2' && !inStage1);
    if (!shouldSend) continue;
    if (comment.status === 'approved' || comment.status === 'sent') {
      await store.saveComment({ ...comment, status: 'sent' });
      sentCount += 1;
    }
  }
  if (!sentCount) throw httpError('Approve or add at least one comment before sending.');
  const review = await ensureReview(homeworkId, studentId);
  const alreadyRevising = review.stage === 'feedback' || review.stage === 'revising';
  const nextDraftNo = data.assignment.revisionRequired === false || alreadyRevising
    ? review.currentDraftNo
    : data.focusDraft.draftNo + 1;
  await store.saveReview({
    ...review,
    stage: alreadyRevising ? review.stage : 'feedback',
    encouragement: String(payload.encouragement || review.encouragement || '').trim().slice(0, 240),
    sendMode: mode === 'stage2' ? 'all' : mode,
    currentDraftNo: nextDraftNo,
    updatedAt: new Date().toISOString()
  });
  if (data.assignment.revisionRequired !== false && !alreadyRevising) {
    await ensureDraft(homeworkId, studentId, data.focusDraft.draftNo + 1, data.focusDraft.body);
  }
  return getTeacherReview(classId, homeworkId, studentId);
}

async function closeReview(classId, homeworkId, studentId, itemId) {
  await requireAssignment(homeworkId, classId);
  const review = await ensureReview(homeworkId, studentId);
  await store.saveReview({
    ...review,
    stage: 'closed',
    updatedAt: new Date().toISOString()
  });
  const { getClassHomework, setHomeworkCompletion } = require('./homeworkService');
  let resolvedItemId = String(itemId || '').trim();
  if (!resolvedItemId) {
    const data = await getClassHomework(classId);
    const hw = (data.homeworks || []).find((row) => String(row.homeworkId) === String(homeworkId));
    resolvedItemId = hw && hw.items && hw.items[0] ? hw.items[0].itemId : '';
  }
  if (resolvedItemId) await setHomeworkCompletion(resolvedItemId, studentId, true, '');
  return getTeacherReview(classId, homeworkId, studentId);
}

module.exports = {
  LEVELS,
  isEssayType,
  statusLabel,
  createAssignmentFromHomework,
  updateAssignmentFromHomework,
  deleteAssignment,
  attachStudentHomework,
  attachClassHomework,
  getStudentWorkspace,
  saveStudentDraft,
  submitStudentDraft,
  listInbox,
  getTeacherReview,
  addTeacherComment,
  updateTeacherComment,
  generateTeacherComments,
  sendFeedback,
  closeReview
};
