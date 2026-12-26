// Runner centralizzato: lancia gli scraper dei portali in parallelo (grado 8,
// headed di default) e alla fine rigenera + valida il sito globale.
//
// Uso:
//   node run-all.mjs                     tutti i portali, 8 in parallelo
//   node run-all.mjs --parallel 4        cambia il grado di parallelismo
//   node run-all.mjs --only flatsearch,casait
//   node run-all.mjs --exclude mitula,trovit
//   node run-all.mjs --resume            riprende dall'ultimo JSON di ogni portale
//   node run-all.mjs --site-only         solo build-site + validate-site
//   node run-all.mjs --headless          (sconsigliato: i WAF rilevano l'headless)
//   node run-all.mjs --max-ads 50 --no-verify   (passati agli scraper)
//   node run-all.mjs --max-ads 600              deroga esplicita al tetto D4 (≤200),
//                                               ridimensionata a 600 dal runner
//   node run-all.mjs --no-vision         salta la fase vision a fine run
//   node run-all.mjs --vision-provider ollama   vision locale invece del cloud
//   node run-all.mjs --vision-max-minutes 120   budget della fase vision
//   node run-all.mjs --no-decision       salta la fase decision-model a fine run
//
// Log per portale in logs/run-<data>.log; Ctrl+C ferma tutto (gli scraper
// salvano i dati parziali: si riprende con --resume). Nessun aggiramento anti-bot.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { inCooldown, inQuarantine, loadHealth, recordBlock } from './core/health.mjs';
import { heartbeatFileName, readHeartbeat } from './core/heartbeat.mjs';
import { latestPortalOutput, latestProfilePortalOutput } from './core/output-files.mjs';
import { fileBelongsToProfile, parseOutputName } from './core/profile-files.mjs';
import {
  WATCHDOG_CHECK_INTERVAL_MS, decideWorkerAction, readLogTail, filesDopo,
  buildPostMortem, writePostMortem, systemMemoryMB, terminateChild,
} from './core/watchdog.mjs';
import { TETTO_D4, MAX_ADS_DEROGA } from './core/runner.mjs';
import { loadSettings, settingsEnv } from './core/settings.mjs';
import { d1Client } from './core/d1-api.mjs';
import { kvStore } from './core/registry-store.mjs';
import { loadLedgerD1 } from './core/ledger-store.mjs';
import { funnel, persistiFunnel } from './core/scarti-revisione.mjs';
import { candidatiRevisioneRun, campionamentoRun } from './core/revisione-run.mjs';
import { uscitaCertaVendita } from './core/selezione.mjs';
import { loadAiConfig } from './core/ai-config.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

// Portali attivi con scraper funzionante. Esclusi di default:
// - intesasanpaolo: solo storico prezzi, non annunci (schema diverso)
// - casait: WAF DataDome persistente → opt-in con --only casait (ritmo ≥20s già attivo).
//   Riverificato a freddo il 09/12/2026: 403 anche su singola GET senza cookie
//   (vedi casait/strategia.md §Stato per la condizione di riattivazione).
const PORTALS = [
  'immobiliare.it', 'flatsearch', 'idealista', 'subito', 'wikicasa',
  'tecnocasa', 'tecnorete', 'tempocasa', 'remax', 'trovacasa',
  'caasa', 'bakeca', 'attico', 'casadaprivato', 'mitula', 'trovit',
  // Siti proprietari di agenzie locali/affiliate (censimento 22/11/2026).
  'gabetti', 'toscano', 'professionecasa', 'grimaldi', 'livingin', 'mondore',
  'immobiliaresanlazzaro', 'grandicase', 'vivacasa', 'reportimmobiliare',
  'ars', 'kapitalre', 'limmobiliare', 'giacopini', 'abitarebologna',
  'millecase', 'cavallo', 'alfaeomega',
];
// Facebook: opt-in — richiede la sessione autenticata nel profilo persistente
// (node facebook/probe/login-wait.mjs) e ha il ritmo più lento (D4).
const OPT_IN = ['casait', 'facebook'];

const argv = process.argv.slice(2);
const hasFlag = (f) => argv.includes(f);
const getOpt = (name, def) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : def; };
const PARALLEL = Math.max(1, parseInt(getOpt('--parallel', '8'), 10));
const RESUME = hasFlag('--resume');
const SITE_ONLY = hasFlag('--site-only');
const ONLY = getOpt('--only', '').split(',').map((s) => s.trim()).filter(Boolean);
const EXCLUDE = getOpt('--exclude', '').split(',').map((s) => s.trim()).filter(Boolean);
// D64: --profile <id> esegue la raccolta per un profilo di selezione.
const PROFILE = getOpt('--profile', '') || null;
// Flag inoltrati agli scraper dei portali.
const PASSTHROUGH = ['--headless', '--no-verify', '--no-geocode', '--no-poi', '--refresh-poi', '--retry-failed', '--redetail', '--force', '--no-marks-skip'];
const PASS_OPTS = ['--max-ads', '--max-km', '--min-poi', '--marks-env'];

const log = (...a) => console.log(`[${new Date().toLocaleTimeString('it-IT')}]`, ...a);

