/**
 * Central Vocab Booster platform admin API (/api/vocab/platform/*).
 * Auth: platform admin password → session cookie / Bearer token.
 */
'use strict';

const express = require('express');
const {
  issuePlatformAdminLogin,
  setPlatformAdminCookie,
  clearPlatformAdminCookie,
  requirePlatformAdminAuth,
  readPlatformAdminTokenFromRequest,
  verifyPlatformAdminToken
} = require('./vocabPlatformAuth');
const {
  listTenants,
  getTenantById,
  createTenant,
  updateTenant,
  rotateTenantApiSecret,
  getPlatformAnalytics,
  listTenantLearners,
  getTenantLearnerDetail,
  listTenantClasses
} = require('./vocabTenantService');
const { normalizePrizeTable } = require('./vocabGuestLuckyDraw');
const {
  listPacks,
  getPack,
  createPack,
  updatePack,
  deletePack,
  setPackWords,
  addWordsToPackByGrade,
  listTenantPacks,
  setTenantPacks
} = require('./vocabCurriculumService');
const {
  getWordBankStats,
  listWords,
  bulkUpsertWords,
  deleteWord,
  getClassOverview,
  getClassOverviewForStudents,
  getClassSettings,
  saveClassSettings,
  getStudentVocabDetail,
  overrideStudentState,
  setStudentLadder,
  grantExtraDailySessions,
  manualGrantReward
} = require('./vocabLearningService');
const { runWithVocabTenant, normalizeTenantId } = require('./vocabTenant');

const router = express.Router();

function asyncHandler(fn) {
  return function wrapped(req, res) {
    Promise.resolve(fn(req, res)).catch((e) => {
      console.error(req.method, req.originalUrl, e);
      const status = e.statusCode || 500;
      res.status(status).json({ error: e.message || 'Server error' });
    });
  };
}

router.post('/login', asyncHandler(async (req, res) => {
  const token = issuePlatformAdminLogin(req.body && req.body.password);
  setPlatformAdminCookie(res, req, token);
  res.json({ ok: true, token });
}));

router.post('/logout', (req, res) => {
  clearPlatformAdminCookie(res, req);
  res.json({ ok: true });
});

router.get('/session', (req, res) => {
  const token = readPlatformAdminTokenFromRequest(req);
  const session = verifyPlatformAdminToken(token);
  if (!session) return res.status(401).json({ error: 'Platform admin login required.' });
  res.json({ ok: true, token });
});

router.use(requirePlatformAdminAuth);

router.get('/analytics', asyncHandler(async (req, res) => {
  res.json(await getPlatformAnalytics());
}));

router.get('/tenants', asyncHandler(async (req, res) => {
  const tenants = await listTenants();
  res.json({
    tenants: tenants.map((t) => ({
      id: t.id,
      name: t.name,
      publicKey: t.publicKey,
      features: t.features,
      active: t.active,
      hasSecret: !!t.secretHash
    }))
  });
}));

router.post('/tenants', asyncHandler(async (req, res) => {
  const body = req.body || {};
  const result = await createTenant({
    id: body.id,
    name: body.name,
    publicKey: body.publicKey,
    features: body.features,
    active: body.active
  });
  res.status(201).json({
    tenant: {
      id: result.tenant.id,
      name: result.tenant.name,
      publicKey: result.tenant.publicKey,
      features: result.tenant.features,
      active: result.tenant.active,
      hasSecret: true
    },
    secret: result.secret,
    warning: 'Store this API secret now — it will not be shown again.'
  });
}));

router.patch('/tenants/:tenantId', asyncHandler(async (req, res) => {
  const body = Object.assign({}, req.body || {});
  if (body.features && typeof body.features === 'object') {
    const f = Object.assign({}, body.features);
    if ('luckyPrizes' in f) f.luckyPrizes = normalizePrizeTable(f.luckyPrizes);
    if ('luckyDraw' in f) f.luckyDraw = !!f.luckyDraw;
    if ('sharedRanking' in f) f.sharedRanking = !!f.sharedRanking;
    if ('rankingLabel' in f) f.rankingLabel = String(f.rankingLabel || '').trim().slice(0, 40);
    body.features = f;
  }
  const tenant = await updateTenant(req.params.tenantId, body);
  res.json({
    tenant: {
      id: tenant.id,
      name: tenant.name,
      publicKey: tenant.publicKey,
      features: tenant.features,
      active: tenant.active,
      hasSecret: !!tenant.secretHash
    }
  });
}));

