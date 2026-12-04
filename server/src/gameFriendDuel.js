/**
 * Friendly duels: two students standing in the same live room challenge each other. Both get the same English question
 * at the same time; a right answer hits the other wizard (faster = harder). The student then picks a spell:
 * basic is free, power costs 3 energy, ultimate costs 6. No trophies — just hero XP for the first few
 * duels each day (never dollars). In memory (single Railway instance); leaving the room forfeits.
 */
const INVITE_MS = 20000;
const INTRO_MS = 3400;
const QUESTION_MS = 12000;
const QUESTION_MS_YOUNG = 15000;
const REVEAL_MS = 3800;
const ROUNDS = 7;
const HP = 100;
const BASE_DMG = 14;
const SPEED_DMG = 10;
const FIRST_DMG = 4;
const SKILL_COST = { basic: 0, power: 3, ult: 6 };
const SKILL_MULT = { basic: 1, power: 1.6, ult: 2.6 };
const MANA_MAX = 9;
const PICK_MS = 6000;
const XP = { win: 15, draw: 8, loss: 5 };
const XP_BO3 = { win: 22, draw: 10, loss: 7 };
const pets = require('./gamePetService');
const XP_DUELS_PER_DAY = 3;
const BO3_ROUNDS = 5;
const GAME_BREAK_MS = 3500;
const CHEERS = ['📣', '👏', '🔥', '💪', '⭐', '❤️'];
const CHEER_GAP_MS = 1200;

const invites = new Map();
const duels = new Map();
const busy = new Map();
const rewardedToday = new Map();
const lastCheer = new Map();

let seq = 0;
let send = function () {};
let announce = function () {};
let toRoom = function () {};

/**
 * send(studentId, event, payload) reaches one student; announce(roomKey, studentId, icon) pops an emote for the room;
 * roomFn(roomKey, event, payload) tells everyone in the room (spectators see who is dueling and can cheer).
 */
function setSender(sendFn, announceFn, roomFn) {
  send = sendFn;
  announce = announceFn || announce;
  toRoom = roomFn || toRoom;
}

function liveView(d) {
  return { duelId: d.id, bestOf: d.bestOf, players: d.players.map(function (p) { return { studentId: p.studentId, name: p.name, wins: p.wins }; }) };
}

/** Duels happening in a room right now (for someone who just walked in). */
function liveIn(roomKey) {
  const out = [];
  duels.forEach(function (d) { if (d.roomKey === roomKey) out.push(liveView(d)); });
  return out;
}

function roomOf(duelId) {
  const d = duels.get(String(duelId || ''));
  return d ? d.roomKey : null;
}

/** A spectator cheers one side; both duelists see it float up. */
function cheer(studentId, name, duelId, forId, emoji) {
  const sid = String(studentId);
  const d = duels.get(String(duelId || ''));
  if (!d) return { ok: false, error: 'That duel is over.' };
  if (d.players.some(function (p) { return p.studentId === sid; })) return { ok: false, error: 'You are dueling!' };
  const side = d.players.find(function (p) { return p.studentId === String(forId); });
  if (!side || CHEERS.indexOf(emoji) < 0) return { ok: false };
  const now = Date.now();
  if (now - (lastCheer.get(sid) || 0) < CHEER_GAP_MS) return { ok: false, error: 'Cheer again in a second!' };
  lastCheer.set(sid, now);
  if (lastCheer.size > 2000) lastCheer.clear();
  const payload = { duelId: d.id, forId: side.studentId, emoji: emoji, name: String(name || '').slice(0, 20) };
  d.players.forEach(function (p) { send(p.studentId, 'game:duel:cheer', payload); });
  toRoom(d.roomKey, 'game:duel:cheer', payload);
  return { ok: true };
}

function inDuel(studentId) {
  return busy.has(String(studentId));
}

function todayKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' });
}

function takeRewardSlot(sid) {
  const key = sid + ':' + todayKey();
  const n = rewardedToday.get(key) || 0;
  if (n >= XP_DUELS_PER_DAY) return false;
  rewardedToday.set(key, n + 1);
  if (rewardedToday.size > 5000) rewardedToday.clear();
  return true;
}

