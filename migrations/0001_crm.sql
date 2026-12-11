-- ---------------------------------------------------------------------------
-- CRM di valutazione annunci (D1). Una "request" = un invio a un agente con
-- N immobili congelati al momento dell'invio; un "invite" monouso 24h; una
-- "agent_session" per il browser che ha riscattato l'invito.
-- Solo impronte (SHA-256) di token e sessioni: il valore in chiaro esiste
-- unicamente nella risposta HTTP che lo consegna all'amministratore.
-- Tempi in epoch millisecondi (INTEGER), confronti fatti dal server.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS requests (
  id                TEXT PRIMARY KEY,
  title             TEXT NOT NULL DEFAULT '',
  recipient         TEXT NOT NULL DEFAULT '',
  created_at        INTEGER NOT NULL,
  expires_at        INTEGER NOT NULL,          -- scadenza dell'invito corrente
  closed_at         INTEGER,                   -- conclusa dall'agente = modifiche bloccate
    revoked_at        INTEGER,                   -- revoca admin dell'accesso (le risposte restano)
  client_request_id TEXT NOT NULL UNIQUE,      -- idempotenza del pulsante "Crea link"
  item_count        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS request_items (
  id           TEXT PRIMARY KEY,
  request_id   TEXT NOT NULL,
  pos          INTEGER NOT NULL,
  ad_id        TEXT NOT NULL,
  portal       TEXT NOT NULL DEFAULT '',
  title        TEXT NOT NULL DEFAULT '',
  zone         TEXT NOT NULL DEFAULT '',
  price        INTEGER,
  sqm          REAL,
  rooms        REAL,
  url          TEXT NOT NULL DEFAULT '',       -- fonte primaria (link originale)
  sources_json TEXT NOT NULL DEFAULT '[]',     -- tutte le fonti al momento dell'invio
  UNIQUE (request_id, pos)
);

CREATE TABLE IF NOT EXISTS answers (
  request_item_id TEXT PRIMARY KEY,
  request_id      TEXT NOT NULL,
  esito           TEXT,                        -- 'accetta' | 'scarta' | NULL
  note            TEXT NOT NULL DEFAULT '',
  rev             INTEGER NOT NULL DEFAULT 0,  -- timestamp dell'ultima modifica lato agente
  updated_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS invites (
  token_hash  TEXT PRIMARY KEY,                -- sha256 hex del token, mai il token
  request_id  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  redeemed_at INTEGER,
  revoked_at  INTEGER
);

CREATE TABLE IF NOT EXISTS agent_sessions (
  session_hash TEXT PRIMARY KEY,               -- sha256 hex del token di sessione
  request_id   TEXT NOT NULL,
  invite_hash  TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  revoked_at   INTEGER
);

CREATE INDEX IF NOT EXISTS idx_items_request    ON request_items (request_id, pos);
CREATE INDEX IF NOT EXISTS idx_answers_request  ON answers (request_id);
CREATE INDEX IF NOT EXISTS idx_invites_request  ON invites (request_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_request ON agent_sessions (request_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_requests_created ON requests (created_at DESC);