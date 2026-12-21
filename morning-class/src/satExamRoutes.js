'use strict';

/** /api/sat-exam — the student's side of the SAT mock test (also used for teacher previews). */

const express = require('express');
const satExam = require('./services/sat/satExamService');
const satReview = require('./services/sat/satReviewService');
const satLearn = require('./services/sat/satLearningService');
const { requireRole } = require('./auth/tokenAuth');

const router = express.Router();

function fail(res, e, fallback) {
  const status = e && e.statusCode ? e.statusCode : 500;
  if (status >= 500) console.warn('[sat-exam]', e && e.message);
  res.status(status).json({ error: (e && e.statusCode && e.message) || fallback || '요청을 처리하지 못했습니다.' });
}

function who(req) {
  const s = req.session || {};
  if (s.role === 'student') {
    return { role: 'student', studentId: String(s.studentId || ''), classId: String(s.classId || ''), name: String(s.name || ''), key: String(s.studentId || '') };
  }
  return {
    role: 'staff',
    key: String(s.teacherId || s.adminId || s.userId || s.email || 'anon'),
    name: String(s.name || s.teacherName || '선생님')
  };
}

const anyone = requireRole('student', 'teacher', 'admin');

router.get('/my', requireRole('student'), async (req, res) => {
  try {
    res.json({ assignments: await satExam.myAssignments(who(req)) });
  } catch (e) { fail(res, e, '시험 목록을 불러오지 못했습니다.'); }
});

router.post('/assignments/:id/start', requireRole('student'), async (req, res) => {
  try {
    res.json(await satExam.startAssignment(req.params.id, who(req)));
  } catch (e) { fail(res, e, '시험을 시작하지 못했습니다.'); }
});

router.get('/sessions/:id', anyone, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await satExam.getSessionState(req.params.id, who(req)));
  } catch (e) { fail(res, e); }
});

router.post('/sessions/:id/start-step', anyone, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await satExam.startStep(req.params.id, who(req), (req.body || {}).step));
  } catch (e) { fail(res, e); }
});

router.post('/sessions/:id/save', anyone, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await satExam.saveAnswers(req.params.id, who(req), (req.body || {}).items));
  } catch (e) { fail(res, e); }
});

router.post('/sessions/:id/submit', anyone, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const b = req.body || {};
    res.json(await satExam.submitModule(req.params.id, who(req), b.items, b.step));
  } catch (e) { fail(res, e); }
});

router.get('/sessions/:id/assets/:assetId', anyone, async (req, res) => {
  try {
    const img = await satExam.assetForSession(req.params.id, req.params.assetId, who(req));
    res.set('Content-Type', img.mime || 'image/png');
    res.set('Cache-Control', 'private, max-age=3600');
    res.send(img.data);
  } catch (e) { fail(res, e); }
});

router.post('/drill/start', requireRole('student'), async (req, res) => {
  try {
    res.json(await satExam.startDrill(who(req), req.body || {}));
  } catch (e) { fail(res, e, '오답 드릴을 시작하지 못했습니다.'); }
});

router.get('/reports', requireRole('student'), async (req, res) => {
  try {
    const latest = await satLearn.latest(who(req).studentId);
    res.json({ report: latest ? {
      id: latest.id,
      studentId: latest.student_id,
      source: latest.source,
      createdAt: latest.created_at,
      payload: latest.payload
    } : null });
  } catch (e) { fail(res, e, '리포트를 불러오지 못했습니다.'); }
});

router.post('/reports', requireRole('student'), async (req, res) => {
  try {
    const user = who(req);
    const b = req.body || {};
    res.json(await satLearn.generateReport(user.studentId, {
      force: !!b.force,
      classId: user.classId || '',
      generatedBy: 'student:' + user.studentId,
      role: 'student',
      preset: b.preset,
      from: b.from,
      to: b.to
    }));
  } catch (e) { fail(res, e, '리포트를 만들지 못했습니다.'); }
});

router.post('/reports/:id/practice', requireRole('student'), async (req, res) => {
  try {
    res.json(await satLearn.startFromReport(who(req), req.params.id, req.body || {}));
  } catch (e) { fail(res, e, '추천 연습을 시작하지 못했습니다.'); }
});

router.get('/review', requireRole('student'), async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await satReview.list(who(req)));
  } catch (e) { fail(res, e, '복습 목록을 불러오지 못했습니다.'); }
});

router.get('/review/summary', requireRole('student'), async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await satReview.summary(who(req)));
  } catch (e) { fail(res, e); }
});

router.get('/review/notes/:id', requireRole('student'), async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await satReview.getNote(req.params.id, who(req)));
  } catch (e) { fail(res, e); }
});

router.post('/review/notes/:id/answer', requireRole('student'), async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await satReview.answer(req.params.id, who(req), (req.body || {}).answer));
  } catch (e) { fail(res, e); }
});

router.post('/review/notes/:id/next', requireRole('student'), async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await satReview.next(req.params.id, who(req)));
  } catch (e) { fail(res, e); }
});

router.get('/review/notes/:id/assets/:assetId', requireRole('student'), async (req, res) => {
  try {
    const img = await satReview.assetForNote(req.params.id, req.params.assetId, who(req));
    res.set('Content-Type', img.mime || 'image/png');
    res.set('Cache-Control', 'private, max-age=3600');
    res.send(img.data);
  } catch (e) { fail(res, e); }
});

module.exports = router;
