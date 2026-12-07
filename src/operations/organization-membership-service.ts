import type { Env } from "../types";

export type OrganizationRole = "owner" | "administrator" | "operator" | "viewer";
export type OrganizationPermission = "organization:read" | "organization:operate" | "organization:administer" | "organization:own";

export interface ActiveOrganizationMembership {
  organization_id: string;
  organization_name: string;
  subject_id: string;
  role: OrganizationRole;
  membership_status: "active";
  organization_status: "active";
}

const ROLE_PERMISSIONS: Record<OrganizationRole, readonly OrganizationPermission[]> = {
  owner: ["organization:read", "organization:operate", "organization:administer", "organization:own"],
  administrator: ["organization:read", "organization:operate", "organization:administer"],
  operator: ["organization:read", "organization:operate"],
  viewer: ["organization:read"]
};

/**
 * Resolve membership only from the verified Access subject supplied by the
 * authentication boundary. Never accept a browser-supplied subject identifier.
 * Suspended organizations and all non-active memberships fail closed.
 */
export async function resolveActiveOrganizationMembership(
  env: Env,
  organizationId: string,
  authenticatedSubjectId: string
): Promise<ActiveOrganizationMembership | null> {
  if (!organizationId || organizationId.length > 80 ||
      !authenticatedSubjectId || authenticatedSubjectId.length > 255) return null;

  const row = await env.DB.prepare(
    "SELECT o.id AS organization_id, o.display_name AS organization_name, o.status AS organization_status, m.subject_id, m.role, m.status AS membership_status FROM organizations o JOIN organization_memberships m ON m.organization_id = o.id WHERE o.id = ? AND m.subject_id = ? LIMIT 1"
  ).bind(organizationId, authenticatedSubjectId).first<{
    organization_id: string;
    organization_name: string;
    organization_status: string;
    subject_id: string;
    role: string;
    membership_status: string;
  }>();

  if (!row || row.organization_status !== "active" || row.membership_status !== "active" ||
      !Object.hasOwn(ROLE_PERMISSIONS, row.role)) return null;

  return {
    organization_id: row.organization_id,
    organization_name: row.organization_name,
    subject_id: row.subject_id,
    role: row.role as OrganizationRole,
    membership_status: "active",
    organization_status: "active"
  };
}

export function organizationRoleAllows(
  role: OrganizationRole,
  permission: OrganizationPermission
): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

/** Resolve and authorize in one fail-closed operation for future tenant routes. */
export async function authorizeOrganizationPermission(
  env: Env,
  organizationId: string,
  authenticatedSubjectId: string,
  permission: OrganizationPermission
): Promise<ActiveOrganizationMembership | null> {
  const membership = await resolveActiveOrganizationMembership(env, organizationId, authenticatedSubjectId);
  if (!membership || !organizationRoleAllows(membership.role, permission)) return null;
  return membership;
}
