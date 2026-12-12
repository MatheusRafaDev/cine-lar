import http from 'http';
import https from 'https';
import fs from 'fs';
import path from 'path';
import os from 'os';
import zlib from 'zlib';
import { createHash, timingSafeEqual } from 'crypto';
import { fileURLToPath } from 'url';
import { spawn, execFileSync } from 'child_process';
import WebTorrent from 'webtorrent';
import { initDb, upsertMovie, searchCatalog, getGenresSummary, getUserFavorites, isUserFavorite, toggleUserFavorite, updateWatchProgress, getWatchHistory, deleteWatchHistory, clearAllUserWatchHistory, getMovieById, getUserProfiles, createUserProfile } from './db.js';
import { seedCatalog, scanLocalMovies } from './seeder.js';
import { askAiMovieRecommendations } from './aiSearch.js';
import { getLocalLibrary, streamLocalVideo, deleteLocalFile, renameLocalFile, invalidateLocalCache, removeFileFromLocalCache, getMediaInfo, getCachedLocalMovies } from './localScanner.js';
import { getOrganizedDownloadPath, groupMediaLibrary } from './organizer.js';
import { fetchPtBrMetadata, searchPtBrMovie } from './tmdbHelper.js';
import { analyzeLibrary, executeOrganization, isJunkFile } from './libraryOrganizer.js';
import {
    discoverTvDevices,
    getCachedTvDevice,
    castMediaToDlna,
    controlDlna,
    getDlnaPlaybackState
} from './dlnaCast.js';
import {
    getAllFranchises,
    getFranchiseById,
    searchFranchises,
    findFranchiseForMovie,
    selectBestFranchiseMovieStream,
    isTorrentPortuguese,
    isTorrentCam,
    detectTorrentQuality,
    normalizeText
} from './franchises.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Prevenção contra crash do processo do servidor por exceções assíncronas não tratadas
process.on('uncaughtException', (err) => {
    console.error('[TorrentService] Uncaught Exception interceptada:', err?.stack || err?.message || err);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('[TorrentService] Unhandled Rejection interceptada:', reason);
});

// Carregamento de variáveis de ambiente (.env)
if (typeof process.loadEnvFile === 'function') {
    const envPaths = [
        path.join(__dirname, '.env'),
        path.join(process.cwd(), '.env'),
        path.join(process.cwd(), 'torrent-service', '.env')
    ];
    for (const ep of envPaths) {
        if (fs.existsSync(ep)) {
            try {
                process.loadEnvFile(ep);
                break;
            } catch (_) {}
        }
    }
}

const PORT = process.env.PORT || 8085;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.CINELAR_DATA_DIR ? path.resolve(process.env.CINELAR_DATA_DIR) : __dirname;
try {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }
} catch (_) {}
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const WEB_DIST_DIR = process.env.CINELAR_WEB_DIR ? path.resolve(process.env.CINELAR_WEB_DIR) : path.resolve(__dirname, '..', 'react-tv-app', 'dist');
let SAVE_PATH = path.normalize(process.env.SAVE_PATH || 'D:\\Filmes');

function getWebBuildInfo() {
    try {
        const indexPath = path.join(WEB_DIST_DIR, 'index.html');
        if (!fs.existsSync(indexPath)) return { id: 'embedded', available: false };
        const index = fs.readFileSync(indexPath);
        const stat = fs.statSync(indexPath);
        const hash = createHash('sha256');
        hash.update(index);
        hash.update(String(stat.mtimeMs));
        return {
            id: hash.digest('hex').slice(0, 16),
            available: true,
            updatedAt: stat.mtime.toISOString()
        };
    } catch (_) {
        return { id: 'embedded', available: false };
    }
}

// Se config.json nao existir ainda em DATA_DIR (ex: primeira execucao no Electron), tenta herdar do diretorio local
try {
    if (!fs.existsSync(CONFIG_FILE) && DATA_DIR !== __dirname) {
        const legacyCfg = path.join(__dirname, 'config.json');
        if (fs.existsSync(legacyCfg)) {
            fs.copyFileSync(legacyCfg, CONFIG_FILE);
        }
    }
} catch (_) {}

let MAX_CONCURRENT_DOWNLOADS = Math.max(
    1,
    Math.min(6, parseInt(process.env.CINELAR_MAX_CONCURRENT_DOWNLOADS || '3', 10) || 3)
);
let pauseDownloadsDuringStream = true;
let autoCleanOnComplete = true;

try {
    if (fs.existsSync(CONFIG_FILE)) {
        const cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
        if (cfg.savePath) {
            SAVE_PATH = path.normalize(cfg.savePath);
        }
        if (typeof cfg.maxConcurrentDownloads === 'number' && !process.env.CINELAR_MAX_CONCURRENT_DOWNLOADS) {
            MAX_CONCURRENT_DOWNLOADS = Math.max(1, Math.min(6, Math.round(cfg.maxConcurrentDownloads)));
        }
        if (typeof cfg.pauseDownloadsDuringStream === 'boolean') {
            pauseDownloadsDuringStream = cfg.pauseDownloadsDuringStream;
        }
        if (typeof cfg.autoCleanOnComplete === 'boolean') {
            autoCleanOnComplete = cfg.autoCleanOnComplete;
        }
    }
} catch (e) {
    console.warn('[TorrentService] Could not load config.json:', e.message);
}

function saveServerConfig() {
    try {
        const cfg = {
            savePath: SAVE_PATH,
            maxConcurrentDownloads: MAX_CONCURRENT_DOWNLOADS,
            pauseDownloadsDuringStream,
            autoCleanOnComplete
        };
        const tmpCfg = `${CONFIG_FILE}.tmp`;
        fs.writeFileSync(tmpCfg, JSON.stringify(cfg, null, 2), 'utf8');
        try {
            fs.renameSync(tmpCfg, CONFIG_FILE);
        } catch (_) {
            fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
            try { fs.unlinkSync(tmpCfg); } catch (_) {}
        }
    } catch (e) {
        console.warn('[TorrentService] Could not save config.json:', e.message);
    }
}

export function resolveGoogleDrivePath() {
    const preferredDrive = path.normalize('G:\\Meu Drive\\cinelar');
    try {
        if (!fs.existsSync(preferredDrive)) {
            fs.mkdirSync(preferredDrive, { recursive: true });
        }
        return preferredDrive;
    } catch (_) {}

    const candidates = [
        'G:\\Meu Drive\\cinelar',
        'G:\\Meu Drive\\Cinelar'
    ];
    for (const c of candidates) {
        if (fs.existsSync(c)) {
            return c;
        }
    }
    return preferredDrive;
}

let PLATFORM_DOWNLOAD_PATH = resolveGoogleDrivePath();
const MUTATION_API_TOKEN = (process.env.MUTATION_API_TOKEN || '').trim();

function sendJsonResponse(req, res, statusCode, data, cacheControl = 'private, max-age=15') {
    const jsonStr = typeof data === 'string' ? data : JSON.stringify(data);
    const acceptEncoding = (req && req.headers && req.headers['accept-encoding']) || '';
    const headers = {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': cacheControl
    };

    if (jsonStr.length > 1024 && /\bgzip\b/.test(acceptEncoding)) {
        headers['Content-Encoding'] = 'gzip';
        zlib.gzip(Buffer.from(jsonStr, 'utf8'), (err, compressed) => {
            if (err) {
                res.writeHead(statusCode, headers);
                res.end(jsonStr);
                return;
            }
            headers['Content-Length'] = compressed.length;
            res.writeHead(statusCode, headers);
            res.end(compressed);
        });
    } else {
        headers['Content-Length'] = Buffer.byteLength(jsonStr);
        res.writeHead(statusCode, headers);
        res.end(jsonStr);
    }
}

function getLocalIpAddress() {
    try {
        const nets = os.networkInterfaces();
        for (const name of Object.keys(nets)) {
            for (const net of nets[name]) {
                if (net.family === 'IPv4' && !net.internal && (net.address.startsWith('192.168.') || net.address.startsWith('10.') || net.address.startsWith('172.'))) {
                    return net.address;
                }
            }
        }
    } catch (_) {}
    return '127.0.0.1';
}

function isPathInsideBase(targetPath, basePath) {
    if (!targetPath || !basePath) return false;
    const base = path.resolve(basePath);
    const target = path.resolve(targetPath);
    const normBase = process.platform === 'win32' ? base.toLowerCase() : base;
    const normTarget = process.platform === 'win32' ? target.toLowerCase() : target;
    const relative = path.relative(normBase, normTarget);
    return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function isAllowedMediaPath(targetPath) {
    if (!targetPath) return false;
    let resolved = path.resolve(targetPath);
    // path.resolve sozinho não impede que um link simbólico dentro da biblioteca
    // aponte para fora dela. Para arquivos existentes, sempre compara o caminho real.
    try {
        if (fs.existsSync(resolved)) resolved = fs.realpathSync.native(resolved);
    } catch (_) {
        return false;
    }
    if (SAVE_PATH && isPathInsideBase(resolved, SAVE_PATH)) return true;
    if (PLATFORM_DOWNLOAD_PATH && isPathInsideBase(resolved, PLATFORM_DOWNLOAD_PATH)) return true;
    return false;
}

function requireConfiguredMutationToken(req, res) {
    // Se não houver MUTATION_API_TOKEN no .env, permite operações na rede local sem exigir token
    if (!MUTATION_API_TOKEN) {
        return false;
    }

    const headerToken = typeof req.headers['x-api-token'] === 'string' ? req.headers['x-api-token'].trim() : '';
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const expected = Buffer.from(MUTATION_API_TOKEN, 'utf8');
    const matches = [headerToken, bearerToken].some(token => {
        const supplied = Buffer.from(token, 'utf8');
        return supplied.length === expected.length && timingSafeEqual(supplied, expected);
    });

    if (matches) return false;
    res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Token de acesso inválido ou ausente', code: 'INVALID_API_TOKEN' }));
    return true;
}

const MAX_JSON_BODY_BYTES = 1024 * 1024;
const BODY_READ_FAILED = Symbol('body-read-failed');
const CORS_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
const CORS_HEADERS = new Set(['content-type', 'authorization', 'x-emby-token', 'x-api-token']);
const ALLOWED_CORS_ORIGINS = new Set(
    [process.env.ALLOWED_ORIGINS || '', process.env.ALLOWED_MUTATION_ORIGINS || '']
        .flatMap(value => value.split(','))
        .map(value => value.trim())
        .filter(Boolean)
);

function isLocalOrTrustedOrigin(origin) {
    if (!origin || origin === 'null') return true;
    if (origin.startsWith('file://') || origin.startsWith('app://')) return true;
    try {
        const u = new URL(origin);
        const h = (u.hostname || '').toLowerCase();
        if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
        if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(h)) return true;
    } catch (_) {}
    return false;
}

function applyCorsHeaders(req, res) {
    const origin = req.headers.origin;
    if (typeof origin !== 'string' || !origin) return true;

    res.setHeader('Vary', 'Origin');
    const allowed = ALLOWED_CORS_ORIGINS.size > 0
        ? (ALLOWED_CORS_ORIGINS.has(origin) || isLocalOrTrustedOrigin(origin))
        : isLocalOrTrustedOrigin(origin);
    if (!allowed) return false;

    res.setHeader('Access-Control-Allow-Origin', origin === 'null' ? '*' : origin);
    res.setHeader('Access-Control-Allow-Methods', [...CORS_METHODS, 'OPTIONS'].join(', '));
    res.setHeader('Access-Control-Allow-Headers', [...CORS_HEADERS].join(', '));
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length, X-Media-Duration, X-Stream-Mode, X-FFmpeg-Available');
    return true;
}

function handleCorsPreflight(req, res, originAllowed) {
    if (req.method !== 'OPTIONS') return false;

    const requestedMethod = (req.headers['access-control-request-method'] || '').toUpperCase();
    const requestedHeaders = (req.headers['access-control-request-headers'] || '')
        .split(',')
        .map(header => header.trim().toLowerCase())
        .filter(Boolean);

    if (!originAllowed) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Origem não autorizada pelo CORS', code: 'CORS_ORIGIN_NOT_ALLOWED' }));
    } else if (requestedMethod && !CORS_METHODS.has(requestedMethod)) {
        res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Método não permitido pelo CORS', code: 'CORS_METHOD_NOT_ALLOWED' }));
    } else if (requestedHeaders.some(header => !CORS_HEADERS.has(header))) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Cabeçalho não permitido pelo CORS', code: 'CORS_HEADER_NOT_ALLOWED' }));
    } else {
        res.writeHead(204);
        res.end();
    }

    return true;
}

function sendRequestBodyError(res, statusCode, message, code) {
    if (res.destroyed || res.writableEnded || res.headersSent) return;
    res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: message, code }));
}

function readJsonBody(req, res, maxBytes = MAX_JSON_BODY_BYTES) {
    return new Promise(resolve => {
        let receivedBytes = 0;
        let settled = false;
        const chunks = [];

        const removeBodyListeners = () => {
            req.off('data', onData);
            req.off('end', onEnd);
        };

        const fail = (statusCode, message, code, drainRequest = false) => {
            if (settled) return;
            settled = true;
            chunks.length = 0;
            removeBodyListeners();
            sendRequestBodyError(res, statusCode, message, code);
            resolve(BODY_READ_FAILED);
            if (drainRequest) req.resume();
        };

        const onData = chunk => {
            receivedBytes += chunk.length;
            if (receivedBytes > maxBytes) {
                fail(413, 'O corpo da requisição excede o limite permitido de 1 MiB.', 'BODY_TOO_LARGE', true);
                return;
            }
            chunks.push(chunk);
        };

        const onEnd = () => {
            if (settled) return;
            settled = true;
            removeBodyListeners();
            req.off('aborted', onAborted);
            req.off('error', onError);

            const rawBody = Buffer.concat(chunks).toString('utf8');
            if (!rawBody.trim()) {
                resolve({});
                return;
            }

            try {
                resolve(JSON.parse(rawBody));
            } catch (_) {
                sendRequestBodyError(res, 400, 'O corpo da requisição precisa conter JSON válido.', 'INVALID_JSON');
                resolve(BODY_READ_FAILED);
            }
        };

        const onAborted = () => fail(400, 'A requisição foi interrompida antes do fim do corpo.', 'REQUEST_BODY_ABORTED');
        const onError = () => fail(400, 'Não foi possível ler o corpo da requisição.', 'INVALID_REQUEST_BODY');

        req.on('data', onData);
        req.once('end', onEnd);
        req.once('aborted', onAborted);
        req.once('error', onError);
        req.once('close', () => {
            req.off('aborted', onAborted);
            req.off('error', onError);
        });

        const contentLength = Number(req.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > maxBytes) {
            fail(413, 'O corpo da requisição excede o limite permitido de 1 MiB.', 'BODY_TOO_LARGE', true);
        }
    });
}

// Initialize SQLite database
initDb();

// Ensure save path directories exist
try {
    if (!fs.existsSync(SAVE_PATH)) {
        fs.mkdirSync(SAVE_PATH, { recursive: true });
    }
    if (!fs.existsSync(PLATFORM_DOWNLOAD_PATH)) {
        fs.mkdirSync(PLATFORM_DOWNLOAD_PATH, { recursive: true });
    }
} catch (e) {
    console.warn(`[TorrentService] Could not verify save path "${SAVE_PATH}":`, e.message);
}

// Torrent Client (alta vazão: TCP direto sem throttling LEDBAT do uTP + até 200 peers + DHT concorrente)
const client = new WebTorrent({
    maxConns: 200,
    utp: false,
    dht: { concurrency: 24 },
    lsd: true,
    utPex: true,
    natUpnp: true,
    natPmp: true
});
client.on('error', (err) => {
    console.error('[WebTorrent] Global error:', err.message);
});
client.on('torrent', (torrent) => {
    if (!torrent) return;
    torrent.on('error', (err) => {
        console.warn(`[WebTorrent] Torrent error interceptado (${torrent.name || torrent.infoHash || 'desconhecido'}):`, err?.message || err);
    });
    torrent.on('warning', () => {
        // Ignora avisos normais de trackers lentos/offline
    });
});

// Downloads registry: infoHash -> meta info
const downloadsRegistry = new Map();
const DOWNLOADS_FILE = path.join(DATA_DIR, 'downloads.json');

// Load saved downloads history if available (apenas downloads permanentes, nunca streams temporarios)
try {
    if (fs.existsSync(DOWNLOADS_FILE)) {
        const saved = JSON.parse(fs.readFileSync(DOWNLOADS_FILE, 'utf8'));
        if (Array.isArray(saved)) {
            saved.filter(item => item.quality !== 'Streaming').forEach(item => {
                // Preenche poster a partir do IMDb caso não exista salvo
                if (!item.poster && item.imdbId) {
                    try {
                        const local = getMovieById(item.imdbId);
                        if (local && local.poster) {
                            item.poster = local.poster;
                            item.backdrop = local.backdrop || local.poster;
                        } else if (item.imdbId.startsWith('tt')) {
                            item.poster = `https://images.metahub.space/poster/medium/${item.imdbId}/img`;
                            item.backdrop = `https://images.metahub.space/background/medium/${item.imdbId}/img`;
                        }
                    } catch (_) {}
                }
                downloadsRegistry.set(item.id, item);
            });
        }
    }
} catch (e) {
    console.warn('[TorrentService] Could not load downloads history:', e.message);
}

function persistDownloads() {
    try {
        const list = Array.from(downloadsRegistry.values())
            .filter(d => d.quality !== 'Streaming')
            .map(d => ({
                id: d.id,
                imdbId: d.imdbId || '',
                title: d.title || 'Download',
                quality: d.quality || '1080p',
                status: d.status || 'downloading',
                isPaused: Boolean(d.isPaused),
                priorityBoost: d.priorityBoost || 0,
                poster: d.poster || '',
                backdrop: d.backdrop || '',
                overview: d.overview || '',
                year: d.year || '',
                category: d.category || 'movie',
                groupName: d.groupName || null,
                franchiseName: d.franchiseName || null,
                targetFileIdx: typeof d.targetFileIdx === 'number' ? d.targetFileIdx : null,
                targetFilename: d.targetFilename || null,
                isSeries: Boolean(d.isSeries),
                seriesName: d.seriesName || null,
                season: d.season || null,
                episode: d.episode || null,
                destination: d.destination || 'local',
                destinationPath: d.destinationPath || '',
                savePath: d.savePath || '',
                saveLocation: d.saveLocation || '',
                magnet: d.magnet || '',
                downloaded: d.downloaded || '0 MB',
                total: d.total || '0 MB',
                downloadedBytes: d.downloadedBytes || 0,
                totalBytes: d.totalBytes || 0,
                progress: d.progress || 0,
                errorMessage: d.errorMessage || null,
                completedAt: d.completedAt || null,
                createdAt: d.createdAt || new Date().toISOString()
            }));
        const payload = JSON.stringify(list, null, 2);
        const tmpFile = `${DOWNLOADS_FILE}.tmp`;
        fs.writeFileSync(tmpFile, payload, 'utf8');
        try {
            fs.renameSync(tmpFile, DOWNLOADS_FILE);
        } catch (_) {
            fs.writeFileSync(DOWNLOADS_FILE, payload, 'utf8');
            try { fs.unlinkSync(tmpFile); } catch (_) {}
        }
    } catch (e) {
        console.error('[TorrentService] Error persisting downloads:', e.message);
    }
}

// Gerenciamento de streaming sob demanda e liberacao automatica de recursos em segundo plano
const STREAM_CACHE_FOLDER_NAME = '.cinelar-stream-cache';
const activeStreamClients = new Map(); // infoHash -> count
const streamIdleTimers = new Map(); // infoHash -> timeoutId
const streamMediaDurations = new Map(); // infoHash -> duration in seconds
const activeCastSessions = new Map(); // deviceId -> session
const tvWebReceivers = new Map(); // clientId -> { id, name, userAgent, lastSeenAt, commands, status }
const streamPausedHashes = new Set(); // downloads permanentes pausados temporariamente pelo Modo Cinema
let resumeStreamPausedTimer = null;

function pauseBackgroundDownloadsForStream(activeHash) {
    if (!pauseDownloadsDuringStream) return 0;
    if (resumeStreamPausedTimer) {
        clearTimeout(resumeStreamPausedTimer);
        resumeStreamPausedTimer = null;
    }
    const cleanActive = String(activeHash || '').trim().toLowerCase();
    let pausedCount = 0;
    for (const item of downloadsRegistry.values()) {
        if (!item || item.quality === 'Streaming') continue;
        if (item.id === cleanActive) continue;
        if (item.status !== 'downloading' || item.isPaused) continue;
        if (activeStreamClients.has(item.id) || isHashActivelyCast(item.id)) continue;
        const t = getActiveTorrent(item.id);
        if (!t || t.destroyed || t.done || t.paused) continue;
        try {
            t.pause();
            streamPausedHashes.add(item.id);
            pausedCount++;
        } catch (_) {}
    }
    if (pausedCount > 0) {
        console.log(`[Modo Cinema] ${pausedCount} download(s) em segundo plano pausado(s) para priorizar streaming.`);
    }
    return pausedCount;
}

function resumeStreamPausedDownloads() {
    if (resumeStreamPausedTimer) {
        clearTimeout(resumeStreamPausedTimer);
        resumeStreamPausedTimer = null;
    }
    if (activeStreamClients.size > 0 || streamPausedHashes.size === 0) return 0;
    let resumedCount = 0;
    for (const hash of Array.from(streamPausedHashes)) {
        streamPausedHashes.delete(hash);
        const item = downloadsRegistry.get(hash);
        if (!item || item.isPaused || item.status !== 'downloading') continue;
        const t = getActiveTorrent(hash);
        if (t && !t.destroyed && !t.done && t.paused) {
            try {
                t.resume();
                resumedCount++;
            } catch (_) {}
        }
    }
    if (resumedCount > 0) {
        console.log(`[Modo Cinema] ${resumedCount} download(s) retomado(s) automaticamente após encerrar streaming.`);
    }
    return resumedCount;
}

function scheduleResumeStreamPausedDownloads() {
    if (activeStreamClients.size > 0 || streamPausedHashes.size === 0) return;
    if (resumeStreamPausedTimer) clearTimeout(resumeStreamPausedTimer);
    resumeStreamPausedTimer = setTimeout(() => {
        resumeStreamPausedTimer = null;
        resumeStreamPausedDownloads();
    }, 6000);
    if (typeof resumeStreamPausedTimer.unref === 'function') {
        resumeStreamPausedTimer.unref();
    }
}

function cleanCompletedDownloadDirectory(item, torrent) {
    if (!autoCleanOnComplete || !item?.savePath) return 0;
    const baseDir = path.resolve(item.savePath);
    const normSave = path.resolve(SAVE_PATH).toLowerCase();
    const normDrive = PLATFORM_DOWNLOAD_PATH ? path.resolve(PLATFORM_DOWNLOAD_PATH).toLowerCase() : '';
    const normTarget = baseDir.toLowerCase();
    if (normTarget === normSave || normTarget === normDrive || !isAllowedMediaPath(baseDir) || isInsideStreamCache(baseDir)) {
        return 0;
    }
    if (!fs.existsSync(baseDir)) return 0;

    const bestVideo = torrent?.files ? selectBestVideoFile(torrent.files) : null;
    const mainVideoBase = bestVideo?.name ? path.basename(bestVideo.name).toLowerCase() : '';
    let removed = 0;

    const sweepDir = (dir, depth = 0) => {
        if (depth > 2) return;
        let entries = [];
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch (_) {
            return;
        }
        for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name === STREAM_CACHE_FOLDER_NAME) continue;
                sweepDir(fullPath, depth + 1);
                try {
                    if (fs.readdirSync(fullPath).length === 0) {
                        fs.rmdirSync(fullPath);
                    }
                } catch (_) {}
            } else if (entry.isFile()) {
                const lower = entry.name.toLowerCase();
                if (lower === mainVideoBase) continue;
                let isSmallSample = false;
                if (/\b(sample|trailer)\b/i.test(lower) && /\.(mp4|mkv|avi|webm|ts)$/i.test(lower)) {
                    try {
                        isSmallSample = fs.statSync(fullPath).size < 160 * 1024 * 1024;
                    } catch (_) {}
                }
                if (isJunkFile(entry.name) || isSmallSample) {
                    try {
                        fs.unlinkSync(fullPath);
                        removed++;
                    } catch (_) {}
                }
            }
        }
    };

    sweepDir(baseDir, 0);
    if (removed > 0) {
        console.log(`[AutoClean] Removidos ${removed} arquivo(s) extras/propaganda após conclusão de "${item.title}".`);
    }
    return removed;
}

function isHashActivelyCast(infoHash) {
    if (!infoHash) return false;
    const clean = String(infoHash).trim().toLowerCase();
    const now = Date.now();
    for (const s of activeCastSessions.values()) {
        if (s.infoHash === clean && (now - (s.updatedAt || s.startedAt || 0)) < 4 * 60 * 60 * 1000) {
            return true;
        }
    }
    return false;
}

function getStreamCacheBaseDir() {
    if (SAVE_PATH) {
        const preferred = path.join(SAVE_PATH, STREAM_CACHE_FOLDER_NAME);
        try {
            if (!fs.existsSync(preferred)) fs.mkdirSync(preferred, { recursive: true });
            return preferred;
        } catch (_) {}
    }
    const fallback = path.join(os.tmpdir(), 'cinelar-stream-cache');
    try {
        if (!fs.existsSync(fallback)) fs.mkdirSync(fallback, { recursive: true });
    } catch (_) {}
    return fallback;
}

function getStreamCacheDir(infoHash) {
    const clean = String(infoHash || 'stream').replace(/[^a-f0-9]/gi, '').toLowerCase() || 'stream';
    const dir = path.join(getStreamCacheBaseDir(), clean);
    try {
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    } catch (_) {}
    return dir;
}

function isInsideStreamCache(targetPath) {
    if (!targetPath) return false;
    const norm = path.resolve(targetPath).toLowerCase();
    return norm.includes(`${path.sep}${STREAM_CACHE_FOLDER_NAME}`) || norm.includes(`${path.sep}cinelar-stream-cache`);
}

