// ---------------------------------------------------------------------------
// Modello dei profili di selezione (D65) — modulo PURO, importabile dal Worker.
//
// Un profilo = area autonoma del sito + parametri di selezione/raccolta.
// Qui vivono: validazione, normalizzazione, slug, hash dei parametri
// (`paramsHash`: confrontato col pubblicato per il badge "da applicare"),
// applicazione dei parametri al valutatore (`toApplyProfile`) e seed.
//
// Vincoli di purezza: nessun import Node, nessun I/O a top-level. I default
// stanno in core/profiles-defaults.mjs (puro); i test collegano i due mondi
// (core/filters.mjs e core/colli-config.mjs) e verificano la coincidenza.
// ---------------------------------------------------------------------------

import {
  DEFAULT_PROFILES,
  DEFAULT_PROFILES_BY_ID,
  PROFILE_KINDS,
  VENDITA_FAMILIES,
  VENDITA_COMUNI,
  ABITAZIONE_FAMILY,
  ABITAZIONE_COMUNI,
} from './profiles-defaults.mjs';

export { DEFAULT_PROFILES, DEFAULT_PROFILES_BY_ID, PROFILE_KINDS, VENDITA_FAMILIES, ABITAZIONE_FAMILY, ABITAZIONE_COMUNI };

export const PROFILE_ID_RE = /^[a-z][a-z0-9-]{1,31}$/;
export const PROFILE_NAME_MAX = 60;
// Limiti "di sanità": impediscono numeri assurdi (o vuoti) da admin, senza
// fissare le soglie di business (quelle le decide il Product Owner dal sito).
export const LIMITS = Object.freeze({
  minPrice: { min: 0, max: 5_000_000 },
  maxPrice: { min: 1000, max: 5_000_000 },
  minAreaSqm: { min: 5, max: 2000 },
  maxKm: { min: 0.5, max: 60 },
  minPoi: { min: 0, max: 200 },
  rooms: { min: 0, max: 10 },
  minLocali: { min: 1, max: 10 },
  minSuperficie: { min: 5, max: 2000 },
  // Colli (D24)
  prezzoTarget: { min: 1000, max: 5_000_000 },
  mqMin: { min: 5, max: 2000 },
  quotaMin: { min: 0, max: 2000 },
  climaDeltaMin: { min: 0, max: 20 },
  // ABITAZIONE (famiglia vendita dedicata)
  minBagni: { min: 0, max: 10 },
  stazioneMaxM: { min: 50, max: 5000 },
  busMaxM: { min: 50, max: 5000 },
  giardinoMinMq: { min: 5, max: 5000 },
  corteMinMq: { min: 5, max: 5000 },
});

