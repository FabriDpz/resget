// Test della coda di revisione degli scarti automatici (D56): campionamento
// riproducibile, esito tipizzato SENZA effetti collaterali, funnel aggregato e
// view/op nuova dell'API admin. Tutto locale su node:sqlite (nessuna rete/D1),
// applicando le migrazioni reali di migrations/ — 0012 compresa.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { dbLike } from './core/crm-db.mjs';
import { makeSiteCookie, normalizzaChi } from './core/site-auth.mjs';
import { SETTINGS_DEFAULTS } from './core/settings-defaults.mjs';
import { FASI } from './core/pipeline-db.mjs';
import { normalizeScarti } from './core/scarti.mjs';
import { onRequestGet, onRequestPost } from './functions/api/admin/index.js';
import {
  ESITI_REVISIONE,
  ESITI_RIENTRO,
  STATI_REVISIONE,
  STATO_DA_VERIFICARE,
  STATO_VERIFICATA,
  CAMPIONE_MAX,
  CAMPIONE_DEFAULT,
  NOTA_MAX,
  STORE_FUNNEL,
  FUNNEL_ULTIMO,
  FUNNEL_STORICO_MAX,
  NOME_TABELLA,
  erroreRevisione,
  regolaDaMotivo,
  rndDaSeme,
  mescola,
  normalizzaCampione,
  candidatiRevisione,
  campionaRevisione,
  conteggiRevisione,
  listaRevisione,
  applicaEsitoRevisione,
  funnel,
  persistiFunnel,
  funnelPersistito,
} from './core/scarti-revisione.mjs';

// Migrazioni reali in ordine: la coda vive accanto a marks/pipeline e il funnel
// le legge tutte, quindi servono anche 0008/0009/0011 (colonne origine/chi).
const MIGRAZIONI = [
  '0001_crm.sql',
  '0002_crm_note_tags.sql',
  '0003_marks.sql',
  '0004_marks_origine.sql',
  '0005_marks_prezzo_accettato.sql',
  '0006_pipeline.sql',
  '0007_registry.sql',
  '0008_pipeline_origine_visita.sql',
  '0009_pipeline_selezionato.sql',
  '0011_operatore.sql',
  '0012_revisione_scarti.sql',
  '0013_marks_identita.sql',
  '0014_pipeline_appuntamento_ora.sql',
];

const ORA = 1770000000000; // 2026-02-02T02:40:00.000Z
const GIORNO_ORA = new Date(ORA).toISOString().slice(0, 10);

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

const eq = (a, b, msg = '') => {
  if (a !== b) throw new Error(`${msg} atteso ${JSON.stringify(b)}, ottenuto ${JSON.stringify(a)}`);
};
const deepEq = (a, b, msg = '') => {
  const sa = JSON.stringify(a);
  const sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${msg} atteso ${sb}, ottenuto ${sa}`);
};
// Confronto per oggetti la cui chiave arriva da un GROUP BY SQLite: l'ordine delle
// chiavi non è garantito, quindi si confronta la forma ordinata per chiave.
const ordinaPerChiave = (o) => Object.fromEntries(Object.entries(o || {}).sort((x, y) => (x[0] < y[0] ? -1 : 1)));
const deepEqOrdinato = (a, b, msg = '') => deepEq(ordinaPerChiave(a), ordinaPerChiave(b), msg);
const ok = (v, msg) => {
  if (!v) throw new Error(msg);
};
// Cattura l'errore atteso e ne verifica il `code` (contratto tipizzato).
const throwConCode = async (code, fn) => {
  let err = null;
  try {
    await fn();
  } catch (e) {
    err = e;
  }
  ok(err, `atteso throw ${code}`);
  eq(err.code, code, 'code');
  return err;
};

const freshDb = (migrazioni = MIGRAZIONI) => {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of migrazioni) sqlite.exec(readFileSync(new URL(`./migrations/${f}`, import.meta.url), 'utf8'));
  return { sqlite, db: dbLike(sqlite) };
};
// db senza la 0012: serve a provare il fail-open del cruscotto.
const freshDbSenzaRevisione = () => freshDb(MIGRAZIONI.filter((f) => f !== '0012_revisione_scarti.sql'));

// dbLike è ASINCRONO (come il binding D1): ogni helper restituisce una Promise.
const all = async (db, sql, ...bind) => (await db.prepare(sql).bind(...bind).all()).results;
const one = async (db, sql, ...bind) => await db.prepare(sql).bind(...bind).first();
const run = async (db, sql, ...bind) => {
  await db.prepare(sql).bind(...bind).run();
};
const count = async (db, tabella, where = '', ...bind) =>
  Number((await one(db, `SELECT COUNT(*) AS n FROM ${tabella} ${where}`, ...bind))?.n || 0);
const chiaviCoda = async (db, ordine = 'chiave') => (await all(db, `SELECT chiave FROM ${NOME_TABELLA} ORDER BY ${ordine}`)).map((r) => r.chiave);

const insMark = async (db, kind, k, extra = {}) => {
  await run(
    db,
    `INSERT INTO marks (kind, k, motivo, categorie, data, url, titolo, prezzo, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    kind, k,
    extra.motivo ?? '',
    extra.categorie ?? '[]',
    extra.data ?? '2026-02-02',
    extra.url ?? `https://x/${k}`,
    extra.titolo ?? `T ${k}`,
    extra.prezzo ?? null,
    extra.updated_at ?? ORA
  );
};

const insPipe = async (db, k, fase, extra = {}) => {
  await run(
    db,
    `INSERT INTO pipeline (k, fase, data, note, offerta_importo, offerta_esito, url, titolo, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    k, fase,
    extra.data ?? '2026-02-02',
    extra.note ?? '',
    extra.offerta_importo ?? null,
    extra.offerta_esito ?? '',
    extra.url ?? `https://x/${k}`,
    extra.titolo ?? `T ${k}`,
    extra.updated_at ?? ORA
  );
};

const ID_REGOLA = 'rl-abcd1234';

// Scarti sintetici nella forma che run-all.mjs passa al campionamento: la mappa
// chiave → entry prodotta da normalizeScarti (motivo/categorie/prezzo/data).
// Ogni 3º elemento cita una regola imparata D41 nel motivo.
const scartiSintetici = (n, prefisso = 'subito') => {
  const raw = {};
  for (let i = 1; i <= n; i++) {
    const conRegola = i % 3 === 0;
    raw[`${prefisso}:${i}`] = {
      url: `https://www.${prefisso}.it/annuncio/${i}`,
      titolo: `Annuncio ${prefisso} ${i}`,
      prezzo: 100000 + i * 1000,
      motivo: conRegola ? `Zona esclusa (regola ${ID_REGOLA} imparata)` : 'Prezzo fuori soglia',
      categorie: conRegola ? 'zona' : 'prezzo',
      data: GIORNO_ORA,
    };
  }
  return normalizeScarti(raw);
};

// Regola imparata D41 attiva, nella forma di core/filters-learned.mjs.
const seminaRegola = async (db, id = ID_REGOLA) => {
  await run(
    db,
    `INSERT INTO registry (store, k, v, updated_at) VALUES ('filters_learned', ?, ?, ?)`,
    id,
    JSON.stringify({
      id, pattern: 'fuori radar', flags: 'i', campo: 'testo', categoria: 'zona', stato: 'attiva',
      evidenze: ['subito:1', 'subito:2', 'subito:3'], propostaIl: GIORNO_ORA, attivataIl: GIORNO_ORA,
      motore: 'decision-model', nota: '',
    }),
    ORA
  );
  return id;
};
const regolaSalvata = async (db, id = ID_REGOLA) =>
  (await one(db, `SELECT v FROM registry WHERE store='filters_learned' AND k=?`, id))?.v ?? null;

// Dataset noto per il funnel: 9 mark + 9 righe pipeline, 18 chiavi distinte.
const datasetFunnel = async (db) => {
  await insMark(db, 'scarto', 'subito:s1', { motivo: 'Zona', categorie: '["zona"]' });
  await insMark(db, 'scarto', 'subito:s2', { motivo: 'Zona', categorie: '["zona"]' });
  await insMark(db, 'scarto', 'subito:s3', { motivo: 'Zona', categorie: '["zona"]' });
  await insMark(db, 'scarto', 'idealista:s4', { motivo: 'Prezzo' });
  await insMark(db, 'preferito', 'subito:p1');
  await insMark(db, 'preferito', 'subito:p2');
  await insMark(db, 'visitato', 'subito:v1');
  await insMark(db, 'accettato', 'subito:a1');
  await insMark(db, 'accettato', 'subito:a2');
  await insPipe(db, 'bakeca:a3', 'contattato');
  await insPipe(db, 'bakeca:a4', 'appuntamento');
  await insPipe(db, 'cavallo:b1', 'contattato');
  await insPipe(db, 'cavallo:b2', 'contattato');
  await insPipe(db, 'ars:c1', 'visitato');
  await insPipe(db, 'ars:c2', 'visitato');
  await insPipe(db, 'gabetti:d1', 'offerta', { offerta_importo: 150000, offerta_esito: 'rifiutata' });
  await insPipe(db, 'gabetti:d2', 'risposta', { offerta_importo: 160000, offerta_esito: 'accettata' });
  await insPipe(db, 'colli:e1', 'chiuso', { offerta_importo: 140000, offerta_esito: 'accettata' });
};

