// Test dello store JSON cross-processo (core/json-store.mjs, E2/E7/E9)
// e del layer cache Nominatim (core/nominatim.mjs, E6 — solo cache, fetch mockato
// via contatore: nessuna richiesta di rete).
// Uso: node test-json-store.mjs

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { updateJson, readJson, writeJsonAtomic, withFileLock, withFileLockAsync } from './core/json-store.mjs';
import { normalizeQuery, cacheGet, cacheSet, NOMINATIM_CACHE_FILE } from './core/nominatim.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-jsonstore-'));
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`✅ ${name}`); };
const okAsync = async (name, fn) => { await fn(); n++; console.log(`✅ ${name}`); };

// --- updateJson: merge e default ---

ok('file assente → mutator parte dal default', () => {
  const f = path.join(dir, 'vuoto.json');
  const out = updateJson(f, (d) => { d.count = 1; return d; }, { default: { count: 0 } });
  assert.equal(out.count, 1);
  assert.deepEqual(readJson(f), { count: 1 });
});

ok('mutator che modifica in place (senza return) viene persistito', () => {
  const f = path.join(dir, 'inplace.json');
  updateJson(f, (d) => { d.a = 1; }, { default: {} });
  assert.deepEqual(readJson(f), { a: 1 });
});

ok('merge concorrente simulato: due updateJson sequenziali incrementano senza perdere', () => {
  const f = path.join(dir, 'contatore.json');
  // "Processo A" e "Processo B" precaricano lo stesso snapshot (0): il mutator
  // deve lavorare sull'oggetto FRESCO riletto dentro il lock, non sullo snapshot.
  const snapshotA = readJson(f, { n: 0 });
  const snapshotB = readJson(f, { n: 0 });
  assert.equal(snapshotA.n, snapshotB.n); // entrambi vedono 0
  updateJson(f, (fresh) => { fresh.n += 1; }, { default: { n: 0 } });
  updateJson(f, (fresh) => { fresh.n += 1; }, { default: { n: 0 } });
  assert.equal(readJson(f).n, 2); // non 1: nessuna scrittura persa
});

ok('merge per chiave: scritture di "altri processi" sul disco sopravvivono', () => {
  const f = path.join(dir, 'cache-merge.json');
  const mine = { 'a|1': { esito: 'vivo' } };
  updateJson(f, (disk) => ({ ...disk, ...mine }), { default: {} });
  // Un altro processo scrive una chiave diversa nel frattempo.
  updateJson(f, (disk) => { disk['b|2'] = { esito: 'morto' }; return disk; }, { default: {} });
  // Il mio secondo save fa merge, non sovrascrittura totale.
  mine['c|3'] = { esito: 'vivo' };
  updateJson(f, (disk) => ({ ...disk, ...mine }), { default: {} });
  const out = readJson(f);
  assert.deepEqual(Object.keys(out).sort(), ['a|1', 'b|2', 'c|3']);
});

ok('file corrotto → riparte dal default senza crash', () => {
  const f = path.join(dir, 'corrotto.json');
  fs.writeFileSync(f, '{ json a metà…');
  const out = updateJson(f, (d) => { d.ok = true; return d; }, { default: {} });
  assert.equal(out.ok, true);
});

// --- lock ---

ok('lock rilasciato dopo updateJson (nessun .lock residuo)', () => {
  const f = path.join(dir, 'contatore.json');
  assert.equal(fs.existsSync(`${f}.lock`), false);
});

ok('lock rilasciato anche se il mutator lancia (finally)', () => {
  const f = path.join(dir, 'boom.json');
  assert.throws(() => updateJson(f, () => { throw new Error('boom'); }), /boom/);
  assert.equal(fs.existsSync(`${f}.lock`), false);
});

ok('takeover stale lock: lock più vecchio di staleMs viene rilevato', () => {
  const f = path.join(dir, 'stale.json');
  const lockDir = `${f}.lock`;
  fs.mkdirSync(lockDir);
  // Invecchia il lock di 2 minuti (mtime nel passato).
  const old = new Date(Date.now() - 120000);
  fs.utimesSync(lockDir, old, old);
  const out = updateJson(f, (d) => { d.x = 42; return d; }, { default: {}, staleMs: 60000 });
  assert.equal(out.x, 42);
  assert.equal(fs.existsSync(lockDir), false);
});

