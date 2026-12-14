// Configurazione AI per l'interpretazione annunci (pipeline a imbuto).
// MODELLO e PROVIDER parametrici (regole utente 23/11). Quattro provider:
//   --provider chatgpt|ollama|token-plan|deepseek  (env RADAR_AI_PROVIDER, ai-config.json)
//   --model <id>                                   (env RADAR_AI_MODEL, ai-config.json)
// - chatgpt (D60, DEFAULT di esecuzione): abbonamento ChatGPT tramite la CLI
//   Codex in headless (`codex exec`, trasporto in ai-codex.mjs). Nessuna API
//   key, nessuna fatturazione a consumo: consume il plafond del piano.
// - ollama: locale http://localhost:11434/v1, nessuna key, costo token ZERO;
//   i modelli sono i tag locali (es. qwen3.5:4b), elencabili con listOllamaModels.
//   È il FALLBACK automatico di chatgpt (catena in `fallback`).
// - token-plan: Alibaba Token Plan (Qwen/Deepseek ospitati), default qwen3.8-flash.
//   NON è più il default di ESECUZIONE: i termini del piano escludono l'uso
//   non interattivo (script/batch) — vedi DECISIONI.md D60. Resta disponibile
//   esplicitamente (sviluppo interattivo, confronti, emergenze).
// - deepseek: API diretta api.deepseek.com con key dedicata dell'utente.
// Credenziali cloud: MAI nel codice/repo — env RADAR_AI_API_KEY/DASHSCOPE_API_KEY
// o ~/.bailian/config.json (token-plan); env DEEPSEEK_API_KEY/RADAR_DEEPSEEK_API_KEY
// o ~/.radar-ai.json {"deepseekApiKey": "..."} (deepseek). Tutti fuori dal repo.
// Per chatgpt: ~/.codex/auth.json (gestito dalla CLI `codex login`), letto SOLO
// per leggere auth_mode/tokens, mai stampato né copiato nel repo.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { resolveCodexBin } from './ai-codex.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Modello Codex: 'default' = quello di ~/.codex/config.toml (scelta dell'utente),
// nessun -m passato alla CLI. Gli altri sono id noti, verificati a mano.
export const CODEX_MODELS = ['default', 'gpt-6.1-sol', 'gpt-6.1', 'gpt-6-codex'];
export const CODEX_DEFAULT_TIMEOUT_MS = 180000;
export const CODEX_DEFAULT_VISION_TIMEOUT_MS = 240000;

// Catena di fallback per provider (D60). Solo chatgpt degrada: il Token Plan
// non deve ricevere traffico batch, deepseek è a consumo e ollama è già
// l'ultimo anello. `none` in ai-config.json disattiva la catena.
const FALLBACK_DEFAULT = { chatgpt: ['ollama'], 'token-plan': [], deepseek: [], ollama: [] };

// Stato dell'autenticazione Codex, SOLO per decidere se il provider è usabile.
// Ritorna { authMode, hasTokens, hasApiKey }: nessun valore sensibile esce da qui.
export function codexAuthInfo() {
  try {
    const p = path.join(os.homedir(), '.codex', 'auth.json');
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    return {
      authMode: String(j.auth_mode || ''),
      hasTokens: Boolean(j.tokens && j.tokens.access_token),
      hasApiKey: Boolean(j.OPENAI_API_KEY),
    };
  } catch {
    return { authMode: '', hasTokens: false, hasApiKey: false };
  }
}

// Modelli consentiti sul Token Plan. ECO per estrazione/classificazione;
// qwen4-max-preview solo su richiesta esplicita (costo maggiore).
export const AI_MODELS = [
  'qwen3.8-flash',
  'qwen3.8-max',
  'qwen4-max-preview',
  'deepseek-v4.1-flash-1017',
  'deepseek-v4-pro-0813',
];

export const OLLAMA_DEFAULT_URL = 'http://localhost:11434/v1';

// Modelli vision per Ollama locale (analisi foto affitti). Primo = default:
// qwen3.5:4b è già installato, capability "vision" verificata live 08/12/2026
// (JSON valido, ~64 s/foto su Iris Xe). Gli altri sono alternative da pullare.
// loadAiConfig non valida i modelli ollama: questi tag passano senza modifiche.
export const VISION_MODELS = ['qwen3.5:4b', 'qwen2.5vl:7b', 'llava:7b', 'minicpm-v'];

// Modelli vision CLOUD del Token Plan (Visual Understanding). Benchmark
// accuratezza 08/12 (3 annunci reali × 4 task, files/bench-vision-results.json):
// qwen4-max il più accurato (evidenze specifiche: graniglia, elettrodomestici
// a incasso, distorsione grandangolare; unico difetto camere=0 da foto parziale
// corretto nel prompt del task). deepseek-flash veloce ma ha scambiato un
// terrazzo per balcone; glm-5.4 buono ma 2× HTTP 400 e ~15-35 s/chiamata.
// REGOLA UTENTE 08/12: "il visual più accurato, non il più veloce od economico"
// → default qwen4-max. ~450-560 token in + ~200-250 out (thinking incluso:
// aiVisionJson usa max_tokens 2048 per il cloud).
export const VISION_CLOUD_MODELS = ['qwen4-max', 'deepseek-v4.1-flash-1017', 'glm-5.4'];

