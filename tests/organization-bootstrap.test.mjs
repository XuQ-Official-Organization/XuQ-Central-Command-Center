import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const migration = await readFile(new URL("../migrations/0027_organization_tenant_identity.sql", import.meta.url), "utf8");
const source = await readFile(new URL("../src/operations/organization-bootstrap-service.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
}).outputText;
const service = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));

test("organization bootstrap migration creates exactly one workspace and its first owner atomically", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(migration);
  db.prepare("INSERT INTO organizations (id, display_name, status, created_by_subject) VALUES (?, ?, 'active', ?)").run(
    "xuq-central-command-center", "XûQ Central Command Center", "access-sub-initial-owner"
  );
  const membership = db.prepare("SELECT role, status FROM organization_memberships WHERE organization_id = ? AND subject_id = ?").get(
    "xuq-central-command-center", "access-sub-initial-owner"
  );
  const audit = db.prepare("SELECT event_type, actor_subject FROM organization_audit_events WHERE organization_id = ?").get(
    "xuq-central-command-center"
  );
  assert.deepEqual(membership, { role: "owner", status: "active" });
  assert.deepEqual(audit, {
    event_type: "organization.workspace.bootstrapped",
    actor_subject: "access-sub-initial-owner"
  });
  assert.throws(() => db.prepare("INSERT INTO organizations (id, display_name, status, created_by_subject) VALUES (?, ?, 'active', ?)").run(
    "another-workspace-id", "Another workspace", "other-subject"
  ));
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM organizations").get().count, 1);
  db.close();
});

test("bootstrap rejects any subject other than the configured Access subject without querying D1", async () => {
  let queried = false;
  const env = {
    ORGANIZATION_BOOTSTRAP_OWNER_SUBJECT: "trusted-access-subject",
    DB: { prepare() { queried = true; throw new Error("unexpected query"); } }
  };
  const result = await service.bootstrapXuqOrganization(env, "untrusted-access-subject");
  assert.deepEqual(result, { status: "not_authorized" });
  assert.equal(queried, false);
});

test("bootstrap does not treat an email address as an owner identity", async () => {
  const env = {
    ORGANIZATION_BOOTSTRAP_OWNER_SUBJECT: "trusted-access-subject",
    DB: { prepare() { throw new Error("unexpected query"); } }
  };
  const result = await service.bootstrapXuqOrganization(env, "owner@example.com");
  assert.deepEqual(result, { status: "not_authorized" });
});

test("bootstrap fails closed when no initial-owner subject is configured", async () => {
  const env = { DB: { prepare() { throw new Error("unexpected query"); } } };
  const result = await service.bootstrapXuqOrganization(env, "some-access-subject");
  assert.deepEqual(result, { status: "not_authorized" });
});