// ── Migrazione 0012 e vocabolari chiusi ──────────────────────────────────────
console.log('migrazione 0012');

await test('crea revisione_scarti con colonne e indici attesi', async () => {
  const { db } = freshDb();
  eq((await one(db, `SELECT name FROM sqlite_master WHERE type='table' AND name=?`, NOME_TABELLA))?.name, NOME_TABELLA, 'tabella');
  deepEq(
    (await all(db, `PRAGMA table_info(${NOME_TABELLA})`)).map((c) => c.name),
    ['chiave', 'portale', 'id', 'url', 'titolo', 'prezzo', 'motivo', 'regola', 'categoria',
      'data_scarto', 'stamp', 'stato', 'esito', 'nota', 'chi', 'created_at', 'updated_at'],
    'colonne'
  );
  const indici = (await all(db, `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name=?`, NOME_TABELLA)).map((r) => r.name);
  ok(indici.includes('idx_revisione_scarti_stato'), 'indice su stato');
  ok(indici.includes('idx_revisione_scarti_regola'), 'indice su regola');
  eq(await count(db, NOME_TABELLA), 0, 'tabella vuota');
  // Nessuna colonna aggiunta a tabelle esistenti: marks e pipeline invariate.
  ok(!(await all(db, 'PRAGMA table_info(marks)')).some((c) => /revisione/i.test(c.name)), 'marks intatta');
  ok(!(await all(db, 'PRAGMA table_info(pipeline)')).some((c) => /revisione/i.test(c.name)), 'pipeline intatta');
});

await test('esiti e stati sono vocabolari chiusi; campione sotto il tetto D4', () => {
  deepEq(ESITI_REVISIONE, ['confermato', 'regola_sbagliata', 'da_rivalutare', 'non_piu_disponibile'], 'esiti');
  deepEq(STATI_REVISIONE, ['da_verificare', 'verificata'], 'stati');
  eq(STATO_DA_VERIFICARE, 'da_verificare', 'stato iniziale');
  eq(STATO_VERIFICATA, 'verificata', 'stato con esito');
  deepEq(ESITI_RIENTRO, ['regola_sbagliata', 'da_rivalutare'], 'esiti di rientro');
  ok(ESITI_RIENTRO.every((e) => ESITI_REVISIONE.includes(e)), 'rientro ⊂ esiti');
  ok(CAMPIONE_MAX <= 20, `CAMPIONE_MAX ${CAMPIONE_MAX} deve restare ≤ 20 (policy D4: volumi personali)`);
  eq(CAMPIONE_DEFAULT, 8, 'campione default');
  eq(STORE_FUNNEL, 'funnel', 'store registry');
  eq(FUNNEL_ULTIMO, 'ultimo', 'chiave ultimo');
  ok(FUNNEL_STORICO_MAX > 0 && NOTA_MAX > 0, 'tetti');
  const e = erroreRevisione('pippo', 'pluto');
  eq(e.code, 'pippo', 'code');
  eq(e.message, 'pluto', 'message');
  ok(e instanceof Error, 'è un Error');
});

await test('normalizzaCampione: default, clamp al tetto, zero e valori assurdi', () => {
  eq(normalizzaCampione(undefined), CAMPIONE_DEFAULT, 'default');
  eq(normalizzaCampione(5), 5, 'valore lecito');
  eq(normalizzaCampione(999), CAMPIONE_MAX, 'oltre il tetto');
  eq(normalizzaCampione(-3), 0, 'negativo → 0');
  eq(normalizzaCampione(0), 0, 'zero disattiva il campionamento');
  eq(normalizzaCampione(NaN), CAMPIONE_DEFAULT, 'NaN');
  eq(normalizzaCampione('pippo'), CAMPIONE_DEFAULT, 'stringa non numerica');
  eq(normalizzaCampione('7'), 7, 'stringa numerica');
  eq(normalizzaCampione(4.9), 4, 'troncato');
  eq(normalizzaCampione(null, 3), 3, 'default personalizzato');
});

await test('rndDaSeme è riproducibile e mescola non muta la lista', () => {
  const seq = (seme) => { const r = rndDaSeme(seme); return [r(), r(), r()]; };
  deepEq(seq(42), seq(42), 'stesso seme → stessa sequenza');
  ok(seq(42).every((x) => typeof x === 'number' && x >= 0 && x < 1), 'valori in [0,1)');
  ok(JSON.stringify(seq(42)) !== JSON.stringify(seq(43)), 'semi diversi → sequenze diverse');

  const lista = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const copia = [...lista];
  const m = mescola(lista, rndDaSeme(1));
  deepEq(lista, copia, 'array originale intatto');
  eq(m.length, lista.length, 'stessa lunghezza');
  deepEq([...m].sort((a, b) => a - b), copia, 'stessi elementi');
  deepEq(mescola(lista, rndDaSeme(1)), m, 'stesso seme → stesso ordine');
  ok(JSON.stringify(mescola(lista, rndDaSeme(2))) !== JSON.stringify(m), 'seme diverso → ordine diverso');
  deepEq(mescola(null, rndDaSeme(1)), [], 'input non array');
  deepEq(mescola([], rndDaSeme(1)), [], 'lista vuota');
  eq(mescola(lista, null).length, lista.length, 'generatore assente → Math.random');
});

await test('regolaDaMotivo estrae solo un id regola ben formato', () => {
  eq(regolaDaMotivo(`Zona esclusa (${ID_REGOLA} imparata)`), ID_REGOLA, 'id minuscolo nel testo');
  eq(regolaDaMotivo('RL-0123ABCD'), 'RL-0123ABCD', 'id maiuscolo');
  eq(regolaDaMotivo('Prezzo fuori soglia'), '', 'nessuna regola');
  eq(regolaDaMotivo(''), '', 'vuoto');
  eq(regolaDaMotivo(null), '', 'null');
  eq(regolaDaMotivo('rl-zzz'), '', 'id troppo corto');
  eq(regolaDaMotivo('rl-abcd12345'), '', 'id troppo lungo');
});

// ── candidatiRevisione ───────────────────────────────────────────────────────
console.log('candidatiRevisione');

await test('accetta sia la mappa di normalizeScarti sia un array', () => {
  const mappa = scartiSintetici(3);
  const dallaMappa = candidatiRevisione(mappa);
  eq(dallaMappa.length, 3, 'dalla mappa');
  const dallArray = candidatiRevisione(Object.entries(mappa).map(([chiave, v]) => ({ chiave, ...v })));
  eq(dallArray.length, 3, "dall'array");
  deepEq(dallArray.map((c) => c.chiave).sort(), dallaMappa.map((c) => c.chiave).sort(), 'stesse chiavi');
  // Array di {portale,id} come nelle voci grezze del run.
  deepEq(candidatiRevisione([{ portale: 'subito', id: '9', motivo: 'x' }]).map((c) => c.chiave), ['subito:9'], 'portale+id');
  deepEq(candidatiRevisione(null), [], 'null');
  deepEq(candidatiRevisione(undefined), [], 'undefined');
  deepEq(candidatiRevisione({}), [], 'mappa vuota');
  deepEq(candidatiRevisione([]), [], 'array vuoto');
});

await test('deriva portale, id, prezzo, regola e categoria', () => {
  const c = Object.fromEntries(candidatiRevisione(scartiSintetici(3)).map((x) => [x.chiave, x]));
  eq(c['subito:1'].portale, 'subito', 'portale');
  eq(c['subito:1'].id, '1', 'id');
  eq(c['subito:1'].prezzo, 101000, 'prezzo');
  eq(c['subito:1'].dataScarto, GIORNO_ORA, 'data scarto');
  eq(c['subito:1'].motivo, 'Prezzo fuori soglia', 'motivo');
  eq(c['subito:1'].url, 'https://www.subito.it/annuncio/1', 'url');
  eq(c['subito:1'].titolo, 'Annuncio subito 1', 'titolo');
  eq(c['subito:1'].regola, '', 'nessuna regola per il prezzo');
  // normalizeScarti conserva solo motivo/data/url/titolo/origine/prezzo: la categoria
  // non arriva dagli scarti del run, la riempie campionaRevisione dal mark 'scarto'.
  eq(c['subito:1'].categoria, '', 'categoria assente negli scarti normalizzati');
  eq(c['subito:3'].regola, ID_REGOLA, 'regola estratta dal motivo');
  eq(c['subito:3'].categoria, '', 'categoria assente anche con la regola');
});

