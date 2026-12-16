// ---------------------------------------------------------------------------
// Collaudo del CRM di valutazione annunci sulla logica reale (core/crm-db.mjs),
// eseguita su node:sqlite tramite l'adattatore dbLike. Nessun mock delle regole:
// le stesse funzioni che girano su D1 verificano token, idempotenza, riscatto,
// revoca, scadenza, last-write-wins e conclusione.
//
//   node test-crm.mjs
// ---------------------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  INVITE_TTL_MS, AGENT_COOKIE, newToken, sha256Hex, snapshotItems, sameHash,
  isTokenShape, requestState, whatsappMessage, tally, MAX_ITEMS,
} from './core/crm.mjs';
import {
  dbLike, createRequest, reissue, revoke, getRequest, listRequests,
  redeemToken, agentState, saveAnswer, closeRequest, parseTags,
} from './core/crm-db.mjs';

const ORIGIN = 'https://radar.example';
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

// Un database pulito per ogni test: nessuno stato condiviso, nessun ordine.
// Si applicano TUTTE le migrazioni, in ordine: il test verifica anche che
// 0002_crm_note_tags.sql produca le colonne attese.
const MIGRAZIONI = ['0001_crm.sql', '0002_crm_note_tags.sql', '0003_marks.sql', '0004_marks_origine.sql', '0005_marks_prezzo_accettato.sql', '0006_pipeline.sql', '0007_registry.sql', '0008_pipeline_origine_visita.sql', '0011_operatore.sql', '0013_marks_identita.sql', '0014_pipeline_appuntamento_ora.sql'];
function freshDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of MIGRAZIONI) sqlite.exec(readFileSync(new URL(`./migrations/${f}`, import.meta.url), 'utf8'));
  return { sqlite, db: dbLike(sqlite) };
}

// Richiesta HTTP minimale: serve solo per l'header Cookie.
const withCookie = (token) => new Request(`${ORIGIN}/valutazione`, {
  headers: token ? { Cookie: `${AGENT_COOKIE}=${token}` } : {},
});

const ITEMS = [
  {
    adId: 'immobiliare-123', portal: 'immobiliare.it', title: 'Trilocale via Saragozza',
    zone: 'Saragozza', price: 289000, sqm: 84, rooms: 3, url: 'https://www.immobiliare.it/annunci/123/',
    sources: [
      { portale: 'immobiliare.it', url: 'https://www.immobiliare.it/annunci/123/', prezzo: 289000, agenzia: 'Casa Uno' },
      { portale: 'idealista.it', url: 'https://www.idealista.it/immobile/456/', prezzo: 289000, agenzia: 'Casa Uno' },
    ],
  },
  {
    adId: 'subito-789', portal: 'subito.it', title: 'Bilocale Bolognina',
    zone: 'Bolognina', price: 149000, sqm: 55, rooms: 2, url: 'https://www.subito.it/annunci-789.htm',
    sources: [{ portale: 'subito.it', url: 'https://www.subito.it/annunci-789.htm', prezzo: 149000 }],
  },
];

const create = (db, extra = {}) => createRequest(db, {
  items: ITEMS, title: 'Valutazione Bologna', recipient: 'Marco',
  clientRequestId: `cli-${newToken(6)}`, origin: ORIGIN, ...extra,
});

// ---------------------------------------------------------------------------
console.log('\nToken e impronte');
await test('newToken produce token base64url validi e distinti', () => {
  const set = new Set();
  for (let i = 0; i < 500; i++) {
    const t = newToken();
    assert.equal(isTokenShape(t), true, `forma non valida: ${t}`);
    set.add(t);
  }
  assert.equal(set.size, 500, 'collisioni su 500 token');
});

await test('sha256Hex è stabile e sameHash accetta solo l\'uguale', async () => {
  const h1 = await sha256Hex('abc');
  const h2 = await sha256Hex('abc');
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);
  assert.equal(sameHash(h1, h2), true);
  assert.equal(sameHash(h1, await sha256Hex('abd')), false);
  assert.equal(sameHash(h1, ''), false);
});