// --help/-h: mostra l'uso ed esce SENZA avviare un run (stesso incidente già
// risolto in scrape.mjs l'08/12: un flag sconosciuto avviava un run reale).
if (hasFlag('--help') || hasFlag('-h')) {
  console.log(`Uso: node run-all.mjs [opzioni]
  --parallel N         grado di parallelismo (default 8)
  --only a,b           esegue solo i portali indicati (anche opt-in: casait, facebook)
  --exclude a,b        esclude i portali indicati
  --resume             riprende dall'ultimo JSON di ogni portale
  --site-only          solo build-site + validate-site (nessuna raccolta)
  --headless           sconsigliato: i WAF rilevano l'headless
  --max-ads N          tetto annunci per portale (default ${TETTO_D4} = volume personale D4;
                       N>${TETTO_D4} è una DEROGA esplicita, ridimensionata a ${MAX_ADS_DEROGA})
  --max-km N --min-poi N   soglie dei filtri inoltrate agli scraper
  --no-verify --no-geocode --no-poi --refresh-poi   inoltrati agli scraper
  --retry-failed --redetail --force                 inoltrati agli scraper
  --no-retry           salta il retry automatico dei falliti a fine raccolta (D40)
  --no-probe           salta il probe leggero pre-run sui portali con cooldown scaduto (D40)
  --force              ignora cooldown E quarantena da resa zero (E17)
  --no-vision          salta la fase vision a fine run
  --vision-provider ollama|--vision-max-minutes N   budget della fase vision
  --no-decision        salta le fasi decision-model e dedup-AI a fine run
  --no-affina          salta l'auto-affinamento dei filtri dai motivi di scarto (D41)
  --dedup-ai-max N     budget coppie della fase dedup-AI (default 20)
  --profile <id>       esegue la raccolta per un profilo di selezione (D64)`);
  process.exit(0);
}

// Ultimo JSON per mtime (non per nome): due run nello stesso giorno possono
// avere stamp fuori ordine rispetto alla fine reale (incidente 08/12: un run
// parziale più recente nel nome sovrascriveva il conteggio di quello completo).
// D64: archivio unico, con --profile si legge solo l'archivio del profilo.
const latestJson = (portal) => (PROFILE
  ? latestProfilePortalOutput(ROOT, portal, PROFILE)
  : latestPortalOutput(ROOT, portal));

// File di un tipo nell'archivio del portale, filtrati sul profilo attivo.
const outputFiles = (dir, kind) => {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names
    .filter((f) => parseOutputName(f)?.kind === kind && fileBelongsToProfile(f, PROFILE))
    .sort();
};

// Resume forzato dal watchdog per il respawn: riparte dal JSON parziale del
// tentativo interrotto invece di rifare la listing da zero.
const RESUME_FILE_OVERRIDE = new Map();

function portalArgs(portal) {
  const args = [path.join(ROOT, portal, 'scrape.mjs')];
  if (PROFILE) args.push('--profile', PROFILE);
  for (const f of PASSTHROUGH) if (hasFlag(f)) args.push(f);
  for (const o of PASS_OPTS) if (argv.includes(o)) args.push(o, getOpt(o, ''));
  const resumeFile = RESUME_FILE_OVERRIDE.get(portal) || (RESUME ? latestJson(portal) : null);
  if (resumeFile) args.push('--resume', resumeFile);
  return args;
}

const children = new Set();
let shuttingDown = false;
process.on('SIGINT', () => {
  if (shuttingDown) return;
  shuttingDown = true;
  log('Ctrl+C: inoltro SIGINT agli scraper (salvano i dati parziali)…');
  for (const c of children) { try { c.kill('SIGINT'); } catch { /* già uscito */ } }
});

