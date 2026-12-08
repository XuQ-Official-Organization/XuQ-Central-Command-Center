import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const migrationDirectory = new URL("../migrations/", import.meta.url);

async function loadOrganizationSchema() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(await readFile(new URL("0027_organization_tenant_identity.sql", migrationDirectory), "utf8"));
  return db;
}

test("single-workspace migration permits the canonical workspace and rejects a second organization", async () => {
  const db = await loadOrganizationSchema();
  try {
    db.prepare("INSERT INTO organizations (id, display_name, created_by_subject) VALUES (?, ?, ?)").run(
      "xuq-central-command-center", "XûQ Central Command Center", "github:342948820"
    );
    db.exec(await readFile(new URL("0033_single_private_workspace.sql", migrationDirectory), "utf8"));

    assert.throws(
      () => db.prepare("INSERT INTO organizations (id, display_name, created_by_subject) VALUES (?, ?, ?)").run(
        "another-workspace-0001", "Another Workspace", "github:999999999"
      ),
      /UNIQUE constraint failed/
    );
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM organizations").get().count, 1);
    assert.equal(
      db.prepare("SELECT role FROM organization_memberships WHERE organization_id = ? AND subject_id = ?")
        .get("xuq-central-command-center", "github:342948820").role,
      "owner"
    );
  } finally {
    db.close();
  }
});

test("single-workspace migration fails closed when existing data contains multiple organizations", async () => {
  const db = await loadOrganizationSchema();
  try {
    db.prepare("INSERT INTO organizations (id, display_name, created_by_subject) VALUES (?, ?, ?)").run(
      "legacy-workspace-0001", "Legacy Workspace One", "legacy-owner-one"
    );
    db.prepare("INSERT INTO organizations (id, display_name, created_by_subject) VALUES (?, ?, ?)").run(
      "legacy-workspace-0002", "Legacy Workspace Two", "legacy-owner-two"
    );

    assert.throws(
      () => db.exec("CREATE UNIQUE INDEX idx_organizations_single_workspace ON organizations((1));"),
      /UNIQUE constraint failed/
    );
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM organizations").get().count, 2);
  } finally {
    db.close();
  }
});
