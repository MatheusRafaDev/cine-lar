import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { motion } from 'framer-motion';
import { downloadFranchise, getFranchiseById } from '../services/api';

const QUALITY_OPTIONS = [
  { id: '1080p', label: '1080p Full HD', hint: 'Recomendado' },
  { id: '4k', label: '4K UHD', hint: 'Ultra HD' },
  { id: '720p', label: '720p HD', hint: 'Mais leve' }
];

export function FranchiseModal({
  franchise,
  relatedFranchises = [],
  storage = null,
  modalActionRef = null,
  onClose,
  onOpenMovie,
  onSwitchFranchise,
  onDownloadStarted,
  onGoToDownloads
}) {
  const [franchiseData, setFranchiseData] = useState(franchise);
  const [quality, setQuality] = useState('1080p');
  const driveFreeGB = storage?.drive?.freeGB;
  const isDriveLowSpace = driveFreeGB !== null && driveFreeGB !== undefined && driveFreeGB < 2.5;
  const [destination, setDestination] = useState('local');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [downloadResult, setDownloadResult] = useState(null);

  // Foco para navegação por controle remoto:
  // row 0 = Botão principal de baixar franquia
  // row 1 = Qualidade (col 0..2), Destino (col 3..4), Seleção (col 5..6)
  // row >= 2 = Lista de filmes (movieIdx = row - 2; col 0 = checkbox, col 1 = abrir/assistir)
  const [navRow, setNavRow] = useState(0);
  const [navCol, setNavCol] = useState(0);

  const toastTimerRef = useRef(null);
  const movieRowRefs = useRef([]);

  const showToast = useCallback((msg) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(''), 4500);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  useEffect(() => {
    if (!franchise) return;
    setFranchiseData(franchise);
    setDownloadResult(null);
    setNavRow(0);
    setNavCol(0);

    // Seleciona por padrão todos os filmes que ainda não estão salvos nem baixando
    const initialMissing = new Set(
      (franchise.movies || [])
        .filter(m => !m.isLocal && !(m.isDownloading && m.downloadStatus === 'downloading'))
        .map(m => m.imdbId || m.id)
        .filter(Boolean)
    );
    setSelectedIds(initialMissing);

    // Atualiza status real-time do servidor se disponível
    if (franchise.id && !franchise.isDynamic) {
      let active = true;
      getFranchiseById(franchise.id).then(fresh => {
        if (active && fresh) {
          setFranchiseData(fresh);
          setSelectedIds(new Set(
            (fresh.movies || [])
              .filter(m => !m.isLocal && !(m.isDownloading && m.downloadStatus === 'downloading'))
              .map(m => m.imdbId || m.id)
              .filter(Boolean)
          ));
        }
      });
      return () => { active = false; };
    }
  }, [franchise?.id]);

  const movies = useMemo(() => franchiseData?.movies || [], [franchiseData]);
  const totalCount = movies.length;
  const localCount = movies.filter(m => m.isLocal).length;
  const downloadingCount = movies.filter(m => !m.isLocal && m.isDownloading).length;
  const missingMovies = useMemo(
    () => movies.filter(m => !m.isLocal && !(m.isDownloading && m.downloadStatus === 'downloading')),
    [movies]
  );

  const selectedMissingCount = useMemo(() => {
    return movies.filter(m => {
      const id = m.imdbId || m.id;
      return id && selectedIds.has(id) && !m.isLocal && !(m.isDownloading && m.downloadStatus === 'downloading');
    }).length;
  }, [movies, selectedIds]);

  const toggleMovieSelection = useCallback((movie) => {
    if (!movie) return;
    if (movie.isLocal) {
      showToast(`"${movie.title}" já está salvo!`);
      return;
    }
    if (movie.isDownloading && movie.downloadStatus === 'downloading') {
      showToast(`"${movie.title}" já está na fila de downloads.`);
      return;
    }
    const id = movie.imdbId || movie.id;
    if (!id) return;
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, [showToast]);

  const selectOnlyMissing = useCallback(() => {
    setSelectedIds(new Set(missingMovies.map(m => m.imdbId || m.id).filter(Boolean)));
  }, [missingMovies]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const handleStartFranchiseDownload = useCallback(async () => {
    if (isSubmitting) return;
    if (missingMovies.length === 0) {
      showToast('Todos os filmes desta franquia já estão salvos ou em download!');
      return;
    }
    const targetIds = Array.from(selectedIds);
    if (targetIds.length === 0) {
      showToast('Selecione pelo menos 1 filme para baixar.');
      return;
    }

    setIsSubmitting(true);
    setDownloadResult(null);
    showToast(`Buscando as melhores versões PT-BR (${quality.toUpperCase()}) para ${targetIds.length} filme(s)...`);

    try {
      const res = await downloadFranchise({
        franchiseId: franchiseData?.id || '',
        franchiseName: franchiseData?.name || 'Franquia',
        imdbIds: targetIds,
        movies: franchiseData?.isDynamic ? movies : undefined,
        preferredQuality: quality,
        audioPreference: 'pt-br',
        destination,
        skipExisting: true
      });

      if (res && res.success) {
        setDownloadResult(res);
        showToast(res.message || `Download da franquia "${franchiseData?.name}" iniciado!`);
        onDownloadStarted?.();

        if (franchiseData?.id && !franchiseData.isDynamic) {
          const fresh = await getFranchiseById(franchiseData.id);
          if (fresh) {
            setFranchiseData(fresh);
            setSelectedIds(new Set(
              (fresh.movies || [])
                .filter(m => !m.isLocal && !(m.isDownloading && m.downloadStatus === 'downloading'))
                .map(m => m.imdbId || m.id)
                .filter(Boolean)
            ));
          }
        }
      } else {
        showToast(res?.error || 'Não foi possível iniciar o download da franquia.');
      }
    } catch (err) {
      showToast(`Erro ao baixar franquia: ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  }, [isSubmitting, missingMovies.length, selectedIds, quality, destination, franchiseData, movies, onDownloadStarted, showToast]);

  // Auto-scroll suave quando navega pelos filmes pelo controle remoto
  useEffect(() => {
    if (navRow >= 2) {
      const el = movieRowRefs.current[navRow - 2];
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [navRow]);

  // Registra controles D-Pad no modalActionRef
  useEffect(() => {
    if (!modalActionRef) return;
    const maxRow = 2 + Math.max(0, movies.length - 1);
    modalActionRef.current = {
      isSubDialogOpen: () => true,
      handleBack: () => {
        onClose?.();
        return true;
      },
      handleSubNav: (delta) => {
        setNavRow(r => {
          const next = Math.max(0, Math.min(maxRow, r + delta));
          if (next === 0) setNavCol(0);
          else if (next === 1) setNavCol(c => Math.min(6, c));
          else setNavCol(c => Math.min(1, c));
          return next;
        });
      },
      handleSubDir: (delta) => {
        setNavCol(c => {
          if (navRow === 0) {
            const maxC = downloadResult?.queuedCount > 0 ? 1 : 0;
            return Math.max(0, Math.min(maxC, c + delta));
          }
          if (navRow === 1) return Math.max(0, Math.min(6, c + delta));
          return Math.max(0, Math.min(1, c + delta));
        });
      },
      handleSubEnter: () => {
        if (navRow === 0) {
          if (navCol === 1 && downloadResult?.queuedCount > 0 && onGoToDownloads) {
            onGoToDownloads();
          } else {
            handleStartFranchiseDownload();
          }
          return;
        }
        if (navRow === 1) {
          if (navCol === 0) setQuality('1080p');
          else if (navCol === 1) setQuality('4k');
          else if (navCol === 2) setQuality('720p');
          else if (navCol === 3) setDestination('local');
          else if (navCol === 4) setDestination('drive');
          else if (navCol === 5) selectOnlyMissing();
          else if (navCol === 6) clearSelection();
          return;
        }
        const mIdx = navRow - 2;
        const mov = movies[mIdx];
        if (!mov) return;
        if (navCol === 0) {
          toggleMovieSelection(mov);
        } else {
          onOpenMovie?.(mov);
        }
      },
      getStreamBaseIndex: () => 1,
      getItemsCount: () => 1,
      triggerAction: () => handleStartFranchiseDownload()
    };
  }, [
    modalActionRef,
    movies,
    navRow,
    navCol,
    downloadResult,
    onClose,
    onGoToDownloads,
    handleStartFranchiseDownload,
    selectOnlyMissing,
    clearSelection,
    toggleMovieSelection,
    onOpenMovie
  ]);

  if (!franchiseData) return null;

  const backdrop = franchiseData.backdrop || movies[0]?.backdrop || movies[0]?.poster || '';
  const poster = franchiseData.poster || movies[0]?.poster || '';
  const isAllComplete = totalCount > 0 && localCount >= totalCount;

  return (
    <motion.div
      className="tv-modal-backdrop"
      onClick={onClose}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
    >
      <motion.div
        className="tv-modal-container tv-franchise-modal-container"
        onClick={e => e.stopPropagation()}
        initial={{ opacity: 0, scale: 0.94, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 15 }}
        transition={{ type: 'spring', damping: 28, stiffness: 350 }}
      >
        {/* Hero Header */}
        <div
          className="tv-modal-hero tv-franchise-modal-hero"
          style={{ backgroundImage: backdrop ? `url(${backdrop})` : undefined }}
        >
          <button
            type="button"
            className="tv-details-back-btn"
            onClick={onClose}
            style={{
              position: 'absolute',
              top: '24px',
              left: '28px',
              zIndex: 10,
              background: 'rgba(0, 0, 0, 0.65)',
              border: '1px solid rgba(255, 255, 255, 0.2)',
              color: '#FFF',
              borderRadius: '50px',
              padding: '9px 18px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              cursor: 'pointer',
              fontWeight: 700,
              fontSize: '14px'
            }}
          >
            <span className="material-icons" style={{ fontSize: '20px' }}>arrow_back</span>
            <span>Voltar</span>
          </button>

          <div className="tv-modal-hero-gradient" />

          <div className="tv-modal-hero-content">
            {poster && (
              <img
                src={poster}
                alt={franchiseData.name}
                className="tv-modal-poster"
              />
            )}

            <div className="tv-modal-meta-box">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                <span className="tv-franchise-modal-tag">
                  <span className="material-icons" style={{ fontSize: '14px' }}>{franchiseData.icon || 'collections_bookmark'}</span>
                  <span>FRANQUIA COMPLETA • {totalCount} FILMES</span>
                </span>
                {franchiseData.category && (
                  <span className="tv-badge-pill">{franchiseData.category}</span>
                )}
              </div>

              <h1 className="tv-modal-title">{franchiseData.name}</h1>

              <div className="tv-modal-pills">
                {franchiseData.subtitle && (
                  <span className="tv-badge-pill">{franchiseData.subtitle}</span>
                )}
                {localCount > 0 && (
                  <span className="tv-badge-pill" style={{ background: 'rgba(34, 197, 94, 0.2)', color: '#4ade80', fontWeight: 700 }}>
                    ✓ {localCount} {localCount === 1 ? 'salvo' : 'salvos'}
                  </span>
                )}
                {downloadingCount > 0 && (
                  <span className="tv-badge-pill" style={{ background: 'rgba(59, 130, 246, 0.25)', color: '#93c5fd', fontWeight: 700 }}>
                    ⬇ {downloadingCount} baixando
                  </span>
                )}
                {missingMovies.length > 0 && (
                  <span className="tv-badge-pill" style={{ background: 'rgba(245, 158, 11, 0.2)', color: '#fbbf24', fontWeight: 700 }}>
                    {missingMovies.length} {missingMovies.length === 1 ? 'disponível' : 'disponíveis'}
                  </span>
                )}
              </div>

              {/* Botão Principal de Download da Franquia */}
              <div className="tv-hero-actions" style={{ marginTop: '14px' }}>
                <button
                  type="button"
                  className={`tv-btn tv-btn-download-all ${navRow === 0 && navCol === 0 ? 'focused' : ''}`}
                  disabled={isSubmitting || (isAllComplete && selectedMissingCount === 0)}
                  onClick={handleStartFranchiseDownload}
                  style={{
                    background: isAllComplete
                      ? 'rgba(34, 197, 94, 0.25)'
                      : 'linear-gradient(135deg, #E50914, #B91C1C)',
                    color: '#FFF',
                    padding: '13px 26px',
                    fontSize: '15px',
                    fontWeight: 800,
                    boxShadow: isAllComplete ? 'none' : '0 8px 24px rgba(229, 9, 20, 0.35)'
                  }}
                >
                  <span className={`material-icons ${isSubmitting ? 'tv-server-state-icon-checking' : ''}`}>
                    {isSubmitting
                      ? 'sync'
                      : isAllComplete
                      ? 'check_circle'
                      : 'download_for_offline'}
                  </span>
                  <span>
                    {isSubmitting
                      ? 'Iniciando Downloads...'
                      : isAllComplete
                      ? 'Franquia 100% Salva no Disco!'
                      : selectedMissingCount > 0
                      ? `Baixar Franquia (${selectedMissingCount} ${selectedMissingCount === 1 ? 'filme' : 'filmes'})`
                      : 'Selecione Filmes Abaixo'}
                  </span>
                </button>

                {downloadResult?.queuedCount > 0 && onGoToDownloads && (
                  <button
                    type="button"
                    className={`tv-btn tv-btn-secondary ${navRow === 0 && navCol === 1 ? 'focused' : ''}`}
                    onClick={onGoToDownloads}
                  >
                    <span className="material-icons">downloading</span>
                    <span>Acompanhar Downloads ({downloadResult.queuedCount})</span>
                  </button>
                )}
              </div>

              {toastMessage && (
                <div className="tv-modal-toast">
                  <span className="material-icons" style={{ fontSize: '18px', color: '#22c55e' }}>info</span>
                  <span>{toastMessage}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Corpo do Modal: Preferências + Lista Cronológica */}
        <div className="tv-modal-body">
          {franchiseData.description && (
            <p className="tv-modal-synopsis" style={{ marginBottom: '16px' }}>{franchiseData.description}</p>
          )}

          {/* Franquias relacionadas (ex: Homem de Ferro <-> Universo Marvel Saga do Infinito) */}
          {relatedFranchises && relatedFranchises.length > 0 && onSwitchFranchise && (
            <div className="tv-franchise-related-bar">
              <span style={{ fontSize: '13px', color: 'var(--text-muted)', fontWeight: 600 }}>
                Também faz parte de:
              </span>
              {relatedFranchises.map(rf => (
                <button
                  key={rf.id}
                  type="button"
                  className="tv-franchise-related-pill"
                  onClick={() => onSwitchFranchise(rf)}
                >
                  <span className="material-icons" style={{ fontSize: '15px' }}>{rf.icon || 'auto_awesome'}</span>
                  <span>{rf.name} ({rf.totalCount} filmes)</span>
                  <span className="material-icons" style={{ fontSize: '15px' }}>arrow_forward</span>
                </button>
              ))}
            </div>
          )}

          {/* Barra de Opções (Qualidade, Destino e Seleção) */}
          <div className="tv-franchise-options-bar">
            <div className="tv-franchise-option-group">
              <span className="tv-franchise-option-label">Qualidade PT-BR:</span>
              <div className="tv-franchise-option-pills">
                {QUALITY_OPTIONS.map((opt, idx) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`tv-franchise-pill-btn ${quality === opt.id ? 'active' : ''} ${navRow === 1 && navCol === idx ? 'focused' : ''}`}
                    onClick={() => setQuality(opt.id)}
                  >
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="tv-franchise-option-group">
              <span className="tv-franchise-option-label">Salvar em:</span>
              <div className="tv-franchise-option-pills">
                <button
                  type="button"
                  className={`tv-franchise-pill-btn ${destination === 'local' ? 'active' : ''} ${navRow === 1 && navCol === 3 ? 'focused' : ''}`}
                  onClick={() => setDestination('local')}
                >
                  <span className="material-icons" style={{ fontSize: '15px' }}>folder</span>
                  <span>PC (D:\Filmes\Franquias{storage?.local?.freeGB ? ` • ${storage.local.freeGB} GB` : ''})</span>
                </button>
                <button
                  type="button"
                  className={`tv-franchise-pill-btn ${destination === 'drive' ? 'active' : ''} ${navRow === 1 && navCol === 4 ? 'focused' : ''}`}
                  onClick={() => setDestination('drive')}
                  title={isDriveLowSpace ? `Google Drive com apenas ${driveFreeGB} GB livres` : 'Salvar no Google Drive'}
                >
                  <span className="material-icons" style={{ fontSize: '15px' }}>cloud</span>
                  <span>Drive{driveFreeGB !== undefined && driveFreeGB !== null ? ` (${driveFreeGB} GB)` : ''}</span>
                </button>
              </div>
            </div>

            <div className="tv-franchise-option-group">
              <span className="tv-franchise-option-label">Seleção:</span>
              <div className="tv-franchise-option-pills">
                <button
                  type="button"
                  className={`tv-franchise-pill-btn ${navRow === 1 && navCol === 5 ? 'focused' : ''}`}
                  onClick={selectOnlyMissing}
                >
                  <span>Selecionar Faltantes ({missingMovies.length})</span>
                </button>
                <button
                  type="button"
                  className={`tv-franchise-pill-btn ${navRow === 1 && navCol === 6 ? 'focused' : ''}`}
                  onClick={clearSelection}
                >
                  <span>Limpar</span>
                </button>
              </div>
            </div>
          </div>

          {destination === 'drive' && isDriveLowSpace && (
            <div className="tv-downloads-warning-banner" style={{ marginBottom: '16px' }}>
              <span className="material-icons tv-downloads-warning-icon">warning</span>
              <div className="tv-downloads-warning-content">
                <span className="tv-downloads-warning-title">Pouco espaço no Google Drive ({driveFreeGB} GB livres)</span>
                <span className="tv-downloads-warning-sub">
                  Uma franquia completa ocupa vários gigabytes. Se o Drive não tiver espaço suficiente, o servidor salvará automaticamente na Pasta Local (D:\Filmes\Franquias).
                </span>
              </div>
            </div>
          )}

          {/* Resultado do último download em lote */}
          {downloadResult && (downloadResult.queuedCount > 0 || downloadResult.failedCount > 0) && (
            <div className="tv-franchise-result-box">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, color: '#4ade80' }}>
                <span className="material-icons" style={{ fontSize: '20px' }}>check_circle</span>
                <span>{downloadResult.message}</span>
              </div>
              {downloadResult.queued?.length > 0 && (
                <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '6px' }}>
                  Na fila: {downloadResult.queued.map(q => `${q.title} (${q.quality}${q.size ? ` • ${q.size}` : ''})`).join(' | ')}
                </div>
              )}
              {downloadResult.failed?.length > 0 && (
                <div style={{ fontSize: '13px', color: '#fca5a5', marginTop: '4px' }}>
                  Sem fonte encontrada: {downloadResult.failed.map(f => f.title).join(', ')}
                </div>
              )}
            </div>
          )}

          {/* Lista Cronológica de Filmes da Franquia */}
          <div className="tv-franchise-movies-header">
            <h3 className="tv-streams-section-title">
              <span className="material-icons" style={{ fontSize: '20px', color: 'var(--focus-border)' }}>format_list_numbered</span>
              <span>Filmes da Franquia em Ordem ({totalCount})</span>
            </h3>
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
              Pasta: D:\Filmes\Franquias\{franchiseData.name}
            </span>
          </div>

          <div className="tv-franchise-movie-list">
            {movies.map((mov, idx) => {
              const id = mov.imdbId || mov.id;
              const isSelected = Boolean(id && selectedIds.has(id));
              const isRowFocused = navRow === idx + 2;
              const isBusy = mov.isDownloading && mov.downloadStatus === 'downloading';
              const isPaused = mov.isDownloading && mov.downloadStatus === 'paused';
              const canToggle = !mov.isLocal && !isBusy;

              return (
                <div
                  key={id || idx}
                  ref={el => { movieRowRefs.current[idx] = el; }}
                  className={`tv-franchise-movie-row ${isRowFocused ? 'focused' : ''} ${mov.isLocal ? 'is-local' : ''}`}
                  onClick={() => canToggle ? toggleMovieSelection(mov) : onOpenMovie?.(mov)}
                >
                  {/* Checkbox / Status */}
                  <button
                    type="button"
                    className={`tv-franchise-check-btn ${isSelected ? 'checked' : ''} ${isRowFocused && navCol === 0 ? 'focused' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleMovieSelection(mov);
                    }}
                    disabled={!canToggle}
                    aria-label={isSelected ? 'Remover da seleção' : 'Incluir no download'}
                  >
                    <span className="material-icons" style={{ fontSize: '20px' }}>
                      {mov.isLocal
                        ? 'check_circle'
                        : isBusy
                        ? 'downloading'
                        : isSelected
                        ? 'check_box'
                        : 'check_box_outline_blank'}
                    </span>
                  </button>

                  {/* Número de ordem */}
                  <span className="tv-franchise-order-num">#{mov.order || idx + 1}</span>

                  {/* Mini Poster */}
                  <img
                    src={mov.poster}
                    alt={mov.title}
                    className="tv-franchise-movie-thumb"
                    loading="lazy"
                    onError={(e) => { e.target.style.visibility = 'hidden'; }}
                  />

                  {/* Título e Status */}
                  <div className="tv-franchise-movie-info">
                    <div className="tv-franchise-movie-title">
                      {mov.title} {mov.year ? `(${mov.year})` : ''}
                    </div>
                    <div className="tv-franchise-movie-sub">
                      {mov.originalTitle && mov.originalTitle !== mov.title ? `${mov.originalTitle} • ` : ''}
                      {mov.isLocal ? (
                        <span style={{ color: mov.isDrive ? '#8AB4F8' : '#4ade80', fontWeight: 700 }}>
                          {mov.isDrive ? '☁ Salvo no Google Drive' : '✓ Salvo no Computador'}
                        </span>
                      ) : isBusy ? (
                        <span style={{ color: '#60a5fa', fontWeight: 700 }}>
                          ⬇ Baixando ({Math.round(mov.downloadProgress || 0)}%)
                        </span>
                      ) : isPaused ? (
                        <span style={{ color: '#fbbf24', fontWeight: 700 }}>
                          ⏸ Pausado ({Math.round(mov.downloadProgress || 0)}%) — marcado para retomar
                        </span>
                      ) : (
                        <span>Pronto para baixar (PT-BR / {quality.toUpperCase()})</span>
                      )}
                    </div>
                  </div>

                  {/* Ação Rápida Individual */}
                  {onOpenMovie && (
                    <button
                      type="button"
                      className={`tv-btn tv-btn-secondary tv-franchise-open-movie-btn ${isRowFocused && navCol === 1 ? 'focused' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenMovie(mov);
                      }}
                    >
                      <span className="material-icons" style={{ fontSize: '17px' }}>
                        {mov.isLocal ? 'play_arrow' : 'open_in_new'}
                      </span>
                      <span>{mov.isLocal ? 'Assistir' : 'Ver Fontes'}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

export default FranchiseModal;
