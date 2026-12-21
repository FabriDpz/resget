// Portale "colli" — fronte speciale Colli/Appennino BO+MO (decisione D15).
//
// NON è un sito esterno: è un adapter MULTI-FONTE che riusa le tecniche di
// parsing già verificate nel progetto (flatsearch: JSON-LD @graph +
// .meta-card__*; wikicasa: JSON-LD RealEstateListing/mainEntity; subito:
// #__NEXT_DATA__) puntandole sui 28 comuni collinari e sul budget del fronte
// (target 25.000 €, tetto 40.000 € — D24).
//
// SEPARAZIONE (vincolo esplicito dell'utente, 09/12):
//   - vive nella sua cartella e scrive solo in colli/output/;
//   - dichiara `profile: 'colli'`, che è l'UNICO segnale con cui core/runner.mjs
//     passa al ramo Colli (enrichColliAds → applyClimaAds/applyQuotaAds → applyColli);
//   - NON è registrato in run-all.mjs: il radar storico si lancia con
//     `npm run radar`, questo fronte con `npm run radar:colli`;
//   - nessun import dagli adapter storici (zero rischi di side-effect);
//     solo core/*.mjs e core/colli-*.mjs.
//
// Policy invariata (D4/D2): fail-closed su CAPTCHA/403/429, nessun
// aggiramento, ≤200 annunci/portale/run, ritmo lento con pause umane,
// coordinate MAI inventate (qui si legge solo il JSON-LD; il geocoding di
// fallback lo fa il runner).

import { sleep, rand, humanPause, checkBlocked, gotoResilient } from '../core/human.mjs';
import { mapStato, zonaFromDescrizione, bedroomsFromText } from '../core/schema.mjs';
import { detectAuction } from '../core/filters.mjs';
import {
  COMUNI_COLLI, PREZZO_MAX, PREZZO_TARGET, MQ_MIN, comuneColli,
} from '../core/colli-config.mjs';
import { getActiveProfile } from '../core/profile-context.mjs';

const FS_BASE = 'https://flatsearch.it';
const WC_BASE = 'https://www.wikicasa.it';

// ---------------------------------------------------------------------------
// Fonti: ogni sorgente ha un flag proprio, così una URL non ancora verificata
// resta SPENTA e documentata in strategia.md finché un probe non la conferma.
// ---------------------------------------------------------------------------
export const FONTI = {
  // VERIFICATA: slug municipality-* dei 16 comuni BO ricavati dai link reali in
  // flatsearch/probe/recon-filtri.json (55 link). price_max è onorato dal sito.
  // I 12 comuni MO NON hanno slug noto: serve un probe di
  // /properties/sale/province-modena (differito, vedi strategia.md).
  flatsearch: true,
  // NON VERIFICATA per il fronte: il path SEO /vendita-case/<comune>/
  // prezzo-fino-a-160000/ è verificato su Bologna, ma per 28 comuni servirebbe
  // un prezzo-fino-a-40000 (forma mai osservata) e la provincia di Modena.
  // Il parser di DETTAGLIO è pronto (province-agnostic) e si attiva qui.
  wikicasa: false,
  // NON VERIFICATA per il fronte: il listing di subito è LIST-ONLY da
  // #__NEXT_DATA__ con ricerca hard-coded su appartamenti/bologna; per il fronte
  // servirebbero i path per tipo immobile (case-indipendenti, rustici/casali,
  // ville) e la provincia MO. Sondata il 2026-12-09 con fetch diretto: 403
  // (WAF che blocca i client non-Playwright) → differita, mai aggirata (D4).
  subito: false,
};

// Slug flatsearch VERIFICATI (forma URL con %20: i trattini danno 404).
const FS_SLUG_BO = {
  'Sasso Marconi': 'sasso%20marconi',
  'Zola Predosa': 'zola%20predosa',
  'Casalecchio di Reno': 'casalecchio%20di%20reno',
  'Monte San Pietro': 'monte%20san%20pietro',
  'Valsamoggia': 'valsamoggia',
  'Pianoro': 'pianoro',
  'Monzuno': 'monzuno',
  'Marzabotto': 'marzabotto',
  "Ozzano dell'Emilia": "ozzano%20dell'emilia",
  'Monterenzio': 'monterenzio',
  'Loiano': 'loiano',
  'Monghidoro': 'monghidoro',
  'San Benedetto Val di Sambro': 'san%20benedetto%20val%20di%20sambro',
  'Castiglione dei Pepoli': 'castiglione%20dei%20pepoli',
  'Vergato': 'vergato',
  'Castel di Casio': 'castel%20di%20casio',
};

