// Scarti manuali del sito (10/12/2026): nascondere annunci già valutati
// dall'utente (es. posizione reale fuori radar nonostante il comune dichiarato).
// Modulo PURO: nessuna dipendenza da DOM/localStorage — la persistenza è nel
// sito (localStorage, vedi site-src/app.js); qui solo regole e normalizzazione,
// testabili con node. Lo scarto è per CHIAVE `portale:id` + URL: un annuncio
// multi-portale si scarta se una qualsiasi delle sue fonti è scartata.
// L'URL serve solo da ripiego quando l'id cambia tra un run e l'altro, e solo
// se è "confrontabile" (vedi urlConfrontabile, D36).

import './dup-core.js';
import './scarti-identita.js';
export const referenzaScarto = (ad) => globalThis.RADAR_SCARTI_IDENTITA.fromAd(ad);
export const normalizzaIdentitaScarto = (value) => globalThis.RADAR_SCARTI_IDENTITA.reference(value);
export const voceIdentitaScarto = (ad, registro) => globalThis.RADAR_SCARTI_IDENTITA.find(ad, registro);
export function chiaviRipristino(ad, registro) {
  const keys = chiaviAd(ad), hit = voceMarcato(ad, registro);
  if (hit) keys.push(hit.chiave, ...(hit.entry.identita?.keys || []));
  const url = urlConfrontabile(hit?.entry.url || ad?.url);
  for (const [k, entry] of Object.entries(registro || {})) {
    if ((url && urlConfrontabile(entry.url) === url) || entry.identita && globalThis.RADAR_SCARTI_IDENTITA.match(ad, entry.identita)) keys.push(k);
  }
  return [...new Set(keys)];
}

// Chiave stabile di un annuncio o di una fonte {portale,id}.
export function scartoKey(x) {
  const p = String(x?.portale || '').trim();
  const id = String(x?.id ?? '').trim();
  return p && id ? `${p}:${id}` : '';
}

// URL normalizzato per il confronto (senza query/hash, slash finale, minuscolo).
export function normUrl(u) {
  return String(u || '').split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase();
}

// D36 — URL adatta al MATCH per URL tra registri e annunci. I redirect di
// tracciamento (es. caasa.it/ClickTag?id=…, clk.thribee.com/click?brand=…)
// hanno un path generico identico per centinaia di annunci e l'unica parte che
// li distingue è la query, che normUrl scarta: confrontarli marca quasi tutto.
// Regola: ≥2 segmenti di path = percorso reale → confrontabile; 1 segmento →
// solo se contiene un ID numerico (≥6 cifre). '' = non confrontabile (il match
// resta possibile per chiave portale:id, che è la via principale).
export function urlConfrontabile(u) {
  const n = normUrl(u);
  if (!n) return '';
  // Parsing senza `new URL` (indisponibile in alcuni contesti vm/test).
  const m = /^https?:\/\/[^/]+(\/.*)?$/.exec(n);
  if (!m) return '';
  const seg = (m[1] || '').split('/').filter(Boolean);
  if (seg.length >= 2) return n;
  return /\d{6,}/.test(seg[0] || '') ? n : '';
}

// Tutte le chiavi di un annuncio: la principale + quelle delle fonti dedup.
export function chiaviAd(a) {
  const out = [];
  const k = scartoKey(a);
  if (k) out.push(k);
  for (const f of (a?.fonti || [])) {
    const fk = scartoKey(f);
    if (fk && !out.includes(fk)) out.push(fk);
  }
  return out;
}

// Nome neutro della stessa regola: serve ai registri che riusano le chiavi degli
// scarti senza condividerne il significato (preferiti ★, visitati 🏠). Tenerla
// qui evita che ogni registro reimplementi il match per chiave/URL.
export function isMarcato(a, registro) {
  return isScartato(a, registro);
}

// L'annuncio è scartato? scarti = { 'portale:id': {motivo, data, url, titolo} }.
// Match per chiave (anche fonti multi-portale) o per URL confrontabile (D36).
export function isScartato(a, scarti) {
  if (!a || !scarti || typeof scarti !== 'object') return false;
  if (chiaviAd(a).some((k) => scarti[k])) return true;
  const urls = [a.url, a.urlOrigine, ...(a.fonti || []).map((f) => f.url)].map(urlConfrontabile).filter(Boolean);
  if (urls.length && Object.values(scarti).some((s) => s?.url && urls.includes(urlConfrontabile(s.url)))) return true;
  return Boolean(voceIdentitaScarto(a, scarti));
}

// D36 — Voce del registro che copre l'annuncio: prima per chiave (principale o
// di una fonte), poi per URL confrontabile. È la stessa ricerca di isScartato,
// ma restituisce LA VOCE (chiave + entry) invece del booleano: serve al sito
// per mostrare motivo/data e per cancellare esattamente quella voce.
export function voceMarcato(a, registro) {
  if (!a || !registro || typeof registro !== 'object') return null;
  for (const k of chiaviAd(a)) if (registro[k]) return { chiave: k, entry: registro[k] };
  const urls = [a.url, a.urlOrigine, ...(a.fonti || []).map((f) => f.url)].map(urlConfrontabile).filter(Boolean);
  for (const [k, s] of Object.entries(registro)) {
    const u = urlConfrontabile(s?.url);
    if (u && urls.includes(u)) return { chiave: k, entry: s };
  }
  return voceIdentitaScarto(a, registro);
}

// Valida/normalizza il registro letto da localStorage: mai throw, entry
// malformed ignorate (fail-closed: un registro corrotto non nasconde nulla).
export function normalizeScarti(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!/^[a-z0-9._-]+:.+$/i.test(k) || !v || typeof v !== 'object') continue;
    // D38: prezzo al momento dello scarto (riapertura al ribasso ≥ soglia).
    const p = Number(v.prezzo);
    out[k] = {
      motivo: String(v.motivo || '').slice(0, 200),
      data: String(v.data || '').slice(0, 10),
      url: String(v.url || '').slice(0, 500),
      titolo: String(v.titolo || '').slice(0, 200),
      // D37: 'agente' = scarto importato da una valutazione; default 'manuale'.
      origine: v.origine === 'agente' ? 'agente' : 'manuale',
      ...(Number.isFinite(p) && p > 0 ? { prezzo: Math.round(p) } : {}),
      ...(normalizzaIdentitaScarto(v.identita) ? { identita: normalizzaIdentitaScarto(v.identita) } : {}),
    };
  }
  return out;
}
