// ---------------------------------------------------------------------------
// Collaudo del ponte marks → raccolta (core/marks-snapshot.mjs, D38):
// matching, skip e riapertura al ribasso ≥ soglia. Modulo puro, nessuna rete.
//
//   node test-marks-skip.mjs
// ---------------------------------------------------------------------------

import { marksIndex, matchMarcato, scartoRiapribile, decisioneCard } from './core/marks-snapshot.mjs';

let passed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    console.error(`  FAIL ${name}\n       ${err.message}`);
    process.exitCode = 1;
  }
};

const REG = {
  scarto: {
    'subito:1': { motivo: 'troppo caro', categorie: ['prezzo'], data: '2026-12-10', url: 'https://x.it/annunci/123', prezzo: 150000 },
    'idealista:9': { motivo: 'ristrutturato', categorie: ['stato'], data: '2026-12-10', url: '' },
    'caasa:c1': { motivo: 'zona', categorie: ['zona'], data: '2026-12-10', url: 'https://www.caasa.it/ClickTag?id=77' },
  },
  visitato: {
    'wikicasa:5': { motivo: '', categorie: [], data: '2026-12-11', url: 'https://wikicasa.it/a/555' },
  },
};
const idx = marksIndex(REG);

console.log('Matching');
test('match per chiave diretta, scarto vince sul visitato', () => {
  const h = matchMarcato(idx, { portale: 'subito', id: '1' });
  if (h?.kind !== 'scarto' || h.chiave !== 'subito:1') throw new Error('match chiave errato');
  const h2 = matchMarcato(idx, { portale: 'wikicasa', id: '5' });
  if (h2?.kind !== 'visitato') throw new Error('visitato non matchato');
});
test('match per URL confrontabile; URL tracker NON matcha', () => {
  const h = matchMarcato(idx, { portale: 'attico', id: 'x', url: 'https://x.it/annunci/123/?utm=1' });
  if (h?.chiave !== 'subito:1') throw new Error('match URL fallito');
  const t = matchMarcato(idx, { portale: 'mitula', id: 'y', url: 'https://www.caasa.it/ClickTag?id=99' });
  if (t) throw new Error('tracker generico ha matchato (D36 violata)');
});
test('annuncio non marcato → null; idx null → null', () => {
  if (matchMarcato(idx, { portale: 'subito', id: '777' })) throw new Error('falso positivo');
  if (matchMarcato(null, { portale: 'subito', id: '1' })) throw new Error('idx null non gestito');
});

console.log('Riapertura al ribasso');
test('scarto prezzo: ribasso ≥10% riapre, <10% no', () => {
  const e = REG.scarto['subito:1']; // prezzo 150000
  if (!scartoRiapribile(e, 135000, 10)) throw new Error('135k = -10% esatti: deve riaprire');
  if (scartoRiapribile(e, 136000, 10)) throw new Error('-9,3%: non deve riaprire');
  if (!scartoRiapribile(e, 120000, 10)) throw new Error('-20%: deve riaprire');
});
test('categoria non-prezzo non riapre mai; prezzo mancante non riapre', () => {
  if (scartoRiapribile(REG.scarto['idealista:9'], 1000, 10)) throw new Error('stato ha riaperto');
  if (scartoRiapribile({ categorie: ['prezzo'] }, 1000, 10)) throw new Error('senza prezzo salvato ha riaperto');
  if (scartoRiapribile(REG.scarto['subito:1'], null, 10)) throw new Error('senza prezzo card ha riaperto');
});
test('soglia configurabile (settings)', () => {
  const e = REG.scarto['subito:1'];
  if (!scartoRiapribile(e, 142000, 5)) throw new Error('soglia 5%: -5,3% deve riaprire');
  if (scartoRiapribile(e, 142000, 10)) throw new Error('soglia 10%: -5,3% non deve riaprire');
});

console.log('Decisione card');
test('card non marcata → scarica; scarto senza ribasso → skip', () => {
  if (decisioneCard(idx, { portale: 'subito', id: '777' }).azione !== 'scarica') throw new Error('non marcata non scarica');
  const d = decisioneCard(idx, { portale: 'subito', id: '1', prezzo: 149000 });
  if (d.azione !== 'skip' || d.kind !== 'scarto') throw new Error('scarto lieve non skippa');
});
test('scarto-per-prezzo con ribasso ≥10% → riapri; visitato → skip sempre', () => {
  const d = decisioneCard(idx, { portale: 'subito', id: '1', prezzo: 130000 });
  if (d.azione !== 'riapri' || d.chiave !== 'subito:1') throw new Error('riapertura mancata');
  const v = decisioneCard(idx, { portale: 'wikicasa', id: '5', prezzo: 1 });
  if (v.azione !== 'skip') throw new Error('visitato non skippa');
});
test('fail-open: idx null o interruttore spento → scarica tutto', () => {
  if (decisioneCard(null, { portale: 'subito', id: '1' }).azione !== 'scarica') throw new Error('idx null non fail-open');
  if (decisioneCard(idx, { portale: 'subito', id: '1' }, { attivo: false }).azione !== 'scarica') throw new Error('interruttore ignorato');
});

console.log(`\n${passed} test OK${process.exitCode ? ' (con FAIL)' : ''}`);