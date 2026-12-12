import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Citation, Guide } from '../content/types';
import { contentRepository } from '../content/repository';
import { marksText, useReadingMarks } from '../records/reading-marks';
import { readingLens } from './reading-lens';
import { AppLink, isHistoryNavigation, isReloadNavigation, libraryReturnPath, navigate } from '../app/navigation';
import { personalStore, guideKey, originalKey } from '../records/store';
import type { GuideEvidence, GuideState, OriginalState, ReadingStatus, ResumeRecord } from '../records/types';
import { NoteEditor } from '../notes/Notes';
import { AddEvidenceDialog } from '../exploration/AddEvidenceDialog';
import { rememberReaderTopic } from '../exploration/model';
import type { AskRequest, TopicRequest } from '../assistant/AiPanel';
import { PacketDialog, type ReadingContext } from '../handoff/PacketDialog';
import { Dialog } from '../ui/Dialog';
import { Markdown } from './Markdown';
import { SourceDialog, readerCoverage, type SourceSelection } from './SourceDialog';
import { sectionContext } from './readingContext';
import { readingSelectionText } from './readingSelection';
import { ReaderAssistant } from './ReaderAssistant';
import { TermHint } from './TermHint';
import { glossaryTermsIn } from '../content/glossary';
import { libraryBrief } from '../library/briefs';

type ReadingTarget = NonNullable<Guide['metadata']['orientation']>['readingTargets'][number];
// A focused table, diagram or formula can be wider than the reading column.
// Step within that region only. Leave text controls, selection and browser shortcuts alone.
function panReadingMedia(event: React.KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const region = event.target;
  if (!(region instanceof HTMLElement) || !region.matches('.diagram-scroll,.table-scroll,.formula-scroll')) return;
  if (region.scrollWidth <= region.clientWidth) return;
  event.preventDefault();
  const step = Math.round(Math.min(120, region.clientWidth / 4));
  region.scrollLeft += event.key === 'ArrowLeft' ? -step : step;
}

function Contents({ guide, active, aim, onChoose }: { guide: Guide; active: string; aim?: ReadingTarget; onChoose?: () => void }) {
  const labels = libraryBrief(guide.metadata).chapterLabels;
  const at = guide.units.findIndex(unit => unit.id === active);
  return <nav aria-label="章节目录"><ol>{guide.units.map((unit, index) => <li key={unit.id} data-passed={index < at || undefined}>
    <a href={`#${unit.id}`} aria-label={unit.heading ?? '阅读起点'} title={unit.heading ?? '阅读起点'} aria-current={active === unit.id ? 'location' : undefined} onClick={event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault(); onChoose?.(); navigate(`#${unit.id}`);
    }}><span className="toc-number" aria-hidden="true">{String(index).padStart(2, '0')}</span><span className="toc-label">{labels[unit.id] ?? unit.heading ?? '阅读起点'}</span></a>
    {aim && aim.unitId === unit.id && active === unit.id && <div className="toc-aim"><p><span>本节要弄清</span>{aim.purpose}</p>{aim.limit && <p className="toc-aim-limit">留意：{aim.limit}</p>}</div>}
  </li>)}</ol></nav>;
}
function SectionJump({ guide, active, label }: { guide: Guide; active: number; label: string }) {
  const title = guide.units[active].heading ?? label;
  return <label className="reading-where" title={`切换章节 · ${title}`}>
    <span className="reading-where-number" aria-hidden="true">{String(active).padStart(2, '0')}</span>
    <span className="reading-where-label">{label}</span>
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
    <select aria-label="切换章节" value={guide.units[active].id} onChange={event => navigate(`#${event.currentTarget.value}`)}>
      {guide.units.map((unit, index) => <option value={unit.id} key={unit.id}>{String(index).padStart(2, '0')}　{unit.heading ?? '阅读起点'}</option>)}
    </select>
  </label>;
}

