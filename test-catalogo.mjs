// Test del catalogo criteri + valutatore unico (incremento B del refactoring).
// 1) Ogni parametro/funzione citato dal catalogo esiste nel modulo autorevole
//    (controllo automatico anti-disallineamento indice ↔ codice).
// 2) valuta() e applyProfiles() producono gli STESSI esiti (parità raccolta/build).
// 3) reasonCodes mappa ogni motivazione reale del dataset a un ID del catalogo.
// 4) Casi minimi di accettazione del prompt (confini inclusivi, dati mancanti,
//    esclusioni per-profilo, 3 camere, bilocale convertibile).
//   node test-catalogo.mjs
import fs from 'node:fs';
import path from 'node:path';
import { CRITERI, criterio, POLICY_VERSION } from './core/criteri.mjs';
import { reasonFor, reasonCodes } from './core/reason-codes.mjs';
import { valuta, valutaProfilo, esclusioniCerteCard } from './core/valutatore.mjs';
import { applyProfiles, applyFilters, PROFILES } from './core/filters.mjs';
import { defaultProfile } from './core/profiles.mjs';

let ok = 0, ko = 0;
const check = (name, cond, detail = '') => {
  if (cond) { ok++; console.log(`  OK   ${name}`); }
  else { ko++; console.log(`  FAIL ${name} ${detail}`); }
};

console.log('— Catalogo: parametri e funzioni autorevoli esistono —');
const modCache = new Map();
for (const c of CRITERI) {
  for (const ref of [c.parametro, c.funzione].filter(Boolean)) {
    const file = path.resolve(ref.file);
    check(`${c.id}: file ${ref.file} esiste`, fs.existsSync(file));
    if (!fs.existsSync(file)) continue;
    if (!modCache.has(ref.file)) modCache.set(ref.file, await import(`./${ref.file}`));
    const mod = modCache.get(ref.file);
    const key = ref.export || ref.nome;
    if (ref.export) {
      check(`${c.id}: export ${key} presente`, mod[key] !== undefined);
    } else if (ref.nome && !ref.nome.includes('/')) {
      check(`${c.id}: funzione ${key} esportata`, typeof mod[key] === 'function');
    }
  }
  if (c.test) check(`${c.id}: test ${c.test} esiste`, fs.existsSync(path.resolve(c.test)));
}
check('ID criterio univoci', new Set(CRITERI.map((c) => c.id)).size === CRITERI.length);
check('criterio(id) risolve', criterio('min-superficie')?.parametro?.export === 'PROFILES');
check('policy version presente', typeof POLICY_VERSION === 'string' && POLICY_VERSION.length > 0);

console.log('— Parità valuta() ↔ applyProfiles() su fixture —');
const base = {
  comune: 'Bologna', lat: 44.4949, lon: 11.3426, prezzo: 120000,
  locali: 1, camere: 0, bagni: 1, piano: 'Terra', tipologia: 'Appartamento',
  descrizione: 'Monolocale in zona centrale, luminoso e silenzioso, ottime finiture interne.', stato: 'Buono / Abitabile',
};
const fixtures = [
  { ...base, superficieMq: 20 }, { ...base, superficieMq: 19 }, { ...base, superficieMq: 39 },
  { ...base, superficieMq: 44, locali: 3, camere: 2, prezzo: 150000 },
  { ...base, superficieMq: 45, locali: 3, camere: 2, prezzo: 160000 },
  { ...base, superficieMq: 60, locali: 2, camere: 1, prezzo: 150000 },
  { ...base, superficieMq: 60, locali: 2, camere: 1, prezzo: 150001 },
  { ...base, superficieMq: 30, prezzo: 130000 }, { ...base, superficieMq: 30, prezzo: 130001 },
  { ...base, superficieMq: null }, { ...base, superficieMq: 70, locali: 4, camere: 3 },
  { ...base, superficieMq: 70, locali: 2, camere: 1, descrizione: 'Bilocale con possibilità di ricavare la seconda camera dal soggiorno.' },
  { ...base, superficieMq: 70, locali: 2, camere: 1 },
  { ...base, prezzo: null }, { ...base, superficieMq: 50, descrizione: 'RIF' },
  { ...base, superficieMq: 50, camere: null, camerePlanimetria: 1 },
  { ...base, superficieMq: 50, camere: 2, camerePlanimetria: 1 },
  { ...base, superficieMq: 50, lat: null, lon: null },
  { ...base, superficieMq: 50, poi: { rank: 24 } }, { ...base, superficieMq: 50, poi: { rank: 25 } },
];
for (const [i, f] of fixtures.entries()) {
  const a1 = { ...f }; const a2 = { ...f };
  const legacy = applyProfiles(a1, { maxKm: 3, minPoi: 25 });
  const v = valuta(a2, { stadio: 'build', maxKm: 3, minPoi: 25 });
  const same = legacy.esito === v.esiti.BIG.esito && legacy.motivazione === v.esiti.BIG.motivazione
    && legacy.esitoSma === v.esiti.SMA.esito && legacy.motivazioneSma === v.esiti.SMA.motivazione
    && legacy.esitoMic === v.esiti.MIC.esito && legacy.motivazioneMic === v.esiti.MIC.motivazione
    && legacy.convertibile === v.convertibile && legacy.distanzaKm === v.distanzaKm;
  check(`fixture ${i}: esiti identici`, same, JSON.stringify({ legacy, v: v.esiti }));
  check(`fixture ${i}: policyVersion`, v.policyVersion === POLICY_VERSION);
}