// Modelli dell'API diretta Deepseek (key dedicata, distinta dal Token Plan).
export const DEEPSEEK_MODELS = ['deepseek-chat', 'deepseek-reasoner'];
export const DEEPSEEK_DEFAULT_URL = 'https://api.deepseek.com';

// Modelli locali installati (discovery, per --list-models). Ritorna [] se
// Ollama non è attivo: mai throw, la configurazione resta usabile offline.
export async function listOllamaModels(baseUrl = OLLAMA_DEFAULT_URL) {
  try {
    const root = baseUrl.replace(/\/v1\/?$/, '');
    const resp = await fetch(`${root}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (!resp.ok) return [];
    const j = await resp.json();
    return (j.models || []).map((m) => m.name);
  } catch {
    return [];
  }
}

export function loadAiConfig({ model = null, provider = null } = {}) {
  let fileCfg = {};
  try { fileCfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'ai-config.json'), 'utf8')); } catch { /* assente = default */ }
  const prov = provider || process.env.RADAR_AI_PROVIDER || fileCfg.provider || 'chatgpt';
  const shared = {
    provider: prov,
    maxCallsPerRun: fileCfg.maxCallsPerRun ?? 60,
    minConfidence: fileCfg.minConfidence ?? 0.8,
    // D60: catena di fallback dichiarata qui, così ogni chiamante (script,
    // run-all, test) degrada allo stesso modo senza duplicare la regola.
    fallbackProviders: Array.isArray(fileCfg.fallback?.[prov]) ? fileCfg.fallback[prov] : (FALLBACK_DEFAULT[prov] || []),
    fallbackModel: fileCfg.ollamaModel || 'qwen3.5:4b',
  };
  if (prov === 'chatgpt') {
    // Nessuna API key: la CLI usa ~/.codex/auth.json (abbonamento ChatGPT).
    const bin = resolveCodexBin();
    const auth = codexAuthInfo();
    const mdl = model || process.env.RADAR_AI_MODEL || fileCfg.chatgptModel || 'default';
    // enabled = binario presente + autenticazione non a consumo (chatgpt) o
    // API key esplicita. Una auth_mode "apikey" sarebbe fatturazione separata:
    // la accettiamo solo se l'utente ha davvero esportato OPENAI_API_KEY.
    const authOk = auth.hasTokens && auth.authMode === 'chatgpt';
    return {
      ...shared,
      model: mdl,
      apiKey: '',
      baseUrl: '',
      bin,
      reasoningEffort: fileCfg.chatgptReasoningEffort || null,
      timeoutMs: fileCfg.chatgptTimeoutMs ?? CODEX_DEFAULT_TIMEOUT_MS,
      visionTimeoutMs: fileCfg.chatgptVisionTimeoutMs ?? CODEX_DEFAULT_VISION_TIMEOUT_MS,
      // Il plafond ChatGPT è a finestra (5 h): tetto esplicito per run, molto
      // più basso di maxCallsPerRun perché ogni chiamata costa ~20k token di
      // contorno della CLI (misurato 09/12).
      chatgptMaxCallsPerRun: fileCfg.chatgptMaxCallsPerRun ?? 25,
      authMode: auth.authMode,
      enabled: Boolean(bin && (authOk || auth.hasApiKey)),
      detail: bin ? (authOk ? '' : `codex non autenticato su ChatGPT (auth_mode: ${auth.authMode || 'assente'})`) : 'codex CLI non trovata',
    };
  }
  if (prov === 'ollama') {
    const baseUrl = process.env.RADAR_AI_BASE_URL || fileCfg.ollamaBaseUrl || OLLAMA_DEFAULT_URL;
    const mdl = model || process.env.RADAR_AI_MODEL || fileCfg.ollamaModel || 'qwen3.5:4b';
    return { ...shared, model: mdl, apiKey: '', baseUrl, enabled: Boolean(baseUrl) };
  }
  if (prov === 'deepseek') {
    let home = {};
    try { home = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.radar-ai.json'), 'utf8')); } catch { /* assente */ }
    const apiKey = process.env.RADAR_DEEPSEEK_API_KEY || process.env.DEEPSEEK_API_KEY || home.deepseekApiKey || '';
    const baseUrl = process.env.RADAR_DEEPSEEK_BASE_URL || fileCfg.deepseekBaseUrl || DEEPSEEK_DEFAULT_URL;
    const mdl = model || process.env.RADAR_AI_MODEL || fileCfg.deepseekModel || 'deepseek-chat';
    return { ...shared, model: mdl, apiKey, baseUrl, enabled: Boolean(apiKey && baseUrl) };
  }
  let tp = {};
  try {
    const bl = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.bailian', 'config.json'), 'utf8'));
    tp = bl[bl.active_config] || bl['token-plan'] || {};
  } catch { /* CLI bl non configurata */ }
  const apiKey = process.env.RADAR_AI_API_KEY || process.env.DASHSCOPE_API_KEY || tp.api_key || '';
  const baseUrl = process.env.RADAR_AI_BASE_URL || tp.base_url || '';
  const mdl = model || process.env.RADAR_AI_MODEL || fileCfg.model || 'qwen3.8-flash';
  return { ...shared, model: mdl, apiKey, baseUrl, enabled: Boolean(apiKey && baseUrl) };
}