export const PROPERTY_CONDITIONS = ['default', 'any', 'Da ristrutturare', 'Buono / Abitabile', 'Ottimo / Ristrutturato', 'Nuovo / In costruzione'];

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const toInt = (v, fallback = null) => {
  if (v === null || v === '' || typeof v === 'boolean') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : fallback;
};
const toNum = (v, fallback = null) => {
  if (v === null || v === '' || typeof v === 'boolean') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

function checkRange(errors, field, value, { min, max }, { optional = false } = {}) {
  if (value === null || value === undefined) {
    if (!optional) errors.push(`${field}: obbligatorio`);
    return;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    errors.push(`${field}: numero non valido`);
    return;
  }
  if (value < min || value > max) errors.push(`${field}: fuori intervallo (${min}–${max})`);
}

export function isProfileId(id) {
  return typeof id === 'string' && PROFILE_ID_RE.test(id);
}

// Slug leggibile da un nome: "Bilocali centro" → "bilocali-centro".
export function profileIdFromName(name) {
  const base = String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  const id = base ? `p-${base}` : '';
  return isProfileId(id) ? id : null;
}

// ---------------------------------------------------------------------------
// Validazione. Ritorna { ok, errors, params } con `params` NORMALIZZATO
// (numeri veri, campi sconosciuti scartati, collect riallineato ai limiti).
//
// Regole strutturali (oltre agli intervalli):
//  · collect.maxPrice ≥ tetto di selezione: la raccolta deve essere un
//    superset, altrimenti scarterebbe annunci che la selezione vuole vedere;
//  · collect.minAreaSqm ≤ minSuperficie: idem (raccolta più larga).
// ---------------------------------------------------------------------------
export function validateProfileParams(kind, raw) {
  const errors = [];
  if (!PROFILE_KINDS.includes(kind)) {
    return { ok: false, errors: [`kind non valido: ${kind}`], params: null };
  }
  if (!isObj(raw)) return { ok: false, errors: ['params mancante o non oggetto'], params: null };
  const common = {
    prezzoMin: toInt(raw.prezzoMin, 0),
    camereEsatte: toInt(raw.camereEsatte),
    condizione: raw.condizione ?? 'default',
  };
  checkRange(errors, 'prezzoMin', common.prezzoMin, LIMITS.minPrice);
  checkRange(errors, 'camereEsatte', common.camereEsatte, LIMITS.rooms, { optional: true });
  if (!PROPERTY_CONDITIONS.includes(common.condizione)) errors.push('condizione non valida');

  if (kind === 'vendita') {
    const isAbit = raw.family === ABITAZIONE_FAMILY;
    const family = isAbit ? ABITAZIONE_FAMILY : (VENDITA_FAMILIES.includes(raw.family) ? raw.family : 'big');
    if (!isAbit && !VENDITA_FAMILIES.includes(raw.family)) errors.push(`family non valida: ${raw.family}`);

    const params = {
      ...common,
      comuni: Array.isArray(raw.comuni) ? [...new Set(raw.comuni.map(c => String(c).trim().toLowerCase()))] : [...(isAbit ? ABITAZIONE_COMUNI : VENDITA_COMUNI)],
      escludiSeminterrati: raw.escludiSeminterrati !== false,
      escludiPianiAltiSenzaAscensore: raw.escludiPianiAltiSenzaAscensore !== false,
      escludiLocati: raw.escludiLocati !== false,
      escludiAste: raw.escludiAste !== false,
      escludiNudaProprieta: raw.escludiNudaProprieta !== false,
      escludiQuoteParziali: raw.escludiQuoteParziali !== false,
      family,
      maxPrezzo: toInt(raw.maxPrezzo),
      minCamere: toInt(raw.minCamere, 0),
      maxCamere: raw.maxCamere === null || raw.maxCamere === '' ? null : toInt(raw.maxCamere),
      minLocali: toInt(raw.minLocali, 1),
      minSuperficie: toInt(raw.minSuperficie),
      bilocaliRule: Boolean(raw.bilocaliRule),
      maxKm: toNum(raw.maxKm, 3),
      minPoi: toInt(raw.minPoi, 25),
      collect: {
        maxPrice: toInt(isObj(raw.collect) ? raw.collect.maxPrice : undefined),
        minAreaSqm: toInt(isObj(raw.collect) ? raw.collect.minAreaSqm : undefined),
      },
      // Campi esclusivi della famiglia ABITAZIONE: solo lì compaiono, per non
      // alterare l'hash dei profili vendita storici.
      ...(isAbit ? {
        minBagni: toInt(raw.minBagni, 2),
        stazioneMaxM: toInt(raw.stazioneMaxM, 500),
        busMaxM: toInt(raw.busMaxM, 500),
        giardinoMinMq: toInt(raw.giardinoMinMq, 200),
        corteMinMq: toInt(raw.corteMinMq, 200),
        pianoUnico: raw.pianoUnico !== false,
        camereFinestrate: raw.camereFinestrate !== false,
        bagniFinestrati: raw.bagniFinestrati !== false,
        garageRichiesto: raw.garageRichiesto !== false,
        cantinaRichiesta: raw.cantinaRichiesta !== false,
        soggiornoCucinaSeparati: raw.soggiornoCucinaSeparati !== false,
        terrazzoPanoramicoOpzionale: raw.terrazzoPanoramicoOpzionale !== false,
      } : {}),
    };
    if (isAbit) {
      if (!params.comuni.length || params.comuni.some(c => !ABITAZIONE_COMUNI.includes(c))) errors.push('comuni: ABITAZIONE ammette solo Pianoro');
    } else if (!params.comuni.length || params.comuni.some(c => !VENDITA_COMUNI.includes(c))) errors.push('comuni: selezionare almeno un comune valido');
    if (params.prezzoMin > params.maxPrezzo) errors.push('Prezzo minimo superiore al massimo');

    if (isAbit) {
      checkRange(errors, 'minBagni', params.minBagni, LIMITS.minBagni);
      checkRange(errors, 'stazioneMaxM', params.stazioneMaxM, LIMITS.stazioneMaxM);
      checkRange(errors, 'busMaxM', params.busMaxM, LIMITS.busMaxM);
      checkRange(errors, 'giardinoMinMq', params.giardinoMinMq, LIMITS.giardinoMinMq);
      checkRange(errors, 'corteMinMq', params.corteMinMq, LIMITS.corteMinMq);
    }

    checkRange(errors, 'maxPrezzo', params.maxPrezzo, LIMITS.maxPrice);
    checkRange(errors, 'minCamere', params.minCamere, LIMITS.rooms);
    checkRange(errors, 'maxCamere', params.maxCamere, LIMITS.rooms, { optional: true });
    checkRange(errors, 'minLocali', params.minLocali, LIMITS.minLocali);
    checkRange(errors, 'minSuperficie', params.minSuperficie, LIMITS.minSuperficie);
    checkRange(errors, 'maxKm', params.maxKm, LIMITS.maxKm);
    checkRange(errors, 'minPoi', params.minPoi, LIMITS.minPoi);
    checkRange(errors, 'collect.maxPrice', params.collect.maxPrice, LIMITS.maxPrice);
    checkRange(errors, 'collect.minAreaSqm', params.collect.minAreaSqm, LIMITS.minAreaSqm);

    if (params.maxCamere !== null && errors.length === 0
      && params.minCamere !== null && params.maxCamere < params.minCamere) {
      errors.push('maxCamere < minCamere');
    }
    if (errors.length === 0) {
      if (params.collect.maxPrice < params.maxPrezzo) {
        errors.push(`collect.maxPrice (${params.collect.maxPrice}) < maxPrezzo (${params.maxPrezzo}): la raccolta non può essere più stretta della selezione`);
      }
      if (params.collect.minAreaSqm > params.minSuperficie) {
        errors.push(`collect.minAreaSqm (${params.collect.minAreaSqm}) > minSuperficie (${params.minSuperficie}): la raccolta non può essere più stretta della selezione`);
      }
    }
    return { ok: errors.length === 0, errors, params };
  }

  // kind === 'colli'
  const comuni = Array.isArray(raw.comuni)
    ? [...new Set(raw.comuni.map((c) => String(c || '').trim()).filter(Boolean))]
    : [];
  if (!comuni.length) errors.push('comuni: almeno un comune');

  const params = {
    ...common,
    minCamere: toInt(raw.minCamere, 2),
    minBagni: toInt(raw.minBagni, 1),
    cucinaRichiesta: raw.cucinaRichiesta !== false,
    ingressoIndipendente: raw.ingressoIndipendente !== false,
    ortoRichiesto: raw.ortoRichiesto !== false,
    camperRichiesto: raw.camperRichiesto !== false,
    prezzoMax: toInt(raw.prezzoMax),
    prezzoTarget: toInt(raw.prezzoTarget),
    mqMin: toInt(raw.mqMin),
    minPoi: toInt(raw.minPoi, 15),
    quotaMin: toInt(raw.quotaMin, 600),
    climaDeltaMin: toNum(raw.climaDeltaMin, 5),
    comuni,
    collect: {
      maxPrice: toInt(isObj(raw.collect) ? raw.collect.maxPrice : undefined),
      minAreaSqm: toInt(isObj(raw.collect) ? raw.collect.minAreaSqm : undefined),
    },
  };
  checkRange(errors, 'minCamere', params.minCamere, LIMITS.rooms);
  checkRange(errors, 'minBagni', params.minBagni, LIMITS.rooms);
  if (params.prezzoMin > params.prezzoMax) errors.push('Prezzo minimo superiore al massimo');

  checkRange(errors, 'prezzoMax', params.prezzoMax, LIMITS.maxPrice);
  checkRange(errors, 'prezzoTarget', params.prezzoTarget, LIMITS.prezzoTarget);
  checkRange(errors, 'mqMin', params.mqMin, LIMITS.mqMin);
  checkRange(errors, 'minPoi', params.minPoi, LIMITS.minPoi);
  checkRange(errors, 'quotaMin', params.quotaMin, LIMITS.quotaMin);
  checkRange(errors, 'climaDeltaMin', params.climaDeltaMin, LIMITS.climaDeltaMin);
  checkRange(errors, 'collect.maxPrice', params.collect.maxPrice, LIMITS.maxPrice);
  checkRange(errors, 'collect.minAreaSqm', params.collect.minAreaSqm, LIMITS.minAreaSqm);

  if (errors.length === 0) {
    if (params.collect.maxPrice < params.prezzoMax) {
      errors.push(`collect.maxPrice (${params.collect.maxPrice}) < prezzoMax (${params.prezzoMax}): la raccolta non può essere più stretta della selezione`);
    }
    if (params.collect.minAreaSqm > params.mqMin) {
      errors.push(`collect.minAreaSqm (${params.collect.minAreaSqm}) > mqMin (${params.mqMin}): la raccolta non può essere più stretta della selezione`);
    }
  }
  return { ok: errors.length === 0, errors, params };
}

// ---------------------------------------------------------------------------
// Normalizzazione di una riga D1 (o di un profilo da seed) nella forma usata
// da API, build e test. `paramsHash` è calcolato SEMPRE sui params normalizzati
// (JSON stabile): due profili con gli stessi parametri hanno lo stesso hash.
// ---------------------------------------------------------------------------
export function normalizeProfile(row) {
  if (!row) return null;
  const rawParams = typeof row.params_json === 'string'
    ? (() => { try { return JSON.parse(row.params_json); } catch { return null; } })()
    : row.params;
  const v = validateProfileParams(row.kind, rawParams);
  const params = v.ok ? v.params : (v.params || rawParams || {});
  return {
    id: String(row.id || ''),
    name: String(row.name || '').slice(0, PROFILE_NAME_MAX),
    kind: String(row.kind || ''),
    builtIn: Boolean(Number(row.built_in ?? (row.builtIn ? 1 : 0))),
    status: String(row.status || 'active'),
    createdAt: Number(row.created_at ?? row.createdAt ?? 0) || null,
    updatedAt: Number(row.updated_at ?? row.updatedAt ?? 0) || null,
    deletedAt: Number(row.deleted_at ?? row.deletedAt ?? 0) || null,
    params,
    paramsHash: profileHash(row.kind, params),
    valid: v.ok,
    errors: v.errors,
  };
}

// JSON stabile (chiavi ordinate in modo deterministico) per l'hash.
export function stableParams(kind, params) {
  if (!params || typeof params !== 'object') return '{}';
  const ord = (o) => Object.fromEntries(
    Object.keys(o).sort().map((k) => [k, o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]) ? ord(o[k]) : o[k]]),
  );
  return JSON.stringify({ kind, params: ord(params) });
}

