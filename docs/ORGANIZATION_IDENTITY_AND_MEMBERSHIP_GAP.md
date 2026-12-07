# Organization identity and membership architecture gap

## Verified current behavior

- `src/auth.ts` validates the Cloudflare Access JWT signature, issuer, audience, expiration and not-before claim.
- `src/index.ts` passes the authenticated Access subject (`identity.sub`) to the API as the current owner scope.
- `src/operations/admin-service.ts` seeds one `admin_memberships` record for that owner subject with role `owner`.
- The administration API returns `membership_management_enabled: false` and the reason `additional_members_require_an_explicit_identity_invitation_flow`.
- Current account profile and preferences are owner-scoped. There is no verified organization-wide tenant identifier or member-to-tenant mapping in the application identity contract.
- A Cloudflare Access policy that permits Cloudflare account members to reach the Worker does not itself provide the application with a safe organization member directory, invitation workflow, or shared-tenant authorization model.

## Consequence

The current application identity model is per Access subject, not a proven shared organization tenant. Do not combine users' owner-scoped records or treat a matching email domain as proof of organization membership. Do not add a fixed email allowlist as a substitute for dynamic Cloudflare account membership.

The dedicated Organization view now exposes the owner-scoped profile, current membership records, role catalog and explicit membership-management availability state on desktop and mobile. It is a read-only foundation only; the Organization module is still not complete.

## Required implementation before Organization can be verified

1. Establish a stable organization/tenant identifier independent of an individual Access subject.
2. Define a trusted server-side mapping from authenticated Access subjects to that tenant.
3. Integrate a least-privilege Cloudflare account/Access membership source for dynamic membership discovery and lifecycle reconciliation. Agent Lee must confirm the correct Cloudflare account and permissions; credentials must remain in Worker secrets and never be exposed to browser code.
4. Implement invitations, acceptance, suspension, removal, member status, and role assignment with explicit authorization and audit events.
5. Enforce tenant membership and role permissions in every organization-scoped API query and mutation; do not rely on hidden UI controls.
6. Add migrations, backfill/rollback strategy, cross-tenant isolation tests, invitation lifecycle tests, audit tests, and authenticated multi-user runtime acceptance.
7. Preserve existing owner-scoped records until a reviewed migration explicitly maps them to the correct tenant. Never infer or bulk-move ownership.

## Owner / Agent Lee handoff — defer until implementation is ready

- Confirm which Cloudflare Access team/account member directory is authoritative for the Command Center.
- Confirm availability of a least-privilege, server-side credential for member enumeration and lifecycle verification, without weakening the existing Access policy.
- Approve the tenant identity mapping and legacy owner-data migration plan before any production data mutation.

## Current status

Blocked for full implementation by the missing shared-tenant identity contract and Cloudflare member-directory integration. No production settings, secrets, database, or Access policy were changed while documenting this gap.