await test('regola esplicita valida vince su quella nel motivo', () => {
  eq(candidatiRevisione([{ chiave: 'a:1', motivo: `testo ${ID_REGOLA}`, regola: 'rl-11112222' }])[0].regola, 'rl-11112222', 'regola esplicita');
  eq(candidatiRevisione([{ chiave: 'a:1', motivo: `testo ${ID_REGOLA}`, regola: 'pippo' }])[0].regola, ID_REGOLA, 'regola esplicita malformata ignorata');
  eq(candidatiRevisione([{ chiave: 'a:1', motivo: 'nessuna regola qui', regola: ID_REGOLA }])[0].regola, ID_REGOLA, 'regola solo esplicita');
});

await test('categorie multiple, sconosciute e prezzi assurdi', () => {
  const c = Object.fromEntries(candidatiRevisione([
    { chiave: 'a:1', categorie: 'zona, prezzo' },
    { chiave: 'a:2', categorie: 'BOLLITO' },
    { chiave: 'a:3', prezzo: 'non-un-numero' },
    { chiave: 'a:4', prezzo: -5 },
    { chiave: 'a:5', prezzo: 0 },
    { chiave: 'a:6', prezzo: 12345.6 },
  ]).map((x) => [x.chiave, x]));
  eq(c['a:1'].categoria, 'zona', 'prima categoria valida');
  eq(c['a:2'].categoria, '', 'categoria sconosciuta scartata (nessun default fittizio)');
  eq(c['a:3'].prezzo, null, 'prezzo non numerico');
  eq(c['a:4'].prezzo, null, 'prezzo negativo');
  eq(c['a:5'].prezzo, null, 'prezzo zero non è informazione');
  eq(c['a:6'].prezzo, 12346, 'prezzo arrotondato');
});

await test('chiavi malformate scartate, deduplica, mai throw su input sporco', () => {
  const sporco = [
    { chiave: 'subito:1' },
    { portale: 'subito', id: '1' },   // stessa chiave → deduplicata
    { chiave: 'senza-separatore' },
    { chiave: '' },
    { chiave: '   ' },
    { url: 'https://x' },             // nessun identificatore
    { chiave: 'subito:2', titolo: 'ok' },
    42, null, 'testo',
  ];
  deepEq(candidatiRevisione(sporco).map((x) => x.chiave).sort(), ['subito:1', 'subito:2'], 'solo chiavi valide e uniche');
  deepEq(candidatiRevisione(42), [], 'numero');
  deepEq(candidatiRevisione('testo'), [], 'stringa');
  deepEq(candidatiRevisione({ a: null, b: 42 }), [], 'valori non oggetto');
});

// ── campionaRevisione ────────────────────────────────────────────────────────
console.log('campionaRevisione');

await test('inserisce N righe da_verificare con stamp e timestamp', async () => {
  const { db } = freshDb();
  const r = await campionaRevisione(db, { scarti: scartiSintetici(10), n: 4, stamp: 'run-2026-02-02', nowMs: ORA, rnd: rndDaSeme(1) });
  eq(r.richieste, 4, 'richieste');
  eq(r.disponibili, 10, 'disponibili');
  eq(r.inserite, 4, 'inserite');
  eq(r.saltate, 0, 'saltate');
  eq(r.stamp, 'run-2026-02-02', 'stamp');
  eq(r.chiavi.length, 4, 'chiavi restituite');
  eq(new Set(r.chiavi).size, 4, 'chiavi uniche');
  eq(await count(db, NOME_TABELLA), 4, 'righe in tabella');
  for (const riga of await all(db, `SELECT * FROM ${NOME_TABELLA}`)) {
    eq(riga.stato, STATO_DA_VERIFICARE, 'stato');
    eq(riga.esito, '', 'esito vuoto');
    eq(riga.nota, '', 'nota vuota');
    eq(riga.chi, null, 'chi nullo (nessun operatore ancora)');
    eq(riga.stamp, 'run-2026-02-02', 'stamp della riga');
    eq(riga.created_at, ORA, 'created_at');
    eq(riga.updated_at, ORA, 'updated_at');
    eq(riga.data_scarto, GIORNO_ORA, 'data scarto');
    ok(riga.url.startsWith('https://'), 'url');
    ok(riga.motivo.length > 0, 'motivo');
    ok(Number(riga.prezzo) > 0, 'prezzo');
    ok(r.chiavi.includes(riga.chiave), 'chiave annunciata');
  }
});

await test('a parità di seme il campione è identico, con seme diverso cambia', async () => {
  const scarti = scartiSintetici(20);
  const r1 = await campionaRevisione(freshDb().db, { scarti, n: 5, stamp: 's', nowMs: ORA, rnd: rndDaSeme(123) });
  const r2 = await campionaRevisione(freshDb().db, { scarti, n: 5, stamp: 's', nowMs: ORA, rnd: rndDaSeme(123) });
  const r3 = await campionaRevisione(freshDb().db, { scarti, n: 5, stamp: 's', nowMs: ORA, rnd: rndDaSeme(999) });
  deepEq(r1.chiavi, r2.chiavi, 'stesso seme → stesso campione');
  ok(JSON.stringify(r1.chiavi) !== JSON.stringify(r3.chiavi), 'seme diverso → campione diverso');
  eq(new Set([...r1.chiavi, ...r3.chiavi]).size <= 10, true, 'comunque chiavi valide');
});

await test('nessun duplicato tra run: le chiavi già in coda sono saltate', async () => {
  const { db } = freshDb();
  const scarti = scartiSintetici(6);
  const r1 = await campionaRevisione(db, { scarti, n: 4, stamp: 'run-1', nowMs: ORA, rnd: rndDaSeme(5) });
  const r2 = await campionaRevisione(db, { scarti, n: 4, stamp: 'run-2', nowMs: ORA + 1000, rnd: rndDaSeme(5) });
  eq(r1.inserite, 4, 'primo run');
  eq(r2.disponibili, 2, 'disponibili nel secondo run');
  eq(r2.saltate, 4, 'saltate');
  eq(r2.inserite, 2, 'inserite solo le residue');
  ok(r1.chiavi.every((k) => !r2.chiavi.includes(k)), 'nessuna sovrapposizione');
  const r3 = await campionaRevisione(db, { scarti, n: 4, stamp: 'run-3', nowMs: ORA + 2000, rnd: rndDaSeme(5) });
  eq(r3.inserite, 0, 'terzo run a secco');
  eq(r3.saltate, 6, 'tutte già in coda');
  eq(await count(db, NOME_TABELLA), 6, 'totale righe');
  deepEq((await all(db, `SELECT DISTINCT stamp FROM ${NOME_TABELLA}`)).map((r) => r.stamp).sort(), ['run-1', 'run-2'], 'solo gli stamp che hanno scritto');
});

await test('una chiave già con esito non torna mai in coda e non viene sovrascritta', async () => {
  const { db } = freshDb();
  const scarti = scartiSintetici(3);
  await campionaRevisione(db, { scarti, n: 1, stamp: 'run-1', nowMs: ORA, rnd: rndDaSeme(2) });
  const [prima] = await chiaviCoda(db);
  await applicaEsitoRevisione(db, prima, { esito: 'confermato', nota: 'già vista', chi: 'proprietario', nowMs: ORA });
  const r = await campionaRevisione(db, { scarti, n: 3, stamp: 'run-2', nowMs: ORA + 1000, rnd: rndDaSeme(2) });
  eq(r.inserite, 2, 'solo le due mai campionate');
  ok(!r.chiavi.includes(prima), 'chiave esitata esclusa');
  eq(await count(db, NOME_TABELLA), 3, 'righe totali');
  const riga = await one(db, `SELECT * FROM ${NOME_TABELLA} WHERE chiave=?`, prima);
  eq(riga.esito, 'confermato', 'esito non sovrascritto');
  eq(riga.nota, 'già vista', 'nota non sovrascritta');
  eq(riga.created_at, ORA, 'created_at originale');
});

