import fs from 'node:fs';
import path from 'node:path';
import { latestProfilePortalOutput, listProfileOutputFiles, observationTime } from './output-files.mjs';
import { CLIMA_DELTA_MIN, CLIMA_ANNO_INIZIO, CLIMA_ANNO_FINE, COMUNI_COLLI, QUOTA_MIN, PREZZO_MAX, PREZZO_TARGET } from './colli-config.mjs';
import { valutaProfilo } from './valutatore.mjs';

export function buildColli(root, profilo) {
  // D65: il fronte colli è un profilo (di base `colline`) — archivio unico,
  // il profilo va nel suffisso del nome (i legacy senza suffisso restano validi).
  const COLLI_PROFILE = profilo?.id || 'colline';
  const P = profilo?.params || {};
  const prezzoMax = P.prezzoMax ?? PREZZO_MAX;
  const prezzoTarget = P.prezzoTarget ?? PREZZO_TARGET;
  const quotaMin = P.quotaMin ?? QUOTA_MIN;
  const climaDeltaMin = P.climaDeltaMin ?? CLIMA_DELTA_MIN;
  const comuniCount = Array.isArray(P.comuni) && P.comuni.length ? P.comuni.length : COMUNI_COLLI.length;
  let f = latestProfilePortalOutput(root, 'colli', COLLI_PROFILE);
  // Run bloccato (403/anti-bot): il runner scrive annunci-*.json vuoto.
  // Il sito non deve perdere i dati dell'ultimo run riuscito: si risale
  // all'ultimo file non vuoto e si segnala il blocco.
  let blockedNote = null;
  const outDir = path.join(root, 'colli', 'output');
  if (f && JSON.parse(fs.readFileSync(f, 'utf8')).length === 0 && fs.existsSync(outDir)) {
    const summaries = listProfileOutputFiles(outDir, COLLI_PROFILE, /^run-summary-.*\.json$/i).map((x) => x.name);
    const latestSum = summaries.map((x) => ({ x, m: fs.statSync(path.join(outDir, x)).mtimeMs }))
      .sort((a, b) => b.m - a.m)[0];
    if (latestSum) {
      try {
        const s = JSON.parse(fs.readFileSync(path.join(outDir, latestSum.x), 'utf8'));
        if (s.blocked) blockedNote = { at: s.startedAt, reason: s.blocked };
      } catch { /* summary illeggibile: niente nota */ }
    }
    const nonVuoti = listProfileOutputFiles(outDir, COLLI_PROFILE).filter(({ path: file }) => {
      try { return JSON.parse(fs.readFileSync(file, 'utf8')).length > 0; } catch { return false; }
    });
    if (nonVuoti.length) {
      f = nonVuoti[0].path;
      console.warn(`[colli] ultimo run vuoto/bloccato: mantengo i dati di ${nonVuoti[0].name}`);
    }
  }
  const clima = (() => {
    try {
      const c = JSON.parse(fs.readFileSync(path.join(root, 'core', 'clima-cache.json'), 'utf8'));
      return c.riferimento && Number.isFinite(c.riferimento.mediaMax) ? {
        nome: c.riferimento.name,
        mediaMax: +c.riferimento.mediaMax.toFixed(1),
        mediaMin: c.riferimento.mediaMin != null ? +c.riferimento.mediaMin.toFixed(1) : null,
        elev: c.riferimento.elev,
        deltaMin: climaDeltaMin,
        anni: `${CLIMA_ANNO_INIZIO}-${CLIMA_ANNO_FINE}`,
      } : null;
    } catch { return null; }
  })();
  if (!f) {
    console.warn('[colli] nessun output: sezione vuota (esegui node colli/scrape.mjs)');
    return { ads: [], totale: 0, selezionati: 0, quasi: 0, esclusi: 0, source: null, riferimentoClima: clima, comuni: comuniCount, quotaMin, prezzoMax, prezzoTarget };
  }
  const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
  // D65 — riprofilatura CORRENTE: il file su disco è già profilato col profilo
  // del run (core/runner), ma i parametri Colli possono essere cambiati dal
  // sito dopo la raccolta: si riapplica applyColli coi parametri del profilo
  // pubblicato (stessa funzione del runner: una sola fonte di verità).
  const ads = raw.map((a) => {
    const ad = { ...a, portale: a.portale || 'colli' };
    const r = valutaProfilo(ad, profilo);
    return Object.assign(ad, { esitoColli: r.esito, motivazioneColli: r.motivazione, colli: r.colli });
  });
  const sel = ads.filter((a) => a.esitoColli === 'Selezionato');
  const quasi = ads.filter((a) => a.esitoColli === 'Quasi idoneo')
    .sort((a, b) => (b.colli?.quasiRank ?? 0) - (a.colli?.quasiRank ?? 0));
  console.log(`[colli] ${ads.length} annunci → ${sel.length} selezionati, ${quasi.length} quasi idonei (${path.basename(f)})`);
  return {
    ads: [...sel, ...quasi, ...ads.filter((a) => a.esitoColli !== 'Selezionato' && a.esitoColli !== 'Quasi idoneo')],
    totale: ads.length,
    selezionati: sel.length,
    quasi: quasi.length,
    esclusi: ads.length - sel.length - quasi.length,
    source: path.basename(f),
    observedAt: observationTime(raw),
    riferimentoClima: clima,
    comuni: comuniCount,
    quotaMin,
    prezzoMax,
    prezzoTarget,
    ultimoBlocco: blockedNote,
  };
}
