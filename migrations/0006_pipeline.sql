-- ---------------------------------------------------------------------------
-- D39: pipeline operativa post-selezione, una riga per immobile.
-- Fasi: contattato → appuntamento → visitato → offerta → risposta → chiuso.
-- `storico` è un array JSON append-only di {fase, data, note}: ogni passaggio
-- conserva la sua nota (il campo `note` è solo quella della fase corrente).
-- L'offerta ha importo/data/esito dedicati per il confronto col tetto V3-Zone.
-- Chiave `k` = portale:id dell'annuncio vincente (il client espande le fonti
-- al salvataggio, come per i marks: una riga per chiave del cluster).
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS pipeline (
  k              TEXT PRIMARY KEY,           -- chiave stabile `portale:id`
  fase           TEXT NOT NULL,              -- fase corrente (vedi core/pipeline-db.mjs)
  data           TEXT NOT NULL DEFAULT '',   -- YYYY-MM-DD della fase corrente
  note           TEXT NOT NULL DEFAULT '',   -- nota della fase corrente
  offerta_importo INTEGER,                   -- € offerti (fase offerta)
  offerta_data   TEXT NOT NULL DEFAULT '',   -- YYYY-MM-DD dell'offerta
  offerta_esito  TEXT NOT NULL DEFAULT '',   -- '' | 'accettata' | 'rifiutata' | 'trattativa'
  storico        TEXT NOT NULL DEFAULT '[]', -- JSON [{fase,data,note}]
  url            TEXT NOT NULL DEFAULT '',
  titolo         TEXT NOT NULL DEFAULT '',
  updated_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pipeline_fase ON pipeline (fase, updated_at DESC);