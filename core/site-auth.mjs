// ---------------------------------------------------------------------------
// Gate dell'INTERO sito in produzione (Cloudflare Pages, functions/index.js).
// Decisione utente 25/11 sera: senza password giusta non si vede nulla.
// Riusa il secret CHAT_PASSWORD già configurato (nessun secret nuovo).
//
// Flusso: richiesta senza cookie valido → pagina login HTML (401).
// POST /__login con la password giusta → cookie HttpOnly firmato HMAC-SHA256
// (scadenza 30 giorni) → reload. Le /api/* rispondono 401 JSON, mai HTML.
// Fail-closed (D2): secret mancante = sito chiuso (503), non aperto.
// WebCrypto only: gira nel runtime Worker, nessuna dipendenza Node.
//
// IDENTITÀ OPERATORE (decisione PO 13/12): la password è condivisa, quindi da
// sola non dice CHI scrive. Al login si sceglie un'etichetta di ruolo
// (OPERATORI) che finisce DENTRO la firma del cookie: il server la legge senza
// doversi fidare del client e la persiste come `chi` su marks e pipeline.
//   formato nuovo  radar_site=<exp>.<operatore>.<sig>   sig = HMAC(exp.operatore)
//   formato vecchio radar_site=<exp>.<sig>              sig = HMAC(exp)
// Il vecchio formato resta valido (cookie già emessi: nessuno deve rifare il
// login) e vale come operatore di default. L'etichetta è firmata, quindi non è
// modificabile dal browser: cambiare operatore richiede un nuovo login.
// ---------------------------------------------------------------------------

export const SITE_COOKIE = 'radar_site';
const MAX_AGE_S = 30 * 24 * 3600; // 30 giorni
const encoder = new TextEncoder();

// ---------------------------------------------------------------------------
// Etichette operatore. Ruoli NEUTRI (non nomi propri): valgono anche se in
// famiglia cambia chi usa il sito e non rivelano dati personali nei log/D1.
//   proprietario   → chi possiede/gestisce il radar: UNICO abilitato all'admin
//   collaboratore  → aiuta sulla pipeline (marks, fasi), niente admin
//   ospite         → sola lettura operativa: può marcare, non tocca l'admin
// L'ordine conta: OPERATORI[0] è il default (anche nel <select> del login).
// ---------------------------------------------------------------------------
export const OPERATORI = ['proprietario', 'collaboratore', 'ospite'];
export const OPERATORI_LABEL = {
  proprietario: '🔑 Proprietario',
  collaboratore: '🤝 Collaboratore',
  ospite: '👁️ Ospite',
};
export const OPERATORE_DEFAULT = OPERATORI[0];
// Chi scrive senza identità nota (cookie vecchio illeggibile, client legacy con
// X-Chat-Auth, operatore fuori whitelist): mai privilegi, mai admin.
export const OPERATORE_SCONOSCIUTO = 'sconosciuto';
// Whitelist admin di default: solo il proprietario. Estendibile via env
// ADMIN_OPERATORI (CSV) senza ridistribuire il codice.
export const OPERATORI_ADMIN_DEFAULT = ['proprietario'];
// Etichetta persistita in D1 (colonna `chi`) quando l'autore non è noto.
export const CHI_DEFAULT = OPERATORE_SCONOSCIUTO;
export const CHI_MAX = 32;

export const isOperatore = (v) => OPERATORI.includes(String(v || ''));

// Normalizza l'etichetta scelta al login. Whitelist stretta: ciò che non è in
// OPERATORI diventa 'sconosciuto' (fail-closed), così un valore assurdo non può
// né finire nel cookie né dare privilegi. Deve restare cookie-safe: niente '.',
// spazi, ';' o caratteri di controllo (romperebbero il formato e l'header).
export function normalizeOperatore(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return OPERATORE_DEFAULT; // assente = client legacy: default
  return isOperatore(s) ? s : OPERATORE_SCONOSCIUTO;
}

