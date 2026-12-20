// Test verifica duplicati: il modulo ESM (core/dedup.mjs) e il gemello browser
// (core/dup-core.js, UMD) devono comportarsi IDENTICAMENTE.
// Uso: node test-dup-core.mjs
//
// La parità non è cosmetica: `similarity` decide le fusioni del build a 0.75,
// mentre il sito la richiama sui gemelli che il build ha già separato. Se le
// due copie divergono, il pannello "possibili duplicati" mostra punteggi che
// il build non avrebbe prodotto — e l'operatore non può più fidarsi.
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';
import * as esm from './core/dedup.mjs';
import * as esmMedia from './core/media-normalize.mjs';

// Il gemello è UMD per il browser: lo eseguo in un contesto con window,
// esattamente come fa index.html (package "type": "module" → niente require).
const sandbox = {};
sandbox.window = sandbox; // nel browser self === window === globalThis
sandbox.self = sandbox;
// `atob` esiste nel browser e il gemello lo usa per decodificare le chiavi
// foto trovit: senza, la sandbox vm non ricostruirebbe l'ambiente reale.
sandbox.atob = (s) => Buffer.from(s, 'base64').toString('binary');
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(new URL('./core/dup-core.js', import.meta.url), 'utf8'), sandbox);
const umd = sandbox.window.RADAR_DUP;
assert.ok(umd && typeof umd.similarity === 'function', 'UMD non espone window.RADAR_DUP');

let n = 0;
const both = (name, fn) => {
  for (const [tag, M] of [['esm', esm], ['umd', umd]]) {
    fn(M);
    n++;
    console.log(`✅ [${tag}] ${name}`);
  }
};

// Annuncio minimo: tutti i campi che `similarity` legge.
const ad = (over = {}) => ({
  id: '1', portale: 'immobiliare', titolo: 'Bilocale via del Milliario 158.000 €',
  comune: 'Bologna', zona: 'Navile', indirizzo: 'Via del Milliario, 12',
  prezzo: 158000, superficieMq: 45, camere: 1, locali: 2, agenzia: 'Tempocasa',
  lat: 44.5100, lon: 11.3400, descrizione: '', ...over,
});

// ---------------------------------------------------------------------------
// primitive: stessa risposta sui casi che il build incontra davvero
// ---------------------------------------------------------------------------
both('norm: minuscole, accenti, via/viale/piazza rimossi, non-alfanumerici a spazio', (M) => {
  assert.equal(M.norm('Via Città  Nòva, 12/A'), 'citta nova 12 a');
  assert.equal(M.norm('PIAZZALE DELLA PACE'), 'della pace');
  assert.equal(M.norm(null), '');
  assert.equal(M.norm(undefined), '');
});

both('coordDistanceM: null senza coordinate, metri con coordinate', (M) => {
  assert.equal(M.coordDistanceM({ lat: null, lon: null }, { lat: 44.5, lon: 11.3 }), null);
  assert.equal(M.coordDistanceM({ lat: 0, lon: 0 }, { lat: 44.5, lon: 11.3 }), null);
  const d = M.coordDistanceM({ lat: 44.5000, lon: 11.3000 }, { lat: 44.5010, lon: 11.3000 });
  assert.ok(d > 100 && d < 120, `distanza inattesa: ${d}`);
});

both('comuneEffettivo: frazione nota di altro comune prevale su quella dichiarata', (M) => {
  // Livergnano è Pianoro, anche se l'aggregatore dichiara Bologna.
  assert.equal(M.comuneEffettivo({ zona: 'Livergnano', comune: 'Bologna' }), 'Pianoro');
  // Frazione del comune dichiarato: nessuna correzione.
  assert.equal(M.comuneEffettivo({ zona: 'Navile', comune: 'Bologna' }), 'Bologna');
  // Zona sconosciuta: resta il dichiarato.
  assert.equal(M.comuneEffettivo({ zona: 'Zona Inventata', comune: 'Bologna' }), 'Bologna');
  assert.equal(M.comuneEffettivo({ zona: '', comune: 'Pianoro' }), 'Pianoro');
  // Zona composta "X / Casteldebole": conta l'ultimo segmento.
  assert.equal(M.comuneEffettivo({ zona: 'Borgo / Casteldebole', comune: 'Bologna' }), 'Bologna');
});

