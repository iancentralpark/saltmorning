'use strict';

/**
 * Teaching figures for chapters where a picture carries the idea.
 * The model returns a small spec. This file checks that the spec
 * is the question the student is answering, then draws the SVG.
 * A picture is kept in the chapters where seeing it is how the idea
 * is learned. Worked examples and guided practice each carry that
 * picture. Later practice is written in words. Symbolic chapters
 * are left alone.
 */

const { parseAnswer } = require('./mathVerify');
const ratio = require('./mathRatio');

const POLICY = {
  'pa-c01': { need: 'teach', kinds: ['array', 'numberline'] },
  'pa-c02': { need: 'teach', kinds: ['fraction'] },
  'pa-c03': { need: 'teach', kinds: ['numberline'] },
  'pa-c04': { need: 'teach', kinds: ['ratio', 'proportion'] },
  'pa-c05': { need: 'teach', kinds: ['pie', 'proportion', 'change'] },
  'pa-c06': { need: 'teach', kinds: ['numberline'] },
  'pa-c11': { need: 'teach', kinds: ['plane'] },
  'a1-c06': { need: 'teach', kinds: ['pie', 'proportion', 'change'] },
  'a1-c08': { need: 'teach', kinds: ['slope'] },
  'a1-c09': { need: 'teach', kinds: ['line'] }
};

const ASKS = {
  'pa-c01': { array: ['product', 'show'], numberline: ['land', 'show'] },
  'pa-c02': { fraction: ['value', 'sum', 'show'] },
  'pa-c03': { numberline: ['read', 'greater', 'distance', 'land', 'step', 'show'] },
  'pa-c04': { ratio: ['left', 'right', 'show'], proportion: ['show'] },
  'pa-c05': {
    pie: ['part', 'percent', 'whole', 'show'],
    proportion: ['show'],
    change: ['show']
  },
  'pa-c06': { numberline: ['absolute', 'distance', 'greater', 'land', 'step', 'show'] },
  'pa-c11': { plane: ['point', 'distance', 'show'] },
  'a1-c06': {
    pie: ['part', 'percent', 'whole', 'show'],
    proportion: ['show'],
    change: ['show']
  },
  'a1-c08': { slope: ['slope', 'y', 'show'] },
  'a1-c09': { line: ['slope', 'intercept', 'show'] }
};

const SCHEMA = {
  array: 'Equal groups: {"kind":"array","rows":3,"cols":4,"ask":"product"}. rows is 2 to 5 and cols is 2 to 8. The answer is the product. The prompt may name the rows and the columns, and it must not state the product.',
  numberline: 'Number line: {"kind":"numberline","min":-6,"max":6,"points":[-4],"ask":"absolute"} or ask "read" for that point. Two points use ask "distance" or "greater". A jump uses {"kind":"numberline","min":-8,"max":8,"jump":{"from":-2,"by":3,"times":2},"ask":"land"}. Equal jumps of unknown size use {"jump":{"from":0,"to":-6,"times":3},"ask":"step"}. On the decimals chapter only, set "step":0.1 and use tenths.',
  pie: 'A pie is only 25%, 50%, or 75%. The circle is cut into 4 equal parts for 25% and 75%, and into 2 equal parts for 50%, with a radius at every cut. A smooth wedge is not a pie. On a problem, ask "percent" only when the student must count those equal parts, and use each of 25, 50, and 75 at most once: {"kind":"pie","percent":25,"part":25,"whole":100,"ask":"percent"}. Fill any further items with ask "part" and a different whole, such as {"kind":"pie","percent":50,"whole":64,"ask":"part"}. Do not draw a pie for a problem that already states the percent.',
  proportion: 'Lesson picture only, never on a problem. Draw a double number line, not boxes: {"kind":"proportion","a":2,"b":3,"c":4,"ask":"show","caption":"2 lines up with 3, and 4 lines up with 6."}. A proportion problem is the equation, with no figure.',
  ratio: 'Ratio groups, only to show "for every": {"kind":"ratio","leftShape":"star","rightShape":"moon","left":2,"right":3,"copies":4,"ask":"left"} or ask "right". Choose two different shapes from ' + ratio.keys.join(', ') + '. Counts are 1 to 12 per side; copies is 2 to 6 for problems. Keep this order for every equivalent ratio. Do not use groups for a unit rate.',
  change: 'Lesson picture only, never on a problem: {"kind":"change","whole":80,"percent":25,"direction":"up","ask":"show","caption":"The bar grows by one quarter."}.',
  fraction: 'Fraction model: {"kind":"fraction","parts":8,"shaded":3,"ask":"value"} or {"kind":"fraction","parts":8,"shaded":3,"extra":2,"ask":"sum"}. parts is 2 to 12. The answer is a simplified fraction such as 3/8 or 5/8.',
  plane: 'Coordinate plane: {"kind":"plane","x":2,"y":-3,"ask":"point"} with answer "2, -3". Distance: {"kind":"plane","x":2,"y":1,"x2":2,"y2":5,"ask":"distance"} and the points share x or y. Coordinates are integers from -8 to 8.',
  slope: 'Slope graph: {"kind":"slope","x1":1,"y1":1,"x2":4,"y2":3,"ask":"slope"}. Missing y: {"kind":"slope","x1":0,"y1":1,"x2":2,"rise":3,"run":1,"ask":"y"}. x1 and x2 differ, and every coordinate stays from -8 to 8.',
  line: 'Line graph for reading the slope or the y-intercept from the drawing: {"kind":"line","m":2,"b":-1,"ask":"slope"} or ask "intercept". Do not draw the line to evaluate y at a given x.'
};

const BRIEFS = {
  'pa-c01': 'Whole numbers. Use an array when the student should see equal groups or a product. Use a number-line jump for addition or subtraction. Order of operations, exponents, and estimation stay in later practice, without a picture.',
  'pa-c02': 'Fractions. Use the shaded model when the student should see the parts: the shaded fraction, an equivalent fraction, or a few more shaded parts. Multiplying and dividing fractions stay in later practice, without a picture.',
  'pa-c03': 'Decimals. Every worked example and guided item is a tenths number line with step 0.1. Read one point, compare two points, find the distance between two points, or add and subtract tenths as a jump: {"kind":"numberline","min":0,"max":1,"step":0.1,"points":[0.4,0.7],"ask":"greater"} or {"kind":"numberline","min":0,"max":1,"step":0.1,"jump":{"from":0.2,"by":0.3,"times":2},"ask":"land"}. Use numbers such as 0.4, not whole numbers. Multiplying and dividing decimals stay in later practice, without a picture.',
  'pa-c04': 'Ratios. Use groups of objects when the student should see "for every". A unit-rate calculation stays in later practice, without groups. A proportion stays an equation, with no table.',
  'pa-c05': 'Percent. A problem pie is a quarter, half, or three-quarter circle cut into equal parts by radii, and only when the student must count the shaded share. A smooth wedge is not a figure. A circle that repeats a percent already written in the problem is not a figure. A proportion stays an equation. Change stays in words.',
  'pa-c06': 'Integers. Use a number line for absolute value as the distance from 0, for which integer is greater, for the distance between two points, or for addition and subtraction shown as jumps. Multiplication and division stay in later practice, without a number line.',
  'pa-c11': 'Coordinate plane. Use the plane when the student must read a plotted point or a horizontal or vertical distance from the graph. If the coordinates are already written in the prompt, omit the plane.',
  'a1-c06': 'Percent. A problem pie is a quarter, half, or three-quarter circle cut into equal parts, and only when the student must count the shaded share. A smooth wedge is not a figure. Do not draw a pie beside a percent the words already state. Write a proportion as the equation. Do not put change bars on a problem.',
  'a1-c08': 'Slope. Use the graph when the student should see rise and run. Omit the graph when the problem is only the formula with both points written out.',
  'a1-c09': 'Lines. Use the graph when the student reads the slope or the y-intercept from the line. Do not draw the line to evaluate y at a given x.'
};

function need(chapter) {
  const row = POLICY[chapter && chapter.id];
  return row ? row.need : 'none';
}

function guide(chapter) {
  const row = POLICY[chapter && chapter.id];
  if (!row) return '';
  const bits = row.kinds.map((kind) => SCHEMA[kind]).filter(Boolean);
  return [
    'Worked examples and guided practice each include a figure. The picture is the question, the way a textbook draws the model beside the example.',
    'A concept figure uses ask "show" plus a one-sentence caption. Examples and guided practice never use ask "show".',
    'The expression computes the value the figure asks for, using only numbers that appear on the figure. Do not print the answer on the figure.',
    'Every number in the prompt appears on the figure. Do not add a number the picture does not show.',
    BRIEFS[chapter.id] || '',
    bits.join(' ')
  ].filter(Boolean).join(' ');
}

function figureSlot(chapter, role) {
  if (need(chapter) === 'none') return 'off';
  if (role === 'intermediate' || role === 'advanced' || role === 'word' || role === 'mastery') return 'plain';
  if (role === 'concept' || role === 'example' || role === 'guided' || role === 'basic') return 'teach';
  return 'plain';
}

function requiresFigure(chapter, role) {
  return figureSlot(chapter, role) === 'teach' && (role === 'example' || role === 'guided');
}

function requirement(chapter, role) {
  const slot = figureSlot(chapter, role || 'example');
  if (slot === 'off') return '';
  if (slot === 'plain') {
    return 'This section has no figures. Omit the figure field. These problems use the idea in words. A harder problem does not receive a picture that the words already carry.';
  }
  if (role === 'example' || role === 'guided') {
    return [
      'Every item in this section includes a figure. There is no worked example and no guided-practice item without one.',
      'Write the item so the student needs the picture. The answer is exactly the value the figure asks for.',
      'A skill the brief keeps in words belongs in a later section, not here.',
      BRIEFS[chapter.id] || ''
    ].filter(Boolean).join(' ');
  }
  return [
    'On the concept pages and in basic practice, include a teaching figure when seeing the model is how the student understands the item.',
    'A problem in this same section has no figure when the picture would not help the student understand it.',
    BRIEFS[chapter.id] || ''
  ].filter(Boolean).join(' ');
}

function lessonFigures(chapter, language) {
  const id = chapter && chapter.id;
  const ko = language === 'ko';
  const specs = LESSONS[id] || [];
  return specs.map((spec) => {
    const raw = Object.assign({}, spec, { ask: 'show', caption: spec.kind === 'ratio' ? ratio.caption(spec, ko) : ko ? spec.ko : spec.en });
    return normalize(raw, chapter, 'concept');
  }).filter(Boolean);
}

