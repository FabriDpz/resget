-- ---------------------------------------------------------------------------
-- D38: registri macchina del radar su D1 (sostituiscono i JSON di stato locali).
--
-- `registry`: KV per store (vision, decision, dedup_ai, ai_cache, residui,
--   lead_verifiche, affitti_vision, prezzi_storico, run_reports, settings…).
--   Una riga per chiave: scritture differite a batch, ogni statement << 1 MB.
-- `blobs`: valori interi troppo grandi per una riga sola (ledger ~4 MB):
--   chunk da ~512 KB con seq, riassemblati in ordine alla lettura.
-- `sync_jobs`: stato del job «Aggiorna dev da prod» (Admin), letto in polling
--   dalla UI. Vive sul DB di destinazione (dev).
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS registry (
  store      TEXT NOT NULL,
  k          TEXT NOT NULL,
  v          TEXT NOT NULL,                  -- JSON del valore
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (store, k)
);

CREATE TABLE IF NOT EXISTS blobs (
  store      TEXT NOT NULL,
  seq        INTEGER NOT NULL,
  v          TEXT NOT NULL,                  -- pezzo di testo (JSON.stringify)
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (store, seq)
);

CREATE TABLE IF NOT EXISTS sync_jobs (
  id         TEXT PRIMARY KEY,
  stato      TEXT NOT NULL,                  -- 'running' | 'done' | 'error'
  tabella    TEXT NOT NULL DEFAULT '',       -- tabella in copia ora
  fatte      INTEGER NOT NULL DEFAULT 0,     -- tabelle completate
  totali     INTEGER NOT NULL DEFAULT 0,
  righe      INTEGER NOT NULL DEFAULT 0,
  errore     TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);