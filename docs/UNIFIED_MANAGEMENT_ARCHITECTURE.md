# Unified Management Platform Architecture

**Status:** Proposed target architecture  
**Product:** XûQ Central Command Center  
**Decision:** Evolve the current project-and-shortcut launchpad into a provider-independent management and operations platform.  
**Production impact:** None. This document is on a feature branch; it does not change production code, databases, settings, or secrets.

## 1. Product definition

XûQ Central Command Center is the central management surface for the XûQ ecosystem. It must let the owner see, organize, monitor, and perform supported operations across businesses, projects, applications, infrastructure, repositories, databases, AI services, and other connected resources from one application.

It is not a directory of links and it is not a replacement for every provider's complete dashboard. It is a unified control plane:
- Native workflows are implemented in the Command Center when they provide meaningful value and can be secured.
- External providers remain authoritative for their underlying resources and data.
- Provider consoles are opened only for unsupported or provider-specific operations.
- The interface must clearly distinguish native actions, synchronized read-only data, and external navigation.

## 2. Core architecture principles

1. **Provider-independent core.** Workspaces, resource identities, capabilities, activity, and tasks do not depend on GitHub-specific fields.
2. **Extensible provider adapters.** Each provider implements a shared adapter contract. Adding a provider must not require redesigning portfolio, navigation, or dashboards.
3. **Dynamic inventory.** Organizations, repositories, Workers, databases, projects, domains, and services are discovered or registered at runtime. No fixed list of resources is treated as permanent.
4. **Provider remains source of truth.** The Command Center stores connection metadata, normalized resource identity, status snapshots, and operational references. It does not silently become a second copy of provider data.
5. **Single ownership for each function.** Every domain has one authoritative module and data model. Other modules consume its APIs rather than duplicating records or workflows.
6. **Capability-driven UI.** Show actions only when the adapter supports them and the connection has the required scopes.
7. **Secure by default.** Least-privilege scopes, owner isolation, encrypted credentials, audit trails, explicit action policies, and safe failure states.
8. **Expandable hierarchy.** New organizations, brands, projects, systems, environments, providers, and resources can be added, moved, paused, archived, or disconnected without code changes to the core portfolio.
9. **Mobile-first operations.** Important monitoring, triage, approvals, and safe management workflows must work on Android-sized screens.
10. **No hidden activation.** Paid AI, production mutations, external MCP execution, destructive operations, and other high-impact actions remain disabled until explicitly approved.

## 3. Domain model and source-of-truth boundaries

### 3.1 Organization and portfolio

Retain and evolve the existing owner-scoped workspace hierarchy:
- organization
- business / brand
- project / website / application
- system / platform
- environment
- optional nested groups

The existing `projects` records are the current portfolio foundation. Avoid renaming or deleting them in a way that breaks existing owner data. Introduce compatibility migrations and API adapters before any model transition.

### 3.2 Provider connections

A provider connection represents an authorized account or installation, not a resource:
- provider key (for example `github`, `cloudflare`, `supabase`, `vercel`)
- owner / organization scope
- display name
- authorization method
- granted scopes / permissions
- connection state (connected, needs reauthorization, degraded, disconnected)
- last successful check
- token reference (never a plaintext token)
- created / updated timestamps

Credentials must never be placed in browser storage, source control, logs, ordinary resource metadata, or plaintext D1 columns. The implementation must choose and document a supported encrypted-secret storage and rotation strategy before OAuth or API-token persistence is enabled.

### 3.3 Unified resource inventory

A resource is a normalized reference to an external or native entity:
- stable internal ID
- workspace / parent ID
- provider key
- connection ID (nullable for native resources)
- provider resource type
- external resource ID
- display name and description
- canonical provider URL (optional)
- environment and lifecycle
- normalized status
- capabilities supported by its adapter
- safe, non-secret metadata
- source-of-truth provider
- last discovered / synchronized timestamp

Use a unique constraint on owner + connection + provider resource type + external resource ID to prevent duplicate imports. Discovery must be idempotent. Disconnecting a provider must not silently delete portfolio records or provider-owned resources; offer explicit archive/remove behavior with clear consequences.

### 3.4 Resource links

Keep quick links as a lightweight convenience, but do not treat them as the resource model. A resource may have a canonical URL, while a shortcut is a user-pinned navigation target. Do not create duplicate website registries.

### 3.5 Operational domains

