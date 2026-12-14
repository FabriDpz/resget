// ---------------------------------------------------------------------------
// Trasporto AI sull'ABBONAMENTO ChatGPT tramite la CLI Codex (`codex exec`).
// `codex exec` è la modalità NON interattiva prevista dal prodotto (--json,
// -o, --output-schema, prompt da stdin): quindi è utilizzabile da script.
// Nessuna API key: riusa l'autenticazione dell'abbonamento in ~/.codex
// (auth.json con auth_mode "chatgpt"), NON una fatturazione a consumo.
//
// Perché esiste (DECISIONI.md D60): i termini del Token Plan Alibaba escludono
// l'uso non interattivo (script, batch, backend applicativo). Il plafond qui
// consumato è quello del piano ChatGPT (finestra 5 ore / settimanale), quindi
// aiBatch limita le chiamate (chatgptMaxCallsPerRun) e la catena degrada su
// Ollama locale: il costo marginale resta zero in entrambi i casi.
//
// Contratto identico ad aiJson/aiVisionJson: {ok, data|error, usage, provider}
// e MAI throw verso il chiamante.
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

// Percorsi noti dell'installer ufficiale (Windows) + PATH. La risoluzione è
// sincrona e avviene una volta sola: loadAiConfig è sincrona.
const KNOWN_WIN = [
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'),
];
let binCache = null;
let binResolved = false;

export function resolveCodexBin() {
  if (binResolved) return binCache;
  binResolved = true;
  const env = String(process.env.RADAR_CODEX_BIN || '').trim();
  if (env) { binCache = fs.existsSync(env) ? env : null; return binCache; }
  for (const p of KNOWN_WIN) {
    if (p && fs.existsSync(p)) { binCache = p; return binCache; }
  }
  // spawn() su Windows non applica PATHEXT: risolvo l'eseguibile da `where`.
  const w = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['codex'], { encoding: 'utf8', windowsHide: true });
  const first = String(w.stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean);
  binCache = first && fs.existsSync(first) ? first : null;
  return binCache;
}

// Test offline: forza una nuova risoluzione dopo aver cambiato env/path.
export function resetCodexBinCache() {
  binResolved = false;
  binCache = null;
}

// JSON tollerante: i modelli a volte incapsulano l'oggetto in testo/markdown.
// Ritorna null se non c'è un oggetto JSON valido.
export function parseJsonLoose(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  try { return JSON.parse(s); } catch { /* prova il primo blocco */ }
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

// Usage dell'ultimo turno dallo stream JSONL di `codex exec --json`, mappato
// sulla forma OpenAI ({prompt_tokens, completion_tokens}) usata da aiBatch.
function lastUsage(jsonl) {
  let u = null;
  for (const line of String(jsonl || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const j = JSON.parse(t);
      if (j.type === 'turn.completed' && j.usage) u = j.usage;
    } catch { /* riga parziale */ }
  }
  if (!u) return null;
  return {
    prompt_tokens: u.input_tokens || 0,
    completion_tokens: u.output_tokens || 0,
    reasoning_tokens: u.reasoning_output_tokens || 0,
    cached_tokens: u.cached_input_tokens || 0,
  };
}

// Ultimo messaggio dell'agente dallo stream JSONL (fallback se -o manca).
function lastAgentMessage(jsonl) {
  let text = '';
  for (const line of String(jsonl || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const j = JSON.parse(t);
      if (j.type === 'item.completed' && j.item?.type === 'agent_message' && j.item.text) text = j.item.text;
    } catch { /* riga parziale */ }
  }
  return text;
}

// Immagini data URL → file temporanei (codex exec accetta solo file locali).
export function materializeImages(dataUrls, dir) {
  const files = [];
  (dataUrls || []).forEach((u, i) => {
    const m = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(String(u || ''));
    if (!m) return;
    const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase().replace(/[^a-z0-9]/g, '');
    const f = path.join(dir, `img${i}.${ext}`);
    fs.writeFileSync(f, Buffer.from(m[2], 'base64'));
    files.push(f);
  });
  return files;
}

// Una esecuzione del CLI. Ritorna {ok, text, usage, error}; mai throw.
export function runCodex({ prompt, imageFiles = [], timeoutMs = 180000, model = null, reasoningEffort = null, subscriptionOnly = false, spawnFn = spawn }) {
  return new Promise((resolve) => {
    const bin = resolveCodexBin();
    if (!bin) {
      resolve({ ok: false, error: 'codex CLI non trovata (installa Codex o imposta RADAR_CODEX_BIN)' });
      return;
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-codex-'));
    const cleanup = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } };
    const outFile = path.join(dir, 'last-message.txt');
    const args = ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '-s', 'read-only', '-C', dir, '-o', outFile];
    if (model && model !== 'default') args.push('-m', model);
    if (reasoningEffort) args.push('-c', `model_reasoning_effort="${reasoningEffort}"`);
    for (const f of imageFiles) args.push('-i', f);
    args.push('-');

    if (subscriptionOnly) args.push('-c', 'model_provider="openai"', '-c', 'forced_login_method="chatgpt"');
    const childEnv = { ...process.env };
    if (subscriptionOnly) { delete childEnv.OPENAI_API_KEY; delete childEnv.CODEX_API_KEY; }
    let child;
    try {
      child = spawnFn(bin, args, { cwd: dir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: childEnv });
    } catch (e) {
      cleanup();
      resolve({ ok: false, error: String(e.message || e) });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      try { child.kill(); } catch { /* già uscito */ }
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.stdin.on('error', () => { /* il figlio può chiudere stdin presto */ });
    child.stdin.end(String(prompt || ''));
    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ ok: false, error: String(e.message || e) });
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let text = '';
      try { text = fs.readFileSync(outFile, 'utf8').trim(); } catch { /* -o assente */ }
      if (!text) text = lastAgentMessage(stdout);
      const usage = lastUsage(stdout);
      cleanup();
      if (signal) { resolve({ ok: false, error: 'timeout' }); return; }
      if (code !== 0) {
        const detail = (stderr || text || '').replace(/\s+/g, ' ').slice(-300);
        resolve({ ok: false, error: `codex exit ${code}: ${detail || 'nessun dettaglio'}` });
        return;
      }
      resolve({ ok: true, text, usage });
    });
  });
}