function invite(from, to, roomKey, bestOf) {
  const a = String(from.studentId);
  const b = String(to.studentId);
  if (a === b) return { ok: false, error: 'Pick someone else!' };
  if (inDuel(a)) return { ok: false, error: 'Finish your duel first!' };
  if (inDuel(b)) return { ok: false, error: to.name + ' is already in a duel.' };
  invites.forEach(function (inv, id) { if (inv.from.studentId === a) invites.delete(id); });
  const id = 'inv' + (++seq);
  const bo = Number(bestOf) === 3 ? 3 : 1;
  invites.set(id, { id: id, from: from, to: to, roomKey: roomKey, bestOf: bo, expires: Date.now() + INVITE_MS });
  setTimeout(function () {
    const inv = invites.get(id);
    if (!inv) return;
    invites.delete(id);
    send(a, 'game:duel:invite-result', { inviteId: id, accepted: false, name: to.name, reason: 'timeout' });
  }, INVITE_MS + 500);
  send(b, 'game:duel:invite', { inviteId: id, fromId: a, name: from.name, msLeft: INVITE_MS, bestOf: bo });
  return { ok: true, inviteId: id };
}

/** stillTogether(aId, bId) → both are still visible in the same room. */
async function reply(studentId, inviteId, accept, stillTogether, deckFor) {
  const inv = invites.get(String(inviteId || ''));
  const me = String(studentId);
  if (!inv || inv.to.studentId !== me) return { ok: false, error: 'That challenge has expired.' };
  invites.delete(inv.id);
  const a = inv.from.studentId;
  if (!accept) {
    send(a, 'game:duel:invite-result', { inviteId: inv.id, accepted: false, name: inv.to.name, reason: 'declined' });
    return { ok: true };
  }
  if (Date.now() > inv.expires) return { ok: false, error: 'That challenge has expired.' };
  if (inDuel(a) || inDuel(me)) return { ok: false, error: 'Someone is already in a duel.' };
  if (!stillTogether(a, me)) return { ok: false, error: inv.from.name + ' left the room.' };
  const deck = await deckFor(a, me, inv.bestOf === 3 ? BO3_ROUNDS * 3 : ROUNDS);
  if (inDuel(a) || inDuel(me)) return { ok: false, error: 'Someone is already in a duel.' };
  const unlocks = await unlocksFor([a, me]);
  send(a, 'game:duel:invite-result', { inviteId: inv.id, accepted: true, name: inv.to.name });
  begin(inv, deck.questions, deck.young, unlocks);
  return { ok: true };
}

/** Same hero unlocks as a quiz duel. A missing level still leaves the ultimate open (it unlocks at level 1). */
async function unlocksFor(ids) {
  const game = require('./gameService');
  const heroLv = require('./gameHeroLevel');
  const sids = ids.map(String).filter(function (id) { return id !== game.MASTER_ID; });
  const battle = {};
  if (sids.length) {
    const { data, error } = await game.db().from('game_profiles').select('student_id, battle_xp')
      .eq('tenant_id', game.tenant()).in('student_id', sids);
    if (error) throw new Error(error.message);
    (data || []).forEach(function (r) { battle[String(r.student_id)] = r.battle_xp; });
  }
  const out = {};
  await Promise.all(ids.map(async function (id) {
    const sid = String(id);
    if (game.isMasterId(sid)) { out[sid] = heroLv.unlocked(heroLv.MAX_LEVEL); return; }
    const lv = await heroLv.heroLevel(sid, { battle_xp: battle[sid] || 0 });
    out[sid] = heroLv.unlocked(lv.level);
  }));
  return out;
}

/** Easy / studied / short word +1, medium +2, long word or sentence +3. */
function chargeOf(q) {
  if (q && q.type === 'sentence') return 3;
  const text = q && q.w ? String(q.w) : '';
  if ((q && q.s) || (text && text.length <= 4)) return 1;
  if (text.length >= 8) return 3;
  return 2;
}

function canCast(p, skill, mana) {
  if (skill === 'power' && !p.powerOk) return false;
  if (skill === 'ult' && !p.ultOk) return false;
  return mana >= SKILL_COST[skill];
}

function sideView(p) {
  return { studentId: p.studentId, name: p.name, avatar: p.avatar || null, hp: p.hp, correct: p.correct, wins: p.wins, energy: p.energy };
}

