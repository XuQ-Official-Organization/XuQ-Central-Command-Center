import type { Env } from "../types";


export type KnowledgeStatus = "draft" | "published" | "archived";
export type KnowledgeSourceType = "note" | "link";

export interface KnowledgeDocument {
  id: string;
  owner_id: string;
  title: string;
  description: string;
  content: string;
  source_type: KnowledgeSourceType;
  source_url: string | null;
  status: KnowledgeStatus;
  tags_json: string;
  current_version: number;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeInput {
  title?: string;
  description?: string;
  content?: string;
  sourceType?: KnowledgeSourceType;
  sourceUrl?: string | null;
  status?: KnowledgeStatus;
  tags?: string[];
}

export const KNOWLEDGE_STATUSES = new Set<KnowledgeStatus>(["draft", "published", "archived"]);
export const KNOWLEDGE_SOURCE_TYPES = new Set<KnowledgeSourceType>(["note", "link"]);

export interface KnowledgeSearchTokenRow {
  token: string;
  title_hits: number;
  description_hits: number;
  content_hits: number;
  tag_hits: number;
}

const MAX_TOKEN_CODE_POINTS = 64;
export const MAX_KNOWLEDGE_SEARCH_TOKENS_PER_DOCUMENT = 512;

const countKnowledgeTokens = (value: string): Map<string, number> => {
  const counts = new Map<string, number>();
  const normalized = value.normalize("NFKC").toLocaleLowerCase("und");
  for (const match of normalized.matchAll(/[\p{L}\p{N}]+/gu)) {
    const token = match[0];
    if ([...token].length > MAX_TOKEN_CODE_POINTS) continue;
    counts.set(token, Math.min(1000, (counts.get(token) ?? 0) + 1));
  }
  return counts;
};

const parseKnowledgeTags = (tagsJson: string): string[] => {
  try {
    const parsed: unknown = JSON.parse(tagsJson);
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === "string") : [];
  } catch {
    return [];
  }
};

/** Deterministic, bounded, portable tokenization. No database or network access. */
export function buildKnowledgeSearchTokenRows(input: {
  title: string;
  description: string;
  content: string;
  tagsJson: string;
}): KnowledgeSearchTokenRow[] {
  const title = countKnowledgeTokens(input.title);
  const description = countKnowledgeTokens(input.description);
  const content = countKnowledgeTokens(input.content);
  const tags = countKnowledgeTokens(parseKnowledgeTags(input.tagsJson).join(" "));
  const tokens = new Set([...title.keys(), ...description.keys(), ...content.keys(), ...tags.keys()]);
  return [...tokens].sort().slice(0, MAX_KNOWLEDGE_SEARCH_TOKENS_PER_DOCUMENT).map((token) => ({
    token,
    title_hits: title.get(token) ?? 0,
    description_hits: description.get(token) ?? 0,
    content_hits: content.get(token) ?? 0,
    tag_hits: tags.get(token) ?? 0
  }));
}

export const validateKnowledgeSourceUrl = (value: string | null): string | null => {
  if (!value) return null;
  if (value.length > 2048) throw new Error("knowledge_source_url_invalid");
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("knowledge_source_url_invalid"); }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
    throw new Error("knowledge_source_url_invalid");
  }
  return url.toString();
};

const normalizeTags = (tags: unknown): string[] => {
  if (!Array.isArray(tags)) return [];
  return [...new Set(tags
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim().slice(0, 40))
    .filter(Boolean))].slice(0, 20);
};

export const KNOWLEDGE_STATUS_TRANSITIONS: Record<KnowledgeStatus, readonly KnowledgeStatus[]> = {
  draft: ["published", "archived"],
  published: ["draft", "archived"],
  archived: ["draft"]
};
export const canTransitionKnowledgeStatus = (from: KnowledgeStatus, to: KnowledgeStatus): boolean => from === to || KNOWLEDGE_STATUS_TRANSITIONS[from].includes(to);

const knowledgeSearchIndexStatements = (
  env: Env, ownerId: string, documentId: string, rows: KnowledgeSearchTokenRow[],
  expected?: { version: number; title: string; description: string; content: string; tagsJson: string }
) => {
  const statements = expected ? [
    env.DB.prepare(
      "DELETE FROM knowledge_search_tokens WHERE owner_id = ? AND document_id = ? AND EXISTS (SELECT 1 FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = ? AND title = ? AND description = ? AND content = ? AND tags_json = ?)"
    ).bind(ownerId, documentId, documentId, ownerId, expected.version, expected.title, expected.description, expected.content, expected.tagsJson)
  ] : [];
  for (let offset = 0; offset < rows.length; offset += 70) {
    const chunk = rows.slice(offset, offset + 70);
    const values = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?)").join(", ");
    const bindings = chunk.flatMap((row) => [
      ownerId, documentId, row.token, row.title_hits, row.description_hits, row.content_hits, row.tag_hits
    ]);
    if (expected) {
      const selects = chunk.map(() =>
        "SELECT ?, id, ?, ?, ?, ?, ? FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = ? AND title = ? AND description = ? AND content = ? AND tags_json = ?"
      ).join(" UNION ALL ");
      const guardedBindings = chunk.flatMap((row) => [
        ownerId, row.token, row.title_hits, row.description_hits, row.content_hits, row.tag_hits,
        documentId, ownerId, expected.version, expected.title, expected.description, expected.content, expected.tagsJson
      ]);
      statements.push(env.DB.prepare(
        "INSERT INTO knowledge_search_tokens (owner_id, document_id, token, title_hits, description_hits, content_hits, tag_hits) " + selects
      ).bind(...guardedBindings));
    } else {
      statements.push(env.DB.prepare(
        "INSERT INTO knowledge_search_tokens (owner_id, document_id, token, title_hits, description_hits, content_hits, tag_hits) VALUES " + values
      ).bind(...bindings));
    }
  }
  return statements;
};

