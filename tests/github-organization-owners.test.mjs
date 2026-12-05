import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const load = async () => {
  const source = await readFile(new URL("../src/integrations/github-organization-owners.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
};

const response = (body, headers = {}, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });

test("organization owner listing requests GitHub admin-role members and returns safe fields only", async () => {
  const { fetchGitHubOrganizationOwners } = await load();
  let request;
  const result = await fetchGitHubOrganizationOwners("ghs_" + "x".repeat(30), "XuQ-Official-Organization", 1,
    async (url, init) => {
      request = { url: String(url), init };
      return response([
        { id: 10, login: "owner-one", type: "User", avatar_url: "https://avatars.githubusercontent.com/u/10", html_url: "https://github.com/owner-one" },
        { id: 11, login: "owner-two", type: "User", avatar_url: "https://avatars.githubusercontent.com/u/11", html_url: "https://github.com/owner-two" },
        { id: 12, login: "bot-account", type: "Bot", avatar_url: "https://avatars.githubusercontent.com/u/12", html_url: "https://github.com/apps/bot-account" },
        { id: 13, login: "invalid login", type: "User" }
      ], { Link: '<https://api.github.com/orgs/XuQ-Official-Organization/members?role=admin&per_page=100&page=2>; rel="next"' });
    });
  assert.match(request.url, /\/orgs\/XuQ-Official-Organization\/members\?role=admin&per_page=100&page=1$/);
  assert.equal(request.init.headers.Authorization, "Bearer " + "ghs_" + "x".repeat(30));
  assert.equal(result.owners.length, 2);
  assert.equal(result.owners[0].login, "owner-one");
  assert.equal(result.nextPage, 2);
  assert.equal(result.complete, false);
  assert.equal(JSON.stringify(result).includes("ghs_"), false);
});

test("organization owner listing validates inputs and maps authorization failures safely", async () => {
  const { fetchGitHubOrganizationOwners } = await load();
  await assert.rejects(() => fetchGitHubOrganizationOwners("short", "org"), /github_credential_unavailable/);
  await assert.rejects(() => fetchGitHubOrganizationOwners("ghs_" + "x".repeat(30), "../org"), /github_connection_invalid/);
  await assert.rejects(() => fetchGitHubOrganizationOwners("ghs_" + "x".repeat(30), "org", 0), /github_cursor_invalid/);
  await assert.rejects(() => fetchGitHubOrganizationOwners("ghs_" + "x".repeat(30), "org", 1,
    async () => response({}, {}, 403)), /github_members_read_required/);
  await assert.rejects(() => fetchGitHubOrganizationOwners("ghs_" + "x".repeat(30), "org", 1,
    async () => response({}, {}, 401)), /github_authorization_failed/);
});

test("organization owner listing handles pagination completion and malformed responses", async () => {
  const { fetchGitHubOrganizationOwners } = await load();
  const token = "ghs_" + "x".repeat(30);
  const last = await fetchGitHubOrganizationOwners(token, "org", 2, async () => response([
    { id: 1, login: "owner", type: "User" }
  ]));
  assert.equal(last.complete, true);
  assert.equal(last.nextPage, null);
  await assert.rejects(() => fetchGitHubOrganizationOwners(token, "org", 1, async () =>
    new Response("not-json", { status: 200 })), /github_response_invalid/);
});
