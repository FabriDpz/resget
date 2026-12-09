// Hash fotografici per il dedup cross-portale: gli aggregatori (trovit, mitula,
// flatsearch…) copiano le FOTO dell'annuncio originale. Stesso hash = stessa
// foto → stesso immobile, anche quando mq/testo/indirizzo sono riscritti.
// Due livelli:
//   sha1 dei byte: identità esatta (CDN che riserve lo stesso file);
//   dHash 8x8 (sharp, già dipendenza): tollerante a re-encode/resize del CDN.
//   Lo specchio (foto specchiata, caso trovit 1500/4140) si cattura salvando
//   anche l'hash della versione mirror: dHash è simmetrico per colonne.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { mediaPaths, loadManifest } from './media.mjs';
import { visionReadyImage, UNUSABLE_URL, trovitOwnPhotos } from './media-normalize.mjs';

const CACHE_FILE_DEFAULT = 'photo-hash.json';

// dHash: griglia 9x8, bit = pixel(x) > pixel(x+1). 64 bit → 16 hex.
export async function dHashFile(file) {
  try {
    const { default: sharp } = await import('sharp');
    const { data } = await sharp(file).greyscale().resize(9, 8, { fit: 'fill' })
      .raw().toBuffer({ resolveWithObject: true });
    let bits = '';
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) bits += data[y * 9 + x] > data[y * 9 + x + 1] ? '1' : '0';
    }
    // BigInt per convertire 64 bit in hex compatto.
    return BigInt(`0b${bits}`).toString(16).padStart(16, '0');
  } catch {
    return null;
  }
}

// Specchio orizzontale dell'hash: ribalta ogni riga di 8 bit e inverte il
// confronto (a>b diventa b>a → NOT del bit ribaltato).
export function mirrorHash(hex) {
  const bits = BigInt(`0x${hex}`).toString(2).padStart(64, '0');
  let out = '';
  for (let y = 0; y < 8; y++) {
    const row = bits.slice(y * 8, y * 8 + 8);
    out += [...row].reverse().map((b) => (b === '1' ? '0' : '1')).join('');
  }
  return BigInt(`0b${out}`).toString(16).padStart(16, '0');
}

export function hammingHex(a, b) {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

// Carica/crea la cache persistente { "<portale>:<id>": { sha: [...], d: [...] } }.
export function loadPhotoHashCache(rootDir) {
  try { return JSON.parse(fs.readFileSync(path.join(rootDir, CACHE_FILE_DEFAULT), 'utf8')); } catch { return {}; }
}
export function savePhotoHashCache(rootDir, cache) {
  fs.writeFileSync(path.join(rootDir, CACHE_FILE_DEFAULT), JSON.stringify(cache, null, 2));
}

// Hash delle prime foto (max 3) di un annuncio già nell'archivio media.
// Cache per chiave annuncio + URL referenziati: se l'adapter cambia le foto
// (fix 09/12: trovit raccoglieva anche i correlati di ALTRI annunci) gli hash
// si ricalcolano sul nuovo set, mai sulla cache vecchia.
// IMPORTANTE: si considerano SOLO gli URL oggi referenziati dall'annuncio.
// Il manifest accumula anche foto di run passati (es. correlati rimossi):
// hasharle creava identità condivise tra annunci diversi → megacluster.
export async function hashesForAd(ad, rootDir, cache) {
  const key = `${ad.portale}:${ad.id}`;
  const urls = trovitOwnPhotos([...new Set([...(Array.isArray(ad.fotoLista) ? ad.fotoLista : []), ad.foto]
    .filter((u) => typeof u === 'string' && /^https?:/i.test(u) && !UNUSABLE_URL.test(u)))]).slice(0, 3);
  const sig = urls.join('|');
  if (cache[key] && cache[key].sig === sig) return cache[key];
  // Foto cambiate/rimosse: la vecchia identità non vale più. Si cancella
  // SUBITO, anche se il ricalcolo non produce hash (annuncio oggi senza foto:
  // tenere la cache vecchia lo farebbe fondere col cluster dell'avatar).
  delete cache[key];
  const { dir } = mediaPaths(rootDir, ad.portale, ad.id);
  const manifest = loadManifest(dir);
  const entries = urls.map((u) => ({ url: u, e: manifest.files?.[u] })).filter(({ e }) => e?.file && !/pdf/i.test(e.contentType || e.file));
  if (!entries.length) return null;
  const sha = [];
  const d = [];
  for (const { url, e } of entries) {
    const file = path.join(dir, e.file);
    if (!fs.existsSync(file)) continue;
    const ready = await visionReadyImage(file, e.contentType, url);
    if (!ready) continue; // SVG/icone/avatar: nessuna identità fotografica, NEANCHE sha
    // Lo sha1 si calcola SOLO su foto vere: 108 annunci idealista avevano il
    // logo SVG come "foto" → stesso sha su tutti → megacluster falso nel dedup.
    try { sha.push(crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 16)); } catch { continue; }
    const h = await dHashFile(ready);
    if (h) { d.push(h); d.push(mirrorHash(h)); }
  }
  if (!sha.length && !d.length) return null;
  cache[key] = { sig, sha: [...new Set(sha)], d: [...new Set(d)] };
  return cache[key];
}

// Indici per il matching: sha esatto e bucket dHash (prefisso 4 hex).
// Il confronto Hamming ≤ 6/64 avviene solo dentro bucket vicini.
export function buildPhotoIndex(adsWithHashes) {
  const bySha = new Map();
  const byPrefix = new Map();
  for (const { key, hashes } of adsWithHashes) {
    if (!hashes) continue;
    for (const h of hashes.sha || []) {
      if (!bySha.has(h)) bySha.set(h, []);
      bySha.get(h).push(key);
    }
    for (const h of hashes.d || []) {
      const p = h.slice(0, 4);
      if (!byPrefix.has(p)) byPrefix.set(p, []);
      byPrefix.get(p).push({ key, h });
    }
  }
  return { bySha, byPrefix };
}