console.log('— Confini inclusivi e per-profilo (casi di accettazione) —');
const esiti = (ad) => { const v = valuta({ ...ad }, { stadio: 'build', maxKm: 3, minPoi: 25 }); return { BIG: v.esiti.BIG.esito, SMA: v.esiti.SMA.esito, MIC: v.esiti.MIC.esito, v }; };
{
  const r = esiti({ ...base, superficieMq: 20 });
  check('MIC a 20 m² esatti: Selezionato', r.MIC === 'Selezionato');
  check('MIC 19 m²: Escluso (minimo)', esiti({ ...base, superficieMq: 19 }).MIC === 'Escluso');
  const r39 = esiti({ ...base, superficieMq: 39 });
  check('39 m²: MIC ok, BIG/SMA esclusi per superficie', r39.MIC === 'Selezionato' && r39.BIG === 'Escluso' && r39.SMA === 'Escluso');
  check('44 m²: BIG escluso, 45 incluso (D17/D27)', esiti({ ...base, superficieMq: 44, locali: 3, camere: 2, prezzo: 150000 }).BIG === 'Escluso'
    && esiti({ ...base, superficieMq: 45, locali: 3, camere: 2, prezzo: 150000 }).BIG === 'Selezionato');
  const senza = esiti({ ...base, superficieMq: null });
  check('mq assente: non convertito in zero, MIC non escluso per superficie', !senza.v.esiti.MIC.reasonCodes.includes('min-superficie'));
}
{
  const alTetto = esiti({ ...base, superficieMq: 60, locali: 3, camere: 2, prezzo: 170000 });
  check('BIG al tetto 170k: Selezionato', alTetto.BIG === 'Selezionato');
  const sopra = esiti({ ...base, superficieMq: 60, locali: 3, camere: 2, prezzo: 170001 });
  check('170.001 €: BIG, SMA e MIC esclusi per tetto (170/150/130k)', sopra.BIG === 'Escluso' && sopra.v.esiti.BIG.reasonCodes.includes('tetto-prezzo') && sopra.v.esiti.SMA.reasonCodes.includes('tetto-prezzo') && sopra.v.esiti.MIC.reasonCodes.includes('tetto-prezzo'));
  const soloSma = esiti({ ...base, superficieMq: 60, locali: 3, camere: 2, prezzo: 165000 });
  check('165.000 € (150k < p ≤ 170k): BIG Selezionato, tetto esclude SOLO SMA e MIC (per-profilo)', soloSma.BIG === 'Selezionato' && soloSma.v.esiti.SMA.reasonCodes.includes('tetto-prezzo') && soloSma.v.esiti.MIC.reasonCodes.includes('tetto-prezzo') && !soloSma.v.esiti.BIG.reasonCodes.includes('tetto-prezzo'));
  const soloBig2 = esiti({ ...base, superficieMq: 60, locali: 3, camere: 2, prezzo: 145000 });
  check('145.000 €: nessun tetto violato per BIG/SMA; SMA escluso per camere (2≠1)', soloBig2.BIG === 'Selezionato' && !soloBig2.v.esiti.SMA.reasonCodes.includes('tetto-prezzo') && soloBig2.v.esiti.SMA.reasonCodes.includes('camere-min-max'));
  check('MIC al tetto 130k incluso, 130.001 escluso', esiti({ ...base, superficieMq: 30, prezzo: 130000 }).MIC === 'Selezionato' && esiti({ ...base, superficieMq: 30, prezzo: 130001 }).MIC === 'Escluso');
}
{
  const tre = { ...base, superficieMq: 90, locali: 4, camere: 3, prezzo: 150000 };
  const r = esiti(tre);
  check('3 camere: BIG Selezionato', r.BIG === 'Selezionato');
  check('3 camere: SMA e MIC Esclusi', r.SMA === 'Escluso' && r.MIC === 'Escluso');
}
{
  const conv = { ...base, superficieMq: 70, locali: 2, camere: 1, prezzo: 150000, descrizione: 'Bilocale con possibilità di ricavare la seconda camera dal soggiorno.' };
  const r = esiti(conv);
  check('bilocale convertibile documentato: BIG Selezionato', r.BIG === 'Selezionato');
  const vago = { ...conv, descrizione: 'Bilocale frazionabile secondo le esigenze.' };
  check('"frazionabile" isolato: comportamento storico preservato (BIG Selezionato, regex vigente)', esiti(vago).BIG === 'Selezionato');
  const noConv = { ...conv, descrizione: 'Bilocale con camera matrimoniale e soggiorno.' };
  check('bilocale NON convertibile: BIG Escluso con ragione bilocale-convertibile', esiti(noConv).v.esiti.BIG.reasonCodes.includes('bilocale-convertibile'));
}
{
  const zero = esiti({ ...base, superficieMq: 30, camere: 0 });
  check('zero camere documentate ≠ ignote: MIC Selezionato', zero.MIC === 'Selezionato');
  const ignote = esiti({ ...base, superficieMq: 30, camere: null, locali: 2 });
  check('camere ignote: MIC da verificare (reason camere-precedenza)', ignote.v.esiti.MIC.reasonCodes.includes('camere-precedenza'));
  const disc = esiti({ ...base, superficieMq: 60, locali: 2, camere: 2, camerePlanimetria: 1 });
  check('planimetria vs portale discordanti: tutti i profili in verifica, nessuna promozione', disc.v.esiti.BIG.reasonCodes.includes('camere-precedenza') && disc.v.esiti.SMA.reasonCodes.includes('camere-precedenza'));
}
{
  const v = valuta({ ...base, superficieMq: 30, lat: null, lon: null }, { stadio: 'card', maxKm: 3, minPoi: 25 });
  check('stadio card: coordinate in fattiRichiesti (non omissione accertata)', v.fattiRichiesti.some((f) => f.fatto === 'coordinate' && f.stadio === 'enrich'));
  const vb = valuta({ ...base, superficieMq: 30 }, { stadio: 'build', maxKm: 3, minPoi: 25 });
  check('stadio build: coordinate presenti → nessun fatto coordinate pendente', !vb.fattiRichiesti.some((f) => f.fatto === 'coordinate'));
}
{
  check('esclusioniCerteCard: 15 m² + 200k = fuori da ogni profilo', esclusioniCerteCard({ superficieMq: 15, prezzo: 200000 }).length === 2);
  check('esclusioniCerteCard: 30 m² 120k = nessuna esclusione certa (MIC possibile)', esclusioniCerteCard({ superficieMq: 30, prezzo: 120000 }).length === 0);
  check('esclusioniCerteCard: card senza mq non prova violazione', esclusioniCerteCard({ superficieMq: null, prezzo: 120000 }).length === 0);
}

