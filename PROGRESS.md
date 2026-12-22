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

## Progress log

### 2026-12-21 (post-resume session)

1. ✅ Re-verified repair batch (4 commits, 666/666 suite, 3 citation mismatches confirmed as matrix-only errors).
2. ✅ Built reproducible local runtime harness (`scripts/local-runtime/bootstrap.sh|touch.sh|smoke.sh`):
   - `wrangler dev` on 127.0.0.1:8791; migrations applied via `wrangler d1 migrations apply --local` (42 migrations).
   - Seeded canonical org + owner/operator identities/sessions + legacy partition-B control-plane fixture.
   - Applied shared-workspace consolidation **through the real authenticated API** (preview → fingerprint → apply) → status `complete`.
   - Smoke battery: **18/18 read endpoints 200**; role enforcement verified (operator read 200; `/api/admin` 403 `administrator_required`; owner-only bootstrap 403 `owner_required`; no session 401).
3. ✅ **Found + fixed a real production defect via runtime evidence** (commit `29f806bc`):
   - `POST/PATCH /api/tasks` with missing or whitespace-only `workspace_id` sent `''` → aborted on real-D1 `tasks_workspace_owner` triggers (`D1_ERROR: task workspace owner mismatch`). Mock-DB tests could not catch this.
   - Fixed all 3 task-route sites to normalize to SQL NULL; regression test added; runtime-verified 201/200 with `workspace_id: null`.
   - Also fixed latent `tsc` error in `workspace-route-policy.ts` (typed `ROLE_HIERARCHY` as `Record<string, number>`).
   - Suite now **667/667**, typecheck clean.
4. ⚠️ Constraint learned: owner-scoped tables + append-only event tables make scratch-DB pollution permanent; any stray row with a non-canonical `owner_id` flips migration status to `blocked`. All test writes must go through the API (which binds the canonical owner) — never raw CLI inserts with arbitrary owner ids. Recovery = wipe `.wrangler/state` + re-bootstrap.

### Batch 1 complete (commit `b072e2fd`)

- ✅ Citation audit extended: combined-route regexes + text-module assets recognized → **224/224 rows clean**.
- ✅ Matrix citation errors fixed: #70 (`PATCH /api/task-runs/:id`), #210 (Worker-served PWA assets). #113 confirmed valid (combined `(publish|archive)` route).
- ✅ `scripts/local-runtime/probe-batch1.sh`: **24/24 pass** — including project hierarchy, dependency edges, cycle rejection (409), impact analysis, orchestration plan creation + simulation, notification read-all/prefs, project lifecycle patch, and the independent-Owner project-deletion gate (403 fail-closed, by design).
- ✅ `docs/CAPABILITY_VERIFICATION.md` created: per-capability ledger for IDs 1–24 (Implemented/Tested/CodeVer/RuntimeVer-local/ProdAccepted + gaps classified engineering vs approval-gated).
- Learned: probe helper must send Origin/Content-Type on all mutations (same-origin guard); project DELETE requires second-Owner approval (verified).

## Next steps (in order)

1. Batch 2: IDs 25–38 (Engineering and GitHub) — extract claims, runtime-probe GitHub routes (expect fail-closed without live installation — itself evidence), record ledger entries.
2. Continue domain batches 3–20; UI-session (Playwright) evidence pass for frontend-only capabilities (#2, #3, etc.) when queued.
3. Commit doc/ledger updates in logical batches (local commits authorized; no PR merges/deploys).

## Authorization guardrails (unchanged)

No PR merges, production deploys/writes, staging writes, settings/secrets changes, paid AI, or external MCP execution without explicit owner approval.