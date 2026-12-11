/* Scala del carattere del radar (accessibilita' da smartphone).

   Il sito e' pensato per essere letto in mobilita': 14px di base vanno bene su
   desktop ma su uno schermo da 390px, con la pagina non zoomabile oltre il
   `initial-scale=1` (o con lo zoom bloccato dal browser/OS), le tabelle diventano
   illeggibili. Qui si espone una scala PERCENTUALE persistita che il CSS applica
   tramite la custom property `--fs`:

       body { font: calc(14px * var(--fs))/1.45 ... }
       ...  font-size: calc(12.5px * var(--fs))

   Scelta di design: si scala il TESTO, non il layout. `--fs` moltiplica solo le
   `font-size`, quindi celle, colonne e pannelli si adattano da soli (il testo
   cresce, i bordi no) e la pagina resta larga 100vw — niente scroll orizzontale
   nuovo, che lo zoom del browser invece introduce sempre.

   Limiti espliciti: 100%-150%, passi del 10%. Oltre 150% le tabelle a 14
   colonne diventano ingestibili anche perche' non c'e' reflow delle colonne.

   Il modulo e' caricato PRIMA del CSS (come theme.js) per applicare la scala
   senza flash: il valore vive in localStorage (radar-fs), default 100%. */
(function () {
  'use strict';
  var KEY = 'radar-fs';
  var MIN = 100, MAX = 150, STEP = 10;
  var LEVELS = [100, 110, 120, 130, 140, 150];

  // Un valore fuori scala (storage manomesso) torna al default, non rompe il CSS.
  function normalizza(v) {
    var n = Math.round(Number(v) / STEP) * STEP;
    if (!isFinite(n) || n < MIN) return MIN;
    if (n > MAX) return MAX;
    return n;
  }
  function valido(v) {
    var n = normalizza(v);
    return n >= MIN && n <= MAX ? n : MIN;
  }

  var saved = MIN;
  try { saved = valido(localStorage.getItem(KEY)); } catch (e) { /* storage assente */ }

  function applica(v) {
    var n = valido(v);
    // --fs in forma decimale: 1, 1.1, ... Il CSS la moltiplica per i px.
    document.documentElement.style.setProperty('--fs', String(n / 100));
    document.documentElement.setAttribute('data-fs', String(n));
    try { localStorage.setItem(KEY, String(n)); } catch (e) { /* storage assente */ }
    return n;
  }

  applica(saved);

  window.RADAR_FONT = {
    LEVELS: LEVELS.slice(),
    MIN: MIN,
    MAX: MAX,
    STEP: STEP,
    // Valore corrente (numero intero percentuale).
    current: function () { return normalizza(document.documentElement.getAttribute('data-fs')); },
    apply: applica,
    // Etichetta leggibile per il selettore: "100% (normale)", "120% (grande)".
    label: function (v) {
      var n = normalizza(v);
      if (n === 100) return '100% (normale)';
      if (n >= 140) return n + '% (molto grande)';
      return n + '% (grande)';
    },
    // HTML delle <option>, cosi' app.js non duplica le etichette.
    options: function (sel) {
      var cur = normalizza(sel == null ? document.documentElement.getAttribute('data-fs') : sel);
      return LEVELS.map(function (n) {
        return '<option value="' + n + '"' + (n === cur ? ' selected' : '') + '>' + this.label(n) + '</option>';
      }, this).join('');
    },
  };
})();