// ---------------------------------------------------------------------------
// Auto-affinamento dei filtri dai motivi di scarto (D41). Ciclo completo:
//   motivi affinabili (marks prod + answers agente) → cluster per categoria
//   → decision-model propone regex di esclusione → validazione statica
//   → copertura ≥3 scarti reali → NON-REGRESSIONE ZERO sui Selezionati
//   → attivazione automatica (o quarantena) → store D1 `filters_learned`
//     (ambiente RADAR_ENV, default prod = dove le revoca l'Admin dal sito).
//
// Uso:
//   node scripts/filtri-affina.mjs                ciclo reale (ad ogni run)
//   node scripts/filtri-affina.mjs --dry-run      propone e valida, NON scrive
//   node scripts/filtri-affina.mjs --max-calls 3  budget chiamate (default settings)
//   node scripts/filtri-affina.mjs --list         mostra il registro corrente
//   node scripts/filtri-affina.mjs --env dev      ambiente di settings+filters_learned
//                                                 (default RADAR_ENV=prod; i motivi
//                                                 si leggono sempre da prod, dove
//                                                 operano PO e agente)
//
// Le regole deterministiche (core/filters.mjs) NON si toccano: le regole
// imparate sono esclusioni additive, revocabili dall'Admin. Fail-open: senza
// auth AI o senza motivi il ciclo esce pulito senza scrivere nulla.
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { d1Client } from '../core/d1-api.mjs';
import { kvStore } from '../core/registry-store.mjs';
import { listMarks } from '../core/marks-db.mjs';
import { loadSettings, settingsEnv } from '../core/settings.mjs';
import { loadAiConfig } from '../core/ai-config.mjs';
import { aiJson } from '../core/ai.mjs';
import { sintetizza, unisci, vociDaRisposteAgente } from '../core/motivi-report.mjs';
import { categoriaLabel, motivoAffinabile } from '../core/motivi-scarto.mjs';
import {
  normalizeRule, ruleId, nonRegressione, copertura, selezionatiDaCorpus,
  activeRules, MIN_EVIDENZE,
} from '../core/filters-learned.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const hasFlag = (f) => argv.includes(f);
const getOpt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const log = (...a) => console.log('[affina]', ...a);

// ---------------------------------------------------------------------------
// Corpus: ultimo JSON per portale (mtime, come build/decision-pilot).
// ---------------------------------------------------------------------------
function latestJson(dir) {
  const out = path.join(ROOT, dir, 'output');
  if (!fs.existsSync(out)) return null;
  const files = fs.readdirSync(out).filter((f) => /^annunci-.*\.json$/i.test(f))
    .map((f) => ({ f, m: fs.statSync(path.join(out, f)).mtimeMs })).sort((a, b) => a.m - b.m);
  return files.length ? path.join(out, files[files.length - 1].f) : null;
}

