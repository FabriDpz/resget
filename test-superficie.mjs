// Verifica le soglie di superficie per profilo (BIG/SMA 45 m² D17, MIC 20 m²)
// e la regola monolocale (10/12/2026): la promozione "≥55 m² vale come camera"
// è rimossa — il monolocale è segmento MIC, mai SMA, a qualunque superficie.
import { applyFilters, PROFILES, applyProfiles } from './core/filters.mjs';

const base = {
  comune: 'Bologna', lat: 44.4949, lon: 11.3426, prezzo: 120000,
  locali: 1, camere: 0, bagni: 1, piano: 'Terra', tipologia: 'Appartamento',
  descrizione: 'Monolocale in zona centrale.', stato: 'Buono / Abitabile',
};

const cases = [
  ['mono 38 m² SMA (nessuna camera separata + sotto 45)', { ...base, superficieMq: 38 }, 'sma', 'Escluso'],
  ['mono 55 m² SMA (promozione ≥55 rimossa il 10/12: mai SMA)', { ...base, superficieMq: 55 }, 'sma', 'Escluso'],
  ['mono 70 m² SMA (grande ma senza camera separata)', { ...base, superficieMq: 70 }, 'sma', 'Escluso'],
  ['mono senza mq dichiarati SMA', { ...base, superficieMq: null }, 'sma', 'Escluso'],
  ['mono 30 m² MIC (ambiente unico, ≥20 m²)', { ...base, superficieMq: 30 }, 'mic', 'Selezionato'],
  ['mono 55 m² MIC', { ...base, superficieMq: 55 }, 'mic', 'Selezionato'],
  ['mono 70 m² MIC', { ...base, superficieMq: 70 }, 'mic', 'Selezionato'],
  ['mono 18 m² MIC (sotto soglia 20)', { ...base, superficieMq: 18 }, 'mic', 'Escluso'],
  ['mono 125k MIC (entro tetto 130k)', { ...base, prezzo: 125000, superficieMq: 30 }, 'mic', 'Selezionato'],
  ['mono 135k MIC (oltre tetto 130k)', { ...base, prezzo: 135000, superficieMq: 30 }, 'mic', 'Escluso'],
  ['bilocale 60 m² 1 camera', { ...base, locali: 2, camere: 1, superficieMq: 60 }, 'sma', 'Selezionato'],
  ['mono 50 m² SMA (≥45 ma senza camera separata: MIC)', { ...base, superficieMq: 50 }, 'sma', 'Escluso'],
  ['BIG trilocale 44 m² (sotto soglia 45)', { ...base, prezzo: 150000, locali: 3, camere: 2, superficieMq: 44 }, 'big', 'Escluso'],
  ['BIG trilocale 45 m² (soglia esatta)', { ...base, prezzo: 150000, locali: 3, camere: 2, superficieMq: 45 }, 'big', 'Selezionato'],
  ['BIG trilocale 70 m²', { ...base, prezzo: 150000, locali: 3, camere: 2, superficieMq: 70 }, 'big', 'Selezionato'],
  // Tetto SMA 150k (D17): 145k ora entra, 155k no.
  ['SMA bilocale 145k (entro il nuovo tetto 150k)', { ...base, prezzo: 145000, locali: 2, camere: 1, superficieMq: 50 }, 'sma', 'Selezionato'],
  ['SMA bilocale 155k (oltre il tetto 150k)', { ...base, prezzo: 155000, locali: 2, camere: 1, superficieMq: 50 }, 'sma', 'Escluso'],
];

let fail = 0;
for (const [nome, ad, prof, atteso] of cases) {
  const r = applyFilters({ ...ad }, PROFILES[prof], { maxKm: 3, minPoi: 0 });
  const ok = r.esito === atteso;
  if (!ok) fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${nome} → ${r.esito} (atteso ${atteso}) | ${r.motivazione}`);
}
// un annuncio non deve mai essere Selezionato in entrambi i profili con 2 camere
const due = applyProfiles({ ...base, prezzo: 120000, locali: 3, camere: 2, superficieMq: 70 }, { maxKm: 3, minPoi: 0 });
console.log(`BIG=${due.esito} SMA=${due.esitoSma} MIC=${due.esitoMic} (SMA/MIC attesi Esclusi: 2 camere)`);
if (due.esitoSma !== 'Escluso') fail++;
if (due.esitoMic !== 'Escluso') fail++;
// monolocale: triplo esito — solo MIC seleziona (10/12/2026).
const mono = applyProfiles({ ...base, superficieMq: 60 }, { maxKm: 3, minPoi: 0 });
console.log(`mono 60 m²: BIG=${mono.esito} SMA=${mono.esitoSma} MIC=${mono.esitoMic}`);
if (mono.esitoSma !== 'Escluso' || mono.esitoMic !== 'Selezionato') fail++;
console.log(fail === 0 ? '\nTUTTI I CASI OK' : `\n${fail} CASI FALLITI`);
process.exit(fail === 0 ? 0 : 1);