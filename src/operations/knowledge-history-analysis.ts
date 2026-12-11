import type { Env } from "../types";

export interface KnowledgeHistoryAnalysis {
  window_days: number;
  summary: { total_versions: number; edited_documents: number; total_events: number; active_documents: number; stale_documents: number };
  daily: Array<{ day: string; versions: number; documents_edited: number }>;
  event_types: Array<{ event_type: string; count: number }>;
  most_changed: Array<{ document_id: string; title: string; versions: number; last_changed: string }>;
  stale: Array<{ id: string; title: string; status: string; updated_at: string }>;
  generated_at: string;
}

/**
 * Descriptive, read-only history analysis. It reports observed versions/events
 * and stale-document indicators; it does not predict future changes or infer
 * semantic gaps from document content.
 */
export async function getKnowledgeHistoryAnalysis(
  env: Env, ownerId: string, requestedWindowDays = 30
): Promise<KnowledgeHistoryAnalysis> {
  const windowDays = Number.isInteger(requestedWindowDays)
    ? Math.min(90, Math.max(7, requestedWindowDays))
    : 30;
  const since = "-" + windowDays + " days";
  const [versionSummary, eventSummary, documentSummary, dailyRows, eventRows, changedRows, staleRows] = await Promise.all([
    env.DB.prepare(
      "SELECT COUNT(*) AS total_versions, COUNT(DISTINCT document_id) AS edited_documents FROM knowledge_versions WHERE owner_id = ? AND created_at >= datetime('now', ?)"
    ).bind(ownerId, since).first<{ total_versions: number; edited_documents: number }>(),
    env.DB.prepare(
      "SELECT COUNT(*) AS total_events FROM knowledge_events WHERE owner_id = ? AND created_at >= datetime('now', ?)"
    ).bind(ownerId, since).first<{ total_events: number }>(),
    env.DB.prepare(
      "SELECT SUM(CASE WHEN status <> 'archived' THEN 1 ELSE 0 END) AS active_documents, SUM(CASE WHEN status <> 'archived' AND updated_at < datetime('now', '-90 days') THEN 1 ELSE 0 END) AS stale_documents FROM knowledge_documents WHERE owner_id = ?"
    ).bind(ownerId).first<{ active_documents: number; stale_documents: number }>(),
    env.DB.prepare(
      "SELECT date(created_at) AS day, COUNT(*) AS versions, COUNT(DISTINCT document_id) AS documents_edited FROM knowledge_versions WHERE owner_id = ? AND created_at >= datetime('now', ?) GROUP BY date(created_at) ORDER BY day DESC LIMIT 90"
    ).bind(ownerId, since).all<{ day: string; versions: number; documents_edited: number }>(),
    env.DB.prepare(
      "SELECT event_type, COUNT(*) AS count FROM knowledge_events WHERE owner_id = ? AND created_at >= datetime('now', ?) GROUP BY event_type ORDER BY count DESC, event_type LIMIT 20"
    ).bind(ownerId, since).all<{ event_type: string; count: number }>(),
    env.DB.prepare(
      "SELECT v.document_id, d.title, COUNT(*) AS versions, MAX(v.created_at) AS last_changed FROM knowledge_versions v JOIN knowledge_documents d ON d.id = v.document_id AND d.owner_id = v.owner_id WHERE v.owner_id = ? AND v.created_at >= datetime('now', ?) GROUP BY v.document_id, d.title ORDER BY versions DESC, last_changed DESC LIMIT 10"
    ).bind(ownerId, since).all<{ document_id: string; title: string; versions: number; last_changed: string }>(),
    env.DB.prepare(
      "SELECT id, title, status, updated_at FROM knowledge_documents WHERE owner_id = ? AND status <> 'archived' AND updated_at < datetime('now', '-90 days') ORDER BY updated_at ASC, id LIMIT 20"
    ).bind(ownerId).all<{ id: string; title: string; status: string; updated_at: string }>()
  ]);
  return {
    window_days: windowDays,
    summary: {
      total_versions: Number(versionSummary?.total_versions) || 0,
      edited_documents: Number(versionSummary?.edited_documents) || 0,
      total_events: Number(eventSummary?.total_events) || 0,
      active_documents: Number(documentSummary?.active_documents) || 0,
      stale_documents: Number(documentSummary?.stale_documents) || 0
    },
    daily: dailyRows.results.map((row) => ({
      day: String(row.day ?? ""),
      versions: Number(row.versions) || 0,
      documents_edited: Number(row.documents_edited) || 0
    })).reverse(),
    event_types: eventRows.results.map((row) => ({
      event_type: String(row.event_type ?? ""),
      count: Number(row.count) || 0
    })),
    most_changed: changedRows.results.map((row) => ({
      document_id: String(row.document_id ?? ""),
      title: String(row.title ?? ""),
      versions: Number(row.versions) || 0,
      last_changed: String(row.last_changed ?? "")
    })),
    stale: staleRows.results.map((row) => ({
      id: String(row.id ?? ""),
      title: String(row.title ?? ""),
      status: String(row.status ?? ""),
      updated_at: String(row.updated_at ?? "")
    })),
    generated_at: new Date().toISOString()
  };
}

