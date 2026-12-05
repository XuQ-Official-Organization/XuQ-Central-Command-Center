import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFile } from "node:fs/promises";

const loadAuth = async () => {
  const source = await readFile(new URL("../src/auth.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
};

const encode = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const env = {
  ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
  ACCESS_AUD: "expected-audience"
};

async function makeToken(overrides = {}, keyPair) {
  const pair = keyPair ?? await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"]
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  jwk.kid = "test-key";
  jwk.alg = "RS256";
  jwk.use = "sig";
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: "RS256", typ: "JWT", kid: "test-key" });
  const claims = encode({
    sub: "owner-subject",
    iss: "https://team.cloudflareaccess.com",
    aud: "expected-audience",
    exp: now + 300,
    nbf: now - 10,
    email: "owner@example.invalid",
    name: "Workspace Owner",
    ...overrides
  });
  const signingInput = header + "." + claims;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    pair.privateKey,
    new TextEncoder().encode(signingInput)
  );
  return { token: signingInput + "." + Buffer.from(signature).toString("base64url"), jwk, pair };
}

function mockJwks(jwk, status = 200) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({ keys: jwk ? [jwk] : [] }), {
      status,
      headers: { "Content-Type": "application/json" }
    });
  };
  return { calls, restore: () => { globalThis.fetch = originalFetch; } };
}

test("Cloudflare Access accepts a correctly signed RS256 token and returns only identity claims", async () => {
  const { authenticate } = await loadAuth();
  const signed = await makeToken();
  const mock = mockJwks(signed.jwk);
  try {
    const identity = await authenticate(new Request("https://command.example/api/health", {
      headers: { "Cf-Access-Jwt-Assertion": signed.token }
    }), env);
    assert.deepEqual(identity, {
      sub: "owner-subject",
      email: "owner@example.invalid",
      name: "Workspace Owner"
    });
    assert.equal(mock.calls.length, 1);
    assert.equal(mock.calls[0].url, "https://team.cloudflareaccess.com/cdn-cgi/access/certs");
    assert.equal(mock.calls[0].options.headers.Accept, "application/json");
  } finally { mock.restore(); }
});

test("Cloudflare Access rejects missing configuration and malformed tokens without fetching keys", async () => {
  const { authenticate } = await loadAuth();
  const mock = mockJwks(null);
  try {
    assert.equal(await authenticate(new Request("https://command.example"), {}), null);
    assert.equal(await authenticate(new Request("https://command.example", {
      headers: { "Cf-Access-Jwt-Assertion": "not.a.valid.token" }
    }), env), null);
    assert.equal(mock.calls.length, 0);
  } finally { mock.restore(); }
});

test("Cloudflare Access rejects wrong issuer, audience, expired, and not-yet-valid claims", async () => {
  const { authenticate } = await loadAuth();
  for (const claims of [
    { iss: "https://attacker.example" },
    { aud: "different-audience" },
    { exp: Math.floor(Date.now() / 1000) - 1 },
    { nbf: Math.floor(Date.now() / 1000) + 600 }
  ]) {
    const signed = await makeToken(claims);
    const mock = mockJwks(signed.jwk);
    try {
      const identity = await authenticate(new Request("https://command.example", {
        headers: { "Cf-Access-Jwt-Assertion": signed.token }
      }), env);
      assert.equal(identity, null, JSON.stringify(claims));
      assert.equal(mock.calls.length, 0, "invalid claims must be rejected before network key retrieval");
    } finally { mock.restore(); }
  }
});

test("Cloudflare Access rejects non-RS256 algorithms and missing key identifiers before network access", async () => {
  const { authenticate } = await loadAuth();
  const signed = await makeToken();
  const [header, payload, signature] = signed.token.split(".");
  const mock = mockJwks(signed.jwk);
  try {
    const wrongAlgorithm = encode({ alg: "HS256", kid: "test-key" }) + "." + payload + "." + signature;
    const missingKid = encode({ alg: "RS256" }) + "." + payload + "." + signature;
    for (const token of [wrongAlgorithm, missingKid]) {
      assert.equal(await authenticate(new Request("https://command.example", {
        headers: { "Cf-Access-Jwt-Assertion": token }
      }), env), null);
    }
    assert.equal(mock.calls.length, 0);
  } finally { mock.restore(); }
});

test("Cloudflare Access rejects unknown signing keys and unavailable JWKS responses", async () => {
  const { authenticate } = await loadAuth();
  const signed = await makeToken();
  const missingKey = mockJwks(null);
  try {
    assert.equal(await authenticate(new Request("https://command.example", {
      headers: { "Cf-Access-Jwt-Assertion": signed.token }
    }), env), null);
    assert.equal(missingKey.calls.length, 1);
  } finally { missingKey.restore(); }

  const unavailable = mockJwks(signed.jwk, 503);
  try {
    assert.equal(await authenticate(new Request("https://command.example", {
      headers: { "Cf-Access-Jwt-Assertion": signed.token }
    }), env), null);
  } finally { unavailable.restore(); }
});

test("Cloudflare Access rejects tampered signatures", async () => {
  const { authenticate } = await loadAuth();
  const signed = await makeToken();
  const [header, payload, signature] = signed.token.split(".");
  const alteredSignature = (signature[0] === "A" ? "B" : "A") + signature.slice(1);
  const altered = `${header}.${payload}.${alteredSignature}`;
  const mock = mockJwks(signed.jwk);
  try {
    assert.equal(await authenticate(new Request("https://command.example", {
      headers: { "Cf-Access-Jwt-Assertion": altered }
    }), env), null);
    assert.equal(mock.calls.length, 1);
  } finally { mock.restore(); }
});

test("Cloudflare Access rejects signing keys with incompatible JWK metadata", async () => {
  const { authenticate } = await loadAuth();
  const signed = await makeToken();
  const invalidKeys = [
    { ...signed.jwk, alg: "RS512" },
    { ...signed.jwk, use: "enc" },
    { ...signed.jwk, key_ops: ["encrypt"] },
    { ...signed.jwk, kty: "EC" }
  ];
  for (const jwk of invalidKeys) {
    const mock = mockJwks(jwk);
    try {
      assert.equal(await authenticate(new Request("https://command.example", {
        headers: { "Cf-Access-Jwt-Assertion": signed.token }
      }), env), null);
      assert.equal(mock.calls.length, 1);
    } finally { mock.restore(); }
  }
});
