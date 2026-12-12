// ---------------------------------------------------------------------------
// Backfill one-shot (D37): importa gli scarti GIÀ espressi dall'agente nelle
// valutazioni (answers.esito='scarta') nel registro marks, con origine='agente'
// e la nota dell'agente come motivo. Stessa logica del ponte automatico in
// core/crm-db.mjs (syncAgentScarto): questo script serve solo per le risposte
// precedenti al ponte.
//
//   node scripts/import-agent-scarti.mjs            → produzione (radar-crm)
//   node scripts/import-agent-scarti.mjs --dev      → sviluppo (radar-crm-dev)
//   node scripts/import-agent-scarti.mjs --dry      → solo elenco, niente scritture
//
// Meccanica: legge requests/items/answers via wrangler d1 execute --json,
// costruisce gli INSERT OR REPLACE (mai sovrascrivere scarti MANUALI: se la
// chiave esiste con origine='manuale' si salta), li esegue in un file SQL.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { agentScartoKeys, agentScartoEntry } from '../core/crm-db.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
process.env.CLOUDFLARE_ACCOUNT_ID = 'fe112f8917fa917595f44152d2fb6059';
const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const argv = process.argv.slice(2);
const dev = argv.includes('--dev');
const dry = argv.includes('--dry');
const DB = dev ? 'radar-crm-dev' : 'radar-crm';

const q = (sql) => {
  const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', DB, '--remote', '--json', '--command', sql], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const j = JSON.parse(out.slice(out.indexOf('[')));
  return j[0]?.results || [];
};

const answers = q("SELECT a.request_item_id, a.esito, a.note, a.note_tags, a.updated_at, ri.request_id, ri.ad_id, ri.portal, ri.title, ri.url, ri.sources_json FROM answers a JOIN request_items ri ON ri.id = a.request_item_id WHERE a.esito = 'scarta'");
const requests = Object.fromEntries(q('SELECT id, recipient FROM requests').map((r) => [r.id, r]));
const marks = Object.fromEntries(q("SELECT k, origine FROM marks WHERE kind = 'scarto'").map((m) => [m.k, m.origine]));

const esc = (s) => String(s ?? '').replace(/'/g, "''");
const stmts = [];
let saltati = 0;
for (const a of answers) {
  const keys = agentScartoKeys(a);
  const entry = agentScartoEntry(a, a, requests[a.request_id], Number(a.updated_at) || Date.now());
  for (const k of keys) {
    if (marks[k] === 'manuale') { saltati++; console.log(`  salto ${k}: scarto manuale già presente`); continue; }
    stmts.push(`INSERT INTO marks (kind, k, motivo, categorie, data, url, titolo, origine, updated_at) VALUES ('scarto', '${esc(k)}', '${esc(entry.motivo)}', '${esc(JSON.stringify(entry.categorie))}', '${esc(entry.data)}', '${esc(entry.url)}', '${esc(entry.titolo)}', 'agente', ${Number(a.updated_at) || Date.now()}) ON CONFLICT(kind, k) DO UPDATE SET motivo = excluded.motivo, categorie = excluded.categorie, data = excluded.data, url = excluded.url, titolo = excluded.titolo, origine = 'agente', updated_at = excluded.updated_at WHERE marks.origine = 'agente';`);
    console.log(`  ${k} ← "${entry.motivo.slice(0, 60)}" (${entry.data})`);
  }
}
console.log(`\n${answers.length} risposte 'scarta', ${stmts.length} chiavi da scrivere, ${saltati} saltate (manuali). DB: ${DB}${dry ? ' [DRY RUN]' : ''}`);
if (!dry && stmts.length) {
  const tmp = path.join(os.tmpdir(), `import-agent-scarti-${Date.now()}.sql`);
  fs.writeFileSync(tmp, stmts.join('\n') + '\n');
  execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', DB, '--remote', '--file', tmp], { stdio: 'inherit', cwd: ROOT });
  fs.unlinkSync(tmp);
  const n = q("SELECT COUNT(*) AS n FROM marks WHERE kind = 'scarto' AND origine = 'agente'")[0]?.n;
  console.log(`Import completato: ${n} scarti 'agente' su ${DB}.`);
}
