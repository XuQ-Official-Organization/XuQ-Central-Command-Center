import type { WorkspaceRole } from "../types";

export interface WorkspaceRouteDecision {
  allowed: boolean;
  reason: "allowed" | "read_only_role" | "administrator_required" | "owner_required";
}

const isReadMethod = (method: string): boolean =>
  ["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());

const isOwnerOnlyOperation = (method: string, path: string): boolean => {
  const verb = method.toUpperCase();
  if (path === "/api/github/installations/start" || path === "/api/github/installations/callback") return true;
  if (path === "/api/organization/bootstrap") return true;
  if (path === "/api/organization/legacy-data-migration/apply") return true;
  if (path === "/api/import" && verb !== "GET") return true;
  if (path.startsWith("/api/import/restore")) return true;
  if (/^\/api\/approvals\/[^/]+\/decision$/.test(path)) return true;
  if (path === "/api/provider-connections" && verb !== "GET") return true;
  if (/^\/api\/provider-connections\/[^/]+\/(?:check|discover)$/.test(path)) return true;
  if (/^\/api\/provider-connections\/[^/]+$/.test(path) && !isReadMethod(verb)) return true;
  if (path === "/api/provider-connections/verify" && !isReadMethod(verb)) return true;
  if (path === "/api/ai-provider-connections" && !isReadMethod(verb)) return true;
  if (path === "/api/ai-providers" && !isReadMethod(verb)) return true;
  if (/^\/api\/ai-provider-connections\/[^/]+\/credential$/.test(path)) return true;
  if (path === "/api/ai-model-profiles" && !isReadMethod(verb)) return true;
  if (path === "/api/ai-routing-profiles" && !isReadMethod(verb)) return true;
  if (path.startsWith("/api/mcp") && !isReadMethod(verb)) return true;
  if (path === "/api/credential-vault" && !isReadMethod(verb)) return true;
  if (/^\/api\/agents\/[^/]+\/(?:versions|permissions|trust-assessments|recovery-cases)$/.test(path) && !isReadMethod(verb)) return true;
  if (/^\/api\/agent-versions\/[^/]+\/restore$/.test(path) && !isReadMethod(verb)) return true;
  if (/^\/api\/agent-permissions\/[^/]+$/.test(path) && !isReadMethod(verb)) return true;
  if (/^\/api\/agent-recovery-cases\/[^/]+$/.test(path) && !isReadMethod(verb)) return true;
  return false;
};

const isViewerAllowedOperation = (method: string, path: string): boolean =>
  method.toUpperCase() === "POST" &&
  (path === "/api/import/preview" || path === "/api/organization-invitations/accept");

const isAdministratorOperation = (method: string, path: string): boolean => {
  const verb = method.toUpperCase();
  if (path.startsWith("/api/admin/") && !isReadMethod(verb)) return true;
  if (path === "/api/organization-invitations" && !isReadMethod(verb)) return true;
  if (/^\/api\/organization-invitations\/[^/]+$/.test(path) &&
      path !== "/api/organization-invitations/accept" && !isReadMethod(verb)) return true;
  if (/^\/api\/organizations\/[^/]+\/(?:members|invitations)$/.test(path)) return true;
  if (/^\/api\/organizations\/[^/]+\/invitations\/[^/]+$/.test(path)) return true;
  if (/^\/api\/organizations\/[^/]+\/members\/[^/]+$/.test(path)) return true;
  if (path === "/api/knowledge/index/backfill" || path === "/api/knowledge/index/verify") return true;
  if (path === "/api/audit-events/export" || path === "/api/audit-events") return true;
  if (/^\/api\/organizations\/[^/]+\/audit-events$/.test(path)) return true;
  return false;
};

export function authorizeWorkspaceRoute(
  method: string,
  path: string,
  role: WorkspaceRole
): WorkspaceRouteDecision {
  if (method.toUpperCase() === "OPTIONS") return { allowed: true, reason: "allowed" };
  if (role === "owner") return { allowed: true, reason: "allowed" };

  if (isOwnerOnlyOperation(method, path)) {
    return { allowed: false, reason: "owner_required" };
  }

  if (isAdministratorOperation(method, path)) {
    return role === "administrator"
      ? { allowed: true, reason: "allowed" }
      : { allowed: false, reason: "administrator_required" };
  }

  if (isReadMethod(method) || isViewerAllowedOperation(method, path)) return { allowed: true, reason: "allowed" };
  if (role === "viewer") return { allowed: false, reason: "read_only_role" };
  return { allowed: true, reason: "allowed" };
}
