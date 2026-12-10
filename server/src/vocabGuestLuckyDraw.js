/**
 * Lucky Draw for guest schools (non-host vocab tenants).
 * Controlled from the platform console: vocab_tenants.features.luckyDraw (on/off) and
 * features.luckyPrizes = [{ tier, weight, items: [prize text, ...] }].
 * Tickets carry the rolled prize; a teacher at the school marks them handed out.
 */
const crypto = require('crypto');
const { getSupabase, isSupabaseEnabled } = require('./supabaseClient');
const { getVocabTenantId, isHostTenant } = require('./vocabTenant');

const TABLE = 'vocab_guest_lucky_tickets';
const MAX_TIERS = 12;
const MAX_ITEMS_PER_TIER = 30;

function normalizePrizeTable(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_TIERS).map(function (t) {
    t = t || {};
    const items = (Array.isArray(t.items) ? t.items : [])
      .map(function (s) { return String(s == null ? '' : s).trim().slice(0, 120); })
      .filter(Boolean)
      .slice(0, MAX_ITEMS_PER_TIER);
    return {
      tier: String(t.tier || t.name || '').trim().slice(0, 40) || 'Prize',
      weight: Math.max(0, Number(t.weight) || 0),
      items: items
    };
  }).filter(function (t) { return t.weight > 0 && t.items.length; });
}

async function currentTenant() {
  return require('./vocabTenantService').getTenantById(getVocabTenantId());
}

/** Host: always on (Mr.Park's own Lucky Draw). Guest: console toggle + at least one prize. */
async function isLuckyDrawOn() {
  if (isHostTenant()) return true;
  try {
    const tenant = await currentTenant();
    const f = (tenant && tenant.features) || {};
    return f.luckyDraw === true && normalizePrizeTable(f.luckyPrizes).length > 0;
  } catch (e) {
    console.warn('isLuckyDrawOn', e.message || e);
    return false;
  }
}

function rollPrize(table) {
  const total = table.reduce(function (s, t) { return s + t.weight; }, 0);
  let r = Math.random() * total;
  let picked = table[table.length - 1];
  for (let i = 0; i < table.length; i++) {
    r -= table[i].weight;
    if (r <= 0) { picked = table[i]; break; }
  }
  return {
    tier: picked.tier,
    prizeText: picked.items[Math.floor(Math.random() * picked.items.length)]
  };
}

function ticketView(row) {
  return {
    ticketId: row.ticket_id,
    studentId: row.student_id,
    classId: row.class_id || null,
    tier: row.tier || '',
    prizeText: row.prize_text,
    source: row.source || 'vocab',
    drawnAt: row.created_at,
    redeemedAt: row.redeemed_at || null,
    redeemedBy: row.redeemed_by || null
  };
}

async function countOpenTickets(studentId) {
  const { count } = await getSupabase()
    .from(TABLE)
    .select('ticket_id', { count: 'exact', head: true })
    .eq('tenant_id', getVocabTenantId())
    .eq('student_id', String(studentId))
    .is('redeemed_at', null);
  return Number(count) || 0;
}

/** Issue one ticket for the current guest tenant, or null when its Lucky Draw is off. */
async function grantGuestTicket(classId, studentId, source) {
  if (isHostTenant() || !isSupabaseEnabled()) return null;
  const tenant = await currentTenant();
  const f = (tenant && tenant.features) || {};
  const table = normalizePrizeTable(f.luckyPrizes);
  if (f.luckyDraw !== true || !table.length) return null;
  const rolled = rollPrize(table);
  const row = {
    ticket_id: 'GLT_' + crypto.randomBytes(9).toString('base64url'),
    tenant_id: tenant.id,
    student_id: String(studentId),
    class_id: classId ? String(classId) : null,
    tier: rolled.tier,
    prize_text: rolled.prizeText,
    source: String(source || 'vocab').slice(0, 20)
  };
  const { data, error } = await getSupabase().from(TABLE).insert(row).select('*').single();
  if (error) throw new Error(error.message);
  return Object.assign(ticketView(data), { ticketCount: await countOpenTickets(studentId) });
}

async function listStudentTickets(studentId) {
  if (!isSupabaseEnabled()) return { enabled: false, open: [], redeemed: [] };
  const { data, error } = await getSupabase()
    .from(TABLE)
    .select('*')
    .eq('tenant_id', getVocabTenantId())
    .eq('student_id', String(studentId))
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  const rows = (data || []).map(ticketView);
  return {
    enabled: await isLuckyDrawOn(),
    open: rows.filter(function (t) { return !t.redeemedAt; }),
    redeemed: rows.filter(function (t) { return t.redeemedAt; }).slice(0, 30)
  };
}

/** Teacher view: tickets for a class (open first). */
async function listClassTickets(classId, opts) {
  opts = opts || {};
  let q = getSupabase()
    .from(TABLE)
    .select('*')
    .eq('tenant_id', getVocabTenantId())
    .order('created_at', { ascending: false })
    .limit(Math.min(500, Math.max(1, Number(opts.limit) || 300)));
  if (classId) q = q.eq('class_id', String(classId));
  if (opts.status === 'open') q = q.is('redeemed_at', null);
  else if (opts.status === 'redeemed') q = q.not('redeemed_at', 'is', null);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return { enabled: await isLuckyDrawOn(), tickets: (data || []).map(ticketView) };
}

/** Mark handed out (redeemed=true) or undo it (redeemed=false). classId, when given, must match. */
async function setTicketRedeemed(ticketId, redeemed, opts) {
  opts = opts || {};
  const patch = redeemed
    ? { redeemed_at: new Date().toISOString(), redeemed_by: String(opts.redeemedBy || '').slice(0, 80) || null }
    : { redeemed_at: null, redeemed_by: null };
  let q = getSupabase()
    .from(TABLE)
    .update(patch)
    .eq('tenant_id', getVocabTenantId())
    .eq('ticket_id', String(ticketId));
  if (opts.classId) q = q.eq('class_id', String(opts.classId));
  const { data, error } = await q.select('*').maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) {
    const err = new Error('Ticket not found');
    err.status = 404;
    throw err;
  }
  return ticketView(data);
}

module.exports = {
  normalizePrizeTable,
  isLuckyDrawOn,
  grantGuestTicket,
  listStudentTickets,
  listClassTickets,
  setTicketRedeemed
};