/** `round` is the absolute question index (answers echo it back); gameRound/gameRounds are what players see. */
function base(d) {
  return {
    duelId: d.id, round: d.idx, rounds: d.questions.length, gameRound: Math.max(0, d.idx - d.gameStart), gameRounds: d.gameRounds,
    bestOf: d.bestOf, game: d.game, maxHp: HP, energyMax: MANA_MAX, energyUlt: SKILL_COST.ult, costs: SKILL_COST, players: d.players.map(sideView)
  };
}

function emit(d, payload) {
  if (payload.phase !== 'progress') d.last = { payload: payload, at: Date.now() };
  d.players.forEach(function (p) { send(p.studentId, 'game:duel', payload); });
}

/** What a player who just reconnected should see right now (null = no duel). */
function stateFor(studentId) {
  const sid = String(studentId);
  const d = duels.get(busy.get(sid));
  if (!d || !d.last) return null;
  const p = d.last.payload;
  const fresh = p.msLeft == null ? p : Object.assign({}, p, { msLeft: Math.max(0, p.msLeft - (Date.now() - d.last.at)) });
  if (d.phase !== 'question' && d.phase !== 'pick') return fresh;
  const q = d.questions[d.idx];
  if (d.phase === 'pick' && !d.answers.has(sid)) {
    return Object.assign(base(d), {
      phase: 'pick', waiting: true, prompt: q.prompt, choices: q.choices,
      msLeft: Math.max(0, d.pickEnds - Date.now()), msTotal: PICK_MS
    });
  }
  if (!d.answers.has(sid)) return fresh;
  const a = d.answers.get(sid);
  const me = d.players.find(function (x) { return x.studentId === sid; });
  const gain = chargeOf(q);
  const mana = Math.min(MANA_MAX, me.energy + (a.choice === q.correct ? gain : 0));
  const canPick = a.choice === q.correct && !a.skill;
  return Object.assign(base(d), {
    phase: 'pick',
    waiting: !canPick,
    gain: canPick ? gain : 0,
    mana: mana,
    unlocked: { power: !!me.powerOk, ult: !!me.ultOk },
    prompt: q.prompt,
    choices: q.choices,
    msLeft: d.phase === 'pick' ? Math.max(0, d.pickEnds - Date.now()) : Math.max(0, d.phaseEnds - Date.now()),
    msTotal: d.phase === 'pick' ? PICK_MS : d.qMs
  });
}

/** Deploy/restart: end every duel with no winner and no XP. */
function shutdown() {
  duels.forEach(function (d) {
    clearTimeout(d.timer);
    emit(d, { duelId: d.id, phase: 'cancelled' });
    toRoom(d.roomKey, 'game:duel:live', { duelId: d.id, ended: true, winner: null });
  });
  duels.clear();
  busy.clear();
  invites.clear();
}

function schedule(d, ms, fn) {
  clearTimeout(d.timer);
  d.timer = setTimeout(function () { if (duels.get(d.id) === d) fn(); }, ms);
}

function begin(inv, questions, young, unlocks) {
  const id = 'duel' + (++seq);
  const heroLv = require('./gameHeroLevel');
  const mk = function (x) {
    const locks = (unlocks && unlocks[String(x.studentId)]) || heroLv.unlocked(1);
    return {
      studentId: x.studentId, name: x.name, avatar: x.avatar, hp: HP, correct: 0, wins: 0, energy: 0,
      powerOk: !!locks.power, ultOk: !!locks.ult
    };
  };
  const bestOf = inv.bestOf === 3 ? 3 : 1;
  const d = {
    id: id, roomKey: inv.roomKey, questions: questions, idx: -1, phase: 'intro', players: [mk(inv.from), mk(inv.to)],
    qMs: young ? QUESTION_MS_YOUNG : QUESTION_MS, answers: new Map(), phaseEnds: 0, pickEnds: 0, timer: null,
    bestOf: bestOf, game: 1, gameStart: 0, gameRounds: bestOf === 3 ? BO3_ROUNDS : questions.length
  };
  duels.set(id, d);
  d.players.forEach(function (p) { busy.set(p.studentId, id); announce(d.roomKey, p.studentId, '⚔️'); });
  toRoom(d.roomKey, 'game:duel:live', liveView(d));
  emit(d, Object.assign(base(d), { phase: 'intro', msLeft: INTRO_MS }));
  schedule(d, INTRO_MS, function () { ask(d); });
}

