// ---------------------------------------------------------------------------
// Import one-shot IDEMPOTENTE dei registri locali su D1 (D38).
//
//   node scripts/registri-import.mjs [--dev|--prod] [--dry] [--only vision,ledger,...]
//
// Default env: dev. --dry: conteggi per store senza scrivere né rinominare.
// Per ogni store: importa le sole chiavi mancanti (KV) o il blob a store
// vuoto, poi rinomina il legacy in <file>.bak-d1 (suffisso timestamp se
// esiste già). Mai rinominare se il flush/import ha lanciato: fail parziale
// riportato, gli altri store continuano, exit 1.
//
// NOTA: si usa kvStore/loadBlob direttamente (non openRegistro/loadRegistro)
// perché in --dry il load NON deve ricevere legacyFile: kvStore.load() con
// store vuoto e legacy presente importa e flusha automaticamente.
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { d1Client, D1_NAMES } from '../core/d1-api.mjs';
import { kvStore, loadBlob } from '../core/registry-store.mjs';
import { REGISTRI } from '../core/registri.mjs';
import { portaleDaFile } from '../core/history-store.mjs';
// Import massivi: un file SQL per centinaia di upsert (una chiamata wrangler),
// non un batch da 10 per volta. Con CLOUDFLARE_API_TOKEN il REST resta meglio.
import { bulkKvImport } from '../core/d1-bulk.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Blob whole-file (non si fondono: store popolato → salta).
const BLOBS = { ledger: 'ledger.json', ledger_affitti: 'ledger-affitti.json' };
const PREZZI = 'prezzi_storico';

// ---------------------------------------------------------------------------
// Argomenti.
// ---------------------------------------------------------------------------
let env = 'dev';
let dry = false;
let only = null;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--dev') env = 'dev';
  else if (a === '--prod') env = 'prod';
  else if (a === '--dry') dry = true;
  else if (a === '--only') only = args[++i];
  else if (a.startsWith('--only=')) only = a.slice(7);
  else {
    console.error(`Argomento ignoto: ${a}`);
    console.error('Uso: node scripts/registri-import.mjs [--dev|--prod] [--dry] [--only vision,ledger,...]');
    process.exit(1);
  }
}
const NOMI = [...Object.keys(REGISTRI), ...Object.keys(BLOBS), PREZZI];
let selezionati = NOMI;
if (only != null) {
  selezionati = only.split(',').map((s) => s.trim().replace(/-/g, '_')).filter(Boolean);
  const ignoti = selezionati.filter((s) => !NOMI.includes(s));
  if (ignoti.length) {
    console.error(`Store ignoti in --only: ${ignoti.join(', ')}. Validi: ${NOMI.join(', ')}`);
    process.exit(1);
  }
}
process.env.RADAR_REGISTRY_ENV = env;
const db = d1Client(env);

// ---------------------------------------------------------------------------
// Utilità.
// ---------------------------------------------------------------------------
const righe = [];
function riga(store, importate, presenti, rinominato, esito) {
  righe.push({ store, importate, presenti, rinominato, esito });
  console.log(`  ${store}: ${esito} (importate ${importate}, già presenti ${presenti}, rinominato: ${rinominato})`);
}

// Rinomina in .bak-d1; se esiste già, suffisso timestamp. Ritorna il nome o null.
function rinominaBak(file) {
  let target = `${file}.bak-d1`;
  if (fs.existsSync(target)) {
    const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    target = `${file}.bak-d1-${ts}`;
  }
  fs.renameSync(file, target);
  return path.basename(target);
}

function leggiOggetto(file) {
  const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('il legacy non è un oggetto chiave→valore');
  return obj;
}

// ---------------------------------------------------------------------------
// Registri KV (mappa REGISTRI): upsert delle sole chiavi mancanti.
// ---------------------------------------------------------------------------
async function importaKv(nome, fileLegacy) {
  const file = path.join(ROOT, fileLegacy);
  if (!fs.existsSync(file)) return riga(nome, 0, 0, 'no', 'saltato: file legacy assente');
  const legacy = leggiOggetto(file);
  const keys = Object.keys(legacy);
  // Sola lettura (niente legacyFile: l'auto-import di load() scriverebbe in dry).
  const s = kvStore(db, nome);
  const cur = await s.load();
  const mancanti = {};
  for (const k of keys) if (!(k in cur)) mancanti[k] = legacy[k];
  const added = Object.keys(mancanti).length;
  const presenti = keys.length - added;
  if (dry) return riga(nome, added, presenti, 'no (dry)', 'dry: importerebbe le mancanti');
  if (added) await bulkKvImport(env, nome, mancanti, { log: (m) => console.log(`  [${nome}] ${m}`) });
  const bak = rinominaBak(file);
  riga(nome, added, presenti, `sì (${bak})`, 'ok');
}

