import test from 'node:test';
import assert from 'node:assert/strict';
import { applyListingChecks, applyClusterAvailability, freshCheck, selectedForCheck, originsForCheck, CHECK_TTL_MS } from './core/listing-checks.mjs';
import { classifyListingPage } from './core/verify-source.mjs';
import { deduplicate, originKeyFromUrl } from './core/dedup.mjs';

const now = Date.parse('2026-12-20T17:00:00Z');
const check = (esito, overrides = {}) => ({ esito, verificatoIl: new Date(now - 1000).toISOString(), ...overrides });
const page = (overrides = {}) => ({ status: 200, url: 'https://www.immobiliare.it/annunci/12345/', body: 'Descrizione appartamento in vendita. '.repeat(15), ...overrides });

test('verifica: blocchi, risposte vuote e tracker guasti non sono annunci vivi o rimossi', () => {
  for (const data of [page({ status: 403 }), page({ status: 429 }), page({ status: 0 }), page({ body: '' }),
    page({ body: 'Access Denied 404' }), page({ status: 404, url: 'https://clk.thribee.com/click' }),
    page({ url: 'https://pisos.mitula.com/botalert' })]) assert.equal(classifyListingPage(data).esito, 'sconosciuto');
  assert.equal(classifyListingPage(page()).esito, 'vivo');
  assert.equal(classifyListingPage(page({ status: 404 })).esito, 'morto');
  assert.equal(classifyListingPage(page({ status: 410 })).esito, 'morto');
  assert.equal(classifyListingPage(page({ body: 'Questo annuncio non è più disponibile' })).esito, 'morto');
  assert.equal(classifyListingPage(page({ url: 'https://www.casa.it/' })).esito, 'morto');
});

test('verifica: MIC e portali diretti sono inclusi; cache scaduta o futura non valida', () => {
  for (const k of ['esito', 'esitoSma', 'esitoMic', 'esitoColli']) assert.equal(selectedForCheck({ [k]: 'Selezionato' }), true);
  assert.equal(selectedForCheck({ esito: 'Escluso' }), false);
  assert.deepEqual(originsForCheck({ portale: 'casait', id: '1', idsOrigine: [{ portale: 'Casa.it', id: '1' }] }), []);
  assert.equal(originsForCheck({ portale: 'mitula', id: 'm', idsOrigine: [{ portale: 'Casa.it', id: '1' }] }).length, 1);
  assert.equal(freshCheck(check('vivo'), now), true);
  assert.equal(freshCheck(check('vivo', { verificatoIl: new Date(now - CHECK_TTL_MS).toISOString() }), now), false);
  assert.equal(freshCheck(check('vivo', { verificatoIl: '2027-01-01' }), now), false);
});

test('cache: alias fonte, esito piu recente, destinazione e scadenza applicati prima del dedup', () => {
  const ad = { portale: 'casait', id: '1', url: 'https://www.casa.it/immobili/1/' };
  applyListingChecks([ad], { 'Casa.it|1': check('morto') }, {}, now);
  assert.equal(ad.verificaOrigine.esito, 'morto');
  applyListingChecks([ad], { 'casait|1': check('vivo', { verificatoIl: new Date(now).toISOString() }) }, {}, now);
  assert.equal(ad.verificaOrigine.esito, 'vivo');
  applyListingChecks([ad], {}, {}, now + CHECK_TTL_MS + 1);
  assert.equal(ad.verificaOrigine.esito, 'sconosciuto');
  const agg = { portale: 'mitula', id: 'a', url: 'https://clk.thribee.com/click?id=a' };
  applyListingChecks([agg], { 'mitula|a': check('vivo', { urlVerificata: agg.url, urlFinale: ad.url }) }, {
    unavailable: [{ url: ad.url, verificatoIl: new Date(now).toISOString(), nota: 'Verifica utente' }],
  }, now);
  assert.equal(agg.verificaOrigine.esito, 'morto', 'un vecchio vivo del tracker non prevale sulla rimozione della destinazione');
});

