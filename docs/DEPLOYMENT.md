# Production deployment runbook

XûQ Nexus uses one target environment: production. No staging environment is created.

## Production architecture

- Cloudflare Worker: `xuq-nexus`
- Cloudflare Static Assets: `./public`
- Cloudflare D1: `xuq-nexus-db`
- Cloudflare Access: self-hosted application protecting the entire Worker hostname
- GitHub Actions: validation and security checks only; no automatic production deployment

## Controlled release sequence

1. Complete source review and pass GitHub typecheck, tests, and dependency/secret scans.
2. Create or verify the production D1 database and set its actual ID in `wrangler.toml`.
3. Apply `migrations/0001_init.sql` to the production D1 database.
4. Create a Cloudflare Access self-hosted application for the exact production Worker hostname.
5. Add an allow policy limited to the owner's verified identity. Confirm the policy is active before exposing the app.
6. Configure `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` as Worker runtime variables.
7. Upload the Worker and Static Assets with the production D1 binding.
8. Verify the Access login, authenticated API, project/shortcut CRUD, owner isolation, backup/restore, mobile layout, and security headers.
9. Review Worker logs and D1 health. Do not claim release complete until all checks pass.

## Safety

- Do not create a staging environment.
- Do not commit credentials or tokens.
- Do not configure paid AI or external MCP execution.
- Do not enable automatic production deployment.
- Keep production access restricted to the owner.