Future domain ownership map:
- Portfolio: organization, business, project, system, environment hierarchy.
- Integrations: provider connections, scopes, health, discovery, synchronization.
- Resource Inventory: normalized external resource references and capabilities.
- Development: repository metadata, branches, issues, pull requests, build/deployment summaries.
- Infrastructure: Workers, D1, R2, DNS, deployments, service health.
- Data Services: Supabase projects, databases, storage, auth and functions metadata.
- AI Workforce: agent identity, capability, availability, assignments.
- Task Engine: authoritative task records, states, dependencies, execution history.
- Orchestrator: coordination and routing between agents and tasks.
- Automation: workflow definitions, schedules, triggers and run history.
- Knowledge: shared documents, indexed references and source attribution.
- Messenger: conversations, notifications and operational messages.
- Analytics: consolidated read models and reports; no duplicate source-of-truth records.
- Monitoring: health checks, alerts, incidents and diagnostics.
- Administration: users, access policies, preferences and configuration.
- Security: audit events, authorization decisions, secret posture and security alerts.

## 4. Provider adapter contract

Each adapter must expose a consistent contract:
- provider metadata and supported resource types
- authorization start / callback or installation flow
- connection health check
- discover / list resources with pagination and incremental cursors
- normalize provider resources into the unified inventory
- fetch read-only status/details for supported resource types
- expose a machine-readable capability list
- execute only explicitly supported actions through a central policy gate
- translate provider errors into safe, user-readable error categories
- provide rate-limit and retry metadata

Provider-specific code belongs inside adapter packages. Core portfolio, navigation, permissions, task records, and dashboards must not contain provider-specific branching.

### Initial adapter order

1. **GitHub:** organization and repository discovery; private/public visibility; repository metadata; branches, issues and pull-request summaries where authorized.
2. **Cloudflare:** account and resource discovery for Workers, D1, R2, DNS and deployments, limited to granted scopes.
3. **Supabase:** project discovery and safe metadata for database, Auth, Storage and Edge Functions. Never expose service-role or secret keys to the browser.
4. **Vercel:** team/personal-account and project inventory are read-only through API-token authorization. OAuth refresh lifecycle, domains, and deployment inventory remain future implementation work.
5. Additional providers through the same adapter contract.

An adapter is not considered complete merely because its connection succeeds. It must pass discovery, pagination, deduplication, permissions, error handling, refresh, disconnect and test coverage.

## 5. Capability and action policy

Every action must declare:
- provider and resource type
- capability identifier
- required provider scopes
- risk level (read, low-impact write, high-impact write, destructive, billing/security)
- whether confirmation is required
- whether owner approval is required
- idempotency behavior
- audit fields
- rollback or recovery guidance, when possible

Default policy:
- Read-only discovery and status checks may run after the owner authorizes the connection.
- Low-impact writes require an explicit user action and confirmation.
- Production changes, destructive actions, billing changes, secrets, paid AI activation, and external MCP execution require explicit owner approval.
- No adapter may bypass the central action policy.
- UI must never display an action as available if the connection lacks its required scope.

## 6. Synchronization and activity

Use a durable synchronization model:
- per-connection sync state and cursor
- paginated discovery
- idempotent upserts
- backoff for rate limits and transient errors
- explicit partial-success status
- last successful sync and last error category
- manual refresh
- future scheduled refresh only after operational and cost review

Do not continuously poll providers from page rendering. Dashboards should use cached normalized snapshots and show their freshness.

Every consequential operation should create an append-only audit event containing actor, action, target, provider, timestamp, result, correlation ID, and redacted details. Never log access tokens, passwords, private keys, or secret payloads.

## 7. Navigation and user experience

The home screen should be an actual command dashboard:
- organization-wide health and status
- priority alerts and approvals
- tasks due / blocked / in progress
- project and business portfolio summary
- provider connection health
- recent operational activity
- quick actions that are capability- and permission-aware

Primary navigation should be organized around work, not vendor logos:
- Command
- Portfolio
- Operations
- Development
- Infrastructure
- Data
- AI Workforce
- Knowledge & Communication
- Intelligence
- Administration & Security

Provider pages should be reachable through Integrations and contextual resource views. A provider must not create a second copy of a domain module.

All major flows must support narrow mobile viewports, clear loading/empty/error states, keyboard accessibility, and readable status labels. Consider PWA installation as an optional presentation enhancement, not as a substitute for native functionality.

