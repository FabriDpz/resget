// ---------------------------------------------------------------------------
// Revisione degli scarti automatici + funnel persistito (D56).
//
// Problema: il radar scarta automaticamente molti annunci (filtri deterministici
// D28 + regole imparate D41) e uno scarto automatico era definitivo e
// invisibile. Se una regola imparata sbaglia, nessuno se ne accorge e
// l'annuncio è perso. Qui la coda che rende lo scarto FALSIFICABILE:
//
//   campionaRevisione(db, {scarti, n, stamp, rnd})
//       → pesca a caso (deterministico a parità di generatore) N scarti del run
//         non ancora in coda e li scrive 'da_verificare'
//   listaRevisione(db, {stato, limite})     → coda ordinata + conteggi per stato
//   applicaEsitoRevisione(db, chiave, {esito, nota, chi})
//       → scrive l'esito tipizzato e RESTITUISCE IL SEGNALE di cosa deve
//         succedere dopo, SENZA eseguirlo (vedi sotto)
//   funnel(db)                              → conteggi aggregati delle fasi
//   persistiFunnel(db, funnel, stamp)       → li salva nello store 'funnel'
//
// Perché applicaEsitoRevisione NON agisce: toccare i marks (deleteMark) o le
// regole imparate (transizione + store filters_learned) significa scrivere su
// moduli e store di altri, con effetti collaterali non collaudabili qui. Il
// modulo restituisce quindi un segnale puro e il CONSUMATORE decide:
//   · il sito/API Admin → cancella il mark 'scarto' (rientro nel funnel) e
//     mette in quarantena la regola segnalata (POST op:'filters-learned');
//   · il run (run-all)   → rilegge gli esiti e alimenta D41 con le evidenze.
//
// dbLike-compatibile: gira sia sul binding D1 del Worker sia su core/d1-api.mjs
// negli script. NESSUN import Node: in particolare non importa
// core/registry-store.mjs (che importa node:fs a top level e nel Worker
// esploderebbe), quindi lo store 'funnel' è scritto con lo STESSO formato riga
// di kvStore (registry: store, k, v, updated_at) e kvStore lo rilegge uguale.
// ---------------------------------------------------------------------------

import { scartoKey, normalizeScarti } from './scarti.mjs';
import { normalizzaCategorie } from './motivi-scarto.mjs';
import { CHI_DEFAULT, normalizzaChi } from './site-auth.mjs';
// FASI è la fonte canonica dell'ordine delle trattative (core/pipeline-db.mjs,
// modulo puro: importabile anche dal Worker).
import { FASI } from './pipeline-db.mjs';

// Esiti tipizzati CHIUSI della revisione. Pochi e non sovrapponibili:
//   confermato            → lo scarto era giusto (evidenza POSITIVA per D41)
//   regola_sbagliata      → la regola/filtro ha sbagliato: l'annuncio rientra e
//                           la regola che l'ha prodotto va in quarantena
//   da_rivalutare         → l'annuncio merita una seconda occhiata umana:
//                           rientra nel funnel, ma senza accusare la regola
//   non_piu_disponibile   → annuncio sparito/venduto: niente da fare, la coda
//                           si chiude senza rientro
export const ESITI_REVISIONE = ['confermato', 'regola_sbagliata', 'da_rivalutare', 'non_piu_disponibile'];
// Esiti che fanno RIENTRARE l'annuncio nel funnel (il mark 'scarto' va tolto).
export const ESITI_RIENTRO = ['regola_sbagliata', 'da_rivalutare'];
export const STATI_REVISIONE = ['da_verificare', 'verificata'];
export const STATO_DA_VERIFICARE = 'da_verificare';
export const STATO_VERIFICATA = 'verificata';

// Policy D4: la revisione è un controllo umano a campione su volumi personali,
// mai un riesame di massa. Il campione per run resta piccolo e comunque ≤ 20.
export const CAMPIONE_MAX = 20;
export const CAMPIONE_DEFAULT = 8;
export const NOTA_MAX = 500;
// Nome dello store registry del funnel persistito e chiavi al suo interno.
export const STORE_FUNNEL = 'funnel';
export const FUNNEL_ULTIMO = 'ultimo';
// Quante letture storiche del funnel tenere (una per run): oltre si potano le
// più vecchie, così lo store non cresce indefinitamente.
export const FUNNEL_STORICO_MAX = 60;
export const NOME_TABELLA = 'revisione_scarti';

