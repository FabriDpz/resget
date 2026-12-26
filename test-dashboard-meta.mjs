import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const src = fs.readFileSync(new URL('./site-src/app.js', import.meta.url), 'utf8');
function extract(name) {
  let start = src.indexOf(`function ${name}(`);
  if (start < 0) start = src.indexOf(`const ${name} = (`);
  assert.ok(start >= 0, name);
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw Error(name);
}
function context(ads = [], byKey = {}, visited = []) {
  const ctx = { D: { global: { ads } }, PIPE: { byKey },
    isVisitato: (a) => visited.includes(a.id), esc: (s) => String(s).replaceAll('"', '&quot;'),
    pipePush: (op) => { ctx.lastPush = op; }, pipeCacheSave: () => { ctx.saved = true; } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(new URL('./core/scarti-core.js', import.meta.url), 'utf8'), ctx);
  ctx.SC = ctx.RADAR_SCARTI;
  vm.runInContext(src.slice(src.indexOf('const allColliAds ='), src.indexOf('const profName =')), ctx);
  // Stessi helper di cache usati da app.js: chiaviDi/flagsAd sono WeakMap su
  // oggetti, quindi restano locali al contesto VM creato per ogni test.
  vm.runInContext(`
    const flagsCache = new WeakMap();
    const flagsAd = (a) => { let f = flagsCache.get(a); if (!f) { f = {}; flagsCache.set(a, f); } return f; };
    const chiaviDi = (a) => { if (!a || typeof a !== 'object') return SC.chiaviAd(a); const f = flagsAd(a);
      if (f.chiavi === undefined) f.chiavi = SC.chiaviAd(a); return f.chiavi; };
  `, ctx);
  vm.runInContext(['pipeVoce', 'pipelineKeys', 'pipelineRows', 'pipeClearLocal', 'pipeElimina', 'portalFreshnessHtml'].map(extract).join('\n') + '\n' +
    src.match(/const vocePipeline = .*;/)[0], ctx);
  return ctx;
}
await test('Griglia: contattato e fasi successive mostrano Selezionato anche senza selezione automatica', () => {
  const ctx = context();
  ctx.PIPE_FASI = ['selezionato', 'contattato', 'appuntamento', 'visitato', 'offerta', 'risposta', 'chiuso'];
  ctx.isAccettato = () => false;
  ctx.badge = (label) => `<span>${label}</span>`;
  vm.runInContext(extract('haSelezioneUmana') + '\n' + extract('selezionatoBadge'), ctx);
  for (const fase of ctx.PIPE_FASI.slice(1)) {
    const ad = { id: fase, portale: 'p', esito: 'Escluso' };
    ctx.PIPE.byKey['p:' + fase] = { fase };
    assert.match(ctx.selezionatoBadge(ad), /Selezionato/, fase);
    assert.match(ctx.selezionatoBadge({ _pipeEntry: { fase } }), /Selezionato/, 'fuori radar: ' + fase);
  }
  assert.equal(ctx.selezionatoBadge({ id: 'missing', portale: 'p' }), '');
  assert.equal(ctx.selezionatoBadge({ _pipeEntry: { fase: 'non-valida' } }), '');
  for (const field of ['esito', 'esitoSma', 'esitoMic']) {
    assert.equal(ctx.selezionatoBadge({ [field]: 'Selezionato' }), '', 'selezione automatica senza valutazione: ' + field);
  }
  assert.equal(ctx.selezionatoBadge({ _pipeEntry: { fase: 'contattato', origine: 'agente' } }), '');
  assert.match(ctx.selezionatoBadge({ _pipeEntry: { fase: 'contattato', origine: 'manuale' } }), /Selezionato/);
  ctx.isAccettato = () => true;
  ctx.voceAccettato = () => ({ entry: { data: '2026-12-20' } });
  assert.match(ctx.selezionatoBadge({}), /selezionato/);
  ctx.isAccettato = () => false;
  const ad = { id: 'edit', portale: 'p' };
  assert.equal(ctx.selezionatoBadge(ad), '');
  ctx.PIPE.byKey['p:edit'] = { fase: 'contattato' };
  ctx.ad = ad;
  vm.runInContext('flagsCache.delete(ad)', ctx);
  assert.match(ctx.selezionatoBadge(ad), /Selezionato/, 'aggiornamento della fase dopo invalidazione cache');
});
await test('Pipeline: una riga per immobile con fonti replicate e visitati senza pipeline', () => {
  const a = { id: '1', portale: 'p', url: 'https://p.test/annunci/1', fonti: [{ id: '2', portale: 'q' }] };
  const ctx = context([a, { id: '3', portale: 'p' }], JSON.parse(JSON.stringify({
    'p:1': { url: a.url, fase: 'contattato' }, 'q:2': { url: a.url, fase: 'contattato' },
  })), ['3']);
  assert.equal(ctx.pipelineRows().length, 2);
  // Badge and table use the same row function, independent of persisted key count.
  assert.match(src, /VIEW_LABELS\.pipeline, pipelineRows\(\)\.length/);
});
await test('Pipeline: orfani riletti dal JSON non duplicati; rimozione copre tutte le repliche', () => {
  const url = 'https://p.test/annunci/123';
  const ctx = context([], JSON.parse(JSON.stringify({ 'p:1': { url }, 'q:2': { url: url + '?tracking=1' },
    'r:3': { url: '', titolo: 'Stesso titolo' }, 'r:4': { url: '', titolo: 'Stesso titolo' },
    'r:5': { url: 'https://tracker.test/click' }, 'r:6': { url: 'https://tracker.test/click' } })));
  const rows = ctx.pipelineRows();
  assert.equal(rows.length, 5); // Empty URLs and generic tracking URLs never imply identity.
  ctx.pipeElimina(rows[0]);
  assert.deepEqual([...ctx.lastPush.keys].sort(), ['p:1', 'q:2']);
  assert.equal(Object.keys(ctx.PIPE.byKey).length, 4); assert.equal(ctx.saved, true);
});
await test('Pipeline: annuncio riconosciuto anche via URL; nessuna riga orfana aggiuntiva', () => {
  const url = 'https://p.test/annunci/123';
  const ctx = context([{ id: 'new', portale: 'p', url }], { 'p:old': { url } });
  assert.equal(ctx.pipelineRows().length, 1);
  assert.equal(ctx.pipelineRows()[0].id, 'new');
  ctx.pipeElimina(ctx.pipelineRows()[0]);
  assert.deepEqual([...ctx.lastPush.keys].sort(), ['p:new', 'p:old']);
});
await test('eta dati: recente, obsoleto, data mancante o futura; orario italiano nel titolo', () => {
  const ctx = context(), now = Date.parse('2026-12-14T12:00:00Z');
  const recent = ctx.portalFreshnessHtml({ observedAt: '2026-12-14T10:00:00Z' }, now);
  assert.match(recent, /2 ore fa/); assert.doesNotMatch(recent, /oltre 72 ore/); assert.match(recent, /11:00:00/);
  assert.match(ctx.portalFreshnessHtml({ observedAt: '2026-12-11T12:00:00Z' }, now), /oltre 72 ore/);
  for (const observedAt of [null, '', 'bad', '2027-01-01']) assert.match(ctx.portalFreshnessHtml({ observedAt }, now), /non disponibile/);
  assert.match(src, /Sito generato/);
});
