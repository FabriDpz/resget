// ---------------------------------------------------------------------------
// Collaudo della macchina a stati delle fasi (D55) e della singola verità per
// «visitato»: core/pipeline-db.mjs (TRANSIZIONI, transizioneValida,
// motivoTransizione, fasiAmmesse, allowAnyPhase, dettaglioVisitato/isVisitato)
// più la mappatura 409 di functions/api/pipeline.js.
// Stesso banco di test-pipeline.mjs: node:sqlite + dbLike + migrazioni reali.
//
//   node test-pipeline-transizioni.mjs
// ---------------------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { dbLike } from './core/crm-db.mjs';
import { saveMark } from './core/marks-db.mjs';
import {
  FASI, TRANSIZIONI, ERR_TRANSIZIONE, TransizioneNonValida,
  fasiAmmesse, transizioneValida, motivoTransizione,
  normalizeFase, listPipeline, saveFase, dettaglioVisitato, isVisitato,
} from './core/pipeline-db.mjs';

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
  // 0003 serve per la tabella marks (fallback di isVisitato) e perché 0011
  // aggiunge `chi` anche lì: in produzione nascono insieme.
  sqlite.exec(readFileSync(new URL('./migrations/0003_marks.sql', import.meta.url), 'utf8'));
  // 0004/0005 aggiungono origine e prezzo a marks: servono perché qui si scrive
  // il mark 🏠 con saveMark (core/marks-db.mjs), che popola quelle colonne.
  sqlite.exec(readFileSync(new URL('./migrations/0004_marks_origine.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./migrations/0005_marks_prezzo_accettato.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./migrations/0006_pipeline.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./migrations/0008_pipeline_origine_visita.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./migrations/0011_operatore.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./migrations/0013_marks_identita.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./migrations/0014_pipeline_appuntamento_ora.sql', import.meta.url), 'utf8'));
  return { sqlite, db: dbLike(sqlite) };
}

// Porta una chiave a `fase` passando per i livelli (serve a costruire lo stato
// di partenza senza violare la macchina a stati che stiamo collaudando).
async function portaA(db, k, fase, opts = {}) {
  const i = FASI.indexOf(fase);
  if (i < 0) throw new Error(`fase di partenza non valida: ${fase}`);
  for (let step = 0; step <= i; step++) {
    await saveFase(db, [k], { fase: FASI[step], data: `2026-01-${String(step + 1).padStart(2, '0')}`, ...opts });
  }
}

const indice = (f) => FASI.indexOf(f);
const uguali = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

console.log('Tabella TRANSIZIONI');
await test('TRANSIZIONI: copertura completa e coerente con le tre regole', () => {
  if (Object.keys(TRANSIZIONI).sort().join(',') !== [...FASI].sort().join(',')) throw new Error('fasi non coperte dalla tabella');
  for (const f of FASI) {
    // Ricalcolo indipendente: +1 avanti, −1 indietro (clic sbagliato) e la
    // ripartenza da capo chiuso → selezionato. Nessuna altra destinazione.
    const attesa = [];
    const i = indice(f);
    if (FASI[i + 1]) attesa.push(FASI[i + 1]);
    if (FASI[i - 1]) attesa.push(FASI[i - 1]);
    if (f === 'chiuso') attesa.push('selezionato');
    if (!uguali(TRANSIZIONI[f], attesa)) throw new Error(`${f}: attese ${attesa.join('/')}, trovate ${(TRANSIZIONI[f] || []).join('/')}`);
    for (const d of TRANSIZIONI[f]) if (!FASI.includes(d)) throw new Error(`${f} → destinazione sconosciuta ${d}`);
  }
  // Niente salti in avanti di più di un livello.
  for (const f of FASI) {
    for (const d of TRANSIZIONI[f]) if (indice(d) - indice(f) > 1) throw new Error(`salto in avanti ammesso: ${f} → ${d}`);
  }
});

