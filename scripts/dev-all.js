/**
 * Start THALOS services with a single command.
 * Dev mode: API (3000) + Worker (3001) + Next.js dev server (3001/frontend port).
 * Note: Next.js dev server uses -p 3002 by default when WORKER_PORT=3001 or defaults to 3000/3001;
 * here API runs on PORT (default 3000), worker on WORKER_PORT (default 3001), and Next frontend on 3002
 * if 3001 is occupied by worker health, OR Next dev can run on 3002 with CORS already configured.
 */
import { spawn } from 'child_process';

const isProd = process.argv.includes('--prod');
const children = [];

function launch(name, cmd, args, extraEnv = {}) {
  const proc = spawn(cmd, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, ...extraEnv },
  });
  proc.on('exit', (code) => {
    if (code !== null && code !== 0) {
      console.error(`[${name}] exited with code ${code}`);
    }
  });
  children.push(proc);
  return proc;
}

if (isProd) {
  launch('api', 'node', ['dist/api/server.js']);
  launch('worker', 'node', ['dist/worker/worker.js']);
} else {
  const apiPort = process.env.PORT || '3000';
  const frontendPort = process.env.FRONTEND_PORT || '3002';
  const workerPort = process.env.WORKER_PORT || '3001';
  const nextOrigin = `http://localhost:${frontendPort}`;
  const mergedOrigins = [process.env.ALLOWED_ORIGINS, nextOrigin, 'http://localhost:3001', 'http://localhost:3000']
    .filter(Boolean)
    .join(',');

  launch('api', 'npx', ['tsx', 'watch', 'src/api/server.ts'], {
    PORT: apiPort,
    ALLOWED_ORIGINS: mergedOrigins,
  });
  launch('worker', 'npx', ['tsx', 'watch', 'src/worker/worker.ts'], {
    WORKER_PORT: workerPort,
  });
  launch('frontend', 'npm', ['--prefix', 'frontend', 'run', 'dev', '--', '-p', frontendPort], {
    NEXT_PUBLIC_API_BASE_URL: process.env.NEXT_PUBLIC_API_BASE_URL || `http://localhost:${apiPort}`,
  });
}

function shutdown(signal) {
  console.log(`\nReceived ${signal}, shutting down THALOS processes...`);
  for (const child of children) {
    try {
      child.kill(signal);
    } catch {
      // Ignore already exited children
    }
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
