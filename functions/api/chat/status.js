// GET /api/chat/status — stesso contratto del server locale (chat-server.mjs).
// Dietro il gate del sito (functions/_middleware.js radice): senza cookie di
// sito valido o X-Chat-Auth risponde 401 e il client invita a ricaricare.
import { publishedManifest } from '../../../core/published-data.mjs';

export async function onRequestGet(context) {
  const { env } = context;
  const provider = env.AI_PROVIDER || 'token-plan';
  const model = env.AI_MODEL || 'qwen3.8-flash';
  let datiOk = false;
  try { datiOk = Boolean((await publishedManifest(env)).datiOk); } catch { /* unavailable */ }
  const enabled = Boolean(env.AI_API_KEY) && datiOk;
  return Response.json({
    enabled,
    provider,
    model,
    datiOk,
    budgetOrario: Number(env.CHAT_MAX_CALLS_PER_HOUR || 60),
  });
}
