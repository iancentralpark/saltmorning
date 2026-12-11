/**
 * Domain-specific 3-step concept onboarding plans.
 *
 * Modes:
 *   WORD_TAGGER         — POS / NOUN
 *   PARALLEL_SCALE      — parallelism / agreement / correlatives
 *   DEPENDENT_FRAGMENT  — fragments / dependent clause needs main
 *   CLAUSE_JOINER       — SENT / REL / COND / comma splice / run-on
 *   TENSE_TIMELINE      — VERB tense / consistency
 *   SAT_MODIFIER_STRIKE — VBL / ADV SAT / dangling / inversion
 *
 * Anti-spoiler: Step 1 never includes the answer explanation up front.
 * Use `reveal_after` (shown only after a correct tap).
 */

function clean(v) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
}

function blobOf(card, nodeId) {
  return [
    // Underscores in node ids are word chars, so normalize for \bfragment\b etc.
    String(nodeId || '').replace(/_/g, ' '),
    card && card.domain_code,
    card && card.domain,
    card && card.keyword,
    card && card.target_keyword,
    card && card.topic_name,
    card && card.sub_topic,
    card && card.rule_formula,
    card && card.formula,
    card && card.nickname,
    card && card.kid_title,
    card && card.catchy_title,
    card && card.title,
    card && card.explain,
    card && card.explanation,
    card && card.why_bad,
    card && card.concept,
    card && card.bad_example,
    card && card.good_example
  ]
    .map(clean)
    .join(' ')
    .toLowerCase();
}

function domainFrom(card, nodeId) {
  const fromCard = clean(card && (card.domain_code || card.domainCode)).toUpperCase();
  if (fromCard && fromCard.length <= 6) return fromCard;
  const m = String(nodeId || '').match(/^G\d{2}_([A-Z]+)_/);
  return m ? m[1] : '';
}

function tokenize(sentence) {
  return clean(sentence)
    .replace(/([,.;:!?])/g, ' $1 ')
    .split(/\s+/)
    .filter(Boolean);
}

function splitIndependentPair(sentence) {
  const s = clean(sentence);
  if (!s) return null;
  const m = s.match(/^(.+?),(\s+)([a-z].+)$/i);
  if (m && m[1].split(/\s+/).length >= 2 && m[3].split(/\s+/).length >= 2) {
    return { left: clean(m[1]), right: clean(m[3]), joiner: ',' };
  }
  const sc = s.match(/^(.+?);(\s+)(.+)$/);
  if (sc) return { left: clean(sc[1]), right: clean(sc[3]), joiner: ';' };
  return null;
}

function pickTargetToken(tokens, card) {
  const formula = clean(card.rule_formula || card.formula).toLowerCase();
  const bad = clean(card.bad_example).toLowerCase();
  // Prefer an -ly adverb, else a mid-sentence content word (not first/last punct).
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (/ly$/i.test(t) && /adv|adverb|-ly/i.test(formula + ' ' + bad)) {
      return { index: i, role: 'Adverb', hint: 'Tap the adverb' };
    }
  }
  // Noun-ish: capitalized mid word or word after article
  for (let i = 1; i < tokens.length - 1; i++) {
    if (/^[A-Za-z]{3,}$/.test(tokens[i]) && !/^(the|a|an|and|or|to|of|in|on|at|is|are|was|were)$/i.test(tokens[i])) {
      if (/noun|subject|object|pos/i.test(formula) || /noun/i.test(clean(card.topic_name))) {
        return { index: i, role: 'Noun', hint: 'Tap the noun' };
      }
    }
  }
  // Verb-ish fallback: second content word
  for (let i = 1; i < tokens.length; i++) {
    if (/^[A-Za-z]{2,}$/.test(tokens[i]) && !/^(the|a|an|and|or|to|of)$/i.test(tokens[i])) {
      return { index: i, role: 'Target word', hint: 'Tap the key word' };
    }
  }
  return { index: Math.min(1, tokens.length - 1), role: 'Target word', hint: 'Tap the key word' };
}

function baseMeta(card, mode) {
  return {
    mode: mode,
    topic_label: clean(card.keyword || card.target_keyword || card.topic_name || 'GRAMMAR'),
    title: clean(card.kid_title || card.nickname || card.catchy_title || 'Grammar snack'),
    formula_line: clean(card.rule_formula || card.formula || ''),
    mastery_cta: '🎉 Concept Mastered! Start 10-Question Quiz'
  };
}

