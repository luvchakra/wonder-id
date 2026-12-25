import "server-only";

/**
 * The published contract for the Access Agent's module
 * (docs/plan/04-ACCESS-AGENT-BACKLOG.md). Other modules must import from
 * this file only — never query access_grants/policies/etc. directly.
 */

export { createApplication, listApplications, getApplication, createAccount, listAccountsForAgent } from "./applications";
export { createDataSource, updateDataSource, linkEntitlementToDataSource, listDataSources, validateDataSourceInput, type DataSourceInput } from "./dataSources";
export {
  createEntitlement,
  listEntitlementsForApplication,
  listEntitlementsForTenant,
  listEntitlementInventory,
  getEntitlement,
  setEntitlementOwner,
  listApplicationsForReview,
  type EntitlementWithContext,
  type EntitlementForReview,
} from "./entitlements";
export { getEffectiveAccess, getEffectiveAccessAsOf, explainAccessPath, createManualAccessGrant, revokeAccessGrant, getAccessGrant } from "./grants";
export { refreshAccessLedger, refreshAccessLedgerForAllTenants, getIdentityAccessLedger, getAccountAccessLedger, type IdentityAccessEntry } from "./ledger";
export { LEDGER_SOURCE_LABEL, LEDGER_STATUS_LABEL, type LedgerSource, type LedgerStatus } from "./ledgerRules";
export { createAccessRequest, listAccessRequests, decideAccessRequest } from "./requests";
export { recordApprovedAfterwards, type ApprovedAfterwardsInput } from "./approvedAfterwards";
export { removalOutcomes, leaverRemovalTasks, type RemovalStatus, type LeaverRemovalRow } from "./controlEvidence";
export { grantsForRequest, requestProgressFor } from "./pendingGrants";
export { listFulfilmentTasks, actOnFulfilmentTask, remindOverdueFulfilmentTasks, reassignFulfilmentTask, fulfilmentWorkload, type FulfilmentTask, type FulfilmentWorkload } from "./fulfilmentTasks";
export { listFulfilmentAssignments, setFulfilmentAssignment, removeFulfilmentAssignment, activeGroupIdsOf, type FulfilmentAssignment } from "./fulfilmentAssignments";
export { releaseLostConnectorRuns } from "./connectorFulfilment";
export { sweepAccessExpiry, remindExpiringAccess } from "./accessExpiry";
export { openLeaverRemovals } from "./leaverRemovals";
export { endedRemoval, requestFulfilment, requestProgress, type FulfilmentState, type RemovalState } from "./pendingGrantRules";
export {
  createPolicy,
  publishPolicy,
  listPolicies,
  getPolicy,
  updatePolicy,
  listPolicyVersions,
  listPolicyHistory,
  addPolicyRule,
  listPolicyRules,
  addPolicyException,
  listPolicyExceptions,
  createGovernanceException,
  listGovernanceExceptions,
  revokeException,
  sendExpiredExceptionReminders,
  sendExpiredExceptionRemindersForAllTenants,
  type ExceptionExpiryReminderResult,
  type CreatePolicyInput,
  type GovernanceExceptionInput,
} from "./policies";
export { evaluatePolicies, listPolicyEvaluations, hasOpenPolicyViolation } from "./evaluate";
export { checkSoD, enforceSoD, type SoDCheckResult } from "./sod";
export { listSoDRules, toSoDConflict, SOD_CONFLICT_ACTION, type SoDRule, type SoDConflict } from "./sodRules";
export { getAccessGraph } from "./graph";
export { compareAccessToContract } from "./comparison";
export { classifyAction, classifyActionsForAgent } from "./actionGovernance";
// ACCESS-P0-11 — the deterministic runtime decision, for the Runtime Gateway.
export { decideRuntimeRequest, isMutatingAction, filterToolsForAgent, type ToolVisibility } from "./runtimeDecision";
export { evaluateRuntimeRequest, evaluateToolVisibility, type RuntimePrincipal, type RuntimeEmergencyState } from "./runtimeDecisionLoader";
export {
  listApplicationCatalog,
  getCatalogSummary,
  getApplicationDetail,
  registerApplication,
  updateApplication,
  listApplicationsForMatching,
  type ApplicationOrigin,
  type CatalogFilter,
  type CatalogRow,
} from "./catalog";
export {
  getOnboarding,
  startOnboarding,
  configureOnboarding,
  validateOnboarding,
  simulateOnboarding,
  decideOnboarding,
  promoteOnboarding,
  setApplicationLifecycle,
  answerOnboarding,
  onboardingTemplatesFor,
  type ApplicationOnboarding,
} from "./onboarding";
export { listOnboardingTemplates, getOnboardingTemplate, createOnboardingTemplate, updateOnboardingTemplate, retireOnboardingTemplate } from "./onboardingTemplates";
export { templateFits as onboardingTemplateFits, missingAnswers as missingOnboardingAnswers } from "./onboardingTemplateRules";
export {
  listAccountInventory,
  getAccountSummary,
  getInventoryAccount,
  linkAccount,
  identityRelatedObjectIds,
  requestAccountRematch,
  listReconciliationRuns,
  reconcileApplicationAccounts,
  reconcileApplicationAccountsAsSystem,
  listApplicationsReconciledFrom,
  ACCOUNT_VIEWS,
  RECONCILE_CAP,
  type AccountView,
  type AccountFilter,
  type AccountSummary,
  type InventoryAccount,
  type ReconciliationRun,
} from "./accounts";
export { DORMANT_WINDOWS, DEFAULT_DORMANT_DAYS, parseDormantDays } from "./accountRules";
export { getPrivilegedCredentialReport, type PrivilegedCredentialReport } from "./privilegedCredentials";
export {
  listVaultCredentials,
  getVaultCredential,
  listCheckouts,
  createVaultCredential,
  rotateVaultCredential,
  retireVaultCredential,
  requestCheckout,
  decideCheckout,
  revealCheckout,
  checkInCheckout,
  cancelCheckout,
  type VaultCredential,
  type VaultCheckout,
} from "./vault";
export { listPrivilegedAccounts } from "./privilegedCredentials";
export { POSTURE_VIEWS, parsePostureView, type CredentialPosture, type PostureView } from "./privilegedCredentialRules";
export {
  listRequestPolicies,
  saveRequestPolicy,
  listRequestCatalog,
  getRequestCatalogItem,
  submitAccessRequest,
  cancelAccessRequest,
  listRequests,
  countPendingAccessRequests,
  withinContract,
  type CatalogItem,
  type CatalogEntitlement,
  type PolicyRow,
  type RequestRow,
  type RequestInput,
} from "./requestCatalog";
export { RISK_LEVELS, ALLOW_FOR_OTHERS, APPROVAL_ROUTES, APPROVAL_MODES, ON_TIMEOUT, type RequestPolicy, type RiskLevel } from "./requestRules";
export {
  decideApprovalStep,
  sweepApprovalTimeouts,
  repairApprovalChains,
  getRequestWithApprovals,
  listRequestIdsAwaiting,
  pendingApproversFor,
  type PendingApprover,
  type ApprovalStep,
  type ApprovalView,
  type ApproverActor,
} from "./approvals";
export type { ApproverKind, StepStatus } from "./approvalRules";
export {
  listPackagesForReview,
  listPackages,
  getPackage,
  createPackage,
  updatePackage,
  addPackageResource,
  removePackageResource,
  listIncludedPackages,
  addPackageInclude,
  removePackageInclude,
  simulatePackageChange,
  requestPackage,
  assignPackageDirect,
  setPackageBirthright,
  assignBirthrightPackages,
  assignPackageByRule,
  listAssignments,
  getAssignment,
  setAssignmentItemStatus,
  revokeAssignment,
  reviewBirthrightAfterMove,
  keepAssignment,
  sweepPackageExpiry,
  listLiveApplications,
  type AccessPackage,
  type IncludedPackage,
  type PackageDetail,
  type PackageListItem,
  type PackageResource,
  type PackageAssignment,
  type AssignmentItem,
  type MoverReview,
} from "./packages";
export { checkEligibility as checkPackageEligibility, PACKAGE_IDENTITY_TYPES, CERTIFICATION_FREQUENCIES, PACKAGE_KINDS, type PackageKind, type RoleSimulation } from "./packageRules";
// 2026-10-10 — CSV imports from the object pages (preview, then additive apply).
export { previewAccessImport, applyAccessImport } from "./fileImport";
export { ACCESS_IMPORT_KINDS, type AccessImportKind } from "./fileImportRules";
export {
  listAccessReconciliationRuns,
  reconcileApplicationAccess,
  reconcileApplicationAccessAsSystem,
  type AccessReconciliationRun,
  type AccessSamples,
} from "./connectorAccess";
export type { AccessCounts } from "./connectorAccessRules";
// ACCESS-P0-33: entitlement types per application, and the entitlement's governance fields.
export { openApprovalLink } from "./approvalLinks";
export { listDelegations, createDelegation, revokeDelegation, requestsActingFor, type Delegation } from "./delegations";
// ACCESS-P0-23 part 4: delegation to AI agents, enforced at the Runtime Gateway.
export { listAgentDelegations, requestAgentDelegation, decideAgentDelegation, revokeAgentDelegation, type AgentDelegation } from "./agentDelegations";
export { parseOnBehalfOf } from "./agentDelegationRules";
export { listGovernanceChanges, decideGovernanceChange, type GovernanceChange } from "./governanceChanges";
export { listIdentityGrantsForReview, listPackageAssignmentsForReview, requestCertifiedRemoval, type ReviewableGrant, type ReviewableMembership, type GrantReviewFilter } from "./certificationSupport";
export { listRequestDrafts, saveRequestDraft, deleteRequestDraft, type RequestDraft } from "./requestDrafts";
export { LINK_MESSAGE, type LinkState } from "./approvalLinkRules";
export { submitRequestBasket, modelAfter, listBasketRequests, type BasketResult, type BasketRequest } from "./requestBaskets";
export { BASKET_LIMITS } from "./requestBasketRules";
export {
  listEntitlementTypes,
  createEntitlementType,
  updateEntitlementType,
  deleteEntitlementType,
  setEntitlementGovernance,
  updateEntitlement,
  deleteEntitlement,
  registerConnectorTypes,
} from "./entitlementTypes";
export { REQUEST_MODES } from "./entitlementTypeRules";
// ACCESS-P0-33 part 2: entitlement classification rules on the shared rule runtime (D12).
export {
  listClassificationRules,
  getClassificationRule,
  createClassificationRule,
  updateClassificationRule,
  simulateClassificationRule,
  requestClassificationRulePublish,
  approveClassificationRulePublish,
  retireClassificationRule,
  listClassificationRuns,
  type ClassificationRule,
  type ClassificationSimulation,
} from "./classificationRulesService";
export { SETTABLE as CLASSIFICATION_SETTABLE, CLASSIFICATION_TRIGGERS } from "./classificationRules";

