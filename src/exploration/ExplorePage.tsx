import { useEffect, useState } from 'react';
import { contentRepository } from '../content/repository';
import { useExplorationSeed } from '../content/hooks';
import { AppLink, navigate } from '../app/navigation';
import { ExplorationSaveNotice } from '../records/ExplorationSync';
import { LensPlate } from './LensPlate';
import { QuickQuestionDialog } from './QuickQuestion';
import { ReadingTarget } from './EvidenceCard';
import { createExploration, pendingDiscussions, statusLabels, useExplorations } from './model';
import { RESEARCH_STAGES } from '../../shared/research-contract.mjs';
import { STAGE_LABELS } from '../../shared/research-documents.mjs';
import { currentNotebook, stageEntries } from '../../shared/research-notebook.mjs';
import { ResearchIcon } from './ResearchIcon';
import type { Exploration } from '../records/types';
import './exploration.css';
import './direction.css';
import './study.css';

/** After creation the exploration page opens with the assistant; a chosen discussion waits for Send. */
function openCreated(record: Exploration, discuss: boolean) {
  if (discuss) pendingDiscussions.set(record.id, record.question);
  navigate(`/explore/questions/${record.id}`);
}

export function ExplorePage() {
  const { seed, loading: seedLoading } = useExplorationSeed();
  const { records, loading, error, hasMore, loadMore } = useExplorations();
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState('');
  const [adapting, setAdapting] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const visible = records.filter(record => showArchived || record.status !== 'archived');
  const directions = visible.filter(record => record.research?.purpose !== 'accumulation');
  const accumulation = visible.filter(record => record.research?.purpose === 'accumulation');
  useEffect(() => { document.title = '探索 · PaperDesk'; }, []);
  // Starting lenses help before there is anything of one's own; afterwards they step back.
  const quietLenses = directions.length > 0;
  const hasReadings = contentRepository.list().length > 0;
  const lenses = seed ? [...seed.lenses].sort((a, b) => a.rank - b.rank) : [];
  const selected = lenses.find(item => item.id === chosen) ?? lenses[0];
  const recent = directions.find(record => record.status !== 'archived');
  const search = query.trim().toLocaleLowerCase();
  const matches = directions.filter(record => !search || [record.title, record.question].some(value => value.toLocaleLowerCase().includes(search)));
  function pickLens(id: string) {
    setChosen(id);
    if (window.matchMedia('(max-width: 900px)').matches) {
      const panel = document.getElementById('lens-sample');
      panel?.focus({ preventScroll: true });
      panel?.scrollIntoView({ block: 'start' });
    }
  }
  const editorial = seed && selected ? <section className={`exploration-editorial${quietLenses ? ' is-quiet' : ''}`} aria-labelledby="editorial-heading">
      <div className="exploration-section-heading"><div><h2 id="editorial-heading">起步视角</h2><span className="eyebrow">编辑建议 · 可自由选择</span></div></div>
      {!quietLenses && <p className="exploration-intro">{seed.orientation}</p>}
      <div className="lens-workbench">
        <div className="exploration-lens-grid">{lenses.map(lens => <article className="exploration-lens-card" key={lens.id}>
          <label className="lens-illustration" htmlFor={`lens-select-${lens.id}`}><LensPlate rank={lens.rank} /></label>
          <div className="lens-summary">
            <h3><span aria-hidden="true">{String(lens.rank).padStart(2, '0')}</span><AppLink id={`lens-title-${lens.id}`} to={`/explore/lenses/${lens.id}`}>{lens.title}</AppLink></h3>
            <p>{lens.whyNow}</p>
            <div className="lens-options">
              <button type="button" className="lens-choice" id={`lens-select-${lens.id}`} aria-label={`预览问题 · ${lens.title}`} aria-pressed={selected.id === lens.id} onClick={() => pickLens(lens.id)} aria-controls="lens-sample">{selected.id === lens.id ? '查看问题' : '预览问题'}</button>
              <AppLink id={`lens-open-${lens.id}`} className="exploration-text-link" to={`/explore/lenses/${lens.id}`}>了解这个角度 →</AppLink>
            </div>
          </div>
        </article>)}</div>
        {selected && <aside className="lens-sample" id="lens-sample" tabIndex={-1} aria-label="编辑问题预览">
          <div aria-live="polite">
            <span className="sample-index">问题示例　/　{String(selected.rank).padStart(2, '0')}</span>
            <h3>{selected.prompt}</h3>
            <button type="button" className="primary-action" onClick={() => setAdapting(true)}><ResearchIcon name="write" />改写成我的问题</button>
            <div className="lens-sample-reading"><strong>带着问题读</strong><p>{selected.nextAction.description}</p><ReadingTarget target={selected.nextAction.target} /></div>
          </div>
        </aside>}
      </div>
      <p className="exploration-boundary">{seed.evidenceBoundary}</p>
    </section> : !seed && !seedLoading && <p className="exploration-missing" role="status">编辑起点暂不可用。个人记录不会因此消失。</p>;
  return <main id="main-content" className="exploration-page explore-home" aria-busy={loading || undefined}>
    <header className="explore-banner">
      <div className="explore-banner-copy">
        <h1>探索</h1>
        <p>从一个问题开始，把阅读、讨论和发现写进工作稿。</p>
      </div>
      <div className="banner-actions">
        <button type="button" className="primary-action" onClick={() => setCreating(true)}><ResearchIcon name="add" />手动新建方向</button>
        {recent ? <AppLink to={`/explore/questions/${recent.id}`}>继续最近方向 <ResearchIcon name="next" /></AppLink> : <AppLink to="/library">{hasReadings ? '去书架选文' : '如何添加文章'} <ResearchIcon name="next" /></AppLink>}
      </div>
    </header>
    <ExplorationSaveNotice />
    <section aria-labelledby="directions-heading" className="explore-directions">
      <div className="explore-section-heading"><h2 id="directions-heading">{!loading && !error && !records.length ? '还没有研究方向' : '研究方向'}{!loading && directions.length > 0 && <span className="direction-count">{query ? `${matches.length} / ` : ''}{directions.length}</span>}</h2>
        {(directions.length > 1 || query) && <label className="direction-search"><ResearchIcon name="search"/><input type="search" aria-label="筛选已载入的研究方向" value={query} onChange={event => setQuery(event.target.value)} placeholder={hasMore ? '筛选已载入的方向' : '搜索标题或问题'} /></label>}
        {(showArchived || records.some(record => record.status === 'archived')) && <label className="exploration-toggle"><input aria-label="包含已归档" type="checkbox" checked={showArchived} onChange={event => setShowArchived(event.target.checked)} />包含已归档</label>}</div>
      {loading && !records.length ? <p role="status">正在读取本地记录…</p> : error ? <p className="exploration-missing" role="alert">本地存储暂不可用，无法读取方向。</p>
        : matches.length ? <ol className="direction-rows">{matches.map(record => <DirectionRow key={record.id} record={record} />)}</ol>
        : search ? <p role="status">已载入的方向中没有匹配项。<button type="button" className="text-action" onClick={() => setQuery('')}>清除筛选</button></p>
        : <div className="explore-start">
            <p>{records.length > 0 && '当前没有未归档的方向。'}{selected ? '可直接新建，或从下方选一个问题改写。' : '点击「手动新建方向」，写下想要研究的问题。无需先导入文章。'}</p>
            <details><summary>如何从 AI 讨论中建立方向？</summary>
              <dl className="explore-commands">
                <dt><kbd>/方向</kbd></dt><dd>从讨论建立或更新方向</dd>
                <dt><kbd>/记录</kbd></dt><dd>把讨论整理进工作稿</dd>
                <dt><kbd>/选文</kbd></dt><dd>生成下一轮选文实施文件</dd>
              </dl>
            </details>
          </div>}
      {hasMore && <button className="secondary-action" disabled={loading} onClick={() => void loadMore()}>载入更多</button>}
    </section>
    {accumulation.length > 0 && <section aria-labelledby="accumulation-heading" className="explore-accumulation">
      <div className="explore-section-heading"><h2 id="accumulation-heading">阅读积累<span className="direction-count">{accumulation.length}</span></h2></div>
      <p className="exploration-small">不属于某个方向的选文：想弄清一个主题时用 /选文 积累 生成。</p>
      <div className="accumulation-list">{accumulation.map(record => <AccumulationRow key={record.id} record={record} />)}</div>
    </section>}
    {editorial}
    {adapting && seed && selected && <QuickQuestionDialog title="改写成我的问题" base={createExploration(selected, seed.revision)} draftKey={`exploration:create:${seed.revision}:${selected.id}`} onClose={() => setAdapting(false)} onCreated={(record, discuss) => { setAdapting(false); openCreated(record, discuss); }} />}
    {creating && <QuickQuestionDialog title="手动新建方向" draftKey="exploration:create:reader" onClose={() => setCreating(false)} onCreated={(record, discuss) => { setCreating(false); openCreated(record, discuss); }} />}
  </main>;
}

