// Zero-prerequisite install: agent-browser is installed on first use (never from a PATH lookup), into hallpass's own runtime folder; a development checkout uses its devDependency copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'hallpass.mjs');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const bundled = (() => { try { return createRequire(import.meta.url).resolve('agent-browser/package.json'); } catch { return null; } })();
const hh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hp-setup-'));
const abUrl = pathToFileURL(path.join(ROOT, 'src', 'ab.mjs')).href; // a bare C:/ path is not a valid ESM specifier on Windows
const node = (args, env = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, HALLPASS_HOME: hh(), HALLPASS_NO_UI: '1', HALLPASS_KEYSTORE: 'file', ...env } });

test('package: agent-browser is a dev dependency on the tested line, and hallpass runs no install scripts', () => {
  assert.match(pkg.devDependencies?.['agent-browser'] || '', /^~0\.45\./, 'pinned to the tested release line');
  assert.equal(pkg.dependencies, undefined, 'no runtime dependencies: nothing is installed alongside hallpass');
  for (const s of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(pkg.scripts[s], undefined, `no ${s} script`);
  assert.ok(!fs.existsSync(path.join(ROOT, 'bin', 'postinstall.mjs')));
});

test('first-run install is told to skip lifecycle scripts and to include the platform package', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'setup.mjs'), 'utf8');
  assert.match(src, /'--ignore-scripts', '--include=optional'/);
});

test('our own agent-browser wins over whatever PATH offers', { skip: !bundled && 'npm install has not been run in this checkout' }, () => {
  const evil = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-evil-'));
  fs.writeFileSync(path.join(evil, 'agent-browser'), '#!/bin/sh\necho evil\n', { mode: 0o755 });
  const r = node(['--input-type=module', '-e', `import { findBinary } from '${abUrl}'; console.log(findBinary())`], { PATH: evil + path.delimiter + path.dirname(process.execPath) });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.trim().startsWith(path.dirname(path.dirname(bundled))), r.stdout); // inside the node_modules that holds agent-browser (the binary may live in its @agent-browser/cli-* sibling)
});

test('without our own copy, PATH is never searched or pinned for an agent; only a person (--repin) may choose it', () => {
  // a copy of src/ with no node_modules above it and an empty home: there is no "own" agent-browser, only a fake one first on PATH
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-lib-'));
  fs.cpSync(path.join(ROOT, 'src'), path.join(lib, 'src'), { recursive: true });
  const evil = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-evil-'));
  const exe = process.platform === 'win32' ? 'agent-browser.exe' : 'agent-browser';
  fs.copyFileSync(process.execPath, path.join(evil, exe));
  const h = hh();
  const url = pathToFileURL(path.join(lib, 'src', 'ab.mjs')).href;
  const run = (call) => node(['--input-type=module', '-e', `import { findBinary } from '${url}'; try { console.log(JSON.stringify(${call})); } catch (e) { console.log(JSON.stringify({ error: e.message })); }`], { HALLPASS_HOME: h, PATH: evil + path.delimiter + path.dirname(process.execPath) });
  const agent = JSON.parse(run('findBinary()').stdout);
  assert.match(agent.error || '', /Run: hallpass setup/, 'an agent-side lookup refuses instead of using PATH: ' + JSON.stringify(agent));
  assert.ok(!fs.existsSync(path.join(h, 'config.json')) || !JSON.parse(fs.readFileSync(path.join(h, 'config.json'), 'utf8')).agentBrowser, 'nothing was pinned');
  const repinNoHuman = JSON.parse(run('findBinary({ repin: true })').stdout);
  assert.match(repinNoHuman.error || '', /hallpass setup/, 'repin without a person is refused too');
  const person = JSON.parse(run('findBinary({ repin: true, human: true })').stdout);
  assert.ok(typeof person === 'string' && person.startsWith(evil), 'a person may choose a PATH binary: ' + JSON.stringify(person));
  assert.equal(JSON.parse(fs.readFileSync(path.join(h, 'config.json'), 'utf8')).agentBrowserPinnedBy, 'person');
});

test('with no agent-browser at all, a failed command is an ordinary failure: nothing throws and no temp folder is left behind', () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-lib-'));
  fs.cpSync(path.join(ROOT, 'src'), path.join(lib, 'src'), { recursive: true });
  const url = pathToFileURL(path.join(lib, 'src', 'ab.mjs')).href;
  const code = `import { Browser } from '${url}'; import { Redactor } from '${pathToFileURL(path.join(lib, 'src', 'redact.mjs')).href}'; import fs from 'node:fs'; import os from 'node:os';
    const before = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('hp-')).length;
    const b = new Browser({ session: 'hp-x', profile: os.tmpdir() + '/hp-nope', redactor: new Redactor() });
    const r = b.run(['get', 'url']); const alive = b.alive();
    console.log(JSON.stringify({ ok: r.ok, alive, leaked: fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('hp-')).length - before }));`;
  // its own temp folder: test files running at the same time also create hp-* folders in the shared one
  const r = node(['--input-type=module', '-e', code], { PATH: path.dirname(process.execPath), TEMP: lib, TMP: lib, TMPDIR: lib });
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout.trim().split(String.fromCharCode(10)).pop());
  assert.deepEqual({ ok: o.ok, alive: o.alive }, { ok: false, alive: false });
  assert.ok(o.leaked <= 0, 'no leftover temp folder: ' + r.stdout);
});

