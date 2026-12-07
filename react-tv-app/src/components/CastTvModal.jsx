import React, { useState, useEffect, useCallback, useRef } from 'react';
import { motion } from 'framer-motion';
import {
  discoverTvDevices,
  castMediaToTv,
  controlTvPlayback,
  getTvCastStatus,
  saveWatchProgress
} from '../services/api';

function formatClock(sec) {
  if (!sec || isNaN(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function CastTvModal({ media, onClose }) {
  const [devices, setDevices] = useState([]);
  const [isScanning, setIsScanning] = useState(true);
  const [manualIp, setManualIp] = useState(() => {
    try { return localStorage.getItem('cinelar_last_tv_ip') || ''; } catch (_) { return ''; }
  });
  const [showManualInput, setShowManualInput] = useState(false);
  const [castingToId, setCastingToId] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [activeSession, setActiveSession] = useState(null);
  const [tvStatus, setTvStatus] = useState(null);
  const lastSavedRef = useRef(0);

  const scanDevices = useCallback(async (explicitIp = '') => {
    setIsScanning(true);
    setErrorMsg('');
    try {
      const list = await discoverTvDevices(explicitIp);
      setDevices(list);
    } finally {
      setIsScanning(false);
    }
  }, []);

  useEffect(() => {
    if (!media) return;
    scanDevices();
    getTvCastStatus().then((st) => {
      if (st?.active) {
        setActiveSession(st);
        setTvStatus(st);
      }
    }).catch(() => {});
  }, [media, scanDevices]);

  // Fechar modal com Esc / Voltar sem interferir na tela por trás
  useEffect(() => {
    if (!media) return;
    const onKeyDown = (e) => {
      const code = e.keyCode || e.which || 0;
      if (code === 27 || code === 10009 || e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [media, onClose]);

  // Telemetria contínua da TV enquanto houver sessão ativa
  useEffect(() => {
    if (!media || !activeSession?.deviceId) return;
    let alive = true;
    const poll = async () => {
      const st = await getTvCastStatus(activeSession.deviceId);
      if (!alive || !st) return;
      if (!st.active) {
        setActiveSession(null);
        setTvStatus(null);
        return;
      }
      setTvStatus(st);
      if (st.position > 5 && st.duration > 30 && Math.abs(st.position - lastSavedRef.current) >= 10) {
        lastSavedRef.current = st.position;
        saveWatchProgress({
          id: media.id || media.movieId || media.imdbId || media.filePath || media.title,
          movieId: media.movieId || media.id,
          imdbId: media.imdbId || '',
          title: media.title,
          poster: media.poster || '',
          backdrop: media.backdrop || media.poster || '',
          position: st.position,
          duration: st.duration,
          isLocal: Boolean(media.isLocal),
          filePath: media.filePath || '',
          streamUrl: media.streamUrl || '',
          infoHash: media.infoHash || null,
          quality: media.quality || '1080p Full HD',
          isSeries: Boolean(media.isSeries),
          season: media.season || null,
          episode: media.episode || null
        });
      }
    };
    const timer = setInterval(poll, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [media, activeSession?.deviceId]);

  if (!media) return null;

  const handleStartCast = async (device) => {
    if (!device || castingToId) return;
    setCastingToId(device.id);
    setErrorMsg('');
    try {
      if (device.ip) {
        try { localStorage.setItem('cinelar_last_tv_ip', device.ip); } catch (_) {}
      }
      const res = await castMediaToTv({
        deviceId: device.id,
        deviceIp: device.ip || '',
        title: media.title || 'Filme',
        poster: media.poster || '',
        streamUrl: media.streamUrl || '',
        subtitleUrl: media.subtitleUrl || '',
        srtPath: media.srtPath || '',
        filePath: media.filePath || '',
        infoHash: media.infoHash || '',
        magnet: media.magnet || '',
        fileIdx: media.fileIdx ?? null,
        isLocal: Boolean(media.isLocal),
        duration: media.duration || 0,
        resumePosition: media.resumePosition || 0
      });
      if (res?.success && res?.session) {
        setActiveSession(res.session);
        setTvStatus(res.session);
      } else {
        setErrorMsg(res?.error || 'Não foi possível enviar o vídeo para a TV.');
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Erro ao conectar com a Smart TV.');
    } finally {
      setCastingToId('');
    }
  };

  const handleControl = async (action, value = 0) => {
    if (!activeSession?.deviceId) return;
    try {
      await controlTvPlayback(activeSession.deviceId, action, value);
      if (action === 'stop') {
        setActiveSession(null);
        setTvStatus(null);
      } else {
        const nextSt = await getTvCastStatus(activeSession.deviceId);
        if (nextSt?.active) setTvStatus(nextSt);
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Falha ao controlar a TV.');
    }
  };

  const isTvPlaying = (tvStatus?.transportState || activeSession?.transportState) === 'PLAYING';
  const curPos = Number(tvStatus?.position || 0);
  const totDur = Number(tvStatus?.duration || media.duration || 0);
  const pct = totDur > 0 ? Math.min(100, Math.max(0, (curPos / totDur) * 100)) : 0;

  return (
    <motion.div
      className="tv-modal-backdrop"
      style={{ zIndex: 10020 }}
      onClick={onClose}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <motion.div
        className="tv-cast-modal"
        onClick={(e) => e.stopPropagation()}
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
      >
        <div className="tv-cast-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span className="material-icons" style={{ fontSize: '26px', color: '#E50914' }}>cast</span>
            <div>
              <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 800 }}>Jogar para a Smart TV</h2>
              <p style={{ margin: '2px 0 0 0', fontSize: '13px', color: 'var(--text-muted)' }}>
                {media.title}
              </p>
            </div>
          </div>
          <button type="button" className="tv-cast-close-btn" onClick={onClose} title="Fechar">
            <span className="material-icons">close</span>
          </button>
        </div>

        {errorMsg && (
          <div className="tv-cast-error">
            <span className="material-icons" style={{ fontSize: '18px' }}>error_outline</span>
            <span>{errorMsg}</span>
          </div>
        )}

        {activeSession ? (
          <div className="tv-cast-remote">
            <div className="tv-cast-now-playing">
              {activeSession.poster && (
                <img src={activeSession.poster} alt={activeSession.title} className="tv-cast-thumb" />
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="tv-cast-badge-live">
                  <span className="material-icons" style={{ fontSize: '14px' }}>tv</span>
                  <span>{activeSession.deviceName || 'Smart TV'}</span>
                </div>
                <div className="tv-cast-movie-name">{activeSession.title || media.title}</div>
                <div style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  {isTvPlaying ? 'Reproduzindo na TV' : tvStatus?.transportState === 'PAUSED_PLAYBACK' ? 'Pausado na TV' : 'Conectado na TV'}
                </div>
              </div>
              <button
                type="button"
                className="tv-btn tv-btn-secondary"
                onClick={() => setActiveSession(null)}
                style={{ padding: '8px 14px', fontSize: '12.5px', height: 'auto' }}
              >
                Trocar TV
              </button>
            </div>

            {totDur > 0 && (
              <div className="tv-cast-progress-wrap">
                <div
                  className="tv-cast-progress-track"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    handleControl('seek', Math.floor(ratio * totDur));
                  }}
                >
                  <div className="tv-cast-progress-fill" style={{ width: `${pct}%` }} />
                </div>
                <div className="tv-cast-time-row">
                  <span>{formatClock(curPos)}</span>
                  <span>{formatClock(totDur)}</span>
                </div>
              </div>
            )}

            <div className="tv-cast-controls-row">
              <button type="button" className="tv-btn tv-btn-secondary" onClick={() => handleControl('seek', Math.max(0, curPos - 30))}>
                <span className="material-icons">replay_30</span>
                <span>-30s</span>
              </button>
              <button
                type="button"
                className="tv-btn tv-btn-primary"
                onClick={() => handleControl(isTvPlaying ? 'pause' : 'play')}
              >
                <span className="material-icons">{isTvPlaying ? 'pause' : 'play_arrow'}</span>
                <span>{isTvPlaying ? 'Pausar' : 'Reproduzir'}</span>
              </button>
              <button type="button" className="tv-btn tv-btn-secondary" onClick={() => handleControl('seek', curPos + 30)}>
                <span className="material-icons">forward_30</span>
                <span>+30s</span>
              </button>
              {typeof tvStatus?.volume === 'number' && (
                <>
                  <button type="button" className="tv-btn tv-btn-secondary" onClick={() => handleControl('volume', Math.max(0, tvStatus.volume - 5))} title="Diminuir volume">
                    <span className="material-icons">volume_down</span>
                  </button>
                  <button type="button" className="tv-btn tv-btn-secondary" onClick={() => handleControl('volume', Math.min(100, tvStatus.volume + 5))} title="Aumentar volume">
                    <span className="material-icons">volume_up</span>
                  </button>
                </>
              )}
              <button type="button" className="tv-btn tv-btn-warning" onClick={() => handleControl('stop')}>
                <span className="material-icons">stop</span>
                <span>Parar na TV</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="tv-cast-devices-section">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
              <span style={{ fontSize: '13.5px', fontWeight: 700, color: 'rgba(255,255,255,0.85)' }}>
                {isScanning ? 'Procurando TVs na mesma rede Wi-Fi...' : devices.length > 0 ? 'Selecione a TV para transmitir:' : 'Nenhuma TV encontrada automaticamente'}
              </span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="tv-btn tv-btn-secondary"
                  onClick={() => setShowManualInput(v => !v)}
                  style={{ padding: '6px 12px', fontSize: '12px', height: 'auto' }}
                >
                  Informar IP
                </button>
                <button
                  type="button"
                  className="tv-btn tv-btn-secondary"
                  onClick={() => scanDevices(manualIp)}
                  disabled={isScanning}
                  style={{ padding: '6px 12px', fontSize: '12px', height: 'auto' }}
                >
                  <span className="material-icons" style={{ fontSize: '15px' }}>refresh</span>
                  <span>{isScanning ? 'Buscando...' : 'Atualizar'}</span>
                </button>
              </div>
            </div>

            {showManualInput && (
              <div style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
                <input
                  type="text"
                  value={manualIp}
                  onChange={(e) => setManualIp(e.target.value)}
                  placeholder="IP da TV (ex: 192.168.15.6)"
                  style={{
                    flex: 1,
                    padding: '10px 14px',
                    borderRadius: '10px',
                    background: 'rgba(0,0,0,0.45)',
                    border: '1px solid rgba(255,255,255,0.2)',
                    color: '#FFF',
                    fontSize: '13.5px'
                  }}
                />
                <button
                  type="button"
                  className="tv-btn tv-btn-primary"
                  onClick={() => scanDevices(manualIp)}
                  style={{ padding: '10px 16px', fontSize: '13px', height: 'auto' }}
                >
                  Buscar
                </button>
              </div>
            )}

            <div className="tv-cast-device-list">
              {devices.map((dev) => {
                const isSending = castingToId === dev.id;
                return (
                  <button
                    key={dev.id}
                    type="button"
                    className="tv-cast-device-row"
                    onClick={() => handleStartCast(dev)}
                    disabled={Boolean(castingToId)}
                  >
                    <span className="material-icons" style={{ fontSize: '26px', color: '#60a5fa' }}>
                      {dev.type === 'cinelar-web' ? 'connected_tv' : 'tv'}
                    </span>
                    <div style={{ flex: 1, textAlign: 'left', minWidth: 0 }}>
                      <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFF' }}>{dev.name}</div>
                      <div style={{ fontSize: '12.5px', color: 'var(--text-muted)' }}>
                        {dev.manufacturer || 'Smart TV'} {dev.ip ? `• ${dev.ip}` : ''}
                      </div>
                    </div>
                    <span className="tv-btn tv-btn-primary" style={{ padding: '8px 16px', fontSize: '13px', height: 'auto' }}>
                      {isSending ? 'Enviando...' : 'Transmitir'}
                    </span>
                  </button>
                );
              })}

              {!isScanning && devices.length === 0 && (
                <div style={{ padding: '20px', borderRadius: '12px', background: 'rgba(255,255,255,0.04)', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13.5px', lineHeight: 1.5 }}>
                  Certifique-se de que a Smart TV e o computador estão conectados na mesma rede Wi-Fi (ou abra o Cine Lar direto no navegador da TV).
                </div>
              )}
            </div>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}

export default CastTvModal;
