import type { Env, Project, Shortcut } from "./types";

const DEFAULT_PROJECTS = [
  ["xuq", "XûQ", "Parent ecosystem and organization", "◈", "#8b7cf6"],
  ["auxqent", "aûXQént", "AI operations workspace", "✦", "#6d9eff"],
  ["check-app", "CheckmaîtréX App", "Chess platform and player experience", "♟", "#d6a64f"],
  ["check-academy", "CheckmaîtréX Chess Academy", "Chess learning and training", "⌘", "#42b7a5"],
  ["check-club", "CheckmaîtréX Chess Club", "Chess club operations", "♜", "#42b7a5"],
  ["check-media", "CheckmaîtréX Media", "Chess media and publishing", "▶", "#42b7a5"],
  ["check-store", "CheckmaîtréX Official Store", "Official products and storefront", "◇", "#42b7a5"],
  ["stickx", "StickX", "StickX project", "✳", "#d28ad8"]
] as const;

export async function ensureOwnerData(env: Env, ownerId: string): Promise<void> {
  const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM projects WHERE owner_id = ?")
    .bind(ownerId).first<{ total: number }>();
  if ((count?.total ?? 0) > 0) return;
  const statements = DEFAULT_PROJECTS.map(([id, name, description, icon, color], index) =>
    env.DB.prepare(
      "INSERT OR IGNORE INTO projects (id, owner_id, name, description, icon, color, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, ownerId, name, description, icon, color, index)
  );
  await env.DB.batch(statements);
}

export async function listProjects(env: Env, ownerId: string): Promise<Project[]> {
  const projects = await env.DB.prepare(
    "SELECT id, name, description, notes, icon, color, kind, parent_id, status, sort_order, created_at, updated_at FROM projects WHERE owner_id = ? ORDER BY sort_order, name"
  ).bind(ownerId).all<Project>();
  const shortcuts = await env.DB.prepare(
    "SELECT s.id, s.project_id, s.title, s.url, s.category, s.description, s.favorite, s.sort_order, s.created_at, s.updated_at FROM shortcuts s JOIN projects p ON p.id = s.project_id WHERE p.owner_id = ? ORDER BY s.sort_order, s.title"
  ).bind(ownerId).all<Shortcut>();
  const byProject = new Map<string, Shortcut[]>();
  for (const shortcut of shortcuts.results) {
    const items = byProject.get(shortcut.project_id) ?? [];
    items.push(shortcut);
    byProject.set(shortcut.project_id, items);
  }
  return projects.results.map((project) => ({ ...project, shortcuts: byProject.get(project.id) ?? [] }));
}

export async function ownsProject(env: Env, ownerId: string, projectId: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT id FROM projects WHERE id = ? AND owner_id = ?")
    .bind(projectId, ownerId).first<{ id: string }>();
  return Boolean(row);
}
