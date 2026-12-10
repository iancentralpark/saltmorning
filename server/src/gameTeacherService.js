/**
 * Teacher view of Magic Academy for one class: settings, per-student activity, leagues and the words students miss in duels.
 */
const game = require('./gameService');
const heroLv = require('./gameHeroLevel');

const db = game.db;
const tenant = game.tenant;

async function classSettingsRow(classId) {
  const { data, error } = await db().from('vocab_class_settings').select('class_id, game_enabled, game_duels_per_day')
    .eq('tenant_id', tenant()).eq('class_id', String(classId)).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

function settingsView(row) {
  return {
    enabled: !!(row && row.game_enabled),
    duelsPerDay: (row && Number(row.game_duels_per_day)) || game.DUELS_PER_DAY
  };
}

/** Only touches the game columns, so English Booster settings stay as they are. */
async function saveSettings(classId, opts) {
  const cid = String(classId);
  opts = opts || {};
  const existing = await classSettingsRow(cid);
  const patch = { updated_at: new Date().toISOString() };
  if (opts.enabled != null) patch.game_enabled = !!opts.enabled;
  if (opts.duelsPerDay != null) patch.game_duels_per_day = Math.max(1, Math.min(10, Math.round(Number(opts.duelsPerDay)) || game.DUELS_PER_DAY));
  if (!existing) {
    await require('./vocabLearningService').saveClassSettings(cid, { gameEnabled: !!patch.game_enabled });
  }
  const { error } = await db().from('vocab_class_settings').update(patch).eq('tenant_id', tenant()).eq('class_id', cid);
  if (error) throw new Error(error.message);
  game.clearEnabledCache();
  return settingsView(await classSettingsRow(cid));
}

async function classOverview(classId, days) {
  const cid = String(classId);
  const span = Math.max(1, Math.min(60, Math.round(Number(days)) || 7));
  const since = new Date(Date.now() - span * 86400000).toISOString();
  const [settingsRow, studentsRes] = await Promise.all([
    classSettingsRow(cid),
    db().from('students').select('id, name').eq('class_id', cid).eq('status', 'Enrolled').order('sort_order')
  ]);
  if (studentsRes.error) throw new Error(studentsRes.error.message);
  const students = studentsRes.data || [];
  const ids = students.map(function (s) { return s.id; });
  const out = { settings: settingsView(settingsRow), days: span, students: [], missedWords: [], totals: null };
  if (!ids.length) return out;

  const [profilesRes, matchesRes, defendsRes, invRes, battlesRes, catalogCount] = await Promise.all([
    db().from('game_profiles').select('*').eq('tenant_id', tenant()).in('student_id', ids),
    db().from('game_pvp_matches').select('attacker_id, attacker_won, defender_is_bot, created_at, quiz:battle_log->quiz')
      .eq('tenant_id', tenant()).in('attacker_id', ids).gte('created_at', since),
    db().from('game_pvp_matches').select('defender_id, attacker_won')
      .eq('tenant_id', tenant()).in('defender_id', ids).gte('created_at', since),
    db().from('game_inventory').select('student_id, item_id').eq('tenant_id', tenant()).in('student_id', ids),
    db().from('game_battles').select('student_id, answers:state->answers, pool:state->pool')
      .eq('tenant_id', tenant()).in('student_id', ids).gte('created_at', since),
    db().from('game_items').select('id', { count: 'exact', head: true }).eq('is_active', true)
  ]);
  [profilesRes, matchesRes, defendsRes, invRes, battlesRes].forEach(function (r) { if (r.error) throw new Error(r.error.message); });

  const profileById = {};
  (profilesRes.data || []).forEach(function (p) { profileById[p.student_id] = p; });
  const act = {};
  ids.forEach(function (id) { act[id] = { duels: 0, wins: 0, correct: 0, total: 0, defends: 0, defendWins: 0, last: null }; });
  (matchesRes.data || []).forEach(function (m) {
    const a = act[m.attacker_id];
    a.duels += 1;
    if (m.attacker_won) a.wins += 1;
    a.correct += Number(m.quiz && m.quiz.correct) || 0;
    a.total += Number(m.quiz && m.quiz.total) || 0;
    if (!a.last || m.created_at > a.last) a.last = m.created_at;
  });
  (defendsRes.data || []).forEach(function (m) {
    const a = act[m.defender_id];
    a.defends += 1;
    if (!m.attacker_won) a.defendWins += 1;
  });
  const items = {};
  (invRes.data || []).forEach(function (r) {
    (items[r.student_id] = items[r.student_id] || {})[r.item_id] = true;
  });

  const missed = {};
  (battlesRes.data || []).forEach(function (b) {
    const pool = {};
    (b.pool || []).forEach(function (w) { pool[w.id] = w; });
    (b.answers || []).forEach(function (a) {
      if (a.correct) return;
      const w = pool[a.wordId];
      if (!w) return;
      const k = String(a.wordId);
      const m = missed[k] || (missed[k] = { word: w.w, ko: w.ko || '', misses: 0, students: {} });
      m.misses += 1;
      m.students[b.student_id] = true;
    });
  });
  out.missedWords = Object.keys(missed).map(function (k) {
    const m = missed[k];
    return { word: m.word, ko: m.ko, misses: m.misses, students: Object.keys(m.students).length };
  }).sort(function (a, b) { return b.students - a.students || b.misses - a.misses; }).slice(0, 20);

  const levels = await Promise.all(ids.map(function (id) {
    const p = profileById[id];
    return p ? heroLv.heroLevel(id, p).catch(function () { return null; }) : Promise.resolve(null);
  }));
  const totalItems = Number(catalogCount.count) || 0;
  out.students = students.map(function (s, i) {
    const p = profileById[s.id];
    const a = act[s.id];
    return {
      studentId: s.id,
      name: s.name,
      started: !!p,
      hero: p ? game.heroFor(p, s.id) : null,
      level: levels[i] ? levels[i].level : null,
      tutorialDone: !!(p && (p.tutorial_step || 0) >= 4),
      items: Object.keys(items[s.id] || {}).length,
      totalItems: totalItems,
      duels: a.duels,
      wins: a.wins,
      accuracy: a.total ? Math.round(a.correct / a.total * 100) : null,
      answered: a.total,
      correct: a.correct,
      defends: a.defends,
      defendWins: a.defendWins,
      lastDuel: a.last
    };
  });
  const played = out.students.filter(function (s) { return s.duels > 0; });
  const correct = played.reduce(function (n, s) { return n + s.correct; }, 0);
  const answered = played.reduce(function (n, s) { return n + s.answered; }, 0);
  out.totals = {
    students: students.length,
    started: out.students.filter(function (s) { return s.started; }).length,
    active: played.length,
    duels: played.reduce(function (n, s) { return n + s.duels; }, 0),
    accuracy: answered ? Math.round(correct / answered * 100) : null
  };
  return out;
}

/** Word Trail progress for every enrolled student of a class. */
async function classTrail(classId) {
  const { data, error } = await db().from('students').select('id, name').eq('class_id', String(classId)).eq('status', 'Enrolled').order('sort_order');
  if (error) throw new Error(error.message);
  return require('./gameExploreService').classTrail(data || []);
}

module.exports = { classOverview, saveSettings, classTrail };
