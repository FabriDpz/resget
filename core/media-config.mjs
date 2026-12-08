// ---------------------------------------------------------------------------
// Configurazione archivio media locale (foto + PDF degli annunci).
// L'archivio vive in <root>/media/, fuori da git: rigenerabile dai run.
// ---------------------------------------------------------------------------

export const MEDIA_CONFIG = {
  // Root dell'archivio, relativa al repo.
  dir: 'media',

  // Limiti di download (gentilezza + protezione disco).
  maxBytesFoto: 15 * 1024 * 1024, // 15 MB per foto
  maxBytesPdf: 40 * 1024 * 1024,  // 40 MB per PDF/brochure
  timeoutDownloadMs: 30000,

  // Pausa random [min, max] ms tra download dallo stesso host (spirito D4).
  pausaMs: [400, 900],
  // Download paralleli massimi overall.
  maxParallel: 2,

  // Pulizia protetta: un media non referenziato da NESSUN annuncio corrente
  // viene cancellato solo dopo N run consecutivi da non referenziato
  // (protegge dai run parziali/rotti).
  purgeMissingRuns: 3,
  // File su disco non presenti in alcun manifest da più di N giorni → orfani.
  purgeOrfaniGiorni: 30,
};