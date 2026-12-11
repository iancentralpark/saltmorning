/**
 * Tenant-aware learner names for Vocab/Reading Booster.
 * Host tenant → Mr.Park `students`; guest tenants → `vocab_learner_profiles`
 * (synced by the guest host via the platform directory).
 */
const { getSupabase, isSupabaseEnabled } = require('./supabaseClient');
const { getVocabTenantId, isHostTenant, DEFAULT_VOCAB_TENANT_ID } = require('./vocabTenant');
const { cacheGet, cacheSet } = require('./cache');

const RANKING_SCOPE_CACHE_SEC = 60;

/**
 * @param {string[]} ids
 * @param {{ enrolledOnly?: boolean }} [opts] enrolledOnly drops withdrawn host students (rankings).
 * @returns {Promise<Object<string,string>>} id → name (ids without a name are omitted)
 */
async function learnerNames(ids, opts) {
  return learnerNamesForTenant(getVocabTenantId(), ids, opts);
}

async function learnerNamesForTenant(tenantId, ids, opts) {
  const out = {};
  const list = Array.from(new Set((ids || []).map(String).filter(Boolean)));
  if (!list.length || !isSupabaseEnabled()) return out;
  const enrolledOnly = !!(opts && opts.enrolledOnly);
  const db = getSupabase();
  if (tenantId === DEFAULT_VOCAB_TENANT_ID) {
    const { data, error } = await db.from('students').select('id, name, status').in('id', list);
    if (error) throw new Error(error.message);
    (data || []).forEach(function (s) {
      const name = String(s.name || '').trim();
      if (!name) return;
      if (enrolledOnly && String(s.status || '').trim() !== 'Enrolled') return;
      out[String(s.id)] = name;
    });
    return out;
  }
  const { data, error } = await db
    .from('vocab_learner_profiles')
    .select('student_id, name')
    .eq('tenant_id', tenantId)
    .in('student_id', list);
  if (error) {
    if (!/does not exist|relation/i.test(error.message)) console.warn('learnerNames', error.message);
    return out;
  }
  (data || []).forEach(function (r) {
    const name = String(r.name || '').trim();
    if (name) out[String(r.student_id)] = name;
  });
  return out;
}

async function learnerName(studentId) {
  try {
    const map = await learnerNames([studentId]);
    return map[String(studentId)] || '';
  } catch (e) {
    return '';
  }
}

/** School grade (1–12) or null. */
async function learnerSchoolGrade(studentId) {
  if (isHostTenant()) {
    const { getStudentSchoolGrade } = require('./supabaseStudentService');
    const profile = await getStudentSchoolGrade(studentId);
    return profile && profile.schoolGrade != null ? Number(profile.schoolGrade) : null;
  }
  if (!isSupabaseEnabled()) return null;
  const { data } = await getSupabase()
    .from('vocab_learner_profiles')
    .select('school_grade')
    .eq('tenant_id', getVocabTenantId())
    .eq('student_id', String(studentId))
    .maybeSingle();
  const g = data && data.school_grade != null ? Number(data.school_grade) : NaN;
  return Number.isFinite(g) && g >= 1 && g <= 12 ? Math.round(g) : null;
}

/**
 * Which tenants share the current tenant's Hall of Fame / weekly league.
 * A tenant joins the shared board only when the platform console sets features.sharedRanking.
 * @returns {Promise<{ tenantIds: string[], shared: boolean, labels: Object<string,string> }>}
 */
async function rankingScope() {
  const me = getVocabTenantId();
  const cacheKey = 'vocab_ranking_scope_' + me;
  const hit = cacheGet(cacheKey);
  if (hit) return hit;
  let tenants = [];
  try {
    tenants = await require('./vocabTenantService').listTenants();
  } catch (e) {
    console.warn('rankingScope', e.message || e);
  }
  const mine = tenants.find(function (t) { return t.id === me; });
  let scope = { tenantIds: [me], shared: false, labels: {} };
  if (mine && mine.active && mine.features.sharedRanking) {
    const members = tenants.filter(function (t) { return t.active && t.features.sharedRanking; });
    const labels = {};
    members.forEach(function (t) { labels[t.id] = String(t.features.rankingLabel || t.name || t.id); });
    scope = { tenantIds: members.map(function (t) { return t.id; }), shared: members.length > 1, labels: labels };
  }
  cacheSet(cacheKey, scope, RANKING_SCOPE_CACHE_SEC);
  return scope;
}

/**
 * Names for (tenant, student) rows across tenants. Keys are rankingKey(tenantId, studentId).
 * @param {{ tenant_id: string, student_id: string }[]} rows
 */
async function learnerNamesAcrossTenants(rows, opts) {
  const byTenant = {};
  (rows || []).forEach(function (r) {
    const tid = String(r.tenant_id || getVocabTenantId());
    (byTenant[tid] = byTenant[tid] || []).push(String(r.student_id));
  });
  const out = {};
  await Promise.all(Object.keys(byTenant).map(async function (tid) {
    const names = await learnerNamesForTenant(tid, byTenant[tid], opts);
    Object.keys(names).forEach(function (sid) { out[rankingKey(tid, sid)] = names[sid]; });
  }));
  return out;
}

function rankingKey(tenantId, studentId) {
  return String(tenantId) + ':' + String(studentId);
}

module.exports = {
  learnerNames,
  learnerNamesForTenant,
  learnerNamesAcrossTenants,
  learnerName,
  learnerSchoolGrade,
  rankingScope,
  rankingKey
};