await test('scarti insufficienti, n=0, scarti nulli e clamp al tetto', async () => {
  const { db } = freshDb();
  const pochi = await campionaRevisione(db, { scarti: scartiSintetici(2), n: 10, stamp: 's', nowMs: ORA, rnd: rndDaSeme(1) });
  eq(pochi.richieste, 10, 'richieste');
  eq(pochi.disponibili, 2, 'disponibili');
  eq(pochi.inserite, 2, 'inserite quante disponibili');

  const zero = await campionaRevisione(db, { scarti: scartiSintetici(5), n: 0, stamp: 's', nowMs: ORA });
  eq(zero.richieste, 0, 'richieste azzerate');
  eq(zero.inserite, 0, 'n=0 disattiva il campionamento');
  eq(await count(db, NOME_TABELLA), 2, 'nessuna riga in più');

  const nullo = await campionaRevisione(db, { scarti: null, n: 5, stamp: 's', nowMs: ORA });
  eq(nullo.disponibili, 0, 'nessuno scarto');
  eq(nullo.inserite, 0, 'niente da inserire');

  const { db: d2 } = freshDb();
  eq(Object.keys(scartiSintetici(40)).length, 40, 'dataset da 40');
  const clam = await campionaRevisione(d2, { scarti: scartiSintetici(40), n: 500, stamp: 's', nowMs: ORA, rnd: rndDaSeme(3) });
  eq(clam.richieste, CAMPIONE_MAX, 'richieste clampate al tetto');
  eq(clam.inserite, CAMPIONE_MAX, 'inserite clampate');
  eq(await count(d2, NOME_TABELLA), CAMPIONE_MAX, 'righe in tabella');
});

// Gli scarti del run escono da normalizeScarti, che non conserva `categorie`: la
// categoria (e gli eventuali campi vuoti) viene ripescata dal mark 'scarto' già scritto.
await test('campionaRevisione arricchisce la categoria dal mark, senza sovrascrivere il run', async () => {
  const { db } = freshDb();
  await insMark(db, 'scarto', 'subito:1', { categorie: 'prezzo', prezzo: 99000, motivo: 'motivo del mark', data: '2020-01-01' });
  await insMark(db, 'scarto', 'subito:2', { categorie: 'zona,prezzo' });
  await insMark(db, 'preferito', 'subito:3', { categorie: 'tipo' }); // kind diverso: non riguarda gli scarti
  const esito = await campionaRevisione(db, { scarti: scartiSintetici(3), n: 3, stamp: 's', nowMs: ORA, rnd: rndDaSeme(4) });
  eq(esito.inserite, 3, 'tre righe inserite');
  const righe = Object.fromEntries((await all(db,
    `SELECT chiave, categoria, motivo, regola, data_scarto, prezzo FROM ${NOME_TABELLA}`)).map((r) => [r.chiave, r]));
  eq(righe['subito:1'].categoria, 'prezzo', 'categoria dal mark');
  eq(righe['subito:2'].categoria, 'zona', 'prima categoria valida del mark');
  eq(righe['subito:3'].categoria, '', 'mark di altro kind: nessuna categoria');
  eq(righe['subito:1'].motivo, 'Prezzo fuori soglia', 'il motivo del run vince su quello del mark');
  eq(righe['subito:1'].prezzo, 101000, 'il prezzo del run non viene sovrascritto');
  eq(righe['subito:1'].data_scarto, GIORNO_ORA, 'la data del run non viene sovrascritta');
});

// Un mark più ricco di quanto il run ricorda riempie solo i campi lasciati vuoti.
await test('campionaRevisione ripiega sul mark per i campi che il run non porta', async () => {
  const { db } = freshDb();
  await insMark(db, 'scarto', 'x:1', { motivo: 'Piano sbagliato', categorie: 'piano', data: '2026-01-30', prezzo: 55000 });
  await campionaRevisione(db, { scarti: { 'x:1': { motivo: '', data: '' } }, n: 1, stamp: 's', nowMs: ORA, rnd: rndDaSeme(5) });
  const r = await one(db, `SELECT * FROM ${NOME_TABELLA} WHERE chiave='x:1'`);
  eq(r.motivo, 'Piano sbagliato', 'motivo dal mark');
  eq(r.categoria, 'piano', 'categoria dal mark');
  eq(r.data_scarto, '2026-01-30', 'data dal mark');
  eq(r.prezzo, 55000, 'prezzo dal mark');
  eq(r.regola, '', 'nessuna regola nel motivo');
});

await test('senza migrazione 0012 il campionamento fallisce in modo distinguibile', async () => {
  const { db } = freshDbSenzaRevisione();
  let err = null;
  try {
    await campionaRevisione(db, { scarti: scartiSintetici(3), n: 2, stamp: 's' });
  } catch (e) {
    err = e;
  }
  ok(err, 'deve sollevare: nessuna coda silenziosa se manca la tabella');
  ok(/revisione_scarti|no such table/i.test(err.message), `messaggio utile: ${err?.message}`);
  await throwConCode('sqlite', async () => {
    try {
      await conteggiRevisione(db);
    } catch (e) {
      throw erroreRevisione('sqlite', e.message);
    }
  });
});

// ── conteggi e coda ──────────────────────────────────────────────────────────
console.log('listaRevisione');

await test('conteggiRevisione: totali, per stato e per esito', async () => {
  const { db } = freshDb();
  await campionaRevisione(db, { scarti: scartiSintetici(6), n: 6, stamp: 's', nowMs: ORA, rnd: rndDaSeme(4) });
  const c0 = await conteggiRevisione(db);
  eq(c0.totale, 6, 'totale');
  eq(c0.daVerificare, 6, 'da verificare');
  eq(c0.verificate, 0, 'verificate');
  eq(c0.perStato.da_verificare, 6, 'perStato da_verificare');
  eq(c0.perStato.verificata, 0, 'perStato verificata');
  for (const e of ESITI_REVISIONE) eq(c0.perEsito[e], 0, `perEsito ${e}`);

  const chiavi = await chiaviCoda(db);
  await applicaEsitoRevisione(db, chiavi[0], { esito: 'confermato', chi: 'proprietario', nowMs: ORA });
  await applicaEsitoRevisione(db, chiavi[1], { esito: 'regola_sbagliata', chi: 'proprietario', nowMs: ORA });
  await applicaEsitoRevisione(db, chiavi[2], { esito: 'regola_sbagliata', chi: 'collaboratore', nowMs: ORA });

  const c1 = await conteggiRevisione(db);
  eq(c1.totale, 6, 'totale invariato');
  eq(c1.daVerificare, 3, 'da verificare');
  eq(c1.verificate, 3, 'verificate');
  eq(c1.perEsito.confermato, 1, 'confermato');
  eq(c1.perEsito.regola_sbagliata, 2, 'regola sbagliata');
  eq(c1.perEsito.da_rivalutare, 0, 'da rivalutare');
  eq(c1.perEsito.non_piu_disponibile, 0, 'non più disponibile');
});

await test('listaRevisione: da_verificare prima (dalla più vecchia), poi le verificate', async () => {
  const { db } = freshDb();
  await campionaRevisione(db, { scarti: scartiSintetici(4), n: 4, stamp: 's', nowMs: ORA, rnd: rndDaSeme(8) });
  const chiavi = await chiaviCoda(db);
  await applicaEsitoRevisione(db, chiavi[3], { esito: 'confermato', chi: 'proprietario', nowMs: ORA + 5000 });
  const l = await listaRevisione(db);
  eq(l.totale, 4, 'totale');
  eq(l.righe.length, 4, 'righe');
  eq(l.stato, '', 'nessun filtro');
  eq(l.limite, 50, 'limite default');
  eq(l.daVerificare, 3, 'da verificare');
  eq(l.verificate, 1, 'verificate');
  eq(l.perEsito.confermato, 1, 'perEsito');
  // Le tre da verificare aprono la coda in ordine di anzianità: nessuna resta sepolta
  // dietro una riga già lavorata, che finisce in fondo.
  deepEq(l.righe.slice(0, 3).map((r) => r.chiave).sort(), chiavi.slice(0, 3), 'chiavi in coda');
  for (const r of l.righe.slice(0, 3)) eq(r.stato, STATO_DA_VERIFICARE, 'in coda da verificare');
  const coda = l.righe.slice(0, 3).map((r) => r.createdAt);
  deepEq(coda, [...coda].sort((a, b) => a - b), 'le da_verificare in ordine di anzianità');
  eq(l.righe[3].chiave, chiavi[3], 'la verificata è l’ultima riga');
  eq(l.righe[3].stato, STATO_VERIFICATA, 'stato');
});