// Ordine di visita: prima i comuni più promettenti per il criterio climatico
// (alta collina/Appennino, dove luglio è ≥5 °C sotto Savena), poi gli altri.
const fsComuniDi = (c) => ({ name: c.name, provincia: c.provincia, slugUrl: FS_SLUG_BO[c.name] });
const FS_COMUNI_ALL = COMUNI_COLLI
  .filter((c) => c.provincia === 'BO' && FS_SLUG_BO[c.name])
  .map(fsComuniDi);

// D64 — parametri Colli del profilo attivo (se c'è), letti a runtime: il
// profilo riduce comuni/prezzo/superficie; senza profilo restano i default.
function colliRuntimeParams() {
  const p = getActiveProfile();
  const pr = p && p.kind === 'colli' ? (p.params || {}) : {};
  const slug = (x) => String(x || '').trim().toLowerCase();
  const ammessi = Array.isArray(pr.comuni) && pr.comuni.length
    ? new Set(pr.comuni.map(slug))
    : null;
  const comuniFronte = ammessi
    ? COMUNI_COLLI.filter((c) => ammessi.has(slug(c.slug)) || ammessi.has(slug(c.name)))
    : COMUNI_COLLI;
  const fsComuni = FS_COMUNI_ALL.filter((c) => !ammessi || ammessi.has(slug(c.name)) || ammessi.has(slug(c.slug)));
  return {
    comuniFronte,
    fsComuni: fsComuni.length ? fsComuni : FS_COMUNI_ALL,
    prezzoMax: Number.isFinite(Number(pr.prezzoMax)) && Number(pr.prezzoMax) > 0 ? Number(pr.prezzoMax) : PREZZO_MAX,
    mqMin: Number.isFinite(Number(pr.mqMin)) && Number(pr.mqMin) > 0 ? Number(pr.mqMin) : MQ_MIN,
  };
}

const MAX_PAGINE_PER_COMUNE = 2;  // ritmo D4: a ≤30k le liste sono cortissime
                                  // (2 pag × 16 comuni = 32 pagine, sotto il tetto D4 di 40)
const MAX_CARDS_COLLI = 150;      // sotto il tetto D4 di 200 annunci/run

// Tipologie che sul fronte sono rumore (terreni, annessi, autorimesse):
// scartate sulla card, prima di spendere un dettaglio.
const NON_RESIDENZIALI = /\b(terreno|terreni|lotto\s+edificab|capannone|magazzino|box\s+auto|garage|posto\s+auto|locale\s+commerciale|ufficio|negozio|attività\s+commercial|laboratorio|opificio|capanna|stalla)\b/i;

// Prezzo implausibile per una VENDITA anche sul fronte: sotto i 1.000 € è un
// affitto mis-label o un dato errato. Il floor storico del radar (15.000 €)
// qui NON esiste: la fascia 1.000-40.000 € è esattamente il target dell'utente.
const PREZZO_MIN_PLAUSIBILE = 1000;

function parseNum(s) {
  const clean = String(s == null ? '' : s).replace(/[^\d.,]/g, '');
  if (!clean) return null;
  const n = parseInt(clean.split(',')[0].replace(/\./g, ''), 10);
  return Number.isNaN(n) ? null : n;
}
const firstVal = (x) => (Array.isArray(x) ? x[0] : x);

function statoFromText(text) {
  const t = String(text || '').toLowerCase();
  if (/da ristrutturare|da restaurare|da rimodernare|da sistemare|da riammodernare/.test(t)) return 'Da ristrutturare';
  if (/ristrutturat[ao]|pari al nuovo|nuova costruzione|recente costruzione/.test(t)) return 'Ottimo / Ristrutturato';
  if (/buono stato|abitabile|buone condizioni|discrete condizioni|discreto stato/.test(t)) return 'Buono / Abitabile';
  return '';
}

