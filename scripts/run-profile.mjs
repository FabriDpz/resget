// ---------------------------------------------------------------------------
// Entrypoint locale dei profili di selezione (D65).
//
// Il sito NON esegue processi: l'area profilo mostra il comando pronto da
// copiare (`npm run profile -- --id <profilo>`) e lo stato dell'ultimo run
// registrato qui.
//
// Uso:
//   node scripts/run-profile.mjs --id <profilo>            raccolta + build
//   node scripts/run-profile.mjs --id <profilo> --recalc   solo ricalcolo (build)
//   node scripts/run-profile.mjs --purge <profilo>         rimuove file+media
//
// Il profilo è un'ASTRAZIONE: nessuna cartella dedicata, l'archivio resta
// quello unico di ogni portale (`<portale>/output`, suffisso `-<id>` nel nome
// file) e `media/` condiviso con etichetta profilo nel manifest.
//
// Exit code: 0 ok · 1 errore/id non valido · 3 bloccato (cooldown/D4) ·
//            4 lock occupato · valore del figlio per gli altri casi.
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { isProfileId, defaultProfile } from '../core/profiles.mjs';
import { getProfileRow } from '../core/profiles-db.mjs';
import { d1Client } from '../core/d1-api.mjs';
import { settingsEnv } from '../core/settings.mjs';
import { kvStore } from '../core/registry-store.mjs';
import { listOutputFiles } from '../core/output-files.mjs';
import { parseOutputName } from '../core/profile-files.mjs';
import { purgeMediaForProfile } from '../core/media.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const log = (...a) => console.log(`[${new Date().toLocaleTimeString('it-IT')}]`, ...a);

const argv = process.argv.slice(2);
const hasFlag = (f) => argv.includes(f);
const getOpt = (name, def = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def;
};

if (hasFlag('--help') || hasFlag('-h')) {
  console.log(`Uso: node scripts/run-profile.mjs --id <profilo> [opzioni]
  --id <profilo>        profilo di selezione (da D1 prod, fallback ai 4 base)
  --recalc              solo ricalcolo (build del profilo, nessuna raccolta)
  --purge <profilo>     elimina i file *-<profilo>.json e i media del profilo
  --dry-run             con --purge: elenca senza cancellare
  --resume              riprende dall'ultimo output del profilo
  --retry-failed        riprova i dettagli falliti in coda
  --force               ignora cooldown/quarantena e il blocco "profilo attivo" in purge
  --headless            sconsigliato (D4: i WAF rilevano l'headless)
  --only a,b / --exclude a,b   portali (solo profili vendita)
  --max-ads N --parallel N     tetti e parallelismo (D4 invariato)
  --no-vision --no-decision --no-affina   fasi a valle (solo vendita)

Comandi npm:  npm run profile -- --id big
              npm run profile:recalc -- --id big
              npm run profile:purge -- --id big`);
  process.exit(0);
}

const ID = getOpt('--id') || getOpt('--purge') || '';
const PURGE = hasFlag('--purge') || Boolean(getOpt('--purge'));
const RECALC = hasFlag('--recalc');
const DRY_RUN = hasFlag('--dry-run');

if (!ID) {
  console.error('Serve --id <profilo> (oppure --purge <profilo>). Vedi --help.');
  process.exit(1);
}
if (!isProfileId(ID)) {
  console.error(`Id profilo non valido: "${ID}" (slug: a-z, 0-9 e trattino, 2-32 caratteri).`);
  process.exit(1);
}

// Profilo da D1 prod (dati umani); se D1 non risponde valgono i 4 base.
// Un profilo eliminato NON viene rilanciato per errore dal fallback default.
async function resolveProfile(id, { includeDeleted = false } = {}) {
  try {
    const row = await getProfileRow(d1Client(settingsEnv()), id, { includeDeleted: true });
    if (row) {
      if (row.status === 'deleted' && !includeDeleted) return { profile: null, reason: 'deleted' };
      if (row.valid === false) return { profile: null, reason: `parametri non validi (${(row.errors || []).slice(0, 3).join('; ')})` };
      return { profile: row, source: 'd1' };
    }
    const def = defaultProfile(id);
    if (def) return { profile: { ...def, status: 'active', valid: true }, source: 'default' };
    return { profile: null, reason: 'non trovato' };
  } catch (e) {
    log(`D1 (${settingsEnv()}) non raggiungibile: ${String(e.message).slice(0, 140)} — uso i profili di base`);
    const def = defaultProfile(id);
    if (def) return { profile: { ...def, status: 'active', valid: true }, source: 'default' };
    return { profile: null, reason: 'non trovato (D1 non raggiungibile)' };
  }
}

