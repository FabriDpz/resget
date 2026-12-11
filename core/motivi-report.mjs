// Report di affinamento del filtro (D28). Unisce i due corpus di motivi di
// scarto — registro del browser (`radar-scarti`) e note dell'agente (D1
// `answers.note` + `note_tags`) — e li riduce alla sola informazione utile:
// quali categorie ricorrono nei motivi che spiegano QUALCOSA del filtro.
// Modulo PURO: la lettura dei file e la query D1 stanno in
// scripts/motivi-scarto.mjs.

import {
  MIN_TESTO_AFFINABILE, aiutaFiltro, categoriaLabel, classificaAffinamento,
  contaPerAffinamento, normalizzaCategorie,
} from './motivi-scarto.mjs';

// Formato del file scaricato da «Esporta motivi (JSON)» nella vista Scarti.
export const EXPORT_VERSION = 1;

export function isExportBrowser(obj) {
  return Boolean(obj && typeof obj === 'object' && Array.isArray(obj.voci) && Number(obj.versione) === EXPORT_VERSION);
}

// Voci dal registro del browser: già normalizzate dal sito, qui si difende
// solo lo schema (file vecchi o modificati a mano).
export function vociDaExportBrowser(obj, origine = 'browser') {
  if (!isExportBrowser(obj)) throw new Error('File di export non riconosciuto (atteso { versione: 1, voci: [...] }).');
  return obj.voci
    .filter((v) => v && typeof v === 'object')
    .map((v) => ({
      origine,
      fonte: 'sito',
      chiave: String(v.chiave || ''),
      titolo: String(v.titolo || ''),
      url: String(v.url || ''),
      data: String(v.data || '').slice(0, 10),
      portale: String(v.portale || ''),
      categorie: normalizzaCategorie(v.categorie),
      testo: String(v.testo || '').slice(0, 2000),
    }))
    .filter((v) => v.titolo || v.url || v.chiave);
}

// Righe grezze delle risposte dell'agente (output di
// `wrangler d1 execute radar-crm --json` con la query di scripts/motivi-scarto.mjs).
// Si tengono SOLO gli scarti: un'accettazione non spiega nulla del filtro.
export function vociDaRisposteAgente(rows, origine = 'agente') {
  const out = [];
  for (const r of rows || []) {
    if (!r || String(r.esito || '') !== 'scarta') continue;
    let tags = [];
    try { tags = normalizzaCategorie(JSON.parse(r.note_tags || '[]')); } catch { tags = []; }
    out.push({
      origine,
      fonte: 'agente',
      chiave: String(r.request_item_id || ''),
      richiesta: String(r.request_title || ''),
      titolo: String(r.title || ''),
      url: String(r.url || ''),
      data: r.updated_at ? new Date(Number(r.updated_at)).toISOString().slice(0, 10) : '',
      portale: String(r.portal || ''),
      categorie: tags,
      testo: String(r.note || '').slice(0, 2000),
    });
  }
  return out;
}