await test('listaRevisione: filtro per stato, limite e stato ignoto', async () => {
  const { db } = freshDb();
  await campionaRevisione(db, { scarti: scartiSintetici(5), n: 5, stamp: 's', nowMs: ORA, rnd: rndDaSeme(9) });
  const chiavi = await chiaviCoda(db);
  await applicaEsitoRevisione(db, chiavi[0], { esito: 'da_rivalutare', nota: 'prima', chi: 'proprietario', nowMs: ORA + 1000 });
  await applicaEsitoRevisione(db, chiavi[1], { esito: 'confermato', nota: 'seconda', chi: 'proprietario', nowMs: ORA + 2000 });

  const verificate = await listaRevisione(db, { stato: STATO_VERIFICATA });
  eq(verificate.stato, STATO_VERIFICATA, 'stato riportato');
  eq(verificate.righe.length, 2, 'due verificate');
  ok(verificate.righe.every((r) => r.stato === STATO_VERIFICATA), 'solo verificate');
  eq(verificate.righe[0].nota, 'seconda', 'verificate per updated_at DESC');
  eq(verificate.totale, 5, 'conteggi indipendenti dal filtro');

  const coda = await listaRevisione(db, { stato: STATO_DA_VERIFICARE });
  eq(coda.righe.length, 3, 'tre in coda');
  ok(coda.righe.every((r) => r.stato === STATO_DA_VERIFICARE), 'solo da verificare');

  const lim = await listaRevisione(db, { limite: 2 });
  eq(lim.limite, 2, 'limite');
  eq(lim.righe.length, 2, 'righe limitate');
  eq(lim.totale, 5, 'totale non limitato');
  eq((await listaRevisione(db, { limite: 0 })).limite, 50, 'limite assurdo → default');
  eq((await listaRevisione(db, { limite: 99999 })).limite, 500, 'limite clampato');

  const ignoto = await listaRevisione(db, { stato: 'pippo' });
  eq(ignoto.stato, '', 'stato ignoto ignorato (nessun filtro)');
  eq(ignoto.righe.length, 5, 'tutte le righe');
});

await test('le righe hanno la forma documentata (camelCase)', async () => {
  const { db } = freshDb();
  await campionaRevisione(db, { scarti: scartiSintetici(3), n: 1, stamp: 'run-x', nowMs: ORA, rnd: rndDaSeme(11) });
  const [riga] = (await listaRevisione(db)).righe;
  deepEq(
    Object.keys(riga),
    ['chiave', 'portale', 'id', 'url', 'titolo', 'prezzo', 'motivo', 'regola', 'categoria',
      'dataScarto', 'stamp', 'stato', 'esito', 'nota', 'chi', 'createdAt', 'updatedAt'],
    'chiavi della riga'
  );
  eq(riga.stamp, 'run-x', 'stamp');
  eq(riga.createdAt, ORA, 'createdAt');
  eq(riga.updatedAt, ORA, 'updatedAt');
  eq(riga.chi, 'sconosciuto', 'chi NULL esposto come default');
  eq(riga.esito, '', 'esito vuoto');
});

// ── applicaEsitoRevisione ────────────────────────────────────────────────────
console.log('applicaEsitoRevisione');

await test('esito assurdo → throw tipizzato e riga intatta', async () => {
  const { db } = freshDb();
  await campionaRevisione(db, { scarti: scartiSintetici(2), n: 1, stamp: 's', nowMs: ORA, rnd: rndDaSeme(12) });
  const [chiave] = await chiaviCoda(db);
  const err = await throwConCode('esito_non_valido', () => applicaEsitoRevisione(db, chiave, { esito: 'forse', chi: 'proprietario' }));
  ok(/esito/i.test(err.message), 'messaggio parla di esito');
  ok(err.message.includes('confermato'), 'messaggio elenca gli esiti ammessi');
  for (const e of ['', 'CONFERMATO', 'revocata', null, 42]) {
    await throwConCode('esito_non_valido', () => applicaEsitoRevisione(db, chiave, { esito: e, chi: 'proprietario' }));
  }
  const riga = await one(db, `SELECT * FROM ${NOME_TABELLA} WHERE chiave=?`, chiave);
  eq(riga.stato, STATO_DA_VERIFICARE, 'stato invariato');
  eq(riga.esito, '', 'esito invariato');
  eq(riga.chi, null, 'chi invariato');
});

await test('chiave mancante e chiave inesistente → throw tipizzati', async () => {
  const { db } = freshDb();
  const e1 = await throwConCode('chiave_mancante', () => applicaEsitoRevisione(db, '', { esito: 'confermato' }));
  ok(/chiave/i.test(e1.message), 'messaggio');
  const e2 = await throwConCode('chiave_non_trovata', () =>
    applicaEsitoRevisione(db, 'subito:inesistente', { esito: 'confermato', chi: 'proprietario' }));
  ok(/non trovata|nessuna riga/i.test(e2.message), 'messaggio');
  await throwConCode('chiave_mancante', () => applicaEsitoRevisione(db, '   ', { esito: 'confermato' }));
});

await test('regola_sbagliata: segnale di rientro + quarantena, NESSUN effetto collaterale', async () => {
  const { db } = freshDb();
  const idRegola = await seminaRegola(db);
  const motivo = `Zona esclusa (${idRegola})`;
  await insMark(db, 'scarto', 'subito:77', { motivo, prezzo: 90000 });
  const prima = {
    coda: await count(db, NOME_TABELLA),
    marks: await count(db, 'marks'),
    pipeline: await count(db, 'pipeline'),
    registry: await count(db, 'registry'),
    regola: await regolaSalvata(db, idRegola),
  };

  const r = await campionaRevisione(db, {
    scarti: normalizeScarti({ 'subito:77': { url: 'https://x/77', titolo: 'T', prezzo: 90000, motivo, categorie: 'zona', data: GIORNO_ORA } }),
    n: 1, stamp: 'run-77', nowMs: ORA, rnd: rndDaSeme(13),
  });
  eq(r.inserite, 1, 'campionata');
  const esito = await applicaEsitoRevisione(db, 'subito:77', {
    esito: 'regola_sbagliata', nota: 'la zona è giusta', chi: 'proprietario', nowMs: ORA + 60000,
  });

  eq(esito.ok, true, 'ok');
  eq(esito.chiave, 'subito:77', 'chiave');
  eq(esito.esito, 'regola_sbagliata', 'esito');
  eq(esito.stato, STATO_VERIFICATA, 'stato');
  eq(esito.rientraNelFunnel, true, 'rientro nel funnel');
  eq(esito.segnalaRegola, idRegola, 'regola accusata');
  eq(esito.azioneRegola, 'quarantena', 'azione proposta su D41');
  eq(esito.confermaRegola, '', 'nessuna conferma');
  deepEq(esito.azioni, ['cancella_scarto', 'quarantena_regola'], 'azioni');
  eq(esito.riga.regola, idRegola, 'regola sulla riga');
  eq(esito.riga.nota, 'la zona è giusta', 'nota');
  eq(esito.riga.chi, 'proprietario', 'chi');
  eq(esito.riga.updatedAt, ORA + 60000, 'updated_at');

  // Effetti collaterali vietati: lo scarto resta dov'è, la regola resta attiva,
  // nessuna riga di pipeline, una sola riga in coda.
  eq(await count(db, 'marks'), prima.marks, 'marks invariati');
  eq((await one(db, `SELECT motivo FROM marks WHERE kind='scarto' AND k='subito:77'`)).motivo, motivo, 'motivo del mark invariato');
  eq(await count(db, 'pipeline'), prima.pipeline, 'pipeline invariata');
  eq(await count(db, NOME_TABELLA), prima.coda + 1, 'solo la riga campionata');
  eq(await count(db, 'registry'), prima.registry, 'registry invariato');
  eq(await regolaSalvata(db, idRegola), prima.regola, 'regola D41 non toccata');
  eq(JSON.parse(await regolaSalvata(db, idRegola)).stato, 'attiva', 'regola ancora attiva');
});

