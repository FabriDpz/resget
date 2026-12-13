// Test delle azioni chat (core/chat-actions.mjs) e di aiChat (core/ai.mjs).
// Modulo puro: dati fixture, nessun LLM reale né server.
// Uso: node test-chat.mjs

import assert from 'node:assert';
import {
  normalizeAction, executeAction, chatPool, datasetSummary, matchFilter, compactRow,
  lookupByUrl, urlLookupCandidates, fuoriListaInfo, CHAT_ACTIONS,
} from './core/chat-actions.mjs';
import { aiChat, chatUrl } from './core/ai.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`✅ ${name}`); };

const ad = (over = {}) => ({
  id: 'x1', portale: 'subito', titolo: 'Bilocale da ristrutturare',
  descrizione: 'Appartamento con ascensore, libero subito. Trattabile.',
  comune: 'Bologna', zona: 'Bologna / Centro', prezzo: 120000, superficieMq: 60,
  prezzoMq: 2000, camere: 1, stato: 'da ristrutturare', ascensore: 'sì',
  esito: 'Escluso', esitoSma: 'Selezionato', url: 'https://example/x1',
  distanzaKm: 1.2, poi: { rank: 55 },
  flip: {
    candidato: true, roi: 24.5, margineNetto: 28000, maxOffer: 105000, maxOfferBase: 109000, scontoNegoziazionePct: 3.7, semaforo: 'verde', tipoLavori: 'ristrutturazione', costoLavori: 36000, arvTot: 190000,
    giorniDaAggiornamento: 200, keyword: ['trattabil'], motivoPool: 'Da ristrutturare',
  },
  ledger: { nuovo: false, ribassatoOggi: true, firstSeen: '2026-05-01' },
  ...over,
});

const data = {
  generatedAt: '2026-11-24T00:00:00Z',
  global: {
    ads: [
      ad({
        // URL confrontabili (D36) + fonte multi-portale: servono ai test del lookup.
        url: 'https://www.subito.it/annunci/111222333/',
        urlOrigine: 'https://www.wikicasa.it/immobili/444555666/',
        fonti: [{ portale: 'idealista', id: '37361246', url: 'https://www.idealista.it/immobile/37361246/' }],
      }),
      ad({ id: 'x2', comune: 'San Lazzaro di Savena', zona: 'San Lazzaro di Savena / Borgatella', prezzo: 129000, superficieMq: 75, prezzoMq: 1720, camere: 2, flip: { candidato: true, roi: 31, margineNetto: 40000, maxOffer: 118000, maxOfferBase: 120000, scontoNegoziazionePct: 1.7, semaforo: 'verde', giorniDaAggiornamento: 90, keyword: [] } }),
      ad({ id: 'x3', prezzo: 160000, stato: 'ottimo / ristrutturato', esito: 'Selezionato', flip: { candidato: false, motivoPool: 'stato senza margine', maxOffer: null, maxOfferBase: null, scontoNegoziazionePct: 0, giorniDaAggiornamento: 10, keyword: [] } }),
      ad({ id: 'x4', motivazione: 'Affitto, non vendita', prezzo: 600 }),
      ad({ id: 'x5', comune: 'Imola', zona: 'Imola / Centro', url: 'https://www.immobiliare.it/annunci/999888777/' }),
      ad({ id: 'x6', prezzo: 99000, superficieMq: 45, prezzoMq: 2200, camere: null, camereAI: 1, ascensore: '', flip: { candidato: true, roi: 12, margineNetto: 9000, maxOffer: 90000, maxOfferBase: 96000, scontoNegoziazionePct: 6.3, semaforo: 'giallo', giorniDaAggiornamento: 300, keyword: ['urgent'] } }),
    ],
  },
};

await ok('chatPool: esclude affitti, fuori comune e stati senza margine', () => {
  const ids = chatPool(data).map((a) => a.id).sort();
  assert.deepEqual(ids, ['x1', 'x2', 'x6']);
});

await ok('normalizeAction: azione sconosciuta → clarify (fail-closed)', () => {
  assert.equal(normalizeAction(null).action, 'clarify');
  assert.equal(normalizeAction({ action: 'drop-table' }).action, 'clarify');
  assert.equal(normalizeAction({ action: 'compare', ids: ['solo-uno'] }).action, 'clarify');
});

await ok('normalizeAction: filter pulisce numeri e stringhe', () => {
  const a = normalizeAction({ action: 'filter', prezzoMax: '130000', camereMin: 2, comune: ' San Lazzaro di Savena ', mqMin: 'abc', testo: 'x'.repeat(200) });
  assert.equal(a.prezzoMax, 130000);
  assert.equal(a.camereMin, 2);
  assert.equal(a.comune, 'San Lazzaro di Savena');
  assert.equal(a.mqMin, undefined);
  assert.equal(a.testo.length, 80);
});

