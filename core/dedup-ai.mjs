// Fase 3 dell'imbuto AI: giudice "stesso_immobile" sulle coppie AMBIGUE che
// il dedup deterministico non fonde (10/12/2026, caso subito 661078728 ↔
// bilocale.it 2788828: stesso testo, prezzo stale dell'aggregatore).
// Principi (come ai-residui):
//   1. le regole deterministiche vengono PRIMA: l'AI vede solo coppie già
//      nello stesso cluster-price/geo, non ancora unite, con base fisica
//      (mq ±3) e nessuna prova di diversità (indirizzi/zone diverse);
//   2. prompt minimale: campi strutturati + estratto descrizione, no foto/URL;
//   3. cache persistente per coppia+state-hash: una coppia invariata non si
//      ripaga mai (anche i "no" sono registrati);
//   4. fail-closed (D2): fusione SOLO con noul true e probabilità ≥ 0.8
//      (soglia più alta del ranking: una fusione sbagliata NASCONDE un
//      annuncio). Sotto soglia la coppia resta separata, registrata.
//   5. l'AI può solo UNIRE, mai separare ciò che le regole hanno già fuso.
// Trasporto: API Alibaba standard e Codex/ChatGPT con giudizi indipendenti.
// Il Token Plan non viene usato nel percorso di esecuzione.

import { modelConfig, evaluateModels } from './dup-ai-local.mjs';
import { resultForJob, compactAd } from './dup-ai-jobs.mjs';
import crypto from 'node:crypto';
import { callDecision } from './decision.mjs';
import { coordDistanceM } from './dedup.mjs';
import { loadAiConfig } from './ai-config.mjs';
import { aiJson } from './ai.mjs';

export const DEDUP_AI_CONFIG = {
  minProbability: 0.8, // fusione: più severo del ranking (0.6)
  maxPairsPerRun: 30,  // budget chiamate per run
  maxPriceDiff: 0.15,  // ribassi non propagati: oltre è probabile diversità
  maxDistanceM: 800,   // geocode di frazione ~±1 km: oltre non è prova
};

// normalizzazione locale (stessa del dedup, senza import circolare di privati)
const norm = (s) => String(s || '')
  .toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\b(via|viale|piazza|piazzale|vicolo|largo|strada|corso)\b/g, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

function zoneConflict(a, b) {
  const za = norm(a.zona), zb = norm(b.zona);
  return za.length >= 4 && zb.length >= 4 && za !== zb && !za.includes(zb) && !zb.includes(za);
}

// Indirizzo completo (via+civico) normalizzato; '' se assente.
function addrKey(ad) {
  const s = norm(ad.indirizzo);
  return s.length >= 5 ? s : '';
}
// Civico finale dell'indirizzo ('' se il portale non lo pubblica).
function civicoOf(ad) {
  return String(ad.indirizzo || '').match(/(\d+[a-z]?)\s*(?:\/\s*\d+)?\s*$/i)?.[1]?.toLowerCase() || '';
}

// Coppia candidabile al giudice: portali diversi, stesso comune noto, mq ±3,
// prezzo entro ±15%, nessun veto fisico (indirizzi entrambi noti e diversi,
// civici diversi sulla stessa via, zone in conflitto senza indirizzo comune).
// La distanza, se entrambe le coordinate sono note, deve stare sotto soglia.
export function pairEligible(a, b, cfg = DEDUP_AI_CONFIG) {
  if (a.portale === b.portale) return false;
  const ca = norm(a.comune), cb = norm(b.comune);
  if (!ca || !cb || ca !== cb) return false;
  if (a.superficieMq == null || b.superficieMq == null) return false;
  if (Math.abs(a.superficieMq - b.superficieMq) > 3) return false;
  if (!(a.prezzo > 0) || !(b.prezzo > 0)) return false;
  if (Math.abs(a.prezzo - b.prezzo) / Math.max(a.prezzo, b.prezzo) > cfg.maxPriceDiff) return false;
  const d = coordDistanceM(a, b);
  if (d != null && d > cfg.maxDistanceM) return false;
  const ia = addrKey(a), ib = addrKey(b);
  if (ia && ib && ia !== ib) {
    // stessa via con civico diverso su entrambi = stabili diversi: veto.
    const sa = ia.replace(/\s+\d+[a-z]?(?:\s*\d+)?$/, '');
    const sb = ib.replace(/\s+\d+[a-z]?(?:\s*\d+)?$/, '');
    if (!(sa.length >= 5 && sa === sb)) return false;
    const va = civicoOf(a), vb = civicoOf(b);
    if (va && vb && va !== vb) return false;
  }
  if (zoneConflict(a, b) && !(ia && ia === ib)) return false;
  return true;
}

