// Test del motore criteri del profilo ABITAZIONE (core/abitazione-filters.mjs):
// annuncio ideale selezionato, casi "na" → quasi idoneo, blocchi e criteri hard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAbitazione } from './core/abitazione-filters.mjs';

const OPTS = {
  family: 'abitazione',
  comuni: ['pianoro'],
  prezzoMin: 0,
  maxPrezzo: 400000,
  minCamere: 3,
  maxCamere: null,
  minBagni: 2,
  minLocali: 3,
  minSuperficie: 80,
  condizione: 'default',
  camereEsatte: null,
  escludiSeminterrati: true,
  escludiPianiAltiSenzaAscensore: true,
  escludiLocati: true,
  escludiAste: true,
  escludiNudaProprieta: true,
  escludiQuoteParziali: true,
  stazioneMaxM: 500,
  busMaxM: 500,
  giardinoMinMq: 200,
  corteMinMq: 200,
  pianoUnico: true,
  camereFinestrate: true,
  bagniFinestrati: true,
  garageRichiesto: true,
  cantinaRichiesta: true,
  soggiornoCucinaSeparati: true,
  terrazzoPanoramicoOpzionale: true,
};

// Annuncio completo che soddisfa tutti i criteri hard.
function annuncioCompleto(over = {}) {
  return {
    comune: 'Pianoro',
    prezzo: 350000,
    superficieMq: 140,
    locali: 5,
    camere: 3,
    bagni: 2,
    pianoSolo: 'piano unico',
    stato: 'ottimo',
    titolo: 'Villa a Pianoro',
    descrizione: 'Tre camere finestrate, due bagni finestrati, garage, cantina. '
      + 'Soggiorno e cucina separati, piano unico. '
      + 'Ampio giardino privato 500 mq e corte di 300 mq per camper e auto. '
      + 'Terrazzo panoramico con vista collina.',
    altreCaratteristiche: '',
    poi: { treno: { distanzaM: 300 }, bus: { distanzaM: 200 } },
    ...over,
  };
}

const labelCriterio = (r, label) => r.abitazione.criteri.find((c) => c.label === label);

test('abitazione: annuncio completo → Selezionato', () => {
  const r = applyAbitazione(annuncioCompleto(), OPTS);
  assert.equal(r.esitoAbitazione, 'Selezionato', r.motivazioneAbitazione);
  assert.equal(r.motivazioneAbitazione, 'Tutti i criteri soddisfatti');
  assert.equal(r.abitazione.hardOk, r.abitazione.hardTot);
  assert.deepEqual(r.abitazione.manca, []);
  assert.ok(r.abitazione.hardTot >= 14, `hardTot=${r.abitazione.hardTot}`);
  assert.ok(r.abitazione.score > 50);
});

test('abitazione: solo criteri non valutabili → Quasi idoneo con motivazione na', () => {
  const ad = annuncioCompleto({
    poi: undefined,
    descrizione: 'Garage, cantina. Soggiorno e cucina separati, piano unico. '
      + 'Ampio giardino privato 500 mq e corte di 300 mq per camper e auto.',
  });
  const r = applyAbitazione(ad, OPTS);
  assert.equal(r.esitoAbitazione, 'Quasi idoneo', r.motivazioneAbitazione);
  assert.ok(r.abitazione.hardNa > 0);
  assert.ok(r.motivazioneAbitazione.startsWith('Tutti i criteri verificabili soddisfatti; non valutabile: '),
    r.motivazioneAbitazione);
  assert.ok(r.abitazione.manca.includes('Camere finestrate'));
  assert.ok(r.abitazione.manca.includes('Stazione ≤ 500 m'));
});

test('abitazione: comune diverso → Escluso', () => {
  const r = applyAbitazione(annuncioCompleto({ comune: 'Bologna' }), OPTS);
  assert.equal(r.esitoAbitazione, 'Escluso');
  assert.ok(r.abitazione.manca.includes('Comune ammesso'));
});

test('abitazione: prezzo oltre 400k → Escluso con label prezzo in manca', () => {
  const r = applyAbitazione(annuncioCompleto({ prezzo: 450000 }), OPTS);
  assert.equal(r.esitoAbitazione, 'Escluso');
  const labelPrezzo = r.abitazione.manca.find((l) => l.startsWith('Prezzo ≤'));
  assert.ok(labelPrezzo, JSON.stringify(r.abitazione.manca));
  assert.equal(labelCriterio(r, labelPrezzo).ok, false);
});

test('abitazione: duplex e scala interna → fail piano unico', () => {
  for (const testo of ['Villa duplex con ampio giardino', 'Casa con scala interna e taverna']) {
    const r = applyAbitazione(annuncioCompleto({ descrizione: `${annuncioCompleto().descrizione} ${testo}` }), OPTS);
    const c = labelCriterio(r, 'Tutta su un piano');
    assert.ok(c, 'criterio piano unico presente');
    assert.equal(c.ok, false, testo);
    assert.equal(c.na, false, testo);
    assert.notEqual(r.esitoAbitazione, 'Selezionato');
  }
});

