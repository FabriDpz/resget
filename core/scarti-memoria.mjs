import { isScartato, referenzaScarto } from './scarti.mjs';

// Match only recorded keys/URLs here. Never infer a new human decision.
export function referenceForMark(data, keys, url = '') {
  const registry = Object.fromEntries(keys.map((k) => [k, { url }]));
  const colli = data.colliByProfile ? Object.values(data.colliByProfile).flatMap((p) => p.ads || []) : (data.colli?.ads || []);
  const ads = [...(data.global?.ads || []), ...colli, ...(data.portals || []).flatMap((p) => p.ads || [])];
  const hit = ads.find((ad) => isScartato(ad, registry));
  return hit ? referenzaScarto(hit) : null;
}

export async function publishedReference(keys, url = '', loadData = null) {
  try {
    const data = typeof loadData === 'function' ? await loadData() : loadData;
    return data ? referenceForMark(data, keys, url) : null;
  }
  catch { return null; } // Standalone offline tests need no generated site.
}

export function memoryPlan(data, registry) {
  const updates = [], missing = [];
  for (const [k, entry] of Object.entries(registry.scarto || {})) {
    if (entry.identita) continue;
    const identita = referenceForMark(data, [k], entry.url);
    if (identita) updates.push({ k, identita, updatedAt: entry.updatedAt });
    else missing.push(k);
  }
  return { updates, missing };
}

export async function saveMemory(db, plan) {
  let saved = 0;
  for (let i = 0; i < plan.updates.length; i += 20) {
    const results = await db.batch(plan.updates.slice(i, i + 20).map((u) => db.prepare(
      "UPDATE marks SET identita = ? WHERE kind = 'scarto' AND k = ? AND identita IS NULL AND updated_at = ?"
    ).bind(JSON.stringify(u.identita), u.k, u.updatedAt)));
    // Wrangler repeats the aggregate metadata for every statement in a batch.
    saved += results[0]?.meta?.batch_aggregate ? Number(results[0].meta.changes || 0)
      : results.reduce((n, r) => n + Number(r.meta?.changes || 0), 0);
  }
  return saved;
}
