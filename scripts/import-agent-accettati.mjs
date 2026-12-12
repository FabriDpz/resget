// ---------------------------------------------------------------------------
// Backfill one-shot (D38): importa gli esiti 'accetta' GIÀ espressi
// dall'agente nel registro marks con kind='accettato', origine='agente'.
// Gemello di scripts/import-agent-scarti.mjs per il ponte simmetrico
// (core/crm-db.mjs syncAgentAccettato). Non nasconde: evidenzia nel sito.
//
//   node scripts/import-agent-accettati.mjs            → produzione
//   node scripts/import-agent-accettati.mjs --dev      → sviluppo
//   node scripts/import-agent-accettati.mjs --dry      → solo elenco
//
// Mai sovrascrivere una riga 'manuale' della stessa chiave/kind.
// ---------------------------------------------------------------------------
import { d1Client } from '../core/d1-api.mjs';
import { agentScartoKeys, syncAgentPipeline } from '../core/crm-db.mjs';
import { saveMark } from '../core/marks-db.mjs';
import { parseTags } from '../core/crm-db.mjs';

const argv = process.argv.slice(2);
const env = argv.includes('--dev') ? 'dev' : 'prod';
const dry = argv.includes('--dry');
const db = d1Client(env);

const answers = (await db.prepare(
  "SELECT a.request_item_id, a.esito, a.note, a.note_tags, a.updated_at, ri.request_id, ri.ad_id, ri.portal, ri.title, ri.url, ri.price FROM answers a JOIN request_items ri ON ri.id = a.request_item_id WHERE a.esito = 'accetta'"
).bind().all()).results || [];
const requests = Object.fromEntries(((await db.prepare('SELECT id, recipient FROM requests').bind().all()).results || []).map((r) => [r.id, r]));
const existing = Object.fromEntries(((await db.prepare("SELECT k, origine FROM marks WHERE kind = 'accettato'").bind().all()).results || []).map((m) => [m.k, m.origine]));

let scritte = 0, saltate = 0;
for (const a of answers) {
  const keys = agentScartoKeys(a);
  const chi = String(requests[a.request_id]?.recipient || '').trim() || 'agente';
  const nota = String(a.note || '').trim();
  const entry = {
    motivo: nota || `Approvato dall'agente ${chi}`,
    categorie: parseTags(a.note_tags),
    data: new Date(Number(a.updated_at) || Date.now()).toISOString().slice(0, 10),
    url: a.url || '',
    titolo: a.title || '',
    origine: 'agente',
    ...(Number(a.price) > 0 ? { prezzo: Number(a.price) } : {}),
  };
  const scrivibili = keys.filter((k) => {
    if (existing[k] === 'manuale') { saltate++; console.log(`  salto ${k}: voce manuale già presente`); return false; }
    return true;
  });
  if (!scrivibili.length) continue;
  console.log(`  ${scrivibili.join(', ')} ← "${entry.motivo.slice(0, 60)}" (${entry.data})`);
  if (!dry) {
    await saveMark(db, 'accettato', scrivibili, entry, Number(a.updated_at) || Date.now());
    // D40/D42: apre anche la pipeline 'selezionato' (idempotente: salta le
    // righe già esistenti, qualsiasi origine/fase).
    await syncAgentPipeline(db, a, a, requests[a.request_id] || {}, Number(a.updated_at) || Date.now());
  }
  scritte += scrivibili.length;
}
console.log(`\n${answers.length} risposte 'accetta', ${scritte} chiavi ${dry ? 'da scrivere [DRY RUN]' : 'scritte'}, ${saltate} saltate (manuali). DB: ${env}`);