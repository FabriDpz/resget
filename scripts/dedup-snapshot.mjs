// Read-only analysis of a published snapshot. No D1 writes, rebuild or deploy.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseSiteData, validateSiteData } from '../core/site-validation.mjs';
import { candidatePairs } from '../core/dedup-ai.mjs';
import { compactAd, cleanVerdict } from '../core/dup-ai-jobs.mjs';
import { localAiEnv, modelConfig, judgeOpenAi } from '../core/dup-ai-local.mjs';

const VERSION = 'codex-snapshot-1';
const hash = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const E = globalThis.RADAR_DUP;
const key = (ad) => E.chiave(ad);
const group = (ad) => [...new Set([key(ad), ...ad.fontiChiavi])].sort().join('|');
const atomicJson = (file, value) => {
  fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2));
  fs.renameSync(file + '.tmp', file);
};

export function planSnapshot(data) {
  const validation = validateSiteData(data);
  if (validation.errors.length) throw new Error(validation.errors.join('\n'));
  const pool = E.corpus(data), selected = new Map();
  const stats = { ...validation.counts, candidatePairs: 0, alreadyGrouped: 0, conflicts: 0, repeatedClusterPairs: 0 };
  const visible = new Set((data.global?.ads || []).map(key));
  for (const { a, b } of candidatePairs(pool, { max: Infinity })) {
    stats.candidatePairs++;
    if (a.fontiChiavi.includes(key(b))) { stats.alreadyGrouped++; continue; }
    const proof = E.verificaIdentita(a, b);
    if (proof.conflitti.length) { stats.conflicts++; continue; }
    const clusterKey = [group(a), group(b)].sort().join(' <-> ');
    const score = E.similarity(a, b);
    const priority = Number(proof.comprovata) * 10 + score;
    const old = selected.get(clusterKey);
    if (old) { stats.repeatedClusterPairs++; if (old.priority >= priority) continue; }
    const side = (ad) => ({ ...compactAd(ad), url: /^https?:\/\//i.test(ad.url || '') ? ad.url : '',
      visible: [key(ad), ...ad.fontiChiavi].some((k) => visible.has(k)) });
    selected.set(clusterKey, { aKey: key(a), bKey: key(b), a: side(a), b: side(b), priority,
      deterministic: { comprovata: proof.comprovata, prove: proof.prove, conflitti: proof.conflitti, score } });
  }
  const pairs = [...selected.values()].sort((a, b) => b.priority - a.priority || a.aKey.localeCompare(b.aKey) || a.bKey.localeCompare(b.bKey))
    .map(({ priority, ...pair }, i) => ({ id: 'p' + i, ...pair }));
  stats.proven = pairs.filter((p) => p.deterministic.comprovata).length;
  stats.ambiguous = pairs.length - stats.proven;
  return { version: VERSION, snapshotHash: hash(data), generatedAt: data.generatedAt, stats, pairs };
}

export const cacheKey = (pair, model) => hash({ version: VERSION, model, a: pair.a, b: pair.b, proof: pair.deterministic });
export function conclusion(pair, verdict) {
  if (!verdict || verdict.status !== 'ok') return 'da-analizzare';
  if (pair.deterministic.conflitti.length || verdict.contradictions.length) return 'in-conflitto';
  if (verdict.sameProperty === false) return 'diversi';
  if (verdict.sameProperty === true && verdict.confidence >= 0.9 && verdict.evidence.length) return 'da-confermare';
  return 'incerti';
}

export async function analyzePlan(plan, cache, { cfg, maxCalls = 5, judge = judgeOpenAi, save = () => {}, log = () => {} }) {
  if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 25) throw new Error('max-calls deve essere tra 1 e 25.');
  if (!cfg.available || !cfg.subscriptionOnly || cfg.authMode !== 'chatgpt') throw new Error('Serve Codex autenticato con ChatGPT. Nessun fallback API.');
  const model = cfg.model;
  const todo = plan.pairs.filter((p) => cache[cacheKey(p, model)]?.status !== 'ok');
  let calls = 0;
  for (let i = 0; i < todo.length && calls < maxCalls; i += 3) {
    const batch = todo.slice(i, i + 3);
    // Transport caps both prompt size and output; three pairs per CLI process.
    const outputs = await judge(batch, cfg);
    calls++;
    for (const pair of batch) {
      const matches = outputs.filter((v) => v.id === pair.id);
      cache[cacheKey(pair, model)] = cleanVerdict(matches.length === 1 ? matches[0] : { status: 'error', message: 'Risposta assente o ripetuta.' });
    }
    await save(cache); // Persist negatives too; completed pairs are never repeated.
    log(`Codex ${calls}/${maxCalls}: ${batch.map((p) => p.id).join(', ')}`);
    if (batch.every((p) => cache[cacheKey(p, model)].status !== 'ok')) {
      log('Nessuna risposta valida: stop, risultati conservati e ripresa disponibile.');
      break;
    }
  }
  return { calls, cached: plan.pairs.length - todo.length };
}

export function makeReport(plan, cache, model) {
  const pairs = plan.pairs.map((pair) => {
    const verdict = cache[cacheKey(pair, model)] || null;
    return { ...pair, codex: verdict, conclusion: conclusion(pair, verdict) };
  });
  const counts = {};
  for (const p of pairs) counts[p.conclusion] = (counts[p.conclusion] || 0) + 1;
  return { version: VERSION, snapshotHash: plan.snapshotHash, generatedAt: plan.generatedAt,
    analyzedAt: new Date().toISOString(), model, counts, stats: plan.stats, pairs };
}

