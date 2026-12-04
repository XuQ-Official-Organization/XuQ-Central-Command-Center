import type { Env } from "../types";
import { encryptMCPServerCredential } from "../integrations/credential-vault";

export type MCPTransport = "streamable_http" | "sse";
export type MCPToolRisk = "read" | "write" | "sensitive" | "external_execution" | "paid_ai";

const safeEndpoint = (value: unknown): string => {
  if (typeof value !== "string" || value.length > 2048) throw new Error("mcp_endpoint_invalid");
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error("mcp_endpoint_invalid"); }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const privateIPv6 = host.includes(":") && (
    host === "::" || host === "::1" || /^f[cd][0-9a-f]{2}:/i.test(host) ||
    /^fe[89ab][0-9a-f]:/i.test(host) || /^::ffff:(?:127\.|10\.|192\.168\.|169\.254\.)/i.test(host)
  );
  if (url.protocol !== "https:" || url.username || url.password || url.hash ||
      host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      host === "127.0.0.1" || privateIPv6 || host === "0.0.0.0" ||
      /^10\./.test(host) || /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^169\.254\./.test(host) ||
      /^0\./.test(host) || host === "255.255.255.255") {
    throw new Error("mcp_endpoint_invalid");
  }
  return url.toString();
};

const clean = (value: unknown, max: number): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

const validScopes = (value: unknown): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 12) throw new Error("mcp_scopes_invalid");
  const scopes = value.map((item) => clean(item, 80));
  if (scopes.some((item) => !/^[a-zA-Z0-9:_./-]{1,80}$/.test(item)) || new Set(scopes).size !== scopes.length) {
    throw new Error("mcp_scopes_invalid");
  }
  return scopes;
};