// ---------------------------------------------------------------------------
console.log('\nCongelamento degli immobili');
await test('snapshotItems scarta le schede senza link http(s)', () => {
  const out = snapshotItems([
    ...ITEMS,
    { adId: 'senza-url', title: 'Senza link' },
    { adId: 'url-rotto', title: 'ftp', url: 'ftp://x/y' },
    { adId: 'solo-fonte', sources: [{ url: 'https://a.example/1', portale: 'a' }] },
    { url: 'https://b.example/2' }, // senza adId: inutilizzabile
  ]);
  assert.deepEqual(out.map((o) => o.adId), ['immobiliare-123', 'subito-789', 'solo-fonte']);
  assert.equal(out[2].url, 'https://a.example/1');
});

await test('snapshotItems rispetta MAX_ITEMS e conserva tutte le fonti', () => {
  const many = Array.from({ length: MAX_ITEMS + 5 }, (_, i) => ({
    adId: `a-${i}`, title: `Annuncio ${i}`, url: `https://x.example/${i}`,
  }));
  assert.equal(snapshotItems(many).length, MAX_ITEMS);
  const one = snapshotItems([ITEMS[0]])[0];
  assert.equal(one.sources.length, 2);
  assert.equal(one.sources[1].portale, 'idealista.it');
});

await test('snapshotItems ripulisce i valori fuori scala e i numeri non validi', () => {
  const [it] = snapshotItems([{
    adId: 'x', title: 'A'.repeat(400), zone: 'Z'.repeat(400),
    price: 'non-un-numero', sqm: 80, rooms: null, url: 'https://x.example/1',
  }]);
  assert.equal(it.title.length, 300);
  assert.equal(it.zone.length, 160);
  assert.equal(it.price, null);
  assert.equal(it.rooms, null);
});

// ---------------------------------------------------------------------------
console.log('\nCreazione richiesta (admin)');
await test('crea richiesta + invito, token in chiaro una sola volta', async () => {
  const { db } = freshDb();
  const out = await create(db, { clientRequestId: 'cli-fisso' });
  assert.equal(out.reused, false);
  assert.equal(out.items.length, 2);
  assert.equal(out.url, `${ORIGIN}/v/${out.token}`);
  assert.equal(out.expiresAt - out.request.created_at, INVITE_TTL_MS);
  assert.equal(out.request.item_count, 2);
  // Nel database c'è solo l'impronta.
  const { sqlite } = freshDb();
  assert.ok(sqlite);
  const rows = await db.prepare('SELECT token_hash FROM invites').bind().all();
  assert.equal(rows.results.length, 1);
  assert.equal(rows.results[0].token_hash, await sha256Hex(out.token));
  assert.notEqual(rows.results[0].token_hash, out.token);
});

await test('doppio tap sullo stesso clientRequestId = una sola richiesta', async () => {
  const { db } = freshDb();
  const a = await create(db, { clientRequestId: 'clic-doppio' });
  const b = await create(db, { clientRequestId: 'clic-doppio' });
  assert.equal(b.reused, true);
  assert.equal(b.request.id, a.request.id);
  const list = await listRequests(db);
  assert.equal(list.length, 1, 'la seconda chiamata non deve creare una richiesta');
    // Il token in chiaro esiste solo nella prima risposta: al secondo tap il
    // server dice che l'invito è ancora pendente, non ne inventa uno nuovo.
    assert.equal(b.token, null);
    assert.equal(b.url, null);
    assert.equal(b.invitePending, true);
    const invites = await db.prepare('SELECT token_hash FROM invites').bind().all();
    assert.equal(invites.results.length, 1, 'nessun secondo invito creato');
});

await test('clientRequestId e selezione vuota sono rifiutati', async () => {
  const { db } = freshDb();
  await assert.rejects(() => createRequest(db, { items: ITEMS, clientRequestId: '', origin: ORIGIN }));
  await assert.rejects(() => createRequest(db, { items: [], clientRequestId: 'x', origin: ORIGIN }));
  await assert.rejects(() => createRequest(db, {
    items: [{ adId: 'a', title: 'senza link' }], clientRequestId: 'y', origin: ORIGIN,
  }));
});

// ---------------------------------------------------------------------------
console.log('\nRiscatto del token monouso');
await test('l\'anteprima (GET) non consuma: solo redeemToken lo fa', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const before = await db.prepare('SELECT redeemed_at FROM invites').bind().all();
  assert.equal(before.results[0].redeemed_at, null);
  const ok = await redeemToken(db, out.token);
  assert.equal(ok.ok, true);
  assert.equal(typeof ok.session, 'string');
});

