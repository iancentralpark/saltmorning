const {
  LUCKY_DRAW_SHEET,
  LUCKY_DRAW_TRANSFERS_SHEET,
  TIMEZONE,
  STUDENT_LIST_SHEET,
  LUCKY_DRAW_PURCHASE_COST,
  LUCKY_STUDENT_SPIN_DAILY_LIMIT,
  DOLLAR_SHEETS
} = require('./config');
const { getSheetRows, appendRows, deleteRows, updateRange, invalidateSheetRowsCache } = require('./sheets');
const { formatDateTimeNow, formatDateInTz } = require('./dateUtils');
const { cacheDeletePrefix } = require('./cache');
const { getStudentDollarBalance, applyDollarAdjustment } = require('./dollarService');
const { invalidateWorkCache } = require('./workCacheService');
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');

/** Ticket lifetime from birth (draw / grant / fuse). */
const LUCKY_TICKET_TTL_DAYS = 90;
const LUCKY_TICKET_TTL_MS = LUCKY_TICKET_TTL_DAYS * 24 * 60 * 60 * 1000;
const STUDENT_LUCKY_SPIN_REASON = 'Student Lucky Draw ($' + LUCKY_DRAW_PURCHASE_COST + ')';

/**
 * Unlucky Draw destroy weights — Unique+ more likely to be taken.
 * Relative only among owned tickets.
 */
const UNLUCKY_DESTROY_WEIGHT = {
  Useless: 0.7,
  Weird: 0.8,
  Common: 0.9,
  Rare: 1.1,
  Unique: 1.7,
  Legendary: 2.1,
  Mythical: 2.4,
  Celestial: 2.7,
  Godlike: 3
};

/** Student sell prices (dollars) by tier. */
const TICKET_SELL_PRICE = {
  Useless: 0,
  Weird: 0,
  Common: 0,
  Rare: 0.5,
  Unique: 1,
  Legendary: 2,
  Mythical: 3,
  Celestial: 5,
  Godlike: 7
};

const UNLUCKY_DOLLAR_MIN = 1;
const UNLUCKY_DOLLAR_MAX = 10;

/** Student ticket upgrade ladder (same-tier fuse). */
const FUSION_RECIPES = [
  { from: 'Useless', need: 3, to: 'Weird' },
  { from: 'Weird', need: 3, to: 'Common' },
  { from: 'Common', need: 3, to: 'Rare' },
  { from: 'Rare', need: 3, to: 'Unique' },
  { from: 'Unique', need: 3, to: 'Legendary' },
  { from: 'Legendary', need: 3, to: 'Mythical' },
  { from: 'Mythical', need: 2, to: 'Celestial' },
  { from: 'Celestial', need: 2, to: 'Godlike' }
];

const FUSION_PRIZE_FALLBACKS = {
  Weird: ['Weird Sticker', '1 Tiny Haribo', '10-Second Dance', 'Funny Face Challenge', 'Mystery Marble'],
  Common: ['1 Haribo', '2 Haribos', 'Bathroom/Water Priority', '1 Vocab Hint', 'Free Stationery Rental', '5% Vocab Magic Pass', '3 Haribos'],
  Rare: ['10% Vocab Magic Pass', '2 Vocab Hints', '1 Minute more vocab test', 'Handshake with Mr. Park', "Mr. Park's Silly Face", '5 Haribos'],
  Unique: ['15% Vocab Magic Pass', 'High-five with Mr. Park', '1 Minute Timestone', '1 Day Chambit Pass', 'Combo Shield', 'Wrong Answer Eraser'],
  Legendary: ['20% Vocab Magic Pass', '2 Minutes Freedom Bell', '2 Minutes Timestone', "The King's Throne"],
  Mythical: ['Name The Teacher', '3 Minutes Freedom Bell', 'Be a Commander!', '3 Minutes Timestone'],
  Celestial: ['Starlight Pass', '4 Minutes Freedom Bell', 'Celestial Timestone', 'Orbit Seat'],
  Godlike: ['The Forbidden Word', '5 Minutes Freedom Bell', 'Double Dollars']
};

function afterLuckyDrawWrite(classId) {
  if (classId) invalidateWorkCache(classId);
  invalidateSheetRowsCache(LUCKY_DRAW_SHEET);
  if (classId) cacheDeletePrefix('sidebar_v1_' + String(classId));
}

function normalizeTierName(tier) {
  return String(tier || '').trim();
}

/** Map display variants (e.g. "God Like") onto ladder names. */
function canonicalTierName(tier) {
  const key = normalizeTierName(tier).toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  const aliases = {
    useless: 'Useless',
    weird: 'Weird',
    common: 'Common',
    rare: 'Rare',
    unique: 'Unique',
    legendary: 'Legendary',
    mythical: 'Mythical',
    celestial: 'Celestial',
    godlike: 'Godlike',
    'god like': 'Godlike'
  };
  return aliases[key] || normalizeTierName(tier);
}

function findFusionRecipe(fromTier) {
  const want = canonicalTierName(fromTier).toLowerCase();
  return FUSION_RECIPES.find(function(r) {
    return r.from.toLowerCase() === want;
  }) || null;
}

function listFusionRecipes() {
  return FUSION_RECIPES.map(function(r) {
    return { from: r.from, need: r.need, to: r.to };
  });
}

/** Parse DrawnAt ("yyyy-MM-dd HH:mm:ss" or ISO) → epoch ms (Asia/Seoul wall clock). */
function parseLuckyDrawnAtMs(drawnAt) {
  const s = String(drawnAt || '').trim();
  if (!s) return NaN;
  // Already timezone-aware (Supabase TIMESTAMPTZ / ISO)
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(s) || s.indexOf('T') >= 0 && /[zZ]|[+-]\d{2}/.test(s)) {
    const ms = Date.parse(s);
    if (!isNaN(ms)) return ms;
  }
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const hh = m[4] != null ? m[4] : '00';
    const mm = m[5] != null ? m[5] : '00';
    const ss = m[6] != null ? m[6] : '00';
    // DrawnAt from formatDateTimeNow is Seoul local without offset; pin +09:00.
    const ms = Date.parse(m[1] + '-' + m[2] + '-' + m[3] + 'T' + hh + ':' + mm + ':' + ss + '+09:00');
    if (!isNaN(ms)) return ms;
  }
  const d = new Date(s);
  return d.getTime();
}

function computeLuckyExpiresAtMs(drawnAt) {
  const born = parseLuckyDrawnAtMs(drawnAt);
  if (isNaN(born)) return NaN;
  return born + LUCKY_TICKET_TTL_MS;
}

function formatLuckyExpiresAt(drawnAt) {
  const expMs = computeLuckyExpiresAtMs(drawnAt);
  if (isNaN(expMs)) return '';
  return formatDateInTz(new Date(expMs), TIMEZONE);
}

function luckyExpiresInDays(drawnAt, nowMs) {
  const expMs = computeLuckyExpiresAtMs(drawnAt);
  if (isNaN(expMs)) return null;
  const now = nowMs != null ? nowMs : Date.now();
  return Math.ceil((expMs - now) / (24 * 60 * 60 * 1000));
}

function isLuckyTicketExpired(ticketOrDrawnAt, nowMs) {
  const drawnAt =
    ticketOrDrawnAt && typeof ticketOrDrawnAt === 'object'
      ? ticketOrDrawnAt.drawnAt
      : ticketOrDrawnAt;
  const born = parseLuckyDrawnAtMs(drawnAt);
  // Missing/unparseable birth date: keep ticket (legacy safety)
  if (isNaN(born)) return false;
  const now = nowMs != null ? nowMs : Date.now();
  return now >= born + LUCKY_TICKET_TTL_MS;
}

function enrichLuckyTicket(ticket, nowMs) {
  const drawnAt = String((ticket && ticket.drawnAt) || '');
  const expiresAt = formatLuckyExpiresAt(drawnAt);
  const expiresInDays = luckyExpiresInDays(drawnAt, nowMs);
  return Object.assign({}, ticket, {
    expiresAt: expiresAt,
    expiresInDays: expiresInDays,
    ttlDays: LUCKY_TICKET_TTL_DAYS
  });
}

