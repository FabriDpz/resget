// ---------------------------------------------------------------------------
// Test PURO (senza browser) del form pipeline in site-src/app.js.
// Regressione data-loss: pipeFormHtml ignorava entry.data (metteva sempre oggi)
// e nasceva con le note vuote → ogni ri-salvataggio riscriveva la data a oggi e
// azzerava la nota; lato server (core/pipeline-db.mjs saveFase) lo storico
// corregge in place solo se fase E data coincidono, quindi il ri-salvataggio
// creava un passaggio spurio invece di correggere quello esistente.
//
// pipeFormHtml vive dentro una IIFE che tocca window/document: il test estrae
// dal sorgente reale le dichiarazioni che le servono e la esegue in un contesto
// vm isolato, così si testa il codice vero senza DOM né dipendenze nuove.
// Uso: node test-pipeline-form.mjs
// ---------------------------------------------------------------------------

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(ROOT, 'site-src', 'app.js');

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`✅ ${name}`); };

// Dichiarazioni one-liner del sorgente di cui pipeFormHtml ha bisogno.
const DICHIARAZIONI = ['esc', 'PIPE_FASI', 'PIPE_LABELS', 'PIPE_ESITI', 'pipeLabel', 'oggiIso', 'VISITA_ESITI', 'VISITA_ESITO_LABELS'];

function rigaCostante(src, nome) {
  const m = src.match(new RegExp(`^[ \\t]*const ${nome} = .*;$`, 'm'));
  assert.ok(m, `dichiarazione di ${nome} presente in site-src/app.js`);
  return m[0];
}

// Estrae una funzione `function nome(...)` bilanciando le graffe: nel corpo ci
// sono template literal con ${...} bilanciati, quindi il conteggio tiene.
function estraiFunzione(src, nome) {
  const inizio = src.indexOf(`function ${nome}(`);
  assert.ok(inizio >= 0, `funzione ${nome} presente in site-src/app.js`);
  const apri = src.indexOf('{', inizio);
  let prof = 0;
  for (let i = apri; i < src.length; i++) {
    if (src[i] === '{') prof++;
    else if (src[i] === '}') { prof--; if (prof === 0) return src.slice(inizio, i + 1); }
  }
  assert.fail(`graffe non bilanciate in ${nome}`);
}

function caricaPipeFormHtml(file) {
  const src = fs.readFileSync(file, 'utf8');
  const codice = [
    ...DICHIARAZIONI.map((d) => rigaCostante(src, d)),
    estraiFunzione(src, 'pipeFormHtml'),
    'return pipeFormHtml;',
  ].join('\n');
  return vm.runInNewContext(`(function () { ${codice} })()`, {}, { filename: file });
}

const oggi = new Date().toISOString().slice(0, 10);
const pipeFormHtml = caricaPipeFormHtml(SRC);

const valData = (html) => {
  const m = html.match(/data-pipe-data[^>]*value="([^"]*)"/);
  assert.ok(m, 'campo data presente nel form');
  return m[1];
};
const testoNote = (html) => {
  const m = html.match(/<textarea data-pipe-note[^>]*>([\s\S]*?)<\/textarea>/);
  assert.ok(m, 'textarea note presente nel form');
  return m[1];
};

ok('data: prepopolata con entry.data (non sempre oggi)', () => {
  const html = pipeFormHtml({ fase: 'contattato', data: '2026-01-05', note: '' });
  assert.equal(valData(html), '2026-01-05');
});

ok('note: prepopolate con entry.note (non vuote)', () => {
  const html = pipeFormHtml({ fase: 'appuntamento', data: '2026-01-05', note: 'Chiamato agenzia, appuntamento fissato' });
  assert.equal(testoNote(html), 'Chiamato agenzia, appuntamento fissato');
});

ok('ri-salvataggio identico: data+note restano quelle già registrate', () => {
  // Simula il percorso del handler bindPipelineActions: rilegge i valori dal
  // form renderizzato e li risalva così come sono. Se il form non prepopola,
  // qui uscirebbe oggi + nota vuota (il data-loss segnalato).
  const entry = { fase: 'visitato', data: '2025-12-20', note: 'Visita fatta, prezzo trattabile' };
  const html = pipeFormHtml(entry);
  const v = { fase: entry.fase, data: valData(html) || oggi, note: testoNote(html) };
  assert.equal(v.data, entry.data, 'la data non diventa oggi');
  assert.equal(v.note, entry.note, 'la nota non viene azzerata');
});

ok('nessuna entry: data = oggi, note vuote (comportamento storico)', () => {
  const html = pipeFormHtml(null);
  assert.equal(valData(html), oggi);
  assert.equal(testoNote(html), '');
});

ok('entry senza data/note: fallback oggi e textarea vuoto', () => {
  const html = pipeFormHtml({ fase: 'selezionato' });
  assert.equal(valData(html), oggi);
  assert.equal(testoNote(html), '');
});

ok('note con HTML/quote: escapate nel contesto textarea', () => {
  const html = pipeFormHtml({ fase: 'contattato', data: '2026-01-05', note: '</textarea><script>alert("x")</script> & \'quote\'' });
  const t = testoNote(html);
  assert.ok(!t.includes('</textarea>'), 'nessun tag di chiusura grezzo');
  assert.ok(!t.includes('<script>'), 'nessun tag script grezzo');
  assert.ok(t.includes('&lt;/textarea&gt;') && t.includes('&amp;'), 'escape di < > &');
  assert.ok(t.includes('&quot;') && t.includes('&#39;'), 'escape delle quote');
});

