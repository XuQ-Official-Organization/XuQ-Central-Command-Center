import type { AccessIdentity, Env } from "./types";

interface AccessClaims {
  sub?: string;
  email?: string;
  name?: string;
  aud?: string | string[];
  iss?: string;
  exp?: number;
  nbf?: number;
}

interface JwkSet {
  keys: Array<JsonWebKey & { kid?: string }>;
}

const decodeBase64Url = (value: string): Uint8Array => {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
};

const decodeJson = <T>(value: string): T =>
  JSON.parse(new TextDecoder().decode(decodeBase64Url(value))) as T;

export async function authenticate(request: Request, env: Env): Promise<AccessIdentity | null> {
  const domain = env.ACCESS_TEAM_DOMAIN?.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const audience = env.ACCESS_AUD?.trim();
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!domain || !/^[a-z0-9.-]+$/i.test(domain) || !audience || !token) return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;

  try {
    const header = decodeJson<{ alg?: string; kid?: string }>(parts[0]!);
    const claims = decodeJson<AccessClaims>(parts[1]!);
    const now = Math.floor(Date.now() / 1000);
    if (header.alg !== "RS256" || !header.kid || !claims.sub) return null;
    if (claims.iss !== `https://${domain}`) return null;
    if (!claims.exp || claims.exp <= now || (claims.nbf !== undefined && claims.nbf > now)) return null;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(audience)) return null;

    const response = await fetch(`https://${domain}/cdn-cgi/access/certs`, {
      headers: { Accept: "application/json" }
    });
    if (!response.ok) return null;
    const jwks = await response.json() as JwkSet;
    const jwk = jwks.keys.find((key) => key.kid === header.kid);
    if (!jwk || jwk.kty !== "RSA" ||
      (jwk.alg !== undefined && jwk.alg !== "RS256") ||
      (jwk.use !== undefined && jwk.use !== "sig") ||
      (jwk.key_ops !== undefined && !jwk.key_ops.includes("verify"))) return null;

    const publicKey = await crypto.subtle.importKey(
      "jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]
    );
    const signature = decodeBase64Url(parts[2]!);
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
      ...(claims.email ? { email: claims.email } : {}),
      ...(claims.name ? { name: claims.name } : {})
    };
  } catch {
    return null;
  }
}
