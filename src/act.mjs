// Running browser commands on behalf of an agent, with three safety layers:
//   1. guard      a fixed allowlist of page commands; hallpass sessions only; http(s) URLs only
//   2. read-only  HALLPASS_READONLY=1 (set by the PERSON in the MCP client config) permits observation only
//   3. gate       clicks that look irreversible/outward-facing (Delete, Publish, Pay, Submit application, ...) need a
//                 native yes/no dialog that only the person can answer. No GUI available = denied.
//                 HALLPASS_GATE=off|risky|all  (default risky)
//                 With `hallpass approvals client` Claude Code asks the person instead: the action pauses, and runs from
//                 hallpass_approve after everything here has been checked a second time (approvals.mjs).
// The gate is a HEURISTIC on the visible label, not a proof: it catches the common dangerous buttons, not every one.
// `upload` (files from disk into a page) is vetted by upload.mjs and approved per batch; HALLPASS_UPLOAD=ask|allow|off.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Browser } from './ab.mjs';
import { lockedDomains } from './lock.mjs';
import { Redactor } from './redact.mjs';
import { profilesDir } from './paths.mjs';
import { ask, resetOutcome, lastOutcome, explainNoApproval, approvalTimeoutSec } from './ui.mjs';
import { audit } from './audit.mjs';
import { bypasses, auditBypass, ignoredAccessNote } from './access.mjs';
import { safeUrl, parseOrigin } from './origin.mjs';
import { siteGrantValid, writeSiteGrant } from './grants.mjs';
import { plainText, getApprovals } from './approvals.mjs';
import { vetUploads, describeFiles, screenshotCommand } from './upload.mjs';

export const ALLOWED = new Set(['open', 'click', 'activate', 'dblclick', 'fill', 'type', 'press', 'keyboard', 'hover', 'focus', 'check', 'uncheck', 'select', 'scroll', 'scrollintoview', 'wait', 'snapshot', 'get', 'is', 'find', 'tab', 'back', 'forward', 'reload', 'dialog', 'drag', 'highlight', 'upload', 'screenshot']);
const LONG_FLAGS = new Set(['--full', '--annotate', '--exact', '--name', '--new-tab', '--text', '--url', '--load', '--interactive', '--compact', '--depth', '--selector']);
const SHORT_FLAGS = new Set(['-i', '-c', '-u', '-d', '-s']);
const BAD_SCHEME = /^\s*(file|javascript|data|chrome|chrome-extension|view-source|devtools|ftp):/i;
const SESSION_RE = /^hp-[a-z0-9][a-z0-9._-]{0,62}$/;
// `activate <target> [Enter|Space]`: focus the control and press the key a keyboard user would. Some pages (Play Console's sticky
// Save bar, Material buttons in dialogs) swallow or mis-aim a pointer click while the same control works from the keyboard.
const ACTIVATE_KEYS = new Set(['Enter', 'Space']);

// Positions in the argv that are text TO TYPE (release notes, a store description), not flags/selectors/URLs. Such text may
// legitimately start with "-" or "data:"; it never reaches the CLI's flag parser (see execCommand).
function payloadStart(command) {
  const [verb] = command;
  if (verb === 'fill' || verb === 'type' || verb === 'select') return 2;
  if (verb === 'keyboard') return 2;
  if (verb === 'find') { const i = command.findIndex((a, n) => n >= 3 && (a === 'fill' || a === 'type')); return i > 0 ? i + 1 : Infinity; }
  return Infinity;
}
const payloadArgs = (command) => { const at = payloadStart(command); const idx = new Set(); command.forEach((a, n) => { if (n >= at && !(command[0] === 'find' && a.startsWith('--') && LONG_FLAGS.has(a.split('=')[0]))) idx.add(n); }); return idx; };

// `get cdp-url` returns the live DevTools websocket: whoever holds it drives Chrome directly, past the click gate, read-only mode, the password-read
// guard and upload vetting. Only the read subcommands are available to an agent.
const GET_SUBCOMMANDS = new Set(['text', 'html', 'value', 'attr', 'title', 'url', 'count', 'box', 'styles']);

