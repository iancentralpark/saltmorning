/**
 * Magic Academy word collection. Every word a student meets in a duel or in English Booster becomes a card;
 * 5 right answers in total turn it gold. Collection milestones give XP or a chest once (claims live in game_quest_claims).
 */
const game = require('./gameService');
const { scopeVocabTenant } = require('./vocabTenant');

const GOLD_AT = 5;
const MAX_CARDS = 800;
const NEW_MS = 24 * 3600 * 1000;
const WORD_CHUNK = 120;
const MILESTONES = [
  { id: 'dex_c10', kind: 'cards', need: 10, xp: 15 },
  { id: 'dex_c30', kind: 'cards', need: 30, chest: 'drop' },
  { id: 'dex_c60', kind: 'cards', need: 60, xp: 40 },
  { id: 'dex_c100', kind: 'cards', need: 100, chest: 'weekly' },
  { id: 'dex_c200', kind: 'cards', need: 200, chest: 'weekly' },
  { id: 'dex_c400', kind: 'cards', need: 400, xp: 80 },
  { id: 'dex_c700', kind: 'cards', need: 700, chest: 'weekly' },
  { id: 'dex_g5', kind: 'gold', need: 5, xp: 20 },
  { id: 'dex_g20', kind: 'gold', need: 20, chest: 'daily' },
  { id: 'dex_g50', kind: 'gold', need: 50, chest: 'weekly' },
  { id: 'dex_g100', kind: 'gold', need: 100, chest: 'weekly' },
  { id: 'dex_g200', kind: 'gold', need: 200, chest: 'weekly' }
];

const db = game.db;
const tenant = game.tenant;
const err = game.err;

/** Fire-and-forget: a duel answer must never fail because the collection couldn't be saved. */
function record(studentId, wordId, correct) {
  if (!studentId || !wordId) return;
  db().rpc('game_word_card_hit', { p_tenant: tenant(), p_student: String(studentId), p_word: String(wordId), p_correct: !!correct })
    .then(function (r) { if (r.error) console.error('word card', r.error.message); }, function (e) { console.error('word card', e.message || e); });
}

async function wordsByIds(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += WORD_CHUNK) {
    const { data, error } = await db().from('vocab_words')
      .select('word_id, word, part_of_speech, korean_meaning, simple_definition').in('word_id', ids.slice(i, i + WORD_CHUNK));
    if (error) throw new Error(error.message);
    (data || []).forEach(function (w) { out.push(w); });
  }
  return out;
}

function milestoneLabel(m) {
  return (m.kind === 'gold' ? m.need + ' gold cards' : m.need + ' word cards');
}

async function getCollection(studentId) {
  const sid = String(studentId);
  const [cardsRes, progRes, claimsRes] = await Promise.all([
    db().from('game_word_cards').select('word_id, seen, correct, first_at')
      .eq('tenant_id', tenant()).eq('student_id', sid).order('updated_at', { ascending: false }).limit(MAX_CARDS),
    scopeVocabTenant(db().from('vocab_student_progress').select('word_id, correct_count, updated_at'))
      .eq('student_id', sid).order('updated_at', { ascending: false }).limit(MAX_CARDS),
    db().from('game_quest_claims').select('quest_id')
      .eq('tenant_id', tenant()).eq('student_id', sid).eq('period_key', 'once').like('quest_id', 'dex_%')
  ]);
  [cardsRes, progRes, claimsRes].forEach(function (r) { if (r.error) throw new Error(r.error.message); });
  const byId = {};
  (progRes.data || []).forEach(function (r) {
    byId[r.word_id] = { id: String(r.word_id), correct: Number(r.correct_count) || 0, at: r.updated_at, booster: true, duel: false };
  });
  (cardsRes.data || []).forEach(function (r) {
    const c = byId[r.word_id] || (byId[r.word_id] = { id: String(r.word_id), correct: 0, at: r.first_at, booster: false });
    c.correct += Number(r.correct) || 0;
    c.duel = true;
    if (!c.booster || new Date(r.first_at) < new Date(c.at)) c.at = r.first_at;
  });
  const words = await wordsByIds(Object.keys(byId));
  const now = Date.now();
  const cards = words.map(function (w) {
    const c = byId[w.word_id];
    return {
      id: c.id, w: String(w.word || '').trim(), pos: w.part_of_speech || '', ko: String(w.korean_meaning || '').trim(),
      def: String(w.simple_definition || '').trim(),
      correct: c.correct, gold: c.correct >= GOLD_AT, isNew: now - new Date(c.at).getTime() < NEW_MS, from: c.duel ? (c.booster ? 'both' : 'duel') : 'booster'
    };
  }).filter(function (c) { return c.w; }).sort(function (a, b) { return a.w.localeCompare(b.w); });
  const total = cards.length;
  const gold = cards.filter(function (c) { return c.gold; }).length;
  const claimed = {};
  (claimsRes.data || []).forEach(function (r) { claimed[r.quest_id] = true; });
  const milestones = MILESTONES.map(function (m) {
    const have = m.kind === 'gold' ? gold : total;
    return { id: m.id, kind: m.kind, need: m.need, have: Math.min(have, m.need), label: milestoneLabel(m),
      reward: m.xp ? { type: 'xp', xp: m.xp } : { type: 'chest', chest: m.chest }, done: have >= m.need, claimed: !!claimed[m.id] };
  });
  return { total: total, gold: gold, goldAt: GOLD_AT, cards: cards, milestones: milestones };
}

async function claimMilestone(studentId, milestoneId) {
  const sid = String(studentId);
  const quests = require('./gameQuestService');
  const col = await getCollection(sid);
  const m = col.milestones.find(function (x) { return x.id === String(milestoneId || ''); });
  if (!m) throw err('Unknown reward.', 'NO_REWARD');
  if (m.claimed) throw err('You already claimed this one!', 'ALREADY_CLAIMED');
  if (!m.done) throw err('Collect more words first!', 'NOT_DONE');
  const spec = MILESTONES.find(function (x) { return x.id === m.id; });
  const label = '📖 ' + m.label;
  const reward = await quests.claimOnce(sid, m.id, 'once', async function () {
    if (spec.xp) {
      await quests.addXp(sid, spec.xp);
      return { type: 'xp', xp: spec.xp, label: label };
    }
    return quests.rollChest(sid, spec.chest, label);
  });
  return { reward: reward, collection: await getCollection(sid) };
}

module.exports = { GOLD_AT, record, getCollection, claimMilestone };
