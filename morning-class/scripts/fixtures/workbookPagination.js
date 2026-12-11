'use strict';

// Each natural prompt label occurs once, so the PDF text is an independent
// oracle for question membership (no test markers inserted into the HTML).
const labels = [
  'Tiles Bracelets Juice Buttons Ribbons Posters Banners Pennants Tickets Packets Badges Stickers'.split(' '),
  'Mosaic Library Garden Orchard Gallery Museum Bookshop Studio Lunchroom Auditorium Cafeteria Exhibition'.split(' ')
];

function chapter(percent) {
  const index = Number(percent);
  const id = percent ? 'pa-c05' : 'pa-c04';
  const questions = labels[index].map((tag, i) => {
    const section = i < 8 ? 'guided' : 'basic';
    const whole = 40 + 4*i, pct = [25, 50, 75][i%3], copies = 2 + i%5;
    const left = 2 + i%3, right = i === 0 ? 5 : 3 + i%3;
    const prompt = percent ? `The club records ${whole} votes. What number is $${pct}\\%$ of the votes?`
      : i === 6 ? `One group has ${left} blue tiles and ${right} yellow tiles. How many yellow tiles are in ${copies} groups?`
        : `For every ${left} blue tiles there are ${right} yellow tiles. There are ${copies} groups. How many yellow tiles are needed?`;
    const figure = section === 'guided' && (percent ? i < 4 : i >= 5) ? (percent
      ? { kind: 'pie', whole, percent: pct, ask: 'part' }
      : { kind: 'ratio', left, right, copies, ask: 'right', caption: 'Count the pieces of each kind in a single group. The picture repeats the same arrangement for every group. Compare your two totals to the original ratio.' }) : null;
    return {
      id: `${id}-${i+1}`, section, prompt: `${tag}. ${prompt}`, figure,
      hint: section === 'guided' && (percent || i !== 6) ? (percent ? 'Identify the whole, then multiply by the shaded fraction.' : 'Start with one group, then scale both terms by the same factor.') : '',
      steps: percent ? [`Write the rate as $${pct}/100$.`, 'Multiply the whole by the fraction.', 'Check the part against the whole.']
        : ['Identify one set.', `Multiply by $${copies}$.`, 'Compare the original and new ratios.', 'Check the number of groups.'].slice(0, 2+i%3),
      answer: String(percent ? whole*pct/100 : right*copies), verification: { status: 'verified' }
    };
  });
  return {
    chapter: { id, number: 4 + index, title: percent ? 'Percent of a Whole' : 'Ratios and Proportions', unitTitle: 'Relationships and rates', curriculumTitle: 'Pre-Algebra', gradeBand: '6-8', checkMode: 'numeric' },
    introduction: percent ? 'Read shaded regions as parts of the whole, then use a fraction to calculate the corresponding quantity.' : 'For every two blue tiles there are five yellow tiles. We can apply the same comparison to larger groups without changing the ratio.',
    objectives: (percent ? ['Express a percent as a fraction out of 100.', 'Use a known part to reconstruct a whole.'] : ['Represent equivalent ratios with equal groups.', 'Compare two quantities using a common scale.']).map(text => ({ text })),
    lessonFigures: [percent ? { kind: 'pie', whole: 80, percent: 25, ask: 'show', caption: 'One of the four equal sectors is shaded.' } : { kind: 'ratio', left: 2, right: 3, copies: 2, ask: 'show', caption: 'Each set repeats the same two colors.' }],
    concepts: [{ title: percent ? 'Parts per hundred' : 'Equivalent ratios', body: percent ? 'A percent represents a fraction with denominator $100$. Twenty-five percent is one quarter.' : 'Multiplying both terms by the same number keeps the comparison unchanged.' }],
    definitions: [{ term: percent ? 'Whole' : 'Scale factor', meaning: percent ? 'The entire quantity before it is divided.' : 'A multiplier applied to both quantities.' }],
    rules: [{ name: percent ? 'Find the part' : 'Scale both sides', formula: percent ? '$p = (r/100)w$' : '$a:b = ka:kb$' }],
    examples: [percent ? { prompt: 'A quarter of the 80 seats are reserved. How many seats is that?', steps: ['Write the fraction as $1/4$.', 'Divide $80$ by $4$.'], answer: '20 seats' } : { prompt: 'A mosaic uses 2 blue pieces for every 3 yellow pieces. If it has 8 blue pieces, how many are yellow?', steps: ['Find the scale factor $8/2=4$.', 'Multiply the second term by $4$.'], answer: '12 yellow pieces' }],
    questions
  };
}

function workbook(layout = {}) {
  return { title: 'Ratios, Proportions and Percents', language: 'en', theme: 'salt', layout, parts: [chapter(false), chapter(true)] };
}

module.exports = { labels, workbook };
