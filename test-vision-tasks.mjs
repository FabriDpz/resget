// Test offline dei task vision estesi e dell'applicazione fail-closed.
//   node test-vision-tasks.mjs
import assert from 'node:assert/strict';
import { VISION_TASKS } from './core/vision-tasks.mjs';
import { applyVisionRegistry } from './core/vision-apply.mjs';

let ok = 0;
const check = (name, fn) => { fn(); ok++; console.log(`  OK   ${name}`); };
const byId = (id) => VISION_TASKS.find((t) => t.id === id);
const taskIds = ['rendering', 'stato', 'camere', 'dotazioni', 'qualita', 'pdf-brochure'];

const baseAd = () => ({
  id: '1', portale: 'test', titolo: 'Trilocale', comune: 'Bologna',
  stato: '', camere: null, camerePlanimetria: null, camereAI: null,
  balcone: '', terrazzo: '', cantina: '', cucina: '', prezzo: null,
  foto: 'https://x/f0.jpg', fotoLista: ['https://x/f1.jpg', 'https://x/f2.jpg', 'https://x/f3.jpg'],
  planimetrie: [], planimetriaUrl: '',
});
// Entry registro: esito + confidence replicata (come la produce l'orchestrator).
const ent = (esito) => ({ esito, confidence: esito.confidence, evidenza: esito.evidenza, model: 'qwen3.5:4b' });
const reg = (ad, tasks) => ({ [`${ad.portale}:${ad.id}`]: tasks });

console.log('— (a) validate: JSON validi accettati, tipi/enum sbagliati rifiutati —');
const validi = {
  rendering: { rendering: true, confidence: 0.9, evidenza: 'luce uniforme, arredi virtuali' },
  stato: { stato: 'datato', confidence: 0.8, evidenza: 'cucina anni 70' },
  camere: { camere: 2, fonte: 'planimetria', confidence: 0.85, evidenza: 'due camere etichettate' },
  dotazioni: { balcone: true, terrazzo: null, cantina: false, boxAuto: null, cucinaAbitabile: true, doppiVetri: null, confidence: 0.75, evidenza: 'balcone visibile' },
  qualita: { nFoto: 'poche', soloEsterni: false, fotoBuie: true, confidence: 0.8, evidenza: 'due foto scure' },
  'pdf-brochure': { prezzo: 189000, mq: 85, locali: 3, camere: 2, piano: 'secondo', indirizzo: 'via Mazzini 1', confidence: 0.9, evidenza: 'dati in tabella' },
};
const invalidi = {
  rendering: [{ rendering: 'true', confidence: 0.9, evidenza: 'x' }, { rendering: true, confidence: 1.5, evidenza: 'x' }],
  stato: [{ stato: 'ottimo', confidence: 0.8, evidenza: 'x' }, { stato: 'DATATO', confidence: 0.8, evidenza: 'x' }, { stato: 3, confidence: 0.8, evidenza: 'x' }],
  camere: [{ camere: 2.5, fonte: 'foto', confidence: 0.8, evidenza: 'x' }, { camere: 11, fonte: 'foto', confidence: 0.8, evidenza: 'x' }, { camere: 2, fonte: 'testo', confidence: 0.8, evidenza: 'x' }, { camere: '2', fonte: 'foto', confidence: 0.8, evidenza: 'x' }],
  dotazioni: [{ balcone: 'sì', terrazzo: null, cantina: null, boxAuto: null, cucinaAbitabile: null, doppiVetri: null, confidence: 0.8, evidenza: 'x' }, { balcone: 1, terrazzo: null, cantina: null, boxAuto: null, cucinaAbitabile: null, doppiVetri: null, confidence: 0.8, evidenza: 'x' }],
  qualita: [{ nFoto: 'tante', soloEsterni: null, fotoBuie: null, confidence: 0.8, evidenza: 'x' }, { nFoto: null, soloEsterni: 'no', fotoBuie: null, confidence: 0.8, evidenza: 'x' }],
  'pdf-brochure': [{ prezzo: '189000', mq: null, locali: null, camere: null, piano: null, indirizzo: null, confidence: 0.9, evidenza: 'x' }, { prezzo: null, mq: null, locali: null, camere: null, piano: 3, indirizzo: null, confidence: 0.9, evidenza: 'x' }],
};
check('tutti i 6 task presenti con API completa', () => {
  assert.deepEqual(VISION_TASKS.map((t) => t.id).sort(), [...taskIds].sort());
  for (const t of VISION_TASKS) {
    assert.equal(typeof t.system, 'string');
    assert.equal(typeof t.userText(baseAd()), 'string');
    assert.ok(t.maxImages >= 1);
    assert.equal(typeof t.selectMedia, 'function');
    assert.equal(typeof t.validate, 'function');
    assert.equal(typeof t.applyHint, 'string');
  }
});
for (const id of taskIds) {
  const t = byId(id);
  check(`validate ${id}: valido ok`, () => assert.equal(t.validate(validi[id]), true));
  check(`validate ${id}: null integrali ok`, () => {
    const nullo = {};
    for (const k of Object.keys(validi[id])) nullo[k] = k === 'confidence' ? 0.1 : k === 'evidenza' ? 'non valutabile' : null;
    assert.equal(t.validate(nullo), true);
  });
  for (const [i, bad] of invalidi[id].entries()) {
    check(`validate ${id}: invalido #${i + 1} rifiutato`, () => assert.equal(t.validate(bad), false));
  }
  check(`validate ${id}: confidence/evidenza mancanti rifiutati`, () => {
    assert.equal(t.validate({ ...validi[id], confidence: null }), false);
    assert.equal(t.validate({ ...validi[id], evidenza: undefined }), false);
    assert.equal(t.validate(null), false);
  });
}

