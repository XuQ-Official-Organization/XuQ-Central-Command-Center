# Organization membership administration

**Product:** XûQ Central Command Center  
**Implementation branch:** `feat/organization-membership-management-2026-12-08`  
**Schema foundation:** `migrations/0027_organization_tenant_identity.sql`

## Implemented in this change

| Method | Endpoint | Authorization | Behavior |
|---|---|---|---|
| GET | `/api/organizations/{organization_id}/members` | Active owner or administrator | Lists tenant membership records, including invited, active, suspended and revoked states. |
| PATCH | `/api/organizations/{organization_id}/members` | Active owner or administrator | Updates one existing member's role and status using `subject_id`, `role`, and `status` in the JSON body. |
| GET | `/api/organizations/{organization_id}/audit-events` | Active owner or administrator | Returns the latest 200 tenant audit events with parsed, bounded-by-record JSON details. |

Every actor is taken from the Cloudflare Access subject validated by the Worker. The API never accepts an actor subject from the browser.

## Role and lifecycle rules

| Actor | Can manage operator/viewer | Can manage administrator | Can manage owner | Can grant administrator/owner |
|---|---:|---:|---:|---:|
| Owner | Yes | Yes | Yes | Yes |
| Administrator | Yes | No | No | No |
| Operator | No | No | No | No |
| Viewer | No | No | No | No |

- Administrators cannot modify their own membership.
- Only active and suspended memberships can be updated through this API.
- Revoked memberships are terminal; re-entry requires a new invitation and acceptance.
- Invitation acceptance remains the only membership creation path.
- The database trigger prevents demotion, suspension, or deletion of the last active owner.
- Membership changes revalidate the actor's active tenant membership and current role in the mutation SQL, preventing a stale authorization check from surviving a concurrent suspension or role change.
- Membership changes and their audit events are written in one D1 batch.
- Audit events are append-only and the database requires the audit actor to be an active member.

## Tests

- SQLite-backed tests execute migration 0027 and verify tenant-scoped member listing.
- Role tests verify administrator restrictions and owner-only privileged role assignment.
- Last-owner tests verify the migration trigger and ensure failed changes leave no audit event.
- A race regression test suspends the administrator after the initial authorization read but before the write batch, verifying that the target membership remains unchanged and no audit event is appended.
- Revoked-membership tests verify that revoked records cannot be silently reactivated.
- API tests verify that routes use the authenticated Access subject and do not expose a direct deletion or invitation bypass.

## Explicitly incomplete release prerequisites

This API work does **not** provision the canonical XûQ organization or decide which Access subject is its initial owner. It does not establish the trusted dynamic Cloudflare account-member directory or map all legacy owner-scoped application tables into a shared tenant. It therefore does not yet authorize other modules to share records between organization members.

Before production use:
1. Confirm the authoritative Cloudflare account and dynamic member source with Agent Lee.
2. Approve a least-privilege Worker-side membership-directory credential and its rotation/revocation plan.
3. Establish the canonical organization ID and owner-subject mapping without inferring ownership from email domains.
4. Review the legacy data mapping and route-wide authorization design across all modules.
5. Add multi-identity adversarial tests and authenticated Android/desktop acceptance.
6. Review and separately approve migration 0027 before applying it to production.
7. Merge and deploy only after exact-SHA checks and owner approval.

No production or staging database writes, migrations, settings/secrets changes, deployment, paid AI, or external MCP execution are performed by this implementation branch.