await test('gli altri tre esiti: segnali attesi, nessuna azione impropria', async () => {
  const { db } = freshDb();
  const idRegola = await seminaRegola(db);
  await campionaRevisione(db, {
    scarti: normalizeScarti({
      'subito:1': { url: 'https://x/1', motivo: `Zona (${idRegola})`, prezzo: 100 },
      'subito:2': { url: 'https://x/2', motivo: 'Prezzo alto', prezzo: 200 },
      'subito:3': { url: 'https://x/3', motivo: 'Prezzo alto', prezzo: 300 },
      'subito:4': { url: 'https://x/4', motivo: 'Annuncio ritirato', prezzo: 400 },
    }),
    n: 4, stamp: 's', nowMs: ORA, rnd: rndDaSeme(14),
  });
  eq(await count(db, NOME_TABELLA), 4, 'quattro in coda');

  const conf = await applicaEsitoRevisione(db, 'subito:1', { esito: 'confermato', chi: 'proprietario', nowMs: ORA });
  eq(conf.rientraNelFunnel, false, 'confermato NON rientra');
  eq(conf.segnalaRegola, '', 'nessuna accusa');
  eq(conf.azioneRegola, null, 'nessuna azione sulla regola');
  eq(conf.confermaRegola, idRegola, 'evidenza positiva per D41');
  deepEq(conf.azioni, ['conferma_regola'], 'azioni');

  const riv = await applicaEsitoRevisione(db, 'subito:2', { esito: 'da_rivalutare', chi: 'proprietario', nowMs: ORA });
  eq(riv.rientraNelFunnel, true, 'da_rivalutare rientra');
  eq(riv.segnalaRegola, '', 'riga senza regola: nessuna accusa');
  eq(riv.azioneRegola, null, 'nessuna azione');
  eq(riv.confermaRegola, '', 'nessuna conferma');
  deepEq(riv.azioni, ['cancella_scarto', 'apri_pipeline'], 'azioni');

  const gone = await applicaEsitoRevisione(db, 'subito:3', { esito: 'non_piu_disponibile', chi: 'proprietario', nowMs: ORA });
  eq(gone.rientraNelFunnel, false, 'non rientra');
  eq(gone.azioneRegola, null, 'nessuna azione');
  eq(gone.confermaRegola, '', 'nessuna conferma');
  deepEq(gone.azioni, [], 'nessuna azione conseguente');

  eq(await count(db, 'marks'), 0, 'nessun mark scritto');
  eq(await count(db, 'pipeline'), 0, 'nessuna pipeline aperta');
  eq(JSON.parse(await regolaSalvata(db, idRegola)).stato, 'attiva', 'regola intatta');
});

await test('nota troncata, chi normalizzato, riesame ammesso', async () => {
  const { db } = freshDb();
  await campionaRevisione(db, { scarti: scartiSintetici(1), n: 1, stamp: 's', nowMs: ORA, rnd: rndDaSeme(15) });
  const [chiave] = await chiaviCoda(db);
  const r = await applicaEsitoRevisione(db, chiave, { esito: 'confermato', nota: 'x'.repeat(NOTA_MAX + 200), chi: '@@@invalido@@@', nowMs: ORA + 1000 });
  eq(r.riga.nota.length, NOTA_MAX, `nota troncata a ${NOTA_MAX}`);
  eq(r.riga.chi, normalizzaChi('@@@invalido@@@'), 'chi normalizzato come nel resto del progetto');
  eq(r.riga.createdAt, ORA, 'created_at preservato');
  eq(r.riga.updatedAt, ORA + 1000, 'updated_at avanzato');

  const r2 = await applicaEsitoRevisione(db, chiave, { esito: 'regola_sbagliata', nota: 'ripensamento', chi: 'collaboratore', nowMs: ORA + 2000 });
  eq(r2.esito, 'regola_sbagliata', 'esito aggiornato');
  eq(r2.rientraNelFunnel, true, 'ora rientra');
  eq(r2.riga.nota, 'ripensamento', 'nota aggiornata');
  eq(r2.riga.chi, 'collaboratore', 'chi aggiornato');
  eq(r2.riga.createdAt, ORA, 'created_at ancora originale');
  eq(await count(db, NOME_TABELLA), 1, 'sempre una riga sola');
});

// ── funnel ───────────────────────────────────────────────────────────────────
console.log('funnel');

await test('funnel su dataset noto: conteggi e percentuali esatti', async () => {
  const { db } = freshDb();
  await datasetFunnel(db);
  const f = await funnel(db, { nowMs: ORA });
  eq(f.generatoIl, new Date(ORA).toISOString(), 'generatoIl in ISO');
  eq(f.visti, 18, 'visti = union di marks, pipeline e revisione');
  eq(f.scartati, 4, 'scartati');
  eq(f.selezionati, 11, 'selezionati = accettati ∪ pipeline');
  eq(f.contattati, 9, 'contattati o oltre');
  eq(f.visitati, 5, 'visitati o oltre');
  eq(f.offerta, 3, 'offerta o oltre');
  eq(f.chiusi, 1, 'chiusi');
  eq(f.vinti, 2, 'vinti (offerta accettata)');
  eq(f.rientrati, 0, 'nessun rientro');
  deepEqOrdinato(f.perFase, { contattato: 3, appuntamento: 1, visitato: 2, offerta: 1, risposta: 1, chiuso: 1 }, 'perFase');
  eq(f.revisione.totale, 0, 'coda vuota');
  eq(f.revisione.daVerificare, 0, 'da verificare');
  deepEq(f.tassi, {
    scartoPct: 22.2,      // 4/18
    selezionePct: 61.1,   // 11/18
    contattoPct: 81.8,    // 9/11
    visitaPct: 55.6,      // 5/9
    offertaPct: 60,       // 3/5
    chiusuraPct: 33.3,    // 1/3
    rientroPct: null,     // nessuna revisione esitata
  }, 'tassi');
});

await test('funnel su db vuoto: zeri e percentuali null', async () => {
  const { db } = freshDb();
  const f = await funnel(db, { nowMs: ORA });
  for (const k of ['visti', 'scartati', 'selezionati', 'contattati', 'visitati', 'offerta', 'chiusi', 'vinti', 'rientrati']) {
    eq(f[k], 0, k);
  }
  deepEq(f.perFase, {}, 'perFase vuoto');
  eq(f.revisione.totale, 0, 'coda vuota');
  ok(Object.values(f.tassi).every((v) => v === null), 'tutti i tassi null (mai dividere per zero)');
  eq(f.generatoIl, new Date(ORA).toISOString(), 'generatoIl');
});

await test('funnel: i rientri della revisione entrano nel conteggio', async () => {
  const { db } = freshDb();
  await datasetFunnel(db);
  await campionaRevisione(db, { scarti: scartiSintetici(3), n: 3, stamp: 'run-r', nowMs: ORA, rnd: rndDaSeme(16) });
  const f0 = await funnel(db, { nowMs: ORA });
  eq(f0.visti, 21, 'le 3 chiavi campionate non erano nei mark: visti +3');
  eq(f0.scartati, 4, 'scartati invariati (nessun mark scritto)');
  eq(f0.revisione.totale, 3, 'coda');
  eq(f0.revisione.daVerificare, 3, 'da verificare');
  eq(f0.rientrati, 0, 'nessun rientro');
  eq(f0.tassi.rientroPct, null, 'tasso di rientro null');

  const chiavi = await chiaviCoda(db);
  await applicaEsitoRevisione(db, chiavi[0], { esito: 'regola_sbagliata', chi: 'proprietario', nowMs: ORA });
  await applicaEsitoRevisione(db, chiavi[1], { esito: 'da_rivalutare', chi: 'proprietario', nowMs: ORA });
  await applicaEsitoRevisione(db, chiavi[2], { esito: 'confermato', chi: 'proprietario', nowMs: ORA });
  const f1 = await funnel(db, { nowMs: ORA });
  eq(f1.visti, 21, 'visti invariato');
  eq(f1.rientrati, 2, 'due rientri');
  eq(f1.revisione.verificate, 3, 'tre verificate');
  eq(f1.revisione.perEsito.confermato, 1, 'un confermato');
  eq(f1.tassi.rientroPct, 66.7, 'tasso di rientro 2/3');
  eq(f1.tassi.scartoPct, f0.tassi.scartoPct, 'il rientro non riscrive gli scarti storici');
});

await test('funnel: chiavi solo in coda, chiave duplicata contata una volta', async () => {
  const { db } = freshDb();
  await campionaRevisione(db, { scarti: scartiSintetici(2), n: 2, stamp: 's', nowMs: ORA, rnd: rndDaSeme(17) });
  const f = await funnel(db, { nowMs: ORA });
  eq(f.visti, 2, 'visti dalla sola coda');
  eq(f.scartati, 0, 'nessun mark');
  eq(f.tassi.scartoPct, 0, 'tasso zero');
  eq(f.tassi.selezionePct, 0, 'tasso zero');

  // Stessa chiave anche nei mark: UNION deduplica, nessun doppio conteggio.
  await insMark(db, 'scarto', 'subito:1', { motivo: 'Zona' });
  const f2 = await funnel(db, { nowMs: ORA });
  eq(f2.visti, 2, 'visti invariato');
  eq(f2.scartati, 1, 'scartati +1');
});

await test('funnel: fase selezionato e ultima fase contate correttamente', async () => {
  const { db } = freshDb();
  await insPipe(db, 'a:1', 'selezionato');
  await insPipe(db, 'a:2', 'contattato');
  await insPipe(db, 'a:3', FASI[FASI.length - 1]);
  const f = await funnel(db, { nowMs: ORA });
  eq(f.perFase.selezionato, 1, 'selezionato');
  eq(f.perFase[FASI[FASI.length - 1]], 1, 'ultima fase');
  eq(f.selezionati, 3, 'selezionati = tutte le pipeline');
  eq(f.contattati, 2, 'contattati o oltre');
  eq(f.chiusi, 1, 'chiusi');
});

