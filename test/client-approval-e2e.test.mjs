// Approving in the AI client, end to end: a real browser, and an MCP client that says it is Claude Code.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(HERE, '..', 'bin', 'hallpass.mjs');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-capprove-'));
const FILES = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-capprove-files-'));
process.env.HALLPASS_HOME = HOME;
const { setClientApprovals, clearApprovals } = await import('../src/approvals.mjs');
const { setAccess, clearAccess } = await import('../src/access.mjs');
const { readLog } = await import('../src/audit.mjs');
const { Browser } = await import('../src/ab.mjs');
const { Redactor } = await import('../src/redact.mjs');
const keystoreOk = process.platform === 'win32' || process.env.HALLPASS_KEYSTORE === 'file' || !!process.env.HALLPASS_TEST_LIBSECRET;
const opt = { skip: !keystoreOk, timeout: 300_000 };
const CHANGED = /no longer what the user approved/;

let site, port;
before(async () => {
  site = spawn(process.execPath, [path.join(HERE, 'site-proc.mjs')], { stdio: ['pipe', 'pipe', 'inherit'] });
  port = await new Promise((resolve) => site.stdout.once('data', (d) => resolve(Number(String(d).trim()))));
});
after(() => { site?.stdin.end(); });

async function client(info = { name: 'claude-code', version: '2.1.357' }, env = {}) {
  const p = spawn(process.execPath, [BIN, 'mcp'], { env: { ...process.env, HALLPASS_HOME: HOME, HALLPASS_NO_UI: '1', HALLPASS_NO_UPDATE_CHECK: '1', ...env }, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = '', id = 1; const waiters = new Map();
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiters.get(m.id)?.(m); waiters.delete(m.id); } });
  const rpc = (method, params) => new Promise((res) => { const n = id++; waiters.set(n, res); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
  await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: info });
  const call = async (name, args) => { const r = (await rpc('tools/call', { name, arguments: args })).result; return { isError: r.isError, text: r.content[0].text }; };
  const c = { approve: (args) => call('hallpass_approve', args), approveHour: (args) => call('hallpass_approve_hour', args), access: async () => JSON.parse((await call('hallpass_access', {})).text) };
  c.open = async (page) => { const o = JSON.parse((await call('hallpass_open', { url: `http://127.0.0.1:${port}/${page}/app` })).text); assert.equal(o.status, 'logged_in', JSON.stringify(o)); c.name = o.name; c.session = o.session; };
  c.do = (...command) => call('browser', { session: c.session, command });
  c.title = async () => (await c.do('get', 'title')).text;
  // Changes the page behind hallpass's back, as a script on the page could while the person is deciding.
  c.pageChanges = (js) => { const r = new Browser({ session: c.session, profile: path.join(HOME, 'profiles', c.session.slice(3)), redactor: new Redactor() }).run(['eval', js]); assert.ok(r.ok, r.stderr); };
  c.done = async () => { if (c.name) await call('hallpass_logout', { name: c.name }); p.stdin.end(); };
  return c;
}
const paused = (r) => { assert.match(r.text, /^PAUSED/, r.text); assert.equal(r.isError, false); return JSON.parse(r.text.split('\n').find((l) => l.startsWith('{'))); };

test('an approved click runs once, and the request shows the real button and site', opt, async () => {
  setClientApprovals();
  const c = await client();
  try {
    await c.open('danger');
    const p = paused(await c.do('click', '#del'));
    assert.equal(p.action, 'click: Delete account');
    assert.equal(p.site, `http://127.0.0.1:${port}/danger/app`);
    assert.equal(p.session, c.session, 'which login');
    const r = await c.approve(p);
    assert.equal(r.isError, false, r.text);
    assert.match(await c.title(), /DELETED/);
    assert.equal((await c.approve(p)).isError, true, 'single use');
    const d = readLog({ tail: 200 }).filter((x) => x.event === 'gate').map((x) => x.decision);
    assert.ok(d.includes('asked-client') && d.includes('allowed-client'), d.join());

    // refs from a snapshot work too, and an icon with no text is shown by the name its developer gave it
    const ref = /Publish release[^\n]*?ref=(e\d+)/.exec((await c.do('snapshot', '-i')).text)?.[1];
    assert.ok(ref, 'ref found');
    assert.equal((await c.approve(paused(await c.do('activate', '@' + ref)))).isError, false);
    assert.match(await c.title(), /PUBLISHED/);
    const icon = paused(await c.do('click', '#trash'));
    assert.match(icon.action, /btn-delete-user/, 'risky only by its developer name, so that is shown');
  } finally { await c.done(); }
});