function groupLuckyTickets(tickets) {
  const map = new Map();
  const order = [];
  const nowMs = Date.now();
  for (const raw of tickets) {
    const t = enrichLuckyTicket(raw, nowMs);
    const key = String(t.tier || '').trim() + '\0' + String(t.prizeText || '').trim();
    if (!map.has(key)) {
      map.set(key, {
        tier: t.tier,
        prizeText: t.prizeText,
        count: 0,
        ticketIds: [],
        drawnAt: t.drawnAt || '',
        expiresAt: t.expiresAt || '',
        expiresInDays: t.expiresInDays,
        ttlDays: LUCKY_TICKET_TTL_DAYS,
        isThief: isThiefTicket(t)
      });
      order.push(key);
    }
    const g = map.get(key);
    g.count += 1;
    g.ticketIds.push(t.ticketId);
    if ((t.drawnAt || '') > (g.drawnAt || '')) g.drawnAt = t.drawnAt;
    // Show soonest expiry in the stack so teachers/students use oldest first
    if (t.expiresAt && (!g.expiresAt || t.expiresAt < g.expiresAt)) {
      g.expiresAt = t.expiresAt;
      g.expiresInDays = t.expiresInDays;
    }
  }
  return order.map((k) => map.get(k));
}

/** Match prize text for the special “The Thief” Mythical ticket. */
function isThiefTicket(ticket) {
  const prize = String((ticket && (ticket.prizeText || ticket.prize_text)) || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!prize) return false;
  return prize === 'the thief' || /^the\s+thief$/.test(prize);
}

// NOTE: Expiry must never delete rows. Expired tickets are hidden from listings
// and rejected on use, but the row stays so a bad expiry calculation can only
// hide tickets temporarily instead of destroying them permanently.

/**
 * Copy tickets into the append-only archive before they are deleted, so any
 * loss stays traceable and restorable. Must run before the DELETE, and must
 * never let a logging failure silently drop the record.
 * @param {Array<{ticketId:string,classId:string,studentId:string,tier:string,prizeText:string,drawnAt:*}>} tickets
 */
async function archiveLuckyTickets_(tickets, reason, opts) {
  opts = opts || {};
  const rows = (Array.isArray(tickets) ? tickets : []).filter(Boolean);
  if (!rows.length) return;
  if (!isSupabaseEnabled()) return;
  const db = getSupabase();
  const payload = rows.map(function(t) {
    const bornMs = parseLuckyDrawnAtMs(t.drawnAt);
    return {
      ticket_id: String(t.ticketId || ''),
      class_id: String(t.classId || ''),
      student_id: String(t.studentId || ''),
      tier: String(t.tier || ''),
      prize_text: String(t.prizeText || ''),
      drawn_at: isNaN(bornMs) ? null : new Date(bornMs).toISOString(),
      reason: String(reason || 'unknown'),
      actor_type: String(opts.actorType || ''),
      actor_student_id: opts.actorStudentId ? String(opts.actorStudentId) : null
    };
  });
  const { error } = await db.from('lucky_draw_ticket_archive').insert(payload);
  if (error) throw new Error('Could not record ticket deletion: ' + error.message);
}

async function ensureLuckyDrawSheet() {
  const { isSupabaseEnabled } = require('./supabaseClient');
  if (isSupabaseEnabled()) return;
  let data;
  try {
    data = await getSheetRows(LUCKY_DRAW_SHEET);
  } catch (e) {
    const { google } = require('googleapis');
    const { SPREADSHEET_ID } = require('./config');
    const { getServiceAccountAuthOptions } = require('./googleCredentials');
    const authOpts = getServiceAccountAuthOptions(['https://www.googleapis.com/auth/spreadsheets']);
    const auth = new google.auth.GoogleAuth(authOpts);
    const sheets = google.sheets({ version: 'v4', auth });
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      requestBody: {
        requests: [{ addSheet: { properties: { title: LUCKY_DRAW_SHEET } } }]
      }
    });
    await appendRows(LUCKY_DRAW_SHEET, [[
      'TicketID', 'ClassID', 'StudentID', 'Tier', 'PrizeText', 'DrawnAt'
    ]]);
    return;
  }
  if (!data.length || String(data[0][0]) !== 'TicketID') {
    if (!data.length) {
      await appendRows(LUCKY_DRAW_SHEET, [[
        'TicketID', 'ClassID', 'StudentID', 'Tier', 'PrizeText', 'DrawnAt'
      ]]);
    }
  }
}

async function saveLuckyDrawTicket(classId, studentId, tier, prizeText) {
  await ensureLuckyDrawSheet();
  classId = String(classId);
  studentId = String(studentId);
  tier = String(tier || '').trim();
  prizeText = String(prizeText || '').trim();
  if (!classId || !studentId || !prizeText) {
    throw new Error('classId, studentId, and prize are required.');
  }
  const ticketId = 'LDT_' + classId + '_' + studentId + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  const drawnAt = formatDateTimeNow(TIMEZONE);
  const expiresAt = formatLuckyExpiresAt(drawnAt);
  await appendRows(LUCKY_DRAW_SHEET, [[ticketId, classId, studentId, tier, prizeText, drawnAt]]);
  afterLuckyDrawWrite(classId);
  const ticketCount = await countStudentTickets(classId, studentId);
  return {
    ticketId,
    tier,
    prizeText,
    drawnAt,
    expiresAt: expiresAt,
    expiresInDays: luckyExpiresInDays(drawnAt),
    ttlDays: LUCKY_TICKET_TTL_DAYS,
    ticketCount
  };
}

const LUCKY_BULK_MAX = 20;

function normalizeBulkPrizes_(prizes) {
  const list = (Array.isArray(prizes) ? prizes : [])
    .map(function(p) {
      return {
        tier: String((p && p.tier) || '').trim(),
        prizeText: String((p && p.prizeText) || '').trim()
      };
    })
    .filter(function(p) { return p.prizeText; });
  if (!list.length) throw new Error('At least one prize is required.');
  if (list.length > LUCKY_BULK_MAX) {
    throw new Error('You can give up to ' + LUCKY_BULK_MAX + ' tickets at once.');
  }
  return list;
}

/** Save several tickets for one student in a single write. */
async function saveLuckyDrawTicketsBulk(classId, studentId, prizes) {
  await ensureLuckyDrawSheet();
  classId = String(classId || '');
  studentId = String(studentId || '');
  if (!classId || !studentId) throw new Error('classId and studentId are required.');
  const list = normalizeBulkPrizes_(prizes);
  const drawnAt = formatDateTimeNow(TIMEZONE);
  const stamp = Date.now();
  const rows = list.map(function(p, i) {
    const ticketId = 'LDT_' + classId + '_' + studentId + '_' + stamp + '_' + i + '_' +
      Math.random().toString(36).slice(2, 8);
    return [ticketId, classId, studentId, p.tier, p.prizeText, drawnAt];
  });
  await appendRows(LUCKY_DRAW_SHEET, rows);
  afterLuckyDrawWrite(classId);
  const ticketCount = await countStudentTickets(classId, studentId);
  return {
    tickets: rows.map(function(r) {
      return { ticketId: r[0], tier: r[3], prizeText: r[4], drawnAt: drawnAt };
    }),
    count: rows.length,
    expiresAt: formatLuckyExpiresAt(drawnAt),
    ticketCount
  };
}

async function purchaseLuckyDrawTicketsBulk(classId, studentId, prizes, unitCost) {
  unitCost = Number(unitCost);
  if (!Number.isFinite(unitCost) || unitCost <= 0) unitCost = LUCKY_DRAW_PURCHASE_COST;
  classId = String(classId);
  studentId = String(studentId);
  const list = normalizeBulkPrizes_(prizes);
  await assertStudentInClass_(classId, studentId);
  const cost = unitCost * list.length;
  const balance = await getStudentDollarBalance(studentId);
  if (balance < cost) {
    const err = new Error('Not enough dollars. ' + list.length + ' draws cost $' + cost + ' (balance: $' + balance + ').');
    err.code = 'INSUFFICIENT_DOLLARS';
    err.balance = balance;
    err.cost = cost;
    throw err;
  }
  const { newBalance } = await applyDollarAdjustment(
    classId, studentId, -cost, 'Lucky Draw purchase x' + list.length + ' ($' + cost + ')'
  );
  const saved = await saveLuckyDrawTicketsBulk(classId, studentId, list);
  return Object.assign({}, saved, { cost, previousBalance: balance, newBalance });
}

async function purchaseLuckyDrawTicket(classId, studentId, tier, prizeText, cost, opts) {
  opts = opts || {};
  cost = Number(cost);
  if (!Number.isFinite(cost) || cost <= 0) {
    cost = LUCKY_DRAW_PURCHASE_COST;
  }
  classId = String(classId);
  studentId = String(studentId);
  await assertStudentInClass_(classId, studentId);
  const balance = await getStudentDollarBalance(studentId);
  if (balance < cost) {
    const err = new Error('Not enough dollars. Lucky Draw costs $' + cost + ' (balance: $' + balance + ').');
    err.code = 'INSUFFICIENT_DOLLARS';
    err.balance = balance;
    err.cost = cost;
    throw err;
  }
  const reason = String(opts.reason || ('Lucky Draw purchase ($' + cost + ')')).trim();
  const { newBalance } = await applyDollarAdjustment(classId, studentId, -cost, reason);
  const ticket = await saveLuckyDrawTicket(classId, studentId, tier, prizeText);
  return {
    ticket,
    cost,
    previousBalance: balance,
    newBalance,
    ticketCount: ticket.ticketCount
  };
}

