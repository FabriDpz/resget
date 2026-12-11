// ---------------------------------------------------------------------------
// CRM di valutazione annunci — logica condivisa (Worker + Node di test).
// Solo WebCrypto: nessuna dipendenza Node, così gira nel runtime Cloudflare.
//
// Contratto di sicurezza:
//   - token e sessioni esistono in chiaro SOLO nella risposta che li consegna
//     all'amministratore; nel database resta l'impronta SHA-256.
//   - l'invito si consuma con un POST esplicito (l'anteprima WhatsApp fa una
//     GET e non deve bruciarlo) e il riscatto è un singolo UPDATE condizionato.
//   - i dati degli immobili sono una COPIA congelata al momento dell'invio:
//     un rebuild del radar non cambia ciò che l'agente vede.
// ---------------------------------------------------------------------------

export const INVITE_TTL_MS = 24 * 60 * 60 * 1000;
export const AGENT_COOKIE = 'radar_agent';
export const MAX_NOTE = 2000;
export const MAX_ITEMS = 60;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Token ad alta entropia, base64url senza padding (43 caratteri su 32 byte).
export function newToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return btoa(String.fromCharCode(...buf)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const isTokenShape = (v) => TOKEN_RE.test(String(v || ''));

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(value)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Confronto a tempo costante sugli hash esadecimali (mai `===` su un segreto).
export function sameHash(a, b) {
  const x = encoder.encode(String(a || ''));
  const y = encoder.encode(String(b || ''));
  let diff = x.length === y.length ? 0 : 1;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

// ------------------------------------------------------------------ cookie
export function readCookie(request, name = AGENT_COOKIE) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return '';
}

// Secure in produzione (https), non in locale: `wrangler pages dev` gira su
// http e un cookie Secure non verrebbe mai memorizzato dal browser di prova.
export function isHttps(request) {
  try { return new URL(request.url).protocol === 'https:'; } catch { return false; }
}

export function agentCookie(value, expiresAt, { now = Date.now(), secure = true } = {}) {
  const maxAge = Math.max(0, Math.floor((expiresAt - now) / 1000));
  return `${AGENT_COOKIE}=${value}; Path=/; HttpOnly${secure ? '; Secure' : ''}; SameSite=Lax; Max-Age=${maxAge}`;
}

export function clearAgentCookie({ secure = true } = {}) {
  return `${AGENT_COOKIE}=; Path=/; HttpOnly${secure ? '; Secure' : ''}; SameSite=Lax; Max-Age=0`;
}

// ------------------------------------------------------------------ formati
export function itDateTime(ms) {
  if (!Number.isFinite(Number(ms))) return '';
  try {
    return new Intl.DateTimeFormat('it-IT', {
      timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    }).format(new Date(Number(ms)));
  } catch {
    return new Date(Number(ms)).toISOString().slice(0, 16).replace('T', ' ');
  }
}

export const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Testo pronto per WhatsApp: numero reale di immobili, link, scadenza italiana.
export function whatsappMessage({ count, url, expiresAt, recipient = '' }) {
  const n = Number(count) || 0;
  const ciao = recipient ? `Ciao ${recipient},` : 'Ciao,';
  return `${ciao} ti ho preparato ${n === 1 ? '1 immobile' : `${n} immobili`} da valutare.\n`
    + "Apri il link, tocca «Inizia valutazione» e per ogni scheda scegli Accetta o Scarta (puoi lasciare una nota).\n"
    + `${url}\n`
    + `Il link è personale, si attiva una sola volta e vale 24 ore: scade ${itDateTime(expiresAt)}.`;
}

// ------------------------------------------------------- normalizzazione dati
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const numOrNull = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// Fonte primaria: la prima con un URL utilizzabile.
export function primarySource(sources) {
  return (sources || []).find((s) => /^https?:\/\//i.test(String(s?.url || ''))) || null;
}

// Congela gli immobili ricevuti dalla dashboard: solo i campi essenziali,
// sempre con almeno un link http(s) valido (senza link la scheda è inutile).
export function snapshotItems(raw) {
  const list = Array.isArray(raw) ? raw.slice(0, MAX_ITEMS) : [];
  const out = [];
  for (const a of list) {
    const sources = (Array.isArray(a?.sources) ? a.sources : [])
      .map((s) => ({
        portale: str(s?.portale || s?.portal, 60),
        url: str(s?.url, 1200),
        prezzo: numOrNull(s?.prezzo ?? s?.price),
        agenzia: str(s?.agenzia, 120),
      }))
      .filter((s) => /^https?:\/\//i.test(s.url));
    const url = /^https?:\/\//i.test(String(a?.url || '')) ? str(a.url, 1200) : (primarySource(sources)?.url || '');
    if (!url) continue;
    const adId = str(a?.adId ?? a?.id, 200);
    if (!adId) continue;
    out.push({
      adId,
      portal: str(a?.portal ?? a?.portale, 60),
      title: str(a?.title ?? a?.titolo, 300) || adId,
      zone: str(a?.zone ?? a?.zona, 160),
      price: numOrNull(a?.price ?? a?.prezzo),
      sqm: numOrNull(a?.sqm ?? a?.superficieMq),
      rooms: numOrNull(a?.rooms ?? a?.camere),
      url,
      sources: sources.length ? sources : [{ portale: str(a?.portal ?? a?.portale, 60), url, prezzo: numOrNull(a?.price ?? a?.prezzo), agenzia: '' }],
    });
  }
  return out;
}

export const ESITI = new Set(['accetta', 'scarta']);

// Last-write-wins con versione: un retry con rev vecchia non sovrascrive una
// nota più recente, un retry identico è innocuo (idempotente per costruzione).
export const answerShouldApply = (incomingRev, storedRev) => incomingRev >= (storedRev || 0);

// ------------------------------------------------------------ stato richiesta
export const REQUEST_STATES = {
  closed: 'conclusa',
  revoked: 'revocata',
  expired: 'scaduta',
  active: 'in corso',
  pending: 'in attesa',
};

export function requestState({ closedAt, revokedAt, expiresAt, redeemedAt }, now = Date.now()) {
  if (closedAt) return 'closed';
  if (revokedAt) return 'revoked';
  if (Number(expiresAt) <= now) return 'expired';
  if (redeemedAt) return 'active';
  return 'pending';
}

// L'agente può scrivere solo su richiesta non chiusa, non revocata, non scaduta.
export function canAgentWrite(req, now = Date.now()) {
  if (!req) return false;
  if (req.closed_at || req.closedAt) return false;
  if (req.revoked_at || req.revokedAt) return false;
  if (Number(req.expires_at ?? req.expiresAt) <= now) return false;
  return true;
}

// Ripartizione degli esiti di una richiesta (accettati, scartati, mancanti).
export function tally(items, answers) {
  const byItem = new Map((answers || []).map((a) => [a.request_item_id || a.requestItemId, a]));
  const out = { accetta: 0, scarta: 0, mancanti: 0, conNota: 0 };
  for (const it of items || []) {
    const a = byItem.get(it.id);
    if (a?.esito === 'accetta') out.accetta++;
    else if (a?.esito === 'scarta') out.scarta++;
    else out.mancanti++;
    if (a?.note && String(a.note).trim()) out.conNota++;
  }
  return out;
}

export function jsonResponse(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });
}

export function htmlResponse(html, status = 200, extra = {}) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      ...extra,
    },
  });
}

// Body JSON con tetto di dimensione: un payload enorme non deve arrivare a D1.
export async function readJson(request, maxBytes = 200_000) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > maxBytes) throw new Error('payload troppo grande');
  const text = await request.text();
  if (text.length > maxBytes) throw new Error('payload troppo grande');
  if (!text) return {};
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object') throw new Error('JSON non valido');
  return parsed;
}

export { decoder };