// Card-boilerplate d'aggregatore (mitula/trovit: "4 foto Appartamento
// 139.000 € Corticella, Bologna 2 Locali 1 Bagno 45 m² in Immobiliare.it"):
// nessun testo dell'inserzionista → il giudice non può decidere, e una
// fusione AI su questi campi fonderebbe bilocali DIVERSI della stessa zona
// (le coordinate sono di zona, non di civico). Il gemello vero si aggancia
// per idsOrigine/urlOrigine/foto, non qui.
export function isBoilerplate(ad) {
  if (ad.descrizioneDaOrigine) return false;
  const t = String(ad.descrizione || '').toLowerCase();
  if (t.length < 220) return true;
  return /\d+ foto appartamento|visualizza foto/.test(t) && t.length < 400;
}

// Prova POSITIVA di legame oltre ai campi fisici: testo con vera sovrapposizione
// (Jaccard ≥ 0.35 — il lessico immobiliare comune tra due testi DIVERSI della
// stessa zona arriva a ~0.30, verificato su coppia reale 10/12), titolo
// significativo in comune, oppure la via di un lato
// citata nel testo dell'altro. Senza una di queste la coppia è solo "stessa
// zona, stessi mq, prezzo simile": a Bologna ce ne sono decine, non si paga
// una chiamata che non può concludere nulla.
export function pairLinkEvidence(a, b) {
  if (isBoilerplate(a) || isBoilerplate(b)) return false;
  // Conflitto di PIANO dichiarato (intero): piani diversi = unità diverse,
  // il giudice non deve nemmeno vederla (monolocale 4° piano ↔ bilocale 1°).
  const pianoNum = (ad) => {
    const p = String(ad.piano || '').toLowerCase();
    if (!p) return null;
    if (/terra|rialzato|seminterr|interrato/.test(p)) return 0;
    const m = p.match(/\d+/);
    return m ? Number(m[0]) : null;
  };
  const pa = pianoNum(a), pb = pianoNum(b);
  if (pa != null && pb != null && pa !== pb) return false;
  if (descJaccardLocal(a, b) >= 0.35) return true;
  const GENERIC = new Set(['appartamento', 'appartamenti', 'bilocale', 'trilocale', 'monolocale',
    'quadrilocale', 'casa', 'vendita', 'bologna', 'pianoro', 'lazzaro', 'savena', 'attico', 'locale', 'locali']);
  const words = (t) => new Set(norm(t).split(' ').filter((w) => w.length > 3 && !GENERIC.has(w)));
  const ta = words(a.titolo), tb = words(b.titolo);
  let inter = 0;
  for (const w of ta) if (tb.has(w)) inter++;
  // almeno 2 token significativi in comune: "appartamento" da solo non prova nulla
  if (ta.size && tb.size && inter >= 2 && inter / Math.min(ta.size, tb.size) >= 0.5) return true;
  const viaOf = (ad) => {
    const s = norm(ad.indirizzo).replace(/\s+\d+[a-z]?(?:\s*\d+)?$/, '').trim();
    return s.length >= 5 ? s : '';
  };
  const va = viaOf(a), vb = viaOf(b);
  const txtA = norm(`${a.titolo} ${a.descrizione}`), txtB = norm(`${b.titolo} ${b.descrizione}`);
  if ((va && txtB.includes(va)) || (vb && txtA.includes(vb))) return true;
  // Stessa via STRUTTURATA su entrambi (civico ignoto da un lato) con prezzo
  // quasi uguale: il caso "vicino di indirizzo" che le regole lasciano al
  // giudice (con civico diverso pairEligible ha già veto).
  const sa = viaOf(a), sb = viaOf(b);
  if (sa.length >= 5 && sa === sb
      && Math.abs(a.prezzo - b.prezzo) / Math.max(a.prezzo, b.prezzo) <= 0.05) return true;
  return false;
}

