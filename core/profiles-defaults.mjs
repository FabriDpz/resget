// ---------------------------------------------------------------------------
// DEFAULT dei profili di selezione (D65). Modulo PURO: nessun import Node,
// così il Worker Cloudflare (functions/api/profiles) può importarlo senza
// tirarsi dietro fs/path (core/colli-config.mjs, core/area-designata.mjs).
//
// I valori REPLICANO le fonti autorevoli:
//   vendita  → core/filters.mjs PROFILES, core/poi-config.mjs MIN_POI_RANK,
//              core/portal-search-config.mjs DEFAULT_FILTERS (D27: 170k / 20 m²)
//   colline  → core/colli-config.mjs (D24: 40k / 25k target, quota 600, Δ 5 °C)
// test-profiles.mjs verifica l'uguaglianza: non possono divergere in silenzio.
//
// `collect` sono i filtri di RACCOLTA iniettati negli adapter (superset della
// selezione): collect.maxPrice ≥ tetto di selezione, collect.minAreaSqm ≤
// soglia mq di selezione (i due vincoli sono validati in core/profiles.mjs).
// ---------------------------------------------------------------------------

export const PROFILE_KINDS = ['vendita', 'colli'];
export const VENDITA_FAMILIES = ['big', 'sma', 'mic'];
export const VENDITA_COMUNI = ['bologna', 'pianoro', 'san lazzaro di savena'];
// Famiglia dedicata al profilo built-in ABITAZIONE (kind vendita, motore proprio).
export const ABITAZIONE_FAMILY = 'abitazione';
export const ABITAZIONE_COMUNI = ['pianoro'];
const COMMON_DEFAULTS = {
  prezzoMin: 0,
  camereEsatte: null,
  condizione: 'default',
};
const VENDITA_DEFAULTS = {
  ...COMMON_DEFAULTS,
  comuni: Object.freeze([...VENDITA_COMUNI]),
  escludiSeminterrati: true,
  escludiPianiAltiSenzaAscensore: true,
  escludiLocati: true,
  escludiAste: true,
  escludiNudaProprieta: true,
  escludiQuoteParziali: true,
};

// Comuni del fronte Colli (slug canonici di core/colli-config.mjs): 16 BO + 12 MO.
export const COMUNI_COLLI_SLUGS = [
  'sasso-marconi', 'zola-predosa', 'casalecchio-di-reno', 'monte-san-pietro',
  'valsamoggia', 'pianoro', 'monzuno', 'marzabotto', 'ozzano-dell-emilia',
  'monterenzio', 'loiano', 'monghidoro', 'san-benedetto-val-di-sambro',
  'castiglione-dei-pepoli', 'vergato', 'castel-di-casio',
  'castelnuovo-rangone', 'castelvetro-di-modena', 'spilamberto', 'vignola',
  'marano-sul-panaro', 'guiglia', 'zocca', 'montese', 'serramazzoni',
  'pavullo-nel-frignano', 'lama-mocogno', 'polinago',
];

export const DEFAULT_PROFILES = Object.freeze([
  Object.freeze({
    id: 'big',
    name: 'Split BIG',
    kind: 'vendita',
    builtIn: true,
    params: Object.freeze({
      ...VENDITA_DEFAULTS,
      family: 'big',
      maxPrezzo: 170000,
      minCamere: 2,
      maxCamere: null,
      minLocali: 2,
      minSuperficie: 45,
      bilocaliRule: true,
      maxKm: 3,
      minPoi: 25,
      collect: Object.freeze({ maxPrice: 170000, minAreaSqm: 20 }),
    }),
  }),
  Object.freeze({
    id: 'sma',
    name: 'Split SMA',
    kind: 'vendita',
    builtIn: true,
    params: Object.freeze({
      ...VENDITA_DEFAULTS,
      family: 'sma',
      maxPrezzo: 150000,
      minCamere: 1,
      maxCamere: 1,
      minLocali: 1,
      minSuperficie: 45,
      bilocaliRule: false,
      maxKm: 3,
      minPoi: 25,
      collect: Object.freeze({ maxPrice: 170000, minAreaSqm: 20 }),
    }),
  }),
  Object.freeze({
    id: 'mic',
    name: 'Split MIC',
    kind: 'vendita',
    builtIn: true,
    params: Object.freeze({
      ...VENDITA_DEFAULTS,
      family: 'mic',
      maxPrezzo: 130000,
      minCamere: 0,
      maxCamere: 0,
      minLocali: 1,
      minSuperficie: 20,
      bilocaliRule: false,
      maxKm: 3,
      minPoi: 25,
      collect: Object.freeze({ maxPrice: 170000, minAreaSqm: 20 }),
    }),
  }),
  Object.freeze({
    id: 'colline',
    name: 'Colline BO/MO',
    kind: 'colli',
    builtIn: true,
    params: Object.freeze({
      ...COMMON_DEFAULTS,
      minCamere: 2,
      minBagni: 1,
      cucinaRichiesta: true,
      ingressoIndipendente: true,
      ortoRichiesto: true,
      camperRichiesto: true,
      prezzoMax: 40000,
      prezzoTarget: 25000,
      mqMin: 40,
      minPoi: 15,
      quotaMin: 600,
      climaDeltaMin: 5,
      comuni: Object.freeze([...COMUNI_COLLI_SLUGS]),
      collect: Object.freeze({ maxPrice: 40000, minAreaSqm: 40 }),
    }),
  }),
  Object.freeze({
    id: 'abitazione',
    name: 'ABITAZIONE',
    kind: 'vendita',
    builtIn: true,
    params: Object.freeze({
      ...VENDITA_DEFAULTS,
      family: ABITAZIONE_FAMILY,
      comuni: Object.freeze([...ABITAZIONE_COMUNI]),
      maxPrezzo: 400000,
      minCamere: 3,
      maxCamere: null,
      minBagni: 2,
      minLocali: 3,
      minSuperficie: 80,
      bilocaliRule: false,
      maxKm: 3,
      minPoi: 25,
      stazioneMaxM: 500,
      busMaxM: 500,
      giardinoMinMq: 200,
      corteMinMq: 200,
      pianoUnico: true,
      camereFinestrate: true,
      bagniFinestrati: true,
      garageRichiesto: true,
      cantinaRichiesta: true,
      soggiornoCucinaSeparati: true,
      terrazzoPanoramicoOpzionale: true,
      collect: Object.freeze({ maxPrice: 400000, minAreaSqm: 20 }),
    }),
  }),
]);

export const DEFAULT_PROFILES_BY_ID = Object.freeze(
  Object.fromEntries(DEFAULT_PROFILES.map((p) => [p.id, p])),
);