console.log('— valutaProfilo(): un profilo per volta, parametri dal profilo (D65) —');
{
  const big = defaultProfile('big'), sma = defaultProfile('sma'), mic = defaultProfile('mic');
  for (const [id, prof, key] of [['big', big, 'BIG'], ['sma', sma, 'SMA'], ['mic', mic, 'MIC']]) {
    let diffs = 0;
    for (const f of fixtures) {
      const a1 = { ...f }; const a2 = { ...f };
      const v = valuta(a2, { stadio: 'build', maxKm: 3, minPoi: 25 });
      const r = valutaProfilo(a1, prof, { maxKm: prof.params.maxKm, minPoi: prof.params.minPoi });
      if (r.esito !== v.esiti[key].esito || r.motivazione !== v.esiti[key].motivazione
        || JSON.stringify(r.reasonCodes) !== JSON.stringify(v.esiti[key].reasonCodes)) diffs++;
      if (a1.motivazioneFiltro !== undefined) diffs++;
    }
    check(`profilo ${id}: parità con valuta().esiti.${key} su ${fixtures.length} fixture`, diffs === 0, `${diffs} differenze`);
  }
  // I parametri del profilo vincono sui default: tetto più basso → escluso.
  const ad = { ...base, superficieMq: 60, locali: 3, camere: 2, prezzo: 145000 };
  const stretto = { ...big, params: { ...big.params, maxPrezzo: 140000 } };
  check('profilo con maxPrezzo 140k: annuncio 145k escluso per tetto', valutaProfilo({ ...ad }, stretto).reasonCodes.includes('tetto-prezzo'));
  check('profilo big default: stesso annuncio selezionato', valutaProfilo({ ...ad }, big).esito === 'Selezionato');
  const colli = defaultProfile('colline');
  const adColli = {
    comune: 'Pianoro', prezzo: 30000, superficieMq: 60, lat: 44.38, lon: 11.34, locali: 3, camere: 1,
    descrizione: 'Casale in pietra sui colli con vista panoramica e terreno.', stato: 'Buono / Abitabile',
  };
  const rc = valutaProfilo({ ...adColli }, colli);
  check('profilo colline: esito + criteri colli', ['Selezionato', 'Quasi idoneo', 'Escluso'].includes(rc.esito) && rc.colli?.criteri?.length > 0);
  check('profilo colline: prezzoMax dal profilo (tetto 40k → 41k escluso)', valutaProfilo({ ...adColli, prezzo: 41000 }, colli).esito === 'Escluso');
  const abita = defaultProfile('abitazione');
  const adAbit = {
    comune: 'Pianoro', prezzo: 350000, superficieMq: 140, locali: 5, camere: 3, bagni: 2,
    descrizione: 'Casa indipendente su un piano, tre camere finestrate, due bagni finestrati, soggiorno e cucina separati, garage e cantina, ampio giardino 300 mq, corte 250 mq per camper e auto, terrazzo panoramico.',
    stato: 'Ottimo / Abitabile',
    poi: { treno: { distanzaM: 300, nome: 'Pianoro' }, bus: { distanzaM: 200, nome: 'Fermata' } },
  };
  const ra = valutaProfilo({ ...adAbit }, abita);
  check('profilo abitazione: esito + criteri abitazione', ['Selezionato', 'Quasi idoneo', 'Escluso'].includes(ra.esito) && ra.abitazione?.criteri?.length > 0);
  check('profilo abitazione: comune fuori Pianoro escluso', valutaProfilo({ ...adAbit, comune: 'Bologna' }, abita).esito === 'Escluso');
  check('profilo abitazione: prezzo oltre 400k escluso', valutaProfilo({ ...adAbit, prezzo: 450000 }, abita).esito === 'Escluso');
  check('profilo abitazione: motivazione mappata', valutaProfilo({ ...adAbit, comune: 'Bologna' }, abita).reasonCodes.includes('abitazione-hard'));
  check('kind sconosciuto: valutaProfilo solleva', (() => { try { valutaProfilo({ ...ad }, { id: 'x', kind: 'boh', params: {} }); return false; } catch { return true; } })());
}

