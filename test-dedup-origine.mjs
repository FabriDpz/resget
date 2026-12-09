// Test del dedup esatto via ID d'origine (aggregatore flatsearch → portali diretti).
// Uso: node test-dedup-origine.mjs
import { similarity, deduplicate } from './core/dedup.mjs';

const base = { comune: 'Bologna', prezzo: 120000, superficieMq: 70, camereDaLetto: 2, locali: 3, titolo: 'Trilocale via Roma 1', agenzia: 'Agenzia X', lat: 44.5, lng: 11.3 };
const diretto = { ...base, portale: 'subito', id: '668297848' };
const agg = { ...base, portale: 'flatsearch', id: 'uuid-abc', idsOrigine: [{ portale: 'Subito', id: '668297848' }] };

let fail = 0;
const check = (nome, ok) => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${nome}`); if (!ok) fail++; };

// 1) prezzo/mq molto diversi: l'euristica NON matcha, l'ID d'origine sì.
const aggStale = { ...agg, prezzo: 99000, superficieMq: 55 };
check('ID origine batte prezzo/mq divergenti', similarity(diretto, aggStale) === 1);
check('senza ID origine il match fallisce', similarity(diretto, { ...aggStale, idsOrigine: undefined }) < 0.75);

// 2) comuni diversi non devono matchare nemmeno con ID (fail-closed sul comune).
//    Nota: l'ID è una chiave globale del portale d'origine, quindi il match vale.
check('ID origine valido anche con comune scritto diversamente',
  similarity({ ...diretto, comune: 'bologna' }, aggStale) === 1);

// 3) ID numerico uguale su portali DIVERSI senza dichiarazione = coincidenza, non match.
const altroPortale = { ...base, portale: 'idealista', id: '668297848', prezzo: 400000, superficieMq: 200 };
check('stesso ID su portali diversi NON matcha', similarity(diretto, altroPortale) < 0.75);

// 4) portale d'origine non mappato → nessuna chiave, si torna all'euristica.
const aggSconosciuto = { ...agg, idsOrigine: [{ portale: 'PortaleInesistente', id: '668297848' }], prezzo: 400000, superficieMq: 200 };
check('portale origine ignoto ignorato', similarity(diretto, aggSconosciuto) < 0.75);

// 5) deduplicate: l'aggregatore con prezzo obsoleto finisce nello stesso cluster.
const clusters = deduplicate([diretto, aggStale]);
check('cluster unico con prezzo obsoleto', clusters.length === 1 && clusters[0].fonti.length === 2);
check('vince il portale diretto', clusters[0].winner.portale === 'subito');

// 6) due aggregatori che puntano allo stesso annuncio diretto.
const agg2 = { ...agg, portale: 'mitula', id: 'uuid-xyz', prezzo: 150000, superficieMq: 90 };
check('due aggregatori stesso ID origine', similarity(agg, agg2) === 1);

// 7) annuncio senza relazione resta separato.
const estraneo = { ...base, portale: 'idealista', id: '999', prezzo: 300000, superficieMq: 150 };
check('annuncio estraneo resta separato', deduplicate([diretto, agg, estraneo]).length === 2);

// 8) doppioni dello STESSO portale con UUID diversi (flatsearch) → un solo annuncio.
const d1 = { ...base, portale: 'flatsearch', id: 'uuid-1', indirizzo: 'Via del Milliario 17', prezzo: 75000, superficieMq: 55, idsOrigine: [{ portale: 'Subito', id: '111' }] };
const d2 = { ...d1, id: 'uuid-2', idsOrigine: [{ portale: 'Idealista', id: '222' }] };
const cl8 = deduplicate([d1, d2]);
check('doppioni stesso portale collassati', cl8.length === 1 && cl8[0].annunci.length === 1);
check('ID origine dei doppioni uniti', cl8[0].winner.idsOrigine.length === 2);

// 9) senza indirizzo il pre-collasso non scatta: due annunci dello stesso portale
//    restano distinti se prezzo/mq non coincidono (dato mancante ≠ doppione accertato).
const s1 = { ...d1, indirizzo: '', prezzo: 75000, superficieMq: 55 };
const s2 = { ...d2, indirizzo: '', prezzo: 120000, superficieMq: 90 };
check('indirizzo assente: nessun collasso', deduplicate([s1, s2]).length === 2);

// 10) copia LUNGA del testo con un lato senza prezzo (trovit dopo redetail
//     parziale): la via priceUnknown fonde solo copie sostanziali, non template.
const longDesc = 'APPARTAMENTO LOCATO FINO AL 2030 - OTTIMO INVESTIMENTO In zona Toscana, in contesto tranquillo e ben servito, '
  + 'proponiamo appartamento al primo piano di uno stabile di soli tre piani, composto da poche unita abitative. '
  + 'INTERNO: ingresso su soggiorno con angolo cottura, camera matrimoniale, bagno finestrato con doccia. '
  + 'Completa la proprieta un box auto al piano interrato e un balcone abitabile con affaccio sul verde condominiale.';
const noPrice = { portale: 'trovit', id: 'tr-nop', comune: 'Bologna', prezzo: null, superficieMq: null, titolo: 'Trilocale con box auto', descrizione: longDesc };
const withPrice = { portale: 'immobiliare', id: '132292386', comune: 'Bologna', prezzo: 139000, superficieMq: 55, titolo: 'Trilocale via del Pozzo', descrizione: longDesc + ' Riscaldamento autonomo, spese condominiali contenute, libera al rogito salvo rinnovo.' };
check('copia lunga con prezzo ignoto fonde', similarity(noPrice, withPrice) === 1);
// template corto d'agenzia (<150 shingles nel corto) non fonde
const tpl = 'Rif: SV28 - bilocale terzo piano senza ascensore, soggiorno con angolo cottura, camera e bagno.';
const t1 = { ...noPrice, id: 'tr-t1', descrizione: tpl };
const t2 = { ...withPrice, id: '999', descrizione: tpl + ' Classe energetica G. Ottimo anche come investimento da mettere a reddito.' };
check('template corto con prezzo ignoto NON fonde', similarity(t1, t2) < 0.75);
// zone diverse: il veto zona blocca anche la copia lunga senza prezzo
const z1 = { ...noPrice, zona: 'Navile' };
const z2 = { ...withPrice, zona: 'San Ruffillo' };
check('copia senza prezzo con zone diverse NON fonde', similarity(z1, z2) < 0.75);

// 11) urlOrigine verificata: due card mitula della STESSO annuncio d'origine
//     (09/12: 4 righe per l'asta Rosaspina, doppi Santa Viola/Corticella).
//     Card boilerplate diverse, nessun idsOrigine → solo l'URL origine lega.
const cardA = { portale: 'mitula', id: 'mitula-IT-111', comune: 'Bologna', prezzo: 118500, superficieMq: 69, titolo: '3 locali a Bolognina', descrizione: 'Visualizza foto Appartamento 118.500 € Bolognina, Bologna 3 Locali 1 Bagno 69 m² in Casa.it', urlOrigine: 'https://www.casa.it/immobili/idl/37686243/?utm_medium=aggregators' };
const cardB = { ...cardA, id: 'mitula-IT-222', superficieMq: 65, titolo: '4 locali a Bolognina', descrizione: 'Visualizza foto Appartamento 118.500 € Bolognina, Bologna 4 Locali 1 Bagno 65 m² Balcone Cantina in Casa.it', urlOrigine: 'https://www.casa.it/immobili/55326726/?utm_source=lfc' };
const cardC = { ...cardB, id: 'mitula-IT-333', urlOrigine: 'https://www.casa.it/immobili/idl/37686243/' };
check('stessa urlOrigine (casa.it idl vs numerico) = stesso annuncio', similarity(cardA, cardC) === 1);
check('urlOrigine diverse NON fondono', similarity(cardA, cardB) < 1);
const cl11 = deduplicate([cardA, cardB, cardC]);
check('cluster: 2 annunci distinti, non 3', cl11.length === 2);

// 12) urlOrigine wikicasa: il gemello Cento (09/12) e l'annuncio diretto.
const wcDiretto = { portale: 'wikicasa', id: '30975552', comune: 'Bologna', prezzo: 130000, superficieMq: 124, titolo: 'Pentalocale via De Gasperi', descrizione: 'Ampio pentalocale di 124 mq a Cento.' };
const wcAgg = { portale: 'mitula', id: 'mitula-IT-444', comune: 'Bologna', prezzo: 130000, superficieMq: 124, titolo: '7 locali a Borgo Panigale', descrizione: 'Visualizza foto Appartamento 130.000 € Borgo Panigale 7 Locali 124 m² in Wikicasa', urlOrigine: 'https://www.wikicasa.it/annuncio/30975552?utm_source=Lifull-connect&utm_medium=referrer' };
check('urlOrigine wikicasa lega aggregatore e diretto', similarity(wcAgg, wcDiretto) === 1);

// 13) DB Lifull condiviso trovit↔mitula (09/12 sera): la chiave foto trovit
//     contiene l'id canonico = suffisso dell'id mitula. La card trovit ha il
//     testo ("a Castel San Pietro"), la mitula solo boilerplate zona "Róveri".
const mkTrovitFoto = (idImg) => 'https://images.trovit.com/v1/' + Buffer.from(JSON.stringify({ key: `appartamento_bilocale_a_castel_san_pietro_terme_${idImg}.jpg`, brand: 'trovit', country: 'IT' })).toString('base64');
const rovTrovit = { portale: 'trovit', id: 'trovit-IT-1380001796120560836', comune: 'Bologna', zona: 'San Donato-San Vitale', prezzo: 125000, superficieMq: 64, locali: 1, titolo: 'Proponiamo in vendita a Castel San Pietro grazioso appartamento in pal', descrizione: 'Proponiamo in vendita a Castel San Pietro grazioso appartamento in palazzina indipendente distribuito su tre livelli, perfetto per chi cerca un contesto tranquillo e immerso nella natura.', foto: mkTrovitFoto('1380001796120526602') };
const rovMitula = { portale: 'mitula', id: 'mitula-IT-1380001796120526602', comune: 'Bologna', zona: 'Róveri', prezzo: 125000, superficieMq: 64, locali: 1, titolo: '1 locali a Róveri', descrizione: '4 foto Appartamento 125.000 € Róveri, Bologna 1 Locale 1 Bagno 64 m² Parcheggio auto in Vetrina' };
check('chiave foto trovit = id mitula: match definitivo', similarity(rovTrovit, rovMitula) === 1);
const clRov = deduplicate([rovMitula, rovTrovit]);
check('gemelli Lifull fusi nonostante zone diverse', clRov.length === 1 && clRov[0].fonti.length === 2);
check('vince la card col testo, non il boilerplate', clRov[0].winner.portale === 'trovit');
// senza foto e con id numerico diverso: nessun legame Lifull, restano distinti
const noFoto = { ...rovTrovit, foto: '', id: 'trovit-IT-9990001796120560999' };
check('Lifull senza foto né id comune NON fonde', similarity(noFoto, rovMitula) < 1);
// stesso id numerico su trovit e mitula (id canonico identico): match diretto
const sameNum = { ...rovMitula, id: 'mitula-IT-1380001796120560836' };
check('stesso suffisso numerico trovit/mitula fonde', similarity({ ...rovTrovit, foto: '' }, sameNum) === 1);
// il winner informato non cambia i cluster normali: due portali entrambi ricchi
// → priorità fonte invariata (il diretto vince sull'aggregatore).
const clNorm = deduplicate([{ ...diretto, descrizione: 'Ampio trilocale via Roma con doppia esposizione, cucina abitabile, due camere matrimoniali, bagno finestrato, cantina e posto auto condominiale. Riscaldamento autonomo, spese contenute, libero subito. Ottimo anche come investimento da mettere a reddito in zona servita.' }, { ...agg, descrizione: 'Trilocale via Roma, ottime condizioni, doppi servizi e balcone abitabile, cantina di pertinenza, riscaldamento autonomo con termovalvole, basse spese condominiali, libera al rogito.' }]);
check('cluster normali: priorità fonte invariata', clNorm[0].winner.portale === 'subito');

// --- stessa via con civico ignoto da un lato (via Da Faenza 160k, 09/12) ---
// caasa "Via Andrea da Faenza" (zona Bolognina) ↔ casadaprivato "…46" (Navile):
// zone diverse ma stesso stabile. Senza questa regola restavano due righe BIG.
const viaA = { ...base, portale: 'caasa', id: 'c-1', titolo: 'Appartamento', zona: 'Bolognina', indirizzo: 'Via Andrea da Faenza', camereDaLetto: 2, prezzo: 160000, superficieMq: 55, descrizione: 'Bilocale luminoso al secondo piano con doppia esposizione, balcone e cantina' };
const viaB = { ...viaA, portale: 'casadaprivato', id: 'c-2', zona: 'Navile', indirizzo: 'Via Andrea da Faenza 46', descrizione: 'Vendesi appartamento ristrutturato con ingresso indipendente, cucina abitabile e bagno finestrato' };
check('stessa via, civico ignoto da un lato: fonde nonostante le zone', similarity(viaA, viaB) >= 0.75);
// Senza la via (indirizzo vuoto) le due schede restano separate: è la via a decidere.
check('controllo: senza indirizzo le stesse schede NON fondevano', similarity({ ...viaA, indirizzo: '' }, { ...viaB, indirizzo: '' }) < 0.75);
// civico DIVERSO e noto su entrambi i lati = stabili diversi: il veto zone resta.
const viaC = { ...viaB, indirizzo: 'Via Andrea da Faenza 12' };
check('stessa via ma civico diverso su entrambi: NON fonde', similarity({ ...viaA, indirizzo: 'Via Andrea da Faenza 7' }, viaC) < 0.75);
// via diversa: mai
check('via diversa: NON fonde', similarity(viaA, { ...viaB, indirizzo: 'Via del Milliario 46' }) < 0.75);

console.log(fail === 0 ? '\nTUTTI I CASI OK' : `\n${fail} CASI FALLITI`);
process.exit(fail === 0 ? 0 : 1);