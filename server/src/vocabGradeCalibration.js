/**
 * Grade-level calibration for vocab_words.
 *
 * Pipeline:
 *  1) Frequency rank (Google 10k ≈ COCA/Oxford commonness proxy) → base grade
 *  2) Educational overlays:
 *     - Elementary STEM / school-life words → force down (≤ grade 4)
 *     - AWL (Academic Word List) → force up (≥ grade 8)
 *     - Sadlier-style middle/high workshop bands → pin to grade 6–12
 *  3) If word missing from frequency list, keep existing AI grade as soft prior
 *     but still apply overlays.
 */
const fs = require('fs');
const path = require('path');
const { GRADE_MIN, GRADE_MAX, tierForGrade } = require('./vocabPlacementService');

const DATA_DIR = path.join(__dirname, '..', 'data');

/** Frequency rank → US/ESL grade (spread waist across 4–9; avoid dumping into 8). */
function gradeFromFrequencyRank(rank) {
  if (rank == null || !Number.isFinite(rank) || rank <= 0) return null;
  if (rank <= 350) return 1;
  if (rank <= 700) return 2;
  if (rank <= 1200) return 3;
  if (rank <= 2000) return 4;
  if (rank <= 3000) return 5;
  if (rank <= 4200) return 6;
  if (rank <= 5500) return 7;
  if (rank <= 7000) return 8;
  if (rank <= 8500) return 9;
  if (rank <= 10000) return 10;
  return 11;
}

/** Coxhead AWL headwords (core set — academic force-up). */
const AWL_HEADWORDS = `
abandon abstract academy access accommodate accompany accumulate accurate achieve acknowledge
acquire adapt adequate adjacent adjust administrate adult advocate affect aggregate aggressive
aid albeit allocate alter alternative ambiguous amend analogy analyse annual anticipate apparent
append appreciate approach appropriate approximate arbitrary area aspect assemble assess assign
assist assume assure attach attain attitude attribute author authority automate available aware
behalf benefit bias bond brief bulk capable capacity category cease challenge channel chapter
chart chemical circumstance cite civil clarify classic clause code coherent coincide collapse
colleague commence comment commission commit commodity communicate community compatible compensate
compile complement complex component compound comprehensive comprise compute conceive concentrate
concept conclude concurrent conduct confer confine confirm conflict conform consent consequent
considerable consist constant constitute constrain construct consult consume contact contemporary
context contract contradict contrary contrast contribute controversy convene converse convert
convince cooperate coordinate core corporate correspond couple create credit criteria crucial
culture currency cycle data debate decade decline deduce define definite demonstrate denote
deny depress derive design despite detect deviate device devote differentiate dimension diminish
discrete discriminate displace display dispose distinct distort distribute diverse document
domain domestic dominate draft drama duration dynamic economy edit element eliminate emerge
emphasis empirical enable encounter energy enforce enhance enormous ensure entity environment
equate equip equivalent erode error establish estate estimate ethic ethnic evaluate eventual
evident evolve exceed exclude exhibit expand expert explicit exploit export expose external
extract facilitate factor feature federal fee file final finance finite flexible fluctuate
focus format formula forthcoming foundation framework function fund fundamental furthermore
gender generate generation globe goal grade grant guarantee guideline hence hierarchy highlight
hypothesis identical ideology ignorant illustrate image immigrate impact implement implicate
imply impose incentive incidence incline income incorporate index indicate individual induce
inevitable infer infrastructure inherent inhibit initial initiate injure innovate input insert
insight inspect instance institute instruct integral integrate integrity intelligence intense
interact intermediate internal interpret interval intervene intrinsic invest investigate invoke
involve isolate issue item job journal justify label labour layer lecture legal legislate
levy liberal licence likewise link locate logic maintain major manipulate manual margin mature
maximise mechanism media mediate medical medium mental method migrate military minimal minimise
minimum ministry minor mode modify monitor motivate mutual negate network neutral nevertheless
nonetheless norm normal notion notwithstanding nuclear objective obtain obvious occupy occur
odd offset ongoing option orient outcome output overall overlap overseas panel paradigm paragraph
parallel parameter participate partner passive perceive percent period persist perspective phase
phenomenon philosophy physical plus policy portion pose positive potential practitioner precede
precise predict predominant preliminary presume previous primary prime principal principle prior
priority proceed process professional prohibit project promote proportion propose prospect
protocol psychology publication publish purchase pursue qualitative quote radical random range
ratio rational react recover redefine reduce refer refine regime region register regulate
reinforce reject relax release relevant reluctance rely remove require research reside resolve
resource respond restore restrain restrict retain reveal revenue reverse revise revolution
rigid role route scenario schedule scheme scope section sector secure seek select sequence
series sex shift significant similar simulate site so-called sole somewhat source specific
specify sphere stable statistic status straightforward strategy stress structure style submit
subordinate subsequent subsidy substitute successor sufficient sum summary supplement survey
survive suspend sustain symbol tape target task team technical technique technology temporary
tense terminate text theme theory thereby thesis topic trace tradition transfer transform
transit transmit transport trend trigger ultimate undergo underlie undertake uniform unify
unique utilise valid vary vehicle version via violate virtual visible vision visual volume
voluntary welfare whereas whereby widespread
`.split(/\s+/).map(function (w) { return w.trim().toLowerCase(); }).filter(Boolean);