function loadCorpus() {
  const dirs = fs.readdirSync(ROOT).filter((d) => {
    try {
      if (!fs.statSync(path.join(ROOT, d)).isDirectory()) return false;
      return fs.existsSync(path.join(ROOT, d, 'adapter.mjs'))
        || (d === 'immobiliare.it' && fs.existsSync(path.join(ROOT, d, 'scrape.mjs')));
    } catch { return false; }
  });
  const byKey = new Map();
  for (const dir of dirs) {
    const f = latestJson(dir);
    if (!f) continue;
    const id = dir === 'immobiliare.it' ? 'immobiliare' : dir;
    let ads = [];
    try { ads = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
    for (const a of ads) {
      const key = `${id}:${a.id}`;
      if (!byKey.has(key)) byKey.set(key, { ...a, portale: id });
    }
  }
  return byKey;
}

// ---------------------------------------------------------------------------
// Motivi: marks scarto (prod, dove operano PO e agente) + answers agente.
// Gli scarti dell'agente sono già importati nei marks (D37): la query answers
// aggiunge solo quelli non ancora sincronizzati. Dedup per chiave in unisci.
// ---------------------------------------------------------------------------
const ANSWERS_QUERY = `SELECT a.request_item_id, a.esito, a.note, a.note_tags, a.updated_at,
  i.title, i.url, i.portal, r.title AS request_title
  FROM answers a
  JOIN request_items i ON i.id = a.request_item_id
  JOIN requests r ON r.id = a.request_id
  WHERE a.esito = 'scarta' AND TRIM(a.note) <> ''
  ORDER BY a.updated_at DESC`;

async function raccogliMotivi() {
  const liste = [];
  try {
    const marks = await listMarks(d1Client('prod'));
    const voci = Object.entries(marks.scarto || {}).map(([k, v]) => ({
      origine: 'sito', fonte: 'sito', chiave: k,
      titolo: v.titolo || '', url: v.url || '', data: v.data || '',
      portale: k.split(':')[0], categorie: v.categorie || [], testo: v.motivo || '',
    }));
    liste.push(voci);
    log(`marks prod: ${voci.length} scarti`);
  } catch (e) { log(`marks prod non leggibili (${String(e.message).slice(0, 100)})`); }
  try {
    const res = await d1Client('prod').prepare(ANSWERS_QUERY).bind().all();
    liste.push(vociDaRisposteAgente(res.results || []));
  } catch (e) { log(`answers agente non leggibili (${String(e.message).slice(0, 100)})`); }
  return unisci(...liste);
}

// ---------------------------------------------------------------------------
// Prompt al modello: UNA chiamata per cluster di categoria. Output JSON
// vincolato: { regole: [{ pattern, campo, nota }] } — al massimo 2 regole.
// ---------------------------------------------------------------------------
const SYSTEM = `Sei il motore di affinamento di un filtro immobiliare (Bologna/Pianoro/San Lazzaro, budget ≤160k, appartamenti da ristrutturare leggermente e rivendere).
L'utente ha SCARTATO manualmente alcuni annunci spiegando il perché. Il tuo compito: proporre al massimo 2 REGEX (JavaScript, case-insensitive) che matchino il TESTO degli annunci da escludere per quel motivo ricorrente.
Vincoli TASSATIVI:
- la regex opera su titolo+descrizione (campo "testo") o solo titolo (campo "titolo");
- DEVE catturare il difetto strutturale descritto dai motivi, MAI la convenienza economica (prezzo, affare, ROI);
- specifica, non generica: niente parole singole comuni come "appartamento", "vendita", "Bologna";
- max 200 caratteri, niente quantificatori annidati tipo (a+)+;
- se i motivi non descrivono un pattern testuale comune, rispondi {"regole": []}.
Rispondi SOLO JSON: {"regole":[{"pattern":"...","campo":"testo","nota":"perché questa regex cattura il motivo"}]}`;

function userPrompt(categoria, voci, esempi) {
  const motivi = voci.slice(0, 12).map((v, i) => `${i + 1}. ${v.testo.slice(0, 200)}`).join('\n');
  const testi = esempi.slice(0, 6).map((e, i) => `--- Annuncio scartato ${i + 1} (${e.chiave}) ---\nTitolo: ${String(e.ad.titolo || '').slice(0, 120)}\nTesto: ${String(e.ad.descrizione || '').replace(/\s+/g, ' ').slice(0, 500)}`).join('\n');
  return `Categoria dei motivi: ${categoriaLabel(categoria)} (${categoria})\n\nMotivi di scarto dell'utente:\n${motivi}\n\nTesti REALI degli annunci scartati (la regex deve matchare questi):\n${testi || '(testi non disponibili nel corpus: proponi solo se i motivi sono espliciti sul wording)'}\n\nProponi le regex.`;
}

// ---------------------------------------------------------------------------
// Ciclo.
// ---------------------------------------------------------------------------
async function main() {
  // Dati umani (settings + regole imparate) sullo stesso ambiente del sito:
  // RADAR_ENV, default prod. I run_reports restano su dev (registri macchina).
  const ENV = settingsEnv(getOpt('--env', null));
  const settings = await loadSettings(ENV).catch(() => ({}));
  const maxCalls = Math.max(0, Number(getOpt('--max-calls', String(settings.affinaMaxCalls ?? 5))));
  const dryRun = hasFlag('--dry-run');

  const store = kvStore(d1Client(ENV), 'filters_learned');
  const registro = await store.load();

  if (hasFlag('--list')) {
    const rules = Object.values(registro);
    if (!rules.length) { log('registro vuoto: nessuna regola imparata.'); return; }
    for (const r of rules) log(`${r.id} [${r.stato}] (${r.categoria}) /${r.pattern}/ — ${r.evidenze?.length || 0} evidenze, ${r.nota || ''}`);
    return;
  }

  const corpus = loadCorpus();
  log(`corpus: ${corpus.size} annunci dagli ultimi JSON`);
  const selezionati = selezionatiDaCorpus([...corpus.values()]);
  log(`selezionati attuali (non-regressione ZERO): ${selezionati.length}`);

  const motivi = await raccogliMotivi();
  const sintesi = sintetizza(motivi);
  log(`motivi: ${sintesi.totale} totali, ${sintesi.affinabili} affinabili`);
  if (!sintesi.affinabili) { log('niente da affinare: esco.'); return; }

  // Le evidenze già coperte da una regola (attiva O quarantena) non si
  // ripropongono: il cluster deve avere almeno MIN_EVIDENZE voci NUOVE.
  const coperte = new Set();
  for (const r of Object.values(registro)) {
    if (r.stato === 'revocata') continue; // revocata: il PO l'ha spenta, non riproporre la STESSA regex (dedup per id sotto)
    for (const k of r.evidenze || []) coperte.add(k);
  }

  // Cluster per categoria: solo voci affinabili con testo reale nel corpus.
  const clusters = new Map();
  for (const v of sintesi.affinabiliVoci) {
    if (coperte.has(v.chiave)) continue;
    for (const cat of v.categorie) {
      if (!clusters.has(cat)) clusters.set(cat, []);
      clusters.get(cat).push(v);
    }
  }
  const candidati = [...clusters.entries()]
    .map(([cat, voci]) => ({
      cat, voci,
      scarti: voci.map((v) => ({ chiave: v.chiave, ad: corpus.get(v.chiave) })).filter((s) => s.ad),
    }))
    .filter((c) => c.scarti.length >= MIN_EVIDENZE)
    .sort((a, b) => b.scarti.length - a.scarti.length)
    .slice(0, maxCalls);
  if (!candidati.length) { log(`nessun cluster con ≥${MIN_EVIDENZE} scarti NUOVI nel corpus: esco.`); return; }
  log(`cluster candidati: ${candidati.map((c) => `${c.cat}(${c.scarti.length})`).join(', ')}`);

  const cfg = loadAiConfig({});
  if (!cfg.enabled) { log('AI non configurata (token-plan/deepseek/ollama): ciclo saltato, nessuna scrittura.'); return; }

  const report = { proposte: 0, attivate: [], quarantena: [], scartate: [], calls: 0 };
  for (const c of candidati) {
    if (report.calls >= maxCalls) break;
    report.calls++;
    // I modelli cloud "thinking" con max_tokens 2048 possono impiegare oltre
    // i 90s di default: budget di 3 minuti per chiamata (il ciclo è piccolo).
    const res = await aiJson(cfg, SYSTEM, userPrompt(c.cat, c.voci, c.scarti), { log, maxTokens: 2048, timeoutMs: 180000 });
    if (!res.ok) { log(`cluster ${c.cat}: chiamata fallita (${String(res.error).slice(0, 120)})`); continue; }
    const regole = Array.isArray(res.data?.regole) ? res.data.regole.slice(0, 2) : [];
    if (!regole.length) { log(`cluster ${c.cat}: nessuna regola proposta dal modello`); continue; }
    for (const raw of regole) {
      report.proposte++;
      const id = ruleId(String(raw.pattern || '').trim(), raw.campo === 'titolo' ? 'titolo' : 'testo');
      if (registro[id]) { log(`  ${id}: già a registro (${registro[id].stato}), salto`); continue; }
      const norm = normalizeRule({ ...raw, categoria: c.cat, stato: 'quarantena', motore: cfg.model }, { id });
      if (!norm.ok) { log(`  proposta scartata: ${norm.error}`); report.scartate.push({ pattern: raw.pattern, motivo: norm.error }); continue; }
      const rule = norm.rule;
      // Copertura VERIFICATA sui testi reali, non sulle evidenze dichiarate.
      const cov = copertura(rule, c.scarti);
      if (!cov.ok) {
        log(`  ${id}: copre solo ${cov.n}/${c.scarti.length} scarti (<${MIN_EVIDENZE}): scartata`);
        report.scartate.push({ id, pattern: rule.pattern, motivo: `copertura ${cov.n} < ${MIN_EVIDENZE}` });
        continue;
      }
      rule.evidenze = cov.chiavi;
      // NON-REGRESSIONE ZERO: anche una sola vittima → quarantena.
      const nr = nonRegressione(rule, selezionati);
      if (!nr.ok) {
        rule.stato = 'quarantena';
        rule.nota = `${rule.nota} | QUARANTENA: colpirebbe ${nr.vittime.length} selezionati (${nr.vittime.slice(0, 3).map((v) => v.chiave).join(', ')})`.slice(0, 500);
        log(`  ${id}: QUARANTENA (${nr.vittime.length} selezionati colpiti)`);
        report.quarantena.push({ id, pattern: rule.pattern, vittime: nr.vittime.length });
      } else {
        rule.stato = 'attiva';
        log(`  ${id}: ATTIVA — /${rule.pattern}/ (${cov.n} scarti, 0 selezionati toccati)`);
        report.attivate.push({ id, pattern: rule.pattern, categoria: rule.categoria, evidenze: cov.n });
      }
      if (!dryRun) store.set(id, rule);
      registro[id] = rule;
    }
  }
  if (!dryRun && store.pending()) {
    await store.flush();
    log(`registro salvato su D1 ${ENV} (${store.store}): ${Object.keys(registro).length} regole totali, ${activeRules(registro).length} attive`);
  }
  log(`bilancio: ${report.proposte} proposte, ${report.attivate.length} attivate, ${report.quarantena.length} quarantena, ${report.scartate.length} scartate, ${report.calls} chiamate AI${dryRun ? ' (DRY-RUN: nulla scritto)' : ''}`);
  // Il report finisce nello store run_reports per il cruscotto (chiave dedicata).
  if (!dryRun) {
    try {
      const rr = kvStore(d1Client('dev'), 'run_reports');
      await rr.load();
      rr.set('affina-ultimo', { ...report, at: new Date().toISOString() });
      await rr.flush();
    } catch { /* il cruscotto può farne a meno */ }
  }
}

main().catch((e) => { console.error('[affina] ERRORE:', e.message); process.exit(1); });