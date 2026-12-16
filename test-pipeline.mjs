// ---------------------------------------------------------------------------
// Collaudo della pipeline post-selezione (core/pipeline-db.mjs, D39) su
// node:sqlite con le migrazioni reali, via dbLike.
//
//   node test-pipeline.mjs
// ---------------------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { dbLike } from './core/crm-db.mjs';
import { FASI, FASI_AGENTE, OFFERTA_ESITI, isFase, normalizeFase, listPipeline, saveFase, saveOffertaEsito, deletePipeline } from './core/pipeline-db.mjs';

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
  // 0003 serve solo perché 0011 aggiunge `chi` anche alla tabella marks: in
  // produzione le due tabelle nascono insieme, qui il test è sulla pipeline.
  sqlite.exec(readFileSync(new URL('./migrations/0003_marks.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./migrations/0006_pipeline.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./migrations/0008_pipeline_origine_visita.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./migrations/0011_operatore.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./migrations/0013_marks_identita.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./migrations/0014_pipeline_appuntamento_ora.sql', import.meta.url), 'utf8'));
  return { sqlite, db: dbLike(sqlite) };
}

console.log('Validazione');
await test('fasi ed esiti: elenco chiuso', () => {
  if (FASI.join(',') !== 'selezionato,contattato,appuntamento,visitato,offerta,risposta,chiuso') throw new Error('fasi inattese');
  // D42: il passo d'ingresso è 'selezionato' (supporter ha approvato, l'agenzia
  // che gestisce l'annuncio non è ancora stata contattata).
  if (FASI_AGENTE.join(',') !== 'selezionato,contattato') throw new Error('FASI_AGENTE inattese');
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

console.log('Fix 1 — scrittura non regressiva (sync 🏠 → pipeline)');
await test('nonRegredire: «visitato» non riporta indietro una trattativa più avanti', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1'], { fase: 'offerta', data: '2026-12-15', note: 'offerta 120k', offerta: { importo: 120000 } });
  await saveFase(db, ['p:1'], { fase: 'visitato', data: '2026-12-16', nonRegredire: true });
  const p = (await listPipeline(db))['p:1'];
  if (p.fase !== 'offerta') throw new Error(`fase regredita a ${p.fase}`);
  if (p.storico.length !== 1) throw new Error('lo storico non deve registrare il passo scartato');
  if (p.offerta.importo !== 120000) throw new Error('offerta persa');
});
await test('nonRegredire: scrive quando la fase corrente è indietro o uguale', async () => {
  const { db } = freshDb();
  // Nessuna riga: la sync del 🏠 deve poter aprire la pipeline.
  await saveFase(db, ['p:1'], { fase: 'visitato', nonRegredire: true });
  if ((await listPipeline(db))['p:1'].fase !== 'visitato') throw new Error('riga non creata');
  // Riga indietro (appuntamento): «visitato» è un avanzamento lecito.
  await saveFase(db, ['p:2'], { fase: 'appuntamento' });
  await saveFase(db, ['p:2'], { fase: 'visitato', nonRegredire: true });
  if ((await listPipeline(db))['p:2'].fase !== 'visitato') throw new Error('avanzamento legittimo bloccato');
  // Parità di fase: passa (aggiorna la nota del passaggio, non duplica).
  await saveFase(db, ['p:2'], { fase: 'visitato', data: '2026-12-16', note: 'nota nuova', nonRegredire: true });
  const p = (await listPipeline(db))['p:2'];
  if (p.note !== 'nota nuova') throw new Error('parità di fase non aggiornata');
});

console.log('Fix 3 — ripristino «sbagliato» vs «trattativa chiusa»');
await test('«trattativa chiusa»: fase chiuso con storico preservato; «sbagliato»: delete', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1'], { fase: 'offerta', note: 'offerta 120k' });
  // D55: 'chiuso' è raggiungibile solo da 'risposta' (nessun salto di 2 livelli).
  await saveFase(db, ['p:1'], { fase: 'risposta', note: 'rifiutata dall\'agenzia' });
  await saveFase(db, ['p:1'], { fase: 'chiuso', note: 'non se ne fa nulla' });
  let p = (await listPipeline(db))['p:1'];
  if (p.fase !== 'chiuso' || p.storico.length !== 3) throw new Error('chiusura non tracciata');
  await deletePipeline(db, ['p:1']);
  if ((await listPipeline(db))['p:1']) throw new Error('delete non applicata');
});

