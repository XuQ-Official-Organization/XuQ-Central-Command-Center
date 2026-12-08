# API authentication, authorization and tenant-isolation audit — 2026-12-08

**Product:** XûQ Central Command Center  
**Repository:** `XuQ-Official-Organization/XuQ-Central-Command-Center`  
**Candidate source:** PR #94, head `065aa24f84b1be262fb79e83207ced80293abaa4`  
**Scope:** static source inspection and test-led review only. No production or staging queries/writes were performed.

## Authentication boundary

- Worker-level API authentication validates Cloudflare Access JWT signature, issuer, audience, expiry and not-before before dispatching authenticated API requests.
- The authenticated Access `sub` is passed to `handleApi` as `ownerId`; browser-provided owner/actor IDs are not accepted as the authentication principal.
- OPTIONS preflight is handled separately and does not return application data.
- State-changing API requests pass the global same-origin JSON, bounded-body and rate-limit guards before route dispatch.
- Production Access policy, actual identity membership, signing-key rotation and authenticated browser behavior remain runtime acceptance items.

## Current route inventory

A static scan of `src/api.ts` at the PR #94 candidate head found:

- **57 unique literal `path === "/api/..."` route strings.**
- **62 `path.match(...)` route matchers.**
- The matcher count is not a count of unique user journeys: matchers can overlap and a single matcher can serve multiple HTTP methods.
- The inventory is a source-pattern count, not a formal route graph or proof of complete authorization coverage.

## Organization identity and membership routes

The candidate includes:

| Method | Route | Principal / authorization |
|---|---|---|
| GET | `/api/organization-memberships` | Lists active memberships for the verified Access subject only. |
| GET | `/api/organization-context` | Resolves one active membership or requires explicit selection; selected organization is revalidated against the verified subject. |
| GET | `/api/organizations/{id}/members` | Active organization owner/administrator. |
| PATCH | `/api/organizations/{id}/members` | Active organization owner/administrator; role and last-owner rules enforced in service/SQL. |
| GET | `/api/organizations/{id}/audit-events` | Active organization owner/administrator. |
| GET/POST/DELETE | `/api/organizations/{id}/invitations[/{invitation_id}]` | Active organization owner/administrator, with owner-only privileged invitation rules. |
| POST | `/api/organization-invitations/accept` | Verified Access subject plus matching authenticated email claim and one-time invitation token. |

Invitation creation/revocation revalidates the actor's active role inside mutation SQL. Acceptance uses SQLite expiry comparison and atomically consumes the invitation, creates membership and writes the audit event.

The tenant selector fails closed: it never trusts a browser-supplied subject, never silently selects the first of multiple active organizations, and returns no context for missing, suspended, revoked or invalid-role memberships.

## Legacy module authorization boundary

- Legacy module services continue to use the authenticated Access subject as their `owner_id` / owner scope.
- This is a useful single-owner isolation boundary, but it does **not** make those records shared organization resources.
- The new Organization membership endpoints do not automatically authorize Tasks, Projects, AI Workforce, Central Agent, Orchestrator, Automation, AI Providers, MCP, Monitoring, Messenger, Knowledge, AI Offices, imports/exports, analytics or Administration to read/write another member's owner-scoped records.
- Do not infer tenant isolation from the presence of an organization ID in a URL or from service-level tests alone.

## Required completion work

1. Provision the canonical XûQ organization ID and a trusted initial owner subject mapping through the owner-approved process; do not infer ownership from email domain or browser input.
2. Establish the authoritative dynamic membership source and its least-privilege credential, expiry, rotation, revocation and outage behavior.
3. Produce a route-to-handler-to-service-to-SQL inventory for all literal and parameterized routes, including exports/imports, nested resource IDs, joins, pagination and audit data.
4. Design and apply a reviewed legacy-data ownership migration so existing owner-scoped rows are mapped to a canonical tenant without cross-account data exposure.
5. Convert every relevant module read/write/export/import path to validate the selected tenant and actor's active membership/role, preferably at the query/write boundary to prevent authorization races.
6. Add adversarial tests for every route class using at least two distinct tenant identities, including ID substitution, nested foreign IDs, pagination, export/import, suspended/demoted actor races and audit isolation.
7. Complete authenticated Android and desktop acceptance against the intended Cloudflare Access policy.

## Verification status

