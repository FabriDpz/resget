// ---------------------------------------------------------------------------
// Collaudo di core/admin-db.mjs (cruscotto, dump, snapshot+retention e
// ripristino: elencoSnapshot / restoreDaSnapshot / restoreDaDump /
// giornoSicurezza) su node:sqlite con le migrazioni reali, via dbLike.
//
//   node test-admin-db.mjs
// ---------------------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { dbLike } from './core/crm-db.mjs';
import {
  cruscotto, dumpSql, dumpJson, snapshot, TABELLE_DATI,
  elencoSnapshot, restoreDaSnapshot, restoreDaDump,
  normalizzaSuffisso, giornoSicurezza, RESTORE_CHUNK, STORE_SYNC,
} from './core/admin-db.mjs';
import { campionaRevisione, persistiFunnel } from './core/scarti-revisione.mjs';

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

// 0012 (revisione_scarti) è necessaria perché la tabella è in TABELLE_DATI:
// snapshot()/restore iterano quell'elenco e senza la tabella il DB finto
// esploderebbe (come sul D1 vero se la migrazione non è applicata).
const MIGRAZIONI = ['0001_crm.sql', '0002_crm_note_tags.sql', '0003_marks.sql', '0004_marks_origine.sql', '0005_marks_prezzo_accettato.sql', '0006_pipeline.sql', '0007_registry.sql', '0012_revisione_scarti.sql'];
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

// ---------------------------------------------------------------------------
// Ripristino (elencoSnapshot / restoreDaSnapshot / restoreDaDump /
// giornoSicurezza). Stesso dbLike finto: nessuna chiamata alla D1 vera.
// ---------------------------------------------------------------------------

const G_X = Date.parse('2026-12-12T10:00:00Z'); // snapshot "sorgente" dei test
const SUFF_X = '_snap_20261212';
const conta = (sqlite, sql) => Number(sqlite.prepare(sql).get().c);

console.log('Ripristino');
await test('normalizzaSuffisso accetta il giorno nudo e rifiuta il resto', async () => {
  if (normalizzaSuffisso('20261213') !== '_snap_20261213') throw new Error('giorno nudo non normalizzato');
  if (normalizzaSuffisso('_snap_20261213') !== '_snap_20261213') throw new Error('suffisso già completo alterato');
  for (const cattivo of ['2026-12-13', '_snap_202613', '', null, 'x; DROP TABLE marks']) {
    let lanciato = false;
    try { normalizzaSuffisso(cattivo); } catch { lanciato = true; }
    if (!lanciato) throw new Error('suffisso accettato: ' + JSON.stringify(cattivo));
  }
});

await test('giornoSicurezza non sovrascrive mai uno snapshot esistente', async () => {
  // Oggi ospita già lo snapshot sorgente → si torna al primo giorno libero.
  const indietro = giornoSicurezza({ suffissiEsistenti: [SUFF_X], sorgente: SUFF_X, nowMs: G_X });
  if (indietro !== G_X - 86400000) throw new Error('atteso il giorno precedente, got ' + indietro);
  // Giorno libero → usato così com'è.
  const libero = Date.parse('2026-12-15T10:00:00Z');
  if (giornoSicurezza({ suffissiEsistenti: [SUFF_X], sorgente: SUFF_X, nowMs: libero }) !== libero) throw new Error('giorno libero non usato');
  // Oggi occupato da UN ALTRO snapshot (non la sorgente) → comunque non si riusa,
  // perché snapshot() fa DROP+CREATE e quello stato andrebbe perso.
  if (giornoSicurezza({ suffissiEsistenti: [SUFF_X], nowMs: G_X }) !== G_X - 86400000) throw new Error('oggi occupato riusato');
  // Tutti i giorni candidati occupati → null (il chiamante deve fermarsi).
  const saturi = [0, 1, 2, 3].map((i) => '_snap_' + new Date(G_X - i * 86400000).toISOString().slice(0, 10).replace(/-/g, ''));
  if (giornoSicurezza({ suffissiEsistenti: saturi, nowMs: G_X, tentativi: 3 }) !== null) throw new Error('atteso null con giorni saturi');
  // Suffissi spuri non bloccano la scelta.
  if (giornoSicurezza({ suffissiEsistenti: ['schifezza', SUFF_X], nowMs: Date.parse('2026-12-20T10:00:00Z') }) === null) throw new Error('suffisso spurio fatale');
});

