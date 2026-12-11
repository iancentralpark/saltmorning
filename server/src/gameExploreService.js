/**
 * Magic Academy Word Trail — "The Lost Lexicon".
 * Regions of landmarks; each landmark is a small English activity picked for the student's level.
 * Daily steps limit how far you walk; stars gate the boss and the next region; everything is persisted.
 */
const game = require('./gameService');
const quests = require('./gameQuestService');
const content = require('./explore/content');
const { TYPES } = require('./explore/activities');

const STEPS_BASE = 6;
const STEPS_YOUNG = 5;
const STEPS_BONUS = 2;
const BOSS_GATE_PCT = 0.5;
const REPLAY_XP_FACTOR = 0.5;
const BOSS_DOLLARS = 1;
const FINAL_BOSS_DOLLARS = 5;
const RUN_STALE_MS = 2 * 3600 * 1000;
const MASTER_GOLD_AT = 5;   // Word Dex gold card
const MASTER_BOX_AT = 3;    // Vocab Booster Leitner box
const HIDDEN_CHANCE = { perfect: 0.6, first: 0.35, replay: 0.25 };
const FESTIVAL_XP_FACTOR = 2;   // weekend festival stops pay double
const FESTIVAL_DOLLARS = 1;     // finishing every stop of a festival
const SPOT_XP = 3;              // daily sparkle on a shared map
const STEPS_SPOT_BONUS = 1;     // visit all three maps' sparkles in a day → one more step
const festival = content.festival;
const WORLD_IDS = Object.keys(content.WORLDS);

const db = game.db;
const tenant = game.tenant;
const err = game.err;

// ------------------------------------------------------------ storage

async function loadState(sid) {
  const { data, error } = await db().from('game_explore_state').select('*')
    .eq('tenant_id', tenant()).eq('student_id', sid).maybeSingle();
  if (error) throw new Error(error.message);
  const today = game.todayStr();
  if (!data) return { day: today, steps_used: 0, pages: 0, shards: 0, meta: {}, fresh: true };
  if (String(data.day) !== today) return Object.assign({}, data, { day: today, steps_used: 0 });
  return data;
}

async function saveState(sid, st) {
  const { error } = await db().from('game_explore_state').upsert({
    tenant_id: tenant(), student_id: sid, day: st.day, steps_used: st.steps_used, pages: st.pages || 0,
    shards: st.shards || 0, meta: st.meta || {}, updated_at: new Date().toISOString()
  }, { onConflict: 'tenant_id,student_id' });
  if (error) throw new Error(error.message);
}

/**
 * Progress map keyed by node id. Non-enumerable extras ride along so every unlock check can see them:
 *   prog.$mastered  — words the student has mastered (Dex gold ∪ Booster box ≥ 3)
 *   prog.$hidden    — discovered hidden-path node ids
 */
async function loadProgress(sid, st) {
  const { scopeVocabTenant } = require('./vocabTenant');
  const [nodes, gold, boxed] = await Promise.all([
    db().from('game_explore_node').select('node_id, stars, clears, best_score, first_cleared_at').eq('tenant_id', tenant()).eq('student_id', sid),
    db().from('game_word_cards').select('word_id').eq('tenant_id', tenant()).eq('student_id', sid).gte('correct', MASTER_GOLD_AT).limit(3000)
      .then(function (r) { return r.data || []; }, function () { return []; }),
    scopeVocabTenant(db().from('vocab_student_progress').select('word_id').eq('student_id', sid).gte('box', MASTER_BOX_AT).limit(3000))
      .then(function (r) { return r.data || []; }, function () { return []; })
  ]);
  if (nodes.error) throw new Error(nodes.error.message);
  const map = {};
  (nodes.data || []).forEach(function (r) { map[r.node_id] = r; });
  const mastered = {};
  gold.concat(boxed).forEach(function (r) { mastered[String(r.word_id)] = true; });
  Object.defineProperty(map, '$mastered', { value: Object.keys(mastered).length, enumerable: false });
  Object.defineProperty(map, '$hidden', { value: (st && st.meta && st.meta.hidden) || {}, enumerable: false, writable: true });
  return map;
}

