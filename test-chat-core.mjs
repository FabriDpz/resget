// Test del nucleo chat condiviso locale/cloud (core/chat-core.mjs):
// contratto handleChatCore con LLM mockato — nessun costo, nessuna rete.
// Uso: node test-chat-core.mjs

import assert from 'node:assert';
import { handleChatCore, resultContext } from './core/chat-core.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`✅ ${name}`); };

const ads = [1, 2, 3].map((i) => ({
  id: `a${i}`, portale: 'test', titolo: `Bilocale ${i}`, comune: 'Bologna', zona: 'Bologna / Centro',
  prezzo: 80000 + i * 1000, superficieMq: 55, prezzoMq: '1500 €/m²', stato: 'Da ristrutturare',
  descrizione: 'Da ristrutturare.', flip: { reno: { candidato: true, roi: 20 + i, margineNetto: 20000, semaforo: 'verde' } },
  // D45 — URL confrontabili per i test del lookup: a2 ha una fonte multi-portale.
  url: `https://www.test.it/annunci/11122233${i}/`,
  ...(i === 2 ? { fonti: [{ portale: 'idealista', id: '37361246', url: 'https://www.idealista.it/immobile/37361246/' }] } : {}),
}));
const data = { global: { ads } };
const cfg = { enabled: true, provider: 'mock', model: 'mock-1', apiKey: 'x', baseUrl: 'http://mock' };
const okChat = (action) => async () => ({ ok: true, data: action });
const gate = (allow = true) => ({ budgetOk: () => allow, pushCall: () => {} });

await ok('LLM non configurato → 503', async () => {
  const r = await handleChatCore({ cfg: { ...cfg, enabled: false }, data, body: { messages: [{ role: 'user', content: 'ciao' }] }, aiChat: okChat({}), ...gate() });
  assert.equal(r.status, 503);
});

await ok('messaggio user mancante → 400', async () => {
  const r = await handleChatCore({ cfg, data, body: { messages: [] }, aiChat: okChat({}), ...gate() });
  assert.equal(r.status, 400);
});

await ok('dati mancanti → 500', async () => {
  const r = await handleChatCore({ cfg, data: {}, body: { messages: [{ role: 'user', content: 'ciao' }] }, aiChat: okChat({}), ...gate() });
  assert.equal(r.status, 500);
});

await ok('budget esaurito → 429 fail-closed', async () => {
  const r = await handleChatCore({ cfg, data, body: { messages: [{ role: 'user', content: 'ciao' }] }, aiChat: okChat({}), ...gate(false) });
  assert.equal(r.status, 429);
});

await ok('errore LLM → 502 senza throw', async () => {
  const r = await handleChatCore({ cfg, data, body: { messages: [{ role: 'user', content: 'ciao' }] }, aiChat: async () => ({ ok: false, error: 'boom' }), ...gate() });
  assert.equal(r.status, 502);
  assert.match(r.json.error, /boom/);
});

await ok('azione filter valida → 200 con rows reali', async () => {
  const r = await handleChatCore({
    cfg, data,
    body: { messages: [{ role: 'user', content: 'bilocali sotto 90k' }] },
    aiChat: async (c, msgs) => msgs.some((m) => m.content.includes('Commenta'))
      ? { ok: true, data: { commento: 'Ecco i risultati.' } }
      : { ok: true, data: { action: 'filter', prezzoMax: 90000 } },
    ...gate(),
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.action, 'filter');
  assert.equal(r.json.totale, 3);
  assert.ok(r.json.rows.every((row) => ads.some((a) => a.id === row.id)));
});

await ok('azione sconosciuta dal modello → clarify (fail-closed)', async () => {
  const r = await handleChatCore({
    cfg, data,
    body: { messages: [{ role: 'user', content: 'compra tutto' }] },
    aiChat: okChat({ action: 'compra', id: 'inventato' }),
    ...gate(),
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.action, 'clarify');
});

await ok('resultContext: solo campi reali, max 12 righe', () => {
  const ctx = resultContext({ action: 'filter', filtro: { prezzoMax: 90000 }, totale: 30, rows: Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, prezzo: 1 })) });
  assert.match(ctx, /prezzoMax/);
  const ids = ctx.match(/"id":"x\d+"/g);
  assert.equal(ids.length, 12);
  assert.equal(resultContext({ action: 'clarify' }), '');
});