const LESSONS = {
  'pa-c01': [
    { kind: 'array', rows: 3, cols: 4, en: '3 rows of 4 make 12.', ko: '4개씩 3줄이면 12개이다.' },
    { kind: 'numberline', min: 0, max: 10, jump: { from: 2, by: 3, times: 2 }, en: 'Start at 2 and jump +3 twice. You land on 8.', ko: '2에서 +3을 두 번 이동하면 8에 도착한다.' }
  ],
  'pa-c02': [
    { kind: 'fraction', parts: 4, shaded: 3, en: 'Three of the four equal parts are shaded, so the fraction is $3/4$.', ko: '네 칸 중 세 칸이 칠해졌으므로 분수는 $3/4$이다.' },
    { kind: 'fraction', parts: 2, shaded: 1, also: 4, en: 'The same amount can be written $1/2$ or $2/4$.', ko: '같은 양을 $1/2$ 또는 $2/4$로 쓸 수 있다.' }
  ],
  'pa-c03': [
    { kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.4, 0.7], en: '$0.4$ is to the left of $0.7$, so $0.4 < 0.7$.', ko: '$0.4$는 $0.7$보다 왼쪽이므로 $0.4 < 0.7$이다.' }
  ],
  'pa-c04': [
    { kind: 'ratio', leftShape: 'square', rightShape: 'circle', left: 2, right: 3, copies: 1 },
    { kind: 'proportion', a: 2, b: 5, c: 4, en: 'On the double number line, 2 lines up with 5 and 4 lines up with 10.', ko: '이중 수직선에서 2는 5와, 4는 10과 같은 위치에 있다.' }
  ],
  'pa-c05': [
    { kind: 'pie', percent: 25, whole: 100, en: '$25\\%$ is one quarter of the circle.', ko: '$25\\%$는 원 전체의 4분의 1이다.' },
    { kind: 'proportion', a: 2, b: 3, c: 4, en: 'On the double number line, 2 lines up with 3 and 4 lines up with 6.', ko: '이중 수직선에서 2는 3과, 4는 6과 같은 위치에 있다.' },
    { kind: 'change', whole: 80, percent: 25, direction: 'up', en: 'Increasing $80$ by $25\\%$ lands on $100$.', ko: '$80$을 $25\\%$ 늘리면 $100$이 된다.' }
  ],
  'pa-c06': [
    { kind: 'numberline', min: -5, max: 5, points: [-4, 4], en: '$|-4| = |4| = 4$. Absolute value is the distance from 0.', ko: '$|-4| = |4| = 4$. 절댓값은 0으로부터의 거리이다.' },
    { kind: 'numberline', min: -6, max: 6, jump: { from: -2, by: 5, times: 1 }, en: 'Start at $-2$ and jump $+5$. You land on $3$.', ko: '$-2$에서 $+5$만큼 이동하면 $3$에 도착한다.' }
  ],
  'pa-c11': [
    { kind: 'plane', x: 2, y: 3, en: 'The point $(2, 3)$ is 2 right and 3 up from the origin.', ko: '점 $(2, 3)$은 원점에서 오른쪽으로 2, 위로 3인 곳이다.' },
    { kind: 'plane', x: 1, y: 2, x2: 1, y2: 5, en: 'The points share an x-coordinate, so the distance is $3$.', ko: '두 점의 x좌표가 같으므로 거리는 $3$이다.' }
  ],
  'a1-c06': [
    { kind: 'pie', percent: 25, whole: 80, en: 'The shaded quarter is $25\\%$ of the whole $80$, which is $20$.', ko: '색칠된 4분의 1은 전체 $80$의 $25\\%$이므로 $20$이다.' },
    { kind: 'change', whole: 80, percent: 25, direction: 'down', en: 'Decreasing $80$ by $25\\%$ leaves $60$.', ko: '$80$을 $25\\%$ 줄이면 $60$이 남는다.' }
  ],
  'a1-c08': [
    { kind: 'slope', x1: 1, y1: 1, x2: 4, y2: 3, en: 'From $(1, 1)$ to $(4, 3)$, the rise is $2$ and the run is $3$, so the slope is $2/3$.', ko: '$(1, 1)$에서 $(4, 3)$까지 상승은 $2$, 진행은 $3$이므로 기울기는 $2/3$이다.' }
  ],
  'a1-c09': [
    { kind: 'line', m: 2, b: 1, en: 'The graph of $y = 2x + 1$ has slope $2$ and y-intercept $1$.', ko: '$y = 2x + 1$의 그래프는 기울기 $2$, y절편 $1$이다.' }
  ]
};

function normalize(raw, chapter, role, context) {
  const src = asObject(raw);
  const row = POLICY[chapter && chapter.id];
  if (!src || !row) return null;
  const kind = kindOf(src.kind || src.type);
  if (!row.kinds.includes(kind)) return null;
  const figure = kind === 'array' ? normArray(src)
    : kind === 'numberline' ? normNumberline(src, chapter)
    : kind === 'pie' ? normPie(src)
    : kind === 'proportion' ? normProportion(src)
    : kind === 'ratio' ? normRatio(src, context)
    : kind === 'change' ? normChange(src)
    : kind === 'fraction' ? normFraction(src)
    : kind === 'plane' ? normPlane(src)
    : kind === 'slope' ? normSlope(src)
    : kind === 'line' ? normLine(src)
    : null;
  if (!figure) return null;
  if (!askAllowed(chapter, figure.kind, figure.ask)) return null;
  if (role === 'concept' && figure.ask !== 'show') return null;
  if (role !== 'concept' && figure.ask === 'show') return null;
  if (figure.ask === 'show' && !figure.caption) return null;
  try {
    expectedOf(figure);
  } catch (e) {
    return null;
  }
  return figure;
}

function check(question) {
  const figure = question && question.figure;
  if (!figure || figure.ask === 'show') return { ok: false, reason: 'no_figure' };
  let expected;
  try {
    expected = expectedOf(figure);
  } catch (e) {
    return { ok: false, reason: 'figure' };
  }
  if (expected.pair) {
    const parts = pairOf(question.answer);
    if (!parts) return { ok: false, reason: 'figure_mismatch' };
    try {
      const x = parseAnswer(parts[0]);
      const y = parseAnswer(parts[1]);
      if (!same(x, expected.x) || !same(y, expected.y)) return { ok: false, reason: 'figure_mismatch' };
      return { ok: true };
    } catch (e2) {
      return { ok: false, reason: 'figure_mismatch' };
    }
  }
  try {
    const ans = parseAnswer(question.answer);
    if (!same(ans, expected.value)) return { ok: false, reason: 'figure_mismatch' };
    return { ok: true };
  } catch (e3) {
    return { ok: false, reason: 'figure_mismatch' };
  }
}

function conceptFigure(raw, chapter, body, language) {
  const f = normalize(raw, chapter, 'concept', body);
  if (!f || f.kind !== 'ratio' || !f.leftShape) return f;
  const described = ratio.inferred(f, body);
  if (described && (described.leftShape !== f.leftShape || described.rightShape !== f.rightShape)) return null;
  return { ...f, caption: ratio.caption(f, language === 'ko') };
}

function expectedOf(figure) {
  if (!figure || figure.ask === 'show') return { show: true };
  if (figure.kind === 'array') return { value: rat(figure.rows * figure.cols, 1) };
  if (figure.kind === 'numberline') return expectNumberline(figure);
  if (figure.kind === 'pie') return { value: rat(pieTarget(figure), 1) };
  if (figure.kind === 'proportion') return { value: rat(figure.d, 1) };
  if (figure.kind === 'ratio') {
    const side = figure.ask === 'left' ? figure.left : figure.right;
    return { value: rat(side * figure.copies, 1) };
  }
  if (figure.kind === 'change') return { value: rat(figure.result, 1) };
  if (figure.kind === 'fraction') {
    const num = figure.ask === 'sum' ? figure.shaded + figure.extra : figure.shaded;
    return { value: rat(num, figure.parts) };
  }
  if (figure.kind === 'plane' && figure.ask === 'point') return { pair: true, x: rat(figure.x, 1), y: rat(figure.y, 1) };
  if (figure.kind === 'plane') return { value: rat(Math.abs(figure.x2 - figure.x) + Math.abs(figure.y2 - figure.y), 1) };
  if (figure.kind === 'slope' && figure.ask === 'y') return { value: rat(figure.y2, 1) };
  if (figure.kind === 'slope') return { value: rat(figure.y2 - figure.y1, figure.x2 - figure.x1) };
  if (figure.kind === 'line' && figure.ask === 'slope') return { value: rat(figure.m, 1) };
  if (figure.kind === 'line' && figure.ask === 'intercept') return { value: rat(figure.b, 1) };
  if (figure.kind === 'line') return { value: rat(figure.y, 1) };
  throw new Error('figure');
}

function expectNumberline(figure) {
  const scale = figure.scale;
  if (figure.ask === 'absolute') return { value: rat(Math.abs(figure.points[0]), scale) };
  if (figure.ask === 'read') return { value: rat(figure.points[0], scale) };
  if (figure.ask === 'distance') return { value: rat(Math.abs(figure.points[0] - figure.points[1]), scale) };
  if (figure.ask === 'greater') return { value: rat(Math.max(figure.points[0], figure.points[1]), scale) };
  if (figure.ask === 'land') return { value: rat(figure.jump.from + figure.jump.by * figure.jump.times, scale) };
  if (figure.ask === 'step') return { value: rat(figure.jump.by, scale) };
  throw new Error('figure');
}

function pieTarget(figure) {
  if (figure.ask === 'part') return figure.part;
  if (figure.ask === 'percent') return figure.percent;
  if (figure.ask === 'whole') return figure.whole;
  throw new Error('figure');
}

function kindOf(raw) {
  const k = String(raw || '').trim().toLowerCase().replace(/[\s_-]/g, '');
  if (k === 'array' || k === 'dotarray' || k === 'equalgroups' || k === 'groups') return 'array';
  if (k === 'numberline' || k === 'absoluteline') return 'numberline';
  if (k === 'pie' || k === 'piechart' || k === 'circlegraph') return 'pie';
  if (k === 'proportion' || k === 'proportiontable') return 'proportion';
  if (k === 'ratio' || k === 'ratiogroups') return 'ratio';
  if (k === 'change' || k === 'percentchange') return 'change';
  if (k === 'fraction' || k === 'fractionbar' || k === 'fractioncircle') return 'fraction';
  if (k === 'plane' || k === 'coordinate' || k === 'coordinateplane') return 'plane';
  if (k === 'slope' || k === 'riserun') return 'slope';
  if (k === 'line' || k === 'slopeintercept') return 'line';
  return '';
}

function askAllowed(chapter, kind, ask) {
  const row = ASKS[chapter && chapter.id];
  const list = row && row[kind];
  return !!(list && list.includes(ask));
}