| Control | Status |
|---|---|
| Cloudflare Access JWT source validation | Implemented in source; production runtime acceptance outstanding |
| API authentication before application handlers | Implemented in source |
| Same-origin / bounded mutation body / rate limiting | Implemented in source; production behavior not fully accepted |
| Organization membership and tenant selection primitives | Implemented in PR #94 candidate; exact-head CI/build/security passed |
| Organization member UI | Implemented in PR #95 candidate; exact-head CI/build/security passed |
| Legacy module shared-tenant authorization | **Not implemented / not verified** |
| Complete route-to-SQL authorization matrix | **Not complete** |
| Multi-tenant adversarial test suite across every route | **Not complete** |
| Authenticated Android/desktop runtime acceptance | **Not complete** |
| Production Access policy and canonical owner provisioning | **Not verified** |

**Release decision:** Security and Organization must remain incomplete. Do not merge, migrate, or deploy on the basis of this source audit. PR #94 and PR #95 remain unmerged candidates. No production/staging writes, migrations, settings/secrets changes, paid AI or external MCP execution were performed.


## Supplemental exact-head route scan — PR #97 candidate

**Candidate branch:** `integration/organization-full-stack-2026-12-08`  
**Candidate commit inspected:** `97b4ae571b356ef4f3da6262eaae4fa31c39e1e8`  
**File inspected:** `src/api.ts` (2,763 lines)

A repeatable lexical scan of the current candidate source found:

- 73 literal `path === "..."` comparisons, representing **58 unique literal paths**.
- 58 `path.match(...)` matcher occurrences.
- A single global `ensureOwnerData(env, ownerId)` call before the legacy module route groups.
- Organization membership/context routes are handled before the legacy owner-scoped module routes.

These counts are source-pattern counts, not proof that every HTTP method, route alias, nested resource, or service query has been covered. The 58 matchers may overlap and do not constitute a formal route graph.

### Authorization interpretation

The current candidate still authenticates the request as a Cloudflare Access subject and passes that subject as `ownerId`. Organization membership APIs authorize organization administration, but this does not automatically grant organization members access to legacy module records. Those records remain scoped to the Access subject's `owner_id`.

Accordingly, do not enable shared organization access by merely resolving an organization membership at the top of the request. Each route must explicitly establish its intended data scope, role permission, and query-boundary enforcement. Existing two-principal project data must remain isolated until its owners and sharing intent are established.

### Release-blocking completion items confirmed

1. The route-to-handler-to-service-to-query authorization matrix remains incomplete.
2. Cross-tenant authorization must be tested for every route family, including nested IDs, history/events, analytics, export/import, background operations, and credential/control-plane changes.
3. Organization membership must not be treated as proof of Cloudflare account membership or GitHub Organization Owner status. Those are separate identity proofs and require a trusted, revocable verification flow.
4. The proposed Cloudflare-member OR GitHub-Organization-Owner access rule is a product requirement only; it is **not implemented or runtime-verified** by this candidate.
5. Authenticated Android and desktop runtime acceptance remains outstanding.

### Evidence freshness

The previously recorded exact-head CI, production-build dry-run, dependency audit, and secret scan correspond to commit `97b4ae571b356ef4f3da6262eaae4fa31c39e1e8`. This supplemental documentation change does not change application source and does not imply that CI has run against the documentation commit.

**Release decision remains: NOT READY for full production release.** No production or staging writes, migrations, Access-policy changes, settings/secrets changes, deployments, paid AI activation, or external MCP execution were performed.


## Supplemental authentication-boundary inspection — candidate source

Inspected `src/index.ts`, `src/auth.ts`, `src/operations/organization-membership-service.ts`, `src/api.ts`, `package.json`, and `wrangler.toml` on the candidate branch.

### Verified behavior

- `src/index.ts` invokes `authenticate(request, env)` for every `/api/*` request and rejects requests without a valid identity before calling `handleApi`.
- `src/auth.ts` validates the Cloudflare Access JWT signature using the configured Access JWKS, issuer, audience, expiry, not-before, and subject claims. It returns the Access `sub` and optional email/name.
- The application API currently has a **single Cloudflare Access authentication boundary**. No GitHub Organization Owner identity proof is composed into `authenticate` in the inspected source.
- Organization membership resolution is based on the authenticated Access `subject_id`, active organization status, active membership status, and supported application role. It is not a GitHub organization membership/Owner-role check.
- The GitHub integration service path inspected by name was not present at the guessed source path; no claim is made that the GitHub App integration implements interactive GitHub login.
- `wrangler.toml` identifies the intended XûQ Cloudflare account ID and D1 database binding. This source configuration does not correct the separately observed live Cloudflare Access policy account-ID mismatch.

