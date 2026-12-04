const crypto = require('crypto');

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_TTL_REMEMBER_MS = 90 * 24 * 60 * 60 * 1000;
const TOKEN_TTL_SESSION_MS = 12 * 60 * 60 * 1000;

function getSecret() {
  return process.env.STUDENT_AUTH_SECRET || process.env.GOOGLE_OAUTH_CLIENT_SECRET || 'mrpark-student-dev-secret';
}

function studentTtlMs(rememberMe) {
  return rememberMe ? TOKEN_TTL_REMEMBER_MS : TOKEN_TTL_SESSION_MS;
}

function signStudentToken(payload, opts) {
  opts = opts || {};
  var ttl;
  if (opts.rememberMe == null && opts.remember == null && opts.stayLoggedIn == null) {
    ttl = TOKEN_TTL_MS;
  } else {
    ttl = studentTtlMs(!!(opts.rememberMe || opts.remember || opts.stayLoggedIn));
  }
  const body = {
    studentId: String(payload.studentId),
    classId: String(payload.classId),
    exp: Date.now() + ttl
  };
  const data = Buffer.from(JSON.stringify(body)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSecret()).update(data).digest('base64url');
  return data + '.' + sig;
}

function verifyStudentToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = crypto.createHmac('sha256', getSecret()).update(data).digest('base64url');
  if (sig !== expected) return null;
  try {
    const body = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!body.studentId || !body.classId || !body.exp || Date.now() > body.exp) return null;
    return { studentId: String(body.studentId), classId: String(body.classId) };
  } catch (e) {
    return null;
  }
}

function readBearerToken(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  return '';
}

function requireStudentAuth(req, res, next) {
  const session = verifyStudentToken(readBearerToken(req));
  if (!session) {
    return res.status(401).json({ error: 'Login required.' });
  }
  req.studentSession = session;
  const { assertStudentPortalAccess } = require('./studentPortalAccess');
  assertStudentPortalAccess(session.studentId, session.classId)
    .then(function (access) {
      req.studentSession.portalAccess = access;
      next();
    })
    .catch(function (e) {
      const msg = (e && e.message) || 'This account is not active.';
      res.status(401).json({ error: msg, code: (e && e.code) || 'ACCOUNT_INACTIVE' });
    });
}

module.exports = {
  TOKEN_TTL_MS,
  TOKEN_TTL_REMEMBER_MS,
  TOKEN_TTL_SESSION_MS,
  studentTtlMs,
  signStudentToken,
  verifyStudentToken,
  requireStudentAuth
};
