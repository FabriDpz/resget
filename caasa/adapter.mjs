// Adattatore caasa (www.caasa.it) — aggregatore Playwright. Card .result-item con
// prezzo, €/m², mq, indirizzo, zona, piano, bagni, APE, agenzia, data. Link ClickTag
// verso il portale originale (immobiliare.it ecc.). Nessun dettaglio necessario.

import { sleep, rand, humanPause, checkBlocked, gotoResilient } from '../core/human.mjs';
import { bedroomsFromText } from '../core/schema.mjs';
import { microzonaDaSlug } from '../core/microzone.mjs';
import { getPortalSearchFilters } from '../core/portal-search-config.mjs';
const { maxPrice: PREZZO_MAX, minAreaSqm: MQ_MIN } = getPortalSearchFilters('caasa');


const BASE = 'https://www.caasa.it';
// Filtri NATIVI via query (probe 21/11: ?euro-a=prezzo max &mq-da=mq min;
// h1 conferma "superficie maggiore di Nmq … meno del tetto prezzo"). mq-da=20 dal
// D27 (11/12): superset MIC, BIG/SMA 45 m² filtrati a valle.
// Soglie allineate al filtro BIG di core/filters.mjs (D2: criteri identici su
// tutti i portali). Dichiarate qui una volta sola: servono anche alla passata
// per microzona, che deve usare GLI STESSI filtri della query comunale.
const FILTRI = `?euro-a=${PREZZO_MAX}&mq-da=${MQ_MIN}`;
// ATTENZIONE paginazione: CON i filtri query il vecchio /page-N.html dà 404;
// il sito pagina con &page=N sulla URL .html (letto dai link reali in pagina).
const LISTING = `${BASE}/bologna/bologna/appartamento/in-vendita.html${FILTRI}`;

// ── Passata per microzona (zona/quartiere) ──
// VERIFICA BROWSER REALE 09/12: caasa espone una tassonomia di zona solo per il
// capoluogo (link /bologna/bologna-zona-{slug}/appartamento/in-vendita.html);
// per Pianoro e San Lazzaro di Savena non c'è alcun link di zona → la passata
// resta su Bologna. I link di zona vengono raccolti dalla pagina del listing
// comunale GIÀ caricata (costo zero: nessuna richiesta in più per scoprirli) e
// passati al matcher di core/microzone.mjs, che riconosce solo le zone che
// contengono una microzona di FRAZIONI_NOTE e scarta quelle nelle ZONE_ESCLUSE
// (colli/valle dello Zena) e i link di navigazione verso altri comuni.
// Sui path di zona vengono ri-appesi GLI STESSI filtri euro-a/mq-da: se il sito
// non li onorasse su quel path, il runner scarterebbe comunque gli annunci fuori
// soglia (D2, stesse soglie) → nessun annuncio sbagliato entra nel pool.
const MAX_PAGINE_MICROZONE = 8;  // tetto complessivo della passata microzone
const MAX_PAGINE_PER_ZONA = 2;   // pagine per singola zona