const q = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
const n1 = async (db, sql, ...args) => Number((await q(db, sql, ...args))[0]?.n || 0);
const now = () => Date.now();
const isoGiorno = (ms) => new Date(ms).toISOString().slice(0, 10);
const KEY_RE = /^[a-z0-9._-]+:.+$/i;
const REGOLA_RE = /^rl-[0-9a-f]{8}$/i;

// Errore distinguibile: chi chiama (API admin, run) può riconoscere un esito
// assurdo da un guasto vero senza fare match sul messaggio.
export function erroreRevisione(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

// Id di regola imparata dentro un motivo testuale. Il motivo prodotto da
// core/filters-learned.mjs (ruleReason) cita sempre l'id: `Regola imparata
// #rl-xxxxxxxx (categoria): /pattern/`, quindi la provenienza si recupera anche
// quando il registro degli scarti porta solo la stringa.
export function regolaDaMotivo(motivo) {
  const m = /\b(rl-[0-9a-f]{8})\b/i.exec(String(motivo || ''));
  return m ? m[1] : '';
}

// Generatore pseudocasuale con seme (mulberry32): serve ai collaudi per rendere
// riproducibile un campionamento "casuale" e per confrontare due run.
export function rndDaSeme(seme = 1) {
  let a = Number(seme) >>> 0 || 1;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fisher–Yates con generatore iniettabile: non muta l'array passato.
export function mescola(lista, rnd = Math.random) {
  const out = Array.isArray(lista) ? lista.slice() : [];
  const gen = typeof rnd === 'function' ? rnd : Math.random;
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(gen() * (i + 1));
    const idx = Number.isInteger(j) && j >= 0 && j <= i ? j : i;
    const t = out[i]; out[i] = out[idx]; out[idx] = t;
  }
  return out;
}

// Campione richiesto → intero in [0, CAMPIONE_MAX]. Valore ASSENTE (null,
// undefined, '') o non numerico → default; 0 resta 0 e significa "revisione
// disattivata per questo run".
export function normalizzaCampione(n, dflt = CAMPIONE_DEFAULT) {
  const raw = n === null || n === undefined || n === '' ? NaN : Number(n);
  if (!Number.isFinite(raw)) return dflt;
  return Math.max(0, Math.min(CAMPIONE_MAX, Math.floor(raw)));
}

// Candidati in ingresso: accetta sia il registro normalizzato di
// core/scarti.mjs ({ 'portale:id': entry }) sia un array di oggetti con
// { chiave } oppure { portale, id }. I campi base passano da normalizeScarti
// (stessi limiti di lunghezza del registro), poi si aggiungono regola e
// categoria, che quel normalizzatore non conosce.
export function candidatiRevisione(scarti) {
  const out = [];
  const visti = new Set();
  const aggiungi = (chiave, raw) => {
    const k = String(chiave || '').trim();
    if (!KEY_RE.test(k) || visti.has(k)) return;
    const base = normalizeScarti({ [k]: raw && typeof raw === 'object' ? raw : {} })[k];
    if (!base) return; // entry malformed: scartata (fail-closed, mai throw)
    visti.add(k);
    const sep = k.indexOf(':');
    const categorie = normalizzaCategorie(raw?.categorie ?? raw?.categoria);
    const regola = REGOLA_RE.test(String(raw?.regola || '').trim())
      ? String(raw.regola).trim()
      : regolaDaMotivo(raw?.motivo) || regolaDaMotivo(base.motivo);
    const p = Number(base.prezzo);
    out.push({
      chiave: k,
      portale: k.slice(0, sep),
      id: k.slice(sep + 1).slice(0, 200),
      url: base.url,
      titolo: base.titolo,
      prezzo: Number.isFinite(p) && p > 0 ? Math.round(p) : null,
      motivo: base.motivo,
      regola: String(regola).slice(0, 40),
      categoria: categorie[0] || '',
      dataScarto: base.data,
    });
  };
  if (Array.isArray(scarti)) {
    for (const it of scarti) aggiungi(String(it?.chiave || scartoKey(it) || ''), it);
  } else if (scarti && typeof scarti === 'object') {
    for (const [k, v] of Object.entries(scarti)) aggiungi(k, v);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Campionamento.
// ---------------------------------------------------------------------------

// Arricchimento dalle righe di marks: normalizeScarti conserva solo
// motivo/data/url/titolo/prezzo, mentre la CATEGORIA (quella che guida D41) e
// l'eventuale regola restano nella riga del mark 'scarto'. Lettura facoltativa
// e fail-open: se la riga non c'è (scarto del run non ancora sincronizzato su
// D1) il campo resta vuoto, la coda si popola comunque.
async function arricchisciDaMarks(db, scelti) {
  if (!scelti.length) return;
  const chiavi = scelti.map((c) => c.chiave);
  let righe = [];
  try {
    righe = await q(db,
      `SELECT k, categorie, motivo, prezzo, data FROM marks
        WHERE kind = 'scarto' AND k IN (${chiavi.map(() => '?').join(', ')})`, ...chiavi);
  } catch { return; } // tabella marks assente: nessun arricchimento
  const perChiave = new Map(righe.map((r) => [String(r.k), r]));
  for (const c of scelti) {
    const r = perChiave.get(c.chiave);
    if (!r) continue;
    if (!c.categoria) c.categoria = normalizzaCategorie(r.categorie)[0] || '';
    if (!c.motivo) c.motivo = String(r.motivo || '').slice(0, 200);
    if (!c.regola) c.regola = regolaDaMotivo(r.motivo);
    if (!c.dataScarto) c.dataScarto = String(r.data || '').slice(0, 10);
    if (c.prezzo == null) {
      const p = Number(r.prezzo);
      if (Number.isFinite(p) && p > 0) c.prezzo = Math.round(p);
    }
  }
}

// Pesca a caso N scarti NON ancora in coda e li scrive 'da_verificare'.
//   scarti → registro/array degli scarti del run (vedi candidatiRevisione)
//   n      → dimensione del campione (0…CAMPIONE_MAX; default CAMPIONE_DEFAULT)
//   stamp  → id del run che campiona (tracciabilità, come logs/run-<stamp>)
//   rnd    → generatore iniettabile (default Math.random): a parità di seme il
//            campione è riproducibile, così i collaudi non dipendono dal caso
//   → { richieste, disponibili, inserite, chiavi, saltate, stamp }
// `disponibili` = candidati mai passati dalla coda, `saltate` = quelli già in
// coda o già esitati: insieme dicono se la revisione sta esaurendo gli scarti.
// Le chiavi già presenti sono escluse: un annuncio entra in coda UNA volta
// sola, e un esito umano non viene mai sovrascritto da un run successivo.
export async function campionaRevisione(db, {
  scarti = null, n = CAMPIONE_DEFAULT, stamp = '', nowMs = now(), rnd = Math.random,
} = {}) {
  const ts = Number(nowMs) || now();
  const richieste = normalizzaCampione(n);
  const candidati = candidatiRevisione(scarti);
  const esito = { richieste, disponibili: 0, inserite: 0, chiavi: [], saltate: 0, stamp: String(stamp || '').slice(0, 64) };
  if (!candidati.length) return esito;

  const esistenti = new Set((await q(db, `SELECT chiave FROM ${NOME_TABELLA}`)).map((r) => String(r.chiave)));
  const nuovi = candidati.filter((c) => !esistenti.has(c.chiave));
  esito.saltate = candidati.length - nuovi.length;
  esito.disponibili = nuovi.length;
  if (!richieste || !nuovi.length) return esito;

  const scelti = mescola(nuovi, rnd).slice(0, richieste);
  await arricchisciDaMarks(db, scelti);
  const stmts = scelti.map((c) => db.prepare(
    `INSERT INTO ${NOME_TABELLA}
       (chiave, portale, id, url, titolo, prezzo, motivo, regola, categoria, data_scarto, stamp, stato, esito, nota, chi, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', NULL, ?, ?)`
  ).bind(c.chiave, c.portale, c.id, c.url, c.titolo, c.prezzo, c.motivo, c.regola, c.categoria, c.dataScarto, esito.stamp, STATO_DA_VERIFICARE, ts, ts));
  // Un solo batch: su D1 è una richiesta REST atomica, quindi o entra tutto il
  // campione o niente (nessuna coda a metà).
  await db.batch(stmts);
  esito.inserite = scelti.length;
  esito.chiavi = scelti.map((c) => c.chiave);
  return esito;
}

// ---------------------------------------------------------------------------
// Lettura della coda.
// ---------------------------------------------------------------------------

const toRiga = (r) => {
  const p = Number(r.prezzo);
  return {
    chiave: r.chiave,
    portale: r.portale || '',
    id: r.id || '',
    url: r.url || '',
    titolo: r.titolo || '',
    prezzo: r.prezzo != null && Number.isFinite(p) ? p : null,
    motivo: r.motivo || '',
    regola: r.regola || '',
    categoria: r.categoria || '',
    dataScarto: r.data_scarto || '',
    stamp: r.stamp || '',
    stato: r.stato || STATO_DA_VERIFICARE,
    esito: r.esito || '',
    nota: r.nota || '',
    chi: r.chi || CHI_DEFAULT,
    createdAt: Number(r.created_at) || 0,
    updatedAt: Number(r.updated_at) || 0,
  };
};

// Riepilogo conteggi della coda (usato da listaRevisione, funnel e cruscotto).
//   → { totale, perStato, perEsito, daVerificare, verificate }
export async function conteggiRevisione(db) {
  const perStato = {};
  for (const s of STATI_REVISIONE) perStato[s] = 0;
  const perEsito = {};
  for (const e of ESITI_REVISIONE) perEsito[e] = 0;
  let totale = 0;
  for (const r of await q(db, `SELECT stato, esito, COUNT(*) AS n FROM ${NOME_TABELLA} GROUP BY stato, esito`)) {
    const n = Number(r.n) || 0;
    totale += n;
    const s = String(r.stato || '');
    if (s in perStato) perStato[s] += n;
    const e = String(r.esito || '');
    if (e in perEsito) perEsito[e] += n;
  }
  return { totale, perStato, perEsito, daVerificare: perStato[STATO_DA_VERIFICARE], verificate: perStato[STATO_VERIFICATA] };
}

// Coda di revisione. Senza `stato` le righe 'da_verificare' vengono prima (le
// più vecchie per prime: nessuna resta sepolta), poi le già verificate.
// `chiave` chiude ogni ordinamento: il sort di SQLite non è stabile, quindi senza
// spareggio due righe con lo stesso millisecondo uscirebbero in ordine arbitrario.
//   → { righe, perStato, perEsito, totale, limite }
export async function listaRevisione(db, { stato = '', limite = 50 } = {}) {
  const lim = Math.max(1, Math.min(500, Number(limite) || 50));
  const filtro = STATI_REVISIONE.includes(String(stato || '')) ? String(stato) : '';
  const ordine = filtro
    ? (filtro === STATO_DA_VERIFICARE ? 'created_at ASC, chiave ASC' : 'updated_at DESC, chiave ASC')
    : `CASE stato WHEN '${STATO_DA_VERIFICARE}' THEN 0 ELSE 1 END, created_at ASC, chiave ASC`;
  const rows = filtro
    ? await q(db, `SELECT * FROM ${NOME_TABELLA} WHERE stato = ? ORDER BY ${ordine} LIMIT ?`, filtro, lim)
    : await q(db, `SELECT * FROM ${NOME_TABELLA} ORDER BY ${ordine} LIMIT ?`, lim);
  const c = await conteggiRevisione(db);
  return { righe: rows.map(toRiga), limite: lim, stato: filtro, ...c };
}

// ---------------------------------------------------------------------------
// Esito della revisione.
// ---------------------------------------------------------------------------

// Registra l'esito umano su una riga della coda e restituisce il SEGNALE per il
// chiamante. Non cancella mark, non apre pipeline, non tocca filters_learned:
// nessuna scrittura fuori da revisione_scarti.
//   → { ok, chiave, esito, stato, riga,
//       rientraNelFunnel,   // true: il mark 'scarto' va rimosso (l'annuncio
//                           //   torna giocabile) — consuma il sito/API admin
//       segnalaRegola,      // id regola D41 accusata ('' = nessuna)
//       azioneRegola,       // 'quarantena' | null → POST op:'filters-learned'
//       confermaRegola,     // id regola confermata (evidenza positiva D41)
//       azioni }            // elenco leggibile, per UI e log
export async function applicaEsitoRevisione(db, chiave, { esito = '', nota = '', chi = '', nowMs = now() } = {}) {
  const k = String(chiave || '').trim();
  if (!k) throw erroreRevisione('chiave_mancante', 'chiave mancante');
  const e = String(esito || '');
  if (!ESITI_REVISIONE.includes(e)) {
    throw erroreRevisione('esito_non_valido', `esito non ammesso: ${esito || '(vuoto)'} — attesi: ${ESITI_REVISIONE.join(', ')}`);
  }
  const ts = Number(nowMs) || now();
  const before = (await q(db, `SELECT * FROM ${NOME_TABELLA} WHERE chiave = ?`, k))[0];
  if (!before) throw erroreRevisione('chiave_non_trovata', `nessuna riga in coda per la chiave: ${k}`);

  await db.prepare(
    `UPDATE ${NOME_TABELLA} SET stato = ?, esito = ?, nota = ?, chi = ?, updated_at = ? WHERE chiave = ?`
  ).bind(STATO_VERIFICATA, e, String(nota || '').slice(0, NOTA_MAX), normalizzaChi(chi), ts, k).run();
  const dopo = (await q(db, `SELECT * FROM ${NOME_TABELLA} WHERE chiave = ?`, k))[0];
  const riga = toRiga(dopo);

  const rientraNelFunnel = ESITI_RIENTRO.includes(e);
  // Una regola viene accusata SOLO con 'regola_sbagliata': 'da_rivalutare'
  // rimette in gioco l'annuncio senza dichiarare colpevole il filtro.
  const segnalaRegola = e === 'regola_sbagliata' && riga.regola ? riga.regola : '';
  const azioneRegola = segnalaRegola ? 'quarantena' : null;
  const confermaRegola = e === 'confermato' && riga.regola ? riga.regola : '';

  const azioni = [];
  if (rientraNelFunnel) azioni.push('cancella_scarto');
  if (e === 'da_rivalutare') azioni.push('apri_pipeline');
  if (azioneRegola) azioni.push('quarantena_regola');
  if (confermaRegola) azioni.push('conferma_regola');
  return { ok: true, chiave: k, esito: e, stato: riga.stato, riga, rientraNelFunnel, segnalaRegola, azioneRegola, confermaRegola, azioni };
}

// ---------------------------------------------------------------------------
// Funnel persistito.
// ---------------------------------------------------------------------------

const pct = (a, b) => (Number(b) > 0 ? Math.round((Number(a) / Number(b)) * 1000) / 10 : null);
const indiceFase = (fase) => FASI.indexOf(String(fase || ''));
// Quante righe di pipeline hanno ALMENO raggiunto la fase data.
const almeno = (perFase, fase) => {
  const soglia = indiceFase(fase);
  if (soglia < 0) return 0;
  let tot = 0;
  for (const [f, n] of Object.entries(perFase)) if (indiceFase(f) >= soglia) tot += Number(n) || 0;
  return tot;
};

// Conta le fasi del funnel leggendo le fonti già esistenti:
//   marks            → scarti ('scarto') e accettati ('accettato')
//   pipeline         → selezionati/contattati/visitati/offerta/chiusi
//   revisione_scarti → visti in più e rientri decisi dall'operatore
// Nessuna nuova fonte dati: è la stessa lettura che faceva il report del run,
// ma aggregata e riutilizzabile (cruscotto Admin E report di run-all).
//   → { generatoIl, visti, scartati, selezionati, contattati, visitati, offerta,
//       chiusi, vinti, rientrati, revisione: {...}, tassi: {...} }
// `vinti` = trattative chiuse con offerta accettata (pipeline.offerta_esito).
export async function funnel(db, { nowMs = now() } = {}) {
  const ts = Number(nowMs) || now();
  // Un annuncio contato una volta sola anche se compare in più fonti (stessa
  // chiave `portale:id`): UNION deduplica.
  const visti = await n1(db, 'SELECT COUNT(*) AS n FROM (SELECT k FROM marks UNION SELECT k FROM pipeline UNION SELECT chiave AS k FROM revisione_scarti)');
  const scartati = await n1(db, "SELECT COUNT(*) AS n FROM marks WHERE kind = 'scarto'");
  const selezionati = await n1(db, "SELECT COUNT(*) AS n FROM (SELECT k FROM marks WHERE kind = 'accettato' UNION SELECT k FROM pipeline)");
  const perFase = {};
  for (const r of await q(db, 'SELECT fase, COUNT(*) AS n FROM pipeline GROUP BY fase')) perFase[String(r.fase)] = Number(r.n) || 0;
  const vinti = await n1(db, "SELECT COUNT(*) AS n FROM pipeline WHERE offerta_esito = 'accettata'");
  const revisione = await conteggiRevisione(db);
  const rientrati = await n1(db,
    `SELECT COUNT(*) AS n FROM ${NOME_TABELLA} WHERE stato = ? AND esito IN (${ESITI_RIENTRO.map(() => '?').join(', ')})`,
    STATO_VERIFICATA, ...ESITI_RIENTRO);

  const conteggi = {
    visti,
    scartati,
    selezionati,
    contattati: almeno(perFase, 'contattato'),
    visitati: almeno(perFase, 'visitato'),
    offerta: almeno(perFase, 'offerta'),
    chiusi: Number(perFase.chiuso) || 0,
    vinti,
    rientrati,
  };
  return {
    generatoIl: new Date(ts).toISOString(),
    ...conteggi,
    perFase,
    revisione,
    // Percentuali di passaggio (null con denominatore 0: mai dividere per
    // zero, e il cruscotto mostra '—').
    tassi: {
      scartoPct: pct(conteggi.scartati, visti),
      selezionePct: pct(conteggi.selezionati, visti),
      contattoPct: pct(conteggi.contattati, conteggi.selezionati),
      visitaPct: pct(conteggi.visitati, conteggi.contattati),
      offertaPct: pct(conteggi.offerta, conteggi.visitati),
      chiusuraPct: pct(conteggi.chiusi, conteggi.offerta),
      rientroPct: pct(conteggi.rientrati, revisione.verificate),
    },
  };
}

// Scrive il funnel nello store registry 'funnel' (stesso formato riga di
// kvStore, quindi leggibile sia da funnelPersistito sia da
// kvStore(db,'funnel').load()). Due scritture:
//   chiave 'ultimo'      → l'istantanea più recente (letta dal cruscotto)
//   chiave '<stamp>'     → storico per run, potato a FUNNEL_STORICO_MAX voci
export async function persistiFunnel(db, dati, stamp = '', nowMs = now()) {
  const ts = Number(nowMs) || now();
  const id = String(stamp || '').trim() || isoGiorno(ts);
  const voce = { ...(dati && typeof dati === 'object' ? dati : {}), stamp: id, salvatoIl: new Date(ts).toISOString() };
  const upsert = (k, v) => db.prepare(
    `INSERT INTO registry (store, k, v, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(store, k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at`
  ).bind(STORE_FUNNEL, k, JSON.stringify(v), ts);
  await db.batch([upsert(FUNNEL_ULTIMO, voce), upsert(id, voce)]);

  // Potatura dello storico (le chiavi sono ordinabili: stamp 'YYYY-MM-DD-HH-MM').
  const storiche = (await q(db, `SELECT k FROM registry WHERE store = ? AND k <> ? ORDER BY k DESC`, STORE_FUNNEL, FUNNEL_ULTIMO)).map((r) => String(r.k));
  const vecchie = storiche.slice(FUNNEL_STORICO_MAX);
  for (const k of vecchie) await db.prepare('DELETE FROM registry WHERE store = ? AND k = ?').bind(STORE_FUNNEL, k).run();
  return { store: STORE_FUNNEL, stamp: id, potate: vecchie.length, funnel: voce };
}

// Rilettura del funnel persistito: ultima istantanea + storico recente.
//   → { ultimo: {...}|null, storici: [{ id, ... }], totale }
export async function funnelPersistito(db, { limite = 30 } = {}) {
  const lim = Math.max(1, Math.min(FUNNEL_STORICO_MAX, Number(limite) || 30));
  const rows = await q(db, 'SELECT k, v, updated_at FROM registry WHERE store = ? ORDER BY k DESC LIMIT ?', STORE_FUNNEL, lim + 1);
  let ultimo = null;
  const storici = [];
  for (const r of rows) {
    let v = null;
    try { v = JSON.parse(r.v); } catch { v = null; } // riga corrotta: saltata
    if (!v) continue;
    if (String(r.k) === FUNNEL_ULTIMO) { ultimo = { ...v, updatedAt: Number(r.updated_at) }; continue; }
    storici.push({ id: String(r.k), ...v, updatedAt: Number(r.updated_at) });
  }
  const totale = await n1(db, 'SELECT COUNT(*) AS n FROM registry WHERE store = ? AND k <> ?', STORE_FUNNEL, FUNNEL_ULTIMO);
  return { ultimo, storici: storici.slice(0, lim), totale };
}