function normNumberline(src, chapter) {
  const ask = pickAsk(src.ask, {
    absolute: 'absolute', abs: 'absolute', absolutevalue: 'absolute',
    read: 'read', value: 'read',
    distance: 'distance', apart: 'distance',
    greater: 'greater', compare: 'greater', larger: 'greater',
    land: 'land', jump: 'land', end: 'land',
    step: 'step',
    show: 'show', illustrate: 'show'
  });
  // A figure that was already stored in tenths is normalized again when an
  // example is fitted. Its points are 4 and 7, not 0.4 and 0.7, so scaling
  // them a second time made every decimals example fail the answer check.
  const stored = Number(src.scale) === 10;
  const tenth = stored || isTenthStep(src.step) || (!src.step && src.step !== 0 && chapter && chapter.id === 'pa-c03' && hasTenthValue(src));
  if (tenth && (!chapter || chapter.id !== 'pa-c03')) return null;
  if (chapter && chapter.id === 'pa-c03' && (ask === 'land' || ask === 'step') && !tenth) return null;
  if (!tenth && src.step != null && Number(src.step) !== 1) return null;
  const scale = tenth ? 10 : 1;
  const valueScale = stored ? 1 : scale;
  const statedMin = scaled(src.min, valueScale);
  const statedMax = scaled(src.max, valueScale);
  const figure = { kind: 'numberline', min: 0, max: 0, scale: scale, ask: ask, points: [], jump: null, caption: '' };
  const jumpSrc = src.jump && typeof src.jump === 'object' ? src.jump : null;
  const wantsJump = ask === 'land' || ask === 'step' || (ask === 'show' && jumpSrc);
  let contentLo = null;
  let contentHi = null;
  if (wantsJump) {
    if (!jumpSrc) return null;
    const from = scaled(jumpSrc.from, valueScale);
    const times = jumpSrc.times == null ? 1 : takeInt(jumpSrc.times, 1, 6);
    if (from == null || times == null) return null;
    let by = null;
    if (ask === 'step' || (jumpSrc.to != null && jumpSrc.by == null)) {
      const to = scaled(jumpSrc.to, valueScale);
      if (to == null || times < 2 || (to - from) % times !== 0) return null;
      by = (to - from) / times;
    } else {
      by = scaled(jumpSrc.by, valueScale);
    }
    if (by == null || !by) return null;
    if (ask === 'step' && times < 2) return null;
    const end = from + by * times;
    contentLo = Math.min(from, end);
    contentHi = Math.max(from, end);
    figure.jump = { from: from, by: by, times: times };
  } else {
    const rawPoints = Array.isArray(src.points) ? src.points : (src.at != null ? [src.at] : []);
    const points = [];
    for (let i = 0; i < rawPoints.length && points.length < 2; i++) {
      const n = scaled(rawPoints[i], valueScale);
      if (n == null || points.indexOf(n) >= 0) return null;
      if (statedMin != null && statedMax != null && (n < statedMin || n > statedMax)) return null;
      points.push(n);
    }
    const need = (ask === 'distance' || ask === 'greater') ? 2 : 1;
    if (ask !== 'show' && points.length !== need) return null;
    if (ask === 'show' && !points.length) return null;
    if (ask === 'absolute' && points[0] === 0) return null;
    figure.points = points;
    contentLo = Math.min.apply(null, points);
    contentHi = Math.max.apply(null, points);
  }
  const limits = scale === 1
    ? { lo: -12, hi: 12, minSpan: 4, maxSpan: 16 }
    : { lo: -30, hi: 30, minSpan: 10, maxSpan: 20 };
  const window = fitWindow(contentLo, contentHi, ask === 'absolute', limits);
  if (!window) return null;
  if (figure.jump && !pathInside(figure.jump.from, figure.jump.by, figure.jump.times, window.min, window.max)) return null;
  figure.min = window.min;
  figure.max = window.max;
  if (ask === 'show') figure.caption = cleanCaption(src.caption);
  return figure.ask ? figure : null;
}

function fitWindow(lo, hi, needZero, limits) {
  if (lo == null || hi == null || lo > hi) return null;
  let a = lo;
  let b = hi;
  if (needZero) {
    a = Math.min(a, 0);
    b = Math.max(b, 0);
  }
  if (a < limits.lo || b > limits.hi || b - a > limits.maxSpan) return null;
  if (b - a < limits.minSpan) {
    const pad = limits.minSpan - (b - a);
    const left = Math.floor(pad / 2);
    a -= left;
    b += pad - left;
  }
  if (a < limits.lo) {
    b += limits.lo - a;
    a = limits.lo;
  }
  if (b > limits.hi) {
    a -= b - limits.hi;
    b = limits.hi;
  }
  if (a < limits.lo || b > limits.hi || a > lo || b < hi) return null;
  if (b - a < limits.minSpan || b - a > limits.maxSpan) return null;
  if (needZero && (a > 0 || b < 0)) return null;
  return { min: a, max: b };
}

function normPie(src) {
  const ask = pickAsk(src.ask, {
    part: 'part', of: 'part', amount: 'part',
    percent: 'percent', percentage: 'percent',
    whole: 'whole', total: 'whole',
    show: 'show', illustrate: 'show'
  });
  let percent = takeInt(src.percent, 1, 99);
  let whole = takeInt(src.whole, 1, 400);
  let part = takeInt(src.part != null ? src.part : src.shaded, 1, 400);
  if (ask === 'part' || ask === 'show') {
    if (percent == null) return null;
    if (whole == null) whole = 100;
    if ((whole * percent) % 100 !== 0) return null;
    part = whole * percent / 100;
  } else if (ask === 'percent') {
    if (part == null || whole == null || part >= whole) return null;
    if ((100 * part) % whole !== 0) return null;
    percent = 100 * part / whole;
    if (percent < 1 || percent > 99) return null;
  } else if (ask === 'whole') {
    if (percent == null || part == null || (part * 100) % percent !== 0) return null;
    whole = part * 100 / percent;
    if (whole <= part || whole > 400) return null;
  } else return null;
  if (part < 1 || part >= whole) return null;
  if (percent !== 25 && percent !== 50 && percent !== 75) return null;
  return {
    kind: 'pie',
    ask: ask,
    percent: percent,
    whole: whole,
    part: part,
    caption: ask === 'show' ? cleanCaption(src.caption) : ''
  };
}

function normProportion(src) {
  const ask = pickAsk(src.ask, { d: 'd', missing: 'd', show: 'show', illustrate: 'show' });
  if (ask !== 'show') return null;
  const a = takeInt(src.a, 1, 40);
  const b = takeInt(src.b, 1, 60);
  const c = takeInt(src.c, 1, 80);
  if (a == null || b == null || c == null || a === b) return null;
  if (c % a !== 0) return null;
  const scale = c / a;
  if (scale < 2 || scale > 6) return null;
  const d = b * scale;
  if (d < 1 || d > 200) return null;
  return {
    kind: 'proportion',
    ask: ask,
    a: a,
    b: b,
    c: c,
    d: d,
    caption: ask === 'show' ? cleanCaption(src.caption) : ''
  };
}

function ratioCount(value, max) {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

function normRatio(src, context, authoring = true) {
  const ask = pickAsk(src.ask, { left: 'left', right: 'right', show: 'show', illustrate: 'show' });
  if (!ask) return null;
  const left = ratioCount(src.left != null ? src.left : src.a, 12);
  const right = ratioCount(src.right != null ? src.right : src.b, 12);
  const copies = ratioCount(src.copies == null ? 1 : src.copies, 6);
  if (left == null || right == null || copies == null) return null;
  if (ask !== 'show' && copies < 2) return null;
  const explicit = src.leftShape != null || src.rightShape != null;
  const prose = [context, (!authoring || ask === 'show') && src.caption].filter(Boolean).join('. ');
  const pair = explicit ? ratio.specified(src) : ratio.inferred({ left, right, ask }, prose);
  if (explicit && !pair) return null;
  // Default shapes belong only to newly authored specs. Never invent them for stored prose.
  const names = pair || (authoring && !prose ? { leftShape: 'square', rightShape: 'circle' } : {});
  return {
    kind: 'ratio',
    ask: ask,
    ...names,
    left: left,
    right: right,
    copies: copies,
    caption: ask === 'show' ? cleanCaption(src.caption) : ''
  };
}

function normChange(src) {
  const ask = pickAsk(src.ask, { result: 'result', new: 'result', show: 'show', illustrate: 'show' });
  if (ask !== 'result' && ask !== 'show') return null;
  const whole = takeInt(src.whole != null ? src.whole : src.start, 1, 400);
  const percent = takeInt(src.percent, 1, 200);
  const direction = directionOf(src.direction || src.dir);
  if (whole == null || percent == null || !direction) return null;
  if (direction === 'down' && percent >= 100) return null;
  const signed = direction === 'up' ? percent : -percent;
  if ((whole * (100 + signed)) % 100 !== 0) return null;
  const result = whole * (100 + signed) / 100;
  if (result < 1 || result > 800 || result === whole) return null;
  return {
    kind: 'change',
    ask: ask,
    whole: whole,
    percent: percent,
    direction: direction,
    result: result,
    caption: ask === 'show' ? cleanCaption(src.caption) : ''
  };
}

function normFraction(src) {
  const ask = pickAsk(src.ask, { value: 'value', simplify: 'value', sum: 'sum', add: 'sum', show: 'show', illustrate: 'show' });
  if (!ask) return null;
  const parts = takeInt(src.parts != null ? src.parts : src.denominator, 2, 12);
  const shaded = takeInt(src.shaded != null ? src.shaded : src.numerator, 1, 11);
  const extra = src.extra == null || src.extra === '' || Number(src.extra) === 0 ? 0 : takeInt(src.extra, 1, 11);
  const also = src.also == null || src.also === '' ? 0 : takeInt(src.also, 2, 12);
  if (parts == null || shaded == null || shaded >= parts || extra == null) return null;
  if (ask === 'sum' && (!extra || shaded + extra > parts)) return null;
  if (ask !== 'sum' && extra) return null;
  if (also && (ask !== 'show' || (shaded * also) % parts !== 0 || also === parts)) return null;
  return {
    kind: 'fraction',
    ask: ask,
    parts: parts,
    shaded: shaded,
    extra: extra || 0,
    also: also || 0,
    caption: ask === 'show' ? cleanCaption(src.caption) : ''
  };
}

function normPlane(src) {
  const ask = pickAsk(src.ask, { point: 'point', read: 'point', pair: 'point', distance: 'distance', show: 'show', illustrate: 'show' });
  if (ask !== 'point' && ask !== 'distance' && ask !== 'show') return null;
  const x = takeInt(src.x != null ? src.x : src.x1, -8, 8);
  const y = takeInt(src.y != null ? src.y : src.y1, -8, 8);
  if (x == null || y == null) return null;
  let x2 = null;
  let y2 = null;
  const second = ask === 'distance' || src.x2 != null || src.y2 != null;
  if (second) {
    x2 = takeInt(src.x2, -8, 8);
    y2 = takeInt(src.y2, -8, 8);
    if (x2 == null || y2 == null || (x2 !== x && y2 !== y) || (x2 === x && y2 === y)) return null;
  }
  if (ask === 'distance' && (x2 == null || y2 == null)) return null;
  if (ask === 'point' && second) return null;
  return {
    kind: 'plane',
    ask: ask,
    x: x,
    y: y,
    x2: x2,
    y2: y2,
    caption: ask === 'show' ? cleanCaption(src.caption) : ''
  };
}

function normSlope(src) {
  const ask = pickAsk(src.ask, { slope: 'slope', m: 'slope', y: 'y', missing: 'y', show: 'show', illustrate: 'show' });
  if (ask !== 'slope' && ask !== 'y' && ask !== 'show') return null;
  const x1 = takeInt(src.x1, -8, 8);
  const y1 = takeInt(src.y1, -8, 8);
  const x2 = takeInt(src.x2, -8, 8);
  if (x1 == null || y1 == null || x2 == null || x1 === x2) return null;
  let y2 = null;
  let rise = null;
  let run = null;
  if (ask === 'y') {
    const parsed = src.rise != null || src.run != null
      ? reduceInt(takeInt(src.rise, -20, 20), takeInt(src.run, -20, 20))
      : parseSlope(src.slope != null ? src.slope : src.m);
    if (!parsed) return null;
    rise = parsed.n;
    run = parsed.d;
    if (((x2 - x1) * rise) % run !== 0) return null;
    y2 = y1 + (x2 - x1) * rise / run;
  } else {
    y2 = takeInt(src.y2, -8, 8);
    if (y2 == null) return null;
    const parsed = reduceInt(y2 - y1, x2 - x1);
    rise = parsed.n;
    run = parsed.d;
  }
  if (y2 < -8 || y2 > 8 || (y2 === y1 && x2 === x1)) return null;
  if (ask === 'y' && y2 === y1) return null;
  return {
    kind: 'slope',
    ask: ask,
    x1: x1,
    y1: y1,
    x2: x2,
    y2: y2,
    rise: rise,
    run: run,
    caption: ask === 'show' ? cleanCaption(src.caption) : ''
  };
}

function normLine(src) {
  const ask = pickAsk(src.ask, {
    slope: 'slope', m: 'slope',
    intercept: 'intercept', b: 'intercept',
    value: 'value', y: 'value',
    show: 'show', illustrate: 'show'
  });
  if (!ask) return null;
  const m = takeInt(src.m != null ? src.m : src.slope, -5, 5);
  const b = takeInt(src.b != null ? src.b : src.intercept, -6, 6);
  if (m == null || b == null || Math.abs(b) > 6) return null;
  let visible = false;
  for (let gx = -8; gx <= 8; gx++) {
    const gy = m * gx + b;
    if (gy >= -8 && gy <= 8) { visible = true; break; }
  }
  if (!visible) return null;
  let x = null;
  let y = null;
  if (ask === 'value' || (ask === 'show' && src.x != null)) {
    x = takeInt(src.x, -8, 8);
    if (x == null || x === 0) return null;
    y = m * x + b;
    if (y < -8 || y > 8) return null;
  }
  if (ask === 'value' && x == null) return null;
  return {
    kind: 'line',
    ask: ask,
    m: m,
    b: b,
    x: x,
    y: y,
    caption: ask === 'show' ? cleanCaption(src.caption) : ''
  };
}

function pathInside(from, by, times, min, max) {
  for (let i = 0; i <= times; i++) {
    const at = from + by * i;
    if (at < min || at > max) return false;
  }
  return true;
}

function directionOf(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'up' || s === 'increase' || s === 'more') return 'up';
  if (s === 'down' || s === 'decrease' || s === 'less') return 'down';
  return '';
}

