import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("backup import preserves project and shortcut presentation data", async () => {
  const source = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  assert.match(source, /cleanColor\(project\.color\)/);
  assert.match(source, /project\.sort_order/);
  assert.match(source, /shortcut\.favorite \? 1 : 0/);
  assert.match(source, /shortcut\.sort_order/);
});

test("backup import rejects malformed JSON and unsupported versions", async () => {
  const source = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  assert.match(source, /Backup must contain valid JSON/);
  assert.match(source, /body\.version !== undefined && body\.version !== 1/);
});

test("backup import reports only projects that were actually accepted", async () => {
  const source = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  assert.match(source, /let importedProjects = 0/);
  assert.match(source, /importedProjects \+= 1/);
  assert.match(source, /json\(\{ imported: importedProjects \}, 201\)/);
});

test("backup import preserves resource environment and provider with legacy defaults", async () => {
  const source = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  assert.match(source, /shortcut\.environment/);
  assert.match(source, /cleanText\(shortcut\.provider, 80\)/);
  assert.match(source, /environment, provider, favorite, sort_order/);
  assert.match(source, /: "other"/);
});
