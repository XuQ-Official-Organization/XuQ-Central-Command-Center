import type { AccessIdentity, Env } from "./types";

interface AccessClaims {
  sub?: string;
  email?: string;
  name?: string;
  aud?: string | string[];
  iss?: string;
  exp?: number;
}

interface JwkSet {
  keys: JsonWebKey[];
}

const decodeBase64Url = (value: string): Uint8Array => {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
};

const decodeJson = <T>(value: string): T =>
  JSON.parse(new TextDecoder().decode(decodeBase64Url(value))) as T;

export async function authenticate(request: Request, env: Env): Promise<AccessIdentity | null> {
  const domain = env.ACCESS_TEAM_DOMAIN?.trim();
  const audience = env.ACCESS_AUD?.trim();
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!domain || !audience || !token) return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;

  try {
    const header = decodeJson<{ alg?: string; kid?: string }>(parts[0]!);
    const claims = decodeJson<AccessClaims>(parts[1]!);
    if (header.alg !== "RS256" || !header.kid || !claims.sub) return null;
    if (claims.iss !== `https://${domain}`) return null;
    if (!claims.exp || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(audience)) return null;

    const response = await fetch(`https://${domain}/cdn-cgi/access/certs`, {
      headers: { Accept: "application/json" },
      cf: { cacheTtl: 300, cacheEverything: true }
    } as RequestInit);
    if (!response.ok) return null;
    const jwks = await response.json() as JwkSet;
    const jwk = jwks.keys.find((key) => (key as JsonWebKey & { kid?: string }).kid === header.kid);
    if (!jwk) return null;

    const publicKey = await crypto.subtle.importKey(
      "jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]
    );
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      decodeBase64Url(parts[2]!).buffer as ArrayBuffer,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    if (!valid) return null;
    return { sub: claims.sub, ...(claims.email ? { email: claims.email } : {}), ...(claims.name ? { name: claims.name } : {}) };
  } catch {
    return null;
  }
}
