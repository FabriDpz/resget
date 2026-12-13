// ---------------------------------------------------------------------------
// Test del ledger temporale unificato (core/ledger.mjs) e dell'integrazione
// con analyzeFlip (giorni osservati / ribassi cross-run). Esecuzione:
//   node test-ledger.mjs
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  emptyLedger, loadLedger, saveLedger, updateLedger, buildKeyIndex,
  ledgerObservations, adLedgerInfo, entryTimeline, adKeys,
} from './core/ledger.mjs';
import { analyzeFlip } from './core/flip.mjs';

let pass = 0, fail = 0;
function check(nome, ok) {
  if (ok) { pass++; console.log(`  OK   ${nome}`); }
  else { fail++; console.log(`  FAIL ${nome}`); }
}

const day = (n) => new Date(Date.UTC(2026, 10, n, 12)); // 2026-11-<n>
const iso = (n) => day(n).toISOString().slice(0, 10);

function ad(portale, id, prezzo, extra = {}) {
  return {
    portale, id, prezzo,
    titolo: `Casa ${id}`, comune: 'Bologna', zona: 'Bologna - Centro',
    indirizzo: 'Via Zamboni 10', superficieMq: 80, camere: 3,
    url: `https://example.test/${portale}/${id}`, agenzia: 'Agenzia Test',
    ...extra,
  };
}
function cluster(...annunci) {
  return { winner: annunci[0], annunci, duplicati: annunci.length - 1, fonti: [] };
}
const entryOf = (ledger, a) => {
  const idx = buildKeyIndex(ledger);
  const id = adKeys(a).map((k) => idx.get(k)).find(Boolean);
  return id ? [id, ledger.entries[id]] : [null, null];
};

// --- 1. primo run: creazione voci e diff ------------------------------------
console.log('\n[1] Primo run');
{
  const l = emptyLedger();
  const d = updateLedger(l, [cluster(ad('immobiliare', 'A1', 200000))], { now: day(1) });
  const [id, e] = entryOf(l, ad('immobiliare', 'A1', 200000));
  check('una voce creata', Object.keys(l.entries).length === 1);
  check('diff.nuovi contiene la voce', d.nuovi.length === 1 && d.nuovi[0] === id);
  check('firstSeen = giorno del run', e.firstSeen === iso(1));
  check('serie con un punto', e.serie['immobiliare:A1'].length === 1);
  check('prezzoCorrente corretto', e.prezzoCorrente === 200000);
  check('nessuno sparito al primo run', d.spariti.length === 0);
  // Fix 11/12: newEntry non registrava le chiavi in idx → il loop successivo
  // le pusha di nuovo (ogni chiave ×2). Le chiavi devono essere uniche.
  check('chiavi senza duplicati interni', e.chiavi.length === new Set(e.chiavi).size);
}

// --- 2. idempotenza stesso giorno -------------------------------------------
console.log('\n[2] Re-run nello stesso giorno');
{
  const l = emptyLedger();
  const c = cluster(ad('immobiliare', 'A1', 200000));
  updateLedger(l, [c], { now: day(1) });
  const d = updateLedger(l, [c], { now: day(1) });
  const [, e] = entryOf(l, c.winner);
  check('nessun nuovo al re-run', d.nuovi.length === 0);
  check('serie senza duplicati', e.serie['immobiliare:A1'].length === 1);
  check('una sola voce in runs per giorno', l.runs.length === 1);
}