await test('fasiAmmesse / motivoTransizione: forma leggibile', () => {
  if (uguali(fasiAmmesse('selezionato'), ['selezionato', 'contattato']) === false) throw new Error('ammesse da selezionato errate');
  if (uguali(fasiAmmesse('chiuso'), ['chiuso', 'risposta', 'selezionato']) === false) throw new Error('ammesse da chiuso errate');
  // Riga nuova / dato non riconosciuto → tutte le fasi (è l'ingresso).
  if (fasiAmmesse('').length !== FASI.length) throw new Error('ingresso non aperto a tutte le fasi');
  const m = motivoTransizione('selezionato', 'chiuso');
  if (!/Da 'selezionato'/.test(m) || !/'chiuso'/.test(m) || !/'contattato'/.test(m)) throw new Error('motivo non leggibile: ' + m);
});

await test('transizioneValida: ingresso, stessa fase, dato legacy, arrivo non valido', () => {
  for (const f of FASI) if (transizioneValida('', f) !== true) throw new Error(`ingresso su riga nuova rifiutato per ${f}`);
  for (const f of FASI) if (transizioneValida(f, f) !== true) throw new Error(`correzione sulla stessa fase rifiutata per ${f}`);
  // Una riga con valore corrotto non deve bloccare la trattativa per sempre.
  if (transizioneValida('fase_mai_vista', 'offerta') !== true) throw new Error('dato legacy bloccante');
  if (transizioneValida('', 'boh') !== false) throw new Error('fase inesistente accettata');
});

console.log('Coppie ammesse / non ammesse');
await test('ogni coppia ammessa scrive davvero', async () => {
  const { db } = freshDb();
  let n = 0;
  for (const [da, destinazioni] of Object.entries(TRANSIZIONI)) {
    for (const a of destinazioni) {
      const k = `p:${da}-${a}`;
      await portaA(db, k, da);
      await saveFase(db, [k], { fase: a, data: '2026-02-01' });
      const p = (await listPipeline(db))[k];
      if (p.fase !== a) throw new Error(`${da} → ${a} non scritto (fase ${p.fase})`);
      n++;
    }
  }
  if (n !== 13) throw new Error('coppie ammesse attese 13, collaudate ' + n);
});

await test('ogni coppia NON ammessa lancia TransizioneNonValida', async () => {
  const { db } = freshDb();
  let n = 0;
  for (const da of FASI) {
    const vietate = FASI.filter((a) => a !== da && !(TRANSIZIONI[da] || []).includes(a));
    for (const a of vietate) {
      const k = `q:${da}-${a}`;
      await portaA(db, k, da);
      let err = null;
      try { await saveFase(db, [k], { fase: a, data: '2026-02-02' }); } catch (e) { err = e; }
      if (!err) throw new Error(`${da} → ${a} accettata (atteso rifiuto)`);
      if (err.code !== ERR_TRANSIZIONE) throw new Error(`${da} → ${a}: code errato ${err.code}`);
      if (!(err instanceof TransizioneNonValida)) throw new Error(`${da} → ${a}: classe errore errata`);
      if (err.da !== da || err.a !== a) throw new Error(`${da} → ${a}: da/a nell'errore sbagliati`);
      if (!uguali(err.ammesse, fasiAmmesse(da))) throw new Error(`${da} → ${a}: ammesse nell'errore sbagliate`);
      if ((await listPipeline(db))[k].fase !== da) throw new Error(`${da} → ${a}: la riga è cambiata nonostante il rifiuto`);
      n++;
    }
  }
  if (n !== 29) throw new Error('coppie vietate attese 29 (42 ordinate − 13 ammesse), collaudate ' + n);
});

console.log('Casi d\'uso');
await test('salto in avanti di 2 livelli rifiutato; passo di 1 ammesso', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1'], { fase: 'selezionato' });
  let err = null;
  try { await saveFase(db, ['p:1'], { fase: 'appuntamento' }); } catch (e) { err = e; }
  if (!err || err.code !== ERR_TRANSIZIONE) throw new Error('selezionato → appuntamento non rifiutato');
  await saveFase(db, ['p:1'], { fase: 'contattato' });
  await saveFase(db, ['p:1'], { fase: 'appuntamento' });
  if ((await listPipeline(db))['p:1'].fase !== 'appuntamento') throw new Error('passo di un livello non scritto');
});

