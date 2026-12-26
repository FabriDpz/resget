// Runner condiviso per gli scraper dei portali.
// Un adattatore esporta: { id, name, collectListings(page, opts), scrapeDetail(page, card, opts) }
// Il runner gestisce: profilo persistente, resume, salvataggi incrementali,
// filtri BIG/SMA, analisi FLIP, STOP graceful sui blocchi.
//
// Uso (dentro <portale>/scrape.mjs):
//   import { runPortal } from '../core/runner.mjs';
//   import adapter from './adapter.mjs';
//   runPortal(adapter, import.meta.url);

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchPortal, humanPause, sleep, rand, log, BlockedError, dismissCookies, setPace } from './human.mjs';
import { applyFilters } from './filters.mjs';
import { valuta, fattiRichiesti } from './valutatore.mjs';
import { reasonCodes as reasonCodesAbit } from './reason-codes.mjs';
import { POLICY_VERSION } from './criteri.mjs';
import { setActiveProfile } from './profile-context.mjs';
import { toApplyProfile, defaultProfile, isProfileId } from './profiles.mjs';
import { getProfileRow } from './profiles-db.mjs';
import { profileOutputName, fileBelongsToProfile } from './profile-files.mjs';
import { MIN_POI_RANK } from './poi-config.mjs';
import { applyColli } from './colli-filters.mjs';
import { applyAbitazione } from './abitazione-filters.mjs';
import { ABITAZIONE_FAMILY } from './profiles.mjs';
import { enrichColliAds } from './enrich-colli.mjs';
import { applyClimaAds } from './clima-colli.mjs';
import { applyQuotaAds } from './quota-colli.mjs';
import { MIN_POI_COLLI } from './colli-config.mjs';
import { detectNonResidential, detectAffitto, detectAuction } from './filters.mjs';
import { correggiPrezzoDaTesto, marcaSottoPrezzo, marcaPrezzoSpesaDaTesto } from './text-rules.mjs';
import { analyzeFlip } from './flip.mjs';
import { normalizeAd, bedroomsFromText } from './schema.mjs';
import { fillDates } from './dates.mjs';
import { fillTelefono, pagePhoneData, canReadPageContacts } from './phone.mjs';
import { enrichAds } from './enrich.mjs';
import { splitPerEnrich } from './selezione.mjs';
import { verifyOrigins, DIRECT_LINK_AGGREGATORS } from './verify-source.mjs';
import { recordBlock, recordSuccess, inCooldown, inQuarantine } from './health.mjs';
import { UNUSABLE_URL, trovitOwnPhotos } from './media-normalize.mjs';
import { acquireRunLock } from './run-lock.mjs';
import { startHeartbeat } from './heartbeat.mjs';
import { fetchMarksSnapshot, marksIndex, decisioneCard, matchMarcato } from './marks-snapshot.mjs';
import { loadSettings, settingsEnv } from './settings.mjs';
import { loadLearnedRules } from './filters-learned-load.mjs';
import { d1Client } from './d1-api.mjs';
import { deleteMark } from './marks-db.mjs';
import { chiaviRipristino, urlConfrontabile } from './scarti.mjs';
import { getPortalSearchFilters } from './portal-search-config.mjs';

// Tetto annunci per run. TETTO_D4 = volume personale ammesso dalla policy D4.
// MAX_ADS_DEROGA è il limite di sicurezza oltre il quale un --max-ads esplicito
// viene comunque ridimensionato (deroga concessa dall'utente il 09/12/2026 per
// alzare la risoluzione di ricerca; resta un volume personale, non industriale).
export const TETTO_D4 = 200;
export const MAX_ADS_DEROGA = 600;

