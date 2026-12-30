const assert = require('node:assert/strict');
const { test } = require('node:test');
const { literalMatches } = require('../src/note-find.js');

test('current-note query is literal and case-insensitive', () => {
  assert.deepEqual(literalMatches('C++ c++ C--', 'C++'), [{ start: 0, end: 3 }, { start: 4, end: 7 }]);
  assert.deepEqual(literalMatches('a.b aXb', 'a.b'), [{ start: 0, end: 3 }]);
  assert.deepEqual(literalMatches('test[1] test[2]', '[1]'), [{ start: 4, end: 7 }]);
});
test('Unicode offsets match DOM UTF-16 ranges', () => {
  assert.deepEqual(literalMatches('🌙 微生物 微生物', '微生物'), [{ start: 3, end: 6 }, { start: 7, end: 10 }]);
  assert.deepEqual(literalMatches('🌙x🌙', '🌙'), [{ start: 0, end: 2 }, { start: 3, end: 5 }]);
});
test('empty and missing queries have no matches', () => {
  assert.deepEqual(literalMatches('abc', ''), []);
  assert.deepEqual(literalMatches('abc', 'xyz'), []);
});
test('navigation count is not limited by the visual highlight cap', () => {
  assert.equal(literalMatches('x '.repeat(2500), 'x').length, 2500);
});
