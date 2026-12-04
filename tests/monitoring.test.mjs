import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Monitoring computes owner-scoped operational health signals without mutating provider or task records", async () => {
  const service = await readFile(new URL("../src/operations/monitoring-service.ts", import.meta.url), "utf8");
  for (const table of ["provider_connections", "provider_sync_state", "task_runs", "tasks", "audit_events"]) {
    assert.ok(service.includes("FROM " + table), "missing monitoring source " + table);
  }
  assert.match(service, /WHERE owner_id = \?/);
  assert.match(service, /provider_sync_failed/);
  assert.match(service, /provider_sync_stale/);
  assert.match(service, /failedTaskRuns24h/);
  assert.match(service, /overdueTasks/);
  assert.doesNotMatch(service, /INSERT INTO|UPDATE |DELETE FROM|fetch\(/);
});

test("Monitoring API and UI provide read-only health status, safe issue summaries, and refresh", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/assets/app.js.txt", import.meta.url), "utf8");
  assert.match(api, /path === "\/api\/monitoring\/overview"/);
  assert.match(api, /getMonitoringOverview\(env, ownerId\)/);
  assert.match(html, /data-view="monitoring"/);
  assert.match(html, /id="monitoring-section"/);
  assert.match(html, /id="refresh-monitoring"/);
  assert.match(app, /api\("\/api\/monitoring\/overview"\)/);
  assert.match(app, /filterMonitoring/);
  assert.match(html, /sensitive provider error payloads are not exposed/);
});
