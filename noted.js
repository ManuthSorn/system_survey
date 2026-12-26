'use strict';

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const ROOT_DIR = __dirname;
const NPM_CMD = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const SERVICES = [
  {
    name: 'backend',
    dir: path.join(ROOT_DIR, 'backend'),
    devScript: 'dev',
    prodScript: 'start',
    buildCheckPath: path.join(ROOT_DIR, 'backend', 'dist', 'server.js'),
    url: 'http://localhost:4000',
    healthUrl: 'http://localhost:4000/api/v1/health',
  },
  {
    name: 'frontend',
    dir: path.join(ROOT_DIR, 'frontend'),
    devScript: 'dev',
    prodScript: 'start',
    buildCheckPath: path.join(ROOT_DIR, 'frontend', '.next', 'BUILD_ID'),
    url: 'http://localhost:3000',
    healthUrl: 'http://localhost:3000/login',
  },
];

function prefixStream(stream, label, writeFn) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length > 0) {
        writeFn(`[${label}] ${line}\n`);
      }
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) {
      writeFn(`[${label}] ${buffer}\n`);
      buffer = '';
    }
  });
}

function runNpmSync(args, cwd) {
  const result = spawnSync(NPM_CMD, args, {
    cwd,
    stdio: 'inherit',
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(`Command "npm ${args.join(' ')}" in ${cwd} failed with exit code ${result.status}`);
  }
}

function isPortInUse(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', (err) => {
      resolve(err && err.code === 'EADDRINUSE');
    });
    srv.once('listening', () => {
      srv.close(() => resolve(false));
    });
    srv.listen(port, '0.0.0.0');
  });
}

