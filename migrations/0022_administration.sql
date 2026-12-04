PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS owner_workspace_settings (
  owner_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '' CHECK(length(display_name) <= 120),
  timezone TEXT NOT NULL DEFAULT 'UTC' CHECK(length(timezone) BETWEEN 1 AND 80),
  locale TEXT NOT NULL DEFAULT 'en' CHECK(length(locale) BETWEEN 2 AND 12),
  theme TEXT NOT NULL DEFAULT 'dark' CHECK(theme IN ('dark','light','system')),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS owner_notification_preferences (
  owner_id TEXT PRIMARY KEY,
  in_app_enabled INTEGER NOT NULL DEFAULT 1 CHECK(in_app_enabled IN (0,1)),
  task_updates INTEGER NOT NULL DEFAULT 1 CHECK(task_updates IN (0,1)),
  approval_updates INTEGER NOT NULL DEFAULT 1 CHECK(approval_updates IN (0,1)),
  incident_updates INTEGER NOT NULL DEFAULT 1 CHECK(incident_updates IN (0,1)),
  automation_updates INTEGER NOT NULL DEFAULT 1 CHECK(automation_updates IN (0,1)),
  provider_updates INTEGER NOT NULL DEFAULT 1 CHECK(provider_updates IN (0,1)),
  email_enabled INTEGER NOT NULL DEFAULT 0 CHECK(email_enabled = 0),
  push_enabled INTEGER NOT NULL DEFAULT 0 CHECK(push_enabled = 0),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS owner_access_policy (
  owner_id TEXT PRIMARY KEY,
  account_mode TEXT NOT NULL DEFAULT 'single_owner' CHECK(account_mode = 'single_owner'),
  additional_members_enabled INTEGER NOT NULL DEFAULT 0 CHECK(additional_members_enabled = 0),
  cloudflare_access_required INTEGER NOT NULL DEFAULT 1 CHECK(cloudflare_access_required = 1),
  privileged_actions_require_approval INTEGER NOT NULL DEFAULT 1 CHECK(privileged_actions_require_approval = 1),
  external_execution_enabled INTEGER NOT NULL DEFAULT 0 CHECK(external_execution_enabled = 0),
  paid_ai_enabled INTEGER NOT NULL DEFAULT 0 CHECK(paid_ai_enabled = 0),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS owner_access_reviews (
  owner_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','reviewed')),
  reviewed_at TEXT,
  review_notes TEXT NOT NULL DEFAULT '' CHECK(length(review_notes) <= 2000),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK((status = 'pending' AND reviewed_at IS NULL) OR (status = 'reviewed' AND reviewed_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS admin_events (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK(length(event_type) BETWEEN 1 AND 80),
  details_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details_json)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_admin_events_owner_time ON admin_events(owner_id, created_at DESC);

CREATE TRIGGER IF NOT EXISTS owner_access_policy_guard_insert
BEFORE INSERT ON owner_access_policy
WHEN NEW.account_mode <> 'single_owner' OR NEW.additional_members_enabled <> 0
  OR NEW.cloudflare_access_required <> 1 OR NEW.privileged_actions_require_approval <> 1
  OR NEW.external_execution_enabled <> 0 OR NEW.paid_ai_enabled <> 0
BEGIN
  SELECT RAISE(ABORT, 'owner-only access policy is immutable');
END;

CREATE TRIGGER IF NOT EXISTS owner_access_policy_guard_update
BEFORE UPDATE ON owner_access_policy
WHEN NEW.account_mode <> 'single_owner' OR NEW.additional_members_enabled <> 0
  OR NEW.cloudflare_access_required <> 1 OR NEW.privileged_actions_require_approval <> 1
  OR NEW.external_execution_enabled <> 0 OR NEW.paid_ai_enabled <> 0
BEGIN
  SELECT RAISE(ABORT, 'owner-only access policy is immutable');
END;

CREATE TRIGGER IF NOT EXISTS owner_settings_identity_immutable
BEFORE UPDATE OF owner_id ON owner_workspace_settings
WHEN NEW.owner_id <> OLD.owner_id
BEGIN
  SELECT RAISE(ABORT, 'owner workspace settings identity is immutable');
END;

CREATE TRIGGER IF NOT EXISTS owner_notification_identity_immutable
BEFORE UPDATE OF owner_id, email_enabled, push_enabled ON owner_notification_preferences
WHEN NEW.owner_id <> OLD.owner_id OR NEW.email_enabled <> 0 OR NEW.push_enabled <> 0
BEGIN
  SELECT RAISE(ABORT, 'external notification channels are disabled');
END;

CREATE TRIGGER IF NOT EXISTS owner_access_reviews_identity_immutable
BEFORE UPDATE OF owner_id ON owner_access_reviews
WHEN NEW.owner_id <> OLD.owner_id
BEGIN
  SELECT RAISE(ABORT, 'owner access review identity is immutable');
END;

CREATE TRIGGER IF NOT EXISTS admin_events_no_update
BEFORE UPDATE ON admin_events
BEGIN
  SELECT RAISE(ABORT, 'administration events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS admin_events_no_delete
BEFORE DELETE ON admin_events
BEGIN
  SELECT RAISE(ABORT, 'administration events are append-only');
END;