// --- 2b. E13: build ripetute FONDONO la voce runs (non la sostituiscono) -----
console.log('\n[2b] Fusione runs nello stesso giorno (E13)');
{
  const l = emptyLedger();
  const c1 = cluster(ad('immobiliare', 'A1', 200000));
  const c2 = cluster(ad('immobiliare', 'A2', 300000, { indirizzo: 'Via Rizzoli 5' }));
  updateLedger(l, [c1], { now: day(1) });
  // seconda build con dati identici: diff vuoto, la somma non cambia
  updateLedger(l, [c1], { now: day(1) });
  check('idempotente: nuovi invariato dopo re-run identico', l.runs[0].nuovi === 1);
  // terza build con una voce nuova: nuovi = prima + 1 (non solo l\'ultima build)
  updateLedger(l, [c1, c2], { now: day(1) });
  check('nuovi sommati tra build', l.runs[0].nuovi === 2);
  check('unici = copertura corrente', l.runs[0].unici === 2);
  check('sempre una sola voce runs per giorno', l.runs.length === 1);
  // ribassati sommati: ribasso in una build successiva dello stesso giorno
  updateLedger(l, [cluster(ad('immobiliare', 'A1', 190000)), c2], { now: day(1) });
  check('ribassati sommati tra build', l.runs[0].ribassati === 1);
  // re-run IDENTICO dopo il ribasso: il diff ripete lo stesso ribasso (il
  // confronto è con la serie di ieri) — l'unione per id non deve raddoppiarlo.
  updateLedger(l, [cluster(ad('immobiliare', 'A1', 190000)), c2], { now: day(1) });
  check('ribassati non duplicati al re-run identico', l.runs[0].ribassati === 1);
  check('nuovi non duplicati al re-run identico', l.runs[0].nuovi === 2);
}

// --- 3. ribasso reale --------------------------------------------------------
console.log('\n[3] Ribasso cross-run');
{
  const l = emptyLedger();
  updateLedger(l, [cluster(ad('immobiliare', 'A1', 200000))], { now: day(1) });
  const d = updateLedger(l, [cluster(ad('immobiliare', 'A1', 185000))], { now: day(5) });
  const [id, e] = entryOf(l, ad('immobiliare', 'A1', 185000));
  check('diff.ribassati con da/a', d.ribassati.length === 1 && d.ribassati[0].da === 200000 && d.ribassati[0].a === 185000);
  check('ribassiOsservati = 1', e.ribassiOsservati === 1);
  check('ribassoTotEuro = 15000', e.ribassoTotEuro === 15000);
  check('giorniOsservati = 4', e.giorniOsservati === 4);
  check('serie con 2 punti', e.serie['immobiliare:A1'].length === 2);
  // re-run stesso giorno col prezzo ribassato: nessun falso diff
  const d2 = updateLedger(l, [cluster(ad('immobiliare', 'A1', 185000))], { now: day(5) });
  check('re-run ribassato: nessun falso diff', d2.ribassati.length === 0);
  check('adLedgerInfo.ribassatoOggi sul primo diff', adLedgerInfo(l, buildKeyIndex(l), ad('immobiliare', 'A1', 185000), d).ribassatoOggi === true);
}

