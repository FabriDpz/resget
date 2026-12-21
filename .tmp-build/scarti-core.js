/* Scarti manuali — nucleo condiviso browser (window.RADAR_SCARTI).
 * STESSA logica di core/scarti.mjs (testata con node test-scarti.mjs):
 * il sito è vanilla senza bundler, quindi il browser usa questo gemello UMD.
 * Ogni modifica alle regole va replicata in ENTRAMBI i file. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else if (root) root.RADAR_SCARTI = factory();
}(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  function identityApi() { return typeof globalThis !== 'undefined' ? globalThis.RADAR_SCARTI_IDENTITA : null; }
  function referenzaScarto(ad) { return identityApi() ? identityApi().fromAd(ad) : null; }
  function normalizzaIdentitaScarto(value) { return identityApi() ? identityApi().reference(value) : null; }
  function voceIdentitaScarto(ad, registro) { return identityApi() ? identityApi().find(ad, registro) : null; }
  function chiaviRipristino(ad, registro) {
    var keys = chiaviAd(ad), hit = voceMarcato(ad, registro);
    if (hit) keys = keys.concat(hit.chiave, hit.entry.identita && hit.entry.identita.keys || []);
    var url = urlConfrontabile(hit && hit.entry.url || ad && ad.url);
    Object.keys(registro || {}).forEach(function (k) {
      var entry = registro[k];
      if ((url && urlConfrontabile(entry.url) === url) || entry.identita && identityApi() && identityApi().match(ad, entry.identita)) keys.push(k);
    });
    return keys.filter(function (k, i, all) { return all.indexOf(k) === i; });
  }

  function scartoKey(x) {
    var p = String((x && x.portale) || '').trim();
    var id = String((x && x.id) != null ? x.id : '').trim();
    return p && id ? p + ':' + id : '';
  }

  function normUrl(u) {
    return String(u || '').split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase();
  }

  // D36 — URL adatta al match: esclude i redirect di tracciamento generici
  // (path a 1 segmento senza ID numerico, es. /clicktag, /click). STESSA
  // logica di core/scarti.mjs (vedi commento lì).
  function urlConfrontabile(u) {
    var n = normUrl(u);
    if (!n) return '';
    var m = /^https?:\/\/[^/]+(\/.*)?$/.exec(n);
    if (!m) return '';
    var seg = (m[1] || '').split('/').filter(Boolean);
    if (seg.length >= 2) return n;
    return /\d{6,}/.test(seg[0] || '') ? n : '';
  }

  function chiaviAd(a) {
    var out = [];
    var k = scartoKey(a);
    if (k) out.push(k);
    var fonti = (a && a.fonti) || [];
    for (var i = 0; i < fonti.length; i++) {
      var fk = scartoKey(fonti[i]);
      if (fk && out.indexOf(fk) < 0) out.push(fk);
    }
    return out;
  }

  // Indici per registro (ridisegnati quando Object.keys cambia: aggiunte e
  // rimozioni di chiavi lo invalidano, gli aggiornamenti in place no).
  var indiceCache = new WeakMap();
  function indiceRegistro(registro) {
    var chiaviReg = Object.keys(registro);
    var idx = indiceCache.get(registro);
    if (idx && idx.n === chiaviReg.length && idx.impronta === chiaviReg.join('\u0001')) return idx;
    var urls = Object.create(null), voci = [];
    var identita = identityApi();
    for (var i = 0; i < chiaviReg.length; i++) {
      var k = chiaviReg[i], e = registro[k];
      if (!e) continue;
      var u = urlConfrontabile(e.url);
      if (u && urls[u] === undefined) urls[u] = k;
      if (identita && e.identita) voci.push({ chiave: k, saved: e.identita });
    }
    idx = { n: chiaviReg.length, impronta: chiaviReg.join('\u0001'), urls: urls, voci: voci };
    indiceCache.set(registro, idx);
    return idx;
  }
  function urlAnnuncio(a) {
    return [a.url, a.urlOrigine].concat(((a.fonti || []).map(function (f) { return f.url; })))
      .map(urlConfrontabile).filter(Boolean);
  }
  function isScartato(a, scarti) {
    if (!a || !scarti || typeof scarti !== 'object') return false;
    var chiavi = chiaviAd(a);
    for (var i = 0; i < chiavi.length; i++) if (scarti[chiavi[i]]) return true;
    var idx = indiceRegistro(scarti);
    var urls = urlAnnuncio(a);
    for (var j = 0; j < urls.length; j++) if (idx.urls[urls[j]] !== undefined) return true;
    var identita = identityApi();
    if (!identita) return false;
    for (var v = 0; v < idx.voci.length; v++) {
      var voce = idx.voci[v];
      var entry = scarti[voce.chiave];
      var saved = entry && entry.identita;
      if (saved === voce.saved) {
        if (identita.match(a, saved)) return true;
      } else if (saved && identita.match(a, saved)) return true;
    }
    return false;
  }

  // Nome neutro della stessa regola: usato dai registri che condividono le
  // chiavi degli scarti senza condividerne il significato (★ preferiti, 🏠 visitati).
  function isMarcato(a, registro) {
    return isScartato(a, registro);
  }

  // D36 — stessa ricerca di isScartato ma restituisce {chiave, entry}: vedi
  // core/scarti.mjs (voceMarcato).
  function voceMarcato(a, registro) {
    if (!a || !registro || typeof registro !== 'object') return null;
    var chiavi = chiaviAd(a);
    for (var i = 0; i < chiavi.length; i++) if (registro[chiavi[i]]) return { chiave: chiavi[i], entry: registro[chiavi[i]] };
    var idx = indiceRegistro(registro);
    var urls = urlAnnuncio(a);
    for (var j = 0; j < urls.length; j++) {
      var cand = idx.urls[urls[j]];
      if (cand === undefined) continue;
      if (registro[cand]) return { chiave: cand, entry: registro[cand] };
      idx = indiceRegistro(registro);
      cand = idx.urls[urls[j]];
      if (cand !== undefined && registro[cand]) return { chiave: cand, entry: registro[cand] };
    }
    return voceIdentitaScarto(a, registro);
  }

  function normalizeScarti(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(function (k) {
      var v = raw[k];
      if (!/^[a-z0-9._-]+:.+$/i.test(k) || !v || typeof v !== 'object') return;
      // D38: prezzo al momento dello scarto (riapertura al ribasso ≥ soglia).
      var p = Number(v.prezzo);
      out[k] = {
        motivo: String(v.motivo || '').slice(0, 200),
        data: String(v.data || '').slice(0, 10),
        url: String(v.url || '').slice(0, 500),
        titolo: String(v.titolo || '').slice(0, 200),
        origine: v.origine === 'agente' ? 'agente' : 'manuale',
      };
      if (isFinite(p) && p > 0) out[k].prezzo = Math.round(p);
      var identita = normalizzaIdentitaScarto(v.identita);
      if (identita) out[k].identita = identita;
    });
    return out;
  }

  return { scartoKey: scartoKey, normUrl: normUrl, urlConfrontabile: urlConfrontabile, chiaviAd: chiaviAd, isScartato: isScartato, isMarcato: isMarcato, voceMarcato: voceMarcato, normalizeScarti: normalizeScarti, referenzaScarto: referenzaScarto, normalizzaIdentitaScarto: normalizzaIdentitaScarto, voceIdentitaScarto: voceIdentitaScarto, chiaviRipristino: chiaviRipristino };
}));