test('abitazione: open space / cucina a vista → fail soggiorno e cucina separati', () => {
  for (const testo of ['Zona giorno open space', 'Cucina a vista sul giardino']) {
    const ad = annuncioCompleto({ descrizione: `${annuncioCompleto().descrizione} ${testo}` });
    const r = applyAbitazione(ad, OPTS);
    const c = labelCriterio(r, 'Soggiorno e cucina separati');
    assert.ok(c, 'criterio soggiorno/cucina presente');
    assert.equal(c.ok, false, testo);
    assert.match(c.dettaglio, /^(open space|cucina a vista)$/i);
    assert.notEqual(r.esitoAbitazione, 'Selezionato');
  }
});

test('abitazione: assenza cantina → fail', () => {
  const ad = annuncioCompleto({
    cantina: false,
    descrizione: 'Tre camere finestrate, due bagni finestrati, garage. '
      + 'Soggiorno e cucina separati, piano unico. '
      + 'Ampio giardino privato 500 mq e corte di 300 mq per camper e auto.',
  });
  const r = applyAbitazione(ad, OPTS);
  const c = labelCriterio(r, 'Cantina');
  assert.equal(c.ok, false);
  assert.ok(r.abitazione.manca.includes('Cantina'));
});

test('abitazione: immobile locato → sempre Escluso, mai Quasi idoneo', () => {
  const ad = annuncioCompleto({
    descrizione: `${annuncioCompleto().descrizione} Appartamento locato con contratto in essere.`,
  });
  const r = applyAbitazione(ad, OPTS);
  assert.equal(r.esitoAbitazione, 'Escluso', r.motivazioneAbitazione);
  const c = labelCriterio(r, 'Vendita piena residenziale');
  assert.equal(c.ok, false);
  assert.notEqual(r.esitoAbitazione, 'Quasi idoneo');
});

test('abitazione: affitto → sempre Escluso', () => {
  const ad = annuncioCompleto({
    prezzo: 800,
    descrizione: `${annuncioCompleto().descrizione} Affittasi appartamento arredato.`,
  });
  const r = applyAbitazione(ad, OPTS);
  assert.equal(r.esitoAbitazione, 'Escluso', r.motivazioneAbitazione);
  const c = labelCriterio(r, 'Vendita piena residenziale');
  assert.equal(c.ok, false);
});

test('abitazione: stazione a 600 m e bus a 1200 m → fail', () => {
  const r = applyAbitazione(annuncioCompleto({
    poi: { treno: { distanzaM: 600 }, bus: { distanzaM: 1200 } },
  }), OPTS);
  assert.equal(labelCriterio(r, 'Stazione ≤ 500 m').ok, false);
  assert.equal(labelCriterio(r, 'Fermata bus ≤ 500 m').ok, false);
  assert.ok(r.abitazione.manca.includes('Stazione ≤ 500 m'));
  assert.ok(r.abitazione.manca.includes('Fermata bus ≤ 500 m'));
});

test('abitazione: garage riconosciuto da "posti auto" (plurale) e negato da "senza posti auto"', () => {
  const conTesto = (extra) => applyAbitazione(annuncioCompleto({
    descrizione: 'Tre camere finestrate, due bagni finestrati, cantina. '
      + 'Soggiorno e cucina separati, piano unico. '
      + `Ampio giardino privato 500 mq e corte di 300 mq per camper e auto. ${extra}`,
  }), OPTS);
  // Caso reale (#358): "2/3 posti auto all'interno della propria corte privata".
  let c = labelCriterio(conTesto("Si ha la possibilità di avere 2/3 posti auto all'interno della propria corte privata."), 'Garage / posto auto');
  assert.equal(c.ok, true, JSON.stringify(c));
  assert.equal(c.na, false);
  // La negazione resta negata.
  c = labelCriterio(conTesto('Vendesi senza posti auto.'), 'Garage / posto auto');
  assert.equal(c.ok, false);
  assert.equal(c.na, false);
});

test('abitazione: numeri con separatore migliaia ("6.000 mq") letti correttamente', () => {
  const r = applyAbitazione(annuncioCompleto({
    descrizione: 'Tre camere finestrate, due bagni finestrati, garage, cantina. '
      + 'Soggiorno e cucina separati, piano unico. '
      + 'Giardino/terreno di ca 6.000 mq. Corte di 1.200 mq.',
  }), OPTS);
  const g = labelCriterio(r, 'Giardino ≥ 200 mq');
  const c = labelCriterio(r, 'Corte ≥ 200 mq per camper e auto');
  assert.equal(g.ok, true, JSON.stringify(g));
  assert.equal(c.ok, true, JSON.stringify(c));
  // Il decimale con la virgola continua a funzionare e la soglia resta attiva.
  const sotto = applyAbitazione(annuncioCompleto({
    descrizione: 'Tre camere finestrate, due bagni finestrati, garage, cantina. '
      + 'Soggiorno e cucina separati, piano unico. Giardino di 150 mq. Corte di 1.000 mq.',
  }), OPTS);
  assert.equal(labelCriterio(sotto, 'Giardino ≥ 200 mq').ok, false);
  assert.equal(labelCriterio(sotto, 'Corte ≥ 200 mq per camper e auto').ok, true);
  const conVirgola = applyAbitazione(annuncioCompleto({
    descrizione: 'Tre camere finestrate, due bagni finestrati, garage, cantina. '
      + 'Soggiorno e cucina separati, piano unico. Giardino di 250,5 mq. Corte di 300 mq.',
  }), OPTS);
  assert.equal(labelCriterio(conVirgola, 'Giardino ≥ 200 mq').ok, true);
});

