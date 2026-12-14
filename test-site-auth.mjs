// Test del gate dell'intero sito (core/site-auth.mjs + functions/_middleware.js):
// nessun browser, nessuna rete — Request/Response e WebCrypto sono globali
// in Node ≥18, gli stessi del runtime Worker. Uso: node test-site-auth.mjs

import assert from 'node:assert';
import {
  SITE_COOKIE, passwordMatches, makeSiteCookie, readSiteCookie,
    hasValidSiteCookie, loginPageHtml, clearSiteCookie,
    OPERATORI, OPERATORE_DEFAULT, OPERATORE_SCONOSCIUTO, CHI_DEFAULT,
    normalizeOperatore, normalizzaChi, verifySiteCookie, operatorFromRequest,
    operatoriAdmin, makeAdminCookie, hasValidAdminCookie, adminAccess, adminDenied,
    ADMIN_HEADER,
} from './core/site-auth.mjs';
import { onRequest as gate } from './functions/_middleware.js';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`✅ ${name}`); };

const SECRET = 'pw-di-test';
const req = (path, opts = {}) => new Request(`https://radar.example${path}`, opts);
const ctx = (request, env = { CHAT_PASSWORD: SECRET }) => ({
  request, env, next: async () => new Response('ASSET', { status: 200 }),
});
const cookieValue = (setCookie) => setCookie.split(';')[0];

await ok('password: giusta ok, errata/vuota no, secret assente fail-closed', () => {
  assert.equal(passwordMatches(SECRET, SECRET), true);
  assert.equal(passwordMatches('altra', SECRET), false);
  assert.equal(passwordMatches(SECRET + 'x', SECRET), false);
  assert.equal(passwordMatches('', SECRET), false);
  assert.equal(passwordMatches('', ''), false);
});

await ok('cookie firmato valido; manomissione/scadenza/secret diversi → no', async () => {
  const set = await makeSiteCookie(SECRET);
  assert.match(set, /HttpOnly/); assert.match(set, /Secure/); assert.match(set, /SameSite=Lax/);
  const r = req('/', { headers: { Cookie: cookieValue(set) } });
  assert.equal(readSiteCookie(r), cookieValue(set).slice(SITE_COOKIE.length + 1));
  assert.equal(await hasValidSiteCookie(r, SECRET), true);
  assert.equal(await hasValidSiteCookie(r, 'altro-secret'), false);
  const [exp, op, sig] = readSiteCookie(r).split('.');
  assert.equal(op, OPERATORE_DEFAULT, 'il cookie nuovo porta l\'etichetta di default');
  const tampered = req('/', { headers: { Cookie: `${SITE_COOKIE}=${Number(exp) + 1000}.${op}.${sig}` } });
  assert.equal(await hasValidSiteCookie(tampered, SECRET), false);
  const expired = await makeSiteCookie(SECRET, Date.now() - 31 * 24 * 3600 * 1000);
  assert.equal(await hasValidSiteCookie(req('/', { headers: { Cookie: cookieValue(expired) } }), SECRET), false);
  assert.equal(await hasValidSiteCookie(req('/'), SECRET), false);
  assert.equal(await hasValidSiteCookie(req('/', { headers: { Cookie: `${SITE_COOKIE}=spazzatura` } }), SECRET), false);
});

  // Il telefono di prova raggiunge il dev server via IP in http: un cookie Secure
  // verrebbe scartato e il login non attecchirebbe. In produzione (https) resta.
  await ok('cookie: Secure solo su https, assente su http locale', async () => {
    const https = new Request('https://radar.example/');
    const http = new Request('http://192.168.1.79:8789/');
    assert.match(await makeSiteCookie(SECRET, Date.now(), https), /; Secure/);
    assert.doesNotMatch(await makeSiteCookie(SECRET, Date.now(), http), /Secure/);
    assert.match(clearSiteCookie(https), /; Secure/);
    assert.doesNotMatch(clearSiteCookie(http), /Secure/);
    // Senza request il default resta prudente (Secure): compatibilità con i test.
    assert.match(await makeSiteCookie(SECRET), /; Secure/);
  });

