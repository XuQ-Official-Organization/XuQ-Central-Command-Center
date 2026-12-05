# Product Boundaries and Extraction Plan

**Product:** XûQ Central Command Center  
**Peer application:** aûXQént AI Office  
**Status:** Ownership target defined; code-level extraction in progress  
**Development branch:** `feat/true-xuq-central-command-center`

## 1. Final product definition

XûQ Central Command Center is the ecosystem management and command console. It is responsible for organization-level governance, portfolio visibility, integrations, provider inventory, central administration, access/security governance, and ecosystem-wide operational visibility.

It is not the AI execution workspace. aûXQént AI Office is the dedicated AI Operations application.

## 2. Ownership matrix

| Capability | Authoritative application | Command Center responsibility |
|---|---|---|
| Organization governance | Command Center | Owner roles, authorized organization members, organization overview and governance |
| Ecosystem Projects | Command Center | Portfolio hierarchy, project registry, lifecycle and cross-product navigation |
| AI Office internal projects | AI Office | Store only canonical link/reference; no direct mutation |
| GitHub organization/repositories | GitHub provider | Organization/repository inventory, installation visibility, read-only oversight |
| Cloudflare/Supabase/Vercel resources | Respective provider | Authorized read-only inventory and connection health |
| AI Workforce | AI Office | Navigation/reference only |
| Central Agent | AI Office | Navigation/reference only |
| Orchestrator | AI Office | Navigation/reference only |
| Task Engine | AI Office | Navigation/reference only |
| AI Offices | AI Office | Navigation/reference only |
| Messenger | AI Office | Navigation/reference only |
| Knowledge | AI Office | Navigation/reference only |
| Automation | AI Office | Navigation/reference only |
| AI Provider runtime/configuration | AI Office | Provider resource/connection inventory only where explicitly authorized; no duplicate model runtime |
| MCP registry and execution | AI Office | No duplicate registry or execution; navigation only |
| AI operational analytics/monitoring | AI Office | No duplicate operational runtime; future approved read-only summary only |
| Ecosystem analytics/monitoring | Command Center | Cross-project/provider inventory and Command Center health |
| Central administration/access/security | Command Center | Command Center identity boundary, organization governance, audit, security |
| AI Office administration/security | AI Office | Its own identity boundary, approval policy, vault, and audit |

## 3. First-pass source inventory (2026-12-05)

The current Command Center source tree contains 136 paths. Its API handler is 2,095 lines and imports both ecosystem integration modules and AI Operations modules. The current navigation exposes 18 views, including the portfolio views and the AI Operations views below. This confirms the separation is not yet complete.

### API route ownership classification

| Current route group | Target owner | Notes |
|---|---|---|
| `/api/health`, `/api/operations` | Command Center | App and ecosystem portfolio diagnostics; rework the operations summary to report only Command Center-owned health. |
| `/api/projects`, `/api/shortcuts`, `/api/export`, `/api/import` | Command Center | Ecosystem portfolio and resource directory. |
| `/api/organization/owners` | Command Center | Live GitHub organization owner-role inventory; requires the GitHub App to have Members: read permission. The list is not hard-coded and is not stored as a stale local allowlist. |
| `/api/providers`, `/api/provider-connections*`, `/api/resources`, `/api/provider-sync-state` | Command Center | Provider catalog, connection metadata, and read-only inventory. |
| `/api/github/installations/*` | Command Center | GitHub App installation state and organization/repository oversight. |
| `/api/audit-events` | Command Center | Keep ecosystem/provider audit events; AI Office retains its own independent audit trail. |
| `/api/admin/*` | Command Center | Keep only Command Center profile/preferences/notifications and central governance. |
| `/api/tasks*`, `/api/agents*`, `/api/agent-*` | AI Office | Task Engine and AI Workforce. |
| `/api/central-agent/*`, `/api/orchestration-plans*` | AI Office | Central Agent and Orchestrator. |
| `/api/ai-offices*`, `/api/ai-office-handoffs*`, `/api/conversations*) | AI Office | AI Offices and Messenger. |
| `/api/knowledge*`, `/api/automations*) | AI Office | Knowledge and Automation. |
| `/api/ai-providers*`, `/api/ai-provider-connections*`, `/api/ai-model-profiles*`, `/api/ai-routing-profiles*` | AI Office | AI model/provider runtime and configuration; keep distinct from cloud infrastructure provider inventory. |
| `/api/mcp*` | AI Office | MCP registry and execution controls. |
| `/api/analytics/*`, `/api/monitoring/*` | AI Office for AI operational metrics; Command Center retains separate ecosystem/provider metrics | Split by data source and ownership; do not carry over AI run/agent/task metrics as duplicate Command Center features. |
| `/api/approvals*`, `/api/approval-events*) | AI Office pending call-site review | Current approval schema and routes are coupled to action policy/execution gates. Confirm whether any provider-connection mutation uses this same gate before extraction. |

### Frontend view classification

- **Command Center:** `organization`, `all`, `favorites`, `recent`, `integrations`, and the central portfolio/overview shell.
- **AI Office:** `tasks`, `workforce`, `central-agent`, `ai-offices`, `messenger`, `automation`, `ai-providers`, `mcp`, `orchestrator`, `knowledge`, and AI-specific `analytics`, `monitoring`, `approvals`, and AI `admin) panels.
- **Needs selective split:** current `admin` view combines general preferences with AI Operations control-plane settings; separate Command Center owner preferences/governance from AI Office controls.
- **Shared UI shell:** authentication-aware navigation and shared design tokens may remain, but no AI execution controls should remain in the Command Center.