ok('lock fresco di un altro processo → timeout, nessuna scrittura', () => {
  const f = path.join(dir, 'occupato.json');
  const lockDir = `${f}.lock`;
  fs.mkdirSync(lockDir); // lock "vivo": mtime adesso
  assert.throws(
    () => updateJson(f, (d) => { d.x = 1; return d; }, { timeoutMs: 150 }),
    /Lock timeout/
  );
  assert.equal(fs.existsSync(f), false);
  assert.ok(fs.existsSync(lockDir)); // il lock altrui NON va rimosso
  fs.rmSync(lockDir, { recursive: true, force: true });
});

ok('withFileLock serializza sezioni critiche (rientro dopo rilascio)', () => {
  const f = path.join(dir, 'sezione.json');
  const r1 = withFileLock(f, () => 1);
  const r2 = withFileLock(f, () => 2);
  assert.equal(r1 + r2, 3);
});

await okAsync('withFileLockAsync: secondo acquisitore vede la scrittura del primo', async () => {
  const f = path.join(dir, 'async.json');
  await withFileLockAsync(f, async () => {
    await new Promise((r) => setTimeout(r, 50));
    writeJsonAtomic(f, { step: 1 });
  });
  await withFileLockAsync(f, async () => {
    const cur = readJson(f);
    assert.equal(cur.step, 1);
    writeJsonAtomic(f, { step: 2 });
  });
  assert.equal(readJson(f).step, 2);
  assert.equal(fs.existsSync(`${f}.lock`), false);
});

ok('writeJsonAtomic crea le directory mancanti e non lascia tmp', () => {
  const f = path.join(dir, 'sub', 'nested', 'file.json');
  writeJsonAtomic(f, { a: 1 });
  assert.deepEqual(readJson(f), { a: 1 });
  assert.equal(fs.readdirSync(path.dirname(f)).length, 1); // solo file.json
});

// --- cache Nominatim (solo layer cache, rows finte) ---

ok('normalizeQuery collassa spazi e maiuscole', () => {
  assert.equal(normalizeQuery('  Via   Andrea Costa, BOLOGNA '), 'via andrea costa, bologna');
});

ok('cache miss su file assente e su query diversa', () => {
  const f = path.join(dir, 'nom-cache.json');
  assert.equal(cacheGet('via nuova, Bologna', { file: f }), null);
  cacheSet('via costa, Bologna', [{ lat: '44.5', lon: '11.3' }], { file: f });
  assert.equal(cacheGet('via inesistente, Bologna', { file: f }), null);
});

ok('cache hit: query equivalente (spazi/maiuscole) colpisce la stessa voce', () => {
  const f = path.join(dir, 'nom-cache.json');
  const rows = cacheGet('VIA  COSTA, bologna', { file: f });
  assert.ok(Array.isArray(rows));
  assert.equal(rows[0].lat, '44.5');
});

ok('cache scaduta oltre TTL 30 giorni → miss', () => {
  const f = path.join(dir, 'nom-scaduta.json');
  cacheSet('via vecchia, Bologna', [{ lat: '1', lon: '2' }], { file: f });
  const old = new Date(Date.now() - 31 * 86400000);
  updateJson(f, (d) => { d[normalizeQuery('via vecchia, Bologna')].fetchedAt = old.toISOString(); return d; }, { default: {} });
  assert.equal(cacheGet('via vecchia, Bologna', { file: f }), null);
});

ok('cache Nominatim: merge, le voci altrui non si perdono', () => {
  const f = path.join(dir, 'nom-merge.json');
  cacheSet('q1', [{ a: 1 }], { file: f });
  cacheSet('q2', [{ b: 2 }], { file: f }); // "altro processo"
  cacheSet('q1', [{ a: 11 }], { file: f }); // aggiornamento della mia voce
  assert.deepEqual(cacheGet('q1', { file: f }), [{ a: 11 }]);
  assert.deepEqual(cacheGet('q2', { file: f }), [{ b: 2 }]);
});

ok('array vuoto è un hit valido (query senza risultati non si ripete)', () => {
  const f = path.join(dir, 'nom-vuota.json');
  cacheSet('via fantasma, Bologna', [], { file: f });
  assert.deepEqual(cacheGet('via fantasma, Bologna', { file: f }), []);
});

ok('il path cache di default è core/nominatim-cache.json (non toccato dal test)', () => {
  assert.match(NOMINATIM_CACHE_FILE.replace(/\\/g, '/'), /core\/nominatim-cache\.json$/);
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\ntest-json-store: ${n}/${n} OK`);