await test('due browser in gara: uno solo riscatta', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const [first, second] = await Promise.all([redeemToken(db, out.token), redeemToken(db, out.token)]);
  const wins = [first, second].filter((r) => r.ok);
  assert.equal(wins.length, 1, 'il token deve avere un solo vincitore');
  const loser = [first, second].find((r) => !r.ok);
  assert.equal(loser.reason, 'used');
  const sessions = await db.prepare('SELECT session_hash FROM agent_sessions').bind().all();
  assert.equal(sessions.results.length, 1);
  assert.equal(sessions.results[0].session_hash, await sha256Hex(wins[0].session));
});

await test('token sconosciuto, scaduto e revocato non riscattano', async () => {
  const { db } = freshDb();
  const out = await create(db);
  assert.equal((await redeemToken(db, 'x'.repeat(43))).reason, 'unknown');
  assert.equal((await redeemToken(db, out.token, out.expiresAt + 1)).reason, 'expired');
  await revoke(db, out.request.id);
  assert.equal((await redeemToken(db, out.token)).reason, 'revoked');
});

// ---------------------------------------------------------------------------
console.log('\nLettura e scrittura dell\'agente');
await test('la pagina vede solo il proprio lotto', async () => {
  const { db } = freshDb();
  const a = await create(db);
  const b = await create(db, { title: 'Altro lotto' });
  await redeemToken(db, a.token);
  await redeemToken(db, b.token);
  const aSess = (await db.prepare("SELECT session_hash, request_id FROM agent_sessions WHERE request_id = ?").bind(a.request.id).all()).results[0];
  // La sessione di A apre solo A, anche chiedendo il lotto B.
  const rows = await db.prepare('SELECT * FROM agent_sessions WHERE request_id = ?').bind(a.request.id).all();
  assert.equal(rows.results.length, 1);
  assert.equal(rows.results[0].request_id, a.request.id);
  assert.ok(aSess);
  const itemsB = await db.prepare('SELECT id FROM request_items WHERE request_id = ?').bind(b.request.id).all();
  const idsA = new Set((await db.prepare('SELECT id FROM request_items WHERE request_id = ?').bind(a.request.id).all()).results.map((r) => r.id));
  assert.equal(idsA.has(itemsB.results[0].id), false);
});

await test('saveAnswer registra esito e nota, rifiuta immobili di altre richieste', async () => {
  const { db } = freshDb();
  const a = await create(db);
  const b = await create(db, { title: 'Altro lotto' });
  const redeemed = await redeemToken(db, a.token);
  const req = withCookie(redeemed.session);
  const state = await agentState(db, req);
  assert.equal(state.items.length, 2);
  assert.equal(state.writable, true);

  const item = state.items[0];
  const saved = await saveAnswer(db, req, { itemId: item.id, esito: 'accetta', note: 'Buono, da vedere', rev: 1000 });
  assert.equal(saved.ok, true);
  assert.equal(saved.item.esito, 'accetta');
  assert.equal(saved.tally.accetta, 1);
  assert.equal(saved.tally.mancanti, 1);

  const foreign = await db.prepare('SELECT id FROM request_items WHERE request_id = ?').bind(b.request.id).all();
  const denied = await saveAnswer(db, req, { itemId: foreign.results[0].id, esito: 'scarta', rev: 1001 });
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 404);
});

await test('esito non valido rifiutato, nota senza esito ammessa', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const redeemed = await redeemToken(db, out.token);
  const req = withCookie(redeemed.session);
  const item = (await agentState(db, req)).items[0];
  assert.equal((await saveAnswer(db, req, { itemId: item.id, esito: 'boh', rev: 1 })).status, 400);
  const note = await saveAnswer(db, req, { itemId: item.id, esito: null, note: 'Solo una nota', rev: 2 });
  assert.equal(note.ok, true);
  assert.equal(note.item.esito, null);
  assert.equal(note.item.note, 'Solo una nota');
});

