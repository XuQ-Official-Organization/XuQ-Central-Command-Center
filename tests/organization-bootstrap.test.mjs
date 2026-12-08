import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
const migration = await readFile(new URL("../migrations/0027_organization_tenant_identity.sql", import.meta.url), "utf8");
const source = await readFile(new URL("../src/operations/organization-bootstrap-service.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const service = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
test("migration atomically creates the canonical workspace, initial owner, and audit event", () => {
 const db = new DatabaseSync(":memory:"); db.exec(migration);
 db.prepare("INSERT INTO organizations (id, display_name, status, created_by_subject) VALUES (?, ?, 'active', ?)").run("xuq-central-command-center", "XûQ Central Command Center", "access-sub-initial-owner");
 const membership = db.prepare("SELECT role, status FROM organization_memberships WHERE organization_id = ? AND subject_id = ?").get("xuq-central-command-center", "access-sub-initial-owner");
 const audit = db.prepare("SELECT event_type, actor_subject FROM organization_audit_events WHERE organization_id = ?").get("xuq-central-command-center");
 assert.deepEqual({ ...membership }, { role: "owner", status: "active" });
 assert.deepEqual({ ...audit }, { event_type: "organization.workspace.bootstrapped", actor_subject: "access-sub-initial-owner" });
 db.prepare("INSERT INTO organizations (id, display_name, status, created_by_subject) VALUES (?, ?, 'active', ?)").run("another-workspace-id", "Another organization fixture", "other-subject");
 assert.equal(db.prepare("SELECT COUNT(*) AS count FROM organization_memberships WHERE organization_id = ?").get("another-workspace-id").count, 0);
 assert.equal(db.prepare("SELECT COUNT(*) AS count FROM organizations").get().count, 2); db.close();
});
test("bootstrap rejects a subject other than the configured Access subject without querying D1", async () => {
 let queried = false; const env = { ORGANIZATION_BOOTSTRAP_OWNER_SUBJECT: "trusted-access-subject", DB: { prepare() { queried = true; throw new Error("unexpected query"); } } };
 assert.deepEqual(await service.bootstrapXuqOrganization(env, "untrusted-access-subject"), { status: "not_authorized" }); assert.equal(queried, false);
});
test("bootstrap does not accept an email address as owner identity", async () => {
 const env = { ORGANIZATION_BOOTSTRAP_OWNER_SUBJECT: "trusted-access-subject", DB: { prepare() { throw new Error("unexpected query"); } } };
 assert.deepEqual(await service.bootstrapXuqOrganization(env, "owner@example.com"), { status: "not_authorized" });
});
test("bootstrap fails closed when no initial-owner subject is configured", async () => {
 const env = { DB: { prepare() { throw new Error("unexpected query"); } } };
 assert.deepEqual(await service.bootstrapXuqOrganization(env, "some-access-subject"), { status: "not_authorized" });
});

test("bootstrap service creates the canonical workspace only for the configured Access subject", async () => {
  const statements = [];
  const env = {
    ORGANIZATION_BOOTSTRAP_OWNER_SUBJECT: "trusted-access-subject",
    DB: {
      prepare(sql) {
        return {
          bind(...values) {
            statements.push({ sql, values });
            return {
              async first() { return null; },
              async run() { return { meta: { changes: 1 } }; }
            };
          }
        };
      }
    }
  };
  assert.deepEqual(await service.bootstrapXuqOrganization(env, "trusted-access-subject"), {
    status: "created",
    organization_id: "xuq-central-command-center"
  });
  assert.equal(statements.length, 2);
  assert.match(statements[1].sql, /WHERE NOT EXISTS \(SELECT 1 FROM organizations WHERE id = \?/);
  assert.equal(statements[1].values[0], "xuq-central-command-center");
  assert.equal(statements[1].values[3], "xuq-central-command-center");
});

test("Organization UI exposes an explicit bootstrap action and never invokes it automatically", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(html, /id="organization-bootstrap-panel"[^>]*hidden/);
  assert.match(html, /id="organization-bootstrap-button"/);
  assert.match(app, /if \(!memberships\.length\) \{[\s\S]*?organization-bootstrap-panel"\)\.hidden = false/);
  assert.match(app, /window\.confirm\([\s\S]*?Initialize the single private XûQ Central Command Center workspace/);
  assert.match(app, /api\("\/api\/organization\/bootstrap", \{ method: "POST"/);
  assert.doesNotMatch(app, /api\("\/api\/organization\/bootstrap"\)/);
});
