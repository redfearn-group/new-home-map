// Checks whether public data sources answer requests from GitHub's servers. Always exits 0.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const UA = 'new-home-map-probe/1.0';
const report = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(source, url, check) {
  let status = 0, bytes = 0, ok = false, note = '', text = '';
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    status = res.status;
    text = await res.text();
    bytes = Buffer.byteLength(text);
    const c = check ? check(text) : { ok: true, note: '' };
    ok = res.ok && c.ok;
    note = c.note || '';
  } catch (e) {
    note = 'error: ' + (e.cause?.code || e.message);
  }
  report.push({ source, url, status, bytes, ok, note });
  await sleep(2000);
  return text;
}

const unesc = (s) => s.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (_, e) =>
  e[0] === 'u' || e[0] === 'x' ? String.fromCharCode(parseInt(e.slice(1), 16)) : ({ n: '\n', t: '\t', r: '\r' }[e] ?? e));

const cardCheck = (t) => {
  const n = (t.match(/JSON\.parse\('/g) || []).length;
  return { ok: n > 0, note: n + ' card JSON blocks' };
};

const listUrl = 'https://bestutahrealestate.com/utah/spanish-fork/new-construction';
const listHtml = await get('mls-list', listUrl, cardCheck);

let detailUrl = null;
const re = /JSON\.parse\('((?:[^'\\]|\\.)*)'\)/g;
let mm;
while ((mm = re.exec(listHtml))) {
  try {
    const o = JSON.parse(unesc(mm[1]));
    if (o && o.url) { detailUrl = new URL(o.url, 'https://bestutahrealestate.com').href; break; }
  } catch {}
}
if (detailUrl) await get('mls-detail', detailUrl, (t) => ({ ok: t.length > 5000, note: 'detail page' }));
else report.push({ source: 'mls-detail', url: null, status: 0, bytes: 0, ok: false, note: 'no card url found in list page' });

await get('builder-feed', 'https://www.drhorton.com/utah/salt-lake-city/salem/viridian', (t) => ({ ok: t.length > 5000, note: 'plain HTTP' }));

{
  const url = 'https://www.richmondamerican.com/utah/salt-lake-city-new-homes/';
  const chrome = process.env.CHROME_PATH || 'google-chrome';
  let status = 0, bytes = 0, ok = false, note = '';
  try {
    const out = execFileSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--virtual-time-budget=15000', `--user-agent=${UA}`, '--dump-dom', url], { timeout: 90000, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    bytes = Buffer.byteLength(out);
    const blocked = /access denied|are you a robot|captcha|request blocked|unusual traffic/i.test(out.slice(0, 20000));
    ok = bytes > 20000 && !blocked;
    status = bytes ? 200 : 0;
    note = blocked ? 'block page text found' : 'headless Chrome dump-dom';
  } catch (e) { note = 'error: ' + e.message.split('\n')[0]; }
  report.push({ source: 'headless-page', url, status, bytes, ok, note });
  await sleep(2000);
}

await get('recorder', 'https://www.utahcounty.gov/LandRecords/', (t) => ({ ok: t.length > 500, note: 'county land records page' }));

for (const id of ['OBMMIC30YF', 'OBMMIFHA30YF', 'OBMMIVA30YF']) {
  await get('fred-' + id, `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`, (t) => ({ ok: /^observation_date|^DATE/i.test(t), note: t.split('\n').length + ' lines' }));
}

writeFileSync('probe-report.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