test('dedup: stessa destinazione risolta fonde anche con dati discordanti e conserva le fonti', () => {
  const a = { portale: 'caasa', id: 'a', prezzo: 115000, superficieMq: 34, comune: 'Bologna', zona: 'Malpighi', url: 'https://www.caasa.it/ClickTag?id=a' };
  const b = { portale: 'mitula', id: 'b', prezzo: 125000, superficieMq: 35, comune: 'Bologna', zona: 'Cirenaica', url: 'https://clk.thribee.com/click?id=b' };
  const final = 'https://www.immobiliare.it/annunci/135355883/';
  applyListingChecks([a,b], { 'caasa|a': check('vivo', { urlFinale: final }), 'mitula|b': check('vivo', { urlFinale: final + '?utm_source=test' }) }, {}, now);
  const merged = deduplicate([a,b]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].fonti.length, 2);
  assert.equal(originKeyFromUrl(merged[0].winner.urlOrigine), 'immobiliare:135355883');
});

test('rimozione segnalata: resta valida finche una nuova verifica positiva conferma la riattivazione', () => {
  const ad = { portale: 'casait', id: '1', url: 'https://www.casa.it/immobili/1/' };
  const later = now + 2 * CHECK_TTL_MS;
  const reviews = { unavailable: [{ url: ad.url, verificatoIl: new Date(now).toISOString() }] };
  applyListingChecks([ad], { 'casait|1': check('sconosciuto', { verificatoIl: new Date(later).toISOString() }) }, reviews, later);
  assert.equal(ad.verificaOrigine.esito, 'morto');
  applyListingChecks([ad], { 'casait|1': check('vivo', { verificatoIl: new Date(later).toISOString() }) }, reviews, later);
  assert.equal(ad.verificaOrigine.esito, 'vivo');
});

test('dedup: gruppi con piu origini non si sovrascrivono; gli stessi prezzi non bastano', () => {
  const a = { portale: 'flatsearch', id: 'a', prezzo: 100000, idsOrigine: [{ portale: 'casa.it', id: '1' }, { portale: 'idealista', id: '2' }] };
  const b = { portale: 'casait', id: '1', prezzo: 200000 };
  const c = { portale: 'idealista', id: '2', prezzo: 300000 };
  assert.equal(deduplicate([a,b,c]).length, 1);
  assert.equal(deduplicate([{ ...b, superficieMq: 34, comune: 'Bologna' }, { ...c, prezzo: b.prezzo, superficieMq: 34, comune: 'Bologna' }]).length, 2);
});

test('dedup: fonte viva prevale su quella rimossa senza perdere identita e contatti', () => {
  const a = { portale: 'casait', id: '1', url: 'https://www.casa.it/immobili/1/', verificaOrigine: check('morto'), telefono: '051123456' };
  const b = { portale: 'trovacasa', id: 'b', url: 'https://www.trovacasa.it/annunci/bo-tc-1-2', idsOrigine: [{ portale: 'casait', id: '1' }], verificaOrigine: check('vivo') };
  const [cluster] = deduplicate([a,b]);
  assert.equal(cluster.winner.portale, 'trovacasa');
  assert.equal(cluster.winner.telefono, a.telefono);
  assert.equal(cluster.fonti.find(f => f.portale === 'casait').verificaOrigine.esito, 'morto');
  const pending = deduplicate([a, { ...b, verificaOrigine: check('sconosciuto') }])[0];
  assert.equal(pending.winner.alternativaDaVerificare, true, 'una fonte alternativa non verificata non basta a riattivare un annuncio rimosso');
  const rawSources = [structuredClone(a), structuredClone(b)];
  applyClusterAvailability(rawSources, [pending]);
  assert.ok(rawSources.every((source) => source.alternativaDaVerificare));
  applyClusterAvailability(rawSources, [cluster]);
  assert.ok(rawSources.every((source) => !source.alternativaDaVerificare));
  const rich = { ...a, descrizione: 'Descrizione verificata dell’immobile. '.repeat(20), verificaOrigine: check('sconosciuto') };
  const informed = deduplicate([rich, b])[0];
  assert.equal(informed.winner.descrizione, rich.descrizione);
  assert.equal(informed.winner.urlOrigine, b.url);
  assert.equal(informed.winner.verificaOrigine.esito, 'vivo');
});