export async function listKnowledgeDocuments(
  env: Env, ownerId: string, query = "", status?: KnowledgeStatus | null, limit = 100
): Promise<Array<Omit<KnowledgeDocument, "content">>> {
  if (status && !KNOWLEDGE_STATUSES.has(status)) throw new Error("knowledge_status_invalid");
  const safeQuery = query.trim().slice(0, 120);
  const safeLimit = Math.max(1, Math.min(100, Number.isFinite(limit) ? Math.trunc(limit) : 100));
  const pattern = "%" + safeQuery.replace(/[\\%_]/g, "\\$&") + "%";
  const sql = status
    ? "SELECT id, owner_id, title, description, source_type, source_url, status, tags_json, current_version, created_at, updated_at FROM knowledge_documents WHERE owner_id = ? AND status = ? AND (title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\') ORDER BY updated_at DESC LIMIT ?"
    : "SELECT id, owner_id, title, description, source_type, source_url, status, tags_json, current_version, created_at, updated_at FROM knowledge_documents WHERE owner_id = ? AND (? = '' OR title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\') ORDER BY updated_at DESC LIMIT ?";
  const result = status
    ? await env.DB.prepare(sql).bind(ownerId, status, pattern, pattern, pattern, pattern, safeLimit).all<Omit<KnowledgeDocument, "content">>()
    : await env.DB.prepare(sql).bind(ownerId, safeQuery, pattern, pattern, pattern, pattern, safeLimit).all<Omit<KnowledgeDocument, "content">>();
  return result.results;
}

export async function getKnowledgeDocument(
  env: Env, ownerId: string, documentId: string
): Promise<KnowledgeDocument | null> {
  return await env.DB.prepare("SELECT * FROM knowledge_documents WHERE id = ? AND owner_id = ?")
    .bind(documentId, ownerId).first<KnowledgeDocument>();
}

export async function createKnowledgeDocument(
  env: Env, ownerId: string, actorId: string, input: KnowledgeInput
): Promise<KnowledgeDocument> {
  const title = (input.title ?? "").trim();
  const description = (input.description ?? "").trim();
  const content = input.content ?? "";
  const sourceType = input.sourceType ?? "note";
  const sourceUrl = validateKnowledgeSourceUrl(input.sourceUrl ?? null);
  const tagsJson = JSON.stringify(normalizeTags(input.tags));
  if (title.length < 1 || title.length > 160) throw new Error("knowledge_title_invalid");
  if (description.length > 2000) throw new Error("knowledge_description_invalid");
  if (content.length > 50000) throw new Error("knowledge_content_invalid");
  if (!KNOWLEDGE_SOURCE_TYPES.has(sourceType)) throw new Error("knowledge_source_type_invalid");
  if (sourceType === "link" && !sourceUrl) throw new Error("knowledge_source_url_invalid");
  const id = crypto.randomUUID();
  const versionId = crypto.randomUUID();
  const eventId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO knowledge_documents (id, owner_id, title, description, content, source_type, source_url, status, tags_json, current_version) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, 1)"
    ).bind(id, ownerId, title, description, content, sourceType, sourceUrl, tagsJson),
    env.DB.prepare(
      "INSERT INTO knowledge_versions (id, owner_id, document_id, version_number, title, description, content, source_type, source_url, tags_json, created_by) SELECT ?, owner_id, id, current_version, title, description, content, source_type, source_url, tags_json, ? FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = 1"
    ).bind(versionId, actorId, id, ownerId),
    env.DB.prepare(
      "INSERT INTO knowledge_events (id, owner_id, document_id, actor_id, event_type, details_json) SELECT ?, owner_id, id, ?, 'knowledge.created', ? FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = 1 AND changes() > 0"
    ).bind(eventId, actorId, JSON.stringify({ version: 1, source_type: sourceType }), id, ownerId),
    ...knowledgeSearchIndexStatements(env, ownerId, id, buildKnowledgeSearchTokenRows({
      title, description, content, tagsJson
    }))
  ]);
  const document = await getKnowledgeDocument(env, ownerId, id);
  if (!document) throw new Error("knowledge_create_failed");
  return document;
}

