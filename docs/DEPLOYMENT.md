# Production deployment runbook

**Product:** XûQ Central Command Center  
**Environment:** Production only. No staging environment is created.

## Production architecture

- Application: https://xuq-central-command-center.xuq-official.workers.dev
- Official product name: XûQ Central Command Center
- Cloudflare Worker: `xuq-central-command-center` (retained internal deployment slug)
- Bundled UI: HTML, CSS, and browser JavaScript uploaded as Worker text modules.
- Cloudflare D1: `xuq-central-command-center-db` (APAC)
- Cloudflare Access: self-hosted application protecting the entire Worker hostname
- GitHub Actions: typecheck, tests, dependency audit, secret scanning, and Wrangler dry-run build. It does not deploy to Cloudflare.

## Current production release

- Release date: 2026-12-02.
- GitHub PR: [#8 — Redesign XûQ Central Command Center](https://github.com/elianssotero/XuQ-Official-Command-Center/pull/8), merged.
- Main release commit: `7ae37e3ed01f8a86bd95e6ef750ee079e7f6f6fc`.
- Production Worker version: `ac63021c-2b45-4e79-8f1d-9ca62b0d9779`.
- Cloudflare deployment ID: `41206bb9-943e-410d-92f8-c3b16223a0c4`.
- Traffic allocation: 100%.
- Deployment message: `Release XûQ Central Command Center redesign`.

## Verified production resources

- D1 database and migration retained; `projects` and `shortcuts` tables were previously verified.
- Worker updated with the redesigned HTML, CSS, and browser JavaScript.
- D1 binding `DB` retained with the existing database ID.
- Access audience and team-domain bindings retained.
- `APP_NAME` updated to **XûQ Central Command Center**.
- Workers.dev subdomain remains enabled; Preview URLs remain disabled.
- Owner-only Cloudflare Access policy remains in place.
- Worker observability and invocation logs remain enabled.
- No production database migration or data rewrite was performed.

## Automated release checks

The merged release passed:
- Typecheck and automated tests.
- Browser JavaScript syntax validation.
- Static bundle synchronization and official branding regression tests.
- Dependency audit.
- Gitleaks secret scanning.
- Wrangler production dry-run build and artifact upload.

The production Worker was uploaded from the successful GitHub Actions build artifact. Upload metadata explicitly retained the existing Access and D1 bindings.

## Naming and rollback notes\n\n- Permanent account-level Workers.dev subdomain: `xuq-official` (the requested `xuq` subdomain is unavailable).\n- Production hostname: `xuq-central-command-center.xuq-official.workers.dev`.\n- Previous Worker `xuq-nexus` and D1 database `xuq-nexus-db` are retained temporarily for rollback; do not delete until owner smoke tests and data parity checks pass.\n- Access protection must cover the production hostname and remain owner-only.\n\n## Final owner smoke test

1. Open the production URL in the owner's browser.
2. Complete Cloudflare Access email verification using the configured owner identity. Never share the one-time code or credentials in chat.
3. Confirm the browser title and visible brand read **XûQ Central Command Center**.
4. Confirm the dashboard loads and the project list appears.
5. Create, edit, and delete a temporary project and shortcut, then confirm changes persist after refresh.
6. Export a backup and confirm the downloaded JSON contains the expected project and shortcut data. Test import only with a disposable test backup to avoid duplicate entries.
7. Confirm the app works at mobile width.
8. Review Worker logs for runtime errors after these checks.

These owner-session checks cannot be completed from the deployment API session. Do not mark production release fully verified until they pass.

## Safety

- Do not create a staging environment.
- Do not commit credentials or tokens.
- Do not configure paid AI or external MCP execution.
- Do not enable automatic production deployment.
- Keep production access restricted to the owner.
