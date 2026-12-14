// ---------------------------------------------------------------------------
// Collaudo dei registri azioni su D1 (core/marks-db.mjs) sulla logica reale,
// eseguita su node:sqlite tramite l'adattatore dbLike di core/crm-db.mjs.
// Stesse migrazioni della produzione (0001→0003): il test verifica anche che
// 0003_marks.sql produca tabella e indici attesi.
//
//   node test-marks.mjs
// ---------------------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { dbLike } from './core/crm-db.mjs';
import {
  MARK_KINDS, MOTIVO_MAX, isMarkKind, normalizeMark,
  listMarks, saveMark, deleteMark, migrateMarks,
} from './core/marks-db.mjs';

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

const MIGRAZIONI = ['0001_crm.sql', '0002_crm_note_tags.sql', '0003_marks.sql', '0004_marks_origine.sql', '0005_marks_prezzo_accettato.sql', '0006_pipeline.sql', '0007_registry.sql', '0011_operatore.sql', '0013_marks_identita.sql'];
function freshDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of MIGRAZIONI) sqlite.exec(readFileSync(new URL(`./migrations/${f}`, import.meta.url), 'utf8'));
  return { sqlite, db: dbLike(sqlite) };
}

const ENTRY = { motivo: 'in realtà è a Vicenza', categorie: ['zona'], data: '2026-12-11', url: 'https://x.it/Annunci/123/?utm=1', titolo: 'Trilocale' };

console.log('Validazione');
await test('kind ammessi e kind ignoti rifiutati', () => {
  if (!MARK_KINDS.every(isMarkKind)) throw new Error('kind validi rifiutati');
  if (isMarkKind('admin') || isMarkKind('') || isMarkKind(null)) throw new Error('kind ignoto accettato');
});
await test('normalizeMark: chiave valida, motivo troncato, categorie normalizzate, URL normalizzato', () => {
  const m = normalizeMark('scarto', 'wikicasa:123', { ...ENTRY, motivo: 'x'.repeat(3000), categorie: ['zona', 'ignota'] });
  if (m.motivo.length !== MOTIVO_MAX) throw new Error('motivo non troncato');
  if (JSON.stringify(JSON.parse(m.categorie)) !== '["zona"]') throw new Error('categorie non normalizzate: ' + m.categorie);
  if (m.url !== 'https://x.it/annunci/123') throw new Error('URL non normalizzato: ' + m.url);
  if (m.data !== '2026-12-11') throw new Error('data persa');
});
await test('chiavi malformate rifiutate (niente portale, vuota, troppo lunga)', () => {
  for (const k of ['senza-due-punti', '', ':123', 'p:', 'a'.repeat(250) + ':1']) {
    let threw = false;
    try { normalizeMark('scarto', k, ENTRY); } catch { threw = true; }
    if (!threw) throw new Error('chiave accettata: ' + k);
  }
});

console.log('Scrittura e lettura');
await test('saveMark upsert multi-chiave e listMarks per kind', async () => {
  const { db } = freshDb();
  await saveMark(db, 'scarto', ['wikicasa:1', 'mitula:9'], ENTRY);
  const reg = await listMarks(db);
  if (!reg.scarto['wikicasa:1'] || !reg.scarto['mitula:9']) throw new Error('chiavi mancanti');
  if (reg.scarto['wikicasa:1'].categorie[0] !== 'zona') throw new Error('categorie non array');
  if (Object.keys(reg.preferito).length || Object.keys(reg.visitato).length) throw new Error('kind inquinati');
});
await test('upsert aggiorna il motivo senza duplicare', async () => {
  const { db } = freshDb();
  await saveMark(db, 'scarto', ['wikicasa:1'], ENTRY);
  await saveMark(db, 'scarto', ['wikicasa:1'], { ...ENTRY, motivo: 'nuovo motivo' });
  const reg = await listMarks(db);
  if (Object.keys(reg.scarto).length !== 1) throw new Error('duplicato');
  if (reg.scarto['wikicasa:1'].motivo !== 'nuovo motivo') throw new Error('motivo non aggiornato');
});
await test('tre kind indipendenti sulla stessa chiave', async () => {
  const { db } = freshDb();
  for (const kind of MARK_KINDS) await saveMark(db, kind, ['subito:7'], ENTRY);
  const reg = await listMarks(db);
  for (const kind of MARK_KINDS) if (!reg[kind]['subito:7']) throw new Error(kind + ' mancante');
});
await test('saveMark rifiuta kind ignoto, zero chiavi e troppe chiavi', async () => {
  const { db } = freshDb();
  for (const args of [['admin', ['p:1'], ENTRY], ['scarto', [], ENTRY], ['scarto', Array.from({ length: 51 }, (_, i) => `p:${i}`), ENTRY]]) {
    let threw = false;
    try { await saveMark(db, ...args); } catch { threw = true; }
    if (!threw) throw new Error('accettato: ' + JSON.stringify(args[0]) + ' n=' + args[1].length);
  }
});