console.log('— selectMedia: foto vs planimetrie —');
check('rendering/stato/dotazioni/qualita: solo foto, no planimetrie', () => {
  const ad = { ...baseAd(), planimetrie: [{ url: 'https://x/p1.jpg', caption: 'Planimetria' }] };
  for (const id of ['rendering', 'stato', 'dotazioni', 'qualita']) {
    const sel = byId(id).selectMedia(ad);
    assert.ok(sel.length > 0 && sel.length <= byId(id).maxImages);
    assert.ok(sel.every((u) => !u.includes('p1')));
  }
});
check('rendering max 3 foto', () => {
  const ad = { ...baseAd(), fotoLista: ['https://x/1.jpg', 'https://x/2.jpg', 'https://x/3.jpg', 'https://x/4.jpg'] };
  assert.equal(byId('rendering').selectMedia(ad).length, 3);
});
check('camere: planimetrie preferite (max 2), fallback foto', () => {
  const ad = { ...baseAd(), planimetrie: [{ url: 'https://x/p1.jpg', caption: '' }, { url: 'https://x/p2.jpg', caption: '' }, { url: 'https://x/p3.jpg', caption: '' }] };
  assert.deepEqual(byId('camere').selectMedia(ad), ['https://x/p1.jpg', 'https://x/p2.jpg']);
  const sel = byId('camere').selectMedia(baseAd());
  assert.ok(sel.length >= 1 && sel.every((u) => /f\d/.test(u)));
});
check('pdf-brochure: selectMedia vuoto', () => assert.deepEqual(byId('pdf-brochure').selectMedia(baseAd()), []));

