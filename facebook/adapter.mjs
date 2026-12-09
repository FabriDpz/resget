// Adattatore Facebook — gruppi immobiliari (canale P2P, sessione autenticata nel
// profilo persistente facebook/profile/). Ricognizione DOM verificata 2026-11-26.
//
// Due canali di raccolta, entrambi dal feed del gruppo (lista VIRTUALIZZATA: i post
// fuori viewport escono dal DOM → harvest incrementale a ogni scroll, mai una lettura
// finale):
//  1) LISTING EMBEDDED ("Acquisti e vendite"): anchor verso /commerce/listing/<id> o
//     ?product_id=<id>. ID stabile → dedup affidabile, dettaglio strutturato
//     (prezzo + luogo + camere nel body). Canale prioritario.
//  2) POST DI TESTO: contenitore `[role="article"]`, testo nei `div[dir="auto"]`
//     lunghi (i role=article NON hanno innerText utile), permalink
//     /groups/<gid>/posts/<pid>/ come ID quando presente (altrimenti hash del testo).
//
// Gotcha DOM (strategia.md §Criticità, confermati 26/11):
//  - rumore anti-scraping: <span>Facebook</span> + zero-width (U+200B-200D, U+034F,
//    U+FEFF) dentro ogni post → sanitizzazione obbligatoria;
//  - testo troncato "… Altro...": cliccare i bottone "Altro" PRIMA di leggere;
//  - mai innerText dell'intero post (contiene UI e commenti).
//
// Fail-closed (policy §8, D4): checkBlocked su 403/CAPTCHA → BlockedError, cooldown
// 24h gestito dal runner; nessun aggiramento. Ritmo: ≤ maxAds post, ≤ MAX_SCROLLS per
// gruppo, pause umane. Le informazioni mancanti NON scartano l'annuncio (D2 fail-open):
// prezzo assente, affitto, non-residenziale e fuori zona li escludono i filtri centrali
// (core/filters.mjs applyProfiles) — qui si estrae solo ciò che la pagina espone.

import { sleep, rand, humanPause, checkBlocked, gotoResilient } from '../core/human.mjs';
import { bedroomsFromText, zonaFromDescrizione } from '../core/schema.mjs';
import { indirizzoDaTitolo } from '../core/enrich.mjs';
import { FRAZIONI_NOTE } from '../core/frazione-centri.mjs';
import { ALLOWED_COMUNI, COMUNI_FUORI } from '../core/geo.mjs';
import { telefoniNelTesto } from '../core/phone.mjs';

// Gruppi in vaglio. Priorità: gruppo iscritto (26/11, joined-groups.mjs) e i gruppi
// VENDITA pubblici con miglior segnale di resa dalla ricognizione 15/11 (strategia.md).
// Extra via env: FB_GROUPS="1234567890,abcdefgh"
const GROUPS = [
  { gid: '109764239152', name: 'vendita case tra privati', joined: true },
  { gid: '778236132285506', name: 'Bologna - annunci immobiliari tra privati' },
  { gid: '4064492833563765', name: 'Solo tra Privati Appartamento Compro e Vendo a Bologna' },
  { gid: '1141916849589069', name: 'Annunci Case Bologna - Da privato a privato' },
  { gid: '561217337952828', name: 'Vendo compro affitto casa a Bologna' },
  { gid: 'bolognacasavendo', name: 'Bologna Casa Vendo Affitto' },
  { gid: '5637513676278860', name: 'Vendita case in privato (nazionale)' },
  { gid: '1259036065159344', name: 'VENDERE CASA DA PRIVATO A PRIVATO (nazionale)' },
  // Aggiunti 26/11 per il vaglio completo dei gruppi PUBBLICI censiti in strategia.md.
  { gid: 'appartamento.a.costa', name: 'Case in Vendita Bologna' },
  { gid: 'bologna.affittovendita', name: 'BOLOGNA - AFFITTO E VENDITA' },
  { gid: '540022972026966', name: 'Compro e vendo casa da privato (nazionale)' },
  { gid: '111377986220842', name: 'Da privati a privati affitti vendite case terreni (nazionale)' },
  // Esclusi perché PRIVATI (serve iscrizione+approvazione, non chiesta):
  // vendocasaprivatobologna, 757900277680104, 982604775084615, 872384882869961.
].concat((process.env.FB_GROUPS || '').split(',').filter(Boolean).map((gid) => ({ gid: gid.trim(), name: gid.trim() })));

const MAX_SCROLLS = Number(process.env.FB_MAX_SCROLLS || 12);

// ------------------------------------------------------- parsing di testo libero

// Numero italiano in testo libero: "145.000" → 145000 (separatore migliaia),
// "95000" → 95000, "2,5" / "2.5" → 2.5 (decimale, per "mln").
function toNumber(tok) {
  const s = String(tok).replace(/[.,]+$/, '');
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) return parseInt(s.replace(/\./g, ''), 10);
  if (/^\d{1,3}[.,]\d{1,2}$/.test(s)) return parseFloat(s.replace(',', '.'));
  const p = s.replace(/[^\d]/g, '');
  return p ? parseInt(p, 10) : NaN;
}

// Scala dichiarata dal testo attorno al numero: k / mila / 000 → migliaia,
// mln / milioni → milioni. "000" come token separato ("euro 120 000").
function scaleOf(raw) {
  const s = String(raw).toLowerCase();
  if (/\bmln\b|milioni|millioni/.test(s)) return 1e6;
  if (/\d\s*k(?![a-z])|\bmila\b|\s000\b/.test(s)) return 1000;
  return 1;
}

// Estrae il prezzo di VENDITA da testo libero. Forme reali osservate nei gruppi:
// "€ 95.000", "95.000 euro", "euro 590k", "120 mila", "2.5 mln", "prezzo 165000",
// "richiesta: 145.000". Ritorna null se nessun segnale prezzo plausibile:
// fail-open, è il filtro centrale "Prezzo non dichiarato" a marcare l'annuncio.
export function extractPrezzo(text) {
  const t = String(text).replace(/\s+/g, ' ');
  const NUM = '\\d[\\d.,]*\\d|\\d';
  const SCALE = '(?:\\s{0,3}(?:k(?![a-z])|mila\\b|000\\b|mln\\b|milioni\\b|millioni\\b))?';
  const UNITS = '(?!\\s*(?:mq|m²|m2|metri|locali|vani|camer|bagn|ann[oi]|mesi|giorn|km|euro|€))';
  const pats = [
    // simbolo/valuta prima del numero ("€ 95.000", "euro 120k")
    new RegExp(`(?:€|eur[oi]?)\\s*(${NUM})${SCALE}`, 'gi'),
    // numero seguito da simbolo/valuta ("95.000 €", "145.000 euro")
    new RegExp(`(${NUM})${SCALE}\\s*(?:€|eur[oi]?)`, 'gi'),
    // numero + abbreviazione di scala senza valuta ("590k", "2.5 mln", "120 mila")
    new RegExp(`(${NUM})\\s*(?:k(?![a-z])|mila\\b|mln\\b|milioni\\b)`, 'gi'),
    // parole prezzo/richiesta/offerta seguite dal numero
    new RegExp(`\\b(?:prezz\\w*|richiest\\w*|offert\\w*)\\D{0,12}?(${NUM})${SCALE}`, 'gi'),
    // numero italiano completo già da solo ("… prezzo, 145.000, …"): esclude le
    // misure (mq, locali, camere…) con il lookahead, il range fa il resto.
    new RegExp(`\\b(\\d{1,3}\\.\\d{3}(?:\\.\\d{3})?)${UNITS}`, 'gi'),
  ];
  const cands = [];
  for (const re of pats) {
    for (const m of t.matchAll(re)) {
      const base = toNumber(m[1]);
      if (Number.isNaN(base)) continue;
      const v = Math.round(base * scaleOf(m[0]));
      // Plausibilità vendita residenziale in area BO: 15k–2M. Sotto 15k è quasi
      // sempre un canone mensile (detectAffitto centrale lo conferma), sopra 2M
      // è fuori target e spesso un'altra valuta/totale.
      if (v >= 15000 && v <= 2000000) cands.push(v);
    }
  }
  if (!cands.length) return null;
  // Il prezzo dichiarato di solito è il più alto tra i numeri del post (i minori
  // sono caparra, spese, "anticipo"): prendiamo il massimo nel range.
  return Math.max(...cands);
}

