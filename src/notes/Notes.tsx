import { useEffect, useMemo, useRef, useState } from 'react';
import { contentRepository } from '../content/repository';
import { AppLink } from '../app/navigation';
import { personalStore, ConflictError } from '../records/store';
import { useRecords } from '../records/hooks';
import type { GuideTarget, Note, NoteDraft } from '../records/types';
import { Dialog } from '../ui/Dialog';
import { getDraft, listDrafts, keepDraft, clearDraft, useUnloadWarning } from '../ui/drafts';
import './notes.css';

const symbols = {
  edit: 'M14 5 19 10M4 20l5-1L21 7l-5-5L4 14z',
  remove: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  search: 'M17 17l5 5M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
  return: 'M20 5v6a3 3 0 0 1-3 3H3m5-5-5 5 5 5',
  book: 'M12 6Q6 3 2 5v14q4-2 10 1 6-3 10-1V5q-4-2-10 1v14',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.3M3 12h.3M3 18h.3',
  quote: 'M5 7h5v6q0 5-5 5m0-11v6h5m4-6h5v6q0 5-5 5m0-11v6h5',
  clear: 'M6 6l12 12M6 18 18 6',
  checked: 'M4 12l5 5L20 6',
  open: 'M8 8a4 4 0 1 1 7 2.5L12 13v1m0 4v.3',
  next: 'M4 12h16m-6-6 6 6-6 6',
  backup: 'M4 4h16v5H4zM5 9v11h14V9m-9 4h4',
};
function NoteIcon({ name }: { name: keyof typeof symbols }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={symbols[name]} /></svg>;
}

// A first note always starts in a real, versioned section of a guide.
function FirstNote() {
  const entries = contentRepository.list();
  const [selected, setSelected] = useState(entries[0]?.guideId);
  const guide = entries.find(item => item.guideId === selected)?.guide;
  const [expanded, setExpanded] = useState(false);
  if (!guide) return <section className="empty-state" aria-labelledby="note-first-title">
    <h2 id="note-first-title">还没有保存笔记</h2>
    <p>先在书架添加文章。阅读时点击「记笔记」，保存的内容会出现在这里。</p>
  </section>;
  const { metadata, units } = guide;
  const sections = units.filter(item => item.heading);
  const chapters = sections.length ? sections : units;
  const path = `/read/${metadata.id}/${metadata.revision}`;
  return <section className="notes-start" aria-labelledby="note-first-title">
    <div className="note-starter">
      <div className="note-bookmark" aria-hidden="true"><NoteIcon name="edit" /></div>
      <h2 id="note-first-title">还没有保存笔记</h2>
      <p>打开一节导读，点击「记笔记」写下想法。想把某句话一起保存，可以先选中那段文字。</p>
      <label>选择导读
        <select value={selected} onChange={event => { setSelected(event.target.value); setExpanded(false); }}>
          {entries.map(({ guide: { metadata: item } }) => <option key={item.id} value={item.id}>{item.orientation?.shortTitle ?? item.title}</option>)}
        </select>
      </label>
      <AppLink to={`${path}#${units[0].id}`}><NoteIcon name="book" />从头阅读</AppLink>
    </div>
    <div className="note-starter-chapters">
      <div className="note-starter-title"><h3>{metadata.orientation?.shortTitle ?? metadata.title}</h3><span>修订 {metadata.revision}</span></div>
      <ol>{chapters.slice(0, expanded ? undefined : 3).map((chapter, index) => {
        const goal = metadata.orientation?.readingTargets.find(target => target.unitId === chapter.id);
        return <li key={chapter.id}>
          <AppLink to={`${path}#${chapter.id}`}>
            <span className="note-unit-index">{String(index + 1).padStart(2, '0')}</span>
            <span>{chapter.heading ?? '阅读起点'}{goal && <small>{goal.purpose}</small>}</span>
            <NoteIcon name="next" />
          </AppLink>
        </li>;
      })}</ol>
      {chapters.length > 3 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '收起目录' : `展开全部 ${chapters.length} 节`}</button>}
    </div>
  </section>;
}

