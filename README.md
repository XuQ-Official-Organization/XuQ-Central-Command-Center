# XûQ Nexus

**One Gateway. Every Project. Connected.**

XûQ Nexus is a personal-use project and shortcut launchpad for the XûQ ecosystem. It provides one responsive place to open existing project websites, admin dashboards, repositories, and infrastructure consoles without duplicating their administration features.

## Product scope

- Project directory for XûQ, aûXQént, CheckmaîtréX (App, Academy, Club, Media, Official Store), StickX, and future projects.
- Multiple categorized links per project (website, admin, GitHub, Cloudflare, Vercel, Supabase, and custom links), with editing and reordering.
- Search, favorites, recently opened links, project ordering, and shortcut management.
- Personal project notes that belong only to this launchpad.
- Backup and restore of the launchpad configuration.
- Responsive desktop and Android-friendly interface.
- Private access through Cloudflare Access when deployed.

The repository may temporarily be public. **Never commit credentials, API tokens, access tokens, private keys, database exports, or personal secrets.**

## Architecture

- Cloudflare Worker + Static Assets for the application and API.
- Cloudflare D1 for persistent projects, shortcuts, favorites, notes, and settings.
- Cloudflare Access in front of the deployed application.
- GitHub Actions for type checks, tests, and repository validation.
- No AI provider, paid AI feature, or external MCP execution is required.

## Development status

The GitHub implementation includes application source, database schema, automated checks, and deployment configuration. Cloudflare resource creation, secrets, Access policy setup, and production deployment are separate operational steps and are **not performed by GitHub Actions**.

See:
- [Architecture](docs/ARCHITECTURE.md)
- [GitHub setup](docs/GITHUB_SETUP.md)
- [Deployment runbook](docs/DEPLOYMENT.md)
- [Security](docs/SECURITY.md)
- [Implementation checklist](docs/IMPLEMENTATION_CHECKLIST.md)

## Development commands

Requires Node.js 22 or later.

```sh
npm install
npm run typecheck
npm test
npm run check
```

No local CLI is required for the owner to manage the project; GitHub Actions runs repository checks automatically.

## License

All rights reserved. This repository is proprietary to its owner.