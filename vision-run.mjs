// ---------------------------------------------------------------------------
// FASE VISION — scarica foto/PDF di TUTTI gli annunci raccolti e li analizza:
// rendering vs foto vere, stato reale, camere da planimetria, dotazioni,
// qualità annuncio, brochure PDF.
// Provider DEFAULT = chatgpt (D60): abbonamento ChatGPT via CLI Codex in
// headless, nessuna API key e nessuna fatturazione a consumo. Se Codex manca o
// fallisce, la catena `fallbackProviders` (ai-config.json) degrada su Ollama
// locale. `--provider token-plan` resta disponibile ESPLICITAMENTE ma non è più
// il default: i termini del Token Plan escludono l'uso non interattivo.
// Vantaggio collaterale: gpt-6.1-sol è risultato più accurato di qwen4-max nel
// benchmark 08/12 (evidenze più specifiche, nessun terrazzo scambiato per
// balcone) e il costo marginale è zero in entrambi i percorsi.
// Gira DOPO la fase radar (run-all.mjs la avvia in coda, --no-vision per
// saltarla) oppure standalone:
// Uso: npm run vision [-- [--max-ads N] [--max-minutes M] [--id p:id]
//      [--only-download] [--purge-dry-run] [--provider chatgpt|ollama|token-plan]
//      [--model <id>] [--tasks id,id] [--concurrency N]]
// Parallelismo: --concurrency N annunci in volo (default 6; 1 con Ollama:
// la GPU locale è una sola). Sono chiamate al modello, non scraping: nessun
// impatto sulla policy D4 dei portali.
// Flusso per annuncio: ensureMedia (archivio permanente) → task vision con
// cache ai-cache.json → registro vision-registro.json (confidence fail-closed).
// Il gate "rendering" blocca stato/camere/dotazioni sulle foto non autentiche.
// A fine run: pulizia media non più referenziati (3 run) + orfani (30 giorni).
// Pensato per girare ore: budget chiamate E budget tempo, salvataggio dopo
// ogni annuncio (interrompibile, si riprende dalla cache senza ripagare).
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadAiConfig, VISION_MODELS, VISION_CLOUD_MODELS, listOllamaModels } from './core/ai-config.mjs';
import { aiVisionJson, visionCacheKey } from './core/ai.mjs';
import { openRegistro } from './core/registri.mjs';
import { fetchMarksSnapshot, marksIndex, matchMarcato } from './core/marks-snapshot.mjs';
import { ensureMedia, collectReferencedUrls, purgeMedia, isPdf } from './core/media.mjs';
import { visionReadyImage, trovitOwnPhotos } from './core/media-normalize.mjs';
import { VISION_TASKS } from './core/vision-tasks.mjs';
import { pdfToImages } from './core/pdf.mjs';
import { detectAffitto } from './core/filters.mjs';
import { settingsEnv } from './core/settings.mjs';
import { latestPortalOutput, latestProfilePortalOutput } from './core/output-files.mjs';
import { isProfileId } from './core/profiles.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const getOpt = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
// D64: --profile <id> limita la vision all'archivio del profilo (output e media).
const PROFILE_ID = getOpt('--profile', process.env.RADAR_PROFILE_ID || null);
if (PROFILE_ID && !isProfileId(PROFILE_ID)) {
  console.error(`[profilo] id non valido: ${PROFILE_ID} (atteso [a-z][a-z0-9-]{1,31}). Esco.`);
  process.exit(1);
}
// Archivio unico (D64): nessuna cartella per profilo, il profilo va nel nome
// dei file di output e nel manifest dei media.
const MEDIA_ROOT = __dirname;
// Provider vision: chatgpt (DEFAULT, abbonamento via Codex headless) oppure
// ollama (locale, ~60-100 s, costo zero) o token-plan (solo esplicito).
// --model sceglie il modello nel provider attivo.
const PROVIDER = getOpt('--provider', 'chatgpt');
const MODEL = getOpt('--model', PROVIDER === 'chatgpt' ? 'default' : PROVIDER === 'ollama' ? VISION_MODELS[0] : VISION_CLOUD_MODELS[0]);
const ONLY_ID = getOpt('--id', null);
const MAX_ADS = Number(getOpt('--max-ads', '0')) || Infinity;
const MAX_MINUTES = Number(getOpt('--max-minutes', '480')) || 480; // 8h di default
const ONLY_DOWNLOAD = args.includes('--only-download');
const PURGE_DRY = args.includes('--purge-dry-run');
const TASKS_FILTER = (getOpt('--tasks', '') || '').split(',').filter(Boolean);
const CONCURRENCY = Math.max(1, Number(getOpt('--concurrency', PROVIDER === 'ollama' ? '1' : PROVIDER === 'chatgpt' ? '3' : '6')) || 1);
// --refresh [portali]: ignora gli esiti in registro (ri-guarda le foto dopo un
// fix dell'adapter). Con lista (`--refresh trovit,idealista`) solo quei portali.
// La cache per URL+task resta: una foto già vista con lo stesso modello non si
// ripaga. Default: registro autorevole.
const REFRESH = args.includes('--refresh');
const REFRESH_PORTALS = (getOpt('--refresh', '') || '').split(',').map((s) => s.trim()).filter((s) => s && !s.startsWith('--'));
const MIN_CONF = 0.6; // registrazione esito (l'applicazione ai campi ha soglie più alte)
// D38: registro vision su D1 (fail-closed: load che lancia = script fermo).
const sReg = openRegistro('vision');
// Cache ai-cache su D1: store incrementale per chiave (flush solo delle mutate).
const sCache = openRegistro('ai_cache');
// Serializzazione dei flush: i worker restano paralleli sulle chiamate di rete,
// solo le scritture D1 sono in catena di promesse (un flush alla volta).
let flushChain = Promise.resolve();
function queueFlush(store) {
  const run = flushChain.then(() => store.flush(), () => store.flush());
  flushChain = run.catch(() => {});
  return run;
}