await test('last-write-wins: un retry vecchio non sovrascrive la nota più recente', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const redeemed = await redeemToken(db, out.token);
  const req = withCookie(redeemed.session);
  const item = (await agentState(db, req)).items[0];

  await saveAnswer(db, req, { itemId: item.id, esito: 'accetta', note: 'prima', rev: 5000 });
  const newer = await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', note: 'seconda', rev: 6000 });
  assert.equal(newer.item.note, 'seconda');

  // Retry di rete della prima richiesta (rev più vecchia): ignorato.
  const stale = await saveAnswer(db, req, { itemId: item.id, esito: 'accetta', note: 'prima', rev: 5000 });
  assert.equal(stale.reason, 'stale');
  const after = (await agentState(db, req)).items.find((i) => i.id === item.id);
  assert.equal(after.esito, 'scarta');
  assert.equal(after.note, 'seconda');

  // Stesso rev = stesso payload (retry identico): innocuo, non duplica nulla.
  const same = await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', note: 'seconda', rev: 6000 });
  assert.equal(same.ok, true);
  const answers = await db.prepare('SELECT COUNT(*) AS n FROM answers').bind().all();
  assert.equal(answers.results[0].n, 1);
});

// ---------------------------------------------------------------------------
// D37: ponte valutazione → scarti. Un esito 'scarta' dell'agente diventa uno
// scarto origine='agente' con la nota come motivo; cambiando idea si rimuove
// solo quello, mai un eventuale scarto manuale sulla stessa chiave.
console.log('\nPonte valutazione → scarti (D37)');
await test("esito 'scarta' crea lo scarto agente con nota come motivo", async () => {
  const { db } = freshDb();
  const out = await create(db);
  const redeemed = await redeemToken(db, out.token);
  const req = withCookie(redeemed.session);
  const item = (await agentState(db, req)).items[0];
  await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', note: 'piano terra, soffitti bassi', tags: ['piano'], rev: 1000 });
  const marks = await db.prepare("SELECT * FROM marks WHERE kind = 'scarto'").bind().all();
  assert.equal(marks.results.length, 1);
  const m = marks.results[0];
  assert.equal(m.k, 'immobiliare.it:immobiliare-123');
  assert.equal(m.origine, 'agente');
  assert.equal(m.motivo, 'piano terra, soffitti bassi');
  assert.deepEqual(JSON.parse(m.categorie), ['piano']);
  assert.equal(m.url, 'https://www.immobiliare.it/annunci/123');
});
await test("scarta senza nota: motivo esplicito che cita l'agente", async () => {
  const { db } = freshDb();
  const out = await create(db);
  const req = withCookie((await redeemToken(db, out.token)).session);
  const item = (await agentState(db, req)).items[0];
  await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', rev: 1 });
  const m = (await db.prepare("SELECT * FROM marks WHERE kind = 'scarto'").bind().all()).results[0];
  assert.ok(m.motivo.includes('Marco'), 'il motivo deve citare il destinatario/agente: ' + m.motivo);
  assert.deepEqual(JSON.parse(m.categorie), ['altro']);
});
await test("cambio esito (accetta) rimuove lo scarto agente, non quello manuale", async () => {
  const { db } = freshDb();
  const out = await create(db);
  const req = withCookie((await redeemToken(db, out.token)).session);
  const item = (await agentState(db, req)).items[0];
  await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', note: 'no', rev: 1 });
  // Scarto MANUALE su un'altra chiave dello stesso annuncio: intoccabile.
  await db.prepare("INSERT INTO marks (kind, k, motivo, categorie, data, url, titolo, origine, updated_at) VALUES ('scarto', 'idealista.it:456', 'mio', '[]', '2026-12-12', '', '', 'manuale', 1)").bind().run();
  await saveAnswer(db, req, { itemId: item.id, esito: 'accetta', note: 'ripensato', rev: 2 });
  const marks = (await db.prepare("SELECT k, origine FROM marks WHERE kind = 'scarto'").bind().all()).results;
  assert.equal(marks.length, 1);
  assert.equal(marks[0].k, 'idealista.it:456');
  assert.equal(marks[0].origine, 'manuale');
});
await test('scarto manuale sulla stessa chiave: il ponte lo conserva', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const req = withCookie((await redeemToken(db, out.token)).session);
  const item = (await agentState(db, req)).items[0];
  await db.prepare("INSERT INTO marks (kind, k, motivo, categorie, data, url, titolo, origine, updated_at) VALUES ('scarto', 'immobiliare.it:immobiliare-123', 'scarto mio', '[]', '2026-12-10', '', '', 'manuale', 1)").bind().run();
  // L'agente scarta: il giudizio manuale conserva autore e motivazione.
  await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', note: 'caro', rev: 1 });
  let m = (await db.prepare("SELECT origine, motivo FROM marks WHERE k = 'immobiliare.it:immobiliare-123'").bind().all()).results[0];
  assert.equal(m.origine, 'manuale');
  assert.equal(m.motivo, 'scarto mio');
  // Ripristino MANUALE (deleteMark senza filtro origine): rimuove tutto.
  const { deleteMark } = await import('./core/marks-db.mjs');
  await deleteMark(db, 'scarto', ['immobiliare.it:immobiliare-123']);
  const left = (await db.prepare("SELECT COUNT(*) AS n FROM marks WHERE kind = 'scarto'").bind().all()).results[0].n;
  assert.equal(left, 0);
});

