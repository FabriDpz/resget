// Normalizzazione immagini per la vision locale: alcuni CDN (Subito) servono
// AVIF, che i modelli Ollama non decodificano. sharp converte al volo in JPEG
// accanto all'originale (cache: <file>.vision.jpg, mai riscritto se esiste).
// JPEG/PNG passano invariati. Mai throw: ritorna il file originale se la
// conversione non serve o fallisce.

import fs from 'node:fs';
import path from 'node:path';

const NEEDS_CONVERT = new Set(['image/avif', 'image/heic', 'image/heif', 'image/gif', 'image/tiff', 'image/webp']);
// Formati che NESSUN modello vision accetta (loghi/icone SVG finiscono nel
// media per via dei selettori img generici): scartati, non convertiti.
const UNUSABLE = new Set(['image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon']);

// URL che non sono MAI foto dell'immobile: avatar agenzia (idealista
// profilephotos, stesso file su 108 annunci) e foto offuscate di annunci
// correlati (/blur/). Vale anche per i file già in archivio dai run passati.
export const UNUSABLE_URL = /logo|icon|placeholder|default-no-margin|profilephotos|\/blur\//i;

// Foto trovit dei CORRELATI: la pagina detail mostra "Annunci simili" e un
// selettore img generico ne raccoglieva le foto → sha condivisi → megacluster
// da 410 fonti (09/12). La chiave immagine è /v1/<base64 {"key":"…_<idIMG>.jpg"}>
// dove idIMG ≠ id annuncio, MA la galleria VERA usa tutte lo stesso idIMG
// (…i2, …i3, …i4). Regola: la PRIMA foto in ordine DOM è l'header della scheda
// (verificato su 200 annunci); le successive sono dello stesso immobile solo
// se la chiave contiene lo stesso idIMG (con suffisso iN opzionale).
// Ritorna la lista filtrata; fail-open su URL non decodificabili.
export function trovitOwnPhotos(urls) {
  const list = (Array.isArray(urls) ? urls : []).filter((u) => typeof u === 'string');
  const keyOf = (u) => {
    if (!/images\.trovit\.com\/v1\//i.test(u)) return null;
    const b64 = u.split('/v1/')[1]?.split(/[?#]/)[0] || '';
    try { return JSON.parse(Buffer.from(b64.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')).key || null; }
    catch { return null; }
  };
  const idImgOf = (key) => key?.match(/_(\d{10,})(?:i\d+)?\.jpe?g$/i)?.[1] || null;
  const first = list.find((u) => idImgOf(keyOf(u)));
  const baseId = first ? idImgOf(keyOf(first)) : null;
  if (!baseId) return list; // nessuna foto trovit decodificabile: non filtrare
  return list.filter((u) => {
    const key = keyOf(u);
    if (key == null) return true; // CDN del portale d'origine: fidati dell'adapter
    const id = idImgOf(key);
    return id === baseId;
  });
}

// Ritorna il path del file utilizzabile dalla vision (originale o convertito),
// o null se il formato è inutilizzabile (SVG/icone): il chiamante lo salta.
// `url` opzionale: l'URL d'origine del media, per scartare avatar/correlati.
export async function visionReadyImage(file, contentType = '', url = '') {
  const ct = String(contentType || '').toLowerCase();
  if (UNUSABLE.has(ct)) return null;
  if (url && UNUSABLE_URL.test(String(url))) return null;
  const ext = path.extname(file).toLowerCase();
  const guess = ext === '.avif' ? 'image/avif' : ext === '.heic' ? 'image/heic' : ct;
  if (!NEEDS_CONVERT.has(guess)) return file;
  const out = `${file}.vision.jpg`;
  if (fs.existsSync(out)) return out;
  try {
    const { default: sharp } = await import('sharp');
    // Ridimensiona solo se enorme: la vision non ha bisogno di 4000px.
    await sharp(file).resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 }).toFile(out);
    return out;
  } catch {
    return file; // conversione fallita: meglio l'originale (il modello dirà null)
  }
}
