# XûQ Central Command Center

**Clarity. Connection. Control.**

XûQ Central Command Center is the secure, extensible control plane for the XûQ ecosystem. It is intended to provide one place to discover, understand, coordinate, govern, and monitor authorized organizations, projects, repositories, applications, infrastructure, AI systems, and external services.

The canonical product scope is the 224-capability baseline across 20 domains in `docs/MASTER_FEATURE_CATALOG.md`. That catalog is an initial baseline, not a ceiling. The implementation target includes the complete frontend, backend, database, integrations, authorization, audit, tests, operations, and release evidence described in `docs/PLATFORM_IMPLEMENTATION_BLUEPRINT.md`. A navigation item, route, database table, mock, or passing build alone does not establish feature completion.

## Production environment — verified baseline

- **Product:** XûQ Central Command Center
- **Application:** https://xuq-central-command-center.xuq-official.workers.dev
- **Cloudflare Worker:** `xuq-central-command-center`
- **Cloudflare D1:** `xuq-central-command-center-db`
- **Latest read-only production audit:** 2026-12-07
- **Active Worker deployment:** version 12, serving 100% of traffic
- **Active deployment source commit:** `5015e7f0f951e4a84d248109242711fb1f370754` on `main`
- **Production D1 migration ledger:** `0001` through `0025` confirmed by read-only query
- **Candidate migration:** `0026_project_dependencies.sql` exists on the implementation branch and is not applied in the audited production database.

This is the verified deployed baseline, **not a claim that the complete product has been released**. The active production Worker does not include the newer, unmerged implementation work on PR #82. A 100% traffic allocation confirms routing only; it does not prove end-to-end product acceptance.

## Product boundaries and modules

The complete target includes Command and Control; Organization and Ecosystem Management; Projects and Resource Registry; GitHub and Cloud Infrastructure; AI Workforce; Central Agent and Orchestration; AI Offices and Collaboration; Knowledge; Automation; Messenger; AI Providers; MCP and External Integrations; Analytics; Monitoring; Security; Administration and Governance; Release Management; Business Continuity; Platform Experience; and Platform Extensibility.

The Command Center owns ecosystem-level identity and policy contracts, canonical resource relationships, integration governance, cross-system operational visibility, and its own audit boundary. Connected projects and services remain authoritative for their domain data unless an explicit, versioned integration contract assigns authority elsewhere.

**aûXQént AI Office remains a separate specialized peer application.** Preserve its service and data boundaries. Do not collapse the applications, share databases implicitly, duplicate active execution, or move/delete functionality without an owner-approved migration and integration design. Existing Command Center modules remain in scope and must not be removed merely because another application has overlapping capabilities.

## Implementation and release status

- The canonical 224-capability feature catalog and implementation matrix are maintained in `docs/`.
- PR #82 is an open draft implementation branch containing frontend interaction hardening, GitHub/Cloudflare read-only inventory improvements, project dependency support, documentation, and regression tests.
- The latest verified checks on PR #82 head `1fa8c4c2b6927ea8e02f641def87338c6129135c` passed CI (**391 tests, 0 failures**), repository security, dependency audit, secret scanning, and the production Worker/static-assets build artifact. The capability-matrix integrity test enforces 224 contiguous IDs, 11 columns and one status cell per row, and synchronized checklist totals. Evidence-based audits have expanded the Partial implementation count to 148; the remaining 76 capabilities are Unverified, and none are marked Verified. The current matrix has 146 Partial, 78 Unverified and 0 Verified capabilities. Evidence-based audits now cover Command and Control, Ecosystem Management, AI Workforce, AI Offices, Central Agent/Orchestration, Knowledge, Automation, Communications, AI Providers, MCP, Analytics, Monitoring, Security, Administration, Release/Continuity and Extensibility; each Partial row records its remaining gaps. Navigation recovery now invokes the corresponding module data loader instead of only revealing an empty module shell, with a visible error state if recovery cannot load data. Candidate migration 0026 also has database-level recursive-CTE triggers to prevent transitive project dependency cycles on inserts and updates; it remains unapplied in production.
- Those are branch-level checks only. Authenticated Android/desktop runtime acceptance, complete capability verification, merge approval, production migration review, and production deployment verification remain outstanding.
- The Organization module still lacks a proven shared-tenant identity contract, trusted dynamic member directory, invitation lifecycle, tenant-wide authorization, and multi-user acceptance.
- Cloudflare provider inventory is read-only. Provider-side Worker/D1 management is not represented as implemented.
- Paid AI and external MCP execution remain disabled unless separately approved.

