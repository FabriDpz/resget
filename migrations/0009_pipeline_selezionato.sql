-- ---------------------------------------------------------------------------
-- D42: «Selezionato» prima di «Contattato».
-- L'accetta del supporter non significa che l'annuncio sia stato contattato:
-- il supporter approva, l'utente chiama l'agenzia che gestisce l'annuncio e
-- solo dopo la fase diventa 'contattato'. Correzione dei dati già scritti da
-- D40/D41 (origine 'agente', fase 'contattato', nota «Approvato dall'agente X»).
-- Idempotente: dopo il primo passaggio nessuna riga agente resta in
-- 'contattato' (syncAgentPipeline scrive 'selezionato') e i replace non hanno
-- più nulla da sostituire. La validazione delle fasi resta in
-- core/pipeline-db.mjs: nessun CHECK lato SQL.
-- ---------------------------------------------------------------------------

UPDATE pipeline
   SET fase = 'selezionato',
       note = replace(
                replace(note, 'Approvato dall''agente', 'Selezionato dal supporter'),
                'Contattare per fissare la visita.',
                'Contattare l''agenzia che gestisce l''annuncio per fissare la visita.'),
       storico = replace(
                replace(storico, 'Approvato dall''agente', 'Selezionato dal supporter'),
                'Contattare per fissare la visita.',
                'Contattare l''agenzia che gestisce l''annuncio per fissare la visita.')
 WHERE origine = 'agente'
   AND fase = 'contattato';
