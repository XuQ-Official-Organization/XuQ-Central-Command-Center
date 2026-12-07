# API authentication, authorization, and tenant-isolation audit

**Audit date:** 2026-12-07  
**Repository baseline examined:** `main` at `6a439f1d04f9f56aa91779a6e35fff8e2a3c0505`  
**Scope:** source inspection only; no runtime or production writes.

## Verified source behavior

### Worker authentication boundary

- `src/index.ts` sends every `/api/*` request except `OPTIONS` through `authenticate(request, env)` before calling `handleApi`.
- Requests without an accepted Cloudflare Access JWT return HTTP 401.
- The authenticated Access `sub` is passed to the API as `ownerId`; browser-supplied owner IDs are not used as the principal in this boundary.
- `src/auth.ts` checks RS256, signing-key ID and signature, issuer, configured audience, expiry, and not-before. It caches Cloudflare Access JWKS and refreshes for an unknown key ID with a cooldown.
- The API's `OPTIONS` preflight path is handled before authentication and returns no application data. Confirm this behavior remains limited to preflight and does not become an unauthenticated data path.

### API request protections

- The API source contains 54 distinct explicit `path === "/api/..."` route paths.
- All state-changing methods pass through a global same-origin JSON check and bounded-body check before route dispatch.
- State-changing methods also pass through the API rate limiter; rate-limit service errors fail closed with HTTP 503.
- `/api/health` is still behind Worker-level Access authentication because the Worker authenticates before invoking `handleApi`.
- Credential changes use the shared action-approval/control-plane authorization boundary.

### Tenant isolation evidence

- `tests/tenant-isolation.test.mjs` contains 25 service-level tests for selected foreign-owner read/mutation cases across AI Offices, Messenger, Knowledge, Tasks, Monitoring, MCP, Automation, Orchestration, and AI Workforce.
- `src/db.ts` derives seeded project IDs from the authenticated owner subject and scopes project/shortcut queries by owner.
- These tests cover selected services and query paths only. They are not a proof that all 54 routes, all SQL statements, exports, imports, analytics joins, and every identifier relationship are tenant-isolated.

### Current administration limitations

- `src/operations/admin-service.ts` seeds a single owner membership for each owner-scoped account and returns `membership_management_enabled: false`.
- The service explicitly reports that additional members require an identity/invitation flow.
- `tests/admin-control-plane.test.mjs` confirms that Administration currently exposes profile, preferences, and notifications only; no member, role, invitation, security-policy, or secret-management API is exposed.
- The application does not itself inspect Cloudflare Access JWT group claims or map an Access identity to an organization-owner membership record.

## Release-blocking gaps

1. **Organization identity model:** define a stable organization/tenant ID distinct from an individual Access `sub`, including migration and data ownership rules.
2. **Dynamic owner membership:** implement a trusted membership source, invitation lifecycle, active/suspended/revoked states, role permissions, and owner recovery. The read-only Cloudflare account-members API discovery is not yet integrated into the Worker.
3. **Access policy evidence:** verify the production Cloudflare Access application policy enforces the intended organization-owner population. The Worker source only verifies JWT authenticity and audience; it does not enforce group membership itself.
4. **Route-wide authorization coverage:** build a route-to-service-to-query authorization inventory for all 54 API routes, including nested identifiers, joins, pagination, exports, imports, and audit events. Add adversarial cross-tenant tests for every route class.
5. **Runtime verification:** execute authenticated Android and desktop tests with at least two distinct owner identities, and verify denied access, tenant isolation, session expiry, key rotation, and Access policy behavior.
6. **Independent security review:** inspect production Access policies, account membership, Worker bindings, rate-limit behavior, logging, and incident response. Source tests are not an independent penetration test.

## Current assessment

| Control | Assessment |
|---|---|
| Cloudflare Access JWT cryptographic validation | Implemented in source; production authenticated runtime acceptance outstanding |
| API authentication before application routes | Implemented in source |
| Same-origin JSON / bounded mutation body | Implemented in source; selected tests exist |
| API rate limiting | Implemented in source; production behavior not fully accepted |
| Tenant isolation | Partial evidence; 25 selected tests, not exhaustive |
| Dynamic organization membership | Not implemented |
| Application-enforced organization-owner role | Not implemented |
| Full 54-route authorization evidence | Not verified |
| Authenticated Android/desktop acceptance | Not verified |

**Do not mark Security or Organization complete. Do not deploy on the basis of this source audit.** No production, staging, database, settings, secret, or external-execution changes were made.

## Supplemental SQL ownership scan

A static scan of `src/api.ts` found 84 direct `DB.prepare(...).bind(...)` statements. Three SQL literals did not contain `owner_id` in the literal itself:

- The two `INSERT INTO shortcuts` statements. The interactive create route checks `ownsProject(env, ownerId, projectId)` before inserting. The backup import path creates new project IDs under the authenticated owner and inserts shortcuts against those newly generated IDs. These are indirect ownership controls and should remain covered by regression tests.
- The resource-inventory count query builds its `WHERE` clause dynamically. The filter array is initialized with `r.owner_id = ?` and the first bound value is the authenticated `ownerId`; the corresponding item query reuses the same filter.

This is a source-pattern scan, not a formal SQL taint analysis. It does not replace a full review of every service-layer statement, migration trigger, export/import edge case, or runtime cross-tenant test.
