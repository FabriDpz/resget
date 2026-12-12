-- ---------------------------------------------------------------------------
-- Origine dello scarto (D37, 12/12/2026): 'manuale' (🗑 dal sito) oppure
-- 'agente' (esito "scarta" di una valutazione, importato automaticamente con
-- la nota dell'agente come motivo). Il backfill delle risposte già salvate è
-- fatto da scripts/import-agent-scarti.mjs, non da questa migrazione.
-- Si applica a ENTRAMBI gli ambienti: npm run crm:migrate:marks:origine[:dev]
-- ---------------------------------------------------------------------------

ALTER TABLE marks ADD COLUMN origine TEXT NOT NULL DEFAULT 'manuale';
