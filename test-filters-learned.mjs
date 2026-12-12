// Test D41 — regole imparate: validazione statica, applicazione additiva,
// non-regressione ZERO, copertura verificata, transizioni di stato.
//   node test-filters-learned.mjs
import {
  normalizeRule, ruleId, compileRule, ruleMatches, activeRules, learnedReasons,
  nonRegressione, copertura, selezionatiDaCorpus, transizione, MIN_EVIDENZE,
} from './core/filters-learned.mjs';
import { applyFilters, applyProfiles, PROFILES } from './core/filters.mjs';
import { valuta } from './core/valutatore.mjs';

let ok = 0, ko = 0;
const t = (name, cond, detail = '') => {
  if (cond) { ok++; console.log(`  ok   ${name}`); }
  else { ko++; console.log(`  FAIL ${name} ${detail}`); }
};

console.log('— Validazione statica —');
{
  const good = normalizeRule({ pattern: 'nuda proprietà', campo: 'testo', categoria: 'tipo' });
  t('proposta valida accettata (stato default quarantena)', good.ok && good.rule.stato === 'quarantena' && good.rule.flags === 'i');
  t('pattern vuoto rifiutato', !normalizeRule({ pattern: '' }).ok);
  t('pattern >200 rifiutato', !normalizeRule({ pattern: 'a'.repeat(201) }).ok);
  t('regex non compilabile rifiutata', !normalizeRule({ pattern: '([' }).ok);
  t('quantificatori annidati rifiutati (ReDoS)', !normalizeRule({ pattern: '(a+)+b' }).ok);
  t('quantificatori annidati con alternanza rifiutati', !normalizeRule({ pattern: '(x|yy*)+' }).ok);
  t('campo ignoto → testo', normalizeRule({ pattern: 'x', campo: 'prezzo' }).rule.campo === 'testo');
  t('categoria ignota → altro', normalizeRule({ pattern: 'x', categoria: 'boh' }).rule.categoria === 'altro');
  t('id stabile per pattern+campo', ruleId('abc', 'testo') === ruleId('abc', 'testo') && ruleId('abc', 'testo') !== ruleId('abc', 'titolo'));
}

console.log('— Applicazione additiva (fail-open) —');
{
  const ad = {
    comune: 'Bologna', titolo: 'Trilocale via Mazzini', descrizione: 'Appartamento in vendita, ottimo stato.',
    prezzo: 140000, superficieMq: 70, camere: 2, locali: 3, lat: 44.494, lon: 11.343,
    poi: { rank: 60 }, stato: 'Buono / Abitabile',
  };
  const base = applyFilters({ ...ad }, PROFILES.big, { maxKm: 3, minPoi: 25 });
  t('fixture selezionata senza regole', base.esito === 'Selezionato', base.motivazione);
  const rule = normalizeRule({ pattern: 'nuda proprietà', categoria: 'tipo', stato: 'attiva' }, { id: 'rl-test0001' }).rule;
  const senza = applyFilters({ ...ad }, PROFILES.big, { maxKm: 3, minPoi: 25, regoleImparate: [rule] });
  t('regola che NON matcha: esito invariato', senza.esito === 'Selezionato');
  const con = applyFilters({ ...ad, descrizione: 'Vendesi la nuda proprietà dell’appartamento.' }, PROFILES.big, { maxKm: 3, minPoi: 25, regoleImparate: [rule] });
  t('regola che matcha: escluso con motivo tracciabile', con.esito === 'Escluso' && con.motivazione.includes('Regola imparata #rl-test0001'));
  t('regoleImparate rotto/non-array: fail-open', applyFilters({ ...ad }, PROFILES.big, { maxKm: 3, minPoi: 25, regoleImparate: 'x' }).esito === 'Selezionato');
  const revocata = { ...rule, stato: 'revocata' };
  t('activeRules filtra revocate/quarantena', activeRules({ a: rule, b: revocata, c: { ...rule, stato: 'quarantena' } }).length === 1);
  const p = applyProfiles({ ...ad, descrizione: 'nuda proprietà' }, { maxKm: 3, minPoi: 25, regoleImparate: [rule] });
  t('applyProfiles propaga le regole ai tre profili', p.esito === 'Escluso' && p.esitoSma === 'Escluso' && p.esitoMic === 'Escluso');
  const v = valuta({ ...ad, descrizione: 'nuda proprietà' }, { stadio: 'build', maxKm: 3, minPoi: 25, regoleImparate: [rule] });
  t('valuta propaga le regole (parity runner/build)', v.esiti.BIG.esito === 'Escluso' && v.esiti.BIG.motivazione.includes('Regola imparata'));
}