await ok('normalizeAction: rank criterio ignoto → roi, n clampato', () => {
  const a = normalizeAction({ action: 'rank', criterio: 'inventato', n: 99 });
  assert.equal(a.criterio, 'roi');
  assert.equal(a.n, 10);
});

await ok('filter: prezzoMax + camereMin (camereAI come fallback)', () => {
  const res = executeAction(normalizeAction({ action: 'filter', prezzoMax: 130000, camereMin: 2 }), data);
  assert.equal(res.totale, 1);
  assert.equal(res.rows[0].id, 'x2');
  const res2 = executeAction(normalizeAction({ action: 'filter', prezzoMax: 100000 }), data);
  assert.deepEqual(res2.rows.map((r) => r.id), ['x6']); // camereAI=1 non blocca senza camereMin
});

await ok('filter: profilo SMA e testo ascensore', () => {
  const sma = executeAction(normalizeAction({ action: 'filter', profilo: 'SMA' }), data);
  assert.deepEqual(sma.rows.map((r) => r.id).sort(), ['x1', 'x2', 'x6']);
  // x6 ha ascensore: '' → il filtro lo esclude (campo mancante non passa).
  const asc = executeAction(normalizeAction({ action: 'filter', ascensore: 'sì' }), data);
  assert.deepEqual(asc.rows.map((r) => r.id).sort(), ['x1', 'x2']);
});

await ok('rank roi: ordinato desc, null esclusi', () => {
  const res = executeAction(normalizeAction({ action: 'rank', criterio: 'roi', n: 5 }), data);
  assert.deepEqual(res.rows.map((r) => r.id), ['x2', 'x1', 'x6']);
  assert.equal(res.rows[0].roi, 31);
});

await ok('rank pmq: crescente (più basso meglio)', () => {
  const res = executeAction(normalizeAction({ action: 'rank', criterio: 'pmq', n: 2 }), data);
  assert.deepEqual(res.rows.map((r) => r.id), ['x2', 'x1']);
});

await ok('rank con filtro: ROI solo sotto 100k', () => {
  const res = executeAction(normalizeAction({ action: 'rank', criterio: 'roi', n: 5, filtro: { prezzoMax: 100000 } }), data);
  assert.deepEqual(res.rows.map((r) => r.id), ['x6']);
});

await ok('compare: ids reali, missing segnalati, cards con descrizione troncata', () => {
  const res = executeAction(normalizeAction({ action: 'compare', ids: ['x1', 'x2', 'nope'] }), data);
  assert.equal(res.action, 'compare');
  assert.deepEqual(res.ids, ['x1', 'x2']);
  assert.deepEqual(res.missing, ['nope']);
  assert.equal(res.cards.length, 2);
  assert.ok(res.cards[0].descrizione.length <= 900);
});

await ok('compare senza id validi → clarify, nessuna esecuzione', () => {
  const res = executeAction(normalizeAction({ action: 'compare', ids: ['a', 'b'] }), data);
  assert.equal(res.action, 'clarify');
});

await ok('answer: scheda singola con motivazioni BIG/SMA', () => {
  const res = executeAction(normalizeAction({ action: 'answer', ids: ['x1'], domanda: 'perché escluso da BIG?' }), data);
  assert.equal(res.action, 'answer');
  assert.equal(res.cards.length, 1);
  assert.ok('motivazioneBig' in res.cards[0]);
});

await ok('compactRow: solo campi reali, niente descrizione', () => {
  const r = compactRow(chatPool(data)[0]);
  assert.equal(r.prezzo, 120000);
  assert.equal(r.roi, 24.5);
  assert.equal(r.scontoNegoziazionePct, 3.7);
  assert.ok(!('descrizione' in r));
});

await ok('datasetSummary: conteggi e zone deterministiche', () => {
  const s = datasetSummary(data);
  assert.equal(s.annunci, 3);
  assert.equal(s.prezzoMin, 99000);
  assert.equal(s.prezzoMax, 129000);
  assert.ok(s.zone.includes('Borgatella'));
  assert.equal(s.candidatiFlip, 3);
});

await ok('matchFilter: AND tra criteri, campo mancante non passa il filtro', () => {
  const a = ad({ distanzaKm: null });
  assert.equal(matchFilter(a, { distanzaMaxKm: 3 }), false);
  assert.equal(matchFilter(ad(), { zona: 'centro', prezzoMax: 120000 }), true);
});