async function ensureLuckyTransferSheet_() {
  if (isSupabaseEnabled()) return;
  const data = await getSheetRows(LUCKY_DRAW_TRANSFERS_SHEET);
  if (!data.length || String(data[0][0]) !== 'TransferID') {
    if (!data.length) {
      await appendRows(LUCKY_DRAW_TRANSFERS_SHEET, [[
        'TransferID', 'TransferredAt', 'ClassID', 'TicketID', 'FromStudentID', 'ToStudentID',
        'Tier', 'PrizeText', 'ActorType', 'ActorStudentID'
      ]]);
    }
  }
}

async function logLuckyTransfer_(entry) {
  const transferId = String(entry.transferId || ('LDX_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8)));
  const at = entry.transferredAt || formatDateTimeNow(TIMEZONE);
  const row = {
    transferId: transferId,
    transferredAt: at,
    classId: String(entry.classId || ''),
    ticketId: String(entry.ticketId || ''),
    fromStudentId: String(entry.fromStudentId || ''),
    toStudentId: String(entry.toStudentId || ''),
    tier: String(entry.tier || ''),
    prizeText: String(entry.prizeText || ''),
    actorType: String(entry.actorType || 'teacher'),
    actorStudentId: entry.actorStudentId != null ? String(entry.actorStudentId) : ''
  };
  if (isSupabaseEnabled()) {
    const db = getSupabase();
    const { error } = await db.from('lucky_draw_transfers').insert({
      transfer_id: row.transferId,
      transferred_at: new Date().toISOString(),
      class_id: row.classId,
      ticket_id: row.ticketId,
      from_student_id: row.fromStudentId,
      to_student_id: row.toStudentId,
      tier: row.tier,
      prize_text: row.prizeText,
      actor_type: row.actorType,
      actor_student_id: row.actorStudentId || null
    });
    if (error) throw new Error(error.message);
    return row;
  }
  await ensureLuckyTransferSheet_();
  await appendRows(LUCKY_DRAW_TRANSFERS_SHEET, [[
    row.transferId, row.transferredAt, row.classId, row.ticketId,
    row.fromStudentId, row.toStudentId, row.tier, row.prizeText,
    row.actorType, row.actorStudentId
  ]]);
  invalidateSheetRowsCache(LUCKY_DRAW_TRANSFERS_SHEET);
  return row;
}

async function listLuckyTransfersForClass(classId, opts) {
  opts = opts || {};
  classId = String(classId || '');
  const limit = Math.min(100, Math.max(1, Number(opts.limit) || 40));
  const studentId = opts.studentId != null ? String(opts.studentId) : '';
  if (isSupabaseEnabled()) {
    const db = getSupabase();
    let q = db.from('lucky_draw_transfers')
      .select('transfer_id, transferred_at, class_id, ticket_id, from_student_id, to_student_id, tier, prize_text, actor_type, actor_student_id')
      .eq('class_id', classId)
      .order('transferred_at', { ascending: false })
      .limit(limit * 2);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    let rows = (data || []).map(function(r) {
      return {
        transferId: String(r.transfer_id),
        transferredAt: r.transferred_at ? String(r.transferred_at) : '',
        classId: String(r.class_id || ''),
        ticketId: String(r.ticket_id || ''),
        fromStudentId: String(r.from_student_id || ''),
        toStudentId: String(r.to_student_id || ''),
        tier: String(r.tier || ''),
        prizeText: String(r.prize_text || ''),
        actorType: String(r.actor_type || ''),
        actorStudentId: r.actor_student_id ? String(r.actor_student_id) : ''
      };
    });
    if (studentId) {
      rows = rows.filter(function(r) {
        return r.fromStudentId === studentId || r.toStudentId === studentId;
      });
    }
    return rows.slice(0, limit);
  }
  await ensureLuckyTransferSheet_();
  const data = await getSheetRows(LUCKY_DRAW_TRANSFERS_SHEET);
  const out = [];
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][2]) !== classId) continue;
    const fromId = String(data[i][4] || '');
    const toId = String(data[i][5] || '');
    if (studentId && fromId !== studentId && toId !== studentId) continue;
    out.push({
      transferId: String(data[i][0] || ''),
      transferredAt: String(data[i][1] || ''),
      classId: String(data[i][2] || ''),
      ticketId: String(data[i][3] || ''),
      fromStudentId: fromId,
      toStudentId: toId,
      tier: String(data[i][6] || ''),
      prizeText: String(data[i][7] || ''),
      actorType: String(data[i][8] || ''),
      actorStudentId: String(data[i][9] || '')
    });
  }
  out.sort(function(a, b) {
    return a.transferredAt < b.transferredAt ? 1 : a.transferredAt > b.transferredAt ? -1 : 0;
  });
  return out.slice(0, limit);
}

function seoulDayBoundsIso_() {
  const day = formatDateInTz(new Date(), TIMEZONE);
  return {
    day: day,
    startIso: day + 'T00:00:00+09:00',
    endIso: formatDateInTz(new Date(Date.parse(day + 'T00:00:00+09:00') + 24 * 60 * 60 * 1000), TIMEZONE) + 'T00:00:00+09:00'
  };
}

async function countStudentLuckySpinsToday(studentId) {
  studentId = String(studentId);
  const bounds = seoulDayBoundsIso_();
  if (isSupabaseEnabled()) {
    const db = getSupabase();
    const { data, error } = await db.from('dollar_transactions')
      .select('created_at')
      .eq('student_id', studentId)
      .eq('reason', STUDENT_LUCKY_SPIN_REASON)
      .gte('created_at', bounds.startIso)
      .lt('created_at', bounds.endIso);
    if (error) throw new Error(error.message);
    return (data || []).length;
  }
  const data = await getSheetRows(DOLLAR_SHEETS.TRANSACTIONS);
  let count = 0;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][2]) !== studentId) continue;
    if (String(data[i][5] || '') !== STUDENT_LUCKY_SPIN_REASON) continue;
    const at = String(data[i][0] || '');
    const day = formatDateInTz(at, TIMEZONE);
    if (day === bounds.day) count += 1;
  }
  return count;
}

async function rollLuckyPrize_() {
  const { getLuckyDrawConfig, getActiveClientTiers } = require('./luckyDrawConfigService');
  const config = await getLuckyDrawConfig();
  const tiers = getActiveClientTiers(config);
  if (!tiers.length) throw new Error('No Lucky Draw prizes are configured.');
  let total = 0;
  for (let i = 0; i < tiers.length; i++) {
    total += Math.max(0, Number(tiers[i].weight) || 0);
  }
  if (total <= 0) throw new Error('Lucky Draw weights are invalid.');
  let r = Math.random() * total;
  let picked = tiers[tiers.length - 1];
  for (let i = 0; i < tiers.length; i++) {
    r -= Math.max(0, Number(tiers[i].weight) || 0);
    if (r <= 0) {
      picked = tiers[i];
      break;
    }
  }
  const items = Array.isArray(picked.items) ? picked.items.filter(Boolean) : [];
  if (!items.length) throw new Error('No prizes in tier: ' + (picked.name || 'unknown'));
  const raw = items[Math.floor(Math.random() * items.length)];
  const prizeText = typeof raw === 'string' ? raw : String(raw.text || raw.prizeText || '').trim();
  if (!prizeText) throw new Error('Empty prize text.');
  return { tier: String(picked.name || 'Prize'), prizeText: prizeText };
}

