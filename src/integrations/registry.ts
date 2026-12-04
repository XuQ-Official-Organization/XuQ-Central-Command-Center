import type { ProviderDefinition, ProviderKey } from "./contracts";

/**
 * Catalog entries describe the provider capabilities actually implemented.
 * All connected adapters are read-only; provider mutations remain disabled.
 */
const PROVIDERS: readonly ProviderDefinition[] = [
  {
    key: "github",
    name: "GitHub",
    description: "Source control, organizations, repositories, issues and pull requests.",
    resourceTypes: ["organization", "repository", "branch", "issue", "pull_request", "workflow"],
    connectionMode: "installation",
    implementationStatus: "read_only"
  },
  {
    key: "cloudflare",
    name: "Cloudflare",
    description: "Workers, D1, R2, DNS, domains and deployments.",
    resourceTypes: ["account", "worker", "d1_database"],
    connectionMode: "api_token",
    implementationStatus: "read_only"
  },
  {
    key: "supabase",
    name: "Supabase",
    description: "Projects, databases, authentication, storage and edge functions.",
    resourceTypes: ["organization", "project", "database", "storage", "edge_function"],
    connectionMode: "api_token",
    implementationStatus: "read_only"
  },
  {
    key: "vercel",
    name: "Vercel",
    description: "Projects, deployments, domains and environments.",
    resourceTypes: ["team", "user", "project"],
    connectionMode: "api_token",
    implementationStatus: "read_only"
  }
];

export const listProviderDefinitions = (): readonly ProviderDefinition[] => PROVIDERS;

export const getProviderDefinition = (key: ProviderKey): ProviderDefinition | undefined =>
  PROVIDERS.find((provider) => provider.key === key);
