const API = "https://api.github.com";
const ACCEPT = "application/vnd.github+json";

export interface GitHubOrganizationOwner {
  id: number;
  login: string;
  avatarUrl: string | null;
  profileUrl: string | null;
}

export interface GitHubOrganizationOwnerPage {
  owners: GitHubOrganizationOwner[];
  nextPage: number | null;
  complete: boolean;
}

/**
 * Lists current organization owners (GitHub's admin role) from the live API.
 * The caller must supply a short-lived installation token in trusted Worker
 * code. The token is never returned or included in the result.
 */
export async function fetchGitHubOrganizationOwners(
  token: string,
  organization: string,
  page = 1,
  fetcher: typeof fetch = fetch
): Promise<GitHubOrganizationOwnerPage> {
  if (!token || token.length < 20 || token.length > 4096) throw new Error("github_credential_unavailable");
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(organization)) {
    throw new Error("github_connection_invalid");
  }
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) throw new Error("github_cursor_invalid");

  let response: Response;
  try {
    response = await fetcher(
      API + "/orgs/" + encodeURIComponent(organization) + "/members?role=admin&per_page=100&page=" + page,
      {
        method: "GET",
        headers: {
          Authorization: "Bearer " + token,
          Accept: ACCEPT,
          "X-GitHub-Api-Version": "2022-11-28"
        },
        signal: AbortSignal.timeout(12_000)
      }
    );
  } catch {
    throw new Error("github_provider_unavailable");
  }
  if (response.status === 401) throw new Error("github_authorization_failed");
  if (response.status === 403) throw new Error("github_members_read_required");
  if (response.status === 404) throw new Error("github_resource_not_found");
  if (response.status === 429 || response.status >= 500) throw new Error("github_provider_unavailable");
  if (!response.ok) throw new Error("github_request_failed");

  let body: unknown;
  try { body = await response.json(); }
  catch { throw new Error("github_response_invalid"); }
  if (!Array.isArray(body)) throw new Error("github_response_invalid");

  const owners = body.flatMap((value): GitHubOrganizationOwner[] => {
    if (!value || typeof value !== "object") return [];
    const item = value as Record<string, unknown>;
    if (!Number.isSafeInteger(item.id) || Number(item.id) <= 0 ||
        typeof item.login !== "string" ||
        !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(item.login) ||
        (item.type !== undefined && item.type !== "User")) return [];
    const avatar = typeof item.avatar_url === "string" && item.avatar_url.startsWith("https://avatars.githubusercontent.com/")
      ? item.avatar_url.slice(0, 500) : null;
    const profile = typeof item.html_url === "string" && item.html_url.startsWith("https://github.com/")
      ? item.html_url.slice(0, 500) : null;
    return [{ id: Number(item.id), login: item.login, avatarUrl: avatar, profileUrl: profile }];
  });

  const link = response.headers.get("Link") ?? "";
  const next = link.match(/<https:\/\/api\.github\.com\/[^>]*[?&]page=(\d+)[^>]*>;\s*rel="next"/);
  const nextPage = next ? Number(next[1]) : null;
  return {
    owners,
    nextPage: nextPage && Number.isSafeInteger(nextPage) && nextPage > page && nextPage <= 10000 ? nextPage : null,
    complete: !(nextPage && nextPage > page && nextPage <= 10000)
  };
}
