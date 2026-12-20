// Deduplicazione cross-portale per la sezione GLOBAL.
// Stesso immobile su più portali = (comune, prezzo ±1%, mq ±2) o
// (indirizzo normalizzato + prezzo ±2%), con conferme da agenzia/camere/locali/titolo.
// Match automatico con punteggio ≥ 0.75. Il cluster conserva TUTTE le fonti.

import { lifullImgId } from './media-normalize.mjs';
import { comuneDaFrazione } from './frazione-centri.mjs';
import { availabilityRank } from './listing-checks.mjs';

export const norm = (s) => String(s || '')
  .toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\b(via|viale|piazza|piazzale|vicolo|largo|strada|corso)\b/g, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

const STOPWORDS = new Set(['in', 'vendita', 'appartamento', 'bilocale', 'trilocale', 'quadrilocale',
  'monolocale', 'casa', 'di', 'a', 'da', 'con', 'il', 'la', 'lo', 'le', 'i', 'gli', 'un', 'una',
  'mq', 'm2', 'bologna', 'pianoro', 'san', 'lazzaro', 'savena', 'zona', 'centro',
  //parole generiche dei titoli-card: "1 locali a Borgo Panigale" vs
  // "Appartamento a Borgo Panigale, Casteldebole" condividevano solo zona
  // e "locali" → overlap 0.67 spurio (fix megacluster 08/12).
  'locali', 'locale', 'camera', 'camere', 'bagno', 'bagni',
  // nomi di quartiere/zona: la zona è già un campo strutturato (veto zone).
  'borgo', 'panigale', 'casteldebole', 'santa', 'viola', 'lame', 'noce', 'pescarola',
  'barca', 'scala', 'costa', 'saragozza', 'san vitale', 'massarenti', 'mazzini',
  'savena', 'corticella', 'navile', 'reno', 'bolognina', 'san ruffillo', 'toscano',
  'colli', 'murri', 'fieristico', 'aeroporto', 'chiesanuova', 'quarto', 'superiore',
  'inferiore', 'cavedone', 'ponente', 'levante', 'centro storico', 'santo stefano',
  'porto', 'saragozza porta', 'andrea', 'marconi', 'saffi', 'zanardi']);

function titleTokens(t) {
  return new Set(norm(t).split(' ').filter((w) => w.length > 2 && !STOPWORDS.has(w)));
}

function tokenOverlap(a, b) {
  const ta = titleTokens(a);
  const tb = titleTokens(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const w of ta) if (tb.has(w)) inter++;
  return inter / Math.min(ta.size, tb.size);
}

// Portali che condividono lo stesso database annunci: un ID numerico identico
// è lo stesso immobile a prescindere dall'agenzia (Tecnocasa/Tecnorete = gruppo).
const SHARED_DB_GROUPS = [['tecnocasa', 'tecnorete']];
function sameSharedDbId(a, b) {
  if (!a.id || !b.id || String(a.id) !== String(b.id)) return false;
  if (!/^\d+$/.test(String(a.id))) return false;
  return SHARED_DB_GROUPS.some((g) => g.includes(a.portale) && g.includes(b.portale) && a.portale !== b.portale);
}

// Gli aggregatori (flatsearch) dichiarano su quali portali è pubblicato l'annuncio
// e con quale ID d'origine: match DEFINITIVO con l'annuncio raccolto direttamente,
// senza euristiche su prezzo/mq. `idsOrigine` = [{portale: nome display, id}].
const ORIGIN_ALIASES = {
  'immobiliare.it': 'immobiliare', immobiliare: 'immobiliare',
  'idealista.it': 'idealista', idealista: 'idealista',
  'casa.it': 'casait', casait: 'casait',
  'subito.it': 'subito', subito: 'subito',
  'attico.it': 'attico', attico: 'attico',
  'wikicasa.it': 'wikicasa', wikicasa: 'wikicasa',
  'bakeca.it': 'bakeca', bakeca: 'bakeca',
  'tecnocasa.it': 'tecnocasa', tecnocasa: 'tecnocasa',
  'tecnorete.it': 'tecnorete', tecnorete: 'tecnorete',
  'tempocasa.it': 'tempocasa', tempocasa: 'tempocasa',
  'remax.it': 'remax', 're/max': 'remax', remax: 'remax',
  caasa: 'caasa', 'caasa.it': 'caasa',
  trovacasa: 'trovacasa', 'trovacasa.it': 'trovacasa',
  casadaprivato: 'casadaprivato', 'casadaprivato.it': 'casadaprivato',
  // Siti proprietari di agenzie (censimento 22/11/2026).
  'gabetti.it': 'gabetti', gabetti: 'gabetti',
  'toscano.it': 'toscano', toscano: 'toscano',
  'professionecasa.it': 'professionecasa', professionecasa: 'professionecasa',
  'grimaldifranchising.it': 'grimaldi', grimaldi: 'grimaldi',
  'living-in.it': 'livingin', livingin: 'livingin',
  'mondore.it': 'mondore', mondore: 'mondore',
  'immobiliaresanlazzaro.it': 'immobiliaresanlazzaro',
  'grandicasebologna.it': 'grandicase',
  'vivacasaimmobiliare.it': 'vivacasa',
  'reportimmobiliare.it': 'reportimmobiliare',
  'arsimmobiliare.com': 'ars',
  'immobiliarekapitalre.it': 'kapitalre', kapitalre: 'kapitalre',
  'limmobiliarebologna.it': 'limmobiliare',
  'paologiacopini.it': 'giacopini',
  'abitarebologna.it': 'abitarebologna',
  '1000case.it': 'millecase', millecase: 'millecase',
  'immobiliarecavallo.it': 'cavallo',
  'progettocasadialfaeomega.it': 'alfaeomega',
};

// Chiavi "<portale>:<id>" dichiarate da un aggregatore (vuote se non è un aggregatore).
export function originKeysOf(ad) { return originKeys(ad); }
function originKeys(ad) {
  const out = [];
  if (Array.isArray(ad.idsOrigine)) {
    for (const o of ad.idsOrigine) {
      const pid = ORIGIN_ALIASES[String(o?.portale || '').toLowerCase().trim()];
      const oid = String(o?.id || '').trim();
      if (pid && oid) out.push(`${pid}:${oid}`);
    }
  }
  // urlOrigine (verifica origini): due aggregatori che puntano allo STESSO
  // annuncio d'origine sono lo stesso immobile anche senza idsOrigine e con
  // card boilerplate diverse (09/12: 4 righe mitula per l'asta Rosaspina,
  // doppi Santa Viola/Corticella). Si estrae la chiave dall'URL diretto.
  const k = originKeyFromUrl(ad.urlOrigine);
  if (k && !out.includes(k)) out.push(k);
  const direct = originKeyFromUrl(ad.url);
  if (direct && !out.includes(direct)) out.push(direct);
  return out;
}

