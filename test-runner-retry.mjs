// Test D40 — semantica del contatore tentativi nella coda falliti.
// Il contatore vive nel runner (persistito in falliti-*.json) e viene filtrato
// sia dal runner (--retry-failed) sia da run-all (orchestrazione). Qui si
// verifica la logica pura con le stesse espressioni usate dai due call site,
// più il carry-over delle card abbandonate.
//   node test-runner-retry.mjs
import { SETTINGS_DEFAULTS } from './core/settings-defaults.mjs';

let ok = 0, ko = 0;
const t = (name, cond, detail = '') => {
  if (cond) { ok++; console.log(`  ok   ${name}`); }
  else { ko++; console.log(`  FAIL ${name} ${detail}`); }
};

// Contratto del contatore (stesse espressioni di core/runner.mjs e run-all.mjs):
// - primo giro fallito: la card non ha `tentativi` → si scrive 2 (iniziale +
//   ritento inline, cortesia interna del passaggio);
// - passaggio --retry-failed: card CON campo → tentativi + 1;
// - tentativi >= tetto (settings.retryMaxTentativi, default 3, pavimento 2)
//   → abbandonato:true: resta in coda per il bilancio, mai riprovata;
// - filtro riprovabili: !abbandonato && (tentativi || 2) < tetto (legacy = 2).
const maxTentDi = (settings) => Math.max(2, Number(settings.retryMaxTentativi) || 3);
const riprovabile = (c, maxTent) => !c.abbandonato && (Number(c.tentativi) || 2) < maxTent;
const pushFallito = (card, settings) => {
  const tent = card.tentativi != null ? Number(card.tentativi) + 1 : 2;
  const maxTent = maxTentDi(settings);
  return { ...card, tentativi: tent, ...(tent >= maxTent ? { abbandonato: true } : {}) };
};

console.log('— Contatore tentativi (default 3) —');
{
  const s = SETTINGS_DEFAULTS;
  t('default settings = 3', s.retryMaxTentativi === 3);
  const max = maxTentDi(s);
  const primo = pushFallito({ id: 'a' }, s);
  t('primo giro fallito → tentativi 2, non abbandonato', primo.tentativi === 2 && !primo.abbandonato);
  t('card a 2 tentativi è riprovabile', riprovabile(primo, max));
  const secondo = pushFallito(primo, s);
  t('passaggio retry fallito → tentativi 3, ABBANDONATO', secondo.tentativi === 3 && secondo.abbandonato === true);
  t('card abbandonata non è riprovabile', !riprovabile(secondo, max));
  t('legacy senza campo: riprovabile una volta', riprovabile({ id: 'x' }, max));
  // Il retry carica la coda dal JSON: la legacy è già stata persistita a 2
  // dal primo giro, quindi il passaggio la porta a 3 = abbandonata.
  t('legacy persistita a 2 dopo il passaggio: abbandonata', pushFallito({ id: 'x', tentativi: 2 }, s).abbandonato === true);
  t('abbandonato esplicito vince sul tetto alzato', !riprovabile({ tentativi: 2, abbandonato: true }, maxTentDi({ retryMaxTentativi: 5 })));
}

console.log('— Tetto da settings —');
{
  t('settings 5: card a 3 tentativi ancora riprovabile', riprovabile({ tentativi: 3 }, maxTentDi({ retryMaxTentativi: 5 })));
  t('settings 5: a 5 abbandonato', pushFallito({ tentativi: 4 }, { retryMaxTentativi: 5 }).abbandonato === true);
  t('settings 1 → pavimento 2', maxTentDi({ retryMaxTentativi: 1 }) === 2);
  t('settings 0/assente → default 3', maxTentDi({ retryMaxTentativi: 0 }) === 3 && maxTentDi({}) === 3);
}

console.log('— Carry-over coda (runner --retry-failed) —');
{
  const tutte = [
    { id: 'a', tentativi: 2 },
    { id: 'b', tentativi: 3, abbandonato: true },
    { id: 'c' }, // legacy
  ];
  const max = 3;
  const retry = tutte.filter((c) => riprovabile(c, max));
  const carried = tutte.filter((c) => !retry.includes(c)).map((c) => ({ ...c, abbandonato: true }));
  t('riprovabili: a e c (legacy)', retry.length === 2 && retry.some((c) => c.id === 'a') && retry.some((c) => c.id === 'c'));
  t('carry-over: solo b, resta abbandonata', carried.length === 1 && carried[0].id === 'b' && carried[0].abbandonato === true);
  // Bilancio run-all: recuperati = card riprovate SPARITE dalla coda dopo il
  // passaggio (una card che fallisce di nuovo resta, anche se abbandonata).
  const dopo = [...carried, { id: 'c', tentativi: 3, abbandonato: true }]; // a recuperata, c fallita di nuovo
  const idsDopo = new Set(dopo.map((c) => c.id));
  const recuperati = retry.filter((c) => !idsDopo.has(c.id)).length;
  t('bilancio: 1 recuperata, 2 in coda abbandonate', recuperati === 1 && dopo.filter((c) => c.abbandonato).length === 2);
}

console.log(`\n${ok} OK, ${ko} FAIL`);
process.exit(ko ? 1 : 0);