async function studentPurchaseLuckyDraw(classId, studentId) {
  classId = String(classId);
  studentId = String(studentId);
  const used = await countStudentLuckySpinsToday(studentId);
  const limit = LUCKY_STUDENT_SPIN_DAILY_LIMIT || 2;
  if (used >= limit) {
    const err = new Error('You can spin Lucky Draw only ' + limit + ' times per day. Come back tomorrow!');
    err.code = 'DAILY_LIMIT';
    err.used = used;
    err.limit = limit;
    throw err;
  }
  const rolled = await rollLuckyPrize_();
  const result = await purchaseLuckyDrawTicket(
    classId,
    studentId,
    rolled.tier,
    rolled.prizeText,
    LUCKY_DRAW_PURCHASE_COST,
    { reason: STUDENT_LUCKY_SPIN_REASON }
  );
  const remaining = await listStudentLuckyTickets(classId, studentId);
  return {
    message: 'You won a ' + rolled.tier + ' ticket!',
    ticket: result.ticket,
    cost: result.cost,
    previousBalance: result.previousBalance,
    newBalance: result.newBalance,
    spinsUsedToday: used + 1,
    spinsRemainingToday: Math.max(0, limit - used - 1),
    spinLimit: limit,
    luckyDraw: {
      totalCount: remaining.length,
      tickets: groupLuckyTickets(remaining),
      recipes: listFusionRecipes()
    }
  };
}

async function getStudentLuckySpinStatus(classId, studentId) {
  const used = await countStudentLuckySpinsToday(studentId);
  const limit = LUCKY_STUDENT_SPIN_DAILY_LIMIT || 2;
  const balance = await getStudentDollarBalance(studentId);
  return {
    cost: LUCKY_DRAW_PURCHASE_COST,
    spinsUsedToday: used,
    spinsRemainingToday: Math.max(0, limit - used),
    spinLimit: limit,
    balance: balance
  };
}

function ticketSellPrice(tier) {
  const key = canonicalTierName(tier);
  if (Object.prototype.hasOwnProperty.call(TICKET_SELL_PRICE, key)) {
    return Number(TICKET_SELL_PRICE[key]) || 0;
  }
  return 0;
}

function listTicketSellPrices() {
  return Object.keys(TICKET_SELL_PRICE).map(function(tier) {
    return { tier: tier, price: TICKET_SELL_PRICE[tier] };
  });
}

function rollUnluckyDollarAmount_() {
  return UNLUCKY_DOLLAR_MIN +
    Math.floor(Math.random() * (UNLUCKY_DOLLAR_MAX - UNLUCKY_DOLLAR_MIN + 1));
}

function pickUnluckyTicketWeighted_(tickets) {
  if (!tickets || !tickets.length) return null;
  if (tickets.length === 1) return tickets[0];
  let total = 0;
  const weights = tickets.map(function(t) {
    const key = canonicalTierName(t.tier);
    const w = UNLUCKY_DESTROY_WEIGHT[key] != null ? UNLUCKY_DESTROY_WEIGHT[key] : 1.2;
    total += w;
    return w;
  });
  let r = Math.random() * total;
  for (let i = 0; i < tickets.length; i++) {
    r -= weights[i];
    if (r <= 0) return tickets[i];
  }
  return tickets[tickets.length - 1];
}

/** Match prize text for the special Unlucky Draw Shield ticket. */
function isUnluckyDrawShieldTicket(ticket) {
  const prize = String((ticket && ticket.prizeText) || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!prize) return false;
  return (
    prize === 'unlucky draw shield' ||
    /unlucky\s*draw\s*shield/.test(prize) ||
    /^unlucky\s*shield$/.test(prize)
  );
}

function findUnluckyDrawShield_(tickets) {
  const list = Array.isArray(tickets) ? tickets : [];
  for (let i = 0; i < list.length; i++) {
    if (isUnluckyDrawShieldTicket(list[i])) return list[i];
  }
  return null;
}

async function loadStudentLuckyTicketRows(classId, studentId) {
  if (!isSupabaseEnabled()) {
    await ensureLuckyDrawSheet();
    const data = await getSheetRows(LUCKY_DRAW_SHEET);
    const rows = [];
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][1]) !== classId || String(data[i][2]) !== studentId) continue;
      rows.push({
        ticketId: String(data[i][0]),
        classId: classId,
        studentId: studentId,
        tier: String(data[i][3] || ''),
        prizeText: String(data[i][4] || ''),
        drawnAt: String(data[i][5] || '')
      });
    }
    return rows;
  }
  // Read this student directly. The all-school sheet read stops at 1000 rows,
  // which hid newly granted tickets and then rewrote the badge with that short count.
  const db = getSupabase();
  const pageSize = 1000;
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from('lucky_draw_tickets')
      .select('ticket_id, tier, prize_text, drawn_at')
      .eq('class_id', classId)
      .eq('student_id', studentId)
      .order('drawn_at', { ascending: false })
      .order('ticket_id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const chunk = data || [];
    chunk.forEach(function(r) {
      rows.push({
        ticketId: String(r.ticket_id || ''),
        classId: classId,
        studentId: studentId,
        tier: String(r.tier || ''),
        prizeText: String(r.prize_text || ''),
        drawnAt: r.drawn_at ? String(r.drawn_at) : ''
      });
    });
    if (chunk.length < pageSize) break;
  }
  return rows;
}

async function listStudentLuckyTickets(classId, studentId) {
  classId = String(classId);
  studentId = String(studentId);
  const data = await loadStudentLuckyTicketRows(classId, studentId);
  const nowMs = Date.now();
  const active = [];
  data.forEach(function(ticket) {
    // Soft-expire only: never auto-delete on read (hard deletes caused irreversible loss).
    if (isLuckyTicketExpired(ticket, nowMs)) return;
    active.push(enrichLuckyTicket(ticket, nowMs));
  });
  active.sort((a, b) => (a.drawnAt < b.drawnAt ? 1 : a.drawnAt > b.drawnAt ? -1 : 0));
  return active;
}

async function redeemLuckyTicket(ticketId, opts) {
  opts = opts || {};
  await ensureLuckyDrawSheet();
  ticketId = String(ticketId);
  if (isSupabaseEnabled()) {
    const db = getSupabase();
    const { data, error: readErr } = await db.from('lucky_draw_tickets')
      .select('class_id, student_id, tier, prize_text, drawn_at')
      .eq('ticket_id', ticketId)
      .maybeSingle();
    if (readErr) throw new Error(readErr.message);
    if (!data) throw new Error('Ticket not found.');
    const classId = String(data.class_id);
    const studentId = String(data.student_id);
    if (isLuckyTicketExpired(String(data.drawn_at || ''))) {
      throw new Error('This ticket expired (90-day limit).');
    }
    await archiveLuckyTickets_([{
      ticketId: ticketId,
      classId: classId,
      studentId: studentId,
      tier: String(data.tier || ''),
      prizeText: String(data.prize_text || ''),
      drawnAt: String(data.drawn_at || '')
    }], opts.reason || 'redeem', opts);
    const { error } = await db.from('lucky_draw_tickets').delete().eq('ticket_id', ticketId);
    if (error) throw new Error(error.message);
    afterLuckyDrawWrite(classId);
    return {
      message: 'Ticket removed.',
      ticketId,
      studentId,
      remainingCount: await countStudentTickets(classId, studentId)
    };
  }
  const data = await getSheetRows(LUCKY_DRAW_SHEET);
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === ticketId) {
      const classId = String(data[i][1]);
      const studentId = String(data[i][2]);
      if (isLuckyTicketExpired(String(data[i][5] || ''))) {
        throw new Error('This ticket expired (90-day limit).');
      }
      await deleteRows(LUCKY_DRAW_SHEET, [i + 1]);
      afterLuckyDrawWrite(classId);
      return {
        message: 'Ticket removed.',
        ticketId,
        studentId,
        remainingCount: await countStudentTickets(classId, studentId)
      };
    }
  }
  throw new Error('Ticket not found.');
}

async function countStudentTickets(classId, studentId) {
  const tickets = await listStudentLuckyTickets(classId, studentId);
  return tickets.length;
}

async function findTicketRow_(ticketId) {
  const data = await getSheetRows(LUCKY_DRAW_SHEET);
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === ticketId) {
      return {
        row: i + 1,
        ticketId: String(data[i][0]),
        classId: String(data[i][1]),
        studentId: String(data[i][2]),
        tier: String(data[i][3] || ''),
        prizeText: String(data[i][4] || ''),
        drawnAt: String(data[i][5] || '')
      };
    }
  }
  return null;
}

async function assertStudentInClass_(classId, studentId) {
  classId = String(classId);
  studentId = String(studentId);
  const data = await getSheetRows(STUDENT_LIST_SHEET);
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) !== studentId) continue;
    if (String(data[i][2]) !== classId) {
      throw new Error('Student is not in this class.');
    }
    if (String(data[i][3] || '').trim() !== 'Enrolled') {
      throw new Error('Student is not enrolled.');
    }
    return String(data[i][1] || studentId);
  }
  throw new Error('Student not found.');
}

