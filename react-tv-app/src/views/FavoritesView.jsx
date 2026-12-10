import React from 'react';
import { MovieCard } from '../components/MovieCard';

const FAVORITE_FILTER_OPTIONS = [
  { id: 'all', label: 'Todos' },
  { id: 'movie', label: 'Filmes' },
  { id: 'series', label: 'Séries' },
  { id: 'local', label: 'Salvos no PC' }
];

const FAVORITE_SORT_OPTIONS = [
  { id: 'recent', label: 'Adicionados recentemente' },
  { id: 'title', label: 'Nome (A–Z)' },
  { id: 'year', label: 'Ano (Mais novos)' },
  { id: 'rating', label: 'Melhor avaliação' }
];

export function FavoritesView({
  favorites = [],
  totalFavoritesCount = 0,
  filterType = 'all',
  onChangeFilterType = () => {},
  sortBy = 'recent',
  onChangeSort = () => {},
  gridRows = [],
  activeZone = 'rows',
  rowIndex = 0,
  colIndex = 0,
  onSelectMovie = () => {},
  onContextMenuMovie = () => {}
}) {
  const isRowsFocused = activeZone === 'rows';
  const totalCount = totalFavoritesCount || favorites.length;
  const count = favorites.length;

  return (
    <div className="tv-view-container tv-favorites-view" style={{ paddingTop: '76px', paddingLeft: '48px', paddingRight: '48px', paddingBottom: '80px' }}>
      {/* 1. Cabeçalho da Aba Favoritos */}
      <div className="tv-page-header" style={{ marginBottom: '16px', paddingLeft: 0, paddingRight: 0 }}>
        <div className="tv-page-header-row">
          <h1 className="tv-page-title">Favoritos</h1>
          <span className="tv-badge-pill tv-badge-fav">
            <span className="material-icons" style={{ fontSize: '14px', marginRight: '4px' }}>bookmark</span>
            <span>{totalCount} {totalCount === 1 ? 'título' : 'títulos'}</span>
          </span>
        </div>
      </div>

      {/* 1.1 Barra de Filtro e Ordenação */}
      {totalCount > 0 && (
        <div className="tv-organizer-toolbar compact">
          <div className="tv-filter-chips">
            {FAVORITE_FILTER_OPTIONS.map(opt => (
              <button
                key={opt.id}
                type="button"
                className={`tv-filter-chip ${filterType === opt.id ? 'active' : ''}`}
                onClick={() => onChangeFilterType(opt.id)}
              >
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
          <div className="tv-toolbar-controls">
            <label className="tv-sort-box" title="Ordenar favoritos">
              <span className="material-icons" style={{ fontSize: '16px' }}>sort</span>
              <select
                value={sortBy}
                onChange={(e) => onChangeSort(e.target.value)}
                className="tv-sort-select"
              >
                {FAVORITE_SORT_OPTIONS.map(s => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </label>
          </div>
        </div>
      )}

      {/* 2. Conteúdo: Grade Full-Page Vertical ou Estado Vazio */}
      {totalCount === 0 ? (
        <div className="tv-empty-container">
          <span className="material-icons" style={{ fontSize: '64px', color: 'var(--text-subtle)' }}>bookmark_border</span>
          <h2 style={{ fontSize: '22px', fontWeight: 700 }}>Sua lista de favoritos está vazia</h2>
          <p style={{ color: 'var(--text-muted)' }}>
            Navegue pelas abas Início ou Buscar e clique em &quot;Salvar&quot; nos detalhes para organizar seus títulos aqui.
          </p>
        </div>
      ) : count === 0 ? (
        <div className="tv-empty-container">
          <span className="material-icons" style={{ fontSize: '56px', color: 'var(--text-subtle)' }}>filter_list_off</span>
          <h2 style={{ fontSize: '20px', fontWeight: 700 }}>Nenhum favorito neste filtro</h2>
          <button
            type="button"
            className="tv-btn tv-btn-primary"
            style={{ marginTop: '12px' }}
            onClick={() => onChangeFilterType('all')}
          >
            Mostrar Todos
          </button>
        </div>
      ) : (
        <div className="tv-fullpage-grid">
          {gridRows.map((row, rIdx) => (
            row.movies.map((movie, cIdx) => {
              const isItemFocused = isRowsFocused && rowIndex === rIdx && colIndex === cIdx;
              return (
                <MovieCard
                  key={movie.id || `${rIdx}-${cIdx}`}
                  movie={movie}
                  isFocused={isItemFocused}
                  onSelect={onSelectMovie}
                  onContextMenu={onContextMenuMovie}
                />
              );
            })
          ))}
        </div>
      )}
    </div>
  );
}
