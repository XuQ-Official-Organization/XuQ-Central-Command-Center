import type { Env, Project, Shortcut } from "./types";

const DEFAULT_PROJECTS = [
  ["xuq", "XûQ", "Parent ecosystem and organization", "◈", "#8b7cf6", "business", null],
  ["auxqent", "aûXQént", "AI operations workspace", "✦", "#6d9eff", "system", "xuq"],
  ["checkmaitrex", "CheckmaîtréX", "Chess products, services, and community", "♟", "#d6a64f", "business", "xuq"],
  ["check-app", "CheckmaîtréX App", "Chess platform and player experience", "♟", "#d6a64f", "project", "checkmaitrex"],
  ["check-academy", "CheckmaîtréX Chess Academy", "Chess learning and training", "⌘", "#42b7a5", "project", "checkmaitrex"],
  ["check-club", "CheckmaîtréX Chess Club", "Chess club operations", "♜", "#42b7a5", "project", "checkmaitrex"],
  ["check-media", "CheckmaîtréX Media", "Chess media and publishing", "▶", "#42b7a5", "project", "checkmaitrex"],
  ["check-store", "CheckmaîtréX Official Store", "Official products and storefront", "◇", "#42b7a5", "project", "checkmaitrex"],
  ["stickx", "StickX", "StickX project", "✳", "#d28ad8", "business", "xuq"]
] as const;

const ownerScopedSeedId = async (ownerId: string, key: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ownerId + ":" + key));
  const hex = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("").slice(0, 32);
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
};

export async function ensureOwnerData(env: Env, ownerId: string): Promise<void> {
  const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM projects WHERE owner_id = ?")
    .bind(ownerId).first<{ total: number }>();
  if ((count?.total ?? 0) > 0) return;
  const ids = new Map<string, string>();
  for (const [key] of DEFAULT_PROJECTS) ids.set(key, await ownerScopedSeedId(ownerId, key));
  const statements = DEFAULT_PROJECTS.map(([key, name, description, icon, color, kind, parentKey], index) =>
    env.DB.prepare(
      "INSERT OR IGNORE INTO projects (id, owner_id, name, description, icon, color, kind, parent_id, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)"
    ).bind(ids.get(key), ownerId, name, description, icon, color, kind, parentKey ? ids.get(parentKey) : null, index)
  );
  await env.DB.batch(statements);
}

export async function listProjects(env: Env, ownerId: string): Promise<Project[]> {
  const projects = await env.DB.prepare(
    "SELECT id, name, description, notes, icon, color, kind, parent_id, status, sort_order, created_at, updated_at FROM projects WHERE owner_id = ? ORDER BY sort_order, name"
  ).bind(ownerId).all<Project>();
  const shortcuts = await env.DB.prepare(
    "SELECT s.id, s.project_id, s.title, s.url, s.category, s.description, s.environment, s.provider, s.favorite, s.sort_order, s.created_at, s.updated_at FROM shortcuts s JOIN projects p ON p.id = s.project_id WHERE p.owner_id = ? ORDER BY s.sort_order, s.title"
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
