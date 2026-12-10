'use strict';

const assert = require('assert');
const registry = require('../src/services/classRegistryService');

const add = registry.planHomeroomIds('C001, C003', 'C010', true);
assert.strictEqual(add.changed, true);
assert.strictEqual(add.value, 'C001, C003, C010');

const same = registry.planHomeroomIds('C001, C010', 'C010', true);
assert.strictEqual(same.changed, false);
assert.ok(same.value.split(',').map((s) => s.trim()).includes('C010'));

const remove = registry.planHomeroomIds('C001, C010', 'C010', false);
assert.strictEqual(remove.changed, true);
assert.strictEqual(remove.value, 'C001');

const clear = registry.planHomeroomIds('C010', 'C010', false);
assert.strictEqual(clear.changed, true);
assert.strictEqual(clear.value, '');

const untouched = registry.planHomeroomIds('', 'C010', false);
assert.strictEqual(untouched.changed, false);
assert.strictEqual(untouched.value, '');

console.log('class homeroom ids ok');
