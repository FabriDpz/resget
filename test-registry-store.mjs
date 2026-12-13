// ---------------------------------------------------------------------------
// Collaudo delle fondamenta D38: core/registry-store.mjs (KV + blob chunked)
// su node:sqlite con le migrazioni reali, e core/d1-api.mjs (inlineSql,
// resolveEnv, forma dbLike contro un trasporto mock).
//
//   node test-registry-store.mjs
// ---------------------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dbLike } from './core/crm-db.mjs';
import { kvStore, loadBlob, saveBlob, BLOB_CHUNK } from './core/registry-store.mjs';
import { inlineSql, paginaSelect, resolveEnv, D1_IDS, D1_NAMES } from './core/d1-api.mjs';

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

function freshDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('./migrations/0007_registry.sql', import.meta.url), 'utf8'));
  return { sqlite, db: dbLike(sqlite) };
}

console.log('KV store');
await test('load vuoto, set/flush/get round-trip', async () => {
  const { db } = freshDb();
  const s = kvStore(db, 'vision');
  await s.load();
  s.set('subito:1', { stato: { v: 'datato', conf: 0.9 } });
  s.set('idealista:2', { camere: 2 });
  if (s.pending() !== 2) throw new Error('pending atteso 2');
  await s.flush();
  if (s.pending() !== 0) throw new Error('flush non ha azzerato dirty');
  const s2 = kvStore(db, 'vision');
  const data = await s2.load();
  if (data['subito:1'].stato.v !== 'datato' || data['idealista:2'].camere !== 2) throw new Error('round-trip perso');
});

await test('flush differito: solo le chiavi mutate, upsert e delete', async () => {
  const { db, sqlite } = freshDb();
  const s = kvStore(db, 'decision');
  await s.load();
  s.set('a:1', { x: 1 });
  s.set('a:2', { x: 2 });
  await s.flush();
  const s2 = kvStore(db, 'decision');
  await s2.load();
  s2.set('a:1', { x: 9 });
  s2.delete('a:2');
  await s2.flush();
  const rows = sqlite.prepare('SELECT k, v FROM registry ORDER BY k').all();
  if (rows.length !== 1 || rows[0].k !== 'a:1' || JSON.parse(rows[0].v).x !== 9) throw new Error('upsert/delete errati: ' + JSON.stringify(rows));
});

await test('replace: chiavi assenti cancellate, identiche non riscritte', async () => {
  const { db, sqlite } = freshDb();
  const s = kvStore(db, 'residui');
  await s.load();
  s.replace({ 'a:1': { v: 1 }, 'a:2': { v: 2 } });
  await s.flush();
  const s2 = kvStore(db, 'residui');
  await s2.load();
  s2.replace({ 'a:1': { v: 1 }, 'a:3': { v: 3 } });
  if (s2.pending() !== 2) throw new Error('pending atteso 2 (delete a:2 + set a:3), got ' + s2.pending());
  await s2.flush();
  const keys = sqlite.prepare('SELECT k FROM registry ORDER BY k').all().map((r) => r.k);
  if (keys.join(',') !== 'a:1,a:3') throw new Error('replace errato: ' + keys);
});

await test('store isolati: stessa chiave in due store non collide', async () => {
  const { db } = freshDb();
  const a = kvStore(db, 'vision'); await a.load(); a.set('p:1', { from: 'vision' }); await a.flush();
  const b = kvStore(db, 'decision'); await b.load(); b.set('p:1', { from: 'decision' }); await b.flush();
  const a2 = kvStore(db, 'vision'); await a2.load();
  const b2 = kvStore(db, 'decision'); await b2.load();
  if (a2.get('p:1').from !== 'vision' || b2.get('p:1').from !== 'decision') throw new Error('collisione tra store');
});

