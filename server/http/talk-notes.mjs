import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PublicError, reject, object, isId, isRevision } from './validation.mjs';

const MAX_NOTE_CHARS = 20_000;
const MAX_SECTIONS_PER_TALK = 128;
const MAX_REQUEST_BYTES = 128 * 1024;
const SECTION_ID = /^[a-z0-9][a-z0-9_-]{0,79}$/i;

function noteFilePath(directory, guideId, revision) {
  return resolve(directory, `${guideId}.r${revision}.json`);
}

async function readTalkNotesFile(filePath, guideId, revision) {
  try {
    const raw = JSON.parse(await readFile(filePath, 'utf8'));
    if (!raw || typeof raw !== 'object' || raw.guideId !== guideId || raw.revision !== revision || typeof raw.notes !== 'object' || !raw.notes) {
      return { schemaVersion: 1, guideId, revision, updatedAt: null, notes: {} };
    }
    const notes = {};
    for (const [key, entry] of Object.entries(raw.notes)) {
      if (!SECTION_ID.test(key) || !entry || typeof entry !== 'object') continue;
      if (typeof entry.text === 'string' && entry.text.length <= MAX_NOTE_CHARS) {
        notes[key] = {
          text: entry.text,
          updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date(0).toISOString(),
        };
      }
    }
    return {
      schemaVersion: 1,
      guideId,
      revision,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
      notes,
    };
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return { schemaVersion: 1, guideId, revision, updatedAt: null, notes: {} };
    }
    throw error;
  }
}

export function createTalkNotesHandler({ directory }) {
  const rootDir = resolve(directory);
  // Serialize writes per file in-process to avoid interleaved atomic renames.
  const queues = new Map();

  return async (request, response, { readJson, json }) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname !== '/api/workspace/talk-notes') return false;

    if (request.method === 'GET') {
      const guideId = url.searchParams.get('guideId') ?? '';
      const revision = Number(url.searchParams.get('revision'));
      if (!isId(guideId) || !isRevision(revision)) reject('请提供有效的论文编号与修订版本。');
      const filePath = noteFilePath(rootDir, guideId, revision);
      const data = await readTalkNotesFile(filePath, guideId, revision);
      json(response, 200, data);
      return true;
    }

    if (request.method === 'POST') {
      const body = await readJson(request, MAX_REQUEST_BYTES);
      object(body, ['guideId', 'revision', 'sectionId', 'text'], ['updatedAt']);
      const { guideId, revision, sectionId, text } = body;
      if (!isId(guideId) || !isRevision(revision)) reject('请提供有效的论文编号与修订版本。');
      if (typeof sectionId !== 'string' || !SECTION_ID.test(sectionId)) reject('讲解节编号无效。');
      if (typeof text !== 'string' || text.length > MAX_NOTE_CHARS) reject(`补充文字不能超过 ${MAX_NOTE_CHARS} 个字符。`);
      const updatedAt = typeof body.updatedAt === 'string' && Number.isFinite(Date.parse(body.updatedAt))
        ? new Date(body.updatedAt).toISOString()
        : new Date().toISOString();

      const key = `${guideId}.r${revision}`;
      const prev = queues.get(key) ?? Promise.resolve();
      const task = prev.catch(() => {}).then(async () => {
        const filePath = noteFilePath(rootDir, guideId, revision);
        const current = await readTalkNotesFile(filePath, guideId, revision);
        const nextNotes = { ...current.notes };
        if (!text.trim()) {
          delete nextNotes[sectionId];
        } else {
          if (!Object.hasOwn(nextNotes, sectionId) && Object.keys(nextNotes).length >= MAX_SECTIONS_PER_TALK) {
            throw new PublicError('单篇汇报补充说明节数已达上限。', 400);
          }
          nextNotes[sectionId] = { text, updatedAt };
        }
        if (Object.keys(nextNotes).length === 0) {
          await rm(filePath, { force: true });
          return { schemaVersion: 1, guideId, revision, updatedAt, notes: {} };
        }
        const payload = { schemaVersion: 1, guideId, revision, updatedAt, notes: nextNotes };
        await mkdir(rootDir, { recursive: true });
        const tmpPath = resolve(rootDir, `.${guideId}.r${revision}.${randomUUID()}.tmp`);
        try {
          await writeFile(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
          await rename(tmpPath, filePath);
        } catch (error) {
          await rm(tmpPath, { force: true }).catch(() => {});
          throw error;
        }
        return payload;
      });
      queues.set(key, task);
      try {
        const saved = await task;
        json(response, 200, saved);
      } finally {
        if (queues.get(key) === task) queues.delete(key);
      }
      return true;
    }

    json(response, 405, { code: 'workspace_method', message: '汇报补充说明接口仅支持读取或保存。' });
    return true;
  };
}
