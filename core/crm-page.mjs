// ---------------------------------------------------------------------------
// Pagine della valutazione agente: HTML generato dal Worker, nessun asset
// statico e nessuna dipendenza dal dataset radar. Servono solo qui perché la
// pagina vive fuori dal gate password e non deve poter importare app.js.
//
// Contenuto: pagina introduttiva (una GET non consuma l'invito), messaggi di
// errore (revocato/scaduto/già attivato) e la shell dell'app, che legge e
// scrive SOLO tramite /agent-api/* con il cookie di sessione dedicato.
// Nessun token finisce in link esterni: i collegamenti ai portali escono con
// rel="noopener noreferrer" e la pagina ha Referrer-Policy: no-referrer.
// ---------------------------------------------------------------------------

import { escHtml, itDateTime } from './crm.mjs';
// Catalogo dei motivi di scarto: la stessa fonte del sito e dello script di
// raccolta. Qui serve solo lato server per serializzare CATEGORIE dentro il
// <script> della pagina: la pagina agente non carica asset statici (le route
// esentate dal gate sono solo /v/* e /valutazione) e non può importare moduli.
import { CATEGORIE, MIN_TESTO_AFFINABILE } from './motivi-scarto.mjs';

const SHELL_CSS = `
  :root { color-scheme: dark;
    --bg:#0f1420; --panel:#1a2233; --panel2:#111827; --line:#2c3a55; --ink:#e8ecf4;
    --muted:#9fb0cc; --accent:#4a7dff; --ok:#22c55e; --no:#ef4444; --warn:#f59e0b; }
  * { box-sizing:border-box; -webkit-tap-highlight-color:transparent; }
  html,body { margin:0; }
  body { background:var(--bg); color:var(--ink); font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
    min-height:100vh; overscroll-behavior-y:contain; }
  .wrap { max-width:640px; margin:0 auto; padding:16px 14px 96px; }
  .eyebrow { font-size:12px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); }
  h1 { font-size:22px; margin:6px 0 4px; line-height:1.25; }
  h2 { font-size:17px; margin:0 0 8px; }
  p { margin:8px 0; }
  .muted { color:var(--muted); font-size:14px; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:16px; padding:16px; margin:14px 0; }
  .btn { display:flex; align-items:center; justify-content:center; gap:8px; width:100%;
    min-height:56px; padding:14px 16px; border:1px solid transparent; border-radius:14px;
    font-size:17px; font-weight:700; cursor:pointer; background:var(--panel2); color:var(--ink);
    text-decoration:none; font-family:inherit; }
  .btn:disabled { opacity:.45; cursor:not-allowed; }
  .btn-primary { background:var(--accent); color:#fff; border-color:var(--accent); }
  .btn-ok { background:var(--ok); color:#06210f; border-color:var(--ok); }
  .btn-no { background:var(--no); color:#2a0606; border-color:var(--no); }
  .btn-ghost { background:transparent; border-color:var(--line); color:var(--muted); font-weight:600; font-size:15px; min-height:44px; }
  .btn-ok.sel, .btn-no.sel { outline:3px solid var(--ink); outline-offset:2px; }
  .row { display:flex; gap:10px; }
  .row > * { flex:1; }
  .pill { display:inline-block; padding:3px 9px; border-radius:999px; font-size:12px; font-weight:700;
    background:var(--panel2); border:1px solid var(--line); color:var(--muted); }
  .bar { height:6px; border-radius:999px; background:var(--panel2); overflow:hidden; margin:12px 0 0; }
  .bar > i { display:block; height:100%; background:var(--accent); transition:width .25s ease; }
  .facts { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin:14px 0; }
  .facts div { background:var(--panel2); border:1px solid var(--line); border-radius:12px; padding:10px 12px; }
  .facts b { display:block; font-size:17px; }
  .facts span { font-size:12px; color:var(--muted); text-transform:uppercase; letter-spacing:.06em; }
  textarea { width:100%; min-height:88px; padding:12px; border-radius:12px; font:inherit; font-size:16px;
    background:var(--panel2); color:var(--ink); border:1px solid var(--line); resize:vertical; }
  textarea:focus { outline:2px solid var(--accent); border-color:transparent; }
  label.field { display:block; font-size:13px; color:var(--muted); margin:14px 0 6px; font-weight:600; }
  .status { display:flex; align-items:center; gap:8px; min-height:22px; margin-top:8px; font-size:13px; }
  .status.saving { color:var(--muted); }
  .status.saved { color:var(--ok); }
  .status.error { color:var(--warn); }
  .status button { background:transparent; border:1px solid var(--warn); color:var(--warn);
    border-radius:8px; padding:3px 10px; font:inherit; font-size:13px; cursor:pointer; }
  .nav { position:fixed; left:0; right:0; bottom:0; background:var(--panel); border-top:1px solid var(--line);
    padding:10px 14px calc(10px + env(safe-area-inset-bottom)); }
  .nav-inner { max-width:640px; margin:0 auto; display:flex; gap:10px; align-items:center; }
  .nav-inner .btn { min-height:48px; font-size:15px; }
  .dots { display:flex; flex-wrap:wrap; gap:6px; margin:14px 0 0; }
  .dot { width:26px; height:26px; border-radius:8px; border:1px solid var(--line); background:var(--panel2);
    color:var(--muted); font-size:11px; font-weight:700; display:grid; place-items:center; cursor:pointer; font-family:inherit; }
  .dot.cur { outline:2px solid var(--accent); outline-offset:1px; color:var(--ink); }
  .dot.accetta { background:var(--ok); color:#06210f; border-color:var(--ok); }
  .dot.scarta { background:var(--no); color:#2a0606; border-color:var(--no); }
  .src { margin-top:6px; }
  .src summary { cursor:pointer; color:var(--muted); font-size:14px; padding:6px 0; }
  .src a { display:block; padding:9px 0; color:var(--accent); font-size:15px; word-break:break-word; }
  .si { display:flex; justify-content:space-between; gap:10px; padding:10px 0; border-bottom:1px solid var(--line); }
  .si:last-child { border-bottom:0; }
  .si .t { font-size:15px; }
  .si .v { font-size:13px; color:var(--muted); white-space:nowrap; }
  .tag { font-size:12px; font-weight:700; padding:2px 8px; border-radius:999px; }
  .tag.accetta { background:var(--ok); color:#06210f; }
  .tag.scarta { background:var(--no); color:#2a0606; }
  .tag.manca { background:var(--panel2); color:var(--muted); border:1px solid var(--line); }
    .chips { display:flex; flex-wrap:wrap; gap:8px; }
    .chip { display:inline-flex; align-items:center; min-height:40px; padding:8px 12px; border-radius:999px;
      background:var(--panel2); border:1px solid var(--line); color:var(--muted);
      font:inherit; font-size:13px; font-weight:600; cursor:pointer; }
    .chip[aria-pressed="true"] { background:var(--no); border-color:var(--no); color:#2a0606; }
    .hint { font-size:13px; margin-top:8px; color:var(--muted); }
    .hint.ok { color:var(--ok); }
  .hidden { display:none !important; }
  .is-busy { cursor:progress; }
  .is-busy::before { content:''; display:inline-block; flex-shrink:0; width:.9em; height:.9em; margin-right:.4em;
    border:2px solid currentColor; border-right-color:transparent; border-radius:50%; vertical-align:-.1em;
    animation:button-progress .75s linear infinite; }
  @keyframes button-progress { to { transform:rotate(360deg); } }
  @media (prefers-reduced-motion:reduce) { .is-busy::before { animation:none; } }
  .err { color:var(--warn); font-size:14px; }
`;

