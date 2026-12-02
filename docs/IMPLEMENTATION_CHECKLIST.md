# Implementation checklist

Status key: [x] source or configuration is committed; [~] resource created but runtime verification remains; [ ] not yet verified.

## GitHub source
- [x] Repository metadata and product scope verified.
- [x] Responsive application shell and project directory.
- [x] Project CRUD, notes, ordering, and starter project seeding.
- [x] Shortcut CRUD, favorites, and ordering.
- [x] Search, recent links, theme preference.
- [x] JSON backup export/import.
- [x] Worker API, D1 schema, and owner-scoped queries.
- [x] Cloudflare Access JWT verification.
- [x] Security headers, input validation, and safe link rendering.
- [x] GitHub CI and secret scanning workflows.
- [x] Backup restoration integrity fix and regression tests in PR #1.

## GitHub verification
- [x] Typecheck and test workflow passed for PR #1.
- [x] Secret scanning passed for PR #1.
- [ ] Dependency audit passes.
- [ ] Confirm no credentials or personal data in commit history.
- [ ] Merge approved code into main.

## Cloudflare production
- [x] Production D1 database created in APAC.
- [x] Production D1 ID recorded in wrangler configuration branch.
- [ ] Apply production D1 migration.
- [ ] Create production Worker and bind Static Assets + D1.
- [ ] Create owner-only Cloudflare Access application and policy.
- [ ] Configure Access issuer and audience on Worker.
- [ ] Deploy production Worker.
- [ ] Verify authenticated CRUD, ownership isolation, backup/restore, mobile UI, and security headers.
- [ ] Review production logs and complete post-release verification.

No staging environment is planned or created.
