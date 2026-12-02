import { Children, isValidElement, memo, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import type { Citation, Guide } from '../content/types';
import { contentRepository } from '../content/repository';
import { AppLink } from '../app/navigation';
import { Diagram } from './Diagram';
import { PaperFigure } from './PaperFigure';
import { TermHint } from './TermHint';
import { remarkTerms } from './remark-terms';
import { remarkVisualReferences } from './remark-visual-references';
import type { VisualCompareSelection } from './VisualCompareDialog';
import { englishGlossaryMatcher, glossaryMatcher } from '../content/glossary';
import { isSafeExternalUrl } from '../../shared/content-policy.mjs';
import { readingMathText } from '../../shared/reading-text.mjs';

function textOf(children: ReactNode): string {
  return Children.toArray(children).map(child => typeof child === 'string' || typeof child === 'number' ? String(child) : isValidElement<{ children?: ReactNode }>(child) ? textOf(child.props.children) : '').join('');
}
// Compact only display notation; original labels remain in the accessible name and source dialog.
function citationDisplay(label: string) {
  return label.replace(/PDF\s*第([^页]+)页/g, 'p.$1').replace(/(原文(?:论)?(?:文)?)\s*v\d+(?:[.\d]*)[，,、]?\s*/g, '$1 ');
}
export function Formula({ source, display, language = 'zh' }: { source: string; display: boolean; language?: 'zh' | 'en' }) {
  try {
    const html = katex.renderToString(source, { displayMode: display, trust: false, strict: 'error', throwOnError: true, maxExpand: 200, maxSize: 20, macros: {} });
    if (!display) return <span className="inline-formula" data-reading-text={readingMathText(source)} dangerouslySetInnerHTML={{ __html: html }} />;
    return <span className="formula-block" data-reading-text={readingMathText(source, true)}><span className="formula-scroll" role="region" tabIndex={0} aria-label={language === 'en' ? 'Formula, horizontally scrollable' : '公式，可横向滚动'} dangerouslySetInnerHTML={{ __html: html }} /><span className="overflow-hint">{language === 'en' ? 'Long formulas can scroll horizontally; focus and use the arrow keys.' : '长公式可横向滚动，键盘聚焦后用方向键查看。'}</span></span>;
  } catch {
    return <span className="formula-error" data-reading-text={readingMathText(source, display)}>{language === 'en' ? 'Formula could not be displayed:' : '公式未能显示：'}<code>{source}</code></span>;
  }
}
function parseMarkdownTables(markdown: string) {
  const lines = markdown.split(/\r?\n/);
  const tables: { headers: string[]; rows: string[][]; contextBefore: string }[] = [];
  const splitRow = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].trim().startsWith('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      const headers = splitRow(lines[i]);
      const rows: string[][] = [];
      const contextBefore = lines.slice(Math.max(0, i - 6), i).join(' ');
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      if (headers.length >= 2 && rows.length > 0) tables.push({ headers, rows, contextBefore });
    }
  }
  return tables;
}