await test('elencoSnapshot elenca suffissi, tabelle, store e righe', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  const vuoto = await elencoSnapshot(db);
  if (vuoto.suffissi.length !== 0) throw new Error('snapshot fantasma prima di snapshot()');
  await snapshot(db, 7, G_X);
  await snapshot(db, 7, Date.parse('2026-12-14T10:00:00Z'));
  const el = await elencoSnapshot(db);
  if (JSON.stringify(el.suffissi) !== JSON.stringify([SUFF_X, '_snap_20261214'])) throw new Error('suffissi: ' + JSON.stringify(el.suffissi));
  if (el.tabelle[SUFF_X].length !== TABELLE_DATI.length) throw new Error('tabelle snapshot: ' + el.tabelle[SUFF_X].join(','));
  if (!el.tabelle[SUFF_X].includes('marks') || !el.tabelle[SUFF_X].includes('pipeline')) throw new Error('nomi base errati');
  if (el.righe[SUFF_X].marks !== 1 || el.righe[SUFF_X].pipeline !== 1) throw new Error('conteggi righe errati');
  if (el.righe[SUFF_X].requests !== 0) throw new Error('tabella vuota non contata');
  // store: registry (run_reports, vision) + blobs (ledger), nel formato tipo:nome
  const store = (el.store[SUFF_X] || []).slice().sort();
  const attesi = ['blobs:ledger', 'registry:run_reports', 'registry:vision'];
  if (JSON.stringify(store) !== JSON.stringify(attesi)) throw new Error('store: ' + JSON.stringify(store));
  sqlite.close();
});

await test('restoreDaSnapshot in dry-run conta senza scrivere', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  await snapshot(db, 7, G_X);
  await db.prepare('DELETE FROM marks').bind().run();
  const piano = await restoreDaSnapshot(db, SUFF_X, { dryRun: true });
  if (piano.dryRun !== true || piano.suffisso !== SUFF_X) throw new Error('esito dry-run errato');
  if (piano.tabelle.length !== TABELLE_DATI.length) throw new Error('piano incompleto');
  if (piano.tabelle.find((t) => t.nome === 'marks').righe !== 1) throw new Error('il piano non conta le righe dello snapshot');
  if (piano.tabelle.find((t) => t.nome === 'marks').snapshot !== 'marks' + SUFF_X) throw new Error('nome copia errato');
  if (conta(sqlite, 'SELECT COUNT(*) c FROM marks') !== 0) throw new Error('dry-run ha scritto');
  sqlite.close();
});