// --- 4. sparizione, guard, riapparizione ------------------------------------
console.log('\n[4] Sparizioni e guard anti-run-rotto');
{
  const l = emptyLedger();
  updateLedger(l, [cluster(ad('immobiliare', 'A1', 200000))], { now: day(1) });
  const d = updateLedger(l, [cluster(ad('immobiliare', 'A2', 300000, { indirizzo: 'Via Rizzoli 5' }))], { now: day(2) });
  const [, e1] = entryOf(l, ad('immobiliare', 'A1', 200000));
  check('voce assente marcata sparita', e1.stato === 'sparito' && e1.sparitoIl === iso(2));
  check('diff.spariti contiene la voce', d.spariti.length === 1);
  const d2 = updateLedger(l, [
    cluster(ad('immobiliare', 'A1', 200000)),
    cluster(ad('immobiliare', 'A2', 300000, { indirizzo: 'Via Rizzoli 5' })),
  ], { now: day(3) });
  check('riapparizione registrata', d2.riapparsi.length === 1);
  check('voce torna attiva', entryOf(l, ad('immobiliare', 'A1', 200000))[1].stato === 'attivo');
}
{
  const l = emptyLedger();
  const many = Array.from({ length: 30 }, (_, i) =>
    cluster(ad('immobiliare', `B${i}`, 100000 + i * 1000, { indirizzo: `Via Test ${i}`, superficieMq: 50 + i })));
  updateLedger(l, many, { now: day(1) });
  const d = updateLedger(l, many.slice(0, 5), { now: day(2) });
  check('guard attivo su crollo copertura', d.guardAttivo === true);
  check('nessuno marcato sparito col guard', d.spariti.length === 0);
  check('voci assenti restano attive', Object.values(l.entries).filter((e) => e.stato === 'sparito').length === 0);
  const dNoGuard = updateLedger(l, many.slice(0, 5), { now: day(3), guard: false });
  check('guard disattivabile', dNoGuard.spariti.length === 25);
}
{
  // Memoria affitti dedicata (cluster affitto:true): un crollo di copertura
  // tra run di soli affitti è normale → il guard non congela le sparizioni.
  const l = emptyLedger();
  const many = Array.from({ length: 30 }, (_, i) => {
    const c = cluster(ad('subito', `F${i}`, 700 + i * 10, { indirizzo: `Via Affitto ${i}`, superficieMq: 50 + i }));
    c.affitto = true;
    return c;
  });
  updateLedger(l, many, { now: day(1) });
  const d = updateLedger(l, many.slice(0, 5), { now: day(2) });
  check('solo affitti: guard NON attiva sul crollo', d.guardAttivo === false);
  check('solo affitti: sparizioni registrate normalmente', d.spariti.length === 25);
  // Mix vendite+affitti: il guard resta protettivo (comportamento invariato).
  const l2 = emptyLedger();
  const many2 = Array.from({ length: 30 }, (_, i) =>
    cluster(ad('immobiliare', `M${i}`, 100000 + i * 1000, { indirizzo: `Via Mix ${i}`, superficieMq: 50 + i })));
  updateLedger(l2, many2, { now: day(1) });
  const cAff = cluster(ad('subito', 'MX', 800, { indirizzo: 'Via Mix 99' }));
  cAff.affitto = true;
  const dMix = updateLedger(l2, [...many2.slice(0, 5), cAff], { now: day(2) });
  check('mix vendite+affitti: guard ancora attiva', dMix.guardAttivo === true);
}
{
  // E10c: pausa lunga — la guard scatta ma le voci assenti da >= 2 run
  // registrati (già sparite prima del crollo di copertura) vengono confermate.
  const l = emptyLedger();
  const many = Array.from({ length: 30 }, (_, i) =>
    cluster(ad('immobiliare', `P${i}`, 100000 + i * 1000, { indirizzo: `Via Pausa ${i}`, superficieMq: 50 + i })));
  updateLedger(l, many, { now: day(1) });
  // giorno 2: P0 già assente (run parziale, guard non scatta: 1/30 < 50%)
  updateLedger(l, many.slice(1), { now: day(2) });
  const [, eP0] = entryOf(l, many[0].winner);
  check('setup: P0 sparita al giorno 2', eP0.stato === 'sparito');
  // riattivo P0 per simulare la pausa: torna attiva con lastSeen giorno 1
  // (scenario reale: vista giorno 1, assente nei run dei giorni 2 e 3)
  const l2 = emptyLedger();
  updateLedger(l2, many, { now: day(1) });
  // giorno 2: run registrato con P0 e P1 assenti ma guard NON scatta?
  // 2/30 < 50% → verrebbero marcate. Per avere assenze congelate serve una
  // pausa: giorno 2 run quasi vuoto con guard attiva (28/30 assenti).
  const d2 = updateLedger(l2, many.slice(0, 2), { now: day(2) });
  check('pausa giorno 2: guard attiva', d2.guardAttivo === true);
  check('pausa giorno 2: assenti solo da oggi → congelati', d2.spariti.length === 0 && d2.sparitiConfermati.length === 0);
  // giorno 3: stessa copertura ridotta. P2..P29 assenti dal giorno 1 →
  // run registrati dopo lastSeen (giorno 2) + oggi = 2 → sparizione confermata.
  const d3 = updateLedger(l2, many.slice(0, 2), { now: day(3) });
  check('pausa giorno 3: guard ancora attiva', d3.guardAttivo === true);
  check('assenze >= 2 run → spariti confermati', d3.sparitiConfermati.length === 28);
  check('spariti include i confermati', d3.spariti.length === 28);
  const sparite = Object.values(l2.entries).filter((e) => e.stato === 'sparito');
  check('28 voci marcate sparite nonostante la guard', sparite.length === 28 && sparite.every((e) => e.sparitoIl === iso(3)));
  check('P0/P1 (visti oggi) restano attivi', l2.entries[Object.keys(l2.entries)[0]].stato === 'attivo');
  // E13 + guard: re-run stesso giorno senza guard (assenze già marcate) →
  // la voce runs fusa mantiene guardAttivo=true (OR, non sostituzione).
  const d3bis = updateLedger(l2, many.slice(0, 2), { now: day(3) });
  check('re-run giorno 3: guard non scatta più', d3bis.guardAttivo === false);
  check('guard OR nella voce runs fusa', l2.runs[2].guardAttivo === true);
  // giorno 4: copertura sempre ridotta, nessuna nuova assenza → nessun nuovo sparito
  const d4 = updateLedger(l2, many.slice(0, 2), { now: day(4) });
  check('nessuna doppia marcatura nei run successivi', d4.spariti.length === 0 && d4.sparitiConfermati.length === 0);
}