// Hash deterministico FNV-1a a 64 bit (hex): basta per confrontare "modificato
// rispetto al pubblicato" senza dipendenze cryptographiche nel Worker.
export function profileHash(kind, params) {
  const s = stableParams(kind, params);
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < s.length; i += 1) {
    h ^= BigInt(s.charCodeAt(i));
    h = (h * prime) & mask;
  }
  return h.toString(16).padStart(16, '0');
}

// Profilo di default (deep clone: i DEFAULT sono congelati).
export function defaultProfile(id) {
  const p = DEFAULT_PROFILES_BY_ID[id];
  if (!p) return null;
  return {
    id: p.id,
    name: p.name,
    kind: p.kind,
    builtIn: true,
    params: JSON.parse(JSON.stringify(p.params)),
  };
}

export function defaultProfiles() {
  return DEFAULT_PROFILES.map((p) => defaultProfile(p.id));
}

// Profilo di default nel formato "riga" per il seed / il fallback del build.
export function defaultProfileRows(nowMs = 1766102400000) {
  return DEFAULT_PROFILES.map((p) => ({
    id: p.id,
    name: p.name,
    kind: p.kind,
    params_json: JSON.stringify(p.params),
    built_in: 1,
    status: 'active',
    created_at: nowMs,
    updated_at: nowMs,
    deleted_at: null,
  }));
}