function shell({ title, body, script = '' }) {
  return `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#0f1420">
<title>${escHtml(title)}</title>
<style>${SHELL_CSS}</style>
</head>
<body>
<div class="wrap" id="app">${body}</div>
${script ? `<script>
function backendAction(button, action) {
  if (!button) return Promise.resolve().then(action);
  if (button.getAttribute('aria-busy') === 'true') return Promise.resolve();
  var disabled = button.disabled;
  button.disabled = true; button.classList.add('is-busy'); button.setAttribute('aria-busy', 'true');
  return Promise.resolve().then(action).finally(function () {
    button.disabled = disabled; button.classList.remove('is-busy'); button.removeAttribute('aria-busy');
  });
}
${script}</script>` : ''}
</body>
</html>`;
}

// Pagina introduttiva: si può aprire quante volte si vuole, l'invito resta
// intatto finché l'agente non tocca "Inizia valutazione" (POST esplicito).
export function introPage({ count, expiresAt, title }) {
  const n = Number(count) || 0;
  const nome = String(title || '').trim();
  return shell({
    title: 'Valutazione immobili',
    body: `
      <div class="eyebrow">Valutazione immobili</div>
      <h1>${n === 1 ? '1 immobile da valutare' : `${n} immobili da valutare`}</h1>
      ${nome ? `<p class="muted">${escHtml(nome)}</p>` : ''}
      <div class="card">
        <p>Per ogni scheda scegli <b>Accetta</b> o <b>Scarta</b>: puoi lasciare una nota e tornare indietro quando vuoi, fino alla conclusione.</p>
        <p class="muted">Il link è personale, si attiva una sola volta e vale 24 ore. Scade il <b>${escHtml(itDateTime(expiresAt))}</b>.</p>
      </div>
      <button class="btn btn-primary" id="start" type="button">Inizia valutazione</button>
      <p class="err hidden" id="err" role="alert"></p>
      <p class="muted" style="margin-top:18px">Se hai ricevuto questo link per errore, chiudilo: non è successo nulla.</p>`,
    script: `
      (function () {
        var btn = document.getElementById('start');
        var err = document.getElementById('err');
        var token = (location.pathname.match(/^\\/v\\/([A-Za-z0-9_-]+)/) || [])[1] || '';
        function fail(msg) { err.textContent = msg; err.classList.remove('hidden'); }
        btn.addEventListener('click', function () {
          return backendAction(btn, function () {
          btn.disabled = true;
          btn.textContent = 'Attivazione…';
          return fetch('/agent-api/redeem', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: token })
          }).then(function (r) {
            return r.json().then(function (j) { return { status: r.status, body: j }; });
          }).then(function (res) {
                      // Il token è consumato: ricaricare /v/<token> darebbe 409. La
                      // sessione vive nel cookie, quindi si va direttamente all'app.
                      if (res.status === 200 && res.body && res.body.ok) { location.replace('/valutazione'); return; }
            var code = (res.body && res.body.reason) || '';
            btn.disabled = false;
            btn.textContent = 'Inizia valutazione';
            if (code === 'used') fail('Questo link è già stato attivato su un altro dispositivo. Chiedi a Fabrizio un nuovo invito.');
            else if (code === 'expired') fail('Il link è scaduto. Chiedi a Fabrizio un nuovo invito.');
            else if (code === 'revoked') fail('Questo accesso è stato revocato. Chiedi a Fabrizio un nuovo invito.');
            else fail('Non è stato possibile attivare il link. Riprova tra poco.');
          }).catch(function () {
            btn.disabled = false;
            btn.textContent = 'Inizia valutazione';
            fail('Connessione assente o lenta. Riprova.');
          });
          });
        });
      })();`,
  });
}

