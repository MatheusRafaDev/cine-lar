const { app, BrowserWindow, Tray, Menu, ipcMain, shell, clipboard, nativeImage, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const { spawn } = require('child_process');
const { resolveSyncRepoDir, hasPlayableLiveBuild, getRepoInfo, syncWithGit } = require('./gitUpdater');

const PORT = Number(process.env.PORT || 8085);
const SERVER_LOCAL_URL = `http://127.0.0.1:${PORT}`;
const APP_VERSION = app.getVersion() || '2.1.0';

// Evita multiplas instancias simultaneas (comportamento estilo Discord)
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let splashWindow = null;
let tray = null;
let backendProc = null;
let backendOwned = false;
let isQuitting = false;
let trayBalloonShown = false;
let latestServerStatus = null;
let gitSyncInFlight = null;
let gitPeriodicTimer = null;
let latestGitStatus = {
  state: 'idle',
  shortSha: '',
  branch: 'main',
  message: 'Verificação automática ativada',
  repoDir: '',
  checkedAt: null
};

const SETTINGS_PATH = path.join(app.getPath('userData'), 'desktop-settings.json');
const DEFAULT_SETTINGS = {
  minimizeToTray: true,
  openAtLogin: false,
  autoUpdateGit: true,
  gitRepoPath: '',
  windowBounds: { width: 1360, height: 840 }
};

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        windowBounds: { ...DEFAULT_SETTINGS.windowBounds, ...(parsed.windowBounds || {}) }
      };
    }
  } catch (_) {}
  return { ...DEFAULT_SETTINGS };
}

function saveSettings(next) {
  try {
    const dir = path.dirname(SETTINGS_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(next, null, 2), 'utf8');
  } catch (_) {}
}

let desktopSettings = loadSettings();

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

function getAssetPath(fileName) {
  return path.join(__dirname, 'assets', fileName);
}

function getBackendPaths() {
  const userDataDir = app.getPath('userData');
  const liveRepoDir = resolveSyncRepoDir(desktopSettings.gitRepoPath, userDataDir);
  const live = hasPlayableLiveBuild(liveRepoDir);

  if (app.isPackaged) {
    const bundledBackendEntry = path.join(process.resourcesPath, 'torrent-service', 'server.js');
    const bundledBackendCwd = path.join(process.resourcesPath, 'torrent-service');
    const bundledWebDist = path.join(process.resourcesPath, 'web-dist');

    return {
      serverEntry: live.hasBackend ? path.join(liveRepoDir, 'torrent-service', 'server.js') : bundledBackendEntry,
      serverCwd: live.hasBackend ? path.join(liveRepoDir, 'torrent-service') : bundledBackendCwd,
      webDistDir: live.hasFrontend ? path.join(liveRepoDir, 'react-tv-app', 'dist') : bundledWebDist,
      dataDir: path.join(userDataDir, 'data'),
      usingLiveGit: Boolean(live.hasBackend || live.hasFrontend),
      liveRepoDir
    };
  }

  return {
    serverEntry: path.resolve(__dirname, '..', 'torrent-service', 'server.js'),
    serverCwd: path.resolve(__dirname, '..', 'torrent-service'),
    webDistDir: path.resolve(__dirname, '..', 'react-tv-app', 'dist'),
    dataDir: path.resolve(__dirname, '..', 'torrent-service'),
    usingLiveGit: true,
    liveRepoDir: liveRepoDir || path.resolve(__dirname, '..')
  };
}

function broadcastGitStatus(status) {
  latestGitStatus = { ...latestGitStatus, ...status };
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('git:status', latestGitStatus);
  }
  updateTrayMenu();
}

