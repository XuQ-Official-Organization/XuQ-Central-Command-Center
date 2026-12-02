# Security notes

- The deployed application must be behind Cloudflare Access. A public GitHub repository does not mean the deployed app should be public.
- API routes require a valid Cloudflare Access JWT; the Worker checks RS256 signature, issuer, expiry, and configured audience.
- Every project and shortcut query is scoped to the authenticated JWT subject.
- External shortcut links use `target="_blank"` with `rel="noopener noreferrer"`.
- User-entered text is escaped before rendering.
- URLs accept only HTTP and HTTPS.
- Security headers include a restrictive Content Security Policy, frame denial, MIME sniffing protection, and a strict referrer policy.
- No secrets are stored in source control.
- Backups contain personal shortcut data. Store downloaded backups privately and do not commit them.
- Review the Cloudflare Access policy and Worker configuration before entering personal information.
