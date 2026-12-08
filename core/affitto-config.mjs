// ---------------------------------------------------------------------------
// Configurazione analisi OPPORTUNITÀ ACQUISTO DA AFFITTI.
// Più ampia di leadAffittoPrivato: include anche le agenzie, nessun vincolo
// BIG/SMA. Tutti i valori sono STIME INDICATIVE modificabili: non perizie.
// ---------------------------------------------------------------------------

export const AFFITTO_CONFIG = {
  benchmark: {
    // Comparabili minimi per usare la mediana di zona; sotto soglia si usa
    // la mediana comunale (segnalato nell'analisi). Se anche il comune è
    // sotto soglia il segnale canone salta (fail-closed: niente benchmark).
    minComparabiliZona: 4,
    minComparabiliComune: 8,
    // Sconto minimo del canone €/m² rispetto alla mediana per dare punti:
    // 0.20 = canone ≤ 80% della mediana.
    scontoCanoneMinimo: 0.20,
    // Sconto a cui il punteggio canone è pieno (proporzionale sotto).
    scontoPienoPunteggio: 0.35,
    // Comparabili validi: scarta stanze/stanzette (≤15 m²) e prezzi spurii
    // (canone ≤100 €: posti letto, box, errori di parsing).
    minSuperficieMqComparabile: 15,
    minCanoneComparabile: 100,
    // Plausibilità del canone dell'annuncio analizzato: fuori.range il
    // segnale canone salta, gli altri segnali restano.
    canoneMinPlausibile: 150,
    canoneMaxPlausibile: 5000,
  },
  pesi: {
    // Score 0–100 = keyword ristrutturare (25) + canone sotto mercato (30)
    // + stale (20) + vision foto (25) + proprietario motivato (10).
    keywordRistrutturareSingola: 10,
    keywordRistrutturareMax: 25,
    canoneSottoMercatoMax: 30,
    // Stale: ≥120 giorni online → 12 punti; ogni ribasso canone 4 punti.
    staleGiorniSoglia: 120,
    staleGiorniPunti: 12,
    staleRibassoSingolo: 4,
    staleRibassoMax: 8,
    // Vision (gestita dal chiamante): punti SOLO se datato === true e
    // confidence ≥ 0.6. Sotto soglia: nessun punto, foto "da verificare".
    visionMax: 25,
    visionConfidenceMinima: 0.6,
    keywordMotivatoSingola: 5,
    keywordMotivatoMax: 10,
  },
  soglie: {
    // Semaforo: alto ≥ 50, medio ≥ 30, sotto basso.
    alto: 50,
    medio: 30,
  },
  // Keyword "datato / da ristrutturare" (regex, case-insensitive).
  // NB: "no ascensore" NON è un segnale di acquisto, non includerlo.
  keywordRistrutturare: [
    'da ristrutturare',
    'ristrutturazione',
    '\\bdatat[oaie]\\b',
    "anni\\s*['’]?[678]0",
    '\\boriginal[ei]\\b',
    'da ammodernare',
    'necessit[aà]\\s+(?:di\\s+)?lavori',
    'da rinfrescare',
    'arredamento\\s+anni',
  ],
  // Keyword "proprietario motivato" adattate al contesto affitto: chi affitta
  // un immobile libero/ereditato/da liquidare può essere aperto a vendere.
  keywordMotivato: [
    'libero subito',
    'successione',
    'eredit[àa]',
    'ered[ei]',
    'trasferim',
    'urgent',
    'trattabil',
  ],
};