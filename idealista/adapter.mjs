// Adattatore idealista.it — Playwright (headed, profilo persistente).
// Listing: /vendita-case/{provincia}/{comune}/ con paginazione lista-N.htm.
//   Card: article.item[data-element-id] → a.item-link (/immobile/{id}/),
//   .item-price, .item-price-by-area, .item-detail-char, .item-description.
// Dettaglio: lista .details-property-feature (mq, locali, bagni, stato, piano,
//   ascensore, APE, riscaldamento, cantina…) + descrizione + mappa (lat/lon).
// Nessun JSON-LD: parsing DOM + testo. Anti-bot: fail-closed (policy §8).

import { sleep, rand, humanPause, checkBlocked, gotoResilient } from '../core/human.mjs';
import { mapStato, bedroomsFromText } from '../core/schema.mjs';
import { microzonaDaSlug } from '../core/microzone.mjs';
import { getPortalSearchFilters } from '../core/portal-search-config.mjs';
const { maxPrice: MAX_PREZZO, minAreaSqm: MIN_MQ } = getPortalSearchFilters('idealista');


const BASE = 'https://www.idealista.it';
// Slug col TRATTINO (provincia-comune), scoperto col browser agent-controlled.
const COMUNI = [
  { slug: 'bologna-bologna', name: 'Bologna' },
  { slug: 'bologna-pianoro', name: 'Pianoro' },
  { slug: 'bologna-san-lazzaro-di-savena', name: 'San Lazzaro di Savena' },
];
// Filtro prezzo via URL "con-prezzo_N" (token verificato con Max 160.000;
// la raccolta ora usa 170.000). NON usare "con-prezzo-massimo_" (404).
// 142 annunci ≤160k a Bologna nel probe storico (22/11).
// Filtro superficie: token SEO "dimensione_N" = MINIMO mq (verificato browser
// reale 22/11 dai link preset del dropdown Dimensione: dimensione_N=min,
// dimensione-max_N=max; 142→81 con dimensione_40). "dimensione-da_40" dà 404.
// dimensione_20: minimo MIC (D18); BIG/SMA 45 m² filtrati a valle. Token non
// preset: se il portale lo rifiuta (404) la zona è saltata fail-closed (D4),
// da verificare al primo run live.
// Filtro anche client-side su .item-price come rete di sicurezza.
const FILTRI_PATH = `con-prezzo_${MAX_PREZZO},dimensione_${MIN_MQ}`;

function parsePrice(txt) {
  const m = String(txt || '').replace(/\./g, '').match(/(\d{3,})/);
  return m ? parseInt(m[1], 10) : null;
}
// Numero da link tel: già nel DOM: niente click "chiama/mostra numero" (D4).
function telDaHref(h) {
  if (!h) return '';
  let s = String(h);
  try { s = decodeURIComponent(s); } catch { /* href malformato */ }
  return s.replace(/^tel:/i, '').replace(/[\s.\-()/]/g, '');
}
function statoFromText(t) {
  t = String(t || '').toLowerCase();
  if (/da ristrutturare|da restaurare|da rimodernare|da sistemare/.test(t)) return 'Da ristrutturare';
  if (/ristrutturat[ao]|pari al nuovo|ottimo stato|nuovo/.test(t)) return 'Ottimo / Ristrutturato';
  if (/buono stato|abitabile|buone condizioni|discreto/.test(t)) return 'Buono / Abitabile';
  return '';
}

