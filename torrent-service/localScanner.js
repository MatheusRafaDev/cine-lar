import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import https from 'https';
import http from 'http';
import { spawn, execFileSync } from 'child_process';
import { upsertMovie, getDb, translateGenres, getLocalMediaByPath, upsertLocalMedia, pruneDeletedLocalMedia, deleteLocalMediaRecord, syncLocalMoviesInDb } from './db.js';
import { detectFranchise, detectSeries } from './organizer.js';
import { fetchPtBrMetadata, searchPtBrMovie } from './tmdbHelper.js';

// Localizar ffmpeg e ffprobe para suporte a reprodução e detecção precisa de metadados
function resolveBinary(candidates) {
    for (const p of candidates) {
        if (!p) continue;
        const isBareCommand = !p.includes('\\') && !p.includes('/');
        if (isBareCommand) {
            try {
                execFileSync(p, ['-version'], { timeout: 1500, stdio: 'ignore' });
                return p;
            } catch {
                continue;
            }
        }
        if (fs.existsSync(p)) {
            return p;
        }
    }
    return null;
}

const FFMPEG_CANDIDATES = [
    process.env.FFMPEG_PATH,
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
    path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', 'ffmpeg.exe'),
    'C:\\Program Files\\Jellyfin\\Server\\ffmpeg.exe',
    'ffmpeg'
];

const RESOLVED_FFMPEG = resolveBinary(FFMPEG_CANDIDATES);

const FFPROBE_CANDIDATES = [
    process.env.FFPROBE_PATH,
    'C:\\ffmpeg\\bin\\ffprobe.exe',
    path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', 'ffprobe.exe'),
    'C:\\Program Files\\Jellyfin\\Server\\ffprobe.exe',
    'ffprobe'
];

const RESOLVED_FFPROBE = resolveBinary(FFPROBE_CANDIDATES);

const mediaInfoCache = new Map();

export function getMediaInfo(filePath) {
    if (mediaInfoCache.has(filePath)) {
        return mediaInfoCache.get(filePath);
    }
    const defaultInfo = {
        duration: 0,
        videoCodec: '',
        audioCodec: '',
        width: 0,
        height: 0,
        quality: '1080p Full HD',
        isDirectPlayable: filePath.toLowerCase().endsWith('.mp4')
    };
    if (!RESOLVED_FFPROBE || !fs.existsSync(filePath)) return defaultInfo;

    try {
        const stdout = execFileSync(RESOLVED_FFPROBE, [
            '-v', 'error',
            '-show_entries', 'stream=index,codec_name,codec_type,width,height',
            '-show_entries', 'format=duration',
            '-of', 'json',
            filePath
        ], { timeout: 4000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

        const data = JSON.parse(stdout);
        const dur = parseFloat(data.format?.duration);
        const duration = (!isNaN(dur) && dur > 0) ? Math.round(dur) : 0;

        const vStream = (data.streams || []).find(s => s.codec_type === 'video');
        const aStream = (data.streams || []).find(s => s.codec_type === 'audio');

        const videoCodec = (vStream?.codec_name || '').toLowerCase();
        const audioCodec = (aStream?.codec_name || '').toLowerCase();
        const width = parseInt(vStream?.width, 10) || 0;
        const height = parseInt(vStream?.height, 10) || 0;

        let quality = '1080p Full HD';
        if (height >= 2160 || width >= 3840) quality = '4K UHD';
        else if (height >= 1080 || width >= 1920) quality = '1080p Full HD';
        else if (height >= 720 || width >= 1280) quality = '720p HD';
        else if (height > 0 && height < 720) quality = '480p SD';

        const isMp4 = filePath.toLowerCase().endsWith('.mp4');
        const isH264 = videoCodec === 'h264' || videoCodec === 'avc1';
        const isAac = audioCodec === 'aac' || audioCodec === 'mp4a';

        // Arquivo direto sem transcode apenas se for container MP4 com vídeo H264 e áudio AAC
        const isDirectPlayable = isMp4 && isH264 && isAac;

        const info = { duration, videoCodec, audioCodec, width, height, quality, isDirectPlayable };
        mediaInfoCache.set(filePath, info);
        return info;
    } catch {
        return defaultInfo;
    }
}

export function getVideoDuration(filePath) {
    return getMediaInfo(filePath).duration;
}

const localCachesByPath = new Map();
const inFlightScansByPath = new Map();

function fetchJson(url) {
    return new Promise((resolve, reject) => {
        const client = url.startsWith('https') ? https : http;
        const req = client.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 MatheusFlix/2.0' } }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                return fetchJson(res.headers.location).then(resolve).catch(reject);
            }
            if (res.statusCode !== 200) {
                return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
            }
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    resolve(JSON.parse(data));
                } catch (e) {
                    reject(e);
                }
            });
        });
        req.on('error', reject);
        req.setTimeout(8000, () => {
            req.destroy();
            reject(new Error(`Timeout fetching ${url}`));
        });
    });
}