function labFromCard(card, fallbackChips) {
  const challenges = [];
  const builder = card.builder || {};
  const right = clean((builder.right && (builder.right.text || builder.right.label)) || '');
  const wrong = clean((builder.wrong && builder.wrong.label) || '');
  const before = clean(builder.blank_before || '');
  const after = clean(builder.blank_after || builder.stem_tail || '');
  if (right) {
    const chips = [
      { label: right.replace(/^[❌⭕]\s*/u, ''), correct: true },
      { label: (wrong || '(nothing)').replace(/^[❌⭕]\s*/u, ''), correct: false }
    ];
    if (chips[1].label.toLowerCase() === chips[0].label.toLowerCase()) {
      chips[1] = { label: fallbackChips[1] || '—', correct: false };
    }
    challenges.push({
      ui: 'slot_chip',
      prompt: clean(builder.prompt) || 'Fill the slot:',
      before: before,
      after: after,
      chips: chips.concat(fallbackChips.filter(function (c) {
        return c.label.toLowerCase() !== chips[0].label.toLowerCase() &&
          c.label.toLowerCase() !== chips[1].label.toLowerCase();
      }).slice(0, 1))
    });
  }
  const warmup = card.warmup || {};
  const opts = Array.isArray(warmup.options) ? warmup.options.map(clean).filter(Boolean) : [];
  const correct = clean(warmup.correct_answer || '');
  if (opts.length >= 2 && correct) {
    challenges.push({
      ui: 'slot_chip',
      prompt: clean(warmup.prompt || warmup.question) || 'Pick the matching piece:',
      before: '',
      after: '',
      full_line: true,
      chips: opts.slice(0, 3).map(function (o) {
        return { label: o, correct: o.toLowerCase() === correct.toLowerCase() };
      })
    });
  }
  while (challenges.length < 2) {
    challenges.push({
      ui: 'slot_chip',
      prompt: 'Pick the form that fits the rule:',
      before: '',
      after: '',
      full_line: true,
      chips: (fallbackChips.length ? fallbackChips : [
        { label: clean(card.good_example) || 'Correct form', correct: true },
        { label: clean(card.bad_example) || 'Broken form', correct: false }
      ]).slice(0, 3)
    });
  }
  return challenges.slice(0, 2);
}

/* ─── Mode routing ─────────────────────────────────────────────── */

function resolveMode(card, nodeId) {
  const blob = blobOf(card, nodeId);
  const domain = domainFrom(card, nodeId);

  // Fragments / dependent clauses — MUST beat CLAUSE_JOINER (explanations often
  // mention "independent clause", which would otherwise mis-route to FANBOYS).
  if (
    /\bfragment\b|dependent clause|needs main|subordinating|stand alone|cannot stand|hanging thought/.test(blob) ||
    /\b(although|because|if|when|unless|while|since)\b/.test(blob) && /clause|fragment|complex|subordinat/.test(blob)
  ) {
    // Keep real comma-splice / FANBOYS joiners out of this bucket.
    if (!/comma.?splice|bare comma|\bfanboys\b|run-?on/.test(blob)) {
      return 'DEPENDENT_FRAGMENT';
    }
  }

  // Parallel / correlative / agreement — keep patterns tight.
  if (
    /parallel|correlativ|not only|comparat|\bsva\b|subject-?verb agreement|scale/.test(blob) ||
    /\bboth\b[\w\s,]{0,48}\band\b/.test(blob) ||
    /\beither\b[\w\s,]{0,48}\bor\b/.test(blob)
  ) {
    if (!/\bfanboys\b|compound sentence|comma.?splice|run-?on/.test(blob)) {
      return 'PARALLEL_SCALE';
    }
  }
  if (/comma.?splice|run-?on|bare comma|\bfanboys\b|clause join|compound sentence/.test(blob)) {
    return 'CLAUSE_JOINER';
  }
  if (/dangling|misplaced|\bmodifier\b|\bparticiple\b|inversion|absolute phrase/.test(blob)) {
    return 'SAT_MODIFIER_STRIKE';
  }
  if (/tense|will have|had\s+\w+ed|aspect|timeline|sequence of tense|shift/.test(blob) || domain === 'VERB') {
    return 'TENSE_TIMELINE';
  }
  if (domain === 'POS' || domain === 'NOUN') return 'WORD_TAGGER';
  if (domain === 'VBL' || (domain === 'ADV' && /sat|trap|g1[0-2]/i.test(blob))) {
    return 'SAT_MODIFIER_STRIKE';
  }
  if (domain === 'SENT' || domain === 'REL' || domain === 'COND') return 'CLAUSE_JOINER';
  if (domain === 'ADV') return 'SAT_MODIFIER_STRIKE';
  return 'CLAUSE_JOINER';
}