both('originKeyFromUrl: estrae l\'identità dichiarata dai portali noti', (M) => {
  assert.equal(M.originKeyFromUrl('https://www.immobiliare.it/annunci/134849411/'), 'immobiliare:134849411');
  assert.equal(M.originKeyFromUrl('https://www.idealista.it/immobile/35084504/'), 'idealista:35084504');
  assert.equal(M.originKeyFromUrl('https://www.wikicasa.it/annuncio/12345'), 'wikicasa:12345');
  assert.equal(M.originKeyFromUrl('https://www.casa.it/immobili/123456/'), 'casait:123456');
  assert.equal(M.originKeyFromUrl('https://www.subito.it/annunci-immobiliari/bologna/appartamento-661078728.htm'), 'subito:661078728');
  assert.equal(M.originKeyFromUrl('https://www.trovacasa.it/annuncio/bo-tc-3427-67367154'), 'trovacasa:bo-tc-3427-67367154');
  assert.equal(M.originKeyFromUrl('https://www.trovacasa.it/annunci/bo-tc-3427-67367154'), 'trovacasa:bo-tc-3427-67367154');
  assert.equal(M.originKeyFromUrl('https://example.test/?next=https://www.casa.it/immobili/123456/'), '');
  assert.equal(M.originKeyFromUrl('https://casa.it.example.test/immobili/123456/'), '');
  assert.equal(M.originKeyFromUrl('https://www.caasa.it/ClickTag?id=1'), '');
  assert.equal(M.originKeyFromUrl(''), '');
});

both('lifullImgId: id annuncio mitula codificato nell\'URL foto trovit', (M) => {
  // Nel build `lifullImgId` arriva da core/media-normalize.mjs e non è
  // riesportato da dedup.mjs: per il lato ESM si usa la sorgente diretta.
  const fn = M.lifullImgId || esmMedia.lifullImgId;
  assert.equal(typeof fn, 'function', 'lifullImgId non disponibile');
  // URL reale: base64url di {"key":"..._<id>i1.jpg"}
  const b64 = Buffer.from(JSON.stringify({ key: 'abc_1234567890123i1.jpg' }), 'utf8')
    .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const url = `https://images.trovit.com/v1/${b64}`;
  assert.equal(fn([url]), '1234567890123');
  assert.equal(fn([]), '');
  assert.equal(fn(['https://altro.example/x.jpg']), '');
  assert.equal(fn(null), '');
});

// ---------------------------------------------------------------------------
// veti: i casi in cui il build NON deve fondere (e il sito non deve segnalare)
// ---------------------------------------------------------------------------
both('veto: tipologie dichiarate diverse = unità diverse', (M) => {
  const a = ad({ titolo: 'Bilocale in vendita via del Milliario', prezzo: 158000, superficieMq: 40, camere: 1 });
  const b = ad({ id: '2', titolo: 'Monolocale in vendita via Emilia Ponente', prezzo: 155000, superficieMq: 40, camere: 0 });
  assert.equal(M.similarity(a, b), 0);
});

both('veto: comuni diversi = mai lo stesso immobile', (M) => {
  // Zona vuota: altrimenti una frazione nota correggerebbe il comune
  // dichiarato (Navile → Bologna) e il test non isolerebbe il veto.
  const a = ad({ comune: 'Bologna', zona: '', indirizzo: '' });
  const b = ad({ id: '2', comune: 'Pianoro', zona: '', indirizzo: '' });
  assert.equal(M.similarity(a, b), 0);
});

