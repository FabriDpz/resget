// npm run deploy — build del sito + bundle Cloudflare + publish su Pages.
// (Wrapper Node invece di "&&" negli script npm: portabile tra shell Windows.)
//
// D37 — due ambienti:
//   npm run deploy            → PRODUZIONE: progetto radar-flip, branch main,
//                               D1 radar-crm (wrangler.toml, invariato)
//   npm run deploy:dev        → SVILUPPO: progetto radar-flip-dev, branch main,
//                               D1 radar-crm-dev (wrangler.dev.toml)
// Il toml dev viene scambiato SOLO per la durata del deploy e ripristinato
// sempre, anche su errore/Ctrl+C.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// Account personale dalpozzo.business@gmail.com: blocca il deploy su altri
// account (il token OAuth potrebbe averne più d'uno). Id pubblico, non segreto.
process.env.CLOUDFLARE_ACCOUNT_ID = 'fe112f8917fa917595f44152d2fb6059';

const argv = process.argv.slice(2);
const isDev = argv.includes('--dev');
const rest = argv.filter((a) => a !== '--dev');

const TOML = path.join(ROOT, 'wrangler.toml');
const BACKUP = path.join(ROOT, 'wrangler.prod.toml');
const originale = fs.readFileSync(TOML, 'utf8');
// GUARDIA (D37): se il toml è già DEV (npm run dev attivo, o kill -9 senza
// ripristino) NON si cattura come "originale": si recupera la produzione dal
// backup, o ci si ferma. Un deploy di produzione col toml dev finirebbe sul
// progetto sbagliato col D1 sbagliato.
// Solo la riga database_name conta: i commenti citano radar-crm-dev per docs.
const tomlIsDev = /^database_name\s*=\s*"radar-crm-dev"/m.test(originale);
if (tomlIsDev && !isDev) {
  const backup = fs.existsSync(BACKUP) ? fs.readFileSync(BACKUP, 'utf8') : null;
  // Il backup è affidabile solo se NON è a sua volta dev: un deploy:dev partito
  // con il toml già dev (npm run dev attivo, kill -9) scriveva il dev nel backup
  // e questo ramo pubblicava la produzione su radar-flip-dev (successo 13/12).
  if (backup && !/^database_name\s*=\s*"radar-crm-dev"/m.test(backup)) {
    console.warn('[deploy] wrangler.toml era DEV: ripristino la produzione dal backup wrangler.prod.toml.');
    fs.writeFileSync(TOML, backup);
  } else {
    console.error('[deploy] wrangler.toml è DEV e il backup wrangler.prod.toml non contiene la produzione: deploy annullato per sicurezza. Ferma npm run dev e ripristina la produzione con `git checkout -- wrangler.toml`.');
    process.exit(1);
  }
}
const produzione = fs.readFileSync(TOML, 'utf8');
let ripristinato = false;
const ripristina = () => {
  if (ripristinato) return;
  ripristinato = true;
  try {
    fs.writeFileSync(TOML, produzione);
    if (!/^database_name\s*=\s*"radar-crm-dev"/m.test(fs.readFileSync(TOML, 'utf8')) && fs.existsSync(BACKUP)) fs.unlinkSync(BACKUP);
  } catch { /* non mascherare l'errore originale */ }
};
process.on('exit', ripristina);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { ripristina(); process.exit(1); });

try {
  if (isDev) {
      // Non sovrascrivere un backup di produzione valido con una copia dev: se il
      // toml era già dev il backup resta quello della produzione precedente.
      if (!tomlIsDev || !fs.existsSync(BACKUP)) fs.writeFileSync(BACKUP, produzione);
    fs.writeFileSync(TOML, fs.readFileSync(path.join(ROOT, 'wrangler.dev.toml'), 'utf8'));
    console.log('[deploy:dev] wrangler.toml → configurazione DEV (radar-flip-dev + D1 radar-crm-dev).');
    // Il branch locale è develop: senza --branch main il deploy finirebbe in
    // Preview. Lo sviluppo è la produzione DEL progetto dev: sempre main.
    if (!rest.includes('--branch')) rest.push('--branch', 'main');
  }
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-cf.mjs')], { stdio: 'inherit', cwd: ROOT });
  const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  // wrangler deduce il branch dal git locale: sul branch develop un deploy
  // senza --branch finirebbe in PREVIEW (verificato 12/12: alias develop.*).
  // La produzione è sempre main, come il dev; un --branch esplicito vince.
  if (!rest.includes('--branch')) rest.push('--branch', 'main');
    // Il progetto si dichiara SEMPRE (13/12: un deploy di produzione è finito su
      // radar-flip-dev pur con il toml di produzione). Letto dal toml appena
      // scritto, così dev e prod non possono divergere dalla configurazione.
      if (!rest.some((a) => a === '--project-name' || a.startsWith('--project-name='))) {
        const nome = /^name\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(TOML, 'utf8'));
        if (!nome) {
          console.error('[deploy] nome progetto assente in wrangler.toml: deploy annullato.');
          process.exit(1);
        }
        rest.push('--project-name', nome[1]);
        console.log(`[deploy] progetto Pages: ${nome[1]}`);
      }
  execFileSync(process.execPath, [WRANGLER, 'pages', 'deploy', ...rest], { stdio: 'inherit', cwd: ROOT });
} finally {
  ripristina();
}
