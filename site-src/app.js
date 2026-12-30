/* Radar Immobiliare — UI statica multi-portale (vanilla JS, nessun server). */
(function () {
  'use strict';
  const D = window.RADAR_DATA;
  const $ = (s) => document.querySelector(s);
  function hideBootLoader() {
    const el = document.getElementById('boot-loader');
    if (el) el.remove();
  }
  // Indicatore globale di caricamento backend: mostra un HUD con spinner quando
  // ci sono richieste al server in corso (mai su file://). Delay anti-flicker
  // in apertura, durata minima visibile e ritardo in chiusura.
  const backendHud = (() => {
    let pending = 0;
    let visible = false;
    let showTimer = 0;
    let hideTimer = 0;
    let shownAt = 0;
    let el = null;
    const SHOW_DELAY = 140;
    const MIN_VISIBLE = 320;
    const HIDE_DELAY = 180;
    function ensure() {
      if (el) return el;
      if (!document.body) return null;
      el = document.createElement('div');
      el.id = 'backend-hud';
      el.className = 'backend-hud hidden';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML = '<span class="backend-hud-spin" aria-hidden="true"></span><span class="backend-hud-txt">Caricamento…</span>';
      document.body.appendChild(el);
      return el;
    }
    function paint(on) {
      const node = ensure();
      if (!node) return;
      visible = on;
      node.classList.toggle('hidden', !on);
      node.setAttribute('aria-hidden', String(!on));
      if (on) shownAt = Date.now();
    }
    function finishHide() {
      hideTimer = 0;
      if (pending > 0) { if (!visible) scheduleShow(); return; }
      if (visible) paint(false);
    }
    function scheduleShow() {
      if (visible || showTimer) return;
      showTimer = setTimeout(() => {
        showTimer = 0;
        if (pending > 0) paint(true);
      }, SHOW_DELAY);
    }
    function scheduleHide() {
      if (showTimer) { clearTimeout(showTimer); showTimer = 0; }
      if (!visible || hideTimer) return;
      const spent = Date.now() - shownAt;
      hideTimer = setTimeout(finishHide, Math.max(HIDE_DELAY, MIN_VISIBLE - spent));
    }
    return {
      begin() {
        if (location.protocol === 'file:') return;
        pending += 1;
        if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
        if (!visible) scheduleShow();
      },
      end() {
        if (pending <= 0) return;
        pending -= 1;
        if (pending === 0) scheduleHide();
      },
      pendingCount() { return pending; },
    };
  })();
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ALLOWED = ['bologna', 'pianoro', 'san lazzaro di savena'];
  const eur = (n) => (n == null || n === '' || isNaN(n)) ? '' : Number(n).toLocaleString('it-IT') + ' €';
  const num = (n, d = 0) => (n == null || n === '' || isNaN(n)) ? '' : Number(n).toLocaleString('it-IT', { maximumFractionDigits: d, minimumFractionDigits: d });
  const shortId = (id) => { const s = String(id); return s.length > 16 ? s.slice(0, 14) + '…' : s; };
  const pmq = (a) => {
    if (typeof a.prezzoMq === 'number') return a.prezzoMq;
    const m = String(a.prezzoMq || '').replace(/\./g, '').match(/(\d+)/);
    return m ? Number(m[1]) : null;
  };
  const badge = (txt, cls) => `<span class="badge ${esc(cls || txt)}">${esc(txt)}</span>`;
  // Cache per annuncio: le stesse verifiche (regex sul testo, comune, affitto)
  // ricorrono in sidebar, contatori, filtri e righe di ogni render. Gli annunci
  // sono snapshot immutabili del build, quindi il risultato si può memorizzare.
  const memoize = (fn) => {
    const cache = new WeakMap();
    return (a) => {
      if (!a || typeof a !== 'object') return fn(a);
      let v = cache.get(a);
      if (v === undefined) { v = fn(a); cache.set(a, v); }
      return v;
    };
  };
  // Gli annunci confermati non disponibili escono dalle liste operative;
  // restano nel corpus e nella pipeline per conservare note e contatti.
  const linkMorto = memoize((a) => a.verificaOrigine?.esito === 'morto');
  const nonDisponibile = (a) => linkMorto(a) || a.alternativaDaVerificare === true;
  const mortoBadge = (a) => linkMorto(a)
    ? `<span class="badge giallo" title="Link non più attivo (verificato il ${esc(String(a.verificaOrigine.verificatoIl || '').slice(0, 10))}): l'annuncio può essere riattivato — contattare il privato/l'agenzia d'origine">⚠ link</span> `
    : '';
  const subzona = (z) => String(z || '').split('/').pop().trim();
  const inTarget = memoize((a) => ALLOWED.includes(String(a.comune || '').trim().toLowerCase()));
  // Regola utente 22/11: niente ottimo/ristrutturato/nuovo nelle liste (nessun
  // margine per un flip). Stato vuoto resta visibile: in valutazione (D2).
  // Allineato a detectStatoFlipInutile (core/filters.mjs): anche il TESTO conta,
  // non solo il campo stato ("di recente ristrutturazione" con stato "Buono").
  const statoFlipInutile = memoize((a) => {
    const s = String(a.stato || '').trim().toLowerCase();
    if (s) {
      if (/demolire|ristrutturare|pessimo|cattivo|da sistemare|renovat|restaur|fixer/.test(s)) return false;
      if (/^nuovo|in costruzione|\bnew\b|ottimo|ristrutturat[oa]|pari al nuovo|perfetto|excelente|chiavi in mano|recentemente ristruttur|appena ristruttur|completamente ristruttur|totalmente ristruttur|già ristruttur/i.test(s)) return true;
    }
    const t = `${a.titolo || ''} ${a.descrizione || ''}`;
    return /\b(?:completamente|totalmente|appena|recentemente|gi[àa])\s+ristrutturat[oa]\b|\bristrutturat[oa]\s+(?:a\s+nuovo|nel\s+(?:corso\s+del\s+)?(?:19|20)\d{2})\b|\b(?:di\s+)?recente\s+ristrutturazione\b|\bristrutturazione\s+(?:completata|ultimata|eseguita)\b|\b(?:attualmente\s+)?oggetto\s+di\s+ristrutturazione\b|\bverr[àa]\s+consegnato\s+(?:completamente\s+)?(?:rinnovat[oa]|ristrutturat[oa]|a\s+nuovo)\b|(?<!\bda\s)(?<!\bparzialmente\s)\bristrutturat[oa]\b/i.test(t);
  });
  // Affitti (canone, non prezzo di vendita): fuori dalle liste operative,
  // visibili solo nella sezione Lead privati. Stesso segnale del build
  // (motivazione da detectAffitto in core/filters.mjs).
  const isAffitto = memoize((a) => /affitto, non vendita/i.test(`${a.motivazione || ''} ${a.motivazioneSma || ''}`));
  const median = (arr) => {
    const v = arr.filter((x) => x != null && !isNaN(x)).sort((a, b) => a - b);
    if (!v.length) return null;
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  };
  const portalName = (id) => (D.portals.find((p) => p.id === id)?.name) || id;

  if (!D) {
    hideBootLoader();
    $('#table-wrap').innerHTML = '<p>Dati mancanti: esegui <code>node build-site.mjs</code>.</p>';
    return;
  }

  const state = { portal: 'global', view: 'dashboard', profile: '', sortKey: null, sortDir: 1, expanded: null, chatFilter: null, chatRank: null, extra: '', mostraScarti: false, selected: new Set() };

  // Cache di derivazione: un render chiama rows() decine di volte (contatori
  // sidebar, righe, KPI, selezioni). Le liste operative si calcolano una volta
  // sola e restano valide finché non cambiano registri/fronte/vista/toggle.
  const dcache = new Map();
  const memoDer = (key, fn) => {
    if (dcache.has(key)) return dcache.get(key);
    const v = fn();
    dcache.set(key, v);
    return v;
  };
  // Flag per annuncio (scarto/visitato/preferito/accettato) e voce risolta:
  // entro un render lo stesso annuncio viene interrogato decine di volte
  // (liste, contatori, filtri, righe). La cache cade a ogni mutazione.
  let flagsCache = new WeakMap();
  const flagsAd = (a) => {
    let f = flagsCache.get(a);
    if (!f) { f = { scarto: undefined, visitato: undefined, preferito: undefined, accettato: undefined, voceScarto: undefined, voceVisitato: undefined, voceAccettato: undefined, vocePipeline: undefined, vocePreferito: undefined, chiavi: undefined }; flagsCache.set(a, f); }
    return f;
  };
  const invalidaDerivazioni = () => { dcache.clear(); flagsCache = new WeakMap(); };
  // Chiavi identitarie dell'annuncio: stabili per oggetto, ma chiaviAd()
  // ricostruisce l'array ogni volta (dedup + fonti). Cache per-oggetto.
  const chiaviDi = (a) => {
    if (!a || typeof a !== 'object') return SC.chiaviAd(a);
    const f = flagsAd(a);
    if (f.chiavi === undefined) f.chiavi = SC.chiaviAd(a);
    return f.chiavi;
  };
  const derivKey = (nome) => `${nome}\u0001${state.portal}\u0001${state.profile}\u0001${state.view}\u0001${state.mostraScarti ? 1 : 0}`;

  // ------------------------------------------------------------- scarti manuali
  // Pulsante 🗑 per nascondere annunci già valutati (es. posizione reale fuori
  // radar nonostante il comune dichiarato). Registro su D1 via /api/marks (D33):
  // un'azione fatta dal PC vale anche dal telefono. localStorage è solo cache
  // offline (radar-cache-*) e per le preferenze UI. Chiavi portale:id + URL
  // come sempre, logica condivisa con core/scarti.mjs via scarti-core.js.
    const SC = window.RADAR_SCARTI;
  const RM = window.RADAR_MOTIVI;
  // Verifica duplicati (core/dup-core.js, gemello UMD di core/dedup.mjs).
  // Assente => la funzione si spegne da sola: il sito resta usabile anche se
  // il file non è stato copiato dal build.
  const DUP = window.RADAR_DUP;
  // Codici stabili dei motivi (gemello UMD di core/reason-codes.mjs) e
  // profili di selezione pubblicati nel payload (D65). Assenti => il sito
  // resta usabile con i soli profili storici BIG/SMA/MIC.
  const RC = window.RADAR_REASON_CODES;
  const PF = D.profiles || null;
  // ---- profili di selezione (D65) ----
  // Ogni profilo espone il suo pool, esito e motivazione. `state.profile`
  // = id del profilo dell'area corrente ('' = viste storiche GLOBAL).
  // Ultimo stato letto da /api/profiles (solo hash per profilo, per il badge).
  const PROFS = { apiHash: {}, list: null, source: '', loaded: false, busy: false };
  const profIds = () => (Array.isArray(PF?.active) ? PF.active : []);
  const profItem = (id = state.profile) => (PF && id ? (PF.items?.[id] || null) : null);
  const activeProfiles = () => profIds().map(profItem).filter(Boolean);
  const profPortal = (id = state.profile) => profItem(id)?.kind === 'colli' ? 'colli' : 'global';
  const profColliResult = (id) => D.colliByProfile?.[id] || (profItem(id)?.published ? D.colli : null);
  const allColliAds = () => D.colliByProfile
    ? [...new Map(Object.values(D.colliByProfile).flatMap((r) => r.ads || []).map((a) => [`${a.portale}:${a.id}`, a])).values()]
    : (D.colli?.ads || []);
  const allProfileAds = () => [...(D.global?.ads || []), ...allColliAds()];
  const profName = (id) => (PF?.items?.[id]?.name || id || '');
  // Indice annuncio → posizione nel pool del profilo (una mappa per pool): la
  // coppia esito sta in `items[id].ads.esiti[i]`. I profili vendita valutano
  // `global.ads`, il profilo colli gli annunci del fronte Colli. Annuncio
  // assente (duplicato fuso) o profilo senza esiti → null, il chiamante ricade
  // sui campi storici.
  const profPool = (id = state.profile) => (profPortal(id) === 'colli' ? (profColliResult(id)?.ads || []) : (D.global?.ads || []));
  const profIdxCache = new Map();
  const profIdx = (id = state.profile) => {
    const key = profItem(id)?.kind === 'colli' ? 'colli' : 'global';
    if (profIdxCache.has(key)) return profIdxCache.get(key);
    const m = new Map();
    const ads = profPool(id);
    for (let i = 0; i < ads.length; i += 1) m.set(`${ads[i].portale}:${ads[i].id}`, i);
    profIdxCache.set(key, m);
    return m;
  };
  const profPair = (a, id = state.profile) => {
    const p = profItem(id);
    if (!p) return null;
    if (p.kind === 'colli') {
      // Il profilo colli pubblicato È la sorgente di D.colli (build-site
      // riapplica valutaProfilo): esito e motivazione stanno sull'annuncio.
      if (a?.esitoColli) return [a.esitoColli, a.motivazioneColli || ''];
      return null;
    }
    if (!p.ads) return null;
    const i = profIdx(id).get(`${a?.portale}:${a?.id}`);
    if (i == null) return null;
    const e = p.ads.esiti?.[i];
    return Array.isArray(e) ? e : null;
  };
  const profEsito = (a, id = state.profile) => profPair(a, id)?.[0] ?? null;
  const isAbitazione = (id = state.profile) => profItem(id)?.family === 'abitazione';
  const criteriCasa = (a, id) => id === 'abitazione' ? a.abitazione?.criteri : a.abitazioneByProfile?.[id];
  const motiviColli = (a) => (a.colli?.criteri || []).filter((c) => c.tipo === 'hard' && !c.ok);
  function filtriEsclusione(a, id, motivazione) {
    if (isAbitazione(id)) return motiviCasa(a, id);
    if (profPortal(id) === 'colli' && a.colli?.criteri) {
      return motiviColli(a).map((c) => {
        const dato = c.evidenza || (/^Prezzo ≥/.test(c.label) && eur(a.prezzo));
        return { testo: c.label + (dato ? ' — ' + dato : ''), incerto: c.na };
      });
    }
    return filtriVendita(motivazione);
  }
  const profMotiv = (a, id = state.profile) => {
    const coppia = profPair(a, id);
    if (!coppia || coppia[0] === 'Non valutato') return '';
    if (coppia[0] === 'Selezionato') return coppia[1];
    return filtriEsclusione(a, id, coppia[1]).map((m) =>
      m.incerto ? 'Da verificare: ' + m.testo : m.testo).join('\n') || motivoAssente(a, id);
  };
  // Motivo leggibile di un annuncio nel profilo: [esito, motivazione].
  const profMotivoDi = (a, id = state.profile) => {
    const es = profEsito(a, id);
    return es ? { esito: es, motivazione: profMotiv(a, id) } : null;
  };
  const profCodes = (a, id = state.profile) => {
    const coppia = profPair(a, id);
    if (!coppia || ['Selezionato', 'Non valutato'].includes(coppia[0])) return [];
    if (isAbitazione(id)) return motiviCasa(a, id).map((m) => m.voce);
    if (profPortal(id) === 'colli') return motiviColli(a).map((c) => c.label);
    const m = coppia[1];
    return m && RC ? RC.reasonCodes(m) : [];
  };
  const profIncompleta = (a, id = state.profile) => {
    const coppia = profPair(a, id);
    if (!coppia || ['Selezionato', 'Non valutato'].includes(coppia[0])) return false;
    if (profPortal(id) === 'colli') {
      const motivi = motiviColli(a);
      return motivi.length > 0 && motivi.every((c) => c.na);
    }
    if (isAbitazione(id)) {
      const motivi = motiviCasa(a, id);
      return motivi.length > 0 && motivi.every((m) => m.incerto);
    }
    return profiloIncompleteDi(...coppia);
  };
  // Badge «parametri modificati — da applicare»: hash salvato ≠ pubblicato.
  const profPending = (id = state.profile) => {
    const p = profItem(id);
    const saved = PROFS.apiHash[id];
    return Boolean(p && saved && saved !== p.paramsHash);
  };
  // Parametri salvati scaricati da /api/profiles (sorgente della maschera:
  // include profili non ancora pubblicati e le modifiche non ancora in build).
  const profSaved = (id = state.profile) => (PROFS.list || []).find((x) => x.id === id) || null;
  // Profili pubblicati con parametri più recenti di quelli in build: il badge
  // «parametri modificati — da applicare» è mostrato sul gruppo in sidebar e
  // nella maschera. Confronto per singolo profilo (publishedHash è aggregato).
  const profParams = (id = state.profile) => { const s = profSaved(id); return (s && s.params) || profItem(id)?.params || null; };
  // Carica i profili salvati dall'API (solo hash + parametri; fail-open: il
  // sito resta usabile anche offline o con server solo statico).
  async function loadProfs() {
    if (PROFS.loaded || PROFS.busy) return PROFS.list || [];
    PROFS.busy = true;
    try {
      const res = await apiFetch('/api/profiles');
      if (res.ok && Array.isArray(res.body?.profiles)) {
        PROFS.list = res.body.profiles;
        PROFS.source = res.body.source || '';
        PROFS.apiHash = {};
        for (const p of PROFS.list) if (p && p.id && p.paramsHash) PROFS.apiHash[p.id] = p.paramsHash;
        PROFS.loaded = true;
      }
    } catch { /* rete assente: maschera sui parametri del payload */ }
    finally { PROFS.busy = false; }
    return PROFS.list || [];
  }
  const MOTIVO_MAX = 2000;
  // Il motivo lungo resta nel registro e nel title: in tabella si legge il
  // primo tratto (righe leggibili, nessuna cella alta 2000 caratteri).
  const MOTIVO_TRONCA = 120;

  // Limite per le API operative: include fetch e lettura del corpo JSON.
  const API_TIMEOUT_MS = 15000;
  const SYNC = { authRequired: false, errors: {} };
  function setButtonProgress(button, busy) {
    if (!button) return;
    button.classList.toggle('is-busy', busy);
    if (busy) button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');
  }
  function bindBackendClick(button, action) {
    button?.addEventListener('click', (event) => {
      event.preventDefault();
      return withButtonBusy(button, () => action(event)).catch(() => {
        openAdsToast('Operazione non riuscita. Riprova.', 8000);
      });
    });
  }
  // Mantiene etichetta e dimensioni del pulsante; impedisce invii duplicati.
  async function withButtonBusy(button, action) {
    if (!button) return action();
    if (button.getAttribute('aria-busy') === 'true') return { skipped: true };
    const disabled = button.disabled;
    const ariaBusy = button.getAttribute('aria-busy');
    const ariaDisabled = button.getAttribute('aria-disabled');
    button.disabled = true;
    button.setAttribute('aria-disabled', 'true');
    setButtonProgress(button, true);
    try { return await action(); }
    finally {
      button.disabled = disabled;
      setButtonProgress(button, false);
      if (ariaBusy == null) button.removeAttribute('aria-busy');
      else button.setAttribute('aria-busy', ariaBusy);
      if (ariaDisabled == null) button.removeAttribute('aria-disabled');
      else button.setAttribute('aria-disabled', ariaDisabled);
    }
  }
  async function modalAction(el, button, action, done, errorText = 'Operazione non riuscita. Riprova.') {
    if (el.dataset.saving === 'true') return;
    el.dataset.saving = 'true';
    const controls = [...el.querySelectorAll('button, input, textarea, select')];
    const disabled = controls.map((control) => control.disabled);
    controls.forEach((control) => { if (control !== button) control.disabled = true; });
    let status = el.querySelector('[data-operation-status]');
    if (!status) {
      status = document.createElement('p');
      status.dataset.operationStatus = '';
      status.className = 'motiv';
      status.setAttribute('role', 'status');
      (el.querySelector('.crm-body') || el).appendChild(status);
    }
    status.textContent = 'Salvataggio in corso…';
    let completed = false;
    try {
      const outcome = await withButtonBusy(button, action);
      completed = !outcome?.skipped;
      if (!completed) status.textContent = '';
    } catch {
      status.textContent = errorText;
    } finally {
      delete el.dataset.saving;
      controls.forEach((control, index) => { control.disabled = disabled[index]; });
    }
    if (completed) done();
  }
  async function apiFetch(url, opts = {}, timeoutMs = API_TIMEOUT_MS) {
    if (location.protocol === 'file:') return { ok: false, status: 0, body: null, errorKind: 'static' };
    if (SYNC.authRequired) return { ok: false, status: 401, body: null, errorKind: 'auth' };
    const ctrl = new AbortController();
    let timer;
    let hudEnded = false;
    // Il contesto VM dei test unitari isola apiFetch senza l'HUD: guardia.
    const hud = typeof backendHud !== 'undefined' ? backendHud : null;
    const stopHud = () => { if (!hudEnded) { hudEnded = true; if (hud) hud.end(); } };
    if (hud) hud.begin();
    try {
      const request = (async () => {
        try {
          const r = await fetch(url, {
            credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
            ...opts, signal: ctrl.signal,
          });
          // Il 401 basta a riconoscere la sessione scaduta: non aspettare un
          // eventuale corpo lento e non confonderlo con un timeout di rete.
          if (r.status === 401) {
            ctrl.abort();
            return { ok: false, status: 401, body: null, errorKind: 'auth' };
          }
          let body = null;
          try { body = await r.json(); }
          catch {
            return { ok: false, status: r.status, body: null, errorKind: 'response' };
          }
          return { ok: r.ok, status: r.status, body, errorKind: r.ok ? null : 'http', operatore: r.headers?.get?.('X-Radar-Operatore') };
        } finally { stopHud(); }
      })();
      // Il timeout fa abortire il fetch: la promise `request` viene abbandonata
      // dalla race e il suo reject va assorbito (niente unhandled rejection).
      request.catch(() => {});
      const deadline = new Promise((resolve) => {
        timer = setTimeout(() => {
          resolve({ ok: false, status: 0, body: null, errorKind: 'timeout' });
          ctrl.abort();
        }, timeoutMs);
      });
      const res = await Promise.race([request, deadline]);
      if (res.errorKind) SYNC.errors[url] = res.errorKind;
      else delete SYNC.errors[url];
      if (res.status === 401) SYNC.authRequired = true;
      return res;
    } catch {
      SYNC.errors[url] = 'network';
      return { ok: false, status: 0, body: null, errorKind: 'network' };
    } finally { clearTimeout(timer); stopHud(); }
  }
  function syncMessage() {
    if (SYNC.authRequired) return 'Sessione scaduta. Le azioni restano salvate su questo dispositivo: accedi di nuovo per sincronizzarle.';
    const errors = Object.values(SYNC.errors);
    if (errors.includes('timeout')) return 'Il server non ha risposto entro ' + (API_TIMEOUT_MS / 1000) + ' secondi. Le azioni restano in coda.';
    if (errors.includes('network')) return 'Connessione non disponibile. Le azioni restano in coda e si inviano al ritorno della rete.';
    if (errors.includes('response')) return 'Risposta del server non valida. Le azioni restano in coda: riprova.';
    return 'Azioni non sincronizzate col server. Le modifiche restano nella cache locale.';
  }
  async function syncLogin() {
    if (SYNC.loginBusy) return;
    SYNC.loginBusy = true;
    const button = $('#marks-login');
    if (button) { button.disabled = true; setButtonProgress(button, true); button.textContent = 'Attendo le richieste in corso...'; }
    // Prima del reload, tutte le scritture in corso devono essere concluse o
    // persistite nell'outbox. Le richieste hanno comunque un tempo massimo.
    try {
      let marksQueue, pipeQueue;
      do {
        marksQueue = MARKS.queue; pipeQueue = PIPE.queue;
        await Promise.allSettled([marksQueue, pipeQueue]);
      } while (marksQueue !== MARKS.queue || pipeQueue !== PIPE.queue);
    } finally {
      // Il reload azzera tutto; se non avviene il bottone non deve restare busy.
      SYNC.loginBusy = false;
      marksBanner();
    }
    location.reload();
  }

  // ------------------------------------------------- registri azioni (D1, D33)
  // Cache locale con prefisso dedicato: NON è la fonte di verità, serve solo a
  // non perdere le azioni se il server non risponde (file://, rete assente).
  const CACHE_LS = { scarto: 'radar-cache-scarti', preferito: 'radar-cache-preferiti', visitato: 'radar-cache-visitati' };
  // Vecchie chiavi (pre-D33): lette una sola volta per la migrazione verso D1.
  const LEGACY_LS = { scarto: 'radar-scarti', preferito: 'radar-preferiti', visitato: 'radar-visitati' };
  const MIGRATED_LS = 'radar-marks-migrated';
  // scarti-core tronca il motivo a 200 caratteri (limite storico condiviso con
  // l'agente): qui si rilegge il JSON grezzo per recuperare testo lungo e
  // categorie, mantenendo SC.normalizeScarti come base fail-closed.
  function leggiRegistro(lsKey) {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(lsKey)); } catch { return {}; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const base = SC.normalizeScarti(raw);
    for (const k of Object.keys(base)) {
      const v = raw[k];
      if (!v || typeof v !== 'object') continue;
      base[k].motivo = String(v.motivo || '').slice(0, MOTIVO_MAX);
      base[k].categorie = RM.normalizzaCategorie(v.categorie);
    }
    return base;
  }
  let scarti = leggiRegistro(CACHE_LS.scarto);
  const saveScarti = () => { try { localStorage.setItem(CACHE_LS.scarto, JSON.stringify(scarti)); } catch { /* quota */ } invalidaDerivazioni(); };

  // Stato della sincronizzazione: banner discreto quando un'azione non è
  // arrivata al server. L'azione resta nella cache locale E nell'outbox
  // persistente (D40): «Riprova» forza il replay e riallinea dal server.
  const MARKS = { loaded: false, failed: false, queue: Promise.resolve() };

  // ------------------------------------------------- outbox offline (D40)
  // FIFO persistente su localStorage: le scritture marks/pipeline fallite
  // (rete assente, worker spento) NON si perdono più. Replay all'evento
  // 'online', al «Riprova» del banner e all'avvio dopo il load dei registri.
  // Su file:// non si usa (nessuna fetch possibile) e le letture (GET) non
  // entrano mai. Le code seriali marks/pipe restano l'unico binario di
  // scrittura: il replay si accoda lì, niente corse.
  const OUTBOX_LS = 'radar-outbox';
  const PIPE_CACHE_LS = 'radar-pipeline-cache';
  function outboxRead() {
    try {
      const arr = JSON.parse(localStorage.getItem(OUTBOX_LS));
      return Array.isArray(arr) ? arr.filter((x) => x && (x.api === 'marks' || x.api === 'pipeline') && x.op) : [];
    } catch { return []; }
  }
  function outboxWrite(items) {
    try { localStorage.setItem(OUTBOX_LS, JSON.stringify(items)); } catch { /* quota/storage negato */ }
    marksBanner();
  }
  const outboxCount = () => outboxRead().length;
  // Ogni azione conserva la propria posizione: save/delete/save e i passaggi
  // intermedi della pipeline devono arrivare al server nello stesso ordine.
  function outboxEnqueue(api, op) {
    if (location.protocol === 'file:') return; // file://: comportamento storico invariato
    const items = outboxRead();
    const item = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, api, op, ts: Date.now() };
    items.push(item);
    outboxWrite(items);
  }
  function pipePost(op) { return pipeFetch('', { method: 'POST', body: JSON.stringify(op) }); }
  // Replay FIFO: si ferma al primo fallimento (riproverà al prossimo trigger).
  // Gira dentro MARKS.queue: pipePush si accoda a sua volta, quindi l'ordine
  // delle scritture resta seriale anche tra le due API.
  async function outboxReplay() {
    if (location.protocol === 'file:' || SYNC.authRequired) return;
    for (const item of outboxRead()) {
      // La POST pipeline si accoda a PIPE.queue: niente corse con pipePush.
      const res = item.api === 'pipeline'
        ? await (PIPE.queue = PIPE.queue.then(() => pipePost(item.op)))
        : await marksFetch('', { method: 'POST', body: JSON.stringify(item.op) });
      // Una pipeline inviata con successo aggiorna anche la cache locale.
      if (res.ok && item.api === 'pipeline' && Array.isArray(item.op.keys)) {
        if (item.op.op === 'save') {
          const prevE = PIPE.byKey[item.op.keys.find((k) => PIPE.byKey[k])] || {};
          const v = item.op.v || {};
          for (const k of item.op.keys) PIPE.byKey[k] = { ...prevE, ...v, updatedAt: Date.now() };
        } else if (item.op.op === 'delete') {
          for (const k of item.op.keys) delete PIPE.byKey[k];
        }
        pipeCacheSave();
      }
      if (!res.ok) {
        // 404/405 = server solo statico: l'endpoint non esiste qui, l'operazione
        // non potrà mai partire → si scarta (niente coda eterna su Live Server).
        if (res.status === 404 || res.status === 405) { outboxWrite(outboxRead().filter((x) => x.id !== item.id)); break; }
        // D55: il 409 è un rifiuto DEFINITIVO della transizione (rigiocarla dà
        // lo stesso esito): si scarta la voce, ma la rete funziona quindi si
        // prosegue con le altre in coda invece di fermare il replay.
        if (res.status === 409) { outboxWrite(outboxRead().filter((x) => x.id !== item.id)); continue; }
        break; // rete assente: si ferma, riproverà al prossimo trigger
      }
      outboxWrite(outboxRead().filter((x) => x.id !== item.id));
    }
    marksBanner();
  }
  let outboxBusy = false;
  function outboxRetry() {
    if (location.protocol === 'file:') return MARKS.queue; // file://: outbox non usata
    if (SYNC.authRequired) { marksBanner(); return MARKS.queue; }
    if (outboxBusy) return MARKS.queue; // niente replay sovrapposti
    outboxBusy = true;
    MARKS.queue = MARKS.queue.then(async () => {
      try {
        await outboxReplay();
        // Riprende anche una migrazione legacy fallita, prima di sostituire
        // la cache locale con i registri del server.
        await loadMarks();
        await loadPipeline();
      } finally { outboxBusy = false; marksBanner(); }
    });
    return MARKS.queue;
  }
  window.addEventListener('online', () => outboxRetry());

  function marksBanner() {
    let el = $('#marks-sync');
    if (!el) {
      el = document.createElement('div');
      el.id = 'marks-sync';
      el.className = 'marks-sync hidden';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    const nOut = outboxCount();
    const show = SYNC.authRequired || MARKS.failed || PIPE.failed || nOut > 0;
    el.classList.toggle('hidden', !show);
    if (!show) { el.innerHTML = ''; return; }
    // Lo stato busy del bottone viene dal markup (outboxBusy/loginBusy): un
    // eventuale nodo ricreato resta coerente con l'azione in corso.
    el.innerHTML = esc(syncMessage())
      + (nOut ? ' (' + nOut + (nOut === 1 ? ' azione' : ' azioni') + ' in attesa di sincronizzazione.)' : '')
      + (SYNC.authRequired
        ? ` <button type="button" id="marks-login"${SYNC.loginBusy ? ' class="is-busy" disabled aria-busy="true"' : ''}>Accedi di nuovo</button>`
        : ` <button type="button" id="marks-retry"${outboxBusy ? ' class="is-busy" disabled aria-busy="true"' : ''}>Riprova</button>`);
    bindBackendClick($('#marks-retry'), () => outboxRetry());
    bindBackendClick($('#marks-login'), () => syncLogin());
  }
  function marksFetch(path, opts = {}) {
    return apiFetch('/api/marks' + (path || ''), opts);
  }
  // Le scritture viaggiano in coda: niente corse tra toggle ravvicinati.
  // D40: se la POST fallisce l'operazione entra nell'outbox persistente.
  function marksPush(op) {
    MARKS.queue = MARKS.queue.then(async () => {
      const res = SYNC.authRequired
        ? { ok: false, status: 401, body: null, errorKind: 'auth' }
        : outboxCount() > 0 ? { ok: false, status: 0, body: null }
        : await marksFetch('', { method: 'POST', body: JSON.stringify(op) });
      // 404/405 = server solo statico: niente outbox (ambiente noto, non guasto).
      if (!res.ok && res.status !== 404 && res.status !== 405) outboxEnqueue('marks', op);
      MARKS.failed = !res.ok;
      marksBanner();
      return res;
    });
    return MARKS.queue;
  }
  // Riprova: prima il replay dell'outbox (le azioni in coda non si perdono),
  // poi rilegge dal server e riallinea la cache (fonte di verità).
  function marksRetry() {
    if (SYNC.authRequired) { marksBanner(); return MARKS.queue; }
    MARKS.queue = MARKS.queue.then(async () => {
      await outboxReplay();
      const res = await marksFetch('');
      if (res.ok && res.body?.registri) {
        applyRegistri(res.body.registri);
        MARKS.failed = false;
      } else {
        MARKS.failed = true;
      }
      marksBanner();
      render();
    });
    return MARKS.queue;
  }
  function applyRegistri(registri) {
    const nextScarti = registri.scarto || {};
    const nextPreferiti = registri.preferito || {};
    const nextVisitati = registri.visitato || {};
    const nextAccettati = registri.accettato || {};
    const serial = (r) => {
      const out = {};
      for (const k of Object.keys(r).sort()) out[k] = r[k];
      return JSON.stringify(out);
    };
    const same = serial(scarti) === serial(nextScarti)
      && serial(preferiti) === serial(nextPreferiti)
      && serial(visitati) === serial(nextVisitati)
      && serial(accettati) === serial(nextAccettati);
    scarti = nextScarti;
    preferiti = nextPreferiti;
    visitati = nextVisitati;
    accettati = nextAccettati;
    saveScarti(); savePreferiti(); saveVisitati();
    if (!same) invalidaDerivazioni();
    return !same;
  }
  // Caricamento iniziale + migrazione one-shot dei vecchi registri localStorage.
  async function loadMarks() {
    const res = await marksFetch('');
    if (!res.ok) {
      // Niente server (file://, worker spento): la cache locale resta la base.
      // Su server solo statico (404/405) niente banner: è l'ambiente noto, non
      // un guasto; il banner serve per un worker che dovrebbe esserci e non risponde.
      const wasFailed = MARKS.failed;
      MARKS.loaded = true;
      MARKS.failed = res.status !== 404 && res.status !== 405;
      marksBanner();
      if (MARKS.failed !== wasFailed) render();
      return;
    }
    let registri = res.body?.registri || { scarto: {}, preferito: {}, visitato: {} };
    let migrated = false;
    try { migrated = localStorage.getItem(MIGRATED_LS) === '1'; } catch { /* storage negato */ }
    if (!migrated) {
      const legacy = {};
      let hasLegacy = false;
      for (const kind of Object.keys(LEGACY_LS)) {
        const reg = leggiRegistro(LEGACY_LS[kind]);
        if (Object.keys(reg).length) { legacy[kind] = reg; hasLegacy = true; }
      }
      if (hasLegacy) {
        const m = await marksFetch('', { method: 'POST', body: JSON.stringify({ op: 'migrate', registri: legacy }) });
        if (!m.ok || !m.body?.registri) {
          // Nessun flag né pulizia prima della conferma del server. Mantieni
          // visibili i giudizi locali e ritenta la migrazione al prossimo load.
          for (const [kind, reg] of Object.entries(legacy)) registri[kind] = { ...reg, ...(registri[kind] || {}) };
          const changed = applyRegistri(registri);
          MARKS.loaded = true;
          MARKS.failed = true;
          marksBanner();
          if (changed) render();
          return;
        }
        registri = m.body.registri;
      }
      try { localStorage.setItem(MIGRATED_LS, '1'); } catch { /* storage negato */ }
    }
    const changed = applyRegistri(registri);
    // Le vecchie chiavi non sono più la fonte di verità: si rimuovono dopo la
    // migrazione riuscita (se il server non ha risposto restano per il prossimo giro).
    if (res.ok) for (const key of Object.values(LEGACY_LS)) { try { localStorage.removeItem(key); } catch { /* storage negato */ } }
    MARKS.loaded = true;
    MARKS.failed = false;
    marksBanner();
    // Render solo se i registri sono cambiati: al boot la vista è già stata
    // disegnata e su telefono un giro in più di sidebar + tabella si sente.
    if (changed) render();
    // D40: registri caricati → replay delle azioni rimaste in coda offline.
    // A outbox vuota non serve: outboxRetry rifarebbe loadMarks + loadPipeline.
    if (typeof outboxCount === 'function' && outboxCount() > 0) outboxRetry();
  }
  const isScartato = (a) => {
    if (!a || typeof a !== 'object') return SC.isScartato(a, scarti);
    const f = flagsAd(a);
    if (f.scarto === undefined) f.scarto = SC.isScartato(a, scarti);
    return f.scarto;
  };
  // Voce del registro che copre l'annuncio: chiavi portale:id (+ fonti), poi
  // URL confrontabile (D36: i redirect di tracciamento non fanno match).
  const voceScarto = (a) => {
    if (!a || typeof a !== 'object') return SC.voceMarcato(a, scarti);
    const f = flagsAd(a);
    if (f.voceScarto === undefined) f.voceScarto = SC.voceMarcato(a, scarti);
    return f.voceScarto;
  };
  const entryScarto = (a) => voceScarto(a)?.entry || null;
  const scartaAd = (a, motivo, categorie) => {
    const entry = {
      identita: SC.referenzaScarto(a),
      motivo: String(motivo || '').slice(0, MOTIVO_MAX),
      categorie: RM.normalizzaCategorie(categorie),
      data: new Date().toISOString().slice(0, 10),
      url: a.url || '',
      titolo: a.titolo || '',
      // D38: prezzo congelato al momento dello scarto — serve alla riapertura
      // automatica quando il prezzo scende sotto la soglia (vista Oggi prima).
      ...(Number.isFinite(Number(a.prezzo)) && Number(a.prezzo) > 0 ? { prezzo: Math.round(Number(a.prezzo)) } : {}),
    };
    const keys = SC.chiaviAd(a);
    for (const k of keys) scarti[k] = { ...entry };
    saveScarti();
    // The API accepts up to 50 keys per write, including large source groups.
    const writes = [];
    for (let i = 0; i < keys.length; i += 50) writes.push(marksPush({ op: 'save', kind: 'scarto', keys: keys.slice(i, i + 50), entry }));
    return Promise.all(writes).then((results) => results.find((r) => !r.ok) || { ok: true });
  };
  // Aggiorna testo/categorie senza toccare la data dello scarto originale.
  const aggiornaMotivo = (a, motivo, categorie) => {
    const v = { motivo: String(motivo || '').slice(0, MOTIVO_MAX), categorie: RM.normalizzaCategorie(categorie) };
    let n = 0;
    for (const k of chiaviDi(a)) {
      if (!scarti[k]) continue;
      scarti[k] = { ...scarti[k], ...v };
      n++;
    }
    if (!n) {
      const voce = voceScarto(a);
      if (voce) { scarti[voce.chiave] = { ...scarti[voce.chiave], ...v }; n++; }
    }
    if (n) {
      saveScarti();
      // Autosalvataggio del motivo: upsert delle chiavi toccate (data invariata).
      const adKeys = chiaviDi(a);
      const keys = adKeys.filter((k) => scarti[k]);
      const voce = keys.length ? null : voceScarto(a);
      if (voce) keys.push(voce.chiave);
      const any = scarti[keys[0]];
      if (any) marksPush({ op: 'save', kind: 'scarto', keys, entry: any });
    }
    return n;
  };
  const ripristinaAd = (a) => {
    const keys = SC.chiaviRipristino(a, scarti);
    for (const k of keys) delete scarti[k];
    // Anche eventuali entry salvate col solo URL (versioni future/altro device):
    // solo URL confrontabili (D36), mai redirect di tracciamento generici.
    const u = SC.urlConfrontabile(a.url);
    for (const [k, s] of Object.entries(scarti)) if (u && SC.urlConfrontabile(s.url) === u) delete scarti[k];
    saveScarti();
    const writes = [];
    for (let i = 0; i < keys.length; i += 50) writes.push(marksPush({ op: 'delete', kind: 'scarto', keys: keys.slice(i, i + 50), url: a.url || '' }));
    return Promise.all(writes);
  };
  const scartiCountFor = (portalId) => (portalId === 'colli' ? allColliAds() : allProfileAds()).filter(isScartato).length;
  // Come per i visitati: il registro ha più chiavi per annuncio (id + fonti),
  // quindi badge/testi contano gli annunci realmente presenti nei dati (D36).
  const scartiCount = () => scartiCountFor('global') || Object.keys(scarti).length;
  // Corpus per l'esportazione/affinamento: un annuncio (anche multi-portale) è
  // una voce sola, risolta dalle chiavi di RADAR_SCARTI.
  const motiviScartoCorpus = () => {
    const out = [];
    const usate = new Set();
    for (const a of allProfileAds()) {
      const voce = voceScarto(a);
      if (!voce) continue;
      for (const k of chiaviDi(a)) usate.add(k);
      usate.add(voce.chiave);
      out.push({
        chiave: voce.chiave,
        portale: a.portale || '',
        id: String(a.id),
        titolo: a.titolo || voce.entry.titolo || '',
        url: a.url || voce.entry.url || '',
        data: voce.entry.data || '',
        categorie: RM.normalizzaCategorie(voce.entry.categorie),
        testo: String(voce.entry.motivo || ''),
      });
    }
    // Scarti rimasti in registro ma non più presenti nei dati (fonte sparita).
    for (const [k, s] of Object.entries(scarti)) {
      if (usate.has(k)) continue;
      const i = k.indexOf(':');
      out.push({
        chiave: k,
        portale: i > 0 ? k.slice(0, i) : '',
        id: i > 0 ? k.slice(i + 1) : k,
        titolo: s.titolo || '',
        url: s.url || '',
        data: s.data || '',
        categorie: RM.normalizzaCategorie(s.categorie),
        testo: String(s.motivo || ''),
      });
    }
    return out;
  };

  // --------------------------------------------------- toolbar vista Scarti
  // Export dei motivi (per l'agente che affina il filtro) + riepilogo di quanto
  // i motivi scritti sono effettivamente affinabili (D29): senza questo, gli
  // scarti restano memoria personale e non migliorano la selezione.
  let scartiRiepilogoAperto = false;
  function exportMotivi() {
    const payload = {
      esportatoIl: new Date().toISOString(),
      versione: 1,
      origine: 'browser',
      voci: motiviScartoCorpus(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `radar-motivi-scarto-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    const href = link.href;
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 5000);
  }
  function renderScartiToolbar() {
    let el = $('#scarti-toolbar');
    if (!isScartiView()) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'scarti-toolbar';
      el.className = 'scarti-toolbar';
      // C3: la toolbar vive nello slot unico #view-toolbar (sotto la riga del
      // contatore #count + ⓘ). Fallback: dopo .count-row se lo slot manca.
      const slot = $('#view-toolbar') || $('.count-row') || $('#count');
      if (slot.id === 'view-toolbar') slot.appendChild(el);
      else slot.insertAdjacentElement('afterend', el);
    }
    const voci = motiviScartoCorpus();
    const affinabili = voci.filter((v) => RM.motivoAffinabile({ categorie: v.categorie, testo: v.testo })).length;
    const righe = RM.classificaAffinamento(voci).filter((r) => r.totale > 0);
    const tabella = righe.length
      ? `<table class="tbl-affinamento"><thead><tr><th>Categoria</th><th>Affinabili</th><th>Totale</th><th>Nota</th></tr></thead><tbody>${righe
          .map((r) => `<tr><td>${esc(r.label)}</td><td class="num">${r.affinabili}</td><td class="num">${r.totale}</td><td>${r.aiuta ? '' : 'solo memoria'}</td></tr>`)
          .join('')}</tbody></table>`
      : '<p class="motiv">Nessun motivo con categorie: aggiungine uno dal dettaglio di un annuncio scartato.</p>';
    const html = `<button id="btn-export-motivi" type="button" title="Scarica i motivi di scarto in JSON (testo + categorie) per l'affinamento del filtro">⬇ Esporta motivi (JSON)</button>
      <span class="motiv">${affinabili}/${voci.length} motivi affinabili (≥${RM.MIN_TESTO_AFFINABILE} caratteri e almeno una categoria utile)</span>
      <details class="scarti-riepilogo"${scartiRiepilogoAperto ? ' open' : ''}>
        <summary>Riepilogo affinamento</summary>
        ${tabella}
      </details>`;
    if (el._radarHtml !== html) {
      el.innerHTML = html;
      el._radarHtml = html;
      const btn = $('#btn-export-motivi');
      if (btn) btn.onclick = exportMotivi;
      const det = el.querySelector('.scarti-riepilogo');
      if (det) det.ontoggle = () => { scartiRiepilogoAperto = det.open; };
    }
  }

  // -------------------------------------------------- editor motivo di scarto
  // Una sola UI (textarea + categorie) usata nel dettaglio, nel pannello mappa e
  // nella modale delle righe di tabella: le regole di affinabilità restano in
  // RADAR_MOTIVI (core/motivi-scarto-core.js), qui c'è solo la presentazione.
  function hintCategorie(cats) {
    const hints = RM.CATEGORIE.filter((c) => cats.includes(c.id)).map((c) => c.hint);
    return hints.length ? hints.join(' · ') : 'Le categorie tranne «Prezzo non conveniente» rendono il motivo utile al filtro.';
  }
  function avvisoMotivo(testo, cats) {
    const t = String(testo || '').trim();
    if (RM.motivoAffinabile({ categorie: cats, testo: t })) {
      return { ok: true, html: '✓ Questo motivo aiuta ad affinare il filtro' };
    }
    const perche = [];
    if (!cats.filter((c) => RM.aiutaFiltro(c)).length) {
      perche.push(cats.length ? 'la categoria scelta è solo convenienza (prezzo)' : 'serve almeno una categoria utile');
    }
    if (t.length < RM.MIN_TESTO_AFFINABILE) perche.push(`testo troppo corto (${t.length}/${RM.MIN_TESTO_AFFINABILE} caratteri)`);
    return { ok: false, html: `Non affina il filtro: ${esc(perche.join(' · ') || 'motivo incompleto')}. Lo scarto resta valido come memoria.` };
  }
  function chipCategorieHtml(cats) {
    return RM.CATEGORIE.map((c) => {
      const on = cats.includes(c.id);
      return `<button type="button" class="chip-cat${on ? ' on' : ''}" data-cat="${esc(c.id)}" aria-pressed="${on}" title="${esc(c.hint)}" aria-label="${esc(c.label)}: ${esc(c.hint)}">${esc(c.label)}</button>`;
    }).join('');
  }
  // entry: voce di registro già risolta (null = annuncio non scartato).
  function scartoEditorHtml(a, o = {}) {
    const entry = o.entry !== undefined ? o.entry : entryScarto(a);
    const testo = o.testo != null ? o.testo : (entry?.motivo || '');
    const cats = RM.normalizzaCategorie(o.categorie != null ? o.categorie : entry?.categorie);
    const av = avvisoMotivo(testo, cats);
    return `<div class="scarto-editor${entry ? ' scartato' : ''}" data-scarto-editor>
      <div class="scarto-editor-head">
        <span class="scarto-label">Motivo dello scarto</span>
        ${entry?.origine === 'agente' ? `<span class="badge info scarto-agente-badge" title="Scarto espresso dal supporter in una valutazione: la nota è il motivo">🤝 supporter</span>` : ''}
        ${entry ? `<span class="scarto-data">🗑 scartato il ${esc(entry.data || '?')}</span>` : ''}
      </div>
      <textarea class="scarto-testo" data-motivo maxlength="2000" rows="3" aria-label="Motivo dello scarto"
        placeholder="Es. in realtà è a Vicenza: il comune dichiarato non è la zona reale">${esc(testo)}</textarea>
      <div class="chip-row" role="group" aria-label="Categorie del motivo">${chipCategorieHtml(cats)}</div>
      <p class="chip-cat-hint">${esc(hintCategorie(cats))}</p>
      <p class="scarto-avviso ${av.ok ? 'ok' : 'warn'}">${av.html}</p>
      ${o.azioni === false ? '' : `<div class="scarto-azioni">
        ${entry
          ? `<button type="button" class="btn-ripristina" data-ripristina-scelta="${esc(a.id)}">↩ Ripristina</button><span class="motiv">le modifiche al motivo si salvano da sole</span>`
          : `<button type="button" class="btn-scarta" data-scarta="${esc(a.id)}">🗑 Scarta annuncio</button><span class="motiv">nasconde l'annuncio da tutte le liste (ripristinabile dalla sezione Scarti)</span>`}
      </div>`}
    </div>`;
  }
  // Le bozze di un annuncio non ancora scartato vivono solo nel DOM: si salva
  // soltanto su azione esplicita (Scarta) o autosalvataggio se già scartato.
  function bindScartoEditor(root, a, o = {}) {
    const ed = root.querySelector('[data-scarto-editor]');
    if (!ed) return;
    const ta = ed.querySelector('[data-motivo]');
    const chips = [...ed.querySelectorAll('[data-cat]')];
    if (!ta) return;
    const avvisoEl = ed.querySelector('.scarto-avviso');
    const hintEl = ed.querySelector('.chip-cat-hint');
    const catsSel = () => chips.filter((b) => b.classList.contains('on')).map((b) => b.dataset.cat);
    const ridisegna = () => {
      const cats = catsSel();
      for (const b of chips) {
        const on = cats.includes(b.dataset.cat);
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      }
      const av = avvisoMotivo(ta.value, cats);
      if (avvisoEl) { avvisoEl.className = `scarto-avviso ${av.ok ? 'ok' : 'warn'}`; avvisoEl.innerHTML = av.html; }
      if (hintEl) hintEl.textContent = hintCategorie(cats);
    };
    let timer = null;
    const autosave = (button) => {
      if (o.autosave === false || !isScartato(a)) return;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (!isScartato(a)) return;
        await withButtonBusy(button, () => {
          aggiornaMotivo(a, ta.value, catsSel());
          return MARKS.queue;
        });
        ed.classList.add('salvato');
        setTimeout(() => ed.classList.remove('salvato'), 1200);
      }, 400);
    };
    ta.addEventListener('input', () => { ridisegna(); autosave(); });
    for (const b of chips) b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      b.classList.toggle('on');
      ridisegna();
      autosave(b);
    });
    ridisegna();
  }
  // Valori correnti dell'editor contenuto in root (null se non è un editor).
  function valoriEditorIn(root) {
    if (!root) return null;
    const ta = root.querySelector('[data-motivo]');
    if (!ta) return null;
    return {
      testo: ta.value || '',
      categorie: [...root.querySelectorAll('[data-cat].on')].map((b) => b.dataset.cat),
    };
  }
  const valoriEditor = (btn) => (btn ? valoriEditorIn(btn.closest('[data-scarto-editor]')) : null);

  // ------------------------------------------------- modale motivo (righe)
  // Creata via DOM e riusata: stesso markup della modale CRM per non duplicare
  // stili. Una sola modale aperta alla volta; la Promise si risolve su conferma
  // con { testo, categorie } oppure null su annulla (Esc, sfondo, ✕).
  let motivoModalResolve = null;
  let motivoModalCleanup = null;
  function assicuraMotivoModal() {
    let el = $('#motivo-modal');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'motivo-modal';
    el.className = 'crm-modal hidden';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Motivo dello scarto');
    el.innerHTML = `<div class="crm-sheet motivo-sheet">
      <div class="crm-head">
        <h2>🗑 Scarta annuncio</h2>
        <button type="button" class="crm-x" data-motivo-annulla aria-label="Chiudi senza scartare">✕</button>
      </div>
      <div id="motivo-body" class="crm-body"></div>
    </div>`;
    document.body.appendChild(el);
    return el;
  }
  function chiudiMotivoModal(esito) {
    const el = $('#motivo-modal');
    if (el?.dataset.saving === 'true') return;
    if (el) el.classList.add('hidden');
    if (motivoModalCleanup) { motivoModalCleanup(); motivoModalCleanup = null; }
    const done = motivoModalResolve;
    motivoModalResolve = null;
    if (done) done(esito);
  }
  function apriMotivoScarto(a, esegui) {
    const el = assicuraMotivoModal();
    if (el.dataset.saving === 'true') return Promise.resolve(null);
    if (motivoModalResolve) chiudiMotivoModal(null);
    const body = el.querySelector('#motivo-body');
    body.innerHTML = `<p class="motiv" style="margin:0 0 10px">${esc(a.titolo || a.id)}${a.prezzo != null ? ` · ${eur(a.prezzo)}` : ''}</p>
      ${scartoEditorHtml(a, { entry: null, azioni: false })}
      <div class="crm-actions">
        <button type="button" class="crm-primary" data-motivo-conferma>🗑 Scarta annuncio</button>
        <button type="button" class="crm-ghost" data-motivo-annulla>Annulla</button>
      </div>`;
    bindScartoEditor(body, a, { autosave: false });
    el.classList.remove('hidden');
    body.querySelector('[data-motivo]')?.focus();
    body.querySelector('[data-motivo-conferma]').addEventListener('click', (ev) => {
      const values = valoriEditorIn(body);
      if (esegui) modalAction(el, ev.currentTarget, () => esegui(values), () => chiudiMotivoModal(values), 'Operazione non riuscita. Riprova: il motivo inserito è conservato.');
      else chiudiMotivoModal(values);
    });
    body.querySelectorAll('[data-motivo-annulla]').forEach((b) => b.addEventListener('click', () => chiudiMotivoModal(null)));
    const onKey = (ev) => { if (ev.key === 'Escape') chiudiMotivoModal(null); };
    const onBackdrop = (ev) => { if (ev.target === el) chiudiMotivoModal(null); };
    document.addEventListener('keydown', onKey);
    el.addEventListener('click', onBackdrop);
    motivoModalCleanup = () => {
      document.removeEventListener('keydown', onKey);
      el.removeEventListener('click', onBackdrop);
    };
    return new Promise((resolve) => { motivoModalResolve = resolve; });
  }
  // Scarto richiesto da un bottone: se è dentro l'editor usa i valori correnti,
  // altrimenti apre la modale (righe di tabella senza editor aperto).
  // Il confirm si applica SOLO al click sul 🗑 (e al ripristino ↩): il salvataggio
  // del motivo in autosave non passa di qui, quindi non chiede mai conferma.
  async function scartaDaBottone(btn, a) {
    const v = valoriEditor(btn);
    const testo = v ? v.testo : null;
    const cats = v ? v.categorie : null;
    const ok = await confermaStato({
      titolo: '🗑 Scarta annuncio',
      testo: `<b>${esc(a.titolo || a.id)}</b>${a.prezzo != null ? ` · ${eur(a.prezzo)}` : ''}<br>Esce dalle liste operative e non verrà più rivalutato.${testo ? `<br>Motivo: «${esc(testo)}»` : '<br>Il motivo si potrà scrivere subito dopo.'}`,
      scelte: [{ id: 'ok', label: 'Scarta annuncio', classe: 'crm-primary', icona: '🗑' }],
      esegui: v ? () => scartaAd(a, testo, cats) : null,
    });
    if (!ok) return false;
    if (v) return true;
    const res = await apriMotivoScarto(a, (values) => scartaAd(a, values.testo, values.categorie));
    if (!res) return false;
    return true;
  }
  // Ripristino di uno scarto (↩): conferma, poi ripristinaAd.
  async function ripristinaConConferma(a) {
    const ok = await confermaStato({
      titolo: '↩ Ripristina annuncio',
      testo: `<b>${esc(a.titolo || a.id)}</b> torna nelle liste operative: lo scarto viene rimosso e l'annuncio sarà rivalutato al prossimo run.`,
      scelte: [{ id: 'ok', label: 'Ripristina', classe: 'crm-primary', icona: '↩' }],
      esegui: () => ripristinaAd(a),
    });
    if (!ok) return false;
    return true;
  }

  // ------------------------------------------------- modale conferma (azioni)
  // Una sola modale per tutte le azioni di stato (🏠, 🗑, ↩, 💾, rimuovi
  // pipeline): il confirm() nativo è brutto, non si può stilizzare e su mobile
  // appare come un popup di sistema. Stesso markup .crm-* della modale motivo,
  // stesso pattern: Promise risolta con la scelta, null su annulla (Esc, ✕,
  // sfondo). `scelte` = [{ id, label, classe, descr, icona }]: una sola voce =
  // conferma semplice, più voci = bivio (Fix 3 «Rimetti in gioco»).
  let confModalResolve = null;
  let confModalCleanup = null;
  function assicuraConfModal() {
    let el = $('#conf-modal');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'conf-modal';
    el.className = 'crm-modal hidden';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    document.body.appendChild(el);
    return el;
  }
  function chiudiConfModal(esito) {
    const el = $('#conf-modal');
    if (el?.dataset.saving === 'true') return;
    if (el) el.classList.add('hidden');
    if (confModalCleanup) { confModalCleanup(); confModalCleanup = null; }
    const done = confModalResolve;
    confModalResolve = null;
    if (done) done(esito);
  }
  function apriConferma({ titolo, testo, scelte, annulla = 'Annulla', esegui }) {
    const el = assicuraConfModal();
    if (el.dataset.saving === 'true') return Promise.resolve(null);
    if (confModalResolve) chiudiConfModal(null);
    const voci = Array.isArray(scelte) && scelte.length ? scelte : [{ id: 'ok', label: 'Conferma', classe: 'crm-primary' }];
    const bottoni = voci.map((s) => `<button type="button" class="${s.classe || 'crm-primary'}" data-conf-scelta="${esc(s.id)}">${esc(s.icona ? s.icona + ' ' + s.label : s.label)}</button>`
      + (s.descr ? `<p class="conf-descr">${s.descr}</p>` : '')).join('');
    el.innerHTML = `<div class="crm-sheet conf-sheet">
      <div class="crm-head">
        <h2>${esc(titolo || 'Confermi?')}</h2>
        <button type="button" class="crm-x" data-conf-annulla aria-label="Chiudi senza confermare">✕</button>
      </div>
      <div class="crm-body">
        ${testo ? `<p class="conf-testo">${testo}</p>` : ''}
        <div class="crm-actions conf-actions">${bottoni}
          <button type="button" class="crm-ghost" data-conf-annulla>${esc(annulla)}</button>
        </div>
      </div>
    </div>`;
    el.classList.remove('hidden');
    el.querySelector('[data-conf-scelta]')?.focus();
    el.querySelectorAll('[data-conf-scelta]').forEach((b) => b.addEventListener('click', () => {
      const scelta = b.dataset.confScelta;
      if (esegui) modalAction(el, b, () => esegui(scelta), () => chiudiConfModal(scelta));
      else chiudiConfModal(scelta);
    }));
    el.querySelectorAll('[data-conf-annulla]').forEach((b) => b.addEventListener('click', () => chiudiConfModal(null)));
    const onKey = (ev) => { if (ev.key === 'Escape') chiudiConfModal(null); };
    const onBackdrop = (ev) => { if (ev.target === el) chiudiConfModal(null); };
    document.addEventListener('keydown', onKey);
    el.addEventListener('click', onBackdrop);
    confModalCleanup = () => {
      document.removeEventListener('keydown', onKey);
      el.removeEventListener('click', onBackdrop);
    };
    return new Promise((resolve) => { confModalResolve = resolve; });
  }
  // Conferma a una scelta: true se confermato, false su annulla.
  const confermaStato = async (o) => (await apriConferma(o)) != null;

  // ------------------------------------------------------------- preferiti (★)
  // Stella piena per marcare gli annunci preferiti: registro su D1 (D33),
  // cache locale solo offline. Stesse chiavi degli scarti (portale:id +
  // fonti + URL normalizzato) via RADAR_SCARTI: un preferito resta tale anche
  // se lo stesso immobile arriva da un altro portale (deduplicato GLOBAL).
  let preferiti = leggiRegistro(CACHE_LS.preferito);
  const savePreferiti = () => { try { localStorage.setItem(CACHE_LS.preferito, JSON.stringify(preferiti)); } catch { /* quota */ } invalidaDerivazioni(); };
  const isPreferito = (a) => {
    if (!a || typeof a !== 'object') return SC.isScartato(a, preferiti);
    const f = flagsAd(a);
    if (f.preferito === undefined) f.preferito = SC.isScartato(a, preferiti);
    return f.preferito;
  };
  const togglePreferito = (a) => {
    const on = !isPreferito(a);
    const keys = chiaviDi(a);
    if (on) {
      const entry = { motivo: '', data: new Date().toISOString().slice(0, 10), url: a.url || '', titolo: a.titolo || '' };
      for (const k of keys) preferiti[k] = { ...entry };
      marksPush({ op: 'save', kind: 'preferito', keys, entry });
    } else {
      for (const k of keys) delete preferiti[k];
      const u = SC.urlConfrontabile(a.url);
      for (const [k, s] of Object.entries(preferiti)) if (u && SC.urlConfrontabile(s.url) === u) delete preferiti[k];
      marksPush({ op: 'delete', kind: 'preferito', keys, url: a.url || '' });
    }
    savePreferiti();
    return on;
  };
  const vocePreferito = (a) => {
    if (!a || typeof a !== 'object') return preferiti[SC.chiaviAd(a).find((k) => preferiti[k])] || null;
    const f = flagsAd(a);
    if (f.vocePreferito === undefined) f.vocePreferito = preferiti[chiaviDi(a).find((k) => preferiti[k])] || null;
    return f.vocePreferito;
  };
  const preferitiCount = () => Object.keys(preferiti).length;
  // Vista Preferiti: registro dedicato, come per gli scarti.
  const isPreferitiView = () => state.view === 'preferiti';

  // ------------------------------------------------------------------ visitati 🏠
  // Terzo registro (D1, D33): annunci già visti di persona. A differenza dello scarto
  // non esprime un rifiuto (niente motivo obbligatorio) e non è un preferito:
  // serve solo a togliere l'annuncio dai giochi senza perderlo, così non lo si
  // rivaluta a ogni run. Stesse chiavi di scarti/preferiti (portale:id + fonti +
  // URL normalizzato) via RADAR_SCARTI.isMarcato: un immobile multi-portale
  // resta visitato anche se lo stesso annuncio arriva da un altro portale.
  let visitati = leggiRegistro(CACHE_LS.visitato);
  const saveVisitati = () => { try { localStorage.setItem(CACHE_LS.visitato, JSON.stringify(visitati)); } catch { /* quota */ } invalidaDerivazioni(); };
  const isVisitato = (a) => {
    if (!a || typeof a !== 'object') return SC.isMarcato(a, visitati);
    const f = flagsAd(a);
    if (f.visitato === undefined) f.visitato = SC.isMarcato(a, visitati);
    return f.visitato;
  };
  const voceVisitato = (a) => {
    if (!a || typeof a !== 'object') return visitati[SC.chiaviAd(a).find((k) => visitati[k])] || null;
    const f = flagsAd(a);
    if (f.voceVisitato === undefined) f.voceVisitato = visitati[chiaviDi(a).find((k) => visitati[k])] || null;
    return f.voceVisitato;
  };
  const segnaVisitato = (a, on = true) => {
    const keys = chiaviDi(a);
    if (on) {
      const entry = { motivo: '', data: new Date().toISOString().slice(0, 10), url: a.url || '', titolo: a.titolo || '' };
      for (const k of keys) visitati[k] = { ...entry };
      marksPush({ op: 'save', kind: 'visitato', keys, entry });
      // Sync visitato→pipeline (punto 10): registra la fase 'visitato'.
      // Fix 1: nonRegredire — se la trattativa è già oltre la fase «visitato»
      // (offerta, risposta, chiuso) il server NON la riporta indietro.
      // Fix 2: la sync parte anche se la pipeline non è ancora caricata
      // (PIPE.loaded falso): la scrittura passa dalla coda seriale, che a sua
      // volta finisce nell'outbox se il server non risponde. Prima la sync si
      // perdeva e l'annuncio restava «visitato» senza riga pipeline.
      // In rimozione (on=false) la pipeline NON si tocca: lo storico resta.
      const pv = { fase: 'visitato', data: entry.data, note: '', url: a.url || '', titolo: a.titolo || '', nonRegredire: true };
      const prevPe = vocePipeline(a);
      const cur = PIPE_FASI.indexOf(prevPe?.fase);
      // Aggiornamento ottimistico della cache locale solo se la fase corrente
      // non è più avanti (altrimenti si mostra un regress che il server rifiuta).
      if (!(cur >= 0 && cur > PIPE_FASI.indexOf('visitato'))) {
        for (const k of keys) PIPE.byKey[k] = { ...(prevPe || {}), ...pv, offerta: prevPe?.offerta || { importo: null, data: '', esito: '' }, storico: prevPe?.storico || [], visitaEsito: prevPe?.visitaEsito || '', updatedAt: Date.now() };
        pipeCacheSave();
      }
      // D55: 'visitato' da una fase lontana (es. 'selezionato') è un salto in
      // avanti → il server lo rifiuta con 409. Il 🏠 resta comunque marcato
      // (registry marks) e resta il fallback di isVisitato; qui si annulla solo
      // lo stato ottimistico e si dice all'utente perché la fase non è avanzata,
      // così la cache locale non resta in contraddizione col server.
      pipePush({ op: 'save', keys, v: pv }).then((res) => {
        if (res.ok || res.status !== 409) return;
        for (const k of keys) { if (prevPe) PIPE.byKey[k] = prevPe; else delete PIPE.byKey[k]; }
        pipeCacheSave();
        openAdsToast(esc(pipeTransizioneMsg(res.body)), 12000);
      });
    } else {
      for (const k of keys) delete visitati[k];
      const u = SC.urlConfrontabile(a.url);
      for (const [k, s] of Object.entries(visitati)) if (u && SC.urlConfrontabile(s.url) === u) delete visitati[k];
      marksPush({ op: 'delete', kind: 'visitato', keys, url: a.url || '' });
    }
    saveVisitati();
    return on;
  };
  const toggleVisitato = (a) => segnaVisitato(a, !isVisitato(a));
  const visitatiCountFor = (portalId) => (portalId === 'colli' ? allColliAds() : allProfileAds()).filter(isVisitato).length;
  // Totale: il registro ha più chiavi per annuncio (id + fonti + URL), quindi il
  // conteggio utile è quello degli annunci realmente presenti nei dati.
  const visitatiCount = () => visitatiCountFor('global') || Object.keys(visitati).length;

  // ------------------------------------------------- accettati 🤝 (D38)
  // Registro SOLA LETTURA creato dal supporter (esito «accetta»
  // delle valutazioni, ponte simmetrico agli scarti agente D37). Evidenzia,
  // NON nasconde: niente cache localStorage, il server è l'unica fonte.
  let accettati = {};
  const isAccettato = (a) => {
    if (!a || typeof a !== 'object') return SC.isMarcato(a, accettati);
    const f = flagsAd(a);
    if (f.accettato === undefined) f.accettato = SC.isMarcato(a, accettati);
    return f.accettato;
  };
  const voceAccettato = (a) => {
    if (!a || typeof a !== 'object') return SC.voceMarcato(a, accettati);
    const f = flagsAd(a);
    if (f.voceAccettato === undefined) f.voceAccettato = SC.voceMarcato(a, accettati);
    return f.voceAccettato;
  };

  // --------------------------------------------- selezione per export selettivo
  // Checkbox per riga + toolbar in topbar. La selezione è effimera (non in
  // localStorage) ma vive TRA LE VISTE dello stesso fronte (D34): SMA + MIC
  // si sommano per un unico invio in valutazione o CSV multi-vista.
  // Chiave = id annuncio, così sopravvive a riordini/filtri/re-render.
  const selectedIds = () => state.selected;
  const isSelected = (a) => selectedIds().has(String(a.id));
  const setSelected = (a, on) => { on ? selectedIds().add(String(a.id)) : selectedIds().delete(String(a.id)); };
  const clearSelection = () => { selectedIds().clear(); };
  const selectionCount = () => selectedIds().size;
  // Selezionati ovunque nel pool del fronte corrente (anche fuori vista).
  const selectedAdsAll = () => {
    const pool = state.profile ? profPool() : state.portal === 'colli' ? (D.colli?.ads || []) : allProfileAds();
    return pool.filter(isSelected);
  };
  // Righe da esportare: tutte le selezionate del fronte (anche di altre viste,
  // D34); senza selezione, l'intera vista corrente (comportamento storico).
  const exportRows = () => (selectionCount() ? selectedAdsAll() : currentRows());

  const isGlobal = () => state.portal === 'global';
  // Vista Scarti: registro dedicato, unico punto in cui gli scartati restano visibili.
  const isScartiView = () => state.view === 'scarti';
  // Gli scarti sono esclusi ovunque tranne nella loro vista (o col toggle attivo).
  const notScartato = (a) => isScartiView() || state.mostraScarti || !isScartato(a);
  // I visitati escono SEMPRE dalle liste operative (non esiste più una vista
// dedicata: sono la fase «Visitato» della pipeline, si vedono col filtro Fase).
  // Per rivederli in tabella c'è il filtro Fase della vista Pipeline.
  const notVisitato = (a) => !isVisitato(a);
  const notNascosto = (a) => isScartiView() || (notScartato(a) && notVisitato(a) && !nonDisponibile(a));
  const rawAds = () => memoDer(derivKey('raw'), () => {
    const ads = isGlobal() ? (D.global?.ads || []) : (D.portals.find((p) => p.id === state.portal)?.ads || []);
    if (isScartiView()) return (D.global?.ads || []).filter(isScartato);
    if (state.mostraScarti) return ads;
    return ads.filter((a) => !isScartato(a) && !isVisitato(a) && !nonDisponibile(a));
  });
  const targetAds = () => memoDer(derivKey('target'), () =>
    rawAds().filter((a) => (isScartiView() || inTarget(a)) && !isAffitto(a)));
  const profileRows = () => profPool().filter((a) => notNascosto(a) && (profPortal() === 'colli' || !isAffitto(a)));
  // Liste operative del flip: oltre al comune, escludono gli stati senza margine.
  const flipAds = () => memoDer(derivKey('flip'), () =>
    targetAds().filter((a) => !statoFlipInutile(a)));
  // Novità: immobili osservati per la prima volta oggi o nei due giorni
  // precedenti (tre date di calendario, in UTC come firstSeen nel ledger).
  const novitaCutoff = () => new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  const novitaIsNuovo = (a) => Boolean(a.ledger?.firstSeen && a.ledger.firstSeen >= novitaCutoff());
  // Selezionati della vista corrente: BIG per esito, SMA per esitoSma.
  const selBigAds = () => memoDer(derivKey('big'), () =>
    flipAds().filter((a) => a.esito === 'Selezionato'));
  const selSmaAds = () => memoDer(derivKey('sma'), () =>
    flipAds().filter((a) => a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato'));
  // MIC (10/12/2026): monolocali, priorità BIG > SMA > MIC.
  const selMicAds = () => memoDer(derivKey('mic'), () =>
    flipAds().filter((a) => a.esito !== 'Selezionato' && a.esitoSma !== 'Selezionato' && a.esitoMic === 'Selezionato'));
  // Profilo che ha preso l'annuncio: stessa priorità BIG > SMA > MIC dei tre
  // helper qui sopra, quindi un annuncio appartiene a UN solo profilo.
  const PROFILI = ['BIG', 'SMA', 'MIC'];
  const profiloDi = (a) => a.esito === 'Selezionato' ? 'BIG' : a.esitoSma === 'Selezionato' ? 'SMA' : a.esitoMic === 'Selezionato' ? 'MIC' : '';
  const profiloBadge = (cat) => badge(cat, cat === 'BIG' ? 'verde' : cat === 'SMA' ? 'info' : 'giallo');

  // ------------------------------------------------------------- colonne
  function col(key, label, render, sortVal, numeric) { return { key, label, render, sortVal, numeric }; }

  // ------------------------------------------------- verifica duplicati (D48)
  // Il build fonde i duplicati a 0.75 con core/dedup.mjs e nel payload
  // `global.ads` resta solo il vincitore del cluster: i gemelli sconfitti non
  // sono più interrogabili. Qui il confronto si RICALCOLA nel browser con il
  // gemello UMD (core/dup-core.js) sul corpus completo che il payload porta
  // già con sé (444 vincitori + 1444 annunci grezzi per-portale).
  //
  // Due livelli, per non pagare il costo dove non serve:
  //  · badge in tabella  → `sospetti()` sui soli VINCITORI (~0,5 s, una volta)
  //  · pannello dettaglio → `candidatiDi()` sul corpus INTERO (~0,2 s per
  //    annuncio, solo quando l'operatore apre davvero il dettaglio)
  // I gemelli che il build ha GIÀ fuso (payload.fonti) sono esclusi: quelli
  // sono una decisione presa, non un dubbio da riaprire.
  const dupState = { corpus: null, vincitori: null, sospetti: null, stamp: null, portale: '', n: 0 };

  function dupPool(tutto) {
    if (!DUP) return null;
    const stamp = window.RADAR_DATA?.generatedAt || '';
    if (dupState.stamp !== stamp) {
      dupState.stamp = stamp;
      const corpus = DUP.corpus(window.RADAR_DATA);
      dupState.corpus = corpus;
      dupState.vincitori = corpus.filter((a) => a._fonte === 'global');
      dupState.sospetti = null;
    }
    return tutto ? dupState.corpus : dupState.vincitori;
  }
  function dupSospetti() {
    if (!DUP) return {};
    if (dupState.sospetti) return dupState.sospetti;
    const pool = dupPool(false);
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    dupState.sospetti = DUP.sospetti(pool);
    dupState.n = Object.keys(dupState.sospetti).length;
    dupState.portale = '';
    // Misura lasciata nel title del badge: se un giorno il corpus cresce e il
    // calcolo supera il secondo, si vede subito da qui senza profiler.
    dupState.ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
    return dupState.sospetti;
  }
  const dupKey = (a) => `${a.portale}:${a.id}`;
  // Candidati di un annuncio: dal corpus intero, così emergono anche i gemelli
  // che il build ha scartato e che quindi non compaiono in nessuna vista.
  function dupCandidati(a) {
    if (!DUP) return [];
    const pool = dupPool(true);
    const target = pool.find((x) => dupKey(x) === dupKey(a)) || DUP.normalizzaAd(a, 'global');
    return DUP.candidatiDi(target, pool);
  }

  function dupCol() {
    if (!DUP) return null;
    return col('dup', 'Dup', (a) => {
      const c = (dupSospetti()[dupKey(a)] || [])[0];
      if (!c || c.punteggio < DUP.SOGLIA_BADGE) return '';
      const pct = Math.round(c.punteggio * 100);
      const cls = c.punteggio >= DUP.SOGLIA_BUILD ? 'rosso' : 'giallo';
      const nome = portalName(c.ad.portale);
      return `<button type="button" class="badge ${cls} dup-badge" data-dup="${esc(a.id)}" title="Possibile duplicato: ${esc(c.ad.titolo || '')} (${esc(nome)}) — punteggio ${pct}%. Apri il dettaglio per il confronto.">⚠ ${pct}%</button>`;
    }, (a) => (dupSospetti()[dupKey(a)] || [])[0]?.punteggio ?? null, true);
  }

  // Pannello del dettaglio: i motivi diventano badge leggibili, così la
  // segnalazione è verificabile e non un numero calato dall'alto.
  function dupHtml(a) {
    if (!DUP) return '';
    const cand = dupCandidati(a);
    const pool = dupPool(true), target = pool.find((x) => dupKey(x) === dupKey(a)) || DUP.normalizzaAd(a, 'global');
    const known = new Set(target.fontiChiavi.filter((k) => k !== dupKey(target))).size;
    const summary = known ? 'Gia raggruppato con altri ' + known + ' annunci. ' : '';
    const check = '<button type="button" class="btn-ghost-sm" data-dup-check>Verifica duplicati</button>';
    if (!cand.length) return '<h4>Duplicati</h4><div class="motiv">' + esc(summary) + 'Nessun ulteriore duplicato sospetto nei dati disponibili.</div>' + check;
    const riga = (c) => {
      const ad = c.ad;
      const pct = Math.round(c.punteggio * 100);
      const cls = c.punteggio >= DUP.SOGLIA_BUILD ? 'rosso' : 'giallo';
      const det = (c.motivi || []).slice(0, 6).map((m) => `<span class="badge ${m.contro ? 'rosso' : m.forte ? 'verde' : 'info'}" title="${m.contro ? 'indizio contrario' : m.forte ? 'prova forte' : 'indizio'}">${esc(m.t)}</span>`).join(' ');
      const dati = [eur(ad.prezzo), ad.superficieMq != null ? ad.superficieMq + ' m²' : '', ad.camere != null ? ad.camere + ' cam' : '', ad.comune].filter(Boolean).map(esc).join(' · ');
      // Dettaglio esteso inline: serve a decidere senza cambiare vista (il
      // candidato può essere un annuncio scartato, assente da ogni tabella).
      const esteso = [
        ad.indirizzo ? `indirizzo: <b>${esc(ad.indirizzo)}</b>` : '',
        ad.zona ? `zona: <b>${esc(ad.zona)}</b>` : '',
        ad.piano ? `piano: <b>${esc(ad.piano)}</b>` : '',
        ad.locali != null ? `locali: <b>${ad.locali}</b>` : '',
        ad.agenzia ? `agenzia: <b>${esc(ad.agenzia)}</b>` : '',
        ad.descrizione ? `<div class="dup-descr">${esc(String(ad.descrizione).slice(0, 400))}${String(ad.descrizione).length > 400 ? '…' : ''}</div>` : '',
      ].filter(Boolean).join('<br>');
      return `<div class="dup-row">
        <div class="dup-head"><span class="badge ${cls}">⚠ ${pct}%</span> <b>${esc(portalName(ad.portale))}</b> <a class="id-link" href="${esc(ad.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(shortId(ad.id))}</a></div>
        <div class="dup-tit">${esc(ad.titolo || '')}</div>
        <div class="motiv">${dati}</div>
        <div class="dup-motivi">${det}</div>
        <button type="button" class="btn-ghost-sm" data-dup-more="1">Mostra i dati →</button>
        <div class="dup-more hidden motiv">${esteso || 'Nessun altro dato disponibile.'}</div>
      </div>`;
    };
    return `<h4>Possibili duplicati <span class="badge info" title="Confronto ricalcolato nel browser con le stesse regole del build (core/dedup.mjs), su tutto il corpus: ${dupState.corpus?.length || 0} annunci inclusi quelli già scartati">${cand.length}</span></h4>
      <p class="motiv">${esc(summary)}</p>${check}<div class="dup-list">${cand.slice(0, 3).map(riga).join('')}</div>`;
  }

  // Read-only classification. A plan always checks each destination directly
  // against a marked source; similarities never propagate through a chain.
  function dupAdWithSources(ad) {
    const raw = ad._raw || ad;
    return { ...raw, fonti: (ad.fontiChiavi || []).map((key) => {
      const i = key.indexOf(':'); return { portale: key.slice(0, i), id: key.slice(i + 1) };
    }).concat(raw.fonti || []) };
  }
  function dupMark(ad) {
    const raw = dupAdWithSources(ad);
    // qui serve anche la CHIAVE trovata (non la sola entry): il piano di
    // scarto cita `mark.chiave` e il motivo originale dell'entry.
    const rejected = SC.voceMarcato(raw, scarti);
    if (rejected) return { ...rejected, kind: 'scarto' };
    const visited = SC.voceMarcato(raw, visitati);
    return visited ? { ...visited, kind: 'visitato' } : null;
  }
  function dupPairKey(a, b) { return [dupKey(a), dupKey(b)].sort().join('|'); }
  function dupIdentityProof(a, b) {
    const proof = DUP.verificaIdentita(a, b);
    if (typeof dupReview === 'undefined') return proof;
    const pair = dupReview.aiRows?.find((r) => [r.aKey, r.bKey].sort().join('|') === dupPairKey(a, b));
    if (pair && ['conflict', 'disagreement', 'different'].includes(pair.summary)) {
      return { ...proof, comprovata: false, conflitti: [...proof.conflitti, 'Giudizi AI contrari o discordanti'] };
    }
    if (!proof.comprovata && !proof.conflitti.length && pair && dupReview.aiAccepted.has(dupPairKey(a, b))
      && ['agreement', 'single-positive'].includes(pair.summary)) {
      return { ...proof, comprovata: true, prove: ['Identita confermata dall\'operatore dopo confronto AI; verifica ' + dupReview.aiJobId,
        ...[pair.alibaba, pair.openai].filter((r) => r.status === 'ok').map((r) => r.model + ': ' + r.evidence.join('; '))] };
    }
    return proof;
  }
  function dupAiHtml() {
    const ai = dupReview.aiStatus;
    const providers = [['alibaba', 'Alibaba decision-model'], ['openai', 'OpenAI / Codex con ChatGPT']].map(([key, title]) => {
      const p = ai?.providers?.[key];
      return `<div><b>${title}</b> ${badge(p?.available && ai.online ? 'Disponibile' : 'Non disponibile', p?.available && ai.online ? 'verde' : 'giallo')}`
        + `<span class="motiv">${esc(p?.message || (!ai?.online ? 'Processo AI locale non collegato.' : p?.model || ''))}</span></div>`;
    }).join('');
    const labels = { agreement: 'I due modelli concordano', 'single-positive': 'Un giudizio favorevole: conferma umana richiesta',
      disagreement: 'Giudizi discordanti', different: 'I modelli indicano immobili diversi', conflict: 'Contraddizioni: non propagare lo scarto', uncertain: 'Dati insufficienti o giudizio incerto' };
    const verdictHtml = (label, r) => `<div class="dup-ai-verdict"><b>${label}</b> ${badge(r.status !== 'ok' ? r.status === 'unavailable' ? 'Non configurato' : 'Errore' : r.sameProperty == null ? 'Dati insufficienti' : r.sameProperty ? 'Stesso immobile' : 'Immobile diverso', r.status === 'ok' && r.sameProperty ? 'verde' : 'info')}`
      + `<div class="motiv">${esc(r.model)}${r.confidence != null ? ' \u00b7 fiducia dichiarata ' + Math.round(r.confidence * 100) + '%' : ''}</div>`
      + `<div class="motiv">${esc(r.message || r.evidence.join('; ') || 'Nessuna prova concreta restituita.')}</div>`
      + (r.contradictions.length ? `<div class="dup-conflict">${esc(r.contradictions.join('; '))}</div>` : '') + '</div>';
    const rows = dupReview.aiRows.map((r, i) => {
      const other = dupPool(true).find((a) => dupKey(a) === r.bKey);
      if (!other) return '';
      const proof = DUP.verificaIdentita(dupReview.target, other);
      const canConfirm = !proof.comprovata && !proof.conflitti.length && ['agreement', 'single-positive'].includes(r.summary);
      return `<article class="dup-row"><div class="dup-head"><b>${esc(other.titolo)}</b> ${badge(labels[r.summary] || 'Da verificare', canConfirm ? 'giallo' : 'info')}</div>`
        + `${dupMarkHtml(other)}<div class="motiv">${dupDataLine(other)}</div>`
        + `<details class="dup-description"><summary>Confronta descrizione e indirizzo</summary><p>${esc(DUP.indirizzoVerifica(other).text)}\n${esc(other.descrizione)}</p></details>`
        + `<div class="dup-ai-grid"><div class="dup-ai-verdict"><b>Deterministico</b><div class="motiv">${esc(proof.comprovata ? proof.prove.join('; ') : proof.conflitti.join('; ') || 'Identita non comprovata dalle sole regole.')}</div></div>`
        + verdictHtml('Alibaba', r.alibaba) + verdictHtml('OpenAI / Codex', r.openai) + '</div>'
        + (canConfirm ? `<label class="dup-proposal"><input type="checkbox" data-dup-ai-confirm="${i}"${dupReview.aiAccepted.has(dupPairKey(dupReview.target, other)) ? ' checked' : ''}><span>Ho confrontato le prove e confermo che si tratta dello stesso immobile</span></label>` : '') + '</article>';
    }).join('');
    return `<section class="dup-ai"><h3>Approfondimento AI</h3><div class="dup-ai-providers">${providers}</div>`
      + '<p class="motiv">Confronta fino a 3 coppie, includendo candidati sotto la soglia delle regole. Usa la quota Codex del tuo account ChatGPT; riutilizza i risultati sui dati invariati. Ogni modello mantiene il proprio giudizio.</p>'
      + `<button type="button" class="crm-primary${dupReview.aiBusy ? ' is-busy' : ''}" id="dup-ai-start"${dupReview.aiBusy ? ' disabled aria-busy="true"' : ''}>${dupReview.aiBusy ? 'Analisi AI in corso...' : 'Analizza con gli strumenti AI disponibili'}</button>`
      + `<p class="motiv" role="status" aria-live="polite">${esc(dupReview.aiMessage || '')}</p><div class="dup-list">${rows}</div></section>`;
  }
  function dupBindAi() {
    $('#dup-ai-start')?.addEventListener('click', dupAiStart);
    $('#dup-body').querySelectorAll('[data-dup-ai-confirm]').forEach((el) => el.addEventListener('change', () => {
      const row = dupReview.aiRows[Number(el.dataset.dupAiConfirm)];
      const pairKey = [row.aKey, row.bKey].sort().join('|');
      if (el.checked) dupReview.aiAccepted.add(pairKey); else dupReview.aiAccepted.delete(pairKey);
      dupRenderReview('Identita aggiornata dopo il confronto AI: controlla le proposte di scarto.');
    }));
  }
  function dupAiUpdateRegion() {
    const region = $('#dup-ai-region');
    if (!region || !dupReview.target) return;
    region.innerHTML = dupAiHtml(); dupBindAi(); dupUpdateApply();
  }
  async function dupAiStart() {
    if (!dupReview.target || dupReview.aiBusy || dupReview.busy) return;
    const epoch = dupReview.epoch;
    dupReview.aiBusy = true; dupReview.aiMessage = 'Accodamento della verifica. Nessuno scarto viene eseguito.';
    dupReview.aiAccepted.clear(); dupReview.aiRows = []; dupReview.aiJobId = null;
    dupRenderReview('Analisi AI accodata: attendi i giudizi prima di selezionare gli scarti.');
    $('#dup-close')?.focus();
    const res = await apiFetch('/api/duplicates', { method: 'POST', body: JSON.stringify({ action: 'start', key: dupKey(dupReview.target), stamp: D.generatedAt }) });
    if (epoch !== dupReview.epoch || !dupReview.target) return;
    if (!res.ok || !res.body?.job) {
      dupReview.aiBusy = false; dupReview.aiMessage = res.body?.error || 'Analisi AI non raggiungibile. Verifica che il processo locale sia avviato.';
      dupAiUpdateRegion(); return;
    }
    dupReview.aiJobId = res.body.job.id;
    dupAiReceive(res.body.job, epoch, res.body.cached);
  }
  function dupAiReceive(job, epoch, cached = false) {
    if (epoch !== dupReview.epoch || !dupReview.target) return;
    if (job.state === 'done') {
      dupReview.aiBusy = false; dupReview.aiRows = job.result || [];
      dupReview.aiMessage = job.pairCount ? (cached ? 'Risultati riutilizzati dalla cache.' : 'Confronto AI completato. Verifica prove e differenze prima di confermare l\'identita.') : 'Nessun ulteriore candidato adatto: gli annunci gia raggruppati sono esclusi dalle chiamate AI.';
      const existing = new Set([dupKey(dupReview.target), ...dupReview.report.raggruppati.map((r) => r.chiave), ...dupReview.report.comprovati.map((r) => r.chiave), ...dupReview.report.sospetti.map((r) => r.chiave), ...dupReview.report.indirizzo.map((r) => r.chiave)]);
      for (const row of dupReview.aiRows) {
        if (existing.has(row.bKey)) continue;
        const ad = dupPool(true).find((a) => dupKey(a) === row.bKey);
        if (ad) dupReview.report.sospetti.push({ ad, chiave: row.bKey, punteggio: row.deterministic.score, verifica: DUP.verificaIdentita(dupReview.target, ad) });
      }
      dupRenderReview('Risultati AI disponibili. Le proposte richiedono identita verificata e conferma esplicita.');
      return;
    }
    if (job.state === 'error') { dupReview.aiBusy = false; dupReview.aiMessage = 'La verifica AI e scaduta. Riprova.'; dupAiUpdateRegion(); return; }
    dupReview.aiMessage = job.state === 'running' ? 'Confronto dei modelli in corso. Puoi chiudere la finestra e riprendere la stessa verifica in seguito.' : 'Richiesta in coda al processo locale.';
    dupAiUpdateRegion();
    clearTimeout(dupReview.aiTimer);
    dupReview.aiTimer = setTimeout(async () => {
      if (epoch !== dupReview.epoch || !dupReview.target) return;
      const res = await apiFetch('/api/duplicates?id=' + encodeURIComponent(job.id));
      if (epoch !== dupReview.epoch || !dupReview.target) return;
      if (!res.ok || !res.body?.job) { dupReview.aiBusy = false; dupReview.aiMessage = 'Aggiornamento AI interrotto. Riapri la verifica per riprendere il risultato salvato.'; dupAiUpdateRegion(); return; }
      dupAiReceive(res.body.job, epoch);
    }, 2000);
  }

  function dupDiscardPlan(report) {
    const ads = [report.target, ...report.raggruppati.map((r) => r.ad), ...report.comprovati.map((r) => r.ad), ...report.sospetti.map((r) => r.ad), ...report.indirizzo.map((r) => r.ad)];
    const sources = ads.map((ad) => ({ ad, mark: dupMark(ad) })).filter((s) => s.mark);
    const plan = [], used = new Set();
    for (const ad of ads) {
      if (dupMark(ad)) continue;
      const keys = SC.chiaviAd(dupAdWithSources(ad));
      if (!keys.length || keys.some((k) => used.has(k))) continue;
      for (const source of sources) {
        const proof = dupIdentityProof(source.ad, ad);
        if (!proof.comprovata) continue;
        const mark = source.mark, oldPrice = Number(mark.entry.prezzo);
        if (mark.kind === 'scarto' && (mark.entry.categorie || []).includes('prezzo')
          && oldPrice > 0 && ad.prezzo > 0 && ad.prezzo <= oldPrice * 0.9) continue;
        const state = mark.kind === 'scarto' ? 'scartato' : 'visitato';
        const reason = `Duplicato comprovato di ${dupKey(source.ad)} gia ${state}${mark.entry.data ? ' il ' + mark.entry.data : ''}.`
          + (mark.chiave !== dupKey(source.ad) ? ' Stato registrato su ' + mark.chiave + '.' : '')
          + ' Prove: ' + proof.prove.join('; ') + '.'
          + (mark.entry.motivo ? ' Motivo originale: ' + mark.entry.motivo : '');
        plan.push({ ad, keys, source, proof, reason, categorie: ['duplicato', ...(mark.kind === 'scarto' ? mark.entry.categorie || [] : [])],
          fingerprint: JSON.stringify([keys, source.mark.chiave, source.mark.kind, source.mark.entry, proof.prove]) });
        keys.forEach((k) => used.add(k));
        break;
      }
    }
    return plan;
  }
  const dupReview = { target: null, report: null, plan: [], ready: false, busy: false, loading: false, epoch: 0, focus: null, aiStatus: null, aiRows: [], aiAccepted: new Set(), aiJobId: null, aiBusy: false, aiMessage: '', aiTimer: null };
  function dupDataLine(ad) {
    return [eur(ad.prezzo), ad.superficieMq != null ? ad.superficieMq + ' m\u00b2' : '',
      ad.camere != null ? ad.camere + (ad.camere === 1 ? ' camera' : ' camere') : '', ad.piano ? (/piano/i.test(ad.piano) ? ad.piano : 'Piano ' + ad.piano) : '', ad.comune]
      .filter(Boolean).map(esc).join(' \u00b7 ');
  }
  function dupMarkHtml(ad) {
    const mark = dupMark(ad);
    if (!mark) return '<span class="badge info">Da valutare</span>';
    const label = mark.kind === 'scarto' ? 'Gia scartato' : 'Gia visitato';
    return `<span class="badge ${mark.kind === 'scarto' ? 'rosso' : 'info'}">${label}</span>`
      + `<div class="motiv">${esc(mark.entry.data || '')}${mark.entry.motivo ? ' \u00b7 ' + esc(mark.entry.motivo) : ''}</div>`;
  }
  function dupReviewCard(row) {
    const ad = row.ad, proof = row.verifica;
    const link = /^https?:\/\//i.test(ad.url || '')
      ? `<a href="${esc(ad.url)}" target="_blank" rel="noopener">Apri annuncio \u2197</a>` : '';
    const signals = [...proof.prove.map((t) => badge(t, 'verde')), ...proof.conflitti.map((t) => badge(t, 'rosso'))];
    if (!signals.length) signals.push(badge(proof.stessoIndirizzo ? 'Stesso indirizzo: identita da verificare' : 'Somiglianza da verificare', 'giallo'));
    return `<article class="dup-row"><div class="dup-head"><b>${esc(portalName(ad.portale))}</b> ${esc(shortId(ad.id))}`
      + ` <span class="badge info" title="Indice di somiglianza, non probabilita di identita">Somiglianza ${Math.round(row.punteggio * 100)}%</span></div>`
      + `<div class="dup-tit">${esc(ad.titolo)}</div>${dupMarkHtml(ad)}<div class="motiv">${dupDataLine(ad)}</div>`
      + `<div class="motiv">${esc(DUP.indirizzoVerifica(ad).text || 'Indirizzo non dichiarato')}</div>`
      + `<div class="dup-motivi">${signals.join(' ')}</div>`
      + `<details class="dup-description"><summary>Confronta descrizione</summary><p>${esc(ad.descrizione || 'Descrizione non disponibile')}</p></details>${link}</article>`;
  }
  function dupRenderReview(message = '') {
    if (!dupReview.target) return;
    const report = dupReview.report, plan = dupDiscardPlan(report);
    dupReview.plan = plan;
    const group = (title, rows, open) => !rows.length ? '' : `<details class="dup-group"${open ? ' open' : ''}><summary>${esc(title)} <span class="badge info">${rows.length}</span></summary>`
      + (rows.length ? `<div class="dup-list">${rows.map(dupReviewCard).join('')}</div>` : '<p class="motiv">Nessun candidato in questo gruppo.</p>') + '</details>';
    const proposals = plan.map((item, i) => `<label class="dup-proposal"><input type="checkbox" data-dup-discard="${i}">`
      + `<span><b>Scarta: ${esc(item.ad.titolo || item.ad.id)}</b><span class="motiv">${esc(portalName(item.ad.portale))} \u00b7 ${dupDataLine(item.ad)}</span>`
      + `<span class="motiv">Riscontro: ${esc(dupKey(item.source.ad))}, gia ${item.source.mark.kind === 'scarto' ? 'scartato' : 'visitato'}.</span>`
      + `<span class="motiv">${esc(item.proof.prove.join('; '))}</span></span></label>`).join('');
    const hasMarked = [report.target, ...report.raggruppati.map((r) => r.ad), ...report.comprovati.map((r) => r.ad), ...report.sospetti.map((r) => r.ad), ...report.indirizzo.map((r) => r.ad)].some(dupMark);
    const applySection = `<section class="dup-apply"><h3>Scarti proposti</h3><p class="motiv">Seleziona le copie da scartare. L'annuncio gia visitato o scartato conserva il suo stato e la sua trattativa.</p>`
      + (proposals || `<p class="motiv">${hasMarked ? 'Nessuno scarto propagabile: le copie sono gia gestite, le prove non bastano oppure il prezzo e sceso rispetto allo scarto originale.' : 'Nessun candidato risulta gia scartato o visitato.'}</p>`)
      + `<button type="button" class="crm-primary" id="dup-apply" disabled>Seleziona le copie da scartare</button></section>`;
    $('#dup-modal-title').textContent = 'Verifica duplicati';
    $('#dup-body').innerHTML = `<section class="dup-reference"><span class="badge info">Annuncio in esame</span><h3>${esc(report.target.titolo)}</h3>`
      + `<div>${dupDataLine(report.target)}</div>${dupMarkHtml(report.target)}`
      + `<p class="motiv">${report.raggruppati.length ? 'Gia raggruppato con altri ' + report.raggruppati.length + ' annunci.' : 'Nessun altro annuncio gia raggruppato.'} `
      + `${report.comprovati.length + report.sospetti.length} ulteriori candidati.</p>`
      + `<details class="dup-description"><summary>Descrizione dell'annuncio in esame</summary><p>${esc(report.target.descrizione || 'Descrizione non disponibile')}</p></details></section>`
      + `<p class="dup-review-status motiv" role="status" aria-live="polite">${esc(message || (dupReview.ready ? 'Stati aggiornati dal server. La verifica non modifica gli annunci.' : 'Verifica degli stati sul server in corso...'))}</p>`
      + group('Identita comprovata', report.comprovati, true) + group('Sospetti da verificare', report.sospetti, true)
      + group('Corrispondenze di indirizzo', report.indirizzo, true) + group('Gia raggruppati', report.raggruppati, !report.comprovati.length && !report.sospetti.length && !report.indirizzo.length)
      + `<div id="dup-ai-region">${dupAiHtml()}</div>` + applySection + '<button type="button" class="btn-ghost-sm" id="dup-refresh">Ricalcola verifica e stati</button>';
    $('#dup-body').scrollTop = 0;
    dupBindAi();
    $('#dup-body').querySelectorAll('[data-dup-discard]').forEach((el) => el.addEventListener('change', dupUpdateApply));
    $('#dup-apply').addEventListener('click', dupApplyDiscards);
    $('#dup-refresh').disabled = dupReview.busy || dupReview.loading;
    setButtonProgress($('#dup-refresh'), Boolean(dupReview.loading));
    $('#dup-refresh').addEventListener('click', () => dupReviewOpen(dupReview.target._raw || dupReview.target));
  }
  function dupUpdateApply() {
    const n = $('#dup-body').querySelectorAll('[data-dup-discard]:checked').length, button = $('#dup-apply');
    if (!button) return;
    button.disabled = !n || !dupReview.ready || dupReview.busy || dupReview.loading || dupReview.aiBusy;
    setButtonProgress(button, dupReview.busy);
    button.textContent = n ? `Conferma scarto di ${n} ${n === 1 ? 'copia' : 'copie'}` : 'Seleziona le copie da scartare';
  }
  async function dupRefreshMarks() {
    for (let attempt = 0; attempt < 3; attempt++) {
      const queue = MARKS.queue;
      await queue;
      if (outboxCount() || SYNC.authRequired) return false;
      const res = await marksFetch('');
      if (queue !== MARKS.queue) continue;
      if (!res.ok || !res.body?.registri) return false;
      applyRegistri(res.body.registri);
      MARKS.loaded = true; MARKS.failed = false;
      return true;
    }
    return false;
  }
  async function dupReviewOpen(ad) {
    if (!DUP || dupReview.busy || dupReview.loading) return;
    dupReview.focus ||= document.activeElement;
    const epoch = ++dupReview.epoch;
    clearTimeout(dupReview.aiTimer);
    dupReview.aiRows = []; dupReview.aiAccepted.clear(); dupReview.aiBusy = false; dupReview.aiJobId = null; dupReview.aiMessage = '';
    const pool = dupPool(true), target = pool.find((a) => dupKey(a) === dupKey(ad)) || DUP.normalizzaAd(ad, 'global');
    dupReview.target = target; dupReview.ready = false;
    dupReview.loading = true;
    dupReview.report = DUP.verificaDi(target, pool);
    dupRenderReview();
    document.body.classList.add('dup-open');
    $('#dup-modal').classList.remove('hidden');
    $('#dup-close')?.focus();
    try {
      const [fresh, ai] = await Promise.all([dupRefreshMarks(), apiFetch('/api/duplicates')]);
      if (epoch !== dupReview.epoch || !dupReview.target) return;
      dupReview.ready = fresh;
      dupReview.loading = false;
      dupReview.aiStatus = ai.ok ? ai.body : null;
      dupRenderReview(fresh ? '' : 'Stati non verificabili ora. Consulta i confronti e riprova dopo la sincronizzazione: gli scarti proposti sono disabilitati.');
    } catch {
      if (epoch !== dupReview.epoch) return;
      dupReview.loading = false;
      if (dupReview.target) dupRenderReview('Impossibile aggiornare gli stati. Riprova: nessuno scarto eseguito.');
    } finally {
      // Anche se la modale è stata chiusa durante il caricamento (epoch cambiato),
      // loading va azzerato: altrimenti ogni apertura successiva uscirebbe al guard.
      if (epoch === dupReview.epoch) dupReview.loading = false;
    }
  }
  async function dupApplyDiscards() {
    if (!dupReview.ready || dupReview.busy || dupReview.loading || dupReview.aiBusy) return;
    const selected = [...$('#dup-body').querySelectorAll('[data-dup-discard]:checked')].map((el) => dupReview.plan[Number(el.dataset.dupDiscard)]).filter(Boolean);
    if (!selected.length) return;
    dupReview.busy = true; dupUpdateApply();
    $('#dup-refresh').disabled = true;
    const status = $('#dup-body .dup-review-status'); status.textContent = 'Ricontrollo degli stati prima dello scarto...';
    try {
      const fresh = await dupRefreshMarks();
      if (!fresh) { dupReview.ready = false; dupRenderReview('Stati non aggiornabili: nessuno scarto eseguito. Riprova dopo la sincronizzazione.'); return; }
      const current = dupDiscardPlan(dupReview.report);
      if (selected.some((item) => !current.some((next) => next.fingerprint === item.fingerprint))) {
        dupRenderReview('Gli stati sono cambiati: controlla di nuovo le proposte e seleziona le copie da scartare. Nessuno scarto eseguito.'); return;
      }
      const results = [];
      for (const item of selected) results.push(await scartaAd(dupAdWithSources(item.ad), item.reason, item.categorie));
      render();
      const synced = results.every((r) => r?.ok);
      dupRenderReview(synced ? `${selected.length} copie scartate e sincronizzate. Motivo e riferimento salvati.`
        : 'Scarti salvati localmente e in attesa di sincronizzazione. Controlla il banner di stato.');
      marksBanner();
    } catch {
      dupRenderReview('Operazione interrotta. Controlla gli stati e il banner di sincronizzazione prima di riprovare.');
    } finally {
      dupReview.busy = false;
      dupUpdateApply();
      const refresh = $('#dup-refresh');
      if (refresh) { refresh.disabled = dupReview.loading || dupReview.busy; setButtonProgress(refresh, Boolean(dupReview.loading)); }
    }
  }

  // Date dichiarate dal portale: non usare firstSeen/lastSeen del radar.
  function annuncioDate(a, field) {
    const iso = String(a[field] || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const date = new Date(iso + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
  }
  function annuncioDateCell(a, field) {
    const iso = annuncioDate(a, field);
    return iso ? `<time datetime="${iso}">${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}</time>`
      : '<span class="motiv" title="Data non disponibile dal portale">n/d</span>';
  }
  function dateCols() {
    return [
      col('pub', 'Data inserimento', (a) => annuncioDateCell(a, 'pubblicatoIl'), (a) => annuncioDate(a, 'pubblicatoIl')),
      col('aggiornatoIl', 'Ultima modifica', (a) => annuncioDateCell(a, 'aggiornatoIl'), (a) => annuncioDate(a, 'aggiornatoIl')),
    ];
  }
  function haSelezioneUmana(a) {
    if (isAccettato(a)) return true;
    const entry = vocePipeline(a);
    // Il profilo automatico BIG/SMA/MIC non implica una valutazione umana.
    const inTrattativa = entry && (entry.origine || 'manuale') === 'manuale'
      && PIPE_FASI.indexOf(entry.fase) >= PIPE_FASI.indexOf('contattato');
    return Boolean(inTrattativa);
  }
  function selezionatoBadge(a) {
    const va = isAccettato(a) ? voceAccettato(a)?.entry : null;
    if (va) return `<span class="badge verde" title="Selezionato dal supporter il ${esc(va.data || '?')}${va.motivo ? ' — ' + esc(va.motivo) : ''}">🤝 selezionato</span> `;
    return haSelezioneUmana(a) ? badge('Selezionato', 'verde') + ' ' : '';
  }
  function baseCols() {
    return [
      col('id', 'Annuncio', (a) => {
        const l = a.ledger;
        const flags = selezionatoBadge(a) + mortoBadge(a) + (l?.nuovo ? badge('NUOVO', 'verde') + ' ' : '') + (l?.ribassatoOggi ? badge('RIBASSATO', 'giallo') + ' ' : '');
        const obs = l?.giorniOsservati > 0 ? ` title="Visto dal radar dal ${esc(l.firstSeen)} (${l.giorniOsservati} gg)"` : '';
        return `${flags}<a class="id-link" href="${esc(a.urlOrigine || a.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()"${obs || ` title="${esc(a.id)}"`}>${esc(shortId(a.id))}</a>`;
      }, (a) => a.id),
      col('titolo', 'Titolo', (a) => esc(a.titolo), (a) => a.titolo),
      col('zona', 'Zona', (a) => esc(subzona(a.zona) || a.zona), (a) => subzona(a.zona)),
      col('prezzo', 'Prezzo', (a) => eur(a.prezzo), (a) => a.prezzo, true),
      col('pmq', '€/m²', (a) => num(pmq(a)), (a) => pmq(a), true),
      col('mq', 'm²', (a) => num(a.superficieMq), (a) => a.superficieMq, true),
      col('camere', 'Camere', (a) => camereCell(a), (a) => a.camere ?? a.camereAI, true),
      col('stato', 'Stato', (a) => esc(a.stato) + (a.fonteStato ? ` <span class="badge info" title="${esc(a.fonteStato)}">AI</span>` : ''), (a) => a.stato),
      col('piano', 'Piano', (a) => esc(a.pianoSolo ?? a.piano), (a) => a.pianoSolo ?? a.piano),
      ...dateCols(),
    ];
  }
  // Camere: dato portale in chiaro; se manca, il valore verificato dall'AI
  // (registro ai-residui.json, conf ≥ soglia) con badge e fonte nel tooltip.
  function camereCell(a) {
    if (a.camere != null) return num(a.camere);
    if (a.camereAI != null) return `${num(a.camereAI)} <span class="badge info" title="Verificate dall'AI sul testo (conf ${a.camereAIConfidenza ?? '?'}) — registro ai-residui.json">AI</span>`;
    return '';
  }
  function fonteCol() {
    return col('fonti', 'Portali', (a) => {
      const fs = a.fonti || [{ portale: a.portale }];
      const names = fs.map((f) => portalName(f.portale));
      const cls = fs.length > 1 ? 'info' : '';
      return `<span class="badge ${cls}" title="${esc(names.join(', '))}">${fs.length > 1 ? '★ ' : ''}${esc(names[0] || '')}${fs.length > 1 ? ' +' + (fs.length - 1) : ''}</span>`;
    }, (a) => (a.fonti?.length || 1), true);
  }

  // ------------------------------------------- motivi di esclusione automatica
  // Etichette leggibili dei codici stabili di core/reason-codes.mjs. Il campo
  // reasonCodes arriva già dai dati: qui si traduce per la tabella e per il
  // filtro, senza duplicare la logica di classificazione del valutatore.
  const MOTIVI_AUTO = {
    'distanza-o-area': { label: 'Coordinate assenti / fuori area', corto: 'fuori area' },
    'min-superficie': { label: 'Superficie sotto soglia' },
    'camere-min-max': { label: 'Camere fuori profilo' },
    'camere-precedenza': { label: 'Camere da verificare' },
    'camera-non-separata': { label: 'Camera non separata' },
    'bilocale-convertibile': { label: 'Bilocale non convertibile' },
    'min-locali': { label: 'Locali insufficienti' },
    'non-residenziale': { label: 'Non residenziale' },
    'ipotetico-residenziale': { label: 'Residenziale solo ipotetico' },
    'stato-flip-inutile': { label: 'Nessun margine (già ristrutturato)' },
    'piano-alto-no-ascensore': { label: 'Piano alto senza ascensore' },
    'seminterrato': { label: 'Seminterrato' },
    'nuda-proprieta': { label: 'Nuda proprietà' },
    'locato': { label: 'Immobile locato' },
    'quota-parziale': { label: 'Quota parziale / usufrutto' },
    'asta': { label: 'Asta giudiziaria' },
    'abitabilita-negata': { label: 'Abitabilità negata' },
    'no-residenza': { label: 'Residenza non consentita' },
    'demolizione': { label: 'Da demolire' },
    'prezzo-nota': { label: 'Prezzo non verificabile' },
    'tetto-prezzo': { label: 'Prezzo sopra il tetto' },
    'scheda-valutabile': { label: 'Descrizione assente' },
    'comune-whitelist': { label: 'Comune non ammesso' },
    'comune-contraddetto': { label: 'Comune contraddetto' },
    'comune-fuori-testo': { label: 'Comune fuori dal testo' },
    'provincia-fuori': { label: 'Provincia fuori' },
    'estero': { label: 'Immobile all\'estero' },
    'zona-esclusa': { label: 'Zona esclusa' },
    'localita-fuori-mano': { label: 'Località esclusa' },
    'poi-rank': { label: 'POI insufficienti' },
  };
  const motivoAutoLabel = (codice) => MOTIVI_AUTO[codice]?.label
    || (String(codice).startsWith('non-mappata:') ? 'Altro (non classificato)' : String(codice));
  // Opzioni del filtro «Motivo»: i codici presenti nelle righe della vista,
  // ordinati per frequenza (il più frequente è il primo che interessa).
  function motiviAutoOptions(lista, codici) {
    const conta = new Map();
    for (const a of lista) {
      for (const c of (codici(a) || [])) conta.set(c, (conta.get(c) || 0) + 1);
    }
    return [...conta.entries()].sort((x, y) => y[1] - x[1]).map(([c]) => c);
  }
  // D61 «Selezione incompleta»: annuncio escluso da un profilo SOLO perché
  // manca un dato per decidere (coordinate, camere, prezzo, piano…). Criterio
  // per profilo: basta che BIG, SMA o MIC abbiano tutti i motivi di tipo «dato
  // mancante»; i misti (dato mancante + violazione certa sullo stesso profilo)
  // restano fuori. I reasonCodes non distinguono «assente» da «violato» in
  // alcune famiglie, per questo si guarda ai singoli pezzi della motivazione.
  const EXTRA_INCOMPLETA = '__incompleta__';
  const MOTIVI_DATO_MANCANTE = [
    /^Coordinate non disponibili/,
    /^Camere non documentate/,
    /^Camere discordanti/,
    /^Descrizione assente/,
    /^Prezzo non dichiarato/,
    /^Prezzo non verificabile/,
    /^Piano \d+° con ascensore non dichiarato/,
    /^Camere da letto: \? \(/,
  ];
  const datoMancante = (pezzo) => MOTIVI_DATO_MANCANTE.some((r) => r.test(pezzo));
  // Dati espliciti (esito/motivazione) → predicato D61; variante usata anche
  // dagli esiti paralleli dei profili.
  const profiloIncompleteDi = (esito, motivazione) => {
    if (esito === 'Selezionato') return false;
    const pezzi = String(motivazione || '').split('; ').map((x) => x.trim())
      .filter((x) => x && x !== 'Tutti i criteri soddisfatti');
    return pezzi.length > 0 && pezzi.every(datoMancante);
  };
  const profiloIncompleto = (a, esitoKey, motivKey) => profiloIncompleteDi(a[esitoKey], a[motivKey]);
  const selezioneIncompleta = (a) => profiloIncompleto(a, 'esito', 'motivazione')
    || profiloIncompleto(a, 'esitoSma', 'motivazioneSma')
    || profiloIncompleto(a, 'esitoMic', 'motivazioneMic');
  // Il riepilogo del profilo si ferma a quattro criteri. La scheda contiene
  // tutte le verifiche, incluse le soglie applicate e i dati mancanti.
  function motiviCasa(a, id = state.profile) {
    const motivi = [];
    for (const { tipo, ok, label, evidenza, na, dettaglio } of criteriCasa(a, id) || []) {
      if (tipo !== 'hard' || ok) continue;
      const dato = String(evidenza || '').trim();
      const aggiungi = (voce, testo, incerto = na) => motivi.push({ voce, testo, incerto });
      if (label === 'Comune ammesso') {
        const comuni = profItem(id)?.params?.comuni || ['Pianoro'];
        const richiesti = comuni.map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join(', ');
        const manca = !dato || dato === 'comune assente';
        aggiungi('Comune', manca ? `Comune (${richiesti})` : `Comune di ${dato} anziché ${richiesti}`, manca);
      } else if (/^(Camere|Bagni) [≥≤]|^\d+ camere esatte/.test(label)) {
        const voce = label.startsWith('Bagni') ? 'Bagni' : 'Camere';
        const requisito = label.replace('≥', 'almeno').replace('≤', 'al massimo');
        const quantita = requisito.replace(/^(Camere|Bagni) /, '');
        aggiungi(voce, na ? requisito : `${voce}: ${dato.split(' ')[0]} (richiesta: ${quantita})`);
      } else if (/^(Stazione|Fermata bus) ≤/.test(label)) {
        const voce = label.startsWith('Stazione') ? 'Stazione ferroviaria' : 'Fermata bus';
        const limite = label.split('≤ ')[1];
        aggiungi(voce, na ? `${voce} entro ${limite}` : `${voce} a ${dato.replace(/^.* a /, '')} (limite ${limite})`);
      } else if (/^(Giardino|Corte) ≥/.test(label)) {
        const voce = label.startsWith('Giardino') ? 'Giardino privato' : 'Corte per camper e auto';
        const soglia = label.match(/≥ [\d.,]+ mq/)?.[0] || '';
        const incerto = na || !Number.isFinite(dettaglio);
        aggiungi(voce, incerto ? `${voce} ${soglia}` : `${voce} di ${dettaglio} mq (richiesti ${soglia})`, incerto);
      } else if (label === 'Cantina' || label === 'Garage / posto auto') {
        aggiungi(label, label, true);
      } else if (['Camere finestrate', 'Bagni finestrati', 'Soggiorno e cucina separati', 'Tutta su un piano'].includes(label)) {
        const estratto = String(dettaglio || '').trim();
        const ambiguo = (label === 'Camere finestrate' && /bagn/i.test(estratto))
          || (label === 'Tutta su un piano' && /soppalco|scala interna/i.test(estratto));
        const testo = estratto ? `${label} — l’annuncio riporta «${estratto}»` : label;
        aggiungi(label, testo, na || !estratto || ambiguo);
      }
    }
    return motivi;
  }

  function motivoAssente(a, id) {
    if (!isAbitazione(id)) return '—';
    return criteriCasa(a, id) ? 'Nessuna difformità rilevata nei requisiti indicati.' : 'Requisiti da verificare';
  }

  // Le regole di segmento possono nominare un'altra famiglia o ripetere
  // il limite sulle camere. Usiamo solo le violazioni del singolo esito.
  function filtriVendita(motivazione) {
    const parti = String(motivazione || '').split('; ');
    const haLimite = parti.some((s) => /\((BIG|SMA|MIC): esattamente \d+\)/.test(s));
    return parti.filter((s) => s && !(haLimite && /^MIC: \d+ camere separate/.test(s)))
      .map((s) => ({
        testo: s.replace(' (segmento MIC)', '').replace(/\((BIG|SMA|MIC): esattamente /, '(massimo '),
        incerto: datoMancante(s),
      }));
  }
  const motivazioneVendita = (testo) => filtriVendita(testo).map((m) => m.testo).join('\n');

  function listaFiltri(motivi) {
    const elenco = (voci) => voci.length
      ? `<ul>${voci.map((m) => `<li>${esc(m.testo)}</li>`).join('')}</ul>` : '';
    const esclusi = elenco(motivi.filter((m) => !m.incerto));
    const dubbi = elenco(motivi.filter((m) => m.incerto));
    return esclusi + (dubbi ? `<strong>Da verificare</strong>${dubbi}` : '');
  }

  function motivoProfiloCell(a) {
    const coppia = profPair(a);
    if (!coppia || coppia[0] === 'Non valutato') return '—';
    const lista = listaFiltri(filtriEsclusione(a, state.profile, coppia[1]));
    return `<div class="motivi-profilo">${lista || esc(motivoAssente(a, state.profile))}</div>`;
  }

  // La vista senza profilo confronta i tre esiti storici, ognuno con
  // la propria motivazione e con le proprie soglie.
  const esitiStorici = (a) => [
    ['BIG', a.motivazione, a.reasonCodes],
    ['SMA', a.motivazioneSma, a.reasonCodesSma],
    ['MIC', a.motivazioneMic, a.reasonCodesMic],
  ];
  const codiciStorici = (a) => [...new Set(esitiStorici(a).flatMap(([, testo, codici]) =>
    codici || RC?.reasonCodes(testo) || []))];
  function motivoAutoCell(a) {
    return esitiStorici(a).filter(([, testo]) => testo).map(([nome, testo]) =>
      `<div class="motivi-profilo"><strong>${nome}</strong>${listaFiltri(filtriVendita(testo))}</div>`
    ).join('') || '—';
  }

  // ------------------------------------------------------------- celle di servizio
  // Checkbox di selezione (export) + stella preferiti, in testa a ogni riga.
  // Sono controlli "locali": gestiti con listener propri e stopPropagation, così
  // il click non apre il dettaglio e non ri-renderizza l'intera tabella.
  function svcCells(a) {
    const sel = isSelected(a);
    const pref = isPreferito(a);
      const vis = isVisitato(a);
    const scart = isScartato(a);
    // D37/D42: scarto del supporter (valutazione) → 🗑🤝 con tooltip dedicato.
    const daAgente = scart && entryScarto(a)?.origine === 'agente';
    const scartTitle = scart
      ? (daAgente ? 'Scartato dal supporter in una valutazione (nota come motivo). Clicca per ripristinare.' : 'Ripristina: torna nelle liste operative')
      : 'Scarta annuncio (chiede il motivo, esce dalle liste operative)';
    // B3: una sola cella di servizio compatta — ☑ ★ 🏠 🗑 vivono nello stesso
    // <td class="svc"> (thead con data-key __sel/__pref/__vis/__scarta). Classi,
    // data-* e aria-* restano identici: test e listener non cambiano selettore.
    // Il wrapper .svc-in è flex: quattro controlli inline eccedono la larghezza
    // fissa della cella, che ha overflow hidden (il quarto pulsante finirebbe
    // tagliato e non cliccabile).
    return `<td class="svc"><span class="svc-in">`
        + `<input type="checkbox" class="row-sel" data-sel="${esc(a.id)}"${sel ? ' checked' : ''} aria-label="Seleziona ${esc(a.id)} per l'export">`
        + `<button type="button" class="star${pref ? ' on' : ''}" data-pref="${esc(a.id)}" aria-pressed="${pref}" aria-label="${pref ? 'Togli dai preferiti' : 'Segna come preferito'}" title="${pref ? 'Togli dai preferiti' : 'Segna come preferito'}">${pref ? '★' : '☆'}</button>`
        + `<button type="button" class="visita-btn${vis ? ' on' : ''}" data-visita="${esc(a.id)}" aria-pressed="${vis}" aria-label="${vis ? 'Rimetti in gioco' : 'Segna come visitato'}" title="${vis ? 'Rimetti in gioco' : 'Segna come visitato (esce dalle liste operative)'}">🏠</button>`
        + `<button type="button" class="scarta-btn${scart ? ' on' : ''}${daAgente ? ' da-agente' : ''}" ${scart ? 'data-ripristina' : 'data-scarta'}="${esc(a.id)}" aria-pressed="${scart}" aria-label="${scart ? 'Ripristina annuncio scartato' : 'Scarta annuncio (chiede il motivo)'}" title="${esc(scartTitle)}">🗑${daAgente ? '<span class="agente-mark" aria-hidden="true">🤝</span>' : ''}</button>`
        + `</span></td>`;
  }
  function paintStar(btn, on) {
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.textContent = on ? '★' : '☆';
    const t = on ? 'Togli dai preferiti' : 'Segna come preferito';
    btn.title = t; btn.setAttribute('aria-label', t);
  }
    // Bottone 🏠 della riga e del dettaglio: stessa icona, etichetta diversa.
    function paintVisita(btn, on, testo = false) {
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
      const t = on ? 'Rimetti in gioco' : 'Segna come visitato';
      if (testo) btn.textContent = on ? '🏠 Visitato' : '🏠 Segna come visitato';
      else btn.textContent = '🏠';
      btn.title = on ? 'Rimetti in gioco: torna nelle liste operative' : 'Segna come visitato (esce dalle liste operative)';
      btn.setAttribute('aria-label', t);
    }
  // Toolbar di selezione + stato del checkbox "tutti" + titolo del pulsante CSV.
  function updateSelUi(rows) {
    const n = selectionCount();
    const bar = $('#sel-bar');
    if (bar) {
      bar.classList.toggle('hidden', !n);
      const lbl = $('#sel-count');
      // Conteggio totale + quante nella vista corrente: la selezione vive tra
      // le viste (D34), quindi altrove possono essercene altre.
      const inVista = rows ? rows.filter(isSelected).length : n;
      const fuori = n - inVista;
      if (lbl) lbl.textContent = `${n} selezionat${n === 1 ? 'o' : 'i'}${fuori > 0 ? ` (${inVista} qui, ${fuori} in altre viste)` : ''}`;
    }
    const btn = $('#btn-csv');
    if (btn) btn.title = n
      ? `Esporta in CSV SOLO le ${n} righe selezionate, anche di altre viste (✕ per azzerare)`
      : 'Esporta la vista corrente (righe filtrate e ordinate) in CSV';
      // Solo annunci ancora da valutare, nella selezione o nella vista.
      const ob = $('#btn-open-ads');
      if (ob && !ob._resetTimer) ob.title = n
        ? `Apre in nuove schede solo gli annunci senza marker Selezionato fra le ${n} righe selezionate (anche di altre viste)`
        : 'Apre in nuove schede solo gli annunci della vista corrente senza marker Selezionato. Consenti i popup per aprire tutte le schede.';
      // Invio in valutazione: parte dalla stessa selezione, a zero è disabilitato.
      // A1: il conteggio NON è duplicato nell'etichetta (vive già in #sel-count
      // e nel title); la topbar resta compatta.
      const crb = $('#btn-crm');
      if (crb) {
        crb.disabled = n === 0;
        crb.title = n
          ? `Invia al tuo supporter i ${n} immobili selezionati e crea il link di valutazione`
          : 'Seleziona almeno un immobile con la checkbox per inviarlo in valutazione';
      }
    const all = $('#sel-all');
    if (all && rows) {
      const visSel = rows.filter(isSelected).length;
      all.checked = rows.length > 0 && visSel === rows.length;
      all.indeterminate = visSel > 0 && visSel < rows.length;
    }
  }
  // Stella e checkbox dentro i pannelli di dettaglio (riga espansa e vista Mappa).
  function bindDetailActions(root, a) {
    if (!root) return;
    root.querySelectorAll('[data-dup-check]').forEach((btn) => bindBackendClick(btn, (ev) => { ev.stopPropagation(); return dupReviewOpen(a); }));
    root.querySelectorAll('[data-pref]').forEach((btn) => btn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      await withButtonBusy(btn, async () => {
        const on = togglePreferito(a);
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', String(on));
        btn.textContent = on ? '★ Preferito' : '☆ Segna come preferito';
        // Allinea anche la stella della riga corrispondente (se presente in tabella).
        const rowBtn = root === document ? null : document.querySelector(`#tbl tbody tr.row .star[data-pref="${CSS.escape(String(a.id))}"]`);
        if (rowBtn) paintStar(rowBtn, on);
        refreshPrefCounts();
        await MARKS.queue;
        if (isPreferitiView()) render();
      });
    }));
    root.querySelectorAll('[data-sel]').forEach((chk) => {
      chk.addEventListener('click', (ev) => ev.stopPropagation());
      chk.addEventListener('change', () => {
        setSelected(a, chk.checked);
        const rowChk = document.querySelector(`#tbl tbody tr.row input[data-sel="${CSS.escape(String(a.id))}"]`);
        if (rowChk) {
          rowChk.checked = chk.checked;
          rowChk.closest('tr').classList.toggle('is-selected', chk.checked);
        }
        updateSelUi(currentRows());
      });
    });
        bindScartoEditor(root, a);
        // D48: «Mostra i dati» del pannello duplicati — espansione locale, non
        // deve ri-renderizzare la tabella (perderebbe scroll e riga aperta).
        root.querySelectorAll('[data-dup-more]').forEach((btn) => btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const box = btn.parentElement?.querySelector('.dup-more');
          if (!box) return;
          const open = box.classList.toggle('hidden') === false;
          btn.textContent = open ? 'Nascondi ←' : 'Mostra i dati →';
        }));
        // ↩ Ripristina dentro il dettaglio: non è più in delegation (il
        // data-ripristina è riservato ai bottoni di riga) perché deve passare
        // dalla conferma asincrona senza far scattare due handler.
        root.querySelectorAll('[data-ripristina-scelta]').forEach((btn) => btn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          if (await ripristinaConConferma(a)) render();
        }));
            bindVisitaActions(root, a);
            bindPipelineActions(root, a);
  }
          // Bottone 🏠 dentro i pannelli di dettaglio (riga espansa e vista Mappa).
  function bindVisitaActions(root, a) {
    if (!root) return;
    root.querySelectorAll('[data-visita]').forEach((btn) => btn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      // 🏠 = cambio di stato: conferma (perimetro solo_stato). Se era già
      // visitato si passa al bivio di rimettiInGioco (sbaglio / chiusa).
      if (isVisitato(a)) { await rimettiInGioco(a); return; }
      const ok = await confermaStato({
        titolo: '🏠 Segna come visitato',
        testo: `<b>${esc(a.titolo || a.id)}</b> esce dalle liste operative e passa alla fase «Visitato» della pipeline.`,
        scelte: [{ id: 'ok', label: 'Segna visitato', classe: 'crm-primary', icona: '🏠' }],
        esegui: () => { segnaVisitato(a, true); return Promise.all([MARKS.queue, PIPE.queue]); },
      });
      if (!ok) return;
      paintVisita(btn, true, true);
      const rowBtn = root === document ? null : document.querySelector(`#tbl tbody tr.row .visita-btn[data-visita="${CSS.escape(String(a.id))}"]`);
      if (rowBtn) paintVisita(rowBtn, true);
      // Il visitato deve sparire subito dalle liste operative, quindi si
      // ri-renderizza (aggiorna anche il badge della pipeline). Pannello mappa:
      // il chiamante si occupa del refresh.
      render();
    }));
  }
  // Conteggi ★ nella sidebar: ricalcolati senza ri-renderizzare la navigazione.
  const prefPool = (portalId) => (portalId === 'colli' ? allColliAds() : allProfileAds());
  function prefCountFor(portalId) { return prefPool(portalId).filter(isPreferito).length; }
  function refreshPrefCounts() {
    document.querySelectorAll('#portal-nav [data-view="preferiti"]').forEach((b) => {
      const n = prefCountFor(b.dataset.portal);
      const el = b.querySelector('.n');
      if (!n) { if (el) el.remove(); return; }
      if (el) el.textContent = String(n);
      else b.insertAdjacentHTML('beforeend', `<span class="n">${n}</span>`);
    });
  }

  // ------------------------------------------------- pipeline trattative 📋
  // Scheda fasi per annuncio (selezionato→chiuso) su /api/pipeline (D1).
  // Stesso pattern dei marks: coda seriale per le scritture, degradazione
  // graceful offline (niente banner globale: avviso inline nel pannello).
  // D41: 'selezionato' è il passo d'ingresso (supporter ha approvato, l'agenzia
  // che gestisce l'annuncio non è ancora stata contattata); 'contattato' lo
  // registra l'utente dopo la telefonata.
  const PIPE_FASI = ['selezionato', 'contattato', 'appuntamento', 'visitato', 'offerta', 'risposta', 'chiuso'];
  const PIPE_LABELS = ['Selezionato', 'Contattato', 'Appuntamento', 'Visitato', 'Offerta', 'Risposta', 'Chiuso'];
  const PIPE_ESITI = ['', 'accettata', 'rifiutata', 'trattativa'];
  const pipeLabel = (f) => PIPE_LABELS[PIPE_FASI.indexOf(f)] || f || '';
  // D55: testo leggibile per il 409 del server (transizione rifiutata dalla
  // macchina a stati). Usa i campi del corpo { da, a, ammesse } con le
  // etichette locali; senza corpo spiega la regola in generale. Va nello span
  // inline del pannello (stesso posto degli altri errori): niente alert.
  function pipeTransizioneMsg(body) {
    const da = body?.da ? pipeLabel(body.da) : '';
    const a = body?.a ? pipeLabel(body.a) : '';
    const ammesse = Array.isArray(body?.ammesse) ? body.ammesse.filter((f) => PIPE_FASI.includes(f)).map((f) => pipeLabel(f)) : [];
    const elenco = ammesse.length ? ` Le fasi raggiungibili sono: ${ammesse.join(', ')}.` : '';
    return da
      ? `⚠ Passaggio non ammesso: da «${da}» non si può andare direttamente a «${a}».${elenco}`
      : `⚠ Passaggio non ammesso: ${body?.error || 'transizione rifiutata dal server'}.${elenco}`;
  }
  const oggiIso = () => new Date().toISOString().slice(0, 10);
  let PIPE = { loaded: false, failed: false, fromCache: false, fasi: PIPE_FASI.slice(), byKey: {}, queue: Promise.resolve() };
  // Esiti visita tipizzati (D40): campo visitaEsito dell'entry pipeline.
  const VISITA_ESITI = ['', 'interessato', 'da_rivedere', 'scartare'];
  const VISITA_ESITO_LABELS = { interessato: 'Interessato', da_rivedere: 'Da rivedere', scartare: 'Scartare' };
  const visitaEsitoBadge = (x) => x
    ? badge(VISITA_ESITO_LABELS[x] || x, x === 'interessato' ? 'verde' : x === 'scartare' ? 'rosso' : 'giallo')
    : '';
  function pipeFetch(path, opts = {}) {
    return apiFetch('/api/pipeline' + (path || ''), opts);
  }
  // Cache locale di sola lettura (D40): ultimo stato noto della pipeline, così
  // offline la vista mostra le trattative invece di svuotarsi. Aggiornata a
  // ogni load riuscito e a ogni scrittura ottimistica; mai fonte di verità.
  function pipeCacheSave() {
    try { localStorage.setItem(PIPE_CACHE_LS, JSON.stringify(PIPE.byKey)); } catch { /* quota */ }
    invalidaDerivazioni();
  }
  function pipeCacheLoad() {
    try {
      const raw = JSON.parse(localStorage.getItem(PIPE_CACHE_LS));
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
    } catch { /* cache assente/corrotta */ }
    return null;
  }
  // Scritture in coda (come marksPush): niente corse tra salvataggi ravvicinati.
  // D40: POST fallita → outbox persistente (replay al ritorno della rete).
  // D55: il 409 (transizione di fase rifiutata) è un rifiuto DEFINITIVO del
  // server, non un problema di rete: metterlo in coda lo farebbe rigiocare per
  // sempre con lo stesso esito. Come per 404/405 non entra nell'outbox e non
  // segna la pipeline come "offline": il messaggio lo mostra chi ha salvato.
  const pipeRifiuto = (res) => res.status === 404 || res.status === 405 || res.status === 409;
  function pipePush(op) {
    PIPE.queue = PIPE.queue.then(async () => {
      const res = SYNC.authRequired
        ? { ok: false, status: 401, body: null, errorKind: 'auth' }
        : outboxCount() > 0 ? { ok: false, status: 0, body: null }
        : await pipeFetch('', { method: 'POST', body: JSON.stringify(op) });
      PIPE.failed = !res.ok && !pipeRifiuto(res);
      if (!res.ok && !pipeRifiuto(res)) { outboxEnqueue('pipeline', op); pipeCacheSave(); }
      return res;
    });
    return PIPE.queue;
  }
  async function loadPipeline() {
    const prev = {
      byKey: JSON.stringify(PIPE.byKey),
      fasi: JSON.stringify(PIPE.fasi),
      failed: PIPE.failed,
      fromCache: PIPE.fromCache,
    };
    const res = await pipeFetch('');
    PIPE.loaded = true;
    let persist = false;
    if (res.ok && res.body?.pipeline) {
      PIPE.byKey = res.body.pipeline || {};
      if (Array.isArray(res.body.fasi) && res.body.fasi.length) PIPE.fasi = res.body.fasi;
      PIPE.failed = false;
      PIPE.fromCache = false;
      persist = true;
    } else {
      PIPE.failed = res.status !== 404 && res.status !== 405;
      // Offline (o worker spento): ultimo stato noto dalla cache locale.
      if (res.status !== 404 && res.status !== 405) {
        const cache = pipeCacheLoad();
        if (cache) { PIPE.byKey = cache; PIPE.fromCache = true; }
      }
    }
    const changed = prev.byKey !== JSON.stringify(PIPE.byKey)
      || prev.fasi !== JSON.stringify(PIPE.fasi)
      || prev.failed !== PIPE.failed
      || prev.fromCache !== PIPE.fromCache;
    if (persist && changed) pipeCacheSave(); // invalida già le derivazioni
    else if (persist) { try { localStorage.setItem(PIPE_CACHE_LS, JSON.stringify(PIPE.byKey)); } catch { /* quota */ } }
    marksBanner(); // il banner copre anche la pipeline (coda offline D40)
    if (changed) {
      if (!persist) invalidaDerivazioni(); // cache pipeline da rifare
      render(); // idempotente: aggiorna vista pipeline e dettagli aperti
    }
  }
  // Entry pipeline dell'annuncio: prima chiave presente (come voceVisitato).
  // La ricerca nell'entry pipeline viene chiesta per OGNI annuncio a ogni
  // render (contatori sidebar, filtro vista Oggi, righe Pipeline): il
  // risultato si ricava una volta sola finché il registro non cambia
  // (pipeCacheSave invalida le cache e loadPipeline invalida a fine load).
  // Le righe sintetiche «fuori radar» portano `_pipeEntry`: la cache tiene
  // la voce e non tocca l'entry, che resta il fallback di vocePipeline.
  const pipeVoce = (a) => {
    // Il risultato dipende solo da PIPE.byKey: ogni mutazione passa da
    // pipeCacheSave(), che invalida le cache (incluso loadPipeline).
    const f = flagsAd(a);
    if (f.vocePipeline === undefined) f.vocePipeline = SC.voceMarcato(a, PIPE.byKey);
    return f.vocePipeline;
  };
  const vocePipeline = (a) => pipeVoce(a)?.entry || a?._pipeEntry || null;
  // Pulizia locale di una entry su TUTTE le chiavi dell'annuncio + URL
  // confrontabile (le scritture server replicano l'entry su tutte le chiavi).
  function pipelineKeys(a) {
    const hit = pipeVoce(a);
    const entry = hit?.entry || null;
    const initial = a?._soloPipeline ? (a._pipeKeys || [a._pipeKey]) : chiaviDi(a);
    const keys = new Set(initial.filter(Boolean));
    // Entry trovata per URL/identità: la sua chiave è comunque una chiave
    // dell'annuncio sulla pipeline (va inclusa per pulizia e rollback).
    if (hit?.chiave) keys.add(hit.chiave);
    const urls = new Set([a?.url, a?.urlOrigine, ...(a?.fonti || []).map((f) => f.url), entry?.url]
      .map(SC.urlConfrontabile).filter(Boolean));
    for (const [k, e] of Object.entries(PIPE.byKey)) {
      if (e && (e === entry || urls.has(SC.urlConfrontabile(e.url)))) keys.add(k);
    }
    return [...keys];
  }
  function pipeClearLocal(a) {
    for (const k of pipelineKeys(a)) delete PIPE.byKey[k];
    pipeCacheSave();
  }
  function pipeElimina(a) {
    const keys = pipelineKeys(a);
    if (!keys.length) return;
    pipePush({ op: 'delete', keys });
    pipeClearLocal(a);
  }

  function pipelineRows() {
    const ads = allProfileAds().filter((a) => vocePipeline(a) || isVisitato(a));
    const used = new Set(ads.flatMap(pipelineKeys));
    if (PIPE.loaded) {
      for (const a of allProfileAds()) {
        const hit = pipeVoce(a);
        if (hit?.chiave) used.add(hit.chiave);
      }
    }
    const orphans = [], byUrl = new Map(), byEntry = new Map();
    for (const [key, entry] of Object.entries(PIPE.byKey)) {
      if (!entry || used.has(key)) continue;
      const url = SC.urlConfrontabile(entry.url);
      const previous = (url && byUrl.get(url)) || byEntry.get(entry);
      if (previous) { previous._pipeKeys.push(key); continue; }
      const i = key.indexOf(':');
      const row = { id: key, titolo: entry.titolo || '', url: entry.url || '',
        portale: i > 0 ? key.slice(0, i) : key, prezzo: null,
        _soloPipeline: true, _pipeKey: key, _pipeKeys: [key], _pipeEntry: entry };
      if (url) byUrl.set(url, row);
      byEntry.set(entry, row);
      orphans.push(row);
    }
    return [...ads, ...orphans];
  }
  // Rimozione con conferma: usata dal pannello dettaglio e dalla vista Pipeline.
  async function pipeRimuovi(a) {
    const ok = await confermaStato({
      titolo: '🗑 Rimuovi pipeline',
      testo: `Rimuovere la trattativa di <b>${esc(a.titolo || a.id)}</b>? Lo storico delle fasi viene eliminato: l'operazione non si annulla.`,
      scelte: [{ id: 'ok', label: 'Rimuovi pipeline', classe: 'crm-primary', icona: '🗑' }],
      esegui: () => { pipeElimina(a); return PIPE.queue; },
    });
    if (!ok) return;
    render();
  }

  // Fix 3: «Rimetti in gioco» (togliere un 🏠) ha due significati possibili e
  // prima ne faceva uno solo, lasciando la pipeline disallineata:
  //   • il 🏠 era un click sbagliato → va tolto anche il segno in pipeline;
  //   • la trattativa è finita senza concludere → va chiusa, non cancellata.
  // Una modale a tre vie (la terza è «Annulla», implicita) rende esplicito
  // quale dei due si sta facendo. Lo storico non si perde mai.
  async function rimettiInGioco(a) {
    const entry = vocePipeline(a);
    const fase = entry?.fase || '';
    const oltreVisita = PIPE_FASI.indexOf(fase) > PIPE_FASI.indexOf('visitato');
    // Senza riga di pipeline il bivio non ha senso: non c'è una trattativa da
    // chiudere, resta solo il 🏠 da togliere.
    if (!entry) {
      const okSolo = await confermaStato({
        titolo: '↩ Rimetti in gioco',
        testo: `Togliere il 🏠 da <b>${esc(a.titolo || a.id)}</b> lo riporta nelle liste operative.`,
        scelte: [{ id: 'ok', label: 'Rimetti in gioco', classe: 'crm-primary', icona: '↩' }],
        esegui: () => { segnaVisitato(a, false); return MARKS.queue; },
      });
      if (!okSolo) return false;
      render();
      return true;
    }
    const scelta = await apriConferma({
      titolo: '↩ Rimetti in gioco',
      testo: `Togliere il 🏠 da <b>${esc(a.titolo || a.id)}</b> lo riporta nelle liste operative.<br>La pipeline di questa trattativa (${esc(pipeLabel(fase) || 'nessuna fase')}) come va gestita?`,
      scelte: [
        {
          id: 'sbaglio', label: 'Segnato per sbaglio', classe: 'crm-primary', icona: '✋',
          descr: oltreVisita
            ? 'Toglie il 🏠. La trattativa è più avanti di «Visitato»: la pipeline resta com\'è.'
            : 'Toglie il 🏠 e la riga di pipeline creata dal 🏠.',
        },
        {
          id: 'chiuso', label: 'Trattativa chiusa', classe: 'crm-ghost', icona: '🔒',
          descr: 'Toglie il 🏠 e chiude la trattativa: la pipeline resta con tutte le fasi e le note.',
        },
      ],
      esegui: applicaRientro,
    });
    if (!scelta) return false;
    render();
    return true;
    async function applicaRientro(scelta) {
      segnaVisitato(a, false);
      if (scelta === 'chiuso' && entry) {
      const v = { fase: 'chiuso', data: oggiIso(), note: entry.note || '', url: a.url || '', titolo: a.titolo || '', offerta: entry.offerta };
      for (const k of pipelineKeys(a)) PIPE.byKey[k] = { ...entry, fase: 'chiuso', data: v.data, updatedAt: Date.now() };
      pipeCacheSave();
      const res = await pipePush({ op: 'save', keys: pipelineKeys(a), v });
      // D55: 'chiuso' è raggiungibile solo da 'risposta'. Se il server rifiuta
      // il passaggio si annulla lo stato ottimistico: altrimenti la vista
      // mostrerebbe una trattativa chiusa che sul server non esiste.
      if (!res.ok) {
        for (const k of pipelineKeys(a)) PIPE.byKey[k] = entry;
        pipeCacheSave();
        if (res.status === 409) openAdsToast(esc(pipeTransizioneMsg(res.body)), 12000);
      }
      } else if (scelta === 'sbaglio' && !oltreVisita) {
      // Nessuna trattativa reale oltre la visita: si toglie anche il segno.
      pipeElimina(a);
      }
      await Promise.all([MARKS.queue, PIPE.queue]);
    }
  }

  // Pannello pipeline nel dettaglio annuncio: timeline fasi + form di salvataggio.
  function pipeFormHtml(entry) {
    const cur = entry ? PIPE_FASI.indexOf(entry.fase) : -1;
    const def = entry ? PIPE_FASI[Math.min(cur + 1, PIPE_FASI.length - 1)] : 'selezionato';
    const off = entry?.offerta || {};
    const mostraOff = def === 'offerta' || off.importo != null;
    // D40: esito visita tipizzato — visibile quando la fase è «visitato».
    const ve = VISITA_ESITI.includes(entry?.visitaEsito) ? entry.visitaEsito : '';
    // D63: l'orario vive solo nella fase «appuntamento» (mostrato anche quando
    // la fase registrata è già appuntamento, così l'ora resta visibile).
    const ora = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(entry?.ora || '')) ? String(entry.ora) : '';
    const mostraOra = def === 'appuntamento' || entry?.fase === 'appuntamento';
    // D63: «Inserisci appuntamento» solo dove l'incontro ha senso (contattato,
    // appuntamento, visitato) e «Invia mail al supporter» solo con l'appuntamento
    // fissato. Niente pulsante = niente azione a vuoto.
    const appOk = Boolean(entry) && ['contattato', 'appuntamento', 'visitato'].includes(entry.fase);
    const mailOk = entry?.fase === 'appuntamento' && Boolean(entry.data);
    return `<div class="pipe-form">
      <label>Fase <select data-pipe-fase>${PIPE_FASI.map((f, i) => `<option value="${f}"${f === def ? ' selected' : ''}>${esc(PIPE_LABELS[i])}</option>`).join('')}</select></label>
      <label>Data <input type="date" data-pipe-data value="${esc(entry?.data || oggiIso())}"></label>
      <label class="pipe-ora${mostraOra ? '' : ' hidden'}" data-pipe-orabox>Ora <input type="time" data-pipe-ora value="${esc(ora)}" step="300"></label>
      <label class="pipe-visita-esito${def === 'visitato' ? '' : ' hidden'}" data-pipe-visbox>Esito visita <select data-pipe-visita-esito>${VISITA_ESITI.map((x) => `<option value="${x}"${x === ve ? ' selected' : ''}>${x ? esc(VISITA_ESITO_LABELS[x]) : '— non indicato —'}</option>`).join('')}</select></label>
      <label class="pipe-note-label">Note <textarea data-pipe-note maxlength="2000" rows="2" placeholder="Es. chiamato l'agenzia, appuntamento fissato…">${esc(entry?.note || '')}</textarea></label>
      <div class="pipe-offerta${mostraOff ? '' : ' hidden'}" data-pipe-offbox>
        <label>Offerta € <input type="number" min="0" step="1000" data-pipe-off-importo value="${off.importo != null ? esc(off.importo) : ''}"></label>
        <label>Data offerta <input type="date" data-pipe-off-data value="${esc(off.data || '')}"></label>
        <label>Esito <select data-pipe-off-esito>${PIPE_ESITI.map((x) => `<option value="${x}"${x === (off.esito || '') ? ' selected' : ''}>${x ? esc(x) : '— in attesa —'}</option>`).join('')}</select></label>
      </div>
      <div class="pipe-actions">
        <button type="button" class="btn-pipe-save" data-pipe-save>💾 Salva fase</button>
        ${appOk ? '<button type="button" class="btn-pipe-app" data-pipe-app title="Fissa data, ora e note dell\'appuntamento">📅 Inserisci appuntamento</button>' : ''}
        ${mailOk ? '<button type="button" class="btn-pipe-mail" data-pipe-mail title="Invia al supporter i dati dell\'appuntamento (apre il client di posta)">✉️ Invia mail al supporter</button>' : ''}
        ${entry?.fase === 'appuntamento' && entry.data ? '<button type="button" class="btn-pipe-ics" data-pipe-ics title="Esporta questo appuntamento in un file .ics (calendario)">📅 Calendario</button>' : ''}
        ${entry ? '<button type="button" class="btn-pipe-del" data-pipe-del>🗑 Rimuovi pipeline</button>' : ''}
        <span class="motiv pipe-err hidden" data-pipe-err></span>
      </div>
    </div>`;
  }
  function pipelineHtml(a) {
    const entry = vocePipeline(a);
    let timeline = '';
    if (entry) {
      const cur = PIPE_FASI.indexOf(entry.fase);
      const last = {};
      for (const h of (entry.storico || [])) last[h.fase] = h;
      timeline = `<div class="pipe-timeline">` + PIPE_FASI.map((f, i) => {
        const st = i < cur ? 'done' : i === cur ? 'current' : 'todo';
        const h = i === cur ? { data: entry.data, note: entry.note, ora: entry.ora || '' } : last[f];
        const quando = h ? `${esc(h.data || '')}${h.ora ? ' ' + esc(h.ora) : ''}` : '';
        const meta = h ? `${quando}${h.note ? ' — ' + esc(h.note) : ''}` : '';
        return `<div class="pipe-step ${st}"><span class="pipe-dot" aria-hidden="true">${st === 'done' ? '✓' : st === 'current' ? '●' : '○'}</span><span class="pipe-step-label">${esc(PIPE_LABELS[i])}</span>${meta ? `<span class="pipe-step-meta" title="${esc((h && h.note) || '')}">${meta}</span>` : ''}</div>`;
      }).join('') + '</div>';
    }
    const offBadge = entry?.offerta?.importo != null
      ? ` <span class="badge ${entry.offerta.esito === 'accettata' ? 'verde' : entry.offerta.esito === 'rifiutata' ? 'rosso' : 'giallo'}">offerta ${eur(entry.offerta.importo)}${entry.offerta.esito ? ' · ' + esc(entry.offerta.esito) : ''}</span>`
      : '';
    // Offline con cache (D40): ultimo stato noto, scrivibile (outbox in coda).
    const offlineNote = PIPE.failed
      ? '<div class="motiv pipe-offline">' + esc(syncMessage()) + '</div>'
      : '';
    const body = !PIPE.loaded
      ? '<div class="motiv">Caricamento della pipeline...</div>'
      : (PIPE.failed && !PIPE.fromCache && !entry)
        ? '<div class="motiv pipe-offline">Pipeline non disponibile. ' + esc(syncMessage()) + '</div>'
        : offlineNote + pipeFormHtml(entry);
    const veBadge = entry?.visitaEsito ? ' ' + visitaEsitoBadge(entry.visitaEsito) : '';
    return `<div class="pipeline-box">
      <div class="pipe-head"><span class="pipe-title">📋 Pipeline trattativa</span>${entry ? `<span class="badge info">${esc(pipeLabel(entry.fase))} · ${esc(entry.data || '')}${entry.fase === 'appuntamento' && entry.ora ? ' ' + esc(entry.ora) : ''}</span>` : '<span class="motiv">nessuna fase registrata</span>'}${veBadge}${offBadge}</div>
      ${timeline}${body}
    </div>`;
  }
  // D63: fasi in cui ha senso fissare un appuntamento (il pulsante dedicato
  // vive solo qui: prima della chiamata all'agenzia non c'è ancora un incontro).
  const PIPE_APP_FASI = ['contattato', 'appuntamento', 'visitato'];
  // D63: destinatario e mittente informativo della mail all'appuntamento.
  // `mailto:` non imposta il From: il mittente reale resta l'account con cui
  // il client spedisce, per questo `dalpozzo.business@gmail.com` va nel corpo.
  const PIPE_MAIL_TO = 'francescobrunopianoro@gmail.com';
  const PIPE_MAIL_FROM = 'dalpozzo.business@gmail.com';
  const pipeMailto = (a, e) => {
    const titolo = a.titolo || e.titolo || a.id;
    const link = a.url || e.url || '';
    const luogo = [a.indirizzo, subzona(a.zona) || a.zona, a.comune].filter(Boolean).join(', ');
    const quando = [e.data || '', e.ora ? 'alle ' + e.ora : ''].filter(Boolean).join(' ');
    const oggetto = `Appuntamento ${quando ? '· ' + quando + ' · ' : ''}${titolo}`;
    const corpo = [
      `Nuovo appuntamento fissato.`,
      ``,
      `Immobile: ${titolo}`,
      `Portale/ID: ${portalName(a.portale || (a.id || '').split(':')[0])}${a.id ? ' · ' + a.id : ''}`,
      luogo ? `Indirizzo: ${luogo}` : '',
      a.agenzia ? `Agenzia: ${a.agenzia}` : '',
      a.prezzo > 0 ? `Prezzo richiesto: ${eur(a.prezzo)}` : '',
      ``,
      `Data: ${e.data || 'n/d'}`,
      `Ora: ${e.ora || 'non indicata'}`,
      `Durata prevista: 1 ora`,
      ``,
      `Note: ${e.note || '—'}`,
      ``,
      link ? `Link annuncio: ${link}` : '',
      ``,
      `Da: ${PIPE_MAIL_FROM}`,
    ].filter((r) => r !== '').join('\n');
    return `mailto:${PIPE_MAIL_TO}?subject=${encodeURIComponent(oggetto)}&body=${encodeURIComponent(corpo)}`;
  };
  // Apre il client di posta con il link mailto costruito (anchor temporaneo:
  // non cambia la pagina nemmeno se il protocollo non è registrato).
  function pipeInviaMailto(a, e) {
    const link = document.createElement('a');
    link.href = pipeMailto(a, e);
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }
  let appModalCleanup = null;
  let appModalResolve = null;
  function assicuraAppModal() {
    let el = $('#app-modal');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'app-modal';
    el.className = 'crm-modal hidden';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Inserisci appuntamento');
    document.body.appendChild(el);
    return el;
  }
  function chiudiAppModal(esito) {
    const el = $('#app-modal');
    if (el?.dataset.saving === 'true') return;
    if (el) el.classList.add('hidden');
    if (appModalCleanup) { appModalCleanup(); appModalCleanup = null; }
    const done = appModalResolve;
    appModalResolve = null;
    if (done) done(esito);
  }
  // D63: modale «Inserisci appuntamento» — data, ora, note. Un solo posto in
  // cui leggere e scrivere i tre campi: al salvataggio si conferma a valle.
  function apriAppModal(a, e) {
    const el = assicuraAppModal();
    if (el.dataset.saving === 'true') return;
    if (appModalResolve) chiudiAppModal(null);
    const oggi = oggiIso();
    const dataDef = e?.fase === 'appuntamento' && e.data ? e.data : oggi;
    const oraDef = e?.fase === 'appuntamento' ? (e.ora || '') : '';
    el.innerHTML = `<div class="crm-sheet app-sheet">
      <div class="crm-head">
        <h2>📅 Inserisci appuntamento</h2>
        <button type="button" class="crm-x" data-app-annulla aria-label="Chiudi senza salvare">✕</button>
      </div>
      <div class="crm-body">
        <p class="motiv" style="margin:0 0 10px">${esc(a.titolo || a.id)}</p>
        <div class="app-row">
          <label class="crm-label">Data <input type="date" data-app-data value="${esc(dataDef)}"></label>
          <label class="crm-label">Ora <input type="time" data-app-ora value="${esc(oraDef)}" step="300"></label>
        </div>
        <label class="crm-label">Note <textarea data-app-note maxlength="2000" rows="3" placeholder="Es. citofono Rossi, chiedere spese condominiali…">${esc(e?.note || '')}</textarea></label>
        <span class="motiv app-err" data-app-err></span>
        <div class="crm-actions">
          <button type="button" class="crm-primary" data-app-save>💾 Salva appuntamento</button>
          <button type="button" class="crm-ghost" data-app-annulla>Annulla</button>
        </div>
      </div>
    </div>`;
    el.classList.remove('hidden');
    el.querySelector('[data-app-data]')?.focus();
    const err = el.querySelector('[data-app-err]');
    const leggi = () => ({
      data: el.querySelector('[data-app-data]')?.value || '',
      ora: el.querySelector('[data-app-ora]')?.value || '',
      note: String(el.querySelector('[data-app-note]')?.value || '').slice(0, 2000),
    });
    el.querySelector('[data-app-save]').addEventListener('click', () => {
      const v = leggi();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v.data)) { if (err) err.textContent = '⚠ Indica una data valida.'; return; }
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v.ora)) { if (err) err.textContent = '⚠ Indica un orario valido (HH:MM).'; return; }
      if (err) err.textContent = '';
      chiudiAppModal(v);
    });
    el.querySelectorAll('[data-app-annulla]').forEach((b) => b.addEventListener('click', () => chiudiAppModal(null)));
    const onKey = (ev) => { if (ev.key === 'Escape') chiudiAppModal(null); };
    const onBackdrop = (ev) => { if (ev.target === el) chiudiAppModal(null); };
    document.addEventListener('keydown', onKey);
    el.addEventListener('click', onBackdrop);
    appModalCleanup = () => {
      document.removeEventListener('keydown', onKey);
      el.removeEventListener('click', onBackdrop);
    };
    return new Promise((resolve) => { appModalResolve = resolve; });
  }
  // Listener del pannello pipeline (dettaglio riga espansa e pannello mappa).
  function bindPipelineActions(root, a) {
    if (!root) return;
    const box = root.querySelector('.pipeline-box');
    if (!box) return;
    const selFase = box.querySelector('[data-pipe-fase]');
    const offBox = box.querySelector('[data-pipe-offbox]');
    const visBox = box.querySelector('[data-pipe-visbox]');
    const oraBox = box.querySelector('[data-pipe-orabox]');
    // Cambio fase: mostra/nasconde offerta, esito visita e ora senza re-render.
    if (selFase && offBox) selFase.addEventListener('change', () => {
      offBox.classList.toggle('hidden', selFase.value !== 'offerta');
      if (visBox) visBox.classList.toggle('hidden', selFase.value !== 'visitato');
      if (oraBox) oraBox.classList.toggle('hidden', selFase.value !== 'appuntamento');
    });
    const save = box.querySelector('[data-pipe-save]');
    if (save) save.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const fase = selFase ? selFase.value : 'selezionato';
      const v = {
        fase,
        data: box.querySelector('[data-pipe-data]')?.value || oggiIso(),
        note: String(box.querySelector('[data-pipe-note]')?.value || '').slice(0, 2000),
        url: a.url || '',
        titolo: a.titolo || '',
      };
      const impRaw = box.querySelector('[data-pipe-off-importo]')?.value;
      const offData = box.querySelector('[data-pipe-off-data]')?.value || '';
      const offEsito = box.querySelector('[data-pipe-off-esito]')?.value || '';
      const imp = impRaw != null && impRaw !== '' ? Number(impRaw) : null;
      // L'offerta si conserva tra le fasi: si invia se c'è un importo o un esito.
      if ((imp != null && Number.isFinite(imp)) || offEsito) {
        v.offerta = { importo: imp != null && Number.isFinite(imp) ? imp : null, data: offData, esito: offEsito };
      }
      // D40: esito visita tipizzato — viaggia solo con fase 'visitato'.
      if (fase === 'visitato') {
        const ve = box.querySelector('[data-pipe-visita-esito]')?.value || '';
        v.visitaEsito = VISITA_ESITI.includes(ve) ? ve : '';
      }
      // D63: l'ora esiste solo per la fase appuntamento; le altre fasi non la
      // toccano (omessa = il server conserva quella registrata).
      if (fase === 'appuntamento') {
        const oraVal = box.querySelector('[data-pipe-ora]')?.value || '';
        v.ora = /^([01]\d|2[0-3]):[0-5]\d$/.test(oraVal) ? oraVal : '';
      }
      const prev = vocePipeline(a);
      const keys = pipelineKeys(a);
      // Conferma solo se la fase CAMBIA: risalvare le note senza toccare lo
      // stato è un'operazione normale e non deve chiedere conferma.
      const faseCambia = (prev?.fase || '') !== fase;
      if (faseCambia) {
        const daFase = pipeLabel(prev?.fase) || 'nessuna fase';
        const okFase = await confermaStato({
          titolo: '💾 Cambio fase',
          testo: `<b>${esc(a.titolo || a.id)}</b><br>Da <b>${esc(daFase)}</b> a <b>${esc(pipeLabel(fase))}</b>.${PIPE_FASI.indexOf(fase) < PIPE_FASI.indexOf(prev?.fase) ? '<br><span class="conf-warn">⚠ Si torna indietro nella trattativa.</span>' : ''}`,
          scelte: [{ id: 'ok', label: 'Cambia fase', classe: 'crm-primary', icona: '💾' }],
        });
        if (!okFase) return;
      }
      // Aggiornamento ottimistico locale su tutte le chiavi (replica server).
      const entry = {
        ...(prev || {}),
        fase: v.fase, data: v.data, note: v.note,
        ora: v.ora !== undefined ? v.ora : (prev?.ora || ''),
        url: a.url || '', titolo: a.titolo || '',
        visitaEsito: fase === 'visitato' ? v.visitaEsito : (prev?.visitaEsito || ''),
        offerta: v.offerta || prev?.offerta || { importo: null, data: '', esito: '' },
        storico: prev?.storico || [],
        updatedAt: new Date().toISOString(),
      };
      for (const k of keys) PIPE.byKey[k] = { ...entry };
      pipeCacheSave();
      save.disabled = true;
      const res = await withButtonBusy(save, () => pipePush({ op: 'save', keys, v }));
      if (!res.ok) {
        const err = box.querySelector('[data-pipe-err]');
        // D55: il 409 è un rifiuto definitivo del server → rollback immediato
        // (lo stato ottimistico non deve restare visibile) e messaggio che
        // spiega la transizione e le fasi ammesse.
        const rifiutata = res.status === 409;
        // D40: con l'outbox attiva la scrittura NON è persa: niente rollback,
        // lo stato ottimistico resta e il banner mostra la coda. Su file:// e
        // server solo statico (404/405) resta il comportamento storico.
        const inCoda = !rifiutata && location.protocol !== 'file:' && res.status !== 404 && res.status !== 405;
        if (!inCoda) {
          for (const k of keys) { if (prev) PIPE.byKey[k] = prev; else delete PIPE.byKey[k]; }
          if (rifiutata) pipeCacheSave(); // la cache locale segue il rollback
        }
        if (err) {
          err.classList.remove('hidden');
          err.textContent = rifiutata
            ? pipeTransizioneMsg(res.body)
            : (inCoda
              ? '⚠ Salvataggio in coda offline: si invia al ritorno della rete.'
              : (res.status === 0 ? '⚠ Salvataggio non riuscito: server non raggiungibile.' : `⚠ Salvataggio non riuscito: ${res.body?.error || 'errore ' + res.status}`));
        }
        save.disabled = false;
        // Nessun render() sul rifiuto: rifare la vista distruggerebbe il box
        // (e con esso il messaggio appena scritto nello span inline). Lo stato
        // locale è già tornato a quello del server.
        return;
      }
      // D40: visita con esito 'scartare' → proposta di scarto, MAI automatica.
      if (fase === 'visitato' && v.visitaEsito === 'scartare' && !isScartato(a)) {
        await confermaStato({
          titolo: '🗑 Scarto dopo la visita',
          testo: `La visita di <b>${esc(a.titolo || a.id)}</b> è segnata come negativa.<br>Vuoi scartare l'annuncio? Il motivo sarà «Visita negativa» più le note della visita.`,
          scelte: [{ id: 'ok', label: 'Scarta annuncio', classe: 'crm-primary', icona: '🗑' }],
          esegui: () => scartaAd(a, 'Visita negativa: ' + (v.note || ''), ['altro']),
        });
      }
      render();
    });
    const del = box.querySelector('[data-pipe-del]');
    if (del) del.addEventListener('click', (ev) => { ev.stopPropagation(); pipeRimuovi(a); });
    // D40: export .ics del singolo appuntamento (fase appuntamento con data).
    const ics = box.querySelector('[data-pipe-ics]');
    if (ics) ics.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const e = vocePipeline(a);
      if (!e || e.fase !== 'appuntamento' || !e.data) return;
      icsScarica([pipeIcsEvent(a, e)], `radar-visite-${oggiIso()}.ics`);
    });
    // D63: «Inserisci appuntamento» — modale data/ora/note, poi salvataggio con
    // la stessa macchina a stati del form (conferma, 409, outbox, render).
    const app = box.querySelector('[data-pipe-app]');
    if (app) app.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const prev = vocePipeline(a);
      if (!prev || !PIPE_APP_FASI.includes(prev.fase)) return;
      const dati = await apriAppModal(a, prev);
      if (!dati) return;
      const v = { fase: 'appuntamento', data: dati.data, ora: dati.ora, note: dati.note, url: a.url || '', titolo: a.titolo || '' };
      const keys = pipelineKeys(a);
      if ((prev.fase || '') !== 'appuntamento') {
        const daFase = pipeLabel(prev.fase) || 'nessuna fase';
        const okFase = await confermaStato({
          titolo: '📅 Inserisci appuntamento',
          testo: `<b>${esc(a.titolo || a.id)}</b><br>Da <b>${esc(daFase)}</b> a <b>${esc(pipeLabel('appuntamento'))}</b> · ${esc(dati.data)} ${esc(dati.ora)}.${PIPE_FASI.indexOf('appuntamento') < PIPE_FASI.indexOf(prev.fase) ? '<br><span class="conf-warn">⚠ Si torna indietro nella trattativa.</span>' : ''}`,
          scelte: [{ id: 'ok', label: 'Salva appuntamento', classe: 'crm-primary', icona: '📅' }],
        });
        if (!okFase) return;
      }
      const entry = {
        ...prev,
        fase: 'appuntamento', data: dati.data, note: dati.note, ora: dati.ora,
        url: a.url || '', titolo: a.titolo || '',
        storico: prev.storico || [],
        updatedAt: new Date().toISOString(),
      };
      for (const k of keys) PIPE.byKey[k] = { ...entry };
      pipeCacheSave();
      const res = await pipePush({ op: 'save', keys, v });
      if (!res.ok) {
        const rifiutata = res.status === 409;
        const inCoda = !rifiutata && location.protocol !== 'file:' && res.status !== 404 && res.status !== 405;
        if (!inCoda) {
          for (const k of keys) PIPE.byKey[k] = prev;
          if (rifiutata) pipeCacheSave();
        }
        openAdsToast(rifiutata
          ? esc(pipeTransizioneMsg(res.body))
          : (inCoda
            ? '⚠ Salvataggio in coda offline: si invia al ritorno della rete.'
            : (res.status === 0 ? '⚠ Salvataggio non riuscito: server non raggiungibile.' : `⚠ Salvataggio non riuscito: ${res.body?.error || 'errore ' + res.status}`)), 12000);
        return;
      }
      render();
    });
    // D63: mail al supporter — solo su click esplicito, mai al salvataggio.
    const mail = box.querySelector('[data-pipe-mail]');
    if (mail) mail.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const e = vocePipeline(a);
      if (!e || e.fase !== 'appuntamento' || !e.data) return;
      pipeInviaMailto(a, e);
    });
  }

  // ------------------------------------------------- export .ics (D40)
  // Gemello client di core/ics.mjs — duplicazione CONSAPEVOLE come per
  // scarti-core: il sito carica i core come <script> UMD copiati da
  // build-site.mjs, che qui non si può toccare; il modulo ESM resta per i test
  // Node (test-ics.mjs). Se cambi la logica, allinea entrambi.
  function icsEscapeClient(value) {
    return String(value ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r\n|\r|\n/g, '\\n');
  }
  function foldIcsLineClient(line) {
    const bytes = (s) => new TextEncoder().encode(s).length;
    if (bytes(line) <= 75) return line;
    const out = [];
    let cur = '';
    let curBytes = 0;
    let limit = 75;
    for (const ch of line) {
      const b = bytes(ch);
      if (curBytes + b > limit) { out.push(cur); cur = ''; curBytes = 0; limit = 74; }
      cur += ch;
      curBytes += b;
    }
    if (cur) out.push(cur);
    return out.join('\r\n ');
  }
  function buildIcsClient(events) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//radar-flip//radar//IT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
    for (const ev of Array.isArray(events) ? events : []) {
      if (!ev || !ev.uid) continue;
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ev.date || ''));
      if (!m) continue;
      const timed = icsTimedRangeClient(ev.date, ev.time, ev.durationMinutes);
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${icsEscapeClient(ev.uid)}@radar-flip`);
      lines.push(`DTSTAMP:${stamp}`);
      if (timed) {
        lines.push(`DTSTART;TZID=Europe/Rome:${timed.start}`);
        lines.push(`DTEND;TZID=Europe/Rome:${timed.end}`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${m[1]}${m[2]}${m[3]}`);
      }
      lines.push(`SUMMARY:${icsEscapeClient(ev.title || '')}`);
      if (ev.description) lines.push(`DESCRIPTION:${icsEscapeClient(ev.description)}`);
      if (ev.url) lines.push(`URL:${icsEscapeClient(ev.url)}`);
      if (ev.location) lines.push(`LOCATION:${icsEscapeClient(ev.location)}`);
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.map(foldIcsLineClient).join('\r\n') + '\r\n';
  }
  // D63: gemello di icsTimedRange in core/ics.mjs — evento con orario
  // (Europe/Rome) e durata in minuti (default 60); null se ora assente/invalida.
  function icsTimedRangeClient(date, time, durationMinutes = 60) {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(time || ''));
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
    if (!m || !d) return null;
    const dur = Number.isFinite(Number(durationMinutes)) && Number(durationMinutes) > 0 ? Math.round(Number(durationMinutes)) : 60;
    const pad = (n) => String(n).padStart(2, '0');
    const base = new Date(Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(m[1]), Number(m[2]), 0));
    if (Number.isNaN(base.getTime())) return null;
    const fine = new Date(base.getTime() + dur * 60000);
    const fmt = (x) => `${x.getUTCFullYear()}${pad(x.getUTCMonth() + 1)}${pad(x.getUTCDate())}T${pad(x.getUTCHours())}${pad(x.getUTCMinutes())}00`;
    return { start: fmt(base), end: fmt(fine) };
  }
  // Evento calendario da una entry pipeline in fase appuntamento.
  function pipeIcsEvent(a, e) {
    return {
      uid: String(a.id),
      date: e.data,
      time: e.ora || '',
      durationMinutes: 60,
      title: `Visita: ${a.titolo || a.id}`,
      description: [e.note || '', a.prezzo > 0 ? `Prezzo richiesto: ${eur(a.prezzo)}` : '', a.agenzia ? `Agenzia: ${a.agenzia}` : ''].filter(Boolean).join('\n'),
      url: a.url || e.url || '',
      location: [a.indirizzo, subzona(a.zona) || a.zona, a.comune].filter(Boolean).join(', '),
    };
  }
  // Download via Blob (il modulo core resta puro: niente DOM lì).
  function icsScarica(events, nome) {
    const blob = new Blob([buildIcsClient(events)], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = nome;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  // Tutti gli appuntamenti futuri/odierni della pipeline (vista Pipeline).
  function pipeAppuntamentiFuturi() {
    const oggi = oggiIso();
    const out = [];
    const visti = new Set();
    for (const a of VIEWS.pipeline.rows()) {
      const e = a._soloPipeline ? a._pipeEntry : vocePipeline(a);
      if (!e || e.fase !== 'appuntamento' || !e.data || e.data < oggi || visti.has(e)) continue;
      visti.add(e);
      out.push(pipeIcsEvent(a, e));
    }
    return out;
  }

  // ------------------------------------------------- vista «Oggi prima» 🎯
  // Scarto riapribile (D38): scartato per prezzo, e il prezzo attuale è
  // sceso di almeno il 10% rispetto a quello congelato nello scarto.
  const scartoRiapribile = (a) => {
    if (!isScartato(a)) return false;
    const s = entryScarto(a);
    return Boolean(s && (s.categorie || []).includes('prezzo') && s.prezzo > 0 && a.prezzo != null && a.prezzo <= s.prezzo * 0.9);
  };
  // D40: trattative pendenti dalla pipeline. Giorni dalla data fase (ISO,
  // differenza in giorni solari UTC: niente sorprese di fuso/ora legale).
  const pipeGiorniDa = (data) => {
    const t = Date.parse(String(data || '') + 'T00:00:00Z');
    const o = Date.parse(oggiIso() + 'T00:00:00Z');
    return Number.isFinite(t) && Number.isFinite(o) ? Math.round((o - t) / 86400000) : null;
  };
  // Tipo pipeline pendente dell'annuncio (null = nessuna urgenza di trattativa):
  // visita scaduta/oggi > sollecito offerta (≥3gg) > da ricontattare (≥7gg).
  function pipePendTipo(e) {
    if (!e || !e.data) return null;
    if (e.fase === 'appuntamento' && e.data <= oggiIso()) return e.data === oggiIso() ? 'visitaOggi' : 'visitaScaduta';
    const gg = pipeGiorniDa(e.data);
    // D41: appena il supporter approva, l'azione e' dell'utente: telefonare
    // all'agenzia che gestisce l'annuncio. Resta in coda finche' la fase non
    // passa a 'contattato' (o la trattativa non viene rimossa).
    if (e.fase === 'selezionato') return 'daContattare';
    if (e.fase === 'offerta' && !(e.offerta?.esito) && gg != null && gg >= 3) return 'sollecito';
    if (e.fase === 'contattato' && gg != null && gg >= 7) return 'ricontattare';
    return null;
  }
  const pipePend = (a) => pipePendTipo(a._soloPipeline ? a._pipeEntry : vocePipeline(a));
  // Classi d'urgenza (ordine = priorità): trattative prima dei riapribili.
  const OGGI_TIPI = ['Visita scaduta', 'Visita oggi', 'Da contattare', 'Sollecito offerta', 'Da ricontattare', 'Riapribile', 'Ribassato', 'Nuovo', 'Selezionato'];
  const oggiClasseBase = (a) => scartoRiapribile(a) ? 5 : a.ledger?.ribassatoOggi ? 6 : a.ledger?.nuovo ? 7 : 8;
  const oggiClasse = (a) => {
    const t = pipePend(a);
    if (t === 'visitaScaduta') return 0;
    if (t === 'visitaOggi') return 1;
    if (t === 'daContattare') return 2;
    if (t === 'sollecito') return 3;
    if (t === 'ricontattare') return 4;
    return oggiClasseBase(a);
  };
  const oggiTipo = (a) => OGGI_TIPI[oggiClasse(a)];
  function oggiPrioBadge(a) {
    const c = oggiClasse(a);
    // Badge combinati: la riga pipeline che è ANCHE ribassata/nuova/riapribile
    // compare una volta sola, con entrambe le etichette.
    let extra = '';
    if (c <= 4) {
      if (scartoRiapribile(a)) extra = ' ' + badge('↩ RIAPRIBILE', 'giallo');
      else if (a.ledger?.ribassatoOggi) extra = ' ' + badge('▼ RIBASSATO', 'giallo');
      else if (a.ledger?.nuovo) extra = ' ' + badge('NUOVO', 'verde');
    }
    if (c === 0) return badge('⏰ VISITA SCADUTA', 'rosso') + extra;
    if (c === 1) return badge('📅 VISITA OGGI', 'rosso') + extra;
    if (c === 2) return badge('🤝 DA CONTATTARE', 'giallo') + extra;
    if (c === 3) return badge('📨 SOLLECITO OFFERTA', 'giallo') + extra;
    if (c === 4) return badge('📞 DA RICONTATTARE', 'giallo') + extra;
    if (c === 5) return badge('↩ RIAPRIBILE', 'giallo');
    if (c === 6) {
      const d = a.ledger?.deltaOggi;
      return badge('▼ RIBASSATO' + (d && d.pct != null ? ' ' + num(d.pct, 1) + '%' : ''), 'giallo');
    }
    if (c === 7) return badge('NUOVO', 'verde');
    // D42: «Selezionato» = approvato dal supporter ma non ancora in pipeline
    // (nessuna fase scelta a mano); il passo «da contattare» è la classe 2.
    return badge('🤝 SELEZIONATO', 'info');
  }
  // Ordinamento composito: classe d'urgenza, poi pct delta più negativa,
  // poi probabilità decision più alta, poi prezzo più basso.
  function oggiScore(a) {
    const classe = oggiClasse(a);
    const pct = Number(a.ledger?.deltaOggi?.pct);
    const prob = Number(a.decision?.risposte?.promettente?.probability);
    const prezzo = Number(a.prezzo);
    return [classe, Number.isFinite(pct) ? pct : 0, Number.isFinite(prob) ? -prob : 0, Number.isFinite(prezzo) ? prezzo : Infinity];
  }
  const oggiSortVal = (a) => {
    const [c, pct, np, pr] = oggiScore(a);
    return c * 1e15 + (Math.max(-100, Math.min(100, pct)) + 100) * 1e12 + (np + 1) * 1e9 + Math.min(pr, 1e8);
  };
  // D40: dentro la stessa classe pipeline le date più vecchie (più urgenti)
  // vengono prima; il sort composito storico resta per le classi 4-7.
  const oggiSortValD40 = (a) => {
    const c = oggiClasse(a);
    if (c <= 4) {
      const e = a._soloPipeline ? a._pipeEntry : vocePipeline(a);
      const gg = pipeGiorniDa(e?.data);
      return c * 1e15 + Math.max(0, 9999 - (gg ?? 0)) * 1e9;
    }
    return oggiSortVal(a);
  };
  const oggiDeltaCell = (a) => {
    const d = a.ledger?.deltaOggi;
    if (!d || d.da == null || d.a == null) return '';
    return `${eur(d.da)} → ${eur(d.a)}${d.pct != null ? ` <span class="badge giallo">${num(d.pct, 1)}%</span>` : ''}`;
  };

  // ------------------------------- D40: pannello «Attività pendenti» (Oggi)
  // Blocco HTML dedicato sopra la tabella della vista Oggi (index.html non si
  // tocca: sezione creata in JS, come crm-section/admin-section). Conteggi
  // cliccabili → filtro Tipo della vista (state.extra). Si aggiorna a ogni
  // render della vista oggi. Inviti agente: conteggio SOLO se la vista
  // Valutazioni ha già caricato l'elenco (crmList) — nessuna nuova API.
  function ensureOggiPendSection() {
    let sec = $('#oggi-pend');
    if (!sec) {
      sec = document.createElement('section');
      sec.id = 'oggi-pend';
      sec.className = 'hidden';
      // C3: slot unico #view-toolbar (fallback: prima di #table-wrap).
      const slot = $('#view-toolbar');
      if (slot) slot.appendChild(sec);
      else {
        const wrap = $('#table-wrap');
        if (wrap && wrap.parentNode) wrap.parentNode.insertBefore(sec, wrap);
        else document.querySelector('.main').appendChild(sec);
      }
    }
    return sec;
  }
  // Pool del fronte corrente per la vista Oggi (senza filtri di vista).
  const oggiPool = () => (isGlobal() ? (D.global?.ads || []) : (D.portals.find((p) => p.id === state.portal)?.ads || [])).filter((a) => !isAffitto(a));
  function renderOggiPendPanel() {
    const sec = ensureOggiPendSection();
    const on = state.view === 'oggi';
    sec.classList.toggle('hidden', !on);
    if (!on) {
      if (sec._radarHtml !== '') { sec.innerHTML = ''; sec._radarHtml = ''; }
      return;
    }
    const rows = VIEWS.oggi.rows();
    const n = (tipo) => rows.filter((a) => oggiTipo(a) === tipo).length;
    const chip = (label, count, tipo, cls) => `<button type="button" class="oggi-pend-chip${state.extra === tipo ? ' active' : ''}" data-pend-tipo="${esc(tipo)}" title="Filtra la coda su: ${esc(label)}"><span class="oggi-pend-n ${cls}">${count}</span> ${esc(label)}</button>`;
    let html = '<div class="oggi-pend-head">📌 Attività pendenti</div><div class="oggi-pend-chips">'
      + chip('Visite oggi', n('Visita oggi'), 'Visita oggi', 'rosso')
      + chip('Visite scadute', n('Visita scaduta'), 'Visita scaduta', 'rosso')
      // D41: selezionati dal supporter e non ancora contattati — è l'azione
      // dell'utente (telefonare all'agenzia che gestisce l'annuncio).
      + chip('Da contattare', n('Da contattare'), 'Da contattare', 'giallo')
      + chip('Offerte in attesa (≥3gg)', n('Sollecito offerta'), 'Sollecito offerta', 'giallo')
      + chip('Contatti da fare (≥7gg)', n('Da ricontattare'), 'Da ricontattare', 'giallo')
      // Riapribili: conteggio sul pool COMPLETO — una riga che è anche trattativa
      // pendente compare una volta sola in coda (priorità più alta) ma qui il
      // riapribile non deve sparire dal conteggio.
      + chip('Riapribili per ribasso', oggiPool().filter(scartoRiapribile).length, 'Riapribile', 'giallo');
    // Inviti agente attivi non conclusi: solo dallo stato già caricato dalla
    // vista Valutazioni (crmList). Se non disponibile la voce si omette.
    if (Array.isArray(crmList)) {
      const attivi = crmList.filter((r) => !r.closedAt && !r.revokedAt && Number(r.expiresAt) > Date.now()).length;
      html += `<button type="button" class="oggi-pend-chip" data-pend-view="valutazioni" title="Richieste di valutazione inviate al supporter, attive e non concluse (apre la vista Valutazioni)"><span class="oggi-pend-n info">${attivi}</span> Inviti supporter attivi</button>`;
    }
    if (state.extra) html += '<button type="button" class="oggi-pend-chip oggi-pend-clear" data-pend-tipo="" title="Togli il filtro">✕ tutti</button>';
    html += '</div>';
    if (sec._radarHtml !== html) { sec.innerHTML = html; sec._radarHtml = html; }
    if (!sec._radarBound) {
      sec._radarBound = true;
      sec.onclick = (ev) => {
        const t = ev.target.closest ? ev.target.closest('[data-pend-tipo],[data-pend-view]') : null;
        if (!t || !sec.contains(t)) return;
        if (t.dataset.pendView) {
          state.view = t.dataset.pendView;
          state.sortKey = null; state.expanded = null; state.extra = '';
        } else {
          state.extra = t.dataset.pendTipo || '';
        }
        render();
      };
    }
  }
  // Toolbar della vista Pipeline: export .ics di TUTTI gli appuntamenti ≥ oggi.
  function ensurePipeToolsSection() {
    let sec = $('#pipe-tools');
    if (!sec) {
      sec = document.createElement('section');
      sec.id = 'pipe-tools';
      sec.className = 'hidden';
      // C3: slot unico #view-toolbar (fallback: prima di #table-wrap).
      const slot = $('#view-toolbar');
      if (slot) slot.appendChild(sec);
      else {
        const wrap = $('#table-wrap');
        if (wrap && wrap.parentNode) wrap.parentNode.insertBefore(sec, wrap);
        else document.querySelector('.main').appendChild(sec);
      }
    }
    return sec;
  }
  function renderPipeToolbar() {
    const sec = ensurePipeToolsSection();
    const on = state.view === 'pipeline';
    sec.classList.toggle('hidden', !on);
    if (!on) {
      if (sec._radarHtml !== '') { sec.innerHTML = ''; sec._radarHtml = ''; }
      return;
    }
    const evs = pipeAppuntamentiFuturi();
    const html = `<button type="button" class="btn-pipe-ics" id="pipe-ics-all"${evs.length ? '' : ' disabled'} title="Esporta in .ics tutti gli appuntamenti con data da oggi in poi">📅 Calendario (${evs.length} appuntament${evs.length === 1 ? 'o' : 'i'})</button>`;
    if (sec._radarHtml !== html) {
      sec.innerHTML = html;
      sec._radarHtml = html;
      const btn = $('#pipe-ics-all');
      if (btn) btn.onclick = () => {
        const eventi = pipeAppuntamentiFuturi();
        if (eventi.length) icsScarica(eventi, `radar-visite-${oggiIso()}.ics`);
      };
    }
  }

  // ------------------------------------------------------------- viste
  const VIEWS = {
    dashboard: {},
        // Vista Mappa: selezionati BIG/SMA/MIC su mappa full screen (stessa
        // regola della dashboard). rows() serve all'hash routing (open=<id>).
        mappa: {
          rows: () => [...selBigAds(), ...selSmaAds(), ...selMicAds()],
        },
    // Vista «Selezionati» (D59): lo stesso insieme della Mappa (stessa regola
    // della dashboard: BIG > SMA > MIC, un annuncio per profilo) ma in tabella,
    // con la categoria in colonna e il filtro Profilo. Sola lettura.
    selezionati: {
      rows: () => [...selBigAds(), ...selSmaAds(), ...selMicAds()],
      sortKey: 'pmq', sortDir: 1,
      extra: { label: 'Profilo', get: (a) => profiloDi(a), options: PROFILI },
      cols: () => [
        col('profilo', 'Profilo', (a) => profiloBadge(profiloDi(a)), (a) => profiloDi(a)),
        ...(isGlobal() ? [fonteCol()] : []),
        ...(dupCol() ? [dupCol()] : []),
        ...baseCols(),
        col('rankPoi', 'Rank POI', (a) => num(a.poi?.rank), (a) => a.poi?.rank, true),
      ],
    },
    big: {
      rows: () => flipAds(),
      sortKey: 'pmq', sortDir: 1,
      extra: { label: 'Esito BIG', get: (a) => a.esito, options: ['Selezionato', 'Escluso'] },
      cols: () => [
        col('esito', 'Esito BIG', (a) => badge(a.esito, a.esito), (a) => a.esito),
        ...(isGlobal() ? [fonteCol()] : []),
        ...(dupCol() ? [dupCol()] : []),
        ...baseCols(),
        col('rankPoi', 'Rank POI', (a) => a.esito === 'Selezionato' ? num(a.poi?.rank) : '', (a) => a.esito === 'Selezionato' ? a.poi?.rank : null, true),
      ],
    },
    mic: {
      rows: () => flipAds().filter((a) => a.esito !== 'Selezionato' && a.esitoSma !== 'Selezionato'),
      sortKey: 'pmq', sortDir: 1,
      extra: { label: 'Esito MIC', get: (a) => a.esitoMic, options: ['Selezionato', 'Escluso'] },
      cols: () => [
        col('esitoMic', 'Esito MIC', (a) => badge(a.esitoMic, a.esitoMic), (a) => a.esitoMic),
        ...(isGlobal() ? [fonteCol()] : []),
        ...(dupCol() ? [dupCol()] : []),
        ...baseCols(),
        col('rankPoi', 'Rank POI', (a) => a.esitoMic === 'Selezionato' ? num(a.poi?.rank) : '', (a) => a.esitoMic === 'Selezionato' ? a.poi?.rank : null, true),
      ],
    },
    sma: {
      rows: () => flipAds().filter((a) => a.esito !== 'Selezionato'),
      sortKey: 'pmq', sortDir: 1,
      extra: { label: 'Esito SMA', get: (a) => a.esitoSma, options: ['Selezionato', 'Escluso'] },
      cols: () => [
        col('esitoSma', 'Esito SMA', (a) => badge(a.esitoSma, a.esitoSma), (a) => a.esitoSma),
        ...(isGlobal() ? [fonteCol()] : []),
        ...(dupCol() ? [dupCol()] : []),
        ...baseCols(),
        col('rankPoi', 'Rank POI', (a) => a.esitoSma === 'Selezionato' ? num(a.poi?.rank) : '', (a) => a.esitoSma === 'Selezionato' ? a.poi?.rank : null, true),
      ],
    },
    // Vista «Esclusi auto»: gli annunci del pool operativo che NESSUN profilo
    // prende (BIG, SMA e MIC tutti «Escluso»). È l'altra faccia di «Tutti»:
    // 341 = 49 selezionati + 292 esclusi automatici. Distinta dagli Scarti
    // (nascosti a mano o dal supporter) e dai «senza margine», che restano
    // fuori dal pool (statoFlipInutile): qui c'è solo ciò che il valutatore
    // ha scartato, con il motivo in chiaro. SOLA LETTURA.
    esclusi: {
      rows: () => flipAds().filter((a) => a.esito !== 'Selezionato' && a.esitoSma !== 'Selezionato' && a.esitoMic !== 'Selezionato'),
      sortKey: 'pmq', sortDir: 1,
      // Filtro per codice di esclusione (catalogo core/criteri.mjs, esposto in
      // data.js come reasonCodes). Le opzioni si ricavano dai dati correnti:
      // niente elenco cablato da tenere allineato al catalogo.
      extra: {
        label: 'Motivo',
        // La prima voce è la sentinella «Selezione incompleta» (D61): non è un
        // reasonCode ma un predicato per profilo.
        multi: (a, codice) => (codice === EXTRA_INCOMPLETA
          ? selezioneIncompleta(a)
          : codiciStorici(a).includes(codice)),
        get options() { return [EXTRA_INCOMPLETA, ...motiviAutoOptions(VIEWS.esclusi.rows(), codiciStorici)]; },
        optionLabel: (c) => (c === EXTRA_INCOMPLETA ? 'Selezione incompleta (dati mancanti)' : motivoAutoLabel(c)),
      },
      cols: () => [
        col('esito', 'BIG', (a) => badge(a.esito, a.esito), (a) => a.esito),
        col('esitoSma', 'SMA', (a) => a.esito === 'Selezionato' ? '—' : badge(a.esitoSma, a.esitoSma), (a) => a.esitoSma),
        col('esitoMic', 'MIC', (a) => (a.esito === 'Selezionato' || a.esitoSma === 'Selezionato') ? '—' : badge(a.esitoMic, a.esitoMic), (a) => a.esitoMic),
        col('motivoAuto', 'Perché è escluso', motivoAutoCell, (a) => codiciStorici(a)[0] || ''),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
      ],
    },
    tutti: {
      rows: () => flipAds(),
      sortKey: 'pmq', sortDir: 1,
      cols: () => [
        col('esito', 'BIG', (a) => badge(a.esito, a.esito), (a) => a.esito),
        col('esitoSma', 'SMA', (a) => a.esito === 'Selezionato' ? '—' : badge(a.esitoSma, a.esitoSma), (a) => a.esitoSma),
        col('esitoMic', 'MIC', (a) => (a.esito === 'Selezionato' || a.esitoSma === 'Selezionato') ? '—' : badge(a.esitoMic, a.esitoMic), (a) => a.esitoMic),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
        col('flip', 'FLIP', (a) => a.flip?.candidato ? badge(num(a.flip.roi, 1) + '%', a.flip.semaforo) : '—', (a) => a.flip?.candidato ? a.flip.roi : null, true),
      ],
    },
    // ---- viste comuni dei profili: pool ed esiti del profilo attivo.
    profSel: {
      profiled: true,
      rows: () => profileRows().filter((a) => profEsito(a) === 'Selezionato'),
      get sortKey() { return profPortal() === 'colli' ? 'prezzo' : 'pmq'; }, sortDir: 1,
      cols: () => profPortal() === 'colli' ? colliCols() : [
        col('esito', 'Esito', (a) => badge(profEsito(a) || '—', profEsito(a)), (a) => profEsito(a) || ''),
        ...(isGlobal() ? [fonteCol()] : []),
        ...(dupCol() ? [dupCol()] : []),
        ...baseCols(),
        col('rankPoi', 'Rank POI', (a) => profEsito(a) === 'Selezionato' ? num(a.poi?.rank) : '', (a) => a.poi?.rank, true),
      ],
    },
    profMappa: {
      profiled: true,
      rows: () => VIEWS.profSel.rows(),
    },
    profEsclusi: {
      profiled: true,
      rows: () => {
        const esclusi = profileRows().filter((a) => profEsito(a) !== 'Selezionato');
        if (state.profile !== 'abitazione') return esclusi;
        return esclusi.filter((a) => String(a.comune || '').trim().toLowerCase() === 'pianoro'
          && Number(a.bagni ?? a.bagniAI) !== 1);
      },
      get sortKey() { return profPortal() === 'colli' ? 'quasiRank' : 'pmq'; },
      get sortDir() { return profPortal() === 'colli' ? -1 : 1; },
      extra: {
        label: 'Motivo',
        multi: (a, codice) => (codice === EXTRA_INCOMPLETA
          ? profIncompleta(a)
          : profCodes(a).includes(codice)),
        get options() { return [EXTRA_INCOMPLETA, ...motiviAutoOptions(VIEWS.profEsclusi.rows(), profCodes)]; },
        optionLabel: (c) => (c === EXTRA_INCOMPLETA ? 'Selezione incompleta (dati mancanti)' : motivoAutoLabel(c)),
      },
      cols: () => profPortal() === 'colli' ? [...colliCols(), col('motivoAuto', 'Perché è escluso', motivoProfiloCell, (a) => profMotiv(a))] : [
        col('esito', 'Esito', (a) => badge(profEsito(a) || '—', profEsito(a)), (a) => profEsito(a) || ''),
        col('motivoAuto', 'Perché è escluso', motivoProfiloCell, (a) => profCodes(a)[0] || ''),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
      ],
    },
    profTutti: {
      profiled: true,
      rows: () => profileRows(),
      get sortKey() { return profPortal() === 'colli' ? 'quasiRank' : 'pmq'; },
      get sortDir() { return profPortal() === 'colli' ? -1 : 1; },
      extra: { label: 'Esito', get: (a) => profEsito(a) || '', get options() { return [...new Set(profileRows().map((a) => profEsito(a)).filter(Boolean))]; } },
      cols: () => profPortal() === 'colli' ? colliCols() : [
        col('esito', 'Esito', (a) => badge(profEsito(a) || '—', profEsito(a)), (a) => profEsito(a) || ''),
        col('motivoAuto', 'Motivo', (a) => (profEsito(a) === 'Selezionato' ? '—' : motivoProfiloCell(a)), (a) => profCodes(a)[0] || ''),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
        col('flip', 'FLIP', (a) => a.flip?.candidato ? badge(num(a.flip.roi, 1) + '%', a.flip.semaforo) : '—', (a) => a.flip?.candidato ? a.flip.roi : null, true),
      ],
    },
    // `profInfo`: vista senza tabella (maschera parametri, resa da
    // renderProfInfo). Esiste in VIEWS per il routing (`profiled: true`).
    profInfo: { profiled: true, rows: () => [] },

    scarti: {
      rows: () => allProfileAds().filter(isScartato),
      sortKey: 'scartoData', sortDir: -1,
      cols: () => [
        col('scartoData', 'Scartato il', (a) => {
          const s = entryScarto(a) || {};
          return esc(s.data || '');
        }, (a) => (entryScarto(a) || {}).data || ''),
        // Badge delle categorie accanto al motivo; il testo resta nel title per
        // non alzare le righe (la colonna può arrivare a 2000 caratteri).
        // D37/D42: badge 🤝 supporter quando lo scarto arriva da una valutazione.
        col('scartoMotivo', 'Motivo', (a) => {
          const s = entryScarto(a) || {};
          // Discoverability (punto 7): per gli scarti agente un «↩ Riattiva»
          // esplicito accanto al badge 🤝 (stesso handler del 🗑 di riga).
          const agente = s.origine === 'agente'
            ? `<span class="badge info" title="Scarto del supporter: la nota della valutazione è il motivo">🤝 supporter</span> <button type="button" class="btn-ripristina btn-riattiva" data-ripristina="${esc(a.id)}" title="Riattiva l'annuncio: torna nelle liste operative">↩ Riattiva</button> `
            : '';
          const cats = (s.categorie || []).map((id) => `<span class="badge info">${esc(RM.categoriaLabel(id))}</span>`).join(' ');
          const testo = String(s.motivo || '').trim();
          const breve = testo.length > MOTIVO_TRONCA ? `${testo.slice(0, MOTIVO_TRONCA)}…` : testo;
          return `${agente || cats ? `<div class="motivo-cats">${agente}${cats}</div>` : ''}${breve ? `<span class="motivo-testo" title="${esc(testo)}">${esc(breve)}</span>` : (cats || agente ? '' : '—')}`;
        }, (a) => (entryScarto(a) || {}).motivo || ''),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
        // Il ripristino vive nella colonna di servizio 🗑 (come nelle altre
        // viste): niente colonna dedicata, niente bottone vuoto nel CSV.
      ],
    },
    // Vista Preferiti (★): registro D1 degli annunci marcati con la stella.
    // Come per gli scarti, è l'unico punto in cui la lista è visibile per intero
    // (le stelle restano comunque cliccabili in ogni vista). Il fronte Colli ha
    // la sua lista separata (portal 'colli'), coerente con la sezione D15.
    preferiti: {
      rows: () => prefPool(state.portal).filter(isPreferito).filter(notNascosto),
      sortKey: 'prefData', sortDir: -1,
      cols: () => state.portal === 'colli'
        ? colliCols()
        : [
            col('prefData', 'Preferito il', (a) => {
              const s = vocePreferito(a) || {};
              return esc(s.data || '');
            }, (a) => (vocePreferito(a) || {}).data || ''),
            ...(isGlobal() ? [fonteCol()] : []),
            ...baseCols(),
          ],
    },
    // Vista Pipeline (📋): annunci con una trattativa registrata su /api/pipeline
    // + entry il cui annuncio è sparito dal radar (righe sintetiche minimali).
    // Colonne proprie (niente baseCols): le righe sintetiche non hanno flip/ledger.
    // Unificazione 2026-11: è QUI che vivono gli immobili «Visitato» (fase della
    // pipeline, filtro Fase). Le righe orfane (annuncio sparito) restano quelle
    // con una pipeline ma senza annuncio nei dati.
    pipeline: {
      rows: pipelineRows,
      sortKey: 'pipeData', sortDir: -1,
      extra: {
        label: 'Fase',
        get: (a) => pipeLabel((a._soloPipeline ? a._pipeEntry : vocePipeline(a))?.fase || (isVisitato(a) ? 'visitato' : '')),
        options: PIPE_LABELS,
      },
      cols: () => {
        const pe = (a) => (a._soloPipeline ? a._pipeEntry : vocePipeline(a)) || {};
        return [
          col('id', 'Annuncio', (a) => selezionatoBadge(a) + (a.url
            ? `<a class="id-link" href="${esc(a.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="${esc(a.id)}">${esc(shortId(a.id))}</a>${a._soloPipeline ? ' <span class="badge giallo" title="Annuncio non più presente nei dati del radar: resta solo la pipeline">fuori radar</span>' : ''}`
            : esc(shortId(a.id))), (a) => String(a.id)),
          col('titolo', 'Titolo', (a) => esc(a.titolo || ''), (a) => a.titolo || ''),
          col('pipeFase', 'Fase', (a) => {
            const f = pe(a).fase || (isVisitato(a) ? 'visitato' : '');
            return badge(pipeLabel(f), 'info') + (pe(a).visitaEsito ? ' ' + visitaEsitoBadge(pe(a).visitaEsito) : '');
          }, (a) => PIPE_FASI.indexOf(pe(a).fase || (isVisitato(a) ? 'visitato' : ''))),
          col('pipeData', 'Data fase', (a) => { const e = pe(a); const d = esc(e.data || (isVisitato(a) ? (voceVisitato(a) || {}).data || '' : '')); return d + (e.fase === 'appuntamento' && e.ora ? ' ' + esc(e.ora) : ''); }, (a) => pe(a).data || (isVisitato(a) ? (voceVisitato(a) || {}).data || '' : '')),
          col('pipeNote', 'Note', (a) => {
            const t = String(pe(a).note || '');
            const breve = t.length > 80 ? t.slice(0, 80) + '…' : t;
            return breve ? `<span title="${esc(t)}">${esc(breve)}</span>` : '';
          }, (a) => pe(a).note || ''),
          col('pipeOfferta', 'Offerta', (a) => {
            const o = pe(a).offerta || {};
            if (o.importo == null) return '';
            return eur(o.importo) + (o.esito ? ' ' + badge(o.esito, o.esito === 'accettata' ? 'verde' : o.esito === 'rifiutata' ? 'rosso' : 'giallo') : '');
          }, (a) => pe(a).offerta?.importo, true),
          col('pipeAgg', 'Aggiornamento trattativa', (a) => { const t = Number(pe(a).updatedAt); return t > 0 ? esc(new Date(t).toISOString().slice(0, 10)) : ''; }, (a) => Number(pe(a).updatedAt) || 0, true),
          ...dateCols(),
          col('pipeDel', '', (a) => {
            // Unificazione 2026-11: gli immobili visti non hanno più una vista
            // propria; il loro «Rimetti in gioco» vive qui, nel filtro Fase
            // «Visitato» (righe reali: le orfane non hanno un annuncio).
            const reset = isVisitato(a) && !a._soloPipeline
              ? `<button type="button" class="btn-visita" data-nonvisitato="${esc(a.id)}" title="Rimetti in gioco: toglie il 🏠 e torna nelle liste operative">↩ Rimetti in gioco</button> `
              : '';
            return reset + `<button type="button" class="btn-pipe-del" data-pipe-del="${esc(a.id)}" title="Rimuove la pipeline (storico incluso)">↩ rimuovi</button>`;
          }, () => ''),
        ];
      },
    },
    // Vista Valutazioni: elenco dei lotti inviati all'agente (D1, non data.js).
    valutazioni: { title: 'Valutazioni — esiti del supporter', custom: true },
    // Vista Admin: contenitore dedicato creato in JS (come valutazioni), così
    // applyHash accetta #/global/admin senza toccare index.html.
    admin: { title: 'Admin — cruscotto, backup, sync e impostazioni', custom: true },
    multi: {
      rows: () => flipAds().filter((a) => a.multiPortale),
      sortKey: 'nfonti', sortDir: -1,
      cols: () => [
        col('nfonti', 'N. portali', (a) => badge(String(a.fonti?.length || 1), 'info'), (a) => a.fonti?.length || 1, true),
        col('portali', 'Portali', (a) => esc((a.fonti || []).map((f) => portalName(f.portale)).join(', ')), (a) => (a.fonti || []).map((f) => f.portale).join(',')),
        ...baseCols(),
        col('prezzi', 'Prezzi per portale', (a) => esc((a.fonti || []).map((f) => `${portalName(f.portale)}: ${eur(f.prezzo)}`).join(' · ')), (a) => a.prezzo, true),
      ],
    },
    // Vista «Oggi prima» (🎯): coda unica di sola lettura ordinata per urgenza.
    // Gli scarti riapribili (prezzo sceso ≥10% sotto il prezzo congelato nello
    // scarto) bypassano notNascosto: è l'unico caso in cui un nascosto rientra.
    oggi: {
      rows: () => {
        const pool = isGlobal() ? (D.global?.ads || []) : (D.portals.find((p) => p.id === state.portal)?.ads || []);
        const base = pool.filter((a) => !isAffitto(a) && (pipePend(a) || scartoRiapribile(a) || (notNascosto(a) && (a.ledger?.nuovo || a.ledger?.ribassatoOggi || isAccettato(a)))));
        // D40: trattative pendenti il cui annuncio è sparito dai dati entrano
        // come righe sintetiche (stesso meccanismo della vista Pipeline).
        // Le pipeline GLOBAL sono un registro unico: si mostrano solo sul
        // fronte global, mai sui portali/colli (niente duplicati tra fronti).
        if (!isGlobal()) return base;
        const usati = new Set();
        for (const a of pool) for (const k of chiaviDi(a)) if (PIPE.byKey[k]) usati.add(k);
        const orfane = [];
        const visti = new Set();
        for (const [k, e] of Object.entries(PIPE.byKey)) {
          if (usati.has(k) || visti.has(e) || !e || !pipePendTipo(e)) continue;
          visti.add(e);
          const i = k.indexOf(':');
          orfane.push({
            id: k,
            titolo: e.titolo || '',
            url: e.url || '',
            portale: i > 0 ? k.slice(0, i) : k,
            prezzo: null,
            _soloPipeline: true,
            _pipeKey: k,
            _pipeEntry: e,
          });
        }
        return [...base, ...orfane];
      },
      sortKey: 'oggi', sortDir: 1,
      extra: { label: 'Tipo', get: (a) => oggiTipo(a), options: OGGI_TIPI },
      cols: () => [
        col('oggi', 'Priorità', (a) => oggiPrioBadge(a), oggiSortValD40, true),
        col('oggiDelta', 'Δ prezzo oggi', oggiDeltaCell, (a) => { const p = Number(a.ledger?.deltaOggi?.pct); return Number.isFinite(p) ? p : null; }, true),
        ...(isGlobal() ? [fonteCol()] : []),
        // Righe sintetiche (annuncio fuori radar): niente flip/ledger, le
        // colonne base si svuotano da sole ma il link e la fase restano utili.
        ...baseCols().map((c) => c.key === 'id' ? col('id', 'Annuncio', (a) => a._soloPipeline
          ? `${selezionatoBadge(a)}${a.url ? `<a class="id-link" href="${esc(a.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="${esc(a.id)}">${esc(shortId(a.id))}</a>` : esc(shortId(a.id))} <span class="badge giallo" title="Annuncio non più presente nei dati del radar: resta solo la trattativa">fuori radar</span>`
          : c.render(a), c.sortVal) : c),
        col('oggiFase', 'Trattativa', (a) => {
          const e = a._soloPipeline ? a._pipeEntry : vocePipeline(a);
          if (!e) return '';
          return badge(pipeLabel(e.fase), 'info') + (e.data ? ` <span class="motiv">${esc(e.data)}${e.fase === 'appuntamento' && e.ora ? ' ' + esc(e.ora) : ''}</span>` : '') + (e.visitaEsito ? ' ' + visitaEsitoBadge(e.visitaEsito) : '');
        }, (a) => { const e = a._soloPipeline ? a._pipeEntry : vocePipeline(a); return e ? PIPE_FASI.indexOf(e.fase) : null; }, true),
      ],
    },
    novita: {
      rows: () => flipAds().filter((a) => novitaIsNuovo(a) || a.ledger?.ribassatoOggi),
      sortKey: 'novita', sortDir: 1,
      extra: { label: 'Novità', get: (a) => novitaIsNuovo(a) ? 'Nuovo' : 'Ribassato', options: ['Nuovo', 'Ribassato'] },
      cols: () => [
        col('novita', 'Novità', (a) => novitaIsNuovo(a) ? badge('NUOVO', 'verde') : badge('RIBASSATO', 'giallo'), (a) => novitaIsNuovo(a) ? 0 : 1, true),
        col('firstSeen', 'Visto dal', (a) => esc(a.ledger?.firstSeen || ''), (a) => a.ledger?.firstSeen),
        col('ggObs', 'Gg osservati', (a) => num(a.ledger?.giorniOsservati), (a) => a.ledger?.giorniOsservati, true),
        col('ribassiObs', 'Ribassi', (a) => a.ledger?.ribassiOsservati ? String(a.ledger.ribassiOsservati) : '—', (a) => a.ledger?.ribassiOsservati, true),
        ...(isGlobal() ? [fonteCol()] : []),
        ...baseCols(),
        col('esito', 'BIG', (a) => badge(a.esito, a.esito), (a) => a.esito),
        col('esitoSma', 'SMA', (a) => a.esito === 'Selezionato' ? '—' : badge(a.esitoSma, a.esitoSma), (a) => a.esitoSma),
      ],
    },
    lead: {
      rows: () => {
        if (isGlobal()) return (D.leadAffitti || []).filter(inTarget).filter(notNascosto);
        return rawAds().filter((a) => inTarget(a) && a.leadAffitto);
      },
      sortKey: 'canone', sortDir: 1,
      extra: { label: 'Profilo', get: (a) => a.leadAffitto?.profilo, options: ['BIG', 'SMA'] },
      cols: () => [
        col('profilo', 'Profilo', (a) => badge(a.leadAffitto?.profilo || '', 'info'), (a) => a.leadAffitto?.profilo),
        col('privato', 'Privato', (a) => {
          const s = a.leadAffitto?.statoPrivato || '';
          const cls = s === 'verificato' ? 'verde' : s === 'da verificare' ? 'giallo' : 'info';
          const title = s === 'da verificare' ? 'Flag inferito (agenzia assente): aprire la scheda sul portale e verificare chi pubblica prima di contattare'
            : s === 'verificato' ? `Verifica manuale del ${a.leadAffitto?.verificaPrivato?.data || '?'}: ${a.leadAffitto?.verificaPrivato?.nota || ''}`
            : 'Il portale espone il tipo di inserzionista: privato dichiarato';
          return `<span class="badge ${cls}" title="${esc(title)}">${esc(s)}</span>`;
        }, (a) => a.leadAffitto?.statoPrivato),
        ...(isGlobal() ? [fonteCol()] : []),
        col('id', 'Annuncio', (a) => `${selezionatoBadge(a)}${mortoBadge(a)}<a class="id-link" href="${esc(a.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="${esc(a.id)}">${esc(shortId(a.id))}</a>`, (a) => a.id),
        col('titolo', 'Titolo', (a) => esc(a.titolo), (a) => a.titolo),
        col('zona', 'Zona', (a) => esc(subzona(a.zona) || a.zona), (a) => subzona(a.zona)),
        col('canone', 'Canone/mese', (a) => eur(a.prezzo), (a) => a.prezzo, true),
        col('mq', 'm²', (a) => num(a.superficieMq), (a) => a.superficieMq, true),
        col('locali', 'Locali', (a) => num(a.locali), (a) => a.locali, true),
        col('camere', 'Camere', (a) => num(a.camere), (a) => a.camere, true),
        col('stato', 'Stato', (a) => esc(a.stato), (a) => a.stato),
        ...dateCols(),
      ],
    },
    affitto: {
      rows: () => {
        if (isGlobal()) return (D.opportunitaAffitti || []).filter(inTarget).filter(notNascosto);
        return rawAds().filter((a) => inTarget(a) && a.opportunitaAffitto);
      },
      sortKey: 'scoreAff', sortDir: -1,
      extra: { label: 'Livello', get: (a) => a.opportunitaAffitto?.livello, options: ['alto', 'medio', 'basso'] },
      cols: () => [
        col('scoreAff', 'Score', (a) => {
          const o = a.opportunitaAffitto;
          const cls = o?.livello === 'alto' ? 'verde' : o?.livello === 'medio' ? 'giallo' : 'info';
          const tip = (o?.segnali || []).map((s) => `${s.tipo} (${s.punti} pt): ${s.evidenza}`).join('\n');
          return `<span class="badge ${cls}" title="${esc(tip)}">${num(o?.score)}</span>`;
        }, (a) => a.opportunitaAffitto?.score, true),
        col('segnaliAff', 'Segnali', (a) => (a.opportunitaAffitto?.segnali || []).filter((s) => s.punti > 0)
          .map((s) => `<span class="badge info" title="${esc(s.evidenza)}">${esc(s.tipo)} ${s.punti}</span>`).join(' '),
        (a) => (a.opportunitaAffitto?.segnali || []).filter((s) => s.punti > 0).length, true),
        col('inserzionista', 'Chi pubblica', (a) => {
          if (a.privato === true) return a.leadAffitto?.statoPrivato === 'verificato' ? badge('privato ✓', 'verde') : badge('privato', 'info');
          return badge(a.agenzia || 'agenzia', 'giallo');
        }, (a) => a.privato === true ? 'privato' : (a.agenzia || 'agenzia')),
        ...(isGlobal() ? [fonteCol()] : []),
        col('id', 'Annuncio', (a) => `${selezionatoBadge(a)}${mortoBadge(a)}<a class="id-link" href="${esc(a.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="${esc(a.id)}">${esc(shortId(a.id))}</a>`, (a) => a.id),
        col('titolo', 'Titolo', (a) => esc(a.titolo), (a) => a.titolo),
        col('zona', 'Zona', (a) => esc(subzona(a.zona) || a.zona), (a) => subzona(a.zona)),
        col('canone', 'Canone/mese', (a) => eur(a.prezzo), (a) => a.prezzo, true),
        col('canoneMq', 'Canone €/m²', (a) => num(a.opportunitaAffitto?.canoneMq, 2), (a) => a.opportunitaAffitto?.canoneMq, true),
        col('scontoCanone', 'Sconto zona', (a) => a.opportunitaAffitto?.scontoCanone == null ? '—' : num(a.opportunitaAffitto.scontoCanone * 100, 0) + '%', (a) => a.opportunitaAffitto?.scontoCanone, true),
        col('mq', 'm²', (a) => num(a.superficieMq), (a) => a.superficieMq, true),
        col('stato', 'Stato', (a) => esc(a.stato), (a) => a.stato),
        ...dateCols(),
      ],
    },
    // ------------------------------------------------- FRONTE COLLI (D15)
    // Sezione COMPLETAMENTE SEPARATA dal radar storico: dati da payload.colli
    // (mai da global/portals), criteri hard/soft di core/colli-filters.mjs,
    // nessuna interazione con inTarget/BIG/SMA/ledger.
    colliSel: {
      rows: () => (D.colli?.ads || []).filter((a) => a.esitoColli === 'Selezionato').filter(notNascosto),
      sortKey: 'prezzo', sortDir: 1,
      cols: () => colliCols(),
    },
    colliQuasi: {
      rows: () => (D.colli?.ads || []).filter((a) => a.esitoColli === 'Quasi idoneo').filter(notNascosto),
      sortKey: 'quasiRank', sortDir: -1,
      cols: () => colliCols(),
    },
    colliTutti: {
      rows: () => (D.colli?.ads || []).filter(notNascosto),
      sortKey: 'quasiRank', sortDir: -1,
      extra: { label: 'Esito', get: (a) => a.esitoColli, options: ['Selezionato', 'Quasi idoneo'] },
      cols: () => colliCols(),
    },
  };
  // Colonne del fronte Colli: badge per criterio (pattern segnaliAff) + dati
  // essenziali. climaΔ e hardOk sono i due ordinamenti principali.
  function colliCols() {
    const criterioBadge = (c) => {
      const cls = c.ok ? 'verde' : c.na ? 'info' : 'rosso';
      const ico = c.ok ? '✓' : c.na ? '?' : '✗';
      return `<span class="badge ${cls}" title="${esc(c.label)}: ${esc(c.evidenza || 'nessuna evidenza')}">${ico} ${esc(c.label.replace(/ \(.*\)$/, ''))}</span>`;
    };
    return [
      col('esito', 'Esito', (a) => badge(a.esitoColli, a.esitoColli === 'Selezionato' ? 'verde' : 'giallo'), (a) => a.esitoColli),
      col('hardOk', 'Hard', (a) => `<span class="badge ${a.colli?.hardOk === a.colli?.hardTot ? 'verde' : 'giallo'}" title="${esc((a.colli?.manca || []).join('\n'))}">${num(a.colli?.hardOk)}/${num(a.colli?.hardTot)}</span>`, (a) => a.colli?.hardOk, true),
      col('clima', 'Clima Δ luglio', (a) => {
        const c = a.clima;
        if (!c || c.deltaMax == null) return '<span class="badge info" title="Coordinate assenti o API non raggiungibile: criterio non valutabile">n/d</span>';
        return `<span class="badge ${c.ok ? 'verde' : 'rosso'}" title="${esc(c.motivazione)}">${c.deltaMax > 0 ? '+' : ''}${num(c.deltaMax, 1)} °C</span>`;
      }, (a) => a.clima?.deltaMax, true),
      col('quota', 'Quota', (a) => {
        const q = a.quota;
        if (!q || q.elev == null) return '<span class="badge info" title="Coordinate assenti o API altimetrica non raggiungibile: criterio non valutabile">n/d</span>';
        return `<span class="badge ${q.ok ? 'verde' : 'rosso'}" title="${esc(q.motivazione)}${q.fonte ? ' · ' + esc(q.fonte) : ''}">${num(q.elev)} m</span>`;
      }, (a) => a.quota?.elev, true),
      col('quasiRank', 'Criteri', (a) => `${num(a.colli?.criteriSoddisfatti)}/${num(a.colli?.criteriTotali)} <span class="badge info" title="Punteggio bonus soft">★ ${num(a.colli?.score)}</span>`, (a) => a.colli?.quasiRank ?? a.colli?.criteriSoddisfatti, true),
      col('hard', 'Criteri hard', (a) => (a.colli?.criteri || []).filter((c) => c.tipo === 'hard').map(criterioBadge).join(' '), (a) => a.colli?.hardOk, true),
      col('id', 'Annuncio', (a) => `${selezionatoBadge(a)}${mortoBadge(a)}<a class="id-link" href="${esc(a.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="${esc(a.id)}">${esc(shortId(a.id))}</a>`, (a) => a.id),
      col('titolo', 'Titolo', (a) => esc(a.titolo), (a) => a.titolo),
      col('comune', 'Comune', (a) => esc(a.comune || subzona(a.zona) || a.zona), (a) => a.comune),
      col('prezzo', 'Prezzo', (a) => eur(a.prezzo), (a) => a.prezzo, true),
      col('mq', 'm²', (a) => num(a.superficieMq), (a) => a.superficieMq, true),
      col('camere', 'Camere', (a) => camereCell(a), (a) => a.camere ?? a.camereAI, true),
      col('bagni', 'Bagni', (a) => num(a.bagni ?? a.bagniAI), (a) => a.bagni ?? a.bagniAI, true),
      col('stato', 'Stato', (a) => esc(a.stato), (a) => a.stato),
      col('fonte', 'Fonte', (a) => badge(a.portale || 'colli'), (a) => a.portale),
      ...dateCols(),
    ];
  }
  const isColliView = () => String(state.view).startsWith('colli');
  const VIEW_LABELS = { dashboard: 'Dashboard', mappa: 'Mappa', selezionati: 'Selezionati', oggi: 'Oggi prima', novita: 'Novità', big: 'BIG', sma: 'SMA', mic: 'MIC', lead: 'Lead privati', affitto: 'Affitti → acquisto', tutti: 'Tutti', multi: 'Multi-portale', esclusi: 'Esclusi auto', preferiti: 'Preferiti', pipeline: 'Pipeline', scarti: 'Scarti', valutazioni: 'Valutazioni', admin: 'Admin', colliSel: 'Selezionati', colliQuasi: 'Quasi idonei', colliTutti: 'Tutti', profMappa: 'Mappa', profSel: 'Selezionati', profEsclusi: 'Esclusi auto', profTutti: 'Tutti', profInfo: 'Parametri' };
  // A9: il titolo della topbar usa l'etichetta breve della sidebar (niente
  // doppioni), e i criteri della vista finiscono nel tooltip del titolo.
  const VIEW_HINTS = {
    mappa: 'Selezionati BIG/SMA/MIC su mappa a tutto schermo',
    selezionati: 'Gli stessi annunci della Mappa (BIG, poi SMA, poi MIC) in tabella: filtro Profilo e colore per categoria. Sola lettura',
    oggi: 'Coda per urgenza: trattative pendenti, riaperte, ribassate, nuove e selezionate dal supporter',
    novita: 'Nuovi e ribassati dall\'ultimo run',
    big: '≤170k, almeno 2 camere',
    sma: '≤150k, 1 camera',
    mic: '≤130k, monolocale (0 camere separate)',
    tutti: 'Tutti gli annunci target (no ottimo/ristrutturato) — colonna FLIP: ROI netto dei candidati',
    esclusi: 'Esclusi da TUTTI i profili (BIG, SMA e MIC «Escluso»): nessuna scelta manuale, solo il valutatore. Filtro Motivo per capire perché, con «Selezione incompleta» (D61) per i soli dati mancanti',
    lead: 'Affitti da privato in scope: contatto manuale per chiedere interesse alla vendita',
    affitto: 'Affitti datati o sotto mercato (privati e agenzie): contatto manuale',
    multi: 'Stesso immobile pubblicato su più portali',
    preferiti: 'Annunci con la stella: registro sul server, valido su tutti i dispositivi',
    pipeline: 'Trattative in corso: fasi, offerte, storico (filtro Fase per «Visitato»)',
    scarti: 'Annunci nascosti: manuali e del supporter, ripristinabili',
    valutazioni: 'Valutazioni del supporter: esiti e note sulle trattative',
    admin: 'Cruscotto run, backup D1, sync prod→dev e impostazioni globali',
    colliSel: 'Tutti i criteri hard soddisfatti',
    colliQuasi: 'Ordinati per criteri soddisfatti',
    colliTutti: 'Selezionati + quasi idonei',
    profSel: 'Annunci presi da questo profilo (esito del valutatore con i suoi parametri)',
    profMappa: 'Annunci selezionati da questo profilo, sulla mappa',
    profEsclusi: 'Annunci del pool scartati da questo profilo: colonna «Perché è escluso» con il motivo, filtro Motivo per aggregare (con «Selezione incompleta», D61)',
    profTutti: 'Tutti gli annunci del pool con esito e motivo del profilo',
    profInfo: 'Parametri di selezione e raccolta del profilo: salva, poi ricalcola o avvia il download dal comando locale',
  };
  const viewLabel = (viewId) => VIEW_LABELS[viewId] || String(viewId);
  const viewHint = (viewId) => VIEW_HINTS[viewId] || '';
  // Titola la topbar: etichetta breve + tooltip con i criteri della vista.
  function setViewTitle(viewId, { globalPrefix = true } = {}) {
    const el = $('#view-title');
    if (!el) return;
    const prof = state.profile ? profName(state.profile) : '';
    const prefix = !globalPrefix ? '' : prof
      ? `${prof} · `
      : (state.portal === 'colli' ? '' : isGlobal() ? 'GLOBAL · ' : portalName(state.portal) + ' · ');
    el.textContent = prefix + viewLabel(viewId);
    el.title = viewHint(viewId) || '';
  }

  // ------------------------------------------------------------- sidebar
  const navBackendPending = new Set();
  function navButton(portalId, viewId, label, count, profile = '') {
    const active = state.portal === portalId && state.view === viewId && (state.profile || '') === (profile || '');
    const busy = navBackendPending.has(portalId + ':' + viewId);
    return `<button class="nav-item${active ? ' active' : ''}${busy ? ' is-busy' : ''}"${busy ? ' disabled aria-busy="true"' : ''} data-portal="${portalId}" data-profile="${esc(profile || '')}" data-view="${viewId}">${label}${count != null && count !== '' ? `<span class="n">${count}</span>` : ''}</button>`;
  }
  // C2: sottotitolo di sezione nella sidebar (non interattivo, senza listener).
  function navSec(label) {
    return `<div class="nav-sec" aria-hidden="true">${esc(label)}</div>`;
  }
  // Nodi collassabili della sidebar: TUTTI inizialmente collassati. Lo stato
  // manuale (aperto E chiuso) è ricordato in localStorage per la vista
  // corrente e vince sul default: il nodo della vista attiva si mostra aperto
  // solo finché non lo si chiude a mano. Cambiando vista/portale si riparte
  // dal default collassato (niente menu che si allunga tra le navigazioni).
  const NAV_OPEN_LS = 'radar-nav-open';
  let navOpen = {};
  try { navOpen = JSON.parse(localStorage.getItem(NAV_OPEN_LS)) || {}; } catch { /* registro assente/corrotto */ }
  const saveNavOpen = () => { try { localStorage.setItem(NAV_OPEN_LS, JSON.stringify(navOpen)); } catch { /* quota */ } };
  // La vista a cui si riferiscono le aperture manuali: un reload sulla STESSA
  // vista le ripristina; una vista diversa riparte dal default collassato.
  const NAV_VIEW_LS = 'radar-nav-view';
  let lastNavKey = null;
  try { lastNavKey = localStorage.getItem(NAV_VIEW_LS); } catch { /* storage negato */ }
  let lastNavHtml = null;
  let lastMetaHtml = null;
  let navDelegated = false;
  // Un solo listener delegato su #portal-nav: la sidebar non ricrea listener
  // a ogni render e, se l'HTML è identico, non tocca il DOM.
  function navDelegatedClick(ev) {
    const nav = ev.currentTarget;
    const toggle = ev.target.closest('.nav-group-toggle');
    if (toggle && nav.contains(toggle)) {
      const key = toggle.dataset.group;
      const portal = toggle.closest('.portal');
      const body = portal ? portal.querySelector('.portal-body') : null;
      const open = portal ? portal.classList.contains('collapsed') : false;
      navOpen[key] = open; // scelta manuale: vince sul default (anche il "chiuso")
      saveNavOpen();
      if (portal) portal.classList.toggle('collapsed', !open);
      if (body) body.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      const caret = toggle.querySelector('.nav-caret');
      if (caret) caret.textContent = open ? '▾' : '▸';
      return;
    }
    const b = ev.target.closest('.nav-item');
    if (!b || !nav.contains(b)) return;
    // La selezione vive tra le viste dello stesso fronte (D34): SMA + MIC si
    // sommano in un unico invio/CSV. ✕ della toolbar o cambio fronte la azzerano.
    if (state.portal !== b.dataset.portal || (state.profile || '') !== (b.dataset.profile || '')) clearSelection();
    state.portal = b.dataset.portal;
    state.profile = b.dataset.profile || '';
    state.view = b.dataset.view;
    state.sortKey = null; state.expanded = null;
    state.chatFilter = null; state.chatRank = null;
    // BIG/SMA/MIC dalla navigazione: mostra subito i Selezionati (i "tutti"
    // restano a un clic dal filtro Esito in alto). data-extra, se presente,
    // preseleziona il valore del filtro della vista.
    state.extra = b.dataset.extra || ((state.view === 'big' || state.view === 'sma' || state.view === 'mic') ? 'Selezionato' : '');
    $('#q').value = '';
    closeNav();
    const backendView = ['admin', 'valutazioni'].includes(state.view);
    const navKey = state.portal + ':' + (state.profile ? state.profile + ':' : '') + state.view;
    if (backendView) navBackendPending.add(navKey);
    const pending = render();
    if (backendView) Promise.resolve(pending).catch(() => {
      openAdsToast('Caricamento non riuscito. Riprova.', 8000);
    }).finally(() => {
      navBackendPending.delete(navKey);
      document.querySelectorAll('#portal-nav .nav-item').forEach((button) => {
        const key = button.dataset.portal + ':' + (button.dataset.profile ? button.dataset.profile + ':' : '') + button.dataset.view;
        if (key !== navKey) return;
        button.disabled = false; setButtonProgress(button, false);
      });
    });
  }
  // This is the last observed ad, independent of the site's build date.
  function portalFreshnessHtml(portal, now = Date.now()) {
    const stamp = typeof portal?.observedAt === 'string' ? Date.parse(portal.observedAt) : NaN;
    if (!Number.isFinite(stamp) || stamp <= 0 || stamp > now) {
      return '<div class="portal-meta">Ultima osservazione: non disponibile</div>';
    }
    const hours = Math.floor((now - stamp) / 3600000);
    const days = Math.floor(hours / 24);
    const age = hours < 1 ? 'meno di 1 ora fa' : hours < 24 ? hours + (hours === 1 ? ' ora fa' : ' ore fa') : days + (days === 1 ? ' giorno fa' : ' giorni fa');
    const date = new Date(stamp).toLocaleString('it-IT', { timeZone: 'Europe/Rome' });
    const stale = hours >= 72;
    return '<div class="portal-meta" title="' + esc(date + ' (Europe/Rome). Ultima data registrata sugli annunci: non garantisce una raccolta completa.') + '">'
      + 'Ultima osservazione: ' + esc(age) + (stale ? ' <span class="badge giallo">oltre 72 ore</span>' : '') + '</div>';
  }

  // Nodo della sidebar: intestazione cliccabile con caret + corpo di voci.
  function navGroup(key, extraClass, name, badge, bodyHtml, { activeHere = false, metaHtml = '' } = {}) {
    const open = key in navOpen ? Boolean(navOpen[key]) : activeHere;
    return `<div class="portal${extraClass ? ' ' + extraClass : ''}${open ? '' : ' collapsed'}" data-group-key="${esc(key)}">`
      + `<div class="portal-name"><button class="nav-group-toggle" type="button" data-group="${esc(key)}" aria-expanded="${open}"><span class="nav-caret" aria-hidden="true">${open ? '▾' : '▸'}</span><span class="nav-group-label">${name}</span>${badge ? `<span class="soon">${badge}</span>` : ''}</button></div>`
      + `<div class="portal-body"${open ? '' : ' hidden'}>${metaHtml}${bodyHtml}</div></div>`;
  }
  function renderNav() {
    const nav = $('#portal-nav');
    // Cambio vista/portale/profilo: le scelte manuali della vista precedente
    // decadono (il nodo della nuova vista si forza aperto); i re-render della
    // stessa vista — filtri, ricerca — rispettano invece lo stato manuale corrente.
    const navKey = `${state.portal}/${state.profile ? state.profile + '/' : ''}${state.view}`;
    if (navKey !== lastNavKey) {
      navOpen = {}; saveNavOpen(); lastNavKey = navKey;
      try { localStorage.setItem(NAV_VIEW_LS, navKey); } catch { /* storage negato */ }
    }
    let html = '';

    // Sezione GLOBAL (deduplicata).
    const g = D.global || { ads: [] };
    const saved = state.portal; state.portal = 'global';
    const gc = { mappa: VIEWS.mappa.rows().length, selezionati: VIEWS.selezionati.rows().length, big: VIEWS.big.rows().length, sma: VIEWS.sma.rows().length, mic: VIEWS.mic.rows().length, lead: VIEWS.lead.rows().length, affitto: VIEWS.affitto.rows().length, tutti: VIEWS.tutti.rows().length, esclusi: VIEWS.esclusi.rows().length, multi: VIEWS.multi.rows().length, oggi: VIEWS.oggi.rows().length };
    const novitaCount = VIEWS.novita.rows().length;
    state.portal = saved;
    // C2: GLOBAL è l'unico fronte con ~18 voci; le raggruppo per famiglia con
    // sottotitoli non interattivi (nessun listener e nessun selettore nuovo:
    // i test continuano a cercare `.nav-item[data-view]`).
    // C1: le viste global-only (multi, valutazioni, pipeline) vivono SOLO qui —
    // nei gruppi portale non sono mai duplicate. Admin ha una voce propria
    // della sidebar, emessa dopo il fronte Colli (vedi sotto).
    // AREE PROFILO (D65): sottogruppi collocati subito sotto Novità.
    const profileGroupsHtml = () => {
      const savedProfile = state.profile;
      const savedPortal = state.portal;
      let out = '';
      for (const prof of activeProfiles()) {
        const pid = prof.id;
        const portal = profPortal(pid);
        state.portal = portal;
        state.profile = pid;
        const pc = {
          profMappa: VIEWS.profMappa.rows().length,
          profSel: VIEWS.profSel.rows().length,
          profEsclusi: VIEWS.profEsclusi.rows().length,
          profTutti: VIEWS.profTutti.rows().length,
        };
        const activeHere = savedPortal === portal && savedProfile === pid;
        state.profile = savedProfile;
        state.portal = savedPortal;
        const run = D.profileRuns?.[pid];
        const meta = [`<div class="portal-meta">${prof.ads?.esiti?.length ?? prof.counts?.totale ?? 0} annunci valutati · ${prof.counts?.selezionati ?? 0} selezionati</div>`];
        if (prof.published === false) meta.push('<div class="portal-meta">Risultati non ancora pubblicati</div>');
        const result = prof.kind === 'colli' ? profColliResult(pid) : null;
        if (result) meta.push(portalFreshnessHtml(result));
        if (profPending(pid)) meta.push('<div class="portal-meta">⚠ <span class="badge giallo">parametri modificati — da applicare</span></div>');
        if (run) meta.push(`<div class="portal-meta" title="${esc(run.log || '')}">Ultimo run: ${esc(profRunStatusLabel(run.status))} · ${esc(profFmtDate(run.finishedAt || run.startedAt))}${run.annunci != null ? ` · ${esc(run.annunci)} annunci` : ''}</div>`);
        let body = '';
        body += navButton(portal, 'profMappa', '🗺 Mappa', pc.profMappa, pid);
        body += navButton(portal, 'profSel', '✅ ' + VIEW_LABELS.profSel, pc.profSel, pid);
        body += navButton(portal, 'profEsclusi', '⛔ ' + VIEW_LABELS.profEsclusi, pc.profEsclusi, pid);
        body += navButton(portal, 'profTutti', VIEW_LABELS.profTutti, pc.profTutti, pid);
        body += navButton(portal, 'profInfo', '⚙️ ' + VIEW_LABELS.profInfo, '', pid);
        out += navGroup(`prof:${pid}`, 'profile-portal', `🏷 ${esc(prof.name)}`, num(prof.counts?.selezionati ?? 0), body, { activeHere, metaHtml: meta.join('') });
      }
      return out;
    };

    let globalBody = '';
    globalBody += navSec('Operatività');
    globalBody += navButton('global', 'dashboard', VIEW_LABELS.dashboard, '');
    globalBody += navButton('global', 'oggi', VIEW_LABELS.oggi, gc.oggi);
    globalBody += navButton('global', 'preferiti', '★ ' + VIEW_LABELS.preferiti, prefCountFor('global') || '');
    globalBody += navButton('global', 'novita', VIEW_LABELS.novita, novitaCount ?? '');
    globalBody += navSec('Profili');
    globalBody += profileGroupsHtml();
    // Pipeline apre la sezione Contatti manuali; Multi-portale segue Scarti.
    globalBody += navSec('Memoria');
    globalBody += navButton('global', 'pipeline', '📋 ' + VIEW_LABELS.pipeline, pipelineRows().length || '');
    globalBody += navSec('Contatti manuali');
    globalBody += navButton('global', 'lead', VIEW_LABELS.lead, gc.lead);
    globalBody += navButton('global', 'affitto', VIEW_LABELS.affitto, gc.affitto);
    globalBody += navButton('global', 'scarti', '🗑 ' + VIEW_LABELS.scarti, scartiCountFor('global') || '');
    globalBody += navSec('Cross-portale');
    globalBody += navButton('global', 'multi', VIEW_LABELS.multi, gc.multi);
    globalBody += navSec('Sistema');
    globalBody += navButton('global', 'valutazioni', '📤 ' + VIEW_LABELS.valutazioni, '');
    const globalActive = state.portal === 'global' || state.portal === 'colli';
    html += navGroup('global', 'global-portal', '🌐 GLOBAL', 'dedup', globalBody, { activeHere: globalActive });

    // Admin (D38/D39): cruscotto run, backup D1, stato sync e impostazioni
    // globali. Voce propria della sidebar (fuori da GLOBAL), subito dopo il
    // fronte Colli: chiude la sezione operativa prima dei singoli portali.
    html += '<div class="portal admin-portal">' + navButton('global', 'admin', '⚙️ ' + VIEW_LABELS.admin, '') + '</div>';

    // Portali attivi.
    for (const p of D.portals) {
      if (!p.active) continue;
      const sv = state.portal; state.portal = p.id;
      const c = { novita: VIEWS.novita.rows().length, mappa: VIEWS.mappa.rows().length, selezionati: VIEWS.selezionati.rows().length, big: VIEWS.big.rows().length, sma: VIEWS.sma.rows().length, mic: VIEWS.mic.rows().length, lead: VIEWS.lead.rows().length, affitto: VIEWS.affitto.rows().length, tutti: VIEWS.tutti.rows().length, esclusi: VIEWS.esclusi.rows().length, oggi: VIEWS.oggi.rows().length };
      state.portal = sv;
      // C1: nei portali le viste di analisi (BIG/SMA/MIC) compaiono solo
      // se hanno dati; le global-only (multi, valutazioni, pipeline) e Admin
      // non sono duplicate. Restano sempre dashboard/mappa/oggi/novita/tutti
      // e la vista corrente (anche a 0 righe: il nodo attivo non sparisce).
      const on = (id) => (state.portal === p.id && state.view === id);
      const keep = (id, n) => n || on(id);
      let body = '';
      for (const id of ['dashboard', 'oggi', 'novita',
        ...(keep('selezionati', c.selezionati) ? ['selezionati'] : []),
        ...(keep('esclusi', c.esclusi) ? ['esclusi'] : []),
        ...(keep('lead', c.lead) ? ['lead'] : []), ...(keep('affitto', c.affitto) ? ['affitto'] : []), 'tutti']) {
        const count = id === 'dashboard' ? '' : c[id];
        body += navButton(p.id, id, VIEW_LABELS[id], count);
      }
      html += navGroup(`p:${p.id}`, '', esc(p.name), '', body, { activeHere: state.portal === p.id, metaHtml: portalFreshnessHtml(p) });
    }

    // Aste & NPL (informativo).
    html += navGroup('aste', '', '🔨 Aste &amp; NPL', '', navButton('aste', 'info', 'Informazioni', ''), { activeHere: state.portal === 'aste' });

    // Portali differiti (informativo).
    html += navGroup('differiti', '', '⏸ Differiti', String((D.deferred || []).length), navButton('differiti', 'info', 'Elenco e motivazioni', ''), { activeHere: state.portal === 'differiti' });

    if (!navDelegated) {
      navDelegated = true;
      nav.addEventListener('click', navDelegatedClick);
    }
    if (html !== lastNavHtml) {
      nav.innerHTML = html;
      lastNavHtml = html;
    }
    const d = new Date(D.generatedAt);
    // A8: footer della sidebar compatto — una sola riga, il disclaimer vive
    // nel title del contenitore (index.html).
    const metaHtml = `${esc(D.source)} · Sito generato ${d.toLocaleString('it-IT', { timeZone: 'Europe/Rome' })}`;
    if (metaHtml !== lastMetaHtml) {
      lastMetaHtml = metaHtml;
      $('#meta').innerHTML = metaHtml;
    }
  }

  // ------------------------------------------------------------- filtri
  function fillSelect(sel, values, keep) {
    const cur = keep ? sel.value : '';
    const key = values.join('\u0001');
    if (sel._radarKey !== key) {
      const first = sel.options[0].outerHTML;
      sel.innerHTML = first + values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
      sel._radarKey = key;
    }
    sel.value = values.includes(cur) ? cur : '';
  }
  function currentRows() {
    const v = VIEWS[state.view];
    if (!v || !v.rows) return [];
    let rows = v.rows();
    const q = $('#q').value.trim().toLowerCase();
    if (q) rows = rows.filter((a) => [a.id, a.titolo, a.zona, a.comune, a.agenzia, a.indirizzo,
      (a.fonti || []).map((f) => f.portale).join(' '),
      [a.url, a.urlOrigine, ...(a.fonti || []).map((f) => f.url)].filter(Boolean).join(' ')].join(' ').toLowerCase().includes(q));
    const fz = $('#f-zona').value;
    if (fz) rows = rows.filter((a) => subzona(a.zona) === fz);
    const fs = $('#f-stato').value;
    if (fs) rows = rows.filter((a) => (a.stato || 'n/d') === fs);
    if (v.extra && state.extra) {
      rows = v.extra.multi
        ? rows.filter((a) => v.extra.multi(a, state.extra))
        : rows.filter((a) => v.extra.get(a) === state.extra);
    }
    // Filtro applicato dalla chat (AND con i filtri manuali della vista).
    if (state.chatFilter) rows = rows.filter((a) => chatMatch(a, state.chatFilter));
    // Classifica chat: ordine esplicito per id (gli annunci fuori lista in coda).
    if (state.chatRank) {
      const order = state.chatRank;
      rows = [...rows].sort((a, b) => {
        const ia = order.has(String(a.id)) ? order.get(String(a.id)) : 1e9;
        const ib = order.has(String(b.id)) ? order.get(String(b.id)) : 1e9;
        return ia - ib;
      });
    }
    const key = state.chatRank ? null : (state.sortKey || v.sortKey);
    const dir = state.sortKey ? state.sortDir : (v.sortDir || 1);
    // Viste senza tabella (mappa): niente colonne, niente ordinamento locale.
    const cols = v.cols ? v.cols() : [];
    const c = cols.find((x) => x.key === key);
    if (c) {
      rows = [...rows].sort((a, b) => {
        const va = c.sortVal(a), vb = c.sortVal(b);
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'it');
        return cmp * dir;
      });
    }
    return rows;
  }

  // ------------------------------------------------------------- dettaglio
  // Corpo del dettaglio: serve sia alla riga espansa della tabella sia al
  // pannello destro della vista Mappa (nessuna duplicazione di markup).
  function detailBody(a) {
    // Contatto telefonico: solo numeri GIÀ pubblicati (policy D4). Fail-closed:
    // se assente, avviso chiaro con link all'annuncio — mai numeri inventati.
    const telNum = String(a.telefono || '').trim();
    const chi = a.privato === true ? 'Privato' : (a.agenzia ? 'Agenzia ' + a.agenzia : 'Agenzia');
    const telHtml = telNum
      ? `<div class="contact-box"><span class="contact-label">📞 Chiama ${esc(chi)}</span><a class="contact-tel" href="tel:${esc(telNum.replace(/[^\d+]/g, ''))}">${esc(telNum)}</a></div>`
      : `<div class="contact-box contact-missing"><span class="contact-label">📞 ${esc(chi)}: numero non pubblicato</span><a href="${esc(a.url)}" target="_blank" rel="noopener">Apri l'annuncio e usa il contatto del portale ↗</a></div>`;
    // C5: chip in griglia compatta; la diagnostica AI/vision finisce in un
    // <details> separato (visibile solo su richiesta), così il dettaglio apre
    // sui dati dell'immobile e non su una parete di badge tecnici.
    const chips = [];
    const diag = [];
    for (const [k, label] of [['locali', 'locali'], ['bagni', 'bagni'], ['pianiEdificio', 'piani edificio'], ['cucina', 'cucina'], ['ascensore', 'ascensore'], ['arredato', 'arredato'], ['balcone', 'balcone'], ['terrazzo', 'terrazzo'], ['cantina', 'cantina'], ['riscaldamento', 'riscaldamento'], ['ape', 'APE']]) {
      if (a[k]) chips.push(`<span class="badge info">${esc(label)}: ${esc(a[k])}</span>`);
    }
    if (a.convertibile) chips.push(`<span class="badge info">convertibile in trilocale: ${esc(a.convertibile)}</span>`);
    if (a.fonteStato) chips.push(`<span class="badge info">stato da ${esc(a.fonteStato)}</span>`);
    if (a.distanzaKm != null) chips.push(`<span class="badge info">dal centro: ${num(a.distanzaKm, 1)} km (${esc(a.centroVicino || '')})</span>`);
    if (a.poi?.rank != null) chips.push(`<span class="badge info">POI: ${num(a.poi.rank)} — ${esc(a.poi.etichetta || '')}</span>`);
    if (a.speseCondominio) chips.push(`<span class="badge info">condominio: ${esc(a.speseCondominio)}</span>`);
    if (a.fonteAggregata) chips.push(`<span class="badge info">fonte: ${esc(a.fonteAggregata)}</span>`);
    if (a.camereAI != null) diag.push(`<span class="badge info" title="Registro ai-residui.json — campo verificato dall'AI sul testo, confidence ${a.camereAIConfidenza ?? '?'}">camere AI: ${num(a.camereAI)} (conf ${a.camereAIConfidenza ?? '?'})</span>`);
    if (a.convertibileAIEvidenza) diag.push(`<span class="badge info" title="Verifica AI sul testo">convertibilità AI: "${esc(a.convertibileAIEvidenza)}"</span>`);
    // Decision-model (pilot Alibaba): ranking additivo con probabilità.
    if (a.decision?.risposte?.promettente && !a.decision.risposte.promettente.sottoSoglia) {
      const p = a.decision.risposte.promettente;
      const cls = p.value === 'alto' ? 'verde' : p.value === 'medio' ? 'giallo' : 'info';
      const t = a.decision.risposte.trattabile;
      const tip = `Decision-model (p ${p.probability != null ? p.probability.toFixed(2) : '?'})${t && !t.sottoSoglia ? ` — trattabile: ${t.value ? 'sì' : 'no'} (p ${t.probability != null ? t.probability.toFixed(2) : '?'})` : ''}${a.decision.bonus ? ` — bonus +${a.decision.bonus}` : ''}`;
      diag.push(`<span class="badge ${cls}" title="${esc(tip)}">AI: ${esc(p.value)}${a.decision.bonus ? ` +${a.decision.bonus}` : ''}</span>`);
    }
    // Vision estesa (vision-run.mjs, Ollama locale): campi additivi con evidenza.
    if (a.visionSospetto) diag.push(`<span class="badge rosso" title="${esc(a.visionRendering?.evidenza || '')} — conf ${a.visionRendering?.confidence ?? '?'}">⚠️ RENDERING: foto non autentiche</span>`);
    if (a.statoVision) diag.push(`<span class="badge ${a.statoVision.discrepanza ? 'giallo' : 'info'}" title="Vision foto (conf ${a.statoVision.confidence ?? '?'}): ${esc(a.statoVision.evidenza || '')}${a.statoVision.discrepanza ? ' — DISCREPANTE dal portale (' + esc(a.stato) + ')' : ''}">foto: ${esc(a.statoVision.stato)}${a.statoVision.discrepanza ? ' ⚠' : ''}</span>`);
    if (a.camereVision?.camere != null) diag.push(`<span class="badge info" title="Vision ${esc(a.camereVision.fonte || '')} (conf ${a.camereVision.confidence ?? '?'}): ${esc(a.camereVision.evidenza || '')}">camere foto: ${num(a.camereVision.camere)}</span>`);
    if (a.visionQualita) diag.push(`<span class="badge info" title="Vision (conf ${a.visionQualita.confidence ?? '?'}): ${esc(a.visionQualita.evidenza || '')}">foto: ${esc(a.visionQualita.nFoto || '?')}${a.visionQualita.soloEsterni ? ', solo esterni' : ''}${a.visionQualita.fotoBuie ? ', buie' : ''}</span>`);
    if (a.dotazioniVision?.discrepanze?.length) diag.push(`<span class="badge giallo" title="${esc(a.dotazioniVision.discrepanze.map((d) => `${d.campo}: portale=${d.portale}, foto=${d.vision}`).join('; '))}">dotazioni: discrepanza foto/portale</span>`);
    if (a.prezzoVision != null) diag.push(`<span class="badge info" title="Prezzo letto dalla brochure PDF (vision), non dichiarato dal portale">prezzo brochure: ${eur(a.prezzoVision)}</span>`);
    // Regole testo completo (08/12): prezzo corretto dalla descrizione e
    // sotto prezzo sospetto da verificare (abitabile vs commerciale).
    if (a.prezzoDaTesto) diag.push(`<span class="badge giallo" title="Il portale dichiarava ${eur(a.prezzoDaTesto.prima)}, la descrizione dice &quot;${esc(a.prezzoDaTesto.evidenza)}&quot;">prezzo dal testo: ${eur(a.prezzoDaTesto.dopo)} ⚠</span>`);
    if (a.prezzoDiscordante) diag.push(`<span class="badge giallo" title="${esc(a.prezzoDiscordante.motivo)} — evidenza: &quot;${esc(a.prezzoDiscordante.evidenza)}&quot;">prezzo da verificare: scheda ${eur(a.prezzoDiscordante.card)} vs testo ${eur(a.prezzoDiscordante.testo)}</span>`);
    if (a.sottoPrezzoSospetto) diag.push(`<span class="badge giallo" title="${esc(a.sottoPrezzoSospetto.motivo)}">sotto prezzo (${num(a.sottoPrezzoSospetto.euroMq)} €/m²): verificare abitabilità</span>`);
    if (a.abitabilitaRischioAI) diag.push(`<span class="badge ${a.abitabilitaRischioAI.livello === 'alto' ? 'rosso' : 'giallo'}" title="Decision-model (p ${a.abitabilitaRischioAI.probability != null ? a.abitabilitaRischioAI.probability.toFixed(2) : '?'}): rischio che non sia residenziale già abitabile">AI: rischio abitabilità ${esc(a.abitabilitaRischioAI.livello)}</span>`);
    const chipsHtml = chips.length ? `<div class="chips chip-grid">${chips.join('')}</div>` : '';
    const diagHtml = diag.length ? `<details class="diag-fold"><summary>🧠 Diagnostica AI/vision (${diag.length})</summary><div class="chips chip-grid">${diag.join('')}</div></details>` : '';

    let fontiHtml = '';
    if (a.fonti?.length) {
      const rows = a.fonti.map((f) => `<div><span><a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(portalName(f.portale))}</a>${f.agenzia ? ' · ' + esc(f.agenzia) : ''}${f.telefono ? ` · <a href="tel:${esc(String(f.telefono).replace(/[^\d+]/g, ''))}">📞 ${esc(f.telefono)}</a>` : ''}</span><span>${eur(f.prezzo)}</span></div>`).join('');
      fontiHtml = `<h4>Presente su ${a.fonti.length} portal${a.fonti.length > 1 ? 'i' : 'e'}</h4><div class="cost-table">${rows}</div>`;
    }

    let poiHtml = '';
    if (a.poi?.categories) {
      const cats = Object.entries(a.poi.categories).map(([k, c]) => `${esc(k)}: ${esc(c.nome || '')} (${num(c.distanzaM)} m)`).join(' · ');
      poiHtml = `<div class="motiv stack-sm">POI — ${cats}</div>`;
    }

    let flipHtml = '';
    const r = a.flip;
    if (r?.candidato) {
      const row = (l, v, cls) => `<div><span>${l}</span><span class="${cls || ''}">${v}</span></div>`;
      const nego = r.scontoNegoziazionePct
        ? `<div class="motiv stack-sm">Venditore motivato: ${esc((r.keyword || []).join(', ') || 'nessuna keyword')}${r.giorniDaAggiornamento != null ? ` · aggiornato ${num(r.giorniDaAggiornamento)} giorni fa` : ''} → sconto di negoziazione ${num(r.scontoNegoziazionePct, 1)}% (da ${eur(r.maxOfferBase)} a ${eur(r.maxOffer)})</div>`
        : '';
      flipHtml = `<h4>FLIP — ${badge(r.semaforo.toUpperCase(), r.semaforo)} ROI netto ${num(r.roi, 1)}%</h4>
      <div class="cost-table">
        ${row('Prezzo richiesto', eur(a.prezzo))}
        ${row(`Lavori (${esc(r.tipoLavori)}, ${num(r.costoLavoriMq)} €/m²)`, '− ' + eur(r.costoLavori))}
        ${row('Registro + notaio + agenzia + holding', '− ' + eur(r.costiAccessori))}
        ${row('Capitale totale', eur(r.capitale), 'tot')}
        ${row(`ARV (${num(r.arvMq)} €/m² — ${esc(r.arvFonte)})`, eur(r.arvTot))}
        ${row('Margine lordo', eur(r.margineLordo))}
        ${row('Plusvalenza 26%', '− ' + eur(r.plusvalenza))}
        ${row('Margine netto', eur(r.margineNetto), 'tot ' + (r.margineNetto >= 0 ? 'pos' : 'neg'))}
        ${row('Offerta max per ROI ≥ 20%', eur(r.maxOffer), 'tot')}
      </div>${nego}`;
    } else if (r) {
      flipHtml = `<h4>FLIP — non candidato</h4><div class="motiv stack-sm">${esc(r.motivoPool)}</div>`;
    }

    let ledgerHtml = '';
    const lg = a.ledger;
    if (lg) {
      const tl = (lg.timeline || []).map((p) => `<div><span>${esc(p.data)} · ${esc(portalName(p.fonte))}</span><span>${eur(p.prezzo)}</span></div>`).join('');
      const rip = (lg.ripubblicazioni || []).map((r) => `Ripubblicato il ${esc(r.data)} (${eur(r.prezzoPrima)} → ${eur(r.prezzoDopo)})`).join('<br>');
      ledgerHtml = `<h4>Memoria radar — dal ${esc(lg.firstSeen)} (${num(lg.giorniOsservati)} gg osservati)</h4>
      ${priceChartSvg(lg.timeline)}
      ${tl ? `<div class="cost-table">${tl}</div>` : ''}
      ${rip ? `<div class="motiv stack-sm">${rip}</div>` : ''}`;
    }

    const imgs = [];
    if (a.foto) imgs.push(`<img src="${esc(a.foto)}" alt="Foto annuncio" loading="lazy">`);
    if (a.planimetriaUrl) imgs.push(`<img src="${esc(a.planimetriaUrl)}" alt="Planimetria" loading="lazy">`);
    const imgsHtml = imgs.length ? imgs.join('') : '<div class="ph">Nessuna immagine disponibile</div>';

    let opportunitaHtml = '';
    const oa = a.opportunitaAffitto;
    if (oa) {
      const cls = oa.livello === 'alto' ? 'verde' : oa.livello === 'medio' ? 'giallo' : 'info';
      const righe = (oa.segnali || []).map((s) => `<div><span>${esc(s.tipo)}</span><span>${s.punti} pt — ${esc(s.evidenza)}</span></div>`).join('');
      opportunitaHtml = `<h4>AFFITTI → ACQUISTO — ${badge(oa.livello.toUpperCase(), cls)} score ${num(oa.score)}/100</h4>
      <div class="cost-table">${righe}</div>
      <div class="motiv stack-sm">Il canone non è un prezzo di vendita: contattare ${a.privato === true ? 'il privato' : "l'agenzia per raggiungere il proprietario"} dal portale d'origine e chiedere se è disposto a vendere.</div>`;
    }

    let colliHtml = '';
    if (a.esitoColli && a.colli) {
      const clsEs = a.esitoColli === 'Selezionato' ? 'verde' : a.esitoColli === 'Quasi idoneo' ? 'giallo' : 'rosso';
      const riga = (c) => `<div><span>${c.ok ? '✓' : c.na ? '?' : '✗'} ${esc(c.label)}</span><span>${esc(c.evidenza || '—')}</span></div>`;
      const hard = (a.colli.criteri || []).filter((c) => c.tipo === 'hard').map(riga).join('');
      const soft = (a.colli.criteri || []).filter((c) => c.tipo === 'soft').map(riga).join('');
      const cl = a.clima;
      const climaTxt = cl && cl.deltaMax != null
        ? `Δ luglio vs Savena: <b>${cl.deltaMax > 0 ? '+' : ''}${num(cl.deltaMax, 1)} °C</b> (media massime ${num(cl.mediaMax, 1)} °C, quota ${num(cl.elev)} m) — ${esc(cl.motivazione)}`
        : `Clima non valutabile (${esc(cl?.motivazione || 'coordinate assenti')}).`;
      const qt = a.quota;
      const quotaTxt = qt && qt.elev != null
        ? `Quota s.l.m.: <b>${num(qt.elev)} m</b>${qt.fonte ? ` (${esc(qt.fonte)})` : ''} — ${esc(qt.motivazione)}`
        : `Quota non valutabile (${esc(qt?.motivazione || 'coordinate assenti')}).`;
      colliHtml = `<h4>⛰️ FRONTE COLLI — ${badge(a.esitoColli.toUpperCase(), clsEs)} ${num(a.colli.criteriSoddisfatti)}/${num(a.colli.criteriTotali)} criteri · ★ ${num(a.colli.score)}</h4>
      <div class="motiv stack-sm">${esc(a.motivazioneColli || '')}<br>${climaTxt}<br>${quotaTxt}</div>
      <div class="cost-table full-w">${hard}</div>
      <div class="cost-table full-w">${soft}</div>`;
    }

    const motiv = [];
    if (a.leadAffitto) {
      const sp = a.leadAffitto.statoPrivato;
      const privTxt = sp === 'verificato'
        ? `Privato VERIFICATO il ${esc(a.leadAffitto.verificaPrivato?.data || '?')}${a.leadAffitto.verificaPrivato?.nota ? ' (' + esc(a.leadAffitto.verificaPrivato.nota) + ')' : ''}.`
        : sp === 'da verificare'
        ? '⚠️ Privato DA VERIFICARE caso per caso: il flag è inferito (agenzia assente), non dichiarato — aprire la scheda sul portale e confermare chi pubblica prima di contattare.'
        : 'Privato dichiarato dal portale (campo venditore esplicito).';
      motiv.push(`💬 LEAD PRIVATO (${esc(a.leadAffitto.profilo)}): annuncio di affitto ma in scope con gli altri filtri. ${privTxt} Il privato potrebbe essere interessato a vendere — contatto manuale dal portale d'origine (il canone non è un prezzo di vendita).`);
    }
    if (linkMorto(a)) {
      const v = a.verificaOrigine;
      motiv.push(`⚠️ LINK NON PIÙ ATTIVO sul portale (${esc(v.portale || a.portale)}, verificato il ${esc(String(v.verificatoIl || '').slice(0, 10))}). L'annuncio resta in lista: spesso viene disattivato e riattivato — telefonare al privato o all'agenzia d'origine${a.fonteAggregata ? ' (' + esc(a.fonteAggregata) + ')' : ''}${a.agenzia ? ' ' + esc(a.agenzia) : ''} per verificare l'occasione.`);
    }
    // I campi storici sono pertinenti solo nelle viste senza profilo attivo.
    const pa = profMotivoDi(a);
    if (pa && (pa.esito !== 'Selezionato' || pa.motivazione)) {
      motiv.push(`${esc(profName(state.profile))}: ${esc(pa.esito)}${pa.motivazione ? ' — ' + esc(pa.motivazione) : ''}`);
    } else if (!state.profile) {
      if (a.esito === 'Escluso' && a.motivazione) motiv.push(`BIG: ${esc(motivazioneVendita(a.motivazione))}`);
      if (a.esito !== 'Selezionato' && a.esitoSma === 'Escluso' && a.motivazioneSma) motiv.push(`SMA: ${esc(motivazioneVendita(a.motivazioneSma))}`);
      if (a.esito !== 'Selezionato' && a.esitoSma !== 'Selezionato' && a.esitoMic === 'Escluso' && a.motivazioneMic) motiv.push(`MIC: ${esc(motivazioneVendita(a.motivazioneMic))}`);
    }
    if (a.notaPlanimetria) motiv.push(`Planimetria: ${esc(a.notaPlanimetria)}`);
    if (a.altreCaratteristiche) motiv.push(`Altre caratteristiche: ${esc(a.altreCaratteristiche)}`);
    if (a.dettaglioSuperficie) motiv.push(`Dettaglio superficie: ${esc(a.dettaglioSuperficie)}`);

    // Scarto manuale: nasconde l'annuncio da TUTTE le liste (registro D1,
    // ripristinabile dalla vista Scarti). A5: l'editor del motivo (D29) vive in
    // un <details> collassato MA PRESENTE nel DOM — i test lo cercano con
    // querySelector (non richiede visibilità) e bindScartoEditor lo trova uguale.
    const scartatoOra = isScartato(a);
    const entrySc = entryScarto(a);
    const scartoHtml = `<details class="scarto-fold stack"${scartatoOra ? ' open' : ''}>
      <summary>🗑 Motivo dello scarto${entrySc ? ` — ${esc(entrySc.data || '?')}${entrySc.motivo ? ': ' + esc(entrySc.motivo) : ''}` : ' (chiede il motivo, esce dalle liste)'}</summary>
      ${scartoEditorHtml(a)}
    </details>`;

    // A5: preferito (★), selezione export, visitato (🏠) e nota supporter in
    // UN'UNICA barra azioni compatta. Stessi controlli della riga: il dettaglio
    // resta un punto di azione completo (anche nella vista Mappa).
    const prefOn = isPreferito(a);
    const selOn = isSelected(a);
    const visOn = isVisitato(a);
    const accEntry = isAccettato(a) ? voceAccettato(a)?.entry : null;
    const azioniHtml = `<div class="detail-actions stack">${DUP ? '<button type="button" class="btn-ghost-sm" data-dup-check>Verifica duplicati</button>' : ''}
      <button type="button" class="btn-pref${prefOn ? ' on' : ''}" data-pref="${esc(a.id)}" aria-pressed="${prefOn}">${prefOn ? '★ Preferito' : '☆ Segna come preferito'}</button>
      <button type="button" class="btn-visita${visOn ? ' on' : ''}" data-visita="${esc(a.id)}" aria-pressed="${visOn}">${visOn ? '🏠 Visitato' : '🏠 Segna come visitato'}</button>
      <label class="sel-label" title="Seleziona per l'export CSV"><input type="checkbox" data-sel="${esc(a.id)}"${selOn ? ' checked' : ''}> seleziona per l'export</label>
      ${accEntry ? `<span class="acc-inline">🤝 supporter — ${esc(accEntry.data || '?')}${accEntry.motivo ? ' · ' + esc(accEntry.motivo) : ''}</span>` : ''}
      <span class="motiv">${visOn ? 'visitato: escluso dalle liste operative — ' + esc((voceVisitato(a) || {}).data || '') : 'registro sul server: valido su tutti i dispositivi'}</span>
    </div>`;

      // Pipeline trattativa: DOPO la barra azioni, PRIMA dello scarto.
      const pipeHtml = pipelineHtml(a);

    return `<div class="detail"><div class="detail-grid">
      <div class="detail-imgs">${imgsHtml}<div class="motiv">${esc(a.indirizzo || '')} — ${esc(a.comune || '')}<br>${a.agenzia ? 'Agenzia: ' + esc(a.agenzia) : 'Privato'}<br>Data inserimento: ${annuncioDateCell(a, 'pubblicatoIl')} · Ultima modifica: ${annuncioDateCell(a, 'aggiornatoIl')}</div></div>
      <div>
        ${telHtml}
        ${azioniHtml}
        ${pipeHtml}
        ${scartoHtml}
        ${chipsHtml}
        ${diagHtml}
        ${fontiHtml}
        ${dupHtml(a)}
        ${poiHtml}
        ${motiv.length ? `<div class="motiv stack-sm">${motiv.join('<br>')}</div>` : ''}
        ${colliHtml}${opportunitaHtml}${flipHtml}${ledgerHtml}
        <h4>Descrizione</h4><div class="desc">${esc(a.descrizione || 'n/d')}</div>
        ${a.urlOrigine ? `<a href="${esc(a.urlOrigine)}" target="_blank" rel="noopener">Apri l'annuncio ORIGINALE (contatto diretto) ↗</a> · ` : ''}
        <a href="${esc(a.url)}" target="_blank" rel="noopener">Apri l'annuncio su ${esc(portalName(a.portale))} ↗</a>
      </div>
        </div></div>`;
  }
  // Riga espansa della tabella: stesso corpo, avvolto nella cella.
  function detailHtml(a) { return `<td colspan="99">${detailBody(a)}</td>`; }

  // Grafico a linea dell'andamento prezzo: sorgente unico price-chart.js
  // (caricato prima di app.js, testato via core/price-chart.mjs).
  const priceChartSvg = (timeline) => window.RADAR_PRICE_CHART
    ? window.RADAR_PRICE_CHART.priceChartSvg(timeline, { esc, eur, num, portalName })
    : '';

  // ------------------------------------------------------------- dashboard
  function kpi(v, l, view, extra, hint) { return `<div class="kpi${view ? ' clickable' : ''}" ${view ? `data-view="${view}"` : ''}${extra ? ` data-extra="${esc(extra)}"` : ''}${hint ? ` title="${esc(hint)}"` : ''}><div class="v">${v}</div><div class="l">${l}</div></div>`; }
  function mini(a, right, view) { return `<div class="mini-row" data-view="${view}" data-id="${esc(a.id)}"><span class="t">${esc(a.id)} — ${esc(subzona(a.zona) || a.comune)} · ${eur(a.prezzo)}</span><span class="v">${right}</span></div>`; }

  // ------------------------------------------------------------- vista Mappa
  // Leaflet è caricato lazy dal CDN solo quando la vista Mappa ha selezionati
  // con coordinate. Promise cachata (idempotente); se window.L esiste già non
  // si ricarica nulla.
  let leafletPromise = null;
  let selMap = null;          // istanza L.map corrente (una sola, vista Mappa)
  let mapToken = 0;           // token di render: invalida i load async superati
  let mapSignature = null;    // firma dei gruppi montati: cambia => rimonta
  let mapMarkers = new Map(); // id annuncio -> marker (segnaposto del gruppo)
  let mapHighlighted = null;  // marker evidenziato dalla selezione corrente
  let mapResizeHandler = null;
  let mapWheelHandlers = null;  // { onCtrl, onBlur } per lo zoom Ctrl+rotella

  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise((resolve, reject) => {
      if (!document.querySelector('link[data-leaflet]')) {
        const css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        css.integrity = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
        css.crossOrigin = '';
        css.dataset.leaflet = '1';
        document.head.appendChild(css);
      }
      const s = document.createElement('script');
      s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      s.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
      s.crossOrigin = '';
      s.onload = () => window.L ? resolve(window.L) : reject(new Error('Leaflet non disponibile'));
      // CDN irraggiungibile (offline/file://): reset per ritentare al render dopo.
      s.onerror = () => { leafletPromise = null; reject(new Error('CDN Leaflet non raggiungibile')); };
      document.head.appendChild(s);
    });
    return leafletPromise;
  }
  // Distrugge l'istanza (uscita dalla vista Mappa o dati diversi) e invalida
  // eventuali load async in corso: niente istanze orfane né listener appesi.
  function destroySelMap() {
    mapToken++;
    mapSignature = null;
    mapMarkers = new Map();
    mapHighlighted = null;
    if (mapResizeHandler) { window.removeEventListener('resize', mapResizeHandler); mapResizeHandler = null; }
    if (mapWheelHandlers) {
      window.removeEventListener('keydown', mapWheelHandlers.onCtrl);
      window.removeEventListener('keyup', mapWheelHandlers.onCtrlUp);
      window.removeEventListener('blur', mapWheelHandlers.onBlur);
      mapWheelHandlers = null;
    }
    if (selMap) { try { selMap.remove(); } catch { /* già rimossa */ } selMap = null; window.__radarMap = null; }
  }

  const hasCoord = (a) => typeof a.lat === 'number' && typeof a.lon === 'number' &&
    isFinite(a.lat) && isFinite(a.lon) && Math.abs(a.lat) <= 90 && Math.abs(a.lon) <= 180;
  // Più annunci possono condividere coordinate identiche (arrotondate dal
  // portale): un solo marker per punto, dettaglio del gruppo nella barra destra.
  function mapGroups(selBig, selSma, selMic = [], firstLabel = 'BIG') {
    const groups = new Map();
    for (const [list, cat] of [[selBig, firstLabel], [selSma, 'SMA'], [selMic, 'MIC']]) {
      for (const a of list) {
        if (!hasCoord(a)) continue;
        const key = `${a.lat},${a.lon}`;
        if (!groups.has(key)) groups.set(key, { lat: a.lat, lon: a.lon, items: [] });
        groups.get(key).items.push({ a, cat });
      }
    }
    return [...groups.values()];
  }
  // -------------------------------------------------- vista Mappa (overlay)
  const MAP_SIDE_EMPTY = '<div class="map-side-empty motiv">Clicca un immobile sulla mappa</div>';
  let mapGroupsCache = [];  // gruppi dell'ultimo render (evita ricalcoli nei click)

  // Gruppo (coordinate identiche) che contiene l'annuncio indicato.
  function mapGroupById(groups, id) {
    if (id == null) return null;
    return groups.find((g) => g.items.some((it) => String(it.a.id) === String(id))) || null;
  }

  // Badge di segmento coerente coi pin: BIG verde, SMA blu (info), MIC ambra.
  const mapCatBadge = (cat) => badge(cat, cat === 'BIG' ? 'verde' : cat === 'SMA' ? 'info' : 'giallo');

  // Riquadro di un annuncio del gruppo: id + prezzo + badge BIG/SMA/MIC.
  function mapTabHtml(it) {
    const a = it.a;
    const sel = String(a.id) === String(state.expanded) ? ' is-sel' : '';
    return `<button type="button" class="map-tab${sel}" data-id="${esc(a.id)}">
      <span class="map-tab-id">${esc(a.id)}</span>
      <span class="map-tab-price">${eur(a.prezzo)}</span>
      ${mapCatBadge(it.cat)}
    </button>`;
  }

  // Scrive la barra destra in base a state.expanded (unico stato di selezione).
  function renderMapSide(groups) {
    const side = $('#mapview-side');
    if (!side) return;
    const g = mapGroupById(groups, state.expanded);
    if (!g) { side.innerHTML = MAP_SIDE_EMPTY; return; }
    // Il primo annuncio del gruppo fa da default quando l'id non è nel gruppo.
    const cur = g.items.find((it) => String(it.a.id) === String(state.expanded)) || g.items[0];
    const a = cur.a;
    const list = g.items.length > 1
      ? `<div class="map-tabs">${g.items.map(mapTabHtml).join('')}</div>`
      : '';
    side.innerHTML = `<div class="map-side-head">
      <span class="map-side-title">${esc(a.id)}${g.items.length > 1 ? ` · ${g.items.length} annunci` : ''}</span>
      <button type="button" class="map-side-close" title="Chiudi dettaglio">✕</button>
    </div>
    ${list}
    <div class="map-detail">
      <a class="map-detail-open" href="${esc(a.url)}" target="_blank" rel="noopener">Apri annuncio su ${esc(portalName(a.portale))} ↗</a>
      ${detailBody(a)}
    </div>`;
    // Click sulle tab del gruppo: cambia solo il dettaglio, non la mappa.
    side.querySelectorAll('.map-tab').forEach((btn) => {
      btn.addEventListener('click', () => selectMapAd(btn.dataset.id));
    });
    const close = side.querySelector('.map-side-close');
    if (close) close.addEventListener('click', () => clearMapDetail());
    // Scarto/ripristino anche dal pannello mappa (stessa logica della tabella).
    side.querySelectorAll('[data-scarta],[data-ripristina]').forEach((btn) => {
          btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        if (btn.dataset.scarta != null) {
                    const fatto = await scartaDaBottone(btn, a);
                    if (!fatto) return;
          state.expanded = null;
        } else {
          const fatto = await ripristinaConConferma(a);
          if (!fatto) return;
        }
        render();
      });
    });
    // Stella preferiti e selezione export: stessi controlli del dettaglio tabella.
    bindDetailActions(side, a);
  }

  // Pin HTML al posto dei circleMarker: dentro, ben leggibile, lo score FLIP
  // (ROI% arrotondato) o, per i gruppi senza candidati, il numero di annunci.
  const mapFlip = (it) => (it.a.flip?.candidato ? it.a.flip : null);
  function mapPinLabel(g) {
    const rois = g.items.map(mapFlip).filter(Boolean).map((r) => r.roi).filter((v) => typeof v === 'number' && isFinite(v));
    if (rois.length) return `${Math.round(Math.max(...rois))}%`;
    return g.items.length > 1 ? String(g.items.length) : '';
  }

  // Evidenzia il pin selezionato (anello ambra via CSS + z-index alto);
  // ripristina il precedente. L.marker non ha bringToFront: si usa
  // setZIndexOffset (base salvata in marker.__baseZ alla creazione).
  function mapHighlight(group) {
    if (mapHighlighted) {
      const { el, marker } = mapHighlighted;
      el.classList.remove('is-sel');
      marker.setZIndexOffset(marker.__baseZ || 0);
      mapHighlighted = null;
    }
    if (!group) return;
    for (const it of group.items) {
      const m = mapMarkers.get(String(it.a.id));
      const el = m && m.getElement();
      if (!el) continue;
      el.classList.add('is-sel');
      m.setZIndexOffset((m.__baseZ || 0) + 1000);
      mapHighlighted = { el, marker: m };
      break;
    }
  }

  // Selezione da click su marker/tab: aggiorna barra + hash, NON rimonta la mappa.
  function selectMapAd(id, groups) {
    state.expanded = id == null ? null : String(id);
    const gs = groups || mapGroupsCache;
    renderMapSide(gs);
    mapHighlight(mapGroupById(gs, state.expanded));
    syncHash();
  }
  function clearMapDetail() {
    state.expanded = null;
    renderMapSide(mapGroupsCache);
    mapHighlight(null);
    syncHash();
  }

  // Tooltip hover: tutti i dati sintetici dell'annuncio + descrizione + link.
  // interactive:true è necessario per poter cliccare il link nel tooltip.
  // Per i gruppi a coordinate identiche elenca una riga per annuncio.
  function mapTipRow(it) {
    const a = it.a;
    const bits = [];
    const r = mapFlip(it);
    if (r) bits.push(`FLIP ${badge(r.semaforo.toUpperCase(), r.semaforo)} ROI ${num(r.roi, 1)}%`);
    return `<div class="tip-row"><span class="tip-id">${esc(a.id)}</span> ${mapCatBadge(it.cat)}
      <div class="tip-main">${eur(a.prezzo)}${a.superficieMq != null ? ` · ${num(a.superficieMq)} m²` : ''}${pmq(a) != null ? ` · ${num(pmq(a))} €/m²` : ''}${(a.camere ?? a.camereAI) != null ? ` · ${num(a.camere ?? a.camereAI)} cam` : ''}</div>
      ${r ? `<div class="motiv">margine netto ${eur(r.margineNetto)} · offerta max ${eur(r.maxOffer)}</div>` : ''}
      ${bits.length ? `<div class="tip-badges">${bits.join(' ')}</div>` : ''}
    </div>`;
  }
  function mapTooltipHtml(g) {
    const rows = g.items.map(mapTipRow).join('');
    const a = g.items[0].a;  // dati comuni: zona, descrizione, link del gruppo
    const desc = String(a.descrizione || '').trim();
    const descHtml = desc
      ? `<div class="tip-sect">Descrizione</div><div class="tip-desc">${esc(desc)}</div>`
      : '';
    return `<div class="flip-tip-in">
      <div class="tip-head"><strong>${esc(subzona(a.zona) || a.comune || a.titolo || a.id)}</strong>${g.items.length > 1 ? ` <span class="badge info">${g.items.length} annunci</span>` : ''}</div>
      ${a.indirizzo ? `<div class="motiv">${esc(a.indirizzo)}</div>` : ''}
      ${rows}
      ${descHtml}
      <div class="tip-foot"><a href="${esc(a.url)}" target="_blank" rel="noopener">Apri annuncio ↗</a>${g.items.length > 1 ? ' <span class="motiv">· clic = dettaglio nella barra</span>' : ''}</div>
    </div>`;
  }

  // Monta Leaflet dentro #mapview-canvas (una sola istanza per vista).
  function initMapView(groups) {
    const token = mapToken;
    loadLeaflet().then((L) => {
      // Guard contro render concorrenti: il contenitore deve essere ancora
      // nel DOM e appartenere al render che ha lanciato il load.
      if (token !== mapToken) return;
      const el = $('#mapview-canvas');
      if (!el || !el.isConnected) return;
      const map = L.map(el, { scrollWheelZoom: false, zoomControl: false });
      // Zoom in basso a sinistra: il pulsante "← Dashboard" (.mapview-ctrls,
      // top-left) non si sovrappone più al "+".
      L.control.zoom({ position: 'bottomleft' }).addTo(map);
      selMap = map;
      window.__radarMap = map;  // handle per smoke test/debug
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);
      const pts = groups.map((g) => [g.lat, g.lon]);
            // Container appena reso visibile: dimensioni allineate subito, o
            // fitBounds userebbe una size 0 e non centrerebbe nulla.
            map.invalidateSize();
            // Selezione da URL (?open=<id>): centra sul gruppo dell'annuncio scelto.
            const selGroup = mapGroupById(groups, state.expanded);
            if (selGroup) map.setView([selGroup.lat, selGroup.lon], 15);
            else if (pts.length === 1) map.setView(pts[0], 15);
            else if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [30, 30] });
      for (const g of groups) {
        // Pin HTML: dentro il cerchio lo score FLIP (ROI%) ben leggibile,
        // o il numero di annunci per i gruppi senza candidati.
        const label = mapPinLabel(g);
        const multi = g.items.length > 1;
        const size = label.length >= 4 ? (multi ? 54 : 48) : (multi ? 46 : 40);
        // Gruppo misto: prevale BIG (verde), poi SMA (blu), poi MIC (ambra);
        // il tooltip distingue per badge.
        const cat = g.items.some((it) => it.cat === 'BIG') ? 'big'
          : g.items.some((it) => it.cat === 'SMA') ? 'sma' : 'mic';
        const icon = L.divIcon({
          className: 'map-pin-wrap',
          html: `<div class="map-pin ${cat}${multi ? ' multi' : ''}" style="width:${size}px;height:${size}px">` +
            (label ? `<span class="map-pin-label"${label.length >= 4 ? ' style="font-size:12px"' : ''}>${esc(label)}</span>` : '') + '</div>',
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        });
        const marker = L.marker([g.lat, g.lon], { icon, riseOnHover: true, zIndexOffset: multi ? 400 : 0 }).addTo(map);
        marker.__baseZ = multi ? 400 : 0;
        // Nessun bindPopup: al click il dettaglio va nella barra destra.
        // offset 0: il bordo inferiore del tooltip tocca il bordo superiore
        // del pin (niente gap tra i due).
        marker.bindTooltip(mapTooltipHtml(g), { direction: 'auto', interactive: true, sticky: false, opacity: 1, className: 'flip-tip', offset: [0, -size / 2] });
        // Chiusura ritardata del tooltip hover. Leaflet 1.9.4 registra
        // `mouseout → closeTooltip` IMMEDIATO sul marker (Tooltip.js,
        // _initTooltipInteractions): il "ponte" aggiungeva solo un secondo
        // handler, ma quello nativo chiudeva comunque il tooltip appena il
        // mouse lasciava il pin, prima di poter raggiungere il pannello.
        // Qui il binding nativo viene rimosso e sostituito: il tooltip resta
        // aperto finché il mouse è sul pin O sul pannello; si chiude 250ms
        // dopo che il mouse li ha lasciati entrambi. Listener registrati UNA
        // volta per marker (non a ogni tooltipopen, che accumulerebbe handler).
        // closeTooltip arriva via prototype: `off('mouseout', fn)` non lo
        // rimuove (Leaflet confronta fn === listener.fn). Senza funzione,
        // off rimuove TUTTI i listener mouseout del marker: bindTooltip è
        // appena stato chiamato, quindi c'è solo quello nativo.
        marker.off('mouseout');
        {
          const tip = marker.getTooltip();
          let closeTimer = null;
          const cancel = () => { if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; } };
          // :hover è inaffidabile col DOM rimosso/reinserito da Leaflet in
          // apertura/chiusura: si traccia lo stato con enter/leave reali.
          let tipHover = false;
          const scheduleClose = () => {
            cancel();
            closeTimer = setTimeout(() => {
              closeTimer = null;
              if (!tipHover && marker.isTooltipOpen()) marker.closeTooltip();
            }, 250);
          };
          marker.on('mouseover', cancel);
          marker.on('mouseout', scheduleClose);
          marker.on('tooltipopen', () => {
            cancel();
            const elTip = tip.getElement();
            if (!elTip || elTip.__hoverBridge) return;
            elTip.__hoverBridge = true;
            elTip.addEventListener('mouseenter', () => { tipHover = true; cancel(); });
            elTip.addEventListener('mouseleave', () => { tipHover = false; scheduleClose(); });
          });
          marker.on('tooltipclose', () => { tipHover = false; cancel(); });
        }
        const el = marker.getElement();
        if (el) {
          el.setAttribute('role', 'button');
          el.setAttribute('aria-label', `Immobile ${g.items.map((it) => it.a.id).join(', ')}`);
          marker.on('mouseover', () => el.classList.add('is-hover'));
          marker.on('mouseout', () => el.classList.remove('is-hover'));
        }
        marker.on('click', () => {
          // Gruppo multiplo: default il primo annuncio, se non già selezionato.
          const already = g.items.some((it) => String(it.a.id) === String(state.expanded));
          if (!already) state.expanded = String(g.items[0].a.id);
          selectMapAd(state.expanded, groups);
        });
        for (const it of g.items) mapMarkers.set(String(it.a.id), marker);
      }
      mapHighlight(selGroup);
      // Zoom solo con Ctrl (o Meta) + rotella: la rotella senza modificatore
      // scorre la pagina, niente zoom accidentale durante il pan.
      const isMod = (ev) => ev.key === 'Control' || ev.key === 'Meta';
      const onCtrlDown = (ev) => {
        const tag = (ev.target && ev.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        if (isMod(ev)) map.scrollWheelZoom.enable();
      };
      const onCtrlUp = (ev) => { if (isMod(ev)) map.scrollWheelZoom.disable(); };
      const onBlur = () => map.scrollWheelZoom.disable();
      mapWheelHandlers = { onCtrl: onCtrlDown, onCtrlUp, onBlur };
      window.addEventListener('keydown', onCtrlDown);
      window.addEventListener('keyup', onCtrlUp);
      window.addEventListener('blur', onBlur);
      // Contenitore appena visibile: ricalcola le dimensioni al frame dopo.
            requestAnimationFrame(() => { if (selMap) { selMap.invalidateSize(); } });
      // Resize: un solo listener, rimosso in destroySelMap().
      mapResizeHandler = () => { if ((state.view === 'mappa' || state.view === 'profMappa') && selMap) { updateMapTop(); selMap.invalidateSize(); } };
      window.addEventListener('resize', mapResizeHandler);
    }).catch(() => {
      if (token !== mapToken) return;
      const el = $('#mapview-canvas');
      if (el && el.isConnected) el.innerHTML = '<div class="map-fallback motiv">Mappa non disponibile offline</div>';
    });
  }

  // Vista Mappa: altezza reale della topbar (dipende dal viewport) in --map-top.
    function updateMapTop() {
      const tb = document.querySelector('.topbar');
      if (tb) document.body.style.setProperty('--map-top', `${Math.round(tb.getBoundingClientRect().height)}px`);
    }

    // Vista Mappa: overlay full screen + barra dettaglio a destra.
  function renderMapView() {
    const profileMap = state.view === 'profMappa';
    const profileName = profileMap ? profName(state.profile) : '';
    const profileAds = profileMap ? VIEWS.profMappa.rows() : [];
    const groups = profileMap
      ? mapGroups(profileAds, [], [], profileName)
      : mapGroups(selBigAds(), selSmaAds(), selMicAds());
    mapGroupsCache = groups;
    const nBig = groups.reduce((n, g) => n + g.items.filter((it) => it.cat === 'BIG').length, 0);
    const nSma = groups.reduce((n, g) => n + g.items.filter((it) => it.cat === 'SMA').length, 0);
    const nMic = groups.reduce((n, g) => n + g.items.filter((it) => it.cat === 'MIC').length, 0);
    const senzaCoord = profileMap
      ? profileAds.length - groups.reduce((n, g) => n + g.items.length, 0)
      : (selBigAds().length + selSmaAds().length + selMicAds().length) - (nBig + nSma + nMic);
    const counts = $('#mapview-counts');
    if (counts) counts.innerHTML = profileMap
      ? `${esc(profileName)}: ${profileAds.length} selezionati${senzaCoord > 0 ? `<span class="mapview-note"> · ${senzaCoord} senza coordinate</span>` : ''}`
      : `${nBig} BIG · ${nSma} SMA · ${nMic} MIC${senzaCoord > 0 ? `<span class="mapview-note"> · ${senzaCoord} senza coordinate</span>` : ''}`;
    // Firma dei gruppi: se identica la mappa esistente resta (nessun rimontaggio).
    const legend = document.querySelector('.mapview-legend');
    if (legend) legend.style.display = profileMap ? 'none' : '';
    const sig = `${state.profile}:` + groups.map((g) => `${g.lat},${g.lon}:${g.items.map((it) => it.a.id).join('|')}`).join(';');
    const el = $('#mapview-canvas');
    if (el && selMap && mapSignature === sig && el.isConnected) {
      mapHighlight(mapGroupById(groups, state.expanded));
      renderMapSide(groups);
      requestAnimationFrame(() => { if (selMap) selMap.invalidateSize(); });
      return;
    }
    // Serve montare: distruggi l'eventuale istanza precedente e pulisci il canvas.
    destroySelMap();
    mapSignature = sig;
    if (el) el.innerHTML = '';
    renderMapSide(groups);
    if (!groups.length) {
      if (el) el.innerHTML = '<div class="map-fallback motiv">Nessun selezionato con coordinate</div>';
      return;
    }
    initMapView(groups);
  }

  function renderDashboard() {
    const ads = targetAds();
    const flip = flipAds();
    const selBig = flip.filter((a) => a.esito === 'Selezionato');
    const selSma = flip.filter((a) => a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato');
    const selMic = flip.filter((a) => a.esito !== 'Selezionato' && a.esitoSma !== 'Selezionato' && a.esitoMic === 'Selezionato');
    const flipCand = flip.filter((a) => a.flip?.candidato).sort((a, b) => b.flip.roi - a.flip.roi);
    const lead = VIEWS.lead.rows();
    const oppAff = VIEWS.affitto.rows();
    const fuori = rawAds().filter((a) => !isAffitto(a)).length - ads.length;

    let globalBlock = '';
    if (isGlobal()) {
      const g = D.global || {};
      const med = median(ads.map(pmq));
      // Conteggio per portale degli annunci nell'area ammessa (inTarget filtra
      // solo per comune: NON sono i selezionati BIG/SMA).
      const byPortal = {};
      for (const a of ads) for (const f of (a.fonti || [{ portale: a.portale }])) byPortal[f.portale] = (byPortal[f.portale] || 0) + 1;
      const portalRows = Object.entries(byPortal).sort((a, b) => b[1] - a[1])
        .map(([id, n]) => `<div class="mini-row" data-portal="${id}"><span class="t">${esc(portalName(id))}</span><span class="v">${n}</span></div>`).join('');
      const medByComune = ALLOWED.map((c) => {
        const m = median(ads.filter((a) => String(a.comune || '').toLowerCase() === c).map(pmq));
        return `<div class="mini-row"><span class="t">${esc(c)}</span><span class="v">${m != null ? num(m) + ' €/m²' : '—'}</span></div>`;
      }).join('');
      let novitaBlock = '';
      let copRowsExtra = '';
      const nv = D.novita;
      if (nv) {
        const ribRows = nv.ribassati.slice(0, 8).map((r) => {
          const a = (g.ads || []).find((x) => x.ledger?.key === r.id);
          const label = a ? `${a.id} — ${subzona(a.zona) || a.comune}` : r.id;
          const pct = r.da ? ((r.a - r.da) / r.da * 100) : null;
          return `<div class="mini-row"${a ? ` data-view="novita" data-id="${esc(a.id)}"` : ''}><span class="t">${esc(label)}</span><span class="v">${eur(r.da)} → ${eur(r.a)}${pct != null ? ` (${num(pct, 1)}%)` : ''}</span></div>`;
        }).join('');
        const sparitiRows = nv.spariti.slice(0, 8).map((s) =>
          `<div class="mini-row"><span class="t">${esc(s.titolo || s.key)} — ${esc(s.zona || s.comune || '')}</span><span class="v">${eur(s.prezzo)} · fino al ${esc(s.lastSeen)}</span></div>`).join('');
        // B2: niente fascia .kpis dedicata alle novità — i conteggi finiscono
        // nella card "Copertura dati" e nei titoli delle card Ribassi/Spariti.
        copRowsExtra = `
          <div class="mini-row" data-view="novita"><span class="t">Nuovi dall'ultimo run</span><span class="v">${num(nv.nuovi)}</span></div>
          <div class="mini-row"><span class="t">Ripubblicazioni rilevate</span><span class="v">${num(nv.ripubblicati)}</span></div>
          <div class="mini-row"><span class="t">Voci in memoria radar</span><span class="v">${num(nv.vociTotali)}</span></div>`;
        novitaBlock = `
      <div class="dash-grid stack">
        <div class="card"><h3>Ribassi osservati · ${nv.ribassati.length} oggi</h3>${ribRows || '<div class="motiv">Nessun ribasso rilevato</div>'}</div>
        <div class="card"><h3>Spariti dal mercato · ${nv.spariti.length} probabili vendite</h3>${sparitiRows || '<div class="motiv">Nessuna sparizione recente</div>'}</div>
      </div>`;
      }
      globalBlock = `
      ${nv?.guardAttivo ? `<div class="card stack"><div class="motiv">⚠️ GUARD attiva: copertura del run ridotta (pausa lunga o portale rotto) — le sparizioni non sono marcate finché la copertura non risale.${nv.sparitiConfermati ? ` Eccezione: ${nv.sparitiConfermati} sparizioni confermate (assenti da almeno 2 run) marcate comunque.` : ''}</div></div>` : ''}
      <div class="dash-grid stack">
        <div class="card"><h3>Copertura dati</h3>
          <div class="mini-row"><span class="t">Annunci lordi (tutti i portali)</span><span class="v">${num(g.totaleLordo ?? ads.length)}</span></div>
          <div class="mini-row"><span class="t">Duplicati rimossi</span><span class="v">${num(g.duplicatiRimossi ?? 0)}</span></div>
          <div class="mini-row"><span class="t">Immobili unici (dedup)</span><span class="v">${num(g.ads?.length ?? rawAds().length)}</span></div>
          <div class="mini-row" data-view="multi"><span class="t">Multi-portale</span><span class="v">${num(g.multiPortale ?? 0)}</span></div>
          <div class="mini-row"><span class="t">€/m² mediano area ammessa</span><span class="v">${med != null ? num(med) : '—'}</span></div>${copRowsExtra}
        </div>
        <div class="card"><h3>Annunci area ammessa per portale</h3>${portalRows || '<div class="motiv">Nessun dato</div>'}</div>
        <div class="card"><h3>€/m² mediano per comune</h3>${medByComune}</div>
      </div>
      ${novitaBlock}`;
    }

    // Sintesi operativa (target + migliori FLIP) in cima alla dashboard: è
    // quello che si guarda per primo, sopra i numeri di copertura globale.
    // Una sola fascia primaria (3 tile); i conteggi secondari migrano nei
    // titoli delle card e nella card "Contatti manuali".
    const flipOk = flipCand.filter((a) => a.flip.semaforo !== 'rosso').length;
    const negoziabili = flipCand.filter((a) => (a.flip.scontoNegoziazionePct ?? 0) > 0).length;
    const leadAffCard = (lead.length || oppAff.length) ? `
        <div class="card"><h3>Contatti manuali</h3>
          ${lead.length ? `<div class="mini-row" data-view="lead"><span class="t">Lead privati (affitti in scope)</span><span class="v">${lead.length}</span></div>` : ''}
          ${oppAff.length ? `<div class="mini-row" data-view="affitto"><span class="t">Affitti → acquisto (alto/medio)</span><span class="v">${oppAff.filter((a) => a.opportunitaAffitto?.livello !== 'basso').length}</span></div>` : ''}
          <div class="mini-row"><span class="t">Annunci fuori comune ammessi</span><span class="v">${fuori}</span></div>
        </div>` : '';
    const focusBlock = `
      <div class="kpis">
        ${kpi(VIEWS.oggi.rows().length, '🎯 Oggi prima', 'oggi')}
        ${kpi(flip.length, 'Annunci target', 'tutti', '', 'Annunci nell\'area ammessa, senza affitti e senza stati senza margine di flip (ottimo/ristrutturato/nuovo): stesso insieme della vista Tutti.')}
        ${kpi(selBig.length + selSma.length + selMic.length, `🤝 Selezionati · ${selBig.length} BIG · ${selSma.length} SMA · ${selMic.length} MIC`, 'selezionati', '', 'Tutti i selezionati dei tre profili in un unico elenco, filtrabile per profilo: stesso insieme della vista Mappa (BIG > SMA > MIC).')}
      </div>
      <div class="dash-grid stack">
        <div class="card"><h3>Migliori FLIP (ROI netto) · ${flipOk} verdi/gialli</h3>
          ${flipCand.slice(0, 6).map((a) => mini(a, `${num(a.flip.roi, 1)}% · offerta max ${eur(a.flip.maxOffer)}`, 'tutti')).join('') || '<div class="motiv">Nessun candidato</div>'}
        </div>
        <div class="card"><h3>Margine di negoziazione · ${negoziabili} con sconto</h3>
          ${flipCand.filter((a) => (a.flip.scontoNegoziazionePct ?? 0) > 0).sort((a, b) => b.flip.scontoNegoziazionePct - a.flip.scontoNegoziazionePct).slice(0, 6).map((a) => mini(a, `−${num(a.flip.scontoNegoziazionePct, 1)}% · target ${eur(a.flip.maxOffer)}`, 'tutti')).join('') || '<div class="motiv">Nessun venditore motivato</div>'}
        </div>${leadAffCard}
      </div>`;

    // La mappa non è più nella dashboard: vive solo nella vista "mappa".
    const dash = $('#dashboard');
    const dashHtml = `${focusBlock}${globalBlock}`;
    if (dash._radarHtml !== dashHtml) {
      dash.innerHTML = dashHtml;
      dash._radarHtml = dashHtml;
      // Delegato legato una volta: i nodi vengono sostituiti a ogni rebuild.
      if (!dash._radarBound) {
        dash._radarBound = true;
        dash.addEventListener('click', (ev) => {
          const viewEl = ev.target.closest('[data-view]');
          if (viewEl && dash.contains(viewEl)) {
            // Le righe-card «Migliori FLIP» puntano a «Tutti» (D50): la vista FLIP non
            // esiste più, l'annuncio si apre nel dettaglio grazie a data-id.
            state.view = viewEl.dataset.view;
            state.profile = '';
            state.sortKey = null;
            state.chatFilter = null; state.chatRank = null;
            state.expanded = viewEl.dataset.id || null;
            // I KPI "Selezionati BIG/SMA/MIC" aprono la vista già filtrata sui selezionati.
            state.extra = viewEl.dataset.extra || ((state.view === 'big' || state.view === 'sma' || state.view === 'mic') ? 'Selezionato' : '');
            render();
            return;
          }
          const portalEl = ev.target.closest('[data-portal]');
          if (portalEl && dash.contains(portalEl)) {
            state.portal = portalEl.dataset.portal;
            state.profile = '';
            state.view = 'dashboard';
            state.sortKey = null; state.expanded = null;
            render();
          }
        });
      }
    }
  }

  // ------------------------------------------------------------- pagine informative
  function renderInfo() {
    const isColli = state.portal === 'colli';
    const vtEl = $('#view-title');
    vtEl.textContent = isColli ? 'COLLI · Criteri e metodo'
      : state.portal === 'aste' ? 'Aste & NPL' : 'Portali differiti';
    vtEl.title = isColli ? 'Criteri di selezione e metodo di calcolo del punteggio per i Colli' : '';
    $('#dashboard').classList.add('hidden');
    $('#table-wrap').classList.add('hidden');
    document.querySelector('.controls').classList.add('hidden');
        // Uscita dalla mappa: nascondi l'overlay e ripristina lo scroll.
        const mv = $('#mapview');
        if (mv) mv.classList.add('hidden');
        document.body.classList.remove('map-mode');
        destroySelMap();
    let sec = $('#info-section');
    if (!sec) {
      sec = document.createElement('section');
      sec.id = 'info-section';
      document.querySelector('.main').appendChild(sec);
    }
    sec.classList.remove('hidden');
    if (state.portal === 'colli') {
      const c = D.colli || { ads: [], totale: 0, selezionati: 0, quasi: 0, esclusi: 0 };
      const rif = c.riferimentoClima;
      const quotaMin = c.quotaMin ?? 600;
      const prezzoMax = c.prezzoMax ?? 40000;
      const prezzoTarget = c.prezzoTarget ?? 25000;
      const climaRiga = rif
        ? `<div class="mini-row"><span class="t">🌡 Clima (HARD)</span><span class="v" style="font-weight:400;color:var(--muted);max-width:640px;white-space:normal;text-align:right">Riferimento ${esc(rif.nome)}: luglio media massime <b>${num(rif.mediaMax, 1)} °C</b> (${esc(rif.anni)}, ERA5-Land, quota ${num(rif.elev)} m). Un immobile è idoneo solo se a luglio sta ≥ <b>${num(rif.deltaMin)} °C</b> sotto Savena, cioè media massime ≤ <b>${num(rif.mediaMax - rif.deltaMin, 1)} °C</b>, calcolato sulle coordinate dell'immobile. Fail-open: senza coordinate o con API irraggiungibile il criterio è "non valutabile" (mai Selezionato, resta nei Quasi idonei).</span></div>`
        : `<div class="mini-row"><span class="t">🌡 Clima (HARD)</span><span class="v" style="font-weight:400;color:var(--muted);max-width:640px;white-space:normal;text-align:right">Riferimento Savena non ancora calcolato: esegui <code>node core/verify-colli.mjs</code>.</span></div>`;
      const quotaRiga = `<div class="mini-row"><span class="t">⛰ Quota (HARD)</span><span class="v" style="font-weight:400;color:var(--muted);max-width:640px;white-space:normal;text-align:right">L'immobile deve stare ad almeno <b>${num(quotaMin)} m</b> s.l.m. Quota letta sulle coordinate dell'immobile via API altimetrica pubblica (OpenTopoData <code>srtm30m</code>, fallback <code>open-elevation</code>), cachata in <code>core/quota-cache.json</code> — mai scritta a mano (D2). Criterio AGGIUNTIVO a quello climatico: entrambi devono passare. Fail-open: senza coordinate o con API irraggiungibile il criterio è "non valutabile" (mai Selezionato, resta nei Quasi idonei).</span></div>`;
      const hard = [
        ['Comune nel fronte', `${c.comuni || 28} comuni tra collina bolognese e modenese`],
        ['Prezzo', `≤ ${num(prezzoMax)} € (tetto hard); target ${num(prezzoTarget)} €`],
        ['2 camere', 'almeno 2 camere da letto'],
        ['1 bagno', 'almeno 1 bagno'],
        ['Cucina', 'cucina/cucinotto/angolo cottura'],
        ['Ingresso indipendente', 'casa singola, libero su N lati, cielo-terra, no condominio'],
        ['Orto / terreno', 'orto, giardino, terreno, appezzamento'],
        ['Posto camper ≥ 6,7 m', 'spazio esterno manovrabile; se i metri sono citati, almeno 6,7 m'],
        ['Stato ≥ discreto', 'no ruderi / da demolire / collabente / inagibile'],
        ['Vendita piena residenziale', 'no affitto, asta, nuda proprietà, locato, quota, trattativa riservata'],
        ['Superficie ≥ 40 mq', 'solo se dichiarata (fail-open se assente)'],
        ['Clima luglio −5 °C vs Savena', 'vedi riga sotto'],
        [`Quota ≥ ${num(quotaMin)} m s.l.m.`, 'vedi riga sotto'],
      ];
      const soft = [
        ['Ferrovia ≤ 10 km', 'stazione più vicina entro 10 km (bonus 30 pt)'],
        ['Trekking / scorci', 'testo cita trekking, sentieri, parco, vista panoramica (bonus 20 pt)'],
        ['Centri vitali', 'rank POI ≥ soglia o centro abitato ≤ 5 km (bonus 20 pt)'],
        [`Prezzo ≤ ${num(prezzoTarget)} €`, 'sotto il target (bonus 15 pt)'],
      ];
      const righe = (arr) => arr.map(([k, v]) => `<div class="mini-row"><span class="t">${esc(k)}</span><span class="v" style="font-weight:400;color:var(--muted);max-width:640px;white-space:normal;text-align:right">${esc(v)}</span></div>`).join('');
      sec.innerHTML = `<div class="card" style="max-width:980px">
        <h3>⛰️ Fronte Colli BO/MO — sezione separata dal radar storico</h3>
        <p class="motiv stack">Ricerca dedicata per una casa sui colli/appennino bolognese e modenese. Non condivide filtri, comuni, dedup né ledger con il radar BIG/SMA di Bologna/Pianoro/San Lazzaro: i dati arrivano da <code>colli/output/</code> e vivono solo in <code>payload.colli</code>. Ultimo run: <b>${esc(c.source || 'nessuno')}</b> — ${num(c.totale)} annunci totali, <b>${num(c.selezionati)}</b> selezionati, <b>${num(c.quasi)}</b> quasi idonei, ${num(c.esclusi)} esclusi.</p>
        <h4>Criteri HARD (tutti per essere "Selezionato")</h4>
        ${righe(hard)}
        ${climaRiga}
        ${quotaRiga}
        <h4 style="margin-top:14px">Bonus SOFT (punteggio, mai esclusione)</h4>
        ${righe(soft)}
        <p class="motiv" style="margin-top:12px">Esito "Quasi idoneo": passano tutti gli hard valutabili tranne al più 3 (i non valutabili non contano contro). La sottosezione è ordinata per numero di criteri soddisfatti. Con il tetto a ${num(prezzoMax)} € e la quota minima ${num(quotaMin)} m i "Selezionato" restano pochi: i due criteri hard climatico e altimetrico selezionano di fatto solo l'Appennino medio-alto.</p>
      </div>`;
    } else if (state.portal === 'aste') {
      // intesasanpaolo escluso: la ricognizione ha accertato che è vendita diretta
      // di patrimonio dismesso, non aste giudiziarie (resta nei Differiti).
      const aste = (D.deferred || []).filter((d) => ['prelios', 'agenziademanio', 'invimit', 'dovalue'].includes(d.id));
      sec.innerHTML = `<div class="card" style="max-width:900px">
        <h3>🔨 Aste giudiziarie &amp; NPL — sezione informativa</h3>
        <p class="motiv stack">Le aste e i crediti deteriorati (NPL) sono un filone distinto dal flip BIG/SMA: richiedono lettura delle perizie, cauzione, rilanci e tempi giudiziari. Non sono ancora scraping automatizzato: i portali seguenti sono censiti come fonti da esplorare in un round dedicato.</p>
        ${aste.map((d) => `<div class="mini-row"><span class="t">${esc(d.name)}</span><span class="v" style="font-weight:400;color:var(--muted);max-width:560px;white-space:normal;text-align:right">${esc(d.motivo)}</span></div>`).join('')}
        <p class="motiv" style="margin-top:12px">Criteri flip applicabili alle aste: sconto sul valore di perizia, assenza di occupanti, costi di liberazione, ROI netto dopo ristrutturazione. Da parametrizzare in un flip-config dedicato.</p>
      </div>`;
    } else {
      const rows = (D.deferred || []).map((d) => `<div class="mini-row"><span class="t">${esc(d.name)}</span><span class="v" style="font-weight:400;color:var(--muted);max-width:620px;white-space:normal;text-align:right">${esc(d.motivo)}</span></div>`).join('');
      sec.innerHTML = `<div class="card" style="max-width:960px">
        <h3>⏸ Portali differiti</h3>
        <p class="motiv stack">Portali censiti ma non ancora integrati nello scraping automatico. Motivazioni registrate in DECISIONI.md (correggibili). Alcuni sono alias di portali già coperti, altri richiedono login o sono bloccati da WAF.</p>
        ${rows}
      </div>`;
    }
  }

  // ------------------------------------------------------------- routing
  // Ogni vista ha un URL condivisibile/preferibile: #/<portale>/<vista>?params
  // (hash routing: niente regole server, funziona su Pages, in locale e file://).
  // Params: q, zona, stato, extra, sort=key:dir, open=<id dettaglio>,
  // cf=<filtro chat JSON>, cr=<ids classifica chat>. Push su cambio vista,
  // replace su filtri/ordinamenti (back/forward tra viste, non tra keystroke).
  let applyingHash = false;
  let lastMainKey = null;
  let lastHash = null;
  let hashTimer = null;
  let pendingSelects = null;

  function stateToHash() {
    const p = new URLSearchParams();
    const v = VIEWS[state.view];
    if (v && v.rows) {
      const q = $('#q').value.trim(); if (q) p.set('q', q);
      const fz = $('#f-zona').value; if (fz) p.set('zona', fz);
      const fs = $('#f-stato').value; if (fs) p.set('stato', fs);
      if (state.extra) p.set('extra', state.extra);
      if (state.sortKey) p.set('sort', `${state.sortKey}:${state.sortDir}`);
      if (state.expanded != null) p.set('open', String(state.expanded));
      if (state.chatFilter) p.set('cf', JSON.stringify(state.chatFilter));
      if (state.chatRank) p.set('cr', [...state.chatRank.keys()].join(','));
    }
    const qs = p.toString();
    const base = `#/${encodeURIComponent(state.portal)}/${encodeURIComponent(state.view)}`;
    if (state.profile) {
      // L'area profilo porta l'id in query: `?p=<id>`. Le viste prof* senza
      // `p` non sono valide; l'hash storico resta `#/<portale>/<vista>?…`.
      const merged = new URLSearchParams(qs);
      merged.set('p', state.profile);
      return `${base}?${merged.toString()}`;
    }
    return `${base}${qs ? '?' + qs : ''}`;
  }

  // Viste ammesse per il fronte Colli: solo le sue (mai big/sma/lead/mappa),
  // così la sezione resta separata anche via URL condivisibile.
  const COLLI_VIEWS = new Set(['colliSel', 'colliQuasi', 'colliTutti', 'preferiti', 'info', 'profInfo']);
  // Viste che esistono solo dentro l'area di un profilo vendita (richiedono `p`).
  const PROFILE_VIEWS = new Set(['profMappa', 'profSel', 'profEsclusi', 'profTutti', 'profInfo']);
  const mainKeyOf = () => `${state.portal}/${state.profile ? state.profile + '/' : ''}${state.view}`;
  function knownPortal(id) {
    return id === 'global' || id === 'aste' || id === 'differiti' || id === 'colli' || (D.portals || []).some((x) => x.id === id);
  }

  function applyHash(hash) {
    const m = /^#\/([^/?]+)\/([^/?]+)(?:\?(.*))?$/.exec(hash || '');
    if (!m) return false;
    let portal, view;
    try { portal = decodeURIComponent(m[1]); view = decodeURIComponent(m[2]); } catch { return false; }
    if (!knownPortal(portal)) return false;
    // Vecchi link/preferiti alla vista «Visitati» (rimossa): ora sono la fase
    // «Visitato» della pipeline. Si degrada, non si rompe.
    const legacyVisitati = view === 'visitati';
    if (legacyVisitati) view = 'pipeline';
    // D50: la vista FLIP è stata rimossa (colonna in «Tutti» + card dashboard).
    // Stessa politica: il link legacy apre «Tutti», dove la colonna FLIP vive.
    const legacyFlip = view === 'flip';
    if (legacyFlip) view = 'tutti';
    const p = new URLSearchParams(m[3] || '');
    // Profilo dell'area (D65): ammesso solo se pubblicato nel payload. colli
    // porta il profilo `kind: 'colli'` (il fronte storico è la sua area).
    const profParam = p.get('p') || '';
    const profOk = (id) => Boolean(id && profIds().includes(id) && profItem(id));
    const prof = profParam && profOk(profParam) ? profParam : '';
    const infoOnly = portal === 'aste' || portal === 'differiti';
    const viewOk = infoOnly ? view === 'info'
      : PROFILE_VIEWS.has(view) ? Boolean(prof) && portal === profPortal(prof)
        : portal === 'colli' ? COLLI_VIEWS.has(view) : (view in VIEWS);
    if (!viewOk) return false;
    // Come dalla sidebar (D34): la selezione sopravvive al cambio vista nello
    // stesso fronte; un link condiviso su altro fronte riparte vuoto.
    if (state.portal !== portal || state.profile !== (VIEWS[view]?.profiled ? prof : '')) clearSelection();
    state.portal = portal;
    state.view = view;
    state.profile = VIEWS[view]?.profiled ? prof : '';
    state.sortKey = null; state.sortDir = 1;
    state.expanded = null; state.chatFilter = null; state.chatRank = null;
    state.extra = p.get('extra') || '';
    // Link legacy «visitati»: si apre la pipeline già filtrata su «Visitato».
    if (legacyVisitati && !state.extra) state.extra = pipeLabel('visitato');
    // I select vengono ripopolati da render() (keep=true): il valore nell'URL
    // va impostato DOPO, o fillSelect lo scarterebbe come opzione inesistente.
    pendingSelects = { q: p.get('q') || '', zona: p.get('zona') || '', stato: p.get('stato') || '' };
    const sort = (p.get('sort') || '').split(':');
    if (sort[0]) { state.sortKey = sort[0]; state.sortDir = sort[1] === '-1' ? -1 : 1; }
    // Link legacy FLIP: il default della vecchia vista era la graduatoria per
    // ROI netto. Si riusa la colonna FLIP di «Tutti» (chiave `flip`), solo se
    // l'URL non impone già un ordinamento suo.
    if (legacyFlip && !sort[0]) { state.sortKey = 'flip'; state.sortDir = -1; }
    if (p.get('open')) state.expanded = p.get('open');
    try { const cf = JSON.parse(p.get('cf') || 'null'); if (cf && typeof cf === 'object') state.chatFilter = cf; } catch { /* filtro chat malformato: ignora */ }
    const cr = (p.get('cr') || '').split(',').filter(Boolean);
    if (cr.length) state.chatRank = new Map(cr.map((id, i) => [id, i]));
    applyingHash = true;
    try {
      // Un solo render: i filtri dell'URL vengono applicati dentro render()
      // subito dopo il ripopolamento dei select (evita il doppio giro).
      render();
      pendingSelects = null;
    } finally { applyingHash = false; pendingSelects = null; }
    lastHash = location.hash;
    lastMainKey = mainKeyOf();
    return true;
  }

  function syncHash() {
    if (applyingHash) return;
    const hash = stateToHash();
    if (hash === location.hash) { lastMainKey = mainKeyOf(); lastHash = hash; return; }
    const mainKey = mainKeyOf();
    const write = () => {
      try {
        if (lastMainKey !== null && mainKey !== lastMainKey) history.pushState(null, '', hash);
        else history.replaceState(null, '', hash);
      } catch { location.hash = hash; }
      lastMainKey = mainKey;
      lastHash = hash;
    };
    // Digitazione nella ricerca: debounce per non allagare la history.
    clearTimeout(hashTimer);
    if (lastMainKey === mainKey) hashTimer = setTimeout(write, 250);
    else write();
  }

  function onHashNav() {
    clearTimeout(hashTimer);
    if (location.hash === lastHash) return;
    if (!applyHash(location.hash)) {
      // Hash sconosciuto (preferito vecchio con portale/vista rimossi): dashboard.
      if (location.hash) {
        state.portal = 'global'; state.view = 'dashboard'; state.profile = '';
        state.sortKey = null; state.expanded = null;
        state.chatFilter = null; state.chatRank = null; state.extra = '';
        $('#q').value = ''; $('#f-zona').value = ''; $('#f-stato').value = '';
        applyingHash = true;
        try { render(); } finally { applyingHash = false; }
        lastHash = location.hash;
        lastMainKey = mainKeyOf();
      } else {
        // Hash vuoto (back fino all'ingresso senza hash): ripristina la vista
        // corrente e riscrivi l'hash, così la history resta coerente.
        applyingHash = true;
        try { render(); } finally { applyingHash = false; }
        try { history.replaceState(null, '', stateToHash()); } catch { /* file:// */ }
        lastHash = location.hash;
        lastMainKey = mainKeyOf();
      }
    }
  }
  window.addEventListener('popstate', onHashNav);
  window.addEventListener('hashchange', onHashNav);

  // Keep the full filtered result for export, selection and CRM. Only the DOM
  // is paged; opening an ad from a deep link reveals its page automatically.
  let tablePage = 0, tablePageKey = '';
  const TABLE_PAGE_SIZE = 100;
  function paginateRows(rows, page, size = TABLE_PAGE_SIZE) {
    const pages = Math.max(1, Math.ceil(rows.length / size));
    const index = Math.max(0, Math.min(pages - 1, page));
    return { page: index, pages, rows: rows.slice(index * size, (index + 1) * size) };
  }
  function tableWindow(rows) {
    const key = JSON.stringify([state.portal, state.profile, state.view, state.sortKey, state.sortDir,
      $('#q').value, $('#f-zona').value, $('#f-stato').value, state.extra, state.mostraScarti, state.chatFilter, state.chatRank]);
    if (key !== tablePageKey) { tablePage = 0; tablePageKey = key; }
    if (state.expanded != null) {
      const at = rows.findIndex((a) => String(a.id) === String(state.expanded));
      if (at >= 0) tablePage = Math.floor(at / TABLE_PAGE_SIZE);
    }
    const window = paginateRows(rows, tablePage);
    tablePage = window.page;
    let pager = $('#table-pagination');
    if (!pager) {
      pager = document.createElement('nav');
      pager.id = 'table-pagination';
      pager.className = 'table-pagination';
      pager.setAttribute('aria-label', 'Pagine risultati');
      $('#table-wrap').appendChild(pager);
      pager.onclick = (event) => {
        const button = event.target.closest('button[data-page]');
        if (!button || button.disabled) return;
        tablePage += Number(button.dataset.page);
        state.expanded = null;
        render();
        $('#tbl').scrollIntoView({ block: 'start' });
      };
    }
    pager.hidden = window.pages <= 1;
    pager.innerHTML = `<button type="button" data-page="-1"${window.page === 0 ? ' disabled' : ''}>Precedente</button>
      <span role="status">Pagina ${window.page + 1} di ${window.pages} ? ${window.page * TABLE_PAGE_SIZE + 1}?${Math.min(rows.length, (window.page + 1) * TABLE_PAGE_SIZE)} di ${rows.length}</span>
      <button type="button" data-page="1"${window.page + 1 === window.pages ? ' disabled' : ''}>Successiva</button>`;
    return window.rows;
  }

  // ------------------------------------------------------------- render
  function render() {
    hideBootLoader();
    renderNav();
    syncHash();
        // Sempre, anche sulle viste che escono prima: la toolbar non deve
        // sopravvivere al cambio vista (vive dentro #table-wrap).
        renderScartiToolbar();
      // La vista Valutazioni ha un contenitore proprio: va spento per tutte le altre.
      const crmSec = $('#crm-section');
      if (crmSec && state.view !== 'valutazioni') crmSec.classList.add('hidden');
      // Vista Admin: contenitore creato in JS (index.html intoccabile). Va
      // spento PRIMA dei return delle altre viste custom, e comunque prima
      // del lookup VIEWS[state.view].rows() (la vista admin è custom).
      const adminSec = ensureAdminSection();
      adminSec.classList.toggle('hidden', state.view !== 'admin');
      if (state.view !== 'admin') { stopAdminSyncPoll(); adminSec.dataset.admReady = ''; }
      // D40: pannello attività pendenti (Oggi) + toolbar calendario (Pipeline).
      // Prima dei return delle viste custom: vanno spenti su OGNI altra vista.
      renderOggiPendPanel();
      renderPipeToolbar();
      if (state.view === 'valutazioni') return renderValutazioni();
      if (state.view === 'admin') return renderAdmin();
      // Area profilo (D65): la maschera parametri ha un contenitore proprio.
      const profSec = ensureProfSection();
      profSec.classList.toggle('hidden', state.view !== 'profInfo');
      if (state.view !== 'profInfo') profSec.dataset.profReady = '';
      if (state.view === 'profInfo') return renderProfInfo();
    const infoSec = $('#info-section');
    if (state.view === 'info') { renderInfo(); return; }
    if (infoSec) infoSec.classList.add('hidden');
    const v = VIEWS[state.view];
    const isMap = state.view === 'mappa' || state.view === 'profMappa';
    const isDash = state.view === 'dashboard';
    setViewTitle(state.view);
    // Vista Mappa: overlay a tutto schermo, la pagina sotto non scorre.
    const mapview = $('#mapview');
    if (mapview) mapview.classList.toggle('hidden', !isMap);
    document.body.classList.toggle('map-mode', isMap);
    // A6: uscita dalla mappa nella title-row (sempre visibile, z-index 600) —
    // sostituisce il pulsante ← Dashboard dentro l'overlay (rimosso, era
    // ridondante). Esc fa lo stesso (listener keydown globale).
    const mapExit = $('#map-exit');
    if (mapExit) mapExit.classList.toggle('hidden', !isMap);
    // Fuori dalla mappa l'istanza Leaflet viene distrutta (niente leak).
    if (!isMap) destroySelMap();
    if (isMap) {
      $('#dashboard').classList.add('hidden');
      $('#table-wrap').classList.add('hidden');
      document.querySelector('.controls').classList.add('hidden');
          // L'altezza della barra varia col viewport: l'overlay parte sotto quella reale.
          updateMapTop();
      renderMapView();
      return;
    }
        document.body.style.removeProperty('--map-top');
    $('#dashboard').classList.toggle('hidden', !isDash);
    $('#table-wrap').classList.toggle('hidden', isDash);
    document.querySelector('.controls').classList.toggle('hidden', isDash);
    if (isDash) { renderDashboard(); return; }

    const ads = v.rows();
    fillSelect($('#f-zona'), [...new Set(ads.map((a) => subzona(a.zona)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it')), true);
    fillSelect($('#f-stato'), [...new Set(ads.map((a) => a.stato || 'n/d'))].sort((a, b) => a.localeCompare(b, 'it')), true);
    // Filtri da URL (applyHash): applicati qui, dopo il ripopolamento dei
    // select e prima di currentRows(), così basta un solo render.
    if (pendingSelects) {
      $('#q').value = pendingSelects.q;
      if (pendingSelects.zona && [...$('#f-zona').options].some((o) => o.value === pendingSelects.zona)) $('#f-zona').value = pendingSelects.zona;
      if (pendingSelects.stato && [...$('#f-stato').options].some((o) => o.value === pendingSelects.stato)) $('#f-stato').value = pendingSelects.stato;
      pendingSelects = null;
    }
    const fe = $('#f-extra');
    // A4: la vista Oggi ha già i chip #oggi-pend che impostano lo stesso
    // state.extra — il doppio selettore è ridondante, si nasconde lì.
    const extraUi = v.extra && state.view !== 'oggi' ? v.extra : null;
    if (extraUi) {
      fe.classList.remove('hidden');
      if (!extraUi.options.includes(state.extra)) state.extra = '';
      const extraHtml = `<option value="">${esc(extraUi.label)}: tutti</option>` +
        extraUi.options.map((o) => `<option value="${esc(o)}"${extraUi.optionLabel ? ` title="${esc(o)}"` : ''}>${esc(extraUi.optionLabel ? extraUi.optionLabel(o) : o)}</option>`).join('');
      if (fe._radarHtml !== extraHtml) { fe.innerHTML = extraHtml; fe._radarHtml = extraHtml; }
      fe.value = state.extra;
    } else {
      fe.classList.add('hidden');
      fe.value = '';
      fe._radarHtml = null;
      // Nella vista Oggi il filtro extra resta attivo (lo pilotano i chip
      // #oggi-pend); nelle altre viste senza extra si azzera come prima.
      if (state.view !== 'oggi') state.extra = '';
    }
    updateFilterBadge();

    const rows = currentRows();
    const cols = v.cols();
    const sortKey = state.chatRank ? null : (state.sortKey || v.sortKey);
    const sortDir = state.sortKey ? state.sortDir : (v.sortDir || 1);
    const chatNote = state.chatFilter ? ' · 💬 filtro chat attivo (cambia vista per azzerarlo)' : '';
    const scartiNote = !isScartiView() && scartiCount() ? ` · 🗑 ${scartiCount()} scarti nascosti (manuali + supporter)${state.mostraScarti ? ' (visibili: toggle attivo)' : ''}` : '';
    const visitatiNote = visitatiCount() ? ` · 🏠 ${visitatiCount()} visitati (in Pipeline, filtro Fase)` : '';
    // B1: #count mostra solo i conteggi brevi; suffisso d'uso e note lunghe per
    // vista finiscono nel popover #count-help (topbar su una riga). Le note
    // brevi per vista conservano le sottostringhe lette dai test:
    // «visitati» (visitatiNote), «preferiti» (vista preferiti).
    const shortViewNote =
      state.view === 'lead' ? ' · 💬 contatti manuali' :
      state.view === 'affitto' ? ' · 🏚 contatti manuali' :
      state.view === 'scarti' ? ' · 🗑 manuali + supporter' :
      state.view === 'esclusi' ? ' · ⛔ esclusione automatica' :
      state.view === 'selezionati' ? ' · 🤝 BIG + SMA + MIC' :
      isPreferitiView() ? ' · ★ preferiti' :
      state.view === 'oggi' ? ' · 🎯 coda per urgenza' :
      state.view === 'pipeline' ? ' · 📋 trattative' :
      state.view === 'profSel' ? ` · ✅ profilo ${profName(state.profile)}` :
      state.view === 'profEsclusi' ? ` · ⛔ profilo ${profName(state.profile)}${state.profile === 'abitazione' ? ' · Pianoro · esclusi gli annunci con un solo bagno' : ''}` :
      state.view === 'profTutti' ? ` · 🗂 profilo ${profName(state.profile)}` :
      state.view === 'profInfo' ? ' · ⚙️ parametri del profilo' : '';
    $('#count').textContent = `${rows.length} annunci${rows.length !== ads.length ? ` (filtrati da ${ads.length})` : ''}${chatNote}${scartiNote}${visitatiNote}${shortViewNote}`;
    const longViewNote =
      state.view === 'lead' ? '💬 Affitti da privato in scope BIG/SMA: verificare CASO PER CASO chi pubblica (badge Privato), poi contattare MANUALMENTE dal portale per chiedere interesse alla vendita. Il canone non è un prezzo di vendita.' :
      state.view === 'affitto' ? '🏚 Affitti datati o sotto mercato (privati E agenzie): score da keyword testo, canone vs mediana zona, permanenza/ribassi e foto AI. Contatto MANUALMENTE dal portale per chiedere se il proprietario vende. Il canone non è un prezzo di vendita.' :
      state.view === 'scarti' ? '🗑 Annunci scartati: manuali (tu) e 🤝 del supporter (valutazioni, nota come motivo). Registro sul server, valido su tutti i dispositivi. ↩ Ripristina li rimette nelle liste.' :
      state.view === 'esclusi' ? '⛔ Annunci esclusi da TUTTI i profili (BIG, SMA e MIC «Escluso»): nessuno li ha scartati a mano, è il valutatore che li ha respinti (coordinate/distanza, camere, superficie, tipologia, stato, prezzo…). Colonna «Perché è escluso» con il motivo in chiaro, filtro Motivo per aggregare. Con il filtro «Selezione incompleta» (D61) resta solo ciò che può essere escluso da un profilo senza violazioni certe, per dati mancanti (coordinate, camere, prezzo, piano…): da verificare a mano. Restano nel pool: se un criterio cambia tornano candidati.' :
      state.view === 'selezionati' ? '🤝 Un unico elenco dei selezionati dei tre profili: ogni annuncio compare una volta sola, col profilo che l\'ha preso (BIG vince su SMA, SMA su MIC — il colore del badge segue i pin della Mappa). Filtro Profilo nel popover Filtri. Sola lettura: per scartare o segnare visitato usa la vista del profilo o il dettaglio.' :
      isPreferitiView() ? '★ Annunci marcati come preferiti: registro sul server, valido su tutti i dispositivi. Clic sulla stella per toglierli.' :
      state.view === 'oggi' ? '🎯 Coda di sola lettura per urgenza: trattative pendenti (visite oggi/scadute, solleciti offerta ≥3gg, contatti da fare ≥7gg), poi riapribili (prezzo sceso ≥10% sotto lo scarto), ribassati oggi, nuovi, selezionati dal supporter. Per agire usa 🗑/🏠 o il dettaglio.' :
      state.view === 'pipeline' ? '📋 Trattative registrate (selezionato → chiuso). Le fasi si salvano dal dettaglio dell\'annuncio; «fuori radar» = annuncio sparito dai dati, resta solo la pipeline. Filtro Fase «Visitato» per gli immobili già visti (che escono dalle liste operative). 📅 Calendario esporta gli appuntamenti da oggi in poi in .ics.' :
      state.view === 'profInfo' ? '⚙️ Parametri del profilo di selezione: si salvano sul server (D1) e valgono dal prossimo ricalcolo. «Ricalcola ora» riapplica la selezione agli annunci già raccolti; «Avvia download» rilancia la raccolta per questo profilo (headed, minimizzato).' :
      (state.view === 'profSel' || state.view === 'profEsclusi' || state.view === 'profTutti') ? `🏷 Risultati del profilo «${esc(profName(state.profile))}», valutati con i suoi criteri. I parametri si cambiano in ⚙️ Parametri.` : '';
    const countHelp = $('#count-help');
    const countHelpBody = $('#count-help-body');
    if (countHelpBody) {
      const helpHtml = '<p>Clic su una riga per il dettaglio, clic sulle intestazioni per ordinare.</p>'
        + (longViewNote ? `<p>${longViewNote}</p>` : '');
      if (countHelpBody._radarHtml !== helpHtml) { countHelpBody.innerHTML = helpHtml; countHelpBody._radarHtml = helpHtml; }
    }
    if (countHelp) countHelp.classList.remove('hidden');
    // Toggle "mostra scarti": visibile solo se il registro non è vuoto e non
    // siamo nella vista dedicata. (Il toggle dei visitati non esiste più: gli
    // immobili visti sono la fase «Visitato» della pipeline.)
    const lblS = $('#lbl-scarti');
    if (lblS) {
      lblS.classList.toggle('hidden', !scartiCount() || isScartiView());
      const chk = $('#chk-scarti');
      if (chk) chk.checked = state.mostraScarti;
    }
    // B3: un'unica colonna di servizio in testa (☑ ★ 🏠 🗑 nello stesso th).
    // Mantiene i quattro data-key per il guard del sort e per i test; non è
    // ordinabile e non entra nel CSV (l'export usa v.cols(), non il DOM).
    const thead = $('#tbl thead');
    const theadHtml = '<tr>'
      + `<th class="svc svc-grp" data-key="__sel" data-keys="__sel __pref __vis __scarta" title="Servizio: selezione export (☑), preferiti (★), visitati (🏠), scarto (🗑)"><input type="checkbox" id="sel-all" aria-label="Seleziona tutti i risultati filtrati"><span class="svc-ico">★</span><span class="svc-ico">🏠</span><span class="svc-ico">🗑</span></th>`
      + cols.map((c) =>
      `<th data-key="${c.key}">${esc(c.label)}${c.key === sortKey ? ` <span class="arrow">${sortDir > 0 ? '▲' : '▼'}</span>` : ''}</th>`).join('') + '</tr>';
    if (thead._radarHtml !== theadHtml) {
      thead.innerHTML = theadHtml;
      thead._radarHtml = theadHtml;
    }
    // Delega permanente sull'header: l'ordinamento e il "seleziona tutti"
    // non ricreano listener a ogni render e funzionano anche su thead riusato.
    thead.onclick = (ev) => {
      const th = ev.target.closest('th[data-key]');
      if (!th) return;
      const k = th.dataset.key;
      if (k === '__sel' || k === '__pref' || k === '__vis' || k === '__scarta') return; // colonne di servizio: non ordinabili
      if (state.sortKey === k || (!state.sortKey && k === v.sortKey)) {
        state.sortDir = (state.sortKey ? state.sortDir : (v.sortDir || 1)) * -1;
      } else {
        state.sortDir = 1;
      }
      state.sortKey = k;
      render();
    };
    thead.onchange = (ev) => {
      const selAll = ev.target.closest('#sel-all');
      if (!selAll) return;
      for (const a of rows) setSelected(a, selAll.checked);
      render();
    };
    // Le celle di servizio (☑ ★ 🏠 🗑) non aprono il dettaglio: il click non
    // deve bollare fino alla riga. Legato una volta sola (thead è fisso).
    if (!thead._radarSelBound) {
      thead._radarSelBound = true;
      thead.addEventListener('click', (ev) => { if (ev.target.closest('#sel-all')) ev.stopPropagation(); });
    }
    const tb = $('#tbl tbody');
    const expandedAd = state.expanded != null ? rows.find((x) => String(x.id) === String(state.expanded)) : null;
    // Un solo innerHTML per l'intera tabella: su telefono il parsing in un
    // colpo evita N appendChild e N listener individuali.
    let tbodyHtml = '';
    const visibleRows = tableWindow(rows);
    for (const a of visibleRows) {
      const sel = isSelected(a);
      tbodyHtml += `<tr class="row${sel ? ' is-selected' : ''}" data-id="${esc(String(a.id))}">`
        + svcCells(a) + cols.map((c) => `<td class="${c.numeric ? 'num' : ''}">${c.render(a)}</td>`).join('') + '</tr>';
      if (expandedAd === a) tbodyHtml += `<tr class="detail">${detailHtml(a)}</tr>`;
    }
    tb.innerHTML = tbodyHtml;
    if (expandedAd) {
      const dtr = tb.querySelector('tr.detail');
      if (dtr) bindDetailActions(dtr, expandedAd);
    }
    const adById = (id) => {
      const key = String(id);
      return rows.find((x) => String(x.id) === key) || rawAds().find((x) => String(x.id) === key) || null;
    };
    // Un unico delegato sul tbody per tutte le azioni di riga/dettaglio.
    // stopPropagation SINCRONO: con un handler async arriverebbe tardi e il
    // click aprirebbe anche il dettaglio della riga.
    tb.onclick = (ev) => {
      const bs = ev.target.closest('[data-scarta]');
      const br = ev.target.closest('[data-ripristina]');
      const bn = ev.target.closest('[data-nonvisitato]');
      const bp = ev.target.closest('[data-pipe-del]');
      if (bs || br || bn || bp) ev.stopPropagation();
      if (bs || br || bn || bp) return gestisciScartoClick(ev, bs, br, bn, bp);
      if (ev.target.closest('tr.detail')) return; // bottoni del dettaglio: listener propri
      const tr = ev.target.closest('tr.row');
      if (!tr) return;
      const a = adById(tr.dataset.id);
      if (!a) return;
      const star = ev.target.closest('[data-pref]');
      if (star) {
        ev.stopPropagation();
        withButtonBusy(star, async () => {
          paintStar(star, togglePreferito(a));
          refreshPrefCounts();
          await MARKS.queue;
          // Nella vista Preferiti l'annuncio appena smarcato esce dalla lista.
          if (isPreferitiView()) render();
        });
        return;
      }
      const visBtn = ev.target.closest('[data-visita]');
      if (visBtn) {
        ev.stopPropagation();
        (async () => {
          // 🏠 è un cambio di stato: conferma (perimetro solo_stato). Se era
          // già visitato, la conferma è quella a due vie di rimettiInGioco.
          if (isVisitato(a)) { await rimettiInGioco(a); return; }
          const ok = await confermaStato({
            titolo: '🏠 Segna come visitato',
            testo: `<b>${esc(a.titolo || a.id)}</b> esce dalle liste operative e passa alla fase «Visitato» della pipeline.`,
            scelte: [{ id: 'ok', label: 'Segna visitato', classe: 'crm-primary', icona: '🏠' }],
            esegui: () => { segnaVisitato(a, true); return Promise.all([MARKS.queue, PIPE.queue]); },
          });
          if (!ok) return;
          // Il visitato esce dalle liste operative (o entra nella vista dedicata):
          // il re-render è sempre necessario, anche per il contatore in sidebar.
          render();
        })();
        return;
      }
      // D48: il badge ⚠ apre direttamente il dettaglio (la riga è già aperta,
      // il click sulla riga la chiuderebbe).
      if (ev.target.closest('[data-dup]')) {
        ev.stopPropagation();
        state.expanded = a.id;
        render();
        // Dopo il render porta il pannello duplicati nello schermo: senza
        // questo l'operatore deve cercarlo in fondo a un dettaglio lungo.
        const box = document.querySelector('#tbl tbody tr.detail h4');
        if (box) box.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (ev.target.closest('td.svc')) return;
      // Righe sintetiche della vista Pipeline (annuncio sparito dal radar):
      // niente dettaglio, non c'è un annuncio reale da espandere.
      if (a._soloPipeline) return;
      state.expanded = state.expanded === a.id ? null : a.id;
      render();
    };
    tb.onchange = (ev) => {
      const chk = ev.target.closest('.row-sel[data-sel]');
      if (!chk) return;
      const tr = chk.closest('tr.row');
      if (!tr) return;
      const a = adById(tr.dataset.id);
      if (!a) return;
      setSelected(a, chk.checked);
      tr.classList.toggle('is-selected', chk.checked);
      updateSelUi(rows);
    };
    const gestisciScartoClick = async (ev, bs, br, bn, bp) => {
      if (bp) {
        // Vista Pipeline: rimozione (con conferma) della trattativa di riga.
        const a = rows.find((x) => String(x.id) === bp.dataset.pipeDel);
        if (!a) return;
        pipeRimuovi(a);
        return;
      }
      if (bn) {
        const a = adById(bn.dataset.nonvisitato);
        if (!a) return;
        await rimettiInGioco(a);
        return;
      }
      if (!bs && !br) return;
      const a = adById((bs || br).dataset.scarta || (bs || br).dataset.ripristina);
      if (!a) return;
      if (bs) {
        const fatto = await scartaDaBottone(bs, a);
        if (!fatto) return; // conferma o modale annullata
        state.expanded = null;
      } else {
        const fatto = await ripristinaConConferma(a);
        if (!fatto) return;
        // Ripristino dal 🗑 di riga: un eventuale dettaglio aperto resta aperto.
        if (!br.classList.contains('scarta-btn')) state.expanded = null;
      }
      render();
    };
    // Nessun listener per riga da rimuovere: il tbody viene sostituito in blocco.
    updateSelUi(rows);
    refreshPrefCounts();
  }

  // ------------------------------------------------------------- CRM valutazioni
  // Invio degli immobili selezionati al proprio agente, con link monouso di 24
  // ore, e consultazione degli esiti. Tutto passa da /api/crm/* (protetto dal
  // gate password esistente); la pagina dell'agente vive fuori dal gate e vede
  // solo il proprio lotto. Il giudizio dell'agente è della richiesta: non
  // tocca preferiti né scarti personali (registri D1 separati).
  const CRM = { detail: null, busy: false };
  const CRM_LS = 'radar-crm-drafts';
  // Tetto per richiesta, allineato a MAX_ITEMS in core/crm.mjs: il modale non
  // lascia superarlo, altrimenti il server tronca e la creazione sorprende.
  const CRM_MAX_ITEMS = 60;

  // netError distingue "server irraggiungibile" da una risposta HTTP: senza
  // questa distinzione un fetch fallito diventava un'eccezione non gestita.
  const crmFetch = (path, opts = {}) => apiFetch(`/api/crm${path}`, opts)
    .then((res) => ({ ...res, netError: res.status === 0 }));

  // Messaggi che dicono cosa fare: 404/405 sulle API CRM non sono un bug dei
  // dati ma un server solo statico (Live Server / file://), dove /api/crm non
  // esiste e ogni POST risponde 405.
  // `npm run dev` (non `cf:dev`): è l'unico worker locale collegato al D1
  // remoto di sviluppo. `cf:dev` usa il D1 locale vuoto → registri assenti.
  function crmErrorText(res, action = 'Creazione') {
    if (res.netError) {
      return 'Server non raggiungibile: avvia il worker locale con `npm run dev` (http://127.0.0.1:8789).';
    }
    if (res.status === 404 || res.status === 405) {
      return `Questa pagina non espone le API /api/crm (HTTP ${res.status}): è un server solo statico. ` +
        'Usa il worker locale: `npm run dev` → http://127.0.0.1:8789.';
    }
    return res.body?.error || `${action} non riuscita (HTTP ${res.status}).`;
  }

  // Su un server solo statico il messaggio include un link che riapre la stessa
  // vista (hash con filtri incluso) sul worker locale, dove le API esistono.
  function crmShowError(el, res, action = 'Creazione') {
    if (!el) return;
    const text = crmErrorText(res, action);
    const staticEnv = res.netError || res.status === 404 || res.status === 405;
    // Il link serve solo se questa pagina NON è già sul worker locale.
    // La porta 5500 (Live Server) è un ingresso equivalente: il suo reverse
    // proxy (vedi .vscode/settings.json) inoltra tutto a 8789, quindi un 404
    // qui non è "server solo statico" e il link sarebbe fuorviante.
    const onWorker =
      location.hostname === '127.0.0.1' &&
      (location.port === '8789' || location.port === '5500');
    if (staticEnv && !onWorker) {
      const href = `http://127.0.0.1:8789/${location.hash || ''}`;
      el.innerHTML = `${esc(text)} <a href="${esc(href)}" target="_blank" rel="noopener">Apri questa vista sul worker locale →</a>`;
    } else {
      el.textContent = text;
    }
  }

  const crmDate = (ms) => (ms ? new Date(Number(ms)).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

  // Stato leggibile della richiesta: stesse priorità del server (conclusa →
  // revocata → scaduta → in corso → in attesa).
  function crmState(r) {
    if (r.closedAt) return { id: 'conclusa', label: 'Conclusa', cls: 'verde' };
    if (r.revokedAt) return { id: 'revocata', label: 'Revocata', cls: 'rosso' };
    if (Number(r.expiresAt) <= Date.now()) return { id: 'scaduta', label: 'Scaduta', cls: 'giallo' };
    if (r.redeemedAt) return { id: 'in corso', label: 'In corso', cls: 'info' };
    return { id: 'in attesa', label: 'In attesa', cls: '' };
  }

  // Immobili nella forma attesa da /api/crm/requests. Le fonti arrivano da
  // a.fonti (stessa forma del dedup), con fallback sul singolo ad.
  function crmItemsFromRows(rows) {
    // Pool completo del fronte: con la selezione multi-vista (D34) una riga
    // selezionata può non essere nella vista corrente (rawAds la filtrerebbe).
    const pool = state.profile ? profPool() : state.portal === 'colli' ? allColliAds() : allProfileAds();
    return rows.map((sel) => {
      const a = pool.find((x) => String(x.id) === String(sel.id)) || sel;
      const fonti = Array.isArray(a.fonti) && a.fonti.length
        ? a.fonti.map((f) => ({ portale: f.portale, url: f.url, prezzo: f.prezzo, agenzia: f.agenzia }))
        : [{ portale: a.portale, url: a.urlOrigine || a.url, prezzo: a.prezzo, agenzia: a.agenzia }];
      return {
        adId: String(a.id),
        portal: a.portale,
        title: a.titolo || String(a.id),
        zone: subzona(a.zona) || a.zona || '',
        price: a.prezzo ?? null,
        sqm: a.superficieMq ?? null,
        rooms: a.camere ?? a.camereAI ?? null,
        url: a.urlOrigine || a.url || '',
        sources: fonti,
      };
    });
  }
  function crmItemsFromSelection() {
    // Tutte le selezionate del fronte, anche quelle di altre viste (D34):
    // SMA + MIC selezionate in sequenza partono in un unico lotto.
    return crmItemsFromRows(selectedAdsAll());
  }
  // Righe della vista corrente (filtri e ricerca inclusi) non ancora nel modale.
  function crmViewMissing() {
    const inModal = new Set((CRM.items || []).map((it) => String(it.adId)));
    return crmItemsFromRows(currentRows()).filter((it) => !inModal.has(String(it.adId)));
  }

  // -------------------------------------------------- modale ricerca duplicati
  // Ricerca su TUTTI i titoli del corpus (anche annunci scartati o assenti
  // dalla vista corrente): risponde a "lo stesso immobile è già stato preso?".
  function dupSearchOpen() {
    if (!DUP || dupReview.busy) return;
    dupReview.epoch++; dupReview.target = null; dupReview.loading = false; clearTimeout(dupReview.aiTimer);
    dupReview.focus ||= document.activeElement;
    $('#dup-modal-title').textContent = 'Ricerca in tutti i titoli';
    const q = $('#q').value.trim();
    const el = $('#dup-body');
    if (!q) {
      el.innerHTML = '<div class="motiv">Scrivi qualcosa nella casella di ricerca (indirizzo, zona, parole del titolo o un pezzo di URL) e premi di nuovo 🔍.</div>';
      document.body.classList.add('dup-open');
    $('#dup-modal').classList.remove('hidden');
    $('#dup-close')?.focus();
      return;
    }
    const pool = dupPool(true);
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const hit = DUP.cercaTitoli(pool, q, { limite: 200 });
    const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
    // Contesto: quanti dei risultati sono già vincitori di un cluster (quindi
    // visibili nella vista) e quanti sono gemelli fusi o annunci scartati.
    const inVista = new Set((dupPool(false) || []).map(dupKey));
    const etichette = { titolo: 'titolo', indirizzo: 'indirizzo', zona: 'zona', url: 'URL' };
    const righe = hit.map((r) => {
      const ad = r.ad;
      const stato = inVista.has(r.chiave) ? '<span class="badge info">in vista</span>' : '<span class="badge giallo">fuori vista</span>';
      const pct = Math.round(r.punteggio * 100);
      return `<div class="dup-row">
        <div class="dup-head"><span class="badge ${pct >= 85 ? 'verde' : 'info'}">${pct}%</span> <b>${esc(portalName(ad.portale))}</b> ${stato} <a class="id-link" href="${esc(ad.url)}" target="_blank" rel="noopener">${esc(shortId(ad.id))}</a></div>
        <div class="dup-tit">${esc(ad.titolo || '')}</div>
        <div class="motiv">${[eur(ad.prezzo), ad.superficieMq != null ? ad.superficieMq + ' m²' : '', ad.comune, ad.zona].filter(Boolean).map(esc).join(' · ')}</div>
        <div class="dup-motivi"><span class="badge info">match su ${esc(etichette[r.campo] || r.campo)}</span>${r.campo === 'url' && r.url ? ` <a class="id-link" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url.length > 60 ? r.url.slice(0, 57) + '…' : r.url)}</a>` : ''}</div>
      </div>`;
    }).join('');
    el.innerHTML = `<div class="motiv">«${esc(q)}» — ${hit.length} risultat${hit.length === 1 ? 'o' : 'i'} su ${pool.length} annunci del corpus (inclusi scartati e gemelli già fusi). Confronto in ${ms} ms.</div>
      ${hit.length ? `<div class="dup-list">${righe}</div>` : '<div class="motiv">Nessun risultato con tutte le parole e i numeri indicati.</div>'}`;
    document.body.classList.add('dup-open');
    $('#dup-modal').classList.remove('hidden');
    $('#dup-close')?.focus();
  }
  function dupSearchClose() {
    if (dupReview.busy) return;
    dupReview.epoch++; dupReview.target = null; dupReview.loading = false;
    if (dupReview.focus?.isConnected) dupReview.focus.focus(); else $('#q')?.focus(); dupReview.focus = null;
    const el = $('#dup-modal');
    if (el) el.classList.add('hidden');
    document.body.classList.remove('dup-open');
  }

  // ------------------------------------------------------------ modale invio
  function crmModalOpen() {
    const el = $('#crm-modal');
    if (el) el.classList.remove('hidden');
  }
  function crmModalClose() {
    const el = $('#crm-modal');
    if (el) el.classList.add('hidden');
    CRM.items = null;
  }

  function openCrmModal() {
    CRM.items = crmItemsFromSelection();
    if (!CRM.items.length) return;
    CRM.draft = `Valutazione immobili ${new Date().toLocaleDateString('it-IT')}`;
    crmRenderModal();
    crmModalOpen();
  }

  function crmRenderModal() {
    const body = $('#crm-body');
    if (!body) return;
    // I campi di testo si conservano tra un re-render e l'altro (aggiunta di
    // righe, toggle di selezione): senza questo si perderebbe quanto digitato.
    const prevTitle = $('#crm-title')?.value;
    const prevRecipient = $('#crm-recipient')?.value;
    if (prevTitle !== undefined) CRM.draft = prevTitle;
    if (prevRecipient !== undefined) CRM.keepRecipient = prevRecipient;
    const n = CRM.items.length;
    const missing = n < CRM_MAX_ITEMS ? crmViewMissing() : [];
    const addable = missing.length ? Math.min(missing.length, CRM_MAX_ITEMS - n) : 0;
    const full = n >= CRM_MAX_ITEMS;
    body.innerHTML = `
      <p class="motiv" style="margin:0 0 12px">L'elenco è congelato adesso: aggiornamenti del radar non cambieranno ciò che il supporter vede.
      Il supporter valuta e approva; l'agenzia immobiliare che gestisce l'annuncio la contatti tu. Puoi togliere una riga prima di creare il link.</p>
      <label class="crm-label" for="crm-title">Titolo della richiesta</label>
      <input id="crm-title" type="text" maxlength="200" value="${esc(CRM.draft || '')}" placeholder="Es. Valutazione trilocali Bologna">
      <label class="crm-label" for="crm-recipient">Nome del supporter (facoltativo)</label>
      <input id="crm-recipient" type="text" maxlength="120" value="${esc(CRM.keepRecipient || '')}" placeholder="Es. Marco">
      <div class="crm-bulk">
        <button type="button" class="crm-ghost" id="crm-add-all"${addable ? '' : ' disabled'}
          title="${addable ? 'Aggiunge tutte le righe della vista corrente (filtri e ricerca inclusi)' : 'Nessun\'altra riga da aggiungere dalla vista corrente'}">＋ Aggiungi tutte le righe della vista${addable ? ` (${addable})` : ''}</button>
        <label class="crm-chk"><input type="checkbox" id="crm-sel-all" aria-label="Seleziona o deseleziona tutte le righe del modale"> seleziona tutte</label>
      </div>
      <div class="crm-list">${CRM.items.map((it, i) => `
        <div class="crm-row${it.off ? ' off' : ''}" data-i="${i}">
          <span class="crm-chk"><input type="checkbox" class="crm-row-chk" data-chk="${i}"${it.off ? '' : ' checked'} aria-label="Includi ${esc(it.title)}"></span>
          <div class="crm-row-main">
            <div class="crm-row-t">${esc(it.title)}</div>
            <div class="crm-row-m">${esc(it.zone || '')}${it.price ? ` · ${eur(it.price)}` : ''}${it.sqm ? ` · ${num(it.sqm)} m²` : ''}${it.rooms != null ? ` · ${num(it.rooms)} cam.` : ''}</div>
          </div>
          <button type="button" class="crm-del" data-del="${i}" aria-label="Togli ${esc(it.title)}">✕</button>
        </div>`).join('')}</div>
      ${full ? `<p class="motiv">Limite di ${CRM_MAX_ITEMS} immobili per richiesta: togli una riga per aggiungerne altre.</p>` : ''}
      <button type="button" class="crm-primary" id="crm-create"${n ? '' : ' disabled'}>Crea link (${n})</button>
      <p class="motiv" id="crm-err" style="min-height:18px;margin:8px 0 0"></p>`;
    body.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => {
      CRM.items.splice(Number(b.dataset.del), 1);
      CRM.draft = $('#crm-title')?.value || CRM.draft;
      crmRenderModal();
    }));
    // Checkbox di riga: esclude dall'invio senza perdere la riga, così una
    // deselezione per errore si annulla senza ricostruire l'elenco.
    body.querySelectorAll('[data-chk]').forEach((chk) => chk.addEventListener('change', () => {
      const i = Number(chk.dataset.chk);
      if (CRM.items[i]) CRM.items[i].off = !chk.checked;
      crmSyncCreate();
    }));
    const bulk = $('#crm-add-all');
    if (bulk) bulk.addEventListener('click', () => {
      CRM.items = CRM.items.concat(missing.slice(0, CRM_MAX_ITEMS - CRM.items.length));
      crmRenderModal();
    });
    // "Seleziona tutte": azzera il flag off di ogni riga (o le marca tutte, se
    // il toggle è su "tutte spente") senza toccare l'appartenenza all'elenco.
    const selAll = $('#crm-sel-all');
    if (selAll) selAll.addEventListener('change', () => {
      CRM.items.forEach((it) => { if (selAll.checked) delete it.off; else it.off = true; });
      crmRenderModal();
    });
    const create = $('#crm-create');
    if (create) create.addEventListener('click', crmCreate);
    crmSyncCreate();
  }

  // Conteggio delle righe incluse: la CTA segue le checkbox, non il totale.
  function crmSyncCreate() {
    const items = CRM.items || [];
    const inc = items.filter((it) => !it.off).length;
    const btn = $('#crm-create');
    if (btn) {
      btn.disabled = inc === 0 || CRM.busy;
      btn.textContent = `Crea link (${inc})`;
      btn.title = inc === 0 ? 'Includi almeno un immobile con la checkbox' : `Crea il link per ${inc} immobili`;
    }
    const selAll = $('#crm-sel-all');
    if (selAll) {
      selAll.checked = inc > 0 && inc === items.length;
      selAll.indeterminate = inc > 0 && inc < items.length;
    }
    const errEl = $('#crm-err');
    if (errEl && inc === 0) errEl.textContent = 'Nessun immobile incluso: spunta almeno una riga.';
    else if (errEl && errEl.textContent === 'Nessun immobile incluso: spunta almeno una riga.') errEl.textContent = '';
  }

  async function crmCreate() {
    const btn = $('#crm-create');
    if (!btn || CRM.busy) return;
    const included = (CRM.items || []).filter((it) => !it.off);
    if (!included.length) { crmSyncCreate(); return; }
    // Idempotenza lato server: lo stesso clientRequestId non crea due richieste,
    // quindi un secondo tocco (o un doppio tap) non duplica nulla.
    CRM.busy = true;
    btn.disabled = true;
    btn.textContent = 'Creazione…';
    if (!CRM.clientRequestId) CRM.clientRequestId = `crm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const errEl = $('#crm-err');
    if (errEl) errEl.textContent = '';
    const res = await withButtonBusy(btn, () => crmFetch('/requests', {
      method: 'POST',
      body: JSON.stringify({
        title: $('#crm-title')?.value || '',
        recipient: $('#crm-recipient')?.value || '',
        items: included,
        clientRequestId: CRM.clientRequestId,
      }),
    }));
    CRM.busy = false;
    if (!res.ok || !res.body?.ok) {
      crmShowError(errEl, res);
      btn.disabled = false;
      btn.textContent = `Crea link (${included.length})`;
      return;
    }
    CRM.clientRequestId = null;
    // D42: nuova richiesta → l'elenco in Valutazioni è vecchio.
    crmLoaded = false;
    crmRenderResult(res.body);
  }

  function crmRenderResult(out) {
    const body = $('#crm-body');
    if (!body) return;
    if (!out.url) {
          // Il token in chiaro non è più recuperabile: o è già stato consegnato e
          // non consumato (basta riusare quel link), o serve un nuovo invito.
          body.innerHTML = out.invitePending
            ? `<p class="crm-ok">Richiesta già creata.</p>
               <p class="motiv">Il link di 24 ore è quello consegnato poco fa: non è ancora stato usato, quindi resta valido. Se l'hai perso, generane uno nuovo.</p>
               <button type="button" class="crm-ghost" id="crm-reissue">Genera nuovo link (24 ore)</button>
               <p class="motiv" id="crm-err" style="min-height:18px"></p>`
            : `<p class="motiv">La richiesta esiste ma il suo invito è già stato usato o è scaduto. Serve un nuovo link di 24 ore.</p>
               <button type="button" class="crm-primary" id="crm-reissue">Genera nuovo link (24 ore)</button>
               <p class="motiv" id="crm-err" style="min-height:18px"></p>`;
      bindBackendClick($('#crm-reissue'), () => crmAdminAction('reissue', out.id));
      return;
    }
    body.innerHTML = `
      <p class="crm-ok">Invito creato: ${out.count === 1 ? '1 immobile' : `${out.count} immobili`} · scade il ${esc(crmDate(out.expiresAt))}</p>
      <label class="crm-label" for="crm-msg">Messaggio da inviare</label>
      <textarea id="crm-msg" class="crm-msg" readonly rows="7">${esc(out.message || out.url)}</textarea>
      <div class="crm-actions">
        <a class="crm-primary" id="crm-wa" href="https://wa.me/?text=${encodeURIComponent(out.message || out.url)}" target="_blank" rel="noopener">Condividi su WhatsApp</a>
        <button type="button" class="crm-ghost" id="crm-copy">Copia messaggio</button>
      </div>
      <p class="motiv" id="crm-copy-ok" style="min-height:18px"></p>
      <p class="motiv">Il link è personale e si attiva una sola volta. Le valutazioni compaiono in <b>Valutazioni</b>.</p>`;
    $('#crm-wa')?.addEventListener('click', () => { /* apertura in nuova scheda: nessuna azione extra */ });
    $('#crm-copy')?.addEventListener('click', async () => {
      const txt = out.message || out.url;
      try {
        await navigator.clipboard.writeText(txt);
        $('#crm-copy-ok').textContent = 'Messaggio copiato.';
      } catch {
        const ta = $('#crm-msg');
        ta.removeAttribute('readonly'); ta.select();
        document.execCommand('copy');
        ta.setAttribute('readonly', 'readonly');
        $('#crm-copy-ok').textContent = 'Messaggio copiato.';
      }
    });
  }

  // Azioni amministrative (revoca, riemissione) dalla modale o dal dettaglio.
  async function crmAdminAction(kind, id) {
    const res = await crmFetch(`/requests/${encodeURIComponent(id)}/${kind}`, { method: 'POST', body: '{}' });
    if (!res.ok) {
      const errEl = $('#crm-err') || document.querySelector('#crm-detail [data-detail-err]');
      crmShowError(errEl, res, 'Operazione');
      return;
    }
    if (kind === 'reissue') { crmRenderResult(res.body); return; }
    crmModalClose();
    // D42: revoca/riemissione cambiano lo stato dei lotti: ricarica esplicita.
    crmLoaded = false;
    if (state.view === 'valutazioni') return renderValutazioni();
  }

  // ------------------------------------------------------- vista Valutazioni
  let crmList = null;
  // D42: render() è richiamato molte volte al boot (marks, pipeline, replay
  // offline) e ogni giro ricostruiva la vista: la GET partiva in parallelo e
  // l'ultima risposta sovrascriveva l'innerHTML, staccando i listener delle
  // righe (dettaglio e schede espanse sparivano). `crmLoaded` tiene il
  // risultato, `crmLoading` impedisce le richieste sovrapposte; il reset è
  // esplicito (↻ Aggiorna, nuovo invito, revoca) o automatico quando si esce
  // dalla vista.
  let crmLoaded = false;
  let crmLoading = false;
  let crmLoadPromise = null;

  function renderValutazioni() {
    $('#dashboard').classList.add('hidden');
    $('#table-wrap').classList.add('hidden');
    document.querySelector('.controls').classList.add('hidden');
    document.body.classList.remove('map-mode');
    destroySelMap();
    const mv = $('#mapview'); if (mv) mv.classList.add('hidden');
    const infoSec = $('#info-section'); if (infoSec) infoSec.classList.add('hidden');
    setViewTitle('valutazioni');
    let sec = $('#crm-section');
    if (!sec) {
      sec = document.createElement('section');
      sec.id = 'crm-section';
      document.querySelector('.main').appendChild(sec);
    }
    sec.classList.remove('hidden');
    if (crmLoaded) return;
    if (crmLoading) return crmLoadPromise;
    sec.innerHTML = '<div class="card"><h3>Valutazioni</h3><p class="motiv">Caricamento…</p></div>';
    return loadCrmList(sec);
  }

  async function loadCrmList(sec) {
    if (crmLoading) return crmLoadPromise;
    crmLoading = true;
    const run = (async () => {
      try {
        await crmLoadList(sec);
      } finally {
        crmLoading = false;
        crmLoadPromise = null;
      }
    })();
    crmLoadPromise = run;
    return run;
  }

  async function crmLoadList(sec) {
    const res = await crmFetch('/requests');
    if (!res.ok) {
      sec.innerHTML = `<div class="card"><h3>Valutazioni</h3>
        <p class="motiv" id="crm-list-err"></p>
        <button type="button" class="crm-ghost" id="crm-refresh">Aggiorna</button></div>`;
      crmShowError($('#crm-list-err'), res, 'Elenco');
      bindBackendClick($('#crm-refresh'), () => loadCrmList(sec));
      return;
    }
    crmList = res.body?.requests || [];
    crmLoaded = true;
    sec.innerHTML = `
      <div class="card">
        <div class="crm-head-inline">
          <h3 style="margin:0">Valutazioni inviate</h3>
          <button type="button" class="crm-ghost" id="crm-refresh">↻ Aggiorna</button>
        </div>
        <p class="motiv">Le risposte parziali sono visibili subito, anche prima della conclusione e dopo la scadenza.</p>
        ${crmList.length ? `<div class="crm-req-list">${crmList.map((r) => {
          const st = crmState(r);
          const done = r.itemCount - (r.total?.mancanti || 0);
          return `<div class="crm-req" data-req="${esc(r.id)}">
            <div class="crm-req-main">
              <div class="crm-row-t">${esc(r.title || 'Richiesta senza titolo')}</div>
              <div class="crm-row-m">${r.recipient ? ` per ${esc(r.recipient)} ·` : ''} ${esc(crmDate(r.createdAt))} · scade ${esc(crmDate(r.expiresAt))}</div>
            </div>
            <div class="crm-req-side">
              <span class="badge ${esc(st.cls)}">${esc(st.label)}</span>
              <span class="crm-progress">${done}/${r.itemCount}</span>
            </div>
      </div>`;
        }).join('')}</div>` : '<p class="motiv">Nessuna valutazione inviata: seleziona gli immobili in una vista e usa «Invia in valutazione».</p>'}
        <div id="crm-detail"></div>
      </div>`;
    bindBackendClick($('#crm-refresh'), () => { $('#crm-detail').innerHTML = ''; crmLoaded = false; return loadCrmList(sec); });
    sec.querySelectorAll('[data-req]').forEach((el) => bindBackendClick(el, () => openCrmDetail(el.dataset.req)));
  }

  async function openCrmDetail(id) {
    const box = $('#crm-detail');
    if (!box) return;
    box.innerHTML = '<p class="motiv" style="margin-top:14px">Caricamento…</p>';
    const res = await crmFetch(`/requests/${encodeURIComponent(id)}`);
    if (!res.ok) {
      box.innerHTML = `<p class="motiv" style="margin-top:14px">${esc(res.body?.error || `Errore HTTP ${res.status}.`)}</p>`;
      return;
    }
    const d = res.body;
    const req = d.request;
    const st = crmState({ closedAt: req.closed_at, revokedAt: req.revoked_at, expiresAt: req.expires_at, redeemedAt: d.redeemedAt });
    const by = (e) => d.items.filter((i) => i.esito === e);
    const manc = d.items.filter((i) => !i.esito);
    // D42: ogni immobile è una scheda espandibile. L'intestazione resta compatta
    // (titolo, meta, nota e categorie della valutazione); il click apre la scheda
    // COMPLETA dell'annuncio, la stessa delle altre viste (detailBody), così si
    // legge descrizione, foto, prezzo e pipeline senza saltare al portale.
    const riga = (it, tag) => {
      const cats = (it.tags || []).map((c) => `<span class="badge info" title="Motivo preimpostato scelto in valutazione">${esc(RM.categoriaLabel(c))}</span>`).join(' ');
      return `<div class="crm-item crm-item-exp" data-crm-item="${esc(it.id)}">
          <div class="crm-item-head" role="button" tabindex="0" aria-expanded="false" title="Apri/chiudi la scheda completa dell'annuncio">
            <span class="crm-exp" aria-hidden="true">▸</span>
            <div class="crm-item-main">
              <div class="crm-row-t">${esc(it.title)}</div>
              <div class="crm-row-m">${esc(it.zone || '')}${it.price ? ` · ${eur(it.price)}` : ''}${it.sqm ? ` · ${num(it.sqm)} m²` : ''}${it.rooms != null ? ` · ${num(it.rooms)} cam.` : ''}</div>
              ${it.note ? `<div class="crm-note">📝 ${esc(it.note)}</div>` : ''}
              ${cats ? `<div class="crm-tags">${cats}</div>` : ''}
            </div>
            <div class="crm-item-side">${tag}</div>
          </div>
          <div class="crm-item-body hidden"></div>
    </div>`;
    };
    box.innerHTML = `<div class="crm-detail-inner">
      <div class="crm-head-inline" style="margin-top:16px">
        <h3 style="margin:0">${esc(req.title || 'Richiesta')}</h3>
        <span class="badge ${esc(st.cls)}">${esc(st.label)}</span>
      </div>
      <p class="motiv">${req.recipient ? `Destinatario: <b>${esc(req.recipient)}</b> · ` : ''}Creata il ${esc(crmDate(req.created_at))} · scade ${esc(crmDate(req.expires_at))}${d.redeemedAt ? ` · attivata il ${esc(crmDate(d.redeemedAt))}` : ' · non ancora attivata'}</p>
      <div class="kpis" style="margin:12px 0">
        ${kpi(d.tally.accetta, 'Accettati')}
        ${kpi(d.tally.scarta, 'Scartati')}
        ${kpi(d.tally.mancanti, 'Da valutare')}
        ${kpi(d.tally.conNota, 'Con nota')}
      </div>
      ${by('accetta').length ? `<h4>Accettati</h4>${by('accetta').map((it) => riga(it, '<span class="crm-tag accetta">Accetta</span>')).join('')}` : ''}
            ${by('scarta').length ? `<h4>Scartati</h4>${by('scarta').map((it) => riga(it, '<span class="crm-tag scarta">Scarta</span>')).join('')}` : ''}
            ${manc.length ? `<h4>Da valutare</h4>${manc.map((it) => riga(it, '<span class="crm-tag manca">—</span>')).join('')}` : ''}
      <div class="crm-actions" style="margin-top:14px">
        <button type="button" class="crm-ghost" id="crm-d-reissue">Genera nuovo link (24 ore)</button>
        <button type="button" class="crm-ghost" id="crm-d-revoke">Revoca accesso</button>
      </div>
      <p class="motiv" data-detail-err style="min-height:18px"></p>
    </div>`;
    bindBackendClick($('#crm-d-reissue'), () => crmAdminAction('reissue', id));
    bindBackendClick($('#crm-d-revoke'), () => {
      if (!window.confirm('Revocare l\'accesso del supporter? Le risposte già salvate restano.')) return;
      return crmAdminAction('revoke', id);
    });
    bindCrmItemExpand(box, d.items);
  }

  // D42: espansione delle schede immobile nella vista Valutazioni. Il corpo è
  // detailBody dell'annuncio (come riga espansa e pannello mappa): nessuna
  // duplicazione di markup. L'annuncio si cerca per portale:id nei dati caricati
  // (una fonte può non sposare l'id principale: si prova anche per URL).
  const crmAdFor = (it) => {
    const id = String(it.adId ?? '');
    const pool = allProfileAds();
    const perId = pool.find((a) => String(a.id) === id && (!it.portal || !a.portale || a.portale === it.portal))
      || pool.find((a) => String(a.id) === id)
      || pool.find((a) => (a.fonti || []).some((f) => String(f.id) === id));
    if (perId) return perId;
    const u = SC.urlConfrontabile(it.url);
    if (!u) return null;
    return pool.find((a) => [a.url, a.urlOrigine, ...(a.fonti || []).map((f) => f.url)]
      .some((x) => x && SC.urlConfrontabile(x) === u)) || null;
  };
  function bindCrmItemExpand(root, items) {
    const byId = new Map((items || []).map((it) => [String(it.id), it]));
    root.querySelectorAll('[data-crm-item]').forEach((card) => {
      const head = card.querySelector('.crm-item-head');
      const body = card.querySelector('.crm-item-body');
      if (!head || !body) return;
      const it = byId.get(card.dataset.crmItem);
      const toggle = () => {
        const open = body.classList.contains('hidden');
        if (open && !body.dataset.renderizzato) {
          const a = it ? crmAdFor(it) : null;
          body.innerHTML = a
            ? detailBody(a)
            : `<div class="crm-exp-missing">Annuncio non più presente nei dati caricati (fonte sparita o id cambiato).
                Apri la scheda originale sul portale per i dettagli completi.</div>`;
          if (a) bindDetailActions(body, a);
          body.dataset.renderizzato = '1';
        }
        body.classList.toggle('hidden', !open);
        head.setAttribute('aria-expanded', String(open));
        card.classList.toggle('expanded', open);
        const caret = head.querySelector('.crm-exp');
        if (caret) caret.textContent = open ? '▾' : '▸';
      };
      head.addEventListener('click', (ev) => {
        // Il titolo è un link quando presente: non deve aprire/chiudere la scheda.
        if (ev.target.closest('a')) return;
        ev.stopPropagation();
        toggle();
      });
      head.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); }
      });
    });
  }

  // Aggancio UI: pulsante, chiusura modale, Escape.
  const btnCrm = $('#btn-crm');
  if (btnCrm) btnCrm.addEventListener('click', openCrmModal);
  const crmCloseBtn = $('#crm-close');
  if (crmCloseBtn) crmCloseBtn.addEventListener('click', crmModalClose);
  const crmModalEl = $('#crm-modal');
  if (crmModalEl) crmModalEl.addEventListener('click', (ev) => { if (ev.target === crmModalEl) crmModalClose(); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') crmModalClose(); });

  // ------------------------------------------------------------- Admin (D38/D39)
  // Vista custom: cruscotto run, backup/download D1, stato del sync prod→dev e
  // impostazioni globali. Tutte le API stanno dietro il gate password (cookie
  // same-origin); offline o su server solo statico ogni blocco degrada con un
  // messaggio inline, senza eccezioni che rompono render().
  const ADM = { cruscotto: null, syncJobs: null, settings: null, defaults: null, syncTimer: null, settingsBusy: false, accesso: null };

  const admFetch = (qsOrOpts, opts = {}) => {
    if (location.protocol === 'file:') return Promise.resolve({ status: 0, ok: false, body: null, netError: true });
    const isPost = typeof qsOrOpts === 'object';
    return apiFetch('/api/admin' + (isPost ? '' : qsOrOpts), {
      ...(isPost ? { method: 'POST', body: JSON.stringify(qsOrOpts), ...opts } : opts),
    }, isPost && qsOrOpts.op === 'snapshot' ? 120000 : API_TIMEOUT_MS).then((res) => ({ ...res, netError: res.status === 0 }));
  };

  function admErrText(res) {
    if (res.netError || res.status === 404 || res.status === 405) return 'Admin non disponibile offline (o server solo statico: usa il worker, npm run dev).';
    if (res.status === 401) return 'Ricarica la pagina e inserisci la password.';
    if (res.status === 403) {
      return res.body?.error || `Accesso admin non consentito per «${res.operatore || 'operatore sconosciuto'}»: ricarica la pagina e scegli l\'operatore abilitato al login.`;
    }
    return res.body?.error || `Errore HTTP ${res.status}.`;
  }

  // Contenitore creato in JS: index.html non si tocca. Sta dopo #crm-section
  // (se la vista Valutazioni l'ha già creato), altrimenti prima di #table-wrap.
  function ensureAdminSection() {
    let sec = $('#admin-section');
    if (!sec) {
      sec = document.createElement('section');
      sec.id = 'admin-section';
      sec.className = 'hidden';
      const crm = $('#crm-section');
      const wrap = $('#table-wrap');
      if (crm && crm.parentNode) crm.insertAdjacentElement('afterend', sec);
      else if (wrap && wrap.parentNode) wrap.parentNode.insertBefore(sec, wrap);
      else document.querySelector('.main').appendChild(sec);
    }
    return sec;
  }

  // ------------------------------------------------------- profili: maschera
  // Vista `profInfo` (D65): parametri di selezione e raccolta del profilo
  // dell'area, con Salva (POST /api/profiles, gate admin), i comandi locali da
  // copiare («Ricalcola ora» / «Avvia download») e l'esito dell'ultimo run.
  // Il sito non avvia processi: il comando si esegue sulla macchina locale.
  const PROF_LIMITS = {
    minPrice: { min: 0, max: 5000000 },
    maxPrice: { min: 1000, max: 5000000 },
    minAreaSqm: { min: 5, max: 2000 },
    maxKm: { min: 0.5, max: 60 },
    minPoi: { min: 0, max: 200 },
    rooms: { min: 0, max: 10 },
    minLocali: { min: 1, max: 10 },
    minSuperficie: { min: 5, max: 2000 },
    prezzoTarget: { min: 1000, max: 5000000 },
    mqMin: { min: 5, max: 2000 },
    quotaMin: { min: 0, max: 2000 },
    climaDeltaMin: { min: 0, max: 20 },
    // ABITAZIONE (famiglia vendita dedicata): stessi intervalli di core/profiles.mjs
    minBagni: { min: 0, max: 10 },
    stazioneMaxM: { min: 50, max: 5000 },
    busMaxM: { min: 50, max: 5000 },
    giardinoMinMq: { min: 5, max: 5000 },
    corteMinMq: { min: 5, max: 5000 },
  };
  // Comuni del fronte Colli (slug canonici di core/colli-config.mjs): il
  // browser non importa i moduli Node, quindi l'elenco è replicato qui nella
  // stessa forma (slug + nome) usata dalla maschera. I test verificano che
  // coincida con core/profiles-defaults.mjs.
  const PROF_COMUNI = [
    ['sasso-marconi', 'Sasso Marconi'], ['zola-predosa', 'Zola Predosa'],
    ['casalecchio-di-reno', 'Casalecchio di Reno'], ['monte-san-pietro', 'Monte San Pietro'],
    ['valsamoggia', 'Valsamoggia'], ['pianoro', 'Pianoro'], ['monzuno', 'Monzuno'],
    ['marzabotto', 'Marzabotto'], ['ozzano-dell-emilia', "Ozzano dell'Emilia"],
    ['monterenzio', 'Monterenzio'], ['loiano', 'Loiano'], ['monghidoro', 'Monghidoro'],
    ['san-benedetto-val-di-sambro', 'San Benedetto Val di Sambro'],
    ['castiglione-dei-pepoli', 'Castiglione dei Pepoli'], ['vergato', 'Vergato'],
    ['castel-di-casio', 'Castel di Casio'],
    ['castelnuovo-rangone', 'Castelnuovo Rangone'], ['castelvetro-di-modena', 'Castelvetro di Modena'],
    ['spilamberto', 'Spilamberto'], ['vignola', 'Vignola'],
    ['marano-sul-panaro', 'Marano sul Panaro'], ['guiglia', 'Guiglia'], ['zocca', 'Zocca'],
    ['montese', 'Montese'], ['serramazzoni', 'Serramazzoni'],
    ['pavullo-nel-frignano', 'Pavullo nel Frignano'], ['lama-mocogno', 'Lama Mocogno'],
    ['polinago', 'Polinago'],
  ];

  // Campi di business condivisi tra area profilo e Admin.
  function profFieldsHtml(kind, p) {
    const col = (p.collect && typeof p.collect === 'object') ? p.collect : {};
    const field = (name, label, value, { min, max, step = 1, unit = '', hint = '' } = {}) =>
      `<label class="prof-field"><span class="prof-label">${esc(label)}</span>`
      + `<input type="number" data-prof="${esc(name)}" value="${value == null ? '' : esc(value)}"${min != null ? ` min="${min}"` : ''}${max != null ? ` max="${max}"` : ''} step="${step}"${hint ? ` title="${esc(hint)}"` : ''}>`
      + (unit ? `<span class="prof-unit">${esc(unit)}</span>` : '') + '</label>';
    const L = PROF_LIMITS;
    const collectFields = `<input type="hidden" data-prof="collect.maxPrice" value="${esc(col.maxPrice ?? '')}"><input type="hidden" data-prof="collect.minAreaSqm" value="${esc(col.minAreaSqm ?? '')}">`;
    const conditions = [['default', kind === 'colli' ? 'Almeno discreto (esclude ruderi)' : 'Adatto alla ristrutturazione (flip)'], ['any', 'Qualsiasi condizione'], ...['Da ristrutturare', 'Buono / Abitabile', 'Ottimo / Ristrutturato', 'Nuovo / In costruzione'].map(s => [s, s])];
    const priceFields = field('prezzoMin', 'Prezzo minimo', p.prezzoMin ?? 0, { ...L.minPrice, unit: '€' })
      + (kind === 'colli'
        ? field('prezzoMax', 'Prezzo massimo', p.prezzoMax, { ...L.maxPrice, unit: '€' })
        : field('maxPrezzo', 'Prezzo massimo', p.maxPrezzo, { ...L.maxPrice, unit: '€' }));
    const commonFields = field('camereEsatte', 'Camere da letto esatte (vuoto = usa minimo/massimo)', p.camereEsatte, { ...L.rooms })
      + `<label class="prof-field"><span class="prof-label">Condizione immobile</span><select data-prof="condizione">${conditions.map(([v, label]) => `<option value="${esc(v)}"${(p.condizione || 'default') === v ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select></label>`;
    const checkbox = (name, label) => `<label class="prof-comune"><input type="checkbox" data-prof="${name}"${p[name] !== false ? ' checked' : ''}> ${esc(label)}</label>`;
    const isAbit = kind === 'vendita' && p.family === 'abitazione';
    const comuniList = kind === 'colli' ? PROF_COMUNI
      : isAbit ? [['pianoro', 'Pianoro']]
      : [['bologna','Bologna'], ['pianoro','Pianoro'], ['san lazzaro di savena','San Lazzaro di Savena']];
    const sel = new Set(Array.isArray(p.comuni) ? p.comuni : comuniList.map(([slug]) => slug));
    const comuniFields = `<fieldset class="prof-comuni"><legend>Comuni ammessi</legend>`
      + comuniList.map(([slug, name]) => `<label class="prof-comune"><input type="checkbox" data-prof-comune="${esc(slug)}"${sel.has(slug) ? ' checked' : ''}> ${esc(name)}</label>`).join('')
      + '</fieldset>';
    const fam = isAbit ? 'abitazione' : (['big', 'sma', 'mic'].includes(p.family) ? p.family : 'big');
    const familyField = `<input type="hidden" data-prof="family" value="${esc(fam)}">`;
    if (isAbit) {
      // Profilo built-in ABITAZIONE: solo Pianoro, requisiti e distanze proprie.
      return priceFields
        + commonFields
        + field('minCamere', 'Camere minime', p.minCamere ?? 3, { ...L.rooms })
        + field('maxCamere', 'Camere massime (vuoto = nessun limite)', p.maxCamere, { ...L.rooms })
        + field('minBagni', 'Bagni minimi', p.minBagni ?? 2, { ...L.minBagni })
        + field('minLocali', 'Locali minimi', p.minLocali ?? 3, { ...L.minLocali })
        + field('minSuperficie', 'Superficie minima', p.minSuperficie ?? 80, { ...L.minSuperficie, unit: 'm²' })
        + `<fieldset class="prof-comuni"><legend>Esclusioni</legend>${checkbox('escludiSeminterrati','Seminterrati')}${checkbox('escludiPianiAltiSenzaAscensore','Piani alti senza ascensore')}${checkbox('escludiLocati','Immobili locati')}${checkbox('escludiAste','Aste')}${checkbox('escludiNudaProprieta','Nuda proprietà')}${checkbox('escludiQuoteParziali','Quote parziali')}</fieldset>`
        + `<fieldset class="prof-comuni"><legend>Requisiti ABITAZIONE</legend>`
        + checkbox('pianoUnico', 'Tutta su un piano')
        + checkbox('camereFinestrate', 'Camere finestrate')
        + checkbox('bagniFinestrati', 'Bagni finestrati')
        + checkbox('garageRichiesto', 'Garage richiesto')
        + checkbox('cantinaRichiesta', 'Cantina richiesta')
        + checkbox('soggiornoCucinaSeparati', 'Soggiorno e cucina separati')
        + checkbox('terrazzoPanoramicoOpzionale', 'Terrazzo panoramico (opzionale)')
        + field('stazioneMaxM', 'Distanza max stazione treni (m)', p.stazioneMaxM ?? 500, { ...L.stazioneMaxM, unit: 'm' })
        + field('busMaxM', 'Distanza max fermata bus (m)', p.busMaxM ?? 500, { ...L.busMaxM, unit: 'm' })
        + field('giardinoMinMq', 'Giardino privato min (mq)', p.giardinoMinMq ?? 200, { ...L.giardinoMinMq, unit: 'm²' })
        + field('corteMinMq', 'Corte camper/auto min (mq)', p.corteMinMq ?? 200, { ...L.corteMinMq, unit: 'm²' })
        + '</fieldset>'
        + comuniFields + collectFields + familyField;
    }
    if (kind !== 'colli') {
      return priceFields
        + commonFields
        + field('minCamere', 'Camere minime', p.minCamere ?? 0, { ...L.rooms })
        + field('maxCamere', 'Camere massime (vuoto = nessun limite)', p.maxCamere, { ...L.rooms })
        + field('minLocali', 'Locali minimi', p.minLocali ?? 1, { ...L.minLocali })
        + field('minSuperficie', 'Superficie minima', p.minSuperficie, { ...L.minSuperficie, unit: 'm²' })
        + field('maxKm', 'Distanza massima dal centro', p.maxKm ?? 3, { ...L.maxKm, step: 0.5, unit: 'km' })
        + field('minPoi', 'Punteggio minimo dei servizi di zona', p.minPoi ?? 25, { ...L.minPoi })
        + `<label class="prof-field prof-field-chk"><span class="prof-label">Bilocali convertibili</span>`
        + `<input type="checkbox" data-prof="bilocaliRule"${p.bilocaliRule ? ' checked' : ''}> <span class="prof-unit">ammessi se convertibili</span></label>`
        + `<fieldset class="prof-comuni"><legend>Esclusioni</legend>${checkbox('escludiSeminterrati','Seminterrati')}${checkbox('escludiPianiAltiSenzaAscensore','Piani alti senza ascensore')}${checkbox('escludiLocati','Immobili locati')}${checkbox('escludiAste','Aste')}${checkbox('escludiNudaProprieta','Nuda proprietà')}${checkbox('escludiQuoteParziali','Quote parziali')}</fieldset>`
        + comuniFields + collectFields + familyField;
    }
    return priceFields
      + commonFields
      + field('minCamere', 'Camere minime (se non esatte)', p.minCamere ?? 2, { ...L.rooms })
      + field('minBagni', 'Bagni minimi', p.minBagni ?? 1, { ...L.rooms })
      + field('prezzoTarget', 'Prezzo target', p.prezzoTarget, { ...L.prezzoTarget, unit: '€' })
      + field('mqMin', 'Superficie minima', p.mqMin, { ...L.mqMin, unit: 'm²' })
      + field('minPoi', 'Punteggio servizi di zona (bonus)', p.minPoi ?? 15, { ...L.minPoi })
      + field('quotaMin', 'Quota minima', p.quotaMin ?? 600, { ...L.quotaMin, unit: 'm s.l.m.' })
      + field('climaDeltaMin', 'Gradi in meno rispetto a Savena (luglio)', p.climaDeltaMin ?? 5, { ...L.climaDeltaMin, step: 0.5, unit: '°C' })
      + collectFields
      + `<fieldset class="prof-comuni"><legend>Requisiti dell'immobile</legend>${checkbox('cucinaRichiesta','Cucina')}${checkbox('ingressoIndipendente','Ingresso indipendente')}${checkbox('ortoRichiesto','Orto o terreno')}${checkbox('camperRichiesto','Spazio camper (almeno 6,7 m)')}</fieldset>`
      + comuniFields;
  }

  function ensureProfSection() {
    let sec = $('#prof-section');
    if (!sec) {
      sec = document.createElement('section');
      sec.id = 'prof-section';
      sec.className = 'hidden';
      const wrap = $('#table-wrap');
      if (wrap && wrap.parentNode) wrap.parentNode.insertBefore(sec, wrap);
      else document.querySelector('.main').appendChild(sec);
    }
    return sec;
  }

  const profFmtDate = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isFinite(d.getTime())
      ? d.toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : String(iso);
  };
  const profRunStatusLabel = (st) => ({
    ok: '✔ completato', blocked: '⛔ bloccato/cooldown', busy: '🔒 lock occupato',
    error: '✖ errore', purged: '🗑 eliminato (purge)',
  }[st] || st || '—');

  async function profCopyCmd(cmd, btn) {
    const done = (ok) => {
      if (!btn) return;
      const prev = btn.dataset.label || btn.textContent;
      btn.dataset.label = prev;
      btn.textContent = ok ? '✔ Copiato' : '⚠ Copia a mano';
      setTimeout(() => { if (btn.textContent === '✔ Copiato' || btn.textContent === '⚠ Copia a mano') btn.textContent = prev; }, 2000);
    };
    try {
      await navigator.clipboard.writeText(cmd);
      done(true);
    } catch {
      const code = btn.closest('.prof-cmd')?.querySelector('code');
      if (code && window.getSelection) {
        const range = document.createRange();
        range.selectNodeContents(code);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
      done(false);
    }
  }

  // Numeri dalla maschera: vuoto → null (campi opzionali come maxCamere).
  const profNumVal = (el) => {
    if (!el) return null;
    const raw = String(el.value ?? '').trim();
    if (raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : NaN;
  };

  function renderProfInfo() {
    const sec = ensureProfSection();
    const id = state.profile;
    const pub = profItem(id);
    if (!id || !pub) {
      sec.innerHTML = '<div class="card adm-card"><h3>Profilo non disponibile</h3><p class="motiv">Il profilo richiesto non è pubblicato nel payload: scegli un\'area dalla sidebar.</p></div>';
      return;
    }
    $('#dashboard').classList.add('hidden');
    $('#table-wrap').classList.add('hidden');
    document.querySelector('.controls').classList.add('hidden');
    document.body.classList.remove('map-mode');
    destroySelMap();
    const mv = $('#mapview'); if (mv) mv.classList.add('hidden');
    const infoSec = $('#info-section'); if (infoSec) infoSec.classList.add('hidden');
    const crmSec = $('#crm-section'); if (crmSec) crmSec.classList.add('hidden');
    setViewTitle('profInfo');
    $('#count').textContent = '';
    const chHelp = $('#count-help'); if (chHelp) chHelp.classList.add('hidden');
    sec.classList.remove('hidden');
    // Un reload di render() (sync registri, azioni) non deve perdere i valori
    // digitati nella maschera: si ricostruisce solo se cambia il profilo o se
    // il dataset è stato azzerato uscendo dalla vista.
    const readyKey = `${id}:${pub.paramsHash}`;
    if (sec.dataset.profReady === readyKey) return;
    sec.dataset.profReady = readyKey;
    const p = profParams(id) || pub.params || {};
    const kind = pub.kind;
    const colli = kind === 'colli';
    const fields = profFieldsHtml(kind, p);
    const cmdRecalc = `npm run profile:recalc -- --id ${id}`;
    const cmdRun = `npm run profile -- --id ${id}`;
    const cmdPurge = `npm run profile:purge -- --id ${id}`;
    const run = (D.profileRuns && D.profileRuns[id]) || null;
    const pending = profPending(id);
    const runHtml = run
      ? `<p class="prof-run"><b>Ultimo run</b>: ${esc(run.mode === 'recalc' ? 'ricalcolo' : 'download')} · ${esc(profRunStatusLabel(run.status))}`
        + ` · ${esc(profFmtDate(run.finishedAt || run.startedAt))}`
        + (run.durataSec != null ? ` · ${esc(run.durataSec)} s` : '')
        + (run.annunci != null ? ` · ${esc(run.annunci)} annunci` : '')
        + (run.nuovi != null ? ` · ${esc(run.nuovi)} nuovi` : '')
        + (run.falliti != null ? ` · ${esc(run.falliti)} falliti` : '')
        + (run.bloccati != null ? ` · ${esc(run.bloccati)} bloccati` : '')
        + (run.fileRimossi != null ? ` · ${esc(run.fileRimossi)} file rimossi` : '')
        + (run.mediaRimossi != null ? ` · ${esc(run.mediaRimossi)} media rimossi` : '')
        + (run.log ? `<br><span class="motiv">Log: <code>${esc(run.log)}</code></span>` : '')
        + '</p>'
      : '<p class="prof-run motiv">Nessun run registrato per questo profilo: il primo «Ricalcola ora» o «Avvia download» da locale lo registra qui.</p>';
    const pubInfo = pub.published === false
      ? '<p class="motiv">Risultati non ancora pubblicati per questo profilo. Avvia il download o il ricalcolo.</p>'
      : '';
    sec.innerHTML = `
      <div class="card adm-card prof-card">
        <div class="crm-head-inline">
          <h3 style="margin:0">${esc(pub.name)} <span class="soon">${colli ? 'colli' : 'vendita · ' + esc(p.family || pub.family || '')}</span></h3>
          <button type="button" class="crm-ghost" id="prof-reload">↻ Ricarica parametri</button>
        </div>
        <p class="motiv">Parametri del profilo <code>${esc(id)}</code>: la <b>selezione</b> decide esito e motivo degli annunci, la <b>raccolta</b> allarga la ricerca del portale (non può essere più stretta della selezione). Le modifiche valgono al ricalcolo o al run successivo.</p>
        ${pending ? '<p class="badge giallo prof-badge">parametri modificati — da applicare</p>' : ''}
        ${pubInfo}
        <form id="prof-form" class="prof-form" autocomplete="off" onsubmit="return false">
          <div class="prof-form-grid">${fields}</div>
          <div class="crm-actions">
            <button type="button" class="crm-primary" id="prof-save">💾 Salva parametri</button>
            <span class="motiv" id="prof-msg"></span>
          </div>
        </form>
        <p class="motiv">${pending ? 'Dopo il salvataggio i parametri pubblicati (in build) sono ancora i precedenti: serve un ricalcolo locale.' : 'I parametri salvati coincidono con quelli pubblicati in build.'}</p>
      </div>
      <div class="card adm-card prof-card">
        <h3>⚡ Ricalcola e avvia</h3>
        <p class="motiv">Il sito non avvia processi sulla macchina locale: copia il comando e incollalo nel terminale in <code>${esc(D.source || 'C:\\dev\\resget')}</code>. L'esito del run compare qui e nel log.</p>
        <p class="adm-cmd prof-cmd"><code>${esc(cmdRecalc)}</code>
          <button type="button" class="crm-ghost prof-copy" data-copy="${esc(cmdRecalc)}">📋 Copia</button>
          <button type="button" class="crm-ghost prof-copy crm-primary" data-copy="${esc(cmdRecalc)}" data-act="recalc">🔄 Ricalcola ora</button></p>
        <p class="adm-cmd prof-cmd"><code>${esc(cmdRun)}</code>
          <button type="button" class="crm-ghost prof-copy" data-copy="${esc(cmdRun)}">📋 Copia</button>
          <button type="button" class="crm-ghost prof-copy crm-primary" data-copy="${esc(cmdRun)}" data-act="run">▶ Avvia download</button></p>
        <p class="adm-cmd prof-cmd prof-cmd-danger"><code>${esc(cmdPurge)}</code>
          <button type="button" class="crm-ghost prof-copy" data-copy="${esc(cmdPurge)}">📋 Copia</button></p>
        <p class="motiv">«Ricalcola ora» ripubblica il solo profilo (build + validazione, nessuna raccolta). «Avvia download» raccoglie col browser headed minimizzato e applica i filtri di raccolta del profilo. Il purge rimuove file e media del profilo eliminato.</p>
        ${runHtml}
      </div>`;
    bindProfForm();
  }

  function bindProfForm() {
    const sec = ensureProfSection();
    const id = state.profile;
    const pub = profItem(id);
    if (!pub) return;
    sec.querySelector('#prof-reload')?.addEventListener('click', async (ev) => {
      ev.preventDefault();
      PROFS.loaded = false; PROFS.list = null;
      await loadProfs();
      sec.dataset.profReady = '';
      render();
    });
    // Ricarica dei parametri salvati all'ingresso nella vista (una volta per
    // vista, fail-open): il payload porta i parametri pubblicati, l'API quelli
    // appena salvati (badge «da applicare» e form aggiornato).
    if (!PROFS.loaded && !PROFS.busy) {
      loadProfs().then((list) => {
        if (!list.length || state.view !== 'profInfo' || state.profile !== id) return;
        const cur = profSaved(id);
        if (!cur || cur.paramsHash === pub.paramsHash) return;
        sec.dataset.profReady = '';
        render();
      });
    }
    sec.querySelectorAll('.prof-copy').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        profCopyCmd(btn.dataset.copy || '', btn);
      });
    });
    const saveBtn = sec.querySelector('#prof-save');
    if (saveBtn) saveBtn.addEventListener('click', () => withButtonBusy(saveBtn, () => profSaveParams(saveBtn)).catch(() => openAdsToast('Salvataggio non riuscito. Riprova.', 8000)));
  }

  // Legge la maschera e valida lato client (stessi intervalli/regole di
  // core/profiles.mjs; il server resta l'arbitro con messaggi propri).
  function profFormValues(kind) {
    const sec = ensureProfSection();
    return profFormValuesIn(sec, kind);
  }

  // Lettura e validazione dei campi dentro `root` (sezione area profilo o
  // #admin-section): `pubFamily` è il family di riserva quando il campo
  // `family` manca (maschera storica).
  function profFormValuesIn(root, kind, pubFamily = 'big') {
    const errors = [];
    const val = (name) => root.querySelector(`[data-prof="${name}"]`);
    const int = (name, label, { min, max }, optional = false) => {
      const v = profNumVal(val(name));
      if (v === null) {
        if (optional) return null;
        errors.push(`${label}: obbligatorio`);
        return null;
      }
      if (!Number.isFinite(v)) { errors.push(`${label}: numero non valido`); return null; }
      if (min != null && (v < min || v > max)) { errors.push(`${label}: fuori intervallo (${min}–${max})`); return null; }
      return v;
    };
    const L = PROF_LIMITS;
    const common = {
      prezzoMin: int('prezzoMin', 'Prezzo minimo', L.minPrice),
      camereEsatte: int('camereEsatte', 'Camere esatte', L.rooms, true),
      condizione: val('condizione')?.value || 'default',
      comuni: [...root.querySelectorAll('[data-prof-comune]')].filter(c => c.checked).map(c => c.dataset.profComune),
    };
    let params;
    if (kind !== 'colli') {
      const famVal = val('family')?.value || pubFamily;
      if (famVal === 'abitazione') {
        // Profilo ABITAZIONE: contratto params dedicato (niente maxKm/minPoi/bilocaliRule).
        params = {
          ...common,
          family: 'abitazione',
          escludiSeminterrati: Boolean(val('escludiSeminterrati')?.checked),
          escludiPianiAltiSenzaAscensore: Boolean(val('escludiPianiAltiSenzaAscensore')?.checked),
          escludiLocati: Boolean(val('escludiLocati')?.checked),
          escludiAste: Boolean(val('escludiAste')?.checked),
          escludiNudaProprieta: Boolean(val('escludiNudaProprieta')?.checked),
          escludiQuoteParziali: Boolean(val('escludiQuoteParziali')?.checked),
          maxPrezzo: int('maxPrezzo', 'maxPrezzo', L.maxPrice),
          minCamere: int('minCamere', 'minCamere', L.rooms),
          maxCamere: int('maxCamere', 'maxCamere', L.rooms, true),
          minBagni: int('minBagni', 'minBagni', L.minBagni),
          minLocali: int('minLocali', 'minLocali', L.minLocali),
          minSuperficie: int('minSuperficie', 'minSuperficie', L.minSuperficie),
          stazioneMaxM: int('stazioneMaxM', 'stazioneMaxM', L.stazioneMaxM),
          busMaxM: int('busMaxM', 'busMaxM', L.busMaxM),
          giardinoMinMq: int('giardinoMinMq', 'giardinoMinMq', L.giardinoMinMq),
          corteMinMq: int('corteMinMq', 'corteMinMq', L.corteMinMq),
          pianoUnico: Boolean(val('pianoUnico')?.checked),
          camereFinestrate: Boolean(val('camereFinestrate')?.checked),
          bagniFinestrati: Boolean(val('bagniFinestrati')?.checked),
          garageRichiesto: Boolean(val('garageRichiesto')?.checked),
          cantinaRichiesta: Boolean(val('cantinaRichiesta')?.checked),
          soggiornoCucinaSeparati: Boolean(val('soggiornoCucinaSeparati')?.checked),
          terrazzoPanoramicoOpzionale: Boolean(val('terrazzoPanoramicoOpzionale')?.checked),
          collect: {
            maxPrice: Math.max(profNumVal(val('collect.maxPrice')) || 0, profNumVal(val('maxPrezzo')) || 0),
            minAreaSqm: Math.min(profNumVal(val('collect.minAreaSqm')) || 20, profNumVal(val('minSuperficie')) || 20),
          },
        };
      } else {
        params = {
          ...common,
          family: famVal,
          escludiSeminterrati: Boolean(val('escludiSeminterrati')?.checked),
          escludiPianiAltiSenzaAscensore: Boolean(val('escludiPianiAltiSenzaAscensore')?.checked),
          escludiLocati: Boolean(val('escludiLocati')?.checked),
          escludiAste: Boolean(val('escludiAste')?.checked),
          escludiNudaProprieta: Boolean(val('escludiNudaProprieta')?.checked),
          escludiQuoteParziali: Boolean(val('escludiQuoteParziali')?.checked),
          maxPrezzo: int('maxPrezzo', 'maxPrezzo', L.maxPrice),
          minCamere: int('minCamere', 'minCamere', L.rooms),
          maxCamere: int('maxCamere', 'maxCamere', L.rooms, true),
          minLocali: int('minLocali', 'minLocali', L.minLocali),
          minSuperficie: int('minSuperficie', 'minSuperficie', L.minSuperficie),
          bilocaliRule: Boolean(val('bilocaliRule')?.checked),
          maxKm: int('maxKm', 'maxKm', L.maxKm),
          minPoi: int('minPoi', 'minPoi', L.minPoi),
          collect: {
            maxPrice: Math.max(profNumVal(val('collect.maxPrice')) || 0, profNumVal(val('maxPrezzo')) || 0),
            minAreaSqm: Math.min(profNumVal(val('collect.minAreaSqm')) || 20, profNumVal(val('minSuperficie')) || 20),
          },
        };
      }
      if (params.maxCamere != null && params.minCamere != null && params.maxCamere < params.minCamere) errors.push('maxCamere < minCamere');
      if (!errors.length && params.collect.maxPrice != null && params.maxPrezzo != null && params.collect.maxPrice < params.maxPrezzo) {
        errors.push(`collect.maxPrice (${params.collect.maxPrice}) < maxPrezzo (${params.maxPrezzo}): la raccolta non può essere più stretta della selezione`);
      }
      if (!errors.length && params.collect.minAreaSqm != null && params.minSuperficie != null && params.collect.minAreaSqm > params.minSuperficie) {
        errors.push(`collect.minAreaSqm (${params.collect.minAreaSqm}) > minSuperficie (${params.minSuperficie}): la raccolta non può essere più stretta della selezione`);
      }
    } else {
      params = {
        ...common,
        minCamere: int('minCamere', 'Camere minime', L.rooms),
        minBagni: int('minBagni', 'Bagni minimi', L.rooms),
        cucinaRichiesta: Boolean(val('cucinaRichiesta')?.checked),
        ingressoIndipendente: Boolean(val('ingressoIndipendente')?.checked),
        ortoRichiesto: Boolean(val('ortoRichiesto')?.checked),
        camperRichiesto: Boolean(val('camperRichiesto')?.checked),
        prezzoMax: int('prezzoMax', 'prezzoMax', L.maxPrice),
        prezzoTarget: int('prezzoTarget', 'prezzoTarget', L.prezzoTarget),
        mqMin: int('mqMin', 'mqMin', L.mqMin),
        minPoi: int('minPoi', 'minPoi', L.minPoi),
        quotaMin: int('quotaMin', 'quotaMin', L.quotaMin),
        climaDeltaMin: int('climaDeltaMin', 'climaDeltaMin', L.climaDeltaMin),
        collect: {
          maxPrice: Math.max(profNumVal(val('collect.maxPrice')) || 0, profNumVal(val('prezzoMax')) || 0),
          minAreaSqm: Math.min(profNumVal(val('collect.minAreaSqm')) || 40, profNumVal(val('mqMin')) || 40),
        },
      };
      if (!params.comuni.length) errors.push('comuni: almeno un comune');
      if (!errors.length && params.collect.maxPrice != null && params.prezzoMax != null && params.collect.maxPrice < params.prezzoMax) {
        errors.push(`collect.maxPrice (${params.collect.maxPrice}) < prezzoMax (${params.prezzoMax}): la raccolta non può essere più stretta della selezione`);
      }
      if (!errors.length && params.collect.minAreaSqm != null && params.mqMin != null && params.collect.minAreaSqm > params.mqMin) {
        errors.push(`collect.minAreaSqm (${params.collect.minAreaSqm}) > mqMin (${params.mqMin}): la raccolta non può essere più stretta della selezione`);
      }
    }
    if (!params.comuni.length && kind !== 'colli') errors.push('Selezionare almeno un comune');
    if (params.prezzoMin > (params.maxPrezzo ?? params.prezzoMax)) errors.push('Prezzo minimo superiore al massimo');
    return { ok: errors.length === 0, errors, params };
  }
  const pubFamily = () => profItem(state.profile)?.params?.family || profItem(state.profile)?.family || 'big';

  async function profSaveParams(btn) {
    const sec = ensureProfSection();
    const msg = sec.querySelector('#prof-msg');
    const id = state.profile;
    const pub = profItem(id);
    if (!id || !pub) return;
    const v = profFormValuesIn(sec, pub.kind, pubFamily());
    if (!v.ok) {
      if (msg) msg.textContent = '⚠ ' + v.errors.join(' · ');
      return;
    }
    if (location.protocol === 'file:') {
      if (msg) msg.textContent = '⚠ Salvataggio non disponibile offline: serve il sito servito dal Worker.';
      return;
    }
    if (msg) msg.textContent = 'Salvataggio…';
    const res = await apiFetch('/api/profiles', { method: 'POST', body: JSON.stringify({ op: 'save', id, params: v.params }) });
    if (!res.ok) {
      const err = res.status === 403
        ? (res.body?.error || 'Accesso admin richiesto: ricarica la pagina e scegli l\'operatore abilitato.')
        : (res.body?.error || `Errore HTTP ${res.status}.`);
      if (msg) msg.textContent = '⚠ ' + err;
      return;
    }
    const prof = res.body?.profile;
    if (prof) {
      PROFS.list = (PROFS.list || []).filter((x) => x.id !== id).concat([prof]);
      if (prof.paramsHash) PROFS.apiHash[id] = prof.paramsHash;
    }
    if (msg) msg.textContent = `✔ Salvato${res.body?.changed === false ? ' (nessuna modifica)' : ''}${res.operatore ? ' da ' + res.operatore : ''}. ${profPending(id) ? 'Parametri modificati: esegui «Ricalcola ora» per pubblicarli.' : ''}`;
    // Il badge pendente dipende dall'hash salvato: la maschera si ridisegna,
    // così il badge e la nota sotto il form riflettono lo stato nuovo.
    sec.dataset.profReady = '';
    render();
    const m2 = ensureProfSection().querySelector('#prof-msg');
    if (m2 && msg) m2.textContent = msg.textContent;
  }

  // ------------------------------------------------------ profili: Admin
  // Creazione / modifica nome / eliminazione (soft delete) / restore dei
  // profili di base. Tutte le mutazioni passano da POST /api/profiles col gate
  // admin del Worker; l'audit si legge con GET ?includeDeleted=1&audit=1.
  const ADM_PROF = { list: null, audit: null, draft: null, selectedId: null };

  async function loadAdmProfiles(force) {
    const box = $('#adm-profiles');
    if (!box) return;
    if (force) box.innerHTML = '<p class="motiv">Caricamento…</p>';
    const res = await apiFetch('/api/profiles?includeDeleted=1');
    if (state.view !== 'admin') return;
    if (!res.ok) {
      const b = $('#adm-profiles');
      if (b) b.innerHTML = `<p class="motiv">${esc(res.status === 404 ? 'Profili non disponibili: serve il Worker (npm run dev).' : (res.body?.error || `Errore HTTP ${res.status}.`))}</p>`;
      return;
    }
    ADM_PROF.list = Array.isArray(res.body?.profiles) ? res.body.profiles : [];
    renderAdmProfiles();
  }

  function renderAdmProfiles() {
    const box = $('#adm-profiles');
    if (!box) return;
    const list = ADM_PROF.list || [];
    const published = PF?.items || {};
    const order = ['big', 'sma', 'mic', 'colline', 'abitazione'];
    const active = list.filter(p => p.status !== 'deleted').sort((a, b) =>
      (order.includes(a.id) ? order.indexOf(a.id) : order.length) -
      (order.includes(b.id) ? order.indexOf(b.id) : order.length));
    if (!active.some(p => p.id === ADM_PROF.selectedId)) ADM_PROF.selectedId = active[0]?.id || null;
    const creating = ADM_PROF.draft?.mode === 'create';
    let html = '<div class="adm-profile-tabs" role="group" aria-label="Seleziona un profilo">';
    for (const p of active) {
      const live = published[p.id] || null;
      const pend = live && p.paramsHash !== live.paramsHash;
      const count = live?.counts?.selezionati ?? '—';
      const selected = !creating && ADM_PROF.selectedId === p.id;
      html += `<button type="button" class="adm-profile-tab" data-ap-select="${esc(p.id)}" aria-pressed="${selected}">
        <strong>${esc(p.name)}</strong><span>${esc(String(count))} selezionati${pend ? ' · da ricalcolare' : ''}</span>
      </button>`;
    }
    html += '</div>';
    if (!active.length) html += '<p class="motiv">Nessun profilo attivo. Crea un profilo oppure ripristina quelli di base.</p>';
    html += `<div id="adm-prof-form"></div><p class="motiv" id="adm-prof-msg"></p>`;
    const deleted = list.filter(p => p.status === 'deleted');
    if (deleted.length) html += `<details class="adm-audit"><summary>Profili eliminati (${deleted.length})</summary>${deleted.map(p => {
      const cmd = `npm run profile:purge -- --id ${p.id}`;
      return `<p>${esc(p.name)} · eliminato il ${esc(profFmtDate(p.deletedAt))} <button type="button" class="crm-ghost prof-copy" data-copy="${esc(cmd)}">Copia comando di purge</button></p>`;
    }).join('')}</details>`;
    box.innerHTML = html;
    box.querySelectorAll('[data-ap-select]').forEach(btn => btn.addEventListener('click', () => {
      if (ADM_PROF.selectedId === btn.dataset.apSelect && !creating) return;
      ADM_PROF.selectedId = btn.dataset.apSelect;
      ADM_PROF.draft = null;
      renderAdmProfiles();
    }));
    box.querySelectorAll('.prof-copy').forEach((b) => b.addEventListener('click', () => profCopyCmd(b.dataset.copy || '', b)));
    if (!creating) {
      const p = active.find(p => p.id === ADM_PROF.selectedId);
      ADM_PROF.draft = p ? { mode: 'edit', id: p.id, name: p.name, kind: p.kind, params: p.params || {} } : null;
    }
    if (ADM_PROF.draft) renderAdmProfForm();
  }

  function admProfileNew() {
    ADM_PROF.draft = {
      mode: 'create', id: '', name: '', kind: 'vendita',
      params: { family: 'big', maxPrezzo: 170000, minCamere: 2, maxCamere: null, minLocali: 2, minSuperficie: 45, bilocaliRule: true, maxKm: 3, minPoi: 25, collect: { maxPrice: 170000, minAreaSqm: 20 } },
    };
    renderAdmProfiles();
  }

  function renderAdmProfForm() {
    const host = $('#adm-prof-form');
    const d = ADM_PROF.draft;
    if (!host || !d) return;
    const creating = d.mode === 'create';
    const kinds = [['vendita', 'Vendita'], ['colli', 'Colli']];
    host.innerHTML = `<form class="card adm-card prof-card" id="adm-prof-card" autocomplete="off">
      <h3>${creating ? 'Nuovo profilo' : 'Parametri di ricerca · ' + esc(d.name)}</h3>
      <div class="prof-form-grid" style="margin-bottom:10px">
        <label class="prof-field"><span class="prof-label">Nome</span>
          <input type="text" data-ap-field="name" maxlength="60" value="${esc(d.name || '')}" placeholder="Es. Split Borghi" required></label>
        ${creating ? `<label class="prof-field"><span class="prof-label">Tipo</span>
          <select data-ap-field="kind">${kinds.map(([v, l]) => `<option value="${v}"${d.kind === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`
        : `<label class="prof-field"><span class="prof-label">Tipo</span><input type="text" value="${esc(d.kind)}" disabled></label>`}
        ${creating ? `<label class="prof-field"><span class="prof-label">Id (opzionale)</span>
          <input type="text" data-ap-field="id" value="" placeholder="generato dal nome" maxlength="32"></label>` : ''}
      </div>
      <div class="prof-form-grid" id="adm-prof-fields">${profFieldsHtml(d.kind, d.params)}</div>
      <div class="crm-actions">
        <button type="submit" class="crm-primary" id="adm-prof-save">💾 ${creating ? 'Crea profilo' : 'Salva parametri'}</button>
        <button type="button" class="crm-ghost" id="adm-prof-cancel">${creating ? 'Annulla' : 'Annulla modifiche'}</button>
        ${creating ? '' : '<button type="button" class="crm-ghost" id="adm-prof-delete">Elimina profilo</button>'}
        <span class="motiv" id="adm-prof-form-msg" aria-live="polite"></span>
      </div>
      ${creating ? '<p class="motiv">Il profilo nuovo non è in build finché non esegui <code>npm run profile:recalc -- --id &lt;id&gt;</code> dopo la creazione. Lo scrape del profilo usa i filtri di raccolta qui sopra.</p>' : ''}
    </form>`;
    const f = $('#adm-prof-card');
    f.querySelector('#adm-prof-cancel')?.addEventListener('click', () => { ADM_PROF.draft = null; renderAdmProfiles(); });
    f.querySelector('#adm-prof-delete')?.addEventListener('click', () => admProfileDelete(d.id));
    // Cambio tipo in creazione: i campi cambiano schema (vendita/colli).
    f.querySelector('[data-ap-field="kind"]')?.addEventListener('change', (ev) => {
      d.kind = ev.target.value;
      d.params = d.kind === 'colli'
        ? { prezzoMax: 40000, prezzoTarget: 25000, mqMin: 40, minPoi: 15, quotaMin: 600, climaDeltaMin: 5, collect: { maxPrice: 40000, minAreaSqm: 40 } }
        : { family: 'big', maxPrezzo: 170000, minCamere: 2, maxCamere: null, minLocali: 2, minSuperficie: 45, bilocaliRule: true, maxKm: 3, minPoi: 25, collect: { maxPrice: 170000, minAreaSqm: 20 } };
      f.querySelector('#adm-prof-fields').innerHTML = profFieldsHtml(d.kind, d.params);
    });
    f.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const btn = f.querySelector('#adm-prof-save');
      withButtonBusy(btn, () => admProfileSave(btn)).catch(() => openAdsToast('Salvataggio non riuscito. Riprova.', 8000));
    });
  }

  async function admProfileSave(btn) {
    const d = ADM_PROF.draft;
    const host = $('#adm-prof-card');
    const msg = host?.querySelector('#adm-prof-form-msg') || $('#adm-prof-msg');
    if (!d || !host) return;
    const name = String(host.querySelector('[data-ap-field="name"]')?.value || '').trim();
    if (!name) { if (msg) msg.textContent = '⚠ nome obbligatorio'; return; }
    const v = profFormValuesIn(host, d.kind, d.params?.family || 'big');
    if (!v.ok) { if (msg) msg.textContent = '⚠ ' + v.errors.join(' · '); return; }
    const creating = d.mode === 'create';
    const body = creating
      ? { op: 'create', name, kind: d.kind, params: v.params, ...(host.querySelector('[data-ap-field="id"]')?.value.trim() ? { id: host.querySelector('[data-ap-field="id"]').value.trim() } : {}) }
      : { op: 'save', id: d.id, name, params: v.params };
    if (msg) msg.textContent = 'Salvataggio…';
    const res = await apiFetch('/api/profiles', { method: 'POST', body: JSON.stringify(body) });
    if (!res.ok) {
      const err = res.status === 403
        ? (res.body?.error || 'Accesso admin richiesto: ricarica la pagina e scegli l\'operatore abilitato.')
        : (res.body?.error || `Errore HTTP ${res.status}.`);
      if (msg) msg.textContent = '⚠ ' + err;
      return;
    }
    ADM_PROF.selectedId = res.body?.profile?.id || d.id;
    ADM_PROF.draft = null;
    await loadAdmProfiles(true);
    const m = $('#adm-prof-msg');
    if (m) m.textContent = creating
      ? `✔ Profilo «${name}» creato (${res.body?.profile?.id || ''}). Esegui «Ricalcola ora» per pubblicarlo.`
      : `✔ Profilo «${name}» salvato${res.body?.changed === false ? ' (nessuna modifica)' : ''}. Le modifiche valgono al prossimo ricalcolo.`;
    PROFS.loaded = false; PROFS.list = null;
    loadProfs();
  }

  async function admProfileDelete(id) {
    const p = (ADM_PROF.list || []).find((x) => x.id === id);
    if (!p) return;
    const live = PF?.items?.[id];
    const n = live?.counts?.totale;
    const cmd = `npm run profile:purge -- --id ${id}`;
    const ok = await confermaStato({
      titolo: '🗑 Elimina profilo',
      testo: `<b>${esc(p.name)}</b> (<code>${esc(id)}</code>) viene eliminato dal sito${n != null ? ` con i suoi ${esc(String(n))} annunci valutati` : ''}. Annunci e media locali del profilo (file con suffisso <code>-${esc(id)}</code>) si rimuovono con <code>${esc(cmd)}</code>. Azione tracciata in audit.`,
      scelte: [{ id: 'ok', label: 'Elimina profilo', classe: 'crm-primary', icona: '🗑' }],
    });
    if (!ok) return;
    const res = await apiFetch('/api/profiles', { method: 'POST', body: JSON.stringify({ op: 'delete', id }) });
    if (!res.ok) {
      const m = $('#adm-prof-msg');
      if (m) m.textContent = '⚠ ' + (res.body?.error || `Errore HTTP ${res.status}.`);
      return;
    }
    await loadAdmProfiles(true);
    const m = $('#adm-prof-msg');
    if (m) m.textContent = `✔ Profilo ${id} eliminato. Purge locale: ${cmd}`;
    PROFS.loaded = false; PROFS.list = null;
    loadProfs();
  }

  async function admProfilesRestore() {
    const ok = await confermaStato({
      titolo: '↩ Ristabilisci profili di base',
      testo: 'I 5 profili di base (Split BIG, Split SMA, Split MIC, Colline BO/MO, ABITAZIONE) tornano ai parametri di default e, se eliminati, rinati attivi. I profili custom restano invariati.',
      scelte: [{ id: 'ok', label: 'Ristabilisci', classe: 'crm-primary', icona: '↩' }],
    });
    if (!ok) return;
    const res = await apiFetch('/api/profiles', { method: 'POST', body: JSON.stringify({ op: 'restore-defaults' }) });
    if (!res.ok) {
      const m = $('#adm-prof-msg');
      if (m) m.textContent = '⚠ ' + (res.body?.error || `Errore HTTP ${res.status}.`);
      return;
    }
    await loadAdmProfiles(true);
    const m = $('#adm-prof-msg');
    if (m) m.textContent = `✔ Ripristinati: ${(res.body?.restored || []).join(', ') || 'nessuna modifica'}. Serve un ricalcolo per pubblicarli.`;
    PROFS.loaded = false; PROFS.list = null;
    loadProfs();
  }

  // Audit dei profili: caricato alla prima apertura del <details>.
  document.addEventListener('toggle', (ev) => {
    const el = ev.target;
    if (!el || el.tagName !== 'DETAILS' || !el.classList.contains('adm-audit') || !el.open) return;
    const box = el.querySelector('#adm-prof-audit');
    if (!box || box.dataset.loaded === '1') return;
    box.dataset.loaded = '1';
    loadAdmProfileAudit().catch(() => { box.dataset.loaded = ''; });
  }, true);

  async function loadAdmProfileAudit() {
    const box = $('#adm-prof-audit');
    if (!box) return;
    const res = await apiFetch('/api/profiles?includeDeleted=1&audit=1');
    if (state.view !== 'admin') return;
    if (!res.ok || !Array.isArray(res.body?.audit)) {
      box.innerHTML = `<p class="motiv">${esc(res.status === 404 ? 'Audit non disponibile (serve il Worker).' : (res.body?.error || `Errore HTTP ${res.status}.`))}</p>`;
      return;
    }
    const rows = res.body.audit;
    if (!rows.length) { box.innerHTML = '<p class="motiv">Nessuna modifica registrata.</p>'; return; }
    const actLabel = { create: 'creato', save: 'salvato', delete: 'eliminato', restore: 'ripristinato', 'restore-defaults': 'ripristinato ai default' };
    box.innerHTML = `<div class="table-scroll"><table class="adm-table"><thead><tr>
      <th>Quando</th><th>Profilo</th><th>Azione</th><th>Operatore</th></tr></thead><tbody>`
      + rows.map((r) => `<tr><td>${esc(profFmtDate(r.at))}</td><td><code>${esc(r.profileId)}</code></td>
        <td>${esc(actLabel[r.action] || r.action)}</td><td>${esc(r.actor || '—')}</td></tr>`).join('')
      + '</tbody></table></div>';
  }

  function renderAdmin() {
    $('#dashboard').classList.add('hidden');
    $('#table-wrap').classList.add('hidden');
    document.querySelector('.controls').classList.add('hidden');
    document.body.classList.remove('map-mode');
    destroySelMap();
    const mv = $('#mapview'); if (mv) mv.classList.add('hidden');
    const infoSec = $('#info-section'); if (infoSec) infoSec.classList.add('hidden');
    const crmSec = $('#crm-section'); if (crmSec) crmSec.classList.add('hidden');
    setViewTitle('admin');
    $('#count').textContent = '';
    const chHelp = $('#count-help'); if (chHelp) chHelp.classList.add('hidden');
    const sec = ensureAdminSection();
    sec.classList.remove('hidden');
    // render() gira molte volte (boot, replay outbox, sync): se la sezione è già
    // montata non va ricostruita, altrimenti si perdono le modifiche non salvate
    // nel form impostazioni. Il flag si azzera uscendo dalla vista Admin.
    if (sec.dataset.admReady === '1') return;
    sec.dataset.admReady = '1';
    sec.innerHTML = `
      <div class="card adm-card"><div class="crm-head-inline"><h3 style="margin:0">📊 Cruscotto run</h3>
        <button type="button" class="crm-ghost" id="adm-cru-refresh">↻ Aggiorna</button></div>
        <p class="motiv" id="adm-accesso">Verifica dei diritti…</p>
        <div id="adm-cruscotto"><p class="motiv">Caricamento…</p></div></div>
      <div class="card adm-card"><h3>💾 Backup e download</h3>
        <div class="crm-actions" style="margin-top:0">
          <a class="crm-ghost" href="/api/admin?view=dump-sql" data-backend-download="radar-backup.sql" download>⬇ Dump SQL</a>
          <a class="crm-ghost" href="/api/admin?view=dump-json" data-backend-download="radar-backup.json" download>⬇ Dump JSON</a>
          <button type="button" class="crm-ghost" id="adm-snapshot">📸 Snapshot ora</button>
          <button type="button" class="crm-ghost" id="adm-bundle">📦 Bundle sito (zip)</button>
        </div>
        <p class="motiv">Lo snapshot copia le tabelle dati in *_snap_&lt;data&gt; con retention; il dump scarica tutto il DB dell'ambiente servito.</p>
        <p class="motiv" id="adm-backup-msg"></p></div>
      <div class="card adm-card"><div class="crm-head-inline"><h3 style="margin:0">🔁 Sync dev ← prod</h3>
        <button type="button" class="crm-ghost" id="adm-sync-refresh">🔄 Aggiorna stato</button></div>
        <p class="motiv">Direzione unica: i dati di <b>prod</b> vengono copiati su <b>dev</b>. Il sync non parte dal server: si avvia dalla macchina locale del radar con il comando qui sotto.</p>
        <p class="adm-cmd"><code id="adm-sync-cmd">node scripts/sync-dev.mjs --yes</code>
          <button type="button" class="crm-ghost" id="adm-copy-cmd">📋 Copia</button></p>
        <p class="motiv">⚠ Prima di copiare parte uno snapshot automatico di dev. I dati di dev vengono <b>SOSTITUITI</b> da quelli di prod.</p>
        <div id="adm-sync"><p class="motiv">Caricamento…</p></div></div>
      <div class="card adm-card"><h3>⚙️ Impostazioni globali</h3>
        <div id="adm-settings"><p class="motiv">Caricamento…</p></div></div>
      <div class="card adm-card"><div class="crm-head-inline"><h3 style="margin:0">🧠 Regole imparate (D41)</h3>
        <button type="button" class="crm-ghost" id="adm-fl-refresh">↻ Aggiorna</button></div>
        <p class="motiv">Esclusioni aggiuntive imparate dai tuoi motivi di scarto: il ciclo le attiva solo se non toccano nessun selezionato (non-regressione zero). Le regole in quarantena si attivano a mano; la revoca ha effetto dal run/build successivo.</p>
        <div id="adm-filters-learned"><p class="motiv">Caricamento…</p></div></div>
      <div class="card adm-card"><div class="crm-head-inline"><h3 style="margin:0">🏷 Profili di selezione (D65)</h3>
        <button type="button" class="crm-ghost" id="adm-prof-refresh">↻ Aggiorna</button></div>
        <p class="motiv">Seleziona un profilo, modifica i criteri di ricerca nel form e salva i parametri. I risultati si aggiornano al prossimo ricalcolo.</p>
        <div class="crm-actions">
          <button type="button" class="crm-primary" id="adm-prof-new">＋ Nuovo profilo</button>
          <button type="button" class="crm-ghost" id="adm-prof-restore">↩ Ristabilisci profili di base</button>
        </div>
        <div id="adm-profiles"><p class="motiv">Caricamento…</p></div>
        <details class="adm-audit"><summary>Audit profili (ultime 100 modifiche)</summary>
          <div id="adm-prof-audit"><p class="motiv">Apri per caricare l'audit.</p></div></details></div>`;
    bindBackendClick($('#adm-cru-refresh'), () => loadAdmCruscotto(true));
    bindBackendClick($('#adm-snapshot'), admSnapshot);
    bindBackendClick($('#adm-bundle'), admBundle);
    sec.querySelectorAll('[data-backend-download]').forEach((link) => bindBackendClick(link, () => backendDownload(link.href, link.dataset.backendDownload)));
    $('#adm-copy-cmd')?.addEventListener('click', admCopyCmd);
    bindBackendClick($('#adm-sync-refresh'), () => loadAdmSync());
    bindBackendClick($('#adm-fl-refresh'), () => loadAdmFiltersLearned(true));
    bindBackendClick($('#adm-prof-refresh'), () => loadAdmProfiles(true));
    bindBackendClick($('#adm-prof-new'), admProfileNew);
    bindBackendClick($('#adm-prof-restore'), admProfilesRestore);
    // D53: prima si chiede al server CHI è l'operatore e se l'admin è ammesso.
    // Un operatore non abilitato vede il motivo e nessun bottone (che darebbe
    // comunque 403), invece di una sezione piena di errori.
    return admLoadAccess();
  }

  // Diritti dell'operatore corrente: ?view=accesso non tocca D1, quindi
  // risponde anche senza binding. Su 403/401 la sezione si ferma qui.
  let admAccessPromise = null;
  function admLoadAccess() {
    // Dedup: più render() ravvicinati non devono lanciare richieste sovrapposte.
    if (admAccessPromise) return admAccessPromise;
    admAccessPromise = (async () => {
      const res = await admFetch('?view=accesso');
      if (state.view !== 'admin') return;
      const sec = $('#admin-section');
      if (!res.ok) {
        // Accesso negato: la sezione diventa il messaggio; il prossimo ingresso
        // in Admin riproverà (flag azzerato).
        if (sec) { sec.dataset.admReady = ''; sec.innerHTML = `<div class="card adm-card"><h3>🔐 Accesso admin</h3>
          <p class="motiv">${esc(admErrText(res))}</p></div>`; }
        return;
      }
      ADM.accesso = res.body || null;
      const who = $('#adm-accesso');
      if (who) {
        const ammessi = (ADM.accesso.ammessi || []).join(', ') || 'nessuno';
        who.innerHTML = `Operatore: <b>${esc(ADM.accesso.operatore || 'sconosciuto')}</b> · ammessi all'admin: ${esc(ammessi)}${ADM.accesso.secondoFattore ? ' · secondo fattore (ADMIN_PASSWORD) attivo' : ''}`;
      }
      // Cruscotto e impostazioni: cache in closure, fetch solo al primo ingresso
      // (o col refresh manuale). Lo stato sync si rilegge a ogni ingresso.
      const pending = [];
      if (ADM.cruscotto) renderAdmCruscotto(); else pending.push(loadAdmCruscotto());
      if (ADM.settings) renderAdmSettings(); else pending.push(loadAdmSettings());
      pending.push(loadAdmSync(), loadAdmFiltersLearned(), loadAdmProfiles());
      return Promise.all(pending);
    })().finally(() => { admAccessPromise = null; });
    return admAccessPromise;
  }

  // ------------------------------------------------- regole imparate (D41)
  async function loadAdmFiltersLearned(force) {
    const box = $('#adm-filters-learned');
    if (!box) return;
    if (force) box.innerHTML = '<p class="motiv">Caricamento…</p>';
    const res = await admFetch('?view=filters-learned');
    if (state.view !== 'admin') return;
    if (!res.ok) {
      const b = $('#adm-filters-learned');
      if (b) b.innerHTML = `<p class="motiv">${esc(admErrText(res))}</p>`;
      return;
    }
    renderAdmFiltersLearned(res.body.regole || []);
  }

  function renderAdmFiltersLearned(regole) {
    const box = $('#adm-filters-learned');
    if (!box) return;
    if (!regole.length) {
      box.innerHTML = '<p class="motiv">Nessuna regola imparata: il ciclo (npm run radar, fase affinamento) le propone quando i motivi di scarto sono abbastanza ricchi e ricorrenti.</p>';
      return;
    }
    const statoBadge = (s) => s === 'attiva' ? badge('attiva', 'verde') : s === 'quarantena' ? badge('quarantena', 'giallo') : badge('revocata', 'rosso');
    let html = `<div class="table-scroll"><table class="adm-table"><thead><tr>
      <th>Regola</th><th>Categoria</th><th>Stato</th><th>Evidenze</th><th>Proposta</th><th>Azioni</th>
      </tr></thead><tbody>`;
    for (const r of regole) {
      const azioni = [];
      if (r.stato !== 'revocata') azioni.push(`<button type="button" class="crm-ghost" data-fl-act="revoca" data-fl-id="${esc(r.id)}">✕ Revoca</button>`);
      if (r.stato === 'quarantena') azioni.push(`<button type="button" class="crm-ghost" data-fl-act="attiva" data-fl-id="${esc(r.id)}" title="Attivazione manuale: la non-regressione automatica non era passata, valuta le evidenze">▶ Attiva</button>`);
      if (r.stato === 'revocata') azioni.push(`<button type="button" class="crm-ghost" data-fl-act="attiva" data-fl-id="${esc(r.id)}">↩ Riattiva</button>`);
      html += `<tr>
        <td><code>/${esc(r.pattern)}/i</code> <span class="motiv">su ${esc(r.campo || 'testo')}</span>${r.nota ? `<div class="motiv">${esc(r.nota)}</div>` : ''}</td>
        <td>${esc(r.categoria || '')}</td>
        <td>${statoBadge(r.stato)}${r.attivataIl ? `<div class="motiv">dal ${esc(r.attivataIl)}</div>` : ''}</td>
        <td title="${esc((r.evidenze || []).join('\n'))}">${esc(num((r.evidenze || []).length))} scarti</td>
        <td>${esc(r.propostaIl || '')}<div class="motiv">${esc(r.motore || '')}</div></td>
        <td>${azioni.join(' ')}</td></tr>`;
    }
    html += '</tbody></table></div><p class="motiv" id="adm-fl-msg"></p>';
    box.innerHTML = html;
    box.querySelectorAll('[data-fl-act]').forEach((b) => bindBackendClick(b, async () => {
      const attiva = b.dataset.flAct === 'attiva';
      const ok = await confermaStato({
        titolo: attiva ? '▶ Attiva regola' : '✕ Revoca regola',
        testo: attiva
          ? 'Attivare questa regola? Colpirà gli annunci che matchano la regex dal prossimo build/run.'
          : 'Revocare questa regola? Non verrà più applicata dal prossimo build/run.',
        scelte: [{ id: 'ok', label: attiva ? 'Attiva' : 'Revoca', classe: 'crm-primary', icona: attiva ? '▶' : '✕' }],
      });
      if (!ok) return;
      const res = await admFetch({ op: 'filters-learned', id: b.dataset.flId, azione: b.dataset.flAct });
      if (!res.ok) {
        const msg = $('#adm-fl-msg');
        if (msg) msg.textContent = '⚠ ' + admErrText(res);
        return;
      }
      await loadAdmFiltersLearned(true);
    }));
  }

  // ------------------------------------------------------------ cruscotto run
  async function loadAdmCruscotto(force) {
    const box = $('#adm-cruscotto');
    if (!box) return;
    if (force) box.innerHTML = '<p class="motiv">Caricamento…</p>';
    const res = await admFetch('?view=cruscotto');
    if (state.view !== 'admin') return; // vista cambiata mentre il fetch era in volo
    if (!res.ok) {
      const b = $('#adm-cruscotto');
      if (b) b.innerHTML = `<p class="motiv">${esc(admErrText(res))}</p>`;
      return;
    }
    ADM.cruscotto = res.body;
    renderAdmCruscotto();
  }

  // Forma reale (core/admin-db.mjs cruscotto): {runs, counts, marksPerKind,
  // pipelinePerFase}. Ogni run è il report.json di run-all: {id, runAt,
  // portals:[{portal, exit, blocked, ads, newAds, big, sma, failed,
  // durationMin, blockReason}], skippedCooldown, ledger:{unici, nuovi, …}}.
  function renderAdmCruscotto() {
    const box = $('#adm-cruscotto');
    if (!box || !ADM.cruscotto) return;
    const d = ADM.cruscotto;
    const runs = Array.isArray(d.runs) ? d.runs : [];
    const counts = d.counts || {};
    let html = `<div class="kpis" style="margin:12px 0">
      ${kpi(esc(num(counts.marks)), 'Marchi (scarti/preferiti/visitati)')}
      ${kpi(esc(num(counts.pipeline)), 'Pipeline (trattative)')}
      ${kpi(esc(num(runs.length)), 'Run in archivio')}</div>`;
    if ((d.marksPerKind || []).length) {
      html += '<div class="adm-chips">' + d.marksPerKind.map((r) =>
        `<span class="badge info" title="kind: ${esc(r.kind)} · origine: ${esc(r.origine || 'n/d')}">${esc(r.kind)}${r.origine ? ' · ' + esc(r.origine) : ''}: ${esc(num(r.n))}</span>`).join(' ') + '</div>';
    }
    if ((d.pipelinePerFase || []).length) {
      html += '<div class="adm-chips">' + d.pipelinePerFase.map((r) =>
        `<span class="badge info">pipeline ${esc(r.fase)}: ${esc(num(r.n))}</span>`).join(' ') + '</div>';
    }
    if (!runs.length) {
      html += '<p class="motiv">Nessun run caricato: il cruscotto si popola dopo il prossimo npm run radar (run-all carica il report su D1).</p>';
      box.innerHTML = html;
      return;
    }
    html += `<div class="table-scroll"><table class="adm-table"><thead><tr>
      <th>Data run</th><th>Portali</th><th>Annunci</th><th>Nuovi</th><th>Ribassati</th><th>BIG</th><th>SMA</th><th>Falliti</th><th>Blocchi</th><th>Durata</th>
      </tr></thead><tbody>`;
    for (const r of runs) {
      const ps = Array.isArray(r.portals) ? r.portals : [];
      const sum = (k) => ps.reduce((t, p) => t + (Number(p[k]) || 0), 0);
      const dur = sum('durationMin');
      const falliti = sum('failed') + ps.filter((p) => !p.blocked && Number(p.exit) !== 0).length;
      const blocchi = ps.filter((p) => p.blocked).length + (Array.isArray(r.skippedCooldown) ? r.skippedCooldown.length : 0);
      // I nuovi REALI (dedup cross-run) stanno nel blocco ledger; newAds dei
      // portali è il delta del resume e non va confuso con quelli.
      const nuovi = r.ledger ? r.ledger.nuovi : null;
      const quando = r.runAt ? new Date(r.runAt).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : (r.id || '—');
      html += `<tr><td title="${esc(r.id || '')}">${esc(quando)}</td>
        <td>${esc(num(ps.length))}</td><td>${esc(num(sum('ads')))}</td>
        <td>${nuovi == null ? '—' : esc(num(nuovi))}</td>
        <td>${r.ledger ? esc(num(r.ledger.ribassati)) : '—'}</td>
        <td>${esc(num(sum('big')))}</td><td>${esc(num(sum('sma')))}</td>
        <td>${falliti ? badge(String(falliti), 'rosso') : '0'}</td>
        <td>${blocchi ? badge(String(blocchi), 'giallo') : '0'}</td>
        <td>${dur ? esc(num(dur, 1)) + ' min' : '—'}</td></tr>`;
    }
    html += '</tbody></table></div>';
    // Stato per portale dell'ultimo run: exit/blocchi/cooldown.
    const last = runs[0];
    const lp = Array.isArray(last.portals) ? last.portals : [];
    const sk = Array.isArray(last.skippedCooldown) ? last.skippedCooldown : [];
    if (lp.length || sk.length) {
      html += `<h4 class="adm-sub">Portali — ultimo run (${esc(last.runAt ? new Date(last.runAt).toLocaleString('it-IT') : String(last.id || ''))})</h4>
        <div class="table-scroll"><table class="adm-table"><thead><tr><th>Portale</th><th>Stato</th><th>Annunci</th><th>Nuovi (resume)</th><th>Durata</th><th>Nota</th></tr></thead><tbody>`;
      for (const p of lp) {
        const st = p.blocked ? badge('bloccato', 'rosso') : Number(p.exit) === 0 ? badge('ok', 'verde') : badge('exit ' + String(p.exit), 'giallo');
        // blockReason nel report è spesso === blocked: evita la ripetizione.
        const nota = typeof p.blockReason === 'string' && p.blockReason !== String(p.blocked) ? p.blockReason : (typeof p.blocked === 'string' ? p.blocked : '');
        html += `<tr><td>${esc(portalName(p.portal))}</td><td>${st}</td><td>${esc(num(p.ads))}</td><td>${esc(num(p.newAds))}</td><td>${p.durationMin != null ? esc(num(p.durationMin, 1)) + ' min' : '—'}</td><td>${esc(nota)}</td></tr>`;
      }
      for (const s of sk) {
        html += `<tr><td>${esc(portalName(s.portal))}</td><td>${badge('cooldown', 'giallo')}</td><td>—</td><td>—</td><td>—</td><td>${esc(`${s.hoursLeft != null ? s.hoursLeft + 'h residue' : ''}${s.until ? ' fino a ' + s.until : ''}${s.reason ? ' — ' + s.reason : ''}`)}</td></tr>`;
      }
      html += '</tbody></table></div>';
    }
    box.innerHTML = html;
  }

  // -------------------------------------------------------- backup e download
  async function backendDownload(url, fallbackName) {
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(60000) : undefined;
    backendHud.begin();
    try {
      const response = await fetch(url, { credentials: 'same-origin', ...(signal ? { signal } : {}) });
      if (!response.ok) throw new Error('Download non riuscito: HTTP ' + response.status);
      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') || '';
      const name = /filename="([^"]+)"/i.exec(disposition)?.[1] || fallbackName;
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl; link.download = name;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } finally { backendHud.end(); }
  }
  async function admSnapshot() {
    const msg = $('#adm-backup-msg');
    if (msg) msg.textContent = 'Snapshot in corso…';
    const ret = Number(ADM.settings?.snapshotRetention);
    const res = await admFetch({ op: 'snapshot', ...(Number.isFinite(ret) && ret > 0 ? { retention: ret } : {}) });
    const m = $('#adm-backup-msg'); if (!m) return;
    if (!res.ok) { m.innerHTML = `⚠ ${esc(admErrText(res))}`; return; }
    const tabelle = Array.isArray(res.body?.tabelle) ? res.body.tabelle : [];
    const rimossi = Array.isArray(res.body?.rimossi) ? res.body.rimossi : [];
    m.innerHTML = `✔ Snapshot creato (<code>${esc(res.body?.suffisso || '')}</code>): ${esc(num(tabelle.length))} tabelle/store copiati${rimossi.length ? `, ${esc(num(rimossi.length))} snapshot vecchi rimossi (retention)` : ''}. <span class="motiv">${esc(tabelle.join(', '))}</span>`;
  }

  // Bundle zip del sito pubblicato (env.ASSETS + manifest del build):
  // funziona in locale e sul progetto remoto; offline si degrada con grazia.
  async function admBundle() {
    const msg = $('#adm-backup-msg');
    if (msg) msg.textContent = 'Preparazione e download del bundle…';
    try {
      await backendDownload('/api/admin-local/bundle', 'radar-site.zip');
      if ($('#adm-backup-msg')) $('#adm-backup-msg').textContent = 'Bundle scaricato.';
    } catch {
      if ($('#adm-backup-msg')) $('#adm-backup-msg').textContent = 'Bundle non disponibile: verifica la connessione e riprova.';
    }
  }

  // --------------------------------------------------------- sync dev ← prod
  const admFmtMs = (ms) => {
    const n = Number(ms);
    return n > 0 ? new Date(n).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
  };

  async function admCopyCmd() {
    const cmd = 'node scripts/sync-dev.mjs --yes';
    const done = (ok) => {
      const b = $('#adm-copy-cmd');
      if (!b) return;
      b.textContent = ok ? '✔ Copiato' : '⚠ Seleziona e copia';
      setTimeout(() => { const x = $('#adm-copy-cmd'); if (x) x.textContent = '📋 Copia'; }, 2000);
    };
    try {
      await navigator.clipboard.writeText(cmd);
      done(true);
    } catch {
      // Fallback: seleziona il testo del <code>, l'utente copia con Ctrl+C.
      const el = $('#adm-sync-cmd');
      if (el && window.getSelection) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
      done(false);
    }
  }

  function stopAdminSyncPoll() {
    if (ADM.syncTimer) { clearInterval(ADM.syncTimer); ADM.syncTimer = null; }
  }

  async function loadAdmSync() {
    const res = await admFetch('?view=sync');
    // Vista cambiata (o tick partito prima dell'uscita): non toccare il DOM e
    // ferma l'eventuale polling. Un solo timer, mai sovrapposto.
    if (state.view !== 'admin') { stopAdminSyncPoll(); return; }
    const box = $('#adm-sync');
    if (!res.ok) {
      stopAdminSyncPoll();
      if (box) box.innerHTML = `<p class="motiv">${esc(admErrText(res))}</p>`;
      return;
    }
    ADM.syncJobs = res.body?.jobs || [];
    renderAdmSync();
    const running = ADM.syncJobs.some((j) => j.stato === 'running');
    if (running && !ADM.syncTimer) ADM.syncTimer = setInterval(loadAdmSync, 3000);
    if (!running) stopAdminSyncPoll();
  }

  function renderAdmSync() {
    const box = $('#adm-sync');
    if (!box) return;
    const jobs = ADM.syncJobs || [];
    if (!jobs.length) {
      box.innerHTML = '<p class="motiv">Nessun sync registrato: avvia il comando dalla macchina locale del radar.</p>';
      return;
    }
    let html = `<div class="table-scroll"><table class="adm-table"><thead><tr>
      <th>Job</th><th>Stato</th><th>Tabella</th><th>Fatte/totali</th><th>Righe</th><th>Errore</th><th>Avviato</th><th>Aggiornato</th>
      </tr></thead><tbody>`;
    for (const j of jobs) {
      const st = j.stato === 'running' ? badge('running', 'info') : j.stato === 'done' ? badge('done', 'verde') : badge('error', 'rosso');
      html += `<tr><td title="${esc(j.id)}">${esc(shortId(j.id))}</td><td>${st}</td>
        <td>${esc(j.tabella || '—')}</td><td>${esc(num(j.fatte))}/${esc(num(j.totali))}</td>
        <td>${esc(num(j.righe))}</td><td>${esc(j.errore || '')}</td>
        <td>${esc(admFmtMs(j.started_at))}</td><td>${esc(admFmtMs(j.updated_at))}</td></tr>`;
    }
    html += '</tbody></table></div>';
    if (jobs.some((j) => j.stato === 'running')) html += '<p class="motiv">⏳ Sync in corso: stato aggiornato automaticamente ogni 3 secondi.</p>';
    box.innerHTML = html;
  }

  // ------------------------------------------------------ impostazioni globali
  const ADM_SET_LABELS = {
    riaperturaRibassoPct: 'Riapertura scarti: ribasso minimo %',
    visionMaxMinutes: 'Budget vision: minuti max (0 = illimitato)',
    visionMaxAds: 'Budget vision: annunci max (0 = illimitato)',
    decisionMaxAds: 'Budget decision: annunci max (0 = illimitato)',
    portaliDisabilitati: 'Portali disabilitati (id separati da virgola)',
    snapshotRetention: 'Retention snapshot (giorni)',
    skipMarcatiAttivo: 'Salta dettagli già scartati/visitati',
    resaZeroRunSoglia: 'Quarantena: run a zero annunci prima di scattare',
    quarantenaAttiva: 'Quarantena resa zero attiva',
    quarantenaOre: 'Durata quarantena (ore)',
    workerTimeoutMinuti: 'Watchdog: timeout per portale (minuti, 0 = mai)',
    workerRespawnMax: 'Watchdog: re-spawn massimi dopo un timeout',
  };
  const ADM_SET_HELP = {
    riaperturaRibassoPct: 'Riapre uno scarto quando il prezzo scende almeno di questa percentuale rispetto al prezzo registrato al momento dello scarto.',
    visionMaxMinutes: 'Limita in minuti il tempo totale delle analisi AI delle immagini. 0 non aggiunge un limite.',
    visionMaxAds: 'Limita quanti annunci possono essere analizzati con la vision AI in un run. 0 non aggiunge un limite.',
    decisionMaxAds: 'Limita quanti annunci possono essere valutati dal modello decisionale in un run. 0 non aggiunge un limite.',
    portaliDisabilitati: 'Elenco degli ID dei portali da saltare nei run globali. Lascia vuoto per raccoglierli tutti.',
    snapshotRetention: 'Numero di giorni per cui conservare gli snapshot delle tabelle D1 prima della pulizia.',
    skipMarcatiAttivo: 'Evita di aprire i dettagli degli annunci già scartati o visitati, riducendo richieste e tempo di raccolta.',
    resaZeroRunSoglia: 'Quanti run consecutivi senza annunci fanno entrare un portale in quarantena.',
    quarantenaAttiva: 'Attiva la quarantena automatica dei portali che producono zero annunci per più run consecutivi.',
    quarantenaOre: 'Per quanto tempo un portale resta escluso dai run dopo l’ingresso in quarantena.',
    workerTimeoutMinuti: 'Tempo massimo concesso a ciascun portale. 0 disattiva il timeout.',
    workerRespawnMax: 'Numero massimo di riavvii automatici del worker di un portale dopo un timeout.',
    retryMaxTentativi: 'Numero massimo di tentativi per scaricare il dettaglio di un annuncio prima di segnalarlo come fallito.',
    probePreCooldown: 'Prima di riprovare un portale a fine cooldown, controlla il listing per evitare un nuovo tentativo mentre il blocco è ancora attivo.',
    affinaMaxCalls: 'Numero massimo di chiamate al modello decisionale per affinare automaticamente i filtri in un run.',
    revisioneAttiva: 'Attiva il campionamento di annunci esclusi automaticamente da mettere in coda per il controllo umano.',
    revisioneCampioneRun: 'Quanti annunci esclusi aggiungere alla coda di revisione dopo ciascun run.',
    funnelPersistito: 'Salva i conteggi del funnel tra i run, così lo storico resta disponibile nella dashboard Admin.',
  };
  // Normalizza per il confronto «chiave cambiata»: array ordinati come stringa.
  const admNorm = (v) => Array.isArray(v) ? JSON.stringify([...v].sort()) : JSON.stringify(v ?? null);

  async function loadAdmSettings() {
    const res = await admFetch('?view=settings');
    if (state.view !== 'admin') return;
    const box = $('#adm-settings');
    if (!res.ok) {
      if (box) box.innerHTML = `<p class="motiv">${esc(admErrText(res))}</p>`;
      return;
    }
    ADM.settings = res.body?.settings || {};
    ADM.defaults = res.body?.defaults || {};
    renderAdmSettings();
  }

  function renderAdmSettings() {
    const box = $('#adm-settings');
    if (!box || !ADM.defaults) return;
    const cur = ADM.settings || {};
    let html = '<div class="adm-set-grid">';
    for (const [k, def] of Object.entries(ADM.defaults)) {
      const v = cur[k] ?? def;
      const label = ADM_SET_LABELS[k] || k;
      let field;
      if (typeof def === 'boolean') {
        field = `<label class="adm-set-chk"><input type="checkbox" data-adm-set="${esc(k)}"${v ? ' checked' : ''}> attivo</label>`;
      } else if (Array.isArray(def)) {
        field = `<input type="text" data-adm-set="${esc(k)}" value="${esc((Array.isArray(v) ? v : []).join(', '))}" placeholder="es. subito, immobiliare">`;
      } else {
        const max = k === 'riaperturaRibassoPct' ? ' max="90"' : '';
        field = `<input type="number" data-adm-set="${esc(k)}" min="0" step="1"${max} value="${esc(v)}">`;
      }
      html += `<div class="adm-set-row"><label>${esc(label)}</label>${field}
        <span class="motiv">default: ${esc(Array.isArray(def) ? (def.join(', ') || '(nessuno)') : String(def))}</span>
        <span class="motiv adm-set-help">${esc(ADM_SET_HELP[k] || '')}</span></div>`;
    }
    html += `</div><div class="crm-actions"><button type="button" class="crm-primary" id="adm-set-save"${ADM.settingsBusy ? ' disabled' : ''}>💾 Salva impostazioni</button></div>
      <p class="motiv" id="adm-set-msg"></p>`;
    box.innerHTML = html;
    bindBackendClick($('#adm-set-save'), admSaveSettings);
  }

  async function admSaveSettings() {
    if (ADM.settingsBusy || !ADM.defaults) return;
    const box = $('#adm-settings');
    const msg = $('#adm-set-msg');
    const patch = {};
    for (const [k, def] of Object.entries(ADM.defaults)) {
      const el = box?.querySelector(`[data-adm-set="${k}"]`);
      if (!el) continue;
      let v;
      if (typeof def === 'boolean') v = el.checked;
      else if (Array.isArray(def)) v = el.value.split(',').map((s) => s.trim()).filter(Boolean);
      else {
        v = Number(el.value);
        if (!Number.isFinite(v) || v < 0) {
          if (msg) msg.textContent = `⚠ Valore non valido per «${ADM_SET_LABELS[k] || k}»: numero ≥ 0.`;
          return;
        }
        if (k === 'riaperturaRibassoPct' && v > 90) {
          if (msg) msg.textContent = '⚠ Riapertura ribasso %: massimo 90.';
          return;
        }
      }
      // PATCH minimale: solo le chiavi davvero cambiate rispetto ai valori caricati.
      if (admNorm(v) !== admNorm(ADM.settings?.[k] ?? def)) patch[k] = v;
    }
    if (!Object.keys(patch).length) {
      if (msg) msg.textContent = 'Nessuna modifica da salvare.';
      return;
    }
    ADM.settingsBusy = true;
    const btn = $('#adm-set-save'); if (btn) btn.disabled = true;
    if (msg) msg.textContent = 'Salvataggio…';
    const res = await admFetch({ op: 'settings', patch });
    ADM.settingsBusy = false;
    if (!res.ok) {
      const m = $('#adm-set-msg'); if (m) m.innerHTML = `⚠ ${esc(admErrText(res))}`;
      const b = $('#adm-set-save'); if (b) b.disabled = false;
      return;
    }
    // Ricarica i valori dal server dopo il save (fonte di verità).
    await loadAdmSettings();
    const m = $('#adm-set-msg');
    if (m) m.textContent = `✔ Impostazioni salvate (${Object.keys(patch).length}).`;
  }

  // ------------------------------------------------------------- export CSV
  // Se ci sono righe selezionate (checkbox) il CSV contiene SOLO quelle;
  // altrimenti l'intera vista corrente filtrata (comportamento storico).
  function exportCsv() {
    const v = VIEWS[state.view];
    if (!v || !v.rows || !v.cols) return;
    const rows = exportRows();
    const cols = v.cols();
    const cell = (x) => {
      const s = String(x ?? '');
      return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [
          [...cols.map((c) => c.label), 'Preferito', 'Visitato', 'Portale', 'Link annuncio'].map(cell).join(';'),
          ...rows.map((a) => [...cols.map((c) => c.sortVal(a)), isPreferito(a) ? 'S' : '', isVisitato(a) ? 'S' : '', portalName(a.portale), a.url].map(cell).join(';')),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `radar-${state.portal}-${state.view}${selectionCount() ? '-selezione' : ''}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
  $('#btn-csv').addEventListener('click', exportCsv);
  // Apre solo gli annunci senza selezione umana, dalla selezione di righe
  // (anche di altre viste, D34) o, senza selezione, dalla vista corrente.
  // Tetto 25 schede per clic: oltre, Chrome strozza i popup e il browser soffre.
  const OPEN_ADS_MAX = 25;
  let openAdsCursor = 0; // riprende da dove era rimasto tra un clic e l'altro
  let openAdsSig = '';   // insieme di URL corrente: se cambia, si riparte da zero
  // Chrome di default consente UN popup per gesto e blocca i successivi: senza
  // permesso l'utente vede aprirsi una sola scheda. Con permesso («Consenti
  // sempre i popup») le apre tutte. NB: window.open con 'noopener' restituisce
  // SEMPRE null (spec) anche in caso di successo, quindi si apre senza e si
  // annulla subito win.opener (stessa sicurezza, ritorno affidabile per il
  // rilevamento del blocco). Il cursore avanza solo delle schede davvero
  // aperte: «riprova» riprende dalle rimanenti.
  function openAdsToast(msg, howLong = 14000) {
    let el = $('#ads-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ads-toast';
      el.className = 'marks-sync'; // stesse sembianze del banner sync
      document.body.appendChild(el);
    }
    el.innerHTML = msg;
    clearTimeout(el._t);
    el._t = setTimeout(() => el.remove(), howLong);
  }
  function openSelectedAds() {
    const rows = (selectionCount() ? selectedAdsAll() : currentRows()).filter((a) => !haSelezioneUmana(a) && !nonDisponibile(a));
    const urls = [...new Set(rows.map((a) => a.urlOrigine || a.url).filter((u) => /^https?:\/\//i.test(String(u || ''))))];
    if (!urls.length) {
      openAdsToast('Nessun annuncio da valutare con un link disponibile.');
      return;
    }
    const sig = urls.join('|');
    if (sig !== openAdsSig) { openAdsSig = sig; openAdsCursor = 0; }
    const batch = urls.slice(openAdsCursor, openAdsCursor + OPEN_ADS_MAX);
    let opened = 0;
    for (const u of batch) {
      const w = window.open(u, '_blank');
      if (!w) break; // Chrome blocca in ordine: inutile insistere sulle altre
      try { w.opener = null; } catch { /* noopener-equivalente */ }
      opened += 1;
    }
    const blocked = batch.length - opened;
    openAdsCursor += opened;
    const rest = urls.length - openAdsCursor;
    const btn = $('#btn-open-ads');
    if (btn) {
      const orig = '🔗 Apri da valutare';
      btn.textContent = rest > 0 ? `🔗 Aperte ${openAdsCursor}/${urls.length} — next ${Math.min(rest, OPEN_ADS_MAX)}` : `🔗 Aperte ${urls.length}`;
      clearTimeout(btn._resetTimer);
      btn._resetTimer = setTimeout(() => {
        btn._resetTimer = null;
        btn.textContent = orig;
        updateSelUi(currentRows());
      }, 5000);
    }
    if (blocked > 0) {
      openAdsToast(`⚠ Chrome ha bloccato ${blocked} schede su ${batch.length}: senza permesso apre un solo popup per clic. Nella barra degli indirizzi clicca l'icona «popup bloccato» → <b>Consenti sempre i popup da questo sito</b> → poi ripremi 🔗 per aprire le ${blocked} rimanenti.`);
    } else if (rest <= 0) {
      openAdsCursor = 0; // giro completo: il prossimo clic riparte
    }
  }
  $('#btn-open-ads')?.addEventListener('click', openSelectedAds);
  // Toolbar selezione: ✕ azzera e ri-renderizza (checkbox e righe si riallineano).
  const btnSelClear = $('#btn-sel-clear');
  if (btnSelClear) btnSelClear.addEventListener('click', () => { clearSelection(); render(); });
  const chkScarti = $('#chk-scarti');
  if (chkScarti) chkScarti.addEventListener('change', () => { state.mostraScarti = chkScarti.checked; render(); });

  // Vista Mappa: A6, il pulsante "← Dashboard" nell'overlay era ridondante con
  // la topbar (che resta fissa e visibile in map-mode) e occupava spazio sopra
  // la mappa. L'uscita vive ora in #map-exit (title-row) + tasto Esc.
  const mapExit = $('#map-exit');
  if (mapExit) mapExit.addEventListener('click', () => {
    state.view = state.profile ? 'profSel' : 'dashboard';
    state.expanded = null;
    render();
  });

  // Selettore tema (6 palette chiaro→scuro, persistite da theme.js).
  const temaSel = $('#f-tema');
  if (window.RADAR_THEMES && temaSel) {
    temaSel.innerHTML = window.RADAR_THEMES.list
      .map((t) => `<option value="${t.id}">${t.icon} ${t.label}</option>`).join('');
    temaSel.value = window.RADAR_THEMES.current();
    temaSel.addEventListener('change', () => window.RADAR_THEMES.apply(temaSel.value));
  }

  // Dimensione del testo (font.js): stessa meccanica del tema, scala in --fs.
  const fontSel = $('#f-font');
  if (window.RADAR_FONT && fontSel) {
    fontSel.innerHTML = window.RADAR_FONT.options();
    fontSel.value = String(window.RADAR_FONT.current());
    fontSel.addEventListener('change', () => window.RADAR_FONT.apply(fontSel.value));
  }

  // Debounce: la ricerca ri-renderizza l'intera tabella, non a ogni tasto.
  let qTimer = null;
  $('#q').addEventListener('input', () => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { qTimer = null; render(); }, 130);
  });
  // D48: il pulsante si accende solo se il gemello UMD è stato caricato (la
  // pagina deve restare usabile anche se dup-core.js manca dal build).
  const btnDupSearch = $('#btn-dup-search');
  if (btnDupSearch) {
    if (DUP) {
      btnDupSearch.classList.remove('hidden');
      btnDupSearch.addEventListener('click', () => dupSearchOpen());
    } else {
      btnDupSearch.remove();
    }
  }
  // Chiusura del modale: X, click sullo sfondo, Escape. `Escape` è già usato
  // dal modale CRM ma le due funzioni sono indipendenti (ognuna agisce solo se
  // il proprio modale è aperto).
  const dupModalEl = $('#dup-modal');
  if (dupModalEl) {
    $('#dup-close')?.addEventListener('click', () => dupSearchClose());
    dupModalEl.addEventListener('click', (ev) => { if (ev.target === dupModalEl) dupSearchClose(); });
    document.addEventListener('keydown', (ev) => {
      if (dupModalEl.classList.contains('hidden')) return;
      if (ev.key === 'Escape') { ev.stopImmediatePropagation(); dupSearchClose(); }
      if (ev.key === 'Tab') {
        const controls = [...dupModalEl.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), summary')].filter((el) => el.getClientRects().length);
        const first = controls[0], last = controls.at(-1);
        if (!dupModalEl.contains(document.activeElement)) { ev.preventDefault(); first?.focus(); return; }
        if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last?.focus(); }
        else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first?.focus(); }
      }
    });
  }
  for (const id of ['#f-zona', '#f-stato']) $(id).addEventListener('change', () => render());
  $('#f-extra').addEventListener('change', () => { state.extra = $('#f-extra').value; render(); });

  // B7: popover dei filtri — badge con il numero di filtri attivi, chiusura su
  // click esterno o Esc. I <select> restano nel DOM: currentRows() e syncHash()
  // li leggono direttamente, quindi nasconderli a popover chiuso non li rompe.
  const fPop = $('#f-pop');
  const fPopSum = $('#f-pop-sum');
  function updateFilterBadge() {
    if (!fPopSum) return;
    const n = ['#f-zona', '#f-stato', '#f-extra'].filter((id) => $(id) && $(id).value && !$(id).classList.contains('hidden')).length;
    fPopSum.textContent = n ? `⚙ Filtri ${n}` : '⚙ Filtri';
  }
  if (fPop) {
    document.addEventListener('click', (ev) => {
      if (fPop.open && !fPop.contains(ev.target)) fPop.open = false;
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && fPop.open) { fPop.open = false; ev.stopPropagation(); }
    }, true);
  }

  // ------------------------------------------------------------- drawer mobile
  // Ridimensionamento sidebar desktop, con valore ricordato nel browser.
  const sidebar = document.querySelector('.sidebar');
  const sidebarResizer = $('#sidebar-resizer');
  const SIDEBAR_WIDTH_LS = 'radar-sidebar-width';
  const setSidebarWidth = (value, save = true) => {
    if (!sidebar) return;
    const width = Math.max(180, Math.min(480, Math.round(value)));
    sidebar.style.setProperty('--sidebar-width', `${width}px`);
    if (sidebarResizer) sidebarResizer.setAttribute('aria-valuenow', String(width));
    if (save) { try { localStorage.setItem(SIDEBAR_WIDTH_LS, String(width)); } catch { /* storage negato */ } }
  };
  try {
    const storedWidth = Number(localStorage.getItem(SIDEBAR_WIDTH_LS));
    if (storedWidth) setSidebarWidth(storedWidth, false);
  } catch { /* storage negato */ }
  if (sidebar && sidebarResizer) {
    let resizingSidebar = false;
    sidebarResizer.addEventListener('pointerdown', (ev) => {
      if (window.matchMedia('(max-width: 760px)').matches) return;
      ev.preventDefault();
      resizingSidebar = true;
      document.body.classList.add('sidebar-resizing');
      setSidebarWidth(ev.clientX, false);
    });
    sidebarResizer.addEventListener('pointermove', (ev) => {
      if (resizingSidebar) setSidebarWidth(ev.clientX, false);
    });
    const finishResize = (ev) => {
      if (!resizingSidebar) return;
      resizingSidebar = false;
      setSidebarWidth(ev.clientX);
      document.body.classList.remove('sidebar-resizing');
    };
    window.addEventListener('pointermove', (ev) => {
      if (resizingSidebar) setSidebarWidth(ev.clientX, false);
    });
    window.addEventListener('pointerup', finishResize);
    window.addEventListener('pointercancel', finishResize);
    sidebarResizer.addEventListener('keydown', (ev) => {
      const current = sidebar.getBoundingClientRect().width;
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
        ev.preventDefault();
        setSidebarWidth(current + (ev.key === 'ArrowRight' ? 10 : -10));
      } else if (ev.key === 'Home') { ev.preventDefault(); setSidebarWidth(180); }
      else if (ev.key === 'End') { ev.preventDefault(); setSidebarWidth(480); }
    });
  }
  function closeNav() {
    document.body.classList.remove('nav-open');
    const t = $('#nav-toggle');
    if (t) t.setAttribute('aria-expanded', 'false');
  }
  const navToggle = $('#nav-toggle');
  if (navToggle) navToggle.addEventListener('click', () => {
    const open = document.body.classList.toggle('nav-open');
    navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  const backdrop = $('#nav-backdrop');
  if (backdrop) backdrop.addEventListener('click', closeNav);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    // Esc con richiesta in corso: prima ferma la richiesta, non chiude il pannello.
    if (chat.busy && chat.ctrl) { chat.ctrl.abort(); return; }
    // Esc in vista Mappa: esce dall'overlay (A6 — sostituisce ← Dashboard).
    if (document.body.classList.contains('map-mode')) {
      state.view = state.profile ? 'profSel' : 'dashboard';
      state.expanded = null;
      render();
      return;
    }
    closeNav(); closeChat();
  });

  // ------------------------------------------------------------- chat assistente
  // Progressive enhancement: funziona solo se il sito è servito da
  // chat-server.mjs (npm run chat). Via file:// o server assente il pannello
  // spiega come attivarla; il resto del sito non dipende dalla chat.
  // Predicate allineato a core/chat-actions.mjs (matchFilter): stessa semantica.
  function chatMatch(a, f) {
    if (f.comune && String(a.comune || '').toLowerCase() !== f.comune.toLowerCase()) return false;
    if (f.zona && !String(a.zona || '').toLowerCase().includes(f.zona.toLowerCase())) return false;
    if (f.prezzoMax != null && !(a.prezzo != null && a.prezzo <= f.prezzoMax)) return false;
    if (f.prezzoMin != null && !(a.prezzo != null && a.prezzo >= f.prezzoMin)) return false;
    if (f.mqMin != null && !(a.superficieMq != null && a.superficieMq >= f.mqMin)) return false;
    if (f.mqMax != null && !(a.superficieMq != null && a.superficieMq <= f.mqMax)) return false;
    if (f.camereMin != null) { const c = a.camere ?? a.camereAI; if (!(c != null && c >= f.camereMin)) return false; }
    if (f.stato && !String(a.stato || '').toLowerCase().includes(f.stato.toLowerCase())) return false;
    if (f.ascensore && !String(a.ascensore || '').toLowerCase().includes(f.ascensore.toLowerCase())) return false;
    if (f.distanzaMaxKm != null && !(a.distanzaKm != null && a.distanzaKm <= f.distanzaMaxKm)) return false;
    if (f.poiMin != null && !(a.poi?.rank != null && a.poi.rank >= f.poiMin)) return false;
    if (f.profilo === 'BIG' && a.esito !== 'Selezionato') return false;
    if (f.profilo === 'SMA' && !(a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato')) return false;
    if (f.profilo === 'FLIP' && !a.flip?.candidato) return false;
    if (f.testo) {
      const hay = `${a.titolo || ''} ${a.descrizione || ''} ${a.zona || ''} ${a.indirizzo || ''} ${a.agenzia || ''}`.toLowerCase();
      if (!f.testo.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    return true;
  }

  const chat = { status: null, history: [], lastResult: null, busy: false, auth: sessionStorage.getItem('radar-chat-auth') || '' };
  // In produzione (Cloudflare) l'INTERO sito è dietro password (cookie firmato
  // impostato dalla pagina di login): se sei qui, il gate è già passato.
  // L'header X-Chat-Auth resta per compatibilità; in locale è innocuo.
  const chatHeaders = () => {
    const h = { 'Content-Type': 'application/json' };
    if (chat.auth) h['X-Chat-Auth'] = chat.auth;
    return h;
  };
  try {
    const saved = JSON.parse(sessionStorage.getItem('radar-chat') || 'null');
    if (saved && Array.isArray(saved.history)) { chat.history = saved.history.slice(-12); chat.lastResult = saved.lastResult || null; }
  } catch { /* sessione nuova */ }
  const saveChat = () => {
    try { sessionStorage.setItem('radar-chat', JSON.stringify({ history: chat.history.slice(-12), lastResult: chat.lastResult })); } catch { /* quota */ }
  };

  function chatMsg(cls, text) {
    const div = document.createElement('div');
    div.className = `chat-msg ${cls}`;
    div.textContent = text;
    $('#chat-log').appendChild(div);
    $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
    return div;
  }

  function chatCard(r) {
    const div = document.createElement('div');
    div.className = 'chat-card';
    const badges = [];
    if (r.roi != null) badges.push(badge(`ROI ${num(r.roi, 1)}%`, r.semaforo || 'info'));
    if (r.scontoNegoziazionePct) badges.push(badge(`NEGOZIAZIONE -${num(r.scontoNegoziazionePct, 1)}%`, 'info'));
    if (r.nuovo) badges.push(badge('NUOVO', 'verde'));
    if (r.ribassatoOggi) badges.push(badge('RIBASSATO', 'giallo'));
    div.innerHTML = `<div class="t"><span>${esc(r.zona || r.comune)} — ${esc(shortId(r.id))}</span><span class="p">${eur(r.prezzo)}</span></div>
      <div class="d">${num(r.mq)} m² · ${r.camere != null ? num(r.camere) + ' camere · ' : ''}${esc(r.stato || 'stato n/d')}${r.pmq != null ? ' · ' + num(r.pmq) + ' €/m²' : ''}</div>
      ${badges.length ? `<div class="m">${badges.join(' ')}</div>` : ''}`;
    div.title = 'Apri il dettaglio nella tabella';
    div.addEventListener('click', () => openAdInTable(r.id));
    return div;
  }

  function openAdInTable(id) {
    const a = (D.global?.ads || []).find((x) => String(x.id) === String(id));
    if (!a) return;
    state.portal = 'global';
    state.profile = '';
    state.view = 'tutti';
    state.chatFilter = null; state.chatRank = null;
    state.sortKey = null;
    state.expanded = String(id);
    $('#q').value = String(id);
    render();
    if (window.innerWidth <= 760) closeChat();
    const row = [...document.querySelectorAll('#tbl tbody tr.row')].find((tr) => tr.textContent.includes(shortId(id)));
    if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  // Applica l'azione del server anche alla tabella (oltre che in chat).
  function applyChatAction(res) {
    if (res.action === 'lookup') {
      // D45 — il lookup risolve UN annuncio, anche fuori lista operativa: in
      // quel caso la tabella del flip non può contenerlo (comune/affitto/stato),
      // quindi non si naviga: la scheda in chat riporta i dati reali del dataset.
      if (res.fuoriLista || !res.rows?.length) return;
      openAdInTable(res.rows[0].id);
      return;
    }
    if (res.action === 'filter' && res.filtro) {
      state.portal = 'global';
      state.profile = '';
      state.view = 'tutti';
      state.sortKey = null;
      state.expanded = null;
      state.chatRank = null;
      state.chatFilter = res.filtro;
      $('#q').value = '';
      render();
    } else if (res.action === 'rank' && res.rows?.length) {
      state.portal = 'global';
      state.profile = '';
      state.view = 'tutti';
      state.expanded = null;
      state.sortKey = null;
      state.chatFilter = res.filtro && Object.keys(res.filtro).length ? res.filtro : null;
      // Ordine della classifica per id; currentRows lo rispetta finché attivo.
      state.chatRank = new Map(res.rows.map((r, i) => [String(r.id), i]));
      $('#q').value = '';
      render();
    }
  }

  // Scheda del lookup per URL (D45): link risolto + fonte del match + nota se
  // l'annuncio è fuori dalla lista operativa del flip.
  function chatLookupCard(res) {
    const r = res.rows[0];
    const m = res.matched || {};
    const div = document.createElement('div');
    div.className = 'chat-card';
    const badges = [];
    if (m.tipo === 'fonte' && m.portale) badges.push(badge(`fonte ${m.portale}`, 'info'));
    if (res.fuoriLista) badges.push(badge('fuori lista', 'giallo'));
    const link = m.url && /^https?:\/\//i.test(m.url)
      ? ` · <a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">apri la fonte</a>`
      : '';
    div.innerHTML = `<div class="t"><span>${esc(r.zona || r.comune)} — ${esc(shortId(r.id))}</span><span class="p">${eur(r.prezzo)}</span></div>
      <div class="d">${num(r.mq)} m² · ${r.camere != null ? num(r.camere) + ' camere · ' : ''}${esc(r.stato || 'stato n/d')}${r.pmq != null ? ' · ' + num(r.pmq) + ' €/m²' : ''}</div>
      <div class="d">Trovato tramite ${esc(m.tipo === 'fonte' ? 'una fonte' : "l'URL principale")}${m.id ? ` ${esc(shortId(m.id))}` : ''}${link}</div>
      ${badges.length ? `<div class="m">${badges.join(' ')}</div>` : ''}
      ${res.fuoriLista ? `<div class="m motiv">${esc(res.motivoFuoriLista || 'fuori dalla lista operativa')}</div>` : ''}`;
    div.title = res.fuoriLista ? 'Annuncio fuori dalla lista operativa del flip' : 'Apri il dettaglio nella tabella';
    div.addEventListener('click', (e) => {
      if (e.target.closest('a')) return; // il link alla fonte si apre in una nuova scheda
      if (!res.fuoriLista) openAdInTable(r.id);
    });
    return div;
  }

  function renderChatResult(res) {
    if (res.action === 'lookup') {
      if (res.commento) chatMsg('bot', res.commento);
      if (res.rows?.length) {
        const wrap = document.createElement('div');
        wrap.className = 'chat-cards';
        wrap.appendChild(chatLookupCard(res));
        $('#chat-log').appendChild(wrap);
      }
      $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
      return;
    }
    const label = res.action === 'filter' ? 'Filtro' : res.action === 'rank' ? `Classifica (${res.criterio})` : res.action === 'compare' ? 'Confronto' : 'Annunci';
    if (res.action !== 'clarify' && res.action !== 'answer') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-action';
      btn.textContent = `⚡ ${label} applicato alla tabella — ${res.totale} risultat${res.totale === 1 ? 'o' : 'i'}`;
      btn.addEventListener('click', () => applyChatAction(res));
      $('#chat-log').appendChild(btn);
    }
    if (res.commento) chatMsg('bot', res.commento);
    if (res.rows?.length) {
      const wrap = document.createElement('div');
      wrap.className = 'chat-cards';
      for (const r of res.rows.slice(0, 10)) wrap.appendChild(chatCard(r));
      if (res.totale > 10) {
        const more = document.createElement('button');
        more.type = 'button'; more.className = 'chat-action';
        more.textContent = `… altri ${res.totale - 10}: apri la tabella`;
        more.addEventListener('click', () => applyChatAction(res));
        wrap.appendChild(more);
      }
      $('#chat-log').appendChild(wrap);
    }
    if (res.missing?.length) chatMsg('err', `ID non trovati tra i candidati: ${res.missing.join(', ')}`);
    $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
  }

  // Durante l'attesa il bottone invio diventa STOP (■): abort della richiesta.
  function setChatBusy(busy) {
    chat.busy = busy;
    const btn = $('#chat-send');
    btn.disabled = false;
    btn.textContent = busy ? '■' : '➤';
    setButtonProgress(btn, busy);
    $('#chat-chips').querySelectorAll('button').forEach((chip) => { chip.disabled = busy; });
    btn.classList.toggle('stop', busy);
    btn.setAttribute('aria-label', busy ? 'Ferma la richiesta' : 'Invia');
    btn.title = busy ? 'Ferma la richiesta in corso' : '';
  }

  async function sendChat(text) {
    if (chat.busy || !text.trim()) return;
    if (!chat.status?.enabled) { chatMsg('err', 'Chat non attiva: avvia il server con «npm run chat» e apri http://localhost:8787.'); return; }
    setChatBusy(true);
    chat.ctrl = new AbortController();
    chatMsg('user', text);
    chat.history.push({ role: 'user', content: text });
    const wait = chatMsg('bot wait', 'Sto cercando… (■ per fermare)');
    wait.classList.add('busy');
    try {
      backendHud.begin();
      let resp, res;
      try {
        resp = await fetch('/api/chat', {
          method: 'POST',
          headers: chatHeaders(),
          body: JSON.stringify({ messages: chat.history.slice(-12), lastResult: chat.lastResult }),
          signal: chat.ctrl.signal,
        });
        res = await resp.json();
      } finally { backendHud.end(); }
      wait.remove();
      if (resp.status === 401) {
        chat.history.pop();
        chat.auth = '';
        sessionStorage.removeItem('radar-chat-auth');
        chatMsg('err', 'Accesso scaduto: ricarica la pagina e reinserisci la password del sito.');
      } else if (!resp.ok) {
        chat.history.pop();
        chatMsg('err', res.error || `Errore ${resp.status}`);
      } else {
        renderChatResult(res);
        chat.history.push({ role: 'assistant', content: res.commento || '' });
        chat.lastResult = {
          action: res.action, filtro: res.filtro, criterio: res.criterio, totale: res.totale,
          rows: (res.rows || []).slice(0, 12),
          // D45 — contesto del lookup per i follow-up ("confrontalo con…").
          url: res.url || null, matched: res.matched || null,
          fuoriLista: res.fuoriLista || false, motivoFuoriLista: res.motivoFuoriLista || '',
        };
        if (res.action === 'filter' || res.action === 'lookup' || (res.action === 'rank' && res.rows?.length)) applyChatAction(res);
        saveChat();
      }
    } catch (e) {
      wait.remove();
      if (e.name === 'AbortError') {
        // Stop dell'utente: la domanda resta in history ma senza risposta;
        // la rimuovo per non confondere il turno successivo del modello.
        chat.history.pop();
        chatMsg('bot wait', '⏹ Richiesta fermata.');
      } else {
        chatMsg('err', `Server chat non raggiungibile: ${e.message}. Avvia «npm run chat».`);
      }
    } finally {
      chat.ctrl = null;
      setChatBusy(false);
      $('#chat-chips').innerHTML = '';
      $('#chat-input').focus();
    }
  }

  function openChat() {
    document.body.classList.add('chat-open');
    $('#btn-chat').classList.add('active');
    $('#btn-chat').setAttribute('aria-expanded', 'true');
    $('#chat-input').focus();
  }
  function closeChat() {
    document.body.classList.remove('chat-open');
    $('#btn-chat').classList.remove('active');
    $('#btn-chat').setAttribute('aria-expanded', 'false');
  }
  // Ridimensionamento col trascinamento del bordo sinistro (persistito).
  const CHAT_MIN_W = 300;
  const chatMaxW = () => Math.round(window.innerWidth * 0.94);
  const setChatWidth = (px, save) => {
    const w = Math.min(chatMaxW(), Math.max(CHAT_MIN_W, Math.round(px)));
    $('#chat-panel').style.setProperty('--chat-w', w + 'px');
    if (save) { try { localStorage.setItem('radar-chat-w', String(w)); } catch { /* quota */ } }
    return w;
  };
  try {
    const savedW = parseInt(localStorage.getItem('radar-chat-w'), 10);
    if (savedW) setChatWidth(savedW, false);
  } catch { /* storage assente */ }
  const resizer = $('#chat-resizer');
  let dragStartX = 0, dragStartW = 0;
  resizer.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    dragStartX = e.clientX;
    dragStartW = $('#chat-panel').getBoundingClientRect().width;
    document.body.classList.add('chat-resizing');
    resizer.setPointerCapture(e.pointerId);
  });
  resizer.addEventListener('pointermove', (e) => {
    if (!document.body.classList.contains('chat-resizing')) return;
    setChatWidth(dragStartW + (dragStartX - e.clientX), false);
  });
  const endDrag = (e) => {
    if (!document.body.classList.contains('chat-resizing')) return;
    document.body.classList.remove('chat-resizing');
    try { resizer.releasePointerCapture(e.pointerId); } catch { /* già rilasciato */ }
    setChatWidth($('#chat-panel').getBoundingClientRect().width, true);
  };
  resizer.addEventListener('pointerup', endDrag);
  resizer.addEventListener('pointercancel', endDrag);
  resizer.addEventListener('dblclick', () => setChatWidth(380, true));
  // Accessibilità: frecce quando il separatore ha il focus (passo 20px).
  resizer.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const w = $('#chat-panel').getBoundingClientRect().width;
    setChatWidth(w + (e.key === 'ArrowLeft' ? 20 : -20), true);
  });
  window.addEventListener('resize', () => {
    const w = $('#chat-panel').getBoundingClientRect().width;
    if (w > chatMaxW()) setChatWidth(chatMaxW(), false);
  });

  $('#btn-chat').addEventListener('click', () => document.body.classList.contains('chat-open') ? closeChat() : openChat());
  $('#chat-close').addEventListener('click', closeChat);
  $('#chat-backdrop').addEventListener('click', closeChat);
  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (chat.busy) { if (chat.ctrl) chat.ctrl.abort(); return; }
    const v = $('#chat-input').value.trim();
    $('#chat-input').value = '';
    sendChat(v);
  });

  async function initChat() {
    const chips = ['I 5 migliori per ROI', 'Trilocali a San Lazzaro sotto 150k', 'I più negoziabili', 'Novità di oggi'];
    try {
      backendHud.begin();
      let resp;
      try {
        resp = await fetch('/api/chat/status', { headers: chatHeaders() });
        // 401 = cookie di sito scaduto o assente: il gate ora copre tutto il sito,
        // quindi basta ricaricare la pagina per riavere la pagina di login.
        if (resp.status === 401) {
          chat.auth = '';
          sessionStorage.removeItem('radar-chat-auth');
          chat.status = { enabled: false, authErrata: true };
        } else if (resp.ok) chat.status = await resp.json();
        else chat.status = { enabled: false };
      } finally { backendHud.end(); }
    } catch { chat.status = { enabled: false }; }
    if (chat.status.enabled) {
      $('#chat-model').textContent = `${chat.status.provider} · ${chat.status.model}`;
      if (!chat.history.length) {
        chatMsg('bot', 'Ciao! Cerca tra i candidati del radar in linguaggio naturale: filtri, classifiche, confronti e domande sugli annunci. Puoi anche incollare il link di un annuncio per individuarlo nel dataset. I risultati si applicano anche alla tabella.');
      } else {
        for (const m of chat.history) chatMsg(m.role === 'user' ? 'user' : 'bot', m.content);
      }
      $('#chat-chips').innerHTML = chips.map((c) => `<button type="button">${esc(c)}</button>`).join('');
      $('#chat-chips').querySelectorAll('button').forEach((b) => bindBackendClick(b, () => sendChat(b.textContent)));
    } else {
      $('#chat-model').textContent = 'non attiva';
      if (chat.status?.authErrata) {
        chatMsg('bot', 'Accesso al sito scaduto: ricarica la pagina e reinserisci la password.');
      } else {
        const online = location.hostname.endsWith('.pages.dev') || location.protocol === 'https:';
        const why = chat.status?.datiOk === false ? 'Dati del sito mancanti: esegui «node build-site.mjs».'
          : chat.status?.provider ? `LLM non configurato (${chat.status.provider}): ${online ? 'imposta il secret AI_API_KEY sul progetto Cloudflare.' : 'vedi ai-config.json / core/ai-config.mjs.'}`
          : online ? 'La chat online non è configurata su questo progetto.' : 'Il sito è aperto come file statico o il server chat non è attivo.';
        chatMsg('bot', online
          ? `Chat non disponibile.\n\n${why}\n\nIl resto del sito funziona normalmente anche senza chat.`
          : `La chat richiede il server locale.\n\n${why}\n\n1. Avvia: npm run chat\n2. Apri: http://localhost:8787\n\nIl resto del sito funziona normalmente anche senza chat.`);
      }
      $('#chat-input').disabled = true;
      $('#chat-send').disabled = true;
    }
  }
  initChat();

  // Avvio: l'URL decide la vista (preferito/link condiviso), altrimenti dashboard.
  if (!applyHash(location.hash)) {
    render();
    lastHash = location.hash;
    lastMainKey = mainKeyOf();
  }
  // Registri azioni da D1 (D33): appena arrivano (ed eventuale migrazione dai
  // vecchi localStorage) si ri-renderizza con lo stato autorevole del server.
  loadMarks();
  // Pipeline trattative (D38): caricamento indipendente dai marks; offline
  // degrada con grazia (avviso inline nel dettaglio, vista pipeline vuota).
  loadPipeline();
})();