both('veto: indirizzi entrambi noti e diversi = case diverse', (M) => {
  const a = ad({ indirizzo: 'Via Nicolò Pisano, 4' });
  const b = ad({ id: '2', indirizzo: 'Via del Milliario, 12' });
  assert.equal(M.similarity(a, b), 0);
});

both('veto: zona diversa senza prova forte = case diverse', (M) => {
  const a = ad({ zona: 'Borgo Panigale', indirizzo: '', agenzia: '' });
  const b = ad({ id: '2', zona: 'Santa Viola', indirizzo: '', agenzia: '' });
  assert.equal(M.similarity(a, b), 0);
});

both('piani diversi: non azzerano il punteggio (il conflitto resta un motivo)', (M) => {
  // `similarity` non veta sui piani nel ramo principale (pianoConflictOf entra
  // solo in R1/R2 e nella regola "copia sostanziale"): il pannello del sito
  // deve quindi mostrare il conflitto come motivo, non aspettarsi uno 0.
  const a = ad({ zona: '', indirizzo: '', piano: 'Piano terra' });
  const b = ad({ id: '2', zona: '', indirizzo: '', piano: '3º piano' });
  assert.ok(M.similarity(a, b) > 0, 'due annunci identici a piani diversi restano candidati');
});
{
  const a = ad({ zona: '', indirizzo: '', piano: 'Piano terra' });
  const b = ad({ id: '2', zona: '', indirizzo: '', piano: '3º piano' });
  const det = umd.motivi(a, b);
  assert.ok(det.some((m) => /piani diversi/.test(m.t) && m.contro), 'motivo "piani diversi" assente');
  n++;
  console.log('✅ [umd] motivi: piani diversi segnalati fra i contrari');
}

both('civico diverso sulla stessa via: resta candidato, il conflitto è un motivo', (M) => {
  // Scelta esplicita del motore (core/dedup.mjs:addrConflictOf): due civici
  // diversi sulla STESSA via non sono un conflitto di indirizzo, perché un
  // lato può non pubblicare il civico. Il conflitto viene però segnalato in
  // `motivi` e pesa nelle regole R1/R2.
  const a = ad({ indirizzo: 'Via Giuseppe Massarenti, 208' });
  const b = ad({ id: '2', indirizzo: 'Via Giuseppe Massarenti, 310' });
  assert.ok(M.similarity(a, b) > 0, 'stessa via con civico diverso: candidato');
});
{
  const a = ad({ indirizzo: 'Via Giuseppe Massarenti, 208' });
  const b = ad({ id: '2', indirizzo: 'Via Giuseppe Massarenti, 310' });
  const det = umd.motivi(a, b);
  assert.ok(det.some((m) => /civici diversi/.test(m.t) && m.contro), 'motivo "civici diversi" assente');
  n++;
  console.log('✅ [umd] motivi: civici diversi segnalati fra i contrari');
}

// ---------------------------------------------------------------------------
// identità: i casi in cui il build fonde con certezza (punteggio 1)
// ---------------------------------------------------------------------------
both('identità: stesso ID su DB condiviso (tecnocasa ↔ tecnorete)', (M) => {
  const a = ad({ portale: 'tecnocasa', id: '12345', comune: 'Bologna' });
  const b = ad({ portale: 'tecnorete', id: '12345', comune: 'Bologna' });
  assert.equal(M.similarity(a, b), 1);
});

both('identità: stesso ID dichiarato dall\'aggregatore via idsOrigine', (M) => {
  const a = ad({ portale: 'trovit', id: 'x1', idsOrigine: [{ portale: 'idealista', id: '999' }] });
  const b = ad({ portale: 'idealista', id: '999' });
  assert.equal(M.similarity(a, b), 1);
});

both('identità: stesso ID dichiarato via urlOrigine', (M) => {
  const a = ad({ portale: 'trovit', id: 'x2', urlOrigine: 'https://www.immobiliare.it/annunci/134849411/' });
  const b = ad({ portale: 'immobiliare', id: '134849411' });
  assert.equal(M.similarity(a, b), 1);
});

