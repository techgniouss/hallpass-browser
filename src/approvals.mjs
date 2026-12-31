// Where the PERSON answers a confirmation: the native desktop dialog (default), or their AI client's own permission prompt, which
// Claude Code also shows on their phone. Changing it to "client" is person-only (the CLI enforces a terminal).
//
// How the client route works: the risky action pauses and is remembered here; the agent must then call hallpass_approve, a tool the
// client may not run without asking the person. The person sees that call's arguments, so they must equal what hallpass read from
// the page; the action is then checked again and run once. See docs/superpowers/specs/2026-12-24-client-approval-design.md.
//
// The limit of this route: hallpass believes the client that a person approved. A process that starts its own `hallpass mcp` can lie
// about that, which it cannot do to the native dialog. Hence off by default, and signed like the access level.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { home } from './paths.mjs';
import { masterKey } from './keystore.mjs';
import { audit } from './audit.mjs';
import { abSession } from './ab.mjs';
import { revokeSiteGrants } from './grants.mjs';

const file = () => path.join(home(), 'approvals.json');
const sign = (d) => {
  const mk = masterKey({ create: false });
  if (!mk) return null;
  const k = crypto.createHash('sha256').update('hallpass-approvals-v1').update(mk).digest();
  return crypto.createHmac('sha256', k).update(JSON.stringify([d.via, d.expiresAt || null, d.setAt])).digest('hex');
};
const NATIVE = (source) => ({ via: 'native', expiresAt: null, source });

/** Where confirmations are answered right now. Anything wrong with the stored setting means the native dialog. */
export function getApprovals({ now = Date.now() } = {}) {
  let d;
  try { d = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch (e) { return NATIVE(e.code === 'ENOENT' ? 'default' : 'invalid'); }
  if (!d || d.v !== 1 || d.via !== 'client') return NATIVE('invalid');
  let ok = false;
  try { const want = sign(d); ok = !!want && typeof d.mac === 'string' && crypto.timingSafeEqual(Buffer.from(d.mac, 'hex'), Buffer.from(want, 'hex')); } catch { ok = false; }
  if (!ok) return NATIVE('tampered');
  if (d.expiresAt && !(now < Date.parse(d.expiresAt))) return NATIVE('expired');
  return { via: 'client', expiresAt: d.expiresAt || null, source: 'file' };
}

// An hour given through the client ends when the person changes the setting, and does not come back.
const endClientHours = () => { for (const kind of ['gateclient', 'uploadclient']) revokeSiteGrants(kind); };

/** Person-only (the CLI enforces a terminal). */
export function setClientApprovals({ ttlMs = null, now = Date.now() } = {}) {
  const d = { v: 1, via: 'client', expiresAt: ttlMs ? new Date(now + ttlMs).toISOString() : null, setAt: new Date(now).toISOString() };
  masterKey(); // make sure a key exists so the setting can be signed
  d.mac = sign(d);
  if (!d.mac) throw new Error('the vault master key is unavailable, so the setting cannot be signed');
  const tmp = file() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file());
  endClientHours();
  audit('approvals', { via: 'client', expires: d.expiresAt || 'never' });
  return getApprovals({ now });
}

export function clearApprovals() {
  const had = getApprovals().via === 'client';
  try { fs.rmSync(file()); } catch { /* none */ }
  endClientHours();
  if (had) audit('approvals', { via: 'native' });
  return getApprovals();
}

/** Plain-language summary for the CLI, doctor and agents. */
export function describeApprovals(a = getApprovals()) {
  const on = a.via === 'client';
  return {
    via: a.via,
    ...(on ? { expires_at: a.expiresAt || 'never' } : {}),
    effect: on
      ? 'risky clicks and uploads are confirmed in Claude Code\'s own prompt (also on the phone with Remote Control); only the hallpass MCP server can ask there, so "hallpass do" run by Claude Code sends such actions to it; other AI tools and stored-login approvals still use the desktop dialog'
      : 'confirmations use the desktop dialog on this computer',
    ...(a.source === 'tampered' ? { note: 'A setting was found but its signature does not match (edited, or made by another user). It is ignored.' } : {}),
    ...(a.source === 'invalid' ? { note: 'A setting was found but cannot be read. It is ignored.' } : {}),
    ...(a.source === 'expired' ? { note: 'The setting has expired; back to the desktop dialog.' } : {}),
  };
}