function realUrl(href) {
  const m = String(href).match(/[?&]url=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : href;
}
function parseDate(txt) {
  // "mer 11 novembre 2026" → ISO
  const mesi = { gennaio: 0, febbraio: 1, marzo: 2, aprile: 3, maggio: 4, giugno: 5, luglio: 6, agosto: 7, settembre: 8, ottobre: 9, novembre: 10, dicembre: 11 };
  const m = txt.match(/(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\s+(\d{4})/i);
  if (!m) return '';
  const d = new Date(Date.UTC(+m[3], mesi[m[2].toLowerCase()], +m[1]));
  return isNaN(d) ? '' : d.toISOString().slice(0, 10);
}

export default {
  id: 'caasa',
  name: 'Caasa',

  probeChecks: {
    listingUrl: `https://www.caasa.it/bologna/bologna/appartamento/in-vendita.html${FILTRI}`,
    cardSelectors: ['.result-item', '[id^="ID_"]', 'a[href*="ClickTag"]'],
  },
  // La scheda è costruita dal testo della card SENZA aprire una pagina
  // dell'annuncio: dopo scrapeDetail `page` è ancora il listing, i cui link
  // tel:/JSON-LD sono il centralino del PORTALE, non dell'inserzionista.
  // Con questo flag il runner non legge i contatti dalla pagina.
  noPageContacts: true,

  async collectListings(page, { log, maxAds, dismissCookies }) {
    const cards = [];
    const seen = new Set();           // dedup per id annuncio: UNICO tra passata comunale e microzone
    const zoneBologna = [];           // [{ zona, microzona }] scoperte dai link di zona
    let pagineMicrozone = 0;

    // Sfoglia un listing paginato e accumula in `cards`. Ritorna le pagine usate.
    // `area` resta il NOME del comune (caasa la usa come provenienza), la zona va
    // nel campo nuovo `microzona` (solo log/diagnostica: non entra nelle soglie).
    async function sfoglia(baseUrl, area, micro, maxPages) {
      let pageNum = 1;
      let usate = 0;
      while (pageNum <= maxPages && cards.length < maxAds) {
        const pageUrl = pageNum === 1 ? baseUrl : `${baseUrl}&page=${pageNum}`;
        log(`[caasa] ${micro} pag ${pageNum}: ${pageUrl}`);
        const resp = await gotoResilient(page, pageUrl, { log, baseWait: 25000 });
        usate++;
        await dismissCookies(page);
        await humanPause(2500, 4000);
        // Fail-closed (D4) PRIMA di ogni altra valutazione dello status: un 403/429
        // o una challenge si fermano qui, non vengono "saltati" come zona assente.
        await checkBlocked(page, resp);
        if (resp && resp.status() === 404) {
          // Zona inesistente: non è un blocco (D4), si salta con log e si prosegue.
          log(`[caasa] ${micro}: HTTP 404 su ${pageUrl} → zona saltata`);
          return usate;
        }
        const items = await page.evaluate(() =>
          [...document.querySelectorAll('.result-item, [id^="ID_"]')].map((el) => ({
            id: el.id || el.getAttribute('data-id') || '',
            txt: (el.innerText || '').replace(/\s+/g, ' '),
            href: el.querySelector('a[href*="ClickTag"]')?.href || el.querySelector('a[href]')?.href || '',
          }))
        );
        let added = 0;
        for (const it of items) {
          const idM = it.id.match(/ID_(\d+)/) || it.href.match(/adv=(\d+)/);
          const id = idM ? idM[1] : it.id;
          if (!id || seen.has(id)) continue;
          seen.add(id);
          cards.push({ id: `caasa-${id}`, url: realUrl(it.href), area, microzona: micro, data: it });
          added++;
        }
        log(`[caasa] ${micro} pag ${pageNum}: +${added} (tot ${cards.length})`);
        if (added === 0) break;
        const hasNext = await page.evaluate((n) =>
          [...document.querySelectorAll('a[href]')].some((a) => /[?&]page=/.test(a.href) && a.href.includes(`page=${n + 1}`)), pageNum);
        if (!hasNext) break;
        pageNum++;
        await sleep(rand(2500, 4500));
      }
      return usate;
    }

    // ── Passata 1: query comunale (invariata) ──
    await sfoglia(LISTING, 'Bologna', 'Bologna', 8);

    // Scoperta delle zone a COSTO ZERO: i link di zona stanno nella pagina del
    // listing comunale GIÀ aperta (l'ultima pagina sfogliata), non serve una
    // richiesta dedicata. Si legge solo il segmento di zona, non la coda del
    // path: l'URL di interrogazione la ricostruiamo noi con i nostri filtri.
    const hrefs = await page.evaluate(() =>
      [...document.querySelectorAll('a[href]')].map((a) => a.href));
    for (const h of hrefs) {
      const m = h.match(new RegExp(`^${BASE}/bologna/(bologna-zona-[a-z0-9-]+?)/`, 'i'));
      if (!m) continue;
      const mz = microzonaDaSlug(m[1].replace(/^bologna-zona-/, ''), 'Bologna');
      if (mz && !zoneBologna.some((z) => z.zona === m[1])) zoneBologna.push({ zona: m[1], microzona: mz.nome });
    }
    if (zoneBologna.length) {
      log(`[caasa] Bologna: ${zoneBologna.length} zone/microzone interrogabili (${zoneBologna.map((z) => z.zona).join(', ')})`);
    } else {
      log('[caasa] microzone non supportate: il sito non espone link di zona riconosciuti come microzone (solo query comunale)');
    }

    // ── Passata 2: microzone (DOPO quella comunale) ──
    if (cards.length >= maxAds) {
      log('[caasa] microzone: budget maxAds già raggiunto nella passata comunale → passata saltata');
    } else if (!zoneBologna.length) {
      log('[caasa] microzone: nessuna zona da interrogare → passata saltata');
    } else {
      for (const z of zoneBologna) {
        if (cards.length >= maxAds || pagineMicrozone >= MAX_PAGINE_MICROZONE) break;
        const urlZona = `${BASE}/bologna/${z.zona}/appartamento/in-vendita.html${FILTRI}`;
        log(`[caasa] Microzona ${z.zona} (${z.microzona}): ${urlZona}`);
        pagineMicrozone += await sfoglia(urlZona, 'Bologna', `Bologna/${z.zona}`, MAX_PAGINE_PER_ZONA);
        await humanPause(2500, 4000);   // pausa umana tra una microzona e l'altra
      }
      log(`[caasa] microzone: ${pagineMicrozone} pagine, tot ${cards.length} card`);
    }
    return cards;
  },

  async scrapeDetail(page, card) {
    const { txt, href } = card.data;
    // "330.000 € | m² 75 prezzo al m²: 4400 €/m² Via Santo Stefano, Santo Stefano, Bologna PROPOSTO DA: EB GESTIONI ... piano: 3 ... bagni: 2 C.E. C"
    const priceM = txt.match(/([\d.]+)\s*€\s*\|/);
    const price = priceM ? parseInt(priceM[1].replace(/[^\d]/g, ''), 10) : null;
    const mqM = txt.match(/\|\s*m²\s*(\d+)/);
    const pmqM = txt.match(/prezzo al m²:\s*([\d.]+)/);
    const bagniM = txt.match(/bagni:\s*(\d+)/i);
    const pianoM = txt.match(/piano:\s*(\d+|terra|seminterrato|ultimo)/i);
    const apeM = txt.match(/C\.E\.\s*([A-G]\d?)/i);
    const agM = txt.match(/PROPOSTO DA:\s*([^p]+?)(?:\s*piano:|\s*bagni:|\s*C\.E\.|$)/i);
    // indirizzo: dopo "€/m²" e prima di "PROPOSTO DA"/"piano"/"bagni"
    const addrM = txt.match(/€\/m²\s+(.+?)(?:\s+PROPOSTO DA:|\s+piano:|\s+bagni:|\s+C\.E\.)/i);
    const addrParts = addrM ? addrM[1].split(',').map((s) => s.trim()) : [];
    const indirizzo = addrParts[0] || '';
    const zona = addrParts.length >= 2 ? addrParts[addrParts.length - 2] : '';
    const comune = addrParts.length >= 1 ? addrParts[addrParts.length - 1].replace(/\s*\(.*\)/, '') : 'Bologna';
    const pubblicatoIl = parseDate(txt);
    const fonteM = href.match(/agency=([^&]+)/);
    const fonte = fonteM ? decodeURIComponent(fonteM[1]) : '';
    const isAsta = /asta|nuda propriet|tribunale/i.test(txt);
    const ascensore = /con ascensore/i.test(txt);

    return {
      id: card.id,
      url: card.url,
      area: card.area || 'Bologna',
      titolo: `${zona ? 'Appartamento a ' + zona : 'Appartamento'}${indirizzo ? ', ' + indirizzo : ''}`,
      comune,
      provincia: 'BO',
      zona,
      indirizzo,
      lat: null,
      lon: null,
      prezzo: price,
      prezzoMq: pmqM ? parseInt(pmqM[1].replace(/[^\d]/g, ''), 10) : null,
      tipologia: 'Appartamento',
      locali: null,
      camere: bedroomsFromText(txt, null),
      bagni: bagniM ? parseInt(bagniM[1], 10) : null,
      superficieMq: mqM ? parseInt(mqM[1], 10) : null,
      piano: pianoM ? pianoM[1] : '',
      ascensore: ascensore ? 'sì' : '',
      stato: '',
      ape: apeM ? apeM[1] : '',
      agenzia: agM ? agM[1].trim() : (fonte && !/privato/i.test(fonte) ? fonte : ''),
      // Aggregatore: scrapeDetail lavora sul testo della card, nessuna pagina
      // aperta e contatti non esposti → nessun numero (fail-closed, D4).
      telefono: '',
      privato: /privato/i.test(fonte),
      // La card incolla dopo il testo dell'inserzionista il boilerplate del
      // portale ("LEGGI ANCORA… Leggi l'Opinione di Caasa®… prezzo medio zona
      // OMI", ~184 caratteri): lo si taglia, altrimenti la lunghezza della
      // descrizione sopravvaluta la scheda nel dedup.
      descrizione: txt.split(/\s*LEGGI ANCORA\b/i)[0].trim(),
      pubblicatoIl,
      foto: '',
      isAuction: isAsta,
      fonteAggregata: fonte,
    };
  },
};