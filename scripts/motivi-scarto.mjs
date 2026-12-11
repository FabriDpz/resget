// Raccoglie i motivi di scarto e produce il report per affinare il filtro.
//
// Due fonti, due comandi, un solo report:
//   --export <file>  il JSON scaricato da «Esporta motivi (JSON)» nella vista Scarti
//   --remote         le note degli scarti salvate dall'agente su D1 (radar-crm)
//
// Uso:
//   node scripts/motivi-scarto.mjs --export radar-motivi-scarto-2026-12-14.json
//   node scripts/motivi-scarto.mjs --remote --out motivi.md
//   node scripts/motivi-scarto.mjs --export a.json --remote --json
//
// Il report markdown è il materiale di lavoro: si legge, si decidono le regole
// da cambiare in core/filters.mjs, poi si ri-esegue. Nessuna scrittura su DB.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rendiMarkdown, sintetizza, unisci, vociDaExportBrowser, vociDaRisposteAgente } from '../core/motivi-report.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const DB = 'radar-crm';

// Solo scarti con testo: una riga muta non serve, e così la query resta piccola.
const QUERY = `SELECT a.request_item_id, a.esito, a.note, a.note_tags, a.updated_at,
  i.title, i.url, i.portal, r.title AS request_title
  FROM answers a
  JOIN request_items i ON i.id = a.request_item_id
  JOIN requests r ON r.id = a.request_id
  WHERE a.esito = 'scarta' AND TRIM(a.note) <> ''
  ORDER BY a.updated_at DESC`;

function parseArgs(argv) {
  const out = { export: null, remote: false, locale: false, json: false, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--export') out.export = argv[++i];
    else if (a === '--remote') out.remote = true;
    else if (a === '--local') out.locale = true;
    else if (a === '--json') out.json = true;
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--help' || a === '-h') out.help = true;
    else throw new Error(`Opzione non riconosciuta: ${a}`);
  }
  return out;
}

function aiuto() {
  return [
    'Uso: node scripts/motivi-scarto.mjs [--export <file.json>] [--remote|--local] [--out <file.md>] [--json]',
    '',
    '  --export <file>  export JSON scaricato dalla vista Scarti del sito',
    '  --remote         legge le note degli scarti da D1 (produzione)',
    '  --local          legge le note degli scarti da D1 locale (.wrangler/state)',
    '  --out <file>     dove scrivere il markdown (default: motivi-scarto-<data>.md accanto allo script)',
    '  --json           stampa solo la sintesi in JSON, senza markdown',
    '',
    'Senza --export e senza --remote/--local stampa questo aiuto.',
  ].join('\n');
}

// `wrangler d1 execute --json` avvolge i risultati in un array di blocchi.
function righeDaD1(remote) {
  const args = [WRANGLER, 'd1', 'execute', DB, remote ? '--remote' : '--local', '--json', '--command', QUERY];
  const raw = execFileSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const parsed = JSON.parse(raw);
  const blocchi = Array.isArray(parsed) ? parsed : [parsed];
  return blocchi.flatMap((b) => b?.results || []);
}

function main() {
  let opt;
  try {
    opt = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`❌ ${err.message}\n\n${aiuto()}`);
    process.exit(2);
  }
  if (opt.help || (!opt.export && !opt.remote && !opt.locale)) {
    console.log(aiuto());
    process.exit(opt.help ? 0 : 2);
  }

  const fonti = [];
  const liste = [];

  if (opt.export) {
    const p = path.resolve(process.cwd(), opt.export);
    if (!fs.existsSync(p)) {
      console.error(`❌ Export non trovato: ${p}`);
      process.exit(2);
    }
    let obj;
    try {
      obj = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (err) {
      console.error(`❌ JSON non leggibile: ${err.message}`);
      process.exit(2);
    }
    try {
      const voci = vociDaExportBrowser(obj);
      liste.push(voci);
      fonti.push(`${path.basename(p)} (${voci.length} motivi dal sito)`);
    } catch (err) {
      console.error(`❌ ${err.message}`);
      process.exit(2);
    }
  }

  if (opt.remote || opt.locale) {
    let rows;
    try {
      rows = righeDaD1(opt.remote);
    } catch (err) {
      console.error(`❌ Lettura D1 non riuscita: ${String(err.stderr || err.message || err).trim()}`);
      process.exit(1);
    }
    const voci = vociDaRisposteAgente(rows);
    liste.push(voci);
    fonti.push(`D1 ${opt.remote ? 'remoto' : 'locale'} (${voci.length} scarti motivati dall'agente)`);
  }

  const voci = unisci(...liste);
  const sintesi = sintetizza(voci);

  if (opt.json) {
    console.log(JSON.stringify({ sintesi, voci }, null, 2));
    return;
  }

  const md = rendiMarkdown(sintesi, { fonti });
  const outPath = path.resolve(process.cwd(), opt.out || `motivi-scarto-${new Date().toISOString().slice(0, 10)}.md`);
  fs.writeFileSync(outPath, md, 'utf8');

  console.log(`Motivi raccolti: ${sintesi.totale} (${sintesi.perOrigine.sito} sito, ${sintesi.perOrigine.agente} agente)`);
  console.log(`Affinabili: ${sintesi.affinabili} · solo convenienza: ${sintesi.soloConvenienza} · senza motivo: ${sintesi.senzaMotivo} · testo corto: ${sintesi.testoInsufficiente}`);
  const top = sintesi.classifica.filter((r) => r.affinabili > 0).slice(0, 5);
  if (top.length) console.log('Categorie più ricorrenti: ' + top.map((r) => `${r.label} (${r.affinabili})`).join(', '));
  console.log(`Report: ${outPath}`);
}

main();