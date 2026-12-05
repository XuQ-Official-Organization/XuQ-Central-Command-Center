import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFile } from "node:fs/promises";

const loadService = async (path) => {
  const source = await readFile(new URL("../" + path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
};

const missingOwnerRecordDb = () => {
  const queries = [];
  return {
    queries,
    prepare(sql) {
      return {
        bind(...values) {
          queries.push({ sql, values });
          return {
            async first() { return null; },
            async all() { return { results: [] }; },
            async run() { return { meta: { changes: 0 } }; }
          };
        }
      };
    },
    async batch() { throw new Error("A foreign-owner lookup must not reach a write batch."); }
  };
};

test("AI Office status mutation treats a foreign-owner office identifier as not found", async () => {
  const service = await loadService("src/operations/ai-office-service.ts");
  const DB = missingOwnerRecordDb();
  const result = await service.updateAIOfficeStatus({ DB }, "owner-b", "owner-b", "office-owned-by-a", "paused");
  assert.equal(result, null);
  assert.equal(DB.queries.length, 1);
  assert.match(DB.queries[0].sql, /WHERE id = \? AND owner_id = \?/);
  assert.deepEqual(DB.queries[0].values, ["office-owned-by-a", "owner-b"]);
});

test("AI Office resource linking rejects a foreign-owner office before any resource lookup or write", async () => {
  const service = await loadService("src/operations/ai-office-service.ts");
  const DB = missingOwnerRecordDb();
  await assert.rejects(
    service.linkAIOfficeResource({ DB }, "owner-b", "owner-b", "office-owned-by-a", "task", "task-owned-by-a"),
    /ai_office_not_found/
  );
  assert.equal(DB.queries.length, 1);
  assert.match(DB.queries[0].sql, /WHERE id = \? AND owner_id = \?/);
  assert.deepEqual(DB.queries[0].values, ["office-owned-by-a", "owner-b"]);
});

test("AI Office handoff creation rejects foreign office and task identifiers before insert", async () => {
  const service = await loadService("src/operations/ai-office-service.ts");
  const DB = missingOwnerRecordDb();
  await assert.rejects(
    service.createAIOfficeHandoff({ DB }, "owner-b", "owner-b", "source-a", "target-b", "task-a"),
    /ai_office_handoff_target_not_found/
  );
  assert.equal(DB.queries.length, 3);
  for (const query of DB.queries) {
    assert.match(query.sql, /WHERE id = \? AND owner_id = \?/);
    assert.equal(query.values.at(-1), "owner-b");
  }
});

test("Messenger refuses to append a message to a conversation owned by another tenant", async () => {
  const service = await loadService("src/operations/messenger-service.ts");
  const DB = missingOwnerRecordDb();
  await assert.rejects(
    service.sendConversationMessage({ DB }, "owner-b", "owner-b", "conversation-owned-by-a", "unauthorized message"),
    /conversation_not_found/
  );
  assert.equal(DB.queries.length, 1);
  assert.match(DB.queries[0].sql, /WHERE id = \? AND owner_id = \?/);
  assert.deepEqual(DB.queries[0].values, ["conversation-owned-by-a", "owner-b"]);
});

test("Knowledge update cannot read or mutate a document owned by another tenant", async () => {
  const service = await loadService("src/operations/knowledge-service.ts");
  const DB = missingOwnerRecordDb();
  const result = await service.updateKnowledgeDocument({ DB }, "owner-b", "owner-b", "document-owned-by-a", { title: "Attempted change" });
  assert.equal(result, null);
  assert.equal(DB.queries.length, 1);
  assert.match(DB.queries[0].sql, /WHERE id = \? AND owner_id = \?/);
  assert.deepEqual(DB.queries[0].values, ["document-owned-by-a", "owner-b"]);
});