await ok('GET / senza cookie → 401 pagina login HTML, non l\'asset', async () => {
  const resp = await gate(ctx(req('/')));
  assert.equal(resp.status, 401);
  assert.match(resp.headers.get('Content-Type'), /text\/html/);
  const html = await resp.text();
  assert.match(html, /action="\/__login"/);
  assert.match(html, /type="password"/);
  assert.doesNotMatch(html, /ASSET/);
});

await ok('GET /data.js senza cookie → login anche per gli asset dati', async () => {
  const resp = await gate(ctx(req('/data.js')));
  assert.equal(resp.status, 401);
  assert.match(await resp.text(), /__login/);
});

await ok('GET / con cookie valido → next() (asset servito)', async () => {
  const set = await makeSiteCookie(SECRET);
  const resp = await gate(ctx(req('/', { headers: { Cookie: cookieValue(set) } })));
  assert.equal(resp.status, 200);
  assert.equal(await resp.text(), 'ASSET');
});

await ok('/api/* senza cookie → 401 JSON, mai HTML', async () => {
  const resp = await gate(ctx(req('/api/chat/status')));
  assert.equal(resp.status, 401);
  assert.match(resp.headers.get('Content-Type'), /application\/json/);
  assert.match((await resp.json()).error, /ricarica/i);
});

