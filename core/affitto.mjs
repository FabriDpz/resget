// ---------------------------------------------------------------------------
// Analisi OPPORTUNITÀ ACQUISTO DA AFFITTI — modulo puro, indipendente dal
// portale. Stile di flip.mjs, parametri in affitto-config.mjs.
// Più ampia di leadAffittoPrivato (filters.mjs): include anche le agenzie,
// nessun vincolo BIG/SMA. Tutti i punteggi sono STIME INDICATIVE.
// ---------------------------------------------------------------------------

import { AFFITTO_CONFIG } from './affitto-config.mjs';
import { detectAffitto } from './filters.mjs';

const CFG = AFFITTO_CONFIG;
const norm = (s) => String(s || '').trim().toLowerCase();

function median(values) {
  const s = values.filter((v) => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return null;
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : Math.round(((s[n / 2 - 1] + s[n / 2]) / 2) * 100) / 100;
}

// Zona normalizzata "comune / sottozona": usa la parte dopo "/" come sottozona
// e il comune dichiarato (o la parte prima di "/") come comune.
function zoneKeys(ad) {
  const z = String(ad.zona || '').trim();
  const i = z.lastIndexOf('/');
  const sotto = norm(i >= 0 ? z.slice(i + 1) : z);
  const comune = norm(ad.comune) || norm(i >= 0 ? z.slice(0, i) : '');
  return { zk: sotto && comune ? `${comune} / ${sotto}` : '', ck: comune };
}

function daysBetween(isoDate, now) {
  if (!isoDate) return null;
  const d = new Date(`${String(isoDate).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  return Math.max(0, Math.floor((now.getTime() - d.getTime()) / 86400000));
}

// ---------------------------------------------------------------------------
// Mediane canone €/m² per zona e per comune. Comparabili validi: superficie
// > 15 m² e canone > 100 € (scarta stanze/stanzette e prezzi spurii).
// Ritorna { zone: {chiave: {mediana, n}}, comune: {...}, conteggi }.
// ---------------------------------------------------------------------------
export function buildCanoneMedians(affitti) {
  const zone = {};
  const comune = {};
  const push = (obj, key, val) => {
    if (!key || val == null) return;
    (obj[key] = obj[key] || []).push(val);
  };
  let scartati = 0;
  let usati = 0;
  for (const ad of affitti || []) {
    const mq = ad.superficieMq;
    const canone = ad.prezzo;
    if (!(mq > CFG.benchmark.minSuperficieMqComparabile) || !(canone > CFG.benchmark.minCanoneComparabile)) {
      scartati++;
      continue;
    }
    const { zk, ck } = zoneKeys(ad);
    const cmq = canone / mq;
    push(zone, zk, cmq);
    push(comune, ck, cmq);
    usati++;
  }
  const toStats = (obj) => {
    const out = {};
    for (const [k, vals] of Object.entries(obj)) out[k] = { mediana: median(vals), n: vals.length };
    return out;
  };
  return {
    zone: toStats(zone),
    comune: toStats(comune),
    conteggi: { usati, scartati, zone: Object.keys(zone).length, comuni: Object.keys(comune).length },
  };
}

// ---------------------------------------------------------------------------
// Analisi del singolo affitto. osservazioni = {giorniOsservati, ribassiOsservati}
// dal ledger (stesso contratto cross-run di flip.mjs: i dati OSSERVATI
// prevalgono su quelli dichiarati dal portale).
// vision = {datato, confidence, evidenza}: punti SOLO se datato === true e
// confidence ≥ soglia (fail-closed; sotto soglia la foto è "da verificare").
// ---------------------------------------------------------------------------
export function analyzeAffittoOpportunity(ad, { medians, osservazioni = null, vision = null, now = new Date() } = {}) {
  const segnali = [];
  const text = `${ad.titolo || ''} ${ad.descrizione || ''}`;

  // Keyword "datato/da ristrutturare" (max 25).
  const kwRistr = [];
  for (const k of CFG.keywordRistrutturare) {
    const m = new RegExp(k, 'i').exec(text);
    if (m) kwRistr.push(m[0].trim());
  }
  if (kwRistr.length) {
    const punti = Math.min(CFG.pesi.keywordRistrutturareMax, kwRistr.length * CFG.pesi.keywordRistrutturareSingola);
    segnali.push({ tipo: 'keyword', punti, evidenza: `Testo datato/da ristrutturare: "${kwRistr.join('", "')}"` });
  }

  // Stato dalle foto (vision-registro.json, gate rendering già applicato a
  // monte da applyVisionRegistry): stesso peso delle keyword, non si somma
  // due volte se il testo dice la stessa cosa — vince il punteggio maggiore.
  const sv = ad.statoVision;
  if (sv && /datato|da ristrutturare/i.test(sv.stato || '') && !ad.visionSospetto) {
    const conf = typeof sv.confidence === 'number' ? sv.confidence : 0;
    if (conf >= CFG.pesi.visionConfidenceMinima) {
      const punti = Math.min(CFG.pesi.keywordRistrutturareMax, Math.round(CFG.pesi.keywordRistrutturareMax * conf));
      const kwPunti = segnali.find((s) => s.tipo === 'keyword')?.punti || 0;
      if (punti > kwPunti) {
        const idx = segnali.findIndex((s) => s.tipo === 'keyword');
        const segnale = { tipo: 'keyword', punti, evidenza: `Foto: ${sv.stato} (conf ${conf.toFixed(2)}) — ${sv.evidenza || 'n/d'}` };
        if (idx >= 0) segnali[idx] = segnale; else segnali.push(segnale);
      }
    }
  }

  // Canone sotto mercato (max 30, proporzionale allo sconto).
  // Plausibilità: canone < 150 € o > 5000 €, o mq mancanti → segnale salta,
  // gli altri segnali restano.
  const prezzo = Number.isFinite(ad.prezzo) ? ad.prezzo : null;
  const mq = Number.isFinite(ad.superficieMq) && ad.superficieMq > 0 ? ad.superficieMq : null;
  const canonePlausibile = prezzo != null
    && prezzo >= CFG.benchmark.canoneMinPlausibile && prezzo <= CFG.benchmark.canoneMaxPlausibile;
  const canoneMq = canonePlausibile && mq ? Math.round((prezzo / mq) * 100) / 100 : null;

  const { zk, ck } = zoneKeys(ad);
  const zStats = medians?.zone?.[zk] || null;
  const cStats = medians?.comune?.[ck] || null;
  let medianaZonaMq = null;
  let fonteMediana = null;
  let nComparabili = 0;
  if (zStats && zStats.n >= CFG.benchmark.minComparabiliZona) {
    medianaZonaMq = zStats.mediana;
    fonteMediana = 'zona';
    nComparabili = zStats.n;
  } else if (cStats && cStats.n >= CFG.benchmark.minComparabiliComune) {
    medianaZonaMq = cStats.mediana;
    fonteMediana = 'comune';
    nComparabili = cStats.n;
  }
  const scontoCanone = canoneMq != null && medianaZonaMq
    ? Math.round((1 - canoneMq / medianaZonaMq) * 1000) / 1000
    : null;
  if (scontoCanone != null && scontoCanone >= CFG.benchmark.scontoCanoneMinimo) {
    const b = CFG.benchmark;
    const frazione = Math.min(1, (scontoCanone - b.scontoCanoneMinimo) / (b.scontoPienoPunteggio - b.scontoCanoneMinimo));
    const punti = Math.round(CFG.pesi.canoneSottoMercatoMax * frazione);
    if (punti > 0) {
      const fonteTxt = fonteMediana === 'zona' ? `mediana zona ${zk}` : `mediana comunale ${ck} (zona sotto soglia)`;
      segnali.push({
        tipo: 'canone',
        punti,
        evidenza: `Canone ${canoneMq.toFixed(2).replace('.', ',')} €/m², sconto ${Math.round(scontoCanone * 100)}% vs ${fonteTxt} (${medianaZonaMq} €/m², ${nComparabili} comparabili)`,
      });
    }
  }

  // Stale (max 20): giorni online max(dichiarato, osservato dal ledger)
  // ≥ 120 → 12 punti; ribassi osservati 4 punti ciascuno, max 8.
  const giorniDichiarati = daysBetween(ad.pubblicatoIl, now);
  const giorniOsservati = Number.isFinite(osservazioni?.giorniOsservati) ? osservazioni.giorniOsservati : null;
  const giorniOnline = giorniOsservati != null
    ? Math.max(giorniDichiarati ?? 0, giorniOsservati)
    : giorniDichiarati;
  const ribassi = Number.isFinite(osservazioni?.ribassiOsservati) ? osservazioni.ribassiOsservati : 0;
  const pGiorni = giorniOnline != null && giorniOnline >= CFG.pesi.staleGiorniSoglia ? CFG.pesi.staleGiorniPunti : 0;
  const pRibassi = Math.min(CFG.pesi.staleRibassoMax, ribassi * CFG.pesi.staleRibassoSingolo);
  if (pGiorni + pRibassi > 0) {
    const parti = [];
    if (pGiorni) parti.push(`${giorniOnline} giorni online${giorniOsservati != null ? ' (osservati dal ledger)' : ''} ≥ ${CFG.pesi.staleGiorniSoglia}`);
    if (pRibassi) parti.push(`${ribassi} ribass${ribassi === 1 ? 'o' : 'i'} canone osservat${ribassi === 1 ? 'o' : 'i'}`);
    segnali.push({ tipo: 'stale', punti: pGiorni + pRibassi, evidenza: parti.join(', ') });
  }

  // Vision foto (max 25, gestita dal chiamante): fail-closed sotto soglia.
  if (vision && vision.datato === true) {
    const conf = Number.isFinite(vision.confidence) ? vision.confidence : 0;
    if (conf >= CFG.pesi.visionConfidenceMinima) {
      const punti = Math.round(CFG.pesi.visionMax * Math.min(1, conf));
      segnali.push({
        tipo: 'vision',
        punti,
        evidenza: `Foto datate (confidenza ${conf.toFixed(2)}): ${vision.evidenza || 'n/d'}`,
      });
    } else {
      // Nessun punto, ma resta traccia che la foto è da verificare.
      segnali.push({
        tipo: 'vision',
        punti: 0,
        evidenza: `Foto da verificare: "datato" con confidenza ${conf.toFixed(2)} < ${CFG.pesi.visionConfidenceMinima} (nessun punto)`,
      });
    }
  }

  // Keyword "proprietario motivato" (5 per keyword, max 10).
  const kwMot = [];
  for (const k of CFG.keywordMotivato) {
    const m = new RegExp(k, 'i').exec(text);
    if (m) kwMot.push(m[0].trim());
  }
  if (kwMot.length) {
    const punti = Math.min(CFG.pesi.keywordMotivatoMax, kwMot.length * CFG.pesi.keywordMotivatoSingola);
    segnali.push({ tipo: 'motivato', punti, evidenza: `Proprietario potenzialmente motivato: "${kwMot.join('", "')}"` });
  }

  const score = segnali.reduce((s, x) => s + x.punti, 0);
  if (score === 0) return null;
  const livello = score >= CFG.soglie.alto ? 'alto' : score >= CFG.soglie.medio ? 'medio' : 'basso';
  return { score, livello, segnali, canoneMq, medianaZonaMq, fonteMediana, scontoCanone };
}

// ---------------------------------------------------------------------------
// API principale: filtra gli affitti con detectAffitto, calcola le mediane
// sull'INTERO insieme affitti e muta ogni affitto aggiungendo (o cancellando)
// ad.opportunitaAffitto. visionRegistry e osservazioni sono keyed "portale:id".
// ---------------------------------------------------------------------------
export function analyzeAffittiOpportunities(ads, { osservazioni = null, visionRegistry = {}, now = new Date() } = {}) {
  const affitti = (ads || []).filter((ad) => detectAffitto(ad));
  const medians = buildCanoneMedians(affitti);
  let alto = 0;
  let medio = 0;
  let opportunita = 0;
  for (const ad of affitti) {
    const key = `${ad.portale}:${ad.id}`;
    const res = analyzeAffittoOpportunity(ad, {
      medians,
      osservazioni: osservazioni?.[key] || null,
      vision: visionRegistry?.[key] || null,
      now,
    });
    if (res) {
      ad.opportunitaAffitto = res;
      opportunita++;
      if (res.livello === 'alto') alto++;
      else if (res.livello === 'medio') medio++;
    } else {
      delete ad.opportunitaAffitto;
    }
  }
  return { analizzati: affitti.length, opportunita, alto, medio };
}