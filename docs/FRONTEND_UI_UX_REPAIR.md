# Frontend UI/UX Repair

## Scope
This branch is limited to the browser interface for XûQ Central Command Center. It does not alter API contracts, backend services, database schema/data, secrets, Cloudflare settings, or production deployment.

## Repairs in this change
- Move workspace authentication controls into the responsive top bar so Android users can reach them while the desktop sidebar is hidden.
- Reflect checking, authenticated, restricted, and signed-out states instead of permanently showing both sign-in options and sign-out.
- Explicitly send same-origin cookies on workspace API and bootstrap requests.
- Distinguish 401, 403, non-JSON, and generic request failures in the browser.
- Surface fatal browser startup errors and a startup timeout rather than leaving the user with indefinite static loading placeholders.
- Preserve authentication controls when the shared-workspace readiness gate is displayed.
- Show actionable project-load errors with a retry action.
- Keep canonical source assets and published browser assets synchronized.

## Verification
- Added focused frontend auth/bootstrap regression tests.
- GitHub Actions CI passed on commit `5cff73d878e53ff90599844aca152b83e9fa96de`: TypeScript typecheck, all 536 Node tests (536 passed, 0 failed), browser JavaScript syntax validation, and `git diff --check`.
- Production build-artifact workflow passed without deploying.
- Repository Security passed, including secret scanning and dependency audit.
- Android/desktop visual and authenticated production smoke tests still require browser acceptance after the proposed change is reviewed and separately approved for release.

## Protected boundaries
No PR merge, production deployment, production database write, settings/secrets change, paid AI activation, automation dispatch, or external MCP execution is included or authorized by this branch.