// Etichetta per la colonna `chi` (whitelist LARGA: l'operatore è già deciso dal
// cookie, qui serve solo una stringa leggibile e sicura da salvare). Rifiuta
// ciò che non è testo breve e pulito → default, mai un errore.
const CHI_RE = /^[\p{L}\p{N}][\p{L}\p{N} _.'-]{0,31}$/u;
export function normalizzaChi(v) {
  const s = String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, CHI_MAX);
  return CHI_RE.test(s) ? s : CHI_DEFAULT;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Confronto a tempo costante (niente timing attack su password o firma).
function timingSafeEqual(a, b) {
  const x = encoder.encode(String(a));
  const y = encoder.encode(String(b));
  let diff = x.length === y.length ? 0 : 1;
  const n = Math.max(x.length, y.length);
  for (let k = 0; k < n; k++) diff |= (x[k] || 0) ^ (y[k] || 0);
  return diff === 0;
}

export function passwordMatches(given, expected) {
  return Boolean(expected) && timingSafeEqual(given || '', expected);
}

// Secure solo su https, come agentCookie (core/crm.mjs): in produzione il sito è
// https e il flag c'è; in locale su http (dev server o telefono in LAN) un cookie
// Secure verrebbe scartato dal browser e il login non attecchirebbe mai.
const secureFlag = (request) => {
  try { return new URL(request.url).protocol === 'https:' ? '; Secure' : ''; } catch { return '; Secure'; }
};

// Firma HMAC-SHA256 del payload del cookie (`exp` oppure `exp.operatore`).
const signPayload = async (secret, payload) =>
  toHex(await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(String(payload))));

export async function makeSiteCookie(secret, now = Date.now(), request = null, operatore = OPERATORE_DEFAULT) {
  const exp = now + MAX_AGE_S * 1000;
  // L'etichetta entra nel payload firmato: non è alterabile senza il secret.
  const op = normalizeOperatore(operatore);
  const payload = `${exp}.${op}`;
  const sig = await signPayload(secret, payload);
  const secure = request ? secureFlag(request) : '; Secure';
  return `${SITE_COOKIE}=${payload}.${sig}; Path=/; HttpOnly${secure}; SameSite=Lax; Max-Age=${MAX_AGE_S}`;
}

export function clearSiteCookie(request = null) {
  const secure = request ? secureFlag(request) : '; Secure';
  return `${SITE_COOKIE}=; Path=/; HttpOnly${secure}; SameSite=Lax; Max-Age=0`;
}

export function readSiteCookie(request) {
  const header = request?.headers?.get('Cookie') || '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === SITE_COOKIE) return part.slice(eq + 1).trim();
  }
  return '';
}

// Verifica il cookie e ne ricava { exp, operatore }. Ritorna null se la firma
// non torna, se è scaduto o se il secret manca (fail-closed). Accetta anche il
// formato legacy a 2 segmenti (nessuna etichetta → operatore di default).
export async function verifySiteCookie(request, secret, now = Date.now()) {
  if (!secret) return null;
  const raw = readSiteCookie(request);
  const parts = raw.split('.');
  // 2 = legacy exp.sig · 3 = nuovo exp.operatore.sig — ogni altra forma è scarto.
  if (parts.length !== 2 && parts.length !== 3) return null;
  const exp = Number(parts[0]);
  if (!Number.isFinite(exp) || exp <= now) return null;
  const legacy = parts.length === 2;
  // Niente decodeURIComponent: l'etichetta è whitelist ASCII già cookie-safe,
  // e una sequenza '%' malformata farebbe lanciare decode invece di chiudere.
  const operatore = legacy ? OPERATORE_DEFAULT : normalizeOperatore(parts[1]);
  const payload = legacy ? parts[0] : `${parts[0]}.${parts[1]}`;
  const sig = await signPayload(secret, payload);
  if (!timingSafeEqual(parts[parts.length - 1], sig)) return null;
  return { exp, operatore, legacy };
}

export async function hasValidSiteCookie(request, secret, now = Date.now()) {
  return (await verifySiteCookie(request, secret, now)) !== null;
}

// Etichetta operatore della richiesta: dal cookie valido, altrimenti
// 'sconosciuto' (client legacy X-Chat-Auth, cookie assente/manomesso).
// Mai un valore privilegiato di default: l'admin controlla la whitelist.
export async function operatorFromRequest(request, secret, now = Date.now()) {
  const v = await verifySiteCookie(request, secret, now);
  return v ? v.operatore : OPERATORE_SCONOSCIUTO;
}

