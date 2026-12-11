const { createClient } = require('@supabase/supabase-js');

let client = null;

function isSupabaseEnabled() {
  if (process.env.SUPABASE_ENABLED === 'false') return false;
  return !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

function getSupabase() {
  if (!isSupabaseEnabled()) return null;
  if (!client) {
    client = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false
        },
        global: {
          // postgrest-js retries GETs that fail on the network, so a short timeout turns a stuck
          // connection into a quick retry instead of a 20s wait.
          fetch: function(url, options) {
            const opts = Object.assign({}, options || {});
            const method = String(opts.method || 'GET').toUpperCase();
            if (!opts.signal && typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
              opts.signal = AbortSignal.timeout(method === 'GET' || method === 'HEAD' ? 6000 : 20000);
            }
            const started = Date.now();
            const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
            return fetch(url, opts).then(function(res) {
              const ms = Date.now() - started;
              if (ms > 2000) console.warn('[supabase slow]', ms + 'ms', method, path, res.status);
              return res;
            }, function(err) {
              console.warn('[supabase fail]', (Date.now() - started) + 'ms', method, path, (err && (err.name + ': ' + (err.cause && err.cause.code || err.message))) || err);
              throw err;
            });
          }
        }
      }
    );
  }
  return client;
}

function shouldSyncPasswordsToSheet() {
  // Portal Logins shows plaintext passwords for teachers; keep the Student_List
  // sheet in sync unless explicitly disabled.
  if (process.env.SYNC_PASSWORDS_TO_SHEET === 'false') return false;
  if (process.env.SYNC_PASSWORDS_TO_SHEET === 'true') return true;
  return true;
}

module.exports = { isSupabaseEnabled, getSupabase, shouldSyncPasswordsToSheet };
