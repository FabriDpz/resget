// Adattatore trovit (case.trovit.it) — aggregatore Playwright (piattaforma Lifull,
// stesso DB di Mitula: data-retis-id combacia). Card con prezzo (anche ribassato),
// descrizione, locali, bagni, mq, età annuncio, fonte. Nessun dettaglio necessario.

import { sleep, rand, humanPause, checkBlocked, gotoResilient, BlockedError } from '../core/human.mjs';
import { bedroomsFromText } from '../core/schema.mjs';
import { trovitOwnPhotos } from '../core/media-normalize.mjs';
import { getPortalSearchFilters } from '../core/portal-search-config.mjs';
const { maxPrice: MAX_PREZZO, minAreaSqm: MIN_MQ } = getPortalSearchFilters('trovit');


const BASE = 'https://case.trovit.it';
// ⚠️ VERIFICA BROWSER REALE 22/11: la URL SEO "-160000-euro" è "INTORNO a"
// (il title dice "intorno 160.000 €"), non un max. Il filtro VERO è l'endpoint
// /find della piattaforma Lifull (stesso DB di Mitula, geoId condivisi):
//   /find?geoId={id}&operationType=sell&propertyType=apartment&maxPrice=170000&minArea=20
//   (verifica 22/11 con minArea=40; MIC/D18: minArea ora 20, BIG/SMA filtrati a valle (45))
// geoId verificati: Bologna=R43172, Pianoro=R43050, San Lazzaro=R43173
// (tutte le card del comune giusto, prezzi ≤160k; i prezzi superiori visibili
// sono prezzi BARRATI pre-ribasso). freeText=bologna matcha la PROVINCIA
// (Monterenzio!) → mai usare freeText, sempre geoId. Paginazione &page=N.
const COMUNI = [
  { geoId: 'R43172', name: 'Bologna' },
  { geoId: 'R43050', name: 'Pianoro' },
  { geoId: 'R43173', name: 'San Lazzaro di Savena' },
];

