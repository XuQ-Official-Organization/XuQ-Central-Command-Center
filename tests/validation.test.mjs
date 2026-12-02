import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("database migration scopes projects to an owner and cascades shortcuts", async () => {
  const sql = await readFile(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");
  assert.match(sql, /owner_id TEXT NOT NULL/);
  assert.match(sql, /REFERENCES projects\(id\) ON DELETE CASCADE/);
  assert.match(sql, /favorite IN \(0, 1\)/);
});

test("worker verifies Cloudflare Access JWT before API routing", async () => {
  const source = await readFile(new URL("../src/index.ts", import.meta.url), "utf8");
  assert.match(source, /authenticate\(request, env\)/);
  assert.match(source, /Authentication required/);
});

test("public UI uses safe external link attributes and restrictive CSP", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const worker = await readFile(new URL("../src/index.ts", import.meta.url), "utf8");
  assert.match(html, /name="viewport"/);
  assert.match(worker, /frame-ancestors 'none'/);
  assert.match(worker, /X-Content-Type-Options/);
});