/**
 * Elementary Science / Math / school-life vocab → keep early-elementary.
 * (Even if frequency rank is mid, force down.)
 */
const ELEMENTARY_STEM = `
add subtract multiply divide equal equation fraction decimal percent graph chart measure
meter liter gram kilogram centimeter millimeter temperature degree Celsius Fahrenheit
solid liquid gas melt freeze boil evaporate condense magnet gravity force energy motion
push pull friction habitat mammal reptile amphibian insect bird fish plant seed root stem
leaf flower fruit photosynthesis oxygen carbon dioxide water cycle weather cloud
rain snow thunder lightning season spring summer autumn winter fall soil rock mineral
fossil volcano earthquake planet moon star sun earth orbit rotate revolve microscope
telescope experiment observe hypothesis conclusion data table diagram label life cycle
food chain predator prey producer consumer decompose recycle pollution reduce reuse
triangle square circle rectangle angle side vertex parallel perimeter area volume
odd even prime factor multiple pattern sequence estimate round nearest
classroom homework recess cafeteria playground teacher student principal schedule
mom dad mother father baby kid child boy girl school friend family home
happy sad big small hot cold fast slow walk run jump play sing read write
draw paint cook clean wash sleep eat drink apple banana bread milk water
dog cat bird fish rabbit turtle frog chicken duck horse cow pig sheep
`.split(/\s+/).map(function (w) { return w.trim().toLowerCase(); }).filter(Boolean);

/**
 * Sadlier-style middle / high workshop bands (approximate public headwords).
 * Level C–D ~ grades 6–8, E–F ~ 9–10, G–H ~ 11–12.
 */
const SADLIER_BANDS = {
  6: `abandon acute adversary alienate animate bleak bluff cordial cynical drab durable
    escalate evade exhilarate grimy hazardous hinder horde impel impermeable interminable
    inundate malign mediocre nimble oasis obsolete painstaking paradigm perennial
    perturb pensive plausible poised ponder potential premature prior proximity quench
    random rebellious relish remnant retrieve rigorous rustic simultaneous skeptical
    sojourn solace sordid spectator stagnant succumb sullen synopsis terse thwart
    tirade transparent treacherous trickle trudge unanimous unique unruly versatile
    vindictive vivid wrangle`.split(/\s+/),
  8: `adage bonanza churlish citadel collaborate decree discordant evolve excerpt grope
    hover jostle laggard plaudits preclude revert rubble servile vigil wrangle
    admonish breach brigand circumspect commandeer cumbersome deadlock debris dilemma
    efface muddle opinionated perennial predispose relinquish salvage spasmodic spurious
    unbridled deadlocked`.split(/\s+/),
  10: `abet aghast avocation blatant catalyze crescendo embellish flaunt gregarious
    impeccable importune medley murky procrastinate pugnacious receptacle reiterative
    reprehensible saturate stigmatize ulterior vitriolic wistful`.split(/\s+/),
  12: `abjure abrogate abscond accolade accost accretion acuity adamant adjunct
    admonitory adulation adulterate aesthetic affable affinity aggrandize alacrity
    alchemy amalgamate ambivalent ambulatory ameliorate amenable amorphous anachronism
    analogous anathema anomaly antipathy antithetical apocryphal apogee apostate
    apotheosis apparition appellation apposite apprise approbation appropriate
    arabesque archaic arduous arrant arrest artless ascetic asperity aspersion
    assay assiduous assuage astringent atrophy attenuate audacious augury august
    auspice austere avarice aver axiomatic`.split(/\s+/)
};