export function guardBrowser({ session, command }) {
  if (!SESSION_RE.test(session || '')) return 'session must be a hallpass session (hp-...) returned by hallpass_open';
  if (!Array.isArray(command) || !command.length || command.length > 24 || command.some((a) => typeof a !== 'string' || a.length > 4000)) return 'command must be a non-empty array of strings';
  if (!ALLOWED.has(command[0])) return `"${command[0]}" is not available through this tool (allowed: ${[...ALLOWED].join(' ')})`;
  if (command[0] === 'get' && command[1] !== undefined && !GET_SUBCOMMANDS.has(command[1])) return `"get ${command[1].slice(0, 40)}" is not available through this tool (allowed: ${[...GET_SUBCOMMANDS].join(' ')})`;
  if (command[0] === 'activate' && (command.length < 2 || command.length > 3 || (command[2] !== undefined && !ACTIVATE_KEYS.has(command[2])))) return 'usage: activate <@ref|selector> [Enter|Space]';
  const text = payloadArgs(command);
  for (let n = 1; n < command.length; n++) {
    const a = command[n];
    if (text.has(n)) continue;
    if (a.startsWith('--') && !LONG_FLAGS.has(a.split('=')[0])) return `flag ${a.split('=')[0]} is not allowed`;
    if (a === '--new-tab' && command[0] !== 'click' && command[0] !== 'find') return `--new-tab only works on click. To open a page in a new tab use: tab new <url>`;
    if (/^-[A-Za-z]$/.test(a) && !SHORT_FLAGS.has(a)) return `flag ${a} is not allowed`;
    if (BAD_SCHEME.test(a)) return 'only http(s) URLs are allowed';
  }
  return null;
}

// ---- read-only ----
export const readOnly = () => process.env.HALLPASS_READONLY === '1';
const WRITE_VERBS = new Set(['click', 'activate', 'dblclick', 'fill', 'type', 'press', 'keyboard', 'check', 'uncheck', 'select', 'drag', 'dialog', 'upload']);
const FIND_ACTIONS_THAT_WRITE = new Set(['click', 'dblclick', 'fill', 'type', 'check', 'uncheck', 'select', 'hover-click']);
export function writesState(command) {
  if (WRITE_VERBS.has(command[0])) return true;
  if (command[0] === 'find') return command.slice(1).some((a) => FIND_ACTIONS_THAT_WRITE.has(a));
  return false;
}

// ---- gate ----
export const gateMode = () => { const m = (process.env.HALLPASS_GATE || 'risky').toLowerCase(); return ['off', 'risky', 'all'].includes(m) ? m : 'risky'; };
export const RISKY = /\b(submit|apply(?! (filter|filters|changes to view))|publish|release|roll ?out|deploy|promote|delete|remove|erase|destroy|terminate|drop|pay|purchase|buy|checkout|place order|order now|subscribe|upgrade|transfer|invite|revoke|disable|deactivate|send\b[^.\n]{0,40}\bfor (review|approval)|go live)\b/i;
// Labels that contain a risky word but only open an editor or name a field (Play Console: "Create new release", "Release notes").
// The final, outward-facing buttons ("Start rollout", "Publish", "Send for review") still match. Applied to the visible label only.
// Also: opening an existing release ("Manage release 18"), the "Test and release" nav card, and a CI run row whose label is only
// "release" followed by its duration ("release\n4m 23s"). None of these changes anything outward-facing by itself.
const BENIGN = /\b(create new|review|view|edit|manage)\s+releases?\b|\breleases?\s+(notes?|name|dashboard|history|type|summary|details|track)\b|\btest(ing)?\s+and\s+release\b|\breleases?(\s|\\n)+\d+\s*(s|m|h|d|min)\b/gi;
export const isRiskyLabel = (label) => RISKY.test(String(label).replace(BENIGN, ' '));
// Stems matched as SUBSTRINGS in id/class/name/data-testid (catches deleteBtn, btn-remove, publish_release, ...).
export const RISKY_ATTR = /(delet|remov|destroy|erase|terminat|publish|release|rollout|deploy|promote|purchase|checkout|subscribe|upgrade|invite|revoke|deactivat|transfer|submit|pay(?!load)|buy)/i;
// "Allow for 1 hour" answered in Claude Code never covers these: they publish, send, delete or cost money, so each one is asked.
const ALWAYS_ASK = /\b(submit|publish|release|roll ?out|deploy|promote|delete|remove|discard|erase|destroy|terminate|drop|pay|purchase|buy|checkout|place order|order now|subscribe|upgrade|transfer|send|revoke|deactivate|go live)\b/i;
const ALWAYS_ASK_ATTR = /(delet|remov|discard|destroy|erase|terminat|publish|release|rollout|deploy|promote|purchase|checkout|subscribe|upgrade|transfer|submit|send|revoke|deactivat|pay(?!load)|buy)/i;
export const alwaysAsks = (text) => ALWAYS_ASK.test(String(text).replace(BENIGN, ' '));
const CLICKY = new Set(['click', 'activate', 'dblclick', 'check', 'uncheck', 'select', 'drag']);
const FIND_BY_SELECTOR = new Set(['first', 'last', 'nth']);

