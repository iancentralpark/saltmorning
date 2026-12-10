/**
 * Master (teacher) view of Magic Academy across every class: who is online and where, play time, duels,
 * dollars spent in the Magic Shop, chats (blocked ones too) and pets.
 */
const game = require('./gameService');

const db = game.db;
const tenant = game.tenant;
const PAGE = 1000;

function sinceIso(days) {
  const span = Math.max(1, Math.min(90, Math.round(Number(days)) || 7));
  return { span: span, since: new Date(Date.now() - span * 86400000).toISOString() };
}

/** Supabase caps a select at 1000 rows; page through so long ranges stay complete. */
async function allRows(build) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push.apply(out, data || []);
    if (!data || data.length < PAGE) return out;
  }
}

function chunks(ids, n) {
  const out = [];
  for (let i = 0; i < ids.length; i += n) out.push(ids.slice(i, i + n));
  return out;
}

async function rowsIn(ids, build) {
  const out = [];
  for (const part of chunks(ids, 150)) out.push.apply(out, await allRows(function () { return build(part); }));
  return out;
}

async function enrolled(classId) {
  let q = db().from('students').select('id, name, class_id').eq('status', 'Enrolled').order('sort_order');
  if (classId && classId !== 'all') q = q.eq('class_id', String(classId));
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data || [];
}

async function classNames() {
  const { data, error } = await db().from('classes').select('id, name, sort_order').order('sort_order').order('name');
  if (error) throw new Error(error.message);
  return data || [];
}

async function gameClassIds() {
  const { data, error } = await db().from('vocab_class_settings').select('class_id')
    .eq('tenant_id', tenant()).eq('game_enabled', true);
  if (error) throw new Error(error.message);
  return new Set((data || []).map(function (r) { return String(r.class_id); }));
}

/** Every Magic Academy class with its students, who has a room, and where each one is right now. */
async function directory(allowedIds) {
  const [classes, students, enabled] = await Promise.all([classNames(), enrolled('all'), gameClassIds()]);
  const ids = students.map(function (s) { return s.id; });
  const profiles = ids.length
    ? await rowsIn(ids, function (part) {
      return db().from('game_profiles').select('student_id, trophies, character_id').eq('tenant_id', tenant()).in('student_id', part);
    })
    : [];
  const prof = {};
  profiles.forEach(function (p) { prof[p.student_id] = p; });
  const where = require('./gameRealtime').presence();
  const byClass = {};
  students.forEach(function (s) {
    (byClass[s.class_id] = byClass[s.class_id] || []).push({
      studentId: s.id, name: s.name, hasRoom: !!prof[s.id], trophies: prof[s.id] ? prof[s.id].trophies : null,
      characterId: game.heroFor(prof[s.id], s.id), online: where[s.id] || null
    });
  });
  const nameOf = {};
  students.forEach(function (s) { nameOf[s.id] = s.name; });
  const plaza = Object.keys(where).filter(function (id) { return where[id] === game.PLAZA_ID; });
  return {
    classes: classes.filter(function (c) {
      if (!enabled.has(String(c.id))) return false;
      if (Array.isArray(allowedIds) && allowedIds.length && allowedIds.indexOf(String(c.id)) < 0) return false;
      return true;
    }).map(function (c) {
      return { classId: c.id, name: c.name, students: byClass[c.id] || [] };
    }),
    online: Object.keys(where).length,
    plaza: plaza.map(function (id) { return { studentId: id, name: nameOf[id] || id }; })
  };
}

