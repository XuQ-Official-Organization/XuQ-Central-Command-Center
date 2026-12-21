var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/auth.ts
var JWKS_CACHE_TTL_MS = 5 * 60 * 1e3;
var JWKS_FORCED_REFRESH_COOLDOWN_MS = 30 * 1e3;
var ACCESS_JWKS_TIMEOUT_MS = 8e3;
var cachedJwkSet = null;
async function loadJwkSet(domain, forceRefresh = false) {
  const now = Date.now();
  if (cachedJwkSet?.domain === domain && cachedJwkSet.expiresAt > now) {
    if (!forceRefresh) return cachedJwkSet.value;
    if (now - cachedJwkSet.lastForcedRefreshAt < JWKS_FORCED_REFRESH_COOLDOWN_MS) {
      return cachedJwkSet.value;
    }
  }
  if (forceRefresh && cachedJwkSet?.domain === domain) {
    cachedJwkSet.lastForcedRefreshAt = now;
  }
  const response = await fetch(`https://${domain}/cdn-cgi/access/certs`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(ACCESS_JWKS_TIMEOUT_MS)
  });
  if (!response.ok) return null;
  const value = await response.json();
  if (!value || !Array.isArray(value.keys)) return null;
  cachedJwkSet = {
    domain,
    expiresAt: now + JWKS_CACHE_TTL_MS,
    lastForcedRefreshAt: forceRefresh ? now : 0,
    value
  };
  return value;
}
__name(loadJwkSet, "loadJwkSet");
var decodeBase64Url = /* @__PURE__ */ __name((value) => {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}, "decodeBase64Url");
var decodeJson = /* @__PURE__ */ __name((value) => JSON.parse(new TextDecoder().decode(decodeBase64Url(value))), "decodeJson");
async function authenticate(request4, env) {
  const domain = env.ACCESS_TEAM_DOMAIN?.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const audience = env.ACCESS_AUD?.trim();
  const token = request4.headers.get("Cf-Access-Jwt-Assertion");
  if (!domain || !/^[a-z0-9.-]+$/i.test(domain) || !audience || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = decodeJson(parts[0]);
    const claims = decodeJson(parts[1]);
    const now = Math.floor(Date.now() / 1e3);
    if (header.alg !== "RS256" || !header.kid || !claims.sub) return null;
    if (claims.iss !== `https://${domain}`) return null;
    if (!claims.exp || claims.exp <= now || claims.nbf !== void 0 && claims.nbf > now) return null;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(audience)) return null;
    let jwks = await loadJwkSet(domain);
    if (!jwks) return null;
    let jwk = jwks.keys.find((key) => key.kid === header.kid);
    if (!jwk) {
      jwks = await loadJwkSet(domain, true);
      if (!jwks) return null;
      jwk = jwks.keys.find((key) => key.kid === header.kid);
    }
    if (!jwk) return null;
    if (jwk.kty !== "RSA" || jwk.use !== void 0 && jwk.use !== "sig" || jwk.alg !== void 0 && jwk.alg !== "RS256" || jwk.key_ops !== void 0 && !jwk.key_ops.includes("verify")) return null;
    const publicKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const signature = decodeBase64Url(parts[2]);
    const signatureBuffer = new ArrayBuffer(signature.byteLength);
    new Uint8Array(signatureBuffer).set(signature);
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      signatureBuffer,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    if (!valid) return null;
    return {
      sub: claims.sub,
      ...claims.email ? { email: claims.email } : {},
      ...claims.name ? { name: claims.name } : {}
    };
  } catch {
    return null;
  }
}
__name(authenticate, "authenticate");

// src/operations/organization-membership-service.ts
async function listActiveOrganizationMemberships(env, authenticatedSubjectId) {
  if (!authenticatedSubjectId || authenticatedSubjectId.length > 255) return [];
  const result = await env.DB.prepare(
    "SELECT o.id AS organization_id, o.display_name AS organization_name, o.status AS organization_status, m.subject_id, m.role, m.status AS membership_status FROM organizations o JOIN organization_memberships m ON m.organization_id = o.id WHERE m.subject_id = ? AND o.status = 'active' AND m.status = 'active' ORDER BY o.display_name, o.id LIMIT 100"
  ).bind(authenticatedSubjectId).all();
  return result.results.filter((row) => row.organization_status === "active" && row.membership_status === "active" && Object.hasOwn(ROLE_PERMISSIONS, row.role)).map((row) => ({
    organization_id: row.organization_id,
    organization_name: row.organization_name,
    subject_id: row.subject_id,
    role: row.role,
    membership_status: "active",
    organization_status: "active"
  }));
}
__name(listActiveOrganizationMemberships, "listActiveOrganizationMemberships");
async function resolveUniqueActiveOrganizationMembership(env, authenticatedSubjectId) {
  if (!authenticatedSubjectId || authenticatedSubjectId.length > 255) return null;
  const result = await env.DB.prepare(
    "SELECT o.id AS organization_id, o.display_name AS organization_name, o.status AS organization_status, m.subject_id, m.role, m.status AS membership_status FROM organizations o JOIN organization_memberships m ON m.organization_id = o.id WHERE m.subject_id = ? AND o.status = 'active' AND m.status = 'active' ORDER BY o.id LIMIT 2"
  ).bind(authenticatedSubjectId).all();
  if (result.results.length !== 1) return null;
  const row = result.results[0];
  if (!Object.hasOwn(ROLE_PERMISSIONS, row.role)) return null;
  return {
    organization_id: row.organization_id,
    organization_name: row.organization_name,
    subject_id: row.subject_id,
    role: row.role,
    membership_status: "active",
    organization_status: "active"
  };
}
__name(resolveUniqueActiveOrganizationMembership, "resolveUniqueActiveOrganizationMembership");
var ROLE_PERMISSIONS = {
  owner: ["organization:read", "organization:operate", "organization:administer", "organization:own"],
  administrator: ["organization:read", "organization:operate", "organization:administer"],
  operator: ["organization:read", "organization:operate"],
  viewer: ["organization:read"]
};
async function resolveActiveOrganizationMembership(env, organizationId, authenticatedSubjectId) {
  if (!organizationId || organizationId.length > 80 || !authenticatedSubjectId || authenticatedSubjectId.length > 255) return null;
  const row = await env.DB.prepare(
    "SELECT o.id AS organization_id, o.display_name AS organization_name, o.status AS organization_status, m.subject_id, m.role, m.status AS membership_status FROM organizations o JOIN organization_memberships m ON m.organization_id = o.id WHERE o.id = ? AND m.subject_id = ? LIMIT 1"
  ).bind(organizationId, authenticatedSubjectId).first();
  if (!row || row.organization_status !== "active" || row.membership_status !== "active" || !Object.hasOwn(ROLE_PERMISSIONS, row.role)) return null;
  return {
    organization_id: row.organization_id,
    organization_name: row.organization_name,
    subject_id: row.subject_id,
    role: row.role,
    membership_status: "active",
    organization_status: "active"
  };
}
__name(resolveActiveOrganizationMembership, "resolveActiveOrganizationMembership");
function organizationRoleAllows(role, permission) {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}
__name(organizationRoleAllows, "organizationRoleAllows");
async function authorizeOrganizationPermission(env, organizationId, authenticatedSubjectId, permission) {
  const membership = await resolveActiveOrganizationMembership(env, organizationId, authenticatedSubjectId);
  if (!membership || !organizationRoleAllows(membership.role, permission)) return null;
  return membership;
}
__name(authorizeOrganizationPermission, "authorizeOrganizationPermission");
async function listOrganizationMembers(env, organizationId, authenticatedSubjectId) {
  const actor = await authorizeOrganizationPermission(
    env,
    organizationId,
    authenticatedSubjectId,
    "organization:administer"
  );
  if (!actor) throw new Error("organization_permission_denied");
  const result = await env.DB.prepare(
    "SELECT subject_id, role, status, invited_by_subject, joined_at, created_at, updated_at FROM organization_memberships WHERE organization_id = ? ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'administrator' THEN 1 WHEN 'operator' THEN 2 ELSE 3 END, created_at, subject_id LIMIT 500"
  ).bind(organizationId).all();
  return result.results;
}
__name(listOrganizationMembers, "listOrganizationMembers");
async function updateOrganizationMembership(env, input) {
  const actor = await authorizeOrganizationPermission(
    env,
    input.organizationId,
    input.actorSubjectId,
    "organization:administer"
  );
  if (!actor) throw new Error("organization_permission_denied");
  if (!input.targetSubjectId || input.targetSubjectId.length > 255 || !["owner", "administrator", "operator", "viewer"].includes(input.role) || !["active", "suspended", "revoked"].includes(input.status)) {
    throw new Error("organization_membership_update_invalid");
  }
  const target = await env.DB.prepare(
    "SELECT subject_id, role, status FROM organization_memberships WHERE organization_id = ? AND subject_id = ? LIMIT 1"
  ).bind(input.organizationId, input.targetSubjectId).first();
  if (!target || target.status === "invited" || target.status === "revoked") return false;
  if (actor.role !== "owner") {
    if (target.role === "owner" || target.role === "administrator" || input.role === "owner" || input.role === "administrator") {
      throw new Error("organization_membership_role_forbidden");
    }
    if (input.actorSubjectId === input.targetSubjectId) {
      throw new Error("organization_membership_self_change_forbidden");
    }
  }
  try {
    const results = await env.DB.batch([
      env.DB.prepare(
        "UPDATE organization_memberships SET role = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE organization_id = ? AND subject_id = ? AND status IN ('active','suspended') AND role = ? AND status = ? AND EXISTS (SELECT 1 FROM organization_memberships actor JOIN organizations org ON org.id = actor.organization_id WHERE actor.organization_id = ? AND actor.subject_id = ? AND actor.status = 'active' AND org.status = 'active' AND (actor.role = 'owner' OR (actor.role = 'administrator' AND actor.subject_id <> ? AND organization_memberships.role NOT IN ('owner','administrator') AND ? NOT IN ('owner','administrator'))))"
      ).bind(input.role, input.status, input.organizationId, input.targetSubjectId, target.role, target.status, input.organizationId, input.actorSubjectId, input.targetSubjectId, input.role),
      env.DB.prepare(
        "INSERT INTO organization_audit_events (id, organization_id, actor_subject, event_type, target_subject, details_json) SELECT ?, ?, ?, 'organization.membership.updated', ?, ? WHERE changes() = 1"
      ).bind(
        crypto.randomUUID(),
        input.organizationId,
        input.actorSubjectId,
        input.targetSubjectId,
        JSON.stringify({ previous_role: target.role, previous_status: target.status, role: input.role, status: input.status })
      )
    ]);
    if (Number(results[0]?.meta?.changes ?? 0) !== 1) return false;
    if (Number(results[1]?.meta?.changes ?? 0) !== 1) {
      throw new Error("organization_membership_audit_failed");
    }
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes("organization must retain at least one active owner")) {
      throw new Error("organization_last_owner_required");
    }
    throw error;
  }
}
__name(updateOrganizationMembership, "updateOrganizationMembership");
async function listOrganizationAuditEvents(env, organizationId, authenticatedSubjectId) {
  const actor = await authorizeOrganizationPermission(
    env,
    organizationId,
    authenticatedSubjectId,
    "organization:administer"
  );
  if (!actor) throw new Error("organization_permission_denied");
  const result = await env.DB.prepare(
    "SELECT id, actor_subject, event_type, target_subject, details_json, created_at FROM organization_audit_events WHERE organization_id = ? ORDER BY created_at DESC, id DESC LIMIT 200"
  ).bind(organizationId).all();
  return result.results.map((event) => {
    let details = {};
    try {
      const parsed = JSON.parse(String(event.details_json ?? "{}"));
      details = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      details = {};
    }
    return { ...event, details };
  });
}
__name(listOrganizationAuditEvents, "listOrganizationAuditEvents");

// src/operations/organization-invitation-service.ts
var normalizeEmail = /* @__PURE__ */ __name((value) => value.trim().toLowerCase(), "normalizeEmail");
var sha256Hex = /* @__PURE__ */ __name(async (value) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}, "sha256Hex");
var randomToken = /* @__PURE__ */ __name(() => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}, "randomToken");
var validEmail = /* @__PURE__ */ __name((value) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), "validEmail");
async function createOrganizationInvitation(env, input) {
  const actor = await authorizeOrganizationPermission(env, input.organizationId, input.actorSubject, "organization:administer");
  if (!actor) throw new Error("organization_permission_denied");
  const email = normalizeEmail(input.inviteeEmail);
  if (!validEmail(email)) throw new Error("organization_invitation_email_invalid");
  if (!["administrator", "operator", "viewer"].includes(input.role)) throw new Error("organization_invitation_role_invalid");
  if (actor.role !== "owner" && input.role === "administrator") throw new Error("organization_invitation_role_forbidden");
  const hours = input.expiresInHours ?? 72;
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) throw new Error("organization_invitation_expiry_invalid");
  const token = randomToken();
  const [emailHash, tokenHash] = await Promise.all([sha256Hex(email), sha256Hex(token)]);
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1e3).toISOString();
  const results = await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO organization_invitations (id, organization_id, invitee_email_sha256, token_sha256, role, status, invited_by_subject, expires_at) SELECT ?, ?, ?, ?, ?, 'pending', ?, ? WHERE EXISTS (SELECT 1 FROM organization_memberships actor JOIN organizations org ON org.id = actor.organization_id WHERE actor.organization_id = ? AND actor.subject_id = ? AND actor.status = 'active' AND org.status = 'active' AND actor.role IN ('owner','administrator') AND (? <> 'administrator' OR actor.role = 'owner'))"
    ).bind(id, input.organizationId, emailHash, tokenHash, input.role, input.actorSubject, expiresAt, input.organizationId, input.actorSubject, input.role),
    env.DB.prepare(
      "INSERT INTO organization_audit_events (id, organization_id, actor_subject, event_type, target_subject, details_json) SELECT ?, ?, ?, 'organization.invitation.created', NULL, ? WHERE EXISTS (SELECT 1 FROM organization_invitations WHERE id = ? AND organization_id = ? AND token_sha256 = ? AND invited_by_subject = ? AND status = 'pending')"
    ).bind(crypto.randomUUID(), input.organizationId, input.actorSubject, JSON.stringify({ invitation_id: id, role: input.role, expires_at: expiresAt }), id, input.organizationId, tokenHash, input.actorSubject)
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) !== 1 || Number(results[1]?.meta?.changes ?? 0) !== 1) {
    throw new Error("organization_invitation_create_failed");
  }
  return { id, token, role: input.role, expiresAt };
}
__name(createOrganizationInvitation, "createOrganizationInvitation");
async function listOrganizationInvitations(env, organizationId, actorSubject) {
  const actor = await authorizeOrganizationPermission(env, organizationId, actorSubject, "organization:administer");
  if (!actor) throw new Error("organization_permission_denied");
  const result = await env.DB.prepare(
    "SELECT id, role, status, invited_by_subject, accepted_by_subject, expires_at, accepted_at, created_at FROM organization_invitations WHERE organization_id = ? ORDER BY created_at DESC LIMIT 100"
  ).bind(organizationId).all();
  return result.results;
}
__name(listOrganizationInvitations, "listOrganizationInvitations");
async function revokeOrganizationInvitation(env, input) {
  const actor = await authorizeOrganizationPermission(env, input.organizationId, input.actorSubject, "organization:administer");
  if (!actor) throw new Error("organization_permission_denied");
  const revokedAt = (/* @__PURE__ */ new Date()).toISOString();
  const results = await env.DB.batch([
    env.DB.prepare(
      "UPDATE organization_invitations SET status = 'revoked', updated_at = ? WHERE id = ? AND organization_id = ? AND status = 'pending' AND julianday(expires_at) > julianday('now') AND EXISTS (SELECT 1 FROM organization_memberships actor JOIN organizations org ON org.id = actor.organization_id WHERE actor.organization_id = ? AND actor.subject_id = ? AND actor.status = 'active' AND org.status = 'active' AND actor.role IN ('owner','administrator'))"
    ).bind(revokedAt, input.invitationId, input.organizationId, input.organizationId, input.actorSubject),
    env.DB.prepare(
      "INSERT INTO organization_audit_events (id, organization_id, actor_subject, event_type, details_json) SELECT ?, ?, ?, 'organization.invitation.revoked', ? WHERE EXISTS (SELECT 1 FROM organization_invitations WHERE id = ? AND organization_id = ? AND status = 'revoked' AND updated_at = ?)"
    ).bind(crypto.randomUUID(), input.organizationId, input.actorSubject, JSON.stringify({ invitation_id: input.invitationId }), input.invitationId, input.organizationId, revokedAt)
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) !== 1) return false;
  if (Number(results[1]?.meta?.changes ?? 0) !== 1) throw new Error("organization_invitation_audit_failed");
  return true;
}
__name(revokeOrganizationInvitation, "revokeOrganizationInvitation");
async function acceptOrganizationInvitation(env, input) {
  if (!/^[a-f0-9]{64}$/.test(input.token) || !input.authenticatedSubject || input.authenticatedSubject.length > 255) {
    throw new Error("organization_invitation_invalid");
  }
  if (input.identityProvider && (input.identityProvider !== "cloudflare_access" || !input.providerSubjectId || input.providerSubjectId !== input.authenticatedSubject || input.providerSubjectId.length > 255)) {
    throw new Error("organization_invitation_identity_invalid");
  }
  const email = normalizeEmail(input.authenticatedEmail);
  if (!validEmail(email)) throw new Error("organization_invitation_email_mismatch");
  const [tokenHash, emailHash] = await Promise.all([sha256Hex(input.token), sha256Hex(email)]);
  const invitation = await env.DB.prepare(
    "SELECT i.id, i.organization_id, i.role FROM organization_invitations i JOIN organizations o ON o.id = i.organization_id AND o.status = 'active' WHERE i.token_sha256 = ? AND i.invitee_email_sha256 = ? AND i.status = 'pending' AND julianday(i.expires_at) > julianday('now') LIMIT 1"
  ).bind(tokenHash, emailHash).first();
  if (!invitation) throw new Error("organization_invitation_invalid_or_expired");
  if (input.identityProvider === "cloudflare_access") {
    const mapped = await env.DB.prepare(
      "SELECT organization_id, subject_id, status FROM organization_external_identities WHERE provider = 'cloudflare_access' AND provider_subject_id = ? LIMIT 1"
    ).bind(input.providerSubjectId).first();
    if (mapped && (mapped.organization_id !== invitation.organization_id || mapped.subject_id !== input.authenticatedSubject || mapped.status !== "active")) {
      throw new Error("organization_invitation_identity_conflict");
    }
  }
  const acceptedAt = (/* @__PURE__ */ new Date()).toISOString();
  const statements = [
    env.DB.prepare("UPDATE organization_invitations SET status = 'accepted', accepted_by_subject = ?, accepted_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND token_sha256 = ? AND invitee_email_sha256 = ? AND status = 'pending' AND julianday(expires_at) > julianday('now') AND EXISTS (SELECT 1 FROM organizations WHERE id = organization_invitations.organization_id AND status = 'active')").bind(input.authenticatedSubject, acceptedAt, invitation.id, tokenHash, emailHash),
    env.DB.prepare("WITH accepted_invitation AS (SELECT i.organization_id, i.role, i.invited_by_subject FROM organization_invitations i JOIN organizations o ON o.id = i.organization_id AND o.status = 'active' WHERE i.id = ? AND i.status = 'accepted' AND i.accepted_by_subject = ? AND i.accepted_at = ?) INSERT INTO organization_memberships (organization_id, subject_id, role, status, invited_by_subject, joined_at) SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM organization_memberships existing WHERE existing.organization_id = accepted_invitation.organization_id AND existing.subject_id = ? AND (existing.status <> 'active' OR existing.role = 'owner')) THEN accepted_invitation.organization_id ELSE NULL END, ?, accepted_invitation.role, 'active', accepted_invitation.invited_by_subject, ? FROM accepted_invitation WHERE 1 = 1 ON CONFLICT(organization_id, subject_id) DO UPDATE SET role = excluded.role, invited_by_subject = excluded.invited_by_subject, updated_at = CURRENT_TIMESTAMP WHERE organization_memberships.status = 'active' AND organization_memberships.role <> 'owner'").bind(invitation.id, input.authenticatedSubject, acceptedAt, input.authenticatedSubject, input.authenticatedSubject, acceptedAt)
  ];
  if (input.identityProvider === "cloudflare_access") {
    statements.push(env.DB.prepare("INSERT INTO organization_external_identities (organization_id, provider, provider_subject_id, subject_id, status, verified_at) SELECT ?, 'cloudflare_access', ?, ?, 'active', CURRENT_TIMESTAMP WHERE EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = ? AND subject_id = ? AND status = 'active') ON CONFLICT(provider, provider_subject_id) DO UPDATE SET verified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE organization_external_identities.organization_id = excluded.organization_id AND organization_external_identities.subject_id = excluded.subject_id AND organization_external_identities.status = 'active'").bind(invitation.organization_id, input.providerSubjectId, input.authenticatedSubject, invitation.organization_id, input.authenticatedSubject));
  }
  statements.push(env.DB.prepare("INSERT INTO organization_audit_events (id, organization_id, actor_subject, event_type, details_json) SELECT ?, CASE WHEN EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = ? AND m.subject_id = ? AND m.status = 'active' AND m.role = ?) THEN ? ELSE NULL END, ?, 'organization.invitation.accepted', ? WHERE EXISTS (SELECT 1 FROM organization_invitations i WHERE i.id = ? AND i.status = 'accepted' AND i.accepted_by_subject = ? AND i.accepted_at = ?)").bind(crypto.randomUUID(), invitation.organization_id, input.authenticatedSubject, invitation.role, invitation.organization_id, input.authenticatedSubject, JSON.stringify({ invitation_id: invitation.id, role: invitation.role }), invitation.id, input.authenticatedSubject, acceptedAt));
  const results = await env.DB.batch(statements);
  const expected = input.identityProvider === "cloudflare_access" ? 4 : 3;
  if (results.length !== expected || Number(results[0]?.meta?.changes ?? 0) !== 1 || Number(results[1]?.meta?.changes ?? 0) !== 1 || input.identityProvider === "cloudflare_access" && Number(results[2]?.meta?.changes ?? 0) !== 1 || Number(results[expected - 1]?.meta?.changes ?? 0) !== 1) {
    throw new Error("organization_invitation_invalid_or_already_used");
  }
  return { organizationId: invitation.organization_id, role: invitation.role };
}
__name(acceptOrganizationInvitation, "acceptOrganizationInvitation");

// src/cloudflare-account-membership.ts
var PAGE_SIZE = 50;
var MAX_PAGES = 20;
var REQUEST_TIMEOUT_MS = 8e3;
var validEmail2 = /* @__PURE__ */ __name((value) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), "validEmail");
var validCloudflareId = /* @__PURE__ */ __name((value) => typeof value === "string" && /^[a-f0-9]{32}$/i.test(value), "validCloudflareId");
async function verifyCloudflareAccountMembership(env, emailInput) {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
  const token = env.CLOUDFLARE_MEMBERSHIP_API_TOKEN?.trim() ?? "";
  const email = typeof emailInput === "string" ? emailInput.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{32}$/i.test(accountId) || token.length < 16 || token.length > 4096 || !validEmail2(email)) return { status: "unavailable" };
  try {
    let totalCount = null;
    const matches = [];
    const seenUserIds = /* @__PURE__ */ new Set();
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const url = "https://api.cloudflare.com/client/v4/accounts/" + accountId + "/members?status=accepted&page=" + page + "&per_page=" + PAGE_SIZE;
      const response = await fetch(url, {
        method: "GET",
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/json"
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        cache: "no-store"
      });
      if (!response.ok) return { status: "unavailable" };
      const payload = await response.json();
      if (payload.success !== true || !Array.isArray(payload.result) || !payload.result_info || !Number.isSafeInteger(payload.result_info.total_count) || Number(payload.result_info.total_count) < 0 || Number(payload.result_info.page) !== page || Number(payload.result_info.per_page) !== PAGE_SIZE) return { status: "unavailable" };
      const reportedTotal = Number(payload.result_info.total_count);
      if (totalCount === null) totalCount = reportedTotal;
      else if (totalCount !== reportedTotal) return { status: "unavailable" };
      if (totalCount > PAGE_SIZE * MAX_PAGES) return { status: "unavailable" };
      for (const value of payload.result) {
        if (!value || typeof value !== "object") return { status: "unavailable" };
        const member = value;
        if (member.status !== "accepted") continue;
        const contactEmail = typeof member.email === "string" ? member.email.trim().toLowerCase() : "";
        const accountEmail = typeof member.user?.email === "string" ? member.user.email.trim().toLowerCase() : "";
        if (contactEmail && accountEmail && contactEmail !== accountEmail) return { status: "unavailable" };
        const memberEmail = contactEmail || accountEmail;
        if (memberEmail !== email) continue;
        if (!validCloudflareId(member.id) || !validCloudflareId(member.user?.id)) {
          return { status: "unavailable" };
        }
        if (seenUserIds.has(member.user.id)) return { status: "unavailable" };
        seenUserIds.add(member.user.id);
        matches.push({ membershipId: member.id, userId: member.user.id, email });
      }
      if (page * PAGE_SIZE >= totalCount) break;
      if (page === MAX_PAGES) return { status: "unavailable" };
    }
    if (matches.length > 1) return { status: "unavailable" };
    return matches.length === 1 ? { status: "active", member: matches[0] } : { status: "not_member" };
  } catch {
    return { status: "unavailable" };
  }
}
__name(verifyCloudflareAccountMembership, "verifyCloudflareAccountMembership");

// src/github-oauth.ts
var WORKSPACE_ID = "xuq-central-command-center";
var APP_ORIGIN = "https://xuq-central-command-center.xuq-official.workers.dev";
var CALLBACK_URI = APP_ORIGIN + "/auth/github/callback";
var OAUTH_STATE_TTL_SECONDS = 600;
var SESSION_TTL_SECONDS = 8 * 60 * 60;
var MEMBERSHIP_RECHECK_MS = 60 * 1e3;
var GITHUB_API_TIMEOUT_MS = 8e3;
var GITHUB_TOKEN_EXCHANGE_TIMEOUT_MS = 1e4;
var SESSION_COOKIE = "xuq_session";
var STATE_COOKIE = "xuq_github_oauth_state";
var encoder = new TextEncoder();
var jsonError = /* @__PURE__ */ __name((message, status) => Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } }), "jsonError");
var randomBytes = /* @__PURE__ */ __name((length) => crypto.getRandomValues(new Uint8Array(length)), "randomBytes");
var base64UrlEncode = /* @__PURE__ */ __name((value) => {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}, "base64UrlEncode");
var base64UrlDecode = /* @__PURE__ */ __name((value) => {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}, "base64UrlDecode");
var sha256 = /* @__PURE__ */ __name(async (value) => new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))), "sha256");
var sha256Hex2 = /* @__PURE__ */ __name(async (value) => Array.from(await sha256(value), (byte) => byte.toString(16).padStart(2, "0")).join(""), "sha256Hex");
var constantTimeEqual = /* @__PURE__ */ __name((left, right) => {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}, "constantTimeEqual");
var cookieValue = /* @__PURE__ */ __name((request4, name) => {
  const header = request4.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return null;
}, "cookieValue");
var clearStateCookie = /* @__PURE__ */ __name(() => `${STATE_COOKIE}=; Path=/auth/github/callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax`, "clearStateCookie");
var setStateCookie = /* @__PURE__ */ __name((state) => `${STATE_COOKIE}=${state}; Path=/auth/github/callback; Max-Age=${OAUTH_STATE_TTL_SECONDS}; HttpOnly; Secure; SameSite=Lax`, "setStateCookie");
var setSessionCookie = /* @__PURE__ */ __name((sessionId, maxAge) => `${SESSION_COOKIE}=${sessionId}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`, "setSessionCookie");
var redirect = /* @__PURE__ */ __name((path, cookies = []) => {
  const headers = new Headers({
    Location: APP_ORIGIN + path,
    "Cache-Control": "no-store",
    Pragma: "no-cache"
  });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}, "redirect");
var getOAuthConfig = /* @__PURE__ */ __name((env) => {
  const clientId = env.GITHUB_OAUTH_CLIENT_ID?.trim();
  const clientSecret = env.GITHUB_OAUTH_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret || clientId.length > 128 || clientSecret.length > 512) return null;
  return { clientId, clientSecret };
}, "getOAuthConfig");
var toArrayBuffer = /* @__PURE__ */ __name((bytes) => {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}, "toArrayBuffer");
var deriveSessionKey = /* @__PURE__ */ __name(async (clientSecret) => {
  const material = await crypto.subtle.importKey("raw", encoder.encode(clientSecret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({
    name: "HKDF",
    hash: "SHA-256",
    salt: encoder.encode("xuq-central-command-center-github-oauth-v1"),
    info: encoder.encode("organization-session-token-encryption")
  }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}, "deriveSessionKey");
var encryptAccessToken = /* @__PURE__ */ __name(async (token, clientSecret) => {
  const key = await deriveSessionKey(clientSecret);
  const iv = randomBytes(12);
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv: toArrayBuffer(iv) }, key, toArrayBuffer(encoder.encode(token)));
  return { ciphertext: base64UrlEncode(new Uint8Array(encrypted)), iv: base64UrlEncode(iv) };
}, "encryptAccessToken");
var decryptAccessToken = /* @__PURE__ */ __name(async (ciphertext, iv, clientSecret) => {
  const key = await deriveSessionKey(clientSecret);
  const decrypted = await crypto.subtle.decrypt({
    name: "AES-GCM",
    iv: toArrayBuffer(base64UrlDecode(iv))
  }, key, toArrayBuffer(base64UrlDecode(ciphertext)));
  return new TextDecoder().decode(decrypted);
}, "decryptAccessToken");
var requestGitHubJson = /* @__PURE__ */ __name(async (url, token) => {
  const headers = new Headers({
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "Xuq-Central-Command-Center"
  });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(GITHUB_API_TIMEOUT_MS) });
  if (response.status === 404 || response.status === 403) {
    throw new Error("github_identity_not_authorized");
  }
  if (response.status === 429 || response.status >= 500) {
    throw new Error("github_identity_upstream_unavailable");
  }
  if (!response.ok) throw new Error("github_identity_response_invalid");
  return await response.json();
}, "requestGitHubJson");
var verifyGitHubOrganizationOwner = /* @__PURE__ */ __name(async (token) => {
  const user = await requestGitHubJson("https://api.github.com/user", token);
  if (!Number.isSafeInteger(user.id) || user.id <= 0 || typeof user.login !== "string" || !/^[A-Za-z0-9-]{1,39}$/.test(user.login)) {
    throw new Error("github_identity_response_invalid");
  }
  const membership = await requestGitHubJson(
    "https://api.github.com/user/memberships/orgs/XuQ-Official-Organization",
    token
  );
  if (membership.state !== "active" || membership.role !== "admin") {
    throw new Error("github_identity_not_owner");
  }
  return user;
}, "verifyGitHubOrganizationOwner");
var createOrRefreshWorkspaceOwner = /* @__PURE__ */ __name(async (env, user) => {
  const actorSubject = `github:${user.id}`;
  const existing = await env.DB.prepare(
    "SELECT id, status FROM organizations WHERE id = ? LIMIT 1"
  ).bind(WORKSPACE_ID).first();
  if (!existing) {
    try {
      await env.DB.prepare(
        "INSERT INTO organizations (id, display_name, status, created_by_subject) VALUES (?, ?, 'active', ?)"
      ).bind(WORKSPACE_ID, "X\xFBQ Central Command Center", actorSubject).run();
    } catch {
      const raced = await env.DB.prepare(
        "SELECT id, status FROM organizations WHERE id = ? LIMIT 1"
      ).bind(WORKSPACE_ID).first();
      if (!raced) throw new Error("workspace_bootstrap_unavailable");
    }
  }
  const organization = await env.DB.prepare(
    "SELECT id, status FROM organizations WHERE id = ? LIMIT 1"
  ).bind(WORKSPACE_ID).first();
  if (!organization || organization.status !== "active") throw new Error("workspace_unavailable");
  const existingIdentity = await env.DB.prepare(
    "SELECT subject_id, status FROM organization_external_identities WHERE organization_id = ? AND provider = 'github' AND provider_subject_id = ? LIMIT 1"
  ).bind(WORKSPACE_ID, String(user.id)).first();
  if (existingIdentity && (existingIdentity.subject_id !== actorSubject || existingIdentity.status !== "active")) {
    throw new Error("github_identity_mapping_blocked");
  }
  const existingMembership = await env.DB.prepare(
    "SELECT role, status FROM organization_memberships WHERE organization_id = ? AND subject_id = ? LIMIT 1"
  ).bind(WORKSPACE_ID, actorSubject).first();
  if (existingMembership && existingMembership.status !== "active") {
    throw new Error("github_membership_blocked");
  }
  await env.DB.prepare(
    "INSERT INTO organization_memberships (organization_id, subject_id, role, status, joined_at) VALUES (?, ?, 'owner', 'active', CURRENT_TIMESTAMP) ON CONFLICT(organization_id, subject_id) DO UPDATE SET role = 'owner', joined_at = COALESCE(organization_memberships.joined_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE organization_memberships.status = 'active'"
  ).bind(WORKSPACE_ID, actorSubject).run();
  const verifiedMembership = await env.DB.prepare(
    "SELECT role, status FROM organization_memberships WHERE organization_id = ? AND subject_id = ? LIMIT 1"
  ).bind(WORKSPACE_ID, actorSubject).first();
  if (!verifiedMembership || verifiedMembership.role !== "owner" || verifiedMembership.status !== "active") {
    throw new Error("github_membership_blocked");
  }
  await env.DB.prepare(
    "INSERT INTO organization_external_identities (organization_id, provider, provider_subject_id, subject_id, status, verified_at) VALUES (?, 'github', ?, ?, 'active', CURRENT_TIMESTAMP) ON CONFLICT(provider, provider_subject_id) DO UPDATE SET verified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE organization_external_identities.status = 'active' AND organization_external_identities.subject_id = excluded.subject_id"
  ).bind(WORKSPACE_ID, String(user.id), actorSubject).run();
  const mappedIdentity = await env.DB.prepare(
    "SELECT subject_id, status FROM organization_external_identities WHERE organization_id = ? AND provider = 'github' AND provider_subject_id = ? LIMIT 1"
  ).bind(WORKSPACE_ID, String(user.id)).first();
  if (mappedIdentity?.subject_id !== actorSubject || mappedIdentity.status !== "active") {
    throw new Error("github_identity_mapping_blocked");
  }
  await env.DB.prepare(
    "INSERT INTO organization_audit_events (id, organization_id, actor_subject, event_type, details_json) VALUES (?, ?, ?, 'organization.identity.github_owner_verified', ?)"
  ).bind(crypto.randomUUID(), WORKSPACE_ID, actorSubject, JSON.stringify({ provider: "github", organization: "XuQ-Official-Organization" })).run();
  return actorSubject;
}, "createOrRefreshWorkspaceOwner");
async function handleGitHubOAuthStart(request4, env) {
  if (request4.method !== "GET") return jsonError("Method not allowed.", 405);
  const config = getOAuthConfig(env);
  if (!config) return jsonError("GitHub sign-in is not configured.", 503);
  try {
    const state = base64UrlEncode(randomBytes(32));
    const verifier = base64UrlEncode(randomBytes(32));
    const challenge = base64UrlEncode(await sha256(verifier));
    const stateHash = await sha256Hex2(state);
    await env.DB.prepare(
      "INSERT INTO github_oauth_states (state_hash, code_verifier, expires_at) VALUES (?, ?, datetime('now', '+10 minutes'))"
    ).bind(stateHash, verifier).run();
    const authorization = new URL("https://github.com/login/oauth/authorize");
    authorization.searchParams.set("client_id", config.clientId);
    authorization.searchParams.set("redirect_uri", CALLBACK_URI);
    authorization.searchParams.set("scope", "read:org user:email");
    authorization.searchParams.set("state", state);
    authorization.searchParams.set("code_challenge", challenge);
    authorization.searchParams.set("code_challenge_method", "S256");
    return new Response(null, {
      status: 302,
      headers: {
        Location: authorization.toString(),
        "Cache-Control": "no-store",
        Pragma: "no-cache",
        "Set-Cookie": setStateCookie(state)
      }
    });
  } catch {
    return jsonError("GitHub sign-in is temporarily unavailable. Required identity migrations may not be applied.", 503);
  }
}
__name(handleGitHubOAuthStart, "handleGitHubOAuthStart");
async function handleGitHubOAuthCallback(request4, env) {
  if (request4.method !== "GET") return jsonError("Method not allowed.", 405);
  const config = getOAuthConfig(env);
  if (!config) return redirect("/?auth=unavailable", [clearStateCookie()]);
  const url = new URL(request4.url);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const cookieState = cookieValue(request4, STATE_COOKIE) ?? "";
  if (url.searchParams.has("error")) return redirect("/?auth=cancelled", [clearStateCookie()]);
  if (!code || code.length > 512 || !state || state.length > 128 || !cookieState || !constantTimeEqual(state, cookieState)) {
    return redirect("/?auth=invalid_state", [clearStateCookie()]);
  }
  try {
    const stateHash = await sha256Hex2(state);
    const consumed = await env.DB.prepare(
      "UPDATE github_oauth_states SET consumed_at = CURRENT_TIMESTAMP WHERE state_hash = ? AND consumed_at IS NULL AND expires_at > CURRENT_TIMESTAMP RETURNING code_verifier"
    ).bind(stateHash).first();
    if (!consumed?.code_verifier) return redirect("/?auth=expired", [clearStateCookie()]);
    const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
        redirect_uri: CALLBACK_URI,
        code_verifier: consumed.code_verifier
      }),
      signal: AbortSignal.timeout(GITHUB_TOKEN_EXCHANGE_TIMEOUT_MS)
    });
    if (!tokenResponse.ok) return redirect("/?auth=upstream_error", [clearStateCookie()]);
    const tokenPayload = await tokenResponse.json();
    if (tokenPayload.error || !tokenPayload.access_token || !["bearer", "Bearer"].includes(tokenPayload.token_type ?? "")) {
      return redirect("/?auth=denied", [clearStateCookie()]);
    }
    const user = await verifyGitHubOrganizationOwner(tokenPayload.access_token);
    const actorSubject = await createOrRefreshWorkspaceOwner(env, user);
    const encrypted = await encryptAccessToken(tokenPayload.access_token, config.clientSecret);
    const sessionId = base64UrlEncode(randomBytes(32));
    const sessionHash = await sha256Hex2(sessionId);
    const tokenTtl = Number.isFinite(tokenPayload.expires_in) && Number(tokenPayload.expires_in) > 0 ? Math.min(SESSION_TTL_SECONDS, Math.trunc(Number(tokenPayload.expires_in))) : SESSION_TTL_SECONDS;
    const expiresAt = new Date(Date.now() + tokenTtl * 1e3).toISOString().slice(0, 19).replace("T", " ");
    await env.DB.prepare(
      "INSERT INTO organization_sessions (session_hash, organization_id, provider, provider_subject_id, actor_subject, access_token_ciphertext, access_token_iv, expires_at, last_verified_at) VALUES (?, ?, 'github', ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)"
    ).bind(sessionHash, WORKSPACE_ID, String(user.id), actorSubject, encrypted.ciphertext, encrypted.iv, expiresAt).run();
    return redirect("/cloudflare-auth/session", [
      clearStateCookie(),
      setSessionCookie(sessionId, tokenTtl)
    ]);
  } catch (error) {
    const codeValue = error instanceof Error ? error.message : "";
    const destination = ["github_identity_not_owner", "github_identity_not_authorized", "github_identity_mapping_blocked", "github_membership_blocked"].includes(codeValue) ? "/?auth=denied" : codeValue === "github_identity_upstream_unavailable" ? "/?auth=upstream_error" : "/?auth=unavailable";
    return redirect(destination, [clearStateCookie()]);
  }
}
__name(handleGitHubOAuthCallback, "handleGitHubOAuthCallback");
async function authenticateGitHubSession(request4, env) {
  const sessionId = cookieValue(request4, SESSION_COOKIE);
  if (!sessionId || !/^[A-Za-z0-9_-]{40,64}$/.test(sessionId)) return null;
  const config = getOAuthConfig(env);
  if (!config) return null;
  try {
    const sessionHash = await sha256Hex2(sessionId);
    const session = await env.DB.prepare(
      "SELECT s.organization_id, s.provider_subject_id, s.actor_subject, s.access_token_ciphertext, s.access_token_iv, s.expires_at, s.last_verified_at, e.status AS identity_status, m.role AS membership_role, m.status AS membership_status, o.status AS organization_status FROM organization_sessions s JOIN organization_external_identities e ON e.provider = s.provider AND e.provider_subject_id = s.provider_subject_id AND e.organization_id = s.organization_id AND e.subject_id = s.actor_subject JOIN organization_memberships m ON m.organization_id = s.organization_id AND m.subject_id = s.actor_subject JOIN organizations o ON o.id = s.organization_id WHERE s.session_hash = ? AND s.provider = 'github' AND s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP LIMIT 1"
    ).bind(sessionHash).first();
    if (!session || session.identity_status !== "active" || session.membership_status !== "active" || session.organization_status !== "active" || session.membership_role !== "owner" || session.organization_id !== WORKSPACE_ID) return null;
    const lastVerifiedAt = session.last_verified_at ? Date.parse(session.last_verified_at.replace(" ", "T") + (session.last_verified_at.includes("Z") ? "" : "Z")) : 0;
    if (!Number.isFinite(lastVerifiedAt) || Date.now() - lastVerifiedAt > MEMBERSHIP_RECHECK_MS) {
      const token = await decryptAccessToken(session.access_token_ciphertext, session.access_token_iv, config.clientSecret);
      try {
        const verifiedUser = await verifyGitHubOrganizationOwner(token);
        if (String(verifiedUser.id) !== session.provider_subject_id) {
          throw new Error("github_identity_not_authorized");
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : "";
        if (reason === "github_identity_not_owner" || reason === "github_identity_not_authorized") {
          await env.DB.prepare(
            "UPDATE organization_external_identities SET status = 'revoked', updated_at = CURRENT_TIMESTAMP WHERE provider = 'github' AND provider_subject_id = ?"
          ).bind(session.provider_subject_id).run();
          await env.DB.prepare(
            "UPDATE organization_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE session_hash = ? AND revoked_at IS NULL"
          ).bind(sessionHash).run();
        }
        return null;
      }
      await env.DB.prepare(
        "UPDATE organization_sessions SET last_verified_at = CURRENT_TIMESTAMP WHERE session_hash = ? AND revoked_at IS NULL"
      ).bind(sessionHash).run();
      await env.DB.prepare(
        "UPDATE organization_external_identities SET verified_at = CURRENT_TIMESTAMP WHERE provider = 'github' AND provider_subject_id = ? AND status = 'active'"
      ).bind(session.provider_subject_id).run();
    }
    return {
      workspaceId: WORKSPACE_ID,
      actorSubject: session.actor_subject,
      provider: "github",
      role: "owner"
    };
  } catch {
    return null;
  }
}
__name(authenticateGitHubSession, "authenticateGitHubSession");
var CLOUDFLARE_MEMBERSHIP_RECHECK_MS = 60 * 1e3;
var hasFreshCloudflareMembershipVerification = /* @__PURE__ */ __name((value) => {
  if (!value) return false;
  const timestamp = Date.parse(value.includes("T") ? value : value.replace(" ", "T") + "Z");
  const age = Date.now() - timestamp;
  return Number.isFinite(timestamp) && age >= 0 && age < CLOUDFLARE_MEMBERSHIP_RECHECK_MS;
}, "hasFreshCloudflareMembershipVerification");
async function resolveCloudflareAccessWorkspaceIdentity(env, identity) {
  const subject = identity.sub.trim();
  const email = typeof identity.email === "string" ? identity.email.trim().toLowerCase() : "";
  if (!subject || subject.length > 255 || !email) return null;
  try {
    const organization = await env.DB.prepare("SELECT id, status FROM organizations WHERE id = ? LIMIT 1").bind(WORKSPACE_ID).first();
    if (!organization || organization.status !== "active") return null;
    const externalIdentity = await env.DB.prepare(
      "SELECT subject_id, status, verified_at FROM organization_external_identities WHERE organization_id = ? AND provider = 'cloudflare_access' AND provider_subject_id = ? LIMIT 1"
    ).bind(WORKSPACE_ID, subject).first();
    if (externalIdentity && (externalIdentity.subject_id !== subject || externalIdentity.status !== "active")) return null;
    const currentMembership = await env.DB.prepare(
      "SELECT role, status FROM organization_memberships WHERE organization_id = ? AND subject_id = ? LIMIT 1"
    ).bind(WORKSPACE_ID, subject).first();
    if (currentMembership && currentMembership.status !== "active") return null;
    if (!externalIdentity || !hasFreshCloudflareMembershipVerification(externalIdentity.verified_at)) {
      const verification = await verifyCloudflareAccountMembership(env, email);
      if (verification.status !== "active") return null;
      if (!externalIdentity) {
        await env.DB.batch([
          env.DB.prepare("INSERT INTO organization_memberships (organization_id, subject_id, role, status, joined_at) VALUES (?, ?, 'viewer', 'active', CURRENT_TIMESTAMP) ON CONFLICT(organization_id, subject_id) DO NOTHING").bind(WORKSPACE_ID, subject),
          env.DB.prepare("INSERT INTO organization_external_identities (organization_id, provider, provider_subject_id, subject_id, status, verified_at) SELECT ?, 'cloudflare_access', ?, ?, 'active', CURRENT_TIMESTAMP WHERE EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = ? AND subject_id = ? AND status = 'active') ON CONFLICT(provider, provider_subject_id) DO NOTHING").bind(WORKSPACE_ID, subject, subject, WORKSPACE_ID, subject),
          env.DB.prepare("INSERT INTO organization_audit_events (id, organization_id, actor_subject, event_type, target_subject, details_json) SELECT ?, ?, ?, 'organization.membership.cloudflare_account_member_verified', ?, ? WHERE EXISTS (SELECT 1 FROM organization_external_identities WHERE organization_id = ? AND provider = 'cloudflare_access' AND provider_subject_id = ? AND subject_id = ? AND status = 'active') AND EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = ? AND subject_id = ? AND role = 'owner' AND status = 'active')").bind(crypto.randomUUID(), WORKSPACE_ID, subject, subject, JSON.stringify({ provider: "cloudflare_access", account_member_id: verification.member.membershipId, cloudflare_user_id: verification.member.userId }), WORKSPACE_ID, subject, subject)
        ]);
      } else {
        const refreshed = await env.DB.prepare("UPDATE organization_external_identities SET verified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE organization_id = ? AND provider = 'cloudflare_access' AND provider_subject_id = ? AND subject_id = ? AND status = 'active'").bind(WORKSPACE_ID, subject, subject).run();
        if (Number(refreshed.meta?.changes ?? 0) !== 1) return null;
      }
    }
    const linked = await env.DB.prepare("SELECT e.subject_id, e.status AS identity_status, m.role, m.status AS membership_status FROM organization_external_identities e JOIN organization_memberships m ON m.organization_id = e.organization_id AND m.subject_id = e.subject_id WHERE e.organization_id = ? AND e.provider = 'cloudflare_access' AND e.provider_subject_id = ? LIMIT 1").bind(WORKSPACE_ID, subject).first();
    if (!linked || linked.subject_id !== subject || linked.identity_status !== "active" || linked.membership_status !== "active" || !["owner", "administrator", "operator", "viewer"].includes(linked.role)) return null;
    return {
      workspaceId: WORKSPACE_ID,
      actorSubject: subject,
      provider: "cloudflare_access",
      role: linked.role,
      email,
      ...identity.name ? { name: identity.name } : {}
    };
  } catch {
    return null;
  }
}
__name(resolveCloudflareAccessWorkspaceIdentity, "resolveCloudflareAccessWorkspaceIdentity");
async function linkCloudflareAccessWorkspaceIdentity(env, accessIdentity, verifiedGithubIdentity) {
  const subject = accessIdentity.sub.trim();
  const email = typeof accessIdentity.email === "string" ? accessIdentity.email.trim().toLowerCase() : "";
  if (!subject || subject.length > 255 || !email || verifiedGithubIdentity.provider !== "github" || verifiedGithubIdentity.workspaceId !== WORKSPACE_ID || verifiedGithubIdentity.role !== "owner" || !/^github:\d{1,20}$/.test(verifiedGithubIdentity.actorSubject)) return null;
  try {
    const organization = await env.DB.prepare("SELECT id, status FROM organizations WHERE id = ? LIMIT 1").bind(WORKSPACE_ID).first();
    if (!organization || organization.status !== "active") return null;
    const owner = await env.DB.prepare("SELECT role, status FROM organization_memberships WHERE organization_id = ? AND subject_id = ? LIMIT 1").bind(WORKSPACE_ID, verifiedGithubIdentity.actorSubject).first();
    if (!owner || owner.role !== "owner" || owner.status !== "active") return null;
    const mapped = await env.DB.prepare("SELECT subject_id, status, verified_at FROM organization_external_identities WHERE organization_id = ? AND provider = 'cloudflare_access' AND provider_subject_id = ? LIMIT 1").bind(WORKSPACE_ID, subject).first();
    if (mapped && (mapped.subject_id !== subject || mapped.status !== "active")) return null;
    const current = await env.DB.prepare("SELECT role, status FROM organization_memberships WHERE organization_id = ? AND subject_id = ? LIMIT 1").bind(WORKSPACE_ID, subject).first();
    if (current && current.status !== "active") return null;
    const githubSession = await env.DB.prepare(
      "SELECT s.access_token_ciphertext, s.access_token_iv FROM organization_sessions s JOIN organization_memberships m ON m.organization_id = s.organization_id AND m.subject_id = s.actor_subject JOIN organizations o ON o.id = s.organization_id WHERE s.organization_id = ? AND s.provider = 'github' AND s.actor_subject = ? AND s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP AND m.role = 'owner' AND m.status = 'active' AND o.status = 'active' LIMIT 1"
    ).bind(WORKSPACE_ID, verifiedGithubIdentity.actorSubject).first();
    const config = getOAuthConfig(env);
    if (!githubSession || !config) return null;
    const githubToken = await decryptAccessToken(githubSession.access_token_ciphertext, githubSession.access_token_iv, config.clientSecret);
    const githubEmails = await requestGitHubJson("https://api.github.com/user/emails", githubToken);
    const verifiedPrimaryEmail = Array.isArray(githubEmails) ? githubEmails.find((entry) => entry.primary === true && entry.verified === true && typeof entry.email === "string") : void 0;
    if (!verifiedPrimaryEmail || verifiedPrimaryEmail.email.trim().toLowerCase() !== email) return null;
    if (!mapped || !hasFreshCloudflareMembershipVerification(mapped.verified_at)) {
      const verification = await verifyCloudflareAccountMembership(env, email);
      if (verification.status !== "active") return null;
    }
    const results = await env.DB.batch([
      env.DB.prepare("INSERT INTO organization_memberships (organization_id, subject_id, role, status, joined_at) SELECT ?, ?, 'viewer', 'active', CURRENT_TIMESTAMP WHERE EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = ? AND subject_id = ? AND role = 'owner' AND status = 'active') ON CONFLICT(organization_id, subject_id) DO NOTHING").bind(WORKSPACE_ID, subject, WORKSPACE_ID, verifiedGithubIdentity.actorSubject),
      env.DB.prepare("INSERT INTO organization_external_identities (organization_id, provider, provider_subject_id, subject_id, status, verified_at) SELECT ?, 'cloudflare_access', ?, ?, 'active', CURRENT_TIMESTAMP WHERE EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = ? AND subject_id = ? AND status = 'active') AND EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = ? AND subject_id = ? AND role = 'owner' AND status = 'active') ON CONFLICT(provider, provider_subject_id) DO UPDATE SET verified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE organization_external_identities.organization_id = excluded.organization_id AND organization_external_identities.subject_id = excluded.subject_id AND organization_external_identities.status = 'active'").bind(WORKSPACE_ID, subject, subject, WORKSPACE_ID, subject, WORKSPACE_ID, verifiedGithubIdentity.actorSubject),
      env.DB.prepare("INSERT INTO organization_audit_events (id, organization_id, actor_subject, event_type, target_subject, details_json) SELECT ?, ?, ?, 'organization.identity.cloudflare_owner_linked', ?, ? WHERE EXISTS (SELECT 1 FROM organization_external_identities WHERE organization_id = ? AND provider = 'cloudflare_access' AND provider_subject_id = ? AND subject_id = ? AND status = 'active')").bind(crypto.randomUUID(), WORKSPACE_ID, verifiedGithubIdentity.actorSubject, subject, JSON.stringify({ provider: "cloudflare_access", verified_by: "github_organization_owner" }), WORKSPACE_ID, subject, subject, WORKSPACE_ID, verifiedGithubIdentity.actorSubject)
    ]);
    if (Number(results[1]?.meta?.changes ?? 0) !== 1 || Number(results[2]?.meta?.changes ?? 0) !== 1) return null;
    const linked = await env.DB.prepare("SELECT e.subject_id, e.status AS identity_status, m.role, m.status AS membership_status FROM organization_external_identities e JOIN organization_memberships m ON m.organization_id = e.organization_id AND m.subject_id = e.subject_id WHERE e.organization_id = ? AND e.provider = 'cloudflare_access' AND e.provider_subject_id = ? LIMIT 1").bind(WORKSPACE_ID, subject).first();
    if (!linked || linked.subject_id !== subject || linked.identity_status !== "active" || linked.membership_status !== "active" || !["owner", "administrator", "operator", "viewer"].includes(linked.role)) return null;
    return {
      workspaceId: WORKSPACE_ID,
      actorSubject: subject,
      provider: "cloudflare_access",
      role: linked.role,
      email,
      ...accessIdentity.name ? { name: accessIdentity.name } : {}
    };
  } catch {
    return null;
  }
}
__name(linkCloudflareAccessWorkspaceIdentity, "linkCloudflareAccessWorkspaceIdentity");

// src/cloudflare-access-session.ts
var APP_ORIGIN2 = "https://xuq-central-command-center.xuq-official.workers.dev";
var COOKIE_NAME = "xuq_cloudflare_session";
var SESSION_TTL_SECONDS2 = 30 * 60;
var MEMBERSHIP_RECHECK_MS2 = 60 * 1e3;
var encoder2 = new TextEncoder();
var validEmail3 = /* @__PURE__ */ __name((value) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), "validEmail");
var base64UrlEncode2 = /* @__PURE__ */ __name((value) => {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}, "base64UrlEncode");
var sha256Hex3 = /* @__PURE__ */ __name(async (value) => {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder2.encode(value)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}, "sha256Hex");
var cookieValue2 = /* @__PURE__ */ __name((request4, name = COOKIE_NAME) => {
  const header = request4.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator >= 0 && part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }
  return null;
}, "cookieValue");
async function createCloudflareAccessSession(env, identity) {
  const sessionId = base64UrlEncode2(crypto.getRandomValues(new Uint8Array(32)));
  const sessionHash = await sha256Hex3(sessionId);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS2 * 1e3).toISOString().slice(0, 19).replace("T", " ");
  const candidateEmail = typeof identity.email === "string" ? identity.email.trim().toLowerCase() : "";
  const authenticatedEmail = validEmail3(candidateEmail) ? candidateEmail : null;
  await env.DB.prepare(
    "INSERT INTO cloudflare_access_sessions (session_hash, organization_id, actor_subject, expires_at, authenticated_email) VALUES (?, ?, ?, ?, ?)"
  ).bind(sessionHash, identity.workspaceId, identity.actorSubject, expiresAt, authenticatedEmail).run();
  const headers = new Headers({
    Location: APP_ORIGIN2 + "/",
    "Cache-Control": "no-store",
    Pragma: "no-cache",
    "Set-Cookie": `${COOKIE_NAME}=${sessionId}; Path=/; Max-Age=${SESSION_TTL_SECONDS2}; HttpOnly; Secure; SameSite=Lax`
  });
  return new Response(null, { status: 303, headers });
}
__name(createCloudflareAccessSession, "createCloudflareAccessSession");
async function authenticateCloudflareAccessSession(request4, env) {
  const sessionId = cookieValue2(request4);
  if (!sessionId || !/^[A-Za-z0-9_-]{40,64}$/.test(sessionId)) return null;
  try {
    const sessionHash = await sha256Hex3(sessionId);
    const row = await env.DB.prepare(
      "SELECT s.organization_id, s.actor_subject, s.authenticated_email, m.role, m.status AS membership_status, e.status AS identity_status, e.verified_at AS identity_verified_at, o.status AS organization_status FROM cloudflare_access_sessions s JOIN organization_memberships m ON m.organization_id = s.organization_id AND m.subject_id = s.actor_subject JOIN organization_external_identities e ON e.organization_id = s.organization_id AND e.provider = 'cloudflare_access' AND e.provider_subject_id = s.actor_subject AND e.subject_id = s.actor_subject JOIN organizations o ON o.id = s.organization_id WHERE s.session_hash = ? AND s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP LIMIT 1"
    ).bind(sessionHash).first();
    if (!row || row.organization_id !== "xuq-central-command-center" || row.organization_status !== "active" || row.identity_status !== "active" || row.membership_status !== "active" || !["owner", "administrator", "operator", "viewer"].includes(row.role)) return null;
    if (!row.authenticated_email || !validEmail3(row.authenticated_email)) return null;
    const verifiedAt = row.identity_verified_at ? Date.parse(row.identity_verified_at.includes("T") ? row.identity_verified_at : row.identity_verified_at.replace(" ", "T") + "Z") : Number.NaN;
    const verificationAge = Date.now() - verifiedAt;
    if (!Number.isFinite(verifiedAt) || verificationAge < 0 || verificationAge >= MEMBERSHIP_RECHECK_MS2) {
      const membership = await verifyCloudflareAccountMembership(env, row.authenticated_email);
      if (membership.status !== "active") {
        if (membership.status === "not_member") {
          await env.DB.batch([
            env.DB.prepare("UPDATE cloudflare_access_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE session_hash = ? AND revoked_at IS NULL").bind(sessionHash),
            env.DB.prepare("INSERT INTO organization_audit_events (id, organization_id, actor_subject, event_type, target_subject, details_json) SELECT ?, ?, ?, 'organization.membership.cloudflare_account_member_removed', ?, ? WHERE changes() = 1").bind(crypto.randomUUID(), row.organization_id, row.actor_subject, row.actor_subject, JSON.stringify({ provider: "cloudflare_access", reason: "account_membership_not_found" })),
            // Invalidate the short membership cache so an immediate re-login cannot reuse stale approval.
            env.DB.prepare("UPDATE organization_external_identities SET verified_at = datetime('now', '-2 minutes'), updated_at = CURRENT_TIMESTAMP WHERE organization_id = ? AND provider = 'cloudflare_access' AND provider_subject_id = ? AND subject_id = ? AND status = 'active'").bind(row.organization_id, row.actor_subject, row.actor_subject)
          ]);
        }
        return null;
      }
      const refreshed = await env.DB.prepare("UPDATE organization_external_identities SET verified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE organization_id = ? AND provider = 'cloudflare_access' AND provider_subject_id = ? AND subject_id = ? AND status = 'active'").bind(row.organization_id, row.actor_subject, row.actor_subject).run();
      if (Number(refreshed.meta?.changes ?? 0) !== 1) return null;
    }
    return {
      workspaceId: row.organization_id,
      actorSubject: row.actor_subject,
      provider: "cloudflare_access",
      role: row.role,
      ...row.authenticated_email && validEmail3(row.authenticated_email) ? { email: row.authenticated_email } : {}
    };
  } catch {
    return null;
  }
}
__name(authenticateCloudflareAccessSession, "authenticateCloudflareAccessSession");
async function handleWorkspaceLogout(request4, env) {
  if (request4.method !== "POST") {
    return Response.json({ error: "Method not allowed." }, { status: 405, headers: { "Cache-Control": "no-store" } });
  }
  const url = new URL(request4.url);
  if (request4.headers.get("Origin") !== url.origin) {
    return Response.json({ error: "Same-origin logout is required." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const sessionId = cookieValue2(request4);
  const githubSessionId = cookieValue2(request4, "xuq_session");
  try {
    if (sessionId) {
      const sessionHash = await sha256Hex3(sessionId);
      await env.DB.prepare(
        "UPDATE cloudflare_access_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE session_hash = ? AND revoked_at IS NULL"
      ).bind(sessionHash).run();
    }
    if (githubSessionId && /^[A-Za-z0-9_-]{40,64}$/.test(githubSessionId)) {
      const githubHash = await sha256Hex3(githubSessionId);
      await env.DB.prepare(
        "UPDATE organization_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE session_hash = ? AND revoked_at IS NULL"
      ).bind(githubHash).run();
    }
  } catch {
    return Response.json({ error: "The sign-out service is temporarily unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const headers = new Headers({
    Location: APP_ORIGIN2 + "/",
    "Cache-Control": "no-store",
    Pragma: "no-cache"
  });
  headers.append("Set-Cookie", `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
  headers.append("Set-Cookie", "xuq_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
  return new Response(null, { status: 303, headers });
}
__name(handleWorkspaceLogout, "handleWorkspaceLogout");

// src/db.ts
async function listProjects(env, ownerId) {
  const projects = await env.DB.prepare(
    "SELECT id, name, description, notes, icon, color, kind, parent_id, status, sort_order, created_at, updated_at FROM projects WHERE owner_id = ? ORDER BY sort_order, name"
  ).bind(ownerId).all();
  const shortcuts = await env.DB.prepare(
    "SELECT s.id, s.project_id, s.title, s.url, s.category, s.description, s.environment, s.provider, s.favorite, s.sort_order, s.created_at, s.updated_at FROM shortcuts s JOIN projects p ON p.id = s.project_id WHERE p.owner_id = ? ORDER BY s.sort_order, s.title"
  ).bind(ownerId).all();
  const byProject = /* @__PURE__ */ new Map();
  for (const shortcut of shortcuts.results) {
    const items = byProject.get(shortcut.project_id) ?? [];
    items.push(shortcut);
    byProject.set(shortcut.project_id, items);
  }
  return projects.results.map((project) => ({ ...project, shortcuts: byProject.get(project.id) ?? [] }));
}
__name(listProjects, "listProjects");
async function ownsProject(env, ownerId, projectId) {
  const row = await env.DB.prepare("SELECT id FROM projects WHERE id = ? AND owner_id = ?").bind(projectId, ownerId).first();
  return Boolean(row);
}
__name(ownsProject, "ownsProject");

// src/integrations/registry.ts
var PROVIDERS = [
  {
    key: "github",
    name: "GitHub",
    description: "Source control organization and repository inventory.",
    resourceTypes: ["organization", "repository"],
    connectionMode: "installation",
    implementationStatus: "read_only"
  },
  {
    key: "cloudflare",
    name: "Cloudflare",
    description: "Cloudflare Workers, D1 databases, R2 buckets, and Workers KV namespace inventory.",
    resourceTypes: ["worker", "d1_database", "r2_bucket", "kv_namespace"],
    connectionMode: "api_token",
    implementationStatus: "read_only"
  },
  {
    key: "supabase",
    name: "Supabase",
    description: "Supabase organization and project inventory.",
    resourceTypes: ["organization", "project"],
    connectionMode: "api_token",
    implementationStatus: "read_only"
  },
  {
    key: "vercel",
    name: "Vercel",
    description: "Vercel team, personal account, and project inventory.",
    resourceTypes: ["team", "user", "project"],
    connectionMode: "api_token",
    implementationStatus: "read_only"
  }
];
var listProviderDefinitions = /* @__PURE__ */ __name(() => PROVIDERS, "listProviderDefinitions");
var getProviderDefinition = /* @__PURE__ */ __name((key) => PROVIDERS.find((provider) => provider.key === key), "getProviderDefinition");

// src/integrations/credential-vault.ts
var LEGACY_KEY_VERSION = 1;
var SUPPORTED_KEY_VERSIONS = [1, 2];
var ALGORITHM = "AES-256-GCM";
var MAX_CREDENTIAL_BYTES = 16384;
var toArrayBuffer2 = /* @__PURE__ */ __name((bytes) => {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}, "toArrayBuffer");
var decodeBase64Url2 = /* @__PURE__ */ __name((value) => {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) {
    throw new Error("Credential encoding is invalid.");
  }
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}, "decodeBase64Url");
var encodeBase64Url = /* @__PURE__ */ __name((bytes) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}, "encodeBase64Url");
var activeKeyVersion = /* @__PURE__ */ __name((env) => {
  const configured = env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY_VERSION;
  if (configured === void 0 || configured === "") return LEGACY_KEY_VERSION;
  if (configured === "1") return 1;
  if (configured === "2") return 2;
  throw new Error("Credential vault key version is invalid.");
}, "activeKeyVersion");
var loadVaultKey = /* @__PURE__ */ __name(async (env, version, usage) => {
  const encoded = version === 1 ? env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY_V1?.trim() || env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY?.trim() : env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY_V2?.trim();
  if (!encoded) throw new Error(`Provider credential vault key version ${version} is not configured.`);
  const raw = decodeBase64Url2(encoded);
  if (raw.byteLength !== 32) throw new Error("Credential vault key is invalid.");
  return crypto.subtle.importKey("raw", toArrayBuffer2(raw), { name: "AES-GCM" }, false, usage);
}, "loadVaultKey");
var associatedData = /* @__PURE__ */ __name((ownerId, connectionId, keyVersion, scope = "provider-credential") => toArrayBuffer2(new TextEncoder().encode(JSON.stringify([
  "xuq-central-command-center",
  scope,
  keyVersion,
  ownerId,
  connectionId
]))), "associatedData");
var encryptForVersion = /* @__PURE__ */ __name(async (env, ownerId, connectionId, credentialPayload, keyVersion, scope) => {
  const key = await loadVaultKey(env, keyVersion, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({
    name: "AES-GCM",
    iv: toArrayBuffer2(iv),
    additionalData: associatedData(ownerId, connectionId, keyVersion, scope),
    tagLength: 128
  }, key, toArrayBuffer2(new TextEncoder().encode(credentialPayload)));
  return {
    ciphertext_b64: encodeBase64Url(new Uint8Array(ciphertext)),
    iv_b64: encodeBase64Url(iv),
    algorithm: ALGORITHM,
    key_version: keyVersion
  };
}, "encryptForVersion");
async function encryptProviderCredential(env, ownerId, connectionId, credentialPayload, scope = "provider-credential") {
  if (!ownerId || !connectionId) throw new Error("Credential owner and connection are required.");
  if (!credentialPayload || new TextEncoder().encode(credentialPayload).byteLength > MAX_CREDENTIAL_BYTES) {
    throw new Error("Provider credential payload is invalid or too large.");
  }
  return encryptForVersion(env, ownerId, connectionId, credentialPayload, activeKeyVersion(env), scope);
}
__name(encryptProviderCredential, "encryptProviderCredential");
async function decryptProviderCredential(env, record, scope = "provider-credential") {
  if (record.algorithm !== ALGORITHM || !SUPPORTED_KEY_VERSIONS.includes(record.key_version)) {
    throw new Error("Provider credential uses an unsupported encryption version.");
  }
  const keyVersion = record.key_version;
  const iv = decodeBase64Url2(record.iv_b64);
  if (iv.byteLength !== 12) throw new Error("Provider credential record is invalid.");
  const ciphertext = decodeBase64Url2(record.ciphertext_b64);
  if (ciphertext.byteLength < 17 || ciphertext.byteLength > MAX_CREDENTIAL_BYTES + 16) {
    throw new Error("Provider credential record is invalid.");
  }
  const key = await loadVaultKey(env, keyVersion, ["decrypt"]);
  try {
    const plaintext = await crypto.subtle.decrypt({
      name: "AES-GCM",
      iv: toArrayBuffer2(iv),
      additionalData: associatedData(record.owner_id, record.connection_id, keyVersion, scope),
      tagLength: 128
    }, key, toArrayBuffer2(ciphertext));
    return new TextDecoder().decode(plaintext);
  } catch {
    throw new Error("Provider credential could not be decrypted.");
  }
}
__name(decryptProviderCredential, "decryptProviderCredential");
async function storeProviderCredential(env, ownerId, connectionId, credentialPayload) {
  const connection = await env.DB.prepare(
    "SELECT id, provider_key FROM provider_connections WHERE id = ? AND owner_id = ?"
  ).bind(connectionId, ownerId).first();
  if (!connection) throw new Error("Provider connection not found.");
  const encrypted = await encryptProviderCredential(env, ownerId, connectionId, credentialPayload);
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO provider_credentials (id, owner_id, connection_id, ciphertext_b64, iv_b64, algorithm, key_version) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(owner_id, connection_id) DO UPDATE SET ciphertext_b64 = excluded.ciphertext_b64, iv_b64 = excluded.iv_b64, algorithm = excluded.algorithm, key_version = excluded.key_version, updated_at = CURRENT_TIMESTAMP"
    ).bind(id, ownerId, connectionId, encrypted.ciphertext_b64, encrypted.iv_b64, encrypted.algorithm, encrypted.key_version),
    env.DB.prepare(
      "UPDATE provider_connections SET credential_ref = (SELECT id FROM provider_credentials WHERE owner_id = ? AND connection_id = ?), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?"
    ).bind(ownerId, connectionId, connectionId, ownerId),
    env.DB.prepare(
      "INSERT INTO audit_events (id, owner_id, actor_id, action, target_type, target_id, provider_key, result, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), ownerId, ownerId, "provider.credential.store", "provider_connection", connectionId, connection.provider_key, "succeeded", JSON.stringify({ algorithm: ALGORITHM, key_version: encrypted.key_version }))
  ]);
  const stored = await env.DB.prepare(
    "SELECT id FROM provider_credentials WHERE owner_id = ? AND connection_id = ?"
  ).bind(ownerId, connectionId).first();
  if (!stored) throw new Error("Provider credential could not be stored.");
  return stored.id;
}
__name(storeProviderCredential, "storeProviderCredential");
async function loadProviderCredential(env, ownerId, connectionId) {
  const record = await env.DB.prepare(
    "SELECT id, owner_id, connection_id, ciphertext_b64, iv_b64, algorithm, key_version FROM provider_credentials WHERE owner_id = ? AND connection_id = ?"
  ).bind(ownerId, connectionId).first();
  return record ? decryptProviderCredential(env, record) : null;
}
__name(loadProviderCredential, "loadProviderCredential");
async function deleteProviderCredential(env, ownerId, connectionId) {
  const connection = await env.DB.prepare(
    "SELECT provider_key FROM provider_connections WHERE id = ? AND owner_id = ?"
  ).bind(connectionId, ownerId).first();
  if (!connection) return;
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM provider_credentials WHERE owner_id = ? AND connection_id = ?"
    ).bind(ownerId, connectionId),
    env.DB.prepare(
      "INSERT INTO audit_events (id, owner_id, actor_id, action, target_type, target_id, provider_key, result, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), ownerId, ownerId, "provider.credential.delete", "provider_connection", connectionId, connection.provider_key, "succeeded", JSON.stringify({ storage: "encrypted_credential_removed" }))
  ]);
}
__name(deleteProviderCredential, "deleteProviderCredential");
async function encryptMCPServerCredential(env, ownerId, serverId, credentialPayload) {
  return encryptProviderCredential(env, ownerId, serverId, credentialPayload, "mcp-server-credential");
}
__name(encryptMCPServerCredential, "encryptMCPServerCredential");
async function getCredentialVaultStatus(env, ownerId) {
  if (!ownerId || ownerId.length > 255) throw new Error("Credential vault owner is invalid.");
  let activeVersion = null;
  try {
    activeVersion = activeKeyVersion(env);
  } catch {
    activeVersion = null;
  }
  const inspectKey = /* @__PURE__ */ __name((version) => {
    const encoded = version === 1 ? env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY_V1?.trim() || env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY?.trim() : env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY_V2?.trim();
    if (!encoded) return "missing";
    try {
      if (decodeBase64Url2(encoded).byteLength !== 32) return "invalid";
      return "ready";
    } catch {
      return "invalid";
    }
  }, "inspectKey");
  const keyV1Status = inspectKey(1);
  const keyV2Status = inspectKey(2);
  const activeKeyStatus = activeVersion === 1 ? keyV1Status : activeVersion === 2 ? keyV2Status : "invalid";
  const [provider, aiProvider, mcp] = await Promise.all([
    env.DB.prepare(
      "SELECT key_version, COUNT(*) AS total FROM provider_credentials WHERE owner_id = ? GROUP BY key_version ORDER BY key_version"
    ).bind(ownerId).all(),
    env.DB.prepare(
      "SELECT key_version, COUNT(*) AS total FROM ai_provider_credentials WHERE owner_id = ? GROUP BY key_version ORDER BY key_version"
    ).bind(ownerId).all(),
    env.DB.prepare(
      "SELECT key_version, COUNT(*) AS total FROM mcp_server_credentials WHERE owner_id = ? GROUP BY key_version ORDER BY key_version"
    ).bind(ownerId).all()
  ]);
  const normalize = /* @__PURE__ */ __name((rows) => rows.map((row) => ({ key_version: Number(row.key_version), count: Number(row.total) })), "normalize");
  const records = {
    provider: normalize(provider.results),
    ai_provider: normalize(aiProvider.results),
    mcp: normalize(mcp.results)
  };
  const all = [...records.provider, ...records.ai_provider, ...records.mcp];
  const totalCredentials = all.reduce((sum, item) => sum + item.count, 0);
  const rotationRequired = activeVersion === null ? totalCredentials : all.filter((item) => item.key_version !== activeVersion).reduce((sum, item) => sum + item.count, 0);
  const keyStatusForVersion = /* @__PURE__ */ __name((version) => version === 1 ? keyV1Status : version === 2 ? keyV2Status : "invalid", "keyStatusForVersion");
  const unavailableCredentialCount = all.filter((item) => keyStatusForVersion(item.key_version) !== "ready").reduce((sum, item) => sum + item.count, 0);
  let configurationStatus = "ready";
  if (activeVersion === null || activeKeyStatus === "invalid") {
    configurationStatus = "invalid";
  } else if (activeKeyStatus === "missing") {
    configurationStatus = "missing_active_key";
  } else if (unavailableCredentialCount > 0) {
    configurationStatus = "missing_credential_key";
  }
  return {
    algorithm: ALGORITHM,
    active_key_version: activeVersion,
    configuration_status: configurationStatus,
    key_configuration: {
      version_1_configured: keyV1Status === "ready",
      version_2_configured: keyV2Status === "ready",
      version_1_status: keyV1Status,
      version_2_status: keyV2Status,
      active_key_configured: activeKeyStatus === "ready"
    },
    credential_counts: records,
    total_credentials: totalCredentials,
    rotation_required_count: rotationRequired,
    unavailable_credential_count: unavailableCredentialCount,
    rotation_execution_enabled: false
  };
}
__name(getCredentialVaultStatus, "getCredentialVaultStatus");

// src/integrations/cloudflare-adapter.ts
var API = "https://api.cloudflare.com/client/v4";
var PAGE_SIZE2 = 50;
var MAX_ACCOUNT_PAGES = 1e3;
var safeJson = /* @__PURE__ */ __name(async (response) => {
  if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? "cloudflare_authorization_failed" : "cloudflare_request_failed");
  const body = await response.json();
  if (body.success !== true || body.result === void 0) {
    const code = body.errors?.[0]?.code;
    throw new Error(code === 1e4 ? "cloudflare_authorization_failed" : "cloudflare_response_invalid");
  }
  return body;
}, "safeJson");
var request = /* @__PURE__ */ __name(async (token, path) => {
  const response = await fetch(API + path, {
    method: "GET",
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
    signal: AbortSignal.timeout(12e3)
  });
  return safeJson(response);
}, "request");
async function verifyCloudflareToken(tokenValue, includeAccounts = true) {
  const token = typeof tokenValue === "string" ? tokenValue.trim() : "";
  if (token.length < 20 || token.length > 4096 || /\s/.test(token)) {
    throw new Error("cloudflare_token_invalid");
  }
  const verification = await request(token, "/user/tokens/verify");
  if (verification.result?.status !== "active" || !verification.result.id) {
    throw new Error("cloudflare_token_inactive");
  }
  if (!includeAccounts) return { tokenId: verification.result.id.slice(0, 128), accounts: [] };
  const firstPage = await request(token, "/accounts?per_page=" + PAGE_SIZE2 + "&page=1");
  const totalPages = Number(firstPage.result_info?.total_pages ?? 1);
  if (!Number.isSafeInteger(totalPages) || totalPages < 1 || totalPages > MAX_ACCOUNT_PAGES) {
    throw new Error("cloudflare_account_pagination_invalid");
  }
  const pages = [firstPage];
  for (let page = 2; page <= totalPages; page++) {
    pages.push(await request(token, "/accounts?per_page=" + PAGE_SIZE2 + "&page=" + page));
  }
  const normalized = pages.flatMap((response) => Array.isArray(response.result) ? response.result : []).filter((account) => typeof account?.id === "string" && typeof account?.name === "string").map((account) => ({ id: account.id.slice(0, 128), name: account.name.slice(0, 120) }));
  return { tokenId: verification.result.id.slice(0, 128), accounts: normalized };
}
__name(verifyCloudflareToken, "verifyCloudflareToken");
async function discoverCloudflareResources(tokenValue, accountId, resourceType, cursor) {
  const token = typeof tokenValue === "string" ? tokenValue : "";
  if (!token || !/^[A-Za-z0-9_-]{1,128}$/.test(accountId)) throw new Error("cloudflare_connection_invalid");
  const isR2 = resourceType === "r2_bucket";
  const isKV = resourceType === "kv_namespace";
  if (isR2) {
    if (cursor !== null && (!cursor.startsWith("r2:") || cursor.length > 2050 || /[\u0000-\u001f]/.test(cursor))) {
      throw new Error("cloudflare_cursor_invalid");
    }
  } else if (cursor !== null && !/^\d{1,6}$/.test(cursor)) {
    throw new Error("cloudflare_cursor_invalid");
  }
  const page = cursor === null || isR2 ? 1 : Number(cursor);
  if (!isR2 && (!Number.isSafeInteger(page) || page < 1 || page > 1e4)) throw new Error("cloudflare_cursor_invalid");
  let path;
  if (resourceType === "worker") path = `/accounts/${encodeURIComponent(accountId)}/workers/scripts?page=${page}&per_page=${PAGE_SIZE2}`;
  else if (resourceType === "d1_database") path = `/accounts/${encodeURIComponent(accountId)}/d1/database?page=${page}&per_page=${PAGE_SIZE2}`;
  else if (isKV) path = `/accounts/${encodeURIComponent(accountId)}/storage/kv/namespaces?page=${page}&per_page=${PAGE_SIZE2}`;
  else if (isR2) {
    const params = new URLSearchParams();
    params.set("per_page", String(PAGE_SIZE2));
    if (cursor) params.set("cursor", cursor.slice(3));
    path = `/accounts/${encodeURIComponent(accountId)}/r2/buckets?${params.toString()}`;
  } else throw new Error("cloudflare_resource_type_unsupported");
  const envelope = await request(token, path);
  const r2Result = isR2 && typeof envelope.result === "object" && envelope.result !== null ? envelope.result : null;
  const rows = isR2 ? Array.isArray(r2Result?.buckets) ? r2Result.buckets : [] : Array.isArray(envelope.result) ? envelope.result : [];
  const resources = rows.slice(0, PAGE_SIZE2).flatMap((row) => {
    if (resourceType === "worker") {
      const name2 = typeof row.id === "string" ? row.id.slice(0, 160) : "";
      if (!name2) return [];
      const observabilityEnabled = typeof row.observability === "object" && row.observability !== null && typeof row.observability.enabled === "boolean" ? row.observability.enabled === true : void 0;
      return [{
        providerKey: "cloudflare",
        resourceType: "worker",
        externalResourceId: name2,
        displayName: name2,
        description: "Cloudflare Worker script",
        canonicalUrl: null,
        environment: "production",
        status: "unknown",
        capabilities: ["read", "inspect"],
        metadata: {
          ...typeof row.created_on === "string" ? { created_on: row.created_on.slice(0, 40) } : {},
          ...typeof row.modified_on === "string" ? { modified_on: row.modified_on.slice(0, 40) } : {},
          ...typeof row.usage_model === "string" ? { usage_model: row.usage_model.slice(0, 40) } : {},
          ...typeof row.compatibility_date === "string" ? { compatibility_date: row.compatibility_date.slice(0, 20) } : {},
          ...Array.isArray(row.compatibility_flags) ? { compatibility_flags: row.compatibility_flags.filter((value) => typeof value === "string").slice(0, 16).map((value) => value.slice(0, 60)).join(",") } : {},
          ...Array.isArray(row.handlers) ? { handlers: row.handlers.filter((value) => typeof value === "string").slice(0, 12).map((value) => value.slice(0, 40)).join(",") } : {},
          ...typeof row.has_assets === "boolean" ? { has_assets: row.has_assets } : {},
          ...typeof row.has_modules === "boolean" ? { has_modules: row.has_modules } : {},
          ...typeof row.logpush === "boolean" ? { logpush: row.logpush } : {},
          ...typeof row.last_deployed_from === "string" ? { last_deployed_from: row.last_deployed_from.slice(0, 40) } : {},
          ...typeof observabilityEnabled === "boolean" ? { observability_enabled: observabilityEnabled } : {}
        }
      }];
    }
    if (isR2) {
      const name2 = typeof row.name === "string" ? row.name.slice(0, 160) : "";
      if (!name2) return [];
      return [{
        providerKey: "cloudflare",
        resourceType: "r2_bucket",
        externalResourceId: name2,
        displayName: name2,
        description: "Cloudflare R2 object-storage bucket",
        canonicalUrl: null,
        environment: "production",
        status: "unknown",
        capabilities: ["read", "inspect"],
        metadata: {
          ...typeof row.creation_date === "string" ? { creation_date: row.creation_date.slice(0, 40) } : {},
          ...typeof row.location === "string" ? { location: row.location.slice(0, 40) } : {},
          ...typeof row.storage_class === "string" ? { storage_class: row.storage_class.slice(0, 40) } : {},
          ...typeof row.jurisdiction === "string" ? { jurisdiction: row.jurisdiction.slice(0, 40) } : {}
        }
      }];
    }
    if (isKV) {
      const id2 = typeof row.id === "string" ? row.id.slice(0, 160) : "";
      const title = typeof row.title === "string" ? row.title.slice(0, 160) : "";
      if (!id2 || !title) return [];
      return [{
        providerKey: "cloudflare",
        resourceType: "kv_namespace",
        externalResourceId: id2,
        displayName: title,
        description: "Cloudflare Workers KV namespace",
        canonicalUrl: null,
        environment: "production",
        status: "unknown",
        capabilities: ["read", "inspect"],
        metadata: {
          ...typeof row.supports_url_encoding === "boolean" ? { supports_url_encoding: row.supports_url_encoding } : {}
        }
      }];
    }
    const id = typeof row.uuid === "string" ? row.uuid.slice(0, 160) : "";
    const name = typeof row.name === "string" ? row.name.slice(0, 160) : "";
    if (!id || !name) return [];
    return [{
      providerKey: "cloudflare",
      resourceType: "d1_database",
      externalResourceId: id,
      displayName: name,
      description: "Cloudflare D1 database",
      canonicalUrl: null,
      environment: "production",
      status: "unknown",
      capabilities: ["read", "inspect"],
      metadata: {
        ...typeof row.version === "string" ? { version: row.version.slice(0, 40) } : {},
        ...typeof row.created_at === "string" ? { created_at: row.created_at.slice(0, 40) } : {},
        ...typeof row.jurisdiction === "string" ? { jurisdiction: row.jurisdiction.slice(0, 40) } : {},
        ...typeof row.num_tables === "number" && Number.isFinite(row.num_tables) ? { num_tables: row.num_tables } : {},
        ...typeof row.file_size === "number" && Number.isFinite(row.file_size) ? { file_size: row.file_size } : {}
      }
    }];
  });
  if (isR2) {
    const next = typeof envelope.result_info?.cursor === "string" && envelope.result_info.cursor.length <= 2048 ? envelope.result_info.cursor : null;
    return { resources, nextCursor: next ? "r2:" + next : null, complete: !next };
  }
  const totalPages = Number(envelope.result_info?.total_pages ?? page);
  const hasMore = Number.isFinite(totalPages) && totalPages > page;
  return { resources, nextCursor: hasMore ? String(page + 1) : null, complete: !hasMore };
}
__name(discoverCloudflareResources, "discoverCloudflareResources");
function createCloudflareAdapter(resolveToken, definition) {
  if (definition.key !== "cloudflare") throw new Error("Cloudflare provider definition is invalid.");
  return {
    definition,
    async checkHealth(context) {
      const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
      try {
        const token = await resolveToken(context);
        if (!token) return { status: "needs_reauthorization", checkedAt, messageCode: "credential_unavailable" };
        await verifyCloudflareToken(token, false);
        return { status: "connected", checkedAt };
      } catch {
        return { status: "needs_reauthorization", checkedAt, messageCode: "provider_verification_failed" };
      }
    },
    async discoverResources(context, resourceType, cursor) {
      const token = await resolveToken(context);
      if (!token) throw new Error("cloudflare_credential_unavailable");
      const page = await discoverCloudflareResources(token, context.externalAccountId, resourceType, cursor);
      return { resources: page.resources, nextCursor: page.nextCursor, complete: page.complete };
    }
  };
}
__name(createCloudflareAdapter, "createCloudflareAdapter");

// src/integrations/github-adapter.ts
var API2 = "https://api.github.com";
var PAGE_SIZE3 = 50;
var ACCEPT = "application/vnd.github+json";
var validOwner = /* @__PURE__ */ __name((value) => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37})$/.test(value), "validOwner");
var pageFromCursor = /* @__PURE__ */ __name((cursor) => {
  if (cursor === null) return 1;
  if (!/^\d{1,6}$/.test(cursor)) throw new Error("github_cursor_invalid");
  const page = Number(cursor);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1e4) throw new Error("github_cursor_invalid");
  return page;
}, "pageFromCursor");
var githubRequest = /* @__PURE__ */ __name(async (token, path, fetcher) => {
  const response = await fetcher(API2 + path, {
    method: "GET",
    headers: {
      Authorization: "Bearer " + token,
      Accept: ACCEPT,
      "X-GitHub-Api-Version": "2022-11-28"
    },
    signal: AbortSignal.timeout(12e3)
  });
  if (response.status === 401 || response.status === 403) throw new Error("github_authorization_failed");
  if (response.status === 404) throw new Error("github_resource_not_found");
  if (response.status === 429 || response.status >= 500) throw new Error("github_provider_unavailable");
  if (!response.ok) throw new Error("github_request_failed");
  const data = await response.json();
  const link = response.headers.get("Link") ?? "";
  const next = link.match(/<https:\/\/api\.github\.com\/[^>]*[?&]page=(\d+)[^>]*>;\s*rel="next"/);
  return { data, nextPage: next ? Number(next[1]) : null };
}, "githubRequest");
function createGitHubAdapter(resolveInstallationToken, definition, fetcher = fetch) {
  if (definition.key !== "github") throw new Error("GitHub provider definition is invalid.");
  return {
    definition,
    async checkHealth(context) {
      const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
      try {
        const token = await resolveInstallationToken(context);
        if (!token) return { status: "needs_reauthorization", checkedAt, messageCode: "credential_unavailable" };
        const { data } = await githubRequest(token, "/orgs/" + encodeURIComponent(context.externalAccountId), fetcher);
        if (!data?.id || !data.login) return { status: "degraded", checkedAt, messageCode: "provider_response_invalid" };
        return { status: "connected", checkedAt };
      } catch (error) {
        const code = error instanceof Error ? error.message : "";
        return {
          status: code === "github_authorization_failed" ? "needs_reauthorization" : "degraded",
          checkedAt,
          messageCode: code === "github_authorization_failed" ? code : "provider_verification_failed"
        };
      }
    },
    async discoverResources(context, resourceType, cursor) {
      const token = await resolveInstallationToken(context);
      if (!token) throw new Error("github_credential_unavailable");
      if (!validOwner(context.externalAccountId)) throw new Error("github_connection_invalid");
      const page = pageFromCursor(cursor);
      if (resourceType === "organization") {
        if (page !== 1) return { resources: [], nextCursor: null, complete: true };
        const { data } = await githubRequest(
          token,
          "/orgs/" + encodeURIComponent(context.externalAccountId),
          fetcher
        );
        if (!data?.id || !data.login) throw new Error("github_response_invalid");
        const resource = {
          providerKey: "github",
          resourceType: "organization",
          externalResourceId: String(data.id),
          displayName: data.name?.slice(0, 160) || data.login,
          description: (data.description ?? "GitHub organization").slice(0, 500),
          canonicalUrl: typeof data.html_url === "string" && data.html_url.startsWith("https://github.com/") ? data.html_url : null,
          environment: "administration",
          status: "healthy",
          capabilities: ["read", "inspect"],
          metadata: {
            login: data.login.slice(0, 80),
            ...typeof data.public_repos === "number" ? { public_repos: data.public_repos } : {},
            ...typeof data.updated_at === "string" ? { updated_at: data.updated_at.slice(0, 40) } : {}
          }
        };
        return { resources: [resource], nextCursor: null, complete: true };
      }
      if (resourceType !== "repository") throw new Error("github_resource_type_unsupported");
      const result = await githubRequest(
        token,
        "/orgs/" + encodeURIComponent(context.externalAccountId) + "/repos?per_page=" + PAGE_SIZE3 + "&page=" + page + "&type=all&sort=updated",
        fetcher
      );
      if (!Array.isArray(result.data)) throw new Error("github_response_invalid");
      const resources = result.data.slice(0, PAGE_SIZE3).flatMap((repo) => {
        if (!Number.isSafeInteger(repo.id) || !repo.id || !repo.name || !repo.full_name) return [];
        const visibility = repo.visibility === "private" || repo.private ? "private" : "public";
        return [{
          providerKey: "github",
          resourceType: "repository",
          externalResourceId: String(repo.id),
          displayName: repo.name.slice(0, 160),
          description: (repo.description ?? "").slice(0, 500),
          canonicalUrl: typeof repo.html_url === "string" && repo.html_url.startsWith("https://github.com/") ? repo.html_url : null,
          environment: "development",
          status: repo.disabled ? "down" : repo.archived ? "attention" : "unknown",
          capabilities: ["read", "inspect"],
          metadata: {
            full_name: repo.full_name.slice(0, 200),
            visibility,
            archived: Boolean(repo.archived),
            ...typeof repo.default_branch === "string" ? { default_branch: repo.default_branch.slice(0, 100) } : {},
            ...typeof repo.language === "string" ? { language: repo.language.slice(0, 80) } : {},
            ...typeof repo.updated_at === "string" ? { updated_at: repo.updated_at.slice(0, 40) } : {},
            ...typeof repo.pushed_at === "string" ? { pushed_at: repo.pushed_at.slice(0, 40) } : {}
          }
        }];
      });
      const nextCursor = result.nextPage && result.nextPage > page && result.nextPage <= 1e4 ? String(result.nextPage) : null;
      return { resources, nextCursor, complete: nextCursor === null };
    }
  };
}
__name(createGitHubAdapter, "createGitHubAdapter");
async function listGitHubPullRequests(token, owner, repository, state, page, fetcher = fetch) {
  if (!token) throw new Error("github_credential_unavailable");
  if (!validOwner(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repository) || repository === "." || repository === "..") {
    throw new Error("github_repository_invalid");
  }
  if (!["open", "closed", "all"].includes(state)) throw new Error("github_pull_request_state_invalid");
  if (!Number.isSafeInteger(page) || page < 1 || page > 1e4) throw new Error("github_cursor_invalid");
  const result = await githubRequest(
    token,
    "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository) + "/pulls?state=" + state + "&per_page=" + PAGE_SIZE3 + "&page=" + page,
    fetcher
  );
  if (!Array.isArray(result.data)) throw new Error("github_response_invalid");
  const pullRequests = result.data.slice(0, PAGE_SIZE3).flatMap((item) => {
    if (!Number.isSafeInteger(item.id) || !item.id || !Number.isSafeInteger(item.number) || !item.number || typeof item.title !== "string") return [];
    const htmlUrl = typeof item.html_url === "string" && item.html_url.startsWith("https://github.com/") ? item.html_url : null;
    return [{
      id: item.id,
      number: item.number,
      title: item.title.slice(0, 500),
      state: item.state === "closed" ? "closed" : "open",
      draft: Boolean(item.draft),
      htmlUrl,
      author: typeof item.user?.login === "string" ? item.user.login.slice(0, 80) : null,
      createdAt: typeof item.created_at === "string" ? item.created_at.slice(0, 40) : null,
      updatedAt: typeof item.updated_at === "string" ? item.updated_at.slice(0, 40) : null,
      mergedAt: typeof item.merged_at === "string" ? item.merged_at.slice(0, 40) : null,
      headBranch: typeof item.head?.ref === "string" ? item.head.ref.slice(0, 120) : null,
      baseBranch: typeof item.base?.ref === "string" ? item.base.ref.slice(0, 120) : null
    }];
  });
  const nextPage = result.nextPage && result.nextPage > page && result.nextPage <= 1e4 ? result.nextPage : null;
  return { pullRequests, nextPage };
}
__name(listGitHubPullRequests, "listGitHubPullRequests");
async function listGitHubBranches(token, owner, repository, page, fetcher = fetch) {
  if (!token) throw new Error("github_credential_unavailable");
  if (!validOwner(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repository) || repository === "." || repository === "..") throw new Error("github_repository_invalid");
  if (!Number.isSafeInteger(page) || page < 1 || page > 1e4) throw new Error("github_cursor_invalid");
  const result = await githubRequest(
    token,
    "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository) + "/branches?per_page=" + PAGE_SIZE3 + "&page=" + page,
    fetcher
  );
  if (!Array.isArray(result.data)) throw new Error("github_response_invalid");
  const branches = result.data.slice(0, PAGE_SIZE3).flatMap((item) => {
    if (typeof item.name !== "string" || !item.name || typeof item.commit?.sha !== "string" || !/^[a-f0-9]{7,64}$/i.test(item.commit.sha)) return [];
    return [{ name: item.name.slice(0, 200), protected: Boolean(item.protected), commitSha: item.commit.sha, htmlUrl: "https://github.com/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository) + "/tree/" + item.name.split("/").map(encodeURIComponent).join("/") }];
  });
  const nextPage = result.nextPage && result.nextPage > page && result.nextPage <= 1e4 ? result.nextPage : null;
  return { branches, nextPage };
}
__name(listGitHubBranches, "listGitHubBranches");
async function listGitHubCommits(token, owner, repository, page, fetcher = fetch) {
  if (!token) throw new Error("github_credential_unavailable");
  if (!validOwner(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repository) || repository === "." || repository === "..") throw new Error("github_repository_invalid");
  if (!Number.isSafeInteger(page) || page < 1 || page > 1e4) throw new Error("github_cursor_invalid");
  const result = await githubRequest(
    token,
    "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository) + "/commits?per_page=" + PAGE_SIZE3 + "&page=" + page,
    fetcher
  );
  if (!Array.isArray(result.data)) throw new Error("github_response_invalid");
  const commits = result.data.slice(0, PAGE_SIZE3).flatMap((item) => {
    if (typeof item.sha !== "string" || !/^[a-f0-9]{7,64}$/i.test(item.sha)) return [];
    const htmlUrl = typeof item.html_url === "string" && item.html_url.startsWith("https://github.com/") ? item.html_url : null;
    return [{
      sha: item.sha,
      message: typeof item.commit?.message === "string" ? item.commit.message.slice(0, 1e3) : "",
      authorName: typeof item.commit?.author?.name === "string" ? item.commit.author.name.slice(0, 120) : null,
      authorLogin: typeof item.author?.login === "string" ? item.author.login.slice(0, 80) : null,
      committedAt: typeof item.commit?.author?.date === "string" ? item.commit.author.date.slice(0, 40) : null,
      htmlUrl
    }];
  });
  const nextPage = result.nextPage && result.nextPage > page && result.nextPage <= 1e4 ? result.nextPage : null;
  return { commits, nextPage };
}
__name(listGitHubCommits, "listGitHubCommits");
async function listGitHubWorkflowRuns(token, owner, repository, page, fetcher = fetch) {
  if (!token) throw new Error("github_credential_unavailable");
  if (!validOwner(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repository) || repository === "." || repository === "..") throw new Error("github_repository_invalid");
  if (!Number.isSafeInteger(page) || page < 1 || page > 1e4) throw new Error("github_cursor_invalid");
  const result = await githubRequest(
    token,
    "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository) + "/actions/runs?per_page=" + PAGE_SIZE3 + "&page=" + page,
    fetcher
  );
  if (!Array.isArray(result.data?.workflow_runs)) throw new Error("github_response_invalid");
  const workflowRuns = result.data.workflow_runs.slice(0, PAGE_SIZE3).flatMap((item) => {
    if (!Number.isSafeInteger(item.id) || !item.id) return [];
    const htmlUrl = typeof item.html_url === "string" && item.html_url.startsWith("https://github.com/") ? item.html_url : null;
    return [{
      id: item.id,
      name: (item.display_title || item.name || "Workflow run").slice(0, 200),
      status: typeof item.status === "string" ? item.status.slice(0, 40) : "unknown",
      conclusion: typeof item.conclusion === "string" ? item.conclusion.slice(0, 40) : null,
      branch: typeof item.head_branch === "string" ? item.head_branch.slice(0, 160) : null,
      event: typeof item.event === "string" ? item.event.slice(0, 80) : null,
      actor: typeof item.actor?.login === "string" ? item.actor.login.slice(0, 80) : null,
      createdAt: typeof item.created_at === "string" ? item.created_at.slice(0, 40) : null,
      updatedAt: typeof item.updated_at === "string" ? item.updated_at.slice(0, 40) : null,
      htmlUrl
    }];
  });
  const nextPage = result.nextPage && result.nextPage > page && result.nextPage <= 1e4 ? result.nextPage : null;
  return { workflowRuns, nextPage };
}
__name(listGitHubWorkflowRuns, "listGitHubWorkflowRuns");
async function listGitHubWorkflows(token, owner, repository, page, fetcher = fetch) {
  if (!token) throw new Error("github_credential_unavailable");
  if (!validOwner(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repository) || repository === "." || repository === "..") throw new Error("github_repository_invalid");
  if (!Number.isSafeInteger(page) || page < 1 || page > 1e4) throw new Error("github_cursor_invalid");
  const result = await githubRequest(
    token,
    "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository) + "/actions/workflows?per_page=" + PAGE_SIZE3 + "&page=" + page,
    fetcher
  );
  if (!Array.isArray(result.data?.workflows)) throw new Error("github_response_invalid");
  const workflows = result.data.workflows.slice(0, PAGE_SIZE3).flatMap((item) => {
    if (!Number.isSafeInteger(item.id) || !item.id || typeof item.name !== "string" || typeof item.path !== "string") return [];
    const htmlUrl = typeof item.html_url === "string" && item.html_url.startsWith("https://github.com/") ? item.html_url : null;
    const badgeUrl = typeof item.badge_url === "string" && item.badge_url.startsWith("https://github.com/") ? item.badge_url : null;
    return [{
      id: item.id,
      name: item.name.slice(0, 200),
      path: item.path.slice(0, 240),
      state: typeof item.state === "string" ? item.state.slice(0, 40) : "unknown",
      htmlUrl,
      badgeUrl,
      createdAt: typeof item.created_at === "string" ? item.created_at.slice(0, 40) : null,
      updatedAt: typeof item.updated_at === "string" ? item.updated_at.slice(0, 40) : null
    }];
  });
  const nextPage = result.nextPage && result.nextPage > page && result.nextPage <= 1e4 ? result.nextPage : null;
  return { workflows, nextPage };
}
__name(listGitHubWorkflows, "listGitHubWorkflows");
async function listGitHubActionsArtifacts(token, owner, repository, page, fetcher = fetch) {
  if (!token) throw new Error("github_credential_unavailable");
  if (!validOwner(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repository) || repository === "." || repository === "..") throw new Error("github_repository_invalid");
  if (!Number.isSafeInteger(page) || page < 1 || page > 1e4) throw new Error("github_cursor_invalid");
  const result = await githubRequest(
    token,
    "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository) + "/actions/artifacts?per_page=" + PAGE_SIZE3 + "&page=" + page,
    fetcher
  );
  if (!Array.isArray(result.data?.artifacts)) throw new Error("github_response_invalid");
  const artifacts = result.data.artifacts.slice(0, PAGE_SIZE3).flatMap((item) => {
    if (!Number.isSafeInteger(item.id) || !item.id || typeof item.name !== "string" || !Number.isSafeInteger(item.size_in_bytes) || item.size_in_bytes < 0) return [];
    const workflowRunId = Number.isSafeInteger(item.workflow_run?.id) ? item.workflow_run.id : null;
    const htmlUrl = workflowRunId ? "https://github.com/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository) + "/actions/runs/" + workflowRunId : null;
    return [{
      id: item.id,
      name: item.name.slice(0, 200),
      sizeInBytes: item.size_in_bytes,
      expired: Boolean(item.expired),
      createdAt: typeof item.created_at === "string" ? item.created_at.slice(0, 40) : null,
      expiresAt: typeof item.expires_at === "string" ? item.expires_at.slice(0, 40) : null,
      workflowRunId,
      htmlUrl
    }];
  });
  const nextPage = result.nextPage && result.nextPage > page && result.nextPage <= 1e4 ? result.nextPage : null;
  return { artifacts, nextPage };
}
__name(listGitHubActionsArtifacts, "listGitHubActionsArtifacts");
async function getGitHubDefaultBranchProtection(token, owner, repository, fetcher = fetch) {
  if (!token) throw new Error("github_credential_unavailable");
  if (!validOwner(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repository) || repository === "." || repository === "..") throw new Error("github_repository_invalid");
  const repoResult = await githubRequest(
    token,
    "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository),
    fetcher
  );
  const branch = typeof repoResult.data?.default_branch === "string" ? repoResult.data.default_branch.slice(0, 200) : "";
  if (!branch) throw new Error("github_response_invalid");
  try {
    const result = await githubRequest(
      token,
      "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository) + "/branches/" + encodeURIComponent(branch) + "/protection",
      fetcher
    );
    const data = result.data;
    const contexts = Array.isArray(data.required_status_checks?.checks) ? data.required_status_checks.checks.flatMap((check) => typeof check.context === "string" ? [check.context.slice(0, 160)] : []) : Array.isArray(data.required_status_checks?.contexts) ? data.required_status_checks.contexts.filter((item) => typeof item === "string").slice(0, 100).map((item) => item.slice(0, 160)) : [];
    return {
      branch,
      protected: true,
      requiredApprovingReviewCount: Number.isSafeInteger(data.required_pull_request_reviews?.required_approving_review_count) ? data.required_pull_request_reviews.required_approving_review_count : null,
      dismissStaleReviews: typeof data.required_pull_request_reviews?.dismiss_stale_reviews === "boolean" ? data.required_pull_request_reviews.dismiss_stale_reviews : null,
      requireCodeOwnerReviews: typeof data.required_pull_request_reviews?.require_code_owner_reviews === "boolean" ? data.required_pull_request_reviews.require_code_owner_reviews : null,
      requiredStatusChecks: data.required_status_checks ? contexts : null,
      strictStatusChecks: typeof data.required_status_checks?.strict === "boolean" ? data.required_status_checks.strict : null,
      enforceAdmins: typeof data.enforce_admins?.enabled === "boolean" ? data.enforce_admins.enabled : null,
      allowForcePushes: typeof data.allow_force_pushes?.enabled === "boolean" ? data.allow_force_pushes.enabled : null,
      allowDeletions: typeof data.allow_deletions?.enabled === "boolean" ? data.allow_deletions.enabled : null,
      requiredConversationResolution: typeof data.required_conversation_resolution?.enabled === "boolean" ? data.required_conversation_resolution.enabled : null,
      message: "Protection settings are read-only. No repository settings were changed."
    };
  } catch (error) {
    if (error instanceof Error && error.message === "github_resource_not_found") {
      return {
        branch,
        protected: false,
        requiredApprovingReviewCount: null,
        dismissStaleReviews: null,
        requireCodeOwnerReviews: null,
        requiredStatusChecks: null,
        strictStatusChecks: null,
        enforceAdmins: null,
        allowForcePushes: null,
        allowDeletions: null,
        requiredConversationResolution: null,
        message: "No branch protection configuration was found for the default branch."
      };
    }
    throw error;
  }
}
__name(getGitHubDefaultBranchProtection, "getGitHubDefaultBranchProtection");
async function listGitHubDependabotAlerts(token, owner, repository, page, fetcher = fetch) {
  if (!token) throw new Error("github_credential_unavailable");
  if (!validOwner(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repository) || repository === "." || repository === "..") throw new Error("github_repository_invalid");
  if (!Number.isSafeInteger(page) || page < 1 || page > 1e4) throw new Error("github_cursor_invalid");
  const result = await githubRequest(
    token,
    "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository) + "/dependabot/alerts?per_page=" + PAGE_SIZE3 + "&page=" + page + "&state=open",
    fetcher
  );
  if (!Array.isArray(result.data)) throw new Error("github_response_invalid");
  const alerts = result.data.slice(0, PAGE_SIZE3).flatMap((item) => {
    if (!Number.isSafeInteger(item.number) || !item.number) return [];
    const htmlUrl = typeof item.html_url === "string" && item.html_url.startsWith("https://github.com/") ? item.html_url : null;
    return [{
      number: item.number,
      state: typeof item.state === "string" ? item.state.slice(0, 40) : "open",
      severity: typeof item.security_advisory?.severity === "string" ? item.security_advisory.severity.slice(0, 30) : null,
      advisoryId: typeof item.security_advisory?.ghsa_id === "string" ? item.security_advisory.ghsa_id.slice(0, 40) : null,
      summary: typeof item.security_advisory?.summary === "string" ? item.security_advisory.summary.slice(0, 500) : "Security advisory details unavailable.",
      packageName: typeof item.dependency?.package?.name === "string" ? item.dependency.package.name.slice(0, 160) : null,
      ecosystem: typeof item.dependency?.package?.ecosystem === "string" ? item.dependency.package.ecosystem.slice(0, 80) : null,
      manifestPath: typeof item.dependency?.manifest_path === "string" ? item.dependency.manifest_path.slice(0, 240) : null,
      vulnerableVersionRange: typeof item.security_vulnerability?.vulnerable_version_range === "string" ? item.security_vulnerability.vulnerable_version_range.slice(0, 160) : null,
      firstPatchedVersion: typeof item.security_vulnerability?.first_patched_version?.identifier === "string" ? item.security_vulnerability.first_patched_version.identifier.slice(0, 80) : null,
      createdAt: typeof item.created_at === "string" ? item.created_at.slice(0, 40) : null,
      updatedAt: typeof item.updated_at === "string" ? item.updated_at.slice(0, 40) : null,
      htmlUrl
    }];
  });
  const nextPage = result.nextPage && result.nextPage > page && result.nextPage <= 1e4 ? result.nextPage : null;
  return { alerts, nextPage };
}
__name(listGitHubDependabotAlerts, "listGitHubDependabotAlerts");
async function listGitHubCodeScanningAlerts(token, owner, repository, page, fetcher = fetch) {
  if (!token) throw new Error("github_credential_unavailable");
  if (!validOwner(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repository) || repository === "." || repository === "..") throw new Error("github_repository_invalid");
  if (!Number.isSafeInteger(page) || page < 1 || page > 1e4) throw new Error("github_cursor_invalid");
  const result = await githubRequest(
    token,
    "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository) + "/code-scanning/alerts?per_page=" + PAGE_SIZE3 + "&page=" + page + "&state=open",
    fetcher
  );
  if (!Array.isArray(result.data)) throw new Error("github_response_invalid");
  const alerts = result.data.slice(0, PAGE_SIZE3).flatMap((item) => {
    if (!Number.isSafeInteger(item.number) || !item.number) return [];
    const instance = item.most_recent_instance;
    const htmlUrl = typeof item.html_url === "string" && item.html_url.startsWith("https://github.com/") ? item.html_url : null;
    const startLine = typeof instance?.location?.start_line === "number" && Number.isSafeInteger(instance.location.start_line) ? instance.location.start_line : null;
    const endLine = typeof instance?.location?.end_line === "number" && Number.isSafeInteger(instance.location.end_line) ? instance.location.end_line : null;
    return [{
      number: item.number,
      state: typeof item.state === "string" ? item.state.slice(0, 40) : "open",
      severity: typeof item.rule?.severity === "string" ? item.rule.severity.slice(0, 30) : null,
      ruleId: typeof item.rule?.id === "string" ? item.rule.id.slice(0, 160) : null,
      ruleName: typeof item.rule?.name === "string" ? item.rule.name.slice(0, 160) : null,
      ruleDescription: typeof item.rule?.description === "string" ? item.rule.description.slice(0, 500) : null,
      toolName: typeof item.tool?.name === "string" ? item.tool.name.slice(0, 80) : null,
      toolVersion: typeof item.tool?.version === "string" ? item.tool.version.slice(0, 60) : null,
      path: typeof instance?.location?.path === "string" ? instance.location.path.slice(0, 500) : null,
      startLine,
      endLine,
      ref: typeof instance?.ref === "string" ? instance.ref.slice(0, 240) : null,
      commitSha: typeof instance?.commit_sha === "string" ? instance.commit_sha.slice(0, 64) : null,
      message: typeof instance?.message?.text === "string" ? instance.message.text.slice(0, 500) : null,
      createdAt: typeof item.created_at === "string" ? item.created_at.slice(0, 40) : null,
      updatedAt: typeof item.updated_at === "string" ? item.updated_at.slice(0, 40) : null,
      htmlUrl
    }];
  });
  const nextPage = result.nextPage && result.nextPage > page && result.nextPage <= 1e4 ? result.nextPage : null;
  return { alerts, nextPage };
}
__name(listGitHubCodeScanningAlerts, "listGitHubCodeScanningAlerts");
function parseGitHubCodeOwners(content) {
  if (typeof content !== "string" || content.length > 1e5) throw new Error("github_codeowners_content_invalid");
  const rules = [];
  const ownerPattern = /^@[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?$/;
  for (const [index, rawLine] of content.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.length > 512) continue;
    const tokens = line.split(/\s+/);
    const pattern = tokens.shift() ?? "";
    const owners = [...new Set(tokens.filter((value) => ownerPattern.test(value)))].slice(0, 20);
    if (!pattern || pattern.startsWith("#") || !owners.length) continue;
    rules.push({ pattern: pattern.slice(0, 240), owners, line: index + 1 });
    if (rules.length >= 200) break;
  }
  return rules;
}
__name(parseGitHubCodeOwners, "parseGitHubCodeOwners");
async function getGitHubCodeOwners(token, owner, repository, fetcher = fetch) {
  if (!token) throw new Error("github_credential_unavailable");
  if (!validOwner(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repository) || repository === "." || repository === "..") {
    throw new Error("github_repository_invalid");
  }
  const repoResult = await githubRequest(
    token,
    "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository),
    fetcher
  );
  const defaultBranch = typeof repoResult.data?.default_branch === "string" ? repoResult.data.default_branch.slice(0, 200) : "";
  if (!defaultBranch) throw new Error("github_response_invalid");
  const candidates = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"];
  for (const candidate of candidates) {
    try {
      const encodedPath = candidate.split("/").map(encodeURIComponent).join("/");
      const result = await githubRequest(
        token,
        "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository) + "/contents/" + encodedPath + "?ref=" + encodeURIComponent(defaultBranch),
        fetcher
      );
      const file = result.data;
      if (file.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string") {
        throw new Error("github_codeowners_content_invalid");
      }
      if (Number.isSafeInteger(file.size) && file.size > 1e5) throw new Error("github_codeowners_too_large");
      const encoded = file.content.replace(/\s/g, "");
      if (encoded.length > 14e4 || encoded.length % 4 !== 0) throw new Error("github_codeowners_content_invalid");
      const binary = atob(encoded);
      if (binary.length > 1e5) throw new Error("github_codeowners_too_large");
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return {
        defaultBranch,
        path: candidate,
        rules: parseGitHubCodeOwners(decoded),
        message: "CODEOWNERS loaded from the repository default branch using read-only GitHub contents access."
      };
    } catch (error) {
      if (error instanceof Error && error.message === "github_resource_not_found") continue;
      throw error;
    }
  }
  return {
    defaultBranch,
    path: null,
    rules: [],
    message: "No CODEOWNERS file was found in .github/CODEOWNERS, CODEOWNERS, or docs/CODEOWNERS on the default branch."
  };
}
__name(getGitHubCodeOwners, "getGitHubCodeOwners");

// src/integrations/github-app-auth.ts
var API3 = "https://api.github.com";
var ACCEPT2 = "application/vnd.github+json";
var encodeBase64Url2 = /* @__PURE__ */ __name((bytes) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}, "encodeBase64Url");
var derLength = /* @__PURE__ */ __name((length) => {
  if (length < 128) return Uint8Array.of(length);
  if (length < 256) return Uint8Array.of(129, length);
  if (length < 65536) return Uint8Array.of(130, length >> 8 & 255, length & 255);
  throw new Error("github_app_private_key_invalid");
}, "derLength");
var concat = /* @__PURE__ */ __name((...parts) => {
  const output = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}, "concat");
var RSA_ALGORITHM_IDENTIFIER = Uint8Array.from([
  48,
  13,
  6,
  9,
  42,
  134,
  72,
  134,
  247,
  13,
  1,
  1,
  1,
  5,
  0
]);
var wrapPkcs1AsPkcs8 = /* @__PURE__ */ __name((pkcs1) => {
  const privateKeyOctets = concat(Uint8Array.of(4), derLength(pkcs1.length), pkcs1);
  const body = concat(Uint8Array.of(2, 1, 0), RSA_ALGORITHM_IDENTIFIER, privateKeyOctets);
  return concat(Uint8Array.of(48), derLength(body.length), body);
}, "wrapPkcs1AsPkcs8");
var decodePrivateKey = /* @__PURE__ */ __name((pemValue) => {
  const pem = pemValue.trim();
  const pkcs8 = pem.match(/^-----BEGIN PRIVATE KEY-----([\s\S]+?)-----END PRIVATE KEY-----$/);
  const pkcs1 = pem.match(/^-----BEGIN RSA PRIVATE KEY-----([\s\S]+?)-----END RSA PRIVATE KEY-----$/);
  const match = pkcs8 ?? pkcs1;
  if (!match) throw new Error("github_app_private_key_invalid");
  const base64 = match[1].replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new Error("github_app_private_key_invalid");
  let der;
  try {
    const binary = atob(base64);
    der = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    throw new Error("github_app_private_key_invalid");
  }
  if (der.length < 128 || der.length > 16384) throw new Error("github_app_private_key_invalid");
  return pkcs1 ? wrapPkcs1AsPkcs8(der) : der;
}, "decodePrivateKey");
var importAppPrivateKey = /* @__PURE__ */ __name(async (pem) => {
  const der = decodePrivateKey(pem);
  try {
    return await crypto.subtle.importKey(
      "pkcs8",
      der.buffer.slice(der.byteOffset, der.byteOffset + der.byteLength),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"]
    );
  } catch {
    throw new Error("github_app_private_key_invalid");
  }
}, "importAppPrivateKey");
var appCredentials = /* @__PURE__ */ __name((env) => {
  const appId = env.GITHUB_APP_ID?.trim() ?? "";
  const privateKey = env.GITHUB_APP_PRIVATE_KEY?.trim() ?? "";
  if (!/^\d{1,20}$/.test(appId) || !privateKey) throw new Error("github_app_not_configured");
  return { appId, privateKey };
}, "appCredentials");
async function createGitHubAppJwt(env, nowMs = Date.now()) {
  const { appId, privateKey } = appCredentials(env);
  if (!Number.isFinite(nowMs)) throw new Error("github_app_clock_invalid");
  const now = Math.floor(nowMs / 1e3);
  const header = encodeBase64Url2(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const payload = encodeBase64Url2(new TextEncoder().encode(JSON.stringify({
    iat: now - 60,
    exp: now + 540,
    iss: appId
  })));
  const signingInput = header + "." + payload;
  const key = await importAppPrivateKey(privateKey);
  const signature = await crypto.subtle.sign(
    { name: "RSASSA-PKCS1-v1_5" },
    key,
    new TextEncoder().encode(signingInput)
  );
  return signingInput + "." + encodeBase64Url2(new Uint8Array(signature));
}
__name(createGitHubAppJwt, "createGitHubAppJwt");
async function createGitHubInstallationToken(env, installationId, fetcher = fetch, nowMs = Date.now()) {
  if (!/^\d{1,20}$/.test(installationId)) throw new Error("github_installation_id_invalid");
  await fetchGitHubInstallation(env, installationId, fetcher);
  const jwt = await createGitHubAppJwt(env, nowMs);
  let response;
  try {
    response = await fetcher(API3 + "/app/installations/" + installationId + "/access_tokens", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + jwt,
        Accept: ACCEPT2,
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json"
      },
      body: "{}",
      signal: AbortSignal.timeout(12e3)
    });
  } catch {
    throw new Error("github_installation_token_unavailable");
  }
  if (response.status === 401 || response.status === 403 || response.status === 404) {
    throw new Error("github_installation_authorization_failed");
  }
  if (response.status === 429 || response.status >= 500) {
    throw new Error("github_provider_unavailable");
  }
  if (!response.ok) throw new Error("github_installation_token_unavailable");
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("github_installation_response_invalid");
  }
  if (typeof body.token !== "string" || body.token.length < 20 || body.token.length > 4096 || typeof body.expires_at !== "string" || !Number.isFinite(Date.parse(body.expires_at)) || Date.parse(body.expires_at) <= nowMs) {
    throw new Error("github_installation_response_invalid");
  }
  return { token: body.token, expiresAt: body.expires_at };
}
__name(createGitHubInstallationToken, "createGitHubInstallationToken");
async function fetchGitHubInstallation(env, installationId, fetcher = fetch) {
  if (!/^\d{1,20}$/.test(installationId)) throw new Error("github_installation_id_invalid");
  const jwt = await createGitHubAppJwt(env);
  let response;
  try {
    response = await fetcher(API3 + "/app/installations/" + installationId, {
      method: "GET",
      headers: {
        Authorization: "Bearer " + jwt,
        Accept: ACCEPT2,
        "X-GitHub-Api-Version": "2022-11-28"
      },
      signal: AbortSignal.timeout(12e3)
    });
  } catch {
    throw new Error("github_provider_unavailable");
  }
  if (response.status === 401 || response.status === 403 || response.status === 404) {
    throw new Error("github_installation_authorization_failed");
  }
  if (response.status === 429 || response.status >= 500) throw new Error("github_provider_unavailable");
  if (!response.ok) throw new Error("github_installation_verification_failed");
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("github_installation_response_invalid");
  }
  const appId = env.GITHUB_APP_ID?.trim() ?? "";
  if (String(body.id) !== installationId || String(body.app_id) !== appId || !Number.isSafeInteger(body.account?.id) || typeof body.account?.login !== "string" || !(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(body.account.login) && body.account.login.length <= 39) || body.account.type !== "Organization" || body.account.login.toLowerCase() !== "xuq-official-organization") throw new Error("github_installation_response_invalid");
  return {
    id: installationId,
    appId,
    accountId: String(body.account.id),
    accountLogin: body.account.login,
    accountType: "Organization"
  };
}
__name(fetchGitHubInstallation, "fetchGitHubInstallation");

// src/integrations/supabase-adapter.ts
var API4 = "https://api.supabase.com/v1";
var PAGE_SIZE4 = 50;
var MAX_ORGANIZATIONS = 100;
var validSlug = /* @__PURE__ */ __name((value) => /^[A-Za-z0-9_-]{1,100}$/.test(value), "validSlug");
var offsetFromCursor = /* @__PURE__ */ __name((cursor) => {
  if (cursor === null) return 0;
  if (!/^\d{1,9}$/.test(cursor)) throw new Error("supabase_cursor_invalid");
  const offset = Number(cursor);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1e6) throw new Error("supabase_cursor_invalid");
  return offset;
}, "offsetFromCursor");
var request2 = /* @__PURE__ */ __name(async (token, path, fetcher) => {
  const response = await fetcher(API4 + path, {
    method: "GET",
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
    signal: AbortSignal.timeout(12e3)
  });
  if (response.status === 401 || response.status === 403) throw new Error("supabase_authorization_failed");
  if (response.status === 404) throw new Error("supabase_resource_not_found");
  if (response.status === 429 || response.status >= 500) throw new Error("supabase_provider_unavailable");
  if (!response.ok) throw new Error("supabase_request_failed");
  return await response.json();
}, "request");
async function verifySupabaseToken(tokenValue, fetcher = fetch) {
  const token = typeof tokenValue === "string" ? tokenValue.trim() : "";
  if (token.length < 20 || token.length > 4096 || /\s/.test(token)) throw new Error("supabase_token_invalid");
  const data = await request2(token, "/organizations", fetcher);
  if (!Array.isArray(data)) throw new Error("supabase_response_invalid");
  if (data.length > MAX_ORGANIZATIONS) throw new Error("supabase_organization_limit_exceeded");
  const organizations = data.flatMap((org) => {
    if (!org || typeof org.slug !== "string" || !validSlug(org.slug) || typeof org.name !== "string") return [];
    return [{ id: typeof org.id === "string" ? org.id.slice(0, 128) : org.slug, slug: org.slug, name: org.name.slice(0, 120) }];
  }).slice(0, 100);
  return { organizations };
}
__name(verifySupabaseToken, "verifySupabaseToken");
function createSupabaseAdapter(resolveToken, definition, fetcher = fetch) {
  if (definition.key !== "supabase") throw new Error("Supabase provider definition is invalid.");
  return {
    definition,
    async checkHealth(context) {
      const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
      try {
        const token = await resolveToken(context);
        if (!token) return { status: "needs_reauthorization", checkedAt, messageCode: "credential_unavailable" };
        if (!validSlug(context.externalAccountId)) return { status: "degraded", checkedAt, messageCode: "connection_invalid" };
        const org = await request2(token, "/organizations/" + encodeURIComponent(context.externalAccountId), fetcher);
        if (!org?.slug || org.slug !== context.externalAccountId) return { status: "degraded", checkedAt, messageCode: "provider_response_invalid" };
        return { status: "connected", checkedAt };
      } catch (error) {
        const code = error instanceof Error ? error.message : "";
        return {
          status: code === "supabase_authorization_failed" ? "needs_reauthorization" : "degraded",
          checkedAt,
          messageCode: code === "supabase_authorization_failed" ? code : "provider_verification_failed"
        };
      }
    },
    async discoverResources(context, resourceType, cursor) {
      const token = await resolveToken(context);
      if (!token) throw new Error("supabase_credential_unavailable");
      if (!validSlug(context.externalAccountId)) throw new Error("supabase_connection_invalid");
      const offset = offsetFromCursor(cursor);
      if (resourceType === "organization") {
        if (offset !== 0) return { resources: [], nextCursor: null, complete: true };
        const org = await request2(token, "/organizations/" + encodeURIComponent(context.externalAccountId), fetcher);
        if (!org?.slug || org.slug !== context.externalAccountId || typeof org.name !== "string") throw new Error("supabase_response_invalid");
        const resource = {
          providerKey: "supabase",
          resourceType: "organization",
          externalResourceId: org.slug,
          displayName: org.name.slice(0, 160),
          description: "Supabase organization",
          canonicalUrl: "https://supabase.com/dashboard/org/" + encodeURIComponent(org.slug),
          environment: "administration",
          status: "healthy",
          capabilities: ["read", "inspect"],
          metadata: { slug: org.slug.slice(0, 100), ...typeof org.id === "string" ? { id: org.id.slice(0, 128) } : {} }
        };
        return { resources: [resource], nextCursor: null, complete: true };
      }
      if (resourceType !== "project") throw new Error("supabase_resource_type_unsupported");
      const data = await request2(
        token,
        "/organizations/" + encodeURIComponent(context.externalAccountId) + "/projects?limit=" + PAGE_SIZE4 + "&offset=" + offset,
        fetcher
      );
      if (!Array.isArray(data)) throw new Error("supabase_response_invalid");
      const resources = data.slice(0, PAGE_SIZE4).flatMap((project) => {
        if (!project || typeof project.ref !== "string" || !/^[a-z]{20}$/.test(project.ref) || typeof project.name !== "string") return [];
        const rawStatus = typeof project.status === "string" ? project.status : "UNKNOWN";
        const status = rawStatus === "ACTIVE_HEALTHY" ? "healthy" : rawStatus === "ACTIVE_UNHEALTHY" ? "degraded" : rawStatus === "INACTIVE" || rawStatus === "REMOVED" ? "down" : "unknown";
        return [{
          providerKey: "supabase",
          resourceType: "project",
          externalResourceId: project.ref,
          displayName: project.name.slice(0, 160),
          description: "Supabase project",
          canonicalUrl: "https://supabase.com/dashboard/project/" + project.ref,
          environment: "production",
          status,
          capabilities: ["read", "inspect"],
          metadata: {
            organization_slug: (project.organization_slug ?? context.externalAccountId).slice(0, 100),
            ...typeof project.region === "string" ? { region: project.region.slice(0, 80) } : {},
            ...typeof project.created_at === "string" ? { created_at: project.created_at.slice(0, 40) } : {},
            provider_status: rawStatus.slice(0, 40),
            ...typeof project.database?.version === "string" ? { postgres_version: project.database.version.slice(0, 40) } : {},
            ...typeof project.database?.postgres_engine === "string" ? { postgres_engine: project.database.postgres_engine.slice(0, 40) } : {}
          }
        }];
      });
      const nextCursor = data.length === PAGE_SIZE4 ? String(offset + PAGE_SIZE4) : null;
      return { resources, nextCursor, complete: nextCursor === null };
    }
  };
}
__name(createSupabaseAdapter, "createSupabaseAdapter");

// src/integrations/vercel-adapter.ts
var API5 = "https://api.vercel.com";
var PAGE_SIZE5 = 50;
var validAccount = /* @__PURE__ */ __name((value) => /^team_[A-Za-z0-9]{6,80}$/.test(value) || /^user:[A-Za-z0-9_-]{6,128}$/.test(value), "validAccount");
var readCursor = /* @__PURE__ */ __name((cursor) => {
  if (cursor === null) return null;
  if (!/^\d{1,16}$/.test(cursor)) throw new Error("vercel_cursor_invalid");
  const value = Number(cursor);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("vercel_cursor_invalid");
  return String(value);
}, "readCursor");
var request3 = /* @__PURE__ */ __name(async (token, path, fetcher) => {
  const response = await fetcher(API5 + path, {
    method: "GET",
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
    signal: AbortSignal.timeout(12e3)
  });
  if (response.status === 401 || response.status === 403) throw new Error("vercel_authorization_failed");
  if (response.status === 404) throw new Error("vercel_resource_not_found");
  if (response.status === 429 || response.status >= 500) throw new Error("vercel_provider_unavailable");
  if (!response.ok) throw new Error("vercel_request_failed");
  return await response.json();
}, "request");
async function verifyVercelToken(tokenValue, fetcher = fetch) {
  const token = typeof tokenValue === "string" ? tokenValue.trim() : "";
  if (token.length < 20 || token.length > 4096 || /\s/.test(token)) throw new Error("vercel_token_invalid");
  const userResponse = await request3(token, "/v2/user", fetcher);
  const user = userResponse?.user;
  if (!user || typeof user.id !== "string" || !/^[A-Za-z0-9_-]{6,128}$/.test(user.id)) {
    throw new Error("vercel_response_invalid");
  }
  const accounts = [{
    id: "user:" + user.id,
    name: (user.name || user.username || "Personal account").slice(0, 120),
    slug: (user.username || user.id).slice(0, 100),
    account_type: "personal"
  }];
  let since = null;
  const seenCursors = /* @__PURE__ */ new Set();
  for (let page = 0; page < 100; page++) {
    const query = new URLSearchParams({ limit: "100" });
    if (since !== null) query.set("since", since);
    const teamsResponse = await request3(token, "/v2/teams?" + query.toString(), fetcher);
    if (!Array.isArray(teamsResponse?.teams)) throw new Error("vercel_response_invalid");
    for (const team of teamsResponse.teams.slice(0, 100)) {
      if (!team || typeof team.id !== "string" || !/^team_[A-Za-z0-9]{6,80}$/.test(team.id) || typeof team.name !== "string") continue;
      accounts.push({
        id: team.id,
        name: team.name.slice(0, 120),
        slug: typeof team.slug === "string" ? team.slug.slice(0, 100) : team.id,
        account_type: "team"
      });
    }
    const next = teamsResponse.pagination?.next;
    if (next === void 0 || next === null || next === "") return { accounts };
    const nextCursor = String(next);
    if (!/^\d{1,20}$/.test(nextCursor) || seenCursors.has(nextCursor) || nextCursor === since) {
      throw new Error("vercel_pagination_invalid");
    }
    seenCursors.add(nextCursor);
    since = nextCursor;
  }
  throw new Error("vercel_pagination_limit_exceeded");
}
__name(verifyVercelToken, "verifyVercelToken");
function createVercelAdapter(resolveToken, definition, fetcher = fetch) {
  if (definition.key !== "vercel") throw new Error("Vercel provider definition is invalid.");
  return {
    definition,
    async checkHealth(context) {
      const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
      try {
        const token = await resolveToken(context);
        if (!token) return { status: "needs_reauthorization", checkedAt, messageCode: "credential_unavailable" };
        if (!validAccount(context.externalAccountId)) return { status: "degraded", checkedAt, messageCode: "connection_invalid" };
        const user = await request3(token, "/v2/user", fetcher);
        if (!user.user?.id) return { status: "degraded", checkedAt, messageCode: "provider_response_invalid" };
        if (context.externalAccountId.startsWith("team_")) {
          const team = await request3(token, "/v2/teams/" + encodeURIComponent(context.externalAccountId), fetcher);
          if (team.id !== context.externalAccountId) return { status: "degraded", checkedAt, messageCode: "provider_response_invalid" };
        } else if (context.externalAccountId !== "user:" + user.user.id) {
          return { status: "degraded", checkedAt, messageCode: "connection_invalid" };
        }
        return { status: "connected", checkedAt };
      } catch (error) {
        const code = error instanceof Error ? error.message : "";
        return {
          status: code === "vercel_authorization_failed" ? "needs_reauthorization" : "degraded",
          checkedAt,
          messageCode: code === "vercel_authorization_failed" ? code : "provider_verification_failed"
        };
      }
    },
    async discoverResources(context, resourceType, cursor) {
      const token = await resolveToken(context);
      if (!token) throw new Error("vercel_credential_unavailable");
      if (!validAccount(context.externalAccountId)) throw new Error("vercel_connection_invalid");
      const from = readCursor(cursor);
      const personal = context.externalAccountId.startsWith("user:");
      if (resourceType === "team" || resourceType === "user") {
        if (from !== null) return { resources: [], nextCursor: null, complete: true };
        if (resourceType === "team" && personal) throw new Error("vercel_resource_type_unsupported");
        if (resourceType === "user" && !personal) throw new Error("vercel_resource_type_unsupported");
        if (personal) {
          const response2 = await request3(token, "/v2/user", fetcher);
          const user = response2.user;
          if (!user?.id) throw new Error("vercel_response_invalid");
          return { resources: [{
            providerKey: "vercel",
            resourceType: "user",
            externalResourceId: user.id,
            displayName: (user.name || user.username || "Personal account").slice(0, 160),
            description: "Vercel personal account",
            canonicalUrl: null,
            environment: "administration",
            status: "healthy",
            capabilities: ["read", "inspect"],
            metadata: { username: (user.username || "").slice(0, 100) }
          }], nextCursor: null, complete: true };
        }
        const response = await request3(
          token,
          "/v2/teams/" + encodeURIComponent(context.externalAccountId),
          fetcher
        );
        if (response.id !== context.externalAccountId || typeof response.name !== "string") throw new Error("vercel_response_invalid");
        return { resources: [{
          providerKey: "vercel",
          resourceType: "team",
          externalResourceId: response.id,
          displayName: response.name.slice(0, 160),
          description: "Vercel team",
          canonicalUrl: typeof response.slug === "string" ? "https://vercel.com/" + encodeURIComponent(response.slug) : null,
          environment: "administration",
          status: "healthy",
          capabilities: ["read", "inspect"],
          metadata: { slug: (response.slug || "").slice(0, 100) }
        }], nextCursor: null, complete: true };
      }
      if (resourceType !== "project") throw new Error("vercel_resource_type_unsupported");
      const query = new URLSearchParams({ limit: String(PAGE_SIZE5) });
      if (from) query.set("from", from);
      if (!personal) query.set("teamId", context.externalAccountId);
      const page = await request3(token, "/v10/projects?" + query.toString(), fetcher);
      if (!Array.isArray(page.projects)) throw new Error("vercel_response_invalid");
      const resources = page.projects.slice(0, PAGE_SIZE5).flatMap((project) => {
        if (!project || typeof project.id !== "string" || !/^prj_[A-Za-z0-9_-]{6,128}$/.test(project.id) || typeof project.name !== "string") return [];
        const latest = Array.isArray(project.latestDeployments) ? project.latestDeployments[0] : void 0;
        const status = latest?.state === "READY" ? "healthy" : latest?.state === "ERROR" ? "degraded" : "unknown";
        return [{
          providerKey: "vercel",
          resourceType: "project",
          externalResourceId: project.id,
          displayName: project.name.slice(0, 160),
          description: "Vercel project",
          canonicalUrl: null,
          environment: "production",
          status,
          capabilities: ["read", "inspect"],
          metadata: {
            ...typeof project.framework === "string" ? { framework: project.framework.slice(0, 60) } : {},
            ...typeof project.nodeVersion === "string" ? { node_version: project.nodeVersion.slice(0, 30) } : {},
            ...typeof project.createdAt === "number" && Number.isFinite(project.createdAt) ? { created_at: project.createdAt } : {},
            ...typeof project.updatedAt === "number" && Number.isFinite(project.updatedAt) ? { updated_at: project.updatedAt } : {},
            ...typeof latest?.state === "string" ? { latest_deployment_state: latest.state.slice(0, 30) } : {},
            ...typeof latest?.target === "string" ? { latest_deployment_target: latest.target.slice(0, 30) } : {}
          }
        }];
      });
      const next = page.pagination?.next;
      const nextCursor = next === null || next === void 0 ? null : String(next);
      if (nextCursor !== null) readCursor(nextCursor);
      return { resources, nextCursor, complete: nextCursor === null };
    }
  };
}
__name(createVercelAdapter, "createVercelAdapter");

// src/operations/approval-service.ts
var clean = /* @__PURE__ */ __name((value, max) => value.trim().slice(0, max), "clean");
var isActiveWorkspaceOwner = /* @__PURE__ */ __name(async (env, ownerId, subjectId) => {
  if (!ownerId || !subjectId) return false;
  try {
    const membership = await env.DB.prepare(
      "SELECT 1 AS allowed FROM organization_memberships WHERE organization_id = ? AND subject_id = ? AND role = 'owner' AND status = 'active' LIMIT 1"
    ).bind(ownerId, subjectId).first();
    return Number(membership?.allowed ?? 0) === 1;
  } catch {
    return false;
  }
}, "isActiveWorkspaceOwner");
var approvalTtl = /* @__PURE__ */ __name((value) => Number.isFinite(value) ? Math.min(Math.max(Math.trunc(value), 6e4), 864e5) : 9e5, "approvalTtl");
async function createActionApproval(env, input) {
  const ownerId = clean(input.ownerId, 200);
  const requesterId = clean(input.requesterId, 200);
  const action = clean(input.action, 120);
  const targetType = clean(input.targetType, 100);
  const targetId = clean(input.targetId, 240);
  if (!ownerId || !requesterId || !action || !targetType || !targetId || !["reversible", "sensitive", "production", "destructive", "external_execution", "paid_ai"].includes(input.riskLevel) || !["production", "staging", "development", "other"].includes(input.environment)) {
    throw new Error("approval_request_invalid");
  }
  const now = input.now ?? Date.now();
  const id = crypto.randomUUID();
  const requestedAt = new Date(now).toISOString();
  const expiresAt = new Date(now + approvalTtl(input.ttlMs)).toISOString();
  await env.DB.prepare(
    "INSERT INTO action_approvals (id, owner_id, requester_id, action, target_type, target_id, provider_key, risk_level, environment, justification, status, requested_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)"
  ).bind(
    id,
    ownerId,
    requesterId,
    action,
    targetType,
    targetId,
    input.providerKey ? clean(input.providerKey, 64) : null,
    input.riskLevel,
    input.environment,
    clean(input.justification ?? "", 500),
    requestedAt,
    expiresAt
  ).run();
  return id;
}
__name(createActionApproval, "createActionApproval");
async function decideActionApproval(env, input) {
  if (!await isActiveWorkspaceOwner(env, input.ownerId, input.approverId)) return false;
  const now = input.now ?? Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresAt = new Date(now + approvalTtl(input.ttlMs)).toISOString();
  const result = await env.DB.prepare(
    "UPDATE action_approvals SET status = ?, approver_id = ?, decided_at = ?, expires_at = ?, decision_reason = ? WHERE id = ? AND owner_id = ? AND status = 'pending' AND expires_at > ? AND (requester_id <> ? OR (risk_level = 'reversible' AND environment IN ('development', 'other'))) AND EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = ? AND subject_id = ? AND role = 'owner' AND status = 'active')"
  ).bind(
    input.decision,
    input.approverId,
    nowIso,
    expiresAt,
    clean(input.reason ?? "", 500) || null,
    input.approvalId,
    input.ownerId,
    nowIso,
    input.approverId,
    input.ownerId,
    input.approverId
  ).run();
  return result.meta.changes === 1;
}
__name(decideActionApproval, "decideActionApproval");
async function getUsableActionApproval(env, input) {
  const now = input.now ?? Date.now();
  const row = await env.DB.prepare(
    "SELECT id, owner_id, requester_id, approver_id, action, target_type, target_id, risk_level, environment, decided_at, expires_at, consumed_at FROM action_approvals WHERE id = ? AND owner_id = ? AND requester_id = ? AND action = ? AND target_type = ? AND target_id = ? AND risk_level = ? AND environment = ? AND status = 'approved' AND consumed_at IS NULL AND expires_at > ? AND EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = action_approvals.owner_id AND subject_id = action_approvals.approver_id AND role = 'owner' AND status = 'active') AND (approver_id <> requester_id OR (risk_level = 'reversible' AND environment IN ('development', 'other')))"
  ).bind(
    input.approvalId,
    input.ownerId,
    input.actorId,
    input.action,
    input.targetType,
    input.targetId,
    input.riskLevel,
    input.environment,
    new Date(now).toISOString()
  ).first();
  if (!row || !await isActiveWorkspaceOwner(env, input.ownerId, row.approver_id)) return null;
  return {
    id: row.id,
    ownerId: row.owner_id,
    actorId: row.requester_id,
    approverId: row.approver_id,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    risk: row.risk_level,
    environment: row.environment,
    approvedAt: Date.parse(row.decided_at),
    expiresAt: Date.parse(row.expires_at),
    consumedAt: row.consumed_at ? Date.parse(row.consumed_at) : null
  };
}
__name(getUsableActionApproval, "getUsableActionApproval");
async function consumeActionApproval(env, input) {
  if (!await isActiveWorkspaceOwner(env, input.ownerId, input.approverId)) return false;
  const nowIso = new Date(input.now ?? Date.now()).toISOString();
  const result = await env.DB.prepare(
    "UPDATE action_approvals SET status = 'consumed', consumed_at = ?, consumed_by = ? WHERE id = ? AND owner_id = ? AND requester_id = ? AND approver_id = ? AND action = ? AND target_type = ? AND target_id = ? AND risk_level = ? AND environment = ? AND status = 'approved' AND consumed_at IS NULL AND expires_at > ? AND EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = ? AND subject_id = ? AND role = 'owner' AND status = 'active')"
  ).bind(
    nowIso,
    input.actorId,
    input.approvalId,
    input.ownerId,
    input.actorId,
    input.approverId,
    input.action,
    input.targetType,
    input.targetId,
    input.riskLevel,
    input.environment,
    nowIso,
    input.ownerId,
    input.approverId
  ).run();
  return result.meta.changes === 1;
}
__name(consumeActionApproval, "consumeActionApproval");

// src/operations/project-deletion-service.ts
async function deleteProjectWithApproval(env, input) {
  const ownerId = input.ownerId.trim();
  const actorId = input.actorId.trim();
  const projectId = input.projectId.trim();
  const approvalId = input.approvalId.trim();
  if (!ownerId || !actorId || !projectId || !approvalId) {
    throw new Error("project_delete_approval_required");
  }
  const project = await env.DB.prepare(
    "SELECT id, name FROM projects WHERE id = ? AND owner_id = ? LIMIT 1"
  ).bind(projectId, ownerId).first();
  if (!project) throw new Error("project_not_found");
  const [children, tasks, resources, dependencies, shortcuts] = await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS total FROM projects WHERE parent_id = ? AND owner_id = ?").bind(projectId, ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS total FROM tasks WHERE workspace_id = ? AND owner_id = ?").bind(projectId, ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS total FROM resource_inventory WHERE workspace_id = ? AND owner_id = ?").bind(projectId, ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS total FROM project_dependencies WHERE owner_id = ? AND (project_id = ? OR depends_on_project_id = ?)").bind(ownerId, projectId, projectId).first(),
    env.DB.prepare("SELECT COUNT(*) AS total FROM shortcuts s JOIN projects p ON p.id = s.project_id WHERE p.id = ? AND p.owner_id = ?").bind(projectId, ownerId).first()
  ]);
  const relationshipCounts = {
    children: Number(children?.total ?? 0),
    tasks: Number(tasks?.total ?? 0),
    resources: Number(resources?.total ?? 0),
    dependencies: Number(dependencies?.total ?? 0)
  };
  if (Object.values(relationshipCounts).some((count2) => count2 > 0)) {
    throw new Error("project_delete_relationship_conflict");
  }
  const nowIso = new Date(input.now ?? Date.now()).toISOString();
  const deletedShortcuts = Number(shortcuts?.total ?? 0);
  const auditId = crypto.randomUUID();
  const details = JSON.stringify({
    project_name: project.name,
    deleted_shortcuts: deletedShortcuts,
    approval_id: approvalId,
    risk_level: "destructive",
    environment: "other"
  });
  const results = await env.DB.batch([
    env.DB.prepare(
      "UPDATE action_approvals SET status = 'consumed', consumed_at = ?, consumed_by = ? WHERE id = ? AND owner_id = ? AND requester_id = ? AND action = 'project.delete' AND target_type = 'project' AND target_id = ? AND risk_level = 'destructive' AND environment = 'other' AND status = 'approved' AND consumed_at IS NULL AND expires_at > ? AND approver_id IS NOT NULL AND approver_id <> requester_id AND EXISTS (SELECT 1 FROM organization_memberships approver JOIN organizations approver_org ON approver_org.id = approver.organization_id WHERE approver.organization_id = ? AND approver.subject_id = action_approvals.approver_id AND approver.role = 'owner' AND approver.status = 'active' AND approver_org.status = 'active') AND EXISTS (SELECT 1 FROM organization_memberships actor JOIN organizations actor_org ON actor_org.id = actor.organization_id WHERE actor.organization_id = ? AND actor.subject_id = ? AND actor.status = 'active' AND actor_org.status = 'active') AND EXISTS (SELECT 1 FROM projects WHERE id = ? AND owner_id = ?) AND NOT EXISTS (SELECT 1 FROM projects WHERE parent_id = ? AND owner_id = ?) AND NOT EXISTS (SELECT 1 FROM tasks WHERE workspace_id = ? AND owner_id = ?) AND NOT EXISTS (SELECT 1 FROM resource_inventory WHERE workspace_id = ? AND owner_id = ?) AND NOT EXISTS (SELECT 1 FROM project_dependencies WHERE owner_id = ? AND (project_id = ? OR depends_on_project_id = ?))"
    ).bind(
      nowIso,
      actorId,
      approvalId,
      ownerId,
      actorId,
      projectId,
      nowIso,
      ownerId,
      ownerId,
      actorId,
      projectId,
      ownerId,
      projectId,
      ownerId,
      projectId,
      ownerId,
      projectId,
      ownerId,
      ownerId,
      projectId,
      projectId
    ),
    env.DB.prepare(
      "DELETE FROM projects WHERE id = ? AND owner_id = ? AND EXISTS (SELECT 1 FROM action_approvals WHERE id = ? AND owner_id = ? AND requester_id = ? AND action = 'project.delete' AND target_type = 'project' AND target_id = ? AND risk_level = 'destructive' AND environment = 'other' AND status = 'consumed' AND consumed_by = ?)"
    ).bind(projectId, ownerId, approvalId, ownerId, actorId, projectId, actorId),
    env.DB.prepare(
      "INSERT INTO audit_events (id, owner_id, actor_id, action, target_type, target_id, provider_key, result, correlation_id, details_json) SELECT ?, ?, ?, 'project.deleted', 'project', ?, NULL, 'succeeded', NULL, ? WHERE changes() = 1"
    ).bind(auditId, ownerId, actorId, projectId, details)
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) !== 1) {
    const [currentChildren, currentTasks, currentResources, currentDependencies] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS total FROM projects WHERE parent_id = ? AND owner_id = ?").bind(projectId, ownerId).first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM tasks WHERE workspace_id = ? AND owner_id = ?").bind(projectId, ownerId).first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM resource_inventory WHERE workspace_id = ? AND owner_id = ?").bind(projectId, ownerId).first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM project_dependencies WHERE owner_id = ? AND (project_id = ? OR depends_on_project_id = ?)").bind(ownerId, projectId, projectId).first()
    ]);
    if ([currentChildren, currentTasks, currentResources, currentDependencies].some((row) => Number(row?.total ?? 0) > 0)) {
      throw new Error("project_delete_relationship_conflict");
    }
    throw new Error("project_delete_approval_invalid");
  }
  if (Number(results[1]?.meta?.changes ?? 0) !== 1) throw new Error("project_delete_conflict");
  if (Number(results[2]?.meta?.changes ?? 0) !== 1) throw new Error("project_delete_audit_failed");
  return { projectId, projectName: project.name, deletedShortcuts };
}
__name(deleteProjectWithApproval, "deleteProjectWithApproval");

// src/operations/action-execution-gate.ts
async function authorizeActionExecution(input, dependencies) {
  const { approvalId, ...policyInput } = input;
  if (policyInput.risk === "read") {
    return dependencies.evaluate({ ...policyInput, approval: null });
  }
  if (!approvalId) {
    return dependencies.evaluate({ ...policyInput, approval: null });
  }
  const approvalInput = {
    ownerId: policyInput.ownerId,
    actorId: policyInput.actorId,
    approvalId,
    action: policyInput.action,
    targetType: policyInput.targetType,
    targetId: policyInput.targetId,
    riskLevel: policyInput.risk,
    environment: policyInput.environment
  };
  const approval = await dependencies.getApproval(approvalInput);
  const decision = dependencies.evaluate({ ...policyInput, approval });
  if (!decision.allowed || !approval) return decision;
  const consumed = await dependencies.consumeApproval({ ...approvalInput, approverId: approval.approverId });
  if (!consumed) {
    return dependencies.evaluate({
      ...policyInput,
      approval: { ...approval, consumedAt: policyInput.now ?? Date.now() }
    });
  }
  return decision;
}
__name(authorizeActionExecution, "authorizeActionExecution");

// src/operations/action-policy.ts
var deny = /* @__PURE__ */ __name((reasonCode) => ({
  allowed: false,
  reasonCode
}), "deny");
function evaluateActionPolicy(input) {
  if (!input.ownerId || input.ownerId !== input.connectionOwnerId) return deny("owner_mismatch");
  if (input.connectionStatus !== "connected") return deny("connection_unavailable");
  if (!input.requiredCapability || !input.grantedCapabilities.includes(input.requiredCapability)) {
    return deny("capability_not_granted");
  }
  if (input.risk === "read") return { allowed: true, reasonCode: "allowed_read" };
  if (input.environment === "staging" && !input.flags.stagingWritesEnabled) {
    return deny("staging_writes_disabled");
  }
  if ((input.environment === "production" || input.risk === "production") && !input.flags.productionWritesEnabled) {
    return deny("production_writes_disabled");
  }
  if (input.risk === "external_execution" && !input.flags.externalExecutionEnabled) {
    return deny("external_execution_disabled");
  }
  if (input.risk === "paid_ai" && !input.flags.paidAiEnabled) {
    return deny("paid_ai_disabled");
  }
  const approval = input.approval;
  if (!approval) return deny("explicit_approval_required");
  if (!approval.id || approval.ownerId !== input.ownerId || approval.actorId !== input.actorId || !approval.approverId || approval.approverId === approval.actorId && !(input.risk === "reversible" && (input.environment === "development" || input.environment === "other")) || approval.action !== input.action || approval.targetType !== input.targetType || approval.targetId !== input.targetId || approval.risk !== input.risk || approval.environment !== input.environment) return deny("approval_mismatch");
  if (approval.consumedAt !== null) return deny("approval_already_consumed");
  const now = input.now ?? Date.now();
  if (!Number.isFinite(approval.approvedAt) || approval.approvedAt > now || !Number.isFinite(approval.expiresAt) || approval.expiresAt <= now) {
    return deny("approval_expired");
  }
  return { allowed: true, reasonCode: "allowed_approved_action" };
}
__name(evaluateActionPolicy, "evaluateActionPolicy");

// src/operations/control-plane-authorization.ts
async function authorizeControlPlaneChange(env, input) {
  if (input.actorRole !== "owner" || !input.actorId) {
    return { allowed: false, reasonCode: "workspace_owner_required" };
  }
  const capability = "control_plane:credential_management";
  const policyInput = {
    ownerId: input.ownerId,
    actorId: input.actorId,
    connectionOwnerId: input.ownerId,
    connectionStatus: "connected",
    grantedCapabilities: [capability],
    requiredCapability: capability,
    targetId: input.targetId,
    risk: "sensitive",
    environment: "other",
    ...input.approvalId === void 0 ? {} : { approvalId: input.approvalId },
    flags: {
      stagingWritesEnabled: false,
      productionWritesEnabled: false,
      externalExecutionEnabled: false,
      paidAiEnabled: false
    },
    ...input.now === void 0 ? {} : { now: input.now }
  };
  const dependencies = {
    evaluate: evaluateActionPolicy,
    getApproval: /* @__PURE__ */ __name((approvalInput) => getUsableActionApproval(env, approvalInput), "getApproval"),
    consumeApproval: /* @__PURE__ */ __name((approvalInput) => consumeActionApproval(env, approvalInput), "consumeApproval")
  };
  const contracts = [{ action: input.action, targetType: input.targetType }];
  const legacyProviderConnectionApproval = input.action === "provider.connection.create" && input.targetType === "provider_catalog" && ["cloudflare", "supabase", "vercel"].includes(input.targetId);
  if (legacyProviderConnectionApproval) contracts.push({ action: "provider.connect", targetType: "provider" });
  let decision = { allowed: false, reasonCode: "explicit_approval_required" };
  for (const contract of contracts) {
    decision = await authorizeActionExecution({
      ...policyInput,
      action: contract.action,
      targetType: contract.targetType
    }, dependencies);
    if (decision.allowed || decision.reasonCode !== "explicit_approval_required") return decision;
  }
  return decision;
}
__name(authorizeControlPlaneChange, "authorizeControlPlaneChange");

// src/operations/organization-bootstrap-service.ts
var WORKSPACE_ID2 = "xuq-central-command-center";
async function bootstrapXuqOrganization(env, authenticatedSubject, authenticatedRole) {
  if (authenticatedRole !== "owner" || !/^github:\d{1,20}$/.test(authenticatedSubject)) {
    return { status: "not_authorized" };
  }
  try {
    const existing = await env.DB.prepare(
      "SELECT id FROM organizations WHERE id = ? LIMIT 1"
    ).bind(WORKSPACE_ID2).first();
    if (existing) return { status: "already_initialized" };
    const result = await env.DB.prepare(
      "INSERT INTO organizations (id, display_name, status, created_by_subject) SELECT ?, ?, 'active', ? WHERE NOT EXISTS (SELECT 1 FROM organizations WHERE id = ?)"
    ).bind(WORKSPACE_ID2, "X\xFBQ Central Command Center", authenticatedSubject, WORKSPACE_ID2).run();
    if (Number(result.meta?.changes ?? 0) === 1) {
      return { status: "created", organization_id: WORKSPACE_ID2 };
    }
    const after = await env.DB.prepare(
      "SELECT id FROM organizations WHERE id = ? LIMIT 1"
    ).bind(WORKSPACE_ID2).first();
    return after ? { status: "already_initialized" } : { status: "unavailable" };
  } catch {
    try {
      const after = await env.DB.prepare(
        "SELECT id FROM organizations WHERE id = ? LIMIT 1"
      ).bind(WORKSPACE_ID2).first();
      return after ? { status: "already_initialized" } : { status: "unavailable" };
    } catch {
      return { status: "unavailable" };
    }
  }
}
__name(bootstrapXuqOrganization, "bootstrapXuqOrganization");

// src/operations/task-service.ts
var TASK_STATUSES = /* @__PURE__ */ new Set(["inbox", "ready", "in_progress", "blocked", "completed", "cancelled"]);
var TASK_PRIORITIES = /* @__PURE__ */ new Set(["low", "normal", "high", "urgent"]);
var TASK_TRANSITIONS = {
  inbox: ["ready", "in_progress", "cancelled"],
  ready: ["inbox", "in_progress", "blocked", "cancelled"],
  in_progress: ["ready", "blocked", "completed", "cancelled"],
  blocked: ["ready", "in_progress", "cancelled"],
  completed: ["ready"],
  cancelled: ["inbox"]
};
var canTransitionTaskStatus = /* @__PURE__ */ __name((from, to) => from === to || TASK_TRANSITIONS[from].includes(to), "canTransitionTaskStatus");
var TASK_RUN_STATUSES = /* @__PURE__ */ new Set(["queued", "running", "succeeded", "failed", "cancelled"]);
var TASK_RUN_TRANSITIONS = {
  queued: ["running", "cancelled"],
  running: ["succeeded", "failed", "cancelled"],
  succeeded: [],
  failed: [],
  cancelled: []
};
var canTransitionTaskRunStatus = /* @__PURE__ */ __name((from, to) => from === to || TASK_RUN_TRANSITIONS[from].includes(to), "canTransitionTaskRunStatus");
async function listTaskRuns(env, ownerId, taskId) {
  const result = await env.DB.prepare(
    "SELECT * FROM task_runs WHERE owner_id = ? AND task_id = ? ORDER BY created_at DESC LIMIT 50"
  ).bind(ownerId, taskId).all();
  return result.results;
}
__name(listTaskRuns, "listTaskRuns");
async function createManualTaskRun(env, ownerId, actorId, taskId, idempotencyKey) {
  const task = await env.DB.prepare(
    "SELECT id, status FROM tasks WHERE id = ? AND owner_id = ?"
  ).bind(taskId, ownerId).first();
  if (!task) throw new Error("task_run_task_not_found");
  if (task.status === "completed" || task.status === "cancelled") throw new Error("task_run_task_terminal");
  const suppliedKey = idempotencyKey?.trim() || null;
  if (suppliedKey && suppliedKey.length > 128) throw new Error("task_run_idempotency_invalid");
  if (suppliedKey) {
    const existing = await env.DB.prepare(
      "SELECT * FROM task_runs WHERE owner_id = ? AND idempotency_key = ?"
    ).bind(ownerId, suppliedKey).first();
    if (existing) {
      if (existing.task_id !== taskId || existing.execution_mode !== "manual") throw new Error("task_run_idempotency_conflict");
      return existing;
    }
  }
  const key = suppliedKey || crypto.randomUUID();
  const id = crypto.randomUUID();
  try {
    const statements = [
      env.DB.prepare(
        "INSERT INTO task_runs (id, owner_id, task_id, execution_mode, status, idempotency_key) VALUES (?, ?, ?, 'manual', 'queued', ?)"
      ).bind(id, ownerId, taskId, key),
      env.DB.prepare(
        "INSERT INTO task_run_events (id, owner_id, task_id, run_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1"
      ).bind(
        crypto.randomUUID(),
        ownerId,
        taskId,
        id,
        actorId,
        "task_run.created",
        JSON.stringify({ execution_mode: "manual", status: "queued" })
      )
    ];
    const results = await env.DB.batch(statements);
    if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("task_run_create_failed");
  } catch (error) {
    const existing = await env.DB.prepare(
      "SELECT * FROM task_runs WHERE owner_id = ? AND idempotency_key = ?"
    ).bind(ownerId, key).first();
    if (existing) {
      if (existing.task_id === taskId && existing.execution_mode === "manual") return existing;
      throw new Error("task_run_idempotency_conflict");
    }
    throw error;
  }
  const run = await env.DB.prepare(
    "SELECT * FROM task_runs WHERE id = ? AND owner_id = ? AND task_id = ?"
  ).bind(id, ownerId, taskId).first();
  if (!run) throw new Error("task_run_create_failed");
  return run;
}
__name(createManualTaskRun, "createManualTaskRun");
var MAX_TASK_RUN_ATTEMPTS = 5;
async function retryFailedTaskRun(env, ownerId, actorId, runId) {
  const previous = await env.DB.prepare(
    "SELECT * FROM task_runs WHERE id = ? AND owner_id = ?"
  ).bind(runId, ownerId).first();
  if (!previous) throw new Error("task_run_not_found");
  if (previous.execution_mode !== "manual") throw new Error("task_run_execution_disabled");
  if (previous.status !== "failed") throw new Error("task_run_retry_not_failed");
  const attemptNumber = Number(previous.attempt_number ?? 1) + 1;
  if (!Number.isInteger(attemptNumber) || attemptNumber > MAX_TASK_RUN_ATTEMPTS) {
    throw new Error("task_run_retry_limit_reached");
  }
  const existing = await env.DB.prepare(
    "SELECT * FROM task_runs WHERE owner_id = ? AND retry_of_run_id = ?"
  ).bind(ownerId, runId).first();
  if (existing) {
    if (existing.task_id !== previous.task_id || existing.execution_mode !== "manual" || Number(existing.attempt_number ?? 1) !== attemptNumber) {
      throw new Error("task_run_retry_integrity_conflict");
    }
    return existing;
  }
  const task = await env.DB.prepare(
    "SELECT id, status FROM tasks WHERE id = ? AND owner_id = ?"
  ).bind(previous.task_id, ownerId).first();
  if (!task) throw new Error("task_run_task_not_found");
  if (task.status === "completed" || task.status === "cancelled") throw new Error("task_run_task_terminal");
  const retryId = crypto.randomUUID();
  const retryKey = "task-retry:" + previous.id + ":" + attemptNumber;
  try {
    const results = await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO task_runs (id, owner_id, task_id, execution_mode, status, idempotency_key, retry_of_run_id, attempt_number) VALUES (?, ?, ?, 'manual', 'queued', ?, ?, ?)"
      ).bind(retryId, ownerId, previous.task_id, retryKey, previous.id, attemptNumber),
      env.DB.prepare(
        "INSERT INTO task_run_events (id, owner_id, task_id, run_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1"
      ).bind(
        crypto.randomUUID(),
        ownerId,
        previous.task_id,
        retryId,
        actorId,
        "task_run.retry.created",
        JSON.stringify({ retry_of_run_id: previous.id, attempt_number: attemptNumber, previous_error_code: previous.error_code })
      )
    ]);
    if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("task_run_retry_create_failed");
  } catch (error) {
    const raced = await env.DB.prepare(
      "SELECT * FROM task_runs WHERE owner_id = ? AND retry_of_run_id = ?"
    ).bind(ownerId, runId).first();
    if (raced) {
      if (raced.task_id !== previous.task_id || raced.execution_mode !== "manual" || Number(raced.attempt_number ?? 1) !== attemptNumber) {
        throw new Error("task_run_retry_integrity_conflict");
      }
      return raced;
    }
    throw error;
  }
  const retry = await env.DB.prepare(
    "SELECT * FROM task_runs WHERE id = ? AND owner_id = ? AND task_id = ?"
  ).bind(retryId, ownerId, previous.task_id).first();
  if (!retry) throw new Error("task_run_retry_create_failed");
  return retry;
}
__name(retryFailedTaskRun, "retryFailedTaskRun");
async function updateTaskRunStatus(env, ownerId, actorId, runId, status, resultSummary = "", errorCode = null) {
  if (!TASK_RUN_STATUSES.has(status)) throw new Error("task_run_status_invalid");
  const current = await env.DB.prepare(
    "SELECT * FROM task_runs WHERE id = ? AND owner_id = ?"
  ).bind(runId, ownerId).first();
  if (!current) return null;
  if (current.execution_mode !== "manual") throw new Error("task_run_execution_disabled");
  if (!canTransitionTaskRunStatus(current.status, status)) throw new Error("task_run_transition_invalid");
  if (resultSummary.length > 2e3) throw new Error("task_run_summary_invalid");
  if (errorCode && !/^[a-z0-9_.-]{1,80}$/i.test(errorCode)) throw new Error("task_run_error_code_invalid");
  if (status !== current.status) {
    const started = status === "running" ? "started_at = COALESCE(started_at, CURRENT_TIMESTAMP)," : "";
    const finished = ["succeeded", "failed", "cancelled"].includes(status) ? "finished_at = CURRENT_TIMESTAMP," : "";
    const update = env.DB.prepare(
      "UPDATE task_runs SET status = ?, result_summary = ?, error_code = ?, " + started + " " + finished + " updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = ? AND execution_mode = 'manual'"
    ).bind(status, resultSummary.trim(), errorCode, runId, ownerId, current.status);
    const event = env.DB.prepare(
      "INSERT INTO task_run_events (id, owner_id, task_id, run_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1"
    ).bind(
      crypto.randomUUID(),
      ownerId,
      current.task_id,
      runId,
      actorId,
      "task_run.status.changed",
      JSON.stringify({ from: current.status, to: status, error_code: errorCode })
    );
    const results = await env.DB.batch([update, event]);
    if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("task_run_status_conflict");
  }
  return await env.DB.prepare(
    "SELECT * FROM task_runs WHERE id = ? AND owner_id = ?"
  ).bind(runId, ownerId).first();
}
__name(updateTaskRunStatus, "updateTaskRunStatus");
async function listTaskRunEvents(env, ownerId, runId) {
  const result = await env.DB.prepare(
    "SELECT id, task_id, run_id, actor_id, event_type, details_json, created_at FROM task_run_events WHERE owner_id = ? AND run_id = ? ORDER BY created_at DESC LIMIT 100"
  ).bind(ownerId, runId).all();
  return result.results.map((row) => {
    let details = {};
    try {
      details = JSON.parse(String(row.details_json ?? "{}"));
    } catch {
      details = {};
    }
    return { ...row, details };
  });
}
__name(listTaskRunEvents, "listTaskRunEvents");
async function listTasks(env, ownerId, status, limit = 100) {
  const requestedLimit = Number.isFinite(limit) ? Math.trunc(limit) : 100;
  const safeLimit = Math.max(1, Math.min(100, requestedLimit));
  if (status && !TASK_STATUSES.has(status)) throw new Error("task_status_invalid");
  const query = status ? "SELECT * FROM tasks WHERE owner_id = ? AND status = ? ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, sort_order, updated_at DESC LIMIT ?" : "SELECT * FROM tasks WHERE owner_id = ? ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, sort_order, updated_at DESC LIMIT ?";
  const result = status ? await env.DB.prepare(query).bind(ownerId, status, safeLimit).all() : await env.DB.prepare(query).bind(ownerId, safeLimit).all();
  return result.results;
}
__name(listTasks, "listTasks");
async function createTask(env, ownerId, actorId, input) {
  const title = input.title.trim();
  const description = (input.description ?? "").trim();
  const priority = input.priority ?? "normal";
  const workspaceId = input.workspaceId ?? null;
  const dueAt = input.dueAt ?? null;
  if (title.length < 1 || title.length > 120) throw new Error("task_title_invalid");
  if (description.length > 4e3) throw new Error("task_description_invalid");
  if (!TASK_PRIORITIES.has(priority)) throw new Error("task_priority_invalid");
  if (workspaceId && !await ownsProject(env, ownerId, workspaceId)) throw new Error("task_workspace_not_found");
  if (dueAt && (!Number.isFinite(Date.parse(dueAt)) || new Date(dueAt).toISOString() !== dueAt)) throw new Error("task_due_date_invalid");
  const id = crypto.randomUUID();
  const statements = [
    env.DB.prepare(
      "INSERT INTO tasks (id, owner_id, workspace_id, title, description, status, priority, due_at) VALUES (?, ?, ?, ?, ?, 'inbox', ?, ?)"
    ).bind(id, ownerId, workspaceId, title, description, priority, dueAt),
    env.DB.prepare(
      "INSERT INTO task_events (id, owner_id, task_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1"
    ).bind(
      crypto.randomUUID(),
      ownerId,
      id,
      actorId,
      "task.created",
      JSON.stringify({ status: "inbox", priority, workspace_id: workspaceId })
    )
  ];
  const results = await env.DB.batch(statements);
  if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("task_create_failed");
  const task = await env.DB.prepare("SELECT * FROM tasks WHERE id = ? AND owner_id = ?").bind(id, ownerId).first();
  if (!task) throw new Error("task_create_failed");
  return task;
}
__name(createTask, "createTask");
async function updateTask(env, ownerId, actorId, taskId, input) {
  const current = await env.DB.prepare("SELECT * FROM tasks WHERE id = ? AND owner_id = ?").bind(taskId, ownerId).first();
  if (!current) return null;
  const nextStatus = input.status ?? current.status;
  const nextPriority = input.priority ?? current.priority;
  if (!TASK_STATUSES.has(nextStatus)) throw new Error("task_status_invalid");
  if (!TASK_PRIORITIES.has(nextPriority)) throw new Error("task_priority_invalid");
  if (!canTransitionTaskStatus(current.status, nextStatus)) throw new Error("task_transition_invalid");
  const title = input.title === void 0 ? current.title : input.title.trim();
  const description = input.description === void 0 ? current.description : input.description.trim();
  const workspaceId = input.workspaceId === void 0 ? current.workspace_id : input.workspaceId;
  const dueAt = input.dueAt === void 0 ? current.due_at : input.dueAt;
  if (title.length < 1 || title.length > 120) throw new Error("task_title_invalid");
  if (description.length > 4e3) throw new Error("task_description_invalid");
  if (workspaceId && !await ownsProject(env, ownerId, workspaceId)) throw new Error("task_workspace_not_found");
  if (dueAt && (!Number.isFinite(Date.parse(dueAt)) || new Date(dueAt).toISOString() !== dueAt)) throw new Error("task_due_date_invalid");
  const completedAt = nextStatus === "completed" ? current.completed_at ?? (/* @__PURE__ */ new Date()).toISOString() : null;
  const changed = {};
  if (title !== current.title) changed.title = true;
  if (description !== current.description) changed.description = true;
  if (nextStatus !== current.status) changed.status = { from: current.status, to: nextStatus };
  if (nextPriority !== current.priority) changed.priority = { from: current.priority, to: nextPriority };
  if (workspaceId !== current.workspace_id) changed.workspace_id = workspaceId;
  if (dueAt !== current.due_at) changed.due_at = dueAt;
  const update = env.DB.prepare(
    "UPDATE tasks SET workspace_id = ?, title = ?, description = ?, status = ?, priority = ?, due_at = ?, completed_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = ? AND priority = ? AND title = ? AND description = ? AND workspace_id IS ? AND due_at IS ? AND completed_at IS ? AND updated_at = ?"
  ).bind(
    workspaceId,
    title,
    description,
    nextStatus,
    nextPriority,
    dueAt,
    completedAt,
    taskId,
    ownerId,
    current.status,
    current.priority,
    current.title,
    current.description,
    current.workspace_id,
    current.due_at,
    current.completed_at,
    current.updated_at
  );
  const statements = [update];
  if (Object.keys(changed).length) {
    statements.push(env.DB.prepare(
      "INSERT INTO task_events (id, owner_id, task_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1"
    ).bind(crypto.randomUUID(), ownerId, taskId, actorId, "task.updated", JSON.stringify(changed)));
  }
  const results = await env.DB.batch(statements);
  if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("task_update_conflict");
  return await env.DB.prepare("SELECT * FROM tasks WHERE id = ? AND owner_id = ?").bind(taskId, ownerId).first();
}
__name(updateTask, "updateTask");
async function addTaskDependency(env, ownerId, actorId, taskId, dependsOnTaskId) {
  if (taskId === dependsOnTaskId) throw new Error("task_dependency_cycle");
  const [task, blocker] = await Promise.all([
    env.DB.prepare("SELECT id FROM tasks WHERE id = ? AND owner_id = ?").bind(taskId, ownerId).first(),
    env.DB.prepare("SELECT id FROM tasks WHERE id = ? AND owner_id = ?").bind(dependsOnTaskId, ownerId).first()
  ]);
  if (!task || !blocker) throw new Error("task_not_found");
  const statements = [
    env.DB.prepare(
      "INSERT OR IGNORE INTO task_dependencies (id, owner_id, task_id, depends_on_task_id) SELECT ?, ?, ?, ? WHERE NOT EXISTS (WITH RECURSIVE reachable(id) AS (SELECT depends_on_task_id FROM task_dependencies WHERE owner_id = ? AND task_id = ? UNION SELECT d.depends_on_task_id FROM task_dependencies d JOIN reachable r ON d.task_id = r.id WHERE d.owner_id = ?) SELECT 1 FROM reachable WHERE id = ?)"
    ).bind(crypto.randomUUID(), ownerId, taskId, dependsOnTaskId, ownerId, dependsOnTaskId, ownerId, taskId),
    env.DB.prepare(
      "INSERT INTO task_events (id, owner_id, task_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1"
    ).bind(
      crypto.randomUUID(),
      ownerId,
      taskId,
      actorId,
      "task.dependency.added",
      JSON.stringify({ depends_on_task_id: dependsOnTaskId })
    )
  ];
  const results = await env.DB.batch(statements);
  if ((results[0]?.meta?.changes ?? 0) === 0) {
    const existing = await env.DB.prepare(
      "SELECT id FROM task_dependencies WHERE owner_id = ? AND task_id = ? AND depends_on_task_id = ?"
    ).bind(ownerId, taskId, dependsOnTaskId).first();
    if (existing) return;
    throw new Error("task_dependency_cycle");
  }
}
__name(addTaskDependency, "addTaskDependency");
async function listTaskDependencies(env, ownerId, taskId) {
  const result = await env.DB.prepare(
    "SELECT t.id, t.title, t.status FROM task_dependencies d JOIN tasks t ON t.id = d.depends_on_task_id WHERE d.owner_id = ? AND d.task_id = ? AND t.owner_id = ? ORDER BY t.title"
  ).bind(ownerId, taskId, ownerId).all();
  return result.results;
}
__name(listTaskDependencies, "listTaskDependencies");
async function listTaskEvents(env, ownerId, taskId) {
  const result = await env.DB.prepare(
    "SELECT e.id, e.task_id, e.actor_id, e.event_type, e.details_json, e.created_at FROM task_events e JOIN tasks t ON t.id = e.task_id WHERE e.owner_id = ? AND e.task_id = ? AND t.owner_id = ? ORDER BY e.created_at DESC, e.id DESC LIMIT 100"
  ).bind(ownerId, taskId, ownerId).all();
  return result.results.map((row) => {
    let details = {};
    try {
      details = JSON.parse(String(row.details_json ?? "{}"));
    } catch {
      details = {};
    }
    return { id: row.id, task_id: row.task_id, actor_id: row.actor_id, event_type: row.event_type, details, created_at: row.created_at };
  });
}
__name(listTaskEvents, "listTaskEvents");

// src/operations/project-dependency-service.ts
async function listProjectDependencies(env, ownerId, projectId) {
  const project = await env.DB.prepare("SELECT id FROM projects WHERE id = ? AND owner_id = ?").bind(projectId, ownerId).first();
  if (!project) throw new Error("project_not_found");
  const result = await env.DB.prepare(
    "SELECT d.id, d.project_id, d.depends_on_project_id, p.name AS depends_on_name, d.created_at FROM project_dependencies d JOIN projects p ON p.id = d.depends_on_project_id AND p.owner_id = d.owner_id WHERE d.owner_id = ? AND d.project_id = ? ORDER BY p.name, d.id"
  ).bind(ownerId, projectId).all();
  return result.results;
}
__name(listProjectDependencies, "listProjectDependencies");
function projectDependencyGraphHasCycle(existingEdges, projectId, dependencyIds) {
  const graph = /* @__PURE__ */ new Map();
  const addEdge = /* @__PURE__ */ __name((from, to) => {
    const edges = graph.get(from) ?? /* @__PURE__ */ new Set();
    edges.add(to);
    graph.set(from, edges);
  }, "addEdge");
  for (const edge of existingEdges) {
    if (edge.project_id !== projectId) addEdge(edge.project_id, edge.depends_on_project_id);
  }
  for (const dependencyId of dependencyIds) addEdge(projectId, dependencyId);
  const visiting = /* @__PURE__ */ new Set();
  const visited = /* @__PURE__ */ new Set();
  const hasCycle = /* @__PURE__ */ __name((node) => {
    if (visiting.has(node)) return true;
    if (visited.has(node)) return false;
    visiting.add(node);
    for (const dependency of graph.get(node) ?? []) if (hasCycle(dependency)) return true;
    visiting.delete(node);
    visited.add(node);
    return false;
  }, "hasCycle");
  for (const node of graph.keys()) if (hasCycle(node)) return true;
  return false;
}
__name(projectDependencyGraphHasCycle, "projectDependencyGraphHasCycle");
async function replaceProjectDependencies(env, ownerId, actorId, projectId, dependencyIdsValue) {
  if (!Array.isArray(dependencyIdsValue) || dependencyIdsValue.length > 100 || dependencyIdsValue.some((id) => typeof id !== "string" || !id.trim() || id.length > 80)) {
    throw new Error("project_dependencies_invalid");
  }
  const dependencyIds = [...new Set(dependencyIdsValue)];
  if (dependencyIds.length !== dependencyIdsValue.length) throw new Error("project_dependencies_duplicate");
  if (dependencyIds.includes(projectId)) throw new Error("project_dependency_self");
  const project = await env.DB.prepare("SELECT id FROM projects WHERE id = ? AND owner_id = ?").bind(projectId, ownerId).first();
  if (!project) throw new Error("project_not_found");
  if (dependencyIds.length) {
    const placeholders = dependencyIds.map(() => "?").join(", ");
    const owned = await env.DB.prepare(
      "SELECT id FROM projects WHERE owner_id = ? AND id IN (" + placeholders + ")"
    ).bind(ownerId, ...dependencyIds).all();
    if (owned.results.length !== dependencyIds.length) throw new Error("project_dependency_not_found");
  }
  const existing = await env.DB.prepare(
    "SELECT project_id, depends_on_project_id FROM project_dependencies WHERE owner_id = ?"
  ).bind(ownerId).all();
  if (projectDependencyGraphHasCycle(existing.results, projectId, dependencyIds)) throw new Error("project_dependency_cycle");
  const statements = [
    env.DB.prepare("DELETE FROM project_dependencies WHERE owner_id = ? AND project_id = ?").bind(ownerId, projectId),
    ...dependencyIds.map((dependencyId) => env.DB.prepare(
      "INSERT INTO project_dependencies (id, owner_id, project_id, depends_on_project_id, created_by) VALUES (?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), ownerId, projectId, dependencyId, actorId)),
    env.DB.prepare(
      "INSERT INTO audit_events (id, owner_id, actor_id, action, target_type, target_id, result, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), ownerId, actorId, "project.dependencies.replaced", "project", projectId, "succeeded", JSON.stringify({ dependency_ids: dependencyIds }))
  ];
  await env.DB.batch(statements);
  return listProjectDependencies(env, ownerId, projectId);
}
__name(replaceProjectDependencies, "replaceProjectDependencies");
function buildProjectImpactReport(projects, edges, projectId) {
  const project = projects.find((item) => item.id === projectId);
  if (!project) throw new Error("project_not_found");
  const dependents = /* @__PURE__ */ new Map();
  for (const edge of edges) {
    const values = dependents.get(edge.depends_on_project_id) ?? /* @__PURE__ */ new Set();
    values.add(edge.project_id);
    dependents.set(edge.depends_on_project_id, values);
  }
  const depthById = /* @__PURE__ */ new Map();
  const queue = [{ id: projectId, depth: 0 }];
  depthById.set(projectId, 0);
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor];
    for (const dependentId of dependents.get(current.id) ?? []) {
      if (depthById.has(dependentId)) continue;
      depthById.set(dependentId, current.depth + 1);
      queue.push({ id: dependentId, depth: current.depth + 1 });
    }
  }
  const byId = new Map(projects.map((item) => [item.id, item]));
  const impactedProjects = [...depthById.entries()].filter(([id]) => id !== projectId).map(([id, depth]) => {
    const item = byId.get(id);
    if (!item) return null;
    return {
      ...item,
      dependency_depth: depth,
      impact_type: depth === 1 ? "direct" : "transitive"
    };
  }).filter((item) => item !== null).sort((a, b) => a.dependency_depth - b.dependency_depth || a.name.localeCompare(b.name));
  const directDependents = impactedProjects.filter((item) => item.impact_type === "direct").length;
  return {
    project,
    direct_dependents: directDependents,
    transitive_dependents: impactedProjects.length - directDependents,
    total_impacted_projects: impactedProjects.length,
    impacted_projects: impactedProjects,
    generated_at: (/* @__PURE__ */ new Date()).toISOString()
  };
}
__name(buildProjectImpactReport, "buildProjectImpactReport");
async function getProjectImpactReport(env, ownerId, projectId) {
  const [projects, dependencies] = await Promise.all([
    env.DB.prepare("SELECT id, name, kind, status FROM projects WHERE owner_id = ? ORDER BY name COLLATE NOCASE").bind(ownerId).all(),
    env.DB.prepare("SELECT project_id, depends_on_project_id FROM project_dependencies WHERE owner_id = ?").bind(ownerId).all()
  ]);
  return buildProjectImpactReport(projects.results, dependencies.results, projectId);
}
__name(getProjectImpactReport, "getProjectImpactReport");

// src/operations/task-enhancements-service.ts
async function listTaskTemplates(env, ownerId) {
  const result = await env.DB.prepare(
    "SELECT id, title, description, priority, due_offset_days, created_from_task_id, created_at, updated_at FROM task_templates WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100"
  ).bind(ownerId).all();
  return result.results;
}
__name(listTaskTemplates, "listTaskTemplates");
async function createTaskTemplateFromTask(env, ownerId, taskId, dueOffsetDays) {
  if (dueOffsetDays !== null && (!Number.isInteger(dueOffsetDays) || dueOffsetDays < 0 || dueOffsetDays > 365)) {
    throw new Error("task_template_due_offset_invalid");
  }
  const task = await env.DB.prepare(
    "SELECT id, title, description, priority FROM tasks WHERE id = ? AND owner_id = ?"
  ).bind(taskId, ownerId).first();
  if (!task) throw new Error("task_template_source_not_found");
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO task_templates (id, owner_id, title, description, priority, due_offset_days, created_from_task_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, ownerId, task.title, task.description, task.priority, dueOffsetDays, task.id).run();
  const template = await env.DB.prepare(
    "SELECT id, title, description, priority, due_offset_days, created_from_task_id, created_at, updated_at FROM task_templates WHERE id = ? AND owner_id = ?"
  ).bind(id, ownerId).first();
  if (!template) throw new Error("task_template_create_failed");
  return template;
}
__name(createTaskTemplateFromTask, "createTaskTemplateFromTask");
async function createTaskFromTemplate(env, ownerId, actorId, templateId, workspaceId) {
  const template = await env.DB.prepare(
    "SELECT title, description, priority, due_offset_days FROM task_templates WHERE id = ? AND owner_id = ?"
  ).bind(templateId, ownerId).first();
  if (!template) throw new Error("task_template_not_found");
  let dueAt = null;
  if (template.due_offset_days !== null) {
    const due = /* @__PURE__ */ new Date();
    due.setUTCDate(due.getUTCDate() + template.due_offset_days);
    dueAt = due.toISOString();
  }
  return createTask(env, ownerId, actorId, {
    title: template.title,
    description: template.description,
    priority: template.priority,
    workspaceId,
    dueAt
  });
}
__name(createTaskFromTemplate, "createTaskFromTemplate");
async function deleteTaskTemplate(env, ownerId, templateId) {
  const result = await env.DB.prepare(
    "DELETE FROM task_templates WHERE id = ? AND owner_id = ?"
  ).bind(templateId, ownerId).run();
  return (result.meta?.changes ?? 0) === 1;
}
__name(deleteTaskTemplate, "deleteTaskTemplate");
async function listTaskComments(env, ownerId, taskId) {
  const result = await env.DB.prepare(
    "SELECT id, task_id, actor_id, body, created_at FROM task_comments WHERE owner_id = ? AND task_id = ? ORDER BY created_at DESC LIMIT 100"
  ).bind(ownerId, taskId).all();
  return result.results;
}
__name(listTaskComments, "listTaskComments");
async function createTaskComment(env, ownerId, actorId, taskId, bodyInput) {
  const body = bodyInput.trim();
  if (body.length < 1 || body.length > 2e3) throw new Error("task_comment_body_invalid");
  const task = await env.DB.prepare(
    "SELECT id FROM tasks WHERE id = ? AND owner_id = ?"
  ).bind(taskId, ownerId).first();
  if (!task) throw new Error("task_comment_task_not_found");
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO task_comments (id, owner_id, task_id, actor_id, body) VALUES (?, ?, ?, ?, ?)"
    ).bind(id, ownerId, taskId, actorId, body),
    env.DB.prepare(
      "INSERT INTO task_events (id, owner_id, task_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, 'task.comment.added', ?)"
    ).bind(crypto.randomUUID(), ownerId, taskId, actorId, JSON.stringify({ comment_id: id }))
  ]);
  const comment = await env.DB.prepare(
    "SELECT id, task_id, actor_id, body, created_at FROM task_comments WHERE id = ? AND owner_id = ? AND task_id = ?"
  ).bind(id, ownerId, taskId).first();
  if (!comment) throw new Error("task_comment_create_failed");
  return comment;
}
__name(createTaskComment, "createTaskComment");

// src/operations/agent-service.ts
var AGENT_STATUSES = /* @__PURE__ */ new Set(["draft", "available", "paused", "archived"]);
var AGENT_TYPES = /* @__PURE__ */ new Set(["ai", "human", "system"]);
var AGENT_OPERATING_MODES = /* @__PURE__ */ new Set(["manual_only", "approval_required"]);
var ASSIGNMENT_STATUSES = /* @__PURE__ */ new Set(["proposed", "accepted", "declined", "cancelled", "completed"]);
var ASSIGNMENT_TRANSITIONS = {
  proposed: ["accepted", "declined", "cancelled"],
  accepted: ["completed", "cancelled"],
  declined: [],
  cancelled: [],
  completed: []
};
var AGENT_STATUS_TRANSITIONS = {
  draft: ["available", "paused", "archived"],
  available: ["paused", "archived"],
  paused: ["available", "archived"],
  archived: []
};
var canTransitionAgentStatus = /* @__PURE__ */ __name((from, to) => from === to || AGENT_STATUS_TRANSITIONS[from].includes(to), "canTransitionAgentStatus");
var canTransitionAssignmentStatus = /* @__PURE__ */ __name((from, to) => from === to || ASSIGNMENT_TRANSITIONS[from].includes(to), "canTransitionAssignmentStatus");
async function listAgents(env, ownerId) {
  const result = await env.DB.prepare(
    "SELECT * FROM agent_profiles WHERE owner_id = ? ORDER BY CASE status WHEN 'available' THEN 0 WHEN 'draft' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END, display_name"
  ).bind(ownerId).all();
  return result.results;
}
__name(listAgents, "listAgents");
async function createAgent(env, ownerId, actorId, input) {
  const displayName = input.displayName.trim();
  const role = input.role.trim();
  const description = (input.description ?? "").trim();
  const agentType = input.agentType ?? "ai";
  const operatingMode = input.operatingMode ?? "manual_only";
  const providerKey = input.providerKey?.trim() || null;
  const modelKey = input.modelKey?.trim() || null;
  const capabilities = Array.isArray(input.capabilities) ? [...new Set(input.capabilities.map((item) => item.trim()).filter(Boolean))].slice(0, 20) : [];
  if (displayName.length < 1 || displayName.length > 100) throw new Error("agent_name_invalid");
  if (role.length < 1 || role.length > 80) throw new Error("agent_role_invalid");
  if (description.length > 2e3) throw new Error("agent_description_invalid");
  if (!AGENT_TYPES.has(agentType)) throw new Error("agent_type_invalid");
  if (!AGENT_OPERATING_MODES.has(operatingMode)) throw new Error("agent_mode_invalid");
  if (providerKey && !/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(providerKey)) throw new Error("agent_provider_invalid");
  if (modelKey && !/^[a-z0-9][a-z0-9._:/-]{0,99}$/i.test(modelKey)) throw new Error("agent_model_invalid");
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO agent_profiles (id, owner_id, display_name, role, description, agent_type, provider_key, model_key, capabilities_json, operating_mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, ownerId, displayName, role, description, agentType, providerKey, modelKey, JSON.stringify(capabilities), operatingMode),
    env.DB.prepare(
      "INSERT INTO agent_events (id, owner_id, agent_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1"
    ).bind(
      crypto.randomUUID(),
      ownerId,
      id,
      actorId,
      "agent.created",
      JSON.stringify({ agent_type: agentType, status: "draft", operating_mode: operatingMode, capabilities })
    )
  ]);
  const agent = await env.DB.prepare("SELECT * FROM agent_profiles WHERE id = ? AND owner_id = ?").bind(id, ownerId).first();
  if (!agent) throw new Error("agent_create_failed");
  return agent;
}
__name(createAgent, "createAgent");
async function updateAgentStatus(env, ownerId, actorId, agentId, status) {
  if (!AGENT_STATUSES.has(status)) throw new Error("agent_status_invalid");
  const current = await env.DB.prepare("SELECT * FROM agent_profiles WHERE id = ? AND owner_id = ?").bind(agentId, ownerId).first();
  if (!current) return null;
  if (!canTransitionAgentStatus(current.status, status)) throw new Error("agent_status_transition_invalid");
  if (status !== current.status) {
    const results = await env.DB.batch([
      env.DB.prepare(
        "UPDATE agent_profiles SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = ?"
      ).bind(status, agentId, ownerId, current.status),
      env.DB.prepare(
        "INSERT INTO agent_events (id, owner_id, agent_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1"
      ).bind(
        crypto.randomUUID(),
        ownerId,
        agentId,
        actorId,
        "agent.status.changed",
        JSON.stringify({ from: current.status, to: status })
      )
    ]);
    if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("agent_status_conflict");
  }
  return await env.DB.prepare("SELECT * FROM agent_profiles WHERE id = ? AND owner_id = ?").bind(agentId, ownerId).first();
}
__name(updateAgentStatus, "updateAgentStatus");
async function listAgentAssignments(env, ownerId, taskId) {
  const result = taskId ? await env.DB.prepare(
    "SELECT x.id, x.task_id, x.agent_id, a.display_name AS agent_name, x.status, x.notes, x.assigned_by, x.created_at, x.updated_at FROM agent_assignments x JOIN tasks t ON t.id = x.task_id JOIN agent_profiles a ON a.id = x.agent_id WHERE x.owner_id = ? AND x.task_id = ? AND t.owner_id = ? AND a.owner_id = ? ORDER BY x.created_at DESC"
  ).bind(ownerId, taskId, ownerId, ownerId).all() : await env.DB.prepare(
    "SELECT x.id, x.task_id, x.agent_id, a.display_name AS agent_name, x.status, x.notes, x.assigned_by, x.created_at, x.updated_at FROM agent_assignments x JOIN tasks t ON t.id = x.task_id JOIN agent_profiles a ON a.id = x.agent_id WHERE x.owner_id = ? AND t.owner_id = ? AND a.owner_id = ? ORDER BY x.created_at DESC LIMIT 100"
  ).bind(ownerId, ownerId, ownerId).all();
  return result.results;
}
__name(listAgentAssignments, "listAgentAssignments");
async function assignAgentToTask(env, ownerId, actorId, taskId, agentId, notes = "") {
  const [task, agent] = await Promise.all([
    env.DB.prepare("SELECT id, status FROM tasks WHERE id = ? AND owner_id = ?").bind(taskId, ownerId).first(),
    env.DB.prepare("SELECT id, status FROM agent_profiles WHERE id = ? AND owner_id = ?").bind(agentId, ownerId).first()
  ]);
  if (!task || !agent) throw new Error("agent_assignment_target_not_found");
  if (task.status === "completed" || task.status === "cancelled") throw new Error("agent_assignment_task_terminal");
  if (task.status === "blocked") throw new Error("agent_assignment_task_blocked");
  if (agent.status !== "available") throw new Error("agent_not_available");
  const open = await env.DB.prepare(
    "SELECT id FROM agent_assignments WHERE owner_id = ? AND task_id = ? AND status IN ('proposed','accepted')"
  ).bind(ownerId, taskId).first();
  if (open) throw new Error("task_already_assigned");
  const assignmentId = crypto.randomUUID();
  try {
    await env.DB.prepare(
      "INSERT INTO agent_assignments (id, owner_id, task_id, agent_id, status, assigned_by, updated_by, notes) VALUES (?, ?, ?, ?, 'proposed', ?, ?, ?)"
    ).bind(assignmentId, ownerId, taskId, agentId, actorId, actorId, notes.trim().slice(0, 1e3)).run();
  } catch (error) {
    const raced = await env.DB.prepare(
      "SELECT id FROM agent_assignments WHERE owner_id = ? AND task_id = ? AND status IN ('proposed','accepted')"
    ).bind(ownerId, taskId).first();
    if (raced) throw new Error("task_already_assigned");
    const databaseMessage = error instanceof Error ? error.message : String(error);
    if (databaseMessage.includes("agent assignment task is blocked")) {
      throw new Error("agent_assignment_task_blocked");
    }
    throw error;
  }
  const assignment = await env.DB.prepare(
    "SELECT x.id, x.task_id, x.agent_id, a.display_name AS agent_name, x.status, x.notes, x.assigned_by, x.created_at, x.updated_at FROM agent_assignments x JOIN agent_profiles a ON a.id = x.agent_id WHERE x.id = ? AND x.owner_id = ? AND a.owner_id = ?"
  ).bind(assignmentId, ownerId, ownerId).first();
  if (!assignment) throw new Error("agent_assignment_failed");
  return assignment;
}
__name(assignAgentToTask, "assignAgentToTask");
async function updateAgentAssignment(env, ownerId, actorId, assignmentId, status) {
  if (!ASSIGNMENT_STATUSES.has(status)) throw new Error("agent_assignment_status_invalid");
  const current = await env.DB.prepare(
    "SELECT id, task_id, agent_id, status FROM agent_assignments WHERE id = ? AND owner_id = ?"
  ).bind(assignmentId, ownerId).first();
  if (!current) return null;
  if (status !== current.status && !canTransitionAssignmentStatus(current.status, status)) {
    throw new Error("agent_assignment_transition_invalid");
  }
  if (status !== current.status) {
    const result = await env.DB.prepare(
      "UPDATE agent_assignments SET status = ?, updated_at = CURRENT_TIMESTAMP, updated_by = ? WHERE id = ? AND owner_id = ? AND status = ?"
    ).bind(status, actorId, assignmentId, ownerId, current.status).run();
    if ((result.meta?.changes ?? 0) !== 1) throw new Error("agent_assignment_conflict");
  }
  return await env.DB.prepare(
    "SELECT x.id, x.task_id, x.agent_id, a.display_name AS agent_name, x.status, x.notes, x.assigned_by, x.created_at, x.updated_at FROM agent_assignments x JOIN agent_profiles a ON a.id = x.agent_id WHERE x.id = ? AND x.owner_id = ? AND a.owner_id = ?"
  ).bind(assignmentId, ownerId, ownerId).first();
}
__name(updateAgentAssignment, "updateAgentAssignment");
async function listAgentEvents(env, ownerId, limitInput = 50, offsetInput = 0) {
  const limit = Number.isSafeInteger(limitInput) ? Math.min(Math.max(limitInput, 1), 100) : 50;
  const offset = Number.isSafeInteger(offsetInput) ? Math.min(Math.max(offsetInput, 0), 1e6) : 0;
  const result = await env.DB.prepare(
    "SELECT id, agent_id, task_id, assignment_id, actor_id, event_type, details_json, created_at FROM agent_events WHERE owner_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?"
  ).bind(ownerId, limit, offset).all();
  return result.results.map((row) => {
    let details = {};
    try {
      details = JSON.parse(String(row.details_json ?? "{}"));
    } catch {
      details = {};
    }
    return { ...row, details };
  });
}
__name(listAgentEvents, "listAgentEvents");
async function getAgentPerformanceOverview(env, ownerId) {
  const result = await env.DB.prepare(
    `SELECT a.id AS agent_id, a.display_name AS agent_name, a.status AS agent_status,
      COUNT(x.id) AS total_assignments,
      SUM(CASE WHEN x.status IN ('proposed','accepted') THEN 1 ELSE 0 END) AS open_assignments,
      SUM(CASE WHEN x.status = 'completed' THEN 1 ELSE 0 END) AS completed_assignments,
      SUM(CASE WHEN x.status = 'declined' THEN 1 ELSE 0 END) AS declined_assignments,
      SUM(CASE WHEN x.status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_assignments,
      MAX(x.updated_at) AS last_assignment_activity
     FROM agent_profiles a
     LEFT JOIN agent_assignments x ON x.agent_id = a.id AND x.owner_id = a.owner_id
     WHERE a.owner_id = ?
     GROUP BY a.id, a.display_name, a.status
     ORDER BY a.display_name COLLATE NOCASE`
  ).bind(ownerId).all();
  return result.results.map((row) => {
    const completed = Number(row.completed_assignments || 0);
    const declined = Number(row.declined_assignments || 0);
    const cancelled = Number(row.cancelled_assignments || 0);
    const resolved = completed + declined + cancelled;
    return {
      ...row,
      total_assignments: Number(row.total_assignments || 0),
      open_assignments: Number(row.open_assignments || 0),
      completed_assignments: completed,
      declined_assignments: declined,
      cancelled_assignments: cancelled,
      resolved_assignments: resolved,
      completion_rate: resolved ? Math.round(completed / resolved * 1e3) / 10 : null
    };
  });
}
__name(getAgentPerformanceOverview, "getAgentPerformanceOverview");
var normalizeRoutingText = /* @__PURE__ */ __name((value) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), "normalizeRoutingText");
function buildTaskRoutingPreview(task, agents, openAssignmentCounts) {
  const taskText = " " + normalizeRoutingText(task.title + " " + task.description) + " ";
  const candidates = agents.map((agent) => {
    let capabilities = [];
    try {
      capabilities = JSON.parse(agent.capabilities_json || "[]");
    } catch {
      capabilities = [];
    }
    const declared = Array.isArray(capabilities) ? capabilities.filter((item) => typeof item === "string").slice(0, 20) : [];
    const matchedCapabilities = declared.filter((capability) => {
      const normalized = normalizeRoutingText(capability);
      return normalized.length > 0 && taskText.includes(" " + normalized + " ");
    });
    const role = normalizeRoutingText(agent.role);
    const roleMatch = role.length > 0 && taskText.includes(" " + role + " ");
    const openAssignments = openAssignmentCounts.get(agent.id) ?? 0;
    const matchScore = matchedCapabilities.length * 10 + (roleMatch ? 2 : 0);
    const reason = matchedCapabilities.length ? "Matched declared capabilities: " + matchedCapabilities.join(", ") + (roleMatch ? "; role also matches." : ".") : roleMatch ? "Role text matches the task; no declared capability matched." : "No exact declared capability or role match; workload is only a tie-breaker.";
    return {
      agent_id: agent.id,
      agent_name: agent.display_name,
      role: agent.role,
      open_assignments: openAssignments,
      matched_capabilities: matchedCapabilities,
      match_score: matchScore,
      recommended: false,
      recommendation_reason: reason
    };
  }).sort((a, b) => b.match_score - a.match_score || a.open_assignments - b.open_assignments || a.agent_name.localeCompare(b.agent_name));
  const recommended = candidates.find((item) => item.match_score > 0);
  if (recommended) recommended.recommended = true;
  return {
    task,
    candidate_count: candidates.length,
    suggested_agent_id: recommended?.agent_id ?? null,
    candidates,
    routing_mode: "preview_only",
    automatic_assignment: false,
    execution_allowed: false,
    generated_at: (/* @__PURE__ */ new Date()).toISOString()
  };
}
__name(buildTaskRoutingPreview, "buildTaskRoutingPreview");
async function getTaskRoutingPreview(env, ownerId, taskId) {
  const task = await env.DB.prepare(
    "SELECT id, title, description, priority, status FROM tasks WHERE id = ? AND owner_id = ?"
  ).bind(taskId, ownerId).first();
  if (!task) throw new Error("task_not_found");
  const [agents, assignments] = await Promise.all([
    env.DB.prepare(
      "SELECT id, display_name, role, capabilities_json FROM agent_profiles WHERE owner_id = ? AND status = 'available' ORDER BY display_name"
    ).bind(ownerId).all(),
    env.DB.prepare(
      "SELECT agent_id, COUNT(*) AS open_assignments FROM agent_assignments WHERE owner_id = ? AND status IN ('proposed','accepted') GROUP BY agent_id"
    ).bind(ownerId).all()
  ]);
  const load = new Map(assignments.results.map((item) => [item.agent_id, Number(item.open_assignments || 0)]));
  return buildTaskRoutingPreview(task, agents.results, load);
}
__name(getTaskRoutingPreview, "getTaskRoutingPreview");

// src/operations/agent-governance-service.ts
var permissionKeys = /* @__PURE__ */ new Set([
  "tasks.read",
  "tasks.assign",
  "knowledge.read",
  "provider.read",
  "provider.write",
  "mcp.call",
  "ai.invoke_paid"
]);
var safelyApprovablePermissions = /* @__PURE__ */ new Set([
  "tasks.read",
  "tasks.assign",
  "knowledge.read",
  "provider.read"
]);
var recoveryTransitions = {
  open: ["investigating", "closed"],
  investigating: ["retry_planned", "resolved", "closed"],
  retry_planned: ["investigating", "resolved", "closed"],
  resolved: [],
  closed: []
};
async function getAgentGovernanceOverview(env, ownerId) {
  const [versions, permissions, trustAssessments, recoveryCases] = await Promise.all([
    env.DB.prepare("SELECT v.*, a.display_name AS agent_name FROM agent_versions v JOIN agent_profiles a ON a.id = v.agent_id AND a.owner_id = v.owner_id WHERE v.owner_id = ? ORDER BY v.created_at DESC, v.version_number DESC LIMIT 200").bind(ownerId).all(),
    env.DB.prepare("SELECT p.*, a.display_name AS agent_name FROM agent_permission_grants p JOIN agent_profiles a ON a.id = p.agent_id AND a.owner_id = p.owner_id WHERE p.owner_id = ? ORDER BY p.updated_at DESC LIMIT 200").bind(ownerId).all(),
    env.DB.prepare("SELECT t.*, a.display_name AS agent_name FROM agent_trust_assessments t JOIN agent_profiles a ON a.id = t.agent_id AND a.owner_id = t.owner_id WHERE t.owner_id = ? ORDER BY t.assessed_at DESC LIMIT 200").bind(ownerId).all(),
    env.DB.prepare("SELECT r.*, a.display_name AS agent_name FROM agent_recovery_cases r JOIN agent_profiles a ON a.id = r.agent_id AND a.owner_id = r.owner_id WHERE r.owner_id = ? ORDER BY r.updated_at DESC LIMIT 200").bind(ownerId).all()
  ]);
  return {
    versions: versions.results,
    permissions: permissions.results,
    trustAssessments: trustAssessments.results,
    recoveryCases: recoveryCases.results,
    executionEnabled: false,
    effectivePermissions: false,
    automaticRecoveryEnabled: false
  };
}
__name(getAgentGovernanceOverview, "getAgentGovernanceOverview");
async function createAgentVersion(env, ownerId, actorId, agentId, input) {
  const current = await env.DB.prepare("SELECT * FROM agent_profiles WHERE id = ? AND owner_id = ?").bind(agentId, ownerId).first();
  if (!current) throw new Error("agent_not_found");
  if (current.status === "archived") throw new Error("agent_archived");
  const displayName = (input.displayName ?? String(current.display_name)).trim();
  const role = (input.role ?? String(current.role)).trim();
  const description = (input.description ?? String(current.description)).trim();
  const capabilities = input.capabilities ?? (() => {
    try {
      const value = JSON.parse(String(current.capabilities_json || "[]"));
      return Array.isArray(value) ? value.filter((x) => typeof x === "string") : [];
    } catch {
      return [];
    }
  })();
  const cleanCapabilities = [...new Set(capabilities.map((x) => x.trim()).filter(Boolean))].slice(0, 20);
  const agentType = input.agentType ?? String(current.agent_type);
  const providerKey = input.providerKey === void 0 ? current.provider_key : input.providerKey?.trim() || null;
  const modelKey = input.modelKey === void 0 ? current.model_key : input.modelKey?.trim() || null;
  const operatingMode = input.operatingMode ?? String(current.operating_mode);
  if (!["ai", "human", "system"].includes(agentType)) throw new Error("agent_type_invalid");
  if (!["manual_only", "approval_required"].includes(operatingMode)) throw new Error("agent_mode_invalid");
  if (providerKey && !/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(providerKey)) throw new Error("agent_provider_invalid");
  if (modelKey && !/^[a-z0-9][a-z0-9._:/-]{0,99}$/i.test(modelKey)) throw new Error("agent_model_invalid");
  const changeNote = input.changeNote.trim();
  if (!displayName || displayName.length > 100) throw new Error("agent_name_invalid");
  if (!role || role.length > 80) throw new Error("agent_role_invalid");
  if (description.length > 2e3) throw new Error("agent_description_invalid");
  if (changeNote.length < 1 || changeNote.length > 500) throw new Error("agent_version_note_invalid");
  if (cleanCapabilities.some((x) => x.length > 80)) throw new Error("agent_capability_invalid");
  const snapshot = {
    display_name: displayName,
    role,
    description,
    agent_type: agentType,
    provider_key: providerKey,
    model_key: modelKey,
    capabilities_json: JSON.stringify(cleanCapabilities),
    operating_mode: operatingMode
  };
  const versionId = crypto.randomUUID();
  const results = await env.DB.batch([
    env.DB.prepare("UPDATE agent_profiles SET display_name = ?, role = ?, description = ?, agent_type = ?, provider_key = ?, model_key = ?, capabilities_json = ?, operating_mode = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND updated_at = ? AND display_name = ? AND role = ? AND description = ? AND agent_type = ? AND provider_key IS ? AND model_key IS ? AND capabilities_json = ? AND operating_mode = ? AND status <> 'archived'").bind(displayName, role, description, agentType, providerKey, modelKey, JSON.stringify(cleanCapabilities), operatingMode, agentId, ownerId, current.updated_at, current.display_name, current.role, current.description, current.agent_type, current.provider_key, current.model_key, current.capabilities_json, current.operating_mode),
    env.DB.prepare("INSERT INTO agent_versions (id, owner_id, agent_id, version_number, profile_snapshot_json, change_note, created_by) SELECT ?, ?, ?, COALESCE(MAX(version_number),0)+1, ?, ?, ? FROM agent_versions WHERE owner_id = ? AND agent_id = ? AND changes() = 1").bind(versionId, ownerId, agentId, JSON.stringify(snapshot), changeNote, actorId, ownerId, agentId),
    env.DB.prepare("INSERT INTO agent_events (id, owner_id, agent_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, 'agent.version.created', ? WHERE changes() = 1").bind(crypto.randomUUID(), ownerId, agentId, actorId, JSON.stringify({ version_id: versionId, change_note: changeNote }))
  ]);
  if ((results[0]?.meta?.changes ?? 0) !== 1 || (results[1]?.meta?.changes ?? 0) !== 1) throw new Error("agent_version_conflict");
  return await env.DB.prepare("SELECT * FROM agent_versions WHERE id = ? AND owner_id = ?").bind(versionId, ownerId).first() ?? {};
}
__name(createAgentVersion, "createAgentVersion");
async function restoreAgentVersion(env, ownerId, actorId, agentId, versionId, changeNote) {
  const source = await env.DB.prepare(
    "SELECT version_number, profile_snapshot_json FROM agent_versions WHERE id = ? AND owner_id = ? AND agent_id = ? LIMIT 1"
  ).bind(versionId, ownerId, agentId).first();
  if (!source) throw new Error("agent_version_not_found");
  let snapshot;
  try {
    const parsed = JSON.parse(source.profile_snapshot_json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid");
    snapshot = parsed;
  } catch {
    throw new Error("agent_version_snapshot_invalid");
  }
  const displayName = typeof snapshot.display_name === "string" ? snapshot.display_name : "";
  const role = typeof snapshot.role === "string" ? snapshot.role : "";
  const description = typeof snapshot.description === "string" ? snapshot.description : "";
  let capabilities;
  try {
    const parsed = JSON.parse(typeof snapshot.capabilities_json === "string" ? snapshot.capabilities_json : "[]");
    if (!Array.isArray(parsed) || parsed.some((value) => typeof value !== "string")) throw new Error("invalid");
    capabilities = parsed;
  } catch {
    throw new Error("agent_version_snapshot_invalid");
  }
  const agentType = snapshot.agent_type;
  const operatingMode = snapshot.operating_mode;
  const providerKey = snapshot.provider_key;
  const modelKey = snapshot.model_key;
  if (!["ai", "human", "system"].includes(String(agentType)) || !["manual_only", "approval_required"].includes(String(operatingMode)) || !(providerKey === null || typeof providerKey === "string") || !(modelKey === null || typeof modelKey === "string")) {
    throw new Error("agent_version_snapshot_invalid");
  }
  const note = changeNote.trim();
  if (!note || note.length > 400) throw new Error("agent_version_note_invalid");
  const restoreNote = `Restore from version ${source.version_number}: ${note}`;
  return createAgentVersion(env, ownerId, actorId, agentId, {
    displayName,
    role,
    description,
    capabilities,
    agentType,
    providerKey,
    modelKey,
    operatingMode,
    changeNote: restoreNote
  });
}
__name(restoreAgentVersion, "restoreAgentVersion");
async function requestAgentPermission(env, ownerId, actorId, agentId, permission, justification) {
  if (!permissionKeys.has(permission)) throw new Error("agent_permission_invalid");
  if (justification.trim().length < 1 || justification.trim().length > 500) throw new Error("agent_permission_justification_invalid");
  const agent = await env.DB.prepare("SELECT id FROM agent_profiles WHERE id = ? AND owner_id = ?").bind(agentId, ownerId).first();
  if (!agent) throw new Error("agent_not_found");
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO agent_permission_grants (id, owner_id, agent_id, permission_key, status, justification, created_by) VALUES (?, ?, ?, ?, 'requested', ?, ?)").bind(id, ownerId, agentId, permission, justification.trim(), actorId).run();
  return await env.DB.prepare("SELECT * FROM agent_permission_grants WHERE id = ? AND owner_id = ?").bind(id, ownerId).first() ?? {};
}
__name(requestAgentPermission, "requestAgentPermission");
async function reviewAgentPermission(env, ownerId, actorId, permissionId, status) {
  if (!["approved", "revoked", "blocked"].includes(status)) throw new Error("agent_permission_status_invalid");
  const current = await env.DB.prepare("SELECT * FROM agent_permission_grants WHERE id = ? AND owner_id = ?").bind(permissionId, ownerId).first();
  if (!current) return null;
  if (status === "approved" && !safelyApprovablePermissions.has(current.permission_key)) throw new Error("agent_permission_execution_disabled");
  if (current.status === "blocked" || current.status === "revoked") throw new Error("agent_permission_terminal");
  const result = await env.DB.prepare("UPDATE agent_permission_grants SET status = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = ?").bind(status, actorId, permissionId, ownerId, current.status).run();
  if ((result.meta?.changes ?? 0) !== 1) throw new Error("agent_permission_conflict");
  return await env.DB.prepare("SELECT * FROM agent_permission_grants WHERE id = ? AND owner_id = ?").bind(permissionId, ownerId).first();
}
__name(reviewAgentPermission, "reviewAgentPermission");
async function createAgentTrustAssessment(env, ownerId, actorId, agentId, input) {
  const agent = await env.DB.prepare("SELECT id FROM agent_profiles WHERE id = ? AND owner_id = ?").bind(agentId, ownerId).first();
  if (!agent) throw new Error("agent_not_found");
  if (!["low", "medium", "high"].includes(input.riskLevel)) throw new Error("agent_trust_risk_invalid");
  const rationale = input.rationale.trim();
  if (!rationale || rationale.length > 1e3) throw new Error("agent_trust_rationale_invalid");
  const allReviewed = input.identityVerified && input.profileReviewed && input.capabilitiesReviewed && input.permissionsReviewed && input.historyReviewed;
  const decision = input.riskLevel === "high" ? "restricted" : allReviewed && input.riskLevel === "low" ? "trusted" : "conditional";
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO agent_trust_assessments (id, owner_id, agent_id, identity_verified, profile_reviewed, capabilities_reviewed, permissions_reviewed, history_reviewed, risk_level, decision, rationale, assessed_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(id, ownerId, agentId, Number(input.identityVerified), Number(input.profileReviewed), Number(input.capabilitiesReviewed), Number(input.permissionsReviewed), Number(input.historyReviewed), input.riskLevel, decision, rationale, actorId).run();
  return await env.DB.prepare("SELECT * FROM agent_trust_assessments WHERE id = ? AND owner_id = ?").bind(id, ownerId).first() ?? {};
}
__name(createAgentTrustAssessment, "createAgentTrustAssessment");
async function createAgentRecoveryCase(env, ownerId, actorId, agentId, input) {
  if (!["availability", "assignment", "configuration", "provider", "security", "other"].includes(input.failureCategory)) throw new Error("agent_recovery_category_invalid");
  const summary = input.summary.trim();
  if (!summary || summary.length > 2e3) throw new Error("agent_recovery_summary_invalid");
  const agent = await env.DB.prepare("SELECT id FROM agent_profiles WHERE id = ? AND owner_id = ?").bind(agentId, ownerId).first();
  if (!agent) throw new Error("agent_not_found");
  if (input.assignmentId) {
    const assignment = await env.DB.prepare("SELECT id FROM agent_assignments WHERE id = ? AND agent_id = ? AND owner_id = ?").bind(input.assignmentId, agentId, ownerId).first();
    if (!assignment) throw new Error("agent_recovery_assignment_not_found");
  }
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO agent_recovery_cases (id, owner_id, agent_id, assignment_id, failure_category, summary, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(id, ownerId, agentId, input.assignmentId ?? null, input.failureCategory, summary, actorId, actorId).run();
  return await env.DB.prepare("SELECT * FROM agent_recovery_cases WHERE id = ? AND owner_id = ?").bind(id, ownerId).first() ?? {};
}
__name(createAgentRecoveryCase, "createAgentRecoveryCase");
async function updateAgentRecoveryCase(env, ownerId, actorId, caseId, input) {
  if (!Object.hasOwn(recoveryTransitions, input.status)) throw new Error("agent_recovery_status_invalid");
  const current = await env.DB.prepare("SELECT status FROM agent_recovery_cases WHERE id = ? AND owner_id = ?").bind(caseId, ownerId).first();
  if (!current) return null;
  if (input.status !== current.status && !recoveryTransitions[current.status].includes(input.status)) throw new Error("agent_recovery_transition_invalid");
  const note = (input.resolutionNote ?? "").trim();
  if (note.length > 1e3) throw new Error("agent_recovery_resolution_invalid");
  const result = await env.DB.prepare("UPDATE agent_recovery_cases SET status = ?, resolution_note = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = ?").bind(input.status, note, actorId, caseId, ownerId, current.status).run();
  if ((result.meta?.changes ?? 0) !== 1) throw new Error("agent_recovery_conflict");
  return await env.DB.prepare("SELECT * FROM agent_recovery_cases WHERE id = ? AND owner_id = ?").bind(caseId, ownerId).first();
}
__name(updateAgentRecoveryCase, "updateAgentRecoveryCase");

// src/operations/audit-export.ts
var safeCsvCell = /* @__PURE__ */ __name((value) => {
  let text = value === null || value === void 0 ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}, "safeCsvCell");
function serializeAuditEventsCsv(events) {
  const columns = [
    "created_at",
    "action",
    "target_type",
    "target_id",
    "provider_key",
    "result",
    "correlation_id"
  ];
  const header = columns.map((column) => safeCsvCell(column)).join(",");
  const rows = events.map((event) => columns.map((column) => safeCsvCell(event[column])).join(","));
  return [header, ...rows].join("\r\n") + "\r\n";
}
__name(serializeAuditEventsCsv, "serializeAuditEventsCsv");

// src/operations/security-event-correlation-service.ts
async function listCorrelatedSecurityEvents(env, ownerId, windowHours = 24, minimumEvents = 3) {
  const hours = Math.min(Math.max(Math.trunc(windowHours), 1), 168);
  const threshold = Math.min(Math.max(Math.trunc(minimumEvents), 2), 20);
  const result = await env.DB.prepare(
    "SELECT action, target_type, target_id, provider_key, result, COUNT(*) AS event_count, COUNT(DISTINCT actor_id) AS actor_count, MIN(created_at) AS first_seen_at, MAX(created_at) AS last_seen_at FROM audit_events WHERE owner_id = ? AND result IN ('failed','denied') AND created_at >= datetime('now', ?) GROUP BY action, target_type, target_id, provider_key, result HAVING COUNT(*) >= ? ORDER BY event_count DESC, last_seen_at DESC LIMIT 50"
  ).bind(ownerId, "-" + hours + " hours", threshold).all();
  return result.results;
}
__name(listCorrelatedSecurityEvents, "listCorrelatedSecurityEvents");

// src/operations/knowledge-service.ts
var KNOWLEDGE_STATUSES = /* @__PURE__ */ new Set(["draft", "published", "archived"]);
var KNOWLEDGE_SOURCE_TYPES = /* @__PURE__ */ new Set(["note", "link"]);
var MAX_TOKEN_CODE_POINTS = 64;
var MAX_KNOWLEDGE_SEARCH_TOKENS_PER_DOCUMENT = 512;
var countKnowledgeTokens = /* @__PURE__ */ __name((value) => {
  const counts = /* @__PURE__ */ new Map();
  const normalized = value.normalize("NFKC").toLocaleLowerCase("und");
  for (const match of normalized.matchAll(/[\p{L}\p{N}]+/gu)) {
    const token = match[0];
    if ([...token].length > MAX_TOKEN_CODE_POINTS) continue;
    counts.set(token, Math.min(1e3, (counts.get(token) ?? 0) + 1));
  }
  return counts;
}, "countKnowledgeTokens");
var parseKnowledgeTags = /* @__PURE__ */ __name((tagsJson) => {
  try {
    const parsed = JSON.parse(tagsJson);
    return Array.isArray(parsed) ? parsed.filter((tag) => typeof tag === "string") : [];
  } catch {
    return [];
  }
}, "parseKnowledgeTags");
function buildKnowledgeSearchTokenRows(input) {
  const title = countKnowledgeTokens(input.title);
  const description = countKnowledgeTokens(input.description);
  const content = countKnowledgeTokens(input.content);
  const tags = countKnowledgeTokens(parseKnowledgeTags(input.tagsJson).join(" "));
  const tokens = /* @__PURE__ */ new Set([...title.keys(), ...description.keys(), ...content.keys(), ...tags.keys()]);
  return [...tokens].sort().slice(0, MAX_KNOWLEDGE_SEARCH_TOKENS_PER_DOCUMENT).map((token) => ({
    token,
    title_hits: title.get(token) ?? 0,
    description_hits: description.get(token) ?? 0,
    content_hits: content.get(token) ?? 0,
    tag_hits: tags.get(token) ?? 0
  }));
}
__name(buildKnowledgeSearchTokenRows, "buildKnowledgeSearchTokenRows");
var validateKnowledgeSourceUrl = /* @__PURE__ */ __name((value) => {
  if (!value) return null;
  if (value.length > 2048) throw new Error("knowledge_source_url_invalid");
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("knowledge_source_url_invalid");
  }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
    throw new Error("knowledge_source_url_invalid");
  }
  return url.toString();
}, "validateKnowledgeSourceUrl");
var normalizeTags = /* @__PURE__ */ __name((tags) => {
  if (!Array.isArray(tags)) return [];
  return [...new Set(tags.filter((value) => typeof value === "string").map((value) => value.trim().slice(0, 40)).filter(Boolean))].slice(0, 20);
}, "normalizeTags");
var KNOWLEDGE_STATUS_TRANSITIONS = {
  draft: ["published", "archived"],
  published: ["draft", "archived"],
  archived: ["draft"]
};
var canTransitionKnowledgeStatus = /* @__PURE__ */ __name((from, to) => from === to || KNOWLEDGE_STATUS_TRANSITIONS[from].includes(to), "canTransitionKnowledgeStatus");
var hasKnowledgeSearchIndex = /* @__PURE__ */ __name(async (env) => {
  const result = await env.DB.prepare(
    "SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name IN ('knowledge_search_tokens', 'knowledge_search_index_documents')"
  ).first();
  return Number(result?.table_count ?? 0) === 2;
}, "hasKnowledgeSearchIndex");
var knowledgeSearchIndexStatements = /* @__PURE__ */ __name((env, ownerId, documentId, rows, expected) => {
  const statements = expected ? [
    env.DB.prepare(
      "DELETE FROM knowledge_search_tokens WHERE owner_id = ? AND document_id = ? AND EXISTS (SELECT 1 FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = ? AND title = ? AND description = ? AND content = ? AND tags_json = ?)"
    ).bind(ownerId, documentId, documentId, ownerId, expected.version, expected.title, expected.description, expected.content, expected.tagsJson),
    env.DB.prepare(
      "DELETE FROM knowledge_search_index_documents WHERE owner_id = ? AND document_id = ? AND EXISTS (SELECT 1 FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = ? AND title = ? AND description = ? AND content = ? AND tags_json = ?)"
    ).bind(ownerId, documentId, documentId, ownerId, expected.version, expected.title, expected.description, expected.content, expected.tagsJson)
  ] : [];
  for (let offset = 0; offset < rows.length; offset += 70) {
    const chunk = rows.slice(offset, offset + 70);
    const values = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?)").join(", ");
    const bindings = chunk.flatMap((row) => [
      ownerId,
      documentId,
      row.token,
      row.title_hits,
      row.description_hits,
      row.content_hits,
      row.tag_hits
    ]);
    if (expected) {
      const selects = chunk.map(
        () => "SELECT ?, id, ?, ?, ?, ?, ? FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = ? AND title = ? AND description = ? AND content = ? AND tags_json = ?"
      ).join(" UNION ALL ");
      const guardedBindings = chunk.flatMap((row) => [
        ownerId,
        row.token,
        row.title_hits,
        row.description_hits,
        row.content_hits,
        row.tag_hits,
        documentId,
        ownerId,
        expected.version,
        expected.title,
        expected.description,
        expected.content,
        expected.tagsJson
      ]);
      statements.push(env.DB.prepare(
        "INSERT INTO knowledge_search_tokens (owner_id, document_id, token, title_hits, description_hits, content_hits, tag_hits) " + selects
      ).bind(...guardedBindings));
    } else {
      statements.push(env.DB.prepare(
        "INSERT INTO knowledge_search_tokens (owner_id, document_id, token, title_hits, description_hits, content_hits, tag_hits) VALUES " + values
      ).bind(...bindings));
    }
  }
  const version = expected?.version ?? 1;
  const markerGuard = expected ? " AND title = ? AND description = ? AND content = ? AND tags_json = ?" : "";
  const markerBindings = expected ? [expected.title, expected.description, expected.content, expected.tagsJson] : [];
  statements.push(env.DB.prepare(
    "INSERT INTO knowledge_search_index_documents (owner_id, document_id, indexed_version, token_count, verified_at, updated_at) SELECT ?, id, current_version, ?, NULL, CURRENT_TIMESTAMP FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = ?" + markerGuard + " ON CONFLICT(owner_id, document_id) DO UPDATE SET indexed_version = excluded.indexed_version, token_count = excluded.token_count, verified_at = NULL, updated_at = CURRENT_TIMESTAMP"
  ).bind(ownerId, rows.length, documentId, ownerId, version, ...markerBindings));
  return statements;
}, "knowledgeSearchIndexStatements");
async function backfillKnowledgeSearchIndex(env, ownerId, cursor = "", limit = 10) {
  const safeLimit = Math.max(1, Math.min(10, Number.isFinite(limit) ? Math.trunc(limit) : 10));
  const page = await env.DB.prepare(
    "SELECT id, current_version, title, description, content, tags_json FROM knowledge_documents WHERE owner_id = ? AND id > ? ORDER BY id LIMIT ?"
  ).bind(ownerId, cursor, safeLimit).all();
  const documents = page.results;
  for (const document of documents) {
    const rows = buildKnowledgeSearchTokenRows({
      title: document.title,
      description: document.description,
      content: document.content,
      tagsJson: document.tags_json
    });
    await env.DB.batch(knowledgeSearchIndexStatements(env, ownerId, document.id, rows, {
      version: document.current_version,
      title: document.title,
      description: document.description,
      content: document.content,
      tagsJson: document.tags_json
    }));
  }
  return {
    processed: documents.length,
    next_cursor: documents.length ? documents[documents.length - 1].id : null,
    complete: documents.length < safeLimit
  };
}
__name(backfillKnowledgeSearchIndex, "backfillKnowledgeSearchIndex");
async function getKnowledgeSearchIndexStatus(env, ownerId) {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS total_documents, SUM(CASE WHEN i.document_id IS NOT NULL AND i.indexed_version = d.current_version AND i.verified_at IS NOT NULL THEN 1 ELSE 0 END) AS verified_documents FROM knowledge_documents d LEFT JOIN knowledge_search_index_documents i ON i.owner_id = d.owner_id AND i.document_id = d.id WHERE d.owner_id = ?"
  ).bind(ownerId).first();
  const total = Number(row?.total_documents ?? 0);
  const verified = Number(row?.verified_documents ?? 0);
  return {
    total_documents: total,
    verified_documents: verified,
    pending_documents: Math.max(0, total - verified),
    ready: total === verified
  };
}
__name(getKnowledgeSearchIndexStatus, "getKnowledgeSearchIndexStatus");
async function verifyKnowledgeSearchIndex(env, ownerId, cursor = "", limit = 10) {
  const safeLimit = Math.max(1, Math.min(10, Number.isFinite(limit) ? Math.trunc(limit) : 10));
  const page = await env.DB.prepare(
    "SELECT d.id, d.current_version, d.title, d.description, d.content, d.tags_json FROM knowledge_documents d WHERE d.owner_id = ? AND d.id > ? ORDER BY d.id LIMIT ?"
  ).bind(ownerId, cursor, safeLimit).all();
  let verified = 0;
  let mismatched = 0;
  for (const document of page.results) {
    const [tokenResult, marker] = await Promise.all([
      env.DB.prepare(
        "SELECT token, title_hits, description_hits, content_hits, tag_hits FROM knowledge_search_tokens WHERE owner_id = ? AND document_id = ? ORDER BY token"
      ).bind(ownerId, document.id).all(),
      env.DB.prepare(
        "SELECT indexed_version, token_count FROM knowledge_search_index_documents WHERE owner_id = ? AND document_id = ?"
      ).bind(ownerId, document.id).first()
    ]);
    const expectedRows = buildKnowledgeSearchTokenRows({
      title: document.title,
      description: document.description,
      content: document.content,
      tagsJson: document.tags_json
    });
    const actualRows = tokenResult.results.map((row) => ({
      token: row.token,
      title_hits: Number(row.title_hits),
      description_hits: Number(row.description_hits),
      content_hits: Number(row.content_hits),
      tag_hits: Number(row.tag_hits)
    })).sort((left, right) => left.token < right.token ? -1 : left.token > right.token ? 1 : 0);
    const exact = marker !== null && Number(marker.indexed_version) === document.current_version && Number(marker.token_count) === expectedRows.length && JSON.stringify(actualRows) === JSON.stringify(expectedRows);
    if (exact) {
      const result = await env.DB.prepare(
        "UPDATE knowledge_search_index_documents SET verified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE owner_id = ? AND document_id = ? AND indexed_version = ? AND EXISTS (SELECT 1 FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = ? AND title = ? AND description = ? AND content = ? AND tags_json = ?)"
      ).bind(
        ownerId,
        document.id,
        document.current_version,
        document.id,
        ownerId,
        document.current_version,
        document.title,
        document.description,
        document.content,
        document.tags_json
      ).run();
      if ((result.meta?.changes ?? 0) === 1) verified++;
      else mismatched++;
    } else {
      await env.DB.prepare(
        "UPDATE knowledge_search_index_documents SET verified_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE owner_id = ? AND document_id = ?"
      ).bind(ownerId, document.id).run();
      mismatched++;
    }
  }
  return {
    checked: page.results.length,
    verified,
    mismatched,
    next_cursor: page.results.length ? page.results[page.results.length - 1].id : null,
    complete: page.results.length < safeLimit
  };
}
__name(verifyKnowledgeSearchIndex, "verifyKnowledgeSearchIndex");
function classifyKnowledgeFreshness(updatedAt, nowMs = Date.now()) {
  const timestamp = Date.parse(updatedAt);
  if (!Number.isFinite(timestamp)) return { days_since_update: 0, freshness: "fresh" };
  const days = Math.max(0, Math.floor((nowMs - timestamp) / 864e5));
  return {
    days_since_update: days,
    freshness: days >= 90 ? "stale" : days >= 60 ? "aging" : "fresh"
  };
}
__name(classifyKnowledgeFreshness, "classifyKnowledgeFreshness");
async function getKnowledgeFreshnessReport(env, ownerId, nowMs = Date.now()) {
  const nowIso = new Date(nowMs).toISOString();
  const [counts, queue] = await Promise.all([
    env.DB.prepare(
      "SELECT COUNT(*) AS total_documents, SUM(CASE WHEN julianday(?) - julianday(updated_at) < 60 THEN 1 ELSE 0 END) AS fresh_documents, SUM(CASE WHEN julianday(?) - julianday(updated_at) >= 60 AND julianday(?) - julianday(updated_at) < 90 THEN 1 ELSE 0 END) AS aging_documents, SUM(CASE WHEN julianday(?) - julianday(updated_at) >= 90 THEN 1 ELSE 0 END) AS stale_documents FROM knowledge_documents WHERE owner_id = ? AND status = 'published'"
    ).bind(nowIso, nowIso, nowIso, nowIso, ownerId).first(),
    env.DB.prepare(
      "SELECT id, title, status, source_type, current_version, updated_at, CAST(julianday(?) - julianday(updated_at) AS INTEGER) AS days_since_update FROM knowledge_documents WHERE owner_id = ? AND status = 'published' AND julianday(?) - julianday(updated_at) >= 60 ORDER BY updated_at ASC LIMIT 25"
    ).bind(nowIso, ownerId, nowIso).all()
  ]);
  const reviewQueue = queue.results.map((item) => ({
    ...item,
    ...classifyKnowledgeFreshness(item.updated_at, nowMs)
  }));
  const total = Number(counts?.total_documents ?? 0);
  const fresh = Number(counts?.fresh_documents ?? 0);
  const aging = Number(counts?.aging_documents ?? 0);
  const stale = Number(counts?.stale_documents ?? 0);
  return {
    generated_at: nowIso,
    thresholds: { aging_after_days: 60, stale_after_days: 90 },
    summary: {
      total_documents: total,
      fresh_documents: fresh,
      aging_documents: aging,
      stale_documents: stale
    },
    review_queue: reviewQueue,
    review_queue_truncated: aging + stale > reviewQueue.length
  };
}
__name(getKnowledgeFreshnessReport, "getKnowledgeFreshnessReport");
var KNOWLEDGE_RELATIONSHIP_TYPES = /* @__PURE__ */ new Set([
  "related",
  "depends_on",
  "supersedes",
  "supports",
  "contradicts"
]);
async function getKnowledgeRelationshipGraph(env, ownerId, nodeLimit = 200, edgeLimit = 500) {
  const safeNodeLimit = Math.max(1, Math.min(200, Number.isFinite(nodeLimit) ? Math.trunc(nodeLimit) : 200));
  const safeEdgeLimit = Math.max(1, Math.min(500, Number.isFinite(edgeLimit) ? Math.trunc(edgeLimit) : 500));
  const [nodePage, edgePage] = await Promise.all([
    env.DB.prepare(
      "SELECT id, title, status, source_type, updated_at FROM knowledge_documents WHERE owner_id = ? ORDER BY updated_at DESC, id LIMIT ?"
    ).bind(ownerId, safeNodeLimit + 1).all(),
    env.DB.prepare(
      "SELECT r.id, r.source_document_id, source.title AS source_title, r.target_document_id, target.title AS target_title, r.relationship_type, r.description, r.created_at FROM knowledge_relationships r JOIN knowledge_documents source ON source.id = r.source_document_id AND source.owner_id = r.owner_id JOIN knowledge_documents target ON target.id = r.target_document_id AND target.owner_id = r.owner_id WHERE r.owner_id = ? ORDER BY r.created_at DESC, r.id LIMIT ?"
    ).bind(ownerId, safeEdgeLimit + 1).all()
  ]);
  const nodesTruncated = nodePage.results.length > safeNodeLimit;
  const nodes = nodePage.results.slice(0, safeNodeLimit);
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edgePageTruncated = edgePage.results.length > safeEdgeLimit;
  const edges = edgePage.results.filter((edge) => nodeIds.has(edge.source_document_id) && nodeIds.has(edge.target_document_id)).slice(0, safeEdgeLimit);
  return {
    nodes,
    edges,
    nodes_truncated: nodesTruncated,
    edges_truncated: edgePageTruncated || edgePage.results.length > edges.length
  };
}
__name(getKnowledgeRelationshipGraph, "getKnowledgeRelationshipGraph");
async function createKnowledgeRelationship(env, ownerId, actorId, input) {
  if (!KNOWLEDGE_RELATIONSHIP_TYPES.has(input.relationshipType)) throw new Error("knowledge_relationship_type_invalid");
  if (!input.sourceDocumentId || !input.targetDocumentId || input.sourceDocumentId === input.targetDocumentId) {
    throw new Error("knowledge_relationship_documents_invalid");
  }
  const description = (input.description ?? "").trim();
  if (description.length > 500) throw new Error("knowledge_relationship_description_invalid");
  const [source, target] = await Promise.all([
    env.DB.prepare("SELECT id FROM knowledge_documents WHERE id = ? AND owner_id = ?").bind(input.sourceDocumentId, ownerId).first(),
    env.DB.prepare("SELECT id FROM knowledge_documents WHERE id = ? AND owner_id = ?").bind(input.targetDocumentId, ownerId).first()
  ]);
  if (!source || !target) throw new Error("knowledge_document_not_found");
  const id = crypto.randomUUID();
  const details = JSON.stringify({
    relationship_id: id,
    source_document_id: input.sourceDocumentId,
    target_document_id: input.targetDocumentId,
    relationship_type: input.relationshipType,
    description
  });
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO knowledge_relationships (id, owner_id, source_document_id, target_document_id, relationship_type, description, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, ownerId, input.sourceDocumentId, input.targetDocumentId, input.relationshipType, description, actorId),
    env.DB.prepare(
      "INSERT INTO knowledge_events (id, owner_id, document_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, 'knowledge.relationship.created', ?)"
    ).bind(crypto.randomUUID(), ownerId, input.sourceDocumentId, actorId, details),
    env.DB.prepare(
      "INSERT INTO knowledge_events (id, owner_id, document_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, 'knowledge.relationship.created', ?)"
    ).bind(crypto.randomUUID(), ownerId, input.targetDocumentId, actorId, details)
  ]);
  return {
    id,
    source_document_id: input.sourceDocumentId,
    target_document_id: input.targetDocumentId,
    relationship_type: input.relationshipType,
    description
  };
}
__name(createKnowledgeRelationship, "createKnowledgeRelationship");
async function deleteKnowledgeRelationship(env, ownerId, actorId, relationshipId) {
  const relationship = await env.DB.prepare(
    "SELECT id, source_document_id, target_document_id, relationship_type, description FROM knowledge_relationships WHERE id = ? AND owner_id = ?"
  ).bind(relationshipId, ownerId).first();
  if (!relationship) return false;
  const details = JSON.stringify({
    relationship_id: relationship.id,
    source_document_id: relationship.source_document_id,
    target_document_id: relationship.target_document_id,
    relationship_type: relationship.relationship_type,
    description: relationship.description
  });
  const results = await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO knowledge_events (id, owner_id, document_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, 'knowledge.relationship.deleted', ? WHERE EXISTS (SELECT 1 FROM knowledge_relationships WHERE id = ? AND owner_id = ?)"
    ).bind(crypto.randomUUID(), ownerId, relationship.source_document_id, actorId, details, relationshipId, ownerId),
    env.DB.prepare(
      "INSERT INTO knowledge_events (id, owner_id, document_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, 'knowledge.relationship.deleted', ? WHERE EXISTS (SELECT 1 FROM knowledge_relationships WHERE id = ? AND owner_id = ?)"
    ).bind(crypto.randomUUID(), ownerId, relationship.target_document_id, actorId, details, relationshipId, ownerId),
    env.DB.prepare("DELETE FROM knowledge_relationships WHERE id = ? AND owner_id = ?").bind(relationshipId, ownerId)
  ]);
  return (results[2]?.meta?.changes ?? 0) > 0;
}
__name(deleteKnowledgeRelationship, "deleteKnowledgeRelationship");
async function getKnowledgeHistoryAnalysis(env, ownerId, requestedWindowDays = 30) {
  const windowDays = Number.isInteger(requestedWindowDays) ? Math.min(90, Math.max(7, requestedWindowDays)) : 30;
  const since = "-" + windowDays + " days";
  const [versionSummary, eventSummary, documentSummary, dailyRows, eventRows, changedRows, staleRows] = await Promise.all([
    env.DB.prepare(
      "SELECT COUNT(*) AS total_versions, COUNT(DISTINCT document_id) AS edited_documents FROM knowledge_versions WHERE owner_id = ? AND created_at >= datetime('now', ?)"
    ).bind(ownerId, since).first(),
    env.DB.prepare(
      "SELECT COUNT(*) AS total_events FROM knowledge_events WHERE owner_id = ? AND created_at >= datetime('now', ?)"
    ).bind(ownerId, since).first(),
    env.DB.prepare(
      "SELECT SUM(CASE WHEN status <> 'archived' THEN 1 ELSE 0 END) AS active_documents, SUM(CASE WHEN status <> 'archived' AND updated_at < datetime('now', '-90 days') THEN 1 ELSE 0 END) AS stale_documents FROM knowledge_documents WHERE owner_id = ?"
    ).bind(ownerId).first(),
    env.DB.prepare(
      "SELECT date(created_at) AS day, COUNT(*) AS versions, COUNT(DISTINCT document_id) AS documents_edited FROM knowledge_versions WHERE owner_id = ? AND created_at >= datetime('now', ?) GROUP BY date(created_at) ORDER BY day DESC LIMIT 90"
    ).bind(ownerId, since).all(),
    env.DB.prepare(
      "SELECT event_type, COUNT(*) AS count FROM knowledge_events WHERE owner_id = ? AND created_at >= datetime('now', ?) GROUP BY event_type ORDER BY count DESC, event_type LIMIT 20"
    ).bind(ownerId, since).all(),
    env.DB.prepare(
      "SELECT v.document_id, d.title, COUNT(*) AS versions, MAX(v.created_at) AS last_changed FROM knowledge_versions v JOIN knowledge_documents d ON d.id = v.document_id AND d.owner_id = v.owner_id WHERE v.owner_id = ? AND v.created_at >= datetime('now', ?) GROUP BY v.document_id, d.title ORDER BY versions DESC, last_changed DESC LIMIT 10"
    ).bind(ownerId, since).all(),
    env.DB.prepare(
      "SELECT id, title, status, updated_at FROM knowledge_documents WHERE owner_id = ? AND status <> 'archived' AND updated_at < datetime('now', '-90 days') ORDER BY updated_at ASC, id LIMIT 20"
    ).bind(ownerId).all()
  ]);
  return {
    window_days: windowDays,
    summary: {
      total_versions: Number(versionSummary?.total_versions) || 0,
      edited_documents: Number(versionSummary?.edited_documents) || 0,
      total_events: Number(eventSummary?.total_events) || 0,
      active_documents: Number(documentSummary?.active_documents) || 0,
      stale_documents: Number(documentSummary?.stale_documents) || 0
    },
    daily: dailyRows.results.map((row) => ({
      day: String(row.day ?? ""),
      versions: Number(row.versions) || 0,
      documents_edited: Number(row.documents_edited) || 0
    })).reverse(),
    event_types: eventRows.results.map((row) => ({
      event_type: String(row.event_type ?? ""),
      count: Number(row.count) || 0
    })),
    most_changed: changedRows.results.map((row) => ({
      document_id: String(row.document_id ?? ""),
      title: String(row.title ?? ""),
      versions: Number(row.versions) || 0,
      last_changed: String(row.last_changed ?? "")
    })),
    stale: staleRows.results.map((row) => ({
      id: String(row.id ?? ""),
      title: String(row.title ?? ""),
      status: String(row.status ?? ""),
      updated_at: String(row.updated_at ?? "")
    })),
    generated_at: (/* @__PURE__ */ new Date()).toISOString()
  };
}
__name(getKnowledgeHistoryAnalysis, "getKnowledgeHistoryAnalysis");
async function listKnowledgeDocuments(env, ownerId, query = "", status, limit = 100) {
  if (status && !KNOWLEDGE_STATUSES.has(status)) throw new Error("knowledge_status_invalid");
  const safeQuery = query.trim().slice(0, 120);
  const safeLimit = Math.max(1, Math.min(100, Number.isFinite(limit) ? Math.trunc(limit) : 100));
  const pattern = "%" + safeQuery.replace(/[\\%_]/g, "\\$&") + "%";
  if (safeQuery) {
    try {
      const indexStatus = await getKnowledgeSearchIndexStatus(env, ownerId);
      const queryTokens = [...countKnowledgeTokens(safeQuery).keys()].sort();
      if (indexStatus.ready && queryTokens.length > 0 && queryTokens.length <= 8) {
        const placeholders = queryTokens.map(() => "?").join(", ");
        const indexedSql = "SELECT d.id, d.owner_id, d.title, d.description, d.source_type, d.source_url, d.status, d.tags_json, d.current_version, d.created_at, d.updated_at FROM knowledge_documents d JOIN (SELECT owner_id, document_id, SUM(title_hits * 8 + tag_hits * 6 + description_hits * 3 + content_hits) AS relevance FROM knowledge_search_tokens WHERE owner_id = ? AND token IN (" + placeholders + ") GROUP BY owner_id, document_id HAVING COUNT(DISTINCT token) = ?) ranked ON ranked.owner_id = d.owner_id AND ranked.document_id = d.id WHERE d.owner_id = ?" + (status ? " AND d.status = ?" : "") + " ORDER BY ranked.relevance DESC, d.updated_at DESC, d.id ASC LIMIT ?";
        const bindings = [
          ownerId,
          ...queryTokens,
          queryTokens.length,
          ownerId,
          ...status ? [status] : [],
          safeLimit
        ];
        const indexed = await env.DB.prepare(indexedSql).bind(...bindings).all();
        if (indexed.results.length) return indexed.results;
      }
    } catch {
    }
  }
  const sql = status ? "SELECT id, owner_id, title, description, source_type, source_url, status, tags_json, current_version, created_at, updated_at FROM knowledge_documents WHERE owner_id = ? AND status = ? AND (title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\') ORDER BY updated_at DESC LIMIT ?" : "SELECT id, owner_id, title, description, source_type, source_url, status, tags_json, current_version, created_at, updated_at FROM knowledge_documents WHERE owner_id = ? AND (? = '' OR title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\') ORDER BY updated_at DESC LIMIT ?";
  const result = status ? await env.DB.prepare(sql).bind(ownerId, status, pattern, pattern, pattern, pattern, safeLimit).all() : await env.DB.prepare(sql).bind(ownerId, safeQuery, pattern, pattern, pattern, pattern, safeLimit).all();
  return result.results;
}
__name(listKnowledgeDocuments, "listKnowledgeDocuments");
async function getKnowledgeDocument(env, ownerId, documentId) {
  return await env.DB.prepare("SELECT * FROM knowledge_documents WHERE id = ? AND owner_id = ?").bind(documentId, ownerId).first();
}
__name(getKnowledgeDocument, "getKnowledgeDocument");
async function createKnowledgeDocument(env, ownerId, actorId, input) {
  const title = (input.title ?? "").trim();
  const description = (input.description ?? "").trim();
  const content = input.content ?? "";
  const sourceType = input.sourceType ?? "note";
  const sourceUrl = validateKnowledgeSourceUrl(input.sourceUrl ?? null);
  const tagsJson = JSON.stringify(normalizeTags(input.tags));
  if (title.length < 1 || title.length > 160) throw new Error("knowledge_title_invalid");
  if (description.length > 2e3) throw new Error("knowledge_description_invalid");
  if (content.length > 5e4) throw new Error("knowledge_content_invalid");
  if (!KNOWLEDGE_SOURCE_TYPES.has(sourceType)) throw new Error("knowledge_source_type_invalid");
  if (sourceType === "link" && !sourceUrl) throw new Error("knowledge_source_url_invalid");
  const id = crypto.randomUUID();
  const versionId = crypto.randomUUID();
  const eventId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO knowledge_documents (id, owner_id, title, description, content, source_type, source_url, status, tags_json, current_version) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, 1)"
    ).bind(id, ownerId, title, description, content, sourceType, sourceUrl, tagsJson),
    env.DB.prepare(
      "INSERT INTO knowledge_versions (id, owner_id, document_id, version_number, title, description, content, source_type, source_url, tags_json, created_by) SELECT ?, owner_id, id, current_version, title, description, content, source_type, source_url, tags_json, ? FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = 1"
    ).bind(versionId, actorId, id, ownerId),
    env.DB.prepare(
      "INSERT INTO knowledge_events (id, owner_id, document_id, actor_id, event_type, details_json) SELECT ?, owner_id, id, ?, 'knowledge.created', ? FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = 1 AND changes() > 0"
    ).bind(eventId, actorId, JSON.stringify({ version: 1, source_type: sourceType }), id, ownerId),
    ...await hasKnowledgeSearchIndex(env) ? knowledgeSearchIndexStatements(env, ownerId, id, buildKnowledgeSearchTokenRows({ title, description, content, tagsJson })) : []
  ]);
  const document = await getKnowledgeDocument(env, ownerId, id);
  if (!document) throw new Error("knowledge_create_failed");
  return document;
}
__name(createKnowledgeDocument, "createKnowledgeDocument");
async function updateKnowledgeDocument(env, ownerId, actorId, documentId, input, eventDetails = {}, eventType = "knowledge.updated") {
  const current = await getKnowledgeDocument(env, ownerId, documentId);
  if (!current) return null;
  const title = input.title === void 0 ? current.title : input.title.trim();
  const description = input.description === void 0 ? current.description : input.description.trim();
  const content = input.content === void 0 ? current.content : input.content;
  const sourceType = input.sourceType ?? current.source_type;
  const sourceUrl = input.sourceUrl === void 0 ? current.source_url : validateKnowledgeSourceUrl(input.sourceUrl);
  const status = input.status ?? current.status;
  const tagsJson = input.tags === void 0 ? current.tags_json : JSON.stringify(normalizeTags(input.tags));
  if (title.length < 1 || title.length > 160) throw new Error("knowledge_title_invalid");
  if (description.length > 2e3) throw new Error("knowledge_description_invalid");
  if (content.length > 5e4) throw new Error("knowledge_content_invalid");
  if (!KNOWLEDGE_SOURCE_TYPES.has(sourceType)) throw new Error("knowledge_source_type_invalid");
  if (!KNOWLEDGE_STATUSES.has(status)) throw new Error("knowledge_status_invalid");
  if (!canTransitionKnowledgeStatus(current.status, status)) throw new Error("knowledge_status_transition_invalid");
  if (sourceType === "link" && !sourceUrl) throw new Error("knowledge_source_url_invalid");
  const versionChanged = title !== current.title || description !== current.description || content !== current.content || sourceType !== current.source_type || sourceUrl !== current.source_url || tagsJson !== current.tags_json;
  const statusChanged = status !== current.status;
  const nextVersion = current.current_version + (versionChanged ? 1 : 0);
  const statements = [
    env.DB.prepare(
      "UPDATE knowledge_documents SET title = ?, description = ?, content = ?, source_type = ?, source_url = ?, status = ?, tags_json = ?, current_version = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND current_version = ? AND status = ?"
    ).bind(
      title,
      description,
      content,
      sourceType,
      sourceUrl,
      status,
      tagsJson,
      nextVersion,
      documentId,
      ownerId,
      current.current_version,
      current.status
    )
  ];
  if (versionChanged) {
    statements.push(env.DB.prepare(
      "INSERT INTO knowledge_versions (id, owner_id, document_id, version_number, title, description, content, source_type, source_url, tags_json, created_by) SELECT ?, owner_id, id, ?, ?, ?, ?, ?, ?, ?, ? FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = ? AND changes() > 0"
    ).bind(
      crypto.randomUUID(),
      nextVersion,
      title,
      description,
      content,
      sourceType,
      sourceUrl,
      tagsJson,
      actorId,
      documentId,
      ownerId,
      nextVersion
    ));
  }
  if (versionChanged || statusChanged) {
    statements.push(env.DB.prepare(
      "INSERT INTO knowledge_events (id, owner_id, document_id, actor_id, event_type, details_json) SELECT ?, owner_id, id, ?, ?, ? FROM knowledge_documents WHERE id = ? AND owner_id = ? AND current_version = ? AND status = ? AND changes() > 0"
    ).bind(
      crypto.randomUUID(),
      actorId,
      eventType,
      JSON.stringify({ version: nextVersion, status: { from: current.status, to: status }, ...eventDetails }),
      documentId,
      ownerId,
      nextVersion,
      status
    ));
  }
  if (versionChanged && await hasKnowledgeSearchIndex(env)) {
    statements.push(...knowledgeSearchIndexStatements(
      env,
      ownerId,
      documentId,
      buildKnowledgeSearchTokenRows({ title, description, content, tagsJson }),
      { version: nextVersion, title, description, content, tagsJson }
    ));
  }
  const results = await env.DB.batch(statements);
  if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("knowledge_update_conflict");
  const updated = await getKnowledgeDocument(env, ownerId, documentId);
  if (!updated) throw new Error("knowledge_update_conflict");
  if (updated.current_version !== nextVersion || updated.status !== status) {
    throw new Error("knowledge_update_conflict");
  }
  return updated;
}
__name(updateKnowledgeDocument, "updateKnowledgeDocument");
async function restoreKnowledgeVersion(env, ownerId, actorId, documentId, versionId, changeNote) {
  const current = await getKnowledgeDocument(env, ownerId, documentId);
  if (!current) throw new Error("knowledge_document_not_found");
  const source = await env.DB.prepare(
    "SELECT version_number, title, description, content, source_type, source_url, tags_json FROM knowledge_versions WHERE id = ? AND owner_id = ? AND document_id = ? LIMIT 1"
  ).bind(versionId, ownerId, documentId).first();
  if (!source) throw new Error("knowledge_version_not_found");
  let tags;
  try {
    const parsed = JSON.parse(source.tags_json || "[]");
    if (!Array.isArray(parsed) || parsed.some((tag) => typeof tag !== "string")) throw new Error("invalid");
    tags = parsed;
  } catch {
    throw new Error("knowledge_version_snapshot_invalid");
  }
  const note = changeNote.trim();
  if (!note || note.length > 500) throw new Error("knowledge_restore_note_invalid");
  const unchanged = source.title === current.title && source.description === current.description && source.content === current.content && source.source_type === current.source_type && source.source_url === current.source_url && JSON.stringify(normalizeTags(tags)) === JSON.stringify(normalizeTags(parseKnowledgeTags(current.tags_json)));
  if (unchanged) throw new Error("knowledge_version_already_current");
  const restored = await updateKnowledgeDocument(env, ownerId, actorId, documentId, {
    title: source.title,
    description: source.description,
    content: source.content,
    sourceType: source.source_type,
    sourceUrl: source.source_url,
    status: current.status,
    tags
  }, {
    restored_from_version: source.version_number,
    restore_note: note
  }, "knowledge.restored");
  if (!restored) throw new Error("knowledge_document_not_found");
  return restored;
}
__name(restoreKnowledgeVersion, "restoreKnowledgeVersion");
async function listKnowledgeVersions(env, ownerId, documentId) {
  const result = await env.DB.prepare(
    "SELECT id, document_id, version_number, title, description, content, source_type, source_url, tags_json, created_by, created_at FROM knowledge_versions WHERE owner_id = ? AND document_id = ? ORDER BY version_number DESC LIMIT 50"
  ).bind(ownerId, documentId).all();
  return result.results.map((row) => {
    let tags = [];
    try {
      tags = JSON.parse(String(row.tags_json ?? "[]"));
    } catch {
      tags = [];
    }
    return { ...row, tags };
  });
}
__name(listKnowledgeVersions, "listKnowledgeVersions");
async function listKnowledgeEvents(env, ownerId, documentId) {
  const result = await env.DB.prepare(
    "SELECT id, actor_id, event_type, details_json, created_at FROM knowledge_events WHERE owner_id = ? AND document_id = ? ORDER BY created_at DESC LIMIT 100"
  ).bind(ownerId, documentId).all();
  return result.results.map((row) => {
    let details = {};
    try {
      details = JSON.parse(String(row.details_json ?? "{}"));
    } catch {
      details = {};
    }
    return { ...row, details };
  });
}
__name(listKnowledgeEvents, "listKnowledgeEvents");

// src/operations/analytics-service.ts
async function getAnalyticsOverview(env, ownerId) {
  const [
    tasksByStatus,
    tasksByPriority,
    overdue,
    agentsByStatus,
    knowledgeByStatus,
    plansByStatus,
    runsByStatus,
    connectionsByProvider,
    resourcesByProvider,
    taskEvents,
    taskRunEvents,
    agentEvents,
    knowledgeEvents,
    orchestrationEvents,
    providerAuditEvents,
    aiOfficeEvents,
    conversationEvents,
    automationEvents,
    aiProviderEvents,
    mcpEvents,
    monitoringIncidentEvents,
    adminAuditEvents,
    approvalEvents
  ] = await Promise.all([
    env.DB.prepare("SELECT status, COUNT(*) AS count FROM tasks WHERE owner_id = ? GROUP BY status ORDER BY status").bind(ownerId).all(),
    env.DB.prepare("SELECT priority, COUNT(*) AS count FROM tasks WHERE owner_id = ? GROUP BY priority ORDER BY priority").bind(ownerId).all(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM tasks WHERE owner_id = ? AND due_at IS NOT NULL AND julianday(due_at) < julianday('now') AND status NOT IN ('completed','cancelled')").bind(ownerId).first(),
    env.DB.prepare("SELECT status, COUNT(*) AS count FROM agent_profiles WHERE owner_id = ? GROUP BY status ORDER BY status").bind(ownerId).all(),
    env.DB.prepare("SELECT status, COUNT(*) AS count FROM knowledge_documents WHERE owner_id = ? GROUP BY status ORDER BY status").bind(ownerId).all(),
    env.DB.prepare("SELECT status, COUNT(*) AS count FROM orchestration_plans WHERE owner_id = ? GROUP BY status ORDER BY status").bind(ownerId).all(),
    env.DB.prepare("SELECT status, COUNT(*) AS count FROM task_runs WHERE owner_id = ? GROUP BY status ORDER BY status").bind(ownerId).all(),
    env.DB.prepare("SELECT provider_key, status, COUNT(*) AS count FROM provider_connections WHERE owner_id = ? GROUP BY provider_key, status ORDER BY provider_key, status").bind(ownerId).all(),
    env.DB.prepare("SELECT provider_key, resource_type, COUNT(*) AS count FROM resource_inventory WHERE owner_id = ? GROUP BY provider_key, resource_type ORDER BY provider_key, resource_type").bind(ownerId).all(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM task_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM task_run_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM agent_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM knowledge_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM orchestration_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM ai_office_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM conversation_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM automation_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM ai_provider_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM mcp_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM monitoring_incident_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM admin_audit_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM action_approval_events WHERE owner_id = ? AND created_at >= datetime('now','-7 days')").bind(ownerId).first()
  ]);
  const sum = /* @__PURE__ */ __name((rows) => rows.reduce((total, row) => total + Number(row.count || 0), 0), "sum");
  const taskCount = sum(tasksByStatus.results);
  const openTasks = tasksByStatus.results.filter((row) => row.status !== "completed" && row.status !== "cancelled").reduce((total, row) => total + Number(row.count || 0), 0);
  return {
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    totals: {
      tasks: taskCount,
      openTasks,
      overdueTasks: Number(overdue?.count || 0),
      agents: sum(agentsByStatus.results),
      knowledgeDocuments: sum(knowledgeByStatus.results),
      orchestrationPlans: sum(plansByStatus.results),
      taskRuns: sum(runsByStatus.results),
      providerConnections: sum(connectionsByProvider.results),
      discoveredResources: sum(resourcesByProvider.results),
      activityEvents7d: Number(taskEvents?.count || 0) + Number(agentEvents?.count || 0) + Number(knowledgeEvents?.count || 0) + Number(orchestrationEvents?.count || 0) + Number(taskRunEvents?.count || 0) + Number(providerAuditEvents?.count || 0) + Number(aiOfficeEvents?.count || 0) + Number(conversationEvents?.count || 0) + Number(automationEvents?.count || 0) + Number(aiProviderEvents?.count || 0) + Number(mcpEvents?.count || 0) + Number(monitoringIncidentEvents?.count || 0) + Number(adminAuditEvents?.count || 0) + Number(approvalEvents?.count || 0)
    },
    tasksByStatus: tasksByStatus.results,
    tasksByPriority: tasksByPriority.results,
    agentsByStatus: agentsByStatus.results,
    knowledgeByStatus: knowledgeByStatus.results,
    plansByStatus: plansByStatus.results,
    runsByStatus: runsByStatus.results,
    connectionsByProvider: connectionsByProvider.results,
    resourcesByProvider: resourcesByProvider.results
  };
}
__name(getAnalyticsOverview, "getAnalyticsOverview");
async function getProjectAnalytics(env, ownerId) {
  const result = await env.DB.prepare(
    `SELECT p.id AS project_id, p.name AS project_name, p.status AS project_status,
      COUNT(t.id) AS total_tasks,
      SUM(CASE WHEN t.id IS NOT NULL AND t.status NOT IN ('completed','cancelled') THEN 1 ELSE 0 END) AS open_tasks,
      SUM(CASE WHEN t.status = 'blocked' THEN 1 ELSE 0 END) AS blocked_tasks,
      SUM(CASE WHEN t.due_at IS NOT NULL AND julianday(t.due_at) < julianday('now') AND t.status NOT IN ('completed','cancelled') THEN 1 ELSE 0 END) AS overdue_tasks,
      SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) AS completed_tasks,
      SUM(CASE WHEN t.status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_tasks,
      MAX(t.updated_at) AS last_task_activity
     FROM projects p
     LEFT JOIN tasks t ON t.workspace_id = p.id AND t.owner_id = p.owner_id
     WHERE p.owner_id = ?
     GROUP BY p.id, p.name, p.status, p.sort_order
     ORDER BY p.sort_order, p.name COLLATE NOCASE`
  ).bind(ownerId).all();
  return result.results.map((row) => {
    const total = Number(row.total_tasks || 0);
    const completed = Number(row.completed_tasks || 0);
    const cancelled = Number(row.cancelled_tasks || 0);
    const eligible = total - cancelled;
    return {
      ...row,
      total_tasks: total,
      open_tasks: Number(row.open_tasks || 0),
      blocked_tasks: Number(row.blocked_tasks || 0),
      overdue_tasks: Number(row.overdue_tasks || 0),
      completed_tasks: completed,
      cancelled_tasks: cancelled,
      completion_rate: eligible > 0 ? Math.round(completed / eligible * 1e3) / 10 : null
    };
  });
}
__name(getProjectAnalytics, "getProjectAnalytics");

// src/operations/analytics-snapshot-service.ts
function isAnalyticsOverview(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const metrics = value;
  if (typeof metrics.generatedAt !== "string" || !metrics.generatedAt) return false;
  const totals = metrics.totals;
  if (!totals || typeof totals !== "object" || Array.isArray(totals)) return false;
  const totalKeys = [
    "tasks",
    "openTasks",
    "overdueTasks",
    "agents",
    "knowledgeDocuments",
    "orchestrationPlans",
    "taskRuns",
    "providerConnections",
    "discoveredResources",
    "activityEvents7d"
  ];
  const totalRecord = totals;
  if (!totalKeys.every((key) => typeof totalRecord[key] === "number" && Number.isSafeInteger(totalRecord[key]) && totalRecord[key] >= 0)) return false;
  const rowArrays = [
    "tasksByStatus",
    "tasksByPriority",
    "agentsByStatus",
    "knowledgeByStatus",
    "plansByStatus",
    "runsByStatus",
    "connectionsByProvider",
    "resourcesByProvider"
  ];
  return rowArrays.every((key) => {
    const rows = metrics[key];
    return Array.isArray(rows) && rows.every((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return false;
      const row = item;
      return typeof row.count === "number" && Number.isSafeInteger(row.count) && row.count >= 0 && ["status", "priority", "provider_key", "resource_type"].every((field) => row[field] === void 0 || typeof row[field] === "string");
    });
  });
}
__name(isAnalyticsOverview, "isAnalyticsOverview");
async function captureAnalyticsSnapshot(env, ownerId, source = "manual", scheduledAt) {
  const metrics = await getAnalyticsOverview(env, ownerId);
  const serialized = JSON.stringify(metrics);
  if (new TextEncoder().encode(serialized).byteLength > 65536) {
    throw new Error("analytics_snapshot_too_large");
  }
  const id = crypto.randomUUID();
  const capturedAt = source === "scheduled" ? new Date(scheduledAt ?? Date.now()).toISOString() : null;
  if (source === "scheduled" && !Number.isFinite(Date.parse(capturedAt ?? ""))) {
    throw new Error("analytics_snapshot_schedule_time_invalid");
  }
  const result = await env.DB.prepare(
    "INSERT OR IGNORE INTO analytics_snapshots (id, owner_id, captured_at, metrics_json, capture_source) VALUES (?, ?, COALESCE(?, CURRENT_TIMESTAMP), ?, ?)"
  ).bind(id, ownerId, capturedAt, serialized, source).run();
  if ((result.meta?.changes ?? 0) !== 1) {
    if (source !== "scheduled" || !capturedAt) throw new Error("analytics_snapshot_failed");
    const existing = await env.DB.prepare(
      "SELECT id, captured_at, metrics_json FROM analytics_snapshots WHERE owner_id = ? AND capture_source = 'scheduled' AND date(captured_at) = date(?) ORDER BY captured_at DESC LIMIT 1"
    ).bind(ownerId, capturedAt).first();
    if (!existing) throw new Error("analytics_snapshot_failed");
    let existingMetrics;
    try {
      existingMetrics = JSON.parse(existing.metrics_json);
    } catch {
      throw new Error("analytics_snapshot_invalid");
    }
    if (!isAnalyticsOverview(existingMetrics)) throw new Error("analytics_snapshot_invalid");
    return { id: existing.id, captured_at: existing.captured_at, metrics: existingMetrics };
  }
  const row = await env.DB.prepare(
    "SELECT captured_at FROM analytics_snapshots WHERE id = ? AND owner_id = ?"
  ).bind(id, ownerId).first();
  if (!row) throw new Error("analytics_snapshot_failed");
  return { id, captured_at: row.captured_at, metrics };
}
__name(captureAnalyticsSnapshot, "captureAnalyticsSnapshot");
async function listAnalyticsSnapshots(env, ownerId) {
  const rows = await env.DB.prepare(
    "SELECT id, captured_at, metrics_json FROM analytics_snapshots WHERE owner_id = ? ORDER BY captured_at DESC LIMIT 90"
  ).bind(ownerId).all();
  return rows.results.flatMap((row) => {
    try {
      const metrics = JSON.parse(row.metrics_json);
      if (!isAnalyticsOverview(metrics)) return [];
      return [{ id: row.id, captured_at: row.captured_at, metrics }];
    } catch {
      return [];
    }
  });
}
__name(listAnalyticsSnapshots, "listAnalyticsSnapshots");
async function captureScheduledAnalyticsSnapshots(env, scheduledTime) {
  const scheduledAt = new Date(scheduledTime);
  if (!Number.isFinite(scheduledAt.getTime())) throw new Error("analytics_snapshot_schedule_time_invalid");
  const pageSize = 100;
  let afterId = "";
  let organizationCount = 0;
  let captured = 0;
  let failed = 0;
  while (true) {
    const page = await env.DB.prepare(
      "SELECT id FROM organizations WHERE status = 'active' AND id > ? ORDER BY id LIMIT ?"
    ).bind(afterId, pageSize).all();
    if (page.results.length === 0) break;
    const nextAfterId = page.results[page.results.length - 1]?.id;
    if (!nextAfterId || nextAfterId <= afterId) {
      throw new Error("analytics_snapshot_pagination_cursor_invalid");
    }
    organizationCount += page.results.length;
    for (const organization of page.results) {
      try {
        await captureAnalyticsSnapshot(env, organization.id, "scheduled", scheduledAt.getTime());
        captured += 1;
      } catch {
        failed += 1;
      }
    }
    afterId = nextAfterId;
    if (page.results.length < pageSize) break;
  }
  return { organizations: organizationCount, captured, failed };
}
__name(captureScheduledAnalyticsSnapshots, "captureScheduledAnalyticsSnapshots");

// src/operations/monitoring-service.ts
async function getMonitoringOverview(env, ownerId) {
  const [connections, failedSyncs, staleSyncs, failedRuns, overdueTasks, failedAudit] = await Promise.all([
    env.DB.prepare("SELECT (SELECT COUNT(*) FROM provider_connections WHERE owner_id = ? AND status IN ('needs_reauthorization','degraded')) + (SELECT COUNT(*) FROM ai_provider_connections WHERE owner_id = ? AND status IN ('unverified','degraded','disconnected')) AS count").bind(ownerId, ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM provider_sync_state WHERE owner_id = ? AND status = 'failed'").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM provider_sync_state WHERE owner_id = ? AND status IN ('running','partial') AND COALESCE(last_attempt_at, updated_at) < datetime('now','-24 hours')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM task_runs WHERE owner_id = ? AND status = 'failed' AND updated_at >= datetime('now','-24 hours')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM tasks WHERE owner_id = ? AND due_at IS NOT NULL AND julianday(due_at) < julianday('now') AND status NOT IN ('completed','cancelled')").bind(ownerId).first(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE owner_id = ? AND result = 'failed' AND created_at >= datetime('now','-24 hours')").bind(ownerId).first()
  ]);
  const checks = {
    providerConnectionsNeedingAttention: Number(connections?.count || 0),
    failedProviderSyncs: Number(failedSyncs?.count || 0),
    staleProviderSyncs: Number(staleSyncs?.count || 0),
    failedTaskRuns24h: Number(failedRuns?.count || 0),
    overdueTasks: Number(overdueTasks?.count || 0),
    failedAuditActions24h: Number(failedAudit?.count || 0)
  };
  const issues = [];
  if (checks.providerConnectionsNeedingAttention) issues.push({
    code: "provider_connection_attention",
    severity: "warning",
    count: checks.providerConnectionsNeedingAttention,
    summary: "Provider connections are disconnected, degraded, or need reauthorization."
  });
  if (checks.failedProviderSyncs) issues.push({
    code: "provider_sync_failed",
    severity: "critical",
    count: checks.failedProviderSyncs,
    summary: "Provider synchronization attempts have failed."
  });
  if (checks.staleProviderSyncs) issues.push({
    code: "provider_sync_stale",
    severity: "warning",
    count: checks.staleProviderSyncs,
    summary: "Provider synchronization is running or partial without a recent update."
  });
  if (checks.failedTaskRuns24h) issues.push({
    code: "task_run_failed",
    severity: "warning",
    count: checks.failedTaskRuns24h,
    summary: "Manual task run records were marked failed in the last 24 hours."
  });
  if (checks.overdueTasks) issues.push({
    code: "tasks_overdue",
    severity: "warning",
    count: checks.overdueTasks,
    summary: "Open tasks have passed their due date."
  });
  if (checks.failedAuditActions24h) issues.push({
    code: "audit_action_failed",
    severity: "warning",
    count: checks.failedAuditActions24h,
    summary: "Provider or administrative actions failed in the last 24 hours."
  });
  const critical = issues.some((issue) => issue.severity === "critical");
  return {
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    status: critical ? "degraded" : issues.length ? "attention" : "healthy",
    checks,
    issues
  };
}
__name(getMonitoringOverview, "getMonitoringOverview");

// src/operations/monitoring-incident-service.ts
var NEXT = {
  open: ["acknowledged", "resolved"],
  acknowledged: ["resolved"],
  resolved: []
};
var canTransitionIncident = /* @__PURE__ */ __name((from, to) => from === to || NEXT[from].includes(to), "canTransitionIncident");
var eventStatement = /* @__PURE__ */ __name((env, ownerId, actorId, incidentId, eventType, details) => env.DB.prepare(
  "INSERT INTO monitoring_incident_events (id, owner_id, incident_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1 AND EXISTS (SELECT 1 FROM monitoring_incidents WHERE id = ? AND owner_id = ?)"
).bind(crypto.randomUUID(), ownerId, incidentId, actorId, eventType, JSON.stringify(details), incidentId, ownerId), "eventStatement");
async function listMonitoringIncidents(env, ownerId) {
  const result = await env.DB.prepare(
    "SELECT id, issue_code, severity, status, occurrence_count, summary, first_seen_at, last_seen_at, acknowledged_at, resolved_at, created_at, updated_at FROM monitoring_incidents WHERE owner_id = ? ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END, last_seen_at DESC LIMIT 100"
  ).bind(ownerId).all();
  return result.results;
}
__name(listMonitoringIncidents, "listMonitoringIncidents");
async function evaluateMonitoringIncidents(env, ownerId, actorId) {
  const monitoring = await getMonitoringOverview(env, ownerId);
  const activeCodes = new Set(monitoring.issues.map((issue) => issue.code));
  for (const issue of monitoring.issues) {
    const id = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO monitoring_incidents (id, owner_id, issue_code, severity, status, occurrence_count, summary) VALUES (?, ?, ?, ?, 'open', ?, ?) ON CONFLICT(owner_id, issue_code) WHERE status IN ('open','acknowledged') DO UPDATE SET severity = excluded.severity, occurrence_count = excluded.occurrence_count, summary = excluded.summary, last_seen_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP"
      ).bind(id, ownerId, issue.code, issue.severity, issue.count, issue.summary),
      env.DB.prepare(
        "INSERT INTO monitoring_incident_events (id, owner_id, incident_id, actor_id, event_type, details_json) SELECT ?, ?, id, ?, 'monitoring.incident.observed', ? FROM monitoring_incidents WHERE owner_id = ? AND issue_code = ? AND status IN ('open','acknowledged')"
      ).bind(crypto.randomUUID(), ownerId, actorId, JSON.stringify({ severity: issue.severity, count: issue.count }), ownerId, issue.code)
    ]);
  }
  const active = await env.DB.prepare(
    "SELECT id, issue_code FROM monitoring_incidents WHERE owner_id = ? AND status IN ('open','acknowledged')"
  ).bind(ownerId).all();
  for (const incident of active.results) {
    if (activeCodes.has(incident.issue_code)) continue;
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE monitoring_incidents SET status = 'resolved', resolved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status IN ('open','acknowledged')"
      ).bind(incident.id, ownerId),
      eventStatement(env, ownerId, actorId, incident.id, "monitoring.incident.auto_resolved", { reason: "The latest health evaluation no longer reports this signal." })
    ]);
  }
  return { monitoring, incidents: await listMonitoringIncidents(env, ownerId) };
}
__name(evaluateMonitoringIncidents, "evaluateMonitoringIncidents");
async function updateMonitoringIncident(env, ownerId, actorId, incidentId, status) {
  if (!["open", "acknowledged", "resolved"].includes(status)) throw new Error("monitoring_incident_status_invalid");
  const current = await env.DB.prepare(
    "SELECT * FROM monitoring_incidents WHERE id = ? AND owner_id = ?"
  ).bind(incidentId, ownerId).first();
  if (!current) return null;
  if (!canTransitionIncident(current.status, status)) throw new Error("monitoring_incident_transition_invalid");
  if (status !== current.status) {
    const result = await env.DB.batch([
      env.DB.prepare(
        "UPDATE monitoring_incidents SET status = ?, acknowledged_at = CASE WHEN ? = 'acknowledged' THEN CURRENT_TIMESTAMP ELSE acknowledged_at END, resolved_at = CASE WHEN ? = 'resolved' THEN CURRENT_TIMESTAMP ELSE resolved_at END, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = ?"
      ).bind(status, status, status, incidentId, ownerId, current.status),
      eventStatement(env, ownerId, actorId, incidentId, "monitoring.incident.status.changed", { from: current.status, to: status })
    ]);
    if ((result[0]?.meta?.changes ?? 0) !== 1) throw new Error("monitoring_incident_status_conflict");
  }
  return await env.DB.prepare(
    "SELECT * FROM monitoring_incidents WHERE id = ? AND owner_id = ?"
  ).bind(incidentId, ownerId).first();
}
__name(updateMonitoringIncident, "updateMonitoringIncident");
async function listMonitoringIncidentEvents(env, ownerId, incidentId) {
  const result = await env.DB.prepare(
    "SELECT id, incident_id, actor_id, event_type, details_json, created_at FROM monitoring_incident_events WHERE owner_id = ? AND incident_id = ? ORDER BY created_at DESC LIMIT 100"
  ).bind(ownerId, incidentId).all();
  return result.results.map((row) => {
    let details = {};
    try {
      details = JSON.parse(String(row.details_json ?? "{}"));
    } catch {
      details = {};
    }
    return { ...row, details };
  });
}
__name(listMonitoringIncidentEvents, "listMonitoringIncidentEvents");
async function listSecurityIncidents(env, ownerId) {
  const result = await env.DB.prepare(
    "SELECT id, issue_code, severity, status, occurrence_count, summary, first_seen_at, last_seen_at, acknowledged_at, resolved_at, created_at, updated_at, assigned_to_subject FROM monitoring_incidents WHERE owner_id = ? AND issue_code LIKE 'security:%' ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END, last_seen_at DESC LIMIT 100"
  ).bind(ownerId).all();
  return result.results;
}
__name(listSecurityIncidents, "listSecurityIncidents");
async function createSecurityIncidentFromCorrelatedEvent(env, ownerId, actorId, input) {
  if (!Number.isSafeInteger(input.window_hours) || input.window_hours < 1 || input.window_hours > 168 || !Number.isSafeInteger(input.minimum_events) || input.minimum_events < 2 || input.minimum_events > 20) {
    throw new Error("security_incident_correlation_bounds_invalid");
  }
  const correlated = await listCorrelatedSecurityEvents(env, ownerId, input.window_hours, input.minimum_events);
  const match = correlated.find(
    (event) => event.action === input.action && event.target_type === input.target_type && event.target_id === input.target_id && event.provider_key === input.provider_key && event.result === input.result
  );
  if (!match) throw new Error("security_incident_source_not_correlated");
  const digestInput = [ownerId, match.action, match.target_type, match.target_id ?? "", match.provider_key ?? "", match.result].join("|");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(digestInput));
  const issueCode = "security:" + Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 64);
  const severity = match.event_count >= 10 ? "critical" : "warning";
  const summary = ("Repeated " + match.result + " audit event: " + match.action + " (" + match.event_count + " events)").slice(0, 500);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO monitoring_incidents (id, owner_id, issue_code, severity, status, occurrence_count, summary, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?) ON CONFLICT(owner_id, issue_code) WHERE status IN ('open','acknowledged') DO UPDATE SET severity = excluded.severity, occurrence_count = excluded.occurrence_count, summary = excluded.summary, last_seen_at = excluded.last_seen_at, updated_at = CURRENT_TIMESTAMP"
    ).bind(
      crypto.randomUUID(),
      ownerId,
      issueCode,
      severity,
      match.event_count,
      summary,
      match.first_seen_at,
      match.last_seen_at
    ),
    env.DB.prepare(
      "INSERT INTO monitoring_incident_events (id, owner_id, incident_id, actor_id, event_type, details_json) SELECT ?, ?, id, ?, 'security.incident.correlated', ? FROM monitoring_incidents WHERE owner_id = ? AND issue_code = ? AND status IN ('open','acknowledged')"
    ).bind(crypto.randomUUID(), ownerId, actorId, JSON.stringify({
      action: match.action,
      target_type: match.target_type,
      target_id: match.target_id,
      provider_key: match.provider_key,
      result: match.result,
      event_count: match.event_count,
      actor_count: match.actor_count,
      window_hours: input.window_hours,
      minimum_events: input.minimum_events,
      first_seen_at: match.first_seen_at,
      last_seen_at: match.last_seen_at
    }), ownerId, issueCode)
  ]);
  const incident = await env.DB.prepare(
    "SELECT id, issue_code, severity, status, occurrence_count, summary, first_seen_at, last_seen_at, acknowledged_at, resolved_at, created_at, updated_at FROM monitoring_incidents WHERE owner_id = ? AND issue_code = ? AND status IN ('open','acknowledged')"
  ).bind(ownerId, issueCode).first();
  if (!incident) throw new Error("security_incident_create_failed");
  return incident;
}
__name(createSecurityIncidentFromCorrelatedEvent, "createSecurityIncidentFromCorrelatedEvent");
async function assignSecurityIncident(env, ownerId, actorId, incidentId, assigneeSubject) {
  const current = await env.DB.prepare(
    "SELECT id, status, assigned_to_subject FROM monitoring_incidents WHERE id = ? AND owner_id = ? AND issue_code LIKE 'security:%'"
  ).bind(incidentId, ownerId).first();
  if (!current) return null;
  if (current.status === "resolved" && current.assigned_to_subject !== assigneeSubject) {
    throw new Error("security_incident_assignment_closed");
  }
  if (assigneeSubject) {
    const membership = await env.DB.prepare(
      "SELECT m.subject_id FROM organization_memberships m JOIN organizations o ON o.id = m.organization_id AND o.status = 'active' WHERE m.organization_id = ? AND m.subject_id = ? AND m.status = 'active'"
    ).bind(ownerId, assigneeSubject).first();
    if (!membership) throw new Error("security_incident_assignee_not_active");
  }
  if (current.assigned_to_subject !== assigneeSubject) {
    const result = await env.DB.batch([
      env.DB.prepare(
        "UPDATE monitoring_incidents SET assigned_to_subject = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND issue_code LIKE 'security:%' AND status IN ('open','acknowledged')"
      ).bind(assigneeSubject, incidentId, ownerId),
      env.DB.prepare(
        "INSERT INTO monitoring_incident_events (id, owner_id, incident_id, actor_id, event_type, details_json) SELECT ?, ?, id, ?, 'security.incident.assigned', ? FROM monitoring_incidents WHERE id = ? AND owner_id = ? AND issue_code LIKE 'security:%' AND changes() = 1"
      ).bind(crypto.randomUUID(), ownerId, actorId, JSON.stringify({
        from: current.assigned_to_subject,
        to: assigneeSubject
      }), incidentId, ownerId)
    ]);
    if (Number(result[0]?.meta?.changes ?? 0) !== 1) throw new Error("security_incident_assignment_conflict");
  }
  return await env.DB.prepare(
    "SELECT id, issue_code, severity, status, occurrence_count, summary, first_seen_at, last_seen_at, acknowledged_at, resolved_at, created_at, updated_at, assigned_to_subject FROM monitoring_incidents WHERE id = ? AND owner_id = ? AND issue_code LIKE 'security:%'"
  ).bind(incidentId, ownerId).first();
}
__name(assignSecurityIncident, "assignSecurityIncident");
async function addSecurityIncidentNote(env, ownerId, actorId, incidentId, note) {
  const cleanNote = note.trim();
  if (!cleanNote || cleanNote.length > 2e3) throw new Error("security_incident_note_invalid");
  const result = await env.DB.prepare(
    "INSERT INTO monitoring_incident_events (id, owner_id, incident_id, actor_id, event_type, details_json) SELECT ?, ?, id, ?, 'security.incident.note.added', ? FROM monitoring_incidents WHERE id = ? AND owner_id = ? AND issue_code LIKE 'security:%'"
  ).bind(crypto.randomUUID(), ownerId, actorId, JSON.stringify({ note: cleanNote }), incidentId, ownerId).run();
  if (Number(result.meta?.changes ?? 0) !== 1) return null;
  const events = await listMonitoringIncidentEvents(env, ownerId, incidentId);
  return events[0] ?? null;
}
__name(addSecurityIncidentNote, "addSecurityIncidentNote");

// src/operations/orchestration-service.ts
var ORCHESTRATION_STATUSES = /* @__PURE__ */ new Set(["draft", "ready", "completed", "cancelled"]);
var ORCHESTRATION_TRANSITIONS = {
  draft: ["ready", "cancelled"],
  ready: ["completed", "cancelled"],
  completed: [],
  cancelled: []
};
var canTransitionOrchestrationStatus = /* @__PURE__ */ __name((from, to) => from === to || ORCHESTRATION_TRANSITIONS[from].includes(to), "canTransitionOrchestrationStatus");
async function listOrchestrationPlans(env, ownerId) {
  const plans = await env.DB.prepare(
    "SELECT p.*, COUNT(s.id) AS step_count FROM (SELECT * FROM orchestration_plans WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 100) p LEFT JOIN orchestration_plan_steps s ON s.owner_id = p.owner_id AND s.plan_id = p.id GROUP BY p.id ORDER BY p.updated_at DESC"
  ).bind(ownerId).all();
  if (plans.results.length === 0) return [];
  const steps = await env.DB.prepare(
    "SELECT s.id, s.plan_id, s.task_id, t.title AS task_title, t.status AS task_status, s.position FROM orchestration_plan_steps s JOIN tasks t ON t.id = s.task_id AND t.owner_id = s.owner_id WHERE s.owner_id = ? AND s.plan_id IN (SELECT id FROM orchestration_plans WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 100) ORDER BY s.plan_id, s.position"
  ).bind(ownerId, ownerId).all();
  const grouped = /* @__PURE__ */ new Map();
  for (const step of steps.results) {
    const items = grouped.get(step.plan_id) ?? [];
    items.push(step);
    grouped.set(step.plan_id, items);
  }
  return plans.results.map((plan) => ({ ...plan, steps: grouped.get(plan.id) ?? [] }));
}
__name(listOrchestrationPlans, "listOrchestrationPlans");
async function createOrchestrationPlan(env, ownerId, actorId, titleInput, descriptionInput, taskIdsInput) {
  const title = titleInput.trim();
  const description = descriptionInput.trim();
  const taskIds = [...new Set(taskIdsInput.map((id2) => id2.trim()).filter(Boolean))];
  if (title.length < 1 || title.length > 120) throw new Error("orchestration_title_invalid");
  if (description.length > 2e3) throw new Error("orchestration_description_invalid");
  if (taskIds.length < 1 || taskIds.length > 50 || taskIds.length !== taskIdsInput.length) {
    throw new Error("orchestration_tasks_invalid");
  }
  const placeholders = taskIds.map(() => "?").join(",");
  const tasks = await env.DB.prepare(
    "SELECT id, title, status FROM tasks WHERE owner_id = ? AND id IN (" + placeholders + ")"
  ).bind(ownerId, ...taskIds).all();
  if (tasks.results.length !== taskIds.length) throw new Error("orchestration_task_not_found");
  const id = crypto.randomUUID();
  const statements = [
    env.DB.prepare(
      "INSERT INTO orchestration_plans (id, owner_id, title, description, status, created_by) VALUES (?, ?, ?, ?, 'draft', ?)"
    ).bind(id, ownerId, title, description, actorId),
    ...taskIds.map((taskId, position) => env.DB.prepare(
      "INSERT INTO orchestration_plan_steps (id, owner_id, plan_id, task_id, position) VALUES (?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), ownerId, id, taskId, position)),
    env.DB.prepare(
      "INSERT INTO orchestration_events (id, owner_id, plan_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, 'orchestration.plan.created', ?)"
    ).bind(crypto.randomUUID(), ownerId, id, actorId, JSON.stringify({ task_count: taskIds.length, status: "draft" }))
  ];
  await env.DB.batch(statements);
  const plan = await env.DB.prepare(
    "SELECT * FROM orchestration_plans WHERE id = ? AND owner_id = ?"
  ).bind(id, ownerId).first();
  if (!plan) throw new Error("orchestration_create_failed");
  return plan;
}
__name(createOrchestrationPlan, "createOrchestrationPlan");
async function validatePlanReadiness(env, ownerId, planId) {
  const steps = await env.DB.prepare(
    "SELECT s.task_id, s.position, t.status FROM orchestration_plan_steps s JOIN tasks t ON t.id = s.task_id AND t.owner_id = s.owner_id WHERE s.owner_id = ? AND s.plan_id = ? AND t.owner_id = ? ORDER BY s.position"
  ).bind(ownerId, planId, ownerId).all();
  if (steps.results.length === 0) throw new Error("orchestration_plan_empty");
  const positions = new Map(steps.results.map((step) => [step.task_id, step.position]));
  if (steps.results.some((step) => step.status === "cancelled")) throw new Error("orchestration_task_cancelled");
  if (steps.results.some((step) => step.status === "blocked")) throw new Error("orchestration_task_blocked");
  const taskIds = steps.results.map((step) => step.task_id);
  const placeholders = taskIds.map(() => "?").join(",");
  const dependencies = await env.DB.prepare(
    "SELECT d.task_id, d.depends_on_task_id, blocker.status AS blocker_status FROM task_dependencies d JOIN tasks blocker ON blocker.id = d.depends_on_task_id AND blocker.owner_id = d.owner_id WHERE d.owner_id = ? AND d.task_id IN (" + placeholders + ") AND blocker.owner_id = ?"
  ).bind(ownerId, ...taskIds, ownerId).all();
  for (const dependency of dependencies.results) {
    const currentPosition = positions.get(dependency.task_id);
    const dependencyPosition = positions.get(dependency.depends_on_task_id);
    if (dependencyPosition !== void 0 && currentPosition !== void 0) {
      if (dependencyPosition >= currentPosition) throw new Error("orchestration_dependency_order_invalid");
    } else if (dependency.blocker_status !== "completed") {
      throw new Error("orchestration_external_dependency_unresolved");
    }
  }
}
__name(validatePlanReadiness, "validatePlanReadiness");
function buildOrchestrationSimulation(plan, tasks, dependencies, simulatedAt = (/* @__PURE__ */ new Date()).toISOString()) {
  const positions = new Map(tasks.map((task) => [task.task_id, task.position]));
  const taskById = new Map(tasks.map((task) => [task.task_id, task]));
  const issues = [];
  const steps = [...tasks].sort((a, b) => a.position - b.position).map((task) => {
    const blockers = [];
    const waitingFor = [];
    if (task.task_status === "cancelled") {
      blockers.push("Task is cancelled and cannot participate in a ready plan.");
      issues.push({ code: "task_cancelled", task_id: task.task_id, message: blockers[blockers.length - 1] });
    } else if (task.task_status === "blocked") {
      blockers.push("Task is blocked and must be unblocked before the plan can be readied.");
      issues.push({ code: "task_blocked", task_id: task.task_id, message: blockers[blockers.length - 1] });
    }
    for (const dependency of dependencies.filter((item) => item.task_id === task.task_id)) {
      const dependencyPosition = positions.get(dependency.depends_on_task_id);
      if (dependencyPosition !== void 0) {
        if (dependencyPosition >= task.position) {
          const message = "An in-plan dependency is ordered after its dependent task.";
          blockers.push(message);
          issues.push({ code: "dependency_order_invalid", task_id: task.task_id, dependency_task_id: dependency.depends_on_task_id, message });
        } else if (taskById.get(dependency.depends_on_task_id)?.task_status !== "completed") {
          waitingFor.push(dependency.depends_on_task_id);
        }
      } else if (dependency.blocker_status !== "completed") {
        const message = "An external dependency is not completed.";
        blockers.push(message);
        issues.push({ code: "external_dependency_unresolved", task_id: task.task_id, dependency_task_id: dependency.depends_on_task_id, message });
      }
    }
    const state = blockers.length ? "blocked" : task.task_status === "completed" ? "completed" : waitingFor.length ? "waiting" : "ordered";
    return { ...task, state, waiting_for: waitingFor, blockers };
  });
  const blockedCount = steps.filter((step) => step.state === "blocked").length;
  const waitingCount = steps.filter((step) => step.state === "waiting").length;
  const completedCount = steps.filter((step) => step.state === "completed").length;
  const orderedCount = steps.filter((step) => step.state === "ordered").length;
  return {
    plan_id: plan.id,
    plan_title: plan.title,
    plan_status: plan.status,
    simulated_at: simulatedAt,
    step_count: steps.length,
    ordered_count: orderedCount,
    waiting_count: waitingCount,
    blocked_count: blockedCount,
    completed_count: completedCount,
    can_mark_ready: plan.status === "draft" && steps.length > 0 && blockedCount === 0,
    can_complete: plan.status === "ready" && steps.length > 0 && completedCount === steps.length,
    issues,
    steps
  };
}
__name(buildOrchestrationSimulation, "buildOrchestrationSimulation");
async function simulateOrchestrationPlan(env, ownerId, planId) {
  const plan = await env.DB.prepare(
    "SELECT id, title, status FROM orchestration_plans WHERE id = ? AND owner_id = ?"
  ).bind(planId, ownerId).first();
  if (!plan) return null;
  const tasks = await env.DB.prepare(
    "SELECT s.task_id, s.position, t.title AS task_title, t.status AS task_status FROM orchestration_plan_steps s JOIN tasks t ON t.id = s.task_id AND t.owner_id = s.owner_id WHERE s.owner_id = ? AND s.plan_id = ? ORDER BY s.position"
  ).bind(ownerId, planId).all();
  const taskIds = tasks.results.map((task) => task.task_id);
  let dependencies = [];
  if (taskIds.length) {
    const placeholders = taskIds.map(() => "?").join(",");
    const result = await env.DB.prepare(
      "SELECT d.task_id, d.depends_on_task_id, blocker.title AS blocker_title, blocker.status AS blocker_status FROM task_dependencies d JOIN tasks blocker ON blocker.id = d.depends_on_task_id AND blocker.owner_id = d.owner_id WHERE d.owner_id = ? AND d.task_id IN (" + placeholders + ")"
    ).bind(ownerId, ...taskIds).all();
    dependencies = result.results;
  }
  return buildOrchestrationSimulation(plan, tasks.results, dependencies);
}
__name(simulateOrchestrationPlan, "simulateOrchestrationPlan");
async function updateOrchestrationPlanStatus(env, ownerId, actorId, planId, status) {
  if (!ORCHESTRATION_STATUSES.has(status)) throw new Error("orchestration_status_invalid");
  const current = await env.DB.prepare(
    "SELECT * FROM orchestration_plans WHERE id = ? AND owner_id = ?"
  ).bind(planId, ownerId).first();
  if (!current) return null;
  if (!canTransitionOrchestrationStatus(current.status, status)) throw new Error("orchestration_transition_invalid");
  if (status === "ready") await validatePlanReadiness(env, ownerId, planId);
  if (status === "completed") {
    const pending = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM orchestration_plan_steps s JOIN tasks t ON t.id = s.task_id AND t.owner_id = s.owner_id WHERE s.owner_id = ? AND s.plan_id = ? AND t.owner_id = ? AND t.status <> 'completed'"
    ).bind(ownerId, planId, ownerId).first();
    if ((pending?.count ?? 0) > 0) throw new Error("orchestration_tasks_incomplete");
  }
  if (status !== current.status) {
    const eventId = crypto.randomUUID();
    const readinessGuard = status === "ready" ? `AND EXISTS (
          SELECT 1 FROM orchestration_plan_steps s WHERE s.owner_id = ? AND s.plan_id = ?
        )
        AND NOT EXISTS (
          SELECT 1 FROM orchestration_plan_steps s
          JOIN tasks t ON t.id = s.task_id AND t.owner_id = s.owner_id
          WHERE s.owner_id = ? AND s.plan_id = ? AND t.status IN ('cancelled', 'blocked')
        )
        AND NOT EXISTS (
          SELECT 1
          FROM task_dependencies d
          JOIN orchestration_plan_steps current_step
            ON current_step.owner_id = d.owner_id AND current_step.plan_id = ? AND current_step.task_id = d.task_id
          LEFT JOIN orchestration_plan_steps blocker_step
            ON blocker_step.owner_id = d.owner_id AND blocker_step.plan_id = current_step.plan_id
            AND blocker_step.task_id = d.depends_on_task_id
          JOIN tasks blocker ON blocker.id = d.depends_on_task_id AND blocker.owner_id = d.owner_id
          WHERE d.owner_id = ?
            AND ((blocker_step.id IS NOT NULL AND blocker_step.position >= current_step.position)
              OR (blocker_step.id IS NULL AND blocker.status <> 'completed'))
        )` : status === "completed" ? `AND EXISTS (
            SELECT 1 FROM orchestration_plan_steps s WHERE s.owner_id = ? AND s.plan_id = ?
          )
          AND NOT EXISTS (
            SELECT 1 FROM orchestration_plan_steps s
            JOIN tasks t ON t.id = s.task_id AND t.owner_id = s.owner_id
            WHERE s.owner_id = ? AND s.plan_id = ? AND t.status <> 'completed'
          )` : "";
    const guardBindings = status === "ready" ? [ownerId, planId, ownerId, planId, planId, ownerId] : status === "completed" ? [ownerId, planId, ownerId, planId] : [];
    const results = await env.DB.batch([
      env.DB.prepare(
        "UPDATE orchestration_plans SET status = ?, updated_at = CURRENT_TIMESTAMP, completed_at = CASE WHEN ? = 'completed' THEN CURRENT_TIMESTAMP ELSE completed_at END WHERE id = ? AND owner_id = ? AND status = ?" + readinessGuard
      ).bind(status, status, planId, ownerId, current.status, ...guardBindings),
      env.DB.prepare(
        "INSERT INTO orchestration_events (id, owner_id, plan_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, 'orchestration.plan.status.changed', ? WHERE changes() = 1"
      ).bind(eventId, ownerId, planId, actorId, JSON.stringify({ from: current.status, to: status }))
    ]);
    if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("orchestration_status_conflict");
  }
  return await env.DB.prepare(
    "SELECT * FROM orchestration_plans WHERE id = ? AND owner_id = ?"
  ).bind(planId, ownerId).first();
}
__name(updateOrchestrationPlanStatus, "updateOrchestrationPlanStatus");
async function listOrchestrationEvents(env, ownerId, planId) {
  const result = await env.DB.prepare(
    "SELECT id, plan_id, actor_id, event_type, details_json, created_at FROM orchestration_events WHERE owner_id = ? AND plan_id = ? ORDER BY created_at DESC LIMIT 100"
  ).bind(ownerId, planId).all();
  return result.results.map((row) => {
    let details = {};
    try {
      details = JSON.parse(String(row.details_json ?? "{}"));
    } catch {
      details = {};
    }
    return { ...row, details };
  });
}
__name(listOrchestrationEvents, "listOrchestrationEvents");

// src/security/request-guards.ts
function isSameOriginJson(request4, url) {
  const origin = request4.headers.get("Origin");
  const contentType = request4.headers.get("Content-Type") ?? "";
  return origin === url.origin && /^application\/json(?:\s*;|\s*$)/i.test(contentType.trim());
}
__name(isSameOriginJson, "isSameOriginJson");
async function hasBoundedJsonBody(request4, maxBytes = 1048576) {
  const declared = request4.headers.get("Content-Length");
  if (declared !== null) {
    if (!/^\d+$/.test(declared)) return false;
    const length = Number(declared);
    if (!Number.isSafeInteger(length) || length > maxBytes) return false;
  }
  if (!request4.body) return true;
  const reader = request4.clone().body?.getReader();
  if (!reader) return true;
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return true;
      total += value.byteLength;
      if (total > maxBytes) {
        void reader.cancel("request_body_too_large").catch(() => void 0);
        return false;
      }
    }
  } finally {
    reader.releaseLock();
  }
}
__name(hasBoundedJsonBody, "hasBoundedJsonBody");

// src/operations/central-agent-service.ts
var DEFAULT_BOUNDARIES = {
  may_create_tasks: true,
  may_read_owner_context: true,
  may_assign_agents: false,
  may_execute_agents: false,
  may_execute_automations: false,
  may_call_external_mcp: false,
  may_use_paid_ai: false
};
async function getCentralAgentProfile(env, ownerId) {
  const profile = await env.DB.prepare(
    "SELECT * FROM central_agent_profiles WHERE owner_id = ?"
  ).bind(ownerId).first();
  if (profile) return profile;
  const timestamp = (/* @__PURE__ */ new Date()).toISOString();
  return {
    owner_id: ownerId,
    display_name: "Central Agent",
    operating_mode: "manual_only",
    system_boundaries_json: JSON.stringify(DEFAULT_BOUNDARIES),
    created_at: timestamp,
    updated_at: timestamp
  };
}
__name(getCentralAgentProfile, "getCentralAgentProfile");
async function getCentralAgentContext(env, ownerId) {
  const [tasks, agents, knowledge, plans, profile] = await Promise.all([
    env.DB.prepare(
      "SELECT id, title, description, status, priority, assigned_agent_id, due_at, updated_at FROM tasks WHERE owner_id = ? AND status NOT IN ('completed','cancelled') ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, updated_at DESC LIMIT 30"
    ).bind(ownerId).all(),
    env.DB.prepare(
      "SELECT id, display_name, role, description, status, capabilities_json, operating_mode FROM agent_profiles WHERE owner_id = ? AND status <> 'archived' ORDER BY display_name LIMIT 30"
    ).bind(ownerId).all(),
    env.DB.prepare(
      "SELECT id, title, description, tags_json, current_version, updated_at FROM knowledge_documents WHERE owner_id = ? AND status = 'published' ORDER BY updated_at DESC LIMIT 30"
    ).bind(ownerId).all(),
    env.DB.prepare(
      "SELECT id, title, description, status, updated_at FROM orchestration_plans WHERE owner_id = ? AND status IN ('draft','ready') ORDER BY updated_at DESC LIMIT 20"
    ).bind(ownerId).all(),
    getCentralAgentProfile(env, ownerId)
  ]);
  return {
    profile: {
      display_name: profile.display_name,
      operating_mode: profile.operating_mode,
      boundaries: JSON.parse(profile.system_boundaries_json)
    },
    context: {
      open_tasks: tasks.results,
      agents: agents.results.map((agent) => {
        let capabilities = [];
        try {
          capabilities = JSON.parse(String(agent.capabilities_json ?? "[]"));
        } catch {
          capabilities = [];
        }
        return { ...agent, capabilities };
      }),
      published_knowledge: knowledge.results.map((item) => {
        let tags = [];
        try {
          tags = JSON.parse(String(item.tags_json ?? "[]"));
        } catch {
          tags = [];
        }
        return { ...item, tags };
      }),
      orchestration_plans: plans.results
    },
    execution: {
      enabled: false,
      provider_calls_enabled: false,
      paid_ai_enabled: false,
      external_mcp_enabled: false,
      agent_dispatch_enabled: false,
      automation_execution_enabled: false
    }
  };
}
__name(getCentralAgentContext, "getCentralAgentContext");
async function listCentralAgentIntakes(env, ownerId) {
  const result = await env.DB.prepare(
    "SELECT i.id, i.request_text, i.status, i.idempotency_key, i.created_at, t.id AS task_id, t.title AS task_title, t.status AS task_status, t.priority AS task_priority FROM central_agent_intakes i LEFT JOIN tasks t ON t.id = i.task_id AND t.owner_id = i.owner_id WHERE i.owner_id = ? ORDER BY i.created_at DESC LIMIT 50"
  ).bind(ownerId).all();
  return result.results;
}
__name(listCentralAgentIntakes, "listCentralAgentIntakes");
async function submitCentralAgentIntake(env, ownerId, actorId, input) {
  const title = input.title.trim();
  const requestText = input.requestText.trim();
  const key = input.idempotencyKey.trim();
  const priority = input.priority ?? "normal";
  if (title.length < 1 || title.length > 120) throw new Error("central_agent_title_invalid");
  if (requestText.length < 1 || requestText.length > 4e3) throw new Error("central_agent_request_invalid");
  if (key.length < 1 || key.length > 128) throw new Error("central_agent_idempotency_invalid");
  if (!["low", "normal", "high", "urgent"].includes(priority)) throw new Error("central_agent_priority_invalid");
  const existing = await env.DB.prepare(
    "SELECT i.id, i.request_text, i.status, i.created_at, t.id AS task_id, t.title AS task_title, t.priority AS task_priority FROM central_agent_intakes i LEFT JOIN tasks t ON t.id = i.task_id AND t.owner_id = i.owner_id WHERE i.owner_id = ? AND i.idempotency_key = ?"
  ).bind(ownerId, key).first();
  const assertMatchingIdempotencyPayload = /* @__PURE__ */ __name((record) => {
    if (record.task_title !== title || record.request_text !== requestText || record.task_priority !== priority) {
      throw new Error("central_agent_idempotency_conflict");
    }
    return record;
  }, "assertMatchingIdempotencyPayload");
  if (existing) return assertMatchingIdempotencyPayload(existing);
  const intakeId = crypto.randomUUID();
  const taskId = crypto.randomUUID();
  const eventId = crypto.randomUUID();
  const taskEventId = crypto.randomUUID();
  try {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO tasks (id, owner_id, workspace_id, title, description, status, priority) VALUES (?, ?, NULL, ?, ?, 'inbox', ?)"
      ).bind(taskId, ownerId, title, requestText, priority),
      env.DB.prepare(
        "INSERT INTO task_events (id, owner_id, task_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, 'task.created', ?)"
      ).bind(taskEventId, ownerId, taskId, actorId, JSON.stringify({ status: "inbox", priority, source: "central_agent_intake" })),
      env.DB.prepare(
        "INSERT INTO central_agent_intakes (id, owner_id, submitted_by, request_text, task_id, idempotency_key) VALUES (?, ?, ?, ?, ?, ?)"
      ).bind(intakeId, ownerId, actorId, requestText, taskId, key),
      env.DB.prepare(
        "INSERT INTO central_agent_events (id, owner_id, intake_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, 'central_agent.intake.accepted', ?)"
      ).bind(eventId, ownerId, intakeId, actorId, JSON.stringify({ task_id: taskId, priority }))
    ]);
  } catch {
    const raced = await env.DB.prepare(
      "SELECT i.id, i.request_text, i.status, i.created_at, t.id AS task_id, t.title AS task_title, t.priority AS task_priority FROM central_agent_intakes i LEFT JOIN tasks t ON t.id = i.task_id AND t.owner_id = i.owner_id WHERE i.owner_id = ? AND i.idempotency_key = ?"
    ).bind(ownerId, key).first();
    if (raced) return assertMatchingIdempotencyPayload(raced);
    throw new Error("central_agent_intake_create_failed");
  }
  const intake = await env.DB.prepare(
    "SELECT i.id, i.request_text, i.status, i.created_at, t.id AS task_id, t.title AS task_title, t.status AS task_status, t.priority AS task_priority FROM central_agent_intakes i JOIN tasks t ON t.id = i.task_id AND t.owner_id = i.owner_id WHERE i.id = ? AND i.owner_id = ?"
  ).bind(intakeId, ownerId).first();
  if (!intake) throw new Error("central_agent_intake_failed");
  return intake;
}
__name(submitCentralAgentIntake, "submitCentralAgentIntake");

// src/operations/ai-office-service.ts
var AIOFFICE_STATUS_TRANSITIONS = {
  active: ["paused", "archived"],
  paused: ["active", "archived"],
  archived: []
};
var AIOFFICE_MEMBERSHIP_TRANSITIONS = {
  invited: ["active", "removed"],
  active: ["removed"],
  removed: ["invited"]
};
var AIOFFICE_HANDOFF_TRANSITIONS = {
  proposed: ["accepted", "declined", "cancelled"],
  accepted: ["completed", "cancelled"],
  declined: [],
  cancelled: [],
  completed: []
};
var slugify = /* @__PURE__ */ __name((value) => value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80), "slugify");
var officeEventStatement = /* @__PURE__ */ __name((env, ownerId, officeId, actorId, eventType, details) => env.DB.prepare(
  "INSERT INTO ai_office_events (id, owner_id, office_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1"
).bind(crypto.randomUUID(), ownerId, officeId, actorId, eventType, JSON.stringify(details)), "officeEventStatement");
async function listAIOffices(env, ownerId) {
  const result = await env.DB.prepare(
    "SELECT o.*, (SELECT COUNT(*) FROM ai_office_memberships m WHERE m.owner_id = o.owner_id AND m.office_id = o.id AND m.status = 'active') AS active_member_count, (SELECT COUNT(*) FROM ai_office_resources r WHERE r.owner_id = o.owner_id AND r.office_id = o.id) AS resource_count, (SELECT COUNT(*) FROM ai_office_handoffs h WHERE h.owner_id = o.owner_id AND (h.source_office_id = o.id OR h.target_office_id = o.id) AND h.status IN ('proposed','accepted')) AS open_handoff_count FROM ai_offices o WHERE o.owner_id = ? ORDER BY CASE o.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, o.name LIMIT 100"
  ).bind(ownerId).all();
  return result.results;
}
__name(listAIOffices, "listAIOffices");
async function createAIOffice(env, ownerId, actorId, input) {
  const name = input.name.trim();
  const description = (input.description ?? "").trim();
  const responsibilities = (input.responsibilities ?? "").trim();
  const slug = slugify(input.slug?.trim() || name);
  if (name.length < 1 || name.length > 100) throw new Error("ai_office_name_invalid");
  if (!slug || slug.length > 80) throw new Error("ai_office_slug_invalid");
  if (description.length > 2e3 || responsibilities.length > 4e3) throw new Error("ai_office_description_invalid");
  const id = crypto.randomUUID();
  let results;
  try {
    results = await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO ai_offices (id, owner_id, name, slug, description, responsibilities, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)"
      ).bind(id, ownerId, name, slug, description, responsibilities, actorId),
      officeEventStatement(env, ownerId, id, actorId, "ai_office.created", { name, slug })
    ]);
  } catch {
    const existing = await env.DB.prepare("SELECT id FROM ai_offices WHERE owner_id = ? AND slug = ?").bind(ownerId, slug).first();
    if (existing) throw new Error("ai_office_slug_conflict");
    throw new Error("ai_office_create_failed");
  }
  if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("ai_office_create_failed");
  const office = await env.DB.prepare("SELECT * FROM ai_offices WHERE id = ? AND owner_id = ?").bind(id, ownerId).first();
  if (!office) throw new Error("ai_office_create_failed");
  return office;
}
__name(createAIOffice, "createAIOffice");
async function updateAIOfficeStatus(env, ownerId, actorId, officeId, status) {
  if (!["active", "paused", "archived"].includes(status)) throw new Error("ai_office_status_invalid");
  const current = await env.DB.prepare("SELECT * FROM ai_offices WHERE id = ? AND owner_id = ?").bind(officeId, ownerId).first();
  if (!current) return null;
  if (status !== current.status && !AIOFFICE_STATUS_TRANSITIONS[current.status].includes(status)) throw new Error("ai_office_status_transition_invalid");
  if (status !== current.status) {
    const results = await env.DB.batch([
      env.DB.prepare("UPDATE ai_offices SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = ?").bind(status, officeId, ownerId, current.status),
      officeEventStatement(env, ownerId, officeId, actorId, "ai_office.status.changed", { from: current.status, to: status })
    ]);
    if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("ai_office_status_conflict");
  }
  return await env.DB.prepare("SELECT * FROM ai_offices WHERE id = ? AND owner_id = ?").bind(officeId, ownerId).first();
}
__name(updateAIOfficeStatus, "updateAIOfficeStatus");
async function listAIOfficeMembers(env, ownerId, officeId) {
  const result = await env.DB.prepare(
    "SELECT m.id, m.office_id, m.agent_id, a.display_name AS agent_name, a.role AS agent_role, a.agent_type, m.membership_role, m.status, m.created_at, m.updated_at FROM ai_office_memberships m JOIN ai_offices o ON o.id = m.office_id AND o.owner_id = m.owner_id JOIN agent_profiles a ON a.id = m.agent_id AND a.owner_id = m.owner_id WHERE m.owner_id = ? AND m.office_id = ? ORDER BY CASE m.membership_role WHEN 'lead' THEN 0 WHEN 'specialist' THEN 1 ELSE 2 END, a.display_name"
  ).bind(ownerId, officeId).all();
  return result.results;
}
__name(listAIOfficeMembers, "listAIOfficeMembers");
async function addAIOfficeMember(env, ownerId, actorId, officeId, agentId, role) {
  if (!["lead", "member", "specialist"].includes(role)) throw new Error("ai_office_role_invalid");
  const [office, agent] = await Promise.all([
    env.DB.prepare("SELECT id, status FROM ai_offices WHERE id = ? AND owner_id = ?").bind(officeId, ownerId).first(),
    env.DB.prepare("SELECT id FROM agent_profiles WHERE id = ? AND owner_id = ?").bind(agentId, ownerId).first()
  ]);
  if (!office || !agent) throw new Error("ai_office_member_target_not_found");
  if (office.status !== "active") throw new Error("ai_office_not_active");
  const existing = await env.DB.prepare("SELECT id, status FROM ai_office_memberships WHERE owner_id = ? AND office_id = ? AND agent_id = ?").bind(ownerId, officeId, agentId).first();
  const membershipId = existing?.id ?? crypto.randomUUID();
  if (existing && existing.status !== "removed") throw new Error("ai_office_member_exists");
  const mutation = existing ? env.DB.prepare("UPDATE ai_office_memberships SET status = 'invited', membership_role = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = 'removed'").bind(role, membershipId, ownerId) : env.DB.prepare(
    "INSERT INTO ai_office_memberships (id, owner_id, office_id, agent_id, membership_role, status, created_by) VALUES (?, ?, ?, ?, ?, 'invited', ?)"
  ).bind(membershipId, ownerId, officeId, agentId, role, actorId);
  const results = await env.DB.batch([
    mutation,
    officeEventStatement(env, ownerId, officeId, actorId, "ai_office.member.invited", { membership_id: membershipId, agent_id: agentId, role })
  ]);
  if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("ai_office_membership_conflict");
  return await env.DB.prepare("SELECT * FROM ai_office_memberships WHERE id = ? AND owner_id = ?").bind(membershipId, ownerId).first() ?? {};
}
__name(addAIOfficeMember, "addAIOfficeMember");
async function updateAIOfficeMemberStatus(env, ownerId, actorId, membershipId, status) {
  if (!["invited", "active", "removed"].includes(status)) throw new Error("ai_office_membership_status_invalid");
  const current = await env.DB.prepare("SELECT * FROM ai_office_memberships WHERE id = ? AND owner_id = ?").bind(membershipId, ownerId).first();
  if (!current) return null;
  if (status !== current.status && !AIOFFICE_MEMBERSHIP_TRANSITIONS[current.status].includes(status)) throw new Error("ai_office_membership_transition_invalid");
  if (status !== current.status) {
    const results = await env.DB.batch([
      env.DB.prepare("UPDATE ai_office_memberships SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = ?").bind(status, membershipId, ownerId, current.status),
      officeEventStatement(env, ownerId, current.office_id, actorId, "ai_office.member.status.changed", { membership_id: membershipId, agent_id: current.agent_id, from: current.status, to: status })
    ]);
    if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("ai_office_membership_conflict");
  }
  return await env.DB.prepare("SELECT * FROM ai_office_memberships WHERE id = ? AND owner_id = ?").bind(membershipId, ownerId).first();
}
__name(updateAIOfficeMemberStatus, "updateAIOfficeMemberStatus");
async function linkAIOfficeResource(env, ownerId, actorId, officeId, resourceType, resourceId) {
  if (!["task", "knowledge", "orchestration_plan"].includes(resourceType)) throw new Error("ai_office_resource_type_invalid");
  const office = await env.DB.prepare("SELECT id, status FROM ai_offices WHERE id = ? AND owner_id = ?").bind(officeId, ownerId).first();
  if (!office) throw new Error("ai_office_not_found");
  if (office.status !== "active") throw new Error("ai_office_not_active");
  const table = resourceType === "task" ? "tasks" : resourceType === "knowledge" ? "knowledge_documents" : "orchestration_plans";
  const resource = await env.DB.prepare("SELECT id FROM " + table + " WHERE id = ? AND owner_id = ?").bind(resourceId, ownerId).first();
  if (!resource) throw new Error("ai_office_resource_not_found");
  const id = crypto.randomUUID();
  try {
    const results = await env.DB.batch([
      env.DB.prepare("INSERT INTO ai_office_resources (id, owner_id, office_id, resource_type, resource_id, added_by) VALUES (?, ?, ?, ?, ?, ?)").bind(id, ownerId, officeId, resourceType, resourceId, actorId),
      officeEventStatement(env, ownerId, officeId, actorId, "ai_office.resource.linked", { resource_type: resourceType, resource_id: resourceId })
    ]);
    if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("ai_office_resource_link_failed");
  } catch {
    const existing = await env.DB.prepare("SELECT id FROM ai_office_resources WHERE owner_id = ? AND office_id = ? AND resource_type = ? AND resource_id = ?").bind(ownerId, officeId, resourceType, resourceId).first();
    if (existing) throw new Error("ai_office_resource_already_linked");
    throw new Error("ai_office_resource_link_failed");
  }
  return { id, office_id: officeId, resource_type: resourceType, resource_id: resourceId };
}
__name(linkAIOfficeResource, "linkAIOfficeResource");
async function listAIOfficeResources(env, ownerId, officeId) {
  const result = await env.DB.prepare(
    "SELECT id, office_id, resource_type, resource_id, added_by, created_at FROM ai_office_resources WHERE owner_id = ? AND office_id = ? ORDER BY created_at DESC LIMIT 100"
  ).bind(ownerId, officeId).all();
  return result.results;
}
__name(listAIOfficeResources, "listAIOfficeResources");
async function listAIOfficeHandoffs(env, ownerId, officeId) {
  const result = officeId ? await env.DB.prepare(
    "SELECT h.*, s.name AS source_office_name, t.name AS target_office_name, task.title AS task_title FROM ai_office_handoffs h JOIN ai_offices s ON s.id = h.source_office_id AND s.owner_id = h.owner_id JOIN ai_offices t ON t.id = h.target_office_id AND t.owner_id = h.owner_id JOIN tasks task ON task.id = h.task_id AND task.owner_id = h.owner_id WHERE h.owner_id = ? AND (h.source_office_id = ? OR h.target_office_id = ?) ORDER BY h.updated_at DESC LIMIT 100"
  ).bind(ownerId, officeId, officeId).all() : await env.DB.prepare(
    "SELECT h.*, s.name AS source_office_name, t.name AS target_office_name, task.title AS task_title FROM ai_office_handoffs h JOIN ai_offices s ON s.id = h.source_office_id AND s.owner_id = h.owner_id JOIN ai_offices t ON t.id = h.target_office_id AND t.owner_id = h.owner_id JOIN tasks task ON task.id = h.task_id AND task.owner_id = h.owner_id WHERE h.owner_id = ? ORDER BY h.updated_at DESC LIMIT 100"
  ).bind(ownerId).all();
  return result.results;
}
__name(listAIOfficeHandoffs, "listAIOfficeHandoffs");
async function createAIOfficeHandoff(env, ownerId, actorId, sourceOfficeId, targetOfficeId, taskId, notes = "") {
  if (sourceOfficeId === targetOfficeId) throw new Error("ai_office_handoff_same_office");
  if (notes.length > 2e3) throw new Error("ai_office_handoff_notes_invalid");
  const [source, target, task] = await Promise.all([
    env.DB.prepare("SELECT id, status FROM ai_offices WHERE id = ? AND owner_id = ?").bind(sourceOfficeId, ownerId).first(),
    env.DB.prepare("SELECT id, status FROM ai_offices WHERE id = ? AND owner_id = ?").bind(targetOfficeId, ownerId).first(),
    env.DB.prepare("SELECT id, status FROM tasks WHERE id = ? AND owner_id = ?").bind(taskId, ownerId).first()
  ]);
  if (!source || !target || !task) throw new Error("ai_office_handoff_target_not_found");
  if (source.status !== "active" || target.status !== "active") throw new Error("ai_office_not_active");
  if (task.status === "completed" || task.status === "cancelled") throw new Error("ai_office_handoff_task_terminal");
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO ai_office_handoffs (id, owner_id, source_office_id, target_office_id, task_id, requested_by, updated_by, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, ownerId, sourceOfficeId, targetOfficeId, taskId, actorId, actorId, notes.trim()).run();
  return await env.DB.prepare(
    "SELECT h.*, s.name AS source_office_name, t.name AS target_office_name, task.title AS task_title FROM ai_office_handoffs h JOIN ai_offices s ON s.id = h.source_office_id JOIN ai_offices t ON t.id = h.target_office_id JOIN tasks task ON task.id = h.task_id WHERE h.id = ? AND h.owner_id = ?"
  ).bind(id, ownerId).first() ?? {};
}
__name(createAIOfficeHandoff, "createAIOfficeHandoff");
async function updateAIOfficeHandoffStatus(env, ownerId, actorId, handoffId, status) {
  if (!["proposed", "accepted", "declined", "cancelled", "completed"].includes(status)) throw new Error("ai_office_handoff_status_invalid");
  const current = await env.DB.prepare("SELECT * FROM ai_office_handoffs WHERE id = ? AND owner_id = ?").bind(handoffId, ownerId).first();
  if (!current) return null;
  if (status !== current.status && !AIOFFICE_HANDOFF_TRANSITIONS[current.status].includes(status)) throw new Error("ai_office_handoff_transition_invalid");
  if (status !== current.status) {
    const changed = await env.DB.prepare("UPDATE ai_office_handoffs SET status = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = ?").bind(status, actorId, handoffId, ownerId, current.status).run();
    if ((changed.meta?.changes ?? 0) !== 1) throw new Error("ai_office_handoff_conflict");
  }
  return await env.DB.prepare(
    "SELECT h.*, s.name AS source_office_name, t.name AS target_office_name, task.title AS task_title FROM ai_office_handoffs h JOIN ai_offices s ON s.id = h.source_office_id JOIN ai_offices t ON t.id = h.target_office_id JOIN tasks task ON task.id = h.task_id WHERE h.id = ? AND h.owner_id = ?"
  ).bind(handoffId, ownerId).first();
}
__name(updateAIOfficeHandoffStatus, "updateAIOfficeHandoffStatus");
async function listAIOfficeEvents(env, ownerId, officeId) {
  const result = await env.DB.prepare(
    "SELECT id, office_id, actor_id, event_type, details_json, created_at FROM ai_office_events WHERE owner_id = ? AND office_id = ? ORDER BY created_at DESC LIMIT 100"
  ).bind(ownerId, officeId).all();
  return result.results.map((row) => {
    let details = {};
    try {
      details = JSON.parse(String(row.details_json ?? "{}"));
    } catch {
      details = {};
    }
    return { ...row, details };
  });
}
__name(listAIOfficeEvents, "listAIOfficeEvents");

// src/operations/messenger-service.ts
async function listConversations(env, ownerId) {
  const result = await env.DB.prepare(
    "SELECT c.id, c.title, c.status, c.context_type, c.context_id, c.created_at, c.updated_at, (SELECT m.body FROM messages m WHERE m.owner_id = c.owner_id AND m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message, (SELECT m.created_at FROM messages m WHERE m.owner_id = c.owner_id AND m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_at, (SELECT COUNT(*) FROM messages m JOIN conversation_participants p ON p.owner_id = m.owner_id AND p.conversation_id = m.conversation_id AND p.participant_type = 'owner' AND p.participant_id = c.owner_id WHERE m.owner_id = c.owner_id AND m.conversation_id = c.id AND m.sender_type = 'agent' AND (p.last_read_at IS NULL OR m.created_at > p.last_read_at)) AS unread_count, (SELECT COUNT(*) FROM conversation_participants p WHERE p.owner_id = c.owner_id AND p.conversation_id = c.id AND p.status = 'active') AS participant_count FROM conversations c WHERE c.owner_id = ? ORDER BY c.updated_at DESC LIMIT 100"
  ).bind(ownerId).all();
  return result.results;
}
__name(listConversations, "listConversations");
async function createConversation(env, ownerId, actorId, input) {
  const title = input.title.trim();
  const contextType = input.contextType ?? null;
  const contextId = input.contextId?.trim() || null;
  const agentIds = [...new Set((input.agentIds ?? []).map((id2) => id2.trim()).filter(Boolean))];
  if (title.length < 1 || title.length > 160) throw new Error("conversation_title_invalid");
  if (contextType === null !== (contextId === null)) throw new Error("conversation_context_invalid");
  if (contextType && !["task", "ai_office", "orchestration_plan"].includes(contextType)) throw new Error("conversation_context_invalid");
  if (agentIds.length > 20 || agentIds.length !== (input.agentIds ?? []).length) throw new Error("conversation_agents_invalid");
  if (contextType && contextId) {
    const table = contextType === "task" ? "tasks" : contextType === "ai_office" ? "ai_offices" : "orchestration_plans";
    const context = await env.DB.prepare("SELECT id FROM " + table + " WHERE id = ? AND owner_id = ?").bind(contextId, ownerId).first();
    if (!context) throw new Error("conversation_context_not_found");
  }
  if (agentIds.length) {
    const placeholders = agentIds.map(() => "?").join(",");
    const agents = await env.DB.prepare("SELECT id FROM agent_profiles WHERE owner_id = ? AND id IN (" + placeholders + ")").bind(ownerId, ...agentIds).all();
    if (agents.results.length !== agentIds.length) throw new Error("conversation_agent_not_found");
  }
  const id = crypto.randomUUID();
  const statements = [
    env.DB.prepare(
      "INSERT INTO conversations (id, owner_id, title, context_type, context_id, created_by) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(id, ownerId, title, contextType, contextId, actorId),
    env.DB.prepare(
      "INSERT INTO conversation_participants (id, owner_id, conversation_id, participant_type, participant_id, participant_role) VALUES (?, ?, ?, 'owner', ?, 'owner')"
    ).bind(crypto.randomUUID(), ownerId, id, ownerId),
    ...agentIds.map((agentId) => env.DB.prepare(
      "INSERT INTO conversation_participants (id, owner_id, conversation_id, participant_type, participant_id) VALUES (?, ?, ?, 'agent', ?)"
    ).bind(crypto.randomUUID(), ownerId, id, agentId)),
    env.DB.prepare(
      "INSERT INTO conversation_events (id, owner_id, conversation_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, 'messenger.conversation.created', ?)"
    ).bind(crypto.randomUUID(), ownerId, id, actorId, JSON.stringify({ context_type: contextType, context_id: contextId, agent_count: agentIds.length }))
  ];
  await env.DB.batch(statements);
  const conversation = await env.DB.prepare("SELECT * FROM conversations WHERE id = ? AND owner_id = ?").bind(id, ownerId).first();
  if (!conversation) throw new Error("conversation_create_failed");
  return conversation;
}
__name(createConversation, "createConversation");
async function listConversationMessages(env, ownerId, conversationId, limit = 100) {
  const safeLimit = Math.max(1, Math.min(100, Number.isFinite(limit) ? Math.trunc(limit) : 100));
  const result = await env.DB.prepare(
    "SELECT recent.id, recent.conversation_id, recent.sender_type, recent.sender_id, recent.body, recent.reply_to_id, recent.created_at, recent.sender_name FROM (SELECT m.id, m.conversation_id, m.sender_type, m.sender_id, m.body, m.reply_to_id, m.created_at, a.display_name AS sender_name FROM messages m LEFT JOIN agent_profiles a ON a.id = m.sender_id AND a.owner_id = m.owner_id AND m.sender_type = 'agent' WHERE m.owner_id = ? AND m.conversation_id = ? ORDER BY m.created_at DESC, m.id DESC LIMIT ?) recent ORDER BY recent.created_at ASC, recent.id ASC"
  ).bind(ownerId, conversationId, safeLimit).all();
  return result.results.map((message) => ({
    ...message,
    sender_name: message.sender_type === "owner" ? "You" : message.sender_name || "Agent"
  }));
}
__name(listConversationMessages, "listConversationMessages");
async function sendConversationMessage(env, ownerId, actorId, conversationId, bodyInput, replyToId) {
  const body = bodyInput.trim();
  if (body.length < 1 || body.length > 8e3) throw new Error("message_body_invalid");
  const conversation = await env.DB.prepare("SELECT id, status FROM conversations WHERE id = ? AND owner_id = ?").bind(conversationId, ownerId).first();
  if (!conversation) throw new Error("conversation_not_found");
  if (conversation.status !== "active") throw new Error("conversation_archived");
  const participant = await env.DB.prepare(
    "SELECT id FROM conversation_participants WHERE owner_id = ? AND conversation_id = ? AND participant_type = 'owner' AND participant_id = ? AND status = 'active'"
  ).bind(ownerId, conversationId, actorId).first();
  if (!participant) throw new Error("conversation_participant_required");
  const replyTo = replyToId?.trim() || null;
  if (replyTo) {
    const parent = await env.DB.prepare("SELECT id FROM messages WHERE id = ? AND owner_id = ? AND conversation_id = ?").bind(replyTo, ownerId, conversationId).first();
    if (!parent) throw new Error("message_reply_target_not_found");
  }
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO messages (id, owner_id, conversation_id, sender_type, sender_id, body, reply_to_id) VALUES (?, ?, ?, 'owner', ?, ?, ?)"
  ).bind(id, ownerId, conversationId, actorId, body, replyTo).run();
  const message = await env.DB.prepare("SELECT id, conversation_id, sender_type, sender_id, body, reply_to_id, created_at FROM messages WHERE id = ? AND owner_id = ?").bind(id, ownerId).first();
  if (!message) throw new Error("message_send_failed");
  return { ...message, sender_name: "You" };
}
__name(sendConversationMessage, "sendConversationMessage");
async function markConversationRead(env, ownerId, actorId, conversationId) {
  const result = await env.DB.prepare(
    "UPDATE conversation_participants SET last_read_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE owner_id = ? AND conversation_id = ? AND participant_type = 'owner' AND participant_id = ? AND status = 'active' AND EXISTS (SELECT 1 FROM conversations c WHERE c.id = conversation_id AND c.owner_id = ?)"
  ).bind(ownerId, conversationId, actorId, ownerId).run();
  return (result.meta?.changes ?? 0) === 1;
}
__name(markConversationRead, "markConversationRead");
async function updateConversationStatus(env, ownerId, actorId, conversationId, status) {
  if (!["active", "archived"].includes(status)) throw new Error("conversation_status_invalid");
  const current = await env.DB.prepare("SELECT status FROM conversations WHERE id = ? AND owner_id = ?").bind(conversationId, ownerId).first();
  if (!current) return null;
  if (status !== current.status) {
    const results = await env.DB.batch([
      env.DB.prepare("UPDATE conversations SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = ?").bind(status, conversationId, ownerId, current.status),
      env.DB.prepare(
        "INSERT INTO conversation_events (id, owner_id, conversation_id, actor_id, event_type, details_json) SELECT ?, owner_id, id, ?, 'messenger.conversation.status.changed', ? FROM conversations WHERE id = ? AND owner_id = ? AND status = ? AND changes() > 0"
      ).bind(crypto.randomUUID(), actorId, JSON.stringify({ from: current.status, to: status }), conversationId, ownerId, status)
    ]);
    if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("conversation_status_conflict");
  }
  return await env.DB.prepare("SELECT * FROM conversations WHERE id = ? AND owner_id = ?").bind(conversationId, ownerId).first();
}
__name(updateConversationStatus, "updateConversationStatus");
async function listConversationEvents(env, ownerId, conversationId) {
  const result = await env.DB.prepare(
    "SELECT id, actor_id, event_type, details_json, created_at FROM conversation_events WHERE owner_id = ? AND conversation_id = ? ORDER BY created_at DESC LIMIT 100"
  ).bind(ownerId, conversationId).all();
  return result.results.map((event) => {
    let details = {};
    try {
      details = JSON.parse(String(event.details_json ?? "{}"));
    } catch {
      details = {};
    }
    return { ...event, details };
  });
}
__name(listConversationEvents, "listConversationEvents");

// src/operations/automation-service.ts
var AUTOMATION_WORKFLOW_TRANSITIONS = {
  draft: ["ready", "paused", "archived"],
  ready: ["paused", "archived"],
  paused: ["ready", "archived"],
  archived: []
};
var canTransitionAutomationWorkflow = /* @__PURE__ */ __name((from, to) => from === to || AUTOMATION_WORKFLOW_TRANSITIONS[from].includes(to), "canTransitionAutomationWorkflow");
var ACTION_RISKS = {
  "task.create": "internal_write",
  "task.update": "internal_write",
  "agent.assign": "internal_write",
  "approval.request": "internal_write",
  "orchestrator.plan": "internal_write",
  "knowledge.read": "read",
  "provider.read": "read",
  "provider.write": "provider_write",
  "mcp.call": "external_execution",
  "ai.invoke_paid": "paid_ai"
};
function analyzeAutomationDependencies(steps) {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 25) throw new Error("automation_steps_invalid");
  const incoming = steps.map((step, index) => {
    const deps = step.depends_on ?? [];
    if (!Array.isArray(deps) || deps.length > 24 || deps.some((dep) => !Number.isInteger(dep) || dep < 1 || dep > steps.length || dep === index + 1) || new Set(deps).size !== deps.length) {
      throw new Error("automation_dependencies_invalid");
    }
    return [...deps].sort((a, b) => a - b);
  });
  const remainingDependencies = incoming.map((deps) => new Set(deps));
  const dependents = Array.from({ length: steps.length }, () => []);
  for (let number = 1; number <= steps.length; number += 1) {
    for (const dependency of incoming[number - 1]) dependents[dependency - 1].push(number);
  }
  const ready = incoming.map((deps, index) => deps.length === 0 ? index + 1 : 0).filter((number) => number > 0);
  const order = [];
  while (ready.length) {
    const next = ready.shift();
    order.push(next);
    for (const dependent of dependents[next - 1]) {
      const pending = remainingDependencies[dependent - 1];
      pending.delete(next);
      if (pending.size === 0) ready.push(dependent);
    }
  }
  if (order.length !== steps.length) throw new Error("automation_dependency_cycle");
  const byNumber = new Map(order.map((number) => [number, steps[number - 1]]));
  const blocked = /* @__PURE__ */ new Set();
  const analysisSteps = order.map((number) => {
    const deps = incoming[number - 1];
    const blockedDependency = deps.find((dep) => blocked.has(dep) || (byNumber.get(dep)?.risk_level ?? "read") !== "read");
    const ownRiskRequiresApproval = (byNumber.get(number)?.risk_level ?? "read") !== "read";
    const status = blockedDependency || ownRiskRequiresApproval ? "blocked" : "ready";
    if (status === "blocked") blocked.add(number);
    const reason = blockedDependency ? "Depends on a step requiring approval or blocked by a prerequisite." : ownRiskRequiresApproval ? "This step requires approval and remains blocked in dry-run analysis." : null;
    return { step_number: number, depends_on: deps, status, reason };
  });
  return { step_count: steps.length, execution_order: order, steps: analysisSteps, valid: true };
}
__name(analyzeAutomationDependencies, "analyzeAutomationDependencies");
var normalizeSteps = /* @__PURE__ */ __name((input) => {
  if (!Array.isArray(input) || input.length < 1 || input.length > 25) throw new Error("automation_steps_invalid");
  const normalized = input.map((step) => {
    if (!step || typeof step.action_type !== "string" || !Object.hasOwn(ACTION_RISKS, step.action_type)) {
      throw new Error("automation_action_invalid");
    }
    const payload = step.payload && typeof step.payload === "object" && !Array.isArray(step.payload) ? step.payload : {};
    const condition = step.condition && typeof step.condition === "object" && !Array.isArray(step.condition) ? step.condition : {};
    if (JSON.stringify(payload).length > 4e3 || JSON.stringify(condition).length > 1e3) throw new Error("automation_step_payload_invalid");
    const timeout = step.timeout_ms ?? 3e4;
    const retries = step.retry_limit ?? 0;
    if (!Number.isInteger(timeout) || timeout < 100 || timeout > 12e4) throw new Error("automation_timeout_invalid");
    if (!Number.isInteger(retries) || retries < 0 || retries > 3) throw new Error("automation_retry_invalid");
    return {
      action_type: step.action_type,
      risk_level: ACTION_RISKS[step.action_type],
      payload,
      condition,
      timeout_ms: timeout,
      retry_limit: retries,
      depends_on: step.depends_on === void 0 ? [] : Array.isArray(step.depends_on) ? step.depends_on : (() => {
        throw new Error("automation_dependencies_invalid");
      })()
    };
  });
  analyzeAutomationDependencies(normalized);
  return normalized;
}, "normalizeSteps");
var validateAutomationReferences = /* @__PURE__ */ __name(async (env, ownerId, steps) => {
  for (const step of steps) {
    const payload = step.payload;
    if (step.action_type === "task.create") {
      const title = payload.title;
      if (typeof title !== "string" || title.trim().length < 1 || title.trim().length > 120) {
        throw new Error("automation_task_title_invalid");
      }
    }
    if (step.action_type === "task.update") {
      const taskId = payload.task_id;
      if (typeof taskId !== "string" || !taskId.trim()) throw new Error("automation_task_reference_invalid");
      const task = await env.DB.prepare("SELECT id FROM tasks WHERE id = ? AND owner_id = ?").bind(taskId, ownerId).first();
      if (!task) throw new Error("automation_task_not_found");
    }
    if (step.action_type === "agent.assign") {
      const taskId = payload.task_id;
      const agentId = payload.agent_id;
      if (typeof taskId !== "string" || !taskId.trim() || typeof agentId !== "string" || !agentId.trim()) {
        throw new Error("automation_assignment_reference_invalid");
      }
      const [task, agent] = await Promise.all([
        env.DB.prepare("SELECT id FROM tasks WHERE id = ? AND owner_id = ?").bind(taskId, ownerId).first(),
        env.DB.prepare("SELECT id FROM agent_profiles WHERE id = ? AND owner_id = ? AND status = 'available'").bind(agentId, ownerId).first()
      ]);
      if (!task) throw new Error("automation_task_not_found");
      if (!agent) throw new Error("automation_agent_not_available");
    }
    if (step.action_type === "orchestrator.plan") {
      const planId = payload.plan_id;
      if (typeof planId !== "string" || !planId.trim()) throw new Error("automation_plan_reference_invalid");
      const plan = await env.DB.prepare("SELECT id FROM orchestration_plans WHERE id = ? AND owner_id = ? AND status IN ('draft','ready')").bind(planId, ownerId).first();
      if (!plan) throw new Error("automation_plan_not_found");
    }
    if (step.action_type === "approval.request" && payload.task_id !== void 0) {
      if (typeof payload.task_id !== "string" || !payload.task_id.trim()) throw new Error("automation_task_reference_invalid");
      const task = await env.DB.prepare("SELECT id FROM tasks WHERE id = ? AND owner_id = ?").bind(payload.task_id, ownerId).first();
      if (!task) throw new Error("automation_task_not_found");
    }
  }
}, "validateAutomationReferences");
async function createAutomationWorkflow(env, ownerId, actorId, input) {
  const name = input.name.trim();
  const description = (input.description ?? "").trim();
  if (name.length < 1 || name.length > 120) throw new Error("automation_name_invalid");
  if (description.length > 2e3) throw new Error("automation_description_invalid");
  const steps = normalizeSteps(input.steps);
  await validateAutomationReferences(env, ownerId, steps);
  const definition = { schema_version: 2, steps };
  const definitionJson = JSON.stringify(definition);
  const definitionHash = await hashDefinition(definitionJson);
  const workflowId = crypto.randomUUID();
  const versionId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO automation_workflows (id, owner_id, name, description, status, current_version, created_by) VALUES (?, ?, ?, ?, 'draft', 1, ?)"
    ).bind(workflowId, ownerId, name, description, actorId),
    env.DB.prepare(
      "INSERT INTO automation_versions (id, owner_id, workflow_id, version_number, definition_json, definition_hash, created_by) VALUES (?, ?, ?, 1, ?, ?, ?)"
    ).bind(versionId, ownerId, workflowId, definitionJson, definitionHash, actorId),
    env.DB.prepare(
      "INSERT INTO automation_triggers (id, owner_id, workflow_id, trigger_type, config_json, enabled, created_by) VALUES (?, ?, ?, 'manual', '{}', 0, ?)"
    ).bind(crypto.randomUUID(), ownerId, workflowId, actorId),
    env.DB.prepare(
      "INSERT INTO automation_events (id, owner_id, workflow_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1"
    ).bind(
      crypto.randomUUID(),
      ownerId,
      workflowId,
      actorId,
      "automation.workflow.created",
      JSON.stringify({ version: 1, step_count: steps.length })
    )
  ]);
  const workflow = await env.DB.prepare("SELECT * FROM automation_workflows WHERE id = ? AND owner_id = ?").bind(workflowId, ownerId).first();
  if (!workflow) throw new Error("automation_create_failed");
  return workflow;
}
__name(createAutomationWorkflow, "createAutomationWorkflow");
async function hashDefinition(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
__name(hashDefinition, "hashDefinition");
async function createAutomationVersion(env, ownerId, actorId, workflowId, stepInputs) {
  const workflow = await env.DB.prepare(
    "SELECT current_version, status FROM automation_workflows WHERE id = ? AND owner_id = ?"
  ).bind(workflowId, ownerId).first();
  if (!workflow) throw new Error("automation_workflow_not_found");
  if (!["draft", "paused"].includes(workflow.status)) throw new Error("automation_version_requires_paused_workflow");
  const steps = normalizeSteps(stepInputs);
  await validateAutomationReferences(env, ownerId, steps);
  const definitionJson = JSON.stringify({ schema_version: 2, steps });
  const definitionHash = await hashDefinition(definitionJson);
  const nextVersion = workflow.current_version + 1;
  const versionId = crypto.randomUUID();
  const results = await env.DB.batch([
    env.DB.prepare(
      "UPDATE automation_workflows SET current_version = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND current_version = ? AND status IN ('draft','paused')"
    ).bind(nextVersion, workflowId, ownerId, workflow.current_version),
    env.DB.prepare(
      "INSERT INTO automation_versions (id, owner_id, workflow_id, version_number, definition_json, definition_hash, created_by) SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1"
    ).bind(versionId, ownerId, workflowId, nextVersion, definitionJson, definitionHash, actorId),
    env.DB.prepare(
      "INSERT INTO automation_events (id, owner_id, workflow_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, 'automation.workflow.version.created', ? WHERE changes() = 1"
    ).bind(crypto.randomUUID(), ownerId, workflowId, actorId, JSON.stringify({ version: nextVersion, step_count: steps.length }))
  ]);
  if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("automation_version_conflict");
  return await env.DB.prepare(
    "SELECT * FROM automation_versions WHERE id = ? AND owner_id = ? AND workflow_id = ?"
  ).bind(versionId, ownerId, workflowId).first() ?? {};
}
__name(createAutomationVersion, "createAutomationVersion");
async function listAutomationWorkflows(env, ownerId) {
  const result = await env.DB.prepare(
    "SELECT w.*, v.definition_json, v.definition_hash, (SELECT COUNT(*) FROM automation_runs r WHERE r.owner_id = w.owner_id AND r.workflow_id = w.id) AS run_count, (SELECT COUNT(*) FROM automation_triggers t WHERE t.owner_id = w.owner_id AND t.workflow_id = w.id AND t.enabled = 1) AS enabled_trigger_count FROM automation_workflows w JOIN automation_versions v ON v.owner_id = w.owner_id AND v.workflow_id = w.id AND v.version_number = w.current_version WHERE w.owner_id = ? ORDER BY w.updated_at DESC LIMIT 100"
  ).bind(ownerId).all();
  return result.results;
}
__name(listAutomationWorkflows, "listAutomationWorkflows");
async function updateAutomationWorkflowStatus(env, ownerId, actorId, workflowId, status) {
  if (!["draft", "ready", "paused", "archived"].includes(status)) throw new Error("automation_status_invalid");
  const current = await env.DB.prepare("SELECT status FROM automation_workflows WHERE id = ? AND owner_id = ?").bind(workflowId, ownerId).first();
  if (!current) return null;
  if (status !== current.status && !canTransitionAutomationWorkflow(current.status, status)) throw new Error("automation_status_transition_invalid");
  if (status !== current.status) {
    const results = await env.DB.batch([
      env.DB.prepare("UPDATE automation_workflows SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = ?").bind(status, workflowId, ownerId, current.status),
      env.DB.prepare(
        "INSERT INTO automation_events (id, owner_id, workflow_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1"
      ).bind(
        crypto.randomUUID(),
        ownerId,
        workflowId,
        actorId,
        "automation.workflow.status.changed",
        JSON.stringify({ from: current.status, to: status })
      )
    ]);
    if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("automation_status_conflict");
  }
  return await env.DB.prepare("SELECT * FROM automation_workflows WHERE id = ? AND owner_id = ?").bind(workflowId, ownerId).first();
}
__name(updateAutomationWorkflowStatus, "updateAutomationWorkflowStatus");
var normalizeAutomationScheduleConfig = /* @__PURE__ */ __name((value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("automation_schedule_config_invalid");
  const config = value;
  const allowed = ["frequency", "time_utc", "day_of_week", "day_of_month"];
  if (Object.keys(config).some((key) => !allowed.includes(key))) throw new Error("automation_schedule_config_invalid");
  if (!["daily", "weekly", "monthly"].includes(String(config.frequency))) throw new Error("automation_schedule_config_invalid");
  if (typeof config.time_utc !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(config.time_utc)) {
    throw new Error("automation_schedule_config_invalid");
  }
  const normalized = {
    frequency: config.frequency,
    time_utc: config.time_utc
  };
  if (normalized.frequency === "weekly") {
    if (!Number.isInteger(config.day_of_week) || Number(config.day_of_week) < 0 || Number(config.day_of_week) > 6 || config.day_of_month !== void 0) throw new Error("automation_schedule_config_invalid");
    normalized.day_of_week = Number(config.day_of_week);
  } else if (normalized.frequency === "monthly") {
    if (!Number.isInteger(config.day_of_month) || Number(config.day_of_month) < 1 || Number(config.day_of_month) > 28 || config.day_of_week !== void 0) throw new Error("automation_schedule_config_invalid");
    normalized.day_of_month = Number(config.day_of_month);
  } else if (config.day_of_week !== void 0 || config.day_of_month !== void 0) {
    throw new Error("automation_schedule_config_invalid");
  }
  return normalized;
}, "normalizeAutomationScheduleConfig");
var automationScheduleKey = /* @__PURE__ */ __name((config) => [
  config.frequency,
  config.time_utc,
  config.frequency === "weekly" ? config.day_of_week : "",
  config.frequency === "monthly" ? config.day_of_month : ""
].join("|"), "automationScheduleKey");
var findAutomationScheduleConflicts = /* @__PURE__ */ __name((triggers, workflowId) => {
  const normalized = triggers.flatMap((trigger) => {
    try {
      const config = normalizeAutomationScheduleConfig(JSON.parse(trigger.config_json));
      return [{ trigger, config, key: automationScheduleKey(config) }];
    } catch {
      return [];
    }
  }).sort((a, b) => a.trigger.id.localeCompare(b.trigger.id));
  const groups = /* @__PURE__ */ new Map();
  for (const item of normalized) {
    const group = groups.get(item.key) ?? [];
    group.push(item);
    groups.set(item.key, group);
  }
  const conflicts = [];
  let conflict_count = 0;
  for (const [key, group] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (workflowId) {
      const targetCount = group.filter((item) => item.trigger.workflow_id === workflowId).length;
      conflict_count += targetCount * (group.length - targetCount) + targetCount * (targetCount - 1) / 2;
    } else {
      conflict_count += group.length * (group.length - 1) / 2;
    }
    for (let i = 0; i < group.length && conflicts.length < 100; i += 1) {
      for (let j = i + 1; j < group.length && conflicts.length < 100; j += 1) {
        const a = group[i];
        const b = group[j];
        if (workflowId && a.trigger.workflow_id !== workflowId && b.trigger.workflow_id !== workflowId) continue;
        conflicts.push({
          schedule_key: key,
          frequency: a.config.frequency,
          time_utc: a.config.time_utc,
          trigger_a: { id: a.trigger.id, workflow_id: a.trigger.workflow_id, workflow_name: a.trigger.workflow_name },
          trigger_b: { id: b.trigger.id, workflow_id: b.trigger.workflow_id, workflow_name: b.trigger.workflow_name }
        });
      }
    }
  }
  return {
    conflicts,
    invalid_schedule_count: triggers.length - normalized.length,
    conflict_count,
    conflicts_truncated: conflict_count > conflicts.length
  };
}, "findAutomationScheduleConflicts");
async function getAutomationScheduleConflicts(env, ownerId, workflowId) {
  const workflow = await env.DB.prepare("SELECT id FROM automation_workflows WHERE id = ? AND owner_id = ?").bind(workflowId, ownerId).first();
  if (!workflow) throw new Error("automation_workflow_not_found");
  const result = await env.DB.prepare(
    "SELECT t.id, t.workflow_id, w.name AS workflow_name, t.config_json FROM automation_triggers t JOIN automation_workflows w ON w.id = t.workflow_id AND w.owner_id = t.owner_id WHERE t.owner_id = ? AND t.trigger_type = 'schedule' ORDER BY CASE WHEN t.workflow_id = ? THEN 0 ELSE 1 END, t.id LIMIT 1001"
  ).bind(ownerId, workflowId).all();
  const rows = result.results ?? [];
  const analysisTruncated = rows.length > 1e3;
  const analysis = findAutomationScheduleConflicts(rows.slice(0, 1e3), workflowId);
  return {
    conflicts: analysis.conflicts,
    conflict_count: analysis.conflict_count,
    conflicts_truncated: analysis.conflicts_truncated,
    analysis_truncated: analysisTruncated,
    scanned_schedule_count: Math.min(rows.length, 1e3),
    invalid_schedule_count: analysis.invalid_schedule_count
  };
}
__name(getAutomationScheduleConflicts, "getAutomationScheduleConflicts");
async function getAutomationDependencyAnalysis(env, ownerId, workflowId) {
  const workflow = await env.DB.prepare(
    "SELECT v.definition_json FROM automation_workflows w JOIN automation_versions v ON v.owner_id = w.owner_id AND v.workflow_id = w.id AND v.version_number = w.current_version WHERE w.id = ? AND w.owner_id = ?"
  ).bind(workflowId, ownerId).first();
  if (!workflow) throw new Error("automation_workflow_not_found");
  let parsed;
  try {
    parsed = JSON.parse(workflow.definition_json);
  } catch {
    throw new Error("automation_definition_invalid");
  }
  const steps = normalizeSteps(parsed.steps ?? []);
  return analyzeAutomationDependencies(steps);
}
__name(getAutomationDependencyAnalysis, "getAutomationDependencyAnalysis");
async function createAutomationTrigger(env, ownerId, actorId, workflowId, triggerType, config) {
  if (!["manual", "schedule", "event"].includes(triggerType)) throw new Error("automation_trigger_invalid");
  if (JSON.stringify(config).length > 2e3) throw new Error("automation_trigger_config_invalid");
  if (triggerType === "schedule") normalizeAutomationScheduleConfig(config);
  const workflow = await env.DB.prepare("SELECT id FROM automation_workflows WHERE id = ? AND owner_id = ?").bind(workflowId, ownerId).first();
  if (!workflow) throw new Error("automation_workflow_not_found");
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO automation_triggers (id, owner_id, workflow_id, trigger_type, config_json, enabled, created_by) VALUES (?, ?, ?, ?, ?, 0, ?)"
    ).bind(id, ownerId, workflowId, triggerType, JSON.stringify(config), actorId),
    env.DB.prepare(
      "INSERT INTO automation_events (id, owner_id, workflow_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1"
    ).bind(
      crypto.randomUUID(),
      ownerId,
      workflowId,
      actorId,
      "automation.trigger.created",
      JSON.stringify({ trigger_id: id, trigger_type: triggerType, enabled: false })
    )
  ]);
  return await env.DB.prepare("SELECT * FROM automation_triggers WHERE id = ? AND owner_id = ?").bind(id, ownerId).first() ?? {};
}
__name(createAutomationTrigger, "createAutomationTrigger");
async function planAutomationRun(env, ownerId, actorId, workflowId, idempotencyKey) {
  const key = idempotencyKey.trim();
  if (key.length < 1 || key.length > 128) throw new Error("automation_idempotency_invalid");
  const existing = await env.DB.prepare(
    "SELECT * FROM automation_runs WHERE owner_id = ? AND idempotency_key = ?"
  ).bind(ownerId, key).first();
  if (existing) {
    if (existing.workflow_id !== workflowId) throw new Error("automation_idempotency_conflict");
    return existing;
  }
  const workflow = await env.DB.prepare(
    "SELECT w.id, w.status, w.current_version, v.id AS version_id, v.definition_json FROM automation_workflows w JOIN automation_versions v ON v.owner_id = w.owner_id AND v.workflow_id = w.id AND v.version_number = w.current_version WHERE w.id = ? AND w.owner_id = ?"
  ).bind(workflowId, ownerId).first();
  if (!workflow) throw new Error("automation_workflow_not_found");
  if (workflow.status !== "ready") throw new Error("automation_workflow_not_ready");
  let parsed;
  try {
    parsed = JSON.parse(workflow.definition_json);
  } catch {
    throw new Error("automation_definition_invalid");
  }
  const steps = normalizeSteps(parsed.steps ?? []);
  await validateAutomationReferences(env, ownerId, steps);
  const requiresApproval = steps.some((step) => step.risk_level !== "read");
  const runId = crypto.randomUUID();
  const statements = [
    env.DB.prepare(
      "INSERT INTO automation_runs (id, owner_id, workflow_id, version_id, version_number, status, execution_mode, idempotency_key, step_count, requires_approval, created_by) VALUES (?, ?, ?, ?, ?, 'planned', 'dry_run', ?, ?, ?, ?)"
    ).bind(runId, ownerId, workflowId, workflow.version_id, workflow.current_version, key, steps.length, requiresApproval ? 1 : 0, actorId),
    ...steps.map((step, index) => env.DB.prepare(
      "INSERT INTO automation_run_steps (id, owner_id, run_id, step_number, action_type, risk_level, timeout_ms, retry_limit, condition_json, payload_json, dependency_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      crypto.randomUUID(),
      ownerId,
      runId,
      index + 1,
      step.action_type,
      step.risk_level,
      step.timeout_ms,
      step.retry_limit,
      JSON.stringify(step.condition),
      JSON.stringify(step.payload),
      JSON.stringify(step.depends_on),
      step.risk_level === "read" ? "planned" : "blocked"
    )),
    env.DB.prepare(
      "INSERT INTO automation_events (id, owner_id, workflow_id, run_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, ?, 'automation.run.planned', ?)"
    ).bind(crypto.randomUUID(), ownerId, workflowId, runId, actorId, JSON.stringify({ step_count: steps.length, requires_approval: requiresApproval, execution_mode: "dry_run" }))
  ];
  try {
    await env.DB.batch(statements);
  } catch {
    const raced = await env.DB.prepare("SELECT * FROM automation_runs WHERE owner_id = ? AND idempotency_key = ?").bind(ownerId, key).first();
    if (raced && raced.workflow_id === workflowId) return raced;
    if (raced) throw new Error("automation_idempotency_conflict");
    throw new Error("automation_run_plan_failed");
  }
  return await env.DB.prepare("SELECT * FROM automation_runs WHERE id = ? AND owner_id = ?").bind(runId, ownerId).first() ?? {};
}
__name(planAutomationRun, "planAutomationRun");
async function listAutomationVersions(env, ownerId, workflowId) {
  const result = await env.DB.prepare(
    "SELECT id, workflow_id, version_number, definition_json, definition_hash, created_by, created_at FROM automation_versions WHERE owner_id = ? AND workflow_id = ? ORDER BY version_number DESC LIMIT 50"
  ).bind(ownerId, workflowId).all();
  return result.results;
}
__name(listAutomationVersions, "listAutomationVersions");
async function listAutomationEvents(env, ownerId, workflowId) {
  const result = await env.DB.prepare(
    "SELECT id, workflow_id, run_id, actor_id, event_type, details_json, created_at FROM automation_events WHERE owner_id = ? AND workflow_id = ? ORDER BY created_at DESC, id DESC LIMIT 100"
  ).bind(ownerId, workflowId).all();
  return result.results.map((row) => {
    let details = {};
    try {
      details = JSON.parse(String(row.details_json ?? "{}"));
    } catch {
      details = {};
    }
    return { ...row, details };
  });
}
__name(listAutomationEvents, "listAutomationEvents");
async function getAutomationPerformanceAnalytics(env, ownerId, requestedWindowDays = 30) {
  const windowDays = Number.isInteger(requestedWindowDays) ? Math.min(90, Math.max(7, requestedWindowDays)) : 30;
  const since = "-" + windowDays + " days";
  const [workflowRows, runTotals, stepRows, dailyRows] = await Promise.all([
    env.DB.prepare(
      "SELECT status, COUNT(*) AS count FROM automation_workflows WHERE owner_id = ? GROUP BY status"
    ).bind(ownerId).all(),
    env.DB.prepare(
      "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'planned' THEN 1 ELSE 0 END) AS planned, SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled, SUM(CASE WHEN requires_approval = 1 THEN 1 ELSE 0 END) AS approval_required FROM automation_runs WHERE owner_id = ? AND created_at >= datetime('now', ?)"
    ).bind(ownerId, since).first(),
    env.DB.prepare(
      "SELECT s.risk_level, s.status, COUNT(*) AS count FROM automation_run_steps s JOIN automation_runs r ON r.id = s.run_id AND r.owner_id = s.owner_id WHERE s.owner_id = ? AND r.created_at >= datetime('now', ?) GROUP BY s.risk_level, s.status ORDER BY s.risk_level, s.status"
    ).bind(ownerId, since).all(),
    env.DB.prepare(
      "SELECT date(created_at) AS day, COUNT(*) AS total, SUM(CASE WHEN status = 'planned' THEN 1 ELSE 0 END) AS planned, SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled FROM automation_runs WHERE owner_id = ? AND created_at >= datetime('now', ?) GROUP BY date(created_at) ORDER BY day DESC LIMIT 90"
    ).bind(ownerId, since).all()
  ]);
  const workflowCounts = { draft: 0, ready: 0, paused: 0, archived: 0 };
  for (const row of workflowRows.results) {
    if (Object.hasOwn(workflowCounts, row.status)) workflowCounts[row.status] = Number(row.count) || 0;
  }
  const byRisk = /* @__PURE__ */ new Map();
  let stepTotal = 0, plannedSteps = 0, blockedSteps = 0, cancelledSteps = 0;
  for (const row of stepRows.results) {
    const count2 = Number(row.count) || 0;
    stepTotal += count2;
    if (row.status === "planned") plannedSteps += count2;
    if (row.status === "blocked") blockedSteps += count2;
    if (row.status === "cancelled") cancelledSteps += count2;
    const risk = byRisk.get(row.risk_level) ?? { risk_level: row.risk_level, count: 0, blocked: 0 };
    risk.count += count2;
    if (row.status === "blocked") risk.blocked += count2;
    byRisk.set(row.risk_level, risk);
  }
  const runs = {
    total: Number(runTotals?.total) || 0,
    planned: Number(runTotals?.planned) || 0,
    cancelled: Number(runTotals?.cancelled) || 0,
    approval_required: Number(runTotals?.approval_required) || 0
  };
  return {
    window_days: windowDays,
    workflows: {
      total: Object.values(workflowCounts).reduce((sum, count2) => sum + count2, 0),
      ...workflowCounts
    },
    runs,
    steps: {
      total: stepTotal,
      planned: plannedSteps,
      blocked: blockedSteps,
      cancelled: cancelledSteps,
      by_risk: [...byRisk.values()].sort((a, b) => a.risk_level.localeCompare(b.risk_level))
    },
    daily: dailyRows.results.map((row) => ({
      day: String(row.day ?? ""),
      total: Number(row.total) || 0,
      planned: Number(row.planned) || 0,
      cancelled: Number(row.cancelled) || 0
    })).reverse(),
    generated_at: (/* @__PURE__ */ new Date()).toISOString()
  };
}
__name(getAutomationPerformanceAnalytics, "getAutomationPerformanceAnalytics");
async function listAutomationRuns(env, ownerId, workflowId) {
  const result = await env.DB.prepare(
    "SELECT * FROM automation_runs WHERE owner_id = ? AND workflow_id = ? ORDER BY created_at DESC LIMIT 50"
  ).bind(ownerId, workflowId).all();
  return result.results;
}
__name(listAutomationRuns, "listAutomationRuns");
async function listAutomationRunSteps(env, ownerId, runId) {
  const result = await env.DB.prepare(
    "SELECT * FROM automation_run_steps WHERE owner_id = ? AND run_id = ? ORDER BY step_number"
  ).bind(ownerId, runId).all();
  return result.results;
}
__name(listAutomationRunSteps, "listAutomationRunSteps");
async function cancelAutomationRun(env, ownerId, actorId, runId) {
  const current = await env.DB.prepare("SELECT * FROM automation_runs WHERE id = ? AND owner_id = ?").bind(runId, ownerId).first();
  if (!current) return null;
  if (current.status === "cancelled") return current;
  const results = await env.DB.batch([
    env.DB.prepare("UPDATE automation_runs SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = 'planned'").bind(runId, ownerId),
    env.DB.prepare(
      "INSERT INTO automation_events (id, owner_id, workflow_id, run_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1"
    ).bind(crypto.randomUUID(), ownerId, current.workflow_id, runId, actorId, "automation.run.cancelled", "{}")
  ]);
  if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("automation_run_status_conflict");
  return await env.DB.prepare("SELECT * FROM automation_runs WHERE id = ? AND owner_id = ?").bind(runId, ownerId).first();
}
__name(cancelAutomationRun, "cancelAutomationRun");

// src/ai/providers/routing-preview.ts
var asFlag = /* @__PURE__ */ __name((value) => value === true || value === 1 || value === "1", "asFlag");
var parseCapabilities = /* @__PURE__ */ __name((value) => {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}, "parseCapabilities");
function buildAIRoutingPreview(profile, orderedModelIds, models) {
  const byId = new Map(models.map((model) => [model.id, model]));
  const primary = byId.get(orderedModelIds[0] ?? "");
  const candidates = orderedModelIds.map((id, index) => {
    const model = byId.get(id);
    const role = index === 0 ? "primary" : "fallback";
    if (!model) {
      return {
        id,
        role,
        configuration_ready: false,
        readiness_issues: ["model_profile_unavailable"],
        capabilities: []
      };
    }
    const providerKey = String(model.provider_key ?? "");
    const providerStatus = String(model.provider_status ?? "unknown");
    const modelStatus = String(model.status ?? "unknown");
    const issues = [];
    if (modelStatus !== "available") issues.push("model_not_available");
    if (providerStatus !== "connected") issues.push("provider_not_connected");
    if (providerKey === "cloudflare_workers_ai" && !asFlag(model.binding_configured)) {
      issues.push("provider_binding_unavailable");
    } else if (providerKey !== "cloudflare_workers_ai" && !asFlag(model.credential_configured)) {
      issues.push("provider_credential_missing");
    }
    return {
      id: model.id,
      role,
      model_key: model.model_key,
      display_name: model.display_name,
      provider_key: providerKey,
      provider_name: model.provider_name,
      status: modelStatus,
      model_status: modelStatus,
      provider_status: providerStatus,
      capabilities: parseCapabilities(model.capabilities_json),
      context_window: model.context_window ?? null,
      configuration_ready: issues.length === 0,
      readiness_issues: issues
    };
  });
  const providerKeys = [...new Set(candidates.map((candidate) => "provider_key" in candidate ? String(candidate.provider_key) : "").filter(Boolean))];
  const primaryProvider = primary ? String(primary.provider_key ?? "") : "";
  const crossProviderFallbackAvailable = candidates.some(
    (candidate, index) => index > 0 && "provider_key" in candidate && String(candidate.provider_key) !== primaryProvider
  );
  return {
    profile,
    candidates,
    provider_diversity: {
      distinct_provider_count: providerKeys.length,
      cross_provider_fallback_available: crossProviderFallbackAvailable,
      fallback_count: Math.max(0, orderedModelIds.length - 1),
      missing_candidate_count: candidates.filter(
        (candidate) => Array.isArray(candidate.readiness_issues) && candidate.readiness_issues.includes("model_profile_unavailable")
      ).length
    },
    primary_configuration_ready: candidates[0]?.configuration_ready === true,
    execution_allowed: false,
    reason: "ai_model_execution_disabled"
  };
}
__name(buildAIRoutingPreview, "buildAIRoutingPreview");

// src/ai/providers/registry.ts
var PROVIDERS2 = [
  {
    key: "openai",
    name: "OpenAI",
    protocol: "openai_compatible",
    description: "Configure an OpenAI account and select model identifiers supported by that account.",
    capabilities: ["text", "structured_output", "tool_use", "vision", "embeddings", "audio", "image_generation"],
    credentialType: "api_key",
    executionEnabled: false,
    catalogStatus: "configuration_only"
  },
  {
    key: "anthropic",
    name: "Anthropic",
    protocol: "anthropic_messages",
    description: "Configure an Anthropic account and select model identifiers supported by that account.",
    capabilities: ["text", "structured_output", "tool_use", "vision"],
    credentialType: "api_key",
    executionEnabled: false,
    catalogStatus: "configuration_only"
  },
  {
    key: "google",
    name: "Google AI",
    protocol: "google_generative",
    description: "Configure a Google AI account and select model identifiers supported by that account.",
    capabilities: ["text", "structured_output", "tool_use", "vision", "embeddings", "audio", "image_generation"],
    credentialType: "api_key",
    executionEnabled: false,
    catalogStatus: "configuration_only"
  },
  {
    key: "cloudflare_workers_ai",
    name: "Cloudflare Workers AI",
    protocol: "cloudflare_workers_ai",
    description: "Configure model identifiers for an owner-authorized Workers AI binding.",
    capabilities: ["text", "embeddings", "image_generation", "audio"],
    credentialType: "worker_binding",
    executionEnabled: false,
    catalogStatus: "configuration_only"
  }
];
var listAIProviderDefinitions = /* @__PURE__ */ __name(() => PROVIDERS2, "listAIProviderDefinitions");
var getAIProviderDefinition = /* @__PURE__ */ __name((key) => PROVIDERS2.find((provider) => provider.key === key), "getAIProviderDefinition");

// src/ai/providers/service.ts
var ALLOWED_CAPABILITIES = /* @__PURE__ */ new Set([
  "text",
  "structured_output",
  "tool_use",
  "vision",
  "embeddings",
  "audio",
  "image_generation"
]);
async function listAIProviderControlPlane(env, ownerId) {
  await env.DB.prepare("INSERT OR IGNORE INTO ai_provider_policy (owner_id) VALUES (?)").bind(ownerId).run();
  const [connections, models, routes, policy, events] = await Promise.all([
    env.DB.prepare(
      "SELECT id, provider_key, display_name, account_label, base_url, credential_ref, status, execution_enabled, created_at, updated_at FROM ai_provider_connections WHERE owner_id = ? ORDER BY provider_key, display_name"
    ).bind(ownerId).all(),
    env.DB.prepare(
      "SELECT m.id, m.connection_id, c.provider_key, c.display_name AS provider_name, m.model_key, m.display_name, m.capabilities_json, m.context_window, m.status, m.execution_enabled, m.created_at, m.updated_at FROM ai_model_profiles m JOIN ai_provider_connections c ON c.id = m.connection_id AND c.owner_id = m.owner_id WHERE m.owner_id = ? ORDER BY m.display_name"
    ).bind(ownerId).all(),
    env.DB.prepare(
      "SELECT id, name, purpose, primary_model_profile_id, fallback_profile_ids_json, version_number, status, execution_enabled, created_at FROM ai_routing_profiles WHERE owner_id = ? ORDER BY purpose, name, version_number DESC"
    ).bind(ownerId).all(),
    env.DB.prepare("SELECT * FROM ai_provider_policy WHERE owner_id = ?").bind(ownerId).first(),
    env.DB.prepare(
      "SELECT id, connection_id, actor_id, event_type, details_json, created_at FROM ai_provider_events WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100"
    ).bind(ownerId).all()
  ]);
  return {
    catalog: listAIProviderDefinitions(),
    connections: connections.results,
    models: models.results.map((model) => {
      let capabilities = [];
      try {
        capabilities = JSON.parse(String(model.capabilities_json ?? "[]"));
      } catch {
        capabilities = [];
      }
      return { ...model, capabilities };
    }),
    routingProfiles: routes.results.map((route) => {
      let fallbacks = [];
      try {
        fallbacks = JSON.parse(String(route.fallback_profile_ids_json ?? "[]"));
      } catch {
        fallbacks = [];
      }
      return { ...route, fallback_profile_ids: fallbacks };
    }),
    policy,
    events: events.results.map((event) => {
      let details = {};
      try {
        details = JSON.parse(String(event.details_json ?? "{}"));
      } catch {
        details = {};
      }
      return { ...event, details };
    })
  };
}
__name(listAIProviderControlPlane, "listAIProviderControlPlane");
var aiProviderEventStatement = /* @__PURE__ */ __name((env, ownerId, actorId, eventType, connectionId, details) => env.DB.prepare(
  "INSERT INTO ai_provider_events (id, owner_id, connection_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1"
).bind(crypto.randomUUID(), ownerId, connectionId, actorId, eventType, JSON.stringify(details)), "aiProviderEventStatement");
async function createAIProviderConnection(env, ownerId, actorId, input) {
  const provider = getAIProviderDefinition(input.providerKey);
  if (!provider) throw new Error("ai_provider_unsupported");
  const displayName = input.displayName.trim();
  const accountLabel = (input.accountLabel ?? "").trim();
  if (displayName.length < 1 || displayName.length > 120) throw new Error("ai_provider_name_invalid");
  if (accountLabel.length > 160) throw new Error("ai_provider_account_invalid");
  let baseUrl = null;
  if (input.baseUrl?.trim()) {
    let parsed;
    try {
      parsed = new URL(input.baseUrl.trim());
    } catch {
      throw new Error("ai_provider_url_invalid");
    }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("ai_provider_url_invalid");
    baseUrl = parsed.toString();
  }
  if (provider.key === "cloudflare_workers_ai" && baseUrl) throw new Error("ai_provider_url_invalid");
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO ai_provider_connections (id, owner_id, provider_key, display_name, account_label, base_url, status, execution_enabled, created_by) VALUES (?, ?, ?, ?, ?, ?, 'unverified', 0, ?)"
    ).bind(id, ownerId, provider.key, displayName, accountLabel, baseUrl, actorId),
    aiProviderEventStatement(env, ownerId, actorId, "ai_provider.connection.created", id, {
      provider_key: provider.key,
      status: "unverified",
      execution_enabled: false
    })
  ]);
  return await env.DB.prepare(
    "SELECT id, provider_key, display_name, account_label, base_url, status, execution_enabled, created_at FROM ai_provider_connections WHERE id = ? AND owner_id = ?"
  ).bind(id, ownerId).first() ?? {};
}
__name(createAIProviderConnection, "createAIProviderConnection");
async function storeAIProviderCredential(env, ownerId, actorId, connectionId, credentialPayload) {
  const connection = await env.DB.prepare(
    "SELECT id, provider_key FROM ai_provider_connections WHERE id = ? AND owner_id = ?"
  ).bind(connectionId, ownerId).first();
  if (!connection) throw new Error("ai_provider_connection_not_found");
  if (connection.provider_key === "cloudflare_workers_ai") throw new Error("ai_provider_credential_not_required");
  const payloadBytes = new TextEncoder().encode(credentialPayload).byteLength;
  if (payloadBytes < 1 || payloadBytes > 16384) throw new Error("ai_provider_credential_invalid");
  const encrypted = await encryptProviderCredential(env, ownerId, connectionId, credentialPayload);
  const existing = await env.DB.prepare(
    "SELECT id FROM ai_provider_credentials WHERE owner_id = ? AND connection_id = ?"
  ).bind(ownerId, connectionId).first();
  const credentialId = existing?.id ?? crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO ai_provider_credentials (id, owner_id, connection_id, ciphertext_b64, iv_b64, algorithm, key_version) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(owner_id, connection_id) DO UPDATE SET ciphertext_b64 = excluded.ciphertext_b64, iv_b64 = excluded.iv_b64, algorithm = excluded.algorithm, key_version = excluded.key_version, updated_at = CURRENT_TIMESTAMP"
    ).bind(credentialId, ownerId, connectionId, encrypted.ciphertext_b64, encrypted.iv_b64, encrypted.algorithm, encrypted.key_version),
    env.DB.prepare(
      "UPDATE ai_provider_connections SET credential_ref = ?, status = 'unverified', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?"
    ).bind(credentialId, connectionId, ownerId),
    aiProviderEventStatement(env, ownerId, actorId, existing ? "ai_provider.credential.rotated" : "ai_provider.credential.stored", connectionId, {
      algorithm: encrypted.algorithm,
      key_version: encrypted.key_version
    })
  ]);
}
__name(storeAIProviderCredential, "storeAIProviderCredential");
async function loadAIProviderCredential(env, ownerId, connectionId) {
  const record = await env.DB.prepare(
    "SELECT id, owner_id, connection_id, ciphertext_b64, iv_b64, algorithm, key_version FROM ai_provider_credentials WHERE owner_id = ? AND connection_id = ?"
  ).bind(ownerId, connectionId).first();
  if (!record) return null;
  return decryptProviderCredential(env, record);
}
__name(loadAIProviderCredential, "loadAIProviderCredential");
async function revokeAIProviderCredential(env, ownerId, actorId, connectionId) {
  const connection = await env.DB.prepare(
    "SELECT id FROM ai_provider_connections WHERE id = ? AND owner_id = ?"
  ).bind(connectionId, ownerId).first();
  if (!connection) throw new Error("ai_provider_connection_not_found");
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM ai_provider_credentials WHERE owner_id = ? AND connection_id = ?"
    ).bind(ownerId, connectionId),
    env.DB.prepare(
      "UPDATE ai_provider_connections SET status = 'disconnected', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?"
    ).bind(connectionId, ownerId),
    aiProviderEventStatement(env, ownerId, actorId, "ai_provider.credential.revoked", connectionId, {
      credential_removed: true,
      execution_enabled: false
    })
  ]);
}
__name(revokeAIProviderCredential, "revokeAIProviderCredential");
var readProviderResponseBody = /* @__PURE__ */ __name(async (response, maxBytes) => {
  const declaredLength = Number(response.headers.get("Content-Length") ?? 0);
  if (declaredLength > maxBytes) return null;
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let output = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      output += decoder.decode(chunk.value, { stream: true });
    }
    return output + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}, "readProviderResponseBody");
async function verifyAIProviderConnection(env, ownerId, actorId, connectionId, fetcher = fetch) {
  const connection = await env.DB.prepare(
    "SELECT id, provider_key, base_url FROM ai_provider_connections WHERE id = ? AND owner_id = ?"
  ).bind(connectionId, ownerId).first();
  if (!connection) throw new Error("ai_provider_connection_not_found");
  if (connection.provider_key === "cloudflare_workers_ai") throw new Error("ai_provider_verification_unsupported");
  if (connection.base_url) throw new Error("ai_provider_custom_endpoint_verification_unsupported");
  const credential = await loadAIProviderCredential(env, ownerId, connectionId);
  if (!credential) {
    await env.DB.batch([
      env.DB.prepare("UPDATE ai_provider_connections SET status = 'disconnected', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?").bind(connectionId, ownerId),
      aiProviderEventStatement(env, ownerId, actorId, "ai_provider.connection.verification.failed", connectionId, {
        provider_key: connection.provider_key,
        reason: "credential_missing"
      })
    ]);
    return { verified: false, status: "disconnected", reason: "credential_missing", execution_enabled: false };
  }
  const token = credential.trim();
  if (!token || token.length > 16384 || /[\u0000-\u001f\u007f]/.test(token)) throw new Error("ai_provider_credential_invalid");
  const endpoints = {
    openai: { url: "https://api.openai.com/v1/models", headers: { Authorization: "Bearer " + token }, collection: "data" },
    anthropic: { url: "https://api.anthropic.com/v1/models?limit=1", headers: { "x-api-key": token, "anthropic-version": "2023-06-01" }, collection: "data" },
    google: { url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", headers: { "x-goog-api-key": token }, collection: "models" }
  };
  const provider = endpoints[connection.provider_key];
  if (!provider) throw new Error("ai_provider_verification_unsupported");
  let status = "degraded", verified = false, httpStatus = null, modelCount = null;
  let failureReason = "provider_unavailable";
  try {
    const response = await fetcher(provider.url, {
      method: "GET",
      headers: { ...provider.headers, Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(5e3)
    });
    httpStatus = response.status;
    if (response.status >= 300 && response.status < 400) failureReason = "redirect_rejected";
    else if (response.status === 401 || response.status === 403) {
      status = "disconnected";
      failureReason = "provider_rejected_credential";
    } else if (response.ok) {
      const bodyText = await readProviderResponseBody(response, 16384);
      if (bodyText !== null) {
        let body;
        try {
          body = JSON.parse(bodyText);
        } catch {
          body = null;
        }
        if (body && typeof body === "object" && !Array.isArray(body)) {
          const collection = body[provider.collection];
          if (Array.isArray(collection)) {
            verified = true;
            status = "connected";
            modelCount = collection.length;
            failureReason = "";
          } else failureReason = "provider_response_invalid";
        } else failureReason = "provider_response_invalid";
      } else failureReason = "provider_response_too_large";
    }
  } catch {
    failureReason = "provider_unavailable";
  }
  await env.DB.batch([
    env.DB.prepare("UPDATE ai_provider_connections SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?").bind(status, connectionId, ownerId),
    aiProviderEventStatement(
      env,
      ownerId,
      actorId,
      verified ? "ai_provider.connection.verification.succeeded" : "ai_provider.connection.verification.failed",
      connectionId,
      {
        provider_key: connection.provider_key,
        verification: verified ? "succeeded" : "failed",
        http_status: httpStatus,
        model_count: modelCount,
        reason: verified ? null : failureReason,
        execution_enabled: false
      }
    )
  ]);
  return {
    verified,
    status,
    http_status: httpStatus,
    model_count: modelCount,
    reason: verified ? null : failureReason,
    execution_enabled: false
  };
}
__name(verifyAIProviderConnection, "verifyAIProviderConnection");
async function createAIModelProfile(env, ownerId, actorId, input) {
  const connection = await env.DB.prepare(
    "SELECT id, provider_key FROM ai_provider_connections WHERE id = ? AND owner_id = ?"
  ).bind(input.connectionId, ownerId).first();
  if (!connection) throw new Error("ai_provider_connection_not_found");
  const modelKey = input.modelKey.trim();
  const displayName = input.displayName.trim();
  if (!/^[a-z0-9][a-z0-9._:/-]{0,119}$/i.test(modelKey)) throw new Error("ai_model_key_invalid");
  if (displayName.length < 1 || displayName.length > 120) throw new Error("ai_model_name_invalid");
  const requestedCapabilities = input.capabilities ?? [];
  if (requestedCapabilities.some((item) => !ALLOWED_CAPABILITIES.has(item))) {
    throw new Error("ai_model_capabilities_invalid");
  }
  const capabilities = [...new Set(requestedCapabilities)];
  if (capabilities.length > 7) throw new Error("ai_model_capabilities_invalid");
  const contextWindow = input.contextWindow ?? null;
  if (contextWindow !== null && (!Number.isInteger(contextWindow) || contextWindow < 1 || contextWindow > 2e6)) {
    throw new Error("ai_model_context_window_invalid");
  }
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO ai_model_profiles (id, owner_id, connection_id, model_key, display_name, capabilities_json, context_window, status, execution_enabled, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', 0, ?)"
    ).bind(id, ownerId, input.connectionId, modelKey, displayName, JSON.stringify(capabilities), contextWindow, actorId),
    aiProviderEventStatement(env, ownerId, actorId, "ai_provider.model.profile.created", input.connectionId, {
      model_profile_id: id,
      model_key: modelKey,
      capabilities
    })
  ]);
  return await env.DB.prepare("SELECT * FROM ai_model_profiles WHERE id = ? AND owner_id = ?").bind(id, ownerId).first() ?? {};
}
__name(createAIModelProfile, "createAIModelProfile");
async function createAIRoutingProfile(env, ownerId, actorId, input) {
  const name = input.name.trim();
  const purpose = input.purpose.trim();
  const fallbackIds = [...new Set((input.fallbackProfileIds ?? []).map((id2) => id2.trim()).filter(Boolean))];
  if (name.length < 1 || name.length > 120 || purpose.length < 1 || purpose.length > 80) throw new Error("ai_route_name_invalid");
  if (fallbackIds.length > 5 || fallbackIds.includes(input.primaryModelProfileId)) throw new Error("ai_route_fallback_invalid");
  const ids = [input.primaryModelProfileId, ...fallbackIds];
  const placeholders = ids.map(() => "?").join(",");
  const models = await env.DB.prepare(
    "SELECT id FROM ai_model_profiles WHERE owner_id = ? AND id IN (" + placeholders + ") AND status <> 'disabled'"
  ).bind(ownerId, ...ids).all();
  if (models.results.length !== ids.length) throw new Error("ai_route_model_not_found");
  const latest = await env.DB.prepare(
    "SELECT MAX(version_number) AS version_number FROM ai_routing_profiles WHERE owner_id = ? AND name = ?"
  ).bind(ownerId, name).first();
  const versionNumber = (latest?.version_number ?? 0) + 1;
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO ai_routing_profiles (id, owner_id, name, purpose, primary_model_profile_id, fallback_profile_ids_json, version_number, status, execution_enabled, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', 0, ?)"
    ).bind(id, ownerId, name, purpose, input.primaryModelProfileId, JSON.stringify(fallbackIds), versionNumber, actorId),
    aiProviderEventStatement(env, ownerId, actorId, "ai_provider.routing.profile.version.created", null, {
      routing_profile_id: id,
      purpose,
      version_number: versionNumber,
      primary_model_profile_id: input.primaryModelProfileId,
      fallback_count: fallbackIds.length
    })
  ]);
  return await env.DB.prepare("SELECT * FROM ai_routing_profiles WHERE id = ? AND owner_id = ?").bind(id, ownerId).first() ?? {};
}
__name(createAIRoutingProfile, "createAIRoutingProfile");
async function previewAIRoutingProfile(env, ownerId, routingProfileId) {
  const profile = await env.DB.prepare(
    "SELECT * FROM ai_routing_profiles WHERE id = ? AND owner_id = ?"
  ).bind(routingProfileId, ownerId).first();
  if (!profile) return null;
  let fallbackIds = [];
  try {
    fallbackIds = JSON.parse(String(profile.fallback_profile_ids_json ?? "[]"));
  } catch {
    fallbackIds = [];
  }
  const ids = [String(profile.primary_model_profile_id), ...fallbackIds];
  const placeholders = ids.map(() => "?").join(",");
  const models = await env.DB.prepare(
    "SELECT m.id, m.model_key, m.display_name, m.capabilities_json, m.context_window, m.status, m.execution_enabled, c.provider_key, c.display_name AS provider_name, c.status AS provider_status, CASE WHEN c.credential_ref IS NOT NULL THEN 1 ELSE 0 END AS credential_configured, 0 AS binding_configured FROM ai_model_profiles m JOIN ai_provider_connections c ON c.id = m.connection_id AND c.owner_id = m.owner_id WHERE m.owner_id = ? AND m.id IN (" + placeholders + ")"
  ).bind(ownerId, ...ids).all();
  return buildAIRoutingPreview(profile, ids, models.results);
}
__name(previewAIRoutingProfile, "previewAIRoutingProfile");

// src/operations/mcp-registry-service.ts
var ALLOWED_SCOPES = /* @__PURE__ */ new Set(["tools:list", "tools:read", "resources:read", "prompts:read", "tasks:read", "knowledge:read", "files:read"]);
var isPrivateOrLocalHost = /* @__PURE__ */ __name((hostname) => {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".test") || host.endsWith(".example") || host.endsWith(".invalid")) return true;
  if (host.includes(":")) {
    return host === "::" || host === "::1" || /^f[cd][0-9a-f]{2}:/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host) || /^::ffff:(?:127\.|10\.|192\.168\.|169\.254\.)/i.test(host);
  }
  const parts = host.split(".");
  if (parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) {
    const [a, b] = parts.map(Number);
    return a === 0 || a === 10 || a === 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 0 || b === 168) || a === 100 && b >= 64 && b <= 127 || a === 198 && (b === 18 || b === 19 || b === 51) || a === 203 && b === 0 || a >= 224;
  }
  return false;
}, "isPrivateOrLocalHost");
var mcpEventStatement = /* @__PURE__ */ __name((env, ownerId, actorId, eventType, serverId, toolId, details = {}) => env.DB.prepare(
  "INSERT INTO mcp_events (id, owner_id, server_id, tool_id, actor_id, event_type, details_json) SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1"
).bind(crypto.randomUUID(), ownerId, serverId, toolId, actorId, eventType, JSON.stringify(details)), "mcpEventStatement");
async function listMCPRegistry(env, ownerId) {
  await env.DB.prepare("INSERT OR IGNORE INTO mcp_policy (owner_id) VALUES (?)").bind(ownerId).run();
  const [servers, tools, policy, events] = await Promise.all([
    env.DB.prepare(
      "SELECT s.id, s.name, s.transport, s.endpoint_url, s.trust_level, s.health_status, s.status, s.execution_enabled, s.granted_scopes_json, s.created_at, s.updated_at, EXISTS(SELECT 1 FROM mcp_server_credentials c WHERE c.owner_id = s.owner_id AND c.server_id = s.id) AS credential_stored, (SELECT COUNT(*) FROM mcp_tools t WHERE t.owner_id = s.owner_id AND t.server_id = s.id) AS tool_count FROM mcp_servers s WHERE s.owner_id = ? ORDER BY s.name"
    ).bind(ownerId).all(),
    env.DB.prepare(
      "SELECT t.id, t.server_id, s.name AS server_name, t.tool_name, t.description, t.input_schema_json, t.output_schema_json, t.risk_level, t.enabled, t.discovered_at FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id AND s.owner_id = t.owner_id WHERE t.owner_id = ? ORDER BY s.name, t.tool_name"
    ).bind(ownerId).all(),
    env.DB.prepare("SELECT external_execution_enabled, tool_execution_enabled, updated_at FROM mcp_policy WHERE owner_id = ?").bind(ownerId).first(),
    env.DB.prepare("SELECT id, server_id, tool_id, actor_id, event_type, details_json, created_at FROM mcp_events WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100").bind(ownerId).all()
  ]);
  return {
    servers: servers.results.map((server) => {
      let scopes = [];
      try {
        scopes = JSON.parse(String(server.granted_scopes_json ?? "[]"));
      } catch {
        scopes = [];
      }
      return { ...server, granted_scopes: scopes };
    }),
    tools: tools.results,
    policy,
    events: events.results.map((event) => {
      let details = {};
      try {
        details = JSON.parse(String(event.details_json ?? "{}"));
      } catch {
        details = {};
      }
      return { ...event, details };
    }),
    execution_allowed: false
  };
}
__name(listMCPRegistry, "listMCPRegistry");
async function createMCPServer(env, ownerId, actorId, input) {
  const name = input.name.trim();
  if (!name || name.length > 120) throw new Error("mcp_server_name_invalid");
  if (!["streamable_http", "sse"].includes(input.transport)) throw new Error("mcp_transport_invalid");
  let endpoint;
  try {
    endpoint = new URL(input.endpointUrl.trim());
  } catch {
    throw new Error("mcp_endpoint_invalid");
  }
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || isPrivateOrLocalHost(endpoint.hostname)) throw new Error("mcp_endpoint_invalid");
  const scopes = input.scopes ?? [];
  if (!Array.isArray(scopes) || scopes.length > 12 || scopes.some((scope) => !ALLOWED_SCOPES.has(scope)) || new Set(scopes).size !== scopes.length) throw new Error("mcp_scopes_invalid");
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO mcp_servers (id, owner_id, name, transport, endpoint_url, trust_level, health_status, status, execution_enabled, granted_scopes_json, created_by) VALUES (?, ?, ?, ?, ?, 'unreviewed', 'unverified', 'configured', 0, ?, ?)"
    ).bind(id, ownerId, name, input.transport, endpoint.toString(), JSON.stringify(scopes), actorId),
    mcpEventStatement(env, ownerId, actorId, "mcp.server.registered", id, null, {
      transport: input.transport,
      trust_level: "unreviewed",
      health_status: "unverified",
      execution_enabled: false
    })
  ]);
  return await env.DB.prepare(
    "SELECT id, name, transport, endpoint_url, trust_level, health_status, status, execution_enabled, granted_scopes_json FROM mcp_servers WHERE id = ? AND owner_id = ?"
  ).bind(id, ownerId).first() ?? {};
}
__name(createMCPServer, "createMCPServer");
async function storeMCPServerCredential(env, ownerId, actorId, serverId, credential) {
  const server = await env.DB.prepare("SELECT id FROM mcp_servers WHERE id = ? AND owner_id = ? AND status <> 'revoked'").bind(serverId, ownerId).first();
  if (!server) throw new Error("mcp_server_not_found");
  const bytes = new TextEncoder().encode(credential).byteLength;
  if (bytes < 1 || bytes > 16384) throw new Error("mcp_credential_invalid");
  const encrypted = await encryptMCPServerCredential(env, ownerId, serverId, credential);
  const existing = await env.DB.prepare("SELECT id FROM mcp_server_credentials WHERE owner_id = ? AND server_id = ?").bind(ownerId, serverId).first();
  const id = existing?.id ?? crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO mcp_server_credentials (id, owner_id, server_id, ciphertext_b64, iv_b64, algorithm, key_version) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(owner_id, server_id) DO UPDATE SET ciphertext_b64 = excluded.ciphertext_b64, iv_b64 = excluded.iv_b64, algorithm = excluded.algorithm, key_version = excluded.key_version, updated_at = CURRENT_TIMESTAMP"
    ).bind(id, ownerId, serverId, encrypted.ciphertext_b64, encrypted.iv_b64, encrypted.algorithm, encrypted.key_version),
    mcpEventStatement(env, ownerId, actorId, existing ? "mcp.credential.rotated" : "mcp.credential.stored", serverId, null, {
      algorithm: encrypted.algorithm,
      key_version: encrypted.key_version
    })
  ]);
}
__name(storeMCPServerCredential, "storeMCPServerCredential");
async function revokeMCPServerCredential(env, ownerId, actorId, serverId) {
  const server = await env.DB.prepare("SELECT id FROM mcp_servers WHERE id = ? AND owner_id = ?").bind(serverId, ownerId).first();
  if (!server) throw new Error("mcp_server_not_found");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM mcp_server_credentials WHERE owner_id = ? AND server_id = ?").bind(ownerId, serverId),
    mcpEventStatement(env, ownerId, actorId, "mcp.credential.revoked", serverId, null, { credential_removed: true })
  ]);
}
__name(revokeMCPServerCredential, "revokeMCPServerCredential");
async function registerMCPToolMetadata(env, ownerId, actorId, serverId, input) {
  const server = await env.DB.prepare("SELECT id, status FROM mcp_servers WHERE id = ? AND owner_id = ?").bind(serverId, ownerId).first();
  if (!server || server.status === "revoked") throw new Error("mcp_server_not_found");
  const name = input.name.trim();
  const description = (input.description ?? "").trim();
  if (!/^[a-zA-Z0-9_.-]{1,120}$/.test(name) || description.length > 2e3) throw new Error("mcp_tool_metadata_invalid");
  if (!["read", "write", "sensitive", "external_execution", "paid_ai"].includes(input.riskLevel)) throw new Error("mcp_tool_risk_invalid");
  const inputJson = JSON.stringify(input.inputSchema);
  const outputJson = input.outputSchema ? JSON.stringify(input.outputSchema) : null;
  if (input.inputSchema.type !== "object" || input.outputSchema && input.outputSchema.type !== "object" || inputJson.length > 12e3 || (outputJson?.length ?? 0) > 12e3) throw new Error("mcp_tool_schema_invalid");
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO mcp_tools (id, owner_id, server_id, tool_name, description, input_schema_json, output_schema_json, risk_level, enabled, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)"
    ).bind(id, ownerId, serverId, name, description, inputJson, outputJson, input.riskLevel, actorId),
    mcpEventStatement(env, ownerId, actorId, "mcp.tool.metadata.registered", serverId, id, { tool_name: name, risk_level: input.riskLevel, enabled: false })
  ]);
  return await env.DB.prepare("SELECT * FROM mcp_tools WHERE id = ? AND owner_id = ?").bind(id, ownerId).first() ?? {};
}
__name(registerMCPToolMetadata, "registerMCPToolMetadata");
async function updateMCPServerReview(env, ownerId, actorId, serverId, trustLevel, status) {
  if (!["unreviewed", "reviewed", "trusted"].includes(trustLevel)) throw new Error("mcp_trust_invalid");
  if (status && !["configured", "disabled", "revoked"].includes(status)) throw new Error("mcp_status_invalid");
  const current = await env.DB.prepare("SELECT trust_level, status FROM mcp_servers WHERE id = ? AND owner_id = ?").bind(serverId, ownerId).first();
  if (!current || current.status === "revoked" && status !== "revoked") return null;
  const nextStatus = status ?? current.status;
  const statements = [
    env.DB.prepare(
      "UPDATE mcp_servers SET trust_level = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND trust_level = ? AND status = ?"
    ).bind(trustLevel, nextStatus, serverId, ownerId, current.trust_level, current.status),
    mcpEventStatement(env, ownerId, actorId, nextStatus === "revoked" ? "mcp.server.revoked" : "mcp.server.review_updated", serverId, null, {
      previous_trust: current.trust_level,
      trust_level: trustLevel,
      previous_status: current.status,
      status: nextStatus,
      credential_removed: nextStatus === "revoked"
    })
  ];
  if (nextStatus === "revoked") statements.push(env.DB.prepare("DELETE FROM mcp_server_credentials WHERE owner_id = ? AND server_id = ?").bind(ownerId, serverId));
  const results = await env.DB.batch(statements);
  if ((results[0]?.meta?.changes ?? 0) !== 1) throw new Error("mcp_update_conflict");
  return await env.DB.prepare("SELECT id, name, trust_level, health_status, status, execution_enabled FROM mcp_servers WHERE id = ? AND owner_id = ?").bind(serverId, ownerId).first();
}
__name(updateMCPServerReview, "updateMCPServerReview");
async function previewMCPTool(env, ownerId, toolId) {
  const tool = await env.DB.prepare(
    "SELECT t.id, t.tool_name, t.description, t.risk_level, t.enabled, t.input_schema_json, s.name AS server_name, s.trust_level, s.health_status, s.status AS server_status FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id AND s.owner_id = t.owner_id WHERE t.id = ? AND t.owner_id = ?"
  ).bind(toolId, ownerId).first();
  return tool ? { tool, execution_allowed: false, reason: "mcp_tool_execution_disabled" } : null;
}
__name(previewMCPTool, "previewMCPTool");
async function revokeMCPServer(env, ownerId, actorId, serverId) {
  return await updateMCPServerReview(env, ownerId, actorId, serverId, "unreviewed", "revoked") !== null;
}
__name(revokeMCPServer, "revokeMCPServer");

// src/operations/admin-service.ts
var auditStatement = /* @__PURE__ */ __name((env, ownerId, actorId, eventType, targetType, details) => env.DB.prepare(
  "INSERT INTO admin_audit_events (id, owner_id, actor_id, event_type, target_type, target_id, details_json) VALUES (?, ?, ?, ?, ?, ?, ?)"
).bind(crypto.randomUUID(), ownerId, actorId, eventType, targetType, ownerId, JSON.stringify(details)), "auditStatement");
var ensureAdminRecords = /* @__PURE__ */ __name(async (env, ownerId) => {
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO admin_account_profiles (owner_id) VALUES (?)").bind(ownerId),
    env.DB.prepare("INSERT OR IGNORE INTO admin_preferences (owner_id) VALUES (?)").bind(ownerId),
    env.DB.prepare("INSERT OR IGNORE INTO admin_notification_preferences (owner_id) VALUES (?)").bind(ownerId)
  ]);
}, "ensureAdminRecords");
async function getAdminControlPlane(env, ownerId) {
  const [profile, preferences, notifications, members, roles, events] = await Promise.all([
    env.DB.prepare("SELECT organization_display_name, contact_label, timezone, created_at, updated_at FROM admin_account_profiles WHERE owner_id = ?").bind(ownerId).first(),
    env.DB.prepare("SELECT theme, density, date_format, default_landing_view, updated_at FROM admin_preferences WHERE owner_id = ?").bind(ownerId).first(),
    env.DB.prepare("SELECT in_app_tasks, in_app_approvals, in_app_security, in_app_automation, in_app_announcements, updated_at FROM admin_notification_preferences WHERE owner_id = ?").bind(ownerId).first(),
    env.DB.prepare("SELECT subject_id, role, status, created_at, updated_at FROM organization_memberships WHERE organization_id = ? ORDER BY created_at").bind(ownerId).all(),
    env.DB.prepare("SELECT role, permission_key FROM admin_role_permissions ORDER BY role, permission_key").all(),
    env.DB.prepare("SELECT id, actor_id, event_type, target_type, details_json, created_at FROM admin_audit_events WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100").bind(ownerId).all()
  ]);
  const timestamp = (/* @__PURE__ */ new Date()).toISOString();
  return {
    profile: profile ?? {
      organization_display_name: "X\xFBQ",
      contact_label: "",
      timezone: "UTC",
      created_at: timestamp,
      updated_at: timestamp
    },
    preferences: preferences ?? {
      theme: "system",
      density: "comfortable",
      date_format: "YYYY-MM-DD",
      default_landing_view: "all",
      updated_at: timestamp
    },
    notifications: notifications ?? {
      in_app_tasks: 1,
      in_app_approvals: 1,
      in_app_security: 1,
      in_app_automation: 1,
      in_app_announcements: 1,
      updated_at: timestamp
    },
    members: members.results,
    roles: roles.results,
    events: events.results.map((event) => {
      let details = {};
      try {
        details = JSON.parse(String(event.details_json ?? "{}"));
      } catch {
        details = {};
      }
      return { ...event, details };
    }),
    membership_management_enabled: false,
    reason: "additional_members_require_an_explicit_identity_invitation_flow"
  };
}
__name(getAdminControlPlane, "getAdminControlPlane");
async function updateAdminProfile(env, ownerId, actorId, input) {
  const name = input.organizationDisplayName.trim();
  const contact = input.contactLabel.trim();
  const timezone = input.timezone.trim();
  if (!name || name.length > 120 || contact.length > 120) throw new Error("admin_profile_invalid");
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone }).format();
  } catch {
    throw new Error("admin_timezone_invalid");
  }
  await ensureAdminRecords(env, ownerId);
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE admin_account_profiles SET organization_display_name = ?, contact_label = ?, timezone = ?, updated_at = CURRENT_TIMESTAMP WHERE owner_id = ?"
    ).bind(name, contact, timezone, ownerId),
    auditStatement(env, ownerId, actorId, "admin.profile.updated", "account_profile", {
      organization_display_name: name,
      timezone
    })
  ]);
  return await env.DB.prepare("SELECT organization_display_name, contact_label, timezone, created_at, updated_at FROM admin_account_profiles WHERE owner_id = ?").bind(ownerId).first() ?? {};
}
__name(updateAdminProfile, "updateAdminProfile");
async function updateAdminPreferences(env, ownerId, actorId, input) {
  if (!["system", "dark", "light"].includes(input.theme) || !["comfortable", "compact"].includes(input.density) || !["YYYY-MM-DD", "DD/MM/YYYY", "MM/DD/YYYY"].includes(input.dateFormat) || !["all", "favorites", "recent"].includes(input.defaultLandingView)) throw new Error("admin_preferences_invalid");
  await ensureAdminRecords(env, ownerId);
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE admin_preferences SET theme = ?, density = ?, date_format = ?, default_landing_view = ?, updated_at = CURRENT_TIMESTAMP WHERE owner_id = ?"
    ).bind(input.theme, input.density, input.dateFormat, input.defaultLandingView, ownerId),
    auditStatement(env, ownerId, actorId, "admin.preferences.updated", "workspace_preferences", {
      theme: input.theme,
      density: input.density,
      date_format: input.dateFormat,
      default_landing_view: input.defaultLandingView
    })
  ]);
  return await env.DB.prepare("SELECT theme, density, date_format, default_landing_view, updated_at FROM admin_preferences WHERE owner_id = ?").bind(ownerId).first() ?? {};
}
__name(updateAdminPreferences, "updateAdminPreferences");
async function updateAdminNotifications(env, ownerId, actorId, input) {
  if ([input.tasks, input.approvals, input.security, input.automation, input.announcements].some((value) => typeof value !== "boolean")) {
    throw new Error("admin_notifications_invalid");
  }
  await ensureAdminRecords(env, ownerId);
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE admin_notification_preferences SET in_app_tasks = ?, in_app_approvals = ?, in_app_security = ?, in_app_automation = ?, in_app_announcements = ?, updated_at = CURRENT_TIMESTAMP WHERE owner_id = ?"
    ).bind(Number(input.tasks), Number(input.approvals), Number(input.security), Number(input.automation), Number(input.announcements), ownerId),
    auditStatement(env, ownerId, actorId, "admin.notifications.updated", "notification_preferences", {
      tasks: input.tasks,
      approvals: input.approvals,
      security: input.security,
      automation: input.automation,
      announcements: input.announcements
    })
  ]);
  return await env.DB.prepare("SELECT in_app_tasks, in_app_approvals, in_app_security, in_app_automation, in_app_announcements, updated_at FROM admin_notification_preferences WHERE owner_id = ?").bind(ownerId).first() ?? {};
}
__name(updateAdminNotifications, "updateAdminNotifications");

// src/operations/access-review-service.ts
var isReviewRole = /* @__PURE__ */ __name((value) => ["owner", "administrator", "operator", "viewer"].includes(String(value)), "isReviewRole");
var requireReviewManager = /* @__PURE__ */ __name(async (env, ownerId, actorSubject, ownerOnly = false) => {
  const member = await env.DB.prepare(
    "SELECT role FROM organization_memberships WHERE organization_id = ? AND subject_id = ? AND status = 'active' LIMIT 1"
  ).bind(ownerId, actorSubject).first();
  if (!member || !isReviewRole(member.role) || (ownerOnly ? member.role !== "owner" : !["owner", "administrator"].includes(member.role))) {
    throw new Error(ownerOnly ? "access_review_owner_required" : "access_review_permission_denied");
  }
  return member.role;
}, "requireReviewManager");
var parseDetails = /* @__PURE__ */ __name((value) => {
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}, "parseDetails");
async function listAccessReviews(env, ownerId, actorSubject) {
  await requireReviewManager(env, ownerId, actorSubject);
  const result = await env.DB.prepare(
    "SELECT review.id, review.title, review.status, review.due_at, review.created_by, review.completed_by, review.completed_at, review.created_at, review.updated_at, COUNT(item.id) AS item_count, SUM(CASE WHEN item.decision = 'pending' THEN 1 ELSE 0 END) AS pending_count FROM access_review_cycles review LEFT JOIN access_review_items item ON item.owner_id = review.owner_id AND item.review_id = review.id WHERE review.owner_id = ? GROUP BY review.id ORDER BY review.created_at DESC, review.id DESC LIMIT 50"
  ).bind(ownerId).all();
  return result.results.map((row) => ({
    ...row,
    item_count: Number(row.item_count ?? 0),
    pending_count: Number(row.pending_count ?? 0)
  }));
}
__name(listAccessReviews, "listAccessReviews");
async function getAccessReview(env, ownerId, actorSubject, reviewId) {
  const actorRole = await requireReviewManager(env, ownerId, actorSubject);
  if (!reviewId || reviewId.length > 80) return null;
  const cycle = await env.DB.prepare(
    "SELECT id, owner_id, title, status, due_at, created_by, completed_by, completed_at, created_at, updated_at FROM access_review_cycles WHERE id = ? AND owner_id = ? LIMIT 1"
  ).bind(reviewId, ownerId).first();
  if (!cycle) return null;
  const [items, events] = await Promise.all([
    env.DB.prepare(
      "SELECT item.id, item.subject_id, item.snapshot_role, item.snapshot_status, item.snapshot_created_at, item.snapshot_joined_at, item.decision, item.decision_role, item.notes, item.reviewed_by, item.reviewed_at, item.created_at, item.updated_at, member.role AS current_role, member.status AS current_status, member.subject_id AS current_subject_id FROM access_review_items item LEFT JOIN organization_memberships member ON member.organization_id = item.owner_id AND member.subject_id = item.subject_id WHERE item.owner_id = ? AND item.review_id = ? ORDER BY CASE item.snapshot_role WHEN 'owner' THEN 0 WHEN 'administrator' THEN 1 WHEN 'operator' THEN 2 ELSE 3 END, item.subject_id"
    ).bind(ownerId, reviewId).all(),
    env.DB.prepare(
      "SELECT id, actor_subject, event_type, target_subject, details_json, created_at FROM access_review_events WHERE owner_id = ? AND review_id = ? ORDER BY created_at DESC, id DESC LIMIT 200"
    ).bind(ownerId, reviewId).all()
  ]);
  const normalizedItems = items.results.map((item) => ({
    ...item,
    member_missing: item.current_subject_id == null,
    changed_since_snapshot: item.current_subject_id != null && (item.current_role !== item.snapshot_role || item.current_status !== item.snapshot_status)
  }));
  const pendingCount = normalizedItems.filter((item) => item.decision === "pending").length;
  return {
    cycle,
    items: normalizedItems,
    events: events.results.map((event) => ({ ...event, details: parseDetails(event.details_json) })),
    item_count: normalizedItems.length,
    pending_count: pendingCount,
    drift_count: normalizedItems.filter((item) => item.member_missing || item.changed_since_snapshot).length,
    can_complete: actorRole === "owner" && cycle.status === "in_progress" && pendingCount === 0
  };
}
__name(getAccessReview, "getAccessReview");
async function createAccessReview(env, ownerId, actorSubject, input) {
  await requireReviewManager(env, ownerId, actorSubject);
  const title = input.title.trim();
  if (!title || title.length > 160) throw new Error("access_review_title_invalid");
  let dueAt = null;
  if (input.dueAt) {
    const parsed = new Date(input.dueAt);
    if (!Number.isFinite(parsed.getTime())) throw new Error("access_review_due_date_invalid");
    dueAt = parsed.toISOString();
  }
  const members = await env.DB.prepare(
    "SELECT subject_id, role, status, created_at, joined_at FROM organization_memberships WHERE organization_id = ? AND status IN ('active','suspended','invited') ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'administrator' THEN 1 WHEN 'operator' THEN 2 ELSE 3 END, subject_id LIMIT 501"
  ).bind(ownerId).all();
  if (!members.results.length) throw new Error("access_review_no_members");
  if (members.results.length > 500) throw new Error("access_review_member_limit_exceeded");
  const reviewId = crypto.randomUUID();
  const statements = [
    env.DB.prepare(
      "INSERT INTO access_review_cycles (id, owner_id, title, status, due_at, created_by) VALUES (?, ?, ?, 'in_progress', ?, ?)"
    ).bind(reviewId, ownerId, title, dueAt, actorSubject),
    ...members.results.map((member) => env.DB.prepare(
      "INSERT INTO access_review_items (id, owner_id, review_id, subject_id, snapshot_role, snapshot_status, snapshot_created_at, snapshot_joined_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      crypto.randomUUID(),
      ownerId,
      reviewId,
      member.subject_id,
      member.role,
      member.status,
      member.created_at,
      member.joined_at
    )),
    env.DB.prepare(
      "INSERT INTO access_review_events (id, owner_id, review_id, actor_subject, event_type, details_json) VALUES (?, ?, ?, ?, 'access_review.created', ?)"
    ).bind(crypto.randomUUID(), ownerId, reviewId, actorSubject, JSON.stringify({
      title,
      due_at: dueAt,
      snapshot_member_count: members.results.length
    }))
  ];
  await env.DB.batch(statements);
  const result = await getAccessReview(env, ownerId, actorSubject, reviewId);
  if (!result) throw new Error("access_review_create_failed");
  return result;
}
__name(createAccessReview, "createAccessReview");
async function recordAccessReviewDecision(env, ownerId, actorSubject, reviewId, itemId, input) {
  await requireReviewManager(env, ownerId, actorSubject);
  if (!reviewId || reviewId.length > 80 || !itemId || itemId.length > 80 || !["retain", "revoke", "change_role", "follow_up"].includes(input.decision)) {
    throw new Error("access_review_decision_invalid");
  }
  const decisionRole = input.decision === "change_role" ? input.decisionRole : null;
  if (input.decision === "change_role" && !isReviewRole(decisionRole)) {
    throw new Error("access_review_decision_role_invalid");
  }
  if (input.decision !== "change_role" && input.decisionRole != null) {
    throw new Error("access_review_decision_role_invalid");
  }
  const notes = String(input.notes ?? "").trim();
  if (notes.length > 1e3) throw new Error("access_review_notes_invalid");
  const results = await env.DB.batch([
    env.DB.prepare(
      "UPDATE access_review_items SET decision = ?, decision_role = ?, notes = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND review_id = ? AND EXISTS (SELECT 1 FROM access_review_cycles review WHERE review.id = access_review_items.review_id AND review.owner_id = access_review_items.owner_id AND review.status = 'in_progress')"
    ).bind(input.decision, decisionRole ?? null, notes, actorSubject, itemId, ownerId, reviewId),
    env.DB.prepare(
      "INSERT INTO access_review_events (id, owner_id, review_id, actor_subject, event_type, target_subject, details_json) SELECT ?, ?, ?, ?, 'access_review.decision_recorded', subject_id, ? FROM access_review_items WHERE id = ? AND owner_id = ? AND review_id = ? AND changes() = 1"
    ).bind(
      crypto.randomUUID(),
      ownerId,
      reviewId,
      actorSubject,
      JSON.stringify({ decision: input.decision, decision_role: decisionRole, notes }),
      itemId,
      ownerId,
      reviewId
    )
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) !== 1 || Number(results[1]?.meta?.changes ?? 0) !== 1) {
    throw new Error("access_review_item_not_found_or_closed");
  }
  return true;
}
__name(recordAccessReviewDecision, "recordAccessReviewDecision");
async function completeAccessReview(env, ownerId, actorSubject, reviewId) {
  await requireReviewManager(env, ownerId, actorSubject, true);
  if (!reviewId || reviewId.length > 80) throw new Error("access_review_not_found");
  const results = await env.DB.batch([
    env.DB.prepare(
      "UPDATE access_review_cycles SET status = 'completed', completed_by = ?, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = 'in_progress' AND NOT EXISTS (SELECT 1 FROM access_review_items item WHERE item.owner_id = access_review_cycles.owner_id AND item.review_id = access_review_cycles.id AND item.decision = 'pending') AND EXISTS (SELECT 1 FROM organization_memberships owner WHERE owner.organization_id = access_review_cycles.owner_id AND owner.subject_id = ? AND owner.role = 'owner' AND owner.status = 'active')"
    ).bind(actorSubject, reviewId, ownerId, actorSubject),
    env.DB.prepare(
      "INSERT INTO access_review_events (id, owner_id, review_id, actor_subject, event_type, details_json) SELECT ?, ?, ?, ?, 'access_review.completed', ? WHERE changes() = 1"
    ).bind(crypto.randomUUID(), ownerId, reviewId, actorSubject, JSON.stringify({ status: "completed" }))
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) !== 1 || Number(results[1]?.meta?.changes ?? 0) !== 1) {
    throw new Error("access_review_incomplete_or_not_found");
  }
  return true;
}
__name(completeAccessReview, "completeAccessReview");

// src/operations/notification-service.ts
async function createApprovalNotifications(env, input) {
  const preferences = await env.DB.prepare(
    "SELECT in_app_approvals FROM admin_notification_preferences WHERE owner_id = ?"
  ).bind(input.ownerId).first();
  if (Number(preferences?.in_app_approvals ?? 1) !== 1) return 0;
  const recipients = await env.DB.prepare(
    "SELECT m.subject_id FROM organization_memberships m JOIN organizations o ON o.id = m.organization_id WHERE m.organization_id = ? AND m.role = 'owner' AND m.status = 'active' AND o.status = 'active' AND m.subject_id <> ? ORDER BY m.subject_id LIMIT 50"
  ).bind(input.ownerId, input.requesterSubject).all();
  const statements = recipients.results.flatMap((recipient) => {
    const notificationId = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const dedupeKey = "approval:" + input.approvalId;
    const details = JSON.stringify({
      approval_id: input.approvalId,
      action: input.action,
      target_type: input.targetType,
      target_id: input.targetId
    });
    return [
      env.DB.prepare(
        "INSERT OR IGNORE INTO in_app_notifications (id, owner_id, recipient_subject, category, event_type, title, message, target_type, target_id, dedupe_key) VALUES (?, ?, ?, 'approvals', 'approval.requested', 'Owner approval requested', ?, 'approval', ?, ?)"
      ).bind(
        notificationId,
        input.ownerId,
        recipient.subject_id,
        input.action + " \xB7 " + input.targetType + ": " + input.targetId,
        input.approvalId,
        dedupeKey
      ),
      env.DB.prepare(
        "INSERT INTO in_app_notification_events (id, owner_id, notification_id, actor_subject, event_type, details_json) SELECT ?, ?, ?, ?, 'created', ? WHERE changes() = 1"
      ).bind(eventId, input.ownerId, notificationId, input.requesterSubject, details)
    ];
  });
  if (!statements.length) return 0;
  const results = await env.DB.batch(statements);
  return results.reduce((count2, result, index) => index % 2 === 0 ? count2 + Number(result.meta?.changes ?? 0) : count2, 0);
}
__name(createApprovalNotifications, "createApprovalNotifications");
async function listInAppNotifications(env, ownerId, recipientSubject) {
  const [rows, unread] = await Promise.all([
    env.DB.prepare(
      "SELECT id, category, event_type, title, message, target_type, target_id, created_at, read_at FROM in_app_notifications WHERE owner_id = ? AND recipient_subject = ? AND archived_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 100"
    ).bind(ownerId, recipientSubject).all(),
    env.DB.prepare(
      "SELECT COUNT(*) AS total FROM in_app_notifications WHERE owner_id = ? AND recipient_subject = ? AND archived_at IS NULL AND read_at IS NULL"
    ).bind(ownerId, recipientSubject).first()
  ]);
  return { notifications: rows.results, unread_count: Number(unread?.total ?? 0) };
}
__name(listInAppNotifications, "listInAppNotifications");
async function markInAppNotificationRead(env, ownerId, recipientSubject, notificationId) {
  const results = await env.DB.batch([
    env.DB.prepare(
      "UPDATE in_app_notifications SET read_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND recipient_subject = ? AND archived_at IS NULL AND read_at IS NULL"
    ).bind(notificationId, ownerId, recipientSubject),
    env.DB.prepare(
      "INSERT INTO in_app_notification_events (id, owner_id, notification_id, actor_subject, event_type, details_json) SELECT ?, ?, id, ?, 'read', '{}' FROM in_app_notifications WHERE id = ? AND owner_id = ? AND recipient_subject = ? AND read_at IS NOT NULL AND changes() = 1"
    ).bind(crypto.randomUUID(), ownerId, recipientSubject, notificationId, ownerId, recipientSubject)
  ]);
  return Number(results[0]?.meta?.changes ?? 0) === 1;
}
__name(markInAppNotificationRead, "markInAppNotificationRead");
async function markAllInAppNotificationsRead(env, ownerId, recipientSubject) {
  const results = await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO in_app_notification_events (id, owner_id, notification_id, actor_subject, event_type, details_json) SELECT lower(hex(randomblob(16))), owner_id, id, ?, 'read_all', '{}' FROM in_app_notifications WHERE owner_id = ? AND recipient_subject = ? AND archived_at IS NULL AND read_at IS NULL"
    ).bind(recipientSubject, ownerId, recipientSubject),
    env.DB.prepare(
      "UPDATE in_app_notifications SET read_at = CURRENT_TIMESTAMP WHERE owner_id = ? AND recipient_subject = ? AND archived_at IS NULL AND read_at IS NULL"
    ).bind(ownerId, recipientSubject)
  ]);
  return Number(results[1]?.meta?.changes ?? 0);
}
__name(markAllInAppNotificationsRead, "markAllInAppNotificationsRead");
async function createMonitoringIncidentNotifications(env, input) {
  const preferences = await env.DB.prepare(
    "SELECT in_app_security FROM admin_notification_preferences WHERE owner_id = ?"
  ).bind(input.ownerId).first();
  if (Number(preferences?.in_app_security ?? 1) !== 1) return 0;
  const activeIncidents = input.incidents.filter(
    (incident) => incident.status === "open" && (incident.severity === "warning" || incident.severity === "critical")
  );
  if (!activeIncidents.length) return 0;
  const recipients = await env.DB.prepare(
    "SELECT m.subject_id FROM organization_memberships m JOIN organizations o ON o.id = m.organization_id WHERE m.organization_id = ? AND m.role IN ('owner','administrator','operator') AND m.status = 'active' AND o.status = 'active' AND m.subject_id <> ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'administrator' THEN 1 ELSE 2 END, m.subject_id LIMIT 100"
  ).bind(input.ownerId, input.actorSubject).all();
  const statements = activeIncidents.flatMap(
    (incident) => recipients.results.flatMap((recipient) => {
      const notificationId = crypto.randomUUID();
      const eventId = crypto.randomUUID();
      const dedupeKey = "monitoring-incident:" + incident.id + ":opened";
      const details = JSON.stringify({
        incident_id: incident.id,
        issue_code: incident.issue_code,
        severity: incident.severity
      });
      return [
        env.DB.prepare(
          "INSERT OR IGNORE INTO in_app_notifications (id, owner_id, recipient_subject, category, event_type, title, message, target_type, target_id, dedupe_key) VALUES (?, ?, ?, 'incidents', 'monitoring.incident.opened', 'Monitoring incident opened', ?, 'monitoring_incident', ?, ?)"
        ).bind(
          notificationId,
          input.ownerId,
          recipient.subject_id,
          incident.summary.slice(0, 1e3),
          incident.id,
          dedupeKey
        ),
        env.DB.prepare(
          "INSERT INTO in_app_notification_events (id, owner_id, notification_id, actor_subject, event_type, details_json) SELECT ?, ?, ?, ?, 'created', ? WHERE changes() = 1"
        ).bind(eventId, input.ownerId, notificationId, input.actorSubject, details)
      ];
    })
  );
  if (!statements.length) return 0;
  const results = await env.DB.batch(statements);
  return results.reduce((count2, result, index) => index % 2 === 0 ? count2 + Number(result.meta?.changes ?? 0) : count2, 0);
}
__name(createMonitoringIncidentNotifications, "createMonitoringIncidentNotifications");
async function createAnnouncementNotifications(env, input) {
  const preferences = await env.DB.prepare(
    "SELECT in_app_announcements FROM admin_notification_preferences WHERE owner_id = ?"
  ).bind(input.ownerId).first();
  if (Number(preferences?.in_app_announcements ?? 1) !== 1) return 0;
  const recipients = await env.DB.prepare(
    "SELECT m.subject_id FROM organization_memberships m JOIN organizations o ON o.id = m.organization_id WHERE m.organization_id = ? AND m.status = 'active' AND o.status = 'active' AND m.subject_id <> ? ORDER BY m.subject_id LIMIT 200"
  ).bind(input.ownerId, input.actorSubject).all();
  const statements = recipients.results.flatMap((recipient) => {
    const notificationId = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const dedupeKey = "announcement:" + input.announcementId + ":published";
    const details = JSON.stringify({ announcement_id: input.announcementId });
    return [
      env.DB.prepare(
        "INSERT OR IGNORE INTO in_app_notifications (id, owner_id, recipient_subject, category, event_type, title, message, target_type, target_id, dedupe_key) VALUES (?, ?, ?, 'announcements', 'announcement.published', 'Workspace announcement', ?, 'announcement', ?, ?)"
      ).bind(
        notificationId,
        input.ownerId,
        recipient.subject_id,
        (input.title + "\n" + input.body).slice(0, 1e3),
        input.announcementId,
        dedupeKey
      ),
      env.DB.prepare(
        "INSERT INTO in_app_notification_events (id, owner_id, notification_id, actor_subject, event_type, details_json) SELECT ?, ?, ?, ?, 'created', ? WHERE changes() = 1"
      ).bind(eventId, input.ownerId, notificationId, input.actorSubject, details)
    ];
  });
  if (!statements.length) return 0;
  const results = await env.DB.batch(statements);
  return results.reduce((count2, result, index) => index % 2 === 0 ? count2 + Number(result.meta?.changes ?? 0) : count2, 0);
}
__name(createAnnouncementNotifications, "createAnnouncementNotifications");
async function createTaskNotifications(env, input) {
  const preferences = await env.DB.prepare(
    "SELECT in_app_tasks FROM admin_notification_preferences WHERE owner_id = ?"
  ).bind(input.ownerId).first();
  if (Number(preferences?.in_app_tasks ?? 1) !== 1) return 0;
  const recipients = await env.DB.prepare(
    "SELECT m.subject_id FROM organization_memberships m JOIN organizations o ON o.id = m.organization_id WHERE m.organization_id = ? AND m.status = 'active' AND o.status = 'active' AND m.subject_id <> ? ORDER BY m.subject_id LIMIT 200"
  ).bind(input.ownerId, input.actorSubject).all();
  const statements = recipients.results.flatMap((recipient) => {
    const notificationId = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const dedupeKey = "task-event:" + input.taskEventId;
    const details = JSON.stringify({
      task_id: input.taskId,
      task_event_id: input.taskEventId,
      event_type: input.eventType
    });
    return [
      env.DB.prepare(
        "INSERT OR IGNORE INTO in_app_notifications (id, owner_id, recipient_subject, category, event_type, title, message, target_type, target_id, dedupe_key) VALUES (?, ?, ?, 'tasks', ?, ?, ?, 'task', ?, ?)"
      ).bind(
        notificationId,
        input.ownerId,
        recipient.subject_id,
        input.eventType,
        input.eventType === "task.created" ? "Task created" : "Task updated",
        (input.title + " \xB7 " + input.status + " \xB7 " + input.priority).slice(0, 1e3),
        input.taskId,
        dedupeKey
      ),
      env.DB.prepare(
        "INSERT INTO in_app_notification_events (id, owner_id, notification_id, actor_subject, event_type, details_json) SELECT ?, ?, ?, ?, 'created', ? WHERE changes() = 1"
      ).bind(eventId, input.ownerId, notificationId, input.actorSubject, details)
    ];
  });
  if (!statements.length) return 0;
  const results = await env.DB.batch(statements);
  return results.reduce((count2, result, index) => index % 2 === 0 ? count2 + Number(result.meta?.changes ?? 0) : count2, 0);
}
__name(createTaskNotifications, "createTaskNotifications");
async function createAutomationNotifications(env, input) {
  const preferences = await env.DB.prepare(
    "SELECT in_app_automation FROM admin_notification_preferences WHERE owner_id = ?"
  ).bind(input.ownerId).first();
  if (Number(preferences?.in_app_automation ?? 1) !== 1) return 0;
  const recipients = await env.DB.prepare(
    "SELECT m.subject_id FROM organization_memberships m JOIN organizations o ON o.id = m.organization_id WHERE m.organization_id = ? AND m.status = 'active' AND o.status = 'active' AND m.subject_id <> ? ORDER BY m.subject_id LIMIT 200"
  ).bind(input.ownerId, input.actorSubject).all();
  const statements = recipients.results.flatMap((recipient) => {
    const notificationId = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const dedupeKey = "automation:" + input.eventKey;
    const details = JSON.stringify({
      event_type: input.eventType,
      target_type: input.targetType,
      target_id: input.targetId
    });
    return [
      env.DB.prepare(
        "INSERT OR IGNORE INTO in_app_notifications (id, owner_id, recipient_subject, category, event_type, title, message, target_type, target_id, dedupe_key) VALUES (?, ?, ?, 'automation', ?, ?, ?, ?, ?, ?)"
      ).bind(
        notificationId,
        input.ownerId,
        recipient.subject_id,
        input.eventType,
        input.title.slice(0, 160),
        input.message.slice(0, 1e3),
        input.targetType,
        input.targetId,
        dedupeKey
      ),
      env.DB.prepare(
        "INSERT INTO in_app_notification_events (id, owner_id, notification_id, actor_subject, event_type, details_json) SELECT ?, ?, ?, ?, 'created', ? WHERE changes() = 1"
      ).bind(eventId, input.ownerId, notificationId, input.actorSubject, details)
    ];
  });
  if (!statements.length) return 0;
  const results = await env.DB.batch(statements);
  return results.reduce((count2, result, index) => index % 2 === 0 ? count2 + Number(result.meta?.changes ?? 0) : count2, 0);
}
__name(createAutomationNotifications, "createAutomationNotifications");
async function createSecurityEventNotifications(env, input) {
  const preferences = await env.DB.prepare(
    "SELECT in_app_security FROM admin_notification_preferences WHERE owner_id = ?"
  ).bind(input.ownerId).first();
  if (Number(preferences?.in_app_security ?? 1) !== 1) return 0;
  const recipients = await env.DB.prepare(
    "SELECT m.subject_id FROM organization_memberships m JOIN organizations o ON o.id = m.organization_id WHERE m.organization_id = ? AND m.role IN ('owner','administrator') AND m.status = 'active' AND o.status = 'active' AND m.subject_id <> ? ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, m.subject_id LIMIT 50"
  ).bind(input.ownerId, input.actorSubject).all();
  const statements = recipients.results.flatMap((recipient) => {
    const notificationId = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const dedupeKey = "security:" + input.eventKey;
    const details = JSON.stringify({
      event_type: input.eventType,
      target_type: input.targetType,
      target_id: input.targetId
    });
    return [
      env.DB.prepare(
        "INSERT OR IGNORE INTO in_app_notifications (id, owner_id, recipient_subject, category, event_type, title, message, target_type, target_id, dedupe_key) VALUES (?, ?, ?, 'security', ?, ?, ?, ?, ?, ?)"
      ).bind(
        notificationId,
        input.ownerId,
        recipient.subject_id,
        input.eventType,
        input.title.slice(0, 160),
        input.message.slice(0, 1e3),
        input.targetType,
        input.targetId,
        dedupeKey
      ),
      env.DB.prepare(
        "INSERT INTO in_app_notification_events (id, owner_id, notification_id, actor_subject, event_type, details_json) SELECT ?, ?, ?, ?, 'created', ? WHERE changes() = 1"
      ).bind(eventId, input.ownerId, notificationId, input.actorSubject, details)
    ];
  });
  if (!statements.length) return 0;
  const results = await env.DB.batch(statements);
  return results.reduce((count2, result, index) => index % 2 === 0 ? count2 + Number(result.meta?.changes ?? 0) : count2, 0);
}
__name(createSecurityEventNotifications, "createSecurityEventNotifications");
async function createMonitoringIncidentStatusNotifications(env, input) {
  if (input.incident.status === input.previousStatus) return 0;
  if (!["acknowledged", "resolved"].includes(input.incident.status)) return 0;
  if (!["warning", "critical"].includes(input.incident.severity)) return 0;
  const preferences = await env.DB.prepare(
    "SELECT in_app_security FROM admin_notification_preferences WHERE owner_id = ?"
  ).bind(input.ownerId).first();
  if (Number(preferences?.in_app_security ?? 1) !== 1) return 0;
  const recipients = await env.DB.prepare(
    "SELECT m.subject_id FROM organization_memberships m JOIN organizations o ON o.id = m.organization_id WHERE m.organization_id = ? AND m.role IN ('owner','administrator','operator') AND m.status = 'active' AND o.status = 'active' AND m.subject_id <> ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'administrator' THEN 1 ELSE 2 END, m.subject_id LIMIT 100"
  ).bind(input.ownerId, input.actorSubject).all();
  const eventType = input.incident.status === "resolved" ? "monitoring.incident.resolved" : "monitoring.incident.acknowledged";
  const dedupeKey = "monitoring-incident:" + input.incident.id + ":" + input.incident.status;
  const details = JSON.stringify({
    incident_id: input.incident.id,
    issue_code: input.incident.issue_code,
    severity: input.incident.severity,
    from: input.previousStatus,
    to: input.incident.status
  });
  const statements = recipients.results.flatMap((recipient) => {
    const notificationId = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const title = input.incident.status === "resolved" ? "Monitoring incident resolved" : "Monitoring incident acknowledged";
    const message = (input.incident.summary + " \xB7 " + input.incident.status).slice(0, 1e3);
    return [
      env.DB.prepare(
        "INSERT OR IGNORE INTO in_app_notifications (id, owner_id, recipient_subject, category, event_type, title, message, target_type, target_id, dedupe_key) VALUES (?, ?, ?, 'incidents', ?, ?, ?, 'monitoring_incident', ?, ?)"
      ).bind(notificationId, input.ownerId, recipient.subject_id, eventType, title, message, input.incident.id, dedupeKey),
      env.DB.prepare(
        "INSERT INTO in_app_notification_events (id, owner_id, notification_id, actor_subject, event_type, details_json) SELECT ?, ?, ?, ?, 'created', ? WHERE changes() = 1"
      ).bind(eventId, input.ownerId, notificationId, input.actorSubject, details)
    ];
  });
  if (!statements.length) return 0;
  const results = await env.DB.batch(statements);
  return results.reduce((count2, result, index) => index % 2 === 0 ? count2 + Number(result.meta?.changes ?? 0) : count2, 0);
}
__name(createMonitoringIncidentStatusNotifications, "createMonitoringIncidentStatusNotifications");

// src/operations/announcement-service.ts
var getAnnouncement = /* @__PURE__ */ __name(async (env, ownerId, id) => env.DB.prepare(
  "SELECT id, owner_id, title, body, status, created_by, published_by, created_at, updated_at, published_at FROM organization_announcements WHERE id = ? AND owner_id = ?"
).bind(id, ownerId).first(), "getAnnouncement");
var announcementEvent = /* @__PURE__ */ __name((env, ownerId, actorSubject, announcementId, eventType, details) => env.DB.prepare(
  "INSERT INTO organization_announcement_events (id, owner_id, announcement_id, actor_subject, event_type, details_json) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1 AND EXISTS (SELECT 1 FROM organization_announcements WHERE id = ? AND owner_id = ?)"
).bind(
  crypto.randomUUID(),
  ownerId,
  announcementId,
  actorSubject,
  eventType,
  JSON.stringify(details),
  announcementId,
  ownerId
), "announcementEvent");
async function listAnnouncements(env, ownerId, includeDrafts) {
  const result = await env.DB.prepare(
    "SELECT id, owner_id, title, body, status, created_by, published_by, created_at, updated_at, published_at FROM organization_announcements WHERE owner_id = ? AND (status = 'published' OR ? = 1) ORDER BY CASE status WHEN 'published' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, COALESCE(published_at, updated_at) DESC, id DESC LIMIT 100"
  ).bind(ownerId, includeDrafts ? 1 : 0).all();
  return result.results;
}
__name(listAnnouncements, "listAnnouncements");
async function createAnnouncement(env, ownerId, actorSubject, title, body) {
  const cleanTitle = title.trim().slice(0, 160);
  const cleanBody = body.trim().slice(0, 4e3);
  if (!cleanTitle || !cleanBody) throw new Error("announcement_invalid");
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO organization_announcements (id, owner_id, title, body, status, created_by) VALUES (?, ?, ?, ?, 'draft', ?)"
    ).bind(id, ownerId, cleanTitle, cleanBody, actorSubject),
    announcementEvent(env, ownerId, actorSubject, id, "created", { title: cleanTitle })
  ]);
  const created = await getAnnouncement(env, ownerId, id);
  if (!created) throw new Error("announcement_create_failed");
  return created;
}
__name(createAnnouncement, "createAnnouncement");
async function updateAnnouncement(env, ownerId, actorSubject, id, title, body) {
  const cleanTitle = title.trim().slice(0, 160);
  const cleanBody = body.trim().slice(0, 4e3);
  if (!cleanTitle || !cleanBody) throw new Error("announcement_invalid");
  const result = await env.DB.batch([
    env.DB.prepare(
      "UPDATE organization_announcements SET title = ?, body = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = 'draft'"
    ).bind(cleanTitle, cleanBody, id, ownerId),
    announcementEvent(env, ownerId, actorSubject, id, "updated", { title: cleanTitle })
  ]);
  if (Number(result[0]?.meta?.changes ?? 0) !== 1) return null;
  return await getAnnouncement(env, ownerId, id);
}
__name(updateAnnouncement, "updateAnnouncement");
async function publishAnnouncement(env, ownerId, actorSubject, id) {
  const result = await env.DB.batch([
    env.DB.prepare(
      "UPDATE organization_announcements SET status = 'published', published_by = ?, published_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status = 'draft'"
    ).bind(actorSubject, id, ownerId),
    announcementEvent(env, ownerId, actorSubject, id, "published", {})
  ]);
  if (Number(result[0]?.meta?.changes ?? 0) !== 1) return null;
  return await getAnnouncement(env, ownerId, id);
}
__name(publishAnnouncement, "publishAnnouncement");
async function archiveAnnouncement(env, ownerId, actorSubject, id) {
  const result = await env.DB.batch([
    env.DB.prepare(
      "UPDATE organization_announcements SET status = 'archived', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND status IN ('draft','published')"
    ).bind(id, ownerId),
    announcementEvent(env, ownerId, actorSubject, id, "archived", {})
  ]);
  if (Number(result[0]?.meta?.changes ?? 0) !== 1) return null;
  return await getAnnouncement(env, ownerId, id);
}
__name(archiveAnnouncement, "archiveAnnouncement");
async function listAnnouncementEvents(env, ownerId, announcementId) {
  const result = await env.DB.prepare(
    "SELECT id, announcement_id, actor_subject, event_type, details_json, created_at FROM organization_announcement_events WHERE owner_id = ? AND announcement_id = ? ORDER BY created_at DESC, id DESC LIMIT 100"
  ).bind(ownerId, announcementId).all();
  return result.results.map((row) => {
    let details = {};
    try {
      details = JSON.parse(String(row.details_json ?? "{}"));
    } catch {
      details = {};
    }
    return { ...row, details };
  });
}
__name(listAnnouncementEvents, "listAnnouncementEvents");

// src/security/rate-limit.ts
var classifyMutationRoute = /* @__PURE__ */ __name((path) => {
  if (/\/(?:credential|verify)(?:\/|$)/.test(path)) return { routeKey: "credential", limit: 8 };
  if (/\/approvals?(?:\/|$)/.test(path)) return { routeKey: "approval", limit: 20 };
  if (/\/admin(?:\/|$)/.test(path)) return { routeKey: "administration", limit: 30 };
  if (/\/mcp(?:\/|$)/.test(path)) return { routeKey: "mcp_registry", limit: 20 };
  if (/\/tasks?(?:\/|$)/.test(path)) return { routeKey: "task", limit: 60 };
  return { routeKey: "mutation", limit: 60 };
}, "classifyMutationRoute");
async function enforceApiRateLimit(env, ownerId, path, now = Date.now()) {
  const policy = classifyMutationRoute(path);
  const windowStart = Math.floor(now / 6e4) * 60;
  const row = await env.DB.prepare(
    "INSERT INTO api_rate_limit_buckets (owner_id, route_key, window_start, request_count) VALUES (?, ?, ?, 1) ON CONFLICT(owner_id, route_key, window_start) DO UPDATE SET request_count = request_count + 1, updated_at = CURRENT_TIMESTAMP RETURNING request_count"
  ).bind(ownerId, policy.routeKey, windowStart).first();
  const count2 = Number(row?.request_count ?? policy.limit + 1);
  return {
    allowed: count2 <= policy.limit,
    limit: policy.limit,
    remaining: Math.max(0, policy.limit - count2),
    retryAfterSeconds: Math.max(1, 60 - Math.floor(now / 1e3 % 60)),
    routeKey: policy.routeKey
  };
}
__name(enforceApiRateLimit, "enforceApiRateLimit");

// src/operations/backup-v2-validation.ts
var BACKUP_V2_FORMAT = "xuq-central-command-center-backup";
var BACKUP_V2_VERSION = 2;
var BACKUP_V2_MAX_BYTES = 5 * 1024 * 1024;
var BACKUP_V2_MAX_DATASETS = 40;
var BACKUP_V2_MAX_RECORDS = 2e4;
var BACKUP_V2_MAX_RESTORE_RECORDS = 900;
var BACKUP_V2_RESTORE_INSERT_CHUNK_SIZE = 60;
var BACKUP_V2_MAX_DEPTH = 16;
var BACKUP_V2_MAX_STRING_LENGTH = 1e5;
var ENVELOPE_KEYS = /* @__PURE__ */ new Set(["format", "version", "created_at", "source_app", "schema_version", "manifest", "datasets", "excluded", "compatibility"]);
var MANIFEST_ENTRY_KEYS = /* @__PURE__ */ new Set(["record_count", "byte_count", "sha256"]);
var COMPATIBILITY_KEYS = /* @__PURE__ */ new Set(["minimum_schema_version", "maximum_schema_version"]);
var PORTABLE_DATASETS = /* @__PURE__ */ new Set([
  // Conservative data-only allowlist. Provider connections, executable
  // definitions, collaboration identities, approvals, histories and policies
  // remain excluded until they have separately reviewed restore contracts.
  "projects",
  "shortcuts",
  "tasks",
  "agent_profiles",
  "knowledge_documents",
  "task_templates",
  "admin_account_profiles",
  "admin_preferences",
  "admin_notification_preferences"
]);
var DATASET_FIELDS = {
  projects: /* @__PURE__ */ new Set(["id", "name", "description", "notes", "icon", "color", "sort_order", "kind", "parent_id", "status"]),
  shortcuts: /* @__PURE__ */ new Set(["id", "project_id", "title", "url", "category", "description", "favorite", "sort_order", "environment", "provider"]),
  tasks: /* @__PURE__ */ new Set(["id", "workspace_id", "title", "description", "priority", "due_at", "sort_order", "status"]),
  agent_profiles: /* @__PURE__ */ new Set(["id", "display_name", "role", "description", "agent_type", "status", "provider_key", "model_key", "capabilities_json", "operating_mode"]),
  knowledge_documents: /* @__PURE__ */ new Set(["id", "title", "description", "content", "source_type", "source_url", "status", "tags_json", "current_version"]),
  task_templates: /* @__PURE__ */ new Set(["id", "title", "description", "priority", "due_offset_days"]),
  admin_account_profiles: /* @__PURE__ */ new Set(["organization_display_name", "contact_label", "timezone"]),
  admin_preferences: /* @__PURE__ */ new Set(["theme", "density", "date_format", "default_landing_view"]),
  admin_notification_preferences: /* @__PURE__ */ new Set(["in_app_tasks", "in_app_approvals", "in_app_security", "in_app_automation"])
};
var DATASET_ENUMS = {
  projects: { kind: /* @__PURE__ */ new Set(["business", "project", "system"]), status: /* @__PURE__ */ new Set(["active", "paused", "archived"]) },
  shortcuts: { environment: /* @__PURE__ */ new Set(["production", "staging", "development", "administration", "documentation", "other"]) },
  tasks: { priority: /* @__PURE__ */ new Set(["low", "normal", "high", "urgent"]), status: /* @__PURE__ */ new Set(["inbox"]) },
  agent_profiles: { agent_type: /* @__PURE__ */ new Set(["ai", "human", "system"]), status: /* @__PURE__ */ new Set(["draft"]), operating_mode: /* @__PURE__ */ new Set(["manual_only"]) },
  knowledge_documents: { source_type: /* @__PURE__ */ new Set(["note", "link"]), status: /* @__PURE__ */ new Set(["draft"]) },
  task_templates: { priority: /* @__PURE__ */ new Set(["low", "normal", "high", "urgent"]) },
  admin_preferences: {
    theme: /* @__PURE__ */ new Set(["system", "dark", "light"]),
    density: /* @__PURE__ */ new Set(["comfortable", "compact"]),
    date_format: /* @__PURE__ */ new Set(["YYYY-MM-DD", "DD/MM/YYYY", "MM/DD/YYYY"]),
    default_landing_view: /* @__PURE__ */ new Set(["all", "favorites", "recent"])
  }
};
var DATASET_REQUIRED = {
  projects: /* @__PURE__ */ new Set(["id", "name"]),
  shortcuts: /* @__PURE__ */ new Set(["id", "project_id", "title", "url"]),
  tasks: /* @__PURE__ */ new Set(["id", "title", "status"]),
  agent_profiles: /* @__PURE__ */ new Set(["id", "display_name", "role", "status", "operating_mode"]),
  knowledge_documents: /* @__PURE__ */ new Set(["id", "title", "content", "status", "current_version"]),
  task_templates: /* @__PURE__ */ new Set(["id", "title", "priority"]),
  admin_account_profiles: /* @__PURE__ */ new Set(["organization_display_name", "contact_label", "timezone"]),
  admin_preferences: /* @__PURE__ */ new Set(["theme", "density", "date_format", "default_landing_view"]),
  admin_notification_preferences: /* @__PURE__ */ new Set(["in_app_tasks", "in_app_approvals", "in_app_security", "in_app_automation"])
};
var DATASET_STRING_LIMITS = {
  projects: { id: 128, name: 80, description: 4e3, notes: 1e4, icon: 32, color: 16, parent_id: 128 },
  shortcuts: { id: 128, project_id: 128, title: 80, url: 2048, category: 80, description: 2e3, provider: 80 },
  tasks: { id: 128, workspace_id: 128, title: 120, description: 4e3, due_at: 40 },
  agent_profiles: { id: 128, display_name: 100, role: 80, description: 2e3, provider_key: 80, model_key: 120, capabilities_json: 4096 },
  knowledge_documents: { id: 128, title: 160, description: 2e3, content: 5e4, source_url: 2048, tags_json: 4096 },
  task_templates: { id: 128, title: 120, description: 4e3 },
  admin_account_profiles: { organization_display_name: 120, contact_label: 120, timezone: 80 }
};
function validateDatasetRecord(dataset, row) {
  const fields = DATASET_FIELDS[dataset];
  const required = DATASET_REQUIRED[dataset];
  if (Object.keys(row).some((key) => FORBIDDEN_KEY.test(key) || key.toLowerCase() === "owner_id")) return "backup_forbidden_field";
  if (!fields || !required || Object.keys(row).some((key) => !fields.has(key)) || [...required].some((key) => !(key in row))) return "backup_record_fields_invalid";
  for (const [key, value] of Object.entries(row)) {
    const limit = DATASET_STRING_LIMITS[dataset]?.[key];
    if (limit !== void 0 && value !== null && (typeof value !== "string" || value.length > limit)) return "backup_record_value_invalid";
    if (typeof value === "string" && FORBIDDEN_VALUE.test(value)) return "backup_forbidden_value";
    const allowed = DATASET_ENUMS[dataset]?.[key];
    if (allowed && (typeof value !== "string" || !allowed.has(value))) return "backup_record_state_unsafe";
    if (["sort_order", "favorite", "current_version", "due_offset_days", "in_app_tasks", "in_app_approvals", "in_app_security", "in_app_automation"].includes(key)) {
      if (value === null && key === "due_offset_days") continue;
      if (typeof value !== "number" || !Number.isSafeInteger(value)) return "backup_record_value_invalid";
    }
    if (["id", "project_id", "workspace_id", "parent_id"].includes(key) && value !== null && (typeof value !== "string" || value.length < 1 || value.length > 128)) return "backup_record_value_invalid";
  }
  if (dataset === "shortcuts") {
    try {
      const url = new URL(String(row.url));
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return "backup_record_value_invalid";
    } catch {
      return "backup_record_value_invalid";
    }
    if (typeof row.favorite === "number" && ![0, 1].includes(row.favorite)) return "backup_record_value_invalid";
  }
  if (dataset === "tasks" && row.status !== "inbox") return "backup_record_state_unsafe";
  if (dataset === "agent_profiles" && (row.status !== "draft" || row.operating_mode !== "manual_only")) return "backup_record_state_unsafe";
  if (dataset === "agent_profiles") {
    if (row.provider_key !== void 0 && row.provider_key !== null && (typeof row.provider_key !== "string" || !/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(row.provider_key))) return "backup_record_value_invalid";
    if (row.model_key !== void 0 && row.model_key !== null && (typeof row.model_key !== "string" || !/^[a-z0-9][a-z0-9._:/-]{0,99}$/i.test(row.model_key))) return "backup_record_value_invalid";
  }
  if (dataset === "knowledge_documents" && (row.status !== "draft" || row.current_version !== 1)) return "backup_record_state_unsafe";
  if (dataset === "task_templates" && row.due_offset_days !== void 0 && row.due_offset_days !== null && (Number(row.due_offset_days) < 0 || Number(row.due_offset_days) > 365)) return "backup_record_value_invalid";
  if (dataset === "admin_notification_preferences" && Object.values(row).some((value) => typeof value !== "number" || ![0, 1].includes(value))) return "backup_record_value_invalid";
  if (dataset === "admin_account_profiles") {
    try {
      new Intl.DateTimeFormat("en", { timeZone: String(row.timezone) });
    } catch {
      return "backup_record_value_invalid";
    }
  }
  for (const key of ["capabilities_json", "tags_json"]) {
    if (row[key] !== void 0) {
      if (typeof row[key] !== "string") return "backup_record_value_invalid";
      try {
        const parsed = JSON.parse(row[key]);
        const maxItems = key === "capabilities_json" ? 20 : 20;
        const maxItemLength = key === "capabilities_json" ? 120 : 40;
        if (!Array.isArray(parsed) || parsed.length > maxItems || parsed.some((item) => typeof item !== "string" || item.length > maxItemLength || FORBIDDEN_VALUE.test(item))) {
          return "backup_record_value_invalid";
        }
      } catch {
        return "backup_record_value_invalid";
      }
    }
  }
  if (dataset === "knowledge_documents" && row.source_url !== void 0 && row.source_url !== null) {
    try {
      const url = new URL(String(row.source_url));
      if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return "backup_record_value_invalid";
    } catch {
      return "backup_record_value_invalid";
    }
  }
  if (dataset === "knowledge_documents" && row.source_type === "link" && (typeof row.source_url !== "string" || row.source_url.length === 0)) return "backup_record_value_invalid";
  return null;
}
__name(validateDatasetRecord, "validateDatasetRecord");
function validateDatasetRelationships(datasets) {
  const errors = [];
  const projects = datasets.projects ?? [];
  const projectIds = /* @__PURE__ */ new Set();
  for (const row of projects) {
    const id = String(row.id);
    if (projectIds.has(id)) errors.push("backup_duplicate_id:projects");
    projectIds.add(id);
  }
  const parentMap = /* @__PURE__ */ new Map();
  for (const row of projects) {
    if (typeof row.parent_id !== "string" || row.parent_id.length === 0) continue;
    if (!projectIds.has(row.parent_id)) errors.push("backup_reference_missing:projects.parent_id");
    else if (row.parent_id === row.id) errors.push("backup_hierarchy_cycle:projects");
    else parentMap.set(String(row.id), row.parent_id);
  }
  for (const start of parentMap.keys()) {
    const seen = /* @__PURE__ */ new Set();
    let current = start;
    while (current && parentMap.has(current)) {
      if (seen.has(current)) {
        errors.push("backup_hierarchy_cycle:projects");
        break;
      }
      seen.add(current);
      current = parentMap.get(current);
    }
  }
  const shortcutIds = /* @__PURE__ */ new Set();
  for (const row of datasets.shortcuts ?? []) {
    const id = String(row.id);
    if (shortcutIds.has(id)) errors.push("backup_duplicate_id:shortcuts");
    shortcutIds.add(id);
    if (!projectIds.has(String(row.project_id))) errors.push("backup_reference_missing:shortcuts.project_id");
  }
  const taskIds = /* @__PURE__ */ new Set();
  for (const row of datasets.tasks ?? []) {
    const id = String(row.id);
    if (taskIds.has(id)) errors.push("backup_duplicate_id:tasks");
    taskIds.add(id);
    if (row.workspace_id !== null && row.workspace_id !== void 0 && !projectIds.has(String(row.workspace_id))) errors.push("backup_reference_missing:tasks.workspace_id");
  }
  for (const dataset of ["agent_profiles", "knowledge_documents", "task_templates", "admin_account_profiles", "admin_preferences", "admin_notification_preferences"]) {
    const ids = /* @__PURE__ */ new Set();
    for (const row of datasets[dataset] ?? []) {
      const key = typeof row.id === "string" ? row.id : JSON.stringify(row);
      if (ids.has(key)) errors.push("backup_duplicate_id:" + dataset);
      ids.add(key);
    }
  }
  return [...new Set(errors)];
}
__name(validateDatasetRelationships, "validateDatasetRelationships");
var FORBIDDEN_KEY = /(?:secret|token|password|passwd|ciphertext|private[_-]?key|credential|session|cookie|authorization|access[_-]?key|refresh[_-]?token|api[_-]?key)/i;
var FORBIDDEN_VALUE = /(?:-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b|\bxox[baprs]-[A-Za-z0-9-]{10,}\b|\bAKIA[0-9A-Z]{16}\b|\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b|\bBearer\s+[A-Za-z0-9._~+/-]{16,}|\b(?:api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*[^\s,;]{8,})/i;
function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
__name(isRecord, "isRecord");
function canonicalize(value, depth = 0) {
  if (depth > BACKUP_V2_MAX_DEPTH) throw new Error("backup_nesting_too_deep");
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    if (typeof value === "string" && value.length > BACKUP_V2_MAX_STRING_LENGTH) {
      throw new Error("backup_string_too_long");
    }
    return JSON.stringify(value) ?? "null";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("backup_number_invalid");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalize(item, depth + 1)).join(",") + "]";
  }
  if (!isRecord(value)) throw new Error("backup_value_invalid");
  const keys = Object.keys(value).sort();
  return "{" + keys.map((key) => {
    if (FORBIDDEN_KEY.test(key) || key.toLowerCase() === "owner_id") {
      throw new Error("backup_forbidden_field");
    }
    return JSON.stringify(key) + ":" + canonicalize(value[key], depth + 1);
  }).join(",") + "}";
}
__name(canonicalize, "canonicalize");
async function sha256Hex4(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
__name(sha256Hex4, "sha256Hex");
async function fingerprintBackupV2Envelope(value) {
  return await sha256Hex4(canonicalize(value));
}
__name(fingerprintBackupV2Envelope, "fingerprintBackupV2Envelope");
async function createBackupV2ManifestEntry(rows) {
  const canonical = canonicalize(rows);
  return {
    record_count: rows.length,
    byte_count: new TextEncoder().encode(canonical).byteLength,
    sha256: await sha256Hex4(canonical)
  };
}
__name(createBackupV2ManifestEntry, "createBackupV2ManifestEntry");
function isNonNegativeSafeInteger(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
__name(isNonNegativeSafeInteger, "isNonNegativeSafeInteger");
async function validateBackupV2Envelope(value) {
  const errors = [];
  let recordCount = 0;
  let canonicalByteCount = 0;
  let datasetCount = 0;
  if (!isRecord(value)) {
    return { valid: false, errors: ["backup_envelope_invalid"], recordCount, datasetCount, canonicalByteCount };
  }
  if (Object.keys(value).some((key) => !ENVELOPE_KEYS.has(key)) || Object.keys(value).length !== ENVELOPE_KEYS.size) errors.push("backup_envelope_fields_invalid");
  if (value.format !== BACKUP_V2_FORMAT) errors.push("backup_format_unsupported");
  if (value.version !== BACKUP_V2_VERSION) errors.push("backup_version_unsupported");
  if (value.source_app !== "X\xFBQ Central Command Center") errors.push("backup_source_invalid");
  if (typeof value.created_at !== "string" || !Number.isFinite(Date.parse(value.created_at))) errors.push("backup_created_at_invalid");
  if (!isNonNegativeSafeInteger(value.schema_version)) errors.push("backup_schema_version_invalid");
  const compatibility = value.compatibility;
  if (!isRecord(compatibility) || Object.keys(compatibility).some((key) => !COMPATIBILITY_KEYS.has(key)) || Object.keys(compatibility).length !== COMPATIBILITY_KEYS.size || !isNonNegativeSafeInteger(compatibility.minimum_schema_version) || !isNonNegativeSafeInteger(compatibility.maximum_schema_version) || compatibility.minimum_schema_version > compatibility.maximum_schema_version) {
    errors.push("backup_compatibility_invalid");
  } else if (isNonNegativeSafeInteger(value.schema_version) && (value.schema_version < compatibility.minimum_schema_version || value.schema_version > compatibility.maximum_schema_version)) {
    errors.push("backup_schema_outside_compatibility");
  }
  if (!isRecord(value.datasets) || !isRecord(value.manifest)) {
    errors.push("backup_datasets_or_manifest_invalid");
    return { valid: false, errors, recordCount, datasetCount, canonicalByteCount };
  }
  const datasetNames = Object.keys(value.datasets);
  datasetCount = datasetNames.length;
  if (datasetCount === 0 || datasetCount > BACKUP_V2_MAX_DATASETS) errors.push("backup_dataset_limit_exceeded");
  if (Object.keys(value.manifest).length !== datasetCount) errors.push("backup_manifest_dataset_mismatch");
  for (const name of datasetNames) {
    const rows = value.datasets[name];
    if (Array.isArray(rows)) recordCount += rows.length;
  }
  if (recordCount > BACKUP_V2_MAX_RECORDS) {
    errors.push("backup_record_limit_exceeded");
    return { valid: false, errors, recordCount, datasetCount, canonicalByteCount };
  }
  recordCount = 0;
  for (const name of datasetNames) {
    if (!PORTABLE_DATASETS.has(name)) {
      errors.push("backup_dataset_not_allowlisted:" + name);
      continue;
    }
    const rows = value.datasets[name];
    const manifest = value.manifest[name];
    if (!Array.isArray(rows) || !isRecord(manifest)) {
      errors.push("backup_dataset_shape_invalid:" + name);
      continue;
    }
    recordCount += rows.length;
    if (Object.keys(manifest).some((key) => !MANIFEST_ENTRY_KEYS.has(key)) || Object.keys(manifest).length !== MANIFEST_ENTRY_KEYS.size || !isNonNegativeSafeInteger(manifest.record_count) || !isNonNegativeSafeInteger(manifest.byte_count) || typeof manifest.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(manifest.sha256)) {
      errors.push("backup_manifest_entry_invalid:" + name);
      continue;
    }
    if (manifest.record_count !== rows.length) errors.push("backup_record_count_mismatch:" + name);
    try {
      for (const row of rows) {
        if (!isRecord(row)) throw new Error("backup_record_invalid");
        const recordError = validateDatasetRecord(name, row);
        if (recordError) throw new Error(recordError);
      }
      const canonical = canonicalize(rows);
      const byteCount = new TextEncoder().encode(canonical).byteLength;
      canonicalByteCount += byteCount;
      if (manifest.byte_count !== byteCount) errors.push("backup_byte_count_mismatch:" + name);
      if (await sha256Hex4(canonical) !== manifest.sha256) errors.push("backup_checksum_mismatch:" + name);
    } catch (error) {
      const code = error instanceof Error ? error.message : "backup_dataset_invalid";
      errors.push(code + ":" + name);
    }
  }
  if (recordCount > BACKUP_V2_MAX_RECORDS) errors.push("backup_record_limit_exceeded");
  for (const relationshipError of validateDatasetRelationships(
    Object.fromEntries(Object.entries(value.datasets).filter((entry) => Array.isArray(entry[1])))
  )) errors.push(relationshipError);
  if (!Array.isArray(value.excluded) || value.excluded.some(
    (entry) => !isRecord(entry) || Object.keys(entry).some((key) => key !== "category" && key !== "reason") || Object.keys(entry).length !== 2 || typeof entry.category !== "string" || typeof entry.reason !== "string" || entry.category.length > 120 || entry.reason.length > 500
  )) {
    errors.push("backup_excluded_metadata_invalid");
  }
  try {
    canonicalByteCount = new TextEncoder().encode(canonicalize(value)).byteLength;
    if (canonicalByteCount > BACKUP_V2_MAX_BYTES) errors.push("backup_size_limit_exceeded");
  } catch (error) {
    const code = error instanceof Error ? error.message : "backup_envelope_invalid";
    errors.push(code);
  }
  return {
    valid: errors.length === 0,
    errors,
    recordCount,
    datasetCount,
    canonicalByteCount
  };
}
__name(validateBackupV2Envelope, "validateBackupV2Envelope");
async function createBackupV2RestorePreview(value, targetSchemaVersion = 23) {
  const validation = await validateBackupV2Envelope(value);
  const empty = {
    valid: false,
    source_sha256: null,
    preview_only: true,
    restore_ready: false,
    execution_enabled: false,
    target_schema_version: targetSchemaVersion,
    source_schema_version: null,
    total_records: validation.recordCount,
    restore_capacity: { max_records: BACKUP_V2_MAX_RESTORE_RECORDS, within_limit: false, estimated_batch_statements: 0 },
    dataset_counts: {},
    new_ids_required: {},
    owner_bound_records: {},
    relationships: { project_parent_links: 0, shortcut_project_links: 0, task_workspace_links: 0 },
    excluded: [],
    transformations: [],
    errors: [...validation.errors]
  };
  if (!validation.valid || !isRecord(value) || !isRecord(value.datasets)) return empty;
  const compatibility = value.compatibility;
  if (!isRecord(compatibility) || !isNonNegativeSafeInteger(compatibility.minimum_schema_version) || !isNonNegativeSafeInteger(compatibility.maximum_schema_version) || targetSchemaVersion < compatibility.minimum_schema_version || targetSchemaVersion > compatibility.maximum_schema_version) {
    return { ...empty, errors: ["backup_target_schema_incompatible"] };
  }
  const datasets = value.datasets;
  const datasetCounts = {};
  for (const [name, rows] of Object.entries(datasets)) datasetCounts[name] = rows.length;
  const estimatedBatchStatements = 2 + Object.values(datasetCounts).reduce((total, count2) => total + Math.ceil(count2 / BACKUP_V2_RESTORE_INSERT_CHUNK_SIZE), 0);
  const idDatasets = ["projects", "shortcuts", "tasks", "agent_profiles", "knowledge_documents", "task_templates"];
  const newIdsRequired = {};
  for (const name of idDatasets) newIdsRequired[name] = (datasets[name] ?? []).length;
  const ownerBoundRecords = {
    admin_account_profiles: (datasets.admin_account_profiles ?? []).length,
    admin_preferences: (datasets.admin_preferences ?? []).length,
    admin_notification_preferences: (datasets.admin_notification_preferences ?? []).length
  };
  const preview = {
    ...empty,
    valid: true,
    source_sha256: await fingerprintBackupV2Envelope(value),
    source_schema_version: value.schema_version,
    total_records: validation.recordCount,
    restore_capacity: {
      max_records: BACKUP_V2_MAX_RESTORE_RECORDS,
      within_limit: validation.recordCount <= BACKUP_V2_MAX_RESTORE_RECORDS,
      estimated_batch_statements: estimatedBatchStatements
    },
    dataset_counts: datasetCounts,
    new_ids_required: newIdsRequired,
    owner_bound_records: ownerBoundRecords,
    relationships: {
      project_parent_links: (datasets.projects ?? []).filter((row) => typeof row.parent_id === "string" && row.parent_id.length > 0).length,
      shortcut_project_links: (datasets.shortcuts ?? []).length,
      task_workspace_links: (datasets.tasks ?? []).filter((row) => typeof row.workspace_id === "string" && row.workspace_id.length > 0).length
    },
    excluded: Array.isArray(value.excluded) ? value.excluded : [],
    transformations: [
      "Generate fresh destination IDs for every imported record with an ID.",
      "Bind owner-scoped rows to the authenticated destination owner; never trust owner identifiers from the backup.",
      "Remap project parent, shortcut project, and task workspace relationships through the generated ID map.",
      "Keep tasks in inbox, agents in draft/manual-only, and knowledge documents in draft/version 1.",
      "Keep credentials, provider connections, approvals, memberships, audit history, automation execution, and external MCP execution excluded."
    ],
    errors: []
  };
  return preview;
}
__name(createBackupV2RestorePreview, "createBackupV2RestorePreview");

// src/operations/backup-v2-export.ts
var readRows = /* @__PURE__ */ __name(async (env, sql, ownerId) => {
  const result = await env.DB.prepare(sql).bind(ownerId).all();
  return result.results;
}, "readRows");
var excludedEntry = /* @__PURE__ */ __name((category, count2, reason) => ({
  category,
  reason: count2 > 0 ? `Excluded ${count2} record(s): ${reason}` : reason
}), "excludedEntry");
async function buildBackupV2Envelope(env, ownerId) {
  const [
    projects,
    shortcuts,
    allTasks,
    allAgents,
    allKnowledge,
    taskTemplates,
    accountProfiles,
    preferences,
    notificationPreferences
  ] = await Promise.all([
    readRows(env, "SELECT id, name, description, notes, icon, color, sort_order, kind, parent_id, status FROM projects WHERE owner_id = ? ORDER BY sort_order, id", ownerId),
    readRows(env, "SELECT s.id, s.project_id, s.title, s.url, s.category, s.description, s.favorite, s.sort_order, s.environment, s.provider FROM shortcuts s JOIN projects p ON p.id = s.project_id WHERE p.owner_id = ? ORDER BY s.project_id, s.sort_order, s.id", ownerId),
    readRows(env, "SELECT id, workspace_id, title, description, priority, due_at, sort_order, status FROM tasks WHERE owner_id = ? ORDER BY created_at, id", ownerId),
    readRows(env, "SELECT id, display_name, role, description, agent_type, status, provider_key, model_key, capabilities_json, operating_mode FROM agent_profiles WHERE owner_id = ? ORDER BY display_name, id", ownerId),
    readRows(env, "SELECT id, title, description, content, source_type, source_url, status, tags_json, current_version FROM knowledge_documents WHERE owner_id = ? ORDER BY updated_at, id", ownerId),
    readRows(env, "SELECT id, title, description, priority, due_offset_days FROM task_templates WHERE owner_id = ? ORDER BY created_at, id", ownerId),
    readRows(env, "SELECT organization_display_name, contact_label, timezone FROM admin_account_profiles WHERE owner_id = ?", ownerId),
    readRows(env, "SELECT theme, density, date_format, default_landing_view FROM admin_preferences WHERE owner_id = ?", ownerId),
    readRows(env, "SELECT in_app_tasks, in_app_approvals, in_app_security, in_app_automation FROM admin_notification_preferences WHERE owner_id = ?", ownerId)
  ]);
  const tasks = allTasks.filter((row) => row.status === "inbox");
  const agents = allAgents.filter((row) => row.status === "draft" && row.operating_mode === "manual_only");
  const knowledge = allKnowledge.filter((row) => row.status === "draft" && row.current_version === 1);
  const datasets = {
    projects,
    shortcuts,
    tasks,
    agent_profiles: agents,
    knowledge_documents: knowledge,
    task_templates: taskTemplates,
    admin_account_profiles: accountProfiles.slice(0, 1),
    admin_preferences: preferences.slice(0, 1),
    admin_notification_preferences: notificationPreferences.slice(0, 1)
  };
  const manifest = {};
  for (const [name, rows] of Object.entries(datasets)) {
    manifest[name] = await createBackupV2ManifestEntry(rows);
  }
  const excluded = [
    excludedEntry("task_lifecycle", allTasks.length - tasks.length, "Only inbox tasks are portable; active, completed, and cancelled task state is excluded."),
    excludedEntry("agent_lifecycle", allAgents.length - agents.length, "Only draft/manual-only agent profiles are portable; active profiles and assignments are excluded."),
    excludedEntry("knowledge_lifecycle", allKnowledge.length - knowledge.length, "Only draft version-1 documents are portable; published, archived, and versioned documents are excluded."),
    { category: "provider_credentials", reason: "Credentials, provider connections, and secret references are never exported." },
    { category: "provider_resource_inventory", reason: "Provider connections, synchronized external resource inventory, and credential references are not portable in this backup." },
    { category: "approvals_and_memberships", reason: "Approval decisions, memberships, and access authority are never exported." },
    { category: "collaboration_and_messaging", reason: "AI Office membership/resources, conversations, messages, and collaboration events are not included." },
    { category: "orchestration_and_monitoring", reason: "Central Agent intakes, orchestration plans, analytics snapshots, monitoring incidents, and operational events are not included." },
    { category: "automation_and_mcp", reason: "Executable automation definitions, triggers, credentials, and external MCP configuration are never exported." },
    { category: "audit_and_history", reason: "Append-only events, execution history, and audit records are never exported." }
  ];
  const envelope = {
    format: BACKUP_V2_FORMAT,
    version: BACKUP_V2_VERSION,
    created_at: (/* @__PURE__ */ new Date()).toISOString(),
    source_app: "X\xFBQ Central Command Center",
    schema_version: 23,
    manifest,
    datasets,
    excluded,
    compatibility: { minimum_schema_version: 23, maximum_schema_version: 23 }
  };
  const validation = await validateBackupV2Envelope(envelope);
  if (!validation.valid) {
    throw new Error("backup_export_validation_failed:" + validation.errors.join(","));
  }
  return envelope;
}
__name(buildBackupV2Envelope, "buildBackupV2Envelope");

// src/operations/backup-v2-restore.ts
var rowsFor = /* @__PURE__ */ __name((datasets, name) => datasets[name] ?? [], "rowsFor");
var stringValue = /* @__PURE__ */ __name((row, key, fallback = "") => typeof row[key] === "string" ? row[key] : fallback, "stringValue");
var nullableStringValue = /* @__PURE__ */ __name((row, key) => typeof row[key] === "string" ? row[key] : null, "nullableStringValue");
var numberValue = /* @__PURE__ */ __name((row, key, fallback = 0) => typeof row[key] === "number" && Number.isSafeInteger(row[key]) ? row[key] : fallback, "numberValue");
function appendInsertStatements(env, statements, table, columns, rows, valuesForRow, restoreGate, ignoreConflicts = false) {
  for (let offset = 0; offset < rows.length; offset += BACKUP_V2_RESTORE_INSERT_CHUNK_SIZE) {
    const chunk = rows.slice(offset, offset + BACKUP_V2_RESTORE_INSERT_CHUNK_SIZE);
    const rowSelects = chunk.map(
      () => "SELECT " + columns.map((column) => "? AS " + column).join(", ")
    ).join(" UNION ALL ");
    const sql = `INSERT ${ignoreConflicts ? "OR IGNORE " : ""}INTO ${table} (${columns.join(", ")}) SELECT ${columns.join(", ")} FROM (${rowSelects}) WHERE EXISTS (SELECT 1 FROM backup_restore_receipts WHERE owner_id = ? AND idempotency_key = ? AND source_sha256 = ?)`;
    statements.push(env.DB.prepare(sql).bind(
      ...chunk.flatMap(valuesForRow),
      restoreGate.ownerId,
      restoreGate.idempotencyKey,
      restoreGate.sourceSha256
    ));
  }
}
__name(appendInsertStatements, "appendInsertStatements");
function makeIdMaps(datasets) {
  const maps = {};
  for (const name of ["projects", "shortcuts", "tasks", "agent_profiles", "knowledge_documents", "task_templates"]) {
    const map = /* @__PURE__ */ new Map();
    for (const row of rowsFor(datasets, name)) map.set(String(row.id), crypto.randomUUID());
    maps[name] = map;
  }
  return maps;
}
__name(makeIdMaps, "makeIdMaps");
function remapRequired(map, sourceId, relation) {
  const mapped = typeof sourceId === "string" ? map.get(sourceId) : void 0;
  if (!mapped) throw new Error("backup_restore_reference_missing:" + relation);
  return mapped;
}
__name(remapRequired, "remapRequired");
function buildRestoreStatements(env, ownerId, actorId, idempotencyKey, sourceSha256, datasets, idMaps, result, approval) {
  const statements = [];
  const restoreGate = { ownerId, idempotencyKey, sourceSha256 };
  statements.push(env.DB.prepare(
    "UPDATE action_approvals SET status = 'consumed', consumed_at = ?, consumed_by = ? WHERE id = ? AND owner_id = ? AND requester_id = ? AND approver_id = ? AND action = 'backup.restore' AND target_type = 'backup' AND target_id = ? AND risk_level = 'production' AND environment = 'production' AND status = 'approved' AND consumed_at IS NULL AND expires_at > ? AND EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = ? AND subject_id = ? AND role = 'owner' AND status = 'active')"
  ).bind(
    approval.nowIso,
    actorId,
    approval.id,
    ownerId,
    actorId,
    approval.approverId,
    sourceSha256,
    approval.nowIso,
    ownerId,
    approval.approverId
  ));
  statements.push(env.DB.prepare(
    "INSERT INTO backup_restore_receipts (id, owner_id, idempotency_key, source_sha256, result_json) SELECT ?, ?, ?, ?, ? WHERE changes() = 1 AND EXISTS (SELECT 1 FROM action_approvals WHERE id = ? AND owner_id = ? AND requester_id = ? AND approver_id = ? AND action = 'backup.restore' AND target_type = 'backup' AND target_id = ? AND risk_level = 'production' AND environment = 'production' AND status = 'consumed' AND consumed_by = ? AND consumed_at = ?)"
  ).bind(
    crypto.randomUUID(),
    ownerId,
    idempotencyKey,
    sourceSha256,
    JSON.stringify({ ...result, replayed: false }),
    approval.id,
    ownerId,
    actorId,
    approval.approverId,
    sourceSha256,
    actorId,
    approval.nowIso
  ));
  const projects = idMaps.projects;
  const shortcuts = idMaps.shortcuts;
  const tasks = idMaps.tasks;
  const agents = idMaps.agent_profiles;
  const knowledge = idMaps.knowledge_documents;
  const templates = idMaps.task_templates;
  appendInsertStatements(
    env,
    statements,
    "projects",
    ["id", "owner_id", "name", "description", "notes", "icon", "color", "sort_order", "kind", "parent_id", "status"],
    rowsFor(datasets, "projects"),
    (row) => [
      remapRequired(projects, row.id, "projects.id"),
      ownerId,
      stringValue(row, "name"),
      stringValue(row, "description"),
      stringValue(row, "notes"),
      stringValue(row, "icon", "\u25C7"),
      stringValue(row, "color", "#8b7cf6"),
      numberValue(row, "sort_order"),
      stringValue(row, "kind", "project"),
      row.parent_id === null || row.parent_id === void 0 ? null : remapRequired(projects, row.parent_id, "projects.parent_id"),
      stringValue(row, "status", "active")
    ],
    restoreGate
  );
  appendInsertStatements(
    env,
    statements,
    "shortcuts",
    ["id", "project_id", "title", "url", "category", "description", "favorite", "sort_order", "environment", "provider"],
    rowsFor(datasets, "shortcuts"),
    (row) => [
      remapRequired(shortcuts, row.id, "shortcuts.id"),
      remapRequired(projects, row.project_id, "shortcuts.project_id"),
      stringValue(row, "title"),
      stringValue(row, "url"),
      stringValue(row, "category", "Other"),
      stringValue(row, "description"),
      numberValue(row, "favorite"),
      numberValue(row, "sort_order"),
      stringValue(row, "environment", "other"),
      stringValue(row, "provider")
    ],
    restoreGate
  );
  appendInsertStatements(
    env,
    statements,
    "tasks",
    ["id", "owner_id", "workspace_id", "title", "description", "status", "priority", "due_at", "sort_order"],
    rowsFor(datasets, "tasks"),
    (row) => [
      remapRequired(tasks, row.id, "tasks.id"),
      ownerId,
      row.workspace_id === null || row.workspace_id === void 0 ? null : remapRequired(projects, row.workspace_id, "tasks.workspace_id"),
      stringValue(row, "title"),
      stringValue(row, "description"),
      "inbox",
      stringValue(row, "priority", "normal"),
      nullableStringValue(row, "due_at"),
      numberValue(row, "sort_order")
    ],
    restoreGate
  );
  appendInsertStatements(
    env,
    statements,
    "agent_profiles",
    ["id", "owner_id", "display_name", "role", "description", "agent_type", "status", "provider_key", "model_key", "capabilities_json", "operating_mode"],
    rowsFor(datasets, "agent_profiles"),
    (row) => [
      remapRequired(agents, row.id, "agent_profiles.id"),
      ownerId,
      stringValue(row, "display_name"),
      stringValue(row, "role"),
      stringValue(row, "description"),
      stringValue(row, "agent_type", "ai"),
      "draft",
      nullableStringValue(row, "provider_key"),
      nullableStringValue(row, "model_key"),
      stringValue(row, "capabilities_json", "[]"),
      "manual_only"
    ],
    restoreGate
  );
  appendInsertStatements(
    env,
    statements,
    "knowledge_documents",
    ["id", "owner_id", "title", "description", "content", "source_type", "source_url", "status", "tags_json", "current_version"],
    rowsFor(datasets, "knowledge_documents"),
    (row) => [
      remapRequired(knowledge, row.id, "knowledge_documents.id"),
      ownerId,
      stringValue(row, "title"),
      stringValue(row, "description"),
      stringValue(row, "content"),
      stringValue(row, "source_type", "note"),
      nullableStringValue(row, "source_url"),
      "draft",
      stringValue(row, "tags_json", "[]"),
      1
    ],
    restoreGate
  );
  appendInsertStatements(
    env,
    statements,
    "task_templates",
    ["id", "owner_id", "title", "description", "priority", "due_offset_days", "created_from_task_id"],
    rowsFor(datasets, "task_templates"),
    (row) => [
      remapRequired(templates, row.id, "task_templates.id"),
      ownerId,
      stringValue(row, "title"),
      stringValue(row, "description"),
      stringValue(row, "priority", "normal"),
      typeof row.due_offset_days === "number" ? row.due_offset_days : null,
      null
    ],
    restoreGate
  );
  appendInsertStatements(
    env,
    statements,
    "admin_account_profiles",
    ["owner_id", "organization_display_name", "contact_label", "timezone"],
    rowsFor(datasets, "admin_account_profiles"),
    (row) => [ownerId, stringValue(row, "organization_display_name"), stringValue(row, "contact_label"), stringValue(row, "timezone")],
    restoreGate,
    true
  );
  appendInsertStatements(
    env,
    statements,
    "admin_preferences",
    ["owner_id", "theme", "density", "date_format", "default_landing_view"],
    rowsFor(datasets, "admin_preferences"),
    (row) => [ownerId, stringValue(row, "theme"), stringValue(row, "density"), stringValue(row, "date_format"), stringValue(row, "default_landing_view")],
    restoreGate,
    true
  );
  appendInsertStatements(
    env,
    statements,
    "admin_notification_preferences",
    ["owner_id", "in_app_tasks", "in_app_approvals", "in_app_security", "in_app_automation"],
    rowsFor(datasets, "admin_notification_preferences"),
    (row) => [
      ownerId,
      numberValue(row, "in_app_tasks"),
      numberValue(row, "in_app_approvals"),
      numberValue(row, "in_app_security"),
      numberValue(row, "in_app_automation")
    ],
    restoreGate,
    true
  );
  statements.push(env.DB.prepare(
    "INSERT OR IGNORE INTO admin_memberships (owner_id, subject_id, role, status, created_by) SELECT ?, ?, 'owner', 'active', ? WHERE EXISTS (SELECT 1 FROM backup_restore_receipts WHERE owner_id = ? AND idempotency_key = ? AND source_sha256 = ?)"
  ).bind(ownerId, actorId, actorId, ownerId, idempotencyKey, sourceSha256));
  statements.push(env.DB.prepare(
    "INSERT INTO admin_audit_events (id, owner_id, actor_id, event_type, target_type, target_id, details_json) SELECT ?, ?, ?, 'backup.v2.restored', 'backup', ?, ? WHERE EXISTS (SELECT 1 FROM backup_restore_receipts WHERE owner_id = ? AND idempotency_key = ? AND source_sha256 = ?)"
  ).bind(crypto.randomUUID(), ownerId, actorId, sourceSha256, JSON.stringify({
    idempotency_key: idempotencyKey,
    total_records: result.total_records,
    restored: result.restored,
    new_ids_generated: result.new_ids_generated
  }), ownerId, idempotencyKey, sourceSha256));
  return statements;
}
__name(buildRestoreStatements, "buildRestoreStatements");
async function findReceipt(env, ownerId, idempotencyKey) {
  return await env.DB.prepare(
    "SELECT source_sha256, result_json FROM backup_restore_receipts WHERE owner_id = ? AND idempotency_key = ?"
  ).bind(ownerId, idempotencyKey).first();
}
__name(findReceipt, "findReceipt");
function replayResult(receipt, sourceSha256) {
  if (receipt.source_sha256 !== sourceSha256) throw new Error("backup_idempotency_conflict");
  let parsed;
  try {
    parsed = JSON.parse(receipt.result_json);
  } catch {
    throw new Error("backup_receipt_invalid");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("backup_receipt_invalid");
  return { ...parsed, replayed: true };
}
__name(replayResult, "replayResult");
async function restoreBackupV2(env, ownerId, actorId, idempotencyKey, approvalId, backup) {
  if (!/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey)) throw new Error("backup_idempotency_key_invalid");
  if (!approvalId || approvalId.length > 128) throw new Error("backup_restore_approval_required");
  if (!ownerId || ownerId.length > 255 || !actorId || actorId.length > 255) throw new Error("backup_restore_identity_invalid");
  const validation = await validateBackupV2Envelope(backup);
  if (!validation.valid) throw new Error("backup_validation_failed:" + validation.errors.join(","));
  if (validation.recordCount > BACKUP_V2_MAX_RESTORE_RECORDS) throw new Error("backup_restore_record_limit_exceeded");
  const envelope = backup;
  if (envelope.schema_version !== 23 || envelope.compatibility.minimum_schema_version > 23 || envelope.compatibility.maximum_schema_version < 23) throw new Error("backup_restore_schema_incompatible");
  const sourceSha256 = await fingerprintBackupV2Envelope(backup);
  const existing = await findReceipt(env, ownerId, idempotencyKey);
  if (existing) return replayResult(existing, sourceSha256);
  const approvalInput = {
    ownerId,
    actorId,
    approvalId,
    action: "backup.restore",
    targetType: "backup",
    targetId: sourceSha256,
    riskLevel: "production",
    environment: "production"
  };
  const approval = await getUsableActionApproval(env, approvalInput);
  if (!approval) throw new Error("backup_restore_approval_required");
  const approvalNowIso = (/* @__PURE__ */ new Date()).toISOString();
  const datasets = envelope.datasets;
  const idMaps = makeIdMaps(datasets);
  const restored = Object.fromEntries(
    ["projects", "shortcuts", "tasks", "agent_profiles", "knowledge_documents", "task_templates"].map((name) => [name, rowsFor(datasets, name).length])
  );
  const result = {
    source_sha256: sourceSha256,
    idempotency_key: idempotencyKey,
    total_records: validation.recordCount,
    restored,
    owner_settings_considered: {
      admin_account_profiles: rowsFor(datasets, "admin_account_profiles").length,
      admin_preferences: rowsFor(datasets, "admin_preferences").length,
      admin_notification_preferences: rowsFor(datasets, "admin_notification_preferences").length
    },
    new_ids_generated: Object.values(idMaps).reduce((total, map) => total + map.size, 0),
    replayed: false
  };
  const statements = buildRestoreStatements(env, ownerId, actorId, idempotencyKey, sourceSha256, datasets, idMaps, result, {
    id: approvalId,
    approverId: approval.approverId,
    nowIso: approvalNowIso
  });
  if (statements.length > 100) throw new Error("backup_restore_statement_limit_exceeded");
  try {
    await env.DB.batch(statements);
  } catch (error) {
    const racedReceipt = await findReceipt(env, ownerId, idempotencyKey);
    if (racedReceipt) return replayResult(racedReceipt, sourceSha256);
    throw error;
  }
  const committedReceipt = await findReceipt(env, ownerId, idempotencyKey);
  if (!committedReceipt) throw new Error("backup_restore_approval_consumed");
  if (committedReceipt.source_sha256 !== sourceSha256) throw new Error("backup_idempotency_conflict");
  return result;
}
__name(restoreBackupV2, "restoreBackupV2");

// src/operations/shared-workspace-migration-service.ts
var WORKSPACE_ID3 = "xuq-central-command-center";
var LEGACY_PARTITIONS = [
  { id: "7752c0c5-b541-5312-8390-12f1fbeec116", label: "legacy-project-partition-2026-12-02" },
  { id: "cefa0d78-f9f8-55a4-a036-a011064e4502", label: "primary-workspace-partition-2026-12-06" }
];
var EXPECTED_PARTITION_A = {};
var EXPECTED_PARTITION_B = {
  admin_account_profiles: 1,
  admin_memberships: 1,
  admin_notification_preferences: 1,
  admin_preferences: 1,
  ai_provider_policy: 1,
  central_agent_profiles: 1,
  mcp_policy: 1
};
var EXPECTED_CANONICAL_BASELINE = {
  admin_account_profiles: 1,
  admin_memberships: 1,
  admin_notification_preferences: 1,
  admin_preferences: 1,
  ai_provider_policy: 1,
  central_agent_profiles: 1,
  mcp_policy: 1
};
var OWNER_SCOPED_TABLES = [
  "action_approval_events",
  "action_approvals",
  "admin_account_profiles",
  "admin_audit_events",
  "admin_memberships",
  "admin_notification_preferences",
  "admin_preferences",
  "agent_assignments",
  "agent_events",
  "agent_permission_grants",
  "agent_profiles",
  "agent_recovery_cases",
  "agent_trust_assessments",
  "agent_versions",
  "ai_model_profiles",
  "ai_office_events",
  "ai_office_handoffs",
  "ai_office_memberships",
  "ai_office_resources",
  "ai_offices",
  "ai_provider_connections",
  "ai_provider_credentials",
  "ai_provider_events",
  "ai_provider_policy",
  "ai_routing_profiles",
  "analytics_snapshots",
  "audit_events",
  "automation_events",
  "automation_run_steps",
  "automation_runs",
  "automation_triggers",
  "automation_versions",
  "automation_workflows",
  "backup_restore_receipts",
  "central_agent_events",
  "central_agent_intakes",
  "central_agent_profiles",
  "conversation_events",
  "conversation_participants",
  "conversations",
  "github_installation_states",
  "knowledge_documents",
  "knowledge_events",
  "knowledge_search_index_documents",
  "knowledge_search_tokens",
  "knowledge_versions",
  "mcp_events",
  "mcp_policy",
  "mcp_server_credentials",
  "mcp_servers",
  "mcp_tools",
  "messages",
  "monitoring_incident_events",
  "monitoring_incidents",
  "orchestration_events",
  "orchestration_plan_steps",
  "orchestration_plans",
  "project_dependencies",
  "projects",
  "provider_connections",
  "provider_credentials",
  "provider_sync_state",
  "resource_inventory",
  "task_comments",
  "task_dependencies",
  "task_events",
  "task_run_events",
  "task_runs",
  "task_templates",
  "tasks"
];
var count = /* @__PURE__ */ __name((value) => Number(value ?? 0), "count");
var fingerprint = /* @__PURE__ */ __name(async (value) => {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}, "fingerprint");
var buildMigrationGuardStatements = /* @__PURE__ */ __name((env, before, actorSubject) => {
  const globalGuard = env.DB.prepare(`
    WITH expected_projects AS (
      SELECT
        json_extract(value, '$.id') AS id,
        json_extract(value, '$.name') AS name,
        json_extract(value, '$.kind') AS kind,
        json_extract(value, '$.parent_id') AS parent_id,
        json_extract(value, '$.status') AS status,
        CAST(json_extract(value, '$.sort_order') AS INTEGER) AS sort_order,
        json_extract(value, '$.owner_id') AS owner_id
      FROM json_each(?)
    )
    INSERT INTO organization_legacy_owner_partitions
      (legacy_owner_id, organization_id, source_label, row_counts_json)
    SELECT ?, ?, CASE WHEN (
      (SELECT COUNT(*) FROM organization_legacy_owner_partitions WHERE organization_id = ?) = 0
      AND EXISTS (SELECT 1 FROM organizations WHERE id = ? AND status = 'active')
      AND EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = ? AND subject_id = ? AND role = 'owner' AND status = 'active')
      AND NOT EXISTS (
        SELECT id, name, kind, parent_id, status, sort_order, owner_id
        FROM projects WHERE owner_id IN ('${LEGACY_PARTITIONS[0].id}', '${LEGACY_PARTITIONS[1].id}')
        EXCEPT
        SELECT id, name, kind, parent_id, status, sort_order, owner_id FROM expected_projects
      )
      AND NOT EXISTS (
        SELECT id, name, kind, parent_id, status, sort_order, owner_id FROM expected_projects
        EXCEPT
        SELECT id, name, kind, parent_id, status, sort_order, owner_id
        FROM projects WHERE owner_id IN ('${LEGACY_PARTITIONS[0].id}', '${LEGACY_PARTITIONS[1].id}')
      )
      AND (SELECT COUNT(*) FROM shortcuts) = 0
      AND (SELECT COUNT(*) FROM resource_inventory) = 0
      AND NOT EXISTS (SELECT 1 FROM api_rate_limit_buckets WHERE owner_id IN ('${LEGACY_PARTITIONS[0].id}', '${LEGACY_PARTITIONS[1].id}'))
      AND NOT EXISTS (SELECT 1 FROM api_rate_limit_buckets WHERE owner_id <> '${WORKSPACE_ID3}')
    ) THEN ? ELSE NULL END, ?
  `).bind(
    JSON.stringify(before.projects),
    LEGACY_PARTITIONS[0].id,
    WORKSPACE_ID3,
    WORKSPACE_ID3,
    WORKSPACE_ID3,
    WORKSPACE_ID3,
    actorSubject,
    LEGACY_PARTITIONS[0].label,
    JSON.stringify(Object.fromEntries(before.tableCounts.map((item) => [item.table, item.partitionARows])))
  );
  const countGuards = [];
  for (let offset = 0; offset < before.tableCounts.length; offset += 10) {
    const chunk = before.tableCounts.slice(offset, offset + 10);
    const mismatches = chunk.map((item) => {
      const expected = /* @__PURE__ */ __name((value) => Number.isSafeInteger(value) && value >= 0 ? String(value) : "NULL", "expected");
      return [
        `(SELECT COUNT(*) FROM ${item.table} WHERE owner_id = '${LEGACY_PARTITIONS[0].id}') <> ${expected(item.partitionARows)}`,
        `(SELECT COUNT(*) FROM ${item.table} WHERE owner_id = '${LEGACY_PARTITIONS[1].id}') <> ${expected(item.partitionBRows)}`,
        `(SELECT COUNT(*) FROM ${item.table} WHERE owner_id = '${WORKSPACE_ID3}') <> ${expected(item.canonicalRows)}`,
        `(SELECT COUNT(*) FROM ${item.table} WHERE owner_id NOT IN ('${LEGACY_PARTITIONS[0].id}', '${LEGACY_PARTITIONS[1].id}', '${WORKSPACE_ID3}')) <> ${expected(item.unexpectedRows)}`
      ].join(" OR ");
    }).join(" OR ");
    countGuards.push(env.DB.prepare(`
      INSERT INTO organization_legacy_owner_partitions
        (legacy_owner_id, organization_id, source_label, row_counts_json)
      SELECT legacy_owner_id, organization_id, source_label, row_counts_json
      FROM organization_legacy_owner_partitions
      WHERE legacy_owner_id = ? AND (${mismatches})
    `).bind(LEGACY_PARTITIONS[0].id));
  }
  return [globalGuard, ...countGuards];
}, "buildMigrationGuardStatements");
async function getSharedWorkspaceMigrationPreview(env) {
  try {
    const countStatements = OWNER_SCOPED_TABLES.map((table) => env.DB.prepare(
      `SELECT
        SUM(CASE WHEN owner_id IN (?, ?) THEN 1 ELSE 0 END) AS legacy_rows,
        SUM(CASE WHEN owner_id = ? THEN 1 ELSE 0 END) AS partition_a_rows,
        SUM(CASE WHEN owner_id = ? THEN 1 ELSE 0 END) AS partition_b_rows,
        SUM(CASE WHEN owner_id = ? THEN 1 ELSE 0 END) AS canonical_rows,
        SUM(CASE WHEN owner_id NOT IN (?, ?, ?) THEN 1 ELSE 0 END) AS unexpected_rows
       FROM ${table}`
    ).bind(
      LEGACY_PARTITIONS[0].id,
      LEGACY_PARTITIONS[1].id,
      LEGACY_PARTITIONS[0].id,
      LEGACY_PARTITIONS[1].id,
      WORKSPACE_ID3,
      LEGACY_PARTITIONS[0].id,
      LEGACY_PARTITIONS[1].id,
      WORKSPACE_ID3
    ));
    const statements = [
      ...countStatements,
      env.DB.prepare(
        "SELECT id, name, kind, parent_id, status, sort_order, owner_id FROM projects WHERE owner_id IN (?, ?, ?) ORDER BY owner_id, sort_order, name"
      ).bind(LEGACY_PARTITIONS[0].id, LEGACY_PARTITIONS[1].id, WORKSPACE_ID3),
      env.DB.prepare(
        "SELECT name, COUNT(*) AS count FROM projects WHERE owner_id IN (?, ?, ?) GROUP BY name HAVING COUNT(*) > 1 ORDER BY name"
      ).bind(LEGACY_PARTITIONS[0].id, LEGACY_PARTITIONS[1].id, WORKSPACE_ID3),
      env.DB.prepare("SELECT COUNT(*) AS count FROM shortcuts"),
      env.DB.prepare(
        "SELECT COUNT(*) AS count FROM organization_legacy_owner_partitions WHERE organization_id = ?"
      ).bind(WORKSPACE_ID3),
      env.DB.prepare(
        "SELECT legacy_owner_id, row_counts_json, migrated_at FROM organization_legacy_owner_partitions WHERE organization_id = ? ORDER BY source_label"
      ).bind(WORKSPACE_ID3),
      env.DB.prepare(
        "SELECT COUNT(DISTINCT audit.target_id) AS count FROM admin_audit_events audit WHERE audit.owner_id = ? AND audit.event_type = 'project.deleted' AND audit.target_type = 'project' AND audit.created_at >= (SELECT MAX(migrated_at) FROM organization_legacy_owner_partitions WHERE organization_id = ?) AND NOT EXISTS (SELECT 1 FROM projects current WHERE current.id = audit.target_id AND current.owner_id = audit.owner_id)"
      ).bind(WORKSPACE_ID3, WORKSPACE_ID3),
      env.DB.prepare("SELECT id, status FROM organizations WHERE id = ? LIMIT 1").bind(WORKSPACE_ID3)
    ];
    const results = await env.DB.batch(statements);
    const tableCounts = OWNER_SCOPED_TABLES.map((table, index) => {
      const row = results[index]?.results?.[0];
      return {
        table,
        legacyRows: count(row?.legacy_rows),
        partitionARows: count(row?.partition_a_rows),
        partitionBRows: count(row?.partition_b_rows),
        canonicalRows: count(row?.canonical_rows),
        unexpectedRows: count(row?.unexpected_rows)
      };
    });
    const projects = results[OWNER_SCOPED_TABLES.length]?.results ?? [];
    const duplicateNameGroups = results[OWNER_SCOPED_TABLES.length + 1]?.results ?? [];
    const shortcutRow = results[OWNER_SCOPED_TABLES.length + 2]?.results?.[0];
    const markerRow = results[OWNER_SCOPED_TABLES.length + 3]?.results?.[0];
    const shortcutCount = count(shortcutRow?.count);
    const completedPartitions = count(markerRow?.count);
    const partitionMetadata = results[OWNER_SCOPED_TABLES.length + 4]?.results ?? [];
    const parsedProjectBaselines = partitionMetadata.map((marker) => {
      try {
        const rowCounts = JSON.parse(marker.row_counts_json ?? "{}");
        const projects2 = rowCounts.projects;
        return Number.isSafeInteger(projects2) && Number(projects2) >= 0 ? Number(projects2) : null;
      } catch {
        return null;
      }
    });
    const expectedPartitionIds = new Set(LEGACY_PARTITIONS.map((partition) => partition.id));
    const actualPartitionIds = new Set(partitionMetadata.map((marker) => marker.legacy_owner_id));
    const historicalProjectBaselineValid = partitionMetadata.length === LEGACY_PARTITIONS.length && actualPartitionIds.size === LEGACY_PARTITIONS.length && [...expectedPartitionIds].every((id) => actualPartitionIds.has(id)) && parsedProjectBaselines.every((value) => value !== null);
    const historicalProjectBaselineCount = parsedProjectBaselines.reduce(
      (total, value) => total + (value ?? 0),
      0
    );
    const deletionAuditRow = results[OWNER_SCOPED_TABLES.length + 5]?.results?.[0];
    const projectDeletionAuditCount = count(deletionAuditRow?.count);
    const organization = results[OWNER_SCOPED_TABLES.length + 6]?.results?.[0];
    const rateLimitOwnership = await env.DB.prepare(
      "SELECT SUM(CASE WHEN owner_id IN (?, ?) THEN 1 ELSE 0 END) AS legacy_rows, SUM(CASE WHEN owner_id <> ? THEN 1 ELSE 0 END) AS unexpected_rows FROM api_rate_limit_buckets"
    ).bind(LEGACY_PARTITIONS[0].id, LEGACY_PARTITIONS[1].id, WORKSPACE_ID3).first();
    const rateLimitLegacyRows = count(rateLimitOwnership?.legacy_rows);
    const rateLimitUnexpectedRows = count(rateLimitOwnership?.unexpected_rows);
    const legacyRows = tableCounts.reduce((sum, item) => sum + item.legacyRows, 0);
    const canonicalRows = tableCounts.reduce((sum, item) => sum + item.canonicalRows, 0);
    const unexpectedRows = tableCounts.reduce((sum, item) => sum + item.unexpectedRows, 0);
    const projectTable = tableCounts.find((item) => item.table === "projects");
    const projectCount = (projectTable?.legacyRows ?? 0) + (projectTable?.canonicalRows ?? 0);
    const controlPlaneRows = Object.keys(EXPECTED_CANONICAL_BASELINE).filter((table) => table !== "projects").reduce((sum, table) => {
      const item = tableCounts.find((candidate) => candidate.table === table);
      return sum + (item?.legacyRows ?? 0) + (item?.canonicalRows ?? 0);
    }, 0);
    const resourceInventoryRows = tableCounts.find((item) => item.table === "resource_inventory")?.legacyRows ?? 0;
    const notes = [];
    if (!organization || organization.status !== "active") notes.push("The canonical organization workspace is not active.");
    if (completedPartitions === 2) notes.push("Both legacy owner partitions have already been consolidated.");
    if (completedPartitions !== 0 && completedPartitions !== 2) notes.push("A partial migration marker exists; automatic migration is blocked.");
    if (canonicalRows > 0 && completedPartitions === 0) notes.push("The canonical workspace already contains owner-scoped records; review is required before consolidation.");
    if (unexpectedRows > 0) notes.push("Additional owner partitions exist beyond the two audited sources.");
    if (completedPartitions !== 2 && (controlPlaneRows !== 7 || projects.length !== projectCount || projects.some((project) => project.status !== "active"))) {
      notes.push("Production control-plane records or source project inventory failed integrity checks; refresh the migration review before proceeding.");
    }
    if (rateLimitLegacyRows > 0 || rateLimitUnexpectedRows > 0) {
      notes.push("API rate-limit buckets contain non-canonical owner rows and require a refreshed review.");
    }
    if (shortcutCount !== 0 || resourceInventoryRows !== 0) {
      notes.push("Shortcut or resource inventory rows are present and require a refreshed migration review.");
    }
    const unaccountedProjectDeletions = Math.max(0, historicalProjectBaselineCount - projectCount - projectDeletionAuditCount);
    if (completedPartitions === 2 && !historicalProjectBaselineValid) {
      notes.push("Historical project baseline metadata is incomplete or invalid; migration completion cannot be verified.");
    }
    if (completedPartitions === 2 && unaccountedProjectDeletions > 0) {
      notes.push(`The consolidated project inventory is below its recorded baseline by ${unaccountedProjectDeletions} project(s) without matching project-deletion audit evidence.`);
    }
    const canonicalBaselinePreserved = tableCounts.every(
      (item) => item.canonicalRows >= (EXPECTED_CANONICAL_BASELINE[item.table] ?? 0)
    );
    const migrationComplete = Boolean(
      completedPartitions === 2 && historicalProjectBaselineValid && legacyRows === 0 && canonicalRows >= controlPlaneRows && unexpectedRows === 0 && canonicalBaselinePreserved && controlPlaneRows === 7 && projects.length === projectCount && unaccountedProjectDeletions === 0
    );
    if (completedPartitions === 2 && !migrationComplete) {
      if (projects.length !== projectCount) {
        notes.push("Project inventory count does not match its owner-scoped project rows.");
      }
      if (controlPlaneRows !== 7) {
        notes.push(`The consolidated workspace must preserve 7 control-plane records; ${controlPlaneRows} are currently present.`);
      }
      if (legacyRows !== 0) notes.push(`${legacyRows} owner-scoped records remain in legacy partitions.`);
      if (unexpectedRows !== 0) notes.push(`${unexpectedRows} owner-scoped records belong to unexpected owner partitions.`);
      const mismatchedTables = tableCounts.filter((item) => item.canonicalRows < (EXPECTED_CANONICAL_BASELINE[item.table] ?? 0)).map((item) => `${item.table}: expected at least ${EXPECTED_CANONICAL_BASELINE[item.table]}, found ${item.canonicalRows}`);
      if (mismatchedTables.length) notes.push(`Canonical baseline table counts do not verify: ${mismatchedTables.join("; ")}.`);
      if (projects.some((project) => project.status !== "active")) {
        notes.push("One or more preserved project records are not active.");
      }
      notes.push("Application access remains locked until every preserved record and owner-partition check verifies.");
    }
    const safeToApply = Boolean(
      organization?.id === WORKSPACE_ID3 && organization.status === "active" && completedPartitions === 0 && legacyRows === projectCount + controlPlaneRows && canonicalRows === 0 && unexpectedRows === 0 && projects.length === projectCount && tableCounts.every((item) => item.table === "projects" || item.partitionARows === (EXPECTED_PARTITION_A[item.table] ?? 0) && item.partitionBRows === (EXPECTED_PARTITION_B[item.table] ?? 0)) && projects.every((project) => project.status === "active") && controlPlaneRows === 7 && shortcutCount === 0 && resourceInventoryRows === 0 && rateLimitLegacyRows === 0 && rateLimitUnexpectedRows === 0
    );
    const status = migrationComplete ? "complete" : safeToApply ? "ready" : "blocked";
    const fingerprintValue = {
      workspaceId: WORKSPACE_ID3,
      tableCounts,
      projects,
      duplicateNameGroups,
      historicalProjectBaselineCount,
      historicalProjectBaselineValid,
      projectDeletionAuditCount,
      shortcutCount,
      completedPartitions,
      rateLimitLegacyRows,
      rateLimitUnexpectedRows
    };
    return {
      status,
      workspaceId: WORKSPACE_ID3,
      fingerprint: await fingerprint(fingerprintValue),
      safeToApply,
      projectCount,
      historicalProjectBaselineCount,
      historicalProjectBaselineValid,
      projectDeletionAuditCount,
      duplicateNameGroups,
      controlPlaneRows,
      legacyRows,
      canonicalRows,
      unexpectedRows,
      shortcutCount,
      resourceInventoryRows,
      tableCounts,
      projects,
      notes
    };
  } catch {
    return {
      status: "schema_pending",
      workspaceId: WORKSPACE_ID3,
      fingerprint: null,
      safeToApply: false,
      projectCount: 0,
      historicalProjectBaselineCount: 0,
      historicalProjectBaselineValid: false,
      projectDeletionAuditCount: 0,
      duplicateNameGroups: [],
      controlPlaneRows: 0,
      legacyRows: 0,
      canonicalRows: 0,
      unexpectedRows: 0,
      shortcutCount: 0,
      resourceInventoryRows: 0,
      tableCounts: [],
      projects: [],
      notes: ["Required organization or migration tables are not available."]
    };
  }
}
__name(getSharedWorkspaceMigrationPreview, "getSharedWorkspaceMigrationPreview");
async function applySharedWorkspaceMigration(env, actorSubject, submittedFingerprint, confirmation) {
  if (!actorSubject || confirmation !== "CONSOLIDATE_SHARED_WORKSPACE_DATA") {
    return {
      applied: false,
      preview: await getSharedWorkspaceMigrationPreview(env),
      error: "explicit_confirmation_required"
    };
  }
  const before = await getSharedWorkspaceMigrationPreview(env);
  if (!before.safeToApply || !before.fingerprint || before.fingerprint !== submittedFingerprint) {
    return { applied: false, preview: before, error: "migration_preview_changed_or_not_safe" };
  }
  const statements = [
    ...buildMigrationGuardStatements(env, before, actorSubject),
    ...LEGACY_PARTITIONS.slice(1).map((partition) => env.DB.prepare(
      "INSERT INTO organization_legacy_owner_partitions (legacy_owner_id, organization_id, source_label, row_counts_json) VALUES (?, ?, ?, ?)"
    ).bind(
      partition.id,
      WORKSPACE_ID3,
      partition.label,
      JSON.stringify(Object.fromEntries(before.tableCounts.map((item) => [item.table, item.partitionBRows])))
    )),
    // admin_memberships protects owner_id as immutable identity. Suspend only
    // that trigger inside this atomic batch, restore its exact definition before
    // commit, and let any failure roll the trigger change and data writes back.
    env.DB.prepare("DROP TRIGGER IF EXISTS admin_memberships_owner_identity_immutable"),
    ...OWNER_SCOPED_TABLES.map((table) => env.DB.prepare(
      `UPDATE ${table} SET owner_id = ? WHERE owner_id IN (?, ?)`
    ).bind(WORKSPACE_ID3, LEGACY_PARTITIONS[0].id, LEGACY_PARTITIONS[1].id)),
    env.DB.prepare(`
      CREATE TRIGGER IF NOT EXISTS admin_memberships_owner_identity_immutable
      BEFORE UPDATE OF owner_id, subject_id, created_by ON admin_memberships
      WHEN NEW.owner_id <> OLD.owner_id OR NEW.subject_id <> OLD.subject_id OR NEW.created_by <> OLD.created_by
      BEGIN
        SELECT RAISE(ABORT, 'administrative membership identity is immutable');
      END
    `),
    env.DB.prepare(
      "INSERT INTO organization_audit_events (id, organization_id, actor_subject, event_type, details_json) VALUES (?, ?, ?, 'organization.legacy_owner_partitions.consolidated', ?)"
    ).bind(
      crypto.randomUUID(),
      WORKSPACE_ID3,
      actorSubject,
      JSON.stringify({ projectCount: before.projectCount, controlPlaneRows: before.controlPlaneRows, duplicateNameGroups: before.duplicateNameGroups.length })
    )
  ];
  try {
    await env.DB.batch(statements);
  } catch {
    return {
      applied: false,
      preview: await getSharedWorkspaceMigrationPreview(env),
      error: "migration_transaction_failed_no_rows_were_committed"
    };
  }
  const after = await getSharedWorkspaceMigrationPreview(env);
  if (after.status !== "complete" || after.legacyRows !== 0 || after.canonicalRows !== before.projectCount + before.controlPlaneRows) {
    return { applied: true, preview: after, error: "post_migration_verification_failed_review_required" };
  }
  return { applied: true, preview: after };
}
__name(applySharedWorkspaceMigration, "applySharedWorkspaceMigration");

// src/api.ts
var json = /* @__PURE__ */ __name((data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } }), "json");
var cleanText = /* @__PURE__ */ __name((value, max) => typeof value === "string" ? value.trim().slice(0, max) : "", "cleanText");
var validUrl = /* @__PURE__ */ __name((value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}, "validUrl");
var backupRestoreSchemaReady = /* @__PURE__ */ __name(async (env) => {
  try {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name = 'backup_restore_receipts'"
    ).first();
    return Number(row?.table_count ?? 0) === 1;
  } catch {
    return false;
  }
}, "backupRestoreSchemaReady");
var safeProviderUrl = /* @__PURE__ */ __name((value) => {
  const raw = cleanText(value, 2048);
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}, "safeProviderUrl");
var cleanColor = /* @__PURE__ */ __name((value) => /^#[0-9a-fA-F]{6}$/.test(String(value ?? "")) ? String(value) : "#8b7cf6", "cleanColor");
var readSmallJson = /* @__PURE__ */ __name(async (request4, maxBytes = 8192) => {
  const declaredLength = Number(request4.headers.get("Content-Length") ?? 0);
  if (declaredLength > maxBytes) return null;
  const raw = await request4.text();
  if (!raw || new TextEncoder().encode(raw).byteLength > maxBytes) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}, "readSmallJson");
var providerError = /* @__PURE__ */ __name((error) => {
  const code = error instanceof Error ? error.message : "";
  return {
    cloudflare_authorization_failed: "Cloudflare rejected this token or its permissions.",
    cloudflare_request_failed: "Cloudflare could not complete the request.",
    cloudflare_response_invalid: "Cloudflare returned an unexpected response.",
    cloudflare_token_inactive: "This Cloudflare token is not active.",
    cloudflare_token_invalid: "The Cloudflare token format is invalid.",
    cloudflare_connection_invalid: "The Cloudflare connection is invalid.",
    cloudflare_cursor_invalid: "The discovery cursor is invalid.",
    cloudflare_resource_type_unsupported: "This Cloudflare resource type is not supported yet.",
    github_app_not_configured: "GitHub App credentials are not configured on the Worker.",
    github_app_private_key_invalid: "The GitHub App private key is invalid.",
    github_installation_id_invalid: "The GitHub installation identifier is invalid.",
    github_installation_authorization_failed: "GitHub could not verify this App installation.",
    github_installation_response_invalid: "GitHub returned an unexpected installation response.",
    github_provider_unavailable: "GitHub is temporarily unavailable.",
    github_installation_verification_failed: "GitHub installation verification failed.",
    github_credential_unavailable: "The encrypted GitHub installation reference is unavailable.",
    github_connection_invalid: "The GitHub connection is invalid.",
    github_authorization_failed: "GitHub authorization must be renewed.",
    github_resource_type_unsupported: "This GitHub resource type is not supported yet.",
    github_cursor_invalid: "The GitHub discovery cursor is invalid.",
    supabase_token_invalid: "The Supabase access token format is invalid.",
    supabase_authorization_failed: "Supabase rejected this token or its permissions.",
    supabase_request_failed: "Supabase could not complete the request.",
    supabase_response_invalid: "Supabase returned an unexpected response.",
    supabase_provider_unavailable: "Supabase is temporarily unavailable.",
    supabase_resource_not_found: "The Supabase organization or project was not found.",
    supabase_connection_invalid: "The Supabase connection is invalid.",
    supabase_cursor_invalid: "The Supabase discovery cursor is invalid.",
    supabase_resource_type_unsupported: "This Supabase resource type is not supported yet.",
    supabase_credential_unavailable: "The encrypted Supabase credential is unavailable.",
    vercel_token_invalid: "The Vercel access token format is invalid.",
    vercel_authorization_failed: "Vercel rejected this token or its permissions.",
    vercel_request_failed: "Vercel could not complete the request.",
    vercel_response_invalid: "Vercel returned an unexpected response.",
    vercel_provider_unavailable: "Vercel is temporarily unavailable.",
    vercel_resource_not_found: "The Vercel account or resource was not found.",
    vercel_connection_invalid: "The Vercel connection is invalid.",
    vercel_cursor_invalid: "The Vercel discovery cursor is invalid.",
    vercel_resource_type_unsupported: "This Vercel resource type is not supported yet.",
    vercel_credential_unavailable: "The encrypted Vercel credential is unavailable."
  }[code] ?? "The provider request could not be completed.";
}, "providerError");
async function handleApi(request4, env, ownerId, authenticatedEmail, authenticatedActorSubject = ownerId, authenticatedRole = "owner") {
  const actorSubject = authenticatedActorSubject || ownerId;
  const actorRole = authenticatedRole;
  const url = new URL(request4.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (request4.method === "GET" && path === "/api/health") {
    return json({ ok: true, app: env.APP_NAME ?? "X\xFBQ Central Command Center" });
  }
  const authorizeCredentialChange = /* @__PURE__ */ __name(async (action, targetType, targetId) => {
    try {
      const decision = await authorizeControlPlaneChange(env, {
        ownerId,
        actorId: actorSubject,
        actorRole,
        action,
        targetType,
        targetId,
        approvalId: request4.headers.get("X-Action-Approval-Id")
      });
      const approvalMessages = {
        workspace_owner_required: "Only an active workspace owner can make this provider connection change.",
        explicit_approval_required: "No usable approval matched this exact action, target, workspace owner, requester/approver identity, risk, environment, expiry, and unused status.",
        approval_mismatch: "The approval does not match the signed-in owner, requester, action, target, risk, or environment.",
        approval_expired: "The matching owner approval has expired. Request a fresh approval before retrying.",
        approval_already_consumed: "The matching owner approval has already been used and cannot be replayed."
      };
      return decision.allowed ? null : json({
        error: approvalMessages[decision.reasonCode] ?? "The provider connection change was blocked by the approval policy.",
        code: decision.reasonCode
      }, 403);
    } catch {
      return json({ error: "The approval service is unavailable; the credential change was blocked." }, 503);
    }
  }, "authorizeCredentialChange");
  if (!["GET", "HEAD", "OPTIONS"].includes(request4.method)) {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const bodyLimit = path === "/api/import/preview" ? 5 * 1024 * 1024 : path === "/api/import/restore" ? 6 * 1024 * 1024 : 1048576;
    if (!await hasBoundedJsonBody(request4, bodyLimit)) {
      return json({ error: `The request body is invalid or exceeds the ${Math.floor(bodyLimit / 1048576)} MiB limit.` }, 413);
    }
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(request4.method)) {
    try {
      const decision = await enforceApiRateLimit(env, ownerId, path);
      if (!decision.allowed) {
        return new Response(JSON.stringify({ error: "Too many changes were submitted. Wait before trying again." }), {
          status: 429,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Retry-After": String(decision.retryAfterSeconds) }
        });
      }
    } catch {
      return json({ error: "The mutation rate-limit service is unavailable until migration 0023 is applied." }, 503);
    }
  }
  if (request4.method === "POST" && path === "/api/organization/bootstrap") {
    const body = await readSmallJson(request4, 1024);
    if (!body || body.confirm !== "initialize-xuq-workspace") {
      return json({ error: "Explicit workspace initialization confirmation is required." }, 400);
    }
    const result = await bootstrapXuqOrganization(env, actorSubject, actorRole);
    if (result.status === "created") return json({ organization_id: result.organization_id, status: result.status }, 201);
    if (result.status === "already_initialized") return json({ status: result.status }, 409);
    if (result.status === "not_authorized") return json({ error: "This authenticated identity is not authorized to initialize the X\xFBQ workspace." }, 403);
    return json({ error: "Workspace initialization is unavailable. No successful initialization was confirmed." }, 503);
  }
  if (request4.method === "GET" && path === "/api/organization/legacy-data-migration/preview") {
    return json({ ...await getSharedWorkspaceMigrationPreview(env), canApply: actorRole === "owner" });
  }
  if (request4.method === "POST" && path === "/api/organization/legacy-data-migration/apply") {
    const body = await readSmallJson(request4, 4096);
    if (!body) return json({ error: "A valid migration confirmation is required." }, 400);
    const result = await applySharedWorkspaceMigration(
      env,
      actorSubject,
      cleanText(body.fingerprint, 64),
      cleanText(body.confirmation, 80)
    );
    return json(result, result.applied ? 200 : 409);
  }
  const migrationState = await getSharedWorkspaceMigrationPreview(env);
  if (migrationState.status !== "complete") {
    return json({
      error: "The shared workspace data consolidation must be reviewed and completed before application modules are enabled.",
      code: "shared_workspace_migration_required",
      migration: migrationState
    }, 409);
  }
  if (request4.method === "POST" && path === "/api/import/restore") {
    if (env.BACKUP_V2_RESTORE_ENABLED !== "true") {
      return json({ error: "Backup v2 restore execution is disabled by the workspace owner.", code: "backup_restore_disabled" }, 404);
    }
    if (!await backupRestoreSchemaReady(env)) {
      return json({ error: "Backup restore migration 0024 is not applied.", code: "backup_restore_migration_required" }, 503);
    }
    let body;
    try {
      body = await request4.json();
    } catch {
      return json({ error: "Restore requires a valid JSON request.", code: "backup_json_invalid" }, 400);
    }
    if (!body || !body.backup || typeof body.backup !== "object" || Array.isArray(body.backup)) {
      return json({ error: "A validated backup envelope is required.", code: "backup_envelope_invalid" }, 400);
    }
    try {
      const result = await restoreBackupV2(
        env,
        ownerId,
        actorSubject,
        cleanText(body.idempotency_key, 128),
        cleanText(body.approval_id, 128),
        body.backup
      );
      return json({ result });
    } catch (error) {
      const code = error instanceof Error ? error.message : "backup_restore_unavailable";
      if (code === "backup_restore_approval_required" || code === "backup_restore_approval_consumed" || code === "backup_restore_owner_only") {
        return json({ error: "A valid one-use owner approval for this exact backup is required.", code }, 403);
      }
      if (code === "backup_idempotency_conflict") return json({ error: "This idempotency key was already used for a different backup.", code }, 409);
      if (code === "backup_restore_record_limit_exceeded" || code === "backup_restore_statement_limit_exceeded") {
        return json({ error: "The backup exceeds the safe restore capacity.", code }, 413);
      }
      if (code.startsWith("backup_validation_failed:") || code === "backup_restore_schema_incompatible" || code === "backup_idempotency_key_invalid" || code === "backup_restore_identity_invalid" || code === "backup_receipt_invalid") {
        return json({ error: "The backup or restore request is invalid.", code }, 400);
      }
      return json({ error: "The backup restore service is unavailable. No successful restore was confirmed.", code: "backup_restore_unavailable" }, 503);
    }
  }
  if (request4.method === "GET" && path === "/api/import/restore/status") {
    const fingerprint2 = url.searchParams.get("source_sha256") ?? "";
    if (!/^[a-f0-9]{64}$/.test(fingerprint2)) {
      return json({ error: "A valid backup fingerprint is required.", code: "backup_fingerprint_invalid" }, 400);
    }
    if (!await backupRestoreSchemaReady(env)) {
      return json({ available: false, restored: false });
    }
    try {
      const idempotencyKey = "backup-v2-" + fingerprint2;
      const receipt = await env.DB.prepare(
        "SELECT result_json, created_at FROM backup_restore_receipts WHERE owner_id = ? AND idempotency_key = ? AND source_sha256 = ?"
      ).bind(ownerId, idempotencyKey, fingerprint2).first();
      if (!receipt) return json({ available: true, restored: false });
      const result = JSON.parse(receipt.result_json);
      return json({
        available: true,
        restored: true,
        created_at: receipt.created_at,
        total_records: Number(result.total_records ?? 0),
        restored_counts: result.restored ?? {}
      });
    } catch {
      return json({ error: "The restore receipt could not be read.", code: "backup_restore_status_unavailable" }, 503);
    }
  }
  if (request4.method === "POST" && path === "/api/import/preview") {
    let backup;
    try {
      backup = await request4.json();
    } catch {
      return json({ error: "Backup preview requires valid JSON.", code: "backup_json_invalid" }, 400);
    }
    const preview = await createBackupV2RestorePreview(backup, 23);
    if (!preview.valid) {
      return json({
        error: "The backup is invalid or incompatible with this workspace schema.",
        code: "backup_preview_invalid",
        errors: preview.errors.slice(0, 50)
      }, 400);
    }
    return json({ ...preview, execution_available: env.BACKUP_V2_RESTORE_ENABLED === "true" && await backupRestoreSchemaReady(env) });
  }
  const invitationCollection = path.match(/^\/api\/organizations\/([^/]{16,80})\/invitations$/);
  if (invitationCollection && request4.method === "GET") {
    try {
      const invitations = await listOrganizationInvitations(env, invitationCollection[1], actorSubject);
      return json({ invitations });
    } catch (error) {
      const denied = error instanceof Error && error.message === "organization_permission_denied";
      return json({ error: denied ? "Organization administrator permission is required." : "Invitations could not be loaded." }, denied ? 403 : 503);
    }
  }
  if (invitationCollection && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid invitation request is required." }, 400);
    try {
      const invitation = await createOrganizationInvitation(env, {
        organizationId: invitationCollection[1],
        actorSubject,
        inviteeEmail: typeof body.email === "string" ? body.email : "",
        role: typeof body.role === "string" ? body.role : "",
        ...body.expires_in_hours === void 0 ? {} : { expiresInHours: Number(body.expires_in_hours) }
      });
      return json({ invitation, delivery: "manual", token_notice: "Copy this one-time token now. It is not stored in plaintext and cannot be retrieved later." }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const status = code === "organization_permission_denied" || code === "organization_invitation_role_forbidden" ? 403 : code.startsWith("organization_invitation_") ? 400 : 503;
      return json({ error: code === "organization_invitation_role_forbidden" ? "Only an organization owner may invite administrators." : status === 403 ? "Organization administrator permission is required." : status === 400 ? "The invitation details are invalid." : "The invitation could not be created." }, status);
    }
  }
  const invitationRevoke = path.match(/^\/api\/organizations\/([^/]{16,80})\/invitations\/([^/]{1,80})$/);
  if (invitationRevoke && request4.method === "DELETE") {
    try {
      const revoked = await revokeOrganizationInvitation(env, {
        organizationId: invitationRevoke[1],
        invitationId: invitationRevoke[2],
        actorSubject
      });
      return revoked ? json({ revoked: true }) : json({ error: "The invitation is no longer pending or does not exist." }, 404);
    } catch (error) {
      const denied = error instanceof Error && error.message === "organization_permission_denied";
      return json({ error: denied ? "Organization administrator permission is required." : "The invitation could not be revoked." }, denied ? 403 : 503);
    }
  }
  if (request4.method === "POST" && path === "/api/organization-invitations/accept") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid invitation acceptance request is required." }, 400);
    if (!authenticatedEmail) return json({ error: "The signed-in identity has no email claim." }, 403);
    try {
      const membership = await acceptOrganizationInvitation(env, {
        token: typeof body.token === "string" ? body.token : "",
        authenticatedSubject: actorSubject,
        authenticatedEmail
      });
      return json({ accepted: true, membership });
    } catch {
      return json({ error: "The invitation is invalid, expired, already used, or does not match this signed-in email." }, 400);
    }
  }
  if (request4.method === "GET" && path === "/api/organization-memberships") {
    try {
      return json({ memberships: await listActiveOrganizationMemberships(env, actorSubject) });
    } catch {
      return json({ error: "Organization memberships could not be loaded." }, 503);
    }
  }
  if (request4.method === "GET" && path === "/api/organization-context") {
    const requestedOrganizationId = cleanText(url.searchParams.get("organization_id"), 80);
    try {
      if (requestedOrganizationId) {
        const membership2 = await resolveActiveOrganizationMembership(env, requestedOrganizationId, actorSubject);
        return membership2 ? json({ organization: membership2, selection_required: false }) : json({ error: "The selected organization is unavailable." }, 404);
      }
      const membership = await resolveUniqueActiveOrganizationMembership(env, actorSubject);
      if (membership) return json({ organization: membership, selection_required: false });
      const memberships = await listActiveOrganizationMemberships(env, actorSubject);
      return memberships.length > 1 ? json({ error: "Choose an organization before continuing.", selection_required: true, memberships }, 409) : json({ error: "No active organization membership is available.", selection_required: false }, 403);
    } catch {
      return json({ error: "Organization context could not be resolved." }, 503);
    }
  }
  const organizationMembersMatch = path.match(/^\/api\/organizations\/([^/]{16,80})\/members$/);
  if (organizationMembersMatch && request4.method === "GET") {
    try {
      return json({ members: await listOrganizationMembers(env, organizationMembersMatch[1], actorSubject) });
    } catch (error) {
      const denied = error instanceof Error && error.message === "organization_permission_denied";
      return json({ error: denied ? "Organization administrator permission is required." : "Organization members could not be loaded." }, denied ? 403 : 503);
    }
  }
  if (organizationMembersMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid organization membership update is required." }, 400);
    try {
      const updated = await updateOrganizationMembership(env, {
        organizationId: organizationMembersMatch[1],
        actorSubjectId: actorSubject,
        targetSubjectId: cleanText(body.subject_id, 255),
        role: cleanText(body.role, 20),
        status: cleanText(body.status, 20)
      });
      return updated ? json({ updated: true }) : json({ error: "The membership is no longer active or does not exist." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const status = code === "organization_permission_denied" || code === "organization_membership_role_forbidden" || code === "organization_membership_self_change_forbidden" ? 403 : code === "organization_last_owner_required" ? 409 : code === "organization_membership_update_invalid" ? 400 : 503;
      const messages = {
        organization_permission_denied: "Organization administrator permission is required.",
        organization_membership_role_forbidden: "Only an organization owner may manage owner or administrator memberships.",
        organization_membership_self_change_forbidden: "Administrators cannot change their own membership.",
        organization_last_owner_required: "The organization must retain at least one active owner.",
        organization_membership_update_invalid: "Choose a valid member, role, and membership status."
      };
      return json({ error: messages[code] ?? "The organization membership could not be updated." }, status);
    }
  }
  const organizationAuditMatch = path.match(/^\/api\/organizations\/([^/]{16,80})\/audit-events$/);
  if (organizationAuditMatch && request4.method === "GET") {
    try {
      return json({ events: await listOrganizationAuditEvents(env, organizationAuditMatch[1], actorSubject) });
    } catch (error) {
      const denied = error instanceof Error && error.message === "organization_permission_denied";
      return json({ error: denied ? "Organization administrator permission is required." : "Organization audit events could not be loaded." }, denied ? 403 : 503);
    }
  }
  if (path === "/api/tasks" && request4.method === "GET") {
    try {
      const status = url.searchParams.get("status");
      const tasks = await listTasks(env, ownerId, status, Number(url.searchParams.get("limit") ?? 100));
      return json({ tasks });
    } catch {
      return json({ error: "The task status or list limit is invalid." }, 400);
    }
  }
  if (path === "/api/tasks" && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid task request is required." }, 400);
    const priority = cleanText(body.priority, 20);
    const workspaceId = body.workspace_id === null || body.workspace_id === "" ? null : cleanText(body.workspace_id, 128);
    const dueValue = body.due_at === null || body.due_at === "" ? null : cleanText(body.due_at, 40);
    let dueAt = null;
    if (dueValue) {
      const timestamp = Date.parse(dueValue);
      if (!Number.isFinite(timestamp)) return json({ error: "The due date is invalid." }, 400);
      dueAt = new Date(timestamp).toISOString();
    }
    try {
      const task = await createTask(env, ownerId, actorSubject, {
        title: cleanText(body.title, 121),
        description: cleanText(body.description, 4001),
        priority: priority || "normal",
        workspaceId,
        dueAt
      });
      try {
        const event = await env.DB.prepare(
          "SELECT id, event_type FROM task_events WHERE owner_id = ? AND task_id = ? AND actor_id = ? ORDER BY created_at DESC, id DESC LIMIT 1"
        ).bind(ownerId, task.id, actorSubject).first();
        if (event && (event.event_type === "task.created" || event.event_type === "task.updated")) {
          await createTaskNotifications(env, {
            ownerId,
            actorSubject,
            taskId: task.id,
            taskEventId: event.id,
            eventType: event.event_type,
            title: task.title,
            status: task.status,
            priority: task.priority
          });
        }
      } catch {
      }
      return json({ task }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        task_title_invalid: "Task title must contain 1\u2013120 characters.",
        task_description_invalid: "Task description must be 4,000 characters or fewer.",
        task_priority_invalid: "Choose a valid task priority.",
        task_workspace_not_found: "The selected workspace does not exist in this account.",
        task_due_date_invalid: "The due date is invalid."
      };
      return json({ error: messages[code] ?? "The task could not be created." }, code === "task_workspace_not_found" ? 404 : 400);
    }
  }
  if (path === "/api/task-templates" && request4.method === "GET") {
    try {
      return json({ templates: await listTaskTemplates(env, ownerId) });
    } catch {
      return json({ error: "Task templates are unavailable until migration 0015 is applied." }, 503);
    }
  }
  if (path === "/api/task-templates" && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body || typeof body.task_id !== "string") return json({ error: "Choose a task to save as a template." }, 400);
    const offset = body.due_offset_days === null || body.due_offset_days === "" || body.due_offset_days === void 0 ? null : Number(body.due_offset_days);
    try {
      return json({ template: await createTaskTemplateFromTask(env, ownerId, body.task_id, offset) }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        task_template_due_offset_invalid: "Due offset must be between 0 and 365 days.",
        task_template_source_not_found: "The source task was not found in this account."
      };
      return json({ error: messages[code] ?? "The task template could not be created." }, code === "task_template_source_not_found" ? 404 : 400);
    }
  }
  const taskTemplateMatch = path.match(/^\/api\/task-templates\/([\w-]+)$/);
  if (taskTemplateMatch && request4.method === "DELETE") {
    const deleted = await deleteTaskTemplate(env, ownerId, taskTemplateMatch[1]);
    return deleted ? json({ deleted: true }) : json({ error: "Task template not found." }, 404);
  }
  const taskTemplateCreateMatch = path.match(/^\/api\/task-templates\/([\w-]+)\/tasks$/);
  if (taskTemplateCreateMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid workspace selection is required." }, 400);
    const workspaceId = body.workspace_id === null || body.workspace_id === "" || body.workspace_id === void 0 ? null : cleanText(body.workspace_id, 128);
    try {
      const task = await createTaskFromTemplate(env, ownerId, actorSubject, taskTemplateCreateMatch[1], workspaceId);
      return json({ task }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      return json({ error: code === "task_template_not_found" ? "Task template not found." : "A task could not be created from this template." }, code === "task_template_not_found" ? 404 : 400);
    }
  }
  const taskCommentsMatch = path.match(/^\/api\/tasks\/([\w-]+)\/comments$/);
  if (taskCommentsMatch && request4.method === "GET") {
    const task = await env.DB.prepare("SELECT id FROM tasks WHERE id = ? AND owner_id = ?").bind(taskCommentsMatch[1], ownerId).first();
    if (!task) return json({ error: "Task not found." }, 404);
    return json({ comments: await listTaskComments(env, ownerId, task.id) });
  }
  if (taskCommentsMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body || typeof body.body !== "string") return json({ error: "A comment is required." }, 400);
    try {
      return json({ comment: await createTaskComment(env, ownerId, actorSubject, taskCommentsMatch[1], cleanText(body.body, 2001)) }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        task_comment_body_invalid: "A comment must contain 1\u20132,000 characters.",
        task_comment_task_not_found: "Task not found."
      };
      return json({ error: messages[code] ?? "The comment could not be added." }, code === "task_comment_task_not_found" ? 404 : 400);
    }
  }
  const taskRunsMatch = path.match(/^\/api\/tasks\/([\w-]+)\/runs$/);
  if (taskRunsMatch && request4.method === "GET") {
    const task = await env.DB.prepare("SELECT id FROM tasks WHERE id = ? AND owner_id = ?").bind(taskRunsMatch[1], ownerId).first();
    if (!task) return json({ error: "Task not found." }, 404);
    return json({ runs: await listTaskRuns(env, ownerId, task.id) });
  }
  if (taskRunsMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid manual run request is required." }, 400);
    if (body.execution_mode && body.execution_mode !== "manual") {
      return json({ error: "Agent and automation execution are disabled. Only manual run records are available." }, 403);
    }
    try {
      const run = await createManualTaskRun(
        env,
        ownerId,
        actorSubject,
        taskRunsMatch[1],
        typeof body?.idempotency_key === "string" ? body.idempotency_key : void 0
      );
      return json({ run }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        task_run_task_not_found: "Task not found.",
        task_run_task_terminal: "Completed or cancelled tasks cannot start a new run.",
        task_run_idempotency_invalid: "The idempotency key is too long.",
        task_run_idempotency_conflict: "This idempotency key is already used for a different task run."
      };
      return json({ error: messages[code] ?? "The manual run could not be recorded." }, code === "task_run_task_not_found" ? 404 : 400);
    }
  }
  const taskRunRetryMatch = path.match(/^\/api\/task-runs\/([\w-]+)\/retry$/);
  if (taskRunRetryMatch && request4.method === "POST") {
    try {
      const run = await retryFailedTaskRun(env, ownerId, actorSubject, taskRunRetryMatch[1]);
      return json({ run });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        task_run_not_found: "Task run not found.",
        task_run_execution_disabled: "Only manual task runs can be retried. Agent and automation execution remain disabled.",
        task_run_retry_not_failed: "Only failed manual runs can be retried.",
        task_run_retry_limit_reached: "The maximum of five manual attempts has been reached.",
        task_run_task_not_found: "Task not found.",
        task_run_task_terminal: "Completed or cancelled tasks cannot be retried."
      };
      const status = code === "task_run_not_found" || code === "task_run_task_not_found" ? 404 : code === "task_run_execution_disabled" ? 403 : code === "task_run_retry_not_failed" || code === "task_run_retry_limit_reached" || code === "task_run_task_terminal" ? 409 : 500;
      return json({ error: messages[code] ?? "The failed task run could not be retried." }, status);
    }
  }
  const taskRunEventsMatch = path.match(/^\/api\/task-runs\/([\w-]+)\/events$/);
  if (taskRunEventsMatch && request4.method === "GET") {
    const run = await env.DB.prepare("SELECT id FROM task_runs WHERE id = ? AND owner_id = ?").bind(taskRunEventsMatch[1], ownerId).first();
    if (!run) return json({ error: "Task run not found." }, 404);
    return json({ events: await listTaskRunEvents(env, ownerId, run.id) });
  }
  const taskRunMatch = path.match(/^\/api\/task-runs\/([\w-]+)$/);
  if (taskRunMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    if (!body || typeof body.status !== "string") return json({ error: "A valid run status is required." }, 400);
    try {
      const run = await updateTaskRunStatus(
        env,
        ownerId,
        actorSubject,
        taskRunMatch[1],
        cleanText(body.status, 20),
        cleanText(body.result_summary, 2001),
        body.error_code ? cleanText(body.error_code, 81) : null
      );
      return run ? json({ run }) : json({ error: "Task run not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        task_run_execution_disabled: "Only manual task runs can be updated through this endpoint. Agent and automation execution remain disabled.",
        task_run_status_invalid: "Choose a valid task run status.",
        task_run_transition_invalid: "That task run status transition is not allowed.",
        task_run_summary_invalid: "The result summary must be 2,000 characters or fewer.",
        task_run_error_code_invalid: "The error code is invalid.",
        task_run_status_conflict: "This task run changed in another request. Refresh the task and retry your update."
      };
      return json({ error: messages[code] ?? "The task run could not be updated." }, code === "task_run_status_conflict" ? 409 : 400);
    }
  }
  const taskEventsMatch = path.match(/^\/api\/tasks\/([\w-]+)\/events$/);
  if (taskEventsMatch && request4.method === "GET") {
    const task = await env.DB.prepare("SELECT id FROM tasks WHERE id = ? AND owner_id = ?").bind(taskEventsMatch[1], ownerId).first();
    if (!task) return json({ error: "Task not found." }, 404);
    return json({ events: await listTaskEvents(env, ownerId, task.id) });
  }
  const taskDependenciesMatch = path.match(/^\/api\/tasks\/([\w-]+)\/dependencies$/);
  if (taskDependenciesMatch && request4.method === "GET") {
    const task = await env.DB.prepare("SELECT id FROM tasks WHERE id = ? AND owner_id = ?").bind(taskDependenciesMatch[1], ownerId).first();
    if (!task) return json({ error: "Task not found." }, 404);
    return json({ dependencies: await listTaskDependencies(env, ownerId, task.id) });
  }
  if (taskDependenciesMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    const dependsOnTaskId = cleanText(body?.depends_on_task_id, 128);
    if (!dependsOnTaskId) return json({ error: "Choose a task dependency." }, 400);
    try {
      await addTaskDependency(env, ownerId, actorSubject, taskDependenciesMatch[1], dependsOnTaskId);
      return json({ added: true }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        task_dependency_cycle: "This dependency would create a task cycle.",
        task_not_found: "One or both tasks were not found in this account."
      };
      return json({ error: messages[code] ?? "The dependency could not be added." }, 400);
    }
  }
  const taskRoutingPreviewMatch = path.match(/^\/api\/tasks\/([\w-]+)\/routing-preview$/);
  if (taskRoutingPreviewMatch && request4.method === "GET") {
    try {
      return json({ routing: await getTaskRoutingPreview(env, ownerId, taskRoutingPreviewMatch[1]) });
    } catch (error) {
      return json({ error: error instanceof Error && error.message === "task_not_found" ? "Task not found." : "Task routing preview is unavailable." }, 404);
    }
  }
  const taskMatch = path.match(/^\/api\/tasks\/([\w-]+)$/);
  if (taskMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid task update is required." }, 400);
    const input = {};
    if ("title" in body) input.title = cleanText(body.title, 121);
    if ("description" in body) input.description = cleanText(body.description, 4001);
    if ("priority" in body) input.priority = cleanText(body.priority, 20);
    if ("status" in body) input.status = cleanText(body.status, 30);
    if ("workspace_id" in body) input.workspaceId = body.workspace_id === null || body.workspace_id === "" ? null : cleanText(body.workspace_id, 128);
    if ("due_at" in body) {
      const dueValue = body.due_at === null || body.due_at === "" ? null : cleanText(body.due_at, 40);
      if (dueValue) {
        const timestamp = Date.parse(dueValue);
        if (!Number.isFinite(timestamp)) return json({ error: "The due date is invalid." }, 400);
        input.dueAt = new Date(timestamp).toISOString();
      } else input.dueAt = null;
    }
    try {
      const task = await updateTask(env, ownerId, actorSubject, taskMatch[1], input);
      if (task) {
        try {
          const event = await env.DB.prepare(
            "SELECT id, event_type FROM task_events WHERE owner_id = ? AND task_id = ? AND actor_id = ? ORDER BY created_at DESC, id DESC LIMIT 1"
          ).bind(ownerId, task.id, actorSubject).first();
          if (event && event.event_type === "task.updated") {
            await createTaskNotifications(env, {
              ownerId,
              actorSubject,
              taskId: task.id,
              taskEventId: event.id,
              eventType: "task.updated",
              title: task.title,
              status: task.status,
              priority: task.priority
            });
          }
        } catch {
        }
      }
      return task ? json({ task }) : json({ error: "Task not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        task_title_invalid: "Task title must contain 1\u2013120 characters.",
        task_description_invalid: "Task description must be 4,000 characters or fewer.",
        task_priority_invalid: "Choose a valid task priority.",
        task_status_invalid: "Choose a valid task status.",
        task_transition_invalid: "That task status transition is not allowed.",
        task_update_conflict: "This task changed in another request. Refresh the task and retry your update.",
        task_workspace_not_found: "The selected workspace does not exist in this account.",
        task_due_date_invalid: "The due date is invalid."
      };
      return json({ error: messages[code] ?? "The task could not be updated." }, code === "task_workspace_not_found" ? 404 : code === "task_update_conflict" ? 409 : 400);
    }
  }
  if (request4.method === "GET" && path === "/api/monitoring/incidents") {
    try {
      return json({ incidents: await listMonitoringIncidents(env, ownerId) });
    } catch {
      return json({ error: "Monitoring incident storage is unavailable until migration 0013 is applied." }, 503);
    }
  }
  if (request4.method === "POST" && path === "/api/monitoring/evaluate") {
    try {
      const result = await evaluateMonitoringIncidents(env, ownerId, actorSubject);
      try {
        await createMonitoringIncidentNotifications(env, {
          ownerId,
          actorSubject,
          incidents: result.incidents
        });
      } catch {
      }
      return json(result);
    } catch {
      return json({ error: "Monitoring evaluation could not be recorded. Confirm migration 0013 is available." }, 503);
    }
  }
  const monitoringIncidentEventsMatch = path.match(/^\/api\/monitoring\/incidents\/([\w-]+)\/events$/);
  if (monitoringIncidentEventsMatch && request4.method === "GET") {
    const incident = await env.DB.prepare("SELECT id FROM monitoring_incidents WHERE id = ? AND owner_id = ?").bind(monitoringIncidentEventsMatch[1], ownerId).first();
    if (!incident) return json({ error: "Monitoring incident not found." }, 404);
    return json({ events: await listMonitoringIncidentEvents(env, ownerId, incident.id) });
  }
  const monitoringIncidentMatch = path.match(/^\/api\/monitoring\/incidents\/([\w-]+)$/);
  if (monitoringIncidentMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid incident status is required." }, 400);
    try {
      const previous = await env.DB.prepare(
        "SELECT id, issue_code, severity, status, summary FROM monitoring_incidents WHERE id = ? AND owner_id = ?"
      ).bind(monitoringIncidentMatch[1], ownerId).first();
      const incident = await updateMonitoringIncident(
        env,
        ownerId,
        actorSubject,
        monitoringIncidentMatch[1],
        cleanText(body.status, 20)
      );
      if (incident && previous && incident.status !== previous.status) {
        try {
          await createMonitoringIncidentStatusNotifications(env, {
            ownerId,
            actorSubject,
            incident,
            previousStatus: previous.status
          });
        } catch {
        }
      }
      return incident ? json({ incident }) : json({ error: "Monitoring incident not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        monitoring_incident_status_invalid: "Choose a valid incident status.",
        monitoring_incident_transition_invalid: "That incident status transition is not allowed.",
        monitoring_incident_status_conflict: "The incident changed in another request. Refresh and try again."
      };
      return json({ error: messages[code] ?? "The incident could not be updated." }, 400);
    }
  }
  if (request4.method === "GET" && path === "/api/monitoring/overview") {
    try {
      return json({ monitoring: await getMonitoringOverview(env, ownerId) });
    } catch {
      return json({ error: "Monitoring data is not available until the required module migrations are applied." }, 503);
    }
  }
  if (request4.method === "GET" && path === "/api/analytics/snapshots") {
    try {
      return json({ snapshots: await listAnalyticsSnapshots(env, ownerId) });
    } catch {
      return json({ error: "Analytics snapshot storage is unavailable until migration 0014 is applied." }, 503);
    }
  }
  if (request4.method === "POST" && path === "/api/analytics/snapshots") {
    try {
      return json({ snapshot: await captureAnalyticsSnapshot(env, ownerId) }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      return json({ error: code === "analytics_snapshot_too_large" ? "The current analytics report is too large to snapshot." : "Analytics snapshot could not be recorded. Confirm migration 0014 is available." }, 503);
    }
  }
  if (request4.method === "GET" && path === "/api/analytics/projects") {
    return json({ projects: await getProjectAnalytics(env, ownerId) });
  }
  if (request4.method === "GET" && path === "/api/analytics/overview") {
    try {
      return json({ analytics: await getAnalyticsOverview(env, ownerId) });
    } catch {
      return json({ error: "Analytics data is not available until the required module migrations are applied." }, 503);
    }
  }
  if (request4.method === "GET" && path === "/api/mcp") {
    try {
      return json(await listMCPRegistry(env, ownerId));
    } catch {
      return json({ error: "MCP registry is unavailable until migration 0021 is applied." }, 503);
    }
  }
  if (request4.method === "POST" && ["/api/mcp-servers", "/api/mcp/servers"].includes(path)) {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid MCP server registration is required." }, 400);
    const serverName = cleanText(body.name, 121);
    const serverEndpoint = cleanText(body.endpoint_url, 2049);
    const blocked = await authorizeCredentialChange("mcp.server.create", "mcp_server_endpoint", serverEndpoint);
    if (blocked) return blocked;
    try {
      const server = await createMCPServer(env, ownerId, actorSubject, {
        name: serverName,
        transport: cleanText(body.transport, 40),
        endpointUrl: serverEndpoint,
        scopes: Array.isArray(body.granted_scopes) ? body.granted_scopes.filter((value) => typeof value === "string") : []
      });
      return json({ server }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        mcp_server_name_invalid: "Server name must contain 1\u2013120 characters.",
        mcp_transport_invalid: "Choose Streamable HTTP or SSE transport.",
        mcp_endpoint_invalid: "MCP endpoints must use public HTTPS URLs without embedded credentials or local/private hosts.",
        mcp_scopes_invalid: "Scopes must be up to 12 unique, valid identifiers."
      };
      return json({ error: messages[code] ?? "The MCP server could not be registered." }, 400);
    }
  }
  const mcpCredentialMatch = path.match(/^\/api\/mcp-servers\/([\w-]+)\/credential$/) || path.match(/^\/api\/mcp\/servers\/([\w-]+)\/credential$/);
  if (mcpCredentialMatch && request4.method === "PUT") {
    const body = await readSmallJson(request4, 24e3);
    if (!body || typeof body.credential !== "string" || new TextEncoder().encode(body.credential).byteLength < 1 || new TextEncoder().encode(body.credential).byteLength > 16384) return json({ error: "A valid MCP credential is required." }, 400);
    const target = await env.DB.prepare("SELECT id FROM mcp_servers WHERE id = ? AND owner_id = ?").bind(mcpCredentialMatch[1], ownerId).first();
    if (!target) return json({ error: "MCP server not found." }, 404);
    const blocked = await authorizeCredentialChange("mcp.credential.store", "mcp_server", mcpCredentialMatch[1]);
    if (blocked) return blocked;
    try {
      await storeMCPServerCredential(env, ownerId, actorSubject, mcpCredentialMatch[1], body.credential);
      return json({ credential_stored: true, execution_enabled: false });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        mcp_server_not_found: "MCP server not found.",
        mcp_credential_invalid: "Credential must contain 1\u201316,384 bytes."
      };
      return json({ error: messages[code] ?? "The encrypted MCP credential could not be stored." }, 400);
    }
  }
  if (mcpCredentialMatch && request4.method === "DELETE") {
    const target = await env.DB.prepare("SELECT id FROM mcp_servers WHERE id = ? AND owner_id = ?").bind(mcpCredentialMatch[1], ownerId).first();
    if (!target) return json({ error: "MCP server not found." }, 404);
    const blocked = await authorizeCredentialChange("mcp.credential.revoke", "mcp_server", mcpCredentialMatch[1]);
    if (blocked) return blocked;
    try {
      await revokeMCPServerCredential(env, ownerId, actorSubject, mcpCredentialMatch[1]);
      return json({ credential_revoked: true, execution_enabled: false });
    } catch {
      return json({ error: "MCP server not found." }, 404);
    }
  }
  const mcpReviewMatch = path.match(/^\/api\/mcp\/servers\/([\w-]+)\/trust$/);
  if (mcpReviewMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid MCP review update is required." }, 400);
    const trustLevel = cleanText(body.trust_level, 20);
    const requestedStatus = body.status === void 0 ? null : cleanText(body.status, 20);
    if (!["unreviewed", "reviewed", "trusted"].includes(trustLevel) || requestedStatus !== null && !["configured", "disabled", "revoked"].includes(requestedStatus)) {
      return json({ error: "Choose a valid MCP trust level and server status." }, 400);
    }
    const target = await env.DB.prepare("SELECT id FROM mcp_servers WHERE id = ? AND owner_id = ?").bind(mcpReviewMatch[1], ownerId).first();
    if (!target) return json({ error: "MCP server not found." }, 404);
    const blocked = await authorizeCredentialChange("mcp.server.review", "mcp_server", mcpReviewMatch[1]);
    if (blocked) return blocked;
    try {
      const updated = await updateMCPServerReview(
        env,
        ownerId,
        actorSubject,
        mcpReviewMatch[1],
        trustLevel,
        requestedStatus ? requestedStatus : void 0
      );
      return updated ? json({ updated: true, execution_enabled: false }) : json({ error: "MCP server not found or already revoked." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      return json({ error: code === "mcp_trust_invalid" ? "Choose a valid MCP trust level." : code === "mcp_status_invalid" ? "Choose a valid MCP server status." : "MCP server review could not be updated." }, 400);
    }
  }
  const mcpRevokeMatch = path.match(/^\/api\/mcp(?:-servers|\/servers)\/([\w-]+)\/revoke$/);
  if (mcpRevokeMatch && request4.method === "POST") {
    const target = await env.DB.prepare("SELECT id FROM mcp_servers WHERE id = ? AND owner_id = ?").bind(mcpRevokeMatch[1], ownerId).first();
    if (!target) return json({ error: "MCP server not found." }, 404);
    const blocked = await authorizeCredentialChange("mcp.server.revoke", "mcp_server", mcpRevokeMatch[1]);
    if (blocked) return blocked;
    const revoked = await revokeMCPServer(env, ownerId, actorSubject, mcpRevokeMatch[1]);
    return revoked ? json({ revoked: true, execution_enabled: false }) : json({ error: "MCP server not found." }, 404);
  }
  const mcpToolsMatch = path.match(/^\/api\/mcp-servers\/([\w-]+)\/tools$/) || path.match(/^\/api\/mcp\/servers\/([\w-]+)\/tools$/);
  if (mcpToolsMatch && request4.method === "POST") {
    const body = await readSmallJson(request4, 4e4);
    if (!body) return json({ error: "Valid MCP tool metadata is required." }, 400);
    const toolName = cleanText(body.name, 121);
    const blocked = await authorizeCredentialChange("mcp.tool.register", "mcp_tool", mcpToolsMatch[1] + ":" + toolName);
    if (blocked) return blocked;
    try {
      const inputSchema = body.input_schema && typeof body.input_schema === "object" && !Array.isArray(body.input_schema) ? body.input_schema : {};
      const outputSchema = body.output_schema && typeof body.output_schema === "object" && !Array.isArray(body.output_schema) ? body.output_schema : null;
      const tool = await registerMCPToolMetadata(env, ownerId, actorSubject, mcpToolsMatch[1], {
        name: toolName,
        description: cleanText(body.description, 2001),
        inputSchema,
        outputSchema,
        riskLevel: cleanText(body.risk_level, 40)
      });
      return json({ tool }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        mcp_server_not_found: "MCP server not found.",
        mcp_tool_metadata_invalid: "Tool name and description exceed their allowed limits.",
        mcp_tool_risk_invalid: "Choose a valid tool risk classification.",
        mcp_tool_schema_invalid: "Tool schemas must be JSON objects within the size limit."
      };
      return json({ error: messages[code] ?? "MCP tool metadata could not be recorded." }, 400);
    }
  }
  const mcpToolPreviewMatch = path.match(/^\/api\/mcp\/tools\/([\w-]+)\/preview$/);
  if (mcpToolPreviewMatch && request4.method === "GET") {
    const preview = await previewMCPTool(env, ownerId, mcpToolPreviewMatch[1]);
    return preview ? json({ preview }) : json({ error: "MCP tool metadata not found." }, 404);
  }
  if (request4.method === "GET" && path === "/api/ai-providers") {
    try {
      return json(await listAIProviderControlPlane(env, ownerId));
    } catch {
      return json({ error: "AI Provider configuration is unavailable until migration 0020 is applied." }, 503);
    }
  }
  if (request4.method === "POST" && path === "/api/ai-provider-connections") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid AI provider connection is required." }, 400);
    const providerKey = cleanText(body.provider_key, 40);
    const displayName = cleanText(body.display_name, 121);
    const accountLabel = cleanText(body.account_label, 161);
    const baseUrl = body.base_url === null || body.base_url === "" ? null : cleanText(body.base_url, 2049);
    const provider = getAIProviderDefinition(providerKey);
    if (!provider) return json({ error: "Choose a supported AI provider." }, 400);
    if (displayName.length < 1 || displayName.length > 120) return json({ error: "Connection name must contain 1\u2013120 characters." }, 400);
    if (accountLabel.length > 160) return json({ error: "Account label must be 160 characters or fewer." }, 400);
    if (baseUrl) {
      let parsed;
      try {
        parsed = new URL(baseUrl);
      } catch {
        return json({ error: "Custom provider URLs must be valid HTTPS URLs without embedded credentials." }, 400);
      }
      if (parsed.protocol !== "https:" || parsed.username || parsed.password || provider.key === "cloudflare_workers_ai") {
        return json({ error: "Custom provider URLs must be valid HTTPS URLs without embedded credentials." }, 400);
      }
    }
    const blocked = await authorizeCredentialChange("ai_provider.connection.create", "ai_provider_catalog", provider.key);
    if (blocked) return blocked;
    try {
      const connection = await createAIProviderConnection(env, ownerId, actorSubject, {
        providerKey: provider.key,
        displayName,
        accountLabel,
        baseUrl
      });
      return json({ connection }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        ai_provider_unsupported: "Choose a supported AI provider.",
        ai_provider_name_invalid: "Connection name must contain 1\u2013120 characters.",
        ai_provider_account_invalid: "Account label must be 160 characters or fewer.",
        ai_provider_url_invalid: "Custom provider URLs must be valid HTTPS URLs without embedded credentials."
      };
      return json({ error: messages[code] ?? "The AI provider connection could not be created." }, 400);
    }
  }
  const aiProviderCredentialMatch = path.match(/^\/api\/ai-provider-connections\/([\w-]+)\/credential$/);
  if (aiProviderCredentialMatch && request4.method === "PUT") {
    const body = await readSmallJson(request4, 24e3);
    if (!body || typeof body.credential !== "string" || new TextEncoder().encode(body.credential).byteLength < 1 || new TextEncoder().encode(body.credential).byteLength > 16384) return json({ error: "A valid provider credential is required." }, 400);
    const target = await env.DB.prepare("SELECT id FROM ai_provider_connections WHERE id = ? AND owner_id = ?").bind(aiProviderCredentialMatch[1], ownerId).first();
    if (!target) return json({ error: "AI provider connection not found." }, 404);
    const blocked = await authorizeCredentialChange("ai_provider.credential.store", "ai_provider_connection", aiProviderCredentialMatch[1]);
    if (blocked) return blocked;
    try {
      await storeAIProviderCredential(env, ownerId, actorSubject, aiProviderCredentialMatch[1], body.credential);
      return json({ credential_stored: true, execution_enabled: false });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        ai_provider_connection_not_found: "AI provider connection not found.",
        ai_provider_credential_not_required: "Cloudflare Workers AI uses a Worker binding and does not accept an API key here.",
        ai_provider_credential_invalid: "Credential must contain 1\u201316,384 bytes."
      };
      return json({ error: messages[code] ?? "The encrypted AI provider credential could not be stored." }, 400);
    }
  }
  if (aiProviderCredentialMatch && request4.method === "DELETE") {
    const target = await env.DB.prepare("SELECT id FROM ai_provider_connections WHERE id = ? AND owner_id = ?").bind(aiProviderCredentialMatch[1], ownerId).first();
    if (!target) return json({ error: "AI provider connection not found." }, 404);
    const blocked = await authorizeCredentialChange("ai_provider.credential.revoke", "ai_provider_connection", aiProviderCredentialMatch[1]);
    if (blocked) return blocked;
    try {
      await revokeAIProviderCredential(env, ownerId, actorSubject, aiProviderCredentialMatch[1]);
      return json({ credential_revoked: true, execution_enabled: false });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      return json({ error: code === "ai_provider_connection_not_found" ? "AI provider connection not found." : "The AI provider credential could not be revoked." }, 404);
    }
  }
  const aiProviderVerifyMatch = path.match(/^\/api\/ai-provider-connections\/([\w-]+)\/verify$/);
  if (aiProviderVerifyMatch && request4.method === "POST") {
    const connectionId = aiProviderVerifyMatch[1];
    const target = await env.DB.prepare("SELECT id FROM ai_provider_connections WHERE id = ? AND owner_id = ?").bind(connectionId, ownerId).first();
    if (!target) return json({ error: "AI provider connection not found." }, 404);
    const blocked = await authorizeCredentialChange("ai_provider.connection.verify", "ai_provider_connection", connectionId);
    if (blocked) return blocked;
    try {
      const verification = await verifyAIProviderConnection(env, ownerId, actorSubject, connectionId);
      return json({ verification });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        ai_provider_connection_not_found: "AI provider connection not found.",
        ai_provider_verification_unsupported: "Cloudflare Workers AI verification requires its separately authorized Worker binding.",
        ai_provider_custom_endpoint_verification_unsupported: "Custom provider endpoints are not contacted by credential verification.",
        ai_provider_credential_invalid: "The stored provider credential is invalid."
      };
      return json({ error: messages[code] ?? "The provider credential could not be verified." }, 400);
    }
  }
  if (request4.method === "POST" && path === "/api/ai-model-profiles") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid AI model profile is required." }, 400);
    const capabilities = Array.isArray(body.capabilities) ? body.capabilities.filter((value) => typeof value === "string") : [];
    const connectionId = cleanText(body.connection_id, 128);
    const modelKey = cleanText(body.model_key, 121);
    const blocked = await authorizeCredentialChange("ai_provider.model_profile.create", "ai_model_profile", connectionId + ":" + modelKey);
    if (blocked) return blocked;
    try {
      const model = await createAIModelProfile(env, ownerId, actorSubject, {
        connectionId,
        modelKey,
        displayName: cleanText(body.display_name, 121),
        capabilities,
        contextWindow: body.context_window === null || body.context_window === "" ? null : Number(body.context_window)
      });
      return json({ model }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        ai_provider_connection_not_found: "AI provider connection not found.",
        ai_model_key_invalid: "Model key format is invalid.",
        ai_model_name_invalid: "Model name must contain 1\u2013120 characters.",
        ai_model_capabilities_invalid: "Choose supported model capabilities.",
        ai_model_context_window_invalid: "Context window must be between 1 and 2,000,000 tokens."
      };
      return json({ error: messages[code] ?? "The AI model profile could not be created." }, 400);
    }
  }
  if (request4.method === "POST" && path === "/api/ai-routing-profiles") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid AI routing profile is required." }, 400);
    const fallbackIds = Array.isArray(body.fallback_profile_ids) ? body.fallback_profile_ids.filter((value) => typeof value === "string") : [];
    const routingName = cleanText(body.name, 121);
    const primaryModelProfileId = cleanText(body.primary_model_profile_id, 128);
    const blocked = await authorizeCredentialChange("ai_provider.routing_profile.create", "ai_routing_profile", routingName + ":" + primaryModelProfileId);
    if (blocked) return blocked;
    try {
      const profile = await createAIRoutingProfile(env, ownerId, actorSubject, {
        name: routingName,
        purpose: cleanText(body.purpose, 81),
        primaryModelProfileId,
        fallbackProfileIds: fallbackIds
      });
      return json({ profile }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        ai_route_name_invalid: "Routing profile name and purpose are required and bounded.",
        ai_route_fallback_invalid: "Choose up to five unique fallback profiles other than the primary.",
        ai_route_model_not_found: "All selected model profiles must belong to this account and be available."
      };
      return json({ error: messages[code] ?? "The AI routing profile could not be created." }, 400);
    }
  }
  const aiRoutingPreviewMatch = path.match(/^\/api\/ai-routing-profiles\/([\w-]+)\/preview$/);
  if (aiRoutingPreviewMatch && request4.method === "GET") {
    const preview = await previewAIRoutingProfile(env, ownerId, aiRoutingPreviewMatch[1]);
    return preview ? json({ preview }) : json({ error: "AI routing profile not found." }, 404);
  }
  if (request4.method === "GET" && path === "/api/automations/analytics") {
    const requestedDays = Number(new URL(request4.url).searchParams.get("days") ?? 30);
    return json(await getAutomationPerformanceAnalytics(env, ownerId, requestedDays));
  }
  if (request4.method === "GET" && path === "/api/automations") {
    return json({ workflows: await listAutomationWorkflows(env, ownerId) });
  }
  if (request4.method === "POST" && path === "/api/automations") {
    const body = await readSmallJson(request4, 6e4);
    if (!body) return json({ error: "A valid automation workflow is required." }, 400);
    const steps = Array.isArray(body.steps) ? body.steps.filter((step) => Boolean(step) && typeof step === "object" && !Array.isArray(step)) : [];
    try {
      const workflow = await createAutomationWorkflow(env, ownerId, actorSubject, {
        name: cleanText(body.name, 121),
        description: cleanText(body.description, 2001),
        steps
      });
      try {
        await createAutomationNotifications(env, {
          ownerId,
          actorSubject,
          eventKey: "workflow:" + String(workflow.id) + ":created",
          eventType: "automation.workflow.created",
          targetType: "automation_workflow",
          targetId: String(workflow.id),
          title: "Automation workflow created",
          message: String(workflow.name ?? "A new automation workflow was created.")
        });
      } catch {
      }
      return json({ workflow }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        automation_name_invalid: "Workflow name must contain 1\u2013120 characters.",
        automation_description_invalid: "Workflow description must be 2,000 characters or fewer.",
        automation_steps_invalid: "A workflow must contain 1\u201325 steps.",
        automation_action_invalid: "One or more steps use an unsupported action type.",
        automation_step_payload_invalid: "A step payload or condition exceeds its size limit.",
        automation_timeout_invalid: "Step timeout must be 100\u2013120,000 milliseconds.",
        automation_retry_invalid: "Step retry limit must be 0\u20133.",
        automation_task_title_invalid: "Task creation steps require a title of 1\u2013120 characters.",
        automation_task_reference_invalid: "Task update or approval steps require a valid task reference.",
        automation_task_not_found: "A referenced task was not found in this account.",
        automation_assignment_reference_invalid: "Agent assignment steps require valid task and agent references.",
        automation_agent_not_available: "The referenced agent is not available in this account.",
        automation_plan_reference_invalid: "Orchestrator steps require a valid plan reference.",
        automation_plan_not_found: "The referenced Orchestrator plan was not found in this account."
      };
      return json({ error: messages[code] ?? "The automation workflow could not be created." }, 400);
    }
  }
  const automationEventsMatch = path.match(/^\/api\/automations\/([\w-]+)\/events$/);
  if (automationEventsMatch && request4.method === "GET") {
    const workflow = await env.DB.prepare("SELECT id FROM automation_workflows WHERE id = ? AND owner_id = ?").bind(automationEventsMatch[1], ownerId).first();
    if (!workflow) return json({ error: "Automation workflow not found." }, 404);
    return json({ events: await listAutomationEvents(env, ownerId, workflow.id) });
  }
  const automationRunsMatch = path.match(/^\/api\/automations\/([\w-]+)\/runs$/);
  if (automationRunsMatch && request4.method === "GET") {
    const workflow = await env.DB.prepare("SELECT id FROM automation_workflows WHERE id = ? AND owner_id = ?").bind(automationRunsMatch[1], ownerId).first();
    if (!workflow) return json({ error: "Automation workflow not found." }, 404);
    return json({ runs: await listAutomationRuns(env, ownerId, workflow.id) });
  }
  if (automationRunsMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid dry-run planning request is required." }, 400);
    try {
      const run = await planAutomationRun(env, ownerId, actorSubject, automationRunsMatch[1], cleanText(body.idempotency_key, 129));
      try {
        await createAutomationNotifications(env, {
          ownerId,
          actorSubject,
          eventKey: "run:" + String(run.id) + ":planned",
          eventType: "automation.run.planned",
          targetType: "automation_run",
          targetId: String(run.id),
          title: "Automation dry-run planned",
          message: "A dry-run plan was recorded. No workflow steps were executed."
        });
      } catch {
      }
      return json({ run }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        automation_idempotency_invalid: "A valid idempotency key is required.",
        automation_idempotency_conflict: "This idempotency key was already used for another workflow.",
        automation_workflow_not_found: "Automation workflow not found.",
        automation_workflow_not_ready: "Only ready workflows can be planned.",
        automation_definition_invalid: "The saved workflow definition is invalid.",
        automation_steps_invalid: "The saved workflow must contain 1\u201325 valid steps.",
        automation_action_invalid: "The workflow contains an unsupported action.",
        automation_step_payload_invalid: "A step payload or condition exceeds its size limit.",
        automation_timeout_invalid: "Step timeout must be 100\u2013120,000 milliseconds.",
        automation_retry_invalid: "Step retry limit must be 0\u20133.",
        automation_task_title_invalid: "Task creation steps require a title of 1\u2013120 characters.",
        automation_task_reference_invalid: "Task update or approval steps require a valid task reference.",
        automation_task_not_found: "A referenced task was not found in this account.",
        automation_assignment_reference_invalid: "Agent assignment steps require valid task and agent references.",
        automation_agent_not_available: "The referenced agent is not available in this account.",
        automation_plan_reference_invalid: "Orchestrator steps require a valid plan reference.",
        automation_plan_not_found: "The referenced Orchestrator plan was not found in this account."
      };
      return json({ error: messages[code] ?? "The dry-run plan could not be created." }, 400);
    }
  }
  const automationVersionListMatch = path.match(/^\/api\/automations\/([\w-]+)\/versions$/);
  if (automationVersionListMatch && request4.method === "GET") {
    const workflow = await env.DB.prepare("SELECT id FROM automation_workflows WHERE id = ? AND owner_id = ?").bind(automationVersionListMatch[1], ownerId).first();
    if (!workflow) return json({ error: "Automation workflow not found." }, 404);
    return json({ versions: await listAutomationVersions(env, ownerId, workflow.id) });
  }
  const automationVersionsMatch = path.match(/^\/api\/automations\/([\w-]+)\/versions$/);
  if (automationVersionsMatch && request4.method === "POST") {
    const body = await readSmallJson(request4, 6e4);
    if (!body) return json({ error: "A valid workflow version is required." }, 400);
    const steps = Array.isArray(body.steps) ? body.steps.filter((step) => Boolean(step) && typeof step === "object" && !Array.isArray(step)) : [];
    try {
      const version = await createAutomationVersion(env, ownerId, actorSubject, automationVersionsMatch[1], steps);
      return json({ version }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        automation_workflow_not_found: "Automation workflow not found.",
        automation_version_requires_paused_workflow: "Pause or keep the workflow in draft before creating a new version.",
        automation_version_conflict: "The workflow changed in another request. Refresh and try again.",
        automation_steps_invalid: "A workflow version must contain 1\u201325 steps.",
        automation_action_invalid: "One or more steps use an unsupported action type.",
        automation_step_payload_invalid: "A step payload or condition exceeds its size limit.",
        automation_timeout_invalid: "Step timeout must be 100\u2013120,000 milliseconds.",
        automation_retry_invalid: "Step retry limit must be 0\u20133.",
        automation_task_title_invalid: "Task creation steps require a title of 1\u2013120 characters.",
        automation_task_reference_invalid: "Task update or approval steps require a valid task reference.",
        automation_task_not_found: "A referenced task was not found in this account.",
        automation_assignment_reference_invalid: "Agent assignment steps require valid task and agent references.",
        automation_agent_not_available: "The referenced agent is not available in this account.",
        automation_plan_reference_invalid: "Orchestrator steps require a valid plan reference.",
        automation_plan_not_found: "The referenced Orchestrator plan was not found in this account."
      };
      return json({ error: messages[code] ?? "The workflow version could not be created." }, 400);
    }
  }
  const automationStatusMatch = path.match(/^\/api\/automations\/([\w-]+)$/);
  if (automationStatusMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid workflow status is required." }, 400);
    try {
      const workflow = await updateAutomationWorkflowStatus(env, ownerId, actorSubject, automationStatusMatch[1], cleanText(body.status, 20));
      if (workflow) {
        try {
          await createAutomationNotifications(env, {
            ownerId,
            actorSubject,
            eventKey: "workflow:" + String(workflow.id) + ":status:" + String(workflow.status) + ":" + String(workflow.updated_at ?? ""),
            eventType: "automation.workflow.status.changed",
            targetType: "automation_workflow",
            targetId: String(workflow.id),
            title: "Automation workflow status changed",
            message: String(workflow.name ?? workflow.id) + " \xB7 " + String(workflow.status)
          });
        } catch {
        }
      }
      return workflow ? json({ workflow }) : json({ error: "Automation workflow not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        automation_status_invalid: "Choose a valid workflow status.",
        automation_status_transition_invalid: "That workflow status transition is not allowed.",
        automation_status_conflict: "The workflow changed in another request. Refresh and try again."
      };
      return json({ error: messages[code] ?? "The workflow status could not be updated." }, code === "automation_status_conflict" ? 409 : 400);
    }
  }
  const automationDependencyAnalysisMatch = path.match(/^\/api\/automations\/([\w-]+)\/dependency-analysis$/);
  if (automationDependencyAnalysisMatch && request4.method === "GET") {
    try {
      return json(await getAutomationDependencyAnalysis(env, ownerId, automationDependencyAnalysisMatch[1]));
    } catch (error) {
      if (error instanceof Error && error.message === "automation_workflow_not_found") return json({ error: "Automation workflow not found." }, 404);
      return json({ error: "Workflow dependencies could not be analyzed." }, 400);
    }
  }
  const automationScheduleConflictsMatch = path.match(/^\/api\/automations\/([\w-]+)\/schedule-conflicts$/);
  if (automationScheduleConflictsMatch && request4.method === "GET") {
    try {
      return json(await getAutomationScheduleConflicts(env, ownerId, automationScheduleConflictsMatch[1]));
    } catch (error) {
      if (error instanceof Error && error.message === "automation_workflow_not_found") {
        return json({ error: "Automation workflow not found." }, 404);
      }
      return json({ error: "Schedule conflicts could not be analyzed." }, 500);
    }
  }
  const automationTriggersMatch = path.match(/^\/api\/automations\/([\w-]+)\/triggers$/);
  if (automationTriggersMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid disabled trigger definition is required." }, 400);
    try {
      const trigger = await createAutomationTrigger(
        env,
        ownerId,
        actorSubject,
        automationTriggersMatch[1],
        cleanText(body.trigger_type, 20),
        body.config && typeof body.config === "object" && !Array.isArray(body.config) ? body.config : {}
      );
      try {
        await createAutomationNotifications(env, {
          ownerId,
          actorSubject,
          eventKey: "trigger:" + String(trigger.id) + ":created",
          eventType: "automation.trigger.created",
          targetType: "automation_trigger",
          targetId: String(trigger.id),
          title: "Automation trigger recorded",
          message: String(trigger.trigger_type ?? "manual") + " trigger recorded; execution remains disabled."
        });
      } catch {
      }
      return json({ trigger }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        automation_trigger_invalid: "Choose manual, schedule, or event trigger type.",
        automation_trigger_config_invalid: "Trigger configuration must be 2,000 characters or fewer.",
        automation_workflow_not_found: "Automation workflow not found."
      };
      return json({ error: messages[code] ?? "The disabled trigger could not be recorded." }, 400);
    }
  }
  const automationRunStepsMatch = path.match(/^\/api\/automation-runs\/([\w-]+)\/steps$/);
  if (automationRunStepsMatch && request4.method === "GET") {
    const run = await env.DB.prepare("SELECT id FROM automation_runs WHERE id = ? AND owner_id = ?").bind(automationRunStepsMatch[1], ownerId).first();
    if (!run) return json({ error: "Automation run not found." }, 404);
    return json({ steps: await listAutomationRunSteps(env, ownerId, run.id) });
  }
  const automationRunCancelMatch = path.match(/^\/api\/automation-runs\/([\w-]+)\/cancel$/);
  if (automationRunCancelMatch && request4.method === "POST") {
    try {
      const run = await cancelAutomationRun(env, ownerId, actorSubject, automationRunCancelMatch[1]);
      if (run && run.status === "cancelled") {
        try {
          await createAutomationNotifications(env, {
            ownerId,
            actorSubject,
            eventKey: "run:" + String(run.id) + ":cancelled",
            eventType: "automation.run.cancelled",
            targetType: "automation_run",
            targetId: String(run.id),
            title: "Automation dry-run cancelled",
            message: "The planned dry-run was cancelled. No workflow steps were executed."
          });
        } catch {
        }
      }
      return run ? json({ run }) : json({ error: "Automation run not found." }, 404);
    } catch {
      return json({ error: "The automation run changed in another request. Refresh and try again." }, 409);
    }
  }
  if (request4.method === "GET" && path === "/api/conversations") {
    return json({ conversations: await listConversations(env, ownerId) });
  }
  if (request4.method === "POST" && path === "/api/conversations") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid conversation is required." }, 400);
    const agentIds = Array.isArray(body.agent_ids) ? body.agent_ids.filter((value) => typeof value === "string") : [];
    try {
      const conversation = await createConversation(env, ownerId, actorSubject, {
        title: cleanText(body.title, 161),
        contextType: body.context_type === null || body.context_type === "" ? null : cleanText(body.context_type, 40),
        contextId: body.context_id === null || body.context_id === "" ? null : cleanText(body.context_id, 128),
        agentIds
      });
      return json({ conversation }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        conversation_title_invalid: "Conversation title must contain 1\u2013160 characters.",
        conversation_context_invalid: "Choose a valid context type and matching record.",
        conversation_context_not_found: "The selected context record was not found in this account.",
        conversation_agents_invalid: "Choose no more than 20 unique agent participants.",
        conversation_agent_not_found: "One or more agent profiles were not found in this account.",
        conversation_create_failed: "The conversation could not be created."
      };
      return json({ error: messages[code] ?? "The conversation could not be created." }, 400);
    }
  }
  const conversationMessagesMatch = path.match(/^\/api\/conversations\/([\w-]+)\/messages$/);
  if (conversationMessagesMatch && request4.method === "GET") {
    const conversation = await env.DB.prepare("SELECT id FROM conversations WHERE id = ? AND owner_id = ?").bind(conversationMessagesMatch[1], ownerId).first();
    if (!conversation) return json({ error: "Conversation not found." }, 404);
    return json({ messages: await listConversationMessages(env, ownerId, conversation.id) });
  }
  if (conversationMessagesMatch && request4.method === "POST") {
    const body = await readSmallJson(request4, 12e3);
    if (!body) return json({ error: "A valid message is required." }, 400);
    try {
      const message = await sendConversationMessage(
        env,
        ownerId,
        actorSubject,
        conversationMessagesMatch[1],
        cleanText(body.body, 8001),
        body.reply_to_id === null || body.reply_to_id === "" ? null : cleanText(body.reply_to_id, 128)
      );
      return json({ message }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        message_body_invalid: "Message must contain 1\u20138,000 characters.",
        conversation_not_found: "Conversation not found.",
        conversation_archived: "Archived conversations cannot receive new messages.",
        conversation_participant_required: "You must be an active conversation participant.",
        message_reply_target_not_found: "The reply target was not found in this conversation."
      };
      return json({ error: messages[code] ?? "The message could not be sent." }, 400);
    }
  }
  const conversationReadMatch = path.match(/^\/api\/conversations\/([\w-]+)\/read$/);
  if (conversationReadMatch && request4.method === "POST") {
    const updated = await markConversationRead(env, ownerId, actorSubject, conversationReadMatch[1]);
    return updated ? json({ marked_read: true }) : json({ error: "Conversation not found." }, 404);
  }
  const conversationEventsMatch = path.match(/^\/api\/conversations\/([\w-]+)\/events$/);
  if (conversationEventsMatch && request4.method === "GET") {
    const conversation = await env.DB.prepare("SELECT id FROM conversations WHERE id = ? AND owner_id = ?").bind(conversationEventsMatch[1], ownerId).first();
    if (!conversation) return json({ error: "Conversation not found." }, 404);
    return json({ events: await listConversationEvents(env, ownerId, conversation.id) });
  }
  const conversationMatch = path.match(/^\/api\/conversations\/([\w-]+)$/);
  if (conversationMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid conversation status is required." }, 400);
    try {
      const conversation = await updateConversationStatus(env, ownerId, actorSubject, conversationMatch[1], cleanText(body.status, 20));
      return conversation ? json({ conversation }) : json({ error: "Conversation not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        conversation_status_invalid: "Choose a valid conversation status.",
        conversation_status_conflict: "The conversation changed in another request. Refresh and try again."
      };
      return json({ error: messages[code] ?? "The conversation could not be updated." }, 400);
    }
  }
  if (request4.method === "GET" && path === "/api/ai-offices") {
    return json({ offices: await listAIOffices(env, ownerId), handoffs: await listAIOfficeHandoffs(env, ownerId) });
  }
  if (request4.method === "POST" && path === "/api/ai-offices") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid AI Office definition is required." }, 400);
    try {
      const office = await createAIOffice(env, ownerId, actorSubject, {
        name: cleanText(body.name, 101),
        slug: cleanText(body.slug, 81),
        description: cleanText(body.description, 2001),
        responsibilities: cleanText(body.responsibilities, 4001)
      });
      return json({ office }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        ai_office_name_invalid: "Office name must contain 1\u2013100 characters.",
        ai_office_slug_invalid: "Office name must produce a valid unique slug.",
        ai_office_description_invalid: "Office description or responsibilities exceed their limits.",
        ai_office_slug_conflict: "An office with this name or slug already exists.",
        ai_office_create_failed: "The AI Office could not be created."
      };
      return json({ error: messages[code] ?? "The AI Office could not be created." }, 400);
    }
  }
  const officeMembersMatch = path.match(/^\/api\/ai-offices\/([\w-]+)\/members$/);
  if (officeMembersMatch && request4.method === "GET") {
    return json({ members: await listAIOfficeMembers(env, ownerId, officeMembersMatch[1]) });
  }
  if (officeMembersMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid office membership is required." }, 400);
    try {
      const membership = await addAIOfficeMember(
        env,
        ownerId,
        actorSubject,
        officeMembersMatch[1],
        cleanText(body.agent_id, 128),
        cleanText(body.membership_role, 20) || "member"
      );
      return json({ membership }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        ai_office_role_invalid: "Choose a valid office role.",
        ai_office_member_target_not_found: "The office or agent profile was not found in this account.",
        ai_office_not_active: "Only active offices can receive members.",
        ai_office_member_exists: "This agent already has an active or pending membership."
      };
      return json({ error: messages[code] ?? "The office membership could not be added." }, 400);
    }
  }
  const officeResourcesMatch = path.match(/^\/api\/ai-offices\/([\w-]+)\/resources$/);
  if (officeResourcesMatch && request4.method === "GET") {
    return json({ resources: await listAIOfficeResources(env, ownerId, officeResourcesMatch[1]) });
  }
  if (officeResourcesMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid canonical resource reference is required." }, 400);
    try {
      const resource = await linkAIOfficeResource(
        env,
        ownerId,
        actorSubject,
        officeResourcesMatch[1],
        cleanText(body.resource_type, 40),
        cleanText(body.resource_id, 128)
      );
      return json({ resource }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        ai_office_resource_type_invalid: "Choose a supported canonical resource type.",
        ai_office_not_found: "The AI Office was not found.",
        ai_office_not_active: "Only active offices can receive resources.",
        ai_office_resource_not_found: "The canonical resource was not found in this account.",
        ai_office_resource_already_linked: "This resource is already linked to the office."
      };
      return json({ error: messages[code] ?? "The resource could not be linked." }, 400);
    }
  }
  const officeEventsMatch = path.match(/^\/api\/ai-offices\/([\w-]+)\/events$/);
  if (officeEventsMatch && request4.method === "GET") {
    return json({ events: await listAIOfficeEvents(env, ownerId, officeEventsMatch[1]) });
  }
  const officeStatusMatch = path.match(/^\/api\/ai-offices\/([\w-]+)$/);
  if (officeStatusMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid office status is required." }, 400);
    try {
      const office = await updateAIOfficeStatus(env, ownerId, actorSubject, officeStatusMatch[1], cleanText(body.status, 20));
      return office ? json({ office }) : json({ error: "AI Office not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        ai_office_status_invalid: "Choose a valid office status.",
        ai_office_status_transition_invalid: "That office status transition is not allowed."
      };
      return json({ error: messages[code] ?? "The office status could not be updated." }, 400);
    }
  }
  if (request4.method === "GET" && path === "/api/ai-office-handoffs") {
    const officeId = cleanText(url.searchParams.get("office_id"), 128) || void 0;
    return json({ handoffs: await listAIOfficeHandoffs(env, ownerId, officeId) });
  }
  if (request4.method === "POST" && path === "/api/ai-office-handoffs") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid office handoff is required." }, 400);
    try {
      const handoff = await createAIOfficeHandoff(
        env,
        ownerId,
        actorSubject,
        cleanText(body.source_office_id, 128),
        cleanText(body.target_office_id, 128),
        cleanText(body.task_id, 128),
        cleanText(body.notes, 2001)
      );
      return json({ handoff }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        ai_office_handoff_same_office: "Choose two different offices.",
        ai_office_handoff_notes_invalid: "Handoff notes must be 2,000 characters or fewer.",
        ai_office_handoff_target_not_found: "Both offices and the task must belong to this account.",
        ai_office_not_active: "Both offices must be active to coordinate a handoff.",
        ai_office_handoff_task_terminal: "Completed or cancelled tasks cannot be handed off."
      };
      return json({ error: messages[code] ?? "The office handoff could not be created." }, 400);
    }
  }
  const officeMembershipMatch = path.match(/^\/api\/ai-office-memberships\/([\w-]+)$/);
  if (officeMembershipMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid membership status is required." }, 400);
    try {
      const membership = await updateAIOfficeMemberStatus(env, ownerId, actorSubject, officeMembershipMatch[1], cleanText(body.status, 20));
      return membership ? json({ membership }) : json({ error: "Office membership not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        ai_office_membership_status_invalid: "Choose a valid membership status.",
        ai_office_membership_transition_invalid: "That membership transition is not allowed."
      };
      return json({ error: messages[code] ?? "The office membership could not be updated." }, 400);
    }
  }
  const officeHandoffMatch = path.match(/^\/api\/ai-office-handoffs\/([\w-]+)$/);
  if (officeHandoffMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid handoff status is required." }, 400);
    try {
      const handoff = await updateAIOfficeHandoffStatus(env, ownerId, actorSubject, officeHandoffMatch[1], cleanText(body.status, 20));
      return handoff ? json({ handoff }) : json({ error: "Office handoff not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        ai_office_handoff_status_invalid: "Choose a valid handoff status.",
        ai_office_handoff_transition_invalid: "That handoff transition is not allowed."
      };
      return json({ error: messages[code] ?? "The office handoff could not be updated." }, 400);
    }
  }
  if (request4.method === "GET" && path === "/api/central-agent/overview") {
    try {
      return json({
        profile: await getCentralAgentProfile(env, ownerId),
        overview: await getCentralAgentContext(env, ownerId),
        intakes: await listCentralAgentIntakes(env, ownerId)
      });
    } catch {
      return json({ error: "Central Agent context is unavailable until migration 0016 is applied." }, 503);
    }
  }
  if (request4.method === "POST" && path === "/api/central-agent/intakes") {
    const body = await readSmallJson(request4, 12e3);
    if (!body) return json({ error: "A valid task intake is required." }, 400);
    try {
      const intake = await submitCentralAgentIntake(env, ownerId, actorSubject, {
        title: cleanText(body.title, 121),
        requestText: cleanText(body.request_text, 4001),
        priority: cleanText(body.priority, 20) || "normal",
        idempotencyKey: cleanText(body.idempotency_key, 129)
      });
      return json({ intake }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        central_agent_title_invalid: "Task title must contain 1\u2013120 characters.",
        central_agent_request_invalid: "Describe the request in 1\u20134,000 characters.",
        central_agent_idempotency_invalid: "A valid idempotency key is required.",
        central_agent_priority_invalid: "Choose a valid task priority.",
        central_agent_idempotency_conflict: "This idempotency key was already used for a different task request. Submit the request again with a new key."
      };
      return json({ error: messages[code] ?? "Central Agent could not accept this task intake." }, code === "central_agent_idempotency_conflict" ? 409 : 400);
    }
  }
  if (request4.method === "GET" && path === "/api/orchestration-plans") {
    return json({ plans: await listOrchestrationPlans(env, ownerId) });
  }
  if (request4.method === "POST" && path === "/api/orchestration-plans") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid orchestration plan is required." }, 400);
    const taskIds = Array.isArray(body.task_ids) ? body.task_ids.filter((value) => typeof value === "string") : [];
    try {
      const plan = await createOrchestrationPlan(
        env,
        ownerId,
        actorSubject,
        cleanText(body.title, 121),
        cleanText(body.description, 2001),
        taskIds
      );
      return json({ plan }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        orchestration_title_invalid: "Plan title must contain 1\u2013120 characters.",
        orchestration_description_invalid: "Plan description must be 2,000 characters or fewer.",
        orchestration_tasks_invalid: "Select 1\u201350 unique tasks.",
        orchestration_task_not_found: "One or more tasks were not found in this account."
      };
      return json({ error: messages[code] ?? "The orchestration plan could not be created." }, code === "orchestration_task_not_found" ? 404 : 400);
    }
  }
  const orchestrationSimulationMatch = path.match(/^\/api\/orchestration-plans\/([\w-]+)\/simulation$/);
  if (orchestrationSimulationMatch && request4.method === "GET") {
    const simulation = await simulateOrchestrationPlan(env, ownerId, orchestrationSimulationMatch[1]);
    return simulation ? json({ simulation }) : json({ error: "Orchestration plan not found." }, 404);
  }
  const orchestrationEventsMatch = path.match(/^\/api\/orchestration-plans\/([\w-]+)\/events$/);
  if (orchestrationEventsMatch && request4.method === "GET") {
    const plan = await env.DB.prepare("SELECT id FROM orchestration_plans WHERE id = ? AND owner_id = ?").bind(orchestrationEventsMatch[1], ownerId).first();
    if (!plan) return json({ error: "Orchestration plan not found." }, 404);
    return json({ events: await listOrchestrationEvents(env, ownerId, plan.id) });
  }
  const orchestrationPlanMatch = path.match(/^\/api\/orchestration-plans\/([\w-]+)$/);
  if (orchestrationPlanMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid plan status is required." }, 400);
    try {
      const plan = await updateOrchestrationPlanStatus(
        env,
        ownerId,
        actorSubject,
        orchestrationPlanMatch[1],
        cleanText(body.status, 20)
      );
      return plan ? json({ plan }) : json({ error: "Orchestration plan not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        orchestration_status_invalid: "Choose a valid plan status.",
        orchestration_transition_invalid: "That plan status transition is not allowed.",
        orchestration_plan_empty: "A plan needs at least one task.",
        orchestration_task_cancelled: "A plan cannot be readied while one of its tasks is cancelled.",
        orchestration_dependency_order_invalid: "Order dependent tasks after the tasks they depend on.",
        orchestration_external_dependency_unresolved: "Complete dependencies outside this plan before marking it ready.",
        orchestration_tasks_incomplete: "Complete every task in the plan before marking it completed.",
        orchestration_status_conflict: "The plan changed in another request. Refresh and try again."
      };
      return json({ error: messages[code] ?? "The orchestration plan could not be updated." }, code === "orchestration_status_conflict" ? 409 : 400);
    }
  }
  if (request4.method === "GET" && path === "/api/agents") {
    return json({ agents: await listAgents(env, ownerId) });
  }
  if (request4.method === "POST" && path === "/api/agents") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid agent profile is required." }, 400);
    const rawCapabilities = Array.isArray(body.capabilities) ? body.capabilities.filter((value) => typeof value === "string") : typeof body.capabilities === "string" ? body.capabilities.split(",") : [];
    try {
      const agent = await createAgent(env, ownerId, actorSubject, {
        displayName: cleanText(body.display_name, 101),
        role: cleanText(body.role, 81),
        description: cleanText(body.description, 2001),
        agentType: cleanText(body.agent_type, 20) || "ai",
        providerKey: body.provider_key === null || body.provider_key === "" ? null : cleanText(body.provider_key, 40),
        modelKey: body.model_key === null || body.model_key === "" ? null : cleanText(body.model_key, 100),
        capabilities: rawCapabilities.map((value) => value.trim()).filter(Boolean),
        operatingMode: cleanText(body.operating_mode, 30) || "manual_only"
      });
      return json({ agent }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        agent_name_invalid: "Agent name must contain 1\u2013100 characters.",
        agent_role_invalid: "Agent role must contain 1\u201380 characters.",
        agent_description_invalid: "Agent description must be 2,000 characters or fewer.",
        agent_type_invalid: "Choose a valid agent type.",
        agent_mode_invalid: "Choose a valid operating mode.",
        agent_provider_invalid: "The provider key is invalid.",
        agent_model_invalid: "The model key is invalid."
      };
      return json({ error: messages[code] ?? "The agent profile could not be created." }, 400);
    }
  }
  if (request4.method === "GET" && path === "/api/agent-performance") {
    return json({ agents: await getAgentPerformanceOverview(env, ownerId), scope: "assignment_outcomes_only" });
  }
  if (request4.method === "GET" && path === "/api/agent-assignments") {
    const taskId = cleanText(url.searchParams.get("task_id"), 128) || void 0;
    return json({ assignments: await listAgentAssignments(env, ownerId, taskId) });
  }
  if (request4.method === "GET" && path === "/api/agent-events") {
    const requestedLimit = Number(url.searchParams.get("limit") ?? 50);
    const requestedOffset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number.isSafeInteger(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 100) : 50;
    const offset = Number.isSafeInteger(requestedOffset) ? Math.min(Math.max(requestedOffset, 0), 1e6) : 0;
    const [events, total] = await Promise.all([
      listAgentEvents(env, ownerId, limit, offset),
      env.DB.prepare("SELECT COUNT(*) AS total FROM agent_events WHERE owner_id = ?").bind(ownerId).first()
    ]);
    const totalCount = Number(total?.total ?? 0);
    return json({ events, page: { limit, offset, total: totalCount, has_more: offset + events.length < totalCount } });
  }
  const agentMatch = path.match(/^\/api\/agents\/([\w-]+)$/);
  if (agentMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    const status = cleanText(body?.status, 20);
    try {
      const agent = await updateAgentStatus(env, ownerId, actorSubject, agentMatch[1], status);
      return agent ? json({ agent }) : json({ error: "Agent not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        agent_status_invalid: "Choose a valid agent status.",
        agent_status_transition_invalid: "That agent status transition is not allowed.",
        agent_status_conflict: "This agent profile changed in another request. Refresh and retry your update."
      };
      return json({ error: messages[code] ?? "The agent profile could not be updated." }, code === "agent_status_conflict" ? 409 : 400);
    }
  }
  const taskAssignmentMatch = path.match(/^\/api\/tasks\/([\w-]+)\/assignment$/);
  if (taskAssignmentMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    const agentId = cleanText(body?.agent_id, 128);
    const notes = cleanText(body?.notes, 1001);
    if (!agentId) return json({ error: "Choose an available agent." }, 400);
    try {
      const assignment = await assignAgentToTask(env, ownerId, actorSubject, taskAssignmentMatch[1], agentId, notes);
      return json({ assignment }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        agent_assignment_target_not_found: "The task or agent was not found in this account.",
        agent_not_available: "Only an available agent can receive a proposed assignment.",
        task_already_assigned: "This task already has an open agent assignment.",
        agent_assignment_task_terminal: "Completed or cancelled tasks cannot receive new agent assignments.",
        agent_assignment_task_blocked: "Blocked tasks must be unblocked before they can receive an agent assignment."
      };
      return json({ error: messages[code] ?? "The task assignment could not be created." }, code === "task_already_assigned" || code === "agent_assignment_task_blocked" ? 409 : 400);
    }
  }
  const assignmentMatch = path.match(/^\/api\/agent-assignments\/([\w-]+)$/);
  if (assignmentMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    const status = cleanText(body?.status, 20);
    try {
      const assignment = await updateAgentAssignment(env, ownerId, actorSubject, assignmentMatch[1], status);
      return assignment ? json({ assignment }) : json({ error: "Assignment not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        agent_assignment_status_invalid: "Choose a valid assignment status.",
        agent_assignment_transition_invalid: "That assignment status transition is not allowed.",
        agent_assignment_conflict: "This assignment changed in another request. Refresh and retry your update."
      };
      return json({ error: messages[code] ?? "The assignment could not be updated." }, code === "agent_assignment_conflict" ? 409 : 400);
    }
  }
  if (request4.method === "GET" && path === "/api/agent-governance") {
    return json({ governance: await getAgentGovernanceOverview(env, ownerId) });
  }
  const agentVersionMatch = path.match(/^\/api\/agents\/([\w-]+)\/versions$/);
  if (agentVersionMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid agent version snapshot is required." }, 400);
    const rawCapabilities = Array.isArray(body.capabilities) ? body.capabilities.filter((value) => typeof value === "string") : typeof body.capabilities === "string" ? body.capabilities.split(",") : void 0;
    try {
      const version = await createAgentVersion(env, ownerId, actorSubject, agentVersionMatch[1], {
        ...body.display_name === void 0 ? {} : { displayName: cleanText(body.display_name, 101) },
        ...body.role === void 0 ? {} : { role: cleanText(body.role, 81) },
        ...body.description === void 0 ? {} : { description: cleanText(body.description, 2001) },
        ...rawCapabilities === void 0 ? {} : { capabilities: rawCapabilities.map((value) => value.trim()).filter(Boolean) },
        changeNote: cleanText(body.change_note, 501)
      });
      return json({ version }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        agent_not_found: "Agent not found.",
        agent_archived: "Archived agent profiles cannot be versioned.",
        agent_name_invalid: "Agent name must contain 1\u2013100 characters.",
        agent_role_invalid: "Agent role must contain 1\u201380 characters.",
        agent_description_invalid: "Agent description must be 2,000 characters or fewer.",
        agent_version_note_invalid: "A change note of 1\u2013500 characters is required.",
        agent_capability_invalid: "Each capability must be 80 characters or fewer.",
        agent_version_conflict: "This profile changed concurrently. Refresh and create the version again."
      };
      return json({ error: messages[code] ?? "Agent version could not be created." }, code === "agent_version_conflict" ? 409 : 400);
    }
  }
  const agentVersionRestoreMatch = path.match(/^\/api\/agent-versions\/([\w-]+)\/restore$/);
  if (agentVersionRestoreMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid agent version restore request is required." }, 400);
    try {
      const version = await restoreAgentVersion(
        env,
        ownerId,
        actorSubject,
        cleanText(body.agent_id, 80),
        agentVersionRestoreMatch[1],
        cleanText(body.change_note, 401)
      );
      return json({ version, restored_as_new_version: true }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        agent_not_found: "Agent not found.",
        agent_version_not_found: "The selected version does not belong to this agent or workspace.",
        agent_version_snapshot_invalid: "The selected version snapshot is invalid and cannot be restored.",
        agent_version_note_invalid: "A restore note of 1\u2013400 characters is required.",
        agent_archived: "Archived agent profiles cannot be restored.",
        agent_version_conflict: "This profile changed concurrently. Refresh and try again."
      };
      const status = code === "agent_not_found" || code === "agent_version_not_found" ? 404 : code === "agent_version_conflict" ? 409 : 400;
      return json({ error: messages[code] ?? "Agent version could not be restored." }, status);
    }
  }
  const agentPermissionRequestMatch = path.match(/^\/api\/agents\/([\w-]+)\/permissions$/);
  if (agentPermissionRequestMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid permission request is required." }, 400);
    try {
      const permission = await requestAgentPermission(
        env,
        ownerId,
        actorSubject,
        agentPermissionRequestMatch[1],
        cleanText(body.permission_key, 40),
        cleanText(body.justification, 501)
      );
      return json({ permission, effective: false }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        agent_not_found: "Agent not found.",
        agent_permission_invalid: "Choose a supported permission.",
        agent_permission_justification_invalid: "A justification of 1\u2013500 characters is required."
      };
      return json({ error: messages[code] ?? "Permission request could not be recorded." }, 400);
    }
  }
  const agentPermissionMatch = path.match(/^\/api\/agent-permissions\/([\w-]+)$/);
  if (agentPermissionMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    try {
      const permission = await reviewAgentPermission(
        env,
        ownerId,
        actorSubject,
        agentPermissionMatch[1],
        cleanText(body?.status, 20)
      );
      return permission ? json({ permission, effective: false }) : json({ error: "Permission request not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        agent_permission_status_invalid: "Choose approved, revoked, or blocked.",
        agent_permission_execution_disabled: "Provider writes, MCP calls, and paid AI permissions cannot be approved while execution is disabled.",
        agent_permission_terminal: "A revoked or blocked permission request is terminal.",
        agent_permission_conflict: "This permission changed concurrently. Refresh and retry."
      };
      return json({ error: messages[code] ?? "Permission review failed." }, code === "agent_permission_conflict" ? 409 : 400);
    }
  }
  const agentTrustMatch = path.match(/^\/api\/agents\/([\w-]+)\/trust-assessments$/);
  if (agentTrustMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body || ["identity_verified", "profile_reviewed", "capabilities_reviewed", "permissions_reviewed", "history_reviewed"].some((key) => typeof body[key] !== "boolean")) {
      return json({ error: "Complete all five trust review checks with explicit true or false values." }, 400);
    }
    try {
      const assessment = await createAgentTrustAssessment(env, ownerId, actorSubject, agentTrustMatch[1], {
        identityVerified: body.identity_verified,
        profileReviewed: body.profile_reviewed,
        capabilitiesReviewed: body.capabilities_reviewed,
        permissionsReviewed: body.permissions_reviewed,
        historyReviewed: body.history_reviewed,
        riskLevel: cleanText(body.risk_level, 10),
        rationale: cleanText(body.rationale, 1001)
      });
      return json({ assessment }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        agent_not_found: "Agent not found.",
        agent_trust_risk_invalid: "Choose low, medium, or high risk.",
        agent_trust_rationale_invalid: "A rationale of 1\u20131,000 characters is required."
      };
      return json({ error: messages[code] ?? "Trust assessment could not be recorded." }, 400);
    }
  }
  const agentRecoveryMatch = path.match(/^\/api\/agents\/([\w-]+)\/recovery-cases$/);
  if (agentRecoveryMatch && request4.method === "POST") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid recovery case is required." }, 400);
    try {
      const recoveryCase = await createAgentRecoveryCase(env, ownerId, actorSubject, agentRecoveryMatch[1], {
        assignmentId: body.assignment_id ? cleanText(body.assignment_id, 128) : null,
        failureCategory: cleanText(body.failure_category, 30),
        summary: cleanText(body.summary, 2001)
      });
      return json({ recoveryCase, automatic_retry: false }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        agent_not_found: "Agent not found.",
        agent_recovery_category_invalid: "Choose a supported failure category.",
        agent_recovery_summary_invalid: "A failure summary of 1\u20132,000 characters is required.",
        agent_recovery_assignment_not_found: "The linked assignment was not found for this agent."
      };
      return json({ error: messages[code] ?? "Recovery case could not be created." }, 400);
    }
  }
  const agentRecoveryCaseMatch = path.match(/^\/api\/agent-recovery-cases\/([\w-]+)$/);
  if (agentRecoveryCaseMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4);
    try {
      const recoveryCase = await updateAgentRecoveryCase(env, ownerId, actorSubject, agentRecoveryCaseMatch[1], {
        status: cleanText(body?.status, 20),
        resolutionNote: cleanText(body?.resolution_note, 1001)
      });
      return recoveryCase ? json({ recoveryCase, automatic_retry: false }) : json({ error: "Recovery case not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        agent_recovery_status_invalid: "Choose a supported recovery status.",
        agent_recovery_transition_invalid: "That recovery status transition is not allowed.",
        agent_recovery_resolution_invalid: "Resolution notes must be 1,000 characters or fewer.",
        agent_recovery_conflict: "This recovery case changed concurrently. Refresh and retry."
      };
      return json({ error: messages[code] ?? "Recovery case could not be updated." }, code === "agent_recovery_conflict" ? 409 : 400);
    }
  }
  if (request4.method === "GET" && path === "/api/knowledge/freshness") {
    return json({ freshness: await getKnowledgeFreshnessReport(env, ownerId) });
  }
  if (request4.method === "GET" && path === "/api/knowledge/index/status") {
    try {
      return json({ index: await getKnowledgeSearchIndexStatus(env, ownerId) });
    } catch {
      return json({ error: "The Knowledge search index is not available yet." }, 503);
    }
  }
  if (request4.method === "POST" && path === "/api/knowledge/index/backfill") {
    const body = await readSmallJson(request4) ?? {};
    const cursor = cleanText(body.cursor, 128);
    const limit = Number(body.limit ?? 10);
    try {
      const result = await backfillKnowledgeSearchIndex(env, ownerId, cursor, limit);
      const index = await getKnowledgeSearchIndexStatus(env, ownerId);
      return json({ ...result, index });
    } catch {
      return json({ error: "The Knowledge search index backfill could not be completed." }, 503);
    }
  }
  if (request4.method === "POST" && path === "/api/knowledge/index/verify") {
    const body = await readSmallJson(request4) ?? {};
    const cursor = cleanText(body.cursor, 128);
    const limit = Number(body.limit ?? 10);
    try {
      const result = await verifyKnowledgeSearchIndex(env, ownerId, cursor, limit);
      const index = await getKnowledgeSearchIndexStatus(env, ownerId);
      return json({ ...result, index });
    } catch {
      return json({ error: "The Knowledge search index verification could not be completed." }, 503);
    }
  }
  if (request4.method === "GET" && path === "/api/knowledge/history-analysis") {
    const requestedDays = Number(new URL(request4.url).searchParams.get("days") ?? 30);
    return json({ analysis: await getKnowledgeHistoryAnalysis(env, ownerId, requestedDays) });
  }
  if (request4.method === "GET" && path === "/api/knowledge/graph") {
    return json({ graph: await getKnowledgeRelationshipGraph(env, ownerId) });
  }
  if (request4.method === "POST" && path === "/api/knowledge/relationships") {
    const body = await readSmallJson(request4, 4096);
    if (!body) return json({ error: "A valid Knowledge relationship is required." }, 400);
    try {
      const relationship = await createKnowledgeRelationship(env, ownerId, actorSubject, {
        sourceDocumentId: cleanText(body.source_document_id, 128),
        targetDocumentId: cleanText(body.target_document_id, 128),
        relationshipType: cleanText(body.relationship_type, 32),
        description: cleanText(body.description, 501)
      });
      return json({ relationship }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        knowledge_relationship_type_invalid: "Choose a supported relationship type.",
        knowledge_relationship_documents_invalid: "Choose two different Knowledge documents.",
        knowledge_relationship_description_invalid: "Relationship description must be 500 characters or fewer.",
        knowledge_document_not_found: "Both documents must exist in your workspace."
      };
      const status = code === "knowledge_document_not_found" ? 404 : 400;
      return json({ error: messages[code] ?? "The Knowledge relationship could not be created." }, status);
    }
  }
  const knowledgeRelationshipMatch = path.match(/^\/api\/knowledge\/relationships\/([\w-]+)$/);
  if (knowledgeRelationshipMatch && request4.method === "DELETE") {
    const removed = await deleteKnowledgeRelationship(env, ownerId, actorSubject, knowledgeRelationshipMatch[1]);
    return removed ? json({ deleted: true }) : json({ error: "Knowledge relationship not found." }, 404);
  }
  if (request4.method === "GET" && path === "/api/knowledge") {
    try {
      const query = cleanText(url.searchParams.get("q"), 121);
      const status = cleanText(url.searchParams.get("status"), 20) || null;
      const documents = await listKnowledgeDocuments(env, ownerId, query, status, Number(url.searchParams.get("limit") ?? 100));
      return json({ documents });
    } catch {
      return json({ error: "The Knowledge search filters are invalid." }, 400);
    }
  }
  if (request4.method === "POST" && path === "/api/knowledge") {
    const body = await readSmallJson(request4, 6e4);
    if (!body) return json({ error: "A valid Knowledge document is required." }, 400);
    const tags = Array.isArray(body.tags) ? body.tags.filter((value) => typeof value === "string") : [];
    try {
      const document = await createKnowledgeDocument(env, ownerId, actorSubject, {
        title: cleanText(body.title, 161),
        description: cleanText(body.description, 2001),
        content: typeof body.content === "string" ? body.content.slice(0, 50001) : "",
        sourceType: cleanText(body.source_type, 20) || "note",
        sourceUrl: body.source_url === null || body.source_url === "" ? null : cleanText(body.source_url, 2049),
        tags
      });
      return json({ document }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        knowledge_title_invalid: "Document title must contain 1\u2013160 characters.",
        knowledge_description_invalid: "Document description must be 2,000 characters or fewer.",
        knowledge_content_invalid: "Document content must be 50,000 characters or fewer.",
        knowledge_source_type_invalid: "Choose a valid Knowledge source type.",
        knowledge_source_url_invalid: "Link sources must use a valid HTTPS URL without embedded credentials."
      };
      return json({ error: messages[code] ?? "The Knowledge document could not be created." }, 400);
    }
  }
  const knowledgeVersionRestoreMatch = path.match(/^\/api\/knowledge\/([\w-]+)\/versions\/([\w-]+)\/restore$/);
  if (knowledgeVersionRestoreMatch && request4.method === "POST") {
    const body = await readSmallJson(request4, 2048);
    if (!body) return json({ error: "A valid Knowledge restore request is required." }, 400);
    try {
      const document = await restoreKnowledgeVersion(
        env,
        ownerId,
        actorSubject,
        knowledgeVersionRestoreMatch[1],
        knowledgeVersionRestoreMatch[2],
        cleanText(body.change_note, 501)
      );
      return json({ document, restored_as_new_version: true }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        knowledge_document_not_found: "Knowledge document not found.",
        knowledge_version_not_found: "The selected version does not belong to this document or workspace.",
        knowledge_version_snapshot_invalid: "The selected Knowledge version is invalid and cannot be restored.",
        knowledge_restore_note_invalid: "A restore note of 1\u2013500 characters is required.",
        knowledge_version_already_current: "The selected version already matches the current document."
      };
      const status = code === "knowledge_document_not_found" || code === "knowledge_version_not_found" ? 404 : 400;
      return json({ error: messages[code] ?? "Knowledge version could not be restored." }, status);
    }
  }
  const knowledgeVersionsMatch = path.match(/^\/api\/knowledge\/([\w-]+)\/versions$/);
  if (knowledgeVersionsMatch && request4.method === "GET") {
    const document = await getKnowledgeDocument(env, ownerId, knowledgeVersionsMatch[1]);
    if (!document) return json({ error: "Knowledge document not found." }, 404);
    return json({ versions: await listKnowledgeVersions(env, ownerId, document.id) });
  }
  const knowledgeEventsMatch = path.match(/^\/api\/knowledge\/([\w-]+)\/events$/);
  if (knowledgeEventsMatch && request4.method === "GET") {
    const document = await getKnowledgeDocument(env, ownerId, knowledgeEventsMatch[1]);
    if (!document) return json({ error: "Knowledge document not found." }, 404);
    return json({ events: await listKnowledgeEvents(env, ownerId, document.id) });
  }
  const knowledgeMatch = path.match(/^\/api\/knowledge\/([\w-]+)$/);
  if (knowledgeMatch && request4.method === "GET") {
    const document = await getKnowledgeDocument(env, ownerId, knowledgeMatch[1]);
    return document ? json({ document }) : json({ error: "Knowledge document not found." }, 404);
  }
  if (knowledgeMatch && request4.method === "PATCH") {
    const body = await readSmallJson(request4, 6e4);
    if (!body) return json({ error: "A valid Knowledge update is required." }, 400);
    const input = {};
    if ("title" in body) input.title = cleanText(body.title, 161);
    if ("description" in body) input.description = cleanText(body.description, 2001);
    if ("content" in body) input.content = typeof body.content === "string" ? body.content.slice(0, 50001) : "";
    if ("source_type" in body) input.sourceType = cleanText(body.source_type, 20);
    if ("source_url" in body) input.sourceUrl = body.source_url === null || body.source_url === "" ? null : cleanText(body.source_url, 2049);
    if ("status" in body) input.status = cleanText(body.status, 20);
    if ("tags" in body) input.tags = Array.isArray(body.tags) ? body.tags.filter((value) => typeof value === "string") : [];
    try {
      const document = await updateKnowledgeDocument(env, ownerId, actorSubject, knowledgeMatch[1], input);
      return document ? json({ document }) : json({ error: "Knowledge document not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        knowledge_title_invalid: "Document title must contain 1\u2013160 characters.",
        knowledge_description_invalid: "Document description must be 2,000 characters or fewer.",
        knowledge_content_invalid: "Document content must be 50,000 characters or fewer.",
        knowledge_source_type_invalid: "Choose a valid Knowledge source type.",
        knowledge_source_url_invalid: "Link sources must use a valid HTTPS URL without embedded credentials.",
        knowledge_status_invalid: "Choose a valid Knowledge document status.",
        knowledge_status_transition_invalid: "That Knowledge publication transition is not allowed."
      };
      return json({ error: messages[code] ?? "The Knowledge document could not be updated." }, 400);
    }
  }
  if (request4.method === "GET" && path === "/api/providers") {
    return json({ providers: listProviderDefinitions() });
  }
  if (request4.method === "GET" && path === "/api/announcements") {
    const canManage = actorRole === "owner" || actorRole === "administrator";
    try {
      return json({ announcements: await listAnnouncements(env, ownerId, canManage), can_manage: canManage });
    } catch {
      return json({ error: "Announcements are unavailable until migration 0037 is applied." }, 503);
    }
  }
  if (request4.method === "POST" && path === "/api/announcements") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4, 12e3);
    if (!body) return json({ error: "A valid announcement is required." }, 400);
    try {
      const announcement = await createAnnouncement(
        env,
        ownerId,
        actorSubject,
        cleanText(body.title, 160),
        cleanText(body.body, 4e3)
      );
      return json({ announcement }, 201);
    } catch {
      return json({ error: "The announcement draft could not be created." }, 400);
    }
  }
  const announcementEventsMatch = path.match(/^\/api\/announcements\/([\w-]+)\/events$/);
  if (announcementEventsMatch && request4.method === "GET") {
    const announcement = await env.DB.prepare(
      "SELECT id FROM organization_announcements WHERE id = ? AND owner_id = ?"
    ).bind(announcementEventsMatch[1], ownerId).first();
    if (!announcement) return json({ error: "Announcement not found." }, 404);
    return json({ events: await listAnnouncementEvents(env, ownerId, announcement.id) });
  }
  const announcementActionMatch = path.match(/^\/api\/announcements\/([\w-]+)\/(publish|archive)$/);
  if (announcementActionMatch && request4.method === "POST") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    try {
      const announcement = announcementActionMatch[2] === "publish" ? await publishAnnouncement(env, ownerId, actorSubject, announcementActionMatch[1]) : await archiveAnnouncement(env, ownerId, actorSubject, announcementActionMatch[1]);
      if (!announcement) return json({ error: "The announcement is not in a state that allows this action." }, 409);
      if (announcementActionMatch[2] === "publish") {
        try {
          await createAnnouncementNotifications(env, {
            ownerId,
            actorSubject,
            announcementId: announcement.id,
            title: announcement.title,
            body: announcement.body
          });
        } catch {
        }
      }
      return json({ announcement });
    } catch {
      return json({ error: "The announcement action could not be completed." }, 400);
    }
  }
  const announcementMatch = path.match(/^\/api\/announcements\/([\w-]+)$/);
  if (announcementMatch && request4.method === "PATCH") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4, 12e3);
    if (!body) return json({ error: "A valid announcement update is required." }, 400);
    try {
      const announcement = await updateAnnouncement(
        env,
        ownerId,
        actorSubject,
        announcementMatch[1],
        cleanText(body.title, 160),
        cleanText(body.body, 4e3)
      );
      return announcement ? json({ announcement }) : json({ error: "Only a draft announcement can be edited." }, 409);
    } catch {
      return json({ error: "The announcement draft could not be updated." }, 400);
    }
  }
  if (request4.method === "GET" && path === "/api/notifications") {
    try {
      return json(await listInAppNotifications(env, ownerId, actorSubject));
    } catch {
      return json({ error: "Notifications are unavailable until migration 0036 is applied." }, 503);
    }
  }
  if (request4.method === "POST" && path === "/api/notifications/read-all") {
    try {
      const updated = await markAllInAppNotificationsRead(env, ownerId, actorSubject);
      return json({ ok: true, updated });
    } catch {
      return json({ error: "Notifications could not be marked as read." }, 503);
    }
  }
  const notificationReadMatch = path.match(/^\/api\/notifications\/([\w-]+)\/read$/);
  if (notificationReadMatch && request4.method === "POST") {
    try {
      const changed = await markInAppNotificationRead(env, ownerId, actorSubject, notificationReadMatch[1]);
      return json({ ok: true, changed });
    } catch {
      return json({ error: "Notification could not be marked as read." }, 503);
    }
  }
  if (request4.method === "GET" && path === "/api/approvals") {
    const result = await env.DB.prepare(
      "SELECT id, requester_id, approver_id, action, target_type, target_id, provider_key, risk_level, environment, justification, status, requested_at, decided_at, expires_at, consumed_at, consumed_by, decision_reason FROM action_approvals WHERE owner_id = ? ORDER BY requested_at DESC LIMIT 100"
    ).bind(ownerId).all();
    return json({ approvals: result.results, actor_id: actorSubject });
  }
  if (request4.method === "GET" && path === "/api/approval-events") {
    const result = await env.DB.prepare(
      "SELECT id, approval_id, actor_id, event_type, details_json, created_at FROM action_approval_events WHERE owner_id = ? ORDER BY created_at DESC, id DESC LIMIT 100"
    ).bind(ownerId).all();
    return json({ events: result.results.map((row) => ({
      id: row.id,
      approval_id: row.approval_id,
      actor_id: row.actor_id,
      event_type: row.event_type,
      created_at: row.created_at,
      details: (() => {
        try {
          const value = JSON.parse(String(row.details_json ?? "{}"));
          return value && typeof value === "object" && !Array.isArray(value) ? value : {};
        } catch {
          return {};
        }
      })()
    })) });
  }
  if (request4.method === "POST" && path === "/api/approvals") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid approval request is required." }, 400);
    const risks = ["reversible", "sensitive", "production", "destructive", "external_execution", "paid_ai"];
    const environments = ["production", "staging", "development", "other"];
    const riskLevel = risks.includes(String(body.risk_level)) ? String(body.risk_level) : "";
    const environment = environments.includes(String(body.environment)) ? String(body.environment) : "";
    if (!riskLevel || !environment) return json({ error: "Choose a supported risk level and environment." }, 400);
    try {
      const action = cleanText(body.action, 120);
      const targetType = cleanText(body.target_type, 100);
      const targetId = cleanText(body.target_id, 240);
      const providerKey = cleanText(body.provider_key, 64) || null;
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const existingPending = await env.DB.prepare(
        "SELECT id FROM action_approvals WHERE owner_id = ? AND requester_id = ? AND action = ? AND target_type = ? AND target_id = ? AND provider_key IS ? AND risk_level = ? AND environment = ? AND status = 'pending' AND expires_at > ? ORDER BY requested_at DESC LIMIT 1"
      ).bind(ownerId, actorSubject, action, targetType, targetId, providerKey, riskLevel, environment, nowIso).first();
      if (existingPending) {
        try {
          await createApprovalNotifications(env, {
            ownerId,
            requesterSubject: actorSubject,
            approvalId: existingPending.id,
            action,
            targetType,
            targetId
          });
        } catch {
        }
        return json({ id: existingPending.id, status: "pending", reused: true });
      }
      const providerConnectionApproval = action === "provider.connection.create" && targetType === "provider_catalog" && providerKey === targetId && ["cloudflare", "supabase", "vercel"].includes(providerKey ?? "");
      const id = await createActionApproval(env, {
        ownerId,
        requesterId: actorSubject,
        action,
        targetType,
        targetId,
        providerKey,
        riskLevel,
        environment,
        justification: cleanText(body.justification, 500),
        ...providerConnectionApproval ? { ttlMs: 30 * 60 * 1e3 } : {}
      });
      try {
        await createApprovalNotifications(env, {
          ownerId,
          requesterSubject: actorSubject,
          approvalId: id,
          action,
          targetType,
          targetId
        });
      } catch {
      }
      return json({ id, status: "pending", reused: false }, 201);
    } catch (error) {
      return json({ error: error instanceof Error && error.message === "approval_request_invalid" ? "Complete the action and target details." : "The approval request could not be created." }, 400);
    }
  }
  const approvalDecisionMatch = path.match(/^\/api\/approvals\/([\w-]+)\/decision$/);
  if (approvalDecisionMatch && request4.method === "POST") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4);
    if (!body || body.decision !== "approved" && body.decision !== "rejected") {
      return json({ error: "Choose approve or reject." }, 400);
    }
    const pendingApproval = await env.DB.prepare(
      "SELECT action, target_type FROM action_approvals WHERE id = ? AND owner_id = ? AND status = 'pending'"
    ).bind(approvalDecisionMatch[1], ownerId).first();
    const providerConnectionApproval = pendingApproval?.action === "provider.connection.create" && pendingApproval.target_type === "provider_catalog";
    const changed = await decideActionApproval(env, {
      ownerId,
      approverId: actorSubject,
      approvalId: approvalDecisionMatch[1],
      decision: body.decision,
      reason: cleanText(body.reason, 500),
      ...providerConnectionApproval ? { ttlMs: 30 * 60 * 1e3 } : {}
    });
    if (!changed) return json({ error: "This approval is no longer pending or has expired." }, 409);
    return json({ ok: true, status: body.decision });
  }
  if (request4.method === "POST" && path === "/api/github/installations/start") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const slug = cleanText(env.GITHUB_APP_SLUG, 100);
    if (!/^[a-z0-9-]{1,100}$/.test(slug) || !env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY) {
      return json({ error: "GitHub App installation is not configured on this Worker." }, 503);
    }
    const blocked = await authorizeCredentialChange("provider.connection.install", "provider_catalog", "github");
    if (blocked) return blocked;
    const stateBytes = crypto.getRandomValues(new Uint8Array(32));
    let binary = "";
    for (const byte of stateBytes) binary += String.fromCharCode(byte);
    const state = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
    const stateHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM github_installation_states WHERE expires_at < datetime('now', '-1 day') OR consumed_at < datetime('now', '-1 day')"),
      env.DB.prepare("INSERT INTO github_installation_states (state_hash, owner_id, expires_at) VALUES (?, ?, datetime('now', '+10 minutes'))").bind(stateHash, ownerId)
    ]);
    const installationUrl = "https://github.com/apps/" + encodeURIComponent(slug) + "/installations/new?state=" + encodeURIComponent(state);
    return json({ installation_url: installationUrl, expires_in_seconds: 600 });
  }
  if (request4.method === "GET" && path === "/api/github/installations/callback") {
    const state = cleanText(url.searchParams.get("state"), 128);
    const installationId = url.searchParams.get("installation_id") ?? "";
    const setupAction = cleanText(url.searchParams.get("setup_action"), 20);
    const failure = /* @__PURE__ */ __name(() => Response.redirect(new URL("/?github_install=failed", url.origin), 303), "failure");
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(state) || !["install", "update", "cancel"].includes(setupAction)) return failure();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
    const stateHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const stateRecord = await env.DB.prepare(
      "SELECT owner_id FROM github_installation_states WHERE state_hash = ? AND consumed_at IS NULL AND expires_at > CURRENT_TIMESTAMP"
    ).bind(stateHash).first();
    if (!stateRecord || stateRecord.owner_id !== ownerId) return failure();
    if (setupAction === "cancel") {
      await env.DB.prepare(
        "UPDATE github_installation_states SET consumed_at = CURRENT_TIMESTAMP WHERE state_hash = ? AND owner_id = ? AND consumed_at IS NULL AND expires_at > CURRENT_TIMESTAMP"
      ).bind(stateHash, ownerId).run();
      return Response.redirect(new URL("/?github_install=cancelled", url.origin), 303);
    }
    if (!/^\d{1,20}$/.test(installationId) || !env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY || !env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY) return failure();
    let installation;
    try {
      installation = await fetchGitHubInstallation(env, installationId);
    } catch {
      return failure();
    }
    const consumed = await env.DB.prepare(
      "UPDATE github_installation_states SET consumed_at = CURRENT_TIMESTAMP WHERE state_hash = ? AND owner_id = ? AND consumed_at IS NULL AND expires_at > CURRENT_TIMESTAMP"
    ).bind(stateHash, ownerId).run();
    if (consumed.meta.changes !== 1) return failure();
    const existing = await env.DB.prepare(
      "SELECT id FROM provider_connections WHERE owner_id = ? AND provider_key = 'github' AND external_account_id = ?"
    ).bind(ownerId, installation.accountLogin).first();
    const connectionId = existing?.id ?? crypto.randomUUID();
    if (!existing) {
      await env.DB.prepare(
        "INSERT INTO provider_connections (id, owner_id, provider_key, display_name, external_account_id, status, scopes_json) VALUES (?, ?, 'github', ?, ?, 'pending', '[]')"
      ).bind(connectionId, ownerId, installation.accountLogin, installation.accountLogin).run();
    }
    try {
      await storeProviderCredential(env, ownerId, connectionId, JSON.stringify({ installationId: installation.id }));
      await env.DB.batch([
        env.DB.prepare(
          "UPDATE provider_connections SET display_name = ?, status = 'connected', last_checked_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?"
        ).bind(installation.accountLogin, connectionId, ownerId),
        env.DB.prepare(
          "INSERT INTO audit_events (id, owner_id, actor_id, action, target_type, target_id, provider_key, result, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(crypto.randomUUID(), ownerId, actorSubject, "provider.connection.connect", "provider_connection", connectionId, "github", "succeeded", JSON.stringify({ account_type: "Organization", installation_id_verified: true, credential_storage: "encrypted" }))
      ]);
    } catch {
      if (!existing) await env.DB.prepare("DELETE FROM provider_connections WHERE id = ? AND owner_id = ?").bind(connectionId, ownerId).run();
      return failure();
    }
    return Response.redirect(new URL("/?github_install=connected", url.origin), 303);
  }
  if (request4.method === "GET" && path === "/api/github/repository-insights") {
    const connectionId = cleanText(url.searchParams.get("connection_id"), 80);
    const repository = cleanText(url.searchParams.get("repository"), 220);
    const [repositoryOwner, repositoryName, ...extra] = repository.split("/");
    const kind = cleanText(url.searchParams.get("kind"), 20);
    const pageValue = Number(url.searchParams.get("page") ?? 1);
    if (!connectionId || !repositoryOwner || !repositoryName || extra.length || !["branches", "commits", "workflow_runs", "workflows", "branch_protection", "artifacts", "dependabot_alerts", "code_scanning_alerts", "codeowners"].includes(kind) || !Number.isSafeInteger(pageValue) || pageValue < 1 || pageValue > 1e4) {
      return json({ error: "Provide a connected GitHub account, owner/repository, supported insight type, and page." }, 400);
    }
    const connection = await env.DB.prepare(
      "SELECT id, external_account_id FROM provider_connections WHERE id = ? AND owner_id = ? AND provider_key = 'github' AND status = 'connected'"
    ).bind(connectionId, ownerId).first();
    if (!connection) return json({ error: "Connected GitHub organization not found." }, 404);
    if (repositoryOwner.toLowerCase() !== connection.external_account_id.toLowerCase()) {
      return json({ error: "The repository must belong to the connected GitHub organization." }, 403);
    }
    try {
      const payload = await loadProviderCredential(env, ownerId, connection.id);
      if (!payload) return json({ error: "GitHub installation credentials are unavailable. Reconnect the organization." }, 503);
      const installationId = String(JSON.parse(payload).installationId ?? "");
      if (!/^\d{1,20}$/.test(installationId)) return json({ error: "GitHub installation credentials are invalid. Reconnect the organization." }, 503);
      const installation = await createGitHubInstallationToken(env, installationId);
      if (kind === "branches") {
        const result2 = await listGitHubBranches(installation.token, repositoryOwner, repositoryName, pageValue);
        return json({ repository, kind, items: result2.branches, next_page: result2.nextPage });
      }
      if (kind === "commits") {
        const result2 = await listGitHubCommits(installation.token, repositoryOwner, repositoryName, pageValue);
        return json({ repository, kind, items: result2.commits, next_page: result2.nextPage });
      }
      if (kind === "workflow_runs") {
        const result2 = await listGitHubWorkflowRuns(installation.token, repositoryOwner, repositoryName, pageValue);
        return json({ repository, kind, items: result2.workflowRuns, next_page: result2.nextPage });
      }
      if (kind === "workflows") {
        const result2 = await listGitHubWorkflows(installation.token, repositoryOwner, repositoryName, pageValue);
        return json({ repository, kind, items: result2.workflows, next_page: result2.nextPage });
      }
      if (kind === "branch_protection") {
        const result2 = await getGitHubDefaultBranchProtection(installation.token, repositoryOwner, repositoryName);
        return json({ repository, kind, protection: result2 });
      }
      if (kind === "artifacts") {
        const result2 = await listGitHubActionsArtifacts(installation.token, repositoryOwner, repositoryName, pageValue);
        return json({ repository, kind, items: result2.artifacts, next_page: result2.nextPage });
      }
      if (kind === "codeowners") {
        const result2 = await getGitHubCodeOwners(installation.token, repositoryOwner, repositoryName);
        return json({
          repository,
          kind,
          items: result2.rules,
          next_page: null,
          codeowners_path: result2.path,
          default_branch: result2.defaultBranch,
          message: result2.message
        });
      }
      if (kind === "code_scanning_alerts") {
        const result2 = await listGitHubCodeScanningAlerts(installation.token, repositoryOwner, repositoryName, pageValue);
        return json({ repository, kind, items: result2.alerts, next_page: result2.nextPage });
      }
      const result = await listGitHubDependabotAlerts(installation.token, repositoryOwner, repositoryName, pageValue);
      return json({ repository, kind, items: result.alerts, next_page: result.nextPage });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const status = code === "github_authorization_failed" ? 403 : code === "github_resource_not_found" ? 404 : code === "github_codeowners_too_large" ? 413 : code === "github_repository_invalid" || code === "github_cursor_invalid" ? 400 : 502;
      const message = code === "github_authorization_failed" ? "GitHub installation cannot read this repository insight. Confirm the required GitHub App repository permission and that the security feature is enabled." : code === "github_resource_not_found" ? "GitHub repository was not found." : code === "github_codeowners_too_large" ? "The CODEOWNERS file exceeds the safe inspection limit." : code === "github_provider_unavailable" ? "GitHub is temporarily unavailable. Try again later." : "GitHub repository insights could not be loaded.";
      return json({ error: message }, status);
    }
  }
  if (request4.method === "GET" && path === "/api/github/pull-requests") {
    const connectionId = cleanText(url.searchParams.get("connection_id"), 80);
    const repository = cleanText(url.searchParams.get("repository"), 220);
    const [repositoryOwner, repositoryName, ...extra] = repository.split("/");
    const stateValue = cleanText(url.searchParams.get("state"), 12) || "open";
    const pageValue = Number(url.searchParams.get("page") ?? 1);
    if (!connectionId || !repositoryOwner || !repositoryName || extra.length || !["open", "closed", "all"].includes(stateValue) || !Number.isSafeInteger(pageValue) || pageValue < 1 || pageValue > 1e4) {
      return json({ error: "Provide a connected GitHub account, owner/repository, valid state, and page." }, 400);
    }
    const connection = await env.DB.prepare(
      "SELECT id, external_account_id FROM provider_connections WHERE id = ? AND owner_id = ? AND provider_key = 'github' AND status = 'connected'"
    ).bind(connectionId, ownerId).first();
    if (!connection) return json({ error: "Connected GitHub organization not found." }, 404);
    if (repositoryOwner.toLowerCase() !== connection.external_account_id.toLowerCase()) {
      return json({ error: "The repository must belong to the connected GitHub organization." }, 403);
    }
    try {
      const payload = await loadProviderCredential(env, ownerId, connection.id);
      if (!payload) return json({ error: "GitHub installation credentials are unavailable. Reconnect the organization." }, 503);
      const installationId = String(JSON.parse(payload).installationId ?? "");
      if (!/^\d{1,20}$/.test(installationId)) return json({ error: "GitHub installation credentials are invalid. Reconnect the organization." }, 503);
      const installation = await createGitHubInstallationToken(env, installationId);
      const result = await listGitHubPullRequests(installation.token, repositoryOwner, repositoryName, stateValue, pageValue);
      return json({ repository, state: stateValue, pull_requests: result.pullRequests, next_page: result.nextPage });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const status = code === "github_authorization_failed" ? 403 : code === "github_resource_not_found" ? 404 : code === "github_repository_invalid" || code === "github_pull_request_state_invalid" || code === "github_cursor_invalid" ? 400 : 502;
      const message = code === "github_authorization_failed" ? "GitHub installation cannot read this repository." : code === "github_resource_not_found" ? "GitHub repository was not found." : code === "github_provider_unavailable" ? "GitHub is temporarily unavailable. Try again later." : "GitHub pull requests could not be loaded.";
      return json({ error: message }, status);
    }
  }
  if (request4.method === "GET" && path === "/api/provider-connections") {
    const result = await env.DB.prepare(
      "SELECT id, provider_key, display_name, external_account_id, status, scopes_json, last_checked_at, created_at, updated_at FROM provider_connections WHERE owner_id = ? ORDER BY provider_key, display_name LIMIT 200"
    ).bind(ownerId).all();
    return json({ connections: result.results.map((row) => ({
      ...row,
      scopes: (() => {
        try {
          const value = JSON.parse(String(row.scopes_json ?? "[]"));
          return Array.isArray(value) ? value.filter((scope) => typeof scope === "string").slice(0, 50) : [];
        } catch {
          return [];
        }
      })()
    })) });
  }
  if (request4.method === "POST" && path === "/api/provider-connections/verify") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4);
    if (!body || !["cloudflare", "supabase", "vercel"].includes(String(body.provider_key))) return json({ error: "Choose a supported provider." }, 400);
    try {
      if (body.provider_key === "cloudflare") {
        const verified2 = await verifyCloudflareToken(body.token);
        return json({ verified: true, accounts: verified2.accounts });
      }
      if (body.provider_key === "supabase") {
        const verified2 = await verifySupabaseToken(body.token);
        return json({ verified: true, accounts: verified2.organizations.map((org) => ({ id: org.slug, name: org.name })) });
      }
      const verified = await verifyVercelToken(body.token);
      return json({ verified: true, accounts: verified.accounts.map((account) => ({ id: account.id, name: account.name })) });
    } catch (error) {
      return json({ error: providerError(error) }, 400);
    }
  }
  if (request4.method === "POST" && path === "/api/provider-connections") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4);
    if (!body || !["cloudflare", "supabase", "vercel"].includes(String(body.provider_key))) return json({ error: "Choose a supported provider." }, 400);
    const providerKey = body.provider_key;
    const token = typeof body.token === "string" ? body.token.trim() : "";
    const accountId = cleanText(body.external_account_id, 128);
    if (!accountId) return json({ error: "Select an account or organization." }, 400);
    let displayName = "";
    try {
      if (providerKey === "cloudflare") {
        const verified = await verifyCloudflareToken(token);
        const account = verified.accounts.find((item) => item.id === accountId);
        if (!account) return json({ error: "The selected account is not accessible with this token." }, 403);
        displayName = account.name;
      } else if (providerKey === "supabase") {
        const verified = await verifySupabaseToken(token);
        const organization = verified.organizations.find((item) => item.slug === accountId);
        if (!organization) return json({ error: "The selected organization is not accessible with this token." }, 403);
        displayName = organization.name;
      } else {
        const verified = await verifyVercelToken(token);
        const account = verified.accounts.find((item) => item.id === accountId);
        if (!account) return json({ error: "The selected Vercel account is not accessible with this token." }, 403);
        displayName = account.name;
      }
    } catch (error) {
      return json({ error: providerError(error) }, 400);
    }
    const blocked = await authorizeCredentialChange("provider.connection.create", "provider_catalog", providerKey);
    if (blocked) return blocked;
    const existing = await env.DB.prepare(
      "SELECT id FROM provider_connections WHERE owner_id = ? AND provider_key = ? AND external_account_id = ?"
    ).bind(ownerId, providerKey, accountId).first();
    const connectionId = existing?.id ?? crypto.randomUUID();
    if (!existing) {
      await env.DB.prepare(
        "INSERT INTO provider_connections (id, owner_id, provider_key, display_name, external_account_id, status, scopes_json) VALUES (?, ?, ?, ?, ?, 'pending', '[]')"
      ).bind(connectionId, ownerId, providerKey, displayName, accountId).run();
    }
    try {
      await storeProviderCredential(env, ownerId, connectionId, JSON.stringify({ apiToken: token }));
      await env.DB.batch([
        env.DB.prepare(
          "UPDATE provider_connections SET display_name = ?, status = 'connected', last_checked_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?"
        ).bind(displayName, connectionId, ownerId),
        env.DB.prepare(
          "INSERT INTO audit_events (id, owner_id, actor_id, action, target_type, target_id, provider_key, result, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(crypto.randomUUID(), ownerId, actorSubject, "provider.connection.connect", "provider_connection", connectionId, providerKey, "succeeded", JSON.stringify({ external_account_id: accountId, credential_storage: "encrypted", access_mode: "read_only" }))
      ]);
    } catch {
      if (!existing) await env.DB.prepare("DELETE FROM provider_connections WHERE id = ? AND owner_id = ?").bind(connectionId, ownerId).run();
      return json({ error: "The encrypted credential could not be saved. Check the vault configuration." }, 503);
    }
    return json({ connection: { id: connectionId, provider_key: providerKey, display_name: displayName, external_account_id: accountId, status: "connected" } }, 201);
  }
  const disconnectMatch = path.match(/^\/api\/provider-connections\/([\w-]+)$/);
  if (disconnectMatch && request4.method === "DELETE") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const connection = await env.DB.prepare(
      "SELECT id, provider_key FROM provider_connections WHERE id = ? AND owner_id = ?"
    ).bind(disconnectMatch[1], ownerId).first();
    if (!connection || !["cloudflare", "github", "supabase", "vercel"].includes(connection.provider_key)) return json({ error: "Provider connection not found." }, 404);
    const blocked = await authorizeCredentialChange("provider.connection.disconnect", "provider_connection", disconnectMatch[1]);
    if (blocked) return blocked;
    await deleteProviderCredential(env, ownerId, connection.id);
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE provider_connections SET status = 'disconnected', last_checked_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?"
      ).bind(connection.id, ownerId),
      env.DB.prepare(
        "INSERT INTO audit_events (id, owner_id, actor_id, action, target_type, target_id, provider_key, result, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(crypto.randomUUID(), ownerId, actorSubject, "provider.connection.disconnect", "provider_connection", connection.id, connection.provider_key, "succeeded", JSON.stringify({ local_credential_removed: true, upstream_revocation_performed: false }))
    ]);
    return json({ status: "disconnected", upstream_token_revoked: false });
  }
  const checkConnectionMatch = path.match(/^\/api\/provider-connections\/([\w-]+)\/check$/);
  if (checkConnectionMatch && request4.method === "POST") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const connection = await env.DB.prepare(
      "SELECT id, provider_key, display_name, external_account_id, credential_ref FROM provider_connections WHERE id = ? AND owner_id = ?"
    ).bind(checkConnectionMatch[1], ownerId).first();
    if (!connection) return json({ error: "Provider connection not found." }, 404);
    const context = {
      ownerId,
      connectionId: connection.id,
      providerKey: connection.provider_key,
      externalAccountId: connection.external_account_id,
      grantedScopes: [],
      credentialRef: connection.credential_ref
    };
    let health;
    if (connection.provider_key === "cloudflare") {
      const adapter = createCloudflareAdapter(async (ctx) => {
        const payload = await loadProviderCredential(env, ownerId, ctx.connectionId);
        if (!payload) return null;
        try {
          return String(JSON.parse(payload).apiToken ?? "") || null;
        } catch {
          return null;
        }
      }, getProviderDefinition("cloudflare"));
      health = await adapter.checkHealth(context);
    } else if (connection.provider_key === "github") {
      const adapter = createGitHubAdapter(async (ctx) => {
        const payload = await loadProviderCredential(env, ownerId, ctx.connectionId);
        if (!payload) return null;
        try {
          const installationId = String(JSON.parse(payload).installationId ?? "");
          return (await createGitHubInstallationToken(env, installationId)).token;
        } catch {
          return null;
        }
      }, getProviderDefinition("github"));
      health = await adapter.checkHealth(context);
    } else if (connection.provider_key === "supabase") {
      const adapter = createSupabaseAdapter(async (ctx) => {
        const payload = await loadProviderCredential(env, ownerId, ctx.connectionId);
        if (!payload) return null;
        try {
          return String(JSON.parse(payload).apiToken ?? "") || null;
        } catch {
          return null;
        }
      }, getProviderDefinition("supabase"));
      health = await adapter.checkHealth(context);
    } else if (connection.provider_key === "vercel") {
      const adapter = createVercelAdapter(async (ctx) => {
        const payload = await loadProviderCredential(env, ownerId, ctx.connectionId);
        if (!payload) return null;
        try {
          return String(JSON.parse(payload).apiToken ?? "") || null;
        } catch {
          return null;
        }
      }, getProviderDefinition("vercel"));
      health = await adapter.checkHealth(context);
    } else return json({ error: "This provider health check is not available yet." }, 501);
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE provider_connections SET status = ?, last_checked_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?"
      ).bind(health.status, health.checkedAt, connection.id, ownerId),
      env.DB.prepare(
        "INSERT INTO audit_events (id, owner_id, actor_id, action, target_type, target_id, provider_key, result, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(crypto.randomUUID(), ownerId, actorSubject, "provider.connection.health_check", "provider_connection", connection.id, connection.provider_key, health.status === "connected" ? "succeeded" : "failed", JSON.stringify({ status: health.status, message_code: health.messageCode ?? null }))
    ]);
    if (health.status !== "connected") {
      try {
        const day = String(health.checkedAt).slice(0, 10);
        await createSecurityEventNotifications(env, {
          ownerId,
          actorSubject,
          eventKey: "provider-health:" + connection.id + ":" + String(health.messageCode ?? health.status) + ":" + day,
          eventType: "security.provider_connection.health_check_failed",
          targetType: "provider_connection",
          targetId: connection.id,
          title: "Provider connection check failed",
          message: connection.display_name + " (" + connection.provider_key + ") failed its health check. Review the connection and credential status."
        });
      } catch {
      }
    }
    return json({ status: health.status, checked_at: health.checkedAt });
  }
  const discoverMatch = path.match(/^\/api\/provider-connections\/([\w-]+)\/discover$/);
  if (discoverMatch && request4.method === "POST") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4);
    const requestedType = cleanText(body?.resource_type, 100);
    const cursor = body?.cursor === null || body?.cursor === void 0 ? null : cleanText(body.cursor, 20);
    if (!requestedType) return json({ error: "Choose a supported resource type." }, 400);
    const connection = await env.DB.prepare(
      "SELECT id, provider_key, external_account_id, credential_ref FROM provider_connections WHERE id = ? AND owner_id = ? AND status = 'connected'"
    ).bind(discoverMatch[1], ownerId).first();
    if (!connection) return json({ error: "Connected provider account not found." }, 404);
    const context = {
      ownerId,
      connectionId: connection.id,
      providerKey: connection.provider_key,
      externalAccountId: connection.external_account_id,
      grantedScopes: [],
      credentialRef: connection.credential_ref
    };
    let page;
    try {
      if (connection.provider_key === "cloudflare" && ["worker", "d1_database", "r2_bucket", "kv_namespace"].includes(requestedType)) {
        const previous = cursor === null ? await env.DB.prepare(
          "SELECT cursor, status FROM provider_sync_state WHERE owner_id = ? AND connection_id = ? AND resource_type = ?"
        ).bind(ownerId, connection.id, requestedType).first() : null;
        const effectiveCursor = previous?.status === "partial" && previous.cursor ? previous.cursor : cursor;
        const adapter = createCloudflareAdapter(async (ctx) => {
          const payload = await loadProviderCredential(env, ownerId, ctx.connectionId);
          if (!payload) return null;
          try {
            return String(JSON.parse(payload).apiToken ?? "") || null;
          } catch {
            return null;
          }
        }, getProviderDefinition("cloudflare"));
        page = await adapter.discoverResources(context, requestedType, effectiveCursor);
      } else if (connection.provider_key === "github" && ["organization", "repository"].includes(requestedType)) {
        const previous = cursor === null ? await env.DB.prepare(
          "SELECT cursor, status FROM provider_sync_state WHERE owner_id = ? AND connection_id = ? AND resource_type = ?"
        ).bind(ownerId, connection.id, requestedType).first() : null;
        const effectiveCursor = previous?.status === "partial" && previous.cursor ? previous.cursor : cursor;
        const adapter = createGitHubAdapter(async (ctx) => {
          const payload = await loadProviderCredential(env, ownerId, ctx.connectionId);
          if (!payload) return null;
          try {
            const installationId = String(JSON.parse(payload).installationId ?? "");
            return (await createGitHubInstallationToken(env, installationId)).token;
          } catch {
            return null;
          }
        }, getProviderDefinition("github"));
        page = await adapter.discoverResources(context, requestedType, effectiveCursor);
      } else if (connection.provider_key === "supabase" && ["organization", "project"].includes(requestedType)) {
        const previous = cursor === null ? await env.DB.prepare(
          "SELECT cursor, status FROM provider_sync_state WHERE owner_id = ? AND connection_id = ? AND resource_type = ?"
        ).bind(ownerId, connection.id, requestedType).first() : null;
        const effectiveCursor = previous?.status === "partial" && previous.cursor ? previous.cursor : cursor;
        const adapter = createSupabaseAdapter(async (ctx) => {
          const payload = await loadProviderCredential(env, ownerId, ctx.connectionId);
          if (!payload) return null;
          try {
            return String(JSON.parse(payload).apiToken ?? "") || null;
          } catch {
            return null;
          }
        }, getProviderDefinition("supabase"));
        page = await adapter.discoverResources(context, requestedType, effectiveCursor);
      } else if (connection.provider_key === "vercel" && ["team", "user", "project"].includes(requestedType)) {
        const previous = cursor === null ? await env.DB.prepare(
          "SELECT cursor, status FROM provider_sync_state WHERE owner_id = ? AND connection_id = ? AND resource_type = ?"
        ).bind(ownerId, connection.id, requestedType).first() : null;
        const effectiveCursor = previous?.status === "partial" && previous.cursor ? previous.cursor : cursor;
        const adapter = createVercelAdapter(async (ctx) => {
          const payload = await loadProviderCredential(env, ownerId, ctx.connectionId);
          if (!payload) return null;
          try {
            return String(JSON.parse(payload).apiToken ?? "") || null;
          } catch {
            return null;
          }
        }, getProviderDefinition("vercel"));
        page = await adapter.discoverResources(context, requestedType, effectiveCursor);
      } else return json({ error: "This provider resource type is not supported yet." }, 400);
      const statements = page.resources.map((resource) => env.DB.prepare(
        "INSERT INTO resource_inventory (id, owner_id, connection_id, provider_key, resource_type, external_resource_id, display_name, description, canonical_url, environment, lifecycle, status, capabilities_json, metadata_json, last_synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(owner_id, connection_id, provider_key, resource_type, external_resource_id) WHERE connection_id IS NOT NULL DO UPDATE SET display_name = excluded.display_name, description = excluded.description, canonical_url = excluded.canonical_url, environment = excluded.environment, status = excluded.status, capabilities_json = excluded.capabilities_json, metadata_json = excluded.metadata_json, last_synced_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP"
      ).bind(crypto.randomUUID(), ownerId, connection.id, resource.providerKey, resource.resourceType, resource.externalResourceId, resource.displayName, resource.description, resource.canonicalUrl, resource.environment, resource.status, JSON.stringify(resource.capabilities), JSON.stringify(resource.metadata)));
      statements.push(env.DB.prepare(
        "INSERT INTO provider_sync_state (id, owner_id, connection_id, resource_type, cursor, status, last_attempt_at, last_success_at, last_error_code, updated_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, NULL, CURRENT_TIMESTAMP) ON CONFLICT(owner_id, connection_id, resource_type) DO UPDATE SET cursor = excluded.cursor, status = excluded.status, last_attempt_at = CURRENT_TIMESTAMP, last_success_at = CURRENT_TIMESTAMP, last_error_code = NULL, updated_at = CURRENT_TIMESTAMP"
      ).bind(crypto.randomUUID(), ownerId, connection.id, requestedType, page.nextCursor, page.complete ? "succeeded" : "partial"));
      statements.push(env.DB.prepare(
        "INSERT INTO audit_events (id, owner_id, actor_id, action, target_type, target_id, provider_key, result, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(crypto.randomUUID(), ownerId, actorSubject, "provider.resource.discover", "provider_connection", connection.id, connection.provider_key, "succeeded", JSON.stringify({ resource_type: requestedType, count: page.resources.length, complete: page.complete })));
      await env.DB.batch(statements);
      await env.DB.prepare("UPDATE provider_connections SET last_checked_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?").bind(connection.id, ownerId).run();
      return json({ discovered: page.resources.length, resource_type: requestedType, next_cursor: page.nextCursor, complete: page.complete });
    } catch (error) {
      const message = providerError(error);
      await env.DB.prepare(
        "INSERT INTO provider_sync_state (id, owner_id, connection_id, resource_type, cursor, status, last_attempt_at, last_error_code, updated_at) VALUES (?, ?, ?, ?, ?, 'failed', CURRENT_TIMESTAMP, ?, CURRENT_TIMESTAMP) ON CONFLICT(owner_id, connection_id, resource_type) DO UPDATE SET status = 'failed', last_attempt_at = CURRENT_TIMESTAMP, last_error_code = excluded.last_error_code, updated_at = CURRENT_TIMESTAMP"
      ).bind(crypto.randomUUID(), ownerId, connection.id, requestedType, cursor, "provider_request_failed").run();
      return json({ error: message }, 502);
    }
  }
  const resourceWorkspaceMatch = path.match(/^\/api\/resources\/([\w-]+)\/workspace$/);
  if (resourceWorkspaceMatch && request4.method === "PATCH") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4);
    if (!body || !(body.workspace_id === null || typeof body.workspace_id === "string")) return json({ error: "Choose a valid workspace or unassign this resource." }, 400);
    const resourceId = resourceWorkspaceMatch[1];
    const existing = await env.DB.prepare(
      "SELECT id, workspace_id FROM resource_inventory WHERE id = ? AND owner_id = ?"
    ).bind(resourceId, ownerId).first();
    if (!existing) return json({ error: "Resource not found." }, 404);
    const workspaceId = typeof body.workspace_id === "string" ? cleanText(body.workspace_id, 80) : null;
    if (workspaceId && !await ownsProject(env, ownerId, workspaceId)) return json({ error: "Choose a workspace in your own portfolio." }, 400);
    await env.DB.batch([
      env.DB.prepare("UPDATE resource_inventory SET workspace_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?").bind(workspaceId, resourceId, ownerId),
      env.DB.prepare("INSERT INTO audit_events (id, owner_id, actor_id, action, target_type, target_id, result, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
        crypto.randomUUID(),
        ownerId,
        actorSubject,
        "resource.workspace.assigned",
        "resource_inventory",
        resourceId,
        "succeeded",
        JSON.stringify({ previous_workspace_id: existing.workspace_id, workspace_id: workspaceId })
      )
    ]);
    return json({ resource_id: resourceId, workspace_id: workspaceId });
  }
  const resourceLifecycleMatch = path.match(/^\/api\/resources\/([\w-]+)\/lifecycle$/);
  if (resourceLifecycleMatch && request4.method === "PATCH") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4);
    const lifecycle = cleanText(body?.lifecycle, 24);
    if (!body || !["active", "paused", "archived"].includes(lifecycle)) return json({ error: "Choose active, paused, or archived inventory status." }, 400);
    const resourceId = resourceLifecycleMatch[1];
    const existing = await env.DB.prepare(
      "SELECT id, lifecycle FROM resource_inventory WHERE id = ? AND owner_id = ?"
    ).bind(resourceId, ownerId).first();
    if (!existing) return json({ error: "Resource not found." }, 404);
    await env.DB.batch([
      env.DB.prepare("UPDATE resource_inventory SET lifecycle = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?").bind(lifecycle, resourceId, ownerId),
      env.DB.prepare("INSERT INTO audit_events (id, owner_id, actor_id, action, target_type, target_id, result, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
        crypto.randomUUID(),
        ownerId,
        actorSubject,
        "resource.lifecycle.updated",
        "resource_inventory",
        resourceId,
        "succeeded",
        JSON.stringify({ previous_lifecycle: existing.lifecycle, lifecycle })
      )
    ]);
    return json({ resource_id: resourceId, lifecycle });
  }
  if (request4.method === "GET" && path === "/api/resources") {
    const limitValue = Number(url.searchParams.get("limit") ?? 50);
    const offsetValue = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number.isSafeInteger(limitValue) ? Math.min(Math.max(limitValue, 1), 100) : 50;
    const offset = Number.isSafeInteger(offsetValue) ? Math.min(Math.max(offsetValue, 0), 1e4) : 0;
    const filters = ["r.owner_id = ?"];
    const values = [ownerId];
    const searchTerm = cleanText(url.searchParams.get("q"), 120);
    if (searchTerm) {
      filters.push("(instr(lower(r.display_name), lower(?)) > 0 OR instr(lower(r.description), lower(?)) > 0 OR instr(lower(r.resource_type), lower(?)) > 0 OR instr(lower(r.provider_key), lower(?)) > 0)");
      values.push(searchTerm, searchTerm, searchTerm, searchTerm);
    }
    for (const [parameter, column, max] of [
      ["provider", "r.provider_key", 64],
      ["type", "r.resource_type", 100],
      ["status", "r.status", 24],
      ["environment", "r.environment", 24],
      ["lifecycle", "r.lifecycle", 24],
      ["workspace_id", "r.workspace_id", 80]
    ]) {
      const value = cleanText(url.searchParams.get(parameter), max);
      if (value) {
        filters.push(column + " = ?");
        values.push(value);
      }
    }
    const where = filters.join(" AND ");
    const [items, count2] = await Promise.all([
      env.DB.prepare(
        "SELECT r.id, r.workspace_id, p.name AS workspace_name, r.connection_id, r.provider_key, r.resource_type, r.external_resource_id, r.display_name, r.description, r.canonical_url, r.environment, r.lifecycle, r.status, r.capabilities_json, r.metadata_json, r.last_synced_at, r.updated_at FROM resource_inventory r LEFT JOIN projects p ON p.id = r.workspace_id AND p.owner_id = r.owner_id WHERE " + where + " ORDER BY r.updated_at DESC, r.id LIMIT ? OFFSET ?"
      ).bind(...values, limit, offset).all(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM resource_inventory r WHERE " + where).bind(...values).first()
    ]);
    const resources = items.results.map((row) => ({
      ...row,
      canonical_url: safeProviderUrl(row.canonical_url),
      capabilities: (() => {
        try {
          const value = JSON.parse(String(row.capabilities_json ?? "[]"));
          return Array.isArray(value) ? value.filter((item) => typeof item === "string").slice(0, 100) : [];
        } catch {
          return [];
        }
      })(),
      metadata: (() => {
        try {
          const parsed = JSON.parse(String(row.metadata_json ?? "{}"));
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
          const safe = {};
          for (const [key, value] of Object.entries(parsed).slice(0, 24)) {
            if (!/^[a-z][a-z0-9_]{0,63}$/.test(key) || /token|secret|credential|password|private|authorization|access_key|signing_key/i.test(key)) continue;
            if (typeof value === "string") safe[key] = value.slice(0, 240);
            else if (typeof value === "number" && Number.isFinite(value)) safe[key] = value;
            else if (typeof value === "boolean" || value === null) safe[key] = value;
          }
          return safe;
        } catch {
          return {};
        }
      })()
    }));
    return json({ resources, total: count2?.total ?? 0, limit, offset, next_offset: offset + resources.length < (count2?.total ?? 0) ? offset + resources.length : null });
  }
  if (request4.method === "GET" && path === "/api/provider-sync-state") {
    const result = await env.DB.prepare(
      "SELECT s.id, s.connection_id, c.provider_key, c.display_name AS connection_name, s.resource_type, s.status, s.last_attempt_at, s.last_success_at, s.last_error_code, s.updated_at FROM provider_sync_state s JOIN provider_connections c ON c.id = s.connection_id AND c.owner_id = s.owner_id WHERE s.owner_id = ? ORDER BY s.updated_at DESC LIMIT 100"
    ).bind(ownerId).all();
    return json({ sync: result.results });
  }
  if (request4.method === "GET" && path === "/api/audit-events/export") {
    const requestUrl = new URL(request4.url);
    const requestedLimit = Number(requestUrl.searchParams.get("limit") || 1e3);
    const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 5e3) : 1e3;
    const result = await env.DB.prepare(
      "SELECT created_at, action, target_type, target_id, provider_key, result, correlation_id FROM audit_events WHERE owner_id = ? ORDER BY created_at DESC, id DESC LIMIT ?"
    ).bind(ownerId, limit).all();
    return new Response(serializeAuditEventsCsv(result.results), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="xuq-security-audit-export.csv"',
        "cache-control": "no-store"
      }
    });
  }
  if (request4.method === "GET" && path === "/api/audit-events") {
    const result = await env.DB.prepare(
      "SELECT id, actor_id, action, target_type, target_id, provider_key, result, correlation_id, created_at FROM audit_events WHERE owner_id = ? ORDER BY created_at DESC, id DESC LIMIT 50"
    ).bind(ownerId).all();
    return json({ events: result.results });
  }
  if (request4.method === "GET" && path === "/api/security/events") {
    const requestedHours = Number(url.searchParams.get("window_hours") ?? 24);
    const requestedMinimum = Number(url.searchParams.get("minimum_events") ?? 3);
    if (!Number.isSafeInteger(requestedHours) || requestedHours < 1 || requestedHours > 168 || !Number.isSafeInteger(requestedMinimum) || requestedMinimum < 2 || requestedMinimum > 20) {
      return json({ error: "Choose a correlation window from 1 to 168 hours and a minimum event count from 2 to 20." }, 400);
    }
    try {
      const events = await listCorrelatedSecurityEvents(env, ownerId, requestedHours, requestedMinimum);
      return json({ events, window_hours: requestedHours, minimum_events: requestedMinimum });
    } catch {
      return json({ error: "Correlated security events are unavailable until the audit schema is ready." }, 503);
    }
  }
  if (request4.method === "GET" && path === "/api/security/incidents") {
    try {
      return json({ incidents: await listSecurityIncidents(env, ownerId) });
    } catch {
      return json({ error: "Security incident records are unavailable. Confirm monitoring incident migration 0013 is applied." }, 503);
    }
  }
  if (request4.method === "POST" && path === "/api/security/incidents") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A correlated security event is required to open an incident." }, 400);
    const result = body.result === "failed" || body.result === "denied" ? body.result : "";
    const action = cleanText(body.action, 120);
    const targetType = cleanText(body.target_type, 100);
    const targetId = body.target_id === null || body.target_id === void 0 ? null : cleanText(body.target_id, 240);
    const providerKey = body.provider_key === null || body.provider_key === void 0 ? null : cleanText(body.provider_key, 64);
    const windowHours = Number(body.window_hours ?? 24);
    const minimumEvents = Number(body.minimum_events ?? 3);
    if (!result || !action || !targetType) return json({ error: "The source event action, target type and failed/denied result are required." }, 400);
    try {
      const incident = await createSecurityIncidentFromCorrelatedEvent(env, ownerId, actorSubject, {
        action,
        target_type: targetType,
        target_id: targetId,
        provider_key: providerKey,
        result,
        window_hours: windowHours,
        minimum_events: minimumEvents
      });
      try {
        await createMonitoringIncidentNotifications(env, { ownerId, actorSubject, incidents: [incident] });
      } catch {
      }
      return json({ incident }, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        security_incident_correlation_bounds_invalid: "Choose a correlation window from 1 to 168 hours and a minimum event count from 2 to 20.",
        security_incident_source_not_correlated: "This event group no longer meets the selected correlation threshold. Refresh the Security view and retry.",
        security_incident_create_failed: "The security incident could not be recorded."
      };
      return json({ error: messages[code] ?? "The security incident could not be created." }, code === "security_incident_source_not_correlated" ? 409 : 400);
    }
  }
  const securityIncidentEventsMatch = path.match(/^\/api\/security\/incidents\/([\w-]+)\/events$/);
  if (securityIncidentEventsMatch && request4.method === "GET") {
    const incident = await env.DB.prepare("SELECT id FROM monitoring_incidents WHERE id = ? AND owner_id = ? AND issue_code LIKE 'security:%'").bind(securityIncidentEventsMatch[1], ownerId).first();
    if (!incident) return json({ error: "Security incident not found." }, 404);
    return json({ events: await listMonitoringIncidentEvents(env, ownerId, incident.id) });
  }
  const securityIncidentAssignMatch = path.match(/^\/api\/security\/incidents\/([\w-]+)\/assign$/);
  if (securityIncidentAssignMatch && request4.method === "POST") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4);
    if (!body || !Object.prototype.hasOwnProperty.call(body, "assigned_to_subject")) {
      return json({ error: "Choose an active workspace member or null to unassign." }, 400);
    }
    const assignee = body.assigned_to_subject === null || body.assigned_to_subject === "" ? null : cleanText(body.assigned_to_subject, 256);
    if (body.assigned_to_subject && !assignee) return json({ error: "The assignee identity is invalid." }, 400);
    try {
      const incident = await assignSecurityIncident(env, ownerId, actorSubject, securityIncidentAssignMatch[1], assignee);
      return incident ? json({ incident }) : json({ error: "Security incident not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        security_incident_assignee_not_active: "The assignee must be an active member of this workspace.",
        security_incident_assignment_closed: "Resolved security incidents cannot be reassigned.",
        security_incident_assignment_conflict: "The incident changed in another request. Refresh and retry."
      };
      return json({ error: messages[code] ?? "The security incident assignment could not be updated." }, code === "security_incident_assignment_conflict" ? 409 : 400);
    }
  }
  const securityIncidentNoteMatch = path.match(/^\/api\/security\/incidents\/([\w-]+)\/notes$/);
  if (securityIncidentNoteMatch && request4.method === "POST") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4);
    const rawNote = body && typeof body.note === "string" ? body.note.trim() : "";
    if (rawNote.length > 2e3) return json({ error: "Investigation notes must be 2,000 characters or fewer." }, 400);
    const note = rawNote ? cleanText(rawNote, 2e3) : "";
    if (!note) return json({ error: "Enter an investigation note of up to 2,000 characters." }, 400);
    try {
      const event = await addSecurityIncidentNote(env, ownerId, actorSubject, securityIncidentNoteMatch[1], note);
      return event ? json({ event }, 201) : json({ error: "Security incident not found." }, 404);
    } catch {
      return json({ error: "The investigation note could not be recorded." }, 400);
    }
  }
  const securityIncidentMatch = path.match(/^\/api\/security\/incidents\/([\w-]+)$/);
  if (securityIncidentMatch && request4.method === "PATCH") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4);
    if (!body || !["acknowledged", "resolved"].includes(String(body.status))) {
      return json({ error: "Choose acknowledged or resolved for the security incident." }, 400);
    }
    const previous = await env.DB.prepare(
      "SELECT id, issue_code, severity, status, summary FROM monitoring_incidents WHERE id = ? AND owner_id = ? AND issue_code LIKE 'security:%'"
    ).bind(securityIncidentMatch[1], ownerId).first();
    if (!previous) return json({ error: "Security incident not found." }, 404);
    try {
      const incident = await updateMonitoringIncident(env, ownerId, actorSubject, securityIncidentMatch[1], body.status);
      if (incident && incident.status !== previous.status) {
        try {
          await createMonitoringIncidentStatusNotifications(env, { ownerId, actorSubject, incident, previousStatus: previous.status });
        } catch {
        }
      }
      return incident ? json({ incident }) : json({ error: "Security incident not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        monitoring_incident_transition_invalid: "That security incident status transition is not allowed.",
        monitoring_incident_status_conflict: "The security incident changed in another request. Refresh and retry."
      };
      return json({ error: messages[code] ?? "The security incident could not be updated." }, 409);
    }
  }
  if (request4.method === "GET" && path === "/api/security/credential-vault-status") {
    try {
      return json({ credential_vault: await getCredentialVaultStatus(env, ownerId) });
    } catch {
      return json({ error: "Credential vault status is unavailable. Confirm that the credential tables are migrated." }, 503);
    }
  }
  if (request4.method === "GET" && path === "/api/operations") {
    const [database, workspaces, shortcuts, lifecycle, ownership, hierarchyCycles] = await Promise.all([
      env.DB.prepare("SELECT 1 AS ok").first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM projects WHERE owner_id = ?").bind(ownerId).first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM shortcuts s JOIN projects p ON p.id = s.project_id WHERE p.owner_id = ?").bind(ownerId).first(),
      env.DB.prepare("SELECT status, COUNT(*) AS total FROM projects WHERE owner_id = ? GROUP BY status").bind(ownerId).all(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM projects p LEFT JOIN projects parent ON parent.id = p.parent_id WHERE p.owner_id = ? AND p.parent_id IS NOT NULL AND (parent.id IS NULL OR parent.owner_id <> p.owner_id)").bind(ownerId).first(),
      env.DB.prepare("WITH RECURSIVE ancestors(origin, node_id) AS (SELECT id, id FROM projects WHERE owner_id = ? UNION SELECT a.origin, p.parent_id FROM ancestors a JOIN projects p ON p.id = a.node_id WHERE p.parent_id IS NOT NULL AND p.owner_id = ?) SELECT COUNT(DISTINCT a.origin) AS total FROM ancestors a JOIN projects p ON p.id = a.node_id WHERE p.parent_id = a.origin").bind(ownerId, ownerId).first()
    ]);
    const lifecycleCounts = Object.fromEntries((lifecycle.results || []).map((row) => [row.status, row.total]));
    const integrityIssues = (ownership?.total ?? 0) + (hierarchyCycles?.total ?? 0);
    return json({
      checked_at: (/* @__PURE__ */ new Date()).toISOString(),
      application: { status: "operational", name: env.APP_NAME ?? "X\xFBQ Central Command Center" },
      database: { status: database?.ok === 1 ? "operational" : "attention" },
      portfolio: {
        workspaces: workspaces?.total ?? 0,
        shortcuts: shortcuts?.total ?? 0,
        active: lifecycleCounts.active ?? 0,
        paused: lifecycleCounts.paused ?? 0,
        archived: lifecycleCounts.archived ?? 0
      },
      integrity: { status: integrityIssues === 0 ? "healthy" : "attention", ownership_violations: ownership?.total ?? 0, hierarchy_cycles: hierarchyCycles?.total ?? 0 }
    });
  }
  const projectImpactMatch = path.match(/^\/api\/projects\/([\w-]+)\/impact$/);
  if (projectImpactMatch && request4.method === "GET") {
    try {
      return json({ impact: await getProjectImpactReport(env, ownerId, projectImpactMatch[1]) });
    } catch (error) {
      return json({ error: error instanceof Error && error.message === "project_not_found" ? "Project not found." : "Project impact report is unavailable." }, 404);
    }
  }
  const projectDependenciesMatch = path.match(/^\/api\/projects\/([\w-]+)\/dependencies$/);
  if (projectDependenciesMatch && request4.method === "GET") {
    try {
      const dependencies = await listProjectDependencies(env, ownerId, projectDependenciesMatch[1]);
      return json({ dependencies });
    } catch (error) {
      return json({ error: error instanceof Error && error.message === "project_not_found" ? "Project not found." : "Project dependencies are unavailable." }, 404);
    }
  }
  if (projectDependenciesMatch && request4.method === "PUT") {
    if (!isSameOriginJson(request4, url)) return json({ error: "Same-origin JSON requests are required." }, 403);
    const body = await readSmallJson(request4, 16384);
    if (!body || !Array.isArray(body.dependency_ids)) return json({ error: "Provide a list of project dependency IDs." }, 400);
    try {
      const dependencies = await replaceProjectDependencies(env, ownerId, actorSubject, projectDependenciesMatch[1], body.dependency_ids);
      return json({ dependencies });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const status = code === "project_not_found" || code === "project_dependency_not_found" ? 404 : code === "project_dependency_cycle" ? 409 : 400;
      const message = code === "project_not_found" ? "Project not found." : code === "project_dependency_not_found" ? "One or more dependency projects were not found in this workspace." : code === "project_dependency_cycle" ? "These dependencies would create a circular project dependency." : code === "project_dependency_self" ? "A project cannot depend on itself." : code === "project_dependencies_duplicate" ? "Remove duplicate dependency selections." : "Provide up to 100 valid project dependency IDs.";
      return json({ error: message }, status);
    }
  }
  if (request4.method === "GET" && path === "/api/projects") {
    return json({ projects: await listProjects(env, ownerId) });
  }
  if (request4.method === "POST" && path === "/api/projects") {
    const body = await request4.json();
    const name = cleanText(body.name, 80);
    if (!name) return json({ error: "Project name is required." }, 400);
    const kind = ["business", "project", "system"].includes(String(body.kind)) ? String(body.kind) : "project";
    const parentId = cleanText(body.parent_id, 80) || null;
    if (parentId && !await ownsProject(env, ownerId, parentId)) return json({ error: "Choose a parent in your workspace." }, 400);
    const id = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO projects (id, owner_id, name, description, notes, icon, color, kind, parent_id, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT MAX(sort_order) + 1 FROM projects WHERE owner_id = ?), 0))"
    ).bind(id, ownerId, name, cleanText(body.description, 240), cleanText(body.notes, 2e3), cleanText(body.icon, 8) || "\u25C7", cleanColor(body.color), kind, parentId, ["active", "paused", "archived"].includes(String(body.status)) ? String(body.status) : "active", ownerId).run();
    return json({ id }, 201);
  }
  const projectMatch = path.match(/^\/api\/projects\/([\w-]+)$/);
  if (projectMatch && request4.method === "PATCH") {
    const id = projectMatch[1];
    if (!await ownsProject(env, ownerId, id)) return json({ error: "Project not found." }, 404);
    const body = await request4.json();
    const current = (await listProjects(env, ownerId)).find((item) => item.id === id);
    if (!current) return json({ error: "Project not found." }, 404);
    const name = cleanText(body.name ?? current.name, 80) || current.name;
    const description = cleanText(body.description ?? current.description, 240);
    const notes = cleanText(body.notes ?? current.notes, 2e3);
    const icon = cleanText(body.icon ?? current.icon, 8) || "\u25C7";
    const color = body.color === void 0 ? current.color : cleanColor(body.color);
    const kind = body.kind === void 0 ? current.kind : ["business", "project", "system"].includes(String(body.kind)) ? String(body.kind) : current.kind;
    const parentId = body.parent_id === void 0 ? current.parent_id : cleanText(body.parent_id, 80) || null;
    if (parentId === id) return json({ error: "A project cannot be its own parent." }, 400);
    if (parentId && !await ownsProject(env, ownerId, parentId)) return json({ error: "Choose a parent in your workspace." }, 400);
    if (parentId) {
      const descendants = await env.DB.prepare("WITH RECURSIVE tree(id) AS (SELECT id FROM projects WHERE parent_id = ? AND owner_id = ? UNION ALL SELECT p.id FROM projects p JOIN tree t ON p.parent_id = t.id WHERE p.owner_id = ?) SELECT id FROM tree").bind(id, ownerId, ownerId).all();
      if (descendants.results.some((row) => row.id === parentId)) return json({ error: "Moving this item would create a hierarchy loop." }, 400);
    }
    const status = body.status === void 0 ? current.status : ["active", "paused", "archived"].includes(String(body.status)) ? String(body.status) : current.status;
    const sortOrder = body.sort_order === void 0 ? current.sort_order : Number.isFinite(Number(body.sort_order)) ? Math.trunc(Number(body.sort_order)) : current.sort_order;
    await env.DB.prepare(
      "UPDATE projects SET name = ?, description = ?, notes = ?, icon = ?, color = ?, kind = ?, parent_id = ?, status = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?"
    ).bind(name, description, notes, icon, color, kind, parentId, status, sortOrder, id, ownerId).run();
    return json({ ok: true });
  }
  if (projectMatch && request4.method === "DELETE") {
    const id = projectMatch[1];
    try {
      const result = await deleteProjectWithApproval(env, {
        ownerId,
        actorId: actorSubject,
        projectId: id,
        approvalId: request4.headers.get("X-Action-Approval-Id") ?? ""
      });
      return json({ ok: true, deleted: result });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages = {
        project_not_found: "Project not found.",
        project_delete_approval_required: "A separate active workspace Owner must approve this exact project deletion before it can proceed.",
        project_delete_approval_invalid: "No valid, unexpired, unused destructive approval matches this exact project and requester.",
        project_delete_relationship_conflict: "Move or delete child workspaces before deleting this workspace. Also reassign assigned tasks and linked resources, or remove project dependencies before deletion.",
        project_delete_conflict: "The project changed before deletion could complete. Refresh and review its relationships.",
        project_delete_audit_failed: "The project deletion audit record could not be confirmed. Verify the project and audit history before retrying."
      };
      const status = code === "project_not_found" ? 404 : code === "project_delete_relationship_conflict" || code === "project_delete_conflict" ? 409 : code === "project_delete_approval_required" || code === "project_delete_approval_invalid" ? 403 : 503;
      return json({ error: messages[code] ?? "Project deletion could not be completed safely.", code: code || "project_delete_unavailable" }, status);
    }
  }
  if (request4.method === "POST" && path === "/api/shortcuts") {
    const body = await request4.json();
    const projectId = cleanText(body.project_id, 80);
    if (!await ownsProject(env, ownerId, projectId)) return json({ error: "Choose a valid project." }, 400);
    const title = cleanText(body.title, 80);
    const target = cleanText(body.url, 2048);
    if (!title || !validUrl(target)) return json({ error: "A title and valid HTTP(S) URL are required." }, 400);
    const id = crypto.randomUUID();
    const environment = ["production", "staging", "development", "administration", "documentation", "other"].includes(String(body.environment)) ? String(body.environment) : "other";
    await env.DB.prepare(
      "INSERT INTO shortcuts (id, project_id, title, url, category, description, environment, provider) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, projectId, title, target, cleanText(body.category, 40) || "Other", cleanText(body.description, 160), environment, cleanText(body.provider, 80)).run();
    return json({ id }, 201);
  }
  const shortcutMatch = path.match(/^\/api\/shortcuts\/([\w-]+)$/);
  if (shortcutMatch && request4.method === "PATCH") {
    const id = shortcutMatch[1];
    const body = await request4.json();
    const existing = await env.DB.prepare(
      "SELECT s.id FROM shortcuts s JOIN projects p ON p.id = s.project_id WHERE s.id = ? AND p.owner_id = ?"
    ).bind(id, ownerId).first();
    if (!existing) return json({ error: "Shortcut not found." }, 404);
    if (body.url !== void 0 && !validUrl(cleanText(body.url, 2048))) return json({ error: "A valid HTTP(S) URL is required." }, 400);
    if (body.title !== void 0 && !cleanText(body.title, 80)) return json({ error: "Shortcut title is required." }, 400);
    if (body.environment !== void 0 && !["production", "staging", "development", "administration", "documentation", "other"].includes(String(body.environment))) return json({ error: "Choose a supported resource environment." }, 400);
    const allowed = ["title", "url", "category", "description", "environment", "provider", "favorite", "sort_order"];
    const updates = allowed.filter((key) => body[key] !== void 0);
    if (!updates.length) return json({ ok: true });
    const assignments = updates.map((key) => `${key} = ?`).join(", ");
    const values = updates.map((key) => {
      if (key === "favorite") return body[key] ? 1 : 0;
      if (key === "environment") return String(body[key]);
      if (key === "sort_order") {
        const order = Number(body[key]);
        return Number.isFinite(order) ? Math.trunc(order) : 0;
      }
      return cleanText(body[key], key === "url" ? 2048 : key === "title" ? 80 : key === "provider" ? 80 : key === "category" ? 40 : 160);
    });
    await env.DB.prepare(`UPDATE shortcuts SET ${assignments}, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND project_id IN (SELECT id FROM projects WHERE owner_id = ?)`).bind(...values, id, ownerId).run();
    return json({ ok: true });
  }
  if (shortcutMatch && request4.method === "DELETE") {
    const id = shortcutMatch[1];
    const result = await env.DB.prepare(
      "DELETE FROM shortcuts WHERE id = ? AND project_id IN (SELECT id FROM projects WHERE owner_id = ?)"
    ).bind(id, ownerId).run();
    if (!result.meta.changes) return json({ error: "Shortcut not found." }, 404);
    return json({ ok: true });
  }
  if (request4.method === "GET" && path === "/api/export") {
    if (url.searchParams.get("version") === "2") {
      try {
        return json(await buildBackupV2Envelope(env, ownerId));
      } catch (error) {
        const rejectedBySafetyContract = error instanceof Error && error.message.startsWith("backup_export_validation_failed:");
        return json({
          error: rejectedBySafetyContract ? "The v2 backup was blocked because one or more records did not satisfy the portable export safety contract." : "The v2 backup service is temporarily unavailable.",
          code: rejectedBySafetyContract ? "backup_export_not_ready" : "backup_export_unavailable"
        }, rejectedBySafetyContract ? 422 : 503);
      }
    }
    return json({ version: 1, exported_at: (/* @__PURE__ */ new Date()).toISOString(), projects: await listProjects(env, ownerId) });
  }
  if (request4.method === "POST" && path === "/api/import") {
    let body;
    try {
      body = await request4.json();
    } catch {
      return json({ error: "Backup must contain valid JSON." }, 400);
    }
    if (!body || !Array.isArray(body.projects) || body.projects.length > 100) {
      return json({ error: "Invalid backup file. A backup may contain up to 100 projects." }, 400);
    }
    if (body.version !== void 0 && body.version !== 1) {
      return json({ error: "This backup version is not supported." }, 400);
    }
    const statements = [];
    const importedIds = /* @__PURE__ */ new Map();
    const parentLinks = [];
    let importedProjects = 0;
    for (const [projectIndex, raw] of body.projects.entries()) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const project = raw;
      if (Array.isArray(project.shortcuts) && project.shortcuts.length > 100) {
        return json({ error: "A project in this backup exceeds the 100-shortcut import limit." }, 413);
      }
      const name = cleanText(project.name, 80);
      if (!name) continue;
      const id = crypto.randomUUID();
      if (typeof project.id === "string") importedIds.set(project.id, id);
      if (typeof project.parent_id === "string") parentLinks.push({ id, parentId: project.parent_id });
      const projectOrder = Number(project.sort_order);
      statements.push(env.DB.prepare(
        "INSERT INTO projects (id, owner_id, name, description, notes, icon, color, kind, parent_id, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)"
      ).bind(
        id,
        ownerId,
        name,
        cleanText(project.description, 240),
        cleanText(project.notes, 2e3),
        cleanText(project.icon, 8) || "\u25C7",
        cleanColor(project.color),
        ["business", "project", "system"].includes(String(project.kind)) ? String(project.kind) : "project",
        ["active", "paused", "archived"].includes(String(project.status)) ? String(project.status) : "active",
        Number.isSafeInteger(projectOrder) ? projectOrder : projectIndex
      ));
      importedProjects += 1;
      if (Array.isArray(project.shortcuts)) {
        for (const [shortcutIndex, item] of project.shortcuts.slice(0, 100).entries()) {
          if (!item || typeof item !== "object" || Array.isArray(item)) continue;
          const shortcut = item;
          const title = cleanText(shortcut.title, 80);
          const target = cleanText(shortcut.url, 2048);
          if (!title || !validUrl(target)) continue;
          const shortcutOrder = Number(shortcut.sort_order);
          statements.push(env.DB.prepare(
            "INSERT INTO shortcuts (id, project_id, title, url, category, description, environment, provider, favorite, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
          ).bind(
            crypto.randomUUID(),
            id,
            title,
            target,
            cleanText(shortcut.category, 40) || "Other",
            cleanText(shortcut.description, 160),
            ["production", "staging", "development", "administration", "documentation", "other"].includes(String(shortcut.environment)) ? String(shortcut.environment) : "other",
            cleanText(shortcut.provider, 80),
            shortcut.favorite ? 1 : 0,
            Number.isSafeInteger(shortcutOrder) ? shortcutOrder : shortcutIndex
          ));
        }
      }
    }
    const parentGraph = /* @__PURE__ */ new Map();
    for (const link of parentLinks) {
      const parentId = importedIds.get(link.parentId);
      if (parentId && parentId !== link.id) parentGraph.set(link.id, parentId);
    }
    for (const startId of parentGraph.keys()) {
      const visited = /* @__PURE__ */ new Set();
      let currentId = startId;
      while (currentId && parentGraph.has(currentId)) {
        if (visited.has(currentId)) return json({ error: "Backup contains a circular workspace hierarchy." }, 400);
        visited.add(currentId);
        currentId = parentGraph.get(currentId);
      }
    }
    const parentUpdates = [];
    for (const link of parentLinks) {
      const parentId = importedIds.get(link.parentId);
      if (parentId && parentId !== link.id) {
        parentUpdates.push(env.DB.prepare("UPDATE projects SET parent_id = ? WHERE id = ? AND owner_id = ?").bind(parentId, link.id, ownerId));
      }
    }
    if (statements.length + parentUpdates.length > 1e3) {
      return json({ error: "This backup exceeds the 1,000-record atomic import limit. Split it into smaller backups and retry." }, 413);
    }
    statements.push(...parentUpdates);
    if (statements.length) await env.DB.batch(statements);
    return json({ imported: importedProjects }, 201);
  }
  if (request4.method === "GET" && ["/api/admin", "/api/admin/overview"].includes(path)) {
    try {
      return json(await getAdminControlPlane(env, ownerId));
    } catch {
      return json({ error: "Administration is unavailable until migration 0022 is applied." }, 503);
    }
  }
  if (request4.method === "PATCH" && path === "/api/admin/profile") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid account profile update is required." }, 400);
    try {
      const profile = await updateAdminProfile(env, ownerId, actorSubject, {
        organizationDisplayName: cleanText(body.organization_display_name, 121),
        contactLabel: cleanText(body.contact_label, 121),
        timezone: cleanText(body.timezone, 81)
      });
      return json({ profile });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      return json({ error: code === "admin_timezone_invalid" ? "Choose a valid IANA timezone." : "Organization name and contact label must fit their allowed limits." }, 400);
    }
  }
  if (request4.method === "PATCH" && path === "/api/admin/preferences") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "Valid workspace preferences are required." }, 400);
    try {
      const preferences = await updateAdminPreferences(env, ownerId, actorSubject, {
        theme: cleanText(body.theme, 20),
        density: cleanText(body.density, 20),
        dateFormat: cleanText(body.date_format, 20),
        defaultLandingView: cleanText(body.default_landing_view, 20)
      });
      return json({ preferences });
    } catch {
      return json({ error: "One or more workspace preferences are invalid." }, 400);
    }
  }
  if (request4.method === "PATCH" && path === "/api/admin/notifications") {
    const body = await readSmallJson(request4);
    if (!body || [body.tasks, body.approvals, body.security, body.automation, body.announcements].some((value) => typeof value !== "boolean")) return json({ error: "All in-app notification settings must be boolean values." }, 400);
    try {
      const notifications = await updateAdminNotifications(env, ownerId, actorSubject, {
        tasks: body.tasks === true,
        approvals: body.approvals === true,
        security: body.security === true,
        automation: body.automation === true,
        announcements: body.announcements === true
      });
      return json({ notifications });
    } catch {
      return json({ error: "Notification preferences could not be saved." }, 400);
    }
  }
  if (request4.method === "GET" && path === "/api/admin/access-reviews") {
    try {
      return json({ reviews: await listAccessReviews(env, ownerId, actorSubject) });
    } catch {
      return json({ error: "Access reviews require an active Owner or Administrator membership." }, 403);
    }
  }
  if (request4.method === "POST" && path === "/api/admin/access-reviews") {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid access review title is required." }, 400);
    try {
      const review = await createAccessReview(env, ownerId, actorSubject, {
        title: cleanText(body.title, 161),
        dueAt: typeof body.due_at === "string" ? cleanText(body.due_at, 80) : null
      });
      return json(review, 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      return json({
        error: code === "access_review_title_invalid" ? "Enter a title of 1\u2013160 characters." : code === "access_review_due_date_invalid" ? "Choose a valid review due date." : code === "access_review_member_limit_exceeded" ? "This workspace has more than 500 memberships; split the review into smaller governed scopes." : code === "access_review_no_members" ? "No reviewable workspace memberships were found." : "Access review creation requires an active Owner or Administrator membership."
      }, code === "access_review_permission_denied" ? 403 : 400);
    }
  }
  const accessReviewDetailMatch = path.match(/^\/api\/admin\/access-reviews\/([\w-]+)$/);
  if (request4.method === "GET" && accessReviewDetailMatch) {
    try {
      const review = await getAccessReview(env, ownerId, actorSubject, accessReviewDetailMatch[1]);
      return review ? json(review) : json({ error: "Access review not found." }, 404);
    } catch {
      return json({ error: "Access reviews require an active Owner or Administrator membership." }, 403);
    }
  }
  const accessReviewDecisionMatch = path.match(/^\/api\/admin\/access-reviews\/([\w-]+)\/items\/([\w-]+)$/);
  if (request4.method === "PATCH" && accessReviewDecisionMatch) {
    const body = await readSmallJson(request4);
    if (!body) return json({ error: "A valid access review decision is required." }, 400);
    try {
      await recordAccessReviewDecision(
        env,
        ownerId,
        actorSubject,
        accessReviewDecisionMatch[1],
        accessReviewDecisionMatch[2],
        {
          decision: cleanText(body.decision, 20),
          decisionRole: body.decision_role == null ? null : cleanText(body.decision_role, 20),
          notes: cleanText(body.notes, 1001)
        }
      );
      const review = await getAccessReview(env, ownerId, actorSubject, accessReviewDecisionMatch[1]);
      return review ? json(review) : json({ error: "Access review not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      return json({
        error: code === "access_review_item_not_found_or_closed" ? "This review item is unavailable or its review is already complete." : code === "access_review_notes_invalid" ? "Review notes must be 1,000 characters or fewer." : code === "access_review_decision_role_invalid" ? "Choose a valid role only when recommending a role change." : "Access review decisions require an active Owner or Administrator membership."
      }, code === "access_review_permission_denied" ? 403 : 400);
    }
  }
  const accessReviewCompleteMatch = path.match(/^\/api\/admin\/access-reviews\/([\w-]+)\/complete$/);
  if (request4.method === "POST" && accessReviewCompleteMatch) {
    try {
      await completeAccessReview(env, ownerId, actorSubject, accessReviewCompleteMatch[1]);
      const review = await getAccessReview(env, ownerId, actorSubject, accessReviewCompleteMatch[1]);
      return review ? json(review) : json({ error: "Access review not found." }, 404);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      return json({
        error: code === "access_review_incomplete_or_not_found" ? "Resolve every review item before completion." : "Only an active Owner can complete an access review."
      }, code === "access_review_owner_required" ? 403 : 409);
    }
  }
  return json({ error: "Not found." }, 404);
}
__name(handleApi, "handleApi");

// src/security/workspace-route-policy.ts
var isReadMethod = /* @__PURE__ */ __name((method) => ["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase()), "isReadMethod");
var isOwnerOnlyOperation = /* @__PURE__ */ __name((method, path) => {
  const verb = method.toUpperCase();
  if (path === "/api/github/installations/start" || path === "/api/github/installations/callback") return true;
  if (path === "/api/organization/bootstrap") return true;
  if (/^\/api\/admin\/access-reviews\/[\w-]+\/complete$/.test(path)) return true;
  if (path === "/api/organization/legacy-data-migration/apply") return true;
  if (path === "/api/import" && verb !== "GET") return true;
  if (path.startsWith("/api/import/restore")) return true;
  if (/^\/api\/approvals\/[^/]+\/decision$/.test(path)) return true;
  if (path === "/api/provider-connections" && verb !== "GET") return true;
  if (/^\/api\/provider-connections\/[^/]+\/(?:check|discover)$/.test(path)) return true;
  if (/^\/api\/provider-connections\/[^/]+$/.test(path) && !isReadMethod(verb)) return true;
  if (path === "/api/provider-connections/verify" && !isReadMethod(verb)) return true;
  if (path === "/api/ai-provider-connections" && !isReadMethod(verb)) return true;
  if (path === "/api/ai-providers" && !isReadMethod(verb)) return true;
  if (/^\/api\/ai-provider-connections\/[^/]+\/credential$/.test(path)) return true;
  if (path === "/api/ai-model-profiles" && !isReadMethod(verb)) return true;
  if (path === "/api/ai-routing-profiles" && !isReadMethod(verb)) return true;
  if (path.startsWith("/api/mcp") && !isReadMethod(verb)) return true;
  if (path === "/api/credential-vault" && !isReadMethod(verb)) return true;
  if (/^\/api\/agents\/[^/]+\/(?:versions|permissions|trust-assessments|recovery-cases)$/.test(path) && !isReadMethod(verb)) return true;
  if (/^\/api\/agent-versions\/[^/]+\/restore$/.test(path) && !isReadMethod(verb)) return true;
  if (/^\/api\/agent-permissions\/[^/]+$/.test(path) && !isReadMethod(verb)) return true;
  if (/^\/api\/agent-recovery-cases\/[^/]+$/.test(path) && !isReadMethod(verb)) return true;
  return false;
}, "isOwnerOnlyOperation");
var isViewerAllowedOperation = /* @__PURE__ */ __name((method, path) => method.toUpperCase() === "POST" && (path === "/api/import/preview" || path === "/api/organization-invitations/accept" || path === "/api/notifications/read-all" || /^\/api\/notifications\/[\w-]+\/read$/.test(path)), "isViewerAllowedOperation");
var isAdministratorOperation = /* @__PURE__ */ __name((method, path) => {
  const verb = method.toUpperCase();
  if (path === "/api/admin" || path === "/api/admin/overview") return true;
  if (path === "/api/admin/access-reviews" || /^\/api\/admin\/access-reviews\/[\w-]+(?:\/items\/[\w-]+)?$/.test(path)) return true;
  if (path === "/api/announcements" && !isReadMethod(verb)) return true;
  if (/^\/api\/announcements\/[\w-]+$/.test(path) && !isReadMethod(verb)) return true;
  if (/^\/api\/announcements\/[\w-]+\/(?:publish|archive|events)$/.test(path)) return true;
  if (path.startsWith("/api/admin/") && !isReadMethod(verb)) return true;
  if (path === "/api/organization-invitations" && !isReadMethod(verb)) return true;
  if (/^\/api\/organization-invitations\/[^/]+$/.test(path) && path !== "/api/organization-invitations/accept" && !isReadMethod(verb)) return true;
  if (/^\/api\/organizations\/[^/]+\/(?:members|invitations)$/.test(path)) return true;
  if (/^\/api\/organizations\/[^/]+\/invitations\/[^/]+$/.test(path)) return true;
  if (/^\/api\/organizations\/[^/]+\/members\/[^/]+$/.test(path)) return true;
  if (path === "/api/knowledge/index/backfill" || path === "/api/knowledge/index/verify") return true;
  if (path === "/api/audit-events/export" || path === "/api/audit-events") return true;
  if (path === "/api/security/events") return true;
  if (path === "/api/security/incidents" || /^\/api\/security\/incidents\/[\w-]+(?:\/(?:events|assign|notes))?$/.test(path)) return true;
  if (/^\/api\/organizations\/[^/]+\/audit-events$/.test(path)) return true;
  return false;
}, "isAdministratorOperation");
var OPERATOR_MUTATIONS = [
  ["POST", /^\/api\/tasks$/],
  ["POST", /^\/api\/task-templates$/],
  ["DELETE", /^\/api\/task-templates\/[\w-]+$/],
  ["POST", /^\/api\/task-templates\/[\w-]+\/tasks$/],
  ["POST", /^\/api\/tasks\/[\w-]+\/comments$/],
  ["POST", /^\/api\/tasks\/[\w-]+\/runs$/],
  ["POST", /^\/api\/task-runs\/[\w-]+\/retry$/],
  ["PATCH", /^\/api\/task-runs\/[\w-]+$/],
  ["POST", /^\/api\/tasks\/[\w-]+\/dependencies$/],
  ["PATCH", /^\/api\/tasks\/[\w-]+$/],
  ["POST", /^\/api\/monitoring\/evaluate$/],
  ["PATCH", /^\/api\/monitoring\/incidents\/[\w-]+$/],
  ["POST", /^\/api\/analytics\/snapshots$/],
  ["POST", /^\/api\/automations$/],
  ["POST", /^\/api\/automations\/[\w-]+\/runs$/],
  ["POST", /^\/api\/automations\/[\w-]+\/versions$/],
  ["PATCH", /^\/api\/automations\/[\w-]+$/],
  ["POST", /^\/api\/automations\/[\w-]+\/triggers$/],
  ["POST", /^\/api\/automation-runs\/[\w-]+\/cancel$/],
  ["POST", /^\/api\/conversations$/],
  ["POST", /^\/api\/conversations\/[\w-]+\/messages$/],
  ["POST", /^\/api\/conversations\/[\w-]+\/read$/],
  ["PATCH", /^\/api\/conversations\/[\w-]+$/],
  ["POST", /^\/api\/ai-offices$/],
  ["POST", /^\/api\/ai-offices\/[\w-]+\/members$/],
  ["POST", /^\/api\/ai-offices\/[\w-]+\/resources$/],
  ["PATCH", /^\/api\/ai-offices\/[\w-]+$/],
  ["PATCH", /^\/api\/ai-office-memberships\/[\w-]+$/],
  ["POST", /^\/api\/ai-office-handoffs$/],
  ["PATCH", /^\/api\/ai-office-handoffs\/[\w-]+$/],
  ["POST", /^\/api\/central-agent\/intakes$/],
  ["POST", /^\/api\/orchestration-plans$/],
  ["PATCH", /^\/api\/orchestration-plans\/[\w-]+$/],
  ["POST", /^\/api\/agents$/],
  ["PATCH", /^\/api\/agents\/[\w-]+$/],
  ["POST", /^\/api\/tasks\/[\w-]+\/assignment$/],
  ["PATCH", /^\/api\/agent-assignments\/[\w-]+$/],
  ["POST", /^\/api\/knowledge$/],
  ["PATCH", /^\/api\/knowledge\/[\w-]+$/],
  ["POST", /^\/api\/knowledge\/[\w-]+\/versions\/[\w-]+\/restore$/],
  ["POST", /^\/api\/approvals$/],
  ["PATCH", /^\/api\/resources\/[\w-]+\/workspace$/],
  ["PATCH", /^\/api\/resources\/[\w-]+\/lifecycle$/],
  ["PUT", /^\/api\/projects\/[\w-]+\/dependencies$/],
  ["POST", /^\/api\/projects$/],
  ["PATCH", /^\/api\/projects\/[\w-]+$/],
  ["DELETE", /^\/api\/projects\/[\w-]+$/],
  ["POST", /^\/api\/shortcuts$/],
  ["PATCH", /^\/api\/shortcuts\/[\w-]+$/],
  ["DELETE", /^\/api\/shortcuts\/[\w-]+$/]
];
var isOperatorAllowedOperation = /* @__PURE__ */ __name((method, path) => {
  const verb = method.toUpperCase();
  return OPERATOR_MUTATIONS.some(([allowedVerb, pattern]) => allowedVerb === verb && pattern.test(path));
}, "isOperatorAllowedOperation");
function authorizeWorkspaceRoute(method, path, role) {
  if (method.toUpperCase() === "OPTIONS") return { allowed: true, reason: "allowed" };
  if (role === "owner") return { allowed: true, reason: "allowed" };
  if (isOwnerOnlyOperation(method, path)) {
    return { allowed: false, reason: "owner_required" };
  }
  if (isAdministratorOperation(method, path)) {
    return role === "administrator" ? { allowed: true, reason: "allowed" } : { allowed: false, reason: "administrator_required" };
  }
  if (isReadMethod(method) || isViewerAllowedOperation(method, path)) return { allowed: true, reason: "allowed" };
  if (role === "viewer") return { allowed: false, reason: "read_only_role" };
  if (isOperatorAllowedOperation(method, path)) return { allowed: true, reason: "allowed" };
  return { allowed: false, reason: "owner_required" };
}
__name(authorizeWorkspaceRoute, "authorizeWorkspaceRoute");

// src/index.ts
import indexHtml from "./c7aa0fc95795de9acff0267a19844a0d10625ca3-index.html";
import invitationHtml from "./7f62181a95133290350618ac47755da131ae01b7-invitation.html";
import invitationJs from "./b37b0b70559efaf6a4ba7b869258d40bf379736c-invitation.js.txt";
import appJs from "./a0d50f8c6bb9510a2f5ceed4b2aa04a775db0192-app.js.txt";
import stylesCss from "./1a29827ce8970192c75093a92b21f39893a055dc-styles.css.txt";
import serviceWorker from "./329f05688b0504943f63baa16a24a5ad6fd93a2c-sw.js.txt";
var securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"
};
var webManifest = JSON.stringify({
  name: "X\xFBQ Central Command Center",
  short_name: "X\xFBQ Command",
  description: "The central control space for the X\xFBQ ecosystem.",
  id: "/",
  start_url: "/",
  scope: "/",
  display: "standalone",
  display_override: ["standalone", "minimal-ui"],
  orientation: "any",
  background_color: "#0b0e12",
  theme_color: "#080b12",
  icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }]
});
var appIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#0b0e12"/><path d="M118 112h88l188 288h-88zM394 112h-88L118 400h88z" fill="#c9f06a"/></svg>';
var secure = /* @__PURE__ */ __name((response) => {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(securityHeaders)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}, "secure");
var staticAsset = /* @__PURE__ */ __name((pathname) => {
  if (pathname === "/invite" || pathname === "/invite.html") {
    return new Response(invitationHtml, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  }
  if (pathname === "/invitation.js") {
    return new Response(invitationJs, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" } });
  }
  if (pathname === "/" || pathname === "/index.html") {
    return new Response(indexHtml, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" } });
  }
  if (pathname === "/app.js") {
    return new Response(appJs, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=300" } });
  }
  if (pathname === "/styles.css") {
    return new Response(stylesCss, { headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=300" } });
  }
  if (pathname === "/manifest.webmanifest") {
    return new Response(webManifest, { headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
  }
  if (pathname === "/icon.svg") {
    return new Response(appIcon, { headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=86400" } });
  }
  if (pathname === "/sw.js") {
    return new Response(serviceWorker, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", "Service-Worker-Allowed": "/" } });
  }
  return new Response("Not found.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}, "staticAsset");
var index_default = {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil((async () => {
      const result = await captureScheduledAnalyticsSnapshots(env, controller.scheduledTime);
      console.log(JSON.stringify({
        event: "analytics_snapshot_schedule",
        scheduled_at: new Date(controller.scheduledTime).toISOString(),
        ...result
      }));
    })().catch((error) => {
      console.error(JSON.stringify({
        event: "analytics_snapshot_schedule_failed",
        error: error instanceof Error ? error.message : "unknown_error"
      }));
    }));
  },
  async fetch(request4, env) {
    const url = new URL(request4.url);
    if (url.pathname === "/auth/github/start") {
      return secure(await handleGitHubOAuthStart(request4, env));
    }
    if (url.pathname === "/auth/github/callback") {
      return secure(await handleGitHubOAuthCallback(request4, env));
    }
    if (url.pathname === "/cloudflare-auth/session") {
      const accessIdentity = await authenticate(request4, env);
      if (!accessIdentity) return secure(Response.json({ error: "Cloudflare Access authentication required." }, { status: 401, headers: { "Cache-Control": "no-store" } }));
      if (!["GET", "POST"].includes(request4.method)) return secure(Response.json({ error: "Method not allowed." }, { status: 405, headers: { "Cache-Control": "no-store" } }));
      let invitationToken = "";
      if (request4.method === "POST") {
        if (request4.headers.get("Origin") !== url.origin || (request4.headers.get("Content-Type") ?? "").toLowerCase().split(";")[0]?.trim() !== "application/json") {
          return secure(Response.json({ error: "Same-origin JSON is required." }, { status: 403, headers: { "Cache-Control": "no-store" } }));
        }
        const declaredLength = Number(request4.headers.get("Content-Length") ?? 0);
        if (declaredLength > 8192) return secure(Response.json({ error: "The invitation request is too large." }, { status: 413, headers: { "Cache-Control": "no-store" } }));
        try {
          const raw = await request4.text();
          if (!raw || new TextEncoder().encode(raw).byteLength > 8192) throw new Error("invalid_body");
          const body = JSON.parse(raw);
          invitationToken = typeof body.invitation_token === "string" ? body.invitation_token.trim() : "";
        } catch {
          return secure(Response.json({ error: "A valid invitation token is required." }, { status: 400, headers: { "Cache-Control": "no-store" } }));
        }
      }
      const githubIdentity = await authenticateGitHubSession(request4, env);
      let workspaceIdentity = githubIdentity ? await resolveCloudflareAccessWorkspaceIdentity(env, accessIdentity) : null;
      if (githubIdentity && (!workspaceIdentity || workspaceIdentity.role !== "owner")) {
        workspaceIdentity = await linkCloudflareAccessWorkspaceIdentity(env, accessIdentity, githubIdentity);
      }
      if (!workspaceIdentity && request4.method === "POST" && invitationToken) {
        if (!accessIdentity.email) return secure(Response.json({ error: "The signed-in identity has no verified email claim." }, { status: 403, headers: { "Cache-Control": "no-store" } }));
        const cloudflareMembership = await verifyCloudflareAccountMembership(env, accessIdentity.email);
        if (cloudflareMembership.status !== "active") {
          return secure(Response.json({
            error: cloudflareMembership.status === "not_member" ? "This identity is not an accepted member of the configured X\xFBQ Cloudflare account." : "Cloudflare account membership verification is temporarily unavailable. Access is blocked until it can be verified.",
            code: cloudflareMembership.status === "not_member" ? "cloudflare_account_membership_required" : "cloudflare_membership_verification_unavailable"
          }, { status: cloudflareMembership.status === "not_member" ? 403 : 503, headers: { "Cache-Control": "no-store" } }));
        }
        try {
          await acceptOrganizationInvitation(env, {
            token: invitationToken,
            authenticatedSubject: accessIdentity.sub,
            authenticatedEmail: accessIdentity.email,
            identityProvider: "cloudflare_access",
            providerSubjectId: accessIdentity.sub
          });
        } catch {
          return secure(Response.json({ error: "The invitation is invalid, expired, already used, or does not match this signed-in identity." }, { status: 403, headers: { "Cache-Control": "no-store" } }));
        }
        workspaceIdentity = await resolveCloudflareAccessWorkspaceIdentity(env, accessIdentity);
      }
      if (!workspaceIdentity) workspaceIdentity = await resolveCloudflareAccessWorkspaceIdentity(env, accessIdentity);
      if (!workspaceIdentity && request4.method === "GET") {
        return secure(new Response(null, { status: 302, headers: { Location: "/invite", "Cache-Control": "no-store" } }));
      }
      if (!workspaceIdentity) return secure(Response.json({
        error: "This identity has no active workspace membership. Use a valid invitation or link this Access identity while signed in as a verified GitHub Organization Owner."
      }, { status: 403, headers: { "Cache-Control": "no-store" } }));
      return secure(await createCloudflareAccessSession(env, workspaceIdentity));
    }
    if (url.pathname === "/auth/logout") {
      return secure(await handleWorkspaceLogout(request4, env));
    }
    if (url.pathname.startsWith("/api/")) {
      if (request4.method === "OPTIONS") return secure(new Response(null, { status: 204, headers: {
        "Allow": "GET, POST, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Origin": "null",
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      } }));
      const githubIdentity = await authenticateGitHubSession(request4, env);
      const cloudflareSessionIdentity = githubIdentity ? null : await authenticateCloudflareAccessSession(request4, env);
      const identity = githubIdentity ?? cloudflareSessionIdentity;
      if (!identity) return secure(Response.json({ error: "Authentication required." }, { status: 401, headers: { "Cache-Control": "no-store" } }));
      const authorization = authorizeWorkspaceRoute(request4.method, url.pathname.replace(/\/+$/, "") || "/", identity.role);
      if (!authorization.allowed) {
        return secure(Response.json({
          error: "This workspace role does not have permission for the requested operation.",
          code: authorization.reason
        }, { status: 403, headers: { "Cache-Control": "no-store" } }));
      }
      return secure(await handleApi(request4, env, identity.workspaceId, identity.email, identity.actorSubject, identity.role));
    }
    return secure(staticAsset(url.pathname));
  }
};
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
