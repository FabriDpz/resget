// ---------------------------------------------------------------------------
// Registri macchina del radar su D1 (D38) — sostituiscono i JSON di stato.
//
// Due forme, stessa tabella `registry` (KV) o `blobs` (chunk):
//   kvStore(db, store)   → oggetti chiave→valore (vision, decision, ai_cache,
//                          dedup_ai, residui, lead_verifiche, affitti_vision,
//                          run_reports, settings…)
//   loadBlob/saveBlob    → un unico valore grande (ledger, ledger_affitti),
//                          spezzato in chunk ≤512 KB (limite D1 ~1 MB/statement)
//
// Fail-closed con import in dubbio (regola PO): se D1 è irraggiungibile il
// load LANCIA (lo script si ferma, niente scritture su file sostitutivi).
// Se lo store è vuoto ma esiste il vecchio file JSON locale, il primo load lo
// importa su D1 (one-shot, poi il chiamante può rinominarlo .bak-d1).
//
// Le scritture sono differite: `set`/`delete` accumulano in memoria, `flush`
// invia SOLO le chiavi mutate, a batch piccoli (≤25 statement e ≤500 KB per
// richiesta, ampiamente sotto i limiti D1). `flush` è idempotente.
// ---------------------------------------------------------------------------

import fs from 'node:fs';

// SQLITE_TOOBIG misurato sul campo (12/12, wrangler 4.168): statement da
// 64 KB passano, 100 KB no. Il limite reale è ~100 KB, NON 1 MB nominale.
// Chunk blob e statement singolo restano sotto con margine; i batch --file
// (unione di statement) restano sotto il limite complessivo del file.
const MAX_STMT_PER_BATCH = 10;
const MAX_BYTES_PER_BATCH = 60 * 1024;
export const BLOB_CHUNK = 48 * 1024;
const MAX_STMT_BYTES = 80 * 1024;

