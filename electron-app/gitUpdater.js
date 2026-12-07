const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const REPO_REMOTE_URL = 'https://github.com/MatheusRafaDev/cine-lar.git';
const DEFAULT_BRANCH = 'main';

function runProcess(cmd, args, options = {}) {
  return new Promise((resolve) => {
    const cleanEnv = { ...process.env };
    delete cleanEnv.ELECTRON_RUN_AS_NODE;

    execFile(
      cmd,
      args,
      {
        cwd: options.cwd,
        env: cleanEnv,
        timeout: options.timeout || 15000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024
      },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout: String(stdout || '').trim(),
          stderr: String(stderr || '').trim(),
          error: error ? error.message : ''
        });
      }
    );
  });
}

function runNpm(args, cwd, timeout = 120000) {
  if (process.platform === 'win32') {
    return runProcess('cmd.exe', ['/c', 'npm', ...args], { cwd, timeout });
  }
  return runProcess('npm', args, { cwd, timeout });
}

async function hasGitCli() {
  const res = await runProcess('git', ['--version'], { timeout: 3000 });
  return res.ok;
}

function isValidRepoDir(dir) {
  if (!dir) return false;
  try {
    return fs.existsSync(path.join(dir, '.git')) && fs.existsSync(path.join(dir, 'torrent-service', 'server.js'));
  } catch (_) {
    return false;
  }
}

function resolveSyncRepoDir(preferredDir = '', appUserDataDir = '') {
  const candidates = [
    preferredDir,
    path.resolve(__dirname, '..'),
    path.join(os.homedir(), 'Documents', 'GitHub', 'cine-lar'),
    appUserDataDir ? path.join(appUserDataDir, 'live-repo') : ''
  ].filter(Boolean);

  for (const cand of candidates) {
    if (isValidRepoDir(cand)) {
      return path.resolve(cand);
    }
  }
  return '';
}

function hasPlayableLiveBuild(repoDir) {
  if (!repoDir) return { hasBackend: false, hasFrontend: false };
  const hasBackend =
    fs.existsSync(path.join(repoDir, 'torrent-service', 'server.js')) &&
    fs.existsSync(path.join(repoDir, 'torrent-service', 'node_modules', 'webtorrent', 'package.json'));
  const hasFrontend = fs.existsSync(path.join(repoDir, 'react-tv-app', 'dist', 'index.html'));
  return { hasBackend, hasFrontend };
}

