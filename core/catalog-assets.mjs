import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { packCatalog, unpackCatalog } from './catalog-codec.mjs';

export function writeCatalogAssets(dir, data) {
  const packed = JSON.stringify(packCatalog(data)).replace(/</g, '\\u003c');
  const hash = createHash('sha256').update(unpackCatalog.toString()).update(packed).digest('hex').slice(0, 20);
  const base = `catalog-${hash}`;
  fs.writeFileSync(path.join(dir, `${base}.json`), packed);
  fs.writeFileSync(path.join(dir, `${base}.js`), `window.RADAR_DATA = (${unpackCatalog.toString()})(${packed});\n`);
  fs.writeFileSync(path.join(dir, 'catalog-manifest.json'), JSON.stringify({
    asset: `/${base}.json`,
    generatedAt: data.generatedAt,
    datiOk: Array.isArray(data.global?.ads),
    // D65: hash dei profili pubblicati (null se il payload non li porta) —
    // il Worker lo confronta con i paramsHash salvati per il badge "da applicare".
    profilesHash: typeof data.profiles?.hash === 'string' ? data.profiles.hash : null,
  }));
  const index = path.join(dir, 'index.html');
  if (fs.existsSync(index)) {
    let html = fs.readFileSync(index, 'utf8').replace(/(<script\s+src=")(?:(?:data|catalog-[a-f0-9]+)\.js)(?:\?[^"\s]*)?("[^>]*>)/g, `$1${base}.js$2`);
    html = html.replace(/(src|href)="([^":/]+\.(?:js|css))(?:\?[^"\s]*)?"/g, (match, attr, file) => {
      if (file.startsWith('catalog-') || !fs.existsSync(path.join(dir, file))) return match;
      const version = createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex').slice(0, 12);
      return `${attr}="${file}?v=${version}"`;
    });
    fs.writeFileSync(index, html);
  }
  return { asset: `/${base}.json`, bytes: Buffer.byteLength(packed) };
}
