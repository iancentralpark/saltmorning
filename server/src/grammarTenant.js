/**
 * Grammar Booster multi-tenant scoping.
 * Resolves tenant via X-Tenant-API-Key (tenants.api_key) or tenant_id header/query.
 * Per-request override uses AsyncLocalStorage (same pattern as vocabTenant).
 *
 * If Supabase tenants lookup fails (network), falls back to migration seed / env keys
 * so sister apps (Salt Morning) keep working offline to the DB registry.
 */
const { AsyncLocalStorage } = require('async_hooks');

const DEFAULT_GRAMMAR_TENANT_ID =
  String(process.env.GRAMMAR_TENANT_ID || process.env.VOCAB_TENANT_ID || 'mrpark').trim() ||
  'mrpark';

const tenantStore = new AsyncLocalStorage();

/** In-memory cache: api_key → tenant row (refreshed periodically). */
let apiKeyCache = new Map();
let apiKeyCacheAt = 0;
const API_KEY_CACHE_MS = 60 * 1000;

function normalizeTenantId(raw) {
  const t = String(raw || '').trim().toLowerCase();
  return t || DEFAULT_GRAMMAR_TENANT_ID;
}

function allowedTenantsFromEnv() {
  const fromEnv = String(process.env.GRAMMAR_ALLOWED_TENANTS || process.env.VOCAB_ALLOWED_TENANTS || '')
    .split(',')
    .map(function (s) { return s.trim().toLowerCase(); })
    .filter(Boolean);
  const base = fromEnv.length
    ? fromEnv
    : [DEFAULT_GRAMMAR_TENANT_ID, 'mrpark', 'salt-morning'];
  const set = new Set(base.map(normalizeTenantId));
  set.add(DEFAULT_GRAMMAR_TENANT_ID);
  return set;
}

function isAllowedTenant(tenantId) {
  return allowedTenantsFromEnv().has(normalizeTenantId(tenantId));
}

function getGrammarTenantId() {
  const store = tenantStore.getStore();
  if (store && store.tenantId) return store.tenantId;
  return DEFAULT_GRAMMAR_TENANT_ID;
}

function getGrammarTenantApiKey() {
  const store = tenantStore.getStore();
  return store && store.apiKey ? store.apiKey : null;
}

function scopeGrammarTenant(query) {
  return query.eq('tenant_id', getGrammarTenantId());
}

function runWithGrammarTenant(tenantId, fn, meta) {
  const id = normalizeTenantId(tenantId);
  const payload = { tenantId: id };
  if (meta && meta.apiKey) payload.apiKey = meta.apiKey;
  return tenantStore.run(payload, fn);
}

/** Dev/migration seed keys + optional env overrides. Always available as fallback. */
function seedTenantKeyMap() {
  const map = new Map();
  // GRAMMAR_TENANT_KEYS=salt-morning:key1,mrpark:key2
  String(process.env.GRAMMAR_TENANT_KEYS || '')
    .split(',')
    .map(function (s) { return s.trim(); })
    .filter(Boolean)
    .forEach(function (pair) {
      const idx = pair.indexOf(':');
      if (idx <= 0) return;
      const id = normalizeTenantId(pair.slice(0, idx));
      const key = pair.slice(idx + 1).trim();
      if (id && key) map.set(key, { id: id, name: id });
    });

  const saltKey = String(
    process.env.GRAMMAR_SALT_MORNING_API_KEY ||
    'gb_salt_morning_dev_key_change_me'
  ).trim();
  const mrparkKey = String(
    process.env.GRAMMAR_MRPARK_API_KEY ||
    'gb_mrpark_dev_key_change_me'
  ).trim();
  if (saltKey) map.set(saltKey, { id: 'salt-morning', name: 'Salt Morning' });
  if (mrparkKey) map.set(mrparkKey, { id: 'mrpark', name: 'Mr.Park Class' });
  return map;
}