// Registro esiti run (D1 dev, store KV `profile_runs`): fail-open, un errore
// di scrittura non invalida il run (il log locale resta la copia di lavoro).
async function recordRun(rec) {
  try {
    const store = kvStore(d1Client('dev'), 'profile_runs');
    await store.load();
    store.set(rec.profileId, rec);
    await store.flush();
  } catch (e) {
    log(`profile_runs non aggiornato: ${String(e.message).slice(0, 140)}`);
  }
}

function spawnTee(scriptRel, args, logPath) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, scriptRel), ...args], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = fs.createWriteStream(logPath, { flags: 'a' });
    const pipe = (stream) => stream.on('data', (c) => { out.write(c); process.stdout.write(c); });
    pipe(child.stdout);
    pipe(child.stderr);
    const onSigint = () => { try { child.kill('SIGINT'); } catch { /* già terminato */ } };
    process.once('SIGINT', onSigint);
    child.on('error', (e) => { out.end(`spawn fallito: ${e.message}\n`); resolve(1); });
    child.on('close', (code) => { out.end(); process.removeListener('SIGINT', onSigint); resolve(Number.isInteger(code) ? code : 1); });
  });
}

// Ultimo report.json del profilo (per i conteggi del run appena concluso).
function latestReportFor(profileId, sinceMs) {
  const logsDir = path.join(ROOT, 'logs');
  let dirs = [];
  try { dirs = fs.readdirSync(logsDir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.endsWith(`-${profileId}`)).map((d) => d.name); }
  catch { return null; }
  let best = null;
  for (const name of dirs) {
    const file = path.join(logsDir, name, 'report.json');
    let st;
    try { st = fs.statSync(file); } catch { continue; }
    if (st.mtimeMs < sinceMs - 1000) continue;
    if (!best || st.mtimeMs > best.mtimeMs) best = { file, mtimeMs: st.mtimeMs };
  }
  if (!best) return null;
  try { return JSON.parse(fs.readFileSync(best.file, 'utf8')); } catch { return null; }
}

function portalDirs() {
  let entries = [];
  try { entries = fs.readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); }
  catch { return []; }
  return entries.filter((name) => fs.existsSync(path.join(ROOT, name, 'output')));
}

async function runPurge(profile) {
  if (profile.status !== 'deleted' && !hasFlag('--force')) {
    console.error(`Il profilo "${profile.id}" è attivo: eliminalo prima da Admin, oppure usa --force.`);
    process.exit(1);
  }
  log(`Purge profilo "${profile.id}"${DRY_RUN ? ' [dry-run]' : ''}…`);
  const rimossi = [];
  for (const portal of portalDirs()) {
    const dir = path.join(ROOT, portal, 'output');
    const files = listOutputFiles(dir, /\.json$/i).filter((f) => parseOutputName(f.name)?.profileId === profile.id);
    for (const f of files) {
      if (!DRY_RUN) { try { fs.unlinkSync(f.path); } catch { /* già assente */ } }
      rimossi.push(`${portal}/output/${f.name}`);
    }
  }
  const media = purgeMediaForProfile({ rootDir: ROOT, profileId: profile.id, log, dryRun: DRY_RUN });
  log(`Rimossi ${rimossi.length} file output, ${media.rimossi} media (${media.annunci} annunci, ${media.manifestRimossi} cartelle liberate${DRY_RUN ? ' [dry-run]' : ''}).`);
  const rec = {
    profileId: profile.id, kind: profile.kind, status: 'purged', ok: true, exitCode: 0,
    startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
    fileRimossi: rimossi.length, mediaRimossi: media.rimossi, dryRun: DRY_RUN,
  };
  if (!DRY_RUN) await recordRun(rec);
  process.exit(0);
}

