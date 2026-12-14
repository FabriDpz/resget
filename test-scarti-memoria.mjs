import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { dbLike } from './core/crm-db.mjs';
import * as SC from './core/scarti.mjs';
import { saveMark, listMarks, deleteMark } from './core/marks-db.mjs';
import { marksIndex, decisioneCard } from './core/marks-snapshot.mjs';
import { memoryPlan, saveMemory } from './core/scarti-memoria.mjs';
const text = 'In palazzina di sole tre unita proponiamo abitazione con ingresso indipendente e piccolo giardino privato. Soggiorno con angolo cottura separato da parete vetrata, una camera matrimoniale con nicchia guardaroba, bagno finestrato con doccia e ripostiglio. Completano la proprieta una cantina di otto metri quadrati e una tettoia esterna per biciclette. Riscaldamento autonomo a pavimento, infissi in legno restaurati e persiane verdi. Immobile libero subito con esposizione sud est.';
const old = { id: 'old', portale: 'p', titolo: 'Bilocale Via delle Fonti 22', comune: 'Bologna', indirizzo: 'Via delle Fonti 22', piano: '2', camere: 1, superficieMq: 60, prezzo: 150000, descrizione: text, url: 'https://p.test/annunci/old', fonti: [{ portale: 'q', id: 'copy' }] };
const newer = () => ({ ...old, id: 'new', portale: 'r', url: 'https://r.test/annunci/new', fonti: [], prezzo: 100000 });
const entry = (cats = ['zona']) => ({ motivo: 'Decisione umana', categorie: cats, prezzo: 150000, data: '2026-12-01', url: old.url, identita: SC.referenzaScarto(old) });
function db(t) {
  const sqlite = new DatabaseSync(':memory:');t.after(() => sqlite.close());
  for (const f of fs.readdirSync('migrations').filter((s) => s.endsWith('.sql')).sort()) sqlite.exec(fs.readFileSync('migrations/' + f, 'utf8'));
  return dbLike(sqlite);
}
function browserSC() {
  const ctx = { self: null };ctx.self = ctx;vm.createContext(ctx);
  for (const name of ['dup-core.js', 'scarti-identita.js', 'scarti-core.js']) vm.runInContext(fs.readFileSync('core/' + name, 'utf8'), ctx);
  return ctx.RADAR_SCARTI;
}
await test('nuovo scrape: ID, portale, URL e prezzo cambiati; il vecchio annuncio e assente dal corpus', async (t) => {
  const database = db(t);await saveMark(database, 'scarto', ['p:old', 'q:copy'], entry());
  const reg = (await listMarks(database)).scarto;
  for (const api of [SC, browserSC()]) {
    assert.ok(api.isScartato(newer(), reg));
    assert.equal(api.voceMarcato(newer(), reg).entry.motivo, 'Decisione umana');
    assert.equal(api.isScartato({ ...newer(), piano: '3' }, reg), false);
    assert.equal(api.isScartato({ ...newer(), indirizzo: 'Via delle Fonti 24' }, reg), false);
    assert.equal(api.isScartato({ ...newer(), descrizione: 'Altro appartamento nello stesso stabile' }, reg), false);
    const restored = api.normalizeScarti(reg);
    assert.ok(api.isScartato(newer(), restored), 'cache browser conserva la memoria');
  }
});
await test('ripristino della nuova copia elimina anche le chiavi vecchie senza toccare altri scarti', async (t) => {
  const database = db(t);await saveMark(database, 'scarto', ['p:old', 'q:copy'], entry());
  await saveMark(database, 'scarto', ['s:other'], { motivo: 'Altro scarto', url: '' });
  const reg = (await listMarks(database)).scarto;
  const keys = SC.chiaviRipristino(newer(), reg);
  assert.ok(keys.includes('p:old') && keys.includes('q:copy'));
  await deleteMark(database, 'scarto', keys);
  const after = (await listMarks(database)).scarto;
  assert.equal(SC.isScartato(newer(), after), false);assert.ok(after['s:other']);
});
await test('solo prezzo: meno 10% riapre anche una ripubblicazione; zona non riapre', () => {
  const reg = { scarto: { 'p:old': entry(['prezzo']) } };
  assert.equal(decisioneCard(marksIndex(reg), { ...newer(), prezzo: 135000 }).azione, 'riapri');
  assert.equal(decisioneCard(marksIndex(reg), { ...newer(), prezzo: 136000 }).azione, 'skip');
  assert.equal(decisioneCard(marksIndex({ scarto: { 'p:old': entry(['zona']) } }), newer()).azione, 'skip');
});
await test('ID origine dichiarato del vecchio cluster: riaggancio con dati parziali, nessuna somiglianza richiesta', () => {
  const ad = { id: 'new', portale: 'r', comune: 'Bologna', idsOrigine: [{ portale: 'idealista', id: '12345678' }] };
  const ref = SC.referenzaScarto({ ...old, fonti: [{ portale: 'idealista', id: '12345678' }] });
  assert.ok(SC.isScartato(ad, { 'p:old': { identita: ref } }));
  assert.equal(SC.isScartato({ ...ad, comune: 'Pianoro' }, { 'p:old': { identita: ref } }), false);
});
await test('persistenza: modificare il motivo non cancella la memoria e un JSON corrotto non blocca tutti i marks', async (t) => {
  const database = db(t);await saveMark(database, 'scarto', ['p:old'], entry());
  await saveMark(database, 'scarto', ['p:old'], { motivo: 'Nuovo motivo' });
  assert.ok((await listMarks(database)).scarto['p:old'].identita);
  await database.prepare("UPDATE marks SET identita='corrotto' WHERE k='p:old'").bind().run();
  const r = await listMarks(database);assert.ok(r.scarto['p:old']);assert.equal(r.scarto['p:old'].identita, undefined);
});
await test('piu unita nello stesso intervento: testo o foto condivisi non provano la singola identita', () => {
  const desc = text + ' Sono disponibili piu unita speculari nello stesso intervento.';
  const source = { ...old, descrizione: desc, fonti: [{ portale: 'idealista', id: '12345678' }] };
  const registry = { 'p:old': { identita: SC.referenzaScarto(source) } };
  assert.equal(SC.isScartato({ ...newer(), descrizione: desc }, registry), false);
  assert.equal(SC.isScartato({ ...newer(), descrizione: desc, idsOrigine: [{ portale: 'idealista', id: '12345678' }] }, registry), true);
});
await test('backfill storico: solo chiavi/URL esatti, idempotente e protetto da modifiche concorrenti', async (t) => {
  const database = db(t);
  const v = { ...entry(), identita: undefined };
  await saveMark(database, 'scarto', ['p:old'], v, 1000);
  const snapshot = { global: { ads: [old] }, portals: [] };
  const plan = memoryPlan(snapshot, await listMarks(database));assert.equal(plan.updates.length, 1);
  await saveMark(database, 'scarto', ['p:old'], { motivo: 'Modificato nel frattempo' }, 2000);
  assert.equal(await saveMemory(database, plan), 0);
  const next = memoryPlan(snapshot, await listMarks(database));assert.equal(await saveMemory(database, next), 1);
  const after = await listMarks(database);assert.equal(after.scarto['p:old'].motivo, 'Modificato nel frattempo');
  assert.equal(memoryPlan(snapshot, after).updates.length, 0);
});
await test('backfill: conteggio Wrangler aggregato contato una volta per batch', async () => {
  const fake = { prepare() { return { bind() { return {}; } }; }, async batch(stmts) {
    return stmts.map(() => ({ meta: { changes: stmts.length, batch_aggregate: true } }));
  } };
  assert.equal(await saveMemory(fake, { updates: Array.from({ length: 31 }, (_, i) => ({ k: 'p:' + i, identita: {}, updatedAt: 1 })) }), 31);
});