both('identità: stessa foto nell\'archivio media (sha esatto)', (M) => {
  const a = ad({ mediaHashes: { sha: ['aa'.repeat(16)], d: [] } });
  const b = ad({ id: '2', mediaHashes: { sha: ['aa'.repeat(16)], d: [] } });
  assert.equal(M.similarity(a, b), 1);
});

// ---------------------------------------------------------------------------
// anti-megacluster: prezzo+mq senza conferma forte si ferma a 0.7
// ---------------------------------------------------------------------------
both('cap anti-megacluster: solo prezzo+mq identici → 0.7, mai sopra', (M) => {
  const a = ad({ zona: '', indirizzo: '', agenzia: 'Attico.it', titolo: 'Appartamento 2 locali' });
  const b = ad({
    id: '2', zona: '', indirizzo: '', agenzia: 'Attico.it',
    titolo: 'Appartamento 2 locali', // titolo identico, ma "Attico.it" è il PORTALE
  });
  const s = M.similarity(a, b);
  assert.ok(s <= 0.7 + 1e-9, `atteso ≤ 0.7, ottenuto ${s}`);
});

both('conferma forte: indirizzo uguale sblocca il punteggio pieno', (M) => {
  const a = ad({ agenzia: '', titolo: 'Appartamento' });
  const b = ad({ id: '2', agenzia: '', titolo: 'Appartamento' });
  // indirizzo, prezzo e mq identici: sameAddress è prova forte → nessun cap
  const s = M.similarity(a, b);
  assert.ok(s > 0.7, `atteso > 0.7, ottenuto ${s}`);
});

