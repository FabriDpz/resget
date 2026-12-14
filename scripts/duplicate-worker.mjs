// Run the trusted local executor: npm run ai:worker. No incoming network port.
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { localAiEnv, modelConfig, publicProviders, evaluateModels } from '../core/dup-ai-local.mjs';
export async function deliverPending(dir, request) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir).filter((n) => /^[a-f0-9]{64}\.json$/.test(n))) {
    const file = path.join(dir, name);
    let body;
    try { body = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error('Risultato AI locale non leggibile: controlla la cache del processo.'); }
    try { await request(body); }
    catch (e) { if (e.status !== 409) throw e; }
    try { fs.unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
}
export async function runWorker({ url = 'http://127.0.0.1:8789', once = false, intervalMs = 8000, env = localAiEnv() } = {}) {
  const base = new URL(url);
  const pendingDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.wrangler/dup-ai-results');
  if (base.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) throw new Error('Il processo AI richiede HTTPS o localhost.');
  if (!env.CHAT_PASSWORD || !env.DUP_WORKER_TOKEN) throw new Error('Configura CHAT_PASSWORD e DUP_WORKER_TOKEN in .dev.vars (npm run dev prepara il token locale).');
  const request = async (body) => {
    const r = await fetch(new URL('/api/duplicates', base), { method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json', 'X-Chat-Auth': env.CHAT_PASSWORD, 'X-Dup-Worker-Token': env.DUP_WORKER_TOKEN }, body: JSON.stringify(body) });
    if (!r.ok) { const error = new Error('Worker sito HTTP ' + r.status); error.status = r.status; throw error; }
    return r.json();
  };
  console.log('[dup-ai] Processo locale avviato; nessun modello viene chiamato finche non arriva una richiesta dal sito.');
  do {
    let heartbeat;
    try {
      await deliverPending(pendingDir, request);
      const cfg = modelConfig(env), providers = publicProviders(cfg);
      const { job } = await request({ action: 'claim', providers });
      if (job) {
        console.log(`[dup-ai] Analisi ${job.id.slice(0, 10)}: ${job.pairs.length} coppie.`);
        heartbeat = setInterval(() => request({ action: 'heartbeat', providers }).catch(() => {}), 15000);
        const outputs = await evaluateModels(job.pairs, cfg);
        fs.mkdirSync(pendingDir, { recursive: true });
        const pending = path.join(pendingDir, job.id + '.json');
        const body = { action: 'complete', id: job.id, claimId: job.claimId, outputs };
        fs.writeFileSync(pending + '.tmp', JSON.stringify(body), { mode: 0o600 });
        fs.renameSync(pending + '.tmp', pending);
        // Retry delivery only; persist outputs across network failures/restarts.
        for (let attempt = 0; ; attempt++) {
          try { await deliverPending(pendingDir, request); break; }
          catch (e) { if (attempt >= 3) throw e; await new Promise((r) => setTimeout(r, 2000)); }
        }
        console.log(`[dup-ai] Analisi ${job.id.slice(0, 10)} completata.`);
      }
    } catch (e) { console.log('[dup-ai] ' + e.message + '; riprovo senza eseguire nuovi giudizi.'); }
    finally { if (heartbeat) clearInterval(heartbeat); }
    if (!once) await new Promise((r) => setTimeout(r, intervalMs));
  } while (!once);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--url');
  runWorker({ url: i >= 0 ? process.argv[i + 1] : process.env.RADAR_DUP_WORKER_URL || undefined, once: process.argv.includes('--once') })
    .catch((e) => { console.error('[dup-ai] ' + e.message); process.exitCode = 1; });
}
