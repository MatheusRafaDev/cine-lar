import React, { useEffect, useRef } from 'react';
import { ServerStatusPanel } from '../components/StatusStatePanel';

const DOWNLOAD_FILTER_OPTIONS = [
  { id: 'all', label: 'Todos', icon: 'apps' },
  { id: 'active', label: 'Baixando', icon: 'arrow_downward' },
  { id: 'queued', label: 'Na Fila', icon: 'hourglass_empty' },
  { id: 'paused', label: 'Pausados', icon: 'pause_circle_outline' },
  { id: 'completed', label: 'Concluídos', icon: 'check_circle_outline' },
  { id: 'error', label: 'Com Erro', icon: 'error_outline' }
];

const DOWNLOAD_SORT_OPTIONS = [
  { id: 'smart', label: 'Padrão (Ativos primeiro)' },
  { id: 'progress', label: 'Maior progresso' },
  { id: 'speed', label: 'Maior velocidade' },
  { id: 'recent', label: 'Mais recentes' },
  { id: 'name', label: 'Nome (A–Z)' },
  { id: 'size', label: 'Maior tamanho' }
];

export function DownloadsView({
  downloads = [],
  allDownloadsCount = 0,
  downloadCounts = {},
  filterId = 'all',
  onChangeFilter = () => {},
  sortBy = 'smart',
  onChangeSort = () => {},
  searchQuery = '',
  onSearchChange = () => {},
  onBatchAction = () => {},
  storage = null,
  stats = null,
  activeZone = 'rows',
  focusedIndex = 0,
  actionIndex = 0,
  serverStatus = 'checking',
  onRetryConnection,
  onPlayDownload,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onSwitchDestination,
  onPrioritizeDownload,
  onBoostDownload,
  onContextMenu
}) {
  const isListFocused = activeZone === 'rows';
  const cardRefs = useRef([]);

  // Auto-scroll para manter o item focado visível na TV
  useEffect(() => {
    if (isListFocused && cardRefs.current[focusedIndex]) {
      cardRefs.current[focusedIndex].scrollIntoView({
        behavior: 'auto',
        block: 'nearest'
      });
    }
  }, [isListFocused, focusedIndex]);

  const handleDeleteClick = (e, item) => {
    e.stopPropagation();
    onCancelDownload?.(item, true);
  };

  const handlePauseResumeClick = (e, item) => {
    e.stopPropagation();
    if (item.isPaused || item.status === 'paused') {
      onResumeDownload?.(item);
    } else {
      onPauseDownload?.(item);
    }
  };

  const handleCardContextMenu = (e, item) => {
    e.preventDefault();
    e.stopPropagation();
    onContextMenu?.(item);
  };

  // Percentual de uso de disco
  const diskPercent = storage && storage.totalSpaceGB && storage.usedSpaceGB
    ? Math.min(100, Math.max(0, Math.round((storage.usedSpaceGB / storage.totalSpaceGB) * 100)))
    : null;

  return (
    <div className="tv-view-container tv-downloads-view" style={{ paddingTop: '72px' }}>
      {/* Cabeçalho da Página */}
      <div className="tv-downloads-header">
        <div>
          <h1 className="tv-page-title" style={{ marginBottom: '4px' }}>Downloads & Armazenamento</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '14px', margin: 0 }}>
            Controle a fila de downloads, ordene prioridades e acompanhe o uso do disco em tempo real.
          </p>
        </div>
        <div className="tv-downloads-path-badge" title="Pasta padrão de downloads locais">
          <span className="material-icons" style={{ fontSize: '18px', color: 'var(--focus-border)' }}>folder</span>
          <span>{storage?.savePath || 'Pasta Local'}</span>
        </div>
      </div>

      {/* Banner de Aviso de Espaço Reduzido no Google Drive */}
      {storage?.drive && storage.drive.freeGB !== null && storage.drive.freeGB < 2.0 && (
        <div className="tv-downloads-warning-banner">
          <span className="material-icons tv-downloads-warning-icon">info</span>
          <div className="tv-downloads-warning-content">
            <span className="tv-downloads-warning-title">Espaço reduzido no Google Drive ({storage.drive.freeGB} GB disponíveis)</span>
            <span className="tv-downloads-warning-sub">
              Filmes em alta definição costumam ocupar entre 2 e 5 GB. Recomendamos salvar na <strong>Pasta Local ({storage?.savePath || 'PC'})</strong>{storage.local?.freeGB || storage.freeSpaceGB ? ` (${storage.local?.freeGB || storage.freeSpaceGB} GB livres)` : ''}.
            </span>
          </div>
        </div>
      )}

      {/* Grid de Métricas do Servidor e Disco */}
      {serverStatus === 'online' && <div className="tv-downloads-stats-grid">
        {/* Card 1: Velocidade Agregada */}
        <div className="tv-downloads-stat-card">
          <div className="tv-downloads-stat-icon-wrapper" style={{ background: 'rgba(59, 130, 246, 0.15)', color: '#3b82f6' }}>
            <span className="material-icons" style={{ fontSize: '28px' }}>speed</span>
          </div>
          <div className="tv-downloads-stat-content">
            <span className="tv-downloads-stat-label">Taxa de Transferência</span>
            <div className="tv-downloads-stat-value">
              {stats?.totalDownloadSpeed || '0 B/s'}
            </div>
            <span className="tv-downloads-stat-sub">
              {stats?.activeCount || 0}/{stats?.maxConcurrent || 3} ativo(s)
              {stats?.pausedForStreamCount > 0 ? ` • ${stats.pausedForStreamCount} em Modo Cinema` : ` • ↑ ${stats?.totalUploadSpeed || '0 B/s'}`}
            </span>
          </div>
        </div>

        {/* Card 2: Fila de Downloads */}
        <div className="tv-downloads-stat-card">
          <div className="tv-downloads-stat-icon-wrapper" style={{ background: 'rgba(34, 197, 94, 0.15)', color: '#22c55e' }}>
            <span className="material-icons" style={{ fontSize: '28px' }}>download_for_offline</span>
          </div>
          <div className="tv-downloads-stat-content">
            <span className="tv-downloads-stat-label">Status da Fila</span>
            <div className="tv-downloads-stat-value">
              {stats?.completedCount || 0} Concluído(s)
            </div>
            <span className="tv-downloads-stat-sub">
              {stats?.activeCount || 0} Baixando
              {stats?.queuedCount > 0 ? ` | ${stats.queuedCount} Na Fila` : ''}
              {` | ${stats?.pausedCount || 0} Pausado(s)`}
            </span>
          </div>
        </div>

        {/* Card 3: Armazenamento em Disco */}
        <div className="tv-downloads-stat-card">
          <div className="tv-downloads-stat-icon-wrapper" style={{ background: 'rgba(245, 197, 24, 0.15)', color: 'var(--focus-border)' }}>
            <span className="material-icons" style={{ fontSize: '28px' }}>hard_drive</span>
          </div>
          <div className="tv-downloads-stat-content" style={{ flex: 1 }}>
            <span className="tv-downloads-stat-label">Armazenamento em Disco</span>
            <div className="tv-downloads-stat-value">
              {storage?.freeSpaceGB !== null && storage?.freeSpaceGB !== undefined
                ? `${storage.freeSpaceGB} GB Livres`
                : 'Disco Local'}
            </div>
            {diskPercent !== null && (
              <div className="tv-downloads-mini-progress">
                <div
                  className="tv-downloads-mini-progress-fill"
                  style={{
                    width: `${diskPercent}%`,
                    background: diskPercent > 90 ? '#ef4444' : 'var(--focus-border)'
                  }}
                />
              </div>
            )}
            <span className="tv-downloads-stat-sub">
              {storage?.drive?.freeGB !== null && storage?.drive?.freeGB !== undefined ? (
                <>PC: {storage.freeSpaceGB} GB livres • Drive: {storage.drive.freeGB} GB</>
              ) : storage?.totalSpaceGB ? (
                `${storage.usedSpaceGB} GB usados de ${storage.totalSpaceGB} GB (${diskPercent}% usado)`
              ) : (
                storage?.savePath || 'Disco Local'
              )}
            </span>
          </div>
        </div>
      </div>}

      {/* Barra de Filtros, Ordenação e Ações em Lote */}
      {serverStatus === 'online' && (allDownloadsCount > 0 || downloads.length > 0) && (
        <div className="tv-organizer-toolbar">
          <div className="tv-filter-chips">
            {DOWNLOAD_FILTER_OPTIONS.map(opt => {
              const countForFilter = opt.id === 'all'
                ? allDownloadsCount
                : (downloadCounts[opt.id] || 0);
              if (opt.id === 'error' && countForFilter === 0 && filterId !== 'error') return null;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`tv-filter-chip ${filterId === opt.id ? 'active' : ''}`}
                  onClick={() => onChangeFilter(opt.id)}
                >
                  <span className="material-icons" style={{ fontSize: '14px' }}>{opt.icon}</span>
                  <span>{opt.label}</span>
                  <span className="tv-filter-chip-count">{countForFilter}</span>
                </button>
              );
            })}
          </div>

          <div className="tv-toolbar-controls">
            {allDownloadsCount >= 4 && (
              <div className="tv-toolbar-search">
                <span className="material-icons" style={{ fontSize: '16px', color: 'var(--text-muted)' }}>search</span>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Filtrar por nome..."
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    style={{ color: 'var(--text-muted)', display: 'flex', cursor: 'pointer' }}
                    title="Limpar filtro"
                  >
                    <span className="material-icons" style={{ fontSize: '15px' }}>close</span>
                  </button>
                )}
              </div>
            )}

            <label className="tv-sort-box" title="Ordenar downloads">
              <span className="material-icons" style={{ fontSize: '16px' }}>sort</span>
              <select
                value={sortBy}
                onChange={(e) => onChangeSort(e.target.value)}
                className="tv-sort-select"
              >
                {DOWNLOAD_SORT_OPTIONS.map(s => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </label>

            {(downloadCounts.active || 0) > 0 && (
              <button
                type="button"
                className="tv-batch-btn accent"
                onClick={() => onBatchAction('boost-active')}
                title="Reconsultar trackers e DHT em todos os downloads ativos"
              >
                <span className="material-icons" style={{ fontSize: '15px' }}>speed</span>
                <span>Turbinar Fontes</span>
              </button>
            )}

            {((downloadCounts.active || 0) + (downloadCounts.queued || 0)) > 0 && (
              <button
                type="button"
                className="tv-batch-btn"
                onClick={() => onBatchAction('pause-all')}
                title="Pausar todos os downloads ativos e da fila"
              >
                <span className="material-icons" style={{ fontSize: '15px' }}>pause</span>
                <span>Pausar Todos</span>
              </button>
            )}

            {((downloadCounts.paused || 0) + (downloadCounts.error || 0)) > 0 && (
              <button
                type="button"
                className="tv-batch-btn"
                onClick={() => onBatchAction('resume-all')}
                title="Retomar todos os downloads pausados"
              >
                <span className="material-icons" style={{ fontSize: '15px' }}>play_arrow</span>
                <span>Retomar Todos</span>
              </button>
            )}

            {(downloadCounts.completed || 0) > 0 && (
              <button
                type="button"
                className="tv-batch-btn danger-soft"
                onClick={() => onBatchAction('clear-completed')}
                title="Remove concluídos apenas desta lista (mantém os arquivos no disco)"
              >
                <span className="material-icons" style={{ fontSize: '15px' }}>cleaning_services</span>
                <span>Limpar Concluídos</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Lista de Downloads ou Estado Vazio */}
      {downloads.length === 0 ? (
        serverStatus !== 'online' ? (
          <ServerStatusPanel
            status={serverStatus}
            title="Downloads indisponíveis"
            message="Os downloads ficam salvos no computador. Conecte-se ao servidor para ver a fila e o histórico."
            onRetry={onRetryConnection}
            isFocused={isListFocused && focusedIndex === 0}
          />
        ) : allDownloadsCount > 0 ? (
          <div className="tv-empty-container tv-downloads-empty-box" style={{ padding: '44px 32px' }}>
            <span className="material-icons" style={{ fontSize: '48px', color: 'var(--text-subtle)' }}>filter_list_off</span>
            <h2 style={{ fontSize: '20px', fontWeight: 700, margin: '12px 0 6px 0' }}>Nenhum download neste filtro</h2>
            <p style={{ color: 'var(--text-muted)', fontSize: '14px', margin: '0 auto 18px auto' }}>
              Existem {allDownloadsCount} item(ns) no gerenciador em outras categorias.
            </p>
            <button
              type="button"
              className="tv-btn tv-btn-primary"
              onClick={() => {
                onChangeFilter('all');
                onSearchChange('');
              }}
            >
              Mostrar Todos os Downloads
            </button>
          </div>
        ) : (
        <div className="tv-empty-container tv-downloads-empty-box">
          <div className="tv-downloads-empty-icon">
            <span className="material-icons" style={{ fontSize: '56px', color: 'var(--text-subtle)' }}>cloud_download</span>
          </div>
          <h2 style={{ fontSize: '22px', fontWeight: 700, margin: '12px 0 6px 0' }}>Nenhum download ativo no momento</h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '15px', maxWidth: '640px', lineHeight: 1.5, margin: '0 auto 20px auto' }}>
            Você pode baixar qualquer filme ou série para assistir sem internet. Abra qualquer título e escolha &quot;Baixar&quot; para adicioná-lo aqui.
          </p>
          <div className="tv-badge-pill" style={{ padding: '8px 16px', fontSize: '13px' }}>
            <span className="material-icons" style={{ fontSize: '16px', marginRight: '6px' }}>check_circle</span>
            <span>Pasta de destino: {storage?.savePath || 'Pasta Local'}</span>
          </div>
        </div>
        )
      ) : (
        <div className="tv-downloads-list">
          {downloads.map((item, idx) => {
            const isItemFocused = isListFocused && focusedIndex === idx;
            const progress = Math.min(100, Math.max(0, parseFloat(item.progress) || 0));
            const isDone = item.status === 'completed' || item.stage === 'completed' || progress >= 100;
            const isPausedForStream = Boolean(!isDone && (item.isPausedForStream || item.stage === 'stream_paused'));
            const isPaused = Boolean(!isDone && !isPausedForStream && (item.isPaused || item.status === 'paused' || item.stage === 'paused'));
            const isError = item.status === 'error' || item.stage === 'error' || Boolean(item.errorMessage);
            const isQueued = Boolean(!isDone && !isPaused && !isPausedForStream && !isError && (item.isQueued || item.status === 'queued' || item.stage === 'queued'));
            const canBoost = !isDone && !isPaused && !isPausedForStream && !isError && !isQueued && ((item.numPeers || 0) < 3 || item.stage === 'searching_peers' || item.stage === 'connecting');
            const stage = item.stage || (isError ? 'error' : isDone ? 'completed' : isPausedForStream ? 'stream_paused' : isPaused ? 'paused' : isQueued ? 'queued' : 'downloading');
            const itemId = item.infoHash || item.id || idx;
            const targetPath = String(item.destinationPath || item.savePath || '').toLowerCase();
            const isDrive = item.destination === 'drive' ||
              String(item.saveLocation || '').toLowerCase().includes('drive') ||
              targetPath.startsWith('g:\\') ||
              targetPath.startsWith('g:/') ||
              targetPath.includes('meu drive');

            // Cores, ícones e rótulos baseados no ciclo de vida
            let statusLabel = item.stageLabel || 'Baixando';
            let statusBadgeClass = 'tv-download-badge-active';
            let statusIcon = 'arrow_downward';
            let barFillClass = 'active';

            if (isError) {
              statusLabel = item.stageLabel || 'Atenção';
              statusBadgeClass = 'tv-download-badge-error';
              statusIcon = 'error_outline';
              barFillClass = 'error';
            } else if (isDone) {
              statusLabel = 'Concluído';
              statusBadgeClass = 'tv-download-badge-done';
              statusIcon = 'check_circle';
              barFillClass = 'done';
            } else if (isPausedForStream) {
              statusLabel = 'Modo Cinema';
              statusBadgeClass = 'tv-download-badge-cinema';
              statusIcon = 'theaters';
              barFillClass = 'cinema';
            } else if (isPaused) {
              statusLabel = 'Pausado';
              statusBadgeClass = 'tv-download-badge-paused';
              statusIcon = 'pause_circle';
              barFillClass = 'paused';
            } else if (isQueued) {
              statusLabel = item.queuePosition ? `Fila #${item.queuePosition}` : 'Na Fila';
              statusBadgeClass = 'tv-download-badge-queued';
              statusIcon = 'hourglass_empty';
              barFillClass = 'queued';
            } else if (stage === 'searching_peers') {
              statusLabel = item.stageLabel || 'Buscando Fontes';
              statusBadgeClass = 'tv-download-badge-searching';
              statusIcon = 'travel_explore';
              barFillClass = 'searching';
            } else if (stage === 'connecting') {
              statusLabel = item.stageLabel || 'Conectando';
              statusBadgeClass = 'tv-download-badge-connecting';
              statusIcon = 'sync';
              barFillClass = 'connecting';
            }

            return (
              <div
                key={itemId}
                ref={(el) => (cardRefs.current[idx] = el)}
                className={`tv-download-card ${isItemFocused ? 'focused' : ''} ${isDone ? 'completed' : ''} ${isError ? 'error' : ''}`}
                onClick={() => onPlayDownload?.(item)}
                onContextMenu={(e) => handleCardContextMenu(e, item)}
              >
                {/* Poster Thumbnail com Badge */}
                <div className="tv-download-poster-wrapper">
                  {item.poster ? (
                    <img
                      src={item.poster}
                      alt={item.title || 'Filme'}
                      className="tv-download-poster-img"
                      loading="lazy"
                      onError={(e) => {
                        e.target.style.display = 'none';
                        if (e.target.nextSibling) {
                          e.target.nextSibling.style.display = 'flex';
                        }
                      }}
                    />
                  ) : null}
                  <div
                    className="tv-download-poster-fallback"
                    style={{ display: item.poster ? 'none' : 'flex' }}
                  >
                    <span className="material-icons" style={{ fontSize: '32px', color: 'rgba(255, 255, 255, 0.3)' }}>movie</span>
                  </div>

                  {/* Badge de status no topo do poster */}
                  <div className={`tv-download-poster-badge ${statusBadgeClass}`}>
                    <span className="material-icons" style={{ fontSize: '12px' }}>{statusIcon}</span>
                    <span>{statusLabel}</span>
                  </div>
                </div>

                {/* Conteúdo Central e Telemetria */}
                <div className="tv-download-main">
                  {/* Linha Superior: Título e Tags */}
                  <div className="tv-download-info-header">
                    <div className="tv-download-title-row">
                      <h3 className="tv-download-title">{item.title || item.name || 'Filme em Download'}</h3>
                      {item.isSeries && (item.season || item.episode) && (
                        <span className="tv-badge-pill" style={{ background: 'rgba(59, 130, 246, 0.25)', color: '#60a5fa', fontSize: '11px', fontWeight: 700 }}>
                          S{String(item.season || 1).padStart(2, '0')}E{String(item.episode || 1).padStart(2, '0')}
                        </span>
                      )}
                      <span className="tv-badge-pill tv-download-quality-pill">
                        {item.quality || '1080p Full HD'}
                      </span>
                      <span
                        className="tv-badge-pill"
                        style={{
                          background: isDrive ? 'rgba(66, 133, 244, 0.25)' : 'rgba(16, 185, 129, 0.25)',
                          color: isDrive ? '#8AB4F8' : '#34D399',
                          fontSize: '11px',
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px'
                        }}
                      >
                        <span className="material-icons" style={{ fontSize: '12px' }}>{isDrive ? 'cloud' : 'folder'}</span>
                        <span>{isDrive ? 'Google Drive' : 'Local PC'}</span>
                      </span>
                      {item.category && (
                        <span
                          className="tv-badge-pill"
                          style={{
                            fontSize: '11px',
                            ...(item.category === 'franchise'
                              ? { background: 'rgba(217, 119, 87, 0.25)', color: '#fb923c', fontWeight: 700 }
                              : {})
                          }}
                        >
                          {item.category === 'series'
                            ? 'Série'
                            : item.category === 'franchise'
                            ? (item.groupName ? `Franquia • ${item.groupName}` : 'Franquia')
                            : 'Filme'}
                        </span>
                      )}
                    </div>

                    {/* Explicação Clara do Status em Tempo Real */}
                    <div className={`tv-download-status-explanation ${stage}`}>
                      <span className="material-icons" style={{ fontSize: '15px' }}>
                        {stage === 'searching_peers' ? 'travel_explore' :
                         stage === 'connecting' ? 'sync' :
                         stage === 'stream_paused' ? 'theaters' :
                         stage === 'queued' ? 'hourglass_empty' :
                         stage === 'error' ? 'error_outline' :
                         stage === 'paused' ? 'pause_circle_filled' :
                         stage === 'completed' ? 'check_circle' : 'cloud_download'}
                      </span>
                      <span>
                        {(() => {
                          if (isError) {
                            if (isDrive && (item.errorMessage?.includes('insuficiente') || item.errorMessage?.includes('Drive') || item.errorMessage?.includes('Google') || item.errorMessage?.includes('espaço') || item.errorMessage?.includes('space'))) {
                              const driveFree = storage?.drive?.freeGB !== null && storage?.drive?.freeGB !== undefined ? `${storage.drive.freeGB} GB` : 'pouco espaço';
                              const pcFree = storage?.freeSpaceGB || storage?.local?.freeGB || '';
                              return `Espaço insuficiente no Google Drive (${driveFree} livres). Clique em "Baixar no PC"${pcFree ? ` para usar os ${pcFree} GB livres do computador` : ''}.`;
                            }
                            return item.errorMessage || item.stageMessage || 'Falha no download.';
                          }
                          return item.stageMessage || (isDone ? 'Download concluído e gravado no disco.' : isPausedForStream ? 'Pausado automaticamente para priorizar o streaming em execução.' : isPaused ? 'Download pausado. Clique em Retomar quando quiser continuar.' : 'Baixando...');
                        })()}
                      </span>
                    </div>
                  </div>

                  {/* Barra de Progresso com Percentual */}
                  <div className="tv-download-progress-container">
                    <div className="tv-download-bar-track">
                      <div
                        className={`tv-download-bar-fill ${barFillClass}`}
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                    <span className="tv-download-percent-badge">{Math.round(progress)}%</span>
                  </div>

                  {/* Linha de Telemetria Técnica em Tempo Real */}
                  <div className="tv-download-telemetry-row">
                    <div className="tv-download-telemetry-item">
                      <span className="material-icons tv-telemetry-icon">save</span>
                      <span>{item.downloaded || '0 B'} de {item.total || 'Calculando...'}</span>
                    </div>

                    {!isDone && !isPaused && !isPausedForStream && !isError && !isQueued && (
                      <div className="tv-download-telemetry-item" style={{ color: '#38bdf8' }}>
                        <span className="material-icons tv-telemetry-icon">arrow_downward</span>
                        <span>{item.downloadSpeed || '0 B/s'}</span>
                      </div>
                    )}

                    {!isDone && !isError && !isQueued && !isPausedForStream && (
                      <div className="tv-download-telemetry-item">
                        <span className="material-icons tv-telemetry-icon">people</span>
                        <span>{item.numPeers || 0} fonte(s) conectada(s)</span>
                      </div>
                    )}

                    <div className="tv-download-telemetry-item">
                      <span className="material-icons tv-telemetry-icon">schedule</span>
                      <span>{isDone ? 'Concluído' : (isPausedForStream ? 'Modo Cinema' : isPaused ? 'Pausado' : isQueued ? (item.timeRemaining || 'Na fila') : isError ? 'Interrompido' : `Restam ${item.timeRemaining || 'Calculando...'}`)}</span>
                    </div>

                    <div className="tv-download-telemetry-item tv-download-path-tag" title={item.destinationPath || item.savePath}>
                      <span className="material-icons tv-telemetry-icon">
                        {item.destination === 'drive' ? 'cloud' : 'folder_open'}
                      </span>
                      <span>{item.destinationPath || (item.destination === 'drive' ? 'Google Drive' : (storage?.savePath || 'Pasta Local'))}</span>
                    </div>
                  </div>
                </div>

                {/* Painel Lateral de Ações Diretas */}
                <div className="tv-download-actions">
                  {/* Botão 1: Baixar Agora (quando na fila) ou Assistir / Assistir Enquanto Baixa */}
                  {isQueued ? (
                    <button
                      type="button"
                      className={`tv-btn tv-btn-primary tv-download-btn ${isItemFocused && actionIndex === 0 ? 'focused' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onPrioritizeDownload?.(item);
                      }}
                      title="Dar prioridade e iniciar este download imediatamente"
                    >
                      <span className="material-icons" style={{ fontSize: '20px' }}>bolt</span>
                      <span>Baixar Agora</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`tv-btn tv-download-btn ${isItemFocused && actionIndex === 0 ? 'focused' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayDownload?.(item);
                      }}
                      title={isDone ? 'Assistir Filme Completo' : 'Assistir Enquanto Baixa'}
                    >
                      <span className="material-icons" style={{ fontSize: '20px' }}>play_arrow</span>
                      <span>{isDone ? 'Assistir' : 'Assistir Agora'}</span>
                    </button>
                  )}

                  {/* Botão 2: Se for erro no Drive por falta de espaço, oferece Baixar no PC diretamente */}
                  {!isDone && isDrive && isError ? (
                    <button
                      type="button"
                      className={`tv-btn tv-btn-primary tv-download-btn ${isItemFocused && actionIndex === 1 ? 'focused' : ''}`}
                      style={{ background: '#10b981', borderColor: '#059669', color: '#fff' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSwitchDestination?.(item, 'local');
                      }}
                      title="Mudar destino e baixar no PC (D:\Filmes)"
                    >
                      <span className="material-icons" style={{ fontSize: '18px' }}>folder</span>
                      <span>Baixar no PC (D:)</span>
                    </button>
                  ) : !isDone ? (
                    <button
                      type="button"
                      className={`tv-btn tv-btn-secondary tv-download-btn ${isItemFocused && actionIndex === 1 ? 'focused' : ''}`}
                      onClick={(e) => handlePauseResumeClick(e, item)}
                      title={isPaused ? 'Retomar Download' : 'Pausar Download'}
                    >
                      <span className="material-icons" style={{ fontSize: '18px' }}>
                        {isPaused ? 'play_arrow' : 'pause'}
                      </span>
                      <span>{isPaused ? 'Retomar' : 'Pausar'}</span>
                    </button>
                  ) : null}

                  {/* Botão 3 opcional: Turbinar (reconsultar trackers/DHT quando com poucas fontes) */}
                  {canBoost && (
                    <button
                      type="button"
                      className={`tv-btn tv-btn-secondary tv-download-btn ${isItemFocused && actionIndex === 2 ? 'focused' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onBoostDownload?.(item);
                      }}
                      title="Buscar novas fontes nos trackers e DHT"
                    >
                      <span className="material-icons" style={{ fontSize: '18px' }}>speed</span>
                      <span>Turbinar</span>
                    </button>
                  )}

                  {/* Botão Final: Excluir / Cancelar (Ação Instantânea) */}
                  <button
                    type="button"
                    className={`tv-btn tv-btn-secondary tv-download-btn tv-download-delete-btn ${isItemFocused && actionIndex === (isDone ? 1 : (canBoost ? 3 : 2)) ? 'focused' : ''}`}
                    onClick={(e) => handleDeleteClick(e, item)}
                    title="Cancelar e excluir arquivos do disco"
                  >
                    <span className="material-icons" style={{ fontSize: '18px' }}>
                      delete_outline
                    </span>
                    <span>{isDone ? 'Excluir' : 'Cancelar'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Dica de Navegação do Controle Remoto */}
      <div className="tv-downloads-footer-hint">
        <div className="tv-downloads-hint-pill">
          <span className="material-icons" style={{ fontSize: '16px', color: 'var(--focus-border)' }}>gamepad</span>
          <span>D-Pad Cima/Baixo: Navegar lista</span>
        </div>
        <div className="tv-downloads-hint-pill">
          <span className="material-icons" style={{ fontSize: '16px', color: 'var(--focus-border)' }}>swap_horiz</span>
          <span>D-Pad Esquerda/Direita: Selecionar Ação</span>
        </div>
        <div className="tv-downloads-hint-pill">
          <span className="material-icons" style={{ fontSize: '16px', color: 'var(--focus-border)' }}>touch_app</span>
          <span>OK: Executar Ação</span>
        </div>
        <div className="tv-downloads-hint-pill">
          <span className="material-icons" style={{ fontSize: '16px', color: 'var(--focus-border)' }}>more_horiz</span>
          <span>Segurar OK: Menu de Opções Completo</span>
        </div>
      </div>
    </div>
  );
}
