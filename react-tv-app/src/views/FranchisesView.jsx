import React from 'react';
import { CarouselRow } from '../components/CarouselRow';
import { EmptyCatalogPanel, ServerStatusPanel } from '../components/StatusStatePanel';

const FRANCHISE_CATEGORIES = [
  'Todas',
  'Super-Heróis',
  'Ação & Aventura',
  'Ficção & Fantasia',
  'Animação & Família',
  'Terror & Suspense'
];

export function FranchisesView({
  sections = [],
  totalFranchises = 0,
  searchQuery = '',
  onSearchChange,
  selectedCategory = 'Todas',
  onSelectCategory,
  activeZone,
  rowIndex,
  colIndex,
  onSelectFranchise,
  serverStatus = 'checking',
  isLoading = false,
  onRetryConnection,
  embeddedInHome = false
}) {
  const isRowsFocused = activeZone === 'rows';

  return (
    <div className="tv-view-container tv-franchises-view" style={{ paddingTop: embeddedInHome ? '14px' : '76px' }}>
      <div className="tv-page-header" style={{ paddingBottom: '12px' }}>
        <div className="tv-page-header-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <h1 className="tv-page-title" style={{ marginBottom: '4px' }}>Franquias & Sagas Completas</h1>
            <p style={{ color: 'var(--text-muted)', fontSize: '14px', margin: 0 }}>
              Baixe coleções inteiras em ordem cronológica (Homem de Ferro, Os Vingadores, Harry Potter e mais {totalFranchises > 0 ? `• ${totalFranchises} franquias` : ''})
            </p>
          </div>

          <div className="tv-franchise-search-box">
            <span className="material-icons" style={{ fontSize: '20px', color: 'var(--text-muted)' }}>search</span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange?.(e.target.value)}
              placeholder="Filtrar franquia (ex: Homem de Ferro, Vingadores...)"
              className="tv-franchise-search-input"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange?.('')}
                style={{ color: 'var(--text-muted)', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
                title="Limpar busca"
              >
                <span className="material-icons" style={{ fontSize: '18px' }}>close</span>
              </button>
            )}
          </div>
        </div>

        {/* Pílulas de Categoria */}
        <div className="tv-franchise-cat-bar">
          {FRANCHISE_CATEGORIES.map(cat => (
            <button
              key={cat}
              type="button"
              className={`tv-franchise-cat-pill ${selectedCategory === cat ? 'active' : ''}`}
              onClick={() => onSelectCategory?.(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <div className="tv-sections-container">
        {sections.length === 0 && isLoading && (
          <div className="tv-home-feedback" role="status" aria-live="polite">
            <span className="tv-home-spinner" />
            <strong>Carregando franquias</strong>
            <span>Organizando coleções e verificando filmes já salvos…</span>
          </div>
        )}

        {sections.length === 0 && !isLoading && serverStatus !== 'online' && (
          <ServerStatusPanel
            status={serverStatus}
            title="Não foi possível carregar as franquias"
            onRetry={onRetryConnection}
            isFocused={isRowsFocused && rowIndex === 0}
          />
        )}

        {sections.length === 0 && !isLoading && serverStatus === 'online' && (
          <EmptyCatalogPanel
            title="Nenhuma franquia encontrada"
            message={searchQuery ? `Nenhuma franquia corresponde a "${searchQuery}".` : 'Nenhuma franquia encontrada nesta categoria.'}
          />
        )}

        {sections.map((section, idx) => {
          const isCurrentRowFocused = isRowsFocused && rowIndex === idx;
          return (
            <CarouselRow
              key={section.id || idx}
              sectionId={section.id}
              title={section.title}
              movies={section.movies}
              isRowFocused={isCurrentRowFocused}
              focusedColIndex={colIndex}
              onSelectMovie={onSelectFranchise}
              onContextMenuMovie={onSelectFranchise}
              hasSeeMore={false}
              isSeries={false}
            />
          );
        })}
      </div>
    </div>
  );
}

export default FranchisesView;
