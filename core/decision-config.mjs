// Configurazione del pilot decision-model (Alibaba `decision-model-preview`,
// preview fino al 14/12/2026). Risposte tipizzate con probabilità:
//   choice (opzioni discrete) · noul (sì/no) · score (livelli basso→alto).
// Complementare alle regole deterministiche: MAI un veto, solo ranking
// additivo con evidenza (stesso contratto fail-closed della vision).
// Il pilot gira su un sottoinsieme (BIG/SMA + RENO + opportunità affitto).

export const DECISION_CONFIG = {
  // VERIFICATO LIVE 08/12: `decision-model` (Qwen Domain Model) è INCLUSO nel
  // Token Plan — endpoint del piano, nessuna chiave aggiuntiva né costi extra.
  model: 'decision-model',
  configProfile: 'token-plan',
  baseUrl: 'https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1',

  // Esteso a TUTTI gli annunci (08/12, dopo pilot 30/30 riuscito): ~1 s/annuncio
  // sull'endpoint del piano. `pilotMaxAds` resta il default del sottoinsieme
  // prioritario quando si passa --pilot.
  pilotMaxAds: 30,
  maxQuestionsPerCall: 8, // latenza ~lineare nel numero di domande (max 16)

  // Soglie fail-closed: sotto soglia la risposta è registrata ma NON usata.
  minProbability: 0.6,

  // Pesi del bonus "promettente" (punti sul ranking, mai penalità).
  bonus: {
    scoreAlto: 15,
    scoreMedio: 7,
    trattabileTrue: 8,
    privatoTrue: 5,
  },
};

// Tabella domande del pilot immobiliare. `criteria` degli score è un ARRAY
// ordinato dal livello più basso al più alto (vincolo API verificato live).
export const DECISION_QUESTIONS = {
  promettente: {
    type: 'score',
    instructions:
      'Per un piccolo investitore (budget 160.000 €, zona Bologna/Pianoro/San Lazzaro, obiettivo acquisto a sconto e rivendita dopo ristrutturazione leggera): quanto è promettente questo annuncio? Considera prezzo vs zona, stato, giorni sul mercato, ribassi e tipo di venditore.',
    criteria: [
      'basso: scarso margine, prezzo già tirato o rischi alti',
      'medio: margine discreto, merita un approfondimento',
      'alto: ottimo margine potenziale, da contattare subito',
    ],
  },
  trattabile: {
    type: 'noul',
    instructions:
      'Dai segnali dell\'annuncio (testo, ribassi, giorni online, motivazioni dichiarate come trasferimento/eredità/libero subito), il venditore sembra disposto a trattare sotto il prezzo richiesto?',
  },
  contatto_prioritario: {
    type: 'choice',
    instructions: 'Qual è la priorità di contatto consigliata per questo annuncio?',
    criteria: {
      subito: 'segnali forti di affare: contattare entro pochi giorni',
      settimana: 'segnali discreti: contattare entro la settimana',
      osservare: 'nessun segnale forte: monitorare senza contattare',
    },
  },
  // Verifica sotto prezzo (regola utente 08/12): un prezzo molto sotto mercato
  // spesso nasconde un non-residenziale o un'abitabilità da ottenere. Risposta
  // additiva di rischio, MAI un veto: le regole deterministiche restano sovrane.
  abitabilita_rischio: {
    type: 'score',
    instructions:
      'L\'annuncio sembra un appartamento GIÀ abitabile e residenziale, oppure ci sono segnali che sia un non-residenziale (ufficio A/10, magazzino C/2, sottotetto senza abitabilità) o con abitabilità/agibilità da ottenere? Considera prezzo/m² rispetto alla zona, terminologia (ambienti vs camere, vani, uso), impianti dichiarati e categoria catastale se citata.',
    criteria: [
      'basso: nessun segnale, appartamento residenziale già abitabile plausibile',
      'medio: segnali ambigui, verificare destinazione e abitabilità prima di contattare',
      'alto: forti segnali di non-residenziale o abitabilità mancante, probabile falso positivo',
    ],
  },
};