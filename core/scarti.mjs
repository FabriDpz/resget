// Scarti manuali del sito (10/12/2026): nascondere annunci già valutati
// dall'utente (es. posizione reale fuori radar nonostante il comune dichiarato).
// Modulo PURO: nessuna dipendenza da DOM/localStorage — la persistenza è nel
// sito (localStorage, vedi site-src/app.js); qui solo regole e normalizzazione,
// testabili con node. Lo scarto è per CHIAVE `portale:id` + URL: un annuncio
// multi-portale si scarta se una qualsiasi delle sue fonti è scartata.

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
// Match per chiave (anche fonti multi-portale) o per URL normalizzato.
export function isScartato(a, scarti) {
  if (!a || !scarti || typeof scarti !== 'object') return false;
  if (chiaviAd(a).some((k) => scarti[k])) return true;
  const urls = [a.url, a.urlOrigine, ...(a.fonti || []).map((f) => f.url)].map(normUrl).filter(Boolean);
  if (!urls.length) return false;
  return Object.values(scarti).some((s) => s?.url && urls.includes(normUrl(s.url)));
}

// Valida/normalizza il registro letto da localStorage: mai throw, entry
// malformed ignorate (fail-closed: un registro corrotto non nasconde nulla).
export function normalizeScarti(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!/^[a-z0-9._-]+:.+$/i.test(k) || !v || typeof v !== 'object') continue;
    out[k] = {
      motivo: String(v.motivo || '').slice(0, 200),
      data: String(v.data || '').slice(0, 10),
      url: String(v.url || '').slice(0, 500),
      titolo: String(v.titolo || '').slice(0, 200),
    };
  }
  return out;
}