ok('offerta/esito visita restano prepopolati (nessuna regressione)', () => {
  const html = pipeFormHtml({
    fase: 'offerta', data: '2026-02-01', note: 'Offerta inviata',
    offerta: { importo: 180000, data: '2026-02-01', esito: 'trattativa' },
    visitaEsito: 'interessato',
  });
  assert.ok(/data-pipe-off-importo[^>]*value="180000"/.test(html), 'importo offerta prepopolato');
  assert.ok(/data-pipe-off-data[^>]*value="2026-02-01"/.test(html), 'data offerta prepopolata');
  assert.ok(/<option value="trattativa" selected>/.test(html), 'esito offerta selezionato');
  assert.ok(/<option value="interessato" selected>/.test(html), 'esito visita selezionato');
});

console.log('D63 — ora appuntamento, pulsante «Inserisci appuntamento» e mail supporter');
const valOra = (html) => {
  const m = html.match(/data-pipe-ora[^>]*value="([^"]*)"/);
  assert.ok(m, 'campo ora presente nel form');
  return m[1];
};

ok('ora: campo prepopolato con entry.ora valido', () => {
  const html = pipeFormHtml({ fase: 'appuntamento', data: '2026-01-05', ora: '15:30', note: '' });
  assert.equal(valOra(html), '15:30');
  assert.ok(/<label class="pipe-ora"[^>]*>/.test(html), 'campo ora visibile nella fase appuntamento');
});

ok('ora: valore sporco scartato, box nascosto fuori dalla fase appuntamento', () => {
  const sporco = pipeFormHtml({ fase: 'appuntamento', data: '2026-01-05', ora: '<script>' });
  assert.equal(valOra(sporco), '', 'ora non valida non finisce nel value');
  const altro = pipeFormHtml({ fase: 'offerta', data: '2026-01-05', ora: '10:00' });
  assert.ok(/<label class="pipe-ora hidden" data-pipe-orabox>/.test(altro), 'box ora nascosto fuori dalla fase');
});

ok('«Inserisci appuntamento» solo nelle fasi contattato/appuntamento/visitato', () => {
  for (const fase of ['contattato', 'appuntamento', 'visitato']) {
    const html = pipeFormHtml({ fase, data: '2026-01-05' });
    assert.ok(/data-pipe-app/.test(html), 'pulsante assente in fase ' + fase);
  }
  for (const fase of ['selezionato', 'offerta', 'risposta']) {
    const html = pipeFormHtml({ fase, data: '2026-01-05' });
    assert.ok(!/data-pipe-app/.test(html), 'pulsante non ammesso in fase ' + fase);
  }
  assert.ok(!/data-pipe-app/.test(pipeFormHtml(null)), 'nessun pulsante senza entry');
});

ok('«Invia mail al supporter» solo con appuntamento e data', () => {
  const ok1 = pipeFormHtml({ fase: 'appuntamento', data: '2026-01-05', ora: '10:00', note: 'x' });
  assert.ok(/data-pipe-mail/.test(ok1), 'pulsante mail presente');
  assert.ok(/data-pipe-ics/.test(ok1), 'export calendario ancora presente');
  assert.ok(!/data-pipe-mail/.test(pipeFormHtml({ fase: 'appuntamento' })), 'senza data niente mail');
  assert.ok(!/data-pipe-mail/.test(pipeFormHtml({ fase: 'visitato', data: '2026-01-05' })), 'solo in fase appuntamento');
});

ok('handler appuntamento: invia ora solo nella fase appuntamento e spedisce al supporter', () => {
  const src = fs.readFileSync(SRC, 'utf8');
  assert.ok(/fase === 'appuntamento'/.test(src) && /querySelector\('\[data-pipe-ora\]'\)/.test(src), 'l\'ora viene letta dal form nella fase appuntamento');
  assert.ok(src.includes("'francescobrunopianoro@gmail.com'"), 'destinatario supporter fisso');
  assert.ok(src.includes("'dalpozzo.business@gmail.com'"), 'mittente informativo nel corpo mail');
  assert.ok(/`mailto:\$\{[^}]+\}/.test(src), 'invio via mailto lato client (nessun invio automatico dal server)');
  assert.ok(!/sendEmail|sendMail|resend|mailgun/i.test(src), 'nessun provider email lato server');
});

ok('handler di salvataggio: legge data e note dal form (nessun azzeramento)', () => {
  const src = fs.readFileSync(SRC, 'utf8');
  assert.ok(/data:\s*box\.querySelector\('\[data-pipe-data\]'\)\?\.value \|\| oggiIso\(\)/.test(src), 'la data salvata viene dal campo');
  assert.ok(/note:\s*String\(box\.querySelector\('\[data-pipe-note\]'\)\?\.value \|\| ''\)/.test(src), 'la nota salvata viene dal textarea');
});

ok('sorgente completo: sintassi JavaScript valida senza sito generato', () => {
  assert.doesNotThrow(() => new vm.Script(fs.readFileSync(SRC, 'utf8')));
});

console.log(`\n${n} test OK`);
