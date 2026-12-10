// Hook V3-Zone per analyzeReno (core/flip.mjs): inietta ad.flip.vzone senza
// creare un import circolare flip.mjs ↔ flip-zone.mjs. Il runner e build-site
// chiamano attachVZone DOPO analyzeFlip. Modulo con I/O minimo: nessuno.
import { analyzeVZone, topVZone } from './flip-zone.mjs';

// Calcola ad.flip.vzone per ogni annuncio. I "no" duri sono quelli già decisi
// da analyzeReno (motivoPool con candidato=false e nessun dato economico):
// un annuncio escluso lì (asta, locato, seminterrato, comune fuori…) non deve
// produrre tetti V3-Zone. Le esclusioni SOLO economiche del vecchio pool
// (stato non valutabile, buono stato poco scontato) NON bloccano V3-Zone:
// il nuovo modello valuta anche il buono stato poco scontato (fascia C).
const HARD_RE = /seminterr|nuda propriet|stato:|uso non residenziale|locato|demolizion|non residenziale|ipotetic|asta|affitto|comune reale|comune non ammesso|affittasi|canone/i;

export function attachVZone(ads) {
  for (const ad of ads) {
    if (!ad.flip) ad.flip = {};
    const pool = ad.flip.reno?.motivoPool || '';
    const hard = ad.flip.reno && !ad.flip.reno.candidato && HARD_RE.test(pool) ? pool : null;
    ad.flip.vzone = analyzeVZone(ad, ads, { hard });
  }
  return ads;
}

export { topVZone };