// Microzone (frazioni/quartieri) interrogabili dagli aggregatori.
//
// PROBLEMA: l'area designata (Bologna + frazioni, Pianoro, San Lazzaro di Savena)
// veniva interrogata solo con 3 query a livello comunale. Gli aggregatori NON
// restituiscono in modo affidabile gli annunci delle frazioni/periferie quando la
// query è il capoluogo: una parte dell'area non entrava mai nel pool.
//
// Questo modulo espone la lista di microzone da usare per una SECONDA passata di
// query (dopo quella comunale) negli adapter che accettano un luogo testuale/slug.
//
// REGOLE (non negoziabili):
// - Fonte dei nomi: SOLO FRAZIONI_NOTE di core/frazione-centri.mjs. Nessun nome
//   inventato qui.
// - Esclusioni: riusa la regex `zonaRe` di ZONE_ESCLUSE (core/geo.mjs), mai un
//   duplicato locale. Chiedere a un portale annunci in una zona che il runner
//   scarterebbe è volume sprecato e aumenta il rischio di blocco (D4).
// - Modulo PURO: nessuna chiamata di rete, nessuna lettura di file (solo import
//   statici). Le coordinate della cache frazioni NON servono qui e leggere
//   core/frazione-cache.json introdurrebbe un side effect.
// - core/geo.mjs e core/frazione-centri.mjs NON si modificano: le esclusioni che
//   la regex non copre sono dichiarate qui, con motivazione (vedi ESCLUSIONI_EXTRA).

import { FRAZIONI_NOTE } from './frazione-centri.mjs';
import { ZONE_ESCLUSE } from './geo.mjs';

