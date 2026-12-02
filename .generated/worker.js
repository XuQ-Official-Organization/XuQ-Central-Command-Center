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
  ["xuq", "X\xFBQ", "Parent ecosystem and organization", "\u25C8", "#8b7cf6"],
  ["auxqent", "a\xFBXQ\xE9nt", "AI operations workspace", "\u2726", "#6d9eff"],
  ["check-app", "Checkma\xEEtr\xE9X App", "Chess platform and player experience", "\u265F", "#d6a64f"],
  ["check-academy", "Checkma\xEEtr\xE9X Chess Academy", "Chess learning and training", "\u2318", "#42b7a5"],
  ["check-club", "Checkma\xEEtr\xE9X Chess Club", "Chess club operations", "\u265C", "#42b7a5"],
  ["check-media", "Checkma\xEEtr\xE9X Media", "Chess media and publishing", "\u25B6", "#42b7a5"],
  ["check-store", "Checkma\xEEtr\xE9X Official Store", "Official products and storefront", "\u25C7", "#42b7a5"],
  ["stickx", "StickX", "StickX project", "\u2733", "#d28ad8"]
];
async function ensureOwnerData(env, ownerId) {
  const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM projects WHERE owner_id = ?").bind(ownerId).first();
  if ((count?.total ?? 0) > 0) return;
  const statements = DEFAULT_PROJECTS.map(
    ([id, name, description, icon, color], index) => env.DB.prepare(
      "INSERT OR IGNORE INTO projects (id, owner_id, name, description, icon, color, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, ownerId, name, description, icon, color, index)
  );
  await env.DB.batch(statements);
}
__name(ensureOwnerData, "ensureOwnerData");
async function listProjects(env, ownerId) {
  const projects = await env.DB.prepare(
    "SELECT id, name, description, notes, icon, color, sort_order, created_at, updated_at FROM projects WHERE owner_id = ? ORDER BY sort_order, name"
  ).bind(ownerId).all();
  const shortcuts = await env.DB.prepare(
    "SELECT s.id, s.project_id, s.title, s.url, s.category, s.description, s.favorite, s.sort_order, s.created_at, s.updated_at FROM shortcuts s JOIN projects p ON p.id = s.project_id WHERE p.owner_id = ? ORDER BY s.sort_order, s.title"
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
    return json({ ok: true, app: env.APP_NAME ?? "X\xFBQ Official Command Center" });
  }
  await ensureOwnerData(env, ownerId);
  if (request.method === "GET" && path === "/api/projects") {
    return json({ projects: await listProjects(env, ownerId) });
  }
  if (request.method === "POST" && path === "/api/projects") {
    const body = await request.json();
    const name = cleanText(body.name, 80);
    if (!name) return json({ error: "Project name is required." }, 400);
    const id = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO projects (id, owner_id, name, description, notes, icon, color, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT MAX(sort_order) + 1 FROM projects WHERE owner_id = ?), 0))"
    ).bind(id, ownerId, name, cleanText(body.description, 240), cleanText(body.notes, 2e3), cleanText(body.icon, 8) || "\u25C7", cleanColor(body.color), ownerId).run();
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
    const sortOrder = body.sort_order === void 0 ? current.sort_order : Number.isFinite(Number(body.sort_order)) ? Math.trunc(Number(body.sort_order)) : current.sort_order;
    await env.DB.prepare(
      "UPDATE projects SET name = ?, description = ?, notes = ?, icon = ?, color = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?"
    ).bind(name, description, notes, icon, color, sortOrder, id, ownerId).run();
    return json({ ok: true });
  }
  if (projectMatch && request.method === "DELETE") {
    const id = projectMatch[1];
    if (!await ownsProject(env, ownerId, id)) return json({ error: "Project not found." }, 404);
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
    await env.DB.prepare(
      "INSERT INTO shortcuts (id, project_id, title, url, category, description) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(id, projectId, title, target, cleanText(body.category, 40) || "Other", cleanText(body.description, 160)).run();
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
    const allowed = ["title", "url", "category", "description", "favorite", "sort_order"];
    const updates = allowed.filter((key) => body[key] !== void 0);
    if (!updates.length) return json({ ok: true });
    const assignments = updates.map((key) => `${key} = ?`).join(", ");
    const values = updates.map((key) => {
      if (key === "favorite") return body[key] ? 1 : 0;
      if (key === "sort_order") {
        const order = Number(body[key]);
        return Number.isFinite(order) ? Math.trunc(order) : 0;
      }
      return cleanText(body[key], key === "url" ? 2048 : key === "title" ? 80 : 160);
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
    let importedProjects = 0;
    for (const [projectIndex, raw] of body.projects.entries()) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const project = raw;
      const name = cleanText(project.name, 80);
      if (!name) continue;
      const id = crypto.randomUUID();
      const projectOrder = Number(project.sort_order);
      statements.push(env.DB.prepare(
        "INSERT INTO projects (id, owner_id, name, description, notes, icon, color, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(
        id,
        ownerId,
        name,
        cleanText(project.description, 240),
        cleanText(project.notes, 2e3),
        cleanText(project.icon, 8) || "\u25C7",
        cleanColor(project.color),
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
            "INSERT INTO shortcuts (id, project_id, title, url, category, description, favorite, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
          ).bind(
            crypto.randomUUID(),
            id,
            title,
            target,
            cleanText(shortcut.category, 40) || "Other",
            cleanText(shortcut.description, 160),
            shortcut.favorite ? 1 : 0,
            Number.isSafeInteger(shortcutOrder) ? shortcutOrder : shortcutIndex
          ));
        }
      }
    }
    for (let i = 0; i < statements.length; i += 90) {
      await env.DB.batch(statements.slice(i, i + 90));
    }
    return json({ imported: importedProjects }, 201);
  }
  return json({ error: "Not found." }, 404);
}
__name(handleApi, "handleApi");

// src/index.ts
import indexHtml from "./65bac536f28cab018c341a1031cfa4e500a8b413-index.html";
import appJs from "./0a3d365d2daef6f17d2f14d2dfe39edf848fc51b-app.js.txt";
import stylesCss from "./35c356c4d9a5a8abb482941f6541429211dbcd93-styles.css.txt";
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
