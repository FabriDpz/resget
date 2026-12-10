// Test delle regole sul testo completo (fix 08/12 sera, casi reali utente).
// node test-text-rules.mjs — exit 0 = tutto verde.
import assert from 'node:assert/strict';
import { prezziNelTesto, correggiPrezzoDaTesto, detectQuotaParziale, detectAbitabilitaNegata, comuneFuoriDaTesto, marcaSottoPrezzo, marcaPrezzoSpesaDaTesto } from './core/text-rules.mjs';
import { applyProfiles, detectNonResidential, detectSeminterratoDaTesto, detectImmobileLocato, detectAuction } from './core/filters.mjs';
import { COMUNI_FUORI } from './core/geo.mjs';
import { similarity } from './core/dedup.mjs';
import { mirrorHash, hammingHex } from './core/photo-hash.mjs';
import { telefoniNelTesto, telefonoDaJsonLd, telefonoDaHrefTel, fillTelefono, telHref, canReadPageContacts } from './core/phone.mjs';
import { confineDescrizione } from './trovacasa/adapter.mjs';

let ok = 0;
const t = (name, fn) => { fn(); ok++; console.log(`✓ ${name}`); };

// --- prezzo dal testo (millecase ceb3bcda: API 500, testo € 500.000,00) ---
t('prezzo: "Richiesta € 500.000,00" estratto', () => {
  const ad = { titolo: 'PENTALOCALE 145 MQ', descrizione: 'bla bla. Richiesta € 500.000,00 Per informazioni contattare' };
  const p = prezziNelTesto(ad);
  assert.equal(p[0].valore, 500000);
});
t('prezzo: API 500 corretto a 500000 (divario forte)', () => {
  const ad = { prezzo: 500, superficieMq: 145, titolo: '', descrizione: 'Richiesta € 500.000,00. Contattare agenzia' };
  const c = correggiPrezzoDaTesto(ad);
  assert.equal(c.dopo, 500000);
  assert.equal(ad.prezzo, 500000);
  assert.equal(ad.prezzoMq, '3448 €/m²');
});
t('prezzo: canone "800 € al mese" ignorato', () => {
  const ad = { prezzo: 120000, descrizione: 'attualmente locato, canone 800 € al mese. Richiesta 120.000 €' };
  assert.equal(prezziNelTesto(ad).some((p) => p.valore === 800), false);
  assert.equal(correggiPrezzoDaTesto(ad), null); // 120000 confermato nel testo
});
t('prezzo: piccolo scarto (arrotondamento) non corregge', () => {
  const ad = { prezzo: 149000, descrizione: 'proponiamo a 150.000 € trattabili' };
  assert.equal(correggiPrezzoDaTesto(ad), null);
  assert.equal(ad.prezzo, 149000);
});
t('prezzo: assente recuperato dal testo', () => {
  const ad = { prezzo: null, descrizione: 'vendita a € 135.000 in zona servita' };
  const c = correggiPrezzoDaTesto(ad);
  assert.equal(c.dopo, 135000);
});
t('prezzo: annuncio affitto non toccato', () => {
  const ad = { prezzo: 900, descrizione: 'affittasi, canone 900 €. Valore immobile 200.000 €' };
  assert.equal(correggiPrezzoDaTesto(ad, { isAffitto: true }), null);
  assert.equal(ad.prezzo, 900);
});
t('prezzo: €/mq non scambiato per prezzo', () => {
  const ad = { prezzo: 150000, descrizione: 'zona con valori 2.400 €/m². Prezzo 150.000 €' };
  assert.equal(prezziNelTesto(ad).some((p) => p.valore === 2400), false);
});

// --- quota parziale (trovit 6790002796206492034) ---
t('quota: "Si vende la quota di 1/6 della proprietà"', () => {
  const ad = { titolo: 'Si vende la quota di 1/6 della proprietà, gravata dal diritto di abita', descrizione: "Si vende la quota di 1/6 della proprietà, gravata dal diritto di abitazione vitalizio dell'usufruttuaria per i 2/3" };
  assert.match(detectQuotaParziale(ad), /Quota parziale/);
});
t('quota: "vendita del 50% della proprietà"', () => {
  assert.match(detectQuotaParziale({ descrizione: 'Vendita del 50% della proprietà dell immobile di famiglia' }), /Quota parziale/);
});
t('quota: appartamento intero non colpito', () => {
  assert.equal(detectQuotaParziale({ descrizione: 'appartamento al secondo piano, spese condominiali 50 € al mese, quota capitale mutuo residuo' }), '');
});

