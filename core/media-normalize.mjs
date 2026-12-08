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

// Ritorna il path del file utilizzabile dalla vision (originale o convertito),
// o null se il formato è inutilizzabile (SVG/icone): il chiamante lo salta.
export async function visionReadyImage(file, contentType = '') {
  const ct = String(contentType || '').toLowerCase();
  if (UNUSABLE.has(ct)) return null;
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