// ── persistiFunnel / funnelPersistito ────────────────────────────────────────
console.log('persistiFunnel');

await test('scrive nello store funnel con la forma riga di kvStore', async () => {
  const { db } = freshDb();
  await datasetFunnel(db);
  const f = await funnel(db, { nowMs: ORA });
  const r = await persistiFunnel(db, f, 'run-2026-02-02', ORA);
  eq(r.store, STORE_FUNNEL, 'store');
  eq(r.stamp, 'run-2026-02-02', 'stamp');
  eq(r.potate, 0, 'nessuna potatura');
  eq(r.funnel.stamp, 'run-2026-02-02', 'stamp nella voce');
  eq(r.funnel.salvatoIl, new Date(ORA).toISOString(), 'salvatoIl');
  eq(r.funnel.visti, f.visti, 'conteggi copiati');

  const righe = await all(db, `SELECT k, v, updated_at FROM registry WHERE store=?`, STORE_FUNNEL);
  deepEq(righe.map((x) => x.k).sort(), ['run-2026-02-02', FUNNEL_ULTIMO], 'due chiavi');
  ok(righe.every((x) => x.updated_at === ORA), 'updated_at');
  eq(JSON.parse(righe.find((x) => x.k === FUNNEL_ULTIMO).v).visti, f.visti, 'ultimo = medesimo funnel');

  // Interoperabilità con lo store registry standard del progetto: le righe
  // scritte a mano devono essere leggibili da kvStore senza adattamenti.
  const { kvStore } = await import('./core/registry-store.mjs');
  const store = kvStore(db, STORE_FUNNEL);
  await store.load();
  deepEq(Object.keys(store.all()).sort(), ['run-2026-02-02', FUNNEL_ULTIMO], 'chiavi viste da kvStore');
  eq(store.get(FUNNEL_ULTIMO).visti, f.visti, 'valore letto da kvStore');
  eq(store.get('run-2026-02-02').stamp, 'run-2026-02-02', 'voce storica');
});

await test('stamp vuoto → chiave giorno ISO; sovrascrittura idempotente', async () => {
  const { db } = freshDb();
  const f = await funnel(db, { nowMs: ORA });
  await persistiFunnel(db, f, '   ', ORA);
  await persistiFunnel(db, { ...f, visti: 42 }, '', ORA + 1);
  deepEq((await all(db, `SELECT k FROM registry WHERE store=?`, STORE_FUNNEL)).map((x) => x.k).sort(), [GIORNO_ORA, FUNNEL_ULTIMO], 'chiave giorno ISO');
  const { kvStore } = await import('./core/registry-store.mjs');
  const store = kvStore(db, STORE_FUNNEL);
  await store.load();
  eq(store.get(GIORNO_ORA).visti, 42, 'ultima scrittura vince');
  eq(store.get(FUNNEL_ULTIMO).visti, 42, 'ultimo aggiornato');
  eq(await count(db, 'registry', `WHERE store=?`, STORE_FUNNEL), 2, 'nessuna riga duplicata');
});

await test('potatura dello storico oltre il tetto, "ultimo" sempre salvo', async () => {
  const { db } = freshDb();
  const f = await funnel(db, { nowMs: ORA });
  const totale = FUNNEL_STORICO_MAX + 5;
  for (let i = 0; i < totale; i++) {
    await persistiFunnel(db, { ...f, visti: i }, `2026-01-${String((i % 28) + 1).padStart(2, '0')}-r${String(i).padStart(3, '0')}`, ORA + i);
  }
  eq(await count(db, 'registry', `WHERE store=? AND k<>?`, STORE_FUNNEL, FUNNEL_ULTIMO), FUNNEL_STORICO_MAX, `storico potato a ${FUNNEL_STORICO_MAX}`);
  eq(await count(db, 'registry', `WHERE store=? AND k=?`, STORE_FUNNEL, FUNNEL_ULTIMO), 1, '"ultimo" conservato');
  const letti = await funnelPersistito(db);
  eq(letti.totale, FUNNEL_STORICO_MAX, 'totale');
  eq(letti.storici.length, 30, 'limite di lettura default');
  eq(letti.ultimo.visti, totale - 1, 'ultimo = ultimo run scritto');
});

await test('funnelPersistito: ordine, limite, riga corrotta saltata, db vuoto', async () => {
  const { db } = freshDb();
  const f = await funnel(db, { nowMs: ORA });
  for (const [i, stamp] of ['run-a', 'run-b', 'run-c'].entries()) {
    await persistiFunnel(db, { ...f, visti: i + 1 }, stamp, ORA + i);
  }
  const letti = await funnelPersistito(db);
  eq(letti.totale, 3, 'totale storici');
  deepEq(letti.storici.map((s) => s.id), ['run-c', 'run-b', 'run-a'], 'ordine dal più recente');
  eq(letti.ultimo.stamp, 'run-c', 'ultimo');
  eq(letti.ultimo.visti, 3, 'valore ultimo');
  ok(letti.ultimo.updatedAt > 0, 'updatedAt presente');
  eq((await funnelPersistito(db, { limite: 2 })).storici.length, 2, 'limite rispettato');
  eq((await funnelPersistito(db, { limite: 0 })).storici.length, 3, 'limite assurdo → default 30, ma solo 3 esistono');
  eq((await funnelPersistito(db, { limite: 9999 })).storici.length, 3, 'limite clampato');

  await run(db, `UPDATE registry SET v=? WHERE store=? AND k=?`, '{ non è json', STORE_FUNNEL, 'run-b');
  const dopo = await funnelPersistito(db);
  deepEq(dopo.storici.map((s) => s.id), ['run-c', 'run-a'], 'riga corrotta saltata');
  eq(dopo.totale, 3, 'totale conta anche la corrotta');

  const { db: vuoto } = freshDb();
  const nessun = await funnelPersistito(vuoto);
  eq(nessun.ultimo, null, 'nessun funnel salvato');
  deepEq(nessun.storici, [], 'storici vuoti');
  eq(nessun.totale, 0, 'totale 0');
});

await test('persistiFunnel non scrive fuori dallo store funnel', async () => {
  const { db } = freshDb();
  await run(db, `INSERT INTO registry (store, k, v, updated_at) VALUES ('altro', 'x', '{}', 1)`);
  await persistiFunnel(db, await funnel(db, { nowMs: ORA }), 'run-1', ORA);
  eq(await count(db, 'registry', `WHERE store='altro'`), 1, 'altri store intatti');
  eq(await count(db, 'registry', `WHERE store=?`, STORE_FUNNEL), 2, 'solo funnel');
});

// ── Impostazioni di default ──────────────────────────────────────────────────
console.log('impostazioni');

await test('SETTINGS_DEFAULTS espone le chiavi della revisione', () => {
  eq(SETTINGS_DEFAULTS.revisioneAttiva, true, 'revisioneAttiva');
  eq(SETTINGS_DEFAULTS.funnelPersistito, true, 'funnelPersistito');
  const n = SETTINGS_DEFAULTS.revisioneCampioneRun;
  ok(Number.isInteger(n) && n > 0 && n <= CAMPIONE_MAX, `revisioneCampioneRun ${n} entro il tetto D4`);
  eq(normalizzaCampione(n), n, 'il default passa da normalizzaCampione invariato');
});

// ── cruscotto senza migrazione 0012 (fail-open) ──────────────────────────────
console.log('cruscotto fail-open');

await test('senza 0012 il cruscotto risponde e i blocchi nuovi sono null', async () => {
  const { db } = freshDbSenzaRevisione();
  await insMark(db, 'scarto', 'p:1');
  const { cruscotto } = await import('./core/admin-db.mjs');
  const c = await cruscotto(db);
  for (const k of ['runs', 'counts', 'marksPerKind', 'pipelinePerFase']) ok(k in c, `chiave storica ${k}`);
  eq(c.revisione, null, 'revisione null');
  eq(c.funnel, null, 'funnel null');
  eq(c.funnelPersistito, null, 'funnelPersistito null');
  eq(c.counts.marks, 1, 'il resto funziona');
  // Con la 0012 applicata gli stessi blocchi sono valorizzati.
  const { db: db2 } = freshDb();
  await insMark(db2, 'scarto', 'p:1');
  const c2 = await cruscotto(db2);
  eq(c2.revisione.totale, 0, 'revisione valorizzata');
  eq(c2.funnel.visti, 1, 'funnel valorizzato');
  eq(c2.funnelPersistito.ultimo, null, 'nessun funnel salvato');
});

// ── API admin: view=revisione e op=revisione ─────────────────────────────────
console.log('api admin');

