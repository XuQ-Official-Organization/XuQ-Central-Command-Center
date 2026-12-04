import type { Env } from "../types";
import { decryptMCPServerCredential, encryptMCPServerCredential } from "../integrations/credential-vault";

export type MCPTransport = "streamable_http" | "sse";
export type MCPTrustLevel = "unreviewed" | "reviewed" | "trusted";
export type MCPServerStatus = "configured" | "disabled" | "revoked";
export type MCPToolRisk = "read" | "write" | "sensitive" | "external_execution" | "paid_ai";
const ALLOWED_SCOPES = new Set(["tools:list", "tools:read", "resources:read", "prompts:read", "tasks:read", "knowledge:read", "files:read", "network:connect"]);

export const isPrivateOrLocalHost = (hostname: string): boolean => {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".test") || host.endsWith(".example") || host.endsWith(".invalid")) return true;
  if (host.includes(":")) return true;
  const parts = host.split(".");
  if (parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) {
    const [a, b] = parts.map(Number);
    return a === 0 || a === 10 || a === 127 || a === 169 && b === 254
      || a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 0 || b === 168)
      || a === 100 && b >= 64 && b <= 127 || a === 198 && (b === 18 || b === 19 || b === 51)
      || a === 203 && b === 0 || a >= 224;
  }
  return false;
};

const appendMCPEvent = async (
  env: Env, ownerId: string, actorId: string, eventType: string,
  serverId: string | null, toolId: string | null, details: Record<string, unknown>
): Promise<void> => {
  await env.DB.prepare(
    "INSERT INTO mcp_events (id, owner_id, server_id, tool_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(crypto.randomUUID(), ownerId, serverId, toolId, actorId, eventType, JSON.stringify(details)).run();
};

export async function listMCPRegistry(env: Env, ownerId: string): Promise<Record<string, unknown>> {
  await env.DB.prepare("INSERT OR IGNORE INTO mcp_policy (owner_id) VALUES (?)").bind(ownerId).run();
  const [servers, tools, policy, events] = await Promise.all([
    env.DB.prepare(
      "SELECT s.id, s.name, s.transport, s.endpoint_url, s.trust_level, s.health_status, s.status, s.execution_enabled, s.granted_scopes_json, s.created_at, s.updated_at, EXISTS(SELECT 1 FROM mcp_server_credentials c WHERE c.owner_id = s.owner_id AND c.server_id = s.id) AS credential_stored, (SELECT COUNT(*) FROM mcp_tools t WHERE t.owner_id = s.owner_id AND t.server_id = s.id) AS tool_count FROM mcp_servers s WHERE s.owner_id = ? ORDER BY s.name"
    ).bind(ownerId).all<Record<string, unknown>>(),
    env.DB.prepare(
      "SELECT t.id, t.server_id, s.name AS server_name, t.tool_name, t.description, t.input_schema_json, t.output_schema_json, t.risk_level, t.enabled, t.discovered_at FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id AND s.owner_id = t.owner_id WHERE t.owner_id = ? ORDER BY s.name, t.tool_name"
    ).bind(ownerId).all<Record<string, unknown>>(),
    env.DB.prepare("SELECT * FROM mcp_policy WHERE owner_id = ?").bind(ownerId).first<Record<string, unknown>>(),
    env.DB.prepare(
      "SELECT id, server_id, tool_id, actor_id, event_type, details_json, created_at FROM mcp_events WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100"
    ).bind(ownerId).all<Record<string, unknown>>()
  ]);
  return {
    servers: servers.results.map((server) => {
      let scopes: unknown = [];
      try { scopes = JSON.parse(String(server.granted_scopes_json ?? "[]")); } catch { scopes = []; }
      return { ...server, granted_scopes: scopes };
    }),
    tools: tools.results,
    policy,
    events: events.results.map((event) => {
      let details: unknown = {};
      try { details = JSON.parse(String(event.details_json ?? "{}")); } catch { details = {}; }
      return { ...event, details };
    })
  };
}

export async function createMCPServer(
  env: Env, ownerId: string, actorId: string,
  input: { name: string; transport: string; endpointUrl: string; scopes?: string[] }
): Promise<Record<string, unknown>> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 120) throw new Error("mcp_server_name_invalid");
  if (!["streamable_http", "sse"].includes(input.transport)) throw new Error("mcp_transport_invalid");
  let endpoint: URL;
  try { endpoint = new URL(input.endpointUrl.trim()); } catch { throw new Error("mcp_endpoint_invalid"); }
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || isPrivateOrLocalHost(endpoint.hostname)) {
    throw new Error("mcp_endpoint_invalid");
  }
  const scopes = [...new Set((input.scopes ?? []).filter((scope) => ALLOWED_SCOPES.has(scope)))];
  if (scopes.length !== (input.scopes ?? []).length || scopes.length > 12) throw new Error("mcp_scopes_invalid");
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO mcp_servers (id, owner_id, name, transport, endpoint_url, trust_level, health_status, status, execution_enabled, granted_scopes_json, created_by) VALUES (?, ?, ?, ?, ?, 'unreviewed', 'unverified', 'configured', 0, ?, ?)"
  ).bind(id, ownerId, name, input.transport, endpoint.toString(), JSON.stringify(scopes), actorId).run();
  await appendMCPEvent(env, ownerId, actorId, "mcp.server.registered", id, null, {
    transport: input.transport, trust_level: "unreviewed", health_status: "unverified", execution_enabled: false
  });
  return await env.DB.prepare(
    "SELECT id, name, transport, endpoint_url, trust_level, health_status, status, execution_enabled, granted_scopes_json FROM mcp_servers WHERE id = ? AND owner_id = ?"
  ).bind(id, ownerId).first<Record<string, unknown>>() ?? {};
}