await test('import one-shot dal legacyFile solo a store vuoto', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'reg-'));
  try {
    const legacy = path.join(dir, 'old.json');
    writeFileSync(legacy, JSON.stringify({ 'k:1': { ok: true } }));
    const { db } = freshDb();
    const s = kvStore(db, 'ai_cache', { legacyFile: legacy });
    await s.load();
    if (!s.legacyImported || s.get('k:1')?.ok !== true) throw new Error('import non avvenuto');
    // Secondo load con store popolato: nessuna reimportazione.
    const s2 = kvStore(db, 'ai_cache', { legacyFile: legacy });
    await s2.load();
    if (s2.legacyImported) throw new Error('reimport su store non vuoto');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

await test('load lancia se il DB è irraggiungibile (fail-closed)', async () => {
  const broken = { prepare() { throw new Error('network down'); } };
  const s = kvStore(broken, 'vision');
  let threw = false;
  try { await s.load(); } catch { threw = true; }
  if (!threw) throw new Error('load non ha lanciato su DB rotto');
});

await test('batch grandi: 300 chiavi flushate senza errori', async () => {
  const { db, sqlite } = freshDb();
  const s = kvStore(db, 'ai_cache');
  await s.load();
  for (let i = 0; i < 300; i++) s.set(`p:${i}`, { i, testo: 'x'.repeat(100) });
  await s.flush();
  const n = sqlite.prepare('SELECT COUNT(*) c FROM registry').get().c;
  if (n !== 300) throw new Error('attese 300 righe, got ' + n);
});

console.log('Blob chunked');
await test('blob grande round-trip (oltre BLOB_CHUNK) e chunk multipli', async () => {
  const { db, sqlite } = freshDb();
  const big = { entries: {}, pad: 'y'.repeat(BLOB_CHUNK * 2 + 1234) };
  const n = await saveBlob(db, 'ledger', big);
  if (n < 3) throw new Error('attesi ≥3 chunk, got ' + n);
  const back = await loadBlob(db, 'ledger');
  if (JSON.stringify(back) !== JSON.stringify(big)) throw new Error('round-trip blob perso');
  const rows = sqlite.prepare('SELECT COUNT(*) c FROM blobs').get().c;
  if (rows !== n) throw new Error('chunk su disco != attesi');
});

await test('blob che si accorcia: chunk in eccesso rimossi', async () => {
  const { db, sqlite } = freshDb();
  await saveBlob(db, 'ledger', { pad: 'z'.repeat(BLOB_CHUNK * 3) });
  await saveBlob(db, 'ledger', { piccolo: true });
  const rows = sqlite.prepare('SELECT COUNT(*) c FROM blobs').get().c;
  if (rows !== 1) throw new Error('chunk vecchi non rimossi: ' + rows);
  const back = await loadBlob(db, 'ledger');
  if (back.piccolo !== true) throw new Error('contenuto errato dopo accorciamento');
});

await test('loadBlob: store vuoto + legacyFile → import; nessuno dei due → null', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'reg-'));
  try {
    const legacy = path.join(dir, 'ledger.json');
    writeFileSync(legacy, JSON.stringify({ version: 1, entries: { L1: { chiavi: ['p:1'] } } }));
    const { db } = freshDb();
    const l = await loadBlob(db, 'ledger', { legacyFile: legacy });
    if (l?.version !== 1 || !l.entries.L1) throw new Error('import legacy non riuscito');
    const vuoto = await loadBlob(db, 'ledger_affitti');
    if (vuoto !== null) throw new Error('atteso null su store vuoto senza legacy');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

console.log('d1-api (parti pure)');
await test('resolveEnv: prod/dev ok, ignoto lancia', () => {
  if (resolveEnv('dev') !== 'dev' || resolveEnv('prod') !== 'prod' || resolveEnv() !== 'dev') throw new Error('resolveEnv errato');
  let threw = false;
  try { resolveEnv('staging'); } catch { threw = true; }
  if (!threw) throw new Error('ambiente ignoto accettato');
  if (!D1_IDS.prod || !D1_IDS.dev || !D1_NAMES.prod || !D1_NAMES.dev) throw new Error('mappe id/nomi incomplete');
});

await test('inlineSql: parametri tipizzati e apici raddoppiati', () => {
  const sql = inlineSql('INSERT INTO t (a,b,c,d) VALUES (?,?,?,?)', ["l'annuncio", 42, null, true]);
  if (sql !== "INSERT INTO t (a,b,c,d) VALUES ('l''annuncio',42,NULL,1)") throw new Error('inlineSql errato: ' + sql);
});

// D47: la pagina è una subquery. Senza wrapping, una SELECT che ha già il suo
// LIMIT (la guardia di sync-dev `… ORDER BY started_at DESC LIMIT 1`) finiva in
// `… LIMIT 1 LIMIT 200 OFFSET 0` → SQLITE_ERROR 7500 e sync-dev bloccato anche
// in --dry.
await test('paginaSelect: query con LIMIT proprio resta SQL valido (subquery)', () => {
  const pag0 = paginaSelect('SELECT * FROM sync_jobs ORDER BY started_at DESC LIMIT 1;', [], 200, 0);
  if (pag0 !== 'SELECT * FROM (SELECT * FROM sync_jobs ORDER BY started_at DESC LIMIT 1) LIMIT 200 OFFSET 0;') throw new Error('pagina errata: ' + pag0);
  if ((pag0.match(/LIMIT/g) || []).length !== 2) throw new Error('attesi 2 LIMIT (interno semantico + esterno di pagina)');
  const pag2 = paginaSelect('SELECT * FROM marks WHERE origine=?', ['agente'], 60, 120);
  if (!pag2.includes("WHERE origine='agente'") || !pag2.endsWith('LIMIT 60 OFFSET 120;')) throw new Error('pagina con parametri errata: ' + pag2);
});

await test('paginaSelect: eseguita da SQLite accetta anche una SELECT con LIMIT proprio', () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('./migrations/0007_registry.sql', import.meta.url), 'utf8'));
  for (let i = 0; i < 5; i++) sqlite.exec(`INSERT INTO registry (store, k, v, updated_at) VALUES ('t','k${i}','{}',${i})`);
  // La stessa forma che ha fatto fallire il sync prima del fix.
  const conLimite = paginaSelect('SELECT * FROM registry ORDER BY updated_at DESC LIMIT 2', [], 200, 0);
  const a = sqlite.prepare(conLimite).all();
  if (a.length !== 2) throw new Error('attese 2 righe, ottenute ' + a.length);
  // Controprova: senza il wrapping la stessa query era SQL invalido.
  let invalida = false;
  try { sqlite.prepare('SELECT * FROM registry ORDER BY updated_at DESC LIMIT 2 LIMIT 200 OFFSET 0').all(); } catch { invalida = true; }
  if (!invalida) throw new Error('il doppio LIMIT doveva essere rifiutato da SQLite');
  const paginata = paginaSelect('SELECT * FROM registry ORDER BY updated_at ASC', [], 2, 2);
  const b = sqlite.prepare(paginata).all();
  if (b.length !== 2 || b[0].k !== 'k2') throw new Error('paginazione errata: ' + JSON.stringify(b.map((r) => r.k)));
});

console.log(`\n${passed} test OK${process.exitCode ? ' (con FAIL)' : ''}`);