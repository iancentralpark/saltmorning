#!/usr/bin/env node
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { buildPlacementItem } = require('../src/vocabLearningService');

(async () => {
  for (const ability of [3, 5, 8, 10]) {
    const counts = {};
    const samples = [];
    for (let i = 0; i < 40; i++) {
      const item = await buildPlacementItem({
        abilityGrade: ability,
        questionIndex: i,
        avoidWordIds: []
      });
      if (item.done) continue;
      counts[item.type] = (counts[item.type] || 0) + 1;
      if (samples.length < 5) {
        samples.push(item.type + ':' + (item.word && item.word.word) + ' | ' + String(item.prompt || '').slice(0, 50));
      }
    }
    console.log('ability', ability, counts);
    samples.forEach(function (s) { console.log('  ', s); });
  }
})().catch(function (e) {
  console.error(e);
  process.exit(1);
});
