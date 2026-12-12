import { memo } from 'react';

// Fixed shelf order keeps the same cloth and ordinal across filters.
export const cloth = ['#88354c', '#2c5573', '#3a6b61', '#9a5838', '#524c79', '#375769', '#844e44', '#246365', '#465d85'];

export const BookCover = memo(function BookCover({ rank, title }: { rank: number; title: string }) {
  return <span className="book-cover" aria-hidden="true" style={{ backgroundColor: cloth[(rank - 1) % cloth.length] }}>
    <span>{String(rank).padStart(2, '0')}</span>
    <strong className={title.length > 7 ? 'long-title' : undefined}>{title}</strong>
  </span>;
});
