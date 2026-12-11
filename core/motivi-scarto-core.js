/* Motivi di scarto — gemello browser (window.RADAR_MOTIVI) di
 * core/motivi-scarto.mjs. Il sito è vanilla senza bundler: le regole vanno
 * replicate in ENTRAMBI i file (test-motivi-scarto.mjs verifica la parità). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else if (root) root.RADAR_MOTIVI = factory();
}(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var CATEGORIE = [
    { id: 'zona', label: 'Zona sbagliata', aiuta: true, hint: 'il comune dichiarato non è la posizione reale' },
    { id: 'indirizzo', label: 'Indirizzo/zona da verificare', aiuta: true, hint: 'via o quartiere che il filtro non conosce' },
    { id: 'stato', label: 'Condizioni peggiori del dichiarato', aiuta: true, hint: 'l’annuncio sembrava ristrutturato e non lo è' },
    { id: 'piano', label: 'Piano/ascensore', aiuta: true, hint: 'piano alto senza ascensore, seminterrato' },
    { id: 'tipo', label: 'Tipologia non adatta', aiuta: true, hint: 'non è un residenziale flip: nuda proprietà, locato, asta' },
    { id: 'vincoli', label: 'Vincoli/abusi', aiuta: true, hint: 'abusi edilizi, vincolo paesaggistico, sanatorie' },
    { id: 'dati', label: 'Dati annuncio errati', aiuta: true, hint: 'superficie, camere o classe energetica sbagliate' },
    { id: 'duplicato', label: 'Duplicato/già visto', aiuta: true, hint: 'stesso immobile su un altro portale o già valutato' },
    { id: 'contatto', label: 'Agenzia/contatto da evitare', aiuta: true, hint: 'agenzia già in trattativa o poco affidabile' },
    { id: 'prezzo', label: 'Prezzo non conveniente', aiuta: false, hint: 'convenienza: non affina il filtro, resta come memoria' },
    { id: 'altro', label: 'Altro', aiuta: true, hint: 'spiega nel testo libero' },
  ];

  var MIN_TESTO_AFFINABILE = 12;
  var BY_ID = {};
  for (var i = 0; i < CATEGORIE.length; i++) BY_ID[CATEGORIE[i].id] = CATEGORIE[i];

  function categoriaValida(id) {
    var k = String(id || '');
    return Object.prototype.hasOwnProperty.call(BY_ID, k) ? k : null;
  }
  function categoriaInfo(id) { return BY_ID[String(id || '')] || null; }
  function categoriaLabel(id) { var c = categoriaInfo(id); return c ? c.label : ''; }
  function aiutaFiltro(id) { var c = categoriaInfo(id); return Boolean(c && c.aiuta); }

  function normalizzaCategorie(raw) {
    var list = Array.isArray(raw) ? raw : (raw == null || raw === '') ? [] : String(raw).split(/[,;\s]+/);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var id = categoriaValida(list[i]);
      if (id && out.indexOf(id) < 0) out.push(id);
    }
    return out;
  }

  function motivoAffinabile(v) {
    var cats = normalizzaCategorie(v && v.categorie).filter(aiutaFiltro);
    var t = String((v && v.testo) || '').trim();
    return cats.length > 0 && t.length >= MIN_TESTO_AFFINABILE;
  }

  function contaPerAffinamento(voci) {
    var out = {};
    for (var i = 0; i < CATEGORIE.length; i++) {
      out[CATEGORIE[i].id] = { label: CATEGORIE[i].label, aiuta: CATEGORIE[i].aiuta, totale: 0, affinabili: 0 };
    }
    var list = voci || [];
    for (var j = 0; j < list.length; j++) {
      var cats = normalizzaCategorie(list[j] && list[j].categorie);
      var ok = motivoAffinabile({ categorie: cats, testo: list[j] && list[j].testo });
      for (var k = 0; k < cats.length; k++) {
        out[cats[k]].totale += 1;
            // La convenienza non affina mai, nemmeno insieme a una categoria utile.
            if (ok && out[cats[k]].aiuta) out[cats[k]].affinabili += 1;
      }
    }
    return out;
  }

  function classificaAffinamento(voci) {
    var conta = contaPerAffinamento(voci);
    return Object.keys(conta).map(function (id) {
      var v = conta[id];
      return { id: id, label: v.label, aiuta: v.aiuta, totale: v.totale, affinabili: v.affinabili };
    }).sort(function (a, b) {
      return (b.affinabili - a.affinabili) || (b.totale - a.totale) || a.label.localeCompare(b.label, 'it');
    });
  }

  var PAROLE = {
    zona: /zona|quartiere|comune|fuori (?:radar|zona)|vicenza|fuori bologna|periferia|paese|frazione/i,
    indirizzo: /\bvia\b|viale|piazza|indirizzo|mappa|posizione reale|street ?view/i,
    stato: /ristruttur|da rifare|bagno|impiant|tetto|facciata|umidit|salute|condizioni|demolir|nuovo/i,
    piano: /piano|ascensore|seminterrat|interrato|soffitta|attico|scala/i,
    tipo: /nuda propriet|locat|affitt|asta|magazzino|ufficio|garage|box|terreno|cielo|multipropriet/i,
    vincoli: /vincolo|paesaggist|abuso|sanatoria|condono|agibilit|certificat|urbanist/i,
    dati: /metri|mq|superficie|camere|locale|classe energ|ape|dati|scheda|foto/i,
    duplicato: /gi[àa] vist|duplicat|stesso immobile|ripetut/i,
    contatto: /agenzia|contatto|telefon|non risponde|trattativ|esclusiv/i,
    prezzo: /prezzo|troppo caro|caro|costa|budget|convenien|rendiment|roi/i,
  };

  function categorieDaTesto(testo) {
    var t = String(testo || '');
    var out = [];
    for (var id in PAROLE) if (PAROLE[id].test(t)) out.push(id);
    return out;
  }

  return {
    CATEGORIE: CATEGORIE,
    MIN_TESTO_AFFINABILE: MIN_TESTO_AFFINABILE,
    categoriaValida: categoriaValida,
    categoriaInfo: categoriaInfo,
    categoriaLabel: categoriaLabel,
    aiutaFiltro: aiutaFiltro,
    normalizzaCategorie: normalizzaCategorie,
    motivoAffinabile: motivoAffinabile,
    contaPerAffinamento: contaPerAffinamento,
    classificaAffinamento: classificaAffinamento,
    categorieDaTesto: categorieDaTesto,
  };
}));