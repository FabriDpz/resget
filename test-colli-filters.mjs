// Test puro del profilo Colli (core/colli-filters.mjs) dopo la decisione D24:
// tetto hard 40.000 € e nuovo hard "Quota ≥ 600 m s.l.m." con la stessa
// semantica fail-open del criterio climatico. Nessuna rete, nessun file:
// applyColli è sincrona e legge ad.quota / ad.clima già timbrati.
import { applyColli } from './core/colli-filters.mjs';
import { PREZZO_MAX, PREZZO_TARGET, QUOTA_MIN } from './core/colli-config.mjs';

let fail = 0;
function caso(nome, ottenuto, atteso) {
  const ok = ottenuto === atteso;
  if (!ok) fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${nome} → ${JSON.stringify(ottenuto)} (atteso ${JSON.stringify(atteso)})`);
}

// Annuncio base: comune del fronte, 2 camere, 1 bagno, cucina, ingresso
// indipendente, giardino, posto camper, mq e stato compatibili, clima idoneo.
function base(over = {}) {
  return {
    id: 'test-1',
    comune: 'Monzuno',
    prezzo: 35000,
    superficieMq: 80,
    camere: 2,
    bagni: 1,
    stato: 'Buono',
    titolo: 'Casa indipendente con giardino',
    descrizione: 'Ingresso indipendente, cucina abitabile, orto e piazzale per camper 7 metri.',
    lat: 44.29,
    lon: 11.26,
    clima: { ok: true, deltaMax: 5.6, mediaMax: 26.4, elev: 750, motivazione: 'luglio 26,4 °C, 5,6 °C sotto Savena (≥5)' },
    ...over,
  };
}
const quota = (elev) => (elev == null
  ? { ok: null, motivazione: 'coordinate non disponibili' }
  : { ok: elev >= QUOTA_MIN, elev, fonte: 'test', motivazione: `quota ${elev} m s.l.m.` });
const criterio = (p, label) => (p.colli.criteri || []).find((c) => c.label === label) || null;

// ── 1. Costanti della decisione D24 ──
console.log('=== costanti');
caso('PREZZO_MAX = 40000', PREZZO_MAX, 40000);
caso('PREZZO_TARGET invariato = 25000', PREZZO_TARGET, 25000);
caso('QUOTA_MIN = 600', QUOTA_MIN, 600);

// ── 2. Struttura dei criteri ──
console.log('\n=== struttura');
const baseP = applyColli(base({ quota: quota(720) }));
caso('hard totali = 13', baseP.colli.hardTot, 13);
caso('soft totali = 4', baseP.colli.criteri.filter((c) => c.tipo === 'soft').length, 4);
caso('hard quota presente', Boolean(criterio(baseP, `Quota ≥ ${QUOTA_MIN} m s.l.m.`)), true);
caso('hard prezzo usa il tetto 40k', Boolean(criterio(baseP, 'Prezzo ≤ 40.000 €')), true);
caso('soft target usa 25k', Boolean(criterio(baseP, 'Prezzo ≤ 25.000 € (target)')), true);

// ── 3. Quota: sopra / sulla soglia / sotto / non valutabile ──
console.log('\n=== criterio quota');
const sopra = applyColli(base({ quota: quota(720) }));
caso('quota 720 m → ok', criterio(sopra, `Quota ≥ ${QUOTA_MIN} m s.l.m.`).ok, true);
caso('quota 720 m → na = false (criterio valutabile)', criterio(sopra, `Quota ≥ ${QUOTA_MIN} m s.l.m.`).na, false);
caso('quota 720 m + clima ok → Selezionato', sopra.esitoColli, 'Selezionato');
caso('quota 720 m → 13/13 hard', `${sopra.colli.hardOk}/${sopra.colli.hardTot}`, '13/13');

const soglia = applyColli(base({ quota: quota(600) }));
caso('quota esattamente 600 m → ok (≥)', criterio(soglia, `Quota ≥ ${QUOTA_MIN} m s.l.m.`).ok, true);

const sotto = applyColli(base({ quota: quota(599) }));
caso('quota 599 m → non ok', criterio(sotto, `Quota ≥ ${QUOTA_MIN} m s.l.m.`).ok, false);
caso('quota 599 m → hard 12/13', `${sotto.colli.hardOk}/${sotto.colli.hardTot}`, '12/13');
caso('quota 599 m → manca la quota', sotto.colli.manca.includes(`quota ≥ ${QUOTA_MIN} m`), true);
caso('quota 599 m → non Selezionato', sotto.esitoColli === 'Selezionato', false);
caso('quota 599 m → Quasi idoneo (1 solo hard mancante)', sotto.esitoColli, 'Quasi idoneo');

const na = applyColli(base({ quota: quota(null) }));
caso('quota non valutabile → na', criterio(na, `Quota ≥ ${QUOTA_MIN} m s.l.m.`).na, true);
caso('quota non valutabile → hardOk 12, hardNa 1', `${na.colli.hardOk}/${na.colli.hardNa}`, '12/1');
caso('quota non valutabile → Quasi idoneo (fail-open, mai Selezionato)', na.esitoColli, 'Quasi idoneo');
caso('quota non valutabile → motivazione dichiara il non valutabile', /non valutabile/i.test(na.motivazioneColli), true);
caso('quota assente del tutto (ad.quota undefined) → na', criterio(applyColli(base()), `Quota ≥ ${QUOTA_MIN} m s.l.m.`).na, true);
caso('quota assente → mai Selezionato', applyColli(base()).esitoColli === 'Selezionato', false);

// ── 4. Quota e clima sono indipendenti: servono entrambi ──
console.log('\n=== quota + clima');
const climaKo = applyColli(base({ quota: quota(900), clima: { ok: false, deltaMax: 2.4, motivazione: 'solo 2,4 °C sotto Savena' } }));
caso('quota 900 m ma clima ko → non Selezionato', climaKo.esitoColli === 'Selezionato', false);
caso('quota 900 m ma clima ko → quota ok', criterio(climaKo, `Quota ≥ ${QUOTA_MIN} m s.l.m.`).ok, true);
const entrambiNa = applyColli(base({ quota: quota(null), clima: { ok: null, motivazione: 'coordinate non disponibili' } }));
caso('quota e clima entrambi na → Quasi idoneo', entrambiNa.esitoColli, 'Quasi idoneo');
caso('quota e clima entrambi na → hardNa 2', entrambiNa.colli.hardNa, 2);

// ── 5. Tetto prezzo 40.000 € ──
console.log('\n=== prezzo');
caso('35.000 € → hard prezzo ok', criterio(applyColli(base({ quota: quota(700), prezzo: 35000 })), 'Prezzo ≤ 40.000 €').ok, true);
caso('40.000 € (sul tetto) → hard prezzo ok', criterio(applyColli(base({ quota: quota(700), prezzo: 40000 })), 'Prezzo ≤ 40.000 €').ok, true);
caso('40.001 € → hard prezzo ko', criterio(applyColli(base({ quota: quota(700), prezzo: 40001 })), 'Prezzo ≤ 40.000 €').ok, false);
caso('35.000 € → soft target 25k ko', criterio(applyColli(base({ quota: quota(700), prezzo: 35000 })), 'Prezzo ≤ 25.000 € (target)').ok, false);
caso('25.000 € → soft target 25k ok', criterio(applyColli(base({ quota: quota(700), prezzo: 25000 })), 'Prezzo ≤ 25.000 € (target)').ok, true);
const fascia30k = applyColli(base({ quota: quota(700), prezzo: 30000 }));
caso('30.000 € resta ammesso (era il vecchio tetto)', criterio(fascia30k, 'Prezzo ≤ 40.000 €').ok, true);
caso('30.000 € con quota 700 → Selezionato', fascia30k.esitoColli, 'Selezionato');

// ── 6. Quasi idoneo: soglia "al più 3 mancanti" (hardOk ≥ max(5, tot-3-na)) ──
console.log('\n=== quasi idoneo');
const quattroMancanti = applyColli(base({
  quota: quota(400), bagni: 0, superficieMq: 30, camere: 1,
}));
caso('4 hard mancanti (quota, bagno, mq, camere) → Escluso (9 < max(5,13-3))', quattroMancanti.esitoColli, 'Escluso');
const dueMancanti = applyColli(base({ quota: quota(400), bagni: 0 }));
caso('2 hard mancanti → Quasi idoneo (11 ≥ max(5, 13-3))', dueMancanti.esitoColli, 'Quasi idoneo');

console.log(fail === 0 ? '\nTUTTI I TEST OK' : `\n${fail} TEST FALLITI`);
process.exit(fail === 0 ? 0 : 1);
