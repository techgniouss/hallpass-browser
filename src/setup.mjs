// First-run setup: hallpass cannot do anything without agent-browser (the program that drives Chrome) and a Chrome for it to
// drive, so both are installed automatically instead of being a manual prerequisite.
//   1. agent-browser: a development dependency of this package only (tests); users get it installed on demand, without install scripts, into
//      ~/.hallpass/runtime (that folder is already off limits to agents: see `hallpass harden`).
//   2. Chrome: `agent-browser install` (Chrome for Testing; idempotent, a few seconds when already present).
// Triggers: `hallpass setup`, the first `open`/`login` from a terminal (synchronous, with
// progress on stderr), and MCP server start (background, so a tool call is never blocked past a client's timeout).
// HALLPASS_NO_AUTO_INSTALL=1 turns all of it off.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { home, stateDir } from './paths.mjs';
import { findBinary, TESTED_AGENT_BROWSER, MIN_AGENT_BROWSER, runtimeDir, versionOf, olderThanTested, ownBinary, pinnedByHuman } from './ab.mjs';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'hallpass.mjs');
const win = process.platform === 'win32';
export const autoInstallOff = () => process.env.HALLPASS_NO_AUTO_INSTALL === '1';
const lockFile = () => path.join(stateDir(), 'setup.lock');
const logFile = () => path.join(stateDir(), 'setup.log');
const failFile = () => path.join(stateDir(), 'setup-failed.json');
const say = (log, m) => { try { log?.(m); } catch { /* ignore */ } };

