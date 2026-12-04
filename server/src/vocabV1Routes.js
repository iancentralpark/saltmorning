/**
 * Multi-tenant Vocab + Reading Booster API for guest schools (Salt Morning thin-proxy).
 *
 * Base: /api/vocab/v1
 * Auth:  Authorization: Bearer <VOCAB_ENGINE_TOKEN>
 *        or X-Vocab-Engine-Token: <VOCAB_ENGINE_TOKEN>
 * Tenant: X-Vocab-Tenant: salt-morning | mrpark
 * Student: X-Vocab-Student-Id + X-Vocab-Class-Id
 *          (or ?studentId=&classId= / body.studentId + body.classId)
 * Optional profile (keeps names in rankings / teacher views):
 *          X-Vocab-Student-Name, X-Vocab-Class-Name, X-Vocab-School-Grade
 *
 * Learner endpoints are the SAME handlers as /api/student/* (vocabStudentRoutes),
 * so every new Vocab/Reading feature is available here without extra wiring.
 * Guest tenants: Lucky Draw per console toggle (vocabGuestLuckyDraw, /lucky/*); dollar rewards
 * come back as dollarBonus { amount, creditedBy: 'guest' } for the guest app to credit locally.
 */
const express = require('express');
const crypto = require('crypto');
const {
  runWithVocabTenant,
  normalizeTenantId,
  isAllowedTenant,
  getVocabTenantId,
  isHostTenant,
  DEFAULT_VOCAB_TENANT_ID
} = require('./vocabTenant');
const { createVocabStudentRouter } = require('./vocabStudentRoutes');
const guestLucky = require('./vocabGuestLuckyDraw');

const router = express.Router();

const PROFILE_SYNC_TTL_MS = 10 * 60 * 1000;
const profileSyncedAt = new Map();

function engineToken() {
  return String(process.env.VOCAB_ENGINE_TOKEN || process.env.VOCAB_V1_TOKEN || '').trim();
}

function timingSafeEqualStr(a, b) {
  const aa = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (!aa.length || aa.length !== bb.length) return false;
  return crypto.timingSafeEqual(aa, bb);
}

