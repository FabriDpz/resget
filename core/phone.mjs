// ---------------------------------------------------------------------------
// Telefono di contatto dell'annuncio (privato o agenzia). Modulo PURO: niente
// IO, niente import di playwright. Principio fail-closed (policy D4): solo
// numeri GIÀ pubblicati nel DOM/testo/JSON-LD della pagina aperta — MAI click
// su "mostra numero", MAI navigazione extra, MAI numeri inventati.
// ---------------------------------------------------------------------------

// Normalizza un numero grezzo: via separatori (spazi/punti/trattini/slash/
// parentesi), 0039 → +39, conserva il +39 se presente. '' se non plausibile.
function normNumero(raw) {
  let s = String(raw || '').replace(/[\s.\-/()]/g, '');
  s = s.replace(/^0039/, '+39');
  if (!/^\+?\d+$/.test(s)) return '';
  const digits = s.replace(/\D/g, '');
  const senza39 = s.startsWith('+39') ? digits.slice(2) : digits;
  // Cellulare: 3 + 9-10 cifre. Fisso: 0 + 8-11 cifre totali.
  const mobile = /^3\d{9,10}$/.test(senza39);
  const fisso = /^0\d{7,10}$/.test(senza39);
  if (!mobile && !fisso) return '';
  // Sequenze di sole cifre uguali (placeholder tipo 0000000000): scarta.
  if (/^(\d)\1+$/.test(senza39)) return '';
  return s.startsWith('+39') ? '+39' + senza39 : senza39;
}

// Riconosce numeri italiani nel testo libero. Ritorna array di stringhe
// normalizzate, ordinate per affidabilità (prefisso +39 > cellulare > fisso),
// deduplicato. Scarta CAP, prezzi con €/euro adiacenti, date, sequenze troppo
// lunghe (> 12 cifre) o di sole cifre uguali.
export function telefoniNelTesto(text) {
  const t = String(text || '');
  if (!t) return [];
  const found = [];
  // Candidati: prefisso opzionale +39/0039, poi gruppi di cifre separati da
  // spazi/punti/trattini/slash. Il lookbehind esclude cifre adiacenti (niente
  // code di numeri lunghi o pezzi di date).
  const re = /(?<![\d+])(?:\+39[\s.\-/]*|0039[\s.\-/]*)?\d+(?:[\s.\-/]+\d+)*/g;
  let m;
  while ((m = re.exec(t)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    const raw = m[0];
    const digits = raw.replace(/\D/g, '');
    if (digits.length > 14) continue; // (+39) + max 11 cifre: oltre è rumore
    const num = normNumero(raw);
    if (!num) continue; // include già lo scarto delle cifre tutte uguali
    const before = t.slice(Math.max(0, start - 12), start);
    const after = t.slice(end, end + 12);
    // Prezzo: € / euro adiacenti al numero.
    if (/[€$]\s*$/.test(before) || /^\s*(?:€|\$|euro\b)/i.test(after)) continue;
    if (/\beuro\s*$/i.test(before)) continue;
    // Call center di servizi TERZI (consulenza aste, broker mutui): il numero
    // nel testo è loro, non dell'inserzionista. Fail-closed: scartato (09/12,
    // +390640061824 "asteflorio.it" finito su 9 annunci d'asta di 4 portali).
    const around = `${t.slice(Math.max(0, start - 200), start)} ${t.slice(end, end + 200)}`;
    if (/\b(?:consulenza|assistenza|broker|mediazion\w+|servizio)\s+(?:\w+\s+){0,3}(?:aste|mutu\w+|pre-asta)|(?:studio\s+di\s+fattibilit[àa]|deposito\s+dell'offerta|decreto\s+di\s+trasferimento|aste\s+disponibili\s+sul\s+portale)|\basteflorio\b/i.test(around)) continue;
    // Data: 12/03/2024 e simili — il separatore slash/punto/trattino tra
    // gruppi piccoli con un anno a 4 cifre in coda è una data, non un telefono.
    if (/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(raw.trim())) continue;
    // CAP: 5 cifre isolate senza prefisso telefonico (già scartate da
    // normNumero perché non iniziano per 3/0; qui copriamo "00123" spurio).
    const score = num.startsWith('+39') ? 0 : num.startsWith('3') ? 1 : 2;
    found.push({ num, score, pos: start });
  }
  // Ordine stabile: affidabilità, poi ordine di apparizione. Deduplica.
  found.sort((a, b) => a.score - b.score || a.pos - b.pos);
  return [...new Set(found.map((f) => f.num))];
}

// Cerca ricorsivamente (max profondità 6, @graph e array) campi `telephone`
// su nodi di tipo agente/organizzazione/persona/offerta. Primo numero valido.
const LD_TYPES = new Set([
  'RealEstateAgent', 'Organization', 'LocalBusiness', 'Person',
  'Offer', 'Product', 'RealEstateListing',
]);

function tipiDi(node) {
  const t = node['@type'];
  return (Array.isArray(t) ? t : [t]).filter((x) => typeof x === 'string');
}

function primoTelephone(node) {
  const v = node.telephone;
  const list = Array.isArray(v) ? v : [v];
  for (const x of list) {
    if (typeof x !== 'string') continue;
    const n = normNumero(x);
    if (n) return n;
  }
  return '';
}

function walkLdTel(node, depth) {
  if (!node || depth > 6) return '';
  if (Array.isArray(node)) {
    for (const n of node) {
      const r = walkLdTel(n, depth + 1);
      if (r) return r;
    }
    return '';
  }
  if (typeof node !== 'object') return '';
  const tipi = tipiDi(node);
  if (tipi.some((t) => LD_TYPES.has(t))) {
    const r = primoTelephone(node);
    if (r) return r;
  }
  // Offer/Product: il numero può stare sul seller/provider annidato.
  for (const k of ['seller', 'provider', 'brand', 'offeredBy']) {
    if (node[k] && typeof node[k] === 'object') {
      const r = walkLdTel(node[k], depth + 1);
      if (r) return r;
    }
  }
  if (node['@graph']) {
    const r = walkLdTel(node['@graph'], depth + 1);
    if (r) return r;
  }
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') {
      const r = walkLdTel(v, depth + 1);
      if (r) return r;
    }
  }
  return '';
}

export function telefonoDaJsonLd(ldArray) {
  try {
    return walkLdTel(ldArray, 0);
  } catch {
    return '';
  }
}

// Primo href tel: valido, normalizzato (decodeURIComponent, via spazi/trattini).
export function telefonoDaHrefTel(hrefs) {
  if (!Array.isArray(hrefs)) return '';
  for (const h of hrefs) {
    if (typeof h !== 'string') continue;
    if (!/^tel:/i.test(h.trim())) continue;
    let raw = h.trim().slice(4);
    try { raw = decodeURIComponent(raw); } catch { /* encoding malformato */ }
    const n = normNumero(raw);
    if (n) return n;
  }
  return '';
}

// Backfill del campo telefono. La fonte dell'adapter VINCE sempre; altrimenti
// JSON-LD → href tel: → testo (extra + titolo + descrizione). MUTA ad, mai throw.
export function fillTelefono(ad, { ld = [], telHrefs = [], extraText = '' } = {}) {
  try {
    if (!ad || typeof ad !== 'object') return ad;
    if (ad.telefono) return ad;
    let n = telefonoDaJsonLd(ld);
    if (!n) n = telefonoDaHrefTel(telHrefs);
    if (!n) n = telefoniNelTesto(`${extraText || ''} ${ad.titolo || ''} ${ad.descrizione || ''}`)[0] || '';
    ad.telefono = n;
  } catch {
    if (ad && typeof ad === 'object' && !ad.telefono) ad.telefono = '';
  }
  return ad;
}

// Raccoglie dalla pagina GIÀ aperta i JSON-LD e gli href tel: presenti nel DOM.
// UNA sola evaluate, nessun click, nessuna navigazione (policy D4).
export async function pagePhoneData(page) {
  try {
    return await page.evaluate(() => {
      const ld = [];
      document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
        try { ld.push(JSON.parse(s.textContent)); } catch { /* ld malformato */ }
      });
      const telHrefs = [];
      document.querySelectorAll('a[href^="tel:"]').forEach((a) => {
        telHrefs.push(a.getAttribute('href') || '');
      });
      return { ld, telHrefs };
    });
  } catch {
    return { ld: [], telHrefs: [] };
  }
}

