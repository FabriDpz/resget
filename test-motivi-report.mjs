// Test del report di affinamento (core/motivi-report.mjs): unisce i motivi del
// sito (export JSON) e quelli dell'agente (righe D1), scarta ciò che non
// insegna nulla e produce il markdown di lavoro.
// Uso: node test-motivi-report.mjs
import assert from 'node:assert';
import { rendiMarkdown, sintetizza, unisci, vociDaExportBrowser, vociDaRisposteAgente } from './core/motivi-report.mjs';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`✅ ${name}`); };

const exportSito = {
  versione: 1,
  voci: [
    { chiave: 'trovit:1', titolo: 'Bilocale via Roma', portale: 'trovit', data: '2026-12-10', categorie: ['zona', 'boh'], testo: 'il comune dichiarato è sbagliato, in realtà è a Vicenza' },
    { chiave: 'trovit:2', titolo: 'Trilocale', portale: 'trovit', data: '2026-12-11', categorie: ['zona'], testo: '' },
    { chiave: 'immobiliare:3', titolo: 'Attico', portale: 'immobiliare', data: '2026-12-11', categorie: ['prezzo'], testo: 'troppo caro per la zona e per i metri' },
  ],
};

const righeD1 = [
  { request_item_id: 'it-1', esito: 'scarta', note: 'quarto piano senza ascensore, da escludere', note_tags: '["piano"]', updated_at: 1765400000000, title: 'Appartamento', url: 'https://x.it/1', portal: 'caasa', request_title: 'Giro 1' },
  { request_item_id: 'it-2', esito: 'accetta', note: 'buono, ci piace molto questo', note_tags: '["zona"]', updated_at: 1765400000000, title: 'Casa', url: 'https://x.it/2', portal: 'caasa', request_title: 'Giro 1' },
  { request_item_id: 'it-3', esito: 'scarta', note: '', note_tags: '[]', updated_at: 1765400000000, title: 'Muto', url: 'https://x.it/3', portal: 'caasa', request_title: 'Giro 1' },
  { request_item_id: 'it-4', esito: 'scarta', note: 'nuda proprietà, non è un residenziale da rivendere', note_tags: 'non-json', updated_at: 1765400000000, title: 'Nuda', url: 'https://x.it/4', portal: 'caasa', request_title: 'Giro 1' },
];

ok('vociDaExportBrowser: id categoria ignoto scartato, testo integro', () => {
  const voci = vociDaExportBrowser(exportSito);
  assert.equal(voci.length, 3);
  assert.deepEqual(voci[0].categorie, ['zona']);
  assert.equal(voci[0].fonte, 'sito');
  assert.ok(voci[0].testo.endsWith('Vicenza'));
});

ok('vociDaExportBrowser: file non riconosciuto → errore esplicito', () => {
  assert.throws(() => vociDaExportBrowser({ voci: [] }), /non riconosciuto/);
    assert.throws(() => vociDaExportBrowser(null), /non riconosciuto/);
});

ok('vociDaRisposteAgente: solo gli scarti, note_tags malformate → []', () => {
  const voci = vociDaRisposteAgente(righeD1);
  assert.deepEqual(voci.map((v) => v.chiave), ['it-1', 'it-3', 'it-4']);
  assert.deepEqual(voci[0].categorie, ['piano']);
  assert.deepEqual(voci[2].categorie, []);
  assert.equal(voci[0].fonte, 'agente');
    assert.equal(voci[1].testo, '');
});

ok('unisci: deduplica per origine, non fra origini diverse', () => {
  const a = vociDaExportBrowser(exportSito);
  const b = vociDaExportBrowser(exportSito);
  assert.equal(unisci(a, b).length, 3, 'export ripetuto non gonfia il totale');
  const c = vociDaRisposteAgente([{ ...righeD1[0], request_item_id: 'trovit:1' }]);
  assert.equal(unisci(a, c).length, 4, 'stessa chiave ma origine diversa resta distinta');
});

ok('sintetizza: senza testo, solo convenienza e testo corto restano fuori', () => {
  const voci = unisci(vociDaExportBrowser(exportSito), vociDaRisposteAgente(righeD1));
  const s = sintetizza(voci);
  assert.equal(s.totale, 6);
  assert.equal(s.affinabili, 2, 'Vicenza (zona) + piano');
  assert.equal(s.soloConvenienza, 1, 'prezzo con testo lungo');
  assert.equal(s.senzaMotivo, 2, 'trilocale muto + it-3');
  assert.equal(s.senzaCategoria, 1, 'nuda proprietà senza tags');
  assert.equal(s.perOrigine.sito, 3);
  assert.equal(s.perOrigine.agente, 3);
  assert.equal(s.classifica[0].id, 'zona');
});

ok('sintetizza: niente è affinabile se il testo è sotto la soglia', () => {
  const s = sintetizza([{ origine: 'browser', fonte: 'sito', chiave: 'a', categorie: ['zona'], testo: 'no' }]);
  assert.equal(s.affinabili, 0);
  assert.equal(s.testoInsufficiente, 1);
});

ok('rendiMarkdown: contiene conteggi, classifica e righe affinabili', () => {
  const voci = unisci(vociDaExportBrowser(exportSito), vociDaRisposteAgente(righeD1));
  const md = rendiMarkdown(sintetizza(voci), { generatoIl: '2026-12-14', fonti: ['export.json'] });
  assert.match(md, /# Motivi di scarto/);
  assert.match(md, /da 6 motivi \(3 dal sito, 3 dall'agente\)/);
  assert.match(md, /Fonti: export\.json/);
  assert.match(md, /\| Zona sbagliata \| 1 \| 2 \| affina \|/);
  assert.match(md, /Prezzo non conveniente \| 0 \| 1 \| solo memoria/);
  assert.match(md, /Scarti senza motivo \(2, primi 2\)/);
});

ok('rendiMarkdown: nessun motivo affinabile → riga esplicita, markdown valido', () => {
  const md = rendiMarkdown(sintetizza([]));
  assert.match(md, /Nessuno: al momento lo scarto non spiega abbastanza/);
  assert.ok(md.endsWith('\n'));
});

console.log(`\nTUTTI OK: ${n} test passati.`);