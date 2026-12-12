-- ---------------------------------------------------------------------------
-- D38: prezzo al momento dello scarto + kind 'accettato'.
-- `prezzo` serve alla riapertura automatica: uno scarto con categoria 'prezzo'
-- rientra in gioco se il prezzo osservato scende ≥ soglia (default 10%).
-- Il kind 'accettato' è il ponte simmetrico a D37: esito 'accetta' dell'agente
-- → marks origine='agente' (non nasconde, evidenzia nel sito).
-- Nessun vincolo SQL sui kind: la validazione resta in core/marks-db.mjs.
-- ALTER non idempotente: scripts/d1-migrate.mjs riconosce "duplicate column".
-- ---------------------------------------------------------------------------

ALTER TABLE marks ADD COLUMN prezzo INTEGER;