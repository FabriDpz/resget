// Test motivi di scarto: il modulo ESM (core/motivi-scarto.mjs) e il gemello
// browser (core/motivi-scarto-core.js, UMD) devono comportarsi IDENTICAMENTE.
// Uso: node test-motivi-scarto.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';
import * as esm from './core/motivi-scarto.mjs';

const sandbox = {};
sandbox.window = sandbox;
sandbox.self = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(new URL('./core/motivi-scarto-core.js', import.meta.url), 'utf8'), sandbox);
const umd = sandbox.window.RADAR_MOTIVI;
assert.ok(umd && typeof umd.contaPerAffinamento === 'function', 'UMD non espone window.RADAR_MOTIVI');

let n = 0;
const both = (name, fn) => {
  for (const [tag, M] of [['esm', esm], ['umd', umd]]) {
    fn(M);
    n++;
    console.log(`✅ [${tag}] ${name}`);
  }
};

both('le categorie hanno id univoci e label non vuote', (M) => {
  const ids = M.CATEGORIE.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const c of M.CATEGORIE) assert.ok(c.label && c.hint && typeof c.aiuta === 'boolean', c.id);
});

both('la convenienza (prezzo) non è affinabile, le altre sì', (M) => {
  assert.equal(M.aiutaFiltro('prezzo'), false);
  assert.equal(M.aiutaFiltro('zona'), true);
  assert.equal(M.aiutaFiltro('inesistente'), false);
});

both('normalizzaCategorie: multi-select, stringa, id ignoti scartati', (M) => {
  assert.deepEqual(M.normalizzaCategorie(['zona', 'prezzo', 'zona']), ['zona', 'prezzo']);
  assert.deepEqual(M.normalizzaCategorie('piano, vincoli'), ['piano', 'vincoli']);
  assert.deepEqual(M.normalizzaCategorie('boh'), []);
  assert.deepEqual(M.normalizzaCategorie(null), []);
});

both('motivoAffinabile: serve testo minimo E una categoria utile', (M) => {
  assert.equal(M.motivoAffinabile({ categorie: ['zona'], testo: 'in realtà è a Vicenza' }), true);
  assert.equal(M.motivoAffinabile({ categorie: ['prezzo'], testo: 'in realtà è a Vicenza' }), false);
  assert.equal(M.motivoAffinabile({ categorie: ['zona'], testo: 'no' }), false);
  assert.equal(M.motivoAffinabile({ categorie: [], testo: 'in realtà è a Vicenza' }), false);
});

both('contaPerAffinamento: uno scarto senza testo resta nel totale ma non affina', (M) => {
  const conta = M.contaPerAffinamento([
    { categorie: ['zona'], testo: 'il comune dichiarato è sbagliato' },
    { categorie: ['zona'], testo: '' },
    { categorie: ['prezzo'], testo: 'troppo caro per la zona e i metri' },
  ]);
  assert.equal(conta.zona.totale, 2);
  assert.equal(conta.zona.affinabili, 1);
  assert.equal(conta.prezzo.totale, 1);
  assert.equal(conta.prezzo.affinabili, 0, 'la convenienza non deve mai affinare');
  assert.equal(conta.piano.totale, 0);
});

both('contaPerAffinamento: la convenienza non affina nemmeno insieme a una categoria utile', (M) => {
  const conta = M.contaPerAffinamento([
    { categorie: ['zona', 'prezzo'], testo: 'zona sbagliata e troppo caro per quello che è' },
  ]);
  assert.equal(conta.zona.affinabili, 1);
  assert.equal(conta.prezzo.affinabili, 0, '«prezzo» in classifica gonfierebbe la classifica');
});

both('classificaAffinamento: ordina per contributi affinabili', (M) => {
  const rows = M.classificaAffinamento([
    { categorie: ['piano'], testo: 'piano quarto senza ascensore' },
    { categorie: ['zona'], testo: 'in realtà è fuori radar a Vicenza' },
    { categorie: ['zona'], testo: 'quartiere sbagliato, troppo periferico' },
  ]);
  assert.equal(rows[0].id, 'zona');
  assert.equal(rows[0].affinabili, 2);
  assert.ok(rows.findIndex((r) => r.id === 'piano') > 0);
});

both('categorieDaTesto: la nota libera dell’agente produce categorie', (M) => {
  assert.ok(M.categorieDaTesto('bagno da rifare e impianti vecchi').includes('stato'));
  assert.ok(M.categorieDaTesto('quarto piano senza ascensore').includes('piano'));
  assert.deepEqual(M.categorieDaTesto(''), []);
});

// Guardia anti-typo: app.js accede al contratto per nome, quindi un refuso su un
// identificativo (AFFINIBILE/AFFINABILE) diventa `undefined` solo nel browser.
both('ogni RM.<nome> usato dal sito esiste nell’export', (M) => {
  const src = fs.readFileSync(new URL('./site-src/app.js', import.meta.url), 'utf8');
  const usati = new Set([...src.matchAll(/\bRM\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
  assert.ok(usati.size > 0, 'nessun uso di RM in app.js: regex da aggiornare');
  const ignoti = [...usati].filter((k) => !Object.prototype.hasOwnProperty.call(M, k));
  assert.deepEqual(ignoti, [], `app.js usa proprietà inesistenti in RADAR_MOTIVI: ${ignoti.join(', ')}`);
});

console.log(`\nTUTTI OK: ${n} test passati (ESM + UMD gemelli).`);