function pickAsk(raw, aliases) {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s_-]/g, '');
  return aliases[s] || '';
}

function asObject(raw) {
  let value = raw;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return null;
    try { value = JSON.parse(text); } catch (e) { return null; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value;
}

function isTenthStep(step) {
  if (step == null || step === '') return false;
  const n = Number(typeof step === 'string' ? step.trim() : step);
  return n === 0.1;
}

function hasTenthValue(src) {
  const vals = [src.min, src.max, src.at];
  if (Array.isArray(src.points)) vals.push.apply(vals, src.points);
  const jump = src.jump && typeof src.jump === 'object' ? src.jump : null;
  if (jump) vals.push(jump.from, jump.by, jump.to);
  return vals.some((v) => {
    if (v == null || v === '') return false;
    const n = Number(typeof v === 'string' ? String(v).trim() : v);
    return Number.isFinite(n) && !Number.isInteger(n) && Math.abs(n * 10 - Math.round(n * 10)) < 1e-6;
  });
}

function scaled(v, scale) {
  if (v == null || v === '') return null;
  let src = v;
  if (typeof src === 'string') src = src.trim().replace(/%$/, '');
  const num = Number(src);
  if (!Number.isFinite(num)) return null;
  const s = Math.round(num * scale);
  if (Math.abs(num * scale - s) > 1e-6) return null;
  if (Math.abs(s) > 5000) return null;
  return s;
}

function takeInt(v, min, max) {
  const n = scaled(v, 1);
  if (n == null || n < min || n > max) return null;
  return n;
}

function cleanCaption(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (text.length < 8 || text.length > 180) return '';
  return text;
}

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function rat(n, d) {
  if (!d) throw new Error('div0');
  if (d < 0) { n = -n; d = -d; }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}

function same(a, b) {
  return !!a && !!b && a.n === b.n && a.d === b.d;
}

function reduceInt(n, d) {
  if (n == null || d == null || !d) return null;
  if (d < 0) { n = -n; d = -d; }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}

function parseSlope(v) {
  const s = String(v == null ? '' : v).trim();
  const frac = s.match(/^(-?\d+)\s*\/\s*(-?\d+)$/);
  if (frac) return reduceInt(Number(frac[1]), Number(frac[2]));
  const n = takeInt(s, -12, 12);
  if (n == null) return null;
  return { n: n, d: 1 };
}

function pairOf(raw) {
  let s = String(raw || '').replace(/\$/g, '').trim();
  if (s.charAt(0) === '(' && s.charAt(s.length - 1) === ')') s = s.slice(1, -1).trim();
  const bits = s.split(',');
  if (bits.length !== 2) return null;
  return [bits[0].trim(), bits[1].trim()];
}

function renderVisualSvg(figure, contextText) {
  if (!figure || !figure.kind || !POLICY_KIND[figure.kind]) return '';
  try {
    expectedOf(figure);
    const svg = figure.kind === 'ratio' ? drawRatio(figure, contextText) : draw(figure);
    if (!svg || /<script|foreignObject|on[a-z]+=/i.test(svg)) return '';
    return svg;
  } catch (e) {
    return '';
  }
}

const POLICY_KIND = {
  array: 1, numberline: 1, pie: 1, proportion: 1, ratio: 1, change: 1,
  fraction: 1, plane: 1, slope: 1, line: 1
};

function draw(figure) {
  if (figure.kind === 'array') return drawArray(figure);
  if (figure.kind === 'numberline') return drawNumberline(figure);
  if (figure.kind === 'pie') return drawPie(figure);
  if (figure.kind === 'proportion') return drawProportion(figure);
  if (figure.kind === 'change') return drawChange(figure);
  if (figure.kind === 'fraction') return drawFraction(figure);
  if (figure.kind === 'plane') return drawPlane(figure);
  if (figure.kind === 'slope') return drawSlope(figure);
  if (figure.kind === 'line') return drawLine(figure);
  return '';
}

function drawArray(figure) {
  const cell = 18;
  const padX = 28;
  const padY = 34;
  const gridW = figure.cols * cell;
  const gridH = figure.rows * cell;
  const width = padX * 2 + gridW;
  const height = padY + gridH + 28;
  let body = text(width / 2, 16, figure.rows + ' × ' + figure.cols, 14, '#16324f');
  for (let r = 0; r < figure.rows; r++) {
    for (let c = 0; c < figure.cols; c++) {
      const cx = padX + c * cell + cell / 2;
      const cy = padY + r * cell + cell / 2;
      body += '<circle cx="' + cx + '" cy="' + cy + '" r="5.2" fill="#b7ddd4" stroke="#16324f" stroke-width="1.3"/>';
    }
  }
  const total = figure.ask === 'show' ? String(figure.rows * figure.cols) : '?';
  body += text(width / 2, padY + gridH + 16, total, 16, '#0f5f5a');
  return wrap(Math.round(width), Math.round(height), body);
}

function normArray(src) {
  const ask = pickAsk(src.ask, { product: 'product', total: 'product', howmany: 'product', show: 'show' });
  const rows = takeInt(src.rows, 2, 5);
  const cols = takeInt(src.cols, 2, 8);
  if (!ask || rows == null || cols == null || rows * cols > 40) return null;
  const figure = { kind: 'array', rows: rows, cols: cols, ask: ask, caption: '' };
  if (ask === 'show') figure.caption = cleanCaption(src.caption);
  return figure.ask ? figure : null;
}

function drawNumberline(figure) {
  const scale = figure.scale;
  const span = figure.max - figure.min;
  const stepPx = 22;
  const left = 24;
  const width = left * 2 + span * stepPx;
  const y = figure.jump ? 42 : ['absolute', 'distance', 'show'].includes(figure.ask) ? 36 : 28;
  const xOf = (t) => left + (t - figure.min) * stepPx;
  const hidden = hiddenTicks(figure);
  let body = line(xOf(figure.min) - 12, y, xOf(figure.max) + 12, y, '#16324f', 2);
  body += '<path d="M ' + (xOf(figure.min) - 16) + ' ' + y + ' l 8 -4 v 8 z M ' + (xOf(figure.max) + 16) + ' ' + y + ' l -8 -4 v 8 z" fill="#16324f"/>';
  for (let t = figure.min; t <= figure.max; t++) {
    const x = xOf(t);
    const major = scale === 1 || t % 5 === 0 || t === figure.min || t === figure.max;
    body += line(x, y - (major ? 8 : 4), x, y + (major ? 8 : 4), '#16324f', 1.4);
    if (major && !hidden[t]) body += text(x, y + 22, labelNum(t, scale), 12);
  }
  if (figure.jump) body += drawJump(figure, xOf, y);
  else body += drawPoints(figure, xOf, y);
  return wrap(Math.round(width), y + 31, body);
}

function hiddenTicks(figure) {
  const hidden = {};
  if (figure.ask === 'read' && figure.points.length) hidden[figure.points[0]] = true;
  if (figure.ask === 'land' && figure.jump) {
    hidden[figure.jump.from + figure.jump.by * figure.jump.times] = true;
  }
  if (figure.ask === 'step' && figure.jump) {
    for (let i = 1; i < figure.jump.times; i++) hidden[figure.jump.from + figure.jump.by * i] = true;
  }
  return hidden;
}

function drawPoints(figure, xOf, y) {
  let body = '';
  if (figure.ask === 'absolute' || (figure.ask === 'show' && figure.points.length === 1 && figure.scale === 1)) {
    const at = figure.points[0];
    if (figure.min <= 0 && figure.max >= 0) body += bracket(xOf(0), xOf(at), y - 16, figure.ask === 'show' ? labelNum(Math.abs(at), figure.scale) : '?');
  }
  if (figure.ask === 'distance') body += bracket(xOf(figure.points[0]), xOf(figure.points[1]), y - 16, '?');
  figure.points.forEach((at, i) => {
    body += dot(xOf(at), y, '#0f5f5a');
    const name = figure.ask === 'greater' ? (i === 0 ? 'A' : 'B') : '';
    const revealed = figure.ask === 'show' ? labelNum(at, figure.scale) : name;
    if (revealed) body += text(xOf(at), y - 16, revealed, 12, '#0f5f5a');
    if (figure.ask === 'read') body += text(xOf(at), y - 16, '?', 14, '#0f5f5a');
  });
  return body;
}

function drawJump(figure, xOf, y) {
  const jump = figure.jump;
  const end = jump.from + jump.by * jump.times;
  let body = dot(xOf(jump.from), y, '#16324f');
  for (let i = 0; i < jump.times; i++) {
    const a = jump.from + jump.by * i;
    const b = a + jump.by;
    body += hop(xOf(a), xOf(b), y);
    if (i === 0) {
      const hopLabel = figure.ask === 'step' ? '?' : (figure.ask === 'show' || figure.ask === 'land' ? signed(jump.by, figure.scale) : '');
      if (hopLabel) body += text((xOf(jump.from) + xOf(end)) / 2, y - 30, hopLabel + (jump.times > 1 ? ' × ' + jump.times : ''), 12, '#0f5f5a');
    }
  }
  body += dot(xOf(end), y, '#0f5f5a');
  if (figure.ask === 'show') body += text(xOf(end), y - 16, labelNum(end, figure.scale), 12, '#0f5f5a');
  if (figure.ask === 'land') body += text(xOf(end), y - 16, '?', 14, '#0f5f5a');
  return body;
}

function equalParts(percent) {
  if (percent === 50) return { parts: 2, shaded: 1 };
  if (percent === 25) return { parts: 4, shaded: 1 };
  if (percent === 75) return { parts: 4, shaded: 3 };
  return null;
}

function drawPie(figure) {
  const slices = equalParts(figure.percent);
  if (!slices) return '';
  const cx = 100;
  const cy = 100;
  const r = 72;
  const sweep = 360 / slices.parts;
  let body = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="#f4f0e6" stroke="none"/>';
  for (let i = 0; i < slices.parts; i++) {
    if (i < slices.shaded) body += wedge(cx, cy, r, i * sweep, (i + 1) * sweep, '#b7ddd4');
    const edge = polar(cx, cy, r, i * sweep);
    body += line(cx, cy, edge.x, edge.y, '#16324f', 1.8);
  }
  body += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="#16324f" stroke-width="2.2"/>';
  if (figure.ask === 'show') body += text(cx, cy + 6, figure.percent + '%', 16, '#0f5f5a');
  return wrap(200, 200, body);
}

function drawProportion(figure) {
  const scale = figure.c / figure.a;
  if (!Number.isInteger(scale) || scale < 2 || scale > 6) return '';
  const gap = Math.max(38, 156 / scale);
  const padL = 14;
  const padR = 24;
  const width = padL + scale * gap + padR;
  const y1 = 23;
  const y2 = 43;
  const xAt = (k) => padL + k * gap;
  const end = xAt(scale) + 14;
  let body = line(padL - 6, y1, end, y1, '#16324f', 1.3);
  body += line(padL - 6, y2, end, y2, '#16324f', 1.3);
  body += '<path d="M ' + (end + 4) + ' ' + y1 + ' l -6 -3 v 6 z M ' + (end + 4) + ' ' + y2 + ' l -6 -3 v 6 z" fill="#16324f"/>';
  for (let k = 0; k <= scale; k++) {
    const x = xAt(k);
    body += line(x, y1 - 4, x, y1 + 4, '#16324f', 1.2);
    body += line(x, y2 - 4, x, y2 + 4, '#16324f', 1.2);
    if (k > 0) body += line(x, y1 + 5, x, y2 - 5, '#a49a87', 1, true);
    body += text(x, y1 - 13, String(figure.a * k), 12, '#16324f');
    body += text(x, y2 + 13, String(figure.b * k), 12, '#0f5f5a');
  }
  return wrap(Math.round(width), 66, body);
}

function drawRatio(figure, context) {
  const spec = normRatio(figure, context, false);
  if (!spec) return '';
  const { left, right, copies, ask } = spec;
  const pitch = 21, cols = 5, pad = 7, gap = 19;
  const ko = /[가-힣]/.test(context || figure.caption || '');
  const lLabel = ratio.tileLabel(spec.leftShape, ko), rLabel = ratio.tileLabel(spec.rightShape, ko);
  const sideWidth = (count, label) => Math.max(Math.min(count, cols) * pitch, copies > 1 ? 76 : 0, label ? 44 : 0);
  const wL = sideWidth(left, lLabel), wR = sideWidth(right, rLabel);
  const width = 2 * pad + wL + gap + wR;
  const rows = Math.ceil(Math.max(left, right) / cols);
  function group(side, key, count, start, w) {
    let symbols = '';
    const nRows = Math.ceil(count / cols);
    for (let i = 0; i < count; i++) {
      const row = Math.floor(i / cols), inRow = Math.min(cols, count - row * cols);
      const x = start + w / 2 + (i % cols - (inRow - 1) / 2) * pitch;
      const y = pad + (rows - nRows + 1) * pitch / 2 + row * pitch;
      symbols += `<g transform="translate(${x} ${y})">${ratio.icon(key)}</g>`;
    }
    return `<g data-ratio-side="${side}" data-shape="${key || 'tally'}" fill="${side === 'left' ? '#b7ddd4' : '#f3d7b0'}" stroke="#16324f" stroke-width="1.3" stroke-linejoin="round">${symbols}</g>`;
  }
  const rightX = pad + wL + gap;
  const innerLeft = pad + wL / 2 + (Math.min(left, cols) - 1) * pitch / 2;
  const innerRight = rightX + wR / 2 - (Math.min(right, cols) - 1) * pitch / 2;
  const colonX = (innerLeft + innerRight) / 2;
  let body = group('left', spec.leftShape, left, pad, wL) + group('right', spec.rightShape, right, rightX, wR);
  body += text(colonX, pad + rows * pitch / 2, ':', 18);
  const namesY = pad + rows * pitch + 8;
  if (lLabel) body += text(pad + wL / 2, namesY, lLabel, 11);
  if (rLabel) body += text(rightX + wR / 2, namesY, rLabel, 11);
  const labelY = pad + rows * pitch + 10 + (lLabel || rLabel ? 14 : 0);
  if (copies > 1 && ask !== 'show') {
    body += text(width / 2, labelY, `${left} : ${right}   × ${copies}   →   ${ask === 'left' ? '?' : left * copies} : ${ask === 'right' ? '?' : right * copies}`, 13);
    return wrap(width, labelY + 11, body);
  }
  body += text(colonX, labelY, `${left} : ${right}`, 13);
  if (copies === 1) return wrap(width, labelY + 11, body);
  // The expressions stay under their own groups even when the side counts differ.
  body += text(pad + wL / 2, labelY + 18, `${left} × ${copies} = ${left * copies}`, 12, '#0f5f5a');
  body += text(rightX + wR / 2, labelY + 18, `${right} × ${copies} = ${right * copies}`, 12, '#0f5f5a');
  return wrap(width, labelY + 29, body);
}

function drawChange(figure) {
  const max = Math.max(figure.whole, figure.result);
  const h1 = 24 + figure.whole / max * 96;
  const h2 = 24 + figure.result / max * 96;
  const base = 150;
  const sign = figure.direction === 'up' ? '+' : '−';
  let body = '<rect x="48" y="' + round(base - h1) + '" width="64" height="' + round(h1) + '" fill="#d7efe9" stroke="#16324f" stroke-width="2"/>';
  body += '<rect x="168" y="' + round(base - h2) + '" width="64" height="' + round(h2) + '" fill="#f7f1e4" stroke="#16324f" stroke-width="2"/>';
  body += text(80, base + 22, String(figure.whole), 14);
  body += text(200, base + 22, figure.ask === 'show' ? String(figure.result) : '?', 18, '#0f5f5a');
  body += text(140, 28, sign + figure.percent + '%', 16, '#0f5f5a');
  return wrap(280, 190, body);
}

function drawFraction(figure) {
  if (figure.also) return drawEquivalent(figure);
  if (figure.ask === 'sum') return drawFractionBar(figure);
  return drawFractionCircle(figure, figure.parts, figure.shaded, 70, 70);
}

function drawEquivalent(figure) {
  const second = figure.shaded * figure.also / figure.parts;
  let body = drawFractionCircle(figure, figure.parts, figure.shaded, 78, 96, true);
  body += drawFractionCircle(figure, figure.also, second, 230, 96, true);
  body += text(78, 176, figure.shaded + '/' + figure.parts, 14);
  body += text(230, 176, second + '/' + figure.also, 14);
  return wrap(310, 196, body);
}

function drawFractionCircle(figure, parts, shaded, cx, cy, bare) {
  const r = 62;
  let body = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="#f4f0e6" stroke="#16324f" stroke-width="2"/>';
  const sweep = 360 / parts;
  for (let i = 0; i < parts; i++) {
    if (i < shaded) body += wedge(cx, cy, r, i * sweep, (i + 1) * sweep, '#b7ddd4');
    const a0 = polar(cx, cy, r, i * sweep);
    body += line(cx, cy, a0.x, a0.y, '#16324f', 1.2);
  }
  body += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="#16324f" stroke-width="2"/>';
  if (!bare && figure.ask === 'show') body += text(cx, cy + r + 22, fractionText(shaded, parts), 14);
  return bare ? body : wrap(140, figure.ask === 'show' ? 166 : 140, body);
}

function drawFractionBar(figure) {
  const parts = figure.parts;
  const cell = Math.min(36, Math.floor(240 / parts));
  const width = parts * cell;
  const x0 = 8;
  const y = 8;
  let body = '';
  for (let i = 0; i < parts; i++) {
    const fill = i < figure.shaded ? '#b7ddd4' : (i < figure.shaded + figure.extra ? '#f3d7b0' : '#fff');
    body += '<rect x="' + (x0 + i * cell) + '" y="' + y + '" width="' + cell + '" height="25" fill="' + fill + '" stroke="#16324f" stroke-width="1.6"/>';
  }
  return wrap(width + x0 * 2, y * 2 + 25, body);
}

function drawPlane(figure) {
  const pts = [{ x: figure.x, y: figure.y }];
  if (figure.x2 != null) pts.push({ x: figure.x2, y: figure.y2 });
  const hide = figure.ask === 'point' ? { x: flag(figure.x), y: flag(figure.y) } : null;
  return drawGrid(pts, function (g) {
    let body = '';
    if (figure.x2 != null) body += g.line(figure.x, figure.y, figure.x2, figure.y2, '#b08948', 2.4);
    pts.forEach(function (p) {
      body += dot(g.X(p.x), g.Y(p.y), '#0f5f5a');
      if (figure.ask === 'show') body += text(g.X(p.x) + 8, g.Y(p.y) - 10, '(' + p.x + ', ' + p.y + ')', 12, '#0f5f5a', 'start');
    });
    if (figure.ask === 'point') body += text(g.X(figure.x), g.Y(figure.y) - 12, '?', 14, '#0f5f5a');
    if (figure.ask === 'distance') {
      const mx = (g.X(figure.x) + g.X(figure.x2)) / 2;
      const my = (g.Y(figure.y) + g.Y(figure.y2)) / 2;
      body += text(mx, my - 10, '?', 14, '#0f5f5a');
    }
    return body;
  }, hide);
}

function drawSlope(figure) {
  const hide = figure.ask === 'y' ? hideNumber(figure.y2) : null;
  return drawGrid([{ x: figure.x1, y: figure.y1 }, { x: figure.x2, y: figure.y2 }], function (g) {
    let body = g.line(figure.x1, figure.y1, figure.x2, figure.y1, '#b08948', 1.6, true);
    body += g.line(figure.x2, figure.y1, figure.x2, figure.y2, '#b08948', 1.6, true);
    body += dot(g.X(figure.x1), g.Y(figure.y1), '#0f5f5a');
    body += text(g.X(figure.x1) + 8, g.Y(figure.y1) - 10, '(' + figure.x1 + ', ' + figure.y1 + ')', 12, '#16324f', 'start');
    if (figure.ask === 'y') {
      body += '<circle cx="' + g.X(figure.x2) + '" cy="' + g.Y(figure.y2) + '" r="5" fill="#fff" stroke="#0f5f5a" stroke-width="2"/>';
      body += text(g.X(figure.x2) + 8, g.Y(figure.y2) - 10, '?', 16, '#0f5f5a', 'start');
      body += text(g.X(g.maxX) - 2, 14, 'm = ' + slopeText(figure.rise, figure.run), 13, '#0f5f5a', 'end');
    } else {
      body += dot(g.X(figure.x2), g.Y(figure.y2), '#0f5f5a');
      if (figure.ask === 'show') body += text(g.X(figure.x2) + 8, g.Y(figure.y2) - 10, '(' + figure.x2 + ', ' + figure.y2 + ')', 12, '#16324f', 'start');
    }
    return body;
  }, hide);
}

function drawLine(figure) {
  const marks = [{ x: 0, y: figure.b }];
  if (figure.x != null) marks.push({ x: figure.x, y: figure.y });
  else {
    for (let gx = -8; gx <= 8; gx++) {
      const gy = figure.m * gx + figure.b;
      if (gx !== 0 && gy >= -8 && gy <= 8) { marks.push({ x: gx, y: gy }); break; }
    }
  }
  const hide = figure.ask === 'intercept' ? hideNumber(figure.b) : (figure.ask === 'value' ? hideNumber(figure.y) : {});
  return drawGrid(marks, function (g) {
    const ends = clipLine(figure.m, figure.b, g.minX, g.maxX, g.minY, g.maxY);
    let body = '';
    if (ends) body += g.line(ends[0].x, ends[0].y, ends[1].x, ends[1].y, '#0f5f5a', 2.4);
    if (figure.ask === 'intercept') body += text(g.X(0) - 12, g.Y(figure.b), '?', 16, '#0f5f5a', 'end');
    if (figure.ask === 'value' && figure.x != null) {
      body += g.line(figure.x, g.minY, figure.x, figure.y, '#b08948', 1.4, true);
      body += dot(g.X(figure.x), g.Y(figure.y), '#0f5f5a');
      body += text(g.X(figure.x) + 8, g.Y(figure.y) - 10, '?', 16, '#0f5f5a', 'start');
    }
    if (figure.ask === 'show') body += text(g.X(0) + 10, g.Y(figure.b) - 8, '(0, ' + figure.b + ')', 12, '#16324f', 'start');
    return body;
  }, hide);
}

function flag(n) {
  const out = {};
  out[n] = true;
  return out;
}

function hideNumber(n) {
  return { x: flag(n), y: flag(n) };
}

function drawGrid(points, painter, hide) {
  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;
  points.forEach(function (p) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  });
  minX -= 2; maxX += 2; minY -= 2; maxY += 2;
  while (maxX - minX < 6 && minX > -8) minX -= 1;
  while (maxX - minX < 6 && maxX < 8) maxX += 1;
  while (maxY - minY < 6 && minY > -8) minY -= 1;
  while (maxY - minY < 6 && maxY < 8) maxY += 1;
  minX = Math.max(-8, minX);
  maxX = Math.min(8, maxX);
  minY = Math.max(-8, minY);
  maxY = Math.min(8, maxY);
  const cell = 22;
  const padL = 28;
  const padT = 18;
  const padR = 16;
  const padB = 24;
  const width = padL + (maxX - minX) * cell + padR;
  const height = padT + (maxY - minY) * cell + padB;
  const X = (x) => padL + (x - minX) * cell;
  const Y = (y) => padT + (maxY - y) * cell;
  let body = '';
  for (let gx = minX; gx <= maxX; gx++) body += line(X(gx), Y(minY), X(gx), Y(maxY), '#e4dccb', 1);
  for (let gy = minY; gy <= maxY; gy++) body += line(X(minX), Y(gy), X(maxX), Y(gy), '#e4dccb', 1);
  if (minX <= 0 && maxX >= 0) body += line(X(0), Y(minY), X(0), Y(maxY), '#16324f', 1.6);
  if (minY <= 0 && maxY >= 0) body += line(X(minX), Y(0), X(maxX), Y(0), '#16324f', 1.6);
  const hideX = (hide && hide.x) || {};
  const hideY = (hide && hide.y) || {};
  for (let gx = minX; gx <= maxX; gx++) {
    if (gx === 0 || hideX[gx]) continue;
    body += text(X(gx), (minY <= 0 && maxY >= 0 ? Y(0) : Y(minY)) + 12, String(gx), 10, '#6d6457');
  }
  for (let gy = minY; gy <= maxY; gy++) {
    if (gy === 0 || hideY[gy]) continue;
    body += text((minX <= 0 && maxX >= 0 ? X(0) : X(minX)) - 10, Y(gy), String(gy), 10, '#6d6457');
  }
  body += text(X(maxX) + 2, (minY <= 0 && maxY >= 0 ? Y(0) : Y(minY)) + 4, 'x', 12, '#16324f', 'start');
  body += text((minX <= 0 && maxX >= 0 ? X(0) : X(minX)) + 4, Y(maxY) - 8, 'y', 12, '#16324f', 'start');
  const api = {
    minX: minX, maxX: maxX, minY: minY, maxY: maxY, X: X, Y: Y,
    line: function (x1, y1, x2, y2, stroke, width, dash) {
      return line(X(x1), Y(y1), X(x2), Y(y2), stroke, width, dash);
    }
  };
  body += painter(api);
  return wrap(Math.round(width), Math.round(height), body);
}

