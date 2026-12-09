// Test parsing fonte card mitula (fix 09/12): la coda "in Wikicasa - Bologna -
// Santa Viola - Tempocasa" non matchava la vecchia regex → fonteAggregata vuota
// → annuncio mai verificato (link morto servito come valido).
//   node test-mitula-fonte.mjs
import { parseFonteCard } from './mitula/adapter.mjs';

let fail = 0;
const check = (nome, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${nome}${ok ? '' : ' ' + detail}`);
  if (!ok) fail++;
};

// Caso reale mitula-IT-1650005775988560468 (4 locali Santa Viola, link morto).
const r1 = parseFonteCard('4 foto Molto richiesta Appartamento 140.000 € Santa Viola, Bologna 4 Locali 2 Bagni 188 m² 21 lug 2026 in Wikicasa - Bologna - Santa Viola - Tempocasa');
check('fonte da coda multi-segmento', r1.fonte === 'Wikicasa', JSON.stringify(r1));
check('agenzia = ultimo segmento (Tempocasa)', r1.agenzia === 'Tempocasa', JSON.stringify(r1));

// Caso reale mitula-IT-8410002781950562813 (5 locali Cirenaica).
const r2 = parseFonteCard('4 foto Appartamento 120.000 € Cirenaica, Bologna 5 Locali 1 Bagno 130 m² Riscaldamento Allarme 20 giu 2026 in Pcase - Immobiliare Solare');
check('fonte Pcase riconosciuta', r2.fonte === 'Pcase', JSON.stringify(r2));
check('agenzia Immobiliare Solare', r2.agenzia === 'Immobiliare Solare', JSON.stringify(r2));

// Forma semplice già funzionante: non regressione.
const r3 = parseFonteCard('Appartamento 110.000 € Navile, Bologna 3 Locali 1 Bagno 85 m² 1 giorno fa in Immobiliare.it');
check('forma semplice in Immobiliare.it', r3.fonte === 'Immobiliare.it' && r3.agenzia === '', JSON.stringify(r3));

// Fonte assente o sconosciuta → vuoto (fail-closed, niente agenzie inventate).
const r4 = parseFonteCard('Appartamento 90.000 € Bologna 2 Locali 1 Bagno 60 m²');
check('nessuna fonte → vuoto', r4.fonte === '' && r4.agenzia === '', JSON.stringify(r4));
const r5 = parseFonteCard('Appartamento 90.000 € Bologna 2 Locali 60 m² in qualcosa di strano nel testo');
check('fonte non-portale → vuoto', r5.fonte === '' && r5.agenzia === '', JSON.stringify(r5));

// Coda che finisce col quartiere, non con l'agenzia: niente zona spacciata per agenzia.
const r6 = parseFonteCard('Appartamento 100.000 € Bologna 3 Locali 80 m² in Wikicasa - Bologna - Cirenaica');
check('quartiere finale non è agenzia', r6.fonte === 'Wikicasa' && r6.agenzia === '', JSON.stringify(r6));

console.log(fail === 0 ? '\nTUTTI I CASI OK' : `\n${fail} CASI FALLITI`);
process.exit(fail === 0 ? 0 : 1);