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


## Provider credential vault

- Provider credentials are encrypted inside the Cloudflare Worker before any D1 write. The vault uses AES-256-GCM, a fresh 96-bit IV for every encryption, and a 128-bit authentication tag.
- Authenticated additional data binds ciphertext to the XûQ Central Command Center domain, owner ID, connection ID, and encryption version. Copying ciphertext to another owner or connection must fail authentication.
- The only supported master-key binding is `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`, configured as a Cloudflare Worker secret containing the base64url encoding of exactly 32 random bytes.
- Never put this key in `wrangler.toml` vars, D1, GitHub files/secrets, browser code, URL parameters, or logs. Never send the key or provider tokens in ChatGPT messages.
- The key is not configured yet. No provider credentials have been stored, and migration 0005 has not been applied to production.
- Do not rotate or replace the key until a versioned key-rotation and re-encryption procedure is implemented and verified. Existing ciphertext is not recoverable without its original key.
- Credential store/delete operations write redacted audit summaries only. Credential payloads must never be logged or returned from API routes.
- Removing a local encrypted credential does not revoke the token at the upstream provider. A future disconnect workflow must separately implement and verify provider-side revocation where supported.
