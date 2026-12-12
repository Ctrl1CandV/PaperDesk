import { lazy, Suspense, useEffect, useState } from 'react';
import { contentRepository } from '../content/repository';
import { AppLink, useLocation } from './navigation';
import { QuickFind } from './QuickFind';
import { useTheme } from './theme';
import { Library } from '../library/Library';
import { NotesPage } from '../notes/Notes';
import { BackupPage } from '../records/BackupPage';
import { ExplorePage, LensPage } from '../exploration/ExplorePage';
import { PacketDialog } from '../handoff/PacketDialog';
import type { Exploration } from '../records/types';
import type { Guide } from '../content/types';
import { ExplorationSync } from '../records/ExplorationSync';
import { personalStore } from '../records/store';
import { reconcileReadingAssignments, readingAssignmentIssueText } from '../research/reading-assignments';

// Browsing the shelf needs no formula renderer, glossaries, diagram engine or AI client.
function unavailablePage() {
  return { default: () => <main id="main-content" className="error-page">
    <h1>暂时无法加载页面</h1>
    <p role="alert">请确认本地服务仍在运行，再重新加载。</p>
    <div className="page-actions">
      <button className="primary-action" type="button" onClick={() => window.location.reload()}>重新加载</button>
      <AppLink className="secondary-action" to="/library">返回阅读书架</AppLink>
    </div>
  </main> };
}

const loadReader = () => import('../reader/Reader').then(module => ({ default: module.Reader })).catch(unavailablePage);
const Reader = lazy(loadReader);
const PresentationPage = lazy(() => import('../presentation/PresentationPage').then(module => ({ default: module.PresentationPage })).catch(unavailablePage));
const ExplorationPage = lazy(() => import('../exploration/ExplorationPage').then(module => ({ default: module.ExplorationPage })).catch(unavailablePage));

/** Content delivery is explicit and local; consuming it never sends a model request. */
function ReadingAssignments() {
  const [issue, setIssue] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true, running = false, again = false;
    const refresh = async () => {
      again = true;
      if (running) return;
      running = true;
      do {
        again = false;
        try {
          const result = await reconcileReadingAssignments();
          if (live) setIssue(readingAssignmentIssueText(result));
        } catch {
          if (live) setIssue('暂时无法保存入库文献的方向关联。现有记录仍保留，可以重试。');
        }
      } while (live && again);
      running = false;
    };
    const unsubscribe = personalStore.subscribe(store => { if (!store || store === 'explorations') void refresh(); });
    void refresh();
    return () => { live = false; unsubscribe(); };
  }, [retry]);
  return issue ? <div className="reading-assignment-notice" role="status"><p>{issue}</p><button type="button" className="text-action" onClick={() => setRetry(value => value + 1)}>重试关联</button></div> : null;
}