// Chiave "<portale>:<id>" dall'URL di un portale d'origine verificato.
export function originKeyFromUrl(url) {
  var parsed = String(url || '').match(/^https?:\/\/([^/?#]+)(\/[^?#]*)?/i);
  if (!parsed) return '';
  var host = parsed[1].toLowerCase().replace(/:\d+$/, '');
  var pathname = parsed[2] || '/';
  var rules = [
    ['wikicasa.it', /^\/annuncio\/(\d+)(?:\/|$)/i, 'wikicasa'],
    ['immobiliare.it', /^\/annunci\/(\d+)(?:\/|$)/i, 'immobiliare'],
    ['idealista.it', /^\/(?:[a-z]{2}\/)?immobile\/(\d+)(?:\/|$)/i, 'idealista'],
    ['casa.it', /^\/immobili\/(?:idl\/)?(\d+)(?:\/|$)/i, 'casait'],
    ['subito.it', /^\/.*?-(\d{6,})\.htm$/i, 'subito'],
    ['trovacasa.it', /^\/(?:(?:annunci|annuncio)\/)?(bo-tc-[\d-]+)(?:\/|$)/i, 'trovacasa'],
  ];
  for (var i = 0; i < rules.length; i++) {
    var rule = rules[i];
    if (host !== rule[0] && !host.endsWith('.' + rule[0])) continue;
    var match = pathname.match(rule[1]);
    if (match) return rule[2] + ':' + match[1];
  }
  return '';
}

function sameOriginId(a, b) {
  if (!a.id || !b.id) return false;
  const ka = originKeys(a);
  const kb = originKeys(b);
  if (!ka.length && !kb.length) return false;
  const selfA = `${a.portale}:${a.id}`;
  const selfB = `${b.portale}:${b.id}`;
  // l'aggregatore punta all'annuncio diretto, o due aggregatori puntano allo stesso annuncio
  return ka.includes(selfB) || kb.includes(selfA) || ka.some((k) => kb.includes(k));
}

// Trovit e mitula sono lo stesso DB (gruppo Lifull): l'idIMG nella chiave foto
// trovit È il suffisso numerico dell'id mitula ("…_1380001796120526602.jpg" ↔
// mitula-IT-1380001796120526602). Match definitivo come gli idsOrigine: la card
// trovit porta il testo dell'inserzionista ("a Castel San Pietro"), la mitula
// solo boilerplate con zona sbagliata ("Róveri") — senza fusione il sito
// serviva la card cieca come SMA (09/12 sera).
function sameLifullId(a, b) {
  const LIFULL = new Set(['trovit', 'mitula']);
  if (!LIFULL.has(a.portale) || !LIFULL.has(b.portale) || a.portale === b.portale) return false;
  const idNum = (ad) => String(ad.id || '').match(/(\d{10,})$/)?.[1] || '';
  const ia = idNum(a); const ib = idNum(b);
  if (!ia || !ib) return false;
  if (ia === ib) return true;
  const ka = lifullImgId([a.foto, ...(Array.isArray(a.fotoLista) ? a.fotoLista : [])]);
  const kb = lifullImgId([b.foto, ...(Array.isArray(b.fotoLista) ? b.fotoLista : [])]);
  if ((ka && ka === ib) || (kb && kb === ia)) return true;
  // Prefisso DB condiviso (19 cifre = 12 di chiave immobile + 7 di listing):
  // trovit e mitula pubblicano lo STESSO immobile con suffissi diversi
  // (Roveri 138000179612|0526602 ↔ Castel San Pietro 138000179612|0560836,
  // Musiano …602056 ↔ …636290 "MONOLOCALE LOCATO… 2030"). Verificato su 386
  // coppie storiche: 0 incompatibilità di prezzo/mq, un solo annuncio per
  // portale per prefisso. Il gate fisico (prezzo ±20%, mq ±4) resta obbligatorio:
  // il prefisso da solo non fonde card con dati discordanti (feed stale).
  if (ia.length >= 12 && ib.length >= 12 && ia.slice(0, 12) === ib.slice(0, 12)) {
    const prezzoOk = a.prezzo != null && b.prezzo != null
      && Math.abs(a.prezzo - b.prezzo) / Math.max(a.prezzo, b.prezzo) <= 0.20;
    const mqOk = a.superficieMq != null && b.superficieMq != null
      && Math.abs(a.superficieMq - b.superficieMq) <= 4;
    if (prezzoOk && mqOk) return true;
  }
  return false;
}

// Identità fotografica (core/photo-hash.mjs): sha1 dei byte = identità esatta;
// dHash con Hamming ≤ 6/64 = stessa foto re-encodata/specchiata dal CDN.
// Gli aggregatori copiano le foto dell'originale anche con testo/mq ritoccati.
function hamming(a, b) {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}
function samePhoto(a, b) {
  const ha = a.mediaHashes;
  const hb = b.mediaHashes;
  if (!ha || !hb) return false;
  const shaB = new Set(hb.sha || []);
  if ((ha.sha || []).some((h) => shaB.has(h))) return true;
  // dHash vicino (≤6/64) = stessa foto re-encodata/specchiata, MA un'immagine
  // quasi uniforme (corridoio bianco, parete) collide con QUALSIASI altra
  // immagine simile: un ponte falso univa Navile 45mq/177k con Bombelli
  // 65mq/149k (09/12). Con conflitti fisici forti il dHash non basta.
  const mqFar = a.superficieMq != null && b.superficieMq != null
    && Math.abs(a.superficieMq - b.superficieMq) > 3;
  const priceFar = a.prezzo != null && b.prezzo != null && a.prezzo > 0 && b.prezzo > 0
    && Math.abs(a.prezzo - b.prezzo) / Math.max(a.prezzo, b.prezzo) > 0.05;
  const za = norm(a.zona); const zb = norm(b.zona);
  const zoneFar = za.length >= 4 && zb.length >= 4 && za !== zb && !za.includes(zb) && !zb.includes(za);
  const physicalConflict = mqFar || priceFar || zoneFar;
  for (const x of ha.d || []) {
    for (const y of hb.d || []) {
      if (hamming(x, y) <= 6 && !physicalConflict) return true;
    }
  }
  return false;
}

// N-grammi (3 caratteri) della descrizione: gli aggregatori copiano il testo
// dell'originale anche quando titolo, mq e indirizzo sono riscritti.
// Nessun cap: le descrizioni lunghe (immobiliare, 1200 char) vanno hashate
// per intero, altrimenti il troncamento del testo lungo falsa l'overlap.
// Il boilerplate di interfaccia dei portali ("ItalianoEnglishDeutsch",
// "Mostra tutto", "Aggiornato il…") va rimosso: una card-anteprima di 100
// caratteri fatta di solo boilerplate altrimenti è "contenuta" in QUALSIASI
// descrizione dello stesso portale (falso match 0.913, attico 08/12).
function descShingles(ad) {
  const t = norm(ad.descrizione)
    .replace(/italiano\s*english\s*(deutsch)?/g, ' ')
    .replace(/mostra tutto/g, ' ')
    .replace(/aggiornato il \d{1,2} \w+ \d{4}/g, ' ')
    // Boilerplate delle card mitula: "Visualizza foto Molto richiesta
    // Appartamento 155.000 € … 1 Locale 1 Bagno 40 m² … in Casa.it" è la
    // STESSA struttura su migliaia di annunci: senza questa pulizia due
    // monolocali 155k/40mq in zone diverse si fondono (fix 08/12).
    .replace(/visualizza foto|molto richiesta|\d+ foto/g, ' ')
    .replace(/\d+ local[ei]\b|\d+ bagn[oi]\b/g, ' ')
    .replace(/\d+ (?:giorni?|settimane?|mesi?|ore?)(?: \d+ (?:giorni?|settimane?|mesi?|ore?))* fa/g, ' ')
    .replace(/\b(?:in|su) (?:casa it|immobiliare it|idealista it|subito it|wikicasa it|bakeca it)\b/g, ' ')
    .replace(/\s+/g, ' ');
  const set = new Set();
  for (let i = 0; i + 3 <= t.length; i++) set.add(t.slice(i, i + 3));
  return set;
}
// Overlap = inter / min (containment): cattura anche la CARD TRONCATA che è
// un prefisso del testo originale (trovit "…"). Per non fondere due annunci
// DIVERSI che condividono solo il boilerplate, il chiamante richiede prezzo
// identico E una base forte (mq/indirizzo/agenzia), vedi similarity.
function descOverlap(a, b, minShort = 90) {
  const sa = descShingles(a);
  const sb = descShingles(b);
  if (sa.size < 40 || sb.size < 40) return 0;
  // Una card-anteprima (titolo+boilerplate) è troppo corta per provare una
  // copia: è "contenuta" in qualunque testo simile. Default 90 shingles
  // (~120 caratteri); il match da testo copiato accetta card più corte
  // (trovit 8870: 80) ma solo con prezzo identico + base fisica.
  if (Math.min(sa.size, sb.size) < minShort) return 0;
  // Rapporto di lunghezza: una card da ~130 caratteri dentro un testo da 1000
  // condivide solo frasi generiche ("proponiamo in vendita un bilocale…"):
  // containment 0.916 ma NON è una copia (trovit 13500047 vs wikicasa Via
  // Mondo, 08/12). Il corto deve essere almeno ~1/4 del lungo: le card
  // troncate VERE degli aggregatori stanno sopra (trovit 6860: 162/549=0.30;
  // trovit 8870: 80/329=0.24 è sotto, ma quel match passa dal punteggio
  // agenzia+prezzo+mq, non dal containment).
  if (Math.min(sa.size, sb.size) / Math.max(sa.size, sb.size) < 0.24) return 0;
  let inter = 0;
  for (const s of sa) if (sb.has(s)) inter++;
  return inter / Math.min(sa.size, sb.size);
}
// Jaccard (inter/unione): simmetria reale, per il veto indirizzo-diverso e
// per la conferma forte anti-megacluster (il containment da solo è debole:
// un template d'agenzia condiviso dà inter/min alto su case diverse).
function descJaccard(a, b) {
  const sa = descShingles(a);
  const sb = descShingles(b);
  if (sa.size < 40 || sb.size < 40) return 0;
  let inter = 0;
  for (const s of sa) if (sb.has(s)) inter++;
  return inter / (sa.size + sb.size - inter);
}

// Distanza approssimata in metri tra due coordinate (equirettangolare: a
// queste latitudini e per raggi <1 km l'errore è trascurabile). null se
// un lato non ha coordinate valide.
export function coordDistanceM(a, b) {
  const ok = (v) => typeof v === 'number' && Number.isFinite(v);
  const latA = a.lat, lonA = a.lon ?? a.lng, latB = b.lat, lonB = b.lon ?? b.lng;
  if (!ok(latA) || !ok(lonA) || !ok(latB) || !ok(lonB)) return null;
  if (!latA || !latB) return null;
  const dx = (lonA - lonB) * 111320 * Math.cos(((latA + latB) / 2) * Math.PI / 180);
  const dy = (latA - latB) * 110540;
  return Math.sqrt(dx * dx + dy * dy);
}
function nearCoords(a, b, maxM) {
  const d = coordDistanceM(a, b);
  return d != null && d <= maxM;
}

// Nomi di PORTALE spacciati per agenzia sulle card degli aggregatori: non
// sono un'identità ("IMMOBILIARE.IT" sta su migliaia di annunci diversi).
const PORTAL_NAMES = new Set(['attico it', 'immobiliare it', 'casa it', 'idealista it',
  'subito it', 'wikicasa it', 'bakeca it', 'trovit', 'mitula', 'caasa', 'scheda agenzia', '']);
// Agenzia "compatibile" per il match da testo copiato: stessa agenzia vera,
// oppure un lato senza agenzia E l'altro non è un nome-portale. Due nomi di
// portale diversi (CASA.IT vs IMMOBILIARE.IT) NON provano nulla, ma non sono
// nemmeno un conflitto: il match lì si decide su testo+prezzo+mq.
function agencyCompatible(a, b) {
  const x = norm(a.agenzia); const y = norm(b.agenzia);
  if (x && y) return x === y || x.includes(y) || y.includes(x);
  const known = x || y;
  return !PORTAL_NAMES.has(known);
}

// Card "cieca" (11/12): la riga di listino di un aggregatore — solo
// boilerplate ("4 foto Appartamento 149.000 € Borgo Panigale, Bologna 2 Locali
// 1 Bagno 65 m² in Immobiliare.it"), senza indirizzo, senza hash foto e senza
// un'agenzia vera. Da sola non prova niente (R2 richiede ≥150 shingles proprio
// per questo), ma è la COPIA sbiadita di un annuncio già raccolto: non porta
// informazione nuova, quindi va assorbita dal gemello informato invece di
// comparire come doppia riga tra i selezionati.
function hasEvidence(ad) {
  if (ad.descrizioneDaOrigine) return true;
  if (String(ad.descrizione || '').length >= 220) return true;
  if (String(ad.indirizzo || '').trim()) return true;
  if (ad.mediaHashes) return true;
  const ag = norm(ad.agenzia);
  return Boolean(ag) && !PORTAL_NAMES.has(ag);
}
const isBlindCard = (ad) => !hasEvidence(ad);

// Piano dichiarato in forme diverse ("Terra", "1°", "Primo"): 0 per i piani
// speciali, altrimenti il primo numero trovato. null se assente/non numerico.
function pianoNum(ad) {
  const p = String(ad.piano || '').toLowerCase();
  if (!p) return null;
  if (/terra|rialzato|seminterr|interrato/.test(p)) return 0;
  const m = p.match(/\d+/);
  return m ? Number(m[0]) : null;
}
const pianoConflictOf = (a, b) => {
  const pa = pianoNum(a); const pb = pianoNum(b);
  return pa != null && pb != null && pa !== pb;
};

// Civico citato NEL TESTO ("Via del Triumvirato n. 20"): se entrambi i lati
// dichiarano un civico (campo o testo) e divergono, sono stabili diversi.
function civicoTesto(ad) {
  const t = String(ad.descrizione || '').toLowerCase();
  const m = t.match(/\b(?:via|viale|piazza|vicolo|corso|strada)\s+[a-zàèéìòù' ]{3,40}?(?:\s+n\.?\s*|\s*,\s*)(\d{1,4})\b/);
  return m ? m[1] : '';
}
const civicoCampo = (ad) => String(ad.indirizzo || '').match(/(\d{1,4})[a-z]?(?:\s*\/\s*\d+)?\s*(?:,|$)/i)?.[1] || '';
const civicoConflictOf = (a, b) => {
  const va = civicoCampo(a) || civicoTesto(a);
  const vb = civicoCampo(b) || civicoTesto(b);
  return Boolean(va && vb && va !== vb);
};

// Città/provincia/brand in coda all'indirizzo ("…, Bologna (BO)",
// "…, Emilia Romagna | wikicasa.it") e civico: "Via X 38, Bologna (BO)" e
// "Via X 38/3" sono LA STESSA via (attico vs gabetti, 08/12).
const stripCityTail = (s) => s
  .replace(/\s+(emilia romagna|wikicasa it|immobiliare it|idealista it|casa it|attico it)\s*$/g, '')
  .replace(/\s+(bologna|pianoro|san lazzaro di savena|bo)\s*$/g, '')
  .replace(/\s+(emilia romagna|wikicasa it)\s*$/g, '')
  .replace(/\s+(bologna|pianoro|san lazzaro di savena|bo)\s*$/g, '')
  .replace(/\s+/g, ' ').trim();
const streetNameOf = (s) => stripCityTail(s).replace(/\s+\d+[a-z]?(?:\s*\d+)?$/, '').trim();
// Indirizzi ENTRAMBI presenti e DIVERSI = case diverse. Stessa via con civico
// diverso (o ignoto da un lato) NON è conflitto: lo decide il veto di zona.
const addrConflictOf = (a, b) => {
  const ia = stripCityTail(norm(a.indirizzo));
  const ib = stripCityTail(norm(b.indirizzo));
  if (!(ia.length >= 5 && ib.length >= 5) || ia === ib) return false;
  const sa = streetNameOf(ia); const sb = streetNameOf(ib);
  return !(sa.length >= 5 && sa === sb);
};

// Zona obbligatoria e compatibile: uguale, contenuta, o con almeno un token
// (lista "Aeroporto, Borgo Panigale") in comune. MAI adiacenza: le zone degli
// aggregatori sono ambigue (macro/micro) e un match lasco qui aprirebbe i
// megacluster che il veto di zona tiene chiusi.
function zoneTokens(ad) {
  const z = norm(ad.zona || ad.zonaQuartiere || '');
  if (z.length < 4) return [];
  return z.split(/[,/]|\s-\s/).map((s) => s.trim()).filter((s) => s.length >= 4);
}
function zoneCompat(a, b) {
  const za = norm(a.zona || a.zonaQuartiere || '');
  const zb = norm(b.zona || b.zonaQuartiere || '');
  if (za.length < 4 || zb.length < 4) return false;
  if (za === zb || za.includes(zb) || zb.includes(za)) return true;
  const ta = zoneTokens(a); const tb = zoneTokens(b);
  if (!ta.length || !tb.length) return false;
  return ta.some((x) => tb.some((y) => x === y || x.includes(y) || y.includes(x)));
}

// R3 — assorbimento delle card "cieche" degli aggregatori (mitula/trovit/caasa).
// Una cieca è la copia sbiadita di un annuncio già raccolto: stesso prezzo al
// centesimo, mq ±2, nessun conflitto di piano/civico/indirizzo/camere/locali.
// Non va dentro similarity(): la regola è asimmetrica (serve l'indirizzo solo
// dal lato informato) e un return 1 lì fonderebbe tra loro anche i gemelli
// informati della stessa cieca per transitività, scavalcando il veto
// addrConflict. Si applica quindi come pre-merge 1:N.
// Prova geografica (due percorsi):
//  A) zone dichiarate da ENTRAMBI i lati → compatibilità di zona (mai adiacenza);
//  B) il lato informato NON dichiara una zona confrontabile (trovacasa/subito
//     espongono solo l'indirizzo) → vicinanza delle coordinate (≤300 m), ma solo
//     se il punto dell'INFORMATO non è un CENTROIDE di zona condiviso (punto
//     esatto usato da ≥3 annunci: 44.51949,11.27618 "Borgo Panigale" sta su 29
//     annunci e non prova niente). Il punto della cieca può invece essere un
//     centroide: gli aggregatori geocodificano il quartiere, è la norma.
//     Caso reale 11/12: mitula "Arcoveggio" 65k/50mq ↔ trovacasa Via Fioravanti
//     99 (d=254 m, informato puntuale) era doppia riga tra i BIG perché il
//     trovacasa non pubblica la zona.
function blindRejectReason(blind, informed, { centroids = null } = {}) {
  if (!isBlindCard(blind)) return 'blindNonCieca';
  if (isBlindCard(informed)) return 'informatoCieco';
  // Una cieca che dichiara un ID d'origine va lasciata al clustering: lì
  // sameOriginId la lega all'annuncio GIUSTO, mentre R3 la darebbe al più ricco.
  if (originKeys(blind).length) return 'ciecaConOrigini';
  const ca = norm(comuneEffettivo(blind)); const cb = norm(comuneEffettivo(informed));
  if (ca && cb && ca !== cb) return 'comuneDiverso';
  if (blind.prezzo == null || informed.prezzo == null) return 'prezzoManca';
  if (blind.prezzo !== informed.prezzo) return 'prezzoDiverso';
  if (blind.superficieMq == null || informed.superficieMq == null) return 'mqManca';
  if (Math.abs(blind.superficieMq - informed.superficieMq) > 2) return 'mqOltre2';
  if (pianoConflictOf(blind, informed)) return 'pianoConflict';
  if (civicoConflictOf(blind, informed)) return 'civicoConflict';
  if (addrConflictOf(blind, informed)) return 'addrConflict';
  if (blind.camere != null && informed.camere != null && blind.camere !== informed.camere) return 'camereDiverse';
  if (blind.locali != null && informed.locali != null && blind.locali !== informed.locali) return 'localiDiversi';
  const za = norm(blind.zona || blind.zonaQuartiere || '');
  const zb = norm(informed.zona || informed.zonaQuartiere || '');
  // Percorso A: zone dichiarate da entrambi → compatibilità (o conflitto = veto).
  if (za.length >= 4 && zb.length >= 4) return zoneCompat(blind, informed) ? null : 'zonaIncompat';
  // Percorso B: manca una zona confrontabile → coordinate vicine e NON centroidi.
  const key = (ad) => (typeof ad.lat === 'number' && typeof ad.lon === 'number'
    ? `${ad.lat.toFixed(5)},${ad.lon.toFixed(5)}` : '');
  const kb = key(blind); const ki = key(informed);
  if (!kb || !ki) return 'noCoordinate'; // senza coordinate non resta alcuna prova
  // Veto solo se il lato INFORMATO è un centroide di zona: una cieca geocodifica
  // per natura il QUARTIERE (mitula/trovit condividono lo stesso punto di zona),
  // quindi il suo punto può essere un centroide senza che questo invalidi nulla.
  // Se invece l'informato è su un centroide, la sua posizione non è un civico
  // preciso e "vicini 300 m" significherebbe solo "stesso quartiere".
  if (centroids && centroids.has(ki)) return 'centroideInformato';
  return nearCoords(blind, informed, 300) ? null : 'coordinateLontane';
}
function blindAbsorbable(blind, informed, ctx) {
  return blindRejectReason(blind, informed, ctx) === null;
}

// Punteggio di similarità 0..1 tra due annunci di portali diversi.
// Comune EFFETTIVO per il dedup: una frazione nota di un altro comune target
// (FRAZIONI_NOTE, verificata Nominatim) corregge il comune sbagliato
// dell'aggregatore — mitula "3 locali a Livergnano" dichiara Bologna ma
// Livergnano è Pianoro: senza correzione il veto comune impediva la fusione
// col gemello flatsearch e il sito serviva due righe (segnalato 11/12).
export function comuneEffettivo(ad) {
  return (comuneDaFrazione(ad.zona || ad.zonaQuartiere, ad.comune) || ad.comune || '');
}

// Tipologia dichiarata nel TITOLO del portale ("Bilocale in vendita…",
// "Monolocale in vendita…"): numero di camere implicato dalla parola.
// I titoli-incipit degli aggregatori ("Descrizione Rif: M157V - Monolocale
// soppalcato…") NON contano: sono l'inizio della descrizione dell'agenzia,
// che può usare "monolocale" per un soppalcato che idealista chiama bilocale
// (Via Ercole Nani: stesso annuncio, titolo idealista "Bilocale" ma testo
// "Monolocale soppalcato" — non è un conflitto di identità).
const TIPOLOGIA_TITOLO = [
  [/\bmonolocale\b/, 0], [/\bbilocale\b/, 1], [/\btrilocale\b/, 2],
  [/\bquadrilocale\b/, 3], [/\bpentalocale\b/, 4],
];
function tipologiaTitolo(ad) {
  const t = String(ad.titolo || '').trim();
  if (/^descrizione\b/i.test(t)) return null;
  const x = t.toLowerCase();
  for (const [re, n] of TIPOLOGIA_TITOLO) if (re.test(x)) return n;
  return null;
}

export function similarity(a, b) {
  if (a.portale === b.portale && a.id === b.id) return 1;
  // Tipologie dichiarate dai portali DIVERSE = unità diverse (fix 11/12):
  // "Bilocale" Via del Milliario 158k/40mq/1cam (Tempocasa) e "Monolocale"
  // Via Emilia Ponente 155k/40mq/0cam (Elena Delsignore) sono due case diverse
  // della stessa zona, ma il testo condivideva lessico e struttura daagenzia
  // (containment 0.79, jaccard 0.51) e la "copia sostanziale" li fondeva.
  // Il veto vale solo quando ENTRAMBI i titoli dichiarano una tipologia
  // esplicita: un titolo generico ("Appartamento in vendita…") non prova nulla.
  const tipA = tipologiaTitolo(a); const tipB = tipologiaTitolo(b);
  if (tipA != null && tipB != null && tipA !== tipB) return 0;
  // Stesso ID su DB condiviso: match definitivo (prezzo/mq possono differire di poco).
  if (sameSharedDbId(a, b)) return 1;
  // ID d'origine dichiarato dall'aggregatore: match definitivo.
  if (sameOriginId(a, b)) return 1;
  // DB Lifull condiviso trovit↔mitula: id foto/id annuncio coincidono.
  if (sameLifullId(a, b)) return 1;
  const ca = norm(comuneEffettivo(a));
  const cb = norm(comuneEffettivo(b));
  if (ca && cb && ca !== cb) return 0; // comuni diversi: mai lo stesso immobile
  // Zone/microzone DIVERSE = case diverse (fix 08/12): le card mitula sono
  // solo boilerplate ("Visualizza foto … 1 Locale 1 Bagno 40 m²") e senza
  // questo veto 155k/40mq a Borgo Panigale si fondeva con Santa Viola.
  // Stesso stabile può stare al confine di due zone: il veto vale solo se
  // NON c'è una prova forte (indirizzo uguale o testo copiato, sotto).
  const za = norm(a.zona);
  const zb = norm(b.zona);
  const zoneConflict = za.length >= 4 && zb.length >= 4 && za !== zb && !za.includes(zb) && !zb.includes(za);

  const priceDiff01 = a.prezzo > 0 && b.prezzo > 0
    ? Math.abs(a.prezzo - b.prezzo) / Math.max(a.prezzo, b.prezzo) : null;
  const pianoConflict = pianoConflictOf(a, b);
  const civicoConflict = civicoConflictOf(a, b);

  // Stessa foto nell'archivio media: identità definitiva a prescindere dai
  // campi (gli aggregatori ritoccano mq/testo). Richiede stesso comune (sopra).
  if (samePhoto(a, b)) return 1;
  // Testo copiato + prezzo identico + base fisica (mq ±3 OPPURE agenzia
  // compatibile): copia dell'annuncio anche senza foto (trovit→trovit con
  // UUID diversi, card trovit troncata "…" prefisso del testo originale).
  // Senza la base fisica i template d'agenzia ("Rif: … bilocale terzo piano
  // senza ascensore") fondono case diverse a 155k/45mq (megacluster 08/12).
  const mqNear3 = a.superficieMq != null && b.superficieMq != null && Math.abs(a.superficieMq - b.superficieMq) <= 3;
  const textCopy = a.prezzo != null && b.prezzo != null && a.prezzo === b.prezzo
      && (mqNear3 || agencyCompatible(a, b)) && descOverlap(a, b, 70) >= 0.85;
  if (textCopy) return 1;
  // Copia SOSTANZIALE del testo con prezzo STALE da un lato (10/12: subito
  // 661078728 ribassato 140k→130k, la copia su bilocale.it/caasa restava a
  // 140k): gli aggregatori non propagano i ribassi. Servono TUTTE le prove:
  // contenimento ≥0.75 su ≥200 shingles + Jaccard ≥0.45 (una vera copia, non
  // due testi che condividono il lessico immobiliare: coppia reale diversa
  // stava a containment 0.60/Jaccard 0.30), mq ±3, coordinate <500 m, prezzo
  // ±15%, nessun conflitto di zona né di piano dichiarato (piani diversi =
  // unità diverse, anche con testo simile).
  if (mqNear3 && !zoneConflict && !pianoConflict && !civicoConflict && nearCoords(a, b, 500)
      && priceDiff01 != null && priceDiff01 <= 0.15) {
    const sa = descShingles(a); const sb = descShingles(b);
    const minS = Math.min(sa.size, sb.size);
    if (minS >= 200) {
      let inter = 0;
      for (const s of sa) if (sb.has(s)) inter++;
      // contenimento 0.75: la copia dell'aggregatore riscrive apostrofi/spazi
      // ("all 'interno") e aggiunge intestazioni — ogni ritocco rompe ~3
      // shingles (Vicolo Case reale: 0.766 su copia letterale).
      if (inter / minS >= 0.75) {
        const jacc = inter / (sa.size + sb.size - inter);
        // Testi LUNGHI: due annunci diversi della stessa zona condividono
        // lessico e struttura ("proponiamo in vendita… camera matrimoniale…
        // doppio vetro") fino a jaccard 0.48 (coppia reale falsa 10/12).
        // Una vera copia lunga sta ≥0.50 (Vicolo Case: 0.503); la copia
        // TRONCATA dell'aggregatore (corto ≤350 shingles) è più sciupata
        // dai ritocchi: basta 0.45.
        const longText = minS > 350;
        if (jacc >= (longText ? 0.50 : 0.45)) return 1;
      }
    }
  }
  // Copia LUNGA del testo con un lato SENZA prezzo (trovit dopo un redetail
  // parziale: la card ricostruita non ha "139.000 €"). Il containment da solo
  // è debole (template d'agenzia), quindi si pretende una copia sostanziale:
  // overlap ≥0.9 con il corto ≥150 shingles (~200 caratteri) e ≥35% del lungo
  // OPPURE Jaccard ≥0.5 (quasi lo stesso testo). I template condivisi
  // ("Rif: … bilocale terzo piano senza ascensore") non arrivano a questi
  // livelli; senza questa via il doppione senza prezzo resterebbe orfano
  // (coppia trovit 6860 ↔ immobiliare 132292386, foto ridimensionate diverse).
  const priceUnknown = (a.prezzo == null) !== (b.prezzo == null);
  if (priceUnknown && !zoneConflict) {
    const sa = descShingles(a); const sb = descShingles(b);
    const minS = Math.min(sa.size, sb.size); const maxS = Math.max(sa.size, sb.size);
    if (minS >= 150) {
      let inter = 0;
      for (const s of sa) if (sb.has(s)) inter++;
      const containment = inter / minS;
      const jacc = inter / (sa.size + sb.size - inter);
      if ((containment >= 0.9 && minS / maxS >= 0.35) || jacc >= 0.5) return 1;
    }
  }

  const pa = a.prezzo;
  const pb = b.prezzo;
  if (pa == null || pb == null || pa <= 0 || pb <= 0) return 0;
  const priceDiff = Math.abs(pa - pb) / Math.max(pa, pb);

  const ma = a.superficieMq;
  const mb = b.superficieMq;
  const mqClose = ma != null && mb != null && Math.abs(ma - mb) <= 2;
  const mqDiff = ma != null && mb != null && ma > 0 && mb > 0
    ? Math.abs(ma - mb) / Math.max(ma, mb) : null;

  // Città/provincia/brand in coda all'indirizzo e civico: stripCityTail /
  // streetNameOf a livello modulo (condivisi con il pre-merge R3).
  const ia = stripCityTail(norm(a.indirizzo));
  const ib = stripCityTail(norm(b.indirizzo));
  const sa = streetNameOf(ia); const sb = streetNameOf(ib);
  const sameAddress = ia.length >= 5 && ia === ib;
  // Indirizzi ENTRAMBI presenti e DIVERSI = case diverse: veto (fix 08/12).
  // Prima bastava prezzo+mq per fondere Via Nicolò Pisano con Via del Milliario
  // e l'union-find concatenava i ponti in megacluster da 80-169 annunci.
  // Un testo "contenuto" non basta a scavalcarlo: la card-anteprima di un
  // portale è solo titolo+boilerplate (attico 55318136: 49 shingles) ed è
  // contenuta in QUALSIASI descrizione lunga dello stesso portale.
  // L'indirizzo è un campo strutturato: prevale sull'euristica testuale.
  if (addrConflictOf(a, b)) return 0;

  // --- Regole rafforzate sui "selezionati" (11/12) ---
  // R1: STESSO indirizzo normalizzato CON civico + mq ±3 + coordinate quasi
  // coincidenti (≤150 m) = stesso immobile anche se un portale espone un
  // prezzo stale. Caso reale: trovacasa "Via della Chiesa, 8" 98k/70mq ↔
  // flatsearch "Via della Chiesa 8" 109k/70mq, d=2 m — l'aggregatore non
  // propaga il ribasso (10,1%). Il gateAddr chiedeva prezzo ±2% e lasciava il
  // doppione tra i BIG. Il civico (cifra) è obbligatorio: due unità diverse
  // della stessa VIA senza numero non devono fondersi.
  if (sameAddress && /\d/.test(ia) && mqNear3 && !pianoConflict
      && priceDiff01 != null && priceDiff01 <= 0.15 && nearCoords(a, b, 150)) return 1;
  // R2: copia QUASI identica del testo (jaccard ≥0.55 su ≥150 shingles reali)
  // su coordinate vicine (≤200 m) scavalca il veto di ZONA qui sotto: due
  // portali etichettano lo stesso stabile con zone diverse. Caso reale: trovit
  // "Livergnano" ↔ flatsearch "Castello" (Via della Chiesa 8), jacc 0.78,
  // d=101 m. Le card-boilerplate (mitula, ~100 char → <150 shingles dopo la
  // pulizia) non arrivano qui: il testo deve essere sostanziale. Restano i
  // veti su piano e civico (unità/stabili davvero diversi).
  if (!pianoConflict && !civicoConflict && mqNear3
      && priceDiff01 != null && priceDiff01 <= 0.15 && nearCoords(a, b, 200)) {
    const saT = descShingles(a); const sbT = descShingles(b);
    const minT = Math.min(saT.size, sbT.size);
    if (minT >= 150) {
      let interT = 0;
      for (const s of saT) if (sbT.has(s)) interT++;
      if (interT / (saT.size + sbT.size - interT) >= 0.55) return 1;
    }
  }

  // Zone diverse senza indirizzo uguale: veto (le card-boilerplate non
  // provano nulla). L'indirizzo uguale scavalca: confine di zona. Vale anche
  // per la stessa via quando UN lato non pubblica il civico (09/12: via Da
  // Faenza 160k, "…da Faenza 46" su casadaprivato e senza civico su caasa,
  // zone "Navile" e "Bolognina"). Con civico DIVERSO su entrambi i lati sono
  // stabili diversi della stessa via: il veto resta.
  const sameStreet = sa.length >= 5 && sa === sb
    && (!/\d/.test(ia) || !/\d/.test(ib));
  if (zoneConflict && !sameAddress && !sameStreet) return 0;

  // Gate d'ingresso: serve una base forte (prezzo+mq oppure indirizzo+prezzo).
  const gateMq = priceDiff <= 0.01 && mqClose;
  // Indirizzo uguale + prezzo ±2%: se i mq sono ENTRAMBI noti e distano >3
  // sono due unità diverse della stessa via (wikicasa pubblica l'indirizzo
  // senza civico: "Via del Milliario" 40mq/158k e 44mq/155k sono due case).
  const mqFar = ma != null && mb != null && Math.abs(ma - mb) > 3;
  const gateAddr = sameAddress && priceDiff <= 0.02 && !mqFar;
  // Prezzo identico + mq vicini (±3 mq) anche senza indirizzo: candidati da
  // confermare (era ±5%: 44↔45 mq a 155k è comune a decine di bilocali diversi).
  const gatePrice = priceDiff === 0 && ma != null && mb != null && Math.abs(ma - mb) <= 3;
  if (!gateMq && !gateAddr && !gatePrice) return 0;

  let score = 0.5; // base forte superata
  if (priceDiff === 0) score += 0.15;
  else if (priceDiff <= 0.01) score += 0.1;
  if (mqClose) score += 0.1;
  if (sameAddress) score += 0.15;

  const aa = norm(a.agenzia);
  const ab = norm(b.agenzia);
  let sameAgency = false;
  if (aa && ab) {
    sameAgency = aa === ab || aa.includes(ab) || ab.includes(aa);
    if (sameAgency) score += 0.15;
    else score -= 0.2; // agenzie diverse sullo stesso prezzo/mq: probabili case diverse
  }
  if (a.camere != null && b.camere != null) {
    score += a.camere === b.camere ? 0.05 : -0.15;
  }
  if (a.locali != null && b.locali != null) {
    score += a.locali === b.locali ? 0.05 : -0.1;
  }
  const overlap = tokenOverlap(a.titolo, b.titolo);
  score += overlap >= 0.6 ? 0.1 : overlap >= 0.3 ? 0.05 : -0.05;

  // Anti-megacluster (fix 08/12): gatePrice senza indirizzo è debole — a
  // Bologna decine di bilocali stanno a 155.000 €/45 mq. "Attico.it" e simili
  // sono il nome del PORTALE, non un'agenzia: non contano come conferma.
  // Senza una conferma FORTE (stesso indirizzo, vera agenzia comune, titolo
  // quasi identico o testo copiato) il punteggio si ferma a 0.7 (< soglia).
  const realAgency = sameAgency && !PORTAL_NAMES.has(aa) && !PORTAL_NAMES.has(ab);
  const strong = sameAddress || realAgency || overlap >= 0.6 || descJaccard(a, b) >= 0.5;
  if (!strong) score = Math.min(score, 0.7);

  return Math.max(0, Math.min(1, score));
}

// Preferenza fonte: portale primario > agenzia > aggregatore > P2P minore.
export const SOURCE_PRIORITY = [
  'immobiliare', 'idealista', 'casait', 'wikicasa', 'subito', 'attico',
  'tecnocasa', 'tecnorete', 'tempocasa', 'remax',
  // Siti proprietari di agenzie (fonte diretta dell'annuncio, dopo le reti).
  'gabetti', 'toscano', 'professionecasa', 'grimaldi', 'kapitalre',
  'immobiliaresanlazzaro', 'mondore', 'vivacasa', 'ars', 'limmobiliare',
  'giacopini', 'abitarebologna', 'millecase', 'cavallo', 'alfaeomega',
  'grandicase', 'reportimmobiliare', 'livingin',
  'casadaprivato', 'bakeca',
  'trovacasa', 'trovit', 'mitula', 'casaclick', 'flatsearch',
];

function richness(ad) {
  let n = 0;
  if (ad.planimetrie?.length) n += 3;
  if (ad.lat != null) n += 2;
  if (ad.pubblicatoIl) n += 1;
  if (ad.descrizione?.length > 200) n += 1;
  if (ad.foto) n += 1;
  return n;
}

function pickWinner(cluster) {
  // Una card-boilerplate d'aggregatore (<300 char, senza testo d'origine) non
  // può vincere contro un gemello col testo dell'inserzionista: la card cieca
  // nasconde i motivi d'esclusione già rilevati sul gemello (09/12: mitula
  // "Róveri" SMA mentre il trovit gemello diceva "a Castel San Pietro").
  const informed = (ad) => Boolean(ad.descrizioneDaOrigine) || String(ad.descrizione || '').length >= 300;
  const anyInformed = cluster.some(informed);
  return cluster.slice().sort((x, y) => {
    const dead = Number(availabilityRank(x) === 2) - Number(availabilityRank(y) === 2);
    if (dead) return dead;
    if (anyInformed) {
      const ix = informed(x) ? 0 : 1;
      const iy = informed(y) ? 0 : 1;
      if (ix !== iy) return ix - iy;
    }
    const available = availabilityRank(x) - availabilityRank(y);
    if (available) return available;
    const px = SOURCE_PRIORITY.indexOf(x.portale);
    const py = SOURCE_PRIORITY.indexOf(y.portale);
    const rx = px < 0 ? 99 : px;
    const ry = py < 0 ? 99 : py;
    if (rx !== ry) return rx - ry;
    return richness(y) - richness(x);
  })[0];
}

// Raggruppa gli annunci in cluster (union-find sul punteggio di similarità).
// photoIndex (opzionale, da core/photo-hash.mjs buildPhotoIndex): coppie con
// foto identica/simile unite anche fuori dai bucket prezzo — un aggregatore
// può esporre un prezzo diverso dall'originale.
// Ritorna [{winner, fonti: [{portale, id, url, prezzo}], annunci: [...], duplicati: n}].
export function deduplicate(ads, { threshold = 0.75, photoIndex = null, verifiedPairs = null } = {}) {
  // NOTA: il confronto per foto (samePhoto) vale anche tra annunci dello
  // STESSO portale (trovit pubblica lo stesso immobile con UUID diversi e
  // foto identiche/specchiate): similarity non scarta la coppia same-portal.
  // Doppioni DELLO STESSO portale: alcuni aggregatori (flatsearch) pubblicano lo
  // stesso immobile con UUID diversi. Si collassano su indirizzo+prezzo+mq prima
  // del clustering cross-portale, che per costruzione confronta solo portali diversi.
  const bySelf = new Map();
  const uniq = [];
  for (const ad of ads) {
    const ind = norm(ad.indirizzo);
    const k = ind && ad.prezzo != null && ad.superficieMq != null
      ? `${ad.portale}|${norm(ad.comune)}|${ind}|${ad.prezzo}|${ad.superficieMq}`
      : null;
    if (k && bySelf.has(k)) {
      const at = bySelf.get(k);
      // tiene la versione più ricca; unisce gli ID d'origine dichiarati dai doppioni.
      // Copia difensiva: il JSON in ingresso non deve essere mutato.
      const merged = richness(ad) > richness(uniq[at]) ? { ...ad } : { ...uniq[at] };
      // Telefono: se la versione tenuta non lo espone, prendi quello del doppione.
      if (!merged.telefono) merged.telefono = ad.telefono || uniq[at].telefono || '';
      if (Array.isArray(ad.idsOrigine) && ad.idsOrigine.length) {
        const base = Array.isArray(merged.idsOrigine) ? merged.idsOrigine : [];
        const seen = new Set(base.map((o) => `${o.portale}:${o.id}`));
        merged.idsOrigine = [...base, ...ad.idsOrigine.filter((o) => !seen.has(`${o.portale}:${o.id}`))];
      }
      uniq[at] = merged;
      continue;
    }
    if (k) bySelf.set(k, uniq.length);
    uniq.push(ad);
  }
  ads = uniq;

  // R3 — assorbimento delle card "cieche" degli aggregatori (mitula/trovit/caasa).
  // Fuori da similarity(): la regola è asimmetrica (serve l'indirizzo solo dal
  // lato informato) e un `return 1` in similarity fonderebbe tra loro, per
  // transitività dell'union-find, anche i diversi gemelli informati della stessa
  // cieca — scavalcando il veto addrConflict che li tiene separati. Qui invece
  // ogni cieca viene assorbita da UN SOLO informato (il più ricco): l'informato
  // resta un annuncio, le cieche spariscono, nessun ponte tra informati.
  const informedIdx = [];
  for (let i = 0; i < ads.length; i += 1) if (!isBlindCard(ads[i])) informedIdx.push(i);
  // Centroidi di zona: punto esatto condiviso da ≥3 annunci (mitula/caasa
  // geocodificano il QUARTIERE, non il civico). Su questi punti la vicinanza
  // non prova niente: il percorso B di blindAbsorbable li esclude sul lato
  // informato (la cieca può starci sopra, è il suo comportamento normale).
  const coordCount = new Map();
  const coordKeyOf = (ad) => (typeof ad.lat === 'number' && typeof ad.lon === 'number'
    ? `${ad.lat.toFixed(5)},${ad.lon.toFixed(5)}` : '');
  for (const ad of ads) {
    const k = coordKeyOf(ad);
    if (k) coordCount.set(k, (coordCount.get(k) || 0) + 1);
  }
  const centroids = new Set([...coordCount.entries()].filter(([, n]) => n >= 3).map(([k]) => k));
  const absorbed = new Set();
  // Coppie confermate dal giudice AI: se una card cieca è già stata giudicata
  // "stesso immobile" di un annuncio preciso, R3 non la tocca (il verdetto AI
  // vale più dell'euristica prezzo/mq/zona).
  const aiKeys = new Set((verifiedPairs || []).flat());
  const hasDefinitiveLink = (blind) => {
    if (aiKeys.has(`${blind.portale}:${blind.id}`)) return true;
    for (let x = 0; x < ads.length; x += 1) {
      if (ads[x] === blind) continue;
      if (sameOriginId(blind, ads[x]) || sameLifullId(blind, ads[x])) return true;
    }
    return false;
  };
  for (let i = 0; i < ads.length; i += 1) {
    const blind = ads[i];
    if (!isBlindCard(blind) || absorbed.has(i)) continue;
    if (hasDefinitiveLink(blind)) continue;
    let best = -1;
    let bestRich = -1;
    for (const j of informedIdx) {
      if (j === i || absorbed.has(j)) continue;
      if (blindRejectReason(blind, ads[j], { centroids }) !== null) continue;
      const r = richness(ads[j]);
      if (r > bestRich) { bestRich = r; best = j; }
    }
    if (best < 0) continue;
    absorbed.add(i);
    // Vince SEMPRE il lato informato: la cieca non porta informazione nuova
    // (pickWinner potrebbe preferirla per priorità di portale). Le fonti e il
    // telefono della cieca vanno però conservati, come nel pre-merge same-portal.
    // Copia difensiva: il JSON in ingresso non deve essere mutato.
    const host = ads[best];
    const merged = { ...host };
    if (!merged.telefono) merged.telefono = blind.telefono || '';
    if (Array.isArray(blind.idsOrigine) && blind.idsOrigine.length) {
      const base = Array.isArray(merged.idsOrigine) ? merged.idsOrigine : [];
      const seen = new Set(base.map((o) => `${o.portale}:${o.id}`));
      merged.idsOrigine = [...base, ...blind.idsOrigine.filter((o) => !seen.has(`${o.portale}:${o.id}`))];
    }
    merged.assorbiti = [...(merged.assorbiti || []), {
      portale: blind.portale, id: blind.id, url: blind.url || '', prezzo: blind.prezzo,
      agenzia: blind.agenzia || '', telefono: blind.telefono || '',
      ...(blind.urlOrigine ? { urlOrigine: blind.urlOrigine } : {}),
      ...(blind.verificaOrigine ? { verificaOrigine: blind.verificaOrigine } : {}),
    }];
    ads[best] = merged;
  }
  if (absorbed.size) ads = ads.filter((_, i) => !absorbed.has(i));

  const parent = ads.map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  const union = (i, j) => { parent[find(i)] = find(j); };

  // Blocking per comune+prezzo arrotondato (bucket da 2k) per evitare O(n²) pieno.
  const buckets = new Map();
  ads.forEach((ad, i) => {
    if (ad.prezzo == null) return;
    // Bucket sul comune EFFETTIVO (frazione nota corregge l'aggregatore):
    // altrimenti la coppia Livergnano-Bologna/Livergnano-Pianoro non si
    // incontra mai nemmeno nei bucket prezzo.
    const ck = norm(comuneEffettivo(ad));
    const base = Math.round(ad.prezzo / 2000);
    for (const off of [-1, 0, 1]) {
      const key = `${ck}|${base + off}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(i);
    }
  });
  // Secondo blocking sugli ID d'origine: un match esatto va trovato anche se
  // l'aggregatore espone un prezzo diverso/obsoleto rispetto al portale diretto.
  const byOrigin = new Map();
  ads.forEach((ad, i) => {
    const keys = new Set(originKeys(ad));
    if (ad.id) keys.add(`${ad.portale}:${ad.id}`);
    // Chiave Lifull: il suffisso numerico di trovit/mitula e l'idIMG della foto
    // trovit sono lo stesso id di DB → bucket comune anche senza idsOrigine.
    // Anche il PREFISSO a 12 cifre (chiave immobile condivisa, suffisso listing
    // diverso): senza questo bucket la coppia non si incontra mai quando i
    // prezzi divergono oltre i bucket ±2k (Roveri/Castel San Pietro).
    if (ad.portale === 'trovit' || ad.portale === 'mitula') {
      const idn = String(ad.id || '').match(/(\d{10,})$/)?.[1];
      if (idn) {
        keys.add(`lifull:${idn}`);
        if (idn.length >= 12) keys.add(`lifullp:${idn.slice(0, 12)}`);
      }
      const img = lifullImgId([ad.foto, ...(Array.isArray(ad.fotoLista) ? ad.fotoLista : [])]);
      if (img) keys.add(`lifull:${img}`);
    }
    for (const k of keys) {
      if (!byOrigin.has(k)) byOrigin.set(k, []);
      byOrigin.get(k).push(i);
    }
  });
  for (const [origin, idxs] of byOrigin) {
    if (idxs.length > 1) buckets.set(`origin|${origin}`, idxs);
  }
  // Terzo blocking sulle foto: stessa immagine (sha esatto o dHash vicino)
  // = stesso immobile anche con prezzo diverso. Chiave "<portale>:<id>".
  if (photoIndex) {
    const posByKey = new Map();
    ads.forEach((ad, i) => posByKey.set(`${ad.portale}:${ad.id}`, i));
    const fotoBuckets = new Map();
    for (const [h, keys] of photoIndex.bySha || []) {
      const idxs = keys.map((k) => posByKey.get(k)).filter((i) => i != null);
      if (idxs.length > 1) fotoBuckets.set(`sha|${h}`, idxs);
    }
    for (const [p, list] of photoIndex.byPrefix || []) {
      const idxs = [...new Set(list.map((e) => posByKey.get(e.key)).filter((i) => i != null))];
      if (idxs.length > 1) fotoBuckets.set(`d|${p}`, idxs);
    }
    for (const [k, idxs] of fotoBuckets) buckets.set(k, idxs);
  }

  // Coppie confermate dal giudice AI "stesso_immobile" (dedup-ai.mjs, noul
  // ≥ soglia alta): fusione come gli idsOrigine. L'AI può solo UNIRE coppie
  // che le regole non osano fondere, mai separare ciò che le regole uniscono.
  if (Array.isArray(verifiedPairs) && verifiedPairs.length) {
    const posByKey = new Map();
    ads.forEach((ad, i) => posByKey.set(`${ad.portale}:${ad.id}`, i));
    for (const [ka, kb] of verifiedPairs) {
      const i = posByKey.get(ka), j = posByKey.get(kb);
      if (i != null && j != null && i !== j) union(i, j);
    }
  }

  // Confronto geografico MIRATO (10/12): coppie entro 500 m, mq ±3, prezzo
  // ±15% ma FUORI dai bucket prezzo ±2k (ribasso non propagato: 140k stale
  // vs 130k reale). Non allarga i bucket esistenti: le union passano solo
  // dai gate forti di similarity (la copia sostanziale del testo qui sopra).
  // Un bucket geo allargato creava ponti falsi tra case diverse della stessa
  // zona (43 annunci in un cluster, verificato 10/12): qui si confronta la
  // sola coppia, senza espandere il vicinato dei bucket prezzo.
  const geoPairs = [];
  {
    const geoCells = new Map();
    ads.forEach((ad, i) => {
      const lat = ad.lat, lon = ad.lon ?? ad.lng;
      if (typeof lat !== 'number' || typeof lon !== 'number' || !lat) return;
      if (ad.superficieMq == null || !(ad.prezzo > 0)) return;
      const cx = Math.round(lat / 0.005), cy = Math.round(lon / 0.005);
      const k = `geo|${cx}|${cy}`;
      if (!geoCells.has(k)) geoCells.set(k, []);
      geoCells.get(k).push(i);
    });
    const seenGeo = new Set();
    for (const [k, idxs] of geoCells) {
      const [gx, gy] = k.slice(4).split('|').map(Number);
      const near = [];
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const list = geoCells.get(`geo|${gx + ox}|${gy + oy}`);
          if (list) near.push(...list);
        }
      }
      for (const i of idxs) {
        for (const j of near) {
          if (j <= i) continue;
          const pk = `${i}:${j}`;
          if (seenGeo.has(pk)) continue;
          seenGeo.add(pk);
          const A = ads[i], B = ads[j];
          if (Math.abs(A.superficieMq - B.superficieMq) > 3) continue;
          if (Math.abs(A.prezzo - B.prezzo) / Math.max(A.prezzo, B.prezzo) > 0.15) continue;
          if (!nearCoords(A, B, 500)) continue;
          geoPairs.push([i, j]);
        }
      }
    }
  }

  const compared = new Set();
  for (const [i, j] of geoPairs) {
    compared.add(`${i}:${j}`);
    if (similarity(ads[i], ads[j]) >= threshold) union(i, j);
  }
  for (const idxs of buckets.values()) {
    for (let x = 0; x < idxs.length; x++) {
      for (let y = x + 1; y < idxs.length; y++) {
        const i = idxs[x]; const j = idxs[y];
        const pk = i < j ? `${i}:${j}` : `${j}:${i}`;
        if (compared.has(pk)) continue;
        compared.add(pk);
        // Gli ID sono la stessa chiave solo entro un portale: tra portali diversi
        // un ID numerico uguale è una coincidenza, non un match.
        // Foto identica = match definitivo, ma SOLO stesso comune (foto stock
        // condivise tra agenzie diverse non devono fondere case diverse).
        // samePhoto è già dentro similarity (gate forte, ritorna 1).
        const ca = norm(ads[i].comune); const cb = norm(ads[j].comune);
        const photoMatch = (!ca || !cb || ca === cb) && samePhoto(ads[i], ads[j]);
        if (sameOriginId(ads[i], ads[j]) || sameLifullId(ads[i], ads[j]) || photoMatch || similarity(ads[i], ads[j]) >= threshold) union(i, j);
      }
    }
  }

  const groups = new Map();
  ads.forEach((ad, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(ad);
  });

  return [...groups.values()].map((cluster) => {
    const assorbiti = cluster.flatMap((a) => a.assorbiti || []);
    const sources = [...cluster, ...assorbiti];
    let winner = pickWinner(cluster);
    if (winner.alternativaDaVerificare) { winner = { ...winner }; delete winner.alternativaDaVerificare; }
    // Dati dal gemello informato, navigazione dalla fonte verificata viva.
    const live = sources.find((a) => availabilityRank(a) === 0);
    if (live && availabilityRank(winner) !== 0) {
      winner = { ...winner, urlOrigine: live.urlOrigine || live.url, verificaOrigine: live.verificaOrigine };
    }
    if (!live && sources.some((a) => availabilityRank(a) === 2)) winner = { ...winner, alternativaDaVerificare: true };
    // Telefono: se il vincitore non lo pubblica, prendi il primo del cluster
    // che lo espone. Copia difensiva: pickWinner ritorna l'oggetto originale.
    if (!winner.telefono) {
      const conTel = cluster.find((a) => a.telefono);
      if (conTel) winner = { ...winner, telefono: conTel.telefono };
    }
    // R3: le card cieche assorbite nel pre-merge non sono più nell'array, ma
    // restano fonti dell'annuncio e vanno contate tra i duplicati.
    if (assorbiti.length || winner.assorbiti) {
      const { assorbiti: _drop, ...rest } = winner;
      winner = rest;
    }
    const fonti = cluster.map((a) => ({
      portale: a.portale, id: a.id, url: a.url, prezzo: a.prezzo, agenzia: a.agenzia || '', telefono: a.telefono || '',
      ...(a.urlOrigine ? { urlOrigine: a.urlOrigine } : {}),
      ...(a.verificaOrigine ? { verificaOrigine: a.verificaOrigine } : {}),
    })).concat(assorbiti);
    return {
      winner,
      annunci: cluster,
      duplicati: cluster.length - 1 + assorbiti.length,
      fonti,
    };
  });
}