// Canonizzatore: forma usabile dentro un path/una query URL.
// "Pian di Macina" -> "pian-di-macina"; "Castel de' Britti" -> "castel-de-britti".
export function slugMicrozona(nome) {
  return String(nome || '')
    .normalize('NFD')                       // separa i diacritici dalle lettere
    .replace(/[\u0300-\u036f]/g, '')        // e li rimuove (à -> a, ù -> u)
    .toLowerCase()
    .replace(/['’ʼ`]/g, '')                 // apostrofi: eliminati, non separatori
    .replace(/[^a-z0-9]+/g, '-')            // spazi/punteggiatura/trattini -> un "-"
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');               // niente "-" iniziale o finale
}

// Zona esclusa (nome) se il nome della frazione cade in ZONE_ESCLUSE, altrimenti ''.
// Si usa zonaRe (match sulla zona strutturata, più stretto di `re` che serve per il
// testo libero): qui il nome è già un luogo certo, non una frase.
function zonaEsclusaPerRegex(nome) {
  for (const z of ZONE_ESCLUSE) {
    if (z.zonaRe.test(String(nome || ''))) return z.name;
  }
  return '';
}

// Esclusioni motivate a livello microzona, NON coperte dalla regex di ZONE_ESCLUSE.
// La regex matcha parole esatte ("zena", "colli", "tazzola"…): le località qui
// sotto stanno nella stessa area esclusa dall'utente ma con un nome che la regex
// non contiene. core/geo.mjs resta intatto (file condiviso, fuori scope).
const ESCLUSIONI_EXTRA = [
  {
    nome: 'Zebio',
    comune: 'Pianoro',
    motivo: 'Alta valle dello Zena: stessa ragione di Tazzola/Crocione/Gorgognano (rischio alluvione, bassa piazzabilità). Il nome non contiene la parola "zena", quindi la regex di ZONE_ESCLUSE non lo copre',
  },
  {
    nome: 'Botteghino di Zebio',
    comune: 'Pianoro',
    motivo: 'Località sulla via del Zena (accesso a Zebio): stessa ragione della valle dello Zena esclusa dall\'utente. "Zebio" non è matchato dalla regex di ZONE_ESCLUSE',
  },
  // Livergnano era qui esclusa ("~7 km dal centro abitato, oltre il filtro distanza
  // del runner → query inutile"). Rimossa il 09/12: la decisione D16 (area designata
  // a poligono in UNIONE col raggio, core/area-designata.mjs + core/filters.mjs)
  // ammette le località fuori raggio ma dentro il poligono — Livergnano è a 5,2 km
  // da Pianoro Vecchio ed è DENTRO il poligono (verificato su frazione-cache.json:
  // 17 annunci di Pianoro su 23 guadagnati solo dal poligono), quindi la sua passata
  // è ora utile. Resta esclusa la valle dello Zena (Zebio/Botteghino di Zebio),
  // esclusione di contenuto decisa dall'utente, non di distanza.
];

const VALIDE = [];       // [{ comune, nome, slug, fonte }]
const ESCLUSE = [];      // [{ nome, comune, motivo }]

// Costruzione delle tabelle, eseguita UNA volta all'import (pura, nessuna I/O).
function costruisci() {
  const extraPerSlug = new Map(
    ESCLUSIONI_EXTRA.map((e) => [`${slugMicrozona(e.comune)}|${slugMicrozona(e.nome)}`, e.motivo]),
  );
  for (const [comune, nomi] of Object.entries(FRAZIONI_NOTE)) {
    for (const nome of nomi) {
      const zona = zonaEsclusaPerRegex(nome);
      if (zona) {
        ESCLUSE.push({ nome, comune, motivo: `Ricade in "${zona}" (zona esclusa dall'utente: bassa piazzabilità)` });
        continue;
      }
      const motivoExtra = extraPerSlug.get(`${slugMicrozona(comune)}|${slugMicrozona(nome)}`);
      if (motivoExtra) {
        ESCLUSE.push({ nome, comune, motivo: motivoExtra });
        continue;
      }
      VALIDE.push({ comune, nome, slug: slugMicrozona(nome), fonte: 'FRAZIONI_NOTE' });
    }
  }
}
costruisci();

// Chiave di confronto comune: insensibile a maiuscole/minuscole e accenti.
function chiaveComune(comune) {
  return slugMicrozona(comune);
}

// Microzone interrogabili di un comune ammesso.
// comune: 'bologna' | 'pianoro' | 'san lazzaro di savena' (anche 'San Lazzaro…').
// Ritorna [{ comune, nome, slug, fonte }]; array vuoto se il comune non è in tabella.
export function microzone(comune) {
  const k = chiaveComune(comune);
  if (!k) return [];
  return VALIDE.filter((m) => chiaveComune(m.comune) === k).map((m) => ({ ...m }));
}

// Tutte le microzone interrogabili, in ordine di tabella, col campo `comune`.
export function tutteMicrozone() {
  return VALIDE.map((m) => ({ ...m }));
}

// Esclusioni per trasparenza/log: [{ nome, comune, motivo }].
export const MICROZONE_ESCLUSE = Object.freeze(ESCLUSE.map((e) => Object.freeze({ ...e })));

// ──────────────────────────────── MATCHER SLUG ────────────────────────────────
// I portali espongono la zona come SLUG COMPOSTO: idealista usa i quartieri
// (bologna/borgo-panigale-aeroporto/, /mazzini-fossolo/), wikicasa le macrozone
// (zona-borgo-panigale-aeroporto-casteldebole), caasa le zone (bologna-zona-pilastro).
// Lo slug va riconosciuto dentro le tabelle del portale SOLO se contiene una
// microzona intera: un match parziale darebbe falsi positivi pericolosi
// (es. "/pro/santo-stefano-immobiliare-bologna/" è un link di AGENZIA, e
// "murri" da solo matcherebbe "colli-murri-barbiano", che è zona esclusa).
// Il matcher NON inventa nulla: la fonte dei nomi resta FRAZIONI_NOTE.

// Parole che rendono la zona non interrogabile (stesse aree di ZONE_ESCLUSE):
// collinare bolognese e valle dello Zena. Derivate da zonaRe di core/geo.mjs,
// non un duplicato della regola (qui serve la lista di token sullo slug).
const TOKEN_VIETATI = Object.freeze(['colli', 'barbiano', 'paderno', 'gaibola', 'zena', 'tazzola', 'crocione', 'gorgognano', 'rastignolo', 'livergnano']);

// Slug di zone NON comunali: macro-aree di provincia e comuni limitrofi. Sono
// link di navigazione "allarga la ricerca" e porterebbero annunci fuori
// whitelist (es. idealista espone /valle-dell-idice/ e /appennino-bolognese/).
// "pianoro" NON è vietato: è un comune ammesso (Rastignano è sua frazione).
const SLUG_VIETATI = Object.freeze([
  // macro-aree della provincia di Bologna
  'appennino', 'imolese', 'imola', 'samoggia', 'galliera', 'acqua', 'pianura', 'reno', 'valle',
  // comuni limitrofi fuori whitelist (COMUNI_FUORI di core/geo.mjs)
  'ozzano', 'budrio', 'medicina', 'castenaso', 'granarolo', 'bentivoglio', 'argelato',
  'castel-maggiore', 'calderara', 'anzola', 'sasso', 'monzuno', 'loiano',
  'monghidoro', 'san-benedetto', 'vergato', 'marzabotto', 'monte-san-pietro', 'zola',
  'casalecchio', 'savigno', 'valsamoggia', 'crevalcore', 'persiceto', 'sala-bolognese',
  'minerbio', 'baricella', 'malalbergo', 'pieve-di-cento', 'castello-d-argile',
  'castel-san-pietro', 'mordano', 'castel-guelfo', 'fontanelice', 'casalfiumanese',
  'cento', 'ferrara', 'modena', 'ravenna', 'faenza',
]);

// Token che rivelano un link NON di luogo (SEO/agenzia/paginazione): servono a
// scartare falsi positivi come wikicasa "/pro/santo-stefano-immobiliare-bologna/"
// (link di AGENZIA che conterrebbe la microzona "Santo Stefano").
const TOKEN_NON_LUOGO = Object.freeze([
  'immobiliare', 'immobiliari', 'agenzia', 'agenzie', 'pro', 'annunci', 'annuncio',
  'case', 'casa', 'vendita', 'affitto', 'mappa', 'lista', 'privati', 'aste', 'appartamenti',
]);

function tokenizza(slug) {
  return slugMicrozona(slug).split('-').filter(Boolean);
}

// Slug degli ALTRI comuni della tabella (sequenze di token): una zona che li
// contiene è un link di navigazione verso un altro comune, non una microzona
// del comune interrogato. A livello di sequenza, non di singolo token: "san" e
// "savena" sono token legittimi delle zone di Bologna (San Donato, Savena).
const SLUG_ALTRI_COMUNI = (() => {
  const perComune = new Map();
  const comuni = Object.keys(FRAZIONI_NOTE);
  for (const c of comuni) {
    perComune.set(slugMicrozona(c), comuni.filter((x) => x !== c).map((x) => slugMicrozona(x).split('-')));
  }
  return perComune;
})();

function contieneSequenza(tokeni, seq, from = 0) {
  for (let i = from; i + seq.length <= tokeni.length; i++) {
    let ok = true;
    for (let j = 0; j < seq.length; j++) {
      if (tokeni[i + j] !== seq[j]) { ok = false; break; }
    }
    if (ok) return i;
  }
  return -1;
}

// Slug di zona del portale → microzona, o null.
// slugZona: segmento luogo così come lo espone il portale (prefissi "zona-",
//   "bologna-zona-" e suffissi SEO vengono ignorati: si lavora sui token).
// comune:   comune della query in corso. Il pool di microzone è quello del
//   comune, quindi una zona di un altro comune non matcha mai (es. slug
//   "bologna-zona-san-donato" interrogando San Lazzaro → null).
// Ritorna una copia di { comune, nome, slug, fonte } o null.
export function microzonaDaSlug(slugZona, comune) {
  const tokeni = tokenizza(slugZona);
  if (!tokeni.length) return null;
  if (tokeni.some((t) => TOKEN_VIETATI.includes(t))) return null;
  if (tokeni.some((t) => SLUG_VIETATI.includes(t))) return null;
  if (tokeni.some((t) => TOKEN_NON_LUOGO.includes(t))) return null;

  const cSlug = slugMicrozona(comune);
  // Link di navigazione verso un ALTRO comune (es. dentro la query su Bologna
  // compare /vendita-case/pianoro/): non è una microzona del comune in corso.
  for (const seq of SLUG_ALTRI_COMUNI.get(cSlug) || []) {
    if (contieneSequenza(tokeni, seq) >= 0) return null;
  }
  const pool = VALIDE.filter((m) => slugMicrozona(m.comune) === cSlug);
  let hit = null;
  let peso = -1;
  for (const m of pool) {
    const seq = slugMicrozona(m.nome).split('-').filter(Boolean);
    if (!seq.length) continue;
    // Più microzone nello stesso slug (es. wikicasa "lame-zanardi-pescarola",
    // "borgo-panigale-aeroporto-casteldebole"): vince la più specifica.
    // A parità di specificità (macrozone che nominano più quartieri, es.
    // "mazzini-fossolo-savena") vince la prima in ordine di FRAZIONI_NOTE: la
    // scelta non è funzionale perché `microzona` è solo diagnostica/log, e tutte
    // le microzone nominate sono comunque dentro l'area designata.
    if (seq.length > peso && contieneSequenza(tokeni, seq) >= 0) { peso = seq.length; hit = m; }
  }
  return hit ? { ...hit } : null;
}
