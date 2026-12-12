// ---------------------------------------------------------------------------
// Applica TUTTE le migrazioni in ordine a un D1 remoto (D37).
//   node scripts/d1-migrate.mjs           → produzione (radar-crm)
//   node scripts/d1-migrate.mjs --dev     → sviluppo   (radar-crm-dev)
// Le migrazioni sono idempotenti dove possibile (CREATE IF NOT EXISTS);
// 0004 (ALTER TABLE ADD COLUMN) fallisce se già applicata: lo script la
// riconosce dal messaggio "duplicate column" e prosegue.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
process.env.CLOUDFLARE_ACCOUNT_ID = 'fe112f8917fa917595f44152d2fb6059';
const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const dev = process.argv.includes('--dev');
const DB = dev ? 'radar-crm-dev' : 'radar-crm';

const files = fs.readdirSync(path.join(ROOT, 'migrations')).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
for (const f of files) {
  const file = path.join(ROOT, 'migrations', f);
  try {
    // stdio pipe (non inherit): l'errore "duplicate column" va riconosciuto
    // dall'output, che con inherit non arriva al catch.
    const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', DB, '--remote', '--file', file], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    console.log(`[migrate:${dev ? 'dev' : 'prod'}] ok ${f}`);
  } catch (e) {
    const out = String(e.stdout || '') + String(e.stderr || '') + String(e.message || '');
    if (/duplicate column name/i.test(out)) { console.log(`[migrate] già applicata: ${f} (duplicate column)`); continue; }
    console.error(out);
    throw e;
  }
}
console.log(`Migrazioni completate su ${DB}.`);
