-- Pin the stable GitHub organization account ID returned by the verified App installation.
-- Existing connections remain NULL until an owner completes a fresh installation callback.
ALTER TABLE provider_connections
  ADD COLUMN external_account_numeric_id TEXT
  CHECK (
    external_account_numeric_id IS NULL
    OR (
      length(external_account_numeric_id) BETWEEN 1 AND 20
      AND external_account_numeric_id NOT GLOB '*[^0-9]*'
    )
  );

CREATE INDEX IF NOT EXISTS idx_provider_connections_github_org_numeric_id
  ON provider_connections(owner_id, external_account_numeric_id)
  WHERE provider_key = 'github' AND external_account_numeric_id IS NOT NULL;
