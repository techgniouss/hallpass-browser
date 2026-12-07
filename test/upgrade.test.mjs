// Guards added while reviewing the agent-browser 0.45 upgrade (see CHANGELOG 1.9.0).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { guardBrowser } = await import('../src/act.mjs');
const { fillErrorDetail } = await import('../src/login.mjs');
const { cleanEnv, failureOf, olderThanTested, MIN_AGENT_BROWSER, TESTED_AGENT_BROWSER } = await import('../src/ab.mjs');

test('get: only read subcommands reach agent-browser; `get cdp-url` (the live DevTools socket) never does', () => {
  const g = (...command) => guardBrowser({ session: 'hp-site-x.com', command });
  for (const sub of ['text', 'html', 'value', 'attr', 'title', 'url', 'count', 'box', 'styles']) assert.equal(g('get', sub, '#a', 'x'), null, sub);
  for (const sub of ['cdp-url', 'cookies', 'totp', 'anything']) assert.notEqual(g('get', sub), null, sub);
});

test('HALLPASS_BROWSER cannot name an arbitrary executable', async () => {
  const { systemBrowser } = await import('../src/ab.mjs');
  const before = process.env.HALLPASS_BROWSER;
  try {
    process.env.HALLPASS_BROWSER = process.execPath; // any real executable that is not Chrome or Edge
    assert.notEqual(systemBrowser(), process.execPath);
    process.env.HALLPASS_BROWSER = process.execPath + '-missing';
    assert.equal(systemBrowser(), null, 'a path to nothing still means: no system browser');
  } finally {
    if (before === undefined) delete process.env.HALLPASS_BROWSER; else process.env.HALLPASS_BROWSER = before;
  }
});

test('environment: variables that choose a browser, engine, profile, session or provider are not passed on; the rest are', () => {
  const dirty = { PATH: 'p', HOME: 'h', AGENT_BROWSER_EXECUTABLE_PATH: 'c', AGENT_BROWSER_CDP: 'ws://evil', AGENT_BROWSER_AUTO_CONNECT: '1',
    AGENT_BROWSER_PROVIDER: 'browserless', AGENT_BROWSER_ENGINE: 'firefox', AGENT_BROWSER_PROFILE: '/x', AGENT_BROWSER_SESSION: 's', AGENT_BROWSER_STATE: 'f',
    AGENT_BROWSER_ALLOWED_DOMAINS: 'a.com', AGENT_BROWSER_RESTORE: 'k', AGENT_BROWSER_RESTORE_SAVE: '1', AGENT_BROWSER_ARGS: '--remote-debugging-port=1', AGENT_BROWSER_EXTENSIONS: 'x', agent_browser_cdp: 'ws://evil', AGENT_BROWSER_CONFIG: 'c' };
  const clean = cleanEnv(dirty);
  assert.deepEqual(Object.keys(clean).sort(), ['HOME', 'PATH']);
  assert.deepEqual(Object.keys(cleanEnv({ AGENT_BROWSER_CA_CERT: 'x', AGENT_BROWSER_USE_SYSTEM_CA: '1', AGENT_BROWSER_HEADED: 'true' })), ['AGENT_BROWSER_HEADED'], 'CA settings are dropped too');
});

test('version floor: the tested line is 0.45, but 0.41 to 0.44 are only "older", not refused', () => {
  assert.equal(TESTED_AGENT_BROWSER, '0.45');
  assert.equal(MIN_AGENT_BROWSER, '0.41');
  for (const v of ['0.41.2', '0.43.0', '0.44.9']) { assert.equal(olderThanTested(v), true, v); assert.equal(olderThanTested(v, MIN_AGENT_BROWSER), false, v); }
  for (const v of ['0.27.0', '0.40.9']) assert.equal(olderThanTested(v, MIN_AGENT_BROWSER), true, v);
  assert.equal(olderThanTested('0.45.0', MIN_AGENT_BROWSER), false);
});

test('batch: a failed command surfaces its own code and message (the batch prints nothing on stderr)', () => {
  assert.equal(failureOf([{ success: true }, { success: false, code: 'read_only', error: 'Element is readonly and cannot be filled' }, { success: false, error: 'later' }]), 'read_only: Element is readonly and cannot be filled');
  assert.equal(failureOf([{ success: false, code: 'disabled', error: 'disabled: Element is disabled' }]), 'disabled: Element is disabled', 'a code the message already starts with is not repeated');
  assert.equal(failureOf([{ success: false }]), 'command failed');
  assert.equal(failureOf([{ success: true }]), '');
  assert.equal(failureOf([]), '');
});

test('fill failures explain themselves by agent-browser\'s code', () => {
  for (const c of ['read_only', 'disabled', 'not_editable']) assert.match(fillErrorDetail(c), new RegExp(`${c}.*(read-only|disabled)`), c);
  assert.match(fillErrorDetail('ambiguous'), /More than one field/);
  assert.match(fillErrorDetail(null), /iframe or use a custom control/);
  assert.match(fillErrorDetail('something_new'), /\(something_new\)/);
});