export { resolvePolicy as resolveRequestPolicy } from "./requestRules";
export { entitlementRequestability, approvalChoiceOf, parseApprovalChoice } from "./requestRules";

// ACCESS-P0-22 part 1: separation of duties over access combinations.
export { addAccessConflictRule, listAccessConflictRules, listHeldAccessConflicts, checkAccessCombination, ACCESS_CONFLICT_ACTION, type HeldAccessConflict } from "./accessSod";
export type { AccessConflictRule } from "./accessSodRules";
export { requestSodException, decideSodException, revokeSodException, listSodExceptions, type SodException } from "./accessSodExceptions";
export { violationState, MAX_EXCEPTION_DAYS, type ViolationState } from "./accessSodExceptionRules";

// Approval workflows (owner request 2026-10-18): reusable approval patterns used by request policies.
export { listApprovalWorkflows, getApprovalWorkflow, createApprovalWorkflow, updateApprovalWorkflow, type ApprovalWorkflow, type ApprovalWorkflowListItem } from "./approvalWorkflows";
export { WORKFLOW_APPROVER_KINDS, APPROVER_LABEL, MAX_LEVELS, MAX_APPROVERS_PER_LEVEL, type WorkflowLevel, type WorkflowApprover } from "./approvalWorkflowRules";
