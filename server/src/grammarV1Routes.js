/**
 * Multi-tenant Grammar Booster Engine API.
 *
 * Base: /api/v1/grammar
 * Auth:  X-Tenant-API-Key: <tenants.api_key>
 *        OR tenant_id / X-Tenant-Id (with optional GRAMMAR_ENGINE_TOKEN)
 * Student: X-Grammar-Student-Id + X-Grammar-Class-Id
 *          (or body/query studentId + classId)
 *
 * Endpoints:
 *   POST /session/start
 *   POST /session/submit
 *   GET  /placement/test
 *   GET  /summary
 *   GET  /health
 */
const express = require('express');
const crypto = require('crypto');
const {
  runWithGrammarTenant,
  resolveTenantFromRequest,
  getGrammarTenantId,
  DEFAULT_GRAMMAR_TENANT_ID
} = require('./grammarTenant');
const {
  startSession,
  submitSession,
  getPlacementTest,
  submitPlacement,
  getStudentSummary
} = require('./grammarLearningService');

const router = express.Router();

function engineToken() {
  return String(
    process.env.GRAMMAR_ENGINE_TOKEN ||
    process.env.VOCAB_ENGINE_TOKEN ||
    process.env.VOCAB_V1_TOKEN ||
    ''
  ).trim();
}

function timingSafeEqualStr(a, b) {
  const aa = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (!aa.length || aa.length !== bb.length) return false;
  return crypto.timingSafeEqual(aa, bb);
}

function readEngineToken(req) {
  const header = String(
    req.headers['x-grammar-engine-token'] ||
    req.headers['x-vocab-engine-token'] ||
    ''
  ).trim();
  if (header) return header;
  const auth = String(req.headers.authorization || '');
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

function readStudentContext(req) {
  const studentId = String(
    req.headers['x-grammar-student-id'] ||
    req.headers['x-vocab-student-id'] ||
    req.query.studentId ||
    req.query.user_id ||
    (req.body && (req.body.studentId || req.body.userId || req.body.user_id)) ||
    ''
  ).trim();
  const classId = String(
    req.headers['x-grammar-class-id'] ||
    req.headers['x-vocab-class-id'] ||
    req.query.classId ||
    (req.body && req.body.classId) ||
    ''
  ).trim();
  return { studentId, classId };
}

/**
 * Tenant resolution:
 * - Prefer X-Tenant-API-Key (looks up tenants table) — no engine token required.
 * - Else require GRAMMAR_ENGINE_TOKEN + tenant_id header/query.
 */
async function requireTenantAuth(req, res, next) {
  try {
    const apiKey = String(req.headers['x-tenant-api-key'] || '').trim();
    if (!apiKey) {
      const expected = engineToken();
      if (!expected) {
        return res.status(503).json({
          error: 'Configure X-Tenant-API-Key or GRAMMAR_ENGINE_TOKEN.',
          code: 'ENGINE_TOKEN_MISSING'
        });
      }
      if (!timingSafeEqualStr(readEngineToken(req), expected)) {
        return res.status(401).json({
          error: 'Invalid engine token (or provide X-Tenant-API-Key).',
          code: 'ENGINE_UNAUTHORIZED'
        });
      }
    }
    const resolved = await resolveTenantFromRequest(req);
    req.grammarTenant = resolved;
    next();
  } catch (e) {
    const status = e.status || 400;
    res.status(status).json({ error: e.message || 'Tenant error', code: e.code || null });
  }
}

function requireStudentContext(req, res, next) {
  const ctx = readStudentContext(req);
  if (!ctx.studentId) {
    return res.status(400).json({
      error: 'X-Grammar-Student-Id (or studentId) is required.',
      code: 'STUDENT_CONTEXT_REQUIRED'
    });
  }
  req.grammarStudent = ctx;
  next();
}

function withTenant(handler) {
  return function (req, res) {
    return runWithGrammarTenant(
      req.grammarTenant.tenantId,
      function () {
        return Promise.resolve()
          .then(function () { return handler(req, res); })
          .catch(function (e) {
            if (res.headersSent) return;
            console.error('[grammar/v1]', req.method, req.path, e);
            const status = e.status || 500;
            res.status(status).json({
              error: e.message || 'Server error',
              code: e.code || null
            });
          });
      },
      { apiKey: req.grammarTenant.apiKey }
    );
  };
}

router.get('/health', requireTenantAuth, withTenant(async function (req, res) {
  res.json({
    ok: true,
    service: 'grammar-booster-engine',
    version: 'v1',
    tenantId: getGrammarTenantId(),
    defaultTenantId: DEFAULT_GRAMMAR_TENANT_ID,
    authVia: req.grammarTenant.via,
    features: {
      sessionSet: true,
      grammarOx: true,
      spotTheError: true,
      sentenceBuilding: true,
      placement: true,
      dollarRewards: true
    }
  });
}));

router.post(
  '/session/start',
  requireTenantAuth,
  requireStudentContext,
  withTenant(async function (req, res) {
    const { studentId, classId } = req.grammarStudent;
    const body = req.body || {};
    const result = await startSession(studentId, classId, {
      gradeLevel: body.gradeLevel != null ? body.gradeLevel : body.grade_level
    });
    res.json(result);
  })
);

router.post(
  '/session/submit',
  requireTenantAuth,
  requireStudentContext,
  withTenant(async function (req, res) {
    const { studentId, classId } = req.grammarStudent;
    const result = await submitSession(studentId, classId, req.body || {});
    res.json(result);
  })
);

router.get(
  '/placement/test',
  requireTenantAuth,
  withTenant(async function (req, res) {
    const startGrade = req.query.startGrade || req.query.start_grade || req.query.grade;
    const result = await getPlacementTest({
      startGrade: startGrade != null ? Number(startGrade) : 6
    });
    res.json(result);
  })
);

router.post(
  '/placement/submit',
  requireTenantAuth,
  requireStudentContext,
  withTenant(async function (req, res) {
    const { studentId, classId } = req.grammarStudent;
    const result = await submitPlacement(studentId, classId, req.body || {});
    res.json(result);
  })
);

router.get(
  '/summary',
  requireTenantAuth,
  requireStudentContext,
  withTenant(async function (req, res) {
    const { studentId, classId } = req.grammarStudent;
    res.json(await getStudentSummary(studentId, classId));
  })
);

module.exports = router;
