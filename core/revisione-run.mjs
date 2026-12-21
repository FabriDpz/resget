import { latestOutputFile, listProfileOutputFiles } from './output-files.mjs';
// ---------------------------------------------------------------------------
// Raccolta dei candidati alla revisione degli scarti durante un run (D56).
//
// `core/scarti-revisione.mjs` sa campionare e scrivere la coda, ma non sa DOVE
// stanno gli scarti di un run: questo modulo è quel ponte, e vive qui (non in
// run-all.mjs) per essere collaudabile senza lanciare un run vero.
//
// Le due fonti reali di scarto automatico sono DIVERSE e vanno lette entrambe:
//
//   1. `<portale>/output/annunci-<stamp>.json` → gli annunci esclusi dai filtri
//      deterministici (D28) e dalle regole imparate (D41). È la fonte
//      principale: al run 11/12 erano 1.060 esclusioni su 1.289 annunci.
//      Un'escluse è "certa" quando `uscitaCertaVendita` la prova con un fatto
//      già presente nel testo (prezzo, superficie, asta…): quelle interessanti
//      per la revisione sono le INCERTE (231 su 1.060), cioè i casi in cui una
//      regola può avere sbagliato. Le certe restano candidate, ma a
//      riempimento: il campione (≤ 20, default 8) va prima alle incerte.
//   2. `<portale>/output/scarti-<stamp>.json` → gli scarti tecnici del runner
//      (superficie < 20 m² verificata sul dettaglio, annuncio senza testo
//      leggibile). NON compaiono nel JSON degli annunci: senza questa fonte
//      sarebbero invisibili alla coda (60 voci al run 11/12, 6 portali).
//
// La chiave è SEMPRE `portale:id` costruita con l'id della directory, come fa
// scripts/filtri-affina.mjs: `immobiliare.it` → `immobiliare` (e il campo
// `portale` negli annunci di quel portale è null, quindi non è una fonte
// affidabile). Costruirla diversamente produrrebbe chiavi che non combaciano
// con marks/pipeline e la revisione non potrebbe più rientrare nel funnel.
//
// Modulo lato Node (importa node:fs): NON è importabile dal Worker, a
// differenza di core/scarti-revisione.mjs che resta puro.
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import { scartoKey } from './scarti.mjs';
import { campionaRevisione, normalizzaCampione } from './scarti-revisione.mjs';

// Directory → id portale. Unica eccezione nota: la cartella di immobiliare.it.
export const ECCEZIONI_ID = { 'immobiliare.it': 'immobiliare' };

export function idPortaleDaDir(dir) {
  const d = String(dir || '').trim().replace(/[\\/]+$/, '');
  if (!d) return '';
  const base = d.includes('/') || d.includes('\\') ? path.basename(d) : d;
  return ECCEZIONI_ID[base] || base;
}

// Ultimo file per MTIME (non per nome): due run nello stesso giorno possono
// avere stamp fuori ordine rispetto alla fine reale (incidente 08/12).
// Con `profileId` si leggono solo i file del profilo (archivio unico, D64).
export function ultimoFile(dirOutput, re, profileId = null) {
  try {
    return profileId
      ? listProfileOutputFiles(dirOutput, profileId, re)[0]?.path ?? null
      : latestOutputFile(dirOutput, re);
  } catch { return null; }
}

export const RE_ANNUNCI = /^annunci-.*\.json$/;
export const RE_SCARTI = /^scarti-.*\.json$/;

// Escluso su TUTTI i profili valutati (BIG + SMA + MIC). Un annuncio senza
// `esitoMic` (profilo non valutato, es. adapter che saltano il ramo MIC) è
// escluso solo se lo sono gli altri due: altrimenti resterebbe fuori dalla
// revisione per un campo mancante. Fail-closed: senza `esito` non è candidato.
export function esclusoOvunque(a) {
  if (!a || a.esito !== 'Escluso') return false;
  if (a.esitoSma !== 'Escluso') return false;
  return a.esitoMic === undefined || a.esitoMic === null ? true : a.esitoMic === 'Escluso';
}