/** Per-student totals for one class (or 'all') over the last N days. */
async function logs(classId, days, allowedIds) {
  const w = sinceIso(days);
  const allow = Array.isArray(allowedIds) && allowedIds.length ? allowedIds.map(String) : null;
  if (allow && classId && classId !== 'all' && allow.indexOf(String(classId)) < 0) {
    return { days: w.span, classId: classId || 'all', students: [], totals: null };
  }
  const [all, classes, enabled] = await Promise.all([enrolled(classId), classNames(), gameClassIds()]);
  let students = classId && classId !== 'all' ? all : all.filter(function (s) { return enabled.has(String(s.class_id)); });
  if (allow) students = students.filter(function (s) { return allow.indexOf(String(s.class_id)) >= 0; });
  const className = {};
  classes.forEach(function (c) { className[c.id] = c.name; });
  const ids = students.map(function (s) { return s.id; });
  const out = { days: w.span, classId: classId || 'all', students: [], totals: null };
  if (!ids.length) return out;
  const t = tenant();
  const [profiles, sessions, attacks, defends, spends, chats, pets, acts] = await Promise.all([
    rowsIn(ids, function (p) { return db().from('game_profiles').select('student_id, trophies, wins, losses').eq('tenant_id', t).in('student_id', p); }),
    rowsIn(ids, function (p) { return db().from('game_play_sessions').select('student_id, seconds, ended_at').eq('tenant_id', t).in('student_id', p).gte('started_at', w.since); }),
    rowsIn(ids, function (p) { return db().from('game_pvp_matches').select('attacker_id, attacker_won').eq('tenant_id', t).in('attacker_id', p).gte('created_at', w.since); }),
    rowsIn(ids, function (p) { return db().from('game_pvp_matches').select('defender_id, attacker_won').eq('tenant_id', t).in('defender_id', p).gte('created_at', w.since); }),
    rowsIn(ids, function (p) { return db().from('dollar_transactions').select('student_id, amount').in('student_id', p).like('reason', 'Magic Shop:%').gte('created_at', w.since); }),
    rowsIn(ids, function (p) { return db().from('game_chat_messages').select('student_id, blocked').eq('tenant_id', t).in('student_id', p).gte('created_at', w.since); }),
    rowsIn(ids, function (p) { return db().from('game_pets').select('student_id, hatched_at').eq('tenant_id', t).in('student_id', p); }),
    rowsIn(ids, function (p) { return db().from('game_activity_log').select('student_id, kind, correct, total, won').eq('tenant_id', t).in('student_id', p).gte('created_at', w.since); })
  ]);
  const row = {};
  students.forEach(function (s) {
    row[s.id] = {
      studentId: s.id, name: s.name, classId: s.class_id, className: className[s.class_id] || s.class_id,
      hasRoom: false, trophies: null, playSeconds: 0, sessions: 0, lastPlayed: null,
      duels: 0, duelWins: 0, defends: 0, defendWins: 0, spent: 0, purchases: 0, chats: 0, blockedChats: 0, pets: 0, eggs: 0,
      quizzes: 0, quizCorrect: 0, quizTotal: 0, fduels: 0, fduelWins: 0
    };
  });
  acts.forEach(function (a) {
    const r = row[a.student_id];
    if (!r) return;
    if (a.kind === 'quiz') { r.quizzes += 1; r.quizCorrect += a.correct; r.quizTotal += a.total; }
    else { r.fduels += 1; if (a.won) r.fduelWins += 1; }
  });
  profiles.forEach(function (p) { const r = row[p.student_id]; if (r) { r.hasRoom = true; r.trophies = p.trophies; } });
  sessions.forEach(function (x) {
    const r = row[x.student_id];
    if (!r) return;
    r.playSeconds += Number(x.seconds) || 0;
    r.sessions += 1;
    if (!r.lastPlayed || x.ended_at > r.lastPlayed) r.lastPlayed = x.ended_at;
  });
  attacks.forEach(function (m) { const r = row[m.attacker_id]; if (r) { r.duels += 1; if (m.attacker_won) r.duelWins += 1; } });
  defends.forEach(function (m) { const r = row[m.defender_id]; if (r) { r.defends += 1; if (!m.attacker_won) r.defendWins += 1; } });
  spends.forEach(function (d) {
    const r = row[d.student_id];
    const amt = Number(d.amount) || 0;
    if (!r || amt >= 0) return;
    r.spent += -amt;
    r.purchases += 1;
  });
  chats.forEach(function (c) { const r = row[c.student_id]; if (r) { r.chats += 1; if (c.blocked) r.blockedChats += 1; } });
  pets.forEach(function (p) { const r = row[p.student_id]; if (r) { if (p.hatched_at) r.pets += 1; else r.eggs += 1; } });
  const where = require('./gameRealtime').presence();
  out.students = students.map(function (s) { return Object.assign(row[s.id], { online: where[s.id] || null }); });
  out.totals = out.students.reduce(function (a, r) {
    a.playSeconds += r.playSeconds; a.duels += r.duels; a.spent += r.spent; a.chats += r.chats; a.blockedChats += r.blockedChats;
    a.quizPlays += r.quizzes; a.fduels += r.fduels;
    if (r.sessions) a.players += 1;
    return a;
  }, { playSeconds: 0, duels: 0, spent: 0, chats: 0, blockedChats: 0, players: 0, quizPlays: 0, fduels: 0 });
  return out;
}

async function namesFor(ids) {
  const uniq = Array.from(new Set(ids.filter(function (x) { return x && x !== game.PLAZA_ID && !game.isMasterId(x); })));
  const map = { plaza: 'Magic Plaza', central: 'Central Park', hadoji: 'Haedoji Park', mrpark: 'Mr. Park', MASTER: 'Mr. Park', MASTER_BROOKS: 'Ms. Brooks' };
  if (!uniq.length) return map;
  const { data } = await db().from('students').select('id, name').in('id', uniq);
  (data || []).forEach(function (s) { map[s.id] = s.name; });
  return map;
}

