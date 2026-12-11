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

// --- copia sostanziale + prezzo STALE dell'aggregatore (10/12) ---
// Caso reale: subito 661078728 ribassato 140k→130k; la copia su bilocale.it
// (via caasa) restava a 140k con lo stesso testo troncato. Senza la regola
// i due annunci restavano separati (bucket prezzo ±2k non li confrontava).
const descVicolo = 'Bilocale in Borghetto Tipico a Bologna - Vicolo Case - San Ruffillo. Proponiamo in vendita un appartamento bilocale di circa 45 mq, situato all\'interno di un borghetto tipico, silenzioso e ricco di fascino. L\'immobile è composto da: Tinello con cucinotto, Camera da letto matrimoniale, Bagno finestrato. L\'appartamento si presenta in buone condizioni e parzialmente arredato. Libero sin da subito. Dispone di riscaldamento autonomo ed è privo di spese condominiali.';
const subReale = { portale: 'subito', id: '661078728', comune: 'Bologna', zona: '', indirizzo: '', prezzo: 130000, superficieMq: 45, lat: 44.4577596, lon: 11.3678947, agenzia: '', titolo: 'Appartamento Bologna [E14VRG]', descrizione: descVicolo };
const caasaReale = { portale: 'caasa', id: 'caasa-1715270123', comune: 'Bologna', zona: 'San Ruffillo', indirizzo: 'Vicolo Case', prezzo: 140000, superficieMq: 45, lat: 44.4568565, lon: 11.3692649, agenzia: 'bilocale.it', titolo: 'Appartamento a San Ruffillo, Vicolo Case', descrizione: 'Appartamento in Vendita a Bologna Vicolo Case, 10 140.000 € m² 45 ' + descVicolo.slice(0, 330) + ' […]' };
check('copia sostanziale + prezzo stale + coordinate vicine: fonde', similarity(subReale, caasaReale) === 1);
check('cluster unico Vicolo Case (fuori bucket prezzo)', deduplicate([subReale, caasaReale]).length === 1);
// Coordinate LONTANE (>500 m): la copia del testo non basta, il veto resta.
const lontano = { ...caasaReale, lat: 44.50, lon: 11.34 };
check('stessa copia ma coordinate lontane: NON fonde', similarity(subReale, lontano) < 0.75);
// Prezzo oltre ±15%: non è un ribasso plausibile, probabili case diverse.
const troppo = { ...caasaReale, prezzo: 160000 };
check('prezzo oltre 15%: NON fonde nonostante la copia', similarity(subReale, troppo) < 0.75);
// Template corto d'agenzia (<150 shingles): mai una copia sostanziale.
const tplA = { ...subReale, descrizione: 'Rif: SV28 - bilocale terzo piano senza ascensore, soggiorno con angolo cottura, camera e bagno. Ottime condizioni.' };
const tplB = { ...caasaReale, descrizione: 'Rif: SV28 - bilocale terzo piano senza ascensore, soggiorno con angolo cottura, camera e bagno. Ottime condizioni. Classe G.' };
check('template corto con prezzo stale: NON fonde', similarity(tplA, tplB) < 0.75);

