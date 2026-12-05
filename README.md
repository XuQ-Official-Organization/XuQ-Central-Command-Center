# XûQ Central Command Center

**Clarity. Connection. Control.**

XûQ Central Command Center is the central portfolio and navigation workspace for the XûQ ecosystem. It gives the owner one place to organize business/project/system references, find repositories and service consoles, open connected resources, and view verified provider inventory and operational status.

The Command Center is not a second implementation of every connected product. Each project remains authoritative for its own business workflows and data. The Command Center owns the ecosystem-level portfolio directory, resource links, provider connection metadata, read-only inventory, and its own access/security boundary.

## Production

- **Product:** XûQ Central Command Center
- **Application:** https://xuq-central-command-center.xuq-official.workers.dev
- **Access:** Cloudflare Access, restricted to the owner's verified identity.
- **Runtime:** Cloudflare Worker `xuq-central-command-center`.
- **Database:** Cloudflare D1 `xuq-central-command-center-db` in APAC.
- **Production Worker version:** `cd65fa84-8a1c-4fa8-a04b-e661bfb97098` (version 3).
- **Production deployment ID:** `976715c1-cb71-4f77-b9ee-b188b2c8bf55`.
- **Production baseline:** Portfolio hierarchy and Operations Center release deployed on 2026-12-04.
- **Verification:** Automated tests, typecheck, dependency audit, security scan, and production build passed for the verified baseline. Owner-authenticated browser smoke tests remain outstanding.

The official identity is **XûQ Central Command Center**. The permanent production address uses the Cloudflare account subdomain `xuq-official`.

## Product scope

The Command Center's own scope is:

- Ecosystem-level business, project, website, application, and system portfolio directory.
- Resource links, favorites, recent destinations, search, hierarchy, and lifecycle metadata.
- GitHub, Cloudflare, Supabase, Vercel, and future provider connections for authorized read-only inventory and status.
- Shared resource inventory, connection health, synchronization status, and concise operational diagnostics.
- Owner-only access, safe backup/restore, auditability, and responsive Android-friendly navigation.

**Product ownership boundary:** aûXQént AI Office is the dedicated application for AI Operations. The target XûQ Central Command Center is the ecosystem-level management console, not a second AI Office. AI Workforce, Central Agent, Orchestrator, Task Engine, AI Offices, Messenger, Knowledge, Automation, AI Provider runtime/configuration, MCP registry/execution controls, AI operational analytics/monitoring, and AI administration belong to AI Office. The Command Center owns ecosystem Organization governance, Projects/portfolio, GitHub organization and repository oversight, provider integrations and resource inventory, central navigation, ecosystem-wide monitoring/analytics, administration, access governance, audit, and security.

The current development base still contains legacy/overlapping AI Operations source. It is being reconciled and extracted safely; this documentation does not claim that the code-level separation is already complete. Do not delete or hide legacy modules until their destination branch preservation, dependency map, schema ownership, test coverage, and migration compatibility are verified. The final Command Center must not retain a second active implementation of AI Office workflows. Cross-app links may be used first; future APIs require scoped service authentication, explicit tenant mapping, auditability, and an agreed single execution authority.

## Architecture and security principles

- Provider-independent core; no single provider is the system's source of truth for every resource.
- Provider adapters expose only the capabilities that are implemented and authorized.
- Resource discovery is owner-scoped, paginated, deduplicated, and designed to be repeatable.
- Provider credentials stay server-side and must be encrypted before persistence.
- Secrets must never be committed to source control, stored in plaintext D1, exposed to browser code, or written to logs.
- All non-read actions must pass central authorization and risk policy, exact-target approval, and one-time approval consumption.
- Staging writes, production writes, paid AI, and external MCP execution remain disabled unless separately approved and enabled.
- Disconnecting a provider must not delete the user's workspace or project records.
- The Command Center must not claim an integration or capability is live until its authorization, runtime wiring, and verification are complete.

The repository may temporarily be public. **Never commit credentials, API tokens, access tokens, private keys, database exports, or personal secrets.**

## Repository and release workflow

- Cloudflare Worker serves the application API and bundled HTML, CSS, and browser JavaScript.
- Cloudflare D1 stores the current workspace data; provider inventory and approval schemas are maintained as separately reviewed migrations.
- Cloudflare Access protects the production hostname; the Worker independently validates Access JWTs on API requests.
- GitHub Actions runs type checks, tests, dependency audit, secret scanning, and a Worker dry-run build. The production build workflow does not deploy to Cloudflare.
- Draft pull requests are reviewed and verified before any merge or production release.
- Production deployments, production database migrations, Worker secrets, paid AI, and external MCP execution require explicit owner approval.

See:
- [Product boundaries and extraction plan](docs/PRODUCT_BOUNDARIES.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Unified management architecture](docs/UNIFIED_MANAGEMENT_ARCHITECTURE.md)
- [GitHub setup](docs/GITHUB_SETUP.md)
- [Deployment runbook](docs/DEPLOYMENT.md)
- [Security](docs/SECURITY.md)
- [Implementation checklist](docs/IMPLEMENTATION_CHECKLIST.md)

## Development commands

Requires Node.js 22 or later.

```sh
npm ci
npm run typecheck
npm test
npm run check
```

The owner does not need to use a local CLI to review repository changes; GitHub Actions runs repository checks automatically.

## License

All rights reserved. This repository is proprietary to its owner.