// --- abitabilità (regola utente 08/12 + idealista 7253338 C2) ---
t('abitabilità: "privo di agibilità" escluso', () => {
  assert.match(detectAbitabilitaNegata({ descrizione: 'Locale al piano terra, privo di agibilità, ottimo investimento' }), /Abitabilità non in possesso/);
});
t('abitabilità: "abitabilità da ottenere" escluso', () => {
  assert.match(detectAbitabilitaNegata({ descrizione: 'Sottotetto con abitabilità da ottenere previa pratica' }), /Abitabilità non in possesso/);
});
t('abitabilità: silenzio non esclude (D2)', () => {
  assert.equal(detectAbitabilitaNegata({ descrizione: 'Trilocale luminoso con balcone e cantina' }), '');
});
t('C2: "Sottotetto (Cat. catastale C2)" non residenziale', () => {
  const ad = { titolo: 'Attico in vendita', descrizione: 'Sottotetto (Cat. catastale C2) in zona Pontevecchio a Bologna al 4° ed ultimo piano SENZA ASCENSORE di MQ 80 ca.' };
  assert.match(detectNonResidential(ad), /non residenziale/i);
});
t('uso magazzino: "Appartamento ad uso magazzino" (trovit 6300)', () => {
  const ad = { titolo: 'Appartamento ad uso magazzino di 55 mq Rif', descrizione: 'Appartamento ad uso magazzino di 55 mq Rif' };
  assert.match(detectNonResidential(ad), /Uso dichiarato non residenziale/);
});
t('C/2 come vano accessorio non colpisce l appartamento', () => {
  const ad = { titolo: 'Trilocale', descrizione: 'Trilocale con cantina accatastata C/2 al piano interrato. Appartamento di 80 mq.' };
  assert.equal(detectNonResidential(ad), '');
});

// --- seminterrato ---
t('seminterrato: "al piano seminterrato" nel testo', () => {
  const ad = { descrizione: 'Proponiamo appartamento di 60 mq situato al piano seminterrato ma molto luminoso' };
  assert.match(detectSeminterratoDaTesto(ad), /Seminterrato/);
});

// --- prezzo accessorio (analisi 09/12: Pietra 30k = autorimessa, Zanardi 20k = box) ---
t('prezzo: "euro 160,000, 00" (migliaia con virgola) estratto, box 30k scartato', () => {
  const ad = { prezzo: 30000, superficieMq: 60, descrizione: "Appartamento di 55 mq con cantina e autorimessa di mq. 16 richiesta euro 160,000, 00 più euro 30.000, 00 per l'autorimessa." };
  const p = prezziNelTesto(ad);
  assert.deepEqual(p.map((x) => x.valore), [160000]);
  const c = correggiPrezzoDaTesto(ad);
  assert.equal(c.dopo, 160000);
});
t('prezzo: "box auto di 13 mq al prezzo di 20.000€" non è prezzo unità', () => {
  const ad = { prezzo: 20000, descrizione: 'Bilocale luminoso. Completa la proprietà un box auto di 13 mq al prezzo di 20.000€.' };
  assert.deepEqual(prezziNelTesto(ad), []);
});
t('prezzo: accessorio nella frase prima non squalifica il prezzo unità', () => {
  const ad = { prezzo: 118000, descrizione: 'Box auto incluso nel prezzo. Richiesta 120.000 € trattabili.' };
  assert.equal(prezziNelTesto(ad)[0].valore, 120000);
});

// --- prezzo card = spesa citata nel testo (Saragozza EK-132368828, 09/12) ---
t('prezzo-spesa: card 20000 = quota rifacimento solaio → prezzo azzerato', () => {
  const ad = { prezzo: 20000, descrizione: 'Bilocale da ristrutturare. Per il rifacimento del solaio, è stato concordato con la proprietà dell’appartamento soprastante di dividere la spesa al 50%. L’importo previsto è di circa 20.000 € a testa.' };
  assert.equal(marcaPrezzoSpesaDaTesto(ad), true);
  assert.equal(ad.prezzo, null);
  assert.equal(ad.prezzoOriginale, 20000);
});
t('prezzo-spesa: prezzo di vendita reale nel testo → nessuna azione', () => {
  const ad = { prezzo: 120000, descrizione: 'Trilocale, richiesta 120.000 €. Spese condominiali contenute.' };
  assert.equal(marcaPrezzoSpesaDaTesto(ad), false);
  assert.equal(ad.prezzo, 120000);
});
t('prezzo-spesa: cifra uguale ma NON in frase di spesa → nessuna azione', () => {
  const ad = { prezzo: 90000, descrizione: 'Bilocale con cantina. Valore stimato 90.000 € per la zona.' };
  assert.equal(marcaPrezzoSpesaDaTesto(ad), false);
});

