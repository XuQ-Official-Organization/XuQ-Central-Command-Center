/**
 * Pure, side-effect-free validation for the XûQ Central Command Center v2
 * backup envelope. This module deliberately has no Env/DB/provider dependency.
 *
 * It validates envelope integrity and rejects secret-like fields. It does NOT
 * validate per-table columns, ownership relationships, or produce restore SQL.
 */
export const BACKUP_V2_FORMAT = "xuq-central-command-center-backup";
export const BACKUP_V2_VERSION = 2;
export const BACKUP_V2_MAX_BYTES = 5 * 1024 * 1024;
export const BACKUP_V2_MAX_DATASETS = 40;
export const BACKUP_V2_MAX_RECORDS = 20_000;
export const BACKUP_V2_MAX_DEPTH = 16;
export const BACKUP_V2_MAX_STRING_LENGTH = 100_000;

const ENVELOPE_KEYS = new Set(["format", "version", "created_at", "source_app", "schema_version", "manifest", "datasets", "excluded", "compatibility"]);
const MANIFEST_ENTRY_KEYS = new Set(["record_count", "byte_count", "sha256"]);
const COMPATIBILITY_KEYS = new Set(["minimum_schema_version", "maximum_schema_version"]);

const PORTABLE_DATASETS = new Set([
  "projects", "shortcuts", "resource_inventory", "provider_connections",
  "tasks", "task_dependencies", "agent_profiles", "agent_assignments",
  "knowledge_documents", "knowledge_versions", "orchestration_plans",
  "orchestration_plan_steps", "task_templates", "task_comments",
  "central_agent_profiles", "central_agent_intakes", "ai_offices",
  "ai_office_resources", "ai_office_handoffs", "conversations", "messages",
  "automation_workflows", "automation_versions", "automation_triggers",
  "ai_provider_policy", "ai_provider_connections", "ai_model_profiles",
  "ai_routing_profiles", "mcp_policy", "mcp_servers", "mcp_tools",
  "admin_account_profiles", "admin_preferences", "admin_notification_preferences"
]);

const FORBIDDEN_KEY = /(?:secret|token|password|passwd|ciphertext|private[_-]?key|credential|session|cookie|authorization|access[_-]?key|refresh[_-]?token|api[_-]?key)/i;

export interface BackupV2ManifestEntry {
  record_count: number;
  byte_count: number;
  sha256: string;
}

export interface BackupV2Envelope {
  format: typeof BACKUP_V2_FORMAT;
  version: typeof BACKUP_V2_VERSION;
  created_at: string;
  source_app: "XûQ Central Command Center";
  schema_version: number;
  manifest: Record<string, BackupV2ManifestEntry>;
  datasets: Record<string, Record<string, unknown>[]>;
  excluded: Array<{ category: string; reason: string }>;
  compatibility: { minimum_schema_version: number; maximum_schema_version: number };
}

export interface BackupV2ValidationResult {
  valid: boolean;
  errors: string[];
  recordCount: number;
  datasetCount: number;
  canonicalByteCount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function canonicalize(value: unknown, depth = 0): string {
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

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Validate format, allowlisted dataset names, structural limits and integrity
 * metadata. Callers must still perform table-specific validation separately.
 */
export async function validateBackupV2Envelope(value: unknown): Promise<BackupV2ValidationResult> {
  const errors: string[] = [];
  let recordCount = 0;
  let canonicalByteCount = 0;
  let datasetCount = 0;

  if (!isRecord(value)) {
    return { valid: false, errors: ["backup_envelope_invalid"], recordCount, datasetCount, canonicalByteCount };
  }

  if (Object.keys(value).some((key) => !ENVELOPE_KEYS.has(key)) || Object.keys(value).length !== ENVELOPE_KEYS.size) errors.push("backup_envelope_fields_invalid");
  if (value.format !== BACKUP_V2_FORMAT) errors.push("backup_format_unsupported");
  if (value.version !== BACKUP_V2_VERSION) errors.push("backup_version_unsupported");
  if (value.source_app !== "XûQ Central Command Center") errors.push("backup_source_invalid");
  if (typeof value.created_at !== "string" || !Number.isFinite(Date.parse(value.created_at))) errors.push("backup_created_at_invalid");
  if (!isNonNegativeSafeInteger(value.schema_version)) errors.push("backup_schema_version_invalid");

  const compatibility = value.compatibility;
  if (!isRecord(compatibility) || Object.keys(compatibility).some((key) => !COMPATIBILITY_KEYS.has(key)) || Object.keys(compatibility).length !== COMPATIBILITY_KEYS.size ||
      !isNonNegativeSafeInteger(compatibility.minimum_schema_version) ||
      !isNonNegativeSafeInteger(compatibility.maximum_schema_version) ||
      (compatibility.minimum_schema_version as number) > (compatibility.maximum_schema_version as number)) {
    errors.push("backup_compatibility_invalid");
  } else if (isNonNegativeSafeInteger(value.schema_version) &&
      ((value.schema_version as number) < (compatibility.minimum_schema_version as number) ||
       (value.schema_version as number) > (compatibility.maximum_schema_version as number))) {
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

  // Enforce aggregate record limits before canonicalization or digest work.
  // This keeps an oversized parsed object from triggering unbounded CPU work.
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
    if (Object.keys(manifest).some((key) => !MANIFEST_ENTRY_KEYS.has(key)) || Object.keys(manifest).length !== MANIFEST_ENTRY_KEYS.size ||
        !isNonNegativeSafeInteger(manifest.record_count) ||
        !isNonNegativeSafeInteger(manifest.byte_count) ||
        typeof manifest.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(manifest.sha256)) {
      errors.push("backup_manifest_entry_invalid:" + name);
      continue;
    }
    if (manifest.record_count !== rows.length) errors.push("backup_record_count_mismatch:" + name);
    try {
      for (const row of rows) {
        if (!isRecord(row)) throw new Error("backup_record_invalid");
      }
      const canonical = canonicalize(rows);
      const byteCount = new TextEncoder().encode(canonical).byteLength;
      canonicalByteCount += byteCount;
      if (manifest.byte_count !== byteCount) errors.push("backup_byte_count_mismatch:" + name);
      if (await sha256Hex(canonical) !== manifest.sha256) errors.push("backup_checksum_mismatch:" + name);
    } catch (error) {
      const code = error instanceof Error ? error.message : "backup_dataset_invalid";
      errors.push(code + ":" + name);
    }
  }

  if (recordCount > BACKUP_V2_MAX_RECORDS) errors.push("backup_record_limit_exceeded");
  if (!Array.isArray(value.excluded) || value.excluded.some((entry) =>
    !isRecord(entry) || Object.keys(entry).some((key) => key !== "category" && key !== "reason") || Object.keys(entry).length !== 2 ||
    typeof entry.category !== "string" || typeof entry.reason !== "string" ||
    entry.category.length > 120 || entry.reason.length > 500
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
