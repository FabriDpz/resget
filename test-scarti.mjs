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

// D36 — i redirect di tracciamento (path generico, identità solo nella query)
// non devono partecipare al match per URL: marcavano centinaia di annunci.
both('urlConfrontabile: tracker generici esclusi, URL reali mantenute', (M) => {
  assert.equal(M.urlConfrontabile('https://www.caasa.it/ClickTag?id=1715747430&c=37006'), '');
  assert.equal(M.urlConfrontabile('https://clk.thribee.com/click?brand=2&country=it'), '');
  assert.equal(M.urlConfrontabile('https://case.trovit.it/detail/trovit-IT-123/?utm=x'), 'https://case.trovit.it/detail/trovit-IT-123'.toLowerCase());
  assert.equal(M.urlConfrontabile('https://www.idealista.it/immobile/35084504/'), 'https://www.idealista.it/immobile/35084504');
  // 1 segmento ma con ID numerico: confrontabile (es. /1254967-appartamento)
  assert.equal(M.urlConfrontabile('https://www.toscano.it/1254967-appartamento-via-podgora'), 'https://www.toscano.it/1254967-appartamento-via-podgora');
  assert.equal(M.urlConfrontabile('ftp://x.it/a/b'), '');
  assert.equal(M.urlConfrontabile('non-una-url'), '');
  assert.equal(M.urlConfrontabile(''), '');
});

both('isScartato: entry con URL tracker NON marca altri annunci (D36)', (M) => {
  // Voce salvata per chiave caasa con url=redirect ClickTag: l'annuncio originale
  // resta scartato per chiave, ma nessun altro annuncio con la stessa forma di
  // URL di tracciamento deve risultare scartato.
  const scarti = {
    'caasa:caasa-1712377456': { motivo: '', data: '2026-12-11', url: 'https://www.caasa.it/ClickTag?id=1715747430', titolo: '' },
  };
  const stesso = ad({ id: 'caasa-1712377456', portale: 'caasa', url: 'https://www.caasa.it/ClickTag?id=1715747430' });
  const altroAnnuncio = ad({ id: 'mitula-X', portale: 'mitula', url: 'https://clk.thribee.com/click?brand=2&pageViewId=999' });
  const conFonteTracker = ad({
    id: 'wikicasa:1', portale: 'wikicasa', url: 'https://www.wikicasa.it/annuncio/12345',
    fonti: [{ portale: 'caasa', id: 'caasa-999', url: 'https://www.caasa.it/ClickTag?id=ALTRO' }],
  });
  assert.equal(M.isScartato(stesso, scarti), true, 'per chiave');
  assert.equal(M.isScartato(altroAnnuncio, scarti), false, 'tracker diverso non deve fare match');
  assert.equal(M.isScartato(conFonteTracker, scarti), false, 'fonte con altro ClickTag non deve fare match');
});

both('voceMarcato: risolve la voce per chiave poi per URL confrontabile (D36)', (M) => {
  const scarti = {
    'trovit:vecchio-id': { motivo: 'Vicenza', data: '2026-12-10', url: 'https://case.trovit.it/detail/trovit-IT-8350002796292847678/?utm=x', titolo: '' },
    'caasa:c1': { motivo: 'x', data: '2026-12-11', url: 'https://www.caasa.it/ClickTag?id=1', titolo: '' },
  };
  // Per chiave
  assert.equal(M.voceMarcato(ad({ id: 'vecchio-id' }), scarti).chiave, 'trovit:vecchio-id');
  // Per URL (id cambiato tra run)
  const v = M.voceMarcato(ad(), scarti);
  assert.equal(v.chiave, 'trovit:vecchio-id');
  assert.equal(v.entry.motivo, 'Vicenza');
  // Tracker: nessuna voce risolta per URL, ma la chiave sì
  assert.equal(M.voceMarcato(ad({ id: 'altro', url: 'https://www.caasa.it/ClickTag?id=2' }), scarti), null);
  assert.equal(M.voceMarcato(ad({ id: 'c1', portale: 'caasa' }), scarti).chiave, 'caasa:c1');
  assert.equal(M.voceMarcato(ad(), {}), null);
  assert.equal(M.voceMarcato(null, scarti), null);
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