# EXECUTION ORDER 004 — 224-Capability Verification Progress

**Resumed:** 2026-12-21 (checkpoint created after session interruption; no prior PROGRESS.md existed for this project — the one in /data/home/restore/ belongs to a different project).

## Verified state (re-confirmed 2026-12-21 post-resume)

- Branch `main`, HEAD `7cdb8919`, tree clean except untracked `bun.lock`.
- Four repair commits present: `8e470555` (temp-file test harness), `01db3f3b` (route role hierarchy), `a20b254b` + `7cdb8919` (docs/checklist).
- Full test suite: **666/666 pass, 0 fail** (87 files) — re-run after resume.
- Evidence-citation audit (`/data/tmp/opencode/audit-evidence.mjs`): 224 rows checked, 3 citation-format mismatches, all confirmed **present in code** (citation errors in matrix, not missing functionality):
  - #70 `/api/task-runs/:id/status` → implemented as `PATCH /api/task-runs/:id` (src/api.ts:650).
  - #113 `/api/announcements/:id/publish|archive` → combined route regex at src/api.ts:2304.
  - #210 `public/sw.js` → served from `src/assets/sw.js.txt` at `/sw.js` (src/index.ts:80).

## Phase status

| Phase | Status |
|---|---|
| 1 — Validate repair batch | ✅ Complete (4 commits verified, suite green) |
| 2 — Audit 224 capabilities | 🔄 In progress (citation audit complete; per-capability verification records not yet written) |
| 3 — Implement missing functionality | Not started |
| 4 — Batch reporting | Pending first batch |
| 6 — Production gates review | Pending |

## Local runtime (for runtime evidence — no production touched)

- `wrangler dev` on 127.0.0.1:8791 was verified working pre-interruption (GET / 200, /api/health 401, /api/tasks 401; local D1 visible). Server was SIGKILLed at interruption — **restart needed**.
- Auth model for local testing (from src/cloudflare-access-session.ts): cookie `xuq_cloudflare_session` = base64url(32 random bytes); DB rows needed: `cloudflare_access_sessions` (sha256 hash), `organization_memberships` (org `xuq-central-command-center`, active, role), `organization_external_identities` (provider `cloudflare_access`, active, `verified_at` fresh), `organizations` (active).
- Constraint: membership recheck fires when `verified_at` older than 60s and calls Cloudflare API; without `CLOUDFLARE_ACCOUNT_ID`/`CLOUDFLARE_MEMBERSHIP_API_TOKEN` it returns unavailable → session rejected. **Mitigation:** keep `verified_at` fresh (touch before/during test bursts).

## Next steps (in order)

1. Restart `wrangler dev` (port 8791), seed local D1 with org/membership/identity/session.
2. Authenticated smoke test: `/api/health`, `/api/tasks`, `/api/notifications`, route-policy 403s.
3. Begin Phase 2 batch 1: per-capability verification records for Command and Control (IDs 1–12) + Ecosystem Management (13–24), starting with code-level acceptance-criteria checks.
4. Fix the 3 matrix citation errors in the same doc batch.
5. Commit doc/ledger updates in logical batches (local commits authorized; no PR merges/deploys).

## Authorization guardrails (unchanged)

No PR merges, production deploys/writes, staging writes, settings/secrets changes, paid AI, or external MCP execution without explicit owner approval.