function readEngineToken(req) {
  const header = String(req.headers['x-vocab-engine-token'] || '').trim();
  if (header) return header;
  const auth = String(req.headers.authorization || '');
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

function readStudentContext(req) {
  const studentId = String(
    req.headers['x-vocab-student-id'] ||
    req.query.studentId ||
    (req.body && req.body.studentId) ||
    ''
  ).trim();
  const classId = String(
    req.headers['x-vocab-class-id'] ||
    req.query.classId ||
    (req.body && req.body.classId) ||
    ''
  ).trim();
  return { studentId, classId };
}

function requireEngineAuth(req, res, next) {
  const expected = engineToken();
  if (!expected) {
    return res.status(503).json({
      error: 'VOCAB_ENGINE_TOKEN is not configured on the Vocab engine.',
      code: 'ENGINE_TOKEN_MISSING'
    });
  }
  if (!timingSafeEqualStr(readEngineToken(req), expected)) {
    return res.status(401).json({ error: 'Invalid engine token.', code: 'ENGINE_UNAUTHORIZED' });
  }
  next();
}

function requireTenant(req, res, next) {
  const raw = String(
    req.headers['x-vocab-tenant'] ||
    req.query.tenantId ||
    req.query.tenant ||
    (req.body && (req.body.tenantId || req.body.tenant)) ||
    ''
  ).trim();
  if (!raw) {
    return res.status(400).json({
      error: 'X-Vocab-Tenant header is required (e.g. salt-morning).',
      code: 'TENANT_REQUIRED'
    });
  }
  const id = normalizeTenantId(raw);
  if (!isAllowedTenant(id)) {
    return res.status(403).json({
      error: 'Tenant not allowed: ' + id,
      code: 'TENANT_FORBIDDEN'
    });
  }
  req.vocabTenantId = id;
  next();
}

/** Every downstream await inherits the tenant (scopeVocabTenant / isHostTenant). */
function bindTenantContext(req, res, next) {
  runWithVocabTenant(req.vocabTenantId, next);
}

function requireGuestStudent(req, res, next) {
  const ctx = readStudentContext(req);
  if (!ctx.studentId || !ctx.classId) {
    return res.status(400).json({
      error: 'X-Vocab-Student-Id and X-Vocab-Class-Id are required.',
      code: 'STUDENT_CONTEXT_REQUIRED'
    });
  }
  req.studentSession = ctx;
  syncGuestProfile(req, ctx);
  next();
}

function decodeHeader(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  try {
    return decodeURIComponent(s);
  } catch (e) {
    return s;
  }
}

/** Fire-and-forget learner profile upsert so guest names show in rankings. */
function syncGuestProfile(req, ctx) {
  if (isHostTenant()) return;
  const name = decodeHeader(req.headers['x-vocab-student-name']);
  if (!name) return;
  const tenantId = getVocabTenantId();
  const key = tenantId + ':' + ctx.studentId + ':' + name;
  const last = profileSyncedAt.get(key) || 0;
  if (Date.now() - last < PROFILE_SYNC_TTL_MS) return;
  profileSyncedAt.set(key, Date.now());
  const { upsertLearnerProfile } = require('./vocabTenantService');
  upsertLearnerProfile(tenantId, ctx.studentId, {
    name: name,
    classId: ctx.classId,
    className: decodeHeader(req.headers['x-vocab-class-name']) || null,
    schoolGrade: req.headers['x-vocab-school-grade'] != null
      ? req.headers['x-vocab-school-grade']
      : null
  }).catch(function (e) {
    console.warn('[vocab/v1] profile sync', e.message || e);
  });
}

router.use(requireEngineAuth, requireTenant, bindTenantContext);

router.get('/health', async function (req, res) {
  const luckyDraw = await guestLucky.isLuckyDrawOn();
  res.json({
    ok: true,
    service: 'vocab-booster-engine',
    version: 'v1',
    tenantId: getVocabTenantId(),
    defaultTenantId: DEFAULT_VOCAB_TENANT_ID,
    features: {
      dualProcess: true,
      stealthReview: true,
      promotionTest: true,
      weeklyDungeon: true,
      readingBooster: true,
      badges: true,
      weeklyLeague: true,
      hallOfFame: true,
      luckyDraw: luckyDraw
    }
  });
});

function guestOnly(req, res, next) {
  if (isHostTenant()) {
    return res.status(400).json({ error: 'The host school uses its own Lucky Draw.', code: 'HOST_TENANT' });
  }
  next();
}

function sendError(res, label, e) {
  console.error('[vocab/v1] ' + label, e.message || e);
  res.status(e.status || 400).json({ error: e.message || 'Request failed' });
}

router.get('/lucky/tickets', guestOnly, requireGuestStudent, async function (req, res) {
  try {
    res.json(await guestLucky.listStudentTickets(req.studentSession.studentId));
  } catch (e) {
    sendError(res, 'lucky tickets', e);
  }
});

/** Teacher view; the guest host checks the teacher may see classId before relaying. */
router.get('/lucky/class-tickets', guestOnly, async function (req, res) {
  try {
    res.json(await guestLucky.listClassTickets(String(req.query.classId || '').trim(), {
      status: req.query.status,
      limit: req.query.limit
    }));
  } catch (e) {
    sendError(res, 'lucky class tickets', e);
  }
});

router.post('/lucky/tickets/:ticketId/redeem', guestOnly, async function (req, res) {
  try {
    const body = req.body || {};
    const ticket = await guestLucky.setTicketRedeemed(req.params.ticketId, body.redeemed !== false, {
      classId: String(body.classId || '').trim(),
      redeemedBy: decodeHeader(body.redeemedBy || req.headers['x-vocab-teacher-name'])
    });
    res.json({ ok: true, ticket: ticket });
  } catch (e) {
    sendError(res, 'lucky redeem', e);
  }
});

// Pre-2026-10 guest proxies call /summary, /daily-queue … without the /vocab prefix.
router.use(function legacyVocabPaths(req, res, next) {
  if (!/^\/(vocab|reading)\//.test(req.url)) req.url = '/vocab' + req.url;
  next();
});

router.use(createVocabStudentRouter({ auth: requireGuestStudent }));

module.exports = router;