/** { agentBrowser: path|null, browser: bool|null (null = cannot tell) } without installing anything. */
export function inspect() {
  let bin = null;
  try { bin = findBinary(); } catch { /* not installed */ }
  let browser = null, issues = [];
  const version = bin ? versionOf(bin) : null;
  if (bin) {
    const r = spawnSync(bin, ['doctor', '--quick', '--offline', '--json'], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    try {
      const checks = JSON.parse(r.stdout).checks;
      browser = checks.find((c) => c.id === 'chrome.installed')?.status === 'pass';
      // what agent-browser itself is unhappy about, minus checks about things hallpass does not use (its saved states, providers, recording)
      issues = checks.filter((c) => (c.status === 'fail' || c.status === 'warn') && !/^(security|providers|recording)\./.test(c.id)).map((c) => ({ id: String(c.id), status: c.status, message: String(c.message || '').slice(0, 200) }));
    } catch { /* older/newer CLI: unknown */ }
  }
  const mine = !pinnedByHuman();
  // outdated: older than the tested line (worth upgrading, still works). unsupported: older than hallpass can drive (refused).
  return { agentBrowser: bin, version, outdated: olderThanTested(version) && mine, unsupported: olderThanTested(version, MIN_AGENT_BROWSER) && mine, runs: !bin || !!version, browser, issues }; // a version a person pinned on purpose is left alone (doctor warns)
}

// A positive answer is remembered for 12 hours (per pinned binary), so ordinary opens do not pay for a `doctor` run each time.
// `hallpass setup` and `hallpass doctor` always look for real.
const okFile = () => path.join(stateDir(), 'runtime-ok.json');
const markOk = (bin) => { try { fs.mkdirSync(stateDir(), { recursive: true }); fs.writeFileSync(okFile(), JSON.stringify({ bin, at: Date.now() })); } catch { /* ignore */ } };
const markedOk = () => { try { const m = JSON.parse(fs.readFileSync(okFile(), 'utf8')); return Date.now() - m.at < 12 * 3600e3 && fs.existsSync(m.bin) && m.bin; } catch { return false; } };
export const ready = () => {
  if (markedOk()) return true;
  const s = inspect();
  const ok = !!s.agentBrowser && s.runs && s.browser !== false && !s.unsupported; // an older-but-supported agent-browser keeps working; `hallpass setup` upgrades it
  if (ok) markOk(s.agentBrowser);
  return ok;
};

function run(cmd, args, log) {
  // npm is npm.cmd on Windows and needs cmd.exe: every argument is quoted (a home folder may hold spaces, commas, &), and one that cmd.exe would still
  // rewrite (%, a quote, a line break) is refused. The native agent-browser needs no shell at all.
  const viaShell = win && cmd === 'npm';
  if (viaShell) for (const a of args) if (/[%"\r\n]/.test(a)) throw new Error(`cannot run npm through cmd.exe with this path (it contains %, a quote or a line break): ${a.replace(/[%"\r\n]/g, '?')}. Set HALLPASS_HOME to a plainer folder`);
  const r = viaShell ? spawnSync([cmd, ...args.map((a) => `"${a}"`)].join(' '), { encoding: 'utf8', timeout: 15 * 60_000, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawnSync(cmd, args, { encoding: 'utf8', timeout: 15 * 60_000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  say(log, (r.stdout || '').trim().split(/\r?\n/).slice(-3).join(' | '));
  if (r.error || r.status !== 0) {
    const lines = (r.stderr || (r.error ? `${r.error.message} (is ${cmd} installed and on PATH? hallpass needs Node.js with npm to fetch its browser tooling)` : '')).split(/\r?\n/).map((l) => l.replace(/^npm (error|ERR!)\s*/, '').trim()).filter((l) => l && !/complete log of this run|debug-0\.log/.test(l));
    throw new Error(`${cmd} ${args[0]} failed: ${(lines.slice(0, 3).join(' / ') || 'exit ' + r.status).slice(0, 300)}`);
  }
}

/** Installs whatever is missing. Throws with a human-readable reason; never prints a secret (there are none here). */
export function setup({ log } = {}) {
  let bin = null;
  try { bin = findBinary(); } catch { /* install below */ }
  const did = [];
  const rt = bin ? inspect() : { browser: false };
  const broken = !!bin && rt.runs === false; // a pinned file that does not answer --version (a shim, a deleted install) is no agent-browser
  const own = ownBinary();
  // an old agent-browser pinned from before hallpass shipped its own, or an older copy that an earlier hallpass put in the runtime folder (ours to update)
  const stale = !!bin && rt.outdated && (!own || own.startsWith(runtimeDir() + path.sep));
  const needChrome = rt.browser !== true || stale || broken; // "cannot tell" runs the (idempotent) installer too
  if ((!bin || rt.browser === false || stale || broken) && autoInstallOff()) throw new Error(`something is missing and automatic install is disabled (HALLPASS_NO_AUTO_INSTALL=1). Run: npm i -g agent-browser@~${TESTED_AGENT_BROWSER}.0 && agent-browser install && hallpass doctor --repin`);
  if (!bin || stale || broken) {
    say(log, stale ? `agent-browser ${rt.version} is older than the ${TESTED_AGENT_BROWSER}.x line hallpass needs; installing ${TESTED_AGENT_BROWSER}.x into ${runtimeDir()} ...` : `installing agent-browser ${TESTED_AGENT_BROWSER}.x into ${runtimeDir()} ...`);
    fs.mkdirSync(runtimeDir(), { recursive: true });
    run('npm', ['install', '--prefix', runtimeDir(), '--no-audit', '--no-fund', '--loglevel=error', '--ignore-scripts', '--include=optional', `agent-browser@~${TESTED_AGENT_BROWSER}.0`], log);
    try { bin = findBinary({ repin: true }); } catch { throw new Error(`npm finished but ${runtimeDir()} has no runnable agent-browser binary (its per-platform package @agent-browser/cli-* is missing: npm may be configured to skip optional dependencies, or this platform has no build)`); }
    const got = versionOf(bin);
    if (!got) throw new Error(`the installed agent-browser at ${bin} does not run`);
    if (olderThanTested(got, MIN_AGENT_BROWSER)) throw new Error(`the installed agent-browser is ${got}, older than the ${MIN_AGENT_BROWSER} line hallpass can drive; the install did not provide ${TESTED_AGENT_BROWSER}.x`);
    if (olderThanTested(got)) say(log, `note: agent-browser ${got} is in use, not the tested ${TESTED_AGENT_BROWSER}.x (the install did not replace it); it should still work`);
    did.push('agent-browser');
  }
  if (needChrome) {
    say(log, 'downloading Chrome (one time, about 150 MB) ...');
    // Deliberately NOT --with-deps: that runs apt/dnf as root and changes the system. If Chrome later fails to start with a
    // "shared library" error on a bare Linux box, the person runs `agent-browser install --with-deps` themselves.
    run(bin, ['install'], log);
    did.push('chrome');
  }
  markOk(bin);
  clearFailure();
  return { status: 'ready', installed: did, agent_browser: bin };
}

/** A failed background install is remembered for 10 minutes, so the agent hears the real reason instead of "setting up" forever. */
export function recordFailure(detail) { try { fs.mkdirSync(stateDir(), { recursive: true }); fs.writeFileSync(failFile(), JSON.stringify({ at: Date.now(), detail: String(detail).slice(0, 400) })); } catch { /* ignore */ } }
export function clearFailure() { try { fs.rmSync(failFile()); } catch { /* none */ } }
export function recentFailure() { try { const f = JSON.parse(fs.readFileSync(failFile(), 'utf8')); return Date.now() - f.at < 10 * 60_000 ? f.detail : null; } catch { return null; } }

const alivePid = (pid) => { try { process.kill(pid, 0); return pid !== process.pid; } catch { return false; } };
export function settingUp() {
  try { return alivePid(Number(fs.readFileSync(lockFile(), 'utf8'))); } catch { return false; }
}

/** Fire and forget: used by the MCP server so the first tool call is not stuck behind a download. */
export function startBackgroundSetup() {
  if (autoInstallOff() || settingUp() || ready()) return false;
  try {
    fs.mkdirSync(stateDir(), { recursive: true });
    const out = fs.openSync(logFile(), 'a');
    const p = spawn(process.execPath, [BIN, 'setup', '--background'], { detached: true, stdio: ['ignore', out, out], windowsHide: true, env: process.env });
    p.on('error', () => {});
    p.unref();
    return true;
  } catch { return false; }
}

/** For the setup command itself: hold the lock so concurrent runs and the MCP gate can see it. */
export function withLock(fn) {
  fs.mkdirSync(stateDir(), { recursive: true });
  fs.writeFileSync(lockFile(), String(process.pid));
  try { return fn(); } finally { try { fs.rmSync(lockFile()); } catch { /* ignore */ } }
}

/**
 * Called at the top of open/login. Returns null when ready, otherwise a failed-result object.
 * Terminal use installs synchronously (progress on stderr); the MCP server answers "setting_up" and retries later.
 */
export function ensureReady() {
  if (ready()) return null;
  if (autoInstallOff()) return { status: 'failed', reason: 'not_installed', detail: `agent-browser or Chrome is missing (or not runnable) and automatic install is disabled. Run: hallpass setup (or npm i -g agent-browser@~${TESTED_AGENT_BROWSER}.0 && agent-browser install && hallpass doctor --repin)` };
  if (process.env.HALLPASS_ACTOR === 'mcp') {
    const failed = recentFailure();
    if (failed && !settingUp()) return { status: 'failed', reason: 'not_installed', detail: `The automatic first-run install failed: ${failed}. Tell the user; they can fix the cause (network, proxy, disk) and run: hallpass setup` };
    startBackgroundSetup();
    return { status: 'failed', reason: 'setting_up', detail: 'First-run setup is installing the browser components (agent-browser and Chrome, one time, a minute or two). Tell the user, wait about a minute, then call hallpass_open again.' };
  }
  if (settingUp()) return { status: 'failed', reason: 'setting_up', detail: 'Another hallpass process is installing the browser components. Retry in a minute.' };
  try { withLock(() => setup({ log: (m) => m && process.stderr.write(`hallpass setup: ${m}\n`) })); return null; }
  catch (e) { return { status: 'failed', reason: 'not_installed', detail: `Automatic install failed: ${e.message}. Install by hand: npm i -g agent-browser@~${TESTED_AGENT_BROWSER}.0 && agent-browser install && hallpass doctor --repin` }; }
}
