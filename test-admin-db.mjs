// ---------------------------------------------------------------------------
// Collaudo di core/admin-db.mjs (cruscotto, dump, snapshot+retention) su
// node:sqlite con le migrazioni reali, via dbLike.
//
//   node test-admin-db.mjs
// ---------------------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { dbLike } from './core/crm-db.mjs';
import { cruscotto, dumpSql, dumpJson, snapshot, TABELLE_DATI } from './core/admin-db.mjs';

let passed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    console.error(`  FAIL ${name}\n       ${err.message}`);
    process.exitCode = 1;
  }
};

const MIGRAZIONI = ['0001_crm.sql', '0002_crm_note_tags.sql', '0003_marks.sql', '0004_marks_origine.sql', '0005_marks_prezzo_accettato.sql', '0006_pipeline.sql', '0007_registry.sql'];
function freshDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of MIGRAZIONI) sqlite.exec(readFileSync(new URL(`./migrations/${f}`, import.meta.url), 'utf8'));
  return { sqlite, db: dbLike(sqlite) };
}

async function seed(db) {
  await db.prepare("INSERT INTO marks (kind, k, motivo, categorie, data, url, titolo, origine, updated_at) VALUES ('scarto','p:1','caro','[\"prezzo\"]','2026-12-10','','','manuale',1)").bind().run();
  await db.prepare("INSERT INTO pipeline (k, fase, data, note, storico, url, titolo, updated_at) VALUES ('p:2','visitato','2026-12-11','vista','[]','','',2)").bind().run();
  await db.prepare("INSERT INTO registry (store, k, v, updated_at) VALUES ('run_reports','run-2026-12-12','{\"runAt\":\"2026-12-12T10:00:00Z\",\"portals\":[]}',3)").bind().run();
  await db.prepare("INSERT INTO registry (store, k, v, updated_at) VALUES ('vision','p:1','{\"x\":1}',4)").bind().run();
  await db.prepare("INSERT INTO blobs (store, seq, v, updated_at) VALUES ('ledger',0,'{\"version\":1}',5)").bind().run();
}

console.log('Cruscotto');
await test('run_reports letti + conteggi marks/pipeline per kind e fase', async () => {
  const { db } = freshDb();
  await seed(db);
  const c = await cruscotto(db);
  if (c.runs.length !== 1 || c.runs[0].id !== 'run-2026-12-12') throw new Error('run persi');
  if (c.counts.marks !== 1 || c.counts.pipeline !== 1) throw new Error('conteggi errati');
  if (c.marksPerKind[0].kind !== 'scarto' || c.pipelinePerFase[0].fase !== 'visitato') throw new Error('group-by errati');
});

console.log('Dump');
await test('dumpSql: schema + INSERT, apici escaped, ripristinabile', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  await db.prepare("INSERT INTO marks (kind, k, motivo, categorie, data, url, titolo, origine, updated_at) VALUES ('scarto','p:9','l''annuncio','[]','2026-12-10','','','manuale',1)").bind().run();
  const sql = await dumpSql(db);
  if (!sql.includes('CREATE TABLE marks') || !sql.includes("'l''annuncio'")) throw new Error('dump incompleto o apici non escaped');
  // Ripristino su DB vergine: il dump deve rieseguire senza errori.
  const sqlite2 = new DatabaseSync(':memory:');
  sqlite2.exec(sql);
  const n = sqlite2.prepare("SELECT COUNT(*) c FROM marks").get().c;
  if (n !== 2) throw new Error('ripristino: attese 2 righe marks, got ' + n);
  const v = sqlite2.prepare("SELECT v FROM registry WHERE store='vision'").get().v;
  if (JSON.parse(v).x !== 1) throw new Error('registry non ripristinato');
});
await test('dumpJson: tutte le tabelle dati presenti', async () => {
  const { db } = freshDb();
  await seed(db);
  const j = await dumpJson(db);
  for (const t of TABELLE_DATI) if (!(t in j.tabelle)) throw new Error('tabella assente: ' + t);
  if (j.tabelle.marks.length !== 1 || j.tabelle.registry.length !== 2) throw new Error('righe errate');
});

console.log('Snapshot e retention');
await test('snapshot copia tabelle e store; esclusi gli snapshot dagli snapshot', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  const r1 = await snapshot(db, 7, Date.parse('2026-12-12T10:00:00Z'));
  if (!r1.suffisso.endsWith('_snap_20261212')) throw new Error('suffisso errato: ' + r1.suffisso);
  const n = sqlite.prepare("SELECT COUNT(*) c FROM marks_snap_20261212").get().c;
  if (n !== 1) throw new Error('marks non copiate');
  const snapStores = sqlite.prepare("SELECT COUNT(*) c FROM registry WHERE store LIKE '%_snap_%'").get().c;
  if (snapStores !== 2) throw new Error('store snapshot attesi 2 (run_reports+vision), got ' + snapStores);
  // Secondo snapshot nello stesso giorno: replace, non accumulo.
  await snapshot(db, 7, Date.parse('2026-12-12T18:00:00Z'));
  const tabs = sqlite.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name LIKE 'marks_snap_%'").get().c;
  if (tabs !== 1) throw new Error('snapshot同日 duplicato');
  // Gli snapshot NON devono finire negli snapshot successivi.
  const snapNidificati = sqlite.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name LIKE '%_snap_%_snap_%'").get().c;
  if (snapNidificati !== 0) throw new Error('snapshot nidificati');
});
await test('retention: snapshot più vecchi di N giorni rimossi', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  await snapshot(db, 7, Date.parse('2026-12-01T10:00:00Z')); // vecchio
  await snapshot(db, 7, Date.parse('2026-12-12T10:00:00Z')); // recente → rimuove il vecchio
  const vecchi = sqlite.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name LIKE '%_snap_20261201'").get().c;
  if (vecchi !== 0) throw new Error('snapshot vecchio non rimosso');
  const storeVecchi = sqlite.prepare("SELECT COUNT(*) c FROM registry WHERE store LIKE '%_snap_20261201'").get().c;
  if (storeVecchi !== 0) throw new Error('store snapshot vecchio non rimosso');
  const recenti = sqlite.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name LIKE '%_snap_20261212'").get().c;
  if (recenti !== TABELLE_DATI.length) throw new Error('snapshot recente perso');
});
await test('dump esclude le tabelle snapshot', async () => {
  const { db } = freshDb();
  await seed(db);
  await snapshot(db, 7);
  const j = await dumpJson(db);
  if (Object.keys(j.tabelle).some((t) => t.includes('_snap_'))) throw new Error('snapshot nel dump');
});

console.log(`\n${passed} test OK${process.exitCode ? ' (con FAIL)' : ''}`);