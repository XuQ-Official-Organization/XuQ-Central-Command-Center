# Production deployment runbook

**Product:** XûQ Official Command Center  
**Environment:** Production only. No staging environment is created.

## Production architecture

- Application: https://xuq-nexus.xuq-official.workers.dev
- Official product name: XûQ Official Command Center
- Cloudflare Worker: `xuq-nexus` (retained internal deployment slug)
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

## Release procedure for the redesign

1. Review the redesign pull request and its CI results.
2. Obtain owner approval before merging or deploying.
3. Build the Worker bundle using the repository's production build workflow.
4. Deploy only after explicit production deployment approval.
5. Verify the Worker version and all existing D1 and Access bindings remain attached.
6. Complete the owner smoke test below.

The redesign branch and pull request do not modify live Cloudflare resources.

## Final owner smoke test

1. Open the production URL in the owner's browser.
2. Complete the Cloudflare Access email verification using the configured owner identity.
3. Confirm the page title and visible brand read **XûQ Official Command Center**.
4. Confirm the dashboard loads and the project list appears.
5. Create, edit, and delete a temporary project and shortcut, then confirm the changes persist after refresh.
6. Export a backup and confirm the downloaded JSON contains the expected project and shortcut data. Test import only with a disposable test backup to avoid duplicate entries.
7. Confirm the app works at mobile width.
8. Review Worker logs for runtime errors after these checks.

The owner-session checks above cannot be completed from an unauthenticated deployment tool session. Do not mark production release fully verified until they pass.

## Safety

- Do not create a staging environment.
- Do not commit credentials or tokens.
- Do not configure paid AI or external MCP execution.
- Do not enable automatic production deployment.
- Keep production access restricted to the owner.