// Messaggio a tutta pagina (link non valido, scaduto, revocato, già attivato).
export function noticePage({ heading, text, detail = '' }) {
  return shell({
    title: heading,
    body: `
      <div class="eyebrow">Valutazione immobili</div>
      <h1>${escHtml(heading)}</h1>
      <div class="card"><p>${escHtml(text)}</p>${detail ? `<p class="muted">${escHtml(detail)}</p>` : ''}</div>`,
  });
}

// Shell dell'app: nessun dato dentro l'HTML, tutto arriva da /agent-api/state.
export function appPage({ title }) {
  return shell({
    title: 'Valutazione immobili',
    body: `
      <div class="row" style="align-items:center;justify-content:space-between;gap:8px">
        <div>
          <div class="eyebrow" id="hdr-eyebrow">Valutazione</div>
          <h1 id="hdr-title" style="font-size:19px">${escHtml(title || 'Valutazione immobili')}</h1>
        </div>
        <span class="pill" id="hdr-progress">…</span>
      </div>
      <div id="screen"></div>
      <div class="nav hidden" id="nav">
        <div class="nav-inner">
          <button class="btn btn-ghost" id="prev" type="button" style="flex:0 0 96px">← Indietro</button>
          <button class="btn btn-ghost" id="next" type="button" style="flex:0 0 96px">Avanti →</button>
          <button class="btn btn-primary" id="sum" type="button">Riepilogo</button>
        </div>
      </div>`,
    script: agentScript(),
  });
}