export function cleanMovieName(raw) {
    const yearMatch = raw.match(/(?:^|[^0-9])(19\d\d|20\d\d)\b/);
    const year = yearMatch ? parseInt(yearMatch[1], 10) : null;

    let name = raw.replace(/\.(mkv|mp4|avi|ts|mov)$/i, '');
    name = name.replace(/\(?www\.[^\)\s]+\)?/gi, ' ');
    name = name.replace(/\b[a-z0-9\-]+\.(com|net|org|tv|me)(\.br)?\b/gi, ' ');
    name = name.replace(/\b(thepiratefilmes|bludv|wolverdonfilmes|totti9|andretpf|comandotorrents|cinecombo)\b/gi, '');
    name = name.replace(/\[ACESSE\.\.\.[^\]]+\]/gi, '');
    name = name.replace(/\((19\d\d|20\d\d)\)/g, '');
    name = name.replace(/([a-zA-ZÀ-ÿ])(19\d\d|20\d\d)\b.*/, '$1');
    name = name.replace(/\b(19\d\d|20\d\d)\b.*/, '');
    name = name.replace(/(\.|\_)/g, ' ');
    name = name.replace(/\[[^\]]+\]/g, ' ');
    name = name.replace(/\b(1080p|720p|2160p|4k|bluray|bdrip|brrip|dvdrip|web-dl|webrip|web|hdtv|dual|dualaudio|dublado|legendado|nacional|ac3|eac3|aac|x264|x265|hevc|h264|imax|open matte|fullhd|ch|edition|proper|remux|dts-hd|ma|5\.1|7\.1)\b.*/i, '');
    name = name.replace(/[\(\)\[\]\-]/g, ' ');
    // Remove trailing "1" if like "Carros 1", "Toy Story 1"
    name = name.replace(/\b([A-Za-z]+)\s+1\b/i, '$1');
    name = name.replace(/\s+/g, ' ').trim();

    return { title: name, year };
}

