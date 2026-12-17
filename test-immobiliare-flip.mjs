import assert from 'node:assert/strict';
import { analyzeFlip, computeMedians } from './immobiliare.it/flip.mjs';

const ad = {
  id: 'test-no-override',
  comune: 'Bologna',
  zona: 'Zona senza override',
  prezzo: 100000,
  prezzoMq: '2.000 €/m²',
  superficieMq: 50,
  stato: 'Da ristrutturare',
  descrizione: 'Appartamento da ristrutturare.',
};

const medians = computeMedians([ad]);
assert.equal(medians.medianaZona('zona senza override'), 2000);
analyzeFlip([ad]);
assert.ok(ad.flip);

console.log('✅ Analisi FLIP: comparabili in zona senza override e annuncio parziale');