function NavIcon({ path }: { path: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={path}/></svg>;
}

function Header({ pathname }: { pathname: string }) {
  const library = pathname === '/' || pathname === '/library' || pathname.startsWith('/read/') || pathname.startsWith('/present/');
  return <header className="site-header"><div className="header-inner">
    <AppLink to="/" className="brand"><span className="brand-mark" aria-hidden="true" /><span className="brand-name">PaperDesk</span></AppLink>
    <div className="header-right">
      <nav className="header-navigation" aria-label="主导航">
        <AppLink to="/library" current={library}><NavIcon path="M3 4h4v16H3zM7 6h4v14H7zM13 5l4-1 4 15-4 1zM3 15h4M7 9h4"/>书架</AppLink>
        <AppLink to="/explore" current={pathname.startsWith('/explore')}><NavIcon path="M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM16.2 7.8l-2.6 5.8-5.8 2.6 2.6-5.8z"/>探索</AppLink>
        <AppLink to="/notes" current={pathname === '/notes'}><NavIcon path="M5 3.5h14v13l-4 4H5zM19 16.5h-4v4M8.5 8h7M8.5 12h5"/>笔记</AppLink>
        <AppLink to="/backup" current={pathname === '/backup'}><NavIcon path="M3 4h18v4H3zM5 8v12h14V8M10 12h4"/>备份</AppLink>
      </nav>
      <QuickFind />
      <ThemeToggle />
    </div>
  </div></header>;
}
function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const label = theme === 'dark' ? '切换到白天模式' : '切换到夜间模式';
  return <button type="button" className="theme-toggle" aria-label={label} title={label} onClick={toggle}>
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {theme === 'dark' ? <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" /></> : <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />}
    </svg>
  </button>;
}
function Missing({ id }: { id?: string }) {
  const revision = id && contentRepository.currentRevision(id);
  return <main id="main-content" className="error-page"><span className="eyebrow">内容暂不可用</span><h1>没有找到这个阅读版本</h1><p>该地址对应的内容未包含在当前内容包中。原地址保留，不会自动替换成其他版本。</p>{revision ? <AppLink className="primary-action" to={`/read/${id}/${revision}`}>查看当前推荐版本（修订 {revision}）</AppLink> : <AppLink className="primary-action" to="/library">返回阅读书架</AppLink>}</main>;
}
function GuidePage({ id, revision }: { id: string; revision: number }) {
  const [state, setState] = useState<{ guide?: Guide; loading: boolean; error?: string }>({ loading: true });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true });
    // Fetch the renderer and the checked content in parallel, only on a reading route.
    void loadReader();
    void contentRepository.get(id, revision, { signal: controller.signal }).then(guide => {
      if (!controller.signal.aborted) setState({ guide, loading: false });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ loading: false, error: error instanceof Error ? error.message : '暂时无法读取内容。' });
    });
    return () => controller.abort();
  }, [id, revision, attempt]);
  if (state.loading) return <main id="main-content" className="error-page" data-navigation-pending="true"><p role="status">正在读取这篇导读…</p></main>;
  if (state.error) return <main id="main-content" className="error-page"><h1>暂时无法读取这篇导读</h1><p role="alert">{state.error}</p><button className="primary-action" onClick={() => setAttempt(value => value + 1)}>重试读取</button> <AppLink to="/library">返回书架</AppLink></main>;
  if (!state.guide) return <Missing id={id} />;
  return <Reader guide={state.guide} />;
}
export function App() {
  const location = useLocation();
  const pathname = location.split(/[?#]/)[0];
  const [packet, setPacket] = useState<Exploration>();
  const match = /^\/read\/([a-z0-9-]+)\/(\d+)$/.exec(pathname);
  const talk = /^\/present\/([a-z0-9-]+)\/(\d+)$/.exec(pathname);
  const lens = /^\/explore\/lenses\/([a-z0-9-]+)$/.exec(pathname);
  const question = /^\/explore\/questions\/([a-z0-9-]+)$/.exec(pathname);
  let page;
  if (match) page = <GuidePage key={`${match[1]}/${match[2]}`} id={match[1]} revision={Number(match[2])} />;
  else if (talk) page = <PresentationPage key={`${talk[1]}/${talk[2]}`} guideId={talk[1]} revision={Number(talk[2])} />;
  else if (pathname === '/' || pathname === '/library') page = <Library key={pathname} home={pathname === '/'} />;
  else if (pathname === '/notes') page = <NotesPage />;
  else if (pathname === '/backup') page = <BackupPage />;
  else if (pathname === '/explore') page = <ExplorePage />;
  else if (lens) page = <LensPage key={lens[1]} lensId={lens[1]} />;
  else if (question) page = <ExplorationPage key={question[1]} explorationId={question[1]} onHandoff={setPacket} />;
  else page = <Missing id={match?.[1]} />;
  return <>
    <a href="#main-content" className="skip-link">跳至正文</a>
    <Header pathname={pathname} />
    <ReadingAssignments />
    <ExplorationSync />
    <Suspense fallback={<main id="main-content" className="error-page" data-navigation-pending="true"><p role="status">正在加载页面…</p></main>}>
      {page}
    </Suspense>
    {packet && <PacketDialog exploration={packet} onClose={() => setPacket(undefined)} />}
  </>;
}
