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
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { inCooldown, loadHealth, recordBlock } from './core/health.mjs';
import { TETTO_D4, MAX_ADS_DEROGA } from './core/runner.mjs';
import { loadSettings } from './core/settings.mjs';
import { d1Client } from './core/d1-api.mjs';
import { kvStore } from './core/registry-store.mjs';
import { loadLedgerD1 } from './core/ledger-store.mjs';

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
  --no-vision          salta la fase vision a fine run
  --vision-provider ollama|--vision-max-minutes N   budget della fase vision
  --no-decision        salta le fasi decision-model e dedup-AI a fine run
  --no-affina          salta l'auto-affinamento dei filtri dai motivi di scarto (D41)
  --dedup-ai-max N     budget coppie della fase dedup-AI (default 20)`);
  process.exit(0);
}

// Ultimo JSON per mtime (non per nome): due run nello stesso giorno possono
// avere stamp fuori ordine rispetto alla fine reale (incidente 08/12: un run
// parziale più recente nel nome sovrascriveva il conteggio di quello completo).
function latestJson(portal) {
  const dir = path.join(ROOT, portal, 'output');
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((f) => /^annunci-.*\.json$/.test(f))
    .map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => a.m - b.m);
  return files.length ? path.join(dir, files[files.length - 1].f) : null;
}

function portalArgs(portal) {
  const args = [path.join(ROOT, portal, 'scrape.mjs')];
  for (const f of PASSTHROUGH) if (hasFlag(f)) args.push(f);
  for (const o of PASS_OPTS) if (argv.includes(o)) args.push(o, getOpt(o, ''));
  if (RESUME) {
    const prev = latestJson(portal);
    if (prev) args.push('--resume', prev);
  }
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

function runPortal(portal, logDir) {
  return new Promise((resolve) => {
    const logFile = path.join(logDir, `${portal.replace(/[^\w.-]/g, '_')}.log`);
    const out = fs.createWriteStream(logFile, { flags: 'a' });
    const started = Date.now();
    log(`▶ ${portal} (log: ${path.relative(ROOT, logFile)})`);
    const child = spawn(process.execPath, portalArgs(portal), { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    child.stdout.pipe(out); child.stderr.pipe(out);
    child.on('close', (code) => {
      children.delete(child);
      out.end();
      const mins = ((Date.now() - started) / 60000).toFixed(1);
      const json = latestJson(portal);
      let counts = '';
      if (json) {
        try {
          const ads = JSON.parse(fs.readFileSync(json, 'utf8'));
          const big = ads.filter((a) => a.esito === 'Selezionato').length;
          const sma = ads.filter((a) => a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato').length;
          counts = ` — ${ads.length} annunci, ${big} BIG, ${sma} SMA`;
        } catch { /* JSON non leggibile */ }
      }
      // Summary scritto dal runner (miglioria D): bloccato/falliti/nuovi.
      let summary = null;
      try {
        const dir = path.join(ROOT, portal, 'output');
        const sFiles = fs.readdirSync(dir).filter((f) => /^run-summary-.*\.json$/.test(f)).sort();
        if (sFiles.length) {
          const s = JSON.parse(fs.readFileSync(path.join(dir, sFiles[sFiles.length - 1]), 'utf8'));
          // ignora summary di run precedenti (questo run è partito dopo)
          if (new Date(s.startedAt).getTime() >= started - 5000) summary = s;
        }
      } catch { /* summary assente */ }
      const ok = code === 0;
      const blockedRun = code === 3 || (summary && summary.blocked);
      // exit 4 = lock per-portale: un altro scraper dello stesso portale è vivo.
      const busyRun = code === 4;
      const icon = busyRun ? '⏭' : blockedRun ? '⛔' : ok ? '✔' : '✖';
      if (busyRun) log(`⏭ ${portal}: già in esecuzione altrove (lock), saltato.`);
      const extra = summary && summary.failed ? `, ${summary.failed} falliti in coda` : '';
      log(`${icon} ${portal} (${mins} min, exit ${code})${counts}${extra}${blockedRun ? ' — BLOCCATO, cooldown 24h' : ''}`);
      resolve({ portal, ok, code, logFile, summary, blocked: !!blockedRun });
    });
  });
}

function runScript(name, extraArgs = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, name), ...extraArgs], { cwd: ROOT, stdio: 'inherit' });
    children.add(child);
    child.on('close', (code) => { children.delete(child); resolve(code === 0); });
  });
}

// Fase vision dopo la fase radar. Default: cloud Token Plan (veloce, ~2-4 s
// a foto). --vision-provider ollama per il locale (richiede Ollama attivo).
// Registro e cache crash-safe: il budget esaurito si riprende al run successivo.
async function runVisionPhase(settings) {
  if (hasFlag('--no-vision')) { log('Fase vision saltata (--no-vision).'); return; }
  const provider = getOpt('--vision-provider', 'token-plan');
  if (provider === 'ollama') {
    try {
      const r = await fetch('http://localhost:11434/api/tags', { signal: AbortSignal.timeout(3000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    } catch {
      log('Ollama non attivo: fase vision saltata (avvialo e lancia `npm run vision -- --provider ollama`).');
      return;
    }
  }
  // Budget da Admin (settings, D38) con override CLI; 0 = default storico.
  const minutes = getOpt('--vision-max-minutes', String(settings.visionMaxMinutes || (provider === 'ollama' ? 480 : 120)));
  const extra = settings.visionMaxAds > 0 ? ['--max-ads', String(settings.visionMaxAds)] : [];
  log(`Fase vision ${provider} (budget ${minutes} min${settings.visionMaxAds > 0 ? `, max ${settings.visionMaxAds} annunci da Admin` : ''})…`);
  const ok = await runScript('vision-run.mjs', ['--max-minutes', minutes, '--provider', provider, ...extra]);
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
  const ok = await runScript('dedup-ai.mjs', ['--max', max]);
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

async function main() {
  // Settings globali (D38, sezione Admin): fail-open sui default se D1 tace.
  const settings = await loadSettings('dev');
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
  let reportFile = null;
  if (!SITE_ONLY && targets.length) {
    // Cooldown anti-ban (miglioria A): salta i portali bloccati nelle ultime 24h.
    if (!hasFlag('--force')) {
      for (const p of [...targets]) {
        const cd = inCooldown(p);
        if (cd) {
          skipped.push({ portal: p, ...cd });
          targets = targets.filter((x) => x !== p);
          log(`⏸ ${p}: in cooldown (${cd.hoursLeft}h residue, fino a ${cd.until}) — ${cd.reason}`);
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
    const logDir = path.join(ROOT, 'logs', `run-${stamp}`);
    fs.mkdirSync(logDir, { recursive: true });
    log(`Run globale: ${targets.length} portali, parallelismo ${PARALLEL}, headed${hasFlag('--headless') ? ' NO (headless)' : ''}${RESUME ? ', resume' : ''}`);
    const maxAdsRichiesti = parseInt(getOpt('--max-ads', String(TETTO_D4)), 10);
    const maxAdsEffettivi = Number.isFinite(maxAdsRichiesti) && maxAdsRichiesti > 0
      ? Math.min(maxAdsRichiesti, MAX_ADS_DEROGA) : TETTO_D4;
    if (maxAdsEffettivi > TETTO_D4) {
      log(`⚠ DEROGA a D4 richiesta esplicitamente: --max-ads ${maxAdsRichiesti} → ${maxAdsEffettivi} per portale (tetto ${MAX_ADS_DEROGA})`);
    }
    if (!ONLY.length) log(`Opt-in non inclusi: ${OPT_IN.join(', ')} (usare --only per includerli)`);
    const queue = [...targets];
    const workers = Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
      while (queue.length && !shuttingDown) results.push(await runPortal(queue.shift(), logDir));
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
          const ff = fs.readdirSync(dir).filter((f) => /^falliti-.*\.json$/.test(f)).sort();
          if (ff.length) coda = JSON.parse(fs.readFileSync(path.join(dir, ff[ff.length - 1]), 'utf8'));
        } catch { continue; }
        const riprovabili = coda.filter((c) => !c.abbandonato && (Number(c.tentativi) || 2) < retryMax);
        if (!riprovabili.length) continue;
        const resume = latestJson(r.portal);
        log(`↻ ${r.portal}: retry falliti (${riprovabili.length} card, tetto ${retryMax} tentativi)…`);
        const rr = await new Promise((resolve) => {
          const args = [path.join(ROOT, r.portal, 'scrape.mjs'), '--retry-failed'];
          if (resume) args.push('--resume', resume);
          if (hasFlag('--headless')) args.push('--headless');
          const out = fs.createWriteStream(path.join(logDir, `${r.portal.replace(/[^\w.-]/g, '_')}.retry.log`), { flags: 'a' });
          const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
          children.add(child);
          child.stdout.pipe(out); child.stderr.pipe(out);
          child.on('close', (code) => { children.delete(child); out.end(); resolve(code); });
        });
        let dopo = [];
        try {
          const ff = fs.readdirSync(dir).filter((f) => /^falliti-.*\.json$/.test(f)).sort();
          if (ff.length) dopo = JSON.parse(fs.readFileSync(path.join(dir, ff[ff.length - 1]), 'utf8'));
        } catch { /* coda non rileggibile */ }
        const idsDopo = new Set(dopo.map((c) => c.id));
        const recuperati = riprovabili.filter((c) => !idsDopo.has(c.id)).length;
        const abbandonati = dopo.filter((c) => c.abbandonato).length;
        log(`↻ ${r.portal}: retry exit ${rr} — ${recuperati} recuperati, ${dopo.length} in coda (${abbandonati} abbandonati)`);
        retryInfo.push({ portal: r.portal, riprovati: riprovabili.length, recuperati, inCoda: dopo.length, abbandonati, exit: rr });
        // Il summary del portale va riallineato alla coda post-retry.
        try {
          const sf = fs.readdirSync(dir).filter((f) => /^run-summary-.*\.json$/.test(f)).sort();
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
      const report = {
        runAt: new Date().toISOString(),
        parallel: PARALLEL,
        resume: RESUME,
        maxAds: { richiesti: maxAdsRichiesti, effettivi: maxAdsEffettivi, tettoD4: TETTO_D4, deroga: maxAdsEffettivi > TETTO_D4 },
        portals: results.map((r) => ({
          portal: r.portal, exit: r.code, blocked: r.blocked,
          // newAds = delta del resume dello scraper (ads.length - adsAtStart):
          // senza --resume coincide con ads e NON sono i "nuovi veri". I nuovi
          // reali (dedup cross-run) stanno nel blocco `ledger` aggiunto sotto.
          ...(r.summary ? { ads: r.summary.ads, newAds: r.summary.newAds, big: r.summary.big, sma: r.summary.sma, failed: r.summary.failed, durationMin: r.summary.durationMin, blockReason: r.summary.blocked } : {}),
        })),
        skippedCooldown: skipped,
        ...(retryInfo.length ? { retryFalliti: retryInfo } : {}),
      };
      reportFile = path.join(logDir, 'report.json');
      fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
      log(`Report: ${path.relative(ROOT, reportFile)}`);
    } catch (e) { log(`Report non scritto: ${e.message}`); }
  }

  if (shuttingDown) { log('Interrotto: sito NON rigenerato. Riprendi con --resume.'); process.exit(1); }

  log('Rigenero il sito globale…');
  const built = await runScript('build-site.mjs');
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
    try {
      const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
      const s = kvStore(d1Client('dev'), 'run_reports');
      await s.load();
      s.set(path.basename(path.dirname(reportFile)), report);
      await s.flush();
      log('Report caricato su D1 (cruscotto Admin).');
    } catch (e) { log(`Upload report su D1 non riuscito: ${String(e.message).slice(0, 120)}`); }

    // D40 — Snapshot automatico di D1 dev a fine run (idempotente per giorno,
    // retention da settings, default 7). Fail-open: uno snapshot fallito non
    // ferma il radar; l'esito finisce nel report per il cruscotto Admin.
    try {
      const { snapshot } = await import('./core/admin-db.mjs');
      const snap = await snapshot(d1Client('dev'), Number(settings.snapshotRetention) || 7);
      log(`Snapshot D1 dev: ${snap.tabelle.length} elementi (${snap.suffisso}), ${snap.rimossi.length} scaduti rimossi.`);
      const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
      report.snapshot = { ok: true, suffisso: snap.suffisso, elementi: snap.tabelle.length, rimossi: snap.rimossi.length };
      fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
      const s = kvStore(d1Client('dev'), 'run_reports');
      await s.load();
      s.set(path.basename(path.dirname(reportFile)), report);
      await s.flush();
    } catch (e) {
      log(`Snapshot automatico non riuscito: ${String(e.message).slice(0, 120)} (il run resta valido)`);
      try {
        const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
        report.snapshot = { ok: false, errore: String(e.message).slice(0, 200) };
        fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
      } catch { /* report non aggiornabile */ }
    }
  }

  const valid = await runScript('validate-site.mjs');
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
      await runScript('build-site.mjs');
      await runScript('validate-site.mjs');
    }
  }
  process.exit(valid ? 0 : 1);
}

main();