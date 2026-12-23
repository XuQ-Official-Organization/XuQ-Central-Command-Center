# Phase 2 — Navigation Recovery Checkpoint

**Date:** 2026-12-23  
**Branch:** `frontend/phase2-navigation-recovery`  
**Scope:** Frontend only.

## Finding

The early click-capture navigation recovery path maintains a section map for use when the primary view transition has not initialized or throws. The map omitted `notifications`, even though the static UI contains a Notifications destination and the matching `#notifications-section`.

In that recovery-only path, Notifications could remain hidden rather than opening.

The normal initialized router separately includes Notifications; this finding does not establish that ordinary navigation was broken.

## Candidate correction

- Add `notifications: "#notifications-section"` to the early fallback map.
- Keep `public/app.js` and `src/assets/app.js.txt` synchronized.
- Add a regression test that compares every non-portfolio static `data-view` destination with the fallback map and verifies its target section exists.
- Add an explicit Notifications mapping assertion.

## Remaining validation

- [ ] Run exact-head `npm test` and `npm run typecheck` in CI.
- [ ] Exercise normal and fallback navigation in an authenticated browser session.
- [ ] Verify every module view and its loading/error/empty states.
- [ ] Confirm no route behavior changed outside the frontend recovery path.

No API, backend, database, integration, secrets, infrastructure, staging, or production changes. Draft PR only; no merge or deployment.
