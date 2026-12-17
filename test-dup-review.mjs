import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('./site-src/app.js', import.meta.url), 'utf8');
function context() {
  const ctx = { scarti: {}, visitati: {} };
  vm.createContext(ctx);
  for (const f of ['dup-core', 'scarti-core']) vm.runInContext(fs.readFileSync(new URL(`./core/${f}.js`, import.meta.url), 'utf8'), ctx);
  ctx.DUP = ctx.RADAR_DUP; ctx.SC = ctx.RADAR_SCARTI;
  const start = source.indexOf('  function dupAdWithSources('), end = source.indexOf('  const dupReview =', start);
  assert.ok(start > 0 && end > start);
  vm.runInContext("const dupKey = (a) => `${a.portale}:${a.id}`;\n" + source.slice(start, end), ctx);
  return ctx;
}
const base = (extra = {}) => ({ id: 'target', portale: 'caasa', titolo: 'Bilocale in Via delle Fonti, 22',
  comune: 'Bologna', indirizzo: 'Via delle Fonti 22', prezzo: 149000, superficieMq: 60, camere: 1, piano: '2', ...extra });
const normalize = (M, a) => M.normalizzaAd(a, 'portale');
const twin = (extra = {}) => base({ id: '222222', portale: 'idealista', ...extra });
const origin = (extra = {}) => base({ idsOrigine: [{ portale: 'idealista', id: '222222' }], ...extra });
function report(ctx, ads) {
  const pool = ads.map((a) => normalize(ctx.DUP, a));
  return ctx.DUP.verificaDi(pool[0], pool);
}
await test('Fonti 22: cinque copie gia raggruppate; ricerca senza altre strade o numeri', () => {
  const { DUP: M } = context();
  const fixture = JSON.parse(fs.readFileSync(new URL('./test-fixtures/dup-fonti.json', import.meta.url), 'utf8'));
  const pool = M.corpus(fixture), a = pool.find((a) => a._fonte === 'global');
  const result = M.verificaDi(a, pool);
  assert.equal(result.raggruppati.length, 5); assert.equal(result.comprovati.length + result.sospetti.length, 0);
  const search = M.cercaTitoli([...pool,
    normalize(M, base({ id: 'wrong-road', titolo: 'Via delle Tovaglie 22', indirizzo: 'Via delle Tovaglie 22' })),
    normalize(M, base({ id: 'wrong-number', titolo: 'Via delle Fonti 222', indirizzo: 'Via delle Fonti 222' }))], 'via delle fonti 22');
  assert.equal(search.length, 3);
  assert.ok(search.every((r) => /fonti/i.test(r.ad.titolo) && !r.ad.id.startsWith('wrong')));
  assert.equal(M.cercaTitoli(pool, 'via delle').length, 0);
  // Opening any raw member keeps the same group context.
  const raw = pool.find((a) => a._fonte === 'portale');
  assert.equal(M.verificaDi(raw, pool).raggruppati.length, 5);
  // URL delle fonti gemelle esposto in normalizzaAd per la ricerca LIKE.
  assert.ok(a.fontiUrls.some((u) => /idealista\.it\/immobile\/37775451/.test(u)), 'fontiUrls mancante');
  assert.ok(M.cercaTitoli(pool, 'flatsearch.it/property/7806').some((r) => r.campo === 'url'), 'ricerca LIKE URL fonte fallita');
});
await test('indirizzo dal titolo: civici, suffissi e accenti; stesso stabile non prova identita', () => {
  const { DUP: M } = context();
  const a = normalize(M, base({ indirizzo: '' }));
  assert.equal(M.indirizzoVerifica(a).civic, '22');
  const proof = M.verificaIdentita(a, normalize(M, twin()));
  assert.equal(proof.stessoIndirizzo, true); assert.equal(proof.comprovata, false);
  const suffix = M.indirizzoVerifica(base({ indirizzo: 'Via delle Fonti 22/A' }));
  assert.equal(suffix.street, 'delle fonti'); assert.equal(suffix.civic, '22 a');
  assert.equal(M.cercaTitoli([normalize(M, base({ titolo: 'Via Nicolo Pisano 4' }))], 'Nicol\u00f2 Pisano 4').length, 1);
});
await test('ID origine e dati coerenti comprovano identita, mai una somiglianza del 100% da sola', () => {
  const { DUP: M } = context();
  assert.equal(M.verificaIdentita(normalize(M, origin()), normalize(M, twin())).comprovata, true);
  const sameTitle = M.verificaIdentita(normalize(M, base()), normalize(M, twin()));
  assert.equal(sameTitle.comprovata, false);
  assert.equal(M.similarity(normalize(M, base()), normalize(M, twin())), 1);
});
await test('contraddizioni note bloccano lo scarto anche con ID comune', () => {
  const { DUP: M } = context(), a = normalize(M, origin());
  for (const change of [ { piano: '3' }, { indirizzo: 'Via delle Fonti 24' }, { comune: 'Imola' },
    { camere: 2 }, { superficieMq: 80 }, { indirizzo: 'Via delle Tovaglie 22' },
    { titolo: 'Monolocale in Via delle Fonti 22' } ]) {
    const proof = M.verificaIdentita(a, normalize(M, twin(change)));
    assert.equal(proof.comprovata, false, JSON.stringify(change)); assert.ok(proof.conflitti.length);
  }
  for (const [left, right] of [[0, 1], ['terra', 'seminterrato'], ['rialzato', 'terra']]) {
    assert.equal(M.verificaIdentita(normalize(M, origin({ piano: left })), normalize(M, twin({ piano: right }))).comprovata, false);
  }
});
await test('foto: due hash distinti e dati compatibili; una foto o un hash ripetuto non bastano', () => {
  const { DUP: M } = context();
  const a = normalize(M, base({ mediaHashes: { sha: ['photo1', 'photo2'] } }));
  assert.equal(M.verificaIdentita(a, normalize(M, twin({ mediaHashes: { sha: ['photo1', 'photo2'] } }))).comprovata, true);
  assert.equal(M.verificaIdentita(a, normalize(M, twin({ mediaHashes: { sha: ['photo1', 'photo1'] } }))).comprovata, false);
});
await test('descrizioni: copia sostanziale con dati fisici, non testo corto o parole comuni', () => {
  const { DUP: M } = context();
  const text = 'Appartamento luminoso con soggiorno affacciato sul giardino condominiale, cucina separata, camera matrimoniale con doppia finestra e bagno finestrato. Pavimenti originali in marmo e parquet. La balconata segue il perimetro del soggiorno e della camera. Riscaldamento autonomo, doppi vetri, cantina di proprieta e posto auto condominiale. L\'immobile e libero al rogito e dispone di esposizione a sud ovest.';
  assert.equal(M.verificaIdentita(normalize(M, base({ descrizione: text })), normalize(M, twin({ descrizione: text }))).comprovata, true);
  assert.equal(M.verificaIdentita(normalize(M, base({ descrizione: 'Bilocale luminoso libero subito' })), normalize(M, twin({ descrizione: 'Bilocale luminoso libero subito' }))).comprovata, false);
});
await test('piano scarti da fonte visitata: propone solo copia comprovata e non modifica i registri', () => {
  const ctx = context(), mark = { data: '2026-12-10', url: '', titolo: 'Gia visitato' };
  ctx.visitati['idealista:222222'] = mark;
  const r = report(ctx, [origin(), twin(), base({ id: 'another-flat', piano: '3' })]);
  const before = JSON.stringify(ctx.visitati), plan = ctx.dupDiscardPlan(r);
  assert.equal(plan.length, 1); assert.equal(plan[0].ad.id, 'target');
  assert.match(plan[0].reason, /gia visitato/); assert.match(plan[0].reason, /idealista:222222/);
  assert.equal(JSON.stringify(ctx.visitati), before); assert.deepEqual(ctx.scarti, {});
});
await test('scarto precedente: conserva motivo, evita riscrittura di scartati e visitati', () => {
  const ctx = context();ctx.scarti['idealista:222222'] = { data: '2026-12-10', motivo: 'Vincolo verificato', categorie: ['vincoli'], prezzo: 149000 };
  const r = report(ctx, [origin(), twin()]);
  assert.match(ctx.dupDiscardPlan(r)[0].reason, /Motivo originale: Vincolo verificato/);
  ctx.scarti['caasa:target'] = { data: '2026-12-11' };assert.equal(ctx.dupDiscardPlan(r).length, 0);
  delete ctx.scarti['caasa:target'];ctx.visitati['caasa:target'] = { data: '2026-12-11' };assert.equal(ctx.dupDiscardPlan(r).length, 0);
});
await test('prezzo ribassato rispetto allo scarto richiede rivalutazione del motivo', () => {
  const ctx = context();ctx.scarti['idealista:222222'] = { data: '2026-12-10', motivo: 'Prezzo alto', categorie: ['prezzo'], prezzo: 170000 };
  assert.equal(ctx.dupDiscardPlan(report(ctx, [origin(), twin()])).length, 0);
});
await test('nessuna propagazione transitiva: la fonte marcata va confrontata con ogni destinazione', () => {
  const ctx = context();ctx.visitati['idealista:222222'] = { data: '2026-12-10' };
  const r = report(ctx, [origin({ piano: '' }), twin({ piano: '2' }), origin({ id: 'other', piano: '3' })]);
  const plan = ctx.dupDiscardPlan(r);
  assert.deepEqual([...plan.map((p) => p.ad.id)], ['target']);
});
await test('stati di gruppo coerenti per i portali grezzi; nessuna proposta duplicata', () => {
  const ctx = context(), fixture = JSON.parse(fs.readFileSync(new URL('./test-fixtures/dup-fonti.json', import.meta.url), 'utf8'));
  const pool = ctx.DUP.corpus(fixture), target = pool.find((a) => a._fonte === 'global');
  ctx.scarti[target.fontiChiavi.find((k) => k.startsWith('subito:'))] = { motivo: 'Gia gestito', data: '2026-12-10' };
  for (const ad of pool) assert.equal(ctx.dupMark(ad).kind, 'scarto');
  assert.equal(ctx.dupDiscardPlan(ctx.DUP.verificaDi(target, pool)).length, 0);
});

await test('gruppi grandi: scarto completo senza superare il limite API di 50 chiavi', async () => {
  const ctx = context(), calls = [];
  Object.assign(ctx, { RM: { normalizzaCategorie: (c) => c }, MOTIVO_MAX: 2000, saveScarti: () => {},
    marksPush: async (op) => { calls.push(op); return { ok: true }; } });
  const start = source.indexOf('  const scartaAd = '), end = source.indexOf('  // Aggiorna testo/categorie', start);
  vm.runInContext(source.slice(start, end) + '\nglobalThis.reject = scartaAd;', ctx);
  const a = base({ fonti: Array.from({ length: 60 }, (_, i) => ({ id: String(i), portale: 'replica' })) });
  const result = await ctx.reject(a, 'Duplicato comprovato', ['duplicato']);
  assert.equal(result.ok, true); assert.equal(Object.keys(ctx.scarti).length, 61);
  assert.equal(calls.length, 2); assert.ok(calls.every((op) => op.keys.length <= 50));
  assert.equal(new Set(calls.flatMap((op) => [...op.keys])).size, 61);
});