const MQ_RE = /\b(\d{2,3}(?:[.,]\d{1,2})?)\s*(?:mq|m²|m2|metri(?:\squadr)?\b)/i;
// Forma con l'etichetta PRIMA del numero, molto comune nei post ("mq. 104",
// "Superficie mq 120"): senza questo pattern la superficie restava assente anche
// quando il testo era corretto (smoke 28/11, P10165303131334153 "Vendo trilocale mq. 104").
const MQ_RE_ETICHETTA = /\b(?:mq|m²|m2|metri\s*quadrati?)\s*[:.]?\s*(\d{2,4}(?:[.,]\d{1,2})?)/i;
export function extractMq(text) {
  // Run 27/11: "0 mq" (L1400788449791291) diventava superficieMq=0, cioè un dato
  // falso invece che assente. Sotto 10 mq non è un'immobile abitabile: è "n.d.".
  const m = String(text).match(MQ_RE) || String(text).match(MQ_RE_ETICHETTA);
  if (!m) return null;
  const v = Math.round(parseFloat(m[1].replace(',', '.')));
  return v >= 10 && v <= 2000 ? v : null;
}

const LOCALI_WORDS = { monolocale: 1, mono: 1, bilocale: 2, trilocale: 3, quadri: 4, quattro: 4, cinque: 5, attico: 2, loft: 2 };
function extractLocali(text) {
  const t = String(text).toLowerCase();
  const m = t.match(/\b(\d{1,2})\s*(?:locali|vani|vani\s*catastali)\b/);
  if (m) return Math.min(parseInt(m[1], 10), 12);
  for (const [w, n] of Object.entries(LOCALI_WORDS)) if (new RegExp(`\\b${w}\\b`).test(t)) return n;
  return null;
}

function extractCamere(text) {
  const t = String(text).toLowerCase();
  const m = t.match(/\b(\d{1,2})\s*camer\w*/);
  if (m) return parseInt(m[1], 10);
  const nb = (t.match(/\b(?:camera|camere)\b/g) || []).length;
  return nb > 0 && nb <= 6 ? nb : null;
}

function extractBagni(text) {
  const m = String(text).match(/\b(\d{1,2})\s*bagn\w*/i);
  return m ? parseInt(m[1], 10) : null;
}

// Tipologia: solo valori residenziali (un "box" o "terreno" dichiarato va comunque
// salvato: lo scarta detectNonResidential, che ha regex più ampie e tracciabili).
function extractTipologia(text) {
  const t = String(text).toLowerCase();
  const table = [
    ['attico', 'Attico'], ['loft', 'Loft'], ['mansard', 'Mansarda'],
    ['rustic|casale', 'Rustico'], ['villetta', 'Villetta'], ['villa\b', 'Villa'],
    ['monolocal', 'Monolocale'], ['biloc|2 locali', 'Bilocale'],
    ['triloc|3 locali', 'Trilocale'], ['quadriloc|4 locali', 'Quadrilocale'],
    ['appartament', 'Appartamento'], ['camera|stanza', 'Camera'],
    ['box|garage', 'Box/Garage'], ['terren|appezzament', 'Terreno'],
  ];
  for (const [re, label] of table) if (new RegExp(`\\b${re}`, 'i').test(t)) return label;
  return '';
}

function extractPiano(text) {
  const t = String(text).toLowerCase();
  const m = t.match(/\bpiano\s+(primo|secondo|terzo|quarto|quinto|sesto|settimo|ottavo|nono|decimo|\d{1,2})\b/);
  if (m) return m[1];
  if (/\bpiano terra\b|__piano rialzato/.test(t)) return /rialzato/.test(t) ? 'Rialzato' : 'Terra';
  if (/\bseminterrat/.test(t)) return 'Seminterrato';
  return '';
}

function extractStato(text) {
  const t = String(text).toLowerCase();
  if (/ristretturat|rifinit|recente|come nuovo|nuovo\b/.test(t)) return 'Ristrutturato';
  if (/da\s+(ristrutturare|rifare|ammodernare|recuperare)/.test(t)) return 'Da ristrutturare';
  if (/abitabile|in\s+buono\s+stato|manutenzione ordinaria/.test(t)) return 'Buono';
  if (/in\s+cattivo\s+stato|da\s+demolire|inutilizzabile|fatiscent/.test(t)) return 'Da ristrutturare';
  return '';
}

function parseDateLabel(raw) {
  const t = String(raw || '').toLowerCase();
  const now = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  if (/second|minut|ora\b|adesso|oggi|recenter|just now/.test(t)) return iso(now);
  const y = t.match(/\b(?:ayer|hace|ieri)\b/) ? 1 : null;
  if (y != null) return iso(new Date(now.getTime() - y * 86400000));
  const w = t.match(/(\d{1,2})\s*(?:week|settimanal|giorni?)\b/);
  if (w) return iso(new Date(now.getTime() - parseInt(w[1], 10) * (/\bweek|settimanal/i.test(w[0]) ? 7 : 1) * 86400000));
  const mo = t.match(/(\d{1,2})\s*(?:month|mesi)\b/);
  if (mo) return iso(new Date(now.getTime() - parseInt(mo[1], 10) * 30 * 86400000));
  const d = t.match(/\b(\d{1,2})[./](\d{1,2})[./](\d{2,4})\b/);
  if (d) {
    const yy = d[3].length === 2 ? `20${d[3]}` : d[3];
    return `${yy}-${String(d[2]).padStart(2, '0')}-${String(d[1]).padStart(2, '0')}`;
  }
  return '';
}