// --- falsi positivi reali scartati durante la calibrazione (10/12) ---
// Due testi LUNGHI diversi della stessa zona condividono lessico e struttura
// fino a containment 0.78 / jaccard 0.48: NON è una copia (Zanardi 241 vs 196).
const lungoA = 'Appartamento in vendita in zona Zanardi proponiamo bilocale sito al piano terra con ingresso indipendente. L immobile si trova in una posizione strategica, comodamente servita da mezzi pubblici, scuole, negozi e principali servizi, perfetta per chi desidera vivere in un contesto pratico e ben collegato. L immobile è così composto: ingresso su disimpegno arredabile, camera matrimoniale, cucina abitabile e bagno finestrato con box doccia. Gli infissi sono in doppio vetro legno, porta blindata, predisposizione aria condizionata. Riscaldamento autonomo, spese condominiali contenute, cantina di pertinenza al piano interrato. Libero al rogito, ottima occasione anche come investimento da mettere a reddito in zona ben servita e richiesta.';
const lungoB = 'Fato immobiliare propone in vendita, un elegante appartamento al piano terra, attualmente oggetto di ristrutturazione completa, ideale per chi desidera acquistare una soluzione moderna, efficiente e pronta all uso. L immobile verrà consegnato completamente rinnovato, con impianti nuovi, infissi nuovi in pvc con doppio vetro, nuova pavimentazione, nuove finiture interne, sanitari e box doccia. In questa fase dei lavori è ancora possibile valutare alcune personalizzazioni sulle finiture, secondo le esigenze dell acquirente. Camera matrimoniale, cucina abitabile, bagno finestrato. Riscaldamento autonomo, spese condominiali contenute, cantina. Posizione strategica vicino a scuole, negozi e mezzi pubblici.';
const zA = { ...subReale, id: 'z-1', indirizzo: 'Via Francesco Zanardi 241', prezzo: 132000, superficieMq: 47, piano: 'terra', descrizione: lungoA, lat: 44.5242, lon: 11.3186 };
const zB = { ...zA, portale: 'trovacasa', id: 'z-2', indirizzo: 'Via Francesco Zanardi 196', prezzo: 149000, superficieMq: 45, descrizione: lungoB, lat: 44.5234, lon: 11.319 };
check('civici diversi (241 vs 196) con testo simile: NON fonde', similarity(zA, zB) < 0.75);
// Civico nel TESTO di un lato ("n. 20"), campo vuoto sull'altro con civico 47.
const t20 = { ...zA, id: 't-1', indirizzo: 'Via del Triumvirato', prezzo: 145000, superficieMq: 50, descrizione: 'Ampio monolocale di 50 mq con ingresso indipendente, Via del Triumvirato n. 20, Bologna. ' + lungoA };
const t47 = { ...zB, id: 't-2', indirizzo: 'Via del Triumvirato 47', prezzo: 150000, superficieMq: 53, descrizione: 'Rif: b150v - bilocale arredato con ampia cantina. ' + lungoB };
check('civico nel testo (n. 20) vs campo (47): NON fonde', similarity(t20, t47) < 0.75);
// Conflitto di piano dichiarato: stessa copia ma piani diversi = unità diverse.
const pA = { ...subReale, id: 'p-1', piano: 'Rialzato' };
const pB = { ...caasaReale, id: 'p-2', piano: '3' };
check('piani diversi sulla copia: NON fonde', similarity(pA, pB) < 0.75);

// --- rafforzamento dedup sui "selezionati" (11/12) ---
// R1: stesso indirizzo CON civico + mq ±3 + coordinate quasi coincidenti,
// prezzo stale su un lato (trovacasa 98k ↔ flatsearch 109k, Via della Chiesa 8).
const chA = { portale: 'trovacasa', id: 'tc-chiesa', comune: 'Pianoro', zona: '', indirizzo: 'Via della Chiesa, 8', prezzo: 98000, superficieMq: 70, locali: 3, camere: 2, lat: 44.3257, lon: 11.3307, piano: 'terra', titolo: 'Appartamento in vendita a Pianoro via della Chiesa, 8', descrizione: 'Trilocale su due piani con terrazzo, cucina abitabile e doppi servizi, ristrutturato, libero al rogito. Riscaldamento autonomo, spese condominiali contenute, cantina di pertinenza, ottimo come investimento.' };
const chB = { portale: 'flatsearch', id: 'fs-chiesa', comune: 'Pianoro', zona: 'Castello', indirizzo: 'Via della Chiesa 8', prezzo: 109000, superficieMq: 70, locali: 3, camere: 2, lat: 44.32571, lon: 11.33068, piano: 'Terra', titolo: 'Appartamento su due piani in Via della Chiesa, 8, Pianoro', descrizione: 'Appartamento su due piani a Pianoro, zona Castello, terrazzo panoramico, cucina abitabile, doppi servizi. Ristrutturato, libero al rogito, riscaldamento autonomo, cantina.' };
check('R1: stesso indirizzo+civico, prezzo stale, d~2m: fonde', similarity(chA, chB) >= 0.75);
check('R1: cluster unico Via della Chiesa', deduplicate([chA, chB]).length === 1);
// stesso indirizzo ma senza civico (solo via) e prezzo divergente: non fonde.
check('R1: stessa via senza civico NON fonde da sola', similarity({ ...chA, indirizzo: 'Via della Chiesa' }, { ...chB, indirizzo: 'Via della Chiesa', prezzo: 140000 }) < 0.75);

