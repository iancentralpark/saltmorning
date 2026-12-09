'use strict';

// Keys, not translated or model-supplied SVG, are persisted on ratio figures.
const shapes = {
  star:      ['star', 'stars', '별', '<path d="m0 -9 2.7 5.7 6.3.8-4.6 4.5 1.2 6.3L0 4.2l-5.6 3.1 1.2-6.3L-9-2.5l6.3-.8Z"/>'],
  moon:      ['moon', 'moons', '달', '<path d="M4.6-8.1a9 9 0 1 0 1.3 15.3A9.2 9.2 0 0 1 4.6-8.1Z"/>'],
  square:    ['square', 'squares', '정사각형', '<rect x="-7" y="-7" width="14" height="14"/>'],
  circle:    ['circle', 'circles', '원', '<circle r="8"/>'],
  triangle:  ['triangle', 'triangles', '삼각형', '<path d="m0-8.5 8.5 15h-17Z"/>'],
  rectangle: ['rectangle', 'rectangles', '직사각형', '<rect x="-9" y="-5.5" width="18" height="11"/>'],
  diamond:   ['diamond', 'diamonds', '마름모', '<path d="m0-9 7 9-7 9-7-9Z"/>'],
  heart:     ['heart', 'hearts', '하트', '<path d="M0 8-7 1C-13-6-4-12 0-5 5-12 13-6 7 1Z"/>']
};
// Print the pattern directly inside each tile: no shared SVG id/URL references,
// which can accidentally resolve into a different figure on the same page.
const tiles = {
  redtile:    ['red', '빨간색', '#f3a5a9', 'M-6 2 2-6M-2 6 6-2', '빨간색|빨간|빨강색|빨강|붉은색|붉은|적색'],
  bluetile:   ['blue', '파란색', '#9cc9f1', 'M-5-3H5M-5 1H5M-5 5H5', '파란색|파란|파랑색|파랑|푸른색|푸른|청색'],
  greentile:  ['green', '초록색', '#a8d7ac', 'M-4-5V5M0-5V5M4-5V5', '초록색|초록|녹색'],
  yellowtile: ['yellow', '노란색', '#f6df82', 'M-4-4 4 4M4-4-4 4', '노란색|노란|노랑색|노랑|황색']
};
for (const [k, [en, ko, fill, pattern]] of Object.entries(tiles)) {
  shapes[k] = [en + ' tile', en + ' tiles', ko + ' 타일',
    `<rect x="-7" y="-7" width="14" height="14" fill="${fill}"/><path d="${pattern}" fill="none" stroke="#28313a" stroke-width="1"/>`];
}
function tileLabel(key, ko) { return tiles[key] ? tiles[key][ko ? 1 : 0] : ''; }

const keys = Object.keys(shapes);
const aliases = { crescent: 'moon', 'crescent moon': 'moon', '초승달': 'moon', '별표': 'star', '네모': 'square', '동그라미': 'circle', '원형': 'circle', '세모': 'triangle' };
for (const key of keys) for (const word of [key, ...shapes[key].slice(0, 3)]) aliases[word] = key;
const keyOf = (word) => Object.hasOwn(aliases, word) ? aliases[word] : null;

function specified(figure) {
  const leftShape = keyOf(String(figure.leftShape || '').toLowerCase().trim());
  const rightShape = keyOf(String(figure.rightShape || '').toLowerCase().trim());
  return leftShape && rightShape && leftShape !== rightShape ? { leftShape, rightShape } : null;
}