export async function storeMCPServerCredential(
  env: Env, ownerId: string, actorId: string, serverId: string, credentialPayload: string
): Promise<void> {
  const server = await env.DB.prepare("SELECT id FROM mcp_servers WHERE id = ? AND owner_id = ?")
    .bind(serverId, ownerId).first<{ id: string }>();
  if (!server) throw new Error("mcp_server_not_found");
  const bytes = new TextEncoder().encode(credentialPayload).byteLength;
  if (bytes < 1 || bytes > 16_384) throw new Error("mcp_credential_invalid");
  const encrypted = await encryptMCPServerCredential(env, ownerId, serverId, credentialPayload);
  const existing = await env.DB.prepare("SELECT id FROM mcp_server_credentials WHERE owner_id = ? AND server_id = ?")
    .bind(ownerId, serverId).first<{ id: string }>();
  const id = existing?.id ?? crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO mcp_server_credentials (id, owner_id, server_id, ciphertext_b64, iv_b64, algorithm, key_version) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(owner_id, server_id) DO UPDATE SET ciphertext_b64 = excluded.ciphertext_b64, iv_b64 = excluded.iv_b64, algorithm = excluded.algorithm, key_version = excluded.key_version, updated_at = CURRENT_TIMESTAMP"
  ).bind(id, ownerId, serverId, encrypted.ciphertext_b64, encrypted.iv_b64, encrypted.algorithm, encrypted.key_version).run();
  await appendMCPEvent(env, ownerId, actorId, existing ? "mcp.credential.rotated" : "mcp.credential.stored", serverId, null, {
    algorithm: encrypted.algorithm, key_version: encrypted.key_version
  });
}

export async function loadMCPServerCredential(env: Env, ownerId: string, serverId: string): Promise<string | null> {
  const record = await env.DB.prepare(
    "SELECT id, owner_id, server_id, ciphertext_b64, iv_b64, algorithm, key_version FROM mcp_server_credentials WHERE owner_id = ? AND server_id = ?"
  ).bind(ownerId, serverId).first<{
    id: string; owner_id: string; server_id: string; ciphertext_b64: string;
    iv_b64: string; algorithm: string; key_version: number;
  }>();
  return record ? decryptMCPServerCredential(env, record) : null;
}

export async function revokeMCPServerCredential(
  env: Env, ownerId: string, actorId: string, serverId: string
): Promise<void> {
  const server = await env.DB.prepare("SELECT id FROM mcp_servers WHERE id = ? AND owner_id = ?")
    .bind(serverId, ownerId).first<{ id: string }>();
  if (!server) throw new Error("mcp_server_not_found");
  await env.DB.prepare("DELETE FROM mcp_server_credentials WHERE owner_id = ? AND server_id = ?")
    .bind(ownerId, serverId).run();
  await appendMCPEvent(env, ownerId, actorId, "mcp.credential.revoked", serverId, null, { credential_removed: true });
}