// ------------------------------------------------ lookup per URL (D45)
await ok('urlLookupCandidates: URL puro, URL dentro una frase, tracker con redirect', () => {
  assert.deepEqual(urlLookupCandidates('https://www.idealista.it/immobile/37361246/'),
    ['https://www.idealista.it/immobile/37361246']);
  assert.deepEqual(urlLookupCandidates('individua l\'annuncio relativo a questo url: https://www.subito.it/annunci/111222333/?utm_source=x'),
    ['https://www.subito.it/annunci/111222333']);
  // Redirect di tracciamento: il path generico non è confrontabile (D36),
  // ma l'URL reale trasportato in detailPageUrl lo è.
  const tr = 'https://clk.thribee.com/click?detailPageUrl=https%3A%2F%2Fwww.wikicasa.it%2Fimmobili%2F444555666%2F';
  assert.deepEqual(urlLookupCandidates(tr), ['https://www.wikicasa.it/immobili/444555666']);
  // Nessun URL → array vuoto (fail-closed).
  assert.deepEqual(urlLookupCandidates('cerca un bilocale a bologna'), []);
  assert.deepEqual(urlLookupCandidates(''), []);
});

await ok('lookupByUrl: match su url principale, urlOrigine e fonti[].url', () => {
  const a = lookupByUrl('https://www.subito.it/annunci/111222333/', data);
  assert.equal(a.ok, true);
  assert.equal(a.totale, 1);
  assert.equal(a.hits[0].ad.id, 'x1');
  assert.equal(a.hits[0].matched.tipo, 'annuncio');

  const b = lookupByUrl('https://www.wikicasa.it/immobili/444555666/', data);
  assert.equal(b.totale, 1);
  assert.equal(b.hits[0].matched.tipo, 'annuncio');

  // Link di un portale secondario: l'annuncio non ha quell'URL come principale.
  const c = lookupByUrl('https://www.idealista.it/immobile/37361246/', data);
  assert.equal(c.totale, 1);
  assert.equal(c.hits[0].ad.id, 'x1');
  assert.equal(c.hits[0].matched.tipo, 'fonte');
  assert.equal(c.hits[0].matched.portale, 'idealista');
  assert.equal(c.hits[0].matched.id, '37361246');
});

await ok('lookupByUrl: perimetro tutti gli annunci (anche fuori lista operativa)', () => {
  // x5 è a Imola: fuori dal pool flip, ma il lookup lo trova comunque.
  const r = lookupByUrl('https://www.immobiliare.it/annunci/999888777/', data);
  assert.equal(r.totale, 1);
  assert.equal(r.hits[0].ad.id, 'x5');
  assert.equal(fuoriListaInfo(r.hits[0].ad).fuoriLista, true);
  // x1 è nel pool: nessuna nota.
  assert.deepEqual(fuoriListaInfo(chatPool(data).find((x) => x.id === 'x1')), { fuoriLista: false, motivoFuoriLista: '' });
});

await ok('lookupByUrl: senza match → ok, zero hit; senza URL → ok:false', () => {
  const r = lookupByUrl('https://www.portale-inesistente.it/annuncio/12345678/', data);
  assert.equal(r.ok, true);
  assert.equal(r.totale, 0);
  assert.deepEqual(r.hits, []);
  assert.equal(lookupByUrl('nessun link qui', data).ok, false);
});

await ok('normalizeAction: lookup accetta url/link/testo, vuoto → clarify', () => {
  assert.deepEqual(normalizeAction({ action: 'lookup', url: ' https://x.y/a/b/ ' }), { action: 'lookup', url: 'https://x.y/a/b/' });
  assert.equal(normalizeAction({ action: 'lookup', link: 'https://x.y/a/b/' }).url, 'https://x.y/a/b/');
  assert.equal(normalizeAction({ action: 'lookup', testo: 'che annuncio è https://x.y/a/b/ ?' }).url, 'che annuncio è https://x.y/a/b/ ?');
  assert.equal(normalizeAction({ action: 'lookup' }).action, 'clarify');
  assert.equal(normalizeAction({ action: 'lookup', url: '   ' }).action, 'clarify');
  assert.ok(CHAT_ACTIONS.includes('lookup'));
});

await ok('executeAction lookup: card reale, matched, nota fuori lista', () => {
  const res = executeAction(normalizeAction({ action: 'lookup', url: 'https://www.immobiliare.it/annunci/999888777/' }), data);
  assert.equal(res.action, 'lookup');
  assert.equal(res.totale, 1);
  assert.equal(res.rows.length, 1);
  assert.equal(res.card.id, 'x5');
  assert.equal(res.matched.tipo, 'annuncio');
  assert.equal(res.fuoriLista, true);
  assert.match(res.motivoFuoriLista, /fuori dai comuni radar \(Imola\)/);
  assert.match(res.commento, /fuori dalla lista operativa/);
});