/** One game is over (KO or out of rounds). Best of 3: first to 2 game wins, at most 3 games. */
function endGame(d) {
  if (d.bestOf !== 3) return finish(d, null);
  const [p1, p2] = d.players;
  const gw = p1.hp === p2.hp ? null : (p1.hp > p2.hp ? p1 : p2);
  if (gw) gw.wins += 1;
  if (d.players.some(function (p) { return p.wins >= 2; }) || d.game >= 3 || d.idx + 1 + BO3_ROUNDS > d.questions.length) return finish(d, null);
  d.phase = 'break';
  emit(d, Object.assign(base(d), { phase: 'game', gameWinner: gw ? gw.studentId : null, msLeft: GAME_BREAK_MS }));
  toRoom(d.roomKey, 'game:duel:live', liveView(d));
  schedule(d, GAME_BREAK_MS, function () {
    d.game += 1;
    d.gameStart = d.idx + 1;
    d.players.forEach(function (p) { p.hp = HP; });
    ask(d);
  });
}

function ask(d) {
  d.idx += 1;
  if (d.idx >= d.questions.length || d.idx - d.gameStart >= d.gameRounds) { d.idx -= 1; return endGame(d); }
  const q = d.questions[d.idx];
  d.phase = 'question';
  d.phaseEnds = Date.now() + d.qMs;
  d.pickEnds = 0;
  d.answers = new Map();
  emit(d, Object.assign(base(d), {
    phase: 'question', type: q.type, prompt: q.prompt, choices: q.choices, energy: chargeOf(q), msLeft: d.qMs, msTotal: d.qMs
  }));
  schedule(d, d.qMs, function () { tryClose(d); });
}

function pendingPicks(d) {
  const q = d.questions[d.idx];
  return d.players.filter(function (p) {
    const a = d.answers.get(p.studentId);
    return a && a.choice === q.correct && !a.skill;
  });
}

/** Reveal once every correct answer has a spell. Otherwise open a short pick window. */
function tryClose(d) {
  if (!duels.get(d.id) || (d.phase !== 'question' && d.phase !== 'pick')) return;
  const timeUp = Date.now() >= d.phaseEnds - 30;
  const allAnswered = d.answers.size >= d.players.length;
  if (!timeUp && !allAnswered) return;
  if (!pendingPicks(d).length) return reveal(d);
  if (d.phase !== 'pick') startPick(d);
}

function startPick(d) {
  const q = d.questions[d.idx];
  d.phase = 'pick';
  d.pickEnds = Date.now() + PICK_MS;
  d.players.forEach(function (p) {
    const a = d.answers.get(p.studentId);
    const can = a && a.choice === q.correct && !a.skill;
    const gain = chargeOf(q);
    send(p.studentId, 'game:duel', Object.assign(base(d), {
      phase: 'pick',
      waiting: !can,
      gain: can ? gain : 0,
      mana: Math.min(MANA_MAX, p.energy + (can ? gain : 0)),
      unlocked: { power: !!p.powerOk, ult: !!p.ultOk },
      prompt: q.prompt,
      choices: q.choices,
      msLeft: PICK_MS,
      msTotal: PICK_MS
    }));
  });
  schedule(d, PICK_MS, function () {
    pendingPicks(d).forEach(function (p) { d.answers.get(p.studentId).skill = 'basic'; });
    reveal(d);
  });
}