await ok('lookup per URL → 200 con matched, card e nota fuoriLista=false', async () => {
  let sawComment = false;
  const r = await handleChatCore({
    cfg, data,
    body: { messages: [{ role: 'user', content: 'Individua l\'annuncio relativo a questo url: https://www.idealista.it/immobile/37361246/' }] },
    aiChat: async (c, msgs) => msgs.some((m) => m.content.includes('Commenta'))
      ? (sawComment = true, { ok: true, data: { commento: 'È l\'annuncio a2, trovato via fonte idealista.' } })
      : { ok: true, data: { action: 'lookup', url: 'https://www.idealista.it/immobile/37361246/' } },
    ...gate(),
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.action, 'lookup');
  assert.equal(r.json.totale, 1);
  assert.equal(r.json.card.id, 'a2');
  assert.deepEqual(r.json.matched, { portale: 'idealista', id: '37361246', url: 'https://www.idealista.it/immobile/37361246/', tipo: 'fonte', fonti: [] });
  assert.equal(r.json.fuoriLista, false);
  assert.equal(r.json.motivoFuoriLista, '');
  assert.equal(sawComment, true);
  assert.match(r.json.commento, /fonte idealista/);
});

await ok('lookup: annuncio fuori lista operativa → nota col motivo', async () => {
  const fuori = { global: { ads: [...ads, { id: 'z9', portale: 'test', comune: 'Imola', stato: 'Da ristrutturare', url: 'https://www.test.it/annunci/777666555/' }] } };
  const r = await handleChatCore({
    cfg, data: fuori,
    body: { messages: [{ role: 'user', content: 'che annuncio è https://www.test.it/annunci/777666555/ ?' }] },
    aiChat: okChat({ action: 'lookup', url: 'https://www.test.it/annunci/777666555/' }),
    ...gate(),
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.card.id, 'z9');
  assert.equal(r.json.fuoriLista, true);
  assert.match(r.json.motivoFuoriLista, /fuori dai comuni radar \(Imola\)/);
});

await ok('lookup senza match → 200, totale 0, commento deterministico del server', async () => {
  const r = await handleChatCore({
    cfg, data,
    body: { messages: [{ role: 'user', content: 'trova https://www.ignoto.it/annuncio/123456/' }] },
    aiChat: okChat({ action: 'lookup', url: 'https://www.ignoto.it/annuncio/123456/' }),
    ...gate(),
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.action, 'lookup');
  assert.equal(r.json.totale, 0);
  assert.deepEqual(r.json.rows, []);
  assert.match(r.json.commento, /Nessun annuncio del dataset \(3 annunci/);
});

await ok('lookup su testo senza URL → clarify (fail-closed)', async () => {
  const r = await handleChatCore({
    cfg, data,
    body: { messages: [{ role: 'user', content: 'cerca il link' }] },
    aiChat: okChat({ action: 'lookup', url: 'il link che ti ho detto' }),
    ...gate(),
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.action, 'clarify');
});

await ok('resultContext: lookup riporta url, matched e nota fuori lista', () => {
  const ctx = resultContext({
    action: 'lookup', totale: 1, url: 'https://www.idealista.it/immobile/37361246/',
    matched: { portale: 'idealista', id: '37361246', tipo: 'fonte' },
    fuoriLista: true, motivoFuoriLista: 'affitto, non vendita',
    rows: [{ id: 'a2', prezzo: 82000 }],
  });
  assert.match(ctx, /"action":"lookup"/);
  assert.match(ctx, /37361246/);
  assert.match(ctx, /"fuoriLista":true/);
  assert.match(ctx, /affitto, non vendita/);
  assert.match(ctx, /"id":"a2"/);
  // Le altre azioni non si trascinano i campi del lookup.
  assert.ok(!resultContext({ action: 'filter', totale: 1, rows: [{ id: 'a1' }] }).includes('matched'));
});

console.log(`\n${n} test passati.`);