await test('restoreDaSnapshot svuota e riversa tabelle, registry e blobs', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  await snapshot(db, 7, G_X);
  // Danno: dati vivi stravolti, copie snapshot intatte.
  await db.prepare('DELETE FROM marks').bind().run();
  await db.prepare("INSERT INTO marks (kind,k,motivo,updated_at) VALUES ('da_valutare','GARBAGE','!',9)").bind().run();
  await db.prepare('DELETE FROM pipeline').bind().run();
  await db.prepare("DELETE FROM registry WHERE store NOT LIKE '%_snap_%'").bind().run();
  await db.prepare("DELETE FROM blobs WHERE store NOT LIKE '%_snap_%'").bind().run();

  const r = await restoreDaSnapshot(db, '20261212'); // giorno nudo accettato
  if (r.dryRun !== false) throw new Error('dryRun inatteso');
  const m = sqlite.prepare('SELECT kind,k,motivo,categorie,data,origine FROM marks').all();
  if (m.length !== 1 || m[0].k !== 'p:1' || m[0].motivo !== 'caro') throw new Error('marks non ripristinata: ' + JSON.stringify(m));
  if (conta(sqlite, 'SELECT COUNT(*) c FROM pipeline') !== 1) throw new Error('pipeline non ripristinata');
  if (sqlite.prepare("SELECT k FROM pipeline").get().k !== 'p:2') throw new Error('riga pipeline errata');
  // registry: store vivo ricopiato, copia snapshot non consumata
  const v = sqlite.prepare("SELECT v FROM registry WHERE store='vision' AND k='p:1'").get();
  if (!v || JSON.parse(v.v).x !== 1) throw new Error('registry vivo non ripristinato');
  if (conta(sqlite, "SELECT COUNT(*) c FROM registry WHERE store='vision" + SUFF_X + "'") !== 1) throw new Error('copia snapshot consumata');
  // blobs: `ledger` vive in BLOB_SYNC, non in STORE_SYNC
  const b = sqlite.prepare("SELECT v FROM blobs WHERE store='ledger' AND seq=0").get();
  if (!b || JSON.parse(b.v).version !== 1) throw new Error('blobs non ripristinato (BLOB_SYNC non iterato?)');
  if (!r.store.some((s) => s.tipo === 'blobs' && s.nome === 'ledger' && s.righe === 1)) throw new Error('consuntivo blobs assente');
  if (!r.store.some((s) => s.tipo === 'registry' && s.nome === 'vision')) throw new Error('consuntivo registry assente');
  // Store mai popolati: segnalati, non fatali
  if (!Array.isArray(r.mancanti) || !r.mancanti.includes('registry:decision' + SUFF_X)) throw new Error('mancanti non segnalati');
  sqlite.close();
});

await test('restoreDaSnapshot: filtro tabelle e snapshot inesistente', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  await snapshot(db, 7, G_X);
  await db.prepare('DELETE FROM marks').bind().run();
  await db.prepare('DELETE FROM pipeline').bind().run();
  const parziale = await restoreDaSnapshot(db, SUFF_X, { tabelle: ['marks'] });
  if (parziale.tabelle.length !== 1 || parziale.tabelle[0].nome !== 'marks') throw new Error('filtro tabelle ignorato');
  if (conta(sqlite, 'SELECT COUNT(*) c FROM marks') !== 1) throw new Error('marks non ripristinata');
  if (conta(sqlite, 'SELECT COUNT(*) c FROM pipeline') !== 0) throw new Error('tabella esclusa toccata');
  // Snapshot inesistente: nessuna scrittura, tutto finisce tra i mancanti.
  const fantasma = await restoreDaSnapshot(db, '_snap_19990101');
  if (fantasma.tabelle.length !== 0) throw new Error('snapshot inesistente ha scritto');
  if (fantasma.mancanti.length === 0) throw new Error('snapshot inesistente non segnalato');
  if (conta(sqlite, 'SELECT COUNT(*) c FROM marks') !== 1) throw new Error('effetto collaterale su snapshot inesistente');
  // Nome tabella non sicuro → rifiutato dal guard, mai interpolato.
  let lanciato = false;
  try { await restoreDaSnapshot(db, SUFF_X, { tabelle: ['marks; DROP TABLE marks'] }); } catch { lanciato = true; }
  if (!lanciato) throw new Error('nome tabella non validato');
  if (conta(sqlite, 'SELECT COUNT(*) c FROM marks') !== 1) throw new Error('SQL injection passata');
  sqlite.close();
});

