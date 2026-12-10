/**
 * Teacher Activity feed — aggregate student portal actions + append-only log.
 */
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');

const STUDENT_LUCKY_SPIN_REASON_PREFIX = 'Student Lucky Draw';

function requireDb() {
  if (!isSupabaseEnabled()) throw new Error('Activity feed requires Supabase.');
  return getSupabase();
}

function sinceIso(days) {
  const d = Math.max(1, Math.min(60, Math.round(Number(days) || 14)));
  return new Date(Date.now() - d * 24 * 60 * 60 * 1000).toISOString();
}

function newActivityId(kind) {
  return 'ACT_' + String(kind || 'x').slice(0, 12) + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

async function logStudentActivity(opts) {
  opts = opts || {};
  if (!isSupabaseEnabled()) return null;
  const db = getSupabase();
  const studentId = String(opts.studentId || '').trim();
  const kind = String(opts.kind || '').trim();
  if (!studentId || !kind) return null;
  const row = {
    id: opts.id || newActivityId(kind),
    created_at: opts.createdAt || new Date().toISOString(),
    class_id: opts.classId ? String(opts.classId) : null,
    student_id: studentId,
    student_name: String(opts.studentName || '').trim(),
    kind: kind,
    title: String(opts.title || kind).trim(),
    detail: String(opts.detail || '').trim(),
    meta: opts.meta && typeof opts.meta === 'object' ? opts.meta : {}
  };
  const { error } = await db.from('student_activity_log').insert(row);
  if (error) {
    console.error('logStudentActivity', error.message || error);
    return null;
  }
  return row;
}

function pushEvent(out, ev) {
  if (!ev || !ev.at) return;
  out.push({
    id: ev.id || (ev.kind + '_' + ev.at + '_' + (ev.studentId || '')),
    at: ev.at,
    classId: ev.classId || null,
    studentId: String(ev.studentId || ''),
    studentName: String(ev.studentName || ''),
    kind: String(ev.kind || 'other'),
    title: String(ev.title || ''),
    detail: String(ev.detail || ''),
    meta: ev.meta || {}
  });
}

async function listTeacherActivity(opts) {
  const db = requireDb();
  opts = opts || {};
  const since = sinceIso(opts.days);
  const classId = opts.classId ? String(opts.classId).trim() : '';
  const studentId = opts.studentId ? String(opts.studentId).trim() : '';
  const limit = Math.max(20, Math.min(400, Math.round(Number(opts.limit) || 200)));
  const events = [];

  // Name map for students we encounter
  let nameQ = db.from('students').select('id, name, class_id');
  if (classId) nameQ = nameQ.eq('class_id', classId);
  if (studentId) nameQ = nameQ.eq('id', studentId);
  const { data: studentRows } = await nameQ;
  const nameById = {};
  const classById = {};
  (studentRows || []).forEach(function(r) {
    nameById[String(r.id)] = String(r.name || '');
    classById[String(r.id)] = String(r.class_id || '');
  });
  const scopedIds = Object.keys(nameById);

  // Explicit activity log (promotions, etc.)
  let logQ = db.from('student_activity_log')
    .select('*')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (classId) logQ = logQ.eq('class_id', classId);
  if (studentId) logQ = logQ.eq('student_id', studentId);
  const { data: logRows } = await logQ;
  (logRows || []).forEach(function(r) {
    pushEvent(events, {
      id: r.id,
      at: r.created_at,
      classId: r.class_id,
      studentId: r.student_id,
      studentName: r.student_name || nameById[String(r.student_id)] || '',
      kind: r.kind,
      title: r.title,
      detail: r.detail,
      meta: r.meta || {}
    });
  });

  // Dollar transactions (Lucky Draw spend, vocab bonuses, teacher adjusts, etc.)
  let dxQ = db.from('dollar_transactions')
    .select('created_at, class_id, student_id, amount, new_balance, reason')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (classId) dxQ = dxQ.eq('class_id', classId);
  if (studentId) dxQ = dxQ.eq('student_id', studentId);
  const { data: dxRows } = await dxQ;
  (dxRows || []).forEach(function(r) {
    const sid = String(r.student_id || '');
    if (scopedIds.length && !nameById[sid] && !studentId) return;
    const reason = String(r.reason || '');
    const amount = Number(r.amount) || 0;
    let kind = 'dollar';
    let title = 'Dollar adjustment';
    if (reason.indexOf(STUDENT_LUCKY_SPIN_REASON_PREFIX) === 0 || /Student Lucky Draw/i.test(reason)) {
      kind = 'lucky_spin';
      title = 'Lucky Draw spin ($3)';
    } else if (/Vocab daily quest/i.test(reason)) {
      kind = 'vocab_dollar';
      title = 'Vocab tier dollar bonus';
    } else if (amount < 0) {
      title = 'Spent $' + Math.abs(amount);
    } else if (amount > 0) {
      title = 'Received $' + amount;
    }
    pushEvent(events, {
      id: 'dx_' + sid + '_' + r.created_at + '_' + amount,
      at: r.created_at,
      classId: r.class_id || classById[sid] || null,
      studentId: sid,
      studentName: nameById[sid] || '',
      kind: kind,
      title: title,
      detail: reason + (r.new_balance != null ? ' · balance $' + r.new_balance : ''),
      meta: { amount: amount, reason: reason, newBalance: r.new_balance }
    });
  });

  // Lucky Draw tickets (includes vocab rewards + paid spins)
  let tkQ = db.from('lucky_draw_tickets')
    .select('ticket_id, class_id, student_id, tier, prize_text, drawn_at')
    .gte('drawn_at', since)
    .order('drawn_at', { ascending: false })
    .limit(limit);
  if (classId) tkQ = tkQ.eq('class_id', classId);
  if (studentId) tkQ = tkQ.eq('student_id', studentId);
  const { data: tkRows } = await tkQ;
  (tkRows || []).forEach(function(r) {
    const sid = String(r.student_id || '');
    if (scopedIds.length && !nameById[sid] && !studentId) return;
    pushEvent(events, {
      id: 'ldt_' + (r.ticket_id || (sid + '_' + r.drawn_at)),
      at: r.drawn_at,
      classId: r.class_id || classById[sid] || null,
      studentId: sid,
      studentName: nameById[sid] || '',
      kind: 'lucky_ticket',
      title: 'Lucky Draw ticket: ' + (r.tier || 'Prize'),
      detail: r.prize_text ? ('“' + r.prize_text + '”') : '',
      meta: { tier: r.tier, prizeText: r.prize_text, ticketId: r.ticket_id }
    });
  });

  // Vocab daily progress (set completions)
  let vq = db.from('vocab_daily_progress')
    .select('student_id, class_id, quest_date, test_passed, test_score, sessions_completed, completed_at, updated_at, reward_ticket_id')
    .eq('tenant_id', require('./vocabTenant').VOCAB_TENANT_ID)
    .order('updated_at', { ascending: false })
    .limit(limit * 2);
  if (classId) vq = vq.eq('class_id', classId);
  if (studentId) vq = vq.eq('student_id', studentId);
  const { data: vpRows } = await vq;
  (vpRows || []).forEach(function(r) {
    if (!r.test_passed) return;
    const at = r.completed_at || r.updated_at;
    if (!at || String(at) < since) return;
    const sid = String(r.student_id || '');
    if (scopedIds.length && !nameById[sid] && !studentId) return;
    const sessions = Number(r.sessions_completed) || 0;
    pushEvent(events, {
      id: 'vocab_' + sid + '_' + r.quest_date + '_' + sessions,
      at: at,
      classId: r.class_id || classById[sid] || null,
      studentId: sid,
      studentName: nameById[sid] || '',
      kind: 'vocab_set',
      title: 'Vocab set completed',
      detail: 'Score ' + (r.test_score != null ? r.test_score + '%' : '—') +
        (sessions ? (' · ' + sessions + ' set' + (sessions === 1 ? '' : 's') + ' today') : '') +
        (r.quest_date ? (' · ' + r.quest_date) : ''),
      meta: {
        questDate: r.quest_date,
        testScore: r.test_score,
        sessionsCompleted: sessions,
        rewardTicketId: r.reward_ticket_id
      }
    });
  });

  // Placement finished
  let plQ = db.from('vocab_student_state')
    .select('student_id, tier_name, grade_level, placement_at, placement_accuracy')
    .eq('tenant_id', require('./vocabTenant').VOCAB_TENANT_ID)
    .not('placement_at', 'is', null)
    .gte('placement_at', since)
    .order('placement_at', { ascending: false })
    .limit(limit);
  if (studentId) plQ = plQ.eq('student_id', studentId);
  const { data: plRows } = await plQ;
  (plRows || []).forEach(function(r) {
    const sid = String(r.student_id || '');
    if (classId && classById[sid] && classById[sid] !== classId) return;
    if (scopedIds.length && !nameById[sid] && !studentId) return;
    pushEvent(events, {
      id: 'place_' + sid + '_' + r.placement_at,
      at: r.placement_at,
      classId: classById[sid] || null,
      studentId: sid,
      studentName: nameById[sid] || '',
      kind: 'vocab_placement',
      title: 'Placement finished → ' + (r.tier_name || ('Grade ' + r.grade_level)),
      detail: r.placement_accuracy != null
        ? ('Accuracy ' + r.placement_accuracy + '%' + (r.grade_level != null ? ' · Grade ' + r.grade_level : ''))
        : (r.grade_level != null ? ('Grade ' + r.grade_level) : ''),
      meta: { tierName: r.tier_name, gradeLevel: r.grade_level, accuracy: r.placement_accuracy }
    });
  });

  // Dedupe near-identical ids, sort newest first
  const seen = {};
  const unique = [];
  events.forEach(function(ev) {
    if (seen[ev.id]) return;
    seen[ev.id] = true;
    unique.push(ev);
  });
  unique.sort(function(a, b) {
    return String(b.at).localeCompare(String(a.at));
  });

  return {
    since: since,
    count: Math.min(unique.length, limit),
    events: unique.slice(0, limit)
  };
}

module.exports = {
  logStudentActivity,
  listTeacherActivity
};
