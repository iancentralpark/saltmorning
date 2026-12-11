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
  const result = await service.runVolumeSequence(units, {
    hasDocument: async (unit) => have.has(unit.number),
    generate: async (unit) => {
      ran.push(unit.code);
      if (unit.code === '003') throw new Error('sample failure');
    }
  });
  if (result.skipped.join() !== '002') throw new Error('skip ' + result.skipped);
  if (result.made.join() !== '001') throw new Error('made ' + result.made);
  if (!result.failed.length || result.failed[0].code !== '003') throw new Error('failed ' + JSON.stringify(result.failed));
  if (ran.join() !== '001,003') throw new Error('order ' + ran);
  console.log(JSON.stringify(result));
}()).catch((err) => {
  console.error(err);
  process.exit(1);
});