export async function updateKnowledgeDocument(
  env: Env, ownerId: string, actorId: string, documentId: string, input: KnowledgeInput
): Promise<KnowledgeDocument | null> {
  const current = await getKnowledgeDocument(env, ownerId, documentId);
  if (!current) return null;
  const title = input.title === undefined ? current.title : input.title.trim();
  const description = input.description === undefined ? current.description : input.description.trim();
  const content = input.content === undefined ? current.content : input.content;
  const sourceType = input.sourceType ?? current.source_type;
  const sourceUrl = input.sourceUrl === undefined ? current.source_url : validateKnowledgeSourceUrl(input.sourceUrl);
  const status = input.status ?? current.status;
  const tagsJson = input.tags === undefined ? current.tags_json : JSON.stringify(normalizeTags(input.tags));
  if (title.length < 1 || title.length > 160) throw new Error("knowledge_title_invalid");
  if (description.length > 2000) throw new Error("knowledge_description_invalid");
  if (content.length > 50000) throw new Error("knowledge_content_invalid");
  if (!KNOWLEDGE_SOURCE_TYPES.has(sourceType)) throw new Error("knowledge_source_type_invalid");
  if (!KNOWLEDGE_STATUSES.has(status)) throw new Error("knowledge_status_invalid");
  if (!canTransitionKnowledgeStatus(current.status, status)) throw new Error("knowledge_status_transition_invalid");
  if (sourceType === "link" && !sourceUrl) throw new Error("knowledge_source_url_invalid");
  const versionChanged = title !== current.title || description !== current.description ||
    content !== current.content || sourceType !== current.source_type ||
    sourceUrl !== current.source_url || tagsJson !== current.tags_json;
  const statusChanged = status !== current.status;
  const nextVersion = current.current_version + (versionChanged ? 1 : 0);
  const statements = [
    env.DB.prepare(
      "UPDATE knowledge_documents SET title = ?, description = ?, content = ?, source_type = ?, source_url = ?, status = ?, tags_json = ?, current_version = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND current_version = ? AND status = ?"
    ).bind(title, description, content, sourceType, sourceUrl, status, tagsJson, nextVersion,
      documentId, ownerId, current.current_version, current.status)
  ];
  if (versionChanged) {
    statements.push(env.DB.prepare(
      "INSERT INTO knowledge_versions (id, owner_id, document_id, version_number, title, description, content, source_type, source_url, tags_json, created_by) SELECT ?, owner_id, id, ?, ?, ?, ?, ?, ?, ?, ? FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = ? AND changes() > 0"
    ).bind(crypto.randomUUID(), nextVersion, title, description, content, sourceType, sourceUrl, tagsJson,
      actorId, documentId, ownerId, nextVersion));
  }
  if (versionChanged || statusChanged) {
    statements.push(env.DB.prepare(
      "INSERT INTO knowledge_events (id, owner_id, document_id, actor_id, event_type, details_json) SELECT ?, owner_id, id, ?, 'knowledge.updated', ? FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = ? AND status = ? AND changes() > 0"
    ).bind(crypto.randomUUID(), actorId,
      JSON.stringify({ version: nextVersion, status: { from: current.status, to: status } }),
      documentId, ownerId, nextVersion, status));
  }
  if (versionChanged) {
    statements.push(...knowledgeSearchIndexStatements(
      env, ownerId, documentId,
      buildKnowledgeSearchTokenRows({ title, description, content, tagsJson }),
      { version: nextVersion, title, description, content, tagsJson }
    ));
  }
  const results = await env.DB.batch(statements);
  if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("knowledge_update_conflict");
  const updated = await getKnowledgeDocument(env, ownerId, documentId);
  if (!updated) throw new Error("knowledge_update_conflict");
  if (updated.current_version !== nextVersion || updated.status !== status) {
    throw new Error("knowledge_update_conflict");
  }
  return updated;
}

export async function listKnowledgeVersions(
  env: Env, ownerId: string, documentId: string
): Promise<Array<Record<string, unknown>>> {
  const result = await env.DB.prepare(
    "SELECT id, document_id, version_number, title, description, content, source_type, source_url, tags_json, created_by, created_at FROM knowledge_versions WHERE owner_id = ? AND document_id = ? ORDER BY version_number DESC LIMIT 50"
  ).bind(ownerId, documentId).all<Record<string, unknown>>();
  return result.results.map((row) => {
    let tags: unknown = [];
    try { tags = JSON.parse(String(row.tags_json ?? "[]")); } catch { tags = []; }
    return { ...row, tags };
  });
}

export async function listKnowledgeEvents(
  env: Env, ownerId: string, documentId: string
): Promise<Array<Record<string, unknown>>> {
  const result = await env.DB.prepare(
    "SELECT id, actor_id, event_type, details_json, created_at FROM knowledge_events WHERE owner_id = ? AND document_id = ? ORDER BY created_at DESC LIMIT 100"
  ).bind(ownerId, documentId).all<Record<string, unknown>>();
  return result.results.map((row) => {
    let details: unknown = {};
    try { details = JSON.parse(String(row.details_json ?? "{}")); } catch { details = {}; }
    return { ...row, details };
  });
}
