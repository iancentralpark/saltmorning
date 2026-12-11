/**
 * Magic Academy hero level: English Booster XP (Vocab + Reading) flows one way into hero XP,
 * plus a little battle XP. Battle XP never touches English Booster XP or tiers.
 */
const { getSupabase } = require('./supabaseClient');
const { scopeVocabTenant } = require('./vocabTenant');

const MAX_LEVEL = 30;
const UNLOCK = { power: 2, ult: 1, passive: 15 };
const GEAR_BONUS_CAP = 0.1;
const GEAR_POWER_FOR_CAP = 60;
const STUDY_BUFF = 1.2;
const STUDY_XP_CACHE_MS = 2 * 60 * 1000;
const PAGE = 1000;

const HERO_ELEMENT = {
  wizard: 'fire', witch: 'shadow', cat: 'thunder', knight: 'light',
  elf: 'nature', robot: 'tech', fox: 'spirit', fairy: 'star',
  tiger: 'fire', alien: 'star',
  priestess: 'light', ronin: 'thunder', vampire: 'shadow'
};
/** Each element beats the next one in the ring and is weak to the previous one. */
const ELEMENT_RING = ['fire', 'nature', 'thunder', 'tech', 'shadow', 'light', 'spirit', 'star'];
const MATCHUP_STRONG = 1.25;
const MATCHUP_WEAK = 0.85;

/** Total XP needed to reach a level (L1 = 0, L5 ≈ 370, L12 ≈ 1850, L20 ≈ 4450, L30 ≈ 8730). */
function xpForLevel(level) {
  return Math.round(40 * Math.pow(Math.max(0, level - 1), 1.6));
}

function levelFromXp(totalXp) {
  const xp = Math.max(0, Math.floor(Number(totalXp) || 0));
  let level = 1;
  while (level < MAX_LEVEL && xp >= xpForLevel(level + 1)) level++;
  const cur = xpForLevel(level);
  const next = level < MAX_LEVEL ? xpForLevel(level + 1) : null;
  return { level: level, xp: xp, levelXp: cur, nextXp: next };
}

function unlocked(level) {
  return {
    basic: true,
    power: level >= UNLOCK.power,
    ult: level >= UNLOCK.ult,
    passive: level >= UNLOCK.passive
  };
}

function levelFactor(level) {
  return 1 + 0.01 * (Math.max(1, level) - 1);
}

function gearBonus(gear) {
  const raw = (gear || []).reduce(function (sum, it) { return sum + (it ? Number(it.combat_power) || 0 : 0); }, 0);
  return Math.min(GEAR_BONUS_CAP, raw / GEAR_POWER_FOR_CAP * GEAR_BONUS_CAP);
}

/** power.total is the display number and the damage ratio input (L1, no gear = 100). */
function computePower(level, gear, buffActive) {
  const base = Math.round(100 * levelFactor(level));
  const bonus = gearBonus(gear);
  const item = Math.round(base * bonus);
  const total = Math.round((base + item) * (buffActive ? STUDY_BUFF : 1));
  return { base: base, item: item, gearPct: Math.round(bonus * 100), buff: !!buffActive, total: total, level: level };
}

function elementOf(heroId) {
  return HERO_ELEMENT[heroId] || 'fire';
}

/** Damage multiplier when `attackerEl` hits `defenderEl`. */
function matchup(attackerEl, defenderEl) {
  const a = ELEMENT_RING.indexOf(attackerEl);
  const d = ELEMENT_RING.indexOf(defenderEl);
  if (a < 0 || d < 0 || a === d) return 1;
  if ((a + 1) % ELEMENT_RING.length === d) return MATCHUP_STRONG;
  if ((d + 1) % ELEMENT_RING.length === a) return MATCHUP_WEAK;
  return 1;
}

const studyCache = new Map();

async function sumPositive(table, column, studentId) {
  let total = 0;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await scopeVocabTenant(getSupabase().from(table).select(column))
      .eq('student_id', studentId).gt(column, 0).order('id').range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    (data || []).forEach(function (r) { total += Number(r[column]) || 0; });
    if (!data || data.length < PAGE) break;
  }
  return total;
}

/** Lifetime English Booster XP (same sources as the XP Olympian badge). */
async function studyXp(studentId) {
  const sid = String(studentId);
  const hit = studyCache.get(sid);
  if (hit && Date.now() - hit.at < STUDY_XP_CACHE_MS) return hit.xp;
  const [vocab, reading] = await Promise.all([
    sumPositive('vocab_test_attempts', 'promotion_delta', sid),
    sumPositive('reading_attempts', 'xp_delta', sid).catch(function () { return 0; })
  ]);
  const xp = Math.floor(vocab + reading);
  studyCache.set(sid, { at: Date.now(), xp: xp });
  return xp;
}

async function heroLevel(studentId, profile) {
  const study = await studyXp(studentId);
  const battle = Math.max(0, Number(profile && profile.battle_xp) || 0);
  return Object.assign(levelFromXp(study + battle), { studyXp: study, battleXp: battle });
}

module.exports = {
  MAX_LEVEL,
  UNLOCK,
  ELEMENT_RING,
  xpForLevel,
  levelFromXp,
  unlocked,
  computePower,
  elementOf,
  matchup,
  studyXp,
  heroLevel
};