// R2: copia quasi identica del testo + coordinate vicine scavalca il veto zona
// (trovit "Livergnano" ↔ flatsearch "Castello", jaccard alto). Restano i veti.
const lvA = { portale: 'trovit', id: 'tr-liv', comune: 'Pianoro', zona: 'Livergnano', indirizzo: '', prezzo: 98000, superficieMq: 70, locali: 3, camere: 2, lat: 44.32494, lon: 11.33134, titolo: 'CASA INDIPENDENTE CON TERRAZZA PANORAMICA E PARETE IN ROCCIA', descrizione: 'Nel suggestivo contesto di Livergnano proponiamo casa indipendente con terrazzo panoramico e parete in roccia. L immobile si sviluppa su due livelli, con soggiorno e angolo cottura, camera matrimoniale, cameretta, doppi servizi e cantina. Ristrutturato, riscaldamento autonomo, libero al rogito, ottimo anche come investimento.' };
const lvB = { ...lvA, portale: 'flatsearch', id: 'fs-liv', zona: 'Castello', prezzo: 109000, lat: 44.32571, lon: 11.33068, descrizione: 'Nel suggestivo contesto di Livergnano proponiamo casa indipendente con terrazzo panoramico e parete in roccia. L immobile si sviluppa su due livelli, con soggiorno e angolo cottura, camera matrimoniale, cameretta, doppi servizi e cantina. Ristrutturato, riscaldamento autonomo, libero al rogito, ottimo anche come investimento.' };
check('R2: copia testo + zone diverse + coordinate vicine: fonde', similarity(lvA, lvB) >= 0.75);
// coordinate lontane: la copia del testo non basta.
check('R2: copia testo ma coordinate lontane NON fonde', similarity(lvA, { ...lvB, lat: 44.50, lon: 11.34 }) < 0.75);
// card-boilerplate corta (<150 shingles) NON attiva R2.
const cardShort = { ...lvB, descrizione: 'Visualizza foto Casa indipendente 98.000 € Livergnano, Pianoro 3 Locali 2 Bagni 70 m² in Casa.it' };
check('R2: card-boilerplate corta NON fonde', similarity(lvA, cardShort) < 0.75);

