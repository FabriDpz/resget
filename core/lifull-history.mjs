// Recupero del testo storico per le card cieche Lifull (mitula/trovit).
// Il gruppo Lifull pubblica lo stesso immobile su entrambi i portali con id
// a 19 cifre = 12 di chiave immobile + 7 di listing. La card trovit porta il
// testo dell'inserzionista, la mitula solo boilerplate (~150 char). Quando il
// gemello informato sparisce dal feed, la card cieca resta orfana e i filtri
// sul testo non hanno materia (Roveri "Róveri" = in realtà Castel San Pietro;
// Musiano = "MONOLOCALE LOCATO… 2030"). Questo modulo cerca il gemello nei
// run storici e restituisce il testo più lungo COERENTE coi dati fisici.
//
// Gate OBBLIGATORIO e STRETTO (prezzo ±5%, mq ±2): l'id trovit può essere
// riassegnato a un altro immobile dopo settimane (Roveri 08/12 23:52 →
// "Mameli" 139k/64mq passa il gate largo ±20% ma è un altro annuncio).
// Il testo recuperato è marcato descrizioneDaOrigine + fonteGemelloStorico
// così il sito e i filtri sanno da dove viene.

import fs from 'node:fs';
import path from 'node:path';

const LIFULL = new Set(['mitula', 'trovit']);
const idNum = (id) => String(id || '').match(/(\d{10,})$/)?.[1] || '';

function physicalGate(a, b) {
  const prezzoOk = a.prezzo != null && b.prezzo != null && a.prezzo > 0 && b.prezzo > 0
    && Math.abs(a.prezzo - b.prezzo) / Math.max(a.prezzo, b.prezzo) <= 0.05;
  const mqOk = a.superficieMq != null && b.superficieMq != null
    && Math.abs(a.superficieMq - b.superficieMq) <= 2;
  return prezzoOk && mqOk;
}

// Indice prefisso→annunci storici dai run di mitula/trovit. Lettura una sola
// volta per build; i file illeggibili si saltano (fail-open: nessun recupero).
export function buildLifullHistoryIndex(rootDir, { log = () => {} } = {}) {
  const byPrefix = new Map();
  let files = 0;
  for (const dir of LIFULL) {
    const out = path.join(rootDir, dir, 'output');
    if (!fs.existsSync(out)) continue;
    for (const f of fs.readdirSync(out).filter((x) => /^annunci-.*\.json$/i.test(x))) {
      let ads;
      try { ads = JSON.parse(fs.readFileSync(path.join(out, f), 'utf8')); } catch { continue; }
      if (!Array.isArray(ads)) continue;
      files++;
      for (const a of ads) {
        const id = idNum(a.id);
        if (id.length < 12) continue;
        const p = id.slice(0, 12);
        if (!byPrefix.has(p)) byPrefix.set(p, []);
        byPrefix.get(p).push({ ...a, portale: dir, run: f });
      }
    }
  }
  log(`[lifull-history] ${byPrefix.size} prefissi da ${files} run storici`);
  return byPrefix;
}

// Superficie dichiarata NEL TESTO ("15 m²", "50 mq", "di circa 81 metri
// quadri"): serve a scartare i gemelli storici CONTAMINATI. Il feed trovit a
// volte copia la card di un altro annuncio nei campi di questo (run 08/12
// 23:24: il trovit 726…753833 "Santo Stefano 50 m²" portava il testo del
// Fossato "15 m² Saragozza-Porto"). Il gate fisico sui CAMPI non lo vede
// (i campi erano coerenti), ma il testo tradisce la contaminazione.
function mqNelTesto(desc) {
  const m = String(desc || '').match(/(\d{1,4})\s*(?:m²|mq|m2|metri\s+quadr)/i);
  return m ? parseInt(m[1], 10) : null;
}

// Ritorna il gemello storico col testo più lungo che passa il gate fisico,
// oppure null. Solo cross-portale (trovit↔mitula): stesso portale = stesso
// annuncio, il carry-over del runner lo gestisce già per id.
export function findHistoricalTwin(ad, byPrefix) {
  if (!LIFULL.has(ad.portale)) return null;
  const id = idNum(ad.id);
  if (id.length < 12) return null;
  const cand = (byPrefix.get(id.slice(0, 12)) || [])
    .filter((x) => x.portale !== ad.portale && physicalGate(ad, x))
    .filter((x) => {
      // Coerenza testo↔campi: se il testo dichiara una superficie molto
      // diversa dai mq del gemello (>4), è una card contaminata da un altro
      // annuncio. Il testo non è affidabile per QUESTO immobile.
      const mt = mqNelTesto(x.descrizione);
      if (mt != null && x.superficieMq != null && Math.abs(mt - x.superficieMq) > 4) return false;
      // E se il testo dichiara mq molto diversi da quelli dell'annuncio
      // corrente, il gemello descrive un altro immobile (stesso prezzo/mq
      // nei campi ma testo di un'altra scheda).
      if (mt != null && ad.superficieMq != null && Math.abs(mt - ad.superficieMq) > 4) return false;
      return true;
    });
  let best = null;
  for (const g of cand) {
    if (!best || String(g.descrizione || '').length > String(best.descrizione || '').length) best = g;
  }
  return best;
}

// Applica il recupero: se la card è cieca (testo corto, non già d'origine) e
// il gemello storico ha più testo, lo usa come descrizione. Ritorna true se
// ha recuperato. La fonte è tracciata per il sito (fonteGemelloStorico).
export function recoverHistoricalText(ad, byPrefix, { maxBlindLen = 400 } = {}) {
  if (ad.descrizioneDaOrigine) return false;
  if (String(ad.descrizione || '').length >= maxBlindLen) return false;
  const twin = findHistoricalTwin(ad, byPrefix);
  if (!twin) return false;
  const twinLen = String(twin.descrizione || '').length;
  if (twinLen <= String(ad.descrizione || '').length) return false;
  ad.descrizione = twin.descrizione;
  ad.descrizioneDaOrigine = true;
  ad.fonteGemelloStorico = { portale: twin.portale, id: twin.id, run: twin.run };
  return true;
}