function reveal(d) {
  const q = d.questions[d.idx];
  const hits = {};
  const rights = d.players.filter(function (p) {
    const a = d.answers.get(p.studentId);
    return a && a.choice === q.correct;
  }).sort(function (x, y) { return d.answers.get(x.studentId).at - d.answers.get(y.studentId).at; });
  const ults = {};
  const order = [];
  rights.forEach(function (p, i) {
    const a = d.answers.get(p.studentId);
    const gain = chargeOf(q);
    let skill = a.skill || 'basic';
    if (SKILL_COST[skill] == null) skill = 'basic';
    const mana = Math.min(MANA_MAX, p.energy + gain);
    if (!canCast(p, skill, mana)) skill = 'basic';
    p.energy = mana - SKILL_COST[skill];
    let dmg = BASE_DMG + Math.round(SPEED_DMG * Math.max(0, d.phaseEnds - a.at) / d.qMs) + (i === 0 && rights.length === 2 ? FIRST_DMG : 0);
    dmg = Math.round(dmg * SKILL_MULT[skill]);
    if (skill === 'ult') ults[p.studentId] = true;
    const foe = d.players.find(function (x) { return x !== p; });
    foe.hp = Math.max(0, foe.hp - dmg);
    const buddy = p.avatar && (p.avatar.duelPet || p.avatar.pet);
    let petDmg = 0;
    let petSkill = null;
    if (buddy && buddy.species && foe.hp > 0) {
      petSkill = pets.petSkillFor(skill, buddy.stage || 1);
      petDmg = Math.max(1, Math.round(pets.petAttack(buddy.rarity, buddy.level || 1) * pets.PET_SKILL_MULT[petSkill]));
      foe.hp = Math.max(0, foe.hp - petDmg);
    }
    p.correct += 1;
    hits[p.studentId] = dmg;
    order.push({ studentId: p.studentId, dmg: dmg, skill: skill, petDmg: petDmg, petSkill: petSkill, ult: skill === 'ult', hp: d.players.map(function (x) { return x.hp; }) });
  });
  const picks = {};
  d.answers.forEach(function (a, sid) {
    picks[sid] = a.choice;
    if (sid !== 'MASTER') require('./gameWordDex').record(sid, q.wordId, a.choice === q.correct);
  });
  d.phase = 'reveal';
  emit(d, Object.assign(base(d), { phase: 'reveal', prompt: q.prompt, choices: q.choices, correct: q.correct, hits: hits, picks: picks, ults: ults, order: order }));
  const ko = d.players.some(function (p) { return p.hp <= 0; });
  schedule(d, REVEAL_MS, function () { if (ko) endGame(d); else ask(d); });
}

async function finish(d, forfeitBy) {
  clearTimeout(d.timer);
  duels.delete(d.id);
  d.players.forEach(function (p) { busy.delete(p.studentId); });
  const [p1, p2] = d.players;
  let winner = null;
  if (forfeitBy) winner = d.players.find(function (p) { return p.studentId !== forfeitBy; }).studentId;
  else if (d.bestOf === 3) { if (p1.wins !== p2.wins) winner = p1.wins > p2.wins ? p1.studentId : p2.studentId; }
  else if (p1.hp !== p2.hp) winner = p1.hp > p2.hp ? p1.studentId : p2.studentId;
  const xp = {};
  const capped = {};
  const tooShort = forfeitBy && d.idx < 2;
  const table = d.bestOf === 3 ? XP_BO3 : XP;
  d.players.forEach(function (p) {
    const amount = p.studentId === forfeitBy || tooShort ? 0
      : (winner === null ? table.draw : (winner === p.studentId ? table.win : (p.correct > 0 ? table.loss : 0)));
    if (!amount || p.studentId === 'MASTER') return;
    if (takeRewardSlot(p.studentId)) xp[p.studentId] = amount;
    else capped[p.studentId] = true;
  });
  emit(d, Object.assign(base(d), { phase: 'done', winner: winner, forfeitBy: forfeitBy || null, xp: xp, capped: capped }));
  if (winner) announce(d.roomKey, winner, '🏆');
  toRoom(d.roomKey, 'game:duel:live', { duelId: d.id, ended: true, winner: winner });
  require('./gameActivity').record('fduel', d.players.map(function (p) {
    const foe = d.players.find(function (x) { return x !== p; });
    return { studentId: p.studentId, points: p.hp, correct: p.correct, total: Math.min(d.questions.length, Math.max(0, d.idx + (d.phase === 'reveal' || d.phase === 'pick' ? 1 : 0))),
      won: winner === null ? null : winner === p.studentId, xp: xp[p.studentId] || 0,
      meta: { vs: foe.studentId, vsName: foe.name, forfeit: forfeitBy || null, bestOf: d.bestOf, wins: p.wins, foeWins: foe.wins } };
  })).catch(function () {});
  const addXp = require('./gameQuestService').addXp;
  await Promise.all(Object.keys(xp).map(function (sid) {
    return addXp(sid, xp[sid]).catch(function (e) { console.error('friend duel xp', sid, e.message); });
  }));
  return { winner: winner, xp: xp, roomKey: d.roomKey };
}