await test('restoreDaDump riversa tabelle e store con chunk per righe e byte', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  const riga = { kind: 'scarto', k: 'x', motivo: 'm', categorie: '[]', data: '2026-12-10', url: 'u', titolo: 't', origine: 'manuale', prezzo: null, updated_at: 1 };
  const dumpMarks = (n, extra = {}) => ({
    generatoIl: '2026-12-12T10:00:00.000Z',
    tabelle: { marks: Array.from({ length: n }, (_, i) => ({ ...riga, ...extra, k: 'x' + i })) },
  });
  if (RESTORE_CHUNK !== 50) throw new Error('RESTORE_CHUNK cambiato: ' + RESTORE_CHUNK);
  if ((await restoreDaDump(db, dumpMarks(1))).tabelle[0].batch !== 2) throw new Error('1 riga: attesi 2 batch (DELETE+chunk)');
  const e103 = await restoreDaDump(db, dumpMarks(103));
  if (e103.tabelle[0].batch !== 4) throw new Error('103 righe: attesi 4 batch, got ' + e103.tabelle[0].batch);
  if (conta(sqlite, 'SELECT COUNT(*) c FROM marks') !== 103) throw new Error('righe non inserite');
  if (e103.tabelle[0].righe !== 103 || e103.tabelle[0].colonne !== Object.keys(riga).length) throw new Error('consuntivo errato');
  // Righe pesanti: il limite di byte spezza ben prima delle 50 righe.
  const eGrasso = await restoreDaDump(db, dumpMarks(5, { motivo: 'z'.repeat(30 * 1024) }));
  if (eGrasso.tabelle[0].batch < 3) throw new Error('chunk per byte non applicato: ' + eGrasso.tabelle[0].batch);
  if (conta(sqlite, 'SELECT COUNT(*) c FROM marks') !== 5) throw new Error('righe pesanti perse');
  if (sqlite.prepare("SELECT length(motivo) c FROM marks WHERE k='x0'").get().c !== 30 * 1024) throw new Error('valore pesante troncato');
  sqlite.close();
});

await test('restoreDaDump: tabella vuota nel dump, dry-run e dump non validi', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  // Vuota nel dump → la tabella viva viene svuotata (è lo stato del dump).
  const eVuota = await restoreDaDump(db, { generatoIl: 1, tabelle: { pipeline: [] } });
  const v = eVuota.tabelle.find((t) => t.nome === 'pipeline');
  if (v.righe !== 0 || v.colonne !== 0 || v.batch !== 1) throw new Error('consuntivo tabella vuota: ' + JSON.stringify(v));
  if (conta(sqlite, 'SELECT COUNT(*) c FROM pipeline') !== 0) throw new Error('tabella vuota nel dump non applicata');
  if (conta(sqlite, 'SELECT COUNT(*) c FROM marks') !== 1) throw new Error('tabella fuori dal dump toccata');
  // dry-run: conta e basta
  await db.prepare('DELETE FROM marks').bind().run();
  const piano = await restoreDaDump(db, { generatoIl: 1, tabelle: { marks: [] } }, { dryRun: true });
  if (piano.dryRun !== true || piano.tabelle[0].batch !== 0) throw new Error('dry-run errato');
  if (conta(sqlite, 'SELECT COUNT(*) c FROM marks') !== 0) throw new Error('dry-run ha scritto');
  // Tabelle non presenti nel DB o *_snap_* → saltate, mai create né interpolate
  const saltate = await restoreDaDump(db, { generatoIl: 1, tabelle: { inesistente: [], marks_snap_20261212: [], 'ma rks': [{ kind: 'x' }] } });
  if (saltate.saltate.length !== 3) throw new Error('saltate: ' + JSON.stringify(saltate.saltate));
  if (conta(sqlite, "SELECT COUNT(*) c FROM sqlite_master WHERE name='inesistente'") !== 0) throw new Error('tabella inventata creata');
  // Dump malformati → rifiutati senza scrivere
  for (const cattivo of [null, undefined, 42, {}, { tabelle: 5 }]) {
    let lanciato = false;
    try { await restoreDaDump(db, cattivo); } catch { lanciato = true; }
    if (!lanciato) throw new Error('dump accettato: ' + JSON.stringify(cattivo));
  }
  // Nome di COLONNA non sicuro su tabella esistente: il guard scatta PRIMA del
  // DELETE, quindi la tabella viva resta intatta.
  let lancioNome = false;
  try { await restoreDaDump(db, { tabelle: { marks: [{ 'kind; DROP TABLE marks': 'x' }] } }); } catch { lancioNome = true; }
  if (!lancioNome) throw new Error('nome colonna non validato');
  if (conta(sqlite, "SELECT COUNT(*) c FROM sqlite_master WHERE name='marks'") !== 1) throw new Error('SQL injection sulle colonne passata');
  sqlite.close();
});