// --- 5. ripubblicazione con ID nuovo -----------------------------------------
console.log('\n[5] Ripubblicazioni');
{
  const l = emptyLedger();
  updateLedger(l, [cluster(ad('immobiliare', 'OLD', 200000))], { now: day(1) });
  updateLedger(l, [cluster(ad('immobiliare', 'ALTRO', 300000, { indirizzo: 'Via Rizzoli 5' }))], { now: day(2) });
  const d = updateLedger(l, [
    cluster(ad('immobiliare', 'NEW', 195000)), // stesso indirizzo/mq, prezzo -2.5%
    cluster(ad('immobiliare', 'ALTRO', 300000, { indirizzo: 'Via Rizzoli 5' })),
  ], { now: day(3) });
  const [idNew, eNew] = entryOf(l, ad('immobiliare', 'NEW', 195000));
  const [idOld] = entryOf(l, ad('immobiliare', 'OLD', 200000));
  check('ID nuovo agganciato alla voce sparita', idNew !== null && idNew === idOld);
  check('firstSeen preservato', eNew.firstSeen === iso(1));
  check('ripubblicazione registrata con prezzi', eNew.ripubblicazioni.length === 1 && eNew.ripubblicazioni[0].prezzoPrima === 200000 && eNew.ripubblicazioni[0].prezzoDopo === 195000);
  check('diff.ripubblicati', d.ripubblicati.length === 1);
  check('non contato come nuovo', !d.nuovi.includes(idNew));
  check('non contato come riapparso (ID diverso)', d.riapparsi.length === 0);
}
{
  // ambiguità: due voci sparite identiche → nessun merge
  const l = emptyLedger();
  updateLedger(l, [
    cluster(ad('immobiliare', 'U1', 200000)),
    cluster(ad('subito', 'U2', 200000)), // stesso indirizzo: cluster distinti a mano
  ], { now: day(1) });
  updateLedger(l, [cluster(ad('immobiliare', 'KEEP', 400000, { indirizzo: 'Via Irnerio 90', superficieMq: 120 }))], { now: day(2) });
  const d = updateLedger(l, [
    cluster(ad('immobiliare', 'U3', 200000)),
    cluster(ad('immobiliare', 'KEEP', 400000, { indirizzo: 'Via Irnerio 90', superficieMq: 120 })),
  ], { now: day(3) });
  check('candidato ambiguo → voce nuova', d.nuovi.length === 1);
  check('nessuna ripubblicazione forzata', d.ripubblicati.length === 0);
}
{
  // prezzo troppo diverso → non è la stessa unità
  const l = emptyLedger();
  updateLedger(l, [cluster(ad('immobiliare', 'OLD', 200000))], { now: day(1) });
  updateLedger(l, [cluster(ad('immobiliare', 'X', 300000, { indirizzo: 'Via Rizzoli 5' }))], { now: day(2) });
  const d = updateLedger(l, [
    cluster(ad('immobiliare', 'NEW', 260000)), // +30%: fuori tolleranza
    cluster(ad('immobiliare', 'X', 300000, { indirizzo: 'Via Rizzoli 5' })),
  ], { now: day(3) });
  check('prezzo fuori ±10% → voce nuova', d.nuovi.length === 1 && d.ripubblicati.length === 0);
}

