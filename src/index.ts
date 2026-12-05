import { authenticate } from "./auth";
import { handleApi } from "./api";
import type { Env } from "./types";
import { isSameOriginJson } from "./security/request-guards";
import indexHtml from "../public/index.html";
import appJs from "./assets/app.js.txt";
import stylesCss from "./assets/styles.css.txt";

const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"
};

const secure = (response: Response): Response => {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(securityHeaders)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};

const staticAsset = (pathname: string): Response => {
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
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      if (request.method === "OPTIONS") return secure(new Response(null, { status: 204, headers: {
        "Allow": "GET, POST, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Origin": "null",
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      }}));
      const identity = await authenticate(request, env);
      if (!identity) return secure(Response.json({ error: "Authentication required." }, { status: 401, headers: { "Cache-Control": "no-store" } }));
      if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method) &&
          !isSameOriginJson(request, url)) {
        return secure(Response.json(
          { error: "Same-origin JSON requests are required for state-changing API requests." },
          { status: 403, headers: { "Cache-Control": "no-store" } }
        ));
      }
      return secure(await handleApi(request, env, identity.sub));
    }
    return secure(staticAsset(url.pathname));
  }
} satisfies ExportedHandler<Env>;
