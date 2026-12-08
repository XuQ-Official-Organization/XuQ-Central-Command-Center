import type { Env } from "../types";

const WORKSPACE_ID = "xuq-central-command-center";

export type OrganizationBootstrapResult =
  | { status: "created"; organization_id: string }
  | { status: "already_initialized" }
  | { status: "not_authorized" }
  | { status: "unavailable" };

/**
 * One-time, fail-closed bootstrap for the single XûQ workspace.
 * The configured subject must be copied from a verified Cloudflare Access
 * identity after an owner-controlled setup process; email is never accepted.
 */
export async function bootstrapXuqOrganization(
  env: Env,
  authenticatedSubject: string
): Promise<OrganizationBootstrapResult> {
  const configuredSubject = env.ORGANIZATION_BOOTSTRAP_OWNER_SUBJECT?.trim();
  if (!configuredSubject || configuredSubject.length > 255 ||
      !authenticatedSubject || authenticatedSubject !== configuredSubject) {
    return { status: "not_authorized" };
  }

  try {
    const existing = await env.DB.prepare(
      "SELECT id FROM organizations LIMIT 1"
    ).first<{ id: string }>();
    if (existing) return { status: "already_initialized" };

    const auditId = crypto.randomUUID();
    const results = await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO organizations (id, display_name, status, created_by_subject) SELECT ?, ?, 'active', ? WHERE NOT EXISTS (SELECT 1 FROM organizations)"
      ).bind(WORKSPACE_ID, "XûQ Central Command Center", authenticatedSubject),
      env.DB.prepare(
        "INSERT INTO organization_memberships (organization_id, subject_id, role, status, joined_at) SELECT ?, ?, 'owner', 'active', CURRENT_TIMESTAMP WHERE changes() = 1 AND EXISTS (SELECT 1 FROM organizations WHERE id = ? AND created_by_subject = ?)"
      ).bind(WORKSPACE_ID, authenticatedSubject, WORKSPACE_ID, authenticatedSubject),
      env.DB.prepare(
        "INSERT INTO organization_audit_events (id, organization_id, actor_subject, event_type, details_json) SELECT ?, ?, ?, 'organization.workspace.bootstrapped', ? WHERE changes() = 1 AND EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = ? AND subject_id = ? AND role = 'owner' AND status = 'active')"
      ).bind(auditId, WORKSPACE_ID, authenticatedSubject, JSON.stringify({ bootstrap: "one-time", workspace: "XûQ Central Command Center" }), WORKSPACE_ID, authenticatedSubject)
    ]);

    const created = Number(results[0]?.meta?.changes ?? 0) === 1;
    const ownerCreated = Number(results[1]?.meta?.changes ?? 0) === 1;
    const auditCreated = Number(results[2]?.meta?.changes ?? 0) === 1;
    if (!created && !ownerCreated && !auditCreated) return { status: "already_initialized" };
    if (!created || !ownerCreated || !auditCreated) return { status: "unavailable" };
    return { status: "created", organization_id: WORKSPACE_ID };
  } catch {
    return { status: "unavailable" };
  }
}