async function transferLuckyTicket(ticketId, toStudentId, opts) {
  opts = opts || {};
  await ensureLuckyDrawSheet();
  ticketId = String(ticketId);
  toStudentId = String(toStudentId);
  const row = await findTicketRow_(ticketId);
  if (!row) throw new Error('Ticket not found.');
  if (isLuckyTicketExpired(row.drawnAt)) {
    throw new Error('This ticket expired (90-day limit).');
  }
  if (row.studentId === toStudentId) {
    throw new Error('This student already owns the ticket.');
  }
  if (opts.fromStudentId && String(opts.fromStudentId) !== row.studentId) {
    throw new Error('You can only transfer your own tickets.');
  }
  await assertStudentInClass_(row.classId, toStudentId);
  const previousOwner = row.studentId;
  if (isSupabaseEnabled()) {
    const db = getSupabase();
    const { error } = await db.from('lucky_draw_tickets').update({ student_id: toStudentId }).eq('ticket_id', ticketId);
    if (error) throw new Error(error.message);
  } else {
    await updateRange(LUCKY_DRAW_SHEET, 'C' + row.row, [[toStudentId]]);
  }
  afterLuckyDrawWrite(row.classId);
  let log = null;
  try {
    log = await logLuckyTransfer_({
      classId: row.classId,
      ticketId: ticketId,
      fromStudentId: previousOwner,
      toStudentId: toStudentId,
      tier: row.tier,
      prizeText: row.prizeText,
      actorType: opts.actorType || 'teacher',
      actorStudentId: opts.actorStudentId || (opts.actorType === 'student' ? previousOwner : '')
    });
  } catch (err) {
    // Roll ownership back if audit log fails — otherwise tickets "vanish" with no trail.
    console.error('logLuckyTransfer_', err.message || err);
    try {
      if (isSupabaseEnabled()) {
        const db = getSupabase();
        await db.from('lucky_draw_tickets').update({ student_id: previousOwner }).eq('ticket_id', ticketId);
      } else {
        await updateRange(LUCKY_DRAW_SHEET, 'C' + row.row, [[previousOwner]]);
      }
      afterLuckyDrawWrite(row.classId);
    } catch (rollbackErr) {
      console.error('transferLuckyTicket rollback failed', rollbackErr.message || rollbackErr);
    }
    throw new Error('Transfer could not be recorded. Ticket was not moved.');
  }
  return {
    message: 'Ticket transferred.',
    ticketId,
    classId: row.classId,
    fromStudentId: previousOwner,
    toStudentId,
    tier: row.tier,
    prizeText: row.prizeText,
    fromRemainingCount: await countStudentTickets(row.classId, previousOwner),
    toRemainingCount: await countStudentTickets(row.classId, toStudentId),
    transfer: log
  };
}

async function studentTransferLuckyTicket(classId, fromStudentId, ticketId, toStudentId) {
  classId = String(classId);
  fromStudentId = String(fromStudentId);
  toStudentId = String(toStudentId);
  if (fromStudentId === toStudentId) {
    throw new Error('You already own this ticket.');
  }
  await assertStudentInClass_(classId, toStudentId);
  const row = await findTicketRow_(String(ticketId));
  if (!row) throw new Error('Ticket not found.');
  if (String(row.classId) !== classId) {
    throw new Error('Ticket is not in your class.');
  }
  if (isThiefTicket(row)) {
    throw new Error('The Thief cannot be given away — tap Use to steal instead!');
  }
  const remaining = await listStudentLuckyTickets(classId, fromStudentId);
  const result = await transferLuckyTicket(ticketId, toStudentId, {
    fromStudentId: fromStudentId,
    actorType: 'student',
    actorStudentId: fromStudentId
  });
  const after = await listStudentLuckyTickets(classId, fromStudentId);
  return Object.assign({}, result, {
    luckyDraw: {
      totalCount: after.length,
      tickets: groupLuckyTickets(after),
      recipes: listFusionRecipes()
    },
    previousCount: remaining.length
  });
}

async function assertOwnsThiefTicket_(classId, studentId) {
  const owned = await listStudentLuckyTickets(classId, studentId);
  const thief = owned.find(isThiefTicket);
  if (!thief) {
    const err = new Error('You need The Thief ticket to do that.');
    err.code = 'NO_THIEF';
    throw err;
  }
  return thief;
}

/**
 * Classmates + ticket counts for The Thief scout screen.
 */
async function listThiefStealTargets(classId, thiefStudentId) {
  classId = String(classId);
  thiefStudentId = String(thiefStudentId);
  await assertOwnsThiefTicket_(classId, thiefStudentId);

  let classmates = [];
  try {
    const { getEnrolledStudents } = require('./homeworkService');
    classmates = await getEnrolledStudents(classId);
  } catch (e) {
    console.warn('listThiefStealTargets enrolled', e.message || e);
    classmates = [];
  }

  const targets = [];
  for (let i = 0; i < (classmates || []).length; i++) {
    const s = classmates[i];
    const sid = String(s.id || s.studentId || '');
    if (!sid || sid === thiefStudentId) continue;
    const tickets = await listStudentLuckyTickets(classId, sid);
    targets.push({
      id: sid,
      name: String(s.name || sid),
      ticketCount: tickets.length,
      hasTickets: tickets.length > 0
    });
  }
  targets.sort(function(a, b) {
    if (a.hasTickets !== b.hasTickets) return a.hasTickets ? -1 : 1;
    return String(a.name).localeCompare(String(b.name));
  });
  return { ok: true, targets: targets };
}

/**
 * Peek a classmate’s tickets (only while holding The Thief).
 */
async function peekThiefTargetTickets(classId, thiefStudentId, targetStudentId) {
  classId = String(classId);
  thiefStudentId = String(thiefStudentId);
  targetStudentId = String(targetStudentId);
  if (thiefStudentId === targetStudentId) {
    throw new Error('You cannot steal from yourself.');
  }
  await assertOwnsThiefTicket_(classId, thiefStudentId);
  const name = await assertStudentInClass_(classId, targetStudentId);
  const tickets = await listStudentLuckyTickets(classId, targetStudentId);
  return {
    ok: true,
    studentId: targetStudentId,
    studentName: name,
    ticketCount: tickets.length,
    tickets: groupLuckyTickets(tickets)
  };
}

/**
 * Consume The Thief and steal one classmate ticket.
 */
async function useThiefSteal(classId, thiefStudentId, thiefTicketId, targetTicketId) {
  classId = String(classId);
  thiefStudentId = String(thiefStudentId);
  thiefTicketId = String(thiefTicketId || '');
  targetTicketId = String(targetTicketId || '');
  if (!thiefTicketId || !targetTicketId) {
    throw new Error('thiefTicketId and targetTicketId are required.');
  }

  const owned = await listStudentLuckyTickets(classId, thiefStudentId);
  const thiefTicket = owned.find(function(t) {
    return String(t.ticketId) === thiefTicketId && isThiefTicket(t);
  });
  if (!thiefTicket) {
    throw new Error('The Thief ticket was not found in your inventory.');
  }

  const targetRow = await findTicketRow_(targetTicketId);
  if (!targetRow) throw new Error('That ticket was not found.');
  if (String(targetRow.classId) !== classId) {
    throw new Error('That ticket is not in your class.');
  }
  if (isLuckyTicketExpired(targetRow.drawnAt)) {
    throw new Error('That ticket already expired.');
  }
  if (String(targetRow.studentId) === thiefStudentId) {
    throw new Error('You already own that ticket.');
  }
  if (isThiefTicket(targetRow)) {
    throw new Error('You cannot steal another Thief — pick a different card.');
  }

  const victimId = String(targetRow.studentId);
  const victimName = await assertStudentInClass_(classId, victimId);
  const stolenTier = targetRow.tier;
  const stolenPrize = targetRow.prizeText;

  const transfer = await transferLuckyTicket(targetTicketId, thiefStudentId, {
    fromStudentId: victimId,
    actorType: 'thief',
    actorStudentId: thiefStudentId
  });

  try {
    await redeemLuckyTicket(thiefTicketId, {
      reason: 'thief_used',
      actorType: 'student',
      actorStudentId: thiefStudentId
    });
  } catch (err) {
    console.error('useThiefSteal redeem thief failed — rolling back steal', err.message || err);
    try {
      await transferLuckyTicket(targetTicketId, victimId, {
        fromStudentId: thiefStudentId,
        actorType: 'thief_rollback',
        actorStudentId: thiefStudentId
      });
    } catch (rollbackErr) {
      console.error('useThiefSteal rollback failed', rollbackErr.message || rollbackErr);
    }
    throw new Error('Could not use The Thief. Steal was cancelled.');
  }

  // Victim sees an in-list Lucky Draw notice (not messenger).
  // transfer.transfer holds the audit row with transferId.

  const after = await listStudentLuckyTickets(classId, thiefStudentId);
  return {
    ok: true,
    message: 'Stolen! ' + (stolenTier || 'Ticket') + ' “' + (stolenPrize || '') + '” is yours now.',
    stolen: {
      ticketId: targetTicketId,
      tier: stolenTier,
      prizeText: stolenPrize,
      fromStudentId: victimId,
      fromStudentName: victimName
    },
    transfer: transfer,
    luckyDraw: {
      totalCount: after.length,
      tickets: groupLuckyTickets(after),
      recipes: listFusionRecipes()
    }
  };
}

