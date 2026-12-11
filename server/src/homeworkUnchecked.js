/**
 * Unchecked homework is a past assignment the teacher never marked
 * done or incomplete. The newest past class stays in the check panel.
 * Anything older than that, still with an empty outcome, is Unchecked.
 * A week after the assigned date, those leftovers are checked automatically.
 */

const UNCHECKED_AUTO_DAYS = 7;

function addCalendarDays(ymd, days) {
  const parts = String(ymd || '').split('-');
  if (parts.length !== 3) return '';
  const dt = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (isNaN(dt.getTime())) return '';
  dt.setDate(dt.getDate() + Number(days || 0));
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}

function uncheckedAutoCutoff(todayYmd, days) {
  const span = days == null ? UNCHECKED_AUTO_DAYS : Number(days);
  return addCalendarDays(todayYmd, -span);
}

function normalizeOutcome(value) {
  const s = String(value == null ? '' : value).trim().toLowerCase();
  if (s === 'done' || s === 'not_done') return s;
  return '';
}

function isUncheckedLeftover(entry, today, newestPastDate) {
  if (!entry || entry.completed) return false;
  if (entry.isManual) return false;
  const itemId = String(entry.itemId || '');
  if (itemId.indexOf('MPH_') === 0) return false;
  const entryDate = String(entry.assignedDate || '');
  if (!entryDate || entryDate === String(today || '')) return false;
  if (normalizeOutcome(entry.checkOutcome)) return false;
  if (entry.fixNote && !entry.completed) return false;
  const newest = String(newestPastDate || '');
  if (newest && entryDate >= newest) return false;
  return true;
}

function partitionUncheckedByAge(entries, cutoff) {
  const stale = [];
  const fresh = [];
  (entries || []).forEach(function (entry) {
    const date = String((entry && entry.assignedDate) || '');
    if (date && cutoff && date <= cutoff) stale.push(entry);
    else fresh.push(entry);
  });
  return { stale: stale, fresh: fresh };
}

function planUncheckedActions(entries, options) {
  options = options || {};
  const today = String(options.today || '');
  const newestPastDate = String(options.newestPastDate || '');
  const cutoff = options.cutoff || uncheckedAutoCutoff(today, options.days);
  const unchecked = [];
  (entries || []).forEach(function (entry) {
    if (isUncheckedLeftover(entry, today, newestPastDate)) unchecked.push(entry);
  });
  const parts = partitionUncheckedByAge(unchecked, cutoff);
  return {
    cutoff: cutoff,
    unchecked: unchecked,
    stale: parts.stale,
    fresh: parts.fresh
  };
}

module.exports = {
  UNCHECKED_AUTO_DAYS,
  addCalendarDays,
  uncheckedAutoCutoff,
  isUncheckedLeftover,
  partitionUncheckedByAge,
  planUncheckedActions
};