await test('restoreDaDump NON distrugge lo snapshot di sicurezza', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  // Dump "ultimo noto", generato PRIMA che esista qualsiasi snapshot: è il caso
  // reale in cui la CLI fa lo snapshot di sicurezza e poi ripristina il dump.
  const dump = await dumpJson(db);
  await snapshot(db, 7, G_X);
  if (conta(sqlite, "SELECT COUNT(*) c FROM registry WHERE store LIKE '%_snap_%'") !== 2) throw new Error('setup: copie registry assenti');
  const r = await restoreDaDump(db, dump);
  // Le copie snapshot devono sopravvivere al ripristino (DELETE solo righe vive).
  if (conta(sqlite, "SELECT COUNT(*) c FROM registry WHERE store LIKE '%_snap_%'") !== 2) throw new Error('snapshot di sicurezza cancellato dal restore');
  if (conta(sqlite, "SELECT COUNT(*) c FROM blobs WHERE store LIKE '%_snap_%'") !== 1) throw new Error('copia blobs cancellata dal restore');
  if (conta(sqlite, "SELECT COUNT(*) c FROM sqlite_master WHERE name LIKE '%_snap_20261212'") !== TABELLE_DATI.length) throw new Error('tabelle snapshot perse');
  // Lo stato vivo è invece ripristinato
  if (conta(sqlite, "SELECT COUNT(*) c FROM registry WHERE store='vision'") !== 1) throw new Error('registry vivo non ripristinato');
  if (conta(sqlite, "SELECT COUNT(*) c FROM blobs WHERE store='ledger'") !== 1) throw new Error('blobs vivo non ripristinato');
  // Un dump precedente a ogni snapshot non contiene righe suffissate.
  const reg = r.tabelle.find((t) => t.nome === 'registry');
  if (reg.saltateRighe !== 0 || reg.righe !== 2) throw new Error('consuntivo registry: ' + JSON.stringify(reg));
  sqlite.close();
});

await test('restoreDaDump ignora le righe di store suffissato presenti nel dump', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  await snapshot(db, 7, G_X);
  // Dump generato DOPO lo snapshot: dumpJson esclude le tabelle *_snap_* ma
  // riporta le righe degli store suffissati dentro registry/blobs.
  const dump = await dumpJson(db);
  if (dump.tabelle.registry.length !== 4) throw new Error('setup: attese 4 righe registry nel dump, got ' + dump.tabelle.registry.length);
  // Danno: stato vivo azzerato, copie intatte
  await db.prepare("DELETE FROM registry WHERE store NOT LIKE '%_snap_%'").bind().run();
  await db.prepare("DELETE FROM blobs WHERE store NOT LIKE '%_snap_%'").bind().run();
  const r = await restoreDaDump(db, dump);
  const reg = r.tabelle.find((t) => t.nome === 'registry');
  if (reg.righe !== 2) throw new Error('righe vive attese 2, got ' + reg.righe);
  if (reg.saltateRighe !== 2) throw new Error('righe suffissate non filtrate: ' + JSON.stringify(reg));
  // Nessuna riga suffissata duplicata (sarebbe violazione di PK)
  if (conta(sqlite, 'SELECT COUNT(*) c FROM registry') !== 4) throw new Error('righe registry: ' + conta(sqlite, 'SELECT COUNT(*) c FROM registry'));
  if (conta(sqlite, "SELECT COUNT(*) c FROM registry WHERE store='vision'") !== 1) throw new Error('registry vivo non ripristinato');
  const blo = r.tabelle.find((t) => t.nome === 'blobs');
  if (blo.righe !== 1 || blo.saltateRighe !== 1) throw new Error('consuntivo blobs: ' + JSON.stringify(blo));
  if (conta(sqlite, "SELECT COUNT(*) c FROM blobs WHERE store='ledger'") !== 1) throw new Error('blobs vivo non ripristinato');
  sqlite.close();
});