export function formatBytes(bytes) {
    if (!bytes || isNaN(bytes) || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function collectLocalVideos(dir, maxDepth = 4, currentDepth = 0, downloadingPaths = []) {
    let items = [];
    if (currentDepth > maxDepth || !fs.existsSync(dir)) return items;
    const resolvedDir = path.resolve(dir).toLowerCase();

    // Se este subdiretório específico for de um download ativo ainda em andamento, não lista na pasta local
    if (currentDepth > 0 && downloadingPaths && downloadingPaths.length > 0) {
        if (downloadingPaths.some(dp => dp && (resolvedDir === dp || resolvedDir.startsWith(dp + path.sep)))) {
            return items;
        }
    }

    try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        const videoFiles = entries.filter(e => e.isFile() && !e.name.startsWith('.') && /\.(mp4|mkv|avi|webm|ts)$/i.test(e.name));
        const srtFiles = entries.filter(e => e.isFile() && !e.name.startsWith('.') && /\.(srt|vtt)$/i.test(e.name));

        // 1. Processa vídeos encontrados no diretório atual
        if (videoFiles.length > 0) {
            for (const vf of videoFiles) {
                // Ignora amostras, trailers, teasers e extras
                if (/\b(sample|trailer|teaser|featurette)\b/i.test(vf.name)) {
                    continue;
                }
                const fullVideo = path.join(dir, vf.name);
                const resolvedVideo = path.resolve(fullVideo).toLowerCase();
                if (downloadingPaths && downloadingPaths.some(dp => resolvedVideo.startsWith(dp))) {
                    continue;
                }
                const base = vf.name.replace(/\.[^.]+$/, '');
                const srt = srtFiles.find(s => s.name.startsWith(base)) || srtFiles[0];
                let stat = null;
                try {
                    stat = fs.statSync(fullVideo);
                } catch {}
                // Arquivos menores que 120MB não são filmes completos (a menos que seja episódio de série s01e01)
                if (!stat || (stat.size < 120 * 1024 * 1024 && !/s\d+e\d+/i.test(vf.name))) {
                    continue;
                }
                let folderName = path.basename(dir);
                const parentDir = path.basename(path.dirname(dir));
                const isGenericFolder = /^(filmes|matheusflix|cinelar|downloads|videos|movies|depois do filme|bonus|bônus|extras|curtas)$/i.test(folderName) ||
                    /\b(trilogia|colecao|coleção|collection|saga|pack)\b/i.test(folderName);
                if (isGenericFolder || currentDepth === 0 || videoFiles.length > 1) {
                    folderName = vf.name.replace(/\.[^.]+$/, '');
                } else if (/^(temporada|season|s\d+)/i.test(folderName) && parentDir && !/^(series|filmes|matheusflix|cinelar)$/i.test(parentDir)) {
                    folderName = `${parentDir} ${folderName}`;
                }
                items.push({
                    videoFile: fullVideo,
                    srtFile: srt ? path.join(dir, srt.name) : null,
                    folderName,
                    fileName: vf.name,
                    stat
                });
            }
        }

        // 2. Sempre pesquisa subdiretórios recursivamente até o limite de profundidade (ignorando pastas de extras, bonus, amostras e lixeiras)
        const isExcludedFolder = (folderName) => {
            return /^(depois do filme|bonus|bônus|extras|featurettes|sample|samples|curtas|cortos|behind the scenes|featurette)$/i.test(folderName);
        };
        const subDirs = entries.filter(e => {
            if (!e.isDirectory() && !e.isSymbolicLink()) return false;
            if (e.name.startsWith('.') || e.name.startsWith('$')) return false;
            if (isExcludedFolder(e.name)) return false;
            return true;
        });
        for (const sd of subDirs) {
            const fullSub = path.join(dir, sd.name);
            let exists = false;
            try { exists = fs.existsSync(fullSub); } catch {}
            if (!exists) continue; // ignora junctions/symlinks quebrados
            const resolvedSub = path.resolve(fullSub).toLowerCase();
            if (downloadingPaths && downloadingPaths.some(dp => resolvedSub.startsWith(dp))) {
                continue;
            }
            items = items.concat(collectLocalVideos(fullSub, maxDepth, currentDepth + 1, downloadingPaths));
        }
    } catch (e) {}
    return items;
}

export async function getLocalLibrary(savePath = 'D:\\filmes', force = false, downloadingPaths = []) {
    const normPath = path.resolve(savePath).toLowerCase();
    const now = Date.now();
    const cachedEntry = localCachesByPath.get(normPath);
    if (!force && cachedEntry && (now - cachedEntry.lastScanTime < 60000)) {
        return cachedEntry.cache;
    }

    if (!force && inFlightScansByPath.has(normPath)) {
        return inFlightScansByPath.get(normPath);
    }

    const scanPromise = (async () => {
        try {
            if (!fs.existsSync(savePath)) {
                localCachesByPath.set(normPath, { cache: [], lastScanTime: Date.now() });
                return [];
            }

            const db = getDb();
            let results = [];
            const usedIds = new Set();
            const makeUniqueId = (baseId, fallbackPath) => {
                let candidate = baseId || `local_${encodeURIComponent(fallbackPath)}`;
                if (usedIds.has(candidate)) {
                    candidate = `${candidate}_${usedIds.size}`;
                }
                usedIds.add(candidate);
                return candidate;
            };
            const collected = collectLocalVideos(savePath, 4, 0, downloadingPaths);

            for (const item of collected) {
                const { videoFile, srtFile, stat, folderName, fileName } = item;
                const rawName = folderName || fileName;
                const { title: cleanName, year: detectedYear } = cleanMovieName(rawName);
                if (cleanName.length < 2) continue;

                // 0. VERIFICAÇÃO ULTRA-RÁPIDA EM SQLite: Se o arquivo já foi indexado, não mudou e JÁ TEM CAPA (poster), carrega instantaneamente
                try {
                    const cached = getLocalMediaByPath(videoFile);
                    const normStr = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
                    const isStaleGenericCache = cached && normStr(cached.clean_name) !== normStr(cleanName);
                    if (cached && cached.poster && !isStaleGenericCache && cached.file_size === stat.size && Math.abs(cached.mtime_ms - stat.mtimeMs) < 1000) {
                        const baseId = cached.imdb_id || `local_${encodeURIComponent(cached.clean_name || cached.title)}`;
                        results.push({
                            id: makeUniqueId(baseId, cached.file_path),
                            imdbId: cached.imdb_id || '',
                            title: cached.title,
                            originalTitle: cached.original_title || cached.title,
                            cleanName: cached.clean_name || cleanName,
                            rawName,
                            year: cached.year || detectedYear || '',
                            poster: cached.poster || '',
                            backdrop: cached.backdrop || cached.poster || '',
                            description: cached.description || 'Filme salvo na sua pasta local.',
                            genres: cached.genres || 'Cinema',
                            rating: cached.rating ? Number(cached.rating).toFixed(1) : '8.0',
                            quality: cached.quality || '1080p',
                            format: cached.format || 'MP4',
                            sizeBytes: cached.file_size,
                            sizeFormatted: formatBytes(cached.file_size),
                            duration: cached.duration || 0,
                            videoCodec: cached.video_codec || '',
                            audioCodec: cached.audio_codec || '',
                            isDirectPlayable: Boolean(cached.is_direct_playable),
                            filePath: cached.file_path,
                            videoPath: cached.file_path,
                            srtPath: cached.srt_path || srtFile || null,
                            streamUrl: `/api/local/stream?file=${encodeURIComponent(cached.file_path)}`,
                            hasSubtitle: Boolean(cached.has_subtitle || srtFile),
                            isLocal: true,
                            folderName,
                            franchise: cached.franchise || null,
                            franchiseIcon: cached.franchise_icon || null,
                            isSeries: Boolean(cached.is_series),
                            seriesName: cached.series_name || null,
                            season: cached.season || null,
                            episode: cached.episode || null
                        });
                        continue;
                    }
                } catch (_) {}

                let movieData = null;

                // 1. OTIMIZACAO: Verificar se já temos metadados pelo nome limpo no banco
                try {
                    const row = db.prepare(`
                        SELECT * FROM movies 
                        WHERE title = ? COLLATE NOCASE OR original_title = ? COLLATE NOCASE
                        LIMIT 1
                    `).get(cleanName, cleanName);

                    if (row && row.imdb_id) {
                        movieData = {
                            imdb_id: row.imdb_id,
                            title: row.title || cleanName,
                            original_title: row.original_title || cleanName,
                            year: row.year || detectedYear,
                            genres: row.genres ? row.genres.split(', ') : [],
                            rating: row.rating || 8.0,
                            poster: row.poster || '',
                            backdrop: row.backdrop || row.poster || '',
                            description: row.description || 'Filme salvo na sua biblioteca local.'
                        };
                    }
                } catch (_) {}

                // 2. Se nao encontrou no banco local, busca na internet via Cinemeta
                if (!movieData) {
                    const seriesCheck = detectSeries(`${folderName} ${fileName}`);
                    const cinemetaType = seriesCheck.isSeries ? 'series' : 'movie';
                    const searchTitle = seriesCheck.isSeries ? (seriesCheck.seriesName || cleanName) : cleanName;

                    try {
                        let searchRes = await fetchJson(`https://v3-cinemeta.strem.io/catalog/${cinemetaType}/top/search=${encodeURIComponent(searchTitle)}.json`);
                        if ((!searchRes?.metas || searchRes.metas.length === 0) && cinemetaType === 'series') {
                            searchRes = await fetchJson(`https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodeURIComponent(cleanName)}.json`);
                        }
                        if (searchRes?.metas && searchRes.metas.length > 0) {
                            let match = searchRes.metas[0];
                            if (detectedYear) {
                                const yearMatch = searchRes.metas.find(m => {
                                    const mYear = parseInt(m.releaseInfo || m.year, 10);
                                    return mYear === detectedYear || Math.abs(mYear - detectedYear) <= 1;
                                });
                                if (yearMatch) {
                                    match = yearMatch;
                                } else if (match) {
                                    const mYear = parseInt(match.releaseInfo || match.year, 10);
                                    if (mYear && Math.abs(mYear - detectedYear) > 1) {
                                        // Descarta se o ano for discrepante para evitar atribuir filmes de anos totalmente diferentes
                                        match = null;
                                    }
                                }
                            }

                            // Validação de similaridade entre o arquivo e o retorno do Cinemeta (evita falsos positivos em arquivos avulsos)
                            const normWords = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\s]/g, '').split(/\s+/).filter(w => w.length >= 3);
                            const qWords = normWords(searchTitle);
                            const mWords = normWords((match?.name || '') + ' ' + (match?.title || ''));
                            const hasCommon = qWords.some(w => mWords.includes(w));
                            if (!hasCommon) {
                                match = null;
                            }

                            if (match) {
                                let titleBr = '';
                                let descBr = '';
                                if (match.imdb_id) {
                                    try {
                                        const existingRow = db.prepare('SELECT title, description FROM movies WHERE imdb_id = ?').get(match.imdb_id);
                                        if (existingRow && existingRow.title) {
                                            titleBr = existingRow.title;
                                            descBr = existingRow.description;
                                        }
                                    } catch (e) {}
                                }
                                if (!titleBr && match.imdb_id) {
                                    try {
                                        const tmdb = await fetchPtBrMetadata(match.imdb_id);
                                        if (tmdb?.titleBr) {
                                            titleBr = tmdb.titleBr;
                                            descBr = tmdb.overviewBr;
                                        }
                                    } catch (e) {}
                                }

                                const finalTitle = titleBr || cleanName || match.name;
                                match.title = finalTitle;
                                match.original_title = match.name;
                                match.is_local = 1;
                                if (descBr) match.description = descBr;
                                upsertMovie(match);

                                movieData = {
                                    imdb_id: match.imdb_id,
                                    title: finalTitle,
                                    original_title: match.name,
                                    year: parseInt(match.releaseInfo || match.year, 10) || detectedYear,
                                    genres: translateGenres(match.genres),
                                    rating: parseFloat(match.imdbRating) || 8.0,
                                    poster: match.poster || '',
                                    backdrop: match.background || match.backdrop || '',
                                    description: descBr || match.description || 'Filme salvo na sua biblioteca local.'
                                };
                            }
                        }
                    } catch (err) {}
                }

        // Fallback to SQLite DB if Cinemeta search failed or was rate-limited
        if (!movieData) {
            try {
                const row = db.prepare(`
                    SELECT * FROM movies 
                    WHERE (title LIKE ? OR original_title LIKE ?) 
                    LIMIT 1
                `).get(`%${cleanName}%`, `%${cleanName}%`);

                if (row) {
                    movieData = {
                        imdb_id: row.imdb_id,
                        title: row.title || cleanName,
                        original_title: row.original_title || row.title,
                        year: row.year || detectedYear,
                        genres: row.genres,
                        rating: row.rating,
                        poster: row.poster,
                        backdrop: row.backdrop,
                        description: row.description
                    };
                }
            } catch (e) {}
        }

        // Fallback 2: Busca automática de capa e metadados no TMDB / Cinemeta / iTunes (mesmo se movieData veio sem poster!)
        if (!movieData || !movieData.poster) {
            try {
                const tmdbSearch = await searchPtBrMovie(cleanName, detectedYear);
                if (tmdbSearch) {
                    movieData = {
                        imdb_id: movieData?.imdb_id || tmdbSearch.imdbId || null,
                        title: tmdbSearch.titleBr || movieData?.title || cleanName,
                        original_title: tmdbSearch.originalTitle || movieData?.original_title || cleanName,
                        year: tmdbSearch.year || movieData?.year || detectedYear,
                        genres: movieData?.genres || 'Cinema',
                        rating: tmdbSearch.rating || movieData?.rating || 8.0,
                        poster: tmdbSearch.poster || movieData?.poster || '',
                        backdrop: tmdbSearch.backdrop || movieData?.backdrop || tmdbSearch.poster || '',
                        description: tmdbSearch.overviewBr || movieData?.description || 'Filme salvo na sua pasta local.'
                    };
                }
            } catch (e) {}
        }

        // Detecção precisa de resolução a partir do mediaInfo / ffprobe
        const mediaInfo = getMediaInfo(videoFile);
        let quality = mediaInfo.quality || '1080p Full HD';
        if (!mediaInfo.width) {
            if (/2160p|4k/i.test(rawName)) quality = '4K UHD';
            else if (/720p/i.test(rawName)) quality = '720p HD';
            else if (/bluray|bdrip/i.test(rawName)) quality = '1080p BluRay';
            else if (/web-dl|webrip/i.test(rawName)) quality = '1080p Full HD';
        }

        const ext = path.extname(videoFile).replace('.', '').toUpperCase();

        const fullRaw = `${cleanName} ${rawName} ${folderName}`;
        // Se o vídeo estiver dentro de ...\Franquias\<Nome da Franquia>\<Filme>\..., preserva o nome exato da pasta da franquia
        let folderFranchise = null;
        try {
            const pathSegments = path.resolve(videoFile).split(path.sep);
            const franqIdx = pathSegments.findIndex(seg => seg.toLowerCase() === 'franquias');
            if (franqIdx !== -1 && pathSegments[franqIdx + 1] && pathSegments[franqIdx + 1] !== path.basename(videoFile)) {
                const fName = pathSegments[franqIdx + 1].trim();
                const detected = detectFranchise(fName);
                folderFranchise = { name: fName, icon: detected?.icon || 'collections_bookmark' };
            }
        } catch (_) {}
        const franchise = folderFranchise || detectFranchise(fullRaw);
        const seriesInfo = detectSeries(fullRaw);

        const vidDuration = Math.round(getVideoDuration(videoFile));

        try {
            upsertLocalMedia({
                    filePath: videoFile,
                    fileName,
                    fileSize: stat.size,
                    mtimeMs: stat.mtimeMs,
                    cleanName,
                    imdbId: movieData?.imdb_id || '',
                    title: movieData?.title || cleanName,
                    originalTitle: movieData?.original_title || cleanName,
                    year: movieData?.year || detectedYear || null,
                    poster: movieData?.poster || '',
                    backdrop: movieData?.backdrop || '',
                    description: movieData?.description || 'Filme salvo na sua pasta local.',
                    genres: Array.isArray(movieData?.genres) ? movieData.genres.join(', ') : (movieData?.genres || 'Cinema'),
                    rating: movieData?.rating || 8.0,
                    quality,
                    format: ext,
                    duration: vidDuration,
                    videoCodec: mediaInfo.videoCodec || '',
                    audioCodec: mediaInfo.audioCodec || '',
                    isDirectPlayable: Boolean(mediaInfo.isDirectPlayable),
                    hasSubtitle: Boolean(srtFile),
                    srtPath: srtFile || '',
                    franchise: franchise ? franchise.name : null,
                    franchiseIcon: franchise ? franchise.icon : null,
                    isSeries: seriesInfo.isSeries,
                    seriesName: seriesInfo.isSeries ? seriesInfo.seriesName : null,
                    season: seriesInfo.isSeries ? seriesInfo.season : null,
                    episode: seriesInfo.isSeries ? seriesInfo.episode : null
                });
            } catch (_) {}

            const baseId = movieData?.imdb_id || `local_${encodeURIComponent(cleanName)}`;
            results.push({
                id: makeUniqueId(baseId, videoFile),
                imdbId: movieData?.imdb_id || '',
                title: movieData?.title || cleanName,
                originalTitle: movieData?.original_title || cleanName,
                cleanName,
                rawName,
                year: movieData?.year || detectedYear || '',
                poster: movieData?.poster || '',
                backdrop: movieData?.backdrop || '',
                description: movieData?.description || 'Filme salvo na sua pasta local.',
                genres: movieData?.genres || 'Cinema',
                rating: movieData?.rating ? Number(movieData.rating).toFixed(1) : '8.0',
                quality,
                format: ext,
                sizeBytes: stat.size,
                sizeFormatted: formatBytes(stat.size),
                duration: vidDuration,
                filePath: videoFile,
                videoPath: videoFile,
                srtPath: srtFile,
                streamUrl: `/api/local/stream?file=${encodeURIComponent(videoFile)}`,
                hasSubtitle: !!srtFile,
                isLocal: true,
                folderName,
                franchise: franchise ? franchise.name : null,
                franchiseIcon: franchise ? franchise.icon : null,
                isSeries: seriesInfo.isSeries,
                seriesName: seriesInfo.isSeries ? seriesInfo.seriesName : null,
                season: seriesInfo.isSeries ? seriesInfo.season : null,
                episode: seriesInfo.isSeries ? seriesInfo.episode : null
            });
        }

        try {
            pruneDeletedLocalMedia(collected.map(c => c.videoFile), savePath);
        } catch (_) {}

            // Garante que apenas arquivos que realmente existem no disco físico sejam retornados
            results = results.filter(m => m.filePath && fs.existsSync(m.filePath));

            try {
                syncLocalMoviesInDb(results);
            } catch (_) {}

            // Sort alphabetically by title
            results.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));

            localCachesByPath.set(normPath, { cache: results, lastScanTime: Date.now() });
            return results;
        } finally {
            inFlightScansByPath.delete(normPath);
        }
    })();

    inFlightScansByPath.set(normPath, scanPromise);
    return scanPromise;
}