## 8. Migration strategy

The current production application is a useful foundation but is still a launchpad. The migration must be incremental and preserve existing data:
1. Inventory the existing schema, API routes, UI flows, backups, bindings and production state.
2. Define provider-neutral schema and compatibility layer.
3. Add provider connections and unified resource inventory with safe migrations.
4. Preserve current projects, parent-child hierarchy, shortcuts, favorites, notes and backup compatibility.
5. Implement integration connection lifecycle and read-only discovery first.
6. Replace shortcut-centric home screen with command dashboard and resource-aware portfolio.
7. Add provider-specific read-only management views.
8. Add action policy, audit events and guarded writes.
9. Implement task, agent, orchestration and automation domains with explicit ownership boundaries.
10. Complete testing, security review, owner browser verification and release checks.

No migration may drop or rewrite existing production data without a reviewed migration plan and explicit approval.

## 9. Acceptance criteria

The platform is not complete until:
- Providers can be connected, checked, refreshed, reauthorized and disconnected safely.
- Resources can be discovered dynamically and deduplicated.
- Adding a provider does not require changing core workspace or dashboard logic.
- Public and private repositories are represented according to granted permissions.
- Cloudflare, Supabase and Vercel resources are first-class inventory items, not merely links.
- Each resource view distinguishes live provider data, cached snapshots, and local metadata.
- Supported actions are capability- and scope-gated and generate audit events.
- No secrets are exposed to the browser, logs, backups or repository.
- Existing portfolio data and backup import/export remain compatible.
- Search, filters, hierarchy and mobile navigation work across all resource types.
- CI, typecheck, tests, dependency/security scans and production build pass.
- Owner-authenticated browser tests and post-deployment Worker log review pass.
- Production deployment and any production writes remain behind the owner's explicit approval.

## 10. Implementation checklist

### Discovery and design
- [ ] Complete current schema/API/UI audit and record compatibility constraints.
- [ ] Inventory accessible organization repositories and their visibility.
- [ ] Inventory current Cloudflare Worker, D1, bindings and Access policy (read-only).
- [ ] Inventory connected Supabase/Vercel accounts and projects where authorized (read-only).
- [ ] Finalize normalized provider, connection, resource and audit schemas.
- [ ] Finalize capability taxonomy and action risk policy.

### Core platform
- [ ] Provider adapter interface and registry.
- [ ] Provider connection lifecycle.
- [ ] Encrypted credential reference and rotation design.
- [ ] Unified resource inventory and idempotent discovery.
- [ ] Sync cursors, pagination, retries and freshness indicators.
- [ ] Central action policy and append-only audit events.
- [ ] Dynamic module/navigation registry.
- [ ] Unified command dashboard and resource detail views.
- [ ] Compatibility and backup migration tests.

### Integrations
- [ ] GitHub read-only discovery and repository metadata.
- [ ] Cloudflare read-only account/resource discovery.
- [ ] Supabase read-only project/resource discovery.
- [ ] Vercel read-only project/deployment discovery.
- [ ] Provider disconnect, reauthorization and permission-change tests.
- [ ] Provider rate-limit, error and partial-sync tests.

### Operations and workforce
- [ ] Task Engine as the sole task source of truth.
- [ ] AI Workforce assignments consume Task Engine APIs.
- [ ] Orchestrator coordinates work without duplicating task records.
- [ ] Automation owns workflow definitions and execution schedules.
- [ ] Monitoring owns health checks, alerts and incidents.
- [ ] Analytics consumes domain read models without duplicating operational data.
- [ ] Knowledge and Messenger integrations follow the same permission and audit model.

### Quality and release
- [ ] Unit, integration, contract, migration and browser tests.
- [ ] Owner isolation and authorization tests.
- [ ] Secret scanning and dependency audit.
- [ ] Mobile accessibility and Android browser verification.
- [ ] Worker logs and observability review.
- [ ] Owner approval for production schema/data writes and deployment.
- [ ] Post-release verification and rollback plan.

## 11. Current known gap

The current application stores workspace records and shortcut records in D1. Its current architecture explicitly treats connected provider consoles as external destinations and does not yet implement provider account connections, resource discovery, synchronization, capability-gated actions, or a unified operations control plane.

Therefore, the current release must not be described as the completed unified management platform. The work above is the target architecture and implementation contract.
