// Starts the Python AI service as a child of the Node server, so `npm start`
// is the only command needed. On first run it also creates ai/.venv and
// installs ai/requirements.txt.
//
// Set AI_AUTOSTART=false to manage the Python service yourself (e.g. in
// production, or when AI_URL points at another host).
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const AI_DIR = path.join(__dirname, '..', 'ai');
const VENV = path.join(AI_DIR, '.venv');
const WIN = process.platform === 'win32';
const VENV_PY = path.join(VENV, WIN ? 'Scripts' : 'bin', WIN ? 'python.exe' : 'python');

let child = null;

const log = (line) => console.log(`[ai] ${line}`);

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: AI_DIR, ...opts });
    const out = (b) => b.toString().split('\n').filter(Boolean).forEach((l) => log(l));
    p.stdout.on('data', out);
    p.stderr.on('data', out);
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited ${code}`))));
  });
}

function systemPython() {
  for (const cmd of [process.env.PYTHON, 'python3', 'python'].filter(Boolean)) {
    const r = spawnSync(cmd, ['-c', 'import sys; print(sys.version_info >= (3, 9))'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim() === 'True') return cmd;
  }
  return null;
}

async function ensureEnv() {
  const marker = path.join(VENV, '.rentmedaddy-installed');
  const reqs = path.join(AI_DIR, 'requirements.txt');
  const fresh = fs.existsSync(marker) && fs.statSync(marker).mtimeMs >= fs.statSync(reqs).mtimeMs;
  if (fs.existsSync(VENV_PY) && fresh) return;

  if (!fs.existsSync(VENV_PY)) {
    const py = systemPython();
    if (!py) throw new Error('Python 3.9+ not found. Install Python, or set PYTHON=/path/to/python3.');
    log(`creating virtualenv with ${py} (first run only)…`);
    await run(py, ['-m', 'venv', VENV]);
  }
  log('installing Python packages (first run only, ~1-2 min)…');
  await run(VENV_PY, ['-m', 'pip', 'install', '-q', '--disable-pip-version-check', '-r', reqs]);
  fs.writeFileSync(marker, new Date().toISOString());
}

async function alreadyRunning(url) {
  try {
    const r = await fetch(url + '/health', { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

async function start(aiUrl) {
  if (String(process.env.AI_AUTOSTART).toLowerCase() === 'false') return;
  const u = new URL(aiUrl);
  if (!['127.0.0.1', 'localhost', '0.0.0.0'].includes(u.hostname)) return;
  if (await alreadyRunning(aiUrl)) { log(`using already-running service at ${aiUrl}`); return; }

  try {
    await ensureEnv();
  } catch (e) {
    log(`could not prepare Python environment: ${e.message}`);
    log('the site will run without AI features until this is fixed.');
    return;
  }

  log('starting (first boot trains the price models, ~15s)…');
  child = spawn(VENV_PY, ['-m', 'uvicorn', 'app:app', '--host', u.hostname, '--port', u.port || '8000', '--log-level', 'warning'],
    { cwd: AI_DIR, env: { ...process.env, PYTHONUNBUFFERED: '1' } });
  const out = (b) => b.toString().split('\n').filter(Boolean).forEach((l) => log(l));
  child.stdout.on('data', out);
  child.stderr.on('data', out);
  child.on('exit', (code, sig) => { if (sig !== 'SIGTERM') log(`exited (${code ?? sig})`); child = null; });

  const stop = () => { if (child) child.kill('SIGTERM'); };
  process.on('exit', stop);
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { stop(); process.exit(0); });
}

module.exports = { start };
