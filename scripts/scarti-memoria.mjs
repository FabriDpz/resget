// Add identity metadata to existing rejections; no change to any human verdict.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { d1Client } from '../core/d1-api.mjs';
import { listMarks } from '../core/marks-db.mjs';
import { parseSiteData, assertValidSiteData } from '../core/site-validation.mjs';
import { memoryPlan, saveMemory } from '../core/scarti-memoria.mjs';
import { scartoKey, urlConfrontabile, referenzaScarto } from '../core/scarti.mjs';
const args = process.argv.slice(2), opts = {};
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--apply') opts.apply = true;
  else if (args[i] === '--archives') opts.archives = true;
  else if (['--snapshot', '--env'].includes(args[i])) {
    const option = args[i].slice(2), value = args[++i];
    if (!value || value.startsWith('--')) throw new Error('Valore mancante: ' + option);
    opts[option] = value;
  } else throw new Error('Opzione sconosciuta: ' + args[i]);
}
if (!opts.snapshot || !['prod', 'dev'].includes(opts.env)) throw new Error('Uso: --snapshot <data.json|data.js> --env prod|dev [--apply]');
const code = fs.readFileSync(opts.snapshot, 'utf8');
const data = /^\s*\{/.test(code) ? JSON.parse(code) : parseSiteData(code);
assertValidSiteData(data);
const db = d1Client(opts.env), registry = await listMarks(db), plan = memoryPlan(data, registry);
if (opts.archives && plan.missing.length) {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), pending = new Set(plan.missing);
  const urls = new Map();
  for (const k of pending) {
    const url = urlConfrontabile(registry.scarto[k].url);
    if (url) urls.set(url, [...(urls.get(url) || []), k]);
  }
  for (const dir of fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    const output = path.join(root, dir.name, 'output');
    if (!fs.existsSync(output)) continue;
    const portal = dir.name === 'immobiliare.it' ? 'immobiliare' : dir.name;
    for (const file of fs.readdirSync(output).filter((f) => /^annunci-.*\.json$/.test(f)).sort().reverse()) {
      if (!pending.size) break;
      let ads;try { ads = JSON.parse(fs.readFileSync(path.join(output, file), 'utf8')); } catch { continue; }
      if (!Array.isArray(ads)) continue;
      for (const raw of ads) {
        const ad = { ...raw, portale: portal };
        for (const k of [scartoKey(ad), ...(urls.get(urlConfrontabile(ad.url)) || [])]) {
          if (!pending.has(k)) continue;
          const identita = referenzaScarto(ad);
          if (!identita) continue;
          plan.updates.push({ k, identita, updatedAt: registry.scarto[k].updatedAt, archive: portal + '/output/' + file });
          pending.delete(k);
        }
      }
    }
  }
  plan.missing = [...pending];
}
console.log(JSON.stringify({ env: opts.env, mode: opts.apply ? 'apply' : 'dry', references: plan.updates.length, unmatched: plan.missing }, null, 2));
fs.mkdirSync('logs', { recursive: true });
fs.writeFileSync('logs/scarti-memoria-' + opts.env + '-plan.json', JSON.stringify({ env: opts.env, generatedAt: data.generatedAt, ...plan }, null, 2));
if (opts.apply && plan.updates.length) {
  const dir = path.resolve('logs/scarti-memoria-' + new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'marks-before.json'), JSON.stringify(registry, null, 2));
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan, null, 2));
  console.log('Riferimenti salvati: ' + await saveMemory(db, plan) + '. Backup: ' + dir);
}
