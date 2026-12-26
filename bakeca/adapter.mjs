// Adattatore bakeca.it — Playwright. Sottodominio città bologna.bakeca.it.
// Bakeca ignora le soglie assenti dai menu. Arrotonda verso l'esterno
// per conservare i candidati, poi verifica i limiti esatti sulla card.
// Dettaglio: JSON-LD Product + DOM "Dettagli" (Prezzo, Inserzionista, Tipo,
// Metri quadri, Arredato, Classe energetica, Comune, Quartiere) + Pubblicato il.

import { sleep, rand, humanPause, checkBlocked, gotoResilient } from '../core/human.mjs';
import { mapStato, bedroomsFromText } from '../core/schema.mjs';
import { getPortalSearchFilters } from '../core/portal-search-config.mjs';
const { maxPrice: MAX_PREZZO, minAreaSqm: MIN_MQ } = getPortalSearchFilters('bakeca');


const SUB = 'https://bologna.bakeca.it';
// Bologna + hinterland: il sottodominio bologna copre l'area; filtriamo per comune nel dettaglio.
const prezzi = [50000, 80000, 100000, 130000, 160000, 190000, 220000, 250000, 300000, 350000, 400000, 500000, 750000, 1000000, 1500000, 2000000, 2500000, 3000000];
const superfici = [40, 50, 60, 70, 80, 90, 100, 150, 300, 500, 750, 1000, 1500, 2000, 5000, 10000];
const prezzoMax = MAX_PREZZO && prezzi.find((p) => p >= MAX_PREZZO);
const mqMin = superfici.findLast((mq) => mq <= MIN_MQ);
const LIST_URL = `${SUB}/annunci/vendita-case/`
  + (mqMin ? `mqcaseinvendita/${mqMin}-0/` : '')
  + (prezzoMax ? `prezzoimmobile/0-${prezzoMax}/` : '');

function parseNum(s) { const n = parseInt(String(s).replace(/[^\d]/g, ''), 10); return Number.isFinite(n) ? n : null; }
function decodeEntities(s) {
  return String(s || '')
    .replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&igrave;/g, 'ì').replace(/&egrave;/g, 'è')
    .replace(/&agrave;/g, 'à').replace(/&ograve;/g, 'ò').replace(/&ugrave;/g, 'ù').replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d));
}
function statoFromText(t) {
  t = String(t || '').toLowerCase();
  if (/da ristrutturare|da restaurare|da rimodernare|da sistemare/.test(t)) return 'Da ristrutturare';
  if (/ristrutturat[ao]|pari al nuovo|nuovo|recente costruzione|perfetto stato/.test(t)) return 'Ottimo / Ristrutturato';
  if (/buono stato|abitabile|buone condizioni|discreto/.test(t)) return 'Buono / Abitabile';
  return '';
}
function labelVal(flat, label) {
  const re = new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:?\\s*([^A-Z][^\\n]*?)(?=\\s+(?:Prezzo|Inserzionista|Tipo immobile|Metri quadri|Arredato|Classe energetica|Comune|Quartiere|Piano|Locali|Bagni|Descrizione)\\b|$)', 'i');
  const m = flat.match(re);
  return m ? m[1].trim() : '';
}

