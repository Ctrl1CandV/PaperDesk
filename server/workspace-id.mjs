import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

// A non-secret namespace keeps independent checkouts apart on the same localhost origin.
// Never use a filesystem path or a person’s identity for this purpose.
export function workspaceId() {
  const dir = new URL('../private/', import.meta.url);
  const file = new URL('workspace-id', dir);
  mkdirSync(dir, { recursive: true });
  if (!lstatSync(dir).isDirectory()) throw new Error('请检查项目 private 目录。');
  if (!lstatSync(file, { throwIfNoEntry: false })) {
    try { writeFileSync(file, randomBytes(16).toString('hex') + '\n', { flag: 'wx' }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const stat = lstatSync(file);
  if (stat.isFile() && stat.size <= 34) {
    const id = readFileSync(file, 'utf8').trim();
    if (/^[a-f0-9]{32}$/.test(id)) return id;
  }
  throw new Error('本机书库标识无效，请从备份恢复 private/workspace-id。');
}
