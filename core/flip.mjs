// ---------------------------------------------------------------------------
// Analisi FLIP — modulo puro, indipendente dal portale.
// Requisiti: requisiti-immobilare.md §2quinquies. Parametri: flip-config.mjs.
// Usato da scrape.mjs (JSON) e build-site.mjs (sito statico).
// Tutti i margini sono STIME INDICATIVE, non perizie.
// ---------------------------------------------------------------------------

import { FLIP_CONFIG } from './flip-config.mjs';
import { detectAuction, detectAffitto, detectDemolizione, detectNoResidenza, detectIpoteticoResidenziale, detectSeminterratoDaTesto, detectImmobileLocato } from './filters.mjs';
import { ALLOWED_COMUNI, comuneContraddetto } from './geo.mjs';

const CFG = FLIP_CONFIG;

// "2.129 €/m²" / 2129 -> 2129 (numero) o null
export function parsePrezzoMq(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const m = String(v || '').replace(/[^\d]/g, '');
  return m ? parseInt(m, 10) : null;
}

function median(values) {
  const s = values.filter((v) => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return null;
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : Math.round((s[n / 2 - 1] + s[n / 2]) / 2);
}

const norm = (s) => String(s || '').trim().toLowerCase();

// Sottozona: parte dopo " / " nel campo zona ("Bolognina, … / Corticella" → "corticella").
// Senza " / " la zona stessa è la sottozona (es. "Tazzola").
export function subzonaKey(zona) {
  const z = String(zona || '').trim();
  const i = z.lastIndexOf('/');
  return norm(i >= 0 ? z.slice(i + 1) : z);
}

const isRistrutturare = (stato) => /da ristrutturare/i.test(stato || '');
const isBuonoStato = (stato) =>
  /buono|abitabile|ottimo|ristrutturat[oa]|nuovo/i.test(stato || '') && !isRistrutturare(stato);

// ---------------------------------------------------------------------------
// Mediane €/m² per zona e per comune (comparabili = buono stato/ristrutturato).
// Con meno di minComparabiliZona comparabili si usa la mediana comunale.
// Gli override manuali in flip-config vincono sempre.
// Le aste giudiziarie NON entrano nei comparabili: il loro prezzo è una base
// d'asta (spesso <50% del valore) e abbasserebbe l'ARV di tutta la zona,
// deprimendo il ROI degli annunci di vendita libera.
// ---------------------------------------------------------------------------
export function computeMedians(ads) {
  const zoneGood = new Map(); // subzona -> {vals, comune}
  const zoneAll = new Map();
  const comuneGood = new Map();
  const comuneAll = new Map();
  const push = (map, key, val, extra) => {
    if (!key || val == null) return;
    if (!map.has(key)) map.set(key, { vals: [], ...extra });
    map.get(key).vals.push(val);
  };
  for (const ad of ads) {
    if (detectAuction(ad)) continue;
    // Affitti (lead privati): il prezzo è un CANONE mensile, non un €/m² di
    // vendita — come le aste, non deve inquinare le mediane di zona.
    if (detectAffitto(ad)) continue;
    const pmq = parsePrezzoMq(ad.prezzoMq);
    const zk = subzonaKey(ad.zona);
    const ck = norm(ad.comune);
    push(zoneAll, zk, pmq, { comune: ck });
    push(comuneAll, ck, pmq);
    if (isBuonoStato(ad.stato)) {
      push(zoneGood, zk, pmq, { comune: ck });
      push(comuneGood, ck, pmq);
    }
  }
  const med = (map, key) => (map.has(key) ? median(map.get(key).vals) : null);
  const n = (map, key) => (map.has(key) ? map.get(key).vals.length : 0);

  // ARV €/m² per sottozona, con fonte e numero comparabili.
  const arvByZona = new Map();
  for (const zk of new Set([...zoneAll.keys(), ...zoneGood.keys()])) {
    const comune = (zoneGood.get(zk) || zoneAll.get(zk) || {}).comune || '';
    const override = CFG.arvOverrideMq[zk] ?? CFG.arvOverrideMq[`comune:${comune}`] ?? null;
    let arvMq, fonte, comparabili;
    if (override != null) {
      arvMq = override;
      fonte = CFG.arvOverrideMq[zk] != null ? 'override zona' : 'override comune';
      comparabili = n(zoneGood, zk);
    } else if (n(zoneGood, zk) >= CFG.flip.minComparabiliZona) {
      arvMq = med(zoneGood, zk);
      fonte = 'mediana zona (buono stato)';
      comparabili = n(zoneGood, zk);
    } else if (n(comuneGood, comune) >= CFG.flip.minComparabiliZona) {
      arvMq = med(comuneGood, comune);
      fonte = 'mediana comunale (buono stato)';
      comparabili = n(comuneGood, comune);
    } else if (n(zoneAll, zk) > 0) {
      arvMq = med(zoneAll, zk);
      fonte = 'mediana zona (tutti gli stati)';
      comparabili = n(zoneAll, zk);
    } else {
      arvMq = med(comuneAll, comune);
      fonte = arvMq != null ? 'mediana comunale (tutti gli stati)' : 'non stimabile';
      comparabili = n(comuneAll, comune);
    }
    arvByZona.set(zk, { arvMq, fonte, comparabili, comune });
  }
  return {
    arvByZona,
    medianaZona: (zk) => med(zoneAll, zk),
    medianaComune: (ck) => med(comuneAll, ck),
  };
}

// ---------------------------------------------------------------------------
// FLIP — margine stimato: ARV − (acquisto + lavori + costi accessori).
// Pool: "da ristrutturare" oppure buono stato con sconto ≥ soglia vs mediana.
// ---------------------------------------------------------------------------
function analyzeMargine(ad, medians) {
  const r = CFG.flip;
  const prezzo = ad.prezzo ?? null;
  const mq = ad.superficieMq ?? null;
  const pmq = parsePrezzoMq(ad.prezzoMq) ?? (prezzo != null && mq ? Math.round(prezzo / mq) : null);
  const zk = subzonaKey(ad.zona);
  const arv = medians.arvByZona.get(zk) || {};
  const mediana = medians.medianaZona(zk) ?? medians.medianaComune(norm(ad.comune));

  const base = {
    candidato: false,
    motivoPool: '',
    pmq,
    medianaMq: mediana,
    scontoVsZona: pmq != null && mediana ? Math.round((1 - pmq / mediana) * 1000) / 10 : null,
    arvMq: arv.arvMq ?? null,
    arvFonte: arv.fonte ?? 'non stimabile',
    comparabili: arv.comparabili ?? 0,
  };

  // Ammissibilità di base (gli stessi "no" duri dei profili, senza i criteri
  // da residenza: camere/bilocali/budget/POI/distanza non si applicano al flip).
  // Le aste e il geocoding omonimo sono "no" duri ANCHE qui: senza, un immobile
  // di Cento geocodificato a Bologna restava il miglior ROI del progetto (61,5%)
  // pur essendo escluso dai profili BIG/SMA.
  const hard = [];
  if (/seminterr|sotterr|interrato/.test(`${ad.piano} ${ad.pianoSolo}`.toLowerCase())) hard.push('Seminterrato');
  else {
    // Seminterrato dichiarato solo nel testo (flatsearch 09c348d8: campo piano
    // vuoto, "Ampio seminterrato in vendita" a 798 €/m²): stesso "no" duro dei
    // profili BIG/SMA, altrimenti il falso affare dominava la classifica FLIP.
    const semiTesto = detectSeminterratoDaTesto(ad);
    if (semiTesto) hard.push(semiTesto);
  }
  if (/nuda\s+propriet/i.test(`${ad.tipologia} ${ad.descrizione}`)) hard.push('Nuda proprietà');
  if (/demolire|cattivo stato/i.test(ad.stato || '')) hard.push(`Stato: ${ad.stato}`);
  if (ad._nonResidenziale) hard.push('Uso non residenziale');
  // Locato/a reddito (09/12): contratto in essere, disponibilità non garantita.
  const locato = detectImmobileLocato(ad);
  if (locato) hard.push(locato);
  // Stessi "no" duri della lettura annuncio (applyProfiles): il campo stato
  // strutturato può dire "Da ristrutturare" mentre il testo rivela demolizione
  // (attico 52223207: ROI 103% fittizio, ricostruzione fuori scala) o un uso
  // non abitabile. Senza questi controlli i falsi positivi dominavano la
  // classifica FLIP (segnalazione utente 24/11/2026).
  const demol = detectDemolizione(ad);
  if (demol) hard.push(demol);
  const noRes = detectNoResidenza(ad);
  if (noRes) hard.push(noRes);
  const ipo = detectIpoteticoResidenziale(ad);
  if (ipo) hard.push(ipo);
  const asta = detectAuction(ad);
  if (asta) hard.push(asta);
  const affitto = detectAffitto(ad);
  if (affitto) hard.push(affitto);
  const fuori = comuneContraddetto(ad);
  if (fuori) hard.push(`Comune reale ${fuori}: la descrizione contraddice "${ad.comune}"`);
  const ck = norm(ad.comune);
  if (ck && !ALLOWED_COMUNI.includes(ck)) hard.push(`Comune non ammesso: ${ad.comune}`);
  if (hard.length) return { ...base, motivoPool: hard.join('; ') };

  const ristr = isRistrutturare(ad.stato);
  const buono = isBuonoStato(ad.stato);
  const sconto = pmq != null && mediana ? 1 - pmq / mediana : null;
  if (!ristr && !(buono && sconto != null && sconto >= r.scontoMinimoBuonoStato)) {
    const why = !ristr && !buono
      ? `Stato non valutabile ("${ad.stato || 'n/d'}")`
      : `Buono stato ma sconto vs zona ${sconto != null ? Math.round(sconto * 100) : '?'}% < ${Math.round(r.scontoMinimoBuonoStato * 100)}%`;
    return { ...base, motivoPool: why };
  }
  if (prezzo == null || !mq) return { ...base, motivoPool: 'Prezzo o superficie mancanti' };
  if (base.arvMq == null) return { ...base, motivoPool: 'ARV non stimabile (zona senza comparabili né override)' };

  const costoLavoriMq = ristr ? r.costoLavoriMqRistrutturare : r.costoLavoriMqRestyling;
  const costoLavori = Math.round(mq * costoLavoriMq);
  const registro = Math.round(mq * r.valoreCatastaleMq * r.aliquotaRegistro);
  const agenzia = Math.round(prezzo * r.aliquotaAgenzia);
  const costiAccessori = registro + r.notaio + agenzia + r.holdingEVendita;
  const arvTot = Math.round(mq * base.arvMq);
  const capitale = prezzo + costoLavori + costiAccessori;
  const margineLordo = arvTot - capitale;
  const plusvalenza = margineLordo > 0 ? Math.round(margineLordo * r.aliquotaPlusvalenza) : 0;
  const margineNetto = margineLordo - plusvalenza;
  const roi = capitale > 0 ? Math.round((margineNetto / capitale) * 1000) / 10 : null;
  const semaforo = roi == null ? 'rosso' : roi >= r.roiVerde * 100 ? 'verde' : roi >= r.roiGiallo * 100 ? 'giallo' : 'rosso';

  // Prezzo massimo d'offerta per ROI netto ≥ target.
  // netto = (arv − C) × (1 − t) ≥ roiTarget × C  →  C ≤ arv(1−t)/(roiTarget+1−t)
  // C = P(1+agenzia) + lavori + costiFissi  →  P = (Cmax − lavori − costiFissi)/(1+agenzia)
  const t = r.aliquotaPlusvalenza;
  const cMax = (arvTot * (1 - t)) / (r.roiTargetOfferta + 1 - t);
  const costiFissi = registro + r.notaio + r.holdingEVendita;
  const maxOffer = Math.max(0, Math.round((cMax - costoLavori - costiFissi) / (1 + r.aliquotaAgenzia) / 1000) * 1000);

  return {
    ...base,
    candidato: true,
    motivoPool: ristr ? 'Da ristrutturare' : `Buono stato scontato ${Math.round(sconto * 100)}% vs zona`,
    tipoLavori: ristr ? 'Ristrutturazione' : 'Restyling',
    costoLavoriMq,
    costoLavori,
    registro,
    agenzia,
    costiAccessori,
    arvTot,
    capitale,
    margineLordo,
    plusvalenza,
    margineNetto,
    roi,
    semaforo,
    maxOffer,
  };
}

// ---------------------------------------------------------------------------
// Segnali di negoziazione (ex FLIP STALE): keyword di venditore motivato e
// giorni dall'ultimo aggiornamento dell'annuncio. Non producono punteggi né
// classifiche: riducono solo l'offerta massima entro il tetto configurato.
// ---------------------------------------------------------------------------
function daysBetween(isoDate, now) {
  if (!isoDate) return null;
  const d = new Date(`${String(isoDate).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  return Math.max(0, Math.floor((now.getTime() - d.getTime()) / 86400000));
}

function analyzeNegoziazione(ad, now, maxOfferBase) {
  const n = CFG.flip.negoziazione;
  const giorniDaAggiornamento = daysBetween(ad.aggiornatoIl, now);
  const text = `${ad.titolo || ''} ${ad.descrizione || ''}`.toLowerCase();
  const keyword = n.keyword.filter((k) => new RegExp(k, 'i').test(text));

  const scontoKeyword = Math.min(n.keywordMax, keyword.length * n.keywordPasso);
  const scontoGiorni = giorniDaAggiornamento == null ? 0
    : giorniDaAggiornamento >= n.giorniAggiornamentoLunga ? n.scontoAggiornamentoLungo
      : giorniDaAggiornamento >= n.giorniAggiornamentoSoglia ? n.scontoAggiornamento
        : 0;
  const scontoNegoziazione = Math.min(n.scontoMax, scontoKeyword + scontoGiorni);
  const scontoEur = maxOfferBase == null ? 0 : Math.round((maxOfferBase * scontoNegoziazione) / 1000) * 1000;
  const maxOffer = maxOfferBase == null ? null : Math.max(0, maxOfferBase - scontoEur);

  return {
    giorniDaAggiornamento,
    keyword,
    scontoNegoziazionePct: Math.round(scontoNegoziazione * 1000) / 10,
    maxOfferBase,
    maxOffer,
  };
}

// ---------------------------------------------------------------------------
// API principale
// ---------------------------------------------------------------------------

// Calcola ad.flip (oggetto piatto: margine + segnali di negoziazione) per ogni
// annuncio (muta gli annunci).
// detectNonResidential: funzione del portale per il filtro "solo residenziale".
export function analyzeFlip(ads, { detectNonResidential, now = new Date() } = {}) {
  const medians = computeMedians(ads);
  for (const ad of ads) {
    ad._nonResidenziale = detectNonResidential ? Boolean(detectNonResidential(ad)) : false;
    const margine = analyzeMargine(ad, medians);
    const negoziazione = analyzeNegoziazione(ad, now, margine.candidato ? margine.maxOffer : null);
    ad.flip = { ...margine, ...negoziazione };
    delete ad._nonResidenziale;
  }
  return medians;
}