async function runGitSync({ duringBoot = false, interactive = false, allowCloneFallback = false } = {}) {
  if (gitSyncInFlight) return gitSyncInFlight;

  gitSyncInFlight = (async () => {
    try {
      const userDataDir = app.getPath('userData');
      broadcastGitStatus({ state: 'checking', message: 'Verificando atualizações no Git...' });

      const result = await syncWithGit({
        preferredRepoDir: desktopSettings.gitRepoPath,
        appUserDataDir: userDataDir,
        allowCloneFallback,
        fetchTimeoutMs: duringBoot ? 5500 : 12000,
        onProgress: (msg) => {
          if (duringBoot) updateSplashStatus(msg);
          broadcastGitStatus({ state: 'syncing', message: msg });
        }
      });

      if (result.repoDir && !desktopSettings.gitRepoPath) {
        desktopSettings = { ...desktopSettings, gitRepoPath: result.repoDir };
        saveSettings(desktopSettings);
      }

      broadcastGitStatus(result);

      if (result.updated && !duringBoot) {
        if (result.needsBackendRestart) {
          await stopOwnedBackend();
          await ensureBackendRunning();
        }
        if ((result.needsFrontendReload || result.needsBackendRestart) && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.reloadIgnoringCache();
        }
        try {
          if (Notification.isSupported()) {
            new Notification({
              title: 'Cine Lar atualizado via Git!',
              body: result.message || 'Nova versão aplicada automaticamente.',
              icon: getAssetPath('icon.png')
            }).show();
          }
        } catch (_) {}
      } else if (interactive && result.electronShellChanged) {
        try {
          if (Notification.isSupported()) {
            new Notification({
              title: 'Atualização do Electron baixada',
              body: 'Alterações no shell desktop foram baixadas no repositório Git.',
              icon: getAssetPath('icon.png')
            }).show();
          }
        } catch (_) {}
      }

      return result;
    } catch (err) {
      const errStatus = {
        state: 'error',
        updated: false,
        checkedAt: new Date().toISOString(),
        message: err?.message || 'Erro ao sincronizar com o Git.'
      };
      broadcastGitStatus(errStatus);
      return errStatus;
    } finally {
      gitSyncInFlight = null;
    }
  })();

  return gitSyncInFlight;
}

function setupPeriodicGitSync() {
  if (gitPeriodicTimer) {
    clearInterval(gitPeriodicTimer);
    gitPeriodicTimer = null;
  }
  if (!desktopSettings.autoUpdateGit) return;

  // Verifica novas atualizacoes no GitHub a cada 30 minutos em segundo plano
  gitPeriodicTimer = setInterval(() => {
    if (!isQuitting && desktopSettings.autoUpdateGit) {
      runGitSync({ duringBoot: false, interactive: false }).catch(() => {});
    }
  }, 30 * 60 * 1000);
}

function probeServerStatus(timeoutMs = 1200) {
  return new Promise((resolve) => {
    const req = http.get(`${SERVER_LOCAL_URL}/api/status`, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        resolve(null);
        return;
      }
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          latestServerStatus = parsed;
          resolve(parsed);
        } catch (_) {
          resolve({ status: 'online' });
        }
      });
    });
    req.on('error', () => resolve(null));
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      resolve(null);
    });
  });
}

function updateSplashStatus(text) {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.webContents.send('splash:status', text);
  }
}

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 320,
    height: 360,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    alwaysOnTop: true,
    center: true,
    show: false,
    icon: getAssetPath('icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'splash-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  splashWindow.loadFile(path.join(__dirname, 'splash.html'));
  splashWindow.once('ready-to-show', () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.show();
    }
  });
}

