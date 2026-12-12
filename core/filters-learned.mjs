// ---------------------------------------------------------------------------
// Regole imparate dai motivi di scarto (D41). Strato AGGIUNTIVO di esclusioni:
// le regole deterministiche (D28, core/filters.mjs) restano sovrane e non si
// toccano mai. Una regola imparata è una regex sul testo/titolo dell'annuncio,
// proposta dal decision-model su un cluster di motivi affinabili della stessa
// categoria, validata staticamente e attivata SOLO se la non-regressione è
// ZERO: nessun annuncio oggi Selezionato (BIG/SMA/MIC) può essere toccato.
//
// Modulo PURO (nessun fs/D1): la persistenza sta nel chiamante (store D1
// `filters_learned` su dev, scripts/filtri-affina.mjs). Fail-open ovunque:
// store vuoto/rotto = comportamento identico a prima di D41.
//
// Stati: 'attiva' (applica) · 'quarantena' (proposta valida ma la
// non-regressione ha trovato vittime, o attivazione manuale richiesta) ·
// 'revocata' (spenta dal PO in Admin, resta come memoria).
// ---------------------------------------------------------------------------

import { categoriaValida } from './motivi-scarto.mjs';

export const STATI = ['attiva', 'quarantena', 'revocata'];
export const CAMPI = ['testo', 'titolo'];
export const PATTERN_MAX = 200;
// Una regola deve spiegare almeno 3 scarti distinti: sotto è aneddotica.
export const MIN_EVIDENZE = 3;
export const MOTORE_DEFAULT = 'decision-model';

