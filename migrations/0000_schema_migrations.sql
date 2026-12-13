-- ---------------------------------------------------------------------------
-- Registro delle migrazioni applicate (gap di sicurezza dati A).
--
-- Una riga per file di `migrations/` andato a buon fine:
--   nome          → il file, es. '0004_marks_origine.sql' (chiave)
--   applicata_il  → timestamp ISO 8601 UTC di quando scripts/d1-migrate.mjs
--                   l'ha registrata (non quando è stata scritta la migrazione)
--   checksum      → sha256 del contenuto normalizzato (CRLF→LF, trim): serve ad
--                   accorgersi se una migrazione GIÀ applicata viene modificata
--                   sul disco, caso in cui il DB e il file non dicono più la
--                   stessa cosa.
--
-- Numero 0000 (e non 0011) perché deve esistere PRIMA di ogni altra lettura
-- del registro: d1-migrate la applica sempre per prima ed è idempotente.
-- Nessuna colonna NOT NULL oltre a nome/applicata_il: il checksum delle
-- righe di backfill (DB migrati prima dell'introduzione del registro) può
-- mancare, e un NULL non deve bloccare l'avvio.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS schema_migrations (
  nome         TEXT PRIMARY KEY,
  applicata_il TEXT NOT NULL,
  checksum     TEXT
);
