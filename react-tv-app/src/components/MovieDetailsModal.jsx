import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { motion } from 'framer-motion';
import {
  getMovieDetails,
  getSeriesMeta,
  getEpisodeStreams,
  getSeasonTorrents,
  downloadSeason,
  downloadAllSeries,
  getFranchiseForMovie,
  isFavorite,
  toggleFavorite,
  startDownload,
  getSavedProgress,
  isInWatchHistory,
  clearWatchProgress,
  formatTime,
  resolveMoviePoster
} from '../services/api';

export function parseStreamDetails(stream, index) {
  const isRecommended = index === 0;
  const rawText = `${stream?.filename || ''} ${stream?.rawTitle || ''} ${stream?.rawName || ''} ${stream?.title || ''}`;

  // 1. Tipo de Release (WEB-DL, BluRay, WEBRip, etc.)
  let releaseType = 'Digital WEB-DL';
  if (/bluray|bdrip|remux/i.test(rawText)) releaseType = 'BluRay Remux';
  else if (/web-dl|webdl/i.test(rawText)) releaseType = 'WEB-DL Digital';
  else if (/webrip/i.test(rawText)) releaseType = 'WEBRip';
  else if (/hdtv/i.test(rawText)) releaseType = 'HDTV';
  else if (stream?.isCam || /cam|telesync|ts/i.test(rawText)) releaseType = 'Cinema (HDCAM)';

  // 2. Canais de Áudio e Codec
  const has51 = /5\.1|7\.1|atmos|ddp5|ac3|dts/i.test(rawText);
  const audioChannels = has51 ? '5.1 Surround' : 'Estéreo 2.0';
  const isHevc = /x265|hevc|10bit/i.test(rawText);
  const videoCodec = isHevc ? 'x265 (HEVC)' : 'x264';

  // 3. Nome limpo do release para identificação
  let cleanFilename = (stream?.filename || stream?.rawTitle?.split('\n')[0] || '')
    .replace(/\.(mkv|mp4|avi)$/i, '')
    .replace(/[._]/g, ' ')
    .trim();

  if (cleanFilename.length > 55) {
    cleanFilename = cleanFilename.slice(0, 52) + '...';
  }

  // 4. Saúde / Seeds
  const seeders = Number(stream?.seeders || 0);
  let healthLabel = 'Conectando';
  let healthClass = 'health-neutral';
  let healthIcon = 'wifi';
  if (seeders >= 25) {
    healthLabel = `${seeders} seeds • Rápido`;
    healthClass = 'health-good';
    healthIcon = 'bolt';
  } else if (seeders >= 6) {
    healthLabel = `${seeders} seeds • Estável`;
    healthClass = 'health-medium';
    healthIcon = 'speed';
  } else if (seeders > 0) {
    healthLabel = `${seeders} seeds`;
    healthClass = 'health-low';
    healthIcon = 'hourglass_empty';
  } else {
    healthLabel = 'Buscando rede DHT';
    healthClass = 'health-neutral';
    healthIcon = 'sensors';
  }

  // 5. Rótulo de Qualidade e Áudio
  const optionNumber = index + 1;
  const quality = stream?.quality || '1080p Full HD';
  const audio = stream?.audio || (stream?.isDubbed ? 'Dublado / Dual Áudio' : 'Legendado');

  return {
    isRecommended,
    optionNumber,
    quality,
    audio,
    releaseType,
    audioChannels,
    videoCodec,
    cleanFilename,
    seeders,
    healthLabel,
    healthClass,
    healthIcon,
    size: stream?.size || 'HD',
    provider: stream?.provider || 'Torrentio'
  };
}