// Prima motivazione leggibile tra i profili: è il testo che l'operatore vede in
// coda e che D41 usa per imparare. Troncata a 200 come normalizeScarti.
export function primoMotivo(a) {
  for (const m of [a?.motivazione, a?.motivazioneSma, a?.motivazioneMic]) {
    const t = String(m || '').trim();
    if (t) return t.slice(0, 200);
  }
  return '';
}

function dataCorta(v, fallback) {
  const t = String(v || '').trim();
  return (t ? t.slice(0, 10) : fallback);
}

// Candidato da un annuncio escluso. `certo` viene da uscitaCertaVendita ed è
// solo un flag di priorità: candidatiRevisione lo ignora, quindi non finisce
// nella riga scritta su D1.
export function candidatoDaAnnuncio(a, dir, { certo = false, data = '' } = {}) {
  if (!esclusoOvunque(a)) return null;
  const chiave = scartoKey({ portale: idPortaleDaDir(dir), id: a.id });
  if (!chiave) return null; // id vuoto: senza chiave non c'è revisione possibile
  const p = Number(a.prezzo);
  return {
    chiave,
    motivo: primoMotivo(a),
    url: String(a.url || '').slice(0, 500),
    titolo: String(a.titolo || '').slice(0, 200),
    ...(Number.isFinite(p) && p > 0 ? { prezzo: Math.round(p) } : {}),
    categoria: '', // la categoria è umana: la aggiunge arricchisciDaMarks se c'è
    regola: '',    // eventuale rl-xxxxxxxx estratta dal motivo dal modulo D56
    data: dataCorta(a.scrapedAt, data),
    certo: !!certo,
  };
}

// Candidato da una voce di scarti-<stamp>.json ({id,url,motivo,scartatoAt}).
export function candidatoDaScarto(s, dir, { data = '' } = {}) {
  const chiave = scartoKey({ portale: idPortaleDaDir(dir), id: s?.id });
  if (!chiave) return null;
  return {
    chiave,
    motivo: String(s?.motivo || '').trim().slice(0, 200),
    url: String(s?.url || '').slice(0, 500),
    titolo: '',
    categoria: 'dati', // scarto tecnico: il dato mancava, non una scelta di merito
    regola: '',
    data: dataCorta(s?.scartatoAt, data),
    certo: false, // mai provato da un fatto: è il caso più utile da rivedere
    fonte: 'tecnico',
  };
}

function leggiJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// Raccoglie i candidati di un run.
//   root      → radice del progetto (le directory dei portali sono figlie)
//   portali   → [{ portal, blocked?, json? }]: gli stessi `results` di run-all,
//                di cui si usano solo i portali NON bloccati (un portale in
//                cooldown ha ancora il JSON del run precedente: ricampionarlo
//                attribuirebbe a questo run scarti vecchi)
//   stamp     → id del run (usato solo come data di ripiego)
//   uscitaCerta → funzione iniettata (core/selezione.mjs). Se manca, tutto è
//                trattato come incerto: la coda si popola comunque.
//   → { candidati, conteggi }
// Dedup per chiave: la prima voce vince (annunci prima, scarti tecnici poi).
export function candidatiRevisioneRun({
  root, portali = [], stamp = '', uscitaCerta = null, log = null, profileId = null,
} = {}) {
  // `stamp` ha forma 2026-12-11-05-42: i primi 10 caratteri sono già YYYY-MM-DD.
  const data = dataCorta(String(stamp || '').slice(0, 10), '');
  const visti = new Set();
  const candidati = [];
  const conteggi = { portali: 0, annunci: 0, esclusi: 0, certi: 0, incerti: 0, tecnici: 0, senzaChiave: 0, fileLetti: 0 };
  const aggiungi = (c) => {
    if (!c) { conteggi.senzaChiave++; return; }
    if (visti.has(c.chiave)) return;
    visti.add(c.chiave);
    candidati.push(c);
  };

  for (const r of portali) {
    const dir = String(r?.portal || '').trim();
    if (!dir || r?.blocked) continue;
    conteggi.portali++;
    const id = idPortaleDaDir(dir);
    const out = path.join(String(root), dir, 'output');

    const fileAds = r?.json && String(r.json).trim() ? String(r.json) : ultimoFile(out, RE_ANNUNCI, profileId);
    const ads = fileAds ? leggiJson(fileAds) : null;
    if (Array.isArray(ads)) {
      conteggi.fileLetti++;
      for (const a of ads) {
        if (!a || typeof a !== 'object') continue;
        conteggi.annunci++;
        if (!esclusoOvunque(a)) continue;
        conteggi.esclusi++;
        let certo = false;
        if (uscitaCerta) { try { certo = !!uscitaCerta(a).certa; } catch { certo = false; } }
        if (certo) conteggi.certi++; else conteggi.incerti++;
        aggiungi(candidatoDaAnnuncio(a, id, { certo, data }));
      }
    } else if (fileAds && log) {
      log(`Revisione: JSON annunci non leggibile per ${dir}, salto la fonte annunci.`);
    }

    const fileScarti = ultimoFile(out, RE_SCARTI, profileId);
    const scarti = fileScarti ? leggiJson(fileScarti) : null;
    if (Array.isArray(scarti) && scarti.length) {
      conteggi.fileLetti++;
      for (const s of scarti) {
        const c = candidatoDaScarto(s, id, { data });
        if (c) { conteggi.tecnici++; aggiungi(c); }
      }
    }
  }

  return { candidati, conteggi };
}

// Campionamento a due passate: prima le esclusioni INCERTE (quelle su cui una
// regola può avere sbagliato), poi — solo se il campione non è pieno — le certe
// a riempimento. `campionaRevisione` esclude da sé le chiavi già in coda, quindi
// la seconda passata non riprende mai ciò che la prima ha appena inserito.
// Una passata con lista vuota NON chiama il campionatore (evita una SELECT su D1
// a vuoto): l'esito è costruito localmente con gli stessi campi.
//   → { richieste, disponibili, inserite, chiavi, saltate, stamp, prioritarie, riempimento }
export async function campionamentoRun(db, {
  candidati = [], n = undefined, stamp = '', campiona = campionaRevisione,
} = {}) {
  const richieste = normalizzaCampione(n);
  const idStamp = String(stamp || '').slice(0, 64);
  const incerte = candidati.filter((c) => !c.certo);
  const certe = candidati.filter((c) => c.certo);
  const vuoto = { richieste, disponibili: 0, inserite: 0, chiavi: [], saltate: 0, stamp: idStamp };
  const primo = incerte.length ? await campiona(db, { scarti: incerte, n: richieste, stamp }) : vuoto;
  const esito = { ...primo, prioritarie: { candidate: incerte.length, inserite: primo.inserite }, riempimento: null };
  const avanzo = Math.max(0, (Number(primo.richieste) || 0) - (Number(primo.inserite) || 0));
  if (!avanzo || !certe.length) return esito;
  const secondo = await campiona(db, { scarti: certe, n: avanzo, stamp });
  esito.riempimento = { candidate: certe.length, richieste: secondo.richieste, inserite: secondo.inserite };
  esito.disponibili = (Number(primo.disponibili) || 0) + (Number(secondo.disponibili) || 0);
  esito.inserite = (Number(primo.inserite) || 0) + (Number(secondo.inserite) || 0);
  esito.chiavi = [...(primo.chiavi || []), ...(secondo.chiavi || [])];
  esito.saltate = (Number(primo.saltate) || 0) + (Number(secondo.saltate) || 0);
  return esito;
}