await test('ciclo completo: snapshot → danno → restore riporta lo stato identico', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  await db.prepare("UPDATE marks SET motivo='perché sì — UTF-8' WHERE k='p:1'").bind().run();
  const prima = await dumpJson(db);
  await snapshot(db, 7, G_X);
  // Danno totale sui soli dati vivi
  for (const t of TABELLE_DATI) await db.prepare(`DELETE FROM ${t}`).bind().run();
  await db.prepare("DELETE FROM registry WHERE store NOT LIKE '%_snap_%'").bind().run();
  await db.prepare("DELETE FROM blobs WHERE store NOT LIKE '%_snap_%'").bind().run();
  if (conta(sqlite, 'SELECT COUNT(*) c FROM marks') !== 0) throw new Error('setup danno fallito');

  await restoreDaSnapshot(db, SUFF_X);
  const dopo = await dumpJson(db);
  for (const t of TABELLE_DATI) {
    if (JSON.stringify(ordina(dopo.tabelle[t])) !== JSON.stringify(ordina(prima.tabelle[t]))) throw new Error('tabella non coincidente: ' + t);
  }
  // UTF-8 preservato (motivo con accento e em-dash)
  if (sqlite.prepare("SELECT motivo FROM marks WHERE k='p:1'").get().motivo !== 'perché sì — UTF-8') throw new Error('UTF-8 corrotto');
  // Idempotenza: un secondo restore dallo stesso snapshot non duplica nulla
  await restoreDaSnapshot(db, SUFF_X);
  if (conta(sqlite, 'SELECT COUNT(*) c FROM marks') !== 1) throw new Error('restore non idempotente');
  sqlite.close();
});

// ── D56: coda di revisione e funnel nel cruscotto ────────────────────────────
console.log('Cruscotto: revisione e funnel');

await test('cruscotto espone revisione/funnel/funnelPersistito senza toccare le chiavi storiche', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  const c = await cruscotto(db);
  for (const k of ['runs', 'counts', 'marksPerKind', 'pipelinePerFase']) {
    if (!(k in c)) throw new Error('chiave storica persa: ' + k);
  }
  if (c.runs.length !== 1 || c.counts.marks !== 1 || c.counts.pipeline !== 1) throw new Error('blocchi storici alterati');
  // Funnel sul seed: p:1 scartato, p:2 in pipeline già visitato.
  if (c.funnel.visti !== 2) throw new Error('visti: ' + c.funnel.visti);
  if (c.funnel.scartati !== 1 || c.funnel.selezionati !== 1) throw new Error('scartati/selezionati errati');
  if (c.funnel.contattati !== 1 || c.funnel.visitati !== 1) throw new Error('fasi avanzate errate');
  if (c.funnel.offerta !== 0 || c.funnel.chiusi !== 0 || c.funnel.vinti !== 0 || c.funnel.rientrati !== 0) throw new Error('code del funnel non a zero');
  if (c.funnel.tassi.scartoPct !== 50 || c.funnel.tassi.chiusuraPct !== null) throw new Error('tassi: ' + JSON.stringify(c.funnel.tassi));
  if (c.revisione.totale !== 0 || c.revisione.daVerificare !== 0) throw new Error('coda non vuota');
  if (c.funnelPersistito.ultimo !== null || c.funnelPersistito.totale !== 0) throw new Error('funnel persistito atteso vuoto: ' + JSON.stringify(c.funnelPersistito));
  sqlite.close();
});

await test('cruscotto rilegge il funnel persistito e la coda campionata', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  await campionaRevisione(db, {
    scarti: { 'p:3': { motivo: 'piano terra', data: '2026-12-10' }, 'p:4': { motivo: 'fuori zona', data: '2026-12-10' } },
    n: 2, stamp: 'run-2026-12-12', nowMs: Date.parse('2026-12-12T10:00:00Z'), rnd: () => 0.5,
  });
  await persistiFunnel(db, await cruscotto(db).then((c) => c.funnel), 'run-2026-12-12');
  const c = await cruscotto(db);
  if (c.revisione.totale !== 2 || c.revisione.daVerificare !== 2) throw new Error('coda: ' + JSON.stringify(c.revisione));
  if (c.funnel.visti !== 4) throw new Error('visti con la coda: ' + c.funnel.visti);
  if (!c.funnelPersistito || !c.funnelPersistito.ultimo) throw new Error('funnel persistito non riletto');
  if (c.funnelPersistito.ultimo.stamp !== 'run-2026-12-12') throw new Error('stamp: ' + c.funnelPersistito.ultimo.stamp);
  if (c.funnelPersistito.ultimo.visti !== 4) throw new Error('valore salvato errato');
  if (c.funnelPersistito.totale !== 1) throw new Error('storico: ' + c.funnelPersistito.totale);
  sqlite.close();
});