export default {
  id: 'idealista',
  name: 'Idealista',

  probeChecks: {
    listingUrl: `https://www.idealista.it/vendita-case/bologna-bologna/${FILTRI_PATH}/`,
    cardSelectors: ['article.item[data-element-id] a.item-link'],
    linkPattern: '\\/immobile\\/\\d+',
    minLinks: 3,
  },

  async collectListings(page, { log, maxAds, dismissCookies }) {
    const cards = [];
    const seen = new Set();
    // Zone (microzone) scoperte nelle pagine comunali: i link di zona di
    // idealista sono già nella pagina FILTRATA e portano gli stessi token
    // (verificato live 09/12 con cap 160k: /vendita-case/bologna/{zona}/con-prezzo_N,
    // dimensione_40/; ora il cap è 170k e dimensione_20, minimo MIC D18). La scoperta quindi
    // NON costa richieste HTTP extra.
    const zonePerComune = new Map();   // c.slug -> [{ zona, microzona }]
    // Budget della passata microzone: ≤12 pagine in tutto (1 per zona, 2 solo se
    // la prima è piena) per restare dentro le ≤40 pagine/portale/run (D4).
    const MAX_PAGINE_MICROZONE = 12;
    const MAX_PAGINE_PER_ZONA = 2;
    let pagineMicrozone = 0;

    // Raccoglie le card di un listing paginato. Ritorna le pagine consumate.
    // baseUrl: URL della pagina 1; slugComune: slug idealista del comune
    //   ('bologna'|'pianoro'|'san-lazzaro-di-savena') per riconoscere i link di
    //   zona; area: nome del comune (provenienza/fallback `comune` nel dettaglio);
    // micro: etichetta di log della query (comune o "Comune/zona");
    // maxPages: tetto pagine di questa query.
    async function sfoglia(baseUrl, slugComune, area, micro, maxPages) {
      let pageNum = 1;
      let usate = 0;
      while (pageNum <= maxPages && cards.length < maxAds) {
        // pag 1 = URL base; pag N = {baseUrl}lista-N.htm (token filtri preservati)
        const pageUrl = pageNum === 1 ? baseUrl : `${baseUrl}lista-${pageNum}.htm`;
        const resp = await gotoResilient(page, pageUrl, { log, baseWait: 25000 });
        usate++;
        await dismissCookies(page);
        await humanPause(2500, 4200);
        // Fail-closed (D4) PRIMA di ogni altra valutazione dello status: un 403/429
        // o una challenge si fermano qui, non vengono "saltati" come zona assente.
        await checkBlocked(page, resp);
        if (resp && resp.status() === 404) {
          // Zona inesistente per il portale: non è un blocco (D4), si salta.
          log(`[idealista] ${micro}: HTTP 404 su ${pageUrl} → zona saltata`);
          return usate;
        }
        // Fallback "risultati ampliati": il portale ha allargato l'area, quegli
        // annunci non sono della zona chiesta → la query di MICROZONA va saltata
        // (D4). Vale solo per le microzone (micro !== area): sulla passata
        // comunale il comportamento preesistente resta invariato.
        if (micro !== area) {
          const ampliati = await page.evaluate(() => {
            const t = (document.body?.innerText || '').slice(0, 4000);
            return /abbiamo ampliato|allargato la ricerca|nessuna corrispondenza esatta|non abbiamo trovato annunci/i.test(t);
          });
          if (ampliati) {
            log(`[idealista] ${micro}: risultati ampliati/assenti → zona saltata (nessun annuncio esatto)`);
            return usate;
          }
        }
        const rows = await page.evaluate(() =>
          [...document.querySelectorAll('article.item[data-element-id]')].map((a) => {
            const id = a.getAttribute('data-element-id');
            const link = a.querySelector('a.item-link, a[href*="/immobile/"]');
            const prof = a.getAttribute('data-is-professional-ad');
            const price = a.querySelector('.item-price')?.textContent?.trim() || '';
            return {
              id,
              url: link ? link.href.split('#')[0].split('?')[0] : null,
              privato: prof === 'false',
              price,
            };
          })
        );
        let added = 0;
        let skippedPrice = 0;
        for (const r of rows) {
          if (!r.id || !r.url || seen.has(r.id)) continue;  // dedup: stesso Set per comune e zona
          seen.add(r.id);
          const p = parsePrice(r.price);
          if (p !== null && p > MAX_PREZZO) { skippedPrice++; continue; }
          cards.push({ id: r.id, url: r.url, area, microzona: micro, privato: r.privato });
          added++;
          if (cards.length >= maxAds) break;
        }
        log(`[idealista] ${micro} pag ${pageNum}: +${added} (tot ${cards.length}, ${skippedPrice} oltre budget)`);
        if (rows.length === 0) break;
        // Prima pagina della passata COMUNALE: raccogli i link di zona (nessuna
        // richiesta extra: sono già nel DOM della pagina filtrata).
        if (pageNum === 1 && micro === area) {
          const seg = slugComune;
          const hrefs = await page.evaluate(() =>
            [...document.querySelectorAll('a[href*="/vendita-case/"]')].map((a) => a.href));
          const trovate = [];
          for (const h of hrefs) {
            const m = h.match(new RegExp(`^${BASE}/vendita-case/${seg}/([a-z0-9-]+?)/`));
            if (!m) continue;
            const mz = microzonaDaSlug(m[1], seg);
            if (mz && !trovate.some((t) => t.zona === m[1])) trovate.push({ zona: m[1], microzona: mz.nome });
          }
          if (trovate.length) {
            zonePerComune.set(seg, trovate);
            log(`[idealista] ${area}: ${trovate.length} zone/microzone interrogabili (${trovate.map((t) => t.zona).join(', ')})`);
          } else {
            log(`[idealista] ${area}: nessun link di zona interrogabile → microzone non supportate qui`);
          }
        }
        const hasNext = await page.evaluate((n) =>
          [...document.querySelectorAll('a[href]')].some((a) => a.href.includes(`lista-${n + 1}.htm`)), pageNum);
        if (!hasNext) break;
        pageNum++;
        await sleep(rand(3000, 5500));
      }
      return usate;
    }

    // ── Passata 1: query comunale (invariata) ──
    for (const c of COMUNI) {
      const seg = c.slug.replace(/^bologna-/, '');   // 'bologna', 'pianoro', 'san-lazzaro-di-savena'
      const baseUrl = `${BASE}/vendita-case/${c.slug}/${FILTRI_PATH}/`;
      log(`[idealista] Area ${c.name}: ${baseUrl}`);
      await sfoglia(baseUrl, seg, c.name, c.name, 15);
      await sleep(rand(2500, 4500));
    }

    // ── Passata 2: microzone scoperte sopra (dopo quella comunale) ──
    if (cards.length >= maxAds) {
      log('[idealista] microzone: budget maxAds già raggiunto nella passata comunale → passata saltata');
    } else {
      for (const [seg, zone] of zonePerComune) {
        // `area` resta il NOME del comune: idealista la usa come fallback di
        // `comune` nel dettaglio, quindi non può diventare lo slug della zona.
        const nomeComune = COMUNI.find((x) => x.slug.replace(/^bologna-/, '') === seg)?.name || seg;
        for (const z of zone) {
          if (cards.length >= maxAds || pagineMicrozone >= MAX_PAGINE_MICROZONE) break;
          // Stessi token di filtro della query comunale: l'URL di zona li espone
          // già, qui li ricostruiamo per non dipendere dalla forma del link.
          const urlZona = `${BASE}/vendita-case/${seg}/${z.zona}/${FILTRI_PATH}/`;
          log(`[idealista] Microzona ${z.zona} (${z.microzona}): ${urlZona}`);
          pagineMicrozone += await sfoglia(urlZona, seg, nomeComune, `${nomeComune}/${z.zona}`, MAX_PAGINE_PER_ZONA);
          await humanPause(2500, 4500);   // pausa umana tra una microzona e l'altra
        }
        if (cards.length >= maxAds || pagineMicrozone >= MAX_PAGINE_MICROZONE) break;
      }
      log(`[idealista] microzone: ${pagineMicrozone} pagine extra (tetto ${MAX_PAGINE_MICROZONE}), tot ${cards.length} card`);
    }
    return cards;
  },

  async scrapeDetail(page, card, { log, dismissCookies }) {
    const resp = await gotoResilient(page, card.url, { log, baseWait: 20000 });
    await dismissCookies(page);
    await humanPause(2200, 3800);
    await checkBlocked(page, resp);
    const data = await page.evaluate(() => {
      const body = (document.body?.innerText || '').replace(/\s+/g, ' ');
      const title = document.querySelector('h1, .main-info__title')?.textContent?.replace(/\s+/g, ' ').trim() || '';
      const priceTxt = document.querySelector('.info-data-price, .price, .item-price')?.textContent || '';
      const priceMqTxt = document.querySelector('.item-price-by-area, .price-by-area')?.textContent || '';
      // Caratteristiche strutturate
      const features = [...document.querySelectorAll('.details-property-feature, .details-property li, .info-features li, .details-property_features li')]
        .map((li) => li.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean);
      // Descrizione dell'inserzionista
      const descEl = document.querySelector('.comment, .adCommentsLanguage, [class*="description"] .expandable, .description');
      const descrizione = (descEl?.textContent || '').replace(/\s+/g, ' ').trim();
      // Agenzia / privato
      const agencyEl = document.querySelector('.professional-name, .advertiser-name, [class*="professional"] a, .commercial-name');
      const agenzia = agencyEl?.textContent?.replace(/\s+/g, ' ').trim() || '';
      // Telefono: solo link tel: nel blocco INSERZIONISTA, MAI il primo tel:
      // globale (le schede "consulenza aste" hanno il call center del servizio,
      // non dell'agenzia: caso 09/12, +390640061824 su 9 annunci diversi).
      const advBox = document.querySelector('.advertiser-info, .professional-banner, [class*="advertiser"], [class*="professional-name"]')?.closest('div, section, aside') || null;
      const telHref = advBox?.querySelector('a[href^="tel:"]')?.getAttribute('href') || '';
      // Coordinate dalla mappa (data attributi o script)
      let lat = null, lon = null;
      const mapEl = document.querySelector('[data-lat], [data-latitude], #map, .map-container');
      if (mapEl) {
        lat = parseFloat(mapEl.getAttribute('data-lat') || mapEl.getAttribute('data-latitude')) || null;
        lon = parseFloat(mapEl.getAttribute('data-lng') || mapEl.getAttribute('data-longitude')) || null;
      }
      if (lat == null) {
        const m = body.match(/"latitude"\s*:\s*([-\d.]+)\s*,\s*"longitude"\s*:\s*([-\d.]+)/);
        if (m) { lat = parseFloat(m[1]); lon = parseFloat(m[2]); }
      }
      // Foto principale: MAI il logo/placeholder SVG (i selettori img generici
      // lo catturavano: 108 annunci con foto=logo → vision HTTP 400, 0 foto vere).
      // profilephotos = avatar dell'AGENZIA (stesso URL su 108 annunci → sha
      // identico → megacluster foto, 09/12). blur/… = foto offuscata di altri
      // annunci (correlati/upsell): non è una foto di QUESTO immobile.
      const isFotoVera = (u) => /^https?:/i.test(u) && !/\.(svg|ico)([?#]|$)/i.test(u) && !/logo|icon|placeholder|default-no-margin|profilephotos|\/blur\//i.test(u);
      const foto = [...document.querySelectorAll('.main-image img, picture img, .detail-multimedia img')]
        .map((el) => el.currentSrc || el.src || '').find(isFotoVera) || '';
      // Prime foto della galleria già nel DOM (vision affitto): nessuna pagina extra.
      const fotoLista = [...new Set([...document.querySelectorAll('.main-image img, picture img, .detail-multimedia img')]
        .map((el) => el.currentSrc || el.src || '').filter(isFotoVera))].slice(0, 5);
      // Planimetrie inline (rare): alt/caption le marca come "planimetria".
      // Quelle nella galleria multimedia si raccolgono dopo il click sul
      // bottone "N planimetrie" (vedi sotto, fuori dall'evaluate).
      const planimetrie = [...document.querySelectorAll('img, picture source')]
        .map((el) => ({
          url: el.src || el.srcset?.split(/[ ,]/)[0] || '',
          caption: `${el.alt || ''} ${el.title || ''}`.trim(),
        }))
        .filter((p) => p.url && /floor\s*plan|planimetr/i.test(p.caption))
        .filter((p, i, arr) => arr.findIndex((x) => x.url === p.url) === i);
      // Zona dal breadcrumb / sottotitolo
      const sub = document.querySelector('.main-info__title-minor, .header-map-list, [class*="subtitle"]')?.textContent?.replace(/\s+/g, ' ').trim() || '';
      return { title, priceTxt, priceMqTxt, features, descrizione, agenzia, telHref, lat, lon, foto, fotoLista, sub, planimetrie, body: body.slice(0, 6000) };
    });

    // Planimetrie dalla galleria multimedia: il bottone "N planimetrie" apre
    // /immobile/<id>/planimetria/N/ con immagini WEB_DETAIL-XL a tutta pagina.
    // Servono per la verifica visiva delle camere reali (caso 29655698:
    // trilocale dichiarato, la planimetria mostra 1 sola camera).
    const planBtn = await page.$('button.icon-plan, button.multimedia-shortcuts-button:has-text("planimetr")');
    if (planBtn) {
      const detailUrl = page.url();
      const btnTxt = (await planBtn.textContent().catch(() => '')) || '';
      const nM = btnTxt.match(/(\d+)/);
      const nPlans = nM ? Math.min(parseInt(nM[1], 10), 4) : 1;
      await planBtn.click().catch(() => {});
      await humanPause(2500, 4000);
      for (let i = 1; i <= nPlans; i++) {
        if (i > 1) {
          await gotoResilient(page, `${card.url.replace(/\/$/, '')}/planimetria/${i}/`, { log, baseWait: 15000 }).catch(() => null);
          await humanPause(2000, 3500);
        }
        const urls = await page.evaluate(() =>
          [...document.querySelectorAll('img[src*="WEB_DETAIL-XL"]')]
            .filter((el) => el.offsetWidth || el.offsetHeight)
            .map((el) => el.src));
        for (const url of urls) {
          if (!data.planimetrie.some((p) => p.url === url)) {
            data.planimetrie.push({ url, caption: `Planimetria ${data.planimetrie.length + 1}` });
          }
        }
      }
      // Torna alla pagina di dettaglio per il resto del flusso del runner
      await gotoResilient(page, detailUrl, { log, baseWait: 15000 }).catch(() => null);
      await humanPause(2000, 3000);
    }

    const feat = data.features.join(' | ');
    const body = data.body;
    const desc = data.descrizione || '';
    const all = `${feat} ${desc}`;

    // Superficie
    const mqM = feat.match(/(\d+)\s*m²/i) || body.match(/(\d+)\s*m²/);
    const superficieMq = mqM ? parseInt(mqM[1], 10) : null;
    // Locali
    const localiM = feat.match(/(\d+)\s*local[io]/i) || body.match(/(\d+)\s*local[io]/);
    const locali = localiM ? parseInt(localiM[1], 10) : null;
    // Bagni
    const bagniM = feat.match(/(\d+)\s*bagno/i);
    const bagni = bagniM ? parseInt(bagniM[1], 10) : null;
    // Camere: idealista raramente le espone → bedroomsFromText
    const camere = bedroomsFromText(`${data.title} ${desc}`, locali);
    // Piano
    const pianoM = feat.match(/(\d+º?\s*piano|piano\s+terra|seminterrato|interrato|ultimo\s+piano|piano\s+rialzato)/i)
      || body.match(/(\d+º\s*piano|piano\s+terra|seminterrato|interrato)/i);
    const piano = pianoM ? pianoM[1].replace(/\s+/g, ' ').trim() : '';
    // Ascensore
    let ascensore = '';
    if (/senza ascensore/i.test(all)) ascensore = 'No';
    else if (/con ascensore|ascensore/i.test(all)) ascensore = 'Sì';
    // Stato
    const statoM = feat.match(/(Buono stato|Ottimo stato|Da ristrutturare|Nuovo|Pari al nuovo|Abitabile)/i);
    const stato = mapStato(statoM ? statoM[1] : statoFromText(all));
    // APE
    const apeM = feat.match(/Classe energetica[:\s]*([A-G][1-4]?|Non indicato)/i) || body.match(/Classe energetica[:\s]*([A-G][1-4]?)/i);
    const ape = apeM && /non indicato/i.test(apeM[1]) ? '' : (apeM ? apeM[1].toUpperCase() : '');
    // Riscaldamento
    const riscM = feat.match(/Riscaldamento([^|]+)/i);
    const riscaldamento = riscM ? riscM[1].trim() : '';
    // Cantina / balcone / terrazzo / giardino / arredato
    const cantina = /cantina/i.test(feat) ? 'Sì' : '';
    const balcone = /balcon/i.test(all) ? 'Sì' : '';
    const terrazzo = /terrazz/i.test(all) ? 'Sì' : '';
    const arredato = /arredat/i.test(all) ? 'Sì' : (/non arredat/i.test(all) ? 'No' : '');
    // Prezzo
    const prezzo = parsePrice(data.priceTxt) ?? parsePrice(body);
    // Zona: dal sottotitolo "Irnerio, Bologna" → prima parte
    let zona = '';
    if (data.sub) {
      const z = data.sub.split(',')[0].trim();
      if (z && !/bologna|pianoro|san lazzaro/i.test(z)) zona = z;
    }
    // Comune dal titolo/breadcrumb
    let comune = card.area || '';
    const comM = body.match(/(?:a|in)\s+(Bologna|Pianoro|San Lazzaro di Savena)\b/i);
    if (comM) comune = comM[1];

    return {
      id: card.id,
      url: card.url,
      area: card.area,
      titolo: data.title || 'Immobile in vendita',
      comune,
      provincia: 'BO',
      zona,
      indirizzo: '',
      lat: data.lat,
      lon: data.lon,
      prezzo,
      prezzoMq: data.priceMqTxt?.trim() || '',
      tipologia: /monolocale/i.test(data.title) ? 'Monolocale' : (/villa/i.test(data.title) ? 'Villa' : 'Appartamento'),
      locali,
      camere,
      bagni,
      superficieMq,
      piano,
      ascensore,
      cucina: '',
      arredato,
      balcone,
      terrazzo,
      cantina,
      stato,
      ape,
      riscaldamento,
      agenzia: data.agenzia || (card.privato ? '' : 'Idealista'),
      privato: card.privato ?? false,
      telefono: telDaHref(data.telHref),
      descrizione: desc,
      foto: data.foto || '',
      fotoLista: data.fotoLista || [],
      planimetrie: data.planimetrie || [],
      planimetriaUrl: data.planimetrie?.[0]?.url || '',
    };
  },
};