import { loadPublishedData } from '../../core/published-data.mjs';
import { passwordMatches } from '../../core/site-auth.mjs';
import { startJob, getJob, publicJob, workerStatus, claimJob, completeJob, heartbeat } from '../../core/dup-ai-jobs.mjs';
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
export async function onRequestGet({ request, env }) {
  if (!env.CRM_DB) return json({ error: 'Database non disponibile.' }, 503);
  try {
    const id = new URL(request.url).searchParams.get('id');
    if (!id) return json(await workerStatus(env.CRM_DB));
    const job = await getJob(env.CRM_DB, id);
    return job ? json({ job: publicJob(job) }) : json({ error: 'Verifica non trovata.' }, 404);
  } catch { return json({ error: 'Richiesta AI non valida.' }, 400); }
}
export async function onRequestPost({ request, env }) {
  if (!env.CRM_DB) return json({ error: 'Database non disponibile.' }, 503);
  let body;
  try {
    if (Number(request.headers.get('Content-Length')) > 60000) return json({ error: 'Richiesta troppo grande.' }, 413);
    const text = await request.text();
    if (text.length > 60000) return json({ error: 'Richiesta troppo grande.' }, 413);
    body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Richiesta AI non valida.' }, 400);
  } catch { return json({ error: 'JSON non valido.' }, 400); }
  try {
    if (body.action === 'start') return json(await startJob(env.CRM_DB, await loadPublishedData(env), String(body.key || ''), body.stamp), 202);
    if (!env.DUP_WORKER_TOKEN || !passwordMatches(request.headers.get('X-Dup-Worker-Token'), env.DUP_WORKER_TOKEN)) return json({ error: 'Processo AI non autorizzato.' }, 403);
    if (body.action === 'heartbeat') { await heartbeat(env.CRM_DB, body.providers); return json({ ok: true }); }
    if (body.action === 'claim') return json({ job: await claimJob(env.CRM_DB, body.providers) });
    if (body.action === 'complete') return json({ job: await completeJob(env.CRM_DB, body.id, body.claimId, body.outputs) });
    return json({ error: 'Operazione AI non valida.' }, 400);
  } catch (e) { return json({ error: String(e.message || 'Verifica AI non disponibile.') }, 409); }
}
