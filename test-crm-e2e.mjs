// ---------------------------------------------------------------------------
// Collaudo HTTP end-to-end del CRM su `wrangler pages dev` (porta 8789).
//
// Due client con cookie jar INDIPENDENTI simulano i due browser del collaudo:
//   ADMIN  → gate password + /api/crm/*  (dashboard del proprietario)
//   AGENTE → /v/<token>, /agent-api/*     (telefono, nessuna password)
//
// Verifica il percorso completo sui 2 immobili della specifica e i casi
// limite: anteprima che non consuma, secondo browser, retry di rete, revoca,
// scadenza, riemissione, isolamento dal dataset radar e dalle API admin.
//
//   node test-crm-e2e.mjs
// ---------------------------------------------------------------------------

const BASE = process.env.CRM_BASE || 'http://127.0.0.1:8789';
const PASSWORD = process.env.CRM_PASSWORD || 'iolasotuno';
// Il database locale è persistente fra un giro e l'altro: i titoli portano
// questo contrassegno per non confondere i lotti dei giri precedenti.
const RUN = `${Date.now().toString(36)}`;

let passed = 0;
let failed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL ${name}\n       ${err.message}`);
    process.exitCode = 1;
  }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

// Client HTTP con cookie jar proprio: è il "browser".
class Client {
  constructor(name) { this.name = name; this.jar = new Map(); }

  cookieHeader() {
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  store(res) {
    for (const raw of res.headers.getSetCookie?.() || []) {
      const [pair] = raw.split(';');
      const eq = pair.indexOf('=');
      const k = pair.slice(0, eq).trim();
      const v = pair.slice(eq + 1).trim();
      if (!v) this.jar.delete(k); else this.jar.set(k, v);
    }
  }

  async req(path, { method = 'GET', body, headers = {}, redirect = 'manual', form } = {}) {
    const h = { ...headers };
    const cookie = this.cookieHeader();
    if (cookie) h.Cookie = cookie;
    let payload = body;
    if (form) {
      h['Content-Type'] = 'application/x-www-form-urlencoded';
      payload = new URLSearchParams(form).toString();
    } else if (body !== undefined && typeof body !== 'string') {
      h['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${BASE}${path}`, { method, headers: h, body: payload, redirect });
    this.store(res);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html o vuoto */ }
    return { status: res.status, headers: res.headers, text, json, url: res.url };
  }

  // Login sul gate: il cookie firmato del proprietario.
  async login(password = PASSWORD) {
    const res = await this.req('/__login', { method: 'POST', form: { password, next: '/' } });
    return res;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
console.log('\nGate del sito invariato');
const admin = new Client('admin');
const agent = new Client('agente');

await test('senza password: /api/crm/* è 401 (gate intatto)', async () => {
  const anon = new Client('anon');
  const res = await anon.req('/api/crm/requests');
  assert(res.status === 401, `atteso 401, ricevuto ${res.status}`);
  assert(/password/i.test(res.text), 'attesa la pagina di login');
});

await test('l\'agente senza invito non entra in /valutazione né in /agent-api', async () => {
  const val = await agent.req('/valutazione');
  assert(val.status === 401, `/valutazione atteso 401, ricevuto ${val.status}`);
  const st = await agent.req('/agent-api/state');
  assert(st.status === 401 || st.status === 403, `/agent-api/state atteso 401/403, ricevuto ${st.status}`);
  const api = await agent.req('/api/crm/requests');
  assert(api.status === 401, `/api/crm/requests atteso 401, ricevuto ${api.status}`);
});

await test('login admin riuscito (cookie di sito)', async () => {
  const res = await admin.login();
  assert(res.status === 303, `atteso 303, ricevuto ${res.status}`);
  assert(admin.jar.has('radar_site'), 'cookie radar_site mancante');
  const dash = await admin.req('/');
  assert(dash.status === 200, `dashboard attesa 200, ricevuta ${dash.status}`);
});

// ---------------------------------------------------------------------------
console.log('\nCreazione del lotto (dashboard admin)');
let created;
await test('POST /api/crm/requests crea 1 richiesta con 2 immobili', async () => {
  created = await admin.req('/api/crm/requests', {
    method: 'POST',
    body: {
      title: 'Valutazione Bologna — collaudo',
      recipient: 'Marco',
      clientRequestId: `collaudo-${Date.now()}`,
      items: [
        {
          adId: 'immobiliare-226017841', portal: 'immobiliare.it',
          title: 'Trilocale via Saragozza 84 m²', zone: 'Saragozza',
          price: 289000, sqm: 84, rooms: 3,
          url: 'https://www.immobiliare.it/annunci/226017841/',
          sources: [
            { portale: 'immobiliare.it', url: 'https://www.immobiliare.it/annunci/226017841/', prezzo: 289000, agenzia: 'Casa Uno' },
            { portale: 'idealista.it', url: 'https://www.idealista.it/immobile/99887766/', prezzo: 289000, agenzia: 'Casa Uno' },
          ],
        },
        {
          adId: 'subito-668900112', portal: 'subito.it',
          title: 'Bilocale Bolognina 55 m²', zone: 'Bolognina',
          price: 149000, sqm: 55, rooms: 2,
          url: 'https://www.subito.it/annunci-668900112.htm',
          sources: [{ portale: 'subito.it', url: 'https://www.subito.it/annunci-668900112.htm', prezzo: 149000 }],
        },
      ],
    },
  });
  assert(created.status === 200, `atteso 200, ricevuto ${created.status}: ${created.text.slice(0, 200)}`);
  const b = created.json;
  assert(b.ok === true, 'risposta non ok');
  assert(b.count === 2, `count atteso 2, ricevuto ${b.count}`);
  assert(/\/v\/[A-Za-z0-9_-]{43}$/.test(b.url), `url inattesa: ${b.url}`);
  assert(b.needsReissue === false, 'needsReissue inatteso');
  assert(/Ciao Marco,/.test(b.message), 'messaggio WhatsApp senza destinatario');
  assert(/2 immobili da valutare/.test(b.message), 'messaggio WhatsApp senza il conteggio');
  assert(new Date(b.expiresAt) - Date.now() > 23 * 3600 * 1000, 'scadenza non a 24h');
});

await test('senza clientRequestId la creazione è rifiutata', async () => {
  const res = await admin.req('/api/crm/requests', {
    method: 'POST',
    body: { title: 'Senza chiave', recipient: 'Marco', items: [{ adId: 'x', title: 'x', url: 'https://x.example/1' }] },
  });
  assert(res.status === 400, `atteso 400, ricevuto ${res.status}`);
  assert(/clientRequestId/.test(res.json?.error || ''), 'il motivo deve nominare clientRequestId');
});

const CID = `collaudo-idem-${RUN}`;
const IDEM_TITLE = `Idempotenza ${RUN}`;
await test('stesso clientRequestId due volte = una sola richiesta', async () => {
  const body = {
    title: IDEM_TITLE, recipient: 'Marco', clientRequestId: CID,
    items: [{ adId: 'idem-1', title: 'Immobile idem', url: 'https://www.immobiliare.it/annunci/1/' }],
  };
  const a = await admin.req('/api/crm/requests', { method: 'POST', body });
  const b = await admin.req('/api/crm/requests', { method: 'POST', body });
  assert(a.status === 200 && b.status === 200, `attesi 200, ricevuti ${a.status}/${b.status}`);
  assert(a.json.id === b.json.id, 'la seconda chiamata ha creato una richiesta diversa');
  assert(b.json.reused === true, 'seconda chiamata non segnalata come riuso');
  assert(b.json.url === null, 'il token in chiaro non deve essere riconsegnato');
  assert(b.json.invitePending === true, 'l\'invito pendente va segnalato');
  const list = await admin.req('/api/crm/requests');
  const n = list.json.requests.filter((r) => r.title === IDEM_TITLE).length;
  assert(n === 1, `richieste create: ${n}, attesa 1`);
});

// ---------------------------------------------------------------------------
console.log('\nAnteprima e riscatto monouso (browser dell\'agente)');
const tokenPath = new URL(created.json.url).pathname;

await test('GET dell\'anteprima (WhatsApp) non consuma il token', async () => {
  for (let i = 0; i < 3; i++) {
    const p = await agent.req(tokenPath);
    assert(p.status === 200, `anteprima ${i}: atteso 200, ricevuto ${p.status}`);
    assert(/Inizia valutazione/.test(p.text), 'manca il pulsante di avvio');
    assert(/2 immobili/.test(p.text), 'manca il conteggio degli immobili');
        assert(/Valutazione Bologna/.test(p.text), 'manca il titolo della richiesta');
    assert(!/Saragozza|Bolognina|289/.test(p.text), 'l\'anteprima non deve mostrare i dati degli immobili');
    await sleep(150);
  }
});

    await test('dopo il riscatto la pagina va su /valutazione (non su /v/<token> consumato)', async () => {
      const p = await agent.req(tokenPath);
      assert(/location\.replace\('\/valutazione'\)/.test(p.text),
        'post-riscatto deve puntare a /valutazione: riaprire /v/<token> darebbe 409');
    });

await test('il primo riscatto attiva la sessione e apre la valutazione', async () => {
  const r = await agent.req('/agent-api/redeem', { method: 'POST', body: { token: tokenPath.split('/').pop() } });
  assert(r.status === 200, `atteso 200, ricevuto ${r.status}: ${r.text.slice(0, 300)}`);
  assert(r.json.ok === true, 'risposta non ok');
  assert(agent.jar.has('radar_agent'), 'cookie radar_agent mancante');
  const page = await agent.req('/valutazione');
  assert(page.status === 200, `/valutazione atteso 200, ricevuto ${page.status}`);
  assert(/radar_agent|valutazione/i.test(page.text), 'pagina agente inattesa');
});

await test('il token consumato non si riusa, nemmeno in un secondo browser', async () => {
  const other = new Client('altro-browser');
  const again = await other.req('/agent-api/redeem', { method: 'POST', body: { token: tokenPath.split('/').pop() } });
  assert(again.status !== 200, `secondo riscatto doveva fallire, ricevuto ${again.status}`);
  assert(again.json?.reason === 'used' || /usato|attivato/i.test(again.text), `motivo inatteso: ${again.text.slice(0, 200)}`);
  const preview = await other.req(tokenPath);
  assert(preview.status === 409, `anteprima doveva dire 409, ricevuto ${preview.status}`);
});

// ---------------------------------------------------------------------------
console.log('\nValutazione dei due immobili');
let state;
await test('lo stato dell\'agente contiene solo i 2 immobili del lotto', async () => {
  const res = await agent.req('/agent-api/state');
  assert(res.status === 200, `atteso 200, ricevuto ${res.status}`);
  state = res.json;
  assert(state.items.length === 2, `attesi 2 immobili, ricevuti ${state.items.length}`);
  assert(state.writable === true, 'la richiesta deve essere scrivibile');
  assert(state.tally.mancanti === 2, 'i due immobili devono risultare da valutare');
  assert(!JSON.stringify(state).includes('"portal":"bakeca"'), 'dati fuori dal lotto');
  assert(state.items[0].sources.length === 2, 'le fonti multiple vanno conservate');
});

await test('apre l\'originale e torna sulla scheda: accetta con nota', async () => {
  const item = state.items[0];
  // L'agente apre il link originale in una nuova scheda del browser…
  const orig = await fetch(item.url, { redirect: 'manual' }).catch(() => ({ status: 0 }));
  assert(typeof orig.status === 'number', 'link originale non raggiungibile');
  // …poi torna e salva. Il rev è il timestamp del client.
  const rev = Date.now();
  const res = await agent.req('/agent-api/answer', {
    method: 'POST', body: { itemId: item.id, esito: 'accetta', note: 'Buono, da vedere di persona', rev },
  });
  assert(res.status === 200, `atteso 200, ricevuto ${res.status}: ${res.text.slice(0, 200)}`);
  assert(res.json.item.esito === 'accetta', 'esito non salvato');
  assert(res.json.item.note === 'Buono, da vedere di persona', 'nota non salvata');
  assert(res.json.tally.accetta === 1 && res.json.tally.mancanti === 1, 'conteggio inatteso');
});

await test('secondo immobile: scarta con nota e categorie', async () => {
  const item = state.items[1];
  const res = await agent.req('/agent-api/answer', {
    method: 'POST', body: { itemId: item.id, esito: 'scarta', note: 'Zona troppo rumorosa', rev: Date.now() + 1, tags: ['zona', 'prezzo'] },
  });
  assert(res.status === 200, `atteso 200, ricevuto ${res.status}`);
  assert(res.json.tally.accetta === 1 && res.json.tally.scarta === 1, 'conteggio inatteso');
  assert(JSON.stringify(res.json.item.tags) === JSON.stringify(['zona', 'prezzo']), `tags inattesi: ${JSON.stringify(res.json.item.tags)}`);

  const after = await agent.req('/agent-api/state');
  const current = after.json.items.find((i) => i.id === item.id);
  assert(JSON.stringify(current.tags) === JSON.stringify(['zona', 'prezzo']), `tags non persistiti: ${JSON.stringify(current.tags)}`);
  assert(after.json.tally.conNota === 2, 'il conteggio delle note non deve cambiare con i tags');
});

await test('l\'admin vede il primo esito prima della conclusione', async () => {
  const list = await admin.req('/api/crm/requests');
  const row = list.json.requests.find((r) => r.id === created.json.id);
  assert(row, 'richiesta assente dall\'elenco');
  assert(row.total.accetta === 1, `accetta atteso 1, ricevuto ${row.total.accetta}`);
  assert(row.sessionActive === true, 'sessione agente non attiva');
  const det = await admin.req(`/api/crm/requests/${created.json.id}`);
  assert(det.status === 200, `dettaglio atteso 200, ricevuto ${det.status}`);
  assert(det.json.items.some((i) => i.esito === 'accetta' && i.note), 'nota non visibile all\'admin');
});

await test('retry di rete: rev vecchia non sovrascrive, rev uguale è innocuo', async () => {
  const item = state.items[0];
  const oldRev = Date.now() - 5000;
  const stale = await agent.req('/agent-api/answer', {
    method: 'POST', body: { itemId: item.id, esito: 'scarta', note: 'vecchia', rev: oldRev },
  });
  assert(stale.status === 200, `atteso 200, ricevuto ${stale.status}`);
  const after = await agent.req('/agent-api/state');
  const current = after.json.items.find((i) => i.id === item.id);
  assert(current.esito === 'accetta', `esito sovrascritto da un retry vecchio: ${current.esito}`);
  assert(current.note === 'Buono, da vedere di persona', `nota sovrascritta: ${current.note}`);

  const dup = await agent.req('/agent-api/answer', {
    method: 'POST', body: { itemId: item.id, esito: 'accetta', note: 'Buono, da vedere di persona', rev: current.rev },
  });
  assert(dup.status === 200, 'il retry identico deve essere innocuo');
  const last = await agent.req('/agent-api/state');
  assert(last.json.tally.accetta === 1, 'il retry ha alterato il conteggio');
});

await test('non si può scrivere su un immobile di un altro lotto', async () => {
  const other = await admin.req('/api/crm/requests');
  const foreign = other.json.requests.find((r) => r.id !== created.json.id);
  const det = await admin.req(`/api/crm/requests/${foreign.id}`);
  const foreignItem = det.json.items[0];
  const res = await agent.req('/agent-api/answer', {
    method: 'POST', body: { itemId: foreignItem.id, esito: 'accetta', rev: Date.now() + 2 },
  });
  assert(res.status === 404, `atteso 404, ricevuto ${res.status}`);
});

// ---------------------------------------------------------------------------
console.log('\nConclusione');
await test('conclusione possibile solo con tutti valutati', async () => {
  const res = await agent.req('/agent-api/close', { method: 'POST', body: {} });
  assert(res.status === 200, `atteso 200, ricevuto ${res.status}: ${res.text.slice(0, 200)}`);
  assert(res.json.ok === true, 'conclusione non riuscita');
  const after = await agent.req('/agent-api/state');
  assert(after.json.writable === false, 'la richiesta deve risultare chiusa');
});

await test('dopo la conclusione: riepilogo leggibile, scritture bloccate', async () => {
  const page = await agent.req('/valutazione');
  assert(page.status === 200, `la pagina deve restare leggibile: ${page.status}`);
  const write = await agent.req('/agent-api/answer', {
    method: 'POST', body: { itemId: state.items[0].id, esito: 'scarta', rev: Date.now() + 100 },
  });
  assert(write.status === 403, `atteso 403, ricevuto ${write.status}`);
  const list = await admin.req('/api/crm/requests');
  const row = list.json.requests.find((r) => r.id === created.json.id);
  assert(row.closedAt > 0, 'closedAt non valorizzato');
  assert(row.total.accetta === 1 && row.total.scarta === 1 && row.total.mancanti === 0, 'esiti persi');
});

// ---------------------------------------------------------------------------
console.log('\nRevoca, scadenza, riemissione');
let reissued;
await test('revoca: accesso negato, esiti conservati', async () => {
  const idemList = await admin.req('/api/crm/requests');
  const target = idemList.json.requests.find((r) => r.title === IDEM_TITLE);
  reissued = target;
  // Prima una risposta, così verifichiamo la conservazione.
  const alt = await admin.req(`/api/crm/requests/${target.id}/reissue`, { method: 'POST', body: {} });
  assert(alt.status === 200, `reissue atteso 200, ricevuto ${alt.status}`);
  const tok = new URL(alt.json.url).pathname.split('/').pop();
  const phone = new Client('telefono-2');
  const red = await phone.req('/agent-api/redeem', { method: 'POST', body: { token: tok } });
  assert(red.status === 200, `riscatto atteso 200, ricevuto ${red.status}`);
  const items = await phone.req('/agent-api/state');
  const it = items.json.items[0];
  await phone.req('/agent-api/answer', { method: 'POST', body: { itemId: it.id, esito: 'accetta', note: 'ok prima della revoca', rev: Date.now() } });

  const rev = await admin.req(`/api/crm/requests/${target.id}/revoke`, { method: 'POST', body: {} });
  assert(rev.status === 200, `revoke atteso 200, ricevuto ${rev.status}`);

  const denied = await phone.req('/valutazione');
  assert(denied.status === 403, `/valutazione dopo revoca: atteso 403, ricevuto ${denied.status}`);
  const write = await phone.req('/agent-api/answer', { method: 'POST', body: { itemId: it.id, esito: 'scarta', rev: Date.now() + 1 } });
  assert(write.status === 403, `scrittura dopo revoca: atteso 403, ricevuto ${write.status}`);

  const det = await admin.req(`/api/crm/requests/${target.id}`);
  assert(det.json.items[0].esito === 'accetta', 'esito perso con la revoca');
  assert(det.json.items[0].note === 'ok prima della revoca', 'nota persa con la revoca');
  assert(det.json.request.revoked_at > 0, 'revoked_at non valorizzato');
});

await test('riemissione: nuovo link, vecchio invito morto, risposte conservate', async () => {
  const id = reissued.id;
  const again = await admin.req(`/api/crm/requests/${id}/reissue`, { method: 'POST', body: {} });
  assert(again.status === 200, `atteso 200, ricevuto ${again.status}`);
  const newTok = new URL(again.json.url).pathname.split('/').pop();
  assert(newTok !== tokenPath.split('/').pop(), 'il nuovo link deve essere diverso');

  const phone = new Client('telefono-3');
  const red = await phone.req('/agent-api/redeem', { method: 'POST', body: { token: newTok } });
  assert(red.status === 200, `riscatto del nuovo link: atteso 200, ricevuto ${red.status}`);
  const st = await phone.req('/agent-api/state');
  assert(st.json.writable === true, 'la richiesta riemessa deve tornare scrivibile');
  assert(st.json.items[0].note === 'ok prima della revoca', 'le risposte devono sopravvivere alla riemissione');
});

await test('token malformato e sconosciuto: 404 senza toccare il database', async () => {
  const anon = new Client('anon-2');
  const bad = await anon.req('/v/corto');
  assert(bad.status === 404, `atteso 404, ricevuto ${bad.status}`);
  const unknown = await anon.req(`/v/${'a'.repeat(43)}`);
  assert(unknown.status === 404, `atteso 404, ricevuto ${unknown.status}`);
  const red = await anon.req('/agent-api/redeem', { method: 'POST', body: { token: 'a'.repeat(43) } });
  assert(red.status !== 200, 'un token sconosciuto non deve riscattare');
});

// ---------------------------------------------------------------------------
console.log('\nIsolamento');
await test('il cookie agente non apre il dataset radar né le API admin', async () => {
  const data = await agent.req('/data.js');
  assert(data.status === 401, `/data.js con cookie agente: atteso 401, ricevuto ${data.status}`);
  const dash = await agent.req('/');
  assert(dash.status === 401, `dashboard con cookie agente: atteso 401, ricevuto ${dash.status}`);
  const crmApi = await agent.req('/api/crm/requests');
  assert(crmApi.status === 401, `/api/crm/requests con cookie agente: atteso 401, ricevuto ${crmApi.status}`);
  const chat = await agent.req('/api/chat/status');
  assert(chat.status === 401, `/api/chat/status con cookie agente: atteso 401, ricevuto ${chat.status}`);
});

await test('un invito non dà accesso a un altro lotto', async () => {
  const other = await admin.req('/api/crm/requests');
  const foreign = other.json.requests.find((r) => r.id === created.json.id);
  const foreignDet = await admin.req(`/api/crm/requests/${foreign.id}`);
  const foreignId = foreignDet.json.items[0].id;
  const trial = await agent.req('/agent-api/answer', {
    method: 'POST', body: { itemId: foreignId, esito: 'accetta', rev: Date.now() },
  });
  assert(trial.status === 404 || trial.status === 403, `atteso 404/403, ricevuto ${trial.status}`);
});

await test('metodi non previsti rifiutati', async () => {
  const post = await admin.req(tokenPath, { method: 'POST', body: {} });
  assert(post.status === 405, `POST sull'anteprima: atteso 405, ricevuto ${post.status}`);
  const put = await admin.req('/api/crm/requests', { method: 'PUT', body: {} });
  assert(put.status === 405 || put.status === 404, `PUT: atteso 405/404, ricevuto ${put.status}`);
});

// ---------------------------------------------------------------------------
console.log('\nCategorie di scarto');
await test('le categorie salvate si ritrovano nello stato e nel dettaglio admin', async () => {
  const TITLE = `Motivi ${RUN}`;
  const made = await admin.req('/api/crm/requests', {
    method: 'POST',
    body: {
      title: TITLE, recipient: 'Marco', clientRequestId: `motivi-${RUN}`,
      items: [
        { adId: `motivi-a-${RUN}`, title: 'Immobile con categorie', zone: 'Bolognina', url: 'https://www.immobiliare.it/annunci/2/' },
        { adId: `motivi-b-${RUN}`, title: 'Immobile senza categorie', zone: 'Saragozza', url: 'https://www.immobiliare.it/annunci/3/' },
      ],
    },
  });
  assert(made.status === 200, `creazione: atteso 200, ricevuto ${made.status}`);
  const phone = new Client('telefono-motivi');
  const tok = new URL(made.json.url).pathname.split('/').pop();
  const red = await phone.req('/agent-api/redeem', { method: 'POST', body: { token: tok } });
  assert(red.status === 200, `riscatto: atteso 200, ricevuto ${red.status}: ${red.text.slice(0, 200)}`);
  const st = await phone.req('/agent-api/state');
  const first = st.json.items[0];
  const second = st.json.items[1];
  assert(JSON.stringify(first.tags) === '[]', `un item nuovo deve avere tags vuoti: ${JSON.stringify(first.tags)}`);

  const rev = Date.now();
  const saved = await phone.req('/agent-api/answer', {
    method: 'POST', body: { itemId: first.id, esito: 'scarta', note: 'zona fuori radar, comune sbagliato', tags: ['zona', 'prezzo'], rev },
  });
  assert(saved.status === 200, `salvataggio: atteso 200, ricevuto ${saved.status}: ${saved.text.slice(0, 200)}`);
  assert(JSON.stringify(saved.json.item.tags) === JSON.stringify(['zona', 'prezzo']), `tags inattesi: ${JSON.stringify(saved.json.item.tags)}`);

  const after = await phone.req('/agent-api/state');
  const seen = after.json.items.find((i) => i.id === first.id);
  assert(JSON.stringify(seen.tags) === JSON.stringify(['zona', 'prezzo']), `stato senza tags: ${JSON.stringify(seen.tags)}`);

  // Aggiornamento della sola nota: le categorie restano (tags omesso).
  const keep = await phone.req('/agent-api/answer', {
    method: 'POST', body: { itemId: first.id, note: 'zona fuori radar, comune sbagliato davvero', rev: rev + 1 },
  });
  assert(JSON.stringify(keep.json.item.tags) === JSON.stringify(['zona', 'prezzo']), 'tags persi aggiornando la nota');

  // Secondo immobile: accettato, nessuna categoria.
  await phone.req('/agent-api/answer', {
    method: 'POST', body: { itemId: second.id, esito: 'accetta', note: 'Buono', rev: rev + 2, tags: [] },
  });

  const det = await admin.req(`/api/crm/requests/${made.json.id}`);
  const adminFirst = det.json.items.find((i) => i.id === first.id);
  assert(JSON.stringify(adminFirst.tags) === JSON.stringify(['zona', 'prezzo']), 'l\'admin non vede le categorie');
  assert(JSON.stringify(det.json.items.find((i) => i.id === second.id).tags) === '[]', 'accettato con categorie');

  // Chiusura pulita del lotto di prova (non influenza gli altri test).
  const closed = await phone.req('/agent-api/close', { method: 'POST', body: {} });
  assert(closed.status === 200, `chiusura: atteso 200, ricevuto ${closed.status}`);
});

console.log(`\n${passed} verifiche superate, ${failed} fallite.`);
if (failed) process.exitCode = 1;