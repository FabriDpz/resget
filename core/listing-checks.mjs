// Disponibilita del singolo link, distinta dall'identita dell'immobile.
export const CHECK_TTL_MS = 24 * 60 * 60 * 1000;
export function normalizeSource(source) {
  const p = String(source || '').trim().toLowerCase();
  return ({ 'casa.it': 'casait', 'immobiliare.it': 'immobiliare', 'idealista.it': 'idealista',
    'subito.it': 'subito', 'wikicasa.it': 'wikicasa', 'trovacasa.it': 'trovacasa' })[p] || p;
}
export function canonicalListingUrl(value) {
  try {
    const u = new URL(value);
    if (!/^https?:$/.test(u.protocol)) return '';
    u.hash = '';
    // I parametri dei tracker sono funzionali: non rimuoverli.
    if (/\/(?:annunci|annuncio|immobili|immobile)\//i.test(u.pathname)) u.search = '';
    return u.href.replace(/\/$/, '');
  } catch { return ''; }
}
export function freshCheck(check, now = Date.now()) {
  const age = now - Date.parse(check?.verificatoIl || '');
  return Number.isFinite(age) && age >= -60000 && (check.fonte === 'utente' || age < CHECK_TTL_MS);
}
export function availabilityRank(ad) {
  return ad.verificaOrigine?.esito === 'vivo' ? 0 : ad.verificaOrigine?.esito === 'morto' ? 2 : 1;
}
export function selectedForCheck(ad) {
  return ['esito', 'esitoSma', 'esitoMic', 'esitoColli', 'esitoAbitazione'].some((k) => ad[k] === 'Selezionato');
}
export function originsForCheck(ad) {
  const self = normalizeSource(ad.portale) + ':' + ad.id;
  return (Array.isArray(ad.idsOrigine) ? ad.idsOrigine : []).filter((o) => o && normalizeSource(o.portale) + ':' + o.id !== self);
}
export function applyClusterAvailability(ads, clusters) {
  const pending = new Set(clusters.filter((c) => c.winner.alternativaDaVerificare)
    .flatMap((c) => c.fonti.map((f) => normalizeSource(f.portale) + ':' + f.id)));
  for (const ad of ads) {
    if (pending.has(normalizeSource(ad.portale) + ':' + ad.id)) ad.alternativaDaVerificare = true;
    else delete ad.alternativaDaVerificare;
  }
}
export function applyListingChecks(ads, cache = {}, reviews = {}, now = Date.now()) {
  const byKey = new Map(), byUrl = new Map();
  const put = (map, key, check) => {
    if (!key || !freshCheck(check, now)) return;
    if (!map.has(key) || Date.parse(check.verificatoIl) > Date.parse(map.get(key).verificatoIl)) map.set(key, check);
  };
  for (const [key, check] of Object.entries(cache)) {
    const i = key.indexOf('|');
    put(byKey, normalizeSource(key.slice(0, i)) + '|' + key.slice(i + 1), check);
    // Un esito del tracker descrive la destinazione solo se e una scheda.
    const target = canonicalListingUrl(check.urlFinale);
    if (target && /\/(?:annunci|annuncio|immobili|immobile)\//i.test(target)) put(byUrl, target, { ...check, urlVerificata: undefined });
  }
  for (const check of reviews.unavailable || []) {
    const entry = { ...check, esito: 'morto', urlFinale: check.url, fonte: 'utente', evidenza: check.nota };
    put(byUrl, canonicalListingUrl(check.url), entry);
    if (check.key) put(byKey, check.key, entry);
  }
  for (const ad of ads) {
    for (const review of reviews.duplicates || []) {
      if (review.urlFinale && review.keys.includes(normalizeSource(ad.portale) + ':' + ad.id) && !ad.urlOrigine) ad.urlOrigine = review.urlFinale;
    }
    const current = ad.verificaOrigine;
    const own = byKey.get(normalizeSource(ad.portale) + '|' + ad.id);
    const candidates = [current, own,
      byUrl.get(canonicalListingUrl(own?.urlFinale)), byUrl.get(canonicalListingUrl(current?.urlFinale)),
      byUrl.get(canonicalListingUrl(ad.urlOrigine)), byUrl.get(canonicalListingUrl(ad.url))]
      .filter((c) => c && freshCheck(c, now))
      .filter((c) => !c.urlVerificata || canonicalListingUrl(c.urlVerificata) === canonicalListingUrl(ad.url))
      .sort((a, b) => Date.parse(b.verificatoIl) - Date.parse(a.verificatoIl));
    const userRemoval = candidates.find((c) => c.fonte === 'utente' && c.esito === 'morto');
    if (userRemoval && !candidates.some((c) => c.esito === 'vivo' && Date.parse(c.verificatoIl) > Date.parse(userRemoval.verificatoIl))) {
      candidates.unshift(userRemoval);
    }
    if (candidates.length) {
      ad.verificaOrigine = { ...candidates[0] };
      const final = candidates[0].urlFinale;
      if (candidates[0].esito !== 'morto' && /^https?:\/\/(?:www\.)?(?:immobiliare\.it|casa\.it|idealista\.it|wikicasa\.it|trovacasa\.it)\/(?:annunci|annuncio|immobili|immobile)\//i.test(final || '')) ad.urlOrigine = final;
    } else if (current && !freshCheck(current, now)) {
      ad.verificaOrigine = { ...current, esito: 'sconosciuto', nota: 'Verifica scaduta: da ricontrollare' };
    }
  }
  return ads;
}
