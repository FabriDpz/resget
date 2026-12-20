// Verifica che gli annunci degli AGGREGATORI esistano ancora sul portale d'origine.
// Caso reale: flatsearch 942fddb2 (via Battindarno, origin Wikicasa 31152501)
// ancora "online" sull'aggregatore ma l'annuncio originale risponde
// "Ci dispiace, purtroppo questo annuncio non è più disponibile".
//
// I link origine su flatsearch sono tracker: /api/property-analytics/<ID>/track
// (ID = id dell'annuncio sul portale d'origine). Si segue il redirect con la
// stessa pagina Playwright del run (headed, profilo persistente) e si valuta
// l'esito sulla pagina d'arrivo.
//
// Backfill descrizione: gli aggregatori spesso non copiano il testo
// dell'inserzionista (flatsearch ecd8fb7c → immobiliare 133727750 "NUDA
// PROPRIETÀ" visibile solo sull'originale). Se l'annuncio aggregato è vivo ma
// senza descrizione, si recupera dall'originale durante la verifica.
//
// Esiti: 'vivo' | 'morto' | 'sconosciuto'.
// Fail-closed sui BLOCCHI, non sulla verifica: 403/429/CAPTCHA/timeout NON
// significano annuncio morto → 'sconosciuto' (non esclude, si riprova al run dopo).
// Solo segnali espliciti di rimozione (404, 410 Gone, testo "non più
// disponibile", redirect alla home nuda del portale) producono 'morto'.
// Con più origini: vivo se ALMENO UNA è viva (l'annuncio esiste ancora).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { humanPause } from './human.mjs';
import { readJson, updateJson } from './json-store.mjs';
import { originKeyFromUrl } from './dedup.mjs';
import { freshCheck, selectedForCheck, normalizeSource, originsForCheck } from './listing-checks.mjs';

const CACHE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'origini-cache.json');