// R3: card "cieca" di aggregatore assorbita dal gemello informato (pre-merge
// in deduplicate, NON in similarity: la regola è asimmetrica). Caso reale
// 11/12: mitula 149k/65mq "Borgo Panigale" senza indirizzo né foto né agenzia
// compariva tra i BIG accanto a immobiliare Via Bombelli 38, stesso prezzo/mq.
const immBombelli = { portale: 'immobiliare', id: 'imm-bombelli', comune: 'Bologna', zona: 'Aeroporto, Borgo Panigale', indirizzo: 'Via Raffaele Bombelli 38, Bologna (BO)', prezzo: 149000, superficieMq: 65, locali: 2, camere: 1, bagni: 1, lat: 44.5195, lon: 11.2762, piano: '2', titolo: 'Bilocale via Bombelli, Borgo Panigale', descrizione: 'Borgo Panigale, in palazzina di sei unità proponiamo bilocale al secondo piano composto da ingresso su soggiorno con angolo cottura, camera matrimoniale, bagno finestrato e cantina. Riscaldamento autonomo, spese condominiali contenute, libero al rogito, ottimo anche come investimento. ', planimetrie: ['bombelli-p2.jpg'] };
const mitulaBp = { portale: 'mitula', id: 'mitula-bp', comune: 'Bologna', zona: 'Borgo Panigale', indirizzo: '', prezzo: 149000, superficieMq: 65, locali: 2, camere: 1, bagni: 1, lat: 44.5194898, lon: 11.2761784, titolo: 'Appartamento in vendita a Borgo Panigale', descrizione: 'Visualizza foto Appartamento 149.000 € Borgo Panigale, Bologna 2 Locali 1 Bagno 65 m² in Casa.it', agenzia: '' };
check('R3: cieca assorbita dall\'informato (cluster unico, 2 fonti)', (() => {
  const cl = deduplicate([immBombelli, mitulaBp]);
  return cl.length === 1 && cl[0].fonti.length === 2 && cl[0].duplicati === 1
    && cl[0].winner.portale === 'immobiliare';
})());
check('R3: zona DIVERSA (Bertalia) NON assorbe', deduplicate([immBombelli, { ...mitulaBp, id: 'm-bertalia', zona: 'Bertalia' }]).length === 2);
check('R3: prezzo diverso NON assorbe', deduplicate([immBombelli, { ...mitulaBp, id: 'm-139', prezzo: 139000 }]).length === 2);
check('R3: mq oltre ±2 NON assorbe', deduplicate([immBombelli, { ...mitulaBp, id: 'm-72', superficieMq: 72 }]).length === 2);
check('R3: camere divergenti NON assorbe', deduplicate([immBombelli, { ...mitulaBp, id: 'm-cam2', camere: 2 }]).length === 2);
check('R3: piano divergente NON assorbe', deduplicate([immBombelli, { ...mitulaBp, id: 'm-p5', piano: '5' }]).length === 2);
// Due card cieche (boilerplate diversi): blindAbsorbable pretende un lato
// INFORMATO, quindi nessuna delle due può assorbire l'altra.
const trovitBp = { ...mitulaBp, id: 'm-2', portale: 'trovit', titolo: 'Vendita appartamento 65 mq Bologna ovest', descrizione: 'Molto richiesta 9 foto Appartamento 149.000 € 65 mq, zona ovest. Contatta l inserzionista.' };
check('R3: due cieche NON si assorbono a vicenda', deduplicate([mitulaBp, trovitBp]).length === 2);
// Una cieca legata a un annuncio preciso da un match DEFINITIVO (DB Lifull
// trovit↔mitula, idsOrigine, verdetto del giudice AI) va lasciata al
// clustering: R3 non deve anticiparlo sul gemello "più ricco" sbagliato.
const mitulaLifull = { ...mitulaBp, id: 'mitula-IT-6200000794393876609' };
const trovitLifull = { portale: 'trovit', id: 'trovit-IT-6200000794393876609', comune: 'Bologna', zona: 'Borgo Panigale', indirizzo: '', prezzo: 149000, superficieMq: 65, locali: 2, camere: 1, bagni: 1, lat: 44.5195, lon: 11.2762, titolo: 'Bilocale Borgo Panigale', descrizione: 'Rif: BP-65. Appartamento al piano rialzato, tinello con cucinotto, stanza matrimoniale, servizio cieco, garage di pertinenza. Spese condominiali 900 euro annui, riscaldamento centralizzato con valvole.' };
check('R3: cieca con gemello Lifull NON assorbita (resta al clustering)', (() => {
  const cl = deduplicate([immBombelli, trovitLifull, mitulaLifull]);
  if (cl.length !== 2) return false;
  const lif = cl.find((c) => c.winner.id === 'trovit-IT-6200000794393876609');
  return Boolean(lif) && lif.fonti.some((f) => f.id === 'mitula-IT-6200000794393876609');
})());
const mitulaAltro = { ...mitulaBp, id: 'm-ai', superficieMq: 64, titolo: 'Appartamento 64 mq in vendita a Bologna', descrizione: 'Visualizza foto Appartamento 149.000 euro Bologna 2 Locali 1 Bagno 64 m2 in Casa.it' };
const immAltro = { ...immBombelli, id: 'imm-altro', indirizzo: 'Via Marco Celio 12, Bologna (BO)', superficieMq: 64, descrizione: 'Zona Arcoveggio: appartamento al primo piano di palazzina anni Settanta, ingresso su corridoio, tinello, due camere matrimoniali, ripostiglio e garage. Da ristrutturare, riscaldamento centralizzato con valvole.' };
// Senza verdetto AI la cieca va all'informato più RICCO compatibile (immBombelli
// ha il testo lungo, immAltro no); col verdetto AI va al gemello indicato.
check('R3: senza verdetto AI la cieca va al più ricco', (() => {
  const cl = deduplicate([immBombelli, immAltro, mitulaAltro]);
  if (cl.length !== 2) return false;
  const host = cl.find((c) => c.winner.id === 'imm-bombelli');
  return Boolean(host) && host.fonti.some((f) => f.id === 'm-ai');
})());
check('R3: cieca giudicata dall\'AI NON assorbita (va al gemello indicato)', (() => {
  const cl = deduplicate([immBombelli, immAltro, mitulaAltro], { verifiedPairs: [['mitula:m-ai', 'immobiliare:imm-altro']] });
  if (cl.length !== 2) return false;
  const host = cl.find((c) => c.winner.id === 'imm-altro');
  return Boolean(host) && host.fonti.some((f) => f.id === 'm-ai');
})());