router.post('/tenants/:tenantId/rotate-secret', asyncHandler(async (req, res) => {
  const result = await rotateTenantApiSecret(req.params.tenantId);
  res.json({
    tenant: {
      id: result.tenant.id,
      name: result.tenant.name,
      publicKey: result.tenant.publicKey,
      features: result.tenant.features,
      active: result.tenant.active,
      hasSecret: true
    },
    secret: result.secret,
    warning: 'Store this API secret now — it will not be shown again.'
  });
}));

router.get('/tenants/:tenantId/packs', asyncHandler(async (req, res) => {
  res.json({ packs: await listTenantPacks(req.params.tenantId) });
}));

router.get('/tenants/:tenantId/learners', asyncHandler(async (req, res) => {
  const tenant = await getTenantById(req.params.tenantId);
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });
  const result = await listTenantLearners(tenant.id, {
    search: req.query.search,
    limit: req.query.limit
  });
  res.json({
    tenant: { id: tenant.id, name: tenant.name },
    ...result
  });
}));

router.get('/tenants/:tenantId/learners/:studentId', asyncHandler(async (req, res) => {
  const tenant = await getTenantById(req.params.tenantId);
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });
  const detail = await getTenantLearnerDetail(tenant.id, req.params.studentId);
  if (!detail) return res.status(404).json({ error: 'Learner not found' });
  res.json({
    tenant: { id: tenant.id, name: tenant.name },
    ...detail
  });
}));

router.put('/tenants/:tenantId/packs', asyncHandler(async (req, res) => {
  const packIds = (req.body && req.body.packIds) || [];
  res.json({ packs: await setTenantPacks(req.params.tenantId, packIds) });
}));

router.get('/packs', asyncHandler(async (req, res) => {
  res.json({ packs: await listPacks() });
}));

router.post('/packs', asyncHandler(async (req, res) => {
  res.status(201).json({ pack: await createPack(req.body || {}) });
}));

router.get('/packs/:packId', asyncHandler(async (req, res) => {
  const pack = await getPack(req.params.packId);
  if (!pack) return res.status(404).json({ error: 'Pack not found' });
  res.json({ pack });
}));

router.patch('/packs/:packId', asyncHandler(async (req, res) => {
  res.json({ pack: await updatePack(req.params.packId, req.body || {}) });
}));

router.delete('/packs/:packId', asyncHandler(async (req, res) => {
  res.json(await deletePack(req.params.packId));
}));

router.put('/packs/:packId/words', asyncHandler(async (req, res) => {
  const wordIds = (req.body && req.body.wordIds) || [];
  res.json(await setPackWords(req.params.packId, wordIds));
}));

router.post('/packs/:packId/words/by-grade', asyncHandler(async (req, res) => {
  const gradeLevel = req.body && req.body.gradeLevel;
  res.json(await addWordsToPackByGrade(req.params.packId, gradeLevel));
}));

router.get('/words/stats', asyncHandler(async (req, res) => {
  res.json(await getWordBankStats());
}));

router.get('/words', asyncHandler(async (req, res) => {
  res.json(await listWords({
    search: req.query.search,
    limit: req.query.limit,
    offset: req.query.offset
  }));
}));

router.post('/words/bulk', asyncHandler(async (req, res) => {
  const words = (req.body && req.body.words) || req.body;
  res.json(await bulkUpsertWords(Array.isArray(words) ? words : []));
}));

router.get('/tenants/:tenantId', asyncHandler(async (req, res) => {
  const tenant = await getTenantById(req.params.tenantId);
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });
  const packs = await listTenantPacks(tenant.id);
  res.json({
    tenant: {
      id: tenant.id,
      name: tenant.name,
      publicKey: tenant.publicKey,
      features: tenant.features,
      active: tenant.active,
      hasSecret: !!tenant.secretHash
    },
    packs
  });
}));

/* ---------- Classroom LMS (parity with Mr.Park Teacher → Vocab Booster) ---------- */

async function withTenant(tenantId, fn) {
  const tid = normalizeTenantId(tenantId);
  const tenant = await getTenantById(tid);
  if (!tenant) {
    const err = new Error('Tenant not found');
    err.statusCode = 404;
    throw err;
  }
  return runWithVocabTenant(tid, function () {
    return fn(tenant);
  });
}