// Il runner può leggere i contatti (tel:/JSON-LD) dalla pagina su cui si
// trova DOPO scrapeDetail. Solo se l'adapter ha aperto la scheda
// dell'annuncio quella pagina è dell'inserzionista. noPageContacts: la scheda
// è costruita dalla card e `page` è ancora il listing, i cui numeri sono il
// centralino del portale (09/12: 130 annunci caasa col numero di Caasa).
// Le aste restano escluse (numero del servizio consulenza, non inserzionista):
// il rilevatore lo passa il chiamante (filters.mjs), il modulo resta senza import.
export function canReadPageContacts(adapter, ad, { isAuction = () => false } = {}) {
  return !adapter?.noPageContacts && !(ad?.isAuction || isAuction(ad));
}
// portali dove i link tel: globali (footer, box "consulenza aste", upsell)
// appartengono al PORTALE o a terzi, non all'inserzionista: un numero globale
// spaccerebbe per contatto dell'annuncio il call center sbagliato.
// `selectors` sono i contenitori candidati; dentro, i link tel: hanno priorità
// sul testo del blocco. Ritorna '' se nessun contenitore matcha (fail-closed).
export function telefonoDaBloccoContatti(page, selectors) {
  return page.evaluate((sels) => {
    const norm = (raw) => {
      let s = String(raw || '').replace(/[\s.\-/()]/g, '').replace(/^0039/, '+39');
      if (!/^\+?\d+$/.test(s)) return '';
      const d = s.replace(/\D/g, '');
      const n = s.startsWith('+39') ? d.slice(2) : d;
      if (!/^3\d{9,10}$/.test(n) && !/^0\d{7,10}$/.test(n)) return '';
      if (/^(\d)\1+$/.test(n)) return '';
      return s.startsWith('+39') ? '+39' + n : n;
    };
    for (const sel of sels) {
      let box = null;
      try { box = document.querySelector(sel); } catch { /* selettore invalido */ }
      if (!box) continue;
      const a = box.querySelector('a[href^="tel:"]');
      if (a) {
        let raw = (a.getAttribute('href') || '').slice(4);
        try { raw = decodeURIComponent(raw); } catch { /* encoding malformato */ }
        const n = norm(raw);
        if (n) return n;
      }
      // Numeri nel testo del blocco (stessi range di telefoniNelTesto).
      const txt = (box.textContent || '').replace(/\s+/g, ' ');
      const re = /(?:\+39[\s.\-/]*|0039[\s.\-/]*)?\d+(?:[\s.\-/]+\d+)*/g;
      let m;
      while ((m = re.exec(txt)) !== null) {
        if (m[0].replace(/\D/g, '').length > 14) continue;
        const n = norm(m[0]);
        if (n) return n;
      }
    }
    return '';
  }, selectors).catch(() => '');
}

// Valore per l'attributo href="tel:...": solo cifre e +. '' se input vuoto.
export function telHref(numero) {
  const s = String(numero || '').trim();
  if (!s) return '';
  return 'tel:' + s.replace(/[^\d+]/g, '');
}