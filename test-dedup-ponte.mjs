// Test anti-ponte R3 (mandato D5/D25): due immobili DIVERSI e una sola card
// cieca compatibile con entrambi non deve creare un ponte transitivo.
// La cieca viene assorbita da UN SOLO informato (il più ricco); i due
// informati restano separati e nessuna fonte viene persa.
//   node test-dedup-ponte.mjs
import { deduplicate } from './core/dedup.mjs';

let ok = 0, ko = 0;
const check = (name, cond, detail = '') => {
  if (cond) { ok++; console.log(`  OK   ${name}`); }
  else { ko++; console.log(`  FAIL ${name} ${detail}`); }
};

// Due appartamenti DIVERSI nello stesso quartiere, stesso prezzo/mq/locali:
// indirizzi e testi distinti (addrConflict deve tenerli separati).
const immA = {
  portale: 'immobiliare', id: 'imm-A', comune: 'Bologna', zona: 'Aeroporto, Borgo Panigale',
  indirizzo: 'Via Raffaele Bombelli 38, Bologna (BO)', prezzo: 149000, superficieMq: 65,
  locali: 2, camere: 1, bagni: 1, lat: 44.5195, lon: 11.2762, piano: '2',
  titolo: 'Bilocale via Bombelli, Borgo Panigale',
  descrizione: 'Borgo Panigale, in palazzina di sei unità proponiamo bilocale al secondo piano composto da ingresso su soggiorno con angolo cottura, camera matrimoniale, bagno finestrato e cantina. Riscaldamento autonomo, spese condominiali contenute, libero al rogito, ottimo anche come investimento. ',
};
const immB = {
  ...immA, id: 'imm-B', indirizzo: 'Via Marco Celio 12, Bologna (BO)',
  titolo: 'Bilocale via Celio, Borgo Panigale',
  descrizione: 'Zona Aeroporto: bilocale al primo piano di palazzina anni Settanta, ingresso su corridoio, tinello con cucinotto, camera matrimoniale, bagno e ripostiglio. Da ristrutturare, riscaldamento centralizzato con valvole, cantina al piano interrato e posto auto assegnato in corte.',
};
// Card cieca dell'aggregatore: boilerplate <220 char, nessun indirizzo/foto/
// agenzia/origini; prezzo/mq/locali identici a ENTRAMBI gli informati.
const cieca = {
  portale: 'mitula', id: 'm-cieca', comune: 'Bologna', zona: 'Borgo Panigale', indirizzo: '',
  prezzo: 149000, superficieMq: 65, locali: 2, camere: 1, bagni: 1,
  lat: 44.5194898, lon: 11.2761784,
  titolo: 'Appartamento in vendita a Borgo Panigale',
  descrizione: 'Visualizza foto Appartamento 149.000 € Borgo Panigale, Bologna 2 Locali 1 Bagno 65 m² in Casa.it',
  agenzia: '',
};

console.log('— Anti-ponte: 2 informati diversi + 1 cieca compatibile con entrambi —');
{
  const cl = deduplicate([immA, immB, cieca]);
  check('NESSUN ponte transitivo: 2 cluster, non 1', cl.length === 2, `cluster=${cl.length}`);
  const hosts = cl.map((c) => c.winner.id).sort();
  check('i due informati restano i winner dei rispettivi cluster', hosts.join(',') === 'imm-A,imm-B', hosts.join(','));
  const conCieca = cl.filter((c) => c.fonti.some((f) => f.id === 'm-cieca'));
  check('la cieca assorbita da UN SOLO informato', conCieca.length === 1);
  const totFonti = cl.reduce((n, c) => n + c.fonti.length, 0);
  check('nessuna fonte persa: 3 fonti totali', totFonti === 3, `fonti=${totFonti}`);
  const host = conCieca[0];
  check('l\'ospite è il più ricco (immA, testo più lungo)', host.winner.id === 'imm-A');
  check('la cieca NON è il winner (asimmetria R3)', host.winner.portale === 'immobiliare');
}

console.log('— Con verdetto AI la cieca va al gemello indicato, ancora niente ponte —');
{
  const cl = deduplicate([immA, immB, cieca], { verifiedPairs: [['mitula:m-cieca', 'immobiliare:imm-B']] });
  check('2 cluster anche col verdetto AI', cl.length === 2, `cluster=${cl.length}`);
  const host = cl.find((c) => c.fonti.some((f) => f.id === 'm-cieca'));
  check('ospite = imm-B (indicato dal giudice)', host.winner.id === 'imm-B');
}

console.log('— Due cieche identiche: nessuna fusione tra cieche —');
{
  const cieca2 = { ...cieca, id: 'm-cieca2', portale: 'trovit' };
  const cl = deduplicate([immA, immB, cieca, cieca2]);
  check('2 cluster (le cieche non fondono tra loro né fanno da ponte)', cl.length === 2, `cluster=${cl.length}`);
  const totFonti = cl.reduce((n, c) => n + c.fonti.length, 0);
  check('4 fonti conservate', totFonti === 4, `fonti=${totFonti}`);
}

console.log(`\n${ok} OK, ${ko} FAIL`);
process.exit(ko === 0 ? 0 : 1);