/** Everything one student did in the game over the last N days. */
async function studentLog(studentId, days) {
  const sid = String(studentId);
  const w = sinceIso(days || 30);
  const t = tenant();
  const [stu, profile, sessions, matches, spends, chats, pets] = await Promise.all([
    game.studentRow(sid),
    game.readProfile(sid),
    allRows(function () { return db().from('game_play_sessions').select('started_at, ended_at, seconds').eq('tenant_id', t).eq('student_id', sid).gte('started_at', w.since).order('started_at', { ascending: false }); }),
    db().from('game_pvp_matches').select('id, attacker_id, defender_id, defender_is_bot, attacker_won, attacker_trophy_change, defender_trophy_change, created_at, bot:battle_log->defender->>name')
      .eq('tenant_id', t).or('attacker_id.eq.' + sid + ',defender_id.eq.' + sid).gte('created_at', w.since).order('created_at', { ascending: false }).limit(100),
    db().from('dollar_transactions').select('created_at, amount, reason, new_balance').eq('student_id', sid).like('reason', 'Magic Shop:%')
      .gte('created_at', w.since).order('created_at', { ascending: false }).limit(200),
    db().from('game_chat_messages').select('room_owner_id, text, blocked, block_reason, created_at').eq('tenant_id', t).eq('student_id', sid)
      .gte('created_at', w.since).order('created_at', { ascending: false }).limit(200),
    db().from('game_pets').select('species, nickname, xp, hatched_at, created_at').eq('tenant_id', t).eq('student_id', sid).order('created_at')
  ]);
  if (!stu) throw game.err('Student not found.', 'NOT_FOUND', 404);
  [matches, spends, chats, pets].forEach(function (r) { if (r.error) throw new Error(r.error.message); });
  const names = await namesFor([].concat(
    (matches.data || []).map(function (m) { return m.attacker_id === sid ? m.defender_id : m.attacker_id; }),
    (chats.data || []).map(function (c) { return c.room_owner_id; })
  ));
  const dayTotals = {};
  sessions.forEach(function (x) {
    const d = String(x.started_at).slice(0, 10);
    dayTotals[d] = (dayTotals[d] || 0) + (Number(x.seconds) || 0);
  });
  return {
    studentId: sid,
    name: stu.name,
    classId: stu.class_id,
    days: w.span,
    profile: profile ? { trophies: profile.trophies, wins: profile.wins, losses: profile.losses, characterId: profile.character_id } : null,
    playSeconds: sessions.reduce(function (a, x) { return a + (Number(x.seconds) || 0); }, 0),
    playByDay: Object.keys(dayTotals).sort().reverse().map(function (d) { return { day: d, seconds: dayTotals[d] }; }),
    sessions: sessions.slice(0, 50),
    matches: (matches.data || []).map(function (m) {
      const attacking = m.attacker_id === sid;
      const oppId = attacking ? m.defender_id : m.attacker_id;
      return {
        at: m.created_at,
        role: attacking ? 'attack' : 'defend',
        opponent: m.defender_is_bot && attacking ? ((m.bot || 'Bot') + ' (bot)') : (names[oppId] || oppId || '?'),
        won: attacking ? m.attacker_won : !m.attacker_won,
        trophies: attacking ? m.attacker_trophy_change : m.defender_trophy_change
      };
    }),
    purchases: (spends.data || []).map(function (d) {
      return { at: d.created_at, amount: -Number(d.amount), item: String(d.reason).replace(/^Magic Shop:\s*/, ''), balance: d.new_balance };
    }),
    spent: (spends.data || []).reduce(function (a, d) { return a + Math.max(0, -Number(d.amount)); }, 0),
    chats: (chats.data || []).map(function (c) {
      return { at: c.created_at, room: names[c.room_owner_id] || c.room_owner_id, text: c.text, blocked: c.blocked, reason: c.block_reason };
    }),
    pets: (pets.data || []).map(function (p) {
      return { species: p.species, nickname: p.nickname, xp: p.xp, hatched: !!p.hatched_at };
    })
  };
}

/** Latest chat lines from every room and the plaza. */
async function chatFeed(limit, onlyBlocked) {
  let q = db().from('game_chat_messages').select('class_id, room_owner_id, student_id, text, blocked, block_reason, created_at')
    .eq('tenant_id', tenant()).order('created_at', { ascending: false }).limit(Math.max(10, Math.min(300, Number(limit) || 100)));
  if (onlyBlocked) q = q.eq('blocked', true);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const rows = data || [];
  const names = await namesFor([].concat(rows.map(function (r) { return r.student_id; }), rows.map(function (r) { return r.room_owner_id; })));
  return {
    messages: rows.map(function (r) {
      return {
        at: r.created_at, name: names[r.student_id] || r.student_id, studentId: r.student_id,
        room: r.room_owner_id === game.PLAZA_ID ? 'Magic Plaza' : ((names[r.room_owner_id] || r.room_owner_id) + '\'s room'),
        text: r.text, blocked: r.blocked, reason: r.block_reason
      };
    })
  };
}

module.exports = { directory, logs, studentLog, chatFeed };
