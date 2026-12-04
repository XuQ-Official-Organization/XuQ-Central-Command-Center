import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFile } from "node:fs/promises";

const loadService = async () => {
  const source = await readFile(new URL("../src/mcp/service.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
};

test("MCP schema keeps external and tool execution disabled and enforces owner-scoped registry records", async () => {
  const sql = await readFile(new URL("../migrations/0021_mcp_registry.sql", import.meta.url), "utf8");
  for (const table of ["mcp_policy", "mcp_servers", "mcp_server_credentials", "mcp_tools", "mcp_events"]) {
    assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS " + table));
  }
  assert.match(sql, /external_execution_enabled INTEGER NOT NULL DEFAULT 0 CHECK\(external_execution_enabled = 0\)/);
  assert.match(sql, /tool_execution_enabled INTEGER NOT NULL DEFAULT 0 CHECK\(tool_execution_enabled = 0\)/);
  assert.match(sql, /mcp_policy_guard_insert/);
  assert.match(sql, /mcp_policy_guard_update/);
  assert.match(sql, /mcp_servers_owner_insert/);
  assert.match(sql, /mcp_servers_endpoint_https_insert/);
  assert.match(sql, /mcp_server_credentials_owner_insert/);
  assert.match(sql, /mcp_tools_owner_insert/);
  assert.match(sql, /mcp_tools_immutable/);
  assert.match(sql, /mcp_events_owner_insert/);
  assert.match(sql, /mcp_events_no_update/);
  assert.match(sql, /mcp_events_no_delete/);
  assert.match(sql, /CHECK\(enabled = 0\)/);
  assert.doesNotMatch(sql, /access_token TEXT|api_key TEXT|private_key TEXT/i);
});

test("MCP endpoint validation rejects local, private, reserved, and non-HTTPS destinations", async () => {
  const { isPrivateOrLocalHost } = await loadService();
  for (const host of ["localhost", "api.local", "service.internal", "127.0.0.1", "10.0.0.5", "172.16.0.1", "192.168.1.2", "169.254.10.1", "100.64.0.1", "224.0.0.1", "::1", "fd00::1", "mcp.example"]) {
    assert.equal(isPrivateOrLocalHost(host), true, host);
  }
  assert.equal(isPrivateOrLocalHost("api.provider.net"), false);
});

test("MCP service encrypts credentials with a separate context and never performs remote discovery or tool calls", async () => {
  const source = await readFile(new URL("../src/mcp/service.ts", import.meta.url), "utf8");
  assert.match(source, /encryptProviderCredential/);
  assert.match(source, /decryptProviderCredential/);
  assert.ok(source.includes("mcp:") && source.includes("serverId"));
  assert.match(source, /mcp\.credential\.rotated/);
  assert.match(source, /mcp\.credential\.revoked/);
  assert.match(source, /WHERE id = \? AND owner_id = \?/);
  assert.match(source, /execution_allowed: false/);
  assert.match(source, /mcp_tool_execution_disabled/);
  assert.doesNotMatch(source, /fetch\(|connectMCP|callTool|executeTool|invokeServer/);
});

test("MCP API exposes server registration, encrypted credential lifecycle, manual tool metadata, and previews only", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  for (const route of ["/api/mcp", "/api/mcp/servers", "mcpCredentialMatch", "mcpToolsMatch", "mcpTrustMatch", "mcpToolPreviewMatch"]) {
    assert.ok(api.includes(route), "Missing MCP API contract: " + route);
  }
  assert.ok(api.includes("createMCPServer(env, ownerId, ownerId"));
  assert.ok(api.includes("storeMCPServerCredential(env, ownerId, ownerId"));
  assert.ok(api.includes("registerMCPToolMetadata(env, ownerId, ownerId"));
  assert.ok(api.includes("previewMCPTool(env, ownerId"));
});

test("MCP workspace makes non-execution explicit and keeps browser/source assets synchronized", async () => {
  const [html, app, appSource, styles, styleSource] = await Promise.all([
    readFile(new URL("../public/index.html", import.meta.url), "utf8"),
    readFile(new URL("../public/app.js", import.meta.url), "utf8"),
    readFile(new URL("../src/assets/app.js.txt", import.meta.url), "utf8"),
    readFile(new URL("../public/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/assets/styles.css.txt", import.meta.url), "utf8")
  ]);
  assert.ok(html.includes('data-view="mcp"'));
  assert.ok(html.includes('id="mcp-section"'));
  assert.ok(html.includes("External MCP execution disabled · Tool execution disabled"));
  assert.ok(html.includes("No remote discovery"));
  assert.ok(app.includes("loadMCPRegistry"));
  assert.ok(app.includes("No remote tool discovery or execution occurred"));
  assert.ok(app.includes("Revoke credential"));
  assert.equal(app, appSource);
  assert.ok(styles.includes(".mcp-form"));
  assert.equal(styles, styleSource);
});
