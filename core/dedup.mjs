// Deduplicazione cross-portale per la sezione GLOBAL.
// Stesso immobile su più portali = (comune, prezzo ±1%, mq ±2) o
// (indirizzo normalizzato + prezzo ±2%), con conferme da agenzia/camere/locali/titolo.
// Match automatico con punteggio ≥ 0.75. Il cluster conserva TUTTE le fonti.

import { lifullImgId } from './media-normalize.mjs';

const norm = (s) => String(s || '')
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
  return out;
}

// Chiave "<portale>:<id>" dall'URL di un portale d'origine verificato.
export function originKeyFromUrl(url) {
  const u = String(url || '');
  if (!u) return '';
  let m;
  if ((m = u.match(/wikicasa\.it\/annuncio\/(\d+)/i))) return `wikicasa:${m[1]}`;
  if ((m = u.match(/immobiliare\.it\/annunci\/(\d+)/i))) return `immobiliare:${m[1]}`;
  if ((m = u.match(/idealista\.it\/(?:immobile|en\/immobile)\/(\d+)/i))) return `idealista:${m[1]}`;
  if ((m = u.match(/casa\.it\/immobili\/(?:idl\/)?(\d+)/i))) return `casait:${m[1]}`;
  if ((m = u.match(/subito\.it\/.*?(\d{6,})\.htm/i))) return `subito:${m[1]}`;
  if ((m = u.match(/trovacasa\.it\/(?:annuncio\/)?(bo-tc-[\d-]+)/i))) return `trovacasa:${m[1]}`;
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
  return (ka && ka === ib) || (kb && kb === ia);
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

// Punteggio di similarità 0..1 tra due annunci di portali diversi.
export function similarity(a, b) {
  if (a.portale === b.portale && a.id === b.id) return 1;
  // Stesso ID su DB condiviso: match definitivo (prezzo/mq possono differire di poco).
  if (sameSharedDbId(a, b)) return 1;
  // ID d'origine dichiarato dall'aggregatore: match definitivo.
  if (sameOriginId(a, b)) return 1;
  // DB Lifull condiviso trovit↔mitula: id foto/id annuncio coincidono.
  if (sameLifullId(a, b)) return 1;
  const ca = norm(a.comune);
  const cb = norm(b.comune);
  if (ca && cb && ca !== cb) return 0; // comuni diversi: mai lo stesso immobile
  // Zone/microzone DIVERSE = case diverse (fix 08/12): le card mitula sono
  // solo boilerplate ("Visualizza foto … 1 Locale 1 Bagno 40 m²") e senza
  // questo veto 155k/40mq a Borgo Panigale si fondeva con Santa Viola.
  // Stesso stabile può stare al confine di due zone: il veto vale solo se
  // NON c'è una prova forte (indirizzo uguale o testo copiato, sotto).
  const za = norm(a.zona);
  const zb = norm(b.zona);
  const zoneConflict = za.length >= 4 && zb.length >= 4 && za !== zb && !za.includes(zb) && !zb.includes(za);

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

  // Città/provincia/brand in coda all'indirizzo ("…, Bologna (BO)",
  // "…, Emilia Romagna | wikicasa.it") e civico: "Via X 38, Bologna (BO)" e
  // "Via X 38/3" sono LA STESSA via (attico vs gabetti, 08/12).
  const stripCity = (s) => s
    .replace(/\s+(emilia romagna|wikicasa it|immobiliare it|idealista it|casa it|attico it)\s*$/g, '')
    .replace(/\s+(bologna|pianoro|san lazzaro di savena|bo)\s*$/g, '')
    .replace(/\s+(emilia romagna|wikicasa it)\s*$/g, '')
    .replace(/\s+(bologna|pianoro|san lazzaro di savena|bo)\s*$/g, '')
    .replace(/\s+/g, ' ').trim();
  const streetOf = (s) => stripCity(s).replace(/\s+\d+[a-z]?(?:\s*\d+)?$/, '').trim();
  const ia = stripCity(norm(a.indirizzo));
  const ib = stripCity(norm(b.indirizzo));
  const sameAddress = ia.length >= 5 && ia === ib;
  // Indirizzi ENTRAMBI presenti e DIVERSI = case diverse: veto (fix 08/12).
  // Prima bastava prezzo+mq per fondere Via Nicolò Pisano con Via del Milliario
  // e l'union-find concatenava i ponti in megacluster da 80-169 annunci.
  // Un testo "contenuto" non basta a scavalcarlo: la card-anteprima di un
  // portale è solo titolo+boilerplate (attico 55318136: 49 shingles) ed è
  // contenuta in QUALSIASI descrizione lunga dello stesso portale.
  // L'indirizzo è un campo strutturato: prevale sull'euristica testuale.
  const sa = streetOf(ia); const sb = streetOf(ib);
  const addrConflict = ia.length >= 5 && ib.length >= 5 && ia !== ib
    && !(sa.length >= 5 && sa === sb); // stessa via, civico diverso: non è conflitto
  if (addrConflict) return 0;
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
    if (anyInformed) {
      const ix = informed(x) ? 0 : 1;
      const iy = informed(y) ? 0 : 1;
      if (ix !== iy) return ix - iy;
    }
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
export function deduplicate(ads, { threshold = 0.75, photoIndex = null } = {}) {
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
    const ck = norm(ad.comune);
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
    if (ad.portale === 'trovit' || ad.portale === 'mitula') {
      const idn = String(ad.id || '').match(/(\d{10,})$/)?.[1];
      if (idn) keys.add(`lifull:${idn}`);
      const img = lifullImgId([ad.foto, ...(Array.isArray(ad.fotoLista) ? ad.fotoLista : [])]);
      if (img) keys.add(`lifull:${img}`);
    }
    for (const k of keys) {
      if (!byOrigin.has(k)) byOrigin.set(k, []);
      byOrigin.get(k).push(i);
    }
  });
  for (const idxs of byOrigin.values()) {
    if (idxs.length > 1) buckets.set(`origin|${idxs[0]}`, idxs);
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

  const compared = new Set();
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
    let winner = pickWinner(cluster);
    // Telefono: se il vincitore non lo pubblica, prendi il primo del cluster
    // che lo espone. Copia difensiva: pickWinner ritorna l'oggetto originale.
    if (!winner.telefono) {
      const conTel = cluster.find((a) => a.telefono);
      if (conTel) winner = { ...winner, telefono: conTel.telefono };
    }
    return {
      winner,
      annunci: cluster,
      duplicati: cluster.length - 1,
      fonti: cluster.map((a) => ({
        portale: a.portale, id: a.id, url: a.url, prezzo: a.prezzo, agenzia: a.agenzia || '', telefono: a.telefono || '',
      })),
    };
  });
}