const DEAD_RE = /non\s+è\s+più\s+(?:disponibile|pubblicato)|non\s+più\s+disponibile|questo\s+non\s+è\s+più\s+disponibile|ha\s+cancellato\s+l['’]annuncio|l['’]inserzionista\s+lo\s+ha\s+disattivato|annuncio\s+(?:scaduto|rimosso|non\s+trovato|non\s+disponibile)|pagina\s+non\s+trovata|questo\s+annuncio\s+non\s+sembra\s+esserci\s+più|l['’]annuncio\s+che\s+cerchi\s+non|immobile\s+non\s+(?:più\s+)?disponibile|questo\s+annuncio\s+è\s+stato\s+(?:rimosso|venduto)|page\s+not\s+found|errore\s*404|404\s*not\s*found/i;
// Blocchi anti-bot: le pagine Cloudflare/DataDome contengono riferimenti a
// "403/404" che non c'entrano con l'annuncio → il check blocco viene PRIMA.
const BLOCK_RE = /captcha|sei un robot|are you a human|verify you are human|accesso negato|access denied|unusual traffic|you have been blocked|unable to access|security service to protect|checking your browser|just a moment|datadome|cf-chl|challenge-platform/i;

// URL dei portali d'origine noti: il tracker redirecta qui. La home nuda
// (pathname "/") dopo il redirect = annuncio sparito, il portale non sa dove mandarti.
const ORIGIN_BASE = [
  { re: /wikicasa/i, base: 'https://www.wikicasa.it' },
  { re: /immobiliare/i, base: 'https://www.immobiliare.it' },
  { re: /idealista/i, base: 'https://www.idealista.it' },
  { re: /subito/i, base: 'https://www.subito.it' },
  { re: /casa\.it/i, base: 'https://www.casa.it' },
  { re: /trovacasa/i, base: 'https://www.trovacasa.it' },
  { re: /allalaricerca|allaricerca/i, base: 'https://www.allaricerca.it' },
];

function loadCache() {
  return readJson(CACHE_FILE, {});
}

// E9: il save finale fa MERGE per chiave con il contenuto fresco su disco
// (dentro il lock): le verifiche scritte da altri processi nel frattempo non
// vengono sovrascritte. A parità di chiave vince la verifica più recente.
function saveCache(cache) {
  try {
    updateJson(CACHE_FILE, (disk) => {
      const merged = { ...disk };
      for (const [k, v] of Object.entries(cache)) {
        const cur = merged[k];
        if (!cur || String(v.verificatoIl || '') >= String(cur.verificatoIl || '')) {
          merged[k] = v;
        }
      }
      return merged;
    }, { default: {} });
  } catch { /* best effort */ }
}

function cacheFresh(entry) {
  return entry?.esito !== 'sconosciuto' && freshCheck(entry);
}

// Gli URL tracker mitula cambiano a ogni listing (t_pvid nuovo): un esito
// cached ottenuto col vecchio URL non descrive il link corrente → si riverifica.
// Le entry storiche senza urlVerificata su mitula sono per definizione ottenute
// con URL stantie (fix 09/12): mismatch forzato, si riverificano una volta.
function cacheUrlMismatch(entry, url, portale) {
  if (!entry || !url) return false;
  if (entry.urlVerificata) return entry.urlVerificata !== url;
  return /mitula/i.test(String(portale || '')) && entry.esito === 'morto';
}

// Card boilerplate degli aggregatori a link diretto (~150 char, nessun testo
// dell'inserzionista): anche con esito 'vivo' in cache si riapre l'origine per
// il backfill descrizione (fix 09/12: MG150 "seminterrato C2" invisibile).
// Un tentativo fallito (scheda senza contact) si riprova dopo 1 giorno, non
// a ogni run.
function needsDescBackfill(ad, entry) {
  // Il testo è già quello dell'inserzionista (backfill riuscito in un run
  // precedente): niente riaperture. Senza questo gate ogni run riapriva
  // l'origine di TUTTE le card corte backfillate (ritmo D4 sprecato).
  if (ad.descrizioneDaOrigine) return false;
  if (String(ad.descrizione || '').length >= 300) return false;
  // Vivo sull'origine ma descrizione ancora corta (backfill non riuscito):
  // ritenta dopo 1h, senza riverificare l'esito.
  if (entry?.esito === 'vivo' && entry.urlFinale && ORIGIN_HOST_RE.test(entry.urlFinale) && entry.verificatoIl) {
    return (Date.now() - new Date(entry.verificatoIl).getTime()) / 3600000 >= 1;
  }
  // Vivo ma urlFinale NON è un portale d'origine (rimbalzo mitula globale,
  // es. pisos.mitula.com/botalert): l'esito non descrive l'origine → riapri.
  if (entry?.esito === 'vivo') return !entry.urlFinale || !ORIGIN_HOST_RE.test(entry.urlFinale);
  // Scheda interna senza origine verificata: ritenta dopo 1h (il contact
  // tracker può rimbalzare una volta e funzionare al tentativo dopo).
  if (entry?.esito === 'sconosciuto' && entry.verificatoIl) {
    return (Date.now() - new Date(entry.verificatoIl).getTime()) / 3600000 >= 1;
  }
  return false;
}

// Domini di portali d'ORIGINE noti: un rimbalzo su pagine Mitula globali
// (pisos.mitula.com/botalert) NON prova che l'annuncio è vivo.
const ORIGIN_HOST_RE = /^https?:\/\/(?:[a-z0-9-]+\.)*(?:wikicasa\.it|immobiliare\.it|pcase\.it|idealista\.it|subito\.it|casa\.it|trovacasa\.it|bakeca\.it|attico\.it)(?:[/:?#]|$)/i;

export function classifyListingPage({ status, url, body = '' }) {
  if (status === 403 || status === 429 || BLOCK_RE.test(body)) return { esito: 'sconosciuto', bloccato: true, nota: 'Verifica bloccata' };
  if (!status) return { esito: 'sconosciuto', nota: 'Nessuna risposta HTTP' };
  const tracker = /^https?:\/\/(?:[^/]+\.)?(?:thribee\.com|flatsearch\.it)\//i.test(url || '');
  if ((status === 404 || status === 410) && tracker) return { esito: 'sconosciuto', nota: 'Errore del tracker, non dell’annuncio' };
  if (status === 404 || status === 410 || DEAD_RE.test(body)) return { esito: 'morto', evidenza: `HTTP ${status} — ${body.slice(0, 300)}` };
  let u;
  try { u = new URL(url); } catch { return { esito: 'sconosciuto' }; }
  if (ORIGIN_HOST_RE.test(url) && u.pathname === '/' && !u.search) return { esito: 'morto', nota: 'Redirect alla home del portale' };
  if (status >= 400 || body.trim().length < 80 || !ORIGIN_HOST_RE.test(url)) return { esito: 'sconosciuto', nota: 'La risposta non conferma una scheda annuncio' };
  return { esito: 'vivo' };
}

// Dalla scheda INTERNA mitula (adclickdetail?type=traffic) segue il link
// "Contact from <origine>" (clk.thribee.com) e valuta l'annuncio sul portale
// d'origine. Ritorna null se la pagina non è una scheda interna mitula.
// (09/12: Wikicasa 29606092 vivo, Pcase sc9674411 vivo — il tracker di listing
// da solo si ferma alla scheda interna; il contact può rimbalzare su botalert.)
async function mitulaOriginFromCard(page) {
  let u;
  try { u = new URL(page.url()); } catch { return null; }
  if (!/mitula/i.test(u.hostname) || !/\/adclickdetail\//.test(u.pathname) || !/type=traffic/.test(u.search)) return null;
  const urlFinale = page.url();
  const href = await page.evaluate(() => {
    const a = [...document.querySelectorAll('a[href]')].find((x) => /^https:\/\/clk\.thribee\.com\//.test(x.href) && /contact/i.test(x.textContent || ''));
    return a ? a.href : '';
  }).catch(() => '');
  if (href) {
    try {
      const resp = await page.goto(href, { waitUntil: 'domcontentloaded', timeout: 40000 });
      await humanPause(2000, 3000);
      const st = resp ? resp.status() : 0;
      const u3 = page.url();
      const body3 = await page.evaluate(() => document.body?.innerText?.slice(0, 4000) || '').catch(() => '');
      if (st === 403 || st === 429 || BLOCK_RE.test(body3)) {
        return { esito: 'sconosciuto', bloccato: true, urlFinale, nota: 'origine bloccata (anti-bot)' };
      }
      if (st === 404 || st === 410 || DEAD_RE.test(body3)) {
        return { esito: 'morto', urlFinale: u3, evidenza: `origine HTTP ${st} — ${body3.slice(0, 200)}` };
      }
      if (classifyListingPage({ status: st, url: u3, body: body3 }).esito === 'vivo') {
        return { esito: 'vivo', urlFinale: u3, nota: 'vivo sul portale d\'origine (via scheda mitula)' };
      }
      // Rimbalzo su pagina mitula globale (botalert): UNA riapertura della
      // scheda interna rigenera il contact tracker con paginaViewId fresco.
      if (/mitula/i.test(new URL(u3).hostname)) {
        await page.goto(urlFinale, { waitUntil: 'domcontentloaded', timeout: 40000 });
        await humanPause(2000, 3000);
        const href2 = await page.evaluate(() => {
          const a = [...document.querySelectorAll('a[href]')].find((x) => /^https:\/\/clk\.thribee\.com\//.test(x.href) && /contact/i.test(x.textContent || ''));
          return a ? a.href : '';
        }).catch(() => '');
        if (href2 && href2 !== href) {
          const resp2 = await page.goto(href2, { waitUntil: 'domcontentloaded', timeout: 40000 });
          await humanPause(2000, 3000);
          const st2 = resp2 ? resp2.status() : 0;
          const u2 = page.url();
          const body2 = await page.evaluate(() => document.body?.innerText?.slice(0, 4000) || '').catch(() => '');
          if (!(st2 === 403 || st2 === 429 || BLOCK_RE.test(body2))) {
            if (st2 === 404 || st2 === 410 || DEAD_RE.test(body2)) {
              return { esito: 'morto', urlFinale: u2, evidenza: `origine HTTP ${st2} — ${body2.slice(0, 200)}` };
            }
            if (classifyListingPage({ status: st2, url: u2, body: body2 }).esito === 'vivo') {
              return { esito: 'vivo', urlFinale: u2, nota: 'vivo sul portale d\'origine (via scheda mitula, 2° tentativo)' };
            }
          }
        }
      }
    } catch { /* contatto non raggiungibile */ }
  }
  // urlFinale resta la SCHEDA INTERNA (non l'eventuale rimbalzo globale):
  // il contact tracker può essere ritentato al prossimo run.
  return { esito: 'sconosciuto', urlFinale, nota: 'scheda interna mitula viva, origine non verificabile' };
}

// Naviga verso l'annuncio e valuta l'esito sulla pagina d'arrivo.
// trackUrl: tracker flatsearch; altrimenti url diretto dell'annuncio (mitula/trovit).
async function probe(page, { portale, id, trackUrl, url, urlBase }, { log = () => {} } = {}) {
  let resp = null;
  try {
    resp = await page.goto(trackUrl || url, { waitUntil: 'domcontentloaded', timeout: 40000 });
  } catch (e) {
    log(`[verifica] ${portale}/${id}: navigazione fallita (${String(e.message).slice(0, 60)}) → sconosciuto`);
    return { esito: 'sconosciuto', portale, id, urlFinale: '' };
  }
  await humanPause(1200, 2200);
  const status = resp ? resp.status() : 0;
  const urlFinale = page.url();
  const body = await page.evaluate(() => document.body?.innerText?.slice(0, 4000) || '').catch(() => '');
  // Falso 'morto' (09/12 pom.): la variante /track/web-app del tracker risponde
  // 404 con la pagina API Django ("Django REST framework / Track Property
  // Click Api") anche per annunci VIVI. Un 404 sul dominio del tracker NON
  // descrive l'annuncio → sconosciuto (mai morto da un endpoint tecnico).
  try {
    if (status === 404 && /flatsearch\.it|thribee\.com/i.test(new URL(urlFinale).hostname)) {
      if (urlBase && urlBase !== (trackUrl || url)) return probe(page, { portale, id, url: urlBase }, { log });
      return { esito: 'sconosciuto', portale, id, urlFinale, nota: '404 del tracker (endpoint tecnico), non dell\'annuncio' };
    }
  } catch { /* URL non parsabile: si prosegue */ }
  // PRIMA i blocchi: un 403 anti-bot NON è un annuncio morto.
  if (status === 403 || status === 429 || BLOCK_RE.test(body)) {
    return { esito: 'sconosciuto', bloccato: true, portale, id, urlFinale, nota: 'Verifica bloccata (anti-bot)' };
  }
  // 410 Gone = rimosso definitivamente (Subito lo usa per gli annunci scaduti).
  if (status === 404 || status === 410 || DEAD_RE.test(body)) {
    // Mitula (caso 09/12): gli URL salvati con parametri tracker STANTII
    // (t_pvid di un run precedente) rispondono "non è più disponibile" anche
    // per annunci VIVI. Prima di dichiarare morto, riprova una volta con la
    // URL nuda /adclickdetail/<id> (redirect server-side fresco).
    if (urlBase && urlBase !== (trackUrl || url)) {
      try {
        const resp2 = await page.goto(urlBase, { waitUntil: 'domcontentloaded', timeout: 40000 });
        await humanPause(1500, 2500);
        const st2 = resp2 ? resp2.status() : 0;
        const u2 = page.url();
        const body2 = await page.evaluate(() => document.body?.innerText?.slice(0, 4000) || '').catch(() => '');
        if (!(st2 === 403 || st2 === 429 || BLOCK_RE.test(body2))
          && !(st2 === 404 || st2 === 410 || DEAD_RE.test(body2)) && st2 < 400) {
          const origin2 = await mitulaOriginFromCard(page);
          if (origin2) return { ...origin2, portale, id };
          if (classifyListingPage({ status: st2, url: u2, body: body2 }).esito === 'vivo') {
            return { esito: 'vivo', portale, id, urlFinale: u2, nota: 'URL tracker stantia: viva la URL nuda' };
          }
        }
      } catch { /* retry fallito: sotto si valuta la pagina interna */ }
    }
    const originDead = await mitulaOriginFromCard(page);
    if (originDead) return { ...originDead, portale, id };
    return { esito: 'morto', portale, id, urlFinale, evidenza: `HTTP ${status} — ${body.slice(0, 300)}` };
  }
  // Mitula: scheda interna raggiunta via tracker fresco (type=traffic).
  const origin = await mitulaOriginFromCard(page);
  if (origin) return { ...origin, portale, id };
  // Redirect alla home nuda del portale d'origine = annuncio rimosso.
  try {
    const u = new URL(urlFinale);
    const bare = (u.pathname === '/' || u.pathname === '') && !u.search;
    const isOriginHome = !/flatsearch\.it|mitula|trovit/i.test(u.hostname) && bare;
    if (isOriginHome) return { esito: 'morto', portale, id, urlFinale };
  } catch { /* URL non parsabile: si prosegue */ }
  if (status >= 400) {
    return { esito: 'sconosciuto', portale, id, urlFinale };
  }
  // Rimbalzo su dominio Mitula GLOBALE (pisos.mitula.com/botalert, home…):
  // non è né la scheda né l'origine → nessun esito certo (mai 'vivo').
  try {
    const uf = new URL(urlFinale);
    if (/mitula/i.test(uf.hostname)) {
      return { esito: 'sconosciuto', portale, id, urlFinale, nota: 'rimbalzo su pagina mitula globale, annuncio non verificato' };
    }
  } catch { /* URL non parsabile */ }
  return { ...classifyListingPage({ status, url: urlFinale, body }), portale, id, urlFinale };
}

// Estrae la descrizione dell'inserzionista dalla pagina d'origine già aperta.
// Selettori noti per portale + fallback euristico (blocco dopo "Descrizione").
async function extractOriginDescription(page) {
  return page.evaluate(() => {
    const sels = ['.im-description__text', '.im-description', '[class*="description__text"]', '.comment .adCommentsLanguage', '.comment', '#description', '[class*="description"]'];
    for (const s of sels) {
      const el = document.querySelector(s);
      const t = el?.innerText?.trim();
      if (t && t.length > 80) return t.slice(0, 4000);
    }
    const body = document.body?.innerText || '';
    // Casa.it (ricognizione browser reale 09/12, Algardi/John Cage/Rosaspina):
    // dopo "Descrizione" c'è il selettore lingua ("Italiano\nEnglish…") e le
    // schede aste non hanno i delimitatori classici → taglio ampio.
    const c = body.match(/Descrizione\s*\n(?:(?:Italiano|English|Français|Deutsch|Español)\s*\n){0,4}([\s\S]{100,4000}?)(?:\nLEGGI TUTTO|\nLeggi tutto|\nCaratteristiche|\nContatta|\nAgenzia|\nDettagli|\nIndirizzo|\nMappa|\nRichiedi informazioni|\nAnnuncio pubblicato)/);
    if (c && !/^\s*(Italiano|English)\s*$/m.test(c[1].slice(0, 40))) return c[1].trim().slice(0, 4000);
    const m = body.match(/Descrizione\s*\n([\s\S]{100,4000}?)(?:\nLEGGI TUTTO|\nCaratteristiche|\nContatta|\nAgenzia)/);
    if (m) return m[1].trim().slice(0, 4000);
    // Wikicasa (30975552, ricognizione browser reale 09/12): il contenitore
    // della descrizione è un <div> SENZA classi né id, il testo segue il
    // blocco "Salva" della toolbar e finisce a "Leggi tutto"/"Informazioni
    // principali". Euristica sui paragrafi: righe singole senza newline.
    const wToolbar = body.split(/\nSalva\n/)[1];
    if (wToolbar) {
      const wCut = wToolbar.split(/\n(?:Leggi tutto|Informazioni principali|Caratteristiche|Spese e catasto)\b/)[0];
      const wParas = wCut.split(/\n+/).map((s) => s.trim())
        .filter((s) => s.length >= 60 && !/cookie|privacy|acconsent|©|partita iva|mutuo|condividi|street view/i.test(s));
      if (wParas.join(' ').length >= 200) return wParas.join('\n').slice(0, 4000);
    }
    // Wikicasa: nessun heading "Descrizione", il testo inizia con "Rif:" e
    // finisce prima di "Informazioni principali" (caso 09/12 MG150: il
    // "seminterrato C2" era invisibile sulla card mitula).
    const w = body.match(/(Rif:[\s\S]{80,4000}?)(?:\nInformazioni principali|\nCaratteristiche|\nContatta|\nSpese e catasto)/);
    if (w) return w[1].trim().slice(0, 4000);
    // Wikicasa SENZA "Rif:" (30975552, Cento listato Borgo Panigale): il testo
    // dell'inserzionista è il blocco più lungo prima di "Informazioni
    // principali"/"Caratteristiche". Euristica: paragrafi ≥200 char che non
    // sono boilerplate di navigazione; il più lungo vince.
    const cut = body.split(/\n(?:Informazioni principali|Caratteristiche|Spese e catasto|Contatta|Agenzia|Mappa)\b/)[0];
    const paras = cut.split(/\n{2,}|\n(?=[A-ZÀ-Ü])/).map((s) => s.trim())
      .filter((s) => s.length >= 200 && !/cookie|privacy|acconsent|©|partita iva|iscrizion|reclamo/i.test(s));
    if (paras.length) return paras.sort((a, b) => b.length - a.length)[0].slice(0, 4000);
    return '';
  }).catch(() => '');
}

// Verifica una singola origine seguendo il tracker flatsearch.
export async function verifyOne(page, { portale, id }, opts = {}) {
  return probe(page, { portale, id, trackUrl: `https://flatsearch.it/api/property-analytics/${id}/track` }, opts);
}

// Verifica un annuncio aprendo il suo URL diretto (aggregatori senza tracker,
// es. mitula/trovit: caso reale mitula-IT-8270000794305974691 "Spiacenti, ma
// questo non è più disponibile").
export async function verifyDirect(page, ad, opts = {}) {
  // Mitula: URL nuda senza parametri tracker (il t_pvid salvato invecchia e
  // produce falsi "non disponibile"). Solo per mitula: altri portali possono
  // richiedere i query params originali.
  let urlBase = '';
  if (/mitula/i.test(String(ad.portale || ''))) {
    try {
      const input = new URL(ad.url);
      const detail = /(?:^|\.)thribee\.com$/i.test(input.hostname) ? new URL(input.searchParams.get('detailPageUrl')) : input;
      if (/(?:^|\.)mitula\.it$/i.test(detail.hostname) && /^\/adclickdetail\//.test(detail.pathname)) urlBase = detail.origin + detail.pathname;
    } catch { /* tracker senza scheda interna valida */ }
  }
  return probe(page, { portale: ad.portale, id: ad.id, url: ad.url, urlBase }, opts);
}

// Portali aggregatori PURI: ogni loro annuncio rimanda a una fonte esterna,
// anche quando la card non dichiara la fonte (fix 09/12: la regex fonte mitula
// non matchava "in Wikicasa - Bologna - … - Tempocasa" → fonteAggregata vuota
// → 45 annunci su 200 mai verificati, link morti serviti come validi).
export const DIRECT_LINK_AGGREGATORS = new Set(['mitula', 'trovit']);

// Verifica le origini di tutti gli annunci (consigliato: solo i selezionati).
// Scrive ad.verificaOrigine = { esito, portale, id, verificatoIl, urlFinale } e
// ritorna il numero di annunci risultati morti. Cache condivisa per (portale,id).
// Aggregatori con link diretto (fonteAggregata o portale aggregatore puro,
// senza idsOrigine): verifica ad.url.
// Ricontrollo periodico degli esiti 'morto' sugli aggregatori a link diretto:
// gli annunci vengono disattivati e RIATTIVATI (regola utente 09/12) e i
// tracker mitula invecchiano → un morto di 3 giorni fa non è verità eterna.
const DEAD_RECHECK_DAYS = 3;
function deadStale(entry) {
  if (!entry || entry.esito !== 'morto' || !entry.verificatoIl) return false;
  const age = (Date.now() - new Date(entry.verificatoIl).getTime()) / 86400000;
  return age >= DEAD_RECHECK_DAYS;
}

export async function verifyOrigins(ads, page, { log = () => {}, force = false } = {}) {
  const cache = loadCache();
  let morti = 0, verificati = 0;
  for (const ad of ads) {
    const origini = originsForCheck(ad);
    const direct = !origini.length && /^https?:/i.test(ad.url || '');
    if (!origini.length && !direct) continue;
    const selected = selectedForCheck(ad);
    if (!selected && !force) continue;
    if (direct) {
      const key = `${String(ad.portale).toLowerCase()}|${ad.id}`;
      let entry = !force && cacheFresh(cache[key]) && !deadStale(cache[key]) && !cacheUrlMismatch(cache[key], ad.url, ad.portale) && !needsDescBackfill(ad, cache[key]) ? cache[key] : null;
      if (!entry) {
        entry = { ...(await verifyDirect(page, ad, { log })), verificatoIl: new Date().toISOString(), urlVerificata: ad.url };
        verificati++;
        await humanPause(2500, 4500);
      }
      // Fallback (caso MG150 09/12): il contact tracker rimbalza su botalert
      // in Playwright, ma l'URL dell'origine è già nota da un run precedente
      // (ad.urlOrigine) → apri l'annuncio originale DIRETTAMENTE, senza tracker.
      if (!entry.bloccato && ad.urlOrigine && ORIGIN_HOST_RE.test(ad.urlOrigine)
        && (entry.esito === 'sconosciuto' || (entry.esito === 'vivo' && String(ad.descrizione || '').length < 300))) {
        try {
          const r = await page.goto(ad.urlOrigine, { waitUntil: 'domcontentloaded', timeout: 40000 });
          await humanPause(1500, 2500);
          const st = r ? r.status() : 0;
          const u = page.url();
          const b = await page.evaluate(() => document.body?.innerText?.slice(0, 4000) || '').catch(() => '');
          if (!(st === 403 || st === 429 || BLOCK_RE.test(b))) {
            if (st === 404 || st === 410 || DEAD_RE.test(b)) {
              entry = { ...entry, esito: 'morto', urlFinale: u, nota: '', evidenza: `origine HTTP ${st} — ${b.slice(0, 200)}`, verificatoIl: new Date().toISOString() };
            } else if (classifyListingPage({ status: st, url: u, body: b }).esito === 'vivo') {
              entry = { ...entry, esito: 'vivo', urlFinale: u, nota: 'vivo sul portale d\'origine (URL origine diretta)', verificatoIl: new Date().toISOString() };
            }
          }
          await humanPause(2000, 3500);
        } catch { /* origine non raggiungibile: resta l'esito del probe */ }
      }
      if (!entry.verificatoIl) entry.verificatoIl = new Date().toISOString();
      // Gli 'sconosciuto' non si cachano (si riprovano al run dopo), TRANNE
      // quelli con nota (scheda interna/rimbalzo): cachati per il ritmo di
      // retry orario di needsDescBackfill.
      if (entry.esito !== 'sconosciuto' || entry.nota) cache[key] = entry;
      log(`[verifica] ${ad.id} ← ${ad.portale} (link diretto): ${entry.esito}`);
      ad.verificaOrigine = {
        esito: entry.esito,
        portale: ad.portale,
        id: ad.id,
        verificatoIl: entry.verificatoIl,
        urlFinale: entry.urlFinale || '',
        ...(entry.nota ? { nota: entry.nota } : {}),
        ...(entry.evidenza ? { evidenza: entry.evidenza } : {}),
      };
      // Vivo sull'ORIGINE (via scheda mitula): urlFinale è la pagina diretta
      // dell'inserzionista → link utente affidabile + backfill descrizione
      // (la card aggregatore non la copia: MG150 "seminterrato C2" era
      // invisibile sul testo card e passava i filtri).
      if (entry.esito === 'vivo' && entry.urlFinale && ORIGIN_HOST_RE.test(entry.urlFinale)) {
        ad.urlOrigine = entry.urlFinale;
        // idsOrigine dalla URL verificata: il dedup globale fonde la card
        // aggregatore col gemello diretto anche quando QUEL portale non è
        // stato raccolto nel run (immobiliare.it in cooldown, 09/12 pom.).
        const ok = originKeyFromUrl(entry.urlFinale);
        if (ok && ok !== `${normalizeSource(ad.portale)}:${ad.id}`) {
          const [p, oid] = ok.split(':');
          if (!Array.isArray(ad.idsOrigine)) ad.idsOrigine = [];
          if (!ad.idsOrigine.some((o) => String(o.id) === oid)) ad.idsOrigine.push({ portale: p, id: oid });
        }
        // Backfill quando la card è boilerplate (<300 char) e la pagina è
        // sull'origine: probe fresco (page già lì) o fallback urlOrigine.
        // Prima gate solo su entry.nota "origine": i 'vivo' del tracker senza
        // nota (redirect diretto all'inserzionista) non backfillavano mai
        // (09/12 pom.: 26 selezionati mitula su card corte, falsi BIG/SMA).
        const cardLen = String(ad.descrizione || '').length;
        let sullOrigine = false;
        try { sullOrigine = new URL(page.url()).href === new URL(entry.urlFinale).href; } catch { /* URL non parsabile */ }
        if (cardLen < 300 && sullOrigine && !ad.descrizioneDaOrigine) {
          const desc = await extractOriginDescription(page);
          // La card mitula è boilerplate (~150 char): il testo dell'origine
          // vince anche se più corto, purché sostanzioso (MG150 seminterrato
          // C2, 400 char, era stato scartato perché "più corto" della card).
          if (desc && desc.length > 80 && (desc.length > cardLen || cardLen < 300)) {
            ad.descrizione = desc;
            ad.descrizioneDaOrigine = true;
            log(`[verifica] ${ad.id}: descrizione integrata dall'origine (${desc.length} caratteri)`);
          }
        }
      }
      if (entry.esito === 'morto') morti++;
      if (entry.bloccato) { log('[verifica] blocco del portale: interrompo i controlli live di questo lotto.'); break; }
      continue;
    }
    let esitoFinale = 'sconosciuto';
    let dettaglio = null;
    let origineSconosciuta = false;
    for (const o of origini) {
      const key = `${String(o.portale).toLowerCase()}|${o.id}`;
      let entry = !force && cacheFresh(cache[key]) && !needsDescBackfill(ad, cache[key]) ? cache[key] : null;
      if (!entry) {
        const knownUrl = originKeyFromUrl(ad.urlOrigine) === `${normalizeSource(o.portale)}:${o.id}`;
        const result = knownUrl
          ? await verifyDirect(page, { portale: normalizeSource(o.portale), id: o.id, url: ad.urlOrigine }, { log })
          : await verifyOne(page, o, { log });
        entry = { ...result, verificatoIl: new Date().toISOString() };
        if (entry.esito !== 'sconosciuto') cache[key] = entry;
        verificati++;
        await humanPause(2500, 4500);
      }
      if (entry.bloccato) { origineSconosciuta = true; dettaglio = entry; break; }
      // Fallback (09/12 pom.): tracker tecnico in 404/bloccato ma l'URL
      // dell'origine è nota (ad.urlOrigine dai run precedenti) → apri
      // l'annuncio originale DIRETTAMENTE, come nel ramo a link diretto.
      if (!entry.bloccato && entry.esito === 'sconosciuto' && ad.urlOrigine && ORIGIN_HOST_RE.test(ad.urlOrigine)) {
        try {
          const r = await page.goto(ad.urlOrigine, { waitUntil: 'domcontentloaded', timeout: 40000 });
          await humanPause(1500, 2500);
          const st = r ? r.status() : 0;
          const u = page.url();
          const b = await page.evaluate(() => document.body?.innerText?.slice(0, 4000) || '').catch(() => '');
          if (!(st === 403 || st === 429 || BLOCK_RE.test(b))) {
            if (st === 404 || st === 410 || DEAD_RE.test(b)) {
              entry = { ...entry, esito: 'morto', urlFinale: u, evidenza: `origine HTTP ${st} — ${b.slice(0, 200)}`, verificatoIl: new Date().toISOString() };
              cache[key] = entry;
            } else if (classifyListingPage({ status: st, url: u, body: b }).esito === 'vivo') {
              entry = { ...entry, esito: 'vivo', urlFinale: u, nota: 'vivo sul portale d\'origine (URL origine diretta)', verificatoIl: new Date().toISOString() };
              cache[key] = entry;
            }
          }
          await humanPause(2000, 3500);
        } catch { /* origine non raggiungibile: resta l'esito del probe */ }
      }
      log(`[verifica] ${ad.id} ← ${o.portale}/${o.id}: ${entry.esito}`);
      if (entry.esito === 'vivo') {
        esitoFinale = 'vivo'; dettaglio = entry;
        // Backfill: aggregatore con descrizione assente o corta (<300, card
        // boilerplate/riassunto AI) → testo dall'originale. Se l'esito era in
        // cache la pagina non è sull'origine: riapri entry.urlFinale (09/12:
        // il gemello flatsearch di MG150 nascondeva "seminterrato C2").
        const cardLen = String(ad.descrizione || '').trim().length;
        if (cardLen < 300 && entry.urlFinale && ORIGIN_HOST_RE.test(entry.urlFinale)) {
          let sullOrigine = false;
          try { sullOrigine = new URL(page.url()).href === new URL(entry.urlFinale).href; } catch { /* URL non parsabile */ }
          if (!sullOrigine) {
            try {
              const r = await page.goto(entry.urlFinale, { waitUntil: 'domcontentloaded', timeout: 40000 });
              await humanPause(1500, 2500);
              const st = r ? r.status() : 0;
              const u = page.url();
              const b = await page.evaluate(() => document.body?.innerText?.slice(0, 4000) || '').catch(() => '');
              if (!(st === 403 || st === 429 || BLOCK_RE.test(b))) {
                if (st === 404 || st === 410 || DEAD_RE.test(b)) {
                  esitoFinale = 'morto';
                  entry = { ...entry, esito: 'morto', urlFinale: u, evidenza: `origine HTTP ${st} — ${b.slice(0, 200)}`, verificatoIl: new Date().toISOString() };
                  cache[key] = entry;
                  dettaglio = entry;
                }
                sullOrigine = classifyListingPage({ status: st, url: u, body: b }).esito === 'vivo';
                if (sullOrigine) entry = { ...entry, urlFinale: u };
              }
            } catch { /* origine non raggiungibile: niente backfill */ }
          }
          if (sullOrigine && esitoFinale === 'vivo') {
            const desc = await extractOriginDescription(page);
            if (desc && desc.length > 80 && (desc.length > cardLen || cardLen < 300)) {
              ad.descrizione = desc;
              ad.descrizioneDaOrigine = true;
              ad.urlOrigine = entry.urlFinale;
              log(`[verifica] ${ad.id}: descrizione integrata dall'origine (${desc.length} caratteri)`);
            }
            await humanPause(1500, 2500);
          }
        }
        if (esitoFinale === 'vivo') break;
      }
      if (entry.esito === 'morto') { esitoFinale = 'morto'; dettaglio = entry; }
      else if (entry.esito !== 'vivo') { origineSconosciuta = true; if (!dettaglio) dettaglio = entry; }
    }
    if (esitoFinale !== 'vivo' && origineSconosciuta) esitoFinale = 'sconosciuto';
    if (esitoFinale === 'vivo' && dettaglio?.urlFinale) ad.urlOrigine = dettaglio.urlFinale;
    ad.verificaOrigine = {
      esito: esitoFinale,
      portale: dettaglio?.portale || origini[0].portale,
      id: dettaglio?.id || origini[0].id,
      verificatoIl: dettaglio?.verificatoIl || new Date().toISOString(),
      urlFinale: dettaglio?.urlFinale || '',
      ...(dettaglio?.evidenza ? { evidenza: dettaglio.evidenza } : {}),
    };
    if (esitoFinale === 'morto') morti++;
    if (dettaglio?.bloccato) { log('[verifica] blocco del portale: interrompo i controlli live di questo lotto.'); break; }
  }
  saveCache(cache);
  log(`[verifica] origini: ${verificati} controlli live, ${morti} annunci morti`);
  return morti;
}
