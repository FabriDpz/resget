// Contratto strutturale del payload statico. Nessun I/O, nessuna regola immobiliare.
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => typeof v === 'string' && v.trim().length > 0;
const id = (v) => text(v) || (typeof v === 'number' && Number.isFinite(v));
const keyOf = (ad) => `${ad.portale}:${ad.id}`;

// data.js deve contenere soltanto l'assegnazione generata dalla build.
// Il file viene letto come JSON, senza eseguirne il codice JavaScript.
export function parseSiteData(code) {
  const match = String(code).replace(/^\uFEFF/, '').match(/^\s*(?:\/\/[^\r\n]*(?:\r?\n|$)\s*)*window\.RADAR_DATA\s*=\s*([\s\S]+?)\s*;?\s*$/);
  if (!match) throw new Error('data.js: attesa una sola assegnazione window.RADAR_DATA = <JSON>.');
  try { return JSON.parse(match[1]); }
  catch (err) { throw new Error(`data.js: JSON non valido (${err.message}).`); }
}

export function validateSiteData(data) {
  const errors = [], warnings = [];
  const issue = (path, message) => errors.push(`${path}: ${message}`);
  const counts = { portals: 0, active: 0, raw: 0, global: 0, multi: 0, big: 0, sma: 0, mic: 0, flip: 0 };
  const result = () => ({ errors, warnings, counts });
  if (!object(data)) { issue('payload', 'deve essere un oggetto'); return result(); }
  if (!text(data.generatedAt) || !Number.isFinite(Date.parse(data.generatedAt))) issue('generatedAt', 'data di generazione mancante o non valida');
  if (!text(data.source)) issue('source', 'origine del dataset mancante');

  function ads(list, path, { portal, known, incomplete = false } = {}) {
    if (!Array.isArray(list)) { issue(path, 'deve essere un array'); return new Set(); }
    const keys = new Set();
    const missing = { prezzo: 0, comune: 0, url: 0 };
    list.forEach((ad, index) => {
      const p = `${path}[${index}]`;
      if (!object(ad)) { issue(p, 'annuncio non valido: deve essere un oggetto'); return; }
      if (!id(ad.id)) issue(`${p}.id`, 'identificativo mancante o non valido');
      if (!text(ad.portale)) issue(`${p}.portale`, 'portale mancante o non valido');
      if (portal && ad.portale !== portal) issue(`${p}.portale`, `incoerente con il portale ${portal}`);
      if (id(ad.id) && text(ad.portale)) {
        const k = keyOf(ad);
        if (keys.has(k)) issue(p, `identita duplicata ${k}`);
        keys.add(k);
        if (known && !known.has(k)) issue(p, `annuncio ${k} assente dai dati dei portali`);
      }
      if (ad.fonti != null && (!Array.isArray(ad.fonti) || ad.fonti.some((f) => !object(f)))) issue(`${p}.fonti`, 'deve essere un array di oggetti');
      if (incomplete) {
        if (ad.prezzo == null) missing.prezzo++;
        if (!text(ad.comune)) missing.comune++;
        if (!text(ad.url)) missing.url++;
      }
    });
    for (const [field, n] of Object.entries(missing)) if (n) warnings.push(`${path}: ${n} annunci senza ${field} (dato incompleto ammesso)`);
    return keys;
  }

  const allKeys = new Set(), portalIds = new Set();
  let completePortals = true;
  if (!Array.isArray(data.portals)) { issue('portals', 'deve essere un array'); completePortals = false; }
  else {
    counts.portals = data.portals.length;
    data.portals.forEach((p, index) => {
      const path = `portals[${index}]`;
      if (!object(p)) { issue(path, 'deve essere un oggetto'); completePortals = false; return; }
      if (!text(p.id)) issue(`${path}.id`, 'identificativo portale mancante');
      else if (portalIds.has(p.id)) issue(`${path}.id`, `portale duplicato ${p.id}`);
      else portalIds.add(p.id);
      if (!text(p.name)) issue(`${path}.name`, 'nome portale mancante');
      if (typeof p.active !== 'boolean') issue(`${path}.active`, 'deve essere booleano');
      if (p.active === true) counts.active++;
      if (Array.isArray(p.ads)) counts.raw += p.ads.length; else completePortals = false;
      for (const k of ads(p.ads, `${path}.ads`, { portal: p.id })) allKeys.add(k);
    });
  }

  if (!object(data.global)) issue('global', 'deve essere un oggetto');
  else {
    ads(data.global.ads, 'global.ads', { known: completePortals ? allKeys : undefined, incomplete: true });
    if (Array.isArray(data.global.ads)) {
      const list = data.global.ads.filter(object);
      counts.global = data.global.ads.length;
      counts.multi = list.filter((a) => a.multiPortale === true).length;
      counts.big = list.filter((a) => a.esito === 'Selezionato').length;
      counts.sma = list.filter((a) => a.esitoSma === 'Selezionato').length;
      counts.mic = list.filter((a) => a.esitoMic === 'Selezionato').length;
      counts.flip = list.filter((a) => a.flip?.candidato).length;
      for (const [field, expected] of [
        ['totaleLordo', completePortals ? counts.raw : null],
        ['duplicatiRimossi', completePortals ? counts.raw - counts.global : null],
        ['multiPortale', counts.multi],
      ]) {
        const value = data.global[field];
        if (!Number.isSafeInteger(value) || value < 0) issue(`global.${field}`, 'deve essere un intero non negativo');
        else if (expected !== null && value !== expected) issue(`global.${field}`, `conteggio incoerente: ${value}, atteso ${expected}`);
      }
      if (completePortals && counts.global > counts.raw) issue('global.ads', 'piu annunci unici di quelli raccolti');
      if (completePortals && counts.raw > 0 && !counts.global) issue('global.ads', 'lista vuota nonostante gli annunci raccolti');
      if (!counts.raw && !counts.global) warnings.push('dataset vuoto: nessun annuncio disponibile');
    }
  }
  if (!Array.isArray(data.deferred) || data.deferred.some((p) => !object(p) || !text(p.id) || !text(p.name))) issue('deferred', 'deve essere un array di portali con id e nome');
  if (data.colli != null) {
    if (!object(data.colli)) issue('colli', 'deve essere un oggetto o null');
    else ads(data.colli.ads, 'colli.ads');
  }
  if (data.colliByProfile != null) {
    if (!object(data.colliByProfile)) issue('colliByProfile', 'deve essere un oggetto');
    else for (const [id, result] of Object.entries(data.colliByProfile)) {
      if (!object(result)) issue(`colliByProfile.${id}`, 'deve essere un oggetto');
      else ads(result.ads, `colliByProfile.${id}.ads`);
    }
  }
  for (const field of ['leadAffitti', 'opportunitaAffitti']) if (data[field] != null) ads(data[field], field);
  if (data.novita != null && !object(data.novita)) issue('novita', 'deve essere un oggetto o null');
  // D65 — profili di selezione: sezione ADDITIVA (tollerata assente, il
  // payload storico resta valido). Gli esiti per annuncio stanno in array
  // paralleli a global.ads: si valida la coerenza delle lunghezze.
  if (data.profiles != null) {
    const path = 'profiles';
    if (!object(data.profiles)) issue(path, 'deve essere un oggetto o null');
    else {
      if (data.profiles.version !== 1) issue(`${path}.version`, 'versione non supportata');
      if (!Array.isArray(data.profiles.active) || data.profiles.active.some((v) => !text(v))) issue(`${path}.active`, 'deve essere un array di id');
      if (!text(data.profiles.hash)) issue(`${path}.hash`, 'hash dei profili mancante');
      if (!object(data.profiles.items)) issue(`${path}.items`, 'deve essere un oggetto');
      else {
        const total = Array.isArray(data.global?.ads) ? data.global.ads.length : 0;
        for (const [id, item] of Object.entries(data.profiles.items)) {
          const ip = `${path}.items.${id}`;
          if (!object(item)) { issue(ip, 'deve essere un oggetto'); continue; }
          if (item.id !== id) issue(`${ip}.id`, 'incoerente con la chiave');
          if (!text(item.name)) issue(`${ip}.name`, 'nome mancante');
          if (!['vendita', 'colli'].includes(item.kind)) issue(`${ip}.kind`, 'tipo profilo sconosciuto');
          if (!text(item.paramsHash)) issue(`${ip}.paramsHash`, 'hash dei parametri mancante');
          if (!object(item.params)) issue(`${ip}.params`, 'parametri mancanti');
          if (item.ads != null) {
            const esiti = item.ads.esiti;
            if (!Array.isArray(esiti)) { issue(`${ip}.ads.esiti`, 'deve essere un array'); continue; }
            if (esiti.length !== total) issue(`${ip}.ads.esiti`, `lunghezza incoerente: ${esiti.length}, attesi ${total} (global.ads)`);
            esiti.forEach((e, i) => {
              if (!Array.isArray(e) || e.length !== 2 || !text(e[0]) || typeof e[1] !== 'string') issue(`${ip}.ads.esiti[${i}]`, 'attesa coppia [esito, motivazione]');
            });
          }
          if (!object(item.counts)) issue(`${ip}.counts`, 'conteggi mancanti');
          else {
            const sel = item.ads?.esiti && Array.isArray(item.ads.esiti)
              ? item.ads.esiti.filter((e) => Array.isArray(e) && e[0] === 'Selezionato').length : null;
            if (sel !== null && item.counts.selezionati !== sel) issue(`${ip}.counts.selezionati`, `incoerente: ${item.counts.selezionati}, atteso ${sel}`);
            if (item.ads && Array.isArray(item.ads.esiti) && item.counts.totale !== item.ads.esiti.length) issue(`${ip}.counts.totale`, `incoerente: ${item.counts.totale}, atteso ${item.ads.esiti.length}`);
          }
        }
        for (const id of Array.isArray(data.profiles.active) ? data.profiles.active : []) {
          if (!(id in (data.profiles.items || {}))) issue(`${path}.active`, `profilo attivo ${id} assente da items`);
        }
      }
    }
  }
  // Ultimo esito per profilo (id → record): additivo, tollerato assente.
  if (data.profileRuns != null) {
    if (!object(data.profileRuns)) issue('profileRuns', 'deve essere un oggetto o null');
    else {
      for (const [pid, rec] of Object.entries(data.profileRuns)) {
        if (!object(rec)) issue(`profileRuns.${pid}`, 'deve essere un oggetto');
      }
    }
  }
  return result();
}

export function formatSiteValidation({ errors, warnings, counts: c }) {
  const lines = [`Validazione sito: ${errors.length} errori, ${warnings.length} avvisi.`,
    `Portali: ${c.portals} (${c.active} attivi); annunci: ${c.raw} raccolti, ${c.global} unici, ${c.multi} multi-portale.`,
    `Selezionati: BIG ${c.big}, SMA ${c.sma}, MIC ${c.mic}; FLIP candidati: ${c.flip}.`];
  for (const [label, issues] of [['ERRORE', errors], ['AVVISO', warnings]]) {
    for (const message of issues.slice(0, 20)) lines.push(`${label}: ${message}`);
    if (issues.length > 20) lines.push(`${label}: altri ${issues.length - 20} problemi.`);
  }
  return lines.join('\n');
}

export function assertValidSiteData(data) {
  const report = validateSiteData(data);
  if (report.errors.length) throw new Error(formatSiteValidation(report));
  return report;
}