### Security decision

Do **not** implement a GitHub-Owner alternative by trusting an email claim, browser-supplied GitHub username, organization membership table role, or GitHub App installation presence. A correct second identity path needs a server-verified GitHub OAuth/OIDC authorization-code flow (or equivalent supported proof), state/nonce and PKCE protections as applicable, exact organization membership/Owner-role verification against GitHub's authoritative API, secure server-side session issuance, revocation/refresh behavior, and negative tests. The existing GitHub App integration and its installation permissions are not by themselves proof that a person is an Organization Owner.

Until that flow exists and is tested, the only verified API identity mechanism in this source is Cloudflare Access JWT authentication.

### Build/test posture

The candidate package exposes `typecheck` and `test` scripts. Existing exact-head CI evidence remains tied to the previously tested candidate commit, not this documentation update. No application source was changed in this supplemental audit.


## Supplemental tenant-isolation test review — PR #97 candidate

**Test file:** `tests/tenant-isolation.test.mjs`  
**Candidate branch:** `integration/organization-full-stack-2026-12-08`  
**File SHA inspected:** `8fd823390fe5b7acc342a990a52945c670073af1`

The current tenant-isolation test file contains **29 test cases** exercising **10 service modules**:

- AI Office
- Messenger
- Knowledge
- Task Engine
- Monitoring incidents
- MCP registry and credential lifecycle
- Automation
- Orchestration
- AI Workforce assignments
- Project dependencies and impact reporting

The cases cover representative foreign-owner identifiers, mutation denial before writes, owner-scoped history/list queries, parent/dependency joins, credential operations, and the additive organization identity migration's owner-continuity constraints.

### What this evidence establishes

- The tested service functions use owner-constrained SQL predicates for the tested foreign-owner identifiers.
- Several nested relationships and history/event queries explicitly constrain both the child and parent owner.
- The fake D1 harness asserts that selected foreign-owner mutations stop before a write batch or credential operation.
- These are useful regression tests for the specific service functions and SQL fragments asserted.

### What this evidence does not establish

- The test harness uses a deliberately empty fake D1 implementation and transpiles individual service modules. It is not a live D1 integration test and does not prove database behavior under real concurrent requests.
- The 29 tests are representative, not exhaustive: they do not test every HTTP method/route in the 2,763-line API dispatcher.
- They do not prove every route passes the authenticated principal to the correct service function, nor do they cover every alias, nested identifier, list filter, pagination cursor, aggregate, analytics query, export/import path, or administrative/control-plane operation.
- They do not validate the proposed Cloudflare-account-member OR GitHub-Organization-Owner authentication policy.
- They do not resolve the two existing production project owner partitions or authorize cross-principal sharing.

### Required next authorization work

1. Build a route-level matrix for all 58 unique literal paths and 58 path matcher occurrences, recording HTTP method, authenticated principal, handler, service call, SQL ownership predicate, parent/child joins, and expected denial behavior.
2. Add dispatcher-level tests that invoke `handleApi` with two owner principals and attempt foreign-ID reads, writes, history/events, exports, imports, and administrative actions for each route family.
3. Add real D1 integration tests for relationship constraints, transaction behavior, pagination and race conditions using an isolated disposable database.
4. Keep the legacy owner boundary in force until an explicit owner-approved data-sharing model and verified principal mapping exist.

**Updated assessment:** Existing service-level isolation coverage is meaningful but does not close the route-wide authorization audit. The release blocker remains open. No application code, production/staging data, settings, secrets, or deployment were changed during this review.


## Supplemental literal API dispatcher inventory — 2026-12-08

A fresh lexical scan of `src/api.ts` at candidate head `e6f9d8c8cc6e85fa82754d8d410c195aecb11522` found 67 explicit method/path dispatcher branches. This is an inventory for review, **not** proof that each route's complete nested-resource authorization is correct. Dynamic `path.match(...)` routes and helper-dispatched operations require separate treatment.

