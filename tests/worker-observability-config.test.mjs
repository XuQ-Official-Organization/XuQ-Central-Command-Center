import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Worker observability redacts request query strings", async () => {
  const config = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");
  const section = config.match(/^\[observability\]\s*\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m)?.[1] ?? "";
  assert.match(section, /^\s*enabled\s*=\s*true\s*$/m, "Worker logs must remain enabled");
  assert.match(section, /^\s*redact_query_string\s*=\s*true\s*$/m,
    "request query strings must not be retained in Worker logs or traces");
});
