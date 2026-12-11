'use strict';

/**
 * Pedagogical figure review. Arithmetic checks stay in mathVisuals.
 * Claude then judges each picture against three rules: it is necessary
 * for understanding, it is the diagram commercial textbooks use, and it
 * sits where that diagram belongs. A picture that fails is removed.
 * On an explanation, it can be replaced with the chapter's standard drawing.
 */

const visuals = require('./mathVisuals');
const { isGeometryChapter } = require('./mathFigures');

const STANDARDS = {
  'pa-c02': 'A shaded fraction bar or circle shows the parts of one whole, an equivalent fraction, or a few more shaded parts. Multiplication and division of fractions stay in words.',
  'pa-c03': 'A tenths number line shows order, a comparison, a distance, or addition and subtraction as a jump of tenths. Multiplying and dividing decimals stay in words.',
  'pa-c04': 'Counted groups show "for every". A double number line shows an equivalent ratio, with paired amounts on the same vertical line. Times-boxes, a table that reprints the equation, and groups used for a unit-rate calculation are not the diagram.',
  'pa-c05': 'A quarter, half, or three-quarter pie is cut into equal parts by radii, and only when the student must count the shaded share. A smooth wedge is not the diagram. A pie beside "what is 75% of 120" restates the percent and is not the diagram. A double number line shows a proportion. Percent change, on the explanation only, is one bar with the change attached. Any other pie, times-boxes, and change bars on a problem are not the diagram.',
  'pa-c06': 'A number line shows absolute value as the distance from 0, which integer is greater, the distance between two points, or addition and subtraction as a jump. The line must be the pair the words discuss, and 0 stays visible for a comparison. Multiplication and division stay in words.',
  'pa-c11': 'The coordinate plane shows a plotted point or a horizontal or vertical distance. A point whose coordinates are already written in the prompt needs no plane.',
  'a1-c06': 'Same percent and proportion diagrams as pre-algebra: a benchmark pie cut into equal parts only when the student must count the shade, a double number line, and a change bar only on the explanation. A smooth wedge, and a pie that repeats a percent already written in the problem, are not the diagram.',
  'a1-c08': 'The graph shows rise and run between two points. The slope formula with both points already written needs no graph.',
  'a1-c09': 'The line shows the slope or the y-intercept. Evaluating y at a given x needs no graph.',
  geometry: 'The figure is the diagram of the object in the problem: a point, a translation, a distance, angles, a triangle, a polygon, an area, a circle, a prism, or a scale drawing. The words teach from that diagram.'
};

const GEOMETRY_KINDS = ['point', 'translate', 'distance', 'angles', 'triangle', 'polygon', 'area', 'circle', 'prism', 'scale'];

function standardText(chapter) {
  if (isGeometryChapter(chapter)) return STANDARDS.geometry;
  return STANDARDS[chapter && chapter.id] || 'This chapter has no teaching figure. A picture here is decoration.';
}

function allowedKinds(chapter) {
  if (isGeometryChapter(chapter)) return GEOMETRY_KINDS.slice();
  const row = visuals.need(chapter) === 'teach' ? chapter : null;
  if (!row) return [];
  const fromLessons = visuals.lessonFigures(chapter, 'en').map((figure) => figure.kind);
  return Array.from(new Set(fromLessons));
}

function describe(figure) {
  if (!figure) return '';
  if (figure.kind === 'numberline') {
    if (figure.jump) return 'number line, jump from ' + figure.jump.from + ' by ' + figure.jump.by + ' × ' + figure.jump.times;
    const window = ' from ' + figure.min + ' to ' + figure.max;
    return 'number line' + window + ', points ' + (figure.points || []).join(' and ');
  }
  if (figure.kind === 'proportion') return 'double number line, ' + figure.a + ' lines up with ' + figure.b + ', and ' + figure.c + ' lines up with ' + figure.d;
  if (figure.kind === 'ratio') return 'counted groups (left to right): ' + figure.left + ' ' + (figure.leftShape || 'marks') + ' for every ' + figure.right + ' ' + (figure.rightShape || 'marks') + (figure.copies > 1 ? ', ' + figure.copies + ' copies' : '');
  if (figure.kind === 'pie') {
    const slices = figure.percent === 50 ? '2 equal parts, 1 shaded' : (figure.percent === 75 ? '4 equal parts, 3 shaded' : '4 equal parts, 1 shaded');
    return 'pie of ' + figure.percent + ' percent, cut into ' + slices + ' by radii. The drawing does not print the percent and does not label the whole amount';
  }
  if (figure.kind === 'change') return 'two bars, ' + figure.whole + ' ' + figure.direction + ' by ' + figure.percent + ' percent';
  if (figure.kind === 'fraction') return 'shaded fraction, ' + figure.shaded + ' of ' + figure.parts + (figure.also ? ', also ' + figure.also : '');
  if (figure.kind === 'plane') return 'coordinate plane, (' + figure.x + ', ' + figure.y + ')' + (figure.x2 != null ? ' and (' + figure.x2 + ', ' + figure.y2 + ')' : '');
  if (figure.kind === 'slope') return 'slope graph from (' + figure.x1 + ', ' + figure.y1 + ') to (' + figure.x2 + ', ' + figure.y2 + ')';
  if (figure.kind === 'line') return 'line of slope ' + figure.m + ' and y-intercept ' + figure.b;
  return figure.kind + (figure.find ? ' ' + figure.find : '') + (figure.shape ? ' ' + figure.shape : '');
}

