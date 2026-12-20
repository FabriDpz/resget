// Aggiorna solo verifiche/link e cluster di un catalogo gia generato.
// Non raccoglie nuovi annunci, non ricalcola giudizi umani o registri AI/D1.
import fs from 'node:fs';
import path from 'node:path';
import { parseSiteData, assertValidSiteData } from '../core/site-validation.mjs';
import { applyListingChecks, applyClusterAvailability } from '../core/listing-checks.mjs';
import { deduplicate } from '../core/dedup.mjs';
import { detectAffitto } from '../core/filters.mjs';
import { writeCatalogAssets } from '../core/catalog-assets.mjs';

const root = path.dirname(import.meta.dirname);
const dir = path.join(root, 'site');
const payload = parseSiteData(fs.readFileSync(path.join(dir, 'data.js'), 'utf8'));
assertValidSiteData(payload);
const cache = JSON.parse(fs.readFileSync(path.join(root, 'core/origini-cache.json'), 'utf8'));
const reviews = JSON.parse(fs.readFileSync(path.join(root, 'core/listing-reviews.json'), 'utf8'));
const ads = payload.portals.flatMap((p) => p.ads);
applyListingChecks(ads, cache, reviews);
// Conserva le fusioni gia confermate nel catalogo (comprese quelle AI).
const knownPairs = payload.global.ads.flatMap((a) => {
  const keys = (a.fonti || []).map((f) => `${f.portale}:${f.id}`);
  return keys.slice(1).map((key) => [keys[0], key]);
});
const clusters = deduplicate(ads.filter((a) => !detectAffitto(a)), {
  verifiedPairs: [...knownPairs, ...reviews.duplicates.map((r) => r.keys)],
});
applyClusterAvailability(ads, clusters);
const rentals = ads.filter(detectAffitto);
payload.global.ads = clusters.map((c) => ({ ...c.winner, fonti: c.fonti, duplicati: c.duplicati, multiPortale: c.fonti.length > 1 }))
  .concat(rentals.map((a) => ({ ...a, fonti: [{ portale: a.portale, id: a.id, url: a.url, prezzo: a.prezzo }], duplicati: 0, multiPortale: false })));
payload.global.duplicatiRimossi = ads.length - payload.global.ads.length;
payload.global.multiPortale = payload.global.ads.filter((a) => a.multiPortale).length;
for (const list of [payload.leadAffitti, payload.opportunitaAffitti, payload.colli?.ads]) if (list) applyListingChecks(list, cache, reviews);
payload.linksReviewedAt = new Date().toISOString();
assertValidSiteData(payload);
fs.writeFileSync(path.join(dir, 'data.js'), '// Generato da refresh-listing-checks.mjs\nwindow.RADAR_DATA = ' + JSON.stringify(payload).replace(/</g, '\\u003c') + ';\n');
for (const file of ['index.html', 'app.js', 'style.css', 'theme.js', 'font.js', 'price-chart.js']) fs.copyFileSync(path.join(root, 'site-src', file), path.join(dir, file));
for (const file of ['scarti-core.js', 'motivi-scarto-core.js', 'dup-core.js', 'scarti-identita.js']) fs.copyFileSync(path.join(root, 'core', file), path.join(dir, file));
writeCatalogAssets(dir, payload);
console.log(`Verifiche aggiornate: ${ads.length} annunci, ${payload.global.ads.length} immobili unici.`);