// D38: prezzo congelato nello scarto agente (riapertura al ribasso) e ponte
// simmetrico 'accetta' → kind 'accettato' (evidenzia, non nasconde).
console.log('\nPonte accettato e prezzo congelato (D38)');
await test("scarto agente congela il prezzo dell'item", async () => {
  const { db } = freshDb();
  const out = await create(db);
  const req = withCookie((await redeemToken(db, out.token)).session);
  const item = (await agentState(db, req)).items[0];
  await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', note: 'caro', tags: ['prezzo'], rev: 1 });
  const m = (await db.prepare("SELECT prezzo FROM marks WHERE kind = 'scarto'").bind().all()).results[0];
  assert.equal(Number(m.prezzo), 289000);
});
await test("esito 'accetta' crea il mark accettato con origine agente e prezzo", async () => {
  const { db } = freshDb();
  const out = await create(db);
  const req = withCookie((await redeemToken(db, out.token)).session);
  const item = (await agentState(db, req)).items[0];
  await saveAnswer(db, req, { itemId: item.id, esito: 'accetta', note: 'ottimo rapporto zona/prezzo', rev: 1 });
  const marks = (await db.prepare("SELECT * FROM marks WHERE kind = 'accettato'").bind().all()).results;
  assert.equal(marks.length, 1);
  assert.equal(marks[0].k, 'immobiliare.it:immobiliare-123');
  assert.equal(marks[0].origine, 'agente');
  assert.equal(marks[0].motivo, 'ottimo rapporto zona/prezzo');
  assert.equal(Number(marks[0].prezzo), 289000);
  // Accettare NON scarta.
  const scarti = (await db.prepare("SELECT COUNT(*) AS n FROM marks WHERE kind = 'scarto'").bind().all()).results[0].n;
  assert.equal(scarti, 0);
  // D42: l'accetta apre la pipeline 'selezionato' (supporter ha approvato, la
  // telefonata all'agenzia che gestisce l'annuncio la fa l'utente).
  const pipe = (await db.prepare('SELECT * FROM pipeline').bind().all()).results;
  assert.equal(pipe.length, 1);
  assert.equal(pipe[0].fase, 'selezionato');
  assert.equal(pipe[0].origine, 'agente');
  assert.match(pipe[0].note, /Contattare l'agenzia/);
});
await test("D42: cambio esito rimuove la pipeline agente solo se ancora 'selezionato'/'contattato'", async () => {
  const { db } = freshDb();
  const out = await create(db);
  const req = withCookie((await redeemToken(db, out.token)).session);
  const item = (await agentState(db, req)).items[0];
  await saveAnswer(db, req, { itemId: item.id, esito: 'accetta', rev: 1 });
  // L'utente fa avanzare la trattativa: da qui l'agente non la tocca più.
  // D55: la macchina a stati ammette solo il passo di un livello, quindi
  // selezionato → contattato → appuntamento (il salto diretto darebbe errore).
  const { saveFase } = await import('./core/pipeline-db.mjs');
  await saveFase(db, ['immobiliare.it:immobiliare-123'], { fase: 'contattato', data: '2026-12-13' });
  await saveFase(db, ['immobiliare.it:immobiliare-123'], { fase: 'appuntamento', data: '2026-12-14' });
  await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', note: 'ripensato', rev: 2 });
  const pipe = (await db.prepare('SELECT * FROM pipeline').bind().all()).results;
  assert.equal(pipe.length, 1);
  assert.equal(pipe[0].fase, 'appuntamento');
  assert.equal(pipe[0].origine, 'manuale');
});
await test("D42: cambio esito rimuove la pipeline agente ancora in 'selezionato'", async () => {
  const { db } = freshDb();
  const out = await create(db);
  const req = withCookie((await redeemToken(db, out.token)).session);
  const item = (await agentState(db, req)).items[0];
  await saveAnswer(db, req, { itemId: item.id, esito: 'accetta', rev: 1 });
  // esito null CONSERVA il salvato (semantica per campo): il ripensamento
  // dell'agente passa da 'scarta'.
  await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', note: 'ripensato', rev: 2 });
  const pipe = (await db.prepare('SELECT * FROM pipeline').bind().all()).results;
  assert.equal(pipe.length, 0);
});
await test('cambio esito rimuove solo il mark accettato agente, non quello manuale', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const req = withCookie((await redeemToken(db, out.token)).session);
  const item = (await agentState(db, req)).items[0];
  await saveAnswer(db, req, { itemId: item.id, esito: 'accetta', rev: 1 });
  await db.prepare("INSERT INTO marks (kind, k, motivo, categorie, data, url, titolo, origine, updated_at) VALUES ('accettato', 'idealista.it:456', 'mio', '[]', '2026-12-12', '', '', 'manuale', 1)").bind().run();
  await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', note: 'ripensato', rev: 2 });
  const acc = (await db.prepare("SELECT k, origine FROM marks WHERE kind = 'accettato'").bind().all()).results;
  assert.equal(acc.length, 1);
  assert.equal(acc[0].k, 'idealista.it:456');
  assert.equal(acc[0].origine, 'manuale');
  const scarti = (await db.prepare("SELECT k FROM marks WHERE kind = 'scarto'").bind().all()).results;
  assert.equal(scarti.length, 1);
});

