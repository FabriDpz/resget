-- ---------------------------------------------------------------------------
-- CRM di valutazione annunci (D1) — categorie di scarto.
--
-- Una risposta dell'agente porta, oltre alla nota libera, le categorie di
-- motivo (`note_tags`): array JSON di id di core/motivi-scarto.mjs
-- (es. '["zona","piano"]'). Le accettazioni non hanno categorie.
-- Gli id sono validati all'ingresso (normalizzaCategorie): un id sconosciuto
-- non entra mai nel database.
--
-- ATTENZIONE: si applica UNA VOLTA SOLA. SQLite non ha
-- "ADD COLUMN IF NOT EXISTS": rieseguirla fallisce con
-- "duplicate column name: note_tags". Su un database già migrato non
-- rilanciarla; per un ambiente nuovo eseguire 0001 e poi 0002 in ordine.
-- ---------------------------------------------------------------------------

ALTER TABLE answers ADD COLUMN note_tags TEXT NOT NULL DEFAULT '[]';