// Jaccard sugli shingles 3-char: sovrapposizione reale del testo (il
// containment da solo è debole, una card corta è "contenuta" ovunque).
function descJaccardLocal(a, b) {
  const sh = (ad) => {
    const t = norm(ad.descrizione);
    const s = new Set();
    for (let i = 0; i + 3 <= t.length; i++) s.add(t.slice(i, i + 3));
    return s;
  };
  const sa = sh(a), sb = sh(b);
  if (sa.size < 40 || sb.size < 40) return 0;
  let inter = 0;
  for (const s of sa) if (sb.has(s)) inter++;
  return inter / (sa.size + sb.size - inter);
}

// Seleziona le coppie ambigue dai cluster NON fusi: bucket per comune + mq
// (±3) per evitare O(n²), filtro pairEligible + prova di legame, ordinamento
// per distanza crescente (le più vicine prima), taglio al budget.
export function candidatePairs(ads, { cfg = DEDUP_AI_CONFIG, max = cfg.maxPairsPerRun } = {}) {
  const buckets = new Map();
  ads.forEach((ad, i) => {
    if (ad.superficieMq == null || !(ad.prezzo > 0)) return;
    const ck = norm(ad.comune);
    if (!ck) return;
    const base = Math.round(ad.superficieMq / 4);
    for (const off of [-1, 0, 1]) {
      const k = `${ck}|${base + off}`;
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(i);
    }
  });
  const seen = new Set();
  const pairs = [];
  for (const idxs of buckets.values()) {
    for (let x = 0; x < idxs.length; x++) {
      for (let y = x + 1; y < idxs.length; y++) {
        const i = idxs[x], j = idxs[y];
        const pk = i < j ? `${i}:${j}` : `${j}:${i}`;
        if (seen.has(pk)) continue;
        seen.add(pk);
        if (pairEligible(ads[i], ads[j], cfg) && pairLinkEvidence(ads[i], ads[j])) {
          pairs.push({ a: ads[i], b: ads[j], dist: coordDistanceM(ads[i], ads[j]) });
        }
      }
    }
  }
  pairs.sort((p, q) => (p.dist ?? 1e9) - (q.dist ?? 1e9));
  return pairs.slice(0, max).map(({ a, b }) => ({ a, b }));
}

// Stato compatto della coppia per il giudice: solo campi decisionali.
export function buildPairState(a, b) {
  const side = (ad, label) => {
    const parts = [`--- ANNUNCIO ${label} (${ad.portale}) ---`];
    const push = (k, v) => { if (v !== null && v !== undefined && v !== '') parts.push(`${k}: ${v}`); };
    push('Comune', ad.comune);
    push('Zona', ad.zona);
    push('Indirizzo', ad.indirizzo);
    push('Prezzo EUR', ad.prezzo);
    push('Superficie mq', ad.superficieMq);
    push('Locali', ad.locali);
    push('Camere', ad.camere);
    push('Bagni', ad.bagni);
    push('Piano', ad.piano);
    push('Stato', ad.stato);
    push('Venditore', ad.agenzia ? `agenzia (${ad.agenzia})` : 'privato');
    push('Pubblicato il', (ad.pubblicatoIl || '').slice(0, 10));
    if (ad.lat != null && (ad.lon ?? ad.lng) != null) push('Coordinate', `${ad.lat}, ${ad.lon ?? ad.lng}`);
    push('Testo', String(ad.descrizione || '').replace(/\s+/g, ' ').slice(0, 700));
    return parts.join('\n');
  };
  const dist = coordDistanceM(a, b);
  const head = dist != null ? `Distanza tra le coordinate dichiarate: ~${Math.round(dist)} m (il geocode può essere di zona, non civico)\n` : '';
  return head + side(a, 'A') + '\n\n' + side(b, 'B');
}

// Chiave di cache della coppia (ordinata, hash dello state): dati cambiati
// = nuova domanda; dati identici = mai ripagata, anche se la risposta era no.
export function pairCacheKey(a, b, state, model) {
  const [ka, kb] = [`${a.portale}:${a.id}`, `${b.portale}:${b.id}`].sort();
  const h = crypto.createHash('sha256').update(model).update('\u0000').update(state).digest('hex').slice(0, 16);
  return `${ka}|${kb}|${h}`;
}