function realUrl(href) {
  const m = String(href).match(/detailPageUrl=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : href;
}
function ageDays(txt) {
  if (/30\+\s*giorni/i.test(txt)) return 35;
  let d = 0;
  const w = txt.match(/(\d+)\s*settiman/i); if (w) d += +w[1] * 7;
  const g = txt.match(/(\d+)\s*giorn/i); if (g) d += +g[1];
  const mo = txt.match(/(\d+)\s*mes[ei]/i); if (mo) d += +mo[1] * 30;
  if (/oggi|ore fa|minut/i.test(txt) && d === 0) return 0;
  return d || null;
}

export default {
  id: 'trovit',
  name: 'Trovit',

  // Card article con data-id; link thribee/detailPageUrl (query preservata: stripQuery false).
  probeChecks: {
    listingUrl: `https://case.trovit.it/find?geoId=R43172&operationType=sell&propertyType=apartment&maxPrice=${MAX_PREZZO}&minArea=${MIN_MQ}`,
    cardSelectors: ['article.snippet-listing', 'article[data-id]'],
    linkPattern: 'detailPageUrl=|\\/detail\\/',
    minLinks: 5,
    stripQuery: false,
  },

  async collectListings(page, { log, maxAds, dismissCookies }) {
    const cards = [];
    const seen = new Set();
    for (const c of COMUNI) {
      const baseUrl = `${BASE}/find?geoId=${c.geoId}&operationType=sell&propertyType=apartment&maxPrice=${MAX_PREZZO}&minArea=${MIN_MQ}`;
      let pageNum = 1;
      const maxPages = 8;
      while (pageNum <= maxPages && cards.length < maxAds) {
        const pageUrl = pageNum === 1 ? baseUrl : `${baseUrl}&page=${pageNum}`;
        log(`[trovit] ${c.name} pag ${pageNum}: ${pageUrl}`);
        const resp = await gotoResilient(page, pageUrl, { log, baseWait: 25000 });
        await dismissCookies(page);
        // banner "Continua senza accettare"
        try {
          const btn = page.locator('text=/Continua senza accettare/i').first();
          if (await btn.isVisible({ timeout: 1500 })) await btn.click();
        } catch { /* nessun banner */ }
        await humanPause(2500, 4000);
        await checkBlocked(page, resp);
        const items = await page.evaluate(() =>
          [...document.querySelectorAll('article.snippet-listing, article[data-id]')].map((el) => {
            const d = {};
            for (const a of el.attributes) if (a.name.startsWith('data-')) d[a.name] = a.value;
            const link = el.querySelector('a[href*="detailPageUrl"], a[href*="thribee"], a[href]')?.href || '';
            return { d, link, txt: (el.innerText || '').replace(/\s+/g, ' ') };
          })
        );
        let added = 0;
        let skipped = 0;
        for (const it of items) {
          const id = it.d['data-id'];
          if (!id || seen.has(id)) continue;
          seen.add(id);
          // rete client-side: primo prezzo = corrente (il secondo è il barrato)
          const pM = it.txt.match(/([\d.]+)\s*€/);
          const p = pM ? parseInt(pM[1].replace(/[^\d]/g, ''), 10) : null;
          if (p !== null && p > MAX_PREZZO) { skipped++; continue; }
          const mqM = it.txt.match(/(\d+)\s*m²/);
          if (mqM && parseInt(mqM[1], 10) < MIN_MQ) { skipped++; continue; }
          cards.push({ id, url: realUrl(it.link), area: c.name, data: it });
          added++;
        }
        log(`[trovit] ${c.name} pag ${pageNum}: +${added} (tot ${cards.length}, ${skipped} fuori filtro)`);
        if (items.length === 0) break;
        const hasNext = await page.evaluate((n) =>
          [...document.querySelectorAll('a[href]')].some((a) => a.href.includes(`page=${n + 1}`)), pageNum);
        if (!hasNext) break;
        pageNum++;
        await sleep(rand(2500, 4500));
      }
      await sleep(rand(2000, 3500));
    }
    // Microzone NON supportate: stesso backend del gruppo Lifull di mitula. Il
    // luogo è espresso solo con il geoId numerico proprietario (R43172/R43050/
    // R43173) e non ne esiste uno per frazione derivabile qui; l'alternativa
    // testuale `freeText` matcha la provincia → annunci fuori whitelist.
    // Le frazioni compaiono comunque nel testo delle card (es. Livergnano),
    // quindi la query comunale le raccoglie già senza richieste in più.
    log('[trovit] microzone non supportate: geoId numerico proprietario Lifull non derivabile per frazione; freeText matcha la provincia (fuori whitelist)');
    return cards;
  },

  async scrapeDetail(page, card, { log = () => {}, dismissCookies = async () => {} } = {}) {
    const { txt } = card.data;
    // DETTAGLIO VERO (fix 08/12): la card tronca la descrizione ("…") e non ha
    // foto. La pagina detail/thribee ha testo completo + galleria. Una sola
    // navigazione per annuncio, ritmo D4 invariato. Fail-safe: se il dettaglio
    // non si apre si usa la card; BlockedError si propaga (mai aggirare).
    let detail = null;
    try {
      const resp = await gotoResilient(page, card.url, { log, baseWait: 15000 });
      await dismissCookies(page);
      await humanPause(2200, 3800);
      await checkBlocked(page, resp);
      detail = await page.evaluate(() => {
        const isFotoVera = (u) => /^https?:/i.test(u) && !/\.(svg|ico)([?#]|$)/i.test(u) && !/logo|icon|placeholder|sprite|avatar|agent|agency/i.test(u);
        // La pagina detail mostra ANCHE i correlati ("Annunci simili"): un
        // querySelectorAll('img') generico raccoglieva foto di ALTRI immobili
        // → sha condivisi → megacluster da 410 fonti (09/12). Si escludono le
        // immagini dentro contenitori "simili/related/…" e il filtro finale
        // per id-immagine (trovitOwnPhotos, condiviso col core) tiene solo la
        // galleria della scheda. Ordine DOM preservato: la prima è l'header.
        const inCorrelati = (el) => {
          for (let n = el; n && n !== document.body; n = n.parentElement) {
            const s = `${n.className || ''} ${n.id || ''}`;
            if (/similar|correlat|related|suggest|recommend|nearby/i.test(s)) return true;
          }
          return false;
        };
        const isMia = (u, el) => !inCorrelati(el);
        const imgs = [...document.querySelectorAll('img')]
          .filter((el) => {
            const u = el.currentSrc || el.src || '';
            return isFotoVera(u) && isMia(u, el);
          })
          .map((el) => el.currentSrc || el.src || '');
        const paras = [...document.querySelectorAll('p, [class*="description"], [class*="desc"]')]
          .filter((el) => !inCorrelati(el))
          .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
          .filter((t) => t.length > 120 && !/cookie|privacy|iscriviti|newsletter/i.test(t)
            // una card correlata inizia col prezzo ("170.000 € Attico a…"):
            // non è MAI la descrizione della scheda (fix 09/12, 69 contaminati)
            && !/^[\d.]+\s*€/.test(t))
          .sort((a, b) => b.length - a.length);
        // Prezzo/mq/locali dal DETTAGLIO: nel redetail la card è ricostruita
        // dalla descrizione e non contiene "150.000 €" → senza questi campi
        // 121/200 annunci perdevano il prezzo (fix 09/12). h1/h2 e le prime
        // righe del body hanno "150.000 €" e "77 m²" della scheda vera.
        const head = [...document.querySelectorAll('h1, h2, [class*="price"], [class*="title"]')]
          .filter((el) => !inCorrelati(el))
          .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim()).join(' | ');
        const bodyTxt = (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 3000);
        // H1 della scheda vera: prima ancora del body (che contiene i correlati).
        const h1 = (document.querySelector('h1')?.textContent || '').replace(/\s+/g, ' ').trim();
        return { descrizione: paras[0] || '', fotoLista: [...new Set(imgs)].slice(0, 5), head, bodyTxt, h1 };
      });
    } catch (e) {
      if (e instanceof BlockedError) throw e;
      log(`[trovit] dettaglio non leggibile (${String(e.message).slice(0, 80)}): uso la card`);
    }
    // Galleria propria: prime foto in ordine DOM, stesso id-immagine (i2/i3/i4).
    const ownPhotos = trovitOwnPhotos(detail?.fotoLista || []);
    // prezzi: il primo è l'attuale, il secondo (se presente) il precedente ribassato.
    // Sorgente: card + header del dettaglio (nel redetail la card non ha il prezzo).
    // L'H1 della scheda ha priorità: head/body possono contenere prezzi di
    // correlati non marcati nel DOM ("170.000 € Attico ad Assisi" su una scheda
    // di Bologna, fix 09/12). Il prezzo dell'H1 vince anche sul txt della card.
    const h1Txt = detail?.h1 || '';
    const priceTxt = `${h1Txt} ${txt} ${detail?.head || ''}`;
    const prezzi = [...priceTxt.matchAll(/([\d.]+)\s*€/g)].map((m) => parseInt(m[1].replace(/[^\d]/g, ''), 10)).filter((n) => n > 1000 && n < 5000000);
    const price = prezzi[0] || null;
    const prezzoPrec = prezzi.length > 1 && prezzi[1] > price ? prezzi[1] : null;
    const factsTxt = `${h1Txt} ${txt} ${detail?.head || ''} ${(detail?.bodyTxt || '').slice(0, 1200)}`;
    const mqM = factsTxt.match(/(\d+)\s*m²/) || factsTxt.match(/\bdi\s+(\d+)\s*m\b/i);
    const localiM = factsTxt.match(/(\d+)\s*local[ie]/i);
    const LOCALI_WORD = { monolocale: 1, bilocale: 2, trilocale: 3, quadrilocale: 4 };
    const localiWordM = factsTxt.match(/\b(monolocale|bilocale|trilocale|quadrilocale)\b/i);
    const bagniM = factsTxt.match(/(\d+)\s*bagn[io]/i);
    // "Casa a Saragozza-Porto, Bologna, Provincia di Bologna" / "Appartamento a 40132, Borgo Panigale-Reno, Bologna"
    const locM = txt.match(/(?:Casa|Appartamento|Attico|Villa|Loft|Monolocale)\s+a\s+(?:\d{5},\s*)?([^,]+),\s*([^,]+),/i);
    const zona = locM ? locM[1].trim() : '';
    const comune = locM ? locM[2].trim() : 'Bologna';
    // descrizione: dopo la località, prima dei dati numerici. La card spesso
    // TRONCA il testo con "…" (trovit): il testo completo è sul dettaglio
    // thribee/portale d'origine. Si marca descTroncata: il runner riapre la
    // pagina (nessuna pagina extra oltre al dettaglio che il flusso prevede).
    const descM = txt.match(/Provincia di Bologna\s+(.+?)\s+\d+\s*local[ie]/i);
    const descCard = descM ? descM[1].trim() : '';
    // Il testo del dettaglio (quando c'è) VINCE sulla card troncata.
    const desc = detail?.descrizione && detail.descrizione.length > descCard.length ? detail.descrizione : descCard;
    const fonteM = txt.match(/\b([A-Z][A-Z0-9.]+\.(?:IT|COM|it|com))\b/) || txt.match(/\bin\s+([A-Za-z. ]+?)\s*$/i);
    const fonte = fonteM ? fonteM[1].trim() : '';
    const days = ageDays(txt);
    const pubblicatoIl = days != null ? new Date(Date.now() - days * 86400000).toISOString().slice(0, 10) : '';
    const locali = localiM ? parseInt(localiM[1], 10) : (localiWordM ? LOCALI_WORD[localiWordM[1].toLowerCase()] : null);
    const isAsta = /asta|nuda propriet|tribunale/i.test(txt);
    const cantina = /cantina/i.test(txt);

    return {
      id: card.id,
      url: card.url,
      area: card.area || 'Bologna',
      titolo: desc ? desc.slice(0, 70) : `${locali ? locali + ' locali' : 'Immobile'} ${zona ? 'a ' + zona : ''}`.trim(),
      comune: comune || card.area || 'Bologna',
      provincia: 'BO',
      zona,
      indirizzo: '',
      lat: null,
      lon: null,
      prezzo: price,
      prezzoPrecedente: prezzoPrec,
      tipologia: 'Appartamento',
      locali,
      camere: bedroomsFromText(desc, locali),
      bagni: bagniM ? parseInt(bagniM[1], 10) : null,
      superficieMq: mqM ? parseInt(mqM[1], 10) : null,
      piano: /piano terra/i.test(desc) ? 'terra' : '',
      cantina,
      stato: '',
      ape: '',
      agenzia: fonte && !/privato/i.test(fonte) ? fonte : '',
      privato: /privato/i.test(fonte),
      descrizione: desc || txt,
      pubblicatoIl,
      foto: ownPhotos[0] || '',
      fotoLista: ownPhotos,
      isAuction: isAsta,
      fonteAggregata: fonte,
    };
  },
};