function checkHttpReady(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

/**
 * Polls a service URL until it responds or the timeout expires.
 */
async function waitForService(url, timeoutMs = 30000, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await checkHttpReady(url)) {
      return true;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

/**
 * Starts a single service process and prefixes its output with its service name.
 */
function startService(service, { mode = 'dev', onExit } = {}) {
  const script = mode === 'prod' ? service.prodScript : service.devScript;

  if (mode === 'prod' && !fs.existsSync(service.buildCheckPath)) {
    console.log(`[noted] Building ${service.name} before starting in production mode...`);
    runNpmSync(['run', 'build'], service.dir);
  }

  // Clear stale production .next build artifacts before starting Next.js dev server
  if (mode === 'dev' && service.name === 'frontend' && fs.existsSync(service.buildCheckPath)) {
    const nextDir = path.dirname(service.buildCheckPath);
    console.log('[noted] Clearing stale production .next cache before starting dev server...');
    fs.rmSync(nextDir, { recursive: true, force: true });
  }

  const child = spawn(NPM_CMD, ['run', script], {
    cwd: service.dir,
    env: process.env,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  prefixStream(child.stdout, service.name, (line) => process.stdout.write(line));
  prefixStream(child.stderr, service.name, (line) => process.stderr.write(line));

  child.on('exit', (code, signal) => {
    if (typeof onExit === 'function') {
      onExit(service, code, signal);
    }
  });

  return child;
}

/**
 * Stops all running service child processes (and their process groups on POSIX).
 */
function stopAllServices(processes, signal = 'SIGTERM') {
  for (const child of processes) {
    if (!child || child.killed || child.exitCode !== null) continue;
    try {
      if (process.platform !== 'win32' && child.pid) {
        process.kill(-child.pid, signal);
      } else {
        child.kill(signal);
      }
    } catch {
      try {
        child.kill(signal);
      } catch {
        // Ignore already-exited process
      }
    }
  }
}

function printBanner() {
  console.log('');
  console.log('SurveySystem Services Ready:');
  console.log('  Backend API   : http://localhost:4000 (health: http://localhost:4000/api/v1/health)');
  console.log('  Frontend App  : http://localhost:3000');
  console.log('  Admin Studio  : http://localhost:3000/login');
  console.log('  Public Survey : http://localhost:3000/s/demo-feedback');
  console.log('');
  console.log('Demo Accounts:');
  console.log('  Super Admin     : admin@surveysystem.local / Admin@12345');
  console.log('  Project Manager : pm@surveysystem.local / Manager@12345');
  console.log('  Viewer          : viewer@surveysystem.local / Viewer@12345');
  console.log('');
}

/**
 * Starts all services in the SurveySystem program (backend + frontend),
 * optionally seeding the database first and waiting for health checks.
 */
async function runAllServices(options = {}) {
  const {
    mode = 'dev',
    seed = false,
    waitReady = true,
    readyTimeoutMs = 30000,
    registerSignalHandlers = true,
  } = options;

  if (seed) {
    console.log('[noted] Seeding database...');
    runNpmSync(['run', 'seed'], ROOT_DIR);
  }

  let shuttingDown = false;
  const processes = [];

  const shutdown = (reason) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[noted] Stopping all services (${reason})...`);
    stopAllServices(processes, 'SIGTERM');
  };

  if (registerSignalHandlers) {
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  }

  const busyPorts = [];
  for (const service of SERVICES) {
    const port = Number(new URL(service.url).port);
    if (port && (await isPortInUse(port))) {
      busyPorts.push({ name: service.name, port });
    }
  }
  if (busyPorts.length > 0) {
    for (const { name, port } of busyPorts) {
      console.error(
        `[noted] Port ${port} for ${name} is already in use. Stop the existing server or free the port and retry.`
      );
      console.error(`[noted] Check with: lsof -i :${port}   (or: ss -ltnp | grep :${port})`);
    }
    throw new Error(`Port already in use: ${busyPorts.map((p) => p.port).join(', ')}`);
  }

  for (const service of SERVICES) {
    console.log(`[noted] Starting ${service.name} (${mode} mode) at ${service.url}...`);
    const child = startService(service, {
      mode,
      onExit: (svc, code, signal) => {
        if (!shuttingDown) {
          console.error(`[noted] Service "${svc.name}" exited unexpectedly (code=${code}, signal=${signal}).`);
          shutdown(`${svc.name} exited`);
          process.exitCode = code || 1;
        }
      },
    });
    processes.push(child);
  }

  if (waitReady) {
    const results = await Promise.all(
      SERVICES.map(async (service) => ({
        name: service.name,
        ready: await waitForService(service.healthUrl, readyTimeoutMs),
      }))
    );

    const failed = results.filter((r) => !r.ready);
    if (failed.length > 0 && !shuttingDown) {
      console.error(
        `[noted] Timed out waiting for: ${failed.map((f) => f.name).join(', ')}. Stopping services.`
      );
      process.exitCode = 1;
      shutdown('startup timeout');
    } else if (!shuttingDown) {
      printBanner();
    }
  }

  return {
    services: SERVICES,
    processes,
    stopAll: () => shutdown('manual stop'),
  };
}

function parseCliArgs(argv) {
  const args = new Set(argv);
  if (args.has('--help') || args.has('-h')) {
    return { help: true };
  }
  return {
    help: false,
    mode: args.has('--prod') || args.has('--start') ? 'prod' : 'dev',
    seed: args.has('--seed'),
    waitReady: !args.has('--no-wait'),
  };
}

if (require.main === module) {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.help) {
    console.log('Usage: node noted.js [--prod|--start] [--seed] [--no-wait]');
    console.log('  --prod, --start   Run built production servers instead of dev watch servers');
    console.log('  --seed            Run database seed before starting services');
    console.log('  --no-wait         Do not wait for HTTP health checks before printing banner');
    process.exit(0);
  }

  runAllServices(cli).catch((err) => {
    console.error('[noted] Failed to start services:', err.message);
    process.exit(1);
  });
}

module.exports = {
  SERVICES,
  isPortInUse,
  startService,
  stopAllServices,
  waitForService,
  runAllServices,
};
