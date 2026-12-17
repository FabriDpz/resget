// Refresh dei tracker mitula (fix 09/12). Gli URL adclickdetail salvati con
// t_pvid invecchiano: il click dell'utente risponde "non è più disponibile"
// anche per annunci VIVI sull'origine (caso reale: Santa Viola 188 m² vivo su
// Wikicasa 29606092). Questo script riapre il listing /find (stesse URL
// dell'adapter), rilegge le card e aggiorna ad.url col tracker FRESCO
// (data-clickdestination decodificato). Aggiorna anche fonte/agenzia dalla
// card corrente. Non raccoglie annunci nuovi, non tocca i prezzi.
//
// Uso: node mitula/refresh-links.mjs --resume <annunci.json> [--max-pages N]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchPortal, dismissCookies, humanPause, sleep, rand, log, checkBlocked, gotoResilient, BlockedError } from '../core/human.mjs';
import { recordBlock, recordSuccess } from '../core/health.mjs';
import { getPortalSearchFilters } from '../core/portal-search-config.mjs';
import adapter, { parseFonteCard } from './adapter.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const getOpt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const RESUME = getOpt('--resume', null);
const MAX_PAGES = parseInt(getOpt('--max-pages', '8'), 10);
const SEARCH_FILTERS = getPortalSearchFilters('mitula');
if (!RESUME) { console.error('Uso: node mitula/refresh-links.mjs --resume <annunci.json> [--max-pages N]'); process.exit(1); }

const ads = JSON.parse(fs.readFileSync(RESUME, 'utf8'));
const byId = new Map(ads.map((a) => [a.id, a]));
const BASE = 'https://immobiliare.mitula.it';
const COMUNI = [
  { geoId: 'R43172', name: 'Bologna' },
  { geoId: 'R43050', name: 'Pianoro' },
  { geoId: 'R43173', name: 'San Lazzaro di Savena' },
];

function decodeClick(b64) {
  try {
    const url = Buffer.from(b64, 'base64').toString('utf8');
    const m = url.match(/detailPageUrl=([^&]+)/);
    if (m) return decodeURIComponent(m[1]);
    return url;
  } catch { return ''; }
}

const { context, page } = await launchPortal(path.join(dir, 'profile'), { headless: false });
let aggiornati = 0, visti = 0, blocked = null;
try {
  for (const c of COMUNI) {
    const baseUrl = `${BASE}/find?geoId=${c.geoId}&operationType=sell&propertyType=apartment&maxPrice=${SEARCH_FILTERS.maxPrice}&minArea=${SEARCH_FILTERS.minAreaSqm}`;
    for (let pageNum = 1; pageNum <= MAX_PAGES; pageNum++) {
      const pageUrl = pageNum === 1 ? baseUrl : `${baseUrl}&page=${pageNum}`;
      log(`[refresh] ${c.name} pag ${pageNum}`);
      let resp;
      try {
        resp = await gotoResilient(page, pageUrl, { log, baseWait: 25000 });
        await dismissCookies(page);
        await humanPause(2500, 4000);
        await checkBlocked(page, resp);
      } catch (e) {
        if (e instanceof BlockedError) { blocked = e.message; recordBlock('mitula', e.message); break; }
        throw e;
      }
      const items = await page.evaluate(() =>
        [...document.querySelectorAll('article.listing-card, article[data-listingid]')].map((el) => {
          const d = {};
          for (const a of el.attributes) if (a.name.startsWith('data-')) d[a.name] = a.value;
          return { d, txt: (el.innerText || '').replace(/\s+/g, ' ') };
        }));
      if (!items.length) break;
      for (const it of items) {
        const id = it.d['data-listingid'];
        const ad = byId.get(id);
        if (!ad) continue;
        visti++;
        // Il tracker FRESCO è l'URL clk.thribee.com firmato (timestamp+sign):
        // è quello che il sito usa al click e redirecta all'origine. La sua
        // detailPageUrl (adclickdetail+t_pvid) da sola risponde 404 anche per
        // annunci vivi: NON usarla come url utente.
        let fresh = '';
        try { fresh = Buffer.from(it.d['data-clickdestination'] || '', 'base64').toString('utf8'); } catch { /* base64 rotto */ }
        if (/^https:\/\/clk\.thribee\.com\//.test(fresh) && fresh !== ad.url) {
          ad.url = fresh;
          ad.linkRefreshAt = new Date().toISOString();
          aggiornati++;
        }
        const { fonte, agenzia } = parseFonteCard(it.txt);
        if (fonte && !ad.fonteAggregata) ad.fonteAggregata = fonte;
        if (agenzia && !ad.agenzia && !ad.privato) ad.agenzia = agenzia;
      }
      const hasNext = await page.evaluate((n) =>
        [...document.querySelectorAll('a[href]')].some((a) => a.href.includes(`page=${n + 1}`)), pageNum);
      if (!hasNext) break;
      await sleep(rand(2500, 4500));
    }
    if (blocked) break;
    await sleep(rand(2000, 3500));
  }
} finally {
  try { await context.close(); } catch { /* già chiuso */ }
}
fs.writeFileSync(RESUME, JSON.stringify(ads, null, 2));
if (!blocked) recordSuccess('mitula');
log(`[refresh] ${visti} annunci riletti sul listing, ${aggiornati} URL aggiornate → ${path.basename(RESUME)}${blocked ? ' (STOP: ' + blocked + ')' : ''}`);
if (blocked) process.exitCode = 3;