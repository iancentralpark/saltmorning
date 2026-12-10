'use strict';

const assert = require('assert');
const { studentDisplayName } = require('../src/services/studentRegistryService');

assert.strictEqual(studentDisplayName({
  preferredName: 'Gildong',
  englishName: 'Gildong Hong',
  koreanName: '홍길동'
}), 'Gildong');

assert.strictEqual(studentDisplayName({
  englishName: 'Gildong Hong',
  koreanName: '홍길동'
}), 'Gildong Hong');

assert.strictEqual(studentDisplayName({ koreanName: '홍길동' }), '홍길동');
assert.strictEqual(studentDisplayName({}, 'Legacy Name'), 'Legacy Name');
assert.strictEqual(studentDisplayName({ preferredName: '  ' }, 'Legacy'), 'Legacy');

console.log('student names ok');