Use `docs/IMPLEMENTATION_CHECKLIST.md` as the continuation ledger. Update it with evidence and exact commits/tests; never mark a capability complete based only on source presence.

## Architecture and security principles

- Cloudflare Access protects the application entry point; the Worker independently validates the Access JWT.
- Enforce authenticated owner/tenant/resource authorization server-side on every protected route.
- Keep provider credentials and secret values server-side; never commit, log, return, or expose them in browser assets.
- Treat provider responses and user-supplied content as untrusted input.
- Separate read-only inventory from remote mutation and execution.
- Require central policy, exact-target approval, one-time approval consumption, and audit events for sensitive operations.
- Preserve owner isolation, existing records, and migration history. Use reviewed migrations, backups, integrity checks, and recovery plans.
- Make automation, autonomous side effects, paid AI, and external MCP execution fail closed until their security, budget, approval, recovery, and owner-approval gates pass.
- Do not represent unavailable, partial, planning-only, read-only, or unverified capabilities as live or complete.

## Repository and release workflow

- The Cloudflare Worker serves the application API and bundled HTML, CSS, and browser JavaScript.
- Cloudflare D1 stores application data through ordered SQL migrations.
- GitHub Actions runs type checks, tests, dependency/security checks, and a Worker build artifact workflow. The build workflow does not deploy to Cloudflare.
- Implement changes on reviewable branches with tests and evidence.
- Never merge a pull request, deploy production, modify production D1/schema/settings/secrets, write to staging, enable paid AI, or activate external MCP execution without the required explicit owner approval.
- Agent Lee coordinates Cloudflare infrastructure. Provide Agent Lee with exact commit, migration, binding, backup, rollback, and verification instructions for any approved infrastructure release.

## Canonical documentation

- [Master feature catalog — 224-capability baseline](docs/MASTER_FEATURE_CATALOG.md)
- [Final platform implementation blueprint](docs/PLATFORM_IMPLEMENTATION_BLUEPRINT.md)
- [Complete frontend and feature completion mandate](docs/COMPLETE_FRONTEND_AND_FEATURE_COMPLETION_MANDATE.md)
- [Capability implementation matrix](docs/FEATURE_IMPLEMENTATION_MATRIX.md)
- [Implementation checklist](docs/IMPLEMENTATION_CHECKLIST.md)
- [Frontend completeness audit](docs/FRONTEND_COMPLETENESS_AUDIT.md)
- [Organization identity and membership gap](docs/ORGANIZATION_IDENTITY_AND_MEMBERSHIP_GAP.md)
- [Cloudflare production audit — 2026-12-07](docs/CLOUDFLARE_PRODUCTION_AUDIT_2026-12-07.md)
- [Agent Lee Cloudflare production release handoff](docs/AGENT_LEE_CLOUDFLARE_RELEASE_HANDOFF.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Unified management architecture](docs/UNIFIED_MANAGEMENT_ARCHITECTURE.md)
- [Deployment runbook](docs/DEPLOYMENT.md)
- [Security](docs/SECURITY.md)

## Development commands

Requires Node.js 22 or later.

```sh
npm ci
npm run typecheck
npm test
npm run check
```

The owner can review repository changes through GitHub and does not need to use a local CLI for routine review. GitHub Actions runs the repository checks automatically.

## License

All rights reserved. This repository is proprietary to its owner.
