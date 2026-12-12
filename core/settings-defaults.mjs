// ---------------------------------------------------------------------------
// DEFAULT delle impostazioni globali (D38). Modulo PURO: nessun import Node,
// così il Worker Cloudflare (functions/api/admin) può importarlo senza
// tirarsi dietro il trasporto CLI wrangler (d1-api → fileURLToPath a top
// level, che nel runtime Worker esplode). La logica di load/save con D1
// resta in core/settings.mjs per gli script del radar.
// ---------------------------------------------------------------------------

export const SETTINGS_DEFAULTS = {
  // Riapertura scarti-per-prezzo: ribasso minimo dal prezzo allo scarto.
  riaperturaRibassoPct: 10,
  // Budget fasi AI (0 = nessun limite aggiuntivo rispetto ai flag CLI).
  visionMaxMinutes: 0,
  visionMaxAds: 0,
  decisionMaxAds: 0,
  // Portali disabilitati dal run globale (lista di id; PORTALS resta la fonte).
  portaliDisabilitati: [],
  // Retention degli snapshot D1 (quanti giorni di copie *_snapshot tenere).
  snapshotRetention: 7,
  // Salto dei dettagli già scartati/visitati (interruttore generale del ponte).
  skipMarcatiAttivo: true,
};