// ---- which clients are known to put the question to a person ----
// Claude Code asks on every call to a tool carrying this flag, in every permission mode and whatever the allow rules say. 2.1.246 is the
// release that stopped offering "don't ask again" for it. A client that ignores the flag could approve by itself, so it is not listed.
export const ASK_PERSON_META = { 'anthropic/requiresUserInteraction': true };
const MIN_CLAUDE_CODE = [2, 1, 246];

export function clientAsksPerson(info) {
  if (info?.name !== 'claude-code') return false;
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(info.version ?? ''));
  if (!m) return false;
  for (let i = 0; i < 3; i++) { const d = Number(m[i + 1]) - MIN_CLAUDE_CODE[i]; if (d) return d > 0; }
  return true;
}

// ---- `hallpass do` run by Claude Code ----
// A shell command cannot make Claude Code ask the person. With the setting on it therefore points the agent to the tool that can,
// instead of opening a dialog at a computer nobody may be sitting at. Claude Code sets CLAUDECODE in the shells it starts. It is only a
// routing hint: changing it leads to the native dialog, never to an approval.
export const USE_MCP = 'Not run, and the user was not asked. This is NOT a refusal. The user chose to approve such actions in Claude Code (also on their phone), and only the hallpass MCP server can ask there, not "hallpass do". NEXT STEP: use the hallpass MCP tool "browser" (mcp__hallpass__browser, or mcp__plugin_hallpass-browser_hallpass__browser when hallpass is installed as a plugin; load it first if it is not loaded) with the same session: take a new snapshot, then repeat this action. If you have no such tool, stop and tell the user that the hallpass MCP server is not connected in this session. They can run "hallpass mcp-config --for claude" to see how to add it and then restart the session, or "hallpass approvals native" to go back to the desktop dialog. Do not change this setting for them and do not look for another way.';
/** Shown to the person in the desktop dialog when Claude Code is the one acting and could ask them itself. */
export const CLIENT_TIP = 'Tip: you can approve these in Claude Code instead, also on your phone. In your own terminal run: hallpass approvals client';
export const shellTip = (env = process.env) => (env.CLAUDECODE === '1' && getApprovals().via !== 'client' ? CLIENT_TIP : null);
export const shellRedirect =(env = process.env) => (env.CLAUDECODE === '1' && getApprovals().via === 'client' ? USE_MCP : null);

// ---- actions waiting for the person (this process only) ----
export const PENDING_MS = 20 * 60_000;
const pending = new Map(); // id -> { session, command, fingerprint, action, site, covers?, exp }

/** Text safe to show in a prompt: no control, bidi or zero-width characters that could disguise what it says. */
export const plainText = (s, instead = '') => String(s ?? '').replace(/[\s\u2028\u2029]+/g, ' ').replace(/[\p{C}\p{Default_Ignorable_Code_Point}]/gu, instead).replace(/ +/g, ' ').trim();

export function pauseAction(p, now = Date.now()) {
  const id = crypto.randomBytes(6).toString('hex');
  cancelPending(p.session); // one question per session at a time
  pending.set(id, { ...p, exp: now + PENDING_MS });
  // The session tells which login: a site can have several accounts. `covers` is set only when 1 hour may be offered.
  return { id, action: p.action, site: p.site, session: p.session, ...(p.covers ? { covers: p.covers } : {}) };
}

/** Another command in the session (or a login change) may alter what the waiting action would hit, so it is dropped. */
export function cancelPending(session) {
  for (const [id, p] of pending) if (session === undefined || abSession(p.session) === abSession(session)) pending.delete(id);
}

/** Single use: the entry is gone after this call, whatever it returns. { error } or { item }. `hour` = the 1-hour tool. */
export function takePending(args, now = Date.now(), { hour = false } = {}) {
  const { id, action, site, session, ...extra } = args || {};
  let covers;
  if (hour) { covers = extra.covers; delete extra.covers; }
  const p = typeof id === 'string' ? pending.get(id) : undefined;
  if (!p) return { error: 'nothing is waiting under that id. It was already used, or something else cancelled it: another browser command in that session, opening or closing a login, or a restart of hallpass.' };
  pending.delete(id);
  if (now >= p.exp) return { error: `it waited longer than ${PENDING_MS / 60_000} minutes and expired.` };
  if (hour && !p.covers) return { error: 'allowing for an hour was not offered for this action.' };
  if (Object.keys(extra).length || (hour && covers !== p.covers) || action !== p.action || site !== p.site || session !== p.session) return { error: 'the text shown to the user was not exactly what hallpass returned.' };
  return { item: p };
}