// Comune del fronte riconosciuto da una stringa qualunque del portale
// ("Zocca", "Zocca (MO)", "Vendita casa a Vergato"). Ritorna l'oggetto canonico
// di colli-config o null: il gate hard "comune ammesso" resta centrale
// (applyColli), qui si normalizza e si scarta ciò che è fuori dal fronte.
export function pickComuneColli(candidates) {
  return pickComuneColliIn(candidates, colliRuntimeParams().comuniFronte);
}

function pickComuneColliIn(candidates, comuniFronte = COMUNI_COLLI) {
  const ammessi = new Set(comuniFronte.map((c) => c.name));
  for (const raw of candidates) {
    const s = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!s) continue;
    const hit = comuneColli(s.replace(/\s*\((?:BO|MO|Bologna|Modena)\)\s*$/i, '').trim());
    if (hit && ammessi.has(hit.name)) return hit;
    for (const c of comuniFronte) {
      if (s.toLowerCase().includes(c.name.toLowerCase())) return c;
    }
  }
  return null;
}

function probeListingUrl() {
  const r = colliRuntimeParams();
  const c = r.fsComuni[0] || FS_COMUNI_ALL[0];
  return `${FS_BASE}/properties/sale/province-bologna/municipality-${c.slugUrl}?price_max=${r.prezzoMax}&ordering=-updated_at`;
}

const probeListingUrlDefault = probeListingUrl();

export default {
  id: 'colli',
  name: 'Colli BO/MO',
  // Attiva il ramo Colli nel runner. Nessun altro adapter lo dichiara.
  profile: 'colli',
  pace: { minMs: 3000, reason: 'fronte speciale: poche pagine, ritmo prudente (D4)' },

  // Asserzioni per `npm run probe:verify -- --id colli --live` (architettura D9).
  // Punta sulla fonte primaria attiva: il primo comune flatsearch del fronte.
  probeChecks: {
    get listingUrl() { return probeListingUrl(); },
    cardSelectors: ['a[href*="/property/"]'],
    linkPattern: '\\/property\\/[0-9a-f-]{36}',
    minLinks: 1,
    detailChecks: { jsonLdType: 'RealEstateListing' },
  },

  async collectListings(page, { log, maxAds, dismissCookies }) {
    const budget = Math.min(Number(maxAds) || MAX_CARDS_COLLI, MAX_CARDS_COLLI);
    const cards = [];
    const seen = new Set();
    const attive = Object.keys(FONTI).filter((k) => FONTI[k]);
    const rp = colliRuntimeParams();
    log(`[colli] fonti attive: ${attive.join(', ') || '(nessuna)'} | comuni fronte ${rp.comuniFronte.length} (flatsearch: ${rp.fsComuni.length}) | budget ${budget} card, prezzo ≤ ${rp.prezzoMax.toLocaleString('it-IT')} €`);
    if (!attive.length) {
      log('[colli] Nessuna fonte attiva: run vuoto. Vedi colli/strategia.md per le URL differite.');
      return cards;
    }
    if (FONTI.flatsearch) await collectFlatsearch(page, { log, dismissCookies, cards, seen, budget, rp });
    if (FONTI.wikicasa) await collectWikicasa(page, { log, dismissCookies, cards, seen, budget });
    if (FONTI.subito) await collectSubito(page, { log, dismissCookies, cards, seen, budget });
    log(`[colli] Raccolta conclusa: ${cards.length} card (${[...new Set(cards.map((c) => c.area))].length} comuni)`);
    return cards;
  },

  // Il routing sul dettaglio usa card.fonte: ogni sorgente ha il suo parser.
  async scrapeDetail(page, card, ctx) {
    if (card.fonte === 'wikicasa') return detailWikicasa(page, card, ctx);
    if (card.fonte === 'subito') return detailSubito(page, card, ctx);
    return detailFlatsearch(page, card, ctx);
  },
};

