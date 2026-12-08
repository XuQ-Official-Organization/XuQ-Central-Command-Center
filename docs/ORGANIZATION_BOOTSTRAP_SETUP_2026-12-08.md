# Organization Bootstrap and Identity Release Gate

## Implemented on this integration branch
- Explicit POST endpoint `/api/organization/bootstrap`; it is never invoked by page load or GET.
- The endpoint uses the authenticated Cloudflare Access JWT subject supplied by the Worker authentication boundary.
- The exact server-side `ORGANIZATION_BOOTSTRAP_OWNER_SUBJECT` must match. Email, display name, browser input, GitHub username, and GitHub App installation identity are not accepted.
- Migration `0027_organization_tenant_identity.sql` scopes atomic initial-owner creation to the fixed canonical workspace ID; other organization records remain supported by the existing membership model.
- An `AFTER INSERT` trigger creates the first active owner membership and append-only bootstrap audit event in the same database transaction.
- The Organization UI exposes an explicit confirmation action only when no active organization membership is returned.
- The bootstrap service is idempotent and fails closed if the trusted subject is missing or does not match.

## Required owner-controlled setup before use
1. An authorized XûQ owner must obtain the exact `sub` claim from a verified Cloudflare Access session in the intended account. Do not infer it from email or GitHub.
2. Confirm that the subject belongs to the intended XûQ account member and is authorized to initialize the private workspace.
3. Only after explicit approval, configure Worker secret `ORGANIZATION_BOOTSTRAP_OWNER_SUBJECT` with that exact subject. Never put it in source control, PR comments, screenshots, or this document.
4. Review the production database backup and migration plan before applying migration 0027.
5. Use the Organization UI once from the authenticated app. Verify one workspace, exactly one initial active owner, and the immutable bootstrap audit event using read-only queries.
6. Verify a second request returns conflict and creates no duplicate records.

No secret has been configured, no migration has been applied, and no production endpoint has been invoked by this branch.

## GitHub Organization Owner access remains separate
The Worker currently requires a valid Cloudflare Access JWT for every `/api/*` request. GitHub App installation callbacks do not authenticate human GitHub Organization Owners. Cloudflare Access's GitHub organization-membership selector is not an Owner-role check.

Supporting GitHub Organization Owners who are not XûQ Cloudflare account members requires a separately reviewed interactive GitHub user-authentication flow with narrowly scoped callback access, OAuth state and PKCE, authoritative server-side user and organization-role verification, secure HttpOnly/SameSite session, dynamic role revocation, and negative tests for non-members, non-owners, removed owners, replay, CSRF, and upstream failures. Do not weaken the existing Access boundary as a substitute.

## Release gate
This branch is code-only. It does not authorize PR merge, D1 migration, Worker secret changes, Cloudflare Access policy changes, or production deployment. Exact-head CI, Worker build, security review, route authorization review, and runtime acceptance must pass first.
