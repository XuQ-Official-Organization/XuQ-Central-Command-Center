/** Shared CSRF boundary for state-changing JSON API requests. */
export function isSameOriginJson(request: Request, url: URL): boolean {
  const origin = request.headers.get("Origin");
  const contentType = request.headers.get("Content-Type") ?? "";
  return origin === url.origin &&
    /^application\/json(?:\s*;|\s*$)/i.test(contentType.trim());
}