// ---------------------------------------------------------------------------
// Parametri → oggetto atteso da core/filters.mjs applyFilters / applyProfiles.
// `family` mappa sul label storico: le regole camere/monolocale in
// core/filters.mjs discriminano su BIG/SMA/MIC; i profili vendita custom
// dichiarano un `family` (una delle tre) e la selezione usa quelle regole.
// ---------------------------------------------------------------------------
export function toApplyProfile(profile) {
  const p = profile?.params || {};
  if (profile?.kind === 'vendita' && p.family === ABITAZIONE_FAMILY) {
    return {
      family: ABITAZIONE_FAMILY,
      prezzoMin: p.prezzoMin,
      camereEsatte: p.camereEsatte,
      condizione: p.condizione,
      comuni: Array.isArray(p.comuni) ? [...p.comuni] : [...ABITAZIONE_COMUNI],
      escludiSeminterrati: p.escludiSeminterrati,
      escludiPianiAltiSenzaAscensore: p.escludiPianiAltiSenzaAscensore,
      escludiLocati: p.escludiLocati,
      escludiAste: p.escludiAste,
      escludiNudaProprieta: p.escludiNudaProprieta,
      escludiQuoteParziali: p.escludiQuoteParziali,
      label: 'ABITAZIONE',
      maxPrezzo: p.maxPrezzo,
      minCamere: p.minCamere,
      maxCamere: p.maxCamere,
      minBagni: p.minBagni,
      minLocali: p.minLocali,
      minSuperficie: p.minSuperficie,
      bilocaliRule: false,
      monolocaleIsCamera: false,
      maxKm: p.maxKm,
      minPoi: p.minPoi,
      stazioneMaxM: p.stazioneMaxM,
      busMaxM: p.busMaxM,
      giardinoMinMq: p.giardinoMinMq,
      corteMinMq: p.corteMinMq,
      pianoUnico: p.pianoUnico,
      camereFinestrate: p.camereFinestrate,
      bagniFinestrati: p.bagniFinestrati,
      garageRichiesto: p.garageRichiesto,
      cantinaRichiesta: p.cantinaRichiesta,
      soggiornoCucinaSeparati: p.soggiornoCucinaSeparati,
      terrazzoPanoramicoOpzionale: p.terrazzoPanoramicoOpzionale,
    };
  }
  if (profile?.kind === 'vendita') {
    const family = VENDITA_FAMILIES.includes(p.family) ? p.family : 'big';
    return {
      prezzoMin: p.prezzoMin,
      camereEsatte: p.camereEsatte,
      condizione: p.condizione,
      comuni: p.comuni,
      escludiSeminterrati: p.escludiSeminterrati,
      escludiPianiAltiSenzaAscensore: p.escludiPianiAltiSenzaAscensore,
      escludiLocati: p.escludiLocati,
      escludiAste: p.escludiAste,
      escludiNudaProprieta: p.escludiNudaProprieta,
      escludiQuoteParziali: p.escludiQuoteParziali,
      label: family.toUpperCase(),
      maxPrezzo: p.maxPrezzo,
      minCamere: p.minCamere,
      maxCamere: p.maxCamere,
      minLocali: p.minLocali,
      minSuperficie: p.minSuperficie,
      bilocaliRule: Boolean(p.bilocaliRule),
      monolocaleIsCamera: false,
      maxKm: p.maxKm,
      minPoi: p.minPoi,
    };
  }
  if (profile?.kind === 'colli') {
    return {
      prezzoMin: p.prezzoMin,
      camereEsatte: p.camereEsatte,
      condizione: p.condizione,
      minCamere: p.minCamere,
      minBagni: p.minBagni,
      cucinaRichiesta: p.cucinaRichiesta,
      ingressoIndipendente: p.ingressoIndipendente,
      ortoRichiesto: p.ortoRichiesto,
      camperRichiesto: p.camperRichiesto,
      label: 'COLLI',
      prezzoMax: p.prezzoMax,
      prezzoTarget: p.prezzoTarget,
      mqMin: p.mqMin,
      minPoi: p.minPoi,
      quotaMin: p.quotaMin,
      climaDeltaMin: p.climaDeltaMin,
      comuni: Array.isArray(p.comuni) ? [...p.comuni] : [],
    };
  }
  return null;
}

// Filtri di raccolta effettivi per un profilo (D27): quanto va chiesto ai
// portali. `fallback` = DEFAULT_FILTERS di core/portal-search-config.mjs.
export function collectFilters(profile, fallback = { maxPrice: 170000, minAreaSqm: 20 }) {
  const c = profile?.params?.collect || {};
  const maxPrice = Number.isFinite(Number(c.maxPrice)) && c.maxPrice !== null
    ? Math.round(Number(c.maxPrice)) : fallback.maxPrice;
  const minAreaSqm = Number.isFinite(Number(c.minAreaSqm)) && c.minAreaSqm !== null
    ? Math.round(Number(c.minAreaSqm)) : fallback.minAreaSqm;
  return Object.freeze({ maxPrice, minAreaSqm });
}

// Nome "pulito" per l'admin: trim + crop, niente HTML/controlli.
export function sanitizeProfileName(name) {
  return String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, PROFILE_NAME_MAX);
}
