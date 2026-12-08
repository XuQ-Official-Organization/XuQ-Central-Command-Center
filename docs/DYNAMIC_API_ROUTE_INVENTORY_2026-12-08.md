# Dynamic API Route Inventory — 2026-12-08

## Scope and limitations

This document records every literal `path.match(...)` declaration found in `src/api.ts` at source commit `236aff99ab557b528322fc72cb73b57465f819ab` on branch `integration/organization-full-stack-2026-12-08`. It supplements the literal method/path branch inventory in `API_AUTHORIZATION_AUDIT_2026-12-08.md`.

This is a route-discovery aid, **not** a completed authorization audit. A route pattern's presence, an `ownerId` argument, or a service-level owner filter is not by itself proof that every request, nested identifier, side effect, and SQL statement is authorized. Several patterns combine aliases or multiple operations. Review the actual enclosing method checks and downstream service/query paths before closing any finding.

Total dynamic route-match declarations: **60** (some declarations combine multiple aliases).

## Inventory

### Organization and invitations

- `src/api.ts:278` — `const invitationCollection = path.match(/^\/api\/organizations\/([^/]{16,80})\/invitations$/);`
- `src/api.ts:306` — `const invitationRevoke = path.match(/^\/api\/organizations\/([^/]{16,80})\/invitations\/([^/]{1,80})$/);`
- `src/api.ts:362` — `const organizationMembersMatch = path.match(/^\/api\/organizations\/([^/]{16,80})\/members$/);`
- `src/api.ts:399` — `const organizationAuditMatch = path.match(/^\/api\/organizations\/([^/]{16,80})\/audit-events$/);`

### Tasks and task runs

- `src/api.ts:486` — `const taskTemplateMatch = path.match(/^\/api\/task-templates\/([\w-]+)$/);`
- `src/api.ts:492` — `const taskTemplateCreateMatch = path.match(/^\/api\/task-templates\/([\w-]+)\/tasks$/);`
- `src/api.ts:507` — `const taskCommentsMatch = path.match(/^\/api\/tasks\/([\w-]+)\/comments$/);`
- `src/api.ts:529` — `const taskRunsMatch = path.match(/^\/api\/tasks\/([\w-]+)\/runs$/);`
- `src/api.ts:558` — `const taskRunEventsMatch = path.match(/^\/api\/task-runs\/([\w-]+)\/events$/);`
- `src/api.ts:566` — `const taskRunMatch = path.match(/^\/api\/task-runs\/([\w-]+)$/);`
- `src/api.ts:590` — `const taskEventsMatch = path.match(/^\/api\/tasks\/([\w-]+)\/events$/);`
- `src/api.ts:598` — `const taskDependenciesMatch = path.match(/^\/api\/tasks\/([\w-]+)\/dependencies$/);`
- `src/api.ts:622` — `const taskRoutingPreviewMatch = path.match(/^\/api\/tasks\/([\w-]+)\/routing-preview$/);`
- `src/api.ts:631` — `const taskMatch = path.match(/^\/api\/tasks\/([\w-]+)$/);`

### Monitoring

- `src/api.ts:688` — `const monitoringIncidentEventsMatch = path.match(/^\/api\/monitoring\/incidents\/([\w-]+)\/events$/);`
- `src/api.ts:696` — `const monitoringIncidentMatch = path.match(/^\/api\/monitoring\/incidents\/([\w-]+)$/);`

### MCP server credentials, trust, revocation and tools

- `src/api.ts:779` — `const mcpCredentialMatch = path.match(/^\/api\/mcp-servers\/([\w-]+)\/credential$/) || path.match(/^\/api\/mcp\/servers\/([\w-]+)\/credential$/);`
- `src/api.ts:812` — `const mcpReviewMatch = path.match(/^\/api\/mcp\/servers\/([\w-]+)\/trust$/);`
- `src/api.ts:841` — `const mcpRevokeMatch = path.match(/^\/api\/mcp(?:-servers|\/servers)\/([\w-]+)\/revoke$/);`
- `src/api.ts:853` — `const mcpToolsMatch = path.match(/^\/api\/mcp-servers\/([\w-]+)\/tools$/) || path.match(/^\/api\/mcp\/servers\/([\w-]+)\/tools$/);`
- `src/api.ts:877` — `const mcpToolPreviewMatch = path.match(/^\/api\/mcp\/tools\/([\w-]+)\/preview$/);`