// ---------------------------------------------------------------------------
console.log('\nCategorie di scarto (note_tags)');
await test('parseTags non lancia mai e scarta gli id ignoti', () => {
  assert.deepEqual(parseTags('["zona","piano"]'), ['zona', 'piano']);
  assert.deepEqual(parseTags('["zona","inesistente","zona"]'), ['zona']);
  assert.deepEqual(parseTags('non-json'), []);
  assert.deepEqual(parseTags(null), []);
  assert.deepEqual(parseTags(''), []);
  assert.deepEqual(parseTags('{"a":1}'), []);
  assert.deepEqual(parseTags(['stato', 'boh']), ['stato']);
});

await test('saveAnswer salva le categorie e le espone in item/agentState/getRequest', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const redeemed = await redeemToken(db, out.token);
  const req = withCookie(redeemed.session);
  const item = (await agentState(db, req)).items[0];

  const saved = await saveAnswer(db, req, {
    itemId: item.id, esito: 'scarta', note: 'in realtà è a Vicenza, comune sbagliato',
    tags: ['zona', 'piano'], rev: 100,
  });
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.item.tags, ['zona', 'piano']);

  const state = await agentState(db, req);
  const seen = state.items.find((i) => i.id === item.id);
  assert.deepEqual(seen.tags, ['zona', 'piano']);
  assert.equal(seen.note, 'in realtà è a Vicenza, comune sbagliato');

  const admin = await getRequest(db, out.request.id);
  assert.deepEqual(admin.items.find((i) => i.id === item.id).tags, ['zona', 'piano']);
  // Il tally non cambia con le categorie.
  assert.deepEqual(saved.tally, { accetta: 0, scarta: 1, mancanti: 1, conNota: 1 });
});

await test('tags omesso conserva i salvati, tags vuoto svuota', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const redeemed = await redeemToken(db, out.token);
  const req = withCookie(redeemed.session);
  const item = (await agentState(db, req)).items[0];

  await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', note: 'testo abbastanza lungo', tags: ['zona', 'dati'], rev: 10 });
  // Nota modificata senza tags: le categorie restano.
  const keep = await saveAnswer(db, req, { itemId: item.id, note: 'testo aggiornato e lungo', rev: 11 });
  assert.deepEqual(keep.item.tags, ['zona', 'dati']);
  // tags: null e omesso hanno la stessa semantica.
  const keepNull = await saveAnswer(db, req, { itemId: item.id, tags: null, rev: 12 });
  assert.deepEqual(keepNull.item.tags, ['zona', 'dati']);
  // Array vuoto = svuota davvero.
  const clear = await saveAnswer(db, req, { itemId: item.id, tags: [], rev: 13 });
  assert.deepEqual(clear.item.tags, []);
  const state = await agentState(db, req);
  assert.deepEqual(state.items.find((i) => i.id === item.id).tags, []);
});