test('abitazione: giardino/corte sotto soglia, testo debole e assente', () => {
  const base = annuncioCompleto();
  const conTesto = (extra) => applyAbitazione(annuncioCompleto({
    descrizione: `Tre camere finestrate, due bagni finestrati, garage, cantina. `
      + `Soggiorno e cucina separati, piano unico. ${extra}`,
  }), OPTS);

  // giardino 150 mq → fail; corte 100 mq → fail
  let r = conTesto('Giardino di 150 mq e corte di 100 mq.');
  assert.equal(labelCriterio(r, 'Giardino ≥ 200 mq').ok, false);
  assert.equal(labelCriterio(r, 'Corte ≥ 200 mq per camper e auto').ok, false);
  assert.equal(labelCriterio(r, 'Giardino ≥ 200 mq').dettaglio, 150);
  assert.equal(labelCriterio(r, 'Corte ≥ 200 mq per camper e auto').dettaglio, 100);
  r = conTesto('150 mq di giardino e 300 mq di corte.');
  assert.equal(labelCriterio(r, 'Giardino ≥ 200 mq').dettaglio, 150);
  assert.equal(labelCriterio(r, 'Corte ≥ 200 mq per camper e auto').ok, true);

  // giardino senza mq ma "giardino privato" → ok; solo "giardino" → na
  r = conTesto('Giardino privato. Corte di 250 mq.');
  assert.equal(labelCriterio(r, 'Giardino ≥ 200 mq').ok, true);
  r = conTesto('Giardino. Corte di 250 mq.');
  const g = labelCriterio(r, 'Giardino ≥ 200 mq');
  assert.equal(g.ok, false);
  assert.equal(g.na, true);

  // giardino/corte assenti → fail
  r = conTesto('');
  assert.equal(labelCriterio(r, 'Giardino ≥ 200 mq').ok, false);
  assert.equal(labelCriterio(r, 'Giardino ≥ 200 mq').na, false);
  assert.equal(labelCriterio(r, 'Corte ≥ 200 mq per camper e auto').ok, false);
  assert.equal(labelCriterio(r, 'Corte ≥ 200 mq per camper e auto').na, false);
  void base;
});

test('abitazione: quasiRank e criteri presenti, crescente con i criteri soddisfatti', () => {
  const r1 = applyAbitazione(annuncioCompleto(), OPTS);
  const r2 = applyAbitazione(annuncioCompleto({
    descrizione: 'Appartamento in centro, garage, cantina. Due bagni finestrati, tre camere finestrate. '
      + 'Soggiorno e cucina separati, piano unico.',
  }), OPTS);
  const r3 = applyAbitazione(annuncioCompleto({
    prezzo: 600000,
    descrizione: 'Appartamento in centro.',
    poi: { treno: { distanzaM: 2000 }, bus: { distanzaM: 2000 } },
  }), OPTS);

  for (const r of [r1, r2, r3]) {
    assert.equal(typeof r.abitazione.quasiRank, 'number');
    assert.ok(Array.isArray(r.abitazione.criteri));
    assert.ok(r.abitazione.hardTot >= 14);
    assert.ok(r.abitazione.score >= 0 && r.abitazione.score <= 100);
    assert.equal(r.abitazione.criteri.length, r.abitazione.criteriTotali);
    assert.equal(r.abitazione.criteriSoddisfatti, r.abitazione.criteri.filter((c) => c.ok).length);
    for (const c of r.abitazione.criteri) {
      assert.ok('label' in c && 'tipo' in c && 'ok' in c && 'evidenza' in c);
    }
  }
  assert.ok(r1.abitazione.quasiRank > r2.abitazione.quasiRank,
    `${r1.abitazione.quasiRank} vs ${r2.abitazione.quasiRank}`);
  assert.ok(r2.abitazione.quasiRank > r3.abitazione.quasiRank,
    `${r2.abitazione.quasiRank} vs ${r3.abitazione.quasiRank}`);
  assert.ok(r1.abitazione.hardOk > r2.abitazione.hardOk);
  assert.ok(r2.abitazione.hardOk > r3.abitazione.hardOk);
});

test('abitazione: seminterrato e piano alto senza ascensore', () => {
  let r = applyAbitazione(annuncioCompleto({ pianoSolo: 'seminterrato', piano: 'seminterrato' }), OPTS);
  assert.equal(labelCriterio(r, 'Non seminterrato').ok, false);
  r = applyAbitazione(annuncioCompleto({ pianoSolo: '', piano: '4', ascensore: 'no' }), OPTS);
  assert.equal(labelCriterio(r, 'Piano alto con ascensore').ok, false);
});