export async function registerMCPToolMetadata(
  env: Env, ownerId: string, actorId: string, serverId: string,
  input: { name: string; description?: string; inputSchema: Record<string, unknown>; outputSchema?: Record<string, unknown> | null; riskLevel: string }
): Promise<Record<string, unknown>> {
  const server = await env.DB.prepare("SELECT id, status FROM mcp_servers WHERE id = ? AND owner_id = ?")
    .bind(serverId, ownerId).first<{ id: string; status: MCPServerStatus }>();
  if (!server) throw new Error("mcp_server_not_found");
  if (server.status === "revoked") throw new Error("mcp_server_revoked");
  const name = input.name.trim();
  const description = (input.description ?? "").trim();
  if (!/^[a-zA-Z0-9_.-]{1,120}$/.test(name)) throw new Error("mcp_tool_name_invalid");
  if (description.length > 2000) throw new Error("mcp_tool_description_invalid");
  if (!["read", "write", "sensitive", "external_execution", "paid_ai"].includes(input.riskLevel)) throw new Error("mcp_tool_risk_invalid");
  const inputSchema = JSON.stringify(input.inputSchema);
  const outputSchema = input.outputSchema ? JSON.stringify(input.outputSchema) : null;
  if (inputSchema.length > 16_000 || outputSchema && outputSchema.length > 16_000) throw new Error("mcp_tool_schema_invalid");
  if (input.inputSchema.type !== "object" || input.outputSchema && input.outputSchema.type !== "object") throw new Error("mcp_tool_schema_invalid");
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO mcp_tools (id, owner_id, server_id, tool_name, description, input_schema_json, output_schema_json, risk_level, enabled, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)"
  ).bind(id, ownerId, serverId, name, description, inputSchema, outputSchema, input.riskLevel, actorId).run();
  await appendMCPEvent(env, ownerId, actorId, "mcp.tool.metadata.registered", serverId, id, {
    tool_name: name, risk_level: input.riskLevel, enabled: false
  });
  return await env.DB.prepare("SELECT * FROM mcp_tools WHERE id = ? AND owner_id = ?")
    .bind(id, ownerId).first<Record<string, unknown>>() ?? {};
}

export async function updateMCPServerTrust(
  env: Env, ownerId: string, actorId: string, serverId: string,
  trustLevel: MCPTrustLevel, status?: MCPServerStatus
): Promise<Record<string, unknown> | null> {
  if (!["unreviewed", "reviewed", "trusted"].includes(trustLevel)) throw new Error("mcp_trust_invalid");
  if (status && !["configured", "disabled", "revoked"].includes(status)) throw new Error("mcp_server_status_invalid");
  const current = await env.DB.prepare("SELECT trust_level, status FROM mcp_servers WHERE id = ? AND owner_id = ?")
    .bind(serverId, ownerId).first<{ trust_level: MCPTrustLevel; status: MCPServerStatus }>();
  if (!current) return null;
  if (current.status === "revoked" && status && status !== "revoked") throw new Error("mcp_server_revoked_terminal");
  const nextStatus = status ?? current.status;
  const statements = [env.DB.prepare(
    "UPDATE mcp_servers SET trust_level = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND trust_level = ? AND status = ?"
  ).bind(trustLevel, nextStatus, serverId, ownerId, current.trust_level, current.status)];
  if (nextStatus === "revoked") {
    statements.push(env.DB.prepare("DELETE FROM mcp_server_credentials WHERE owner_id = ? AND server_id = ?").bind(ownerId, serverId));
  }
  const results = await env.DB.batch(statements);
  if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("mcp_server_update_conflict");
  await appendMCPEvent(env, ownerId, actorId, nextStatus === "revoked" ? "mcp.server.revoked" : "mcp.server.trust_or_status.changed", serverId, null, {
    previous_trust: current.trust_level, trust_level: trustLevel, previous_status: current.status, status: nextStatus,
    credential_removed: nextStatus === "revoked"
  });
  return await env.DB.prepare(
    "SELECT id, name, trust_level, health_status, status, execution_enabled FROM mcp_servers WHERE id = ? AND owner_id = ?"
  ).bind(serverId, ownerId).first<Record<string, unknown>>();
}

export async function previewMCPTool(
  env: Env, ownerId: string, toolId: string
): Promise<Record<string, unknown> | null> {
  const tool = await env.DB.prepare(
    "SELECT t.id, t.tool_name, t.description, t.risk_level, t.enabled, t.input_schema_json, s.name AS server_name, s.trust_level, s.health_status, s.status AS server_status FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id AND s.owner_id = t.owner_id WHERE t.id = ? AND t.owner_id = ?"
  ).bind(toolId, ownerId).first<Record<string, unknown>>();
  if (!tool) return null;
  return { tool, execution_allowed: false, reason: "mcp_tool_execution_disabled" };
}