export function markdownReport(report) {
  const text = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/[<>]/g, '');
  const lines = ['# Verifica duplicati della produzione', '', `Snapshot del sito: ${report.generatedAt}.`, '',
    `${report.stats.raw} annunci di fonte, ${report.stats.global} schede pubblicate, ${report.pairs.length} coppie candidate.`, '',
    'Nessuna fusione, scarto o modifica al sito e ai database. I positivi di Codex richiedono conferma umana.', '',
    ...Object.entries(report.counts).map(([k, v]) => `- ${k}: ${v}`), ''];
  for (const p of report.pairs.filter((p) => p.codex)) {
    lines.push(`## ${p.id}: ${p.conclusion}`, '', `A: ${text(p.a.titolo)} (${p.aKey})`, '',
      `B: ${text(p.b.titolo)} (${p.bKey})`, '',
      `A: ${text(p.a.indirizzo)}; ${p.a.superficieMq} mq; EUR ${p.a.prezzo}; piano ${text(p.a.piano)}.`, '',
      `B: ${text(p.b.indirizzo)}; ${p.b.superficieMq} mq; EUR ${p.b.prezzo}; piano ${text(p.b.piano)}.`, '',
      `Deterministico: ${p.deterministic.comprovata ? text(p.deterministic.prove.join('; ')) : 'prove insufficienti'}.`, '',
      `Codex: ${p.codex.sameProperty === null ? 'incerto' : p.codex.sameProperty ? 'stesso immobile' : 'immobili diversi'}; fiducia dichiarata ${p.codex.confidence ?? '?'}.`, '',
      ...p.codex.evidence.map((s) => '- Prova: ' + text(s)), ...p.codex.contradictions.map((s) => '- Contrasto: ' + text(s)),
      ...(p.codex.message ? ['- ' + text(p.codex.message)] : []), '',
      ...(p.a.url ? [`[Apri fonte A](${p.a.url})`, ''] : []), ...(p.b.url ? [`[Apri fonte B](${p.b.url})`, ''] : []));
  }
  return lines.join('\n');
}

async function downloadProd() {
  const base = 'https://radar-flip.pages.dev';
  const env = localAiEnv();
  if (!env.CHAT_PASSWORD) throw new Error('CHAT_PASSWORD locale mancante.');
  const login = await fetch(base + '/__login', { method: 'POST', body: new URLSearchParams({ password: env.CHAT_PASSWORD }),
    redirect: 'manual', signal: AbortSignal.timeout(30000) });
  if (login.status !== 303) throw new Error('Login produzione HTTP ' + login.status);
  const cookie = login.headers.getSetCookie().map((s) => s.split(';')[0]).join('; ');
  const response = await fetch(base + '/data.js', { headers: { Cookie: cookie }, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error('Dataset produzione HTTP ' + response.status);
  return parseSiteData(await response.text());
}

async function main(args) {
  const opts = { run: false, maxCalls: 5 };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--run') opts.run = true;
    else if (a === '--from-prod') opts.prod = true;
    else if (['--snapshot', '--out', '--max-calls'].includes(a)) {
      const value = args[++i];
      if (!value || value.startsWith('--')) throw new Error('Valore mancante per ' + a);
      opts[a === '--max-calls' ? 'maxCalls' : a.slice(2)] = a === '--max-calls' ? Number(value) : value;
    } else throw new Error('Opzione sconosciuta: ' + a);
  }
  if (Boolean(opts.prod) === Boolean(opts.snapshot)) throw new Error('Scegli --from-prod oppure --snapshot <data.json|data.js>.');
  if (!Number.isInteger(opts.maxCalls) || opts.maxCalls < 1 || opts.maxCalls > 25) throw new Error('max-calls deve essere tra 1 e 25.');
  const source = opts.snapshot ? fs.readFileSync(opts.snapshot, 'utf8') : null;
  const data = opts.prod ? await downloadProd() : /^\s*\{/.test(source) ? JSON.parse(source) : parseSiteData(source);
  const plan = planSnapshot(data);
  const dir = path.resolve(opts.out || (opts.snapshot ? path.dirname(opts.snapshot) : 'logs/dedup-prod-' + new Date().toISOString().replace(/[:.]/g, '-')));
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, 'analysis.lock');
  const lockFd = fs.openSync(lock, 'wx');
  try {
    const planFile = path.join(dir, 'plan.json');
    if (fs.existsSync(planFile) && JSON.parse(fs.readFileSync(planFile, 'utf8')).snapshotHash !== plan.snapshotHash) throw new Error('La cartella contiene uno snapshot diverso: usa un altro --out.');
    if (opts.prod) atomicJson(path.join(dir, 'data.json'), data);
    atomicJson(planFile, plan);
    const cacheFile = path.join(dir, 'codex-cache.json');
    const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
    const cfg = modelConfig().openai;
    const writeReport = () => {
      const report = makeReport(plan, cache, cfg.model);
      atomicJson(path.join(dir, 'report.json'), report);
      fs.writeFileSync(path.join(dir, 'report.md'), markdownReport(report));
      return report;
    };
    console.log(JSON.stringify({ snapshot: plan.generatedAt, stats: plan.stats, out: dir }, null, 2));
    if (opts.run) await analyzePlan(plan, cache, { cfg, maxCalls: opts.maxCalls, log: console.log,
      save: () => { atomicJson(cacheFile, cache); writeReport(); } });
    const report = writeReport();
    console.log(JSON.stringify(report.counts));
    console.log(opts.run ? 'Report salvato. Nessuna modifica a prod/dev.' : 'Solo piano: usa --run per chiamare Codex.');
  } finally { fs.closeSync(lockFd); fs.unlinkSync(lock); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