console.log('— reasonCodes: ogni motivazione reale del dataset è mappata —');
{
  // Campione reale: ultimo JSON di alcuni portali rappresentativi.
  const portali = ['trovit', 'subito', 'idealista', 'mitula', 'trovacasa', 'immobiliare.it'];
  let nonMappate = 0, tot = 0;
  for (const dir of portali) {
    const out = path.join(dir, 'output');
    if (!fs.existsSync(out)) continue;
    const files = fs.readdirSync(out).filter((f) => /^annunci-.*\.json$/.test(f))
      .map((f) => ({ f, m: fs.statSync(path.join(out, f)).mtimeMs })).sort((a, b) => a.m - b.m);
    if (!files.length) continue;
    const ads = JSON.parse(fs.readFileSync(path.join(out, files[files.length - 1].f), 'utf8'));
    for (const a of ads) {
      const v = applyProfiles({ ...a }, { maxKm: 3, minPoi: 25 });
      for (const mot of [v.motivazione, v.motivazioneSma, v.motivazioneMic]) {
        for (const code of reasonCodes(mot)) {
          tot++;
          if (code.startsWith('non-mappata:')) { nonMappate++; console.log(`    non mappata: ${code}`); }
        }
      }
    }
  }
  check(`reasonCodes su dataset reale (${tot} ragioni): 0 non mappate`, nonMappate === 0, `${nonMappate} non mappate`);
  check('reasonFor("Tutti i criteri soddisfatti") = null (nessuna esclusione)', reasonFor('Tutti i criteri soddisfatti') === null);
}

console.log(`\n${ok} OK, ${ko} FAIL`);
process.exit(ko === 0 ? 0 : 1);