const appendEvent = async (
  env: Env, ownerId: string, actorId: string, eventType: string,
  serverId: string | null, toolId: string | null, details: Record<string, unknown> = {}
): Promise<void> => {
  await env.DB.prepare(
    "INSERT INTO mcp_events (id, owner_id, server_id, tool_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(crypto.randomUUID(), ownerId, serverId, toolId, actorId, eventType, JSON.stringify(details)).run();
};

export async function listMCPRegistry(env: Env, ownerId: string): Promise<Record<string, unknown>> {
  await env.DB.prepare("INSERT OR IGNORE INTO mcp_policy (owner_id) VALUES (?)").bind(ownerId).run();
  const [servers, tools, policy, events] = await Promise.all([
    env.DB.prepare(
      "SELECT s.id, s.name, s.transport, s.endpoint_url, s.trust_level, s.health_status, s.status, s.execution_enabled, s.granted_scopes_json, s.created_at, s.updated_at, CASE WHEN c.id IS NULL THEN 0 ELSE 1 END AS credential_stored, (SELECT COUNT(*) FROM mcp_tools t WHERE t.server_id = s.id AND t.owner_id = s.owner_id) AS tool_count FROM mcp_servers s LEFT JOIN mcp_server_credentials c ON c.server_id = s.id AND c.owner_id = s.owner_id WHERE s.owner_id = ? ORDER BY s.created_at DESC"
    ).bind(ownerId).all<Record<string, unknown>>(),
    env.DB.prepare(
      "SELECT t.id, t.server_id, s.name AS server_name, t.tool_name, t.description, t.input_schema_json, t.output_schema_json, t.risk_level, t.enabled, t.discovered_at FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id AND s.owner_id = t.owner_id WHERE t.owner_id = ? ORDER BY t.server_id, t.tool_name"
    ).bind(ownerId).all<Record<string, unknown>>(),
    env.DB.prepare("SELECT external_execution_enabled, tool_execution_enabled, updated_at FROM mcp_policy WHERE owner_id = ?")
      .bind(ownerId).first<Record<string, unknown>>(),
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
    tools: tools.results.map((tool) => {
      let input: unknown = {};
      let output: unknown = null;
      try { input = JSON.parse(String(tool.input_schema_json ?? "{}")); } catch { input = {}; }
      try { output = tool.output_schema_json ? JSON.parse(String(tool.output_schema_json)) : null; } catch { output = null; }
      return { ...tool, input_schema: input, output_schema: output };
    }),
    policy,
    events: events.results.map((event) => {
      let details: unknown = {};
      try { details = JSON.parse(String(event.details_json ?? "{}")); } catch { details = {}; }
      return { ...event, details };
    }),
    execution_allowed: false
  };
}

export async function createMCPServer(
  env: Env, ownerId: string, actorId: string,
  input: { name: unknown; transport: unknown; endpointUrl: unknown; grantedScopes?: unknown }
): Promise<Record<string, unknown>> {
  const name = clean(input.name, 121);
  if (!name || name.length > 120) throw new Error("mcp_server_name_invalid");
  if (input.transport !== "streamable_http" && input.transport !== "sse") throw new Error("mcp_transport_invalid");
  const endpointUrl = safeEndpoint(input.endpointUrl);
  const scopes = validScopes(input.grantedScopes);
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO mcp_servers (id, owner_id, name, transport, endpoint_url, granted_scopes_json, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, ownerId, name, input.transport, endpointUrl, JSON.stringify(scopes), actorId).run();
  await appendEvent(env, ownerId, actorId, "mcp.server.registered", id, null, {
    transport: input.transport, trust_level: "unreviewed", endpoint_host: new URL(endpointUrl).hostname
  });
  return await env.DB.prepare(
    "SELECT id, name, transport, endpoint_url, trust_level, health_status, status, execution_enabled, granted_scopes_json, created_at FROM mcp_servers WHERE id = ? AND owner_id = ?"
  ).bind(id, ownerId).first<Record<string, unknown>>() ?? {};
}

export async function storeMCPServerCredential(
  env: Env, ownerId: string, actorId: string, serverId: string, credential: unknown
): Promise<void> {
  const value = clean(credential, 16_385);
  if (!value || new TextEncoder().encode(value).byteLength > 16_384) throw new Error("mcp_credential_invalid");
  const server = await env.DB.prepare(
    "SELECT id FROM mcp_servers WHERE id = ? AND owner_id = ? AND status <> 'revoked'"
  ).bind(serverId, ownerId).first<{ id: string }>();
  if (!server) throw new Error("mcp_server_not_found");
  const encrypted = await encryptMCPServerCredential(env, ownerId, serverId, value);
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO mcp_server_credentials (id, owner_id, server_id, ciphertext_b64, iv_b64, algorithm, key_version) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(owner_id, server_id) DO UPDATE SET ciphertext_b64 = excluded.ciphertext_b64, iv_b64 = excluded.iv_b64, algorithm = excluded.algorithm, key_version = excluded.key_version, updated_at = CURRENT_TIMESTAMP"
  ).bind(id, ownerId, serverId, encrypted.ciphertext_b64, encrypted.iv_b64, encrypted.algorithm, encrypted.key_version).run();
  await appendEvent(env, ownerId, actorId, "mcp.server.credential_stored", serverId, null, {
    algorithm: encrypted.algorithm, key_version: encrypted.key_version
  });
}

export async function revokeMCPServer(
  env: Env, ownerId: string, actorId: string, serverId: string
): Promise<boolean> {
  const server = await env.DB.prepare(
    "SELECT id FROM mcp_servers WHERE id = ? AND owner_id = ?"
  ).bind(serverId, ownerId).first<{ id: string }>();
  if (!server) return false;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM mcp_server_credentials WHERE owner_id = ? AND server_id = ?").bind(ownerId, serverId),
    env.DB.prepare("UPDATE mcp_servers SET status = 'revoked', health_status = 'offline', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?").bind(serverId, ownerId)
  ]);
  await appendEvent(env, ownerId, actorId, "mcp.server.revoked", serverId, null, { credential_removed: true });
  return true;
}