console.log('— (b) stato: vuoto riempito, divergenza tracciata —');
check('stato vuoto + conf 0.85 → ad.stato + fonteStato', () => {
  const ad = baseAd();
  const r = applyVisionRegistry(ad, reg(ad, { stato: ent({ stato: 'datato', confidence: 0.85, evidenza: 'finiture anni 70' }) }));
  assert.equal(ad.stato, 'Datato');
  assert.equal(ad.fonteStato, 'vision foto (conf 0.85)');
  assert.deepEqual(ad.statoVision, { stato: 'datato', confidence: 0.85, evidenza: 'finiture anni 70' });
  assert.ok(r.applicati.includes('stato'));
});
check('stato esistente divergente → discrepanza, originale intatto', () => {
  const ad = { ...baseAd(), stato: 'Ottimo / Ristrutturato' };
  applyVisionRegistry(ad, reg(ad, { stato: ent({ stato: 'da ristrutturare', confidence: 0.9, evidenza: 'muri segnati' }) }));
  assert.equal(ad.stato, 'Ottimo / Ristrutturato');
  assert.equal(ad.statoVision.discrepanza, true);
  assert.equal(ad.fonteStato, undefined);
});
check('stato esistente concorde (ristrutturato vs Ottimo/Ristrutturato) → nessuna discrepanza', () => {
  const ad = { ...baseAd(), stato: 'Ottimo / Ristrutturato' };
  applyVisionRegistry(ad, reg(ad, { stato: ent({ stato: 'ristrutturato', confidence: 0.9, evidenza: 'finiture recenti' }) }));
  assert.equal(ad.statoVision.discrepanza, undefined);
});

console.log('— (c) cancello rendering —');
check('rendering true conf alta → stato/camere/dotazioni bloccati, qualita ok', () => {
  const ad = baseAd();
  const r = applyVisionRegistry(ad, reg(ad, {
    rendering: ent({ rendering: true, confidence: 0.9, evidenza: 'arredi virtuali, luce perfetta' }),
    stato: ent({ stato: 'nuovo', confidence: 0.95, evidenza: 'rendering' }),
    camere: ent({ camere: 3, fonte: 'foto', confidence: 0.9, evidenza: 'rendering' }),
    dotazioni: ent({ balcone: true, terrazzo: null, cantina: null, boxAuto: null, cucinaAbitabile: null, doppiVetri: null, confidence: 0.9, evidenza: 'rendering' }),
    qualita: ent({ nFoto: 'poche', soloEsterni: false, fotoBuie: false, confidence: 0.8, evidenza: 'due immagini' }),
  }));
  assert.equal(r.gateRendering, true);
  assert.equal(ad.visionSospetto, true);
  assert.deepEqual(ad.visionRendering, { rendering: true, confidence: 0.9, evidenza: 'arredi virtuali, luce perfetta' });
  assert.equal(ad.stato, '');
  assert.equal(ad.statoVision, undefined);
  assert.equal(ad.camereVision, undefined);
  assert.equal(ad.dotazioniVision, undefined);
  assert.equal(ad.balcone, '');
  assert.ok(ad.visionQualita);
  assert.deepEqual(r.applicati.sort(), ['qualita', 'rendering']);
});
check('rendering false → nessun gate', () => {
  const ad = baseAd();
  const r = applyVisionRegistry(ad, reg(ad, {
    rendering: ent({ rendering: false, confidence: 0.9, evidenza: 'foto reali con imperfezioni' }),
    stato: ent({ stato: 'buono', confidence: 0.75, evidenza: 'ordinario' }),
  }));
  assert.equal(r.gateRendering, false);
  assert.equal(ad.visionSospetto, undefined);
  assert.ok(ad.statoVision);
});

