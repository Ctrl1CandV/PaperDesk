// The product tree contains templates only. Publish a complete empty catalogue once,
// and never fill in or reset individual files inside an existing library.
import { lstat, mkdir, mkdtemp, copyFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../../', import.meta.url));
const target = join(project, 'content');
const seed = join(project, 'templates', 'empty-content');
const files = ['catalog.json', 'exploration.json', 'glossary.json', 'glossary-en.json', 'library-briefs.json', 'translations.json'];

async function inspect(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function initialize() {
  const local = await inspect(target);
  if (local) {
    if (!local.isDirectory() || local.isSymbolicLink()) throw new Error('请检查 content 目录。');
    return;
  }
  const cache = join(project, '.cache');
  await mkdir(cache, { recursive: true });
  const stage = await mkdtemp(join(cache, 'empty-content-'));
  try {
    for (const name of files) await copyFile(join(seed, name), join(stage, name));
    await rename(stage, target);
    console.log('已初始化空书架。现有浏览器记录和研究方向不会被改写。');
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

try { await initialize(); }
catch {
  console.error('无法初始化书架。请检查项目的 templates/empty-content、content 与 .cache 目录及写入权限。');
  process.exitCode = 1;
}