// --- immobile locato / a reddito (analisi 09/12: Canonici, Pozzo, San Savino) ---
t('locato: "TRILOCALE LOCATO… finita locazione accettata" (Canonici)', () => {
  const ad = { descrizione: 'TRILOCALE LOCATO, VIA CANONICI, SAN RUFFILLO, BOLOGNA In zona residenziale proponiamo in vendita trilocale da ristruttare. Attualmente con finita locazione accettata.' };
  assert.match(detectImmobileLocato(ad), /locato/i);
});
t('locato: "LOCATO FINO AL 2030" (Pozzo)', () => {
  assert.match(detectImmobileLocato({ descrizione: 'APPARTAMENTO LOCATO FINO AL 2030 – OTTIMO INVESTIMENTO' }), /locato/i);
});
t('locato: "contratto in essere fino ad OTTOBRE 2026" (San Savino)', () => {
  assert.match(detectImmobileLocato({ descrizione: 'Bilocale in vendita a reddito con contratto in essere fino ad OTTOBRE 2026, rendita annua di € 6.000.' }), /reddito|contratto/i);
});
t('locato: applyProfiles esclude BIG e SMA', () => {
  const ad = { comune: 'Bologna', lat: 44.49, lon: 11.34, prezzo: 139000, superficieMq: 55, locali: 3, camere: 2, piano: '1', descrizione: 'APPARTAMENTO LOCATO FINO AL 2030. In zona servita, due camere da letto.' };
  const r = applyProfiles(ad, { maxKm: 3, minPoi: 35 });
  assert.equal(r.esito, 'Escluso');
  assert.match(r.motivazione, /locato/i);
});
t('locato: "libero subito" non colpito', () => {
  assert.equal(detectImmobileLocato({ descrizione: 'Appartamento libero subito al rogito, due camere, ottimo stato.' }), '');
});
t('locato: frase agenzia sui servizi di locazione non colpisce', () => {
  assert.equal(detectImmobileLocato({ descrizione: 'La nostra agenzia gestiamo affitti e locazioni in città. Appartamento libero, due camere.' }), '');
});

// --- comune fuori area (trovit 1380001796120560836) ---
t('comune: "a Castel San Pietro" → Castel San Pietro Terme', () => {
  const ad = { comune: 'Bologna', titolo: 'Proponiamo in vendita a Castel San Pietro grazioso appartamento', descrizione: 'Proponiamo in vendita a Castel San Pietro grazioso appartamento in palazzina indipendente' };
  assert.equal(comuneFuoriDaTesto(ad, COMUNI_FUORI), 'Castel San Pietro Terme');
});
t('comune: frase agenzia non colpisce', () => {
  const ad = { comune: 'Bologna', descrizione: 'La nostra agenzia ha sede a Imola ma operiamo su Bologna. Appartamento in centro.' };
  assert.equal(comuneFuoriDaTesto(ad, COMUNI_FUORI), '');
});
t('comune: applyProfiles esclude il Castel San Pietro', () => {
  const ad = {
    portale: 'trovit', id: 'x', comune: 'Bologna', lat: 44.49, lon: 11.34,
    prezzo: 125000, superficieMq: 64, locali: 3, camere: 2,
    titolo: 'Proponiamo in vendita a Castel San Pietro grazioso appartamento',
    descrizione: 'Proponiamo in vendita a Castel San Pietro grazioso appartamento in palazzina indipendente distribuito su tre livelli, perfetto per chi cerca un contesto tranquillo.',
  };
  const r = applyProfiles(ad);
  assert.equal(r.esito, 'Escluso');
  assert.match(r.motivazione, /Castel San Pietro Terme/);
});

// --- sotto prezzo sospetto (idealista 37331520: 75k/55mq = 1364 → no;
//     caso vero sotto soglia: 60k/60mq = 1000) ---
t('sotto prezzo: 1000 €/mq marcato per verifica', () => {
  const ad = { prezzo: 60000, superficieMq: 60 };
  const m = marcaSottoPrezzo(ad);
  assert.equal(m.euroMq, 1000);
  assert.ok(ad.sottoPrezzoSospetto);
});
t('sotto prezzo: 1364 €/mq marcato (caso idealista 37331520)', () => {
  const ad = { prezzo: 75000, superficieMq: 55 };
  const m = marcaSottoPrezzo(ad);
  assert.equal(m.euroMq, 1364);
  assert.ok(ad.sottoPrezzoSospetto);
});
t('sotto prezzo: 1600 €/mq non marcato', () => {
  const ad = { prezzo: 88000, superficieMq: 55 };
  assert.equal(marcaSottoPrezzo(ad), null);
});