console.log('— (d) camere —');
check('planimetria conf 0.85 → camerePlanimetria + notaPlanimetria', () => {
  const ad = baseAd();
  applyVisionRegistry(ad, reg(ad, { camere: ent({ camere: 2, fonte: 'planimetria', confidence: 0.85, evidenza: 'due camere in pianta' }) }));
  assert.equal(ad.camerePlanimetria, 2);
  assert.equal(ad.notaPlanimetria, 'Vision AI (planimetria, conf 0.85): due camere in pianta');
  assert.equal(ad.camereVision.camere, 2);
});
check('da foto conf alta → solo camereVision, MAI camerePlanimetria', () => {
  const ad = baseAd();
  applyVisionRegistry(ad, reg(ad, { camere: ent({ camere: 3, fonte: 'foto', confidence: 0.9, evidenza: 'tre letti' }) }));
  assert.equal(ad.camerePlanimetria, null);
  assert.equal(ad.camereVision.camere, 3);
});
check('camere già presenti → non toccate, discordanza in camerePlanimetriaVision', () => {
  const ad = { ...baseAd(), camere: 1 };
  applyVisionRegistry(ad, reg(ad, { camere: ent({ camere: 3, fonte: 'planimetria', confidence: 0.9, evidenza: 'tre camere' }) }));
  assert.equal(ad.camere, 1);
  assert.equal(ad.camerePlanimetria, null);
  assert.equal(ad.camereVision.camere, 3); // evidenza additiva comunque registrata
  // 11/12 (idealista 37536422): planimetria conf ≥0.8 che contraddice il
  // portale → campo dedicato per la DA VERIFICARE in applyFilters.
  assert.deepEqual(
    { camere: ad.camerePlanimetriaVision.camere, conf: ad.camerePlanimetriaVision.confidence },
    { camere: 3, conf: 0.9 },
  );
  const ad2 = { ...baseAd(), camereAI: 2 };
  applyVisionRegistry(ad2, reg(ad2, { camere: ent({ camere: 3, fonte: 'planimetria', confidence: 0.9, evidenza: 'x' }) }));
  assert.equal(ad2.camerePlanimetria, null);
  assert.equal(ad2.camerePlanimetriaVision, undefined); // camere portale assente: niente discordanza
});
check('planimetria concorde col portale → nessuna camerePlanimetriaVision', () => {
  const ad = { ...baseAd(), camere: 2 };
  applyVisionRegistry(ad, reg(ad, { camere: ent({ camere: 2, fonte: 'planimetria', confidence: 0.9, evidenza: 'due camere' }) }));
  assert.equal(ad.camerePlanimetriaVision, undefined);
  assert.equal(ad.camere, 2);
});
check('discordanza da sole foto → MAI camerePlanimetriaVision', () => {
  const ad = { ...baseAd(), camere: 2 };
  applyVisionRegistry(ad, reg(ad, { camere: ent({ camere: 1, fonte: 'foto', confidence: 0.9, evidenza: 'una camera visibile' }) }));
  assert.equal(ad.camerePlanimetriaVision, undefined);
});

console.log('— (e) dotazioni —');
check('campo vuoto riempito Sì/No, tracciato; boxAuto solo in vision', () => {
  const ad = baseAd();
  applyVisionRegistry(ad, reg(ad, { dotazioni: ent({ balcone: true, terrazzo: false, cantina: null, boxAuto: true, cucinaAbitabile: null, doppiVetri: null, confidence: 0.75, evidenza: 'balcone in foto 2' }) }));
  assert.equal(ad.balcone, 'Sì');
  assert.equal(ad.terrazzo, 'No');
  assert.equal(ad.cantina, '');
  assert.deepEqual(ad.dotazioniVision.campi.sort(), ['balcone', 'terrazzo']);
  assert.equal(ad.dotazioniVision.valori.boxAuto, true);
  assert.equal(ad.boxAuto, undefined);
});
check('campo esistente divergente conf >= 0.8 → discrepanza, portale intatto', () => {
  const ad = { ...baseAd(), balcone: 'No' };
  applyVisionRegistry(ad, reg(ad, { dotazioni: ent({ balcone: true, terrazzo: null, cantina: null, boxAuto: null, cucinaAbitabile: null, doppiVetri: null, confidence: 0.85, evidenza: 'balcone visibile' }) }));
  assert.equal(ad.balcone, 'No');
  assert.deepEqual(ad.dotazioniVision.discrepanze, [{ campo: 'balcone', portale: 'No', vision: true }]);
});
check('dotazioni conf 0.5 (sotto minConfidence 0.7) → nulla applicato', () => {
  const ad = baseAd();
  const r = applyVisionRegistry(ad, reg(ad, { dotazioni: ent({ balcone: true, terrazzo: null, cantina: null, boxAuto: null, cucinaAbitabile: null, doppiVetri: null, confidence: 0.5, evidenza: 'forse' }) }));
  assert.equal(ad.balcone, '');
  assert.equal(ad.dotazioniVision, undefined);
  assert.ok(!r.applicati.includes('dotazioni'));
});

