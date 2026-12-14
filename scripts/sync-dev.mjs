// ---------------------------------------------------------------------------
// «Aggiorna dev da prod» (D38, scelta PO): copia i dati di produzione sul D1
// di sviluppo, direzione UNICA prod→dev. Gira sulla macchina locale (il
// Worker non ha accesso all'altro database); la UI Admin mostra il progresso
// leggendo sync_jobs su dev.
//
//   node scripts/sync-dev.mjs            → sync completo (conferma richiesta)
//   node scripts/sync-dev.mjs --yes      → senza prompt (avvio da UI/script)
//   node scripts/sync-dev.mjs --dry      → conteggi, nessuna scrittura
//   node scripts/sync-dev.mjs --only marks,pipeline
//
// Prudenza: snapshot automatico di dev PRIMA di copiare (core/admin-db.mjs).
// Copia le tabelle operative e gli store umani settings/filters_learned.
// Registri macchina e ledger di sviluppo restano intatti.
// Lo stato del job vive su dev: running → done/error, tabella corrente,
// contatori. Un secondo avvio mentre un job è running viene rifiutato.
// ---------------------------------------------------------------------------

import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { d1Client } from '../core/d1-api.mjs';
import { TABELLE_DATI, snapshot } from '../core/admin-db.mjs';

// I registri macchina e i ledger nascono su dev: non sono repliche di prod.
export const PROD_TO_DEV_STORES = ['settings', 'filters_learned'];
export function pianoSync(only = null) {
  const allowed = [...TABELLE_DATI, ...PROD_TO_DEV_STORES];
  for (const name of only || []) {
    if (!allowed.includes(name)) throw new Error('Sync prod -> dev non ammesso per ' + name + ': i registri macchina e i ledger restano su dev.');
  }
  return {
    tabelle: TABELLE_DATI.filter((n) => !only || only.includes(n)),
    stores: PROD_TO_DEV_STORES.filter((n) => !only || only.includes(n)),
  };
}

const argv = process.argv.slice(2);
const dry = argv.includes('--dry');
const yes = argv.includes('--yes');
const onlyIdx = argv.indexOf('--only');
const only = onlyIdx >= 0 && argv[onlyIdx + 1] ? argv[onlyIdx + 1].split(',') : null;

const prod = d1Client('prod');
const dev = d1Client('dev');
const now = () => Date.now();
const jobId = `sync-${now()}`;

const rows = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];

async function setJob(patch) {
  const cur = (await rows(dev, 'SELECT * FROM sync_jobs WHERE id = ?', jobId))[0] || {};
  const j = { id: jobId, stato: 'running', tabella: '', fatte: 0, totali: 0, righe: 0, errore: '', started_at: cur.started_at || now(), ...cur, ...patch, updated_at: now() };
  await dev.prepare(
    `INSERT INTO sync_jobs (id, stato, tabella, fatte, totali, righe, errore, started_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET stato = excluded.stato, tabella = excluded.tabella,
       fatte = excluded.fatte, totali = excluded.totali, righe = excluded.righe,
       errore = excluded.errore, updated_at = excluded.updated_at`
  ).bind(j.id, j.stato, j.tabella, j.fatte, j.totali, j.righe, j.errore, j.started_at, j.updated_at).run();
  return j;
}

// Copia una tabella: schema garantito dalle migrazioni (stesse su entrambi),
// DELETE + INSERT a chunk di 20 righe (limite statement D1 ~100 KB misurato).
async function copiaTabella(nome) {
  const src = await rows(prod, `SELECT * FROM ${nome}`);
  await dev.prepare(`DELETE FROM ${nome}`).bind().run();
  for (let i = 0; i < src.length; i += 20) {
    const chunk = src.slice(i, i + 20);
    const stmts = chunk.map((r) => {
      const cols = Object.keys(r);
      const ph = cols.map(() => '?').join(', ');
      return dev.prepare(`INSERT INTO ${nome} (${cols.join(', ')}) VALUES (${ph})`).bind(...cols.map((c) => r[c]));
    });
    await dev.batch(stmts);
  }
  return src.length;
}

