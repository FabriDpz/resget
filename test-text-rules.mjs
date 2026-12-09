// Test delle regole sul testo completo (fix 08/12 sera, casi reali utente).
// node test-text-rules.mjs — exit 0 = tutto verde.
import assert from 'node:assert/strict';
import { prezziNelTesto, correggiPrezzoDaTesto, detectQuotaParziale, detectAbitabilitaNegata, comuneFuoriDaTesto, marcaSottoPrezzo } from './core/text-rules.mjs';
import { applyProfiles, detectNonResidential, detectSeminterratoDaTesto } from './core/filters.mjs';
import { COMUNI_FUORI } from './core/geo.mjs';
import { similarity } from './core/dedup.mjs';
import { mirrorHash, hammingHex } from './core/photo-hash.mjs';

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

console.log(`\n${ok}/${ok} test passati`);
