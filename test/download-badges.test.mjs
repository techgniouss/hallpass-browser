import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validBadge, downloadBadge, refreshBadges } from '../scripts/update-download-badges.mjs';

const svg = message => '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="' + message + '"><title>' + message + '</title><text>' + message + '</text></svg>';
const response = (body, status = 200, headers = {}) => new Response(body, { status, headers: { 'content-type': 'image/svg+xml', ...headers } });
const weekly = { name: 'weekly', period: 'week', url: 'https://img.shields.io/npm/dw/hallpass-browser' };
const pause = async () => {};

test('accepts the original formatted Shields download counts, including zero', () => {
  for (const value of ['370', '1.2k', '1.5M', '1,234', '0']) {
    assert.equal(validBadge(svg('downloads: ' + value + '/week'), 'week'), true);
  }
  assert.equal(validBadge(svg('downloads: 1.6k/month'), 'month'), true);
  assert.equal(validBadge(svg('downloads: 2.5k/year'), 'year'), true);
  assert.equal(validBadge(svg('downloads: 2.5k/month'), 'year'), false);
});

test('rejects errors, wrong intervals, active content and invalid SVG', () => {
  for (const value of ['rate limited', 'inaccessible', 'invalid', 'package not found']) {
    assert.equal(validBadge(svg('downloads: ' + value), 'week'), false);
  }
  assert.equal(validBadge(svg('downloads: 500/month'), 'week'), false);
  assert.equal(validBadge(svg('downloads: 500/week').replace('</svg>', '<script>alert(1)</script></svg>'), 'week'), false);
  assert.equal(validBadge('<html>downloads: 500/week</html>', 'week'), false);
});

test('retries a temporary 429, retaining the SVG bytes exactly', async () => {
  let calls = 0;
  const good = svg('downloads: 540/week');
  const actual = await downloadBadge(weekly, { pause, fetcher: async () => ++calls === 1 ? response('', 429, { 'retry-after': '1' }) : response(good) });
  assert.equal(calls, 2);
  assert.equal(actual, good);
});

test('keeps cached badge on failure and updates the other badge independently', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'hallpass-badges-'));
  try {
    const previous = svg('downloads: 570/week');
    const monthly = svg('downloads: 2k/month');
    const yearly = svg('downloads: 5k/year');
    await writeFile(join(folder, 'weekly.svg'), previous);
    await refreshBadges({ folder, pause, fetcher: async url => url.includes('/dw/') ? response(svg('downloads: rate limited')) : response(url.includes('/dy/') ? yearly : monthly) });
    assert.equal(await readFile(join(folder, 'weekly.svg'), 'utf8'), previous);
    assert.equal(await readFile(join(folder, 'monthly.svg'), 'utf8'), monthly);
    assert.equal(await readFile(join(folder, 'yearly.svg'), 'utf8'), yearly);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('rejects HTML and excessive Retry-After without replacing the cache', async () => {
  assert.equal(await downloadBadge(weekly, { pause, fetcher: async () => response('<html/>', 200, { 'content-type': 'text/html' }) }), null);
  assert.equal(await downloadBadge(weekly, { pause, fetcher: async () => response('', 429, { 'retry-after': '3600' }) }), null);
});
