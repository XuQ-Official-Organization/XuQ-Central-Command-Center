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

**Explicit ownership boundary:** AI Workforce, Central Agent, Orchestrator, Task Engine, AI Offices, Messenger, Knowledge, Automation, AI Providers, MCP, Analytics, Monitoring, Administration, and the AI Operations Security domain belong to the separate `auXQent-AI-Office` repository. The Command Center may list that application as a project and link to its verified workspace, but must not duplicate its internal modules, workflows, or records. Its organization/project portfolio is an ecosystem directory, not a replacement for the AI Office's internal organization and project management.

The production baseline currently includes the workspace portfolio, nested business/project/system hierarchy, project and resource shortcuts, favorites, search, backup/restore, and Operations Center diagnostics.

Provider-independent integration foundations, encrypted credential storage, Cloudflare read-only connection/discovery, GitHub read-only adapter foundations, and the Approval Center are being developed in **Draft PR #17**. These branch features are not part of the current production release. Provider credentials, new production migrations, and live integrations remain inactive until separately reviewed and explicitly approved.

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
