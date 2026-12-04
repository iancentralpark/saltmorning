/**
 * Vocab multi-tenant scoping (shared Supabase).
 * Default = process.env.VOCAB_TENANT_ID || 'mrpark'.
 * /api/vocab/v1 overrides per-request via AsyncLocalStorage (e.g. salt-morning).
 */
const { AsyncLocalStorage } = require('async_hooks');

const DEFAULT_VOCAB_TENANT_ID =
  String(process.env.VOCAB_TENANT_ID || 'mrpark').trim() || 'mrpark';

const tenantStore = new AsyncLocalStorage();

function normalizeTenantId(raw) {
  const t = String(raw || '').trim().toLowerCase();
  return t || DEFAULT_VOCAB_TENANT_ID;
}

function allowedTenants() {
  const fromEnv = String(process.env.VOCAB_ALLOWED_TENANTS || '')
    .split(',')
    .map(function (s) { return s.trim().toLowerCase(); })
    .filter(Boolean);
  const base = fromEnv.length
    ? fromEnv
    : [DEFAULT_VOCAB_TENANT_ID, 'mrpark', 'salt-morning'];
  const set = new Set(base.map(normalizeTenantId));
  set.add(DEFAULT_VOCAB_TENANT_ID);
  return set;
}

function isAllowedTenant(tenantId) {
  return allowedTenants().has(normalizeTenantId(tenantId));
}

function getVocabTenantId() {
  const store = tenantStore.getStore();
  if (store && store.tenantId) return store.tenantId;
  return DEFAULT_VOCAB_TENANT_ID;
}

/**
 * True when the request runs for this server's own school (Mr.Park).
 * Guest tenants share vocab tables but NOT students / dollars / Lucky Draw / activity log,
 * which are keyed by bare student_id and would collide (e.g. S002 exists in both schools).
 */
function isHostTenant() {
  return getVocabTenantId() === DEFAULT_VOCAB_TENANT_ID;
}

function scopeVocabTenant(query) {
  return query.eq('tenant_id', getVocabTenantId());
}

function runWithVocabTenant(tenantId, fn) {
  const id = normalizeTenantId(tenantId);
  return tenantStore.run({ tenantId: id }, fn);
}

module.exports = {
  DEFAULT_VOCAB_TENANT_ID,
  getVocabTenantId,
  isHostTenant,
  scopeVocabTenant,
  runWithVocabTenant,
  normalizeTenantId,
  isAllowedTenant,
  allowedTenants
};

Object.defineProperty(module.exports, 'VOCAB_TENANT_ID', {
  enumerable: true,
  get: function () {
    return getVocabTenantId();
  }
});
