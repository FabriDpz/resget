// Adattatore wikicasa.it — Playwright. (casaclick.it è un alias: stesso sito.)
// Listing: /vendita-case/{comune}/prezzo-fino-a-170000/ (path SEO).
//   ⚠️ VERIFICA BROWSER REALE 22/11: le query ?PrezzoMassimo&SuperficieMinima
//   sono IGNORATE dal server ANCHE quando generate dal form "Filtri" del sito
//   (URL cosmetica; reload completo → stessi risultati non filtrati).
//   Il path SEO a 160000 è l'unico filtro server-side verificato; la raccolta
//   ora usa la stessa forma URL a 170000, non ancora verificata live.
//   Nessun path SEO per la superficie → filtro mq CLIENT-SIDE sulle card.
//   Paginazione ?p=N sul path SEO (link verificati in pagina).
// Dettaglio: JSON-LD @graph con nodo RealEstateListing → mainEntity (camere, geo,
// indirizzo, mq) + offers (prezzo, agenzia). Stato/descrizione dal testo.

import { sleep, rand, humanPause, checkBlocked, gotoResilient } from '../core/human.mjs';
import { mapStato, zonaFromDescrizione } from '../core/schema.mjs';
import { microzonaDaSlug } from '../core/microzone.mjs';
import { getPortalSearchFilters } from '../core/portal-search-config.mjs';
const { maxPrice: MAX_PREZZO, minAreaSqm: MIN_MQ } = getPortalSearchFilters('wikicasa');


const BASE = 'https://www.wikicasa.it';
const COMUNI = [
  { slug: 'bologna', name: 'Bologna' },
  { slug: 'pianoro', name: 'Pianoro' },
  { slug: 'san-lazzaro-di-savena', name: 'San Lazzaro di Savena' },
];

// ── Passata per microzona (zona/quartiere) ──
// VERIFICA BROWSER REALE 09/12: la pagina FILTRATA /vendita-case/bologna/
// prezzo-fino-a-160000/ NON espone alcun link di zona; quella NON filtrata
// /vendita-case/bologna/ ne espone 17 (/vendita-case/bologna/zona-*/). Inoltre
// componendo i due segmenti (/…/zona-aeroporto/prezzo-fino-a-160000/) il server
// SCARTA il filtro prezzo (location.pathname torna a /…/zona-aeroporto/).
// Quindi la passata di zona è NON filtrata e si appoggia alla rete client-side
// prezzo/mq già presente qui sotto (D2: stesse soglie, nessun filtro nuovo).
// Costo: 1 pagina di scoperta per comune + 1 pagina per zona.
const MAX_PAGINE_SCOPERTA = 3;   // una per comune
const MAX_PAGINE_MICROZONE = 8;  // tetto complessivo della passata microzone

function findListingNode(ld) {
  for (const block of ld) {
    const nodes = block['@graph'] || [block];
    for (const n of nodes) {
      const types = Array.isArray(n['@type']) ? n['@type'] : [n['@type']];
      if (types.includes('RealEstateListing') || types.includes('Product')) {
        if (n.mainEntity || n.offers) return n;
      }
    }
  }
  return null;
}
function firstVal(x) { return Array.isArray(x) ? x[0] : x; }

function statoFromText(text) {
  const t = String(text || '').toLowerCase();
  if (/da ristrutturare|da restaurare|da rimodernare|da sistemare/.test(t)) return 'Da ristrutturare';
  if (/ristrutturat[ao]|pari al nuovo|nuovo|recente costruzione/.test(t)) return 'Ottimo / Ristrutturato';
  if (/buono stato|abitabile|buone condizioni|discreto/.test(t)) return 'Buono / Abitabile';
  return '';
}

