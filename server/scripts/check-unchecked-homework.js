#!/usr/bin/env node
const assert = require('assert');
const {
  uncheckedAutoCutoff,
  isUncheckedLeftover,
  planUncheckedActions
} = require('../src/homeworkUnchecked');

const today = '2026-12-09';
assert.strictEqual(uncheckedAutoCutoff(today), '2026-12-02');
assert.strictEqual(uncheckedAutoCutoff('2026-03-01'), '2026-02-22');

function item(over) {
  return Object.assign({
    itemId: 'HW_1',
    studentId: 's1',
    assignedDate: '2026-11-20',
    completed: false,
    checkOutcome: '',
    fixNote: ''
  }, over);
}

assert.strictEqual(isUncheckedLeftover(item({ assignedDate: today }), today, '2026-12-08'), false);
assert.strictEqual(isUncheckedLeftover(item({ assignedDate: '2026-12-08' }), today, '2026-12-08'), false);
assert.strictEqual(isUncheckedLeftover(item({ checkOutcome: 'not_done' }), today, '2026-12-08'), false);
assert.strictEqual(isUncheckedLeftover(item({ checkOutcome: 'done' }), today, '2026-12-08'), false);
assert.strictEqual(isUncheckedLeftover(item({ completed: true }), today, '2026-12-08'), false);
assert.strictEqual(isUncheckedLeftover(item({ fixNote: 'redo p.3' }), today, '2026-12-08'), false);
assert.strictEqual(isUncheckedLeftover(item({ isManual: true }), today, '2026-12-08'), false);
assert.strictEqual(isUncheckedLeftover(item({ itemId: 'MPH_9' }), today, '2026-12-08'), false);
assert.strictEqual(isUncheckedLeftover(item(), today, '2026-12-08'), true);
assert.strictEqual(isUncheckedLeftover(item(), today, ''), true);

const plan = planUncheckedActions([
  item({ itemId: 'old', assignedDate: '2026-12-02' }),
  item({ itemId: 'older', assignedDate: '2026-11-01' }),
  item({ itemId: 'young', assignedDate: '2026-12-03' }),
  item({ itemId: 'latest', assignedDate: '2026-12-08' }),
  item({ itemId: 'today', assignedDate: today }),
  item({ itemId: 'missed', assignedDate: '2026-11-15', checkOutcome: 'not_done' })
], { today: today, newestPastDate: '2026-12-08' });

assert.strictEqual(plan.cutoff, '2026-12-02');
assert.deepStrictEqual(plan.stale.map(function (e) { return e.itemId; }), ['old', 'older']);
assert.deepStrictEqual(plan.fresh.map(function (e) { return e.itemId; }), ['young']);
assert.strictEqual(plan.unchecked.some(function (e) { return e.itemId === 'latest'; }), false);
assert.strictEqual(plan.unchecked.some(function (e) { return e.itemId === 'missed'; }), false);

const boundary = planUncheckedActions([
  item({ itemId: 'on-cutoff', assignedDate: '2026-12-02' }),
  item({ itemId: 'day-after', assignedDate: '2026-12-03' })
], { today: today, newestPastDate: '2026-12-08' });
assert.deepStrictEqual(boundary.stale.map(function (e) { return e.itemId; }), ['on-cutoff']);
assert.deepStrictEqual(boundary.fresh.map(function (e) { return e.itemId; }), ['day-after']);

console.log('unchecked homework rules ok');
