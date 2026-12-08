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
 * A database trigger creates the owner membership and audit event atomically
 * with the organization row.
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

    const result = await env.DB.prepare(
      "INSERT INTO organizations (id, display_name, status, created_by_subject) SELECT ?, ?, 'active', ? WHERE NOT EXISTS (SELECT 1 FROM organizations)"
    ).bind(WORKSPACE_ID, "XûQ Central Command Center", authenticatedSubject).run();

    if (Number(result.meta?.changes ?? 0) === 1) {
      return { status: "created", organization_id: WORKSPACE_ID };
    }

    const after = await env.DB.prepare(
      "SELECT id FROM organizations LIMIT 1"
    ).first<{ id: string }>();
    return after ? { status: "already_initialized" } : { status: "unavailable" };
  } catch {
    try {
      const after = await env.DB.prepare(
        "SELECT id FROM organizations LIMIT 1"
      ).first<{ id: string }>();
      return after ? { status: "already_initialized" } : { status: "unavailable" };
    } catch {
      return { status: "unavailable" };
    }
  }
}