export default {
  id: 'wikicasa',
  name: 'Wikicasa',

  // Asserzioni verificabili da core/probe-verify.mjs (architettura ibrida D9).
  probeChecks: {
    listingUrl: `${BASE}/vendita-case/bologna/prezzo-fino-a-${MAX_PREZZO}/`,
    cardSelectors: ['a[href*="/annuncio/"]'],
    linkPattern: '\\/annuncio\\/\\d+$',
    minLinks: 5,
    detailChecks: { jsonLdType: 'RealEstateListing' },
  },

  async collectListings(page, { log, maxAds, dismissCookies }) {
    const cards = [];
    const seen = new Set();
    const zonePerComune = new Map();   // c.slug -> [{ zona, microzona }]
    let pagineScoperta = 0;
    let pagineMicrozone = 0;

    // Sfoglia un listing paginato e accumula in `cards`. Ritorna le pagine usate.
    async function sfoglia(baseUrl, area, micro, maxPages) {
      let pageNum = 1;
      let usate = 0;
      while (pageNum <= maxPages && cards.length < maxAds) {
        const pageUrl = pageNum === 1 ? baseUrl : `${baseUrl}?p=${pageNum}`;
        const resp = await gotoResilient(page, pageUrl, { log, baseWait: 30000 });
        usate++;
        await dismissCookies(page);
        await humanPause(2500, 4000);
        // Fail-closed (D4) PRIMA di ogni altra valutazione dello status: un 403/429
        // o una challenge si fermano qui, non vengono "saltati" come zona assente.
        await checkBlocked(page, resp);
        if (resp && resp.status() === 404) {
          // Zona inesistente: non è un blocco (D4), si salta con log.
          log(`[wikicasa] ${micro}: HTTP 404 su ${pageUrl} → zona saltata`);
          return usate;
        }
        // Card con prezzo CORRENTE e mq: la card contiene "€ 139.000" (corrente)
        // e "142.000 €-2,1%" (barrato pre-ribasso). Il corrente ha "€" PRIMA.
        const rows = await page.evaluate(() => {
          const out = [];
          const seenHref = new Set();
          for (const a of document.querySelectorAll('a[href*="/annuncio/"]')) {
            const h = a.href.split('#')[0].split('?')[0];
            if (!/\/annuncio\/\d+$/.test(h) || seenHref.has(h)) continue;
            seenHref.add(h);
            // risali al contenitore card (article o antenato con prezzo+mq)
            let el = a, card = null;
            for (let i = 0; i < 8 && el; i++) {
              el = el.parentElement;
              if (el && /€/.test(el.textContent || '') && /m\s*2|m²/.test((el.textContent || '').replace(/\s+/g, ' '))) { card = el; break; }
            }
            const txt = card ? (card.textContent || '').replace(/\s+/g, ' ') : '';
            const cur = txt.match(/€\s*([\d.]{4,})/); // prezzo corrente: € prima del numero
            const mqM = txt.match(/(\d{1,4})\s*m\s*2\b/) || txt.match(/(\d{1,4})\s*m²/);
            out.push({
              url: h,
              price: cur ? parseInt(cur[1].replace(/\./g, ''), 10) : null,
              mq: mqM ? parseInt(mqM[1], 10) : null,
            });
          }
          return out;
        });
        let added = 0;
        let skipped = 0;
        for (const r of rows) {
          const id = r.url.match(/\/annuncio\/(\d+)/)?.[1];
          if (!id || seen.has(id)) continue;   // dedup: stesso Set per comune e zona
          seen.add(id);
          // rete client-side: prezzo corrente > budget o mq sotto la soglia → scarta PRIMA del dettaglio
          // (minimo MIC; BIG/SMA 45 m² filtrati a valle)
          if (r.price !== null && r.price > MAX_PREZZO) { skipped++; continue; }
          if (r.mq !== null && r.mq < MIN_MQ) { skipped++; continue; }
          // mq ASSENTE nella card: non scartare alla cieca (D2 fail-open), ma
          // il dettaglio verificherà floorSize e il runner applicherà la soglia.
          cards.push({ id, url: r.url, area, microzona: micro });
          added++;
        }
        log(`[wikicasa] ${micro} pag ${pageNum}: +${added} (tot ${cards.length}, ${skipped} fuori filtro)`);
        if (rows.length === 0) break;
        const hasNext = await page.evaluate((n) =>
          [...document.querySelectorAll('a[href]')].some((a) => /[?&]p=/.test(a.href) && a.href.includes(`p=${n + 1}`)), pageNum);
        if (!hasNext) break;
        pageNum++;
        await sleep(rand(2500, 4500));
      }
      return usate;
    }

    // ── Passata 1: query comunale (invariata) ──
    for (const c of COMUNI) {
      const url = `${BASE}/vendita-case/${c.slug}/prezzo-fino-a-${MAX_PREZZO}/`;
      log(`[wikicasa] Area ${c.name}: ${url}`);
      await sfoglia(url, c.name, c.name, 12);

      // Scoperta delle zone: serve la pagina NON filtrata (vedi nota in testa).
      // 1 richiesta per comune, entro MAX_PAGINE_SCOPERTA.
      if (cards.length < maxAds && pagineScoperta < MAX_PAGINE_SCOPERTA) {
        const scoperta = `${BASE}/vendita-case/${c.slug}/`;
        const resp = await gotoResilient(page, scoperta, { log, baseWait: 30000 });
        pagineScoperta++;
        await dismissCookies(page);
        await humanPause(2500, 4000);
        await checkBlocked(page, resp);
        const hrefs = await page.evaluate(() =>
          [...document.querySelectorAll('a[href*="/vendita-case/"]')].map((a) => a.href));
        const trovate = [];
        for (const h of hrefs) {
          const m = h.match(new RegExp(`^${BASE}/vendita-case/${c.slug}/(zona-[a-z0-9-]+?)/`));
          if (!m) continue;
          const mz = microzonaDaSlug(m[1].replace(/^zona-/, ''), c.name);
          if (mz && !trovate.some((t) => t.zona === m[1])) trovate.push({ zona: m[1], microzona: mz.nome });
        }
        if (trovate.length) {
          zonePerComune.set(c.slug, trovate);
          log(`[wikicasa] ${c.name}: ${trovate.length} zone/microzone interrogabili (${trovate.map((t) => t.zona).join(', ')})`);
        } else {
          log(`[wikicasa] ${c.name}: nessun link di zona interrogabile → microzone non supportate qui`);
        }
      }
      await sleep(rand(2000, 4000));
    }

    // ── Passata 2: microzone (DOPO quella comunale) ──
    if (cards.length >= maxAds) {
      log('[wikicasa] microzone: budget maxAds già raggiunto nella passata comunale → passata saltata');
    } else {
      for (const [slugComune, zone] of zonePerComune) {
        const c = COMUNI.find((x) => x.slug === slugComune);
        if (!c) continue;
        for (const z of zone) {
          if (cards.length >= maxAds || pagineMicrozone >= MAX_PAGINE_MICROZONE) break;
          // Niente segmento prezzo: il server lo scarta sulla zona (verifica 09/12).
          // Il filtro prezzo/mq resta client-side sulle card (stesse soglie, D2).
          const urlZona = `${BASE}/vendita-case/${c.slug}/${z.zona}/`;
          log(`[wikicasa] Microzona ${z.zona} (${z.microzona}): ${urlZona}`);
          pagineMicrozone += await sfoglia(urlZona, c.name, `${c.name}/${z.zona}`, 1);
          await humanPause(2500, 4000);   // pausa umana tra una microzona e l'altra
        }
        if (cards.length >= maxAds || pagineMicrozone >= MAX_PAGINE_MICROZONE) break;
      }
      log(`[wikicasa] microzone: ${pagineMicrozone} pagine (+${pagineScoperta} di scoperta), tot ${cards.length} card`);
    }
    return cards;
  },

  async scrapeDetail(page, card, { log, dismissCookies }) {
    const resp = await gotoResilient(page, card.url, { log, baseWait: 25000 });
    await dismissCookies(page);
    await humanPause(2000, 3500);
    await checkBlocked(page, resp);
    const data = await page.evaluate(() => {
      const ld = [];
      document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
        try { ld.push(JSON.parse(s.textContent)); } catch { /* */ }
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

    // Zona: dal breadcrumb/titolo ("Case a Mazzini, Fossolo, Savena Wikicasa").
    // Vincolata a <=60 char e a sole lettere/spazi/virgole: evita di inglobare
    // l'intero body quando "Case a" compare nella descrizione lontano dal titolo.
    const zonaM = body.match(/Case a ([A-Za-zàèéìòù' ,]{3,60}?)\s+Wikicasa/);
    const zona = (zonaM ? zonaM[1].trim() : '') || zonaFromDescrizione(desc);
    // Bagni dal body ("1Bagno" / "2Bagni")
    const bagniM = body.match(/(\d+)\s*Bagno/i);
    // Piano dalla descrizione
    // Entrambi gli ordini: "al terzo piano" E "piano interrato" (6982c5d5:
    // "piano interrato" non matchava → campo piano vuoto → SMA promosso).
    const ordPiano = 'primo|secondo|terzo|quarto|quinto|sesto|settimo|ottavo|nono|decimo|ultimo|terra|rialzato|seminterrato|interrato';
    const pianoM = desc.match(new RegExp(`(?:al\\s+)?(${ordPiano})\\s+piano`, 'i'))
      || desc.match(new RegExp(`\\bpiano\\s+(${ordPiano})\\b`, 'i'));
    const apeM = body.match(/Classe\s+Energetica\s*([A-G][1-4]?)/i) || desc.match(/classe\s+energetica\s*([A-G][1-4]?)/i);
    const foto = firstVal(node.image) || '';
    const planM = /planimetr/i.test(body);

    return {
      id: card.id,
      url: card.url,
      area: card.area,
      titolo: node.name || `${firstVal(me['@type']) || 'Immobile'} in vendita`,
      comune: addr.addressLocality || '',
      provincia: addr.addressRegion || '',
      zona,
      indirizzo: addr.streetAddress || '',
      lat: geo.latitude ?? null,
      lon: geo.longitude ?? null,
      prezzo: offers.price ?? null,
      tipologia: firstVal(me['@type']) === 'SingleFamilyResidence' ? 'Appartamento' : (firstVal(me['@type']) || ''),
      locali: me.numberOfRooms ?? null,
      camere: me.numberOfBedrooms ?? null,
      bagni: me.numberOfBathroomsTotal ?? (bagniM ? parseInt(bagniM[1], 10) : null),
      // <20 reale (minimo MIC, D18): flag per lo scarto nel runner
      // (post-dettaglio). null resta "in valutazione" (D2 fail-open sui dati
      // mancanti). I 20-44 m² passano: li giudica il profilo a valle.
      fuoriTargetMq: me.floorSize?.value != null && Number(me.floorSize.value) < MIN_MQ,
      superficieMq: me.floorSize?.value ?? null,
      piano: pianoM ? pianoM[1] : '',
      stato: mapStato(statoFromText(desc)),
      ape: apeM ? apeM[1].toUpperCase() : '',
      agenzia: offers.seller?.name || offers.offeredBy?.name || '',
      privato: !offers.seller && !offers.offeredBy,
      // Telefono strutturato nel JSON-LD: seller.telephone (agenzia) o
      // offeredBy.telephone (agente), verificato su annuncio reale 21/11.
      telefono: String(firstVal(offers.seller?.telephone) || firstVal(offers.offeredBy?.telephone) || '').trim(),
      descrizione: desc,
      foto: typeof foto === 'string' ? foto : (foto?.url || foto?.contentUrl || ''),
      fotoLista: (Array.isArray(node.image) ? node.image : [node.image])
        .map((im) => typeof im === 'string' ? im : (im?.url || im?.contentUrl || '')).filter(Boolean).slice(0, 3),
      planimetrie: planM ? [{ url: '', caption: 'Planimetria presente (verifica visiva)' }] : [],
    };
  },
};