async function ensureBackendRunning() {
  updateSplashStatus('Verificando serviço local...');
  const existing = await probeServerStatus(800);
  if (existing) {
    backendOwned = false;
    updateSplashStatus('Conectado ao servidor Cine Lar!');
    return true;
  }

  const { serverEntry, serverCwd, webDistDir, dataDir } = getBackendPaths();
  if (!fs.existsSync(serverEntry)) {
    updateSplashStatus('Modo Nuvem (backend não encontrado)');
    return false;
  }

  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  updateSplashStatus('Iniciando motor Cine Lar...');
  const childEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    PORT: String(PORT),
    HOST: '0.0.0.0',
    CINELAR_DATA_DIR: dataDir,
    CINELAR_WEB_DIR: webDistDir
  };

  backendOwned = true;
  backendProc = spawn(process.execPath, [serverEntry], {
    cwd: serverCwd,
    env: childEnv,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  backendProc.stdout.on('data', (chunk) => {
    const line = String(chunk).trim();
    if (line) console.log('[Backend]', line);
  });

  backendProc.stderr.on('data', (chunk) => {
    const line = String(chunk).trim();
    if (line) console.warn('[Backend:ERR]', line);
  });

  backendProc.on('exit', (code) => {
    console.log(`[Electron] Backend encerrado (código ${code})`);
    backendProc = null;
    if (!isQuitting && backendOwned) {
      setTimeout(() => {
        if (!isQuitting) {
          ensureBackendRunning().then(() => updateTrayMenu()).catch(() => {});
        }
      }, 2500);
    }
  });

  for (let i = 0; i < 45; i++) {
    const status = await probeServerStatus(600);
    if (status) {
      updateSplashStatus('Carregando interface cinematográfica...');
      return true;
    }
    if (!backendProc) break;
    await new Promise(r => setTimeout(r, 250));
  }

  return false;
}

function stopOwnedBackend() {
  return new Promise((resolve) => {
    if (!backendProc || !backendOwned) {
      resolve();
      return;
    }
    const proc = backendProc;
    backendOwned = false;
    backendProc = null;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    proc.once('exit', done);
    try {
      proc.kill('SIGTERM');
    } catch (_) {
      done();
      return;
    }
    setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch (_) {}
      done();
    }, 2000);
  });
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