function cleanupStaleStreamCache() {
    const dirsToSweep = Array.from(new Set([
        getStreamCacheBaseDir(),
        path.join(os.tmpdir(), 'cinelar-stream-cache')
    ]));
    for (const base of dirsToSweep) {
        try {
            if (!fs.existsSync(base)) continue;
            for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
                const hash = entry.name.toLowerCase();
                if (!getActiveTorrent(hash) && !downloadsRegistry.has(hash)) {
                    try {
                        fs.rmSync(path.join(base, entry.name), { recursive: true, force: true });
                    } catch (_) {}
                }
            }
        } catch (_) {}
    }
}

setImmediate(cleanupStaleStreamCache);

function stopStreamingTorrent(infoHash) {
    if (streamIdleTimers.has(infoHash)) {
        clearTimeout(streamIdleTimers.get(infoHash));
        streamIdleTimers.delete(infoHash);
    }
    activeStreamClients.delete(infoHash);
    scheduleResumeStreamPausedDownloads();

    const meta = downloadsRegistry.get(infoHash);
    // Se o usuario solicitou download permanente (/api/downloads/start) ou a TV está transmitindo, mantém o torrent
    if ((meta && meta.quality !== 'Streaming') || isHashActivelyCast(infoHash)) {
        // Quando um download permanente para de ser assistido em tempo real, restaura estratégia 'rarest' para velocidade máxima
        if (meta && meta.quality !== 'Streaming' && !isHashActivelyCast(infoHash)) {
            const activeT = getActiveTorrent(infoHash);
            if (activeT && !activeT.destroyed && !activeT.done && activeT.strategy !== 'rarest') {
                try {
                    activeT.strategy = 'rarest';
                    if (typeof activeT._updateSelections === 'function') activeT._updateSelections();
                    console.log(`[TorrentService] Estratégia restaurada para 'rarest' (velocidade máxima): ${infoHash}`);
                } catch (_) {}
            }
        }
        return;
    }

    streamMediaDurations.delete(infoHash);
    const torrent = getActiveTorrent(infoHash);
    const torrentPath = torrent?.path || meta?.savePath || '';
    const isCacheStore = isInsideStreamCache(torrentPath);

    if (torrent) {
        console.log(`[Streaming] Encerrando torrent sob demanda inativo: "${torrent.name}" (${infoHash})`);
        try {
            torrent.destroy({ destroyStore: isCacheStore }, () => {
                if (isCacheStore && torrentPath) {
                    setTimeout(() => {
                        try { fs.rmSync(torrentPath, { recursive: true, force: true }); } catch (_) {}
                    }, 300);
                }
                console.log(`[Streaming] Recursos do torrent liberados: ${infoHash}`);
            });
        } catch (err) {
            console.warn(`[Streaming] Erro ao liberar torrent:`, err.message);
        }
    } else if (isCacheStore && torrentPath) {
        try { fs.rmSync(torrentPath, { recursive: true, force: true }); } catch (_) {}
    }

    if (meta && meta.quality === 'Streaming') {
        downloadsRegistry.delete(infoHash);
    }
}

function getActiveDownloadingPaths() {
    const paths = [];
    const baseSave = path.resolve(SAVE_PATH).toLowerCase();
    const basePlatform = path.resolve(PLATFORM_DOWNLOAD_PATH).toLowerCase();
    for (const d of downloadsRegistry.values()) {
        if (d.status === 'downloading' && d.savePath) {
            const p = path.resolve(d.savePath).toLowerCase();
            if (p !== baseSave && p !== basePlatform) {
                paths.push(p);
            }
        }
    }
    return paths;
}

function cleanupCancelledDownload(item, torrent, saveBasePath = 'D:\\filmes') {
    const resolvedBase = path.resolve(saveBasePath).toLowerCase();
    const torrentName = torrent?.name || null;
    const torrentPath = torrent?.path || null;
    const torrentFiles = (torrent && Array.isArray(torrent.files))
        ? torrent.files.map(f => f.path).filter(Boolean)
        : [];

    const removePathsFromDisk = () => {
        // 1. Apagar pasta de destino específica se existir e for subpasta de SAVE_PATH
        if (item && item.savePath) {
            try {
                const resolvedSave = path.resolve(item.savePath);
                if (resolvedSave.toLowerCase().startsWith(resolvedBase) && resolvedSave.toLowerCase() !== resolvedBase) {
                    if (fs.existsSync(resolvedSave)) {
                        fs.rmSync(resolvedSave, { recursive: true, force: true });
                        console.log(`[TorrentService] Pasta do download cancelado removida: ${resolvedSave}`);
                    }

                    // Limpar pastas vazias antecedentes (ex: Franquias ou Series vazias)
                    let parent = path.dirname(resolvedSave);
                    while (parent.toLowerCase().startsWith(resolvedBase) && parent.toLowerCase() !== resolvedBase) {
                        try {
                            const remaining = fs.readdirSync(parent);
                            if (remaining.length === 0) {
                                fs.rmSync(parent, { recursive: true, force: true });
                                console.log(`[TorrentService] Pasta pai vazia removida: ${parent}`);
                                parent = path.dirname(parent);
                            } else {
                                break;
                            }
                        } catch {
                            break;
                        }
                    }
                }
            } catch (e) {
                console.warn('[TorrentService] Erro ao remover savePath:', e.message);
            }
        }

        // 2. Apagar pasta ou arquivo criado com o nome do torrent
        if (torrentName) {
            const candidates = [
                path.join(saveBasePath, torrentName),
                item?.savePath ? path.join(item.savePath, torrentName) : null
            ].filter(Boolean);

            for (const cand of candidates) {
                try {
                    if (fs.existsSync(cand)) {
                        const resolvedCand = path.resolve(cand);
                        if (resolvedCand.toLowerCase().startsWith(resolvedBase) && resolvedCand.toLowerCase() !== resolvedBase) {
                            fs.rmSync(resolvedCand, { recursive: true, force: true });
                            console.log(`[TorrentService] Pasta/arquivo residual do torrent removido: ${resolvedCand}`);
                        }
                    }
                } catch {}
            }
        }

        // 3. Apagar arquivos individuais do torrent caso ainda existam
        for (const fRelPath of torrentFiles) {
            try {
                const targetFile = path.join(torrentPath || item?.savePath || saveBasePath, fRelPath);
                if (fs.existsSync(targetFile)) {
                    const resolvedTarget = path.resolve(targetFile);
                    if (resolvedTarget.toLowerCase().startsWith(resolvedBase) && resolvedTarget.toLowerCase() !== resolvedBase) {
                        fs.unlinkSync(resolvedTarget);
                        console.log(`[TorrentService] Arquivo residual removido: ${resolvedTarget}`);
                    }
                }
            } catch {}
        }
    };

    // Destruir torrent liberando chunks e fechar handles antes/depois de apagar do disco
    if (torrent) {
        try {
            if (typeof torrent.pause === 'function') torrent.pause();
            torrent.destroy({ destroyStore: true }, (err) => {
                if (err) console.warn('[TorrentService] destroyStore aviso:', err.message);
                else console.log('[TorrentService] Torrent destroyed com destroyStore.');
                removePathsFromDisk();
                setTimeout(removePathsFromDisk, 350);
            });
        } catch (e) {
            console.warn('[TorrentService] Falha ao destruir torrent:', e.message);
        }
    }

    removePathsFromDisk();
}

// Lista de trackers públicos verificados com baixa latência UDP IPv4 + fallback HTTP
const DEFAULT_TRACKERS = [
    'udp://leet-tracker.moe:1337/announce',
    'udp://tracker.bittor.pw:1337/announce',
    'udp://open.tracker.cl:1337/announce',
    'udp://tracker.theoks.net:6969/announce',
    'udp://explodie.org:6969/announce',
    'udp://tracker.torrent.eu.org:451/announce',
    'udp://tracker-udp.gbitt.info:80/announce',
    'udp://tracker.opentrackr.org:1337/announce',
    'udp://open.stealth.si:80/announce',
    'udp://tracker.dler.org:6969/announce',
    'udp://open.demonii.com:1337/announce',
    'http://tracker.opentrackr.org:1337/announce'
];

const DEAD_TRACKER_PATTERNS = [
    'tracker.tiny-vps.com',
    'exodus.desync.com',
    'tracker.openbittorrent.com',
    'opentracker.i2p.rocks',
    'tracker.udp.to'
];

function extractMagnetTrackers(magnetUri = '', extraTrackers = []) {
    const out = [];
    const seen = new Set();
    const pushTracker = (raw) => {
        if (!raw) return;
        const tr = String(raw).trim();
        if (!tr || seen.has(tr)) return;
        if (DEAD_TRACKER_PATTERNS.some(dead => tr.toLowerCase().includes(dead))) return;
        seen.add(tr);
        out.push(tr);
    };
    DEFAULT_TRACKERS.forEach(pushTracker);
    (extraTrackers || []).forEach(pushTracker);
    if (magnetUri) {
        const matches = String(magnetUri).match(/[?&]tr=([^&]+)/gi) || [];
        for (const m of matches) {
            const val = m.replace(/^[?&]tr=/i, '');
            try {
                pushTracker(decodeURIComponent(val));
            } catch (_) {
                pushTracker(val);
            }
        }
    }
    return out;
}

function enrichMagnetWithTrackers(magnetUri = '', extraTrackers = []) {
    if (!magnetUri || !String(magnetUri).startsWith('magnet:?')) return magnetUri;
    const trackers = extractMagnetTrackers(magnetUri, extraTrackers);
    let base = String(magnetUri).replace(/&tr=[^&]*/gi, '');
    for (const tr of trackers) {
        base += `&tr=${encodeURIComponent(tr)}`;
    }
    return base;
}

function parseTorrentioStreamMetadata(s = {}) {
    const titleStr = String(s.title || '');
    // Torrentio usa 👤 seeders, 💾 tamanho e ⚙️ provedor; evitar regex genérico [^\x00-\x7F] que captura anos/resoluções após bandeiras (ex: 🇧🇷 2024)
    const seedsMatch = titleStr.match(/\uD83D\uDC64\s*(\d+)/)
        || titleStr.match(/\b(?:seeds?|seeders?|peers?)\s*:?\s*(\d+)\b/i);
    const seeders = seedsMatch ? parseInt(seedsMatch[1], 10) : 0;

    const sizeMatch = titleStr.match(/\uD83D\uDCBE\s*([\d.]+\s*[GMKT]B)/i)
        || titleStr.match(/(\d+(?:\.\d+)?\s*[GMKT]B)\b/i);
    const size = sizeMatch ? sizeMatch[1] : '';

    const providerMatch = titleStr.match(/(?:\u2699\uFE0F|\u2699)\s*([^\n\r]+)/);
    const provider = providerMatch ? providerMatch[1].trim() : 'Torrentio';

    return { seeders, size, provider };
}

function reannounceTorrent(torrent) {
    if (!torrent || torrent.destroyed || torrent.done) return false;
    let triggered = false;
    try {
        if (torrent.discovery?.tracker && typeof torrent.discovery.tracker.update === 'function') {
            torrent.discovery.tracker.update();
            triggered = true;
        }
    } catch (_) {}
    try {
        if (torrent.discovery && typeof torrent.discovery.dhtAnnounce === 'function') {
            torrent.discovery.dhtAnnounce();
            triggered = true;
        }
    } catch (_) {}
    return triggered;
}

// Helper para localizar instâncias de ffmpeg disponíveis no sistema
const FFMPEG_CANDIDATES = [
    process.env.FFMPEG_PATH,
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
    path.join(__dirname, 'bin', 'ffmpeg.exe'),
    'C:\\Program Files\\Jellyfin\\Server\\ffmpeg.exe',
    'ffmpeg'
].filter(Boolean);

let RESOLVED_FFMPEG = null;
for (const p of FFMPEG_CANDIDATES) {
    const isBareCommand = !p.includes('\\') && !p.includes('/');
    if (isBareCommand) {
        try {
            execFileSync(p, ['-version'], { timeout: 1500, stdio: 'ignore' });
            RESOLVED_FFMPEG = p;
            break;
        } catch (_) {
            continue;
        }
    }
    if (fs.existsSync(p)) {
        RESOLVED_FFMPEG = p;
        break;
    }
}
if (RESOLVED_FFMPEG) {
    console.log(`[TorrentService] FFmpeg detectado para suporte a áudio/transcode: "${RESOLVED_FFMPEG}"`);
}

/**
 * Busca um torrent ativo de forma segura e síncrona/imediata pela lista em memória
 */
function getActiveTorrent(hash) {
    if (!hash) return null;
    const clean = hash.trim().toLowerCase();
    return client.torrents.find(t => (t.infoHash && t.infoHash.toLowerCase() === clean)) || null;
}

/**
 * Seleciona o arquivo principal de vídeo do torrent (maior arquivo de vídeo, ignorando samples)
 */
function selectBestVideoFile(files) {
    if (!files || !files.length) return null;
    const videoExts = /\.(mp4|mkv|webm|avi|mov|m4v|ts)$/i;
    const videoFiles = files.filter(f => videoExts.test(f.name) && !/sample/i.test(f.name));
    if (videoFiles.length > 0) {
        return videoFiles.reduce((prev, curr) => (curr.length > prev.length ? curr : prev));
    }
    // Fallback: qualquer vídeo mesmo com sample no nome
    const anyVideo = files.filter(f => videoExts.test(f.name));
    if (anyVideo.length > 0) {
        return anyVideo.reduce((prev, curr) => (curr.length > prev.length ? curr : prev));
    }
    return files[0];
}

function pickTorrentVideoFile(files, fileIdxParam = NaN) {
    if (!Array.isArray(files) || files.length === 0) return null;
    if (Number.isInteger(fileIdxParam) && fileIdxParam >= 0 && files[fileIdxParam]) {
        return files[fileIdxParam];
    }
    return selectBestVideoFile(files);
}

/**
 * Prioriza o download sequencial das peças do arquivo de vídeo
 * para garantir que o usuário consiga assistir enquanto baixa (progressive streaming).
 */
function prioritizeVideoForStreaming(torrent, file) {
    if (!torrent || !file) return;
    try {
        torrent.strategy = 'sequential';
        if (Array.isArray(torrent.files)) {
            for (const other of torrent.files) {
                if (other !== file && typeof other.deselect === 'function') {
                    try { other.deselect(); } catch (_) {}
                }
            }
        }
        file.select();
        const startPiece = file._startPiece || 0;
        const endPiece = file._endPiece || (torrent.pieces ? torrent.pieces.length - 1 : 0);

        // Marca as primeiras 16 peças como críticas (cabeçalho, metadados e primeiros minutos de filme)
        const firstBatchEnd = Math.min(startPiece + 16, endPiece);
        if (typeof torrent.critical === 'function' && firstBatchEnd >= startPiece) {
            torrent.critical(startPiece, firstBatchEnd);
        }

        // Marca as últimas 8 peças como críticas (índice moov de MP4 / seek table)
        const lastBatchStart = Math.max(startPiece, endPiece - 8);
        if (typeof torrent.critical === 'function' && lastBatchStart <= endPiece) {
            torrent.critical(lastBatchStart, endPiece);
        }

        if (typeof torrent._updateSelections === 'function') {
            torrent._updateSelections();
        }
        console.log(`[Streaming] Modo sequencial ativado (peças ${startPiece}..${firstBatchEnd} e ${lastBatchStart}..${endPiece})`);
    } catch (e) {
        console.warn('[TorrentService] prioritizeVideoForStreaming warning:', e.message);
    }
}

/**
 * Configura o download permanente em modo 'rarest' (distribuição paralela em todo o swarm)
 * evitando gargalos sequenciais enquanto descarta arquivos de amostra/lixo.
 */
function prioritizeVideoForDownload(torrent, file) {
    if (!torrent || !file) return;
    try {
        torrent.strategy = 'rarest';
        if (Array.isArray(torrent.files)) {
            const subExtRegex = /\.(srt|vtt|ass|ssa|sub)$/i;
            const junkRegex = /\b(sample|trailer|rarbg\.txt|readme|www\.|bonus)\b|\.(txt|nfo|url|exe|bat|jpg|jpeg|png)$/i;
            for (const f of torrent.files) {
                if (f === file || subExtRegex.test(f.name || '')) {
                    try { f.select(); } catch (_) {}
                } else if (junkRegex.test(f.name || '')) {
                    try { if (typeof f.deselect === 'function') f.deselect(); } catch (_) {}
                }
            }
        }
        file.select();
        if (typeof torrent._updateSelections === 'function') {
            torrent._updateSelections();
        }
    } catch (e) {
        console.warn('[TorrentService] prioritizeVideoForDownload warning:', e.message);
    }
}

function findCompletedDiskFile(infoHash, dnParam = '', magnetParam = '') {
    const activeTorrent = getActiveTorrent(infoHash);
    if (activeTorrent && !activeTorrent.done) {
        return null;
    }

    const regMeta = downloadsRegistry.get(infoHash);
    if (!regMeta || regMeta.status !== 'completed') {
        return null;
    }

    let resolvedDn = dnParam || '';
    if (!resolvedDn && magnetParam) {
        const dnMatch = magnetParam.match(/[?&]dn=([^&]+)/i);
        if (dnMatch) {
            try { resolvedDn = decodeURIComponent(dnMatch[1]); } catch (_) { resolvedDn = dnMatch[1]; }
        }
    }
    const safeDn = resolvedDn ? path.basename(resolvedDn.trim()) : '';
    if (!safeDn || safeDn === '.' || safeDn === '..') return null;

    const dnNoExt = safeDn.replace(/\.[^.]+$/, '');
    const candidates = [
        regMeta.savePath ? path.join(regMeta.savePath, safeDn) : null,
        regMeta.savePath ? path.join(regMeta.savePath, dnNoExt, safeDn) : null,
        path.join(PLATFORM_DOWNLOAD_PATH, safeDn),
        path.join(PLATFORM_DOWNLOAD_PATH, dnNoExt, safeDn),
        path.join(SAVE_PATH, safeDn),
        path.join(SAVE_PATH, dnNoExt, safeDn)
    ].filter(cand => cand && !isInsideStreamCache(cand) && isAllowedMediaPath(cand));

    for (const cand of candidates) {
        try {
            if (fs.existsSync(cand) && fs.statSync(cand).isFile() && fs.statSync(cand).size > 1024 * 1024) {
                return cand;
            }
        } catch (_) {}
    }
    return null;
}

function attachPermanentTorrentHandlers(torrent, infoHash, options = {}) {
    if (!torrent || torrent._permanentHandlersAttached) return;
    torrent._permanentHandlersAttached = true;

    const onReady = () => {
        console.log(`[TorrentService] Torrent ready: "${torrent.name}" (${formatBytes(torrent.length)}) [strategy=${torrent.strategy || 'rarest'}]`);
        const metaItem = downloadsRegistry.get(infoHash);
        const files = torrent.files || [];
        const useStreamMode = Boolean(options.streamMode || activeStreamClients.has(infoHash) || isHashActivelyCast(infoHash));

        // Se o torrent for um pacote multi-filme (fallback raro), seleciona apenas o filme desejado
        if (metaItem && (typeof metaItem.targetFileIdx === 'number' || metaItem.targetFilename) && files.length > 1) {
            let targetFile = null;
            if (typeof metaItem.targetFileIdx === 'number' && files[metaItem.targetFileIdx]) {
                targetFile = files[metaItem.targetFileIdx];
            }
            if (!targetFile && metaItem.targetFilename) {
                const targetBase = path.basename(metaItem.targetFilename).toLowerCase();
                targetFile = files.find(f => f.name.toLowerCase() === targetBase || f.path.toLowerCase().endsWith(targetBase));
            }
            if (targetFile) {
                try {
                    if (typeof torrent.deselect === 'function' && torrent.pieces?.length > 0) {
                        torrent.deselect(0, torrent.pieces.length - 1, false);
                    }
                    files.forEach(f => {
                        if (f !== targetFile && typeof f.deselect === 'function') {
                            f.deselect();
                        }
                    });
                    if (useStreamMode) {
                        prioritizeVideoForStreaming(torrent, targetFile);
                    } else {
                        prioritizeVideoForDownload(torrent, targetFile);
                    }
                    console.log(`[TorrentService] Seleção cirúrgica em pacote multi-filme: "${targetFile.name}"`);
                    return;
                } catch (e) {
                    console.warn('[TorrentService] Falha na seleção individual de arquivo:', e.message);
                }
            }
        }

        const video = selectBestVideoFile(files);
        if (video) {
            if (useStreamMode) {
                prioritizeVideoForStreaming(torrent, video);
            } else {
                prioritizeVideoForDownload(torrent, video);
            }
        } else if (!useStreamMode) {
            torrent.strategy = 'rarest';
        }
    };

    if (torrent.ready) {
        onReady();
    } else {
        torrent.once('ready', onReady);
    }

    torrent.on('done', () => {
        console.log(`[TorrentService] Download COMPLETED: "${torrent.name}"!`);
        streamPausedHashes.delete(infoHash);
        const item = downloadsRegistry.get(infoHash);
        if (item && item.quality !== 'Streaming') {
            item.status = 'completed';
            item.isPaused = false;
            item.progress = 100;
            item.downloaded = formatBytes(torrent.length);
            item.total = formatBytes(torrent.length);
            item.downloadedBytes = torrent.length || item.downloadedBytes || 0;
            item.totalBytes = torrent.length || item.totalBytes || 0;
            item.completedAt = new Date().toISOString();
            cleanCompletedDownloadDirectory(item, torrent);
            persistDownloads();
        }
        scanLocalMovies(SAVE_PATH);
        setImmediate(processDownloadQueue);
    });

    torrent.on('error', (err) => {
        console.error(`[TorrentService] Torrent error (${infoHash}):`, err.message);
        const item = downloadsRegistry.get(infoHash);
        if (item) {
            item.status = 'error';
            item.error = err.message;
            if (err.message?.includes('ENOSPC') || err.code === 'ENOSPC' || err.message?.toLowerCase().includes('space')) {
                const targetPath = String(item.destinationPath || item.savePath || '').toLowerCase();
                const isLocalDisk = targetPath.startsWith('d:\\') || targetPath.startsWith('d:/') || targetPath.startsWith('c:\\') || targetPath.startsWith('c:/');
                const isDrive = !isLocalDisk && (item.destination === 'drive' || targetPath.startsWith('g:\\') || targetPath.startsWith('g:/') || targetPath.includes('meu drive') || targetPath.includes('cinelar'));
                if (isDrive) {
                    item.errorMessage = 'Espaço insuficiente no Google Drive (G:). Mude o destino para a Pasta Local (D:).';
                } else {
                    item.errorMessage = 'Espaço em disco insuficiente no destino selecionado.';
                }
            } else {
                item.errorMessage = `Erro de transferência: ${err.message}`;
            }
            item.isPaused = true;
            persistDownloads();
        }
        setImmediate(processDownloadQueue);
    });
}

function getActiveDownloadingCount() {
    let active = 0;
    for (const item of downloadsRegistry.values()) {
        if (!item || item.quality === 'Streaming') continue;
        if (item.status === 'downloading' && !item.isPaused) {
            const t = getActiveTorrent(item.id);
            if (t?.done) continue;
            active++;
        }
    }
    return active;
}

function startTorrentForMetaItem(metaItem, options = {}) {
    if (!metaItem || !metaItem.id || metaItem.quality === 'Streaming' || !metaItem.magnet) return null;
    const infoHash = String(metaItem.id).trim().toLowerCase();
    const streamMode = Boolean(options.streamMode || activeStreamClients.has(infoHash) || isHashActivelyCast(infoHash));
    const enrichedMagnet = enrichMagnetWithTrackers(metaItem.magnet);
    metaItem.magnet = enrichedMagnet;

    let torrent = getActiveTorrent(infoHash);
    if (torrent) {
        try {
            if (torrent.paused && typeof torrent.resume === 'function') {
                torrent.resume();
            }
        } catch (_) {}
        if (!torrent.done) {
            torrent.strategy = streamMode ? 'sequential' : 'rarest';
        }
        attachPermanentTorrentHandlers(torrent, infoHash, { streamMode });
        metaItem.status = torrent.done ? 'completed' : 'downloading';
        metaItem.isPaused = false;
        metaItem.errorMessage = null;
        metaItem.error = null;
        return torrent;
    }

    const targetDir = metaItem.savePath || PLATFORM_DOWNLOAD_PATH;
    try {
        if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(targetDir, { recursive: true });
        }
        console.log(`[TorrentService] Iniciando download (${streamMode ? 'sequential/stream' : 'rarest/max-speed'}) "${metaItem.title}" (${infoHash}) em ${targetDir}`);
        torrent = client.add(enrichedMagnet, {
            path: targetDir,
            strategy: streamMode ? 'sequential' : 'rarest',
            storeCacheSlots: 128,
            maxWebConns: 8,
            announce: extractMagnetTrackers(enrichedMagnet)
        });
        metaItem.status = 'downloading';
        metaItem.isPaused = false;
        metaItem.errorMessage = null;
        metaItem.error = null;
        attachPermanentTorrentHandlers(torrent, infoHash, { streamMode });
        return torrent;
    } catch (e) {
        console.warn(`[TorrentService] Falha ao iniciar torrent salvo (${infoHash}):`, e.message);
        return null;
    }
}

let isProcessingDownloadQueue = false;

function processDownloadQueue() {
    if (isProcessingDownloadQueue) return 0;
    isProcessingDownloadQueue = true;
    let promoted = 0;
    try {
        let changed = false;
        for (const item of downloadsRegistry.values()) {
            if (!item || item.quality === 'Streaming') continue;
            if (item.status === 'downloading' && !item.isPaused) {
                const t = getActiveTorrent(item.id);
                if (t?.done) {
                    item.status = 'completed';
                    item.progress = 100;
                    item.completedAt = item.completedAt || new Date().toISOString();
                    changed = true;
                }
            }
        }

        let activeCount = getActiveDownloadingCount();
        if (activeCount < MAX_CONCURRENT_DOWNLOADS) {
            const queuedItems = Array.from(downloadsRegistry.values())
                .filter(item => item && item.quality !== 'Streaming' && item.status === 'queued' && !item.isPaused && item.magnet)
                .sort((a, b) => {
                    const boostDiff = (b.priorityBoost || 0) - (a.priorityBoost || 0);
                    if (boostDiff !== 0) return boostDiff;
                    return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
                });

            for (const nextItem of queuedItems) {
                if (activeCount >= MAX_CONCURRENT_DOWNLOADS) break;
                const torrent = startTorrentForMetaItem(nextItem);
                if (torrent) {
                    activeCount++;
                    promoted++;
                    changed = true;
                }
            }
        }

        if (changed) {
            persistDownloads();
        }
    } finally {
        isProcessingDownloadQueue = false;
    }
    return promoted;
}

