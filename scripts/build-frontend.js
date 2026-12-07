import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
const frontendDir = path.join(rootDir, 'frontend');
const frontendPkgPath = path.join(frontendDir, 'package.json');
const frontendOutDir = path.join(frontendDir, 'out');
const publicDir = path.join(rootDir, 'public');
const isWin = process.platform === 'win32';

function resolveCmd(bin) {
  return isWin ? `${bin}.cmd` : bin;
}

function readPinnedPnpmVersion() {
  const pkg = JSON.parse(fs.readFileSync(frontendPkgPath, 'utf8'));
  const pm = typeof pkg.packageManager === 'string' ? pkg.packageManager.trim() : '';
  if (pm.startsWith('pnpm@')) {
    return pm.slice('pnpm@'.length);
  }
  return '12.3.4';
}

function tryVersion(cmd, args) {
  try {
    const command = resolveCmd(cmd);
    const out = isWin
      ? execFileSync('cmd.exe', ['/d', '/s', '/c', [command, ...args].join(' ')], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      : execFileSync(command, args, {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
    return out.trim();
  } catch {
    return null;
  }
}

function resolvePnpmRunner(pinnedVersion) {
  const localVersion = tryVersion('pnpm', ['--version']);
  if (localVersion === pinnedVersion) {
    return { cmd: resolveCmd('pnpm'), prefixArgs: [] };
  }

  const npxSpec = `pnpm@${pinnedVersion}`;
  const npxVersion = tryVersion('npx', ['--yes', npxSpec, '--version']);
  if (npxVersion === pinnedVersion) {
    return { cmd: resolveCmd('npx'), prefixArgs: ['--yes', npxSpec] };
  }

  const pinnedMajor = pinnedVersion.split('.')[0];
  if (localVersion && localVersion.split('.')[0] === pinnedMajor) {
    console.warn(
      `[build-frontend] Exact pnpm@${pinnedVersion} unavailable; using compatible local pnpm@${localVersion}`
    );
    return { cmd: resolveCmd('pnpm'), prefixArgs: [] };
  }

  throw new Error(
    `Unable to locate or run pinned pnpm@${pinnedVersion}. Ensure pnpm or npx is available.`
  );
}

function runStep(cmd, args, env) {
  const result = isWin
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', [cmd, ...args].join(' ')], {
        cwd: rootDir,
        stdio: 'inherit',
        env,
      })
    : spawnSync(cmd, args, {
        cwd: rootDir,
        stdio: 'inherit',
        env,
      });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function main() {
  const pinnedVersion = readPinnedPnpmVersion();
  const runner = resolvePnpmRunner(pinnedVersion);

  const installEnv = { ...process.env, NODE_ENV: 'development', CI: process.env.CI || 'true' };
  delete installEnv.npm_config_production;
  delete installEnv.NPM_CONFIG_PRODUCTION;
  delete installEnv.npm_config_omit;

  console.log(`[build-frontend] Installing frontend dependencies with pnpm@${pinnedVersion}...`);
  runStep(
    runner.cmd,
    [...runner.prefixArgs, '--dir', 'frontend', 'install', '--frozen-lockfile'],
    installEnv
  );

  console.log('[build-frontend] Building Next.js static export...');
  runStep(
    runner.cmd,
    [...runner.prefixArgs, '--dir', 'frontend', 'run', 'build'],
    { ...process.env, NODE_ENV: 'production' }
  );

  const exportedIndex = path.join(frontendOutDir, 'index.html');
  if (!fs.existsSync(exportedIndex)) {
    throw new Error(`Expected static export at ${exportedIndex}, but it was not generated.`);
  }

  fs.rmSync(path.join(publicDir, '_next'), { recursive: true, force: true });
  fs.cpSync(frontendOutDir, publicDir, { recursive: true, force: true });
  console.log('[build-frontend] Static export synced cleanly to public/.');
}

main();