export function MovieDetailsModal({
  movie,
  storage = null,
  isZoneFocused,
  focusedIndex,
  onClose,
  onPlayStream,
  onCastToTv,
  modalActionRef,
  onToggleFavorite,
  onDeleteLocal,
  onDownloadStarted,
  onOpenFranchise,
  onSwitchMovie
}) {
  const [details, setDetails] = useState(movie);
  const [loading, setLoading] = useState(false);
  const [favorite, setFavorite] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [toastMessage, setToastMessage] = useState('');

  // Estados específicos para Séries
  const [seriesMeta, setSeriesMeta] = useState(null);
  const [selectedSeason, setSelectedSeason] = useState(1);
  const [selectedEpisode, setSelectedEpisode] = useState(null);
  const [episodeStreams, setEpisodeStreams] = useState([]);
  const [loadingStreams, setLoadingStreams] = useState(false);

  // Estados para escolha de versão de download e ação de stream
  const [downloadPickerOpen, setDownloadPickerOpen] = useState(false);
  const [downloadPickerIndex, setDownloadPickerIndex] = useState(0);
  const driveFreeGB = storage?.drive?.freeGB;
  const isDriveLowSpace = driveFreeGB !== null && driveFreeGB !== undefined && driveFreeGB < 2.0;
  const [downloadDestination, setDownloadDestination] = useState((isDriveLowSpace && movie?.preferredDestination === 'drive') ? 'local' : (movie?.preferredDestination || 'local')); // 'local' | 'drive'
  const [streamActionTarget, setStreamActionTarget] = useState(null);
  const [streamActionIndex, setStreamActionIndex] = useState(0);

  // Estados para Download de Temporada Completa ou Todos os Episódios da Série
  const [seriesDownloadModalOpen, setSeriesDownloadModalOpen] = useState(false);
  const [seriesDownloadStep, setSeriesDownloadStep] = useState('options'); // 'options' | 'packs'
  const [seriesDownloadModalIndex, setSeriesDownloadModalIndex] = useState(0);
  const [seriesDownloadDestination, setSeriesDownloadDestination] = useState((isDriveLowSpace && movie?.preferredDestination === 'drive') ? 'local' : (movie?.preferredDestination || 'local')); // 'local' | 'drive'
  const [seasonPacks, setSeasonPacks] = useState([]);
  const [loadingSeasonPacks, setLoadingSeasonPacks] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [resolvedPoster, setResolvedPoster] = useState('');
  const [franchiseInfo, setFranchiseInfo] = useState(null);
  const [relatedFranchises, setRelatedFranchises] = useState([]);
  const toastTimerRef = useRef(null);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  useEffect(() => {
    if (movie?.preferredDestination) {
      const dest = (isDriveLowSpace && movie.preferredDestination === 'drive') ? 'local' : movie.preferredDestination;
      setDownloadDestination(dest);
      setSeriesDownloadDestination(dest);
    }
  }, [movie?.preferredDestination, isDriveLowSpace]);

  const isSeries = Boolean(details?.isSeries || details?.type === 'series' || movie?.isSeries || movie?.type === 'series');
  const targetCheckPath = String(details?.filePath || details?.videoPath || movie?.filePath || movie?.videoPath || '').toLowerCase();
  const isLocalDisk = targetCheckPath.startsWith('d:\\') || targetCheckPath.startsWith('d:/') || targetCheckPath.startsWith('c:\\') || targetCheckPath.startsWith('c:/');
  const isDrive = !isLocalDisk && Boolean(
    targetCheckPath.startsWith('g:\\') || targetCheckPath.startsWith('g:/') || targetCheckPath.includes('meu drive') ||
    details?.isCloud || details?.isDrive || details?.storageLocation === 'drive' ||
    movie?.isCloud || movie?.isDrive || movie?.storageLocation === 'drive'
  );

  const showToast = useCallback((msg) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(''), 3500);
  }, []);

  useEffect(() => {
    if (!movie) return;
    setDetails(movie);
    setPosterFailed(false);
    setResolvedPoster('');
    setFavorite(isFavorite(movie.id || movie.movieId, movie.imdbId, movie.title));

    let isMounted = true;
    setLoading(true);

    if (Boolean(movie?.isSeries || movie?.type === 'series')) {
      // Carrega metadados da série (temporadas e episódios)
      getSeriesMeta(movie.imdbId || movie.id)
        .then(meta => {
          if (isMounted && meta) {
            setSeriesMeta(meta);
            const videos = meta.videos || [];
            const validSeasons = Array.from(new Set(videos.map(v => v.season).filter(s => s > 0))).sort((a, b) => a - b);
            const initialSeason = validSeasons.length > 0 ? validSeasons[0] : 1;
            setSelectedSeason(initialSeason);

            const firstEp = videos.find(v => v.season === initialSeason);
            if (firstEp) {
              setSelectedEpisode(firstEp);
              loadStreamsForEpisode(movie.imdbId || movie.id, firstEp.season, firstEp.episode || firstEp.number, movie.title);
            }
          }
        })
        .finally(() => {
          if (isMounted) setLoading(false);
        });
    } else {
      // Carrega detalhes do filme e streams + detecta franquia associada
      setFranchiseInfo(null);
      setRelatedFranchises([]);
      getFranchiseForMovie({
        imdbId: movie.imdbId || (String(movie.id || '').startsWith('tt') ? movie.id : ''),
        title: movie.title || movie.name || '',
        originalTitle: movie.original_title || movie.originalTitle || ''
      }).then(res => {
        if (isMounted && res?.franchise) {
          setFranchiseInfo(res.franchise);
          setRelatedFranchises(res.relatedFranchises || []);
        }
      }).catch(() => {});

      getMovieDetails(movie)
        .then(res => {
          if (isMounted && res) {
            setDetails(prev => ({ ...prev, ...res }));
          }
        })
        .finally(() => {
          if (isMounted) setLoading(false);
        });
    }

    return () => { isMounted = false; };
  }, [movie?.id, movie?.imdbId, movie?.type, movie?.isSeries]);

  const loadStreamsForEpisode = async (imdbId, season, episode, title) => {
    setLoadingStreams(true);
    try {
      const streams = await getEpisodeStreams({ imdbId, season, episode, title });
      setEpisodeStreams(streams);
    } catch (_) {
      setEpisodeStreams([]);
    } finally {
      setLoadingStreams(false);
    }
  };

  const handleSelectSeason = (sNum) => {
    setSelectedSeason(sNum);
    const videos = seriesMeta?.videos || [];
    const firstEp = videos.find(v => v.season === sNum);
    if (firstEp) {
      setSelectedEpisode(firstEp);
      loadStreamsForEpisode(movie.imdbId || movie.id, firstEp.season, firstEp.episode || firstEp.number, movie.title);
    }
  };

  const handleSelectEpisode = (ep) => {
    setSelectedEpisode(ep);
    loadStreamsForEpisode(movie.imdbId || movie.id, ep.season, ep.episode || ep.number, movie.title);
  };

  const title = details?.title || movie?.title || 'Sem título';
  const rawPoster = details?.poster || movie?.poster || '';
  const poster = resolvedPoster || rawPoster;
  const backdrop = details?.backdrop || movie?.backdrop || poster;
  const synopsis = details?.overviewBr || details?.synopsisBr || details?.overview || details?.synopsis || details?.description || movie?.overviewBr || movie?.overview || movie?.synopsis || movie?.description || 'Sem sinopse disponível.';
  const streams = details?.streams || [];
  const resolvedLocalPath = details?.filePath || details?.videoPath || details?.localFile?.videoPath || movie?.filePath || movie?.videoPath || '';
  const hasPhysicalDiskPath = Boolean(resolvedLocalPath && (resolvedLocalPath.includes(':\\') || resolvedLocalPath.includes(':/') || resolvedLocalPath.startsWith('\\\\')));
  const isLocal = Boolean(resolvedLocalPath);

  useEffect(() => {
    if ((!rawPoster || posterFailed) && movie) {
      let active = true;
      resolveMoviePoster(details || movie).then(found => {
        if (active && found && found !== rawPoster) {
          setResolvedPoster(found);
          setPosterFailed(false);
        }
      });
      return () => { active = false; };
    }
  }, [rawPoster, posterFailed, movie, details]);

  // Progresso salvo previamente no histórico
  const savedProgress = useMemo(() => {
    return getSavedProgress(details) || getSavedProgress(movie) || (movie?.position > 5 ? movie : null) || (details?.position > 5 ? details : null);
  }, [details, movie]);

  const hasResume = Boolean(savedProgress && savedProgress.position > 5 && (!savedProgress.duration || (savedProgress.position / savedProgress.duration) < 0.92));
  const resumePos = hasResume ? savedProgress.position : (details?.position || movie?.position || 0);
  const isInHistory = Boolean(hasResume || savedProgress || isInWatchHistory(details) || isInWatchHistory(movie));

  const buildPlayPayload = useCallback((customPos) => {
    const posToResume = customPos !== undefined ? customPos : resumePos;
    if (isSeries) {
      if (episodeStreams.length > 0) {
        const best = episodeStreams[0];
        const epNum = selectedEpisode?.episode || selectedEpisode?.number || 1;
        return {
          id: `${details.imdbId || details.id || movie.id}-s${selectedSeason}e${epNum}`,
          movieId: details.id || movie.id,
          imdbId: details.imdbId || movie.imdbId,
          streamUrl: best.streamUrl,
          magnet: best.magnet || best.magnetUri || '',
          fileIdx: best.fileIdx ?? null,
          title: `${title} - T${selectedSeason}E${epNum}: ${selectedEpisode?.name || 'Episódio'}`,
          poster: selectedEpisode?.thumbnail || poster,
          infoHash: best.infoHash,
          quality: best.quality,
          duration: details?.duration || movie?.duration || 0,
          isLocal: false,
          isSeries: true,
          season: selectedSeason,
          episode: epNum,
          episodeName: selectedEpisode?.name || '',
          resumePosition: posToResume
        };
      }
      showToast('Buscando fontes para reproduzir o episódio selecionado...');
      return null;
    }

    if (isLocal && resolvedLocalPath) {
      const sUrl = details?.localFile?.streamUrl || details?.streamUrl || movie?.streamUrl || `/api/local/stream?file=${encodeURIComponent(resolvedLocalPath)}`;
      return {
        id: details.id || movie.id || resolvedLocalPath,
        movieId: details.id || movie.id || resolvedLocalPath,
        imdbId: details.imdbId || movie.imdbId,
        streamUrl: sUrl,
        title,
        poster,
        quality: details?.localFile?.quality || details.quality || movie.quality || '1080p Full HD',
        isLocal: true,
        filePath: resolvedLocalPath,
        duration: details?.localFile?.duration || details.duration || movie.duration || 0,
        resumePosition: posToResume,
        hasSubtitle: Boolean(details?.hasSubtitle || movie?.hasSubtitle || details?.localFile?.hasSubtitle),
        srtPath: details?.srtPath || movie?.srtPath || details?.localFile?.srtPath || '',
        subtitleUrl: details?.subtitleUrl || movie?.subtitleUrl || ''
      };
    }

    if (streams.length > 0) {
      const best = streams[0];
      return {
        id: details.id || movie.id,
        movieId: details.id || movie.id,
        imdbId: details.imdbId || movie.imdbId,
        streamUrl: best.streamUrl || `/api/stream/${best.infoHash}?magnet=${encodeURIComponent(best.magnet)}`,
        magnet: best.magnet || best.magnetUri || '',
        fileIdx: best.fileIdx ?? null,
        title,
        poster,
        infoHash: best.infoHash,
        quality: best.quality || '1080p Full HD',
        duration: details?.duration || movie?.duration || 0,
        isLocal: false,
        resumePosition: posToResume
      };
    }

    showToast('Aguardando fontes para reproduzir o filme...');
    return null;
  }, [isSeries, isLocal, resolvedLocalPath, episodeStreams, streams, details, movie, selectedEpisode, selectedSeason, title, poster, resumePos]);

  // Ação 1: Assistir (com retomada ou do início)
  const handlePlay = useCallback((customPos) => {
    const payload = buildPlayPayload(customPos);
    if (payload) onPlayStream(payload);
  }, [buildPlayPayload, onPlayStream]);

  // Ação: Transmitir para Smart TV (DLNA / Web)
  const handleCastToTv = useCallback((customPos) => {
    if (!onCastToTv) return;
    const payload = buildPlayPayload(customPos !== undefined ? customPos : (hasResume ? resumePos : 0));
    if (payload) onCastToTv(payload);
  }, [onCastToTv, buildPlayPayload, hasResume, resumePos]);

  // Ação de seleção direta de stream
  const handleStreamSelect = useCallback((streamIdx) => {
    if (isSeries) {
      if (episodeStreams[streamIdx]) {
        const s = episodeStreams[streamIdx];
        const epNum = selectedEpisode?.episode || selectedEpisode?.number || 1;
        onPlayStream({
          id: `${details.imdbId || details.id || movie.id}-s${selectedSeason}e${epNum}`,
          movieId: details.id || movie.id,
          imdbId: details.imdbId || movie.imdbId,
          streamUrl: s.streamUrl,
          title: `${title} - T${selectedSeason}E${epNum}: ${selectedEpisode?.name || 'Episódio'}`,
          poster: selectedEpisode?.thumbnail || poster,
          infoHash: s.infoHash,
          quality: s.quality || '1080p Full HD',
          duration: s.duration || details?.duration || movie?.duration || 0,
          isLocal: false,
          isSeries: true,
          season: selectedSeason,
          episode: epNum,
          episodeName: selectedEpisode?.name || '',
          resumePosition: resumePos
        });
      }
    } else {
      if (streams[streamIdx]) {
        const s = streams[streamIdx];
        onPlayStream({
          id: details.id || movie.id,
          movieId: details.id || movie.id,
          imdbId: details.imdbId || movie.imdbId,
          streamUrl: s.streamUrl || `/api/stream/${s.infoHash}?magnet=${encodeURIComponent(s.magnet)}`,
          title: `${title} - ${s.quality || '1080p Full HD'}`,
          poster,
          infoHash: s.infoHash,
          quality: s.quality || '1080p Full HD',
          duration: s.duration || details?.duration || movie?.duration || 0,
          isLocal: false,
          resumePosition: resumePos
        });
      }
    }
  }, [isSeries, episodeStreams, selectedEpisode, selectedSeason, details, movie, title, poster, streams, resumePos, onPlayStream]);

  // Fontes disponíveis no momento (para série ou filme)
  const currentAvailableStreams = useMemo(() => {
    return isSeries ? episodeStreams : streams;
  }, [isSeries, episodeStreams, streams]);

  // Executa o download da versão específica selecionada com destino explícito ('local' ou 'drive')
  const executeDownloadStream = useCallback(async (streamToDownload, destination = 'local') => {
    if (!streamToDownload || !streamToDownload.magnet) {
      showToast('Opção inválida para download.');
      return;
    }
    setDownloading(true);
    const isDrive = destination === 'drive' || destination === 'gdrive';
    const destLabel = isDrive ? 'Google Drive (G:\\Meu Drive\\cinelar)' : 'Pasta Local (D:\\Filmes)';
    try {
      if (isSeries) {
        const epNum = selectedEpisode?.episode || selectedEpisode?.number || 1;
        const cleanTitle = `${title} - S${String(selectedSeason).padStart(2, '0')}E${String(epNum).padStart(2, '0')}`;
        const res = await startDownload({
          magnet: streamToDownload.magnet,
          title: details.title || title,
          filename: cleanTitle,
          poster: selectedEpisode?.thumbnail || poster,
          backdrop: details.backdrop || movie.backdrop || poster,
          overview: details.overview || movie.overview || '',
          year: details.year || movie.year || '',
          imdbId: details.imdbId || movie.imdbId,
          isSeries: true,
          seriesName: details.title || title,
          season: selectedSeason,
          episode: epNum,
          quality: streamToDownload.quality || '1080p',
          destination: isDrive ? 'drive' : 'local'
        });
        if (res && (res.id || res.message || res.success !== false)) {
          setDownloadSuccess(true);
          onDownloadStarted?.();
          showToast(`Download de "${cleanTitle}" (${streamToDownload.quality || '1080p'}) iniciado em ${destLabel}!`);
        } else {
          showToast('Erro ao iniciar download no PC.');
        }
      } else {
        const res = await startDownload({
          magnet: streamToDownload.magnet,
          title,
          poster,
          backdrop: details.backdrop || movie.backdrop || poster,
          overview: details.overview || movie.overview || '',
          year: details.year || movie.year || (movie.releaseDate ? movie.releaseDate.substring(0, 4) : ''),
          imdbId: details.imdbId || movie.imdbId || details.id,
          quality: streamToDownload.quality || '1080p',
          destination: isDrive ? 'drive' : 'local'
        });
        if (res && (res.id || res.message || res.success !== false)) {
          setDownloadSuccess(true);
          onDownloadStarted?.();
          showToast(`Download de "${title}" (${streamToDownload.quality || '1080p'}) iniciado em ${destLabel}!`);
        } else {
          showToast('Erro ao iniciar download no PC.');
        }
      }
    } catch (err) {
      showToast(`Erro ao iniciar download: ${err.message}`);
    } finally {
      setDownloading(false);
      setDownloadPickerOpen(false);
      setStreamActionTarget(null);
    }
  }, [isSeries, selectedEpisode, selectedSeason, title, details, poster, movie, onDownloadStarted]);

  // Ação 2: Download direto para o PC (sem nenhum modal)
  const handleDownload = useCallback(() => {
    if (isLocal) {
      showToast('Este arquivo já está salvo no seu computador em D:\\Filmes.');
      return;
    }

    if (downloading) {
      showToast('Download em andamento no PC...');
      return;
    }

    const avail = isSeries ? episodeStreams : streams;
    if (avail.length === 0) {
      showToast(isSeries ? 'Buscando opções do episódio para download...' : 'Buscando opções de qualidade para download...');
      return;
    }

    executeDownloadStream(avail[0], 'local');
  }, [isLocal, downloading, isSeries, episodeStreams, streams, executeDownloadStream]);

  // Ação 3: Favoritos
  const handleToggleFav = useCallback(() => {
    const target = details || movie;
    const next = toggleFavorite(target);
    setFavorite(next);
    showToast(next ? 'Adicionado à sua lista de Favoritos!' : 'Removido dos seus Favoritos.');
    onToggleFavorite?.(next, target);
  }, [details, movie, onToggleFavorite]);

  // Ação 4: Remover de Continuar Assistindo
  const handleRemoveHistory = useCallback(() => {
    const target = { ...movie, ...details };
    clearWatchProgress(target);
    showToast(`"${title}" removido de Continuar Assistindo.`);
    onClose?.();
  }, [details, movie, title, onClose]);

  const handleExecuteSeasonPackDownload = useCallback(async (pack, destination = 'local') => {
    if (!pack || !pack.magnet) {
      showToast('Opção de download inválida.');
      return;
    }
    setDownloading(true);
    const isDrive = destination === 'drive' || destination === 'gdrive';
    const destLabel = isDrive ? 'Google Drive (G:\\Meu Drive\\cinelar\\Series)' : 'Pasta Local (D:\\Filmes\\Series)';
    try {
      const imdb = details?.imdbId || movie?.imdbId || details?.id || movie?.id;
      const res = await downloadSeason({
        imdbId: imdb,
        seriesName: details?.title || title,
        season: selectedSeason,
        magnet: pack.magnet,
        quality: pack.quality || '1080p',
        destination: isDrive ? 'drive' : 'local'
      });
      if (res && res.success !== false) {
        setDownloadSuccess(true);
        onDownloadStarted?.();
        showToast(`Download da Temporada ${selectedSeason} de "${title}" (${pack.quality || '1080p'}) iniciado em ${destLabel}!`);
      } else {
        showToast(res?.error || 'Erro ao iniciar download da temporada.');
      }
    } catch (err) {
      showToast(`Erro ao baixar temporada: ${err.message}`);
    } finally {
      setDownloading(false);
      setSeriesDownloadModalOpen(false);
    }
  }, [details, movie, selectedSeason, title, onDownloadStarted, showToast]);

  const handleExecuteDownloadAllSeasons = useCallback(async (destination = 'local') => {
    setDownloading(true);
    const isDrive = destination === 'drive' || destination === 'gdrive';
    const destLabel = isDrive ? 'Google Drive (G:\\Meu Drive\\cinelar\\Series)' : 'Pasta Local (D:\\Filmes\\Series)';
    try {
      const imdb = details?.imdbId || movie?.imdbId || details?.id || movie?.id;
      const seasonsList = Array.from(new Set(seriesMeta?.videos?.map(v => v.season).filter(s => s > 0) || [])).sort((a, b) => a - b);
      const res = await downloadAllSeries({
        imdbId: imdb,
        seriesName: details?.title || title,
        seasons: seasonsList.length > 0 ? seasonsList : [selectedSeason],
        destination: isDrive ? 'drive' : 'local'
      });
      if (res && res.success !== false) {
        setDownloadSuccess(true);
        onDownloadStarted?.();
        showToast(`Download de todas as temporadas de "${title}" iniciado em ${destLabel}!`);
      } else {
        showToast(res?.error || 'Erro ao iniciar download da série completa.');
      }
    } catch (err) {
      showToast(`Erro ao baixar série: ${err.message}`);
    } finally {
      setDownloading(false);
      setSeriesDownloadModalOpen(false);
    }
  }, [details, movie, title, seriesMeta, selectedSeason, onDownloadStarted, showToast]);

  // Baixa temporada ou serie completa direto sem modal
  const handleOpenSeriesDownloadDialog = useCallback(async (seasonOnly = true) => {
    if (isLocal) {
      showToast('Esta série já está salva no computador em D:\\Filmes\\Series.');
      return;
    }
    const dest = downloadDestination || 'local';
    if (seasonOnly === false) {
      showToast(`Iniciando download de todas as temporadas de "${title}"...`);
      await handleExecuteDownloadAllSeasons(dest);
      return;
    }
    showToast(`Buscando download da Temporada ${selectedSeason}...`);
    try {
      const imdb = details?.imdbId || movie?.imdbId || details?.id || movie?.id;
      const packs = await getSeasonTorrents({ imdbId: imdb, season: selectedSeason, title });
      if (packs && packs.length > 0) {
        await handleExecuteSeasonPackDownload(packs[0], dest);
      } else if (episodeStreams && episodeStreams.length > 0) {
        await executeDownloadStream(episodeStreams[0], dest);
      } else {
        showToast('Nenhum pacote de temporada encontrado.');
      }
    } catch (err) {
      showToast(`Erro ao baixar temporada: ${err.message}`);
    }
  }, [isLocal, downloadDestination, details, movie, selectedSeason, title, handleExecuteSeasonPackDownload, handleExecuteDownloadAllSeasons, episodeStreams, executeDownloadStream, showToast]);

  // Botões de ação principais do modal
  const actionButtons = useMemo(() => {
    const list = [];

    // 1. Assistir ou Continuar
    list.push({
      id: 'play',
      primary: true,
      icon: 'play_arrow',
      label: hasResume
        ? `Continuar Assistindo (${formatTime(resumePos)})`
        : isDrive
        ? 'Assistir do Google Drive'
        : isLocal
        ? 'Assistir do Computador'
        : isSeries
        ? `Assistir Episódio ${selectedEpisode?.episode || selectedEpisode?.number || 1}`
        : loading
        ? 'Buscando Fontes...'
        : streams.length > 0
        ? `Assistir Agora (${streams[0].quality || '1080p'})`
        : 'Assistir',
      action: () => handlePlay(hasResume ? resumePos : 0)
    });

    // 2. Do Início (quando houver progresso prévio)
    if (hasResume) {
      list.push({
        id: 'restart',
        icon: 'replay',
        label: 'Do Início',
        action: () => handlePlay(0)
      });
    }

    // 2.5. Jogar na Smart TV
    if (onCastToTv) {
      list.push({
        id: 'cast_tv',
        icon: 'cast',
        label: 'Jogar na TV',
        action: () => handleCastToTv()
      });
    }

    // 3. Baixar para o PC / Excluir Arquivo Local se já estiver salvo fisicamente no disco
    if (isLocal && hasPhysicalDiskPath && onDeleteLocal) {
      list.push({
        id: 'delete_local',
        icon: 'delete_forever',
        label: isDrive ? 'Excluir do Drive' : 'Excluir do PC',
        warning: true,
        action: () => onDeleteLocal({ ...movie, ...details })
      });
    } else if (!isDrive) {
      list.push({
        id: 'download',
        icon: isLocal
          ? 'check_circle'
          : downloadSuccess
          ? 'cloud_done'
          : downloading
          ? 'sync'
          : 'file_download',
        label: isDrive
          ? 'Salvo no Google Drive'
          : isLocal
          ? 'Salvo no Computador'
          : downloadSuccess
          ? 'Download Iniciado!'
          : downloading
          ? 'Baixando...'
          : isSeries
          ? `Baixar Episódio ${selectedEpisode?.episode || selectedEpisode?.number || 1}`
          : 'Baixar Filme',
        isDownload: true,
        action: handleDownload
      });
    }

    // 4. Baixar Todos os Episódios (Apenas Séries online)
    if (isSeries && !isLocal) {
      list.push({
        id: 'download_all',
        icon: 'cloud_download',
        label: 'Baixar Todos os Episódios',
        isDownloadAll: true,
        action: () => handleOpenSeriesDownloadDialog(false)
      });
    }

    // 4.5. Baixar Franquia Completa (quando o filme pertence a uma franquia)
    if (!isSeries && franchiseInfo && franchiseInfo.movies?.length > 1 && onOpenFranchise) {
      const missingCount = Number(franchiseInfo.missingCount ?? franchiseInfo.totalCount ?? franchiseInfo.movies.length);
      list.push({
        id: 'download_franchise',
        icon: 'collections_bookmark',
        label: missingCount > 0
          ? `Baixar Franquia (${franchiseInfo.totalCount || franchiseInfo.movies.length})`
          : `Ver Franquia (${franchiseInfo.totalCount || franchiseInfo.movies.length})`,
        isDownloadAll: true,
        action: () => onOpenFranchise(franchiseInfo, relatedFranchises)
      });
    }

    // 5. Minha Lista (Favoritos)
    list.push({
      id: 'fav',
      icon: favorite ? 'check' : 'add',
      label: favorite ? 'Na Minha Lista' : 'Minha Lista',
      action: handleToggleFav
    });

    // 6. Tirar de Continuar Assistindo (quando estiver no histórico)
    if (isInHistory) {
      list.push({
        id: 'remove_history',
        icon: 'history_toggle_off',
        label: 'Tirar de Continuar',
        warning: true,
        action: handleRemoveHistory
      });
    }

    return list;
  }, [
    hasResume,
    resumePos,
    isLocal,
    hasPhysicalDiskPath,
    isDrive,
    isSeries,
    selectedEpisode,
    loading,
    streams,
    downloadSuccess,
    downloading,
    favorite,
    isInHistory,
    handlePlay,
    handleCastToTv,
    onCastToTv,
    handleDownload,
    handleOpenSeriesDownloadDialog,
    handleToggleFav,
    handleRemoveHistory,
    onDeleteLocal,
    onOpenFranchise,
    franchiseInfo,
    relatedFranchises,
    movie,
    details
  ]);

  const streamBaseIndex = actionButtons.length;

  // Vincula controlador de ações e teclado do controle remoto
  useEffect(() => {
    if (modalActionRef) {
      modalActionRef.current = {
        isSubDialogOpen: () => false,
        handleBack: () => false,
        handleSubNav: () => {},
        handleSubDir: () => {},
        handleSubEnter: () => {},
        getStreamBaseIndex: () => actionButtons.length,
        getItemsCount: () => actionButtons.length + (isLocal ? 0 : currentAvailableStreams.length),
        triggerAction: (idx) => {
          if (idx < actionButtons.length) {
            actionButtons[idx].action();
          } else {
            const streamIdx = idx - actionButtons.length;
            handleStreamSelect(streamIdx);
          }
        }
      };
    }
  }, [modalActionRef, actionButtons, currentAvailableStreams.length, isLocal, handleStreamSelect]);

  if (!movie) return null;

  // Temporadas disponíveis
  const seasons = Array.from(new Set(seriesMeta?.videos?.map(v => v.season).filter(s => s > 0) || [])).sort((a, b) => a - b);

  // Episódios da temporada selecionada
  const currentEpisodes = (seriesMeta?.videos || [])
    .filter(v => v.season === selectedSeason)
    .sort((a, b) => (a.episode || a.number || 0) - (b.episode || b.number || 0));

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
        className="tv-modal-container"
        onClick={e => e.stopPropagation()}
        initial={{ opacity: 0, scale: 0.94, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 15 }}
        transition={{ type: 'spring', damping: 28, stiffness: 350 }}
      >
        {/* Banner Superior da Tela de Detalhes */}
        <div
          className="tv-modal-hero"
          style={{ backgroundImage: `url(${backdrop})` }}
        >
          <button
            type="button"
            className="tv-details-back-btn"
            onClick={onClose}
            style={{
              position: 'absolute',
              top: '28px',
              left: '28px',
              zIndex: 10,
              background: 'rgba(0, 0, 0, 0.65)',
              border: '1px solid rgba(255, 255, 255, 0.2)',
              color: '#FFF',
              borderRadius: '50px',
              padding: '10px 20px',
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
            {poster && !posterFailed ? (
              <img
                src={poster}
                alt={title}
                className="tv-modal-poster"
                onError={() => setPosterFailed(true)}
              />
            ) : (
              <div className="tv-modal-poster" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(145deg, #1b1f2c, #0f1118)', gap: '8px', padding: '12px', textAlign: 'center' }}>
                <span className="material-icons" style={{ fontSize: '42px', color: 'rgba(255,255,255,0.3)' }}>movie</span>
                <span style={{ fontSize: '12px', color: 'rgba(255,255,255,0.65)', fontWeight: 600 }}>{title}</span>
              </div>
            )}

            <div className="tv-modal-meta-box">
              <h1 className="tv-modal-title">{title}</h1>

              <div className="tv-modal-pills">
                {details?.imdbRating && (
                  <span className="tv-badge-pill tv-badge-imdb">IMDb {details.imdbRating}</span>
                )}
                {details?.year && (
                  <span className="tv-badge-pill">{details.year}</span>
                )}
                {isSeries && (
                  <span className="tv-badge-pill" style={{ background: '#3b82f6', color: '#FFFFFF' }}>Série de TV</span>
                )}
                {isLocal && (
                  <span className="tv-badge-pill" style={{ background: isDrive ? '#3b82f6' : '#22c55e', color: isDrive ? '#FFFFFF' : '#000000', fontWeight: 800 }}>
                    {isDrive ? '☁ Google Drive' : '📁 Arquivo Local (D:\\Filmes)'}
                  </span>
                )}
              </div>

              {/* Barra de Progresso de Exibição Salva */}
              {hasResume && savedProgress && (
                <div style={{ margin: '10px 0 6px 0', maxWidth: '420px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#FAF9F5', marginBottom: '6px', fontWeight: 600 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <span className="material-icons" style={{ fontSize: '15px', color: 'var(--primary)' }}>history</span>
                      <span>Continuar de {formatTime(resumePos)}</span>
                    </span>
                    <span style={{ color: 'var(--text-muted)' }}>
                      {savedProgress.duration ? `Restam ${Math.max(1, Math.round((savedProgress.duration - resumePos) / 60))} min` : `${savedProgress.progress}%`}
                    </span>
                  </div>
                  <div style={{ width: '100%', height: '6px', background: 'rgba(255, 255, 255, 0.2)', borderRadius: '3px', overflow: 'hidden' }}>
                    <div style={{ width: `${Math.min(100, Math.max(0, savedProgress.progress || 0))}%`, height: '100%', background: 'var(--primary)', borderRadius: '3px' }} />
                  </div>
                </div>
              )}

              {/* Botões Principais de Ação */}
              <div className="tv-hero-actions">
                {actionButtons.map((btn, idx) => {
                  const isFocused = isZoneFocused && focusedIndex === idx;
                  let btnClass = 'tv-btn';
                  if (btn.primary) btnClass += ' tv-btn-primary';
                  else if (btn.isDownload) btnClass += ` tv-btn-download ${isLocal ? 'already-local' : ''}`;
                  else if (btn.isDownloadAll) btnClass += ' tv-btn-download-all';
                  else if (btn.warning) btnClass += ' tv-btn-warning';
                  else btnClass += ' tv-btn-secondary';

                  if (isFocused) btnClass += ' focused';

                  return (
                    <button
                      key={btn.id}
                      type="button"
                      className={btnClass}
                      onClick={btn.action}
                      title={btn.id === 'remove_history' ? 'Remover de Continuar Assistindo' : btn.label}
                    >
                      <span
                        className="material-icons"
                        style={btn.warning ? { color: '#EF4444', fontSize: '18px' } : undefined}
                      >
                        {btn.icon}
                      </span>
                      <span>{btn.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Notificação Toast dentro do Modal */}
              {toastMessage && (
                <div className="tv-modal-toast">
                  <span className="material-icons" style={{ fontSize: '18px', color: '#22c55e' }}>info</span>
                  <span>{toastMessage}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Corpo do Modal: Sinopse, Temporadas e Lista de Torrents */}
        <div className="tv-modal-body">
          <p className="tv-modal-synopsis">{synopsis}</p>

          {/* Seção de Franquia Associada (ex: Homem de Ferro, Os Vingadores, Harry Potter) */}
          {!isSeries && franchiseInfo && franchiseInfo.movies?.length > 1 && (
            <div className="tv-modal-franchise-box">
              <div className="tv-modal-franchise-header">
                <div>
                  <div className="tv-modal-franchise-title-row">
                    <span className="material-icons" style={{ fontSize: '20px', color: '#D97757' }}>
                      {franchiseInfo.icon || 'collections_bookmark'}
                    </span>
                    <h3>Franquia: {franchiseInfo.name}</h3>
                    <span className="tv-franchise-badge">{franchiseInfo.totalCount || franchiseInfo.movies.length} filmes</span>
                  </div>
                  <p className="tv-modal-franchise-sub">
                    {franchiseInfo.localCount > 0
                      ? `${franchiseInfo.localCount} de ${franchiseInfo.totalCount} já salvos • `
                      : ''}
                    {franchiseInfo.missingCount > 0
                      ? `${franchiseInfo.missingCount} disponível(is) para baixar a franquia completa`
                      : 'Todos os filmes desta franquia já estão salvos!'}
                  </p>
                </div>

                {onOpenFranchise && (
                  <button
                    type="button"
                    className="tv-btn tv-btn-download-all"
                    onClick={() => onOpenFranchise(franchiseInfo, relatedFranchises)}
                  >
                    <span className="material-icons" style={{ fontSize: '18px' }}>download_for_offline</span>
                    <span>
                      {franchiseInfo.missingCount > 0
                        ? `Baixar Franquia Completa (${franchiseInfo.missingCount})`
                        : 'Abrir Franquia Completa'}
                    </span>
                  </button>
                )}
              </div>

              <div className="tv-modal-franchise-strip">
                {franchiseInfo.movies.map((fMov, idx) => {
                  const currentImdb = String(details?.imdbId || movie?.imdbId || details?.id || movie?.id || '').toLowerCase();
                  const isCurrent = currentImdb && String(fMov.imdbId || fMov.id || '').toLowerCase() === currentImdb;
                  return (
                    <button
                      key={fMov.imdbId || fMov.id || idx}
                      type="button"
                      className={`tv-modal-franchise-item ${isCurrent ? 'current' : ''}`}
                      onClick={() => {
                        if (!isCurrent && onSwitchMovie) {
                          onSwitchMovie(fMov);
                        }
                      }}
                    >
                      <img src={fMov.poster} alt={fMov.title} className="tv-modal-franchise-thumb" loading="lazy" />
                      <div className="tv-modal-franchise-item-info">
                        <span className="tv-modal-franchise-item-num">#{idx + 1} • {fMov.year || ''}</span>
                        <span className="tv-modal-franchise-item-name">{fMov.title}</span>
                        <span className="tv-modal-franchise-item-status" style={{ color: fMov.isLocal ? '#4ade80' : fMov.isDownloading ? '#60a5fa' : '#A8A59C' }}>
                          {fMov.isLocal ? '✓ Salvo' : fMov.isDownloading ? `⬇ ${Math.round(fMov.downloadProgress || 0)}%` : 'Disponível'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Seção de Séries: Temporadas e Episódios */}
          {isSeries && (
            <div className="tv-series-episodes-section">
              <div className="tv-seasons-header-bar">
                <div className="tv-seasons-nav">
                  {seasons.map(sNum => (
                    <button
                      key={sNum}
                      type="button"
                      className={`tv-season-btn ${selectedSeason === sNum ? 'active' : ''}`}
                      onClick={() => handleSelectSeason(sNum)}
                    >
                      Temporada {sNum}
                    </button>
                  ))}
                </div>

                {!isLocal && (
                  <div className="tv-seasons-actions-right">
                    <button
                      type="button"
                      className="tv-btn tv-btn-season-action"
                      onClick={() => handleOpenSeriesDownloadDialog(true)}
                    >
                      <span className="material-icons">download</span>
                      <span>Baixar Temporada {selectedSeason} Completa</span>
                    </button>
                    <button
                      type="button"
                      className="tv-btn tv-btn-season-action"
                      onClick={() => handleOpenSeriesDownloadDialog(false)}
                    >
                      <span className="material-icons">library_add_check</span>
                      <span>Baixar Série Completa</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="tv-episodes-list">
                <h3 style={{ fontSize: '18px', fontWeight: 700, marginBottom: '8px' }}>
                  Episódios da Temporada {selectedSeason}:
                </h3>

                {currentEpisodes.map((ep, idx) => {
                  const isEpSelected = selectedEpisode?.id === ep.id || (selectedEpisode?.episode === (ep.episode || ep.number));
                  const epNum = ep.episode || ep.number || (idx + 1);
                  return (
                    <div
                      key={ep.id || idx}
                      className={`tv-episode-card ${isEpSelected ? 'selected' : ''}`}
                      onClick={() => handleSelectEpisode(ep)}
                    >
                      {ep.thumbnail && (
                        <img src={ep.thumbnail} alt={ep.name} className="tv-episode-thumb" />
                      )}
                      <div className="tv-episode-info">
                        <div className="tv-episode-num-title">
                          Episódio {epNum}: {ep.name || 'Episódio'}
                        </div>
                        {ep.overview && (
                          <div className="tv-episode-desc">{ep.overview}</div>
                        )}
                      </div>
                      <span className="material-icons" style={{ color: isEpSelected ? 'var(--primary)' : 'var(--text-subtle)' }}>
                        {isEpSelected ? 'play_circle_filled' : 'play_circle_outline'}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Opções de Transmissão do Episódio Selecionado */}
              {selectedEpisode && (
                <div className="tv-streams-section" style={{ marginTop: '20px' }}>
                  <h3 style={{ fontSize: '18px', fontWeight: 700, marginBottom: '8px' }}>
                    Opções para o Episódio {selectedEpisode.episode || selectedEpisode.number} ({selectedEpisode.name || 'Episódio'}):
                  </h3>

                  {loadingStreams && (
                    <div style={{ color: 'var(--text-muted)' }}>Buscando opções disponíveis para o episódio...</div>
                  )}

                  {!loadingStreams && episodeStreams.length === 0 && (
                    <div style={{ color: 'var(--text-subtle)' }}>Nenhum stream encontrado para este episódio no momento.</div>
                  )}

                  {episodeStreams.map((stream, idx) => {
                    const streamFocusIndex = streamBaseIndex + idx;
                    const isStreamFocused = isZoneFocused && focusedIndex === streamFocusIndex;
                    const parsed = parseStreamDetails(stream, idx);
                    const is4K = String(parsed.quality).includes('4K');
                    const isCam = String(parsed.quality).toLowerCase().includes('cam');
                    return (
                      <div
                        key={stream.infoHash || idx}
                        className={`tv-stream-item ${isStreamFocused ? 'focused' : ''} ${parsed.isRecommended ? 'recommended' : ''}`}
                        onClick={() => {
                          handleStreamSelect(idx);
                        }}
                      >
                        <div className="tv-stream-left">
                          <div className={`tv-stream-number-badge ${parsed.isRecommended ? 'top' : ''}`}>
                            {parsed.isRecommended ? (
                              <span className="material-icons" style={{ fontSize: '18px' }}>star</span>
                            ) : (
                              <span>#{parsed.optionNumber}</span>
                            )}
                          </div>
                        </div>

                        <div className="tv-stream-info">
                          <div className="tv-stream-main-row">
                            <span className="tv-stream-title-text">
                              Opção {parsed.optionNumber}: {parsed.quality} • {parsed.audio}
                            </span>
                            {parsed.isRecommended && (
                              <span className="tv-stream-recommended-pill">
                                ★ MAIS RÁPIDO
                              </span>
                            )}
                          </div>

                          <div className="tv-stream-filename-row">
                            <span className="tv-stream-release-tag">{parsed.releaseType}</span>
                            {parsed.cleanFilename && (
                              <span className="tv-stream-filename-text">{parsed.cleanFilename}</span>
                            )}
                            <span className="tv-stream-provider-tag">via {parsed.provider}</span>
                          </div>

                          <div className="tv-stream-pills-row">
                            <span className={`tv-stream-pill ${parsed.healthClass}`}>
                              <span className="material-icons" style={{ fontSize: '12px' }}>{parsed.healthIcon}</span>
                              <span>{parsed.healthLabel}</span>
                            </span>
                            <span className="tv-stream-pill tv-stream-pill-size">
                              <span className="material-icons" style={{ fontSize: '12px' }}>folder_zip</span>
                              <span>{parsed.size}</span>
                            </span>
                            <span className="tv-stream-pill tv-stream-pill-audio">
                              <span className="material-icons" style={{ fontSize: '12px' }}>volume_up</span>
                              <span>{parsed.audioChannels}</span>
                            </span>
                            <span className="tv-stream-pill tv-stream-pill-codec">
                              {parsed.videoCodec}
                            </span>
                          </div>
                        </div>

                        <div className="tv-stream-right">
                          <span className={`tv-stream-badge ${is4K ? 'q-4k' : isCam ? 'q-cam' : 'q-1080p'}`}>
                            {parsed.quality}
                          </span>
                          <div className="tv-stream-play-hint">
                            <span className="material-icons" style={{ fontSize: '16px' }}>play_arrow</span>
                            <span>Assistir</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Seção de Filmes: Opções de Transmissão */}
          {!isSeries && !isLocal && (
            <div className="tv-streams-section">
              <div className="tv-streams-section-title-bar">
                <h3 className="tv-streams-section-title">
                  <span className="material-icons" style={{ fontSize: '20px', color: 'var(--focus-border)' }}>tune</span>
                  <span>Opções de Transmissão e Qualidade</span>
                </h3>
                <span className="tv-streams-section-hint">
                  {streams.length > 0 ? `${streams.length} fontes disponíveis • Selecione para assistir ou baixar` : ''}
                </span>
              </div>

              {loading && streams.length === 0 && (
                <div style={{ color: 'var(--text-muted)', padding: '12px 0' }}>Buscando melhores opções de transmissão em português...</div>
              )}

              {!loading && streams.length === 0 && (
                <div style={{ color: 'var(--text-subtle)', padding: '12px 0' }}>Nenhuma fonte adicional encontrada no momento.</div>
              )}

              {streams.map((stream, idx) => {
                const streamFocusIndex = streamBaseIndex + idx;
                const isStreamFocused = isZoneFocused && focusedIndex === streamFocusIndex;
                const parsed = parseStreamDetails(stream, idx);
                const is4K = String(parsed.quality).includes('4K');
                const isCam = String(parsed.quality).toLowerCase().includes('cam');

                return (
                  <div
                    key={stream.infoHash || idx}
                    className={`tv-stream-item ${isStreamFocused ? 'focused' : ''} ${parsed.isRecommended ? 'recommended' : ''}`}
                    onClick={() => {
                      handleStreamSelect(idx);
                    }}
                  >
                    <div className="tv-stream-left">
                      <div className={`tv-stream-number-badge ${parsed.isRecommended ? 'top' : ''}`}>
                        {parsed.isRecommended ? (
                          <span className="material-icons" style={{ fontSize: '18px' }}>star</span>
                        ) : (
                          <span>#{parsed.optionNumber}</span>
                        )}
                      </div>
                    </div>

                    <div className="tv-stream-info">
                      <div className="tv-stream-main-row">
                        <span className="tv-stream-title-text">
                          Opção {parsed.optionNumber}: {parsed.quality} • {parsed.audio}
                        </span>
                        {parsed.isRecommended && (
                          <span className="tv-stream-recommended-pill">
                            ★ MAIS RÁPIDO
                          </span>
                        )}
                      </div>

                      <div className="tv-stream-filename-row">
                        <span className="tv-stream-release-tag">{parsed.releaseType}</span>
                        {parsed.cleanFilename && (
                          <span className="tv-stream-filename-text">{parsed.cleanFilename}</span>
                        )}
                        <span className="tv-stream-provider-tag">via {parsed.provider}</span>
                      </div>

                      <div className="tv-stream-pills-row">
                        <span className={`tv-stream-pill ${parsed.healthClass}`}>
                          <span className="material-icons" style={{ fontSize: '12px' }}>{parsed.healthIcon}</span>
                          <span>{parsed.healthLabel}</span>
                        </span>
                        <span className="tv-stream-pill tv-stream-pill-size">
                          <span className="material-icons" style={{ fontSize: '12px' }}>folder_zip</span>
                          <span>{parsed.size}</span>
                        </span>
                        <span className="tv-stream-pill tv-stream-pill-audio">
                          <span className="material-icons" style={{ fontSize: '12px' }}>volume_up</span>
                          <span>{parsed.audioChannels}</span>
                        </span>
                        <span className="tv-stream-pill tv-stream-pill-codec">
                          {parsed.videoCodec}
                        </span>
                      </div>
                    </div>

                    <div className="tv-stream-right">
                      <span className={`tv-stream-badge ${is4K ? 'q-4k' : isCam ? 'q-cam' : 'q-1080p'}`}>
                        {parsed.quality}
                      </span>
                      <div className="tv-stream-play-hint">
                        <span className="material-icons" style={{ fontSize: '16px' }}>play_arrow</span>
                        <span>Assistir</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </motion.div>

    </motion.div>
  );
}
export default MovieDetailsModal;