function clipLine(m, b, minX, maxX, minY, maxY) {
  const pts = [];
  function add(x, y) {
    if (x < minX - 1e-6 || x > maxX + 1e-6 || y < minY - 1e-6 || y > maxY + 1e-6) return;
    if (pts.some((p) => Math.abs(p.x - x) < 1e-6 && Math.abs(p.y - y) < 1e-6)) return;
    pts.push({ x: x, y: y });
  }
  add(minX, m * minX + b);
  add(maxX, m * maxX + b);
  if (m !== 0) {
    add((minY - b) / m, minY);
    add((maxY - b) / m, maxY);
  }
  if (pts.length < 2) return null;
  return [pts[0], pts[1]];
}

function wedge(cx, cy, r, a0, a1, fill) {
  const sweep = ((a1 - a0) % 360 + 360) % 360;
  if (sweep <= 0.01) return '';
  if (sweep > 359.9) return '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="' + fill + '"/>';
  const p0 = polar(cx, cy, r, a0);
  const p1 = polar(cx, cy, r, a1);
  const large = sweep > 180 ? 1 : 0;
  return '<path d="M ' + cx + ' ' + cy + ' L ' + round(p0.x) + ' ' + round(p0.y) + ' A ' + r + ' ' + r + ' 0 ' + large + ' 1 ' + round(p1.x) + ' ' + round(p1.y) + ' Z" fill="' + fill + '" stroke="#16324f" stroke-width="1"/>';
}

