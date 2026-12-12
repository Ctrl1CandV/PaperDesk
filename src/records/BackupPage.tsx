import { memo, useEffect, useRef, useState } from 'react';
import { contentRepository } from '../content/repository';
import { Dialog } from '../ui/Dialog';
import { personalStore } from './store';
import { MAX_BACKUP_BYTES } from './validation';
import { MAX_ARCHIVE_BYTES } from './archive';
import type { ArchivePreview, GuideTarget, ImportChoice, ImportConflict, ImportPreview, Preferences, RecordMap, RecordStats, StoreName } from './types';
import './records.css';

const labels: Record<StoreName, string> = { notes: '笔记', explorations: '探索', resume: '阅读位置', guideStates: '导读阅读标记', originalStates: '原文阅读标记' };
const names = Object.keys(labels) as StoreName[];
const available = (target: GuideTarget) => Boolean(contentRepository.getSummary(target.guideId, target.revision)?.units.some(unit => unit.id === target.unitId));
const message = (error: unknown) => error instanceof Error ? error.message : '操作未完成，请保留原备份并重试。';

function byteLabel(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
}

const paths = {
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5',
  screen: 'M3 4h18v13H3zM12 17v4m-4 0h8',
  notes: 'M5 4h10l4 4v12H5ZM9 10h5M9 14h6',
  explorations: 'M12 2a10 10 0 1 0 .01 0ZM16 8l-2 6-6 2 2-6Z',
  resume: 'M6 3h12v18l-6-4-6 4Z',
  guideStates: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  originalStates: 'M17 3H4v17h16v-9M11 10l9-8m-6 0h6v6',
  caution: 'M12 3 2 20h20zM12 9v5m0 3v.1',
};
function RecordIcon({ name }: { name: keyof typeof paths }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

// Both sides have passed the store's schema validation before reaching this view.
function comparisonText(store: ImportConflict['store'], value: unknown) {
  if (store === 'preferences') {
    const settings = value as Preferences;
    const theme = settings.theme && { light: '日间', dark: '夜间', system: '跟随系统' }[settings.theme];
    return [theme, settings.fontSize && `字号 ${settings.fontSize}`].filter(Boolean).join(' · ') || '默认设置';
  }
  const record = value as RecordMap[StoreName];
  if ('text' in record) return record.text;
  if ('title' in record) return [record.title, record.question].filter(Boolean).join(' · ');
  if ('unitId' in record) {
    const guide = contentRepository.getSummary(record.guideId, record.revision);
    const chapter = guide?.units.find(unit => unit.id === record.unitId)?.heading;
    return `${guide?.metadata.title ?? record.guideId} · 修订 ${record.revision} · ${chapter ?? record.unitId}`;
  }
  const title = 'guideId' in record
    ? contentRepository.getSummary(record.guideId, record.revision)?.metadata.title ?? record.guideId
    : record.sourceId;
  const status = { unread: '未读', reading: '阅读中', read: '已读', deferred: '暂缓' }[record.status];
  return `${status} · ${title}`;
}

// Large raw payloads only need formatting when the reader expands them.
const ConflictRecord = memo(function ConflictRecord({ conflict, side }: { conflict: ImportConflict; side: 'local' | 'incoming' }) {
  const [open, setOpen] = useState(false);
  const title = side === 'incoming' ? '导入' : '本地';
  const item = conflict[side];
  const { updatedAt } = item as { updatedAt?: string };
  const text = comparisonText(conflict.store, item);
  return <div>
    <strong>{title}</strong>
    {updatedAt && <time dateTime={updatedAt}>{new Date(updatedAt).toLocaleString('zh-CN')}</time>}
    <p>{text.length > 140 ? text.slice(0, 140) + '…' : text}</p>
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>查看{title}完整记录</summary>
      {open && <pre>{JSON.stringify(item, null, 2)}</pre>}
    </details>
  </div>;
});

const ExactPreview = memo(function ExactPreview({ preview }: { preview: ImportPreview }) {
  const [open, setOpen] = useState(false);
  return <details className="records-exact-preview" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>查看将导入文件的完整内容</summary>
    {open && <textarea aria-label="导入文件完整内容" readOnly value={JSON.stringify(preview.backup, null, 2)} />}
  </details>;
});

type BackupOperation = { message: string; cancellable?: boolean; importing?: boolean };

export function BackupPage() {
  const [snapshot, setSnapshot] = useState<RecordStats>();
  const [preview, setPreview] = useState<ImportPreview>();
  const [archive, setArchive] = useState<ArchivePreview>();
  const [choices, setChoices] = useState<Record<string, ImportChoice>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [operation, setOperation] = useState<BackupOperation>();
  const busy = Boolean(operation);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [source, setSource] = useState<File>();
  const [dragging, setDragging] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const stagedJob = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    document.title = '备份与本地记录 · PaperDesk';
    let alive = true;
    const refresh = () => { personalStore.getStats().then(value => { if (alive) setSnapshot(value); }).catch(reason => { if (alive) setError(message(reason)); }); };
    refresh(); const unsubscribe = personalStore.subscribe(refresh);
    return () => { alive = false; unsubscribe(); pending.current?.abort(); if (stagedJob.current) void personalStore.discardArchive(stagedJob.current).catch(() => {}); };
  }, []);

  async function exportFile(migration: boolean | 'v2' = false) {
    setOperation({ message: '正在准备导出…' }); setError(''); setNotice('');
    const controller = new AbortController(); pending.current = controller;
    try {
      const stats = await personalStore.getStats();
      const legacy = migration === true || !migration && stats.bytes + Object.values(stats.counts).reduce((a, b) => a + b, 2048) < MAX_BACKUP_BYTES && Object.entries(stats.counts).every(([name, count]) => count <= (name === 'notes' || name === 'explorations' ? 5000 : 10000)) && !await personalStore.hasResearchRecords();
      setOperation(legacy ? { message: '正在生成 JSON 备份，请稍候。' } : { message: '正在生成分块备份…', cancellable: true });
      const blob = migration === 'v2' ? await personalStore.exportResearchMigrationArchive(controller.signal) : migration ? new Blob([JSON.stringify(await personalStore.exportMigrationBackup())], { type: 'application/json' }) : legacy ? new Blob([JSON.stringify(await personalStore.exportBackup())], { type: 'application/json' }) : await personalStore.exportArchive(controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = `paperdesk-${migration === 'v2' ? 'pre-research-' : migration ? 'migration-v1-' : ''}backup-${new Date().toISOString().slice(0, 10)}.${legacy ? 'json' : 'jsonl'}`;
      anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice('已生成备份下载。请在浏览器下载列表确认文件已保存。');
    } catch (reason) { setError(message(reason)); }
    finally { pending.current = null; setOperation(undefined); }
  }
  async function discardPreview() {
    // Invalidate the prior confirmation before any asynchronous cleanup or file read.
    setPreview(undefined); setArchive(undefined); setChoices({});
    setSource(undefined);
    if (stagedJob.current) { await personalStore.discardArchive(stagedJob.current); stagedJob.current = null; }
  }
  async function makePreview(file?: File) {
    setOperation({ message: '正在读取备份文件…' }); setError(''); setNotice('');
    const controller = new AbortController(); pending.current = controller;
    try {
      await discardPreview();
      if (!file) throw new Error('一次只能核对一份备份文件，请重新选择。');
      let input: string | File = file;
      if (input.size > MAX_ARCHIVE_BYTES) throw new Error('备份超过 768 MiB 传输限制，尚未导入。');
      const prefix = await input.slice(0, 4096).text();
      let isArchive = false;
      try { const first = JSON.parse(prefix.split('\n')[0]); isArchive = first?.kind === 'manifest' && first?.format === 'paperdesk-personal-archive'; } catch { /* Legacy JSON may span the prefix; its bounded parser validates it below. */ }
      if (!isArchive) {
        if (input.size > MAX_BACKUP_BYTES) throw new Error('旧 v1 JSON 备份最大 5 MiB，较大的备份请使用分块格式 v2 或 v3。');
        input = await input.text();
      }
      if (controller.signal.aborted) return;
      if (typeof input === 'string') {
        setOperation({ message: '正在核对 JSON 备份，请稍候。' });
        setPreview(await personalStore.previewImport(input, available));
      } else {
        setOperation({ message: '正在逐块核对备份…', cancellable: true });
        const value = await personalStore.previewArchive(input, available, controller.signal);
        stagedJob.current = value.jobId; setArchive(value);
      }
      setSource(file);
    } catch (reason) { setPreview(undefined); setArchive(undefined); setError(message(reason)); }
    finally { pending.current = null; setOperation(undefined); }
  }
  async function cancelPreview() {
    setOperation({ message: '正在清理临时预览…' }); setError(''); setNotice('');
    try {
      await discardPreview();
      setNotice('已取消，本地记录未改变。');
    } catch (reason) { setError(message(reason)); }
    finally { setOperation(undefined); }
  }
  async function applyImport() {
    if (!preview && !archive) return;
    setOperation(archive
      ? { message: '正在导入分块备份。提交前可请求取消，提交后无法撤销。', importing: true, cancellable: true }
      : { message: '正在导入 v1 备份，写入期间无法取消，请稍候。', importing: true });
    setError(''); setNotice('');
    const controller = new AbortController(); pending.current = controller;
    try {
      const result = archive ? await personalStore.importArchive(archive, choices, controller.signal) : await personalStore.importBackup(preview!, choices);
      setOperation({ message: '已完成写入，正在刷新记录…', importing: true });
      stagedJob.current = null; setSnapshot(await personalStore.getStats()); setPreview(undefined); setArchive(undefined); setSource(undefined);
      setNotice(`已导入 ${result.imported} 条，其中保留副本 ${result.copied} 条，跳过 ${result.skipped} 条。`);
    } catch (reason) { setError(message(reason)); }
    finally { pending.current = null; setOperation(undefined); }
  }
  async function removeAll() {
    if (!confirmRemoval) return;
    setOperation({ message: '正在清除本地记录，无法取消，请稍候。' }); setError(''); setNotice('');
    try {
      await personalStore.clearAll(); setSnapshot(await personalStore.getStats()); stagedJob.current = null;
      setPreview(undefined); setArchive(undefined); setSource(undefined); setRemoveOpen(false); setConfirmRemoval(false);
      setNotice('已清除当前浏览器的个人记录和阅读设置。');
    } catch (reason) { setError(message(reason)); }
    finally { setOperation(undefined); }
  }
  const shown = archive ?? preview;
  const stale = shown && snapshot && shown.baselineRevision !== snapshot.revision;
  const exportedAt = archive?.exportedAt ?? preview?.backup.exportedAt;
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (exportedAt) {
      previewHeading.current?.focus({ preventScroll: true });
      previewHeading.current?.scrollIntoView({ block: 'start' });
    }
  }, [exportedAt]);
  useEffect(() => {
    if ((notice || error) && !removeOpen) feedback.current?.scrollIntoView({ block: 'nearest' });
  }, [notice, error, removeOpen]);
  const replacementCount = Object.values(choices).filter(choice => choice === 'use-imported').length;
  const conflictCount = archive?.conflictCount ?? preview?.conflicts.length ?? 0;
  async function moreConflicts() {
    if (!archive) return;
    const offset = archive.conflicts.length;
    try {
      const more = await personalStore.archiveConflictPage(archive, offset);
      setArchive(current => current?.jobId === archive.jobId && current.conflicts.length === offset
        ? { ...current, conflicts: [...current.conflicts, ...more] } : current);
    }
    catch (reason) { setError(message(reason)); }
  }
  const recoveryWarning = (snapshot?.migrationBackupAvailable || snapshot?.researchMigrationBackupAvailable) &&
    <p className="records-warning">清除时也会删除升级前副本。完整备份只含当前记录，如需保留旧副本，请在清除前单独导出。</p>;
  const progress = operation && <div className="records-progress">
    <span role="status">{operation.message}</span>
    {operation.cancellable && <button className="text-action" type="button" onClick={() => {
      pending.current?.abort();
      setOperation({ message: '已请求取消，正在确认结果…', importing: operation.importing });
    }}>{operation.importing ? '请求取消导入' : '取消当前备份操作'}</button>}
  </div>;
  return <main id="main-content" className="records-page">
    <header className="records-heading">
      <h1>备份与本地记录</h1>
      {snapshot ? <div className="records-usage">
        <span>此浏览器已用 {byteLabel(snapshot.bytes)} / {snapshot.limitBytes / 1024 / 1024} MiB</span>
        <meter aria-label="本地记录已用空间" min={0} max={snapshot.limitBytes} value={snapshot.bytes} />
      </div> : !error && <p role="status">正在读取本地记录…</p>}
    </header>
    <div ref={feedback}>
      {error && <p role="alert" className="records-error">{error}</p>}
      <p role="status" className="records-status">{notice}</p>
    </div>
    <div className="records-work">
      <section className="records-current" aria-labelledby="current-records-title">
        <h2 id="current-records-title"><RecordIcon name="screen" />此浏览器的记录</h2>
        {snapshot && <dl className="records-counts">{names.map(name => <div key={name}>
          <dt><RecordIcon name={name} />{labels[name]}</dt><dd>{snapshot.counts[name]}</dd>
        </div>)}</dl>}
        <div className="records-export">
          <button className="primary-action" disabled={busy} onClick={() => void exportFile()}><RecordIcon name="download" />导出完整备份</button>
          <p className="records-muted">包含阅读设置。文件可能含私人文字，请妥善保管。</p>
        </div>
      </section>
      <section className="records-restore" aria-labelledby="records-restore-title">
        <h2 id="records-restore-title"><RecordIcon name="upload" />从文件恢复</h2>
        <div className="records-drop" data-dragging={dragging} onDragOver={event => {
          event.preventDefault();
          if (!busy && event.dataTransfer.types.includes('Files')) {
            event.dataTransfer.dropEffect = 'copy';
            setDragging(true);
          }
        }} onDragLeave={event => {
          if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDragging(false);
        }} onDrop={event => {
          event.preventDefault();
          setDragging(false);
          if (busy) return;
          const files = event.dataTransfer.files;
          void makePreview(files.length === 1 ? files[0] : undefined);
        }}>
          <svg aria-hidden="true" viewBox="0 0 100 74" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
            <path d="M11 61 6 18q0-4 4-4h20l7 7h42q4 0 4 4v36Z" fill="currentColor" opacity=".23"/>
            <path d="M22 53 15 14l39-7 7 46Z" transform="rotate(-3 30 46)" fill="var(--surface)"/>
            <path d="M39 52V5h27l11 11v38Z" fill="var(--surface)"/><path d="M66 5v11h11M46 21h22M46 27h16"/>
            <path d="M11 61 18 36h69q4 0 3 4l-6 21q-1 4-5 4H14q-4 0-3-4Z" fill="currentColor"/>
            <path d="M42 44h15" stroke="var(--surface)"/>
          </svg>
          <strong>{dragging ? '松开即可预览' : '拖入一份 JSON 或 JSONL 备份'}</strong>
          <button className="secondary-action" disabled={busy} onClick={() => fileInput.current?.click()}>选择备份并预览</button>
          <input className="records-file-input" ref={fileInput} disabled={busy} type="file" accept=".json,.jsonl,application/json,application/x-ndjson" aria-label="选择个人记录备份" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void makePreview(file);
          }} />
        </div>
        <p className="records-muted">先核对数量与冲突，确认导入后才会修改记录。分块预览会占用临时空间。</p>
        <details className="records-formats">
          <summary>支持的文件格式与大小</summary>
          <p>JSON 备份 v1 最大 5 MiB，JSONL 分块备份 v2、v3 最大 768 MiB。较大的记录库或含研究工作稿、文档等的记录自动导出 v3，旧版应用无法读取。</p>
        </details>
      </section>
    </div>
    {!removeOpen && !operation?.importing && progress}
    {shown && <section className="records-section records-preview" aria-labelledby="import-preview-title">
      <div className="records-review">
        <h2 id="import-preview-title" ref={previewHeading} tabIndex={-1}>导入预览</h2>
        {source && <div className="records-file"><bdi>{source.name}</bdi> · {byteLabel(source.size)} · v{archive?.schemaVersion ?? 1}</div>}
        <p className="records-muted">导出于 {exportedAt && <time dateTime={exportedAt} title={exportedAt}>{new Date(exportedAt).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}</time>}</p>
        <div className="records-compare-head"><span>记录类型</span><span>文件</span><span>本地</span></div>
        <dl className="records-counts">{names.map(name => <div key={name}>
          <dt>{labels[name]}</dt><dd aria-label="文件">{shown.counts[name]}</dd><dd aria-label="本地">{snapshot?.counts[name] ?? '—'}</dd>
        </div>)}</dl>
        {preview && <ExactPreview preview={preview} />}
        {archive && <p className="records-muted">已逐块核对清单、顺序、校验和、记录格式和引用。完整内容保留在所选文件中。</p>}
      </div>
      <div className="records-resolution">
        <h2>冲突 {conflictCount} 项 · 重复 {shown.duplicates} 条</h2>
        <p className="records-muted">重复项会自动跳过。无法定位的导读章节 {archive?.unavailableCount ?? shown.unavailable.length} 处，缺失的关联笔记 {archive?.missingNoteCount ?? shown.missingNotes.length} 条。</p>
        {(shown.unavailable.length > 0 || shown.missingNotes.length > 0) && <div className="records-warning"><p>这些链接当前不可用，原有引文、来源和标识仍会保留。大备份每类最多列出 100 处。</p><ul>{shown.unavailable.map((item, index) => <li key={`${index}:${item}`}>导读位置：{item}</li>)}{shown.missingNotes.map((item, index) => <li key={`${index}:${item}`}>关联笔记：{item}</li>)}</ul></div>}
        {conflictCount > 0 && <p className="records-muted">笔记和探索的冲突默认保留两份，阅读位置、阅读标记和设置默认保留本地。未展开的冲突也按此规则处理。</p>}
        {shown.conflicts.map((conflict, index) => <fieldset className="records-conflict" key={conflict.key} disabled={busy}>
          <legend>冲突 {index + 1} · {conflict.store === 'preferences' ? '阅读设置' : labels[conflict.store]}</legend>
          <div className="records-comparison">
            <ConflictRecord conflict={conflict} side="local" />
            <ConflictRecord conflict={conflict} side="incoming" />
          </div>
          <label className="field-label">处理方式<select value={choices[conflict.key] ?? (conflict.canKeepBoth ? 'keep-both' : 'keep-local')} onChange={event => setChoices(current => ({ ...current, [conflict.key]: event.target.value as ImportChoice }))}>
            {conflict.canKeepBoth && <option value="keep-both">保留两份（导入项另存副本）</option>}
            <option value="keep-local">保留本地，跳过导入项</option><option value="use-imported">使用导入项，替换本地项</option>
          </select></label>
        </fieldset>)}
        {archive && archive.conflicts.length < archive.conflictCount && <button className="secondary-action" disabled={busy} onClick={() => void moreConflicts()}>查看更多冲突（已显示 {archive.conflicts.length} / {archive.conflictCount}）</button>}
        {replacementCount > 0 && <p className="records-warning">确认后将用文件中的内容替换 {replacementCount} 项本地记录。需要保留原内容时，请先导出备份。</p>}
        {stale && !operation?.importing && <p role="alert" className="records-warning">本地记录在预览后有变化，请重新预览并核对。</p>}
        {preview && !operation?.importing && <p className="records-muted">这是 v1 备份，确认后写入过程无法取消。</p>}
        {operation?.importing && progress}
        <div className="form-actions">
          <button className="primary-action" disabled={busy || stale} onClick={() => void applyImport()}>确认按以上选择导入</button>
          <button className="secondary-action" disabled={busy} onClick={() => void cancelPreview()}>取消导入</button>
          <button className="secondary-action" disabled={busy} onClick={() => void makePreview(source)}>重新预览</button>
        </div>
      </div>
    </section>}
    {snapshot?.migrationBackupAvailable && <p className="records-muted">已保留升级前 v1 原始记录。<button className="secondary-action" disabled={busy} onClick={() => void exportFile(true)}>导出升级前记录副本</button> 此副本不包含升级后的编辑。恢复旧程序前先另存当前完整备份。</p>}
    {snapshot?.researchMigrationBackupAvailable && <p className="records-muted">已保留研究助手升级前的完整记录。<button className="secondary-action" disabled={busy} onClick={() => void exportFile('v2')}>导出研究助手升级前副本</button> 此 v2 副本不包含升级后的编辑。降级前另存当前 v3 备份，在独立来源恢复旧副本。</p>}
    <aside className="records-scope" aria-label="备份范围与迁移">
      <div><h2>更换浏览器前</h2><p>浏览器按访问地址分别保存笔记、阅读记录和偏好。更换浏览器、切换地址或清理数据前，请先导出备份。</p></div>
      <div><h2>单独保存的资料</h2><p>AI 对话需在阅读页的「AI 解读」中单独备份和恢复。原文材料与模型配置也不在此备份内。</p></div>
    </aside>
    <section className="records-section records-removal" aria-labelledby="remove-records-title"><div><h2 id="remove-records-title"><RecordIcon name="caution" />清除本地记录</h2><p>清除此浏览器中的笔记、探索、阅读记录和设置，并暂停项目同步。项目中的探索与版本历史仍保留。清除后无法撤销。</p>{recoveryWarning}</div><button className="records-danger secondary-action" disabled={busy} onClick={() => { setRemoveOpen(true); setConfirmRemoval(false); }}>清除前确认</button></section>
    {removeOpen && <Dialog title="确认清除本地记录" className="records-remove-dialog" busy={busy} onClose={() => { if (!busy) setRemoveOpen(false); }}>
      <p>此访问地址下的笔记、探索、阅读位置、阅读标记和设置将从当前浏览器删除。清除后无法撤销，可用已有备份重新导入。</p>
      <p>AI 对话、原文材料与模型配置不受影响。项目文件中的探索与版本历史会保留，同步将暂停。点击「恢复项目同步」后才会重新载入。其他电脑上的探索也会保留。</p>
      {recoveryWarning}
      <button className="secondary-action" disabled={busy} onClick={() => void exportFile()}>先导出完整备份</button>
      {progress}
      {error && <p role="alert" className="records-error">{error}</p>}{notice && <p role="status">{notice}</p>}
      <label className="records-confirm"><input type="checkbox" checked={confirmRemoval} onChange={event => setConfirmRemoval(event.target.checked)} />我确认清除全部个人记录和阅读设置</label>
      <div className="form-actions"><button className="records-danger secondary-action" disabled={busy || !confirmRemoval} onClick={() => void removeAll()}>确认清除全部记录</button><button className="secondary-action" disabled={busy} onClick={() => setRemoveOpen(false)}>取消</button></div>
    </Dialog>}
  </main>;
}