// ---------------------------------------------------------------------------
// ricerca titoli e candidati (solo gemello: funzioni che il build non ha)
// ---------------------------------------------------------------------------
{
  const pool = [
    ...(() => {
      const P = [];
      P.push({
        id: 'a1', portale: 'caasa', titolo: 'Appartamento a San Vitale, Via Giuseppe Massarenti',
        comune: 'Bologna', zona: 'San Vitale', indirizzo: 'Via Giuseppe Massarenti',
        prezzo: 149000, superficieMq: 35, _portale: 'caasa',
      });
      P.push({
        id: 'b2', portale: 'trovacasa', titolo: 'Appartamento in vendita da privato via Giuseppe Massarenti, 208',
        comune: 'Bologna', zona: '', indirizzo: 'Via Giuseppe Massarenti, 208',
        prezzo: 149000, superficieMq: 32, camere: 1, lat: 44.4933, lon: 11.3716, _portale: 'trovacasa',
      });
      P.push({
        id: 'c3', portale: 'idealista', titolo: 'Trilocale in vendita in Via Zamboni, Bologna',
        comune: 'Bologna', zona: 'Centro', indirizzo: 'Via Zamboni, 30',
        prezzo: 320000, superficieMq: 90, _portale: 'idealista',
      });
      return P;
    })(),
  ];

  const run = (name, fn) => { fn(umd); n++; console.log(`✅ [umd] ${name}`); };

  run('corpus: normalizza e deduplica per chiave portale:id', (M) => {
    const payload = {
      global: { ads: [{ id: 'a1', portale: 'caasa', titolo: 'X', prezzo: 1 }] },
      portals: [
        { id: 'caasa', ads: [{ id: 'a1', titolo: 'X', prezzo: 1 }, { id: 'b2', titolo: 'Y', prezzo: 2 }] },
      ],
    };
    const pool2 = M.corpus(payload);
    assert.equal(pool2.length, 2, 'a1 non deve comparire due volte');
    assert.equal(pool2[0]._fonte, 'global');
    assert.equal(pool2[1]._fonte, 'portale');
    assert.equal(M.corpus({}).length, 0);
    assert.equal(M.corpus(null).length, 0);
  });

  run('candidatiDi: trova il gemello per indirizzo anche con mq diversi', (M) => {
    const out = M.candidatiDi(pool[0], pool, { soglia: 0.65 });
    const hit = out.find((c) => c.chiave === 'trovacasa:b2');
    assert.ok(hit, 'gemello trovacasa non trovato: ' + JSON.stringify(out.map((c) => c.chiave)));
    assert.ok(hit.punteggio >= 0.65, `punteggio ${hit.punteggio} sotto soglia`);
    assert.ok(Array.isArray(hit.motivi) && hit.motivi.length > 0, 'motivi() vuoto');
    // L'annuncio diverso (Zamboni, 320k) non deve comparire.
    assert.equal(out.find((c) => c.chiave === 'idealista:c3'), undefined);
  });

  run('candidatiDi: nessun candidato su un annuncio isolato', (M) => {
    const solitario = {
      id: 'z9', portale: 'bakeca', titolo: 'Monolocale in affitto', comune: 'Pianoro',
      zona: '', indirizzo: '', prezzo: 90000, superficieMq: 20, _portale: 'bakeca',
    };
    assert.equal(M.candidatiDi(solitario, [...pool, solitario], { soglia: 0.65 }).length, 0);
  });

  run('sospetti: mappa chiave → candidati ordinati per punteggio', (M) => {
    const map = M.sospetti(pool, { soglia: 0.65 });
    assert.ok(map['caasa:a1'] && map['caasa:a1'].length >= 1, 'caasa:a1 senza sospetti');
    assert.ok(map['trovacasa:b2'] && map['trovacasa:b2'].length >= 1, 'trovacasa:b2 senza sospetti');
    const punteggi = map['caasa:a1'].map((c) => c.punteggio);
    const ordinati = [...punteggi].sort((x, y) => y - x);
    assert.deepEqual(punteggi, ordinati, 'candidati non ordinati per punteggio decrescente');
    // Sotto soglia non si segnala nulla.
    assert.deepEqual(M.sospetti(pool, { soglia: 0.99 }), {});
  });

  run('cercaTitoli: titolo esatto, per token, indirizzo, nessun hit', (M) => {
    const esatto = M.cercaTitoli(pool, 'Appartamento a San Vitale, Via Giuseppe Massarenti');
    assert.equal(esatto[0].chiave, 'caasa:a1');
    assert.equal(esatto[0].campo, 'titolo');

    const token = M.cercaTitoli(pool, 'massarenti privato');
    assert.ok(token.some((r) => r.chiave === 'trovacasa:b2'), 'ricerca per token fallita');

    const indirizzo = M.cercaTitoli(pool, 'zamboni');
    assert.ok(indirizzo.some((r) => r.chiave === 'idealista:c3'), 'ricerca per indirizzo fallita');

    assert.deepEqual(M.cercaTitoli(pool, 'trullo a mare in Sardegna'), []);
    assert.deepEqual(M.cercaTitoli(pool, '   '), []);
  });

  run('cercaTitoli: attraversa TUTTO il corpus, non solo i vincitori', (M) => {
    // Il gemello sconfitto dal build è in portals[].ads: la ricerca deve vederlo.
    const payload = {
      global: { ads: [{ id: 'w1', portale: 'immobiliare', titolo: 'Bilocale via del Milliario', comune: 'Bologna', prezzo: 158000 }] },
      portals: [{ id: 'trovit', ads: [{ id: 'g1', portale: 'trovit', titolo: 'Bilocale via del Milliario 12', comune: 'Bologna', prezzo: 158000 }] }],
    };
    const pool2 = M.corpus(payload);
    const hit = M.cercaTitoli(pool2, 'milliario');
    assert.equal(hit.length, 2, 'la ricerca deve trovare vincitore e gemello');
  });

  run('cercaTitoli: LIKE sugli URL (url, urlOrigine, URL delle fonti)', (M) => {
    const poolUrl = M.corpus({
      global: { ads: [{
        id: '134849411', portale: 'immobiliare', titolo: 'Trilocale a San Donato', comune: 'Bologna',
        url: 'https://www.immobiliare.it/annunci/134849411/',
        urlOrigine: 'https://www.immobiliare.it/annunci/134849411/?utm=old',
        fonti: [
          { portale: 'immobiliare', id: '134849411', url: 'https://www.immobiliare.it/annunci/134849411/' },
          { portale: 'wikicasa', id: '31441014', url: 'https://www.wikicasa.it/annuncio/31441014' },
        ],
      }] },
    });
    const byId = M.cercaTitoli(poolUrl, '134849411');
    assert.ok(byId.some((r) => r.campo === 'url' && /immobiliare\.it\/annunci\/134849411/.test(r.url)), 'ID nell\'URL non trovato');
    const like = M.cercaTitoli(poolUrl, 'wikicasa.it/annuncio/31');
    assert.ok(like.some((r) => r.campo === 'url' && r.url === 'https://www.wikicasa.it/annuncio/31441014'), 'LIKE parziale su URL fonte non trovato');
    assert.ok(like.every((r) => r.punteggio < 0.9), 'match parziale non deve avere punteggio pieno');
    const esatto = M.cercaTitoli(poolUrl, 'https://www.wikicasa.it/annuncio/31441014');
    assert.equal(esatto[0].campo, 'url');
    assert.equal(esatto[0].punteggio, 0.9, 'URL esatto deve avere punteggio 0.9');
    // La ricerca testuale continua a funzionare e non deve generare falsi hit URL.
    assert.equal(M.cercaTitoli(poolUrl, 'san donato')[0].campo, 'titolo');
    assert.deepEqual(M.cercaTitoli(poolUrl, 'https://www.idealista.it/immobile/999/'), []);
  });

  run('soglie: 0.75 build, 0.65 sospetto, 0.70 badge', (M) => {
    assert.equal(M.SOGLIA_BUILD, 0.75);
    assert.equal(M.SOGLIA_SOSPETTO, 0.65);
    assert.equal(M.SOGLIA_BADGE, 0.70);
  });
}

