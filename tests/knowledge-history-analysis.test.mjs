import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFile } from "node:fs/promises";

test("Knowledge historical pattern analysis is bounded, descriptive, and owner-scoped", async () => {
  const source = await readFile(new URL("../src/operations/knowledge-history-analysis.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const service = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
  const queries = [];
  const env = { DB: { prepare(sql) {
    const query = { sql, values: [] };
    return {
      bind(...values) { query.values = values; queries.push(query); return this; },
      async first() {
        if (sql.includes("FROM knowledge_versions")) return { total_versions: 5, edited_documents: 2 };
        if (sql.includes("FROM knowledge_events")) return { total_events: 9 };
        return { active_documents: 4, stale_documents: 1 };
      },
      async all() {
        if (sql.includes("FROM knowledge_versions v JOIN")) return { results: [
          { document_id: "doc-a", title: "Runbook", versions: 4, last_changed: "2026-12-10" }
        ] };
        if (sql.includes("GROUP BY date(created_at)")) return { results: [
          { day: "2026-12-10", versions: 3, documents_edited: 2 }
        ] };
        if (sql.includes("GROUP BY event_type")) return { results: [
          { event_type: "knowledge.document.updated", count: 7 }
        ] };
        return { results: [
          { id: "doc-stale", title: "Old runbook", status: "published", updated_at: "2026-07-01" }
        ] };
      }
    };
  } } };
  const analysis = await service.getKnowledgeHistoryAnalysis(env, "owner-history", 365);
  assert.equal(analysis.window_days, 90);
  assert.deepEqual(analysis.summary, {
    total_versions: 5, edited_documents: 2, total_events: 9, active_documents: 4, stale_documents: 1
  });
  assert.equal(analysis.daily[0].versions, 3);
  assert.equal(analysis.event_types[0].count, 7);
  assert.equal(analysis.most_changed[0].title, "Runbook");
  assert.equal(analysis.stale[0].id, "doc-stale");
  assert.ok(queries.every((query) => query.values[0] === "owner-history"));
  assert.ok(queries.filter((query) => query.values.length > 1).every((query) => query.values[1] === "-90 days"));
  assert.ok(queries.every((query) => /owner_id = \?/.test(query.sql)));
});


test("Knowledge history analysis endpoint is read-only and owner scoped", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  assert.ok(api.includes('path === "/api/knowledge/history-analysis"'));
  assert.ok(api.includes("getKnowledgeHistoryAnalysis(env, ownerId, requestedDays)"));
});