console.log('Rimozione');
await test('deleteMark rimuove le chiavi indicate e non tocca gli altri kind', async () => {
  const { db } = freshDb();
  await saveMark(db, 'scarto', ['wikicasa:1', 'mitula:9'], ENTRY);
  await saveMark(db, 'visitato', ['wikicasa:1'], ENTRY);
  await deleteMark(db, 'scarto', ['wikicasa:1', 'mitula:9']);
  const reg = await listMarks(db);
  if (Object.keys(reg.scarto).length) throw new Error('scarti rimasti');
  if (!reg.visitato['wikicasa:1']) throw new Error('visitato toccato');
});
await test('deleteMark con url rimuove anche le voci salvate con id diverso', async () => {
  const { db } = freshDb();
  await saveMark(db, 'preferito', ['vecchio:1'], ENTRY);
  await deleteMark(db, 'preferito', ['nuovo:2'], ENTRY.url);
  const reg = await listMarks(db);
  if (Object.keys(reg.preferito).length) throw new Error('voce per URL rimasta');
});
await test('origine: default manuale, agente preservato in save/list (D37)', async () => {
  const { db } = freshDb();
  await saveMark(db, 'scarto', ['p:1'], ENTRY);
  await saveMark(db, 'scarto', ['p:2'], { ...ENTRY, origine: 'agente', motivo: 'nota agente' });
  await saveMark(db, 'scarto', ['p:3'], { ...ENTRY, origine: 'boh' });
  const reg = await listMarks(db);
  if (reg.scarto['p:1'].origine !== 'manuale') throw new Error('default non manuale');
  if (reg.scarto['p:2'].origine !== 'agente') throw new Error('origine agente persa');
  if (reg.scarto['p:3'].origine !== 'manuale') throw new Error('origine ignota accettata');
});
await test('deleteMark con origine agente non tocca i manuali (D37)', async () => {
  const { db } = freshDb();
  await saveMark(db, 'scarto', ['p:1'], ENTRY); // manuale
  await saveMark(db, 'scarto', ['p:2'], { ...ENTRY, origine: 'agente' });
  await deleteMark(db, 'scarto', ['p:1', 'p:2'], '', 'agente');
  const reg = await listMarks(db);
  if (!reg.scarto['p:1']) throw new Error('manuale cancellato');
  if (reg.scarto['p:2']) throw new Error('agente rimasto');
});

console.log('Migrazione one-shot');
await test('migrateMarks importa i tre registri e salta le chiavi corrotte', async () => {
  const { db } = freshDb();
  const res = await migrateMarks(db, {
    scarto: { 'wikicasa:1': ENTRY, 'chiave-corrotta': ENTRY },
    preferito: { 'subito:7': { url: 'https://y.it/7' } },
    visitato: { 'caasa:3': { data: '2026-12-01' } },
  });
  if (res.imported !== 3) throw new Error('imported=' + res.imported);
  if (!res.registri.scarto['wikicasa:1'] || res.registri.scarto['chiave-corrotta']) throw new Error('scarti errati');
  if (!res.registri.preferito['subito:7'] || !res.registri.visitato['caasa:3']) throw new Error('registri mancanti');
});
await test('migrateMarks non sovrascrive voci già sul server', async () => {
  const { db } = freshDb();
  await saveMark(db, 'scarto', ['wikicasa:1'], { ...ENTRY, motivo: 'già sul server' });
  const res = await migrateMarks(db, { scarto: { 'wikicasa:1': { ...ENTRY, motivo: 'vecchio locale' } } });
  if (res.imported !== 0) throw new Error('sovrascritto');
  if (res.registri.scarto['wikicasa:1'].motivo !== 'già sul server') throw new Error('motivo cambiato');
});
await test('migrateMarks con registri vuoti/assenti è innocua', async () => {
  const { db } = freshDb();
  const res = await migrateMarks(db, {});
  if (res.imported !== 0) throw new Error('import fantasma');
  if (Object.keys(res.registri.scarto).length) throw new Error('registri sporchi');
});

