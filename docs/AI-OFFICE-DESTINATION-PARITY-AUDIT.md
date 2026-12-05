# aûXQént AI Office destination parity audit

**Audit date:** 2026-12-05  
**Command Center source:** `feat/true-xuq-central-command-center`  
**AI Office repository:** `XuQ-Official-Organization/auXQent-AI-Office`  
**AI Office default branch checked:** `main` at `211828fcb51103af6e65227340fde938225a4e88e`  
**Transfer snapshot:** `transfer/command-center-ai-operations` at `d06afde3c5ef1b07aa70db16e312a212932c2334`

## Executive result

The 72-file transfer is present and readable in the AI Office repository. It is a preserved source snapshot, not a native implementation. A read-only inspection of AI Office `main` shows a working backend foundation for task execution, orchestration, automation scheduling/runs, policy, quota, rate limiting, and retention. It does **not** yet show native equivalents for the full transferred UI, AI Workforce, Central Agent, AI Offices, Messenger, Knowledge, AI Provider control plane, MCP registry, or the transferred monitoring/analytics/admin screens and services.

Therefore, it is not safe to delete the corresponding Command Center implementation yet. The source transfer prevents loss, but does not establish destination parity or production-ready integration.

## 1. Transfer snapshot evidence

The transfer branch contains 72 unique source files under `_transfer/command-center-ai-operations/source/`, grouped as:

- `src/api.ts`, `src/types.ts`, `src/assets/*`
- AI provider registry/service source
- credential-vault integration source
- 18 AI Operations service modules under `src/operations/`
- three frontend assets: `public/app.js`, `public/index.html`, `public/styles.css`
- 16 migration files: `0005`, `0006`, and `0008` through `0022`
- 23 regression-test files
- four architecture, checklist, threat-model, and integration documents

The snapshot README explicitly prohibits overwriting active AI Office implementations and applying the imported migrations directly.

## 2. Native AI Office main evidence

The native `main` branch currently contains these backend source modules:

- `auth.ts`, `index.ts`, `types.ts`
- `task-actions.ts`, `task-executor.ts`, `task-queue.ts`, `task-state.ts`
- `orchestration.ts`
- `automation-runs.ts`, `automation-scheduler.ts`
- `policy.ts`, `quota.ts`, `rate-limit.ts`, `retention.ts`

Its native tests include API, automation runs/scheduler, orchestration, policy, quota, rate limit, retention, scheduled maintenance, task executor, task queue, and task state tests. Native UI assets exist under `public/`.

This proves there is meaningful native execution infrastructure to reconcile with the transferred Task Engine, Orchestrator, and Automation code. It does not prove those modules are functionally equivalent or that the remaining AI Operations domains are natively implemented.

## 3. Related AI Office branches inspected

The repository also has feature branches for dynamic organization-owner auth, GitHub OAuth auth, provider-ready/disabled handling, preview isolation, and the XûQ Nexus foundation. These branches contain additional authentication/provider infrastructure, but they are not the default production baseline and must not be treated as merged native capabilities.

No branch was merged or modified during this audit.

## 4. Domain-by-domain destination decision

| Domain | Transferred source | Native main evidence | Decision |
|---|---|---|---|
| Task Engine | task services, lifecycle migrations, tests, UI | task executor/queue/state/actions and tests | Reconcile API contracts, lifecycle semantics, policy and schema; do not copy blindly |
| Orchestrator | orchestration service, plans migration, tests, UI | orchestration engine and tests | Compare plan model, retries, idempotency, and state transitions |
| Automation | automation service/planning migration/tests/UI | automation scheduler and runs | Compare schedule model, triggers, run state and safety gates |
| AI Workforce | agent service, workforce migration/tests/UI | no equivalent workforce service visible in main | Native implementation required or safely port missing capabilities |
| Central Agent | intake/control-plane service, migration/tests/UI | no equivalent central-agent service visible in main | Native implementation required or safely port |
| AI Offices | office/handoff services, migration/tests/UI | no equivalent office service visible in main | Native implementation required or safely port |
| Messenger | conversation/messenger service, migration/tests/UI | no equivalent messenger service visible in main | Native implementation required or safely port |
| Knowledge | knowledge service/library migration/tests/UI | no equivalent knowledge library service visible in main | Native implementation required or safely port |
| AI Providers | provider registry/service, migration/tests/UI | provider/vault code exists only on separate feature branches | Reconcile branch status, credentials, model routing, policy and billing gates |
| MCP | registry service/migration/tests/UI | no equivalent MCP registry visible in main | Native implementation required; execution stays disabled absent approval |
| AI monitoring | monitoring services/incidents/migration/tests/UI | generic maintenance/task tests only | Separate AI-run monitoring from ecosystem health |
| AI analytics | analytics services/snapshots/migration/tests/UI | no equivalent analytics domain visible in main | Native implementation required or safely port |
| AI administration/security | admin service, approval/policy/vault services and migrations/tests | auth/policy/rate-limit infrastructure exists | Split AI Office governance from Command Center governance; preserve independent audit/vault boundaries |

## 5. Migration handling

Never apply the transferred SQL files directly to either live database. The destination migration sequence must be reviewed against AI Office's current `db/migrations/` history, schema names, foreign keys, indexes, triggers, ownership model, and upgrade tests.

Initial candidates for AI Office reconciliation include task, workforce, knowledge, orchestration, monitoring, analytics, AI Office, messenger, automation, AI provider, MCP, and AI administration schemas. Provider credential-vault and action-approval foundations need special review because their original Command Center consumers may be shared or infrastructure-oriented. GitHub installation state and provider inventory remain Command Center-owned; they are not automatically AI Office migrations.

## 6. Required exit criteria before extraction from Command Center

- [ ] Compare every transferred service against native AI Office main and relevant feature branches.
- [ ] Select a single authoritative implementation per domain; record accepted source commit and destination path.
- [ ] Adapt types/contracts to AI Office's auth, task-state, policy, quota, rate-limit and retention conventions.
- [ ] Reconcile migration sequence and produce forward/rollback or safe upgrade plan.
- [ ] Port missing native UI screens and API routes with independent AI Office authorization.
- [ ] Port and adapt regression tests; include migration upgrade and failure-path tests.
- [ ] Verify no cross-database access, duplicate execution, implicit task synchronization, or shared secret storage.
- [ ] Verify paid AI, autonomous execution, provider mutations, and external MCP remain disabled until separately approved.
- [ ] Run AI Office CI/security/build checks on the destination branch and verify a non-production runtime.
- [ ] Only then remove the reconciled AI Office-owned code from the Command Center development branch.

**Status:** audit complete; native parity not established; extraction remains blocked. No production, staging, database, secret, or deployment changes were made.