| Method | Literal path | Source line |
|---|---|---:|
| `GET` | `/api/health` | 144 |
| `POST` | `/api/import/restore` | 189 |
| `GET` | `/api/import/restore/status` | 232 |
| `POST` | `/api/import/preview` | 259 |
| `POST` | `/api/organization-invitations/accept` | 318 |
| `GET` | `/api/organization-memberships` | 335 |
| `GET` | `/api/organization-context` | 342 |
| `GET` | `/api/security/credential-vault-status` | 409 |
| `GET` | `/api/monitoring/incidents` | 671 |
| `POST` | `/api/monitoring/evaluate` | 679 |
| `GET` | `/api/monitoring/overview` | 715 |
| `GET` | `/api/analytics/snapshots` | 723 |
| `POST` | `/api/analytics/snapshots` | 731 |
| `GET` | `/api/analytics/projects` | 742 |
| `GET` | `/api/analytics/overview` | 746 |
| `GET` | `/api/mcp` | 754 |
| `GET` | `/api/ai-providers` | 883 |
| `POST` | `/api/ai-provider-connections` | 888 |
| `POST` | `/api/ai-model-profiles` | 965 |
| `POST` | `/api/ai-routing-profiles` | 991 |
| `GET` | `/api/automations` | 1022 |
| `POST` | `/api/automations` | 1026 |
| `GET` | `/api/conversations` | 1202 |
| `POST` | `/api/conversations` | 1206 |
| `GET` | `/api/ai-offices` | 1292 |
| `POST` | `/api/ai-offices` | 1296 |
| `GET` | `/api/ai-office-handoffs` | 1388 |
| `POST` | `/api/ai-office-handoffs` | 1392 |
| `GET` | `/api/central-agent/overview` | 1447 |
| `POST` | `/api/central-agent/intakes` | 1459 |
| `GET` | `/api/orchestration-plans` | 1483 |
| `POST` | `/api/orchestration-plans` | 1487 |
| `GET` | `/api/agents` | 1547 |
| `POST` | `/api/agents` | 1551 |
| `GET` | `/api/agent-performance` | 1584 |
| `GET` | `/api/agent-assignments` | 1588 |
| `GET` | `/api/agent-events` | 1593 |
| `GET` | `/api/knowledge/freshness` | 1664 |
| `GET` | `/api/knowledge/index/status` | 1668 |
| `POST` | `/api/knowledge/index/backfill` | 1676 |
| `POST` | `/api/knowledge/index/verify` | 1689 |
| `GET` | `/api/knowledge` | 1702 |
| `POST` | `/api/knowledge` | 1713 |
| `GET` | `/api/providers` | 1791 |
| `GET` | `/api/approvals` | 1795 |
| `GET` | `/api/approval-events` | 1802 |
| `POST` | `/api/approvals` | 1816 |
| `POST` | `/api/github/installations/start` | 1861 |
| `GET` | `/api/github/installations/callback` | 1886 |
| `GET` | `/api/github/repository-insights` | 1941 |
| `GET` | `/api/github/pull-requests` | 2012 |
| `GET` | `/api/provider-connections` | 2047 |
| `POST` | `/api/provider-connections/verify` | 2057 |
| `POST` | `/api/provider-connections` | 2077 |
| `GET` | `/api/resources` | 2345 |
| `GET` | `/api/provider-sync-state` | 2397 |
| `GET` | `/api/audit-events/export` | 2404 |
| `GET` | `/api/audit-events` | 2423 |
| `GET` | `/api/operations` | 2430 |
| `GET` | `/api/projects` | 2495 |
| `POST` | `/api/projects` | 2499 |
| `POST` | `/api/shortcuts` | 2549 |
| `GET` | `/api/export` | 2602 |
| `POST` | `/api/import` | 2620 |
| `PATCH` | `/api/admin/profile` | 2718 |
| `PATCH` | `/api/admin/preferences` | 2735 |
| `PATCH` | `/api/admin/notifications` | 2749 |

### Required next audit pass

For every route above and every dynamic matcher, record: accepted HTTP method; authentication principal source; role/owner gate; request schema and CSRF boundary; handler; service calls; every SQL table and predicate; nested parent/child ownership joins; side effects; audit event; negative tests for a foreign principal; and any background/async continuation. Routes that read or mutate multiple resource families must be decomposed into separate operations. Do not mark a route verified from a global `ensureOwnerData` call or a static source-pattern assertion alone.

The existing single-workspace decision remains unchanged: preserve the two observed project owner partitions until trusted principals are mapped and sharing intent is explicitly confirmed. The requested Cloudflare account-member OR GitHub Organization Owner authentication rule remains unimplemented; installation identity validation is not human Owner authentication.

This inventory was generated from source text and should be refreshed whenever `src/api.ts` changes. It is not a substitute for runtime authorization tests.