// ---------------------------------------------------------------------------
// GATE ADMIN — più stretto del gate del sito (decisione PO 13/12).
// Tre livelli, tutti fail-closed:
//  1. cookie di sito valido (come prima): senza identità non si è nessuno;
//  2. operatore nella whitelist admin — default SOLO 'proprietario', quindi
//     collaboratore/ospite e il client legacy X-Chat-Auth ('sconosciuto')
//     prendono 403 anche se hanno la password giusta;
//  3. credenziale admin distinta obbligatoria: env.ADMIN_PASSWORD serve
//     come header X-Admin-Auth (client/script) oppure come
//     cookie dedicato radar_admin firmato con ADMIN_PASSWORD (browser: lo
//     emette POST /__login quando il form porta il campo admin_password).
//     Cookie dedicato e non riuso di CHAT_PASSWORD: sono secret distinti e la
//     firma del cookie admin non deve poter aprire nient'altro.
// ADMIN_PASSWORD assente o uguale alla password condivisa = admin chiuso.
// L'etichetta scelta al login identifica le azioni, non prova un privilegio.
// ---------------------------------------------------------------------------
export const ADMIN_COOKIE = 'radar_admin';
export const ADMIN_HEADER = 'X-Admin-Auth';

// Whitelist admin effettiva: env.ADMIN_OPERATORI (CSV) se valorizzato e
// contenente solo etichette note, altrimenti il default. Valori ignoti si
// scartano: una env sporca non può allargare i privilegi.
export function operatoriAdmin(env = {}) {
  const raw = String(env?.ADMIN_OPERATORI || '').trim();
  if (!raw) return OPERATORI_ADMIN_DEFAULT;
  const list = raw.split(',').map((s) => s.trim().toLowerCase()).filter(isOperatore);
  return list.length ? [...new Set(list)] : OPERATORI_ADMIN_DEFAULT;
}

export async function makeAdminCookie(adminPassword, now = Date.now(), request = null) {
  const exp = now + MAX_AGE_S * 1000;
  const sig = await signPayload(adminPassword, String(exp));
  const secure = request ? secureFlag(request) : '; Secure';
  return `${ADMIN_COOKIE}=${exp}.${sig}; Path=/; HttpOnly${secure}; SameSite=Lax; Max-Age=${MAX_AGE_S}`;
}

export function clearAdminCookie(request = null) {
  const secure = request ? secureFlag(request) : '; Secure';
  return `${ADMIN_COOKIE}=; Path=/; HttpOnly${secure}; SameSite=Lax; Max-Age=0`;
}

const readCookieNamed = (request, name) => {
  const header = request?.headers?.get('Cookie') || '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return '';
};

export async function hasValidAdminCookie(request, adminPassword, now = Date.now()) {
  if (!adminPassword) return false; // secondo fattore non configurato: mai valido
  const raw = readCookieNamed(request, ADMIN_COOKIE);
  const dot = raw.indexOf('.');
  if (dot <= 0) return false;
  const exp = Number(raw.slice(0, dot));
  if (!Number.isFinite(exp) || exp <= now) return false;
  return timingSafeEqual(raw.slice(dot + 1), await signPayload(adminPassword, String(exp)));
}

// Esito del gate admin: { ok, operatore, status?, error? }.
export async function adminAccess(request, env = {}, now = Date.now()) {
  const sito = await verifySiteCookie(request, env.CHAT_PASSWORD, now);
  if (!sito) {
    // Solo header legacy e niente cookie: l'identità non c'è → non è admin.
    const legacy = passwordMatches(request.headers.get('X-Chat-Auth') || '', env.CHAT_PASSWORD);
    return legacy
      ? { ok: false, operatore: OPERATORE_SCONOSCIUTO, status: 403, error: `Operatore ${OPERATORE_SCONOSCIUTO}: accesso admin riservato a ${operatoriAdmin(env).join(', ')}. Fai login dal sito scegliendo la tua etichetta.` }
      : { ok: false, operatore: OPERATORE_SCONOSCIUTO, status: 401, error: 'Accesso al sito richiesto: ricarica la pagina e inserisci la password.' };
  }
  const ammessi = operatoriAdmin(env);
  if (!ammessi.includes(sito.operatore)) {
    return {
      ok: false, operatore: sito.operatore, status: 403,
      error: `Operatore "${sito.operatore}" non abilitato all'admin (ammessi: ${ammessi.join(', ')}).`,
    };
  }
  if (!env.ADMIN_PASSWORD || passwordMatches(env.ADMIN_PASSWORD, env.CHAT_PASSWORD)) {
    return { ok: false, operatore: sito.operatore, status: 503,
      error: 'Admin non configurato: imposta ADMIN_PASSWORD con una password distinta da CHAT_PASSWORD.' };
  }
  const headerOk = passwordMatches(request.headers.get(ADMIN_HEADER) || '', env.ADMIN_PASSWORD);
  const cookieOk = await hasValidAdminCookie(request, env.ADMIN_PASSWORD, now);
  if (!headerOk && !cookieOk) {
    return {
      ok: false, operatore: sito.operatore, status: 403,
      error: "Password admin richiesta: esci e rientra inserendola nel form di accesso (o invia l'header X-Admin-Auth).",
    };
  }
  return { ok: true, operatore: sito.operatore };
}

