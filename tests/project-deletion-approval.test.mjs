import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("project deletion requires same-origin JSON and a separate exact-target active Owner approval", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const authorization = await readFile(new URL("../src/operations/control-plane-authorization.ts", import.meta.url), "utf8");
  assert.match(api, /import \{ authorizeControlPlaneChange, authorizeProjectDeletion \}/);
  const route = api.slice(api.indexOf('if (projectMatch && request.method === "DELETE")'), api.indexOf('if (request.method === "POST" && path === "\/api\/shortcuts")'));
  assert.match(route, /isSameOriginJson\(request, url\)/);
  assert.match(route, /actorRole/);
  assert.match(route, /X-Action-Approval-Id/);
  assert.match(route, /authorizeProjectDeletion\(env/);
  assert.match(route, /DELETE FROM projects WHERE id = \? AND owner_id = \?/);
  assert.match(route, /INSERT INTO admin_audit_events/);
  assert.match(route, /project\.deleted/);
  assert.match(authorization, /input\.actorRole !== "owner"/);
  assert.match(authorization, /action: "project\.delete"/);
  assert.match(authorization, /targetType: "project"/);
  assert.match(authorization, /targetId: input\.projectId/);
  assert.match(authorization, /risk: "destructive"/);
  assert.match(authorization, /consumeActionApproval/);
});

test("project deletion UI requests destructive approval before sending the DELETE", async () => {
  const frontend = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  const approvalHelper = frontend.slice(frontend.indexOf("const approvalHeadersFor"), frontend.indexOf("const filterApprovals"));
  assert.match(approvalHelper, /options\.riskLevel \|\| "sensitive"/);
  assert.match(approvalHelper, /approvalRequest\.risk_level = requiredRisk/);
  assert.match(approvalHelper, /if \(options\.createIfMissing === true\)/);
  assert.match(frontend, /approvalHeadersFor\("project\.delete", "project", project\.id/);
  assert.match(frontend, /riskLevel: "destructive"/);
  assert.match(frontend, /A different active workspace Owner must approve it before you retry deletion/);
  assert.match(frontend, /method:"DELETE",body:JSON\.stringify\(\{\}\),headers/);
});
