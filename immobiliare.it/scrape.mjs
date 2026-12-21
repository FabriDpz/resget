// Scraper personale Immobiliare.it — Playwright + sito web statico (site/)
// Requisiti: vedi requisiti-immobilare.md
// Uso:
//   npm run scrape                 (browser visibile, come un utente normale)
//   npm run scrape -- --headless   (senza finestra)
//   npm run scrape -- --max-ads 50 --only pianoro
//   npm run login                  (login assistito, salva la sessione nel profilo)
// Credenziali (opzionali, mai nel codice): IMMOBILIARE_EMAIL, IMMOBILIARE_PASSWORD

import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { MIN_POI_RANK } from './poi-config.mjs';
import { analyzeFlip } from './flip.mjs';
import { detectNonResidential, applyFilters as coreApplyFilters, applyProfiles as coreApplyProfiles } from '../core/filters.mjs';
import { recordBlock, recordSuccess, inCooldown } from '../core/health.mjs';
import { attachResponseCapture } from '../core/response-capture.mjs';
import { fillTelefono, pagePhoneData } from '../core/phone.mjs';
import { getPortalSearchFilters } from '../core/portal-search-config.mjs';
import { setActiveProfile } from '../core/profile-context.mjs';
import { toApplyProfile, defaultProfile, isProfileId } from '../core/profiles.mjs';
import { getProfileRow } from '../core/profiles-db.mjs';
import { d1Client } from '../core/d1-api.mjs';
import { settingsEnv } from '../core/settings.mjs';
import { profileOutputName } from '../core/profile-files.mjs';
import { acquireRunLock } from '../core/run-lock.mjs';
import { startHeartbeat } from '../core/heartbeat.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROFILE_DIR = path.join(__dirname, 'profile');
const SITE_DIR = path.join(__dirname, 'site');

// ---------------------------------------------------------------- profilo (D64)

const args = process.argv.slice(2);
const hasFlag = (f) => args.includes(f);
const getOpt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

// --profile <id> (o RADAR_PROFILE_ID): stessa semantica del runner condiviso.
// Deve precedere OGNI lettura di getPortalSearchFilters: gli URL di ricerca
// (prezzoMassimo/superficieMinima) dipendono dai parametri del profilo.
const PROFILE_REQ = getOpt('--profile', process.env.RADAR_PROFILE_ID || null);
let profilo = null;
if (PROFILE_REQ) {
  if (!isProfileId(PROFILE_REQ)) {
    console.error(`[profilo] id non valido: ${PROFILE_REQ} (atteso [a-z][a-z0-9-]{1,31}). Esco.`);
    process.exit(1);
  }
  let daD1 = null;
  let erroreD1 = null;
  try {
    daD1 = await getProfileRow(d1Client(settingsEnv()), PROFILE_REQ, { includeDeleted: false });
  } catch (e) { erroreD1 = String(e?.message || e).slice(0, 160); }
  profilo = daD1 || defaultProfile(PROFILE_REQ);
  if (!profilo) {
    console.error(`[profilo] "${PROFILE_REQ}" non trovato in D1${erroreD1 ? ` (D1: ${erroreD1})` : ''} e non è un profilo di base. Esco.`);
    process.exit(1);
  }
  setActiveProfile(profilo);
  console.log(`[profilo ${profilo.id}] ${profilo.name} (${profilo.kind}${profilo.builtIn ? ', base' : ''}) — parametri da ${daD1 ? 'D1' : 'default'}${erroreD1 ? ` (D1 non raggiungibile: ${erroreD1})` : ''}`);
}
// Archivio unico (D64): nessuna cartella per profilo, il profilo va nel nome.
const PROFILO_ID = profilo ? profilo.id : null;
const OUTPUT_DIR = path.join(__dirname, 'output');

// ---------------------------------------------------------------- configurazione

// Superset di raccolta BIG/SMA/MIC: tetto 170k (10k oltre BIG) e minimo 20 m²
// per MIC, con almeno un locale. Gli esiti BIG/SMA restano valutati sul dettaglio.
const SEARCH_FILTERS = getPortalSearchFilters('immobiliare');
const COMMON_FILTERS = `prezzoMassimo=${SEARCH_FILTERS.maxPrice}&superficieMinima=${SEARCH_FILTERS.minAreaSqm}`
  + `&localiMinimo=${SEARCH_FILTERS.minRooms}&bathrooms[0]=${SEARCH_FILTERS.minBathrooms}`
  + `&ownershipTypes[0]=${SEARCH_FILTERS.ownershipTypeId}&noAste=${SEARCH_FILTERS.excludeAuctions ? 1 : 0}`;
const CATEGORY_FILTERS = `idCategoria=${SEARCH_FILTERS.propertyTypeId}`
  + `&idContratto=${SEARCH_FILTERS.contractTypeId}&idNazione=${SEARCH_FILTERS.countryId}`;