// --- dedup per testo copiato (trovit 1500 vs 4140: stesso testo, mq 80 vs 77) ---
t('dedup: testo copiato + prezzo identico = stesso immobile', () => {
  const desc = "Tempocasa Bologna San Vitale propone in vendita in via Martelli un trilocale di 77 mq disposto su due livelli in una palazzina degli anni '50, in una zona ben servita e comoda a tutti i servizi principali della citta";
  const a = { portale: 'trovit', id: 'A', comune: 'Bologna', prezzo: 150000, superficieMq: 80, titolo: 'TRILOCALE PERSONALIZZABILE SU DUE LIVELLI Tempocasa Bologna San Vitale', descrizione: desc };
  const b = { portale: 'trovit', id: 'B', comune: 'Bologna', prezzo: 150000, superficieMq: 77, titolo: 'Tempocasa Bologna San Vitale propone in vendita in via Martelli un tri', descrizione: desc };
  assert.equal(similarity(a, b), 1);
});
t('dedup: testi diversi stesso prezzo NON fusi', () => {
  const a = { portale: 'trovit', id: 'A', comune: 'Bologna', prezzo: 150000, superficieMq: 80, descrizione: 'Trilocale in via Martelli con due livelli, palazzina anni cinquanta, zona servita, riscaldamento autonomo e cantina di pertinenza inclusa nel prezzo richiesto' };
  const b = { portale: 'immobiliare', id: 'B', comune: 'Bologna', prezzo: 150000, superficieMq: 79, descrizione: 'Quadrilocale luminoso in zona Bolognina, ultimo piano con ascensore, doppia esposizione, balcone abitabile e posto auto condominiale assegnato' };
  assert.ok(similarity(a, b) < 0.75);
});
t('dedup: foto identica (sha) = match anche con mq diversi', () => {
  const a = { portale: 'idealista', id: 'A', comune: 'Bologna', prezzo: 160000, superficieMq: 75, mediaHashes: { sha: ['abc123'], d: [] } };
  const b = { portale: 'trovit', id: 'B', comune: 'Bologna', prezzo: 160000, superficieMq: 82, mediaHashes: { sha: ['abc123'], d: [] } };
  assert.equal(similarity(a, b), 1);
});
t('dedup: foto stock condivisa ma comuni diversi NON fusi', () => {
  const a = { portale: 'idealista', id: 'A', comune: 'Bologna', prezzo: 160000, superficieMq: 75, mediaHashes: { sha: ['abc'], d: [] } };
  const b = { portale: 'trovit', id: 'B', comune: 'Pianoro', prezzo: 160000, superficieMq: 75, mediaHashes: { sha: ['abc'], d: [] } };
  assert.equal(similarity(a, b), 0);
});

// --- mirror hash (foto specchiata) ---
t('mirror: doppia applicazione = identità', () => {
  const h = 'a3f09c12b45d67e8';
  assert.equal(mirrorHash(mirrorHash(h)), h);
  assert.equal(hammingHex(h, h), 0);
});