export const PAIR_QUESTION = {
  stesso_immobile: {
    type: 'noul',
    instructions:
      'I due annunci descrivono lo STESSO appartamento fisico in vendita? '
      + 'Prove forti: stesso indirizzo/via e civico, descrizione copiata o quasi, stessi mq e interni (vani, piano, pertinenze), stessa data di pubblicazione. '
      + 'Un prezzo diverso entro il 15% può essere un ribasso non ancora propagato dall\'aggregatore al portale d\'origine (o viceversa): NON è prova di diversità. '
      + 'Gli aggregatori copiano il testo dell\'annuncio originale. '
      + 'Prove di diversità: civici diversi, mq diversi, interni/piano incompatibili, testi che descrivono immobili chiaramente differenti. '
      + 'Rispondi true solo se le prove di identità sono concrete; nel dubbio, false.',
  },
};

const SYSTEM_FALLBACK = `Sei un analista immobiliare italiano. Ricevi due annunci e devi decidere se descrivono lo STESSO appartamento fisico in vendita.
Un prezzo diverso entro il 15% può essere un ribasso non propagato tra portale d'origine e aggregatore: non è prova di diversità. Gli aggregatori copiano il testo dell'originale.
Prove di identità: stesso indirizzo/civico, testo copiato o quasi, stessi mq/vani/piano/pertinenze. Prove di diversità: civici diversi, mq diversi, interni incompatibili.
Rispondi SOLO con JSON: {"stesso_immobile": <true|false>, "confidence": <0..1>, "evidenza": "<max 20 parole>"}. Nel dubbio: false e confidence bassa.`;

// Due giudizi indipendenti dopo i controlli deterministici; nessun Token Plan.
// Ritorna anche i giudizi separati. Mai throw verso il chiamante.
export async function judgePair(a, b, { cfg = DEDUP_AI_CONFIG, exec, aiCfg = null, log = () => {} } = {}) {
  const state = buildPairState(a, b);
  if (!exec) {
    const proof = globalThis.RADAR_DUP.verificaIdentita(a, b);
    const pair = { id: 'p0', aKey: a.portale + ':' + a.id, bKey: b.portale + ':' + b.id, a: compactAd(a), b: compactAd(b), deterministic: proof };
    if (proof.conflitti.length) return { ok: true, value: false, probability: 1, via: 'deterministico', state, evidenza: proof.conflitti.join('; ') };
    const outputs = await evaluateModels([pair], modelConfig());
    const [review] = resultForJob({ pairs: [pair] }, outputs);
    const valid = [review.alibaba, review.openai].filter((r) => r.status === 'ok' && r.sameProperty !== null);
    if (!valid.length) return { ok: false, error: 'Nessun giudice AI disponibile.', state, judgements: review };
    const usable = review.summary === 'agreement' || review.summary === 'single-positive' && proof.comprovata;
    return { ok: true, value: usable, probability: usable ? Math.min(...valid.map((r) => r.confidence)) : null,
      via: 'ensemble-v1', state, evidenza: valid.flatMap((r) => r.evidence).join('; '), judgements: review };
  }
  // Legacy injected transport retained for offline adapters/tests only.
  const r = await callDecision(state, PAIR_QUESTION, { exec });
  if (r.ok && r.answers?.stesso_immobile) {
    const ans = r.answers.stesso_immobile;
    return { ok: true, value: ans.value === true, probability: ans.probability, via: 'decision-model', state };
  }
  log(`decision-model non disponibile (${r.error}): fallback chat AI`);
  const chatCfg = aiCfg || loadAiConfig({});
  const f = await aiJson(chatCfg, SYSTEM_FALLBACK, state);
  if (!f.ok) return { ok: false, error: f.error, state };
  const v = f.data?.stesso_immobile;
  if (typeof v !== 'boolean') return { ok: false, error: 'risposta senza boolean', state };
  return { ok: true, value: v, probability: typeof f.data.confidence === 'number' ? f.data.confidence : null, via: chatCfg.model, state, evidenza: f.data.evidenza || '' };
}

// Coppie confermate dal registro: SOLO value true con probabilità ≥ soglia.
// Formato registro: {"<ka>|<kb>|<hash>": {a, b, value, probability, model, data}}.
export function verifiedPairsFromRegistry(registro, cfg = DEDUP_AI_CONFIG) {
  const out = [];
  for (const e of Object.values(registro || {})) {
    if (e?.value === true && typeof e.probability === 'number' && e.probability >= cfg.minProbability && e.a && e.b) {
      out.push([e.a, e.b]);
    }
  }
  return out;
}