function clickTarget(command) {
  if (command[0] === 'find') {
    const loc = command[1];
    if (FIND_BY_SELECTOR.has(loc)) { // find first|last|nth <selector> <action>: no label in the command itself
      const sel = loc === 'nth' ? command[3] : command[2];
      const action = loc === 'nth' ? command[4] : command[3];
      return CLICKY.has(action) ? { ref: sel, uncertain: loc !== 'first' } : null; // last/nth: we cannot tell which element, so ask
    }
    const action = command[3];
    if (!CLICKY.has(action)) return null;
    const nameIdx = command.indexOf('--name');
    return { find: [command[2], nameIdx > 0 ? command[nameIdx + 1] : ''].join(' ') };
  }
  if (CLICKY.has(command[0])) return { ref: command[1] };
  if (command[0] === 'press' || command[0] === 'dialog') return { ref: null, keystroke: true }; // can submit/confirm; only gated in "all" mode
  return null;
}

// Returns { label, attrs }: what a person would read on the control, and the id/class/name/testid a developer gave it.
function labelFor(browser, t) {
  if (t.find !== undefined) return { label: t.find.toLowerCase().slice(0, 300), attrs: '' }; // the agent's words, not the page's: no `control`
  if (!t.ref) return { label: '', attrs: '' };
  // one process, several lookups: visible text, accessible name, button value, title, and developer-chosen attributes
  const q = [['get', 'text', t.ref], ['get', 'attr', t.ref, 'aria-label'], ['get', 'attr', t.ref, 'value'], ['get', 'attr', t.ref, 'title'],
    ['get', 'attr', t.ref, 'id'], ['get', 'attr', t.ref, 'class'], ['get', 'attr', t.ref, 'name'], ['get', 'attr', t.ref, 'data-testid'],
    ...(t.ref.startsWith('@') ? [] : [['get', 'count', t.ref]])]; // a selector may match several controls; a ref is one
  const r = browser.run(['batch'], { input: JSON.stringify(q), timeout: 25_000 });
  if (!Array.isArray(r.json)) return { label: '', attrs: '', unreadable: true };
  // Each result is { text } / { value } (plus, in newer agent-browser releases, a long "lifecycle" block): take the field that holds
  // the text itself. Stringifying the whole object would let the bookkeeping push the real label past the length cap.
  const pick = (i) => { const x = r.json[i]?.result; const v = x && typeof x === 'object' ? (x.text ?? x.value ?? x.attr ?? x.count ?? '') : (x ?? ''); return String(v); };
  // Hidden characters go first: they could push a risky word past a length cap, split it ("del|ete") or glue it on ("Cancel|delete").
  const raw = r.json.map((_, i) => pick(i)), all = raw.map((v) => plainText(v)), join = (...is) => is.map((i) => JSON.stringify(all[i] ?? '').toLowerCase()).join(' ').slice(0, 300);
  const seen = (test) => ['', ' '].some((gap) => test([0, 1, 2, 3].map((i) => plainText(raw[i], gap)).join('\n')));
  const riskyText = seen((t) => isRiskyLabel(t.slice(0, 300))), severeText = seen(alwaysAsks);
  const label = join(0, 1, 2, 3), attrs = join(4, 5, 6, 7);
  // None of the eight lookups worked (selector matched nothing, page changed, CLI output not understood): we cannot tell what
  // this click does, so the caller asks the person instead of assuming it is harmless.
  // `control` tells whether this is still the same control later on (without class: hover and focus change it). `names` is
  // everything a person would read on it, or failing that what its developer called it: complete, never shortened.
  const uniq = (is) => [...new Set(is.map((i) => all[i]).filter(Boolean))];
  const read = uniq([0, 1, 2, 3]), named = uniq([4, 5, 6, 7]);
  const names = !read.length ? named : riskyText ? read : [...read, ...named]; // risky only by its developer name: show that too
  return { label, attrs, riskyText, severeText, unreadable: !r.json.slice(0, 8).some((x) => x?.success), several: !t.ref.startsWith('@') && all[8] !== '1', count: t.ref.startsWith('@') ? '1' : all[8], control: JSON.stringify([0, 1, 2, 3, 4, 6, 7].map((i) => all[i])), names: names.join(' / ') };
}

