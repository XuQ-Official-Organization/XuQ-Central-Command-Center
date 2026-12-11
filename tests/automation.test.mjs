import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFile } from "node:fs/promises";

const loadService = async () => {
  const source = await readFile(new URL("../src/operations/automation-service.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
};

test("Automation schema enforces immutable versions, disabled triggers, dry-run-only runs, and bounded steps", async () => {
  const sql = await readFile(new URL("../migrations/0019_automation_planning.sql", import.meta.url), "utf8");
  for (const table of ["automation_workflows", "automation_versions", "automation_triggers", "automation_runs", "automation_run_steps", "automation_events"]) {
    assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS " + table));
  }
  assert.match(sql, /automation_workflows_status_transition/);
  assert.match(sql, /automation_versions_owner_insert/);
  assert.match(sql, /automation_versions_no_update/);
  assert.match(sql, /automation_versions_no_delete/);
  assert.match(sql, /automation_triggers_enabled_guard/);
  assert.match(sql, /automation_runs_owner_insert/);
  assert.match(sql, /automation_runs_identity_immutable/);
  assert.match(sql, /automation_runs_status_transition/);
  assert.match(sql, /automation_run_steps_owner_insert/);
  assert.match(sql, /automation_run_steps_no_update/);
  assert.match(sql, /automation_events_no_update/);
  assert.match(sql, /automation_events_no_delete/);
  assert.match(sql, /CHECK\(enabled = 0\)/);
  assert.match(sql, /CHECK\(execution_mode = 'dry_run'\)/);
  assert.match(sql, /CHECK\(step_count BETWEEN 1 AND 25\)/);
  assert.match(sql, /CHECK\(retry_limit BETWEEN 0 AND 3\)/);
  assert.match(sql, /CHECK\(timeout_ms BETWEEN 100 AND 120000\)/);
});

test("Automation workflow, trigger, status, and cancellation mutations commit audit events atomically", async () => {
  const source = await readFile(new URL("../src/operations/automation-service.ts", import.meta.url), "utf8");
  assert.ok(source.includes("INSERT INTO automation_events") && source.includes("WHERE changes() = 1"));
  assert.ok(source.includes("env.DB.batch(["));
  assert.ok(source.includes("automation.workflow.status.changed"));
  assert.ok(source.includes("automation.trigger.created"));
  assert.ok(source.includes("automation.run.cancelled"));
  assert.doesNotMatch(source, /appendAutomationEvent/);
  assert.match(source, /enabled: false/);
  assert.match(source, /execution_mode: "dry_run"/);
});

test("Automation workflow lifecycle is explicit and archived workflows are terminal", async () => {
  const service = await loadService();
  assert.equal(service.canTransitionAutomationWorkflow("draft", "ready"), true);
  assert.equal(service.canTransitionAutomationWorkflow("ready", "paused"), true);
  assert.equal(service.canTransitionAutomationWorkflow("paused", "ready"), true);
  assert.equal(service.canTransitionAutomationWorkflow("archived", "ready"), false);
  assert.equal(service.canTransitionAutomationWorkflow("ready", "draft"), false);
});

test("Automation planner bounds steps and maps write, provider, MCP, and paid-AI actions to blocked risks", async () => {
  const source = await readFile(new URL("../src/operations/automation-service.ts", import.meta.url), "utf8");
  assert.match(source, /"task\.create": "internal_write"/);
  assert.match(source, /"provider\.write": "provider_write"/);
  assert.match(source, /"mcp\.call": "external_execution"/);
  assert.match(source, /"ai\.invoke_paid": "paid_ai"/);
  assert.match(source, /step\.risk_level === "read" \? "planned" : "blocked"/);
  assert.match(source, /requiresApproval = steps\.some\(\(step\) => step\.risk_level !== "read"\)/);
  assert.match(source, /execution_mode: "dry_run"/);
  assert.ok(source.includes("createAutomationVersion"));
  assert.ok(source.includes("listAutomationVersions"));
  assert.match(source, /timeout < 100 \|\| timeout > 120000/);
  assert.match(source, /retries < 0 \|\| retries > 3/);
  assert.doesNotMatch(source, /fetch\(|dispatchAgent|executeWorkflow|runAutomation/);
});

test("Automation steps validate owner-scoped canonical Task, Agent, and Orchestrator references", async () => {
  const source = await readFile(new URL("../src/operations/automation-service.ts", import.meta.url), "utf8");
  assert.match(source, /"orchestrator\.plan": "internal_write"/);
  assert.match(source, /validateAutomationReferences/);
  assert.match(source, /SELECT id FROM tasks WHERE id = \? AND owner_id = \?/);
  assert.match(source, /SELECT id FROM agent_profiles WHERE id = \? AND owner_id = \? AND status = 'available'/);
  assert.match(source, /SELECT id FROM orchestration_plans WHERE id = \? AND owner_id = \? AND status IN \('draft','ready'\)/);
  assert.match(source, /automation_task_not_found/);
  assert.match(source, /automation_agent_not_available/);
  assert.match(source, /automation_plan_not_found/);
  assert.match(source, /await validateAutomationReferences\(env, ownerId, steps\)/);
  assert.doesNotMatch(source, /createTask\(|updateTask\(|assignAgentToTask\(|createOrchestrationPlan\(/);
});

test("Automation APIs expose workflow definition, disabled triggers, dry-run plans, and cancellation only", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  for (const route of ["/api/automations", "automationRunsMatch", "automationStatusMatch", "automationTriggersMatch", "automationRunStepsMatch", "automationRunCancelMatch", "automationEventsMatch"]) {
    assert.ok(api.includes(route), "Missing Automation API route: " + route);
  }
  assert.ok(api.includes("createAutomationWorkflow(env, ownerId, actorSubject"));
  assert.ok(api.includes("createAutomationVersion(env, ownerId, actorSubject"));
  assert.ok(api.includes("listAutomationVersions(env, ownerId"));
  assert.ok(api.includes("planAutomationRun(env, ownerId, actorSubject"));
  assert.ok(api.includes("createAutomationTrigger(env, ownerId, actorSubject"));
  assert.ok(api.includes("cancelAutomationRun(env, ownerId, actorSubject"));
  assert.ok(!api.includes("executeAutomation"));
  assert.ok(api.includes('code === "automation_status_conflict" ? 409 : 400'));
});

test("Automation audit history is bounded, owner-scoped, and safely parses event details", async () => {
  const service = await loadService();
  const calls = [];
  const env = { DB: { prepare(sql) {
    return {
      sql, bindings: [],
      bind(...values) { this.bindings = values; calls.push({ sql, bindings: values }); return this; },
      async all() { return { results: [
        { id: "event-1", workflow_id: "workflow-1", actor_id: "owner-1", event_type: "automation.workflow.created", details_json: "{\"version\":1}", created_at: "2026-12-07T00:00:00.000Z" },
        { id: "event-2", workflow_id: "workflow-1", actor_id: "owner-1", event_type: "automation.run.cancelled", details_json: "invalid-json", created_at: "2026-12-06T00:00:00.000Z" }
      ] }; }
    };
  } } };
  const events = await service.listAutomationEvents(env, "owner-1", "workflow-1");
  assert.equal(events.length, 2);
  assert.deepEqual(events[0].details, { version: 1 });
  assert.deepEqual(events[1].details, {});
  assert.ok(calls[0].sql.includes("WHERE owner_id = ? AND workflow_id = ?"));
  assert.ok(calls[0].sql.includes("ORDER BY created_at DESC, id DESC LIMIT 100"));
  assert.deepEqual(calls[0].bindings, ["owner-1", "workflow-1"]);
});

test("Automation UI provides bounded workflow definitions and dry-run inspection without execution controls", async () => {
  const [html, app, appSource, styles, styleSource] = await Promise.all([
    readFile(new URL("../public/index.html", import.meta.url), "utf8"),
    readFile(new URL("../public/app.js", import.meta.url), "utf8"),
    readFile(new URL("../src/assets/app.js.txt", import.meta.url), "utf8"),
    readFile(new URL("../public/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/assets/styles.css.txt", import.meta.url), "utf8")
  ]);
  assert.ok(html.includes('data-view="automation"'));
  assert.ok(html.includes('id="automation-section"'));
  assert.ok(html.includes('id="automation-form"'));
  assert.ok(html.includes("Execution disabled · Triggers disabled"));
  assert.ok(app.includes("Create immutable next version"));
  assert.ok(app.includes("/versions"));
  assert.ok(app.includes("loadAutomation"));
  assert.ok(app.includes('"/events"'));
  assert.ok(app.includes("Audit history"));
  assert.ok(app.includes("state.automationEvents"));
  assert.ok(app.includes("Create dry-run plan"));
  assert.ok(app.includes("No workflow step was executed"));
  assert.equal(app, appSource);
  assert.ok(styles.includes(".automation-form"));
  assert.equal(styles, styleSource);
});


test("Automation workflow, trigger, status, and cancellation changes commit audit events atomically", async () => {
  const source = await readFile(new URL("../src/operations/automation-service.ts", import.meta.url), "utf8");
  const functionBody = (name) => {
    const start = source.indexOf(`export async function ${name}`);
    assert.ok(start >= 0, `missing ${name}`);
    const next = source.indexOf("\\nexport async function ", start + 1);
    return source.slice(start, next < 0 ? source.length : next);
  };
  for (const name of ["createAutomationWorkflow", "updateAutomationWorkflowStatus", "createAutomationTrigger", "cancelAutomationRun"]) {
    const body = functionBody(name);
    assert.ok(body.includes("env.DB.batch(["), `${name} must use an atomic D1 batch`);
    assert.ok(body.includes("automation_events"), `${name} must write its audit event in the batch`);
  }
});


test("Automation schedule definitions are strict, UTC-only, and bounded to unambiguous calendar recurrences", async () => {
  const service = await loadService();
  assert.deepEqual(service.normalizeAutomationScheduleConfig({ frequency: "daily", time_utc: "09:05" }), {
    frequency: "daily", time_utc: "09:05"
  });
  assert.deepEqual(service.normalizeAutomationScheduleConfig({ frequency: "weekly", time_utc: "09:05", day_of_week: 1 }), {
    frequency: "weekly", time_utc: "09:05", day_of_week: 1
  });
  assert.deepEqual(service.normalizeAutomationScheduleConfig({ frequency: "monthly", time_utc: "09:05", day_of_month: 28 }), {
    frequency: "monthly", time_utc: "09:05", day_of_month: 28
  });
  for (const invalid of [
    {}, { frequency: "daily", time_utc: "24:00" }, { frequency: "daily", time_utc: "9:05" },
    { frequency: "weekly", time_utc: "09:00", day_of_week: 7 },
    { frequency: "monthly", time_utc: "09:00", day_of_month: 29 },
    { frequency: "daily", time_utc: "09:00", timezone: "Asia/Manila" },
    { frequency: "daily", time_utc: "09:00", day_of_week: 1 }
  ]) assert.throws(() => service.normalizeAutomationScheduleConfig(invalid), /automation_schedule_config_invalid/);
});

test("Automation schedule conflict analysis detects exact recurrence collisions and ignores non-overlapping schedules", async () => {
  const service = await loadService();
  const result = service.findAutomationScheduleConflicts([
    { id: "trigger-a", workflow_id: "workflow-a", workflow_name: "Daily reports", config_json: JSON.stringify({ frequency: "daily", time_utc: "09:00" }) },
    { id: "trigger-b", workflow_id: "workflow-b", workflow_name: "Morning digest", config_json: JSON.stringify({ frequency: "daily", time_utc: "09:00" }) },
    { id: "trigger-c", workflow_id: "workflow-c", workflow_name: "Evening digest", config_json: JSON.stringify({ frequency: "daily", time_utc: "18:00" }) },
    { id: "trigger-d", workflow_id: "workflow-d", workflow_name: "Monday check", config_json: JSON.stringify({ frequency: "weekly", time_utc: "09:00", day_of_week: 1 }) },
    { id: "trigger-invalid", workflow_id: "workflow-x", workflow_name: "Legacy schedule", config_json: "{}" }
  ]);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflict_count, 1);
  assert.equal(result.conflicts_truncated, false);
  assert.equal(result.conflicts[0].trigger_a.workflow_id, "workflow-a");
  assert.equal(result.conflicts[0].trigger_b.workflow_id, "workflow-b");
  assert.equal(result.invalid_schedule_count, 1);
  const large = service.findAutomationScheduleConflicts(Array.from({ length: 40 }, (_, index) => ({
    id: "bulk-" + String(index).padStart(3, "0"), workflow_id: "workflow-" + index, workflow_name: "Workflow " + index,
    config_json: JSON.stringify({ frequency: "daily", time_utc: "09:00" })
  })));
  assert.equal(large.conflict_count, 780);
  assert.equal(large.conflicts.length, 100);
  assert.equal(large.conflicts_truncated, true);
});

test("Automation schedule conflict API analysis remains owner-scoped and reports only conflicts involving the requested workflow", async () => {
  const service = await loadService();
  const rows = [
    { id: "a", workflow_id: "workflow-a", workflow_name: "A", config_json: '{"frequency":"daily","time_utc":"08:00"}' },
    { id: "b", workflow_id: "workflow-b", workflow_name: "B", config_json: '{"frequency":"daily","time_utc":"08:00"}' },
    { id: "c", workflow_id: "workflow-c", workflow_name: "C", config_json: '{"frequency":"daily","time_utc":"08:00"}' }
  ];
  const queries = [];
  const env = { DB: { prepare(sql) {
    return { bind(...values) { queries.push({ sql, values }); return this; },
      async first() { return { id: "workflow-a" }; },
      async all() { return { results: rows }; } };
  } } };
  const result = await service.getAutomationScheduleConflicts(env, "owner-1", "workflow-a");
  assert.equal(result.conflicts.length, 2);
  assert.equal(result.conflict_count, 2);
  assert.equal(result.analysis_truncated, false);
  assert.equal(result.scanned_schedule_count, 3);
  assert.ok(queries.every((query) => query.values.includes("owner-1")));
  assert.ok(queries.some((query) => query.sql.includes("t.owner_id = ?") && query.sql.includes("ORDER BY CASE WHEN t.workflow_id = ?") && query.sql.includes("LIMIT 1001")));
  assert.equal(result.invalid_schedule_count, 0);
});

test("Automation schedule trigger creation rejects malformed recurrence definitions before database writes", async () => {
  const service = await loadService();
  const env = { DB: { prepare() { throw new Error("database_should_not_be_called"); } } };
  await assert.rejects(
    service.createAutomationTrigger(env, "owner-1", "actor-1", "workflow-1", "schedule", { frequency: "daily", time_utc: "25:00" }),
    /automation_schedule_config_invalid/
  );
});

test("Automation schedule conflict endpoint and UI control are wired without enabling scheduled execution", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.ok(api.includes("/schedule-conflicts"));
  assert.ok(api.includes("/dependency-analysis"));
  assert.ok(api.includes("getAutomationScheduleConflicts"));
  assert.ok(api.includes("automation_schedule_config_invalid"));
  assert.ok(app.includes("data-check-automation-schedules"));
  assert.ok(app.includes("/schedule-conflicts"));
  assert.ok(app.includes("Triggers remain disabled."));
  assert.ok(app.includes("Scheduling and event execution remain off."));
});

test("Automation schedule conflict analysis bounds workspace scans and discloses truncation", async () => {
  const service = await loadService();
  const rows = Array.from({ length: 1001 }, (_, index) => ({
    id: "trigger-" + String(index).padStart(4, "0"), workflow_id: index === 0 ? "workflow-target" : "workflow-other",
    workflow_name: "Workflow " + index, config_json: JSON.stringify({ frequency: "daily", time_utc: "09:00" })
  }));
  const env = { DB: { prepare(sql) {
    return { bind() { return this; }, async first() { return { id: "workflow-target" }; }, async all() { return { results: rows }; } };
  } } };
  const result = await service.getAutomationScheduleConflicts(env, "owner-1", "workflow-target");
  assert.equal(result.analysis_truncated, true);
  assert.equal(result.scanned_schedule_count, 1000);
  assert.equal(result.conflicts_truncated, true);
  assert.equal(result.conflicts.length, 100);
  assert.equal(result.conflict_count, 999);
});

test("Automation schedule conflict count is scoped to the selected workflow", async () => {
  const service = await loadService();
  const schedules = [
    { id: "a1", workflow_id: "target", workflow_name: "Target", config_json: '{"frequency":"daily","time_utc":"09:00"}' },
    { id: "a2", workflow_id: "target", workflow_name: "Target", config_json: '{"frequency":"daily","time_utc":"09:00"}' },
    { id: "b1", workflow_id: "other-a", workflow_name: "Other A", config_json: '{"frequency":"daily","time_utc":"09:00"}' },
    { id: "c1", workflow_id: "other-b", workflow_name: "Other B", config_json: '{"frequency":"daily","time_utc":"09:00"}' }
  ];
  const all = service.findAutomationScheduleConflicts(schedules);
  const selected = service.findAutomationScheduleConflicts(schedules, "target");
  assert.equal(all.conflict_count, 6);
  assert.equal(selected.conflict_count, 5);
  assert.equal(selected.conflicts.length, 5);
  assert.ok(selected.conflicts.every((item) => item.trigger_a.workflow_id === "target" || item.trigger_b.workflow_id === "target"));
});

test("Automation dependency analysis validates references, rejects cycles, and computes deterministic order", async () => {
  const service = await loadService();
  const result = service.analyzeAutomationDependencies([
    { risk_level: "read", depends_on: [] },
    { risk_level: "read", depends_on: [1] },
    { risk_level: "read", depends_on: [] },
    { risk_level: "read", depends_on: [2, 3] }
  ]);
  assert.deepEqual(result.execution_order, [1, 3, 2, 4]);
  assert.deepEqual(result.steps.map((step) => step.step_number), [1, 3, 2, 4]);
  assert.ok(result.steps.every((step) => step.status === "ready"));
  assert.throws(() => service.analyzeAutomationDependencies([{ depends_on: [2] }, { depends_on: [1] }]), /automation_dependency_cycle/);
  assert.throws(() => service.analyzeAutomationDependencies([{ depends_on: [1] }]), /automation_dependencies_invalid/);
  assert.throws(() => service.analyzeAutomationDependencies([{ depends_on: [3] }]), /automation_dependencies_invalid/);
  const blocked = service.analyzeAutomationDependencies([
    { risk_level: "provider_write", depends_on: [] },
    { risk_level: "read", depends_on: [1] }
  ]);
  assert.equal(blocked.steps[0].status, "blocked");
  assert.match(blocked.steps[0].reason, /requires approval/);
  assert.equal(blocked.steps[1].status, "blocked");
  assert.match(blocked.steps[1].reason, /Depends on a step/);
});

test("Automation dependency migration preserves existing run-step rows and constrains dependency JSON", async () => {
  const migration = await readFile(new URL("../migrations/0039_automation_dependencies.sql", import.meta.url), "utf8");
  assert.match(migration, /ALTER TABLE automation_run_steps ADD COLUMN dependency_json TEXT NOT NULL DEFAULT '\[\]' CHECK\(json_valid\(dependency_json\)\)/);
  assert.match(migration, /DEFAULT '\[\]'/);
});


test("Automation performance analytics are read-only, owner-scoped, and bounded to a 90-day window", async () => {
  const service = await loadService();
  const queries = [];
  const env = { DB: { prepare(sql) {
    const query = { sql, bindings: [] };
    return {
      bind(...values) { query.bindings = values; queries.push(query); return this; },
      async all() {
        if (sql.includes("FROM automation_workflows")) return { results: [
          { status: "ready", count: 2 }, { status: "draft", count: 1 }
        ] };
        if (sql.includes("FROM automation_run_steps")) return { results: [
          { risk_level: "read", status: "planned", count: 3 },
          { risk_level: "provider_write", status: "blocked", count: 2 }
        ] };
        if (sql.includes("date(created_at)")) return { results: [
          { day: "2026-12-10", total: 2, planned: 1, cancelled: 1 }
        ] };
        return { results: [] };
      },
      async first() {
        return { total: 2, planned: 1, cancelled: 1, approval_required: 1 };
      }
    };
  } } };
  const result = await service.getAutomationPerformanceAnalytics(env, "owner-analytics", 365);
  assert.equal(result.window_days, 90);
  assert.deepEqual(result.workflows, { total: 3, draft: 1, ready: 2, paused: 0, archived: 0 });
  assert.deepEqual(result.runs, { total: 2, planned: 1, cancelled: 1, approval_required: 1 });
  assert.equal(result.steps.total, 5);
  assert.equal(result.steps.blocked, 2);
  assert.deepEqual(result.steps.by_risk, [
    { risk_level: "provider_write", count: 2, blocked: 2 },
    { risk_level: "read", count: 3, blocked: 0 }
  ]);
  assert.equal(result.daily[0].day, "2026-12-10");
  assert.ok(queries.length >= 4);
  assert.ok(queries.every((query) => query.bindings[0] === "owner-analytics"));
  assert.ok(queries.filter((query) => query.bindings.length > 1).every((query) => query.bindings[1] === "-90 days"));
  assert.ok(queries.every((query) => /owner_id = \?/.test(query.sql)));
});

test("Automation performance analytics API and UI disclose dry-run-only metrics", async () => {
  const [api, html, app, appSource] = await Promise.all([
    readFile(new URL("../src/api.ts", import.meta.url), "utf8"),
    readFile(new URL("../public/index.html", import.meta.url), "utf8"),
    readFile(new URL("../public/app.js", import.meta.url), "utf8"),
    readFile(new URL("../src/assets/app.js.txt", import.meta.url), "utf8")
  ]);
  assert.ok(api.includes("/api/automations/analytics"));
  assert.ok(api.includes("getAutomationPerformanceAnalytics(env, ownerId"));
  assert.ok(html.includes('id="automation-analytics-title"'));
  assert.ok(html.includes("These metrics do not represent executed work"));
  assert.ok(app.includes("/api/automations/analytics?days=30"));
  assert.ok(app.includes("BLOCKED STEPS"));
  assert.equal(app, appSource);
});