async function loadRun(sid) {
  const { data, error } = await db().from('game_explore_run').select('run_id, node_id, payload, started_at')
    .eq('tenant_id', tenant()).eq('student_id', sid).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

async function saveRun(sid, run) {
  const { error } = await db().from('game_explore_run').upsert({
    tenant_id: tenant(), student_id: sid, run_id: run.runId, node_id: run.nodeId, payload: run,
    started_at: new Date(run.startedAt).toISOString(), updated_at: new Date().toISOString()
  }, { onConflict: 'tenant_id,student_id' });
  if (error) throw new Error(error.message);
}

async function deleteRun(sid) {
  await db().from('game_explore_run').delete().eq('tenant_id', tenant()).eq('student_id', sid);
}

/** Vocab tests passed today → bonus steps ("study more, walk more"). */
async function vocabPassedToday(sid) {
  const since = new Date(game.todayStr() + 'T00:00:00+09:00').toISOString();
  try {
    const { scopeVocabTenant } = require('./vocabTenant');
    const { count } = await scopeVocabTenant(db().from('vocab_test_attempts').select('id', { count: 'exact', head: true }))
      .eq('student_id', sid).eq('passed', true).gte('created_at', since);
    return (Number(count) || 0) > 0;
  } catch (e) { return false; }
}

async function studentCtx(sid, classId) {
  const learning = require('./vocabLearningService');
  const reading = require('./readingLearningService');
  const state = await learning.getStudentState(sid).catch(function () { return null; });
  const grade = Math.max(1, Math.min(12, Number(state && state.grade_level) || 3));
  let readingEnabled = false;
  try { readingEnabled = !!classId && await reading.isReadingEnabled(classId); } catch (e) { readingEnabled = false; }
  return {
    sid: sid, classId: classId, grade: grade, young: grade <= 3,
    readingGrade: reading.contentGradeFor(reading.readingLevelOf(state)), readingEnabled: readingEnabled
  };
}

// ------------------------------------------------------------ progress maths

function regionStars(region, prog, excludeBoss) {
  let stars = 0, max = 0, cleared = 0;
  region.nodes.forEach(function (n) {
    if (excludeBoss && n.type === 'boss') return;
    max += 3;
    const p = prog[n.id];
    if (p && p.clears > 0) { cleared += 1; stars += Number(p.stars) || 0; }
  });
  return { stars: stars, max: max, cleared: cleared };
}

function bossCleared(region, prog) {
  const b = region.nodes.find(function (n) { return n.type === 'boss'; });
  return !!(b && prog[b.id] && prog[b.id].clears > 0);
}

function regionUnlocked(region, prog) {
  if (region.festival) {
    const s = festival.status();
    // The current weekend's festival is open; older ones stay readable (for a run in progress) but closed.
    return s.open && s.key === region.key ? { ok: true } : { ok: false, festivalClosed: true, daysUntil: s.daysUntil };
  }
  if (!region.unlock) return { ok: true };
  const prev = content.regionOf(region.unlock.region);
  if (!prev) return { ok: true };
  const rs = regionStars(prev, prog, false);
  const needStars = Math.ceil(rs.max * (region.unlock.starsPct || 0));
  const needMastered = Number(region.unlock.mastered) || 0;
  const haveMastered = Number(prog.$mastered) || 0;
  const needBoss = !bossCleared(prev, prog);
  const ok = !needBoss && rs.stars >= needStars && haveMastered >= needMastered;
  return {
    ok: ok, needBoss: needBoss, needStars: needStars, haveStars: rs.stars,
    needMastered: needMastered, haveMastered: haveMastered, prev: prev.name
  };
}

function nodeUnlocked(region, node, prog) {
  if (!regionUnlocked(region, prog).ok) return { ok: false, why: 'region' };
  if (node.hidden) return (prog.$hidden || {})[node.id] ? { ok: true } : { ok: false, why: 'hidden' };
  if (node.order > 0) {
    const prev = region.nodes[node.order - 1];
    if (!(prog[prev.id] && prog[prev.id].clears > 0)) return { ok: false, why: 'path' };
  }
  if (node.type === 'boss') {
    const rs = regionStars(region, prog, true);
    const need = Math.ceil(rs.max * BOSS_GATE_PCT);
    if (rs.stars < need) return { ok: false, why: 'stars', need: need, have: rs.stars };
  }
  return { ok: true };
}

/** Today's sparkle record: { day, worlds: { hadoji: iso, ... } } (resets with the Seoul date). */
function spotsToday(st) {
  const sp = (st && st.meta && st.meta.spots) || {};
  return String(sp.day) === game.todayStr() ? (sp.worlds || {}) : {};
}
function spotsSummary(st) {
  const found = spotsToday(st);
  const n = WORLD_IDS.filter(function (w) { return found[w]; }).length;
  return { today: n, total: WORLD_IDS.length, found: found, bonusStep: n >= WORLD_IDS.length ? STEPS_SPOT_BONUS : 0, bonusMax: STEPS_SPOT_BONUS };
}

async function stepsInfo(sid, st, ctx) {
  const bonus = (await vocabPassedToday(sid)) ? STEPS_BONUS : 0;
  const spots = spotsSummary(st);
  const max = (ctx && ctx.young ? STEPS_YOUNG : STEPS_BASE) + bonus + spots.bonusStep;
  return { used: st.steps_used || 0, max: max, left: Math.max(0, max - (st.steps_used || 0)), bonus: bonus, bonusMax: STEPS_BONUS, spotBonus: spots.bonusStep, spots: spots.today, spotsTotal: spots.total };
}

// ------------------------------------------------------------ views

function regionSummary(region, prog) {
  const rs = regionStars(region, prog, false);
  const un = regionUnlocked(region, prog);
  const hiddenFound = (region.hidden || []).filter(function (n) { return (prog.$hidden || {})[n.id]; }).length;
  return {
    id: region.id, name: region.name, icon: region.icon, blurb: region.blurb, map: region.map, theme: region.theme,
    npc: region.npc, boss: { name: region.boss.name, img: region.boss.img },
    unlocked: un.ok, lock: un.ok ? null : un,
    stars: rs.stars, maxStars: rs.max, cleared: rs.cleared, total: region.nodes.length,
    hiddenFound: hiddenFound, hiddenTotal: (region.hidden || []).length,
    bossCleared: bossCleared(region, prog), complete: rs.cleared === region.nodes.length,
    festival: !!region.festival, key: region.key || null, world: region.world || (region.festival ? content.FESTIVAL_WORLD : null)
  };
}

function worldsSummary(regions) {
  return WORLD_IDS.map(function (w) {
    const meta = content.WORLDS[w];
    const mine = regions.filter(function (r) { return r.world === w; });
    return {
      id: w, chapter: meta.chapter, name: meta.name, title: meta.title, icon: meta.icon, blurb: meta.blurb,
      regions: mine.map(function (r) { return r.id; }),
      unlocked: mine.some(function (r) { return r.unlocked; }),
      complete: mine.length > 0 && mine.every(function (r) { return r.complete; }),
      festival: w === content.FESTIVAL_WORLD
    };
  });
}

/** Hub card for the weekend festival: the open one with progress, or a teaser for the next. */
function festivalSummary(prog) {
  const b = festival.brief();
  if (!b.open) return { open: false, name: b.name, icon: b.icon, blurb: b.blurb, theme: b.theme, host: b.host, daysUntil: b.daysUntil, key: b.key };
  const region = festival.regionFor(b.key);
  return Object.assign(regionSummary(region, prog), { open: true, host: b.host, daysUntil: 0 });
}

function nodeView(region, node, prog) {
  const p = prog[node.id];
  const un = nodeUnlocked(region, node, prog);
  return {
    id: node.id, type: node.type, name: node.name, label: content.TYPE_META[node.type].label, x: node.x, y: node.y,
    steps: node.steps, icon: node.icon, stars: p ? Number(p.stars) || 0 : 0, cleared: !!(p && p.clears > 0),
    hidden: !!node.hidden, from: node.from || null,
    unlocked: un.ok, lock: un.ok ? null : un
  };
}

/** Main-path nodes plus any hidden ones this student has discovered. */
function visibleNodes(region, prog) {
  const hidden = (region.hidden || []).filter(function (n) { return (prog.$hidden || {})[n.id]; });
  return region.nodes.concat(hidden).map(function (n) { return nodeView(region, n, prog); });
}

function publicRun(run, region, node) {
  const act = TYPES[run.state.type];
  return {
    runId: run.runId, nodeId: run.nodeId, type: run.state.type, nodeType: node.type, name: node.name,
    label: content.TYPE_META[run.state.type].label, hint: content.TYPE_META[run.state.type].hint,
    story: node.story || null, scene: node.scene, region: { id: region.id, name: region.name, theme: region.theme },
    npc: region.npc, boss: node.type === 'boss' ? region.boss : null, villain: content.VILLAIN,
    replay: !!run.replay, done: !!run.state.done, hidden: !!node.hidden,
    view: act.view(run.state)
  };
}

// ------------------------------------------------------------ public API

async function getOverview(studentId, classId) {
  const sid = String(studentId);
  const st = await loadState(sid);
  const [prog, run, ctx] = await Promise.all([loadProgress(sid, st), loadRun(sid), studentCtx(sid, classId)]);
  const regions = content.REGIONS.map(function (r) { return regionSummary(r, prog); });
  let active = null;
  if (run && run.payload && !run.payload.state.done && Date.now() - Date.parse(run.started_at) < RUN_STALE_MS) {
    const node = content.nodeOf(run.node_id);
    const region = node && content.regionOf(node.region);
    if (node && region) active = publicRun(run.payload, region, node);
  }
  const foundRes = await db().from('game_explore_found').select('word_id', { count: 'exact', head: true })
    .eq('tenant_id', tenant()).eq('student_id', sid);
  return {
    steps: await stepsInfo(sid, st, ctx),
    pages: st.pages || 0,
    found: Number(foundRes.count) || 0,
    mastered: prog.$mastered || 0,
    regions: regions,
    worlds: worldsSummary(regions),
    spots: spotsSummary(st),
    current: (regions.find(function (r) { return r.unlocked && !r.complete; }) || regions[regions.length - 1]).id,
    active: active,
    festival: festivalSummary(prog),
    villain: content.VILLAIN
  };
}

/** Deterministic sparkle position for a map on a given day (stays put while the student looks for it). */
function spotPosition(worldId, day) {
  let h = 0;
  const s = worldId + '|' + day;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  const r1 = (h % 1000) / 1000, r2 = ((h >>> 10) % 1000) / 1000;
  const box = worldId === 'mrpark' ? { x: [12, 88], y: [56, 82] } : { x: [14, 86], y: [68, 82] };
  return { x: Math.round(box.x[0] + r1 * (box.x[1] - box.x[0])), y: Math.round(box.y[0] + r2 * (box.y[1] - box.y[0])) };
}

/** What a shared map shows: its chapter's region pins, today's sparkle, and (Central Park) the festival. */
async function getWorld(studentId, classId, worldId) {
  const sid = String(studentId);
  const w = content.WORLDS[String(worldId || '')];
  if (!w) throw err('That place is not on the trail.', 'NO_WORLD');
  // Kept lean on purpose: this paints pins the moment a park opens, so only state + progress are read.
  const [st, prog] = await Promise.all([loadState(sid), loadProgress(sid, null)]);
  prog.$hidden = (st.meta && st.meta.hidden) || {};
  const pins = content.regionsOfWorld(w.id).map(function (p) {
    return Object.assign(regionSummary(p.region, prog), { x: p.x, y: p.y });
  });
  const spots = spotsSummary(st);
  const pos = spotPosition(w.id, game.todayStr());
  return {
    world: { id: w.id, chapter: w.chapter, name: w.name, title: w.title, icon: w.icon, blurb: w.blurb },
    regions: pins,
    spot: { found: !!spots.found[w.id], x: pos.x, y: pos.y, xp: SPOT_XP },
    spots: spots,
    festival: w.id === content.FESTIVAL_WORLD ? festivalSummary(prog) : null
  };
}

/** Tap today's sparkle: one word found, a little XP; all three maps in a day → +1 step. */
async function claimSpot(studentId, classId, worldId) {
  const sid = String(studentId);
  const w = content.WORLDS[String(worldId || '')];
  if (!w) throw err('That place is not on the trail.', 'NO_WORLD');
  const st = await loadState(sid);
  const today = game.todayStr();
  const found = spotsToday(st);
  if (found[w.id]) throw err('You already found today\'s sparkle here. Try another park!', 'SPOT_DONE');
  const ctx = await studentCtx(sid, classId);
  const state = await TYPES.find.build(ctx);
  const word = state.word;
  st.meta = st.meta || {};
  st.meta.spots = { day: today, worlds: Object.assign({}, found) };
  st.meta.spots.worlds[w.id] = new Date().toISOString();
  await saveState(sid, st);
  await quests.addXp(sid, SPOT_XP).catch(function () {});
  await db().from('game_explore_found').upsert({
    tenant_id: tenant(), student_id: sid, word_id: word.id, node_id: 'spot_' + w.id, found_at: new Date().toISOString()
  }, { onConflict: 'tenant_id,student_id,word_id' });
  try { require('./gameWordDex').record(sid, word.id, true); } catch (e) { /* ignore */ }
  require('./gameActivity').record('explore', [{ studentId: sid, points: 1, correct: 1, total: 1, won: true, xp: SPOT_XP, meta: { spot: w.id } }]).catch(function () {});
  const spots = spotsSummary(st);
  return {
    word: { id: word.id, w: word.w, ko: word.ko, def: word.def, ex: word.ex },
    xp: SPOT_XP, spots: spots,
    bonusStep: spots.bonusStep > 0,
    steps: await stepsInfo(sid, st, ctx),
    story: spots.bonusStep ? 'All three parks sparkled today — +1 trail step!' :
      (spots.today === 2 ? 'One more park to go for a bonus step!' : 'Sparkles hide in every park, once a day. Find all three for a bonus step!')
  };
}

async function getRegion(studentId, classId, regionId) {
  const sid = String(studentId);
  const region = content.regionOf(regionId);
  if (!region) throw err('That region is not on the map.', 'NO_REGION');
  const st = await loadState(sid);
  const [prog, ctx] = await Promise.all([loadProgress(sid, st), studentCtx(sid, classId)]);
  if (region.festival && !regionUnlocked(region, prog).ok) throw err('The Weekend Festival opens Saturday morning!', 'LOCKED');
  const summary = regionSummary(region, prog);
  const seenIntro = !!(st.meta && st.meta.intro && st.meta.intro[region.id]);
  return { region: summary, nodes: visibleNodes(region, prog), steps: await stepsInfo(sid, st, ctx), intro: seenIntro ? null : region.intro, pages: st.pages || 0 };
}

async function markIntro(studentId, regionId) {
  const sid = String(studentId);
  const st = await loadState(sid);
  st.meta = st.meta || {};
  st.meta.intro = st.meta.intro || {};
  st.meta.intro[String(regionId)] = true;
  await saveState(sid, st);
  return { ok: true };
}

async function startNode(studentId, classId, nodeId) {
  const sid = String(studentId);
  const node = content.nodeOf(nodeId);
  if (!node) throw err('That landmark drifted away.', 'NO_NODE');
  const region = content.regionOf(node.region);
  const st = await loadState(sid);
  const [prog, existing, ctx] = await Promise.all([loadProgress(sid, st), loadRun(sid), studentCtx(sid, classId)]);
  if (existing && existing.payload && !existing.payload.state.done && Date.now() - Date.parse(existing.started_at) < RUN_STALE_MS) {
    const exNode = content.nodeOf(existing.node_id);
    if (exNode && exNode.id !== node.id) throw err('Finish ' + exNode.name + ' first!', 'BUSY');
    if (exNode) return { run: publicRun(existing.payload, region, node), resumed: true };
  }
  const un = nodeUnlocked(region, node, prog);
  if (!un.ok) {
    if (un.why === 'stars') throw err('The boss door needs ' + un.need + ' stars in this region (you have ' + un.have + '). Replay landmarks for more stars!', 'LOCKED');
    if (un.why === 'hidden') throw err('You haven\'t discovered this path yet.', 'LOCKED');
    if (un.why === 'region') {
      const ru = regionUnlocked(region, prog);
      if (ru.festivalClosed) throw err('The Weekend Festival is closed — it opens again Saturday!', 'LOCKED');
      if (ru.needBoss) throw err('Defeat the boss of ' + ru.prev + ' first!', 'LOCKED');
      if (ru.haveStars < ru.needStars) throw err('Collect ' + ru.needStars + ' stars in ' + ru.prev + ' first (you have ' + ru.haveStars + ').', 'LOCKED');
      throw err('Master ' + ru.needMastered + ' words first (you have ' + ru.haveMastered + '). Gold Word Dex cards and Vocab Booster words count!', 'LOCKED');
    }
    throw err('Follow the glowing path — clear the stop before this one first!', 'LOCKED');
  }
  const steps = await stepsInfo(sid, st, ctx);
  if (steps.left < node.steps) {
    throw err(steps.bonus ? 'No steps left today — the trail rests until tomorrow!' : 'No steps left! Pass a Vocab test today for +2 bonus steps, or come back tomorrow.', 'NO_STEPS');
  }
  const act = TYPES[node.type];
  const state = await act.build(ctx, node, region);
  const run = {
    runId: 'tr' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    nodeId: node.id, state: state, startedAt: Date.now(),
    replay: !!(prog[node.id] && prog[node.id].clears > 0), stepsSpent: node.steps
  };
  st.steps_used = (st.steps_used || 0) + node.steps;
  await saveState(sid, st);
  await saveRun(sid, run);
  const out = { run: publicRun(run, region, node), steps: await stepsInfo(sid, st, ctx) };
  if (node.type === 'crossword') {
    try {
      const cx = require('./gameCrosswordService');
      const cxSt = await cx.loadState(sid);
      out.run.lettersLeft = cx.lettersOf(cxSt.meta);
    } catch (e) { out.run.lettersLeft = 0; }
  }
  // Instant activities (find / treasure) finish right away.
  if (state.done) out.result = await finish(sid, classId, run, node, region, ctx);
  return out;
}

async function answer(studentId, classId, runId, body) {
  const sid = String(studentId);
  const row = await loadRun(sid);
  if (!row || row.run_id !== String(runId || '')) throw err('That adventure ended.', 'NO_RUN');
  const run = row.payload;
  const node = content.nodeOf(run.nodeId);
  const region = node && content.regionOf(node.region);
  if (!node || !region) { await deleteRun(sid); throw err('That landmark drifted away.', 'NO_NODE'); }
  if (run.state.done) throw err('Already finished — head back to the map.', 'DONE');
  const act = TYPES[run.state.type];
  const bodyIn = body || {};
  let lettersLeft = null;
  if (run.state.type === 'crossword' && String(bodyIn.action || '') === 'letter') {
    const cx = require('./gameCrosswordService');
    const st = await cx.loadState(sid);
    const have = cx.lettersOf(st.meta);
    if (have < 1) throw err('No letter hints left — buy Crossword Letters ×5 in the Shop ($1)!', 'NO_LETTERS', 402);
    st.meta.crossword_letters = have - 1;
    await cx.saveState(sid, st);
    lettersLeft = have - 1;
  }
  const step = act.answer(run.state, bodyIn);
  if (run.state.type === 'crossword' && String(bodyIn.action || '') === 'letter' && !step.ok && !step.letter && lettersLeft != null) {
    const cx = require('./gameCrosswordService');
    await cx.addLetters(sid, 1);
    lettersLeft += 1;
  }
  if (step.wordId) {
    try { require('./gameWordDex').record(sid, step.wordId, !!step.correct); } catch (e) { /* ignore */ }
  }
  if (lettersLeft != null) step.lettersLeft = lettersLeft;
  else if (run.state.type === 'crossword') {
    try {
      const cx = require('./gameCrosswordService');
      const st = await cx.loadState(sid);
      step.lettersLeft = cx.lettersOf(st.meta);
      lettersLeft = step.lettersLeft;
    } catch (e) { /* ignore */ }
  }
  const out = { step: step, run: publicRun(run, region, node) };
  if (lettersLeft != null) out.run.lettersLeft = lettersLeft;
  if (run.state.done) {
    out.result = await finish(sid, classId, run, node, region, await studentCtx(sid, classId));
  } else {
    await saveRun(sid, run);
  }
  return out;
}

async function finish(sid, classId, run, node, region, ctx) {
  const s = run.state;
  const won = s.type === 'boss' ? !!s.won : true;
  let st = await loadState(sid);
  const prog = await loadProgress(sid, st);
  const prev = prog[node.id];
  const first = won && !(prev && prev.clears > 0);
  const stars = won ? Math.max(0, Math.min(3, Number(s.stars) || 0)) : 0;
  let xp = 0, reward = null, page = false, dollars = 0, egg = null, discovered = null, festivalDone = false;
  if (won) {
    // Crossword Reveal shows answers — clear the stop for path progress, but no XP farm.
    const gaveUp = s.type === 'crossword' && !!s.revealed;
    const base = content.TYPE_META[node.type].xp * (region.festival ? FESTIVAL_XP_FACTOR : 1);
    xp = gaveUp ? 0 : Math.round(first ? base : base * REPLAY_XP_FACTOR);
    if (!gaveUp && stars === 3 && first) xp += 2;
    if (!gaveUp && node.hidden && first) xp += 3;
    if (xp) await quests.addXp(sid, xp).catch(function (e) { console.error('trail xp', e.message || e); });
    if (first) {
      page = true;
      if (node.type === 'treasure') reward = await quests.rollChest(sid, node.hidden || region.festival ? 'daily' : 'drop', region.festival ? 'Festival Prize' : 'Trail Chest').catch(function () { return null; });
      else if (node.hidden) reward = await quests.rollChest(sid, 'drop', 'Hidden Path Chest').catch(function () { return null; });
      if (node.type === 'boss') {
        const isFinal = !!region.boss.final;
        reward = await quests.rollChest(sid, isFinal ? 'weekly' : 'daily', region.boss.name + ' Chest').catch(function () { return null; });
        const amount = isFinal ? FINAL_BOSS_DOLLARS : BOSS_DOLLARS;
        if (classId) {
          try { await require('./dollarService').applyDollarAdjustment(classId, sid, amount, 'Word Trail boss: ' + region.boss.name); dollars = amount; } catch (e) { dollars = 0; }
        }
        if (region.egg) egg = await grantEgg(sid, region.egg, region.name).catch(function (e) { console.error('trail egg', e.message || e); return null; });
      }
    } else if (node.type === 'treasure' && Math.random() < 0.25) {
      reward = await quests.rollChest(sid, 'drop', 'Trail Chest').catch(function () { return null; });
    }
    // Hidden paths branch off this landmark: a chance to notice one each time you clear it.
    const branches = (region.hiddenFrom || {})[node.id] || [];
    const undiscovered = branches.filter(function (h) { return !(prog.$hidden || {})[h.id]; });
    if (undiscovered.length) {
      const chance = first ? (stars === 3 ? HIDDEN_CHANCE.perfect : HIDDEN_CHANCE.first) : HIDDEN_CHANCE.replay;
      if (Math.random() < chance) {
        const h = undiscovered[0];
        st.meta = st.meta || {};
        st.meta.hidden = st.meta.hidden || {};
        st.meta.hidden[h.id] = new Date().toISOString();
        await saveState(sid, st);
        prog.$hidden = st.meta.hidden;
        discovered = { id: h.id, name: h.name, type: h.type, label: content.TYPE_META[h.type].label };
      }
    }
    const { error } = await db().from('game_explore_node').upsert({
      tenant_id: tenant(), student_id: sid, node_id: node.id,
      stars: Math.max(stars, prev ? Number(prev.stars) || 0 : 0),
      clears: (prev ? Number(prev.clears) || 0 : 0) + 1,
      best_score: Math.max(stars, prev ? Number(prev.best_score) || 0 : 0),
      first_cleared_at: prev && prev.first_cleared_at ? prev.first_cleared_at : new Date().toISOString(),
      updated_at: new Date().toISOString()
    }, { onConflict: 'tenant_id,student_id,node_id' });
    if (error) throw new Error(error.message);
    if (page) {
      st = await loadState(sid);
      st.pages = (st.pages || 0) + 1;
      await saveState(sid, st);
    }
    if (s.type === 'find' && s.word) {
      await db().from('game_explore_found').upsert({
        tenant_id: tenant(), student_id: sid, word_id: s.word.id, node_id: node.id, found_at: new Date().toISOString()
      }, { onConflict: 'tenant_id,student_id,word_id' });
      try { require('./gameWordDex').record(sid, s.word.id, true); } catch (e) { /* ignore */ }
    }
  }
  await deleteRun(sid);
  require('./gameActivity').record('explore', [{
    studentId: sid, points: stars, correct: (s.correctIds || []).length, total: (s.wordIds || []).length || 1,
    won: won, xp: xp, meta: { region: region.id, node: node.id, type: s.type, stars: stars, first: first }
  }]).catch(function () {});
  const progAfter = await loadProgress(sid, st);
  const summary = regionSummary(region, progAfter);
  const next = node.hidden ? null : (region.nodes[node.order + 1] || null);
  // Finishing every stop of a weekend festival: a dollar, once per weekend.
  if (won && first && region.festival && summary.complete) {
    festivalDone = true;
    if (classId) {
      try { await require('./dollarService').applyDollarAdjustment(classId, sid, FESTIVAL_DOLLARS, 'Word Trail festival: ' + region.name); dollars += FESTIVAL_DOLLARS; } catch (e) { /* no dollars outside a class */ }
    }
  }
  let story;
  if (!won) story = region.boss.name + ' knocked you back! Rest up and try again — every try teaches you its words.';
  else if (festivalDone) story = 'You finished the whole ' + region.name + '! ' + region.npc.name + ' pins a festival ribbon on you. See you next weekend!';
  else if (region.festival && node.type === 'treasure') story = 'The Prize Tent flaps open. Festival stops pay double pages — every one counts!';
  else if (node.type === 'boss' && region.boss.final) story = 'Ink Blot bursts into a thousand harmless drops! The Lost Lexicon is whole again — and every word in it is yours.';
  else if (node.type === 'boss') story = region.boss.name + ' melts into a puddle! The last page of ' + region.name + ' floats back to the Lexicon.';
  else if (s.type === 'speed') story = 'Time! You answered ' + (s.correct || 0) + ' in ' + s.seconds + ' seconds.' + (stars === 3 ? ' Lightning fast!' : ' Come back faster for more stars!');
  else if (node.hidden) story = 'A secret page! Hidden paths hold the rarest pages of the Lexicon.';
  else if (stars === 3) story = 'Perfect! A Lexicon page glows and the path ahead lights up.';
  else if (stars >= 1) story = 'A page returns to the Lexicon. Replay later for all three stars!';
  else story = 'Phew — you made it through, but the page is still faded. Come back for stars!';
  return {
    won: won, stars: stars, first: first, xp: xp, reward: reward, page: page, dollars: dollars, story: story, egg: egg, discovered: discovered,
    found: s.type === 'find' && s.word ? { w: s.word.w, ko: s.word.ko, def: s.word.def } : null,
    region: summary, next: next ? { id: next.id, name: next.name } : null, regionComplete: summary.complete,
    final: !!(node.type === 'boss' && region.boss.final && won), festival: !!region.festival, festivalDone: festivalDone
  };
}

/** Region boss first-clear gift: a pet egg (goes straight onto a free nest). */
async function grantEgg(sid, eggItemId, regionName) {
  const catalog = await game.loadCatalog();
  const it = catalog.find(function (x) { return x.id === eggItemId; });
  if (!it) return null;
  const { error } = await db().from('game_inventory').insert({ tenant_id: tenant(), student_id: sid, item_id: it.id, price_paid: 0 });
  if (error) throw new Error(error.message);
  await require('./gamePetService').createEgg(sid, it.id);
  return { type: 'item', label: regionName + ' Egg', item: game.itemView(it) };
}

async function abandon(studentId) {
  await deleteRun(String(studentId));
  return { ok: true };
}

async function getBook(studentId) {
  const sid = String(studentId);
  const st = await loadState(sid);
  const [prog, foundRes] = await Promise.all([
    loadProgress(sid, st),
    db().from('game_explore_found').select('word_id, node_id, found_at').eq('tenant_id', tenant()).eq('student_id', sid)
      .order('found_at', { ascending: false }).limit(400)
  ]);
  if (foundRes.error) throw new Error(foundRes.error.message);
  const ids = (foundRes.data || []).map(function (r) { return r.word_id; });
  let words = [];
  if (ids.length) {
    const { data } = await db().from('vocab_words').select('word_id, word, korean_meaning, simple_definition').in('word_id', ids.slice(0, 400));
    const byId = {};
    (data || []).forEach(function (w) { byId[w.word_id] = w; });
    words = (foundRes.data || []).map(function (r) {
      const w = byId[r.word_id];
      const node = content.nodeOf(r.node_id);
      const spotWorld = /^spot_(\w+)$/.test(String(r.node_id)) && content.WORLDS[RegExp.$1];
      return w ? { id: w.word_id, w: w.word, ko: w.korean_meaning, def: w.simple_definition, at: r.found_at, where: node ? node.name : (spotWorld ? spotWorld.name + ' ✨' : '') } : null;
    }).filter(Boolean);
  }
  return {
    pages: st.pages || 0,
    mastered: prog.$mastered || 0,
    found: words,
    regions: content.REGIONS.map(function (r) { return regionSummary(r, prog); })
  };
}

/** Trail stats for titles (bosses beaten, hidden paths found, final boss). */
async function trailStats(studentId) {
  const sid = String(studentId);
  const [nodes, st] = await Promise.all([
    db().from('game_explore_node').select('node_id').eq('tenant_id', tenant()).eq('student_id', sid).gt('clears', 0).then(function (r) { return r.data || []; }, function () { return []; }),
    loadState(sid).catch(function () { return {}; })
  ]);
  const cleared = {};
  nodes.forEach(function (r) { cleared[r.node_id] = true; });
  return {
    bosses: content.BOSS_IDS.filter(function (id) { return cleared[id]; }).length,
    hidden: Object.keys((st.meta && st.meta.hidden) || {}).length,
    finalBoss: !!cleared[content.FINAL_BOSS_ID],
    festivals: festivalsFinished(Object.keys(cleared))
  };
}

/** Weekends where every festival stop was cleared. */
function festivalsFinished(nodeIds) {
  const byWeek = {};
  nodeIds.forEach(function (id) {
    const p = festival.parseNodeId(id);
    if (p) byWeek[p.key] = (byWeek[p.key] || 0) + 1;
  });
  return Object.keys(byWeek).filter(function (k) { return byWeek[k] >= festival.regionFor(k).nodes.length; }).length;
}

/**
 * Teacher view: one row per student with where they are on the trail.
 * `students` = [{ id, name }] (the caller owns roster/authorization).
 */
async function classTrail(students) {
  const ids = students.map(function (s) { return String(s.id); });
  const regionsOut = content.REGIONS.map(function (r) { return { id: r.id, name: r.name, icon: r.icon, nodes: r.nodes.length }; });
  if (!ids.length) return { students: [], regions: regionsOut, festival: festival.brief() };
  const [nodesRes, statesRes, foundRes] = await Promise.all([
    db().from('game_explore_node').select('student_id, node_id, stars, clears, updated_at').eq('tenant_id', tenant()).in('student_id', ids).limit(20000),
    db().from('game_explore_state').select('student_id, day, steps_used, pages, meta, updated_at').eq('tenant_id', tenant()).in('student_id', ids),
    db().from('game_explore_found').select('student_id').eq('tenant_id', tenant()).in('student_id', ids).limit(20000)
  ]);
  if (nodesRes.error) throw new Error(nodesRes.error.message);
  const nodesBy = {}, stateBy = {}, foundBy = {};
  (nodesRes.data || []).forEach(function (r) { (nodesBy[r.student_id] = nodesBy[r.student_id] || []).push(r); });
  (statesRes.data || []).forEach(function (r) { stateBy[r.student_id] = r; });
  (foundRes.data || []).forEach(function (r) { foundBy[r.student_id] = (foundBy[r.student_id] || 0) + 1; });
  const today = game.todayStr();
  const rows = students.map(function (s) {
    const sid = String(s.id);
    const prog = {};
    let last = null, stars = 0, cleared = 0, replays = 0;
    (nodesBy[sid] || []).forEach(function (r) {
      prog[r.node_id] = r;
      if (r.clears > 0) { cleared += 1; stars += Number(r.stars) || 0; replays += Math.max(0, Number(r.clears) - 1); }
      if (!last || r.updated_at > last) last = r.updated_at;
    });
    const st = stateBy[sid] || {};
    const hidden = Object.keys((st.meta && st.meta.hidden) || {}).length;
    Object.defineProperty(prog, '$mastered', { value: 0, enumerable: false });
    Object.defineProperty(prog, '$hidden', { value: (st.meta && st.meta.hidden) || {}, enumerable: false });
    // Furthest region with any progress; "reached" = boss beaten count.
    let current = null, bosses = 0;
    content.REGIONS.forEach(function (r) {
      const rs = regionStars(r, prog, false);
      if (rs.cleared > 0) current = { id: r.id, name: r.name, icon: r.icon, cleared: rs.cleared, total: r.nodes.length, stars: rs.stars, max: rs.max };
      if (bossCleared(r, prog)) bosses += 1;
    });
    return {
      id: sid, name: s.name || sid,
      region: current, bosses: bosses, finalBoss: !!(prog[content.FINAL_BOSS_ID] && prog[content.FINAL_BOSS_ID].clears > 0),
      cleared: cleared, stars: stars, replays: replays, hidden: hidden, pages: Number(st.pages) || 0, found: foundBy[sid] || 0,
      festivals: festivalsFinished(Object.keys(prog)),
      stepsToday: st.day === today ? Number(st.steps_used) || 0 : 0,
      lastPlayed: last
    };
  });
  return { students: rows, regions: regionsOut, festival: festival.brief() };
}

/** Word to pronounce for the current round of a spell / sound run (never exposed in a URL). */
async function audioWord(studentId, runId) {
  const row = await loadRun(String(studentId));
  if (!row || row.run_id !== String(runId || '')) throw err('That adventure ended.', 'NO_RUN');
  const act = TYPES[row.payload.state.type];
  const w = act && act.audioWord ? act.audioWord(row.payload.state) : null;
  if (!w) throw err('Nothing to hear here.', 'NO_AUDIO');
  return w;
}

module.exports = { getOverview, getRegion, getWorld, claimSpot, markIntro, startNode, answer, abandon, getBook, audioWord, trailStats, classTrail, STEPS_BASE, STEPS_YOUNG, STEPS_BONUS };
