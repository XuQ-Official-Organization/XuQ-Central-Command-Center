import type { ProviderDefinition, ProviderKey } from "./contracts";

/**
 * Catalog entries describe integration targets only. They do not claim that
 * OAuth, API-token storage, discovery, or provider operations are implemented.
 */
const PROVIDERS: readonly ProviderDefinition[] = [
  {
    key: "github",
    name: "GitHub",
    description: "Source control, organizations, repositories, issues and pull requests.",
    resourceTypes: ["organization", "repository", "branch", "issue", "pull_request", "workflow"],
    connectionMode: "installation",
    implementationStatus: "catalog_only"
  },
  {
    key: "cloudflare",
    name: "Cloudflare",
    description: "Workers, D1, R2, DNS, domains and deployments.",
    resourceTypes: ["account", "worker", "d1_database", "r2_bucket", "zone", "deployment"],
    connectionMode: "api_token",
    implementationStatus: "catalog_only"
  },
  {
    key: "supabase",
    name: "Supabase",
    description: "Projects, databases, authentication, storage and edge functions.",
    resourceTypes: ["organization", "project", "database", "storage", "edge_function"],
    connectionMode: "api_token",
    implementationStatus: "catalog_only"
  },
  {
    key: "vercel",
    name: "Vercel",
    description: "Projects, deployments, domains and environments.",
    resourceTypes: ["team", "project", "deployment", "domain"],
    connectionMode: "oauth",
    implementationStatus: "catalog_only"
  }
];

export const listProviderDefinitions = (): readonly ProviderDefinition[] => PROVIDERS;

export const getProviderDefinition = (key: ProviderKey): ProviderDefinition | undefined =>
  PROVIDERS.find((provider) => provider.key === key);