/**
 * Unacked Thief steal notices for the victim's Lucky Draw list.
 */
async function listThiefVictimNotices(classId, studentId) {
  classId = String(classId);
  studentId = String(studentId);
  if (!isSupabaseEnabled()) return [];
  const db = getSupabase();
  const { data, error } = await db
    .from('lucky_draw_transfers')
    .select('transfer_id, transferred_at, tier, prize_text, actor_type, from_student_id, victim_acked_at')
    .eq('class_id', classId)
    .eq('from_student_id', studentId)
    .eq('actor_type', 'thief')
    .is('victim_acked_at', null)
    .order('transferred_at', { ascending: false })
    .limit(20);
  if (error) throw new Error(error.message);
  return (data || []).map(function(r) {
    const tier = String(r.tier || '');
    const prize = String(r.prize_text || 'Lucky Draw');
    const label = (tier ? tier + ' ' : '') + '“' + prize + '”';
    return {
      noticeId: String(r.transfer_id),
      transferId: String(r.transfer_id),
      tier: tier,
      prizeText: prize,
      transferredAt: r.transferred_at ? String(r.transferred_at) : '',
      message: 'A Thief stole your ' + label + ' card!'
    };
  });
}

async function ackThiefVictimNotice(classId, studentId, noticeId) {
  classId = String(classId);
  studentId = String(studentId);
  noticeId = String(noticeId || '').trim();
  if (!noticeId) throw new Error('noticeId is required.');
  if (!isSupabaseEnabled()) {
    return { ok: true, notices: [] };
  }
  const db = getSupabase();
  const { data, error } = await db
    .from('lucky_draw_transfers')
    .update({ victim_acked_at: new Date().toISOString() })
    .eq('transfer_id', noticeId)
    .eq('class_id', classId)
    .eq('from_student_id', studentId)
    .eq('actor_type', 'thief')
    .is('victim_acked_at', null)
    .select('transfer_id');
  if (error) throw new Error(error.message);
  if (!data || !data.length) {
    throw new Error('Notice not found or already dismissed.');
  }
  const notices = await listThiefVictimNotices(classId, studentId);
  return { ok: true, notices: notices };
}

async function getLuckyDrawCountsByClass(classId) {
  await ensureLuckyDrawSheet();
  classId = String(classId);
  const data = await getSheetRows(LUCKY_DRAW_SHEET);
  const counts = {};
  const nowMs = Date.now();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][1]) !== classId) continue;
    const drawnAt = String(data[i][5] || '');
    if (isLuckyTicketExpired(drawnAt, nowMs)) continue;
    const sid = String(data[i][2]);
    counts[sid] = (counts[sid] || 0) + 1;
  }
  return counts;
}

async function deleteLuckyTicketsOwned_(classId, studentId, ticketIds, opts) {
  opts = opts || {};
  classId = String(classId);
  studentId = String(studentId);
  const idSet = new Set(ticketIds.map(String));
  if (isSupabaseEnabled()) {
    const db = getSupabase();
    const { data, error: readErr } = await db.from('lucky_draw_tickets')
      .select('ticket_id, class_id, student_id, tier, prize_text, drawn_at')
      .in('ticket_id', Array.from(idSet));
    if (readErr) throw new Error(readErr.message);
    const rows = data || [];
    if (rows.length !== idSet.size) throw new Error('One or more tickets were not found.');
    for (const row of rows) {
      if (String(row.class_id) !== classId || String(row.student_id) !== studentId) {
        throw new Error('You can only upgrade your own tickets.');
      }
    }
    await archiveLuckyTickets_(rows.map(function(row) {
      return {
        ticketId: String(row.ticket_id),
        classId: String(row.class_id),
        studentId: String(row.student_id),
        tier: String(row.tier || ''),
        prizeText: String(row.prize_text || ''),
        drawnAt: String(row.drawn_at || '')
      };
    }), opts.reason || 'fuse', opts);
    const { error } = await db.from('lucky_draw_tickets').delete().in('ticket_id', Array.from(idSet));
    if (error) throw new Error(error.message);
    afterLuckyDrawWrite(classId);
    return rows.map(function(row) {
      return { ticketId: String(row.ticket_id), tier: String(row.tier || '') };
    });
  }

  const data = await getSheetRows(LUCKY_DRAW_SHEET);
  const matched = [];
  const rowsToDelete = [];
  for (let i = 1; i < data.length; i++) {
    const tid = String(data[i][0]);
    if (!idSet.has(tid)) continue;
    if (String(data[i][1]) !== classId || String(data[i][2]) !== studentId) {
      throw new Error('You can only upgrade your own tickets.');
    }
    matched.push({ ticketId: tid, tier: String(data[i][3] || '') });
    rowsToDelete.push(i + 1);
  }
  if (matched.length !== idSet.size) throw new Error('One or more tickets were not found.');
  rowsToDelete.sort(function(a, b) { return b - a; });
  await deleteRows(LUCKY_DRAW_SHEET, rowsToDelete);
  afterLuckyDrawWrite(classId);
  return matched;
}

async function loadFusionPrizeConfig_() {
  try {
    const { getLuckyDrawConfig } = require('./luckyDrawConfigService');
    return await getLuckyDrawConfig();
  } catch (e) {
    return null;
  }
}

function pickPrizeFromConfig_(config, tierName) {
  const want = canonicalTierName(tierName).toLowerCase();
  const tier = config && (config.tiers || []).find(function(t) {
    return canonicalTierName(t.name).toLowerCase() === want
      && t.active !== false
      && Array.isArray(t.items)
      && t.items.length;
  });
  if (tier) {
    return {
      tierName: String(tier.name || canonicalTierName(tierName)),
      prizeText: tier.items[Math.floor(Math.random() * tier.items.length)]
    };
  }
  const canon = canonicalTierName(tierName);
  const fallback = FUSION_PRIZE_FALLBACKS[canon] || ['Mystery Prize'];
  return {
    tierName: canon,
    prizeText: fallback[Math.floor(Math.random() * fallback.length)]
  };
}

async function pickPrizeForTier_(tierName) {
  const want = canonicalTierName(tierName).toLowerCase();
  try {
    const { getLuckyDrawConfig } = require('./luckyDrawConfigService');
    const config = await getLuckyDrawConfig();
    const tier = (config.tiers || []).find(function(t) {
      return canonicalTierName(t.name).toLowerCase() === want
        && t.active !== false
        && Array.isArray(t.items)
        && t.items.length;
    });
    if (tier) {
      return {
        tierName: String(tier.name || canonicalTierName(tierName)),
        prizeText: tier.items[Math.floor(Math.random() * tier.items.length)]
      };
    }
  } catch (e) { /* fall through */ }
  const canon = canonicalTierName(tierName);
  const fallback = FUSION_PRIZE_FALLBACKS[canon] || ['Mystery Prize'];
  return {
    tierName: canon,
    prizeText: fallback[Math.floor(Math.random() * fallback.length)]
  };
}

/**
 * Plan batch fusions from selected tickets (no cascading of newly created tickets).
 * Example: 9 Common → 3 Rare; 3 Common + 3 Rare → 1 Rare + 1 Unique.
 * @param {{ ticketId: string, tier: string }[]} selected
 */
function planLuckyFusions(selected) {
  const byTier = {};
  (selected || []).forEach(function(t) {
    const tier = canonicalTierName(t && t.tier);
    if (!tier) return;
    const key = tier.toLowerCase();
    if (!byTier[key]) byTier[key] = { tier: tier, tickets: [] };
    byTier[key].tickets.push(t);
  });

  const plans = [];
  let totalSets = 0;
  FUSION_RECIPES.forEach(function(recipe) {
    const bucket = byTier[recipe.from.toLowerCase()];
    if (!bucket || !bucket.tickets.length) return;
    const count = bucket.tickets.length;
    const sets = Math.floor(count / recipe.need);
    const consume = sets * recipe.need;
    const leftover = count - consume;
    if (sets <= 0) {
      plans.push({
        from: recipe.from,
        to: recipe.to,
        need: recipe.need,
        sets: 0,
        consume: 0,
        leftover: count,
        ticketIds: []
      });
      return;
    }
    const used = bucket.tickets.slice(0, consume);
    plans.push({
      from: recipe.from,
      to: recipe.to,
      need: recipe.need,
      sets: sets,
      consume: consume,
      leftover: leftover,
      ticketIds: used.map(function(t) { return String(t.ticketId); })
    });
    totalSets += sets;
  });

  return {
    plans: plans.filter(function(p) { return p.sets > 0; }),
    leftovers: plans.filter(function(p) { return p.sets <= 0 && p.leftover > 0; }),
    totalSets: totalSets,
    consumedIds: plans.reduce(function(acc, p) {
      return acc.concat(p.ticketIds || []);
    }, [])
  };
}