// --- telefono di contatto (core/phone.mjs, fail-closed policy D4) ---
t('telefono: cellulare con separatori "333 12 34 567"', () => {
  const r = telefoniNelTesto('Per info chiamare il 333 12 34 567 anche WhatsApp');
  assert.deepEqual(r, ['3331234567']);
});
t('telefono: fisso Bologna "051 252900"', () => {
  const r = telefoniNelTesto('Contattare lo studio al numero 051 252900 in orario ufficio');
  assert.deepEqual(r, ['051252900']);
});
t('telefono: +39 nel JSON-LD telephone (RealEstateAgent)', () => {
  const ld = [{ '@type': 'RealEstateAgent', name: 'Studio X', telephone: '+39 051 25 29 00' }];
  assert.equal(telefonoDaJsonLd(ld), '+39051252900');
});
t('telefono: href tel: normalizzato', () => {
  assert.equal(telefonoDaHrefTel(['https://x.it', 'tel:+39%20333%20123%204567']), '+393331234567');
  assert.equal(telHref('+39 333 123 4567'), 'tel:+393331234567');
  assert.equal(telHref(''), '');
});
t('telefono: CAP e prezzi scartati dal testo', () => {
  const r = telefoniNelTesto('CAP 40121, prezzo € 333.123.456 trattabili, 333 12 34 567');
  assert.deepEqual(r, ['3331234567']);
  assert.deepEqual(telefoniNelTesto('appartamento 40126 Bologna, € 150.000'), []);
});
t('telefono: fillTelefono NON sovrascrive il numero dell\'adapter', () => {
  const ad = { telefono: '051999888', titolo: '', descrizione: 'chiama 333 12 34 567' };
  fillTelefono(ad, { ld: [{ '@type': 'Person', telephone: '051111222' }] });
  assert.equal(ad.telefono, '051999888');
});
t('contatti pagina: caasa (scheda dalla card, page = listing) non legge mai i tel: del portale', () => {
  const caasa = { id: 'caasa', noPageContacts: true };
  assert.equal(canReadPageContacts(caasa, { isAuction: false }), false);
  // Per un adapter normale la scheda è dell'inserzionista: si legge.
  assert.equal(canReadPageContacts({ id: 'immobiliare' }, { isAuction: false }, { isAuction: detectAuction }), true);
  // Aste escluse anche con adapter normale (numero del servizio consulenza).
  const asta = { isAuction: false, titolo: 'Asta giudiziaria Tribunale di Bologna' };
  assert.equal(canReadPageContacts({ id: 'immobiliare' }, asta, { isAuction: detectAuction }), false);
  assert.equal(canReadPageContacts({ id: 'immobiliare' }, { isAuction: true }, { isAuction: detectAuction }), false);
});
t('telefono: fillTelefono fallback dalla descrizione', () => {
  const ad = { telefono: '', titolo: 'Bilocale', descrizione: 'Privato, tel. 347-1234567 no agenzie' };
  fillTelefono(ad);
  assert.equal(ad.telefono, '3471234567');
});
t('telefono: telefonoDaJsonLd con @graph e Offer/seller', () => {
  const ld = [{ '@context': 'https://schema.org', '@graph': [
    { '@type': 'RealEstateListing', name: 'Casa' },
    { '@type': 'Offer', seller: { '@type': 'Organization', telephone: ['051 252900'] } },
  ] }];
  assert.equal(telefonoDaJsonLd(ld), '051252900');
});
t('telefono: call center consulenza aste scartato (caso 09/12)', () => {
  const txt = 'gestione della gara e assistenza fino al decreto di trasferimento Tel. +39 06 4006 1824 www.asteflorio.it Oltre 20.000 aste disponibili sul portale';
  assert.deepEqual(telefoniNelTesto(txt), []);
  // Il numero VERO dell'agenzia nello stesso annuncio resta invece valido.
  assert.deepEqual(telefoniNelTesto('Tempocasa Ag.Bolognina1 via Ferrarese 8/b Tel: 051-371.994'), ['051371994']);
});

console.log(`\n${ok}/${ok} test passati`);

