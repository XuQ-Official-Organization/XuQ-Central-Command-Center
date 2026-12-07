import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFile } from "node:fs/promises";

const loadService = async () => {
  const source = await readFile(new URL("../src/operations/project-dependency-service.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
};

test("project dependency graph accepts an acyclic dependency chain", async () => {
  const { projectDependencyGraphHasCycle } = await loadService();
  const edges = [
    { project_id: "project-a", depends_on_project_id: "project-b" },
    { project_id: "project-b", depends_on_project_id: "project-c" }
  ];
  assert.equal(projectDependencyGraphHasCycle(edges, "project-c", ["project-d"]), false);
});

test("project dependency graph rejects direct and transitive cycles", async () => {
  const { projectDependencyGraphHasCycle } = await loadService();
  const edges = [
    { project_id: "project-a", depends_on_project_id: "project-b" },
    { project_id: "project-b", depends_on_project_id: "project-c" }
  ];
  assert.equal(projectDependencyGraphHasCycle(edges, "project-c", ["project-a"]), true);
  assert.equal(projectDependencyGraphHasCycle([{ project_id: "project-b", depends_on_project_id: "project-a" }], "project-a", ["project-b"]), true);
});

test("replacing a project's dependencies ignores its old edges before checking the new graph", async () => {
  const { projectDependencyGraphHasCycle } = await loadService();
  const edges = [
    { project_id: "project-a", depends_on_project_id: "project-b" },
    { project_id: "project-b", depends_on_project_id: "project-c" }
  ];
  assert.equal(projectDependencyGraphHasCycle(edges, "project-a", ["project-c"]), false);
});

test("project dependency service uses owner-scoped project and edge queries with an atomic audit batch", async () => {
  const source = await readFile(new URL("../src/operations/project-dependency-service.ts", import.meta.url), "utf8");
  assert.match(source, /SELECT id FROM projects WHERE id = \? AND owner_id = \?/);
  assert.match(source, /SELECT id FROM projects WHERE owner_id = \? AND id IN/);
  assert.match(source, /SELECT project_id, depends_on_project_id FROM project_dependencies WHERE owner_id = \?/);
  assert.match(source, /await env\.DB\.batch\(statements\)/);
  assert.match(source, /project\.dependencies\.replaced/);
});
