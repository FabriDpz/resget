// Shared by the Pages Worker and local AI executor. No Node dependencies.
import './dup-core.js';
const ENGINE = globalThis.RADAR_DUP;
export const DUP_AI_VERSION = 'duplicate-review-1';
export const JOB_STORE = 'dup_ai_jobs';
export const WORKER_STORE = 'dup_ai_worker';
export const MAX_AI_PAIRS = 3;
export const LEASE_MS = 10 * 60000;
export const CACHE_MS = 24 * 3600000;
const q = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
const parse = (row) => row ? JSON.parse(row.v) : null;
const key = (ad) => ENGINE.chiave(ad);
export function compactAd(ad) {
  const out = {};
  for (const field of ['id', 'portale', 'titolo', 'comune', 'zona', 'indirizzo', 'prezzo', 'superficieMq', 'locali', 'camere', 'piano']) {
    out[field] = typeof ad[field] === 'string' ? ad[field].slice(0, 350) : ad[field] ?? null;
  }
  out.origini = ENGINE.originKeys(ad);
  out.descrizione = String(ad.descrizione || '').slice(0, 2500);
  return out;
}
export function reviewPairs(data, targetKey) {
  const pool = ENGINE.corpus(data), target = pool.find((ad) => key(ad) === targetKey);
  if (!target) throw new Error('Annuncio non presente nel sito corrente.');
  const existing = new Set([key(target), ...target.fontiChiavi]);
  const rows = new Map();
  const report = ENGINE.verificaDi(target, pool);
  for (const r of [...report.comprovati, ...report.sospetti, ...report.indirizzo]) rows.set(r.chiave, r);
  // Additional retrieval below the UI similarity threshold; never an automatic merge.
  for (const ad of pool) {
    if (existing.has(key(ad)) || rows.has(key(ad))) continue;
    if (!target.comune || ENGINE.norm(target.comune) !== ENGINE.norm(ad.comune)) continue;
    const mq = target.superficieMq > 0 && ad.superficieMq > 0 && Math.abs(target.superficieMq - ad.superficieMq) <= 3;
    const price = target.prezzo > 0 && ad.prezzo > 0 && Math.abs(target.prezzo - ad.prezzo) / Math.max(target.prezzo, ad.prezzo) <= 0.2;
    if (!mq || !price || ENGINE.tokenOverlap(target.titolo, ad.titolo) < 0.4) continue;
    rows.set(key(ad), { ad, chiave: key(ad), punteggio: ENGINE.similarity(target, ad), verifica: ENGINE.verificaIdentita(target, ad) });
  }
  const usedGroups = new Set();
  const pairs = [...rows.values()].filter((r) => !existing.has(r.chiave) && !r.verifica.conflitti.length)
    .sort((a, b) => b.punteggio - a.punteggio || a.chiave.localeCompare(b.chiave))
    .filter((r) => { const group = [...new Set([r.chiave, ...r.ad.fontiChiavi])].sort().join('|'); if (usedGroups.has(group)) return false; usedGroups.add(group); return true; }).slice(0, MAX_AI_PAIRS)
    .map((r, i) => ({ id: 'p' + i, aKey: key(target), bKey: r.chiave, a: compactAd(target), b: compactAd(r.ad),
      deterministic: { comprovata: r.verifica.comprovata, prove: r.verifica.prove, conflitti: r.verifica.conflitti, score: r.punteggio } }));
  return { targetKey, pairs };
}
export function cleanVerdict(value) {
  const statuses = ['ok', 'unavailable', 'error'];
  const status = statuses.includes(value?.status) ? value.status : 'error';
  const confidence = typeof value?.confidence === 'number' && Number.isFinite(value.confidence) && value.confidence >= 0 && value.confidence <= 1 ? value.confidence : null;
  return { status, sameProperty: status === 'ok' && typeof value.sameProperty === 'boolean' ? value.sameProperty : null,
    confidence, model: String(value?.model || '').slice(0, 100),
    evidence: (Array.isArray(value?.evidence) ? value.evidence : []).slice(0, 5).map((s) => String(s).slice(0, 250)),
    contradictions: (Array.isArray(value?.contradictions) ? value.contradictions : []).slice(0, 5).map((s) => String(s).slice(0, 250)),
    message: String(value?.message || '').slice(0, 180) };
}
export function combineVerdicts(deterministic, alibaba, openai) {
  const models = [alibaba, openai].filter((r) => r.status === 'ok' && r.sameProperty !== null);
  if (deterministic.conflitti.length) return 'conflict';
  if (models.some((r) => r.contradictions.length)) return 'conflict';
  if (models.some((r) => r.sameProperty) && models.some((r) => !r.sameProperty)) return 'disagreement';
  if (models.length && models.every((r) => !r.sameProperty)) return 'different';
  if (models.length && models.every((r) => r.sameProperty && r.confidence >= 0.9 && r.evidence.length)) return models.length === 2 ? 'agreement' : 'single-positive';
  return 'uncertain';
}
export function resultForJob(job, outputs) {
  return job.pairs.map((pair) => {
    const alibaba = cleanVerdict(outputs?.alibaba?.find((r) => r.id === pair.id));
    const openai = cleanVerdict(outputs?.openai?.find((r) => r.id === pair.id));
    return { id: pair.id, aKey: pair.aKey, bKey: pair.bKey, deterministic: pair.deterministic, alibaba, openai,
      summary: combineVerdicts(pair.deterministic, alibaba, openai) };
  });
}
const save = (db, store, k, v, now) => db.prepare('INSERT INTO registry (store,k,v,updated_at) VALUES (?,?,?,?) ON CONFLICT(store,k) DO UPDATE SET v=excluded.v,updated_at=excluded.updated_at').bind(store, k, JSON.stringify(v), now).run();
export async function workerStatus(db, now = Date.now()) {
  const row = parse((await q(db, 'SELECT v FROM registry WHERE store=? AND k=?', WORKER_STORE, 'local'))[0]);
  return { online: Boolean(row && now - row.at < 45000), providers: row?.providers || null };
}
export async function getJob(db, id) {
  if (!/^[a-f0-9]{64}$/.test(String(id))) throw new Error('Richiesta AI non valida.');
  return parse((await q(db, 'SELECT v FROM registry WHERE store=? AND k=?', JOB_STORE, id))[0]);
}
export function publicJob(job) {
  if (!job) return null;
  const { claimId, pairs, ...safe } = job;
  return { ...safe, pairCount: pairs.length };
}
export async function startJob(db, data, targetKey, stamp, now = Date.now()) {
  if (stamp !== data.generatedAt) throw new Error('Dati del sito aggiornati: ricarica la pagina prima della verifica AI.');
  const review = reviewPairs(data, targetKey), worker = await workerStatus(db, now);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([DUP_AI_VERSION, review, worker.providers])));
  const id = [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, '0')).join('');
  if (!review.pairs.length) return { job: { id, targetKey, state: 'done', result: [], pairCount: 0, createdAt: now, updatedAt: now }, cached: false, worker };
  const old = await getJob(db, id);
  const retryable = old?.state === 'error' || old?.state === 'done' && old.result?.length && old.result.every((r) => r.alibaba.status !== 'ok' && r.openai.status !== 'ok');
  if (old && now - old.createdAt < CACHE_MS && !retryable) return { job: publicJob(old), cached: true, worker };
  if (!worker.online) throw new Error('Processo AI locale non disponibile. Avvialo con npm run ai:worker.');
  if (!Object.values(worker.providers || {}).some((p) => p.available)) throw new Error('Nessun modello disponibile: accedi a Codex con ChatGPT oppure configura Alibaba standard.');
  const active = await q(db, 'SELECT k FROM registry WHERE store=? AND json_extract(v,\'$.state\') IN (\'queued\',\'running\') AND updated_at>? LIMIT 3', JOB_STORE, now - LEASE_MS);
  if (active.length >= 3) throw new Error('Sono gia in corso tre verifiche AI. Attendi il completamento.');
  const job = { id, version: DUP_AI_VERSION, targetKey, pairs: review.pairs, state: review.pairs.length ? 'queued' : 'done',
    result: [], createdAt: now, updatedAt: now, attempts: 0 };
  // Same request in two tabs creates only one durable job.
  await db.prepare("INSERT INTO registry (store,k,v,updated_at) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM registry WHERE store=? AND json_extract(v,'$.createdAt')>?)<6 AND (SELECT COUNT(*) FROM registry WHERE store=? AND json_extract(v,'$.state') IN ('queued','running') AND updated_at>?)<3 ON CONFLICT(store,k) DO NOTHING")
    .bind(JOB_STORE, id, JSON.stringify(job), now, JOB_STORE, now - 3600000, JOB_STORE, now - LEASE_MS).run();
  if (retryable || old && now - old.createdAt >= CACHE_MS) {
    await db.prepare('UPDATE registry SET v=?,updated_at=? WHERE store=? AND k=? AND v=?').bind(JSON.stringify(job), now, JOB_STORE, id, JSON.stringify(old)).run();
  }
  const stored = await getJob(db, id);
  if (!stored) throw new Error("Budget AI raggiunto: massimo sei nuove verifiche per ora. I risultati gia salvati restano disponibili.");
  return { job: publicJob(stored), cached: false, worker };
}
export async function heartbeat(db, providers, now = Date.now()) {
  const cleanProviders = Object.fromEntries(['alibaba', 'openai'].map((name) => [name, { available: providers?.[name]?.available === true,
    model: String(providers?.[name]?.model || '').slice(0, 100), message: String(providers?.[name]?.message || '').slice(0, 180) }]));
  await save(db, WORKER_STORE, 'local', { at: now, providers: cleanProviders }, now);
}
export async function claimJob(db, providers, now = Date.now()) {
  await heartbeat(db, providers, now);
  const rows = await q(db, 'SELECT v FROM registry WHERE store=? AND updated_at>? AND (json_extract(v,\'$.state\')=\'queued\' OR (json_extract(v,\'$.state\')=\'running\' AND updated_at<?)) ORDER BY updated_at LIMIT 1', JOB_STORE, now - CACHE_MS, now - LEASE_MS);
  const job = parse(rows[0]);
  if (!job) return null;
  const next = { ...job, state: job.attempts >= 2 ? 'error' : 'running', claimId: crypto.randomUUID(), attempts: job.attempts + 1, updatedAt: now };
  const result = await db.prepare('UPDATE registry SET v=?,updated_at=? WHERE store=? AND k=? AND v=?')
    .bind(JSON.stringify(next), now, JOB_STORE, job.id, rows[0].v).run();
  if (!result.meta?.changes || next.state === 'error') return null;
  return next;
}
export async function completeJob(db, id, claimId, outputs, now = Date.now()) {
  const job = await getJob(db, id);
  if (!job || job.claimId !== claimId) throw new Error('Risultato AI scaduto o non assegnato a questo processo.');
  if (job.state === 'done') return publicJob(job);
  if (job.state !== 'running') throw new Error('Richiesta AI non in esecuzione.');
  const next = { ...job, state: 'done', result: resultForJob(job, outputs), updatedAt: now };
  const saved = await db.prepare('UPDATE registry SET v=?,updated_at=? WHERE store=? AND k=? AND v=?')
    .bind(JSON.stringify(next), now, JOB_STORE, id, JSON.stringify(job)).run();
  if (!saved.meta?.changes) throw new Error('Assegnazione AI cambiata: risultato non salvato.');
  return publicJob(next);
}
