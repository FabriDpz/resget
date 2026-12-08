// Conversione PDF → immagini PNG per la vision locale (pdf-to-img + @napi-rs/canvas,
// entrambi puri JS/wasm: niente binari di sistema). Una pagina = un'immagine.
// Limiti prudenti: maxPages pagine, scala contenuta (la GPU è una Iris Xe).
// Mai throw verso il chiamante: { ok, files, error }.

import fs from 'node:fs';
import path from 'node:path';

export const PDF_LIMITS = { maxPages: 6, scale: 1.6, maxBytesOut: 4 * 1024 * 1024 };

// Converte un PDF locale in PNG dentro outDir (creata se assente).
// Ritorna { ok, files: [path assoluti], pages, error }.
export async function pdfToImages(pdfFile, outDir, { maxPages = PDF_LIMITS.maxPages, scale = PDF_LIMITS.scale, log = () => {} } = {}) {
  try {
    if (!fs.existsSync(pdfFile)) return { ok: false, files: [], error: 'PDF assente' };
    const { pdf } = await import('pdf-to-img');
    fs.mkdirSync(outDir, { recursive: true });
    const files = [];
    let n = 0;
    const doc = await pdf(pdfFile, { scale });
    for await (const image of doc) {
      n++;
      if (n > maxPages) break;
      if (image.length > PDF_LIMITS.maxBytesOut) { log(`[pdf] pagina ${n} troppo grande, salto`); continue; }
      const f = path.join(outDir, `pagina-${String(n).padStart(2, '0')}.png`);
      fs.writeFileSync(f, image);
      files.push(f);
    }
    if (!files.length) return { ok: false, files: [], error: 'nessuna pagina convertibile' };
    return { ok: true, files, pages: n };
  } catch (e) {
    return { ok: false, files: [], error: String(e.message || e).slice(0, 200) };
  }
}