export const Markdown = memo(function Markdown({ guide, markdown, unitId, onCitation, onVisual, language = 'zh' }: {
  guide: Guide; markdown: string; unitId: string; language?: 'zh' | 'en';
  onCitation: (citation: Citation, label: string, trigger: HTMLButtonElement) => void;
  onVisual?: (selection: VisualCompareSelection) => void;
}) {
  let citationIndex = 0;
  let paragraphIndex = 0;
  const matcher = language === 'en' ? englishGlossaryMatcher : glossaryMatcher;
  const findGuideTable = (number: number) => {
    const pattern = new RegExp(`(?:表|Table)\\s*0*${number}(?!\\d)`, 'i');
    const allUnits = [
      ...guide.units.filter(u => u.id === unitId),
      ...guide.units.filter(u => u.id !== unitId),
    ];
    for (const unit of allUnits) {
      const tables = parseMarkdownTables(unit.markdown);
      const exact = tables.find(item => pattern.test(item.contextBefore));
      if (exact) return { headers: exact.headers, rows: exact.rows };
      if (unit.id === unitId && tables.length === 1 && pattern.test(unit.markdown)) {
        return { headers: tables[0].headers, rows: tables[0].rows };
      }
    }
    return undefined;
  };
  const visualTarget = (kind: 'figure' | 'table', number: number, label: string, trigger: HTMLButtonElement) => {
    if (!onVisual) return false;
    const assetPattern = kind === 'figure' ? /(?:figure|fig)[-_ ]*0*(\d+)/i : /table[-_ ]*0*(\d+)/i;
    const asset = guide.metadata.assets.find(item => Number(item.path.match(assetPattern)?.[1]) === number);
    const figure = asset ? contentRepository.figure(guide.metadata.id, guide.metadata.revision, asset.path) : undefined;
    const table = kind === 'table' && !figure ? findGuideTable(number) : undefined;
    const citationPattern = kind === 'figure' ? /(?:图|figure|fig\.?\s*)\s*0*(\d+)/i : /(?:表|table)\s*0*(\d+)/i;
    const citation = guide.metadata.citations.find(item => item.labels.some(value => Number(value.match(citationPattern)?.[1]) === number));
    if (!figure && !table && !citation) return false;
    const excerpt = trigger.closest<HTMLElement>('[data-paragraph]')?.innerText.trim() || trigger.closest<HTMLElement>('section[data-unit], .talk-guide-prose')?.innerText.trim() || '';
    onVisual({ kind, number, label, figure, table, sourceUrl: figure?.origin ?? citation?.url, excerpt, scrollY: window.scrollY, trigger });
    return true;
  };
  const availableVisuals = new Set<string>();
  for (const asset of guide.metadata.assets) {
    const match = asset.path.match(/(?:figure|fig|table)[-_ ]*0*(\d+)/i);
    if (match) availableVisuals.add(`${/(?:figure|fig)/i.test(match[0]) ? 'figure' : 'table'}:${Number(match[1])}`);
  }
  for (const citation of guide.metadata.citations) for (const label of citation.labels) {
    const match = label.match(/(图|Figure|Fig\.?|表|Table)\s*([0-9]+)/i);
    if (match) availableVisuals.add(`${/^(表|Table)/i.test(match[1]) ? 'table' : 'figure'}:${Number(match[2])}`);
  }
  for (const unit of guide.units) {
    for (const match of unit.markdown.matchAll(/(?:表|Table)\s*([0-9]+)/gi)) {
      const n = Number(match[1]);
      if (parseMarkdownTables(unit.markdown).length > 0) availableVisuals.add(`table:${n}`);
    }
  }
  const plugins = [
    remarkGfm,
    remarkMath,
    [remarkTerms, { title: guide.metadata.title, matcher }],
    ...(onVisual ? [[remarkVisualReferences, { available: availableVisuals }]] : []),
  ] as Parameters<typeof ReactMarkdown>[0]['remarkPlugins'];
  return <ReactMarkdown skipHtml remarkPlugins={plugins}
    urlTransform={url => url.startsWith('paperdesk-visual:') || isSafeExternalUrl(url) || contentRepository.resolveRelated(guide, url) || contentRepository.resolveAsset(guide, url) ? url : ''}
    components={{
      p: ({ node, children }) => {
        // A paragraph holding only an image becomes a figure, which cannot sit inside <p>.
        const content = node?.children.filter(child => child.type !== 'text' || child.value.trim()) ?? [];
        if (content.length === 1 && content[0].type === 'element' && content[0].tagName === 'img') return <>{children}</>;
        return <p data-paragraph={`${unitId}-p${++paragraphIndex}`}>{children}</p>;
      },
      abbr: ({ children, ...props }) => {
        const id = (props as Record<string, unknown>)['data-term'];
        return typeof id === 'string' ? <TermHint id={id} language={language}>{children}</TermHint> : <>{children}</>;
      },
      h1: ({ children }) => <h1>{children}</h1>,
      a: ({ href, children }) => {
        if (!href) return <span>{children}</span>;
        const visual = /^paperdesk-visual:(figure|table):(\d+)$/.exec(href);
        if (visual) {
          const [, kind, number] = visual;
          return <button type="button" className="paper-visual-reference" aria-label={`查看${textOf(children)}及对应导读`} onClick={event => {
            if (!visualTarget(kind as 'figure' | 'table', Number(number), textOf(children), event.currentTarget)) {
              const citation = guide.metadata.citations.find(item => item.labels.includes(textOf(children)));
              if (citation) onCitation(citation, textOf(children), event.currentTarget);
            }
          }}>{children}</button>;
        }
        const citation = guide.metadata.citations.find(item => item.url === href);
        if (citation) { const label = textOf(children); const referenced = label.match(/(图|Figure|Fig\.?|表|Table)\s*([0-9]+)/i); return <button id={`${unitId}-citation-${citationIndex++}`} className="citation-button" data-reading-text={label} aria-label={label} title={label} onClick={event => {
          if (referenced && visualTarget(/^(表|Table)/i.test(referenced[1]) ? 'table' : 'figure', Number(referenced[2]), label, event.currentTarget)) return;
          onCitation(citation, label, event.currentTarget);
        }}><span aria-hidden="true" className="citation-display">{citationDisplay(label)}<span className="citation-arrow">↗</span></span><span className="visually-hidden">{children}</span></button>; }
        const related = contentRepository.resolveRelated(guide, href);
        if (related) return <AppLink id={`${unitId}-related-${href.replace('.md', '')}`} to={related}>{children}<span aria-hidden="true"> →</span></AppLink>;
        return <span>{children}</span>;
      },
      img: ({ src, alt, title }) => {
        const figure = typeof src === 'string' ? contentRepository.figure(guide.metadata.id, guide.metadata.revision, src) : undefined;
        const asset = typeof src === 'string' ? guide.metadata.assets.find(item => item.path === src) : undefined;
        return figure ? <PaperFigure figure={{ ...figure, alt: alt || asset?.alt || figure.alt, rights: asset?.rights || figure.rights }} caption={title ?? undefined} language={language} /> : <span className="content-fallback" data-reading-ignore>{alt ? `${language === 'en' ? 'Image' : '图片'}：${alt}` : (language === 'en' ? 'No local image available' : '未提供可显示的本地图片')}</span>;
      },
      pre: ({ children }) => <div className="code-block">{children}</div>,
      code: ({ className, children }) => {
        const source = String(children).trimEnd();
        if (className === 'language-mermaid') return <Diagram source={source} language={language} />;
        if (className?.includes('language-math')) return <Formula source={source} display={className.includes('math-display')} language={language} />;
        return <code className={className}>{children}</code>;
      },
      table: ({ children }) => <div className="table-wrap"><p className="overflow-hint">{language === 'en' ? 'Tables can scroll horizontally; focus and use the arrow keys.' : '表格可横向滚动，键盘聚焦后用方向键查看。'}</p><div className="table-scroll" role="region" tabIndex={0} aria-label={language === 'en' ? 'Article table, horizontally scrollable' : '正文表格，可横向滚动'}><table>{children}</table></div></div>,
    }}>{markdown}</ReactMarkdown>;
});