export function streamLocalVideo(filePath, req, res) {
    let targetFile = filePath;
    if (!fs.existsSync(targetFile)) {
        // Tenta encontrar caso o arquivo esteja em Cinelar, MatheusFlix ou direto no disco
        const baseName = path.basename(targetFile);
        const dirName = path.basename(path.dirname(targetFile));
        const candidates = [
            path.join('G:\\Meu Drive\\cinelar', dirName, baseName),
            path.join('G:\\Meu Drive\\cinelar', baseName),
            path.join('G:\\Meu Drive\\cinelar\\Series', dirName, baseName),
            path.join('D:\\filmes', 'Cinelar', dirName, baseName),
            path.join('D:\\filmes', 'Cinelar', baseName),
            path.join('D:\\filmes', 'MatheusFlix', dirName, baseName),
            path.join('D:\\filmes', dirName, baseName),
            path.join('D:\\filmes', 'MatheusFlix', baseName),
            path.join('D:\\filmes', baseName),
            path.join('D:\\Cinelar', dirName, baseName),
            path.join('D:\\Cinelar', baseName),
            path.join('D:\\MatheusFlix', dirName, baseName),
            path.join('D:\\MatheusFlix', baseName)
        ];
        const found = candidates.find(c => fs.existsSync(c));
        if (found) {
            targetFile = found;
        } else {
            console.warn(`[LocalStream] Arquivo não encontrado: "${filePath}"`);
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Local file not found' }));
            return;
        }
    }

    const stat = fs.statSync(targetFile);
    const total = stat.size;
    const mediaInfo = getMediaInfo(targetFile);
    const duration = mediaInfo.duration;

    const urlObj = new URL(req.url, 'http://localhost:8085');
    const isTranscode = urlObj.searchParams.get('transcode') === '1';
    const isDirect = urlObj.searchParams.get('direct') === '1' || urlObj.searchParams.get('raw') === '1';
    const startTimeParam = parseFloat(urlObj.searchParams.get('startTime') || urlObj.searchParams.get('t') || 0);

    const isMkvOrNonMp4 = /\.(mkv|avi|ts|mov|wmv|vob|flv)$/i.test(targetFile);
    // Tizen/Chromium HTML5 <video> exige container MP4 (enableMkvProgressive = false):
    // sempre remuxa MKV/AVI/TS ou audio AC3/EAC3 em tempo real com -c:v copy (zero perda de qualidade e <1% CPU),
    // exceto quando ?direct=1 (ex.: Smart TVs DLNA que reproduzem MKV nativamente com Range/Duration completos).
    const needsFfmpegRemux = Boolean(!isDirect && RESOLVED_FFMPEG && (isMkvOrNonMp4 || isTranscode || !mediaInfo.isDirectPlayable || startTimeParam > 0));

    let directContentType = 'video/mp4';
    if (targetFile.toLowerCase().endsWith('.webm')) directContentType = 'video/webm';
    else if (targetFile.toLowerCase().endsWith('.mkv')) directContentType = isDirect ? 'video/x-matroska' : 'video/mp4';
    else if (targetFile.toLowerCase().endsWith('.avi')) directContentType = 'video/x-msvideo';

    // Trata requisições HEAD (verificação de mime/range pelo navegador ou Smart TV DLNA)
    if (req.method === 'HEAD') {
        res.writeHead(200, {
            'Content-Type': needsFfmpegRemux ? 'video/mp4' : directContentType,
            'Accept-Ranges': needsFfmpegRemux ? 'none' : 'bytes',
            'Content-Length': total,
            'transferMode.dlna.org': 'Streaming',
            'contentFeatures.dlna.org': 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000',
            'X-Media-Duration': String(duration),
            'X-Stream-Mode': needsFfmpegRemux ? 'remux' : 'direct',
            'X-FFmpeg-Available': RESOLVED_FFMPEG ? '1' : '0',
            'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, X-Media-Duration, X-Stream-Mode, X-FFmpeg-Available'
        });
        res.end();
        return;
    }

    if (needsFfmpegRemux) {
        console.log(`[LocalStream] Remuxando vídeo com FFmpeg "${path.basename(targetFile)}" (start: ${startTimeParam}s, video: ${mediaInfo.videoCodec || 'h264'}, audio: ${mediaInfo.audioCodec || 'aac'})`);

        const args = [
            '-hide_banner',
            '-loglevel', 'error',
            '-fflags', '+genpts+discardcorrupt'
        ];

        if (startTimeParam > 0) {
            args.push('-ss', String(startTimeParam));
        }

        const isH264 = mediaInfo.videoCodec === 'h264' || mediaInfo.videoCodec === 'avc1';
        const isHevc = mediaInfo.videoCodec === 'hevc' || mediaInfo.videoCodec === 'h265';
        const isAac = mediaInfo.audioCodec === 'aac' || mediaInfo.audioCodec === 'mp4a';

        // Cópia direta do vídeo preservando 100% da qualidade original se for H.264 ou HEVC
        const canCopyVideo = isH264 || isHevc;
        const vArgs = canCopyVideo
            ? ['-c:v', 'copy', ...(isHevc ? ['-tag:v', 'hvc1'] : [])]
            : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-maxrate', '12M', '-bufsize', '24M'];

        const aArgs = isAac
            ? ['-c:a', 'copy']
            : ['-c:a', 'aac', '-b:a', '256k', '-ac', '2'];

        args.push(
            '-i', targetFile,
            ...vArgs,
            ...aArgs,
            '-sn',
            '-avoid_negative_ts', 'make_zero',
            '-f', 'mp4',
            '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
            'pipe:1'
        );

        const ffmpegProc = spawn(RESOLVED_FFMPEG, args, { stdio: ['ignore', 'pipe', 'ignore'] });

        res.writeHead(200, {
            'Content-Type': 'video/mp4',
            'Accept-Ranges': 'none',
            'Cache-Control': 'no-cache, no-store',
            'X-Media-Duration': String(duration),
            'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, X-Media-Duration'
        });

        ffmpegProc.stdout.pipe(res);

        req.on('close', () => {
            try {
                ffmpegProc.kill('SIGKILL');
            } catch (e) {
                // Ignore kill errors
            }
        });

        ffmpegProc.on('error', (err) => {
            console.error('[LocalStream] FFmpeg remux error:', err.message);
            if (!res.headersSent) res.writeHead(500);
            res.end();
        });
        return;
    }

    // Direct HTTP Range streaming (para MP4 nativo e MKV na TV DLNA)
    const contentType = directContentType;

    const range = req.headers.range;

    if (!range) {
        res.writeHead(200, {
            'Content-Length': total,
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
            'transferMode.dlna.org': 'Streaming',
            'contentFeatures.dlna.org': 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000',
            'X-Media-Duration': String(duration),
            'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, X-Media-Duration'
        });
        const stream = fs.createReadStream(targetFile);
        stream.pipe(res);
        req.on('close', () => {
            if (stream && typeof stream.destroy === 'function') stream.destroy();
        });
        stream.on('error', (err) => {
            console.error('[LocalStream] Direct stream error:', err.message);
            if (!res.headersSent) res.writeHead(500);
            res.end();
        });
    } else {
        const matches = range.match(/bytes=(\d*)-(\d*)/);
        if (!matches) {
            res.writeHead(416, {
                'Content-Range': `bytes */${total}`,
                'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, X-Media-Duration'
            });
            res.end();
            return;
        }

        let start;
        let end;

        if (matches[1] === '') {
            // Suffix range: bytes=-500 (últimos 500 bytes)
            const suffix = parseInt(matches[2], 10);
            start = Math.max(0, total - suffix);
            end = total - 1;
        } else if (matches[2] === '') {
            // Range aberto: bytes=500- (do byte 500 até o final)
            start = parseInt(matches[1], 10);
            end = total - 1;
        } else {
            start = parseInt(matches[1], 10);
            end = parseInt(matches[2], 10);
        }

        if (isNaN(start) || isNaN(end) || start >= total || end >= total || start > end) {
            res.writeHead(416, {
                'Content-Range': `bytes */${total}`,
                'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, X-Media-Duration'
            });
            res.end();
            return;
        }

        const chunksize = (end - start) + 1;

        res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': chunksize,
            'Content-Type': contentType,
            'transferMode.dlna.org': 'Streaming',
            'contentFeatures.dlna.org': 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000',
            'X-Media-Duration': String(duration),
            'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, X-Media-Duration'
        });
        const stream = fs.createReadStream(targetFile, { start, end });
        stream.pipe(res);
        req.on('close', () => {
            if (stream && typeof stream.destroy === 'function') stream.destroy();
        });
        stream.on('error', (err) => {
            console.error('[LocalStream] Range stream error:', err.message);
            if (!res.headersSent) res.writeHead(500);
            res.end();
        });
    }
}

