# Deployment runbook

Deployment is intentionally not automatic.

## Prerequisites

- Approved Cloudflare account and Worker name.
- D1 database created and its actual database ID copied into `wrangler.toml`.
- D1 migration applied.
- Cloudflare Access application and policy created for the app hostname.
- Worker variables `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` configured through approved Cloudflare settings.
- Static Assets and Worker routing verified in a non-production environment first.

## Controlled steps

1. Create the D1 database only after explicit approval.
2. Replace the D1 placeholder with the actual database ID.
3. Apply `migrations/0001_init.sql` to the approved database.
4. Create a Cloudflare Access self-hosted application and restrict it to the owner's identity.
5. Configure the Access team domain and application audience on the Worker.
6. Deploy to staging and verify authentication, CRUD, export/import, and mobile layout.
7. Review security and logs.
8. Obtain explicit production deployment approval before production release.

Do not add a push-to-deploy workflow. Production deployment must remain a deliberate, manually approved action.