async function loadTenantApiKeyMap() {
  const now = Date.now();
  if (apiKeyCache.size && now - apiKeyCacheAt < API_KEY_CACHE_MS) {
    return apiKeyCache;
  }

  const seed = seedTenantKeyMap();
  const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
  if (!isSupabaseEnabled()) {
    apiKeyCache = seed;
    apiKeyCacheAt = now;
    return apiKeyCache;
  }

  try {
    const db = getSupabase();
    const { data, error } = await db.from('tenants').select('id, name, api_key');
    if (error) {
      console.warn('[grammarTenant] load tenants → using seed keys:', error.message || error);
      apiKeyCache = seed;
      apiKeyCacheAt = now;
      return apiKeyCache;
    }
    // DB rows win; seed fills gaps when registry is partial.
    const next = new Map(seed);
    (data || []).forEach(function (row) {
      if (row && row.api_key) {
        next.set(String(row.api_key).trim(), {
          id: normalizeTenantId(row.id),
          name: String(row.name || row.id)
        });
      }
    });
    apiKeyCache = next;
    apiKeyCacheAt = now;
    return apiKeyCache;
  } catch (e) {
    console.warn('[grammarTenant] load tenants → using seed keys:', e && e.message ? e.message : e);
    apiKeyCache = seed;
    apiKeyCacheAt = now;
    return apiKeyCache;
  }
}

/**
 * Resolve tenant from request:
 * 1) X-Tenant-API-Key → lookup tenants.api_key (or seed/env fallback)
 * 2) X-Tenant-Id / tenant_id / tenantId query|body
 */
async function resolveTenantFromRequest(req) {
  const apiKey = String(
    req.headers['x-tenant-api-key'] ||
    req.headers['x-grammar-tenant-api-key'] ||
    ''
  ).trim();

  if (apiKey) {
    const map = await loadTenantApiKeyMap();
    const hit = map.get(apiKey);
    if (!hit) {
      const err = new Error('Invalid X-Tenant-API-Key.');
      err.code = 'TENANT_API_KEY_INVALID';
      err.status = 401;
      throw err;
    }
    return { tenantId: hit.id, name: hit.name, apiKey: apiKey, via: 'api_key' };
  }

  const raw = String(
    req.headers['x-tenant-id'] ||
    req.headers['x-grammar-tenant'] ||
    req.query.tenant_id ||
    req.query.tenantId ||
    req.query.tenant ||
    (req.body && (req.body.tenant_id || req.body.tenantId || req.body.tenant)) ||
    ''
  ).trim();

  if (!raw) {
    const err = new Error(
      'X-Tenant-API-Key or tenant_id is required (e.g. salt-morning).'
    );
    err.code = 'TENANT_REQUIRED';
    err.status = 400;
    throw err;
  }

  const id = normalizeTenantId(raw);
  if (!isAllowedTenant(id)) {
    const err = new Error('Tenant not allowed: ' + id);
    err.code = 'TENANT_FORBIDDEN';
    err.status = 403;
    throw err;
  }
  return { tenantId: id, name: id, apiKey: null, via: 'tenant_id' };
}

async function listTenants() {
  const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
  if (!isSupabaseEnabled()) {
    return [
      { id: 'mrpark', name: 'Mr.Park Class', api_key_preview: 'gb_mrpark_…' },
      { id: 'salt-morning', name: 'Salt Morning', api_key_preview: 'gb_salt_morning_…' }
    ];
  }
  try {
    const db = getSupabase();
    const { data, error } = await db.from('tenants').select('id, name, api_key, created_at').order('id');
    if (error) throw new Error(error.message);
    return (data || []).map(function (row) {
      const key = String(row.api_key || '');
      return {
        id: row.id,
        name: row.name,
        created_at: row.created_at,
        api_key_preview: key.length > 12 ? key.slice(0, 12) + '…' : '••••'
      };
    });
  } catch (e) {
    return [
      { id: 'mrpark', name: 'Mr.Park Class', api_key_preview: 'gb_mrpark_…' },
      { id: 'salt-morning', name: 'Salt Morning', api_key_preview: 'gb_salt_morning_…' }
    ];
  }
}

module.exports = {
  DEFAULT_GRAMMAR_TENANT_ID,
  getGrammarTenantId,
  getGrammarTenantApiKey,
  scopeGrammarTenant,
  runWithGrammarTenant,
  normalizeTenantId,
  isAllowedTenant,
  resolveTenantFromRequest,
  listTenants,
  loadTenantApiKeyMap,
  seedTenantKeyMap
};

Object.defineProperty(module.exports, 'GRAMMAR_TENANT_ID', {
  enumerable: true,
  get: function () {
    return getGrammarTenantId();
  }
});
