// Report Immobiliare: la ricerca vendita usa un form ASP con paginazione POST.
// Prezzo, comune e superficie vengono filtrati sulle card prima dei dettagli.

import { sleep, rand, humanPause, checkBlocked, gotoResilient } from '../core/human.mjs';
import { mapStato, bedroomsFromText, zonaFromDescrizione } from '../core/schema.mjs';
import { telefonoDaHrefTel } from '../core/phone.mjs';
import { getPortalSearchFilters } from '../core/portal-search-config.mjs';
const { maxPrice: MAX_PREZZO, minAreaSqm: MIN_MQ } = getPortalSearchFilters('reportimmobiliare');
const LISTING = 'https://www.reportimmobiliare.it/web/immobili.asp?tipo_contratto=V&language=ita&pagref=113949';
const COMUNI = ['Bologna', 'San Lazzaro di Savena', 'Pianoro'];

function parsePrice(txt) {
  const m = String(txt || '').replace(/\./g, '').match(/(\d{3,})/);
  return m ? parseInt(m[1], 10) : null;
}

export default {
  id: 'reportimmobiliare',
  name: 'Report Immobiliare',

  probeChecks: {
    listingUrl: LISTING,
    cardSelectors: ['.real-estate-item'],
    linkPattern: 'immobile_dettaglio[.]asp[?]cod_annuncio=[0-9]+',
    minLinks: 5,
  },

  async collectListings(page, { log, maxAds, dismissCookies }) {
    const cards = [];
    const seen = new Set();
    let pageNum = 1;
    let resp = await gotoResilient(page, LISTING, { log, baseWait: 20000 });
    while (pageNum <= 10 && cards.length < maxAds) {
      await dismissCookies(page);
      await humanPause(2200, 4000);
      await checkBlocked(page, resp);
      const rows = await page.evaluate(() => [...document.querySelectorAll('.real-estate-item')].map((el) => {
        const text = (selector) => el.querySelector(selector)?.textContent?.trim() || '';
        const url = el.querySelector('a[href*="immobile_dettaglio.asp?cod_annuncio="]')?.href;
        return {
          url, id: url && new URL(url).searchParams.get('cod_annuncio'),
          titolo: text('h3'), comune: text('.comune'), zona: text('.zona').replace(/^Zona\s+/i, ''),
          price: text('.real-estate-item-price'), mq: text('.f-mq'), locali: text('.f-vani'),
          camere: text('.f-camere'), bagni: text('.f-bagni'), venduto: /\bvenduto\b/i.test(text('.badge')),
        };
      }));
      if (!rows.some((r) => r.id)) throw new Error('Report Immobiliare: elenco vendita privo di schede leggibili');
      let added = 0, skipped = 0;
      for (const r of rows) {
        if (!r.id || seen.has(r.id)) continue;
        seen.add(r.id);
        const prezzo = parsePrice(r.price);
        const mq = parseInt(r.mq, 10) || null;
        const comune = COMUNI.find((c) => c.toLowerCase() === r.comune.toLowerCase());
        if (!comune || r.venduto || (prezzo != null && prezzo > MAX_PREZZO) || (mq != null && mq < MIN_MQ)) {
          skipped++;
          continue;
        }
        cards.push({
          id: r.id, url: r.url, area: comune, comune, zona: r.zona, titolo: r.titolo, prezzo, mq,
          locali: parseInt(r.locali, 10) || null, camere: parseInt(r.camere, 10) || null, bagni: parseInt(r.bagni, 10) || null,
        });
        added++;
        if (cards.length >= maxAds) break;
      }
      log(`[reportimmobiliare] pag ${pageNum}: ${rows.length} card, +${added} (tot ${cards.length}, ${skipped} scartati prezzo/comune/venduto)`);
      const next = page.locator('a[href="javascript:change_page(' + (pageNum + 1) + ');"]').first();
      if (cards.length >= maxAds || !await next.count()) break;
      await sleep(rand(2500, 4500));
      [resp] = await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 40000 }),
        next.evaluate((a) => a.click()),
      ]);
      pageNum++;
    }
    return cards;
  },

  async scrapeDetail(page, card, { log, dismissCookies }) {
    const resp = await gotoResilient(page, card.url, { log, baseWait: 20000 });
    await dismissCookies(page);
    await humanPause(2000, 3800);
    await checkBlocked(page, resp);
    const data = await page.evaluate(() => {
      const main = document.querySelector('#content') || document.body;
      const bodyText = main.innerText || '';
      const desc = main.querySelector('#sez-descrizione')?.innerText.trim() || '';
      const features = {};
      const meta = {};
      for (const el of main.querySelectorAll('.feature-list .etichetta')) {
        const [key, val] = el.innerText.trim().split(/\s*\n\s*|\s+(?=s[iì]$|no$)/i);
        if (!key || !val) continue;
        meta[key] = val;
        if (/^(?:s[iì]|no)$/i.test(val)) features[key] = /^s[iì]$/i.test(val);
      }
      const foto = main.querySelector('.sp-image')?.src || '';
      const plan = [...main.querySelectorAll('a[href], img')]
        .filter((e) => /planimetr/i.test((e.href || e.src || '') + ' ' + (e.textContent || e.alt || '')))
        .map((e) => ({ url: e.href || e.src, caption: e.textContent?.trim() || 'Planimetria' }));
      const prezzoTxt = meta.Prezzo || main.querySelector('.real-estate-item-price3')?.textContent || '';
      const titolo = document.querySelector('h1')?.textContent?.trim() || '';
      // Telefono agenzia (sito mono-agenzia): href tel: già nel DOM (D4).
      const telHrefs = [...document.querySelectorAll('a[href^="tel:"]')].map((a) => a.getAttribute('href') || '');
      const venduto = /\bVENDUTO\b/i.test(main.querySelector('.badge')?.textContent || '');
      const tipo = document.querySelector('.breadcrumb-item.tip')?.innerText.trim() || '';
      return { desc, features, meta, foto, plan, prezzoTxt, titolo, venduto, telHrefs, tipo };
    });
    if (data.venduto) { log(`[reportimmobiliare] VENDUTO: scarto ${card.id}`); return null; }
    // "Prezzo su Richiesta" → null (in valutazione); mai fallback su card/prezzo simile.
    const prezzo = /richiesta/i.test(data.prezzoTxt) ? null : (parsePrice(data.prezzoTxt) ?? null);
    const mq = parseInt(data.meta.Superficie, 10) || card.mq || null;
    if ((prezzo != null && prezzo > MAX_PREZZO) || (mq != null && mq < MIN_MQ)) {
      log(`[reportimmobiliare] fuori target (${prezzo ?? '?'} €, ${mq ?? '?'} m²): scarto ${card.id}`);
      return null;
    }
    const comune = card.comune;
    const tipo = data.tipo;
    if (/ufficio|attivit[àa] commerciale|negozio|magazzino|garage|locale commerciale/i.test(tipo)) {
      log('[reportimmobiliare] non residenziale: ' + tipo + ' (' + card.id + ')');
      return null;
    }
    const f = data.features;
    const featOn = (re) => Object.keys(f).some((k) => re.test(k) && f[k]);
    const locali = parseInt(data.meta.Vani, 10) || card.locali || null;
    const risc = data.meta.Riscaldamento || '';
    return {
      id: card.id,
      url: card.url,
      area: comune,
      titolo: data.titolo || card.titolo,
      comune,
      provincia: 'BO',
      zona: data.meta.Zona || card.zona || zonaFromDescrizione(data.desc),
      indirizzo: data.meta.Indirizzo || '',
      prezzo,
      tipologia: tipo || 'Appartamento',
      locali,
      camere: parseInt(data.meta.Camere, 10) || card.camere || bedroomsFromText(data.desc, locali),
      bagni: parseInt(data.meta['Bagni'], 10) || card.bagni || null,
      superficieMq: mq,
      piano: (data.desc.match(/piano\s+(terra|rialzato|primo|secondo|terzo|quarto|quinto|ultimo|intermedio)/i)?.[1]) || '',
      ascensore: 'Ascensore' in f ? (f['Ascensore'] ? 'Sì' : 'No') : '',
      cucina: featOn(/cucina abitabile/i) ? 'Abitabile' : (featOn(/angolo cottura|cucina a vista/i) ? 'Angolo cottura' : ''),
      balcone: f['Balcone'] ?? /balcon/i.test(data.desc),
      terrazzo: f['Terrazzo'] ?? /terrazz/i.test(data.desc),
      cantina: f['Cantina'] ?? /cantina/i.test(data.desc),
      stato: mapStato(data.desc.match(/(ottime condizioni|buone condizioni|ristrutturat[ao]|da ristrutturare|pari al nuovo|nuova costruzione)/i)?.[1] || ''),
      riscaldamento: risc ? risc.replace(/^Riscaldamento\s*/i, '') : '',
      altreCaratteristiche: Object.keys(f).filter((k) => f[k]).join(', '),
      ape: ((data.meta['Classe energetica'] || '').match(/^([A-G][1-4]?)/i)?.[1] || '').toUpperCase(),
      agenzia: 'Report Immobiliare',
      // Contatto agenzia da href tel: (numero in descrizione coperto dal fallback centrale).
      telefono: telefonoDaHrefTel(data.telHrefs),
      privato: false,
      descrizione: data.desc,
      foto: data.foto,
      planimetrie: data.plan,
    };
  },
};