// ---------------------------------------------------------------------------
// parità su annunci REALI: il payload del sito è il campione che conta.
// Il test è pesante (98k coppie, ~40 s), quindi si limita a un campione
// deterministico di annunci presi dai vincitori del dedup.
// ---------------------------------------------------------------------------
{
  const dataFile = new URL('./site/data.js', import.meta.url);
  if (!fs.existsSync(dataFile)) {
    console.log('⚠️  site/data.js assente (build non eseguito): parità su dati reali saltata');
  } else {
    const w = {};
    const sb = { window: w, self: w };
    vm.createContext(sb);
    vm.runInContext(fs.readFileSync(dataFile, 'utf8'), sb);
    const ads = (w.RADAR_DATA && w.RADAR_DATA.global && w.RADAR_DATA.global.ads) || [];
    assert.ok(ads.length > 0, 'payload senza global.ads');

    // Campione: i primi 90 vincitori in ordine di payload (stabile tra build).
    const campione = ads.slice(0, 90);
    let coppie = 0;
    let divergenze = [];
    for (let i = 0; i < campione.length; i++) {
      for (let j = i + 1; j < campione.length; j++) {
        const a = campione[i];
        const b = campione[j];
        const s1 = esm.similarity(a, b);
        const s2 = umd.similarity(a, b);
        coppie++;
        if (Math.abs(s1 - s2) > 1e-9) {
          divergenze.push(`${a.portale}:${a.id} ↔ ${b.portale}:${b.id} esm=${s1} umd=${s2}`);
        }
      }
    }
    assert.deepEqual(divergenze, [], `parità rotta su ${divergenze.length}/${coppie} coppie reali`);
    n++;
    console.log(`✅ [esm↔umd] parità su ${coppie} coppie reali (${campione.length} annunci, 0 divergenze)`);
  }
}

console.log(`\nTUTTI OK: ${n} test passati (ESM + UMD gemelli).`);