function polar(cx, cy, r, deg) {
  const rad = (deg - 90) * Math.PI / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function bracket(x1, x2, y, label) {
  const left = Math.min(x1, x2);
  const right = Math.max(x1, x2);
  if (right - left < 8) return text((left + right) / 2, y, label, 13, '#0f5f5a');
  return '<path d="M ' + round(left) + ' ' + (y + 6) + ' v -6 h ' + round(right - left) + ' v 6" fill="none" stroke="#0f5f5a" stroke-width="1.6"/>' +
    text((left + right) / 2, y - 8, label, 13, '#0f5f5a');
}

function hop(x1, x2, y) {
  const mid = (x1 + x2) / 2;
  const lift = Math.max(16, Math.min(34, Math.abs(x2 - x1) * 0.45));
  const tip = x2 > x1 ? -6 : 6;
  return '<path d="M ' + round(x1) + ' ' + y + ' Q ' + round(mid) + ' ' + round(y - lift) + ' ' + round(x2) + ' ' + y + '" fill="none" stroke="#0f5f5a" stroke-width="2"/>' +
    '<path d="M ' + round(x2) + ' ' + y + ' l ' + tip + ' -5 l 1 6 z" fill="#0f5f5a"/>';
}

function dot(x, y, fill) {
  return '<circle cx="' + round(x) + '" cy="' + round(y) + '" r="4.5" fill="' + fill + '"/>';
}

function labelNum(n, scale) {
  if (scale === 1) return String(n);
  const sign = n < 0 ? '-' : '';
  const v = Math.abs(n);
  const whole = Math.floor(v / scale);
  const frac = v % scale;
  if (!frac) return sign + String(whole);
  return sign + whole + '.' + String(frac);
}

function signed(n, scale) {
  const text = labelNum(n, scale);
  return text.charAt(0) === '-' ? text : '+' + text;
}

function fractionText(num, den) {
  const g = gcd(num, den);
  return (num / g) + '/' + (den / g);
}

function slopeText(rise, run) {
  if (run === 1) return String(rise);
  return rise + '/' + run;
}

function wrap(w, h, body) {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" role="img">' +
    '<rect x="0.5" y="0.5" width="' + (w - 1) + '" height="' + (h - 1) + '" rx="6" fill="#f7f3ea" stroke="#e4dccb"/>' +
    body + '</svg>';
}

function text(x, y, value, size, fill, anchor) {
  return '<text x="' + round(x) + '" y="' + round(y) + '" text-anchor="' + (anchor || 'middle') + '" dominant-baseline="middle" font-family="Liberation Sans, Arial, sans-serif" font-size="' + (size || 14) + '" font-weight="700" fill="' + (fill || '#16324f') + '">' + escapeXml(value) + '</text>';
}

function line(x1, y1, x2, y2, stroke, width, dash) {
  return '<line x1="' + round(x1) + '" y1="' + round(y1) + '" x2="' + round(x2) + '" y2="' + round(y2) + '" stroke="' + (stroke || '#16324f') + '" stroke-width="' + (width || 2) + '" stroke-linecap="round"' + (dash ? ' stroke-dasharray="4 3"' : '') + '/>';
}

function round(n) {
  return Math.round(n * 10) / 10;
}

function escapeXml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shown(stored, scale) {
  const s = scale || 1;
  if (s === 10) {
    const sign = stored < 0 ? '-' : '';
    const v = Math.abs(stored);
    return sign + Math.floor(v / 10) + '.' + String(v % 10);
  }
  return String(stored);
}

function numExpr(text) {
  const n = Number(text);
  if (!Number.isFinite(n)) return '(' + text + ')';
  return n < 0 ? '(' + String(n) + ')' : String(n);
}

function questionFromFigure(figure, language) {
  if (!figure || figure.ask === 'show') return null;
  const ko = language === 'ko';
  const built = spokenQuestion(figure, ko);
  if (!built || !built.prompt || !built.answer || !built.expression) return null;
  return {
    prompt: built.prompt,
    steps: built.steps,
    answer: built.answer,
    expression: built.expression
  };
}

function speakArray(figure, ko) {
  return {
    prompt: ko
      ? '$' + figure.rows + '$줄에 $' + figure.cols + '$개씩 있다. 모두 몇 개인가?'
      : 'There are $' + figure.rows + '$ rows with $' + figure.cols + '$ in each row. How many are there in all?',
    steps: ko
      ? ['한 줄의 개수는 $' + figure.cols + '$이다.', '줄 수 $' + figure.rows + '$만큼 곱한다.']
      : ['Each row has $' + figure.cols + '$.', 'Multiply by the $' + figure.rows + '$ rows.'],
    answer: String(figure.rows * figure.cols),
    expression: figure.rows + '*' + figure.cols
  };
}

function spokenQuestion(figure, ko) {
  if (figure.kind === 'array') return speakArray(figure, ko);
  if (figure.kind === 'numberline') return speakNumberline(figure, ko);
  if (figure.kind === 'pie') return speakPie(figure, ko);
  if (figure.kind === 'proportion') return speakProportion(figure, ko);
  if (figure.kind === 'ratio') {
    const spec = normRatio(figure, '', false);
    return spec && ratio.question(spec, ko);
  }
  if (figure.kind === 'change') return speakChange(figure, ko);
  if (figure.kind === 'fraction') return speakFraction(figure, ko);
  if (figure.kind === 'plane') return speakPlane(figure, ko);
  if (figure.kind === 'slope') return speakSlope(figure, ko);
  if (figure.kind === 'line') return speakLine(figure, ko);
  return null;
}

function speakNumberline(figure, ko) {
  const scale = figure.scale;
  if (figure.ask === 'land' || figure.ask === 'step') {
    const from = shown(figure.jump.from, scale);
    const by = shown(figure.jump.by, scale);
    const times = figure.jump.times;
    const end = shown(figure.jump.from + figure.jump.by * times, scale);
    if (figure.ask === 'land') {
      return {
        prompt: ko
          ? '$' + from + '$에서 $' + by + '$씩 $' + times + '$번 이동하면 어디에 도착하는가?'
          : 'Start at $' + from + '$ and make $' + times + '$ jumps of $' + by + '$. Where do you land?',
        steps: ko
          ? ['시작점은 $' + from + '$이다.', '한 번에 $' + by + '$씩 $' + times + '$번 이동한다.']
          : ['The start is $' + from + '$.', 'Each jump is $' + by + '$, and there are $' + times + '$ jumps.'],
        answer: end,
        expression: numExpr(from) + '+' + numExpr(by) + '*' + times
      };
    }
    return {
      prompt: ko
        ? '$' + from + '$에서 $' + end + '$까지 같은 간격으로 $' + times + '$번 이동한다. 한 번의 길이는 얼마인가?'
        : 'Equal jumps go from $' + from + '$ to $' + end + '$ in $' + times + '$ jumps. How long is each jump?',
      steps: ko
        ? ['전체 이동은 $' + end + ' - ' + from + '$이다.', '같은 간격 $' + times + '$번으로 나눈다.']
        : ['The total change is $' + end + ' - ' + from + '$.', 'Divide that change into $' + times + '$ equal jumps.'],
      answer: by,
      expression: '(' + numExpr(end) + '-' + numExpr(from) + ')/' + times
    };
  }
  const a = shown(figure.points[0], scale);
  const b = figure.points[1] == null ? '' : shown(figure.points[1], scale);
  if (figure.ask === 'absolute') {
    return {
      prompt: ko ? '표시된 점 $' + a + '$의 절댓값은 얼마인가?' : 'What is the absolute value of the marked point $' + a + '$?',
      steps: ko
        ? ['점은 $' + a + '$에 있다.', '절댓값은 $0$부터의 거리이다.']
        : ['The point is at $' + a + '$.', 'Absolute value is the distance from $0$.'],
      answer: shown(Math.abs(figure.points[0]), scale),
      expression: shown(Math.abs(figure.points[0]), scale)
    };
  }
  if (figure.ask === 'read') {
    return {
      prompt: ko ? '수직선에 표시된 수는 얼마인가?' : 'What number is marked on the number line?',
      steps: ko ? ['눈금에서 점의 위치를 읽는다.'] : ['Read the mark on the number line.'],
      answer: a,
      expression: a
    };
  }
  if (figure.ask === 'distance') {
    return {
      prompt: ko ? '$' + a + '$와 $' + b + '$ 사이의 거리는 얼마인가?' : 'What is the distance between $' + a + '$ and $' + b + '$?',
      steps: ko
        ? ['두 점의 차를 구한다.', '거리는 그 차의 절댓값이다.']
        : ['Subtract the two positions.', 'The distance is the absolute value of that difference.'],
      answer: shown(Math.abs(figure.points[0] - figure.points[1]), scale),
      expression: numExpr(shown(Math.max(figure.points[0], figure.points[1]), scale)) + '-' + numExpr(shown(Math.min(figure.points[0], figure.points[1]), scale))
    };
  }
  if (figure.ask === 'greater') {
    return {
      prompt: ko ? '$' + a + '$와 $' + b + '$ 중 어느 수가 더 큰가?' : 'Which is greater, $' + a + '$ or $' + b + '$?',
      steps: ko ? ['수직선에서 더 오른쪽에 있는 수가 더 크다.'] : ['On a number line, the number farther to the right is greater.'],
      answer: shown(Math.max(figure.points[0], figure.points[1]), scale),
      expression: shown(Math.max(figure.points[0], figure.points[1]), scale)
    };
  }
  return null;
}

function speakPie(figure, ko) {
  if (figure.ask === 'part') {
    return {
      prompt: ko ? '$' + figure.whole + '$의 $' + figure.percent + '\\%$는 얼마인가?' : 'What is $' + figure.percent + '\\%$ of $' + figure.whole + '$?',
      steps: ko ? ['백분율을 분수로 바꾼다.', '전체에 그 분수를 곱한다.'] : ['Write the percent as a fraction of $100$.', 'Multiply the whole by that fraction.'],
      answer: String(figure.part),
      expression: figure.whole + '*' + figure.percent + '/100'
    };
  }
  if (figure.ask === 'percent') {
    const slices = equalParts(figure.percent) || { parts: 4, shaded: 1 };
    const one = slices.shaded === 1;
    return {
      prompt: ko
        ? '원을 $' + slices.parts + '$개의 같은 부분으로 나누었고, 그중 $' + slices.shaded + '$부분이 칠해져 있다. 칠해진 부분은 원의 몇 퍼센트인가?'
        : 'The circle is divided into $' + slices.parts + '$ equal parts, and $' + slices.shaded + '$ ' + (one ? 'part is' : 'parts are') + ' shaded. What percent of the circle is shaded?',
      steps: ko
        ? ['반지름이 원을 같은 부분으로 나눈다.', '칠해진 부분의 수를 전체 부분의 수로 나누고 $100$을 곱한다.']
        : ['The radii cut the circle into equal parts.', 'Divide the shaded parts by the number of parts, then multiply by $100$.'],
      answer: String(figure.percent),
      expression: String(figure.percent)
    };
  }
  if (figure.ask === 'whole') {
    return {
      prompt: ko ? '$' + figure.part + '$가 $' + figure.percent + '\\%$라면 전체는 얼마인가?' : '$' + figure.part + '$ is $' + figure.percent + '\\%$ of what number?',
      steps: ko ? ['부분을 백분율로 나눈다.', '그 값에 $100$을 곱한다.'] : ['Divide the part by the percent.', 'Multiply that quotient by $100$.'],
      answer: String(figure.whole),
      expression: figure.part + '*100/' + figure.percent
    };
  }
  return null;
}

function speakProportion(figure, ko) {
  return {
    prompt: ko
      ? '$' + figure.a + '/' + figure.b + ' = ' + figure.c + '/?$에서 빈칸은 얼마인가?'
      : 'What is the missing number in $' + figure.a + '/' + figure.b + ' = ' + figure.c + '/?$?',
    steps: ko
      ? ['같은 비를 유지한다.', '첫 번째 비를 두 번째 비에 맞춘다.']
      : ['The two ratios are equal.', 'Scale the first ratio to the second.'],
    answer: String(figure.d),
    expression: figure.c + '*' + figure.b + '/' + figure.a
  };
}

function speakChange(figure, ko) {
  const up = figure.direction === 'up';
  return {
    prompt: ko
      ? '$' + figure.whole + '$을 $' + figure.percent + '\\%$ ' + (up ? '늘리면' : '줄이면') + ' 얼마가 되는가?'
      : 'What is $' + figure.whole + '$ after a $' + figure.percent + '\\%$ ' + (up ? 'increase' : 'decrease') + '?',
    steps: ko
      ? ['변화율을 전체에 적용한다.', '새 양을 구한다.']
      : ['Apply the percent to the starting amount.', 'That gives the new amount.'],
    answer: String(figure.result),
    expression: figure.whole + '*' + (100 + (up ? figure.percent : -figure.percent)) + '/100'
  };
}

function speakFraction(figure, ko) {
  if (figure.ask === 'sum') {
    const answer = rat(figure.shaded + figure.extra, figure.parts);
    return {
      prompt: ko
        ? '$' + figure.parts + '$칸 중 $' + figure.shaded + '$칸에 $' + figure.extra + '$칸을 더 칠하면 분수는 얼마인가?'
        : 'A bar has $' + figure.parts + '$ equal parts, with $' + figure.shaded + '$ shaded. After shading $' + figure.extra + '$ more, what fraction is shaded?',
      steps: ko
        ? ['칠한 칸을 더한다.', '전체 칸 수로 나눈다.']
        : ['Add the shaded parts.', 'Write that sum over the number of parts.'],
      answer: answer.d === 1 ? String(answer.n) : answer.n + '/' + answer.d,
      expression: '(' + figure.shaded + '+' + figure.extra + ')/' + figure.parts
    };
  }
  const answer = rat(figure.shaded, figure.parts);
  return {
    prompt: ko
      ? '$' + figure.parts + '$칸 중 $' + figure.shaded + '$칸이 칠해졌다. 분수는 얼마인가?'
      : 'What fraction of the $' + figure.parts + '$ equal parts is shaded if $' + figure.shaded + '$ are shaded?',
    steps: ko
      ? ['칠한 칸이 분자이다.', '전체 칸이 분모이다.']
      : ['The shaded parts are the numerator.', 'The equal parts are the denominator.'],
    answer: answer.d === 1 ? String(answer.n) : answer.n + '/' + answer.d,
    expression: figure.shaded + '/' + figure.parts
  };
}

function speakPlane(figure, ko) {
  if (figure.ask === 'point') {
    const answer = figure.x + ', ' + figure.y;
    return {
      prompt: ko ? '표시된 점의 좌표를 쓰시오.' : 'Write the coordinates of the marked point.',
      steps: ko ? ['오른쪽으로 $x$, 위쪽으로 $y$를 읽는다.'] : ['Read across for $x$, then up or down for $y$.'],
      answer: answer,
      expression: answer
    };
  }
  const horizontal = figure.y2 === figure.y;
  const first = horizontal ? figure.x : figure.y;
  const second = horizontal ? figure.x2 : figure.y2;
  const answer = String(Math.abs(second - first));
  return {
    prompt: ko
      ? '$(' + figure.x + ', ' + figure.y + ')$과 $(' + figure.x2 + ', ' + figure.y2 + ')$ 사이의 거리는 얼마인가?'
      : 'What is the distance between $(' + figure.x + ', ' + figure.y + ')$ and $(' + figure.x2 + ', ' + figure.y2 + ')$?',
    steps: ko ? ['두 점은 같은 가로줄 또는 세로줄에 있다.', '그 차의 절댓값이 거리이다.'] : ['The points share a horizontal or vertical line.', 'The distance is the absolute difference of the other coordinate.'],
    answer: answer,
    expression: numExpr(Math.max(first, second)) + '-' + numExpr(Math.min(first, second))
  };
}

function speakSlope(figure, ko) {
  const slope = rat(figure.rise, figure.run);
  const slopeText = slope.d === 1 ? String(slope.n) : slope.n + '/' + slope.d;
  if (figure.ask === 'y') {
    return {
      prompt: ko
        ? '기울기가 $' + slopeText + '$이고 한 점이 $(' + figure.x1 + ', ' + figure.y1 + ')$일 때, $x = ' + figure.x2 + '$에서 $y$는 얼마인가?'
        : 'The slope is $' + slopeText + '$ and one point is $(' + figure.x1 + ', ' + figure.y1 + ')$. What is $y$ when $x = ' + figure.x2 + '$?',
      steps: ko
        ? ['$x$의 변화는 $' + (figure.x2 - figure.x1) + '$이다.', '기울기만큼 $y$가 변한다.']
        : ['The change in $x$ is $' + (figure.x2 - figure.x1) + '$.', 'The slope gives the change in $y$.'],
      answer: String(figure.y2),
      expression: numExpr(figure.y1) + '+(' + figure.x2 + '-' + numExpr(figure.x1) + ')*' + numExpr(figure.rise) + '/' + numExpr(figure.run)
    };
  }
  return {
    prompt: ko
      ? '$(' + figure.x1 + ', ' + figure.y1 + ')$과 $(' + figure.x2 + ', ' + figure.y2 + ')$을 지나는 직선의 기울기는 얼마인가?'
      : 'What is the slope of the line through $(' + figure.x1 + ', ' + figure.y1 + ')$ and $(' + figure.x2 + ', ' + figure.y2 + ')$?',
    steps: ko
      ? ['$y$의 변화를 $x$의 변화로 나눈다.']
      : ['Divide the change in $y$ by the change in $x$.'],
    answer: slopeText,
    expression: '(' + numExpr(figure.y2) + '-' + numExpr(figure.y1) + ')/(' + numExpr(figure.x2) + '-' + numExpr(figure.x1) + ')'
  };
}

function speakLine(figure, ko) {
  if (figure.ask === 'slope') {
    return {
      prompt: ko ? '그려진 직선의 기울기는 얼마인가?' : 'What is the slope of the line?',
      steps: ko ? ['오른쪽으로 $1$칸 갈 때 올라가는 칸 수가 기울기이다.'] : ['The slope is the rise for a run of $1$.'],
      answer: String(figure.m),
      expression: String(figure.m)
    };
  }
  if (figure.ask === 'intercept') {
    return {
      prompt: ko ? '그려진 직선의 $y$절편은 얼마인가?' : 'What is the $y$-intercept of the line?',
      steps: ko ? ['직선이 $y$축과 만나는 높이를 읽는다.'] : ['Read where the line crosses the $y$-axis.'],
      answer: String(figure.b),
      expression: String(figure.b)
    };
  }
  return {
    prompt: ko ? '직선이 그려져 있다. $x = ' + figure.x + '$일 때 $y$는 얼마인가?' : 'The line is drawn. What is $y$ when $x = ' + figure.x + '$?',
    steps: ko
      ? ['$x$에 기울기를 곱한다.', '$y$절편을 더한다.']
      : ['Multiply $x$ by the slope.', 'Add the $y$-intercept.'],
    answer: String(figure.y),
    expression: numExpr(figure.m) + '*' + numExpr(figure.x) + '+' + numExpr(figure.b)
  };
}

function figureGivens(figure, where) {
  const set = new Set();
  const scale = figure.scale || 1;
  const add = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v)) return;
    set.add(String(Math.abs(v)));
  };
  const real = (stored) => stored / scale;
  if (figure.kind === 'array') {
    add(figure.rows);
    add(figure.cols);
    return set;
  }
  if (figure.kind === 'numberline') {
    add(0);
    (figure.points || []).forEach((p) => add(real(p)));
    if (figure.jump) {
      add(real(figure.jump.from));
      add(figure.jump.times);
      if (figure.ask === 'step') add(real(figure.jump.from + figure.jump.by * figure.jump.times));
      else add(real(figure.jump.by));
    }
    return set;
  }
  if (figure.kind === 'pie') {
    if (figure.ask !== 'percent') add(figure.percent);
    if (figure.ask !== 'whole') add(figure.whole);
    if (figure.ask !== 'part') add(figure.part);
    const slices = equalParts(figure.percent);
    if (slices) {
      add(slices.parts);
      add(slices.shaded);
    }
    if (where === 'expression') add(100);
    return set;
  }
  if (figure.kind === 'proportion') {
    add(figure.a);
    add(figure.b);
    add(figure.c);
    return set;
  }
  if (figure.kind === 'ratio') {
    add(figure.left);
    add(figure.right);
    add(figure.copies);
    add((figure.ask === 'left' ? figure.right : figure.left) * figure.copies);
    return set;
  }
  if (figure.kind === 'change') {
    add(figure.whole);
    add(figure.percent);
    if (where === 'expression') {
      add(100);
      add(100 + (figure.direction === 'up' ? figure.percent : -figure.percent));
    }
    return set;
  }
  if (figure.kind === 'fraction') {
    add(figure.parts);
    add(figure.shaded);
    if (figure.extra) add(figure.extra);
    return set;
  }
  if (figure.kind === 'plane') {
    if (figure.ask === 'distance') {
      add(figure.x);
      add(figure.y);
      add(figure.x2);
      add(figure.y2);
    }
    return set;
  }
  if (figure.kind === 'slope') {
    add(figure.x1);
    add(figure.y1);
    add(figure.x2);
    if (figure.ask === 'y') {
      add(figure.rise);
      add(figure.run);
    } else add(figure.y2);
    return set;
  }
  if (figure.kind === 'line') {
    if (figure.ask === 'value') {
      add(figure.m);
      add(figure.b);
      add(figure.x);
    } else if (figure.ask === 'intercept') add(figure.m);
    return set;
  }
  return set;
}