console.log('— (f) minConfidence globale —');
check('tutto sotto minConfidence 0.9 → nessun effetto', () => {
  const ad = baseAd();
  const r = applyVisionRegistry(ad, reg(ad, {
    stato: ent({ stato: 'datato', confidence: 0.85, evidenza: 'x' }),
    camere: ent({ camere: 2, fonte: 'planimetria', confidence: 0.85, evidenza: 'x' }),
    qualita: ent({ nFoto: 'poche', soloEsterni: null, fotoBuie: null, confidence: 0.8, evidenza: 'x' }),
    'pdf-brochure': ent({ prezzo: 100000, mq: null, locali: null, camere: null, piano: null, indirizzo: null, confidence: 0.85, evidenza: 'x' }),
  }), { minConfidence: 0.9 });
  assert.deepEqual(r.applicati, []);
  assert.equal(r.gateRendering, false);
  assert.equal(ad.stato, '');
  assert.equal(ad.statoVision, undefined);
  assert.equal(ad.camerePlanimetria, null);
  assert.equal(ad.visionQualita, undefined);
  assert.equal(ad.visionPdf, undefined);
  assert.equal(ad.prezzoVision, undefined);
});
check('annuncio senza entry → nessun effetto', () => {
  const ad = baseAd();
  const r = applyVisionRegistry(ad, {});
  assert.deepEqual(r.applicati, []);
});

console.log('— (g) pdf-brochure —');
check('prezzo null + conf 0.9 → prezzoVision, ad.prezzo intatto (null)', () => {
  const ad = baseAd();
  applyVisionRegistry(ad, reg(ad, { 'pdf-brochure': ent({ prezzo: 189000, mq: 85, locali: null, camere: null, piano: 'secondo', indirizzo: null, confidence: 0.9, evidenza: 'tabella dati' }) }));
  assert.equal(ad.prezzoVision, 189000);
  assert.equal(ad.prezzo, null);
  assert.deepEqual(ad.visionPdf, { prezzo: 189000, mq: 85, piano: 'secondo', confidence: 0.9, evidenza: 'tabella dati' });
});
check('prezzo esistente → intatto, nessun prezzoVision', () => {
  const ad = { ...baseAd(), prezzo: 210000 };
  applyVisionRegistry(ad, reg(ad, { 'pdf-brochure': ent({ prezzo: 189000, mq: null, locali: null, camere: null, piano: null, indirizzo: null, confidence: 0.95, evidenza: 'x' }) }));
  assert.equal(ad.prezzo, 210000);
  assert.equal(ad.prezzoVision, undefined);
  assert.equal(ad.visionPdf.prezzo, 189000); // evidenza comunque registrata
});
check('prezzo null ma conf 0.75 (< 0.8) → nessun prezzoVision', () => {
  const ad = baseAd();
  applyVisionRegistry(ad, reg(ad, { 'pdf-brochure': ent({ prezzo: 189000, mq: null, locali: null, camere: null, piano: null, indirizzo: null, confidence: 0.75, evidenza: 'x' }) }));
  assert.equal(ad.prezzoVision, undefined);
  assert.ok(ad.visionPdf);
});

console.log(`\nTUTTI OK: ${ok} test passati.`);