// --- 6. multi-fonte: cambio fonte non è ribasso ------------------------------
console.log('\n[6] Multi-portale');
{
  const l = emptyLedger();
  const a1 = ad('immobiliare', 'M1', 200000);
  const a2 = ad('mitula', 'M2', 198000, { url: 'https://mitula.test/M2' });
  updateLedger(l, [cluster(a1, a2)], { now: day(1) });
  const [id, e] = entryOf(l, a1);
  check('una sola voce per il cluster', Object.keys(l.entries).length === 1);
  check('serie per entrambe le fonti', Boolean(e.serie['immobiliare:M1'] && e.serie['mitula:M2']));
  check('prezzo corrente dalla fonte prioritaria', e.prezzoCorrente === 200000);
  // giorno 5: immobiliare sparisce dal cluster, resta mitula (prezzo più basso)
  const d = updateLedger(l, [cluster(a2)], { now: day(5) });
  check('cambio fonte non contato come ribasso', d.ribassati.length === 0);
  check('ribassiOsservati ancora 0', e.ribassiOsservati === 0);
  // giorno 8: mitula ribassa davvero
  const a2b = ad('mitula', 'M2', 190000, { url: 'https://mitula.test/M2' });
  const d2 = updateLedger(l, [cluster(a2b)], { now: day(8) });
  check('ribasso reale sulla fonte rimasto contato', d2.ribassati.length === 1 && d2.ribassati[0].da === 198000);
  check('timeline con punti di entrambe le fonti', entryTimeline(e).some((p) => p.fonte === 'immobiliare') && entryTimeline(e).some((p) => p.fonte === 'mitula'));
}

// --- 7. fusione voci (dedup scopre stesso immobile) --------------------------
console.log('\n[7] Fusione voci');
{
  const l = emptyLedger();
  updateLedger(l, [cluster(ad('immobiliare', 'F1', 200000))], { now: day(1) });
  updateLedger(l, [
    cluster(ad('immobiliare', 'F1', 200000)),
    cluster(ad('subito', 'F2', 200000)),
  ], { now: day(2) });
  // giorno 3: il dedup li unisce (stesso cluster con entrambi gli ID)
  const d = updateLedger(l, [cluster(ad('immobiliare', 'F1', 200000), ad('subito', 'F2', 200000))], { now: day(3) });
  check('una fusione registrata', d.fusi.length === 1);
  check('una sola voce sopravvissuta', Object.keys(l.entries).length === 1);
  const [id, e] = entryOf(l, ad('subito', 'F2', 200000));
  check('firstSeen della voce più vecchia', e.firstSeen === iso(1));
  check('chiavi di entrambe le voci', e.chiavi.includes('immobiliare:F1') && e.chiavi.includes('subito:F2'));
  check('la voce fusa punta alla primaria', id === d.fusi[0].in);
}

