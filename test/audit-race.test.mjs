import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-auditrace-'));
process.env.HALLPASS_HOME = HOME;
const { audit, verifyLog, readLog } = await import('../src/audit.mjs');
const LOG = path.join(HOME, 'audit.log');
const LOCK = path.join(HOME, 'audit.lock');
const MODULE = new URL('../src/audit.mjs', import.meta.url).href;
test.after(() => fs.rmSync(HOME, { recursive: true, force: true }));
test.beforeEach(() => { fs.rmSync(LOG, { force: true }); fs.rmSync(LOCK, { force: true }); });

// every writer waits for the same moment, so they really do collide
function writers(count, each) {
  const at = Date.now() + 1500;
  const code = `const { audit } = await import(${JSON.stringify(MODULE)}); while (Date.now() < ${at}); for (let i = 0; i < ${each}; i++) audit('browser', { name: process.argv[1] + '-' + i });`;
  return Promise.all(Array.from({ length: count }, (_, w) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', code, 'w' + w], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
    p.on('error', reject);
    p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error('writer exited ' + c))));
  })));
}
const deadPid = () => spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid;

test('processes writing at the same moment keep one intact chain and lose nothing', async () => {
  await writers(6, 25);
  assert.deepEqual(verifyLog(), { ok: true, entries: 150 });
  assert.equal(new Set(readLog({ tail: 1000 }).map((r) => r.name)).size, 150);
  assert.equal(fs.existsSync(LOCK), false, 'no lock left behind');
});

test('a lock left by a crashed process is taken over, even by several writers at once', async () => {
  fs.writeFileSync(LOCK, `${deadPid()} crashed`);
  await writers(6, 10);
  assert.deepEqual(verifyLog(), { ok: true, entries: 60 });
  assert.equal(fs.existsSync(LOCK), false);
});

test('a lock that never frees delays an entry briefly but never drops it', () => {
  fs.writeFileSync(LOCK, `${process.ppid} stuck`); // a live process
  const t = Date.now();
  audit('open', { name: 'a' });
  assert.ok(Date.now() - t < 5000, 'took ' + (Date.now() - t));
  assert.deepEqual(verifyLog(), { ok: true, entries: 1 });
});

test('verify describes a fork as a fork, goes on past it, and still finds later tampering', () => {
  for (const name of ['a', 'b']) audit('open', { name });
  const two = fs.readFileSync(LOG, 'utf8');
  const [first, second] = two.trim().split('\n');
  fs.writeFileSync(LOG, first + '\n');
  audit('open', { name: 'c' }); // follows the first entry too
  const third = fs.readFileSync(LOG, 'utf8').trim().split('\n')[1];
  fs.writeFileSync(LOG, [first, second, third].join('\n') + '\n');
  for (const name of ['d', 'e', 'f']) audit('open', { name });

  const fork = verifyLog();
  assert.equal(fork.ok, false, 'a fork is never called fine: it could be forged');
  assert.equal(fork.entries, 6);
  assert.equal(fork.broken_at, 3);
  assert.equal(fork.break_count, 1);
  assert.match(fork.reason, /same moment/);

  const lines = fs.readFileSync(LOG, 'utf8').trim().split('\n');
  lines[4] = lines[4].replace('"e"', '"x"');
  fs.writeFileSync(LOG, lines.join('\n') + '\n');
  const both = verifyLog();
  assert.deepEqual(both.breaks.map((b) => b.at), [3, 5]);
  assert.match(both.breaks[1].reason, /modified/);

  lines.splice(3, 1); // the entry before it removed as well
  fs.writeFileSync(LOG, lines.join('\n') + '\n');
  assert.match(verifyLog().breaks[1].reason, /removed or reordered|modified/);
});

test('verify reports a damaged line once and carries on', () => {
  for (const name of ['a', 'b', 'c', 'd']) audit('open', { name });
  const lines = fs.readFileSync(LOG, 'utf8').trim().split('\n');
  lines[1] = '{oops';
  fs.writeFileSync(LOG, lines.join('\n') + '\n');
  const r = verifyLog();
  assert.deepEqual(r.breaks.map((b) => [b.at, b.reason]), [[2, 'unparseable line']]);
  assert.equal(r.entries, 4);
});
