import type { SourcedIdentityField as _SourcedIdentityField } from "./agent-identity";

/**
 * Shared contracts owned by the Integration Agent (docs/plan/03-INTEGRATION-AGENT-BACKLOG.md).
 * Other modules import these instead of redefining connector/import shapes,
 * and must read imported data only through modules/integrations/service.ts's
 * getNormalizedObjects() — never by querying integration_objects directly.
 */

export type IntegrationCategory =
  | "iam_iga"
  | "pam"
  | "cloud"
  | "ai_runtime"
  | "mcp"
  | "siem"
  | "ticketing"
  | "custom_api";

export type IntegrationType = {
  id: string;
  displayName: string;
  category: IntegrationCategory;
  defaultCapabilities: ConnectorCapabilities;
};

export type ConnectorCapabilities = {
  importIdentities?: boolean;
  importAccounts?: boolean;
  importApplications?: boolean;
  importEntitlements?: boolean;
  importAccess?: boolean;
  importPolicies?: boolean;
  importActivity?: boolean;
  // ACCESS-P0-44: vaulted privileged credentials (metadata, never secrets).
  importCredentials?: boolean;
  provision?: boolean;
  deprovision?: boolean;
  // INTEGRATION-P0-11: explicit write and ancillary capabilities. A write
  // runs only when its capability is declared here AND the connector
  // implements it (#12); every one defaults to off.
  createAccount?: boolean;
  updateAccount?: boolean;
  disableAccount?: boolean;
  deleteAccount?: boolean;
  grantAccess?: boolean;
  revokeAccess?: boolean;
  readUsage?: boolean;
  webhooks?: boolean;
  bulk?: boolean;
};

/** INTEGRATION-P0-11: the write operations and the capability each needs. */
export const CONNECTOR_WRITE_OPERATIONS = {
  create_account: "createAccount",
  update_account: "updateAccount",
  disable_account: "disableAccount",
  delete_account: "deleteAccount",
  grant_access: "grantAccess",
  revoke_access: "revokeAccess",
} as const satisfies Record<string, keyof ConnectorCapabilities>;
export type ConnectorWriteOperation = keyof typeof CONNECTOR_WRITE_OPERATIONS;
export const WRITE_CAPABILITY_KEYS = Object.values(CONNECTOR_WRITE_OPERATIONS) as (keyof ConnectorCapabilities)[];

export type ConnectorWriteStatus = "requested" | "succeeded" | "failed" | "blocked";

export type ConnectorWriteResult = {
  id: string;
  integrationId: string;
  idempotencyKey: string;
  operation: ConnectorWriteOperation;
  status: ConnectorWriteStatus;
  /** True when this call returned an earlier result for the same key. */
  replayed: boolean;
  externalId: string | null;
  error: string | null;
  /** INTEGRATION-P0-13: a failed write that may succeed if tried again now (WID-H02: never one the system may already have applied, unless the change is repeatable). */
  retryable?: boolean;
  /** WID-H02: the system may have applied this change and it is not repeatable: read the system before trying again. */
  uncertain?: boolean;
};

export type IntegrationStatus = "configured" | "connected" | "error" | "disabled";

export type Integration = {
  id: string;
  /** FOUNDATION-P0-34: its number in URLs (migration 0192). */
  ref?: number | null;
  tenantId: string;
  integrationTypeId: string;
  name: string;
  config: Record<string, unknown>;
  capabilities: ConnectorCapabilities;
  status: IntegrationStatus;
  lastSyncAt: string | null;
  nextSyncAt: string | null;
  createdAt: string;
  hasCredentials: boolean;
};

export type AuthType = "oauth2" | "api_key" | "basic" | "bearer" | "mtls";

/** `verification`: read again after a connector write (INTEGRATION-P0-13). */
export type SyncJobTrigger = "manual" | "scheduled" | "verification";
export type SyncJobStatus = "queued" | "running" | "succeeded" | "failed" | "partial";
/** INTEGRATION-P0-18: only a full run may mark staged objects missing at the source. */
export type SyncJobMode = "full" | "incremental" | "partial";
export type SyncJobMissingStatus = "none" | "applied" | "held" | "approved" | "discarded";

/** INTEGRATION-P0-19: one step after a sync's import (identity promotion or account reconciliation). */
export type SyncPipelineStepStatus = "pending" | "running" | "succeeded" | "partial" | "failed" | "skipped";
export type SyncPipelineStatus = "none" | "running" | "succeeded" | "partial" | "failed";
export type SyncPipelineStep = {
  /** identities: an identity source; accounts: an application's accounts; access: its entitlements and grants (ACCESS-P0-27). */
  kind: "identities" | "accounts" | "access";
  /** The identity source or application the step works on. */
  targetId: string;
  name: string;
  status: SyncPipelineStepStatus;
  /** The step's own run record (identity_reconciliation_runs / account_reconciliation_runs). */
  runId?: string;
  counts?: Record<string, number>;
  /** Why the step failed or was skipped. */
  reason?: string;
};