function clip(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 420);
}

function collect(part, chapter) {
  const geometry = isGeometryChapter(chapter);
  const visual = visuals.need(chapter) === 'teach';
  if (!geometry && !visual) return [];
  const items = [];
  (part.lessonFigures || []).forEach((figure, index) => {
    items.push({ id: 'lesson-' + index, place: 'lesson', index: index, text: figure && figure.caption || '', figure: figure });
  });
  (part.concepts || []).forEach((concept, index) => {
    items.push({
      id: 'concept-' + index,
      place: 'concept',
      index: index,
      text: (concept.title || '') + '. ' + (concept.body || ''),
      figure: concept.figure || null
    });
  });
  (part.examples || []).forEach((example, index) => {
    items.push({
      id: 'example-' + index,
      place: 'example',
      index: index,
      text: example.prompt || '',
      figure: example.figure || null
    });
  });
  (part.questions || []).forEach((question, index) => {
    if (!geometry && !question.figure) return;
    items.push({
      id: 'question-' + index,
      place: 'question',
      index: index,
      section: question.section || '',
      text: question.prompt || '',
      figure: question.figure || null
    });
  });
  return items;
}

function editorPrompt(chapter, items, language) {
  const kinds = allowedKinds(chapter);
  const lines = [
    'You are the figure editor for a secondary math workbook.',
    'Judge every item. A figure stays only when all three are true.',
    'Necessary: seeing the picture is how the student understands this idea. A picture that restates the sentence is not necessary. A pie that repeats a percent already written in the problem, such as 75% of 120, is not necessary. A percent pie is necessary only when radii cut the circle into equal parts the student can count. A smooth wedge is not necessary.',
    'Textbook method: the picture is the diagram commercial textbooks use for this idea. ' + standardText(chapter),
    'Allowed drawings in this chapter: ' + (kinds.length ? kinds.join(', ') : 'none') + '. If the right textbook method is not in that list, drop the figure. Do not invent a drawing.',
    'Placement: the explanation and an early problem may carry a figure. A harder problem keeps one only when the picture itself is the question. A calculation the words already carry has no figure.',
    'Do not leave a figure beside an explanation that does not teach from that figure. Replace it with an allowed drawing, or drop it.',
    isGeometryChapter(chapter)
      ? 'Geometry: every example and question needs the diagram of the shape in the words. If the diagram is a different shape, action is drop-item.'
      : 'On a problem, use keep or drop only. Do not replace a problem figure with a different picture. Worked examples and guided practice were written from their figure, so keep those figures.',
    'Return one JSON object and include every id once: {"items":[{"id":"","action":"keep","kind":"","reason":""}]}.',
    'action is keep, drop, replace, or drop-item. kind is required for replace and must be one allowed drawing.',
    'reason is one short sentence in ' + (language === 'ko' ? 'Korean' : 'English') + '.',
    'Items: ' + JSON.stringify(items.map((item) => ({
      id: item.id,
      place: item.place,
      section: item.section || '',
      text: clip(item.text),
      figure: item.figure ? {
        kind: item.figure.kind,
        ask: item.figure.ask || '',
        drawing: describe(item.figure),
        caption: clip(item.figure.caption || '')
      } : null
    })))
  ];
  return lines.join('\n');
}

function decisionsOf(parsed) {
  const rows = parsed && (parsed.items || parsed.decisions);
  const out = {};
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    if (!row || typeof row !== 'object') return;
    const id = String(row.id || '');
    const action = String(row.action || '').toLowerCase();
    if (!id || ['keep', 'drop', 'replace', 'drop-item'].indexOf(action) < 0) return;
    out[id] = {
      action: action,
      kind: String(row.kind || '').toLowerCase(),
      reason: clip(row.reason)
    };
  });
  return out;
}

function standardFigure(chapter, language, kind) {
  if (!kind || allowedKinds(chapter).indexOf(kind) < 0) return null;
  return visuals.lessonFigures(chapter, language).find((figure) => figure.kind === kind) || null;
}

function labelOf(part, item) {
  if (item.place === 'concept') return (part.concepts[item.index] && part.concepts[item.index].title) || '개념';
  if (item.place === 'lesson') return '설명 그림';
  if (item.place === 'example') return '예제';
  return '문항';
}