function chunkStatements(stmts) {
  const out = [];
  let cur = [];
  let bytes = 0;
  for (const s of stmts) {
    const size = s.sql.length + s.params.reduce((n, p) => n + String(p ?? '').length, 0);
    if (size > MAX_STMT_BYTES) throw new Error(`statement troppo grande per D1: ${size} byte (chiave ${String(s.params?.[1] ?? '').slice(0, 80)})`);
    if (cur.length && (cur.length >= MAX_STMT_PER_BATCH || bytes + size > MAX_BYTES_PER_BATCH)) {
      out.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(s);
    bytes += size;
  }
  if (cur.length) out.push(cur);
  return out;
}

async function runBatches(db, stmts) {
  let changes = 0;
  for (const batch of chunkStatements(stmts)) {
    const res = await db.batch(batch.map((s) => db.prepare(s.sql).bind(...s.params)));
    // Il trasporto CLI (--file) replica lo stesso meta aggregato per ogni
    // statement: le changes si contano una volta sola per batch.
    const metas = new Set(res.map((r) => r?.meta));
    for (const m of metas) changes += Number(m?.changes || 0);
  }
  return changes;
}

// ---------------------------------------------------------------------------
// KV store.
// ---------------------------------------------------------------------------
export function kvStore(db, store, { legacyFile = null } = {}) {
  let data = null;          // snapshot corrente (chiave → valore JSON-parsed)
  const dirty = new Map();  // chiave → valore | TOMBSTONE
  const TOMBSTONE = Symbol('del');
  const versions = new Map();
  let version = 0;
  let flushChain = Promise.resolve();
  const markDirty = (k, v) => { dirty.set(k, v); versions.set(k, ++version); };

  return {
    store,
    // Carica tutto lo store. Vuoto + legacyFile presente → import one-shot.
    async load() {
      const rows = (await db.prepare('SELECT k, v FROM registry WHERE store = ?').bind(store).all()).results || [];
      data = {};
      for (const r of rows) {
        try { data[r.k] = JSON.parse(r.v); } catch { /* riga corrotta: ignorata */ }
      }
      if (!rows.length && legacyFile && fs.existsSync(legacyFile)) {
        let legacy = null;
        try { legacy = JSON.parse(fs.readFileSync(legacyFile, 'utf8')); } catch { /* file corrotto: store vuoto */ }
        if (legacy && typeof legacy === 'object' && !Array.isArray(legacy) && Object.keys(legacy).length) {
          data = legacy;
          for (const [k, v] of Object.entries(legacy)) markDirty(k, v);
          await this.flush();
          this.legacyImported = true;
        }
      }
      return data;
    },
    get(k) { return data?.[k]; },
    all() { return data || {}; },
    set(k, v) {
      if (!data) throw new Error(`kvStore(${store}): load() prima di set()`);
      data[k] = v;
      markDirty(k, v);
    },
    delete(k) {
      if (!data) throw new Error(`kvStore(${store}): load() prima di delete()`);
      delete data[k];
      markDirty(k, TOMBSTONE);
    },
    // Sostituzione wholesale (registri whole-file: load → mutazione → replace).
    replace(obj) {
      if (!data) throw new Error(`kvStore(${store}): load() prima di replace()`);
      for (const k of Object.keys(data)) if (!(k in obj)) markDirty(k, TOMBSTONE);
      for (const [k, v] of Object.entries(obj)) {
        if (JSON.stringify(data[k]) !== JSON.stringify(v)) markDirty(k, v);
      }
      data = { ...obj };
    },
    pending() { return dirty.size; },
    // Serializza le scritture; un set/delete durante l'I/O resta pendente,
    // anche se riusa lo stesso oggetto o la stessa chiave del batch in corso.
    flush(nowMs = Date.now()) {
      const run = flushChain.then(async () => {
        if (!dirty.size) return 0;
        const snapshot = new Map(versions);
        const stmts = [];
        for (const [k, v] of dirty) {
          if (v === TOMBSTONE) {
            stmts.push({ sql: 'DELETE FROM registry WHERE store = ? AND k = ?', params: [store, k] });
          } else {
            stmts.push({
              sql: `INSERT INTO registry (store, k, v, updated_at) VALUES (?, ?, ?, ?)
                    ON CONFLICT(store, k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at`,
              params: [store, k, JSON.stringify(v), nowMs],
            });
          }
        }
        const n = await runBatches(db, stmts);
        for (const [k, v] of snapshot) {
          if (versions.get(k) === v) { dirty.delete(k); versions.delete(k); }
        }
        return n;
      });
      flushChain = run.catch(() => {});
      return run;
    },
  };
}

// ---------------------------------------------------------------------------
// Blob (valore unico grande, chunked). Usato da ledger e ledger-affitti.
// ---------------------------------------------------------------------------
export async function loadBlob(db, store, { legacyFile = null } = {}) {
  const rows = (await db.prepare('SELECT seq, v FROM blobs WHERE store = ? ORDER BY seq').bind(store).all()).results || [];
  if (rows.length) {
    return JSON.parse(rows.map((r) => r.v).join(''));
  }
  if (legacyFile && fs.existsSync(legacyFile)) {
    const legacy = JSON.parse(fs.readFileSync(legacyFile, 'utf8')); // corrotto → lancia (fail-closed)
    await saveBlob(db, store, legacy);
    return legacy;
  }
  return null;
}

export async function saveBlob(db, store, value, nowMs = Date.now()) {
  const text = JSON.stringify(value);
  const chunks = [];
  for (let i = 0; i < text.length; i += BLOB_CHUNK) chunks.push(text.slice(i, i + BLOB_CHUNK));
  if (!chunks.length) chunks.push('');
  // Scrittura in due fasi: upsert dei chunk nuovi, poi rimozione dei seq in
  // eccesso. Un lettore concorrente tra le due fasi vede al più chunk vecchi
  // in coda: il JSON.parse fallisce e il chiamante riprova (run serializzati
  // dal run-lock per-portale; il ledger è scritto solo dalla build, singola).
  const stmts = chunks.map((v, seq) => ({
    sql: `INSERT INTO blobs (store, seq, v, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(store, seq) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at
          WHERE blobs.v <> excluded.v`,
    params: [store, seq, v, nowMs],
  }));
  await runBatches(db, stmts);
  await db.prepare('DELETE FROM blobs WHERE store = ? AND seq >= ?').bind(store, chunks.length).run();
  return chunks.length;
}
