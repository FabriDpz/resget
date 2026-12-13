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
  // D40: tentativi massimi per dettaglio fallito (1 iniziale + ritenti inline
  // + passaggi --retry-failed orchestrati da run-all). Oltre: abbandonato.
  retryMaxTentativi: 3,
  // D40: probe leggero del listing prima di ritentare un portale il cui
  // cooldown è scaduto (evita di bruciare il run su un blocco ancora attivo).
  probePreCooldown: true,
  // D41: budget chiamate decision-model per l'auto-affinamento dei filtri.
  affinaMaxCalls: 5,
  // E17: resa zero — dopo N run consecutivi a 0 annunci (senza blocco anti-bot)
  // il portale va in quarantena e il run lo segnala esplicitamente. I portali
  // la cui listing vuota è legittima (adapter con probeChecks.minCards === 0)
  // sono esclusi dalla quarantena, non dal conteggio.
  resaZeroRunSoglia: 3,
  quarantenaAttiva: true,
  // Durata della quarantena in ore (default 24, come il cooldown).
  quarantenaOre: 24,
  // E17: watchdog dei worker di raccolta — timeout per portale in minuti
  // (0 = disattiva il timeout). Oltre il timeout il worker viene terminato e
  // ri-lanciato UNA sola volta (mai di più: ritmo D4).
  workerTimeoutMinuti: 45,
  workerRespawnMax: 1,
  // D56 — Revisione degli scarti automatici. Il run pesca a caso N annunci tra
  // quelli scartati e li mette in coda «da verificare» su D1 (tabella
  // revisione_scarti): così una regola imparata che sbaglia si vede. Il
  // campione resta PICCOLO di proposito (policy D4: controllo umano su volumi
  // personali, mai un riesame di massa) e comunque ≤ 20.
  revisioneAttiva: true,
  revisioneCampioneRun: 8,
  // Persistenza del funnel aggregato (store registry 'funnel'): i conteggi
  // visti→scartati→selezionati→…→chiusi sopravvivono al report.json del
  // singolo run e restano leggibili dal cruscotto Admin.
  funnelPersistito: true,
};