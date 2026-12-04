/**
 * Word Trail activities. Each type has build(ctx, node) → state and answer(state, body) → step result.
 * `state` is stored server-side (game_explore_run.payload) and never sent to the client;
 * `view(state)` strips answers. Every activity ends with `stars` 0–3.
 */
const { buildClozePrompt } = require('../vocabClozeUtils');

const DECOY_LETTERS = 'abcdefghilmnoprstu';

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

function token() {
  return Math.random().toString(36).slice(2, 8);
}

function defOf(w) {
  const basic = (w.levels && w.levels.basic) || {};
  return String(w.simple_definition || basic.intuitive_definition || '').trim();
}

function compact(w) {
  return {
    id: String(w.word_id),
    w: String(w.word || '').trim(),
    def: defOf(w),
    ko: String(w.korean_meaning || '').trim(),
    ex: String(w.example_sentence || '').trim(),
    cloze: buildClozePrompt(w),
    wrong: Array.isArray(w.wrong_options) ? w.wrong_options.map(String).filter(Boolean) : [],
    pos: String(w.part_of_speech || '').trim().toLowerCase(),
    syn: Array.isArray(w.synonyms) ? w.synonyms.map(function (s) { return String(s).trim(); }).filter(Boolean) : [],
    ant: Array.isArray(w.antonyms) ? w.antonyms.map(function (s) { return String(s).trim(); }).filter(Boolean) : []
  };
}

function noWords(msg) {
  return Object.assign(new Error(msg || 'Not enough words at your level yet — ask your teacher to add more!'), { code: 'NO_WORDS' });
}

/** Words this student keeps missing (Vocab Booster box/wrong_count + Word Dex cards), best-first. */
async function mistakeWords(ctx, n) {
  const game = require('../gameService');
  const { scopeVocabTenant } = require('../vocabTenant');
  const vocab = require('../vocabLearningService');
  const db = game.db();
  const [a, b] = await Promise.all([
    scopeVocabTenant(db.from('vocab_student_progress').select('word_id, wrong_count, box').eq('student_id', ctx.sid).gt('wrong_count', 0)
      .order('updated_at', { ascending: false }).limit(80)).then(function (r) { return r.data || []; }, function () { return []; }),
    db.from('game_word_cards').select('word_id, seen, correct').eq('tenant_id', game.tenant()).eq('student_id', ctx.sid)
      .order('updated_at', { ascending: false }).limit(200).then(function (r) { return r.data || []; }, function () { return []; })
  ]);
  const score = {};
  a.forEach(function (r) { score[r.word_id] = (score[r.word_id] || 0) + (Number(r.wrong_count) || 0) * (Number(r.box) <= 1 ? 2 : 1); });
  b.forEach(function (r) { const miss = (Number(r.seen) || 0) - (Number(r.correct) || 0); if (miss > 0) score[r.word_id] = (score[r.word_id] || 0) + miss; });
  const ids = Object.keys(score).sort(function (x, y) { return score[y] - score[x]; }).slice(0, 24);
  if (!ids.length) return [];
  const rows = await vocab.getWordsByIds(shuffle(ids).slice(0, n * 2));
  const seen = {};
  return rows.map(compact).filter(function (c) {
    if (!c.w || !c.def || seen[c.w.toLowerCase()]) return false;
    seen[c.w.toLowerCase()] = true;
    return true;
  }).slice(0, n);
}

const POS_NAME = { noun: 'Noun', verb: 'Verb', adjective: 'Adjective', adverb: 'Adverb' };
const POS_DESC = { noun: 'naming words (nouns)', verb: 'action words (verbs)', adjective: 'describing words (adjectives)', adverb: 'adverbs' };

function splitSentences(text) {
  const m = String(text || '').replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]+["”’']?|[^.!?]+$/g) || [];
  return m.map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 1; });
}