// Chiamata JSON vincolata (equivalente di aiJson per il provider chatgpt).
export async function codexJson(cfg, system, user, { log = () => {}, timeoutMs = null, maxTokens = null } = {}) {
  const limit = maxTokens ? `\nVincolo: la risposta deve stare entro ~${Math.max(40, Math.round(maxTokens * 3))} caratteri.` : '';
  const prompt = `${system}\n\n---\n${user}\n\nRispondi SOLO con un oggetto JSON valido: niente markdown, niente testo fuori dal JSON.${limit}`;
  const r = await runCodex({
    prompt,
    timeoutMs: timeoutMs || cfg.timeoutMs || 180000,
    model: cfg.model,
    reasoningEffort: cfg.reasoningEffort || null,
    subscriptionOnly: cfg.subscriptionOnly === true,
  });
  if (!r.ok) { log(`[ai-codex] ${r.error}`); return { ok: false, error: r.error }; }
  const data = parseJsonLoose(r.text);
  if (!data) return { ok: false, error: `JSON non valido: ${String(r.text).slice(0, 120)}` };
  return { ok: true, data, usage: r.usage, provider: 'chatgpt', model: cfg.model };
}

// Vision (equivalente di aiVisionJson per il provider chatgpt): le immagini
// arrivano come data URL e vengono materializzate in file temporanei.
export async function codexVision(cfg, system, userText, imageDataUrls, { log = () => {}, timeoutMs = null, maxTokens = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-codex-img-'));
  try {
    const imageFiles = materializeImages(imageDataUrls, dir);
    if (!imageFiles.length) return { ok: false, error: 'nessuna immagine utilizzabile' };
    const limit = maxTokens ? `\nVincolo: la risposta deve stare entro ~${Math.max(40, Math.round(maxTokens * 3))} caratteri.` : '';
    const prompt = `${system}\n\n---\n${userText}\n\nLe ${imageFiles.length} immagini sono allegate in ordine.`
      + `\nRispondi SOLO con un oggetto JSON valido: niente markdown, niente testo fuori dal JSON.${limit}`;
    const r = await runCodex({
      prompt,
      imageFiles,
      timeoutMs: timeoutMs || cfg.visionTimeoutMs || cfg.timeoutMs || 240000,
      model: cfg.model,
      reasoningEffort: cfg.reasoningEffort || null,
    });
    if (!r.ok) { log(`[ai-codex] ${r.error}`); return { ok: false, error: r.error }; }
    const data = parseJsonLoose(r.text);
    if (!data) return { ok: false, error: `JSON non valido: ${String(r.text).slice(0, 120)}` };
    return { ok: true, data, usage: r.usage, provider: 'chatgpt', model: cfg.model };
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}