function numberKeys(text) {
  const out = [];
  const re = /-?\d+(?:\.\d+)?/g;
  const s = String(text || '');
  let m;
  while ((m = re.exec(s))) {
    const n = Math.abs(Number(m[0]));
    if (Number.isFinite(n)) out.push(String(n));
  }
  return out;
}

function hasArithmetic(expr) {
  const stripped = String(expr || '').replace(/\s/g, '').replace(/(^|[(,+\-*/])-/g, '$1');
  return /[+\-*/^]/.test(stripped);
}

function sameKeys(a, b) {
  if (a.length !== b.length) return false;
  const left = a.slice().sort();
  const right = b.slice().sort();
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  return true;
}

function readsPicture(figure) {
  if (figure.kind === 'numberline') return figure.ask === 'absolute' || figure.ask === 'read' || figure.ask === 'greater';
  if (figure.kind === 'plane') return figure.ask === 'point';
  if (figure.kind === 'line') return figure.ask === 'slope' || figure.ask === 'intercept';
  if (figure.kind === 'pie') return figure.ask === 'percent';
  return false;
}

function pieRestates(figure, prompt) {
  if (!figure || figure.kind !== 'pie' || figure.ask === 'show' || !figure.ask) return false;
  const keys = numberKeys(prompt);
  const has = (value) => value != null && keys.includes(String(Math.abs(Number(value))));
  if (figure.ask !== 'percent') return true;
  if (has(figure.percent)) return true;
  if (has(figure.part) && has(figure.whole)) return true;
  return false;
}

function keysAllowed(keys, allowed) {
  for (let i = 0; i < keys.length; i++) if (!allowed.has(keys[i])) return false;
  return true;
}

function audit(question) {
  const figure = question && question.figure;
  const base = check(question);
  if (!base.ok) return base;
  if (figure.kind === 'pie' && !equalParts(figure.percent)) return { ok: false, reason: 'pie_inexact' };
  if (pieRestates(figure, question.prompt)) return { ok: false, reason: 'figure_restates' };
  if (!keysAllowed(numberKeys(question.prompt), figureGivens(figure, 'prompt'))) {
    return { ok: false, reason: 'figure_unrelated' };
  }
  const expr = String(question.expression || '').trim();
  if (!expr) return { ok: false, reason: 'figure_unrelated' };
  const exprKeys = numberKeys(expr);
  if (!hasArithmetic(expr)) {
    if (!readsPicture(figure) || !sameKeys(exprKeys, numberKeys(question.answer))) {
      return { ok: false, reason: 'figure_unrelated' };
    }
    return { ok: true };
  }
  if (!exprKeys.length || !keysAllowed(exprKeys, figureGivens(figure, 'expression'))) {
    return { ok: false, reason: 'figure_unrelated' };
  }
  if (figure.kind === 'ratio' && ratio.specified(figure)) {
    const named = ratio.inferred(figure, question.prompt);
    if (named && (named.leftShape !== figure.leftShape || named.rightShape !== figure.rightShape)) {
      return { ok: false, reason: 'ratio_nouns' };
    }
  }
  return { ok: true };
}

function standsAlone(item) {
  return numberKeys(item && item.prompt).length > 0;
}

module.exports = {
  need,
  guide,
  figureSlot,
  requiresFigure,
  requirement,
  lessonFigures,
  conceptFigure,
  normalize,
  check,
  audit,
  pieRestates,
  equalParts,
  standsAlone,
  questionFromFigure,
  renderVisualSvg
};
