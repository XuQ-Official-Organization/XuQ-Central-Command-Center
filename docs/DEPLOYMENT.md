# Production deployment runbook

XûQ Nexus uses one target environment: production. No staging environment is created.

## Production architecture

- Application: https://xuq-nexus.xuq-official.workers.dev
- Cloudflare Worker: `xuq-nexus`
- Bundled UI: HTML, CSS, and browser JavaScript are uploaded as Worker text modules.
- Cloudflare D1: `xuq-nexus-db` (APAC)
- Cloudflare Access: self-hosted application protecting the entire Worker hostname
- GitHub Actions: typecheck, tests, dependency audit, secret scanning, and Wrangler dry-run build. It does not deploy to Cloudflare.

## Deployed production resources

- D1 database created and migration applied; `projects` and `shortcuts` tables verified.
- Worker version 1 uploaded with the D1 binding and Access JWT configuration.
- Workers.dev subdomain enabled; preview URLs disabled.
- Access application and owner-only allow policy are active.
- Worker observability and invocation logs are enabled.

## Final owner smoke test

1. Open the production URL in the owner's browser.
2. Complete the Cloudflare Access email verification using the configured owner identity.
3. Confirm the dashboard loads and the project list appears.
4. Create, edit, and delete a temporary project and shortcut, then confirm the changes persist after refresh.
5. Export a backup, import it again, and confirm project names, colors, ordering, shortcut favorites, and shortcut ordering are preserved.
6. Confirm the app works at mobile width.
7. Review Worker logs for runtime errors after these checks.

The owner-session checks above cannot be completed from an unauthenticated deployment tool session. Do not mark production release fully verified until they pass.

## Safety

- Do not create a staging environment.
- Do not commit credentials or tokens.
- Do not configure paid AI or external MCP execution.
- Do not enable automatic production deployment.
- Keep production access restricted to the owner.