export type IntegrationSyncJob = {
  id: string;
  tenantId: string;
  integrationId: string;
  trigger: SyncJobTrigger;
  status: SyncJobStatus;
  startedAt: string | null;
  endedAt: string | null;
  recordsProcessed: number;
  recordsFailed: number;
  errors: unknown[];
  retryCount: number;
  correlationId: string;
  createdAt: string;
  mode: SyncJobMode;
  /** What the run decided about objects gone from the source (see modules/integrations/stagingRules.ts). */
  missingStatus: SyncJobMissingStatus;
  missingSummary: Record<string, Record<string, unknown>>;
  missingResolvedBy: string | null;
  missingResolvedAt: string | null;
  pipeline: SyncPipelineStep[];
  pipelineStatus: SyncPipelineStatus;
};

export type IntegrationObjectType =
  | "identity"
  | "account"
  | "application"
  | "entitlement"
  | "access_grant"
  | "policy"
  | "activity"
  // INTEGRATION-P0-06: MCP object families.
  | "mcp_server"
  | "mcp_tool"
  | "mcp_resource"
  // ACCESS-P0-44: a vaulted privileged credential's metadata.
  | "credential";

export type IntegrationObject = {
  id: string;
  tenantId: string;
  integrationId: string;
  objectType: IntegrationObjectType;
  externalId: string;
  raw: Record<string, unknown>;
  normalized: Record<string, unknown>;
  syncJobId: string | null;
  importedAt: string;
};

export type IntegrationMapping = {
  id: string;
  integrationId: string;
  objectType: string;
  sourceField: string;
  targetField: string;
};

// --- Normalized shapes connectors produce ---------------------------------

export type NormalizedIdentity = {
  externalId: string;
  displayName?: string;
  email?: string;
  identityType?: string;
};

export type NormalizedAccount = {
  externalId: string;
  application: string;
  owner?: string;
  entitlements?: string[];
};

export type NormalizedApplication = {
  externalId: string;
  name: string;
  category?: string;
};

export type NormalizedEntitlement = {
  externalId: string;
  application: string;
  name: string;
  dataClassification?: string;
  privilegeLevel?: "standard" | "elevated" | "admin";
};

export type NormalizedAccessGrant = {
  externalId: string;
  accountExternalId: string;
  entitlementExternalId: string;
  grantType?: string;
};

export type NormalizedPolicy = {
  externalId: string;
  name: string;
  description?: string;
};

export type NormalizedRuntimeEvent = {
  externalId: string;
  agentIdentityRef?: string;
  eventTime: string;
  source: "mcp" | "rest" | "webhook";
  tool?: string;
  application?: string;
  resource?: string;
  action: string;
  dataClassification?: string;
  success: boolean;
};

export type DiscoveredObject = {
  externalRef: string;
  objectType: IntegrationObjectType;
  summary: Record<string, unknown>;
};

export type AccessRequestInput = {
  accountExternalRef: string;
  entitlementExternalRef: string;
  justification: string;
};

/**
 * INTEGRATION-P0-06 (master P0-10) — the MCP inventory Integration
 * publishes: each MCP integration's server, its declared tools and its
 * resources, from `integration_objects` families `mcp_server` /
 * `mcp_tool` / `mcp_resource`. `operation` is derived deterministically
 * from the tool's own annotations first, then its name (never by a
 * model); "unknown" when neither says.
 */
export type McpToolOperation = "read" | "write" | "unknown";

export type McpTool = {
  integrationId: string;
  name: string;
  description: string | null;
  operation: McpToolOperation;
  /** How the operation was decided: the server's annotation, or the tool name. */
  operationBasis: "annotation" | "name" | "none";
  destructive: boolean;
  inputSchema: Record<string, unknown> | null;
  discoveredAt: string;
  /** False when the latest discovery no longer listed it (kept as evidence, never deleted). */
  stillDeclared: boolean;
  /** Owner feedback 2026-10-14: an AI agent behind the tool (it drafts, answers, generates), and why. */
  kind: "ai_agent" | "tool";
  kindReason: string | null;
  /** What the server declared about an AI agent: it only answers, or only drafts; its output is AI-generated. */
  declaredAutonomy: "answer_only" | "draft_only" | null;
  declaredAiGenerated: boolean;
};

export type McpResource = {
  integrationId: string;
  uri: string;
  name: string | null;
  mimeType: string | null;
  discoveredAt: string;
  stillDeclared: boolean;
};

export type McpServerInventory = {
  integrationId: string;
  integrationName: string;
  endpoint: string | null;
  serverName: string | null;
  serverVersion: string | null;
  protocolVersion: string | null;
  lastDiscoveredAt: string | null;
  tools: McpTool[];
  resources: McpResource[];
};

// ---------------------------------------------------------------------------
// WonderID identity sources (INTEGRATION-P0-08/09, 2026-09-26).
// ---------------------------------------------------------------------------