// ---------------------------------------------------------------------------
// Logica client. Regole: una scheda alla volta, autosave per scheda con stati
// visivi, testo digitato mai perso, "Riprova" con la STESSA revisione (un
// retry vecchio non sovrascrive una nota più recente). La scheda corrente
// sopravvive a reload e al ritorno dal portale (sessionStorage per richiesta).
// ---------------------------------------------------------------------------
function agentScript() {
  // Serializzazione server-side del catalogo: la pagina agente non ha route
  // statiche (il gate esenta solo /v/* e /valutazione) e non può importare il
  // modulo. Il `<` è escapato per non poter chiudere il tag <script>.
  const MOTIVI = JSON.stringify(CATEGORIE.map((c) => ({ id: c.id, label: c.label, aiuta: !!c.aiuta, hint: c.hint })))
    .replace(/</g, '\\u003c');
  return `
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
  var eur = function (n) { return (n == null || n === '') ? '—' : Number(n).toLocaleString('it-IT') + ' €'; };
  var num = function (n) { return (n == null || n === '') ? '—' : Number(n).toLocaleString('it-IT'); };

  // Catalogo dei motivi di scarto, serializzato dal server (core/motivi-scarto.mjs).
  var MOTIVI = ${MOTIVI};
  var MIN_TESTO = ${MIN_TESTO_AFFINABILE};
  var PLACE_NOTA = 'Es. bagno da rifare, strada rumorosa, quartiere buono…';
  var PLACE_SCARTA = 'Perché lo scarti? Es. il comune dichiarato è sbagliato, in realtà è a Vicenza…';

  // Copia client MINIMALE di motivoAffinabile() del modulo ESM. Duplicata di
  // proposito: serve nel browser, dove la pagina non può caricare né moduli né
  // /motivi-scarto-core.js (nessuna route nuova esente dal gate password), e il
  // corpo deve restare identico alla regola: testo sufficiente + una categoria
  // che aiuta. La fonte di verità resta core/motivi-scarto.mjs e il server
  // rivalida le categorie al salvataggio.
  function catInfo(id) {
    for (var i = 0; i < MOTIVI.length; i++) if (MOTIVI[i].id === id) return MOTIVI[i];
    return null;
  }
  function motivoAffinabile(categorie, testo) {
    var utile = 0;
    for (var i = 0; i < (categorie || []).length; i++) {
      var c = catInfo(categorie[i]);
      if (c && c.aiuta) utile++;
    }
    return utile > 0 && String(testo || '').trim().length >= MIN_TESTO;
  }

  var S = { state: null, index: 0, pending: {}, saved: {}, busy: {}, inflight: {}, errors: {}, summary: false };

  function key(id) { return 'radar-agent-' + id; }
  function current() { return S.state.items[S.index] || null; }
  function answerOf(id) { return S.saved[id] || { esito: null, note: '', tags: [], rev: 0 }; }
  function sameTags(a, b) {
    var x = (a || []).slice().sort().join('\\u0000');
    var y = (b || []).slice().sort().join('\\u0000');
    return x === y;
  }
  function pendingOf(id) {
    if (!S.pending[id]) {
      var a = answerOf(id);
      S.pending[id] = { esito: a.esito, note: a.note || '', tags: (a.tags || []).slice(), rev: 0 };
    }
    return S.pending[id];
  }
  function isDirty(id) {
    var p = S.pending[id]; if (!p) return false;
    var a = answerOf(id);
    return (p.esito || null) !== (a.esito || null) || String(p.note || '') !== String(a.note || '')
      || !sameTags(p.tags, a.tags);
  }

  // ---------------------------------------------------------------- accesso
  function dead(msg) {
    $('#screen').innerHTML = '<div class="card"><p>' + esc(msg) + '</p>' +
      '<p class="muted">Chiedi a Fabrizio un nuovo link: le valutazioni già inviate restano salvate.</p></div>';
    $('#nav').classList.add('hidden');
  }

  function load() {
    return fetch('/agent-api/state', { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
      .then(function (r) { return r.json().then(function (j) { return { status: r.status, body: j }; }); })
      .then(function (res) {
        if (res.status !== 200) {
          var why = (res.body && res.body.reason) || '';
          dead(why === 'expired' ? 'Questo link è scaduto.'
            : why === 'revoked' ? 'Questo accesso è stato revocato.'
            : why === 'closed' ? 'La valutazione è già stata conclusa.'
            : 'Accesso non disponibile da questo browser.');
          return false;
        }
        var st = res.body;
        if (st.reason) {
          dead(st.reason === 'expired' ? 'Questo link è scaduto.'
            : st.reason === 'revoked' ? 'Questo accesso è stato revocato.'
            : 'Accesso non disponibile da questo browser.');
          return false;
        }
        S.state = st;
        for (var i = 0; i < st.items.length; i++) {
                  S.saved[st.items[i].id] = {
                    esito: st.items[i].esito,
                    note: st.items[i].note || '',
                    tags: Array.isArray(st.items[i].tags) ? st.items[i].tags : [],
                    rev: st.items[i].rev || 0
                  };
        }
        var stored = 0;
        try { stored = Number(sessionStorage.getItem(key(st.requestId)) || 0); } catch (e) {}
        S.index = Math.min(Math.max(0, stored || 0), Math.max(0, st.items.length - 1));
        if (st.closedAt) S.summary = true;
        return true;
      });
  }

  // ---------------------------------------------------------------- salvataggio
  function markStatus(id) {
    var el = document.getElementById('status');
    if (!el || !current() || current().id !== id) return;
    if (S.busy[id]) { el.className = 'status saving'; el.innerHTML = '<span class="is-busy" role="status" aria-busy="true">Salvataggio…</span>'; return; }
    if (S.errors[id]) {
      el.className = 'status error';
      el.innerHTML = '⚠ ' + esc(S.errors[id]) + ' <button type="button" id="retry">Riprova</button>';
      var b = document.getElementById('retry');
      if (b) b.addEventListener('click', function () { return backendAction(b, function () { return save(id, true); }); });
      return;
    }
    if (!isDirty(id)) { el.className = 'status saved'; el.innerHTML = '✓ Salvato'; return; }
    el.className = 'status saving'; el.innerHTML = 'Modifiche non ancora salvate…';
  }

  var timers = {};
  function schedule(id, button) {
    clearTimeout(timers[id]);
    timers[id] = setTimeout(function () { backendAction(button, function () { return save(id, false); }); }, 450);
  }

  // flush: true = "Riprova" o uscita dalla scheda. Riusa la rev del tentativo
  // fallito, così il server può rifiutarla se nel frattempo è arrivata una
  // modifica più recente (last-write-wins, nessun ritorno al passato).
  function save(id, retry) {
    if (S.busy[id]) return S.inflight[id].then(function () { return save(id, retry); });
    var p = S.pending[id];
    if (!p) return Promise.resolve();
    if (!retry && !isDirty(id)) { markStatus(id); return Promise.resolve(); }
    if (!p.rev) p.rev = Math.max(Date.now(), (answerOf(id).rev || 0) + 1);
    var payload = { itemId: id, esito: p.esito || null, note: p.note == null ? '' : p.note,
      tags: Array.isArray(p.tags) ? p.tags : [], rev: p.rev };
    S.busy[id] = true; delete S.errors[id];
    markStatus(id);
    S.inflight[id] = fetch('/agent-api/answer', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (r) {
      return r.json().then(function (j) { return { status: r.status, body: j }; });
    }).then(function (res) {
      S.busy[id] = false;
      if (res.status === 200) {
        var it = res.body.item || payload;
                S.saved[id] = {
                  esito: it.esito,
                  note: it.note || '',
                  tags: Array.isArray(it.tags) ? it.tags : [],
                  rev: (it.rev != null ? it.rev : payload.rev)
                };
        // Una risposta conferma soltanto lo snapshot inviato. Le modifiche
        // digitate durante l'attesa restano pendenti e avranno una nuova rev.
        if (S.pending[id] && S.pending[id].rev === payload.rev) {
          S.pending[id] = { esito: S.saved[id].esito, note: S.saved[id].note, tags: S.saved[id].tags.slice(), rev: 0 };
        } else if (isDirty(id)) {
          schedule(id);
        }
        if (res.body.tally) S.state.tally = res.body.tally;
        paintHeader(); paintDots();
      } else if (res.status === 401 || res.status === 403) {
        dead(res.body && res.body.reason === 'closed'
          ? 'La valutazione è già stata conclusa: le modifiche sono bloccate.' : 'Accesso non disponibile: link scaduto o revocato.');
        return;
      } else {
        S.errors[id] = 'Salvataggio non riuscito: il testo è ancora qui, riprova.';
      }
      markStatus(id);
    }).catch(function () {
      S.busy[id] = false;
      S.errors[id] = 'Connessione assente o lenta: il testo è ancora qui, riprova.';
      markStatus(id);
    });
    return S.inflight[id];
  }

  function flushAll() {
    var out = [];
    Object.keys(S.pending).forEach(function (id) { if (isDirty(id)) out.push(save(id, false)); });
    return Promise.all(out);
  }

  // ---------------------------------------------------------------- disegno
  function paintHeader() {
    var t = S.state.tally || { accetta: 0, scarta: 0, mancanti: 0 };
    var done = S.state.items.length - t.mancanti;
    $('#hdr-progress').textContent = done + '/' + S.state.items.length;
  }

  function dotsHtml() {
    return S.state.items.map(function (it, i) {
      var a = answerOf(it.id);
      var cls = 'dot' + (i === S.index && !S.summary ? ' cur' : '') + (a.esito ? ' ' + a.esito : '');
      return '<button type="button" class="' + cls + '" data-goto="' + i + '" aria-label="Immobile ' + (i + 1) + '">' + (i + 1) + '</button>';
    }).join('');
  }
  function paintDots() {
    var d = document.getElementById('dots');
    if (d) d.innerHTML = dotsHtml();
    $('.nav').classList.toggle('hidden', !S.state.items.length);
  }

  function sourcesHtml(it) {
    var list = Array.isArray(it.sources) ? it.sources.filter(function (s) { return /^https?:/i.test(s.url || ''); }) : [];
    if (!list.length) return '';
    var rest = list.filter(function (s) { return s.url !== it.url; });
    if (!rest.length) return '';
    return '<details class="src"><summary>Altre fonti (' + rest.length + ')</summary>' +
      rest.map(function (s) {
        return '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' +
          esc(s.portale || 'portale') + (s.prezzo ? ' · ' + eur(s.prezzo) : '') + (s.agenzia ? ' · ' + esc(s.agenzia) : '') + '</a>';
      }).join('') + '</details>';
  }

  // Chip multi-select delle categorie: visibili solo sugli scarti.
  function tagsHtml(p) {
    var sel = Array.isArray(p.tags) ? p.tags : [];
    return MOTIVI.map(function (c) {
      var on = sel.indexOf(c.id) !== -1;
      return '<button type="button" class="chip" data-tag="' + esc(c.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '"'
        + ' title="' + esc(c.hint || '') + '">' + esc(c.label) + '</button>';
    }).join('');
  }

  // Avviso sotto la textarea: solo per gli scarti. Spiega all'agente se il
  // motivo scritto basta ad affinare il filtro, o perché non basta.
  function hintHtml(p) {
    if (p.esito !== 'scarta') return '';
    var categorie = Array.isArray(p.tags) ? p.tags : [];
    if (motivoAffinabile(categorie, p.note)) {
      return '<p class="hint ok" id="note-hint">✓ Questo motivo aiuta Fabrizio ad affinare il filtro</p>';
    }
    var utile = false;
    for (var i = 0; i < categorie.length; i++) { var c = catInfo(categorie[i]); if (c && c.aiuta) utile = true; }
    var msg;
    var testo = String(p.note || '').trim();
    if (!utile && testo.length < MIN_TESTO) {
      msg = 'Per contare nel filtro serve almeno una categoria utile (non "Prezzo non conveniente") e un testo di almeno '
        + MIN_TESTO + ' caratteri.';
    } else if (!utile) {
      msg = 'La sola convenienza (prezzo) non aiuta ad affinare il filtro: aggiungi una categoria sul perché.';
    } else {
      msg = 'Testo troppo corto: aggiungi qualche parola (almeno ' + MIN_TESTO + ' caratteri).';
    }
    return '<p class="hint" id="note-hint">' + esc(msg) + '</p>';
  }

  function paintCard() {
    var it = current();
    if (!it) { paintSummary(); return; }
    var p = pendingOf(it.id);
    var n = S.state.items.length;
    var html = ''
      + '<div class="card">'
      + '<div class="eyebrow">Immobile ' + (S.index + 1) + ' di ' + n + '</div>'
      + '<h2 style="margin-top:6px">' + esc(it.title || 'Annuncio') + '</h2>'
      + (it.zone ? '<p class="muted" style="margin-top:2px">' + esc(it.zone) + '</p>' : '')
      + '<div class="bar"><i style="width:' + Math.round(((S.index + 1) / n) * 100) + '%"></i></div>'
      + '<div class="facts">'
      + '<div><span>Prezzo</span><b>' + eur(it.price) + '</b></div>'
      + '<div><span>Superficie</span><b>' + (it.sqm != null ? num(it.sqm) + ' m²' : '—') + '</b></div>'
      + '<div><span>Camere</span><b>' + (it.rooms != null ? num(it.rooms) : '—') + '</b></div>'
      + '<div><span>Zona</span><b style="font-size:15px">' + esc(it.zone || '—') + '</b></div>'
      + '</div>'
      + '<a class="btn btn-primary" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer" id="open-orig">🔗 Apri annuncio originale</a>'
      + sourcesHtml(it)
      + '</div>'
      + '<div class="card">'
      + '<div class="row">'
      + '<button class="btn btn-ok' + (p.esito === 'accetta' ? ' sel' : '') + '" id="btn-accetta" type="button">✓ Accetta</button>'
      + '<button class="btn btn-no' + (p.esito === 'scarta' ? ' sel' : '') + '" id="btn-scarta" type="button">✕ Scarta</button>'
      + '</div>'
      + '<label class="field" for="note">Note per Fabrizio (facoltative)</label>'
            + '<div class="chips' + (p.esito === 'scarta' ? '' : ' hidden') + '" id="tags" role="group" aria-label="Motivo dello scarto">'
            + tagsHtml(p) + '</div>'
            + '<textarea id="note" maxlength="2000" placeholder="' + esc(p.esito === 'scarta' ? PLACE_SCARTA : PLACE_NOTA) + '">' + esc(p.note || '') + '</textarea>'
            + hintHtml(p)
      + '<div class="status" id="status"></div>'
      + '</div>'
      + '<div class="dots" id="dots">' + dotsHtml() + '</div>';

    $('#screen').innerHTML = html;
    $('#screen').classList.remove('hidden');
    paintHeader();

    var note = $('#note');
    note.addEventListener('input', function () {
      var q = pendingOf(it.id);
      q.note = note.value; q.rev = 0;   // nuova modifica = nuova revisione
          refreshHint();
          schedule(it.id);
        });
        // I chip sono multi-select e si salvano con lo stesso autosave della nota.
        var chips = $('#tags');
        if (chips) chips.addEventListener('click', function (ev) {
          var b = ev.target.closest('[data-tag]');
          if (!b) return;
          var q = pendingOf(it.id);
          var id = b.getAttribute('data-tag');
          var at = q.tags.indexOf(id);
          if (at === -1) q.tags.push(id); else q.tags.splice(at, 1);
          b.setAttribute('aria-pressed', at === -1 ? 'true' : 'false');
          q.rev = 0;
          refreshHint();
      schedule(it.id, b);
    });
        // Avviso contestuale e placeholder seguono esito e testo senza ridisegnare
        // la scheda (ridisegnarla farebbe perdere il cursore nella textarea).
        function refreshHint() {
          var q = pendingOf(it.id);
          var old = document.getElementById('note-hint');
          var html = hintHtml(q);
          if (!html) { if (old) old.remove(); return; }
          if (old) old.outerHTML = html;
          else note.insertAdjacentHTML('afterend', html);
        }
    function choose(v) {
      var q = pendingOf(it.id);
      q.esito = (q.esito === v) ? null : v;   // ritoccare lo stesso pulsante annulla
      q.rev = 0;
      $('#btn-accetta').classList.toggle('sel', q.esito === 'accetta');
      $('#btn-scarta').classList.toggle('sel', q.esito === 'scarta');
          var box = $('#tags');
          if (box) box.classList.toggle('hidden', q.esito !== 'scarta');
          note.placeholder = q.esito === 'scarta' ? PLACE_SCARTA : PLACE_NOTA;
          refreshHint();
      // La scelta si salva subito, senza aspettare il blur: se l'agente apre
      // l'originale in un'altra scheda, la risposta è già sul server.
      return save(it.id, false);
    }
    $('#btn-accetta').addEventListener('click', function (ev) { return backendAction(ev.currentTarget, function () { return choose('accetta'); }); });
    $('#btn-scarta').addEventListener('click', function (ev) { return backendAction(ev.currentTarget, function () { return choose('scarta'); }); });
    // Ritorno dal portale: si conserva il testo e si tenta il salvataggio.
    document.getElementById('open-orig').addEventListener('click', function (ev) { backendAction(ev.currentTarget, function () { return save(it.id, false); }); });
    $('#dots').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-goto]');
      if (!b) return;
      var target = Number(b.getAttribute('data-goto'));
      if (target === S.index) return;
      backendAction(b, function () { return save(it.id, false); }).then(function () {
        if (S.errors[it.id]) return;
        S.index = target; S.summary = false; persist(); paintCard(); window.scrollTo(0, 0);
      });
    });
    $('#nav').classList.remove('hidden');
    $('#prev').disabled = S.index === 0;
    $('#next').disabled = S.index >= S.state.items.length - 1;
    markStatus(it.id);
  }

  function summaryNoteHtml(it, a) {
      if (a.esito === 'scarta' && Array.isArray(a.tags) && a.tags.length) {
        var etichette = [];
        for (var i = 0; i < a.tags.length; i++) {
          var c = catInfo(a.tags[i]);
          if (c) etichette.push(String(c.label).toLowerCase());
        }
        if (etichette.length) {
          return '📝 ' + esc(etichette.join(' · ')) + (a.note ? ' — ' + esc(a.note) : '');
        }
      }
      if (a.note) return '📝 ' + esc(a.note);
      return esc(it.zone || '');
    }

    function paintSummary() {
    var t = S.state.tally || { accetta: 0, scarta: 0, mancanti: 0 };
    var items = S.state.items;
    var rows = items.map(function (it, i) {
      var a = answerOf(it.id);
      var tag = a.esito === 'accetta' ? '<span class="tag accetta">Accetta</span>'
        : a.esito === 'scarta' ? '<span class="tag scarta">Scarta</span>'
        : '<span class="tag manca">da valutare</span>';
      return '<div class="si" data-card="' + i + '"><div><div class="t">' + esc(it.title || 'Annuncio') + '</div>'
          + '<div class="v" style="white-space:normal">' + summaryNoteHtml(it, a) + '</div></div>'
        + '<div class="v">' + tag + '</div></div>';
    }).join('');
    var missing = items.filter(function (it) { return !answerOf(it.id).esito; }).length;
    var closed = Boolean(S.state.closedAt);
    $('#screen').innerHTML = '<div class="card">'
      + '<div class="eyebrow">Riepilogo</div>'
      + '<h2 style="margin-top:6px">' + t.accetta + ' accettati · ' + t.scarta + ' scartati · ' + missing + ' da valutare</h2>'
      + '<p class="muted">' + (closed ? 'Valutazione conclusa: le risposte non sono più modificabili.'
        : (missing ? 'Tocca una riga per completare gli immobili mancanti.' : 'Tutto valutato: puoi ancora correggere, poi concludi.')) + '</p>'
      + '</div>'
      + '<div class="card">' + rows + '</div>'
      + (closed ? '' : '<button class="btn btn-primary" id="close" type="button"' + (missing ? ' disabled' : '') + '>Concludi valutazione</button>'
        + '<p class="muted" style="margin-top:10px">Dopo la conferma le modifiche vengono bloccate.</p>')
      + '<div class="status" id="status"></div>';
    $('#nav').classList.remove('hidden');
    $('#prev').disabled = true; $('#next').disabled = true;
    paintHeader();
    $('#screen').querySelectorAll('[data-card]').forEach(function (el) {
      el.addEventListener('click', function () {
        S.index = Number(el.getAttribute('data-card')); S.summary = false; persist(); paintCard(); window.scrollTo(0, 0);
      });
    });
    var close = $('#close');
    if (close) close.addEventListener('click', function () {
      return backendAction(close, function () {
      close.disabled = true; close.textContent = 'Chiusura…';
      return fetch('/agent-api/close', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' })
        .then(function (r) { return r.json().then(function (j) { return { status: r.status, body: j }; }); })
        .then(function (res) {
          if (res.status === 200 && res.body.ok) {
            S.state.closedAt = Date.now(); S.summary = true; paintSummary(); return;
          }
          close.disabled = false; close.textContent = 'Concludi valutazione';
          var st = document.getElementById('status');
          st.className = 'status error';
          st.textContent = res.body && res.body.reason === 'missing'
            ? 'Mancano ancora degli immobili da valutare.' : 'Conclusione non riuscita: riprova.';
          if (res.body && res.body.tally) { S.state.tally = res.body.tally; paintSummary(); }
        }).catch(function () {
          close.disabled = false; close.textContent = 'Concludi valutazione';
          var st = document.getElementById('status');
          st.className = 'status error'; st.textContent = 'Connessione assente: riprova.';
        });
      });
    });
  }

  function persist() {
    try { sessionStorage.setItem(key(S.state.requestId), String(S.index)); } catch (e) {}
  }

  function paint() {
    if (S.summary) paintSummary(); else paintCard();
  }

  // Navigazione: salva la scheda corrente prima di cambiare (nessun testo perso).
  $('#prev').addEventListener('click', function (ev) {
    var it = current(); if (!it || S.index === 0) return;
    backendAction(ev.currentTarget, function () { return save(it.id, false); }).then(function () {
      if (S.errors[it.id]) return;
      S.index--; S.summary = false; persist(); paintCard(); window.scrollTo(0, 0);
    });
  });
  $('#next').addEventListener('click', function (ev) {
    var it = current();
    if (!it) return;
    backendAction(ev.currentTarget, function () { return save(it.id, false); }).then(function () {
    if (S.errors[it.id]) return;
    if (S.index < S.state.items.length - 1) { S.index++; S.summary = false; persist(); paintCard(); window.scrollTo(0, 0); }
    else { S.summary = true; paintSummary(); window.scrollTo(0, 0); }
    });
  });
  $('#sum').addEventListener('click', function (ev) {
    var it = current();
    backendAction(ev.currentTarget, function () { return it ? save(it.id, false) : Promise.resolve(); }).then(function () {
      if (it && S.errors[it.id]) return;
      S.summary = true; paintSummary(); window.scrollTo(0, 0);
    });
  });
  // Uscita dalla pagina (portale, cambio app): le modifiche pendenti partono subito.
  window.addEventListener('pagehide', function () { flushAll(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) flushAll(); });

  load().then(function (ok) {
    if (!ok) return;
    paint();
  }).catch(function () {
    $('#screen').innerHTML = '<div class="card"><p>Connessione assente o lenta.</p>' +
      '<button class="btn btn-primary" id="agent-reload" type="button">Riprova</button></div>';
    var reload = document.getElementById('agent-reload');
    reload.addEventListener('click', function () {
      reload.disabled = true; reload.classList.add('is-busy'); reload.setAttribute('aria-busy', 'true');
      location.reload();
    });
  });
})();`;
}
