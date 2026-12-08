import type { Env, WorkspaceRole } from "../types";
import { consumeActionApproval, getUsableActionApproval } from "./approval-service";
import { authorizeActionExecution } from "./action-execution-gate";
import { evaluateActionPolicy } from "./action-policy";

export interface ControlPlaneAuthorization {
  allowed: boolean;
  reasonCode: string;
}

/**
 * Authorize owner-initiated changes to local integration credentials and
 * connection state. This boundary never enables provider writes, paid AI,
 * production/staging writes, or external execution.
 */
export async function authorizeControlPlaneChange(
  env: Env,
  input: {
    ownerId: string;
    actorId: string;
    actorRole: WorkspaceRole;
    action: string;
    targetType: string;
    targetId: string;
    approvalId?: string | null;
    now?: number;
  }
): Promise<ControlPlaneAuthorization> {
  if (input.actorRole !== "owner" || !input.actorId) {
    return { allowed: false, reasonCode: "workspace_owner_required" };
  }
  const capability = "control_plane:credential_management";
  const decision = await authorizeActionExecution({
    ownerId: input.ownerId,
    actorId: input.actorId,
    connectionOwnerId: input.ownerId,
    connectionStatus: "connected",
    grantedCapabilities: [capability],
    requiredCapability: capability,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    risk: "sensitive",
    environment: "other",
    ...(input.approvalId === undefined ? {} : { approvalId: input.approvalId }),
    approverId: input.actorId,
    flags: {
      stagingWritesEnabled: false,
      productionWritesEnabled: false,
      externalExecutionEnabled: false,
      paidAiEnabled: false
    },
    ...(input.now === undefined ? {} : { now: input.now })
  }, {
    evaluate: evaluateActionPolicy,
    getApproval: (approvalInput) => getUsableActionApproval(env, approvalInput),
    consumeApproval: (approvalInput) => consumeActionApproval(env, approvalInput)
  });
  return decision;
}