// Difesa statica contro catastrophic backtracking: quantificatori annidati
// del tipo (a+)+ / (a*)* / (a|b)+ con ripetizioni interne sono il vettore
// classico del ReDoS. Rifiutati in validazione, non "mitigati" a runtime.
const NESTED_QUANT = /\((?:[^()]*[+*}][^()]*)\)[+*{]/;

// Compila una regola in RegExp, o null se non compilabile. Solo flag 'i':
// il testo annuncio è case-insensitive per contratto (niente 'g': lo state
// lastIndex renderebbe il match non deterministico tra chiamate).
export function compileRule(rule) {
  try {
    return new RegExp(String(rule?.pattern || ''), 'i');
  } catch {
    return null;
  }
}

// Normalizza una proposta in ingresso (dal modello o dall'API Admin).
// Ritorna { ok, rule, error }: mai throw. `id` stabile: rl-<hash breve>.
export function normalizeRule(raw, { id = null, nowMs = Date.now() } = {}) {
  const pattern = String(raw?.pattern || '').trim();
  if (!pattern) return { ok: false, error: 'pattern vuoto' };
  if (pattern.length > PATTERN_MAX) return { ok: false, error: `pattern oltre ${PATTERN_MAX} caratteri` };
  if (NESTED_QUANT.test(pattern)) return { ok: false, error: 'quantificatori annidati (rischio backtracking catastrofico)' };
  const re = compileRule({ pattern });
  if (!re) return { ok: false, error: 'regex non compilabile' };
  const campo = CAMPI.includes(String(raw?.campo || '')) ? String(raw.campo) : 'testo';
  const categoria = categoriaValida(raw?.categoria) || 'altro';
  const stato = STATI.includes(String(raw?.stato || '')) ? String(raw.stato) : 'quarantena';
  const evidenze = [...new Set((Array.isArray(raw?.evidenze) ? raw.evidenze : []).map(String).filter(Boolean))].slice(0, 50);
  return {
    ok: true,
    rule: {
      id: String(id || raw?.id || ''),
      pattern,
      flags: 'i',
      campo,
      categoria,
      stato,
      evidenze,
      propostaIl: String(raw?.propostaIl || new Date(nowMs).toISOString().slice(0, 10)),
      attivataIl: stato === 'attiva' ? String(raw?.attivataIl || new Date(nowMs).toISOString().slice(0, 10)) : (raw?.attivataIl || null),
      motore: String(raw?.motore || MOTORE_DEFAULT),
      nota: String(raw?.nota || '').slice(0, 500),
    },
  };
}

// Id stabile e leggibile dal contenuto: stessa regex+campo = stessa regola
// (una riproposta del modello non duplica la regola esistente).
export function ruleId(pattern, campo) {
  let h = 0x811c9dc5;
  const s = `${campo}|${pattern}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `rl-${(h >>> 0).toString(16).padStart(8, '0')}`;
}

// Testo su cui la regola opera. 'testo' = titolo+descrizione (il motivo
// dell'utente riguarda l'annuncio intero); 'titolo' = solo titolo.
export function ruleText(ad, campo) {
  if (campo === 'titolo') return String(ad?.titolo || '');
  return `${ad?.titolo || ''}\n${ad?.descrizione || ''}`;
}

// La regola matcha l'annuncio? RegExp non compilabile = false (fail-open).
export function ruleMatches(rule, ad) {
  const re = compileRule(rule);
  if (!re) return false;
  return re.test(ruleText(ad, rule?.campo));
}

// Prepara l'elenco applicabile da un registro { id: rule }: solo 'attiva',
// compilabile. Ritorna array di regole pronte (mai null).
export function activeRules(registro) {
  const out = [];
  for (const r of Object.values(registro || {})) {
    if (r?.stato === 'attiva' && compileRule(r)) out.push(r);
  }
  return out;
}

// Motivo di esclusione tracciabile (mai silenzioso): citato in motivazione.
export function ruleReason(rule) {
  return `Regola imparata #${rule.id} (${rule.categoria}): /${rule.pattern}/`;
}

// Hook per applyFilters: date le regole attive, le ragioni di esclusione
// aggiuntive per questo annuncio. Puro, fail-open (input rotto → []).
export function learnedReasons(ad, regoleImparate) {
  if (!Array.isArray(regoleImparate) || !regoleImparate.length) return [];
  const out = [];
  for (const r of regoleImparate) {
    if (ruleMatches(r, ad)) out.push(ruleReason(r));
  }
  return out;
}

// Non-regressione ZERO: la regola non deve matchare NESSUN annuncio oggi
// Selezionato in almeno un profilo (BIG/SMA/MIC). Ritorna
// { ok, vittime: [{chiave, profili}] } — ok=true ⇔ vittime vuoto.
export function nonRegressione(rule, selezionati) {
  const vittime = [];
  for (const { chiave, ad, profili } of selezionati || []) {
    if (ruleMatches(rule, ad)) vittime.push({ chiave, profili });
  }
  return { ok: vittime.length === 0, vittime };
}

// Copertura: quanti scarti distinti del cluster la regola spiega davvero.
// Le evidenze dichiarate dal modello si VERIFICANO sul testo reale: una
// regola che "cita" 5 scarti ma ne matcha 2 non raggiunge MIN_EVIDENZE.
export function copertura(rule, scarti) {
  const hit = [];
  for (const { chiave, ad } of scarti || []) {
    if (ruleMatches(rule, ad)) hit.push(chiave);
  }
  return { n: hit.length, chiavi: hit, ok: hit.length >= MIN_EVIDENZE };
}

// Estrae gli annunci oggi Selezionato (almeno un profilo) dal corpus del
// build corrente, nella forma richiesta da nonRegressione.
export function selezionatiDaCorpus(ads) {
  const out = [];
  for (const ad of ads || []) {
    const profili = [];
    if (ad?.esito === 'Selezionato') profili.push('BIG');
    if (ad?.esitoSma === 'Selezionato') profili.push('SMA');
    if (ad?.esitoMic === 'Selezionato') profili.push('MIC');
    if (profili.length) out.push({ chiave: `${ad.portale || '?'}:${ad.id}`, ad, profili });
  }
  return out;
}

// Transizioni di stato lecite (Admin): revoca sempre; attivazione manuale
// dalla quarantena; riattivazione di una revocata. Mai stato ignoto.
export function transizione(rule, azione, { nowMs = Date.now() } = {}) {
  const giorno = new Date(nowMs).toISOString().slice(0, 10);
  if (azione === 'revoca') return { ...rule, stato: 'revocata', revocataIl: giorno };
  if (azione === 'attiva') return { ...rule, stato: 'attiva', attivataIl: giorno };
  if (azione === 'quarantena') return { ...rule, stato: 'quarantena', attivataIl: null };
  throw new Error(`azione ignota: ${azione}`);
}