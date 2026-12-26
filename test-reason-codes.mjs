// Test codici stabili dei motivi: il modulo ESM (core/reason-codes.mjs) e il
// gemello browser (core/reason-codes-core.js, UMD) devono comportarsi
// IDENTICAMENTE, regola per regola e nell'ordine.
// Uso: node test-reason-codes.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';
import * as esm from './core/reason-codes.mjs';

const sandbox = {};
sandbox.window = sandbox;
sandbox.self = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(new URL('./core/reason-codes-core.js', import.meta.url), 'utf8'), sandbox);
const umd = sandbox.window.RADAR_REASON_CODES;
assert.ok(umd && typeof umd.reasonCodes === 'function', 'UMD non espone window.RADAR_REASON_CODES');

let n = 0;
const both = (name, fn) => {
  for (const [tag, M] of [['esm', esm], ['umd', umd]]) {
    fn(M);
    n++;
    console.log(`✅ [${tag}] ${name}`);
  }
};

// Un caso per ogni forma coperta dal catalogo: se una regola UMD divergesse
// dall'ESM (id o ordine) il confronto qui sotto fallirebbe.
const CAMPIONE = [
  'Comune non ammesso: Ferrara',
  'Provincia MI dichiarata nel titolo',
  'Fuori provincia BO: Imola',
  'Comune reale Bologna: il titolo contraddice',
  'Comune reale Casalecchio: apertura di annuncio',
  'Comune reale Bologna: la descrizione contraddice',
  'Immobile all\'estero',
  'Zona esclusa: Savena',
  'Località esclusa: Calderara',
  'Troppo distante dal centro abitato',
  'Coordinate non disponibili',
  'Seminterrato: interrato',
  'Piano 4° senza ascensore',
  'Residenza non consentita',
  'Da demolire e ricostruire',
  'Tipologia non residenziale: garage',
  'Locale commerciale',
  'Uso dichiarato non residenziale',
  'Residenziale solo ipotetico',
  'Spazio grezzo al grezzo',
  'Nuda proprietà',
  'Immobile locato',
  'Quota 50%',
  'Usufrutto parziale',
  'Abitabilità negata',
  'Uso dichiarato non abitativo',
  'Annuncio di affitto / locazione',
  'Asta giudiziaria: procedura',
  'Trattativa riservata',
  'Prezzo non dichiarato',
  'Prezzo non verificabile',
  'Prezzo > 170.000 €',
  'Descrizione assente o troncata',
  'Stato: da demolire',
  'Stato "Ottimo": nessun margine',
  'Ristrutturazione già eseguita',
  'Rank POI insufficiente',
  'Camere discordanti tra titolo e descrizione',
  'Open space: camera non separata',
  'Camere non documentate',
  'Monolocale: nessuna camera separata',
  'MIC: 2 camere separate',
  'Superficie 39 m² < 45 m²',
  'Monolocale: minimo 2 locali',
  'Bilocale non convertibile in trilocale',
  'Planimetria: 2 camere da letto reali',
  'Camere da letto reali: 0',
  'Camere da letto: 1 (verificate dall\'AI)',
  'Camere da letto: 3',
  'Camere da letto: 2 (esattamente quanto dichiarato)',
  'Mancano 3 criteri hard: Garage / posto auto, Cantina',
  'Tutti i criteri verificabili soddisfatti; non valutabile: Stazione = 500 m',
  'Motivo nuovo mai visto prima',
];

both('ogni regola: stessa mappatura ESM e UMD, nello stesso ordine', (M) => {
  for (const s of CAMPIONE) {
    assert.equal(M.reasonFor(s), esm.reasonFor(s), `reasonFor: ${s}`);
    assert.deepEqual(M.reasonCodes(s), esm.reasonCodes(s), `reasonCodes: ${s}`);
  }
});