function formatFusionPlanMessage(plans) {
  const bits = (plans || []).map(function(p) {
    return p.consume + ' ' + p.from + ' → ' + p.sets + ' ' + p.to;
  });
  if (!bits.length) return 'No complete upgrade sets selected.';
  return bits.join(' · ') + '!';
}

/**
 * Fuse selected tickets in batch (student self-service).
 * Multiple complete sets and mixed tiers are allowed in one request.
 * Newly created tickets are NOT cascaded in the same request.
 * @param {string[]} ticketIds
 */
async function fuseLuckyTickets(classId, studentId, ticketIds) {
  classId = String(classId);
  studentId = String(studentId);
  if (!Array.isArray(ticketIds) || !ticketIds.length) {
    throw new Error('Select tickets to upgrade.');
  }
  const uniqueIds = Array.from(new Set(ticketIds.map(String).filter(Boolean)));
  if (uniqueIds.length !== ticketIds.length) {
    throw new Error('Duplicate ticket selected.');
  }

  const owned = await listStudentLuckyTickets(classId, studentId);
  const byId = new Map(owned.map(function(t) { return [String(t.ticketId), t]; }));
  const selected = uniqueIds.map(function(id) {
    const t = byId.get(id);
    if (!t) throw new Error('Ticket not found: ' + id);
    return t;
  });

  const planned = planLuckyFusions(selected);
  if (!planned.totalSets) {
    const tip = selected[0] ? findFusionRecipe(selected[0].tier) : null;
    if (tip) {
      throw new Error(
        'Select complete sets to upgrade (e.g. ' + tip.need + ' ' + tip.from +
          ' → 1 ' + tip.to + ', or multiples like ' + (tip.need * 3) + ' → 3).'
      );
    }
    throw new Error('Selected tickets cannot be upgraded further.');
  }

  // Pick every prize from one config read, then insert in bulk.
  // Per-ticket saves were ~1s each, so a big fuse sat on "Fusing…" for 20s.
  const prizeConfig = await loadFusionPrizeConfig_();
  const prizeJobs = [];
  for (let i = 0; i < planned.plans.length; i++) {
    const plan = planned.plans[i];
    for (let s = 0; s < plan.sets; s++) {
      const picked = pickPrizeFromConfig_(prizeConfig, plan.to);
      prizeJobs.push({
        tier: picked.tierName,
        prizeText: picked.prizeText,
        fromTier: plan.from,
        toTier: plan.to
      });
    }
  }

  // Create every upgraded ticket first, then consume inputs.
  // Never delete-before-insert: a failed save after delete permanently loses tickets.
  const created = [];
  try {
    const BULK = 20;
    for (let i = 0; i < prizeJobs.length; i += BULK) {
      const slice = prizeJobs.slice(i, i + BULK);
      const saved = await saveLuckyDrawTicketsBulk(classId, studentId, slice);
      (saved.tickets || []).forEach(function(ticket, idx) {
        const job = slice[idx] || {};
        created.push({
          ticketId: ticket.ticketId,
          tier: ticket.tier,
          prizeText: ticket.prizeText,
          drawnAt: ticket.drawnAt,
          expiresAt: saved.expiresAt || '',
          expiresInDays: luckyExpiresInDays(ticket.drawnAt),
          ttlDays: LUCKY_TICKET_TTL_DAYS,
          fromTier: job.fromTier || '',
          toTier: job.toTier || ''
        });
      });
    }
    await deleteLuckyTicketsOwned_(classId, studentId, planned.consumedIds, {
      reason: 'fuse',
      actorType: 'student',
      actorStudentId: studentId
    });
  } catch (err) {
    for (let r = 0; r < created.length; r++) {
      try {
        await redeemLuckyTicket(created[r].ticketId, { reason: 'fuse_rollback' });
      } catch (rollbackErr) {
        console.error('fuseLuckyTickets rollback failed', rollbackErr.message || rollbackErr);
      }
    }
    throw err;
  }

  const remaining = await listStudentLuckyTickets(classId, studentId);
  const message = formatFusionPlanMessage(planned.plans);
  const first = created[0] || null;

  return {
    message: message,
    consumed: planned.consumedIds,
    fusions: planned.plans.map(function(p) {
      return {
        fromTier: p.from,
        toTier: p.to,
        need: p.need,
        sets: p.sets,
        consume: p.consume,
        leftover: p.leftover
      };
    }),
    // Backward-compatible single-ticket fields (first forged ticket).
    fromTier: first ? first.fromTier : (planned.plans[0] && planned.plans[0].from) || '',
    toTier: first ? first.toTier : (planned.plans[0] && planned.plans[0].to) || '',
    need: planned.plans[0] ? planned.plans[0].need : 0,
    ticket: first,
    tickets: created,
    ticketCount: remaining.length,
    luckyDraw: {
      totalCount: remaining.length,
      tickets: groupLuckyTickets(remaining),
      sellPrices: listTicketSellPrices(),
      recipes: listFusionRecipes()
    },
    recipes: listFusionRecipes(),
    sellPrices: listTicketSellPrices()
  };
}

/**
 * Student bulk-sells owned Lucky Draw tickets for dollars.
 * @param {string[]} ticketIds
 */
async function sellLuckyTickets(classId, studentId, ticketIds, opts) {
  opts = opts || {};
  classId = String(classId);
  studentId = String(studentId);
  if (!Array.isArray(ticketIds) || !ticketIds.length) {
    throw new Error('Select tickets to sell.');
  }
  const uniqueIds = Array.from(new Set(ticketIds.map(String).filter(Boolean)));
  if (!uniqueIds.length) throw new Error('Select tickets to sell.');
  if (uniqueIds.length !== ticketIds.length) {
    throw new Error('Duplicate ticket selected.');
  }

  const owned = await listStudentLuckyTickets(classId, studentId);
  const byId = new Map(owned.map(function(t) { return [String(t.ticketId), t]; }));
  const selected = uniqueIds.map(function(id) {
    const t = byId.get(id);
    if (!t) throw new Error('Ticket not found: ' + id);
    return t;
  });

  let total = 0;
  const sold = selected.map(function(t) {
    const price = ticketSellPrice(t.tier);
    total += price;
    return {
      ticketId: t.ticketId,
      tier: canonicalTierName(t.tier) || t.tier,
      prizeText: t.prizeText,
      price: price
    };
  });
  // Avoid float dust (e.g. 0.5 + 0.5)
  total = Math.round(total * 100) / 100;

  await deleteLuckyTicketsOwned_(classId, studentId, uniqueIds, {
    reason: opts.reason || 'sell',
    actorType: opts.actorType || 'student',
    actorStudentId: opts.actorStudentId || studentId
  });

  let newBalance = await getStudentDollarBalance(studentId);
  if (total > 0) {
    const note = opts.note
      ? opts.note + ': ' + sold.length + ' ticket' + (sold.length === 1 ? '' : 's') + ' (+$' + total + ')'
      : ('Sold ' + sold.length + ' Lucky Draw ticket' + (sold.length === 1 ? '' : 's') + ' (+$' + total + ')');
    const adj = await applyDollarAdjustment(
      classId,
      studentId,
      total,
      note
    );
    newBalance = adj.newBalance;
  }

  const remaining = await listStudentLuckyTickets(classId, studentId);
  return {
    message: sold.length + ' ticket' + (sold.length === 1 ? '' : 's') +
      ' sold for $' + total + '.',
    sold: sold,
    total: total,
    ticketCount: remaining.length,
    dollars: newBalance,
    balance: newBalance,
    sellPrices: listTicketSellPrices(),
    luckyDraw: {
      totalCount: remaining.length,
      tickets: groupLuckyTickets(remaining),
      recipes: listFusionRecipes()
    }
  };
}

