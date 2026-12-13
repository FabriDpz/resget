// Pilot decision-model (Alibaba `decision-model`, Qwen Domain Model INCLUSO
// nel Token Plan — verificato live 08/12): ranking additivo degli annunci più
// promettenti. Risposte TIPIZZATE con probabilità (score / noul / choice),
// non testo generato. Contratto fail-closed come la vision: sotto soglia di
// probabilità l'esito è registrato ma NON applicato; mai un veto sugli esiti
// BIG/SMA (le regole deterministiche restano sovrane).
//
// Trasporto: CLI `bl decision --request-file` sull'endpoint del Token Plan.

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DECISION_CONFIG, DECISION_QUESTIONS } from './decision-config.mjs';
import { detectAffitto } from './filters.mjs';

// Stato compatto dell'annuncio per il modello: solo campi decisionali,
// niente URL/contatti/descrizioni lunghe (max ~1200 caratteri di testo).
export function buildDecisionState(ad, { medianaMq = null } = {}) {
  const parts = [];
  const push = (label, v) => { if (v !== null && v !== undefined && v !== '') parts.push(`${label}: ${v}`); };
  // Negli affitti il prezzo è un CANONE mensile: mai spacciarlo per prezzo
  // di vendita (il modello deve valutare l'acquisto dal proprietario).
  const affitto = detectAffitto(ad);
  if (affitto) push('TIPO ANNUNCIO', 'AFFITTO (il canone NON è il prezzo di vendita; obiettivo: contattare il proprietario per acquistare)');
  push('Tipologia', ad.tipologia);
  push('Comune', ad.comune);
  push('Zona', ad.zona);
  push('Superficie mq', ad.superficieMq);
  push('Locali', ad.locali);
  push('Camere dichiarate', ad.camere);
  push(affitto ? 'Canone mensile EUR' : 'Prezzo richiesto EUR', ad.prezzo);
  if (!affitto && ad.prezzo != null && ad.superficieMq > 15) push('EUR/mq', Math.round(ad.prezzo / ad.superficieMq));
  if (!affitto && medianaMq != null) push('Mediana EUR/mq zona (comparabili portale)', Math.round(medianaMq));
  push('Stato dichiarato dal portale', ad.stato);
  if (ad.statoVision?.stato) push('Stato dalle foto (vision AI)', `${ad.statoVision.stato} (conf ${ad.statoVision.confidence})`);
  if (ad.visionSospetto) push('ATTENZIONE', 'foto probabilmente rendering, non autentiche');
  push('Venditore', ad.agenzia ? `agenzia (${ad.agenzia})` : 'privato');
  push('Piano', ad.piano);
  push('Ascensore', ad.ascensore);
  push('Riscaldamento', ad.riscaldamento);
  push('Classe energetica', ad.ape);
  push('Pubblicato il', (ad.pubblicatoIl || '').slice(0, 10));
  if (ad.flip?.candidato) {
      push('Analisi FLIP del radar', ad.flip.motivoPool);
      if (ad.flip.giorniDaAggiornamento != null) push('Giorni dall\'ultimo aggiornamento', ad.flip.giorniDaAggiornamento);
      if (ad.flip.keyword?.length) push('Venditore motivato (keyword)', ad.flip.keyword.join(', '));
    }
  if (ad.opportunitaAffitto) push('Opportunità affitto→acquisto', `score ${ad.opportunitaAffitto.score}/100 (${ad.opportunitaAffitto.livello})`);
  if (ad.sottoPrezzoSospetto) push('ATTENZIONE prezzo', `${ad.sottoPrezzoSospetto.euroMq} EUR/mq molto sotto mercato: verificare destinazione residenziale e abitabilità`);
  if (ad.prezzoDaTesto) push('Prezzo corretto dal testo', `il portale dichiarava ${ad.prezzoDaTesto.prima}, la descrizione dice ${ad.prezzoDaTesto.dopo}`);
  const descr = String(ad.descrizione || '').replace(/\s+/g, ' ').slice(0, 1200);
  if (descr) push('Testo annuncio', descr);
  return parts.join('\n');
}

// Chiave di cache strutturale: hash dello state + domande + modello. Se
// prezzo, stato, vision o segnali cambiano, lo state cambia → si rianalizza.
// Identico state → nessuna chiamata (il run quotidiano costa solo i delta).
export function decisionStateKey(state, questions = DECISION_QUESTIONS, model = DECISION_CONFIG.model) {
  const h = crypto.createHash('sha256');
  h.update(model); h.update('\u0000');
  h.update(JSON.stringify(questions)); h.update('\u0000');
  h.update(state);
  return h.digest('hex').slice(0, 24);
}

// Esegue una chiamata decision via bl CLI. Ritorna {ok, answers, error}.
// `answers` è normalizzato: {id: {value, probability}} con value tipizzato.
export function callDecision(state, questions, { cfg = DECISION_CONFIG, timeoutMs = 120000, exec = execFile } = {}) {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'decision-')), 'request.json');
  fs.writeFileSync(tmp, JSON.stringify({ state, questions }));
  // Windows: bl è un .cmd → serve la shell. Gli argomenti sono tutti nostri
  // (path temporanei e flag fissi): nessun input utente nella riga di comando.
  const args = ['bl', 'decision', '--config', cfg.configProfile, '--base-url', cfg.baseUrl,
    '--model', cfg.model, '--request-file', tmp, '--output', 'json'];
  const env = {
    ...process.env,
    BAILIAN_CALLER_TYPE: 'script', BAILIAN_CALLER_NAME: 'copilot-vscode',
    BAILIAN_SKILL_NAME: 'bailian-cli',
  };
  return new Promise((resolve) => {
    exec(args.join(' '), { shell: true, timeout: timeoutMs, env, windowsHide: true }, (err, stdout, stderr) => {
      try { fs.rmSync(path.dirname(tmp), { recursive: true, force: true }); } catch { /* best effort */ }
      if (err) {
        const msg = String(stderr || err.message).slice(0, 300);
        resolve({ ok: false, error: msg });
        return;
      }
      try {
        const data = JSON.parse(stdout);
        const answers = normalizeAnswers(data);
        if (!answers || !Object.keys(answers).length) { resolve({ ok: false, error: 'Risposta senza answers: ' + stdout.slice(0, 200) }); return; }
        resolve({ ok: true, answers, raw: data });
      } catch (e) {
        resolve({ ok: false, error: `JSON non parseabile: ${e.message}: ${String(stdout).slice(0, 200)}` });
      }
    });
  });
}

