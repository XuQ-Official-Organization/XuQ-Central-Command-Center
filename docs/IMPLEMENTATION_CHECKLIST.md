# Implementation checklist

Status key: [x] committed to GitHub; [ ] requires execution or verification outside source control.

## GitHub source
- [x] Repository metadata verified; public visibility noted.
- [x] Product scope and architecture documented.
- [x] Responsive static application shell.
- [x] Project directory and starter project seeding.
- [x] Shortcut create, edit, delete, favorite, and ordering.
- [x] Project create, edit, delete, personal notes, and ordering.
- [x] Search, favorites, recent links, theme preference.
- [x] JSON backup export and import.
- [x] Worker API and D1 schema.
- [x] Cloudflare Access JWT verification in Worker.
- [x] Security headers and HTTP(S) URL validation.
- [x] GitHub Actions CI and secret scanning workflows.
- [x] Deployment, security, and setup documentation.

## GitHub verification
- [x] CI workflow run passes on GitHub Actions (verified 2026-12-02).
- [x] Repository security workflow passes (verified 2026-12-02).
- [ ] Review Actions warnings and dependency advisories.
- [ ] Confirm no credentials or personal data are present in commit history.

## Cloudflare and release (not yet authorized/performed)
- [ ] Create D1 database and record real database ID.
- [ ] Configure Access application and owner-only policy.
- [ ] Configure Worker Access variables.
- [ ] Apply D1 migration.
- [ ] Deploy and test staging.
- [ ] Security review with real Access configuration.
- [ ] Obtain explicit production approval.
- [ ] Production deployment and post-deployment verification.