export async function copiaStore(prod, dev, store) {
  if (!PROD_TO_DEV_STORES.includes(store)) throw new Error('Store ' + store + ' gestito su dev: copia da prod vietata.');
  const src = await rows(prod, 'SELECT k, v, updated_at FROM registry WHERE store = ?', store);
  await dev.prepare('DELETE FROM registry WHERE store = ?').bind(store).run();
  for (let i = 0; i < src.length; i += 10) {
    const stmts = src.slice(i, i + 10).map((r) =>
      dev.prepare('INSERT INTO registry (store, k, v, updated_at) VALUES (?, ?, ?, ?)').bind(store, r.k, r.v, r.updated_at));
    await dev.batch(stmts);
  }
  return src.length;
}

async function main() {
  const { tabelle, stores } = pianoSync(only);
  // Guardia: un solo job running alla volta (ultimo per started_at).
  const ultimo = (await rows(dev, 'SELECT * FROM sync_jobs ORDER BY started_at DESC LIMIT 1'))[0];
  if (ultimo?.stato === 'running' && now() - Number(ultimo.updated_at) < 15 * 60000) {
    console.error(`❌ Sync già in corso (${ultimo.id}, tabella ${ultimo.tabella}). Attendi o verifica.`);
    process.exit(1);
  }

  const passi = [
    ...tabelle.map((n) => ({ tipo: 'tabella', n, fn: () => copiaTabella(n) })),
    ...stores.map((n) => ({ tipo: 'store', n, fn: () => copiaStore(prod, dev, n) })),
  ];

  console.log(`Sync prod → dev: ${tabelle.length} tabelle, ${stores.length} store umani (registri macchina e ledger preservati)${dry ? ' [DRY RUN]' : ''}`);
  if (dry) {
    for (const p of passi) {
      const src = p.tipo === 'tabella' ? await rows(prod, `SELECT COUNT(*) AS n FROM ${p.n}`)
        : await rows(prod, 'SELECT COUNT(*) AS n FROM registry WHERE store = ?', p.n);
      console.log(`  ${p.tipo} ${p.n}: ${src[0]?.n ?? 0} righe`);
    }
    return;
  }
  if (!yes) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ans = await new Promise((r) => rl.question('Il dev verrà SOVRASCRITTO (snapshot automatico prima). Confermi? [s/N] ', r));
    rl.close();
    if (!/^s/i.test(ans.trim())) { console.log('Annullato.'); return; }
  }

  console.log('Snapshot di dev prima della copia…');
  const snap = await snapshot(dev, 7);
  console.log(`  snapshot ${snap.suffisso} (${snap.tabelle.length} oggetti, ${snap.rimossi.length} vecchi rimossi)`);

  let job = await setJob({ totali: passi.length });
  let righeTot = 0;
  try {
    for (const p of passi) {
      job = await setJob({ tabella: `${p.tipo}:${p.n}` });
      const n = await p.fn();
      righeTot += n;
      job = await setJob({ fatte: job.fatte + 1, righe: righeTot });
      console.log(`  ✓ ${p.tipo} ${p.n}: ${n} righe`);
    }
    await setJob({ stato: 'done', tabella: '', righe: righeTot });
    console.log(`\n✔ Sync completato: ${righeTot} righe copiate su dev (job ${jobId}).`);
  } catch (err) {
    await setJob({ stato: 'error', errore: String(err.message || err).slice(0, 500) });
    console.error(`\n❌ Sync fallito su ${job.tabella}: ${err.message}`);
    console.error(`Il dev è parziale: ripristina dallo snapshot ${snap.suffisso} o rilancia il sync.`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err.message); process.exitCode = 1; });
}
