import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/integrations/credential-vault.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
}).outputText;
const vault = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));

const makeEnv = (rows, keyVersion = "2", key = Buffer.alloc(32).toString("base64url")) => {
  const queries = [];
  return {
    queries,
    env: {
      PROVIDER_CREDENTIAL_ENCRYPTION_KEY_VERSION: keyVersion,
      PROVIDER_CREDENTIAL_ENCRYPTION_KEY_V2: key,
      DB: {
        prepare(sql) {
          let values = [];
          return {
            bind(...args) { values = args; return this; },
            async all() {
              queries.push({ sql, values });
              if (sql.includes("FROM provider_credentials")) return { results: rows.provider || [] };
              if (sql.includes("FROM ai_provider_credentials")) return { results: rows.ai_provider || [] };
              if (sql.includes("FROM mcp_server_credentials")) return { results: rows.mcp || [] };
              throw new Error("Unexpected credential inventory query");
            }
          };
        }
      }
    }
  };
};

test("credential vault inventory returns owner-scoped key-version counts without secret material", async () => {
  const { env, queries } = makeEnv({
    provider: [{ key_version: 1, total: 2 }],
    ai_provider: [{ key_version: 2, total: 3 }],
    mcp: [{ key_version: 1, total: 1 }]
  });
  const result = await vault.getCredentialVaultStatus(env, "workspace-owner");
  assert.equal(result.algorithm, "AES-256-GCM");
  assert.equal(result.active_key_version, 2);
  assert.equal(result.configuration_status, "ready");
  assert.equal(result.total_credentials, 6);
  assert.equal(result.rotation_required_count, 3);
  assert.equal(result.rotation_execution_enabled, false);
  assert.deepEqual(result.credential_counts, {
    provider: [{ key_version: 1, count: 2 }],
    ai_provider: [{ key_version: 2, count: 3 }],
    mcp: [{ key_version: 1, count: 1 }]
  });
  assert.equal(queries.length, 3);
  assert.ok(queries.every((query) => query.values[0] === "workspace-owner"));
  assert.ok(queries.every((query) => /SELECT key_version, COUNT\(\*\) AS total/.test(query.sql)));
  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /ciphertext|secret|token|credential_value/i);
});

test("credential vault inventory fails closed when the active key is missing or invalid", async () => {
  const rows = {
    provider: [{ key_version: 1, total: 2 }],
    ai_provider: [{ key_version: 2, total: 1 }],
    mcp: []
  };
  const missing = makeEnv(rows, "2", "");
  const missingResult = await vault.getCredentialVaultStatus(missing.env, "owner");
  assert.equal(missingResult.configuration_status, "missing_active_key");
  assert.equal(missingResult.key_configuration.active_key_configured, false);
  assert.equal(missingResult.rotation_required_count, 3);

  const invalid = makeEnv(rows, "invalid", "");
  const invalidResult = await vault.getCredentialVaultStatus(invalid.env, "owner");
  assert.equal(invalidResult.configuration_status, "invalid");
  assert.equal(invalidResult.active_key_version, null);
  assert.equal(invalidResult.rotation_required_count, 3);
});

test("credential vault inventory rejects an invalid owner before querying D1", async () => {
  const { env, queries } = makeEnv({});
  await assert.rejects(() => vault.getCredentialVaultStatus(env, ""), /Credential vault owner is invalid/);
  assert.equal(queries.length, 0);
});