console.log('D40 — origine agente ed esito visita');
await test('origine default manuale; agente preservata solo sulla riga nuova', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1'], { fase: 'contattato', origine: 'agente' });
  let p = (await listPipeline(db))['p:1'];
  if (p.origine !== 'agente') throw new Error('origine agente persa');
  // Un salvataggio manuale promuove la riga: l'agente non può più rimuoverla.
  await saveFase(db, ['p:1'], { fase: 'appuntamento' });
  p = (await listPipeline(db))['p:1'];
  if (p.origine !== 'manuale') throw new Error('promozione a manuale mancata');
});
await test('visitaEsito validato, conservato tra le fasi', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1'], { fase: 'visitato', visitaEsito: 'interessato' });
  await saveFase(db, ['p:1'], { fase: 'offerta', offerta: { importo: 100000 } });
  const p = (await listPipeline(db))['p:1'];
  if (p.visitaEsito !== 'interessato') throw new Error('esito visita perso al cambio fase');
  const m = normalizeFase('p:2', { fase: 'visitato', visitaEsito: 'boh' });
  if (m.visitaEsito !== '') throw new Error('esito ignoto non normalizzato a vuoto');
});
await test('syncAgentPipeline apre selezionato-agente; non sovrascrive; removeAgentPipeline selettiva', async () => {
  const { syncAgentPipeline, removeAgentPipeline } = await import('./core/crm-db.mjs');
  const { db } = freshDb();
  const item = { portal: 'subito', ad_id: '9', url: 'https://x.it/9', title: 'Trilocale' };
  const req = { recipient: 'Francesco' };
  await syncAgentPipeline(db, item, { note: 'bel piano' }, req);
  let p = (await listPipeline(db))['subito:9'];
  // D42: l'approvazione del supporter apre 'selezionato' (da contattare), non
  // 'contattato': il contatto con l'agenzia lo registra l'utente.
  if (!p || p.fase !== 'selezionato' || p.origine !== 'agente') throw new Error('riga agente non creata');
  if (!p.note.includes('Francesco')) throw new Error('supporter non citato nella nota');
  if (!/Contattare l'agenzia/.test(p.note)) throw new Error('nota senza l\'azione da fare');
  // Idempotente: una seconda chiamata non duplica lo storico.
  await syncAgentPipeline(db, item, { note: 'bel piano' }, req);
  p = (await listPipeline(db))['subito:9'];
  if (p.storico.length !== 1) throw new Error('storico duplicato');
  // Rimozione selettiva: selezionato-agente sì.
  await removeAgentPipeline(db, ['subito:9']);
  if ((await listPipeline(db))['subito:9']) throw new Error('riga agente non rimossa');
  // Una trattativa avanzata dall'utente NON si rimuove.
  // D55: l'avanzamento procede di un livello alla volta (selezionato →
  // contattato → appuntamento); un salto di due livelli verrebbe rifiutato.
  await syncAgentPipeline(db, item, {}, req);
  await saveFase(db, ['subito:9'], { fase: 'contattato' });
  await saveFase(db, ['subito:9'], { fase: 'appuntamento' });
  await removeAgentPipeline(db, ['subito:9']);
  if (!(await listPipeline(db))['subito:9']) throw new Error('trattativa utente rimossa!');
});

console.log('Identità operatore (chi — migration 0011)');
await test('normalizeFase: chi normalizzato, assente/sporco → sconosciuto', () => {
  if (normalizeFase('p:1', { fase: 'visitato', chi: 'ospite' }).chi !== 'ospite') throw new Error('chi perso');
  if (normalizeFase('p:1', { fase: 'visitato' }).chi !== 'sconosciuto') throw new Error('chi default errato');
  if (normalizeFase('p:1', { fase: 'visitato', chi: 'a'.repeat(80) }).chi.length !== 32) throw new Error('chi non troncato');
  if (normalizeFase('p:1', { fase: 'visitato', chi: 'x;y' }).chi !== 'sconosciuto') throw new Error('chi sporco accettato');
});
await test('saveFase persiste chi e lo espone in listPipeline', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1', 'q:2'], { fase: 'contattato', chi: 'collaboratore' });
  const p = await listPipeline(db);
  if (p['p:1'].chi !== 'collaboratore' || p['q:2'].chi !== 'collaboratore') throw new Error('chi non scritto');
});
await test('chi si aggiorna al passaggio di operatore e si conserva se il nuovo è assente', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1'], { fase: 'contattato', chi: 'proprietario' });
  // Passaggio successivo senza identità (sync di servizio): resta l'autore noto.
  await saveFase(db, ['p:1'], { fase: 'appuntamento' });
  let p = (await listPipeline(db))['p:1'];
  if (p.chi !== 'proprietario') throw new Error('chi precedente non conservato, got ' + p.chi);
  // Un operatore diverso che avanza la fase aggiorna l'autore del passaggio.
  await saveFase(db, ['p:1'], { fase: 'visitato', chi: 'ospite' });
  p = (await listPipeline(db))['p:1'];
  if (p.chi !== 'ospite') throw new Error('chi non aggiornato al cambio operatore');
  // Riga senza chi (client legacy) resta 'sconosciuto', non vuota.
  await saveFase(db, ['p:3'], { fase: 'selezionato' });
  if ((await listPipeline(db))['p:3'].chi !== 'sconosciuto') throw new Error('default non esposto');
});