const latestBrief = (record: Exploration) => (record.research?.artifacts ?? []).filter(item => item.kind === 'reading-brief').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
/** One direction: where it stands, its latest recorded progress and how much has accumulated. */
function DirectionRow({ record }: { record: Exploration }) {
  const stage = record.research?.stage, at = stage ? RESEARCH_STAGES.indexOf(stage) : -1;
  const paper = currentNotebook(record.research?.notebook);
  const latest = stageEntries(paper?.body).at(-1);
  const files = (record.research?.artifacts ?? []).filter(item => item.kind === 'reading-brief').length;
  const papers = new Set([...(record.research?.relatedGuides ?? []).map(item => item.guideId), ...record.evidence.flatMap(item => item.target ? [item.target.guideId] : [])]).size;
  return <li><AppLink id={`exploration-open-${record.id}`} className="direction-row exploration-record-row" to={`/explore/questions/${record.id}`}>
    <div className="row-body">
      <p className="row-kicker"><span className="row-dots" aria-hidden="true">{RESEARCH_STAGES.map((item, index) => <i key={item} className={index <= at ? 'is-on' : ''} />)}</span><span>{stage ? STAGE_LABELS[stage].label : '阶段未定'}</span>{record.status !== 'exploring' && <span className={`exploration-status status-${record.status}`}>{statusLabels[record.status]}</span>}</p>
      <h3>{record.title}</h3>
      <p className="row-question">{record.question}</p>
      {latest ? <p className="row-progress"><span>最近进展 {latest.date.slice(5)}</span>{latest.text}</p>
        : record.nextAction && <p className="row-progress exploration-row-next"><span>下一步</span>{record.nextAction.description}</p>}
    </div>
    <p className="row-stats"><span>{paper ? `工作稿第 ${paper.version} 版` : '尚无工作稿'}</span><span>文献 {papers} · 摘录 {record.evidence.length} · 选文 {files}</span><span>更新 {record.updatedAt.slice(5, 10)}</span></p>
    <ResearchIcon name="next" />
  </AppLink></li>;
}
function AccumulationRow({ record }: { record: Exploration }) {
  const brief = latestBrief(record);
  return <AppLink className="accumulation-row" to={`/explore/questions/${record.id}`}>
    <div><h3>{record.title}</h3><p>{record.question}</p></div>
    <p className="accumulation-meta">{brief ? `选文文件 ${brief.updatedAt.slice(0, 10)}` : '尚无文件'}</p>
  </AppLink>;
}

