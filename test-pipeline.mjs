// ---------------------------------------------------------------------------
// Collaudo della pipeline post-selezione (core/pipeline-db.mjs, D39) su
// node:sqlite con le migrazioni reali, via dbLike.
//
//   node test-pipeline.mjs
// ---------------------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { dbLike } from './core/crm-db.mjs';
import { FASI, OFFERTA_ESITI, isFase, normalizeFase, listPipeline, saveFase, saveOffertaEsito, deletePipeline } from './core/pipeline-db.mjs';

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
  sqlite.exec(readFileSync(new URL('./migrations/0006_pipeline.sql', import.meta.url), 'utf8'));
  return { sqlite, db: dbLike(sqlite) };
}

console.log('Validazione');
await test('fasi ed esiti: elenco chiuso', () => {
  if (FASI.join(',') !== 'contattato,appuntamento,visitato,offerta,risposta,chiuso') throw new Error('fasi inattese');
  if (!FASI.every(isFase) || isFase('boh') || isFase('')) throw new Error('isFase errata');
  if (!OFFERTA_ESITI.includes('trattativa') || OFFERTA_ESITI.includes('forse')) throw new Error('esiti inattesi');
});
await test('normalizeFase: chiave/fase invalide lanciano, data default oggi, nota troncata', () => {
  for (const [k, f] of [['senza-due-punti', 'visitato'], ['p:1', 'inventata'], ['', 'visitato']]) {
    let threw = false;
    try { normalizeFase(k, { fase: f }); } catch { threw = true; }
    if (!threw) throw new Error(`accettato: ${k}/${f}`);
  }
  const m = normalizeFase('subito:1', { fase: 'visitato', note: 'x'.repeat(3000) });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m.data)) throw new Error('data default non ISO');
  if (m.note.length !== 2000) throw new Error('nota non troncata');
});

console.log('Fasi e storico');
await test('saveFase multi-chiave e listPipeline round-trip', async () => {
  const { db } = freshDb();
  await saveFase(db, ['subito:1', 'idealista:2'], { fase: 'contattato', note: 'chiamata agenzia', url: 'https://x.it/a/1', titolo: 'Bilocale' });
  const p = await listPipeline(db);
  if (p['subito:1'].fase !== 'contattato' || p['idealista:2'].note !== 'chiamata agenzia') throw new Error('round-trip perso');
  if (p['subito:1'].storico.length !== 1) throw new Error('storico atteso 1');
});
await test('avanzamento fasi: storico append-only con note per fase', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1'], { fase: 'contattato', data: '2026-12-12', note: 'tel' });
  await saveFase(db, ['p:1'], { fase: 'appuntamento', data: '2026-12-14', note: 'sabato 10:00' });
  await saveFase(db, ['p:1'], { fase: 'visitato', data: '2026-12-14', note: 'umido in camera' });
  const p = (await listPipeline(db))['p:1'];
  if (p.fase !== 'visitato') throw new Error('fase corrente errata');
  if (p.storico.length !== 3) throw new Error('storico atteso 3, got ' + p.storico.length);
  if (p.storico[1].note !== 'sabato 10:00' || p.storico[2].note !== 'umido in camera') throw new Error('note per fase perse');
});
await test('stessa fase+data: corregge la nota, non duplica', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1'], { fase: 'visitato', data: '2026-12-14', note: 'prima nota' });
  await saveFase(db, ['p:1'], { fase: 'visitato', data: '2026-12-14', note: 'nota corretta' });
  const p = (await listPipeline(db))['p:1'];
  if (p.storico.length !== 1 || p.note !== 'nota corretta') throw new Error('duplicato o nota non corretta');
});

console.log('Offerta');
await test('offerta con importo/data; conservata attraversando le fasi', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1'], { fase: 'offerta', data: '2026-12-15', note: 'offerta 120k', offerta: { importo: 120000, data: '2026-12-15' } });
  await saveFase(db, ['p:1'], { fase: 'risposta', note: 'in attesa' });
  const p = (await listPipeline(db))['p:1'];
  if (p.offerta.importo !== 120000 || p.offerta.data !== '2026-12-15') throw new Error('offerta persa al cambio fase');
});
await test('saveOffertaEsito aggiorna solo l\'esito; esito ignoto rifiutato', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1'], { fase: 'offerta', offerta: { importo: 100000 } });
  await saveOffertaEsito(db, ['p:1'], 'rifiutata');
  const p = (await listPipeline(db))['p:1'];
  if (p.offerta.esito !== 'rifiutata' || p.offerta.importo !== 100000) throw new Error('esito/importo errati');
  let threw = false;
  try { await saveOffertaEsito(db, ['p:1'], 'forse'); } catch { threw = true; }
  if (!threw) throw new Error('esito ignoto accettato');
});
await test('deletePipeline rimuove tutte le chiavi del cluster', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1', 'q:2'], { fase: 'contattato' });
  await deletePipeline(db, ['p:1', 'q:2']);
  const p = await listPipeline(db);
  if (Object.keys(p).length) throw new Error('righe residue');
});

console.log(`\n${passed} test OK${process.exitCode ? ' (con FAIL)' : ''}`);