console.log('API /api/pipeline: operatori esposti e chi dal cookie');
await test('GET espone operatori; POST firma il passaggio con l\'operatore del cookie', async () => {
  const { makeSiteCookie, OPERATORI } = await import('./core/site-auth.mjs');
  const { onRequestGet, onRequestPost } = await import('./functions/api/pipeline.js');
  const { db } = freshDb();
  const env = { CHAT_PASSWORD: 'pw-api', CRM_DB: db };
  const get = await onRequestGet({ request: new Request('https://radar.example/api/pipeline'), env });
  const getJson = await get.json();
  if (JSON.stringify(getJson.operatori) !== JSON.stringify(OPERATORI)) throw new Error('operatori non esposti nel GET');
  const cookie = (await makeSiteCookie('pw-api', Date.now(), null, 'ospite')).split(';')[0];
  const call = async (hdrs, body) => onRequestPost({
    request: new Request('https://radar.example/api/pipeline', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...hdrs },
      body: JSON.stringify(body),
    }),
    env,
  });
  let res = await call({ Cookie: cookie }, { op: 'save', keys: ['p:1'], v: { fase: 'contattato', chi: 'proprietario' } });
  let json = await res.json();
  if (!json.ok) throw new Error('save rifiutato: ' + json.error);
  if (json.chi !== 'ospite') throw new Error('chi dal body accettato: ' + json.chi);
  if ((await listPipeline(db))['p:1'].chi !== 'ospite') throw new Error('chi non persistito');
  // Senza cookie (client legacy X-Chat-Auth) → sconosciuto.
  res = await call({}, { op: 'save', keys: ['p:2'], v: { fase: 'selezionato' } });
  json = await res.json();
  if (json.chi !== 'sconosciuto') throw new Error('atteso sconosciuto, got ' + json.chi);
});

console.log('D63 — ora appuntamento (migration 0014)');
await test('normalizeFase: ora HH:MM valida; vuota/invalida azzera; omessa conserva', () => {
  if (normalizeFase('p:1', { fase: 'appuntamento', ora: '15:30' }).ora !== '15:30') throw new Error('ora valida rifiutata');
  if (normalizeFase('p:1', { fase: 'appuntamento', ora: '24:00' }).ora !== '') throw new Error('ora fuori range accettata');
  if (normalizeFase('p:1', { fase: 'appuntamento', ora: '9:5' }).ora !== '') throw new Error('ora non paddata accettata');
  if (normalizeFase('p:1', { fase: 'appuntamento', ora: '' }).ora !== '') throw new Error('ora vuota non normalizzata');
  if (normalizeFase('p:1', { fase: 'appuntamento' }).ora !== undefined) throw new Error('ora omessa non preservata');
});
await test('saveFase: ora salvata, preservata se omessa, azzerata con stringa vuota', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1'], { fase: 'appuntamento', data: '2026-12-01', ora: '10:15', note: 'sopralluogo' });
  let p = (await listPipeline(db))['p:1'];
  if (p.ora !== '10:15') throw new Error('ora non salvata: ' + p.ora);
  if (p.storico.at(-1).ora !== '10:15') throw new Error('ora mancante nello storico');
  // Passaggio di fase senza ora: l'orario resta finché non viene azzerato esplicitamente.
  await saveFase(db, ['p:1'], { fase: 'visitato', data: '2026-12-02' });
  p = (await listPipeline(db))['p:1'];
  if (p.ora !== '10:15') throw new Error('ora non conservata al cambio fase: ' + p.ora);
  await saveFase(db, ['p:1'], { fase: 'visitato', data: '2026-12-02', ora: '' });
  p = (await listPipeline(db))['p:1'];
  if (p.ora !== '') throw new Error('ora non azzerata: ' + p.ora);
  if (Object.hasOwn(p.storico.at(-1), 'ora')) throw new Error('ora vuota finita nello storico');
  // Correzione della stessa fase senza ora: l'orario si conserva.
  await saveFase(db, ['p:1'], { fase: 'visitato', data: '2026-12-03', ora: '09:00' });
  await saveFase(db, ['p:1'], { fase: 'visitato', data: '2026-12-03', note: 'correzione' });
  p = (await listPipeline(db))['p:1'];
  if (p.ora !== '09:00') throw new Error('ora persa nella correzione: ' + p.ora);
  if (p.storico.at(-1).ora !== '09:00') throw new Error('ora non riportata nello storico corretto');
  // Nuova riga senza ora: default vuoto (colonna NOT NULL DEFAULT '').
  await saveFase(db, ['p:9'], { fase: 'selezionato' });
  if ((await listPipeline(db))['p:9'].ora !== '') throw new Error('default ora non vuoto');
});

console.log(`\n${passed} test OK${process.exitCode ? ' (con FAIL)' : ''}`);