// ---- uploads ----
export const uploadMode = () => { const m = (process.env.HALLPASS_UPLOAD || 'ask').toLowerCase(); return ['off', 'ask', 'allow'].includes(m) ? m : 'ask'; };
// "Allow for 1 hour" grants are signed files on disk (src/grants.mjs), not memory: `hallpass do` is a new process per command.
// Click gate: one origin in one hallpass session. Uploads: one origin (any session). Every use is still audited.
const noteLine = () => { const n = ignoredAccessNote(); return n ? '\n\n' + n : ''; };
const hostOf = (url) => { try { return new URL(url).hostname || ''; } catch { return ''; } };
// null when the page has no real origin: no grant is then offered or honoured, so the person is always asked.
export const gateGrantKey = (session, where) => { const o = parseOrigin(where); return o ? `${session}|${o}` : null; };

// ---- approval in the AI client instead of the native dialog (see approvals.mjs) ----
const fingerprint = (...parts) => crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const pageUrl = (b) => (b.run(['get', 'url'], { json: false, timeout: 15_000 }).stdout || '').trim();
const CHANGED = 'Not run: the page, the control or the files are no longer what the user approved, so the approval was dropped. This is NOT a refusal. Take a new snapshot, check that the action is still right, and request it again; the user will be asked again. If the same thing happens a second time, stop and tell the user: this page keeps changing.';
const pausedText = (p) => {
  const { covers, ...once } = p;
  const call = `call the tool hallpass_approve with exactly these arguments (load it first if it is not loaded). That call is what asks the user; the action runs if they allow it.\n${JSON.stringify(once)}`;
  // The client's own prompt has only Allow and Deny, so the choice of an hour has to be offered in chat first.
  const step = !covers ? `NEXT STEP: ${call}` : `This can also be allowed for 1 hour ("covers" below says what that includes). Unless the user already chose in this conversation, FIRST ask them in chat: "Allow just once, or for 1 hour?", saying what the hour includes, and wait for the answer. This question approves nothing; the prompt that follows does.\nIf once: ${call}\nIf for 1 hour: call hallpass_approve_hour instead, with exactly:\n${JSON.stringify(p)}`;
  return `PAUSED, not done yet. ${step}\nDo not run another browser command in this session first: it cancels this request. If the user declines, do not retry: ask them what you should do instead.`;
};
const MAX_ACTION_TEXT = 300, MAX_UPLOAD_TEXT = 1500, MAX_SITE_TEXT = 200; // an upload names every file, so it needs more room
// A grant given through Claude Code rests on the app's word, so it counts only while approving there is still switched on.
const clientGrant = (kind, scope) => getApprovals().via === 'client' && siteGrantValid(kind, scope);

