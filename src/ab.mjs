// Thin, hardened wrapper around the agent-browser CLI.
//  - secrets only ever travel over stdin (JSON `batch`), never argv, so they are not visible in process listings
//  - every byte coming back is passed through the Redactor before anything can print or log it
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { home } from './paths.mjs';

export const runtimeDir = () => path.join(home(), 'runtime');

// The agent-browser binary receives every typed secret on stdin, so WHICH binary it is must not be steerable from the
// agent's shell. There is no env override, and once resolved the absolute path is pinned in config.json: a later
// `PATH=/tmp/fake:$PATH hallpass login x` cannot redirect it. Re-pinning (after moving/reinstalling) is a human action:
// `hallpass doctor --repin`.
const cfgFile = () => path.join(home(), 'config.json');
export const readCfg = () => { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch { return {}; } };
/** Merge `patch` into config.json (0600), or with {replace:true} write `patch` as the whole file. Other settings (agentBrowser pin, browser) are kept. */
// Written to a temp file and renamed over config.json, so a reader never sees half a file (readCfg would take that for an empty config and the next write would drop the pins).
const putCfg = (obj) => { const f = cfgFile(), tmp = `${f}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 }); fs.renameSync(tmp, f); };
export const writeCfg = (patch, { replace = false } = {}) => putCfg(replace ? patch : { ...readCfg(), ...patch });
const pinned = () => { const p = readCfg().agentBrowser; return typeof p === 'string' && fs.existsSync(p) ? p : null; };
const pin = (p, { human = false } = {}) => { try { putCfg({ ...readCfg(), agentBrowser: p, agentBrowserPinnedBy: human ? 'person' : 'auto' }); } catch { /* best effort */ } };
export const pinnedByHuman = () => readCfg().agentBrowserPinnedBy === 'person';
/** The path a person pinned (`doctor --repin`) when that file no longer exists, else null. It is kept in config.json, not overwritten by the copy used meanwhile. */
export const vanishedHumanPin = () => { const c = readCfg(); return c.agentBrowserPinnedBy === 'person' && typeof c.agentBrowser === 'string' && !fs.existsSync(c.agentBrowser) ? c.agentBrowser : null; };

// agent-browser keeps one daemon per session name, reachable by anything that can run `agent-browser --session <name>`. Hallpass runs all of its
// daemons in a private namespace (agent-browser --namespace: separate daemon sockets and state folders), so a plain `agent-browser --session hp-x ...`
// typed by an agent opens its own empty browser instead of reaching a logged-in one past hallpass's guards. The name is random, made once per
// install and kept in config.json (a folder agents are fenced off from). Browsers an older hallpass left running are closed once, on creation.
const NS_RE = /^hp-[0-9a-f]{16}$/;
let nsCache;
export function namespace() {
  if (nsCache) return nsCache;
  const stored = readCfg().namespace;
  if (typeof stored === 'string' && NS_RE.test(stored)) return (nsCache = stored);
  const fresh = 'hp-' + crypto.randomBytes(8).toString('hex');
  try { writeCfg({ namespace: fresh }); } catch { /* unwritable home: this process still uses it consistently */ }
  const now = readCfg().namespace; // another process may have created one a moment earlier: use whichever is stored
  nsCache = typeof now === 'string' && NS_RE.test(now) ? now : fresh;
  closeLegacySessions();
  return nsCache;
}

// Browsers started by a hallpass from before namespaces are invisible from now on and would keep their profile folders locked until they idle out.
function closeLegacySessions() {
  try {
    const bin = findBinary();
    const opts = { encoding: 'utf8', timeout: 30_000, windowsHide: true, env: cleanEnv() };
    const r = spawnSync(bin, ['--json', 'session', 'list'], opts);
    const names = JSON.parse(r.stdout)?.data?.sessions;
    for (const s of Array.isArray(names) ? names : []) if (/^hp[-_]/.test(String(s))) spawnSync(bin, ['--session', String(s), '--json', 'close'], opts);
  } catch { /* nothing to clean, or agent-browser is not installed yet */ }
}

// The agent-browser release line this version of hallpass was developed and tested against. Newer lines may change CLI output.
export const TESTED_AGENT_BROWSER = '0.45';

let binCache;
export function findBinary({ repin = false, human = false } = {}) {
  if (!repin) {
    if (binCache) return binCache;
    const p = pinned();
    // Our own copy (a development checkout's devDependency, or ~/.hallpass/runtime) is the one hallpass was tested with and is not steerable
    // from a shell, so it replaces an older pin to some other install (typically a global agent-browser from before hallpass
    // shipped its own). A pin to anything else stays: choosing a different agent-browser is a human decision (`doctor --repin`).
    const own = ownBinary();
    if (p && (!own || p === own)) return (binCache = p);
    if (own && p && !pinnedByHuman()) { pin(own); return (binCache = own); }
    if (p) return (binCache = p);
  }
  const found = resolveFromPath({ allowPath: human });
  if (repin || !vanishedHumanPin()) pin(found, { human }); // a person's pin whose file vanished is left for them to re-pin; this run just uses the best copy
  return (binCache = found);
}

// Linux has glibc and musl builds of the native binary; npm installs the one matching the host's libc. Same detection as
// agent-browser's own launcher (no subprocess): glibc reports its version, else look for the musl loader.
function hostLibc() {
  if (process.platform !== 'linux') return null;
  try {
    process.report.excludeNetwork = true;
    const r = process.report.getReport();
    if (r.header.glibcVersionRuntime) return 'gnu';
    if (r.sharedObjects.some((p) => /(?:^|\/)ld-musl-|libc\.musl-/.test(p))) return 'musl';
  } catch { /* fall through to the loader check */ }
  return fs.existsSync(`/lib/ld-musl-${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}.so.1`) ? 'musl' : 'gnu';
}

// A zero-byte file is what a failed download leaves behind, never a runnable binary.
const usable = (p) => { try { return fs.statSync(p).size > 0; } catch { return false; } };

// npm run with --ignore-scripts can leave the binary without its execute bit: fix it rather than fail later with "permission denied"
function runnable(p) {
  if (!usable(p)) return null;
  if (process.platform !== 'win32') { try { fs.accessSync(p, fs.constants.X_OK); } catch { try { fs.chmodSync(p, 0o755); } catch { return null; } } }
  return p;
}

// The native binary belonging to an agent-browser package folder, or null.
//   0.43 and newer: a per-platform package installed beside it (node_modules/@agent-browser/cli-<os>-<arch>[-gnu|-musl|-msvc]/bin/agent-browser[.exe]),
//                   or nested inside it by some package managers.
//   0.42 and older: the binary sits in the package's own bin/ folder (agent-browser-<os>-<arch>).
// Newer layout first; the old one stays supported so a pinned or still-installed older copy keeps working.
export function nativeIn(pkgDir) {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const libc = hostLibc();
  const pkgs = { win32: [['cli-win32-x64-msvc', 'agent-browser.exe']], darwin: [[`cli-darwin-${arch}`, 'agent-browser']],
    linux: (libc === 'musl' ? ['musl', 'gnu'] : ['gnu', 'musl']).map((l) => [`cli-linux-${arch}-${l}`, 'agent-browser']) }[process.platform] || [];
  for (const [pkg, file] of pkgs) {
    for (const base of [path.join(path.dirname(pkgDir), '@agent-browser'), path.join(pkgDir, 'node_modules', '@agent-browser')]) {
      const p = runnable(path.join(base, pkg, 'bin', file));
      if (p) return p;
    }
  }
  const names = { win32: ['agent-browser-win32-x64.exe'], darwin: [`agent-browser-darwin-${arch}`], linux: [`agent-browser-linux-${arch}`, `agent-browser-linux-musl-${arch}`] }[process.platform] || [];
  for (const n of names) { const p = runnable(path.join(pkgDir, 'bin', n)); if (p) return p; }
  return null;
}

/** Hallpass's own agent-browser: a copy inside hallpass's own package folder (a development checkout's devDependency), else the copy installed under
 *  ~/.hallpass/runtime. Never PATH, and never a copy found in some parent folder's node_modules (Node would resolve those too; they are not ours). */
export function ownBinary() {
  try {
    const pkgDir = path.dirname(createRequire(import.meta.url).resolve('agent-browser/package.json'));
    const mine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') + path.sep;
    if (path.resolve(pkgDir).toLowerCase().startsWith(mine.toLowerCase())) { const own = nativeIn(pkgDir); if (own) return own; }
  } catch { /* not installed beside hallpass */ }
  return nativeIn(path.join(runtimeDir(), 'node_modules', 'agent-browser'));
}

/** "0.39.2" for a binary, or null. */
export function versionOf(bin) {
  const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 15_000, windowsHide: true });
  return /(\d+\.\d+\.\d+)/.exec(r.stdout || '')?.[1] || null;
}
/** true when a version is on an older minor line than the one hallpass is tested with. */
// Below MIN_AGENT_BROWSER hallpass refuses to run (0.27 loses the visible login window on current Chrome). From there up to the tested line it
// works and is only reported, with a nudge to run `hallpass setup`.
export const MIN_AGENT_BROWSER = '0.41';
export const olderThanTested = (v, line = TESTED_AGENT_BROWSER) => { const a = String(v || '').split('.').map(Number), b = line.split('.').map(Number); return a.length >= 2 && !a.some(Number.isNaN) && (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])); };

// Where agent-browser may come from, in trust order. Our own copy (a development checkout's devDependency) and our own runtime folder come BEFORE anything an
// environment variable or PATH could steer; the result is then pinned (see above).
// PATH and the global npm folder are looked at ONLY for a person (`doctor --repin`): a shell an agent controls could put a fake agent-browser first on PATH and
// have it pinned, and typed secrets go to whatever is pinned. Everything else uses our own copy; when there is none, `hallpass setup` installs one.
function resolveFromPath({ allowPath = false } = {}) {
  const own = ownBinary();
  if (own) return (binCache = own);
  if (!allowPath) throw new Error('agent-browser not found. Run: hallpass setup');
  for (const d of (process.env.PATH || '').split(path.delimiter)) {
    for (const n of ['agent-browser.cmd', 'agent-browser.exe', 'agent-browser']) {
      const p = path.join(d, n);
      if (!fs.existsSync(p)) continue;
      // npm global layout: <prefix>/agent-browser(.cmd) beside <prefix>/node_modules/agent-browser/bin/<native>
      const native = nativeIn(path.join(d, 'node_modules', 'agent-browser'));
      if (native) return (binCache = native);
      // a bare `agent-browser` on Windows is npm's sh shim (spawn cannot run it), and anything that does not answer --version is no binary
      if (!p.endsWith('.cmd') && !(process.platform === 'win32' && n === 'agent-browser') && versionOf(p)) return (binCache = p);
    }
  }
  try {
    const root = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', shell: process.platform === 'win32' }).trim();
    const native = nativeIn(path.join(root, 'agent-browser'));
    if (native) return (binCache = native);
  } catch { /* fall through */ }
  throw new Error('agent-browser not found. Run: hallpass setup   (or: npm i -g agent-browser@~' + TESTED_AGENT_BROWSER + '.0 && agent-browser install && hallpass doctor --repin)');
}

// Where Windows installs browsers. Not read from PROGRAMFILES / LOCALAPPDATA when the usual folders exist: a shell could point those at a fake chrome.exe.
// os.userInfo() asks the OS for the profile folder; os.homedir() would trust USERPROFILE.
function windowsInstallDirs() {
  const system = fs.existsSync('C:\\Program Files') ? ['C:\\Program Files', 'C:\\Program Files (x86)'] : [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']];
  return [...system, path.join(os.userInfo().homedir, 'AppData', 'Local')].filter(Boolean);
}

// Google refuses sign-in ("Couldn't sign you in / This browser or app may not be secure") in Chrome for Testing, the build
// agent-browser downloads. A person's own installed Chrome or Edge is accepted, so prefer it.
// config.json "browser": "edge" | "chrome" | "/path/to/browser" (a person's file) may name any executable. The HALLPASS_BROWSER variable may only pick among
// the installed Chrome and Edge ("edge", "chrome" or one of their paths): a shell an agent controls must not be able to name a fake browser that then sees
// typed secrets. A value that points at nothing means "no system browser" (agent-browser's own Chrome is used).
export function systemBrowser() {
  const cfgBrowser = readCfg().browser;
  const want = process.env.HALLPASS_BROWSER || '';
  const pf = process.platform === 'win32' ? windowsInstallDirs() : [];
  const cands = {
    win32: pf.flatMap((d) => [path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')]),
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
    linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'],
  }[process.platform] || [];
  const isWord = /^(chrome|edge)$/i.test(want);
  if (want && !isWord) {
    const same = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() === path.resolve(want).toLowerCase() : path.resolve(p) === path.resolve(want));
    const listed = cands.find(same);
    if (listed) return fs.existsSync(listed) ? listed : null;
    if (!fs.existsSync(want)) return null;
    process.stderr.write('hallpass: HALLPASS_BROWSER names a browser other than the installed Chrome or Edge and is ignored; set "browser" in config.json instead\n');
  }
  if (!isWord && cfgBrowser && fs.existsSync(cfgBrowser)) return cfgBrowser;
  const preferEdge = /edge/i.test(isWord ? want : cfgBrowser || '');
  const rank = (p) => (preferEdge ? (/edge/i.test(p) ? 0 : 1) : (/edge/i.test(p) ? 1 : 0));
  return cands.filter((p) => fs.existsSync(p)).sort((a, b) => rank(a) - rank(b))[0] || null;
}

// Google will not accept a sign-in typed into a browser that is being remote-controlled. So for that one step the person signs in
// in a plain, un-automated Chrome/Edge window that uses the same profile folder; closing the window saves the cookies, and the
// automated session then reopens on that profile already signed in. Resolves true once the window was closed by the person.
export function signInManually(profile, url, { timeoutMs = 15 * 60_000 } = {}) {
  const exe = systemBrowser();
  if (!exe) return Promise.resolve(false);
  return new Promise((resolve) => {
    const p = spawn(exe, [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', url], { stdio: 'ignore' });
    const t = setTimeout(() => { try { p.kill(); } catch { /* already gone */ } }, timeoutMs);
    p.on('error', () => { clearTimeout(t); resolve(false); });
    p.on('exit', () => { clearTimeout(t); setTimeout(() => resolve(true), 1500); }); // let Chrome flush its cookie store
  });
}

/** agent-browser 0.41 and newer only accept [A-Za-z0-9_-] in a session name, but hallpass names sites after their host ("hp-site-example.com"). Dots become "_" on the way in; hallpass keeps using the dotted name everywhere else. */
export const abSession = (s) => String(s).replace(/\./g, '_');

// agent-browser reads connection and launch targets from AGENT_BROWSER_* variables (0.44 and newer also from config keys). Typed secrets travel to
// whatever browser hallpass talks to, so a variable left in a shell (or set by an agent on its own command line) must not be able to point hallpass
// at another browser, engine, profile, session or provider. Only the harmless tuning variables listed below still pass through.
// Not kept, on purpose: the browser executable (hallpass chooses it, see _launchEnv) and the CA settings (a rogue CA lets a proxy read typed secrets).
const KEEP_ENV = new Set(['DEFAULT_TIMEOUT', 'IDLE_TIMEOUT_MS', 'HEADED', 'CONTENT_BOUNDARIES', 'MAX_OUTPUT', 'NO_XVFB', 'NO_VERSION_CHECK', 'COLOR_SCHEME', 'HIDE_SCROLLBARS']);
// Allowlist, compared upper-cased (Windows names are case-insensitive): every other AGENT_BROWSER_* variable is dropped. That covers ARGS, EXTENSIONS,
// INIT_SCRIPTS, CONFIG, PLUGINS, CDP, PROVIDER, ENGINE, PROFILE, SESSION, STATE, RESTORE*, ALLOWED_DOMAINS and anything a later release adds.
export const cleanEnv = (src = process.env) => Object.fromEntries(Object.entries(src).filter(([k]) => { const u = k.toUpperCase(); return !u.startsWith('AGENT_BROWSER_') || KEEP_ENV.has(u.slice(14)); }));

// Why a batch failed: the first failed command's own error (the batch itself prints nothing on stderr), with agent-browser's stable code.
export const failureOf = (results) => { const f = results.find((x) => x && x.success === false); if (!f) return ''; const e = String(f.error || 'command failed'); return (f.code && !e.startsWith(f.code) ? `${f.code}: ` : '') + e; };

export class Browser {
  constructor({ session, profile, headed = false, redactor, allowedDomains = null }) {
    Object.assign(this, { session, profile, headed, redactor, allowedDomains });
  }

  _flags(json = true) {
    const f = ['--namespace', namespace(), '--session', abSession(this.session)];
    // a locked session (--allowed-domains) is a fresh temporary browser: agent-browser rejects the flag together with a profile (see lock.mjs)
    if (!this.allowedDomains?.length) f.push('--profile', this.profile);
    if (json) f.push('--json');
    if (this.headed) f.push('--headed');
    if (this.allowedDomains?.length) f.push('--allowed-domains', this.allowedDomains.join(','));
    return f;
  }

  // Launch settings for the browser daemon (read when the session's first command starts it). Spread after cleanEnv(), so the browser is
  // hallpass's choice (HALLPASS_BROWSER, config.json, an installed Chrome or Edge), never one named by the calling shell's agent-browser variables.
  _launchEnv() {
    // a cloud browser is a person's choice: config.json "provider" (agent-browser's provider name), never a variable from the calling shell
    const { provider } = readCfg();
    if (typeof provider === 'string' && /^[a-z0-9-]+$/.test(provider)) return { AGENT_BROWSER_PROVIDER: provider };
    const exe = systemBrowser();
    return exe ? { AGENT_BROWSER_EXECUTABLE_PATH: exe } : {};
  }

  run(args, { input, timeout = 60_000, json: wantJson = true, env: extraEnv = {}, bare = false } = {}) {
    // Output goes to temp files, not pipes: the first command of a session spawns a long-lived daemon that
    // inherits our stdio, and a pipe would never reach EOF (spawnSync would hang until its timeout).
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-'));
    const fo = fs.openSync(path.join(dir, 'out'), 'w');
    const fe = fs.openSync(path.join(dir, 'err'), 'w');
    let r;
    try {
      r = spawnSync(findBinary(), [...(bare ? ['--json', '--namespace', namespace()] : this._flags(wantJson)), ...args], {
        input, timeout, windowsHide: false, stdio: [input === undefined ? 'ignore' : 'pipe', fo, fe],
        env: { AGENT_BROWSER_IDLE_TIMEOUT_MS: '7200000', ...cleanEnv(), ...this._launchEnv(), AGENT_BROWSER_HEADED: this.headed ? 'true' : 'false', ...extraEnv },
      });
    } catch (e) { r = { status: null, error: e }; // no agent-browser yet (findBinary throws): an ordinary failed command, so callers like logout still finish their own cleanup
    } finally { fs.closeSync(fo); fs.closeSync(fe); }
    const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } };
    const stdout = read('out'), stderr = read('err');
    fs.rmSync(dir, { recursive: true, force: true });
    const scrub = (s) => this.redactor.scrub(s || '');
    let json = null;
    try { json = JSON.parse(stdout); } catch { /* non-json output */ }
    return {
      ok: r.status === 0 && json?.success !== false,
      json, stdout: scrub(stdout), stderr: scrub(stderr),
      error: r.error ? scrub(String(r.error.message)) : null,
    };
  }

  // Plain-text pass-through for an agent's own commands (used by the MCP server).
  // Page output is wrapped in boundary markers so injected page text is clearly delimited from tool output.
  text(args, { timeout = 60_000, boundaries = true } = {}) {
    const r = this.run(args, { timeout, json: false, env: { ...(boundaries ? { AGENT_BROWSER_CONTENT_BOUNDARIES: 'true' } : {}), ...(process.env.AGENT_BROWSER_MAX_OUTPUT ? {} : { AGENT_BROWSER_MAX_OUTPUT: '120000' }) } });
    return { ok: r.ok, stdout: r.stdout, stderr: r.stderr, error: r.error };
  }

  open(url) { return this.run(['open', url], { timeout: 120_000 }); }

  // commands: array of string arrays. May contain secrets; they go over stdin only.
  batch(commands) {
    const r = this.run(['batch', '--bail'], { input: JSON.stringify(commands) });
    const results = Array.isArray(r.json) ? r.json : [];
    return {
      ok: r.ok && results.length === commands.length && results.every((x) => x.success),
      results: this.redactor.scrubDeep(results),
      error: r.error || r.stderr || this.redactor.scrub(failureOf(results)),
    };
  }

  // Runs a script in the page and parses its JSON result.
  evalJson(script) {
    const r = this.run(['eval', '--stdin'], { input: script });
    if (!r.ok) return null;
    const raw = r.json?.data?.result;
    try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; }
  }

  // `close` returns before the daemon has finished exiting, and for a second or two `session list` still shows the session. A
  // relaunch (headless to headed) or a quick logout-then-open in that window would talk to the dying daemon, so wait it out.
  close() {
    const r = this.run(['close'], { timeout: 30_000 });
    for (let i = 0; i < 24 && this.alive(); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    return r;
  }
  // Is there a live session by this name? Must NOT use a page command: on a missing session those silently
  // launch a new blank browser, which would make "closed" look like "open".
  alive() {
    // bare: no --session flag, because with one the listing marks the current session as "-> name"
    const r = this.run(['session', 'list'], { timeout: 15_000, bare: true });
    return r.ok && Array.isArray(r.json?.data?.sessions) && r.json.data.sessions.includes(abSession(this.session));
  }
}
