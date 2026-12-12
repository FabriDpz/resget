-- ---------------------------------------------------------------------------
-- D40: origine della riga pipeline + esito tipizzato della visita.
-- `origine`: 'manuale' (salvata dal sito) | 'agente' (aperta automaticamente
--   dall'esito 'accetta' della valutazione: fase 'contattato'). Solo le righe
--   agente ancora in 'contattato' si rimuovono al cambio esito dell'agente:
--   una trattativa lavorata dall'utente non si tocca mai.
-- `visita_esito`: '' | 'interessato' | 'da_rivedere' | 'scartare' — esito della
--   scheda visita (fase 'visitato'), per il passo successivo senza rileggere
--   le note libere.
-- ALTER non idempotenti: scripts/d1-migrate.mjs riconosce "duplicate column".
-- ---------------------------------------------------------------------------

ALTER TABLE pipeline ADD COLUMN origine TEXT NOT NULL DEFAULT 'manuale';
ALTER TABLE pipeline ADD COLUMN visita_esito TEXT NOT NULL DEFAULT '';