/* ─── 1) WORD_TAGGER ───────────────────────────────────────────── */

function planWordTagger(card) {
  const meta = baseMeta(card, 'WORD_TAGGER');
  const sentence = clean(card.good_example) || clean(card.bad_example) || 'She sings beautifully.';
  const tokens = tokenize(sentence);
  const target = pickTargetToken(tokens, card);
  const formula = meta.formula_line || '[ Verb 🏃 ] + [ Adverb ⚡ (-ly) ]';

  const tokenObjs = tokens.map(function (t, i) {
    return {
      text: t,
      correct: i === target.index,
      role: i === target.index ? target.role : ''
    };
  });

  return Object.assign({}, meta, {
    formula_line: formula,
    hint_card: {
      headline: 'Word job formula',
      blocks: [
        { text: 'Target POS', tone: 'indigo', symbol: target.role || 'Word' },
        { text: formula, tone: 'emerald', symbol: 'ƒ' }
      ],
      blurb: clean(card.explain) || 'Find the word that does today’s job.'
    },
    steps: [
      {
        type: 'discover',
        ui: 'token_tap',
        headline: target.hint || 'Tap the target word',
        prompt: 'Find the ' + (target.role || 'key word') + ' in this sentence.',
        tokens: tokenObjs,
        reveal_after: clean(card.why_bad) || ('Yes — that word is the ' + (target.role || 'target') + '.')
      },
      {
        type: 'formula',
        ui: 'blocks',
        headline: 'Build the pattern',
        equation: formula,
        blocks: [
          { text: 'Who / What', tone: 'slate', emoji: '👤' },
          { text: '+', tone: 'mute' },
          { text: target.role || 'Word job', tone: 'indigo', emoji: '⚡' },
          { text: '=', tone: 'mute' },
          { text: 'Clear meaning', tone: 'emerald', emoji: '✨' }
        ],
        cta: 'Got the formula!'
      },
      {
        type: 'lab',
        headline: 'Tagging Lab',
        challenges: labFromCard(card, [
          { label: target.role || 'Adverb', correct: true },
          { label: 'Noun', correct: false },
          { label: 'Article', correct: false }
        ]),
        mastery_cta: meta.mastery_cta
      }
    ]
  });
}

/* ─── 2) PARALLEL_SCALE ────────────────────────────────────────── */

function planParallelScale(card) {
  const meta = baseMeta(card, 'PARALLEL_SCALE');
  const formula = meta.formula_line || '[ Form A ] + [ Form A ] + and + [ Form A ] = ⚖️';
  const bad = clean(card.bad_example) || 'She is smart, kindness, and brave.';
  // Heuristic mismatched triad
  const parts = [
    { text: 'smart', tag: 'Adj', balanced: true },
    { text: 'kindness', tag: 'Noun', balanced: false },
    { text: 'brave', tag: 'Adj', balanced: true }
  ];
  if (/running|to swim|swim/i.test(bad)) {
    parts[0] = { text: 'running', tag: 'Gerund', balanced: true };
    parts[1] = { text: 'to swim', tag: 'Infinitive', balanced: false };
    parts[2] = { text: 'hiking', tag: 'Gerund', balanced: true };
  }

  return Object.assign({}, meta, {
    formula_line: formula,
    hint_card: {
      headline: 'Keep the scale balanced',
      blocks: [
        { text: 'Same form', tone: 'indigo', symbol: 'A' },
        { text: 'Same form', tone: 'indigo', symbol: 'A' },
        { text: 'Same form', tone: 'emerald', symbol: 'A' }
      ],
      blurb: clean(card.explain) || 'Matching lists need matching word forms.'
    },
    steps: [
      {
        type: 'discover',
        ui: 'scale_tap',
        headline: 'Tap the word breaking the balance!',
        prompt: 'These pieces should weigh the same.',
        scale_parts: parts,
        reveal_after: clean(card.why_bad) || 'That piece is a different form — the scale tips.'
      },
      {
        type: 'formula',
        ui: 'blocks',
        headline: 'Parallel formula',
        equation: formula,
        blocks: [
          { text: 'Form A', tone: 'indigo', emoji: '⬛' },
          { text: '+', tone: 'mute' },
          { text: 'Form A', tone: 'indigo', emoji: '⬛' },
          { text: '+ and +', tone: 'mute' },
          { text: 'Form A', tone: 'emerald', emoji: '⬛' },
          { text: '=', tone: 'mute' },
          { text: 'Balanced', tone: 'emerald', emoji: '⚖️' }
        ],
        cta: 'Got the balance rule!'
      },
      {
        type: 'lab',
        headline: 'Balance Lab',
        challenges: labFromCard(card, [
          { label: 'kind', correct: true },
          { label: 'kindness', correct: false },
          { label: 'kind-ness', correct: false }
        ]),
        mastery_cta: meta.mastery_cta
      }
    ]
  });
}

