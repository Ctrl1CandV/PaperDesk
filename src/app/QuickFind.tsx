import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { contentRepository } from '../content/repository';
import { libraryBrief } from '../library/briefs';
import { navigate } from './navigation';
import './quick-find.css';

type Result = { kind: '页面' | '导学' | '章节'; title: string; subtitle?: string; path: string };
const pages: Result[] = [
  { kind: '页面', title: '阅读书架', path: '/library' },
  { kind: '页面', title: '探索', path: '/explore' },
  { kind: '页面', title: '笔记', path: '/notes' },
  { kind: '页面', title: '备份', path: '/backup' },
];
const normalize = (term: string) => term.normalize('NFKC').toLocaleLowerCase().trim();

// Only the public catalogue and its section labels. No fetching a paper just to find a heading.
function find(query: string): Result[] {
  const terms = normalize(query).split(/\s+/);
  const matches = (field: string) => {
    const text = normalize(field);
    return terms.every(word => text.includes(word));
  };
  const results = pages.filter(page => matches(page.title));
  const sections: Result[] = [];
  for (const { guide } of contentRepository.list()) {
    const { metadata: data, units } = guide;
    const title = data.orientation?.shortTitle ?? data.title;
    const topics = data.orientation?.topics.flatMap(topic => [topic.label, ...topic.aliases]) ?? [];
    const names = [title, data.title, data.paperTitle].join(' ');
    if (matches([names, ...topics].join(' '))) {
      results.push({ kind: '导学', title, path: '/library?article=' + data.id });
    }
    if (!terms[0]) continue;
    const labels = libraryBrief(data).chapterLabels;
    for (const unit of units) {
      if (!unit.heading) continue;
      const heading = labels[unit.id] ?? unit.heading;
      if (matches([names, heading, unit.heading].join(' '))) {
        sections.push({ kind: '章节', title: heading, subtitle: title, path: `/read/${data.id}/${data.revision}#${unit.id}` });
      }
    }
  }
  return results.concat(sections);
}

function Glass() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>;
}

function Finder({ dismiss }: { dismiss: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const results = useMemo(() => find(query), [query]);
  const hasReadings = contentRepository.list().length > 0;
  const prompt = hasReadings ? '查找文章、主题或章节' : '查找页面';
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    input.current?.focus({ preventScroll: true });
    const close = () => dismiss();
    window.addEventListener('popstate', close);
    return () => { window.removeEventListener('popstate', close); node.close(); };
  }, [dismiss]);
  useLayoutEffect(() => {
    document.getElementById('find-item-' + active)?.scrollIntoView({ block: 'nearest' });
  }, [query, active]);

  function go(result: Result) {
    dialog.current?.close();
    dismiss();
    if (result.kind !== '导学') { navigate(result.path); return; }
    if (location.pathname + location.search === result.path) {
      document.getElementById('article-preview')?.scrollIntoView({ block: 'start' });
      document.getElementById('orientation-title')?.focus({ preventScroll: true });
    } else navigate(result.path, { focusId: 'orientation-title', scrollToId: 'article-preview' });
  }

  return createPortal(<dialog className="quick-find" ref={dialog} aria-label="快速查找" onCancel={dismiss}
    onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
    <div className="find-top">
      <Glass/>
      <input ref={input} role="combobox" aria-autocomplete="list" aria-expanded="true" aria-label={prompt} placeholder={prompt} autoComplete="off"
        aria-controls="find-options" aria-activedescendant={results.length ? 'find-item-' + active : undefined}
        value={query} onChange={event => { setQuery(event.target.value); setActive(0); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || !results.length) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
          }
          if (event.key === 'Enter') {
            event.preventDefault();
            // The new location listens for later keystrokes to cancel its pending scroll.
            event.stopPropagation();
            go(results[active]);
          }
        }}/>
      <button type="button" onClick={dismiss} aria-label="关闭查找">Esc</button>
    </div>
    <div className="find-list" role="listbox" id="find-options" aria-label="查找结果">
      {results.map((result, index) => <div key={result.path} id={'find-item-' + index}
        role="option" aria-selected={index === active} onClick={() => go(result)}>
        <span>{result.kind}</span><div>{result.title}{result.subtitle && <small>{result.subtitle}</small>}</div><b aria-hidden="true">↵</b>
      </div>)}
    </div>
    {!results.length && <p className="find-empty">{hasReadings ? '没有找到结果，试试更短的标题或主题。' : '没有匹配的页面。前往书架添加文章后，就能查找文章和章节。'}</p>}
    <footer><span role="status">{query.trim() ? results.length + ' 项结果' : hasReadings ? '页面与文章' : '页面'}</span><span>↑ ↓ 选择　Enter 打开</span></footer>
  </dialog>, document.body);
}

export function QuickFind() {
  const [open, setOpen] = useState(false);
  const dismiss = useCallback(() => setOpen(false), []);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      if (document.querySelector('dialog:modal')) return;
      event.preventDefault();
      setOpen(true);
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);
  return <>
    <button type="button" className="find-trigger" title="快速查找 (Ctrl + K)" aria-label="快速查找" aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" onClick={() => setOpen(true)}>
      <Glass/><span>快速查找</span><kbd>Ctrl K</kbd>
    </button>
    {open && <Finder dismiss={dismiss} />}
  </>;
}
