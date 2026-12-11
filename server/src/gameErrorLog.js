/**
 * Recent server errors (in memory, newest first) so the teacher dashboard can show what broke without opening Railway logs.
 * Resets on deploy; Railway logs still have everything.
 */
const MAX = 100;
const recent = [];

function record(where, e) {
  const msg = (e && (e.stack || e.message)) || String(e);
  recent.unshift({ at: new Date().toISOString(), where: String(where || 'server'), message: String((e && e.message) || e).slice(0, 300), stack: msg.slice(0, 1200) });
  if (recent.length > MAX) recent.length = MAX;
  console.error('[error]', where, msg);
}

function list(limit) {
  return recent.slice(0, Math.max(1, Math.min(MAX, limit || 30)));
}

module.exports = { record, list };