### AI provider credentials and routing

- `src/api.ts:928` — `const aiProviderCredentialMatch = path.match(/^\/api\/ai-provider-connections\/([\w-]+)\/credential$/);`
- `src/api.ts:1016` — `const aiRoutingPreviewMatch = path.match(/^\/api\/ai-routing-profiles\/([\w-]+)\/preview$/);`

### Automation and runs

- `src/api.ts:1060` — `const automationEventsMatch = path.match(/^\/api\/automations\/([\w-]+)\/events$/);`
- `src/api.ts:1068` — `const automationRunsMatch = path.match(/^\/api\/automations\/([\w-]+)\/runs$/);`
- `src/api.ts:1106` — `const automationVersionListMatch = path.match(/^\/api\/automations\/([\w-]+)\/versions$/);`
- `src/api.ts:1114` — `const automationVersionsMatch = path.match(/^\/api\/automations\/([\w-]+)\/versions$/);`
- `src/api.ts:1146` — `const automationStatusMatch = path.match(/^\/api\/automations\/([\w-]+)$/);`
- `src/api.ts:1164` — `const automationTriggersMatch = path.match(/^\/api\/automations\/([\w-]+)\/triggers$/);`
- `src/api.ts:1184` — `const automationRunStepsMatch = path.match(/^\/api\/automation-runs\/([\w-]+)\/steps$/);`
- `src/api.ts:1192` — `const automationRunCancelMatch = path.match(/^\/api\/automation-runs\/([\w-]+)\/cancel$/);`

### Messenger conversations

- `src/api.ts:1234` — `const conversationMessagesMatch = path.match(/^\/api\/conversations\/([\w-]+)\/messages$/);`
- `src/api.ts:1261` — `const conversationReadMatch = path.match(/^\/api\/conversations\/([\w-]+)\/read$/);`
- `src/api.ts:1267` — `const conversationEventsMatch = path.match(/^\/api\/conversations\/([\w-]+)\/events$/);`
- `src/api.ts:1275` — `const conversationMatch = path.match(/^\/api\/conversations\/([\w-]+)$/);`

### AI Offices and handoffs

- `src/api.ts:1319` — `const officeMembersMatch = path.match(/^\/api\/ai-offices\/([\w-]+)\/members$/);`
- `src/api.ts:1342` — `const officeResourcesMatch = path.match(/^\/api\/ai-offices\/([\w-]+)\/resources$/);`
- `src/api.ts:1366` — `const officeEventsMatch = path.match(/^\/api\/ai-offices\/([\w-]+)\/events$/);`
- `src/api.ts:1371` — `const officeStatusMatch = path.match(/^\/api\/ai-offices\/([\w-]+)$/);`
- `src/api.ts:1413` — `const officeMembershipMatch = path.match(/^\/api\/ai-office-memberships\/([\w-]+)$/);`
- `src/api.ts:1430` — `const officeHandoffMatch = path.match(/^\/api\/ai-office-handoffs\/([\w-]+)$/);`

### Orchestration and AI Workforce

- `src/api.ts:1509` — `const orchestrationSimulationMatch = path.match(/^\/api\/orchestration-plans\/([\w-]+)\/simulation$/);`
- `src/api.ts:1515` — `const orchestrationEventsMatch = path.match(/^\/api\/orchestration-plans\/([\w-]+)\/events$/);`
- `src/api.ts:1523` — `const orchestrationPlanMatch = path.match(/^\/api\/orchestration-plans\/([\w-]+)$/);`
- `src/api.ts:1607` — `const agentMatch = path.match(/^\/api\/agents\/([\w-]+)$/);`
- `src/api.ts:1625` — `const taskAssignmentMatch = path.match(/^\/api\/tasks\/([\w-]+)\/assignment$/);`
- `src/api.ts:1646` — `const assignmentMatch = path.match(/^\/api\/agent-assignments\/([\w-]+)$/);`

### Knowledge

