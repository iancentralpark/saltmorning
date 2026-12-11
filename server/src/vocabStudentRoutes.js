/**
 * Student Vocab + Reading Booster endpoints, shared by every host:
 *   /api/student/*  — Mr.Park student login (requireStudentAuth)
 *   /api/vocab/v1/* — guest schools via engine token + X-Vocab-Tenant (see vocabV1Routes)
 * Add new learner endpoints HERE so guest schools get them automatically.
 * Handlers read req.studentSession = { studentId, classId }.
 */
const express = require('express');
const {
  getPlacementMeta,
  scorePlacement,
  nextTargetFreq,
  shouldStopPlacement,
  deepDiveWord
} = require('./vocabPlacementService');
const {
  savePlacementResult,
  assertPlacementNotDone,
  getDailyQueue,
  recordReview,
  batchRecordTestReviews,
  recordDailyTestResult,
  getStudentVocabSummary,
  buildPlacementItem,
  requestMoreDailySessions
} = require('./vocabLearningService');
const { getVocabHallOfFame } = require('./vocabPromotionService');
const { getWeeklyLeague, getBadgeCollection } = require('./vocabEngagementService');

/** @param {{ auth: Function }} opts auth must set req.studentSession or reject. */
function createVocabStudentRouter(opts) {
  const auth = opts.auth;
  const router = express.Router();

  router.get('/vocab/placement/meta', auth, async (req, res) => {
    try {
      res.json(getPlacementMeta());
    } catch (e) {
      console.error('GET /student/vocab/placement/meta', e);
      res.status(500).json({ error: e.message || 'Server error' });
    }
  });

  router.post('/vocab/placement/score', auth, async (req, res) => {
    try {
      const { studentId, classId } = req.studentSession;
      await assertPlacementNotDone(studentId);
      const result = scorePlacement(req.body || {});
      try {
        await savePlacementResult(studentId, classId, result);
      } catch (persistErr) {
        console.error('savePlacementResult', persistErr.message || persistErr);
        if (persistErr.code === 'PLACEMENT_ALREADY_DONE') {
          return res.status(409).json({ error: persistErr.message, code: persistErr.code });
        }
        result.persisted = false;
      }
      res.json(result);
    } catch (e) {
      console.error('POST /student/vocab/placement/score', e);
      const status = e.code === 'PLACEMENT_ALREADY_DONE' ? 409 : 400;
      res.status(status).json({ error: e.message || 'Could not score placement', code: e.code });
    }
  });

  router.post('/vocab/placement/next', auth, async (req, res) => {
    try {
      const { studentId } = req.studentSession;
      await assertPlacementNotDone(studentId);
      const body = req.body || {};
      const {
        updateAbilityDetailed,
        formatPlacementLog
      } = require('./vocabPlacementService');
      const detail = updateAbilityDetailed(body.abilityGrade, {
        correct: !!body.correct,
        seconds: body.seconds,
        questionType: body.questionType,
        frequencyLevel: body.frequencyLevel != null ? body.frequencyLevel : body.targetGrade,
        questionIndex: body.questionIndex
      });
      console.log(formatPlacementLog(detail));
      const ability = detail.ability;
      const abilityTrail = Array.isArray(body.abilityTrail)
        ? body.abilityTrail.map(Number).concat([ability])
        : [ability];
      res.json({
        abilityGrade: ability,
        prevAbility: detail.prev,
        step: detail.step,
        delta: detail.delta,
        itemGrade: detail.itemGrade,
        questionNumber: detail.questionNumber,
        nextTargetGrade: nextTargetFreq(ability),
        stop: shouldStopPlacement(abilityTrail),
        abilityTrail: abilityTrail
      });
    } catch (e) {
      console.error('POST /student/vocab/placement/next', e);
      const status = e.code === 'PLACEMENT_ALREADY_DONE' ? 409 : 400;
      res.status(status).json({ error: e.message || 'Could not adapt difficulty', code: e.code });
    }
  });

  router.post('/vocab/placement/item', auth, async (req, res) => {
    try {
      const { studentId } = req.studentSession;
      await assertPlacementNotDone(studentId);
      const body = req.body || {};
      const item = await buildPlacementItem({
        abilityGrade: body.abilityGrade,
        questionIndex: body.questionIndex,
        avoidWordIds: body.avoidWordIds,
        abilityTrail: body.abilityTrail
      });
      res.json(item);
    } catch (e) {
      console.error('POST /student/vocab/placement/item', e);
      const status = e.code === 'PLACEMENT_ALREADY_DONE' ? 409 : 400;
      res.status(status).json({ error: e.message || 'Could not build placement item', code: e.code });
    }
  });

  router.post('/vocab/deep-dive', auth, async (req, res) => {
    try {
      const body = req.body || {};
      res.json(await deepDiveWord({
        word: body.word,
        partOfSpeech: body.partOfSpeech || body.part_of_speech,
        focus: body.focus,
        levelHint: body.levelHint,
        studentLevel: body.studentLevel
      }));
    } catch (e) {
      console.error('POST /student/vocab/deep-dive', e);
      res.status(400).json({ error: e.message || 'Deep-dive failed' });
    }
  });

  // ---- Daily Quest: SRS review queue -> mini test -> auto reward (Round 2) ----

  /** Pronunciation audio proxy (dictionary mp3) — public so speak works even mid-login. */
  router.get('/vocab/pronounce', async (req, res) => {
    try {
      const { resolvePronunciation } = require('./vocabPronounceService');
      const result = await resolvePronunciation(req.query && req.query.word);
      res.set({
        'Content-Type': result.contentType || 'audio/mpeg',
        'Cache-Control': 'public, max-age=86400',
        'X-Vocab-Pronounce-Word': result.word,
        'X-Vocab-Pronounce-Cache': result.cached ? 'hit' : 'miss'
      });
      res.send(result.buf);
    } catch (e) {
      const status = e.status || 400;
      if (status >= 500) console.error('GET /student/vocab/pronounce', e.message || e);
      res.status(status).json({ error: e.message || 'Pronunciation unavailable' });
    }
  });

  router.get('/vocab/summary', auth, async (req, res) => {
    try {
      const { studentId, classId } = req.studentSession;
      res.json(await getStudentVocabSummary(studentId, classId));
    } catch (e) {
      console.error('GET /student/vocab/summary', e);
      res.status(400).json({ error: e.message || 'Could not load vocab summary' });
    }
  });

  router.get('/vocab/hall-of-fame', auth, async (req, res) => {
    try {
      res.json(await getVocabHallOfFame(req.studentSession.studentId));
    } catch (e) {
      console.error('GET /student/vocab/hall-of-fame', e);
      res.status(400).json({ error: e.message || 'Could not load Hall of Fame' });
    }
  });

  router.get('/vocab/weekly-league', auth, async (req, res) => {
    try {
      res.json(await getWeeklyLeague(req.studentSession.studentId));
    } catch (e) {
      console.error('GET /student/vocab/weekly-league', e);
      res.status(400).json({ error: e.message || 'Could not load weekly league' });
    }
  });

  router.get('/vocab/badges', auth, async (req, res) => {
    try {
      res.json(await getBadgeCollection(req.studentSession.studentId));
    } catch (e) {
      console.error('GET /student/vocab/badges', e);
      res.status(400).json({ error: e.message || 'Could not load badges' });
    }
  });

  router.get('/vocab/daily-queue', auth, async (req, res) => {
    try {
      const { studentId, classId } = req.studentSession;
      res.json(await getDailyQueue(studentId, classId));
    } catch (e) {
      console.error('GET /student/vocab/daily-queue', e);
      res.status(400).json({ error: e.message || 'Could not load today\'s queue' });
    }
  });

  router.post('/vocab/more-today', auth, async (req, res) => {
    try {
      const { studentId, classId } = req.studentSession;
      res.json(await requestMoreDailySessions(studentId, classId));
    } catch (e) {
      const status = e.code === 'NO_MORE_TODAY' ? 409 : 400;
      if (status >= 500) console.error('POST /student/vocab/more-today', e);
      res.status(status).json({ error: e.message || 'Could not unlock more sets', code: e.code || null });
    }
  });

  router.post('/vocab/review', auth, async (req, res) => {
    try {
      const { studentId, classId } = req.studentSession;
      const body = req.body || {};
      res.json(await recordReview(studentId, classId, body.wordId, !!body.correct));
    } catch (e) {
      console.error('POST /student/vocab/review', e);
      res.status(400).json({ error: e.message || 'Could not record review' });
    }
  });

  // ---------- Reading Booster (English Booster) ----------
  router.get('/reading/set', auth, async (req, res) => {
    try {
      const { studentId, classId } = req.studentSession;
      res.json(await require('./readingLearningService').startReadingSet(studentId, classId));
    } catch (e) {
      if (!e.code) console.error('GET /student/reading/set', e);
      res.status(400).json({ error: e.message || 'Could not start reading set', code: e.code || null });
    }
  });

  router.post('/reading/check', auth, async (req, res) => {
    try {
      const { studentId, classId } = req.studentSession;
      const body = req.body || {};
      res.json(await require('./readingLearningService').checkReadingAnswer(studentId, classId, body.questionId, body.choice));
    } catch (e) {
      if (!e.code) console.error('POST /student/reading/check', e);
      res.status(400).json({ error: e.message || 'Could not check answer', code: e.code || null });
    }
  });

  router.post('/reading/submit', auth, async (req, res) => {
    try {
      const { studentId, classId } = req.studentSession;
      const body = req.body || {};
      res.json(await require('./readingLearningService').submitReadingSet(
        studentId, classId, Array.isArray(body.answers) ? body.answers : []
      ));
    } catch (e) {
      if (!e.code) console.error('POST /student/reading/submit', e);
      res.status(400).json({ error: e.message || 'Could not submit reading set', code: e.code || null });
    }
  });

  router.post('/reading/placement/next', auth, async (req, res) => {
    try {
      const { studentId, classId } = req.studentSession;
      const body = req.body || {};
      res.json(await require('./readingLearningService').readingPlacementNext(
        studentId, classId, Array.isArray(body.answers) ? body.answers : []
      ));
    } catch (e) {
      if (!e.code) console.error('POST /student/reading/placement/next', e);
      res.status(400).json({ error: e.message || 'Could not continue reading check', code: e.code || null });
    }
  });

  router.post('/reading/placement/skip', auth, async (req, res) => {
    try {
      const { studentId, classId } = req.studentSession;
      res.json(await require('./readingLearningService').skipReadingPlacement(studentId, classId));
    } catch (e) {
      if (!e.code) console.error('POST /student/reading/placement/skip', e);
      res.status(400).json({ error: e.message || 'Could not skip reading check', code: e.code || null });
    }
  });

  router.post('/vocab/daily-test/submit', auth, async (req, res) => {
    try {
      const { studentId, classId } = req.studentSession;
      const body = req.body || {};
      const answers = Array.isArray(body.answers) ? body.answers : [];
      if (answers.length) {
        try {
          await batchRecordTestReviews(studentId, classId, answers);
        } catch (err) {
          console.warn('daily-test batch review sync', err.message || err);
        }
      }
      res.json(await recordDailyTestResult(
        studentId,
        classId,
        body.correctCount,
        body.totalCount,
        answers.map(function (a) {
          return {
            wordId: a && a.wordId,
            correct: !!(a && a.correct),
            attempt: a && a.attempt ? a.attempt : (a && a.isRetry ? 'retry' : 'first'),
            isRetry: !!(a && (a.isRetry || a.attempt === 'retry'))
          };
        })
      ));
    } catch (e) {
      console.error('POST /student/vocab/daily-test/submit', e);
      res.status(400).json({ error: e.message || 'Could not submit daily test' });
    }
  });

  router.get('/vocab/dungeon/status', auth, async (req, res) => {
    try {
      const { getDungeonStatus } = require('./vocabWeeklyDungeonService');
      res.json(await getDungeonStatus(req.studentSession.studentId));
    } catch (e) {
      console.error('GET /student/vocab/dungeon/status', e);
      res.status(400).json({ error: e.message || 'Could not load dungeon status' });
    }
  });

  router.post('/vocab/dungeon/stage/start', auth, async (req, res) => {
    try {
      const { startDungeonStage } = require('./vocabWeeklyDungeonService');
      res.json(await startDungeonStage(req.studentSession.studentId));
    } catch (e) {
      console.error('POST /student/vocab/dungeon/stage/start', e);
      const status = e.code === 'DUNGEON_LOCKED' || e.code === 'DUNGEON_NOT_SUNDAY' || e.code === 'DUNGEON_CLEARED' ? 400 : 500;
      res.status(status).json({ error: e.message || 'Could not start dungeon stage', code: e.code || null });
    }
  });

  router.post('/vocab/dungeon/stage/submit', auth, async (req, res) => {
    try {
      const { studentId, classId } = req.studentSession;
      const { submitDungeonStage } = require('./vocabWeeklyDungeonService');
      res.json(await submitDungeonStage(studentId, classId, req.body || {}));
    } catch (e) {
      console.error('POST /student/vocab/dungeon/stage/submit', e);
      res.status(400).json({ error: e.message || 'Could not submit dungeon stage', code: e.code || null });
    }
  });

  router.get('/vocab/promotion-test/status', auth, async (req, res) => {
    try {
      const { getPromotionTestStatus } = require('./vocabPromotionTestService');
      res.json(await getPromotionTestStatus(req.studentSession.studentId));
    } catch (e) {
      console.error('GET /student/vocab/promotion-test/status', e);
      res.status(400).json({ error: e.message || 'Could not load promotion test status' });
    }
  });

  router.post('/vocab/promotion-test/ack', auth, async (req, res) => {
    try {
      const { ackPromotionNotifications } = require('./vocabPromotionTestService');
      res.json(await ackPromotionNotifications(req.studentSession.studentId, req.body || {}));
    } catch (e) {
      console.error('POST /student/vocab/promotion-test/ack', e);
      res.status(400).json({ error: e.message || 'Could not acknowledge notification' });
    }
  });

  router.post('/vocab/promotion-test/start', auth, async (req, res) => {
    try {
      const { startPromotionRound } = require('./vocabPromotionTestService');
      res.json(await startPromotionRound(req.studentSession.studentId));
    } catch (e) {
      console.error('POST /student/vocab/promotion-test/start', e);
      const status = e.code === 'NOT_READY' || e.code === 'PLACEMENT_REQUIRED' ? 400 : 400;
      res.status(status).json({ error: e.message || 'Could not start promotion test', code: e.code || null });
    }
  });

  router.post('/vocab/promotion-test/submit', auth, async (req, res) => {
    try {
      const { submitPromotionRound } = require('./vocabPromotionTestService');
      res.json(await submitPromotionRound(req.studentSession.studentId, req.body || {}));
    } catch (e) {
      console.error('POST /student/vocab/promotion-test/submit', e);
      res.status(400).json({ error: e.message || 'Could not submit promotion round', code: e.code || null });
    }
  });

  return router;
}

module.exports = { createVocabStudentRouter };