// --- 8. idsOrigine degli aggregatori -----------------------------------------
console.log('\n[8] Origine aggregatori');
{
  const l = emptyLedger();
  const orig = ad('immobiliare', 'ORIG', 200000);
  updateLedger(l, [cluster(orig)], { now: day(1) });
  const agg = ad('flatsearch', 'FS9', 200000, { idsOrigine: [{ portale: 'Immobiliare.it', id: 'ORIG' }] });
  const d = updateLedger(l, [cluster(agg)], { now: day(2) });
  check('aggregatore agganciato via idsOrigine', d.nuovi.length === 0 && Object.keys(l.entries).length === 1);
  const [, e] = entryOf(l, orig);
  check('firstSeen preservato attraverso aggregatore', e.firstSeen === iso(1));
}

// --- 9. prezzo null e persistenza ---------------------------------------------
console.log('\n[9] Prezzo null e persistenza');
{
  const l = emptyLedger();
  const d = updateLedger(l, [cluster(ad('immobiliare', 'N1', null))], { now: day(1) });
  const [, e] = entryOf(l, ad('immobiliare', 'N1', null));
  check('voce creata anche senza prezzo', d.nuovi.length === 1);
  check('nessuna serie inventata', Object.keys(e.serie).length === 0 && e.prezzoCorrente === null);

  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-')), 'ledger.json');
  saveLedger(l, tmp);
  const l2 = loadLedger(tmp);
  check('round-trip save/load', JSON.stringify(l2) === JSON.stringify(l));
  fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  const vuoto = loadLedger(path.join(os.tmpdir(), 'ledger-inesistente-xyz.json'));
  check('file mancante → ledger vuoto', Object.keys(vuoto.entries).length === 0);
}

// --- 10. segnali di negoziazione → analyzeFlip ---------------------------------
console.log('\n[10] Integrazione analyzeFlip — negoziazione');
{
  // Annuncio da ristrutturare, prezzo molto sotto mercato: candidato certo.
    // Servono comparabili "buono stato" nella stessa sottozona per stimare l'ARV.
    const comp = (n) => ad('immobiliare', `C${n}`, 300000 + n * 1000, {
      stato: 'Ottimo / ristrutturato', superficieMq: 100, prezzoMq: 3000 + n * 10,
    });
  const mk = (extra = {}) => ad('immobiliare', 'N1', 120000, {
    stato: 'Da ristrutturare', descrizione: 'Libero subito, trattabile.', ...extra,
  });
  const a = mk({ aggiornatoIl: iso(1) });
    analyzeFlip([a, comp(1), comp(2), comp(3)], { now: day(15) });
  check('candidato FLIP', a.flip.candidato === true);
  check('giorni dall\'ultimo aggiornamento', a.flip.giorniDaAggiornamento === 14);
  check('keyword venditore motivato rilevata', a.flip.keyword.includes('trattabil'));
  check('sconto = 2 keyword x passo, nessun bonus giorni', a.flip.scontoNegoziazionePct === 4);
  check('offerta ridotta sopra la base', a.flip.maxOfferBase != null && a.flip.maxOffer < a.flip.maxOfferBase);

  const b = mk({ aggiornatoIl: iso(1), descrizione: 'Trattabile, urgente, successione.' });
  analyzeFlip([b, comp(1), comp(2), comp(3)], { now: day(200) });
  check('sconto al tetto con 3 keyword + aggiornamento lungo', b.flip.scontoNegoziazionePct === 8);

  const c = ad('immobiliare', 'N2', 400000, { stato: 'Ottimo / ristrutturato' });
  analyzeFlip([c, comp(1), comp(2), comp(3)], { now: day(15) });
  check('non candidato: nessuna offerta calcolata', c.flip.candidato === false && c.flip.maxOffer === null);
}

console.log(`\n${pass} OK, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
