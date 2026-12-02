-- FAQ entries the bot answers from. The full list is sent in every prompt, so it is kept small (see MAX_FAQS).
CREATE TABLE faqs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  question   TEXT NOT NULL,
  answer     TEXT NOT NULL,
  tags       TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

-- One row per visitor. external_id is a SHA-256 hash of the web session id or of the WhatsApp number.
-- reply_to holds the raw WhatsApp number (WhatsApp channel only): Cloud API needs it to send replies.
CREATE TABLE conversations (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  channel            TEXT NOT NULL CHECK (channel IN ('web', 'whatsapp')),
  external_id        TEXT NOT NULL,
  reply_to           TEXT,
  status             TEXT NOT NULL DEFAULT 'bot' CHECK (status IN ('bot', 'human')),
  handoff_reason     TEXT,
  user_message_count INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  UNIQUE (channel, external_id)
);
CREATE INDEX idx_conversations_status_updated ON conversations (status, updated_at DESC);

CREATE TABLE messages (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  role            TEXT NOT NULL CHECK (role IN ('user', 'bot', 'agent')),
  text            TEXT NOT NULL,
  faq_ids_json    TEXT NOT NULL DEFAULT '[]',
  handoff_reason  TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX idx_messages_conversation ON messages (conversation_id, id);

-- WhatsApp message ids already handled (webhook retries are delivered more than once).
CREATE TABLE processed_events (
  id         TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);
