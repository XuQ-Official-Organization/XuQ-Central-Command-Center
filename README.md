# XûQ Central Command Center

**Clarity. Connection. Control.**

XûQ Central Command Center is the private command space for the XûQ ecosystem. It brings project destinations, operational consoles, repositories, and frequently used links into one considered workspace — without duplicating the administration features of those connected products.

## Production

- **Product:** XûQ Central Command Center
- **Application:** https://xuq-central-command-center.xuq-official.workers.dev
- **Access:** Cloudflare Access, restricted to the owner's verified email identity.
- **Runtime:** Cloudflare Worker `xuq-central-command-center` with bundled HTML, CSS, and browser JavaScript.
- **Database:** Cloudflare D1 `xuq-central-command-center-db` in APAC.
- **Release:** Premium responsive redesign deployed on 2026-12-02.
- **Worker version:** `ac63021c-2b45-4e79-8f1d-9ca62b0d9779`.
- **Verification:** Typecheck, tests, production build, and dependency audit passed. Secret scanning currently requires investigation; owner browser login and authenticated end-to-end smoke tests remain outstanding.

The official identity is **XûQ Central Command Center**. The permanent production address uses the account subdomain `xuq-official`.

## Product scope

- Expandable workspace portfolio for businesses/brands, projects/websites, systems/tools, and future workspaces, with owner-scoped parent-child organization and lifecycle states.
- Multiple categorized resources per workspace (website, admin, GitHub, Cloudflare, Vercel, Supabase, and custom links), with editing, reordering, and category filtering.
- Global search, favorites, recently opened links, collapsible nested workspace cards, project ordering, and resource management.
- Portfolio composition and lifecycle dashboard with combinable workspace-type, status, and resource-category filters.
- Operations Center with authenticated D1 connectivity, owner-boundary, and hierarchy-integrity diagnostics.
- Resource registry metadata for environment, service provider, category, and backup portability.
- Safe hierarchy editing, protected parent deletion, and owner-isolated starter portfolio seeding.
- Personal project notes that belong only to this launchpad.
- Backup and restore of the launchpad configuration.
- Responsive desktop and Android-friendly interface.
- Private access through Cloudflare Access.

The repository may temporarily be public. **Never commit credentials, API tokens, access tokens, private keys, database exports, or personal secrets.**

## Architecture

- Cloudflare Worker serves the API and bundled text modules for HTML, CSS, and browser JavaScript.
- Cloudflare D1 stores projects, shortcuts, favorites, and notes.
- Cloudflare Access protects the complete production hostname; the Worker independently validates Access JWTs on API requests.
- GitHub Actions runs type checks, tests, dependency audit, secret scanning, and a Wrangler dry-run build.
- The production build workflow commits the reproducible npm lockfile and compiled Worker modules. It does not deploy to Cloudflare.
- No AI provider, paid AI feature, or external MCP execution is required.

See:
- [Architecture](docs/ARCHITECTURE.md)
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

No local CLI is required for the owner to manage the project; GitHub Actions runs repository checks automatically.

## License

All rights reserved. This repository is proprietary to its owner.