export function getCachedLocalMovies(savePath = null) {
    if (savePath) {
        return localCachesByPath.get(path.resolve(savePath).toLowerCase())?.cache || [];
    }
    const all = [];
    for (const entry of localCachesByPath.values()) {
        if (entry && Array.isArray(entry.cache)) {
            all.push(...entry.cache);
        }
    }
    return all;
}

export function invalidateLocalCache(savePath = null) {
    if (savePath) {
        localCachesByPath.delete(path.resolve(savePath).toLowerCase());
    } else {
        localCachesByPath.clear();
    }
}

export function removeFileFromLocalCache(targetPath) {
    if (!targetPath) return;
    try {
        const norm = path.resolve(targetPath).toLowerCase();
        for (const [key, entry] of localCachesByPath.entries()) {
            if (entry && Array.isArray(entry.cache)) {
                entry.cache = entry.cache.filter(m => {
                    const vp = m.videoPath || m.filePath || '';
                    if (!vp) return true;
                    const resolvedVp = path.resolve(vp).toLowerCase();
                    return resolvedVp !== norm && !resolvedVp.startsWith(norm + path.sep);
                });
            }
        }
    } catch (_) {}
}

export function deleteLocalFile(targetPath, baseDir = 'D:\\filmes') {
    removeFileFromLocalCache(targetPath);
    deleteLocalMediaRecord(targetPath);
    if (!fs.existsSync(targetPath)) return false;

    const stat = fs.statSync(targetPath);
    if (stat.isFile()) {
        fs.unlinkSync(targetPath);

        // Deletar legendas e arquivos associados correspondentes
        const baseName = targetPath.replace(/\.[^.]+$/, '');
        for (const ext of ['.srt', '.vtt', '.nfo', '.jpg', '.png']) {
            const extra = baseName + ext;
            if (fs.existsSync(extra)) {
                try { fs.unlinkSync(extra); } catch {}
            }
        }

        // Se o diretório pai for uma pasta específica do filme dentro da pasta base e estiver vazia, remove a pasta
        const parentDir = path.dirname(targetPath);
        const resolvedParent = path.resolve(parentDir).toLowerCase();
        const allowedBase = path.resolve(baseDir).toLowerCase();
        const isDriveFolder = resolvedParent.startsWith('g:\\') &&
            resolvedParent !== 'g:\\' &&
            resolvedParent !== 'g:\\meu drive' &&
            resolvedParent !== 'g:\\meu drive\\cinelar' &&
            resolvedParent !== 'g:\\meu drive\\cinelar\\series';
        if ((resolvedParent !== allowedBase && resolvedParent.startsWith(allowedBase)) || isDriveFolder) {
            try {
                const remaining = fs.readdirSync(parentDir);
                if (remaining.length === 0 || remaining.every(f => /\.(srt|vtt|nfo|jpg|png|txt)$/i.test(f))) {
                    fs.rmSync(parentDir, { recursive: true, force: true });
                }
            } catch {}
        }
        return true;
    } else if (stat.isDirectory()) {
        fs.rmSync(targetPath, { recursive: true, force: true });
        return true;
    }
    return false;
}