// Ultimo JSON per mtime, non per nome (stesso fix di run-all/decision-pilot:
// uno scrape parziale può avere stamp nel nome più recente ma mtime minore).
const latestJson = (portal) => (PROFILE_ID
  ? latestProfilePortalOutput(__dirname, portal, PROFILE_ID)
  : latestPortalOutput(__dirname, portal));

// Tutti gli annunci dell'ultimo run di ogni portale (dedup per portale:id).
// immobiliare.it è uno scraper standalone (niente adapter.mjs): incluso per
// nome, altrimenti i suoi 37 annunci non venivano MAI visti dalla vision.
const DIRS = fs.readdirSync(__dirname).filter((d) => {
  try {
    if (!fs.statSync(path.join(__dirname, d)).isDirectory()) return false;
    return fs.existsSync(path.join(__dirname, d, 'adapter.mjs'))
      || (d === 'immobiliare.it' && fs.existsSync(path.join(__dirname, d, 'scrape.mjs')));
  } catch { return false; }
});
const allAds = [];
const seen = new Set();
for (const dir of DIRS) {
  const f = latestJson(dir);
  if (!f) continue;
  const id = dir === 'immobiliare.it' ? 'immobiliare' : dir;
  let ads = [];
  try { ads = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
  for (const a of ads) {
    const key = `${id}:${a.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    allAds.push({ ...a, portale: id });
  }
}

// Ordine di lavoro: prima i candidati operativi (affitti, stati da ristrutturare,
// economici), poi il resto. Chi ha già tutti i task in registro va in coda.
let registro = await sReg.load();
if (REFRESH) {
  // Gli esiti vecchi (foto logo/scarse) non devono fare da gate: si cancellano
  // dal registro e si rifanno. La cache foto+modello evita i doppi costi.
  const before = Object.keys(registro).length;
  for (const k of Object.keys(registro)) {
    const portal = k.split(':')[0];
    if (!REFRESH_PORTALS.length || REFRESH_PORTALS.includes(portal)) { delete registro[k]; sReg.delete(k); }
  }
  await queueFlush(sReg);
  console.log(`--refresh${REFRESH_PORTALS.length ? ` (${REFRESH_PORTALS.join(',')})` : ''}: ${before - Object.keys(registro).length} esiti ignorati (la cache per foto resta valida).`);
}
const tasks = VISION_TASKS.filter((t) => !TASKS_FILTER.length || TASKS_FILTER.includes(t.id));
const priority = (a) => {
  if (detectAffitto(a)) return 0;
  if (/ristruttur|datat|original|da sistemare/i.test(`${a.stato} ${a.descrizione}`.slice(0, 2000))) return 1;
  if (a.prezzo != null && a.superficieMq > 15 && a.prezzo / a.superficieMq < 1800 && !detectAffitto(a)) return 2;
  return 3;
};
const done = (a) => {
  const r = registro[`${a.portale}:${a.id}`];
  return r && tasks.every((t) => t.id === 'pdf-brochure' || r[t.id]);
};
// Ponte marks (D38): gli annunci già scartati/visitati dal PO non si
// rianalizzano (nessuna eccezione ribasso: il runner l'ha già riaperto a
// monte). Snapshot UNA lettura, fail-open: assente = si analizza tutto.
// Ambiente: override esplicito RADAR_MARKS_ENV, altrimenti settingsEnv().
const marksSnap = await fetchMarksSnapshot(settingsEnv(process.env.RADAR_MARKS_ENV));
const marksIdx = marksSnap ? marksIndex(marksSnap) : null;
let skipMarcati = 0;
const candidates = allAds
  .filter((a) => !ONLY_ID || `${a.portale}:${a.id}` === ONLY_ID)
  .filter((a) => {
    if (marksIdx && matchMarcato(marksIdx, a)) { skipMarcati++; return false; }
    return true;
  })
  .sort((a, b) => (done(a) - done(b)) || (priority(a) - priority(b)));
if (skipMarcati) console.log(`[marks] ${skipMarcati} annunci scartati/visitati esclusi dall'analisi vision (D38)`);

console.log(`Annunci totali: ${allAds.length}; da processare: ${candidates.filter((a) => !done(a)).length}; task: ${tasks.map((t) => t.id).join(', ')}`);
console.log(`Modello: ${MODEL} (${PROVIDER}). Budget: ${MAX_ADS === Infinity ? 'illimitato' : MAX_ADS} annunci, ${MAX_MINUTES} minuti. Concorrenza: ${CONCURRENCY} annunci.`);

const cfg = loadAiConfig({ model: MODEL, provider: PROVIDER });
if (!ONLY_DOWNLOAD) {
  if (PROVIDER === 'ollama') {
    const models = await listOllamaModels();
    if (!models.length) { console.log('Ollama non raggiungibile su localhost:11434: avvialo prima (ollama serve). STOP.'); process.exit(1); }
    if (!models.includes(MODEL)) { console.log(`Modello ${MODEL} non installato. Disponibili: ${models.join(', ')}. Usa --model o ollama pull. STOP.`); process.exit(1); }
  } else if (!cfg.enabled) {
    // chatgpt: il dettaglio dice se manca la CLI o se l'autenticazione non è
    // dell'abbonamento (auth_mode "chatgpt"), evitando di spendere su API key.
    // D60: se un fallback della catena è utilizzabile NON ci si ferma — si
    // degrada (con avviso esplicito), come fa run-all.mjs.
    const fb = (cfg.fallbackProviders || []).find((p) => loadAiConfig({ provider: p }).enabled);
    if (fb) {
      console.log(`[vision] ${PROVIDER} non utilizzabile (${cfg.detail || 'motivo sconosciuto'}) → fallback ${fb}.`);
    } else {
      console.log(PROVIDER === 'chatgpt'
        ? `Codex non utilizzabile: ${cfg.detail || 'motivo sconosciuto'}. Esegui \`codex login\` (abbonamento ChatGPT) oppure --provider ollama. STOP.`
        : 'Token Plan non configurato (chiave/base URL assenti: `bl auth status --config token-plan`). STOP. Oppure --provider ollama per il locale.');
      process.exit(1);
    }
  }
}

const cache = await sCache.load();
const t0 = Date.now();
const budgetOk = () => (Date.now() - t0) < MAX_MINUTES * 60000;
const stats = { ads: 0, download: 0, calls: 0, hits: 0, errors: 0, rendering: 0, pdfPages: 0 };
let processed = 0;
let fatalAuth = false; // HTTP 401/403: ferma tutti i worker, non solo uno
let budgetLogged = false;

async function processAd(ad) {
  const key = `${ad.portale}:${ad.id}`;
  const entry = (registro[key] = registro[key] || {});

  // 1. Archivio media locale (cache permanente per URL). Manifest e file per
  //    annuncio sono disgiunti tra worker: nessun lock necessario qui.
  const media = await ensureMedia(ad, { rootDir: MEDIA_ROOT, log: console.log, profileId: PROFILE_ID });
  stats.download += media.nuovi;
  if (ONLY_DOWNLOAD) { stats.ads++; return; }

  // Foto utilizzabili dalla vision (conversione AVIF→JPEG se serve).
  // Solo gli URL oggi referenziati dall'annuncio: il manifest accumula anche
  // foto di run passati (correlati trovit, avatar agenzia) — guardarle di nuovo
  // pagherebbe chiamate su foto di ALTRI immobili (fix 09/12).
  const ownFoto = new Set(trovitOwnPhotos([...(ad.fotoLista || []), ad.foto].filter(Boolean)));
  const refUrls = new Set([...ownFoto, ...(ad.planimetrie || []).map((p) => p?.url)].filter(Boolean));
  const fotoFiles = [];
  for (const f of media.foto) {
    if (refUrls.size && !refUrls.has(f.url)) continue;
    const ready = await visionReadyImage(f.file, f.contentType, f.url);
    if (!ready) continue; // SVG/icone: nessun modello vision li accetta
    // Caption dall'annuncio: distingue le foto-planimetria dalle foto vere.
    const p = (ad.planimetrie || []).find((x) => x.url === f.url);
    fotoFiles.push({ url: pathToFileURL(ready).href, origUrl: f.url, caption: p?.caption || '', tipo: p ? 'planimetria' : 'foto' });
  }
  // fotoFiles contiene già foto E planimetrie (caption/tipo dall'annuncio).
  const mediaForSelect = fotoFiles;

  // 2. Task vision. Il gate rendering gira PER PRIMO: se le foto sono rendering
  //    con confidenza alta, stato/camere/dotazioni non si pagano nemmeno.
  const ordered = [...tasks].sort((a, b) => (a.id === 'rendering' ? -1 : b.id === 'rendering' ? 1 : 0));
  let renderingGate = false;
  for (const task of ordered) {
    if (!budgetOk() || fatalAuth) break;
    if (entry[task.id]) { stats.hits++; continue; }
    if (renderingGate && ['stato', 'camere', 'dotazioni'].includes(task.id)) continue;

    let imageUrls = [];
    if (task.id === 'pdf-brochure') {
      // PDF → PNG (max 6 pagine) e poi vision sulle pagine.
      for (const p of media.pdf) {
        const r = await pdfToImages(p.file, `${p.file}.pages`, { log: console.log });
        if (r.ok) { imageUrls.push(...r.files.map((f) => pathToFileURL(f).href)); stats.pdfPages += r.files.length; }
      }
      if (!imageUrls.length) continue; // niente PDF: task non applicabile, nessun costo
      imageUrls = imageUrls.slice(0, 4);
    } else {
      // Media locale SEMPRE autorevole: se l'archivio non ha foto utilizzabili
      // (es. solo logo SVG scartato), niente fallback agli URL dell'annuncio
      // (altrimenti si riscarica il logo e il modello risponde HTTP 400).
      if (!mediaForSelect.length) continue;
      const sel = task.selectMedia(ad, mediaForSelect) || [];
      imageUrls = sel.map((s) => (typeof s === 'string' ? s : s.url)).filter(Boolean).slice(0, task.maxImages);
      if (!imageUrls.length) continue;
    }

    const ckey = visionCacheKey(ad, imageUrls, task.id, cfg.model, cfg.provider, task.system);
    let cached = cache[ckey];
    if (!cached) {
      const r = await aiVisionJson(cfg, task.system, task.userText(ad), imageUrls, { log: () => {}, timeoutMs: 300000, maxImages: task.maxImages });
      stats.calls++;
      if (!r.ok) {
        stats.errors++;
        console.log(`[vision] ${key}/${task.id}: ${r.error}`);
        if (/HTTP 40[13]/.test(r.error)) { fatalAuth = true; console.log('Credenziali rifiutate: STOP.'); break; }
        continue;
      }
      // provider/modello EFFETTIVI: una risposta degradata su Ollama resta in
      // cache con la sua chiave (quella del primario) ma con la sua provenienza.
      cached = { data: r.data, model: r.model || cfg.model, provider: r.provider || cfg.provider, data_ai: new Date().toISOString().slice(0, 10) };
      cache[ckey] = cached;
      sCache.set(ckey, cached);
      await queueFlush(sCache); // crash-safe: ogni chiamata pagata è salvata subito
      await new Promise((r2) => setTimeout(r2, 300));
    } else {
      stats.hits++;
    }

    const data = cached.data;
    const conf = typeof data?.confidence === 'number' ? data.confidence : 0;
    if (!task.validate(data) || conf < MIN_CONF) {
      // Esito inaffidabile: registrato come "nullo" per non ripagare, ma NON
      // applicato ai campi (applyVisionRegistry ha soglie proprie più alte).
      entry[task.id] = { esito: null, confidence: conf, evidenza: String(data?.evidenza || '').slice(0, 120), data: cached.data_ai, model: cached.model, provider: cached.provider, sottoSoglia: true };
      continue;
    }
    entry[task.id] = { esito: data, confidence: conf, evidenza: String(data.evidenza || '').slice(0, 120), data: cached.data_ai, model: cached.model, provider: cached.provider };
    if (task.id === 'rendering' && data.rendering === true && conf >= 0.7) {
      renderingGate = true;
      stats.rendering++;
      console.log(`[rendering] ${key}: foto NON autentiche (conf ${conf}) — stato/camere/dotazioni saltati`);
    }
  }
  stats.ads++;
  // registro condiviso tra worker: la chiave dell'annuncio è marcata dirty e
  // il flush è serializzato in catena (un solo writer D1 alla volta).
  sReg.set(key, entry);
  await queueFlush(sReg);
  if (stats.ads % 10 === 0) {
    const min = Math.round((Date.now() - t0) / 60000);
    console.log(`[${stats.ads}/${candidates.length}] ${min} min — chiamate ${stats.calls}, cache ${stats.hits}, errori ${stats.errors}, rendering ${stats.rendering}, download ${stats.download}`);
  }
}

// Pool di CONCURRENCY worker sulla coda condivisa. Gli annunci sono disgiunti
// (dedup a monte), quindi registro/manifest per annuncio non collidono; la
// cache ai-cache è condivisa ma le chiavi sono per annuncio+task.
const queue = [...candidates];
async function worker() {
  while (queue.length) {
    if (fatalAuth) return;
    if (!budgetOk()) {
      if (!budgetLogged) { budgetLogged = true; console.log(`\nBudget tempo (${MAX_MINUTES} min) raggiunto: mi fermo, il resto al prossimo run.`); }
      return;
    }
    if (processed >= MAX_ADS) return;
    const ad = queue.shift();
    processed++;
    try { await processAd(ad); } catch (e) {
      stats.errors++;
      console.log(`[vision] ${ad.portale}:${ad.id}: errore inatteso ${String(e?.message || e).slice(0, 160)}`);
    }
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
if (processed >= MAX_ADS && queue.length) console.log(`\nBudget annunci (${MAX_ADS}) raggiunto.`);

// 3. Pulizia archivio: media non referenziati da 3 run + orfani da 30 giorni.
const referenced = collectReferencedUrls(allAds);
const purge = await purgeMedia({ rootDir: MEDIA_ROOT, referencedUrls: referenced, log: console.log, dryRun: PURGE_DRY, profileId: PROFILE_ID });
console.log(`\nPulizia${PURGE_DRY ? ' (dry-run)' : ''}: ${purge.rimossi} media rimossi (${Math.round(purge.bytesLiberati / 1048576)} MB), ${purge.orfani} orfani.`);
await sCache.flush(); // idempotente: eventuali chiavi cache non ancora flushate
await queueFlush(sReg);
console.log(`Fine: ${stats.ads} annunci, ${stats.calls} chiamate vision (${stats.hits} cache), ${stats.errors} errori, ${stats.rendering} rendering, ${stats.pdfPages} pagine PDF, ${stats.download} nuovi media. Registro: D1 store 'vision'.`);
console.log('Ora: node build-site.mjs per propagare gli esiti al sito.');