// Deduplica per (chiave, origine): un export riscaricato non gonfia i numeri.
// Le voci dell'agente e del browser restano distinte: sono giudizi diversi.
export function unisci(...liste) {
  const seen = new Set();
  const out = [];
  for (const lista of liste) {
    for (const v of lista || []) {
      const k = `${v.origine}|${v.chiave || v.url || v.titolo}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(v);
    }
  }
  return out;
}

// Sintesi per il report: conteggi, contributi affinabili, e l'elenco delle
// voci che NON affinano con il motivo (così si vede cosa manca a chi scarta).
//
// Le classi sono MUTUAMENTE ESCLUSIVE, in ordine di gravità: un motivo senza
// testo non è anche "testo corto", e non è nemmeno "solo convenienza" solo
// perché qualcuno gli ha messo un chip. Serve sapere il primo anello mancante.
export function classificaVoce(v) {
  const testo = String(v?.testo || '').trim();
  const cats = normalizzaCategorie(v?.categorie);
  if (!testo) return 'senza-motivo';
  if (testo.length < MIN_TESTO_AFFINABILE) return 'testo-corto';
  if (!cats.length) return 'senza-categoria';
  if (!cats.some(aiutaFiltro)) return 'solo-convenienza';
  return 'affinabile';
}

export function sintetizza(voci) {
  const lista = voci || [];
  const classi = lista.map((v) => ({ voce: v, classe: classificaVoce(v) }));
  const per = (c) => classi.filter((x) => x.classe === c).map((x) => x.voce);
  const affinabili = per('affinabile');
  return {
    totale: lista.length,
    affinabili: affinabili.length,
    soloConvenienza: per('solo-convenienza').length,
    senzaMotivo: per('senza-motivo').length,
    testoInsufficiente: per('testo-corto').length,
    senzaCategoria: per('senza-categoria').length,
    perOrigine: {
      sito: lista.filter((v) => v.fonte === 'sito').length,
      agente: lista.filter((v) => v.fonte === 'agente').length,
    },
    perCategoria: contaPerAffinamento(lista),
    classifica: classificaAffinamento(lista),
    affinabiliVoci: affinabili,
    senzaMotivoVoci: per('senza-motivo').slice(0, 50),
  };
}

const cella = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function rendiMarkdown(sintesi, { generatoIl = new Date().toISOString().slice(0, 10), fonti = [] } = {}) {
  const L = [];
  L.push('# Motivi di scarto — materiale per affinare il filtro', '');
  L.push(`Generato il ${generatoIl} da ${sintesi.totale} motivi (${sintesi.perOrigine.sito} dal sito, ${sintesi.perOrigine.agente} dall'agente).`);
  if (fonti.length) L.push('', 'Fonti: ' + fonti.join(', '));
  L.push('');
  L.push('## Cosa conta', '');
  L.push(`Un motivo affina il filtro solo se ha **almeno ${MIN_TESTO_AFFINABILE} caratteri** di testo e **almeno una categoria utile**.`);
  L.push('Gli scarti senza motivo e quelli solo sulla convenienza restano nel registro come memoria dell\'annuncio, ma non entrano qui.');
  L.push('');
  L.push('| | n |', '|---|---:|');
  L.push(`| Motivi raccolti | ${sintesi.totale} |`);
  L.push(`| **Affinabili** | **${sintesi.affinabili}** |`);
  L.push(`| Solo convenienza (prezzo) | ${sintesi.soloConvenienza} |`);
  L.push(`| Senza motivo | ${sintesi.senzaMotivo} |`);
  L.push(`| Testo troppo corto | ${sintesi.testoInsufficiente} |`);
  L.push(`| Senza categoria | ${sintesi.senzaCategoria} |`);
  L.push('');
  L.push('## Categorie ricorrenti', '');
  L.push('| Categoria | Affinabili | Totale | Ruolo |', '|---|---:|---:|---|');
  for (const r of sintesi.classifica) {
    L.push(`| ${cella(r.label)} | ${r.affinabili} | ${r.totale} | ${r.aiuta ? 'affina' : 'solo memoria'} |`);
  }
  L.push('');
  L.push('## Motivi affinabili, uno per riga', '');
  if (!sintesi.affinabiliVoci.length) {
    L.push('_Nessuno: al momento lo scarto non spiega abbastanza per correggere una regola._');
  } else {
    L.push('| Data | Origine | Categorie | Motivo | Annuncio |', '|---|---|---|---|---|');
    for (const v of sintesi.affinabiliVoci) {
      const cats = v.categorie.map(categoriaLabel).join(' · ');
      L.push(`| ${cella(v.data)} | ${cella(v.fonte)} | ${cella(cats)} | ${cella(v.testo)} | ${cella(v.titolo)} |`);
    }
  }
  if (sintesi.senzaMotivoVoci.length) {
    L.push('');
    L.push(`## Scarti senza motivo (${sintesi.senzaMotivo}, primi ${sintesi.senzaMotivoVoci.length})`, '');
    L.push('Da rivedere: se uno di questi era un errore del filtro, il perché non è stato registrato.');
    L.push('');
    for (const v of sintesi.senzaMotivoVoci) L.push(`- ${v.data || '?'} — ${v.titolo || v.url || v.chiave}`);
  }
  return L.join('\n') + '\n';
}