// ===========================================================================
// FLATSEARCH — listing per comune + dettaglio JSON-LD (parser verificato)
// ===========================================================================
async function collectFlatsearch(page, { log, dismissCookies, cards, seen, budget, rp = colliRuntimeParams() }) {
  for (const c of rp.fsComuni) {
    if (cards.length >= budget) break;
    let pageNum = 1;
    let declaredTotal = null;
    while (pageNum <= MAX_PAGINE_PER_COMUNE && cards.length < budget) {
      // surface_min NON imposto: sul fronte i mq dichiarati sono spesso assenti
      // o sottostimati (rustici/porzioni di casa) e un taglio server-side
      // nasconderebbe annunci buoni. Il filtro authoritative è applyColli
      // (≥40 mq solo se noti). price_max invece è onorato dal sito.
      const url = `${FS_BASE}/properties/sale/province-bologna/municipality-${c.slugUrl}`
        + `?price_max=${rp.prezzoMax}&ordering=-updated_at${pageNum > 1 ? `&page=${pageNum}` : ''}`;
      const resp = await gotoResilient(page, url, { log, baseWait: 25000 });
      await dismissCookies(page);
      await humanPause(2200, 3600);
      await checkBlocked(page, resp);

      const rows = await page.evaluate(() => {
        const out = [];
        const seenIds = new Set();
        for (const a of document.querySelectorAll('a[href*="/property/"]')) {
          const href = a.getAttribute('href') || '';
          const id = (href.match(/\/property\/([0-9a-f-]{36})/) || [])[1];
          if (!id || seenIds.has(id)) continue;
          // risalgo al contenitore che espone prezzo E m² (la card completa)
          let box = a;
          for (let i = 0; i < 8 && box.parentElement; i++) {
            box = box.parentElement;
            const t = box.innerText || '';
            if (/€/.test(t) && /m²/.test(t)) break;
          }
          const txt = (box.innerText || '').replace(/\s+/g, ' ');
          if (!/€/.test(txt)) continue;
          seenIds.add(id);
          const title = box.querySelector('h3')?.textContent?.replace(/\s+/g, ' ').trim() || '';
          out.push({ id, txt: txt.slice(0, 400), title });
        }
        const bodyTxt = document.body?.innerText || '';
        const counter = (bodyTxt.match(/Risultati\s*[\d.-]+\s*di\s*([\d.]+)/i) || [])[1] || '';
        return { out, counter, empty: /nessun\s+(?:annuncio|risultato)/i.test(bodyTxt) };
      });

      if (rows.counter) declaredTotal = parseNum(rows.counter);
      let added = 0, skipPrice = 0, skipType = 0, skipAsta = 0;
      for (const r of rows.out) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        const price = parseNum((r.txt.match(/€\s?([\d.]+)/) || [])[1]);
        if (price === null || price < PREZZO_MIN_PLAUSIBILE || price > rp.prezzoMax) { skipPrice++; continue; }
        if (NON_RESIDENZIALI.test(r.title)) { skipType++; continue; }
        if (detectAuction({ titolo: r.title, descrizione: r.txt })) { skipAsta++; continue; }
        cards.push({
          id: r.id, url: `${FS_BASE}/property/${r.id}`, area: c.name,
          price: String(price), title: r.title, txt: r.txt, fonte: 'flatsearch',
        });
        added++;
        if (cards.length >= budget) break;
      }
      log(`[colli/flatsearch] ${c.name} pag ${pageNum}: +${added} (tot ${cards.length}${declaredTotal != null ? `/${declaredTotal}` : ''}, ${skipPrice} prezzo, ${skipType} non res., ${skipAsta} aste)`);
      if (rows.out.length === 0 || rows.empty) break;
      if (declaredTotal !== null && pageNum * 20 >= declaredTotal) break;
      pageNum++;
      await sleep(rand(2400, 4200));
    }
    await sleep(rand(1800, 3200));
  }
}

