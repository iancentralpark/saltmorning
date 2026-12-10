'use strict';

const assert = require('assert');
const { studentDisplayName } = require('../src/services/studentRegistryService');

assert.strictEqual(studentDisplayName({
  preferredName: 'Gildong',
  englishName: 'Gildong Hong',
  koreanName: '홍길동'
}), 'Gildong Hong');

assert.strictEqual(studentDisplayName({
  preferredName: 'Johnny',
  englishName: 'Gildong Hong'
}), 'Johnny Hong');

assert.strictEqual(studentDisplayName({
  preferredName: '길동',
  koreanName: '홍길동',
  englishName: 'Gildong Hong'
}), '홍 길동');

assert.strictEqual(studentDisplayName({
  preferredName: '민수',
  koreanName: '남궁민수'
}), '남궁 민수');

assert.strictEqual(studentDisplayName({
  preferredName: 'Gildong Hong',
  englishName: 'Gildong Hong'
}), 'Gildong Hong');

assert.strictEqual(studentDisplayName({
  preferredName: '홍길동',
  koreanName: '홍길동'
}), '홍길동');

assert.strictEqual(studentDisplayName({
  englishName: 'Gildong Hong',
  koreanName: '홍길동'
}), 'Gildong Hong');

assert.strictEqual(studentDisplayName({ koreanName: '홍길동' }), '홍길동');
assert.strictEqual(studentDisplayName({}, 'Legacy Name'), 'Legacy Name');
assert.strictEqual(studentDisplayName({ preferredName: '  ' }, 'Legacy'), 'Legacy');

console.log('student names ok');
