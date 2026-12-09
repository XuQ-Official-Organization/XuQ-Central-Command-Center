import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFile } from "node:fs/promises";

const APP_ORIGIN = "https://xuq-central-command-center.xuq-official.workers.dev";
const STATE_COOKIE = "xuq_github_oauth_state";
const SESSION_COOKIE = "xuq_session";
let moduleCounter = 0;

const load = async () => {
  const source = (await readFile(new URL("../src/github-oauth.ts", import.meta.url), "utf8"))
    .replace('import { bootstrapXuqOrganization } from "./operations/organization-bootstrap-service";',
      'const bootstrapXuqOrganization = async () => ({ status: "not_authorized" });');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64") + "#" + (++moduleCounter));
};

const makeDb = ({ organization = null, membership = null, identity = null, session = null, stateConsumed = false } = {}) => {
  const calls = [];
  const store = { organization, membership, identity, session, stateConsumed, state: null, auditEvents: [] };
  const DB = {
    prepare(sql) {
      const statement = {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        async run() {
          calls.push({ sql: this.sql, values: this.values });
          if (this.sql.includes("INSERT INTO github_oauth_states")) {
            store.state = { stateHash: this.values[0], verifier: this.values[1] };
          } else if (this.sql.includes("INSERT INTO organizations")) {
            store.organization = { id: this.values[0], status: "active" };
            store.membership = { role: "owner", status: "active", subject_id: this.values[2] };
          } else if (this.sql.includes("INSERT INTO organization_memberships")) {
            store.membership = { role: this.values[2] ?? (this.sql.includes("'operator'") ? "operator" : "owner"), status: "active", subject_id: this.values[1] };
          } else if (this.sql.includes("INSERT INTO organization_external_identities")) {
            if (!store.identity) store.identity = { status: "active", provider_subject_id: this.values[1], subject_id: this.values[2] };
            else store.identity.status = "active";
          } else if (this.sql.includes("INSERT INTO organization_audit_events")) {
            store.auditEvents.push(this.values);
          } else if (this.sql.includes("INSERT INTO organization_sessions")) {
            store.session = {
              organization_id: this.values[1],
              provider_subject_id: this.values[2],
              actor_subject: this.values[3],
              access_token_ciphertext: this.values[4],
              access_token_iv: this.values[5],
              expires_at: this.values[6],
              last_verified_at: new Date().toISOString(),
              identity_status: "active",
              membership_status: "active",
              organization_status: "active"
            };
          } else if (this.sql.includes("UPDATE organization_sessions SET revoked_at")) {
            if (store.session) store.session.revoked_at = "now";
          }
          return { meta: { changes: 1 } };
        },
        async first() {
          calls.push({ sql: this.sql, values: this.values });
          if (this.sql.includes("UPDATE github_oauth_states")) {
            if (!store.state || store.stateConsumed || store.state.stateHash !== this.values[0]) return null;
            store.stateConsumed = true;
            return { code_verifier: store.state.verifier };
          }
          if (this.sql.includes("SELECT id, status FROM organizations")) return store.organization;
          if (this.sql.includes("SELECT role, status FROM organization_memberships")) return store.membership;
          if (this.sql.includes("SELECT subject_id FROM organization_external_identities")) return store.identity;
          if (this.sql.includes("SELECT e.subject_id AS identity_subject")) {
            return store.identity && store.membership && store.identity.subject_id === this.values[2] ? {
              identity_subject: store.identity.subject_id,
              identity_status: store.identity.status,
              role: store.membership.role,
              membership_status: store.membership.status
            } : null;
          }
          if (this.sql.includes("SELECT s.organization_id")) return store.session;
          return null;
        }
      };
      return statement;
    }
  };
  return { env: { DB, GITHUB_OAUTH_CLIENT_ID: "Ov23liponwjMJbbRsdBz", GITHUB_OAUTH_CLIENT_SECRET: "test-secret-not-real" }, calls, store };
};

const parseCookie = (header, name) => {
  const match = new RegExp("(?:^|[,;]\\s*)" + name + "=([^;,]+)").exec(header ?? "");
  return match?.[1] ?? "";
};

test("GitHub OAuth start creates one-time state, PKCE S256 challenge, and secure HttpOnly cookie", async () => {
  const service = await load();
  const { env, store } = makeDb();
  const response = await service.handleGitHubOAuthStart(new Request(APP_ORIGIN + "/auth/github/start"), env);
  assert.equal(response.status, 302);
  const authorization = new URL(response.headers.get("Location"));
  assert.equal(authorization.origin, "https://github.com");
  assert.equal(authorization.pathname, "/login/oauth/authorize");
  assert.equal(authorization.searchParams.get("scope"), "read:org");
  assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
  assert.ok(authorization.searchParams.get("code_challenge"));
  assert.ok(store.state?.stateHash);
  const cookie = response.headers.get("Set-Cookie");
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Lax/);
  assert.equal(parseCookie(cookie, STATE_COOKIE), authorization.searchParams.get("state"));
});

