// ---------------------------------------------------------------------------
// Sezione Admin (D38/D39): logica lato server su D1, dbLike-compatibile.
//
//   cruscotto(db)            → storico run caricato da run-all (store
//                              registry 'run_reports') + conteggi operativi
//   dumpSql(db)              → dump SQL completo (schema + INSERT), chunk-safe
//   dumpJson(db)             → dump JSON {tabella: [righe]}
//   snapshot(db, retention)  → copia le tabelle dati in <tabella>_snap_<data>
//                              (registry/blobs: store suffissato), retention N
//   elencoSnapshot(db)       → quali snapshot esistono e cosa contengono
//   restoreDaSnapshot(db, s) → riversa uno snapshot sulle tabelle vive
//   restoreDaDump(db, dump)  → ripristina da un JSON di dumpJson (ultimo noto)
//   impostazioni             → vedi core/settings.mjs (store 'settings')
//   funnel / revisione       → vedi core/scarti-revisione.mjs (D56): esposti dal
//                              cruscotto come chiavi AGGIUNTIVE
//
// Il sync prod→dev NON vive qui: il Worker non ha accesso all'altro D1.
// Lo esegue lo script locale scripts/sync-dev.mjs (d1-api su entrambi),
// avviato dalla macchina del radar; la UI mostra lo stato da sync_jobs.
// ---------------------------------------------------------------------------

// Funnel persistito e coda di revisione degli scarti (D56): modulo dbLike
// come questo, quindi il Worker lo può importare.
import { conteggiRevisione, funnel, funnelPersistito } from './scarti-revisione.mjs';

// Tabelle dati del CRM/marks/pipeline (escluse le *_snap_* e sync_jobs).
// `revisione_scarti` (migrazione 0012) è qui perché è DATO UMANO: la coda di
// revisione è scritta dall'operatore dal sito, quindi va negli snapshot
// giornalieri, nel ripristino e nel sync prod→dev esattamente come marks e
// pipeline. Conseguenza da tenere presente: snapshot() fa CREATE TABLE … AS
// SELECT e scripts/sync-dev.mjs fa SELECT * → la tabella DEVE esistere su
// entrambi i D1 (migrazione 0012 applicata) prima di usare quelle funzioni,
// altrimenti il passo fallisce. Fail-closed è voluto: meglio un sync che si
// ferma che una coda di revisione persa in silenzio.
export const TABELLE_DATI = ['requests', 'request_items', 'answers', 'invites', 'agent_sessions', 'marks', 'pipeline', 'revisione_scarti'];
// registry e blobs sono KV: si copiano per store, non per tabella intera.
// 'funnel' è lo store del funnel persistito (core/scarti-revisione.mjs):
// seguirlo nel sync porta sul dev anche l'aggregato mostrato dal cruscotto.
export const STORE_SYNC = ['vision', 'decision', 'dedup_ai', 'ai_cache', 'residui', 'lead_verifiche', 'affitti_vision', 'run_reports', 'settings', 'filters_learned', 'funnel'];
export const BLOB_SYNC = ['ledger', 'ledger_affitti'];

const q = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
const n1 = async (db, sql, ...args) => Number((await q(db, sql, ...args))[0]?.n || 0);

// Nome tabella sicuro (identificatore semplice): mai interpolare input utente.
const SAFE_NAME = /^[a-z_][a-z0-9_]*$/i;
function assertName(n) {
  if (!SAFE_NAME.test(String(n))) throw new Error(`nome tabella non valido: ${n}`);
  return n;
}

