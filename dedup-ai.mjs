import { modelConfig, publicProviders } from './core/dup-ai-local.mjs';
import { latestPortalOutput, latestProfilePortalOutput } from './core/output-files.mjs';
// Fase 3 dell'imbuto AI — giudice "stesso_immobile" sulle coppie ambigue.
// Uso: node dedup-ai.mjs [--dry-run] [--max <n>] [--force] [--pair p:id,p:id]
// Registro: dedup-ai-registro.json (cache per coppia+state-hash, anche i NO).
// Il build (build-site.mjs) applica le coppie confermate (noul ≥ 0.8) come
// fusioni definitive nel dedup. Fail-closed (D2): sotto soglia = separati.
// Le regole deterministiche vengono prima: qui arrivano SOLO le coppie che
// il dedup non ha fuso, con base fisica e senza prove di diversità.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deduplicate } from './core/dedup.mjs';
import { detectAffitto, detectAuction } from './core/filters.mjs';
import { loadPhotoHashCache, hashesForAd, buildPhotoIndex } from './core/photo-hash.mjs';
import { DEDUP_AI_CONFIG, candidatePairs, buildPairState, pairCacheKey, judgePair, verifiedPairsFromRegistry } from './core/dedup-ai.mjs';
import { openRegistro } from './core/registri.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const getOpt = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const DRY = args.includes('--dry-run');
const FORCE = args.includes('--force');
const MAX = Number(getOpt('--max', String(DEDUP_AI_CONFIG.maxPairsPerRun))) || DEDUP_AI_CONFIG.maxPairsPerRun;
const ENSEMBLE_MODEL = 'ensemble-v1|' + JSON.stringify(publicProviders(modelConfig()));
const ONLY_PAIR = getOpt('--pair', null); // "portale:id,portale:id"

// D38: registro dedup-ai su D1 (fail-closed: load che lancia = script fermo).
const sReg = openRegistro('dedup_ai');
const registro = await sReg.load();

// D64: --profile <id> legge l'archivio del profilo (archivio unico, suffisso).
const PROFILE_ID = getOpt('--profile', process.env.RADAR_PROFILE_ID || null);
const latestJson = (portal) => (PROFILE_ID
  ? latestProfilePortalOutput(__dirname, portal, PROFILE_ID)
  : latestPortalOutput(__dirname, portal));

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
    const ad = { ...a, portale: id };
    if (detectAffitto(ad) || detectAuction(ad)) continue; // come nel build
    allAds.push(ad);
  }
}

// Hash foto come nel build: il confronto deterministico deve essere lo
// stesso, altrimenti si chiederebbero all'AI coppie già fuse dalle foto.
const photoCache = loadPhotoHashCache(__dirname);
const adsWithHashes = [];
for (const a of allAds) {
  const h = await hashesForAd(a, __dirname, photoCache);
  if (h) { a.mediaHashes = h; adsWithHashes.push({ key: `${a.portale}:${a.id}`, hashes: h }); }
}
const photoIndex = buildPhotoIndex(adsWithHashes);

// Dedup corrente (regole + eventuali coppie AI già confermate): le coppie
// nello STESSO cluster non si chiedono; le altre, se eligibili, sono ambigue.
const clusters = deduplicate(allAds, { photoIndex, verifiedPairs: verifiedPairsFromRegistry(registro) });
const clusterOf = new Map();
clusters.forEach((c, i) => { for (const a of c.annunci) clusterOf.set(`${a.portale}:${a.id}`, i); });
const singles = allAds.filter((a) => clusterOf.get(`${a.portale}:${a.id}`) != null);

let pairs = candidatePairs(singles, { max: Infinity })
  .filter(({ a, b }) => clusterOf.get(`${a.portale}:${a.id}`) !== clusterOf.get(`${b.portale}:${b.id}`));
if (ONLY_PAIR) {
  const [ka, kb] = ONLY_PAIR.split(',').map((s) => s.trim());
  pairs = pairs.filter(({ a, b }) => {
    const set = new Set([`${a.portale}:${a.id}`, `${b.portale}:${b.id}`]);
    return set.has(ka) && set.has(kb);
  });
  if (!pairs.length) {
    // --pair forza la domanda anche fuori dai criteri di selezione (debug).
    const find = (k) => allAds.find((a) => `${a.portale}:${a.id}` === k);
    const a = find(ka), b = find(kb);
    if (a && b) pairs = [{ a, b }];
    else { console.error(`Coppia non trovata nei dati: ${ONLY_PAIR}`); process.exit(1); }
  }
}

const todo = [];
for (const { a, b } of pairs) {
  const state = buildPairState(a, b);
  const key = pairCacheKey(a, b, state, ENSEMBLE_MODEL);
  if (!FORCE && registro[key]) continue; // già decisa (anche NO): non si ripaga
  todo.push({ a, b, state, key });
}
const limited = todo.slice(0, Math.min(MAX, modelConfig().openai.chatgptMaxCallsPerRun || 25));
console.log(`Dedup-AI: ${allAds.length} annunci, ${pairs.length} coppie ambigue, ${limited.length} da chiedere (cache ${pairs.length - todo.length}, registro ${Object.keys(registro).length}).`);
if (!limited.length) { console.log('Niente da fare.'); process.exit(0); }

if (DRY) {
  for (const { a, b, state } of limited.slice(0, 3)) {
    console.log(`\n--- ${a.portale}:${a.id} ↔ ${b.portale}:${b.id} ---\n${state}`);
  }
  console.log(`\n[dry-run] ${limited.length} coppie selezionate, nessuna chiamata.`);
  process.exit(0);
}

const stats = { ok: 0, errors: 0, fused: 0 };
for (const { a, b, state, key } of limited) {
  const r = await judgePair(a, b, { log: (m) => console.log(`[dedup-ai] ${m}`) });
  if (!r.ok) {
    stats.errors++;
    console.log(`[dedup-ai] ${a.portale}:${a.id} ↔ ${b.portale}:${b.id}: ERRORE ${r.error}`);
    if (stats.errors >= 3) { console.log('3 errori consecutivi: STOP (il resto al prossimo run).'); break; }
    continue;
  }
  stats.errors = 0;
  stats.ok++;
  const usable = r.value && r.probability != null && r.probability >= DEDUP_AI_CONFIG.minProbability;
  if (usable) stats.fused++;
  registro[key] = {
    a: `${a.portale}:${a.id}`, b: `${b.portale}:${b.id}`,
    value: r.value, probability: r.probability, model: r.via,
    evidenza: r.evidenza || '', judgements: r.judgements || null, data: new Date().toISOString().slice(0, 10),
  };
  sReg.set(key, registro[key]);
  await sReg.flush(); // crash-safe per coppia (loop sequenziale: niente mutex)
  console.log(`[dedup-ai ${stats.ok}/${limited.length}] ${a.portale}:${a.id} ↔ ${b.portale}:${b.id}: ${r.value ? 'STESSO' : 'non confermato'} (p=${r.probability?.toFixed(2) ?? '?'})${usable ? ' → FUSIONE al prossimo build' : ''}`);
}
console.log(`\nFine: ${stats.ok} risposte, ${stats.fused} fusioni confermate, ${stats.errors} errori. Registro: D1 store 'dedup_ai'.`);
console.log('Ora: node build-site.mjs per applicare le fusioni al sito.');
process.exit(stats.ok === 0 && stats.errors > 0 ? 1 : 0);
