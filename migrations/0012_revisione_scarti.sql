-- ---------------------------------------------------------------------------
-- Coda di revisione degli scarti automatici: ogni run campiona N annunci
-- scartati da filtri/regole imparate e li mette «da verificare». Uno scarto
-- automatico era finora definitivo e invisibile: se una regola imparata (D41)
-- sbaglia, nessuno se ne accorge e l'annuncio è perso per sempre. La coda rende
-- lo scarto falsificabile e produce un segnale tipizzato che (a) può far
-- rientrare l'annuncio nel funnel e (b) alimenta D41 (quarantena/revoca della
-- regola che ha sbagliato).
--
-- `chiave` è quella di core/scarti.mjs (`portale:id`): è la PK, quindi un
-- annuncio entra in coda UNA volta sola anche se viene ricampionato dai run
-- successivi (il campionamento esclude le chiavi già presenti).
-- `regola`/`categoria` tengono la provenienza dello scarto (id regola imparata
-- `rl-xxxxxxxx` e/o id categoria di core/motivi-scarto.mjs) per risalire alla
-- causa senza rileggere il report del run.
-- `stato`/`esito` NON hanno CHECK SQL: il progetto non li usa altrove (0003,
-- 0006, 0007) e la validazione è chiusa nel codice (STATI_REVISIONE ed
-- ESITI_REVISIONE in core/scarti-revisione.mjs), così un esito nuovo non
-- richiede una migrazione e un valore assurdo non arriva mai a D1.
-- `chi` segue 0011_operatore.sql: nullable senza DEFAULT, derivato dal cookie
-- firmato lato server, esposto come 'sconosciuto' quando NULL.
--
-- Da applicare PRIMA di pubblicare le Functions aggiornate (GET ?view=revisione
-- e POST op:'revisione' leggono/scrivono questa tabella).
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS revisione_scarti (
  chiave      TEXT PRIMARY KEY,             -- `portale:id` dell'annuncio
  portale     TEXT NOT NULL DEFAULT '',
  id          TEXT NOT NULL DEFAULT '',     -- id dell'annuncio sul portale
  url         TEXT NOT NULL DEFAULT '',
  titolo      TEXT NOT NULL DEFAULT '',
  prezzo      INTEGER,                      -- prezzo congelato allo scarto
  motivo      TEXT NOT NULL DEFAULT '',     -- motivo dello scarto automatico
  regola      TEXT NOT NULL DEFAULT '',     -- id regola imparata D41 ('' = nessuna)
  categoria   TEXT NOT NULL DEFAULT '',     -- categoria/id motivo (motivi-scarto)
  data_scarto TEXT NOT NULL DEFAULT '',     -- YYYY-MM-DD dello scarto
  stamp       TEXT NOT NULL DEFAULT '',     -- run/stamp che ha campionato la riga
  stato       TEXT NOT NULL DEFAULT 'da_verificare', -- da_verificare | verificata
  esito       TEXT NOT NULL DEFAULT '',     -- esito tipizzato ('' finché da_verificare)
  nota        TEXT NOT NULL DEFAULT '',     -- nota libera dell'operatore
  chi         TEXT,                         -- operatore (0011) — NULL = precedente
  created_at  INTEGER NOT NULL,             -- epoch ms di ingresso in coda
  updated_at  INTEGER NOT NULL              -- epoch ms dell'ultima scrittura
);

-- Coda di lavoro: le righe da verificare in ordine di ingresso (più vecchie
-- prima, così nessuna resta sepolta) e, a parità di stato, per aggiornamento.
CREATE INDEX IF NOT EXISTS idx_revisione_scarti_stato ON revisione_scarti (stato, created_at);
-- Vista per regola: quante revisioni ha accumulato una regola imparata e con
-- quali esiti (serve a D41 per decidere la quarantena).
CREATE INDEX IF NOT EXISTS idx_revisione_scarti_regola ON revisione_scarti (regola, stato);
