import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";

class SQLiteD1 {
  constructor(database) { this.database = database; }
  prepare(sql) {
    const database = this.database;
    let values = [];
    return {
      bind(...args) { values = args; return this; },
      first() { return database.prepare(sql).get(...values) ?? null; },
      all() { return { results: database.prepare(sql).all(...values) }; },
      run() {
        const result = database.prepare(sql).run(...values);
        return { success: true, meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
      }
    };
  }
  async batch(statements) {
    const results = [];
    this.database.exec("BEGIN");
    try {
      for (const statement of statements) results.push(await statement.run());
      this.database.exec("COMMIT");
      return results;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}

let handleApiPromise;
async function loadHandleApi() {
  if (!handleApiPromise) {
    handleApiPromise = (async () => {
      const result = await build({
        entryPoints: [new URL("../src/api.ts", import.meta.url).pathname],
        bundle: true, platform: "node", format: "esm", target: "node22",
        write: false, logLevel: "silent"
      });
      return import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].text).toString("base64"));
    })();
  }
  return handleApiPromise;
}

async function setup() {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  const directory = new URL("../migrations/", import.meta.url);
  const names = (await readdir(directory)).filter((name) => /^\\d{4}_[a-z0-9_]+\\.sql$/.test(name)).sort();
  for (const name of names) database.exec(await readFile(new URL(name, directory), "utf8"));
  database.prepare(
    "INSERT INTO conversations (id, owner_id, title, status, created_by) VALUES (?, ?, ?, 'active', ?)"
  ).run("conversation-b", "owner-b", "Owner B private conversation", "owner-b");
  database.prepare(
    "INSERT INTO conversation_participants (id, owner_id, conversation_id, participant_type, participant_id, participant_role) VALUES (?, ?, ?, 'owner', ?, 'owner')"
  ).run("participant-b", "owner-b", "conversation-b", "owner-b");
  database.prepare(
    "INSERT INTO messages (id, owner_id, conversation_id, sender_type, sender_id, body) VALUES (?, ?, ?, 'owner', ?, ?)"
  ).run("message-b", "owner-b", "conversation-b", "owner-b", "Owner B confidential message");
  return { database, env: { DB: new SQLiteD1(database) } };
}

const jsonRequest = (url, method, body) => new Request(url, {
  method,
  headers: { "Content-Type": "application/json", Origin: new URL(url).origin },
  body: JSON.stringify(body)
});

test("Messenger API denies cross-owner conversation reads, messages, events, and mutations", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const list = await handleApi(new Request(base + "/api/conversations"), env, "owner-a");
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).conversations, []);

    for (const suffix of ["/messages", "/events"]) {
      const response = await handleApi(new Request(base + "/api/conversations/conversation-b" + suffix), env, "owner-a");
      assert.equal(response.status, 404);
    }

    const send = await handleApi(jsonRequest(base + "/api/conversations/conversation-b/messages", "POST", {
      body: "Unauthorized message"
    }), env, "owner-a");
    assert.equal(send.status, 400);

    const markRead = await handleApi(jsonRequest(base + "/api/conversations/conversation-b/read", "POST", {}), env, "owner-a");
    assert.equal(markRead.status, 404);

    const archive = await handleApi(jsonRequest(base + "/api/conversations/conversation-b", "PATCH", {
      status: "archived"
    }), env, "owner-a");
    assert.equal(archive.status, 404);

    assert.equal(database.prepare("SELECT status FROM conversations WHERE id = 'conversation-b'").get().status, "active");
    assert.equal(database.prepare("SELECT body FROM messages WHERE id = 'message-b'").get().body, "Owner B confidential message");
    assert.equal(database.prepare("SELECT last_read_at FROM conversation_participants WHERE id = 'participant-b'").get().last_read_at, null);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM messages WHERE owner_id = 'owner-a'").get().total, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM conversation_events WHERE owner_id = 'owner-a'").get().total, 0);
  } finally {
    database.close();
  }
});