// Percorso B: il lato informato NON dichiara la zona (trovacasa/subito
// espongono solo l'indirizzo) → prova geografica con coordinate puntuali ≤300 m.
// Caso reale 11/12: mitula "Pescarola" 132k/47mq ↔ trovacasa Via Zanardi 241 (d=66 m).
const blindC = { ...mitulaBp, id: 'm-cent', zona: 'Pescarola', prezzo: 132000, superficieMq: 47, locali: 2, camere: 1, lat: 44.523875, lon: 11.3192976, titolo: '2 locali a Pescarola', descrizione: '4 foto Appartamento 132.000 € Pescarola, Bologna 2 Locali 1 Bagno 47 m²' };
const infNoZone = { portale: 'trovacasa', id: 'tc-zanardi', comune: 'Bologna', zona: '', indirizzo: 'Via Francesco Zanardi, 241', prezzo: 132000, superficieMq: 47, locali: 2, camere: 1, lat: 44.5242, lon: 11.3186, titolo: 'Appartamento in vendita a Bologna via Francesco Zanardi, 241', descrizione: 'Zona Zanardi proponiamo bilocale sito al piano terra con ingresso indipendente, soggiorno con angolo cottura, camera matrimoniale, bagno finestrato e cantina. Posizione strategica, comodo a tutti i servizi, libero al rogito.' };
check('R3-B: informato senza zona + coordinate vicine: assorbe', (() => {
  const cl = deduplicate([blindC, infNoZone]);
  return cl.length === 1 && cl[0].winner.id === 'tc-zanardi' && cl[0].fonti.length === 2;
})());
check('R3-B: coordinate lontane (>300 m) NON assorbe', deduplicate([blindC, { ...infNoZone, id: 'tc-far', lat: 44.5100, lon: 11.3100 }]).length === 2);
// CENTROIDE di zona: punto esatto condiviso da ≥3 annunci. Le cieche degli
// aggregatori geocodificano il QUARTIERE, quindi è normale che il punto della
// cieca sia un centroide; ciò che deve essere puntuale è il lato informato.
// Se è l'INFORMATO a stare su un centroide, "≤300 m" significherebbe solo
// "stesso quartiere" → veto.
const filler1 = { ...infNoZone, id: 'tc-f1', indirizzo: 'Via Marco Polo, 5', prezzo: 155000, superficieMq: 45, lat: 44.523875, lon: 11.3192976, titolo: 'Trilocale in vendita a Bologna via Marco Polo, 5', descrizione: 'Ampio trilocale ristrutturato al terzo piano con ascensore, doppia esposizione, cantina e posto auto di pertinenza in corte condominiale recintata. Riscaldamento autonomo con caldaia nuova.' };
const filler2 = { ...infNoZone, id: 'tc-f2', indirizzo: 'Via della Salute, 12', prezzo: 139000, superficieMq: 60, lat: 44.523875, lon: 11.3192976, titolo: 'Quadrilocale in vendita a Bologna via della Salute, 12', descrizione: 'In piccolo contesto senza spese condominiali, appartamento da ristrutturare composto da ingresso, tinello, cucinotto, due camere matrimoniali, bagno e soffitta di pertinenza al piano quarto.' };
check('R3-B: cieca su centroide di zona assorbita (informato puntuale)', (() => {
  const cl = deduplicate([blindC, infNoZone, filler1, filler2]);
  return cl.length === 3 && cl.some((c) => c.winner.id === 'tc-zanardi' && c.fonti.some((f) => f.id === 'm-cent'));
})());
const infCentroid = { ...infNoZone, id: 'tc-cent', lat: 44.523875, lon: 11.3192976 };
check('R3-B: informato su CENTROIDE di zona NON assorbito', deduplicate([blindC, infCentroid, filler1, filler2]).length === 4);

