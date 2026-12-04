import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../migrations/0007_github_installation_state.sql", import.meta.url), "utf8");

test("GitHub installation state is owner-bound, hashed, expiring, and single-use", () => {
  assert.match(sql, /CREATE TABLE IF NOT EXISTS github_installation_states/);
  assert.match(sql, /state_hash TEXT PRIMARY KEY CHECK\(length\(state_hash\) = 64\)/);
  assert.match(sql, /owner_id TEXT NOT NULL/);
  assert.match(sql, /expires_at TEXT NOT NULL/);
  assert.match(sql, /consumed_at TEXT/);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_github_installation_states_expiry/);
  assert.match(sql, /github_installation_states_immutable/);
  assert.match(sql, /github_installation_states_no_delete/);
});
