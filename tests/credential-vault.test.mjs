import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("credential vault schema stores ciphertext only and enforces owner linkage", async () => {
  const sql = await readFile(new URL("../migrations/0005_provider_credential_vault.sql", import.meta.url), "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS provider_credentials/);
  assert.match(sql, /ciphertext_b64 TEXT NOT NULL/);
  assert.match(sql, /iv_b64 TEXT NOT NULL/);
  assert.match(sql, /algorithm = 'AES-256-GCM'/);
  assert.match(sql, /provider_credentials_owner_insert/);
  assert.match(sql, /provider_credentials_owner_update/);
  assert.match(sql, /provider_connection_credential_ref_update/);
  assert.match(sql, /provider_credentials_clear_connection_ref/);
  assert.doesNotMatch(sql, /access_token TEXT|refresh_token TEXT|api_key TEXT|plaintext TEXT/i);
});

test("credential vault uses AES-256-GCM, random IVs, and owner-bound authenticated data", async () => {
  const vault = await readFile(new URL("../src/integrations/credential-vault.ts", import.meta.url), "utf8");
  assert.match(vault, /name: "AES-GCM"/);
  assert.match(vault, /crypto\.getRandomValues\(new Uint8Array\(12\)\)/);
  assert.match(vault, /additionalData: associatedData\(ownerId, connectionId\)/);
  assert.match(vault, /"xuq-central-command-center"[\s\S]*"provider-credential"[\s\S]*ownerId[\s\S]*connectionId/);
  assert.match(vault, /tagLength: 128/);
  assert.match(vault, /MAX_CREDENTIAL_BYTES = 16_384/);
  assert.doesNotMatch(vault, /console\.(log|info|warn|error)/);
});

test("credential vault reads and writes are owner-scoped and never return credential payloads from API routes", async () => {
  const vault = await readFile(new URL("../src/integrations/credential-vault.ts", import.meta.url), "utf8");
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  assert.match(vault, /WHERE id = \? AND owner_id = \?/);
  assert.match(vault, /WHERE owner_id = \? AND connection_id = \?/);
  assert.match(vault, /provider\.credential\.store/);
  assert.match(vault, /provider\.credential\.delete/);
  assert.doesNotMatch(api, /credential-vault/);
  assert.doesNotMatch(api, /credentialPayload|ciphertext_b64|PROVIDER_CREDENTIAL_ENCRYPTION_KEY/);
});

test("credential vault encryption key is a server-only optional Worker binding", async () => {
  const types = await readFile(new URL("../src/types.ts", import.meta.url), "utf8");
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(types, /PROVIDER_CREDENTIAL_ENCRYPTION_KEY\?: string/);
  assert.doesNotMatch(html + app, /PROVIDER_CREDENTIAL_ENCRYPTION_KEY/);
});
