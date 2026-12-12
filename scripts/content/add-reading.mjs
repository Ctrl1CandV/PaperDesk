import { createHash } from 'node:crypto';
import { constants, copyFile, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { importContent, resolveInputDirectory } from '../../server/content/import.mjs';
import { limits, normalizedRelativePath, packageFile, projectRoot, validateContent } from '../../server/content/validation.mjs';
import { isSafeExternalUrl } from '../../shared/content-policy.mjs';

const usage = 'npm run add:reading -- --file incoming/reading.md --id my-reading --title "标题" --source https://example.org/paper [--paper-title "原文标题"] [--purpose "阅读目的"] [--locator "原文位置"] [--apply]';
const parser = unified().use(remarkParse).use(remarkGfm);
const digest = value => createHash('sha256').update(value).digest('hex');
const encode = value => JSON.stringify(value, null, 2) + '\n';
const nodeText = node => node.value ?? (node.children ?? []).map(nodeText).join('');
const fail = message => { throw new Error(message); };

async function readMarkdown(file) {
  // User filenames may include spaces or Chinese characters, unlike portable package paths.
  const parts = file.replaceAll('\\', '/').replace(/^\.\//u, '').split('/');
  const name = parts.pop();
  if (!/^.+\.md$/iu.test(name) || /[:\u0000-\u001f]/u.test(name)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./iu.test(name) || parts.some(part => !part)) {
    fail('请用项目内 Markdown 文件的相对路径。');
  }
  const parent = parts.length ? await resolveInputDirectory(projectRoot, parts.join('/')) : projectRoot;
  const filename = path.join(parent, name);
  const stat = await lstat(filename);
  if (!stat.isFile() || stat.isSymbolicLink()) fail('请选择普通 Markdown 文件，不支持符号链接。');
  if (stat.size > limits.body) fail('阅读文本大小不能超过 1 MiB。');
  const bytes = await readFile(filename);
  if (bytes.length > limits.body) fail('阅读文本大小不能超过 1 MiB。');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { fail('请将 Markdown 保存为 UTF-8。'); }
}

function sourceInfo(url) {
  const parsed = new URL(url);
  const match = parsed.hostname === 'arxiv.org'
    ? parsed.pathname.match(/^\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5})(v\d+)?(?:\.pdf)?$/u) : null;
  return { id: match ? 'arxiv:' + match[1] : 'url:' + digest(url), version: match?.[2] ?? null, url };
}

function* walk(node) {
  yield node;
  for (const child of node.children ?? []) yield* walk(child);
}

