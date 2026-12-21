// Analisi FOTO degli affitti via AI vision.
// Uso: node ai-affitto-vision.mjs [--provider chatgpt|ollama] [--model default|qwen3.5:4b]
//      [--dry-run] [--id <portale:id>] [--max 30]
// Default provider chatgpt (D60: abbonamento via CLI Codex, nessuna API key,
// nessuna fatturazione a consumo) con fallback automatico su Ollama locale.
// Passa a `--provider ollama` per forzare il locale offline.
// Selezione a imbuto: solo affitti con foto, non già nel registro, e con un
// segnale testuale debole OPPURE canone €/m² basso. La soglia €/m² < 9 è un
// PRE-FILTRO ECONOMICO per non pagare vision su tutto, NON un giudizio
// sull'immobile: il giudizio arriva solo dalle foto, con confidence fail-closed.
// Esito in affitti-vision.json SOLO se confidence >= 0.6 (D2: sotto soglia
// nessuna scrittura, l'annuncio resta "da verificare").

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectAffitto } from './core/filters.mjs';
import { aiVisionJson, visionCacheKey, loadCacheD1, saveCacheD1 } from './core/ai.mjs';
import { loadAiConfig, VISION_MODELS } from './core/ai-config.mjs';
import { loadRegistro, flushRegistro } from './core/registri.mjs';
import { listProfileOutputFiles } from './core/output-files.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const getOpt = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const PROVIDER = getOpt('--provider', 'chatgpt');
const MODEL = getOpt('--model', PROVIDER === 'ollama' ? VISION_MODELS[0] : 'default');
const DRY = args.includes('--dry-run');
const ONLY_ID = getOpt('--id', null);
const PROFILE = getOpt('--profile', null);
const MAX = Number(getOpt('--max', '30')) || 30;
const MIN_CONF = 0.6; // soglia fissa, come da brief (ai-lead-privati usa cfg.minConfidence)

function latestJson(dir) {
  const out = path.join(__dirname, dir, 'output');
  if (!fs.existsSync(out)) return null;
  return listProfileOutputFiles(out, PROFILE)[0]?.path ?? null;
}

const DIRS = fs.readdirSync(__dirname).filter((d) => {
  try { return fs.statSync(path.join(__dirname, d)).isDirectory() && fs.existsSync(path.join(__dirname, d, 'adapter.mjs')); } catch { return false; }
});

// D38: registro affitti-vision su D1 (fail-closed: load che lancia = script fermo).
const registro = await loadRegistro('affitti_vision');

// Segnale testuale debole di immobile datato (pre-filtro, non giudizio).
const SEGNALI = /ristruttur|datat|anni\s*['’]?(60|70|80)|original|ammodern|lavori/i;

// fotoLista (max 3, campo nuovo degli adapter) con fallback sulla copertina.
function fotoDi(ad) {
  const lista = Array.isArray(ad.fotoLista) ? ad.fotoLista : [];
  const urls = [...lista, ad.foto].filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u));
  return [...new Set(urls)];
}

const candidates = [];
for (const dir of DIRS) {
  const f = latestJson(dir);
  if (!f) continue;
  const id = dir === 'immobiliare.it' ? 'immobiliare' : dir;
  const ads = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const a of ads) {
    if (!detectAffitto(a)) continue;
    const ad = { ...a, portale: id };
    const key = `${id}:${a.id}`;
    if (ONLY_ID && key !== ONLY_ID) continue;
    if (registro[key]) continue; // già analizzato con esito valido: non ripagare
    const foto = fotoDi(ad);
    if (!foto.length) continue;
    const testo = `${ad.titolo || ''} ${ad.descrizione || ''}`;
    const debole = SEGNALI.test(testo);
    // €/m² < 9 solo con superficie plausibile (> 15 m²): pre-filtro economico.
    const economico = ad.superficieMq > 15 && ad.prezzo > 0 && ad.prezzo / ad.superficieMq < 9;
    if (!debole && !economico) continue;
    candidates.push({ ad, key, foto, motivo: debole ? 'segnale testuale' : 'canone €/m² basso' });
  }
}

console.log(`Candidati (affitti con foto + segnale debole, non in registro): ${candidates.length}`);
if (DRY) {
  for (const c of candidates) console.log(`[${c.key}] ${c.motivo} — foto: ${c.foto.slice(0, 2).join(' , ')}`);
  console.log(`--dry-run: nessuna chiamata. Provider: ${PROVIDER}; modello: ${MODEL}; budget: ${MAX}`);
  process.exit(0);
}
if (!candidates.length) { console.log('Niente da fare.'); process.exit(0); }

