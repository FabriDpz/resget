// ---------------------------------------------------------------------------
// Trasporto D1 per gli script locali (D38): REST API Cloudflare quando c'è
// CLOUDFLARE_API_TOKEN in ambiente, altrimenti fallback su `wrangler d1
// execute --json` (auth OAuth già presente, stesso canale di d1-migrate).
//
// Espone un'interfaccia `dbLike`-compatibile con core/crm-db.mjs
// (prepare().bind().all()/run(), batch()) così i moduli DB esistenti
// (marks-db, crm-db, pipeline-db) girano identici sia nel Worker (binding D1)
// sia negli script Node (questo trasporto).
//
// Limiti D1 rispettati dal chiamante: ~1 MB per statement. Qui si fa solo
// trasporto + retry transitorio (429/5xx); la chunking è di registry-store.
// Il token non viene mai loggato né scritto su file.
// ---------------------------------------------------------------------------

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

// Id pubblici (non segreti), gli stessi dei wrangler.*.toml e di d1-migrate.
export const ACCOUNT_ID = 'fe112f8917fa917595f44152d2fb6059';
export const D1_IDS = {
  prod: '66eb08be-0472-4d48-8944-7bfb32cd88d1', // radar-crm
  dev: 'ec919642-0940-4e88-8ff2-8322036c33e7',  // radar-crm-dev
};
export const D1_NAMES = { prod: 'radar-crm', dev: 'radar-crm-dev' };

// D40 — Loader .env minimale (nessuna dipendenza): al primo import, se
// CLOUDFLARE_API_TOKEN non è già in ambiente, legge <root>/.env (gitignored)
// in formato KEY=VALUE, righe #commento ignorate, valori tra virgolette
// sfilate. Le variabili già presenti in ambiente vincono sempre. Il token
// non viene mai loggato. Con REST le letture sono ~50x più veloci del CLI.
function loadDotEnv() {
  if (process.env.CLOUDFLARE_API_TOKEN) return;
  try {
    const txt = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    for (const line of txt.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!m || line.trim().startsWith('#')) continue;
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!(m[1] in process.env)) process.env[m[1]] = v;
    }
  } catch { /* .env assente: fallback wrangler CLI, comportamento invariato */ }
}
loadDotEnv();

