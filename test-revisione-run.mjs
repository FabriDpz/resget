// Test del ponte run → coda di revisione (D56): raccolta dei candidati dalle
// DUE fonti reali (annunci esclusi + scarti tecnici del runner), costruzione
// della chiave `portale:id` con l'id della directory, e campionamento a due
// passate (incerte prima, certe a riempimento). Tutto locale: filesystem in una
// cartella temporanea e `campiona` iniettato, nessuna rete/D1.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ECCEZIONI_ID,
  idPortaleDaDir,
  ultimoFile,
  esclusoOvunque,
  primoMotivo,
  candidatoDaAnnuncio,
  candidatoDaScarto,
  candidatiRevisioneRun,
  campionamentoRun,
} from './core/revisione-run.mjs';

let passed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    console.error(`  FAIL ${name}\n       ${err.message}`);
    process.exitCode = 1;
  }
};
const eq = (a, b, msg = '') => {
  if (a !== b) throw new Error(`${msg} atteso ${JSON.stringify(b)}, ottenuto ${JSON.stringify(a)}`);
};
const deepEq = (a, b, msg = '') => {
  const sa = JSON.stringify(a); const sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${msg} atteso ${sb}, ottenuto ${sa}`);
};
const ok = (v, msg) => { if (!v) throw new Error(msg); };

// Costruisce un finto albero di progetto: <root>/<portale>/output/annunci-*.json
function albero(root, portali) {
  for (const [dir, files] of Object.entries(portali)) {
    const out = path.join(root, dir, 'output');
    fs.mkdirSync(out, { recursive: true });
    for (const [nome, dati] of Object.entries(files)) {
      fs.writeFileSync(path.join(out, nome), JSON.stringify(dati));
    }
  }
}
const ad = (over = {}) => ({
  id: 'x1', url: 'https://p.it/a/x1', titolo: 'Trilocale', prezzo: 150000,
  scrapedAt: '2026-12-11T05:49:26.964Z',
  esito: 'Escluso', esitoSma: 'Escluso', esitoMic: 'Escluso',
  motivazione: 'Bilocale non convertibile in trilocale', ...over,
});

await test('idPortaleDaDir: eccezione immobiliare.it e default', () => {
  eq(idPortaleDaDir('immobiliare.it'), 'immobiliare');
  eq(idPortaleDaDir('idealista'), 'idealista');
  eq(idPortaleDaDir('flatsearch'), 'flatsearch');
  eq(idPortaleDaDir(''), '');
  eq(ECCEZIONI_ID['immobiliare.it'], 'immobiliare');
});

await test('esclusoOvunque: tutti esclusi, MIC mancante, non escluso', () => {
  ok(esclusoOvunque(ad()), 'tutti esclusi');
  ok(esclusoOvunque(ad({ esitoMic: undefined })), 'MIC mancante → escluso sui due restanti');
  ok(esclusoOvunque(ad({ esitoMic: null })), 'MIC null → escluso');
  ok(!esclusoOvunque(ad({ esitoSma: 'Selezionato' })), 'SMA selezionato → non escluso');
  ok(!esclusoOvunque(ad({ esitoMic: 'Selezionato' })), 'MIC selezionato → non escluso');
  ok(!esclusoOvunque(ad({ esito: 'Selezionato' })), 'BIG selezionato → non escluso');
  ok(!esclusoOvunque({}), 'senza esito → non candidato (fail-closed)');
  ok(!esclusoOvunque(null), 'null → non candidato');
});

await test('primoMotivo: prende la prima motivazione leggibile, tronca a 200', () => {
  eq(primoMotivo(ad()), 'Bilocale non convertibile in trilocale');
  eq(primoMotivo(ad({ motivazione: '', motivazioneSma: 'Asta giudiziaria' })), 'Asta giudiziaria');
  eq(primoMotivo(ad({ motivazione: '  ', motivazioneSma: '', motivazioneMic: 'Prezzo > 500' })), 'Prezzo > 500');
  eq(primoMotivo(ad({ motivazione: '', motivazioneSma: '', motivazioneMic: '' })), '');
  eq(primoMotivo(ad({ motivazione: 'x'.repeat(300) })).length, 200);
});

await test('candidatoDaAnnuncio: chiave da directory, campi, esclusione se non escluso', () => {
  const c = candidatoDaAnnuncio(ad(), 'immobiliare.it', { certo: false, data: '2026-12-11' });
  eq(c.chiave, 'immobiliare:x1');
  eq(c.motivo, 'Bilocale non convertibile in trilocale');
  eq(c.prezzo, 150000);
  eq(c.data, '2026-12-11');
  eq(c.certo, false);
  eq(c.categoria, '');
  eq(candidatoDaAnnuncio(ad({ esitoSma: 'Selezionato' }), 'idealista'), null, 'non escluso → null');
  eq(candidatoDaAnnuncio(ad({ id: '' }), 'idealista'), null, 'senza id → chiave vuota → null');
  // data di ripiego da scrapedAt
  eq(candidatoDaAnnuncio(ad(), 'idealista').data, '2026-12-11');
});

await test('candidatoDaScarto: chiave, categoria dati, mai certo', () => {
  const s = { id: 'fed-1', url: 'https://f.it/p/fed-1', motivo: 'senza testo leggibile / non pertinente', scartatoAt: '2026-12-11T05:45:28.541Z' };
  const c = candidatoDaScarto(s, 'flatsearch', { data: '2026-12-11' });
  eq(c.chiave, 'flatsearch:fed-1');
  eq(c.categoria, 'dati');
  eq(c.certo, false);
  eq(c.fonte, 'tecnico');
  eq(c.data, '2026-12-11');
  eq(candidatoDaScarto({ id: '' }, 'flatsearch'), null, 'senza id → null');
});

await test('ultimoFile: sceglie per mtime, non per nome', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rev-'));
  const out = path.join(root, 'p', 'output');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'annunci-2026-12-11-05-42.json'), '[]');
  // mtime più recente su nome "precedente"
  const nuovo = path.join(out, 'annunci-2026-12-11-04-00.json');
  fs.writeFileSync(nuovo, '[]');
  const t = Date.now();
  fs.utimesSync(path.join(out, 'annunci-2026-12-11-05-42.json'), new Date(t - 100000), new Date(t - 100000));
  fs.utimesSync(nuovo, new Date(t), new Date(t));
  eq(ultimoFile(out, /^annunci-.*\.json$/), nuovo, 'deve prendere il più recente per mtime');
  eq(ultimoFile(path.join(root, 'inesistente'), /^annunci-.*\.json$/), null);
  fs.rmSync(root, { recursive: true, force: true });
});

await test('ultimoFile con profilo: solo i file del profilo, legacy per i profili di base', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rev-'));
  const out = path.join(root, 'p', 'output');
  fs.mkdirSync(out, { recursive: true });
  const legacy = path.join(out, 'annunci-2026-12-10-08-00.json');
  const mic = path.join(out, 'annunci-2026-12-11-08-00-mic.json');
  const custom = path.join(out, 'annunci-2026-12-12-08-00-custom-1.json');
  for (const p of [legacy, mic, custom]) fs.writeFileSync(p, '[]');
  const t = Date.now();
  fs.utimesSync(legacy, new Date(t - 3000), new Date(t - 3000));
  fs.utimesSync(mic, new Date(t - 2000), new Date(t - 2000));
  fs.utimesSync(custom, new Date(t - 1000), new Date(t - 1000));
  const RE = /^annunci-.*\.json$/;
  eq(ultimoFile(out, RE, 'mic'), mic, 'il profilo ignora i file di altri profili');
  eq(ultimoFile(out, RE, 'big'), legacy, 'profilo di base senza file propri → legacy');
  eq(ultimoFile(out, RE, 'custom-1'), custom, 'profilo custom legge solo il proprio');
  eq(ultimoFile(out, RE, 'altro'), null, 'profilo custom senza file → nessun legacy');
  fs.rmSync(root, { recursive: true, force: true });
});

await test('candidatiRevisioneRun: due fonti, dedup per chiave, salta i bloccati', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rev-'));
  albero(root, {
    'immobiliare.it': {
      'annunci-2026-12-11-05-42.json': [
        ad({ id: 'a1', motivazione: 'incerta uno' }),
        ad({ id: 'a2', motivazione: 'incerta due' }),
      ],
      'scarti-2026-12-11-05-42.json': [{ id: 's1', url: 'u', motivo: 'senza testo leggibile / non pertinente', scartatoAt: '2026-12-11T05:45:28Z' }],
    },
    idealista: {
      // a1 in comune con immobiliare.it → stesso id ma portale diverso = chiavi diverse
      'annunci-2026-12-11-05-42.json': [ad({ id: 'a1', esitoSma: 'Selezionato' })], // NON escluso → scartato
    },
    wikicasa: { 'annunci-2026-12-11-05-42.json': [ad({ id: 'w1' })] },
  });
  const { candidati, conteggi } = candidatiRevisioneRun({
    root,
    portali: [
      { portal: 'immobiliare.it' },
      { portal: 'idealista' },
      { portal: 'wikicasa', blocked: true }, // bloccato → saltato
    ],
    stamp: '2026-12-11-05-42',
  });
  eq(conteggi.portali, 2, 'wikicasa bloccato non conta');
  eq(conteggi.annunci, 3, '2 immobiliare + 1 idealista');
  eq(conteggi.esclusi, 2, 'solo i 2 esclusi di immobiliare');
  eq(conteggi.tecnici, 1, 'uno scarto tecnico');
  const chiavi = candidati.map((c) => c.chiave).sort();
  deepEq(chiavi, ['immobiliare:a1', 'immobiliare:a2', 'immobiliare:s1'], 'chiavi attese (wikicasa escluso)');
  ok(!candidati.some((c) => c.chiave.startsWith('idealista')), 'idealista: nessun escluso');
  fs.rmSync(root, { recursive: true, force: true });
});

await test('candidatiRevisioneRun: dedup annuncio/scarto con stessa chiave', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rev-'));
  albero(root, {
    flatsearch: {
      'annunci-2026-12-11-05-42.json': [ad({ id: 'k1' })],
      'scarti-2026-12-11-05-42.json': [{ id: 'k1', motivo: 'superficie 15 m² < 20', scartatoAt: '2026-12-11T05:45:28Z' }],
    },
  });
  const { candidati } = candidatiRevisioneRun({ root, portali: [{ portal: 'flatsearch' }], stamp: '2026-12-11-05-42' });
  eq(candidati.length, 1, 'stessa chiave → una sola voce');
  eq(candidati[0].chiave, 'flatsearch:k1');
  eq(candidati[0].fonte, undefined, 'vince l’annuncio (fonte assente)');
  fs.rmSync(root, { recursive: true, force: true });
});

await test('candidatiRevisioneRun: certo/incerto dal flag uscitaCerta iniettato', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rev-'));
  albero(root, { idealista: { 'annunci-2026-12-11-05-42.json': [ad({ id: 'c1' }), ad({ id: 'c2' })] } });
  const uscitaCerta = (a) => ({ certa: a.id === 'c1', motivi: [] });
  const { candidati, conteggi } = candidatiRevisioneRun({
    root, portali: [{ portal: 'idealista' }], stamp: '2026-12-11-05-42', uscitaCerta,
  });
  eq(conteggi.certi, 1); eq(conteggi.incerti, 1);
  eq(candidati.find((c) => c.chiave === 'idealista:c1').certo, true);
  eq(candidati.find((c) => c.chiave === 'idealista:c2').certo, false);
  fs.rmSync(root, { recursive: true, force: true });
});

await test('campionamentoRun: incerte prima, certe a riempimento, no doppia chiamata se pieno', async () => {
  const chiamate = [];
  const fakeCampiona = async (db, { scarti, n }) => {
    chiamate.push({ quante: scarti.length, n });
    return { richieste: n, disponibili: scarti.length, inserite: Math.min(n, scarti.length), chiavi: scarti.slice(0, n).map((s) => s.chiave), saltate: 0, stamp: 's' };
  };
  const cand = [
    { chiave: 'p:i1', certo: false }, { chiave: 'p:i2', certo: false },
    { chiave: 'p:c1', certo: true }, { chiave: 'p:c2', certo: true },
  ];
  // n=2, incerte=2 → riempie con le incerte, nessuna seconda passata
  const r1 = await campionamentoRun(null, { candidati: cand, n: 2, campiona: fakeCampiona });
  eq(chiamate.length, 1, 'una sola passata quando il campione è pieno');
  eq(r1.inserite, 2);
  eq(r1.riempimento, null);
  eq(r1.prioritarie.candidate, 2);

  chiamate.length = 0;
  // n=4, incerte=2 → seconda passata con le 2 certe (avanzo 2)
  const r2 = await campionamentoRun(null, { candidati: cand, n: 4, campiona: fakeCampiona });
  eq(chiamate.length, 2, 'due passate: incerte poi certe');
  eq(r2.inserite, 4);
  eq(r2.prioritarie.candidate, 2);
  eq(r2.riempimento.candidate, 2);
  eq(r2.riempimento.inserite, 2);
  eq(r2.chiavi.length, 4);

  chiamate.length = 0;
  // nessuna incerta → va diretto alle certe
  const r3 = await campionamentoRun(null, { candidati: cand.filter((c) => c.certo), n: 3, campiona: fakeCampiona });
  eq(r3.inserite, 2);
  eq(chiamate.length, 1);
});

await test('campionamentoRun: nessuna doppia chiamata se avanzo 0 o nessuna certa', async () => {
  let n = 0;
  const fakeCampiona = async () => { n++; return { richieste: 1, disponibili: 5, inserite: 1, chiavi: ['p:x'], saltate: 0, stamp: 's' }; };
  const r = await campionamentoRun(null, { candidati: [{ chiave: 'p:i', certo: false }], n: 1, campiona: fakeCampiona });
  eq(n, 1, 'campione pieno → nessuna seconda passata');
  eq(r.riempimento, null);
});

console.log(`\n${passed} test revisione-run passati.`);
if (process.exitCode) console.log('QUALCHE TEST È FALLITO.');