// Saved figures did not store their nouns. Bind them only with actual evidence:
// matching counted nouns or an explicitly ordered ratio. Merely mentioning two
// objects (or mentioning the requested object first) does not establish order.
const enNouns = /\b(?:crescent\s+moons?|crescents?|stars?|moons?|squares?|circles?|triangles?|diamonds?|rectangles?|hearts?)\b/gi;
const koNouns = /(?<![가-힣])(?:정사각형|직사각형|동그라미|초승달|삼각형|마름모|별표|세모|네모|하트|원형|별|달|원)(?=$|[^가-힣]|(?:에서|으로|에는|마다|보다|하고|와|과|의|이|가|은|는|을|를|에|당|들)(?![가-힣])|모양)/gu;
const words = ['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];

function inferred(figure, text) {
  if (!text) return null;
  let src = String(text).toLowerCase().replace(/\\(?:text|mathrm)\{([^{}]*)\}/g, '$1')
    .replace(/\\[,;!]/g, ' ').replace(/\\(?:colon|mathbin\{:\})/g, ':').replace(/[$\\]/g, '');
  // Match a color only when it qualifies a tile, not for balls, counters, etc.
  src = src.replace(/\b(red|blue|green|yellow)\s+(and|to)\s+(?=(red|blue|green|yellow)\s+tiles?\b)/g, '$1 tiles $2 ');
  for (const [key, [en, , , , ko]] of Object.entries(tiles)) {
    src = src.replace(new RegExp(`\\b${en}\\s+tiles?\\b`, 'g'), '@' + key + '@')
      .replace(new RegExp(`(?<![가-힣])(?:${ko})\\s*타일`, 'gu'), '@' + key + '@');
  }
  src = src
    .replace(enNouns, (w) => '@' + (w.startsWith('crescent') ? 'moon' : keyOf(w)) + '@')
    .replace(koNouns, (w) => '@' + keyOf(w) + '@')
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g, (w) => String(words.indexOf(w) + 1))
    .replace(/(한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)(?=\s*개)/g, (w) => String(['한','두','세','네','다섯','여섯','일곱','여덟','아홉','열'].indexOf(w) + 1));
  const nouns = [...new Set(Array.from(src.matchAll(/@([a-z]+)@/g), (m) => m[1]))];
  if (nouns.length !== 2 || !nouns.every((k) => keys.includes(k))) return null;
  const orders = new Set();
  function record(first, second, n, m) {
    if (first === second) return;
    if (n == null) { orders.add(first); return; }
    if (n > 0 && n * figure.right === m * figure.left) orders.add(first);
    else if (m > 0 && n * figure.left === m * figure.right) orders.add(second);
    else orders.add('conflict');
  }
  // Anchor the names to the ordered phrase, not their first occurrence in the prompt.
  const ordered = /@([a-z]+)@\s*(?:to|대|:|와|과|and)\s*@([a-z]+)@/g;
  for (const m of src.matchAll(ordered)) {
    const before = src.slice(0, m.index);
    const after = src.slice(m.index + m[0].length);
    const ratioPrefix = after.match(/^\s*(?:의\s*(?:개수\s*)?비(?:율)?|(?:are in|in|have|with)\s+(?:a|the)\s+ratio|(?:are in|in)\s+a(?=\s+\d+\s*:\s*\d+\s+ratio))/);
    if (!ratioPrefix && !/ratio\s+(?:of|between)\s*$/i.test(before) && !/@\s*(?:대|:)\s*@/.test(m[0]) &&
        !/^(?:은|는|이|가|을|를)?\s*\d+\s*[:대]\s*\d+\s*(?:의\s*)?비/.test(after)) continue;
    const amounts = after.slice(ratioPrefix ? ratioPrefix[0].length : 0).match(/^\s*(?:(?:is|was|of|=|는|은|이|가|을|를)\s*)?(\d+)\s*(?::|to|대)\s*(\d+)/);
    record(m[1], m[2], amounts && +amounts[1], amounts && +amounts[2]);
  }
  const counts = new Map(nouns.map((k) => [k, new Set()]));
  for (const m of src.matchAll(/\bfor (?:each|every) @([a-z]+)@/g)) counts.get(m[1]).add(1);
  for (const m of src.matchAll(/\b(\d+)\s*(?:개의\s*|(?:red|blue|green|yellow|white|black)\s+)?@([a-z]+)@/g)) counts.get(m[2]).add(+m[1]);
  for (const m of src.matchAll(/@([a-z]+)@\s*(?:모양\s*)?(\d+)\s*개/g)) counts.get(m[1]).add(+m[2]);
  if (figure.left !== figure.right) {
    for (const first of nouns) {
      const second = nouns.find((k) => k !== first);
      if (counts.get(first).has(figure.left) && counts.get(second).has(figure.right)) orders.add(first);
    }
  }
  // Some saved prompts name the two kinds but give no separate per-kind counts.
  // The explicitly requested noun binds the figure's stored "ask" side.
  for (const [pattern, sideIndex, nounIndex] of [
    [/@([a-z]+)@\s+(?:are |is )?on the (left|right)\b/g, 2, 1],
    [/(왼쪽|오른쪽)(?:에|에는|은|는)?\s*@([a-z]+)@/g, 1, 2]
  ]) {
    for (const m of src.matchAll(pattern)) {
      orders.add(['left', '왼쪽'].includes(m[sideIndex]) ? m[nounIndex] : nouns.find((k) => k !== m[nounIndex]));
    }
  }
  if (!orders.size && ['left', 'right'].includes(figure.ask) && /@[a-z]+@\s*(?:and|와|과|to|대|:)\s*@[a-z]+@/.test(src)) {
    for (const re of [/\bhow many @([a-z]+)@(?=\s*(?:[?]|are\b|will\b|would\b|do\b|in\b))/g, /@([a-z]+)@(?:의\s*개수|의\s*수|\s*개수)?(?:는|은|가|이)?\s*(?:모두\s*|총\s*)?몇\s*개/g]) {
      for (const target of src.matchAll(re)) orders.add(figure.ask === 'left' ? target[1] : nouns.find((k) => k !== target[1]));
    }
  }
  if (orders.size !== 1 || orders.has('conflict')) return null;
  const [leftShape] = orders;
  return { leftShape, rightShape: nouns.find((k) => k !== leftShape) };
}

