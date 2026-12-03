import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { once } from 'node:events';
import { request } from 'node:http';
import { createAiServer } from '../../server/http/server.mjs';

test('talk-notes workspace API saves, reloads and cleans up per-section presentation notes', async () => {
  const cache = resolve('.cache/test-workspaces');
  await mkdir(cache, { recursive: true });
  const directory = await mkdtemp(join(cache, 'talk-notes-http-'));
  const notesDir = join(directory, 'talk-notes');
  const server = createAiServer({
    config: {},
    content: {},
    store: null,
    workspaceDirectory: join(directory, 'explorations'),
    talkNotesDirectory: notesDir,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const call = (path, { method = 'GET', token, host = '127.0.0.1:4173', origin = 'http://127.0.0.1:4173', body } = {}) => new Promise((resolveReq, rejectReq) => {
    const req = request({
      host: '127.0.0.1',
      port: server.address().port,
      path,
      method,
      headers: {
        host,
        origin,
        ...(token ? { 'x-paperdesk-token': token } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
    }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolveReq({ status: res.statusCode, data: JSON.parse(text) }));
    });
    req.on('error', rejectReq);
    req.end(body && JSON.stringify(body));
  });

  try {
    const status = await call('/api/workspace/status');
    assert.equal(status.status, 200);
    const token = status.data.csrfToken;

    // Require CSRF token and reject isolated origin 4174.
    assert.equal((await call('/api/workspace/talk-notes?guideId=siglip&revision=1')).status, 403);
    assert.equal((await call('/api/workspace/talk-notes?guideId=siglip&revision=1', { token, host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' })).status, 403);

    // Empty read before any file exists.
    const emptyRead = await call('/api/workspace/talk-notes?guideId=siglip&revision=1', { token });
    assert.equal(emptyRead.status, 200);
    assert.deepEqual(emptyRead.data.notes, {});

    // Save two sections.
    const saved1 = await call('/api/workspace/talk-notes', {
      method: 'POST',
      token,
      body: { guideId: 'siglip', revision: 1, sectionId: 'opening', text: 'SYNTHETIC opening note for advisor' },
    });
    assert.equal(saved1.status, 200);
    assert.equal(saved1.data.notes.opening.text, 'SYNTHETIC opening note for advisor');

    const saved2 = await call('/api/workspace/talk-notes', {
      method: 'POST',
      token,
      body: { guideId: 'siglip', revision: 1, sectionId: 'sigmoid-bias', text: 'SYNTHETIC b=-10 prior calibration note' },
    });
    assert.equal(saved2.status, 200);
    assert.equal(Object.keys(saved2.data.notes).length, 2);

    // Reload from disk.
    const reloaded = await call('/api/workspace/talk-notes?guideId=siglip&revision=1', { token });
    assert.equal(reloaded.status, 200);
    assert.equal(reloaded.data.notes.opening.text, 'SYNTHETIC opening note for advisor');
    assert.equal(reloaded.data.notes['sigmoid-bias'].text, 'SYNTHETIC b=-10 prior calibration note');

    // Clearing all sections removes the backing JSON file cleanly.
    await call('/api/workspace/talk-notes', { method: 'POST', token, body: { guideId: 'siglip', revision: 1, sectionId: 'opening', text: '' } });
    await call('/api/workspace/talk-notes', { method: 'POST', token, body: { guideId: 'siglip', revision: 1, sectionId: 'sigmoid-bias', text: '   ' } });
    await assert.rejects(() => stat(join(notesDir, 'siglip.r1.json')), { code: 'ENOENT' });
  } finally {
    server.closeAllConnections();
    await new Promise(resolveClose => server.close(resolveClose));
    await rm(directory, { recursive: true, force: true });
  }
});