// --- descrizione trovacasa: la pagina intera non deve finire nel testo (09/12) ---
t('trovacasa: "Annunci simili" e footer tagliati dalla descrizione', () => {
  const pagina = "Splendido bilocale in via Lemonia, ristrutturato, con balcone. "
    + "Caratteristiche Tipologia: Appartamento Prezzo: 128.000 Classe energetica: G "
    + "Annunci simili Nuda Proprieta via X 95.000 Appartamento all'asta via Y 60.000 "
    + "VEDI ALTRI ANNUNCI 1 2 3 (c) 2026 Immobiliare.it S.p.A. Cookie policy";
  const d = confineDescrizione(pagina);
  assert.equal(/Annunci simili|Nuda Propriet|all'asta|Cookie policy|Immobiliare\.it/i.test(d), false);
  assert.match(d, /^Splendido bilocale in via Lemonia/);
});
t('trovacasa: asta vera resta asta, annuncio normale resta normale', () => {
  // caso reale bo-tc-94993-74480724
  const asta = confineDescrizione("Asta giudiziaria - occasione a Bologna. Quadrilocale con ascensore. Caratteristiche Tipologia: Appartamento");
  assert.ok(detectAuction({ descrizione: asta }));
  // caso reale bo-tc-63241-73999527: prima era scartato per il solo carosello
  const normale = confineDescrizione("Bologna - Santa Viola | un bilocale da personalizzare. Caratteristiche Tipologia: Appartamento Annunci simili Appartamento all'asta");
  assert.equal(detectAuction({ descrizione: normale }), '');
});
t('trovacasa: descrizione senza confini resta invariata', () => {
  assert.equal(confineDescrizione('Bilocale luminoso con balcone, libero al rogito.'), 'Bilocale luminoso con balcone, libero al rogito.');
  assert.equal(confineDescrizione(''), '');
});

// --- profilo MIC e regole camere nuove (decisione utente 10/12/2026) ---
const baseMic = {
  comune: 'Bologna', lat: 44.4949, lon: 11.3426, prezzo: 110000,
  locali: 1, bagni: 1, piano: 'Terra', tipologia: 'Appartamento',
  descrizione: 'Monolocale in zona centrale, ambiente unico luminoso.', stato: 'Buono / Abitabile',
};
t('MIC: monolocale 30 m² → MIC Selezionato, SMA Escluso', () => {
  const r = applyProfiles({ ...baseMic, camere: 0, superficieMq: 30 }, { maxKm: 3, minPoi: 0 });
  assert.equal(r.esitoMic, 'Selezionato');
  assert.equal(r.esitoSma, 'Escluso');
  assert.match(r.motivazioneSma, /Monolocale: nessuna camera separata \(segmento MIC\)/);
});
t('MIC: monolocale 60 m² → MIC, non più SMA (promozione ≥55 rimossa)', () => {
  const r = applyProfiles({ ...baseMic, camere: 0, superficieMq: 60 }, { maxKm: 3, minPoi: 0 });
  assert.equal(r.esitoMic, 'Selezionato');
  assert.equal(r.esitoSma, 'Escluso');
  assert.equal(r.esito, 'Escluso');
});
t('camere: planimetria 2 vs portale 1 → Escluso con motivo verifica', () => {
  const r = applyProfiles({ ...baseMic, locali: 3, superficieMq: 65, prezzo: 140000, camerePlanimetria: 2, camere: 1 }, { maxKm: 3, minPoi: 0 });
  assert.equal(r.esito, 'Escluso');
  assert.equal(r.esitoSma, 'Escluso');
  assert.equal(r.esitoMic, 'Escluso');
  assert.match(r.motivazione, /Camere discordanti: planimetria 2 vs portale 1 — verificare la fonte/);
});
t('camere: camereAI da solo → conteggio usato ma segmentoProvvisorio', () => {
  const ad = { ...baseMic, locali: 3, superficieMq: 70, prezzo: 140000, camereAI: 2, camereAIConfidenza: 0.95 };
  const r = applyProfiles(ad, { maxKm: 3, minPoi: 0 });
  assert.equal(r.esito, 'Selezionato'); // BIG con 2 camere AI
  assert.equal(ad.segmentoProvvisorio, true);
  assert.match(ad.fonteCamere, /AI \(conf 0\.95\)/);
});
t('camere: AI contraddice il documentato → vince il documentato, solo segnalazione', () => {
  const ad = { ...baseMic, locali: 2, superficieMq: 55, prezzo: 120000, camere: 1, camereAI: 2 };
  const r = applyProfiles(ad, { maxKm: 3, minPoi: 0 });
  assert.equal(r.esitoSma, 'Selezionato'); // 1 camera documentata, AI ignorata
  assert.equal(ad.camereDiscrepanzaAI, 'AI: 2 vs documentato: 1');
  assert.ok(!ad.segmentoProvvisorio);
});
t('camere: nessun dato camere + locali=1 → MIC ok, SMA da verificare', () => {
  const ad = { ...baseMic, superficieMq: 30 }; // camere/camerePlanimetria/camereAI assenti
  const r = applyProfiles(ad, { maxKm: 3, minPoi: 0 });
  assert.equal(r.esitoMic, 'Selezionato');
  assert.equal(ad.fonteCamere, 'locali portale (monolocale)');
  assert.equal(r.esitoSma, 'Escluso');
  assert.match(r.motivazioneSma, /Camere non documentate: segmento da verificare/);
});
t('MIC: 1 camera documentata → Escluso (non è ambiente unico)', () => {
  const r = applyProfiles({ ...baseMic, locali: 2, superficieMq: 45, camere: 1 }, { maxKm: 3, minPoi: 0 });
  assert.equal(r.esitoMic, 'Escluso');
  assert.match(r.motivazioneMic, /MIC: 1 camere separate presenti, non è un ambiente unico/);
});

console.log(`\n${ok}/${ok} test passati (finale)`);
