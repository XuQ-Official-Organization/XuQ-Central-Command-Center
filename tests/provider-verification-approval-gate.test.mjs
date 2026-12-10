import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const compile = async (path) => {
  const source = await readFile(new URL("../" + path, import.meta.url), "utf8");
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 }
  }).outputText;
};
const dataUrl = (source) => "data:text/javascript;base64," + Buffer.from(source).toString("base64");

const policyUrl = dataUrl(await compile("src/operations/action-policy.ts"));
const gateUrl = dataUrl(await compile("src/operations/action-execution-gate.ts"));
const approvalSource = await compile("src/operations/approval-service.ts");
const approvalUrl = dataUrl(approvalSource);
const controlSource = (await compile("src/operations/control-plane-authorization.ts"))
  .replace(/from ["']\.\/approval-service["']/, "from " + JSON.stringify(approvalUrl))
  .replace(/from ["']\.\/action-execution-gate["']/, "from " + JSON.stringify(gateUrl))
  .replace(/from ["']\.\/action-policy["']/, "from " + JSON.stringify(policyUrl));
const { authorizeControlPlaneChange } = await import(dataUrl(controlSource));

const NOW = Date.parse("2026-12-10T12:00:00.000Z");
const makeFixture = ({ approverId = "owner-2", activeOwners = ["owner-1", "owner-2"] } = {}) => {
  const approval = {
    id: "approval-verify-1",
    owner_id: "workspace-1",
    requester_id: "owner-1",
    approver_id: approverId,
    action: "ai_provider.connection.verify",
    target_type: "ai_provider_connection",
    target_id: "connection-1",
    risk_level: "sensitive",
    environment: "other",
    decided_at: new Date(NOW - 60_000).toISOString(),
    expires_at: new Date(NOW + 600_000).toISOString(),
    consumed_at: null,
    status: "approved"
  };
  const owners = new Set(activeOwners);
  const calls = [];
  const env = {
    DB: {
      prepare(sql) {
        return {
          sql,
          values: [],
          bind(...values) { this.values = values; return this; },
          async first() {
            calls.push({ kind: "first", sql: this.sql, values: this.values });
            if (this.sql.includes("FROM organization_memberships")) {
              return this.values[0] === "workspace-1" && owners.has(this.values[1]) ? { allowed: 1 } : null;
            }
            if (this.sql.includes("FROM action_approvals")) {
              const [id, ownerId, requesterId, actionName, targetType, targetId, risk, environment, expiresAfter] = this.values;
              const exact = approval.id === id && approval.owner_id === ownerId &&
                approval.requester_id === requesterId && approval.action === actionName &&
                approval.target_type === targetType && approval.target_id === targetId &&
                approval.risk_level === risk && approval.environment === environment &&
                approval.status === "approved" && approval.consumed_at === null &&
                approval.expires_at > expiresAfter && approval.approver_id !== approval.requester_id;
              return exact ? { ...approval } : null;
            }
            return null;
          },
          async run() {
            calls.push({ kind: "run", sql: this.sql, values: this.values });
            if (!this.sql.includes("UPDATE action_approvals SET status = 'consumed'")) {
              return { meta: { changes: 0 } };
            }
            const [consumedAt, consumedBy, id, ownerId, requesterId, approvedBy, actionName, targetType, targetId, risk, environment, expiresAfter] = this.values;
            const exact = approval.id === id && approval.owner_id === ownerId &&
              approval.requester_id === requesterId && approval.approver_id === approvedBy &&
              approval.action === actionName && approval.target_type === targetType &&
              approval.target_id === targetId && approval.risk_level === risk &&
              approval.environment === environment && approval.status === "approved" &&
              approval.consumed_at === null && approval.expires_at > expiresAfter &&
              owners.has(approvedBy) && consumedBy === requesterId;
            if (!exact) return { meta: { changes: 0 } };
            approval.status = "consumed";
            approval.consumed_at = consumedAt;
            approval.consumed_by = consumedBy;
            return { meta: { changes: 1 } };
          }
        };
      }
    }
  };
  return { env, approval, calls };
};

const request = (env, overrides = {}) => authorizeControlPlaneChange(env, {
  ownerId: "workspace-1",
  actorId: "owner-1",
  actorRole: "owner",
  action: "ai_provider.connection.verify",
  targetType: "ai_provider_connection",
  targetId: "connection-1",
  approvalId: "approval-verify-1",
  now: NOW,
  ...overrides
});

test("metadata verification approval requires a distinct active Owner and the exact action and connection", async () => {
  const f = makeFixture();
  const result = await request(f.env);
  assert.deepEqual(result, { allowed: true, reasonCode: "allowed_approved_action" });
  assert.equal(f.approval.status, "consumed");
  assert.equal(f.approval.consumed_by, "owner-1");
  assert.ok(f.calls.some((call) => call.sql.includes("approver_id <> requester_id")));

  const inactiveApprover = makeFixture({ activeOwners: ["owner-1"] });
  assert.deepEqual(await request(inactiveApprover.env), {
    allowed: false,
    reasonCode: "explicit_approval_required"
  });

  const wrongTarget = makeFixture();
  assert.deepEqual(await request(wrongTarget.env, { targetId: "another-connection" }), {
    allowed: false,
    reasonCode: "explicit_approval_required"
  });

  const wrongAction = makeFixture();
  assert.deepEqual(await request(wrongAction.env, { action: "ai_provider.credential.revoke" }), {
    allowed: false,
    reasonCode: "explicit_approval_required"
  });
});

test("metadata verification approval cannot be replayed after successful consumption", async () => {
  const f = makeFixture();
  assert.equal((await request(f.env)).allowed, true);
  assert.deepEqual(await request(f.env), {
    allowed: false,
    reasonCode: "explicit_approval_required"
  });
  assert.equal(f.calls.filter((call) => call.kind === "run").length, 2);
});

test("concurrent metadata verification requests consume one approval at most once", async () => {
  const f = makeFixture();
  const results = await Promise.all([request(f.env), request(f.env)]);
  assert.equal(results.filter((result) => result.allowed).length, 1);
  assert.equal(results.filter((result) => !result.allowed).length, 1);
  assert.equal(f.approval.status, "consumed");
  assert.equal(f.calls.filter((call) => call.kind === "run").length, 2);
});

test("same-Owner approval cannot authorize sensitive metadata verification", async () => {
  const f = makeFixture({ approverId: "owner-1" });
  assert.deepEqual(await request(f.env), {
    allowed: false,
    reasonCode: "explicit_approval_required"
  });
  assert.equal(f.approval.status, "approved");
  assert.equal(f.calls.some((call) => call.kind === "run"), false);
});
