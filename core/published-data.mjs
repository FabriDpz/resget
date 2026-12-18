import { unpackCatalog } from './catalog-codec.mjs';

// Assets stay behind the existing site gate. Fetch directly through the binding,
// never through a public network request or another invocation of the Worker.
const caches = new WeakMap();
function cacheFor(env) {
  const assets = env?.ASSETS;
  if (!assets?.fetch) throw new Error('Catalogo non disponibile: binding ASSETS mancante.');
  if (!caches.has(assets)) caches.set(assets, {});
  return { assets, cache: caches.get(assets) };
}
async function readAsset(assets, file) {
  const response = await assets.fetch(new Request(new URL(file, 'https://radar.invalid')));
  if (!response.ok) throw new Error(`Catalogo non disponibile (HTTP ${response.status}).`);
  return response.json();
}
export async function publishedManifest(env) {
  const { assets, cache } = cacheFor(env);
  if (!cache.manifest || Date.now() >= cache.expires) {
    cache.expires = Date.now() + 30000;
    cache.manifest = readAsset(assets, '/catalog-manifest.json').then((m) => {
      if (!/^\/catalog-[a-f0-9]{20}\.json$/.test(m.asset) || !m.datiOk) throw new Error('Manifest catalogo non valido.');
      return m;
    }).catch((e) => { cache.manifest = null; throw e; });
  }
  return cache.manifest;
}
export async function loadPublishedData(env) {
  const { assets, cache } = cacheFor(env);
  const manifest = await publishedManifest(env);
  if (cache.asset !== manifest.asset) {
    cache.asset = manifest.asset;
    const pending = readAsset(assets, manifest.asset).then(unpackCatalog);
    cache.data = pending;
    pending.catch(() => { if (cache.data === pending) cache.asset = null; });
  }
  return cache.data;
}