await ok('POST /__login giusta → 303 + Set-Cookie firmato; errata → 401 login', async () => {
  const form = (pw) => ({ method: 'POST', body: new URLSearchParams({ password: pw }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const good = await gate(ctx(req('/__login', form(SECRET))));
  assert.equal(good.status, 303);
  assert.equal(good.headers.get('Location'), '/');
  const set = good.headers.get('Set-Cookie');
  assert.ok(set.startsWith(`${SITE_COOKIE}=`));
  // Il cookie emesso dal login deve davvero aprire il gate.
  const after = await gate(ctx(req('/', { headers: { Cookie: cookieValue(set) } })));
  assert.equal(await after.text(), 'ASSET');

  const bad = await gate(ctx(req('/__login', form('sbagliata'))));
  assert.equal(bad.status, 401);
  assert.match(await bad.text(), /Password errata/);
  assert.match(bad.headers.get('Set-Cookie'), /Max-Age=0/);
});

await ok('POST /__login con next=#/vista → redirect al preferito; next esterno → /', async () => {
  const form = (extra) => ({ method: 'POST', body: new URLSearchParams({ password: SECRET, ...extra }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const good = await gate(ctx(req('/__login', form({ next: '#/global/big?extra=Selezionato' }))));
  assert.equal(good.status, 303);
  assert.equal(good.headers.get('Location'), '/#/global/big?extra=Selezionato');
  for (const evil of ['https://evil.example/', '//evil.example', 'javascript:alert(1)', '/api/chat']) {
    const r = await gate(ctx(req('/__login', form({ next: evil }))));
    assert.equal(r.headers.get('Location'), '/', `next=${evil} non deve uscire dal sito`);
  }
});

await ok('secret mancante → 503 fail-closed (HTML e API), mai next()', async () => {
  const html = await gate(ctx(req('/'), {}));
  assert.equal(html.status, 503);
  const api = await gate(ctx(req('/api/chat'), {}));
  assert.equal(api.status, 503);
});

await ok('pagina login: errore escapato, niente XSS', () => {
  // La pagina contiene script legittimi (tema): il payload non deve passare.
  const html = loginPageHtml('<script>alert(1)</script>');
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

await ok('pagina login: 6 temi dal chiaro allo scuro, default notte', () => {
  const html = loginPageHtml();
  for (const id of ['chiaro', 'nebbia', 'seppia', 'crepuscolo', 'ardesia', 'notte']) {
    assert.ok(html.includes(`data-theme="${id}"`), `palette ${id} presente`);
    assert.ok(html.includes(`<option value="${id}">`), `opzione ${id} presente`);
  }
  assert.match(html, /<html lang="it" data-theme="notte">/);
  assert.match(html, /localStorage\.getItem\('radar-theme'\)/);
});

// ===========================================================================
// IDENTITÀ OPERATORE (decisione PO 13/12)
// ===========================================================================
console.log('\nIdentità operatore');

await ok('normalizeOperatore: whitelist stretta, vuoto→default, ignoto→sconosciuto', () => {
  assert.equal(normalizeOperatore('collaboratore'), 'collaboratore');
  assert.equal(normalizeOperatore('  Ospite '), 'ospite');           // trim+lowercase
  assert.equal(normalizeOperatore(''), OPERATORE_DEFAULT);           // client legacy
  assert.equal(normalizeOperatore(null), OPERATORE_DEFAULT);
  assert.equal(normalizeOperatore('fabrizio'), OPERATORE_SCONOSCIUTO); // nomi propri: no
  assert.equal(normalizeOperatore('proprietario.evil'), OPERATORE_SCONOSCIUTO);
});

await ok('normalizzaChi: ≤32 char, testo pulito ok, spazzatura→sconosciuto', () => {
  assert.equal(normalizzaChi('proprietario'), 'proprietario');
  assert.equal(normalizzaChi('  Mario   Rossi '), 'Mario Rossi');     // spazi collassati
  assert.equal(normalizzaChi('x'.repeat(80)).length, 32);             // troncata a CHI_MAX
  assert.equal(normalizzaChi(''), CHI_DEFAULT);
  assert.equal(normalizzaChi('<script>'), CHI_DEFAULT);               // niente markup
  assert.equal(normalizzaChi('a.b;HttpOnly'), CHI_DEFAULT);           // niente ';' da header injection
  assert.equal(normalizzaChi(undefined), CHI_DEFAULT);
});

await ok('cookie a 3 segmenti: roundtrip operatore firmato', async () => {
  for (const op of OPERATORI) {
    const set = await makeSiteCookie(SECRET, Date.now(), null, op);
    const raw = cookieValue(set);
    const parts = raw.split('.');
    assert.equal(parts.length, 3, `formato atteso exp.operatore.sig per ${op}`);
    assert.equal(parts[1], op);
    const r = req('/', { headers: { Cookie: raw } });
    const v = await verifySiteCookie(r, SECRET);
    assert.ok(v, 'cookie valido');
    assert.equal(v.operatore, op);
    assert.equal(v.legacy, false);
    assert.equal(await operatorFromRequest(r, SECRET), op);
  }
});

await ok('cookie legacy a 2 segmenti ancora valido → operatore di default', async () => {
  // Simulo un cookie emesso PRIMA dell'identità operatore: exp.sig con sig=HMAC(exp).
  const exp = Date.now() + 24 * 3600 * 1000;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(String(exp)));
  const sig = [...new Uint8Array(sigBuf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const raw = `${SITE_COOKIE}=${exp}.${sig}`;
  const r = req('/', { headers: { Cookie: raw } });
  assert.equal(await hasValidSiteCookie(r, SECRET), true, 'legacy rifiutato: nessuno dovrebbe rifare il login');
  const v = await verifySiteCookie(r, SECRET);
  assert.equal(v.legacy, true);
  assert.equal(v.operatore, OPERATORE_DEFAULT);
  assert.equal(await operatorFromRequest(r, SECRET), OPERATORE_DEFAULT);
  // Il gate del sito lo lascia passare.
  assert.equal(await (await gate(ctx(req('/', { headers: { Cookie: raw } })))).text(), 'ASSET');
});

await ok('operatore manomesso nel cookie → firma non valida (fail-closed)', async () => {
  const set = await makeSiteCookie(SECRET, Date.now(), null, 'proprietario');
  const [exp, , sig] = cookieValue(set).split('.');
  // Sostituisco l'etichetta senza risignare: la firma copre anche l'operatore.
  const tampered = req('/', { headers: { Cookie: `${SITE_COOKIE}=${exp}.collaboratore.${sig}` } });
  assert.equal(await hasValidSiteCookie(tampered, SECRET), false);
  assert.equal(await operatorFromRequest(tampered, SECRET), OPERATORE_SCONOSCIUTO);
  // Segmenti extra o mancanti → scarto.
  assert.equal(await hasValidSiteCookie(req('/', { headers: { Cookie: `${SITE_COOKIE}=${exp}.a.b.${sig}` } }), SECRET), false);
  assert.equal(await hasValidSiteCookie(req('/', { headers: { Cookie: `${SITE_COOKIE}=${exp}` } }), SECRET), false);
  // Etichetta fuori whitelist dentro un cookie firmato → comunque sconosciuto, mai privilegi.
  const evil = await makeSiteCookie(SECRET, Date.now(), null, 'fabrizio');
  const ev = await verifySiteCookie(req('/', { headers: { Cookie: cookieValue(evil) } }), SECRET);
  assert.equal(ev.operatore, OPERATORE_SCONOSCIUTO);
});

await ok('operatorFromRequest senza cookie/secret → sconosciuto', async () => {
  assert.equal(await operatorFromRequest(req('/'), SECRET), OPERATORE_SCONOSCIUTO);
  assert.equal(await operatorFromRequest(req('/', { headers: { 'X-Chat-Auth': SECRET } }), SECRET), OPERATORE_SCONOSCIUTO);
  assert.equal(await operatorFromRequest(req('/', { headers: { Cookie: cookieValue(await makeSiteCookie(SECRET)) } }), ''), OPERATORE_SCONOSCIUTO);
});

await ok('pagina login: select operatore con la whitelist, prima opzione = default', () => {
  const html = loginPageHtml();
  assert.match(html, /<select id="operatore" name="operatore">/);
  const opts = [...html.matchAll(/<option value="([a-z]+)">/g)].map((m) => m[1]).filter((v) => OPERATORI.includes(v));
  assert.deepEqual(opts, OPERATORI, 'opzioni operatore in ordine errato');
  // Il default (proprietario) è la prima opzione → pre-selezionata dal browser.
  assert.equal(opts[0], OPERATORE_DEFAULT);
  // Il campo admin non compare se il secondo fattore non è configurato.
  assert.doesNotMatch(html, /name="admin_password"/);
  assert.match(loginPageHtml('', { admin: true }), /name="admin_password"/);
});

await ok('POST /__login con operatore → cookie firmato con quell\'etichetta', async () => {
  const form = (extra) => ({ method: 'POST', body: new URLSearchParams({ password: SECRET, ...extra }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const r = await gate(ctx(req('/__login', form({ operatore: 'collaboratore' }))));
  assert.equal(r.status, 303);
  const raw = r.headers.get('Set-Cookie');
  assert.match(raw, new RegExp(`${SITE_COOKIE}=\\d+\\.collaboratore\\.`));
  // Il cookie emesso apre il gate e porta con sé l'etichetta giusta.
  const after = req('/', { headers: { Cookie: cookieValue(raw) } });
  assert.equal(await operatorFromRequest(after, SECRET), 'collaboratore');
  // Senza operatore nel form (client attuale non ancora aggiornato) → default.
  const legacy = await gate(ctx(req('/__login', form({}))));
  assert.match(legacy.headers.get('Set-Cookie'), new RegExp(`${SITE_COOKIE}=\\d+\\.${OPERATORE_DEFAULT}\\.`));
  // Etichetta assurda → sconosciuto (mai privilegi), cookie comunque valido.
  const evil = await gate(ctx(req('/__login', form({ operatore: 'root; drop' }))));
  assert.match(evil.headers.get('Set-Cookie'), new RegExp(`${SITE_COOKIE}=\\d+\\.${OPERATORE_SCONOSCIUTO}\\.`));
});

await ok('POST /__login: password admin errata blocca il login (fail-closed)', async () => {
  const env2 = { CHAT_PASSWORD: SECRET, ADMIN_PASSWORD: 'admin-pw' };
  const form = (extra) => ({ method: 'POST', body: new URLSearchParams({ password: SECRET, ...extra }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const bad = await gate(ctx(req('/__login', form({ admin_password: 'sbagliata' })), env2));
  assert.equal(bad.status, 401);
  assert.match(await bad.text(), /admin errata/i);
  const good = await gate(ctx(req('/__login', form({ admin_password: 'admin-pw' })), env2));
  assert.equal(good.status, 303);
  const cookies = good.headers.getSetCookie();
  assert.equal(cookies.length, 2, 'attesi cookie di sito + cookie admin');
  assert.ok(cookies.some((c) => c.startsWith('radar_admin=')), 'cookie admin non emesso');
});

console.log('\nGate admin (più stretto del gate del sito)');

await ok('operatoriAdmin: default solo proprietario; env sporca non allarga', () => {
  assert.deepEqual(operatoriAdmin({}), ['proprietario']);
  assert.deepEqual(operatoriAdmin({ ADMIN_OPERATORI: 'proprietario,collaboratore' }), ['proprietario', 'collaboratore']);
  assert.deepEqual(operatoriAdmin({ ADMIN_OPERATORI: 'fabrizio,root' }), ['proprietario'], 'etichette ignote scartate');
  assert.deepEqual(operatoriAdmin({ ADMIN_OPERATORI: 'ospite, ignoto' }), ['ospite']);
});

await ok('adminAccess: proprietario ok, collaboratore/ospite 403, senza cookie 401', async () => {
  const cookieFor = async (op) => cookieValue(await makeSiteCookie(SECRET, Date.now(), null, op));
  const env2 = { CHAT_PASSWORD: SECRET, ADMIN_PASSWORD: 'admin-pw' };
  assert.deepEqual(await adminAccess(req('/', { headers: { Cookie: await cookieFor('proprietario'), [ADMIN_HEADER]: 'admin-pw' } }), env2), { ok: true, operatore: 'proprietario' });
  for (const op of ['collaboratore', 'ospite']) {
    const r = await adminAccess(req('/', { headers: { Cookie: await cookieFor(op) } }), env2);
    assert.equal(r.ok, false);
    assert.equal(r.status, 403);
    assert.match(r.error, new RegExp(op));
    assert.equal(r.operatore, op);
  }
  const noCookie = await adminAccess(req('/'), env2);
  assert.equal(noCookie.ok, false);
  assert.equal(noCookie.status, 401);
  // Header legacy X-Chat-Auth: password giusta ma nessuna identità → 403, mai admin.
  const legacy = await adminAccess(req('/', { headers: { 'X-Chat-Auth': SECRET } }), env2);
  assert.equal(legacy.status, 403);
  assert.equal(legacy.operatore, OPERATORE_SCONOSCIUTO);
  // Cookie legacy a 2 segmenti → operatore di default (proprietario) → ammesso.
  const exp = Date.now() + 3600_000;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(String(exp))))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const leg = await adminAccess(req('/', { headers: { Cookie: `${SITE_COOKIE}=${exp}.${sig}`, [ADMIN_HEADER]: 'admin-pw' } }), env2);
  assert.equal(leg.ok, true, 'cookie legacy del proprietario deve continuare a funzionare');
});

await ok('adminAccess con ADMIN_PASSWORD: serve header o cookie admin', async () => {
  const env2 = { CHAT_PASSWORD: SECRET, ADMIN_PASSWORD: 'admin-pw' };
  const sito = cookieValue(await makeSiteCookie(SECRET, Date.now(), null, 'proprietario'));
  const senza = await adminAccess(req('/', { headers: { Cookie: sito } }), env2);
  assert.equal(senza.ok, false);
  assert.equal(senza.status, 403);
  assert.match(senza.error, /admin/i);
  const conHeader = await adminAccess(req('/', { headers: { Cookie: sito, [ADMIN_HEADER]: 'admin-pw' } }), env2);
  assert.deepEqual(conHeader, { ok: true, operatore: 'proprietario' });
  const conHeaderSbagliato = await adminAccess(req('/', { headers: { Cookie: sito, [ADMIN_HEADER]: 'nope' } }), env2);
  assert.equal(conHeaderSbagliato.ok, false);
  // Cookie admin firmato: valido, e NON valido se firmato con un altro secret.
  const adminCookie = cookieValue(await makeAdminCookie('admin-pw'));
  const conCookie = await adminAccess(req('/', { headers: { Cookie: `${sito}; ${adminCookie}` } }), env2);
  assert.equal(conCookie.ok, true);
  assert.equal(await hasValidAdminCookie(req('/', { headers: { Cookie: adminCookie } }), 'altro-secret'), false);
  assert.equal(await hasValidAdminCookie(req('/', { headers: { Cookie: adminCookie } }), ''), false);
  // Anche con il secondo fattore giusto, un collaboratore resta fuori.
  const collab = cookieValue(await makeSiteCookie(SECRET, Date.now(), null, 'collaboratore'));
  const no = await adminAccess(req('/', { headers: { Cookie: collab, [ADMIN_HEADER]: 'admin-pw' } }), env2);
  assert.equal(no.status, 403);
  assert.equal(no.operatore, 'collaboratore');
  // ADMIN_OPERATORI allarga la whitelist degli operatori (il 2° fattore resta).
  const env3 = { ...env2, ADMIN_OPERATORI: 'proprietario,collaboratore' };
  assert.equal((await adminAccess(req('/', { headers: { Cookie: collab, [ADMIN_HEADER]: 'admin-pw' } }), env3)).ok, true);
});

await ok('adminDenied: 403 JSON con X-Radar-Operatore', async () => {
  const res = adminDenied({ ok: false, operatore: 'ospite', status: 403, error: 'non abilitato' });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('X-Radar-Operatore'), 'ospite');
  assert.match(res.headers.get('Content-Type'), /application\/json/);
  assert.deepEqual(await res.json(), { error: 'non abilitato' });
});

await ok('/api/admin: GET e POST bloccati per operatore non abilitato (senza DB)', async () => {
  const { onRequestGet, onRequestPost } = await import('./functions/api/admin/index.js');
  const env2 = { CHAT_PASSWORD: SECRET, ADMIN_PASSWORD: 'admin-pw', CRM_DB: null };
  const cookieOspite = cookieValue(await makeSiteCookie(SECRET, Date.now(), null, 'ospite'));
  const getOspite = await onRequestGet({ request: req('/api/admin?view=cruscotto', { headers: { Cookie: cookieOspite } }), env: env2 });
  assert.equal(getOspite.status, 403, 'GET admin concessa a ospite');
  assert.equal(getOspite.headers.get('X-Radar-Operatore'), 'ospite');
  const postOspite = await onRequestPost({
    request: req('/api/admin', { method: 'POST', headers: { Cookie: cookieOspite, 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'settings', patch: {} }) }),
    env: env2,
  });
  assert.equal(postOspite.status, 403, 'POST admin concessa a ospite');
  // Nessun cookie: 401 (il gate del sito normalmente non arriva qui, ma è fail-closed).
  assert.equal((await onRequestGet({ request: req('/api/admin'), env: env2 })).status, 401);
  // Proprietario passa il gate e arriva al controllo del binding (503 senza DB).
  const cookieProp = cookieValue(await makeSiteCookie(SECRET, Date.now(), null, 'proprietario'));
  assert.equal((await onRequestGet({ request: req('/api/admin?view=accesso', { headers: { Cookie: cookieProp, [ADMIN_HEADER]: 'admin-pw' } }), env: env2 })).status, 200);
  assert.equal((await onRequestGet({ request: req('/api/admin?view=cruscotto', { headers: { Cookie: cookieProp, [ADMIN_HEADER]: 'admin-pw' } }), env: env2 })).status, 503);
});

await ok('/api/admin?view=accesso: operatore, whitelist e secondo fattore', async () => {
  const { onRequestGet } = await import('./functions/api/admin/index.js');
  const env2 = { CHAT_PASSWORD: SECRET, ADMIN_PASSWORD: 'admin-pw', ADMIN_OPERATORI: 'proprietario,collaboratore', CRM_DB: null };
  const cookie = cookieValue(await makeSiteCookie(SECRET, Date.now(), null, 'collaboratore'));
  const res = await onRequestGet({ request: req('/api/admin?view=accesso', { headers: { Cookie: cookie, [ADMIN_HEADER]: 'admin-pw' } }), env: env2 });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.operatore, 'collaboratore');
  assert.deepEqual(body.ammessi, ['proprietario', 'collaboratore']);
  assert.equal(body.secondoFattore, true);
});

console.log(`\n${n} test passati.`);