-- ---------------------------------------------------------------------------
-- D64: registro di audit dei profili di selezione.
--
-- Ogni mutazione (save / create / delete / restore-defaults) scrive UNA riga
-- con l'operatore ricavato dal cookie firmato (mai dal client) e la data.
-- `before_json` / `after_json` sono la fotografia del profilo prima e dopo
-- (NULL per le azioni che non hanno un "prima", es. create).
-- Solo INSERT: il registro non si modifica né si cancella dall'API.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS profile_audit (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id  TEXT NOT NULL,
  action      TEXT NOT NULL,   -- 'save' | 'create' | 'delete' | 'restore-defaults' | 'restore'
  actor       TEXT NOT NULL,   -- operatore (dal cookie firmato)
  at          INTEGER NOT NULL, -- epoch ms
  before_json TEXT,
  after_json  TEXT
);

CREATE INDEX IF NOT EXISTS idx_profile_audit_profile ON profile_audit (profile_id, at DESC);