// The whole command in words, or null when some part of it cannot be put plainly (the native dialog is used then).
function describeAction(command, names) {
  if (!names) return null;
  const at = command[0] === 'find' ? 3 : 1; // only "find first <selector> <verb> ..." gets here
  const verb = command[0] === 'find' ? command[3] : command[0], rest = command.slice(at + 1);
  if (verb === 'drag') return null; // its destination has not been read
  if (verb === 'select') {
    const value = plainText(rest.join(', ')).replace(/["']/g, '');
    return value && value.length <= 80 ? `select option "${value}" in: ${names}` : null;
  }
  let how = '';
  for (const a of rest) {
    if (a === '--new-tab') how += ' (in a new tab)';
    else if (verb === 'activate' && ACTIVATE_KEYS.has(a)) how += ` (with the ${a} key)`;
    else return null;
  }
  return `${verb}${how}: ${names}`;
}

// Hands the action to the client when that is possible AND the prompt can say plainly what would happen.
// { paused } when it did; otherwise { why } the native dialog is used instead, which goes into the audit log.
function pauseForClient(defer, { session, command, action, url, print, covers, max = MAX_ACTION_TEXT }) {
  if (!defer) return {};
  const text = plainText(action), site = safeUrl(url);
  if (!text) return { why: 'cannot-describe' };
  if (!parseOrigin(site)) return { why: 'no-address' };
  if (text.length > max || site.length > MAX_SITE_TEXT) return { why: 'text-too-long' };
  // The query is left out because it can hold tokens, but the person should know that the address says more (which app, which account).
  const more = /[?#]./.test(url) ? ' (the address continues with ? or #, not shown)' : '';
  const p = defer({ session, command, action: text, site: site + more, fingerprint: print, covers });
  return p ? { paused: pausedText(p) } : { why: 'cannot-describe' };
}

// Returns { error }, { paused } or { command } with every file replaced by its vetted, symlink-resolved absolute path.
function authorizeUpload(b, session, command, { approver, defer, approved, elsewhere, tip, noClient }) {
  if (uploadMode() === 'off') return { error: 'Uploads are disabled on this hallpass server (HALLPASS_UPLOAD=off). Ask the user to upload the file themselves.' };
  if (!command[1] || command[1].startsWith('-')) return { error: 'usage: upload <selector> <file> [file...]' };
  const v = vetUploads(command.slice(2));
  if (v.error) { audit('upload', { session, decision: 'rejected', reason: v.error.slice(0, 120) }); return { error: 'Upload refused: ' + v.error }; }
  const url = pageUrl(b), where = safeUrl(url);
  const realOrigin = parseOrigin(where), origin = realOrigin || where; // a grant needs a real origin
  const canGrant = !!realOrigin;
  const names = v.files.map((f) => path.basename(f.path)).join(', ').slice(0, 200);
  // Which file input it is, so that the page cannot swap it for another while the person decides.
  const input = defer || approved ? labelFor(b, { ref: command[1] }) : null;
  const print = fingerprint('upload', url, command[1], input?.control ?? null, input?.count ?? null, v.files.map((f) => { const s = fs.statSync(f.path); return [f.path, s.size, s.mtimeMs, s.ctimeMs]; }));
  const ready = { command: ['upload', command[1], ...v.files.map((f) => f.path)] };
  if (approved) {
    const same = !input.unreadable && approved.fingerprint === print;
    const hour = same && approved.hour === true && canGrant;
    audit('upload', { session, files: names, url: where, decision: same ? (hour ? 'allowed-client-hour' : 'allowed-client') : 'refused-changed' });
    if (hour) writeSiteGrant('uploadclient', origin);
    return same ? ready : { error: CHANGED };
  }
  const granted = siteGrantValid('upload', origin) || (canGrant && clientGrant('uploadclient', origin));
  if (uploadMode() === 'ask' && !granted && bypasses('upload', { url: where })) {
    auditBypass('upload', { session, files: names, url: where }); // waived by `hallpass access`; the files were vetted above
  } else if (uploadMode() === 'ask' && !granted) {
    // No such input: nothing to approve anywhere, so the agent looks again.
    if (input?.unreadable) {
      audit('upload', { session, files: names, url: where, decision: 'not-asked' });
      return { error: 'Not run, and the user was not asked: hallpass could not read a file input with that selector (it usually matches nothing). Take a new snapshot or use another selector. If that fails the same way, stop and tell the user.' };
    }
    // The browser fills the first match, and a page may offer no way to single one out: ask, and say that this is what happens.
    const which = input?.several ? ` (into the first of ${Number(input.count) > 1 ? input.count + ' ' : ''}matching file inputs)` : '';
    const list = describeFiles(v.files);
    const each = v.files.map((f) => describeFiles([f]).trim()).join(', '); // all of them: the list above stops at eight
    const covers = canGrant ? `for 1 hour, file uploads to ${origin} (any login on that site) run without asking` : undefined;
    const client = pauseForClient(defer, { session, command, url, print, covers, max: MAX_UPLOAD_TEXT, action: `upload ${v.files.length} file${v.files.length > 1 ? 's' : ''}: ${each}${which}` });
    if (client.paused) { audit('upload', { session, files: names, url: where, decision: 'asked-client' }); return { paused: client.paused }; }
    const why = client.why || noClient;
    if (elsewhere) { audit('upload', { session, files: names, url: where, decision: 'not-asked' }); return { error: elsewhere }; }
    resetOutcome();
    const choice = approver({
      title: 'Hallpass: confirm file upload',
      message: `Your AI tool wants to upload ${v.files.length} file${v.files.length > 1 ? 's' : ''} to:\n\n    ${where || 'the current page'}\n\n${list}\n\nApprove only if you asked for this. ${canGrant ? `
"Allow for 1 hour" skips this question for uploads to ${origin} until then.` : ''}${noteLine()}${tip ? '\n\n' + tip : ''}`,
      buttons: [{ id: 'deny', label: 'Deny' }, ...(canGrant ? [{ id: 'hour', label: 'Allow for 1 hour' }] : []), { id: 'once', label: 'Allow once' }],
      timeoutSec: approvalTimeoutSec(),
    });
    audit('upload', { session, files: names, url: where, decision: choice || lastOutcome()?.reason || 'deny', ...(why ? { why } : {}) });
    if (choice === 'hour' && canGrant) writeSiteGrant('upload', origin);
    else if (choice !== 'once') return { error: `Blocked: ${explainNoApproval('upload', hostOf(where))} Tell the user which file you wanted to upload and where.` };
  } else audit('upload', { session, files: names, url: where, decision: 'allowed' });
  return ready;
}

// Text to type that starts with "-" must not go through the CLI's own flag parser ("--json" or "--headed" would be eaten as
// options). JSON over stdin (agent-browser `batch`) carries it literally.
const stripLifecycle = (r) => { if (!r || typeof r !== 'object' || Array.isArray(r) || !('lifecycle' in r)) return r; const { lifecycle, ...rest } = r; return rest; };
function execCommand(b, command) {
  const at = payloadStart(command);
  if (command.slice(at).some((a) => a.startsWith('-')) && ['fill', 'type', 'keyboard', 'select', 'find'].includes(command[0])) {
    const r = b.batch([command]);
    const one = r.results[0];
    return { ok: r.ok, stdout: one?.success ? JSON.stringify(stripLifecycle(one.result) ?? 'ok') : '', stderr: one?.success ? '' : String(one?.error || r.error || 'command failed') };
  }
  return b.text(command);
}

const RETRY_COVERED = new Set(['click', 'dblclick', 'check', 'uncheck']);

// One command, with the two recoveries a pointer-driven page needs. The gate has already approved this exact action, so both
// recoveries repeat it rather than doing anything new.
//   activate   -> focus + keypress (a keyboard "click")
//   click etc. -> "covered by <sticky footer>": scroll the target into view once and retry
function runAction(b, command) {
  if (command[0] === 'activate') {
    const f = execCommand(b, ['focus', command[1]]);
    return f.ok ? execCommand(b, ['press', command[2] || 'Enter']) : f;
  }
  let r = execCommand(b, command);
  if (!r.ok && RETRY_COVERED.has(command[0]) && /is covered by/i.test(`${r.stdout}\n${r.stderr}`)) {
    if (execCommand(b, ['scrollintoview', command[1]]).ok) r = execCommand(b, command);
  }
  return r;
}

const browserFor = (session) => new Browser({ session, profile: path.join(profilesDir(), session.slice(3)), redactor: new Redactor(), allowedDomains: lockedDomains(session.slice(3)) });

/**
 * Returns { isError, text }. `approver` is injectable for tests only.
 *   defer(action)  offers the action to the AI client's own prompt; returns what hallpass_approve must be called with
 *   approved       an action the person approved there: it runs only if it still has the same fingerprint
 *   elsewhere      text returned instead of opening a dialog, when the person chose to be asked through another route
 *   tip            a line for the person at the end of the dialog
 *   noClient       why the client cannot be asked although the person chose it (for the audit log)
 */
export function runBrowser({ session, command }, { approver = ask, defer = null, approved = null, elsewhere = null, tip = null, noClient = null } = {}) {
  const bad = guardBrowser({ session, command });
  if (bad) return { isError: true, text: bad };
  if (readOnly() && writesState(command)) {
    audit('browser', { session, verb: command[0], decision: 'blocked-readonly' });
    return { isError: true, text: `This hallpass server is read-only (HALLPASS_READONLY=1), so "${command[0]}" is not permitted. You can still snapshot, read, scroll and navigate.` };
  }
  const b = browserFor(session);

  // Never read a password back out of the page: whatever hallpass (or the user) typed there would come back in the clear.
  if (command[0] === 'get' && command[1] === 'value' && command[2]) {
    const t = b.run(['get', 'attr', command[2], 'type'], { timeout: 15_000 });
    if (String(t.json?.data?.value ?? '').trim().toLowerCase() === 'password') { // the attribute's value only: the JSON also carries the page URL, which may contain the word
      audit('browser', { session, verb: 'get value', decision: 'blocked-password-field' });
      return { isError: true, text: 'Reading the value of a password field is not permitted. (Snapshots show it masked.)' };
    }
  }

  const mode = gateMode();
  const target = mode === 'off' ? null : clickTarget(command);
  let confirmed = false;
  if (target) {
    const { label, attrs, riskyText, severeText, unreadable, control, names, several } = labelFor(b, target);
    // "all" gates every click-like action and keystroke-submits; otherwise: risky words in what the person sees, risky stems
    // in what the developer named it, or a target we cannot identify (find last/nth) which we ask about rather than guess.
    const risky = mode === 'all' || target.uncertain === true || unreadable === true || riskyText === true || isRiskyLabel(label) || RISKY_ATTR.test(attrs);
    if (risky) {
      const url = pageUrl(b), where = safeUrl(url);
      const clean = (s) => s.replace(/\s+/g, ' ').replace(/["{}\[\]\\]/g, '').replace(/\bresult\b|\btext\b/g, '').trim().slice(0, 90);
      const shown = clean(label) || clean(attrs) || '(unlabelled control)';
      // Only a control we could read and name can be described in the client's prompt and recognised again afterwards.
      const action = control === undefined || unreadable || several || target.uncertain === true ? null : describeAction(command, names);
      const print = fingerprint('gate', command, url, control ?? null);
      const grantKey = gateGrantKey(session, where);
      // Only a control we could read, and that does not publish, send, delete or pay, can be covered by an hour given in Claude Code.
      const hourOk = !!grantKey && !!action && severeText !== true && !alwaysAsks(label) && !alwaysAsks(action) && !ALWAYS_ASK_ATTR.test(attrs || '');
      if (approved) {
        const same = !!action && approved.fingerprint === print;
        const hour = same && approved.hour === true && hourOk;
        audit('gate', { session, verb: command[0], label: shown, url: where, decision: same ? (hour ? 'allowed-client-hour' : 'allowed-client') : 'refused-changed' });
        if (!same) return { isError: true, text: CHANGED };
        if (hour) writeSiteGrant('gateclient', grantKey);
        confirmed = true;
      } else if (bypasses('gate', { url: where })) {
        // The person waived this dialog for this site (or everywhere) with `hallpass access trusted|full`. Still audited.
        auditBypass('gate', { session, verb: command[0], label: shown, url: where });
      } else if (siteGrantValid('gate', grantKey)) {
        audit('gate', { session, verb: command[0], label: shown, url: where, decision: 'allowed-grant' }); // inside a 1-hour grant
      } else if (hourOk && clientGrant('gateclient', grantKey)) {
        audit('gate', { session, verb: command[0], label: shown, url: where, decision: 'allowed-grant-client' });
      } else {
        const covers = hourOk ? `for 1 hour, risky clicks on ${parseOrigin(where)} in this login run without asking; publish, submit, send, delete, remove, pay and the like still ask every time` : undefined;
        const client = action ? pauseForClient(defer, { session, command, url, print, action, covers }) : { why: defer ? 'cannot-describe' : undefined };
        if (client.paused) {
          audit('gate', { session, verb: command[0], label: shown, url: where, decision: 'asked-client' });
          return { isError: false, text: client.paused };
        }
        const why = client.why || noClient;
        // A control that cannot be read cannot be approved anywhere in a meaningful way (usually an old ref): the agent looks again.
        if (defer && unreadable === true) {
          audit('gate', { session, verb: command[0], label: shown, url: where, decision: 'not-asked' });
          return { isError: true, text: 'Not run, and the user was not asked: hallpass could not read that control (usually an old ref, or a selector that matches nothing). Run ["snapshot","-i"] and use the control\'s ref from it. If that fails the same way, stop and tell the user.' };
        }
        // The person may be away from this computer, so do not open a dialog there when naming the control another way would do.
        if (defer && (several || (command[0] === 'find' && (control === undefined || target.uncertain)))) {
          audit('gate', { session, verb: command[0], label: shown, url: where, decision: 'not-asked' });
          return { isError: true, text: 'Not run, and the user was not asked: this command does not say exactly which control it means (a "find", or a selector matching several), so the user could not be shown it. Run ["snapshot","-i"], then use the control\'s own ref, e.g. ["click","@e3"].' };
        }
        if (elsewhere) {
          audit('gate', { session, verb: command[0], label: shown, url: where, decision: 'not-asked' });
          return { isError: true, text: elsewhere };
        }
        resetOutcome();
        const canGrant = !!grantKey;
        const choice = approver({
          title: 'Hallpass: confirm action',
          message: `Your AI tool wants to ${command[0]}:\n\n    ${shown}\n\non ${where || 'the current page'}\n\n${mode === 'all' ? 'Every click and keystroke action is gated.' : 'This looks irreversible or outward-facing (publish, delete, pay, submit, ...).'}\nApprove only if this is exactly what you asked for.${canGrant ? '\n"Allow for 1 hour" skips this question for every risky click on this site in this session until then.' : ''}${noteLine()}${tip ? '\n\n' + tip : ''}`,
          buttons: [{ id: 'deny', label: 'Deny' }, ...(canGrant ? [{ id: 'hour', label: 'Allow for 1 hour' }] : []), { id: 'once', label: 'Allow this action' }],
          timeoutSec: approvalTimeoutSec(),
        });
        const ok = choice === 'once' || (choice === 'hour' && canGrant); // never trust an 'hour' answer when no grant was offered
        audit('gate', { session, verb: command[0], label: shown, url: where, decision: ok ? (choice === 'hour' ? 'allowed-hour' : 'allowed') : (lastOutcome()?.reason === 'denied' || !lastOutcome() ? 'denied' : lastOutcome().reason), ...(why ? { why } : {}) });
        if (choice === 'hour' && canGrant) writeSiteGrant('gate', grantKey);
        if (!ok) return { isError: true, text: `Blocked: ${explainNoApproval('action', hostOf(where))}` };
      }
    }
  }

  // Approved, but this time nothing risky was found: the control was replaced by something else. That is not what was approved.
  if (approved && !confirmed && command[0] !== 'upload') {
    audit('gate', { session, verb: command[0], decision: 'refused-changed' });
    return { isError: true, text: CHANGED };
  }

  let toRun = command, shot = null;
  if (command[0] === 'upload') {
    const u = authorizeUpload(b, session, command, { approver, defer, approved, elsewhere, tip, noClient });
    if (u.error) return { isError: true, text: u.error };
    if (u.paused) return { isError: false, text: u.paused };
    toRun = u.command;
  } else if (command[0] === 'screenshot') {
    ({ command: toRun, file: shot } = screenshotCommand(command));
  }
  if (writesState(command)) audit('browser', { session, verb: command[0], decision: 'allowed' });
  const r = runAction(b, toRun);
  let body = [r.stdout, r.stderr, r.error].filter(Boolean).join('\n').trim() || (r.ok ? 'ok' : 'command failed');
  if (body.length > 40_000) body = body.slice(0, 40_000) + '\n[truncated]';
  if (shot && r.ok) body += `\nSaved to ${shot}`;
  return { isError: !r.ok, text: body };
}