// --- verifiedPairs: fusione dal giudice AI (core/dedup-ai.mjs) ---
// Due annunci che le regole NON fondono (testo riscritto, prezzo stale):
// la coppia confermata dal registro AI li unisce; senza, restano separati.
const aiA = { ...subReale, id: 'ai-1', descrizione: 'Grazioso bilocale in borghetto silenzioso, tinello con cucinotto, camera matrimoniale, bagno finestrato, cantina. Riscaldamento autonomo, senza spese condominiali.' };
const aiB = { ...caasaReale, id: 'ai-2', prezzo: 145000, descrizione: 'Vendesi appartamento ristrutturato in corte interna: ingresso su living con cottura, stanza matrimoniale, servizio con finestra, pertinenza al piano interrato.' };
check('senza giudice AI le regole non fondono', deduplicate([aiA, aiB]).length === 2);
const clAI = deduplicate([aiA, aiB], { verifiedPairs: [['subito:ai-1', 'caasa:ai-2']] });
check('coppia AI confermata: cluster unico', clAI.length === 1 && clAI[0].fonti.length === 2);
check('coppia AI con chiave ignota: nessun effetto', deduplicate([aiA, aiB], { verifiedPairs: [['subito:xxx', 'caasa:yyy']] }).length === 2);

// --- prefisso Lifull 12 cifre (fix 11/12): trovit↔mitula stesso immobile ---
// IDs a 19 cifre = 12 chiave immobile + 7 listing. Il gemello informato può
// sparire dal feed: il prefisso unisce le card cieche col testo storico.
// Gate fisico obbligatorio (prezzo ±20%, mq ±4): il prefisso da solo non fonde.
const lifA = { portale: 'mitula', id: 'mitula-IT-1380001796120526602', comune: 'Bologna', zona: 'Róveri', prezzo: 125000, superficieMq: 64, locali: 1, camere: 0, lat: 44.496748, lon: 11.4106627, titolo: '1 locale a Róveri', descrizione: '4 foto Appartamento 125.000 € Róveri, Bologna 1 Locale 1 Bagno 64 m²' };
const lifB = { portale: 'trovit', id: 'trovit-IT-1380001796120560836', comune: 'Bologna', zona: 'Castel San Pietro', prezzo: 125000, superficieMq: 64, locali: 1, camere: 0, lat: 44.4333, lon: 11.5833, titolo: 'Appartamento a Castel San Pietro', descrizione: 'Proponiamo in vendita a Castel San Pietro grazioso appartamento in palazzina indipendente distribuito su tre livelli.' };
check('Lifull prefisso 12: gemello cieco+informato fuso', (() => {
  const cl = deduplicate([lifA, lifB]);
  return cl.length === 1 && cl[0].fonti.length === 2;
})());
check('Lifull prefisso 12: prezzo discordante (>20%) NON fonde', deduplicate([lifA, { ...lifB, prezzo: 160000 }]).length === 2);
check('Lifull prefisso 12: mq discordante (>4) NON fonde', deduplicate([lifA, { ...lifB, superficieMq: 80 }]).length === 2);
check('Lifull prefisso 12: stesso portale NON fonde (carry-over del runner)', deduplicate([lifA, { ...lifB, portale: 'mitula', id: 'mitula-IT-1380001796120999999' }]).length === 2);