await test('TABELLE_DATI include revisione_scarti e STORE_SYNC include funnel', async () => {
  if (!TABELLE_DATI.includes('revisione_scarti')) throw new Error('revisione_scarti fuori da TABELLE_DATI');
  if (!STORE_SYNC.includes('funnel')) throw new Error('funnel fuori da STORE_SYNC');
  if (!STORE_SYNC.includes('run_reports') || !STORE_SYNC.includes('settings')) throw new Error('store storici persi');
});

await test('snapshot/restore coprono la coda di revisione e lo store funnel', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  await campionaRevisione(db, { scarti: { 'p:3': { motivo: 'piano terra', data: '2026-12-10' } }, n: 1, stamp: 'run-2026-12-12', nowMs: G_X, rnd: () => 0.5 });
  await persistiFunnel(db, (await cruscotto(db)).funnel, 'run-2026-12-12', G_X);
  await snapshot(db, 7, G_X);
  if (conta(sqlite, 'SELECT COUNT(*) c FROM revisione_scarti' + SUFF_X) !== 1) throw new Error('coda non copiata nello snapshot');
  if (conta(sqlite, "SELECT COUNT(*) c FROM registry WHERE store='funnel" + SUFF_X + "'") !== 2) throw new Error('store funnel non copiato (ultimo + stamp)');
  // Danno sui soli dati vivi
  await db.prepare('DELETE FROM revisione_scarti').bind().run();
  await db.prepare("DELETE FROM registry WHERE store='funnel'").bind().run();
  await restoreDaSnapshot(db, SUFF_X);
  if (conta(sqlite, 'SELECT COUNT(*) c FROM revisione_scarti') !== 1) throw new Error('coda non ripristinata');
  if (sqlite.prepare("SELECT stato, esito, stamp FROM revisione_scarti WHERE chiave='p:3'").get().stato !== 'da_verificare') throw new Error('riga ripristinata male');
  const c = await cruscotto(db);
  if (c.revisione.totale !== 1) throw new Error('cruscotto non vede la coda ripristinata');
  if (!c.funnelPersistito.ultimo || c.funnelPersistito.ultimo.stamp !== 'run-2026-12-12') throw new Error('funnel persistito non ripristinato');
  sqlite.close();
});

await test('dumpSql/dumpJson includono revisione_scarti e il dump resta rieseguibile', async () => {
  const { db, sqlite } = freshDb();
  await seed(db);
  await campionaRevisione(db, { scarti: { 'p:3': { motivo: "l'escluso", data: '2026-12-10' } }, n: 1, stamp: 'run-2026-12-12', nowMs: G_X, rnd: () => 0.5 });
  const j = await dumpJson(db);
  if (j.tabelle.revisione_scarti.length !== 1) throw new Error('dumpJson: righe coda errate');
  const sql = await dumpSql(db);
  if (!sql.includes('CREATE TABLE revisione_scarti')) throw new Error('dumpSql: schema della coda assente');
  if (!sql.includes("'l''escluso'")) throw new Error("dumpSql: apice non escaped nella coda");
  const sqlite2 = new DatabaseSync(':memory:');
  sqlite2.exec(sql);
  if (sqlite2.prepare('SELECT COUNT(*) c FROM revisione_scarti').get().c !== 1) throw new Error('dump non rieseguibile per la coda');
  sqlite2.close();
  sqlite.close();
});

// Confronto insensibile all'ordine delle righe (il dump non lo garantisce).
function ordina(righe) {
  return (righe || []).map((r) => JSON.stringify(Object.keys(r).sort().map((k) => [k, r[k]]))).sort();
}

console.log(`\n${passed} test OK${process.exitCode ? ' (con FAIL)' : ''}`);