function name(key, n, ko) { return shapes[key][ko ? 2 : n === 1 ? 0 : 1]; }

function caption(f, ko) {
  const a = name(f.leftShape, f.left, ko), b = name(f.rightShape, f.right, ko);
  const base = ko ? `한 묶음에는 ${a} ${f.left}개와 ${b} ${f.right}개가 있다. 이 순서로 나타낸 비는 $${f.left}:${f.right}$이다.`
    : `One group has ${f.left} ${a} and ${f.right} ${b}. In that order, the ratio is $${f.left}:${f.right}$.`;
  if (f.copies === 1) return base;
  const equivalent = `$${f.left * f.copies}:${f.right * f.copies}$`;
  return base + (ko ? ` ${f.copies}묶음의 비는 ${equivalent}이다.` : ` With ${f.copies} groups, the equivalent ratio is ${equivalent}.`);
}

function question(f, ko) {
  const left = f.ask === 'left';
  const side = left ? f.left : f.right;
  const given = (left ? f.right : f.left) * f.copies;
  const noun = (side, n) => f[side + 'Shape'] ? name(f[side + 'Shape'], n, ko)
    : ko ? (side === 'left' ? '왼쪽 표시' : '오른쪽 표시') : `${side}-hand ${n === 1 ? 'mark' : 'marks'}`;
  const target = noun(f.ask, 2), known = noun(left ? 'right' : 'left', given);
  const a = noun('left', f.left), b = noun('right', f.right);
  const prompt = ko
    ? `한 묶음에는 ${a} $${f.left}$개와 ${b} $${f.right}$개가 있다. 같은 묶음이 $${f.copies}$개이면 ${known} 개수는 $${given}$개이다. 이때 ${target} 개수는 모두 몇 개인가?`
    : `One group has $${f.left}$ ${a} and $${f.right}$ ${b}. In $${f.copies}$ such groups there are $${given}$ ${known}. How many ${target} are there?`;
  return {
    prompt,
    steps: ko ? [`한 묶음에 있는 ${target} 개수는 $${side}$개이다.`, `묶음 수만큼 곱한다: $${side} \\times ${f.copies}$.`]
      : [`Count the ${target} in one group: $${side}$.`, `Multiply that count by the $${f.copies}$ groups.`],
    answer: String(side * f.copies), expression: `${side}*${f.copies}`
  };
}

function icon(key) {
  // Without a trustworthy binding use count marks, not guessed object silhouettes.
  return key ? shapes[key][3] : '<path d="M0-7V7" stroke-width="2.4"/>';
}

module.exports = { keys, specified, inferred, caption, question, icon, tileLabel };