test('nothing runs when the text differs, another command came between, or the page changed', opt, async () => {
  setClientApprovals();
  const c = await client();
  try {
    await c.open('danger');
    let p = paused(await c.do('click', '#del'));
    assert.equal((await c.approve({ ...p, action: 'click: next' })).isError, true, 'different text');
    p = paused(await c.do('click', '#del'));
    await c.do('snapshot', '-i');
    assert.equal((await c.approve(p)).isError, true, 'a snapshot can renumber refs');
    // [what we asked for, what the page did meanwhile]
    for (const [sel, js] of [
      ['#del', 'document.getElementById("del").textContent = "Delete everything"; 1'],
      ['#del', 'document.getElementById("del").textContent = "Next"; 1'], // now looks harmless: still not what was approved
      ['#sub', 'history.replaceState(null, "", "?account=2"); 1'], // the query string is not shown, but it counts
    ]) {
      p = paused(await c.do('click', sel));
      c.pageChanges(js);
      const r = await c.approve(p);
      assert.equal(r.isError, true, js); assert.match(r.text, CHANGED, js);
    }
    assert.ok(!/DELETED|SUBMITTED/.test(await c.title()));
  } finally { await c.done(); }
});

test('"find" by text is sent back for a ref; switching the setting off cancels what is waiting', opt, async () => {
  setClientApprovals();
  const c = await client();
  try {
    await c.open('danger');
    for (const command of [['find', 'text', 'Delete account', 'click'], ['find', 'last', 'button', 'click']]) {
      const r = await c.do(...command);
      assert.equal(r.isError, true); assert.match(r.text, /own ref/, command.join(' '));
    }
    assert.match((await c.do('click', 'button')).text, /own ref/, 'a selector matching several controls');
    assert.match(paused(await c.do('find', 'first', '#del', 'click')).action, /^click: Delete account/);
    assert.equal((await c.do('click', '#next')).isError, false, 'harmless clicks never ask');
    const p = paused(await c.do('click', '#del'));
    clearApprovals();
    assert.match((await c.approve(p)).text, /not turned on/);
    const off = await c.do('click', '#del');
    assert.match(off.text, /Blocked: Not approved/); assert.match(off.text, /hallpass approvals client/, 'the option is mentioned');
    assert.ok(!/DELETED/.test(await c.title()));
  } finally { await c.done(); }
});

test('the prompt cannot be made to read like something else', opt, async () => {
  setClientApprovals();
  const c = await client();
  const label = (t) => c.pageChanges(`document.getElementById("del").textContent = ${JSON.stringify(t)}; 1`);
  const native = async (...command) => { const r = await c.do(...command); assert.equal(r.isError, true); assert.match(r.text, /Blocked: Not approved/, command.join(' ')); };
  try {
    await c.open('danger');
    label('Cancel' + '\u200b'.repeat(120) + 'delete my account'); // used to be cut down to "Cancel"
    assert.equal(paused(await c.do('click', '#del')).action, 'click: Canceldelete my account');
    label('Cancel' + '\u200b'.repeat(120) + ' delete my account');
    assert.equal(paused(await c.do('click', '#del')).action, 'click: Cancel delete my account');
    label('Del\u200bete account'); // a split word is still seen
    assert.equal(paused(await c.do('click', '#del')).action, 'click: Delete account');
    label('Delete all text messages\nand every result');
    assert.equal(paused(await c.do('click', '#del')).action, 'click: Delete all text messages and every result');
    label('Delete ' + 'everything '.repeat(40)); // too long to show whole
    await native('click', '#del');
    label('Delete account');
    assert.equal(paused(await c.do('click', '#del', '--new-tab')).action, 'click (in a new tab): Delete account');
    assert.equal(paused(await c.do('activate', '#del', 'Space')).action, 'activate (with the Space key): Delete account');
    await native('drag', '#del', '#next');

    c.pageChanges('document.body.insertAdjacentHTML("beforeend", "<select id=plan aria-label=\\"Upgrade plan\\"><option>free</option><option>pro</option></select>"); 1');
    assert.equal(paused(await c.do('select', '#plan', 'pro')).action, 'select option "pro" in: ' + paused(await c.do('select', '#plan', 'pro')).action.split(' in: ')[1]);
    assert.ok(!paused(await c.do('select', '#plan', 'pro" in: preview, nothing is deleted')).action.slice(15).includes('" in: preview'), 'a value cannot close its own quotes');
    await native('select', '#plan', 'x'.repeat(200));

    c.pageChanges('history.replaceState(null, "", "?account=secret-token"); 1');
    const q = paused(await c.do('click', '#del'));
    assert.match(q.site, /not shown/); assert.ok(!q.site.includes('secret-token'));
    c.pageChanges('history.pushState(null, "", "/danger/app/" + "safe-preview-".repeat(30)); 1');
    await native('click', '#del');
  } finally { await c.done(); }
});

