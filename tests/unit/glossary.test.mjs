import test from 'node:test';
import assert from 'node:assert/strict';
import { validateGlossary, termMatcher, splitTerms, termsIn } from '../../shared/glossary.mjs';

// Synthetic glossary entries for tests only; not reviewed content.
const entry = (id, aliases, extra = {}) => ({ id, term: aliases[0], aliases, field: '合成测试 · 示例', explain: '仅用于测试的合成解释。', ...extra });
const synthetic = { schemaVersion: 1, entries: [
  entry('syn-syn', ['SYN', '合成词条'], { full: 'Synthetic Alias Example' }),
  entry('syn-self-syn', ['Self-SYN']),
  entry('syn-xyz', ['Xyz'], { guide: '/read/synthetic-guide/1#u01' }),
] };

test('synthetic glossary validates and rejects duplicate aliases and unresolved guide links', () => {
  assert.equal(validateGlossary(synthetic, (id, revision, unit) => id === 'synthetic-guide' && revision === 1 && unit === 'u01'), 3);
  assert.throws(() => validateGlossary({ schemaVersion: 1, entries: [entry('a-1', ['XYZ']), entry('a-2', ['XYZ'])] }), /alias "XYZ"/);
  assert.throws(() => validateGlossary(synthetic, () => false), /guide does not resolve/);
  assert.throws(() => validateGlossary({ schemaVersion: 1, entries: [{ ...entry('a-3', ['ABC']), extra: 1 }] }), /unknown field/);
});

test('matcher respects word boundaries and prefers longer aliases', () => {
  const matcher = termMatcher(synthetic.entries);
  assert.deepEqual(termsIn('Self-SYN 与 SYN 不同；SYNAS 不是 SYN 的别名，Xyzs 也不算。', matcher), ['syn-self-syn', 'syn-syn']);
  assert.deepEqual(termsIn('合成词条（SYN）', matcher), ['syn-syn']);
});

test('only the first mention of each term in a section is marked', () => {
  const matcher = termMatcher(synthetic.entries);
  const seen = new Set();
  const first = splitTerms('SYN 先出现，SYN 再出现。', matcher, seen);
  assert.deepEqual(first.filter(part => part.id).map(part => part.text), ['SYN']);
  assert.equal(first.map(part => part.text).join(''), 'SYN 先出现，SYN 再出现。');
  assert.deepEqual(splitTerms('后文的 SYN 与 Xyz。', matcher, seen).filter(part => part.id).map(part => part.id), ['syn-xyz']);
});