// Segnali di venditore: i gruppi sono P2P, ma gli agenti si inseriscono. Un
// "RIF. 1234" o "No agenzia/privato" sono i due poli. privato=false solo con
// segnale agenzia esplicito (l'agenzia resta un dato utile per l'utente).
function sellerSignals(text) {
  const t = String(text).toLowerCase();
  const agenzia = /\bagenzia\b|\brif\w*\.?\s*[:#]?\s*[a-z0-9]{3,}|\bstudio\s+immobi|\bimmobiliare\s+\w+\b.*\btel\b|\bin\s+esclusiva\b/.test(t)
    && !/senza\s+agenzia|no\s+agenzia|solo\s+privati?\b|da\s+privato/i.test(t);
  return { agenzia: agenzia ? 'Sì (segnali nel testo)' : '', privato: !agenzia };
}

// ----------------------------------------------- derivazione luogo (Fix A)
// Il pilota 26/11 ha reso 0/26 coordinate: l'adapter lasciava deliberatamente
// comune='' e il geocoding centrale (core/enrich.mjs geocodeAds) costruisce OGNI
// query solo "se ad.comune" → nessun annuncio FB è mai geocodabile, e il filtro
// centrale marca tutti "Coordinate non disponibili". Qui deriviamo il comune,
// con la stessa logica fail-closed dei portali: POPOLIAMO solo ciò che la pagina
// dichiara, è il filtro centrale (comune non ammesso / distanza) a giudicare.
//
// prioritario: whitelist area (Bologna + frazioni di FRAZIONI_NOTE, San Lazzaro,
// Pianoro); secondario: i COMUNI_FUORI (danno un comune reale → escluso "Comune
// non ammesso", motivazione VERITIERA invece di "non verificabile").
const TOPONIMI_AREA = (() => {
  const map = new Map();
  for (const [comune, liste] of Object.entries(FRAZIONI_NOTE)) {
    map.set(normNome(comune), { comune, zona: '' });
    for (const z of liste) map.set(normNome(z), { comune, zona: z });
  }
  return map;
})();
// Città fuori area che compaiono davvero nei gruppi "nazionali" (run 27/11: Reggio di
// Calabria, Arona, Aprilia). Servono SOLO a motivare l'esclusione con un "Comune non
// ammesso" veritiero invece di "Coordinate non disponibili": il giudizio resta del core.
const FUORI_EXTRA = [
  'Reggio Calabria', 'Reggio di Calabria', 'Milano', 'Roma', 'Napoli', 'Torino',
  'Firenze', 'Venezia', 'Bari', 'Palermo', 'Genova', 'Verona', 'Padova', 'Brescia',
  'La Spezia', 'Aprilia', 'Arona', 'Rimini', 'Riccione', 'Forlì', 'Parma', 'Piacenza',
  'Reggio Emilia', 'Modena', 'Mantova', 'Cremona', 'Novara', 'Varese', 'Como', 'Lecco',
];
const TOPONIMI_FUORI = new Map(
  [...COMUNI_FUORI, ...FUORI_EXTRA].map((c) => [normNome(c), c])
);

function normNome(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ' ').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Frasi da ignorare: la città nominata non è il luogo dell'immobile.
const NON_LUOGO = /\b(?:agenzia|sede|ufficio|filiale|studio|showroom|rispetto|media|prezzi|mercato|confronto|come|zona\s+servita|spedizione|corriere|ritiro)\b/i;
const CONTESTO_LUOGO = /(?:\bvia|\blocalit[àa]|\bfrazione|\bcomune|\bzona|\bquartiere|\bprovincia|\bcasa|\bappartamento|\bimmobile|\bunit[àa]|\bposto\s+a|^\s*[,(·-])\s*$/i;

// Ritorna { comune, zona, fonte } oppure null. Analizza righe/frasi: richiede un
// contesto di luogo (o che il toponimo sia in una riga breve tipo etichetta), e
// scarta le frasi su agenzie/sedi/confronti (come core/geo.mjs comuneContraddetto).
export function derivaLuogo(text) {
  const raw = String(text || '');
  if (!raw.trim()) return null;
  const righe = raw.split(/\r?\n|(?<=[.!?;])\s+|·|\|/).map((s) => s.trim()).filter(Boolean);
  for (const riga of righe) {
    if (NON_LUOGO.test(riga)) continue;
    // Si anestetizzano i nomi di via: "via Andrea Costa" contiene il quartiere
    // "Costa", "piazza XX Settembre" ecc. Un toponimo che vive solo dentro una
    // stringa di via non è la zona dell'immobile (chi scrive cita già la frazione).
    const norm = normNome(riga.replace(/\b(?:via|viale|vicolo|piazza|piazzale|largo|lungo|corso|strada)\s+[^,.;\n]{2,35}/gi, ' '));
    if (norm.length < 3) continue;
    // 1) toponimi dell'area: vince il PIÙ VICINO ALL'INIZIO della riga (l'etichetta
    //    del luogo apre il messaggio), non l'ordine della tabella.
    let best = null;
    for (const [nome, hit] of TOPONIMI_AREA) {
      if (nome.length < 4) continue;
      const m = new RegExp(`(?:^| )${nome.replace(/ /g, ' +')}(?: |$)`).exec(norm);
      if (!m) continue;
      if (escludeToponimo(nome, riga)) continue;
      if (!best || m.index < best.at) best = { at: m.index, comune: hit.comune, zona: hit.zona || '' };
    }
    if (best) return { comune: best.comune, zona: best.zona, fonte: 'toponimo area nel testo' };
    // 2) comune fuori area dichiarato (motivatezza il rifiuto in modo reale):
    //    solo se citato con preposizione di luogo o in testa alla riga, così
    //    "spedizione da Milano" non diventa un immobile a Milano.
    for (const [nome, comune] of TOPONIMI_FUORI) {
      if (nome.length < 5) continue;
      if (!new RegExp(`(?:^| )${nome.replace(/ /g, ' +')}(?: |$)`, 'i').test(norm)) continue;
      const conPrep = new RegExp(`\\b(?:a|ad|in|presso|nel|nella|provincia di)\\s+${nome.replace(/ /g, '\\s+')}(?:\\b|,)`, 'i');
      const inTesta = new RegExp(`^[\\s,·|(.-]*(?:localit[àa]|frazione|comune di|zona)?\\s*${nome.replace(/ /g, '\\s+')}\\b`, 'i');
      if (!conPrep.test(riga) && !inTesta.test(riga)) continue;
      return { comune, zona: '', fonte: 'comune fuori area dichiarato nel testo' };
    }
  }
  return null;
}

// Falsi amici dei toponimi dell'area: parole di FRAZIONI_NOTE che nel testo libero
// sono comuni descrittori o nomi di vie/attività, non il quartiere.
function escludeToponimo(nome, riga) {
  const r = riga.toLowerCase();
  if (nome === 'centro' || nome === 'centro storico') {
    // "centro storico" ok; il solo "centro" è troppo generico ("luminoso centro stanza")
    return !/\bcentro\b/.test(r) || /centro\s+(?:culturale|commerciale|estetico|benessere|prestito|impieghi)/i.test(r);
  }
  const AMBIGUI = {
    savena: /\b(?:fiume|via|lungo)\s+savena\b/i,
    porto: /\bporto\s+(?:canale|misto|turistico)\b|corsa dei porti\b/i,
    costa: /\b(?:via|lungo)\s+costa\b|\bcosta\s+(?:ionica|adriatica)\b/i,
    noce: /\b(?:via\s+)?noce\b(?!\s*(?:quartiere|zona))/i,
    barca: /\bvia\s+barca\b/i,
    colli: /\b(?:via|colline)\s+colli\b|panoramica sui colli\b/i,
  };
  return AMBIGUI[nome] ? AMBIGUI[nome].test(r) : false;
}

// Rilevanza immobiliare (Fix C): il feed dei gruppi contiene post non immobiliari
// (oroscopo, politica, oggetti in vendita, "risposto su messenger"). 5/26 nel
// pilota. NON è un filtro sui parametri (quelli restano ai filtri centrali):
// scarta solo ciò che non è un annuncio di case.
const RE_IMMOBILIARE = /\b(?:appartament|bilocale|trilocale|quadri|monolocale|attico|loft|duplex|villa|villetta|casa|casale|rustico|terreno|edific|palazzina|piano\s+[a-z]|locali\b|mq\b|m²|metri\s+quadr|camer|bagno|cucin|cantina|garage|posto\s+auto|balcon|terrazz|giardin|condomini|classe\s+energetica|ape\b|riscaldam|vendita|vendesi|in\s+vendita|prezzo|richiest|mutuo|rogito|libero\s+subito|ristrutturm|da\s+ristruttur|clim|parquet|arred)/i;
// Domande (non offerte): "cerco casa", "affittasi a…", "cercasi in zona", "siamo
// una famiglia alla ricerca di". Il pilota 26/11 ne conteneva una, il run 27/11 ne
// conteneva 6 su 25: l'utente vuole annunci di VENDITA da privati, una domanda non
// è un target (e i suoi "8 camere, 400 mq" sono requisiti, non dati dell'immobile).
// Forma debole → la domanda vince SOLO se non c'è un verbo di vendita nella stessa
// pagina: "Vendo trilocale, cerco solo persone serie" resta un annuncio.
const RE_DOMANDA = /(?:\bcerco\b|\bcerchiamo\b|\bcercasi\b|\bcercando\b|alla\s+ricerca\s+di|stiamo\s+cercando|vi\s+stiamo\s+cercando|mi\s+serve|vorrei\s+(?:una|un)\s+\w|\bcercare\s+casa\b|affitto\s+casa\b|affittasi\b|\bcompro\b)/i;
// Verbo di vendita in prima persona: "vendo/vendiamo/propongo/offro/cedo". Serve la
// persona, non la parola "vendita": chi scrive "stiamo cercando una villetta in
// vendita" sta cercando, non vendendo (caso reale del run 27/11).
const RE_OFFERTA = /\b(?:vendo|vendiamo|vende|vendesi|vendere|cedo|cedesi|cede|propongo|proponiamo|offro|offriamo)\b/i;
// "cerco acquirente/inquilino" è la coda di un annuncio di vendita, non una domanda.
const RE_CONTRODOMANDA = /(?:cerco|cerchiamo)\s+(?:solo\s+)?(?:\w+\s+){0,2}?(?:acquirent\w*|person\w*|inquilin\w*|chi\s+compra|casa\s+da\s+valut\w*)|(?:^|\s)(?:propongo|offro)\b/i;
// Verbo di vendita retto da un soggetto CHE NON È il poster: "se conoscete qualcuno
// che vende", "persone che vendono", "chi vende". Run 28/11: il post "CERCHIAMO CASA
// – BOLOGNA E PROVINCIA … qualcuno che vende o avete segnalazioni" passava come
// offerta, perché il semplice "\bvende\b" annullava il filtro domande.
const RE_OFFERTA_DI_TERZI = /\b(?:che|cui|qualcuno|chi|persone|gente|agenzi\w*|privati|costruttori)\s+(?:\w+\s+){0,3}?(?:vende|vendono|vendiamo|vendo|cede|cedono|offrono|offro|propone|propongono)\b/gi;
// Lunghezza (in caratteri) della "apertura" del post: titolo + prime righe, dove
// l'autore dichiara cosa vuole. È lì che si capisce se vende o cerca.
const LUNGHEZZA_APERTURA = 200;
export function eOfferta(text) {
  const t = String(text || '');
  if (RE_CONTRODOMANDA.test(t)) return true;
  const neutralizzato = t.replace(RE_OFFERTA_DI_TERZI, ' ');
  const apertura = neutralizzato.slice(0, LUNGHEZZA_APERTURA);
  // Se il post APRE con una richiesta, è una richiesta: vale anche quando più
  // avanti cita una vendita fatta da altri.
  if (RE_DOMANDA.test(apertura)) return RE_OFFERTA.test(apertura);
  // Domanda solo più avanti ("Vendo trilocale, cerco persone serie"): vince il
  // verbo di vendita del poster, ma non quelli attribuiti a terzi.
  return !RE_DOMANDA.test(t) || RE_OFFERTA.test(neutralizzato);
}

// Cromatura dei feed FB: le card dei post CONDIVISI portano dentro "X ha pubblicato
// qualcosa su <nome gruppo>", "risposto su Messenger", la data di origine, il
// contatore foto. Il nome del gruppo contiene "casa/vendita/immobiliari", quindi un
// repost senza testo dell'autore passerebbe il gate di rilevanza (run 27/11: 3 card
// "non immobiliare" + 2 "nessun testo leggibile" così). Si toglie solo la cornice,
// mai il testo dell'autore, e si preservano i \n (derivaLuogo e il titolo li usano).
const CROMO_FB = [
  /\bha\s+(?:pubblicato|condiviso|commentato|risposto|mandato|repostato)\s+(?:qualcosa\s+)?(?:su|in)\s*/gi,
  /\brisposto\s+su\s+Messenger\b/gi,
  // "orar" NON copre il plurale "ore" (la vocale finale cambia): run 28/11,
  // "Elena Ferrante 9 ore fa" sopravviveva alla spoliazione. Lista esplicita.
  /\b\d+\s*(?:second|minut|orar|ora|ore|giorn|settiman|mes|mest)\w*\s+fa\b/gi,
  /\bcirca\s+(?:un['’]?|due|tre|\d+)\s*(?:ora|ore|minut|second)\w*\s+fa\b/gi,
  /\b\d+\s+(?:foto|video)\b/gi,
  /\bScopri\s*\+?\s*/gi,
  // Card di post condivisi: "· Condiviso con Gruppo pubblico" e la data di origine
  // "Martedì 24 novembre 2026 alle ore 18:24" restavano nel testo (run 27/11 sera).
  /\bcondiviso\s+con\s+gruppo\s+(?:pubblico|privato)\b/gi,
  // L'accento può essere precomposto (ì) o decomposto (i + U+0300): \S* ingloba
  // qualunque desinenza senza toccare il resto della riga.
  /\b(?:luned|marted|mercoled|gioved|venerd|sabato|domenica)\S*\s+\d{1,2}\s+\S{3,12}\s+\d{4}\s+alle\s+ore\s+[\d:.]+/gi,
  /\bMessaggi\w*/gi,
  // Il chip "Messaggio" è incollato alla fine del titolo ("BORZONASCAMessaggiob"):
  // senza bordo a sinistra \b non matcha. Lookbehind: solo se appiccicato a una lettera.
  /(?<=[a-zA-ZàèéìòùïÀÈÉÌÒÙÏ])Messaggi\w*/g,
  // Spazzatura dai tag <img alt> delle foto marketplace ("BFAn.com", "9d AS.com").
  /\b[A-Za-z0-9]{1,8}\.com\b/gi,
  // Meta emette "FacebookFacebookFacebook…" SENZA spazi: \bFacebook\b non matcha mai
  // (il char successivo è una lettera), servono la forma collabita più gli isolate.
  /(?:Facebook\s*)+/g,
  /(?:^|[\s>·])(?:Messaggi|Condividi|Mi piace|Commenta|Altro)(?=\s|$)/g,
];
// Meta emette alcuni testi appiccicati senza spazio ("Piazza MaggiorePrivilegiamo",
// "Bologna3 camere"): spezziamo il confine minuscolo→maiuscola, così il regex via si
// ferma a "Piazza Maggiore" e il toponimo "Bologna" torna leggibile da derivaLuogo.
export function desincolla(s) {
  return String(s)
    // minuscolo→maiuscolo: "Piazza MaggiorePrivilegiamo", "BolognaSan Ruffillo"
    .replace(/([a-zàèéìòùï])([A-ZÀÈÉÌÒÙÏ])/g, '$1 $2')
    // parola→numero: "Bologna3 camere", "appartamento110"
    .replace(/([a-zàèéìòùï])(\d)/g, '$1 $2')
    // numero→parola (>=2 lettere, per non spezzare "3d"/"4k"): "90mq", "3camere"
    .replace(/(\d)([a-zA-ZàèéìòùïÀÈÉÌÒÙÏ]{2,})/g, '$1 $2');
}
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
// I permalink FB montano nel DOM anche i COMMENTI, e DETAIL_FN legge i div[dir="auto"]
// più lunghi: nel run 27/11 sera il post era "Cerco badante convivente" e la frase
// "Vendo trilocale mq. 104 a Buccinasco ... Euro 455.000" era un commento di un altro
// utente → 4 annunci con prezzo/via inventati. DETAIL_FN taglia al primo blocco-commento;
// questa è la guardia sul testo unico (repost), con le due tracce di Facebook: la barra
// azioni ("Mi piace / Rispondi / N Commenti") e il chip autore "Nome Cognome · 1 g".
const RE_INIZIO_COMMENTI = new RegExp([
  '(?:^|\\s)(?:Mi piace|Rispondi\\b|Consigli\\b|Condividi\\b|Traduci\\b|Vedi\\s+altri?\\b|Vedi\\s+meno\\b|\\d+\\s+Commenti?\\b|\\d+\\s+risposte?\\b)',
  'Scrivi\\s+un\\s+commento',
  '(?:^|\\n)[A-ZÀ-ÿ][a-zàèéìòù\'.]+(?:\\s+[A-ZÀ-ÿ][a-zàèéìòù\'.]+){1,3}\\s+·\\s*\\d{1,3}\\s*(?:g|h|min|ora?|ore|giorni?|settiman\w*|mesi?|y|w|d)\\b',
].join('|'), 'i');
export function tagliaCommenti(text) {
  const t = String(text || '');
  const m = RE_INIZIO_COMMENTI.exec(t);
  if (!m || m.index < 12) return t;
  return t.slice(0, m.index).trim();
}
// Chip d'apertura del feed "Nome Cognome 9 ore fa … · ": è l'autore del post, non il
// testo dell'annuncio, e in coda a card.hint restava attaccato → diventava il TITOLO
// (run 28/11: L1770279457374314, L1618322076171675, L1457496425858603 con
// titolo="Elena Ferrante 9 ore fa …"). Si toglie solo il tratto fino al primo "·",
// e solo se contiene una traccia temporale (prova che è il chip, non il titolo) e non
// dati dell'annuncio (€ o mq). Il nome può essere incollato alla parola dopo
// ("Angela Todeschinicirca un'ora fa"), quindi si scorre a caratteri, non a parole.
const RE_TRACCIA_TEMPORALE = /\b\w+\s+fa\b|alle\s+ore|circa\s+un['’]?\s*ora/i;
export function tagliaChipApertura(text) {
  const s = String(text || '');
  const testa = s.slice(0, 240);
  const dot = testa.indexOf('·');
  if (dot < 1) return s.trimStart();
  const prefisso = testa.slice(0, dot);
  if (!RE_TRACCIA_TEMPORALE.test(prefisso)) return s.trimStart();
  if (/[€]|\bmq\b|\bm²\b|locali\b|\bcamere\b/i.test(prefisso)) return s.trimStart();
  return testa.slice(dot + 1).trimStart() + s.slice(240);
}
// Nomi dei gruppi noti: un repost cita il gruppo d'origine, e il nome è zeppo di
// "casa", "vendita", "immobiliari" → senza rimuoverlo il gate dice "immobiliare".
const NOME_GRUPPO_RE = GROUPS.map((g) => g && g.name).filter(Boolean)
  .map((n) => new RegExp(escapeRe(n.trim()).replace(/\s+/g, '\\s+'), 'gi'));
export function spogliaCromo(text, extraNomi = []) {
  let t = String(text || '');
  for (const re of CROMO_FB) t = t.replace(re, ' ');
  for (const re of NOME_GRUPPO_RE) t = t.replace(re, ' ');
  for (const n of extraNomi) {
    const nome = String(n || '').trim();
    if (nome.length < 6) continue;
    t = t.replace(new RegExp(escapeRe(nome).replace(/\s+/g, '\\s+'), 'gi'), ' ');
  }
  return t.replace(/[ \t]{2,}/g, ' ').replace(/ *\n */g, '\n').trim();
}

export function eAnnuncioImmobiliare(text) {
  const raw = String(text || '');
  const t = spogliaCromo(raw);
  if (t.length < 30) return false;
  if (!eOfferta(t)) return false;
  const hits = (t.match(new RegExp(RE_IMMOBILIARE.source, 'gi')) || []).length;
  if (hits >= 2) return true;
  // un solo segnale, accettato solo se accompagnato da prezzo o metratura
  return hits >= 1 && /[€]|\beuro\b|\b\d{2,3}\s*(?:k|\.?\d{3}\b)|\b\d{2,4}\s*(?:mq|m²)\b/i.test(t);
}

// Via/indirizzo dal testo. Accepiamo solo token che iniziano in maiuscolo, su una
// SOLA riga, max 4 parole + eventuale civico. Due difetti reali corretti qui:
// - run 27/11: la classe libera [A-Za-z ] divorava la frase successiva
//   ("via Benedetto Marcello sono disponibili 3");
// - run 27/11 sera: \s+ attraversava l'a capo e prendeva l'autore del commento
//   ("via Volturno\nKevin Alvin" → "Via Volturno Kevin Alvin").
// [^\S\n] = spazi/tabs ma MAI newline; la maiuscola obbligatoria esclude "sono".
const RE_VIA = /\b(?:[Vv]ia|[Vv]iale|[Pp]iazza|[Pp]iazzale|[Vv]icolo|[Ll]argo|[Bb]orgo|[Cc]orso)[^\S\n]+([A-ZÀ-ÿ][a-zàèéìòù']{1,18}(?:[^\S\n]+(?:[A-ZÀ-ÿ][a-zàèéìòù']{1,18}|di|da|del|della|dei|degli|delle|e)\b){0,3}(?:[^\S\n]+\d{1,4}[a-z]?)?)/;
// Chip autore nei permalink ("Kevin Alvin · 1 g"): il DOM lo incolla in coda alla riga
// della via ("Via Volturno Kevin Alvin"), e {0,3} lo ingloba come toponimo. Se gli
// ultimi token maiuscoli del match ricorrono subito dopo come chip "Nome … ·", sono
// l'autore del post e vanno tolti.
const RE_CHIP_AUTORE = /([A-ZÀ-ÿ][a-zàèéìòù']{1,18}(?:[^\S\n]+[A-ZÀ-ÿ][a-zàèéìòù']{1,18}){0,2})\s*·/;
export function extractVia(text) {
  const s = String(text || '');
  const m = s.match(RE_VIA);
  if (!m) return '';
  let via = m[0].trim();
  const chip = s.slice(m.index + m[0].length).match(RE_CHIP_AUTORE);
  if (chip) {
    const words = chip[1].trim().split(/[^\S\n]+/);
    for (let k = words.length; k > 0; k--) {
      const seq = words.slice(0, k).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^\\S\\n]+');
      const re = new RegExp('[^\\S\\n]+' + seq + '$');
      if (re.test(via)) { via = via.replace(re, ''); break; }
    }
  }
  return via.trim();
}

// ------------------------------------------------- raccolta nel contesto pagina

// Funzione autocontenuta (nessun import): eseguita in page.evaluate.
// Espande gli "Altro..." e raccoglie i due canali del feed currently mountato.
const EXPAND_FN = () => {
  const clean = (s) => String(s || '')
    .replace(/[\u200b\u200c\u200d\u2060\ufeff\u034f]/g, '')
    .replace(/(?:Facebook\s*)+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  let clicked = 0;
  for (const b of document.querySelectorAll('[role="button"]')) {
    const label = clean(b.textContent).replace(/[.\u2026]/g, '');
    if (/^(altro|altre|vedi\s+di\s+piu|see\s+more|more)$/i.test(label)) {
      try { b.click(); clicked++; } catch { /* non intercettabile */ }
    }
  }
  return clicked;
};

const HARVEST_FN = () => {
  const clean = (s) => String(s || '')
    .replace(/[\u200b\u200c\u200d\u2060\ufeff\u034f]/g, '')
    .replace(/(?:Facebook\s*)+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const posts = [];
  const listings = [];

  // Canale 1: listing Marketplace embedded (product_id stabile).
  // 26/11 (probe-card-anchor): [role="article"] NON contiene il testo della card
  // (lungo 0 sui 2 antenati immediati, 186 al ^3-^4, 932 con prezzo al ^6-^8) →
  // risaliamo gli antenati fino al primo blocco che ha un segnale economico, e
  // cerchiamo il permalink del post che ospita la card: /marketplace/listing/<pid>
  // per i listing partner rimanda a una pagina vuota (probe-listing-detail), il
  // permalink del post invece rende il testo completo.
  const climb = (start) => {
    let best = '', node = start;
    for (let i = 0; i < 9 && node && node !== document.body; i++) {
      const t = clean(node.textContent);
      if (t.length > best.length) best = t;
      if (best.length >= 120 && /[€]|\beuro\b|\b\d{1,3}(?:\.\d{3}){1,}\b/.test(best)) break;
      node = node.parentElement;
    }
    return best;
  };
  const findPostHref = (start) => {
    let node = start;
    for (let i = 0; i < 8 && node && node !== document.body; i++) {
      for (const b of node.querySelectorAll?.('a[href]') || []) {
        const pm = b.href.match(/\/(?:groups|group)\/([^/]+)\/(?:posts|permalink)\/(\d+)/);
        if (pm) return { href: `https://www.facebook.com/groups/${pm[1]}/posts/${pm[2]}/`, pid: pm[2] };
      }
      node = node.parentElement;
    }
    return null;
  };
  for (const a of document.querySelectorAll('a[href*="product_id="], a[href*="/commerce/listing/"]')) {
    const m = a.href.match(/(?:product_id=|listing\/)(\d{8,})/);
    if (!m) continue;
    const linkTxt = clean(a.textContent);
    const ctx = climb(a).slice(0, 1200);
    // Il testo della card Marketplace è tipicamente "€ 95.000 · Bologna · 3 locali"
    const city = (ctx.match(/(?:·|\|)\s*([A-ZÀ-Ù][a-zà-ù]{2,24})(?:\s*[-,(·]|$)/) || [])[1] || '';
    const post = findPostHref(a);
    listings.push({
      pid: m[1],
      url: `https://www.facebook.com/marketplace/listing/${m[1]}`,
      linkTxt, ctx, city,
      postHref: post?.href || '', postPid: post?.pid || '',
    });
  }

  // Canale 2: post di testo. Radice = [role="article"]; il testo utile sta nei
  // div[dir="auto"] lunghi (l'innerText del wrapper è vuoto/irilevante).
  const roots = [...document.querySelectorAll('[role="article"]')];
  for (const root of roots) {
    let pid = '';
    let href = '';
    for (const a of root.querySelectorAll('a[href]')) {
      const m = a.href.match(/\/(?:groups|group)\/([^/]+)\/posts\/(\d+)/);
      if (m) { pid = m[2]; href = `https://www.facebook.com/groups/${m[1]}/posts/${m[2]}/`; break; }
    }
    const paras = [...root.querySelectorAll('div[dir="auto"]')]
      .map((d) => clean(d.textContent))
      .filter((s) => s.length >= 40);
    let text = paras.join('\n');
    if (text.length < 40) text = clean(root.textContent).slice(0, 1500);
    if (text.length < 40) continue;
    const timeEl = root.querySelector('abbr[title], span[dir="auto"] a[href*="?ref="]');
    const when = clean(timeEl?.getAttribute?.('title') || timeEl?.textContent || '');
    // autore/opzionale: primo blocco breve prima del testo
    posts.push({ pid, href, text: text.slice(0, 4000), when: when.slice(0, 60) });
  }
  return { posts, listings };
};

// Scroll del feed: su Facebook group la finestra NON è l'elemento che si
// scrolla, il contenitore è (di norma) [role="main"] con overflow proprio →
// window.scrollBy spesso non monta nulla. Strategia a escalation: window, poi
// i contenitori scrollabili (role=main, data-pagelet gruppi), ciascuno fino a
// che la posizione smette di crescere; alla fine prova anche il tail (End).
const SCROLL_FN = () => {
  const targets = [];
  const push = (el) => { if (el && !targets.includes(el)) targets.push(el); };
  push(window);
  for (const sel of ['[role="main"]', '[data-pagelet^="FeedUnit"]', '[role="feed"]']) {
    for (const el of document.querySelectorAll(sel)) {
      if (el.scrollHeight > el.clientHeight + 200) push(el);
    }
  }
  for (const el of document.querySelectorAll('*')) {
    if (targets.length >= 6) break;
    const sh = el.scrollHeight, ch = el.clientHeight;
    if (sh > ch + 800 && ch > 300) {
      const ov = getComputedStyle(el).overflowY;
      if (ov === 'auto' || ov === 'scroll') push(el);
    }
  }
  const moved = [];
  for (const t of targets) {
    const step = Math.round((t === window ? innerHeight : t.clientHeight) * 1.6);
    const before = t === window ? scrollY : t.scrollTop;
    try { t.scrollBy ? t.scrollBy(0, step) : (t.scrollTop = before + step); } catch { continue; }
    const after = t === window ? scrollY : t.scrollTop;
    if (after > before) moved.push(t === window ? 'window' : (t.getAttribute('role') || t.tagName));
  }
  return { tried: targets.length, moved: moved.join(',') };
};

// Scelta della storia bersaglio tra i blocchi di testo raccolti in pagina (FIX E).
// "items" è l'elenco, in ordine di documento, dei blocchi con il flag "commented"
// (true se annidati sotto un [aria-label="Commento di …"]). Regola, in ordine:
//  1. se il <title> del permalink ancora un blocco non-commentato, si prende QUELLO
//     (è la storia richiesta dall'URL: "… | Vendo trilocale mq | Facebook");
//  2. altrimenti si prende la testa della lista, fermandosi alla prima traccia di
//     commento (barra azioni o chip autore), come faceva tagliaCommenti;
//  3. "comments" è tutto il resto e NON viene mai sommata al corpo.
// È la versione pura della logica inlineata in DETAIL_FN: le due copie devono
// restare allineate (page.evaluate serializza solo il corpo della funzione).
const TRACE_COMMENTO = /(?:^|\s)(?:Mi piace|Rispondi|Condividi|Traduci|Vedi\s+altri?\b|\d+\s+Commenti?\b)/i;
export function isolaStoria(items, anchor = '', { minLen = 20 } = {}) {
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]+/gu, '');
  const list = (items || []).filter((it) => it && String(it.text || '').trim().length >= minLen);
  const anchorN = norm(anchor).slice(0, 28);
  const hit = anchorN ? list.find((it) => !it.commented && norm(it.text).includes(anchorN)) : null;
  let story;
  if (hit) {
    story = [hit];
  } else {
    const cut = list.findIndex((it) => it.commented || TRACE_COMMENTO.test(it.text));
    story = cut === -1 ? list : list.slice(0, cut);
  }
  return {
    post: story.map((it) => it.text).join('\n'),
    comments: list.filter((it) => it.commented).map((it) => it.text),
    anchored: Boolean(hit),
  };
}

// Dettaglio di un post (permalink) o di una listing: lettura testo completo + foto.
//
// FIX E (run 27/11 sera). FB apre i permalink di gruppo in un DIALOG sovrapposto al feed:
// [role="main"] resta il feed del gruppo (contiene ALTRE storie: nel caso "Vendo trilocale
// Buccinasco €455.000" c'era la storia "Cerco badante convivente") e i commenti stanno in
// [role="article"][aria-label="Commento di …"]. Prima si eleggeva "main" come il
// div[dir="auto"] più lungo della pagina → prezzo/via/mq venivano letti da un annuncio
// completamente diverso. Ora si raccolgono i blocchi per contenitore (dialog prima del
// feed), si esclude strutturalmente il sottoalbero dei commenti e si isola la storia
// bersaglio; "extra" (i commenti) NON viene mai sommata al corpo.
const DETAIL_FN = () => {
  const SEL_COMMENTO = '[aria-label^="Commento di"],[aria-label^="Risposta di"],[aria-label*=" Commento di"]';
  const TRACE = /(?:^|\s)(?:Mi piace|Rispondi|Condividi|Traduci|Vedi\s+altri?\b|\d+\s+Commenti?\b)/i;
  const clean = (s) => String(s || '')
    .replace(/[\u200b\u200c\u200d\u2060\ufeff\u034f]/g, '')
    .replace(/(?:Facebook\s*)+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  const norm = (s) => clean(s).toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]+/gu, '');
  const titolo = clean(document.title);

  // Blocchi di testo di un contenitore, marcati come commento / non-commento.
  const blocks = (root) => {
    if (!root) return [];
    const out = [];
    for (const el of root.querySelectorAll('div[dir="auto"]')) {
      const text = clean(el.textContent);
      if (text.length >= 20) out.push({ text, commented: Boolean(el.closest(SEL_COMMENTO)) });
    }
    return out;
  };
  const isolate = (items, anchor) => {
    const list = items.filter((it) => it.text.trim().length >= 20);
    const anchorN = norm(anchor).slice(0, 28);
    const hit = anchorN ? list.find((it) => !it.commented && norm(it.text).includes(anchorN)) : null;
    let story;
    if (hit) story = [hit];
    else {
      const cut = list.findIndex((it) => it.commented || TRACE.test(it.text));
      story = cut === -1 ? list : list.slice(0, cut);
    }
    return {
      post: story.map((it) => it.text).join('\n'),
      comments: list.filter((it) => it.commented).map((it) => it.text),
      anchored: Boolean(hit),
    };
  };

  // L'ancora è il segmento centrale del title: "nome gruppo | Incipit storia | Facebook".
  const anchor = titolo
    .split('|')
    .map((s) => s.trim())
    .filter((s) => s && !/^facebook$/i.test(s))
    .slice(1)
    .join(' ');

  const contenitori = [
    ...[...document.querySelectorAll('[role="dialog"]')].map((el) => ({ kind: 'dialog', el })),
    ...[...document.querySelectorAll('[role="main"]')].map((el) => ({ kind: 'main', el })),
  ];
  let best = { post: '', comments: [], anchored: false, kind: 'none', root: null };
  for (const c of contenitori) {
    const r = isolate(blocks(c.el), c.kind === 'dialog' ? anchor : '');
    if (!r.post) continue;
    if (r.anchored) { best = { ...r, kind: c.kind, root: c.el }; break; }
    if (!best.post) best = { ...r, kind: c.kind, root: c.el };
  }
  if (!best.root) best.root = document.querySelector('[role="main"]') || document.body;

  const photos = [...best.root.querySelectorAll('img[src]')]
    .map((i) => i.src)
    .filter((s) => /scontent|fbcdn/.test(s) && !/emoji|icon|avatar|ppx/i.test(s))
    .slice(0, 3);
  return {
    main: best.post,
    extra: best.comments.join('\n'),
    body: best.post.slice(0, 6000),
    title: titolo,
    photos,
    scope: best.anchored ? `${best.kind}:anchored` : best.kind,
  };
};

export default {
  id: 'facebook',
  name: 'Facebook (gruppi)',
  pace: { minMs: 5000, reason: 'Meta: ritmo umano, nessuna automazione aggressiva (D4)' },

  // probeChecks: asserzioni sul feed di un gruppo (verificate 26/11 col profilo
  // autenticato). listingUrl = l'unico gruppo immobiliare cui si è iscritti, così
  // --live non dipende da gruppi privati. Nessun detailChecks: i permalink FB non
  // espongono JSON-LD.
  probeChecks: {
    listingUrl: 'https://www.facebook.com/groups/109764239152/',
    cardSelectors: ['[role="article"]', 'div[dir="auto"]'],
    // I link del feed hanno DUE forme (harvest 26-27/11): /groups/<id-numerico>/ e
    // /groups/<slug>/ (bolognacasavendo, appartamento.a.costa), più i permalink
    // /marketplace/…?product_id= dei post in vetrina. Il vecchio pattern ammetteva
    // solo i gruppi numerici e con i link campionati dal feed non trovava nulla.
    linkPattern: '(?:\\/groups\\/[0-9A-Za-z._-]+\\/|\\/marketplace\\/)',
    minLinks: 1,
    minCards: 1,
  },

  async collectListings(page, { log, maxAds, dismissCookies }) {
    const cards = [];
    const seen = new Set();
    // Tetto per gruppo: senza, il primo gruppo della lista esaurirebbe maxAds e gli
    // altri non verrebbero mai passati al vaglio (richiesta 26/11: "tutti i gruppi").
    const perGroup = Math.max(5, Math.ceil(maxAds / GROUPS.length));
    let groupCap = maxAds;
    const push = (c) => {
      if (seen.has(c.id) || cards.length >= groupCap) return false;
      seen.add(c.id);
      cards.push(c);
      return true;
    };

    for (const g of GROUPS) {
      const url = `https://www.facebook.com/groups/${g.gid}/`;
      const resp = await gotoResilient(page, url, { log, baseWait: 25000 });
      await dismissCookies(page);
      await humanPause(4000, 7000);
      await checkBlocked(page, resp);

      // Check sessione: se FB manda sul login wall non è un blocco anti-bot, è la
      // sessione scaduta → segnalazione esplicita (facebook/probe/login-wait.mjs).
      const wall = await page.evaluate(() =>
        !!document.querySelector('input[name="email"], #login_form, [id="loginbutton"]'));
      if (wall) {
        log(`[facebook] ${g.name}: sessione non valida (login wall). Esegui: node facebook/probe/login-wait.mjs`);
        break;
      }

      // Gruppo non accessibile (privato, o "contenuto non disponibile"): si esce
      // senza errore, il vaglio prosegue con gli altri (26/11: molti censiti in
      // strategia.md richiedono iscrizione).
      const denied = await page.evaluate(() => {
        const b = document.body?.innerText || '';
        return /contenuto non disponibile|content isn'?t available|richiedi di unire|request to join|non sei un membro/i.test(b.slice(0, 2500))
          && !document.querySelector('[role="article"]');
      });
      if (denied) {
        log(`[facebook] ${g.name}: gruppo non accessibile (privato/non iscritto), salto`);
        continue;
      }

      const before = cards.length;
      groupCap = Math.min(maxAds, before + perGroup);
      let stagnant = 0, scrollLogged = false;
      for (let s = 0; s < MAX_SCROLLS && cards.length < groupCap; s++) {
        await page.evaluate(EXPAND_FN);
        await sleep(rand(1200, 2500));
        const raw = await page.evaluate(HARVEST_FN);
        let addedNow = 0;

        for (const l of raw.listings) {
          const id = `L${l.pid}`;
          if (seen.has(id)) continue;
          const price = extractPrezzo(`${l.linkTxt} ${l.ctx}`);
          // 26/11 (probe-listing-detail + probe-card-anchor): la href della card
          // (/marketplace/…?product_id=) REDIRECTA a "annunci dei partner" vuota →
          // il dettaglio del listing è irraggiungibile. Target buono = permalink del
          // post che contiene la card (postHref); se manca, nessuna navigazione: il
          // testo della card (ctx, 1200 char) è l'unica fonte.
          const hasText = (l.ctx || '').length >= 80;
          if (hasText && !eAnnuncioImmobiliare(desincolla(spogliaCromo(l.ctx, [g.name])))) continue;
          push({
            id, kind: 'listing', gid: g.gid, group: g.name,
            url: l.postHref || (hasText ? '' : l.url), postHref: l.postHref || '',
            hint: `${l.linkTxt} ${l.ctx}`.slice(0, 1400),
            cityHint: l.city, price,
          });
          addedNow++;
        }
        for (const p of raw.posts) {
          const key = p.pid ? `P${p.pid}` : `H${p.text.slice(0, 160).replace(/\W/g, '').slice(0, 40)}`;
          if (seen.has(key)) continue;
          // Gate di rilevanza (Fix C): nel pilota 5/26 post non erano annunci di
          // case (oroscopo, politica, oggetti). Non filtra i PARAMETRI (quelli li
          // giudica il core), scarta solo il non-immobiliare. Si valuta il testo
          // SPOGLIO della cornice FB, altrimenti un repost vuoto passa perché il
          // nome del gruppo citato contiene "casa/vendita" (run 27/11: 3 card).
          if (!eAnnuncioImmobiliare(desincolla(spogliaCromo(p.text, [g.name])))) continue;
          push({
            id: key, kind: 'post', gid: g.gid, group: g.name,
            url: p.href || url, permalink: p.href, hint: p.text, when: p.when,
          });
          addedNow++;
        }
        if (addedNow === 0) stagnant++; else stagnant = 0;
        if (stagnant >= 4) break;                 // feed esausto / end-of-list
        if (cards.length >= maxAds) break;
        // 26/11: window.scrollBy non monta il feed dei gruppi (probe-listing:
        // mouse.wheel 0 card in 14 step; scrollBy nel pilota ha montato solo in 3
        // gruppi su 4). SCROLL_FN prova finestra E contenitori scrollabili.
        const sc = await page.evaluate(SCROLL_FN);
        if (!scrollLogged) { scrollLogged = true; log(`[facebook] ${g.name} scroll: ${JSON.stringify(sc)}`); }
        await humanPause(2500, 5000);
      }
      log(`[facebook] ${g.name}: +${cards.length - before} card (tot ${cards.length})`);
      await sleep(rand(3000, 6000));
    }
    log(`[facebook] Raccolte ${cards.length} card (${cards.filter((c) => c.kind === 'listing').length} listing, ${cards.filter((c) => c.kind === 'post').length} post)`);
    return cards;
  },

  async scrapeDetail(page, card, { log, dismissCookies }) {
    let data = { main: '', extra: '', body: '', title: '', photos: [] };
    if (card.url) {
      const resp = await gotoResilient(page, card.url, { log, baseWait: 20000 });
      await dismissCookies(page);
      await humanPause(2500, 4500);
      await checkBlocked(page, resp);
      await page.evaluate(EXPAND_FN).catch(() => {});
      await sleep(rand(800, 1600));
      data = await page.evaluate(DETAIL_FN);
      if (process.env.RADAR_DEBUG) {
        log(`  [facebook] ${card.id}: scope=${data.scope} storia=${(data.main || '').length}ch commenti=${(data.extra || '').length}ch`);
      }
    }
    // Card-only listing (niente postHref): non c'è pagina da aprire, il testo
    // raccolto nel feed è l'unica fonte (vedi collectListings).
    // DETAIL_FN legge già solo la storia del permalink (dialog) escludendo i commenti;
    // qui si aggiunge la stessa guardia sulla stringa (i repost possono avere la
    // traccia "Mi piace" nel blocco unico) e si ignora data.extra, che sono gli
    // interventi di altri utenti: usarli significava rubare prezzo/via/mq a un annuncio
    // diverso (run 27/11 sera, 4 annunci inquinati).
    // Fix 28/11: il testo del feed (card.hint) NON si somma più alla storia letta nel
    // permalink. Finché era concatenato sempre, la sporcizia del feed (repost, tracce
    // di commenti, righe dell'annuncio accanto) finiva nello stesso blocco unico della
    // storia già pulita → gli estrattori pescavano prezzo/via/mq dal testo sbagliato.
    // Il hint resta l'unica fonte per la SOLA card listing senza postHref (canale
    // morto, Fix B): in quel caso non c'è pagina da aprire. Per le card navigate il
    // hint non si usa mai, nemmeno come riserva: la prova è nel probe 27/11 sera
    // (P2301328293982742), dove sotto il titolo "Vendo garage Bologna" il paragrafo
    // con mq/via/prezzo è un commento di un altro utente che pubblicizza un altro
    // annuncio. Storia breve o illeggibile → scarto (fail-closed, dati assenti è
    // meglio che dati attribuiti al proprietario sbagliato).
    const storia = tagliaCommenti(data.main || '');
    const feed = tagliaCommenti(tagliaChipApertura(card.hint || ''));
    const corpo = storia || (!card.url ? feed : '');

    // Si spoglia la cornice di Facebook PRIMA di ogni estrazione: il gate di
    // rilevanza, i numeri e il luogo non devono vedere "ha pubblicato qualcosa su
    // <gruppo>", "risposto su Messenger", "2 giorni fa", "+7 foto".
    const full = desincolla(spogliaCromo(corpo, [card.group]));
    if (!full || full.length < 40) {
      log(`  [facebook] ${card.id}: nessun testo leggibile (dettaglio vuoto), scarto`);
      return null;
    }
    if (!eAnnuncioImmobiliare(full)) {
      log(`  [facebook] ${card.id}: post non immobiliare, scarto`);
      return null;
    }
    // Un post può essere un commento/foto senza messaggio: richiamo il Minimum.
    const desc = full;

    let prezzo = extractPrezzo(full);
    if (prezzo == null && typeof card.price === 'number') prezzo = card.price;
    const superficieMq = extractMq(full);
    const locali = extractLocali(full);
    let camere = extractCamere(full);
    if (camere == null) camere = bedroomsFromText(desc, locali);
    const bagni = extractBagni(full);
    const tipologia = extractTipologia(full);
    const piano = extractPiano(full);
    const stato = extractStato(full);
    const { agenzia, privato } = sellerSignals(full);

    // Località. 26/11: la "città" della card Marketplace è la SEDE del venditore,
    // non il luogo dell'immobile, e comune='' rendeva impossibile il geocoding
    // (core/enrich.mjs costruisce ogni query solo se ad.comune) → 0/26 coordinate.
    // Ora: (1) via nel testo, con regex multi-riga (la classe escludeva \n → 0/26)
    // e fallback indirizzoDaTitolo; (2) comune derivato dai toponimi dell'area citati
    // nel testo, in ultima spiaggia cityHint se è un toponimo noto; il filtro centrale
    // (comune non ammesso + distanza) resta il giudice, quindi restare vuoti = scarto
    // "Coordinate non disponibili", valorizzare = verdetto reale.
    // Via: accepiamo solo token che iniziano in maiuscolo (o numerali romani), su una
    // sola riga, max 4 parole. Il run 27/11 con la classe libera [A-Za-z ] divorava
    // la frase successiva ("via Benedetto Marcello sono disponibili 3").
    // Fix 27/11 sera: anche i {\s+} interni attraversavano l'a capo → "via Volturno
    // Kevin Alvin" (la via del commento + l'autore di quello seguente). [^\S\n] =
    // spazio/tabs, mai newline.
    const via = extractVia(desc);
    const luogo = derivaLuogo(full);
    const zona = (luogo && luogo.zona) || zonaFromDescrizione(desc) || '';
    let indirizzo = via ? cleanAddr(via) : (indirizzoDaTitolo(desc) || '');
    if (/^\s*(?:via|viale|piazza|piazzale|vicolo|largo|borgo)\s+$/i.test(indirizzo)) indirizzo = '';
    let comune = luogo ? luogo.comune : '';
    if (!comune && card.cityHint && TOPONIMI_AREA.has(normNome(card.cityHint))) {
      comune = TOPONIMI_AREA.get(normNome(card.cityHint)).comune;
    }
    // Il testo non dichiara il luogo: i gruppi LOCALI hanno il comune nel nome
    // ("…tra privati a Bologna"). Compromesso documentato: è un vincolo
    // dell'annuncio stesso (l'offerente ha postato lì), e il filtro distanza
    // centrale (≤3 km) + "Comune non ammesso" restano i giudici. I gruppi
    // "nazionali" non contengono toponimi dell'area → comune resta vuoto.
    if (!comune && card.group) {
      const gn = normNome(card.group);
      for (const [nome, hit] of TOPONIMI_AREA) {
        if (nome.length >= 5 && new RegExp(`(?:^| )${nome.replace(/ /g, ' +')}(?: |$)`).test(gn)) {
          comune = hit.comune;
          break;
        }
      }
    }

    const titoloSrc = desc.split('\n')[0] || data.title || '';
    const isAuction = /\baste\b|all['’]asta|giudiziaria|tribunal/i.test(full);

    return {
      id: String(card.id),
      url: card.url || card.postHref || '',
      area: card.group || 'Gruppi Facebook',
      titolo: cleanTitle(titoloSrc) || `${tipologia || 'Immobile'} in vendita (gruppo Facebook)`,
      comune,
      provincia: 'BO',
      zona,
      indirizzo,
      lat: null,
      lon: null,
      prezzo,
      tipologia,
      locali,
      camere,
      bagni,
      superficieMq,
      piano,
      pianiEdificio: '',
      stato,
      ape: (full.match(/\bclasse\s+energetica\s+([A-G][1-4]?)\b/i) || [])[1] || '',
      riscaldamento: (full.match(/\b(riscaldamento\s+autonomo|centralizzato|a\s+camino|a\s+pellet|condominiale)\b/i) || [])[1] || '',
      ascensore: /\bascensore\b/i.test(full) ? (/senza\s+ascensore|no\s+ascensore/i.test(full) ? 'No' : 'Sì') : '',
      balcone: /\bbalcon/i.test(full) ? 'Sì' : '',
      terrazzo: /\bterrazz/i.test(full) ? 'Sì' : '',
      cantina: /\bcantin/i.test(full) ? 'Sì' : '',
      arredato: /\barredat/i.test(full) ? (/senza\s+arred|non\s+arred/i.test(full) ? 'No' : 'Sì') : '',
      altreCaratteristiche: [
        card.kind === 'listing' ? 'Listing Marketplace embedded nel gruppo' : `Post gruppo "${card.group}"`,
        via ? `Via: ${indirizzo}` : '',
      ].filter(Boolean).join('; '),
      agenzia,
      privato,
      // Telefono scritto dall'inserzionista nella storia del post (testo già
      // spogliato della cornice FB e dei commenti). Nessun click/navigazione (D4).
      telefono: telefoniNelTesto(full)[0] || '',
      aggiornatoIl: parseDateLabel(card.when),
      descrizione: cleanTitle(desc).slice(0, 3000),
      foto: data.photos[0] || '',
      planimetrie: [],
      isAuction,
      notaOrigine: `Facebook ${card.kind === 'listing' ? 'listing' : 'post gruppo'} — fonte P2P, dati solo quelli pubblicati (info mancanti gestite fail-open dai filtri centrali)`,
    };
  },
};

function cleanAddr(s) {
  return String(s || '').replace(/\s+/g, ' ').replace(/[,.;:]+$/, '').trim().replace(/^\w/, (c) => c.toUpperCase());
}

function cleanTitle(s) {
  return String(s || '')
    .replace(/[\u200b\u200c\u200d\u2060\ufeff\u034f]/g, '')
    .replace(/(?:Facebook\s*)+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}
