/**
 * Master spiral curriculum matrix loader (data/curriculum_matrix.json).
 */
const fs = require('fs');
const path = require('path');

const MATRIX_PATH = path.join(__dirname, '..', 'data', 'curriculum_matrix.json');
// Teaching copy lives in a sidecar so `build-curriculum-matrix.py` can regenerate
// the structural matrix without discarding hand/AI-authored explanations.
const EXPLAIN_PATH = path.join(__dirname, '..', 'data', 'curriculum_explanations.json');

let _cache = null;
let _explainCache = null;

function loadMatrix() {
  if (_cache) return _cache;
  const raw = fs.readFileSync(MATRIX_PATH, 'utf8');
  _cache = JSON.parse(raw);
  return _cache;
}

function loadExplanations() {
  if (_explainCache) return _explainCache;
  try {
    const raw = fs.readFileSync(EXPLAIN_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    _explainCache = (parsed && parsed.nodes) || parsed || {};
  } catch (_) {
    _explainCache = {};
  }
  return _explainCache;
}

function explanationFor(nodeId) {
  const all = loadExplanations();
  const e = all[String(nodeId || '')];
  return e && typeof e === 'object' ? e : null;
}

function reloadMatrix() {
  _cache = null;
  _explainCache = null;
  return loadMatrix();
}

function listNodes(filter) {
  const matrix = loadMatrix();
  let nodes = matrix.nodes || [];
  if (!filter) return nodes.slice();
  return nodes.filter(function (n) {
    if (filter.gradeLevel != null && Number(n.grade_level) !== Number(filter.gradeLevel)) {
      return false;
    }
    if (filter.domain && n.domain !== filter.domain && n.domain_code !== filter.domain) {
      return false;
    }
    if (filter.spiralStage && n.spiral_stage !== filter.spiralStage) return false;
    if (filter.nodeId && n.node_id !== filter.nodeId) return false;
    return true;
  });
}

function getNode(nodeId) {
  const id = String(nodeId || '');
  if (!id) return null;
  return listNodes().find(function (n) {
    return n.node_id === id;
  }) || null;
}

function nodesForGrade(gradeLevel) {
  return listNodes({ gradeLevel: gradeLevel });
}

function conceptCardFromNode(node) {
  if (!node || !node.concept_card) return null;
  const c = node.concept_card;
  const warmup = c.warmup && typeof c.warmup === 'object' ? c.warmup : {};
  const options = Array.isArray(warmup.options)
    ? warmup.options.slice()
    : [warmup.option_a, warmup.option_b].filter(Boolean);
  const correct = String(warmup.correct_answer || '').trim();
  const wrongOpt = options.find(function (o) {
    return String(o || '').trim().toLowerCase() !== correct.toLowerCase();
  }) || options[0] || '';
  const rightOpt = correct || options[1] || options[0] || '';
  const formula = c.formula || c.rule_formula || '';
  const keyword = c.target_keyword || c.keyword || node.topic_name || 'TOPIC';

  // Builder must match THIS node (never a generic clause puppy).
  const builder = c.builder && typeof c.builder === 'object'
    ? c.builder
    : {
      prompt: warmup.prompt || warmup.question || ('Pick the right piece for: ' + formula),
      stem_tail: formula ? ('→ ' + formula) : '',
      wrong: {
        label: '❌ ' + String(wrongOpt || 'Wrong form').trim(),
        hint: 'Oops — check the formula again!'
      },
      right: {
        label: '⭕ ' + String(rightOpt || 'Right form').trim(),
        text: String(rightOpt || '').trim()
      },
      success: '🎉 Yes! That matches “' + (formula || keyword) + '”.'
    };

  const ex = explanationFor(node.node_id) || {};
  const kidTitle = String(ex.kid_title || '').trim() || String(c.nickname || '').trim() ||
    String(node.topic_name || 'Grammar').trim();

  return {
    keyword: keyword,
    target_keyword: keyword,
    nickname: kidTitle,
    kid_title: kidTitle,
    catchy_title: c.catchy_title || ('⚡ ' + (node.topic_name || 'Grammar')),
    rule_formula: String(ex.formula || '').trim() || formula,
    formula: String(ex.formula || '').trim() || formula,
    explain: String(ex.explain || '').trim(),
    why_bad: String(ex.why_bad || '').trim(),
    bad_label: c.bad_label || 'Not this',
    bad_example: c.bad_example || '',
    good_label: c.good_label || 'Do this',
    good_example: c.good_example || '',
    highlight_terms: Array.isArray(c.highlight_terms) ? c.highlight_terms : [],
    who_terms: Array.isArray(c.who_terms) ? c.who_terms : [],
    action_terms: Array.isArray(c.action_terms) ? c.action_terms : [],
    warmup: {
      question: warmup.prompt || warmup.question || 'Pick the correct sentence:',
      prompt: warmup.prompt || warmup.question || 'Pick the correct sentence:',
      options: options,
      option_a: warmup.option_a || options[0] || '',
      option_b: warmup.option_b || options[1] || '',
      correct_answer: correct
    },
    tts_text: String(ex.explain || '').trim() || c.tts_text || ('Remember the rule: ' + formula),
    builder: builder,
    node_id: node.node_id,
    domain: node.domain,
    domain_code: node.domain_code || null,
    topic_name: node.topic_name,
    sub_topic: node.sub_topic,
    spiral_stage: node.spiral_stage
  };
}

function typesForStage(stage) {
  const s = String(stage || '').toUpperCase();
  if (s === 'INTRO') return ['WORD_CATEGORY_TOUCH', 'CAPITAL_PUNCTUATION_OX', 'GRAMMAR_OX'];
  if (s === 'APP') return ['SPOT_THE_ERROR', 'SENTENCE_BUILDING_EASY', 'BLANK_CHOICE_MID'];
  if (s === 'EXP') {
    return ['CLAUSE_LINK_DRAG', 'ERROR_CORRECTION_TEXT', 'PARALLEL_INVERSION_CHOICE', 'SPOT_THE_ERROR'];
  }
  return ['PASSAGE_BASED_EDITING', 'SYNTAX_RESTRUCTURING', 'BLANK_CHOICE_MID'];
}

function sessionMixForStage(stage) {
  const s = String(stage || '').toUpperCase();
  if (s === 'INTRO') return { OX: 5, SPOT: 5, BUILD: 0, MCQ: 0 };
  if (s === 'APP') return { OX: 0, SPOT: 4, BUILD: 3, MCQ: 3 };
  if (s === 'EXP') return { OX: 0, SPOT: 3, BUILD: 4, MCQ: 3 };
  return { OX: 0, SPOT: 0, BUILD: 4, MCQ: 6 };
}

module.exports = {
  MATRIX_PATH,
  EXPLAIN_PATH,
  loadExplanations,
  loadMatrix,
  reloadMatrix,
  listNodes,
  getNode,
  nodesForGrade,
  conceptCardFromNode,
  typesForStage,
  sessionMixForStage
};