export function LensPage({ lensId }: { lensId: string }) {
  const { seed, loading } = useExplorationSeed();
  const lens = seed?.lenses.find(item => item.id === lensId);
  const [creating, setCreating] = useState(false);
  useEffect(() => { document.title = `${lens?.title ?? '编辑起点'} · PaperDesk`; }, [lens]);
  if (loading) return <main id="main-content" className="exploration-page" data-navigation-pending="true"><p role="status">正在读取编辑起点…</p></main>;
  if (!seed || !lens) return <main id="main-content" className="exploration-page"><AppLink to="/explore">← 返回探索</AppLink><h1>这个编辑起点暂不可用</h1><p>已保存的个人问题与材料仍会保留。</p></main>;
  return <main id="main-content" className="exploration-page exploration-lens-page"><AppLink className="exploration-back" to="/explore">← 返回探索</AppLink>
    <div className="lens-preface" data-plate={lens.rank}><LensPlate rank={lens.rank}/><div><span className="eyebrow">编辑起点 {String(lens.rank).padStart(2, '0')}</span>
    <h1>{lens.title}</h1><p className="exploration-intro">{lens.orientation}</p>
    </div></div>
    <nav className="other-lenses" aria-label="切换起步视角">{seed.lenses.map(item => <AppLink key={item.id} current={item.id === lens.id} to={`/explore/lenses/${item.id}`}>{item.title}</AppLink>)}</nav>
    <div className="lens-columns">
    <div className="lens-readings"><section><h2>为什么现在看这个角度</h2><p>{lens.whyNow}</p></section>
    <section><h2>带着这些目的回到阅读</h2><ol className="exploration-reading-sequence">{lens.guideRefs.map((target, index) => <li key={`${target.guideId}-${target.unitId}`}>
      <span aria-hidden="true">0{index + 1}</span><div><ReadingTarget target={target} /><p>{target.purpose}</p></div>
    </li>)}</ol></section></div>
    <div className="lens-actions"><section className="exploration-prompt"><span className="eyebrow">一个可以改写的起点</span><h2>{lens.prompt}</h2><p className="exploration-boundary">{seed.evidenceBoundary}</p><button className="primary-action" onClick={() => setCreating(true)}>改写成我的问题</button></section>
    <section><h2>可选的理解自检</h2><p>{lens.selfCheck}</p><p className="exploration-small">这是帮助回顾的标准，不是分数、门槛或掌握程度证明。</p></section>
    <section className="exploration-next-reading"><h2>下一步可以做什么</h2><p>{lens.nextAction.description}</p><ReadingTarget target={lens.nextAction.target} /></section></div></div>
    {creating && <QuickQuestionDialog title="改写成我的问题" base={createExploration(lens, seed.revision)} draftKey={`exploration:create:${seed.revision}:${lens.id}`} onClose={() => setCreating(false)} onCreated={(record, discuss) => { setCreating(false); openCreated(record, discuss); }} />}
  </main>;
}
