// ---------------------------------------------------------------------------
// GET /api/admin-local/bundle — zip del bundle statico (dist-cf) per la
// sezione Admin (D39). Il filesystem della macchina dev NON è raggiungibile
// dal Worker (e wrangler 4.168 non supporta --plugin): lo zip si costruisce
// da env.ASSETS, gli stessi file pubblicati — in `wrangler pages dev`
// coincidono con dist-cf locale, sul progetto remoto col bundle deployato.
// core/zip.mjs è puro (gira in Node e Worker).
// Dietro il gate password come tutte le /api/*.
// ---------------------------------------------------------------------------

import { buildZip } from '../../../core/zip.mjs';

// Manifest scritto da scripts/build-cf.mjs: env.ASSETS non sa elencare una
// directory, quindi l'elenco dei file viaggia come asset anch'esso.
const MANIFEST = '/__bundle-manifest.json';
const MAX_FILES = 500;

export async function onRequest({ request, env }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return Response.json({ error: 'Solo GET.' }, { status: 405 });
  }
  if (!env.ASSETS) {
    return Response.json({ error: 'ASSETS non disponibile: binding statici mancante.' }, { status: 503 });
  }
  let manifest;
  try {
    const r = await env.ASSETS.fetch(new Request(new URL(MANIFEST, request.url)));
    if (!r.ok) throw new Error(`manifest HTTP ${r.status}`);
    manifest = await r.json();
  } catch {
    return Response.json({
      error: 'Bundle senza manifest: rigenera con npm run build:cf (il manifest __bundle-manifest.json è scritto dal build).',
    }, { status: 404 });
  }
  const files = Array.isArray(manifest.files) ? manifest.files.slice(0, MAX_FILES) : [];
  try {
    const entries = [];
    for (const name of files) {
      // Difesa: niente percorsi assoluti o traversal nel manifest.
      if (typeof name !== 'string' || name.startsWith('/') || name.includes('..')) continue;
      const r = await env.ASSETS.fetch(new Request(new URL(`/${name}`, request.url)));
      if (!r.ok) continue; // file sparito tra build e deploy: si salta
      entries.push({ name: `dist-cf/${name}`, data: new Uint8Array(await r.arrayBuffer()) });
    }
    if (!entries.length) return Response.json({ error: 'Nessun file leggibile dagli asset.' }, { status: 500 });
    const zip = buildZip(entries);
    const giorno = new Date().toISOString().slice(0, 10);
    return new Response(request.method === 'HEAD' ? null : zip, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="radar-bundle-${giorno}.zip"`,
        'Content-Length': String(zip.length),
      },
    });
  } catch (e) {
    return Response.json({ error: `Bundle non costruibile: ${e.message}` }, { status: 500 });
  }
}