export default {
  id: 'bakeca',
  name: 'Bakeca',

  probeChecks: {
    listingUrl: LIST_URL,
    cardSelectors: ['a[href*="/dettaglio/vendita-case/"]'],
    linkPattern: '\\/dettaglio\\/vendita-case\\/.+[a-z0-9]{6,}$',
    minLinks: 5,
  },

  async collectListings(page, { log, maxAds, dismissCookies }) {
    const cards = [];
    const seen = new Set();
    let pageNum = 1;
    const maxPages = 15;
    while (pageNum <= maxPages && cards.length < maxAds) {
      const pageUrl = pageNum === 1 ? LIST_URL : `${LIST_URL}page/${pageNum}/`;
      log(`[bakeca] Listing pag ${pageNum}: ${pageUrl}`);
      const resp = await gotoResilient(page, pageUrl, { log, baseWait: 25000 });
      await dismissCookies(page);
      await humanPause(2200, 3800);
      await checkBlocked(page, resp);
      const links = await page.evaluate(() =>
        [...document.querySelectorAll('a[href*="/dettaglio/vendita-case/"]')]
          .map((a) => ({ url: a.href.split('#')[0].split('?')[0], text: a.innerText || '' }))
          .filter(({ url }) => /\/dettaglio\/vendita-case\/.+[a-z0-9]{6,}$/.test(url))
      );
      let added = 0;
      for (const { url: h, text } of links) {
        const id = h.match(/([a-z0-9]{6,})$/)?.[1];
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const prezzo = parseNum(text.match(/^\s*([\d.]+)\s*€\s*$/m)?.[1]);
        const mq = parseNum(text.match(/^\s*([\d.]+)\s*mq\b/im)?.[1]);
        if ((MAX_PREZZO && prezzo > MAX_PREZZO) || (mq != null && mq < MIN_MQ)) continue;
        cards.push({ id, url: h, area: 'Bologna' });
        added++;
        if (cards.length >= maxAds) break;
      }
      log(`[bakeca] pag ${pageNum}: +${added} (tot ${cards.length})`);
      if (!links.length || cards.length >= maxAds) break;
      const hasNext = await page.evaluate((n) =>
        [...document.querySelectorAll('a[href]')].some((a) => a.href.includes(`/page/${n + 1}/`))
          || Number(document.body.innerText.match(/Pagina\s+\d+\s+di\s+(\d+)/i)?.[1]) > n, pageNum);
      if (!hasNext) break;
      pageNum++;
      await sleep(rand(2500, 4500));
    }
    return cards;
  },

  async scrapeDetail(page, card, { log, dismissCookies }) {
    const resp = await gotoResilient(page, card.url, { log, baseWait: 20000 });
    await dismissCookies(page);
    await humanPause(2000, 3500);
    await checkBlocked(page, resp);
    const data = await page.evaluate(() => {
      const ld = [];
      document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
        try { ld.push(JSON.parse(s.textContent)); } catch { /* */ }
      });
      // Telefono: SOLO href tel: dentro il box dell'annuncio (portale multi-
      // inserzionista: i contatti del sito non sono quelli dell'annuncio).
      // Nessun click su "mostra numero" (D4).
      let telefono = '';
      for (const el of document.querySelectorAll('[class*="dettaglio"], [class*="inserzionista"], [class*="contatt"], [class*="phone"], [class*="telefon"]')) {
        const a = el.querySelector('a[href^="tel:"]');
        if (!a) continue;
        let raw = (a.getAttribute('href') || '').slice(4);
        try { raw = decodeURIComponent(raw); } catch { /* encoding malformato */ }
        raw = raw.replace(/[\s.\-/()]/g, '').replace(/^0039/, '+39');
        const d = raw.startsWith('+39') ? raw.slice(3) : raw;
        if (/^\+?\d+$/.test(raw) && (/^3\d{9,10}$/.test(d) || /^0\d{7,10}$/.test(d))) { telefono = raw; break; }
      }
      // I suggerimenti in fondo pagina hanno prezzi, titoli e attributi propri.
      const testo = (document.body?.innerText || '').split(/^\s*Annunci simili\s*$/im, 1)[0];
      return { ld, telefono, titolo: document.querySelector('h1')?.innerText.trim(), flat: testo.replace(/\s+/g, ' ') };
    });
    const flat = data.flat;
    let prod = null;
    for (const b of data.ld) {
      const types = Array.isArray(b['@type']) ? b['@type'] : [b['@type']];
      if (types.includes('Product') || types.includes('SingleFamilyResidence') || types.includes('Apartment')) prod = b;
    }
    const desc = decodeEntities(prod?.description || '');
    const titolo = data.titolo || decodeEntities(prod?.name || '') || 'Immobile in vendita';
    const prezzoM = flat.match(/Prezzo:\s*([\d.]+)\s*€/i);
    const mqM = flat.match(/Metri quadri[^:]*:\s*([\d.]+)/i) || flat.match(/(\d+)\s*m²/);
    const tipoM = flat.match(/Tipo immobile:\s*([A-Za-zà ]+?)(?=\s+(?:Metri|Arredato|Classe|Comune|Quartiere|Prezzo|Inserzionista))/i);
    const comuneM = flat.match(/Comune\s+([A-Za-zàèéìòù' ]+?)(?=\s+Quartiere|\s+Descrizione|\s+Prezzo|$)/i);
    const quartiereM = flat.match(/Quartiere:\s*([A-Za-zàèéìòù'/ ]+?)(?=\s+Descrizione|\s+Prezzo|$)/i);
    const inserzM = flat.match(/Inserzionista:\s*(Agenzia|Privato)/i);
    const arredM = flat.match(/Arredato:\s*([A-Za-zà ]+?)(?=\s+Classe|\s+Comune|\s+Quartiere)/i);
    const apeM = flat.match(/Classe energetica:\s*([A-G][1-4]?)/i);
    const pubM = flat.match(/Pubblicato il\s+(\d{2}\/\d{2}\/\d{4})/i);
    const bagniM = flat.match(/(\d+)\s*bagn[io]/i) || desc.match(/(\d+)\s*bagn[io]/i);
    const localiM = flat.match(/con\s+(\d+)\s*local[ie]/i) || desc.match(/(\d+)\s*local[ie]/i);
    const pianoM = desc.match(/(?:al\s+)?(primo|secondo|terzo|quarto|quinto|sesto|ultimo|terra|rialzato|seminterrato|interrato)\s+piano/i);
    const indirizzoM = desc.match(/(?:Via|Viale|Piazza|Vicolo|Largo|Corso)\s+[A-Z][A-Za-zàèéìòù' ]{2,38}(?:\s+\d+)?/i);
    const fotoM = flat.match(/Galleria/) ? (prod?.image || '') : '';
    const isAsta = /asta|tribunale|rge\s*\d|nuda propriet/i.test(flat + ' ' + desc);

    const camere = bedroomsFromText(desc + ' ' + titolo);
    const pubDate = pubM ? pubM[1].split('/').reverse().join('-') : '';

    return {
      id: card.id,
      url: card.url,
      area: 'Bologna',
      titolo,
      comune: comuneM ? comuneM[1].trim() : '',
      provincia: 'BO',
      zona: quartiereM ? quartiereM[1].trim() : '',
      indirizzo: indirizzoM ? indirizzoM[0] : '',
      lat: null,
      lon: null,
      prezzo: prezzoM ? parseNum(prezzoM[1]) : null,
      tipologia: tipoM ? tipoM[1].trim() : 'Appartamento',
      locali: localiM ? parseNum(localiM[1]) : null,
      camere,
      bagni: bagniM ? parseNum(bagniM[1]) : null,
      superficieMq: mqM ? parseNum(mqM[1]) : null,
      piano: pianoM ? pianoM[1] : '',
      arredato: /arredato|parziale|completo/i.test(arredM?.[1] || '') && !/non arredato/i.test(arredM?.[1] || ''),
      stato: mapStato(statoFromText(desc)),
      ape: apeM ? apeM[1].toUpperCase() : '',
      // Bakeca espone solo il TIPO d'inserzionista ("Agenzia"/"Privato"), mai il
      // nome: il tipo è già in `privato`. "Agenzia (Bakeca)" era un nome inventato
      // e il sito lo mostrava come "Chiama Agenzia (Bakeca)", cioè il portale.
      agenzia: '',
      // Numero dell'inserzionista dal box annuncio; testo descrizione coperto dal fallback centrale.
      telefono: data.telefono || '',
      privato: inserzM ? inserzM[1] === 'Privato' : false,
      descrizione: desc,
      pubblicatoIl: pubDate,
      foto: typeof fotoM === 'string' ? fotoM : (fotoM?.[0] || ''),
      isAuction: isAsta,
    };
  },
};
