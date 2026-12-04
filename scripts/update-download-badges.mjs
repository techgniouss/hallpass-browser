import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const endpoint = 'https://api.npmjs.org/downloads/range/last-month/hallpass-browser';
const folder = 'docs/badges';
const day = 86400000;
function badge(label, value) {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="210" height="20" role="img" aria-label="'+label+': '+value+'"><title>'+label+': '+value+'</title><rect width="210" height="20" rx="3" fill="#555"/><path fill="#007ec6" d="M140 0h67q3 0 3 3v14q0 3-3 3h-67z"/><g fill="#fff" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle"><text x="70" y="14">'+label+'</text><text x="175" y="14">'+value+'</text></g></svg>\n';
}
async function load() {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(endpoint, {signal: AbortSignal.timeout(15000)});
      if (response.ok) return await response.json();
      if (response.status !== 429 && response.status < 500) throw new Error('HTTP '+response.status);
      const header = response.headers.get('retry-after');
      const delay = header ? (/^\d+$/.test(header) ? Number(header)*1000 : Date.parse(header)-Date.now()) : 15000*2**attempt;
      if (attempt === 2 || !Number.isFinite(delay) || delay > 60000) return null;
      await sleep(Math.max(1000, delay));
    } catch (error) {
      console.warn(String(error));
      if (attempt === 2) return null;
      await sleep(15000*2**attempt);
    }
  }
}
const data = await load();
const rows = data?.downloads;
const valid = Array.isArray(rows) && rows.length === 30 && rows.every((r,i) =>
  Number.isSafeInteger(r.downloads) && r.downloads >= 0 &&
  /^\d{4}-\d{2}-\d{2}$/.test(r.day) && Number.isFinite(Date.parse(r.day)) &&
  (i === 0 || Date.parse(r.day)-Date.parse(rows[i-1].day) === day));
if (!valid) {
  console.warn('::warning::npm statistics unavailable or incomplete; retaining existing badges');
} else {
  await mkdir(folder, {recursive:true});
  for (const [name,label,days] of [['weekly','npm downloads / week',7],['monthly','npm downloads / month',30]]) {
    const count = rows.slice(-days).reduce((sum,r)=>sum+r.downloads,0);
    await writeFile(folder+'/'+name+'.svg',badge(label,String(count)));
  }
}