async function detailFlatsearch(page, card, { log, dismissCookies }) {
  const resp = await gotoResilient(page, card.url, { log, baseWait: 20000 });
  await dismissCookies(page);
  await humanPause(1800, 3000);
  await checkBlocked(page, resp);

  const d = await page.evaluate(() => {
    const meta = {};
    const labels = document.querySelectorAll('.meta-card__label');
    const values = document.querySelectorAll('.meta-card__value');
    for (let i = 0; i < labels.length && i < values.length; i++) {
      meta[(labels[i].textContent || '').replace(/\s+/g, ' ').trim()] =
        (values[i].textContent || '').replace(/\s+/g, ' ').trim();
    }
    // @graph contiene anche Organization/WebSite: si cerca il nodo per @type.
    let ld = null;
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const j = JSON.parse(s.textContent || '');
        const graph = Array.isArray(j) ? j : (j['@graph'] || [j]);
        const hit = graph.find((n) => n && ['RealEstateListing', 'Product', 'Residence', 'House', 'Apartment', 'SingleFamilyResidence'].includes(n['@type']));
        if (hit) { ld = hit; break; }
      } catch { /* JSON-LD parziale: si usa il testo */ }
    }
    const title = document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim() || '';
    const desc = document.querySelector('.property-description, [class*="description"]')?.innerText?.replace(/\s+/g, ' ').trim() || '';
    const bodyTxt = (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 12000);
    const fonti = Array.from(document.querySelectorAll('.property-detail-sources__name'))
      .map((e) => (e.textContent || '').trim()).filter(Boolean);
    const agenzia = document.querySelector('.property-detail-agency')?.textContent?.replace(/\s+/g, ' ').trim() || '';
    const foto = Array.from(document.querySelectorAll('img[src], img[data-src]'))
      .map((i) => i.getAttribute('src') || i.getAttribute('data-src') || '')
      .filter((u) => /^https?:\/\//i.test(u));
    return { meta, ld, title, desc, bodyTxt, fonti, agenzia, foto: Array.from(new Set(foto)).slice(0, 5), url: location.href };
  });

  const ld = d.ld || {};
  const about = ld.about || ld.mainEntity || {};
  const geo = ld.geo || about.geo || {};
  const offers = ld.offers || about.offers || {};
  const address = ld.address || about.address || {};
  const meta = d.meta || {};

  const prezzo = parseNum(offers.price ?? meta.Prezzo ?? meta['Prezzo (€)'] ?? card.price);
  const mq = parseNum(about.floorSize?.value ?? ld.floorSize?.value ?? meta.Superficie);
  const comune = pickComuneColli([
    address.addressLocality, meta.Comune, meta.Città, d.title, card.area,
  ]);

  // Gate geografico del fronte: un annuncio fuori dai 28 comuni non è
  // recuperabile (flatsearch aggrega tutta la provincia) → scartato subito.
  if (!comune) {
    log(`  [colli/flatsearch] ${card.id}: fuori dal fronte (${address.addressLocality || meta.Comune || card.area || 'n/d'}) → scartato`);
    return null;
  }

  const descrizione = [d.title, d.desc, d.bodyTxt].filter(Boolean).join('\n');
  const testoBasso = descrizione.toLowerCase();
  const fuori = scartoTestuale({ titolo: d.title, descrizione, prezzo, mq });
  if (fuori) { log(`  [colli/flatsearch] ${card.id}: scartato (${fuori})`); return null; }

  const locali = parseNum(meta.Locali ?? about.numberOfRoomsTotal ?? about.numberOfRooms);
  const camere = parseNum(meta.Camere ?? meta['Camere da letto'] ?? about.numberOfBedrooms)
    ?? bedroomsFromText(descrizione, locali);
  const bagni = parseNum(meta.Bagni ?? about.numberOfBathroomsTotal);
  const tipologia = String(meta.Tipologia || firstVal(about['@type']) || firstVal(ld['@type']) || '');
  const statoRaw = String(meta.Condizioni || meta.Stato || meta['Stato immobile'] || '') || statoFromText(descrizione);

  return {
    id: card.id,
    url: d.url || card.url,
    area: comune.name,
    titolo: d.title || card.title,
    comune: comune.name,
    provincia: comune.provincia,
    zona: String(meta.Zona || meta['Indirizzo'] || address.streetAddress || '') || zonaFromDescrizione(descrizione),
    indirizzo: String(address.streetAddress || ''),
    // Coordinate SOLO dal JSON-LD (D2: mai regex libere sull'HTML, che su
    // flatsearch matchano "F-lat-search" e producono posizioni FALSE).
    lat: Number.isFinite(Number(geo.latitude)) ? Number(geo.latitude) : null,
    lon: Number.isFinite(Number(geo.longitude)) ? Number(geo.longitude) : null,
    prezzo: prezzo ?? null,
    tipologia,
    locali: locali ?? null,
    camere: camere ?? null,
    bagni: bagni ?? null,
    superficieMq: mq ?? null,
    piano: String(meta.Piano || ''),
    stato: mapStato(statoRaw),
    ape: String(meta['Classe energetica'] || ''),
    riscaldamento: String(meta.Riscaldamento || ''),
    agenzia: d.agenzia || String(offers.seller?.name || ''),
    privato: !d.agenzia && !offers.seller,
    descrizione,
    fotoLista: d.foto,
    // portali d'origine (Subito, Immobiliare.it, …): informativo per il sito.
    // `fonteAggregata` è volutamente ASSENTE: il runner lo userebbe per la
    // verifica live delle origini, che sul fronte aprirebbe decine di pagine su
    // portali terzi (ritmo D4). I link d'origine restano visibili nel dettaglio.
    portaliOrigine: d.fonti,
    fonte: 'flatsearch',
  };
}