function answer(studentId, duelId, idx, choice) {
  const sid = String(studentId);
  const d = duels.get(String(duelId || ''));
  if (!d || !d.players.some(function (p) { return p.studentId === sid; })) return { ok: false, error: 'This duel is over.' };
  if (d.phase !== 'question' || Number(idx) !== d.idx) return { ok: false, error: 'Too late!' };
  if (d.answers.has(sid)) return { ok: false, error: 'You already answered.' };
  const q = d.questions[d.idx];
  if (q.choices.indexOf(choice) < 0) return { ok: false, error: 'Pick one of the answers.' };
  const now = Date.now();
  if (now > d.phaseEnds) return { ok: false, error: 'Time is up!' };
  const me = d.players.find(function (p) { return p.studentId === sid; });
  const correct = choice === q.correct;
  d.answers.set(sid, { choice: choice, at: now });
  emit(d, { duelId: d.id, phase: 'progress', round: d.idx, answered: Array.from(d.answers.keys()) });
  if (d.answers.size >= d.players.length) schedule(d, 30, function () { tryClose(d); });
  const gain = correct ? chargeOf(q) : 0;
  return {
    ok: true,
    correct: correct,
    gain: gain,
    mana: Math.min(MANA_MAX, me.energy + gain),
    costs: SKILL_COST,
    manaMax: MANA_MAX,
    unlocked: { power: !!me.powerOk, ult: !!me.ultOk }
  };
}

function cast(studentId, duelId, idx, skill) {
  const sid = String(studentId);
  const d = duels.get(String(duelId || ''));
  if (!d || !d.players.some(function (p) { return p.studentId === sid; })) return { ok: false, error: 'This duel is over.' };
  if ((d.phase !== 'question' && d.phase !== 'pick') || Number(idx) !== d.idx) return { ok: false, error: 'Too late!' };
  const a = d.answers.get(sid);
  if (!a) return { ok: false, error: 'Answer the question first.' };
  const q = d.questions[d.idx];
  if (a.choice !== q.correct) return { ok: false, error: 'That answer did not hit.' };
  if (a.skill) return { ok: true, skill: a.skill };
  const me = d.players.find(function (p) { return p.studentId === sid; });
  const sk = SKILL_COST[skill] != null ? skill : 'basic';
  const mana = Math.min(MANA_MAX, me.energy + chargeOf(q));
  if ((sk === 'power' && !me.powerOk) || (sk === 'ult' && !me.ultOk)) return { ok: false, error: 'That spell is still locked.' };
  if (mana < SKILL_COST[sk]) return { ok: false, error: 'Not enough energy yet.' };
  a.skill = sk;
  tryClose(d);
  return { ok: true, skill: sk };
}

/** Quit button, leaving the room, or disconnecting: the other wizard wins. */
function forfeit(studentId) {
  const sid = String(studentId);
  invites.forEach(function (inv, id) { if (inv.from.studentId === sid || inv.to.studentId === sid) invites.delete(id); });
  const d = duels.get(busy.get(sid));
  if (!d) return null;
  return finish(d, sid);
}

/** Record and recent friendly duels for one student (from the activity log). */
async function history(studentId, vsId) {
  const game = require('./gameService');
  const { data, error } = await game.db().from('game_activity_log').select('won, correct, total, meta, created_at')
    .eq('tenant_id', game.tenant()).eq('student_id', String(studentId)).eq('kind', 'fduel')
    .order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  const rows = data || [];
  const tally = function (list) {
    return list.reduce(function (a, r) {
      if (r.won === true) a.w += 1; else if (r.won === false) a.l += 1; else a.d += 1;
      return a;
    }, { w: 0, l: 0, d: 0 });
  };
  const vs = vsId ? rows.filter(function (r) { return r.meta && String(r.meta.vs) === String(vsId); }) : null;
  return {
    record: tally(rows),
    vs: vs ? tally(vs) : null,
    recent: rows.slice(0, 10).map(function (r) {
      const m = r.meta || {};
      return { at: r.created_at, won: r.won, vsName: m.vsName || '?', correct: r.correct, total: r.total, bestOf: m.bestOf || 1,
        score: m.bestOf === 3 ? (m.wins || 0) + '–' + (m.foeWins || 0) : null, forfeit: !!m.forfeit };
    })
  };
}

module.exports = {
  setSender, invite, reply, answer, cast, forfeit, inDuel, stateFor, shutdown, liveIn, roomOf, cheer, history,
  ROUNDS, XP, XP_BO3, XP_DUELS_PER_DAY, CHEERS
};
