// Test scarti manuali: il modulo ESM (core/scarti.mjs) e il gemello browser
// (core/scarti-core.js, UMD) devono comportarsi IDENTICAMENTE.
// Uso: node test-scarti.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';
import * as esm from './core/scarti.mjs';

// Il gemello è UMD per il browser: lo eseguo in un contesto con window,
// esattamente come fa index.html (package "type": "module" → niente require).
const sandbox = {};
sandbox.window = sandbox; // nel browser self === window === globalThis
sandbox.self = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(new URL('./core/scarti-core.js', import.meta.url), 'utf8'), sandbox);
const umd = sandbox.window.RADAR_SCARTI;
assert.ok(umd && typeof umd.isScartato === 'function', 'UMD non espone window.RADAR_SCARTI');

const ad = (over = {}) => ({
  id: '8350002796292847678', portale: 'trovit',
  url: 'https://case.trovit.it/detail/trovit-IT-8350002796292847678',
  titolo: 'Appartamento (in realtà a Vicenza)', comune: 'Bologna',
  ...over,
});

let n = 0;
const both = (name, fn) => {
  for (const [tag, M] of [['esm', esm], ['umd', umd]]) {
    fn(M);
    n++;
    console.log(`✅ [${tag}] ${name}`);
  }
};

both('scartoKey: portale:id, vuota se manca un pezzo', (M) => {
  assert.equal(M.scartoKey({ portale: 'trovit', id: 'x1' }), 'trovit:x1');
  assert.equal(M.scartoKey({ portale: '', id: 'x1' }), '');
  assert.equal(M.scartoKey(null), '');
});

both('normUrl: via query/hash/slash finale, case-insensitive', (M) => {
  assert.equal(M.normUrl('https://case.trovit.it/detail/X/?utm=1#frag'), 'https://case.trovit.it/detail/x');
  assert.equal(M.normUrl(''), '');
});

both('isScartato: match per chiave principale', (M) => {
  const scarti = { 'trovit:8350002796292847678': { motivo: 'Vicenza', data: '2026-12-10', url: '', titolo: '' } };
  assert.equal(M.isScartato(ad(), scarti), true);
  assert.equal(M.isScartato(ad({ id: 'altro' }), scarti), false);
});

both('isScartato: annuncio multi-portale scartato se una fonte è scartata', (M) => {
  const scarti = { 'immobiliare:134672793': { motivo: 'già visto', data: '2026-12-10', url: '', titolo: '' } };
  const multi = ad({
    id: 'caasa-1715522980', portale: 'caasa',
    fonti: [{ portale: 'caasa', id: 'caasa-1715522980' }, { portale: 'immobiliare', id: '134672793' }],
  });
  assert.equal(M.isScartato(multi, scarti), true);
});

both('isScartato: match per URL normalizzato (id cambiato tra run)', (M) => {
  const scarti = { 'trovit:vecchio-id': { motivo: 'Vicenza', data: '2026-12-10', url: 'https://case.trovit.it/detail/trovit-IT-8350002796292847678/?utm=x', titolo: '' } };
  assert.equal(M.isScartato(ad(), scarti), true);
  assert.equal(M.isScartato(ad({ url: 'https://case.trovit.it/detail/altro' }), scarti), false);
});

both('isScartato: registro vuoto/invalido → mai scartato (fail-closed)', (M) => {
  assert.equal(M.isScartato(ad(), {}), false);
  assert.equal(M.isScartato(ad(), null), false);
  assert.equal(M.isScartato(null, { 'trovit:x': {} }), false);
});

both('normalizeScarti: entry malformed ignorate, campi troncati', (M) => {
  const raw = {
    'trovit:x1': { motivo: 'm'.repeat(300), data: '2026-12-10extra', url: 'https://x.it/a', titolo: 't' },
    'senza-due-punti': { motivo: 'no' },
    'trovit:x2': 'stringa-invece-di-oggetto',
    'trovit:x3': null,
  };
  const out = M.normalizeScarti(raw);
  assert.deepEqual(Object.keys(out), ['trovit:x1']);
  assert.equal(out['trovit:x1'].motivo.length, 200);
  assert.equal(out['trovit:x1'].data.length, 10);
  assert.deepEqual(M.normalizeScarti(null), {});
  assert.deepEqual(M.normalizeScarti([]), {});
});

both('chiaviAd: principale + fonti, senza duplicati', (M) => {
  const multi = ad({ fonti: [{ portale: 'trovit', id: '8350002796292847678' }, { portale: 'immobiliare', id: '134' }] });
  assert.deepEqual(M.chiaviAd(multi), ['trovit:8350002796292847678', 'immobiliare:134']);
});

// isMarcato: nome neutro usato dal registro "visitati" (app.js). Deve essere
// esattamente isScartato, così i tre registri locali condividono le chiavi
// senza condividerne il significato (scarto = rifiuto, visitato = già visto).
both('isMarcato: alias neutro di isScartato sul registro passato', (M) => {
  assert.equal(typeof M.isMarcato, 'function', 'isMarcato non esportato');
  const registro = { 'trovit:8350002796292847678': { motivo: '', data: '2026-12-10', url: '', titolo: '' } };
  assert.equal(M.isMarcato(ad(), registro), true);
  assert.equal(M.isMarcato(ad({ id: 'altro' }), registro), false);
  assert.equal(M.isMarcato(ad(), {}), false);
  assert.equal(M.isMarcato(ad(), null), false);
  // Il registro dei visitati non deve mai leggere gli scarti reali: sono oggetti distinti.
  assert.equal(M.isMarcato(ad(), { 'trovit:x': {} }), false);
});

console.log(`\nTUTTI OK: ${n} test passati (ESM + UMD gemelli).`);