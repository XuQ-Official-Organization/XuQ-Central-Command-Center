var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/auth.ts
var decodeBase64Url = /* @__PURE__ */ __name((value) => {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}, "decodeBase64Url");
var decodeJson = /* @__PURE__ */ __name((value) => JSON.parse(new TextDecoder().decode(decodeBase64Url(value))), "decodeJson");
async function authenticate(request, env) {
  const domain = env.ACCESS_TEAM_DOMAIN?.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const audience = env.ACCESS_AUD?.trim();
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!domain || !/^[a-z0-9.-]+$/i.test(domain) || !audience || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = decodeJson(parts[0]);
    const claims = decodeJson(parts[1]);
    const now = Math.floor(Date.now() / 1e3);
    if (header.alg !== "RS256" || !header.kid || !claims.sub) return null;
    if (claims.iss !== `https://${domain}`) return null;
    if (!claims.exp || claims.exp <= now || claims.nbf !== void 0 && claims.nbf > now) return null;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(audience)) return null;
    const response = await fetch(`https://${domain}/cdn-cgi/access/certs`, {
      headers: { Accept: "application/json" }
    });
    if (!response.ok) return null;
    const jwks = await response.json();
    const jwk = jwks.keys.find((key) => key.kid === header.kid);
    if (!jwk) return null;
    const publicKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const signature = decodeBase64Url(parts[2]);
    const signatureBuffer = new ArrayBuffer(signature.byteLength);
    new Uint8Array(signatureBuffer).set(signature);
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      signatureBuffer,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    if (!valid) return null;
    return {
      sub: claims.sub,
      ...claims.email ? { email: claims.email } : {},
      ...claims.name ? { name: claims.name } : {}
    };
  } catch {
    return null;
  }
}
__name(authenticate, "authenticate");

// src/db.ts
var DEFAULT_PROJECTS = [
  ["xuq", "X\xFBQ", "Parent ecosystem and organization", "\u25C8", "#8b7cf6", "business", null],
  ["auxqent", "a\xFBXQ\xE9nt", "AI operations workspace", "\u2726", "#6d9eff", "system", "xuq"],
  ["checkmaitrex", "Checkma\xEEtr\xE9X", "Chess products, services, and community", "\u265F", "#d6a64f", "business", "xuq"],
  ["check-app", "Checkma\xEEtr\xE9X App", "Chess platform and player experience", "\u265F", "#d6a64f", "project", "checkmaitrex"],
  ["check-academy", "Checkma\xEEtr\xE9X Chess Academy", "Chess learning and training", "\u2318", "#42b7a5", "project", "checkmaitrex"],
  ["check-club", "Checkma\xEEtr\xE9X Chess Club", "Chess club operations", "\u265C", "#42b7a5", "project", "checkmaitrex"],
  ["check-media", "Checkma\xEEtr\xE9X Media", "Chess media and publishing", "\u25B6", "#42b7a5", "project", "checkmaitrex"],
  ["check-store", "Checkma\xEEtr\xE9X Official Store", "Official products and storefront", "\u25C7", "#42b7a5", "project", "checkmaitrex"],
  ["stickx", "StickX", "StickX project", "\u2733", "#d28ad8", "business", "xuq"]
];
var ownerScopedSeedId = /* @__PURE__ */ __name(async (ownerId, key) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ownerId + ":" + key));
  const hex = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}, "ownerScopedSeedId");