function ReadingActionIcon({ kind }: { kind: 'note' | 'explore' | 'copy' | 'ask' }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{kind === 'ask' ? <path d="M4 5h16v11H9l-5 4Z" /> : kind === 'note' ? <><path d="M14 4H5v16h14v-9M10 14l1-4 7-7 3 3-7 7-4 1Z" /></> : kind === 'explore' ? <><circle cx="6" cy="5" r="2" /><circle cx="18" cy="12" r="2" /><circle cx="6" cy="19" r="2" /><path d="M6 7v10M8 6c6 0 3 6 8 6" /></> : <><rect x="8" y="8" width="12" height="13" rx="2" /><path d="M16 8V3H3v13h5" /></>}</svg>;
}
const statuses: [ReadingStatus, string][] = [['unread', '未读'], ['reading', '阅读中'], ['read', '已读'], ['deferred', '暂缓']];
// Navigation buffers only; a selected passage is never a saved personal record.
const readingEditors = new Map<string, { selection?: ReadingContext; noteContext?: ReadingContext; evidence?: GuideEvidence }>();

export function Reader({ guide }: { guide: Guide }) {
  const bufferKey = `${guide.metadata.id}/${guide.metadata.revision}`;
  const [buffer] = useState(() => readingEditors.get(bufferKey));
  const [source, setSource] = useState<SourceSelection | null>(null);
  const [active, setActive] = useState(guide.units[0].id);
  const [fontSize, setFontSize] = useState(18);
  const [language, setLanguage] = useState<'zh' | 'en'>('zh');
  const [englishGuide, setEnglishGuide] = useState<Guide>();
  const [englishLoading, setEnglishLoading] = useState(false);
  const [englishError, setEnglishError] = useState('');
  const translationAvailable = contentRepository.hasTranslation(guide.metadata.id, guide.metadata.revision);
  const currentRevision = contentRepository.currentRevision(guide.metadata.id);
  const talkInfo = contentRepository.presentationInfo(guide.metadata.id, guide.metadata.revision);
  const displayGuide = language === 'en' && englishGuide ? englishGuide : guide;
  const displayLanguage = displayGuide.metadata.language === 'en' ? 'en' : 'zh';
  const [selection, setSelection] = useState<ReadingContext | undefined>(buffer?.selection);
  const [noteContext, setNoteContext] = useState<ReadingContext | undefined>(buffer?.noteContext);
  const [evidence, setEvidence] = useState<GuideEvidence | undefined>(buffer?.evidence);
  const [packet, setPacket] = useState<ReadingContext>();
  const [stateOpen, setStateOpen] = useState(false);
  const [guideState, setGuideState] = useState<GuideState>();
  const [originalState, setOriginalState] = useState<OriginalState>();
  const [storageError, setStorageError] = useState('');
  const [stateMessage, setStateMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [sidebarTools, setSidebarTools] = useState(() => window.matchMedia('(min-width: 801px) and (max-width: 1099px), (min-width: 1200px)').matches);
  const [assistantWide, setAssistantWide] = useState(() => window.matchMedia('(min-width:1100px)').matches);
  const [assistantOpen, changeAssistant] = useState(() => guide.metadata.type !== 'other' && window.matchMedia('(min-width:1100px)').matches);
  const [popover, setPopover] = useState<{ left: number; top: number }>();
  const [focused, setFocused] = useState(false);
  const [spacious, setSpacious] = useState(false);
  const [serif, setSerif] = useState(false);
  // Changing reading width or typography reflows earlier text. Anchor a visible article
  // block, independently of any existing deep link or persisted resume record.
  const reflowAnchor = useRef<{ block: Element; top: number } | undefined>(undefined);
  const rememberPosition = useCallback(() => {
    if (!window.scrollY) return;
    const section = document.getElementById(active);
    if (!section) return;
    let block: Element = section;
    if (section.getBoundingClientRect().top < 0) {
      const edge = document.querySelector('.reading-identity')?.getBoundingClientRect().bottom ?? 0;
      const children = Array.from(section.children);
      // A few lines from the preceding paragraph can peek below the sticky
      // header. Prefer the next paragraph's start when it is close to the bar.
      block = children.find(child => {
        const { top } = child.getBoundingClientRect();
        return top >= edge && top < edge + 90;
      }) ?? children.find(child => child.getBoundingClientRect().bottom > edge) ?? section;
    }
    reflowAnchor.current = { block, top: block.getBoundingClientRect().top };
  }, [active]);
  function setAssistantOpen(next: boolean) {
    if (assistantWide && next !== assistantOpen) rememberPosition();
    changeAssistant(next);
  }
  // Removing the site header can clamp the desired scroll offset to zero
  // near the top of the guide. Keep the original offset until the reader moves.
  const clampedOrigin = useRef(0);
  const toggleFocus = useCallback(() => {
    if (!focused) clampedOrigin.current = window.scrollY;
    rememberPosition();
    setPopover(undefined);
    setFocused(value => !value);
  }, [rememberPosition, focused]);
  useEffect(() => {
    if (!focused) return;
    const exit = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || document.querySelector('dialog:modal')) return;
      toggleFocus();
    };
    window.addEventListener('keydown', exit);
    return () => window.removeEventListener('keydown', exit);
  }, [focused, toggleFocus]);
  useLayoutEffect(() => {
    const anchor = reflowAnchor.current;
    reflowAnchor.current = undefined;
    if (anchor?.block.isConnected) window.scrollBy(0, anchor.block.getBoundingClientRect().top - anchor.top);
    else if (!focused && clampedOrigin.current) window.scrollTo(0, clampedOrigin.current);
    if (!focused || window.scrollY > 0) clampedOrigin.current = 0;
  }, [assistantOpen, focused, fontSize, spacious, serif]);
  const dockedAssistant = assistantWide && assistantOpen;
  const toolsInSidebar = sidebarTools || (assistantWide && !assistantOpen);
  const [topicRequest, setTopicRequest] = useState<TopicRequest>();
  const [askRequest, setAskRequest] = useState<AskRequest>();
  const marks = useReadingMarks();
  useEffect(() => {
    const media = window.matchMedia('(min-width:1100px)');
    const sidebarMedia = window.matchMedia('(min-width: 801px) and (max-width: 1099px), (min-width: 1200px)');
    const update = () => { setAssistantWide(media.matches); setSidebarTools(sidebarMedia.matches); };
    media.addEventListener('change', update); sidebarMedia.addEventListener('change', update);
    return () => { media.removeEventListener('change', update); sidebarMedia.removeEventListener('change', update); };
  }, []);
  useEffect(() => {
    if (language !== 'en' || !translationAvailable || englishGuide) return;
    const controller = new AbortController();
    setEnglishLoading(true); setEnglishError('');
    void contentRepository.get(guide.metadata.id, guide.metadata.revision, { language: 'en', signal: controller.signal }).then(next => {
      if (controller.signal.aborted) return;
      if (!next) throw new Error('英文版暂不可用。');
      setEnglishGuide(next);
    }).catch(error => {
      if (controller.signal.aborted) return;
      setEnglishError(error instanceof Error ? error.message : '英文版暂不可用，已保留中文内容。');
      setLanguage('zh');
    }).finally(() => { if (!controller.signal.aborted) setEnglishLoading(false); });
    return () => controller.abort();
  }, [language, translationAvailable, englishGuide, guide.metadata.id, guide.metadata.revision]);
  const ready = useRef(false);
  const progress = useRef<HTMLSpanElement>(null);
  const openCitation = useCallback((citation: Citation, label: string, trigger: HTMLButtonElement) => setSource({ citation, label, trigger }), []);
  useEffect(() => { readingEditors.set(bufferKey, { selection, noteContext, evidence }); }, [bufferKey, selection, noteContext, evidence]);
  useEffect(() => {
    document.title = `${guide.metadata.title} · PaperDesk`;
    let cancelled = false, timer: ReturnType<typeof setTimeout> | undefined, last: ResumeRecord | undefined;
    const fromHistory = isHistoryNavigation();
    const id = guide.metadata.id, revision = guide.metadata.revision;
    ready.current = false;
    const savePosition = () => { if (last && ready.current) personalStore.setResume(last).catch(() => { if (!cancelled) setStorageError('当前位置暂未保存；阅读仍可继续。请检查本地存储或导出已有记录。'); }); };
    const track = () => {
      if (window.scrollY > 0) clampedOrigin.current = 0;
      const prose = document.querySelector('.reading-main > .prose');
      if (prose && progress.current) { const box = prose.getBoundingClientRect(); progress.current.style.setProperty('--read', String(Math.min(1, Math.max(0, (innerHeight * .4 - box.top) / Math.max(1, box.height))))); }
      const unit = guide.units.filter(unit => (document.getElementById(unit.id)?.getBoundingClientRect().top ?? Infinity) < 180).at(-1) ?? guide.units[0];
      setActive(unit.id);
      if (!ready.current) return;
      const element = document.getElementById(unit.id);
      if (!element) return;
      last = { guideId: id, revision, unitId: unit.id, offset: Math.max(0, Math.min(1, -element.getBoundingClientRect().top / Math.max(1, element.getBoundingClientRect().height))), updatedAt: new Date().toISOString() };
      clearTimeout(timer); timer = setTimeout(savePosition, 350);
    };
    personalStore.get('resume', guideKey(id, revision)).then(saved => {
      if (cancelled) return;
      const hash = window.location.hash.slice(1);
      if (saved && !fromHistory && (!hash || (isReloadNavigation() && hash === saved.unitId))) {
        const started = performance.now();
        const restore = () => {
          if (cancelled) return;
          if (document.querySelector('.diagram-scroll[aria-busy="true"]') && performance.now() - started < 2500) { requestAnimationFrame(restore); return; }
          const element = document.getElementById(saved.unitId);
          if (element) window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top + saved.offset * element.getBoundingClientRect().height);
          ready.current = true; track();
        }; requestAnimationFrame(restore);
      } else { ready.current = true; track(); }
    }).catch(() => { ready.current = true; if (!cancelled) setStorageError('本地存储暂不可用，阅读功能仍可使用；个人记录未被标记为已保存。'); });
    personalStore.getPreferences().then(preferences => { if (!cancelled && preferences.fontSize) setFontSize(preferences.fontSize); }).catch(() => {});
    const refreshStates = () => Promise.all([personalStore.get('guideStates', guideKey(id, revision)), personalStore.get('originalStates', originalKey(guide.metadata.source.id, guide.metadata.source.version))]).then(([a, b]) => { if (!cancelled) { setGuideState(a); setOriginalState(b); } }).catch(() => {});
    refreshStates(); const unsubscribe = personalStore.subscribe(refreshStates);
    window.addEventListener('scroll', track, { passive: true });
    window.addEventListener('pagehide', savePosition);
    return () => { cancelled = true; clearTimeout(timer); savePosition(); unsubscribe(); window.removeEventListener('scroll', track); window.removeEventListener('pagehide', savePosition); };
  }, [guide]);
  useEffect(() => {
    // Move only the index when reading a long guide. scrollIntoView would also
    // shift the article and disturb the saved reading position.
    const sidebar = document.querySelector<HTMLElement>('.reading-index');
    const item = sidebar?.querySelector('a[aria-current="location"]')?.parentElement;
    if (!sidebar?.clientHeight || !item) return;
    const bounds = sidebar.getBoundingClientRect(), current = item.getBoundingClientRect();
    const below = current.bottom - bounds.bottom + 12, above = current.top - bounds.top - 12;
    if (above < 0 || below > 0) sidebar.scrollTop += Math.min(above, Math.max(0, below));
  }, [active, dockedAssistant, focused, sidebarTools, selection]);
  useEffect(() => {
    const capture = () => {
      const chosen = window.getSelection();
      if (!chosen || chosen.isCollapsed || !chosen.rangeCount) return;
      const range = chosen.getRangeAt(0);
      const start = (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)?.closest<HTMLElement>('section[data-unit]');
      const end = (range.endContainer instanceof Element ? range.endContainer : range.endContainer.parentElement)?.closest<HTMLElement>('section[data-unit]');
      if (!start || start !== end || !start.closest('.prose')) return;
      const text = readingSelectionText(range); if (!text) return;
      const context = sectionContext(displayGuide, start.id);
      const paragraph = (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)?.closest('[data-paragraph]')?.getAttribute('data-paragraph');
      setSelection({ ...context, text, locator: `${context.locator}${paragraph ? ` / ${paragraph}` : ''} / 选中文本` });
    };
    document.addEventListener('selectionchange', capture); return () => document.removeEventListener('selectionchange', capture);
  }, [guide, displayGuide]);
  useEffect(() => {
    // A mouse selection inside one section gets its actions beside it; touch keeps the system menu.
    const place = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || (event.target instanceof Element && event.target.closest('.selection-popover'))) return;
      requestAnimationFrame(() => {
        const chosen = window.getSelection();
        const section = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest('.prose section[data-unit]');
        if (!chosen || chosen.isCollapsed || !chosen.rangeCount || !chosen.toString().trim()) { setPopover(undefined); return; }
        const range = chosen.getRangeAt(0), start = section(range.startContainer);
        if (!start || start !== section(range.endContainer)) { setPopover(undefined); return; }
        const box = range.getBoundingClientRect();
        const left = Math.max(150, Math.min(document.documentElement.clientWidth - 150, box.left + box.width / 2));
        const bar = document.querySelector('.reading-identity')?.getBoundingClientRect();
        const top = box.top - 50;
        const below = box.bottom + 8;
        const upperBound = Math.max(8, (bar?.bottom ?? 0) + 5);
        const footer = document.querySelector('.reader-layout ~ .reading-tools')?.getBoundingClientRect();
        const lowerBound = (footer?.top ?? window.innerHeight) - 50;
        // A long selection can fill the whole window. Keep the actions reachable
        // beside the end of that selection if neither edge has enough space.
        const y = top >= upperBound ? top : Math.min(below, lowerBound);
        setPopover({ left: left + window.scrollX, top: Math.max(upperBound, y) + window.scrollY });
      });
    };
    const clear = () => { if (window.getSelection()?.isCollapsed) setPopover(undefined); };
    document.addEventListener('pointerup', place); document.addEventListener('selectionchange', clear);
    return () => { document.removeEventListener('pointerup', place); document.removeEventListener('selectionchange', clear); };
  }, []);
  /** Open the assistant on the current selection or section; a prepared question is sent at once. */
  function askAi(question?: string) {
    setPopover(undefined); setAssistantOpen(true);
    setAskRequest({ question, send: Boolean(question), nonce: Date.now() });
  }
  // English prose is not the validated guide text, so a selected passage travels inside the question.
  const explainSelection = () => askAi(language === 'en' && selection ? `请解释这段话：它在说什么、为什么这样说，以及它在这一节里起什么作用。先用两三句话给出结论。\n\n「${selection.text.slice(0, 1200)}」` : '请解释我选中的这段话：它在说什么、为什么这样说，以及它在这一节里起什么作用。先用两三句话给出结论，再补必要的前提。');
  const context = () => selection ?? sectionContext(displayGuide, active);
  const contextHeading = guide.units.find(unit => unit.id === (selection?.unitId ?? active))?.heading ?? '阅读起点';
  const statusLabel = (status?: ReadingStatus) => statuses.find(item => item[0] === status)?.[1] ?? '未记录';
  // Authored reading targets for this section, shown quietly beside the article.
  const aim = guide.metadata.orientation?.readingTargets.find(target => target.unitId === active);
  const activeIndex = Math.max(0, guide.units.findIndex(unit => unit.id === active));
  const activeHeading = guide.units[activeIndex]?.heading;
  const activeLabel = libraryBrief(guide.metadata).chapterLabels[active] ?? activeHeading ?? '阅读起点';
  const lens = readingLens(guide.metadata.type);
  const imported = guide.metadata.type === 'other';
  const textLabel = imported ? '阅读文本' : '本篇解读';
  const originalLabel = imported ? '原文' : '原论文';
  const coverage = readerCoverage(guide);
  // Link targets are not prose; only words the reader sees count as mentions.
  const terms = useMemo(() => glossaryTermsIn(guide.body.replace(/\]\([^)]*\)/g, ']')), [guide]);
  const related = guide.metadata.related.map(item => contentRepository.list().find(entry => entry.guide.metadata.id === item.guideId)?.guide).filter(item => item !== undefined);
  function adjustFont(delta: number) { rememberPosition(); const next = fontSize + delta; setFontSize(next); personalStore.savePreferences({ fontSize: next }).catch(() => setStorageError('本次字号已调整，但偏好未能保存。')); }
  async function mark(kind: 'guide' | 'original', status: ReadingStatus) {
    setSaving(true); setStateMessage('');
    try {
      const updatedAt = new Date().toISOString();
      if (kind === 'guide') { const record = { guideId: guide.metadata.id, revision: guide.metadata.revision, status, updatedAt }; await personalStore.setGuideState(record); setGuideState(record); }
      else { const record = { sourceId: guide.metadata.source.id, sourceVersion: guide.metadata.source.version, status, updatedAt }; await personalStore.setOriginalState(record); setOriginalState(record); }
      setStateMessage('已保存。');
    } catch { setStateMessage('保存失败，请重试或检查本地存储。'); } finally { setSaving(false); }
  }
  const controls = <div className="font-controls" role="group" aria-label="正文字号"><span>字号</span><button aria-label="减小字号" disabled={fontSize <= 16} onClick={() => adjustFont(-1)}>A−</button><button aria-label="增大字号" disabled={fontSize >= 22} onClick={() => adjustFont(1)}>A+</button></div>;
  const readingTools = <div className="reader-action-bar reading-tools" role="group" aria-label="阅读积累"><div className="reading-tool-context"><span>{selection ? '选中文本' : '当前章节'}</span><strong title={contextHeading}>{selection && `${selection.text.length} 字符 · `}{contextHeading}</strong></div>{selection && <button className="text-action clear-selection" onClick={() => { setSelection(undefined); window.getSelection()?.removeAllRanges(); }}>清除选择</button>}<button id="reader-ask-action" className="tool-primary tool-ask" onClick={() => askAi()} title={selection ? '带着选中的文字向 AI 提问' : '就当前章节向 AI 提问'}><ReadingActionIcon kind="ask" /><span>问 AI</span></button><button id="reader-note-action" className="tool-primary" aria-haspopup="dialog" onClick={() => setNoteContext(context())}><ReadingActionIcon kind="note" /><span>记笔记</span></button><button id="reader-explore-action" className="tool-primary" aria-haspopup="dialog" onClick={() => { const selected = context(); setEvidence({ id: crypto.randomUUID(), provenance: 'guide-excerpt', text: selected.text, target: { guideId: guide.metadata.id, revision: guide.metadata.revision, unitId: selected.unitId }, sources: selected.sources }); }}><ReadingActionIcon kind="explore" /><span>加入探索</span></button><button id="reader-packet-action" className="tool-secondary" aria-haspopup="dialog" onClick={() => setPacket(context())}><ReadingActionIcon kind="copy" /><span>复制上下文</span></button></div>;
  return <>
    <div hidden={focused} className={`mobile-tools${dockedAssistant ? ' assistant-mobile-tools' : ''}`}><AppLink to={libraryReturnPath(guide.metadata.id)} className="reader-mobile-back">← 返回<span className="visually-hidden">导学与书架</span></AppLink><details className="mobile-contents"><summary>本文目录</summary><Contents guide={guide} active={active} onChoose={() => document.querySelector('.mobile-contents')?.removeAttribute('open')} /></details>{controls}</div>
    <div className={`reader-layout${dockedAssistant ? ' with-assistant' : ''}${focused ? ' is-focused' : ''}`}>
      <aside className="reading-sidebar"><AppLink to={libraryReturnPath(guide.metadata.id)} className="back-link">← 阅读书架</AppLink><div className="toc-heading">本文目录 <span aria-label={`第 ${activeIndex} 节，共 ${guide.units.length - 1} 节`}>{String(activeIndex).padStart(2, '0')} / {guide.units.length - 1}</span></div>
        <div className="reading-index">
          <Contents guide={guide} active={active} aim={aim} />
          <details className="reading-lens"><summary>读{lens.name}时可以留意</summary><ul>{lens.questions.map(question => <li key={question}>{question}</li>)}</ul></details>{terms.length > 0 && <details className="reading-terms"><summary>本文术语 <span>{terms.length}</span></summary><ul>{terms.map(entry => <li key={entry.id}><TermHint id={entry.id}>{entry.term}</TermHint><span>{entry.zh ?? entry.full}</span></li>)}</ul></details>}<div className="sidebar-footer"><AppLink to="/explore">探索 →</AppLink></div>
        </div>
        {toolsInSidebar && readingTools}
      </aside>
      <main id="main-content" className="reading-main">
        <div className="reading-identity"><SectionJump guide={guide} active={activeIndex} label={activeLabel} />
          <button type="button" className="reader-focus-toggle" aria-label={focused ? '退出专注' : '专注阅读'} aria-pressed={focused} onClick={toggleFocus} title={focused ? '退出专注阅读 (Esc)' : '专注阅读，收起两侧工具'}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={focused ? 'M3 8h5V3m8 0v5h5M3 16h5v5m8 0v-5h5' : 'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 10h8m-8 4h8'} /></svg>
            {focused ? <>退出专注<kbd aria-hidden="true">Esc</kbd></> : '专注'}
          </button>
          {focused && <div className="reading-typeset" role="group" aria-label="专注排版">
            {controls}
            <button type="button" aria-pressed={serif} onClick={() => { rememberPosition(); setSerif(value => !value); }}>衬线字</button>
            <button type="button" aria-pressed={spacious} onClick={() => { rememberPosition(); setSpacious(value => !value); }}>宽行距</button>
          </div>}
          <span ref={progress} className="reading-progress" aria-hidden="true" /><div className="reader-heading-actions"><div className="desktop-font">{controls}</div>{translationAvailable && <button type="button" className="reader-language-toggle" aria-pressed={language === 'en'} aria-label={language === 'en' ? '切换回中文' : '切换英文阅读'} title={language === 'en' ? '切换回中文' : 'English reading'} disabled={englishLoading} onClick={() => setLanguage(value => value === 'en' ? 'zh' : 'en')}>{englishLoading ? '…' : language === 'en' ? '中文' : 'English'}</button>}{talkInfo && <AppLink id="reader-talk-action" className="reader-talk-link" to={`/present/${guide.metadata.id}/${guide.metadata.revision}`} title={`按组会汇报整理的导图与讲解页，约 ${talkInfo.minutes} 分钟`}>汇报</AppLink>}<button id="reader-state-action" className="reading-state-trigger" aria-label="阅读记录" aria-haspopup="dialog" onClick={() => setStateOpen(true)} title={`${textLabel} · ${statusLabel(guideState?.status)}；${originalLabel} · ${statusLabel(originalState?.status)}`}><strong>阅读记录</strong><span aria-hidden="true">⌄</span></button><button id="reader-ai-action" className="reader-ai-trigger" aria-expanded={assistantOpen} aria-controls="reader-assistant" onClick={() => setAssistantOpen(!assistantOpen)}>AI 解读 <span aria-hidden="true">{assistantOpen ? '−' : '+'}</span></button></div></div>
        <div className="article-topline"><div className="article-labels">
          <span>{imported ? '阅读文本' : guide.metadata.type === 'survey' ? '综述解读' : '论文解读'}</span>
          <span>{imported ? '文本修订' : '导读修订'} {guide.metadata.revision}</span>
          <span title={coverage.hint || undefined}>{coverage.label}</span>
          <a className="reading-original" href={guide.metadata.source.url} title={guide.metadata.paperTitle} target="_blank" rel="noopener noreferrer">{imported ? '原文来源' : '原论文'} · {guide.metadata.source.version ?? '版本未指定'} ↗</a>
        </div></div>
        {guide.metadata.paperTitle !== guide.metadata.title && <p className="reading-source-title">{guide.metadata.paperTitle}</p>}
        {currentRevision !== undefined && currentRevision !== guide.metadata.revision && <p className="revision-notice">这是保留的旧修订 {guide.metadata.revision}；当前推荐修订 {currentRevision}。<AppLink to={`/read/${guide.metadata.id}/${currentRevision}`}>阅读当前修订</AppLink></p>}
        {storageError && <p className="status-warning" role="status">{storageError}</p>}
        {englishError && <p className="status-warning" role="status">{englishError}</p>}
        <article className="prose" data-serif={focused && serif || undefined} data-spacious={focused && spacious || undefined} onKeyDown={panReadingMedia} lang={displayLanguage === 'en' ? 'en' : 'zh-Hans'} style={{ '--reading-size': `${fontSize}px` } as React.CSSProperties}>{displayGuide.units.map(unit => <section id={unit.id} tabIndex={-1} key={unit.id} data-unit={unit.id}><Markdown guide={displayGuide} markdown={unit.markdown} unitId={unit.id} language={displayLanguage} onCitation={openCitation} /></section>)}</article>
        <footer className="reading-footer">
          <div className="reading-close" role="group" aria-label="读完这篇">
            <p className="reading-close-marks"><span>{imported ? '这篇文本' : '这篇导读'}：{statusLabel(guideState?.status)}</span>{guideState?.status !== 'read' && <button type="button" className="text-action" disabled={saving} onClick={() => void mark('guide', 'read')}>标为已读</button>}<span>{originalLabel}：{statusLabel(originalState?.status)}</span><button type="button" className="text-action" onClick={() => setStateOpen(true)}>修改记录</button>{stateMessage && !stateOpen && <span role="status">{stateMessage}</span>}</p>
            {related.length > 0 && <p className="reading-close-next"><span>相关导读</span>{related.map(item => <span key={item.metadata.id}><AppLink to={`/read/${item.metadata.id}/${item.metadata.revision}`} title={item.metadata.title}>{(item.metadata.orientation?.shortTitle ?? item.metadata.title).split(/[：:]/)[0]}</AppLink>{marksText(marks, item.metadata.id, item.metadata.source) && <small>{marksText(marks, item.metadata.id, item.metadata.source)}</small>}</span>)}</p>}
          </div>
          <div className="reading-footer-links"><AppLink to="#orientation">回到阅读起点 ↑</AppLink><AppLink to="/explore">探索 →</AppLink></div>
        </footer>
      </main>
      {assistantOpen && <ReaderAssistant guide={guide} unitId={selection?.unitId ?? active} selection={language === 'en' ? undefined : selection?.text} wide={assistantWide || focused} topicRequest={topicRequest} askRequest={askRequest} onClose={() => { setAssistantOpen(false); setTopicRequest(undefined); }} />}
    </div>
    {!focused && !toolsInSidebar && readingTools}
    {!focused && popover && selection && createPortal(<div className="selection-popover" role="toolbar" aria-label="选中文本" style={{ left: popover.left, top: popover.top }} onMouseDown={event => event.preventDefault()}>
      <button type="button" className="is-primary" onClick={explainSelection} title="将提问直接发送给 AI">解释这段<span aria-hidden="true"> ↗</span></button><button type="button" onClick={() => askAi()}><ReadingActionIcon kind="ask" />问 AI</button><button type="button" onClick={() => { setPopover(undefined); setNoteContext(context()); }}><ReadingActionIcon kind="note" />记笔记</button>
    </div>, document.body)}
    {source && <SourceDialog selection={source} guide={guide} onClose={() => setSource(null)} />}
    {noteContext && <NoteEditor target={{ guideId: guide.metadata.id, revision: guide.metadata.revision, unitId: noteContext.unitId }} quote={noteContext.text} onClose={() => setNoteContext(undefined)} />}
    {evidence && <AddEvidenceDialog evidence={evidence} onClose={() => setEvidence(undefined)} onDiscuss={(record, question) => {
      // Continue beside the article: the panel switches to this topic and waits for Send.
      rememberReaderTopic(record.id);
      setTopicRequest({ explorationId: record.id, question, nonce: Date.now() }); setAssistantOpen(true);
    }} />}
    {packet && <PacketDialog reading={packet} onClose={() => setPacket(undefined)} />}
    {stateOpen && <Dialog title="阅读记录" className="reading-state-dialog" busy={saving} onClose={() => setStateOpen(false)}><p className="quiet-copy">选择后立即保存。</p><label className="field-label">{textLabel}（{imported ? '文本修订' : '导读修订'} {guide.metadata.revision}）<select aria-label={imported ? '文本阅读状态' : '导读阅读状态'} value={guideState?.status ?? ''} disabled={saving} onChange={event => mark('guide', event.target.value as ReadingStatus)}><option value="" disabled>未记录</option>{statuses.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label className="field-label">{originalLabel}（{guide.metadata.source.version ?? '版本未指定'}）<select aria-label={`${originalLabel}阅读状态`} value={originalState?.status ?? ''} disabled={saving} onChange={event => mark('original', event.target.value as ReadingStatus)}><option value="" disabled>未记录</option>{statuses.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>{stateMessage && <p role="status">{stateMessage}</p>}<AppLink to="/backup">备份与恢复个人积累 →</AppLink></Dialog>}
  </>;
}