const VRT_BOLOGNA =
  '44.519129%2C11.229828%3B44.523463%2C11.251906%3B44.509516%2C11.257427%3B44.510116%2C11.267407%3B44.497753%2C11.269748%3B44.482524%2C11.258946%3B44.47815%2C11.287022%3B44.445016%2C11.294923%3B44.436448%2C11.308169%3B44.420691%2C11.310881%3B44.413699%2C11.293766%3B44.400256%2C11.30766%3B44.395161%2C11.301711%3B44.402707%2C11.276586%3B44.391475%2C11.265938%3B44.391107%2C11.300454%3B44.374176%2C11.301676%3B44.362932%2C11.287037%3B44.365856%2C11.306805%3B44.385201%2C11.310101%3B44.388501%2C11.319999%3B44.340158%2C11.320347%3B44.338203%2C11.33539%3B44.351075%2C11.339726%3B44.35307%2C11.350413%3B44.366377%2C11.344044%3B44.377596%2C11.365422%3B44.389486%2C11.35941%3B44.395125%2C11.394233%3B44.414891%2C11.395858%3B44.419917%2C11.414876%3B44.434177%2C11.40716%3B44.446221%2C11.415161%3B44.424077%2C11.438552%3B44.44513%2C11.473624%3B44.461404%2C11.464522%3B44.465211%2C11.471944%3B44.425302%2C11.615819%3B44.465874%2C11.493371%3B44.482222%2C11.483221%3B44.5027%2C11.491507%3B44.527779%2C11.457688%3B44.545155%2C11.453325%3B44.547944%2C11.439928%3B44.559666%2C11.432258%3B44.553702%2C11.420047%3B44.566882%2C11.412304%3B44.56859%2C11.395973%3B44.574941%2C11.391446%3B44.583365%2C11.404141%3B44.632007%2C11.426198%3B44.565632%2C11.381013%3B44.556303%2C11.336398%3B44.543785%2C11.334582%3B44.531244%2C11.31484%3B44.54106%2C11.307288%3B44.531185%2C11.293092%3B44.531966%2C11.261488%3B44.519129%2C11.229828';

const AREAS = [
  {
    name: 'Bologna (area salvata)',
    url: `https://www.immobiliare.it/search-list/?${CATEGORY_FILTERS}&${COMMON_FILTERS}&pag=1&vrt=${VRT_BOLOGNA}&id=183235176&imm_source=bookmarkricerche`,
  },
  {
    name: 'Pianoro',
    url: `https://www.immobiliare.it/vendita-case/pianoro/?${COMMON_FILTERS}`,
  },
  {
    name: 'San Lazzaro di Savena',
    url: `https://www.immobiliare.it/vendita-case/san-lazzaro-di-savena/?${COMMON_FILTERS}`,
  },
];

const LOGIN_ONLY = hasFlag('--login');
// --help/-h: uso ed uscita SENZA raccolta (parity con core/runner.mjs, incidente
// 08/12: uno scraper senza --help avviava un run reale su flag sconosciuto).
if (hasFlag('--help') || hasFlag('-h')) {
  console.log(`Uso: node immobiliare.it/scrape.mjs [opzioni]
  --max-ads N          tetto annunci (default 200, volume personale D4)
  --only <area>        solo un'area di ricerca
  --url <url>          ricerca custom
  --resume <json>      riprende da un JSON esistente
  --reapply-filters --resume <json>   riapplica i filtri BIG/SMA/MIC offline (valutatore core)
  --rebuild-site --resume <json>      rigenera il sito dal JSON senza browser
  --enrich --resume <json>            geocoding degli annunci senza coordinate
  --max-km N --min-poi N --min-bedrooms N   soglie dei filtri
  --profile <id>       esegue per un profilo di selezione (D64)
  --no-minimize        lascia visibile la finestra (debug)
  --headless --force --login`);
  process.exit(0);
}
const HEADLESS = hasFlag('--headless');
const NO_MINIMIZE = hasFlag('--no-minimize');
const MAX_ADS = parseInt(getOpt('--max-ads', '200'), 10);
const MIN_BEDROOMS = parseInt(getOpt('--min-bedrooms', '2'), 10); // override camere minime del profilo BIG
const ONLY_AREA = getOpt('--only', null);
const CUSTOM_URL = getOpt('--url', null);
const RESUME_FILE = getOpt('--resume', null); // JSON di un run precedente: salta gli annunci già raccolti
const REBUILD_SITE = hasFlag('--rebuild-site') || hasFlag('--sort-only'); // rigenera il sito da un JSON (--resume) senza browser (--sort-only: alias storico)
const REAPPLY_FILTERS = hasFlag('--reapply-filters'); // riapplica i filtri ai dati del JSON (--resume), senza browser
const FORCE = hasFlag('--force'); // ignora il cooldown 24h (solo dopo verifica manuale)
// Id nel registro salute/run-all: cartella immobiliare.it, id "immobiliare".
const HEALTH_ID = 'immobiliare';
const ENRICH = hasFlag('--enrich'); // aggiunge le coordinate agli annunci del JSON (--resume) che ne sono privi
const MAX_KM = parseFloat(getOpt('--max-km', '3')); // distanza max (linea d'aria) dal centro abitato più vicino
const MIN_POI = parseFloat(getOpt('--min-poi', String(MIN_POI_RANK))); // rank POI minimo (se il campo poi è presente)
const MAX_PAGES = 40;

// Comuni/centri abitati/distanza: fonte unica core/geo.mjs (il valutatore
// condiviso li applica; le copie locali divergevano da D16 area designata).

// ---------------------------------------------------------------- utilità "umane"

const rand = (min, max) => Math.floor(min + Math.random() * (max - min));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const humanPause = (min = 2000, max = 5000) => sleep(rand(min, max));
const log = (...a) => console.log(`[${new Date().toLocaleTimeString('it-IT')}]`, ...a);

class BlockedError extends Error {}

async function dismissCookies(page) {
  for (const re of [
    /continua senza accettare|continue without agreeing|rifiuta/i,
    /accetta tutto|agree\s*&?\s*close|accept all/i,
  ]) {
    try {
      const btn = page.locator('button', { hasText: re }).first();
      if (await btn.isVisible({ timeout: 1500 })) {
        await btn.click();
        await sleep(rand(500, 1200));
        return;
      }
    } catch { /* banner assente */ }
  }
}

async function humanScroll(page, steps = rand(3, 6)) {
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, rand(500, 1000));
    await sleep(rand(350, 900));
  }
}

async function checkBlocked(page, response) {
  if (response && (response.status() === 403 || response.status() === 429)) {
    throw new BlockedError(`HTTP ${response.status()} — possibile blocco anti-bot`);
  }
  const txt = await page.evaluate(() => document.body?.innerText?.slice(0, 3000) || '');
  if (/captcha|sei un robot|are you a human|accesso negato|access denied/i.test(txt)) {
    throw new BlockedError('CAPTCHA o pagina di blocco rilevata');
  }
}

