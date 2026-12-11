/**
 * Per-student request limits for the Magic Academy API (single instance, in memory).
 * A duel is ~3 POSTs per round, so the write limit leaves plenty of room for fast play.
 */
const WINDOW_MS = 60 * 1000;
const LIMITS = { read: 240, write: 90 };

let windowStart = 0;
let counts = new Map();

function allow(studentId, kind) {
  const now = Date.now();
  if (now - windowStart >= WINDOW_MS) {
    windowStart = now;
    counts = new Map();
  }
  const key = kind + ':' + studentId;
  const n = (counts.get(key) || 0) + 1;
  counts.set(key, n);
  return n <= (LIMITS[kind] || LIMITS.write);
}

module.exports = { allow };