// ---------------------------------------------------------------------------
// Blob ledger: store vuoto → import; popolato → salta (nessuna fusione).
// ---------------------------------------------------------------------------
async function importaBlob(nome, fileLegacy) {
  const file = path.join(ROOT, fileLegacy);
  if (!fs.existsSync(file)) return riga(nome, 0, 0, 'no', 'saltato: file legacy assente');
  const legacy = JSON.parse(fs.readFileSync(file, 'utf8')); // corrotto → lancia
  const n = legacy && Array.isArray(legacy.entries) ? legacy.entries.length
    : legacy?.entries && typeof legacy.entries === 'object' ? Object.keys(legacy.entries).length : 1;
  const row = await db.prepare('SELECT COUNT(*) AS n FROM blobs WHERE store = ?').bind(nome).first();
  const chunks = Number(row?.n || 0);
  if (chunks > 0) return riga(nome, 0, n, 'no', `saltato: store già popolato (${chunks} chunk)`);
  if (dry) return riga(nome, n, 0, 'no (dry)', 'dry: importerebbe il blob');
  await loadBlob(db, nome, { legacyFile: file }); // store vuoto → saveBlob del legacy
  const bak = rinominaBak(file);
  riga(nome, n, 0, `sì (${bak})`, 'ok');
}

// ---------------------------------------------------------------------------
// Storico prezzi per-portale: store unico prezzi_storico, chiavi <portale>:<id>.
// Un solo load remoto per i conteggi; loadPriceHistoryD1 fa l'import one-shot.
// Rinomina SOLO se il prefisso del portale era vuoto prima.
// ---------------------------------------------------------------------------
async function importaPrezzi() {
  const files = [];
  for (const d of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const f = path.join(ROOT, d.name, 'output', 'prezzi-storico.json');
    if (fs.existsSync(f)) files.push(f);
  }
  if (!files.length) return riga(PREZZI, 0, 0, 'no', 'saltato: nessun prezzi-storico.json');
  const s = kvStore(db, PREZZI); // niente legacyFile: sola lettura
  const all = await s.load();
  const chiavi = Object.keys(all);
  for (const file of files) {
    const portale = portaleDaFile(file);
    const nome = `${PREZZI}:${portale}`;
    try {
      const legacy = leggiOggetto(file);
      const nLocal = Object.keys(legacy).length;
      const prefix = `${portale}:`;
      const esistenti = chiavi.filter((k) => k.startsWith(prefix)).length;
      if (dry) {
        riga(nome, esistenti ? 0 : nLocal, esistenti, 'no (dry)', 'dry');
        continue;
      }
      if (esistenti > 0) {
        riga(nome, 0, esistenti, 'no', 'saltato: store già popolato per il portale');
        continue;
      }
      if (!nLocal) {
        riga(nome, 0, 0, 'no', 'saltato: legacy vuoto');
        continue;
      }
      const prefixed = {};
      for (const [id, serie] of Object.entries(legacy)) prefixed[`${prefix}${id}`] = serie;
      await bulkKvImport(env, PREZZI, prefixed);
      const bak = rinominaBak(file);
      riga(nome, nLocal, 0, `sì (${bak})`, 'ok');
    } catch (err) {
      riga(nome, 0, 0, 'no', `ERRORE: ${err.message}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Main: uno store alla volta, fail parziale non ferma gli altri.
// ---------------------------------------------------------------------------
console.log(`Import registri → D1 ${D1_NAMES[env]} (${env})${dry ? ' [DRY RUN: nessuna scrittura]' : ''}`);
let falliti = 0;
for (const nome of selezionati) {
  try {
    if (nome in REGISTRI) await importaKv(nome, REGISTRI[nome]);
    else if (nome in BLOBS) await importaBlob(nome, BLOBS[nome]);
    else if (nome === PREZZI) await importaPrezzi();
  } catch (err) {
    falliti++;
    riga(nome, 0, 0, 'no', `ERRORE: ${err.message}`);
  }
}
//Conta anche gli errori per-portale già riportati nelle righe.
falliti = righe.filter((r) => r.esito.startsWith('ERRORE')).length;

// Tabella riassuntiva.
console.log('\nRiepilogo:');
const w = (s, n) => String(s).padEnd(n);
const ws = Math.max(12, ...righe.map((r) => r.store.length));
console.log(`  ${w('store', ws)}  ${w('importate', 9)}  ${w('già presenti', 12)}  ${w('rinominato', 10)}  esito`);
for (const r of righe) {
  console.log(`  ${w(r.store, ws)}  ${w(r.importate, 9)}  ${w(r.presenti, 12)}  ${w(r.rinominato.split(' ')[0], 10)}  ${r.esito}`);
}
console.log(falliti ? `\nFAIL: ${falliti} store in errore.` : '\nTutto ok.');
process.exitCode = falliti ? 1 : 0;
