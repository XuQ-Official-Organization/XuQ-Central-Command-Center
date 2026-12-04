# Production deployment runbook

**Product:** XûQ Central Command Center  
**Environment:** Production only. No staging environment is created.

## Production architecture

- Application: https://xuq-central-command-center.xuq-official.workers.dev
- Official product name: XûQ Central Command Center
- Cloudflare Worker: `xuq-central-command-center`
- Bundled UI: HTML, CSS, and browser JavaScript uploaded as Worker text modules.
- Cloudflare D1: `xuq-central-command-center-db` (APAC)
- Cloudflare Access: self-hosted application protecting the entire Worker hostname
- GitHub Actions: typecheck, tests, dependency audit, secret scanning, and Wrangler dry-run build. It does not deploy to Cloudflare.

## Current production release

- Release date: 2026-12-04.
- Application source commit: `b3db125fa699e4d402cb3ed74f4bc8c49a873a33` (portfolio expansion merged to `main`).
- Production Worker version: `cd65fa84-8a1c-4fa8-a04b-e661bfb97098` (version 3).
- Cloudflare deployment ID: `976715c1-cb71-4f77-b9ee-b188b2c8bf55`.
- Traffic allocation: 100%.
- Deployment message: `Deploy XûQ Central Command Center portfolio expansion`.
- Production application code is now the portfolio expansion build.
## Verified production resources

- D1 database and migration retained; `projects` and `shortcuts` tables were previously verified.
- Worker updated with the redesigned HTML, CSS, and browser JavaScript.
- D1 binding `DB` retained with the existing database ID.
- Access audience and team-domain bindings retained.
- `APP_NAME` updated to **XûQ Central Command Center**.
- Workers.dev subdomain remains enabled; Preview URLs remain disabled.
- Owner-only Cloudflare Access policy remains in place.
- Worker observability and invocation logs remain enabled.
- Migrations 0002 and 0003 were applied to production; existing project and shortcut rows were not rewritten.

## Portfolio expansion production release

The owner explicitly chose direct production rollout without a staging environment on 2026-12-04.

- Production D1 database: `xuq-central-command-center-db`.
- Migrations `0002_business_hierarchy.sql` and `0003_resource_metadata.sql` were applied directly to production on 2026-12-04.
- The `d1_migrations` table records `0001_init.sql`, `0002_business_hierarchy.sql`, and `0003_resource_metadata.sql`.
- Verified workspace columns: `kind`, `parent_id`, and `status`.
- Verified resource columns: `environment` and `provider`.
- Verified indexes: `idx_projects_parent` and `idx_shortcuts_environment`.
- Existing records remained 8 projects and 0 shortcuts. The 8 existing projects retain the default `project / active` state.
- `PRAGMA foreign_key_check` returned no violations; owner-scoped parent integrity check returned zero invalid parents.
- A pre-migration D1 export completed and returned a Time Travel bookmark. The export was not downloaded as a separate backup file; do not describe it as a locally stored backup.
- No staging environment was created, per the owner's direction.

### Worker rollout

- Uploaded version 3 from the successful build artifact generated from commit `b3db125fa699e4d402cb3ed74f4bc8c49a873a33`.
- Created a production deployment routing 100% of traffic to version `cd65fa84-8a1c-4fa8-a04b-e661bfb97098`.
- Explicitly preserved the existing `ACCESS_AUD`, `ACCESS_TEAM_DOMAIN`, `APP_NAME`, and D1 `DB` bindings.
- Verified the deployment record, runtime compatibility date/flags, D1 binding ID, and observability configuration through the Cloudflare API.
- `wrangler.toml` now records the account ID and `keep_vars = true` so future Wrangler deployments preserve dashboard-managed variables.
- The one-time GitHub deployment workflow was removed after its preflight correctly detected that the repository does not contain a `CLOUDFLARE_API_TOKEN` secret. The approved deployment was completed directly through the connected Cloudflare account; no repository secret was created or changed.

### Remaining verification gates

1. Complete owner-authenticated browser smoke tests: Access login, dashboard load, hierarchy CRUD, resource CRUD, backup export/import, and Android layout.
2. Review live Worker logs after the owner smoke test.
3. Complete owner-authenticated browser smoke tests and review live Worker logs after those checks.

The application is deployed to production. Automated CI, dependency audit, build, and Gitleaks checks are passing. The release is not marked fully verified until owner-session browser smoke tests and live Worker log review pass.
## Automated release checks

The merged release passed:
- Typecheck and automated tests.
- Browser JavaScript syntax validation.
- Static bundle synchronization and official branding regression tests.
- Dependency audit.
- Gitleaks secret scanning with pinned `ghcr.io/gitleaks/gitleaks:v8.30.1` container (both Dependency audit and Secret scanning jobs passed on the current main workflow).
- Wrangler production dry-run build and artifact upload.

The production Worker was uploaded from the successful GitHub Actions build artifact. Upload metadata explicitly retained the existing Access and D1 bindings.\n\nLatest verification commit: `f5f0982f35056a62193d664bec93c78a49128bad`; CI, security workflow, and production build artifact all passed.

## Final owner smoke test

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
