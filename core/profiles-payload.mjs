// ---------------------------------------------------------------------------
// Payload dei profili per il sito (D65) — modulo PURO, nessun I/O.
//
// `payload.profiles` affianca `payload.global.ads` con gli esiti di OGNI
// profilo vendita pubblicato: per annuncio una coppia `[esito, motivazione]`
// in posizione parallela a `global.ads` (nessun id da ripetere, nessun oggetto
// per voce: la variante compatta costa ~0,6% sul catalogo).
//
// `reasonCodes` non viaggia: si deriva dalla motivazione con
// core/reason-codes.mjs (gemello browser in site-src/reason-codes-core.js).
// La motivazione sentinella dei selezionati ("Tutti i criteri soddisfatti")
// diventa stringa vuota: il client sa che esito === 'Selezionato' basta.
//
// I profili `colli` hanno un pool raccolto per profilo, pubblicato separatamente
// dagli annunci di vendita. Qui vengono registrati i relativi conteggi.
// ---------------------------------------------------------------------------

import { profileHash } from './profiles.mjs';

export const PROFILES_PAYLOAD_VERSION = 1;
export const ESITO_SELEZIONATO = 'Selezionato';
export const ESITO_NON_VALUTATO = 'Non valutato';
const SENTINELLA_OK = 'Tutti i criteri soddisfatti';

// Motivazione compatta: i selezionati senza nota non portano testo.
export function compactMotivazione(esito, motivazione) {
  const m = typeof motivazione === 'string' ? motivazione : '';
  return esito === ESITO_SELEZIONATO && m === SENTINELLA_OK ? '' : m;
}

// Hash dei parametri del profilo (dalla riga normalizzata, oppure ricalcolato).
export function profileHashOf(profile) {
  if (typeof profile?.paramsHash === 'string' && profile.paramsHash) return profile.paramsHash;
  return profileHash(profile?.kind, profile?.params || {});
}

// `esiti`: Map oppure oggetto `"{portale}:{id}" → { [profileId]: [esito, motivazione] }`.
// In alternativa l'annuncio può portare `profileEsiti` (stessa forma).
export function buildProfilesPayload({
  profiles = [],
  ads = [],
  esiti = null,
  colliCounts = null,
  colliProfileId = null,
  colliByProfile = null,
} = {}) {
  const esitiOf = (ad) => {
    if (ad?.profileEsiti) return ad.profileEsiti;
    if (!esiti) return null;
    const key = `${ad?.portale}:${ad?.id}`;
    return esiti instanceof Map ? esiti.get(key) : esiti[key];
  };
  const active = [];
  const items = {};
  const hashes = {};
  for (const p of profiles) {
    if (!p || !p.id || p.valid === false) continue;
    const paramsHash = profileHashOf(p);
    const base = {
      id: p.id,
      name: String(p.name || p.id),
      kind: p.kind,
      family: p.kind === 'vendita' ? (p.params?.family || null) : null,
      builtIn: Boolean(p.builtIn),
      params: JSON.parse(JSON.stringify(p.params || {})),
      paramsHash,
    };
    if (p.kind === 'vendita') {
      const list = ads.map((ad) => {
        const e = esitiOf(ad)?.[p.id];
        if (!Array.isArray(e)) return [ESITO_NON_VALUTATO, ''];
        const esito = typeof e[0] === 'string' ? e[0] : ESITO_NON_VALUTATO;
        return [esito, compactMotivazione(esito, e[1])];
      });
      items[p.id] = {
        ...base,
        ads: { esiti: list },
        counts: {
          totale: list.length,
          selezionati: list.filter((e) => e[0] === ESITO_SELEZIONATO).length,
        },
      };
    } else {
      const counts = colliByProfile?.[p.id] || (p.id === colliProfileId ? colliCounts : null);
      const published = Boolean(counts);
      const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);
      items[p.id] = {
        ...base,
        published: Boolean(published),
        ads: null,
        counts: published
          ? { totale: n(counts.totale), selezionati: n(counts.selezionati), quasi: n(counts.quasi) }
          : { totale: 0, selezionati: 0, quasi: 0 },
      };
    }
    hashes[p.id] = paramsHash;
    active.push(p.id);
  }
  return {
    version: PROFILES_PAYLOAD_VERSION,
    // Aggregato deterministico dei paramsHash pubblicati: confrontato col
    // manifest (catalog-manifest.json → profilesHash) per il badge "da applicare".
    hash: profileHash('profiles', hashes),
    active,
    items,
  };
}
