import data from '../../content/library-briefs.json';
import type { GuideSummary } from '../content/types';

type LibraryBrief = {
  guideId: string;
  guideRevision: number;
  overview: string;
  value: string;
  advice: string;
  chapterLabels: Record<string, string | undefined>;
  /** Optional key figure: a declared asset path of the same revision. */
  figure?: string;
  sourceUpdatedAt: string | null;
  sourceRecordUrl: string | null;
};

const briefs = data.entries as LibraryBrief[];

// A brief describes one approved revision; a newly imported guide must never
// inherit prose, chapter labels or dates from a different revision.
export function libraryBrief(metadata: GuideSummary['metadata']): LibraryBrief {
  return briefs.find(brief => brief.guideId === metadata.id && brief.guideRevision === metadata.revision) ?? {
    guideId: metadata.id,
    guideRevision: metadata.revision,
    overview: metadata.orientation?.summary ?? metadata.purpose,
    value: metadata.orientation?.value ?? '',
    advice: [...(metadata.orientation?.prerequisites ?? []), ...(metadata.orientation?.boundaries ?? metadata.coverage.limitations)].join(''),
    chapterLabels: {},
    sourceUpdatedAt: null,
    sourceRecordUrl: null,
  };
}

export function publication(metadata: GuideSummary['metadata']) {
  const bibliography = metadata.orientation?.bibliography;
  if (!bibliography) return;
  const name = bibliography.venue?.trim() || (bibliography.publicationKind === 'preprint' ? '预印本' : '');
  const short = name.match(/\(([A-Z][A-Z0-9-]{1,12})\)/)?.[1] ?? name;
  return { name, short, year: bibliography.year };
}
