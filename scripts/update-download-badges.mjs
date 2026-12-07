import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const badges = [
  { name: 'weekly', period: 'week', url: 'https://img.shields.io/npm/dw/hallpass-browser' },
  { name: 'monthly', period: 'month', url: 'https://img.shields.io/npm/dm/hallpass-browser' },
  { name: 'yearly', period: 'year', url: 'https://img.shields.io/npm/dy/hallpass-browser' },
];

// Shields also returns SVGs for errors, sometimes with a successful HTTP status.
// Accept only a numeric downloads badge for the requested interval.
export function validBadge(svg, period) {
  if (!['week', 'month', 'year'].includes(period) || typeof svg !== 'string' || svg.length > 32768) return false;
  const root = svg.trim().match(/^(?:<\?xml[^?]*\?>\s*)?<svg\b[^>]*>/i);
  if (!root || !/\bxmlns=["']http:\/\/www\.w3\.org\/2000\/svg["']/.test(root[0]) ||
      !/<\/svg>\s*$/.test(svg)) return false;
  if (/<(?:script|foreignObject|iframe|object|embed)\b|<!DOCTYPE|<!ENTITY|\bon[a-z]+\s*=/i.test(svg)) return false;
  const label = root[0].match(/\baria-label=(["'])(.*?)\1/i)?.[2];
  const title = svg.match(/<title>([^<]*)<\/title>/i)?.[1];
  const expected = new RegExp('^downloads:\\s*\\d+(?:[,.]\\d+)*\\s*[kmbt]?\\s*/\\s*' + period + '$', 'i');
  return !!(label || title) && [label, title].filter(Boolean).every(value => expected.test(value.trim()));
}

export async function downloadBadge(badge, { fetcher = fetch, pause = sleep } = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetcher(badge.url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
      if (response.ok) {
        const type = response.headers.get('content-type') || '';
        if (!/^image\/svg\+xml(?:\s*;|$)/i.test(type)) throw new Error('unexpected content type');
        const svg = await response.text();
        if (!validBadge(svg, badge.period)) throw new Error('invalid or error badge');
        return svg;
      }
      if (response.status !== 429 && response.status < 500) return null;
      const retryAfter = response.headers.get('retry-after');
      const delay = retryAfter ? (/^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now()) : 15000;
      if (attempt || !Number.isFinite(delay) || delay > 60000) return null;
      await pause(Math.max(1000, delay));
    } catch (error) {
      console.warn(badge.name + ': ' + String(error));
      if (attempt) return null;
      await pause(15000);
    }
  }
  return null;
}

export async function refreshBadges({ folder = 'docs/badges', fetcher = fetch, pause = sleep } = {}) {
  await mkdir(folder, { recursive: true });
  // Fetch sequentially to avoid sending a burst to Shields.io.
  for (const badge of badges) {
    const svg = await downloadBadge(badge, { fetcher, pause });
    if (svg === null) {
      console.warn('::warning::Shields.io ' + badge.name + ' badge unavailable; retaining existing image');
      // On the first yearly refresh only, provide an honest placeholder if no cache exists.
      if (badge.name === 'yearly') {
        const placeholder = '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="20" role="img" aria-label="yearly downloads: unavailable"><title>yearly downloads: unavailable</title><rect width="180" height="20" rx="3" fill="#555"/><text x="90" y="14" fill="#fff" font-size="11" text-anchor="middle">yearly downloads: unavailable</text></svg>';
        try { await writeFile(join(folder, 'yearly.svg'), placeholder, { flag: 'wx' }); }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
      }
      continue;
    }
    await writeFile(join(folder, badge.name + '.svg'), svg);
    console.log('Fetched original Shields.io ' + badge.name + ' badge');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await refreshBadges();
}