both('il campione copre tutti i codici del catalogo', (M) => {
  const ids = new Set(CAMPIONE.map((s) => M.reasonFor(s)).filter(Boolean));
  for (const id of ['comune-whitelist', 'provincia-fuori', 'comune-contraddetto', 'comune-fuori-testo',
    'estero', 'zona-esclusa', 'localita-fuori-mano', 'distanza-o-area', 'seminterrato',
    'piano-alto-no-ascensore', 'no-residenza', 'demolizione', 'non-residenziale',
    'ipotetico-residenziale', 'nuda-proprieta', 'locato', 'quota-parziale', 'abitabilita-negata',
    'affitto', 'asta', 'prezzo-nota', 'tetto-prezzo', 'scheda-valutabile', 'stato-flip-inutile',
    'poi-rank', 'camere-precedenza', 'camera-non-separata', 'camere-min-max', 'min-superficie',
    'min-locali', 'bilocale-convertibile', 'abitazione-hard']) {
    assert.ok(ids.has(id), `codice mancante in RADAR_REASON_CODES: ${id}`);
  }
});

both('reasonFor: le forme specifiche precedono le generiche', (M) => {
  assert.equal(M.reasonFor('Comune non ammesso: Ferrara'), 'comune-whitelist');
  assert.equal(M.reasonFor('Coordinate non disponibili'), 'distanza-o-area');
  assert.equal(M.reasonFor('Piano 4° senza ascensore'), 'piano-alto-no-ascensore');
  assert.equal(M.reasonFor('Prezzo > 170.000 €'), 'tetto-prezzo');
  assert.equal(M.reasonFor('Monolocale: minimo 2 locali'), 'min-locali');
  assert.equal(M.reasonFor('MIC: 2 camere separate'), 'camere-min-max');
  assert.equal(M.reasonFor('Superficie 39 m² < 45 m²'), 'min-superficie');
  assert.equal(M.reasonFor('Bilocale non convertibile in trilocale'), 'bilocale-convertibile');
});

both('reasonFor: la nota informativa bilocali non produce codice', (M) => {
  assert.equal(M.reasonFor('Bilocale con 2 camere da letto reali: idoneo'), null);
  assert.equal(M.reasonFor('Bilocale convertibile in trilocale: idoneo'), null);
});

both('reasonCodes: motivazione composita, duplicati dedotti, sentinella ignorata', (M) => {
  assert.deepEqual(M.reasonCodes('Tutti i criteri soddisfatti'), []);
  assert.deepEqual(M.reasonCodes(''), []);
  assert.deepEqual(
    M.reasonCodes('Seminterrato; Prezzo > 130.000 €; Seminterrato'),
    ['seminterrato', 'tetto-prezzo'],
  );
  assert.deepEqual(
    M.reasonCodes('Bilocale con 2 camere da letto reali; Superficie 40 m² < 45 m²'),
    ['min-superficie'],
  );
});

both('reasonCodes: le forme ignote restano tracciabili (non-mappata)', (M) => {
  const out = M.reasonCodes('Motivo nuovo mai visto prima');
  assert.equal(out.length, 1);
  assert.ok(out[0].startsWith('non-mappata:Motivo nuovo'), out[0]);
});

both('reasonCodes: stessa risposta ESM e UMD su un campione composito', (M) => {
  const samples = [
    'Zona esclusa: Savena',
    'Annuncio di affitto / locazione',
    'Asta giudiziaria: procedura',
    'Camere discordanti tra titolo e descrizione',
    'Camere non documentate',
    'Immobile all\'estero',
    'Stato: da demolire',
  ];
  for (const s of samples) {
    assert.deepEqual(M.reasonCodes(s), esm.reasonCodes(s), s);
    assert.equal(M.reasonFor(s), esm.reasonFor(s), s);
  }
});

// Guardia anti-typo: app.js accede al contratto per nome.
both('ogni RC.<nome> usato dal sito esiste nell’export', (M) => {
  const src = fs.readFileSync(new URL('./site-src/app.js', import.meta.url), 'utf8');
  const usati = new Set([...src.matchAll(/\bRC\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
  const ignoti = [...usati].filter((k) => !Object.prototype.hasOwnProperty.call(M, k));
  assert.deepEqual(ignoti, [], `app.js usa proprietà inesistenti in RADAR_REASON_CODES: ${ignoti.join(', ')}`);
});

console.log(`\nTUTTI OK: ${n} test passati (ESM + UMD gemelli).`);
