import React, { useEffect, useRef, useCallback, memo } from 'react';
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
  const seeMoreCardRef = useRef(null);
  // "Ver Mais" só aparece depois de uma fileira realmente completa.
  // Isso evita colocar um atalho logo após 8 ou 12 títulos.
  const canSeeMore = hasSeeMore && movies.length >= 25;
  const isSeeMoreFocused = isRowFocused && canSeeMore && focusedColIndex === movies.length;

  // Quando o card "Ver Mais" ganha foco, rola suavemente para exibi-lo no carrossel
  useEffect(() => {
    if (isSeeMoreFocused && seeMoreCardRef.current) {
      const el = seeMoreCardRef.current;
      const track = el.parentElement;
      if (track && track.classList.contains('tv-carousel-track')) {
        const cardWidth = el.offsetWidth || 214;
        const targetLeft = el.offsetLeft - (track.clientWidth / 2) + (cardWidth / 2);
        track.scrollLeft = Math.max(0, targetLeft);
      } else {
        el.scrollIntoView({ behavior: 'auto', block: 'nearest' });
      }
    }
  }, [isSeeMoreFocused]);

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
          {movies.map((movie, idx) => {
            const isCardFocused = isRowFocused && focusedColIndex === idx;
            return (
              <MovieCard
                key={movie.id || movie.imdbId || `${title}-${idx}`}
                movie={movie}
                isFocused={isCardFocused}
                onSelect={stableOnSelect}
                onContextMenu={onContextMenuMovie ? stableOnContextMenu : undefined}
              />
            );
          })}

          {/* Card Especial de "Ver Mais" ao chegar no final da seção */}
          {canSeeMore && (
            <div
              key="see-more"
              ref={seeMoreCardRef}
              className={`tv-card tv-see-more-card ${isSeeMoreFocused ? 'focused' : ''}`}
              onClick={() => onSeeMore?.({ id: sectionId, title, movies, isSeries })}
              tabIndex={-1}
            >
              <div className="tv-card-poster-wrap tv-see-more-poster-wrap">
                {/* Poster sutil desfocado temático da seção no fundo */}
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
          )}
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
