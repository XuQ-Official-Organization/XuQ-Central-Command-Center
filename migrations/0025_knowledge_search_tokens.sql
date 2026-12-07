PRAGMA foreign_keys = ON;

-- Derived, portable relational index. Source documents remain authoritative.
CREATE TABLE IF NOT EXISTS knowledge_search_tokens (
  owner_id TEXT NOT NULL,
  document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  token TEXT NOT NULL CHECK(length(token) BETWEEN 1 AND 256),
  title_hits INTEGER NOT NULL DEFAULT 0 CHECK(title_hits BETWEEN 0 AND 1000),
  description_hits INTEGER NOT NULL DEFAULT 0 CHECK(description_hits BETWEEN 0 AND 1000),
  content_hits INTEGER NOT NULL DEFAULT 0 CHECK(content_hits BETWEEN 0 AND 1000),
  tag_hits INTEGER NOT NULL DEFAULT 0 CHECK(tag_hits BETWEEN 0 AND 1000),
  PRIMARY KEY(owner_id, document_id, token)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_search_owner_token
  ON knowledge_search_tokens(owner_id, token, document_id);

CREATE INDEX IF NOT EXISTS idx_knowledge_search_owner_document
  ON knowledge_search_tokens(owner_id, document_id);

CREATE TRIGGER IF NOT EXISTS knowledge_search_tokens_owner_insert
BEFORE INSERT ON knowledge_search_tokens
WHEN NOT EXISTS (
  SELECT 1 FROM knowledge_documents d
  WHERE d.id = NEW.document_id AND d.owner_id = NEW.owner_id
)
BEGIN
  SELECT RAISE(ABORT, 'knowledge search token owner mismatch');
END;

CREATE TRIGGER IF NOT EXISTS knowledge_search_tokens_owner_immutable
BEFORE UPDATE OF owner_id, document_id ON knowledge_search_tokens
WHEN NEW.owner_id <> OLD.owner_id OR NEW.document_id <> OLD.document_id
BEGIN
  SELECT RAISE(ABORT, 'knowledge search token ownership is immutable');
END;