async function getRepoInfo(repoDir) {
  if (!isValidRepoDir(repoDir)) {
    return {
      available: false,
      repoDir: '',
      branch: DEFAULT_BRANCH,
      shortSha: '',
      fullSha: '',
      commitMessage: '',
      dirty: false
    };
  }

  const [shaRes, branchRes, msgRes, statusRes] = await Promise.all([
    runProcess('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoDir, timeout: 4000 }),
    runProcess('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoDir, timeout: 4000 }),
    runProcess('git', ['log', '-1', '--pretty=%s'], { cwd: repoDir, timeout: 4000 }),
    runProcess('git', ['status', '--porcelain'], { cwd: repoDir, timeout: 5000 })
  ]);

  const fullShaRes = await runProcess('git', ['rev-parse', 'HEAD'], { cwd: repoDir, timeout: 4000 });

  return {
    available: true,
    repoDir,
    branch: branchRes.ok && branchRes.stdout ? branchRes.stdout : DEFAULT_BRANCH,
    shortSha: shaRes.ok ? shaRes.stdout : '',
    fullSha: fullShaRes.ok ? fullShaRes.stdout : '',
    commitMessage: msgRes.ok ? msgRes.stdout : '',
    dirty: Boolean(statusRes.ok && statusRes.stdout.length > 0)
  };
}

async function cloneRepoInto(targetDir, onProgress = () => {}) {
  const gitOk = await hasGitCli();
  if (!gitOk) return { ok: false, reason: 'git_not_installed' };
  onProgress('Clonando repositório Git para sincronização automática...');
  const parent = path.dirname(targetDir);
  if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
  const cloneRes = await runProcess('git', ['clone', '--branch', DEFAULT_BRANCH, REPO_REMOTE_URL, targetDir], { timeout: 90000 });
  if (!cloneRes.ok) return { ok: false, reason: 'clone_failed', error: cloneRes.stderr || cloneRes.error };

  onProgress('Instalando dependências do servidor...');
  await runNpm(['install', '--omit=dev'], path.join(targetDir, 'torrent-service'), 180000);
  await runNpm(['install'], path.join(targetDir, 'react-tv-app'), 180000);
  onProgress('Compilando interface Cine Lar...');
  await runNpm(['run', 'build'], path.join(targetDir, 'react-tv-app'), 120000);
  return { ok: true };
}

async function syncWithGit({
  preferredRepoDir = '',
  appUserDataDir = '',
  allowCloneFallback = false,
  fetchTimeoutMs = 9000,
  onProgress = () => {}
} = {}) {
  const nowIso = new Date().toISOString();
  const gitOk = await hasGitCli();
  if (!gitOk) {
    return {
      state: 'no-git',
      updated: false,
      checkedAt: nowIso,
      message: 'Git não instalado neste computador (usando versão embarcada).'
    };
  }

  let repoDir = resolveSyncRepoDir(preferredRepoDir, appUserDataDir);
  if (!repoDir && allowCloneFallback && appUserDataDir) {
    const cloneTarget = path.join(appUserDataDir, 'live-repo');
    const cloned = await cloneRepoInto(cloneTarget, onProgress);
    if (cloned.ok) {
      repoDir = cloneTarget;
    }
  }

  if (!repoDir) {
    return {
      state: 'no-repo',
      updated: false,
      checkedAt: nowIso,
      message: 'Repositório Git local não encontrado (usando versão embarcada).'
    };
  }

  const info = await getRepoInfo(repoDir);
  const branch = info.branch || DEFAULT_BRANCH;

  // Garante que react-tv-app/dist exista se o repo local acabou de ser clonado/limpo
  const webDistIndex = path.join(repoDir, 'react-tv-app', 'dist', 'index.html');
  if (!fs.existsSync(webDistIndex) && fs.existsSync(path.join(repoDir, 'react-tv-app', 'package.json'))) {
    onProgress('Compilando interface Cine Lar...');
    await runNpm(['run', 'build'], path.join(repoDir, 'react-tv-app'), 120000);
  }

  onProgress('Verificando atualizações no GitHub...');
  const fetchRes = await runProcess('git', ['fetch', 'origin', branch], { cwd: repoDir, timeout: fetchTimeoutMs });
  if (!fetchRes.ok) {
    return {
      ...info,
      state: 'offline',
      updated: false,
      checkedAt: nowIso,
      message: 'Sem conexão com o GitHub no momento (mantendo versão local).'
    };
  }

  const countRes = await runProcess('git', ['rev-list', '--left-right', '--count', `HEAD...origin/${branch}`], { cwd: repoDir, timeout: 5000 });
  let aheadCount = 0;
  let behindCount = 0;
  if (countRes.ok && countRes.stdout) {
    const parts = countRes.stdout.split(/\s+/);
    aheadCount = parseInt(parts[0], 10) || 0;
    behindCount = parseInt(parts[1], 10) || 0;
  }

  if (behindCount === 0) {
    return {
      ...info,
      aheadCount,
      behindCount,
      state: aheadCount > 0 ? 'ahead' : 'up-to-date',
      updated: false,
      checkedAt: nowIso,
      message: aheadCount > 0
        ? `Versão local (${info.shortSha}) com ${aheadCount} commit(s) à frente do GitHub.`
        : `Sincronizado com o Git (${info.shortSha}).`
    };
  }

  if (info.dirty) {
    return {
      ...info,
      aheadCount,
      behindCount,
      state: 'dirty',
      updated: false,
      checkedAt: nowIso,
      message: `${behindCount} atualização(ões) no GitHub, mas há alterações locais não commitadas.`
    };
  }

  const oldSha = info.fullSha;
  onProgress(`Baixando ${behindCount} atualização(ões) do Git...`);
  const pullRes = await runProcess('git', ['pull', '--ff-only', 'origin', branch], { cwd: repoDir, timeout: 30000 });
  if (!pullRes.ok) {
    return {
      ...info,
      aheadCount,
      behindCount,
      state: 'pull-failed',
      updated: false,
      checkedAt: nowIso,
      message: `Falha ao aplicar fast-forward: ${pullRes.stderr || pullRes.error}`
    };
  }

  const newInfo = await getRepoInfo(repoDir);
  const diffRes = oldSha && newInfo.fullSha
    ? await runProcess('git', ['diff', '--name-only', oldSha, newInfo.fullSha], { cwd: repoDir, timeout: 8000 })
    : { ok: false, stdout: '' };
  const changedFiles = diffRes.ok && diffRes.stdout ? diffRes.stdout.split(/\r?\n/).filter(Boolean) : [];

  const frontendChanged = changedFiles.some(f => f.startsWith('react-tv-app/'));
  const frontendDepsChanged = changedFiles.some(f => f === 'react-tv-app/package.json' || f === 'react-tv-app/package-lock.json');
  const backendChanged = changedFiles.some(f => f.startsWith('torrent-service/'));
  const backendDepsChanged = changedFiles.some(f => f === 'torrent-service/package.json' || f === 'torrent-service/package-lock.json');
  const electronShellChanged = changedFiles.some(f => f.startsWith('electron-app/'));

  if (backendDepsChanged) {
    onProgress('Atualizando dependências do servidor...');
    await runNpm(['install', '--omit=dev'], path.join(repoDir, 'torrent-service'), 180000);
  }

  if (frontendDepsChanged) {
    onProgress('Atualizando dependências da interface...');
    await runNpm(['install'], path.join(repoDir, 'react-tv-app'), 180000);
  }

  if (frontendChanged || !fs.existsSync(webDistIndex)) {
    onProgress('Compilando nova interface Cine Lar...');
    const buildRes = await runNpm(['run', 'build'], path.join(repoDir, 'react-tv-app'), 120000);
    if (!buildRes.ok) {
      console.warn('[GitUpdater] Falha ao compilar react-tv-app:', buildRes.stderr || buildRes.error);
    }
  }

  return {
    ...newInfo,
    aheadCount: 0,
    behindCount: 0,
    state: 'updated',
    updated: true,
    changedFiles,
    needsBackendRestart: backendChanged || backendDepsChanged,
    needsFrontendReload: frontendChanged || frontendDepsChanged,
    electronShellChanged,
    checkedAt: nowIso,
    message: `Atualizado para ${newInfo.shortSha}: ${newInfo.commitMessage || 'Nova versão aplicada'}`
  };
}

module.exports = {
  REPO_REMOTE_URL,
  DEFAULT_BRANCH,
  resolveSyncRepoDir,
  hasPlayableLiveBuild,
  getRepoInfo,
  syncWithGit
};