async function ensureOwnerData(env, ownerId) {
  const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM projects WHERE owner_id = ?").bind(ownerId).first();
  if ((count?.total ?? 0) > 0) return;
  const ids = /* @__PURE__ */ new Map();
  for (const [key] of DEFAULT_PROJECTS) ids.set(key, await ownerScopedSeedId(ownerId, key));
  const statements = DEFAULT_PROJECTS.map(
    ([key, name, description, icon, color, kind, parentKey], index) => env.DB.prepare(
      "INSERT OR IGNORE INTO projects (id, owner_id, name, description, icon, color, kind, parent_id, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)"
    ).bind(ids.get(key), ownerId, name, description, icon, color, kind, parentKey ? ids.get(parentKey) : null, index)
  );
  await env.DB.batch(statements);
}
__name(ensureOwnerData, "ensureOwnerData");
async function listProjects(env, ownerId) {
  const projects = await env.DB.prepare(
    "SELECT id, name, description, notes, icon, color, kind, parent_id, status, sort_order, created_at, updated_at FROM projects WHERE owner_id = ? ORDER BY sort_order, name"
  ).bind(ownerId).all();
  const shortcuts = await env.DB.prepare(
    "SELECT s.id, s.project_id, s.title, s.url, s.category, s.description, s.environment, s.provider, s.favorite, s.sort_order, s.created_at, s.updated_at FROM shortcuts s JOIN projects p ON p.id = s.project_id WHERE p.owner_id = ? ORDER BY s.sort_order, s.title"
  ).bind(ownerId).all();
  const byProject = /* @__PURE__ */ new Map();
  for (const shortcut of shortcuts.results) {
    const items = byProject.get(shortcut.project_id) ?? [];
    items.push(shortcut);
    byProject.set(shortcut.project_id, items);
  }
  return projects.results.map((project) => ({ ...project, shortcuts: byProject.get(project.id) ?? [] }));
}
__name(listProjects, "listProjects");
async function ownsProject(env, ownerId, projectId) {
  const row = await env.DB.prepare("SELECT id FROM projects WHERE id = ? AND owner_id = ?").bind(projectId, ownerId).first();
  return Boolean(row);
}
__name(ownsProject, "ownsProject");

