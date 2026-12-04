# Implementation checklist

Status key: [x] implemented and verified in source, automated checks, or Cloudflare configuration; [~] deployed/configured but owner-session runtime verification remains; [ ] not yet verified.

## Product identity and experience
- [x] Official product name standardized as **XûQ Central Command Center** in browser title, visible interface, backup filename, Worker metadata, and README.
- [x] Official product, Worker, D1, package, and production URL naming aligned with XûQ Central Command Center.
- [x] Premium dark visual system with accessible contrast, responsive layouts, and a light theme.
- [x] Desktop navigation and Android-friendly mobile navigation.
- [x] Workspace overview metrics for projects, shortcuts, favorites, and recent activity.
- [x] Portfolio composition and lifecycle counts derived from the canonical workspace records.
- [x] Operations Center reads authenticated application, D1, portfolio, and hierarchy-integrity diagnostics.
- [x] Operations diagnostics are owner-scoped and can be refreshed manually.
- [x] Workspace type and lifecycle filters work alongside search, favorites, recent links, and resource categories.
- [x] Pinned shortcuts populated from favorites.
- [x] Keyboard search shortcuts and clear workspace hierarchy.
- [x] UI source modules synchronized and protected by regression tests.
- [x] Resource category filtering reuses the existing shortcut registry rather than duplicating destination records.
- [x] Resource records store category, environment (production/staging/development/administration/documentation/other), provider, description, and favorite metadata.
- [x] Resource environment filters and provider labels are integrated into create, edit, search, and backup import/export.

## Expandable portfolio foundation
- [x] Workspace records support business, project/website, and system types.
- [x] New owner accounts receive a structured XûQ / CheckmaîtréX starter hierarchy with collision-safe owner-specific IDs.
- [x] Parent-child workspace relationships are owner-scoped and protected against self-parenting and hierarchy loops.
- [x] Parent picker excludes the current workspace and all descendants.
- [x] Workspace deletion is blocked until child workspaces are moved or deleted, preventing accidental hierarchy detachment.
- [x] Workspace lifecycle states: active, paused, archived.
- [x] Workspace hierarchy renders recursively at arbitrary depth with nested visual grouping.
- [x] Parent collapse controls hide and reveal the full descendant branch; expanded state is persisted locally.
- [x] Search and resource filters retain matching workspaces together with their ancestor path.
- [x] Hierarchy labels, child counts, and lifecycle status indicators are shown.
- [x] Existing flat projects default to the `project` type and remain compatible.
- [ ] Browser verification of hierarchy creation, editing, recursive collapse, Operations Center refresh, and mobile interaction.
- [ ] Migration validation against a disposable staging database, including migration 0003 resource metadata.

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
- [x] PR #8 redesign merged to `main`.
- [x] CI, browser syntax, tests, asset synchronization, and dependency audit passed for the merged release.
- [~] Secret scanning is blocked before scanning starts because the base-branch Gitleaks action requires a paid organization license; the dedicated correction is tracked in PR #15 and needs an integrated workflow run.
- [x] Production Worker dry-run build and artifact upload passed.

## Cloudflare production
- [x] Production D1 database `xuq-central-command-center-db` created in APAC.
- [x] Production D1 migration applied; `projects` and `shortcuts` tables verified.
- [x] Production Worker `xuq-central-command-center` updated with the redesigned application bundle.
- [x] Production version `ac63021c-2b45-4e79-8f1d-9ca62b0d9779` deployed at 100% traffic.
- [x] D1 binding `DB` retained.
- [x] Access issuer domain and application audience retained on the Worker.
- [x] Cloudflare Access self-hosted application and owner-only allow policy retained.
- [x] Workers.dev subdomain enabled; preview URLs disabled.
- [x] Worker observability and invocation logs enabled.
- [x] Worker `APP_NAME` binding now reads **XûQ Central Command Center**.
- [x] Production settings and bindings verified after deployment.

## Post-release verification
- [~] Production deployment and Access configuration verified through Cloudflare API.
- [ ] Owner completes Access login from their browser.
- [ ] Confirm production title, styling, and dashboard load in the owner browser.
- [ ] Verify authenticated project and shortcut create/update/delete.
- [ ] Verify owner isolation and that unauthenticated API requests are rejected.
- [ ] Verify export/import round trip in the live app using a disposable backup.
- [ ] Verify mobile layout and static asset delivery in the owner browser.
- [ ] Review live Worker logs after the owner smoke test.

No staging environment was created. No paid AI or external MCP execution was enabled. The redesign is deployed to production; secret-scan investigation and owner-session smoke testing remain verification gates.
