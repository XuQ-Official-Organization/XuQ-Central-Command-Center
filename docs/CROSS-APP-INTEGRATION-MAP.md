# Cross-Application Integration Map

**Status:** Target ownership contract; code extraction and runtime integration pending  
**Applications:** XûQ Central Command Center and aûXQént AI Office  
**Last reviewed:** 2026-12-05

## 1. Product ownership

The applications are separate first-class products with separate repositories, Workers, databases, authentication boundaries, and release lifecycles. Their target responsibilities are distinct; the Command Center is not a second AI Office.

### XûQ Central Command Center owns
- XûQ ecosystem Organization governance and owner-authorized membership visibility.
- Ecosystem Projects/portfolio hierarchy and links to product-owned workspaces.
- GitHub organization/repository oversight and installation visibility.
- Provider connections, normalized resource inventory, and authorized read-only discovery (GitHub, Cloudflare, Supabase, Vercel, and approved future providers).
- Central navigation and ecosystem resource directory.
- Ecosystem-wide monitoring/analytics, central administration, access governance, audit, and security.

### aûXQént AI Office owns
- AI Workforce and agent assignment.
- Central Agent and AI intake/planning.
- Orchestrator and orchestration plans.
- Task Engine and task execution lifecycle.
- AI Offices, Messenger, and Knowledge.
- Automation workflows and execution.
- AI Provider runtime/model configuration and credential use.
- MCP registry, tool grants, and execution controls.
- AI operational analytics, monitoring, administration, and security controls.

AI Office owns its internal Organization and Projects records. Command Center's Organization/Projects are ecosystem governance and portfolio references; they must not silently mirror or mutate AI Office's internal records.

## 2. Current code status — do not misrepresent

The transfer branch `auXQent-AI-Office:transfer/command-center-ai-operations` preserves 72 unique source files from the Command Center feature branch. That is a source snapshot, not proof of functional integration into AI Office.

The current Command Center feature base still contains legacy AI Operations routes, services, UI, tests, and migrations. A new isolated branch `feat/true-xuq-central-command-center` has been created to reconcile this code. No overlapping runtime modules have yet been extracted from the Command Center branch. The checklist must remain open until source parity, dependencies, schema ownership, and test coverage are verified.

## 3. Non-negotiable boundaries

1. No direct cross-application database access or writes.
2. No implicit synchronization of mutable records.
3. No duplicate active execution for the same task, agent assignment, automation run, or MCP action.
4. A navigation link or read-only status panel is not evidence that an authenticated API integration exists.
5. No credentials, session tokens, provider secrets, or sensitive task payloads in URLs or browser storage.
6. Each app enforces its own authorization and approval policy. A Command Center approval never silently authorizes an AI Office action, or vice versa.
7. No paid AI, autonomous AI execution, or external MCP execution without separate explicit approval.
8. Never apply AI Office migrations to Command Center D1 or vice versa.

## 4. Interim user experience

Until a versioned service API is implemented:
- Provide canonical navigation links between the applications only.
- Each link opens the peer application's canonical URL and relies on its own authentication.
- Do not show fabricated live health or operational status.
- Do not pass credentials, tokens, secrets, or sensitive payloads between applications.
- Keep each application's data and execution workflows local to that application.

## 5. Future API contract — required before implementation

Any cross-app API must define and test:
- Stable application and organization identifiers, with explicit owner-approved mapping.
- Service-to-service authentication, key rotation, least-privilege scopes, and replay protection.
- Read scopes and write scopes separately.
- Resource IDs, version/revision semantics, idempotency, and duplicate-request handling.
- Audit correlation IDs and redacted event payloads.
- Timeout, retry, rate-limit, partial-failure, and reconciliation behavior.
- Data minimization, retention, export, deletion, and backup implications.
- A single server-enforced execution authority for every action.
- Contract, negative-authorization, tenant-isolation, audit, and end-to-end tests.
- Rollback and compatibility behavior for both applications.

## 6. Acceptance gates

- [x] Separate repositories, Workers, databases, authentication boundaries, and release lifecycles documented.
- [x] Target ownership for ecosystem management and AI Operations documented.
- [x] Navigation-only interim integration and prohibited data-sharing patterns documented.
- [x] A separate Command Center development branch created for the ownership reset.
- [ ] All 72 transferred source files compared with AI Office native code and open PRs.
- [ ] Every overlapping API route, UI view, service, type, test, and migration classified.
- [ ] AI Office destination parity and migration compatibility verified.
- [ ] AI Office-owned modules safely extracted from the Command Center branch with regression coverage.
- [ ] Command Center ecosystem modules verified after extraction.
- [ ] Versioned authenticated cross-app read-only API implemented only if approved.
- [ ] Android/browser smoke tests, security review, and release gates passed.

**Release note:** This is an architecture contract. It does not itself move code, connect the applications, modify either database, grant access, enable provider execution, or authorize deployment.
