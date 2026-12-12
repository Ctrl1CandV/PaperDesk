import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { projectRoot } from '../../server/content/validation.mjs';

async function fixture(t) {
  const cache = join(projectRoot, '.cache');
  await mkdir(cache, { recursive: true });
  const root = await mkdtemp(join(cache, 'test-product-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const file of ['scripts/content/initialize.mjs', 'server/workspace-id.mjs', 'templates/empty-content']) {
    await cp(join(projectRoot, file), join(root, file), { recursive: true });
  }
  const initialize = () => {
    const result = spawnSync(process.execPath, ['scripts/content/initialize.mjs'], { cwd: root, windowsHide: true });
    assert.equal(result.status, 0);
  };
  const { workspaceId } = await import(pathToFileURL(join(root, 'server/workspace-id.mjs')).href);
  return { root, initialize, workspaceId };
}

test('first install creates an empty library once and separates independent checkouts', async t => {
  const first = await fixture(t);
  first.initialize();
  const id = first.workspaceId();
  assert.match(id, /^[a-f0-9]{32}$/);
  const catalog = join(first.root, 'content/catalog.json');
  assert.deepEqual(JSON.parse(await readFile(catalog, 'utf8')).entries, []);
  assert.deepEqual(JSON.parse(await readFile(join(first.root, 'content/exploration.json'), 'utf8')).lenses, []);
  const synthetic = 'SYNTHETIC unfinished local changes';
  await writeFile(catalog, synthetic);
  first.initialize();
  assert.equal(await readFile(catalog, 'utf8'), synthetic);
  assert.equal(first.workspaceId(), id);
  const second = await fixture(t);
  assert.notEqual(second.workspaceId(), id);
  await writeFile(join(second.root, 'private/workspace-id'), 'SYNTHETIC broken identity');
  assert.throws(second.workspaceId, /书库标识/);
});

test('exported workflow references point to the shipped files with matching bytes', async () => {
  const refs = JSON.parse(await readFile(join(projectRoot, 'src/research/workflow-refs.json'), 'utf8'));
  assert.ok(refs.length);
  for (const ref of refs) {
    const bytes = await readFile(join(projectRoot, ref.path));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), ref.sha256);
  }
});