function enqueueOrStartDownload(metaItem, options = {}) {
    if (!metaItem || !metaItem.id) return { started: false, queued: false };
    const infoHash = String(metaItem.id).trim().toLowerCase();
    const forceImmediate = Boolean(options.forceImmediate);
    const streamMode = Boolean(options.streamMode);

    const existing = getActiveTorrent(infoHash);
    if (existing) {
        if (existing.done) {
            metaItem.status = 'completed';
            metaItem.progress = 100;
            metaItem.isPaused = false;
            return { started: true, queued: false, torrent: existing };
        }
        startTorrentForMetaItem(metaItem, { streamMode });
        return { started: true, queued: false, torrent: existing };
    }

    if (forceImmediate) {
        metaItem.priorityBoost = Date.now();
        // Ao priorizar manualmente um download da fila, libera vaga pausando para fila o ativo mais recente se necessário
        if (!streamMode && getActiveDownloadingCount() >= MAX_CONCURRENT_DOWNLOADS) {
            const candidates = Array.from(downloadsRegistry.values())
                .filter(d => d && d.id !== infoHash && d.quality !== 'Streaming' && d.status === 'downloading' && !d.isPaused && !activeStreamClients.has(d.id) && !isHashActivelyCast(d.id))
                .sort((a, b) => (a.progress || 0) - (b.progress || 0));
            const victim = candidates[0];
            if (victim) {
                const vTorrent = getActiveTorrent(victim.id);
                if (vTorrent && !vTorrent.done) {
                    try { vTorrent.destroy({ destroyStore: false }); } catch (_) {}
                }
                victim.status = 'queued';
                victim.isPaused = false;
                console.log(`[TorrentService] Download "${victim.title}" recolocado na fila para dar prioridade a "${metaItem.title}".`);
            }
        }
        const torrent = startTorrentForMetaItem(metaItem, { streamMode });
        return { started: Boolean(torrent), queued: false, torrent };
    }

    if (getActiveDownloadingCount() < MAX_CONCURRENT_DOWNLOADS) {
        const torrent = startTorrentForMetaItem(metaItem, { streamMode });
        return { started: Boolean(torrent), queued: false, torrent };
    }

    metaItem.status = 'queued';
    metaItem.isPaused = false;
    metaItem.errorMessage = null;
    metaItem.error = null;
    return { started: false, queued: true, torrent: null };
}

function ensureTorrentRunningForDownload(metaItem) {
    if (!metaItem || !metaItem.id || metaItem.quality === 'Streaming') return null;
    const infoHash = String(metaItem.id).trim().toLowerCase();
    const torrent = getActiveTorrent(infoHash);
    if (torrent) {
        attachPermanentTorrentHandlers(torrent, infoHash);
        return torrent;
    }
    if (metaItem.status === 'downloading' && !metaItem.isPaused && metaItem.magnet) {
        return startTorrentForMetaItem(metaItem);
    }
    return null;
}

// Retoma automaticamente os downloads ativos carregados do downloads.json ao iniciar o servidor (respeitando fila de concorrência)
setImmediate(() => {
    const downloadingItems = Array.from(downloadsRegistry.values())
        .filter(item => item && item.quality !== 'Streaming' && item.status === 'downloading' && !item.isPaused && item.magnet)
        .sort((a, b) => ((b.priorityBoost || 0) - (a.priorityBoost || 0)) || (new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()));

    downloadingItems.forEach((item, idx) => {
        if (idx < MAX_CONCURRENT_DOWNLOADS) {
            ensureTorrentRunningForDownload(item);
        } else {
            item.status = 'queued';
        }
    });
    processDownloadQueue();
});

// Monitor periódico de saúde do swarm: reanuncia torrents estagnados, salva checkpoint de progresso e promove fila
const torrentStallTracker = new Map(); // infoHash -> { lastBytes, lastActiveAt, lastBoostAt }
const swarmMonitorInterval = setInterval(() => {
    const now = Date.now();
    let shouldPersist = false;

    for (const item of downloadsRegistry.values()) {
        if (!item || item.quality === 'Streaming') continue;
        if (item.status !== 'downloading' || item.isPaused) {
            torrentStallTracker.delete(item.id);
            continue;
        }
        const t = getActiveTorrent(item.id);
        if (!t || t.destroyed || t.done) continue;

        const pct = t.length ? parseFloat(((t.downloaded / t.length) * 100).toFixed(1)) : (item.progress || 0);
        if (Math.abs(pct - (item.progress || 0)) >= 1 || (t.length && !item.totalBytes)) {
            item.progress = pct;
            item.downloaded = formatBytes(t.downloaded);
            item.total = formatBytes(t.length);
            item.downloadedBytes = t.downloaded || 0;
            item.totalBytes = t.length || 0;
            shouldPersist = true;
        }

        const prev = torrentStallTracker.get(item.id) || {
            lastBytes: t.downloaded || 0,
            lastActiveAt: now,
            lastBoostAt: 0
        };

        if ((t.downloaded || 0) > prev.lastBytes || (t.downloadSpeed || 0) > 8192) {
            prev.lastBytes = t.downloaded || 0;
            prev.lastActiveAt = now;
        } else if ((now - prev.lastActiveAt) >= 25000 && (now - prev.lastBoostAt) >= 60000) {
            if (t.numPeers < 4 || (t.downloadSpeed || 0) === 0) {
                reannounceTorrent(t);
                prev.lastBoostAt = now;
                console.log(`[SwarmMonitor] Auto-boost em "${item.title}" (${t.numPeers} peers, ${formatBytes(t.downloadSpeed)}/s).`);
            }
        }
        torrentStallTracker.set(item.id, prev);
    }

    if (shouldPersist) {
        persistDownloads();
    }
    processDownloadQueue();
}, 25000);
if (typeof swarmMonitorInterval.unref === 'function') {
    swarmMonitorInterval.unref();
}

function buildMagnet(infoHash, name, extraTrackers = []) {
    let magnet = `magnet:?xt=urn:btih:${infoHash}`;
    if (name) magnet += `&dn=${encodeURIComponent(name)}`;
    const trackers = Array.from(new Set([...DEFAULT_TRACKERS, ...(extraTrackers || [])]));
    trackers.forEach(tr => {
        magnet += `&tr=${encodeURIComponent(tr)}`;
    });
    return magnet;
}

function formatBytes(bytes) {
    if (!bytes || isNaN(bytes) || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function formatTime(ms) {
    if (!ms || isNaN(ms) || ms === Infinity || ms <= 0) return 'Calculando...';
    const seconds = Math.floor(ms / 1000);
    const m = Math.floor(seconds / 60);
    const h = Math.floor(m / 60);
    if (h > 0) return `${h}h ${m % 60}m`;
    if (m > 0) return `${m}m ${seconds % 60}s`;
    return `${seconds}s`;
}

// Cache em memória de alta performance para chamadas externas (Cinemeta, Torrentio, Metadados)
const apiCache = new Map(); // url -> { data, expiresAt }

function getCachedJson(url) {
    const item = apiCache.get(url);
    if (!item) return null;
    if (Date.now() > item.expiresAt) {
        apiCache.delete(url);
        return null;
    }
    return item.data;
}

function setCachedJson(url, data, ttlMs = 30 * 60 * 1000) {
    if (apiCache.size > 800) {
        // Evicção dos 200 itens mais antigos
        const keys = Array.from(apiCache.keys()).slice(0, 200);
        keys.forEach(k => apiCache.delete(k));
    }
    apiCache.set(url, { data, expiresAt: Date.now() + ttlMs });
}

// HTTP request helper com cache transparente
function fetchJson(url, customTtl = 0) {
    let ttl = customTtl;
    if (ttl === 0) {
        if (url.includes('strem.io') || url.includes('cinemeta') || url.includes('metahub')) {
            ttl = 60 * 60 * 1000; // 1 hora de cache para catalogos e metadados
        } else if (url.includes('torrentio')) {
            ttl = 10 * 60 * 1000; // 10 minutos de cache para streams torrentio
        }
    }

    if (ttl > 0) {
        const cached = getCachedJson(url);
        if (cached) {
            return Promise.resolve(cached);
        }
    }

    return new Promise((resolve, reject) => {
        const clientLib = url.startsWith('https') ? https : http;
        const req = clientLib.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 CinelarTV/2.0' } }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                return fetchJson(res.headers.location, ttl).then(resolve).catch(reject);
            }
            if (res.statusCode !== 200) {
                return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
            }
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(data);
                    if (ttl > 0) {
                        setCachedJson(url, parsed, ttl);
                    }
                    resolve(parsed);
                } catch (e) {
                    reject(e);
                }
            });
        });
        req.on('error', reject);
        req.setTimeout(12000, () => {
            req.destroy();
            reject(new Error(`Timeout fetching ${url}`));
        });
    });
}

let cachedLocalSets = null;
let cachedLocalSetsTimestamp = 0;

export function invalidateLocalSetsCache() {
    cachedLocalSets = null;
    cachedLocalSetsTimestamp = 0;
}

/**
 * Cruza a lista de filmes do catálogo com a biblioteca local (D:\filmes)
 * garantindo que apenas filmes fisicamente existentes no disco sejam marcados com is_local: 1
 */
async function markLocalMoviesInList(movieList) {
    if (!movieList || !movieList.length) return;
    try {
        const now = Date.now();
        if (!cachedLocalSets || (now - cachedLocalSetsTimestamp > 15000)) {
            const localMovies = await getLocalLibrary(SAVE_PATH, false, getActiveDownloadingPaths());
            const verifiedLocals = (localMovies || []).filter(m => m.filePath && fs.existsSync(m.filePath));

            const localImdbMap = new Map();
            const localTitlesMap = new Map();

            for (const lm of verifiedLocals) {
                if (lm.imdbId) {
                    localImdbMap.set(lm.imdbId.toLowerCase().trim(), lm);
                }
                const yr = lm.year ? parseInt(lm.year, 10) : null;
                const titles = [
                    lm.title,
                    lm.cleanName,
                    lm.originalTitle,
                    lm.original_title
                ].filter(Boolean);

                for (const t of titles) {
                    const norm = t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\s]/g, '').replace(/\s+/g, ' ').trim();
                    if (norm.length >= 3) {
                        if (!localTitlesMap.has(norm)) {
                            localTitlesMap.set(norm, []);
                        }
                        localTitlesMap.get(norm).push({ year: yr, filePath: lm.filePath, movie: lm });
                    }
                }
            }

            cachedLocalSets = { localImdbMap, localTitlesMap };
            cachedLocalSetsTimestamp = now;
        }

        const { localImdbMap, localTitlesMap } = cachedLocalSets;

        movieList.forEach(m => {
            const id = (m.imdb_id || m.imdbId || m.id || '').toLowerCase().trim();
            const mYear = m.year ? parseInt(m.year, 10) : (m.release_date ? parseInt(String(m.release_date).slice(0, 4), 10) : null);

            let isLocal = false;
            let matchedPath = null;

            // 1. Checagem exata por IMDB ID
            if (id && id.startsWith('tt') && localImdbMap.has(id)) {
                const match = localImdbMap.get(id);
                if (match?.filePath && fs.existsSync(match.filePath)) {
                    isLocal = true;
                    matchedPath = match.filePath;
                }
            }

            // 2. Checagem por Título + Ano estrito
            if (!isLocal) {
                const candidates = [
                    m.title,
                    m.name,
                    m.original_title,
                    m.originalTitle,
                    m.cleanName
                ].filter(Boolean);

                for (const cand of candidates) {
                    const norm = cand.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\s]/g, '').replace(/\s+/g, ' ').trim();
                    if (norm.length >= 3 && localTitlesMap.has(norm)) {
                        const matches = localTitlesMap.get(norm);
                        const valid = matches.find(item => {
                            if (!item.filePath || !fs.existsSync(item.filePath)) return false;
                            if (mYear && item.year) {
                                return Math.abs(mYear - item.year) <= 1;
                            }
                            return true;
                        });
                        if (valid) {
                            isLocal = true;
                            matchedPath = valid.filePath;
                            break;
                        }
                    }
                }
            }

            m.is_local = isLocal ? 1 : 0;
            m.isLocal = isLocal;
            if (matchedPath && !m.filePath) {
                m.filePath = matchedPath;
            }
        });
    } catch {
        movieList.forEach(m => {
            if (!m.isLocal || !m.filePath) {
                m.is_local = 0;
                m.isLocal = false;
            }
        });
    }
}