const SECRET = 'pw-di-test';
const req = (path, opts = {}) => new Request(`https://radar.example${path}`, opts);
const cookieValue = (setCookie) => setCookie.split(';')[0];
const json = async (res) => JSON.parse(await res.text());

// env condiviso: CRM_DB è il dbLike con le migrazioni reali, quindi le Functions
// girano esattamente come sul Worker.
const { db } = freshDb();
const env = { CHAT_PASSWORD: SECRET, ADMIN_PASSWORD: 'admin-review-test', CRM_DB: db };
const get = (path, cookie) => onRequestGet({ request: req(path, { headers: { Cookie: cookie, 'X-Admin-Auth': 'admin-review-test' } }), env });
const post = (body, cookie) =>
  onRequestPost({ request: req('/api/admin', { method: 'POST', headers: { Cookie: cookie, 'X-Admin-Auth': 'admin-review-test' }, body: JSON.stringify(body) }), env });
const cookieProp = cookieValue(await makeSiteCookie(SECRET, Date.now(), null, 'proprietario'));
const cookieColl = cookieValue(await makeSiteCookie(SECRET, Date.now(), null, 'collaboratore'));
const cookieOsp = cookieValue(await makeSiteCookie(SECRET, Date.now(), null, 'ospite'));
// Il collaboratore è fuori da OPERATORI_ADMIN_DEFAULT: serve un env che lo ammetta
// esplicitamente, altrimenti il gate risponde 403 prima ancora della op.
const envColl = { CHAT_PASSWORD: SECRET, ADMIN_PASSWORD: 'admin-review-test', CRM_DB: db, ADMIN_OPERATORI: 'proprietario,collaboratore' };
const postAs = (body, cookie, e = env) =>
  onRequestPost({ request: req('/api/admin', { method: 'POST', headers: { Cookie: cookie, 'X-Admin-Auth': 'admin-review-test' }, body: JSON.stringify(body) }), env: e });

await test('GET ?view=revisione: coda, funnel ed enum per la UI', async () => {
  await campionaRevisione(db, { scarti: scartiSintetici(4), n: 4, stamp: 'run-api', nowMs: ORA, rnd: rndDaSeme(20) });
  const res = await get('/api/admin?view=revisione', cookieProp);
  eq(res.status, 200, 'status');
  const b = await json(res);
  eq(b.ok, true, 'ok');
  eq(b.operatore, 'proprietario', 'operatore dal cookie');
  deepEq(b.esiti, ESITI_REVISIONE, 'esiti per i bottoni');
  deepEq(b.stati, STATI_REVISIONE, 'stati per i filtri');
  eq(b.coda.totale, 4, 'coda');
  eq(b.coda.righe.length, 4, 'righe');
  ok(b.coda.righe.every((r) => r.stato === STATO_DA_VERIFICARE), 'tutte da verificare');
  ok(b.funnel && typeof b.funnel.visti === 'number', 'funnel live');
  eq(b.funnel.visti, 4, 'visti = la coda');
  eq(b.funnelPersistito.ultimo, null, 'ancora nulla di salvato');
});

await test('GET ?view=revisione&stato=&limite= filtra la coda', async () => {
  const [chiave] = await chiaviCoda(db);
  await applicaEsitoRevisione(db, chiave, { esito: 'confermato', chi: 'proprietario', nowMs: ORA });
  const b = await json(await get(`/api/admin?view=revisione&stato=${STATO_VERIFICATA}`, cookieProp));
  eq(b.coda.stato, STATO_VERIFICATA, 'stato');
  eq(b.coda.righe.length, 1, 'una sola riga');
  eq(b.coda.righe[0].chiave, chiave, 'chiave');
  eq(b.coda.totale, 4, 'totale complessivo');
  const lim = await json(await get('/api/admin?view=revisione&limite=2', cookieProp));
  eq(lim.coda.righe.length, 2, 'limite applicato');
  const ignoto = await json(await get('/api/admin?view=revisione&stato=pippo', cookieProp));
  eq(ignoto.coda.stato, '', 'stato ignoto ignorato');
});

await test('GET ?view=cruscotto espone i blocchi nuovi senza rompere i vecchi', async () => {
  const b = await json(await get('/api/admin?view=cruscotto', cookieProp));
  eq(b.ok, true, 'ok');
  for (const k of ['runs', 'counts', 'marksPerKind', 'pipelinePerFase']) ok(k in b, `chiave storica ${k}`);
  for (const k of ['revisione', 'funnel', 'funnelPersistito']) ok(k in b, `chiave nuova ${k}`);
  eq(b.revisione.daVerificare, 3, 'coda residua');
  eq(b.revisione.verificate, 1, 'una verificata');
  eq(b.funnel.visti, 4, 'funnel');
});

await test('POST op=revisione scrive l’esito e impone chi dal cookie', async () => {
  const [chiave] = await chiaviCoda(db, 'created_at');
  const res = await postAs({ op: 'revisione', chiave, esito: 'da_rivalutare', nota: 'da rivedere', chi: 'INTRUSO' }, cookieColl, envColl);
  eq(res.status, 200, 'status');
  const b = await json(res);
  eq(b.ok, true, 'ok');
  eq(b.chiave, chiave, 'chiave');
  eq(b.esito, 'da_rivalutare', 'esito');
  eq(b.chi, 'collaboratore', 'chi dal contesto, NON dal body');
  eq(b.rientraNelFunnel, true, 'segnale di rientro');
  deepEq(b.azioni, ['cancella_scarto', 'apri_pipeline'], 'azioni per chi consuma il segnale');
  eq(b.azioneRegola, null, 'nessuna azione su D41');
  const riga = await one(db, `SELECT * FROM ${NOME_TABELLA} WHERE chiave=?`, chiave);
  eq(riga.chi, 'collaboratore', 'chi persistito');
  eq(riga.stato, STATO_VERIFICATA, 'stato');
  eq(riga.nota, 'da rivedere', 'nota');
  eq(await count(db, 'marks'), 0, 'nessun mark scritto');
  eq(await count(db, 'pipeline'), 0, 'nessuna pipeline aperta');
});

await test('POST op=revisione: validazioni 400 e chiave inesistente 404', async () => {
  const noChiave = await post({ op: 'revisione', esito: 'confermato' }, cookieProp);
  eq(noChiave.status, 400, 'chiave mancante');
  ok((await json(noChiave)).error.length > 0, 'messaggio presente');

  const assurdo = await post({ op: 'revisione', chiave: 'subito:1', esito: 'boh' }, cookieProp);
  eq(assurdo.status, 400, 'esito non ammesso');
  ok(/esito/i.test((await json(assurdo)).error), 'messaggio parla di esito');

  const vuoto = await post({ op: 'revisione', chiave: 'subito:1' }, cookieProp);
  eq(vuoto.status, 400, 'esito assente');

  const inesistente = await post({ op: 'revisione', chiave: 'subito:mai-visto', esito: 'confermato' }, cookieProp);
  eq(inesistente.status, 404, 'chiave non in coda');

  const opIgnota = await post({ op: 'pippo' }, cookieProp);
  eq(opIgnota.status, 400, 'op ignota');
  ok(/op non valida: snapshot \| settings \| filters-learned \| revisione/.test((await json(opIgnota)).error), 'elenco op aggiornato');
});

await test('il gate resta fail-closed anche sulla nuova view/op', async () => {
  eq((await onRequestGet({ request: req('/api/admin?view=revisione'), env })).status, 401, 'GET senza cookie');
  eq((await onRequestGet({ request: req('/api/admin?view=revisione', { headers: { Cookie: 'radar_site=spazzatura' } }), env })).status, 401, 'GET con cookie fasullo');
  eq((await get('/api/admin?view=revisione', cookieOsp)).status, 403, 'GET operatore non admin');
  const verificatePrima = await count(db, NOME_TABELLA, `WHERE stato=?`, STATO_VERIFICATA);
  const res = await onRequestPost({
    request: req('/api/admin', { method: 'POST', headers: { Cookie: cookieOsp }, body: JSON.stringify({ op: 'revisione', chiave: 'subito:1', esito: 'confermato' }) }), env,
  });
  eq(res.status, 403, 'POST bloccata');
  eq(await count(db, NOME_TABELLA, `WHERE stato=?`, STATO_VERIFICATA), verificatePrima, 'nessun esito scritto');
  const noDb = await onRequestGet({ request: req('/api/admin?view=revisione', { headers: { Cookie: cookieProp, 'X-Admin-Auth': 'admin-review-test' } }), env: { CHAT_PASSWORD: SECRET, ADMIN_PASSWORD: 'admin-review-test', CRM_DB: null } });
  eq(noDb.status, 503, 'binding D1 mancante');
});

console.log(`\n${passed} test OK`);
if (process.exitCode) console.error('QUALCHE TEST È FALLITO');