function runPortal(portal, logDir, opts = {}) {
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 45 * 60000;
  const respawnMax = Number.isFinite(opts.respawnMax) ? Math.max(0, opts.respawnMax) : 1;
  const stallMaxAgeMs = Number.isFinite(opts.stallMaxAgeMs) ? opts.stallMaxAgeMs : null;

  // Un singolo tentativo: spawn + sorveglianza (timeout/stall) + lettura esito.
  const attempt = (tentativo) => new Promise((resolve) => {
    const suffix = tentativo > 0 ? `.respawn${tentativo}` : '';
    const logFile = path.join(logDir, `${portal.replace(/[^\w.-]/g, '_')}${suffix}.log`);
    const out = fs.createWriteStream(logFile, { flags: 'a' });
    const started = Date.now();
    const hbFile = path.join(ROOT, portal, 'output', heartbeatFileName(PROFILE));
    log(`▶ ${portal}${tentativo > 0 ? ` (respawn #${tentativo})` : ''} (log: ${path.relative(ROOT, logFile)})`);
    const args = portalArgs(portal);
    const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    child.stdout.pipe(out); child.stderr.pipe(out);

    let watchdog = null;
    let settled = false;
    let tick = null;
    const spawnError = { message: null };

    // Il battito di un run PRECEDENTE può essere rimasto su disco (worker ucciso
    // brutalmente: `stop()` non ha eseguito). Senza questa pulizia il watchdog
    // leggerebbe un file vecchio e ucciderebbe un worker sano dopo 20 min.
    try { fs.rmSync(hbFile, { force: true }); } catch { /* best effort */ }
    // Battito valido solo se appartiene a QUESTO child (pid) o è nato dopo.
    const hbVivo = () => {
      const hb = readHeartbeat(hbFile);
      if (!hb) return null;
      if (hb.pid != null && hb.pid !== child.pid) return null;
      const t0 = Date.parse(hb.at || '');
      return Number.isFinite(t0) && t0 < started - 5000 ? null : hb;
    };

    // `error` mancava: uno spawn fallito (node mancante, path errato) lasciava
    // la promise appesa per sempre e lo slot del pool occupato.
    child.on('error', (e) => { spawnError.message = String(e && e.message || e); });

    if (!shuttingDown && (timeoutMs > 0 || stallMaxAgeMs)) {
      tick = setInterval(() => {
        if (settled || shuttingDown) return;
        const d = decideWorkerAction({
          elapsedMs: Date.now() - started,
          timeoutMs,
          hb: hbVivo(),
          stallMaxAgeMs: stallMaxAgeMs || undefined,
        });
        if (d.action === 'kill') {
          clearInterval(tick); tick = null;
          watchdog = d;
          log(`⏱ ${portal}: ${d.reason} — ${d.detail}. Termino il worker.`);
          terminateChild(child, { log });
        }
      }, WATCHDOG_CHECK_INTERVAL_MS);
      if (typeof tick.unref === 'function') tick.unref();
    }

    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      if (tick) { clearInterval(tick); tick = null; }
      children.delete(child);
      out.end();
      const elapsedMs = Date.now() - started;
      const mins = (elapsedMs / 60000).toFixed(1);
      // Summary scritto dal runner (miglioria D): bloccato/falliti/nuovi.
      let summary = null;
      try {
        const dir = path.join(ROOT, portal, 'output');
        const sFiles = outputFiles(dir, 'run-summary');
        if (sFiles.length) {
          const s = JSON.parse(fs.readFileSync(path.join(dir, sFiles[sFiles.length - 1]), 'utf8'));
          // ignora summary di run precedenti (questo run è partito dopo)
          if (new Date(s.startedAt).getTime() >= started - 5000) summary = s;
        }
      } catch { /* summary assente */ }
      // Un tentativo a zero annunci può lasciare in archivio solo JSON storici.
      const counts = Number.isInteger(summary?.ads)
        ? ` — ${summary.ads} annunci, ${summary.big} BIG, ${summary.sma} SMA`
        : '';
      const ok = code === 0 && !watchdog && !spawnError.message;
      const blockedRun = code === 3 || (summary && summary.blocked);
      // exit 4 = lock per-portale: un altro scraper dello stesso portale è vivo.
      const busyRun = code === 4;
      const icon = busyRun ? '⏭' : blockedRun ? '⛔' : ok ? '✔' : '✖';
      if (busyRun) log(`⏭ ${portal}: già in esecuzione altrove (lock), saltato.`);
      const extra = summary && summary.failed ? `, ${summary.failed} falliti in coda` : '';
      const partialNote = summary && summary.partial
        ? `, raccolta parziale${summary.partialReasons?.length ? `: ${summary.partialReasons.join('; ')}` : ''}`
        : '';
      const errorNote = summary && summary.error ? `, errore: ${summary.error}` : '';
      const wNote = watchdog ? ` — ${watchdog.reason.toUpperCase()}: ${watchdog.detail}` : '';
      const eNote = spawnError.message ? ` — spawn fallito: ${spawnError.message}` : '';
      log(`${icon} ${portal} (${mins} min, exit ${code}${signal ? `, ${signal}` : ''})${counts}${extra}${partialNote}${errorNote}${wNote}${eNote}${blockedRun && !watchdog ? ' — BLOCCATO, cooldown 24h' : ''}`);

      // Post-mortem: scritto quando il tentativo è stato interrotto dal
      // watchdog o è morto senza exit 0/3/4. È la prova dell'ultimo stato
      // (fase, annunci, RSS, memoria di sistema) che prima non esisteva.
      let postmortemFile = null;
      if (watchdog || (!ok && !blockedRun && !busyRun)) {
        const hb = hbVivo();
        const pm = buildPostMortem({
          portal,
          reason: watchdog ? watchdog.reason : (spawnError.message ? 'spawn' : 'exit-anomalo'),
          detail: watchdog ? watchdog.detail : (spawnError.message || `exit ${code}${signal ? ` (signal ${signal})` : ''}`),
          elapsedMs, code, signal, hb,
          logTail: readLogTail(logFile),
          files: filesDopo(path.join(ROOT, portal, 'output'), started - 5000),
          respawn: tentativo < respawnMax,
          timeoutMs,
          ...systemMemoryMB(),
        });
        postmortemFile = writePostMortem(logDir, portal, pm);
        // Il worker rimuove il file del battito all'uscita ordinata, anche con exit 1.
        const stato = hb ? (hb.ended ? 'battito chiuso' : 'battito non chiuso') : 'battito assente';
        log(`🩺 ${portal}: post-mortem → ${path.relative(ROOT, postmortemFile)} (fase ${hb?.fase ?? '?'}, ${hb?.ads ?? summary?.ads ?? '?'} annunci, RSS ${hb?.rssMB != null ? `${hb.rssMB} MB` : '?'}, ${stato})`);
      }
      resolve({
        portal, ok, code, signal: signal || null, logFile, summary,
        blocked: !!blockedRun && !watchdog, busy: busyRun,
        watchdog: watchdog ? { reason: watchdog.reason, detail: watchdog.detail } : null,
        spawnError: spawnError.message, postmortem: postmortemFile,
        durationMs: elapsedMs, attempt: tentativo,
        lastHeartbeat: hbVivo(),
      });
    });
  });

  return (async () => {
    const portalStarted = Date.now();
    let r = await attempt(0);
    // Re-spawn limitato: solo su interruzione del watchdog (timeout/stall) o su
    // uscita anomala NON di blocco. Un respawn riparte con --resume sul JSON
    // parziale se esiste (il runner salva dopo ogni dettaglio), quindi recupera
    // invece di ricominciare da zero.
    let t = 0;
    const recuperabile = (x) => (x.watchdog || (x.spawnError && !x.busy)) || (!x.ok && !x.blocked && !x.busy && x.code !== 0);
    while (t < respawnMax && !shuttingDown && recuperabile(r)) {
      t++;
      // Se il worker si ferma prima del primo salvataggio, l'ultimo file
      // può risalire a un'altra raccolta. --resume esplicito resta in portalArgs.
      const latest = latestJson(portal);
      const resume = latest && fs.statSync(latest, { throwIfNoEntry: false })?.mtimeMs >= portalStarted ? latest : null;
      log(`↺ ${portal}: respawn ${t}/${respawnMax}${resume ? ` con --resume ${path.basename(resume)}` : ''}`);
      if (resume && !RESUME && !hasFlag('--retry-failed')) {
        // args è ricalcolato a ogni attempt da portalArgs: inietto il resume.
        RESUME_FILE_OVERRIDE.set(portal, resume);
      }
      r = await attempt(t);
    }
    if (t > 0) { r.respawns = t; }
    return r;
  })();
}

function runScript(name, extraArgs = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, name), ...extraArgs], { cwd: ROOT, stdio: 'inherit' });
    children.add(child);
    child.on('close', (code) => { children.delete(child); resolve(code === 0); });
  });
}