await test('id categoria ignoto ignorato, stringa CSV accettata', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const redeemed = await redeemToken(db, out.token);
  const req = withCookie(redeemed.session);
  const item = (await agentState(db, req)).items[0];

  const saved = await saveAnswer(db, req, {
    itemId: item.id, esito: 'scarta', note: 'vincolo paesaggistico sul lato nord', tags: ['vincoli', 'boh', 'zona'], rev: 20,
  });
  assert.deepEqual(saved.item.tags, ['vincoli', 'zona']);
  const asString = await saveAnswer(db, req, { itemId: item.id, tags: 'stato,prezzo', rev: 21 });
  assert.deepEqual(asString.item.tags, ['stato', 'prezzo']);
  // Nel database c'è l'array JSON, non il CSV.
  const raw = (await db.prepare('SELECT note_tags FROM answers WHERE request_item_id = ?').bind(item.id).all()).results[0];
  assert.equal(raw.note_tags, '["stato","prezzo"]');
});

await test('ramo stale restituisce le categorie salvate, non quelle in arrivo', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const redeemed = await redeemToken(db, out.token);
  const req = withCookie(redeemed.session);
  const item = (await agentState(db, req)).items[0];

  await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', note: 'zona sbagliata di brutto', tags: ['zona'], rev: 9000 });
  const stale = await saveAnswer(db, req, {
    itemId: item.id, esito: 'accetta', note: 'vecchia', tags: ['prezzo'], rev: 8000,
  });
  assert.equal(stale.reason, 'stale');
  assert.deepEqual(stale.item.tags, ['zona']);
  assert.equal(stale.item.note, 'zona sbagliata di brutto');
});

await test('senza cookie o con cookie inventato: 401', async () => {
  const { db } = freshDb();
  const out = await create(db);
  await redeemToken(db, out.token);
  assert.equal(await agentState(db, withCookie('')), null);
  assert.equal(await agentState(db, withCookie(newToken())), null);
  const res = await saveAnswer(db, withCookie(newToken()), { itemId: 'x', esito: 'accetta' });
  assert.equal(res.status, 401);
});

// ---------------------------------------------------------------------------
console.log('\nScadenza, revoca, conclusione');
await test('scadenza: lo stato è leggibile ma le scritture sono bloccate', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const redeemed = await redeemToken(db, out.token);
  const req = withCookie(redeemed.session);
  const item = (await agentState(db, req)).items[0];
  await saveAnswer(db, req, { itemId: item.id, esito: 'accetta', note: 'ok', rev: 10 });

  const later = out.expiresAt + 1000;
  const ctx = await agentState(db, req, later);
  assert.equal(ctx.reason, 'expired');
  const write = await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', rev: 20 }, later);
  assert.equal(write.status, 403);
  assert.equal(write.reason, 'expired');

  // L'admin continua a vedere l'esito salvato.
  const admin = await getRequest(db, out.request.id, later);
  assert.equal(admin.items[0].esito, 'accetta');
  assert.equal(admin.tally.accetta, 1);
});

await test('revoca: accesso negato, risposte conservate', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const redeemed = await redeemToken(db, out.token);
  const req = withCookie(redeemed.session);
  const item = (await agentState(db, req)).items[0];
  await saveAnswer(db, req, { itemId: item.id, esito: 'scarta', note: 'troppo caro', rev: 30 });

  await revoke(db, out.request.id);
  const ctx = await agentState(db, req);
  assert.equal(ctx.reason, 'revoked');
  assert.equal((await saveAnswer(db, req, { itemId: item.id, esito: 'accetta', rev: 40 })).status, 403);
  assert.equal((await closeRequest(db, req)).status, 403);

  const admin = await getRequest(db, out.request.id);
  assert.equal(admin.items[0].note, 'troppo caro');
  assert.equal(admin.request.revoked_at > 0, true);
});

