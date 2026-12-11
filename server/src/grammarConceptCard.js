/**
 * Grammar Booster snack / concept card.
 *
 * Rules:
 * 1) Never mid-truncate sentences (no "is ready for the…").
 * 2) VS pair = same sentence, only the grammar error toggled.
 * 3) Warmup = a NEW minimal pair (not a copy of the VS lines).
 * 4) Never "Got it!" / "broken piece" placeholders.
 */

function cleanText(v) {
  return String(v == null ? '' : v).trim().replace(/\s+/g, ' ');
}

function stripExampleMarks(s) {
  return cleanText(s)
    .replace(/\s*[❌⭕✓✔✕]\s*$/u, '')
    .replace(/\s*[❌⭕]\s*/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function shortTitle(raw) {
  let t = cleanText(raw)
    .replace(/^⚡\s*/u, '')
    .replace(/^🎯\s*/u, '');
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length > 7) t = words.slice(0, 7).join(' ');
  if (!t) t = 'Boss Rule';
  if (!/^[\u{1F300}-\u{1FAFF}]/u.test(t)) t = '⚡ ' + t;
  return t;
}

function looksLikeEssay(s) {
  const t = cleanText(s);
  if (!t) return false;
  const words = t.split(/\s+/).length;
  const sentences = (t.match(/[.!?]/g) || []).length;
  return t.length > 90 || words > 16 || sentences > 1;
}

/** Reject mid-cut leftovers from old clippers / bad gen. */
function looksTruncated(s) {
  const t = cleanText(s);
  if (!t) return true;
  if (/\b(becau|agre|read|numbe|teache|studen)\b/i.test(t)) return true;
  if (/[—–-]\s*$/.test(t)) return true;
  if (/\(\s*$|\/\s*$|,\s*$|:;\s*$/.test(t)) return true;
  // Unclosed parenthesis / bracket → mid-cut formula
  const opens = (t.match(/\(/g) || []).length;
  const closes = (t.match(/\)/g) || []).length;
  if (opens > closes) return true;
  const openB = (t.match(/\[/g) || []).length;
  const closeB = (t.match(/\]/g) || []).length;
  if (openB > closeB) return true;
  // Ends on a function word with no terminal punctuation → likely cut off
  if (
    /\b(the|a|an|for|to|and|or|of|in|on|at|is|are|was|were|be|by|with|from|as|than|that|this|these|those|their|its|his|her|they|he|she|we)$/i.test(
      t
    ) &&
    !/[.!?)]$/.test(t)
  ) {
    return true;
  }
  return false;
}

function isPlaceholder(s) {
  return /broken piece|full sentence works|got it!?|not yet|spot the pattern|pick the winner/i.test(
    cleanText(s)
  );
}

function isUsableLine(s) {
  const t = cleanText(s);
  if (!t || isPlaceholder(t) || looksLikeEssay(t) || looksTruncated(t)) return false;
  return true;
}

function isWarmupOptionOk(s) {
  const t = cleanText(s);
  if (!isUsableLine(t)) return false;
  // Prefer a short sentence / phrase, not a lone word like "sits"
  return t.split(/\s+/).length >= 2;
}

function isLazyWarmup(warmup) {
  if (!warmup || !Array.isArray(warmup.options)) return true;
  const joined = warmup.options.join(' ').toLowerCase();
  const q = String(warmup.question || '').toLowerCase();
  return (
    /got it|not yet|i'?m ready|ready for the quiz|broken piece|full sentence works/i.test(
      joined + ' ' + q
    ) ||
    warmup.options.length < 2 ||
    warmup.options.some(function (o) {
      return !isUsableLine(o);
    })
  );
}