await ok('executeAction lookup: annuncio in lista → nessuna nota, commento vuoto', () => {
  const res = executeAction(normalizeAction({ action: 'lookup', url: 'https://www.idealista.it/immobile/37361246/' }), data);
  assert.equal(res.action, 'lookup');
  assert.equal(res.card.id, 'x1');
  assert.equal(res.fuoriLista, false);
  assert.equal(res.motivoFuoriLista, '');
  assert.equal(res.commento, '');
});

await ok('executeAction lookup: nessun match → totale 0 + spiegazione deterministica', () => {
  const res = executeAction(normalizeAction({ action: 'lookup', url: 'https://altro.it/ann/123456/' }), data);
  assert.equal(res.action, 'lookup');
  assert.equal(res.totale, 0);
  assert.deepEqual(res.rows, []);
  assert.match(res.commento, /Nessun annuncio del dataset \(6 annunci, 2026-11-24T00:00:00Z\)/);
  assert.match(res.commento, /URL di tutte le fonti/);
});

await ok('executeAction lookup: URL non confrontabile → clarify', () => {
  const res = executeAction(normalizeAction({ action: 'lookup', url: 'non è un link' }), data);
  assert.equal(res.action, 'clarify');
  assert.match(res.domanda, /indirizzo completo/);
});

await ok('compare/answer: risolvono anche id fuori pool e id di fonte', () => {
  // x5 è fuori dal pool (Imola) ma resta confrontabile.
  const c = executeAction(normalizeAction({ action: 'compare', ids: ['x1', 'x5'] }), data);
  assert.deepEqual(c.ids, ['x1', 'x5']);
  assert.deepEqual(c.missing, []);
  // id di una fonte → annuncio genitore.
  const a = executeAction(normalizeAction({ action: 'answer', ids: ['37361246'] }), data);
  assert.equal(a.action, 'answer');
  assert.deepEqual(a.ids, ['x1']);
  // id inventato → segnalato, non eseguito.
  const m = executeAction(normalizeAction({ action: 'compare', ids: ['x1', 'inesistente'] }), data);
  assert.deepEqual(m.missing, ['inesistente']);
  assert.deepEqual(m.ids, ['x1']);
});

// ------------------------------------------------ aiChat (fetch mockato)
await ok('chatUrl: token-plan compatible-mode, ollama /chat/completions', () => {
  assert.equal(chatUrl({ provider: 'token-plan', baseUrl: 'https://x.example' }), 'https://x.example/compatible-mode/v1/chat/completions');
  assert.equal(chatUrl({ provider: 'ollama', baseUrl: 'http://localhost:11434/v1' }), 'http://localhost:11434/v1/chat/completions');
});

await ok('aiChat: JSON valido, history inoltrata, usage ritornata', async () => {
  const orig = globalThis.fetch;
  let seenBody = null;
  globalThis.fetch = async (url, opts) => {
    seenBody = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{"action":"filter","prezzoMax":130000}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) };
  };
  try {
    const cfg = { provider: 'token-plan', baseUrl: 'https://x.example', model: 'm', apiKey: 'k' };
    const msgs = [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }];
    const r = await aiChat(cfg, msgs);
    assert.equal(r.ok, true);
    assert.deepEqual(r.data, { action: 'filter', prezzoMax: 130000 });
    assert.deepEqual(seenBody.messages, msgs);
    assert.equal(r.usage.prompt_tokens, 10);
  } finally { globalThis.fetch = orig; }
});

await ok('aiChat: HTTP 401 → errore, mai throw', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => 'denied' });
  try {
    const r = await aiChat({ provider: 'deepseek', baseUrl: 'https://x', model: 'm', apiKey: 'k' }, [{ role: 'user', content: 'u' }]);
    assert.equal(r.ok, false);
    assert.match(r.error, /HTTP 401/);
  } finally { globalThis.fetch = orig; }
});

await ok('aiChat: content non-JSON con blocco JSON embedded → estratto', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'Ecco: {"action":"clarify","domanda":"cosa?"} fine' } }] }) });
  try {
    const r = await aiChat({ provider: 'ollama', baseUrl: 'http://x/v1', model: 'm' }, [{ role: 'user', content: 'u' }]);
    assert.equal(r.ok, true);
    assert.equal(r.data.action, 'clarify');
  } finally { globalThis.fetch = orig; }
});

await ok('aiChat: risposta senza JSON → ok:false', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'non ho capito' } }] }) });
  try {
    const r = await aiChat({ provider: 'ollama', baseUrl: 'http://x/v1', model: 'm' }, [{ role: 'user', content: 'u' }]);
    assert.equal(r.ok, false);
    assert.match(r.error, /JSON non valido/);
  } finally { globalThis.fetch = orig; }
});

console.log(`\n${n} test passati.`);