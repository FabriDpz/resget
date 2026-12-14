// ---------------------------------------------------------------------------
// npm run dev — sviluppo in locale SEMPRE collegato al D1 remoto di sviluppo
// (radar-crm-dev), mai al D1 locale (D37).
//
// `wrangler pages dev` non supporta --env né --config custom: per dargli il
// binding remoto si scambia temporaneamente wrangler.toml con wrangler.dev.toml
// (che ha remote = true sul D1 dev) e lo si ripristina SEMPRE all'uscita,
// anche su Ctrl+C / errore. Il deploy di produzione non viene mai toccato:
// lo swap vive solo per la durata del processo dev.
//
// Uso: npm run dev            (build + server su http://127.0.0.1:8789)
//      npm run dev -- --skip-build   (riusa dist-cf esistente)
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TOML = path.join(ROOT, 'wrangler.toml');
const DEV = path.join(ROOT, 'wrangler.dev.toml');
const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

const argv = process.argv.slice(2);
if (fs.existsSync(path.join(ROOT, 'core', 'dup-ai-local.mjs'))) {
  const { ensureDupWorkerToken } = await import('../core/dup-ai-local.mjs');
  ensureDupWorkerToken(ROOT);
}
let aiChild = null;
if (!argv.includes('--skip-build')) {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-cf.mjs')], { stdio: 'inherit', cwd: ROOT });
}

const originale = fs.readFileSync(TOML, 'utf8');
// GUARDIA: mai catturare un toml già "dev" come originale (succederebbe se un
// secondo npm run dev partisse mentre il primo è attivo, o dopo un kill -9
// che non ha ripristinato). In quel caso la produzione è in wrangler.prod.toml
// (backup scritto al primo swap) — oppure ci si ferma.
// Solo la riga database_name conta: i commenti citano radar-crm-dev per docs.
if (/^database_name\s*=\s*"radar-crm-dev"/m.test(originale)) {
  const backup = path.join(ROOT, 'wrangler.prod.toml');
  const salvato = fs.existsSync(backup) ? fs.readFileSync(backup, 'utf8') : null;
  // Il backup vale solo se non è a sua volta dev: uno swap partito dal toml già
  // dev ci scriveva il dev, e da lì ogni ripristino propagava la configurazione
  // sbagliata (deploy di produzione finito su radar-flip-dev, 13/12).
  if (salvato && !/^database_name\s*=\s*"radar-crm-dev"/m.test(salvato)) {
    console.warn('[dev] wrangler.toml era già DEV: ripristino la produzione dal backup wrangler.prod.toml.');
    fs.writeFileSync(TOML, salvato);
  } else {
    console.error('[dev] wrangler.toml è già la configurazione DEV e wrangler.prod.toml non contiene la produzione: impossibile ripristinare in sicurezza. Ferma l\'altro npm run dev e ripristina wrangler.toml (name radar-flip, D1 radar-crm).');
    process.exit(1);
  }
}
const produzione = fs.readFileSync(TOML, 'utf8');
let ripristinato = false;
const ripristina = () => {
  if (ripristinato) return;
  ripristinato = true;
  try { aiChild?.kill(); } catch { /* already stopped */ }
  try {
    fs.writeFileSync(TOML, produzione);
    // Il backup si rimuove solo se il toml è tornato produzione: un altro
    // processo dev/deploy:dev potrebbe essere ancora attivo.
    if (!/^database_name\s*=\s*"radar-crm-dev"/m.test(fs.readFileSync(TOML, 'utf8'))) fs.unlinkSync(path.join(ROOT, 'wrangler.prod.toml'));
  } catch { /* meglio non mascherare l'errore originale */ }
};
// Ripristino garantito: uscita normale, Ctrl+C, kill, eccezione non gestita.
// Il backup wrangler.prod.toml protegge anche dal kill -9 (niente handler).
process.on('exit', ripristina);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { ripristina(); process.exit(0); });
process.on('uncaughtException', (e) => { console.error(e); ripristina(); process.exit(1); });

fs.writeFileSync(path.join(ROOT, 'wrangler.prod.toml'), produzione);
fs.writeFileSync(TOML, fs.readFileSync(DEV, 'utf8'));
console.log('[dev] wrangler.toml → configurazione DEV (D1 radar-crm-dev remoto). Backup produzione in wrangler.prod.toml, ripristino all\'uscita.');

// Il bundle zip di Admin (D39) è servito dalla Function api/admin-local
// via env.ASSETS + manifest: wrangler 4.168 non supporta --plugin.
const child = spawn(process.execPath, [
  WRANGLER, 'pages', 'dev', 'dist-cf',
  '--port', '8789', '--ip', '127.0.0.1',
  ...argv.filter((a) => a !== '--skip-build'),
], { stdio: 'inherit', cwd: ROOT });
if (fs.existsSync(path.join(ROOT, 'scripts', 'duplicate-worker.mjs'))) {
  aiChild = spawn(process.execPath, [path.join(ROOT, 'scripts', 'duplicate-worker.mjs')], { stdio: 'inherit', cwd: ROOT, windowsHide: true });
  aiChild.on('error', () => console.warn('[dup-ai] Avvio non riuscito: usa npm run ai:worker.'));
}
child.on('exit', (code) => { ripristina(); process.exit(code ?? 0); });
