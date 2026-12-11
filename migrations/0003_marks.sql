-- ---------------------------------------------------------------------------
-- Registri delle azioni del proprietario (D33): scarti, preferiti, visitati.
-- Prima vivevano nel localStorage del singolo browser: ora sono su D1, così
-- un'azione fatta dal PC vale anche dal telefono e sopravvive a ogni scan.
-- Il localStorage resta solo per preferenze di UI (nav, tema, larghezza chat)
-- e come cache offline dei registri (chiavi con prefisso radar-cache-*).
--
-- Le chiavi sono quelle di core/scarti.mjs: `portale:id` dell'annuncio e di
-- TUTTE le sue fonti dedup (una riga per chiave, come nel vecchio registro),
-- più il match su URL normalizzato salvato in `url`. `k` è già nella forma
-- `portale:id`, quindi il prefisso del kind evita collisioni tra registri.
--
-- ATTENZIONE: si applica UNA VOLTA SOLA (CREATE TABLE IF NOT EXISTS è sicura,
-- ma gli indici seguono la tabella). Ordine: 0001, 0002, 0003.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS marks (
  kind       TEXT NOT NULL,                  -- 'scarto' | 'preferito' | 'visitato'
  k          TEXT NOT NULL,                  -- chiave stabile `portale:id`
  motivo     TEXT NOT NULL DEFAULT '',
  categorie  TEXT NOT NULL DEFAULT '[]',     -- JSON array di id (motivi-scarto)
  data       TEXT NOT NULL DEFAULT '',       -- YYYY-MM-DD dell'azione
  url        TEXT NOT NULL DEFAULT '',       -- URL normalizzato per il match cross-id
  titolo     TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,               -- epoch ms dell'ultima scrittura
  PRIMARY KEY (kind, k)
);

CREATE INDEX IF NOT EXISTS idx_marks_kind ON marks (kind, updated_at DESC);