- `src/api.ts:1740` — `const knowledgeVersionsMatch = path.match(/^\/api\/knowledge\/([\w-]+)\/versions$/);`
- `src/api.ts:1747` — `const knowledgeEventsMatch = path.match(/^\/api\/knowledge\/([\w-]+)\/events$/);`
- `src/api.ts:1754` — `const knowledgeMatch = path.match(/^\/api\/knowledge\/([\w-]+)$/);`

### Approvals

- `src/api.ts:1843` — `const approvalDecisionMatch = path.match(/^\/api\/approvals\/([\w-]+)\/decision$/);`

### Provider connections and resources

- `src/api.ts:2134` — `const disconnectMatch = path.match(/^\/api\/provider-connections\/([\w-]+)$/);`
- `src/api.ts:2155` — `const checkConnectionMatch = path.match(/^\/api\/provider-connections\/([\w-]+)\/check$/);`
- `src/api.ts:2211` — `const discoverMatch = path.match(/^\/api\/provider-connections\/([\w-]+)\/discover$/);`
- `src/api.ts:2301` — `const resourceWorkspaceMatch = path.match(/^\/api\/resources\/([\w-]+)\/workspace$/);`
- `src/api.ts:2324` — `const resourceLifecycleMatch = path.match(/^\/api\/resources\/([\w-]+)\/lifecycle$/);`

### Projects and shortcuts

- `src/api.ts:2457` — `const projectImpactMatch = path.match(/^\/api\/projects\/([\w-]+)\/impact$/);`
- `src/api.ts:2466` — `const projectDependenciesMatch = path.match(/^\/api\/projects\/([\w-]+)\/dependencies$/);`
- `src/api.ts:2513` — `const projectMatch = path.match(/^\/api\/projects\/([\w-]+)$/);`
- `src/api.ts:2564` — `const shortcutMatch = path.match(/^\/api\/shortcuts\/([\w-]+)$/);`

## Required verification for every route

- [ ] Confirm the route is reached only after the Worker authentication boundary; confirm no alternate handler bypasses it.
- [ ] Record accepted HTTP method(s), exact path pattern, parameter constraints, and request-body schema.
- [ ] Trace the authenticated principal from `authenticate` through `handleApi`; reject caller-supplied owner/subject identifiers.
- [ ] Identify the exact authorization gate and role requirement, including whether this is a legacy personal-owner route or an Organization membership route.
- [ ] Trace every path/body/query identifier to its parent resource and verify parent-child ownership in SQL joins, not merely by checking the child ID.
- [ ] Inspect all reads, writes, deletes, exports, logs, credential access, and external side effects for principal scoping.
- [ ] Test foreign-principal IDs for reads and every mutation; verify no existence leaks or partial side effects.
- [ ] Test missing, suspended, revoked, ambiguous, and stale membership/session cases.
- [ ] Test malformed IDs, duplicate parameters, method mismatches, oversized bodies, and cross-origin requests.
- [ ] Add dispatcher-level tests that exercise the actual route handler and D1 query behavior; isolated service tests are supplemental only.
- [ ] Record test names, evidence, source commit, and unresolved exceptions before marking the route verified.

## Priority notes

1. Organization invitation, member, and audit routes (lines 278–399) must enforce administrator/owner permissions and preserve last-owner protections.
2. MCP credential, trust, revoke, and tool routes (lines 779–877) must keep credentials secret and require explicit approval before any external tool execution.
3. AI provider credential and routing routes (lines 928–1016) must preserve encryption, principal scoping, paid-provider disabled-by-default behavior, and no accidental credential disclosure.
4. Automation routes (lines 1060–1192) must distinguish read/preview from run/cancel and enforce approval/execution controls.
5. Conversation and AI Office routes (lines 1234–1430) must scope both parent and child records to the authenticated principal.
6. Provider connections and resource inventory routes (lines 2134–2324) must scope connection/resource/parent workspace IDs and avoid treating upstream disconnect as complete when only local credentials are deleted.
7. Legacy projects/shortcuts (lines 2457–2564) must preserve owner partitions; do not silently reinterpret an Access subject as an Organization ID.

## Release status

No route in this inventory is marked fully verified by this document. The existing automated suite and representative tenant-isolation tests are useful evidence, but they do not complete the dispatcher-to-query audit. Keep the release gate open until the checklist above is evidenced route by route.
