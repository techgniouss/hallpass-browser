// Append-only, hash-chained audit log of everything an agent did with your logins. Never contains secrets:
// callers pass only names, origin+path, verbs and outcomes. Best-effort: logging can never break a login.
// Tamper-EVIDENT, not tamper-proof: a same-user process can still delete the file, but cannot edit history unnoticed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { home } from './paths.mjs';

const file = () => path.join(home(), 'audit.log');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const GENESIS = '0'.repeat(64);
const trim = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 200) : v);

function lastHash(f) {
  try {
    const fd = fs.openSync(f, 'r');
    const { size } = fs.fstatSync(fd);
    const len = Math.min(size, 8192);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').trimEnd().split('\n');
    return JSON.parse(lines[lines.length - 1]).hash || GENESIS;
  } catch { return GENESIS; }
}

// Reading the last hash and appending must be one step: two processes doing it at the same moment would both follow the same
// entry and fork the chain. The lock is held for about a millisecond, so one that is old, or whose owner is gone, was left by a crash.
const STALE_MS = 2000, WAIT_MS = 3000;
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function abandoned(f, text) {
  try { if (Date.now() - fs.statSync(f).mtimeMs > STALE_MS) return true; } catch { return false; }
  const pid = Number(text.split(' ')[0]);
  if (!pid) return false; // its owner is still writing it
  try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; }
}

function takeOver(f, text, token) {
  const aside = `${f}.${token.replace(' ', '-')}`;
  try {
    fs.renameSync(f, aside); // only one process can win this
    // someone else took over between our look and our rename, so this is a live lock: put it back
    if (fs.readFileSync(aside, 'utf8') !== text) try { fs.linkSync(aside, f); } catch { /* already replaced */ }
  } catch { /* another process got there first */ }
  try { fs.rmSync(aside, { force: true }); } catch { /* ignore */ }
}

// Returns the release function. If the lock cannot be had in time, the entry is still written: a fork is reported, a lost entry is not.
function lockLog() {
  const f = path.join(home(), 'audit.lock');
  const token = `${process.pid} ${crypto.randomBytes(8).toString('hex')}`;
  for (const end = Date.now() + WAIT_MS; Date.now() < end; nap(1 + Math.random() * 8)) {
    try {
      fs.writeFileSync(f, token, { flag: 'wx', mode: 0o600 });
      return () => { try { if (fs.readFileSync(f, 'utf8') === token) fs.rmSync(f, { force: true }); } catch { /* ignore */ } };
    } catch (e) {
      // Windows answers EPERM/EBUSY/EACCES for a moment while another process is deleting the file
      if (e.code !== 'EEXIST' && !(process.platform === 'win32' && ['EPERM', 'EBUSY', 'EACCES'].includes(e.code))) break;
    }
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (abandoned(f, text)) takeOver(f, text, token);
  }
  return () => {};
}

export function audit(event, fields = {}) {
  let release = () => {};
  try {
    const f = file();
    release = lockLog();
    const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, trim(v)]));
    const rec = { ts: new Date().toISOString(), actor: process.env.HALLPASS_ACTOR || 'cli', event, ...clean, prev: lastHash(f) };
    fs.appendFileSync(f, JSON.stringify({ ...rec, hash: sha(JSON.stringify(rec)) }) + '\n', { mode: 0o600 });
  } catch { /* never break the caller */ } finally { release(); }
}

export function readLog({ tail = 50 } = {}) {
  const f = file();
  if (!fs.existsSync(f)) return [];
  const rows = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { event: 'corrupt-line' }; } });
  return rows.slice(-tail);
}

// Goes on past a break, so one old problem does not hide a later one. broken_at and reason describe the first.
const FORK = 'two entries follow the same earlier one: usually two hallpass commands writing at the same moment (possible before 1.10.0), but an inserted entry can look the same';
export function verifyLog() {
  const f = file();
  if (!fs.existsSync(f)) return { ok: true, entries: 0 };
  let prev = GENESIS, before = null, n = 0; // prev: the last entry's hash, null after a line that has none; before: what that entry followed
  const breaks = [];
  for (const line of fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)) {
    n++;
    let r;
    try { r = JSON.parse(line); } catch { r = null; }
    if (!r || typeof r !== 'object') { breaks.push({ at: n, reason: 'unparseable line' }); prev = before = null; continue; }
    const { hash, ...rec } = r;
    const intact = sha(JSON.stringify(rec)) === hash;
    const reason = !intact ? 'entry modified' : prev === null || rec.prev === prev ? null : before !== null && rec.prev === before ? FORK : 'chain broken (entry removed or reordered)';
    if (reason) breaks.push({ at: n, ts: trim(rec.ts), reason });
    prev = hash ?? null;
    before = intact ? rec.prev : null;
  }
  if (!breaks.length) return { ok: true, entries: n };
  return { ok: false, entries: n, broken_at: breaks[0].at, reason: breaks[0].reason, break_count: breaks.length, breaks: breaks.slice(0, 20) };
}
