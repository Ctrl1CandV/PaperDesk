import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { once } from 'node:events';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { createAiServer } from '../../server/http/server.mjs';

test('source-code endpoint opens only the directory for a known guide', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'paperdesk-source-code-'));
  const sourceDirectory = join(directory, 'source-code'); await mkdir(join(sourceDirectory, 'paper-a'), { recursive: true });
  const opened = [];
  const content = { libraryOverview: () => [{ guideId: 'paper-a' }] };
  const server = createAiServer({ config: {}, content, store: null, sourceCodeDirectory: sourceDirectory, openInVsCode: async path => opened.push(path) });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const call = (path, { method = 'GET', token, body } = {}) => new Promise((resolveRequest, rejectRequest) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path, method, headers: { host: '127.0.0.1:4173', origin: 'http://127.0.0.1:4173', ...(token ? { 'x-paperdesk-token': token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) } }, response => {
      let text = ''; response.setEncoding('utf8'); response.on('data', chunk => { text += chunk; }); response.on('end', () => resolveRequest({ status: response.statusCode, data: JSON.parse(text) }));
    });
    req.on('error', rejectRequest); req.end(body && JSON.stringify(body));
  });
  try {
    const token = (await call('/api/workspace/status')).data.csrfToken;
    const openedResult = await call('/api/ai/source-code/open', { method: 'POST', token, body: { guideId: 'paper-a' } });
    assert.equal(openedResult.status, 200); assert.deepEqual(opened, [join(sourceDirectory, 'paper-a')]);
    assert.equal((await call('/api/source-code/open', { method: 'POST', token, body: { guideId: 'paper-a' } })).status, 200);
    assert.equal((await call('/api/ai/source-code/open', { method: 'POST', token, body: { guideId: '../outside' } })).status, 400);
    assert.equal((await call('/api/ai/source-code/open', { method: 'POST', token, body: { guideId: 'unknown' } })).status, 400);
  } finally { server.closeAllConnections(); await new Promise(resolveRequest => server.close(resolveRequest)); await rm(directory, { recursive: true, force: true }); }
});
