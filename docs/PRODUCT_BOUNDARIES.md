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

## 3. Existing code that must be reconciled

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

## 4. Extraction safety sequence

1. Verify the AI Office transfer branch head and source inventory.
2. Compare the snapshot with AI Office `main` and all relevant open PRs; do not duplicate existing native implementations.
3. Map each service, route, view, test, and migration to its owning app.
4. Reconcile AI Office migration dependencies in the AI Office repository only. Never apply imported migrations directly.
5. Port missing code into AI Office's native architecture and test there before removing its duplicate from Command Center.
6. Remove only AI Office-owned Command Center routes/services/UI/tests/migrations, preserving Command Center organization, portfolio, GitHub, integrations, central administration, access/security, ecosystem monitoring and analytics.
7. Run migration-integrity, typecheck, unit, integration, security, and production-build checks.
8. Verify both apps independently and verify canonical navigation.
9. Obtain staging approval before staging writes, and separate approval for merge, production database changes, settings/secrets, and deployment.

## 5. Release acceptance

- [ ] Every current route, view, service, migration, type, test, and workflow classified.
- [ ] AI Office destination parity verified against native code and tests.
- [ ] No duplicate AI execution, task dispatch, automation scheduler, provider runtime, or MCP execution remains in Command Center.
- [ ] Command Center organization/portfolio/GitHub/integrations/admin/security/monitoring/analytics remain functional.
- [ ] Both apps have independent authentication and data boundaries.
- [ ] All checks pass on the final branch head.
- [ ] Android owner-session smoke tests pass.
- [ ] Security review and release approval completed.

**Current truthful status:** The 72-file source snapshot is preserved in the AI Office transfer branch. Ownership documentation and an isolated Command Center branch are in place. Functional AI Office integration and code-level extraction remain incomplete. No production changes have been made.
