// ---------------------------------------------------------------------------
// Sezione Admin (D38/D39): logica lato server su D1, dbLike-compatibile.
//
//   cruscotto(db)            → storico run caricato da run-all (store
//                              registry 'run_reports') + conteggi operativi
//   dumpSql(db)              → dump SQL completo (schema + INSERT), chunk-safe
//   dumpJson(db)             → dump JSON {tabella: [righe]}
//   snapshot(db, retention)  → copia le tabelle dati in <tabella>_snap_<data>
//                              (registry/blobs: store suffissato), retention N
//   impostazioni             → vedi core/settings.mjs (store 'settings')
//
// Il sync prod→dev NON vive qui: il Worker non ha accesso all'altro D1.
// Lo esegue lo script locale scripts/sync-dev.mjs (d1-api su entrambi),
// avviato dalla macchina del radar; la UI mostra lo stato da sync_jobs.
// ---------------------------------------------------------------------------

// Tabelle dati del CRM/marks/pipeline (escluse le *_snap_* e sync_jobs).
export const TABELLE_DATI = ['requests', 'request_items', 'answers', 'invites', 'agent_sessions', 'marks', 'pipeline'];
// registry e blobs sono KV: si copiano per store, non per tabella intera.
export const STORE_SYNC = ['vision', 'decision', 'dedup_ai', 'ai_cache', 'residui', 'lead_verifiche', 'affitti_vision', 'prezzi_storico', 'run_reports', 'settings'];
export const BLOB_SYNC = ['ledger', 'ledger_affitti'];

const q = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];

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
  return { runs, counts, marksPerKind, pipelinePerFase };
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