await test('ritorno di UN livello ammesso (correzione del clic sbagliato)', async () => {
  const { db } = freshDb();
  await portaA(db, 'p:1', 'offerta');
  await saveFase(db, ['p:1'], { fase: 'visitato', note: 'clic sbagliato, torno indietro' });
  const p = (await listPipeline(db))['p:1'];
  if (p.fase !== 'visitato') throw new Error('ritorno di un livello rifiutato');
  // portaA a 'offerta' = 5 passaggi; il ritorno aggiunge un sesto (append-only).
  if (p.storico.length !== 6) throw new Error('storico non append-only: ' + p.storico.length);
});

await test('riapertura: chiuso → selezionato, e chiuso → offerta no', async () => {
  const { db } = freshDb();
  await portaA(db, 'p:1', 'chiuso');
  let err = null;
  try { await saveFase(db, ['p:1'], { fase: 'offerta' }); } catch (e) { err = e; }
  if (!err || err.code !== ERR_TRANSIZIONE) throw new Error('chiuso → offerta (−2) non rifiutato');
  await saveFase(db, ['p:1'], { fase: 'selezionato', note: 'trattativa riaperta' });
  if ((await listPipeline(db))['p:1'].fase !== 'selezionato') throw new Error('riapertura rifiutata');
});

await test('stessa fase e stessa data: corregge la nota, non è una transizione', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1'], { fase: 'contattato', data: '2026-03-01', note: 'prima nota' });
  await saveFase(db, ['p:1'], { fase: 'contattato', data: '2026-03-01', note: 'nota corretta' });
  const p = (await listPipeline(db))['p:1'];
  if (p.storico.length !== 1 || p.storico[0].note !== 'nota corretta') throw new Error('nota non corretta in loco');
});

await test('allowAnyPhase: true bypassa il controllo (scrittura di servizio)', async () => {
  const { db } = freshDb();
  await saveFase(db, ['p:1'], { fase: 'selezionato' });
  await saveFase(db, ['p:1'], { fase: 'chiuso', allowAnyPhase: true, note: 'scrittura di servizio' });
  if ((await listPipeline(db))['p:1'].fase !== 'chiuso') throw new Error('bypass di servizio non applicato');
  if (normalizeFase('p:1', { fase: 'visitato' }).allowAnyPhase !== false) throw new Error('allowAnyPhase di default non false');
  if (normalizeFase('p:1', { fase: 'visitato', allowAnyPhase: 'sì' }).allowAnyPhase !== false) throw new Error('allowAnyPhase truthy non booleano accettato');
});

await test('atomicità: con chiavi multiple o passano tutte o non si scrive nulla', async () => {
  const { db } = freshDb();
  await portaA(db, 'p:ok', 'contattato');   // → appuntamento è +1, lecito
  await portaA(db, 'p:ko', 'selezionato');  // → appuntamento è +2, vietato
  let err = null;
  try { await saveFase(db, ['p:ok', 'p:ko'], { fase: 'appuntamento' }); } catch (e) { err = e; }
  if (!err || err.code !== ERR_TRANSIZIONE) throw new Error('batch con transizione vietata non rifiutato');
  const all = await listPipeline(db);
  if (all['p:ok'].fase !== 'contattato') throw new Error('scrittura parziale: p:ok è stata aggiornata');
  if (all['p:ko'].fase !== 'selezionato') throw new Error('p:ko cambiata nonostante il rifiuto');
  if (all['p:ok'].storico.length !== 2 || all['p:ko'].storico.length !== 1) throw new Error('storico parzialmente scritto');
});