// ===========================================================================
// WIKICASA — parser dettaglio pronto (province-agnostic), listing DIFFERITO
// ===========================================================================
function findListingNode(ld) {
  for (const block of ld) {
    const nodes = block['@graph'] || [block];
    for (const n of nodes) {
      const types = Array.isArray(n['@type']) ? n['@type'] : [n['@type']];
      if ((types.includes('RealEstateListing') || types.includes('Product')) && (n.mainEntity || n.offers)) return n;
    }
  }
  return null;
}

async function collectWikicasa(page, { log, cards, seen, budget }) {
  // Attivabile solo dopo la verifica della forma URL (prezzo-fino-a-40000 e
  // provincia di Modena): vedi colli/strategia.md. Nessun tentativo cieco.
  log('[colli/wikicasa] listing differito (URL non verificata per il fronte): nessuna raccolta');
  return cards;
}

async function detailWikicasa(page, card, { log, dismissCookies }) {
  const resp = await gotoResilient(page, card.url, { log, baseWait: 25000 });
  await dismissCookies(page);
  await humanPause(2000, 3500);
  await checkBlocked(page, resp);
  const data = await page.evaluate(() => {
    const ld = [];
    document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
      try { ld.push(JSON.parse(s.textContent)); } catch { /* parziale */ }
    });
    return { ld, bodyText: (document.body?.innerText || '').replace(/\s+/g, ' ') };
  });
  const node = findListingNode(data.ld);
  if (!node) return null;
  const me = node.mainEntity || {};
  const offers = node.offers || {};
  const addr = me.address || {};
  const geo = me.geo || {};
  const desc = node.description || '';
  const body = data.bodyText;

  const comune = pickComuneColli([addr.addressLocality, node.name, card.area]);
  if (!comune) { log(`  [colli/wikicasa] ${card.id}: fuori dal fronte (${addr.addressLocality || 'n/d'}) → scartato`); return null; }

  const prezzo = parseNum(offers.price);
  const mq = Number.isFinite(Number(me.floorSize?.value)) ? Number(me.floorSize.value) : null;
  const fuori = scartoTestuale({ titolo: node.name, descrizione: `${node.name}\n${desc}\n${body}`, prezzo, mq });
  if (fuori) { log(`  [colli/wikicasa] ${card.id}: scartato (${fuori})`); return null; }

  const bagniM = body.match(/(\d+)\s*Bagno/i);
  const ordPiano = 'primo|secondo|terzo|quarto|quinto|sesto|settimo|ottavo|nono|decimo|ultimo|terra|rialzato|seminterrato|interrato';
  const pianoM = desc.match(new RegExp(`(?:al\\s+)?(${ordPiano})\\s+piano`, 'i'))
    || desc.match(new RegExp(`\\bpiano\\s+(${ordPiano})\\b`, 'i'));
  const apeM = body.match(/Classe\s+Energetica\s*([A-G][1-4]?)/i) || desc.match(/classe\s+energetica\s*([A-G][1-4]?)/i);

  return {
    id: card.id,
    url: card.url,
    area: comune.name,
    titolo: node.name || `${firstVal(me['@type']) || 'Immobile'} in vendita`,
    comune: comune.name,
    provincia: comune.provincia,
    zona: zonaFromDescrizione(desc),
    indirizzo: String(addr.streetAddress || ''),
    lat: Number.isFinite(Number(geo.latitude)) ? Number(geo.latitude) : null,
    lon: Number.isFinite(Number(geo.longitude)) ? Number(geo.longitude) : null,
    prezzo: prezzo ?? null,
    tipologia: firstVal(me['@type']) || '',
    locali: me.numberOfRooms ?? null,
    camere: me.numberOfBedrooms ?? null,
    bagni: me.numberOfBathroomsTotal ?? (bagniM ? parseInt(bagniM[1], 10) : null),
    superficieMq: mq,
    piano: pianoM ? pianoM[1] : '',
    stato: mapStato(statoFromText(desc)),
    ape: apeM ? apeM[1].toUpperCase() : '',
    agenzia: offers.seller?.name || offers.offeredBy?.name || '',
    privato: !offers.seller && !offers.offeredBy,
    telefono: String(firstVal(offers.seller?.telephone) || firstVal(offers.offeredBy?.telephone) || '').trim(),
    descrizione: desc,
    fotoLista: (Array.isArray(node.image) ? node.image : [node.image])
      .map((im) => (typeof im === 'string' ? im : (im?.url || im?.contentUrl || '')))
      .filter((u) => /^https?:\/\//i.test(u)).slice(0, 5),
    fonte: 'wikicasa',
  };
}