console.log('— Non-regressione ZERO e copertura —');
{
  const sel = [
    { chiave: 'p:1', ad: { titolo: 'Bilocale luminoso', descrizione: 'ristrutturato' }, profili: ['BIG'] },
    { chiave: 'p:2', ad: { titolo: 'Nuda proprietà via Roma', descrizione: '' }, profili: ['SMA'] },
  ];
  const rule = normalizeRule({ pattern: 'nuda proprietà', stato: 'attiva' }, { id: 'rl-x' }).rule;
  const nrKo = nonRegressione(rule, sel);
  t('una sola vittima → non-regressione FALLISCE', !nrKo.ok && nrKo.vittime.length === 1 && nrKo.vittime[0].chiave === 'p:2');
  const nrOk = nonRegressione(rule, [sel[0]]);
  t('zero vittime → ok', nrOk.ok);
  const scarti = [
    { chiave: 's:1', ad: { descrizione: 'nuda proprietà di appartamento' } },
    { chiave: 's:2', ad: { descrizione: 'vendesi nuda proprietà' } },
    { chiave: 's:3', ad: { titolo: 'Nuda proprietà', descrizione: '' } },
    { chiave: 's:4', ad: { descrizione: 'appartamento normale' } },
  ];
  const cov = copertura(rule, scarti);
  t(`copertura verificata sui testi (${MIN_EVIDENZE} su 4)`, cov.ok && cov.n === 3 && cov.chiavi.includes('s:3'));
  t('copertura sotto soglia → ko', !copertura(rule, scarti.slice(0, 2)).ok);
  const corpus = [
    { portale: 'p', id: 'a', esito: 'Selezionato', esitoSma: 'Escluso', esitoMic: 'Escluso' },
    { portale: 'p', id: 'b', esito: 'Escluso', esitoSma: 'Escluso', esitoMic: 'Selezionato' },
    { portale: 'p', id: 'c', esito: 'Escluso', esitoSma: 'Escluso', esitoMic: 'Escluso' },
  ];
  const s = selezionatiDaCorpus(corpus);
  t('selezionatiDaCorpus: solo chi è Selezionato in ≥1 profilo', s.length === 2 && s[1].profili.join() === 'MIC');
}

console.log('— Transizioni di stato (Admin) —');
{
  const rule = normalizeRule({ pattern: 'x', stato: 'quarantena' }, { id: 'rl-t' }).rule;
  const attiva = transizione(rule, 'attiva');
  t('quarantena → attiva con data', attiva.stato === 'attiva' && /^\d{4}-\d{2}-\d{2}$/.test(attiva.attivataIl));
  const rev = transizione(attiva, 'revoca');
  t('attiva → revocata', rev.stato === 'revocata' && rev.revocataIl);
  t('revocata non applica', activeRules({ a: rev }).length === 0);
  let threw = false;
  try { transizione(rule, 'boh'); } catch { threw = true; }
  t('azione ignota → throw', threw);
  t('compileRule su regola rotta → null', compileRule({ pattern: '([' }) === null && !ruleMatches({ pattern: '([' }, { titolo: 'x' }));
}

console.log(`\n${ok} OK, ${ko} FAIL`);
process.exit(ko ? 1 : 0);