export async function recordMCPToolMetadata(
  env: Env, ownerId: string, actorId: string, serverId: string,
  input: { toolName: unknown; description?: unknown; inputSchema: unknown; outputSchema?: unknown; riskLevel: unknown }
): Promise<Record<string, unknown>> {
  const toolName = clean(input.toolName, 121);
  const description = clean(input.description, 2001);
  if (!toolName || toolName.length > 120 || description.length > 2000) throw new Error("mcp_tool_metadata_invalid");
  if (!["read", "write", "sensitive", "external_execution", "paid_ai"].includes(String(input.riskLevel))) {
    throw new Error("mcp_tool_risk_invalid");
  }
  const schema = input.inputSchema;
  const outputSchema = input.outputSchema;
  if (!schema || typeof schema !== "object" || Array.isArray(schema) ||
      (outputSchema !== undefined && outputSchema !== null && (typeof outputSchema !== "object" || Array.isArray(outputSchema)))) {
    throw new Error("mcp_tool_schema_invalid");
  }
  const schemaJson = JSON.stringify(schema);
  const outputJson = outputSchema == null ? null : JSON.stringify(outputSchema);
  if (schemaJson.length > 12000 || (outputJson?.length ?? 0) > 12000) throw new Error("mcp_tool_schema_invalid");
  const server = await env.DB.prepare(
    "SELECT id FROM mcp_servers WHERE id = ? AND owner_id = ? AND status <> 'revoked'"
  ).bind(serverId, ownerId).first<{ id: string }>();
  if (!server) throw new Error("mcp_server_not_found");
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO mcp_tools (id, owner_id, server_id, tool_name, description, input_schema_json, output_schema_json, risk_level, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, ownerId, serverId, toolName, description, schemaJson, outputJson, input.riskLevel, actorId).run();
  await appendEvent(env, ownerId, actorId, "mcp.tool.metadata_recorded", serverId, id, {
    tool_name: toolName, risk_level: input.riskLevel
  });
  return { id, server_id: serverId, tool_name: toolName, description, input_schema: schema, output_schema: outputSchema ?? null, risk_level: input.riskLevel, enabled: false };
}


export async function updateMCPServerReview(
  env: Env, ownerId: string, actorId: string, serverId: string,
  input: { trustLevel: unknown; status: unknown }
): Promise<boolean> {
  const trustLevel = input.trustLevel;
  const status = input.status;
  if (!["unreviewed", "reviewed", "trusted"].includes(String(trustLevel))) throw new Error("mcp_trust_invalid");
  if (!["configured", "disabled", "revoked"].includes(String(status))) throw new Error("mcp_status_invalid");
  const update = env.DB.prepare(
    "UPDATE mcp_servers SET trust_level = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status <> 'revoked'"
  ).bind(trustLevel, status, serverId, ownerId);
  const statements = [update];
  if (status === "revoked") {
    statements.push(env.DB.prepare("DELETE FROM mcp_server_credentials WHERE owner_id = ? AND server_id = ?").bind(ownerId, serverId));
  }
  const results = await env.DB.batch(statements);
  if (!results[0]?.meta.changes) return false;
  await appendEvent(env, ownerId, actorId, status === "revoked" ? "mcp.server.revoked" : "mcp.server.review_updated", serverId, null, {
    trust_level: trustLevel, status, credential_removed: status === "revoked"
  });
  return true;
}

export async function removeMCPServerCredential(
  env: Env, ownerId: string, actorId: string, serverId: string
): Promise<boolean> {
  const server = await env.DB.prepare(
    "SELECT id FROM mcp_servers WHERE id = ? AND owner_id = ?"
  ).bind(serverId, ownerId).first<{ id: string }>();
  if (!server) return false;
  await env.DB.prepare("DELETE FROM mcp_server_credentials WHERE owner_id = ? AND server_id = ?")
    .bind(ownerId, serverId).run();
  await appendEvent(env, ownerId, actorId, "mcp.server.credential_revoked", serverId, null, { credential_removed: true });
  return true;
}

export async function previewMCPTool(
  env: Env, ownerId: string, toolId: string
): Promise<Record<string, unknown> | null> {
  const tool = await env.DB.prepare(
    "SELECT t.id, t.server_id, s.name AS server_name, t.tool_name, t.description, t.input_schema_json, t.output_schema_json, t.risk_level, t.enabled FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id AND s.owner_id = t.owner_id WHERE t.id = ? AND t.owner_id = ?"
  ).bind(toolId, ownerId).first<Record<string, unknown>>();
  return tool ? { tool, reason: "mcp_tool_execution_disabled" } : null;
}