// Create HTTP server
const server = http.createServer(async (req, res) => {
    const originAllowed = applyCorsHeaders(req, res);
    if (handleCorsPreflight(req, res, originAllowed)) return;
    if (!originAllowed) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Origem não autorizada pelo CORS', code: 'CORS_ORIGIN_NOT_ALLOWED' }));
        return;
    }

    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost:8085'}`);
    const pathname = urlObj.pathname;

    // Protege toda a API de escrita em um único ponto, incluindo novas rotas.
    if (pathname.startsWith('/api/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        if (requireConfiguredMutationToken(req, res)) return;
    }

    try {
        // =============================================================
        // API DE TRANSMISSÃO PARA SMART TV (DLNA / Web Receiver)
        // =============================================================
        if (pathname === '/api/tv/devices' && req.method === 'GET') {
            const manualIp = (urlObj.searchParams.get('ip') || '').trim();
            const dlnaDevices = await discoverTvDevices({ manualIp, timeoutMs: 2200 });
            const now = Date.now();
            const webDevices = [];
            for (const [cid, rec] of tvWebReceivers.entries()) {
                if (now - rec.lastSeenAt > 25000) {
                    tvWebReceivers.delete(cid);
                    continue;
                }
                webDevices.push({
                    id: cid,
                    type: 'cinelar-web',
                    name: rec.name || 'Cine Lar na Smart TV',
                    ip: rec.ip || '',
                    manufacturer: 'Cine Lar Web Player',
                    supportsMkv: false,
                    supportsMp4: true
                });
            }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ devices: [...dlnaDevices, ...webDevices] }));
            return;
        }

        if (pathname === '/api/tv/receiver/poll' && req.method === 'POST') {
            readJsonBody(req, res).then((body) => {
                if (body === BODY_READ_FAILED) return;
                const clientId = String(body?.clientId || '').trim();
                if (!clientId) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: 'clientId obrigatório' }));
                    return;
                }
                const remoteIp = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
                let entry = tvWebReceivers.get(clientId);
                if (!entry) {
                    entry = {
                        id: clientId,
                        name: body?.name || `Cine Lar TV (${remoteIp || 'Navegador'})`,
                        ip: remoteIp,
                        lastSeenAt: Date.now(),
                        commands: [],
                        status: null
                    };
                    tvWebReceivers.set(clientId, entry);
                } else {
                    entry.lastSeenAt = Date.now();
                    if (body?.name) entry.name = body.name;
                    if (remoteIp) entry.ip = remoteIp;
                    if (body?.status) entry.status = body.status;
                }
                const commands = entry.commands.splice(0, entry.commands.length);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: true, commands }));
            });
            return;
        }

        if (pathname === '/api/tv/cast' && req.method === 'POST') {
            readJsonBody(req, res).then(async (body) => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const {
                        deviceId = '',
                        deviceIp = '',
                        title = 'Cine Lar',
                        poster = '',
                        streamUrl = '',
                        subtitleUrl = '',
                        srtPath = '',
                        filePath = '',
                        infoHash: rawHash = '',
                        magnet = '',
                        fileIdx = null,
                        isLocal = false,
                        duration: clientDuration = 0,
                        resumePosition = 0
                    } = body || {};

                    let device = getCachedTvDevice(deviceId) || tvWebReceivers.get(deviceId) || null;
                    if (!device && (deviceId || deviceIp)) {
                        const found = await discoverTvDevices({ manualIp: deviceIp || deviceId, timeoutMs: 2200 });
                        device = found.find(d => d.id === deviceId || (deviceIp && d.ip === deviceIp)) || found[0] || null;
                    }
                    if (!device) {
                        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({ success: false, error: 'TV não encontrada na rede Wi-Fi. Verifique se a TV está ligada e conectada.' }));
                        return;
                    }

                    const listenPort = server.address()?.port || PORT;
                    const lanBase = `http://${getLocalIpAddress()}:${listenPort}`;

                    const resolvedLocalFile = filePath || (String(streamUrl).includes('/api/local/stream')
                        ? (() => {
                            try { return new URL(streamUrl, 'http://localhost').searchParams.get('file') || ''; } catch (_) { return ''; }
                        })()
                        : '');

                    let cleanHash = String(rawHash || '').trim().toLowerCase();
                    let cleanMagnet = String(magnet || '').trim();
                    let cleanFileIdx = Number.isInteger(fileIdx) ? fileIdx : NaN;
                    if (String(streamUrl).includes('/api/stream/')) {
                        try {
                            const su = new URL(streamUrl, 'http://localhost');
                            const hMatch = su.pathname.match(/\/api\/stream\/([a-f0-9]+)/i);
                            if (!cleanHash && hMatch) cleanHash = hMatch[1].toLowerCase();
                            if (!cleanMagnet) cleanMagnet = su.searchParams.get('magnet') || '';
                            if (isNaN(cleanFileIdx) && su.searchParams.has('fileIdx')) {
                                cleanFileIdx = parseInt(su.searchParams.get('fileIdx'), 10);
                            }
                        } catch (_) {}
                    }

                    let resolvedSubtitleUrl = '';
                    if (srtPath) {
                        resolvedSubtitleUrl = `${lanBase}/api/local/subtitle?file=${encodeURIComponent(srtPath)}`;
                    } else if (subtitleUrl) {
                        resolvedSubtitleUrl = subtitleUrl.startsWith('http')
                            ? subtitleUrl
                            : `${lanBase}${subtitleUrl.startsWith('/') ? subtitleUrl : `/${subtitleUrl}`}`;
                    }

                    // Encerra cast anterior se existia outro torrent em streaming exclusivo
                    const prevSession = activeCastSessions.get(device.id);
                    if (prevSession && prevSession.infoHash && prevSession.infoHash !== cleanHash) {
                        activeCastSessions.delete(device.id);
                        stopStreamingTorrent(prevSession.infoHash);
                    }

                    if (device.type === 'cinelar-web' || tvWebReceivers.has(device.id)) {
                        const webRec = tvWebReceivers.get(device.id);
                        const webStreamUrl = resolvedLocalFile
                            ? `${lanBase}/api/local/stream?file=${encodeURIComponent(resolvedLocalFile)}`
                            : cleanHash
                            ? `${lanBase}/api/stream/${cleanHash}?magnet=${encodeURIComponent(cleanMagnet)}${!isNaN(cleanFileIdx) ? `&fileIdx=${cleanFileIdx}` : ''}`
                            : streamUrl;

                        webRec.commands.push({
                            commandId: Date.now(),
                            action: 'play',
                            streamConfig: {
                                id: cleanHash || resolvedLocalFile || title,
                                title,
                                poster,
                                streamUrl: webStreamUrl,
                                subtitleUrl: resolvedSubtitleUrl,
                                infoHash: cleanHash || null,
                                isLocal: Boolean(isLocal && resolvedLocalFile),
                                filePath: resolvedLocalFile || '',
                                duration: Number(clientDuration) || 0,
                                resumePosition: Number(resumePosition) || 0
                            }
                        });
                        const session = {
                            deviceId: device.id,
                            deviceName: webRec.name,
                            deviceType: 'cinelar-web',
                            title,
                            poster,
                            infoHash: cleanHash || null,
                            duration: Number(clientDuration) || 0,
                            startedAt: Date.now(),
                            updatedAt: Date.now(),
                            transportState: 'PLAYING'
                        };
                        activeCastSessions.set(device.id, session);
                        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({ success: true, session }));
                        return;
                    }

                    // Modo DLNA Smart TV (Toshiba/VIDAA, Samsung, LG, etc.)
                    let dlnaMediaUrl = '';
                    let dlnaMimeType = 'video/mp4';
                    let detectedDuration = Number(clientDuration) || 0;

                    if (resolvedLocalFile) {
                        const isMkv = /\.mkv$/i.test(resolvedLocalFile);
                        const isMp4 = /\.(mp4|m4v)$/i.test(resolvedLocalFile);
                        const useDirect = isMp4 || (isMkv && device.supportsMkv !== false);
                        dlnaMediaUrl = `${lanBase}/api/local/stream?file=${encodeURIComponent(resolvedLocalFile)}${useDirect ? '&direct=1' : ''}`;
                        dlnaMimeType = (isMkv && useDirect) ? 'video/x-matroska' : 'video/mp4';
                        try {
                            const mi = getMediaInfo(resolvedLocalFile);
                            if (mi?.duration > 0) detectedDuration = mi.duration;
                        } catch (_) {}
                    } else if (cleanHash && cleanMagnet) {
                        // Pré-carrega metadados + primeira peça crítica antes de enviar URL para a TV
                        let torrent = getActiveTorrent(cleanHash);
                        if (!torrent) {
                            const cacheDir = getStreamCacheDir(cleanHash);
                            const enrichedCastMagnet = enrichMagnetWithTrackers(cleanMagnet);
                            downloadsRegistry.set(cleanHash, {
                                id: cleanHash,
                                title,
                                quality: 'Streaming',
                                status: 'downloading',
                                savePath: cacheDir,
                                createdAt: new Date().toISOString()
                            });
                            torrent = client.add(enrichedCastMagnet, {
                                path: cacheDir,
                                strategy: 'sequential',
                                storeCacheSlots: 96,
                                maxWebConns: 8,
                                announce: extractMagnetTrackers(enrichedCastMagnet)
                            });
                            torrent.on('error', (err) => console.error(`[TV Cast] Torrent error (${cleanHash}):`, err.message));
                        }

                        await new Promise((resolveReady, rejectReady) => {
                            if (torrent.ready && torrent.files?.length > 0) return resolveReady();
                            const timer = setTimeout(() => rejectReady(new Error('Tempo limite aguardando metadados do torrent para enviar à TV.')), 14000);
                            torrent.once('ready', () => { clearTimeout(timer); resolveReady(); });
                        });

                        const videoFile = pickTorrentVideoFile(torrent.files, cleanFileIdx);
                        if (!videoFile) throw new Error('Nenhum arquivo de vídeo encontrado no torrent.');
                        prioritizeVideoForStreaming(torrent, videoFile);

                        // Aguarda um buffer inicial mínimo para resposta instantânea à TV
                        const bufStart = Date.now();
                        while (torrent.downloaded < 262144 && (Date.now() - bufStart) < 8000) {
                            await new Promise(r => setTimeout(r, 250));
                        }

                        const isMkv = /\.mkv$/i.test(videoFile.name);
                        const isMp4 = /\.(mp4|m4v)$/i.test(videoFile.name);
                        const useDirect = isMp4 || (isMkv && device.supportsMkv !== false);
                        dlnaMediaUrl = `${lanBase}/api/stream/${cleanHash}?magnet=${encodeURIComponent(cleanMagnet)}${!isNaN(cleanFileIdx) ? `&fileIdx=${cleanFileIdx}` : ''}&dlna=1${useDirect ? '&direct=1' : ''}`;
                        dlnaMimeType = (isMkv && useDirect) ? 'video/x-matroska' : 'video/mp4';
                    } else if (streamUrl && /^https?:\/\//i.test(streamUrl)) {
                        dlnaMediaUrl = streamUrl;
                    } else {
                        throw new Error('Fonte de vídeo inválida para transmissão na TV.');
                    }

                    const session = {
                        deviceId: device.id,
                        deviceName: device.name,
                        deviceIp: device.ip,
                        deviceType: 'dlna',
                        title,
                        poster,
                        infoHash: cleanHash || null,
                        duration: detectedDuration,
                        startedAt: Date.now(),
                        updatedAt: Date.now(),
                        transportState: 'TRANSITIONING'
                    };
                    activeCastSessions.set(device.id, session);

                    await castMediaToDlna(device, {
                        mediaUrl: dlnaMediaUrl,
                        title,
                        mimeType: dlnaMimeType,
                        subtitleUrl: resolvedSubtitleUrl,
                        poster,
                        startSeconds: Number(resumePosition) || 0
                    });

                    session.transportState = 'PLAYING';
                    session.updatedAt = Date.now();
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: true, session }));
                } catch (err) {
                    console.error('[TV Cast] Erro ao transmitir para TV:', err.message);
                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: false, error: err.message }));
                }
            });
            return;
        }

        if (pathname === '/api/tv/control' && req.method === 'POST') {
            readJsonBody(req, res).then(async (body) => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const { deviceId = '', action = '', value = 0 } = body || {};
                    if (tvWebReceivers.has(deviceId)) {
                        const webRec = tvWebReceivers.get(deviceId);
                        webRec.commands.push({ commandId: Date.now(), action, value });
                        if (action === 'stop') {
                            const prev = activeCastSessions.get(deviceId);
                            activeCastSessions.delete(deviceId);
                            if (prev?.infoHash) stopStreamingTorrent(prev.infoHash);
                        }
                        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({ success: true }));
                        return;
                    }

                    const device = getCachedTvDevice(deviceId);
                    if (!device) {
                        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({ success: false, error: 'TV desconectada.' }));
                        return;
                    }

                    await controlDlna(device, action, value);
                    const session = activeCastSessions.get(deviceId);
                    if (action === 'stop') {
                        activeCastSessions.delete(deviceId);
                        if (session?.infoHash) {
                            setTimeout(() => stopStreamingTorrent(session.infoHash), 1500);
                        }
                    } else if (session) {
                        session.updatedAt = Date.now();
                        if (action === 'pause') session.transportState = 'PAUSED_PLAYBACK';
                        else if (action === 'play') session.transportState = 'PLAYING';
                    }

                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: true }));
                } catch (err) {
                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: false, error: err.message }));
                }
            });
            return;
        }

        if (pathname === '/api/tv/status' && req.method === 'GET') {
            const deviceId = (urlObj.searchParams.get('deviceId') || '').trim();
            const session = deviceId
                ? activeCastSessions.get(deviceId)
                : Array.from(activeCastSessions.values())[0] || null;

            if (!session) {
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ active: false }));
                return;
            }

            if (session.deviceType === 'cinelar-web') {
                const rec = tvWebReceivers.get(session.deviceId);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({
                    active: true,
                    ...session,
                    position: rec?.status?.position || 0,
                    duration: rec?.status?.duration || session.duration || 0,
                    transportState: rec?.status?.transportState || session.transportState || 'PLAYING'
                }));
                return;
            }

            const device = getCachedTvDevice(session.deviceId);
            const liveState = device ? await getDlnaPlaybackState(device) : null;
            if (liveState) {
                session.updatedAt = Date.now();
                session.transportState = liveState.transportState || session.transportState;
                if (liveState.duration > 0) session.duration = liveState.duration;
            }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
                active: true,
                ...session,
                position: liveState?.position || 0,
                duration: liveState?.duration || session.duration || 0,
                volume: liveState?.volume ?? null,
                transportState: liveState?.transportState || session.transportState || 'PLAYING'
            }));
            return;
        }

        // Download Cinelar.wgt (ou MatheusFlix.wgt) for Smart TV
        if ((pathname === '/download/Cinelar.wgt' || pathname === '/download/MatheusFlix.wgt') && (req.method === 'GET' || req.method === 'HEAD')) {
            const wgtPath = [
                path.resolve(__dirname, '..', 'Cinelar-signed.wgt'),
                path.resolve(__dirname, '..', 'Cinelar.wgt'),
                path.resolve(__dirname, '..', 'MatheusFlix-signed.wgt'),
                path.resolve(__dirname, '..', 'MatheusFlix.wgt')
            ].find(p => fs.existsSync(p));

            if (wgtPath) {
                const stat = fs.statSync(wgtPath);
                res.writeHead(200, {
                    'Content-Type': 'application/vnd.tizen.wgt',
                    'Content-Length': stat.size,
                    'Content-Disposition': 'attachment; filename="Cinelar.wgt"'
                });
                if (req.method === 'HEAD') {
                    res.end();
                    return;
                }
                const stream = fs.createReadStream(wgtPath);
                stream.pipe(res);
                return;
            } else {
                res.writeHead(404, { 'Content-Type': 'text/plain' });
                res.end('Cinelar.wgt not found');
                return;
            }
        }

        // Endpoint de legendas locais (SRT/VTT com conversão automática WebVTT para Smart TV e Web)
        if (pathname === '/api/local/subtitle' && (req.method === 'GET' || req.method === 'HEAD')) {
            const queryFile = urlObj.searchParams.get('file') || urlObj.searchParams.get('path');
            if (!queryFile) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Parâmetro file é obrigatório' }));
                return;
            }

            let subPath = path.resolve(queryFile);
            if (!isAllowedMediaPath(subPath)) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Acesso negado fora da pasta de mídia' }));
                return;
            }

            if (!/\.(srt|vtt)$/i.test(subPath)) {
                const baseName = subPath.replace(/\.[^.]+$/, '');
                const candidates = [
                    `${baseName}.srt`,
                    `${baseName}.pt.srt`,
                    `${baseName}.pt-br.srt`,
                    `${baseName}.vtt`,
                    path.join(path.dirname(subPath), 'subs.srt'),
                    path.join(path.dirname(subPath), 'subtitles.srt')
                ];
                const found = candidates.find(c => fs.existsSync(c));
                if (found) subPath = found;
            }

            if (!fs.existsSync(subPath)) {
                res.writeHead(404, { 'Content-Type': 'text/plain' });
                res.end('Legenda não encontrada');
                return;
            }

            try {
                const content = fs.readFileSync(subPath, 'utf8');
                let vttContent = content;
                if (subPath.toLowerCase().endsWith('.srt')) {
                    vttContent = 'WEBVTT\n\n' + content
                        .replace(/\r\n/g, '\n')
                        .replace(/\r/g, '\n')
                        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
                }

                const vttBuffer = Buffer.from(vttContent, 'utf8');
                res.writeHead(200, {
                    'Content-Type': 'text/vtt; charset=utf-8',
                    'Content-Length': vttBuffer.length,
                    'Cache-Control': 'public, max-age=86400'
                });
                if (req.method === 'HEAD') {
                    res.end();
                    return;
                }
                res.end(vttBuffer);
                return;
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'text/plain' });
                res.end('Erro ao ler legenda: ' + err.message);
                return;
            }
        }

        // Status endpoint
        if (pathname === '/api/status' && req.method === 'GET') {
            let freeSpaceGB = null;
            try {
                if (fs.existsSync(SAVE_PATH)) {
                    const st = fs.statfsSync(SAVE_PATH);
                    freeSpaceGB = parseFloat(((st.bfree * st.bsize) / (1024 ** 3)).toFixed(1));
                }
            } catch (_) {}
            res.writeHead(200, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-cache'
            });
            res.end(JSON.stringify({
                name: 'Cinelar',
                version: '2.2.0',
                status: 'online',
                webBuild: getWebBuildInfo(),
                localIp: getLocalIpAddress(),
                port: Number(PORT),
                savePath: SAVE_PATH,
                drivePath: PLATFORM_DOWNLOAD_PATH,
                freeSpaceGB,
                ffmpegAvailable: Boolean(RESOLVED_FFMPEG),
                activeTorrents: client.torrents.length,
                totalDownloads: downloadsRegistry.size,
                downloadSettings: {
                    maxConcurrentDownloads: MAX_CONCURRENT_DOWNLOADS,
                    pauseDownloadsDuringStream,
                    autoCleanOnComplete
                },
                qbittorrentInstalled: fs.existsSync('C:\\Program Files\\qBittorrent\\qbittorrent.exe')
            }));
            return;
        }

        // Download engine & behavior settings
        if (pathname === '/api/settings/downloads' && req.method === 'GET') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
                maxConcurrentDownloads: MAX_CONCURRENT_DOWNLOADS,
                pauseDownloadsDuringStream,
                autoCleanOnComplete,
                savePath: SAVE_PATH
            }));
            return;
        }

        if (pathname === '/api/settings/downloads' && req.method === 'POST') {
            readJsonBody(req, res).then(body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const data = body || {};
                    if (data.maxConcurrentDownloads !== undefined) {
                        const n = parseInt(data.maxConcurrentDownloads, 10);
                        if (!isNaN(n)) {
                            MAX_CONCURRENT_DOWNLOADS = Math.max(1, Math.min(6, n));
                        }
                    }
                    if (typeof data.pauseDownloadsDuringStream === 'boolean') {
                        pauseDownloadsDuringStream = data.pauseDownloadsDuringStream;
                        if (!pauseDownloadsDuringStream) {
                            resumeStreamPausedDownloads();
                        }
                    }
                    if (typeof data.autoCleanOnComplete === 'boolean') {
                        autoCleanOnComplete = data.autoCleanOnComplete;
                    }
                    saveServerConfig();
                    setImmediate(processDownloadQueue);
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({
                        success: true,
                        maxConcurrentDownloads: MAX_CONCURRENT_DOWNLOADS,
                        pauseDownloadsDuringStream,
                        autoCleanOnComplete
                    }));
                } catch (err) {
                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ error: err.message }));
                }
            });
            return;
        }

        // Save Path settings endpoint
        if (pathname === '/api/settings/save-path' && req.method === 'GET') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ savePath: SAVE_PATH }));
            return;
        }

        if (pathname === '/api/settings/save-path' && req.method === 'POST') {
            readJsonBody(req, res).then(body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const data = body;
                    let newPath = (data.savePath || '').trim();
                    if (!newPath) {
                        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({ error: 'Caminho de pasta inválido.' }));
                        return;
                    }
                    newPath = path.normalize(newPath);
                    if (!fs.existsSync(newPath)) {
                        fs.mkdirSync(newPath, { recursive: true });
                    }
                    SAVE_PATH = newPath;
                    PLATFORM_DOWNLOAD_PATH = resolveGoogleDrivePath();
                    saveServerConfig();
                    try {
                        invalidateLocalCache();
                        invalidateLocalSetsCache();
                        scanLocalMovies(SAVE_PATH);
                    } catch (_) {}
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: true, savePath: SAVE_PATH }));
                } catch (err) {
                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ error: err.message }));
                }
            });
            return;
        }

        // User Favorites & Continuar Assistindo (Netflix style)
        if (pathname === '/api/user/favorites' && req.method === 'GET') {
            const userId = urlObj.searchParams.get('userId') || 'default';
            const favorites = getUserFavorites(userId);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ favorites }));
            return;
        }

        if (pathname === '/api/user/favorites/check' && req.method === 'GET') {
            const userId = urlObj.searchParams.get('userId') || 'default';
            const movieId = urlObj.searchParams.get('movieId');
            const favorite = isUserFavorite(userId, movieId);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ favorite }));
            return;
        }

        if (pathname === '/api/user/favorites/toggle' && req.method === 'POST') {
            readJsonBody(req, res).then(body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const data = body;
                    const { userId = 'default', movie } = data;
                    const result = toggleUserFavorite(userId, movie);
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify(result));
                } catch (e) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: e.message }));
                }
            });
            return;
        }

        if (pathname === '/api/user/history' && req.method === 'GET') {
            const userId = urlObj.searchParams.get('userId') || 'default';
            const history = getWatchHistory(userId);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ history }));
            return;
        }

        if (pathname === '/api/user/history' && req.method === 'DELETE') {
            const movieId = urlObj.searchParams.get('movieId');
            const userId = urlObj.searchParams.get('userId') || 'default';
            if (movieId) {
                deleteWatchHistory(userId, movieId);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: true, message: 'Filme removido de Continuar Assistindo' }));
            } else {
                clearAllUserWatchHistory(userId);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: true, message: 'Histórico de exibição limpo com sucesso' }));
            }
            return;
        }

        if (pathname === '/api/user/progress' && req.method === 'POST') {
            readJsonBody(req, res).then(body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const data = body;
                    const { userId = 'default', movieId, title, poster, position, duration } = data;
                    updateWatchProgress(userId, movieId, title, poster, position, duration);
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: true }));
                } catch (e) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: e.message }));
                }
            });
            return;
        }

        // Perfis de usuários estilo Netflix (Totalmente sem senhas, nativo no SQLite)
        if (pathname === '/api/user/profiles' && req.method === 'GET') {
            try {
                const profiles = getUserProfiles();
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ profiles }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: e.message }));
            }
            return;
        }

        // Login direto de perfis no backend sem senhas
        if (pathname === '/api/user/profiles/login' && req.method === 'POST') {
            readJsonBody(req, res).then(async body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const data = body;
                    const name = (data.name || '').trim();
                    const profiles = getUserProfiles();
                    let profile = profiles.find(p => p.name.toLowerCase() === name.toLowerCase());
                    if (!profile) {
                        profile = createUserProfile(name || 'Principal');
                    }
                    console.log(`[TorrentService] Perfil ativo: "${profile.name}" (${profile.id})`);
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({
                        success: true,
                        accessToken: `cinelar_${profile.id}`,
                        userId: profile.id,
                        user: { Id: profile.id, Name: profile.name },
                        serverId: 'cinelar_local'
                    }));
                } catch (err) {
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: err.message }));
                }
            });
            return;
        }

        if (pathname === '/api/user/profiles/create' && req.method === 'POST') {
            readJsonBody(req, res).then(async body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const data = body;
                    const name = (data.name || '').trim();
                    if (!name) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'Nome de perfil inválido' }));
                        return;
                    }
                    const profile = createUserProfile(name);
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: true, profile }));
                } catch (e) {
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: e.message }));
                }
            });
            return;
        }

        // Genres endpoint
        if (pathname === '/api/genres' && req.method === 'GET') {
            const genres = getGenresSummary();
            res.writeHead(200, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'private, max-age=300'
            });
            res.end(JSON.stringify({ genres }));
            return;
        }

        // AI Movie Search & Semantic Recommendations
        if ((pathname === '/api/ai/search' || pathname === '/api/ai-search') && (req.method === 'GET' || req.method === 'POST')) {
            let query = urlObj.searchParams.get('q') || urlObj.searchParams.get('prompt') || '';

            const handleAi = async (qText) => {
                if (!qText) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: 'Query parameter q or prompt is required' }));
                    return;
                }
                try {
                    const result = await askAiMovieRecommendations(qText);
                    const movies = Array.isArray(result) ? result : (result.movies || []);
                    const reasoning = result.reasoning || '';
                    await markLocalMoviesInList(movies);
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ query: qText, movies, reasoning }));
                } catch (err) {
                    console.error('[TorrentService] AI search error:', err.message);
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: err.message }));
                }
            };

            if (req.method === 'POST') {
                readJsonBody(req, res).then(body => {
                    if (body === BODY_READ_FAILED) return;
                    handleAi(body?.prompt || body?.q || query);
                });
            } else {
                handleAi(query);
            }
            return;
        }

        // Unified Catalog Search & Filtering (Movies + Series)
        if ((pathname === '/api/movies' || pathname === '/api/catalog') && req.method === 'GET') {
            const type = urlObj.searchParams.get('type') || 'movie';
            const q = urlObj.searchParams.get('q') || '';
            const genre = urlObj.searchParams.get('genre') || 'all';
            const year = urlObj.searchParams.get('year') || 'all';
            const sort = urlObj.searchParams.get('sort') || 'trending';
            const limit = parseInt(urlObj.searchParams.get('limit'), 10) || 40;
            const offset = parseInt(urlObj.searchParams.get('offset'), 10) || 0;

            if (type === 'series') {
                try {
                    let seriesUrl;
                    const cleanQ = q.trim();
                    if (cleanQ.length > 0) {
                        seriesUrl = `https://v3-cinemeta.strem.io/catalog/series/top/search=${encodeURIComponent(cleanQ)}.json`;
                    } else if (genre && genre !== 'all') {
                        seriesUrl = `https://v3-cinemeta.strem.io/catalog/series/top/genre=${encodeURIComponent(genre)}.json`;
                    } else {
                        seriesUrl = 'https://cinemeta-catalogs.strem.io/top/catalog/series/top.json';
                    }

                    console.log(`[TorrentService] Buscando catálogo de séries em: ${seriesUrl}`);
                    const cinemeta = await fetchJson(seriesUrl);
                    let metas = (cinemeta?.metas || []).map(m => ({
                        id: m.imdb_id || m.id,
                        imdb_id: m.imdb_id || m.id,
                        title: m.name,
                        name: m.name,
                        year: m.releaseInfo || m.year,
                        poster: m.poster,
                        backdrop: m.background || m.poster,
                        description: m.description,
                        genres: Array.isArray(m.genres) ? m.genres.join(', ') : (m.genres || 'Série'),
                        rating: m.imdbRating || (m.popularities?.moviedb ? (m.popularities.moviedb / 10).toFixed(1) : '8.0'),
                        type: 'series',
                        isSeries: true
                    }));

                    const total = metas.length;
                    if (offset > 0 || metas.length > limit) {
                        metas = metas.slice(offset, offset + limit);
                    }

                    await markLocalMoviesInList(metas);
                    res.writeHead(200, {
                        'Content-Type': 'application/json; charset=utf-8',
                        'Cache-Control': 'private, max-age=30'
                    });
                    res.end(JSON.stringify({
                        movies: metas,
                        total,
                        limit,
                        offset,
                        type: 'series'
                    }));
                    return;
                } catch (e) {
                    console.error('[TorrentService] Erro ao buscar séries:', e.message);
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ movies: [], total: 0, limit, offset, type: 'series', error: e.message }));
                    return;
                }
            }

            const results = searchCatalog({ q, genre, year, sort, limit, offset });

            // If empty and search query provided, try live search
            if (results.movies.length === 0 && q.trim().length > 1) {
                try {
                    const searchUrl = `https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodeURIComponent(q)}.json`;
                    const cinemeta = await fetchJson(searchUrl);
                    if (cinemeta?.metas && Array.isArray(cinemeta.metas)) {
                        cinemeta.metas.forEach(m => upsertMovie(m));
                        // Re-query
                        const freshResults = searchCatalog({ q, genre, year, sort, limit, offset });
                        await markLocalMoviesInList(freshResults.movies);
                        res.writeHead(200, {
                            'Content-Type': 'application/json; charset=utf-8',
                            'Cache-Control': 'private, max-age=120'
                        });
                        res.end(JSON.stringify(freshResults));
                        return;
                    }
                } catch (e) {
                    // Fall through to existing results
                }
            }

            await markLocalMoviesInList(results.movies);
            res.writeHead(200, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'private, max-age=120'
            });
            res.end(JSON.stringify(results));
            return;
        }

        // Metadados de Séries (Temporadas e Episódios)
        if (pathname === '/api/series/meta' && req.method === 'GET') {
            const id = urlObj.searchParams.get('id') || urlObj.searchParams.get('imdbId');
            if (!id) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Parameter id is required' }));
                return;
            }
            try {
                const metaUrl = `https://v3-cinemeta.strem.io/meta/series/${encodeURIComponent(id)}.json`;
                console.log(`[TorrentService] Buscando temporadas/episódios da série: ${id}`);
                const data = await fetchJson(metaUrl);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify(data));
                return;
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message }));
                return;
            }
        }

        // Torrents para Temporada Completa (Season Packs)
        if (pathname === '/api/series/season-torrents' && req.method === 'GET') {
            const imdb = urlObj.searchParams.get('imdb') || urlObj.searchParams.get('imdbId');
            const season = urlObj.searchParams.get('season') || '1';
            const sNum = parseInt(season, 10) || 1;
            const titleParam = (urlObj.searchParams.get('title') || '').trim();

            if (!imdb) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Parameter imdb is required' }));
                return;
            }

            try {
                const streamPath = `series/${imdb}:${sNum}:1`;
                console.log(`[TorrentService] Buscando Season Packs e torrents para temporada ${sNum} da série: ${imdb}`);

                const [allStreamsRes, ptStreamsRes] = await Promise.allSettled([
                    fetchJson(`https://torrentio.strem.fun/stream/${streamPath}.json`),
                    fetchJson(`https://torrentio.strem.fun/language=portuguese/stream/${streamPath}.json`)
                ]);

                const streamsMap = new Map();
                const addStream = (s) => {
                    const hashMatch = (s.infoHash || s.url || '').match(/([a-fA-F0-9]{40})/i);
                    const hash = hashMatch ? hashMatch[1].toLowerCase() : (s.infoHash || '');
                    if (!hash || streamsMap.has(hash)) return;

                    const titleStr = s.title || '';
                    const nameStr = s.name || '';
                    const full = `${nameStr} ${titleStr}`;

                    const isSeasonPack = /(completa|complete|temporada[\s\.\-_]*\d+|season[\s\.\-_]*\d+|\bS\d+[\s\.\-_]*complete)/i.test(full)
                        || (/([0-9]+(\.[0-9]+)?\s*GB)/i.test(titleStr) && parseFloat(titleStr.match(/([0-9]+(\.[0-9]+)?)\s*GB/i)?.[1] || '0') > 3.5);

                    let quality = '1080p Full HD';
                    const isCam = /\b(cam|hdcam|camrip|telesync|ts|telecine|tc|screener|scr|dvdscr)\b/i.test(full);
                    if (isCam) quality = 'HDCAM (Cinema)';
                    else if (/4k|2160p|uhd/i.test(full)) quality = '4K UHD';
                    else if (/1080p|fhd/i.test(full)) quality = '1080p Full HD';
                    else if (/720p/i.test(full)) quality = '720p HD';
                    else if (/480p|sd/i.test(full)) quality = '480p SD';

                    const isPt = /dublado|dual|nacional|portuguese|português|brasil|pt-br/i.test(full) || /(?:\uD83C\uDDE7\uD83C\uDDF7|\uD83C\uDDF5\uD83C\uDDF9)/.test(full);

                    const { seeders, size, provider } = parseTorrentioStreamMetadata(s);
                    let magnet = '';
                    if (s.infoHash) {
                        magnet = buildMagnet(hash, titleParam ? `${titleParam} S${String(sNum).padStart(2, '0')}` : 'Temporada');
                    }

                    streamsMap.set(hash, {
                        id: hash,
                        infoHash: hash,
                        name: nameStr,
                        title: titleStr,
                        label: titleStr.split('\n')[0] || titleStr,
                        size: size || titleStr.match(/([0-9]+(\.[0-9]+)?\s*(GB|MB))/i)?.[0] || '',
                        quality,
                        seeders,
                        provider,
                        magnet,
                        isPt,
                        isDubbed: /dublado|dual/i.test(full),
                        isSeasonPack
                    });
                };

                if (ptStreamsRes.status === 'fulfilled' && ptStreamsRes.value?.streams) {
                    ptStreamsRes.value.streams.forEach(addStream);
                }
                if (allStreamsRes.status === 'fulfilled' && allStreamsRes.value?.streams) {
                    allStreamsRes.value.streams.forEach(addStream);
                }

                const all = Array.from(streamsMap.values());
                const seasonPacks = all.filter(s => s.isSeasonPack);

                res.writeHead(200, {
                    'Content-Type': 'application/json; charset=utf-8',
                    'Cache-Control': 'private, max-age=120'
                });
                res.end(JSON.stringify({
                    season: sNum,
                    seasonPacks: seasonPacks.length > 0 ? seasonPacks : all,
                    allStreams: all,
                    totalPacks: seasonPacks.length
                }));
                return;
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message, seasonPacks: [] }));
                return;
            }
        }

        // Iniciar Download de Temporada Completa em Pasta Organizada da Série
        if (pathname === '/api/series/download-season' && req.method === 'POST') {
            readJsonBody(req, res).then(async body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const data = body;
                    const { imdbId, seriesName, season, magnet, quality, episodes, destination } = data;
                    const sNum = parseInt(season, 10) || 1;
                    const cleanSeries = (seriesName || 'Série').replace(/[\\/:*?"<>|]/g, '').trim();
                    const sStr = `Temporada ${String(sNum).padStart(2, '0')}`;
                    const isDriveTarget = destination === 'drive' || destination === 'gdrive';
                    const baseSeries = isDriveTarget ? path.join(PLATFORM_DOWNLOAD_PATH, 'Series') : path.join(SAVE_PATH, 'Series');
                    const targetPath = path.join(baseSeries, cleanSeries, sStr);

                    if (!fs.existsSync(targetPath)) {
                        fs.mkdirSync(targetPath, { recursive: true });
                    }

                    if (magnet) {
                        const hashMatch = magnet.match(/btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/i);
                        const infoHash = hashMatch ? hashMatch[1].toLowerCase() : null;

                        if (!infoHash) {
                            res.writeHead(400, { 'Content-Type': 'application/json' });
                            res.end(JSON.stringify({ error: 'Invalid magnet link' }));
                            return;
                        }

                        const existing = getActiveTorrent(infoHash);
                        if (!existing) {
                            const metaItem = {
                                id: infoHash,
                                imdbId: imdbId || '',
                                title: `${cleanSeries} - Temporada ${sNum} Completa`,
                                quality: quality || '1080p',
                                magnet: enrichMagnetWithTrackers(magnet),
                                category: 'series',
                                groupName: cleanSeries,
                                isSeries: true,
                                seriesName: cleanSeries,
                                season: sNum,
                                destination: isDriveTarget ? 'drive' : 'local',
                                destinationPath: isDriveTarget ? `Google Drive\\Series\\${cleanSeries}\\${sStr}` : `Series\\${cleanSeries}\\${sStr}`,
                                savePath: targetPath,
                                saveLocation: isDriveTarget ? 'Google Drive (G:\\Meu Drive\\cinelar)' : 'Pasta Local (D:\\Filmes)',
                                status: 'queued',
                                createdAt: new Date().toISOString()
                            };
                            downloadsRegistry.set(infoHash, metaItem);
                            enqueueOrStartDownload(metaItem);
                            persistDownloads();
                        }

                        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({
                            success: true,
                            message: `Download da Temporada ${sNum} de ${cleanSeries} iniciado!`,
                            savePath: targetPath,
                            destinationPath: `Cinelar\\Series\\${cleanSeries}\\${sStr}`
                        }));
                        return;
                    }

                    // Download em lote de episódios individuais
                    let enqueued = 0;
                    if (Array.isArray(episodes) && episodes.length > 0) {
                        for (const ep of episodes) {
                            if (ep.magnet) {
                                const hashMatch = ep.magnet.match(/btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/i);
                                const epHash = hashMatch ? hashMatch[1].toLowerCase() : null;
                                if (epHash && !getActiveTorrent(epHash)) {
                                    const epNum = ep.number || ep.episode || 1;
                                    const epTitle = `${cleanSeries} S${String(sNum).padStart(2, '0')}E${String(epNum).padStart(2, '0')}`;
                                    const metaItem = {
                                        id: epHash,
                                        imdbId: imdbId || '',
                                        title: epTitle,
                                        quality: ep.quality || quality || '1080p',
                                        magnet: enrichMagnetWithTrackers(ep.magnet),
                                        category: 'series',
                                        groupName: cleanSeries,
                                        isSeries: true,
                                        seriesName: cleanSeries,
                                        season: sNum,
                                        episode: epNum,
                                        destination: isDriveTarget ? 'drive' : 'local',
                                        destinationPath: isDriveTarget ? `Google Drive\\Series\\${cleanSeries}\\${sStr}` : `Series\\${cleanSeries}\\${sStr}`,
                                        savePath: targetPath,
                                        saveLocation: isDriveTarget ? 'Google Drive (G:\\Meu Drive\\cinelar)' : 'Pasta Local (D:\\Filmes)',
                                        status: 'queued',
                                        createdAt: new Date().toISOString()
                                    };
                                    downloadsRegistry.set(epHash, metaItem);
                                    enqueueOrStartDownload(metaItem);
                                    enqueued++;
                                }
                            }
                        }
                        persistDownloads();
                    }

                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({
                        success: true,
                        enqueued,
                        message: `${enqueued} episódios da Temporada ${sNum} colocados para download!`,
                        savePath: targetPath,
                        destinationPath: `Cinelar\\Series\\${cleanSeries}\\${sStr}`
                    }));
                } catch (e) {
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: e.message }));
                }
            });
            return;
        }

        // Iniciar Download de Todas as Temporadas ou Todos os Episódios da Série
        if (pathname === '/api/series/download-all' && req.method === 'POST') {
            readJsonBody(req, res).then(async body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const data = body;
                    const { imdbId, seriesName, preferredQuality, seasons, destination } = data;
                    if (!imdbId) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'imdbId is required' }));
                        return;
                    }
                    const cleanSeries = (seriesName || 'Série').replace(/[\\/:*?"<>|]/g, '').trim();
                    const isDriveTarget = destination === 'drive' || destination === 'gdrive';
                    const baseSeries = isDriveTarget ? path.join(PLATFORM_DOWNLOAD_PATH, 'Series') : path.join(SAVE_PATH, 'Series');

                    let seasonsToDownload = Array.isArray(seasons) && seasons.length > 0 ? seasons : [];
                    if (seasonsToDownload.length === 0) {
                        const metaUrl = `https://v3-cinemeta.strem.io/meta/series/${encodeURIComponent(imdbId)}.json`;
                        const metaRes = await fetchJson(metaUrl);
                        const videos = metaRes?.meta?.videos || [];
                        const setS = new Set(videos.map(v => v.season).filter(s => s > 0));
                        seasonsToDownload = Array.from(setS).sort((a, b) => a - b);
                    }

                    if (seasonsToDownload.length === 0) {
                        seasonsToDownload = [1];
                    }

                    console.log(`[TorrentService] Iniciando download de todas as temporadas (${seasonsToDownload.join(', ')}) para série "${cleanSeries}" (${imdbId}) destino: ${isDriveTarget ? 'Google Drive' : 'Pasta Local'}`);

                    const queuedSeasons = [];
                    for (const sNum of seasonsToDownload) {
                        try {
                            const sStr = `Temporada ${String(sNum).padStart(2, '0')}`;
                            const targetPath = path.join(baseSeries, cleanSeries, sStr);
                            if (!fs.existsSync(targetPath)) {
                                fs.mkdirSync(targetPath, { recursive: true });
                            }

                            const streamPath = `series/${imdbId}:${sNum}:1`;
                            const [allStreamsRes, ptStreamsRes] = await Promise.allSettled([
                                fetchJson(`https://torrentio.strem.fun/stream/${streamPath}.json`),
                                fetchJson(`https://torrentio.strem.fun/language=portuguese/stream/${streamPath}.json`)
                            ]);

                            const streamsMap = new Map();
                            const addStream = (s) => {
                                const hashMatch = (s.infoHash || s.url || '').match(/([a-fA-F0-9]{40})/i);
                                const hash = hashMatch ? hashMatch[1].toLowerCase() : (s.infoHash || '');
                                if (!hash || streamsMap.has(hash)) return;

                                const titleStr = s.title || '';
                                const nameStr = s.name || '';
                                const full = `${nameStr} ${titleStr}`;

                                const isSeasonPack = /(completa|complete|temporada[\s\.\-_]*\d+|season[\s\.\-_]*\d+|\bS\d+[\s\.\-_]*complete)/i.test(full)
                                    || (/([0-9]+(\.[0-9]+)?\s*GB)/i.test(titleStr) && parseFloat(titleStr.match(/([0-9]+(\.[0-9]+)?)\s*GB/i)?.[1] || '0') > 3.5);

                                let quality = '1080p Full HD';
                                if (/4k|2160p|uhd/i.test(full)) quality = '4K UHD';
                                else if (/1080p|fhd/i.test(full)) quality = '1080p Full HD';
                                else if (/720p/i.test(full)) quality = '720p HD';
                                else if (/480p|sd/i.test(full)) quality = '480p SD';

                                const isPt = /dublado|dual|nacional|portuguese|português|brasil|pt-br/i.test(full);
                                const { seeders } = parseTorrentioStreamMetadata(s);

                                streamsMap.set(hash, {
                                    id: hash,
                                    infoHash: hash,
                                    title: titleStr,
                                    quality,
                                    seeders,
                                    magnet: buildMagnet(hash, `${cleanSeries} S${String(sNum).padStart(2, '0')}`),
                                    isPt,
                                    isSeasonPack
                                });
                            };

                            if (ptStreamsRes.status === 'fulfilled' && ptStreamsRes.value?.streams) {
                                ptStreamsRes.value.streams.forEach(addStream);
                            }
                            if (allStreamsRes.status === 'fulfilled' && allStreamsRes.value?.streams) {
                                allStreamsRes.value.streams.forEach(addStream);
                            }

                            const all = Array.from(streamsMap.values()).sort((a, b) => (b.seeders || 0) - (a.seeders || 0));
                            const pack = all.find(s => s.isSeasonPack && s.isPt) || all.find(s => s.isSeasonPack) || all[0];
                            if (pack && pack.infoHash) {
                                const existing = getActiveTorrent(pack.infoHash);
                                if (!existing) {
                                    const metaItem = {
                                        id: pack.infoHash,
                                        imdbId,
                                        title: `${cleanSeries} - Temporada ${sNum} Completa`,
                                        quality: pack.quality || preferredQuality || '1080p',
                                        magnet: pack.magnet,
                                        category: 'series',
                                        groupName: cleanSeries,
                                        isSeries: true,
                                        seriesName: cleanSeries,
                                        season: sNum,
                                        destination: isDriveTarget ? 'drive' : 'local',
                                        destinationPath: isDriveTarget ? `Google Drive\\Series\\${cleanSeries}\\${sStr}` : `Series\\${cleanSeries}\\${sStr}`,
                                        savePath: targetPath,
                                        saveLocation: isDriveTarget ? 'Google Drive (G:\\Meu Drive\\cinelar)' : 'Pasta Local (D:\\Filmes)',
                                        status: 'queued',
                                        createdAt: new Date().toISOString()
                                    };
                                    downloadsRegistry.set(pack.infoHash, metaItem);
                                    enqueueOrStartDownload(metaItem);
                                }
                                queuedSeasons.push({ season: sNum, infoHash: pack.infoHash, quality: pack.quality });
                            }
                        } catch (errSeason) {
                            console.error(`[TorrentService] Erro ao buscar torrents para temporada ${sNum}:`, errSeason.message);
                        }
                    }

                    persistDownloads();

                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({
                        success: true,
                        seriesName: cleanSeries,
                        seasonsQueued: queuedSeasons.length,
                        details: queuedSeasons,
                        message: `${queuedSeasons.length} temporadas de "${cleanSeries}" foram adicionadas à fila de downloads!`
                    }));
                } catch (e) {
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: e.message }));
                }
            });
            return;
        }

        // =====================================================================
        // FRANQUIAS COMPLETAS (Catálogo, Detecção por Filme e Download em Lote)
        // =====================================================================

        const getUnifiedLocalMoviesForFranchiseStatus = async () => {
            let localList = [];
            try {
                localList = await getLocalLibrary(SAVE_PATH, false, getActiveDownloadingPaths());
            } catch (_) {}
            let driveList = [];
            try {
                if (PLATFORM_DOWNLOAD_PATH && fs.existsSync(PLATFORM_DOWNLOAD_PATH)) {
                    const normSave = path.resolve(SAVE_PATH).toLowerCase();
                    const normPlatform = path.resolve(PLATFORM_DOWNLOAD_PATH).toLowerCase();
                    if (normPlatform !== normSave && !normPlatform.startsWith(normSave + path.sep)) {
                        driveList = (await getLocalLibrary(PLATFORM_DOWNLOAD_PATH, false, getActiveDownloadingPaths()))
                            .map(m => ({ ...m, isDrive: true, isCloud: true }));
                    }
                }
            } catch (_) {}
            return [...localList, ...driveList].filter(m => m && (m.filePath || m.videoPath) && fs.existsSync(m.filePath || m.videoPath));
        };

        const enrichFranchiseWithStatus = (franchise, unifiedLocals = []) => {
            if (!franchise) return null;

            const localByImdb = new Map();
            const localByTitle = new Map();
            for (const lm of unifiedLocals) {
                const lid = String(lm.imdbId || lm.imdb_id || '').toLowerCase().trim();
                if (lid && lid.startsWith('tt') && !localByImdb.has(lid)) {
                    localByImdb.set(lid, lm);
                }
                for (const cand of [lm.title, lm.cleanName, lm.originalTitle, lm.original_title]) {
                    const norm = normalizeText(cand);
                    if (norm && norm.length >= 2) {
                        if (!localByTitle.has(norm)) localByTitle.set(norm, []);
                        localByTitle.get(norm).push(lm);
                    }
                }
            }

            const downloadsByImdb = new Map();
            const downloadsByTitle = new Map();
            for (const d of downloadsRegistry.values()) {
                if (!d || d.quality === 'Streaming') continue;
                const did = String(d.imdbId || '').toLowerCase().trim();
                if (did && did.startsWith('tt') && !downloadsByImdb.has(did)) {
                    downloadsByImdb.set(did, d);
                }
                const normTitle = normalizeText(d.title);
                if (normTitle && !downloadsByTitle.has(normTitle)) {
                    downloadsByTitle.set(normTitle, d);
                }
            }

            let localCount = 0;
            let downloadingCount = 0;

            const enrichedMovies = (franchise.movies || []).map((m, idx) => {
                const imdbKey = String(m.imdbId || m.id || '').toLowerCase().trim();
                let matchedLocal = imdbKey ? localByImdb.get(imdbKey) : null;
                if (!matchedLocal) {
                    for (const cand of [m.title, m.originalTitle]) {
                        const norm = normalizeText(cand);
                        const list = norm ? localByTitle.get(norm) : null;
                        if (list && list.length > 0) {
                            matchedLocal = list.find(lm => {
                                if (m.year && lm.year) {
                                    return Math.abs(parseInt(m.year, 10) - parseInt(lm.year, 10)) <= 1;
                                }
                                return true;
                            }) || null;
                            if (matchedLocal) break;
                        }
                    }
                }

                let matchedDl = imdbKey ? downloadsByImdb.get(imdbKey) : null;
                if (!matchedDl) {
                    for (const cand of [m.title, m.originalTitle]) {
                        const norm = normalizeText(cand);
                        if (norm && downloadsByTitle.has(norm)) {
                            matchedDl = downloadsByTitle.get(norm);
                            break;
                        }
                    }
                }

                let dlProgress = null;
                let dlStatus = null;
                let dlId = null;
                if (matchedDl) {
                    const activeTorrent = getActiveTorrent(matchedDl.id);
                    const isDone = Boolean(activeTorrent?.done || matchedDl.status === 'completed' || (matchedDl.progress && matchedDl.progress >= 100));
                    dlStatus = isDone ? 'completed' : (matchedDl.status === 'error' ? 'error' : (matchedDl.isPaused || matchedDl.status === 'paused' ? 'paused' : 'downloading'));
                    dlProgress = isDone ? 100 : (activeTorrent ? parseFloat((activeTorrent.progress * 100).toFixed(1)) : (matchedDl.progress || 0));
                    dlId = matchedDl.id;
                }

                const isLocal = Boolean(matchedLocal || dlStatus === 'completed');
                const isDrive = Boolean(matchedLocal?.isDrive || matchedLocal?.isCloud || (matchedDl?.destination === 'drive'));
                const isDownloading = Boolean(!isLocal && matchedDl && (dlStatus === 'downloading' || dlStatus === 'paused'));

                if (isLocal) localCount++;
                else if (isDownloading) downloadingCount++;

                return {
                    ...m,
                    order: idx + 1,
                    isLocal,
                    isDrive,
                    filePath: matchedLocal?.filePath || matchedLocal?.videoPath || '',
                    videoPath: matchedLocal?.videoPath || matchedLocal?.filePath || '',
                    streamUrl: matchedLocal?.streamUrl || '',
                    quality: matchedLocal?.quality || matchedDl?.quality || '',
                    isDownloading,
                    downloadStatus: dlStatus,
                    downloadProgress: dlProgress,
                    downloadId: dlId
                };
            });

            const totalCount = enrichedMovies.length;
            const missingCount = Math.max(0, totalCount - localCount - downloadingCount);

            return {
                ...franchise,
                totalCount,
                localCount,
                downloadingCount,
                missingCount,
                poster: franchise.poster || enrichedMovies[0]?.poster || '',
                backdrop: franchise.backdrop || enrichedMovies[0]?.backdrop || enrichedMovies[0]?.poster || '',
                movies: enrichedMovies
            };
        };

        // Listar ou buscar franquias disponíveis
        if (pathname === '/api/franchises' && req.method === 'GET') {
            try {
                const q = (urlObj.searchParams.get('q') || '').trim();
                const category = (urlObj.searchParams.get('category') || '').trim();
                let list = q ? searchFranchises(q) : getAllFranchises();
                if (category && category !== 'all' && category !== 'Todas') {
                    const catNorm = normalizeText(category);
                    list = list.filter(f => normalizeText(f.category) === catNorm);
                }

                const unifiedLocals = await getUnifiedLocalMoviesForFranchiseStatus();
                const enriched = list.map(f => enrichFranchiseWithStatus(f, unifiedLocals));

                sendJsonResponse(req, res, 200, {
                    franchises: enriched,
                    total: enriched.length
                }, 'private, max-age=15');
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message, franchises: [] }));
            }
            return;
        }

        // Descobrir franquia a qual um filme pertence (para exibir no modal de detalhes)
        if (pathname === '/api/franchises/for-movie' && req.method === 'GET') {
            try {
                const imdbId = (urlObj.searchParams.get('imdbId') || urlObj.searchParams.get('id') || '').trim();
                const title = (urlObj.searchParams.get('title') || '').trim();
                const originalTitle = (urlObj.searchParams.get('originalTitle') || '').trim();

                const found = await findFranchiseForMovie({ imdbId, title, originalTitle });
                if (!found?.franchise) {
                    sendJsonResponse(req, res, 200, { franchise: null, relatedFranchises: [] }, 'private, max-age=60');
                    return;
                }

                const unifiedLocals = await getUnifiedLocalMoviesForFranchiseStatus();
                const franchise = enrichFranchiseWithStatus(found.franchise, unifiedLocals);
                const relatedFranchises = (found.relatedFranchises || []).map(rf => enrichFranchiseWithStatus(rf, unifiedLocals));

                sendJsonResponse(req, res, 200, {
                    franchise,
                    relatedFranchises
                }, 'private, max-age=20');
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message, franchise: null, relatedFranchises: [] }));
            }
            return;
        }

        // Obter detalhes de uma franquia específica pelo ID
        if (pathname.startsWith('/api/franchises/') && pathname !== '/api/franchises/download' && pathname !== '/api/franchises/for-movie' && req.method === 'GET') {
            try {
                const id = decodeURIComponent(pathname.replace('/api/franchises/', '')).trim();
                const rawFranchise = getFranchiseById(id);
                if (!rawFranchise) {
                    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ error: 'Franquia não encontrada' }));
                    return;
                }
                const unifiedLocals = await getUnifiedLocalMoviesForFranchiseStatus();
                const franchise = enrichFranchiseWithStatus(rawFranchise, unifiedLocals);
                sendJsonResponse(req, res, 200, { franchise }, 'private, max-age=15');
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message }));
            }
            return;
        }

        // Iniciar download de franquia completa (ou filmes selecionados da franquia)
        if (pathname === '/api/franchises/download' && req.method === 'POST') {
            readJsonBody(req, res).then(async body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const {
                        franchiseId = '',
                        franchiseName = '',
                        imdbIds = null,
                        movies: customMovies = null,
                        preferredQuality = '1080p',
                        audioPreference = 'pt-br',
                        destination = 'local',
                        skipExisting = true,
                        forceDrive = false
                    } = body || {};

                    const catalogFranchise = franchiseId ? getFranchiseById(franchiseId) : null;
                    const resolvedName = (franchiseName || catalogFranchise?.name || 'Franquia').replace(/[\\/:*?"<>|]/g, '').trim();
                    let sourceMovies = Array.isArray(customMovies) && customMovies.length > 0
                        ? customMovies
                        : (catalogFranchise?.movies || []);

                    if (Array.isArray(imdbIds) && imdbIds.length > 0 && sourceMovies.length > 0) {
                        const wantedSet = new Set(imdbIds.map(id => String(id).trim().toLowerCase()));
                        sourceMovies = sourceMovies.filter(m => wantedSet.has(String(m.imdbId || m.id || '').trim().toLowerCase()));
                    }

                    if (!sourceMovies || sourceMovies.length === 0) {
                        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({ success: false, error: 'Nenhum filme informado para download da franquia.' }));
                        return;
                    }

                    let isDriveTarget = destination === 'drive' || destination === 'gdrive';
                    let redirectedToLocal = false;
                    if (isDriveTarget && !forceDrive) {
                        let driveFreeGB = null;
                        try {
                            if (PLATFORM_DOWNLOAD_PATH && fs.existsSync(PLATFORM_DOWNLOAD_PATH)) {
                                const st = fs.statfsSync(PLATFORM_DOWNLOAD_PATH);
                                driveFreeGB = (st.bfree * st.bsize) / (1024 ** 3);
                            }
                        } catch (_) {}
                        if (driveFreeGB !== null && driveFreeGB < 2.5) {
                            console.warn(`[TorrentService] Espaço insuficiente no Google Drive (${driveFreeGB.toFixed(1)} GB livres) para franquia "${resolvedName}". Redirecionando para Pasta Local.`);
                            isDriveTarget = false;
                            redirectedToLocal = true;
                        }
                    }

                    const unifiedLocals = await getUnifiedLocalMoviesForFranchiseStatus();
                    const statusSnapshot = enrichFranchiseWithStatus(
                        { id: franchiseId || 'custom', name: resolvedName, movies: sourceMovies },
                        unifiedLocals
                    );

                    const toProcess = [];
                    const skipped = [];

                    for (const mov of statusSnapshot.movies) {
                        if (skipExisting && mov.isLocal) {
                            skipped.push({ imdbId: mov.imdbId, title: mov.title, reason: 'already_local' });
                            continue;
                        }
                        if (skipExisting && mov.isDownloading && mov.downloadStatus === 'downloading') {
                            skipped.push({ imdbId: mov.imdbId, title: mov.title, reason: 'already_downloading' });
                            continue;
                        }
                        toProcess.push(mov);
                    }

                    if (toProcess.length === 0) {
                        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({
                            success: true,
                            franchiseName: resolvedName,
                            totalMovies: sourceMovies.length,
                            queuedCount: 0,
                            skippedCount: skipped.length,
                            failedCount: 0,
                            queued: [],
                            skipped,
                            failed: [],
                            redirectedToLocal,
                            message: `Todos os filmes selecionados de "${resolvedName}" já estão salvos ou em download!`
                        }));
                        return;
                    }

                    console.log(`[TorrentService] Iniciando download da franquia "${resolvedName}": ${toProcess.length} filme(s) em ${isDriveTarget ? 'Google Drive' : 'Pasta Local'} (${preferredQuality})`);

                    const baseFolder = isDriveTarget ? PLATFORM_DOWNLOAD_PATH : SAVE_PATH;
                    const queued = [];
                    const failed = [];
                    const usedInfoHashes = new Set(
                        Array.from(downloadsRegistry.entries())
                            .filter(([, v]) => v && v.quality !== 'Streaming')
                            .map(([k]) => String(k).toLowerCase())
                    );

                    const fetchMovieRawStreams = async (mov) => {
                        const imdbId = String(mov.imdbId || mov.id || '').trim();
                        const title = mov.title || mov.originalTitle || 'Filme';
                        if (!imdbId || !imdbId.startsWith('tt')) {
                            return { mov, imdbId, title, error: 'IMDb ID inválido', rawStreams: null };
                        }

                        const streamPath = `movie/${imdbId}`;
                        const [brRes, ptRes, allRes] = await Promise.allSettled([
                            fetchJson(`https://torrentio.strem.fun/providers=yts,eztv,rarbg,1337x,thepiratebay,kickasstorrents,torrentgalaxy,magnetdl,horriblesubs,nyaasi,tokyotosho,anidex,comando,bludv|language=portuguese/stream/${streamPath}.json`),
                            fetchJson(`https://torrentio.strem.fun/language=portuguese/stream/${streamPath}.json`),
                            fetchJson(`https://torrentio.strem.fun/stream/${streamPath}.json`)
                        ]);

                        const rawStreams = [
                            ...(brRes.status === 'fulfilled' && Array.isArray(brRes.value?.streams) ? brRes.value.streams : []),
                            ...(ptRes.status === 'fulfilled' && Array.isArray(ptRes.value?.streams) ? ptRes.value.streams : []),
                            ...(allRes.status === 'fulfilled' && Array.isArray(allRes.value?.streams) ? allRes.value.streams : [])
                        ];

                        return { mov, imdbId, title, error: null, rawStreams };
                    };

                    const fetchedBatches = [];
                    const CONCURRENCY = 4;
                    for (let i = 0; i < toProcess.length; i += CONCURRENCY) {
                        const batch = toProcess.slice(i, i + CONCURRENCY);
                        const batchResults = await Promise.all(batch.map(fetchMovieRawStreams));
                        fetchedBatches.push(...batchResults);
                    }

                    for (const { mov, imdbId, title, error, rawStreams } of fetchedBatches) {
                        if (error || !rawStreams) {
                            failed.push({ imdbId, title, error: error || 'Falha ao buscar torrents' });
                            continue;
                        }

                        const best = selectBestFranchiseMovieStream(rawStreams, {
                            title,
                            originalTitle: mov.originalTitle || title,
                            year: mov.year || null,
                            preferredQuality,
                            audioPreference,
                            excludeHashes: usedInfoHashes,
                            buildMagnetFn: buildMagnet
                        });

                        if (!best || !best.magnetUri || !best.infoHash) {
                            failed.push({ imdbId, title, error: 'Nenhuma fonte individual de torrent encontrada' });
                            continue;
                        }

                        const infoHash = best.infoHash.toLowerCase();
                        usedInfoHashes.add(infoHash);
                        const folderTitle = mov.year ? `${title} (${mov.year})` : title;
                        const org = getOrganizedDownloadPath(baseFolder, folderTitle, best.filename, {
                            franchiseName: resolvedName
                        });

                        try {
                            if (!fs.existsSync(org.targetPath)) {
                                fs.mkdirSync(org.targetPath, { recursive: true });
                            }
                        } catch (_) {}

                        const existingTorrent = getActiveTorrent(infoHash);
                        const existingMeta = downloadsRegistry.get(infoHash);

                        const metaItem = {
                            id: infoHash,
                            imdbId,
                            title,
                            quality: best.quality || '1080p Full HD',
                            magnet: best.magnetUri,
                            poster: mov.poster || existingMeta?.poster || `https://images.metahub.space/poster/medium/${imdbId}/img`,
                            backdrop: mov.backdrop || existingMeta?.backdrop || `https://images.metahub.space/background/medium/${imdbId}/img`,
                            overview: mov.overview || existingMeta?.overview || '',
                            year: mov.year || existingMeta?.year || '',
                            category: 'franchise',
                            groupName: resolvedName,
                            franchiseName: resolvedName,
                            targetFileIdx: best.isMultiMoviePack && typeof best.fileIdx === 'number' ? best.fileIdx : null,
                            targetFilename: best.isMultiMoviePack ? best.filename : null,
                            isSeries: false,
                            seriesName: null,
                            season: null,
                            episode: null,
                            destination: isDriveTarget ? 'drive' : 'local',
                            destinationPath: org.displayPath,
                            savePath: existingTorrent?.path || org.targetPath,
                            saveLocation: isDriveTarget ? 'Google Drive (G:\\Meu Drive\\cinelar)' : 'Pasta Local (D:\\Filmes)',
                            status: existingTorrent?.done ? 'completed' : 'downloading',
                            progress: existingTorrent ? parseFloat((existingTorrent.progress * 100).toFixed(1)) : 0,
                            isPaused: false,
                            errorMessage: null,
                            error: null,
                            createdAt: existingMeta?.createdAt || new Date().toISOString()
                        };

                        downloadsRegistry.set(infoHash, metaItem);

                        if (existingTorrent) {
                            enqueueOrStartDownload(metaItem, { forceImmediate: false });
                        } else {
                            enqueueOrStartDownload(metaItem);
                        }

                        queued.push({
                            imdbId,
                            title,
                            year: mov.year || '',
                            infoHash,
                            quality: best.quality,
                            audio: best.audio,
                            size: best.size || '',
                            seeders: best.seeders || 0,
                            savePath: org.targetPath
                        });
                    }

                    persistDownloads();

                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({
                        success: true,
                        franchiseName: resolvedName,
                        totalMovies: sourceMovies.length,
                        queuedCount: queued.length,
                        skippedCount: skipped.length,
                        failedCount: failed.length,
                        queued,
                        skipped,
                        failed,
                        redirectedToLocal,
                        message: queued.length > 0
                            ? `${queued.length} ${queued.length === 1 ? 'filme' : 'filmes'} da franquia "${resolvedName}" ${queued.length === 1 ? 'foi adicionado' : 'foram adicionados'} à fila de downloads!`
                            : `Nenhum novo filme pôde ser iniciado para "${resolvedName}".`
                    }));
                } catch (e) {
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ success: false, error: e.message }));
                }
            });
            return;
        }

        // Trending Movies (Backward-compatible, powered by SQLite)
        if (pathname === '/api/movies/trending' && req.method === 'GET') {
            const genre = urlObj.searchParams.get('genre') || 'all';
            const year = urlObj.searchParams.get('year') || 'all';
            const sort = urlObj.searchParams.get('sort') || 'trending';

            const results = searchCatalog({ genre, year, sort, limit: 50, offset: 0 });
            await markLocalMoviesInList(results.movies);

            // If database still seeding and has few movies, fetch live Cinemeta
            if (results.movies.length < 5) {
                try {
                    const cinemeta = await fetchJson('https://cinemeta-catalogs.strem.io/top/catalog/movie/top.json');
                    const movies = (cinemeta.metas || []).map(m => {
                        upsertMovie(m);
                        return {
                            imdb_id: m.imdb_id,
                            name: m.name,
                            year: m.releaseInfo || m.year,
                            poster: m.poster,
                            description: m.description,
                            genres: m.genres || [],
                            rating: m.imdbRating || (m.popularities?.moviedb ? (m.popularities.moviedb / 10).toFixed(1) : null)
                        };
                    });
                    res.writeHead(200, {
                        'Content-Type': 'application/json; charset=utf-8',
                        'Cache-Control': 'private, max-age=120'
                    });
                    res.end(JSON.stringify({ movies }));
                    return;
                } catch (err) {}
            }

            sendJsonResponse(req, res, 200, { movies: results.movies }, 'private, max-age=120');
            return;
        }

        // Search Movies (FTS5 + Live Fallback)
        if (pathname === '/api/movies/search' && req.method === 'GET') {
            const query = urlObj.searchParams.get('q');
            if (!query) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Query parameter q is required' }));
                return;
            }

            const results = searchCatalog({ q: query, limit: 40 });

            if (results.movies.length < 5) {
                try {
                    const searchUrl = `https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodeURIComponent(query)}.json`;
                    const cinemeta = await fetchJson(searchUrl);
                    if (cinemeta?.metas) {
                        cinemeta.metas.forEach(m => upsertMovie(m));
                        const fresh = searchCatalog({ q: query, limit: 40 });
                        await markLocalMoviesInList(fresh.movies);
                        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({ movies: fresh.movies }));
                        return;
                    }
                } catch (err) {}
            }

            await markLocalMoviesInList(results.movies);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ movies: results.movies }));
            return;
        }

        // Trigger manual catalog sync
        if (pathname === '/api/movies/sync' && req.method === 'POST') {
            seedCatalog(SAVE_PATH).catch(console.error);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ message: 'Sincronização de catálogo iniciada' }));
            return;
        }

        // Search Torrents for a Movie or Series
        if ((pathname === '/api/torrents/search' || pathname === '/api/torrents') && req.method === 'GET') {
            const imdb = urlObj.searchParams.get('imdb') || urlObj.searchParams.get('imdbId');
            const titleParam = (urlObj.searchParams.get('title') || '').trim();
            const type = urlObj.searchParams.get('type') || 'movie';
            const season = urlObj.searchParams.get('season');
            const episode = urlObj.searchParams.get('episode');
            if (!imdb) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Parameter imdb is required' }));
                return;
            }

            try {
                const isSeries = type === 'series' || (season !== null && episode !== null);
                const sNum = parseInt(season, 10) || 1;
                const eNum = parseInt(episode, 10) || 1;
                const streamPath = isSeries ? `series/${imdb}:${sNum}:${eNum}` : `movie/${imdb}`;

                console.log(`[TorrentService] Buscando torrents no Torrentio (PT-BR) para: ${streamPath}`);
                const [allStreamsRes, ptStreamsRes, brProvidersRes] = await Promise.allSettled([
                    fetchJson(`https://torrentio.strem.fun/stream/${streamPath}.json`),
                    fetchJson(`https://torrentio.strem.fun/language=portuguese/stream/${streamPath}.json`),
                    fetchJson(`https://torrentio.strem.fun/providers=yts,eztv,rarbg,1337x,thepiratebay,kickasstorrents,torrentgalaxy,magnetdl,horriblesubs,nyaasi,tokyotosho,anidex,comando,bludv|language=portuguese/stream/${streamPath}.json`)
                ]);

                if (allStreamsRes.status === 'rejected') {
                    console.warn(`[TorrentService] Torrentio (geral) falhou: ${allStreamsRes.reason?.message}`);
                }
                if (ptStreamsRes.status === 'rejected') {
                    console.warn(`[TorrentService] Torrentio (PT) falhou: ${ptStreamsRes.reason?.message}`);
                }

                function getTorrentStreamScore(s) {
                    let score = 0;
                    // 1. Prioridade máxima para Dublado / Dual Áudio
                    if (s.isDubbed) score += 10000;
                    else if (s.isPortuguese) score += 5000;

                    // 2. Penalidade drástica para CAM (gravação de cinema) e falsos positivos de séries em filmes
                    if (s.isCam) {
                        score -= 20000;
                    }
                    const text = `${s.filename || ''} ${s.rawTitle || ''}`.toLowerCase();
                    if (!isSeries && /\bs\d{1,2}e\d{1,2}\b|\btemporada\s*\d+/i.test(text)) {
                        score -= 50000;
                    }
                    if (!isSeries && typeof s.fileIdx === 'number' && s.fileIdx >= 8) {
                        score -= 15000;
                    }

                    // 3. Resolução de imagem digital
                    if (s.quality === '1080p Full HD') score += 3000;
                    else if (s.quality === '4K UHD') score += 2800;
                    else if (s.quality === '720p HD') score += 1000;
                    else if (s.quality === '480p SD') score += 300;
                    else score += 1500;

                    // 4. Tipo de release (BluRay e WEB-DL têm bitrates superiores)
                    if (/bluray|remux|bdrip/i.test(text)) score += 500;
                    else if (/web-dl|webdl/i.test(text)) score += 400;
                    else if (/webrip/i.test(text)) score += 300;

                    // 5. Saúde real: torrents sem seeds nunca devem ficar acima de opções ativas
                    const seeds = s.seeders || 0;
                    if (seeds === 0) {
                        score -= 6000;
                    } else {
                        score += Math.min(seeds, 500) * 3;
                    }
                    return score;
                }

                const streamMap = new Map();

                const processStreams = (streams) => {
                    if (!Array.isArray(streams)) return;
                    for (const s of streams) {
                        if (!s.infoHash) continue;
                        const key = s.infoHash.toLowerCase();
                        if (streamMap.has(key)) continue;

                        const { isPt, isDubbed } = isTorrentPortuguese(s);
                        // Filtro estrito: Se for exclusivamente gringo/inglês, nem aparece!
                        if (!isPt) continue;

                        const fullText = `${s.name || ''} ${s.title || ''}`;
                        const { seeders, size, provider } = parseTorrentioStreamMetadata(s);

                        const firstLine = (s.title || '').split('\n')[0].trim();
                        const filename = s.behaviorHints?.filename || firstLine;

                        const isCam = isTorrentCam(fullText);
                        const quality = detectTorrentQuality(fullText);

                        const audio = isDubbed ? 'Dublado / Dual Áudio' : 'Legenda PT-BR';

                        // Extrair trackers fornecidos pelo Torrentio nas fontes (se existirem)
                        const streamTrackers = [];
                        if (Array.isArray(s.sources)) {
                            s.sources.forEach(src => {
                                if (typeof src === 'string' && src.startsWith('tracker:')) {
                                    streamTrackers.push(src.replace(/^tracker:/, ''));
                                }
                            });
                        }

                        const magnetUri = buildMagnet(key, filename, streamTrackers);

                        streamMap.set(key, {
                            infoHash: key,
                            fileIdx: typeof s.fileIdx === 'number' ? s.fileIdx : undefined,
                            quality,
                            audio,
                            isPortuguese: true,
                            isDubbed,
                            isCam,
                            seeders,
                            size,
                            provider,
                            filename,
                            magnetUri,
                            rawName: s.name,
                            rawTitle: s.title
                        });
                    }
                };

                if (brProvidersRes.status === 'fulfilled' && brProvidersRes.value?.streams) {
                    processStreams(brProvidersRes.value.streams);
                }
                if (ptStreamsRes.status === 'fulfilled' && ptStreamsRes.value?.streams) {
                    processStreams(ptStreamsRes.value.streams);
                }
                if (allStreamsRes.status === 'fulfilled' && allStreamsRes.value?.streams) {
                    processStreams(allStreamsRes.value.streams);
                }

                // Fallback essencial: Se não houver torrent com tag explícita PT-BR, inclui os melhores streams em áudio original/multilanguage
                if (streamMap.size === 0) {
                    const fallbackStreams = [
                        ...(allStreamsRes.status === 'fulfilled' && Array.isArray(allStreamsRes.value?.streams) ? allStreamsRes.value.streams : []),
                        ...(brProvidersRes.status === 'fulfilled' && Array.isArray(brProvidersRes.value?.streams) ? brProvidersRes.value.streams : [])
                    ];

                    for (const s of fallbackStreams) {
                        if (!s.infoHash) continue;
                        const key = s.infoHash.toLowerCase();
                        if (streamMap.has(key)) continue;

                        const fullText = `${s.name || ''} ${s.title || ''}`;
                        const { seeders, size, provider } = parseTorrentioStreamMetadata(s);
                        const firstLine = (s.title || '').split('\n')[0].trim();
                        const filename = s.behaviorHints?.filename || firstLine;

                        const isCam = isTorrentCam(fullText);
                        const quality = detectTorrentQuality(fullText);

                        const streamTrackers = [];
                        if (Array.isArray(s.sources)) {
                            s.sources.forEach(src => {
                                if (typeof src === 'string' && src.startsWith('tracker:')) {
                                    streamTrackers.push(src.replace(/^tracker:/, ''));
                                }
                            });
                        }

                        const magnetUri = buildMagnet(key, filename, streamTrackers);

                        streamMap.set(key, {
                            infoHash: key,
                            fileIdx: typeof s.fileIdx === 'number' ? s.fileIdx : undefined,
                            quality,
                            audio: 'Áudio Original / Legenda',
                            isPortuguese: false,
                            isDubbed: false,
                            isCam,
                            seeders,
                            size,
                            provider,
                            filename,
                            magnetUri,
                            rawName: s.name,
                            rawTitle: s.title
                        });

                        // Limita fallback aos 15 melhores
                        if (streamMap.size >= 15) break;
                    }
                }

                const torrents = Array.from(streamMap.values()).sort((a, b) => {
                    return getTorrentStreamScore(b) - getTorrentStreamScore(a);
                });

                // Verifica se o filme já existe salvo na pasta D:\filmes
                let localFile = null;
                try {
                    const localMovies = await getLocalLibrary(SAVE_PATH, false, getActiveDownloadingPaths());
                    const found = localMovies.find(l => (imdb && l.imdbId === imdb) || (titleParam && l.cleanName.toLowerCase() === titleParam.toLowerCase()));
                    if (found) {
                        localFile = {
                            title: found.title,
                            quality: found.quality,
                            sizeFormatted: found.sizeFormatted,
                            streamUrl: found.streamUrl,
                            format: found.format,
                            videoPath: found.videoPath,
                            duration: found.duration || 0
                        };
                    }
                } catch {
                    // Fallback local check
                }

                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({
                    torrents,
                    isLocal: Boolean(localFile),
                    localFile
                }));
            } catch (err) {
                console.error('[TorrentService] Torrent search error:', err.message);
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message }));
            }
            return;
        }

        // Get local movies library (from D:\filmes and G:\Meu Drive\cinelar)
        if (pathname === '/api/local-movies' && req.method === 'GET') {
            try {
                const force = urlObj.searchParams.get('force') === 'true';
                let movies = await getLocalLibrary(SAVE_PATH, force, getActiveDownloadingPaths());

                // Se houver filmes na pasta mapeada do Google Drive (G:\Meu Drive\cinelar), unifica identificando origem
                if (PLATFORM_DOWNLOAD_PATH && fs.existsSync(PLATFORM_DOWNLOAD_PATH)) {
                    const normSave = path.resolve(SAVE_PATH).toLowerCase();
                    const normPlatform = path.resolve(PLATFORM_DOWNLOAD_PATH).toLowerCase();
                    if (normPlatform !== normSave && !normPlatform.startsWith(normSave + path.sep)) {
                        const driveItems = await getLocalLibrary(PLATFORM_DOWNLOAD_PATH, force, getActiveDownloadingPaths());
                        const taggedDriveItems = driveItems.map(m => ({
                            ...m,
                            isCloud: true,
                            isDrive: true,
                            storageLocation: 'drive',
                            source: 'Google Drive'
                        }));
                        movies = movies.concat(taggedDriveItems);
                    }
                }

                // Filtro de integridade estrita: só retorna filmes cujos arquivos realmente existem no disco
                movies = movies.filter(m => {
                    const p = m.filePath || m.videoPath;
                    return p && fs.existsSync(p);
                });

                const totalBytes = movies.reduce((acc, m) => acc + (m.sizeBytes || 0), 0);
                const grouped = groupMediaLibrary(movies);

                sendJsonResponse(req, res, 200, {
                    movies,
                    count: movies.length,
                    totalSize: formatBytes(totalBytes),
                    franchises: grouped.franchises,
                    series: grouped.series,
                    standaloneMovies: grouped.standaloneMovies,
                    savePath: SAVE_PATH,
                    drivePath: PLATFORM_DOWNLOAD_PATH
                }, 'private, max-age=15');
            } catch (err) {
                console.error('[TorrentService] Local movies error:', err.message);
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message }));
            }
            return;
        }

        // Google Drive / Cloud synchronized movies strictly from G:\Meu Drive\cinelar
        if (pathname === '/api/gdrive/files' && req.method === 'GET') {
            try {
                const cinelarPath = PLATFORM_DOWNLOAD_PATH;
                let movies = [];
                const isRealDrive = cinelarPath && (cinelarPath.toLowerCase().startsWith('g:\\') || cinelarPath.toLowerCase().includes('meu drive'));
                if (isRealDrive && fs.existsSync(cinelarPath)) {
                    movies = await getLocalLibrary(cinelarPath, false, getActiveDownloadingPaths());
                    movies = movies.filter(m => {
                        const p = m.filePath || m.videoPath;
                        return p && fs.existsSync(p);
                    });
                }
                const cloudMovies = movies.map(m => ({
                    ...m,
                    isCloud: true,
                    isDrive: true,
                    storageLocation: 'drive',
                    quality: 'Google Drive',
                    source: 'Google Drive'
                }));

                res.writeHead(200, {
                    'Content-Type': 'application/json; charset=utf-8',
                    'Cache-Control': 'no-cache, no-store, must-revalidate'
                });
                res.end(JSON.stringify({
                    movies: cloudMovies,
                    count: cloudMovies.length,
                    syncPath: cinelarPath
                }));
            } catch (err) {
                console.error('[TorrentService] GDrive files error:', err.message);
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message, movies: [] }));
            }
            return;
        }

        // Automatic poster discovery endpoint for any movie missing or failing cover art
        if (pathname === '/api/movies/poster' && req.method === 'GET') {
            try {
                const imdbId = (urlObj.searchParams.get('imdbId') || '').trim();
                const title = (urlObj.searchParams.get('title') || '').trim();
                const yearParam = parseInt(urlObj.searchParams.get('year'), 10) || null;

                let resolved = null;
                if (imdbId && imdbId.startsWith('tt')) {
                    resolved = await fetchPtBrMetadata(imdbId);
                }
                if ((!resolved || !resolved.poster) && title) {
                    resolved = await searchPtBrMovie(title, yearParam);
                }

                res.writeHead(200, {
                    'Content-Type': 'application/json; charset=utf-8',
                    'Cache-Control': 'public, max-age=3600'
                });
                res.end(JSON.stringify({
                    poster: resolved?.poster || '',
                    backdrop: resolved?.backdrop || resolved?.poster || '',
                    title: resolved?.titleBr || title
                }));
            } catch (err) {
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ poster: '', backdrop: '' }));
            }
            return;
        }

        // Rescan local movies library
        if (pathname === '/api/local-movies/rescan' && req.method === 'POST') {
            try {
                const movies = await getLocalLibrary(SAVE_PATH, true, getActiveDownloadingPaths());
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({
                    success: true,
                    count: movies.length,
                    message: 'Biblioteca local re-escaneada e atualizada com sucesso!'
                }));
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message }));
            }
            return;
        }

        // Stream local file with HTTP Range (206 Partial Content)
        if (pathname === '/api/local/stream' && (req.method === 'GET' || req.method === 'HEAD')) {
            const filePath = urlObj.searchParams.get('file');
            if (!filePath) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'file query parameter is required' }));
                return;
            }
            if (!isAllowedMediaPath(filePath)) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Acesso negado: arquivo fora da biblioteca local' }));
                return;
            }
            try {
                streamLocalVideo(filePath, req, res);
            } catch (err) {
                console.error('[TorrentService] Local stream error:', err.message);
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message }));
            }
            return;
        }

        // Delete local movie file from disk (ultra-responsivo: remove do cache em O(1) e libera torrents que travem o arquivo)
        if (pathname === '/api/local/file' && req.method === 'DELETE') {
            readJsonBody(req, res).then(body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const data = body;
                    // Exigir o caminho no corpo evita que operações destrutivas sejam
                    // disparadas por uma URL reutilizável ou salva no histórico.
                    const filePath = typeof data?.path === 'string' ? data.path : '';
                    if (!filePath) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'Parâmetro path é obrigatório' }));
                        return;
                    }

                    const targetPath = path.resolve(filePath);

                    if (!isAllowedMediaPath(targetPath)) {
                        res.writeHead(403, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'Acesso negado: só é permitido excluir arquivos da pasta de filmes' }));
                        return;
                    }

                    // 1. Remove do cache em memória imediatamente em O(1) sem forçar re-scan lento do disco
                    removeFileFromLocalCache(filePath);
                    invalidateLocalSetsCache();

                    // 2. Se houver um download/torrent segurando este arquivo ou pasta, remove e fecha os handles
                    const targetDir = path.dirname(targetPath);
                    for (const [dlId, dlItem] of downloadsRegistry.entries()) {
                        const dlSave = dlItem?.savePath ? path.resolve(dlItem.savePath) : '';
                        if (dlSave && (isPathInsideBase(targetPath, dlSave) || isPathInsideBase(dlSave, targetDir))) {
                            const activeT = getActiveTorrent(dlId);
                            if (activeT) {
                                try { activeT.destroy({ destroyStore: true }); } catch (_) {}
                            }
                            downloadsRegistry.delete(dlId);
                            persistDownloads();
                        }
                    }

                    // 3. Responde 200 OK imediatamente e executa exclusão física + atualização do banco
                    const targetBase = (filePath.toLowerCase().startsWith('g:\\') || filePath.toLowerCase().includes('meu drive')) ? PLATFORM_DOWNLOAD_PATH : SAVE_PATH;
                    try {
                        deleteLocalFile(filePath, targetBase);
                    } catch (_) {
                        setTimeout(() => {
                            try { deleteLocalFile(filePath, targetBase); } catch (_) {}
                        }, 300);
                    }

                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: true, message: 'Arquivo excluído do computador com sucesso' }));
                } catch (e) {
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: e.message }));
                }
            });
            return;
        }

        // Rename local movie / video file
        if (pathname === '/api/local/rename' && req.method === 'POST') {
            readJsonBody(req, res).then(body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const data = body;
                    const { filePath, newTitle } = data;
                    if (!filePath || !newTitle) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'Parâmetros filePath e newTitle são obrigatórios' }));
                        return;
                    }

                    const targetPath = path.resolve(filePath);

                    if (!isAllowedMediaPath(targetPath)) {
                        res.writeHead(403, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'Acesso negado: só é permitido alterar arquivos da pasta de filmes' }));
                        return;
                    }

                    const targetBase = (PLATFORM_DOWNLOAD_PATH && isPathInsideBase(targetPath, PLATFORM_DOWNLOAD_PATH)) ? PLATFORM_DOWNLOAD_PATH : SAVE_PATH;
                    const newPath = renameLocalFile(filePath, newTitle, targetBase);
                    invalidateLocalCache();
                    invalidateLocalSetsCache();
                    scanLocalMovies(SAVE_PATH);
                    if (PLATFORM_DOWNLOAD_PATH && PLATFORM_DOWNLOAD_PATH !== SAVE_PATH) {
                        scanLocalMovies(PLATFORM_DOWNLOAD_PATH);
                    }

                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({
                        success: true,
                        message: 'Arquivo renomeado com sucesso',
                        oldPath: filePath,
                        newPath
                    }));
                } catch (e) {
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: e.message }));
                }
            });
            return;
        }

        // Preview da organização automática de pastas e arquivos da biblioteca
        if (pathname === '/api/local/organize-preview' && req.method === 'GET') {
            try {
                const targetBase = SAVE_PATH;
                const preview = await analyzeLibrary(targetBase);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify(preview));
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message }));
            }
            return;
        }

        // Executar organização automática de pastas e arquivos da biblioteca
        if (pathname === '/api/local/organize-execute' && req.method === 'POST') {
            try {
                const targetBase = SAVE_PATH;
                const result = await executeOrganization(targetBase);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: true, result }));
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message }));
            }
            return;
        }

        // List active / completed downloads (exclui sessões temporárias de streaming online)
        if (pathname === '/api/downloads' && req.method === 'GET') {
            processDownloadQueue();
            const queuedOrder = Array.from(downloadsRegistry.values())
                .filter(m => m && m.quality !== 'Streaming' && m.status === 'queued' && !m.isPaused)
                .sort((a, b) => ((b.priorityBoost || 0) - (a.priorityBoost || 0)) || (new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()))
                .map(m => m.id);

            const list = Array.from(downloadsRegistry.values())
                .filter(meta => meta && meta.quality !== 'Streaming')
                .map(meta => {
                let torrent = getActiveTorrent(meta.id);
                if (!torrent && meta.status === 'downloading' && !meta.isPaused && meta.magnet) {
                    torrent = ensureTorrentRunningForDownload(meta);
                }
                let poster = meta.poster;
                let backdrop = meta.backdrop || meta.poster;
                if (!poster && meta.imdbId) {
                    try {
                        const local = getMovieById(meta.imdbId);
                        if (local && local.poster) {
                            poster = local.poster;
                            backdrop = local.backdrop || local.poster;
                        } else if (meta.imdbId.startsWith('tt')) {
                            poster = `https://images.metahub.space/poster/small/${meta.imdbId}/img`;
                            backdrop = `https://images.metahub.space/background/medium/${meta.imdbId}/img`;
                        }
                    } catch (_) {}
                }
                if (!poster && meta.title) {
                    try {
                        const found = searchCatalog({ q: meta.title, limit: 1 })?.movies?.[0];
                        if (found && found.poster) {
                            poster = found.poster;
                            backdrop = found.backdrop || found.poster;
                            meta.poster = poster;
                            meta.backdrop = backdrop;
                        }
                    } catch (_) {}
                }

                const isDone = Boolean(torrent?.done || meta.status === 'completed' || (meta.progress && meta.progress >= 100));
                const isPausedForStream = Boolean(!isDone && streamPausedHashes.has(meta.id));
                const isPaused = Boolean(!isDone && !isPausedForStream && (torrent?.paused || meta.isPaused || meta.status === 'paused'));
                const hasError = Boolean(meta.status === 'error' || meta.errorMessage || meta.error);
                const isQueued = Boolean(!isDone && !isPaused && !hasError && meta.status === 'queued' && !torrent);
                const queuePos = isQueued ? Math.max(1, queuedOrder.indexOf(meta.id) + 1) : null;

                let stage = 'downloading';
                let stageLabel = 'Baixando';
                let stageMessage = '';

                if (hasError) {
                    stage = 'error';
                    stageLabel = 'Atenção';
                    stageMessage = meta.errorMessage || meta.error || 'Falha na gravação ou espaço em disco insuficiente.';
                } else if (isDone) {
                    stage = 'completed';
                    stageLabel = 'Concluído';
                    stageMessage = 'Download concluído e gravado no disco.';
                } else if (isPausedForStream) {
                    stage = 'stream_paused';
                    stageLabel = 'Modo Cinema';
                    stageMessage = 'Pausado automaticamente para priorizar o streaming em execução.';
                } else if (isPaused) {
                    stage = 'paused';
                    stageLabel = 'Pausado';
                    stageMessage = 'Download pausado. Clique em Retomar para continuar.';
                } else if (isQueued) {
                    stage = 'queued';
                    stageLabel = 'Na Fila';
                    stageMessage = `Posição #${queuePos} na fila automática (máx. ${MAX_CONCURRENT_DOWNLOADS} simultâneos para velocidade máxima).`;
                } else if (!torrent) {
                    stage = 'searching_peers';
                    stageLabel = 'Iniciando';
                    stageMessage = 'Preparando download e alocando recursos...';
                } else if (torrent.numPeers === 0 && (!torrent.downloaded || torrent.downloaded === 0)) {
                    stage = 'searching_peers';
                    stageLabel = 'Buscando Fontes';
                    stageMessage = 'Localizando sementes (peers/seeds) nos trackers e DHT...';
                } else if (torrent.numPeers > 0 && (!torrent.downloadSpeed || torrent.downloadSpeed === 0) && (!torrent.downloaded || torrent.downloaded === 0)) {
                    stage = 'connecting';
                    stageLabel = 'Conectando';
                    stageMessage = `Conectado a ${torrent.numPeers} semente(s). Negociando mapa de peças...`;
                } else {
                    stage = 'downloading';
                    stageLabel = 'Baixando';
                    const speedStr = formatBytes(torrent.downloadSpeed) + '/s';
                    stageMessage = `Baixando a ${speedStr} de ${torrent.numPeers} fonte(s) ativas (${torrent.strategy === 'sequential' ? 'streaming' : 'turbo paralelizado'}).`;
                }

                const progressVal = isDone ? 100 : (torrent ? parseFloat((torrent.progress * 100).toFixed(1)) : (meta.progress || 0));
                const dlSpeedBytes = (isDone || isPaused || isPausedForStream || isQueued || !torrent) ? 0 : (torrent.downloadSpeed || 0);
                const ulSpeedBytes = (isDone || isPaused || isPausedForStream || isQueued || !torrent) ? 0 : (torrent.uploadSpeed || 0);
                const dlSpeed = formatBytes(dlSpeedBytes) + '/s';
                const ulSpeed = formatBytes(ulSpeedBytes) + '/s';
                const dlBytes = torrent ? torrent.downloaded : (meta.downloadedBytes || 0);
                const totBytes = torrent ? torrent.length : (meta.totalBytes || 0);
                const peers = (isPaused || isPausedForStream || isQueued || !torrent) ? 0 : torrent.numPeers;
                const timeRem = isDone ? 'Concluído' : (isPausedForStream ? 'Modo Cinema' : (isPaused ? 'Pausado' : (isQueued ? `Fila #${queuePos}` : (torrent ? formatTime(torrent.timeRemaining) : 'Calculando...'))));
                const canPlay = Boolean(isDone || torrent?.ready || dlBytes > 1024 * 1024 || progressVal > 0.05 || (isQueued && meta.magnet));

                const targetCheckPath = String(meta.destinationPath || meta.savePath || '').toLowerCase();
                const isLocalDisk = targetCheckPath.startsWith('d:\\') || targetCheckPath.startsWith('d:/') || targetCheckPath.startsWith('c:\\') || targetCheckPath.startsWith('c:/');
                const isDriveTarget = !isLocalDisk && (meta.destination === 'drive' || targetCheckPath.startsWith('g:\\') || targetCheckPath.startsWith('g:/') || targetCheckPath.includes('meu drive'));

                return {
                    id: meta.id,
                    infoHash: meta.id,
                    imdbId: meta.imdbId,
                    title: meta.title,
                    quality: meta.quality,
                    name: torrent?.name || meta.title,
                    poster: poster || '',
                    backdrop: backdrop || '',
                    overview: meta.overview || '',
                    year: meta.year || '',
                    progress: progressVal,
                    downloadSpeed: dlSpeed,
                    uploadSpeed: ulSpeed,
                    downloadSpeedBytes: dlSpeedBytes,
                    uploadSpeedBytes: ulSpeedBytes,
                    downloaded: torrent ? formatBytes(torrent.downloaded) : (meta.downloaded || (isDone ? 'Concluído' : '0 B')),
                    total: torrent ? formatBytes(torrent.length) : (meta.total || ''),
                    totalBytes: totBytes,
                    downloadedBytes: dlBytes,
                    numPeers: peers,
                    queuePosition: queuePos,
                    timeRemaining: timeRem,
                    status: hasError ? 'error' : (isDone ? 'completed' : (isPaused ? 'paused' : (isQueued ? 'queued' : 'downloading'))),
                    isPaused: isPaused,
                    isPausedForStream: isPausedForStream,
                    isQueued: isQueued,
                    stage: stage,
                    stageLabel: stageLabel,
                    stageMessage: stageMessage,
                    errorMessage: meta.errorMessage || meta.error || null,
                    canPlay: canPlay,
                    streamUrl: `/api/stream/${meta.id}?magnet=${encodeURIComponent(meta.magnet || torrent?.magnetURI || '')}&title=${encodeURIComponent(meta.title)}`,
                    magnet: meta.magnet || torrent?.magnetURI || '',
                    destination: isDriveTarget ? 'drive' : 'local',
                    destinationPath: meta.destinationPath || (isDriveTarget ? `Google Drive\\${meta.title}` : `Filmes\\${meta.title}`),
                    savePath: meta.savePath || (isDriveTarget ? PLATFORM_DOWNLOAD_PATH : SAVE_PATH),
                    saveLocation: isDriveTarget ? 'Google Drive (G:\\Meu Drive\\cinelar)' : `Pasta Local (${SAVE_PATH})`,
                    category: meta.category || 'movie',
                    groupName: meta.groupName || null,
                    season: meta.season || null,
                    episode: meta.episode || null,
                    isSeries: Boolean(meta.isSeries),
                    completedAt: meta.completedAt || null,
                    createdAt: meta.createdAt
                };
            });

            // Armazenamento em D:\Filmes (Local PC)
            let freeSpaceGB = null;
            let totalSpaceGB = null;
            let usedSpaceGB = null;
            try {
                if (fs.existsSync(SAVE_PATH)) {
                    const st = fs.statfsSync(SAVE_PATH);
                    freeSpaceGB = parseFloat(((st.bfree * st.bsize) / (1024 ** 3)).toFixed(1));
                    totalSpaceGB = parseFloat(((st.blocks * st.bsize) / (1024 ** 3)).toFixed(1));
                    usedSpaceGB = parseFloat((totalSpaceGB - freeSpaceGB).toFixed(1));
                }
            } catch (_) {}

            // Armazenamento em Google Drive (G:\Meu Drive\cinelar) se configurado
            let driveFreeGB = null;
            let driveTotalGB = null;
            let driveUsedGB = null;
            try {
                if (PLATFORM_DOWNLOAD_PATH && PLATFORM_DOWNLOAD_PATH !== SAVE_PATH && fs.existsSync(PLATFORM_DOWNLOAD_PATH)) {
                    const st = fs.statfsSync(PLATFORM_DOWNLOAD_PATH);
                    driveFreeGB = parseFloat(((st.bfree * st.bsize) / (1024 ** 3)).toFixed(1));
                    driveTotalGB = parseFloat(((st.blocks * st.bsize) / (1024 ** 3)).toFixed(1));
                    driveUsedGB = parseFloat((driveTotalGB - driveFreeGB).toFixed(1));
                }
            } catch (_) {}

            // Métricas agregadas
            let totalDownloadSpeedBytes = 0;
            let totalUploadSpeedBytes = 0;
            let activeCount = 0;
            let queuedCount = 0;
            let completedCount = 0;
            let pausedCount = 0;
            let pausedForStreamCount = 0;
            let errorCount = 0;

            list.forEach(item => {
                if (item.status === 'error') {
                    errorCount++;
                } else if (item.isPausedForStream) {
                    pausedForStreamCount++;
                } else if (item.status === 'queued') {
                    queuedCount++;
                } else if ((item.status === 'downloading' || item.stage === 'searching_peers' || item.stage === 'connecting' || item.stage === 'downloading') && !item.isPaused) {
                    activeCount++;
                    const t = getActiveTorrent(item.id);
                    if (t) {
                        totalDownloadSpeedBytes += t.downloadSpeed || 0;
                        totalUploadSpeedBytes += t.uploadSpeed || 0;
                    }
                } else if (item.status === 'completed' || item.stage === 'completed') {
                    completedCount++;
                } else if (item.status === 'paused' || item.isPaused) {
                    pausedCount++;
                }
            });

            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
                downloads: list,
                storage: {
                    freeSpaceGB,
                    totalSpaceGB,
                    usedSpaceGB,
                    savePath: SAVE_PATH,
                    local: {
                        path: SAVE_PATH,
                        freeGB: freeSpaceGB,
                        totalGB: totalSpaceGB,
                        usedGB: usedSpaceGB
                    },
                    drive: PLATFORM_DOWNLOAD_PATH && PLATFORM_DOWNLOAD_PATH !== SAVE_PATH ? {
                        path: PLATFORM_DOWNLOAD_PATH,
                        freeGB: driveFreeGB,
                        totalGB: driveTotalGB,
                        usedGB: driveUsedGB,
                        isLowSpace: driveFreeGB !== null && driveFreeGB < 2.0
                    } : null
                },
                stats: {
                    activeCount,
                    queuedCount,
                    completedCount,
                    pausedCount,
                    pausedForStreamCount,
                    errorCount,
                    maxConcurrent: MAX_CONCURRENT_DOWNLOADS,
                    totalDownloads: list.length,
                    totalDownloadSpeed: formatBytes(totalDownloadSpeedBytes) + '/s',
                    totalUploadSpeed: formatBytes(totalUploadSpeedBytes) + '/s',
                    downloadSettings: {
                        maxConcurrentDownloads: MAX_CONCURRENT_DOWNLOADS,
                        pauseDownloadsDuringStream,
                        autoCleanOnComplete
                    }
                }
            }));
            return;
        }

        // Torrent Streaming Status (Stremio style)
        if (pathname.startsWith('/api/stream/') && pathname.endsWith('/status') && req.method === 'GET') {
            const infoHash = pathname.replace('/api/stream/', '').replace('/status', '').trim().toLowerCase();
            const torrent = getActiveTorrent(infoHash);
            const reqFileIdx = urlObj.searchParams.has('fileIdx') ? parseInt(urlObj.searchParams.get('fileIdx'), 10) : NaN;
            const magnetParam = urlObj.searchParams.get('magnet') || '';
            const dnParam = urlObj.searchParams.get('dn') || '';

            const completedDiskCand = findCompletedDiskFile(infoHash, dnParam, magnetParam);
            if (completedDiskCand) {
                const size = fs.statSync(completedDiskCand).size;
                const diskDuration = getMediaInfo(completedDiskCand).duration || streamMediaDurations.get(infoHash) || 0;
                const diskMode = /\.(mkv|avi|wmv|flv|mov|ts|vob)$/i.test(completedDiskCand) && RESOLVED_FFMPEG ? 'remux' : 'direct';
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({
                    ready: true,
                    name: path.basename(completedDiskCand),
                    fileName: path.basename(completedDiskCand),
                    fileLength: size,
                    duration: diskDuration,
                    streamMode: diskMode,
                    progress: '100.0',
                    downloadSpeed: '100 MB/s',
                    numPeers: 1,
                    canPlay: true,
                    downloaded: formatBytes(size),
                    total: formatBytes(size)
                }));
                return;
            }

            if (!torrent) {
                res.writeHead(404, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Torrent not active' }));
                return;
            }

            const videoFile = pickTorrentVideoFile(torrent.files, reqFileIdx);
            const downloadedBytes = torrent.downloaded || 0;
            // Libera canPlay com 1MB baixado, progresso > 0.05% ou se o arquivo já tem metadados prontos
            const canPlay = downloadedBytes > 1024 * 1024 || torrent.progress > 0.005 || Boolean(videoFile && torrent.ready);

            const streamMode = videoFile && /\.(mkv|avi|wmv|flv|mov|ts|vob)$/i.test(videoFile.name) && RESOLVED_FFMPEG ? 'remux' : 'direct';
            const probedDuration = streamMediaDurations.get(infoHash) || 0;
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
                ready: torrent.ready,
                name: torrent.name,
                fileName: videoFile?.name || '',
                fileLength: videoFile?.length || 0,
                duration: probedDuration,
                streamMode,
                progress: (torrent.progress * 100).toFixed(1),
                downloadSpeed: formatBytes(torrent.downloadSpeed) + '/s',
                numPeers: torrent.numPeers,
                canPlay,
                downloaded: formatBytes(downloadedBytes),
                total: formatBytes(torrent.length)
            }));
            return;
        }

        // Interrompe streaming sob demanda
        if (pathname.startsWith('/api/stream/') && pathname.endsWith('/stop')) {
            const infoHash = pathname.replace('/api/stream/', '').replace('/stop', '').trim().toLowerCase();
            console.log(`[Streaming] Solicitacao para interromper streaming sob demanda: ${infoHash}`);
            stopStreamingTorrent(infoHash);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ success: true, message: 'Streaming sob demanda encerrado.' }));
            return;
        }

        // Live Torrent Streaming endpoint (Range / 206 Partial Content com fallback de transcode)
        if (pathname.startsWith('/api/stream/') && (req.method === 'GET' || req.method === 'HEAD')) {
            const infoHash = pathname.replace('/api/stream/', '').trim().toLowerCase();
            const isRawLoopback = urlObj.searchParams.get('raw') === '1';
            const isDirectMode = isRawLoopback || urlObj.searchParams.get('direct') === '1';
            let torrent = getActiveTorrent(infoHash);

            if (!isRawLoopback) {
                // Registra cliente de streaming ativo e cancela timer de inatividade
                if (streamIdleTimers.has(infoHash)) {
                    clearTimeout(streamIdleTimers.get(infoHash));
                    streamIdleTimers.delete(infoHash);
                }
                activeStreamClients.set(infoHash, (activeStreamClients.get(infoHash) || 0) + 1);
                pauseBackgroundDownloadsForStream(infoHash);

                const handleStreamDisconnect = () => {
                    const count = (activeStreamClients.get(infoHash) || 1) - 1;
                    if (count <= 0) {
                        activeStreamClients.delete(infoHash);
                        scheduleResumeStreamPausedDownloads();
                        const meta = downloadsRegistry.get(infoHash);
                        if (!meta || meta.quality === 'Streaming') {
                            if (!streamIdleTimers.has(infoHash)) {
                                const timer = setTimeout(() => {
                                    streamIdleTimers.delete(infoHash);
                                    stopStreamingTorrent(infoHash);
                                }, 35000);
                                streamIdleTimers.set(infoHash, timer);
                            }
                        }
                    } else {
                        activeStreamClients.set(infoHash, count);
                    }
                };
                req.on('close', handleStreamDisconnect);
            }

            const magnetParam = urlObj.searchParams.get('magnet') || '';
            const dnParam = urlObj.searchParams.get('dn') || '';
            const completedLocalPath = !isRawLoopback ? findCompletedDiskFile(infoHash, dnParam, magnetParam) : null;
            const reqFileIdx = urlObj.searchParams.has('fileIdx') ? parseInt(urlObj.searchParams.get('fileIdx'), 10) : NaN;

            if (!torrent && !completedLocalPath) {
                const existingMeta = downloadsRegistry.get(infoHash);
                if (existingMeta && existingMeta.quality !== 'Streaming' && existingMeta.magnet) {
                    console.log(`[Streaming] Promovendo download "${existingMeta.title}" para reprodução imediata (${infoHash})`);
                    torrent = startTorrentForMetaItem(existingMeta, { streamMode: true });
                    persistDownloads();
                } else {
                    const magnet = magnetParam;
                    const title = urlObj.searchParams.get('title') || 'Streaming Torrent';
                    if (!magnet) {
                        res.writeHead(404, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'Torrent not found. Please provide magnet parameter.' }));
                        return;
                    }

                    console.log(`[Streaming] Iniciando streaming do torrent "${title}" (Hash: ${infoHash})`);
                    const cacheDir = getStreamCacheDir(infoHash);
                    const enrichedStreamMagnet = enrichMagnetWithTrackers(magnet);
                    const metaItem = {
                        id: infoHash,
                        title: title,
                        quality: 'Streaming',
                        status: 'downloading',
                        savePath: cacheDir,
                        createdAt: new Date().toISOString()
                    };
                    downloadsRegistry.set(infoHash, metaItem);

                    torrent = client.add(enrichedStreamMagnet, {
                        path: cacheDir,
                        strategy: 'sequential',
                        storeCacheSlots: 96,
                        maxWebConns: 8,
                        announce: extractMagnetTrackers(enrichedStreamMagnet)
                    });

                    torrent.on('warning', () => {});
                    torrent.on('error', (err) => {
                        console.error(`[Streaming] WebTorrent error (${infoHash}):`, err.message);
                    });
                }
            }

            const streamFile = (file) => {
                if (!file) {
                    res.writeHead(404, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: 'Nenhum arquivo de vídeo encontrado no torrent' }));
                    return;
                }

                if (torrent && !isRawLoopback) {
                    prioritizeVideoForStreaming(torrent, file);
                }

                const total = file.length;
                let contentType = 'video/mp4';
                if (file.name.endsWith('.webm')) contentType = 'video/webm';
                else if (file.name.endsWith('.mkv') && isDirectMode) contentType = 'video/x-matroska';
                else if (file.name.endsWith('.avi')) contentType = 'video/x-msvideo';

                const isTranscode = urlObj.searchParams.get('transcode') === '1';
                const startTimeParam = parseFloat(urlObj.searchParams.get('startTime') || urlObj.searchParams.get('t') || 0);
                const isMkvOrIncompatible = /\.(mkv|avi|wmv|flv|mov|ts|vob)$/i.test(file.name);

                // Tizen/Chromium HTML5 <video> exige container MP4 fragmentado para streams MKV/AVI ou transcode
                if (!isDirectMode && (isTranscode || isMkvOrIncompatible) && RESOLVED_FFMPEG) {
                    const dlMeta = downloadsRegistry.get(infoHash);
                    const fileIsCompleteOnDisk = Boolean(
                        completedLocalPath ||
                        (torrent && (torrent.done || (typeof file.progress === 'number' && file.progress >= 0.9999))) ||
                        (dlMeta && dlMeta.status === 'completed')
                    );

                    let diskFilePath = null;
                    if (fileIsCompleteOnDisk) {
                        const baseNoExt = (file.name || '').replace(/\.[^.]+$/, '');
                        const possibleDiskPaths = [
                            completedLocalPath,
                            file.path,
                            dlMeta?.savePath ? path.join(dlMeta.savePath, file.name) : null,
                            dlMeta?.savePath ? path.join(dlMeta.savePath, file.path) : null,
                            torrent?.path ? path.join(torrent.path, file.path) : null,
                            path.join(PLATFORM_DOWNLOAD_PATH, file.path),
                            path.join(PLATFORM_DOWNLOAD_PATH, file.name),
                            path.join(PLATFORM_DOWNLOAD_PATH, baseNoExt, file.name),
                            path.join(SAVE_PATH, file.path),
                            path.join(SAVE_PATH, file.name),
                            path.join(SAVE_PATH, baseNoExt, file.name)
                        ].filter(dp => dp && !isInsideStreamCache(dp) && isAllowedMediaPath(dp));
                        for (const dp of possibleDiskPaths) {
                            try {
                                if (fs.existsSync(dp) && fs.statSync(dp).isFile() && fs.statSync(dp).size >= Math.max(1024 * 1024, (file.length || 0) - 8192)) {
                                    diskFilePath = dp;
                                    break;
                                }
                            } catch (_) {}
                        }
                    }

                    const mediaDur = diskFilePath
                        ? (getMediaInfo(diskFilePath).duration || streamMediaDurations.get(infoHash) || 0)
                        : (streamMediaDurations.get(infoHash) || 0);

                    if (req.method === 'HEAD') {
                        res.writeHead(200, {
                            'Content-Type': 'video/mp4',
                            'Accept-Ranges': 'none',
                            'X-Media-Duration': String(mediaDur),
                            'X-Stream-Mode': 'remux',
                            'X-FFmpeg-Available': RESOLVED_FFMPEG ? '1' : '0',
                            'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, X-Media-Duration, X-Stream-Mode, X-FFmpeg-Available'
                        });
                        res.end();
                        return;
                    }

                    console.log(`[StreamingTranscode] Ativando remux/conversao em tempo real com FFmpeg para "${file.name}" (origem: ${diskFilePath ? 'disco' : 'torrent-http'}, start: ${startTimeParam}s, dur: ${mediaDur}s)`);

                    const listenPort = server.address()?.port || PORT;
                    const rawInputUrl = `http://127.0.0.1:${listenPort}/api/stream/${infoHash}?raw=1${Number.isInteger(reqFileIdx) ? `&fileIdx=${reqFileIdx}` : ''}`;

                    const args = [
                        '-hide_banner',
                        '-loglevel', 'info',
                        '-nostats',
                        '-fflags', '+genpts+discardcorrupt',
                        '-analyzeduration', '2000000',
                        '-probesize', '2000000'
                    ];

                    if (startTimeParam > 0) {
                        args.push('-ss', String(startTimeParam));
                    }

                    args.push('-i', diskFilePath || rawInputUrl);

                    const isVideoCompatible = /\.(mp4|mkv|mov|m4v)$/i.test(file.name);
                    const vArgs = isVideoCompatible
                        ? ['-c:v', 'copy']
                        : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-maxrate', '12M', '-bufsize', '24M'];

                    const isAudioAac = file.name.endsWith('.mp4');
                    const aArgs = isAudioAac
                        ? ['-c:a', 'copy']
                        : ['-c:a', 'aac', '-b:a', '256k', '-ac', '2'];

                    args.push(
                        '-map', '0:v:0',
                        '-map', '0:a:0?',
                        ...vArgs,
                        ...aArgs,
                        '-sn',
                        '-dn',
                        '-avoid_negative_ts', 'make_zero',
                        '-f', 'mp4',
                        '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
                        'pipe:1'
                    );

                    res.writeHead(200, {
                        'Content-Type': 'video/mp4',
                        'Accept-Ranges': 'none',
                        'Cache-Control': 'no-cache, no-store',
                        'X-Media-Duration': String(mediaDur),
                        'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, X-Media-Duration, X-Stream-Mode, X-FFmpeg-Available'
                    });

                    const ffmpegProc = spawn(RESOLVED_FFMPEG, args, { stdio: ['ignore', 'pipe', 'pipe'] });
                    let stderrBuf = '';
                    ffmpegProc.stderr.on('data', (chunk) => {
                        stderrBuf += chunk.toString('utf8');
                        if (!streamMediaDurations.has(infoHash)) {
                            const durMatch = stderrBuf.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
                            if (durMatch) {
                                const parsedSec = Math.round((parseInt(durMatch[1], 10) * 3600 + parseInt(durMatch[2], 10) * 60 + parseFloat(durMatch[3])) * 100) / 100;
                                if (parsedSec > 0) {
                                    streamMediaDurations.set(infoHash, parsedSec);
                                    console.log(`[StreamingTranscode] Duracao detectada (${infoHash}): ${parsedSec}s`);
                                }
                            }
                        }
                        if (stderrBuf.length > 16384) {
                            stderrBuf = stderrBuf.slice(-4096);
                        }
                    });

                    ffmpegProc.stdout.pipe(res);

                    const killFfmpeg = () => {
                        try { ffmpegProc.kill('SIGKILL'); } catch (_) {}
                    };
                    req.once('close', killFfmpeg);
                    res.once('close', killFfmpeg);

                    ffmpegProc.on('error', (err) => {
                        console.error('[StreamingTranscode] FFmpeg proc error:', err.message);
                        if (!res.headersSent) res.writeHead(500);
                        res.end();
                    });

                    return;
                }

                if (req.method === 'HEAD') {
                    res.writeHead(200, {
                        'Content-Length': total,
                        'Content-Type': contentType,
                        'Accept-Ranges': 'bytes',
                        'transferMode.dlna.org': 'Streaming',
                        'contentFeatures.dlna.org': 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000',
                        'X-Stream-Mode': 'direct',
                        'X-FFmpeg-Available': RESOLVED_FFMPEG ? '1' : '0',
                        'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, X-Media-Duration, X-Stream-Mode, X-FFmpeg-Available'
                    });
                    res.end();
                    return;
                }

                const range = req.headers.range;

                if (!range) {
                    res.writeHead(200, {
                        'Content-Length': total,
                        'Content-Type': contentType,
                        'Accept-Ranges': 'bytes',
                        'transferMode.dlna.org': 'Streaming',
                        'contentFeatures.dlna.org': 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000'
                    });
                    const stream = file.createReadStream();
                    stream.pipe(res);
                    req.once('close', () => {
                        if (stream && typeof stream.destroy === 'function') stream.destroy();
                    });
                    stream.on('error', (err) => {
                        console.error('[Streaming] Stream error:', err.message);
                        if (!res.headersSent) res.writeHead(500);
                        res.end();
                    });
                    return;
                }

                // Parsing e validação robusta de HTTP Range
                const matches = range.match(/bytes=(\d*)-(\d*)/);
                if (!matches) {
                    res.writeHead(416, { 'Content-Range': `bytes */${total}` });
                    res.end();
                    return;
                }

                let start;
                let end;

                if (matches[1] === '') {
                    const suffix = parseInt(matches[2], 10);
                    start = Math.max(0, total - suffix);
                    end = total - 1;
                } else if (matches[2] === '') {
                    start = parseInt(matches[1], 10);
                    end = total - 1;
                } else {
                    start = parseInt(matches[1], 10);
                    end = parseInt(matches[2], 10);
                }

                if (isNaN(start) || isNaN(end) || start > end || start >= total) {
                    res.writeHead(416, { 'Content-Range': `bytes */${total}` });
                    res.end();
                    return;
                }

                end = Math.min(end, total - 1);
                const chunkSize = (end - start) + 1;

                // Se houve seek no fluxo bruto, prioriza a janela de peças solicitada
                if (torrent && start > 0 && typeof torrent.critical === 'function' && total > 0) {
                    try {
                        const startPiece = file._startPiece || 0;
                        const endPiece = file._endPiece || (torrent.pieces ? torrent.pieces.length - 1 : 0);
                        const span = Math.max(1, endPiece - startPiece + 1);
                        const targetPiece = startPiece + Math.floor((start / total) * span);
                        torrent.critical(targetPiece, Math.min(endPiece, targetPiece + 8));
                    } catch (_) {}
                }

                res.writeHead(206, {
                    'Content-Range': `bytes ${start}-${end}/${total}`,
                    'Accept-Ranges': 'bytes',
                    'Content-Length': chunkSize,
                    'Content-Type': contentType,
                    'transferMode.dlna.org': 'Streaming',
                    'contentFeatures.dlna.org': 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000'
                });

                const stream = file.createReadStream({ start, end });
                stream.pipe(res);

                req.once('close', () => {
                    if (stream && typeof stream.destroy === 'function') {
                        stream.destroy();
                    }
                });

                stream.on('error', (err) => {
                    console.warn(`[Streaming] Range stream error (${start}-${end}):`, err.message);
                    if (stream && typeof stream.destroy === 'function') {
                        stream.destroy();
                    }
                });
            };

            if (completedLocalPath) {
                const localSize = fs.statSync(completedLocalPath).size;
                console.log(`[Streaming] Arquivo completo detectado em disco para ${infoHash}: "${path.basename(completedLocalPath)}" (${(localSize / 1024 / 1024).toFixed(1)} MB)`);
                streamFile({
                    path: completedLocalPath,
                    name: path.basename(completedLocalPath),
                    length: localSize,
                    progress: 1,
                    createReadStream: (opts) => fs.createReadStream(completedLocalPath, opts)
                });
                return;
            }

            if (torrent.ready && torrent.files && torrent.files.length > 0) {
                const videoFile = pickTorrentVideoFile(torrent.files, reqFileIdx);
                streamFile(videoFile);
            } else if (req.method === 'HEAD') {
                // Em requisições HEAD, não bloqueia indefinidamente o player se os metadados DHT ainda estiverem carregando
                let settled = false;
                const finishPendingHead = () => {
                    if (settled) return;
                    settled = true;
                    torrent.off('ready', onReadyHead);
                    clearTimeout(headTimer);
                    if (!res.headersSent && !res.destroyed) {
                        res.writeHead(200, {
                            'Content-Type': 'video/mp4',
                            'Accept-Ranges': 'bytes',
                            'X-Stream-Mode': 'direct',
                            'X-Torrent-Pending': '1',
                            'X-FFmpeg-Available': RESOLVED_FFMPEG ? '1' : '0',
                            'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, X-Media-Duration, X-Stream-Mode, X-FFmpeg-Available, X-Torrent-Pending'
                        });
                        res.end();
                    }
                };
                const onReadyHead = () => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(headTimer);
                    if (res.destroyed || res.writableEnded) return;
                    const videoFile = pickTorrentVideoFile(torrent.files, reqFileIdx);
                    streamFile(videoFile);
                };
                const headTimer = setTimeout(finishPendingHead, 1800);
                torrent.once('ready', onReadyHead);
                req.once('close', () => {
                    settled = true;
                    clearTimeout(headTimer);
                    torrent.off('ready', onReadyHead);
                });
            } else {
                const onReadyGet = () => {
                    if (res.destroyed || res.writableEnded) return;
                    const videoFile = pickTorrentVideoFile(torrent.files, reqFileIdx);
                    streamFile(videoFile);
                };
                torrent.once('ready', onReadyGet);
                req.once('close', () => {
                    torrent.off('ready', onReadyGet);
                });
            }
            return;
        }

        // Start a download
        if (pathname === '/api/downloads/start' && req.method === 'POST') {
            readJsonBody(req, res).then(async body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const data = body;
                    const { magnet, imdbId, title, quality, filename, isSeries, seriesName, season, episode, overview, year, franchiseName } = data;
                    let poster = data.poster || '';
                    let backdrop = data.backdrop || poster;

                    if (!poster && imdbId) {
                        try {
                            const local = getMovieById(imdbId);
                            if (local && local.poster) {
                                poster = local.poster;
                                backdrop = local.backdrop || local.poster;
                            } else if (imdbId.startsWith('tt')) {
                                poster = `https://images.metahub.space/poster/medium/${imdbId}/img`;
                                backdrop = `https://images.metahub.space/background/medium/${imdbId}/img`;
                            }
                        } catch (_) {}
                    }

                    if (!magnet) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'magnet URL is required' }));
                        return;
                    }

                    const hashMatch = magnet.match(/btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/i);
                    const infoHash = hashMatch ? hashMatch[1].toLowerCase() : null;

                    if (!infoHash) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'Invalid magnet link' }));
                        return;
                    }

                    // Cancela qualquer timer de encerramento de stream temporário caso o usuário tenha clicado em Baixar
                    if (streamIdleTimers.has(infoHash)) {
                        clearTimeout(streamIdleTimers.get(infoHash));
                        streamIdleTimers.delete(infoHash);
                    }

                    let isDriveTarget = data.destination === 'drive' || data.destination === 'gdrive';
                    if (isDriveTarget) {
                        let driveFreeGB = null;
                        try {
                            if (PLATFORM_DOWNLOAD_PATH && fs.existsSync(PLATFORM_DOWNLOAD_PATH)) {
                                const st = fs.statfsSync(PLATFORM_DOWNLOAD_PATH);
                                driveFreeGB = (st.bfree * st.bsize) / (1024 ** 3);
                            }
                        } catch (_) {}
                        if (driveFreeGB !== null && driveFreeGB < 1.5 && !data.forceDrive) {
                            console.warn(`[TorrentService] Espaço insuficiente no Google Drive (${driveFreeGB.toFixed(1)} GB livres). Redirecionando download para Pasta Local (D:\\Filmes)...`);
                            isDriveTarget = false;
                        }
                    }
                    const baseFolder = isDriveTarget ? PLATFORM_DOWNLOAD_PATH : SAVE_PATH;
                    const org = getOrganizedDownloadPath(baseFolder, title, filename, { isSeries, seriesName, season, episode, franchiseName });
                    try {
                        if (!fs.existsSync(org.targetPath)) {
                            fs.mkdirSync(org.targetPath, { recursive: true });
                        }
                    } catch (e) {
                        console.warn('[TorrentService] Could not create target directory:', e.message);
                    }

                    if (!poster && title) {
                        try {
                            const found = searchCatalog({ q: title, limit: 1 })?.movies?.[0];
                            if (found && found.poster) {
                                poster = found.poster;
                                backdrop = found.backdrop || found.poster;
                            }
                        } catch (_) {}
                    }

                    console.log(`[TorrentService] Starting organized download: "${title || filename}" into ${org.targetPath} (Destino: ${isDriveTarget ? 'Google Drive' : 'Pasta Local'}, ${org.category}: ${org.groupName || 'filme'})`);

                    const existingMeta = downloadsRegistry.get(infoHash);
                    let existingTorrent = getActiveTorrent(infoHash);
                    if (existingTorrent && isInsideStreamCache(existingTorrent.path || existingMeta?.savePath)) {
                        const staleCachePath = existingTorrent.path || existingMeta?.savePath;
                        try {
                            existingTorrent.destroy({ destroyStore: true }, () => {
                                setTimeout(() => {
                                    try { if (staleCachePath) fs.rmSync(staleCachePath, { recursive: true, force: true }); } catch (_) {}
                                }, 300);
                            });
                        } catch (_) {}
                        existingTorrent = null;
                    }

                    const metaItem = {
                        id: infoHash,
                        imdbId: imdbId || existingMeta?.imdbId || '',
                        title: title || filename || existingMeta?.title || 'Filme',
                        quality: (quality && quality !== 'Streaming') ? quality : (existingMeta?.quality && existingMeta.quality !== 'Streaming' ? existingMeta.quality : '1080p Full HD'),
                        magnet: magnet,
                        poster: poster || existingMeta?.poster || '',
                        backdrop: backdrop || existingMeta?.backdrop || poster || '',
                        overview: overview || existingMeta?.overview || '',
                        year: year || existingMeta?.year || '',
                        category: org.category,
                        groupName: org.groupName,
                        franchiseName: franchiseName || (org.category === 'franchise' ? org.groupName : null),
                        isSeries: Boolean(isSeries || org.category === 'series'),
                        seriesName: (isSeries || org.category === 'series') ? (seriesName || org.groupName) : null,
                        season: season || null,
                        episode: episode || null,
                        destination: isDriveTarget ? 'drive' : 'local',
                        destinationPath: org.displayPath,
                        savePath: existingTorrent?.path || org.targetPath,
                        saveLocation: isDriveTarget ? 'Google Drive (G:\\Meu Drive\\cinelar)' : 'Pasta Local (D:\\Filmes)',
                        status: existingTorrent?.done ? 'completed' : 'queued',
                        progress: existingTorrent ? parseFloat((existingTorrent.progress * 100).toFixed(1)) : 0,
                        isPaused: false,
                        errorMessage: null,
                        error: null,
                        createdAt: existingMeta?.createdAt || new Date().toISOString()
                    };
                    metaItem.magnet = enrichMagnetWithTrackers(magnet);
                    downloadsRegistry.set(infoHash, metaItem);

                    const launchRes = enqueueOrStartDownload(metaItem, { forceImmediate: Boolean(data.forceImmediate) });
                    persistDownloads();

                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({
                        success: true,
                        queued: launchRes.queued,
                        message: launchRes.queued
                            ? 'Adicionado à fila de downloads (iniciará automaticamente ao liberar vaga)'
                            : (existingTorrent ? 'Download ativo vinculado com sucesso' : 'Download iniciado com sucesso'),
                        id: infoHash,
                        title: title || filename
                    }));
                } catch (e) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: e.message }));
                }
            });
            return;
        }

        // Batch actions on downloads (pause-all, resume-all, clear-completed, retry-failed, boost-active)
        if (pathname === '/api/downloads/batch' && req.method === 'POST') {
            readJsonBody(req, res).then(body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const action = String(body?.action || '').trim().toLowerCase();
                    let affected = 0;

                    if (action === 'pause-all') {
                        for (const item of downloadsRegistry.values()) {
                            if (!item || item.quality === 'Streaming') continue;
                            if (item.status === 'completed' || item.status === 'error') continue;
                            streamPausedHashes.delete(item.id);
                            const t = getActiveTorrent(item.id);
                            if (t && !t.done && !t.paused) {
                                try { t.pause(); } catch (_) {}
                            }
                            if (!item.isPaused || item.status !== 'paused') {
                                item.status = 'paused';
                                item.isPaused = true;
                                affected++;
                            }
                        }
                        persistDownloads();
                    } else if (action === 'resume-all') {
                        for (const item of downloadsRegistry.values()) {
                            if (!item || item.quality === 'Streaming') continue;
                            if (item.status === 'completed') continue;
                            if (item.isPaused || item.status === 'paused' || item.status === 'error') {
                                streamPausedHashes.delete(item.id);
                                item.isPaused = false;
                                item.errorMessage = null;
                                item.error = null;
                                item.status = 'queued';
                                affected++;
                            }
                        }
                        processDownloadQueue();
                        persistDownloads();
                    } else if (action === 'retry-failed') {
                        for (const item of downloadsRegistry.values()) {
                            if (!item || item.quality === 'Streaming') continue;
                            if (item.status === 'error' || item.errorMessage) {
                                item.isPaused = false;
                                item.errorMessage = null;
                                item.error = null;
                                item.status = 'queued';
                                affected++;
                            }
                        }
                        processDownloadQueue();
                        persistDownloads();
                    } else if (action === 'clear-completed') {
                        for (const [key, item] of Array.from(downloadsRegistry.entries())) {
                            if (!item || item.quality === 'Streaming') continue;
                            const t = getActiveTorrent(key);
                            if (item.status === 'completed' || t?.done || (item.progress && item.progress >= 100)) {
                                if (t) {
                                    try { t.destroy({ destroyStore: false }); } catch (_) {}
                                }
                                downloadsRegistry.delete(key);
                                affected++;
                            }
                        }
                        persistDownloads();
                    } else if (action === 'boost-active') {
                        for (const item of downloadsRegistry.values()) {
                            if (!item || item.quality === 'Streaming' || item.status !== 'downloading' || item.isPaused) continue;
                            const t = getActiveTorrent(item.id);
                            if (t && !t.destroyed && !t.done) {
                                if (reannounceTorrent(t)) affected++;
                            }
                        }
                    } else {
                        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({ success: false, error: 'Ação em lote inválida' }));
                        return;
                    }

                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: true, action, affected }));
                } catch (err) {
                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: false, error: err.message }));
                }
            });
            return;
        }

        // Pause download
        if (pathname.startsWith('/api/downloads/') && pathname.endsWith('/pause') && req.method === 'POST') {
            const id = pathname.replace('/api/downloads/', '').replace('/pause', '').trim().toLowerCase();
            streamPausedHashes.delete(id);
            const torrent = getActiveTorrent(id);
            if (torrent) {
                try {
                    torrent.pause();
                } catch (e) {
                    console.warn(`[TorrentService] Erro ao pausar torrent ${id}:`, e.message);
                }
            }
            const meta = downloadsRegistry.get(id);
            if (meta) {
                meta.status = 'paused';
                meta.isPaused = true;
                persistDownloads();
            }
            setImmediate(processDownloadQueue);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ success: true, message: 'Download pausado', id }));
            return;
        }

        // Prioritize queued download to start immediately
        if (pathname.startsWith('/api/downloads/') && pathname.endsWith('/prioritize') && req.method === 'POST') {
            const id = pathname.replace('/api/downloads/', '').replace('/prioritize', '').trim().toLowerCase();
            streamPausedHashes.delete(id);
            const meta = downloadsRegistry.get(id);
            if (!meta) {
                res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ success: false, error: 'Download não encontrado' }));
                return;
            }
            const launchRes = enqueueOrStartDownload(meta, { forceImmediate: true });
            persistDownloads();
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
                success: true,
                id,
                started: launchRes.started,
                message: `Download "${meta.title}" priorizado para início imediato!`
            }));
            return;
        }

        // Force tracker & DHT re-announce boost on active download
        if (pathname.startsWith('/api/downloads/') && pathname.endsWith('/boost') && req.method === 'POST') {
            const id = pathname.replace('/api/downloads/', '').replace('/boost', '').trim().toLowerCase();
            streamPausedHashes.delete(id);
            const meta = downloadsRegistry.get(id);
            let torrent = getActiveTorrent(id);
            if (!torrent && meta && meta.magnet) {
                enqueueOrStartDownload(meta, { forceImmediate: true });
                persistDownloads();
                torrent = getActiveTorrent(id);
            }
            const boosted = torrent ? reannounceTorrent(torrent) : false;
            if (torrent && !torrent.done) {
                try {
                    if (torrent.paused && typeof torrent.resume === 'function') torrent.resume();
                } catch (_) {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
                success: true,
                id,
                boosted,
                numPeers: torrent?.numPeers || 0,
                downloadSpeed: formatBytes(torrent?.downloadSpeed || 0) + '/s',
                message: boosted
                    ? 'Fontes reconsultadas via trackers e DHT para acelerar a conexão!'
                    : 'Download priorizado na fila!'
            }));
            return;
        }

        // Switch download destination (e.g. migrate from Google Drive to local PC or vice-versa)
        if (pathname.startsWith('/api/downloads/') && pathname.endsWith('/switch-destination') && req.method === 'POST') {
            const id = pathname.replace('/api/downloads/', '').replace('/switch-destination', '').trim().toLowerCase();
            readJsonBody(req, res).then(async body => {
                if (body === BODY_READ_FAILED) return;
                const targetDest = (body?.destination === 'drive' || body?.destination === 'gdrive') ? 'drive' : 'local';
                const meta = downloadsRegistry.get(id);
                if (!meta) {
                    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ success: false, error: 'Download não encontrado' }));
                    return;
                }

                // Destrói instância do torrent atual se estiver ativa
                const existingTorrent = getActiveTorrent(id);
                if (existingTorrent) {
                    try {
                        existingTorrent.destroy();
                    } catch (_) {}
                }

                const isDriveTarget = targetDest === 'drive';
                const baseFolder = isDriveTarget ? PLATFORM_DOWNLOAD_PATH : SAVE_PATH;
                const org = getOrganizedDownloadPath(baseFolder, meta.title, meta.filename, {
                    isSeries: meta.isSeries,
                    seriesName: meta.seriesName,
                    season: meta.season,
                    episode: meta.episode
                });

                try {
                    if (!fs.existsSync(org.targetPath)) {
                        fs.mkdirSync(org.targetPath, { recursive: true });
                    }
                } catch (e) {
                    console.warn('[TorrentService] Could not create target directory:', e.message);
                }

                meta.destination = isDriveTarget ? 'drive' : 'local';
                meta.destinationPath = org.displayPath;
                meta.savePath = org.targetPath;
                meta.saveLocation = isDriveTarget ? 'Google Drive (G:\\Meu Drive\\cinelar)' : 'Pasta Local (D:\\Filmes)';
                meta.status = 'downloading';
                meta.isPaused = false;
                meta.errorMessage = null;
                meta.error = null;

                if (meta.magnet) {
                    enqueueOrStartDownload(meta, { forceImmediate: true });
                }

                persistDownloads();
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({
                    success: true,
                    id,
                    destination: meta.destination,
                    destinationPath: meta.destinationPath,
                    savePath: meta.savePath,
                    saveLocation: meta.saveLocation,
                    message: `Destino alterado para ${meta.saveLocation}`
                }));
            });
            return;
        }

        // Resume download
        if (pathname.startsWith('/api/downloads/') && pathname.endsWith('/resume') && req.method === 'POST') {
            const id = pathname.replace('/api/downloads/', '').replace('/resume', '').trim().toLowerCase();
            streamPausedHashes.delete(id);
            let torrent = getActiveTorrent(id);
            const meta = downloadsRegistry.get(id);

            // Se o download deu erro de espaço no Google Drive e não tem espaço suficiente no Drive, migra automaticamente para D:\Filmes
            if (meta) {
                const targetCheck = String(meta.destinationPath || meta.savePath || '').toLowerCase();
                const isLocal = targetCheck.startsWith('d:\\') || targetCheck.startsWith('d:/') || targetCheck.startsWith('c:\\') || targetCheck.startsWith('c:/');
                const isDrive = !isLocal && (meta.destination === 'drive' || targetCheck.startsWith('g:\\') || targetCheck.startsWith('g:/') || targetCheck.includes('meu drive') || targetCheck.includes('cinelar'));
                if (isDrive && (meta.errorMessage?.includes('insuficiente') || meta.status === 'error')) {
                    console.log(`[TorrentService] Retomando download "${meta.title}" que falhou no Google Drive por falta de espaço. Migrando para Pasta Local (D:\\Filmes)...`);
                    if (torrent) {
                        try { torrent.destroy(); } catch (_) {}
                        torrent = null;
                    }
                    const org = getOrganizedDownloadPath(SAVE_PATH, meta.title, meta.filename, {
                        isSeries: meta.isSeries,
                        seriesName: meta.seriesName,
                        season: meta.season,
                        episode: meta.episode
                    });
                    try {
                        if (!fs.existsSync(org.targetPath)) fs.mkdirSync(org.targetPath, { recursive: true });
                    } catch (_) {}
                    meta.destination = 'local';
                    meta.destinationPath = org.displayPath;
                    meta.savePath = org.targetPath;
                    meta.saveLocation = `Pasta Local (${SAVE_PATH})`;
                }
            }

            if (meta) {
                meta.errorMessage = null;
                meta.error = null;
                meta.isPaused = false;
                enqueueOrStartDownload(meta, { forceImmediate: true });
                persistDownloads();
            } else if (torrent) {
                try {
                    torrent.resume();
                } catch (e) {
                    console.warn(`[TorrentService] Erro ao retomar torrent ${id}:`, e.message);
                }
            }

            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ success: true, message: 'Download retomado', id }));
            return;
        }

        // Cancel / delete download (ultra-responsivo: remove do registro e responde em <1ms, limpando disco em background)
        if (pathname.startsWith('/api/downloads/') && req.method === 'DELETE') {
            const rawId = decodeURIComponent(pathname.replace('/api/downloads/', '')).trim();
            const id = rawId.toLowerCase();
            let targetKey = id;
            let item = downloadsRegistry.get(id);
            if (!item) {
                for (const [k, v] of downloadsRegistry.entries()) {
                    if (
                        String(v?.imdbId || '').toLowerCase() === id ||
                        String(v?.id || '').toLowerCase() === id ||
                        String(v?.title || '').toLowerCase() === id
                    ) {
                        targetKey = k;
                        item = v;
                        break;
                    }
                }
            }
            const torrent = getActiveTorrent(targetKey);
            streamPausedHashes.delete(targetKey);
            const deleteFiles = urlObj.searchParams.get('deleteFiles') !== 'false';

            // Verifica também se corresponde a um filme local escaneado em D:\Filmes ou G:\Meu Drive (ex: quando chamado via imdbId tt...)
            let matchedLocalFile = null;
            if (deleteFiles) {
                try {
                    const localList = getCachedLocalMovies() || [];
                    matchedLocalFile = localList.find(m =>
                        String(m.imdbId || '').toLowerCase() === id ||
                        String(m.id || '').toLowerCase() === id ||
                        String(m.title || '').toLowerCase() === id ||
                        String(m.cleanName || '').toLowerCase() === id
                    ) || null;
                } catch (_) {}
            }

            console.log(`[TorrentService] Removendo download: ${id} ("${item?.title || matchedLocalFile?.title || torrent?.name || 'desconhecido'}"), deleteFiles=${deleteFiles}`);

            downloadsRegistry.delete(targetKey);
            persistDownloads();
            setImmediate(processDownloadQueue);

            if (deleteFiles) {
                if (item?.savePath) removeFileFromLocalCache(item.savePath);
                if (matchedLocalFile?.filePath) removeFileFromLocalCache(matchedLocalFile.filePath);
                invalidateLocalSetsCache();
            }

            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
                success: true,
                message: deleteFiles ? 'Download e arquivos excluídos do computador com sucesso' : 'Registro removido da lista'
            }));

            setImmediate(() => {
                if (deleteFiles) {
                    if (item || torrent) {
                        const targetSaveBase = (item?.destination === 'drive' || (item?.savePath && PLATFORM_DOWNLOAD_PATH && isPathInsideBase(item.savePath, PLATFORM_DOWNLOAD_PATH)))
                            ? PLATFORM_DOWNLOAD_PATH
                            : SAVE_PATH;
                        cleanupCancelledDownload(item, torrent, targetSaveBase);
                    }
                    if (matchedLocalFile?.filePath && fs.existsSync(matchedLocalFile.filePath) && isAllowedMediaPath(matchedLocalFile.filePath)) {
                        try {
                            const fileBase = (PLATFORM_DOWNLOAD_PATH && isPathInsideBase(matchedLocalFile.filePath, PLATFORM_DOWNLOAD_PATH)) ? PLATFORM_DOWNLOAD_PATH : SAVE_PATH;
                            fs.unlinkSync(matchedLocalFile.filePath);
                            const parentDir = path.dirname(matchedLocalFile.filePath);
                            if (parentDir && path.resolve(parentDir).toLowerCase() !== path.resolve(fileBase).toLowerCase()) {
                                const rem = fs.readdirSync(parentDir);
                                if (rem.length === 0) fs.rmdirSync(parentDir);
                            }
                        } catch (_) {}
                    }
                    scanLocalMovies(SAVE_PATH);
                } else if (torrent) {
                    try {
                        torrent.destroy({ destroyStore: false });
                    } catch (_) {}
                }
            });
            return;
        }

        // Rename download title
        if (pathname === '/api/downloads/rename' && req.method === 'POST') {
            readJsonBody(req, res).then(body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const data = body;
                    const { id, newTitle } = data;
                    if (!id || !newTitle) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'Parâmetros id e newTitle são obrigatórios' }));
                        return;
                    }

                    const item = downloadsRegistry.get(id.toLowerCase());
                    if (!item) {
                        res.writeHead(404, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'Download não encontrado' }));
                        return;
                    }

                    item.title = newTitle.trim();
                    persistDownloads();

                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({
                        success: true,
                        message: 'Título do download alterado com sucesso',
                        id,
                        title: item.title
                    }));
                } catch (e) {
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: e.message }));
                }
            });
            return;
        }

        // Launch in qBittorrent directly
        if (pathname === '/api/qbittorrent/open' && req.method === 'POST') {
            readJsonBody(req, res).then(body => {
                if (body === BODY_READ_FAILED) return;
                try {
                    const data = body;
                    const magnet = typeof data.magnet === 'string' ? data.magnet.trim() : '';
                    if (!magnet || !/^magnet:\?xt=urn:btih:/i.test(magnet)) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'Valid magnet parameter is required' }));
                        return;
                    }

                    const qbtExe = 'C:\\Program Files\\qBittorrent\\qbittorrent.exe';
                    if (fs.existsSync(qbtExe)) {
                        spawn(qbtExe, [magnet], { detached: true, stdio: 'ignore' }).unref();
                        res.writeHead(200, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ success: true, message: 'Enviado para o qBittorrent com sucesso!' }));
                    } else {
                        res.writeHead(404, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'qBittorrent não encontrado em ' + qbtExe }));
                    }
                } catch (e) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: e.message }));
                }
            });
            return;
        }

        // -----------------------------------------------------------------
        // Servidor Web Estático Cine Lar TV (react-tv-app/dist) com Gzip e Cache
        // -----------------------------------------------------------------
        if (req.method === 'GET' || req.method === 'HEAD') {
            const DIST_DIR = WEB_DIST_DIR;
            if (fs.existsSync(DIST_DIR)) {
                let reqPath = pathname;
                if (reqPath === '/' || !reqPath) reqPath = '/index.html';

                const safePath = path.normalize(reqPath).replace(/^(\.\.[\/\\])+/, '');
                let filePath = path.join(DIST_DIR, safePath);
                if (!isPathInsideBase(filePath, DIST_DIR)) {
                    res.writeHead(403, { 'Content-Type': 'text/plain' });
                    res.end('Forbidden');
                    return;
                }

                // Rota SPA: se arquivo não existe e não tem extensão, entrega index.html
                if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
                    if (!path.extname(safePath)) {
                        filePath = path.join(DIST_DIR, 'index.html');
                    }
                }

                if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
                    const ext = path.extname(filePath).toLowerCase();
                    const mimeTypes = {
                        '.html': 'text/html; charset=utf-8',
                        '.js': 'application/javascript; charset=utf-8',
                        '.css': 'text/css; charset=utf-8',
                        '.json': 'application/json; charset=utf-8',
                        '.webmanifest': 'application/manifest+json; charset=utf-8',
                        '.png': 'image/png',
                        '.jpg': 'image/jpeg',
                        '.jpeg': 'image/jpeg',
                        '.webp': 'image/webp',
                        '.svg': 'image/svg+xml',
                        '.ico': 'image/x-icon',
                        '.woff': 'font/woff',
                        '.woff2': 'font/woff2',
                        '.wgt': 'application/vnd.tizen.wgt'
                    };
                    const contentType = mimeTypes[ext] || 'application/octet-stream';

                    const headers = {
                        'Content-Type': contentType
                    };

                    if (pathname.startsWith('/assets/')) {
                        headers['Cache-Control'] = 'public, max-age=31536000, immutable';
                    } else if (ext === '.html' || ext === '.webmanifest') {
                        headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
                    } else {
                        headers['Cache-Control'] = 'public, max-age=86400';
                    }

                    const acceptEncoding = req.headers['accept-encoding'] || '';
                    const canGzip = /\bgzip\b/.test(acceptEncoding) && ['.html', '.js', '.css', '.json', '.svg'].includes(ext);

                    if (canGzip) {
                        headers['Content-Encoding'] = 'gzip';
                        res.writeHead(200, headers);
                        if (req.method === 'HEAD') {
                            res.end();
                            return;
                        }
                        const rawStream = fs.createReadStream(filePath);
                        const gzip = zlib.createGzip({ level: 6 });
                        rawStream.pipe(gzip).pipe(res);
                        return;
                    } else {
                        const stat = fs.statSync(filePath);
                        headers['Content-Length'] = stat.size;
                        res.writeHead(200, headers);
                        if (req.method === 'HEAD') {
                            res.end();
                            return;
                        }
                        fs.createReadStream(filePath).pipe(res);
                        return;
                    }
                }
            }
        }

        // 404 for unknown routes
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found' }));
    } catch (globalErr) {
        console.error('[TorrentService] Unhandled server error:', globalErr);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: globalErr.message }));
    }
});