function warningFor(action, label) {
  if (action === 'replace') return '그림 검수: ' + label + ' 그림을 시중 교재의 설명 방식으로 바꿨습니다.';
  if (action === 'drop-item') return '그림 검수: ' + label + '을 뺐습니다. 그림이 그 문제의 도형이 아닙니다.';
  if (action === 'missing') return '그림 검수: ' + label + '에는 그림이 필요하지만, 그 문제에 맞는 그림으로 바꿀 수 없어 글을 남겼습니다.';
  return '그림 검수: ' + label + ' 그림을 뺐습니다. 이해에 필요하지 않거나 설명 방식이 아닙니다.';
}

function applyDecisions(part, chapter, language, items, decisions) {
  const warnings = [];
  const dropLessons = new Set();
  const dropExamples = new Set();
  const dropQuestions = new Set();
  const allowed = new Set(allowedKinds(chapter));
  const geometry = isGeometryChapter(chapter);

  function forget(item) {
    if (item.place === 'lesson') dropLessons.add(item.index);
    else if (item.place === 'concept' && part.concepts[item.index]) part.concepts[item.index].figure = null;
    else if (item.place === 'example') {
      const example = part.examples[item.index];
      if (!example) return;
      if (geometry || !visuals.standsAlone(example)) dropExamples.add(item.index);
      else example.figure = null;
    } else if (item.place === 'question') {
      const question = part.questions[item.index];
      if (!question) return;
      if (geometry || !visuals.standsAlone(question)) dropQuestions.add(item.index);
      else question.figure = null;
    }
  }

  items.forEach((item) => {
    if (!geometry && item.figure && item.place !== 'lesson' && visuals.pieRestates(item.figure, item.text || '')) {
      forget(item);
      warnings.push(warningFor('drop', labelOf(part, item)));
      return;
    }
    const locked = !geometry && item.figure && (item.place === 'example' || (item.place === 'question' && item.section === 'guided'));
    if (locked) return;
    const decision = decisions[item.id];
    if (!decision || decision.action === 'keep') {
      if (decision && decision.action === 'keep' && item.figure && !geometry && !allowed.has(item.figure.kind)) {
        forget(item);
        warnings.push(warningFor('drop', labelOf(part, item)));
      }
      return;
    }
    if (decision.action === 'replace') {
      if (item.place !== 'concept' && item.place !== 'lesson') {
        if (item.figure) forget(item);
        warnings.push(warningFor(item.figure ? 'drop' : 'missing', labelOf(part, item)));
        return;
      }
      if (item.figure && item.figure.kind === decision.kind) {
        forget(item);
        warnings.push(warningFor('drop', labelOf(part, item)));
        return;
      }
      const next = standardFigure(chapter, language, decision.kind);
      if (!next) {
        forget(item);
        warnings.push(warningFor('drop', labelOf(part, item)));
        return;
      }
      if (item.place === 'concept' && part.concepts[item.index]) part.concepts[item.index].figure = next;
      if (item.place === 'lesson' && part.lessonFigures) part.lessonFigures[item.index] = next;
      warnings.push(warningFor('replace', labelOf(part, item)));
      return;
    }
    if (decision.action === 'drop-item' && geometry && (item.place === 'example' || item.place === 'question')) {
      forget(item);
      warnings.push(warningFor('drop-item', labelOf(part, item)));
      return;
    }
    if (!item.figure && (decision.action === 'drop' || decision.action === 'drop-item')) return;
    forget(item);
    warnings.push(warningFor(decision.action === 'drop-item' ? 'drop-item' : 'drop', labelOf(part, item)));
  });

  if (part.lessonFigures) part.lessonFigures = part.lessonFigures.filter((_, index) => !dropLessons.has(index));
  if (part.examples) part.examples = part.examples.filter((_, index) => !dropExamples.has(index));
  if (part.questions) part.questions = part.questions.filter((_, index) => !dropQuestions.has(index));
  return warnings.slice(0, 8);
}

async function reviewPart(part, chapter, language, ask) {
  const items = collect(part, chapter);
  if (!items.length || typeof ask !== 'function') return [];
  const decisions = {};
  try {
    for (let i = 0; i < items.length; i += 16) {
      const parsed = await ask(editorPrompt(chapter, items.slice(i, i + 16), language), 4000);
      Object.assign(decisions, decisionsOf(parsed));
    }
  } catch (e) {
    return ['그림 검수를 끝내지 못했습니다. 산술 검산만 적용되어 있습니다.'];
  }
  return applyDecisions(part, chapter, language === 'ko' ? 'ko' : 'en', items, decisions);
}

module.exports = {
  standardText,
  allowedKinds,
  describe,
  collect,
  editorPrompt,
  decisionsOf,
  applyDecisions,
  reviewPart
};