export const IDENTITY_SOURCE_TEMPLATES = ["csv", "scim", "rest", "hr_api", "integration"] as const;
export type IdentitySourceTemplate = (typeof IDENTITY_SOURCE_TEMPLATES)[number];

/** Identity types a source may create (never AI agents: they are registered). */
export const SOURCE_IDENTITY_TYPES = ["HUMAN", "EXTERNAL", "MACHINE", "SERVICE_ACCOUNT", "APPLICATION", "WORKLOAD", "API"] as const;

export const LEAVER_STRATEGIES = ["disable", "flag", "none"] as const;
export type LeaverStrategy = (typeof LEAVER_STRATEGIES)[number];

/** Where a source column can go: an identity field, its own id, or its manager's id. */
export const IDENTITY_SOURCE_TARGETS = [
  "externalId",
  "managerExternalId",
  "displayName",
  "email",
  "username",
  "subtype",
  "department",
  "title",
  "businessUnit",
  "location",
  "employmentType",
  "organization",
  "startDate",
  "endDate",
  "status",
] as const;
export type IdentitySourceTarget = (typeof IDENTITY_SOURCE_TARGETS)[number];
/** INTEGRATION-P0-20: a column can also go to one of the tenant's custom identity attributes, as `attribute:<name>`. */
export const ATTRIBUTE_TARGET_PREFIX = "attribute:";
export type AttributeTarget = `attribute:${string}`;
export type AttributeMapping = { source: string; target: IdentitySourceTarget | AttributeTarget };

export const CORRELATION_KINDS = ["email", "username", "composite"] as const;
export type CorrelationRule = { kind: (typeof CORRELATION_KINDS)[number]; fields?: _SourcedIdentityField[] };

export type IdentitySource = {
  id: string;
  /** FOUNDATION-P0-34: its number in URLs (migration 0192). */
  ref?: number | null;
  tenantId: string;
  name: string;
  template: IdentitySourceTemplate;
  integrationId: string | null;
  identityType: (typeof SOURCE_IDENTITY_TYPES)[number];
  authoritative: boolean;
  priority: number;
  authoritativeFields: _SourcedIdentityField[];
  attributeMappings: AttributeMapping[];
  correlationRules: CorrelationRule[];
  leaverStrategy: LeaverStrategy;
  leaverThresholdPercent: number;
  schedule: "manual" | "daily" | "hourly";
  status: "active" | "paused";
  /** Owner decision 2026-10-14: the ID role new people from this source are invited with (null: none). */
  defaultIdRole?: string | null;
  defaultIdRoleSetBy?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ReconciliationRunStatus = "queued" | "running" | "succeeded" | "partial" | "failed";

export type ReconciliationRun = {
  id: string;
  /** FOUNDATION-P0-34: its number in URLs (migration 0192). */
  ref?: number | null;
  sourceId: string;
  trigger: "upload" | "integration" | "manual";
  mode: "full" | "partial";
  status: ReconciliationRunStatus;
  recordsSeen: number;
  recordsInvalid: number;
  createdCount: number;
  updatedCount: number;
  unchangedCount: number;
  pendingCount: number;
  leaverCount: number;
  errorCount: number;
  guardTripped: boolean;
  /** A preview ("stage") run: planned, nothing changed. */
  dryRun: boolean;
  errors: { ref?: string; message: string }[];
  changes: { ref: string; identityId: string | null; action: string; changed?: string[] }[];
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
};

export type PendingCorrelation = {
  id: string;
  sourceId: string;
  runId: string | null;
  externalId: string;
  normalized: Record<string, unknown>;
  candidateIdentityIds: string[];
  reason: string;
  status: "pending" | "linked" | "created" | "dismissed";
  resolvedIdentityId: string | null;
  createdAt: string;
};

// ---------------------------------------------------------------------------
// Importing a CSV from an object page (2026-10-10, user decision): a preview
// first, then an additive apply. New records are added and existing ones
// updated; a record missing from the file is never removed or deactivated.
// ---------------------------------------------------------------------------

/** One record of an imported file, after the connector definition mapped it (canonical field names). */
export type ImportRecord = { row: number | null; externalId: string; values: Record<string, unknown> };

/** What the import would do with one record. */
export type ImportDecision = "new" | "update" | "unchanged" | "invalid" | "review";

export type ImportFieldChange = { field: string; from: string | null; to: string | null };

/**
 * One record's plan. `review`: it matches several existing records, so a
 * person decides; it is never applied to the closest guess (§17.6).
 * `note` says why a record is invalid or held, or what is kept as it is.
 */
export type ImportPlanRow = {
  row: number | null;
  externalId: string;
  decision: ImportDecision;
  targetId: string | null;
  changes: ImportFieldChange[];
  note: string | null;
};

export type ImportApplyOutcome = "created" | "updated" | "unchanged" | "skipped" | "failed";

export type ImportApplyRow = { row: number | null; externalId: string; outcome: ImportApplyOutcome; targetId: string | null; message: string | null };

export type ImportCounts = Record<ImportDecision, number>;
export type ImportOutcomeCounts = Record<ImportApplyOutcome, number>;