test("GitHub callback grants a session only to an active organization Owner and encrypts the token at rest", async () => {
  const service = await load();
  const { env, store } = makeDb();
  const start = await service.handleGitHubOAuthStart(new Request(APP_ORIGIN + "/auth/github/start"), env);
  const authorization = new URL(start.headers.get("Location"));
  const state = authorization.searchParams.get("state");
  const previousFetch = globalThis.fetch;
  const fetchCalls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    fetchCalls.push({ url, init });
    if (url === "https://github.com/login/oauth/access_token") {
      return new Response(JSON.stringify({ access_token: "mock-github-token", token_type: "bearer", expires_in: 3600 }), { status: 200 });
    }
    if (url === "https://api.github.com/user") {
      return new Response(JSON.stringify({ id: 12345, login: "verified-owner" }), { status: 200 });
    }
    if (url.endsWith("/user/memberships/orgs/XuQ-Official-Organization")) {
      return new Response(JSON.stringify({ state: "active", role: "admin" }), { status: 200 });
    }
    throw new Error("unexpected_fetch_url");
  };
  try {
    const callback = new Request(APP_ORIGIN + "/auth/github/callback?code=mock-code&state=" + encodeURIComponent(state), {
      headers: { Cookie: STATE_COOKIE + "=" + state }
    });
    const response = await service.handleGitHubOAuthCallback(callback, env);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("Location"), APP_ORIGIN + "/");
    assert.equal(store.organization.id, "xuq-central-command-center");
    assert.equal(store.membership.subject_id, "github:12345");
    assert.equal(store.membership.role, "owner");
    assert.equal(store.identity.provider_subject_id, "12345");
    assert.ok(store.session.access_token_ciphertext);
    assert.notEqual(store.session.access_token_ciphertext, "mock-github-token");
    assert.equal(fetchCalls.length, 3);
    assert.ok(fetchCalls.every(({ init }) => init.signal instanceof AbortSignal), "all GitHub identity and token requests must have bounded abort signals");
    const cookie = response.headers.get("Set-Cookie");
    const sessionId = parseCookie(cookie, SESSION_COOKIE);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /SameSite=Lax/);
    assert.ok(sessionId.length >= 40);
    const auth = await service.authenticateGitHubSession(new Request(APP_ORIGIN + "/api/projects", {
      headers: { Cookie: SESSION_COOKIE + "=" + sessionId }
    }), env);
    assert.deepEqual(auth, {
      workspaceId: "xuq-central-command-center",
      actorSubject: "github:12345",
      provider: "github",
      role: "owner"
    });
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("GitHub callback denies active organization members who are not Owners", async () => {
  const service = await load();
  const { env, store } = makeDb();
  const start = await service.handleGitHubOAuthStart(new Request(APP_ORIGIN + "/auth/github/start"), env);
  const state = new URL(start.headers.get("Location")).searchParams.get("state");
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url === "https://github.com/login/oauth/access_token") return new Response(JSON.stringify({ access_token: "mock-token", token_type: "bearer" }), { status: 200 });
    if (url === "https://api.github.com/user") return new Response(JSON.stringify({ id: 12345, login: "ordinary-member" }), { status: 200 });
    if (url.endsWith("/user/memberships/orgs/XuQ-Official-Organization")) return new Response(JSON.stringify({ state: "active", role: "member" }), { status: 200 });
    throw new Error("unexpected_fetch_url");
  };
  try {
    const response = await service.handleGitHubOAuthCallback(new Request(APP_ORIGIN + "/auth/github/callback?code=x&state=" + state, {
      headers: { Cookie: STATE_COOKIE + "=" + state }
    }), env);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("Location"), APP_ORIGIN + "/?auth=denied");
    assert.equal(store.session, null);
    assert.equal(store.organization, null);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("OAuth callback rejects mismatched state and replay before exchanging any code", async () => {
  const service = await load();
  const { env } = makeDb();
  let fetchCount = 0;
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetchCount += 1; throw new Error("must_not_fetch"); };
  try {
    const mismatch = await service.handleGitHubOAuthCallback(new Request(APP_ORIGIN + "/auth/github/callback?code=x&state=wrong", {
      headers: { Cookie: STATE_COOKIE + "=different" }
    }), env);
    assert.equal(mismatch.headers.get("Location"), APP_ORIGIN + "/?auth=invalid_state");
    const expired = await service.handleGitHubOAuthCallback(new Request(APP_ORIGIN + "/auth/github/callback?code=x&state=valid", {
      headers: { Cookie: STATE_COOKIE + "=valid" }
    }), env);
    assert.equal(expired.headers.get("Location"), APP_ORIGIN + "/?auth=expired");
    assert.equal(fetchCount, 0);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("GitHub OAuth fails closed when an existing provider subject is mapped to a different actor", async () => {
  const service = await load();
  const collision = makeDb({
    organization: { id: "xuq-central-command-center", status: "active" },
    identity: { status: "active", provider_subject_id: "12345", subject_id: "github:99999" }
  });
  const start = await service.handleGitHubOAuthStart(new Request(APP_ORIGIN + "/auth/github/start"), collision.env);
  const state = new URL(start.headers.get("Location")).searchParams.get("state");
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url === "https://github.com/login/oauth/access_token") {
      return new Response(JSON.stringify({ access_token: "mock-github-token", token_type: "bearer", expires_in: 3600 }), { status: 200 });
    }
    if (url === "https://api.github.com/user") {
      return new Response(JSON.stringify({ id: 12345, login: "verified-owner" }), { status: 200 });
    }
    if (url.endsWith("/user/memberships/orgs/XuQ-Official-Organization")) {
      return new Response(JSON.stringify({ state: "active", role: "admin" }), { status: 200 });
    }
    throw new Error("Unexpected GitHub request: " + url);
  };
  try {
    const response = await service.handleGitHubOAuthCallback(new Request(
      APP_ORIGIN + "/auth/github/callback?code=mock-code&state=" + encodeURIComponent(state),
      { headers: { Cookie: STATE_COOKIE + "=" + state } }
    ), collision.env);
    assert.equal(response.headers.get("Location"), APP_ORIGIN + "/?auth=unavailable");
    assert.equal(collision.store.identity.subject_id, "github:99999");
    assert.equal(collision.store.membership, null);
    assert.equal(collision.store.session, null);
    assert.equal(collision.store.auditEvents.length, 0);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("Cloudflare Access identities join an existing workspace as operators and cannot bootstrap it", async () => {
  const service = await load();
  const uninitialized = makeDb();
  assert.equal(await service.resolveCloudflareAccessWorkspaceIdentity(uninitialized.env, {
    sub: "first-cloudflare-member"
  }), null);
  assert.equal(uninitialized.store.organization, null);
  assert.equal(uninitialized.store.membership, null);

  const fresh = makeDb({ organization: { id: "xuq-central-command-center", status: "active" } });
  const identity = await service.resolveCloudflareAccessWorkspaceIdentity(fresh.env, {
    sub: "cloudflare-subject-1", email: "member@example.invalid", name: "Cloudflare Member"
  });
  assert.equal(identity.workspaceId, "xuq-central-command-center");
  assert.equal(identity.actorSubject, "cloudflare-subject-1");
  assert.equal(identity.role, "operator");
  assert.equal(fresh.store.membership.subject_id, "cloudflare-subject-1");

  const conflictingIdentity = makeDb({
    organization: { id: "xuq-central-command-center", status: "active" },
    identity: { status: "active", provider_subject_id: "cloudflare-subject-3", subject_id: "different-actor" }
  });
  assert.equal(await service.resolveCloudflareAccessWorkspaceIdentity(conflictingIdentity.env, {
    sub: "cloudflare-subject-3"
  }), null);
  assert.equal(conflictingIdentity.store.membership, null);

  const suspended = makeDb({
    organization: { id: "xuq-central-command-center", status: "active" },
    membership: { role: "operator", status: "suspended", subject_id: "cloudflare-subject-2" }
  });
  assert.equal(await service.resolveCloudflareAccessWorkspaceIdentity(suspended.env, {
    sub: "cloudflare-subject-2"
  }), null);
});


test("the two verified Cloudflare account owners receive workspace Owner role", async () => {
  const service = await load();
  for (const email of ["elianssotero11@gmail.com", "xuq.official@gmail.com"]) {
    const fresh = makeDb({ organization: { id: "xuq-central-command-center", status: "active" } });
    const identity = await service.resolveCloudflareAccessWorkspaceIdentity(fresh.env, {
      sub: "cloudflare-" + email,
      email: "  " + email.toUpperCase() + "  "
    });
    assert.equal(identity.role, "owner");
    assert.equal(fresh.store.membership.role, "owner");
    assert.ok(fresh.calls.some(({ sql, values }) =>
      sql.includes("INSERT INTO organization_memberships") && values[2] === "owner" && values[3] === 1
    ));
  }
});

test("ordinary Cloudflare Access members remain operators", async () => {
  const service = await load();
  const fresh = makeDb({ organization: { id: "xuq-central-command-center", status: "active" } });
  const identity = await service.resolveCloudflareAccessWorkspaceIdentity(fresh.env, {
    sub: "cloudflare-ordinary-member",
    email: "member@example.com"
  });
  assert.equal(identity.role, "operator");
  assert.equal(fresh.store.membership.role, "operator");
});
