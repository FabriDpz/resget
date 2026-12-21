// ---------------------------------------------------------------------------
// Contesto del profilo attivo (D64) — modulo PURO, nessun I/O.
//
// Gli adapter leggono i filtri di RACCOLTA (maxPrice / minAreaSqm) tramite
// getPortalSearchFilters(portalId), che di default restituisce i valori D27
// (170k / 20 m²). Quando il run avviene per un profilo, il runner imposta qui
// il contesto PRIMA di caricare l'adapter: gli adapter chiedono i filtri a
// tempo di chiamata (non a top-level) e ottengono quelli del profilo.
//
// Perché serve: gli adapter leggono MAX_PREZZO/MIN_MQ dentro URL, funzioni e
// filtri client-side. Con un contesto dinamico il run di un profilo (es. MIC
// con collect 130k/20) chiede ai portali solo ciò che serve a quel profilo,
// senza duplicare 35 adapter.
//
// In assenza di contesto (CLI legacy, test, build) il comportamento resta
// identico a prima: DEFAULT_FILTERS.
// ---------------------------------------------------------------------------

const KEY = '__radarProfileContext';

const store = () => {
  if (!globalThis[KEY]) globalThis[KEY] = { profile: null };
  return globalThis[KEY];
};

export function setActiveProfile(profile) {
  store().profile = profile || null;
  return store().profile;
}

export function getActiveProfile() {
  return store().profile || null;
}

export function clearActiveProfile() {
  store().profile = null;
}

// Etichetta breve per i log: `[profilo big]`.
export function activeProfileId() {
  return store().profile?.id || null;
}

// Filtri di raccolta del profilo attivo per un portale. `base` = i filtri
// D27 del portale (DEFAULT_FILTERS + override). Il profilo può solo ALLARGARE
// la raccolta rispetto ai default (collect.maxPrice ≥ tetto selezione), ma
// può restringerla rispetto a 170k: vince il valore del profilo quando è un
// numero valido; `null` esplicito (es. intesasanpaolo.minAreaSqm) resta null.
export function applyProfileToSearchFilters(portalId, base) {
  const p = store().profile;
  if (!p) return base;
  const collect = p?.params?.collect;
  if (!collect || typeof collect !== 'object') return base;
  const out = { ...base };
  const mp = Number(collect.maxPrice);
  if (Number.isFinite(mp) && mp > 0) out.maxPrice = Math.round(mp);
  // intesasanpaolo: minAreaSqm null (nessun filtro mq lato portale) — il
  // profilo non lo reintroduce.
  if (out.minAreaSqm !== null) {
    const ma = Number(collect.minAreaSqm);
    if (Number.isFinite(ma) && ma > 0) out.minAreaSqm = Math.round(ma);
  }
  // `portalId` è tenuto per il contratto/futuri override per-portale.
  void portalId;
  return Object.freeze(out);
}
