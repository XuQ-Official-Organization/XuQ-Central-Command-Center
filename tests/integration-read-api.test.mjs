

test("integration read APIs expose provider catalog and owner-scoped connection metadata without credentials", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  assert.match(api, /path === "\/api\/providers"/);
  assert.match(api, /listProviderDefinitions\(\)/);
  assert.match(api, /path === "\/api\/provider-connections"/);
  assert.match(api, /FROM provider_connections WHERE owner_id = \?/);
  assert.doesNotMatch(api, /SELECT[^\n]*credential_ref/);
  assert.doesNotMatch(api, /SELECT[^\n]*access_token|SELECT[^\n]*refresh_token/i);
});

test("resource inventory read API enforces owner scope, safe filters, and bounded pagination", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  assert.match(api, /path === "\/api\/resources"/);
  assert.match(api, /r\.owner_id = \?/);
  assert.match(api, /Math\.min\(Math\.max\(limitValue, 1\), 100\)/);
  assert.match(api, /next_offset/);
  assert.match(api, /workspace_id/);
});

test("provider sync and audit APIs are owner-scoped and do not return audit detail payloads", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  assert.match(api, /path === "\/api\/provider-sync-state"/);
  assert.match(api, /s\.owner_id = \?/);
  assert.match(api, /path === "\/api\/audit-events"/);
  assert.match(api, /FROM audit_events WHERE owner_id = \?/);
  assert.match(api, /LIMIT 50/);
  assert.doesNotMatch(api, /SELECT[^\n]*details_json/);
});