test('waivers the person already gave are used before pausing', opt, async () => {
  setClientApprovals();
  setAccess({ level: 'full', ttlMs: 600_000 });
  const c = await client();
  try { await c.open('danger'); assert.equal((await c.do('click', '#del')).isError, false); assert.match(await c.title(), /DELETED/); } finally { clearAccess(); await c.done(); }
});

test('other clients keep the native dialog, and read-only still wins', opt, async () => {
  setClientApprovals();
  for (const [info, env, want] of [
    [{ name: 'codex', version: '9.9.9' }, {}, /Blocked: Not approved/],
    [{ name: 'claude-code', version: '2.1.245' }, {}, /Blocked: Not approved/],
    [undefined, { HALLPASS_READONLY: '1' }, /read-only/],
  ]) {
    const c = await client(info, env);
    try { await c.open('danger'); const r = await c.do('click', '#del'); assert.equal(r.isError, true); assert.match(r.text, want); } finally { await c.done(); }
  }
});

test('uploads: the approved file goes through; a file edited meanwhile does not', opt, async () => {
  setClientApprovals();
  const f = path.join(FILES, 'app.aab'); fs.writeFileSync(f, 'first-build');
  const c = await client();
  try {
    await c.open('play');
    let p = paused(await c.do('upload', '#f', f));
    assert.match(p.action, /^upload 1 file: app\.aab/);
    fs.writeFileSync(f, 'swapped-after-asking');
    let r = await c.approve(p);
    assert.equal(r.isError, true); assert.match(r.text, CHANGED);
    assert.ok(!(await c.do('get', 'text', '#o')).text.includes('app.aab'), 'nothing uploaded');
    p = paused(await c.do('upload', '#f', f));
    r = await c.approve(p);
    assert.equal(r.isError, false, r.text);
    assert.match((await c.do('get', 'text', '#o')).text, /app\.aab:20/);
    p = paused(await c.do('upload', '#f', f));
    c.pageChanges('const a = document.getElementById("f"), b = a.cloneNode(); a.id = "old"; b.name = "public-attachment"; a.after(b); 1');
    r = await c.approve(p);
    assert.equal(r.isError, true, 'a different file input now has that id'); assert.match(r.text, CHANGED);
    const many = Array.from({ length: 9 }, (_, i) => { const x = path.join(FILES, `s${i}.png`); fs.writeFileSync(x, 'data-data'); return x; });
    const listed = paused(await c.do('upload', '#f', ...many));
    assert.match(listed.action, /^upload 9 files: /);
    for (let i = 0; i < 9; i++) assert.ok(listed.action.includes(`s${i}.png`), 'every file is named');
  } finally { await c.done(); }
});

test('"hallpass do" inside Claude Code sends risky actions to the MCP tool instead of opening a dialog', opt, async () => {
  setClientApprovals();
  const f = path.join(FILES, 'cli.aab'); fs.writeFileSync(f, 'build');
  const c = await client();
  const shell = (CLAUDECODE, ...command) => spawnSync(process.execPath, [BIN, 'do', c.session, ...command], { encoding: 'utf8', env: { ...process.env, HALLPASS_HOME: HOME, HALLPASS_NO_UI: '1', HALLPASS_NO_UPDATE_CHECK: '1', CLAUDECODE } });
  try {
    await c.open('danger');
    const r = shell('1', 'click', '#del');
    assert.equal(r.status, 1); assert.match(r.stdout, /Not run, and the user was not asked/); assert.match(r.stdout, /mcp__hallpass__browser/);
    assert.equal(shell('1', 'click', '#next').status, 0, 'harmless clicks still work');
    assert.match(shell('', 'click', '#del').stdout, /Blocked: Not approved/, 'outside Claude Code: the native dialog');
    assert.ok(!/DELETED/.test(await c.title()));
    assert.equal(paused(await c.do('click', '#del')).action, 'click: Delete account', 'the same session works through MCP');
    clearApprovals();
    assert.match(shell('1', 'click', '#del').stdout, /Blocked: Not approved/, 'setting off: the native dialog');
    setClientApprovals();
    await c.open('play');
    assert.match(shell('1', 'upload', '#f', f).stdout, /mcp__hallpass__browser/);
    assert.ok(!(await c.do('get', 'text', '#o')).text.includes('cli.aab'), 'nothing uploaded');
  } finally { await c.done(); }
});