export async function cruscotto(db, { limite = 30 } = {}) {
  const rows = await q(db, "SELECT k, v FROM registry WHERE store = 'run_reports' ORDER BY k DESC LIMIT ?", Number(limite));
  const runs = [];
  for (const r of rows) {
    try { runs.push({ id: r.k, ...JSON.parse(r.v) }); } catch { /* riga corrotta */ }
  }
  const counts = {};
  for (const t of ['marks', 'pipeline']) {
    counts[t] = Number((await q(db, `SELECT COUNT(*) AS n FROM ${t}`))[0]?.n || 0);
  }
  const marksPerKind = await q(db, 'SELECT kind, origine, COUNT(*) AS n FROM marks GROUP BY kind, origine');
  const pipelinePerFase = await q(db, 'SELECT fase, COUNT(*) AS n FROM pipeline GROUP BY fase');
  // D56 — chiavi AGGIUNTIVE: `runs`, `counts`, `marksPerKind` e
  // `pipelinePerFase` restano identiche perché site-src/app.js le consuma
  // così come sono. Il funnel è quello PERSISTITO (store registry 'funnel',
  // scritto da persistiFunnel a fine run) più il calcolo live, così il
  // cruscotto resta utile anche prima del primo run con il funnel attivo.
  // Fail-open: se la migrazione 0012 non è ancora applicata sul D1, il
  // cruscotto risponde comunque con il resto (null al posto dei nuovi blocchi).
  let revisione = null;
  let funnelOra = null;
  let funnelSalvato = null;
  try {
    revisione = await conteggiRevisione(db);
    funnelOra = await funnel(db);
    funnelSalvato = await funnelPersistito(db, { limite: Number(limite) });
  } catch { /* tabella 0012 assente o store non inizializzato */ }
  return { runs, counts, marksPerKind, pipelinePerFase, revisione, funnel: funnelOra, funnelPersistito: funnelSalvato };
}

const sqlLit = (v) => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  return `'${String(v).replace(/'/g, "''")}'`;
};

// Dump SQL completo: CREATE TABLE da sqlite_master + INSERT per riga.
// Le tabelle snapshot sono escluse (il dump è dello stato corrente).
export async function dumpSql(db) {
  const schema = await q(db, "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_snap_%' ORDER BY name");
  const parti = ['-- Dump radar D1 — generato il ' + new Date().toISOString(), 'BEGIN TRANSACTION;'];
  for (const t of schema) {
    parti.push(`\n-- ${t.name}`, `DROP TABLE IF EXISTS ${assertName(t.name)};`, t.sql + ';');
    const rows = await q(db, `SELECT * FROM ${assertName(t.name)}`);
    for (const r of rows) {
      const cols = Object.keys(r);
      parti.push(`INSERT INTO ${t.name} (${cols.join(', ')}) VALUES (${cols.map((c) => sqlLit(r[c])).join(', ')});`);
    }
  }
  parti.push('\nCOMMIT;');
  return parti.join('\n');
}

