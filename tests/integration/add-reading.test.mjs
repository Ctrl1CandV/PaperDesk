import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveInputDirectory } from '../../server/content/import.mjs';
import { projectRoot, validateContent } from '../../server/content/validation.mjs';

// Synthetic readings only. Exercise the CLI from a disposable project without touching a user's library.
async function project(t) {
  await mkdir(path.join(projectRoot, '.cache'), { recursive: true });
  const cache = await resolveInputDirectory(projectRoot, '.cache');
  const rootDir = await mkdtemp(path.join(cache, 'test-add-reading-'));
  t.after(async () => {
    assert.equal(path.dirname(rootDir), cache);
    assert.match(path.basename(rootDir), /^test-add-reading-/u);
    await rm(rootDir, { recursive: true, force: true });
  });
  await cp(path.join(projectRoot, 'templates/empty-content'), path.join(rootDir, 'content'), { recursive: true });
  for (const file of [
    'scripts/content/add-reading.mjs', 'scripts/content/build-index.mjs', 'scripts/content/validate.mjs',
    'server/content/import.mjs', 'server/content/validation.mjs', 'server/content/brief-validation.mjs',
    'server/content/translations.mjs', 'server/content/presentations.mjs', 'shared/content-policy.mjs',
    'shared/package-path.mjs', 'shared/reading-assignments.mjs', 'shared/glossary.mjs', 'schemas',
  ]) await cp(path.join(projectRoot, file), path.join(rootDir, file), { recursive: true });
  await mkdir(path.join(rootDir, 'src/content'), { recursive: true });
  await mkdir(path.join(rootDir, 'incoming'));
  const file = 'incoming/合成 文本.md';
  function run(script, args, expected = 0) {
    const result = spawnSync(process.execPath, ['scripts/content/' + script + '.mjs', ...args], {
      cwd: rootDir, encoding: 'utf8', windowsHide: true,
    });
    assert.equal(result.status, expected, result.stderr);
    return expected ? result.stderr : result.stdout;
  }
  return {
    rootDir,
    write: body => writeFile(path.join(rootDir, file), body),
    read: name => readFile(path.join(rootDir, name), 'utf8'),
    validate: () => run('validate', []),
    add: ({ id = 'synthetic-a', title = '合成文本 A', source = 'https://example.org/a', input = file, flags = [] } = {}, expected) =>
      run('add-reading', ['--file', input, '--id', id, '--title', title, '--source', source, ...flags], expected),
  };
}

test('preview and append two synthetic readings while preserving the first revision and empty research seed', async t => {
  const { rootDir, write, read, add, validate } = await project(t);
  const before = await read('content/catalog.json');
  const seed = await read('content/exploration.json');
  const source = 'https://arxiv.org/abs/9912.99999v4';
  const body = '# 合成文本 A\n\n## 甲\n\n[来源][ref] 与 [补充](https://example.org/b)。\n\n## 乙\n\n[另一处][ref]\n\n[ref]: ' + source + '\n';
  await write(body);
  assert.match(add({ source }), /预演/u);
  assert.equal(await read('content/catalog.json'), before);
  assert.deepEqual(await readdir(path.join(rootDir, 'src/content')), []);
  await assert.rejects(read('content/guides/synthetic-a/1/body.md'), { code: 'ENOENT' });

  assert.match(add({ source, flags: ['--paper-title', 'Synthetic A', '--purpose', '合成测试', '--locator', '第 2 节', '--apply'] }), /\/read\/synthetic-a\/1/u);
  const firstMetadata = await read('content/guides/synthetic-a/1/guide.json');
  const first = JSON.parse(firstMetadata);
  assert.equal(first.source.version, 'v4');
  assert.equal(first.paperTitle, 'Synthetic A');
  assert.equal(first.purpose, '合成测试');
  assert.deepEqual(first.coverage.sections, ['第 2 节']);
  assert.deepEqual(first.citations.map(item => [item.role, item.labels]), [['primary', ['来源', '另一处']], ['background', ['补充']]]);
  assert.deepEqual(first.units.map(unit => unit.heading), [null, '甲', '乙']);
  assert.match(validate(), /1 guides/u);

  const secondSource = 'https://example.org/paper?q=1&v=2#p3';
  await write('仅用于合成测试的第二篇正文。');
  add({ id: 'synthetic-b', title: '合成文本 *B* (2)', source: secondSource, flags: ['--apply'] });
  assert.match(validate(), /2 guides/u);
  const { catalog, guides } = await validateContent({ rootDir });
  assert.deepEqual(catalog.currentRevisions, { 'synthetic-a': 1, 'synthetic-b': 1 });
  assert.deepEqual(catalog.entries.map(entry => entry.recommendation.rank), [1, 2]);
  assert.equal(await read('content/guides/synthetic-a/1/guide.json'), firstMetadata);
  assert.equal(guides[0].body, body);
  assert.equal(await read('content/exploration.json'), seed);
  assert.equal(guides[1].links[0].url, secondSource);
  assert.equal(guides[1].metadata.title, '合成文本 *B* (2)');
  const index = JSON.parse(await read('src/content/catalog-index.json'));
  assert.deepEqual(index.currentRevisions, catalog.currentRevisions);
  assert.match(add({ flags: ['--apply'] }, 1), /已存在/u);
  assert.equal((await validateContent({ rootDir })).guides[0].body, body);
  assert.deepEqual(await readdir(path.join(rootDir, '.cache')), []);
});

test('reject invalid or unsafe Markdown and paths without publishing any part of the reading', async t => {
  const { rootDir, write, read, add } = await project(t);
  const before = await read('content/catalog.json');
  for (const [markdown, reason] of [
    ['# 合成文本 A\n', /正文/u],
    ['# 另一个标题\n\n合成正文。', /--title/u],
    ['合成正文。<script>alert(0)</script>', /raw HTML/u],
    ['合成正文。[链接](javascript:alert)', /HTTP\(S\)/u],
    [Buffer.from([0xff, 0xff]), /UTF-8/u],
  ]) {
    await write(markdown);
    assert.match(add({ flags: ['--apply'] }, 1), reason);
  }
  await write('合成正文。');
  for (const invalid of [{ input: '../outside.md' }, { id: '../escape' }, { source: 'file:///invalid' }]) {
    add({ ...invalid, flags: ['--apply'] }, 1);
  }
  assert.equal(await read('content/catalog.json'), before);
  assert.deepEqual(await readdir(path.join(rootDir, 'src/content')), []);
  assert.deepEqual(await readdir(path.join(rootDir, '.cache')), []);
});