/* ─── 3b) DEPENDENT_FRAGMENT ───────────────────────────────────── */

function planDependentFragment(card) {
  const meta = baseMeta(card, 'DEPENDENT_FRAGMENT');
  const formula = meta.formula_line ||
    'Dependent first → comma · Main first → no comma';

  return Object.assign({}, meta, {
    formula_line: formula,
    hint_card: {
      headline: 'Snap & punctuate',
      blocks: [
        { text: 'Dependent first → ,', tone: 'amber', symbol: 'D,' },
        { text: 'Main first → no comma', tone: 'emerald', symbol: 'I+' }
      ],
      blurb: 'Because / Although / If / When turn a sentence into a dependent clause that needs a main clause.'
    },
    steps: [
      {
        type: 'discover',
        ui: 'stand_alone',
        headline: 'Stand Alone Test',
        prompt: 'Tap each card. Which one can stand alone as a complete thought?',
        inspect_cards: [
          {
            id: 'indep',
            text: 'I finished my homework.',
            kind: 'independent',
            badge: '✅ Complete Thought (Independent Clause — Stands Alone!)'
          },
          {
            id: 'dep',
            text: 'Because I was tired...',
            kind: 'dependent',
            badge: '❌ Hanging Thought! (Dependent Clause — Needs a Main Clause!)'
          }
        ],
        takeaway:
          'Words like Because, Although, If, When turn a full sentence into a Dependent Clause that can’t stand alone.',
        // Both cards must be inspected before advancing (not a single “correct” tap).
        require_all: true
      },
      {
        type: 'formula',
        ui: 'snap_punctuate',
        headline: 'Snap & Punctuate',
        prompt: 'Toggle the order. Watch when the comma appears.',
        block_d: 'Because I was tired',
        block_i: 'I went to bed early',
        layouts: [
          {
            id: 'dep_first',
            label: 'Dependent first',
            note: 'Dependent starts the sentence? Needs a comma separator!',
            highlight_comma: true
          },
          {
            id: 'indep_first',
            label: 'Main clause first',
            note: 'Main clause starts? No comma needed before because!',
            highlight_comma: false
          }
        ],
        cta: 'I see the rule!'
      },
      {
        type: 'lab',
        headline: 'Fix the Fragment Trap',
        challenges: [
          {
            ui: 'slot_chip',
            prompt: 'Choose how to complete this fragment:',
            fragment_badge: 'Fragment',
            problem: 'Although the rain stopped.',
            full_line: true,
            chips: [
              {
                label: 'Although the rain stopped, we stayed inside.',
                correct: true
              },
              {
                label: 'Although the rain stopped; we stayed inside.',
                correct: false
              },
              {
                label: 'Although the rain stopped and we stayed inside.',
                correct: false
              }
            ]
          },
          {
            ui: 'slot_chip',
            prompt: 'Merge these two sentences cleanly:',
            problem: 'We won the game. Because everyone practiced hard.',
            full_line: true,
            chips: [
              {
                label: 'We won the game because everyone practiced hard.',
                correct: true
              },
              {
                label: 'We won the game, because everyone practiced hard.',
                correct: false
              },
              {
                label: 'Because we won the game everyone practiced hard.',
                correct: false
              }
            ]
          }
        ],
        mastery_cta: meta.mastery_cta
      }
    ]
  });
}

/* ─── 3) CLAUSE_JOINER ─────────────────────────────────────────── */

