import React, { useState, useEffect, memo } from 'react';

function DesktopTitlebarComponent({ serverStatus = 'checking', savePath = 'D:\\Filmes', onNotify }) {
  const api = typeof window !== 'undefined' ? window.electronAPI : null;
  const [isMaximized, setIsMaximized] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [appInfo, setAppInfo] = useState(null);
  const [gitStatus, setGitStatus] = useState(null);
  const [isSyncingGit, setIsSyncingGit] = useState(false);

  useEffect(() => {
    if (!api?.isElectron) return;
    document.body.classList.add('electron-app');

    api.isMaximized?.().then(val => setIsMaximized(Boolean(val))).catch(() => {});
    api.getAppInfo?.().then(info => { if (info) setAppInfo(info); }).catch(() => {});
    api.getGitStatus?.().then(st => { if (st) setGitStatus(st); }).catch(() => {});

    const unsubMax = api.onMaximizeChange?.((maximized) => {
      setIsMaximized(Boolean(maximized));
    });
    const unsubGit = api.onGitStatus?.((status) => {
      if (status) {
        setGitStatus(status);
        setIsSyncingGit(status.state === 'checking' || status.state === 'syncing');
      }
    });

    const handleFs = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFs);

    return () => {
      document.body.classList.remove('electron-app');
      document.removeEventListener('fullscreenchange', handleFs);
      if (typeof unsubMax === 'function') unsubMax();
      if (typeof unsubGit === 'function') unsubGit();
    };
  }, [api]);

  if (!api?.isElectron || isFullscreen) return null;

  const tvUrl = appInfo?.localIp ? `http://${appInfo.localIp}:${appInfo.port || 8085}` : '';

  const handleCopyTvUrl = () => {
    if (!tvUrl) return;
    api.copyText?.(tvUrl);
    onNotify?.(`Link para Smart TV copiado: ${tvUrl}`);
  };

  const handleSyncGit = async () => {
    if (isSyncingGit || !api.syncGitNow) return;
    setIsSyncingGit(true);
    onNotify?.('Verificando atualizações no GitHub...');
    try {
      const res = await api.syncGitNow();
      if (res) {
        setGitStatus(res);
        onNotify?.(res.message || 'Sincronização com o Git concluída!');
      }
    } catch (_) {
      onNotify?.('Falha ao verificar atualizações no Git.');
    } finally {
      setIsSyncingGit(false);
    }
  };

  const gitDotState = isSyncingGit
    ? 'checking'
    : (gitStatus?.state === 'up-to-date' || gitStatus?.state === 'updated')
    ? 'online'
    : gitStatus?.state === 'offline' || gitStatus?.state === 'pull-failed' || gitStatus?.state === 'error'
    ? 'offline'
    : 'checking';

  return (
    <div className="cl-titlebar" role="banner" aria-label="Barra da janela Cine Lar">
      <div className="cl-titlebar-left">
        <div className="cl-titlebar-brand">
          <span className="cl-titlebar-mark">CL</span>
          <span className="cl-titlebar-name">CINE LAR</span>
          <span className="cl-titlebar-pill">DESKTOP</span>
        </div>

        {tvUrl && (
          <button
            type="button"
            className="cl-titlebar-network-chip"
            onClick={handleCopyTvUrl}
            title="Clique para copiar o endereço para abrir na Smart TV"
          >
            <span className={`cl-titlebar-dot ${serverStatus}`} />
            <span>TV: {tvUrl}</span>
            <span className="material-icons" style={{ fontSize: '12px', opacity: 0.75 }}>content_copy</span>
          </button>
        )}

        {api.syncGitNow && (
          <button
            type="button"
            className="cl-titlebar-network-chip"
            onClick={handleSyncGit}
            disabled={isSyncingGit}
            title={gitStatus?.message || 'Sincronizar com GitHub agora'}
          >
            <span className={`cl-titlebar-dot ${gitDotState}`} />
            <span>
              {isSyncingGit
                ? 'Sincronizando Git...'
                : gitStatus?.shortSha
                ? `Git: ${gitStatus.shortSha}`
                : 'Sincronizar Git'}
            </span>
            <span className={`material-icons ${isSyncingGit ? 'tv-server-state-icon-checking' : ''}`} style={{ fontSize: '12px', opacity: 0.8 }}>
              sync
            </span>
          </button>
        )}
      </div>

      <div className="cl-titlebar-controls">
        <button
          type="button"
          className="cl-win-btn cl-win-action"
          onClick={() => api.openPath?.(savePath || 'D:\\Filmes')}
          title="Abrir pasta de filmes"
          aria-label="Abrir pasta de filmes"
        >
          <span className="material-icons" style={{ fontSize: '15px' }}>folder_open</span>
        </button>

        <button
          type="button"
          className="cl-win-btn"
          onClick={() => api.minimize?.()}
          title="Minimizar"
          aria-label="Minimizar janela"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <rect x="0" y="4.5" width="10" height="1" fill="currentColor" />
          </svg>
        </button>

        <button
          type="button"
          className="cl-win-btn"
          onClick={() => api.maximize?.()}
          title={isMaximized ? 'Restaurar' : 'Maximizar'}
          aria-label={isMaximized ? 'Restaurar janela' : 'Maximizar janela'}
        >
          {isMaximized ? (
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M2.5 0.5h7v7h-2v2h-7v-7h2v-2zm1 1v1h5v5h1v-6h-6zm-2 2v5h5v-5h-5z" fill="currentColor" />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="1" />
            </svg>
          )}
        </button>

        <button
          type="button"
          className="cl-win-btn cl-win-close"
          onClick={() => api.close?.()}
          title="Fechar (minimiza para a bandeja)"
          aria-label="Fechar janela"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}

export const DesktopTitlebar = memo(DesktopTitlebarComponent);
