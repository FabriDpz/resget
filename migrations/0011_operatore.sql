-- ---------------------------------------------------------------------------
-- Identità operatore: chi ha scritto la marcatura / il passaggio di pipeline.
-- Finora il sito aveva una sola password condivisa e nessuna identità: una
-- voce nei registri non diceva se l'aveva messa il proprietario, un
-- collaboratore o un ospite. `chi` contiene l'etichetta di ruolo scelta al
-- login (proprietario | collaboratore | ospite), derivata dal cookie firmato
-- lato server — mai inviata dal client — e normalizzata a ≤32 caratteri.
-- Colonna nullable senza DEFAULT: le righe precedenti restano NULL e il
-- lettore le espone come 'sconosciuto' (core/marks-db.mjs, core/pipeline-db.mjs).
-- Da applicare PRIMA di pubblicare le Functions aggiornate: gli INSERT di
-- saveMark/saveFase elencano `chi` tra le colonne.
-- ALTER non idempotenti: scripts/d1-migrate.mjs riconosce "duplicate column".
-- ---------------------------------------------------------------------------

ALTER TABLE marks ADD COLUMN chi TEXT;
ALTER TABLE pipeline ADD COLUMN chi TEXT;