export function resolveEnv(env) {
  const e = String(env || 'dev');
  if (!D1_IDS[e]) throw new Error(`ambiente D1 ignoto: ${e} (prod | dev)`);
  return e;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Una chiamata REST /query. `statements` = [{sql, params}] (batch atomico lato
// D1: le query di un'unica richiesta sono eseguite in transazione).
async function restQuery(dbId, statements, token) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/d1/database/${dbId}/query`;
  const body = statements.length === 1
    ? { sql: statements[0].sql, params: statements[0].params || [] }
    : statements.map((s) => ({ sql: s.sql, params: s.params || [] }));
  const resp = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let json = null;
  try { json = await resp.json(); } catch { /* risposta non-JSON: sotto */ }
  if (resp.ok && json?.success) {
    const results = Array.isArray(json.result) ? json.result : [json.result];
    return results.map((r) => ({ results: r?.results || [], meta: r?.meta || {}, success: r?.success !== false }));
  }
  const msg = json?.errors?.map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${resp.status}`;
  const err = new Error(`D1 REST: ${msg}`);
  err.transient = resp.status === 429 || resp.status >= 500;
  throw err;
}

// Fallback CLI: una sola esecuzione wrangler per batch (--file con statement
// multipli non supporta i params, quindi si serializza ogni statement in SQL
// con i parametri quotati). Uso riservato a statement piccoli e fidati
// (generati dal codice, mai input utente grezzo).
function sqlLiteral(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `'${String(v).replace(/'/g, "''")}'`;
}

export function inlineSql(sql, params = []) {
  let i = 0;
  return sql.replace(/\?/g, () => sqlLiteral(params[i++]));
}

// NOTA wrangler 4.x: `--file` restituisce solo il riepilogo (niente righe),
// `--command` restituisce le righe vere. Le SELECT usano quindi --command
// (statement singolo, piccolo); le scritture grandi usano --file (limite
// ~32 KB della command line Windows) e restituiscono il riepilogo aggregato.
async function wranglerExec(dbName, sqlArgs) {
  const args = [WRANGLER, 'd1', 'execute', dbName, '--remote', '--json', ...sqlArgs];
  let raw;
  try {
    ({ stdout: raw } = await execFileAsync(process.execPath, args, {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
      env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
    }));
  } catch (e) {
    const out = String(e.stdout || '') + String(e.stderr || '');
    const err = new Error(`wrangler d1: ${out.slice(0, 2000) || e.message}`);
    err.transient = /429|timeout|network|temporarily/i.test(out);
    throw err;
  }
  // wrangler può anteporre banner/progress non-JSON al payload --json.
  const m = raw.match(/^[\s]*[[{]/m);
  if (!m) throw new Error(`wrangler d1: nessun JSON nell'output: ${raw.slice(0, 500)}`);
  const parsed = JSON.parse(raw.slice(m.index));
  const blocchi = Array.isArray(parsed) ? parsed : [parsed];
  return blocchi.map((b) => ({
    results: (b?.results || []).filter((r) => !(r && typeof r === 'object' && 'Total queries executed' in r)),
    meta: b?.meta || {},
    success: b?.success !== false,
  }));
}

// Subquery: la SELECT del chiamante può già avere LIMIT/OFFSET (es. la guardia
// di sync-dev `… ORDER BY started_at DESC LIMIT 1`). Aggiungere un secondo
// LIMIT produrrebbe SQL invalido; qui il LIMIT interno resta semantico e la
// paginazione è applicata fuori. Pura → collaudata in test-registry-store.mjs.
export function paginaSelect(sql, params, pageRows, offset) {
  const base = inlineSql(sql, params).replace(/;\s*$/, '');
  return `SELECT * FROM (${base}) LIMIT ${pageRows} OFFSET ${offset};`;
}

// Una SELECT via --file NON restituisce righe (wrangler dà solo il riepilogo)
// e una --command con output enorme può troncarsi/rompersi sul pipe Windows.
// Le letture si paginano quindi con LIMIT/OFFSET: pagine piccole, dati VERI
// (mai uno store vuoto silenzioso). Il costo è una chiamata CLI per pagina:
// per i flussi pesanti (import, build, sync) usare CLOUDFLARE_API_TOKEN (REST).
async function selectPaginata(dbName, sql, params, pageRows) {
  const rows = [];
  let meta = {};
  for (let offset = 0; ; offset += pageRows) {
    const page = paginaSelect(sql, params, pageRows, offset);
    const r = (await wranglerExec(dbName, ['--command', page]))[0];
    const pr = r.results || [];
    rows.push(...pr);
    meta = r.meta || meta;
    if (pr.length < pageRows) break;
  }
  return { results: rows, meta, success: true };
}

// Finestra adattiva sul volume: blob da 48 KB → 1 riga/pagina; registry KV
// (medie ~1 KB) → 60; righe piccole (marks, pipeline) → 200.
function pageSizeFor(sql) {
  if (/FROM\s+blobs\b/i.test(sql)) return 1;
  if (/FROM\s+registry\b/i.test(sql)) return 60;
  return 200;
}

async function wranglerQuery(dbName, statements) {
  const sql = statements.map((s) => `${inlineSql(s.sql, s.params)};`).join('\n');
  if (statements.length === 1 && /^\s*SELECT/i.test(statements[0].sql)) {
    return [await selectPaginata(dbName, statements[0].sql, statements[0].params, pageSizeFor(statements[0].sql))];
  }
  if (statements.length === 1 && sql.length < 20000) {
    return (await wranglerExec(dbName, ['--command', sql])).slice(0, 1);
  }
  // Batch di scritture: UNA chiamata --file per l'intero batch (upload del
  // file SQL). Un --command per statement sarebbe N avvii di wrangler: sui
  // grandi import (migliaia di chiavi) costa ore invece di minuti.
  const tmp = path.join(os.tmpdir(), `radar-d1-${process.pid}-${Date.now()}.sql`);
  fs.writeFileSync(tmp, sql, 'utf8');
  let blocchi;
  try {
    blocchi = await wranglerExec(dbName, ['--file', tmp]);
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
  }
  // --file: un blocco aggregato, righe non separabili per statement. Le
  // scritture in batch non leggono righe: si replica meta/success per ognuno.
  const agg = blocchi[blocchi.length - 1] || { results: [], meta: {}, success: true };
  return statements.map(() => ({ results: [], meta: { ...agg.meta, batch_aggregate: true }, success: agg.success }));
}

// Trasporto con retry (3 tentativi, backoff) sul solo errore transitorio.
async function query(env, statements) {
  const e = resolveEnv(env);
  const token = process.env.CLOUDFLARE_API_TOKEN || '';
  let delay = 500;
  for (let attempt = 0; ; attempt++) {
    try {
      return await (token ? restQuery(D1_IDS[e], statements, token) : wranglerQuery(D1_NAMES[e], statements));
    } catch (err) {
      if (!err.transient || attempt >= 2) throw err;
      await sleep(delay);
      delay *= 3;
    }
  }
}

// dbLike per gli script Node: stessa forma del binding D1 del Worker.
// .all() → {results, meta, success}; .run() idem; .first() → prima riga.
// batch(stmts) → una sola richiesta (transazione lato D1 con REST).
export function d1Client(env = 'dev') {
  const e = resolveEnv(env);
  const prep = (sql, params = []) => ({
    sql, params,
    bind(...p) { return prep(sql, p); },
    async all() { return (await query(e, [{ sql, params }]))[0]; },
    async run() { return (await query(e, [{ sql, params }]))[0]; },
    async first() { const r = await this.all(); return r.results?.[0] ?? null; },
  });
  return {
    env: e,
    prepare(sql) { return prep(sql, []); },
    async batch(stmts) {
      if (!stmts.length) return [];
      return query(e, stmts.map((s) => ({ sql: s.sql, params: s.params })));
    },
    // Accesso grezzo per registry-store (chunk multi-statement in una richiesta).
    async query(statements) { return query(e, statements); },
  };
}