function planClauseJoiner(card) {
  const meta = baseMeta(card, 'CLAUSE_JOINER');
  const bad = clean(card.bad_example) || 'The sun set, the stars appeared.';
  const pair = splitIndependentPair(bad) || {
    left: 'The sun set',
    right: 'the stars appeared.',
    joiner: ','
  };
  const formula = meta.formula_line || '.  /  ;  /  , FANBOYS';

  return Object.assign({}, meta, {
    formula_line: formula,
    hint_card: {
      headline: '3 repair tools',
      blocks: [
        { text: 'Period', tone: 'emerald', symbol: '.' },
        { text: 'Semicolon', tone: 'indigo', symbol: ';' },
        { text: 'Comma + FANBOYS', tone: 'amber', symbol: ', and' }
      ],
      blurb: clean(card.explain) || 'Never glue two full sentences with a bare comma.'
    },
    steps: [
      {
        type: 'discover',
        ui: 'crash',
        headline: 'Two ideas crashed!',
        prompt: 'Tap what caused the crash.',
        left: pair.left,
        crash: pair.joiner || ',',
        right: pair.right,
        choices: [
          { label: 'Bare comma between two full sentences', correct: true },
          { label: 'Missing capital letter', correct: false },
          { label: 'Wrong verb tense', correct: false }
        ],
        reveal_after: clean(card.why_bad) || 'Two independent clauses need a real joiner — not a bare comma.'
      },
      {
        type: 'formula',
        ui: 'tools',
        headline: 'Pick your repair tool',
        tools: [
          { tone: 'green', title: 'Period', symbol: '.', blurb: 'Split into 2 sentences' },
          { tone: 'blue', title: 'Semicolon', symbol: ';', blurb: 'Glue closely related thoughts' },
          { tone: 'amber', title: 'Comma + FANBOYS', symbol: ', and / , but / , so', blurb: 'Join with a conjunction' }
        ],
        cta: 'Got the tools!'
      },
      {
        type: 'lab',
        headline: 'Connector Lab',
        challenges: [
          {
            ui: 'slot_chip',
            prompt: 'Bridge with a semicolon:',
            before: pair.left,
            after: pair.right,
            chips: [
              { label: ',', correct: false },
              { label: ';', correct: true },
              { label: '(nothing)', correct: false }
            ]
          },
          {
            ui: 'slot_chip',
            prompt: 'Bridge with FANBOYS:',
            before: 'I was tired',
            after: 'I finished my homework.',
            chips: [
              { label: ', but', correct: true },
              { label: ',', correct: false },
              { label: 'so', correct: false }
            ]
          }
        ],
        mastery_cta: meta.mastery_cta
      }
    ]
  });
}

/* ─── 4) TENSE_TIMELINE ────────────────────────────────────────── */

function planTenseTimeline(card) {
  const meta = baseMeta(card, 'TENSE_TIMELINE');
  const formula = meta.formula_line || 'Keep tense matched on the timeline';
  const bad = clean(card.bad_example) || 'Yesterday she walks to school.';

  return Object.assign({}, meta, {
    formula_line: formula,
    hint_card: {
      headline: 'Timeline rule',
      blocks: [
        { text: 'Time marker', tone: 'amber', symbol: '🕒' },
        { text: 'Matching verb', tone: 'indigo', symbol: '🏃' }
      ],
      blurb: clean(card.explain) || 'Time words and verb forms must agree.'
    },
    steps: [
      {
        type: 'discover',
        ui: 'timeline',
        headline: 'Spot the time clash',
        prompt: 'Tap the verb that fights the timeline.',
        timeline: {
          marker: /yesterday|ago|last|then/i.test(bad) ? 'Past 🕒' : (/tomorrow|will|next/i.test(bad) ? 'Future 🕒' : 'Same time 🕒'),
          sentence: bad
        },
        tokens: (function () {
          var toks = tokenize(bad);
          var marked = toks.map(function (t, i, arr) {
            var clash = /^(walks|goes|is|are|eats|runs|sings|says|comes)$/i.test(t) ||
              (i >= 1 && /^(walk|go|eat|run|sing)s$/i.test(t));
            return { text: t, correct: !!clash };
          });
          if (!marked.some(function (t) { return t.correct; }) && marked.length) {
            // Fallback: mark a mid content word so the step is always completable.
            var mid = Math.min(Math.max(1, Math.floor(marked.length / 2)), marked.length - 1);
            marked[mid].correct = true;
          }
          return marked;
        })(),
        reveal_after: clean(card.why_bad) || 'That verb doesn’t match the time marker.'
      },
      {
        type: 'formula',
        ui: 'blocks',
        headline: 'Timeline formula',
        equation: formula,
        blocks: [
          { text: 'Time cue', tone: 'amber', emoji: '🕒' },
          { text: '➔', tone: 'mute' },
          { text: 'Matching tense', tone: 'indigo', emoji: '🏁' }
        ],
        cta: 'Got the timeline!'
      },
      {
        type: 'lab',
        headline: 'Timeline Lab',
        challenges: labFromCard(card, [
          { label: 'walked', correct: true },
          { label: 'walks', correct: false },
          { label: 'walking', correct: false }
        ]),
        mastery_cta: meta.mastery_cta
      }
    ]
  });
}