// Normalizza la risposta bl. Formato reale verificato live (decision-model):
//   score  → {score: 0..1, legend: {"0":"basso…","1":"medio…"}, probabilities: {"0":p,…}}
//            il valore è il livello argmax, mappato al nome prima dei ":" della legend.
//   noul   → {noul: p} — p è la probabilità di TRUE (verificato: segnali forti → 0.98).
//   choice → {choice: 'opzione', probabilities: {opzione: p}}
// Tollera anche forme generiche {value/answer, probability}.
export function normalizeAnswers(data) {
  const src = data?.answers || data?.output?.answers || data?.result?.answers || null;
  if (!src || typeof src !== 'object') return null;
  const out = {};
  for (const [id, a] of Object.entries(src)) {
    if (!a || typeof a !== 'object') continue;
    const probs = a.probabilities || a.distribution || null;
    let value = null;
    let probability = null;
    if (a.type === 'noul' && typeof a.noul === 'number') {
      value = a.noul >= 0.5;
      probability = value ? a.noul : 1 - a.noul;
    } else if (a.type === 'score' && probs && a.legend) {
      let best = null, bestP = -1;
      for (const [k, p] of Object.entries(probs)) {
        if (typeof p === 'number' && p > bestP) { best = k; bestP = p; }
      }
      if (best != null) {
        const label = String(a.legend[best] || best);
        value = label.split(':')[0].trim();
        probability = bestP;
      }
    } else {
      value = a.value ?? a.choice ?? a.answer ?? null;
      probability = typeof a.probability === 'number' ? a.probability : null;
      if (probs && typeof probs === 'object') {
        let best = null, bestP = -1;
        for (const [k, p] of Object.entries(probs)) {
          if (typeof p === 'number' && p > bestP) { best = k; bestP = p; }
        }
        if (value == null && best != null) value = best;
        if (probability == null && bestP >= 0) probability = bestP;
        // Se il valore è noto, la sua probabilità specifica vince sull'argmax.
        if (value != null && typeof probs[value] === 'number') probability = probs[value];
      }
    }
    if (typeof value === 'string' && /^(true|false)$/i.test(value)) value = value.toLowerCase() === 'true';
    if (value == null) continue;
    out[id] = { value, probability };
  }
  return out;
}

// Applica il registro decision agli annunci (muta, additivo): ad.decision =
// {bonus, risposte:{id:{value,probability}}, model, data}. Mai penalità, mai
// modifica di esito/esitoSma. Sotto minProbability la risposta è conservata
// ma esclusa dal bonus.
export function applyDecisionRegistry(ad, registro, { cfg = DECISION_CONFIG } = {}) {
  const entry = registro?.[`${ad.portale}:${ad.id}`];
  if (!entry?.answers) return false;
  let bonus = 0;
  const usable = {};
  for (const [id, a] of Object.entries(entry.answers)) {
    const ok = a.probability == null || a.probability >= cfg.minProbability;
    usable[id] = { ...a, sottoSoglia: !ok };
    if (!ok) continue;
    if (id === 'promettente') {
      if (a.value === 'alto') bonus += cfg.bonus.scoreAlto;
      else if (a.value === 'medio') bonus += cfg.bonus.scoreMedio;
    } else if (id === 'trattabile' && a.value === true) bonus += cfg.bonus.trattabileTrue;
    else if (id === 'contatto_prioritario' && a.value === 'subito') bonus += cfg.bonus.privatoTrue;
    // abitabilita_rischio: MAI penalità sul ranking (D2), solo flag di verifica
    // per la UI e per lo stato del modello al run successivo.
    else if (id === 'abitabilita_rischio' && (a.value === 'alto' || a.value === 'medio')) {
      ad.abitabilitaRischioAI = { livello: a.value, probability: a.probability };
    }
  }
  ad.decision = { bonus, risposte: usable, model: entry.model, data: entry.data };
  return true;
}

// Ordinamento per priorità operativa: opportunità affitto → candidati FLIP →
// BIG/SMA → resto. Con `all: true` (default della CLI) si processano TUTTI gli
// annunci con prezzo, in quest'ordine; con max si taglia al sottoinsieme pilot.
export function selectPilotAds(ads, { max = DECISION_CONFIG.pilotMaxAds, all = false } = {}) {
  const prio = (a) => {
    if (a.opportunitaAffitto) return 0;
        if (a.flip?.candidato) return 1;
    if (a.esito === 'Selezionato' || a.esitoSma === 'Selezionato') return 2;
    return 9;
  };
  const pool = ads.filter((a) => (all || prio(a) < 9) && a.prezzo != null)
    .sort((a, b) => prio(a) - prio(b));
  return all ? pool : pool.slice(0, max);
}

export { DECISION_CONFIG, DECISION_QUESTIONS };