function normKey(s) {
  return cleanText(s)
    .toLowerCase()
    .replace(/[.!?,;:'"]/g, '')
    .replace(/\s+/g, ' ');
}

function warmupCopiesVs(warmup, bad, good) {
  if (!warmup || !Array.isArray(warmup.options)) return true;
  const vs = new Set([normKey(bad), normKey(good)]);
  const opts = warmup.options.map(normKey);
  // Identical set (order-insensitive) = just copying the VS box
  if (opts.length === 2 && vs.has(opts[0]) && vs.has(opts[1])) return true;
  return false;
}

function shuffleCopy(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
  }
  return a;
}

function packWarmup(question, wrong, right) {
  const w = stripExampleMarks(wrong);
  const r = stripExampleMarks(right);
  if (!isUsableLine(w) || !isUsableLine(r) || normKey(w) === normKey(r)) return null;
  return {
    question: cleanText(question) || 'Pick the correct sentence:',
    options: shuffleCopy([w, r]),
    correct_answer: r
  };
}

/**
 * Category presets: VS = minimal pair; builder = tap-to-snap block combiner.
 * Kid micro-copy: Who? / Action! / Complete Idea
 */
const SNACK_BY_CATEGORY = {
  subject_verb_agreement: {
    keyword: 'AGREEMENT',
    nickname: 'Make Who & Action match',
    catchy_title: '⚡ Match Who + Action!',
    rule_formula: '[ Who? 👤 ] → [ matching Action! 🏃 ]',
    highlight_terms: ['teacher', 'IS', 'students', 'ARE'],
    who_terms: ['teacher', 'students'],
    action_terms: ['IS', 'ARE', 'is', 'are'],
    bad_label: 'Missing match',
    bad_example: 'Neither the students nor the teacher ARE ready.',
    good_label: 'Matched!',
    good_example: 'Neither the students nor the teacher IS ready.',
    tts_text: 'The nearer Who picks the matching Action verb.',
    builder: {
      prompt: 'Help the puppy pick the matching Action!',
      stem_tail: 'ready for class.',
      wrong: { label: '❌ The teacher ARE', hint: 'Oops! One teacher needs IS!' },
      right: { label: '⭕ The teacher IS', text: 'The teacher is' },
      success: '🎉 The teacher is + ready for class = Match!'
    },
    warmup: {
      question: 'Pick the correct sentence:',
      wrong: 'Either Sam or his friends is coming.',
      right: 'Either Sam or his friends ARE coming.'
    }
  },
  pronouns: {
    keyword: 'PRONOUN',
    nickname: 'The Name Replacer',
    catchy_title: '⚡ Pronouns replace names!',
    rule_formula: '[ Name 📛 ] → [ Who? 👤 he / she / they ]',
    highlight_terms: ['she', 'his', 'he', 'it', 'they'],
    who_terms: ['Mia', 'she', 'Tom', 'his'],
    action_terms: ['likes', 'lost'],
    bad_label: 'Name repeat',
    bad_example: 'Mia said Mia likes pizza.',
    good_label: 'Replaced!',
    good_example: 'Mia said she likes pizza.',
    tts_text: 'A pronoun is a Who word that replaces a name.',
    builder: {
      prompt: 'Help the puppy replace the name!',
      stem_tail: 'likes pizza.',
      wrong: { label: '❌ Mia Mia', hint: 'Oops! Use a Who word instead of repeating!' },
      right: { label: '⭕ she', text: 'she' },
      success: '🎉 she + likes pizza = Pronoun win!'
    },
    warmup: {
      question: 'Pick the correct sentence:',
      wrong: 'Tom lost Tom bag.',
      right: 'Tom lost his bag.'
    }
  },
  articles_and_determiners: {
    keyword: 'ARTICLE',
    nickname: 'A / An / The chooser',
    catchy_title: '⚡ A / An / The!',
    rule_formula: '[ a + consonant ] · [ an + vowel sound ]',
    highlight_terms: ['a', 'an', 'the'],
    who_terms: ['I', 'She'],
    action_terms: ['eat', 'saw'],
    bad_label: 'Wrong little word',
    bad_example: 'I eat a apple.',
    good_label: 'Right little word',
    good_example: 'I eat an apple.',
    tts_text: 'Use an before a vowel sound, and a before a consonant sound.',
    builder: {
      prompt: 'Help the puppy pick a or an!',
      stem_tail: 'apple.',
      wrong: { label: '❌ a', hint: 'Oops! Apple starts with a vowel sound!' },
      right: { label: '⭕ an', text: 'an' },
      success: '🎉 an + apple = Article win!'
    },
    warmup: {
      question: 'Pick the correct sentence:',
      wrong: 'She saw an dog.',
      right: 'She saw a dog.'
    }
  },
  parts_of_speech: {
    keyword: 'WORD JOB',
    nickname: 'What each word does',
    catchy_title: '⚡ Word jobs!',
    rule_formula: '[ Who? 👤 Noun ] + [ Action! 🏃 Verb ] = Complete Idea 💡',
    highlight_terms: ['dog', 'runs', 'sky', 'shines'],
    who_terms: ['dog', 'sky'],
    action_terms: ['runs', 'shines'],
    bad_label: 'Missing Action',
    bad_example: 'The happy dog quick.',
    good_label: 'Has Action!',
    good_example: 'The happy dog runs.',
    tts_text: 'A complete idea needs a Who noun and an Action verb.',
    builder: {
      prompt: 'Help the puppy add Who + Action!',
      stem_tail: '+ runs.',
      wrong: { label: '❌ Quick', hint: 'Oops, missing Who and Action!' },
      right: { label: '⭕ The dog', text: 'The dog' },
      success: '🎉 The dog + runs = Complete Idea!'
    },
    warmup: {
      question: 'Pick the correct sentence:',
      wrong: 'Blue sky bright.',
      right: 'The blue sky shines.'
    }
  },
  prepositions: {
    keyword: 'PREPOSITION',
    nickname: 'Where / When linker',
    catchy_title: '⚡ Where / When words!',
    rule_formula: '[ in / on / under / at ] + place',
    highlight_terms: ['in', 'on', 'under', 'at'],
    who_terms: ['book', 'We'],
    action_terms: ['is', 'meet'],
    bad_label: 'Missing linker',
    bad_example: 'The book is the table.',
    good_label: 'Linked!',
    good_example: 'The book is on the table.',
    tts_text: 'Use in, on, under, or at to show where or when.',
    builder: {
      prompt: 'Help the puppy find the Where word!',
      stem_tail: 'the table.',
      wrong: { label: '❌ is', hint: 'Oops! Need a Where word like on!' },
      right: { label: '⭕ on', text: 'on' },
      success: '🎉 on + the table = Where win!'
    },
    warmup: {
      question: 'Pick the correct sentence:',
      wrong: 'We meet Monday morning.',
      right: 'We meet on Monday morning.'
    }
  },
  clauses_and_conjunctions: {
    keyword: 'CLAUSE',
    nickname: 'Who + Action team',
    catchy_title: '⚡ Complete Idea = Who + Action!',
    rule_formula: '[ Who? 👤 ] + [ Action! 🏃 ] = 💥 Complete Idea 💡',
    highlight_terms: ['We', 'walked', 'cat', 'slept'],
    who_terms: ['We', 'The cat'],
    action_terms: ['walked', 'slept', 'jumped'],
    bad_label: 'Missing Who/Subject',
    bad_example: 'Running in the rain.',
    good_label: 'Complete!',
    good_example: 'We walked in the rain.',
    tts_text: 'A complete idea needs Who plus Action. Who does the action?',
    builder: {
      prompt: 'Help the puppy build a complete clause!',
      stem_tail: '+ jumped over the fence.',
      wrong: { label: '❌ In the park', hint: "Oops, missing 'Who'!" },
      right: { label: '⭕ The cat', text: 'The cat' },
      success: '🎉 The cat + jumped over the fence = Clause!'
    },
    warmup: {
      question: 'Tap the real clause:',
      wrong: 'Under the table.',
      right: 'The cat slept.'
    }
  },
  sentence_structure_and_punctuation: {
    keyword: 'SENTENCE',
    nickname: 'Capital + end mark',
    catchy_title: '⚡ Start big, end with a mark!',
    rule_formula: '[ Capital ] + words + [ . ? ! ]',
    highlight_terms: ['The', 'Where'],
    who_terms: ['The', 'Where'],
    action_terms: ['ran', 'is'],
    bad_label: 'Missing marks',
    bad_example: 'the dog ran',
    good_label: 'Finished!',
    good_example: 'The dog ran.',
    tts_text: 'A sentence starts with a capital and ends with a mark.',
    builder: {
      prompt: 'Help the puppy finish the sentence!',
      stem_tail: 'dog ran',
      wrong: { label: '❌ the', hint: 'Oops! Start with a big Capital!' },
      right: { label: '⭕ The … .', text: 'The' },
      success: '🎉 The + dog ran. = Sentence!'
    },
    warmup: {
      question: 'Pick the finished sentence:',
      wrong: 'where is my bag',
      right: 'Where is my bag?'
    }
  },
  modifiers_parallelism_and_diction: {
    keyword: 'ADJECTIVE',
    nickname: 'The describer word',
    catchy_title: '⚡ Keep word order smooth!',
    rule_formula: '[ Describer 🎨 ] + [ Who? 👤 Noun ]',
    highlight_terms: ['red', 'blue', 'ball', 'dress'],
    who_terms: ['ball', 'dress'],
    action_terms: ['is', 'has'],
    bad_label: 'Jumpy order',
    bad_example: 'The ball red is big.',
    good_label: 'Smooth!',
    good_example: 'The red ball is big.',
    tts_text: 'Put the describing word before the noun.',
    builder: {
      prompt: 'Help the puppy put the describer first!',
      stem_tail: 'ball is big.',
      wrong: { label: '❌ ball red', hint: 'Oops! Describer comes before Who!' },
      right: { label: '⭕ red', text: 'The red' },
      success: '🎉 The red + ball is big = Smooth!'
    },
    warmup: {
      question: 'Pick the smooth sentence:',
      wrong: 'She has a dress blue.',
      right: 'She has a blue dress.'
    }
  },
  tenses: {
    keyword: 'PRESENT -S',
    nickname: 'He / She / It Action ending',
    catchy_title: '⚡ He / She / It needs -s!',
    rule_formula: '[ Who? 👤 He / She / It ] 👉 [ Action! 🏃 + -s ]',
    highlight_terms: ['She', 'He', 'It', 'goes', 'plays'],
    who_terms: ['She', 'He', 'It'],
    action_terms: ['goes', 'plays', 'go', 'play'],
    bad_label: 'Missing -s',
    bad_example: 'She go to school every day.',
    good_label: 'Has -s!',
    good_example: 'She goes to school every day.',
    tts_text: 'When Who is he, she, or it, the Action needs an s.',
    builder: {
      prompt: 'Help the puppy add the -s Action!',
      stem_tail: 'to school every day.',
      wrong: { label: '❌ She go', hint: 'Oops! She needs Action + -s!' },
      right: { label: '⭕ She goes', text: 'She goes' },
      success: '🎉 She goes + to school = -s win!'
    },
    warmup: {
      question: 'Pick the correct sentence:',
      wrong: 'He play soccer after class.',
      right: 'He plays soccer after class.'
    }
  },
  verb_patterns_modals_infinitives_gerunds_passive: {
    keyword: 'TO + VERB',
    nickname: 'The infinitive buddy',
    catchy_title: '⚡ Want to + Action!',
    rule_formula: '[ want / like / need ] + to + [ Action! 🏃 ]',
    highlight_terms: ['to', 'want', 'like', 'need', 'go', 'swim'],
    who_terms: ['I', 'She'],
    action_terms: ['want', 'go', 'likes', 'swim'],
    bad_label: 'Missing to',
    bad_example: 'I want go home.',
    good_label: 'Has to!',
    good_example: 'I want to go home.',
    tts_text: 'After want, like, or need, use to plus the Action.',
    builder: {
      prompt: 'Help the puppy add to + Action!',
      stem_tail: 'home.',
      wrong: { label: '❌ want go', hint: "Oops! Need 'to' before the Action!" },
      right: { label: '⭕ want to go', text: 'I want to go' },
      success: '🎉 I want to go + home = to-win!'
    },
    warmup: {
      question: 'Pick the correct sentence:',
      wrong: 'She likes swim.',
      right: 'She likes to swim.'
    }
  }
};

SNACK_BY_CATEGORY.verb_patterns_modals_infinitives_gerunds =
  SNACK_BY_CATEGORY.verb_patterns_modals_infinitives_gerunds_passive;

/** Fallback only when category is unknown — still a real rule, never a placeholder. */
const DEFAULT_SNACK = {
  keyword: 'CLAUSE',
  nickname: 'Who + Action team',
  catchy_title: '⚡ Complete Idea = Who + Action!',
  rule_formula: '[ Who? 👤 ] + [ Action! 🏃 ] = 💥 Complete Idea 💡',
  highlight_terms: ['We', 'walked', 'cat', 'jumped'],
  who_terms: ['We', 'The cat'],
  action_terms: ['walked', 'jumped'],
  bad_label: 'Missing Who/Subject',
  bad_example: 'Running in the rain.',
  good_label: 'Complete!',
  good_example: 'We walked in the rain.',
  tts_text: 'A complete idea needs Who plus Action.',
  builder: {
    prompt: 'Help the puppy build a complete clause!',
    stem_tail: '+ jumped over the fence.',
    wrong: { label: '❌ In the park', hint: "Oops, missing 'Who'!" },
    right: { label: '⭕ The cat', text: 'The cat' },
    success: '🎉 The cat + jumped over the fence = Clause!'
  },
  warmup: {
    question: 'Pick the correct sentence:',
    wrong: 'They plays soccer after class.',
    right: 'They play soccer after class.'
  }
};

function slugCategory(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function categoryKey(point, card) {
  let raw =
    (point && (point.grammar_category || point.grammarCategory)) ||
    (card && card.grammar_category) ||
    '';
  let key = slugCategory(raw);
  if ((!key || !SNACK_BY_CATEGORY[key]) && point && point.id) {
    const m = String(point.id).match(/^gp_ai_g\d+_(.+)$/i);
    if (m) key = slugCategory(m[1]);
  }
  return key;
}

function resolvePreset(cat) {
  if (SNACK_BY_CATEGORY[cat]) return SNACK_BY_CATEGORY[cat];
  const keys = Object.keys(SNACK_BY_CATEGORY);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (cat && (cat.indexOf(k) !== -1 || k.indexOf(cat) !== -1)) {
      return SNACK_BY_CATEGORY[k];
    }
  }
  return DEFAULT_SNACK;
}

function isGenericFormula(s) {
  return /wrong form|right form|spot the pattern|pick the winner/i.test(cleanText(s));
}

function isSnackFormula(s) {
  const t = cleanText(s);
  if (!t || looksLikeEssay(t) || looksTruncated(t) || isGenericFormula(t)) return false;
  // Must look like a visual badge / formula, not a cut dictionary fragment.
  return /\[.+\]|👉|💥|=|→/.test(t);
}

function warmupFromPreset(preset) {
  const w = preset && preset.warmup;
  if (!w) return null;
  if (w.wrong && w.right) return packWarmup(w.question, w.wrong, w.right);
  if (Array.isArray(w.options) && w.correct_answer) {
    const right = cleanText(w.correct_answer);
    const wrong = w.options.find(function (o) {
      return normKey(o) !== normKey(right);
    });
    return packWarmup(w.question, wrong, right);
  }
  return null;
}

function builderFromPreset(preset) {
  const b = preset && preset.builder;
  if (!b || typeof b !== 'object') return null;
  const wrong = b.wrong && typeof b.wrong === 'object' ? b.wrong : {};
  const right = b.right && typeof b.right === 'object' ? b.right : {};
  const stem = cleanText(b.stem_tail || b.stemTail || '');
  const rightText = cleanText(right.text || right.snap || '');
  if (!stem || !rightText) return null;
  return {
    prompt: cleanText(b.prompt) || 'Help the puppy build a complete clause!',
    stem_tail: stem,
    wrong: {
      label: cleanText(wrong.label) || '❌ Try again',
      hint: cleanText(wrong.hint) || "Oops, missing 'Who'!"
    },
    right: {
      label: cleanText(right.label) || ('⭕ ' + rightText),
      text: rightText
    },
    success: cleanText(b.success) || ('🎉 ' + rightText + ' ' + stem + ' = Complete Idea!')
  };
}

/**
 * Always serve a coherent snack for a lesson node.
 * Prefer curriculum_matrix.json concept_card when node_id is known.
 * Category presets remain fallback for legacy gp_ai_* rows only.
 */
function normalizeConceptCard(raw, point) {
  const card = raw && typeof raw === 'object' ? raw : {};
  const p = point && typeof point === 'object' ? point : {};

  let matrixNode = null;
  try {
    const { getNode, conceptCardFromNode } = require('./curriculumMatrix');
    const nodeId = cleanText(p.node_id || card.node_id || p.id || '');
    if (nodeId) matrixNode = getNode(nodeId);
    if (matrixNode) {
      const fromMatrix = conceptCardFromNode(matrixNode);
      const mergedWarmup = warmupFromPreset({
        warmup: {
          question: fromMatrix.warmup.question,
          wrong: fromMatrix.warmup.options.find(function (o) {
            return normKey(o) !== normKey(fromMatrix.warmup.correct_answer);
          }),
          right: fromMatrix.warmup.correct_answer
        }
      }) || {
        question: fromMatrix.warmup.question,
        options: fromMatrix.warmup.options.slice(),
        correct_answer: fromMatrix.warmup.correct_answer
      };
      const matrixCard = {
        keyword: cleanText(fromMatrix.target_keyword) || 'TOPIC',
        nickname: fromMatrix.nickname,
        kid_title: fromMatrix.kid_title || fromMatrix.nickname,
        catchy_title: fromMatrix.catchy_title,
        rule_formula: fromMatrix.rule_formula,
        explain: fromMatrix.explain || '',
        why_bad: fromMatrix.why_bad || '',
        highlight_terms: fromMatrix.highlight_terms || [],
        who_terms: [],
        action_terms: [],
        bad_label: fromMatrix.bad_label,
        bad_example: fromMatrix.bad_example,
        good_label: fromMatrix.good_label,
        good_example: fromMatrix.good_example,
        secret_tip: '',
        tts_text: fromMatrix.tts_text || ('Remember: ' + fromMatrix.rule_formula),
        builder: fromMatrix.builder || null,
        warmup: mergedWarmup,
        title: fromMatrix.catchy_title,
        summary: fromMatrix.rule_formula,
        node_id: matrixNode.node_id,
        domain: matrixNode.domain,
        topic_name: matrixNode.topic_name,
        sub_topic: matrixNode.sub_topic,
        spiral_stage: matrixNode.spiral_stage
      };
        matrixCard.domain_code = matrixNode.domain_code || null;
        matrixCard.domain = matrixNode.domain || null;
        try {
          const { buildStepperPlan } = require('./grammarStepperPlan');
          matrixCard.stepper = buildStepperPlan(matrixCard, matrixNode.node_id, {
            domain_code: matrixNode.domain_code,
            domain: matrixNode.domain
          });
        } catch (_) {
          /* optional */
        }
      return matrixCard;
    }
  } catch (_) {
    /* matrix optional at boot */
  }

  const cat = categoryKey(p, card);
  const preset = resolvePreset(cat);

  const catchyTitle = preset.catchy_title;
  const ruleFormula = preset.rule_formula;
  const keyword = cleanText(preset.keyword) || 'CONCEPT';
  const nickname = cleanText(preset.nickname) || cleanText(preset.catchy_title).replace(/^⚡\s*/u, '');
  const highlightTerms = Array.isArray(preset.highlight_terms)
    ? preset.highlight_terms.map(cleanText).filter(Boolean)
    : [];
  const whoTerms = Array.isArray(preset.who_terms)
    ? preset.who_terms.map(cleanText).filter(Boolean)
    : [];
  const actionTerms = Array.isArray(preset.action_terms)
    ? preset.action_terms.map(cleanText).filter(Boolean)
    : [];

  const badExample = preset.bad_example;
  const goodExample = preset.good_example;
  const badLabel = preset.bad_label || 'Missing Who/Subject';
  const goodLabel = preset.good_label || 'Complete!';
  let warmup = warmupFromPreset(preset);
  let builder = builderFromPreset(preset) || builderFromPreset(DEFAULT_SNACK);
  const ttsText =
    cleanText(preset.tts_text) ||
    ('A complete idea needs Who plus Action. ' + cleanText(ruleFormula).replace(/[👤🏃💡💥⭕❌📛🎨]/gu, ''));

  if (!warmup || warmupCopiesVs(warmup, badExample, goodExample) || isLazyWarmup(warmup)) {
    warmup = warmupFromPreset(DEFAULT_SNACK);
  }

  const out = {
    keyword: keyword,
    nickname: nickname,
    catchy_title: catchyTitle,
    rule_formula: ruleFormula,
    highlight_terms: highlightTerms,
    who_terms: whoTerms,
    action_terms: actionTerms,
    bad_label: badLabel,
    bad_example: badExample,
    good_label: goodLabel,
    good_example: goodExample,
    secret_tip: '',
    tts_text: ttsText,
    builder: builder,
    warmup: warmup,
    title: catchyTitle,
    summary: ruleFormula
  };
  try {
    const { buildStepperPlan } = require('./grammarStepperPlan');
    out.stepper = buildStepperPlan(out, cleanText(p.node_id || card.node_id || p.id || ''));
  } catch (_) {
    /* optional */
  }
  return out;
}

module.exports = {
  normalizeConceptCard,
  cleanText,
  stripExampleMarks,
  SNACK_BY_CATEGORY,
  DEFAULT_SNACK,
  isLazyWarmup,
  warmupCopiesVs
};
