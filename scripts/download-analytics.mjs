import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const pkg = 'hallpass-browser';
const api = 'https://api.npmjs.org';
const folder = 'docs/analytics';
const dayMs = 86400000;
const iso = n => new Date(n).toISOString().slice(0,10);
const date = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && iso(Date.parse(s)) === s;
const count = n => Number.isSafeInteger(n) && n >= 0;
const days = (start,end) => Array.from({length:Math.max(0, (Date.parse(end)-Date.parse(start))/dayMs+1)}, (_,i)=>iso(Date.parse(start)+i*dayMs));
const sum = rows => rows.reduce((n,r)=>n+r.downloads,0);
const fmt = n => n == null ? 'Unavailable' : n.toLocaleString('en-US');
const safe = s => String(s).replace(/[|\r\n<>]/g,' ');
const errors = [];
async function request(url, kind='json') {
  for (let i=0;i<2;i++) {
    try {
      const res=await fetch(url,{signal:AbortSignal.timeout(15000),redirect:'error'});
      if(res.ok) return kind==='text' ? await res.text() : await res.json();
      if(i || (res.status!==429 && res.status<500)) throw new Error('HTTP '+res.status);
      const h=res.headers.get('retry-after');
      const delay=h ? (/^\d+$/.test(h)?Number(h)*1000:Date.parse(h)-Date.now()) : 10000;
      if(!Number.isFinite(delay)||delay>60000) throw new Error('HTTP '+res.status+'; retry deferred');
      await sleep(Math.max(1000,delay));
    } catch(e) { if(i || /retry deferred|HTTP 4/.test(String(e))) {errors.push(new URL(url).hostname+' '+new URL(url).pathname+': '+String(e));return null;} await sleep(10000); }
  }
  return null;
}
function point(v) {
  return v?.package===pkg && date(v.start) && date(v.end) && v.start<=v.end && count(v.downloads) ? {start:v.start,end:v.end,downloads:v.downloads} : null;
}
function parseRows(v,start,end) {
  if(v?.package!==pkg || !Array.isArray(v.downloads)) return null;
  const rows=v.downloads;
  if(!rows.every(r=>date(r.day)&&count(r.downloads)&&r.day>=start&&r.day<=end) || new Set(rows.map(r=>r.day)).size!==rows.length) return null;
  return rows;
}
async function readJson(path){try{return JSON.parse(await readFile(path,'utf8'));}catch{return null;}}
async function badge(name,period) {
  const svg=await request('https://img.shields.io/npm/'+name+'/'+pkg,'text');
  const match=svg?.match(/<title>\s*downloads:\s*([\d,.]+\s*[kmbt]?)\s*\/\s*(week|month)\s*<\/title>/i);
  return match && match[2].toLowerCase()===period ? match[1].trim()+'/'+period : null;
}
await mkdir(join(folder,'snapshots'),{recursive:true});
const collectedAt=new Date().toISOString();
const stamp=collectedAt.slice(0,10);
const weekly=point(await request(api+'/downloads/point/last-week/'+pkg));
const monthly=point(await request(api+'/downloads/point/last-month/'+pkg));
const registry=await request('https://registry.npmjs.org/'+pkg);
const created=registry?.time?.created?.slice(0,10);
const old=await readJson(join(folder,'latest.json'));
const start=date(created) ? created : date(old?.created) ? old.created : null;
const end=monthly?.end ?? weekly?.end ?? null;
const cache=new Map((Array.isArray(old?.daily)?old.daily:[]).filter(r=>date(r.day)&&count(r.downloads)).map(r=>[r.day,r.downloads]));
if(start && end && start<=end) {
  // Revisit the last 45 days for late revisions, and backfill missing older days.
  const recent=iso(Date.parse(end)-44*dayMs);
  const all=days(start,end);
  let i=0;
  while(i<all.length) {
    if(all[i]<recent && cache.has(all[i])) {i++;continue;}
    const first=all[i]; let j=i+1;
    while(j<all.length && j-i<365 && (all[j]>=recent || !cache.has(all[j])))j++;
    const last=all[j-1];
    const data=await request(api+'/downloads/range/'+first+':'+last+'/'+pkg);
    const rows=parseRows(data,first,last);
    if(rows) {
      // Missing rows remain missing unless a previous verified value exists.
      for(const r of rows) cache.set(r.day,r.downloads);
      if(rows.length!==j-i) errors.push('Incomplete npm range '+first+' to '+last);
    } else errors.push('Unavailable or invalid npm range '+first+' to '+last);
    i=j;
  }
}
const daily=[...cache].filter(([d])=>(!start||d>=start)&&(!end||d<=end)).sort(([a],[b])=>a.localeCompare(b)).map(([day,downloads])=>({day,downloads}));
const missing=start&&end?days(start,end).filter(d=>!cache.has(d)):null;
const total=start&&end&&missing?.length===0 ? sum(daily) : null;
function compare(p) {
  if(!p)return null;
  const ds=days(p.start,p.end);
  const fromDaily=ds.every(d=>cache.has(d))?ds.reduce((n,d)=>n+cache.get(d),0):null;
  return {...p,fromDaily,difference:fromDaily===null?null:fromDaily-p.downloads};
}
const versionsRaw=await request(api+'/versions/'+pkg+'/last-week');
const versionEntries=versionsRaw?.downloads && typeof versionsRaw.downloads==='object' && !Array.isArray(versionsRaw.downloads) ? Object.entries(versionsRaw.downloads) : null;
const versions=versionEntries?.every(([v,n])=>/^[0-9A-Za-z.+-]+$/.test(v)&&count(n)) ? Object.fromEntries(versionEntries) : null;
const shieldsWeek=await badge('dw','week');
const shieldsMonth=await badge('dm','month');
const humanRaw=await request('https://badge.humanloads.dev/badge/'+pkg);
const human=typeof humanRaw?.message==='string' && /^≈?\s*~?\s*[\d,.]+\s*[kmbt]?(?:\s*[-–]\s*[\d,.]+\s*[kmbt]?)?$/i.test(humanRaw.message.trim()) ? humanRaw.message.trim():null;
const zeroDays=daily.filter(r=>r.downloads===0).map(r=>r.day);
const lowDays=daily.filter((r,i)=>{const prior=daily.slice(Math.max(0,i-7),i);if(prior.length<7||r.downloads===0)return false;const median=prior.map(x=>x.downloads).sort((a,b)=>a-b)[3];return median>=10&&r.downloads<median*.25;}).map(r=>r.day);
const snapshot={package:pkg,collectedAt,created:start,through:end,weekly:compare(weekly),monthly:compare(monthly),lifetime:total,observedTotal:daily.length?sum(daily):null,missingDays:missing,zeroDays,lowDays,versionsLastWeek:versions,shields:{weekly:shieldsWeek,monthly:shieldsMonth},humanloadsEstimatedInstallsPerWeek:human,errors};
console.log(JSON.stringify(snapshot,null,2));
await writeFile(join(folder,'snapshots',stamp+'.json'),JSON.stringify(snapshot,null,2)+'\n');
if(process.env.GITHUB_STEP_SUMMARY) {
  const {appendFile}=await import('node:fs/promises');
  await appendFile(process.env.GITHUB_STEP_SUMMARY,'### npm analytics\n\n| Source | Weekly | Monthly |\n|---|---:|---:|\n| npm point | '+fmt(weekly?.downloads)+' | '+fmt(monthly?.downloads)+' |\n| Shields.io | '+safe(shieldsWeek??'Unavailable')+' | '+safe(shieldsMonth??'Unavailable')+' |\n| Humanloads (estimated installs) | '+safe(human??'Unavailable')+' | — |\n\nLifetime (complete data only): '+fmt(total)+'\n');
}
// Preserve last valid daily history if npm is unavailable, but record the failed check separately.
if(!start||!end||!daily.length) {console.warn('::warning::Primary history unavailable; retaining previous daily report');process.exitCode=0;}
else {
  await writeFile(join(folder,'latest.json'),JSON.stringify({...snapshot,daily},null,2)+'\n');
  await writeFile(join(folder,'daily.csv'),'date,downloads\n'+daily.map(r=>r.day+','+r.downloads).join('\n')+'\n');
  const recent=daily.slice(-30); const max=Math.max(1,...recent.map(r=>r.downloads));
  const chart=recent.map(r=>r.day+'  '+String(r.downloads).padStart(6)+'  '+'█'.repeat(Math.round(r.downloads/max*30))).join('\n');
  const report=['# Hallpass Browser download analytics','','Collected '+collectedAt+' · npm data through '+end+' UTC.','','| Source | Weekly | Monthly |','|---|---:|---:|','| npm aggregate | '+fmt(weekly?.downloads)+' | '+fmt(monthly?.downloads)+' |','| npm daily sum (same dates) | '+fmt(snapshot.weekly?.fromDaily)+' | '+fmt(snapshot.monthly?.fromDaily)+' |','| Shields.io (rounded display) | '+safe(shieldsWeek??'Unavailable')+' | '+safe(shieldsMonth??'Unavailable')+' |','| Humanloads (estimated installs, not downloads) | '+safe(human??'Unavailable')+' | — |','','Lifetime downloads: **'+fmt(total)+'** (complete coverage only).','Observed total: '+fmt(snapshot.observedTotal)+'; missing days: '+(missing?.length??'Unknown')+'.','','Weekly npm window: '+(weekly?weekly.start+'–'+weekly.end:'Unavailable')+'; monthly: '+(monthly?monthly.start+'–'+monthly.end:'Unavailable')+'.','','## Last 30 recorded days','','~~~text',chart,'~~~','','## Versions (npm last-week endpoint)','','| Version | Downloads |','|---|---:|',...(versions?Object.entries(versions).sort((a,b)=>b[1]-a[1]).map(([v,n])=>'| '+v+' | '+fmt(n)+' |'):['| Unavailable | — |']),'','## Data quality','','- Zero days: '+(zeroDays.join(', ')||'None'),'- Low days (less than 25% of previous seven recorded days’ median; median at least 10): '+(lowDays.join(', ')||'None'),'- Missing days: '+(missing?.join(', ')||'None reported'),'- Request issues: '+(errors.map(safe).join('; ')||'None'),'','Flags are signals, not proof of outages; observed zeros are preserved. npm counts tarball downloads, not unique users. Humanloads is an estimate. Shields.io may round and cache numbers.','','[Daily CSV](daily.csv) · [Machine-readable data](latest.json) · [Daily snapshots](snapshots/)','','Other viewers: [npm Trends](https://npmtrends.com/hallpass-browser), [npm Stat](https://www.npm-stat.com/charts.html?package=hallpass-browser), [Socket](https://socket.dev/npm/package/hallpass-browser), [Humanloads](https://humanloads.dev/hallpass-browser).',''].join('\n');
  await writeFile(join(folder,'README.md'),report);
}