await test('nonRegredire salta la chiave PRIMA del controllo di transizione', async () => {
  const { db } = freshDb();
  await portaA(db, 'p:1', 'offerta');
  // Sync del 🏠 su una trattativa già avanti: la chiave va saltata, non rifiutata.
  await saveFase(db, ['p:1'], { fase: 'visitato', nonRegredire: true });
  if ((await listPipeline(db))['p:1'].fase !== 'offerta') throw new Error('nonRegredire ha riportato indietro');
  // Tutte le chiavi saltate → nessun batch vuoto (sarebbe un errore per D1).
  const guard = {
    prepare: (...a) => db.prepare(...a),
    batch: async (stmts) => { if (!stmts.length) throw new Error('batch vuoto inviato a D1'); return db.batch(stmts); },
  };
  await saveFase(guard, ['p:1'], { fase: 'visitato', nonRegredire: true });
  if ((await listPipeline(db))['p:1'].fase !== 'offerta') throw new Error('stato cambiato dal batch vuoto');
});

console.log('Singola verità per «visitato»');
await test('isVisitato: la fase pipeline vince, il mark è solo il fallback', async () => {
  const { db } = freshDb();
  // 1. Riga pipeline alla soglia: visitato e tutte le fasi successive contano.
  for (const f of ['visitato', 'offerta', 'risposta', 'chiuso']) {
    const k = `p:${f}`;
    await portaA(db, k, f);
    const d = (await dettaglioVisitato(db, [k])).get(k);
    if (!d.visitato || d.fonte !== 'pipeline' || d.fase !== f) throw new Error(`${f} non riconosciuto come visitato`);
  }
  // 2. Riga pipeline prima della soglia → NON visitato, anche con il mark 🏠.
  await portaA(db, 'p:presto', 'contattato');
  await saveMark(db, 'visitato', ['p:presto'], { motivo: 'mark vecchio' });
  const dPre = (await dettaglioVisitato(db, ['p:presto'])).get('p:presto');
  if (dPre.visitato !== false || dPre.fonte !== 'pipeline') throw new Error('il mark ha contraddetto la fase pipeline');
  // 3. Solo mark (annuncio marcato prima della pipeline) → visitato da mark.
  await saveMark(db, 'visitato', ['p:solomark'], { motivo: 'visitato senza pipeline' });
  const dMark = (await dettaglioVisitato(db, ['p:solomark'])).get('p:solomark');
  if (dMark.visitato !== true || dMark.fonte !== 'mark') throw new Error('fallback sul mark non funzionante');
  // 4. Nessuna delle due → false / 'nessuna'.
  const dNulla = (await dettaglioVisitato(db, ['p:mai'])).get('p:mai');
  if (dNulla.visitato !== false || dNulla.fonte !== 'nessuna') throw new Error('chiave senza dati non a false');
  // 5. isVisitato = forma semplice Map chiave → booleano, coerente col dettaglio.
  const keys = ['p:visitato', 'p:presto', 'p:solomark', 'p:mai'];
  const semplice = await isVisitato(db, keys);
  const dett = await dettaglioVisitato(db, keys);
  for (const k of keys) {
    if (semplice.get(k) !== dett.get(k).visitato) throw new Error(`isVisitato incoerente su ${k}`);
  }
  if ([...semplice.values()].join(',') !== 'true,false,true,false') throw new Error('mappa isVisitato errata: ' + [...semplice.entries()].map(([k, v]) => `${k}=${v}`).join(' '));
  // Input scalare e chiavi duplicate/vuote tollerate.
  if ((await isVisitato(db, 'p:visitato')).get('p:visitato') !== true) throw new Error('isVisitato non accetta una chiave singola');
  if ((await isVisitato(db, [])).size !== 0) throw new Error('lista vuota non gestita');
});

