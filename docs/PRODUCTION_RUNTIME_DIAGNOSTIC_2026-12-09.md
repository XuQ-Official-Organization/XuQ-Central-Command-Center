# Production Runtime Diagnostic — 2026-12-09

## Observed production state

- Worker Version 18 is deployed at 100% traffic from main commit `8e8e46a05a71babb4310894733cb5dbbbd2359d9`.
- The owner-reported Android screen displays the frontend runtime failure banner while the workspace shell remains visible.
- The same screen reports the shared-workspace consolidation gate and unavailable operational data.
- Read-only production D1 checks confirm the canonical organization `xuq-central-command-center` is active.
- The 17 project records remain in two legacy owner partitions (8 + 9); no canonical workspace owner rows and no consolidation provenance markers were found.
- No production database writes, migrations, Worker settings changes, or secret changes were performed during this investigation.

## Root-cause separation

1. **Backend readiness blocker — confirmed:** the API intentionally returns HTTP 409 with `shared_workspace_migration_required` for application-module routes until the owner-reviewed 66-table migration is complete and verified.
2. **Frontend startup failure — confirmed, exact exception not yet observable:** the deployed startup error handler replaced the actual browser exception with a generic message. The owner screenshot also shows sign-in remains at “Checking sign-in…”, consistent with feature initialization failing before its migration-gate transition is visible.
3. **Production acceptance — incomplete:** the Worker deployment succeeded, but Android authenticated browser behavior and module actions have not passed end-to-end acceptance.

## Changes in this branch

- Preserve a concise, sanitized browser diagnostic for uncaught runtime errors and unhandled promise rejections.
- Include the error message and source pathname/line/column where available.
- Strip query strings and fragments from source locations to avoid exposing transient authentication or provider state.
- Ignore unrelated image/style resource errors so they do not mask application startup failures.
- Add focused tests for runtime errors, promise rejections, and ignored non-script resource failures.

## Required next gates

- CI, typecheck, complete automated test suite, security checks, and Worker build must pass.
- After deployment is separately approved, capture the actual Android diagnostic and fix the underlying runtime exception.
- Re-run the read-only migration preview against all 66 owner-scoped tables. Do not apply unless the current live fingerprint matches the reviewed baseline and the verified owner explicitly confirms the one-time migration.
- Production D1 migration, PR merge, and production deployment each remain subject to separate explicit owner approval.
- After the migration is approved and verified, validate all module APIs, CRUD flows, navigation, analytics charts, monitoring, approvals, responsive layouts, and authorization boundaries before declaring release complete.

## Change-control record

This branch makes no production writes and does not enable paid AI, agent execution, automation dispatch, or external MCP execution.
