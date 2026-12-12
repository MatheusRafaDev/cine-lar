import React, { useEffect, useRef, useCallback, useState, memo } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { MovieCard } from './MovieCard';

function CarouselRowComponent({
  title,
  sectionId,
  movies = [],
  isRowFocused,
  focusedColIndex,
  onSelectMovie,
  onContextMenuMovie,
  onSeeMore,
  hasSeeMore = true,
  isSeries = false
}) {
  const rowRef = useRef(null);
  const trackRef = useRef(null);
  // "Ver Mais" só aparece depois de uma fileira realmente completa.
  // Isso evita colocar um atalho logo após 8 ou 12 títulos.
  const canSeeMore = hasSeeMore && movies.length >= 25;
  const isSeeMoreFocused = isRowFocused && canSeeMore && focusedColIndex === movies.length;
  const [cardMetrics, setCardMetrics] = useState({ width: 180, gap: 16 });
  const itemCount = movies.length + (canSeeMore ? 1 : 0);
  const virtualizer = useVirtualizer({
    count: itemCount,
    horizontal: true,
    getScrollElement: () => trackRef.current,
    estimateSize: () => cardMetrics.width,
    gap: cardMetrics.gap,
    overscan: 3,
    getItemKey: (index) => index < movies.length
      ? (movies[index]?.id || movies[index]?.imdbId || `${title}-${index}`)
      : 'see-more'
  });
  const virtualItems = virtualizer.getVirtualItems();

  useEffect(() => {
    const updateMetrics = () => {
      const style = window.getComputedStyle(document.documentElement);
      const sidePadding = parseFloat(style.getPropertyValue('--tv-side-padding')) || 48;
      const gap = parseFloat(style.getPropertyValue('--tv-card-gap')) || 16;
      const visible = parseFloat(style.getPropertyValue('--tv-cards-visible')) || 8;
      const width = Math.max(100, (window.innerWidth - sidePadding * 2 - 24 - (visible - 1) * gap) / visible);
      setCardMetrics({ width, gap });
    };
    updateMetrics();
    window.addEventListener('resize', updateMetrics, { passive: true });
    return () => window.removeEventListener('resize', updateMetrics);
  }, []);

  // Quando o card "Ver Mais" ganha foco, rola suavemente para exibi-lo no carrossel
  useEffect(() => {
    if (isRowFocused && focusedColIndex >= 0 && focusedColIndex < itemCount) {
      virtualizer.scrollToIndex(focusedColIndex, { align: 'auto' });
    }
  }, [isRowFocused, focusedColIndex, itemCount, virtualizer.scrollToIndex]);

  // Callbacks estaveis: os pais passam funcoes inline (nova identidade a cada render),
  // o que forcava TODOS os cards da linha focada a re-renderizar a cada toque no controle.
  const callbacksRef = useRef({ onSelectMovie, onContextMenuMovie });
  callbacksRef.current = { onSelectMovie, onContextMenuMovie };
  const stableOnSelect = useCallback((mov) => callbacksRef.current.onSelectMovie?.(mov), []);
  const stableOnContextMenu = useCallback((mov) => callbacksRef.current.onContextMenuMovie?.(mov), []);

  // Quando a linha ganha foco, centraliza verticalmente na tela da TV sem reflow pesado de scrollIntoView
  useEffect(() => {
    if (isRowFocused && rowRef.current) {
      const el = rowRef.current;
      const desiredTop = el.offsetTop - (window.innerHeight / 2) + (el.offsetHeight / 2);
      window.scrollTo(0, Math.max(0, desiredTop));
    }
  }, [isRowFocused]);

  // Navegação direta com botões de chevron para mouse/web
  const scrollTrackBy = useCallback((direction) => {
    const el = trackRef.current;
    if (!el) return;
    const amount = Math.max(300, Math.round((el.clientWidth || 800) * 0.85));
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    el.scrollLeft = Math.max(0, Math.min(maxScroll, el.scrollLeft + direction * amount));
  }, []);

  const handleScrollLeft = useCallback(() => {
    scrollTrackBy(-1);
  }, [scrollTrackBy]);

  const handleScrollRight = useCallback(() => {
    scrollTrackBy(1);
  }, [scrollTrackBy]);

  if (!movies || movies.length === 0) return null;

  return (
    <section ref={rowRef} className="tv-row-section">
      <div className="tv-row-title-box">
        <h2 className="tv-row-title">{title}</h2>
        <span className="tv-row-count">{movies.length} títulos</span>
      </div>

      <div className="tv-carousel-wrapper">
        <button
          type="button"
          className="tv-carousel-nav-btn left"
          onClick={handleScrollLeft}
          aria-label="Rolar para esquerda"
          tabIndex={-1}
        >
          <span className="material-icons">chevron_left</span>
        </button>

        <div
          ref={trackRef}
          className="tv-carousel-track"
        >
          <div
            className="tv-carousel-virtual-spacer"
            style={{
              width: `${virtualizer.getTotalSize()}px`,
              height: `${cardMetrics.width * 1.45 + 90}px`
            }}
          >
            {virtualItems.map((virtualItem) => {
              const idx = virtualItem.index;
              const itemStyle = {
                position: 'absolute',
                top: '14px',
                left: 0,
                width: `${cardMetrics.width}px`,
                transform: `translateX(${virtualItem.start}px)`
              };

              if (idx < movies.length) {
                const movie = movies[idx];
                return (
                  <div key={virtualItem.key} style={itemStyle}>
                    <MovieCard
                      movie={movie}
                      isFocused={isRowFocused && focusedColIndex === idx}
                      onSelect={stableOnSelect}
                      onContextMenu={onContextMenuMovie ? stableOnContextMenu : undefined}
                    />
                  </div>
                );
              }

              return (
                <div key={virtualItem.key} style={itemStyle}>
                  <div
                    className={`tv-card tv-see-more-card ${isSeeMoreFocused ? 'focused' : ''}`}
                    onClick={() => onSeeMore?.({ id: sectionId, title, movies, isSeries })}
                    tabIndex={-1}
                  >
                    <div className="tv-card-poster-wrap tv-see-more-poster-wrap">
                      {(movies[0]?.poster || movies[0]?.backdrop) && (
                        <div
                          className="tv-see-more-bg-poster"
                          style={{ backgroundImage: `url(${movies[0]?.poster || movies[0]?.backdrop})` }}
                        />
                      )}
                      <div className="tv-see-more-gradient-overlay" />
                      <div className="tv-see-more-inner">
                        <div className="tv-see-more-icon-box">
                          <span className="material-icons">arrow_forward</span>
                        </div>
                        <span className="tv-see-more-title">Ver Mais</span>
                        <span className="tv-see-more-subtitle">Explorar Seção</span>
                        <div className="tv-see-more-badge">
                          <span>{movies.length}+ {isSeries ? 'Séries' : 'Títulos'}</span>
                          <span className="material-icons" style={{ fontSize: '13px' }}>chevron_right</span>
                        </div>
                      </div>
                    </div>
                    <div className="tv-card-info">
                      <h4 className="tv-card-title" style={{ color: isSeeMoreFocused ? 'var(--focus-border)' : '#FFF' }}>
                        {title || 'Ver Mais'}
                      </h4>
                      <span className="tv-card-meta">Explorar tudo</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          className="tv-carousel-nav-btn right"
          onClick={handleScrollRight}
          aria-label="Rolar para direita"
          tabIndex={-1}
        >
          <span className="material-icons">chevron_right</span>
        </button>
      </div>
    </section>
  );
}

// Memorizacao de alta performance: linhas inativas nao sao recalculadas quando o usuario navega pelo controle
export const CarouselRow = memo(CarouselRowComponent, (prevProps, nextProps) => {
  if (!prevProps.isRowFocused && !nextProps.isRowFocused) {
    return prevProps.movies === nextProps.movies && prevProps.title === nextProps.title && prevProps.hasSeeMore === nextProps.hasSeeMore;
  }
  if (prevProps.isRowFocused !== nextProps.isRowFocused) {
    return false;
  }
  if (prevProps.focusedColIndex !== nextProps.focusedColIndex) {
    return false;
  }
  return prevProps.movies === nextProps.movies && prevProps.title === nextProps.title && prevProps.hasSeeMore === nextProps.hasSeeMore;
});
