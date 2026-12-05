## Product ownership and extraction boundary

The target Command Center is the ecosystem management plane. It owns:

- Organization governance and owner-authorized membership visibility.
- Ecosystem Projects and portfolio hierarchy, including links to product-owned workspaces.
- GitHub organization/repository oversight and installation visibility.
- Provider connections, resource inventory, and read-only discovery for GitHub, Cloudflare, Supabase, Vercel, and approved future providers.
- Central navigation, ecosystem-wide monitoring and analytics, administration, access governance, audit, and security.

The dedicated aûXQént AI Office owns AI Workforce, Central Agent, Orchestrator, Task Engine, AI Offices, Messenger, Knowledge, Automation, AI Provider runtime/configuration, MCP registry and execution controls, and AI operational analytics/monitoring/administration.

The current feature branch still contains legacy overlapping AI Operations source. It is being extracted and reconciled in a separate AI Office branch. This is an ownership target, not a claim that code extraction or functional integration has already been completed. Before removing any legacy Command Center implementation, verify the corresponding AI Office source snapshot, native destination implementation, dependencies, migration ownership, test parity, and safe compatibility path. Do not apply imported AI Office migrations to the Command Center database.

The applications retain separate repositories, Workers, databases, and authentication boundaries. Interim integration is navigation-only. No direct cross-database writes, implicit mutable synchronization, duplicate active execution, paid AI, or external MCP execution is permitted. New or existing capabilities are not production-ready until integrations, authorization, tests, and runtime verification pass.

The current production deployment remains the portfolio baseline described in the deployment runbook. Feature-branch additions are not production functionality until reviewed, merged, separately approved, and deployed.