function createMainWindow(serverOnline) {
  const bounds = desktopSettings.windowBounds || DEFAULT_SETTINGS.windowBounds;

  mainWindow = new BrowserWindow({
    width: Math.max(960, Number(bounds.width) || 1360),
    height: Math.max(640, Number(bounds.height) || 840),
    minWidth: 960,
    minHeight: 640,
    frame: false,
    backgroundColor: '#0B0B0A',
    show: false,
    icon: getAssetPath('icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  mainWindow.setMenuBarVisibility(false);

  const revealMain = () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
      splashWindow = null;
    }
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
      mainWindow.focus();
    }
  };

  mainWindow.once('ready-to-show', revealMain);

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('win:maximized', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('win:maximized', false);
  });

  const persistWindowBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized() || mainWindow.isFullScreen()) return;
    const b = mainWindow.getBounds();
    desktopSettings = { ...desktopSettings, windowBounds: { width: b.width, height: b.height } };
    saveSettings(desktopSettings);
  };
  mainWindow.on('resized', persistWindowBounds);

  mainWindow.on('close', (event) => {
    persistWindowBounds();
    if (!isQuitting && desktopSettings.minimizeToTray) {
      event.preventDefault();
      mainWindow.hide();
      if (!trayBalloonShown) {
        trayBalloonShown = true;
        try {
          if (Notification.isSupported()) {
            new Notification({
              title: 'Cine Lar continua em segundo plano',
              body: `Servidor ativo para a Smart TV em http://${getLocalIpAddress()}:${PORT}`,
              icon: getAssetPath('icon.png')
            }).show();
          }
        } catch (_) {}
      }
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      event.preventDefault();
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
    }
  });

  const { webDistDir } = getBackendPaths();
  if (serverOnline) {
    mainWindow.loadURL(SERVER_LOCAL_URL).catch(() => {
      const fallbackIndex = path.join(webDistDir, 'index.html');
      if (fs.existsSync(fallbackIndex)) mainWindow.loadFile(fallbackIndex);
    });
  } else {
    const fallbackIndex = path.join(webDistDir, 'index.html');
    if (fs.existsSync(fallbackIndex)) {
      mainWindow.loadFile(fallbackIndex);
    } else {
      mainWindow.loadURL(SERVER_LOCAL_URL);
    }
  }

  // Fallback de seguranca caso ready-to-show atrase
  setTimeout(revealMain, 4500);
}

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const localIp = latestServerStatus?.localIp || getLocalIpAddress();
  const tvUrl = `http://${localIp}:${PORT}`;
  const gitLabel = latestGitStatus.shortSha
    ? `Git: ${latestGitStatus.branch || 'main'} @ ${latestGitStatus.shortSha}`
    : 'Git: versão embarcada';

  tray.setToolTip(`Cine Lar Desktop — Smart TV: ${tvUrl}`);

  const menu = Menu.buildFromTemplate([
    { label: `Cine Lar Desktop v${APP_VERSION}`, enabled: false },
    { label: `TV / Rede: ${tvUrl}`, enabled: false },
    { label: gitLabel, enabled: false },
    { type: 'separator' },
    { label: 'Abrir Cine Lar', click: () => showMainWindow() },
    { label: 'Abrir no Navegador', click: () => shell.openExternal(SERVER_LOCAL_URL) },
    {
      label: `Copiar Link da TV (${tvUrl})`,
      click: () => clipboard.writeText(tvUrl)
    },
    {
      label: 'Abrir Pasta de Filmes',
      click: () => {
        const target = latestServerStatus?.savePath || 'D:\\Filmes';
        if (fs.existsSync(target)) shell.openPath(target);
      }
    },
    { type: 'separator' },
    {
      label: 'Verificar Atualizações (Git)',
      click: () => {
        runGitSync({ duringBoot: false, interactive: true, allowCloneFallback: true }).catch(() => {});
      }
    },
    {
      label: 'Atualizar automaticamente via Git',
      type: 'checkbox',
      checked: Boolean(desktopSettings.autoUpdateGit),
      click: (item) => {
        desktopSettings = { ...desktopSettings, autoUpdateGit: item.checked };
        saveSettings(desktopSettings);
        setupPeriodicGitSync();
      }
    },
    {
      label: 'Minimizar para bandeja ao fechar',
      type: 'checkbox',
      checked: Boolean(desktopSettings.minimizeToTray),
      click: (item) => {
        desktopSettings = { ...desktopSettings, minimizeToTray: item.checked };
        saveSettings(desktopSettings);
      }
    },
    {
      label: 'Iniciar com o Windows',
      type: 'checkbox',
      checked: Boolean(desktopSettings.openAtLogin),
      click: (item) => {
        desktopSettings = { ...desktopSettings, openAtLogin: item.checked };
        saveSettings(desktopSettings);
        try {
          if (app.isPackaged) {
            app.setLoginItemSettings({ openAtLogin: item.checked });
          }
        } catch (_) {}
      }
    },
    { type: 'separator' },
    {
      label: 'Reiniciar Servidor Local',
      click: async () => {
        await stopOwnedBackend();
        await ensureBackendRunning();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.reload();
        }
        updateTrayMenu();
      }
    },
    {
      label: 'Sair do Cine Lar',
      click: async () => {
        isQuitting = true;
        if (gitPeriodicTimer) clearInterval(gitPeriodicTimer);
        await stopOwnedBackend();
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(menu);
}

function createTray() {
  const iconImg = nativeImage.createFromPath(getAssetPath('icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(iconImg);
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
  updateTrayMenu();
}

function registerIpcHandlers() {
  ipcMain.on('win:minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.on('win:maximize', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });

  ipcMain.on('win:close', () => {
    mainWindow?.close();
  });

  ipcMain.handle('win:isMaximized', () => {
    return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized());
  });

  ipcMain.handle('app:info', async () => {
    const status = await probeServerStatus(700);
    const paths = getBackendPaths();
    return {
      version: APP_VERSION,
      localIp: status?.localIp || getLocalIpAddress(),
      port: status?.port || PORT,
      savePath: status?.savePath || 'D:\\Filmes',
      drivePath: status?.drivePath || 'G:\\Meu Drive\\cinelar',
      serverUrl: SERVER_LOCAL_URL,
      usingLiveGit: paths.usingLiveGit,
      gitRepoDir: paths.liveRepoDir || ''
    };
  });

  ipcMain.handle('app:getSettings', () => desktopSettings);

  ipcMain.handle('app:setSettings', (_event, next) => {
    desktopSettings = {
      ...desktopSettings,
      minimizeToTray: next?.minimizeToTray !== undefined ? Boolean(next.minimizeToTray) : desktopSettings.minimizeToTray,
      openAtLogin: next?.openAtLogin !== undefined ? Boolean(next.openAtLogin) : desktopSettings.openAtLogin,
      autoUpdateGit: next?.autoUpdateGit !== undefined ? Boolean(next.autoUpdateGit) : desktopSettings.autoUpdateGit,
      gitRepoPath: typeof next?.gitRepoPath === 'string' ? next.gitRepoPath.trim() : desktopSettings.gitRepoPath
    };
    saveSettings(desktopSettings);
    setupPeriodicGitSync();
    try {
      if (app.isPackaged) {
        app.setLoginItemSettings({ openAtLogin: desktopSettings.openAtLogin });
      }
    } catch (_) {}
    updateTrayMenu();
    return desktopSettings;
  });

  ipcMain.handle('git:getStatus', async () => {
    if (latestGitStatus.state === 'idle') {
      const repoDir = resolveSyncRepoDir(desktopSettings.gitRepoPath, app.getPath('userData'));
      if (repoDir) {
        const info = await getRepoInfo(repoDir);
        latestGitStatus = { ...latestGitStatus, ...info, state: info.dirty ? 'dirty' : 'up-to-date' };
      }
    }
    return latestGitStatus;
  });

  ipcMain.handle('git:syncNow', async () => {
    return await runGitSync({ duringBoot: false, interactive: true, allowCloneFallback: true });
  });

  ipcMain.handle('app:openPath', async (_event, targetPath) => {
    if (!targetPath) return false;
    if (fs.existsSync(targetPath)) {
      await shell.openPath(targetPath);
      return true;
    }
    return false;
  });

  ipcMain.handle('app:openExternal', async (_event, url) => {
    if (url && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  ipcMain.handle('app:copyText', (_event, text) => {
    if (text) clipboard.writeText(String(text));
    return true;
  });

  ipcMain.handle('app:restartBackend', async () => {
    await stopOwnedBackend();
    const ok = await ensureBackendRunning();
    updateTrayMenu();
    return ok;
  });
}

app.on('second-instance', () => {
  showMainWindow();
});

app.on('before-quit', async (event) => {
  if (gitPeriodicTimer) clearInterval(gitPeriodicTimer);
  if (!isQuitting && backendOwned && backendProc) {
    event.preventDefault();
    isQuitting = true;
    await stopOwnedBackend();
    app.quit();
  } else {
    isQuitting = true;
  }
});

app.on('window-all-closed', () => {
  // Mantem app rodando na bandeja quando minimizeToTray esta ativo (estilo Discord)
  if (!desktopSettings.minimizeToTray || isQuitting) {
    app.quit();
  }
});

app.whenReady().then(async () => {
  registerIpcHandlers();
  createSplashWindow();
  createTray();

  if (desktopSettings.autoUpdateGit) {
    await runGitSync({ duringBoot: true, interactive: false, allowCloneFallback: false });
  } else {
    const repoDir = resolveSyncRepoDir(desktopSettings.gitRepoPath, app.getPath('userData'));
    if (repoDir) {
      const info = await getRepoInfo(repoDir);
      latestGitStatus = { ...latestGitStatus, ...info, state: info.dirty ? 'dirty' : 'up-to-date' };
    }
  }

  const serverOnline = await ensureBackendRunning();
  updateTrayMenu();
  createMainWindow(serverOnline);
  setupPeriodicGitSync();
});