const cfg = loadAiConfig({ model: MODEL, provider: PROVIDER });
if (!cfg.enabled) {
  // D60: un fallback utilizzabile non ferma la fase, la degrada (il dettaglio
  // dice se manca la CLI o se l'autenticazione non è dell'abbonamento ChatGPT).
  const fb = (cfg.fallbackProviders || []).find((p) => loadAiConfig({ provider: p }).enabled);
  if (fb) {
    console.log(`[vision] ${PROVIDER} non utilizzabile (${cfg.detail || 'motivo sconosciuto'}) → fallback ${fb}.`);
  } else {
    console.log(`[vision] configurata male (${cfg.detail || 'base URL assente'}): salto, nessun costo.`);
    process.exit(0);
  }
}

const SYSTEM = 'Sei un analista immobiliare. Dalle foto dell\'appartamento giudica se l\'immobile appare DATATO/DA RISTRUTTURARE (arredi e finiture anni \'60-\'80, pavimenti/rivestimenti originali, cucina/bagno vecchi, muri segnati). Rispondi SOLO JSON: {"datato": true|false|null, "confidence": 0.0-1.0, "evidenza": "<max 15 parole su cosa si vede>"}. datato=null se le foto non permettono di decidere (solo esterni, foto troppo piccole). NON dedurre dal prezzo.';

const cache = await loadCacheD1();
let analizzati = 0, datati = 0, sottoSoglia = 0, errori = 0, hits = 0, calls = 0;

for (const { ad, key, foto, motivo } of candidates) {
  const urls = foto.slice(0, 2); // max 2 foto per annuncio
  const ckey = visionCacheKey(ad, urls, 'datato', cfg.model, cfg.provider, SYSTEM);
  let entry = cache[ckey];
  if (entry) {
    hits++;
  } else {
    if (calls >= MAX) {
      console.log(`[vision] budget ${MAX} chiamate raggiunto: resto non valutato (da verificare).`);
      break;
    }
    const userText = `Annuncio di affitto (${ad.comune || '?'}, ${ad.superficieMq ?? '?'} m²). Foto allegate: giudica solo da ciò che si vede.`;
    const r = await aiVisionJson(cfg, SYSTEM, userText, urls, { log: console.log, maxImages: 2 });
    calls++;
    if (!r.ok) {
      errori++;
      console.log(`[vision] ${key}: ${r.error}`);
      if (/HTTP 40[13]/.test(r.error)) { console.log('[vision] credenziali rifiutate: STOP.'); break; }
      continue;
    }
    analizzati++;
    entry = {
      data: r.data,
      confidence: typeof r.data.confidence === 'number' ? r.data.confidence : null,
      foto: r.imagesUsed || urls,
      model: r.model || cfg.model,
      provider: r.provider || cfg.provider,
      data_ai: new Date().toISOString().slice(0, 10),
    };
    cache[ckey] = entry;
    // Pausa gentile tra chiamate (spirito D4, anche se locale).
    await new Promise((r2) => setTimeout(r2, 400));
  }
  const conf = entry.confidence ?? 0;
  const val = entry.data?.datato;
  if (conf >= MIN_CONF && (val === true || val === false)) {
    registro[key] = {
      datato: val,
      confidence: conf,
      evidenza: String(entry.data.evidenza || '').slice(0, 120),
      data: entry.data_ai,
      model: entry.model,
      provider: entry.provider,
      foto: entry.foto,
    };
    if (val === true) datati++;
    console.log(`[ok] ${key}: datato=${val} (conf ${conf}) — ${entry.data.evidenza || ''}`);
  } else {
    sottoSoglia++;
    console.log(`[??] ${key}: confidence ${conf} < ${MIN_CONF} o esito nullo → nessuna scrittura (D2)`);
  }
}

await saveCacheD1(cache);
await flushRegistro('affitti_vision', registro);
console.log(`\nRiepilogo: candidati ${candidates.length}, analizzati ${analizzati} (${hits} cache hit), datati ${datati}, sotto soglia ${sottoSoglia}, errori ${errori}, chiamate ${calls}.`);
console.log('Registro: D1 store \'affitti_vision\'. Ora: node build-site.mjs per propagare al sito.');