/* ─── 5) SAT_MODIFIER_STRIKE ───────────────────────────────────── */

function planSatModifierStrike(card) {
  const meta = baseMeta(card, 'SAT_MODIFIER_STRIKE');
  const formula = meta.formula_line || '[ Modifier, ] ➔ [ Real subject next ]';
  const bad = clean(card.bad_example) || 'Walking to school, the rain started.';
  const good = clean(card.good_example) || 'Walking to school, I got wet.';

  // Split introductory modifier roughly at first comma
  let modifier = bad;
  let rest = '';
  const comma = bad.indexOf(',');
  if (comma > 0) {
    modifier = clean(bad.slice(0, comma));
    rest = clean(bad.slice(comma + 1));
  }

  return Object.assign({}, meta, {
    formula_line: formula,
    hint_card: {
      headline: 'Subject must follow the opener',
      blocks: [
        { text: 'Modifier…', tone: 'amber', symbol: '↗' },
        { text: 'REAL subject', tone: 'emerald', symbol: '👤' }
      ],
      blurb: clean(card.explain) || 'The opener’s actor must be the subject that follows.'
    },
    steps: [
      {
        type: 'discover',
        ui: 'modifier_ask',
        headline: 'Who is actually doing this action?',
        prompt: 'The opener claims someone is acting — tap the real actor.',
        modifier: modifier,
        rest: rest,
        choices: [
          { label: 'The subject right after the comma', correct: true },
          { label: 'Any noun later in the sentence', correct: false },
          { label: 'The verb alone', correct: false }
        ],
        reveal_after: clean(card.why_bad) || 'The word after the comma must be who/what the opener describes.'
      },
      {
        type: 'formula',
        ui: 'blocks',
        headline: 'Modifier → subject',
        equation: formula,
        blocks: [
          { text: 'Modifier clause,', tone: 'amber', emoji: '↗' },
          { text: '➔', tone: 'mute' },
          { text: 'Real subject next', tone: 'emerald', emoji: '👤' }
        ],
        cta: 'Got the subject rule!'
      },
      {
        type: 'lab',
        headline: 'Re-alignment Lab',
        challenges: [
          {
            ui: 'slot_chip',
            prompt: 'Which sentence is clear?',
            before: '',
            after: '',
            full_line: true,
            chips: [
              { label: good || 'Walking to school, I got wet.', correct: true },
              { label: bad || 'Walking to school, the rain started.', correct: false }
            ]
          },
          labFromCard(card, [
            { label: good.split(/\s+/).slice(0, 4).join(' ') || 'I got wet', correct: true },
            { label: 'the rain started', correct: false }
          ])[0]
        ].filter(Boolean),
        mastery_cta: meta.mastery_cta
      }
    ]
  });
}

/* ─── Public API ───────────────────────────────────────────────── */

const ENGINES = {
  WORD_TAGGER: planWordTagger,
  PARALLEL_SCALE: planParallelScale,
  DEPENDENT_FRAGMENT: planDependentFragment,
  CLAUSE_JOINER: planClauseJoiner,
  TENSE_TIMELINE: planTenseTimeline,
  SAT_MODIFIER_STRIKE: planSatModifierStrike
};

function buildStepperPlan(card, nodeId, opts) {
  const c = Object.assign({}, card && typeof card === 'object' ? card : {});
  if (opts && opts.domain_code && !c.domain_code) c.domain_code = opts.domain_code;
  if (opts && opts.domain && !c.domain) c.domain = opts.domain;

  // Allow fully curated plans to pass through when they already use a known mode.
  if (c.stepper && Array.isArray(c.stepper.steps) && c.stepper.steps.length >= 3 && c.stepper.mode && ENGINES[c.stepper.mode]) {
    return c.stepper;
  }

  const mode = resolveMode(c, nodeId);
  const engine = ENGINES[mode] || planClauseJoiner;
  return engine(c);
}

module.exports = {
  buildStepperPlan,
  resolveMode,
  ENGINES,
  splitIndependentPair,
  domainFrom
};