// ===========================================================================
// SUBITO — listing/dettaglio DIFFERITI (LIST-ONLY da #__NEXT_DATA__)
// ===========================================================================
async function collectSubito(page, { log, cards, seen, budget }) {
  log('[colli/subito] listing differito (path per tipo immobile e provincia MO non verificati): nessuna raccolta');
  return cards;
}

async function detailSubito(page, card, { log }) {
  // LIST-ONLY: su subito i dati della card SONO il dettaglio, ma per il fronte
  // servono i criteri testuali (camper/orto/ingresso indipendente) che stanno
  // nel testo lungo → quando la fonte verrà attivata si leggerà qui.
  log(`  [colli/subito] ${card.id}: fonte non attiva`);
  return null;
}

// ===========================================================================
// Scarto sul dettaglio (dati authoritative) — mai `fuoriTargetMq`
// ===========================================================================
// Nota separazione: il runner scarta post-dettaglio gli annunci con
// `fuoriTargetMq` (rete del radar per mq < 20, minimo MIC D27). Questo adapter NON lo
// imposta mai: i mq mancanti restano "in valutazione" (fail-open D2) e il
// criterio hard "superficie ≥ 40 mq (se nota)" vive in applyColli.
function scartoTestuale({ titolo, descrizione, prezzo, mq, prezzoMax = PREZZO_MAX, mqMin = MQ_MIN } = {}) {
  const t = `${titolo || ''}\n${descrizione || ''}`;
  const tl = t.toLowerCase();
  if (/\b(affitto|locazione|mensile|al mese)\b/.test(tl) && !/\b(vendita|vendesi|in vendita)\b/.test(tl)) return 'affitto';
  if (/nuda\s+proprietà|nuda\s+proprieta|usufrutto/.test(tl)) return 'nuda proprietà';
  if (detectAuction({ titolo, descrizione })) return 'asta';
  if (NON_RESIDENZIALI.test(t)) return 'non residenziale';
  if (/\bseminterrato\b|\bpiano\s+interrato\b/.test(tl) && !/\b(fuori\s+terra|rialzato)\b/.test(tl)) return 'seminterrato';
  if (prezzo != null && prezzo > prezzoMax) return `prezzo ${prezzo} € > ${prezzoMax} €`;
  if (prezzo != null && prezzo < PREZZO_MIN_PLAUSIBILE) return `prezzo ${prezzo} € implausibile per una vendita`;
  if (mq != null && mq > 0 && mq < mqMin) return `superficie ${mq} mq < ${mqMin} mq`;
  return null;
}

export { FS_COMUNI_ALL as FS_COMUNI, NON_RESIDENZIALI, PREZZO_MIN_PLAUSIBILE, scartoTestuale, PREZZO_TARGET, colliRuntimeParams, probeListingUrlDefault };