export function renameLocalFile(targetPath, newName, baseDir = 'D:\\filmes') {
    if (!fs.existsSync(targetPath)) {
        throw new Error('Arquivo não encontrado no disco');
    }
    const cleanName = newName.replace(/[<>:"/\\|?*]/g, '').trim();
    if (!cleanName) {
        throw new Error('Novo nome inválido');
    }

    const stat = fs.statSync(targetPath);
    if (!stat.isFile()) {
        throw new Error('O caminho fornecido não é um arquivo');
    }

    const ext = path.extname(targetPath);
    const parentDir = path.dirname(targetPath);
    const newFileName = cleanName.toLowerCase().endsWith(ext.toLowerCase()) ? cleanName : `${cleanName}${ext}`;
    const newFilePath = path.join(parentDir, newFileName);

    if (fs.existsSync(newFilePath) && newFilePath.toLowerCase() !== targetPath.toLowerCase()) {
        throw new Error('Já existe um arquivo com esse nome nesta pasta');
    }

    fs.renameSync(targetPath, newFilePath);

    // Renomear também legendas associadas (.srt, .vtt) se existirem
    const oldBase = targetPath.slice(0, -ext.length);
    const newBase = newFilePath.slice(0, -ext.length);
    for (const subExt of ['.srt', '.vtt', '.nfo']) {
        const oldSub = oldBase + subExt;
        const newSub = newBase + subExt;
        if (fs.existsSync(oldSub)) {
            try { fs.renameSync(oldSub, newSub); } catch {}
        }
    }

    return newFilePath;
}