export function downloadText(filename: string, text: string, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function NoteEditor({ target, quote, note, onClose, onSaved, closeLabel = '返回阅读' }: { target: GuideTarget; quote?: string; note?: Note; onClose: () => void; onSaved?: (note: Note) => void; closeLabel?: string }) {
  // A new selection in the same section gets its own buffer; it cannot silently
  // restore an earlier quote under a different visible selection.
  const sectionPrefix = `note:${target.guideId}/${target.revision}/${target.unitId}:`;
  const initialKey = note ? `note:${note.id}` : `${sectionPrefix}${quote ?? ''}`;
  const [draftKey, setDraftKey] = useState(initialKey);
  const [cached] = useState(() => getDraft<{ draft: NoteDraft; base?: Note }>(draftKey));
  const [base, setBase] = useState(cached ? cached.base : note);
  const [draft, setDraft] = useState<NoteDraft>(() => cached?.draft ?? (note ? { ...note } : { id: crypto.randomUUID(), guideId: target.guideId, revision: target.revision, unitId: target.unitId, text: '', ...(quote === undefined ? {} : { quote }), status: 'open' }));
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<Note | null>();
  const otherDrafts = note ? [] : listDrafts<{ draft: NoteDraft; base?: Note }>(sectionPrefix).filter(item => item.key !== draftKey);
  const dirty = draft.text !== (base?.text ?? '') || draft.status !== (base?.status ?? 'open') || draft.quote !== (base?.quote ?? quote);
  useUnloadWarning(dirty);
  useEffect(() => { if (dirty) keepDraft(draftKey, { draft, base }); else clearDraft(draftKey); }, [draft, base, dirty, draftKey]);
  const guide = contentRepository.getSummary(target.guideId, target.revision);
  function restoreDraft(key: string) {
    if (dirty) keepDraft(draftKey, { draft, base });
    const restored = getDraft<{ draft: NoteDraft; base?: Note }>(key);
    setDraftKey(key); setBase(restored?.base);
    setDraft(restored?.draft ?? { id: crypto.randomUUID(), guideId: target.guideId, revision: target.revision, unitId: target.unitId, text: '', ...(quote === undefined ? {} : { quote }), status: 'open' });
    setError(''); setConflict(undefined); setSaved(false);
  }
  async function save(asCopy = false) {
    setBusy(true); setError(''); setSaved(false);
    try {
      const result = await personalStore.saveNote({ ...draft, id: asCopy ? crypto.randomUUID() : draft.id }, asCopy ? null : base?.recordRevision ?? null);
      setBase(result); setDraft(result); setConflict(undefined); setSaved(true); clearDraft(draftKey); onSaved?.(result);
      if (asCopy) onClose();
    } catch (cause) {
      if (cause instanceof ConflictError) setConflict(cause.current as Note | null);
      setError(cause instanceof ConflictError ? '另一处已修改这条笔记。你的草稿仍在，请选择如何继续。' : '保存失败，草稿仍在。可重试或下载草稿恢复。');
      keepDraft(draftKey, { draft, base });
    } finally { setBusy(false); }
  }
  return <Dialog title={note ? '编辑笔记' : '留下一条笔记'} onClose={onClose} busy={busy} className="reader-editor note-editor">
    <p className="note-origin"><NoteIcon name="book" />{guide?.metadata.title ?? '导读版本暂不可用'} · 修订 {target.revision} · {guide?.units.some(unit => unit.id === target.unitId) ? guide.units.find(unit => unit.id === target.unitId)?.heading ?? '阅读起点' : '原章节暂不可用'}</p>
    {cached && <p className="draft-hint">已恢复与这条笔记或当前摘录关联的会话草稿。</p>}
    {draftKey !== initialKey && <p className="draft-hint">正在编辑本章先前摘录的草稿。下方显示的是它原来的摘录。<button className="text-action" disabled={busy} onClick={() => restoreDraft(initialKey)}>返回本次选中的摘录</button></p>}
    {otherDrafts.length > 0 && <details className="other-note-drafts"><summary>本章其他草稿（{otherDrafts.length}）</summary><p className="draft-hint">恢复会同时带回对应摘录；当前未保存文字会留在自己的草稿中。</p><ul>{otherDrafts.map(item => <li key={item.key}><p className="draft-quote-preview">{item.value.draft.quote ? `${item.value.draft.quote.slice(0, 100)}${item.value.draft.quote.length > 100 ? '…' : ''}` : '未附摘录'}</p><button className="text-action" disabled={busy} onClick={() => restoreDraft(item.key)}>恢复此摘录草稿</button></li>)}</ul></details>}
    {draft.quote && <div className="note-excerpt"><span>导读摘录</span><blockquote className="saved-quote">{draft.quote}</blockquote></div>}
    {(draft.quote?.length ?? 0) > 20000 && <p className="status-warning" role="alert">当前摘录超过 20,000 字符。可返回阅读选择更短片段，或<button className="text-action" onClick={() => { const { quote: _quote, ...remaining } = draft; setDraft(remaining); }}>移除摘录，仅保存笔记</button>。没有自动截断文字。</p>}
    <label className="field-label">我的笔记或问题<textarea aria-label="我的笔记或问题" disabled={busy} rows={5} placeholder="写下你的理解，或留一个下次要查的问题" value={draft.text} maxLength={20000} onChange={event => { setDraft({ ...draft, text: event.target.value }); setSaved(false); }} /></label>
    <label className="field-label note-state-choice">问题状态<select aria-label="问题状态" disabled={busy} value={draft.status} onChange={event => { setDraft({ ...draft, status: event.target.value as Note['status'] }); setSaved(false); }}><option value="open">待继续</option><option value="resolved">已解决（由我标记）</option></select></label>
    {error && <p className="status-error" role="alert">{error}</p>}
    {conflict !== undefined && <div className="conflict-panel"><h3>{conflict ? '另一处已保存的内容' : '这条笔记已在另一处删除'}</h3>{conflict && <p className="preserve-text">{conflict.text}</p>}<div className="form-actions">{conflict && <button className="secondary-action" onClick={() => { setBase(conflict); setDraft(conflict); setConflict(undefined); setError(''); clearDraft(draftKey); }}>采用已保存版本</button>}<button className="secondary-action" onClick={() => save(true)}>将我的草稿另存一条</button></div></div>}
    <p className="quiet-copy" role="status">{saved ? '已保存到此浏览器' : dirty ? '尚未保存。关闭后在本次会话中保留草稿。' : '只在点击保存后写入个人记录。'}</p>
    <div className="form-actions"><button className="primary-action" disabled={busy || !draft.text.trim() || conflict !== undefined} onClick={() => save()}>{busy ? '正在保存…' : '保存笔记'}</button><button className="secondary-action" disabled={busy} onClick={() => downloadText('paperdesk-note-draft.txt', `${draft.quote ? `导读摘录：\n${draft.quote}\n\n` : ''}我的草稿：\n${draft.text}`)}>下载草稿</button><button className="text-action" disabled={busy} onClick={onClose}>{closeLabel}</button>{dirty && <button className="text-action" disabled={busy} onClick={() => { clearDraft(draftKey); onClose(); }}>丢弃草稿</button>}</div>
  </Dialog>;
}

// The filters exist only in this tab's memory, never in URLs or backups.
const initialFilters = { query: '', status: 'all', guide: '', excerpts: false, order: 'recent' };
let noteFilters = initialFilters;
const openedNotePages = { current: 1 };
const guideIdentity = (note: Note) => `${note.guideId}/${note.revision}`;
const noteDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' });
const normalized = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase();

function indexNotes(notes: Note[]) {
  const editions = new Map<string, { title: string; revision: number; count: number }>();
  for (const note of notes) {
    const key = guideIdentity(note);
    const entry = editions.get(key);
    if (entry) { entry.count++; continue; }
    const metadata = contentRepository.getSummary(note.guideId, note.revision)?.metadata;
    editions.set(key, { title: metadata?.orientation?.shortTitle ?? metadata?.title ?? `失效导读 · ${note.guideId}`, revision: note.revision, count: 1 });
  }
  return [...editions.entries()];
}

export function NotesPage() {
  const { records: notes, loading, error: readError, reload: refresh, hasMore, loadMore } = useRecords('notes', openedNotePages);
  const [actionError, setError] = useState('');
  const error = actionError || readError;
  const [filters, setFilters] = useState(noteFilters);
  const journal = useRef<HTMLElement>(null);
  const { query, status, guide: selectedGuide, excerpts, order } = filters;
  const [editing, setEditing] = useState<Note>();
  const [removing, setRemoving] = useState<Note>();
  const [deleting, setDeleting] = useState(false);
  const editions = useMemo(() => indexNotes(notes), [notes]);
  const current = editions.find(([key]) => key === selectedGuide)?.[1];
  const filtered = Boolean(query || status !== 'all' || current || excerpts);
  function filter(patch: Partial<typeof initialFilters>) {
    noteFilters = { ...filters, ...patch };
    setFilters(noteFilters);
    // The edition index stays visible on long pages. Bring a newly selected edition into view.
    if ('guide' in patch && journal.current && journal.current.getBoundingClientRect().top < 0) {
      journal.current.scrollIntoView({ block: 'start' });
    }
  }
  useEffect(() => { document.title = '我的笔记 · PaperDesk'; }, []);
  useEffect(() => {
    if (loading || readError) return;
    if (!notes.length) {
      noteFilters = initialFilters;
      setFilters(initialFilters);
    } else if (selectedGuide && !current) {
      noteFilters = { ...noteFilters, guide: '' };
      setFilters(noteFilters);
    }
  }, [loading, readError, notes.length, selectedGuide, current]);
  async function remove() {
    if (!removing || deleting) return;
    setDeleting(true); setError('');
    try { await personalStore.deleteNote(removing.id, removing.recordRevision); setRemoving(undefined); await refresh(); }
    catch { setError('未能删除。记录可能已在另一处更改，请刷新后确认。'); }
    finally { setDeleting(false); }
  }
  const visible = useMemo(() => {
    const needle = normalized(query);
    return notes.filter(note => {
      if ((status !== 'all' && note.status !== status) || (excerpts && !note.quote) || (selectedGuide && guideIdentity(note) !== selectedGuide)) return false;
      if (!needle) return true;
      const guide = contentRepository.getSummary(note.guideId, note.revision);
      return [note.text, note.quote, guide?.metadata.title, guide?.metadata.orientation?.shortTitle, guide?.metadata.paperTitle,
        guide?.units.find(unit => unit.id === note.unitId)?.heading].some(value => value && normalized(value).includes(needle));
    }).sort((a, b) => order === 'recent' ? b.updatedAt.localeCompare(a.updatedAt) : a.updatedAt.localeCompare(b.updatedAt));
  }, [notes, selectedGuide, excerpts, query, status, order]);
  return <main id="main-content" className="platform-page notes-page" aria-busy={loading || undefined}>
    <header className="notes-heading">
      <div className="notes-heading-copy">
        <h1>我的笔记</h1>
        <p>{notes.length > 0
          ? `${hasMore ? '已载入 ' : ''}${notes.length} 条笔记，${notes.filter(note => note.status === 'open').length} 条待继续`
          : '在导读中记下疑问，随时回到原来的章节。'}</p>
      </div>
      <div className="notes-heading-actions">
        <AppLink className="primary-action" to="/library"><NoteIcon name="book" />{notes.length > 0 ? '回到书架' : contentRepository.list().length ? '去书架选一篇' : '如何添加文章'}</AppLink>
        <AppLink to="/backup"><NoteIcon name="backup" />备份与恢复</AppLink>
      </div>
    </header>
    {error && !removing && <p className="status-error" role="alert">{error}<button onClick={() => { setError(''); refresh(); }}>重试</button></p>}
    {loading && <p className="quiet-copy" role="status">正在读取本地笔记…</p>}
    {!loading && !notes.length && !error && <FirstNote />}
    {notes.length > 0 && <div className="notes-layout">
      <aside className="notes-directory" aria-label="按导读浏览">
        <div className="notes-directory-label"><h2>按导读浏览</h2><span>{hasMore ? '已载入' : ''}{editions.length} 版</span></div>
        <div className="notes-directory-items">
          <button type="button" aria-pressed={!selectedGuide} onClick={() => filter({ guide: '' })}>
            <NoteIcon name="list" /><span>全部导读</span><b>{notes.length}</b>
          </button>
          {editions.map(([key, edition]) =>
            <button key={key} type="button" aria-pressed={key === selectedGuide} onClick={() => filter({ guide: key })}>
              <NoteIcon name="book" /><span>{edition.title}<small>导读修订 {edition.revision}</small></span><b>{edition.count}</b>
            </button>
          )}
        </div>
        <select className="notes-mobile-directory" aria-label="按导读版本筛选" value={selectedGuide} onChange={event => filter({ guide: event.target.value })}>
          <option value="">全部导读</option>
          {editions.map(([key, edition]) => <option key={key} value={key}>{edition.title} · 修订 {edition.revision}</option>)}
        </select>
      </aside>
      <section ref={journal} className="notes-journal" aria-label="笔记列表">
        <div className="notes-tools">
          <label className="notes-search"><NoteIcon name="search" /><input id="notes-search" type="search" aria-label="查找笔记" placeholder="搜索笔记、摘录、文章或章节" value={query} onChange={event => filter({ query: event.target.value })} /></label>
          <select className="notes-status-filter" aria-label="筛选笔记状态" value={status} onChange={event => filter({ status: event.target.value })}>
            <option value="all">全部状态</option><option value="open">待继续</option><option value="resolved">已解决</option>
          </select>
          <label className="notes-excerpts-filter"><input type="checkbox" checked={excerpts} onChange={event => filter({ excerpts: event.target.checked })} />只看有摘录</label>
        </div>
        <div className="notes-results">
          <span className="notes-count" role="status">{filtered ? `匹配 ${visible.length} 条` : hasMore ? `已载入 ${notes.length} 条` : `全部 ${notes.length} 条`}</span>
          {filtered && <button className="notes-reset" onClick={() => filter({ ...initialFilters, order })}><NoteIcon name="clear" />清除筛选</button>}
          <select aria-label="笔记排序" value={order} onChange={event => filter({ order: event.target.value })}>
            <option value="recent">最近更新优先</option><option value="oldest">最早更新优先</option>
          </select>
        </div>
        {!loading && !visible.length && <section className="notes-no-match">
          <NoteIcon name="search" /><h2>没有匹配的笔记</h2>
          <p>{hasMore ? '当前只搜索已载入的笔记，可以继续载入较早记录。' : '可以更换关键词、放宽筛选条件，或切换到全部导读。'}</p>
        </section>}
        <div className="note-list">{visible.map(note => {
          const guide = contentRepository.getSummary(note.guideId, note.revision);
          const unit = guide?.units.find(item => item.id === note.unitId);
          return <article className="note-entry" key={note.id} id={`note-${note.id}`}>
            <div className="note-entry-heading">
              <span className={`note-status note-status-${note.status}`}>
                <NoteIcon name={note.status === 'open' ? 'open' : 'checked'} />
                {note.status === 'open' ? '待继续' : '已解决 · 由你标记'}
              </span>
              <time dateTime={note.updatedAt}>{noteDate.format(new Date(note.updatedAt))} 更新</time>
            </div>
            <p className="note-text preserve-text">{note.text}</p>
            {note.quote && <div className="note-excerpt"><span><NoteIcon name="quote" />导读摘录</span><blockquote className="saved-quote">{note.quote}</blockquote></div>}
            <div className="note-source">
              <NoteIcon name="book" /><span>{guide?.metadata.orientation?.shortTitle ?? guide?.metadata.title ?? '导读版本暂不可用'}</span>
              <span>修订 {note.revision}</span>
              <span>{unit ? unit.heading ?? '阅读起点' : '原章节暂不可用'}</span>
            </div>
            <div className="note-actions">
              {unit ? <AppLink id={`note-reading-${note.id}`} to={`/read/${note.guideId}/${note.revision}#${note.unitId}`}><NoteIcon name="return" />回到阅读位置</AppLink> : <span>原导读位置暂不可用，保存的文字仍然保留。</span>}
              <button onClick={() => setEditing(note)}><NoteIcon name="edit" />编辑笔记</button>
              <button className="note-delete" onClick={() => setRemoving(note)}><NoteIcon name="remove" />删除笔记</button>
            </div>
          </article>;
        })}</div>
        {hasMore && <div className="notes-more"><p className="quiet-copy">仅在已载入的 {notes.length} 条笔记中筛选和排序。</p><button className="secondary-action" disabled={loading} onClick={() => void loadMore()}>载入更多笔记</button></div>}
      </section>
    </div>}
    <footer className="notes-footer">笔记保存在此浏览器。更换浏览器或清理数据前，请先导出备份。</footer>
    {editing && <NoteEditor target={editing} note={editing} closeLabel="返回笔记" onSaved={() => refresh()} onClose={() => setEditing(undefined)} />}
    {removing && <Dialog title="删除这条笔记？" busy={deleting} onClose={() => setRemoving(undefined)}>{error && <p role="alert" className="status-error">{error}</p>}<p>此操作删除笔记。已经加入探索的摘录会独立保留。建议先导出备份。</p><AppLink to="/backup">前往备份与恢复</AppLink><div className="form-actions"><button className="danger-action" disabled={deleting} onClick={remove}>确认删除笔记</button><button className="secondary-action" disabled={deleting} onClick={() => setRemoving(undefined)}>取消</button></div></Dialog>}
  </main>;
}
