/**
 * Withdrawn students keep student-portal access (Vocab Booster, etc.)
 * for a grace period. Teacher roster stays Enrolled-only — no extra class.
 */
const { cacheGet, cacheSet, cacheDelete } = require('./cache');

const PORTAL_ACCESS_GRACE_MS = 90 * 24 * 60 * 60 * 1000;
const CACHE_TTL_SEC = 45;

function cacheKey(studentId, classId) {
  return 'portal_access_' + String(studentId || '') + '_' + String(classId || '');
}

function invalidatePortalAccessCache(studentId, classId) {
  cacheDelete(cacheKey(studentId, classId));
}

function parseWhen(raw) {
  if (!raw) return 0;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : 0;
}

function inactiveError(expired) {
  const err = new Error(
    expired
      ? 'This account is no longer active. Portal access ended 3 months after leaving class.'
      : 'This account is not active.'
  );
  err.code = 'ACCOUNT_INACTIVE';
  return err;
}

function evaluatePortalAccess(status, withdrawnAt) {
  const st = String(status || '').trim();
  if (st === 'Enrolled') {
    return { ok: true, alumni: false, expiresAt: null };
  }
  if (st !== 'Withdrawn') {
    return { ok: false, alumni: false, expired: false };
  }
  const start = parseWhen(withdrawnAt);
  if (!start) {
    return { ok: false, alumni: true, expired: true };
  }
  const expires = start + PORTAL_ACCESS_GRACE_MS;
  if (Date.now() <= expires) {
    return { ok: true, alumni: true, expiresAt: new Date(expires).toISOString() };
  }
  return { ok: false, alumni: true, expired: true };
}

async function lookupWithdrawnAt(studentId, classId) {
  const sid = String(studentId || '').trim();
  const cid = String(classId || '').trim();
  if (!sid) return '';

  const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
  if (isSupabaseEnabled()) {
    const db = getSupabase();
    let q = db
      .from('students_withdrawn')
      .select('withdrawn_at')
      .eq('student_id', sid)
      .order('withdrawn_at', { ascending: false })
      .limit(1);
    if (cid) q = q.eq('class_id', cid);
    const { data, error } = await q.maybeSingle();
    if (error) {
      console.warn('lookupWithdrawnAt', error.message || error);
      return '';
    }
    return data && data.withdrawn_at ? String(data.withdrawn_at) : '';
  }

  const { STUDENT_WITHDRAWN_SHEET } = require('./config');
  const { getSheetRows } = require('./sheets');
  const rows = await getSheetRows(STUDENT_WITHDRAWN_SHEET, { skipCache: true });
  let latest = '';
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][1] || '').trim() !== sid) continue;
    if (cid && String(rows[i][3] || '').trim() !== cid) continue;
    const at = String(rows[i][7] || '').trim();
    if (!latest || at > latest) latest = at;
  }
  return latest;
}

async function loadStudentStatus(studentId, classId) {
  const sid = String(studentId || '').trim();
  const cid = String(classId || '').trim();
  const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase()
      .from('students')
      .select('id, class_id, status')
      .eq('id', sid)
      .maybeSingle();
    if (error) throw new Error(error.message || 'Database error.');
    if (!data) throw inactiveError(false);
    return {
      status: String(data.status || '').trim(),
      classId: String(data.class_id || cid)
    };
  }

  const { STUDENT_LIST_SHEET } = require('./config');
  const { getSheetRows } = require('./sheets');
  const rows = await getSheetRows(STUDENT_LIST_SHEET);
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim() !== sid) continue;
    if (cid && String(rows[i][2] || '').trim() !== cid) continue;
    return {
      status: String(rows[i][3] || '').trim(),
      classId: String(rows[i][2] || cid)
    };
  }
  throw inactiveError(false);
}

async function assertStudentPortalAccess(studentId, classId) {
  const sid = String(studentId || '').trim();
  const cid = String(classId || '').trim();
  const key = cacheKey(sid, cid);
  const cached = cacheGet(key);
  if (cached) {
    if (cached.ok) return cached;
    throw inactiveError(!!cached.expired);
  }

  const row = await loadStudentStatus(sid, cid);
  let withdrawnAt = '';
  if (row.status === 'Withdrawn') {
    withdrawnAt = await lookupWithdrawnAt(sid, row.classId || cid);
  }
  const result = evaluatePortalAccess(row.status, withdrawnAt);
  cacheSet(key, result, CACHE_TTL_SEC);
  if (!result.ok) throw inactiveError(!!result.expired);
  return result;
}

module.exports = {
  PORTAL_ACCESS_GRACE_MS,
  evaluatePortalAccess,
  assertStudentPortalAccess,
  invalidatePortalAccessCache,
  lookupWithdrawnAt
};