// --- recupero testo storico (core/lifull-history.mjs) ---
import { recoverHistoricalText, findHistoricalTwin } from './core/lifull-history.mjs';
const histIndex = new Map([['138000179612', [
  { ...lifB, run: 'annunci-2026-12-03-12-53.json' },
  // variante riassegnata: prezzo 139k passa il gate largo ma NON quello stretto
  { ...lifB, id: 'trovit-IT-1380001796120560836', prezzo: 139000, descrizione: 'BILOCALE DA PERSONALIZZARE IN VIA MAMELI con balcone e cantina in piccola palazzina ben tenuta, due locali e bagno.', run: 'annunci-2026-12-08-23-52.json' },
]]]);
const blindRoveri = { ...lifA, descrizioneDaOrigine: undefined };
check('recupero: card cieca prende il testo del gemello storico coerente', (() => {
  const ok = recoverHistoricalText(blindRoveri, histIndex);
  return ok && /Castel San Pietro/.test(blindRoveri.descrizione) && blindRoveri.descrizioneDaOrigine === true && blindRoveri.fonteGemelloStorico?.portale === 'trovit';
})());
check('recupero: gate stretto scarta la variante riassegnata (139k vs 125k)', (() => {
  const twin = findHistoricalTwin({ ...lifA }, histIndex);
  return twin && /Castel San Pietro/.test(twin.descrizione);
})());
check('recupero: card già d\'origine non toccata', recoverHistoricalText({ ...lifA, descrizioneDaOrigine: true }, histIndex) === false);
// Contaminazione storica (run 08/12 23:24): il trovit 726…753833 "Santo
// Stefano 50 m²" portava il testo del Fossato "15 m² Saragozza-Porto".
// Il gate fisico sui campi non lo vede, il guard testo-mq sì.
const contamIndex = new Map([['726000077556', [
  { portale: 'trovit', id: 'trovit-IT-7260000775566753833', prezzo: 90000, superficieMq: 50, descrizione: '90.000 € Appartamento a Saragozza-Porto, Bologna LIBERO Centro storico VIA DEL FOSSATO AL PIANO TERRA SU CORTE INTERNA PICCOLO MONOLOCALE con angolo cottura e bagno 15 m² Riscaldamento', run: 'annunci-2026-12-08-23-24.json' },
]]]);
const fossatoBlind = { portale: 'mitula', id: 'mitula-IT-7260000775566719599', prezzo: 90000, superficieMq: 50, descrizione: 'Visualizza foto Appartamento 90.000 € Murri, Bologna 50 m²' };
check('recupero: gemello contaminato (testo 15 m² vs campi 50) scartato', recoverHistoricalText(fossatoBlind, contamIndex) === false);
check('recupero: card con testo lungo non toccata', recoverHistoricalText({ ...lifA, descrizione: 'x'.repeat(500) }, histIndex) === false);
check('recupero: portale non-Lifull non toccato', recoverHistoricalText({ ...lifA, portale: 'idealista' }, histIndex) === false);