### Migration ownership — preliminary, subject to dependency/test verification

| Migrations | Initial classification | Required handling |
|---|---|---|
| `0001`–`0003` | Command Center | Existing portfolio schema; preserve. |
| `0004_provider_resource_foundation` | Command Center | Provider connection/resource inventory and audit foundation; preserve. |
| `0005_provider_credential_vault` | Command Center provider integrations | Credential storage is tied to `provider_connections`; verify encryption and all references before retaining. AI provider credentials remain in AI Office's own vault/schema. |
| `0006_action_approval_foundation` | AI Office candidate / unresolved | Used by AI action approval policy; inspect every consumer and any provider-mutation path before deciding. Do not blindly move or drop. |
| `0007_github_installation_state` | Command Center | GitHub App installation callback state; preserve. |
| `0008`–`0022` | AI Office candidate | Task/workforce/knowledge/orchestration/monitoring/analytics/AI Office/messenger/automation/AI provider/MCP/admin schemas. Verify each destination migration and schema dependency before extraction. |
| `0023_api_rate_limiting` | Command Center shared API security | Request throttling for Command Center API; preserve or replace with an independently tested Command Center guard. |

### AI Office destination comparison

The AI Office `main` branch currently has 58 paths and already contains native task execution, queue/state, orchestration, automation scheduling/runs, policy, quota, rate limiting, retention, and maintenance modules. Open AI Office PRs #3, #4, and #5 add provider-readiness/vault work and GitHub OAuth/owner-role authorization. Therefore, the 72-file transfer snapshot must not be copied wholesale into active AI Office source. Existing native implementations and open PR work must be reconciled first; missing modules can then be ported selectively.

**Organization feature progress:** a read-only `/api/organization/owners` endpoint and Android-responsive Organization view have been added on this branch. The endpoint requests GitHub's current `role=admin` members, which are the current organization owners; it does not use a hard-coded list. GitHub App Members: read permission and an active installation are required. Automated route/helper regression coverage is in place and the latest CI, security, and production-build workflows pass; live owner-session verification remains pending.

**Important limitation:** this is a first-pass route/view/schema inventory, not proof of complete dependency closure. Approval ownership, shared credential-vault dependencies, admin view split, and all route-to-view callers remain to be verified before code removal.

## 4. Existing code that must be reconciled

The current Command Center feature branch contains overlapping AI Operations code. Before extraction, inventory and classify:
- API routes and handlers in `src/api.ts`.
- Operations services in `src/operations/`.
- AI provider runtime under `src/ai/providers/`.
- Credential-vault code and MCP registry/execution controls.
- Frontend navigation, view containers, rendering, event handlers, and state in `public/index.html`, `public/app.js`, and `public/styles.css` (including mirrored text assets under `src/assets/`).
- AI Operations migrations and any dependencies in the migration sequence.
- Tests, fixtures, workflow configuration, docs, and release scripts.

Classify each item as one of:
1. **Command Center:** retain and complete.
2. **AI Office:** verify destination parity, then extract from the Command Center branch.
3. **Shared contract:** retain only a narrow, versioned, authenticated contract with explicit ownership.
4. **Obsolete/duplicate:** remove only after proving no remaining callers, schema dependencies, tests, or production compatibility requirements.

## 5. Extraction safety sequence

1. Verify the AI Office transfer branch head and source inventory.
2. Compare the snapshot with AI Office `main` and all relevant open PRs; do not duplicate existing native implementations.
3. Map each service, route, view, test, and migration to its owning app.
4. Reconcile AI Office migration dependencies in the AI Office repository only. Never apply imported migrations directly.
5. Port missing code into AI Office's native architecture and test there before removing its duplicate from Command Center.
6. Remove only AI Office-owned Command Center routes/services/UI/tests/migrations, preserving Command Center organization, portfolio, GitHub, integrations, central administration, access/security, ecosystem monitoring and analytics.
7. Run migration-integrity, typecheck, unit, integration, security, and production-build checks.
8. Verify both apps independently and verify canonical navigation.
9. Obtain staging approval before staging writes, and separate approval for merge, production database changes, settings/secrets, and deployment.

## 6. Release acceptance

- [ ] Every current route, view, service, migration, type, test, and workflow classified.
- [ ] AI Office destination parity verified against native code and tests.
- [ ] No duplicate AI execution, task dispatch, automation scheduler, provider runtime, or MCP execution remains in Command Center.
- [ ] Command Center organization/portfolio/GitHub/integrations/admin/security/monitoring/analytics remain functional.
- [ ] Both apps have independent authentication and data boundaries.
- [ ] All checks pass on the final branch head.
- [ ] Android owner-session smoke tests pass.
- [ ] Security review and release approval completed.

**Current truthful status:** The 72-file source snapshot is preserved in the AI Office transfer branch. Ownership documentation and an isolated Command Center branch are in place. Functional AI Office integration and code-level extraction remain incomplete. No production changes have been made.