function normalizeWordKey(word) {
  return String(word || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9'-]/g, '');
}

function loadFrequencyRankMap() {
  const file = path.join(DATA_DIR, 'google-10000-english.txt');
  const map = Object.create(null);
  if (!fs.existsSync(file)) return map;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  let rank = 0;
  lines.forEach(function (line) {
    const w = normalizeWordKey(line);
    if (!w) return;
    rank += 1;
    if (map[w] == null) map[w] = rank;
  });
  return map;
}

function buildOverlayMaps() {
  const awl = Object.create(null);
  AWL_HEADWORDS.forEach(function (w) { awl[normalizeWordKey(w)] = true; });

  const elementary = Object.create(null);
  ELEMENTARY_STEM.forEach(function (w) { elementary[normalizeWordKey(w)] = true; });

  const sadlier = Object.create(null);
  Object.keys(SADLIER_BANDS).forEach(function (gradeStr) {
    const g = Number(gradeStr);
    SADLIER_BANDS[gradeStr].forEach(function (w) {
      const k = normalizeWordKey(w);
      if (!k) return;
      // Keep the highest pinned band if overlap
      if (sadlier[k] == null || sadlier[k] < g) sadlier[k] = g;
    });
  });

  return { awl: awl, elementary: elementary, sadlier: sadlier };
}

let _cache = null;
function getCalibrationIndex() {
  if (_cache) return _cache;
  _cache = {
    freq: loadFrequencyRankMap(),
    overlays: buildOverlayMaps()
  };
  return _cache;
}

/**
 * Compute calibrated grade for one word.
 * @returns {{ gradeLevel: number, tierName: string, source: string, frequencyRank: number|null, reasons: string[] }}
 */
function calibrateWordGrade(word, currentGrade) {
  const key = normalizeWordKey(word);
  const idx = getCalibrationIndex();
  const reasons = [];
  const rank = key && idx.freq[key] != null ? idx.freq[key] : null;

  let grade = gradeFromFrequencyRank(rank);
  if (grade != null) {
    reasons.push('freq_rank_' + rank);
  } else if (currentGrade != null && Number.isFinite(Number(currentGrade))) {
    // Outside top-10k: keep prior (do NOT floor everyone to 8 — that caused the Diamond spike).
    grade = Math.round(Number(currentGrade));
    reasons.push('keep_prior_outside_10k');
  } else {
    grade = 9;
    reasons.push('default_rare');
  }

  // 2차 보정 overlays
  if (key && idx.overlays.elementary[key]) {
    const before = grade;
    grade = Math.min(grade, 4);
    if (grade !== before) reasons.push('elementary_down');
    else reasons.push('elementary_cap');
  }

  if (key && idx.overlays.sadlier[key] != null) {
    grade = idx.overlays.sadlier[key];
    reasons.push('sadlier_band_' + grade);
  }

  if (key && idx.overlays.awl[key]) {
    const before = grade;
    // AWL floor at 7 (Emerald+) — not a hard dump into 8
    grade = Math.max(grade, 7);
    if (grade !== before) reasons.push('awl_up');
    else reasons.push('awl_floor');
  }

  grade = Math.max(GRADE_MIN, Math.min(GRADE_MAX, Math.round(grade)));
  const tier = tierForGrade(grade);
  return {
    gradeLevel: grade,
    tierName: tier.name,
    source: reasons[0] || 'calibrated',
    frequencyRank: rank,
    reasons: reasons
  };
}

function calibrationStats() {
  const idx = getCalibrationIndex();
  return {
    frequencyWords: Object.keys(idx.freq).length,
    awlWords: Object.keys(idx.overlays.awl).length,
    elementaryWords: Object.keys(idx.overlays.elementary).length,
    sadlierWords: Object.keys(idx.overlays.sadlier).length
  };
}

module.exports = {
  calibrateWordGrade,
  gradeFromFrequencyRank,
  calibrationStats,
  normalizeWordKey,
  getCalibrationIndex
};