// src/api.ts
var json = /* @__PURE__ */ __name((data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } }), "json");
var cleanText = /* @__PURE__ */ __name((value, max) => typeof value === "string" ? value.trim().slice(0, max) : "", "cleanText");
var validUrl = /* @__PURE__ */ __name((value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}, "validUrl");
var cleanColor = /* @__PURE__ */ __name((value) => /^#[0-9a-fA-F]{6}$/.test(String(value ?? "")) ? String(value) : "#8b7cf6", "cleanColor");
async function handleApi(request, env, ownerId) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (request.method === "GET" && path === "/api/health") {
    return json({ ok: true, app: env.APP_NAME ?? "X\xFBQ Central Command Center" });
  }
  await ensureOwnerData(env, ownerId);
  if (request.method === "GET" && path === "/api/operations") {
    const [database, workspaces, shortcuts, lifecycle, ownership, hierarchyCycles] = await Promise.all([
      env.DB.prepare("SELECT 1 AS ok").first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM projects WHERE owner_id = ?").bind(ownerId).first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM shortcuts s JOIN projects p ON p.id = s.project_id WHERE p.owner_id = ?").bind(ownerId).first(),
      env.DB.prepare("SELECT status, COUNT(*) AS total FROM projects WHERE owner_id = ? GROUP BY status").bind(ownerId).all(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM projects p LEFT JOIN projects parent ON parent.id = p.parent_id WHERE p.owner_id = ? AND p.parent_id IS NOT NULL AND (parent.id IS NULL OR parent.owner_id <> p.owner_id)").bind(ownerId).first(),
      env.DB.prepare("WITH RECURSIVE ancestors(origin, node_id) AS (SELECT id, id FROM projects WHERE owner_id = ? UNION SELECT a.origin, p.parent_id FROM ancestors a JOIN projects p ON p.id = a.node_id WHERE p.parent_id IS NOT NULL AND p.owner_id = ?) SELECT COUNT(DISTINCT a.origin) AS total FROM ancestors a JOIN projects p ON p.id = a.node_id WHERE p.parent_id = a.origin").bind(ownerId, ownerId).first()
    ]);
    const lifecycleCounts = Object.fromEntries((lifecycle.results || []).map((row) => [row.status, row.total]));
    const integrityIssues = (ownership?.total ?? 0) + (hierarchyCycles?.total ?? 0);
    return json({
      checked_at: (/* @__PURE__ */ new Date()).toISOString(),
      application: { status: "operational", name: env.APP_NAME ?? "X\xFBQ Central Command Center" },
      database: { status: database?.ok === 1 ? "operational" : "attention" },
      portfolio: {
        workspaces: workspaces?.total ?? 0,
        shortcuts: shortcuts?.total ?? 0,
        active: lifecycleCounts.active ?? 0,
        paused: lifecycleCounts.paused ?? 0,
        archived: lifecycleCounts.archived ?? 0
      },
      integrity: { status: integrityIssues === 0 ? "healthy" : "attention", ownership_violations: ownership?.total ?? 0, hierarchy_cycles: hierarchyCycles?.total ?? 0 }
    });
  }
  if (request.method === "GET" && path === "/api/projects") {
    return json({ projects: await listProjects(env, ownerId) });
  }
  if (request.method === "POST" && path === "/api/projects") {
    const body = await request.json();
    const name = cleanText(body.name, 80);
    if (!name) return json({ error: "Project name is required." }, 400);
    const kind = ["business", "project", "system"].includes(String(body.kind)) ? String(body.kind) : "project";
    const parentId = cleanText(body.parent_id, 80) || null;
    if (parentId && !await ownsProject(env, ownerId, parentId)) return json({ error: "Choose a parent in your workspace." }, 400);
    const id = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO projects (id, owner_id, name, description, notes, icon, color, kind, parent_id, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT MAX(sort_order) + 1 FROM projects WHERE owner_id = ?), 0))"
    ).bind(id, ownerId, name, cleanText(body.description, 240), cleanText(body.notes, 2e3), cleanText(body.icon, 8) || "\u25C7", cleanColor(body.color), kind, parentId, ["active", "paused", "archived"].includes(String(body.status)) ? String(body.status) : "active", ownerId).run();
    return json({ id }, 201);
  }
  const projectMatch = path.match(/^\/api\/projects\/([\w-]+)$/);
  if (projectMatch && request.method === "PATCH") {
    const id = projectMatch[1];
    if (!await ownsProject(env, ownerId, id)) return json({ error: "Project not found." }, 404);
    const body = await request.json();
    const current = (await listProjects(env, ownerId)).find((item) => item.id === id);
    if (!current) return json({ error: "Project not found." }, 404);
    const name = cleanText(body.name ?? current.name, 80) || current.name;
    const description = cleanText(body.description ?? current.description, 240);
    const notes = cleanText(body.notes ?? current.notes, 2e3);
    const icon = cleanText(body.icon ?? current.icon, 8) || "\u25C7";
    const color = body.color === void 0 ? current.color : cleanColor(body.color);
    const kind = body.kind === void 0 ? current.kind : ["business", "project", "system"].includes(String(body.kind)) ? String(body.kind) : current.kind;
    const parentId = body.parent_id === void 0 ? current.parent_id : cleanText(body.parent_id, 80) || null;
    if (parentId === id) return json({ error: "A project cannot be its own parent." }, 400);
    if (parentId && !await ownsProject(env, ownerId, parentId)) return json({ error: "Choose a parent in your workspace." }, 400);
    if (parentId) {
      const descendants = await env.DB.prepare("WITH RECURSIVE tree(id) AS (SELECT id FROM projects WHERE parent_id = ? AND owner_id = ? UNION ALL SELECT p.id FROM projects p JOIN tree t ON p.parent_id = t.id WHERE p.owner_id = ?) SELECT id FROM tree").bind(id, ownerId, ownerId).all();
      if (descendants.results.some((row) => row.id === parentId)) return json({ error: "Moving this item would create a hierarchy loop." }, 400);
    }
    const status = body.status === void 0 ? current.status : ["active", "paused", "archived"].includes(String(body.status)) ? String(body.status) : current.status;
    const sortOrder = body.sort_order === void 0 ? current.sort_order : Number.isFinite(Number(body.sort_order)) ? Math.trunc(Number(body.sort_order)) : current.sort_order;
    await env.DB.prepare(
      "UPDATE projects SET name = ?, description = ?, notes = ?, icon = ?, color = ?, kind = ?, parent_id = ?, status = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?"
    ).bind(name, description, notes, icon, color, kind, parentId, status, sortOrder, id, ownerId).run();
    return json({ ok: true });
  }
  if (projectMatch && request.method === "DELETE") {
    const id = projectMatch[1];
    if (!await ownsProject(env, ownerId, id)) return json({ error: "Project not found." }, 404);
    const children = await env.DB.prepare("SELECT COUNT(*) AS total FROM projects WHERE parent_id = ? AND owner_id = ?").bind(id, ownerId).first();
    if ((children?.total ?? 0) > 0) return json({ error: "Move or delete child workspaces before deleting this workspace." }, 409);
    await env.DB.prepare("DELETE FROM projects WHERE id = ? AND owner_id = ?").bind(id, ownerId).run();
    return json({ ok: true });
  }
  if (request.method === "POST" && path === "/api/shortcuts") {
    const body = await request.json();
    const projectId = cleanText(body.project_id, 80);
    if (!await ownsProject(env, ownerId, projectId)) return json({ error: "Choose a valid project." }, 400);
    const title = cleanText(body.title, 80);
    const target = cleanText(body.url, 2048);
    if (!title || !validUrl(target)) return json({ error: "A title and valid HTTP(S) URL are required." }, 400);
    const id = crypto.randomUUID();
    const environment = ["production", "staging", "development", "administration", "documentation", "other"].includes(String(body.environment)) ? String(body.environment) : "other";
    await env.DB.prepare(
      "INSERT INTO shortcuts (id, project_id, title, url, category, description, environment, provider) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, projectId, title, target, cleanText(body.category, 40) || "Other", cleanText(body.description, 160), environment, cleanText(body.provider, 80)).run();
    return json({ id }, 201);
  }
  const shortcutMatch = path.match(/^\/api\/shortcuts\/([\w-]+)$/);
  if (shortcutMatch && request.method === "PATCH") {
    const id = shortcutMatch[1];
    const body = await request.json();
    const existing = await env.DB.prepare(
      "SELECT s.id FROM shortcuts s JOIN projects p ON p.id = s.project_id WHERE s.id = ? AND p.owner_id = ?"
    ).bind(id, ownerId).first();
    if (!existing) return json({ error: "Shortcut not found." }, 404);
    if (body.url !== void 0 && !validUrl(cleanText(body.url, 2048))) return json({ error: "A valid HTTP(S) URL is required." }, 400);
    if (body.title !== void 0 && !cleanText(body.title, 80)) return json({ error: "Shortcut title is required." }, 400);
    if (body.environment !== void 0 && !["production", "staging", "development", "administration", "documentation", "other"].includes(String(body.environment))) return json({ error: "Choose a supported resource environment." }, 400);
    const allowed = ["title", "url", "category", "description", "environment", "provider", "favorite", "sort_order"];
    const updates = allowed.filter((key) => body[key] !== void 0);
    if (!updates.length) return json({ ok: true });
    const assignments = updates.map((key) => `${key} = ?`).join(", ");
    const values = updates.map((key) => {
      if (key === "favorite") return body[key] ? 1 : 0;
      if (key === "environment") return String(body[key]);
      if (key === "sort_order") {
        const order = Number(body[key]);
        return Number.isFinite(order) ? Math.trunc(order) : 0;
      }
      return cleanText(body[key], key === "url" ? 2048 : key === "title" ? 80 : key === "provider" ? 80 : key === "category" ? 40 : 160);
    });
    await env.DB.prepare(`UPDATE shortcuts SET ${assignments}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(...values, id).run();
    return json({ ok: true });
  }
  if (shortcutMatch && request.method === "DELETE") {
    const id = shortcutMatch[1];
    const result = await env.DB.prepare(
      "DELETE FROM shortcuts WHERE id = ? AND project_id IN (SELECT id FROM projects WHERE owner_id = ?)"
    ).bind(id, ownerId).run();
    if (!result.meta.changes) return json({ error: "Shortcut not found." }, 404);
    return json({ ok: true });
  }
  if (request.method === "GET" && path === "/api/export") {
    return json({ version: 1, exported_at: (/* @__PURE__ */ new Date()).toISOString(), projects: await listProjects(env, ownerId) });
  }
  if (request.method === "POST" && path === "/api/import") {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Backup must contain valid JSON." }, 400);
    }
    if (!body || !Array.isArray(body.projects) || body.projects.length > 100) {
      return json({ error: "Invalid backup file. A backup may contain up to 100 projects." }, 400);
    }
    if (body.version !== void 0 && body.version !== 1) {
      return json({ error: "This backup version is not supported." }, 400);
    }
    const statements = [];
    const importedIds = /* @__PURE__ */ new Map();
    const parentLinks = [];
    let importedProjects = 0;
    for (const [projectIndex, raw] of body.projects.entries()) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const project = raw;
      const name = cleanText(project.name, 80);
      if (!name) continue;
      const id = crypto.randomUUID();
      if (typeof project.id === "string") importedIds.set(project.id, id);
      if (typeof project.parent_id === "string") parentLinks.push({ id, parentId: project.parent_id });
      const projectOrder = Number(project.sort_order);
      statements.push(env.DB.prepare(
        "INSERT INTO projects (id, owner_id, name, description, notes, icon, color, kind, parent_id, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)"
      ).bind(
        id,
        ownerId,
        name,
        cleanText(project.description, 240),
        cleanText(project.notes, 2e3),
        cleanText(project.icon, 8) || "\u25C7",
        cleanColor(project.color),
        ["business", "project", "system"].includes(String(project.kind)) ? String(project.kind) : "project",
        ["active", "paused", "archived"].includes(String(project.status)) ? String(project.status) : "active",
        Number.isSafeInteger(projectOrder) ? projectOrder : projectIndex
      ));
      importedProjects += 1;
      if (Array.isArray(project.shortcuts)) {
        for (const [shortcutIndex, item] of project.shortcuts.slice(0, 100).entries()) {
          if (!item || typeof item !== "object" || Array.isArray(item)) continue;
          const shortcut = item;
          const title = cleanText(shortcut.title, 80);
          const target = cleanText(shortcut.url, 2048);
          if (!title || !validUrl(target)) continue;
          const shortcutOrder = Number(shortcut.sort_order);
          statements.push(env.DB.prepare(
            "INSERT INTO shortcuts (id, project_id, title, url, category, description, environment, provider, favorite, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
          ).bind(
            crypto.randomUUID(),
            id,
            title,
            target,
            cleanText(shortcut.category, 40) || "Other",
            cleanText(shortcut.description, 160),
            ["production", "staging", "development", "administration", "documentation", "other"].includes(String(shortcut.environment)) ? String(shortcut.environment) : "other",
            cleanText(shortcut.provider, 80),
            shortcut.favorite ? 1 : 0,
            Number.isSafeInteger(shortcutOrder) ? shortcutOrder : shortcutIndex
          ));
        }
      }
    }
    const parentGraph = /* @__PURE__ */ new Map();
    for (const link of parentLinks) {
      const parentId = importedIds.get(link.parentId);
      if (parentId && parentId !== link.id) parentGraph.set(link.id, parentId);
    }
    for (const startId of parentGraph.keys()) {
      const visited = /* @__PURE__ */ new Set();
      let currentId = startId;
      while (currentId && parentGraph.has(currentId)) {
        if (visited.has(currentId)) return json({ error: "Backup contains a circular workspace hierarchy." }, 400);
        visited.add(currentId);
        currentId = parentGraph.get(currentId);
      }
    }
    for (let i = 0; i < statements.length; i += 90) {
      await env.DB.batch(statements.slice(i, i + 90));
    }
    const parentUpdates = [];
    for (const link of parentLinks) {
      const parentId = importedIds.get(link.parentId);
      if (parentId && parentId !== link.id) {
        parentUpdates.push(env.DB.prepare("UPDATE projects SET parent_id = ? WHERE id = ? AND owner_id = ?").bind(parentId, link.id, ownerId));
      }
    }
    for (let i = 0; i < parentUpdates.length; i += 90) {
      await env.DB.batch(parentUpdates.slice(i, i + 90));
    }
    return json({ imported: importedProjects }, 201);
  }
  return json({ error: "Not found." }, 404);
}
__name(handleApi, "handleApi");

// src/index.ts
import indexHtml from "./4eb339146deb0bf9d5c634bdb1b6bd9815da6d19-index.html";
import appJs from "./22681ccc2b9f99e01f6484ecf2c624f42fec1565-app.js.txt";
import stylesCss from "./7a1392045bd2b62c78aee987aee921c4cb15408c-styles.css.txt";
var securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"
};
var secure = /* @__PURE__ */ __name((response) => {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(securityHeaders)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}, "secure");
var staticAsset = /* @__PURE__ */ __name((pathname) => {
  if (pathname === "/" || pathname === "/index.html") {
    return new Response(indexHtml, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" } });
  }
  if (pathname === "/app.js") {
    return new Response(appJs, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=300" } });
  }
  if (pathname === "/styles.css") {
    return new Response(stylesCss, { headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=300" } });
  }
  return new Response("Not found.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}, "staticAsset");
var index_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      if (request.method === "OPTIONS") return secure(new Response(null, { status: 204, headers: {
        "Allow": "GET, POST, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Origin": "null",
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      } }));
      const identity = await authenticate(request, env);
      if (!identity) return secure(Response.json({ error: "Authentication required." }, { status: 401, headers: { "Cache-Control": "no-store" } }));
      return secure(await handleApi(request, env, identity.sub));
    }
    return secure(staticAsset(url.pathname));
  }
};
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