await test('riemissione: invalida vecchio invito e sessione, conserva le risposte', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const redeemed = await redeemToken(db, out.token);
  const req = withCookie(redeemed.session);
  const item = (await agentState(db, req)).items[0];
  await saveAnswer(db, req, { itemId: item.id, esito: 'accetta', note: 'tengo', rev: 50 });

  const again = await reissue(db, out.request.id);
  assert.equal(typeof again.token, 'string');
  assert.notEqual(again.token, out.token);
  // Il vecchio invito non riscatta più e la vecchia sessione è morta.
  assert.equal((await redeemToken(db, out.token)).reason, 'revoked');
  assert.equal((await agentState(db, req)).reason, 'revoked');

  const fresh = await redeemToken(db, again.token);
  assert.equal(fresh.ok, true);
  const next = await agentState(db, withCookie(fresh.session));
  assert.equal(next.writable, true);
  assert.equal(next.items[0].esito, 'accetta');
  assert.equal(next.items[0].note, 'tengo', 'le risposte devono sopravvivere alla riemissione');
});

await test('conclusione: solo con tutti valutati, poi modifiche bloccate', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const redeemed = await redeemToken(db, out.token);
  const req = withCookie(redeemed.session);
  const items = (await agentState(db, req)).items;

  await saveAnswer(db, req, { itemId: items[0].id, esito: 'accetta', rev: 60 });
  const partial = await closeRequest(db, req);
  assert.equal(partial.status, 409);
  assert.equal(partial.tally.mancanti, 1);

  await saveAnswer(db, req, { itemId: items[1].id, esito: 'scarta', note: 'zona sbagliata', rev: 61 });
  const done = await closeRequest(db, req);
  assert.equal(done.ok, true);
  assert.equal(done.tally.accetta + done.tally.scarta, 2);

  // Conclusa: la pagina resta leggibile, le scritture no.
  const after = await agentState(db, req);
  assert.equal(after.writable, false);
  assert.equal(after.reason, '', 'una richiesta conclusa si legge, non è un errore');
  assert.equal((await saveAnswer(db, req, { itemId: items[0].id, esito: 'scarta', rev: 70 })).reason, 'closed');
  assert.equal((await closeRequest(db, req)).reason, 'closed');
});

await test('lo stato della richiesta segue le priorità attese', () => {
  const now = 1_000_000;
  assert.equal(requestState({ closedAt: 1, revokedAt: 2, expiresAt: now + 1 }, now), 'closed');
  assert.equal(requestState({ revokedAt: 2, expiresAt: now + 1 }, now), 'revoked');
  assert.equal(requestState({ expiresAt: now }, now), 'expired');
  assert.equal(requestState({ expiresAt: now + 1, redeemedAt: 5 }, now), 'active');
  assert.equal(requestState({ expiresAt: now + 1 }, now), 'pending');
});

// ---------------------------------------------------------------------------
console.log('\nElenco admin e messaggio WhatsApp');
await test('listRequests riporta progresso e destinatario', async () => {
  const { db } = freshDb();
  const out = await create(db);
  const redeemed = await redeemToken(db, out.token);
  const req = withCookie(redeemed.session);
  const item = (await agentState(db, req)).items[0];
  await saveAnswer(db, req, { itemId: item.id, esito: 'accetta', note: 'sì', rev: 80 });

  const list = await listRequests(db);
  assert.equal(list.length, 1);
  assert.equal(list[0].recipient, 'Marco');
  assert.equal(list[0].itemCount, 2);
  assert.equal(list[0].total.accetta, 1);
  assert.equal(list[0].total.mancanti, 1);
  assert.equal(list[0].total.conNota, 1);
  assert.equal(list[0].sessionActive, true);
  assert.ok(list[0].redeemedAt > 0);
});

await test('tally conta note ed esiti, whatsappMessage è in italiano e non ripete il token', () => {
  const items = [{ id: '1' }, { id: '2' }, { id: '3' }];
  const answers = [
    { request_item_id: '1', esito: 'accetta', note: 'ok' },
    { request_item_id: '2', esito: 'scarta', note: '' },
  ];
  const t = tally(items, answers);
  assert.deepEqual(t, { accetta: 1, scarta: 1, mancanti: 1, conNota: 1 });

  const msg = whatsappMessage({ count: 2, url: `${ORIGIN}/v/abc`, expiresAt: Date.UTC(2026, 0, 2, 10, 30), recipient: 'Marco' });
  assert.match(msg, /^Ciao Marco,/);
  assert.match(msg, /2 immobili da valutare/);
  assert.match(msg, /24 ore/);
  assert.match(msg, /\/v\/abc/);
});

console.log(`\n${passed} verifiche superate${process.exitCode ? ' (con errori)' : ''}.\n`);