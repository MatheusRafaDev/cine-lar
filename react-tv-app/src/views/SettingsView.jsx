import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  getServerStatus,
  getStoredServerIp,
  setStoredServerIp,
  rescanLocalLibrary,
  getDriveConfig,
  setDriveConfig,
  clearAppOfflineCache,
  clearAllWatchHistory,
  getServerDetailedStatus,
  getStorageTelemetry,
  getLibraryOrganizePreview,
  executeLibraryOrganization,
  getDownloadSettings,
  updateDownloadSettings,
  updateSavePath
} from '../services/api';

const SETTINGS_CATEGORIES = [
  { id: 'server', label: 'Geral', icon: 'tune', desc: 'Aplicativo e biblioteca' },
  { id: 'drive', label: 'Google Drive', icon: 'cloud', desc: 'Filmes na nuvem' },
  { id: 'storage', label: 'Armazenamento', icon: 'storage', desc: 'Espaço nos discos' },
  { id: 'data', label: 'Dados & Cache', icon: 'cleaning_services', desc: 'Histórico e cache' },
  { id: 'about', label: 'Sobre', icon: 'info', desc: 'Versão e atalhos' }
];

export function SettingsView({
  activeZone = 'rows',
  focusedIndex = 0,
  actionIndex = 0,
  serverStatus = 'online',
  onOpenDriveConfig = () => {},
  onRefreshLibrary = () => {}
}) {
  const [selectedCategory, setSelectedCategory] = useState(0);
  const [serverIp, setServerIp] = useState(() => getStoredServerIp() || '');
  const [showManualIp, setShowManualIp] = useState(false);
  const [detailedStatus, setDetailedStatus] = useState(null);
  const [storageData, setStorageData] = useState(null);
  const [driveConfig, setDriveConfigState] = useState(() => getDriveConfig());
  const [folderIdInput, setFolderIdInput] = useState(() => getDriveConfig().folderId || '');
  const [apiKeyInput, setApiKeyInput] = useState(() => getDriveConfig().apiKey || '');
  const [toastMessage, setToastMessage] = useState('');
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [isRescanning, setIsRescanning] = useState(false);
  const isElectron = typeof window !== 'undefined' && Boolean(window.electronAPI?.isElectron);
  const [desktopSettings, setDesktopSettings] = useState({ minimizeToTray: true, openAtLogin: false });
  const [appInfo, setAppInfo] = useState(null);
  const [downloadSettings, setDownloadSettings] = useState({
    maxConcurrentDownloads: 3,
    pauseDownloadsDuringStream: true,
    autoCleanOnComplete: true,
    savePath: ''
  });
  const [savePathInput, setSavePathInput] = useState('');
  const [isSavingPath, setIsSavingPath] = useState(false);
  const [organizePreview, setOrganizePreview] = useState(null);

  const categoryRefs = useRef([]);
  const actionRefs = useRef([]);
  const toastTimerRef = useRef(null);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  const isViewFocused = activeZone === 'rows';

  // Sincroniza a categoria com o focusedIndex se estiver focado
  useEffect(() => {
    if (isViewFocused && focusedIndex >= 0 && focusedIndex < SETTINGS_CATEGORIES.length) {
      setSelectedCategory(focusedIndex);
    }
  }, [isViewFocused, focusedIndex]);

  // Carrega status detalhado e telemetria de armazenamento ao abrir ou reconectar
  useEffect(() => {
    getServerDetailedStatus().then(st => {
      setDetailedStatus(st);
      if (st?.savePath) setSavePathInput(st.savePath);
      if (st?.downloadSettings) {
        setDownloadSettings(prev => ({ ...prev, ...st.downloadSettings, savePath: st.savePath || prev.savePath }));
      }
    }).catch(() => {});
    getDownloadSettings().then(ds => {
      if (ds && !ds.error) {
        setDownloadSettings(ds);
        if (ds.savePath) setSavePathInput(ds.savePath);
      }
    }).catch(() => {});
    getStorageTelemetry().then(st => setStorageData(st)).catch(() => {});
    setDriveConfigState(getDriveConfig());
    if (isElectron) {
      window.electronAPI?.getSettings?.().then(s => { if (s) setDesktopSettings(s); }).catch(() => {});
      window.electronAPI?.getAppInfo?.().then(info => { if (info) setAppInfo(info); }).catch(() => {});
    }
  }, [serverStatus, isElectron]);

  const showToast = (msg) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(''), 3500);
  };

  const handleToggleDesktopSetting = async (key) => {
    if (!isElectron) return;
    const next = { ...desktopSettings, [key]: !desktopSettings[key] };
    setDesktopSettings(next);
    try {
      const saved = await window.electronAPI.setSettings(next);
      if (saved) setDesktopSettings(saved);
      showToast('Preferência atualizada!');
    } catch (_) {}
  };

  const handleQuitApp = async () => {
    if (isElectron && window.electronAPI?.quitApp) {
      await window.electronAPI.quitApp();
      return;
    }
    try {
      if (typeof window !== 'undefined' && window.tizen?.application) {
        window.tizen.application.getCurrentApplication().exit();
        return;
      }
      window.close();
    } catch (_) {}
    showToast('Você já pode fechar esta aba do navegador.');
  };

  const handleTestConnection = async () => {
    setIsTestingConnection(true);
    try {
      const isOnline = await getServerStatus();
      if (isOnline) {
        showToast('Conexão funcionando normalmente!');
      } else {
        showToast('Não foi possível conectar. Verifique se o Cine Lar está ativo.');
      }
    } catch (_) {
      showToast('Erro ao testar conexão.');
    } finally {
      setIsTestingConnection(false);
    }
  };

  const handleSaveIp = () => {
    setStoredServerIp(serverIp);
    setShowManualIp(false);
    showToast(serverIp ? 'Endereço atualizado!' : 'Detecção automática restaurada');
    handleTestConnection();
  };

  const handleRescan = async () => {
    setIsRescanning(true);
    showToast('Re-escaneando sua pasta de biblioteca...');
    try {
      const res = await rescanLocalLibrary();
      if (res && res.success !== false) {
        showToast('Biblioteca local re-indexada com sucesso!');
        onRefreshLibrary();
      } else {
        showToast(res?.error || 'Erro ao re-indexar biblioteca.');
      }
    } catch (err) {
      showToast(`Erro ao re-escanear: ${err.message}`);
    } finally {
      setIsRescanning(false);
    }
  };

  const handleUpdateDownloadSetting = async (patch, message = 'Preferência de download atualizada!') => {
    const optimistic = { ...downloadSettings, ...patch };
    setDownloadSettings(optimistic);
    const res = await updateDownloadSettings(patch);
    if (res && res.success) {
      setDownloadSettings(prev => ({ ...prev, ...res }));
      showToast(message);
    } else {
      showToast(res?.error || 'Não foi possível salvar a preferência.');
    }
  };

  const handleSaveCustomPath = async () => {
    const trimmed = (savePathInput || '').trim();
    if (!trimmed) {
      showToast('Informe um caminho de pasta válido.');
      return;
    }
    setIsSavingPath(true);
    try {
      const res = await updateSavePath(trimmed);
      if (res?.success) {
        setSavePathInput(res.savePath || trimmed);
        setDownloadSettings(prev => ({ ...prev, savePath: res.savePath || trimmed }));
        showToast(`Pasta de downloads alterada para ${res.savePath || trimmed}`);
        onRefreshLibrary(true);
      } else {
        showToast(res?.error || 'Não foi possível alterar a pasta.');
      }
    } finally {
      setIsSavingPath(false);
    }
  };

  const handleAnalyzeLibrary = async () => {
    try {
      const preview = await getLibraryOrganizePreview();
      if (preview && !preview.error) {
        setOrganizePreview(preview);
      } else {
        showToast(preview?.error || 'Não foi possível analisar a biblioteca.');
      }
    } catch (err) {
      showToast(`Erro ao analisar: ${err.message}`);
    }
  };

  const [isOrganizing, setIsOrganizing] = useState(false);
  const handleOrganizeLibrary = async () => {
    setIsOrganizing(true);
    showToast('Organizando pastas e limpando propagandas de torrents...');
    try {
      const res = await executeLibraryOrganization();
      if (res?.success) {
        const r = res.result || {};
        setOrganizePreview(null);
        showToast(`Sucesso! ${r.renamedFolders || 0} pastas padronizadas, ${r.deletedJunkFiles || 0} propagandas removidas.`);
        if (onRefreshLibrary) onRefreshLibrary(true);
      } else {
        showToast(res?.error || 'Não foi possível organizar a biblioteca.');
      }
    } catch (err) {
      showToast(`Erro ao organizar: ${err.message}`);
    } finally {
      setIsOrganizing(false);
    }
  };

  const handleSaveDriveConfig = () => {
    const newCfg = { folderId: folderIdInput.trim(), apiKey: apiKeyInput.trim() };
    setDriveConfig(newCfg);
    setDriveConfigState(newCfg);
    showToast('Configurações do Google Drive salvas com sucesso!');
    if (onRefreshLibrary) onRefreshLibrary();
  };

  const handleClearCache = () => {
    clearAppOfflineCache();
    showToast('Cache de filmes offline limpo com sucesso! A memória da TV foi liberada.');
  };

  const handleClearHistory = async () => {
    const ok = await clearAllWatchHistory();
    if (ok) {
      showToast('Histórico de reprodução zerado com sucesso!');
    } else {
      showToast('Erro ao limpar histórico.');
    }
  };

  const activeCat = SETTINGS_CATEGORIES[selectedCategory] || SETTINGS_CATEGORIES[0];

  return (
    <div className="tv-view-container tv-settings-view" style={{ paddingTop: '72px' }}>
      {/* Toast Notification */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            className="tv-toast-message"
            initial={{ opacity: 0, y: -20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -15, scale: 0.95 }}
            style={{
              position: 'fixed',
              top: '90px',
              right: '54px',
              zIndex: 10000,
              background: '#22c55e',
              color: '#000',
              fontWeight: 700,
              padding: '12px 24px',
              borderRadius: '12px',
              boxShadow: '0 8px 24px rgba(34, 197, 94, 0.4)',
              display: 'flex',
              alignItems: 'center',
              gap: '10px'
            }}
          >
            <span className="material-icons" style={{ fontSize: '20px' }}>check_circle</span>
            <span>{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Cabeçalho da Página */}
      <div className="tv-page-header" style={{ padding: '0 54px 20px 54px' }}>
        <div className="tv-page-header-row">
          <h1 className="tv-page-title">Configurações</h1>
          <span
            className="tv-badge-pill"
            style={{
              background: serverStatus === 'online' ? 'rgba(34, 197, 94, 0.2)' : 'rgba(66, 133, 244, 0.2)',
              color: serverStatus === 'online' ? '#4ade80' : '#8AB4F8',
              borderColor: serverStatus === 'online' ? 'rgba(34, 197, 94, 0.4)' : 'rgba(66, 133, 244, 0.4)'
            }}
          >
            <span className="material-icons" style={{ fontSize: '14px', marginRight: '4px' }}>
              {serverStatus === 'online' ? 'check_circle' : 'cloud'}
            </span>
            <span>{serverStatus === 'online' ? 'Conectado' : 'Modo Nuvem'}</span>
          </span>
        </div>
        <p style={{ color: 'var(--text-muted)', fontSize: '14px', margin: 0 }}>
          Ajuste sua biblioteca, espaço em disco e preferências do aplicativo.
        </p>
      </div>

      {/* Layout Split: Sidebar de Categorias (Esquerda) + Painel de Conteúdo (Direita) */}
      <div
        className="tv-settings-layout"
        style={{
          display: 'grid',
          gridTemplateColumns: '320px 1fr',
          gap: '32px',
          padding: '0 54px 60px 54px',
          boxSizing: 'border-box'
        }}
      >
        {/* 1. Sidebar de Categorias */}
        <div
          className="tv-settings-sidebar"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '10px'
          }}
        >
          {SETTINGS_CATEGORIES.map((cat, idx) => {
            const isSelected = selectedCategory === idx;
            const isFocused = isViewFocused && focusedIndex === idx && actionIndex === 0;
            return (
              <button
                key={cat.id}
                ref={el => categoryRefs.current[idx] = el}
                type="button"
                className={`tv-settings-cat-btn ${isSelected ? 'selected' : ''} ${isFocused ? 'focused' : ''}`}
                onClick={() => setSelectedCategory(idx)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '14px',
                  padding: '16px 20px',
                  borderRadius: '14px',
                  background: isSelected
                    ? 'rgba(255, 255, 255, 0.12)'
                    : 'rgba(255, 255, 255, 0.03)',
                  border: isFocused
                    ? '2px solid #E50914'
                    : isSelected
                    ? '1px solid rgba(255, 255, 255, 0.2)'
                    : '1px solid transparent',
                  color: isSelected ? '#FFFFFF' : 'var(--text-muted)',
                  cursor: 'pointer',
                  textAlign: 'left',
                  transition: 'all 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
                  boxShadow: isFocused ? '0 0 20px rgba(229, 9, 20, 0.4)' : 'none',
                  transform: isFocused ? 'scale(1.02)' : 'none'
                }}
              >
                <span
                  className="material-icons"
                  style={{
                    fontSize: '24px',
                    color: isSelected ? (cat.id === 'drive' ? '#4285F4' : '#E50914') : 'var(--text-subtle)'
                  }}
                >
                  {cat.icon}
                </span>
                <div>
                  <div style={{ fontSize: '15px', fontWeight: isSelected ? 700 : 600 }}>{cat.label}</div>
                  <div style={{ fontSize: '12px', color: 'var(--text-subtle)', marginTop: '2px' }}>{cat.desc}</div>
                </div>
              </button>
            );
          })}

          <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid rgba(255, 255, 255, 0.08)' }}>
            <button
              type="button"
              className="tv-settings-cat-btn"
              onClick={handleQuitApp}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: '14px',
                padding: '15px 20px',
                borderRadius: '14px',
                background: 'rgba(229, 9, 20, 0.14)',
                border: '1px solid rgba(229, 9, 20, 0.35)',
                color: '#fca5a5',
                cursor: 'pointer',
                textAlign: 'left',
                transition: 'all 0.2s ease'
              }}
            >
              <span className="material-icons" style={{ fontSize: '22px', color: '#E50914' }}>
                power_settings_new
              </span>
              <div>
                <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>Sair do Cine Lar</div>
                <div style={{ fontSize: '12px', color: 'rgba(252, 165, 165, 0.85)', marginTop: '2px' }}>
                  Encerra o aplicativo por completo
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* 2. Painel Principal de Configurações da Categoria */}
        <div
          className="tv-settings-content-panel"
          style={{
            background: 'rgba(20, 23, 34, 0.75)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            borderRadius: '20px',
            padding: '32px',
            backdropFilter: 'blur(16px)',
            minHeight: '460px'
          }}
        >
          {/* Categoria 1: Geral */}
          {activeCat.id === 'server' && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' }}>
                <span className="material-icons" style={{ fontSize: '32px', color: '#E50914' }}>tune</span>
                <div>
                  <h2 style={{ fontSize: '20px', fontWeight: 800, margin: 0 }}>Geral & Biblioteca</h2>
                  <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
                    Preferências do aplicativo e gerenciamento da sua pasta de filmes.
                  </p>
                </div>
              </div>

              {isElectron && (
                <div style={{ background: 'rgba(255, 255, 255, 0.04)', padding: '20px', borderRadius: '14px', marginBottom: '16px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>Aplicativo no Windows</div>
                  <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="tv-btn tv-btn-secondary"
                      onClick={() => handleToggleDesktopSetting('minimizeToTray')}
                      style={{ padding: '10px 16px', borderRadius: '10px', fontWeight: 600, fontSize: '13px', background: desktopSettings.minimizeToTray ? 'rgba(34, 197, 94, 0.2)' : 'rgba(255,255,255,0.08)' }}
                    >
                      <span className="material-icons" style={{ fontSize: '18px', color: desktopSettings.minimizeToTray ? '#4ade80' : '#94a3b8' }}>
                        {desktopSettings.minimizeToTray ? 'check_box' : 'check_box_outline_blank'}
                      </span>
                      <span>Minimizar para bandeja ao fechar</span>
                    </button>
                    <button
                      type="button"
                      className="tv-btn tv-btn-secondary"
                      onClick={() => handleToggleDesktopSetting('openAtLogin')}
                      style={{ padding: '10px 16px', borderRadius: '10px', fontWeight: 600, fontSize: '13px', background: desktopSettings.openAtLogin ? 'rgba(34, 197, 94, 0.2)' : 'rgba(255,255,255,0.08)' }}
                    >
                      <span className="material-icons" style={{ fontSize: '18px', color: desktopSettings.openAtLogin ? '#4ade80' : '#94a3b8' }}>
                        {desktopSettings.openAtLogin ? 'check_box' : 'check_box_outline_blank'}
                      </span>
                      <span>Iniciar com o Windows</span>
                    </button>
                  </div>

                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', paddingTop: '6px' }}>
                    <button
                      type="button"
                      className="tv-btn tv-btn-secondary"
                      onClick={() => window.electronAPI.openPath(detailedStatus?.savePath || 'D:\\Filmes')}
                      style={{ padding: '10px 18px', borderRadius: '10px', fontWeight: 700, fontSize: '13px' }}
                    >
                      <span className="material-icons" style={{ fontSize: '17px' }}>folder_open</span>
                      <span>Abrir Pasta de Filmes</span>
                    </button>
                    {(detailedStatus?.localIp || appInfo?.localIp) && (
                      <button
                        type="button"
                        className="tv-btn tv-btn-secondary"
                        onClick={() => {
                          const url = `http://${detailedStatus?.localIp || appInfo?.localIp}:${detailedStatus?.port || 8085}`;
                          window.electronAPI?.copyText?.(url);
                          showToast('Link para abrir na Smart TV copiado!');
                        }}
                        style={{ padding: '10px 18px', borderRadius: '10px', fontWeight: 700, fontSize: '13px' }}
                      >
                        <span className="material-icons" style={{ fontSize: '17px' }}>tv</span>
                        <span>Copiar Link para Smart TV</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {!isElectron && (
                <div style={{ background: 'rgba(255, 255, 255, 0.04)', padding: '20px', borderRadius: '14px', marginBottom: '16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                    <div>
                      <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>Conexão com o Computador</div>
                      <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
                        {serverStatus === 'online' ? 'Conectado automaticamente.' : 'Computador offline. Exibindo arquivos na nuvem.'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="tv-btn tv-btn-secondary"
                        onClick={handleTestConnection}
                        disabled={isTestingConnection}
                        style={{ padding: '10px 18px', borderRadius: '10px', fontWeight: 700 }}
                      >
                        {isTestingConnection ? 'Testando...' : 'Testar Conexão'}
                      </button>
                      <button
                        type="button"
                        className="tv-btn tv-btn-secondary"
                        onClick={() => setShowManualIp(prev => !prev)}
                        style={{ padding: '10px 18px', borderRadius: '10px', fontWeight: 600 }}
                      >
                        {showManualIp ? 'Ocultar Avançado' : 'Configuração Avançada'}
                      </button>
                    </div>
                  </div>

                  {showManualIp && (
                    <div style={{ display: 'flex', gap: '12px', alignItems: 'center', marginTop: '14px', paddingTop: '14px', borderTop: '1px solid rgba(255, 255, 255, 0.08)' }}>
                      <input
                        type="text"
                        value={serverIp}
                        onChange={e => setServerIp(e.target.value)}
                        placeholder="Endereço manual do PC (opcional)"
                        style={{
                          flex: 1,
                          padding: '12px 16px',
                          background: 'rgba(0, 0, 0, 0.5)',
                          border: '1px solid rgba(255, 255, 255, 0.2)',
                          borderRadius: '10px',
                          color: '#FFF',
                          fontSize: '14px'
                        }}
                      />
                      <button
                        type="button"
                        className="tv-btn tv-btn-primary"
                        onClick={handleSaveIp}
                        style={{ padding: '12px 20px', borderRadius: '10px', fontWeight: 700 }}
                      >
                        Salvar
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Motor de Downloads & Organização Automática */}
              <div style={{ background: 'rgba(255, 255, 255, 0.04)', padding: '20px', borderRadius: '14px', marginBottom: '16px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div>
                  <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>Downloads & Desempenho</div>
                  <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Ajuste a fila simultânea, prioridade para filmes em execução e limpeza automática pós-download.
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: '#cbd5e1', marginBottom: '8px' }}>
                    Downloads simultâneos máximos
                  </div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {[1, 2, 3, 4, 5, 6].map(n => {
                      const active = Number(downloadSettings.maxConcurrentDownloads || 3) === n;
                      return (
                        <button
                          key={n}
                          type="button"
                          className={`tv-btn ${active ? 'tv-btn-primary' : 'tv-btn-secondary'}`}
                          onClick={() => handleUpdateDownloadSetting({ maxConcurrentDownloads: n }, `Fila ajustada para até ${n} download(s) simultâneo(s)!`)}
                          style={{ padding: '8px 16px', borderRadius: '10px', fontWeight: 700, minWidth: '48px' }}
                        >
                          {n}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="tv-btn tv-btn-secondary"
                    onClick={() => handleUpdateDownloadSetting(
                      { pauseDownloadsDuringStream: !downloadSettings.pauseDownloadsDuringStream },
                      !downloadSettings.pauseDownloadsDuringStream
                        ? 'Modo Cinema ativado: downloads pausam durante streams.'
                        : 'Modo Cinema desativado.'
                    )}
                    style={{
                      padding: '10px 16px',
                      borderRadius: '10px',
                      fontWeight: 600,
                      fontSize: '13px',
                      background: downloadSettings.pauseDownloadsDuringStream ? 'rgba(139, 92, 246, 0.22)' : 'rgba(255,255,255,0.08)'
                    }}
                  >
                    <span className="material-icons" style={{ fontSize: '18px', color: downloadSettings.pauseDownloadsDuringStream ? '#c4b5fd' : '#94a3b8' }}>
                      {downloadSettings.pauseDownloadsDuringStream ? 'check_box' : 'check_box_outline_blank'}
                    </span>
                    <span>Priorizar Streaming (Modo Cinema)</span>
                  </button>

                  <button
                    type="button"
                    className="tv-btn tv-btn-secondary"
                    onClick={() => handleUpdateDownloadSetting(
                      { autoCleanOnComplete: !downloadSettings.autoCleanOnComplete },
                      !downloadSettings.autoCleanOnComplete
                        ? 'Limpeza automática pós-download ativada.'
                        : 'Limpeza automática pós-download desativada.'
                    )}
                    style={{
                      padding: '10px 16px',
                      borderRadius: '10px',
                      fontWeight: 600,
                      fontSize: '13px',
                      background: downloadSettings.autoCleanOnComplete ? 'rgba(34, 197, 94, 0.2)' : 'rgba(255,255,255,0.08)'
                    }}
                  >
                    <span className="material-icons" style={{ fontSize: '18px', color: downloadSettings.autoCleanOnComplete ? '#4ade80' : '#94a3b8' }}>
                      {downloadSettings.autoCleanOnComplete ? 'check_box' : 'check_box_outline_blank'}
                    </span>
                    <span>Remover propagandas ao concluir</span>
                  </button>
                </div>

                {serverStatus === 'online' && (
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', paddingTop: '6px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                    <input
                      type="text"
                      value={savePathInput}
                      onChange={(e) => setSavePathInput(e.target.value)}
                      placeholder="Pasta de downloads locais (ex: D:\Filmes)"
                      style={{
                        flex: 1,
                        minWidth: '220px',
                        padding: '10px 14px',
                        background: 'rgba(0, 0, 0, 0.45)',
                        border: '1px solid rgba(255, 255, 255, 0.16)',
                        borderRadius: '10px',
                        color: '#FFF',
                        fontSize: '13px'
                      }}
                    />
                    <button
                      type="button"
                      className="tv-btn tv-btn-secondary"
                      onClick={handleSaveCustomPath}
                      disabled={isSavingPath}
                      style={{ padding: '10px 18px', borderRadius: '10px', fontWeight: 700, fontSize: '13px' }}
                    >
                      <span className="material-icons" style={{ fontSize: '17px' }}>save</span>
                      <span>{isSavingPath ? 'Aplicando...' : 'Aplicar Pasta'}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Atualizar Biblioteca */}
              <div style={{ background: 'rgba(255, 255, 255, 0.04)', padding: '20px', borderRadius: '14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px' }}>
                <div>
                  <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>Atualizar Biblioteca Local</div>
                  <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Busca novos filmes e séries adicionados na sua pasta local.
                  </div>
                </div>
                <button
                  type="button"
                  className="tv-btn tv-btn-secondary"
                  onClick={handleRescan}
                  disabled={isRescanning}
                  style={{ padding: '12px 24px', borderRadius: '10px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}
                >
                  <span className="material-icons" style={{ fontSize: '18px' }}>sync</span>
                  <span>{isRescanning ? 'Atualizando...' : 'Atualizar Agora'}</span>
                </button>
              </div>

              {/* Organizador de Pastas */}
              <div style={{ background: 'rgba(255, 255, 255, 0.04)', padding: '20px', borderRadius: '14px', marginTop: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>Organizar Pastas e Nomes</div>
                    <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '4px' }}>
                      Padroniza pastas em &quot;Título (Ano)&quot;, move arquivos soltos e remove propagandas extras.
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="tv-btn tv-btn-secondary"
                      onClick={handleAnalyzeLibrary}
                      style={{ padding: '11px 18px', borderRadius: '10px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}
                    >
                      <span className="material-icons" style={{ fontSize: '17px' }}>fact_check</span>
                      <span>Analisar</span>
                    </button>
                    <button
                      type="button"
                      className="tv-btn tv-btn-secondary"
                      onClick={handleOrganizeLibrary}
                      disabled={isOrganizing}
                      style={{ padding: '11px 22px', borderRadius: '10px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}
                    >
                      <span className="material-icons" style={{ fontSize: '18px' }}>auto_fix_high</span>
                      <span>{isOrganizing ? 'Organizando...' : 'Organizar Agora'}</span>
                    </button>
                  </div>
                </div>
                {organizePreview && (
                  <div style={{ marginTop: '14px', padding: '12px 14px', borderRadius: '10px', background: 'rgba(0,0,0,0.32)', fontSize: '13px', color: '#cbd5e1', display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                    <span>Pastas a padronizar: <strong>{organizePreview.folderRenames?.length || 0}</strong></span>
                    <span>Arquivos a renomear: <strong>{organizePreview.fileRenames?.length || 0}</strong></span>
                    <span>Arquivos soltos: <strong>{organizePreview.looseFiles?.length || 0}</strong></span>
                    <span>Propagandas extras: <strong>{organizePreview.junkFiles?.length || 0}</strong></span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Categoria 2: Google Drive */}
          {activeCat.id === 'drive' && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' }}>
                <span className="material-icons" style={{ fontSize: '32px', color: '#4285F4' }}>cloud</span>
                <div>
                  <h2 style={{ fontSize: '20px', fontWeight: 800, margin: 0 }}>Nuvem Google Drive (Cinelar)</h2>
                  <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
                    Assista aos seus filmes e séries salvos no Google Drive mesmo quando o computador estiver totalmente desligado.
                  </p>
                </div>
              </div>

              {/* Informações da Nuvem */}
              <div style={{ background: 'rgba(66, 133, 244, 0.08)', border: '1px solid rgba(66, 133, 244, 0.25)', padding: '20px', borderRadius: '14px', marginBottom: '24px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#8AB4F8', fontWeight: 700, fontSize: '14px', marginBottom: '8px' }}>
                  <span className="material-icons" style={{ fontSize: '18px' }}>folder_shared</span>
                  <span>Pasta Sincronizada: G:\Meu Drive\cinelar</span>
                </div>
                <p style={{ fontSize: '13px', color: 'rgba(255, 255, 255, 0.85)', margin: 0, lineHeight: '1.5' }}>
                  Ao baixar conteúdos escolhendo o destino <strong>Google Drive</strong>, os vídeos são salvos na sua pasta sincronizada e ficam acessíveis na nuvem diretamente pelo aplicativo da TV.
                </p>
              </div>

              {/* Formulário de Configuração Direta (Sem Modal) */}
              <div style={{ background: 'rgba(255, 255, 255, 0.04)', padding: '24px', borderRadius: '14px', marginBottom: '24px' }}>
                <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF', marginBottom: '16px' }}>
                  Configurações de Conexão com a Nuvem
                </div>

                <div style={{ marginBottom: '16px' }}>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#8AB4F8', marginBottom: '8px' }}>
                    ID ou Link da Pasta do Google Drive (Cinelar):
                  </label>
                  <input
                    type="text"
                    value={folderIdInput}
                    onChange={e => setFolderIdInput(e.target.value)}
                    placeholder="Ex: 1A2b3C4d5E... ou link de compartilhamento"
                    style={{
                      width: '100%',
                      padding: '12px 16px',
                      background: 'rgba(0, 0, 0, 0.5)',
                      border: '1px solid rgba(255, 255, 255, 0.2)',
                      borderRadius: '10px',
                      color: '#FFF',
                      fontSize: '14px'
                    }}
                  />
                  <span style={{ display: 'block', fontSize: '12px', color: 'var(--text-subtle)', marginTop: '4px' }}>
                    A pasta deve estar compartilhada como &quot;Qualquer pessoa com o link&quot;.
                  </span>
                </div>

                <div style={{ marginBottom: '20px' }}>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#8AB4F8', marginBottom: '8px' }}>
                    Chave de API do Google Cloud (Opcional):
                  </label>
                  <input
                    type="text"
                    value={apiKeyInput}
                    onChange={e => setApiKeyInput(e.target.value)}
                    placeholder="Opcional: chave de API do Google Cloud Console"
                    style={{
                      width: '100%',
                      padding: '12px 16px',
                      background: 'rgba(0, 0, 0, 0.5)',
                      border: '1px solid rgba(255, 255, 255, 0.2)',
                      borderRadius: '10px',
                      color: '#FFF',
                      fontSize: '14px'
                    }}
                  />
                </div>

                <div style={{ display: 'flex', gap: '14px' }}>
                  <button
                    type="button"
                    className="tv-btn tv-btn-primary"
                    onClick={handleSaveDriveConfig}
                    style={{
                      background: '#4285F4',
                      borderColor: '#4285F4',
                      color: '#FFF',
                      padding: '12px 24px',
                      borderRadius: '10px',
                      fontWeight: 700,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px'
                    }}
                  >
                    <span className="material-icons" style={{ fontSize: '18px' }}>save</span>
                    <span>Salvar Configuração</span>
                  </button>
                  <button
                    type="button"
                    className="tv-btn tv-btn-secondary"
                    onClick={() => {
                      onRefreshLibrary();
                      showToast('Arquivos do Google Drive sincronizados!');
                    }}
                    style={{ padding: '12px 24px', borderRadius: '10px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}
                  >
                    <span className="material-icons" style={{ fontSize: '18px' }}>cloud_sync</span>
                    <span>Sincronizar Arquivos da Nuvem</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Categoria 3: Armazenamento */}
          {activeCat.id === 'storage' && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' }}>
                <span className="material-icons" style={{ fontSize: '32px', color: '#10B981' }}>storage</span>
                <div>
                  <h2 style={{ fontSize: '20px', fontWeight: 800, margin: 0 }}>Armazenamento & Discos</h2>
                  <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
                    Capacidade disponível no disco local do computador e na unidade do Google Drive.
                  </p>
                </div>
              </div>

              {/* Disco Local */}
              <div style={{ background: 'rgba(255, 255, 255, 0.04)', padding: '20px', borderRadius: '14px', marginBottom: '20px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="material-icons" style={{ color: '#10B981', fontSize: '20px' }}>folder</span>
                    <strong style={{ fontSize: '15px', color: '#FFF' }}>
                      Disco Local PC ({storageData?.local?.path || detailedStatus?.savePath || 'Pasta Local'})
                    </strong>
                  </div>
                  <span style={{ fontSize: '13px', color: '#34D399', fontWeight: 700 }}>
                    {storageData?.local?.freeGB ? `${storageData.local.freeGB} GB Livres` : (detailedStatus?.freeSpaceGB ? `${detailedStatus.freeSpaceGB} GB Livres` : 'Calculando...')}
                  </span>
                </div>
                <div style={{ width: '100%', height: '8px', background: 'rgba(255, 255, 255, 0.1)', borderRadius: '4px', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: storageData?.local?.usedGB && storageData?.local?.totalGB
                        ? `${Math.min(100, Math.round((storageData.local.usedGB / storageData.local.totalGB) * 100))}%`
                        : '45%',
                      height: '100%',
                      background: '#10B981',
                      borderRadius: '4px'
                    }}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--text-subtle)', marginTop: '8px' }}>
                  <span>{storageData?.local?.usedGB ? `${storageData.local.usedGB} GB Usados` : 'Pasta padrão de download local'}</span>
                  <span>{storageData?.local?.totalGB ? `Total: ${storageData.local.totalGB} GB` : ''}</span>
                </div>
              </div>

              {/* Nuvem Google Drive G:\ */}
              <div style={{ background: 'rgba(255, 255, 255, 0.04)', padding: '20px', borderRadius: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="material-icons" style={{ color: '#4285F4', fontSize: '20px' }}>cloud</span>
                    <strong style={{ fontSize: '15px', color: '#FFF' }}>Google Drive (G:\Meu Drive\cinelar)</strong>
                  </div>
                  <span style={{ fontSize: '13px', color: '#8AB4F8', fontWeight: 700 }}>
                    {storageData?.drive?.freeGB ? `${storageData.drive.freeGB} GB Disponíveis` : 'Nuvem Conectada'}
                  </span>
                </div>
                <div style={{ width: '100%', height: '8px', background: 'rgba(255, 255, 255, 0.1)', borderRadius: '4px', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: storageData?.drive?.usedGB && storageData?.drive?.totalGB
                        ? `${Math.min(100, Math.round((storageData.drive.usedGB / storageData.drive.totalGB) * 100))}%`
                        : '20%',
                      height: '100%',
                      background: '#4285F4',
                      borderRadius: '4px'
                    }}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--text-subtle)', marginTop: '8px' }}>
                  <span>{storageData?.drive?.usedGB ? `${storageData.drive.usedGB} GB Ocupados` : 'Armazenamento em Nuvem'}</span>
                  <span>{storageData?.drive?.totalGB ? `Total: ${storageData.drive.totalGB} GB` : 'Google Drive'}</span>
                </div>
              </div>
            </div>
          )}

          {/* Categoria 4: Dados & Cache */}
          {activeCat.id === 'data' && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' }}>
                <span className="material-icons" style={{ fontSize: '32px', color: '#f59e0b' }}>cleaning_services</span>
                <div>
                  <h2 style={{ fontSize: '20px', fontWeight: 800, margin: 0 }}>Dados & Limpeza de Memória</h2>
                  <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
                    Libere a memória interna da Smart TV e gerencie seus dados de navegação.
                  </p>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {/* Limpar Cache Offline */}
                <div style={{ background: 'rgba(255, 255, 255, 0.04)', padding: '20px', borderRadius: '14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>Limpar Cache de Catálogo Offline</div>
                    <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
                      Remove as listas salvas em cache local para forçar nova leitura rápida do servidor.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="tv-btn tv-btn-secondary"
                    onClick={handleClearCache}
                    style={{ padding: '12px 20px', borderRadius: '10px', fontWeight: 700 }}
                  >
                    Limpar Cache
                  </button>
                </div>

                {/* Limpar Histórico de Reprodução */}
                <div style={{ background: 'rgba(255, 255, 255, 0.04)', padding: '20px', borderRadius: '14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>Zerar Histórico "Continuar Assistindo"</div>
                    <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
                      Remove o progresso salvo de reprodução de filmes e séries assistidos.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="tv-btn tv-btn-warning"
                    onClick={handleClearHistory}
                    style={{ padding: '12px 20px', borderRadius: '10px', fontWeight: 700 }}
                  >
                    Zerar Histórico
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Categoria 5: Sobre */}
          {activeCat.id === 'about' && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' }}>
                <span className="material-icons" style={{ fontSize: '32px', color: '#E50914' }}>info</span>
                <div>
                  <h2 style={{ fontSize: '20px', fontWeight: 800, margin: 0 }}>Sobre o Cine Lar</h2>
                  <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
                    Informações do aplicativo e atalhos rápidos.
                  </p>
                </div>
              </div>

              {/* Informações da Versão */}
              <div style={{ background: 'rgba(255, 255, 255, 0.04)', padding: '20px', borderRadius: '14px', marginBottom: '20px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '14px', fontSize: '14px' }}>
                  <div>
                    <span style={{ color: 'var(--text-subtle)' }}>Aplicativo: </span>
                    <strong style={{ color: '#FFFFFF' }}>Cine Lar v{appInfo?.version || '2.1.0'}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--text-subtle)' }}>Desenvolvedor: </span>
                    <strong style={{ color: '#FFFFFF' }}>Matheus Rafael</strong>
                  </div>
                </div>
              </div>

              {/* Atalhos do Controle Remoto */}
              <div style={{ background: 'rgba(255, 255, 255, 0.04)', padding: '20px', borderRadius: '14px' }}>
                <div style={{ fontSize: '14px', fontWeight: 700, color: '#FFFFFF', marginBottom: '12px' }}>
                  Atalhos de Navegação
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px', fontSize: '13px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="tv-badge-pill" style={{ background: 'rgba(255,255,255,0.1)', color: '#FFF' }}>OK / Enter</span>
                    <span style={{ color: 'var(--text-muted)' }}>Reproduzir ou Selecionar</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="tv-badge-pill" style={{ background: 'rgba(255,255,255,0.1)', color: '#FFF' }}>Segurar OK</span>
                    <span style={{ color: 'var(--text-muted)' }}>Menu Rápido de Ações</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="tv-badge-pill" style={{ background: 'rgba(255,255,255,0.1)', color: '#FFF' }}>Voltar / Esc</span>
                    <span style={{ color: 'var(--text-muted)' }}>Fechar Modal / Voltar ao Topo</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="material-icons" style={{ fontSize: '18px', color: '#E50914' }}>play_arrow</span>
                    <span style={{ color: 'var(--text-muted)' }}>Espaço / Play: Pausar ou Retomar</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
