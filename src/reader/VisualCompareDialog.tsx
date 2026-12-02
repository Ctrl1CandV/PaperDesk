import { useEffect, useRef, type ReactNode } from 'react';
import katex from 'katex';
import type { FigureInfo } from '../content/types';

function renderCellContent(raw: string): ReactNode {
  const renderMath = (segment: string, keyPrefix: string): ReactNode[] => {
    const parts = segment.split(/\$([^$]+)\$/g);
    return parts.map((part, i) => {
      if (i % 2 === 1) {
        try {
          const html = katex.renderToString(part, { displayMode: false, trust: false, strict: 'error', throwOnError: true });
          return <span key={`${keyPrefix}-m-${i}`} className="inline-formula" dangerouslySetInnerHTML={{ __html: html }} />;
        } catch {
          return <code key={`${keyPrefix}-c-${i}`}>{part}</code>;
        }
      }
      return part;
    });
  };
  const boldParts = raw.split(/\*\*([^*]+)\*\*/g);
  return boldParts.map((chunk, idx) =>
    idx % 2 === 1 ? <strong key={`b-${idx}`}>{renderMath(chunk, `b-${idx}`)}</strong> : <span key={`t-${idx}`}>{renderMath(chunk, `t-${idx}`)}</span>
  );
}

export type ExtractedTable = {
  headers: string[];
  rows: string[][];
};

export type VisualCompareSelection = {
  kind: 'figure' | 'table';
  number: number;
  label: string;
  figure?: FigureInfo & { url: string };
  table?: ExtractedTable;
  sourceUrl?: string;
  excerpt: string;
  scrollY?: number;
  trigger: HTMLButtonElement;
};

export function VisualPaperContent({ selection }: { selection: VisualCompareSelection }) {
  return <>
    {selection.figure ? (
      <>
        <img src={selection.figure.url} alt={selection.figure.alt} />
        <p>{selection.figure.rights}</p>
      </>
    ) : selection.table ? (
      <div className="visual-compare-table-wrap">
        <table>
          <thead>
            <tr>{selection.table.headers.map((cell, idx) => <th key={idx} scope="col">{renderCellContent(cell)}</th>)}</tr>
          </thead>
          <tbody>
            {selection.table.rows.map((row, rIdx) => (
              <tr key={rIdx}>{row.map((cell, cIdx) => <td key={cIdx}>{renderCellContent(cell)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : selection.sourceUrl ? (
      <iframe src={selection.sourceUrl} title={`${selection.label} 原文页`} referrerPolicy="no-referrer" />
    ) : (
      <p>此条引用没有可显示的图表文件。</p>
    )}
    {selection.sourceUrl && (
      <a href={selection.sourceUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
        在新标签页打开原文 ↗
      </a>
    )}
  </>;
}

export function VisualCompareDialog({ selection, onClose }: { selection: VisualCompareSelection; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const y = selection.scrollY ?? window.scrollY;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      window.scrollTo(0, y);
      selection.trigger.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        window.scrollTo(0, y);
        selection.trigger.focus({ preventScroll: true });
      });
    };
  }, [selection]);

  return <dialog ref={ref} className="visual-compare-dialog" aria-labelledby="visual-compare-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="visual-compare-heading">
      <h2 id="visual-compare-title">{selection.label} · 图表与导读对照</h2>
      <button type="button" className="close-source" autoFocus onClick={onClose}>返回阅读 <span aria-hidden="true">×</span></button>
    </div>
    <div className="visual-compare-columns">
      <section className="visual-compare-paper" aria-label="论文图表">
        <VisualPaperContent selection={selection} />
      </section>
      <section className="visual-compare-guide" aria-label="导读内容">
        <h3>导读内容</h3>
        <p>{selection.excerpt}</p>
      </section>
    </div>
  </dialog>;
}
