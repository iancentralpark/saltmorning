'use strict';

const service = require('../src/services/grammarTextbook/service');

(async function main() {
  const units = [
    { number: 1, code: '001' },
    { number: 2, code: '002' },
    { number: 3, code: '003' }
  ];
  const have = new Set([2]);
  const ran = [];
  const tries = {};
  const result = await service.runVolumeSequence(units, {
    hasDocument: async (unit) => have.has(unit.number),
    generate: async (unit) => {
      ran.push(unit.code);
      tries[unit.code] = (tries[unit.code] || 0) + 1;
      if (unit.code === '003' && tries[unit.code] < 3) throw new Error('sample failure');
    }
  });
  if (result.skipped.join() !== '002') throw new Error('skip ' + result.skipped);
  if (result.made.join() !== '001,003') throw new Error('made ' + result.made);
  if (result.failed.length) throw new Error('failed ' + JSON.stringify(result.failed));
  if (ran.join() !== '001,003,003,003') throw new Error('order ' + ran);
  let blows = 0;
  const stuck = await service.runVolumeSequence([{ number: 9, code: '009' }], {
    attempts: 2,
    hasDocument: async () => false,
    generate: async () => {
      blows += 1;
      throw new Error('sample failure');
    }
  });
  if (blows !== 2 || stuck.failed.length !== 1 || stuck.failed[0].code !== '009') {
    throw new Error('gave up early ' + blows + ' ' + JSON.stringify(stuck.failed));
  }
  if (stuck.made.length) throw new Error('stuck unit was marked made');
  console.log(JSON.stringify({ recovered: result, stuck: stuck.failed }));
}()).catch((err) => {
  console.error(err);
  process.exit(1);
});
