// ---------------------------------------------------------------------------
// Trasporto bulk per import/sync massivi su D1 (D38), canale wrangler CLI.
// Il percorso normale (d1-api + registry-store) fa UNA chiamata wrangler per
// batch da ≤10 statement: su migliaia di chiavi (vision 1857, ai_cache 4792)
// sono centinaia di avvii CLI = ore. Qui si impacchettano invece centinaia di
// statement in UN file SQL (fino a ~4 MB) per chiamata: l'upload è unico e
// D1 esegue gli statement in sequenza. Solo per import one-shot idempotenti
// (upsert/delete): se una chiamata fallisce a metà si rilancia l'intero
// blocco, gli upsert già applicati sono innocui.
//
// Con CLOUDFLARE_API_TOKEN il percorso REST resta preferibile (transactional
// batch nativo): questo modulo è il fallback CLI veloce.
// ---------------------------------------------------------------------------

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inlineSql, D1_NAMES, ACCOUNT_ID, resolveEnv } from './d1-api.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

const MAX_FILE_BYTES = 4 * 1024 * 1024;   // margine ampio sotto i limiti API
const MAX_STMTS_PER_FILE = 500;

// stmts: [{sql, params}] già validati dal chiamante (upsert/delete generati
// dal codice). Ritorna il numero di statement inviati. Lancia su errore.
export async function bulkExecute(env, stmts, { log = () => {} } = {}) {
  const dbName = D1_NAMES[resolveEnv(env)];
  let i = 0;
  while (i < stmts.length) {
    const block = [];
    let bytes = 0;
    while (i < stmts.length && block.length < MAX_STMTS_PER_FILE) {
      const s = `${inlineSql(stmts[i].sql, stmts[i].params)};`;
      if (bytes + s.length > MAX_FILE_BYTES && block.length) break;
      block.push(s);
      bytes += s.length;
      i++;
    }
    const tmp = path.join(os.tmpdir(), `radar-d1-bulk-${process.pid}-${Date.now()}.sql`);
    fs.writeFileSync(tmp, block.join('\n'), 'utf8');
    try {
      await execFileAsync(process.execPath, [
        WRANGLER, 'd1', 'execute', dbName, '--remote', '--json', '--file', tmp,
      ], {
        cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
      });
    } catch (e) {
      const out = String(e.stdout || '') + String(e.stderr || '');
      throw new Error(`bulk D1 (${block.length} stmt): ${out.slice(0, 1500) || e.message}`);
    } finally {
      try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
    }
    log(`  bulk: ${Math.min(i, stmts.length)}/${stmts.length} statement`);
  }
  return stmts.length;
}

// Upsert massivo di un oggetto chiave→valore in uno store registry.
export async function bulkKvImport(env, store, obj, { log } = {}) {
  const nowMs = Date.now();
  const stmts = Object.entries(obj).map(([k, v]) => ({
    sql: `INSERT INTO registry (store, k, v, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(store, k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at`,
    params: [store, k, JSON.stringify(v), nowMs],
  }));
  return bulkExecute(env, stmts, { log });
}