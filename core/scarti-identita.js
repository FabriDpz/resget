// Durable, bounded property reference attached to a human rejection.
(function (root, factory) {
  var api = factory(root);
  var common = typeof module === 'object' && module;
  if (common && common.exports) common.exports = api;
  if (root) root.RADAR_SCARTI_IDENTITA = api;
}(typeof self !== 'undefined' ? self : globalThis, function (root) {
  'use strict';
  var KEY = /^[a-z0-9._-]+:.{1,180}$/i;
  var owns = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  var physicalCache = new WeakMap();
  // Gli annunci e le referenze fisiche sono snapshot immutabili. Lo stesso
  // confronto ricorre in sidebar, contatori, filtri e righe di ogni render.
  var matchCache = new WeakMap();
  var signatureCache = new WeakMap();
  function physical(ad) {
    if (!physicalCache.has(ad)) physicalCache.set(ad, Object.assign({}, ad, { prezzo: 1, descrizione: String(ad.descrizione || '').slice(0, 4000) }));
    return physicalCache.get(ad);
  }
  function reference(value) {
    if (!value || value.version !== 1 || !value.ad || typeof value.ad !== 'object') return null;
    var source = value.ad, ad = {};
    ['id', 'portale', 'titolo', 'comune', 'zona', 'indirizzo', 'piano'].forEach(function (k) {
      if (typeof source[k] === 'string' || typeof source[k] === 'number') ad[k] = String(source[k]).slice(0, 350);
    });
    if (!ad.portale || !ad.id) return null;
    ['prezzo', 'superficieMq', 'locali', 'camere', 'lat', 'lon'].forEach(function (k) {
      if (typeof source[k] === 'number' && Number.isFinite(source[k])) ad[k] = source[k];
    });
    ad.descrizione = typeof source.descrizione === 'string' ? source.descrizione.slice(0, 4000) : '';
    ad.idsOrigine = (Array.isArray(source.idsOrigine) ? source.idsOrigine : []).slice(0, 50).map(function (o) {
      return { portale: String(o && o.portale || '').slice(0, 80), id: String(o && o.id || '').slice(0, 180) };
    }).filter(function (o) { return KEY.test(o.portale + ':' + o.id); });
    ad.mediaHashes = { sha: (source.mediaHashes && Array.isArray(source.mediaHashes.sha) ? source.mediaHashes.sha : [])
      .filter(function (s) { return typeof s === 'string' && /^[a-f0-9]{16,64}$/i.test(s); }).slice(0, 20) };
    var keys = (Array.isArray(value.keys) ? value.keys : []).concat(ad.portale + ':' + ad.id)
      .filter(function (k, i, all) { return typeof k === 'string' && KEY.test(k) && all.indexOf(k) === i; }).slice(0, 100);
    return { version: 1, ad: ad, keys: keys };
  }
  function fromAd(ad) {
    if (!ad) return null;
    var origins = root.RADAR_DUP ? root.RADAR_DUP.originKeys(ad) : [];
    var snapshot = Object.assign({}, ad, { idsOrigine: origins.map(function (k) {
      var i = k.indexOf(':'); return { portale: k.slice(0, i), id: k.slice(i + 1) };
    }) });
    var keys = [ad].concat(Array.isArray(ad.fonti) ? ad.fonti : []).map(function (f) { return f && f.portale && f.id != null ? f.portale + ':' + f.id : ''; });
    return reference({ version: 1, ad: snapshot, keys: keys });
  }
  function match(ad, saved) {
    var engine = root.RADAR_DUP;
    if (!ad || !saved || !engine || !saved.ad || saved.version !== 1) return false;
    var matches = matchCache.get(ad);
    if (!matches) { matches = new WeakMap(); matchCache.set(ad, matches); }
    var cached = matches.get(saved);
    if (cached && cached.engine === engine) return cached.result;
    var result = compare(ad, saved);
    matches.set(saved, { engine: engine, result: result });
    return result;
  }
  function compare(ad, saved) {
    var engine = root.RADAR_DUP;
    if (!ad || !saved || !engine || !saved.ad || saved.version !== 1) return false;
    // Stessi conflitti assoluti di verificaIdentita: prima dei confronti
    // testuali, costosi e inutili se le caratteristiche fisiche discordano.
    if (ad.camere != null && saved.ad.camere != null && ad.camere !== saved.ad.camere) return false;
    if (ad.superficieMq > 0 && saved.ad.superficieMq > 0 && Math.abs(ad.superficieMq - saved.ad.superficieMq) > 3) return false;
    // Existence of an old ledger entry or an AI score is not identity proof.
    // A changed price does not change the physical identity of a rejected home.
    var before = physical(saved.ad);
    var after = physical(ad);
    var proof = engine.verificaIdentita(after, before);
    if (proof.conflitti.length) return false;
    var declared = engine.originKeys(ad).some(function (k) { return (saved.keys || []).indexOf(k) >= 0; });
    var multi = /(?:piu|diverse|varie)\s+(?:unita|appartamenti)|unita.{0,30}speculari|varie\s+metrature/;
    var multiUnit = multi.test(engine.norm(ad.descrizione)) || multi.test(engine.norm(saved.ad.descrizione));
    if (multiUnit && !declared && !proof.prove.some(function (s) { return /origine|ID/.test(s); })) return false;
    if (proof.comprovata) return true;
    return declared;
  }
  function find(ad, registry) {
    if (!ad || !registry || typeof registry !== 'object') return null;
    var seen = new Set();
    for (var k in registry) {
      if (!owns(registry, k)) continue;
      var entry = registry[k], saved = entry && entry.identita;
      var signature = null;
      if (saved && typeof saved === 'object') {
        if (!signatureCache.has(saved)) signatureCache.set(saved, JSON.stringify(saved));
        signature = signatureCache.get(saved);
      }
      if (!saved || seen.has(signature)) continue;
      seen.add(signature);
      if (match(ad, saved)) return { chiave: k, entry: entry };
    }
    return null;
  }
  return { reference: reference, fromAd: fromAd, match: match, find: find };
}));