server.on('error', (err) => {
    console.error('[TorrentService] HTTP Server error:', err?.message || err);
    if (err?.code === 'EADDRINUSE') {
        console.error(`[TorrentService] Porta ${PORT} já está em uso.`);
        process.exit(1);
    }
});

function shutdownGracefully(signal) {
    console.log(`[TorrentService] Encerrando servidor (${signal})...`);
    try { persistDownloads(); } catch (_) {}
    try {
        client.destroy(() => {
            server.close(() => process.exit(0));
        });
        setTimeout(() => process.exit(0), 2500).unref();
    } catch (_) {
        process.exit(0);
    }
}

process.on('SIGINT', () => shutdownGracefully('SIGINT'));
process.on('SIGTERM', () => shutdownGracefully('SIGTERM'));
process.on('message', (msg) => {
    if (msg === 'shutdown' || msg?.type === 'shutdown') {
        shutdownGracefully('IPC');
    }
});

server.listen(PORT, HOST, () => {
    const localIp = getLocalIpAddress();
    console.log(`=======================================================`);
    console.log(`Cine Lar TV - Servidor e Plataforma de Streaming`);
    console.log(`Local:             http://localhost:${PORT}`);
    console.log(`Smart TV / Rede:   http://${localIp}:${PORT}`);
    console.log(`Pasta de Midia:    ${SAVE_PATH}`);
    console.log(`=======================================================`);

    if (typeof process.send === 'function') {
        try {
            process.send({ type: 'ready', port: Number(PORT), localIp });
        } catch (_) {}
    }

    // Start background catalog seeding
    seedCatalog(SAVE_PATH).catch(err => {
        console.warn('[TorrentService] Background seeding error:', err.message);
    });
});