function prepareReading({ id, title, source, locator, 'paper-title': paperTitle, purpose }, markdown) {
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(markdown)) fail('Markdown 含有无效控制字符。');
  const tree = parser.parse(markdown);
  if (!tree.children.some(node => !['heading', 'definition', 'thematicBreak'].includes(node.type) && nodeText(node).trim())) {
    fail('请在 Markdown 中添加阅读正文。');
  }
  const first = tree.children[0];
  const hasTitle = first.type === 'heading' && first.depth === 1;
  if (hasTitle && nodeText(first) !== title) fail('Markdown 的一级标题应与 --title 一致。');
  const escapedTitle = title.replace(/[!-/:-@[-\x60{-~]/gu, '\\$&');
  let body = hasTitle ? markdown : '# ' + escapedTitle + '\n\n' + markdown;
  const units = [{ id: 'orientation', heading: null }];
  const definitions = new Map();
  const references = new Map();
  for (const node of walk(tree)) {
    if (node.type === 'definition') definitions.set(node.identifier, node.url);
    if (node.type === 'heading' && node.depth === 2) {
      if (units.length >= 256) fail('请将二级标题数量控制在 255 个以内。');
      if (!tree.children.includes(node)) fail('请将二级标题放在引用和列表外。');
      units.push({ id: 'u' + String(units.length).padStart(2, '0'), heading: nodeText(node) });
    }
  }
  for (const node of walk(tree)) {
    if (node.type !== 'link' && node.type !== 'linkReference') continue;
    const url = node.url ?? definitions.get(node.identifier);
    if (!isSafeExternalUrl(url)) {
      if (/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(url)) fail('正文中的外部链接必须是有效的 HTTP(S) 链接。');
      continue; // Local references are resolved by the package validator.
    }
    if (!references.has(url)) references.set(url, new Set());
    references.get(url).add(nodeText(node));
  }
  if (!references.has(source)) {
    body += '\n\n[原文来源](<' + source.replaceAll('&', '&amp;') + '>)\n';
    references.set(source, new Set(['原文来源']));
  }
  if (Buffer.byteLength(body) > limits.body) fail('带标题和来源的阅读文本大小不能超过 1 MiB。');
  const citations = Array.from(references, ([url, labels], index) => ({
    id: 'c' + (index + 1), url, labels: [...labels], role: url === source ? 'primary' : 'background',
    sourceVersion: sourceInfo(url).version,
  }));
  const primary = sourceInfo(source);
  const metadata = {
    schemaVersion: 1, id, revision: 1, title, paperId: primary.id, paperTitle: paperTitle ?? title,
    language: 'und', type: 'other', mode: 'standard', purpose: purpose ?? '阅读自行导入的 Markdown 文本。',
    source: primary, bodyFile: 'body.md', bodySha256: digest(body), units, citations, related: [], assets: [],
    coverage: {
      scope: 'selected', basis: 'sections', sections: locator ? [locator] : [], figuresViewed: [],
      limitations: ['仅收录导入的文本，未核对原文覆盖范围。'], reviewBasis: '来源和正文由导入者提供。',
    },
  };
  return { body, metadata };
}

// Import a complete validated snapshot. Never copy undeclared files or personal records.
async function retainFiles(stage, { guides, explorations }) {
  const files = new Set(explorations.map(item => item.seedFile));
  for (const guide of guides) {
    files.add(guide.metadataFile);
    files.add(guide.bodyFile);
    for (const asset of guide.metadata.assets) files.add(path.posix.join(path.posix.dirname(guide.metadataFile), asset.path));
  }
  for (const file of files) {
    const source = await packageFile(projectRoot, file);
    const destination = path.join(stage, normalizedRelativePath(file.slice('content/'.length)));
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(source, destination, constants.COPYFILE_EXCL);
  }
}

async function addReading(options) {
  const { file, id, title, source, apply } = options;
  if (!file || !id || !title?.trim() || !source || (apply && options['dry-run'])) fail(usage);
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/u.test(id)) fail('--id 应为 1 到 80 个小写字母、数字或连字符，且不能以连字符开头。');
  for (const field of ['title', 'paper-title', 'purpose', 'locator']) {
    const value = options[field];
    if (value !== undefined && (!value.trim() || /[\u0000-\u001f]/u.test(value))) fail('--' + field + ' 需要非空的单行文本。');
  }
  if (!isSafeExternalUrl(source) || /[<>]/u.test(source)) fail('--source 应为有效的 HTTP(S) 原文链接。');
  const metadataFile = normalizedRelativePath('guides/' + id + '/1/guide.json');
  const active = await validateContent();
  const { catalog } = active;
  if (Object.hasOwn(catalog.currentRevisions, id)) fail('此 ID 已存在，请为新增文本选择其他 ID。');
  const { body, metadata } = prepareReading({ ...options, title: title.trim() }, await readMarkdown(file));
  const rank = Math.max(0, ...catalog.entries.map(entry => entry.recommendation.rank)) + 1;
  catalog.currentRevisions[id] = 1;
  catalog.entries.push({
    guideId: id, revision: 1, metadataFile,
    recommendation: { rank, relation: 'editorial-reading-order', reason: '按导入顺序排列。' },
  });

  await mkdir(path.join(projectRoot, '.cache'), { recursive: true });
  const cache = await resolveInputDirectory(projectRoot, '.cache');
  const stage = await mkdtemp(path.join(cache, 'add-reading-'));
  try {
    await retainFiles(stage, active);
    const directory = path.dirname(path.join(stage, metadataFile));
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(stage, metadataFile), encode(metadata), { flag: 'wx' });
    await writeFile(path.join(directory, metadata.bodyFile), body, { flag: 'wx' });
    await writeFile(path.join(stage, 'catalog.json'), encode(catalog), { flag: 'wx' });
    return await importContent({ from: '.cache/' + path.basename(stage), apply });
  } finally {
    if (path.dirname(stage) === cache && path.basename(stage).startsWith('add-reading-')) {
      await rm(stage, { recursive: true, force: true });
    }
  }
}

try {
  const { values } = parseArgs({ options: {
    file: { type: 'string' }, id: { type: 'string' }, title: { type: 'string' }, source: { type: 'string' },
    'paper-title': { type: 'string' }, purpose: { type: 'string' }, locator: { type: 'string' },
    apply: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) console.log(usage);
  else {
    const result = await addReading(values);
    if (!result.applied) console.log('预演通过，书库未改动。追加 --apply 导入。');
    else {
      console.log('已添加阅读文本 /read/' + values.id + '/1');
      try { await import('./build-index.mjs'); }
      catch {
        console.error('文本已保存，但导航索引未更新。请运行 npm run validate:content 重建。');
        process.exitCode = 1;
      }
    }
  }
} catch (error) {
  if (error.code?.startsWith('ERR_PARSE_ARGS')) console.error(usage);
  else if (error.code === 'ENOENT') console.error('文件不存在，请检查 --file 和本地书库。');
  else console.error(error.code ? '导入失败 (' + error.code + ')' : error.message);
  process.exitCode = 1;
}
