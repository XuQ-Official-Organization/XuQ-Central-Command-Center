# Implementation checklist

Status key: [x] implemented and verified in source or Cloudflare configuration; [~] deployed/configured but owner-session runtime verification remains; [ ] not yet verified.

## GitHub source
- [x] Repository metadata and product scope verified.
- [x] Responsive application shell and project directory.
- [x] Project CRUD, notes, ordering, and starter project seeding.
- [x] Shortcut CRUD, favorites, and ordering.
- [x] Search, recent links, theme preference.
- [x] JSON backup export/import.
- [x] Worker API, D1 schema, and owner-scoped queries.
- [x] Cloudflare Access JWT signature, issuer, expiry, and audience validation.
- [x] Security headers, input validation, and safe link rendering.
- [x] Backup restoration integrity fix and regression tests.
- [x] Reproducible `package-lock.json` committed.
- [x] Compiled Worker bundle and text modules committed under `.generated/`.
- [x] CI, dependency audit, and Gitleaks secret scan passed on the reviewed PRs.
- [x] Approved implementation PRs merged into `main`.

## Cloudflare production
- [x] Production D1 database `xuq-nexus-db` created in APAC.
- [x] Production D1 migration applied; `projects` and `shortcuts` tables verified.
- [x] Production Worker `xuq-nexus` uploaded; version 1 confirmed.
- [x] D1 binding `DB` attached to the Worker.
- [x] Access issuer domain and application audience configured on the Worker.
- [x] Cloudflare Access self-hosted application created for the production hostname.
- [x] Owner-only allow policy configured.
- [x] Workers.dev subdomain enabled; preview URLs disabled.
- [x] Worker logs enabled.

## Post-release verification
- [~] Production URL and Access configuration verified through Cloudflare API.
- [ ] Owner completes Access login from their browser.
- [ ] Verify authenticated project and shortcut create/update/delete.
- [ ] Verify owner isolation and that unauthenticated API requests are rejected.
- [ ] Verify export/import round trip in the live app.
- [ ] Verify mobile layout and static asset delivery in the owner browser.
- [ ] Review live Worker logs after the owner smoke test.

No staging environment was created. No paid AI or external MCP execution was enabled.