console.log('API /api/pipeline: transizione rifiutata → 409');
await test('POST mappa il rifiuto su 409 con corpo utile; 400 resta per la validazione', async () => {
  const { makeSiteCookie } = await import('./core/site-auth.mjs');
  const { onRequestPost } = await import('./functions/api/pipeline.js');
  const { db } = freshDb();
  const env = { CHAT_PASSWORD: 'pw-api', CRM_DB: db };
  const cookie = (await makeSiteCookie('pw-api', Date.now(), null, 'ospite')).split(';')[0];
  const call = (body) => onRequestPost({
    request: new Request('https://radar.example/api/pipeline', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    }),
    env,
  });

  await saveFase(db, ['p:1'], { fase: 'selezionato' });
  // Rifiuto: selezionato → chiuso.
  let res = await call({ op: 'save', keys: ['p:1'], v: { fase: 'chiuso' } });
  let json = await res.json();
  if (res.status !== 409) throw new Error('atteso 409, got ' + res.status);
  if (json.code !== ERR_TRANSIZIONE) throw new Error('code mancante/errato: ' + json.code);
  if (json.da !== 'selezionato' || json.a !== 'chiuso') throw new Error(`da/a errati: ${json.da}/${json.a}`);
  if (!uguali(json.ammesse, ['selezionato', 'contattato'])) throw new Error('ammesse errate: ' + JSON.stringify(json.ammesse));
  if (!/selezionato/.test(json.error) || !/chiuso/.test(json.error)) throw new Error('error non leggibile: ' + json.error);
  if ((await listPipeline(db))['p:1'].fase !== 'selezionato') throw new Error('scrittura avvenuta nonostante il 409');

  // allowAnyPhase mandato dal client NON deve attivare la via di fuga.
  res = await call({ op: 'save', keys: ['p:1'], v: { fase: 'chiuso', allowAnyPhase: true } });
  if (res.status !== 409) throw new Error('allowAnyPhase del client accettato: status ' + res.status);

  // Validazione generica → ancora 400.
  res = await call({ op: 'save', keys: ['p:1'], v: { fase: 'boh' } });
  if (res.status !== 400) throw new Error('fase inesistente: atteso 400, got ' + res.status);
  res = await call({ op: 'save', keys: ['chiave senza duepunti'], v: { fase: 'contattato' } });
  if (res.status !== 400) throw new Error('chiave invalida: atteso 400, got ' + res.status);

  // Transizione lecita → 200 e chi firmato dal cookie.
  res = await call({ op: 'save', keys: ['p:1'], v: { fase: 'contattato', chi: 'proprietario' } });
  json = await res.json();
  if (!json.ok || json.chi !== 'ospite') throw new Error('save lecito fallito: ' + JSON.stringify(json));
  if ((await listPipeline(db))['p:1'].fase !== 'contattato') throw new Error('transizione lecita non scritta');

  // Binding mancante → 503 (comportamento preesistente).
  res = await onRequestPost({
    request: new Request('https://radar.example/api/pipeline', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'save', keys: ['p:1'], v: { fase: 'contattato' } }) }),
    env: { CHAT_PASSWORD: 'pw-api' },
  });
  if (res.status !== 503) throw new Error('atteso 503 senza CRM_DB, got ' + res.status);
});

await test('sync agente: scrive selezionato con allowAnyPhase e non dipende dai clic', async () => {
  const { syncAgentPipeline, removeAgentPipeline } = await import('./core/crm-db.mjs');
  const { db } = freshDb();
  const item = { portal: 'subito', ad_id: '77', url: 'https://x.it/77', title: 'Bilocale' };
  const req = { recipient: 'Francesco' };
  await syncAgentPipeline(db, item, { note: 'da vedere' }, req);
  let all = await listPipeline(db);
  if (!all['subito:77'] || all['subito:77'].fase !== 'selezionato' || all['subito:77'].origine !== 'agente') throw new Error('riga agente non creata');
  // Idempotente: la seconda chiamata non tocca la riga esistente.
  await syncAgentPipeline(db, item, { note: 'da vedere' }, req);
  all = await listPipeline(db);
  if (all['subito:77'].storico.length !== 1) throw new Error('storico duplicato dalla sync');
  // L'avanzamento dell'utente promuove a manuale e resta dentro le regole.
  await saveFase(db, ['subito:77'], { fase: 'contattato' });
  await removeAgentPipeline(db, ['subito:77']);
  all = await listPipeline(db);
  if (!all['subito:77'] || all['subito:77'].origine !== 'manuale') throw new Error('riga utente rimossa dalla sync agente');
});

console.log(`\n${passed} test OK${process.exitCode ? ' (con FAIL)' : ''}`);
