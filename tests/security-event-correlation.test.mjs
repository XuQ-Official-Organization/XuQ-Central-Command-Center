import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

test("security event correlation groups failed and denied audit events within an owner-scoped bounded window", async () => {
  const source = await readFile(new URL("../src/operations/security-event-correlation-service.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const service = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
  let captured;
  const rows = [{
    action: "provider.connection.health_check", target_type: "provider_connection",
    target_id: "connection-1", provider_key: "cloudflare", result: "failed",
    event_count: 4, actor_count: 2, first_seen_at: "2026-12-10 00:00:00",
    last_seen_at: "2026-12-10 03:00:00"
  }];
  const env = { DB: { prepare(sql) { return { bind(...values) {
    captured = { sql, values };
    return { all: async () => ({ results: rows }) };
  } }; } } };
  const result = await service.listCorrelatedSecurityEvents(env, "workspace-1", 24, 3);
  assert.deepEqual(result, rows);
  assert.match(captured.sql, /FROM audit_events WHERE owner_id = \?/);
  assert.match(captured.sql, /result IN \('failed','denied'\)/);
  assert.match(captured.sql, /GROUP BY action, target_type, target_id, provider_key, result/);
  assert.match(captured.sql, /HAVING COUNT\(\*\) >= \?/);
  assert.deepEqual(captured.values, ["workspace-1", "-24 hours", 3]);
});

test("security event correlation clamps query service bounds", async () => {
  const source = await readFile(new URL("../src/operations/security-event-correlation-service.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const service = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64") + "#bounds");
  let values;
  const env = { DB: { prepare() { return { bind(...args) { values = args; return { all: async () => ({ results: [] }) }; } }; } } };
  await service.listCorrelatedSecurityEvents(env, "workspace-2", 999, 0);
  assert.deepEqual(values, ["workspace-2", "-168 hours", 2]);
});

test("security event correlation API validates parameters and returns owner-scoped grouped signals", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const route = api.slice(api.indexOf('path === "/api/security/events"'), api.indexOf('path === "/api/security/credential-vault-status"'));
  assert.match(route, /window_hours/);
  assert.match(route, /minimum_events/);
  assert.match(route, /listCorrelatedSecurityEvents\(env, ownerId/);
  assert.match(route, /requestedHours < 1/);
  assert.match(route, /requestedMinimum < 2/);
});