export async function dumpJson(db) {
  const schema = await q(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_snap_%' ORDER BY name");
  const out = { generatoIl: new Date().toISOString(), tabelle: {} };
  for (const t of schema) {
    out.tabelle[t.name] = await q(db, `SELECT * FROM ${assertName(t.name)}`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Ripristino (gap di sicurezza dati B): gli snapshot creati da `snapshot()`
// non servivano a niente finché nessuna riga di codice li rileggeva. Qui le
// funzioni PURE (dbLike-compatibili, quindi collaudabili su node:sqlite);
// la CLI con conferme e snapshot di sicurezza è scripts/d1-restore.mjs.
// ---------------------------------------------------------------------------

// Righe massime per batch nel restore da dump: sotto il limite di ~100 KB per
// statement misurato sul campo e abbastanza piccolo da rendere una transazione
// REST singola (ogni richiesta /query di D1 è atomica).
export const RESTORE_CHUNK = 50;
// Stesso ordine di grandezza di registry-store (60 KB): i chunk di blobs
// arrivano a ~48 KB e un batch va tenuto sotto il limite reale di ~100 KB.
const MAX_BYTES_PER_BATCH = 60 * 1024;

const RE_SUFFISSO = /^_snap_(\d{8})$/;
// Estrazione dal NOME tabella (marks_snap_20261213): non ancorata a sinistra,
// a differenza di RE_SUFFISSO che valida il suffisso passato dall'utente.
const RE_TROVA_SUFFISSO = /_snap_(\d{8})$/;

// Accetta sia '20261213' sia '_snap_20261213' (come lo stampa la UI/CLI).
export function normalizzaSuffisso(s) {
  const v = String(s ?? '').trim();
  const suff = v.startsWith('_snap_') ? v : `_snap_${v}`;
  if (!RE_SUFFISSO.test(suff)) throw new Error(`suffisso snapshot non valido: ${s} (atteso YYYYMMDD o _snap_YYYYMMDD)`);
  return suff;
}

// Giorno da usare per lo SNAPSHOT DI SICUREZZA che precede un restore.
// Di norma è oggi; se oggi ospita già uno snapshot (tipicamente proprio quello
// che si sta ripristinando) si scende al primo giorno passato LIBERO, perché
// snapshot() fa DROP+CREATE e riusare un giorno già occupato cancellerebbe uno
// stato precedente — inclusa la possibile sorgente del restore stesso.
// Pura → collaudata in test-admin-db.mjs.
//   → millisecondi da passare a snapshot(db, retention, nowMs), oppure null se
//     nessun giorno è libero (il chiamante DEVE fermarsi: fail-closed).
export function giornoSicurezza({ suffissiEsistenti = [], sorgente = null, nowMs = Date.now(), tentativi = 14 } = {}) {
  const presenti = new Set();
  for (const s of suffissiEsistenti || []) {
    try { presenti.add(normalizzaSuffisso(s)); } catch { /* suffisso spurio: ignorato */ }
  }
  let escluso = null;
  try { escluso = sorgente ? normalizzaSuffisso(sorgente) : null; } catch { /* sorgente non normalizzabile */ }
  // Ricerca solo all'indietro (oggi, ieri, l'altro ieri…): un suffisso FUTURO
  // verrebbe sovrascritto dal run-all del giorno corrispondente, perdendo lo
  // stato pre-restore. Un giorno passato resta invece intatto e riconoscibile.
  const ordine = [];
  for (let i = 0; i <= Math.max(1, Number(tentativi) || 14); i++) ordine.push(-i);
  for (const g of ordine) {
    const ms = nowMs + g * 86400000;
    const suff = '_snap_' + new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
    if (suff === escluso) continue;
    // Un giorno già occupato non si riusa MAI, nemmeno se è oggi: snapshot()
    // fa DROP+CREATE, quindi rifare oggi cancellerebbe lo snapshot già preso
    // oggi (uno stato precedente perso per sempre). Meglio un suffisso vicino a
    // oggi che la perdita di un backup.
    if (!presenti.has(suff)) return ms;
  }
  return null;
}

// Colonne di una tabella, lette dai dati invece che dallo schema: `SELECT * …
// LIMIT 1` funziona identico su REST, wrangler CLI e node:sqlite, mentre
// PRAGMA table_info non è affidabile su tutti i trasporti. Ritorna [] per
// tabella vuota (nessuna riga da copiare, quindi nessuna colonna serve).
async function colonneDi(db, tabella) {
  const righe = await q(db, `SELECT * FROM ${assertName(tabella)} LIMIT 1`);
  return righe.length ? Object.keys(righe[0]) : [];
}

// Quali snapshot esistono e cosa contengono, leggendo sqlite_master (tabelle)
// e gli store suffissati di registry/blobs.
//   → { suffissi: ['_snap_20261213', …], tabelle: { suffisso: [nomi base] },
//       righe: { suffisso: { nome: n } }, store: { suffisso: [nomi store] } }
export async function elencoSnapshot(db) {
  const tabs = await q(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%_snap_%' ORDER BY name");
  const tabelle = {};
  const righe = {};
  const suffissiSet = new Set();
  for (const t of tabs) {
    const m = RE_TROVA_SUFFISSO.exec(t.name);
    if (!m) continue; // suffisso non riconosciuto: non è uno snapshot nostro
    const nome = t.name.slice(0, -m[0].length);
    if (!TABELLE_DATI.includes(nome)) continue; // snapshot di tabelle non dati
    suffissiSet.add(m[0]);
    (tabelle[m[0]] ||= []).push(nome);
    (righe[m[0]] ||= {})[nome] = await n1(db, `SELECT COUNT(*) AS n FROM ${assertName(t.name)}`);
  }
  const store = {};
  for (const tabella of ['registry', 'blobs']) {
    const rows = await q(db, `SELECT DISTINCT store FROM ${tabella} WHERE store LIKE '%_snap_%' ORDER BY store`);
    for (const r of rows) {
      const m = RE_TROVA_SUFFISSO.exec(String(r.store));
      if (!m) continue;
      suffissiSet.add(m[0]);
      const lista = (store[m[0]] ||= []);
      const voce = `${tabella}:${String(r.store).slice(0, -m[0].length)}`;
      if (!lista.includes(voce)) lista.push(voce);
    }
  }
  const suffissi = [...suffissiSet].sort();
  return { suffissi, tabelle, righe, store };
}

// Ripristina uno snapshot sulle tabelle vive: svuota la tabella e la riversa
// dalla copia <tabella><suffisso>; per registry/blobs cancella lo store vivo e
// lo ricopia dallo store suffissato. Ogni tabella/store è un `db.batch`, cioè
// UNA transazione per quanto D1 consente (con REST l'intera richiesta è
// atomica; via wrangler CLI --file non lo è, e in quel caso un fallimento a
// metà lascia la tabella parziale → per questo la CLI fa prima uno snapshot di
// sicurezza dello stato corrente).
//   opts.tabelle → limita a un sottoinsieme di TABELLE_DATI (default: tutte)
//   opts.dryRun  → conta e basta, nessuna scrittura
//   → { suffisso, dryRun, tabelle: [{nome, righe, snapshot}], store: [...],
//       mancanti: [nomi] }
export async function restoreDaSnapshot(db, suffisso, { tabelle = TABELLE_DATI, dryRun = false } = {}) {
  const suff = normalizzaSuffisso(suffisso);
  const volute = (Array.isArray(tabelle) && tabelle.length ? tabelle : TABELLE_DATI)
    .map((t) => assertName(t)).filter((t) => TABELLE_DATI.includes(t));
  const esito = { suffisso: suff, dryRun: Boolean(dryRun), tabelle: [], store: [], mancanti: [] };

  for (const t of volute) {
    const copia = assertName(t + suff);
    const esiste = (await q(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", copia)).length > 0;
    if (!esiste) { esito.mancanti.push(copia); continue; }
    const righe = await n1(db, `SELECT COUNT(*) AS n FROM ${copia}`);
    if (dryRun) { esito.tabelle.push({ nome: t, righe, snapshot: copia }); continue; }
    // Colonne prese dalla copia: se nel frattempo una migrazione ha aggiunto
    // colonne alla tabella viva, l'INSERT esplicito non le tocca (restano al
    // DEFAULT) invece di fallire per disallineamento di `SELECT *`.
    const cols = await colonneDi(db, copia);
    const stmts = [db.prepare(`DELETE FROM ${t}`).bind()];
    if (cols.length) {
      const safe = cols.map(assertName).join(', ');
      stmts.push(db.prepare(`INSERT INTO ${t} (${safe}) SELECT ${safe} FROM ${copia}`).bind());
    }
    await db.batch(stmts);
    esito.tabelle.push({ nome: t, righe, snapshot: copia });
  }

  // Ogni tabella KV ha il suo elenco di store: registry usa STORE_SYNC, blobs
  // usa BLOB_SYNC. Iterare STORE_SYNC per entrambe lasciava `ledger` e
  // `ledger_affitti` fuori dal ripristino (solo rumore tra i mancanti).
  for (const [tabella, chiave, stores] of [['registry', 'k', STORE_SYNC], ['blobs', 'seq', BLOB_SYNC]]) {
    for (const s of stores) {
      const copia = `${s}${suff}`;
      const righe = await n1(db, `SELECT COUNT(*) AS n FROM ${tabella} WHERE store = ?`, copia);
      // Uno store ASSENTE nello snapshot non viene svuotato sul vivo: poteva
      // non esistere ancora quando lo snapshot è stato creato, e cancellare
      // sarebbe una perdita dati non richiesta. Lo segnaliamo tra i mancanti.
      if (!righe) { esito.mancanti.push(`${tabella}:${copia}`); continue; }
      if (dryRun) { esito.store.push({ tipo: tabella, nome: s, righe }); continue; }
      const cols = chiave === 'k' ? 'store, k, v, updated_at' : 'store, seq, v, updated_at';
      // Ordine volutamente invertito rispetto all'intuizione (INSERT prima, poi
      // pulizia): così la copia dallo snapshot non vede MAI la tabella vuota.
      // Via wrangler CLI --file un batch non è atomico, e con DELETE→INSERT un
      // fallimento a metà avrebbe lasciato lo store vivo CANCELLATO. Con questo
      // ordine il peggio che può accadere è una chiave in più, che la riga
      // seguente rimuove (upsert per chiave primaria: le righe copiate vincono).
      await db.batch([
        db.prepare(`INSERT OR REPLACE INTO ${tabella} (${cols}) SELECT ?, ${chiave}, v, updated_at FROM ${tabella} WHERE store = ?`).bind(s, copia),
        db.prepare(`DELETE FROM ${tabella} WHERE store = ? AND ${chiave} NOT IN (SELECT ${chiave} FROM ${tabella} WHERE store = ?)`).bind(s, copia),
      ]);
      esito.store.push({ tipo: tabella, nome: s, righe });
    }
  }
  return esito;
}

// Ripristino da un file JSON prodotto da dumpJson(db):
//   { generatoIl, tabelle: { nome: [righe] } }
// Il dump ESCLUDE le *_snap_*, quindi rappresenta lo stato corrente al momento
// del dump: questo è il "ultimo dump noto", non un punto nel tempo giornaliero.
// DELETE + INSERT a chunk, colonne deriviate dalla prima riga; una tabella
// vuota nel dump → la tabella viva viene svuotata (è lo stato del dump).
// Le righe di store suffissato (_snap_) dentro registry/blobs NON si toccano:
// sono copie di backup, non stato vivo (vedi saltateRighe nel consuntivo).
//   → { dryRun, generatoIl,
//       tabelle: [{nome, righe, colonne, batch, saltateRighe}], saltate }
export async function restoreDaDump(db, dump, { dryRun = false } = {}) {
  const tabelle = dump && typeof dump === 'object' ? dump.tabelle : null;
  if (!tabelle || typeof tabelle !== 'object') throw new Error('dump non valido: manca { tabelle: { nome: [righe] } }');
  const vive = new Set((await q(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")).map((r) => String(r.name)));
  const esito = { dryRun: Boolean(dryRun), generatoIl: dump?.generatoIl || null, tabelle: [], saltate: [] };

  for (const nome of Object.keys(tabelle).sort()) {
    // Le copie snapshot non si ripristinano: nel dump non dovrebbero esserci,
    // ma un file scritto a mano potrebbe contenerle.
    if (nome.includes('_snap_') || !vive.has(nome)) { esito.saltate.push(nome); continue; }
    assertName(nome);
    const grezze = Array.isArray(tabelle[nome]) ? tabelle[nome] : [];
    // registry/blobs contengono ANCHE le copie degli snapshot (store suffissato,
    // vedi snapshot()), e dumpJson le riporta perché esclude solo le TABELLE
    // *_snap_*, non le righe. Quelle righe non vanno ripristinate: sono un
    // backup, e reinserirle sopra copie già presenti violerebbe la PK.
    const èStore = nome === 'registry' || nome === 'blobs';
    const righe = èStore ? grezze.filter((r) => !RE_TROVA_SUFFISSO.test(String(r?.store ?? ''))) : grezze;
    const saltateRighe = grezze.length - righe.length;
    const cols = righe.length ? Object.keys(righe[0]).map(assertName) : [];
    if (dryRun) { esito.tabelle.push({ nome, righe: righe.length, colonne: cols.length, batch: 0, saltateRighe }); continue; }
    let batch = 1; // il DELETE
    // Stesso criterio sulle righe vive: un DELETE intero cancellerebbe pure lo
    // snapshot di sicurezza che la CLI crea subito prima di ripristinare.
    await db.batch([db.prepare(èStore ? `DELETE FROM ${nome} WHERE store NOT LIKE '%_snap_%'` : `DELETE FROM ${nome}`).bind()]);
    // Chunk a righe E a byte: registry/blobs portano valori fino a ~48 KB,
    // dove 50 righe sfonderebbero il limite reale di ~100 KB per statement D1.
    let cur = [];
    let bytes = 0;
    const flush = async () => {
      if (!cur.length) return;
      batch++;
      await db.batch(cur);
      cur = [];
      bytes = 0;
    };
    for (const r of righe) {
      const valori = cols.map((c) => (r[c] === undefined ? null : r[c]));
      const peso = valori.reduce((n, v) => n + (v == null ? 0 : String(v).length), 0);
      if (cur.length && (cur.length >= RESTORE_CHUNK || bytes + peso > MAX_BYTES_PER_BATCH)) await flush();
      cur.push(db.prepare(`INSERT INTO ${nome} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...valori));
      bytes += peso;
    }
    await flush();
    esito.tabelle.push({ nome, righe: cols.length ? righe.length : 0, colonne: cols.length, batch, saltateRighe });
  }
  return esito;
}

// Snapshot: copia registry/blobs per store suffissato e le tabelle dati in
// CREATE TABLE … AS SELECT. Idempotente per giorno (stesso suffisso = replace).
// Ritorna { suffisso, tabelle, rimossi } — retention applicata per suffisso.
export async function snapshot(db, retention = 7, nowMs = Date.now()) {
  const giorno = new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, '');
  const suffisso = `_snap_${giorno}`;
  const fatte = [];
  for (const t of TABELLE_DATI) {
    const nome = assertName(t + suffisso);
    await db.prepare(`DROP TABLE IF EXISTS ${nome}`).bind().run();
    await db.prepare(`CREATE TABLE ${nome} AS SELECT * FROM ${t}`).bind().run();
    fatte.push(nome);
  }
  // registry/blobs: store suffissati dentro le stesse tabelle.
  await db.prepare('DELETE FROM registry WHERE store LIKE ?').bind(`%${suffisso}`).run();
  await db.prepare('INSERT INTO registry (store, k, v, updated_at) SELECT store || ?, k, v, updated_at FROM registry WHERE store NOT LIKE \'%_snap_%\'').bind(suffisso).run();
  await db.prepare('DELETE FROM blobs WHERE store LIKE ?').bind(`%${suffisso}`).run();
  await db.prepare('INSERT INTO blobs (store, seq, v, updated_at) SELECT store || ?, seq, v, updated_at FROM blobs WHERE store NOT LIKE \'%_snap_%\'').bind(suffisso).run();
  fatte.push(`registry/*${suffisso}`, `blobs/*${suffisso}`);

  // Retention: elimina gli snapshot più vecchi di N giorni (per suffisso).
  const tabs = await q(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%_snap_%'");
  const cutoff = new Date(nowMs - retention * 86400000).toISOString().slice(0, 10).replace(/-/g, '');
  const rimossi = [];
  for (const t of tabs) {
    const m = /_snap_(\d{8})$/.exec(t.name);
    if (m && m[1] < cutoff) {
      await db.prepare(`DROP TABLE IF EXISTS ${assertName(t.name)}`).bind().run();
      rimossi.push(t.name);
    }
  }
  const vecchi = await q(db, 'SELECT DISTINCT store FROM registry WHERE store LIKE \'%_snap_%\'');
  for (const r of vecchi) {
    const m = /_snap_(\d{8})$/.exec(r.store);
    if (m && m[1] < cutoff) {
      await db.prepare('DELETE FROM registry WHERE store = ?').bind(r.store).run();
      await db.prepare('DELETE FROM blobs WHERE store = ?').bind(r.store).run();
      rimossi.push(r.store);
    }
  }
  return { suffisso, tabelle: fatte, rimossi };
}