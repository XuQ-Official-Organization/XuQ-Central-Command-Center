# Organization Identity Bootstrap — Release Blocker (2026-12-08)

## Finding

The current Organization membership implementation is not self-initializing and cannot yet establish the single XûQ workspace from a clean production database.

Verified at candidate source commit `4b0656526e68f76509483c584b5c90ae55f327b9`:

- `migrations/0027_organization_tenant_identity.sql` creates `organizations`, `organization_memberships`, `organization_invitations`, and `organization_audit_events`, with role/status constraints and last-active-owner guards.
- The migration deliberately does **not** seed an organization or migrate existing owner-scoped records.
- `src/operations/organization-membership-service.ts` only lists/resolves existing active memberships and authorizes member/audit operations. It does not create the initial organization or first owner membership.
- `src/api.ts` exposes membership discovery, organization context, invitations, member listing/update, and audit events. No initial workspace bootstrap route was found.
- The production D1 database has not applied migration 0027 (read-only audit recorded migrations only through 0025).
- Existing legacy project records are split across two `owner_id` principals (9 and 8 projects). They must not be automatically combined or reassigned.

Consequently, after migration 0027 is applied, a clean organization membership lookup can still return no active membership. Member-management and invitation routes cannot be used to create the first owner because they require an already-authorized organization membership. This is a bootstrap deadlock, not merely a missing UI.

## Required implementation

1. Add a one-time, race-safe organization bootstrap workflow that creates exactly one internal XûQ workspace and its first active owner membership atomically.
2. The bootstrap actor must be a server-verified, explicitly configured initial-owner principal. Do not infer the owner from an arbitrary first Cloudflare Access account member, an email string alone, a browser-supplied subject, or a GitHub App installation.
3. Require an explicit owner-approved initialization action. Do not bootstrap as a side effect of GET, page load, or an ordinary membership lookup.
4. Make the operation idempotent and fail closed if an organization already exists, the configured owner is missing, or the authenticated subject does not match.
5. Record an immutable audit event for successful initialization and test concurrent attempts, duplicate requests, wrong principals, existing workspace, database failure, and audit failure.
6. Keep the single-workspace product model. Do not add multi-tenant customer organization creation or a general organization switcher.
7. Preserve the two legacy owner partitions until the trusted owner mapping and intended sharing policy are explicitly confirmed. Add an explicit, separately reviewed migration/ownership-transfer plan only after that confirmation.
8. Provide a safe owner-only recovery procedure if bootstrap is interrupted; never leave an organization without an active owner.

## GitHub Organization Owner access is a separate identity path

The current Cloudflare Access Allow policy now correctly matches members of the intended XûQ Cloudflare account `f21caef01c1871c0b0212b04a58a0cc0`. This does not admit a GitHub Organization Owner who is not also a member of that Cloudflare account.

The current Worker authentication boundary requires a valid Cloudflare Access JWT for every `/api/*` request. The current GitHub App installation callback is not interactive GitHub user authentication and does not prove a human user's Organization Owner role.

A separate owner-only GitHub identity flow requires an approved design for the edge Access callback exception, GitHub App user authorization credentials, state/nonce/PKCE, callback/session binding, server-side GitHub role verification, session revocation, and negative tests. Cloudflare Access GitHub organization membership is not equivalent to the Owner role and must not be used as a substitute.

## Required acceptance evidence

- [ ] Migration 0027 applied only after an explicitly approved production migration window and verified backup/rollback plan.
- [ ] Initial-owner principal obtained from a trusted authentication source and explicitly approved.
- [ ] Bootstrap code and D1 batch tested against concurrent and failure conditions.
- [ ] First owner membership and audit event verified in production without exposing secrets.
- [ ] Organization context endpoint returns exactly one active internal workspace for the owner.
- [ ] Other Cloudflare account members do not become owners automatically.
- [ ] GitHub Organization Owner-only path independently implemented and verified, or the product owner explicitly accepts Cloudflare-account-only access as the release policy.
- [ ] Existing legacy owner partitions remain intact unless an explicit transfer plan is approved.
- [ ] Authenticated Android and desktop acceptance completed.

## Status

**BLOCKED — no production writes performed.** This finding is based on source and migration review. No D1 migration, production setting, secret, Worker deployment, PR merge, paid AI, or external MCP execution was performed.
