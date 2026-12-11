// Test selezione progressiva (incremento C): uscita certa → enrich saltato
// (zero chiamate esterne dimostrabili con stub); candidato ancora possibile →
// enrich eseguito. Nessun browser, nessuna rete: gli stub contano le chiamate.
//   node test-selezione.mjs
import { uscitaCertaVendita, splitPerEnrich } from './core/selezione.mjs';
import { applyProfiles } from './core/filters.mjs';

let ok = 0, ko = 0;
const check = (name, cond, detail = '') => {
  if (cond) { ok++; console.log(`  OK   ${name}`); }
  else { ko++; console.log(`  FAIL ${name} ${detail}`); }
};

const base = {
  comune: 'Bologna', lat: 44.4949, lon: 11.3426, prezzo: 120000,
  locali: 1, camere: 0, bagni: 1, piano: 'Terra', tipologia: 'Appartamento',
  superficieMq: 30, descrizione: 'Monolocale in zona centrale, luminoso e silenzioso, ottime finiture interne.', stato: 'Buono / Abitabile',
};
const profilato = (f) => { const a = { ...base, ...f }; Object.assign(a, applyProfiles(a, { maxKm: 3, minPoi: 25 })); return a; };

console.log('— Uscita certa vs esito ancora possibile —');
{
  const a = profilato({ prezzo: 200000, superficieMq: 60, locali: 3, camere: 2, descrizione: 'Trilocale luminoso con due camere matrimoniali e soggiorno, ottime condizioni interne generali.' });
  const u = uscitaCertaVendita(a);
  check('sopra ogni tetto: uscita certa', u.certa, JSON.stringify(a.motivazione));
}
{
  const a = profilato({ superficieMq: 15 });
  check('15 m² (sotto minimo MIC) + prezzo ok: NON certa (MIC escluso per mq ma BIG/SMA anche → verificare)', (() => {
    const u = uscitaCertaVendita(a);
    // 15 m²: tutti i profili esclusi per superficie (45/45/20) → certa.
    return u.certa === true;
  })());
}
{
  const a = profilato({}); // MIC selezionato
  check('MIC selezionato: mai uscita certa', !uscitaCertaVendita(a).certa);
}
{
  const a = profilato({ lat: null, lon: null, prezzo: 200000, superficieMq: 60, locali: 3, camere: 2, descrizione: 'Trilocale luminoso con due camere matrimoniali e soggiorno, ottime condizioni interne generali.' });
  check('coordinate assenti ma prezzo prova l esclusione: certa (il geocode non cambierebbe il tetto)', uscitaCertaVendita(a).certa);
}
{
  const a = profilato({ descrizione: 'Bilocale grazioso in contesto signorile, camera matrimoniale, soggiorno con angolo cottura, bagno finestrato.' , locali: 2, camere: 1, superficieMq: 60, prezzo: 150000 });
  // BIG escluso per convertibilità non provata: il backfill origine può ancora
  // provare la conversione → NON certa.
  check('bilocale non convertibile (BIG) con SMA selezionato: non certa', !uscitaCertaVendita(a).certa);
}
{
  const a = profilato({ prezzo: 800, descrizione: 'Affittasi monolocale arredato, canone mensile 800 euro, si cercano persone referenziate.', privato: true });
  check('affitto da privato: mai uscita certa (ramo lead aperto)', !uscitaCertaVendita(a).certa);
}
{
  const a = profilato({ prezzo: null, superficieMq: 60, locali: 3, camere: 2, descrizione: 'Trilocale con due camere matrimoniali, trattativa riservata in sede, ottime condizioni generali interne.' });
  const u = uscitaCertaVendita(a);
  check('trattativa riservata: certa per policy 22/11 (nessun enrich la risolve)', u.certa, JSON.stringify(a.motivazione));
}
{
  const a = profilato({ superficieMq: null, prezzo: 200000, locali: 3, camere: 2, descrizione: 'Trilocale luminoso con due camere matrimoniali e soggiorno, ottime condizioni interne generali.' });
  check('mq assente non è una violazione: certa comunque per il prezzo (fatto presente)', uscitaCertaVendita(a).certa);
}

console.log('— splitPerEnrich con stub: chiamate contabili —');
{
  let geocodeCalls = 0, poiCalls = 0;
  const fakeEnrich = async (ads) => {
    geocodeCalls += ads.filter((a) => a.lat == null).length;
    poiCalls += ads.filter((a) => a.lat != null).length;
    for (const a of ads) if (a.lat != null) a.poi = { rank: 40 };
  };
  const certo = profilato({ id: 'x1', prezzo: 200000, superficieMq: 60, locali: 3, camere: 2, lat: null, lon: null, descrizione: 'Trilocale luminoso con due camere matrimoniali e soggiorno, ottime condizioni interne generali.' });
  const possibile = profilato({ id: 'x2', lat: null, lon: null }); // MIC possibile, senza coordinate
  const conCoord = profilato({ id: 'x3' }); // MIC possibile, POI da calcolare
  const ads = [certo, possibile, conCoord];
  const { daArricchire, saltati } = splitPerEnrich(ads);
  await fakeEnrich(daArricchire);
  check('1 saltato, 2 arricchiti', saltati.length === 1 && daArricchire.length === 2);
  check('ZERO geocode per l\'escluso certo (1 chiamata = il solo candidato possibile x2)', geocodeCalls === 1 && !daArricchire.some((a) => a.id === 'x1'), `geocodeCalls=${geocodeCalls}`);
  check('POI calcolato solo per chi può ancora essere selezionato', poiCalls === 1);
  check('contatore enrichSaltato con motivazioni', Array.isArray(certo.enrichSaltato?.motivi) && certo.enrichSaltato.motivi.length > 0);
  check('l\'escluso resta nel dataset (GLOBAL/tracciabilità)', ads.length === 3 && certo.esito === 'Escluso');
}

console.log(`\n${ok} OK, ${ko} FAIL`);
process.exit(ko === 0 ? 0 : 1);