console.log('Identità operatore (chi — migration 0011)');
await test('normalizeMark: chi normalizzato, assente/sporco → sconosciuto', () => {
  if (normalizeMark('scarto', 'p:1', { ...ENTRY, chi: 'collaboratore' }).chi !== 'collaboratore') throw new Error('chi perso');
  if (normalizeMark('scarto', 'p:1', ENTRY).chi !== 'sconosciuto') throw new Error('default chi errato');
  if (normalizeMark('scarto', 'p:1', { ...ENTRY, chi: 'x'.repeat(90) }).chi.length !== 32) throw new Error('chi non troncato a 32');
  if (normalizeMark('scarto', 'p:1', { ...ENTRY, chi: '<script>' }).chi !== 'sconosciuto') throw new Error('chi sporco accettato');
});
await test('saveMark persiste chi; upsert aggiorna l\'autore', async () => {
  const { db } = freshDb();
  await saveMark(db, 'scarto', ['p:1', 'q:2'], { ...ENTRY, chi: 'proprietario' });
  let reg = await listMarks(db);
  if (reg.scarto['p:1'].chi !== 'proprietario' || reg.scarto['q:2'].chi !== 'proprietario') throw new Error('chi non scritto su tutte le chiavi');
  await saveMark(db, 'scarto', ['p:1'], { ...ENTRY, chi: 'ospite' });
  reg = await listMarks(db);
  if (reg.scarto['p:1'].chi !== 'ospite') throw new Error('chi non aggiornato in upsert');
  // Voce senza chi (scritture di servizio) → sconosciuto, non vuoto.
  await saveMark(db, 'visitato', ['p:9'], ENTRY);
  if ((await listMarks(db)).visitato['p:9'].chi !== 'sconosciuto') throw new Error('chi default non esposto');
});
await test('migrateMarks conserva il chi di ogni voce importata', async () => {
  const { db } = freshDb();
  const res = await migrateMarks(db, { scarto: { 'p:1': { ...ENTRY, chi: 'collaboratore' }, 'p:2': ENTRY } });
  if (res.imported !== 2) throw new Error('imported=' + res.imported);
  if (res.registri.scarto['p:1'].chi !== 'collaboratore') throw new Error('chi perso in migrazione');
  if (res.registri.scarto['p:2'].chi !== 'sconosciuto') throw new Error('chi default perso in migrazione');
});

console.log('API /api/marks: chi derivato dal cookie, mai dal body');
await test('save con cookie collaboratore → chi=collaboratore; chi nel body ignorato', async () => {
  const { makeSiteCookie } = await import('./core/site-auth.mjs');
  const { db } = freshDb();
  const { onRequestPost } = await import('./functions/api/marks.js');
  const call = async (cookie, body) => onRequestPost({
    request: new Request('https://radar.example/api/marks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    }),
    env: { CHAT_PASSWORD: 'pw-api', CRM_DB: db },
  });
  const cookie = (await makeSiteCookie('pw-api', Date.now(), null, 'collaboratore')).split(';')[0];
  let res = await call(cookie, { op: 'save', kind: 'scarto', keys: ['p:1'], entry: { ...ENTRY, chi: 'proprietario' } });
  let json = await res.json();
  if (!json.ok) throw new Error('save rifiutato: ' + json.error);
  if (json.chi !== 'collaboratore') throw new Error('chi dal body accettato: ' + json.chi);
  if ((await listMarks(db)).scarto['p:1'].chi !== 'collaboratore') throw new Error('chi non persistito dal cookie');
  // Client legacy senza cookie (X-Chat-Auth passa il gate del sito): identità ignota.
  res = await call('', { op: 'save', kind: 'preferito', keys: ['p:2'], entry: ENTRY });
  json = await res.json();
  if (json.chi !== 'sconosciuto') throw new Error('senza cookie atteso sconosciuto, got ' + json.chi);
  // migrate impone l'operatore della richiesta a tutte le voci importate.
  res = await call(cookie, { op: 'migrate', registri: { visitato: { 'p:3': { ...ENTRY, chi: 'proprietario' } } } });
  json = await res.json();
  if (json.registri.visitato['p:3'].chi !== 'collaboratore') throw new Error('migrate non impone chi');
});

console.log(`\n${passed} verifiche superate.`);