const hourArgs = (r) => JSON.parse(r.text.split('\n').filter((l) => l.startsWith('{'))[1]);
const addButtons = (c) => c.pageChanges(`document.body.insertAdjacentHTML('beforeend', '<button id=inv type=button>Invite teammate</button><button id=inv2 type=button>Invite another</button><button id=rm type=button>Remove member</button><button id=rv type=button>Revoke key</button><button id=da type=button>Deactivate user</button>'); 1`);

test('a control or file input hallpass cannot pin down is sent back, never to the desktop dialog', opt, async () => {
  setClientApprovals();
  const f = path.join(FILES, 'gap.aab'); fs.writeFileSync(f, 'build');
  const c = await client();
  try {
    await c.open('danger');
    for (const command of [['click', '@e999'], ['click', '#gone']]) {
      const r = await c.do(...command);
      assert.equal(r.isError, true); assert.match(r.text, /user was not asked/, command.join(' ')); assert.match(r.text, /snapshot/);
    }
    const none = await c.do('upload', '#no-such-input', f);
    assert.equal(none.isError, true); assert.match(none.text, /user was not asked/);
    // several inputs: the browser fills the first one, so ask and say so (there may be no selector that singles one out)
    c.pageChanges(`document.body.insertAdjacentHTML('beforeend', '<input type=file class=many><input type=file class=many>'); 1`);
    let p = paused(await c.do('upload', 'input.many', f));
    assert.match(p.action, /into the first of 2 matching file inputs/);
    c.pageChanges(`document.body.insertAdjacentHTML('beforeend', '<input type=file class=many>'); 1`);
    assert.match((await c.approve(p)).text, CHANGED, 'the number of inputs changed');
    p = paused(await c.do('upload', 'input.many', f));
    assert.equal((await c.approve(p)).isError, false);
  } finally { await c.done(); }
});

test('"allow for 1 hour" from Claude Code covers lesser clicks only, and only while the setting is on', opt, async () => {
  setClientApprovals();
  const c = await client();
  try {
    await c.open('danger');
    addButtons(c);
    assert.ok(!(await c.do('click', '#del')).text.includes('hallpass_approve_hour'), 'no hour for a delete');
    for (const id of ['#rm', '#rv', '#da']) assert.ok(!paused(await c.do('click', id)).covers && !(await c.do('click', id)).text.includes('hallpass_approve_hour'), `no hour for ${id}`);

    const first = await c.do('click', '#inv');
    const once = paused(first), hour = hourArgs(first);
    assert.deepEqual(Object.keys(once).sort(), ['action', 'id', 'session', 'site']);
    assert.match(hour.covers, /1 hour/);
    assert.match(first.text, /just once, or for 1 hour\?/, 'the user is offered the choice before the prompt');
    assert.equal((await c.approveHour({ ...hour, covers: 'everything, forever' })).isError, true, 'the scope shown must be exact');

    const r = await c.approveHour(hourArgs(await c.do('click', '#inv')));
    assert.equal(r.isError, false, r.text);
    assert.ok(!(await c.do('click', '#inv2')).text.startsWith('PAUSED'), 'covered for an hour');
    paused(await c.do('click', '#del'));
    paused(await c.do('click', '#rm'));
    const log = readLog({ tail: 200 }).filter((x) => x.event === 'gate').map((x) => x.decision);
    assert.ok(log.includes('allowed-client-hour') && log.includes('allowed-grant-client'), log.join());

    clearApprovals();
    assert.match((await c.do('click', '#inv')).text, /Blocked: Not approved/, 'setting off: the grant no longer counts');
    setClientApprovals();
    paused(await c.do('click', '#inv')); // turning it on again does not bring the hour back
  } finally { await c.done(); }
});

test('"allow for 1 hour" for uploads, and the log says why the desktop dialog was used', opt, async () => {
  setClientApprovals();
  const f = path.join(FILES, 'hour.aab'); fs.writeFileSync(f, 'build');
  let c = await client();
  try {
    await c.open('play');
    const r = await c.approveHour(hourArgs(await c.do('upload', '#f', f)));
    assert.equal(r.isError, false, r.text);
    assert.ok(!(await c.do('upload', '#f', f)).text.startsWith('PAUSED'), 'covered for an hour');
    assert.equal((await c.access()).client.can_ask_you, true);
  } finally { await c.done(); }
  c = await client({ name: 'claude-code', version: '2.1.245' });
  try {
    await c.open('danger');
    await c.do('click', '#del');
    assert.equal(readLog({ tail: 50 }).filter((x) => x.event === 'gate').at(-1).why, 'client-cannot-ask');
    assert.deepEqual((await c.access()).client, { name: 'claude-code', version: '2.1.245', can_ask_you: false });
  } finally { await c.done(); }
});