export async function runPortal(adapterOrFactory, moduleUrl, argv = process.argv.slice(2)) {
  const dir = path.dirname(fileURLToPath(moduleUrl));
  const ROOT = path.join(dir, '..');
  const PROFILE_DIR = path.join(dir, 'profile');

  const hasFlag = (f) => argv.includes(f);
  const getOpt = (name, def) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
  };

  // --help/-h: mostra l'uso ed esce SENZA avviare una raccolta (incidente 08/12:
  // scrape.mjs senza supporto --help avviava un run reale su flag sconosciuto).
  if (hasFlag('--help') || hasFlag('-h')) {
    console.log(`Uso: node <portale>/scrape.mjs [opzioni]
  --max-ads N          tetto annunci (default 200 = volume personale D4;
                       N>200 è una deroga esplicita, limitata a 600 per run)
  --resume <json>      riprende da un file annunci esistente
  --retry-failed       riprova la coda falliti dell'ultimo run
  --redetail --resume <json>   riapre i dettagli degli annunci già raccolti
                       (testo completo/foto dopo un fix adapter, niente listing;
                       --max-ads N limita; salta i già aggiornati nelle 24h,
                       --force li riapre tutti)
  --reapply-filters --resume <json>   riapplica i filtri BIG/SMA offline
  --verify-origins --resume <json>    verifica live le origini (aggregatori)
  --headless           sconsigliato: i WAF rilevano l'headless
  --force              ignora il cooldown 24h (mai i blocchi live, D4)
  --no-verify --no-geocode --no-poi --refresh-poi
  --no-marks-skip      non saltare i dettagli già scartati/visitati (D38)
  --marks-env prod|dev ambiente dei marks (default RADAR_ENV, ovvero prod:
                       l'ambiente dove operi dal sito)
  --profile <id>       esegue per un profilo di selezione (D64): parametri del
                       profilo per filtri di raccolta e selezione, file in
                       output/ con suffisso -<id> (archivio unico)
  --no-minimize        lascia visibile la finestra del browser (debug; di
                       default i run di profilo sono headed minimizzati)
  --max-km N --min-poi N              soglie dei filtri`);
    return;
  }
  // Flag sconosciuti: avviso (non blocco, per compatibilità con flag futuri).
  const KNOWN_FLAGS = new Set(['--headless', '--reapply-filters', '--verify-origins', '--no-verify', '--retry-failed', '--redetail', '--force', '--no-geocode', '--no-poi', '--refresh-poi', '--no-marks-skip', '--no-minimize']);
  const KNOWN_OPTS = new Set(['--max-ads', '--resume', '--max-km', '--min-poi', '--marks-env', '--profile']);
  for (let ai = 0; ai < argv.length; ai++) {
    const a = argv[ai];
    if (!a.startsWith('--')) continue;
    if (KNOWN_FLAGS.has(a)) continue;
    if (KNOWN_OPTS.has(a)) { ai++; continue; }
    log(`⚠ Flag sconosciuto: ${a} (ignorato; --help per l'uso)`);
  }
  const HEADLESS = hasFlag('--headless');
  const NO_MINIMIZE = hasFlag('--no-minimize');
  // Tetto annunci per run: default TETTO_D4 = volume personale (D4). Un valore più
  // alto è una DEROGA esplicita a D4 e va dichiarata nel log del run.
  const maxAdsRaw = parseInt(getOpt('--max-ads', String(TETTO_D4)), 10);
  const MAX_ADS_RICHIESTI = Number.isFinite(maxAdsRaw) && maxAdsRaw > 0 ? maxAdsRaw : TETTO_D4;
  const MAX_ADS = Math.min(MAX_ADS_RICHIESTI, MAX_ADS_DEROGA);
  if (!Number.isFinite(maxAdsRaw) || maxAdsRaw <= 0) {
    log(`⚠ --max-ads non numerico o non positivo (${getOpt('--max-ads', '')}): uso il default ${TETTO_D4}`);
  }
  if (MAX_ADS_RICHIESTI > TETTO_D4) {
    log(`⚠ DEROGA a D4 (volume personale ≤${TETTO_D4} annunci/portale/run): --max-ads ${MAX_ADS_RICHIESTI}`
      + (MAX_ADS < MAX_ADS_RICHIESTI ? ` → limitato a ${MAX_ADS} (tetto di sicurezza)` : '')
      + '. Le pagine per area restano quelle dell\'adapter: per più volume serve anche maxPages.');
  }
  const RESUME_FILE = getOpt('--resume', null);
  const REAPPLY = hasFlag('--reapply-filters');
  const VERIFY = hasFlag('--verify-origins');
  const NO_VERIFY = hasFlag('--no-verify');
  const RETRY_FAILED = hasFlag('--retry-failed');
  const REDETAIL = hasFlag('--redetail');
  const FORCE = hasFlag('--force');
  const maxKm = parseFloat(getOpt('--max-km', '3'));
  // Default dalla costante autorevole (D17: MIN_POI_RANK=25). Il vecchio '35'
  // hardcoded divergeva da build-site: stesso annuncio, esiti diversi nei JSON
  // del portale e nel sito finché la build non ricalcolava.
  const minPoi = parseFloat(getOpt('--min-poi', String(MIN_POI_RANK)));
  const NO_GEOCODE = hasFlag('--no-geocode');
  const NO_POI = hasFlag('--no-poi');
  const REFRESH_POI = hasFlag('--refresh-poi');
  const POI_CACHE = path.join(ROOT, 'core', 'poi-cache.json');

  // D64 — profilo di selezione attivo (--profile <id> o RADAR_PROFILE_ID).
  // Solo se richiesto: si legge da D1 (prod, stessa fonte del sito) e, se D1
  // non risponde o il profilo è uno dei 4 di base, si usa il default congelato.
  // Il contesto va impostato PRIMA di caricare l'adapter: gli adapter leggono
  // getPortalSearchFilters() a import-time (filtri di raccolta del profilo).
  const PROFILE_REQ = getOpt('--profile', process.env.RADAR_PROFILE_ID || null);
  let profilo = null;
  if (PROFILE_REQ) {
    if (!isProfileId(PROFILE_REQ)) {
      log(`[profilo] id non valido: ${PROFILE_REQ} (atteso [a-z][a-z0-9-]{1,31}). Esco.`);
      process.exitCode = 1;
      return;
    }
    let daD1 = null;
    let erroreD1 = null;
    try {
      daD1 = await getProfileRow(d1Client(settingsEnv()), PROFILE_REQ, { includeDeleted: false });
    } catch (e) {
      erroreD1 = String(e?.message || e).slice(0, 160);
    }
    profilo = daD1 || defaultProfile(PROFILE_REQ);
    if (!profilo) {
      log(`[profilo] "${PROFILE_REQ}" non trovato in D1${erroreD1 ? ` (D1: ${erroreD1})` : ''} e non è un profilo di base. Esco.`);
      process.exitCode = 1;
      return;
    }
    setActiveProfile(profilo);
    log(`[profilo ${profilo.id}] ${profilo.name} (${profilo.kind}${profilo.builtIn ? ', base' : ''}) — parametri da ${daD1 ? 'D1' : 'default'}${erroreD1 ? ` (D1 non raggiungibile: ${erroreD1})` : ''}`);
  }
  const adapter = typeof adapterOrFactory === 'function' ? await adapterOrFactory() : adapterOrFactory;
  // D64: archivio UNICO (<portale>/output); il profilo è il suffisso del nome
  // file (core/profile-files.mjs), non una cartella.
  const OUTPUT_DIR = path.join(dir, 'output');
  const PID = profilo ? profilo.id : null;
  // Override espliciti da CLI vincono sui parametri del profilo (stessi nomi
  // storici --max-km/--min-poi/--max-ads).
  const effectiveMaxKm = Number.isFinite(maxKm) && (argv.includes('--max-km') || !profilo)
    ? maxKm : (profilo?.params?.maxKm ?? maxKm);
  const effectiveMinPoi = Number.isFinite(minPoi) && (argv.includes('--min-poi') || !profilo)
    ? minPoi : (profilo?.params?.minPoi ?? minPoi);

  // Profilo "colli" (D15): l'adapter dichiara `profile: 'colli'` e il runner usa
  // i criteri/geocoding del fronte collinare invece dei filtri BIG/SMA storici.
  // Il radar Bologna/Pianoro/San Lazzaro non è toccato (profile assente).
  // Dichiarato PRIMA del ponte marks: NO_MARKS_SKIP lo legge (fix TDZ 13/12:
  // la const stava più sotto e OGNI scrape.mjs moriva di ReferenceError).
  const COLLI = adapter.profile === 'colli';
  // Profilo ABITAZIONE: kind vendita con famiglia dedicata e motore proprio
  // (core/abitazione-filters.mjs). Stesso archivio/suffisso dei profili.
  const ABITAZIONE = Boolean(profilo && profilo.kind === 'vendita' && profilo.params?.family === ABITAZIONE_FAMILY);
  const abitParams = ABITAZIONE ? toApplyProfile(profilo) : null;
  const colliParams = COLLI && profilo
    ? {
      ...toApplyProfile(profilo),
      minPoi: effectiveMinPoi,
      prezzoMax: profilo.params?.prezzoMax,
      prezzoTarget: profilo.params?.prezzoTarget,
      mqMin: profilo.params?.mqMin,
      quotaMin: profilo.params?.quotaMin,
      climaDeltaMin: profilo.params?.climaDeltaMin,
      comuni: profilo.params?.comuni,
    }
    : null;

  // Ponte marks → raccolta (D38): UNA lettura a inizio run dei registri
  // azioni dell'ambiente servito dal sito (default RADAR_ENV = prod). Fail-open:
  // snapshot assente = nessuno skip, si scarica tutto (in dubbio, import — regola PO).
  // Le settings (soglia ribasso, interruttore) arrivano dallo STESSO ambiente,
  // fail-open: un'unica variabile governa dati umani, così non possono divergere.
  const MARKS_ENV = getOpt('--marks-env', settingsEnv());
  const NO_MARKS_SKIP = hasFlag('--no-marks-skip') || COLLI;
  let marksIdx = null;
  let marksSettings = { riaperturaRibassoPct: 10, skipMarcatiAttivo: true, retryMaxTentativi: 3 };
  let skipMarcati = 0;
  const riaperti = [];
  // D40: le settings servono anche al retry falliti (tetto tentativi), quindi
  // si caricano SEMPRE (fail-open coi default), non solo col ponte attivo.
  try { marksSettings = await loadSettings(settingsEnv()); } catch { /* default */ }
  // D41: regole imparate attive (una lettura per processo, fail-open → []).
  const regoleImparate = await loadLearnedRules({ log });
  if (!NO_MARKS_SKIP && !REAPPLY) {
    const snap = await fetchMarksSnapshot(MARKS_ENV);
    if (snap && marksSettings.skipMarcatiAttivo) {
      marksIdx = marksIndex(snap);
      log(`[marks] snapshot ${MARKS_ENV}: ${Object.keys(snap.scarto || {}).length} scarti, ${Object.keys(snap.visitato || {}).length} visitati — skip dettagli attivo (riapertura ribasso ≥${marksSettings.riaperturaRibassoPct}%)`);
    }
  }

  const profileAd = (ad) => {
    // Camere col parser corrente su titolo+descrizione (10/12): gli adapter
    // che usano solo la descrizione perdevano la tipologia ("Bilocale…").
    // camerePlanimetria (fonte verificata) non si tocca mai.
    if (!COLLI) {
      const dalTesto = bedroomsFromText(`${ad.titolo || ''} ${ad.descrizione || ''}`, null);
      if (dalTesto != null && ad.camere !== dalTesto) ad.camere = dalTesto;
    }
    if (COLLI) {
      Object.assign(ad, applyColli(ad, colliParams || { minPoi: MIN_POI_COLLI }));
    } else if (ABITAZIONE && abitParams) {
      const r = applyAbitazione(ad, abitParams);
      const rc = reasonCodesAbit(r.motivazioneAbitazione);
      Object.assign(ad, {
        esito: r.esitoAbitazione, motivazione: r.motivazioneAbitazione, reasonCodes: rc,
        esitoSma: r.esitoAbitazione, motivazioneSma: r.motivazioneAbitazione, reasonCodesSma: rc,
        esitoMic: r.esitoAbitazione, motivazioneMic: r.motivazioneAbitazione, reasonCodesMic: rc,
        esitoAbitazione: r.esitoAbitazione, motivazioneAbitazione: r.motivazioneAbitazione,
        reasonCodesAbitazione: rc, abitazione: r.abitazione,
      });
      const stadio = ad.poi ? 'enrich' : 'dettaglio';
      ad.valutazione = {
        policyVersion: POLICY_VERSION, stadio,
        fattiRichiesti: fattiRichiesti(ad, stadio, { affitto: Boolean(detectAffitto(ad)) }),
        profilo: profilo.id,
      };
    } else if (profilo && profilo.kind === 'vendita' && toApplyProfile(profilo)) {
      // D64 — profilo vendita singolo: UN applyFilters col profilo del run.
      // L'esito viene replicato sui tre campi storici (esito/esitoSma/esitoMic)
      // così i consumatori che ne leggono uno qualsiasi (selezione, listing
      // checks, chat, build) restano coerenti senza modifiche.
      const p = toApplyProfile(profilo);
      const r = applyFilters(ad, p, {
        maxKm: effectiveMaxKm, minPoi: effectiveMinPoi, regoleImparate,
      });
      delete ad.motivazioneFiltro; // campo transitorio di applyFilters
      Object.assign(ad, {
        convertibile: r.convertibile, centroVicino: r.centroVicino, distanzaKm: r.distanzaKm,
        esito: r.esito, motivazione: r.motivazione, reasonCodes: r.reasonCodes,
        esitoSma: r.esito, motivazioneSma: r.motivazione, reasonCodesSma: r.reasonCodes,
        esitoMic: r.esito, motivazioneMic: r.motivazione, reasonCodesMic: r.reasonCodes,
      });
      const stadio = ad.poi ? 'enrich' : 'dettaglio';
      ad.valutazione = {
        policyVersion: POLICY_VERSION, stadio,
        fattiRichiesti: fattiRichiesti(ad, stadio, { affitto: Boolean(detectAffitto(ad)) }),
        profilo: profilo.id,
      };
    } else {
      // Un solo valutatore (core/valutatore.mjs → applyFilters): gli esiti
      // storici restano gli stessi campi, in più reasonCodes per profilo e
      // fattiRichiesti per stadio. La build usa la stessa funzione sui dati
      // cached: raccolta e rebuild condividono la policy, niente soglie locali.
      const stadio = ad.poi ? 'enrich' : 'dettaglio';
      const v = valuta(ad, { stadio, maxKm: effectiveMaxKm, minPoi: effectiveMinPoi, regoleImparate });
      delete ad.motivazioneFiltro; // campo transitorio di applyFilters (parity con applyProfiles)
      Object.assign(ad, {
        convertibile: v.convertibile, centroVicino: v.centroVicino, distanzaKm: v.distanzaKm,
        esito: v.esiti.BIG.esito, motivazione: v.esiti.BIG.motivazione, reasonCodes: v.esiti.BIG.reasonCodes,
        esitoSma: v.esiti.SMA.esito, motivazioneSma: v.esiti.SMA.motivazione, reasonCodesSma: v.esiti.SMA.reasonCodes,
        esitoMic: v.esiti.MIC.esito, motivazioneMic: v.esiti.MIC.motivazione, reasonCodesMic: v.esiti.MIC.reasonCodes,
      });
      ad.valutazione = { policyVersion: v.policyVersion, stadio: v.stadio, fattiRichiesti: v.fattiRichiesti };
    }
  };

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  // Ritmo lento richiesto dal portale (adapter.pace, ms): ogni pausa ≥ quel minimo.
  if (adapter.pace) {
    setPace(adapter.pace.minMs);
    log(`[${adapter.id}] Ritmo lento: pause ≥ ${Math.round(adapter.pace.minMs / 1000)}s (${adapter.pace.reason || 'richiesto dal portale'})`);
  }

  const runFlip = (ads) => analyzeFlip(ads, { detectNonResidential });

  if (REAPPLY) {
    if (!RESUME_FILE) throw new Error('--reapply-filters richiede --resume <json>');
    const prev = JSON.parse(fs.readFileSync(RESUME_FILE, 'utf8'));
    for (const ad of prev) {
      const isAffitto = Boolean(detectAffitto(ad));
      correggiPrezzoDaTesto(ad, { isAffitto });
      marcaPrezzoSpesaDaTesto(ad, { isAffitto });
      marcaSottoPrezzo(ad, { isAffitto });
      profileAd(ad);
    }
    await runFlip(prev);
    fs.writeFileSync(RESUME_FILE, JSON.stringify(prev, null, 2));
    const sel = prev.filter((a) => a.esito === 'Selezionato').length;
    const selSma = prev.filter((a) => a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato').length;
    log(`[${adapter.id}] Filtri riapplicati: ${prev.length} annunci (${sel} BIG, ${selSma} SMA).`);
    return;
  }

  // Verifica live delle origini (aggregatori): --verify-origins --resume <json>.
  // Segue i tracker (flatsearch) o il link diretto (mitula/trovit), marca
  // ad.verificaOrigine. Regola utente 09/12: 'morto' NON esclude più (badge ⚠
  // nel sito, contatto telefonico al privato/agenzia).
  if (VERIFY) {
    if (!RESUME_FILE) throw new Error('--verify-origins richiede --resume <json>');
    const prev = JSON.parse(fs.readFileSync(RESUME_FILE, 'utf8'));
    for (const ad of prev) if (!ad.portale) ad.portale = adapter.id;
    const { context, page } = await launchPortal(PROFILE_DIR, { headless: HEADLESS, minimized: !NO_MINIMIZE });
    try {
      await dismissCookies(page);
      await verifyOrigins(prev, page, { log });
    } finally {
      try { await context.close(); } catch { /* già chiuso */ }
    }
    for (const ad of prev) profileAd(ad);
    await runFlip(prev);
    fs.writeFileSync(RESUME_FILE, JSON.stringify(prev, null, 2));
    log(`[${adapter.id}] Verifica origini completata su ${path.basename(RESUME_FILE)}.`);
    return;
  }

  // Cooldown anti-ban (miglioria A): un portale bloccato di recente non viene
  // ritentato per 24h. --force scavalca SOLO il cooldown (mai i blocchi live, D4).
  const cd = inCooldown(adapter.id);
  if (cd && !FORCE) {
    log(`[${adapter.id}] In cooldown fino a ${cd.until} (${cd.hoursLeft}h) — ultimo blocco: ${cd.reason}. Salto (usa --force per ignorare).`);
    process.exitCode = 3;
    return;
  }
  // E17 — Quarantena da resa zero: N run consecutivi a 0 annunci (senza blocco).
  // Exit 3 come il cooldown: il portale è saltato, non è un errore. --force ignora.
  const qz = inQuarantine(adapter.id);
  if (qz && !FORCE) {
    log(`[${adapter.id}] In quarantena fino a ${qz.until} (${qz.hoursLeft}h) — ${qz.reason}. Salto (usa --force per ignorare).`);
    process.exitCode = 3;
    return;
  }

  // Lock per-portale (08/12): due scraper dello stesso portale scriverebbero
  // entrambi annunci-<stamp>.json e il profilo persistente è condiviso.
  // D64: il lock porta il suffisso del profilo — due profili sullo stesso
  // portale restano possibili, due run dello STESSO profilo no.
  // Exit 4 = già in esecuzione (distinto da 3 = cooldown/blocco).
  const lock = acquireRunLock(OUTPUT_DIR, { log, profileId: PID });
  if (!lock.ok) {
    log(`[${adapter.id}] GIÀ IN ESECUZIONE (pid ${lock.holder.pid}, da ${lock.holder.startedAt}). Esco senza toccare nulla (exit 4).`);
    process.exitCode = 4;
    return;
  }

  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const jsonPath = path.join(OUTPUT_DIR, profileOutputName('annunci', stamp, PID));
  const failedPath = path.join(OUTPUT_DIR, profileOutputName('falliti', stamp, PID));
  const summaryPath = path.join(OUTPUT_DIR, profileOutputName('run-summary', stamp, PID));
  const failed = [];
  const scarti = [];
  let blocked = null;
  // E1: errore NON BlockedError in raccolta → run abortito ma dati salvati.
  // Il campo `error` finisce nel summary del finally (i campi esistenti restano).
  let collectError = null;
  // Contatore selezione progressiva: enrich (geocode/POI) saltati per uscita certa.
  let enrichSaltati = 0;
  const startedAt = Date.now();
  const ads = [];
  if (RESUME_FILE) {
    try {
      ads.push(...JSON.parse(fs.readFileSync(RESUME_FILE, 'utf8')));
      log(`Resume: ${ads.length} annunci da ${path.basename(RESUME_FILE)}`);
    } catch (e) {
      log(`Resume non leggibile (${e.message}): parto da zero.`);
    }
  }
  const doneIds = new Set(ads.map((a) => a.id));
  const adsAtStart = ads.length;

  // E17 — Battito del worker: stato del run + RSS aggiornato ogni 15 s, per il
  // post-mortem di run-all quando il processo muore senza eseguire il finally
  // (caso kapitalre) e per distinguere un worker appeso da uno lento. Va
  // avviato DOPO le dichiarazioni di `startedAt`/`ads` (la closure li legge).
  let faseRun = 'avvio';
  const heartbeat = startHeartbeat(OUTPUT_DIR, () => ({
    id: adapter.id, startedAt: new Date(startedAt).toISOString(), fase: faseRun,
    ads: ads.length, failed: failed.length, scartati: scarti.length,
    blocked: blocked || null,
  }), { log, profileId: PID });
  // Cambio di fase tracciato: scrive subito il battito (non aspetta il tick).
  const fase = (nome) => { faseRun = nome; heartbeat.beat(); };
  process.once('exit', () => { try { heartbeat.stop(); } catch { /* best effort */ } });

  // Carry-over del testo d'ORIGINE dal run precedente (fix 09/12 pom.): una
  // run fresca riparte dalle card boilerplate (~150 char) e perde le
  // descrizioni backfillate (Cento, aste Rosaspina tornavano Selezionato).
  // Il testo dell'inserzionista è più autorevole della card: se la card nuova
  // è più corta, vince il vecchio. urlOrigine/verificaOrigine viaggiano insieme.
  const prevById = new Map();
  if (!RESUME_FILE && fs.existsSync(OUTPUT_DIR)) {
    // Archivio unico: il carry-over legge solo i file dell'archivio del
    // profilo (propri suffissati e, per i profili di base, i legacy).
    const prevFiles = fs.readdirSync(OUTPUT_DIR)
      .filter((f) => /^annunci-\d.*\.json$/i.test(f) && fileBelongsToProfile(f, PID))
      .map((f) => ({ f, m: fs.statSync(path.join(OUTPUT_DIR, f)).mtimeMs }))
      .sort((a, b) => a.m - b.m);
    const last = prevFiles[prevFiles.length - 1];
    if (last) {
      try {
        for (const o of JSON.parse(fs.readFileSync(path.join(OUTPUT_DIR, last.f), 'utf8'))) {
          if (o?.id && o.descrizioneDaOrigine) prevById.set(String(o.id), o);
        }
        if (prevById.size) log(`Carry-over: ${prevById.size} testi d'origine da ${last.f}`);
      } catch { /* precedente illeggibile: nessun carry-over */ }
    }
  }
  const carryOriginText = (ad) => {
    const o = prevById.get(String(ad.id));
    if (!o || ad.descrizioneDaOrigine) return;
    if (String(ad.descrizione || '').length < String(o.descrizione || '').length) {
      ad.descrizione = o.descrizione;
      ad.descrizioneDaOrigine = true;
      if (o.urlOrigine && !ad.urlOrigine) ad.urlOrigine = o.urlOrigine;
      if (o.verificaOrigine && !ad.verificaOrigine) ad.verificaOrigine = o.verificaOrigine;
    }
  };

  const { context, page } = await launchPortal(PROFILE_DIR, { headless: HEADLESS, minimized: !NO_MINIMIZE });
  let browserClosed = false;
  context.on('close', () => { browserClosed = true; });
  page.on('close', () => { browserClosed = true; });

  const save = async (changed = null) => {
    for (const ad of changed || ads) {
      // Testo completo autorevole sul prezzo (API errate) + flag sotto prezzo.
      const isAffitto = Boolean(detectAffitto(ad));
      correggiPrezzoDaTesto(ad, { isAffitto });
      marcaPrezzoSpesaDaTesto(ad, { isAffitto });
      marcaSottoPrezzo(ad, { isAffitto });
      profileAd(ad);
    }
    // Checkpoints persist every acquired detail; final saves recompute the pool.
    if (!changed) await runFlip(ads);
    const tmp = jsonPath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(ads, null, 2));
    fs.renameSync(tmp, jsonPath);
  };
  process.on('SIGINT', async () => {
    log('Interrotto: salvo i dati raccolti…');
    try { await save(); } catch { /* best effort */ }
    await context.close();
    process.exit(0);
  });

  // --redetail (09/12): riapre il dettaglio degli annunci GIÀ raccolti nel
  // resume, senza rifare la listing. Serve dopo un fix dell'adapter (testo
  // completo, foto vere): gli ads caricati vengono ri-scrapati uno a uno e
  // sostituiti in place. Stesso ritmo D4, BlockedError ferma come sempre.
  if (REDETAIL) {
    if (!RESUME_FILE) throw new Error('--redetail richiede --resume <json>');
    if (!ads.length) {
      log('Nessun annuncio nel resume: niente da ri-dettagliare.');
      try { await context.close(); } catch { /* già chiuso */ }
      lock.release();
      return;
    }
    const daRivedere = Math.min(ads.length, MAX_ADS);
    log(`Redetail: ${daRivedere}/${ads.length} annunci da ${path.basename(RESUME_FILE)} (listing saltata)`);
    fase('redetail');
    let ok = 0;
    for (let ri = 0; ri < daRivedere; ri++) {
      if (browserClosed) { log('Browser chiuso: salvo il parziale.'); break; }
      const old = ads[ri];
      // Ponte marks (D38): un annuncio già scartato/visitato non si ri-dettaglia
      // (nessuna eccezione ribasso qui: il redetail non osserva prezzi nuovi).
      if (marksIdx && matchMarcato(marksIdx, { ...old, portale: old.portale || adapter.id })) {
        skipMarcati++; ok++; continue;
      }
      // Riavvio dopo stop: un dettaglio già riaggiornato nelle ultime 24h non
      // si riapre (il resume parziale contiene già testo/foto nuovi) — ma un
      // annuncio senza prezzo va SEMPRE ritentato (scheda non ancora letta bene).
      // Salta solo i dettagli aggiornati con FOTO VERE dell'annuncio (fix
      // correlati 09/12): un redetail vecchio può aver raccolto foto di altri
      // immobili o perso il prezzo — quelli si riaprono sempre. --force riapre tutti.
      const fotoOk = trovitOwnPhotos(old.fotoLista || []).some((u) => typeof u === 'string'
        && /^https?:/i.test(u) && !UNUSABLE_URL.test(u));
      const fresco = old.redetailAt && (Date.now() - Date.parse(old.redetailAt)) < 24 * 3600 * 1000;
      // Contaminazione da correlati (fix 09/12): titolo che inizia con un
      // prezzo = la card di un ALTRO annuncio è finita nei campi della scheda.
      // Questi si riaprono sempre, anche se "freschi" e con prezzo.
      const contaminato = /^[\d.]+\s*€/.test(old.titolo || '');
      if (fresco && old.prezzo != null && fotoOk && !contaminato && !FORCE) {
        ok++;
        continue;
      }
      // La card del redetail include i fatti noti (prezzo/mq/locali): se il
      // dettaglio non si apre, l'adapter non deve AZZERARE il prezzo esistente.
      const fatti = [
        old.prezzo != null ? `${old.prezzo.toLocaleString('it-IT')} €` : '',
        old.superficieMq != null ? `${old.superficieMq} m²` : '',
        old.locali != null ? `${old.locali} locali` : '',
        old.bagni != null ? `${old.bagni} bagni` : '',
      ].filter(Boolean).join(' ');
      const card = { id: old.id, url: old.url, area: old.area, privato: old.privato, data: { txt: `${fatti} ${old.descrizione || ''}`.trim() } };
      log(`[redetail ${ri + 1}/${ads.length}] ${old.id}`);
      fase(`redetail ${ri + 1}/${daRivedere}`);
      try {
        const partial = await adapter.scrapeDetail(page, card, { log, dismissCookies });
        if (partial && !partial.fuoriTargetMq) {
          const fresh = normalizeAd(adapter.id, partial);
          delete fresh.fuoriTargetMq;
          await fillDates(fresh, page);
          if (canReadPageContacts(adapter, fresh, { isAuction: detectAuction })) {
            const ph = await pagePhoneData(page);
            fillTelefono(fresh, { ld: ph.ld, telHrefs: ph.telHrefs });
          }
          // Preserva i campi calcolati a valle che il re-dettaglio non produce
          // (geocode/POI dell'enrich, origini verificate), le date note e i
          // fatti che una scheda non leggibile non deve azzerare (prezzo/mq).
          for (const k of ['lat', 'lon', 'geocodeFonte', 'poi', 'idsOrigine', 'verificaOrigine', 'urlOrigine', 'pubblicatoIl', 'prezzo', 'superficieMq', 'locali', 'bagni', 'zona', 'comune', 'telefono']) {
            const fv = fresh[k];
            const vuoto = fv == null || fv === '' || (Array.isArray(fv) && !fv.length);
            if (vuoto && old[k] != null && old[k] !== '') fresh[k] = old[k];
          }
          // Il testo backfillato dall'ORIGINE (verify-source) è più autorevole
          // della card dell'aggregatore: un re-dettaglio della card corta non
          // deve sostituirlo (09/12: i "Cento"/"nuda proprietà" sparivano di
          // nuovo dopo il redetail notturno).
          if (old.descrizioneDaOrigine && (fresh.descrizione || '').length < (old.descrizione || '').length) {
            fresh.descrizione = old.descrizione;
            fresh.descrizioneDaOrigine = true;
          }
          // Un dettaglio PEGGIORE del precedente (testo più corto, foto perse)
          // non sostituisce l'annuncio: può essere una pagina di blocco non
          // riconosciuta o un layout cambiato. Fail-safe: tengo la versione vecchia.
          const peggiorato = (fresh.descrizione || '').length < (old.descrizione || '').length * 0.6
            || ((old.fotoLista || []).length > 0 && (fresh.fotoLista || []).length === 0);
          if (peggiorato) {
            log('  − dettaglio peggiore del precedente: mantengo la versione esistente');
          } else {
            fresh.redetailAt = new Date().toISOString();
            ads[ri] = fresh;
            await save([fresh]);
            ok++;
            log(`  ✓ aggiornato (${(fresh.descrizione || '').length} char, ${(fresh.fotoLista || []).length} foto)`);
          }
        } else {
          log('  − dettaglio non leggibile: mantengo la versione esistente');
        }
      } catch (e) {
        if (e instanceof BlockedError) {
          blocked = e.message;
          log(`STOP: ${e.message}. Parziale salvati (${ok} aggiornati). Nessun aggiramento.`);
          recordBlock(adapter.id, e.message);
          break;
        }
        log(`  Errore: ${e.message} — mantengo la versione esistente`);
      }
      if (ri < daRivedere - 1) await humanPause(5000, 10000);
    }
    await save();
    if (!blocked) recordSuccess(adapter.id);
    log(`[${adapter.id}] Redetail completato: ${ok}/${daRivedere} aggiornati → ${jsonPath}`);
    try { await context.close(); } catch { /* già chiuso */ }
    const summary = {
      id: adapter.id,
      ...(profilo ? { profileId: profilo.id } : {}),
      startedAt: new Date(startedAt).toISOString(),
      durationMin: +((Date.now() - startedAt) / 60000).toFixed(1),
      ads: ads.length, newAds: 0, redetail: ok, failed: 0, scartati: 0,
      blocked, json: path.basename(jsonPath),
    };
    fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
    if (blocked) process.exitCode = 3;
    lock.release();
    return;
  }

  // Coda falliti (miglioria B): --retry-failed riprova gli annunci falliti
  // dell'ultimo run senza rifare la listing. Usa --resume <json> per non
  // perdere gli annunci già raccolti (con --resume vengono caricati sopra).
  let retryCards = null;
  if (RETRY_FAILED) {
    const files = fs.readdirSync(OUTPUT_DIR)
      .filter((f) => /^falliti-.*\.json$/.test(f) && fileBelongsToProfile(f, PID)).sort();
    const lastFailed = files.length ? path.join(OUTPUT_DIR, files[files.length - 1]) : null;
    const tutte = lastFailed ? JSON.parse(fs.readFileSync(lastFailed, 'utf8')) : [];
    // D40: tetto tentativi (settings, default 3). Le card abbandonate non si
    // riprovano più di default; restano nella coda per il bilancio del run.
    const maxTent = Math.max(2, Number(marksSettings.retryMaxTentativi) || 3);
    retryCards = tutte.filter((c) => !c.abbandonato && (Number(c.tentativi) || 2) < maxTent);
    // Carry-over: le card a fine tentativi restano nella coda scritta dal
    // finally (bilancio del run), senza essere riprovate.
    for (const c of tutte) {
      if (!retryCards.includes(c)) failed.push({ ...c, abbandonato: true });
    }
    if (!retryCards.length) {
      log(tutte.length ? `Coda falliti: ${tutte.length} card tutte a fine tentativi (max ${maxTent}): niente da riprovare.` : 'Nessuna coda falliti: niente da riprovare.');
      // La coda carried-over va comunque persistita (bilancio) e il lock rilasciato.
      try { fs.writeFileSync(failedPath, JSON.stringify(failed, null, 2)); } catch { /* non bloccante */ }
      try { await context.close(); } catch { /* già chiuso */ }
      lock.release();
      return;
    }
    log(`Retry falliti: ${retryCards.length} annunci da ${path.basename(lastFailed)} (tentativi < ${maxTent})`);
    if (!RESUME_FILE) log('Nota: senza --resume <json> il nuovo file conterrà solo gli annunci riprovati.');
  }

  try {
    // 1) raccolta card dalle aree di ricerca (saltata in --retry-failed)
    let cards = [];
    if (retryCards) {
      cards = retryCards;
    } else {
      try {
        fase('listing');
        cards = await adapter.collectListings(page, { log, maxAds: MAX_ADS, dismissCookies });
      } catch (e) {
        if (e instanceof BlockedError) {
          blocked = e.message;
          log(`STOP in raccolta: ${e.message}. Nessun aggiramento. Portale non accessibile al momento.`);
          recordBlock(adapter.id, e.message);
          await save();
          return;
        }
        // E1 crash-safe: un errore generico (es. TypeError in page.evaluate)
        // non deve ammazzare il processo perdendo il run. Si salvano gli ads
        // già in memoria (con --resume ci sono annunci pregressi), si registra
        // l'errore nel summary e si esce puliti: il finally scrive summary/coda.
        // Il call log di Playwright può includere intestazioni e cookie di sessione.
        collectError = String(e.message).split(/\r?\nCall log:/, 1)[0].slice(0, 200);
        log(`ERRORE in raccolta: ${collectError} — salvo i dati parziali (${ads.length} annunci). Usa --resume per completare.`);
        try { await save(); } catch (e2) { log(`Salvataggio parziale fallito: ${e2.message}`); }
        process.exitCode = 1;
        return;
      }
    }
    // Ponte marks (D38): prima di accodare un dettaglio, la card si confronta
    // coi giudizi umani. Skip su scarto/visitato; eccezione: scarto-per-prezzo
    // con ribasso ≥ soglia → si riscarica E il mark si rimuove (riapertura).
    // Il prezzo card è best-effort: senza prezzo leggibile niente riapertura
    // (fail-closed sul rientro), lo skip resta.
    const riapriScarto = async (ad, d) => {
      const keys = chiaviRipristino(ad, marksIdx.registri.scarto);
      riaperti.push({ chiave: d.chiave, kind: d.kind, prezzoCard: ad.prezzo ?? null, prezzoScarto: d.entry?.prezzo ?? null });
      try {
        for (let j = 0; j < keys.length; j += 50) await deleteMark(d1Client(MARKS_ENV), 'scarto', keys.slice(j, j + 50), d.entry?.url || '', '');
        for (const k of keys) { marksIdx.scarto.delete(k); delete marksIdx.registri.scarto[k]; }
        for (const [u, hit] of marksIdx.urlScarto) if (keys.includes(hit.k) || u === urlConfrontabile(d.entry?.url)) marksIdx.urlScarto.delete(u);
        log('[marks] riaperto ' + ad.id + ': ribasso almeno ' + marksSettings.riaperturaRibassoPct + '%; rimossi anche gli alias dello scarto.');
      } catch (e) {
        log('[marks] riapertura non completata: ' + String(e.message).slice(0, 100));
      }
    };
    const daVisitare = [];
    for (const c of cards) {
      if (doneIds.has(String(c.id))) continue;
      const card = { ...c, portale: c.portale || adapter.id };
      const d = decisioneCard(marksIdx, card, { sogliaPct: marksSettings.riaperturaRibassoPct, attivo: !!marksIdx });
      if (d.azione === 'skip') {
        skipMarcati++;
        continue;
      }
      if (d.azione === 'riapri') await riapriScarto(card, d);
      daVisitare.push(c);
    }
    const targets = daVisitare.slice(0, MAX_ADS);
    if (skipMarcati) log(`[marks] ${skipMarcati} dettagli saltati (già scartati/visitati), ${riaperti.length} riaperti al ribasso`);
    log(`[${adapter.id}] Annunci da visitare: ${targets.length} (già raccolti: ${doneIds.size})`);

    // 2) dettaglio di ogni annuncio, con pause umane e backup incrementale.
    // Errori transitori: 1 ritento con pausa lunga; poi l'annuncio va nella
    // coda falliti (recuperabile con --retry-failed). BlockedError: mai ritentato.
    let i = 0;
    const scrapeOne = async (card) => {
      const partial = await adapter.scrapeDetail(page, card, { log, dismissCookies });
      // Rete post-dettaglio: l'adapter può marcare un annuncio fuori target con
      // dati authoritative (es. wikicasa: card senza mq → floorSize 15-19 m²).
      // Soglia 20 m² = minimo MIC (D18); BIG/SMA (45 m²) filtrati a valle.
      // Scarto qui = scarti-*.json, non coda falliti (riaprire ridà lo stesso dato).
      if (partial && partial.fuoriTargetMq) {
        const minAreaSqm = getPortalSearchFilters(adapter.id).minAreaSqm;
        if (minAreaSqm == null) throw new Error(`Missing minimum-area filter for portal: ${adapter.id}`);
        scarti.push({ id: card.id, url: card.url || null, motivo: `superficie ${partial.superficieMq} m² < ${minAreaSqm} (verificata sul dettaglio)`, scartatoAt: new Date().toISOString() });
        log(`  Scartato: superficie ${partial.superficieMq} m² < ${minAreaSqm} (dato del dettaglio).`);
        return;
      }
      if (partial) {
        const ad = normalizeAd(adapter.id, partial);
        delete ad.fuoriTargetMq;
        // Date best-effort: la fonte dell'adapter vince; se manca, JSON-LD
        // della pagina di dettaglio già aperta (nessuna navigazione extra).
        await fillDates(ad, page);
        // Sulle aste il contatto della scheda è spesso del servizio
        // "consulenza aste" (call center di terzi, non l'inserzionista):
        // fallback centrale SALTATO. Un adapter che lo valorizza da fonte
        // strutturata propria vince comunque (fillTelefono non sovrascrive).
        // noPageContacts (caasa): la "scheda" è la card e `page` è ancora il
        // listing → i tel:/JSON-LD sono il centralino del portale, non
        // dell'inserzionista (09/12: 130 annunci caasa col numero di Caasa).
        if (canReadPageContacts(adapter, ad, { isAuction: detectAuction })) {
          const ph = await pagePhoneData(page);
          fillTelefono(ad, { ld: ph.ld, telHrefs: ph.telHrefs });
        }
        carryOriginText(ad);
        // A republished ad can be identified only after reading its description.
        const detailDecision = decisioneCard(marksIdx, ad, { sogliaPct: marksSettings.riaperturaRibassoPct, attivo: !!marksIdx });
        if (detailDecision.azione === 'riapri') await riapriScarto(ad, detailDecision);
        ads.push(ad);
        await save([ad]);
        log(`  ✓ ${ad.comune || '?'} — ${ad.prezzo ?? '?'} € — ${ad.superficieMq ?? '?'} m²`);
      } else {
        // Scarto DECISO dall'adapter (dettaglio vuoto, annuncio rimosso, post non
        // pertinente): non è un errore di rete, quindi NON va in coda falliti —
        // riaprire la stessa pagina ridà lo stesso null. Fine in scarti-*.json,
        // per il bilancio quantitativo del run.
        scarti.push({ id: card.id, url: card.url || null, motivo: 'senza testo leggibile / non pertinente', scartatoAt: new Date().toISOString() });
        log('  Scartato dall\'adapter (nessun testo leggibile o non pertinente).');
      }
    };
    for (const card of targets) {
      if (browserClosed) { log('Browser chiuso: salvo. Usa --resume per completare.'); break; }
      i++;
      fase(`dettagli ${i}/${targets.length}`);
      log(`[${i}/${targets.length}] ${card.id} ${card.url}`);
      try {
        await scrapeOne(card);
      } catch (e) {
        if (e instanceof BlockedError) {
          blocked = e.message;
          log(`STOP: ${e.message}. Dati parziali salvati (${ads.length}). Nessun aggiramento.`);
          recordBlock(adapter.id, e.message);
          break;
        }
        log(`  Errore: ${e.message} — ritento una volta dopo pausa lunga…`);
        await sleep(rand(15000, 25000));
        try {
          await scrapeOne(card);
          log('  ✓ recuperato al ritento');
        } catch (e2) {
          if (e2 instanceof BlockedError) {
            blocked = e2.message;
            log(`STOP al ritento: ${e2.message}. Nessun aggiramento.`);
            recordBlock(adapter.id, e2.message);
            break;
          }
          // D40: contatore tentativi persistito nella coda. Primo giro
          // (card senza campo) = 2: iniziale + ritento inline. Ogni passaggio
          // --retry-failed consuma 1 (il ritento inline è cortesia interna).
          const tent = card.tentativi != null ? Number(card.tentativi) + 1 : 2;
          const maxTent = Math.max(2, Number(marksSettings.retryMaxTentativi) || 3);
          const abbandonato = tent >= maxTent;
          failed.push({ ...card, tentativi: tent, ...(abbandonato ? { abbandonato: true } : {}), error: String(e2.message).slice(0, 200), failedAt: new Date().toISOString() });
          log(abbandonato
            ? `  ✖ fallito ${tent} volte: ABBANDONATO (max ${maxTent}), resta in coda per il bilancio`
            : `  ✖ fallito due volte: in coda falliti (${failed.length})`);
        }
      }
      if (i < targets.length) await humanPause(5000, 10000);
    }
    // 3) arricchimento: geocoding (se mancano coordinate) + rank POI condivisi.
    // Fronte colli: pipeline dedicata (bbox/plausibilità collinare, cache POI
    // separata core/poi-cache-colli.json).
    fase('arricchimento');
    if (!NO_GEOCODE || !NO_POI) {
      try {
        if (COLLI) {
          await enrichColliAds(ads, { log, skipGeocode: NO_GEOCODE, skipPoi: NO_POI, refreshPoi: REFRESH_POI });
          // Dopo il geocode/POI ricalcola i bonus soft (ferrovia/centri vitali).
          for (const ad of ads) profileAd(ad);
        } else {
          // Selezione progressiva (§5.5): gli annunci con uscita CERTA da ogni
          // ramo vendita (e nessun ramo lead affitto possibile) non pagano
          // geocode Nominatim/POI. Restano nel JSON col loro esito (GLOBAL e
          // tracciabilità invariati); il contatore finisce nel summary.
          const { daArricchire, saltati } = splitPerEnrich(ads);
          if (saltati.length) {
            enrichSaltati += saltati.length;
            log(`[selezione] ${saltati.length} annunci con esclusione certa: geocode/POI saltati (nessun ramo possibile)`);
          }
          await enrichAds(daArricchire, { log, poiCache: NO_POI ? null : POI_CACHE, refreshPoi: REFRESH_POI, skipGeocode: NO_GEOCODE });
          // Il geocode può aver aggiunto coordinate: gli annunci arricchiti si
          // arricchiti si RI-valutano con gli stessi fatti nuovi (la valutazione
          // precedente era pre-enrich). save() finale riprofila comunque tutto.
          for (const ad of daArricchire) profileAd(ad);
        }
      } catch (e) { log(`Arricchimento parziale: ${e.message}`); }
    }
    // Fronte colli: criteri climatico (luglio ≥ 5 °C sotto il quartiere Savena,
    // ERA5-Land) e altimetrico (quota ≥ 600 m, D24 — OpenTopoData srtm30m),
    // entrambi sulle coordinate dell'immobile. Timbrano ad.clima e ad.quota,
    // poi la profilatura li legge in modo sincrono. Fail-open: senza
    // coordinate o senza API i criteri restano "non valutabili" e non
    // escludono nulla.
    if (COLLI) {
      try {
        await applyClimaAds(ads, { log, deltaMin: colliParams?.climaDeltaMin });
        for (const ad of ads) profileAd(ad);
      } catch (e) { log(`[clima] valutazione parziale: ${e.message}`); }
      try {
        await applyQuotaAds(ads, { log, quotaMin: colliParams?.quotaMin });
        for (const ad of ads) profileAd(ad);
      } catch (e) { log(`[quota] valutazione parziale: ${e.message}`); }
    }
    await save();
    // Aggregatori con idsOrigine: verifica che gli annunci selezionati esistano
    // ancora sui portali d'origine (regola progetto), poi riapplica i filtri.
    if (!NO_VERIFY && !browserClosed && ads.some((a) => /^https?:/i.test(a.url || '') || a.idsOrigine?.length)) {
      try {
        fase('verify');
        await verifyOrigins(ads, page, { log });
        await save();
      } catch (e) {
        if (e instanceof BlockedError) log(`Verifica origini interrotta: ${e.message}. Nessun aggiramento.`);
        else log(`Verifica origini parziale: ${e.message}`);
      }
    }
    // Rete finale carry-over: un 'sconosciuto' della verifica (anti-bot sul
    // tracker) non cancella il testo d'origine già acquisito in un run passato.
    for (const ad of ads) carryOriginText(ad);
    fase('salvataggio');
    await save();
    const sel = ads.filter((a) => a.esito === 'Selezionato').length;
    const selSma = ads.filter((a) => a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato').length;
    const selColli = COLLI ? ads.filter((a) => a.esitoColli === 'Selezionato').length : 0;
    const quasiColli = COLLI ? ads.filter((a) => a.esitoColli === 'Quasi idoneo').length : 0;
    if (blocked) {
      log(`[${adapter.id}] Interrotto da blocco: ${ads.length} annunci parziali salvati → ${jsonPath}`);
    } else {
      // E17: resa zero. Il conteggio degli annunci alimenta il registro salute
      // (N run consecutivi a 0 → quarantena). I portali la cui listing vuota è
      // legittima (adapter con probeChecks.minCards === 0, es. remax Bologna
      // nel target) sono esclusi dalla quarantena ma restano osservati.
      const resaZeroLegittima = adapter.probeChecks?.minCards === 0;
      recordSuccess(adapter.id, {
        ads: ads.length,
        zeroSoglia: Number(marksSettings?.resaZeroRunSoglia) || 3,
        quarantineMs: (Number(marksSettings?.quarantenaOre) || 24) * 3600000,
        quarantenaAttiva: marksSettings?.quarantenaAttiva !== false && !resaZeroLegittima,
      });
      if (ads.length === 0) log(`[${adapter.id}] ⚠ resa zero (0 annunci)${resaZeroLegittima ? ' — listing vuota legittima per questo adapter, nessuna quarantena' : ''}`);
      if (COLLI) {
      log(`[${adapter.id}] Completato: ${ads.length} annunci (${selColli} COLLI, ${quasiColli} quasi idonei) → ${jsonPath}`);
    } else if (ABITAZIONE) {
      const selAbit = ads.filter((a) => (a.esitoAbitazione ?? a.esito) === 'Selezionato').length;
      const quasiAbit = ads.filter((a) => (a.esitoAbitazione ?? a.esito) === 'Quasi idoneo').length;
      log(`[${adapter.id}] Completato: ${ads.length} annunci (${selAbit} ABITAZIONE, ${quasiAbit} quasi idonei per il profilo ${profilo.id}) → ${jsonPath}`);
    } else if (profilo) {
      const selezionati = ads.filter((a) => a.esito === 'Selezionato').length;
      log(`[${adapter.id}] Completato: ${ads.length} annunci (${selezionati} selezionati per il profilo ${profilo.id}) → ${jsonPath}`);
    } else {
      log(`[${adapter.id}] Completato: ${ads.length} annunci (${sel} BIG, ${selSma} SMA) → ${jsonPath}`);
    }
    }
  } finally {
    try { await context.close(); } catch { /* già chiuso */ }
    // Coda falliti + summary del run (migliorie B e D). Sempre scritti, anche
    // su stop: run-all li legge per il report globale.
    try {
      fs.writeFileSync(failedPath, JSON.stringify(failed, null, 2));
      if (failed.length) log(`[${adapter.id}] ${failed.length} annunci in coda falliti → ${path.basename(failedPath)} (riprova: --retry-failed --resume <json>)`);
      const scartiPath = path.join(OUTPUT_DIR, profileOutputName('scarti', stamp, PID));
      fs.writeFileSync(scartiPath, JSON.stringify(scarti, null, 2));
      if (scarti.length) log(`[${adapter.id}] ${scarti.length} scarti motivati dell'adapter → ${path.basename(scartiPath)}`);
      const summary = {
        id: adapter.id,
        ...(profilo ? { profileId: profilo.id } : {}),
        startedAt: new Date(startedAt).toISOString(),
        durationMin: +((Date.now() - startedAt) / 60000).toFixed(1),
        ads: ads.length,
        newAds: ads.length - adsAtStart,
        big: ads.filter((a) => a.esito === 'Selezionato').length,
        sma: profilo ? 0 : ads.filter((a) => a.esito !== 'Selezionato' && a.esitoSma === 'Selezionato').length,
        ...(COLLI ? {
          colli: ads.filter((a) => a.esitoColli === 'Selezionato').length,
          colliQuasi: ads.filter((a) => a.esitoColli === 'Quasi idoneo').length,
        } : {}),
        ...(ABITAZIONE ? {
          abitazione: ads.filter((a) => (a.esitoAbitazione ?? a.esito) === 'Selezionato').length,
          abitazioneQuasi: ads.filter((a) => (a.esitoAbitazione ?? a.esito) === 'Quasi idoneo').length,
        } : {}),
        resumed: adsAtStart,
        failed: failed.length,
        scartati: scarti.length,
        blocked,
        retryFailed: RETRY_FAILED,
        enrichSaltati,
        skipMarcati,
        ...(riaperti.length ? { riaperti } : {}),
        json: path.basename(jsonPath),
        ...(collectError ? { error: collectError } : {}),
      };
      fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
    } catch (e) { log(`Summary/coda falliti non scritti: ${e.message}`); }
    if (blocked) process.exitCode = 3;
    lock.release();
  }
}
