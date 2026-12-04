# GitHub setup

## Repository

- Repository: `XuQ-Official-Organization/XuQ-Central-Command-Center`
- Product name: XûQ Central Command Center
- Default branch: `main`\n- Production Worker: `xuq-central-command-center`\n- Production D1: `xuq-central-command-center-db`\n- Workers.dev account subdomain: `xuq-official`\n- Production URL: `https://xuq-central-command-center.xuq-official.workers.dev`
- GitHub Actions: CI and repository security workflows

## Actions

The CI workflow runs on pushes and pull requests to `main`, and can be started manually. It installs Node.js dependencies, runs TypeScript checks, runs tests, and checks whitespace.

The security workflow runs secret scanning on pushes, pull requests, and a weekly schedule. Dependency review runs for pull requests.

## Secrets

No GitHub Actions secret is required for CI. Do not create a Cloudflare deployment secret until deployment is separately approved and the Cloudflare resources are ready. Never put secret values in repository files, issues, or workflow logs.

## Public repository warning

The repository is temporarily public at the owner's request. Source code and commit history are visible to everyone. Keep private data and credentials out of Git. The app itself must be protected by Cloudflare Access before any real personal data is entered.
