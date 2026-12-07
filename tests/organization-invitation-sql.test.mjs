import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

test("organization invitation acceptance lookup uses valid SQLite expiry syntax and rejects expired or suspended invitations", async () => {
  const service = await readFile(new URL("../src/operations/organization-invitation-service.ts", import.meta.url), "utf8");
  const migration = await readFile(new URL("../migrations/0027_organization_tenant_identity.sql", import.meta.url), "utf8");
  const match = service.match(/const invitation = await env\.DB\.prepare\(\s*"([^"]+)"\s*\)/);
  assert.ok(match, "acceptance lookup SQL must remain discoverable in the invitation service");
  const lookupSql = match[1];

  const db = new DatabaseSync(":memory:");
  try {
    db.exec(migration);
    const now = Date.now();
    const future = new Date(now + 60 * 60 * 1000).toISOString();
    const past = new Date(now - 60 * 60 * 1000).toISOString();
    for (const [id, status] of [
      ["organization-active-0001", "active"],
      ["organization-suspended-01", "suspended"]
    ]) {
      db.prepare("INSERT INTO organizations (id, display_name, status, created_by_subject) VALUES (?, ?, ?, ?)").run(id, id, status, "owner-subject");
    }

    const insert = db.prepare("INSERT INTO organization_invitations (id, organization_id, invitee_email_sha256, token_sha256, role, status, invited_by_subject, expires_at) VALUES (?, ?, ?, ?, 'viewer', 'pending', ?, ?)");
    insert.run("invite-active-000001", "organization-active-0001", "a".repeat(64), "1".repeat(64), "owner-subject", future);
    insert.run("invite-expired-00001", "organization-active-0001", "b".repeat(64), "2".repeat(64), "owner-subject", past);
    insert.run("invite-suspended-001", "organization-suspended-01", "c".repeat(64), "3".repeat(64), "owner-subject", future);

    const active = db.prepare(lookupSql).get("1".repeat(64), "a".repeat(64));
    assert.equal(active?.id, "invite-active-000001");
    assert.equal(db.prepare(lookupSql).get("2".repeat(64), "b".repeat(64)), undefined);
    assert.equal(db.prepare(lookupSql).get("3".repeat(64), "c".repeat(64)), undefined);
  } finally {
    db.close();
  }
});