// --- veto tipologia-titolo (fix 11/12: Milliario/Emilia Ponente) ---
// Due case diverse della stessa zona, testo con lessico da agenzia condiviso
// (containment 0.79, jaccard 0.51): la "copia sostanziale" li fondeva.
// Il titolo del portale dichiara "Bilocale" vs "Monolocale" → veto.
const milliario = { portale: 'idealista', id: '36370421', comune: 'Bologna', zona: 'Santa Viola', prezzo: 158000, superficieMq: 40, camere: 1, locali: 2, piano: '2º piano', lat: 44.5071435, lon: 11.3030933, agenzia: 'Immobiliare Tempocasa Bologna Santa Viola', titolo: 'Bilocale in vendita in Via del Milliario Santa Viola, Bologna', descrizione: 'La TEMPOCASA propone in VENDITA un elegante bilocale completamente ristrutturato e arredato, ideale per chi è alla ricerca di una soluzione moderna, funzionale e pronta per essere abitata. L\'appartamento è situato al secondo piano di una piccola palazzina in un contesto tranquillo e ben curato. La disposizione interna è intelligente e accogliente.' };
const emiliaPonente = { portale: 'idealista', id: '36290736', comune: 'Bologna', zona: 'Santa Viola', prezzo: 155000, superficieMq: 40, camere: 0, locali: null, piano: '2º piano', lat: 44.5071435, lon: 11.3030933, agenzia: 'Elena Delsignore', titolo: 'Monolocale in vendita in Via Emilia Ponente Santa Viola, Bologna', descrizione: 'MONOLACALE BEN RIFINITO IN PALAZZINA RISTRUTTURATA! Se stai cercando una soluzione pronta da abitare, curata nei dettagli e ricca di comfort, questo splendido monolocale è la scelta perfetta per te! Situato all\'interno di una palazzina in ottime condizioni, l\'appartamento conquista fin dal primo sguardo per la qualità delle finiture e l\'atmosfera accogliente.' };
check('tipologia-titolo: Bilocale vs Monolocale NON fonde (copia sostanziale bloccata)', similarity(milliario, emiliaPonente) === 0);
// Il titolo-incipit degli aggregatori ("Descrizione Rif: … Monolocale
// soppalcato…") NON è una tipologia dichiarata dal portale: Via Ercole Nani
// è lo STESSO annuncio (idealista "Bilocale" ma testo "Monolocale soppalcato").
const naniIdealista = { ...milliario, id: '36293213', titolo: 'Bilocale in vendita in Via Ercole Nani Borgo Panigale, Bologna', zona: 'Borgo Panigale', prezzo: 135000, agenzia: 'Elena Delsignore', descrizione: 'Monolocale soppalcato con ingresso indipendente – ideale per investimento o abitazione! Se stai cercando una soluzione versatile, pronta da vivere o da mettere subito a reddito, questo accogliente monolocale è quello che fa per te.' };
const naniTrovit = { portale: 'trovit', id: 'trovit-IT-1720000776420549661', comune: 'Bologna', zona: 'Borgo Panigale-Reno', prezzo: 135000, superficieMq: 40, camere: 0, locali: 2, lat: 44.5071435, lon: 11.3030933, agenzia: 'IMMOBILIARE.IT', titolo: 'Descrizione Rif: M157V - Monolocale soppalcato con ingresso indipenden', descrizione: 'Descrizione Rif: M157V - Monolocale soppalcato con ingresso indipendente – ideale per investimento o abitazione! Se stai cercando una soluzione versatile, pronta da vivere o da mettere subito a reddito, questo accogliente monolocale è quello che fa per te.' };
check('tipologia-titolo: titolo-incipit "Descrizione …" non attiva il veto (Nani fuso)', similarity(naniIdealista, naniTrovit) === 1);
// Un titolo generico ("Appartamento in vendita…") non dichiara tipologia:
// il veto non scatta e la copia sostanziale resta libera di fondere.
check('tipologia-titolo: titolo generico non attiva il veto', similarity(milliario, { ...emiliaPonente, titolo: 'Appartamento in vendita in Via del Milliario Santa Viola, Bologna', descrizione: milliario.descrizione, prezzo: 158000 }) === 1);

console.log(fail === 0 ? '\nTUTTI I CASI OK' : `\n${fail} CASI FALLITI`);
process.exit(fail === 0 ? 0 : 1);