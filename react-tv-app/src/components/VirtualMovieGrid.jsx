import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { MovieCard } from './MovieCard';
import { LocalMovieCard } from './LocalMovieCard';

export function VirtualMovieGrid({
  items = [],
  columns = 8,
  activeZone = 'rows',
  rowIndex = 0,
  colIndex = 0,
  onSelectMovie,
  onContextMenuMovie,
  cardType = 'movie',
  className = 'tv-fullpage-grid',
  estimatedRowHeight = 310
}) {
  const gridRef = useRef(null);
  const [scrollMargin, setScrollMargin] = useState(null);
  const [rowGap, setRowGap] = useState(16);
  const safeColumns = Math.max(1, Number(columns) || 1);
  const rowCount = Math.ceil(items.length / safeColumns);
  const virtualizer = useWindowVirtualizer({
    count: rowCount,
    estimateSize: () => estimatedRowHeight,
    gap: rowGap,
    overscan: 3,
    scrollMargin: scrollMargin || 0
  });
  const virtualRows = virtualizer.getVirtualItems();

  useLayoutEffect(() => {
    const updateScrollMargin = () => {
      if (!gridRef.current) return;
      setScrollMargin(gridRef.current.getBoundingClientRect().top + (window.scrollY || window.pageYOffset || 0));
      const gap = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--tv-card-gap'));
      if (Number.isFinite(gap) && gap > 0) setRowGap(gap);
    };
    updateScrollMargin();
    window.addEventListener('resize', updateScrollMargin, { passive: true });
    return () => window.removeEventListener('resize', updateScrollMargin);
  }, []);

  useLayoutEffect(() => {
    if (scrollMargin !== null && activeZone === 'rows' && rowIndex >= 0 && rowIndex < rowCount) {
      virtualizer.scrollToIndex(rowIndex, { align: 'auto' });
    }
  }, [activeZone, rowIndex, rowCount, scrollMargin, virtualizer.scrollToIndex]);

  const rows = useMemo(() => {
    return virtualRows.map((virtualRow) => {
      const start = virtualRow.index * safeColumns;
      const rowItems = items.slice(start, start + safeColumns);
      return (
        <div
          key={virtualRow.key}
          ref={virtualizer.measureElement}
          data-index={virtualRow.index}
          className="tv-virtual-grid-row"
          style={{ transform: `translateY(${virtualRow.start - (scrollMargin || 0)}px)` }}
        >
          {rowItems.map((movie, col) => {
            const Card = cardType === 'local' ? LocalMovieCard : MovieCard;
            const isFocused = activeZone === 'rows' && rowIndex === virtualRow.index && colIndex === col;
            const key = movie.filePath || movie.videoPath || movie.id || `${virtualRow.index}-${col}`;
            return (
              <Card
                key={key}
                movie={movie}
                isFocused={isFocused}
                onSelect={onSelectMovie}
                onContextMenu={onContextMenuMovie}
              />
            );
          })}
        </div>
      );
    });
  }, [virtualRows, virtualizer.measureElement, items, safeColumns, scrollMargin, cardType, activeZone, rowIndex, colIndex, onSelectMovie, onContextMenuMovie]);

  return (
    <div
      ref={gridRef}
      className={`${className} tv-virtual-grid`}
      style={{ height: `${virtualizer.getTotalSize()}px` }}
    >
      {rows}
    </div>
  );
}