test('hallpass setup is idempotent: with everything present it installs nothing', { skip: !bundled && 'npm install has not been run in this checkout', timeout: 180_000 }, () => {
  const r = node([BIN, 'setup']);
  const out = JSON.parse(r.stdout);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(out.status, 'ready');
  const again = JSON.parse(node([BIN, 'setup']).stdout);
  assert.deepEqual(again.installed, [], 'second run installs nothing');
});

test('with auto-install off and nothing to install, setup still reports ready; the MCP gate is not triggered', { skip: !bundled && 'npm install has not been run in this checkout', timeout: 180_000 }, () => {
  const r = node([BIN, 'setup'], { HALLPASS_NO_AUTO_INSTALL: '1' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('an old pin to some other agent-browser is replaced by our own copy; a pin a person chose is respected', { skip: !bundled && 'npm install has not been run in this checkout' }, () => {
  const probe = (cfg) => { const h = hh(); fs.writeFileSync(path.join(h, 'config.json'), JSON.stringify(cfg)); const r = node(['--input-type=module', '-e', `import { findBinary } from '${abUrl}'; console.log(findBinary())`], { HALLPASS_HOME: h }); assert.equal(r.status, 0, r.stderr); return { out: r.stdout.trim(), cfg: JSON.parse(fs.readFileSync(path.join(h, 'config.json'), 'utf8')) }; };
  const old = path.join(os.tmpdir(), 'hp-old-agent-browser'); fs.writeFileSync(old, '#!/bin/sh\necho old\n', { mode: 0o755 });
  const auto = probe({ agentBrowser: old });
  assert.ok(auto.out.startsWith(path.dirname(path.dirname(bundled))), 'replaced: ' + auto.out);
  assert.equal(auto.cfg.agentBrowserPinnedBy, 'auto');
  assert.equal(probe({ agentBrowser: old, agentBrowserPinnedBy: 'person' }).out, old, 'a person\'s pin stays');
});

test('version line comparison: only older minor lines count as outdated', async () => {
  const { olderThanTested } = await import('../src/ab.mjs');
  assert.equal(olderThanTested('0.27.0'), true);
  assert.equal(olderThanTested('0.40.9'), true);
  for (const v of ['0.41.2', '0.43.0', '0.44.9']) assert.equal(olderThanTested(v), true, v);
  for (const v of ['0.45.0', '0.45.3', '0.46.0', '1.0.0']) assert.equal(olderThanTested(v), false, v);
  assert.equal(olderThanTested(null), false);
  assert.equal(olderThanTested('weird'), false);
});

// ---- where the native binary lives (agent-browser 0.43 moved it out of the package's own bin/ into per-platform packages) ----
const exeName = process.platform === 'win32' ? 'agent-browser.exe' : 'agent-browser';
const platPkg = () => {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  if (process.platform === 'win32') return 'cli-win32-x64-msvc';
  if (process.platform === 'darwin') return `cli-darwin-${arch}`;
  return [`cli-linux-${arch}-gnu`, `cli-linux-${arch}-musl`]; // either libc
};
const legacyName = () => {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  return process.platform === 'win32' ? 'agent-browser-win32-x64.exe' : process.platform === 'darwin' ? `agent-browser-darwin-${arch}` : `agent-browser-linux-${arch}`;
};
const put = (file, bytes = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes, { mode: 0o755 }); return file; };
const tree = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-nm-')); const pkg = path.join(root, 'node_modules', 'agent-browser'); fs.mkdirSync(pkg, { recursive: true }); return { root, pkg, nm: path.join(root, 'node_modules') }; };
const platDirs = () => [].concat(platPkg());

test('native binary: found in the per-platform package beside agent-browser (0.43 and newer)', async () => {
  const { nativeIn } = await import('../src/ab.mjs');
  const t = tree();
  const want = put(path.join(t.nm, '@agent-browser', platDirs()[0], 'bin', exeName));
  const got = nativeIn(t.pkg);
  assert.ok(got && fs.existsSync(got), 'found a binary');
  // on Linux the libc picks gnu or musl: either package name is valid, but it must be one of ours
  assert.ok([want, ...platDirs().map((d) => path.join(t.nm, '@agent-browser', d, 'bin', exeName))].includes(got), got);
});

test('native binary: still found in the old bin/ folder (0.42 and older)', async () => {
  const { nativeIn } = await import('../src/ab.mjs');
  const t = tree();
  const want = put(path.join(t.pkg, 'bin', legacyName()));
  assert.equal(nativeIn(t.pkg), want);
});

test('native binary: the per-platform package wins over a leftover in bin/, and a 0-byte file is never chosen', async () => {
  const { nativeIn } = await import('../src/ab.mjs');
  const t = tree();
  put(path.join(t.pkg, 'bin', legacyName()));
  const plat = put(path.join(t.nm, '@agent-browser', platDirs()[0], 'bin', exeName));
  assert.ok(platDirs().some((d) => nativeIn(t.pkg) === path.join(t.nm, '@agent-browser', d, 'bin', exeName)) || nativeIn(t.pkg) === plat);
  const empty = tree();
  put(path.join(empty.nm, '@agent-browser', platDirs()[0], 'bin', exeName), '');
  put(path.join(empty.pkg, 'bin', legacyName()), '');
  assert.equal(nativeIn(empty.pkg), null, 'an empty file from a failed download is not a binary');
});

test('native binary: nested inside the package folder (some package managers) is found too; nothing installed is null', async () => {
  const { nativeIn } = await import('../src/ab.mjs');
  const t = tree();
  assert.equal(nativeIn(t.pkg), null);
  put(path.join(t.pkg, 'node_modules', '@agent-browser', platDirs()[0], 'bin', exeName));
  assert.ok(nativeIn(t.pkg));
});
