// Test replay offline (incremento D): a parità di fatti e policy,
// 1) due replay identici producono esiti identici (determinismo);
// 2) il percorso raccolta (runner: stadio enrich/dettaglio) e il percorso
//    build (stadio build) concordano sugli esiti dei dati cached;
// 3) record legacy senza i campi nuovi (reasonCodes/valutazione) sono letti
//    senza errori e ricevono i campi nuovi senza falsi cambi di esito.
// Nessuna scrittura sui dati reali: si lavora su copie in memoria.
//   node test-replay.mjs
import fs from 'node:fs';
import path from 'node:path';
import { valuta } from './core/valutatore.mjs';
import { bedroomsFromText } from './core/schema.mjs';
import { correggiPrezzoDaTesto, marcaSottoPrezzo, marcaPrezzoSpesaDaTesto } from './core/text-rules.mjs';
import { detectAffitto } from './core/filters.mjs';
import { MIN_POI_RANK } from './core/poi-config.mjs';

let ok = 0, ko = 0;
const check = (name, cond, detail = '') => {
  if (cond) { ok++; console.log(`  OK   ${name}`); }
  else { ko++; console.log(`  FAIL ${name} ${detail}`); }
};

// Pipeline condivisa runner(REAPPLY)/build sui dati cached, senza registri
// AI/vision (assenti nel replay puro) e senza I/O.
function replayAd(a, stadio) {
  const dalTesto = bedroomsFromText(`${a.titolo || ''} ${a.descrizione || ''}`, null);
  if (dalTesto != null && a.camere !== dalTesto) a.camere = dalTesto;
  const isAffitto = Boolean(detectAffitto(a));
  correggiPrezzoDaTesto(a, { isAffitto });
  marcaPrezzoSpesaDaTesto(a, { isAffitto });
  marcaSottoPrezzo(a, { isAffitto });
  const v = valuta(a, { stadio, maxKm: 3, minPoi: MIN_POI_RANK });
  delete a.motivazioneFiltro;
  Object.assign(a, {
    esito: v.esiti.BIG.esito, motivazione: v.esiti.BIG.motivazione, reasonCodes: v.esiti.BIG.reasonCodes,
    esitoSma: v.esiti.SMA.esito, motivazioneSma: v.esiti.SMA.motivazione, reasonCodesSma: v.esiti.SMA.reasonCodes,
    esitoMic: v.esiti.MIC.esito, motivazioneMic: v.esiti.MIC.motivazione, reasonCodesMic: v.esiti.MIC.reasonCodes,
  });
  a.valutazione = { policyVersion: v.policyVersion, stadio: v.stadio, fattiRichiesti: v.fattiRichiesti };
  return a;
}
const esitiDi = (a) => JSON.stringify([a.esito, a.motivazione, a.esitoSma, a.motivazioneSma, a.esitoMic, a.motivazioneMic, a.reasonCodes, a.reasonCodesSma, a.reasonCodesMic]);

const portali = ['trovit', 'subito', 'idealista', 'mitula', 'trovacasa', 'immobiliare.it', 'flatsearch', 'wikicasa'];
let totAds = 0;
for (const dir of portali) {
  const out = path.join(dir, 'output');
  if (!fs.existsSync(out)) continue;
  const files = fs.readdirSync(out).filter((f) => /^annunci-.*\.json$/.test(f))
    .map((f) => ({ f, m: fs.statSync(path.join(out, f)).mtimeMs })).sort((a, b) => a.m - b.m);
  if (!files.length) continue;
  const raw = JSON.parse(fs.readFileSync(path.join(out, files[files.length - 1].f), 'utf8'));
  totAds += raw.length;

  // 1) determinismo: due replay indipendenti dalla STESSA fonte grezza.
  const r1 = raw.map((a) => replayAd(structuredClone(a), 'build'));
  const r2 = raw.map((a) => replayAd(structuredClone(a), 'build'));
  const stabili = r1.every((a, i) => esitiDi(a) === esitiDi(r2[i]));
  check(`${dir}: due replay identici → esiti identici (${raw.length} annunci)`, stabili);

  // 2) idempotenza: replay del replay non cambia nulla.
  const r3 = r1.map((a) => replayAd(structuredClone(a), 'build'));
  check(`${dir}: replay del replay invariato`, r1.every((a, i) => esitiDi(a) === esitiDi(r3[i])));

  // 3) percorso raccolta (stadio enrich se poi presente) vs build: esiti uguali,
  //    cambiano solo i fattiRichiesti (che descrivono lo stadio, non l'esito).
  const raccolta = raw.map((a) => replayAd(structuredClone(a), a.poi ? 'enrich' : 'dettaglio'));
  const concordi = raccolta.every((a, i) => esitiDi(a) === esitiDi(r1[i]));
  check(`${dir}: raccolta e build concordano sugli esiti`, concordi);

  // 4) legacy: record senza i campi nuovi.
  const legacy = raw.map((a) => {
    const c = structuredClone(a);
    delete c.reasonCodes; delete c.reasonCodesSma; delete c.reasonCodesMic; delete c.valutazione;
    return c;
  });
  const rl = legacy.map((a) => replayAd(a, 'build'));
  check(`${dir}: legacy senza campi nuovi → stessi esiti + campi nuovi presenti`,
    rl.every((a, i) => esitiDi(a) === esitiDi(r1[i]) && Array.isArray(a.reasonCodes) && a.valutazione?.policyVersion));
}
check(`campione reale non vuoto (${totAds} annunci)`, totAds > 100);

console.log(`\n${ok} OK, ${ko} FAIL`);
process.exit(ko === 0 ? 0 : 1);