async function classOverviewForTenant(tenant, classId) {
  const cid = String(classId || '').trim();
  if (!cid) throw Object.assign(new Error('classId is required'), { statusCode: 400 });

  if (tenant.id === 'mrpark') {
    return getClassOverview(cid);
  }

  const listed = await listTenantLearners(tenant.id, { limit: 500 });
  const students = (listed.learners || [])
    .filter((l) => String(l.classId || '') === cid)
    .map((l) => ({ id: l.studentId, name: l.name || l.studentId }));
  return getClassOverviewForStudents(cid, students);
}

router.get('/tenants/:tenantId/classes', asyncHandler(async (req, res) => {
  const tenant = await getTenantById(req.params.tenantId);
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });
  res.json({ classes: await listTenantClasses(tenant.id) });
}));

router.get('/tenants/:tenantId/classes/:classId/overview', asyncHandler(async (req, res) => {
  const payload = await withTenant(req.params.tenantId, (tenant) =>
    classOverviewForTenant(tenant, req.params.classId)
  );
  res.json(payload);
}));

router.get('/tenants/:tenantId/classes/:classId/settings', asyncHandler(async (req, res) => {
  const settings = await withTenant(req.params.tenantId, () =>
    getClassSettings(req.params.classId)
  );
  res.json(settings);
}));

router.post('/tenants/:tenantId/classes/:classId/settings', asyncHandler(async (req, res) => {
  const body = req.body || {};
  const settings = await withTenant(req.params.tenantId, () =>
    saveClassSettings(req.params.classId, {
      dailyTarget: body.dailyTarget,
      passThreshold: body.passThreshold,
      rewardTier: body.rewardTier,
      maxDailySessions: body.maxDailySessions,
      readingEnabled: body.readingEnabled,
      readingRequired: body.readingRequired,
      gameEnabled: body.gameEnabled
    })
  );
  res.json(settings);
}));

router.get('/tenants/:tenantId/classes/:classId/students/:studentId/detail', asyncHandler(async (req, res) => {
  const days = req.query.days != null ? Number(req.query.days) : 30;
  const detail = await withTenant(req.params.tenantId, () =>
    getStudentVocabDetail(req.params.studentId, req.params.classId, { days })
  );
  res.json(detail);
}));

router.post('/tenants/:tenantId/classes/:classId/students/:studentId/extra-sets', asyncHandler(async (req, res) => {
  const body = req.body || {};
  const addCount = body.addCount != null ? body.addCount : body.count;
  const result = await withTenant(req.params.tenantId, () =>
    grantExtraDailySessions(req.params.studentId, req.params.classId, addCount)
  );
  res.json(result);
}));

router.post('/tenants/:tenantId/classes/:classId/students/:studentId/ladder', asyncHandler(async (req, res) => {
  const body = req.body || {};
  const result = await withTenant(req.params.tenantId, () =>
    setStudentLadder(req.params.studentId, req.params.classId, {
      gradeLevel: body.gradeLevel,
      promotionScore: body.promotionScore,
      shieldCount: body.shieldCount,
      promotionTestStatus: body.promotionTestStatus,
      resetTestRecord: !!body.resetTestRecord,
      touchLastActive: body.touchLastActive !== false,
      notifyUnlock: body.notifyUnlock
    })
  );
  res.json(result);
}));

router.post('/tenants/:tenantId/classes/:classId/students/:studentId/override', asyncHandler(async (req, res) => {
  const body = req.body || {};
  const result = await withTenant(req.params.tenantId, () =>
    overrideStudentState(req.params.studentId, {
      resetPlacement: body.resetPlacement !== false,
      gradeLevel: body.gradeLevel
    })
  );
  res.json(result);
}));

router.post('/tenants/:tenantId/classes/:classId/students/:studentId/skills', asyncHandler(async (req, res) => {
  const body = req.body || {};
  const result = await withTenant(req.params.tenantId, () =>
    require('./readingLearningService').setSkillLevelsForClass(req.params.studentId, req.params.classId, {
      vocabLevel: body.vocabLevel,
      readingLevel: body.readingLevel,
      matchTier: body.matchTier !== false
    })
  );
  res.json(result);
}));

router.post('/tenants/:tenantId/classes/:classId/students/:studentId/grant-reward', asyncHandler(async (req, res) => {
  const result = await withTenant(req.params.tenantId, () =>
    manualGrantReward(req.params.classId, req.params.studentId)
  );
  res.json(result);
}));

router.delete('/words/:wordId', asyncHandler(async (req, res) => {
  res.json(await deleteWord(req.params.wordId));
}));

module.exports = router;
