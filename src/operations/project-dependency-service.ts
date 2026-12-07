import type { Env } from "../types";

export interface ProjectDependency {
  id: string;
  project_id: string;
  depends_on_project_id: string;
  depends_on_name: string;
  created_at: string;
}

export async function listProjectDependencies(env: Env, ownerId: string, projectId: string): Promise<ProjectDependency[]> {
  const project = await env.DB.prepare("SELECT id FROM projects WHERE id = ? AND owner_id = ?")
    .bind(projectId, ownerId).first<{ id: string }>();
  if (!project) throw new Error("project_not_found");
  const result = await env.DB.prepare(
    "SELECT d.id, d.project_id, d.depends_on_project_id, p.name AS depends_on_name, d.created_at FROM project_dependencies d JOIN projects p ON p.id = d.depends_on_project_id AND p.owner_id = d.owner_id WHERE d.owner_id = ? AND d.project_id = ? ORDER BY p.name, d.id"
  ).bind(ownerId, projectId).all<ProjectDependency>();
  return result.results;
}

export function projectDependencyGraphHasCycle(
  existingEdges: readonly { project_id: string; depends_on_project_id: string }[],
  projectId: string,
  dependencyIds: readonly string[]
): boolean {
  const graph = new Map<string, Set<string>>();
  const addEdge = (from: string, to: string) => {
    const edges = graph.get(from) ?? new Set<string>();
    edges.add(to);
    graph.set(from, edges);
  };
  for (const edge of existingEdges) {
    if (edge.project_id !== projectId) addEdge(edge.project_id, edge.depends_on_project_id);
  }
  for (const dependencyId of dependencyIds) addEdge(projectId, dependencyId);
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const hasCycle = (node: string): boolean => {
    if (visiting.has(node)) return true;
    if (visited.has(node)) return false;
    visiting.add(node);
    for (const dependency of graph.get(node) ?? []) if (hasCycle(dependency)) return true;
    visiting.delete(node);
    visited.add(node);
    return false;
  };
  for (const node of graph.keys()) if (hasCycle(node)) return true;
  return false;
}

export async function replaceProjectDependencies(
  env: Env,
  ownerId: string,
  actorId: string,
  projectId: string,
  dependencyIdsValue: unknown
): Promise<ProjectDependency[]> {
  if (!Array.isArray(dependencyIdsValue) || dependencyIdsValue.length > 100 ||
      dependencyIdsValue.some((id) => typeof id !== "string" || !id.trim() || id.length > 80)) {
    throw new Error("project_dependencies_invalid");
  }
  const dependencyIds = [...new Set(dependencyIdsValue as string[])];
  if (dependencyIds.length !== dependencyIdsValue.length) throw new Error("project_dependencies_duplicate");
  if (dependencyIds.includes(projectId)) throw new Error("project_dependency_self");
  const project = await env.DB.prepare("SELECT id FROM projects WHERE id = ? AND owner_id = ?")
    .bind(projectId, ownerId).first<{ id: string }>();
  if (!project) throw new Error("project_not_found");
  if (dependencyIds.length) {
    const placeholders = dependencyIds.map(() => "?").join(", ");
    const owned = await env.DB.prepare(
      "SELECT id FROM projects WHERE owner_id = ? AND id IN (" + placeholders + ")"
    ).bind(ownerId, ...dependencyIds).all<{ id: string }>();
    if (owned.results.length !== dependencyIds.length) throw new Error("project_dependency_not_found");
  }

  const existing = await env.DB.prepare(
    "SELECT project_id, depends_on_project_id FROM project_dependencies WHERE owner_id = ?"
  ).bind(ownerId).all<{ project_id: string; depends_on_project_id: string }>();
  if (projectDependencyGraphHasCycle(existing.results, projectId, dependencyIds)) throw new Error("project_dependency_cycle");

  const statements = [
    env.DB.prepare("DELETE FROM project_dependencies WHERE owner_id = ? AND project_id = ?").bind(ownerId, projectId),
    ...dependencyIds.map((dependencyId) => env.DB.prepare(
      "INSERT INTO project_dependencies (id, owner_id, project_id, depends_on_project_id, created_by) VALUES (?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), ownerId, projectId, dependencyId, actorId)),
    env.DB.prepare(
      "INSERT INTO audit_events (id, owner_id, actor_id, action, target_type, target_id, result, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), ownerId, actorId, "project.dependencies.replaced", "project", projectId, "succeeded", JSON.stringify({ dependency_ids: dependencyIds }))
  ];
  await env.DB.batch(statements);
  return listProjectDependencies(env, ownerId, projectId);
}
