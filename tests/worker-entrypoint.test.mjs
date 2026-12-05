import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { webcrypto } from "node:crypto";

let workerPromise;
async function loadWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const result = await build({
        entryPoints: [new URL("../src/index.ts", import.meta.url).pathname],
        bundle: true, platform: "neutral", format: "esm", target: "es2022",
        loader: { ".html": "text", ".txt": "text" },
        write: false, logLevel: "silent"
      });
      return import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].text).toString("base64"));
    })();
  }
  return workerPromise;
}

const base64url = (value) => Buffer.from(value).toString("base64url");

async function signedAccessToken(privateKey, claims, kid) {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
  const payload = base64url(JSON.stringify(claims));
  const data = header + "." + payload;
  const signature = await webcrypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(data));
  return data + "." + base64url(signature);
}

test("Worker entrypoint rejects missing or invalid Access identity before API routing", async () => {
  const { default: worker } = await loadWorker();
  const env = { ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com", ACCESS_AUD: "command-center-aud", APP_NAME: "Test Command Center" };
  const unauthenticated = await worker.fetch(new Request("https://command.example/api/health"), env);
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.headers.get("Content-Security-Policy")?.includes("frame-ancestors 'none'"), true);
  const malformed = await worker.fetch(new Request("https://command.example/api/health", {
    headers: { "Cf-Access-Jwt-Assertion": "not-a-jwt" }
  }), env);
  assert.equal(malformed.status, 401);
});

test("Worker entrypoint verifies signed Cloudflare Access JWT and applies security headers", async () => {
  const { default: worker } = await loadWorker();
  const pair = await webcrypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"]
  );
  const kid = "worker-entrypoint-test-key";
  const jwk = await webcrypto.subtle.exportKey("jwk", pair.publicKey);
  Object.assign(jwk, { kid, alg: "RS256", use: "sig", key_ops: ["verify"] });
  const now = Math.floor(Date.now() / 1000);
  const token = await signedAccessToken(pair.privateKey, {
    sub: "owner-runtime-test", iss: "https://team.cloudflareaccess.com",
    aud: ["command-center-aud"], exp: now + 300, nbf: now - 5
  }, kid);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    assert.equal(String(input), "https://team.cloudflareaccess.com/cdn-cgi/access/certs");
    return Response.json({ keys: [jwk] });
  };
  try {
    const response = await worker.fetch(new Request("https://command.example/api/health", {
      headers: { "Cf-Access-Jwt-Assertion": token }
    }), {
      ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
      ACCESS_AUD: "command-center-aud",
      APP_NAME: "Test Command Center"
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, app: "Test Command Center" });
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(response.headers.get("X-Frame-Options"), "DENY");
    assert.match(response.headers.get("Content-Security-Policy") ?? "", /default-src 'self'/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