export function adminDenied(res) {
  return jsonError(res.error, res.status || 403, { 'X-Radar-Operatore': res.operatore || OPERATORE_SCONOSCIUTO });
}

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Opzioni del <select> operatore: la prima è il default (OPERATORI[0]).
const operatoreOptionsHtml = () => OPERATORI
  .map((op) => `<option value="${escHtml(op)}">${escHtml(OPERATORI_LABEL[op] || op)}</option>`)
  .join('\n      ');

export function loginPageHtml(error = '', { admin = false } = {}) {
  // Stesse 6 palette del sito (site-src/theme.js), in versione ridotta: la
  // scelta radar-theme in localStorage vale anche qui (stessa origine).
  return `<!doctype html>
<html lang="it" data-theme="notte">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Radar Flip — accesso</title>
<style>
  :root, :root[data-theme="notte"] { color-scheme: dark;
    --bg: #0f1420; --panel: #1a2233; --line: #2c3a55; --ink: #e8ecf4;
    --muted: #9fb0cc; --input-line: #3a4a6b; --accent: #4a7dff;
    --accent-hover: #3a6af0; --on-accent: #fff; --err: #ff8a8a; }
  :root[data-theme="ardesia"] { color-scheme: dark;
    --bg: #1e242e; --panel: #262e3a; --line: #3a4553; --ink: #e6eaf1;
    --muted: #9aa7b8; --input-line: #4a5a6e; --accent: #60a5fa;
    --accent-hover: #4b93ef; --on-accent: #0b1220; --err: #f87171; }
  :root[data-theme="crepuscolo"] { color-scheme: dark;
    --bg: #3d4757; --panel: #47525f; --line: #5a6675; --ink: #f1f4f8;
    --muted: #c2ccd8; --input-line: #64717f; --accent: #85b8ff;
    --accent-hover: #74a9f5; --on-accent: #131c2b; --err: #ff9a9a; }
  :root[data-theme="seppia"] { color-scheme: light;
    --bg: #eee5d3; --panel: #f8f2e5; --line: #d8cbb2; --ink: #40372a;
    --muted: #857761; --input-line: #c3b394; --accent: #a16207;
    --accent-hover: #8a5406; --on-accent: #fff; --err: #b02a37; }
  :root[data-theme="nebbia"] { color-scheme: light;
    --bg: #e8ecf1; --panel: #f6f8fa; --line: #d3dae3; --ink: #26313f;
    --muted: #64748b; --input-line: #b3bfcd; --accent: #2563eb;
    --accent-hover: #1d4ed8; --on-accent: #fff; --err: #b91c1c; }
  :root[data-theme="chiaro"] { color-scheme: light;
    --bg: #f3f5f8; --panel: #ffffff; --line: #dde3ea; --ink: #1c2430;
    --muted: #5b6b7f; --input-line: #c0cad6; --accent: #2563eb;
    --accent-hover: #1d4ed8; --on-accent: #fff; --err: #b91c1c; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
         background: var(--bg); color: var(--ink);
         font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  form { width: min(92vw, 360px); padding: 28px 24px; border-radius: 14px;
         background: var(--panel); border: 1px solid var(--line);
         box-shadow: 0 12px 40px rgba(0,0,0,.25); }
  h1 { margin: 0 0 4px; font-size: 20px; }
  p.sub { margin: 0 0 18px; font-size: 13px; color: var(--muted); }
  label { display: block; font-size: 13px; margin-bottom: 6px; color: var(--muted); }
  input, select { width: 100%; padding: 10px 12px; border-radius: 8px; font-size: 16px;
          border: 1px solid var(--input-line); background: var(--bg); color: var(--ink); }
  input:focus, select:focus { outline: 2px solid var(--accent); border-color: transparent; }
  button { width: 100%; margin-top: 14px; padding: 10px 12px; border: 0;
           border-radius: 8px; font-size: 15px; font-weight: 600; cursor: pointer;
           background: var(--accent); color: var(--on-accent); }
  button:hover { background: var(--accent-hover); }
  button.is-busy { cursor:progress; opacity:.85; }
  button.is-busy::before { content:''; display:inline-block; width:.9em; height:.9em; margin-right:.45em;
    border:2px solid currentColor; border-right-color:transparent; border-radius:50%; vertical-align:-.1em;
    animation:button-progress .75s linear infinite; }
  @keyframes button-progress { to { transform:rotate(360deg); } }
  @media (prefers-reduced-motion:reduce) { button.is-busy::before { animation:none; } }
  .err { margin: 12px 0 0; font-size: 13px; color: var(--err); }
  .op-row { margin-top: 14px; }
  .theme-row { margin-top: 16px; }
  .theme-row select { font-size: 13px; padding: 6px 10px; }
  .hint { margin: 4px 0 0; font-size: 12px; color: var(--muted); }
</style>
<script>
  (function () {
    var ids = ['chiaro', 'nebbia', 'seppia', 'crepuscolo', 'ardesia', 'notte'];
    var saved = 'notte';
    try { var s = localStorage.getItem('radar-theme'); if (ids.indexOf(s) >= 0) saved = s; } catch (e) {}
    document.documentElement.setAttribute('data-theme', saved);
  })();
</script>
</head>
<body>
<form method="POST" action="/__login">
  <h1>🔒 Radar Flip</h1>
  <p class="sub">Sito privato: inserisci la password per accedere.</p>
  <label for="pw">Password</label>
  <input id="pw" name="password" type="password" autocomplete="current-password" autofocus required>
  <div class="op-row">
    <label for="operatore">Chi sta entrando</label>
    <select id="operatore" name="operatore">
      ${operatoreOptionsHtml()}
    </select>
    <p class="hint">L'etichetta resta nel cookie firmato e firma le tue azioni (scarti, fasi).</p>
  </div>
  ${admin ? `
  <div class="op-row">
    <label for="adminpw">Password admin <span class="hint">(solo per la sezione Admin — opzionale)</span></label>
    <input id="adminpw" name="admin_password" type="password" autocomplete="off">
  </div>` : ''}
  <input type="hidden" id="next" name="next" value="">
  <button type="submit">Entra</button>
  ${error ? `<p class="err">${escHtml(error)}</p>` : ''}
  <div class="theme-row">
    <label for="tema">Tema</label>
    <select id="tema">
      <option value="chiaro">☀️ Chiaro</option>
      <option value="nebbia">🌤️ Nebbia</option>
      <option value="seppia">📜 Seppia</option>
      <option value="crepuscolo">🌇 Crepuscolo</option>
      <option value="ardesia">🌆 Ardesia</option>
      <option value="notte">🌙 Notte</option>
    </select>
  </div>
</form>
<script>
  (function () {
    var sel = document.getElementById('tema');
    sel.value = document.documentElement.getAttribute('data-theme') || 'notte';
    sel.addEventListener('change', function () {
      document.documentElement.setAttribute('data-theme', sel.value);
      try { localStorage.setItem('radar-theme', sel.value); } catch (e) {}
    });
    // Preferito con vista (#/portale/vista?...): dopo il login si torna lì.
    document.getElementById('next').value = location.hash || '';
    var form = document.querySelector('form');
    var submit = form.querySelector('button[type="submit"]');
    form.addEventListener('submit', function (event) {
      if (submit.getAttribute('aria-busy') === 'true') { event.preventDefault(); return; }
      submit.disabled = true; submit.classList.add('is-busy'); submit.setAttribute('aria-busy', 'true');
    });
    window.addEventListener('pageshow', function () {
      submit.disabled = false; submit.classList.remove('is-busy'); submit.removeAttribute('aria-busy');
    });
  })();
</script>
</body>
</html>`;
}

export function loginPageResponse(error = '', status = 401, extraHeaders = {}, opts = {}) {
  return new Response(loginPageHtml(error, opts), {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      ...extraHeaders,
    },
  });
}

export function jsonError(error, status, extraHeaders = {}) {
  return Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store', ...extraHeaders } });
}