// ---------------------------------------------------------------- login

async function isLoggedIn(page) {
  await page.goto('https://www.immobiliare.it/user/searches/', {
    waitUntil: 'domcontentloaded', timeout: 45000,
  });
  await sleep(2000);
  if (/\/login/i.test(page.url())) return false;
  const hasLoginForm = await page.locator('input[name="password"]').count();
  return hasLoginForm === 0;
}

async function ensureLogin(page) {
  if (await isLoggedIn(page)) {
    log('Sessione già attiva (profilo persistente).');
    return true;
  }
  log('Sessione non attiva: provo il login…');
  await page.goto('https://www.immobiliare.it/login/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await dismissCookies(page);
  await humanPause(1000, 2500);

  const email = process.env.IMMOBILIARE_EMAIL;
  const password = process.env.IMMOBILIARE_PASSWORD;
  if (email && password) {
    try {
      await page.locator('input[name="email"]').fill('');
      await page.locator('input[name="email"]').pressSequentially(email, { delay: rand(50, 130) });
      await humanPause(600, 1500);
      await page.locator('input[name="password"]').pressSequentially(password, { delay: rand(50, 130) });
      await humanPause(800, 1800);
      await page.locator('button', { hasText: /^ACCEDI$/i }).first().click();
      await page.waitForLoadState('domcontentloaded');
      await humanPause(3000, 5000);
      if (!/\/login/i.test(page.url())) {
        log('Login automatico riuscito.');
        return true;
      }
      log('Login automatico non completato (OTP/verifica?): attendo login manuale…');
    } catch (e) {
      log('Login automatico fallito:', e.message, '— attendo login manuale…');
    }
  } else {
    log('Variabili IMMOBILIARE_EMAIL / IMMOBILIARE_PASSWORD non impostate.');
  }

  if (HEADLESS) {
    log('Modalità headless: impossibile login manuale. Continuo come ospite (dati pubblici).');
    return false;
  }
  log('>>> Completa il login nella finestra del browser (hai 5 minuti). <<<');
  const deadline = Date.now() + 5 * 60 * 1000;
  while (Date.now() < deadline) {
    await sleep(4000);
    try {
      if (!/\/login/i.test(page.url()) && (await page.locator('input[name="password"]').count()) === 0) {
        log('Login manuale completato.');
        return true;
      }
    } catch { /* navigazione in corso */ }
  }
  log('Timeout login: continuo come ospite (i dati degli annunci sono pubblici).');
  return false;
}

// ---------------------------------------------------------------- listing + paging

async function extractCards(page) {
  return page.evaluate(() => {
    const out = [];
    for (const li of document.querySelectorAll('li.nd-list__item')) {
      const a = li.querySelector('a[href*="/annunci/"]');
      if (!a) continue;
      const m = a.href.match(/\/annunci\/(\d+)/);
      if (!m) continue;
      out.push({ id: m[1], url: `https://www.immobiliare.it/annunci/${m[1]}/` });
    }
    return out;
  });
}

// Card dalla response JSON che la pagina già riceve (api-next/search-list/listings,
// osservata sulla ricerca salvata /search-list/ — ricognizione 08/12/2026).
// Cattura PASSIVA: nessuna richiesta extra. Stessa semantica del DOM: solo entry
// con seo.url /annunci/{id}/, URL canonico identico a extractCards().
// Ritorna [] se il capture non ha un payload per la pagina richiesta → fallback DOM.
function cardsFromCapture(cap, pageNum) {
  for (let i = cap.entries.length - 1; i >= 0; i--) {
    const e = cap.entries[i];
    let pag = 1;
    try {
      const u = new URL(e.url);
      const p = u.searchParams.get('pag');
      if (p == null && pageNum !== 1) continue; // pagina ignota: usa solo per pag 1
      if (p != null) pag = parseInt(p, 10);
    } catch { continue; }
    if (pag !== pageNum) continue;
    const results = e.body?.results;
    if (!Array.isArray(results)) continue;
    const out = [];
    for (const r of results) {
      const m = String(r?.seo?.url || '').match(/\/annunci\/(\d+)/);
      if (!m) continue;
      out.push({ id: m[1], url: `https://www.immobiliare.it/annunci/${m[1]}/` });
    }
    if (out.length) return out;
  }
  return [];
}

async function collectArea(page, area) {
  log(`Area "${area.name}": apro la ricerca…`);
  // Capture additivo (policy D4): ascolto delle response listings già in volo.
  const cap = attachResponseCapture(page, { urlPattern: /api-next\/search-list\/listings/i, maxEntries: 50, log });
  // try/finally: il listener va rimosso anche se goto/checkBlocked throw
  // (BlockedError): altrimenti si accumula un listener per area interrotta.
  try {
  const resp = await page.goto(area.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await checkBlocked(page, resp);
  await dismissCookies(page);
  try {
    await page.waitForSelector('li.nd-list__item a[href*="/annunci/"]', { timeout: 20000 });
  } catch {
    log(`  Nessun annuncio trovato per "${area.name}".`);
    return [];
  }
  await humanPause(1500, 3000);

  const totalMatch = await page.evaluate(() => {
    const m = document.body.innerText.match(/\d[\d.,]*\s*(risultat[oi]|annunc[io])/i);
    return m ? m[0] : null;
  });
  if (totalMatch) log(`  Conteggio dichiarato: ${totalMatch}`);

  const found = new Map();
  let pageNum = 1;
  let prevFirstId = null;
  let partialReason = null;
  while (pageNum <= MAX_PAGES) {
    await humanScroll(page);
    // Fonte preferita: payload XHR catturato; fallback ESATTO al DOM se vuoto.
    const xhrCards = cardsFromCapture(cap, pageNum);
    const cards = xhrCards.length ? xhrCards : await extractCards(page);
    if (xhrCards.length) log(`  Pagina ${pageNum}: ${xhrCards.length} card dal payload XHR catturato (fonte preferita)`);
    const firstId = cards[0]?.id;
    if (prevFirstId && firstId === prevFirstId) break; // pagina ripetuta: stop
    prevFirstId = firstId;
    let nuovi = 0;
    for (const c of cards) {
      if (!found.has(c.id)) { found.set(c.id, { ...c, area: area.name }); nuovi++; }
    }
    log(`  Pagina ${pageNum}: ${cards.length} card, ${nuovi} nuovi (totale area: ${found.size})`);

    // Preferisci il link successivo; il DOM click resta fallback se manca href.
    let nextLink = page.locator('a', { hasText: /successiva/i }).first();
    let hasNext = false;
    try { hasNext = await nextLink.isVisible({ timeout: 1500 }); } catch { /* no */ }
    if (!hasNext) {
      const numLink = page.locator(`a[href*="pag=${pageNum + 1}"]`).first();
      try { hasNext = await numLink.isVisible({ timeout: 1000 }); } catch { /* no */ }
      if (hasNext) nextLink = numLink;
    }
    if (!hasNext) break;

    try {
      await humanPause(2000, 4500);
      const href = await nextLink.getAttribute('href');
      if (href) {
        // Navigare all'href evita che un overlay intercetti il click sul controllo.
        const currentUrl = new URL(page.url());
        const targetUrl = new URL(href, currentUrl);
        if (targetUrl.origin !== currentUrl.origin) {
          throw new Error(`link di paginazione fuori origine: ${targetUrl.origin}`);
        }
        const response = await page.goto(targetUrl.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await checkBlocked(page, response);
      } else {
        await nextLink.click();
        await page.waitForLoadState('domcontentloaded');
      }
      await dismissCookies(page);
      await page.waitForSelector('li.nd-list__item a[href*="/annunci/"]', { timeout: 20000 });
      const nextCards = await extractCards(page);
      if (firstId && nextCards[0]?.id === firstId) {
        throw new Error('la pagina successiva mostra ancora gli stessi annunci');
      }
    } catch (e) {
      if (e instanceof BlockedError) throw e;
      partialReason = `pagina ${pageNum + 1}: ${e.message}`;
      log(`  Paginazione incompleta dopo ${found.size} card (${partialReason}).`);
      break;
    }
    await humanPause(1500, 3000);
    pageNum++;
  }
  return { cards: [...found.values()], partialReason };
  } finally {
    cap.stop();
  }
}

// ---------------------------------------------------------------- dettaglio annuncio

function mapDetail(re, url, areaName) {
  const p = re.properties?.[0] || {};
  const loc = p.location || {};
  // codeName è spesso vuoto: match sul nome (case-insensitive)
  const feat = (reName) => (p.primaryFeatures || []).find((f) => reName.test(String(f.name || '')));
  const yesNo = (reName) => {
    const f = feat(reName);
    if (!f || f.value == null) return '';
    return f.value ? 'Sì' : 'No';
  };
  const arredato = (() => {
    const un = feat(/non arredato/i);
    const fu = feat(/(^|\s)arredato/i);
    if (fu && !/non/i.test(fu.name) && fu.value) return 'Sì';
    if (un && un.isVisible) return 'No';
    return '';
  })();
  const surfElems = p.surfaceConstitution?.surfaceConstitutionElements || [];
  const surfaceDetail = surfElems
    .map((s) => `${s.constitution}: ${s.floor?.value || '-'}, ${s.surface}, coeff. ${s.percentage}%, ${s.surfaceType}, comm. ${s.commercialSurface}`)
    .join(' | ');
  const epoch = (s) => (s ? new Date(s * 1000).toISOString().slice(0, 10) : '');
  const num = (v) => {
    const n = parseInt(String(v ?? '').replace(/[^\d]/g, ''), 10);
    return Number.isFinite(n) ? n : null;
  };
  const surfaceNum = (() => {
    const m = String(p.surface || '').replace(',', '.').match(/([\d.]+)/);
    return m ? parseFloat(m[1]) : null;
  })();
  const out = {
    id: String(re.id),
    url,
    area: areaName,
    titolo: re.title || '',
    comune: loc.city || '',
    provincia: loc.province || '',
    zona: [loc.macrozone, loc.microzone].filter(Boolean).join(' / '),
    indirizzo: [loc.address, loc.streetNumber].filter(Boolean).join(' '),
    lat: loc.latitude ?? null,
    lon: loc.longitude ?? null,
    prezzo: re.price?.value ?? null,
    prezzoMq: re.price?.pricePerSquareMeter || '',
    tipologia: p.typologyValue || p.caption || '',
    locali: num(p.rooms),
    camere: num(p.bedRoomsNumber),
    bagni: num(p.bathrooms),
    superficieMq: surfaceNum,
    piano: p.floor?.value || '',
    pianoSolo: p.floor?.floorOnlyValue || '',
    pianiEdificio: p.floors || '',
    ascensore: p.elevator == null ? '' : p.elevator ? 'Sì' : 'No',
    cucina: p.kitchenStatus || '',
    arredato,
    balcone: yesNo(/balcone/i),
    terrazzo: yesNo(/terrazz/i),
    cantina: yesNo(/cantina/i),
    stato: p.condition || '',
    ape: p.energy?.energyStatus || '',
    riscaldamento: p.energy?.heatingType || '',
    speseCondominio: p.costs?.condominiumExpenses || '',
    altreCaratteristiche: (p.features || p.ga4features || []).join('; '),
    dettaglioSuperficie: surfaceDetail,
    agenzia: re.advertiser?.agency?.displayName || re.advertiser?.supervisor?.displayName || '',
    // Telefono difensivo: il JSON dettaglio non documenta un campo phone
    // (advertiser espone displayName; il numero è dietro "mostra numero",
    // vietato D4). Se assente resta '' → fallback centrale sul testo.
    telefono: String(re.advertiser?.agency?.phone || re.advertiser?.supervisor?.phone || re.advertiser?.phones?.[0] || '').trim(),
    aggiornatoIl: epoch(re.updatedAt),
    pubblicatoIl: epoch(re.createdAt),
    descrizione: p.description || '',
    foto: p.multimedia?.photos?.[0]?.urls?.large || '',
    fotoLista: (p.multimedia?.photos || [])
      .filter((f) => !/planimetria/i.test(f.caption || ''))
      .slice(0, 3).map((f) => f.urls?.large || f.urls?.medium || '').filter(Boolean),
    // Planimetrie: fonte primaria multimedia.floorplans; fallback su foto con
    // caption "planimetria" (alcuni annunci la caricano tra le foto). Il conteggio
    // reale delle camere (camerePlanimetria) è una verifica visiva fatta a valle.
    planimetrie: (() => {
      const fps = (p.multimedia?.floorplans || []).map((f) => ({
        url: f.urls?.large || f.urls?.xxl || '',
        caption: f.caption || '',
      }));
      if (fps.length) return fps;
      return (p.multimedia?.photos || [])
        .filter((f) => /planimetria/i.test(f.caption || ''))
        .map((f) => ({ url: f.urls?.large || f.urls?.xxl || '', caption: f.caption || '' }));
    })(),
    planimetriaUrl: '',
    camerePlanimetria: null,
    notaPlanimetria: '',
    scrapedAt: new Date().toISOString(),
  };
  out.planimetriaUrl = out.planimetrie[0]?.url || '';
  return out;
}

async function extractDetailDom(page, url, areaName) {
  // Fallback se __NEXT_DATA__ non contiene detailData
  return page.evaluate(({ url, areaName }) => {
    const pairs = {};
    for (const dt of document.querySelectorAll('dl dt')) {
      const k = dt.innerText.trim();
      const dd = dt.nextElementSibling;
      if (k && dd && dd.tagName === 'DD') pairs[k] = dd.innerText.trim();
    }
    const h1 = document.querySelector('h1')?.innerText?.trim() || '';
    let desc = '';
    const dh = [...document.querySelectorAll('h2,h3')].find((h) => /descrizione/i.test(h.innerText));
    if (dh) {
      const sec = dh.closest('section') || dh.parentElement?.parentElement;
      if (sec) desc = sec.innerText.replace(/^descrizione\s*/i, '').trim();
    }
    const agency = document.querySelector('[class*="gency"]')?.innerText?.split('\n')[0] || '';
    return { pairs, h1, desc, agency, url, areaName };
  }, { url, areaName });
}

async function scrapeDetail(page, ad) {
  const resp = await page.goto(ad.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await checkBlocked(page, resp);
  await page.waitForSelector('#__NEXT_DATA__', { timeout: 20000 }).catch(() => {});
  await humanPause(1500, 3000);
  await humanScroll(page, rand(2, 4)); // comportamento naturale + lazy-load

  const re = await page.evaluate(() => {
    try {
      const el = document.getElementById('__NEXT_DATA__');
      if (!el) return null;
      const j = JSON.parse(el.textContent);
      return j?.props?.pageProps?.detailData?.realEstate || null;
    } catch { return null; }
  });

  if (re) {
    const out = mapDetail(re, ad.url, ad.area);
    // Scraper standalone (non passa dal runner): stesso fallback centralizzato
    // sulla pagina già aperta — JSON-LD telephone / href tel: / testo (D4).
    const ph = await pagePhoneData(page);
    fillTelefono(out, { ld: ph.ld, telHrefs: ph.telHrefs });
    return out;
  }

  log(`  ${ad.id}: JSON non disponibile, uso il DOM…`);
  const dom = await extractDetailDom(page, ad.url, ad.area);
  const num = (v) => {
    const n = parseInt(String(v ?? '').replace(/[^\d]/g, ''), 10);
    return Number.isFinite(n) ? n : null;
  };
  const out = {
    id: ad.id, url: ad.url, area: ad.area, titolo: dom.h1,
    comune: '', provincia: '', zona: '', indirizzo: '',
    prezzo: num(dom.pairs['Prezzo']), prezzoMq: dom.pairs['Prezzo al m²'] || '',
    tipologia: dom.pairs['Tipologia'] || '', locali: num(dom.pairs['Locali']),
    camere: num(dom.pairs['Camere da letto']), bagni: num(dom.pairs['Bagni']),
    superficieMq: num(dom.pairs['Superficie']), piano: dom.pairs['Piano'] || '',
    pianoSolo: dom.pairs['Piano'] || '', pianiEdificio: dom.pairs['Piani edificio'] || '',
    ascensore: dom.pairs['Ascensore'] || '', cucina: dom.pairs['Cucina'] || '',
    arredato: dom.pairs['Arredato'] || '', balcone: dom.pairs['Balcone'] || '',
    terrazzo: dom.pairs['Terrazzo'] || '', cantina: dom.pairs['Cantina'] || '', stato: '', ape: '',
    riscaldamento: dom.pairs['Riscaldamento'] || '',
    speseCondominio: dom.pairs['Spese condominio'] || '',
    altreCaratteristiche: '', dettaglioSuperficie: '', agenzia: dom.agency, telefono: '',
    aggiornatoIl: '', pubblicatoIl: '', descrizione: dom.desc, foto: '',
    planimetrie: [], planimetriaUrl: '', camerePlanimetria: null, notaPlanimetria: '',
    scrapedAt: new Date().toISOString(),
  };
  const ph = await pagePhoneData(page);
  fillTelefono(out, { ld: ph.ld, telHrefs: ph.telHrefs });
  return out;
}

// ---------------------------------------------------------------- filtri
// Incremento C (valutatore unico): i filtri LOCALI duplicati (PROFILES con
// monolocaleIsCamera=true residuo pre-D18, applyFilters senza D16/D17/D21/D22,
// MIC a gate locali===1, detectNonResidential ridotta) sono stati rimossi.
// La valutazione usa core/filters.mjs come runner e build: stessa policy,
// stessi esiti. detectNonResidential condivisa anche per l'analisi FLIP.

// Profili e valutatore: fonte unica core/filters.mjs (D17/D18/D27 correnti).
// applyProfiles resta il nome usato dai call site storici; delega al core con
// le opzioni CLI locali (--max-km/--min-poi/--min-bedrooms preservate).
function applyProfiles(ad) {
  // D64: con un profilo vendita si valuta col suo applyFilters singolo e si
  // replica l'esito sui tre campi storici; senza profilo resta il triplo.
  if (profilo && profilo.kind === 'vendita' && toApplyProfile(profilo)) {
    const r = coreApplyFilters(ad, toApplyProfile(profilo), {
      maxKm: profilo.params?.maxKm ?? MAX_KM,
      minPoi: profilo.params?.minPoi ?? MIN_POI,
    });
    delete ad.motivazioneFiltro;
    return {
      convertibile: r.convertibile, centroVicino: r.centroVicino, distanzaKm: r.distanzaKm,
      esito: r.esito, motivazione: r.motivazione, reasonCodes: r.reasonCodes,
      esitoSma: r.esito, motivazioneSma: r.motivazione, reasonCodesSma: r.reasonCodes,
      esitoMic: r.esito, motivazioneMic: r.motivazione, reasonCodesMic: r.reasonCodes,
    };
  }
  return coreApplyProfiles(ad, { maxKm: MAX_KM, minPoi: MIN_POI, minBedrooms: MIN_BEDROOMS });
}

// ---------------------------------------------------------------- analisi FLIP

// Calcola ad.flip su tutto il dataset. Va chiamata dopo applyProfiles, prima
// di scrivere il JSON.
function runFlipAnalysis(ads) {
  analyzeFlip(ads, { detectNonResidential });
}

// Rigenera il sito statico (build-site.mjs) dal JSON indicato. Best effort:
// un errore del builder non deve far fallire lo scraping.
function rebuildSite(jsonPath) {
  try {
    const r = spawnSync(process.execPath, [path.join(__dirname, 'build-site.mjs'), '--resume', jsonPath], {
      stdio: 'inherit',
      cwd: __dirname,
    });
    if (r.status !== 0) log('Build sito: terminato con errori (vedi sopra).');
  } catch (e) {
    log(`Build sito saltato: ${e.message}`);
  }
}

// ---------------------------------------------------------------- main

async function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const jsonPath = path.join(OUTPUT_DIR, profileOutputName('annunci', stamp, PROFILO_ID));

  if (ENRICH && !RESUME_FILE) throw new Error('--enrich richiede --resume <json>');
  if (REBUILD_SITE || REAPPLY_FILTERS) {
    if (!RESUME_FILE) throw new Error('--rebuild-site/--reapply-filters richiede --resume <json>');
    const prev = JSON.parse(fs.readFileSync(RESUME_FILE, 'utf8'));
    if (REAPPLY_FILTERS) {
      for (const ad of prev) {
        const before = ad.esito;
        Object.assign(ad, applyProfiles(ad));
        if (ad.esito !== before) log(`  ${ad.id}: ${before} → ${ad.esito} (${ad.motivazione})`);
      }
      runFlipAnalysis(prev);
      fs.writeFileSync(RESUME_FILE, JSON.stringify(prev, null, 2));
      log(`Filtri riapplicati a ${prev.length} annunci (JSON aggiornato, analisi FLIP inclusa).`);
    } else if (!prev.every((a) => a.flip)) {
      runFlipAnalysis(prev);
      fs.writeFileSync(RESUME_FILE, JSON.stringify(prev, null, 2));
    }
    const sel = prev.filter((a) => a.esito === 'Selezionato').length;
    const selSma = prev.filter((a) => a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato').length;
    const flipN = prev.filter((a) => a.flip?.candidato).length;
        log(`${prev.length} annunci (${sel} selezionati BIG, ${selSma} selezionati SMA, ${flipN} candidati FLIP).`);
    rebuildSite(RESUME_FILE);
    return;
  }

  // Cooldown anti-ban (policy D4, come core/runner.mjs): dopo un blocco si
  // salta per 24h. Exit 3 = bloccato/saltato (distinto da errore), --force ignora.
  const cd = inCooldown(HEALTH_ID);
  if (cd && !FORCE) {
    log(`In cooldown fino a ${cd.until} (${cd.hoursLeft}h residue) — ultimo blocco: ${cd.reason}. Salto (usa --force per ignorare).`);
    process.exitCode = 3;
    return;
  }

  let context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: HEADLESS,
    locale: 'it-IT',
    timezoneId: 'Europe/Rome',
    viewport: { width: 1366, height: 900 },
    args: ['--disable-blink-features=AutomationControlled', ...(!HEADLESS && !NO_MINIMIZE ? ['--start-minimized'] : [])],
  });
  let page = context.pages()[0] || (await context.newPage());
  page.setDefaultTimeout(30000);
  // D64: run headed ma finestra ridotta a icona (fallback CDP, fail-open).
  if (!HEADLESS && !NO_MINIMIZE) {
    try {
      const sess = await context.newCDPSession(page);
      const { windowId, bounds } = await sess.send('Browser.getWindowForTarget');
      if (bounds?.windowState !== 'minimized') {
        await sess.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
      }
    } catch { /* finestra già ridotta o CDP non disponibile */ }
  }

  const ads = [];
  if (RESUME_FILE) {
    try {
      const prev = JSON.parse(fs.readFileSync(RESUME_FILE, 'utf8'));
      ads.push(...prev);
      log(`Resume: ${prev.length} annunci già raccolti da ${path.basename(RESUME_FILE)}`);
    } catch (e) {
      log(`Resume non leggibile (${e.message}): parto da zero.`);
    }
  }
  const doneIds = new Set(ads.map((a) => a.id));

  // Apre la homepage e si ferma su qualsiasi blocco, senza alterare il profilo.
  const openHome = async () => {
    const resp = await page.goto('https://www.immobiliare.it/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await checkBlocked(page, resp);
    await dismissCookies(page);
  };

  // --enrich: recupera le coordinate degli annunci del JSON che ne sono privi
  if (ENRICH) {
    const missing = ads.filter((a) => a.lat == null || a.lon == null);
    log(`Enrich: ${missing.length} annunci senza coordinate su ${ads.length}`);
    try {
      await openHome();
      let i = 0;
      for (const ad of missing) {
        i++;
        log(`[${i}/${missing.length}] Coordinate annuncio ${ad.id}…`);
        try {
          await page.goto(ad.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
          await checkBlocked(page);
          await page.waitForSelector('#__NEXT_DATA__', { timeout: 20000 }).catch(() => {});
          const loc = await page.evaluate(() => {
            try {
              const j = JSON.parse(document.getElementById('__NEXT_DATA__').textContent);
              const l = j.props?.pageProps?.detailData?.realEstate?.properties?.[0]?.location;
              return l ? { lat: l.latitude ?? null, lon: l.longitude ?? null } : null;
            } catch { return null; }
          });
          if (loc?.lat != null) {
            ad.lat = loc.lat;
            ad.lon = loc.lon;
            log(`  → ${ad.lat}, ${ad.lon}`);
          } else {
            log('  → coordinate non trovate');
          }
        } catch (e) {
          if (e instanceof BlockedError) {
            log(`STOP: ${e.message}. Nessun aggiramento.`);
            recordBlock(HEALTH_ID, e.message);
            process.exitCode = 3;
            break;
          }
          log(`  Errore: ${e.message}`);
        }
        fs.writeFileSync(RESUME_FILE, JSON.stringify(ads, null, 2)); // backup incrementale
        if (i < missing.length) await sleep(rand(5000, 10000));
      }
      for (const ad of ads) {
        Object.assign(ad, applyProfiles(ad));
      }
      runFlipAnalysis(ads);
      fs.writeFileSync(RESUME_FILE, JSON.stringify(ads, null, 2));
      const sel = ads.filter((a) => a.esito === 'Selezionato').length;
      const selSma = ads.filter((a) => a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato').length;
      log(`Enrich completato: ${ads.length} annunci (${sel} selezionati BIG, ${selSma} selezionati SMA). JSON + sito aggiornati.`);
      rebuildSite(RESUME_FILE);
    } finally {
      try { await context.close(); } catch { /* già chiuso */ }
    }
    return;
  }

  let browserClosed = false;
  context.on('close', () => { browserClosed = true; });
  page.on('close', () => { browserClosed = true; });
  let blocked = null; // messaggio del blocco (null = nessun blocco)
  let runError = null;
  const partialReasons = [];
  const startedAt = Date.now();
  const adsAtStart = ads.length;
  // D64: lock e battito col suffisso del profilo (l'archivio è unico: senza
  // suffisso due profili sullo stesso portale si bloccherebbero a vicenda).
  const lock = acquireRunLock(OUTPUT_DIR, { log, profileId: PROFILO_ID });
  if (!lock.ok) {
    log(`${HEALTH_ID} GIÀ IN ESECUZIONE (pid ${lock.holder.pid}, da ${lock.holder.startedAt}). Esco senza toccare nulla (exit 4).`);
    try { await context.close(); } catch { /* già chiuso */ }
    process.exitCode = 4;
    return;
  }
  let faseRun = 'avvio';
  const heartbeat = startHeartbeat(OUTPUT_DIR, () => ({
    id: HEALTH_ID, startedAt: new Date(startedAt).toISOString(), fase: faseRun,
    ads: ads.length, blocked: blocked || null,
  }), { log, profileId: PROFILO_ID });
  process.once('exit', () => { try { heartbeat.stop(); } catch { /* best effort */ } });
  const save = async () => {
    try {
      fs.writeFileSync(jsonPath, JSON.stringify(ads, null, 2));
    } catch (e) {
      runError = runError || `Salvataggio JSON: ${e.message}`;
      process.exitCode = 1;
      log(`Salvataggio JSON fallito (${jsonPath}):`, e);
      return false;
    }
    try {
      runFlipAnalysis(ads);
      fs.writeFileSync(jsonPath, JSON.stringify(ads, null, 2));
      return true;
    } catch (e) {
      runError = runError || `Analisi FLIP: ${e.message}`;
      process.exitCode = 1;
      log('Analisi FLIP non completata; conservato il JSON grezzo:', e);
      return false;
    }
  };
  process.on('SIGINT', async () => {
    log('Interrotto: salvo i dati raccolti…');
    try { await save(); } catch { /* best effort */ }
    await context.close();
    process.exit(0);
  });

  try {
    await openHome();
    await humanPause(1500, 3000);
    faseRun = 'raccolta';
    heartbeat.beat();

    if (LOGIN_ONLY || process.env.IMMOBILIARE_EMAIL) {
      await ensureLogin(page);
      if (LOGIN_ONLY) {
        log('Login completato: sessione salvata nel profilo. Esci.');
        return;
      }
    } else {
      log('Nessuna credenziale in env: procedo come ospite (gli annunci sono pubblici).');
      log('Per il login: imposta IMMOBILIARE_EMAIL/IMMOBILIARE_PASSWORD o usa "npm run login".');
    }

    // 1) raccolta annunci da tutte le aree (con paging)
    const areas = CUSTOM_URL
      ? [{ name: 'URL personalizzato', url: CUSTOM_URL }]
      : AREAS.filter((a) => !ONLY_AREA || a.name.toLowerCase().includes(ONLY_AREA.toLowerCase()));
    const all = new Map();
    for (const area of areas) {
      const { cards, partialReason } = await collectArea(page, area);
      for (const c of cards) if (!all.has(c.id)) all.set(c.id, c);
      if (partialReason) partialReasons.push(`${area.name}: ${partialReason}`);
      await humanPause(3000, 6000);
    }
    const targets = [...all.values()].filter((a) => !doneIds.has(a.id)).slice(0, MAX_ADS);
    log(`Annunci da visitare: ${targets.length} (già raccolti: ${doneIds.size}, max ${MAX_ADS})`);

    // 2) visita di ogni singolo annuncio
    let i = 0;
    for (const ad of targets) {
      if (browserClosed) {
        log('Browser chiuso: interrompo e salvo i dati raccolti. Usa --resume per completare.');
        break;
      }
      i++;
      log(`[${i}/${targets.length}] Annuncio ${ad.id} (${ad.area})…`);
      try {
        const detail = await scrapeDetail(page, ad);
        Object.assign(detail, applyProfiles(detail));
        ads.push(detail);
        log(`  → ${detail.titolo || '(senza titolo)'} | ${detail.prezzo ?? '?'} € | locali ${detail.locali ?? '?'} | camere ${detail.camere ?? '?'} | BIG: ${detail.esito} | SMA: ${detail.esitoSma}`);
      } catch (e) {
        if (e instanceof BlockedError) throw e;
        if (browserClosed) {
          log('Browser chiuso: interrompo e salvo i dati raccolti. Usa --resume per completare.');
          break;
        }
        log(`  Errore su ${ad.id}: ${e.message} — riprovo una volta…`);
        await humanPause(5000, 9000);
        try {
          const detail = await scrapeDetail(page, ad);
          Object.assign(detail, applyProfiles(detail));
          ads.push(detail);
        } catch (e2) {
          if (e2 instanceof BlockedError) throw e2;
          if (browserClosed) {
            log('Browser chiuso: interrompo e salvo i dati raccolti. Usa --resume per completare.');
            break;
          }
          log(`  Annuncio ${ad.id} saltato: ${e2.message}`);
        }
      }
      fs.writeFileSync(jsonPath, JSON.stringify(ads, null, 2)); // backup incrementale
      if (i < targets.length) await sleep(rand(5000, 10000)); // ritmo umano
    }
  } catch (e) {
    if (e instanceof BlockedError) {
      blocked = e.message;
      recordBlock(HEALTH_ID, e.message);
      log(`STOP: ${e.message}. Nessun aggiramento delle protezioni: salvo i dati parziali. Cooldown 24h registrato.`);
    } else {
      runError = e instanceof Error ? e.message : String(e);
      process.exitCode = 1;
      log('Errore inatteso:', e);
    }
  } finally {
    if (ads.length) {
      const saved = await save();
      const sel = ads.filter((a) => a.esito === 'Selezionato').length;
      const selSma = ads.filter((a) => a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato').length;
      const flipN = ads.filter((a) => a.flip?.candidato).length;
      log(`${saved ? 'Completato' : 'Parziali salvati'}: ${ads.length} annunci (${sel} selezionati BIG, ${selSma} selezionati SMA, ${flipN} candidati FLIP).`);
      log(`JSON:  ${jsonPath}`);
      if (saved) rebuildSite(jsonPath);
    } else {
      log('Nessun dato raccolto.');
    }
    const browserClosedBeforeCleanup = browserClosed;
    try { await context.close(); } catch { /* già chiuso */ }
    try { heartbeat.stop(); } catch { /* best effort */ }
    // Run completato senza blocchi (nemmeno browser chiuso a metà): azzera il
    // cooldown. Su blocco il cooldown è già stato registrato nel catch.
    if (!blocked && !browserClosedBeforeCleanup && !runError && !partialReasons.length) recordSuccess(HEALTH_ID);
    const finalPartialReasons = [...partialReasons];
    if (blocked) finalPartialReasons.push(`bloccato: ${blocked}`);
    if (runError) finalPartialReasons.push(`errore: ${runError}`);
    if (browserClosedBeforeCleanup) finalPartialReasons.push('browser chiuso prima del completamento');
    // Summary del run (miglioria D): run-all lo legge per il report globale.
    try {
      const summary = {
        id: HEALTH_ID,
        ...(profilo ? { profileId: profilo.id } : {}),
        startedAt: new Date(startedAt).toISOString(),
        durationMin: +((Date.now() - startedAt) / 60000).toFixed(1),
        ads: ads.length,
        newAds: ads.length - adsAtStart,
        big: ads.filter((a) => a.esito === 'Selezionato').length,
        sma: ads.filter((a) => a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato').length,
        resumed: adsAtStart,
        failed: 0,
        blocked,
        partial: finalPartialReasons.length > 0,
        partialReasons: finalPartialReasons,
        error: runError,
        json: path.basename(jsonPath),
      };
      fs.writeFileSync(path.join(OUTPUT_DIR, profileOutputName('run-summary', stamp, PROFILO_ID)), JSON.stringify(summary, null, 2));
    } catch (e) { log(`Summary non scritto: ${e.message}`); }
    if (blocked) process.exitCode = 3;
    else if (runError || partialReasons.length || browserClosedBeforeCleanup) process.exitCode = 1;
  }
}

main().catch((e) => { console.error(e); process.exit(1); });