// Fase vision dopo la fase radar. Default: chatgpt (D60, abbonamento via CLI
// Codex in headless, nessuna API key e costo marginale zero) con fallback
// automatico su Ollama locale; --vision-provider ollama|token-plan per forzare.
// Registro e cache crash-safe: il budget esaurito si riprende al run successivo.
async function runVisionPhase(settings) {
  if (hasFlag('--no-vision')) { log('Fase vision saltata (--no-vision).'); return; }
  const provider = getOpt('--vision-provider', 'chatgpt');
  // D60: se il provider primario non è utilizzabile (Codex non installato o non
  // autenticato su ChatGPT) e la catena ha un fallback attivo, NON si salta la
  // fase: si degrada sul fallback (Ollama) invece di tornare sul Token Plan.
  const pre = loadAiConfig({ provider });
  let chosen = provider;
  if (!pre.enabled) {
    const fb = pre.fallbackProviders?.[0];
    if (!fb) {
      log(`Fase vision saltata: ${provider} non utilizzabile (${pre.detail || 'non configurato'}).`);
      return;
    }
    log(`Fase vision: ${provider} non utilizzabile (${pre.detail || 'non configurato'}) → fallback ${fb}.`);
    chosen = fb;
  }
  if (chosen === 'ollama') {
    try {
      const r = await fetch('http://localhost:11434/api/tags', { signal: AbortSignal.timeout(3000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    } catch {
      log('Ollama non attivo: fase vision saltata (avvialo e lancia `npm run vision -- --provider ollama`).');
      return;
    }
  }
  // Budget da Admin (settings, D38) con override CLI; 0 = default storico.
  const minutes = getOpt('--vision-max-minutes', String(settings.visionMaxMinutes || (chosen === 'ollama' ? 480 : chosen === 'chatgpt' ? 180 : 120)));
  const extra = settings.visionMaxAds > 0 ? ['--max-ads', String(settings.visionMaxAds)] : [];
  // D64: la vision segue il profilo del run (archivio unico, suffisso nel nome).
  if (PROFILE) extra.push('--profile', PROFILE);
  log(`Fase vision ${chosen} (budget ${minutes} min${settings.visionMaxAds > 0 ? `, max ${settings.visionMaxAds} annunci da Admin` : ''})…`);
  const ok = await runScript('vision-run.mjs', ['--max-minutes', minutes, '--provider', chosen, ...extra]);
  if (ok) {
    log('✔ Fase vision completata.');
  } else {
    log('⚠ Fase vision terminata con errori (il sito della fase radar resta valido).');
  }
}

// Fase decision-model (STRUTTURALE): ranking additivo su tutti gli annunci,
// cache per state-hash → ogni run paga solo gli annunci nuovi o cambiati.
// Gira dopo la vision (lo state include gli esiti foto). Se bl/auth non sono
// disponibili si salta senza errori: il radar non dipende dal decision.
async function runDecisionPhase(settings) {
  if (hasFlag('--no-decision')) { log('Fase decision saltata (--no-decision).'); return; }
  const minutes = getOpt('--decision-max-minutes', '60');
  const extra = settings.decisionMaxAds > 0 ? ['--max-ads', String(settings.decisionMaxAds)] : [];
  if (PROFILE) extra.push('--profile', PROFILE);
  log(`Fase decision-model (budget ${minutes} min${settings.decisionMaxAds > 0 ? `, max ${settings.decisionMaxAds} annunci da Admin` : ''})…`);
  const ok = await runScript('decision-pilot.mjs', ['--max-minutes', minutes, ...extra]);
  log(ok ? '✔ Fase decision completata.' : '⚠ Fase decision non riuscita (auth? `bl auth status --config token-plan`). Il resto del radar resta valido.');
}

// Fase dedup-AI (imbuto, Fase 3): giudice "stesso_immobile" sulle coppie
// ambigue che le regole non fondono. Budget piccolo (coppie, non annunci),
// cache per coppia+state-hash. Errori/auth assente = si salta senza fermare
// il radar; le fusioni confermate si applicano al build successivo.
async function runDedupAiPhase() {
  if (hasFlag('--no-decision')) { log('Fase dedup-AI saltata (--no-decision).'); return; }
  const max = getOpt('--dedup-ai-max', '20');
  log(`Fase dedup-AI (max ${max} coppie)…`);
  const ok = await runScript('dedup-ai.mjs', ['--max', max, ...(PROFILE ? ['--profile', PROFILE] : [])]);
  log(ok ? '✔ Fase dedup-AI completata.' : '⚠ Fase dedup-AI non riuscita (auth/trasporto?). Il resto del radar resta valido.');
}

// Fase auto-affinamento filtri (D41): motivi di scarto → regex proposte dal
// modello → non-regressione ZERO → attivazione automatica. Budget piccolo
// (settings.affinaMaxCalls, default 5 chiamate). Fail-open: senza auth/motivi
// esce pulito. Gira DOPO decision così i motivi sono quelli consolidati.
async function runAffinaPhase(settings) {
  if (hasFlag('--no-affina')) { log('Fase affinamento filtri saltata (--no-affina).'); return; }
  const max = String(settings.affinaMaxCalls ?? 5);
  log(`Fase affinamento filtri (budget ${max} chiamate AI)…`);
  const ok = await runScript(path.join('scripts', 'filtri-affina.mjs'), ['--max-calls', max]);
  log(ok ? '✔ Fase affinamento completata.' : '⚠ Fase affinamento non riuscita (auth/trasporto?). Il resto del radar resta valido.');
}

// D38 — Carica report.json sullo store `run_reports` di D1 (cruscotto Admin).
// Chiamata più volte sullo stesso file (pre-build, post-ledger): è idempotente
// sulla chiave `run-<stamp>`, quindi l'ultima scrittura vince. Fail-open: un
// upload fallito non ferma mai il radar (il file locale resta copia di lavoro).
async function uploadReportD1(reportFile, settings, fase = '') {
  if (!reportFile) return false;
  try {
    const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
    // D38: i registri macchina (run_reports) restano su dev, dove li legge il
    // cruscotto Admin. Solo i dati umani vivono su prod.
    const s = kvStore(d1Client('dev'), 'run_reports');
    await s.load();
    s.set(path.basename(path.dirname(reportFile)), report);
    await s.flush();
    log(`Report caricato su D1 (cruscotto Admin)${fase ? ` [${fase}]` : ''}.`);
    return true;
  } catch (e) { log(`Upload report su D1 non riuscito${fase ? ` [${fase}]` : ''}: ${String(e.message).slice(0, 120)}`); return false; }
}

async function main() {
  // Settings globali (D38, sezione Admin): fail-open sui default se D1 tace.
  // Ambiente = RADAR_ENV (default prod), lo stesso del sito Admin.
  const settings = await loadSettings();
  let targets = ONLY.length ? ONLY : PORTALS;
  targets = targets.filter((p) => !EXCLUDE.includes(p));
  // Portali disabilitati dall'Admin (settings): mai con --only esplicito.
  if (!ONLY.length && Array.isArray(settings.portaliDisabilitati) && settings.portaliDisabilitati.length) {
    const dis = settings.portaliDisabilitati;
    const tolti = targets.filter((p) => dis.includes(p));
    if (tolti.length) log(`Disabilitati da Admin: ${tolti.join(', ')} (settings portaliDisabilitati)`);
    targets = targets.filter((p) => !dis.includes(p));
  }
  for (const p of targets) {
    if (!fs.existsSync(path.join(ROOT, p, 'scrape.mjs'))) {
      log(`⚠ ${p}: scrape.mjs non trovato, salto.`);
      targets = targets.filter((x) => x !== p);
    }
  }

  const results = [];
  const skipped = [];
  const skippedQuarantine = [];
  let reportFile = null;
  let runStartedAt = Date.now();
  if (!SITE_ONLY && targets.length) {
    // Cooldown anti-ban (miglioria A): salta i portali bloccati nelle ultime 24h.
    if (!hasFlag('--force')) {
      for (const p of [...targets]) {
        const cd = inCooldown(p);
        if (cd) {
          skipped.push({ portal: p, ...cd });
          targets = targets.filter((x) => x !== p);
          log(`⏸ ${p}: in cooldown (${cd.hoursLeft}h residue, fino a ${cd.until}) — ${cd.reason}`);
          continue;
        }
        // E17/A1 — Quarantena da resa zero: N run consecutivi a 0 annunci SENZA
        // blocco (un portale che risponde ma non produce: listing vuota, selettori
        // cambiati, target esaurito). È distinta dal cooldown: non è anti-bot D4.
        const qz = inQuarantine(p);
        if (qz) {
          skippedQuarantine.push({ portal: p, ...qz });
          targets = targets.filter((x) => x !== p);
          log(`🔒 ${p}: in quarantena (${qz.hoursLeft}h residue, fino a ${qz.until}) — ${qz.reason}`);
        }
      }
    }
    // D40 — Probe pre-cooldown: un portale il cui cooldown è appena scaduto
    // (o che ha blocchi recenti) riceve prima UN probe di 1 pagina di listing.
    // Se blocca ancora, il cooldown si rinnova e la raccolta non parte (niente
    // 40 pagine sprecate su un portale ancora ostile). Errore non-blocco =
    // inconcludente → si procede (fail-open). --no-probe o settings per saltare.
    if (settings.probePreCooldown !== false && !hasFlag('--no-probe') && !hasFlag('--force')) {
      const health = loadHealth();
      const { probeListingOnly } = await import('./core/probe-verify.mjs');
      for (const p of [...targets]) {
        const rec = health.portals[p];
        if (!rec || !rec.lastBlockAt) continue;
        // Solo se il blocco è recente (≤48h): un portale sano da settimane non
        // paga un probe extra ad ogni run.
        if (Date.now() - new Date(rec.lastBlockAt).getTime() > 48 * 3600000) continue;
        log(`🔎 ${p}: probe pre-run (1 pagina listing, ultimo blocco ${rec.lastBlockAt.slice(0, 16)})…`);
        const pr = await probeListingOnly(p, { headless: hasFlag('--headless') });
        if (pr.blocked) {
          recordBlock(p, `${pr.reason} (probe pre-run)`);
          skipped.push({ portal: p, reason: `probe pre-run: ${pr.reason}`, probePreRun: true });
          targets = targets.filter((x) => x !== p);
          log(`⛔ ${p}: ancora bloccato (${pr.reason}) — cooldown rinnovato, run saltato`);
        } else if (pr.inconcludente) {
          log(`❓ ${p}: probe inconcludente (${pr.inconcludente}) — procedo comunque`);
        } else {
          log(`✓ ${p}: probe OK, raccolta autorizzata`);
        }
      }
    }
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const logDir = path.join(ROOT, 'logs', `run-${stamp}${PROFILE ? `-${PROFILE}` : ''}`);
    fs.mkdirSync(logDir, { recursive: true });
    runStartedAt = Date.now();
    log(`Run globale: ${targets.length} portali, parallelismo ${PARALLEL}, headed${hasFlag('--headless') ? ' NO (headless)' : ''}${RESUME ? ', resume' : ''}`);
    const maxAdsRichiesti = parseInt(getOpt('--max-ads', String(TETTO_D4)), 10);
    const maxAdsEffettivi = Number.isFinite(maxAdsRichiesti) && maxAdsRichiesti > 0
      ? Math.min(maxAdsRichiesti, MAX_ADS_DEROGA) : TETTO_D4;
    if (maxAdsEffettivi > TETTO_D4) {
      log(`⚠ DEROGA a D4 richiesta esplicitamente: --max-ads ${maxAdsRichiesti} → ${maxAdsEffettivi} per portale (tetto ${MAX_ADS_DEROGA})`);
    }
    if (!ONLY.length) log(`Opt-in non inclusi: ${OPT_IN.join(', ')} (usare --only per includerli)`);
    // E17/A2 — soglie del watchdog dalle settings (0 = timeout disattivato).
    const wdTimeoutMs = (Number(settings.workerTimeoutMinuti) || 45) * 60000;
    const wdRespawnMax = Number.isFinite(Number(settings.workerRespawnMax)) ? Number(settings.workerRespawnMax) : 1;
    const wdOpts = { timeoutMs: wdTimeoutMs, respawnMax: wdRespawnMax };
    log(`Watchdog: timeout ${wdTimeoutMs > 0 ? `${Math.round(wdTimeoutMs / 60000)} min` : 'disattivato'}, respawn max ${wdRespawnMax}`);
    const queue = [...targets];
    const workers = Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
      while (queue.length && !shuttingDown) results.push(await runPortal(queue.shift(), logDir, wdOpts));
    });
    await Promise.all(workers);
    const failed = results.filter((r) => !r.ok && !r.blocked);
    const blockedPortals = results.filter((r) => r.blocked);
    if (blockedPortals.length) log(`Portali bloccati (cooldown 24h): ${blockedPortals.map((r) => r.portal).join(', ')}`);
    if (failed.length) log(`Portali con errori: ${failed.map((r) => r.portal).join(', ')} (vedi log in ${path.relative(ROOT, logDir)})`);

    // D40 — Retry falliti orchestrato: i portali con coda non vuota e card
    // sotto il tetto tentativi (settings.retryMaxTentativi, default 3) vengono
    // riprovati automaticamente con --retry-failed --resume, in serie (ritmo
    // D4: un portale alla volta). Oltre il tetto la card è 'abbandonato' nel
    // JSON e nel report: mai ritentata di default. --no-retry per saltare.
    const retryMax = Math.max(2, Number(settings.retryMaxTentativi) || 3);
    const retryInfo = [];
    if (!hasFlag('--no-retry') && !hasFlag('--retry-failed')) {
      for (const r of results) {
        if (r.blocked || shuttingDown) continue;
        const dir = path.join(ROOT, r.portal, 'output');
        let coda = [];
        try {
          const ff = outputFiles(dir, 'falliti');
          if (ff.length) coda = JSON.parse(fs.readFileSync(path.join(dir, ff[ff.length - 1]), 'utf8'));
        } catch { continue; }
        const riprovabili = coda.filter((c) => !c.abbandonato && (Number(c.tentativi) || 2) < retryMax);
        if (!riprovabili.length) continue;
        const resume = latestJson(r.portal);
        log(`↻ ${r.portal}: retry falliti (${riprovabili.length} card, tetto ${retryMax} tentativi)…`);
        const rr = await new Promise((resolve) => {
          const args = [path.join(ROOT, r.portal, 'scrape.mjs'), '--retry-failed'];
          if (PROFILE) args.push('--profile', PROFILE);
          if (resume) args.push('--resume', resume);
          if (hasFlag('--headless')) args.push('--headless');
          const out = fs.createWriteStream(path.join(logDir, `${r.portal.replace(/[^\w.-]/g, '_')}.retry.log`), { flags: 'a' });
          const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
          children.add(child);
          child.stdout.pipe(out); child.stderr.pipe(out);
          // Senza il listener `error` uno spawn fallito lascerebbe la promise
          // appesa per sempre, bloccando il retry in serie di tutti i portali.
          child.on('error', (e) => { children.delete(child); out.end(); log(`↻ ${r.portal}: spawn del retry fallito (${e.message})`); resolve(1); });
          child.on('close', (code) => { children.delete(child); out.end(); resolve(code); });
        });
        let dopo = [];
        try {
          const ff = outputFiles(dir, 'falliti');
          if (ff.length) dopo = JSON.parse(fs.readFileSync(path.join(dir, ff[ff.length - 1]), 'utf8'));
        } catch { /* coda non rileggibile */ }
        const idsDopo = new Set(dopo.map((c) => c.id));
        const recuperati = riprovabili.filter((c) => !idsDopo.has(c.id)).length;
        const abbandonati = dopo.filter((c) => c.abbandonato).length;
        log(`↻ ${r.portal}: retry exit ${rr} — ${recuperati} recuperati, ${dopo.length} in coda (${abbandonati} abbandonati)`);
        retryInfo.push({ portal: r.portal, riprovati: riprovabili.length, recuperati, inCoda: dopo.length, abbandonati, exit: rr });
        // Il summary del portale va riallineato alla coda post-retry.
        try {
          const sf = outputFiles(dir, 'run-summary');
          if (sf.length) {
            const p = path.join(dir, sf[sf.length - 1]);
            const s = JSON.parse(fs.readFileSync(p, 'utf8'));
            s.failed = dopo.length;
            s.retryOrchestrato = { riprovati: riprovabili.length, recuperati, abbandonati };
            fs.writeFileSync(p, JSON.stringify(s, null, 2));
            if (r.summary) {
              r.summary.failed = dopo.length;
              // Il retry gira con --resume sul JSON del run principale: i suoi
              // conteggi includono i recuperati e sostituiscono quelli del run.
              if (s.retryFailed) { r.summary.ads = s.ads; r.summary.big = s.big; r.summary.sma = s.sma; }
            }
          }
        } catch { /* summary non aggiornabile: non blocca */ }
      }
    }

    // Report sintetico del run (miglioria D): leggibile da utente e agente.
    try {
      // E17/A1 — Resa zero: portali andati a 0 annunci senza blocco. La riga è
      // esplicita PER TUTTI (anche quelli con listing vuota legittima,
      // probeChecks.minCards === 0): la quarantena scatta solo per gli altri,
      // ma il segnale operativo resta visibile. Al run 11/12 erano 12 portali
      // su 32 con exit 0: invisibili nel report.
      let minCardsZero = new Set();
      for (const r of results) {
        try {
          const mod = await import(pathToFileURL(path.join(ROOT, r.portal, 'adapter.mjs')).href);
          const a = mod.default || mod.adapter || mod;
          if (a && a.probeChecks && a.probeChecks.minCards === 0) minCardsZero.add(r.portal);
        } catch { /* adapter non importabile: resa zero segnalata comunque */ }
      }
      const resaZero = results
        .filter((r) => !r.blocked && r.ok && (!r.summary || !r.summary.ads))
        .map((r) => ({ portal: r.portal, whitelist: minCardsZero.has(r.portal) }));
      const watchdogHits = results.filter((r) => r.watchdog)
        .map((r) => ({ portal: r.portal, ...r.watchdog, respawns: r.respawns || 0, postmortem: r.postmortem ? path.relative(ROOT, r.postmortem) : null }));
      const sum = (f) => results.reduce((acc, r) => acc + (Number(r.summary && r.summary[f]) || 0), 0);
      const totals = {
        portaliEseguiti: results.length,
        portaliOk: results.filter((r) => r.ok).length,
        portaliBloccati: results.filter((r) => r.blocked).length,
        portaliErrore: results.filter((r) => !r.ok && !r.blocked && !r.busy).length,
        portaliResaZero: resaZero.length,
        saltatiCooldown: skipped.length,
        saltatiQuarantena: skippedQuarantine.length,
        watchdog: watchdogHits.length,
        annunci: sum('ads'),
        nuovi: sum('newAds'),
        big: sum('big'),
        sma: sum('sma'),
        fallitiInCoda: sum('failed'),
        durataMin: +((Date.now() - runStartedAt) / 60000).toFixed(1),
      };
      if (resaZero.length) log(`⚠ resa zero (0 annunci): ${resaZero.map((r) => `${r.portal}${r.whitelist ? ' (legittima)' : ''}`).join(', ')}`);
      const report = {
        runAt: new Date().toISOString(),
        parallel: PARALLEL,
        resume: RESUME,
        ...(PROFILE ? { profileId: PROFILE } : {}),
        maxAds: { richiesti: maxAdsRichiesti, effettivi: maxAdsEffettivi, tettoD4: TETTO_D4, deroga: maxAdsEffettivi > TETTO_D4 },
        totals,
        portals: results.map((r) => ({
          portal: r.portal, exit: r.code, blocked: r.blocked,
          // newAds = delta del resume dello scraper (ads.length - adsAtStart):
          // senza --resume coincide con ads e NON sono i "nuovi veri". I nuovi
          // reali (dedup cross-run) stanno nel blocco `ledger` aggiunto sotto.
          ...(r.summary ? { ads: r.summary.ads, newAds: r.summary.newAds, big: r.summary.big, sma: r.summary.sma, failed: r.summary.failed, durationMin: r.summary.durationMin, blockReason: r.summary.blocked } : {}),
          ...(r.summary && r.summary.partial ? { partial: true, partialReasons: r.summary.partialReasons } : {}),
          ...(r.summary && r.summary.error ? { error: r.summary.error } : {}),
          ...(r.respawns ? { respawns: r.respawns } : {}),
          ...(r.watchdog ? { watchdog: r.watchdog.reason, watchdogDetail: r.watchdog.detail, postmortem: r.postmortem ? path.relative(ROOT, r.postmortem) : null } : {}),
        })),
        skippedCooldown: skipped,
        ...(skippedQuarantine.length ? { skippedQuarantine } : {}),
        ...(resaZero.length ? { resaZero } : {}),
        ...(watchdogHits.length ? { watchdog: watchdogHits } : {}),
        ...(retryInfo.length ? { retryFalliti: retryInfo } : {}),
      };
      reportFile = path.join(logDir, 'report.json');
      fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
      log(`Report: ${path.relative(ROOT, reportFile)}`);
      log(`Totali: ${totals.annunci} annunci (${totals.nuovi} nuovi), ${totals.big} BIG / ${totals.sma} SMA, ${totals.fallitiInCoda} falliti in coda, ${totals.portaliBloccati} bloccati, ${totals.portaliResaZero} resa zero, ${totals.saltatiQuarantena} in quarantena, ${totals.durataMin} min`);
    } catch (e) { log(`Report non scritto: ${e.message}`); }
  }

  if (shuttingDown) { log('Interrotto: sito NON rigenerato. Riprendi con --resume.'); process.exit(1); }

  // Gap 8 — Il report va su D1 PRIMA di build-site: prima stava dopo, e
  // `if (!built) process.exit(1)` lo saltava. Un run con raccolta buona e build
  // fallita non lasciava quindi traccia sul cruscotto. Viene ri-caricato dopo
  // con i conteggi del ledger (funzione idempotente sulla stessa chiave).
  await uploadReportD1(reportFile, settings, 'pre-build');

  log('Rigenero il sito globale…');
  // D65: build e validazione ricevono il profilo del run (serve al ricalcolo
  // della sezione mirata e al controllo `--profile` di validate-site).
  const PROFILE_ARGS = PROFILE ? ['--profile', PROFILE] : [];
  const built = await runScript('build-site.mjs', PROFILE_ARGS);
  if (!built) { log('build-site fallito.'); process.exit(1); }

  // E4: il ledger viene aggiornato da build-site (che gira DOPO la prima
  // scrittura del report): qui, a build riuscita e prima della validazione,
  // arricchisco report.json con i conteggi REALI dell'ultima voce di
  // ledger.runs (nuovi/ribassati/spariti cross-run, non il delta del resume).
  if (reportFile) {
    try {
      const ledger = await loadLedgerD1('ledger', path.join(ROOT, 'ledger.json'));
      const lastRun = ledger.runs && ledger.runs[ledger.runs.length - 1];
      // E13: la voce di giornata è FUSA tra build (totali cumulati in place):
      // lastRun contiene già i conteggi dell'intera giornata, non solo
      // dell'ultima build. Il report mostra quei totali.
      if (lastRun) {
        const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
        report.ledger = {
          data: lastRun.data, unici: lastRun.unici, nuovi: lastRun.nuovi,
          ribassati: lastRun.ribassati, spariti: lastRun.spariti, guardAttivo: lastRun.guardAttivo,
        };
        fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
        log(`Ledger ${lastRun.data}: ${lastRun.unici} unici, +${lastRun.nuovi} nuovi, ${lastRun.ribassati} ribassati, ${lastRun.spariti} spariti${lastRun.guardAttivo ? ' (GUARD attiva)' : ''}`);
      }
    } catch (e) { log(`Blocco ledger non aggiunto al report: ${e.message}`); }

    // D38: il report aggregato va su D1 (store run_reports) perché il
    // cruscotto Admin lo mostri anche da telefono. Fail-open: un upload
    // fallito non ferma il radar (il file locale resta la copia di lavoro).
    await uploadReportD1(reportFile, settings, 'post-ledger');

    // D56 — Coda di revisione degli scarti + funnel. Sta PRIMA dello snapshot
    // D40 perché la coda appena creata è un dato umano e deve finire nel
    // backup di fine run. Ambiente = quello dei dati umani (settingsEnv, D54):
    // coda e funnel vivono insieme a marks e pipeline, altrimenti il funnel
    // conterebbe metà delle fonti. Fail-open: se la migration 0012 non è ancora
    // applicata il blocco logga e prosegue, il run resta valido.
    try {
      const stampRun = path.basename(path.dirname(reportFile)).replace(/^run-/, '');
      const { candidati, conteggi } = candidatiRevisioneRun({
        root: ROOT, portali: results, stamp: stampRun, uscitaCerta: uscitaCertaVendita, log, profileId: PROFILE,
      });
      if (settings.revisioneAttiva === false) {
        log(`Revisione scarti disattivata (settings revisioneAttiva=false): ${candidati.length} candidati non campionati.`);
      } else {
        const dbRev = d1Client(settingsEnv());
        const rev = await campionamentoRun(dbRev, {
          candidati, n: settings.revisioneCampioneRun, stamp: stampRun,
        });
        log(`Revisione: ${conteggi.esclusi} esclusioni (${conteggi.incerti} incerte) + ${conteggi.tecnici} scarti tecnici → ${rev.inserite} in coda (${rev.disponibili} disponibili, ${rev.saltate} già esitate).`);
        const f = await funnel(dbRev);
        if (settings.funnelPersistito !== false) await persistiFunnel(dbRev, f, stampRun);
        log(`Funnel: ${f.visti} visti, ${f.scartati} scartati, ${f.selezionati} selezionati, ${f.visitati} visitati, ${f.offerta} offerta, ${f.chiusi} chiusi, ${f.vinti} vinti, ${f.rientrati} rientrati.`);
        try {
          const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
          report.revisione = { ...rev, conteggi };
          report.funnel = f;
          fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
          const s = kvStore(d1Client('dev'), 'run_reports');
          await s.load();
          s.set(path.basename(path.dirname(reportFile)), report);
          await s.flush();
        } catch (e) { log(`Revisione/funnel non aggiunti al report: ${e.message}`); }
      }
    } catch (e) {
      log(`Revisione scarti non riuscita: ${String(e.message).slice(0, 160)} (il run resta valido; serve la migration 0012 su D1?)`);
    }

    // D40 — Snapshot automatico di D1 a fine run (idempotente per giorno,
    // retention da settings, default 7). Fail-open: uno snapshot fallito non
    // ferma il radar; l'esito finisce nel report per il cruscotto Admin.
    // E17/A3 — Ora copre dev E prod: i dati umani vivono su prod (decisione PO),
    // prima lo snapshot salvava solo dev. Ogni env è indipendente e fail-open.
    const esiti = {};
    for (const env of ['dev', 'prod']) {
      try {
        const { snapshot } = await import('./core/admin-db.mjs');
        const snap = await snapshot(d1Client(env), Number(settings.snapshotRetention) || 7);
        esiti[env] = { ok: true, suffisso: snap.suffisso, elementi: snap.tabelle.length, rimossi: snap.rimossi.length };
        log(`Snapshot D1 ${env}: ${snap.tabelle.length} elementi (${snap.suffisso}), ${snap.rimossi.length} scaduti rimossi.`);
      } catch (e) {
        esiti[env] = { ok: false, errore: String(e.message).slice(0, 200) };
        log(`Snapshot D1 ${env} non riuscito: ${String(e.message).slice(0, 120)} (il run resta valido)`);
      }
    }
    try {
      const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
      report.snapshot = esiti;
      fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
      const s = kvStore(d1Client('dev'), 'run_reports');
      await s.load();
      s.set(path.basename(path.dirname(reportFile)), report);
      await s.flush();
    } catch { /* report non aggiornabile: gli snapshot sono già fatti */ }
  }

  let valid = await runScript('validate-site.mjs', PROFILE_ARGS);
  log(valid ? '✔ Fase radar completata: site/index.html aggiornato e validato.' : '⚠ Sito generato ma validazione con errori.');

  // Fasi successive al radar, solo se la raccolta è andata a buon fine:
  // GPU vision (locale) → decision-model (Token Plan) → sito rigenerato.
  if (valid) {
    await runVisionPhase(settings);
    await runDecisionPhase(settings);
    await runDedupAiPhase();
    await runAffinaPhase(settings);
    if (!hasFlag('--no-vision') || !hasFlag('--no-decision') || !hasFlag('--no-affina')) {
      log('Rigenero il sito con gli esiti vision/decision/regole imparate…');
      const rebuilt = await runScript('build-site.mjs', PROFILE_ARGS);
      valid = rebuilt && await runScript('validate-site.mjs', PROFILE_ARGS);
      if (!valid) log('Build o validazione finale fallita: run non valido.');
    }
  }
  process.exit(valid ? 0 : 1);
}

main();