async function main() {
  const { profile, source, reason } = await resolveProfile(ID, { includeDeleted: PURGE });
  if (!profile) {
    console.error(`Profilo "${ID}" non utilizzabile: ${reason}.`);
    process.exit(1);
  }
  if (PURGE) return runPurge(profile);

  const startedAt = Date.now();
  const logDir = path.join(ROOT, 'logs', `run-${stamp()}-${profile.id}`);
  fs.mkdirSync(logDir, { recursive: true });
  const logPath = path.join(logDir, `profile-${profile.id}.log`);
  log(`Profilo ${profile.id} («${profile.name}», ${profile.kind}) da ${source}${RECALC ? ' — solo ricalcolo' : ''}. Log: ${path.relative(ROOT, logPath)}`);

  const passthrough = [];
  for (const f of ['--headless', '--retry-failed', '--force', '--no-verify', '--no-geocode', '--no-poi', '--refresh-poi']) {
    if (hasFlag(f)) passthrough.push(f);
  }
  // D65: build e validazione del profilo (validate-site controlla anche che il
  // profilo sia pubblicato nel payload).
  const PROFILE_ARGS = ['--profile', profile.id];
  if (hasFlag('--resume')) passthrough.push('--resume');
  for (const o of ['--only', '--exclude', '--max-ads', '--parallel', '--max-km', '--min-poi']) {
    const v = getOpt(o);
    if (v) passthrough.push(o, v);
  }

  let code = 0;
  if (RECALC) {
    log('Ricalcolo: build del profilo (nessuna raccolta)…');
    code = await spawnTee('build-site.mjs', PROFILE_ARGS, logPath);
    if (code === 0) code = await spawnTee('validate-site.mjs', PROFILE_ARGS, logPath);
  } else if (profile.kind === 'colli') {
    log('Raccolta Colli per il profilo…');
    code = await spawnTee('colli/scrape.mjs', ['--profile', profile.id, ...passthrough.filter((a) => a !== '--no-verify' && a !== '--no-geocode' && a !== '--no-poi' && a !== '--refresh-poi')], logPath);
    if (code === 0) code = await spawnTee('build-site.mjs', PROFILE_ARGS, logPath);
    if (code === 0) code = await spawnTee('validate-site.mjs', PROFILE_ARGS, logPath);
  } else {
    const extra = [];
    for (const f of ['--no-vision', '--no-decision', '--no-affina']) if (hasFlag(f)) extra.push(f);
    log('Run globale del profilo (raccolta + build + fasi a valle)…');
    code = await spawnTee('run-all.mjs', ['--profile', profile.id, ...passthrough, ...extra], logPath);
  }

  const report = latestReportFor(profile.id, startedAt);
  const status = code === 0 ? 'ok' : code === 3 ? 'blocked' : code === 4 ? 'busy' : 'error';
  const rec = {
    profileId: profile.id, kind: profile.kind, name: profile.name,
    mode: RECALC ? 'recalc' : 'download',
    status, ok: code === 0, exitCode: code,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date().toISOString(),
    durataSec: Math.round((Date.now() - startedAt) / 1000),
    log: path.relative(ROOT, logPath).replace(/\\/g, '/'),
    ...(report?.totals ? {
      annunci: report.totals.annunci ?? null,
      nuovi: report.totals.nuovi ?? null,
      falliti: report.totals.fallitiInCoda ?? null,
      bloccati: report.totals.portaliBloccati ?? null,
    } : {}),
  };
  await recordRun(rec);

  log(code === 0
    ? `✔ Profilo ${profile.id}: completato (${rec.durataSec}s).`
    : status === 'blocked'
      ? `⛔ Profilo ${profile.id}: bloccato/cooldown (exit 3). Nessun aggiramento (D4).`
      : status === 'busy'
        ? `🔒 Profilo ${profile.id}: lock occupato (exit 4).`
        : `✖ Profilo ${profile.id}: terminato con exit ${code}.`);
  process.exit(code);
}

main().catch((e) => {
  console.error(`Errore imprevisto in run-profile: ${e?.stack || e}`);
  process.exit(1);
});
