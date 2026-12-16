-- ---------------------------------------------------------------------------
-- D63: orario dell'appuntamento (fase 'appuntamento').
-- `ora` = 'HH:MM' (24h) oppure '' quando l'appuntamento è senza orario.
-- Va applicata PRIMA del deploy delle Functions che leggono/scrivono la
-- colonna (saveFase la include nell'INSERT/ON CONFLICT).
-- ALTER non idempotente: scripts/d1-migrate.mjs riconosce "duplicate column".
-- ---------------------------------------------------------------------------

ALTER TABLE pipeline ADD COLUMN ora TEXT NOT NULL DEFAULT '';