function normText(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

/** Index of the sentence that best matches an evidence snippet, or -1. */
function evidenceIndex(sentences, evidence) {
  const e = normText(evidence);
  if (!e) return -1;
  let best = -1, bestScore = 0;
  sentences.forEach(function (s, i) {
    const n = normText(s);
    if (!n) return;
    let score;
    if (n.indexOf(e) >= 0 || e.indexOf(n) >= 0) score = 1;
    else {
      const et = {}; e.split(' ').forEach(function (t) { et[t] = true; });
      const st = n.split(' ');
      const ov = st.filter(function (t) { return et[t]; }).length;
      score = ov / Math.max(Object.keys(et).length, st.length);
    }
    if (score > bestScore) { bestScore = score; best = i; }
  });
  return bestScore >= 0.6 ? best : -1;
}

async function pickPassages(ctx, type, count) {
  if (!ctx.readingEnabled) return { passages: [], questions: [] };
  const reading = require('../readingLearningService');
  let ids = [];
  try { ids = await reading.pickPassageIds(ctx.sid, ctx.readingGrade, type, count); } catch (e) { ids = []; }
  if (!ids.length) return { passages: [], questions: [] };
  return reading.loadPassagesWithQuestions(ids);
}

function readingItem(q) {
  const opts = q.options.map(function (text, i) { return { text: String(text), i: i }; });
  shuffle(opts);
  return {
    type: q.question_type, prompt: q.prompt, choices: opts.map(function (o) { return o.text; }),
    correct: opts.findIndex(function (o) { return o.i === Number(q.correct_index); }),
    explain: q.explanation_en || '', evidence: q.evidence || ''
  };
}

function usableQuestions(questions, passageId) {
  return questions.filter(function (q) { return q.passage_id === passageId && Array.isArray(q.options) && q.options.length >= 2; });
}

/** Pool of compact words at the student's level (deduped by headword). */
async function wordPool(ctx, n) {
  const vocab = require('../vocabLearningService');
  const rows = await vocab.pickWordsForGrade(ctx.grade, n, []);
  const seen = {};
  const out = [];
  rows.map(compact).forEach(function (c) {
    if (!c.w || !c.def || seen[c.w.toLowerCase()]) return;
    seen[c.w.toLowerCase()] = true;
    out.push(c);
  });
  if (out.length < 6) {
    const e = new Error('Not enough words at your level yet — ask your teacher to add more!');
    e.code = 'NO_WORDS';
    throw e;
  }
  return out;
}

function choicesFor(pool, word, field) {
  const right = word[field];
  const seen = {}; seen[String(right).toLowerCase()] = true;
  const wrongs = [];
  if (field === 'w' && word.wrong.length >= 3) {
    word.wrong.forEach(function (v) {
      if (wrongs.length >= 3 || seen[v.toLowerCase()]) return;
      seen[v.toLowerCase()] = true; wrongs.push(v);
    });
  }
  shuffle(pool.slice()).forEach(function (p) {
    const v = p[field];
    if (wrongs.length >= 3 || !v || p.id === word.id || seen[v.toLowerCase()]) return;
    seen[v.toLowerCase()] = true; wrongs.push(v);
  });
  return shuffle([right].concat(wrongs));
}

function starsFromRatio(correct, total) {
  if (!total) return 3;
  const r = correct / total;
  if (r >= 0.99) return 3;
  if (r >= 0.66) return 2;
  if (r > 0) return 1;
  return 0;
}

function question(pool, word, type) {
  const base = { wordId: word.id, w: word.w, def: word.def, ko: word.ko, ex: word.ex };
  if (type === 'cloze' && word.cloze) {
    return Object.assign(base, { type: 'cloze', prompt: word.cloze, choices: choicesFor(pool, word, 'w'), correct: word.w });
  }
  if (type === 'korean' && word.ko) {
    return Object.assign(base, { type: 'korean', prompt: 'Which word means “' + word.ko + '”?', choices: choicesFor(pool, word, 'w'), correct: word.w });
  }
  return Object.assign(base, { type: 'meaning', prompt: 'What does “' + word.w + '” mean?', choices: choicesFor(pool, word, 'def'), correct: word.def });
}

function publicQuestion(q, young) {
  return q ? { type: q.type, prompt: q.prompt, choices: q.choices, timeLimit: young ? 25 : 18 } : null;
}

// ------------------------------------------------------------ find

const find = {
  async build(ctx) {
    const pool = await wordPool(ctx, 8);
    const w = pool[0];
    return { type: 'find', word: w, done: true, stars: 3, wordIds: [w.id], correctIds: [w.id] };
  },
  view(s) { return { word: { id: s.word.id, w: s.word.w, ko: s.word.ko, def: s.word.def, ex: s.word.ex } }; },
  answer(s) { s.done = true; return { finished: true }; }
};

// ------------------------------------------------------------ npc

const npc = {
  async build(ctx, node) {
    return { type: 'npc', lines: node.lines || [], done: false, stars: 3, wordIds: [], correctIds: [] };
  },
  view(s) { return { lines: s.lines }; },
  answer(s) { s.done = true; return { finished: true }; }
};

// ------------------------------------------------------------ match pairs

const match = {
  async build(ctx) {
    const n = ctx.young ? 4 : 5;
    const pool = await wordPool(ctx, n + 6);
    const pairs = pool.slice(0, n).map(function (w) {
      return { id: w.id, w: w.w, text: ctx.young && w.ko ? w.ko : (w.def || w.ko), L: token(), R: token() };
    });
    return {
      type: 'match', pairs: pairs, matched: {}, mistakes: 0, done: false, stars: 3,
      left: shuffle(pairs.map(function (p) { return { t: p.L, text: p.w }; })),
      right: shuffle(pairs.map(function (p) { return { t: p.R, text: p.text }; })),
      wordIds: pairs.map(function (p) { return p.id; }), correctIds: []
    };
  },
  view(s) {
    const gone = {};
    s.pairs.forEach(function (p) { if (s.matched[p.id]) { gone[p.L] = true; gone[p.R] = true; } });
    return {
      left: s.left.map(function (c) { return { t: c.t, text: c.text, done: !!gone[c.t] }; }),
      right: s.right.map(function (c) { return { t: c.t, text: c.text, done: !!gone[c.t] }; }),
      remaining: s.pairs.length - Object.keys(s.matched).length,
      mistakes: s.mistakes
    };
  },
  answer(s, body) {
    const a = String((body && body.a) || ''), b = String((body && body.b) || '');
    const pair = s.pairs.find(function (p) { return (p.L === a && p.R === b) || (p.L === b && p.R === a); });
    if (pair && !s.matched[pair.id]) {
      s.matched[pair.id] = true;
      s.correctIds.push(pair.id);
    } else {
      s.mistakes += 1;
    }
    let remaining = s.pairs.length - Object.keys(s.matched).length;
    // Too many slips: the flowers wilt — finish with no stars so nobody gets stuck.
    if (remaining && s.mistakes >= s.pairs.length * 2 + 2) {
      s.pairs.forEach(function (p) { s.matched[p.id] = true; });
      remaining = 0;
      s.wilted = true;
    }
    if (!remaining) {
      s.done = true;
      s.stars = s.wilted ? 0 : (s.mistakes === 0 ? 3 : (s.mistakes <= 2 ? 2 : (s.mistakes <= 4 ? 1 : 0)));
    }
    return { correct: !!pair, finished: s.done, matchedWord: pair ? pair.w : null, wilted: !!s.wilted };
  }
};

// ------------------------------------------------------------ spell forge

function spellable(w) {
  return /^[a-z]{3,10}$/i.test(w.w);
}

function tilesFor(word) {
  const letters = word.toLowerCase().split('');
  const decoys = [];
  while (decoys.length < 2) {
    const c = DECOY_LETTERS[Math.floor(Math.random() * DECOY_LETTERS.length)];
    if (letters.indexOf(c) < 0 && decoys.indexOf(c) < 0) decoys.push(c);
  }
  return shuffle(letters.concat(decoys)).map(function (c) { return { t: token(), c: c }; });
}

const spell = {
  async build(ctx) {
    const pool = (await wordPool(ctx, 16)).filter(spellable);
    if (!pool.length) throw Object.assign(new Error('No words to spell here yet.'), { code: 'NO_WORDS' });
    const rounds = pool.slice(0, ctx.young ? 1 : 2).map(function (w) {
      return { word: w, tiles: tilesFor(w.w), tries: 0, solved: false, revealed: false };
    });
    return { type: 'spell', rounds: rounds, i: 0, wrong: 0, done: false, stars: 3, wordIds: rounds.map(function (r) { return r.word.id; }), correctIds: [] };
  },
  view(s) {
    const r = s.rounds[s.i];
    return {
      round: s.i + 1, rounds: s.rounds.length,
      hint: r ? { def: r.word.def, ko: r.word.ko, len: r.word.w.length, tiles: r.tiles, tries: r.tries, audio: true } : null
    };
  },
  answer(s, body) {
    const r = s.rounds[s.i];
    if (!r) return { finished: true };
    const guess = String((body && body.text) || '').trim().toLowerCase();
    const correct = guess === r.word.w.toLowerCase();
    let reveal = null;
    if (correct) {
      r.solved = true;
      s.correctIds.push(r.word.id);
    } else {
      r.tries += 1;
      s.wrong += 1;
      if (r.tries >= 3) { r.revealed = true; reveal = r.word.w; }
    }
    if (correct || r.revealed) s.i += 1;
    if (s.i >= s.rounds.length) {
      s.done = true;
      s.stars = s.wrong === 0 ? 3 : (s.wrong === 1 ? 2 : (s.wrong <= 3 ? 1 : 0));
    }
    return { correct: correct, reveal: reveal, answerWord: correct || reveal ? r.word.w : null, example: correct || reveal ? r.word.ex : null, finished: s.done };
  },
  /** Word for the current round's audio (streamed through the run so the answer never shows in a URL). */
  audioWord(s) { const r = s.rounds[s.i]; return r ? r.word.w : null; }
};

// ------------------------------------------------------------ cloze bridge

const cloze = {
  async build(ctx, node, forcedType) {
    const pool = await wordPool(ctx, 14);
    const withCloze = pool.filter(function (w) { return w.cloze; });
    const n = 3;
    const src = withCloze.length >= n ? withCloze : pool;
    const qs = src.slice(0, n).map(function (w) { return question(pool, w, forcedType || (w.cloze ? 'cloze' : 'meaning'), ctx.young); });
    return { type: 'cloze', qs: qs, i: 0, correct: 0, done: false, stars: 0, young: !!ctx.young, wordIds: qs.map(function (q) { return q.wordId; }), correctIds: [] };
  },
  view(s) {
    return { round: s.i + 1, rounds: s.qs.length, correctSoFar: s.correct, question: publicQuestion(s.qs[s.i], s.young) };
  },
  answer(s, body) {
    const q = s.qs[s.i];
    if (!q) return { finished: true };
    const choice = body ? body.choice : null;
    const correct = choice != null && String(choice) === String(q.correct);
    if (correct) { s.correct += 1; s.correctIds.push(q.wordId); }
    s.i += 1;
    if (s.i >= s.qs.length) { s.done = true; s.stars = starsFromRatio(s.correct, s.qs.length); }
    return { correct: correct, answer: q.correct, word: q.w, wordId: q.wordId, finished: s.done };
  }
};

// ------------------------------------------------------------ sound stone

const sound = {
  async build(ctx) {
    const pool = (await wordPool(ctx, 16)).filter(function (w) { return /^[a-z][a-z' -]{1,20}$/i.test(w.w); });
    const n = 3;
    const qs = pool.slice(0, n).map(function (w) {
      // Young learners pick the word they heard; older ones pick its meaning.
      return ctx.young
        ? { type: 'listen', wordId: w.id, w: w.w, prompt: 'Which word did you hear?', choices: choicesFor(pool, w, 'w'), correct: w.w }
        : { type: 'listen-meaning', wordId: w.id, w: w.w, prompt: 'What does the word you heard mean?', choices: choicesFor(pool, w, 'def'), correct: w.def };
    });
    return { type: 'sound', qs: qs, i: 0, correct: 0, done: false, stars: 0, young: !!ctx.young, wordIds: qs.map(function (q) { return q.wordId; }), correctIds: [] };
  },
  view(s) {
    const q = s.qs[s.i];
    return { round: s.i + 1, rounds: s.qs.length, correctSoFar: s.correct, question: q ? Object.assign(publicQuestion(q, s.young), { audio: true }) : null };
  },
  answer(s, body) { return cloze.answer(s, body); },
  audioWord(s) { const q = s.qs[s.i]; return q ? q.w : null; }
};

// ------------------------------------------------------------ story scroll (reading)

const scroll = {
  /** node.qtype (e.g. MAIN_IDEA, INFERENCE) steers the first question; node.long asks for a Deep Dive passage. */
  async build(ctx, node, opts) {
    opts = opts || {};
    const long = opts.long != null ? !!opts.long : !!(node && node.long);
    const qtype = String(opts.qtype || (node && node.qtype) || '');
    const want = long ? (ctx.young ? 3 : 4) : 2;
    const { passages, questions } = await pickPassages(ctx, long ? 'LONG' : 'SHORT', (qtype || long) ? 3 : 1);
    if (!passages.length) {
      if (long) return scroll.build(ctx, node, { qtype: qtype, long: false });
      return cloze.build(ctx, node, 'meaning');
    }
    // Prefer a passage that has the requested question type.
    let p = passages[0], pool = usableQuestions(questions, p.id);
    if (qtype) {
      for (let i = 0; i < passages.length; i++) {
        const cand = usableQuestions(questions, passages[i].id);
        if (cand.some(function (q) { return q.question_type === qtype; })) { p = passages[i]; pool = cand; break; }
      }
    }
    const first = qtype ? pool.filter(function (q) { return q.question_type === qtype; }) : [];
    const rest = shuffle(pool.filter(function (q) { return first.indexOf(q) < 0; }));
    const qs = shuffle(first).slice(0, 1).concat(rest).slice(0, want).map(readingItem);
    if (!qs.length) return cloze.build(ctx, node, 'meaning');
    return {
      type: long ? 'deep' : 'scroll', passage: { id: p.id, title: p.title, text: p.content_text, genre: p.genre },
      qs: qs, i: 0, correct: 0, done: false, stars: 0, young: !!ctx.young, long: long, wordIds: [], correctIds: []
    };
  },
  view(s) {
    const q = s.qs[s.i];
    return {
      passage: s.passage, round: s.i + 1, rounds: s.qs.length, correctSoFar: s.correct,
      question: q ? { type: q.type, prompt: q.prompt, choices: q.choices, timeLimit: (s.young ? 60 : 45) + (s.long ? 30 : 0) } : null
    };
  },
  answer(s, body) {
    const q = s.qs[s.i];
    if (!q) return { finished: true };
    const idx = Number(body && body.choice);
    const correct = idx === q.correct;
    if (correct) s.correct += 1;
    s.i += 1;
    if (s.i >= s.qs.length) { s.done = true; s.stars = starsFromRatio(s.correct, s.qs.length); }
    return { correct: correct, answerIndex: q.correct, answer: q.choices[q.correct], explain: q.explain, evidence: q.evidence, finished: s.done };
  }
};

const deep = {
  build(ctx, node) { return scroll.build(ctx, node, { long: true }); },
  view: scroll.view,
  answer: scroll.answer
};

// ------------------------------------------------------------ sentence builder

function sentenceWords(ex) {
  return String(ex || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
}

const sentence = {
  async build(ctx) {
    const max = ctx.young ? 8 : 12;
    const pool = (await wordPool(ctx, 24)).filter(function (w) { const n = sentenceWords(w.ex).length; return n >= 4 && n <= max; });
    if (!pool.length) throw noWords('No sentences to build here yet.');
    const rounds = pool.slice(0, ctx.young ? 1 : 2).map(function (w) {
      const words = sentenceWords(w.ex);
      const tiles = words.map(function (c) { return { t: token(), c: c }; });
      let mixed = shuffle(tiles.slice());
      if (mixed.map(function (t) { return t.c; }).join(' ') === words.join(' ')) mixed = mixed.slice().reverse();
      return { word: w, words: words, tiles: mixed, tries: 0, solved: false, revealed: false };
    });
    return { type: 'sentence', rounds: rounds, i: 0, wrong: 0, done: false, stars: 3, young: !!ctx.young, wordIds: rounds.map(function (r) { return r.word.id; }), correctIds: [] };
  },
  view(s) {
    const r = s.rounds[s.i];
    return {
      round: s.i + 1, rounds: s.rounds.length,
      hint: r ? { w: r.word.w, ko: r.word.ko, def: r.word.def, len: r.words.length, tiles: r.tiles, tries: r.tries } : null
    };
  },
  answer(s, body) {
    const r = s.rounds[s.i];
    if (!r) return { finished: true };
    const byT = {};
    r.tiles.forEach(function (t) { byT[t.t] = t.c; });
    const order = Array.isArray(body && body.order) ? body.order.map(String) : [];
    const text = order.map(function (t) { return byT[t] || ''; }).join(' ');
    const target = r.words.join(' ');
    const correct = text === target;
    // Positions already right, so the student sees what to keep.
    const right = order.map(function (t, i) { return byT[t] === r.words[i]; });
    let reveal = null;
    if (correct) { r.solved = true; s.correctIds.push(r.word.id); }
    else {
      r.tries += 1; s.wrong += 1;
      if (r.tries >= 3) { r.revealed = true; reveal = target; }
    }
    if (correct || r.revealed) s.i += 1;
    if (s.i >= s.rounds.length) {
      s.done = true;
      s.stars = s.wrong === 0 ? 3 : (s.wrong === 1 ? 2 : (s.wrong <= 3 ? 1 : 0));
    }
    return { correct: correct, reveal: reveal, right: right, sentence: correct || reveal ? target : null, word: r.word.w, wordId: r.word.id, finished: s.done };
  }
};

// ------------------------------------------------------------ synonym / antonym gate

const synant = {
  async build(ctx, node) {
    const pool = await wordPool(ctx, 26);
    const n = ctx.young ? 3 : 4;
    const qs = [];
    shuffle(pool.filter(function (w) { return w.syn.length || w.ant.length; })).forEach(function (w) {
      if (qs.length >= n) return;
      const useAnt = w.ant.length > 0 && (!w.syn.length || qs.length % 2 === 1);
      const list = useAnt ? w.ant : w.syn;
      const right = list[Math.floor(Math.random() * list.length)];
      const avoid = {};
      [w.w].concat(w.syn, w.ant).forEach(function (x) { avoid[x.toLowerCase()] = true; });
      avoid[right.toLowerCase()] = true;
      const bank = [];
      shuffle(pool.filter(function (p) { return p.id !== w.id; })).forEach(function (p) {
        bank.push(p.w);
        const extra = useAnt ? p.ant : p.syn;
        if (extra.length) bank.push(extra[0]);
      });
      const wrongs = [];
      shuffle(bank).forEach(function (b) {
        const k = b.toLowerCase();
        if (wrongs.length >= 3 || avoid[k]) return;
        avoid[k] = true; wrongs.push(b);
      });
      if (wrongs.length < 3) return;
      qs.push({
        type: useAnt ? 'antonym' : 'synonym', wordId: w.id, w: w.w,
        prompt: useAnt ? 'Which word is the OPPOSITE of “' + w.w + '”?' : 'Which word means the SAME as “' + w.w + '”?',
        choices: shuffle([right].concat(wrongs)), correct: right, why: w.w + ': ' + w.def
      });
    });
    if (qs.length < 2) return cloze.build(ctx, node, 'meaning');
    return { type: 'synant', qs: qs, i: 0, correct: 0, done: false, stars: 0, young: !!ctx.young, wordIds: qs.map(function (q) { return q.wordId; }), correctIds: [] };
  },
  view(s) { return cloze.view(s); },
  answer(s, body) {
    const q = s.qs[s.i];
    const out = cloze.answer(s, body);
    if (q) out.why = q.why;
    return out;
  }
};

// ------------------------------------------------------------ odd one out

function posBuckets(pool) {
  const by = {};
  pool.forEach(function (w) { if (POS_NAME[w.pos]) (by[w.pos] = by[w.pos] || []).push(w); });
  return by;
}

const odd = {
  async build(ctx, node) {
    const pool = await wordPool(ctx, 32);
    const by = posBuckets(pool);
    const posKeys = Object.keys(by).filter(function (k) { return by[k].length >= 3; });
    const used = {};
    const qs = [];
    for (let k = 0; k < 14 && qs.length < 3; k++) {
      const byPos = posKeys.length >= 2 && (ctx.young || k % 2 === 0);
      if (byPos) {
        const main = posKeys[Math.floor(Math.random() * posKeys.length)];
        const others = posKeys.filter(function (p) { return p !== main; });
        const trio = shuffle(by[main].filter(function (w) { return !used[w.id]; })).slice(0, 3);
        const oddW = shuffle(by[others[Math.floor(Math.random() * others.length)]].filter(function (w) { return !used[w.id]; }))[0];
        if (trio.length < 3 || !oddW) continue;
        trio.concat(oddW).forEach(function (w) { used[w.id] = true; });
        qs.push({
          type: 'odd', wordId: oddW.id, w: oddW.w,
          prompt: 'Three of these are ' + POS_DESC[main] + '. Which one is different?',
          choices: shuffle(trio.map(function (w) { return w.w; }).concat(oddW.w)), correct: oddW.w,
          why: oddW.w + ' is ' + (POS_NAME[oddW.pos] || 'different').toLowerCase() + ' — the others are ' + POS_DESC[main] + '.'
        });
      } else {
        const w = shuffle(pool.filter(function (p) { return p.syn.length >= 2 && !used[p.id] && p.syn[0].toLowerCase() !== p.syn[1].toLowerCase(); }))[0];
        if (!w) continue;
        const family = {};
        [w.w].concat(w.syn).forEach(function (x) { family[x.toLowerCase()] = true; });
        const other = shuffle(pool.filter(function (p) { return p.id !== w.id && !used[p.id] && !family[p.w.toLowerCase()] && p.pos === w.pos; }))[0]
          || shuffle(pool.filter(function (p) { return p.id !== w.id && !used[p.id] && !family[p.w.toLowerCase()]; }))[0];
        if (!other) continue;
        used[w.id] = true; used[other.id] = true;
        qs.push({
          type: 'odd', wordId: other.id, w: other.w,
          prompt: 'Three of these share a meaning. Which one doesn\'t belong?',
          choices: shuffle([w.w, w.syn[0], w.syn[1], other.w]), correct: other.w,
          why: w.w + ', ' + w.syn[0] + ' and ' + w.syn[1] + ' all mean “' + w.def + '”.'
        });
      }
    }
    if (qs.length < 2) return cloze.build(ctx, node, 'meaning');
    return { type: 'odd', qs: qs, i: 0, correct: 0, done: false, stars: 0, young: !!ctx.young, wordIds: qs.map(function (q) { return q.wordId; }), correctIds: [] };
  },
  view(s) { return cloze.view(s); },
  answer(s, body) {
    const q = s.qs[s.i];
    const out = cloze.answer(s, body);
    if (q) out.why = q.why;
    return out;
  }
};

// ------------------------------------------------------------ word sort

const sort = {
  async build(ctx, node) {
    const pool = await wordPool(ctx, 32);
    const by = posBuckets(pool);
    const keys = shuffle(Object.keys(by).filter(function (k) { return by[k].length >= 2 && k !== 'adverb'; }));
    if (keys.length < 2) return cloze.build(ctx, node, 'meaning');
    const baskets = keys.slice(0, ctx.young ? 2 : 3);
    const items = [];
    baskets.forEach(function (b) {
      shuffle(by[b]).slice(0, 2).forEach(function (w) { items.push({ t: token(), id: w.id, w: w.w, pos: w.pos, def: w.def, ex: w.ex }); });
    });
    return { type: 'sort', baskets: baskets, items: shuffle(items), placed: {}, mistakes: 0, done: false, stars: 3, wordIds: items.map(function (i) { return i.id; }), correctIds: [] };
  },
  view(s) {
    return {
      baskets: s.baskets.map(function (b) { return { id: b, label: POS_NAME[b], desc: POS_DESC[b] }; }),
      items: s.items.map(function (i) { return { t: i.t, w: i.w, done: !!s.placed[i.t], basket: s.placed[i.t] ? i.pos : null }; }),
      remaining: s.items.filter(function (i) { return !s.placed[i.t]; }).length, mistakes: s.mistakes
    };
  },
  answer(s, body) {
    const it = s.items.find(function (i) { return i.t === String((body && body.t) || ''); });
    const basket = String((body && body.basket) || '');
    if (!it || s.placed[it.t]) return { correct: false, finished: s.done };
    const correct = it.pos === basket;
    if (correct) { s.placed[it.t] = true; s.correctIds.push(it.id); } else { s.mistakes += 1; }
    if (s.mistakes >= s.items.length + 2) { s.items.forEach(function (i) { s.placed[i.t] = true; }); s.wilted = true; }
    if (!s.items.some(function (i) { return !s.placed[i.t]; })) {
      s.done = true;
      s.stars = s.wilted ? 0 : (s.mistakes === 0 ? 3 : (s.mistakes <= 2 ? 2 : (s.mistakes <= 4 ? 1 : 0)));
    }
    return { correct: correct, word: it.w, wordId: it.id, pos: POS_NAME[it.pos], def: it.def, finished: s.done };
  }
};

// ------------------------------------------------------------ speed run

function speedGoals(young) { return young ? [3, 6, 9] : [4, 8, 12]; }

const speed = {
  async build(ctx) {
    const pool = await wordPool(ctx, 36);
    const types = ['meaning', 'korean', 'cloze'];
    const qs = shuffle(pool.slice()).map(function (w, i) { return question(pool, w, types[i % 3], ctx.young); });
    return {
      type: 'speed', qs: qs, i: 0, correct: 0, wrong: 0, seconds: ctx.young ? 45 : 60, startedAt: null,
      done: false, stars: 0, young: !!ctx.young, wordIds: qs.map(function (q) { return q.wordId; }), correctIds: []
    };
  },
  view(s) {
    const q = s.qs[s.i % s.qs.length];
    const left = s.startedAt ? Math.max(0, s.seconds - (Date.now() - s.startedAt) / 1000) : s.seconds;
    return {
      seconds: s.seconds, left: Math.round(left), started: !!s.startedAt, correctSoFar: s.correct, wrongSoFar: s.wrong,
      goals: speedGoals(s.young), question: s.done || !s.startedAt ? null : Object.assign(publicQuestion(q, s.young), { timeLimit: 0 })
    };
  },
  answer(s, body) {
    body = body || {};
    const goals = speedGoals(s.young);
    const finishRun = function () {
      s.done = true;
      s.stars = s.correct >= goals[2] ? 3 : (s.correct >= goals[1] ? 2 : (s.correct >= goals[0] ? 1 : 0));
      return { finished: true, timeUp: true, correct: null, total: s.correct };
    };
    if (!s.startedAt) {
      s.startedAt = Date.now();
      return { started: true, finished: false };
    }
    const elapsed = (Date.now() - s.startedAt) / 1000;
    if (body.stop || elapsed > s.seconds + 5) return finishRun();
    const q = s.qs[s.i % s.qs.length];
    const choice = body.choice;
    const correct = choice != null && String(choice) === String(q.correct);
    if (correct) { s.correct += 1; s.correctIds.push(q.wordId); } else { s.wrong += 1; }
    s.i += 1;
    return { correct: correct, answer: q.correct, word: q.w, wordId: q.wordId, finished: false };
  }
};

// ------------------------------------------------------------ ghost of mistakes

const ghost = {
  async build(ctx, node) {
    const n = ctx.young ? 3 : 4;
    const ghosts = await mistakeWords(ctx, n);
    if (ghosts.length < 2) {
      const quiet = await cloze.build(ctx, node, 'meaning');
      quiet.quiet = true;
      return quiet;
    }
    const pool = ghosts.concat(await wordPool(ctx, 12).catch(function () { return []; }));
    const types = ['meaning', 'korean', 'cloze'];
    const qs = ghosts.map(function (w, i) { return question(pool, w, types[i % 3], ctx.young); });
    return { type: 'ghost', qs: qs, i: 0, correct: 0, done: false, stars: 0, young: !!ctx.young, wordIds: qs.map(function (q) { return q.wordId; }), correctIds: [] };
  },
  view(s) { return Object.assign(cloze.view(s), { quiet: !!s.quiet }); },
  answer(s, body) {
    const q = s.qs[s.i];
    const out = cloze.answer(s, body);
    if (q) out.why = q.w + (q.ko ? ' (' + q.ko + ')' : '') + ' — ' + q.def + (q.ex ? ' · “' + q.ex + '”' : '');
    return out;
  }
};

// ------------------------------------------------------------ evidence hunt (reading)

const evidence = {
  async build(ctx, node) {
    const { passages, questions } = await pickPassages(ctx, 'SHORT', 3);
    let picked = null;
    for (let i = 0; i < passages.length && !picked; i++) {
      const p = passages[i];
      const sentences = splitSentences(p.content_text);
      if (sentences.length < 3) continue;
      const items = shuffle(usableQuestions(questions, p.id)).map(function (q) {
        const idx = evidenceIndex(sentences, q.evidence);
        return idx < 0 ? null : Object.assign(readingItem(q), { evIdx: idx });
      }).filter(Boolean).slice(0, 2);
      if (items.length) picked = { p: p, sentences: sentences, items: items };
    }
    if (!picked) return scroll.build(ctx, node);
    return {
      type: 'evidence', passage: { id: picked.p.id, title: picked.p.title, sentences: picked.sentences, genre: picked.p.genre },
      items: picked.items, i: 0, phase: 'choose', points: 0, done: false, stars: 0, young: !!ctx.young, wordIds: [], correctIds: []
    };
  },
  view(s) {
    const it = s.items[s.i];
    return {
      passage: s.passage, round: s.i + 1, rounds: s.items.length, phase: s.phase, points: s.points, maxPoints: s.items.length * 2,
      question: it ? {
        type: it.type, prompt: it.prompt, choices: s.phase === 'choose' ? it.choices : null,
        answer: s.phase === 'evidence' ? it.choices[it.correct] : null, timeLimit: s.phase === 'choose' ? (s.young ? 60 : 45) : (s.young ? 45 : 35)
      } : null
    };
  },
  answer(s, body) {
    const it = s.items[s.i];
    if (!it) return { finished: true };
    if (s.phase === 'choose') {
      const idx = Number(body && body.choice);
      const correct = idx === it.correct;
      if (correct) s.points += 1;
      s.phase = 'evidence';
      return { phase: 'choose', correct: correct, answerIndex: it.correct, answer: it.choices[it.correct], finished: false };
    }
    const sidx = Number(body && body.sentence);
    const correct = sidx === it.evIdx;
    if (correct) s.points += 1;
    s.phase = 'choose';
    s.i += 1;
    if (s.i >= s.items.length) { s.done = true; s.stars = starsFromRatio(s.points, s.items.length * 2); }
    return { phase: 'evidence', correct: correct, evIdx: it.evIdx, explain: it.explain, finished: s.done };
  }
};

// ------------------------------------------------------------ sequence stones (reading)

const sequence = {
  async build(ctx, node) {
    const k = ctx.young ? 3 : 4;
    const { passages } = await pickPassages(ctx, 'SHORT', 2);
    let picked = null;
    for (let i = 0; i < passages.length && !picked; i++) {
      const sentences = splitSentences(passages[i].content_text).filter(function (s) { return s.split(' ').length <= 22; });
      if (sentences.length >= k) picked = { p: passages[i], sentences: sentences };
    }
    if (!picked) return sentence.build(ctx, node);
    const max = picked.sentences.length - k;
    const start = Math.random() < 0.6 ? 0 : Math.floor(Math.random() * (max + 1));
    const words = picked.sentences.slice(start, start + k);
    const tiles = words.map(function (c) { return { t: token(), c: c }; });
    let mixed = shuffle(tiles.slice());
    if (mixed.map(function (t) { return t.c; }).join('|') === words.join('|')) mixed = mixed.slice().reverse();
    return {
      type: 'sequence', passage: { id: picked.p.id, title: picked.p.title }, order: words, tiles: mixed, tries: 0,
      done: false, stars: 0, young: !!ctx.young, wordIds: [], correctIds: []
    };
  },
  view(s) {
    return { title: s.passage.title, tiles: s.tiles, len: s.order.length, tries: s.tries, triesMax: 3 };
  },
  answer(s, body) {
    const byT = {};
    s.tiles.forEach(function (t) { byT[t.t] = t.c; });
    const order = Array.isArray(body && body.order) ? body.order.map(String) : [];
    const right = order.map(function (t, i) { return byT[t] === s.order[i]; });
    const correct = order.length === s.order.length && right.every(Boolean);
    let reveal = null;
    if (correct) { s.done = true; s.stars = s.tries === 0 ? 3 : (s.tries === 1 ? 2 : 1); }
    else {
      s.tries += 1;
      if (s.tries >= 3) { s.done = true; s.stars = 0; reveal = s.order; }
    }
    return { correct: correct, right: right, reveal: reveal, inPlace: right.filter(Boolean).length, finished: s.done };
  }
};

// ------------------------------------------------------------ crossword

const crosswordGen = require('./crosswordGen');

function crosswordDifficulty(ctx) {
  const d = String((ctx && ctx.crosswordDifficulty) || (ctx && ctx.difficulty) || 'easy').toLowerCase();
  if (d === 'hard') {
    return { id: 'hard', minWords: 6, maxWords: 8, maxLen: 8, targetWords: 7, preferMistakes: true, showKo: false, freeLetters: 0 };
  }
  if (d === 'normal') {
    return { id: 'normal', minWords: 4, maxWords: 6, maxLen: 7, targetWords: 5, preferMistakes: true, showKo: false, freeLetters: 0 };
  }
  // easy (default): short board, Korean clues on, fewer words
  return { id: 'easy', minWords: 3, maxWords: 4, maxLen: 5, targetWords: 4, preferMistakes: false, showKo: true, freeLetters: 2 };
}

async function crosswordPool(ctx, want, diff) {
  const vocab = require('../vocabLearningService');
  const seen = {};
  const pool = [];
  const maxLen = (diff && diff.maxLen) || crosswordGen.MAX_LEN;
  function add(list) {
    (list || []).forEach(function (w) {
      const c = w.w != null ? w : compact(w);
      if (!crosswordGen.usable(c, maxLen) || seen[c.w.toLowerCase()]) return;
      seen[c.w.toLowerCase()] = true;
      pool.push(c);
    });
  }
  // Easy: easier/lower grade first, skip mistake bias so kids aren't stuck on their hardest words.
  if (diff && !diff.preferMistakes) {
    try {
      add(await vocab.pickWordsForGrade(Math.max(1, ctx.grade - 1), 50, [], { maxRadius: 2 }));
    } catch (e) { /* ignore */ }
    try {
      add(await vocab.pickWordsForGrade(ctx.grade, 50, [], { maxRadius: 2 }));
    } catch (e) { /* ignore */ }
  } else {
    add(await mistakeWords(ctx, Math.max(want, 12)));
    try {
      add(await vocab.pickWordsForGrade(ctx.grade, 60, [], { maxRadius: 2 }));
    } catch (e) { /* ignore */ }
  }
  if (pool.length < want) {
    try {
      add(await vocab.pickWordsForGrade(Math.max(1, ctx.grade - 1), 40, [], { maxRadius: 2 }));
    } catch (e) { /* ignore */ }
  }
  if (pool.length < want) {
    try {
      add(await vocab.pickWordsForGrade(Math.min(12, ctx.grade + 1), 40, [], { maxRadius: 2 }));
    } catch (e) { /* ignore */ }
  }
  const need = (diff && diff.minWords) || crosswordGen.MIN_WORDS;
  if (pool.length < need) {
    throw noWords('Not enough short words at your level for a crossword yet — ask your teacher to add more vocab!');
  }
  return pool;
}

function crosswordStars(s) {
  if (s.revealed) return 1;
  if (s.hintsUsed <= 1 && s.mistakes <= 1) return 3;
  if (s.hintsUsed <= 3 && s.mistakes <= 3) return 2;
  return 1;
}

function placementCells(p) {
  const dr = p.dir === 'down' ? 1 : 0;
  const dc = p.dir === 'across' ? 1 : 0;
  const cells = [];
  for (let i = 0; i < p.len; i++) cells.push([p.row + dr * i, p.col + dc * i]);
  return cells;
}

function placementAnswer(s, p) {
  return placementCells(p).map(function (rc) { return s.cells[rc[0]][rc[1]].ch; }).join('');
}

function allSolved(s) {
  return s.placements.every(function (p) { return !!s.solved[p.id]; });
}

function finishIfComplete(s) {
  if (!allSolved(s)) return false;
  s.done = true;
  s.stars = crosswordStars(s);
  s.correctIds = s.wordIds.slice();
  s.checked = true;
  return true;
}

function crosswordPublic(s) {
  const filled = s.filled || {};
  const grid = [];
  for (let r = 0; r < s.rows; r++) {
    const row = [];
    for (let c = 0; c < s.cols; c++) {
      const cell = s.cells[r][c];
      if (!cell) { row.push(null); continue; }
      const key = r + ',' + c;
      const start = s.placements.find(function (p) { return p.row === r && p.col === c; });
      const known = !!filled[key];
      row.push({
        open: true,
        ch: known ? filled[key] : '',
        num: start ? start.num : null,
        ok: known ? true : null
      });
    }
    grid.push(row);
  }
  const showKo = !!s.showKo;
  const entries = s.placements.map(function (p) {
    return {
      id: p.id, num: p.num, dir: p.dir, len: p.len, def: p.def,
      ko: (showKo || s.koHints[p.id]) ? p.ko : null,
      done: !!s.solved[p.id],
      cells: placementCells(p)
    };
  });
  const clues = { across: [], down: [] };
  entries.forEach(function (e) {
    (e.dir === 'across' ? clues.across : clues.down).push(e);
  });
  clues.across.sort(function (a, b) { return a.num - b.num; });
  clues.down.sort(function (a, b) { return a.num - b.num; });
  const left = entries.filter(function (e) { return !e.done; }).length;
  return {
    rows: s.rows, cols: s.cols, grid: grid, clues: clues, entries: entries,
    left: left, total: entries.length,
    difficulty: s.difficulty || 'easy',
    showKo: showKo,
    hintsUsed: s.hintsUsed, hintsLeft: Math.max(0, s.placements.length - Object.keys(s.koHints).length),
    mistakes: s.mistakes
  };
}

function markSolvedWords(s) {
  s.placements.forEach(function (p) {
    const dr = p.dir === 'down' ? 1 : 0;
    const dc = p.dir === 'across' ? 1 : 0;
    let ok = true;
    for (let i = 0; i < p.len; i++) {
      const key = (p.row + dr * i) + ',' + (p.col + dc * i);
      if ((s.filled[key] || '') !== s.cells[p.row + dr * i][p.col + dc * i].ch) { ok = false; break; }
    }
    if (ok) s.solved[p.id] = true;
  });
}

const crossword = {
  async build(ctx) {
    const diff = crosswordDifficulty(ctx);
    const pool = await crosswordPool(ctx, 24, diff);
    let puzzle = null;
    const genOpts = {
      minWords: diff.minWords,
      maxWords: diff.maxWords,
      maxLen: diff.maxLen,
      targetWords: diff.targetWords
    };
    for (let i = 0; i < 5 && !puzzle; i++) puzzle = crosswordGen.generate(pool, genOpts);
    if (!puzzle) throw noWords('Could not build a crossword from your words — try again in a moment.');
    const koHints = {};
    if (diff.showKo) {
      puzzle.placements.forEach(function (p) {
        if (p.ko) koHints[p.id] = true;
      });
    }
    return {
      type: 'crossword',
      difficulty: diff.id,
      showKo: !!diff.showKo,
      freeLetters: diff.freeLetters || 0,
      rows: puzzle.rows, cols: puzzle.cols, cells: puzzle.cells, placements: puzzle.placements,
      filled: {}, koHints: koHints, solved: {},
      hintsUsed: 0, mistakes: 0, checked: false, revealed: false,
      done: false, stars: 0, wordIds: puzzle.wordIds, correctIds: []
    };
  },
  view(s) { return crosswordPublic(s); },
  answer(s, body) {
    const action = String((body && body.action) || 'guess');
    if (action === 'hint') {
      const num = Number(body && body.num);
      const dir = String((body && body.dir) || '');
      const p = s.placements.find(function (x) {
        return x.num === num && (!dir || x.dir === dir);
      });
      if (!p) return { ok: false, finished: false };
      if (!s.koHints[p.id] && p.ko) {
        s.koHints[p.id] = true;
        s.hintsUsed += 1;
      }
      return { ok: true, ko: p.ko || null, finished: false };
    }
    if (action === 'letter') {
      // One-cell unlock (paid). Prefer selected clue; else body.r/c; else first empty.
      const num = Number(body && body.num);
      const dir = String((body && body.dir) || '');
      let target = null;
      const r = body && body.r != null ? Number(body.r) : NaN;
      const c = body && body.c != null ? Number(body.c) : NaN;
      if (Number.isFinite(r) && Number.isFinite(c) && s.cells[r] && s.cells[r][c]) {
        const key = r + ',' + c;
        if (!s.filled[key]) target = { r: r, c: c };
      }
      if (!target) {
        const p = s.placements.find(function (x) {
          return x.num === num && (!dir || x.dir === dir);
        });
        const pool = p ? [p] : s.placements;
        outer: for (let i = 0; i < pool.length; i++) {
          const cells = placementCells(pool[i]);
          for (let j = 0; j < cells.length; j++) {
            const key = cells[j][0] + ',' + cells[j][1];
            if (!s.filled[key]) { target = { r: cells[j][0], c: cells[j][1] }; break outer; }
          }
        }
      }
      if (!target) return { ok: false, finished: false, full: true };
      const key = target.r + ',' + target.c;
      s.filled[key] = s.cells[target.r][target.c].ch;
      markSolvedWords(s);
      const finished = finishIfComplete(s);
      return {
        ok: true, finished: finished, letter: true,
        r: target.r, c: target.c, ch: s.filled[key]
      };
    }
    if (action === 'reveal') {
      s.revealed = true;
      s.placements.forEach(function (p) {
        placementCells(p).forEach(function (rc) {
          s.filled[rc[0] + ',' + rc[1]] = s.cells[rc[0]][rc[1]].ch;
        });
        s.solved[p.id] = true;
      });
      s.done = true;
      // Gave up — show answers, but no stars / no “correct” credit.
      s.stars = 0;
      s.correctIds = [];
      s.checked = true;
      return { correct: false, finished: true, revealed: true, view: crosswordPublic(s) };
    }
    // guess one whole word (auto-checked)
    const num = Number(body && body.num);
    const dir = String((body && body.dir) || '');
    const text = String((body && body.text) || '').toLowerCase().replace(/[^a-z]/g, '');
    const p = s.placements.find(function (x) {
      return x.num === num && (!dir || x.dir === dir);
    });
    if (!p) return { ok: false, finished: !!s.done };
    if (s.solved[p.id]) {
      return { correct: true, already: true, finished: !!s.done, left: s.placements.filter(function (x) { return !s.solved[x.id]; }).length };
    }
    if (text.length !== p.len) {
      return { correct: false, need: p.len, got: text.length, finished: false };
    }
    const answer = placementAnswer(s, p);
    if (text !== answer) {
      s.mistakes += 1;
      return { correct: false, finished: false, word: false };
    }
    placementCells(p).forEach(function (rc) {
      s.filled[rc[0] + ',' + rc[1]] = s.cells[rc[0]][rc[1]].ch;
    });
    s.solved[p.id] = true;
    const finished = finishIfComplete(s);
    return {
      correct: true,
      finished: finished,
      word: text,
      left: s.placements.filter(function (x) { return !s.solved[x.id]; }).length
    };
  }
};

// ------------------------------------------------------------ treasure

const treasure = {
  async build() { return { type: 'treasure', done: true, stars: 3, wordIds: [], correctIds: [] }; },
  view() { return {}; },
  answer(s) { s.done = true; return { finished: true }; }
};

// ------------------------------------------------------------ boss

const boss = {
  async build(ctx, node, region) {
    const hearts = (region && region.boss && region.boss.hearts) || 6;
    const lives = (region && region.boss && region.boss.lives) || 3;
    const pool = await wordPool(ctx, hearts + 12);
    const types = ['meaning', 'korean', 'cloze'];
    const qs = pool.slice(0, hearts + 4).map(function (w, i) { return question(pool, w, types[i % types.length]); });
    // The final boss also throws synonym / antonym questions.
    if (region && region.boss && region.boss.final) {
      pool.filter(function (w) { return w.syn.length; }).slice(0, 4).forEach(function (w, i) {
        const avoid = {};
        [w.w].concat(w.syn, w.ant).forEach(function (x) { avoid[x.toLowerCase()] = true; });
        const wrongs = shuffle(pool.filter(function (p) { return p.id !== w.id && !avoid[p.w.toLowerCase()]; })).slice(0, 3).map(function (p) { return p.w; });
        if (wrongs.length < 3) return;
        qs.splice(2 + i * 3, 0, { type: 'synonym', wordId: w.id, w: w.w, def: w.def, prompt: 'Which word means the SAME as “' + w.w + '”?', choices: shuffle([w.syn[0]].concat(wrongs)), correct: w.syn[0] });
      });
    }
    return {
      type: 'boss', qs: qs, i: 0, bossHp: hearts, bossMax: hearts, myHp: lives, myMax: lives, correct: 0,
      done: false, won: false, stars: 0, young: !!ctx.young, wordIds: qs.map(function (q) { return q.wordId; }), correctIds: []
    };
  },
  view(s) {
    return {
      bossHp: s.bossHp, bossMax: s.bossMax, myHp: s.myHp, myMax: s.myMax, round: s.i + 1,
      question: s.done ? null : publicQuestion(s.qs[s.i % s.qs.length], s.young), won: s.won
    };
  },
  answer(s, body) {
    const q = s.qs[s.i % s.qs.length];
    const choice = body ? body.choice : null;
    const correct = choice != null && String(choice) === String(q.correct);
    if (correct) { s.bossHp -= 1; s.correct += 1; s.correctIds.push(q.wordId); } else { s.myHp -= 1; }
    s.i += 1;
    if (s.bossHp <= 0) { s.done = true; s.won = true; s.stars = Math.max(1, s.myHp); }
    else if (s.myHp <= 0) { s.done = true; s.won = false; s.stars = 0; }
    return { correct: correct, answer: q.correct, word: q.w, wordId: q.wordId, bossHp: s.bossHp, myHp: s.myHp, finished: s.done, won: s.won };
  }
};

const TYPES = {
  find, npc, match, spell, cloze, sound, scroll, treasure, boss,
  sentence, synant, odd, sort, speed, ghost,
  evidence, sequence, deep, crossword
};

module.exports = { TYPES, compact, shuffle, crosswordPool };