async function executeUnluckyDraw(classId, studentId, opts) {
  opts = opts || {};
  classId = String(classId || '');
  studentId = String(studentId || '');
  if (!classId || !studentId) {
    throw new Error('classId and studentId are required.');
  }
  await assertStudentInClass_(classId, studentId);

  const tickets = await listStudentLuckyTickets(classId, studentId);
  const balance = await getStudentDollarBalance(studentId);

  if (tickets.length > 0) {
    // Shield fires first: consume itself, keep every other ticket safe.
    const shield = findUnluckyDrawShield_(tickets);
    if (shield) {
      const redeemed = await redeemLuckyTicket(shield.ticketId, {
        reason: 'unlucky_shield',
        actorType: 'student',
        actorStudentId: studentId
      });
      const protectedCount = Math.max(0, tickets.length - 1);
      return {
        mode: 'shield',
        shield: {
          ticketId: shield.ticketId,
          tier: shield.tier,
          prizeText: shield.prizeText,
          drawnAt: shield.drawnAt
        },
        protectedCount: protectedCount,
        remainingCount: redeemed.remainingCount,
        dollars: balance,
        message: protectedCount > 0
          ? 'Unlucky Draw Shield activated! ' + protectedCount + ' ticket' +
            (protectedCount === 1 ? '' : 's') + ' protected.'
          : 'Unlucky Draw Shield activated and burned out.'
      };
    }
  }

  const canTicket = tickets.length > 0;
  const allowNegative = !!opts.allowNegative;
  const canDollar = allowNegative || balance > 0;

  // 50/50 ticket vs dollars when both are possible; otherwise take what's available.
  let preferTicket = canTicket;
  if (canTicket && canDollar) {
    preferTicket = Math.random() < 0.5;
  } else if (!canTicket && canDollar) {
    preferTicket = false;
  }

  if (preferTicket && canTicket) {
    const pick = pickUnluckyTicketWeighted_(tickets);
    const redeemed = await redeemLuckyTicket(pick.ticketId, {
      reason: 'unlucky_destroy',
      actorType: 'student',
      actorStudentId: studentId
    });
    return {
      mode: 'ticket',
      ticket: {
        ticketId: pick.ticketId,
        tier: pick.tier,
        prizeText: pick.prizeText,
        drawnAt: pick.drawnAt
      },
      remainingCount: redeemed.remainingCount,
      dollars: balance,
      message: 'Ticket destroyed.'
    };
  }

  const rolled = rollUnluckyDollarAmount_();
  const amount = allowNegative ? rolled : Math.min(rolled, Math.max(0, balance));
  if (amount <= 0) {
    // Prefer a ticket if dollars can't be taken — keep the void dangerous.
    if (canTicket) {
      const pick = pickUnluckyTicketWeighted_(tickets);
      const redeemed = await redeemLuckyTicket(pick.ticketId, {
        reason: 'unlucky_destroy',
        actorType: 'student',
        actorStudentId: studentId
      });
      return {
        mode: 'ticket',
        ticket: {
          ticketId: pick.ticketId,
          tier: pick.tier,
          prizeText: pick.prizeText,
          drawnAt: pick.drawnAt
        },
        remainingCount: redeemed.remainingCount,
        dollars: balance,
        message: 'Ticket destroyed.'
      };
    }
    return {
      mode: 'dollars',
      amount: 0,
      rolled: rolled,
      previousBalance: balance,
      newBalance: balance,
      remainingCount: tickets.length,
      message: 'No tickets and no dollars to steal.'
    };
  }

  const { newBalance } = await applyDollarAdjustment(
    classId,
    studentId,
    -amount,
    'Unlucky Draw penalty (−$' + amount + ')'
  );
  return {
    mode: 'dollars',
    amount: amount,
    rolled: rolled,
    previousBalance: balance,
    newBalance: newBalance,
    remainingCount: tickets.length,
    message: 'Dollars stolen by the shadows.'
  };
}

/** Seoul calendar day when every held Lucky Draw ticket is force-sold before Market Day. */
const MARKET_DAY_SELL_DATE = '2026-12-15';

function seoulYmd(now) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now || new Date());
}

async function listActiveLuckyTicketOwners() {
  const db = getSupabase();
  const pageSize = 1000;
  const groups = {};
  const nowMs = Date.now();
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from('lucky_draw_tickets')
      .select('ticket_id, class_id, student_id, drawn_at')
      .order('ticket_id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message || 'Could not load Lucky Draw tickets.');
    const chunk = data || [];
    chunk.forEach(function(row) {
      const drawnAt = row.drawn_at ? String(row.drawn_at) : '';
      if (isLuckyTicketExpired(drawnAt, nowMs)) return;
      const classId = String(row.class_id || '');
      const studentId = String(row.student_id || '');
      if (!classId || !studentId || !row.ticket_id) return;
      const key = classId + '\n' + studentId;
      if (!groups[key]) groups[key] = { classId: classId, studentId: studentId, ticketIds: [] };
      groups[key].ticketIds.push(String(row.ticket_id));
    });
    if (chunk.length < pageSize) break;
  }
  return Object.keys(groups).map(function(key) { return groups[key]; });
}

async function forceSellAllLuckyTickets() {
  if (!isSupabaseEnabled()) return { ok: false, reason: 'no_supabase' };
  const owners = await listActiveLuckyTicketOwners();
  let students = 0;
  let tickets = 0;
  let dollars = 0;
  const errors = [];
  for (let i = 0; i < owners.length; i++) {
    const owner = owners[i];
    try {
      const sold = await sellLuckyTickets(owner.classId, owner.studentId, owner.ticketIds, {
        reason: 'market_day_sell',
        actorType: 'system',
        note: 'Market Day sell (Dec 15)'
      });
      students += 1;
      tickets += sold.sold.length;
      dollars = Math.round((dollars + sold.total) * 100) / 100;
    } catch (error) {
      errors.push(owner.studentId + ': ' + (error.message || error));
      console.error('[market-day-sell]', owner.studentId, error.message || error);
    }
  }
  return { ok: errors.length === 0, students: students, tickets: tickets, dollars: dollars, errors: errors };
}

let marketDaySellRunning = false;

function startMarketDayTicketSellScheduler() {
  async function tick() {
    if (seoulYmd() !== MARKET_DAY_SELL_DATE) return;
    if (marketDaySellRunning) return;
    marketDaySellRunning = true;
    try {
      const result = await forceSellAllLuckyTickets();
      if (result && (result.tickets || (result.errors && result.errors.length))) {
        console.log('[market-day-sell]', JSON.stringify({
          students: result.students,
          tickets: result.tickets,
          dollars: result.dollars,
          errors: result.errors ? result.errors.length : 0
        }));
      }
    } catch (error) {
      console.error('[market-day-sell]', error.message || error);
    } finally {
      marketDaySellRunning = false;
    }
  }
  setTimeout(function() { tick(); }, 20000);
  setInterval(function() { tick(); }, 10 * 60 * 1000);
  console.log('[market-day-sell] scheduler armed for ' + MARKET_DAY_SELL_DATE + ' (Seoul)');
}

module.exports = {
  FUSION_RECIPES,
  LUCKY_TICKET_TTL_DAYS,
  LUCKY_DRAW_PURCHASE_COST,
  STUDENT_LUCKY_SPIN_REASON,
  groupLuckyTickets,
  saveLuckyDrawTicket,
  purchaseLuckyDrawTicket,
  saveLuckyDrawTicketsBulk,
  purchaseLuckyDrawTicketsBulk,
  LUCKY_BULK_MAX,
  studentPurchaseLuckyDraw,
  getStudentLuckySpinStatus,
  listStudentLuckyTickets,
  redeemLuckyTicket,
  transferLuckyTicket,
  studentTransferLuckyTicket,
  listThiefStealTargets,
  peekThiefTargetTickets,
  useThiefSteal,
  listThiefVictimNotices,
  ackThiefVictimNotice,
  isThiefTicket,
  listLuckyTransfersForClass,
  getLuckyDrawCountsByClass,
  countStudentTickets,
  findFusionRecipe,
  listFusionRecipes,
  planLuckyFusions,
  formatFusionPlanMessage,
  fuseLuckyTickets,
  sellLuckyTickets,
  ticketSellPrice,
  listTicketSellPrices,
  TICKET_SELL_PRICE,
  executeUnluckyDraw,
  forceSellAllLuckyTickets,
  startMarketDayTicketSellScheduler,
  MARKET_DAY_SELL_DATE,
  isLuckyTicketExpired,
  enrichLuckyTicket,
  formatLuckyExpiresAt,
  pickPrizeForTier: pickPrizeForTier_,
  rollLuckyPrize: rollLuckyPrize_
};
