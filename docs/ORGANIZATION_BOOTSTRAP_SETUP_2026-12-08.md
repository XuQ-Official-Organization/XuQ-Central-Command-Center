# Organization Bootstrap and Identity Release Gate — 2026-12-08

## Implemented on the integration branch

- `POST /api/organization/bootstrap` is an explicit owner action; it is not invoked by page load or GET.
- The route uses the already-verified Cloudflare Access JWT subject supplied by the Worker authentication boundary.
- `ORGANIZATION_BOOTSTRAP_OWNER_SUBJECT` is the exact server-side principal binding. Email, display name, browser input, GitHub username, and GitHub App installation identity are not accepted.
- Migration `0027_organization_tenant_identity.sql` enforces a single internal workspace with a unique expression index.
- An `AFTER INSERT` database trigger creates the first active owner membership and append-only audit event in the same database transaction as the workspace row.
- The service is idempotent and refuses to bootstrap when any organization already exists.
- Tests cover the migration's single-workspace constraint, atomic initial owner/audit creation, missing configuration, email-as-identity rejection, and mismatched subject rejection.

## Required owner-controlled configuration before use

1. An authorized XûQ owner must obtain the exact `sub` claim from a verified Cloudflare Access session in the intended Cloudflare account. Do not infer it from email or GitHub.
2. Confirm that the subject belongs to the intended XûQ account member and is the person authorized to initialize the private workspace.
3. Only after explicit approval, configure Worker secret `ORGANIZATION_BOOTSTRAP_OWNER_SUBJECT` with that exact subject. Do not put the value in source control, PR comments, screenshots, or this document.
4. Apply migration 0027 only after reviewing the production database backup and migration plan.
5. Invoke the POST endpoint once from the authenticated app using a same-origin JSON request. Verify one workspace, exactly one initial active owner, and the immutable bootstrap audit event using read-only queries.
6. Verify that a second call returns conflict and does not create another workspace or membership.

No secret has been configured, no migration has been applied, and no production endpoint has been invoked by this change.

## Separate GitHub Organization Owner access requirement

The existing Worker authentication boundary still requires a valid Cloudflare Access JWT for every `/api/*` request. GitHub App installation callbacks do not authenticate a human GitHub Organization Owner. Cloudflare Access's GitHub organization-membership selector is not an Owner-role check.

Supporting GitHub Organization Owners who are not XûQ Cloudflare account members requires a separately reviewed interactive GitHub user-authentication flow, including:

- a narrowly scoped callback route reachable without the Cloudflare Access JWT, while all other API routes remain protected;
- OAuth state, nonce/PKCE, callback URI validation, and replay protection;
- server-side GitHub user identity and current organization role verification against the authoritative GitHub API;
- a secure, HttpOnly, SameSite session bound to the verified GitHub identity;
- dynamic role revalidation/revocation and safe session expiry;
- negative tests for non-members, non-owners, removed owners, forged callback parameters, replay, CSRF, and upstream failures.

Do not grant access based on email, a submitted GitHub username, organization installation presence, or GitHub organization membership alone. Do not weaken the existing Cloudflare Access application policy as a substitute for this flow.

## Release status

This work is integration-branch code only. It does not authorize PR merge, D1 migration, Worker secret changes, Cloudflare Access policy changes, or production deployment. CI/build/security checks for the new branch head must pass before the candidate can be considered review-ready.
