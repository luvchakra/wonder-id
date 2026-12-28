import "server-only";

/**
 * The published contract for the Identity Agent's module
 * (docs/plan/02-IDENTITY-AGENT-BACKLOG.md). Other modules (Access, Runtime,
 * Risk, Compliance, Experience) must import from this file only — never
 * query agents/agent_contracts/agent_owners/etc. directly, and never import
 * from a sibling file under modules/agent-identity/* directly, so this
 * module's internal schema can evolve without breaking consumers.
 */

export { createAgent, getAgent, getAgentLabels, listAgents, setAgentGatewayOnly, updateAgentRiskScore, type CreateAgentInput } from "./agents";
export {
  getAgentContract,
  listContractVersions,
  createContractVersion,
  type ContractInput,
} from "./contracts";
export {
  transitionAgentLifecycle,
  listLifecycleEvents,
  isStructurallyAllowedTransition,
  type LifecycleActor,
} from "./lifecycle";
export { assignOwner, removeOwner, listOwners, listOwnersForTenant, businessOwnersForJob, getOwnershipIssues, reviewOwnership, type OwnerWithContext } from "./owners";
export { linkAgentIdentity, listAgentIdentities, listIdentitiesForTenant, type IdentityWithContext, type IdentityConfidence } from "./identities";
export { addRelationship, listRelationships, removeRelationship } from "./relationships";
export {
  listDuplicateCandidates,
  mergeDuplicateCandidate,
  confirmDistinctAndRegister,
  computeDuplicateScore,
  recordDiscoveryDecision,
  DUPLICATE_MATCH_THRESHOLD,
} from "./duplicates";
export { buildDiscoveryInbox, getDiscoveryCandidate } from "./discovery";
export { buildNhiInventory } from "./nhi";
export { getAgentRuntimeProfile, getAgentDisplayName, resolveAgentReference, type AgentRuntimeProfile, type AgentReferenceResolution } from "./runtimeProfile";
export {
  listIdentities,
  countIdentitiesByType,
  getIdentityHealth,
  getIdentity,
  getIdentityForUser,
  getIdentityNames,
  listSourceDisagreements,
  listOwnedIdentities,
  listDirectReports,
  listAccountableHumans,
  listPeopleWithoutAccess,
  createIdentity,
  updateIdentity,
  listIdentityRelationships,
  addIdentityRelationship,
  endIdentityRelationship,
  listAttributeDefinitions,
  createAttributeDefinition,
  setAttributeDefinitionActive,
  type IdentityListFilter,
  type IdentityListRow,
  type RelationshipView,
  type SourceDisagreementRow,
  getIdentityReviewInfo,
  getHumanIdentityIdsForUsers,
} from "./directory";
export {
  listIdentitiesForCorrelation,
  applySourcedIdentities,
  previewSourcedIdentities,
  revertSourceRecord,
  type CorrelationCandidate,
  type SourcedOp,
  type SourcedPreview,
  type SourcedResult,
} from "./sourcedIdentities";
export {
  transitionHumanLifecycle,
  listHumanLifecycleEvents,
  listLifecycleTasks,
  countOpenLifecycleTasks,
  getOwnershipFootprint,
  completeLifecycleTask,
  transferOwnership,
  disableAllAccess,
  sweepEndDates,
  type LifecycleTaskView,
} from "./humanLifecycleService";
export { allowedTransitions, HUMAN_TRANSITIONS } from "./humanLifecycle";
// IDENTITY-P0-20: non-human identities behind imported accounts, and agents' declared identifiers.
export { ensureAccountIdentities, listAgentIdentifiers, accountSourceSystem, type AccountIdentityInput, type NonHumanType } from "./accountIdentities";
// IDENTITY-P0-21: attribute rules on the shared rule runtime (D12).
export {
  listIdentityRules,
  getIdentityRule,
  createIdentityRule,
  updateIdentityRule,
  simulateIdentityRule,
  listRuleGrantTargets,
  requestIdentityRulePublish,
  approveIdentityRulePublish,
  retireIdentityRule,
  type IdentityRule,
  type RuleSimulation,
} from "./identityRulesService";
export { ATTRIBUTE_RULE_TRIGGERS, SETTABLE_FIELDS, READABLE_FIELDS } from "./attributeRules";

// IDENTITY-P0-23: merging two records of the same person, and undoing it.
export { MERGE_FIELDS, duplicateReason, mergeDifferences, type MergeField } from "./identityMerge";
export { findDuplicatesOf, getMergePreview, mergeIdentities, listActiveMergesFor, undoIdentityMerge, type DuplicateCandidate, type MergePreview, type IdentityMerge } from "./identityMergeService";

// PLATFORM-P0-13: identity attributes in a configuration bundle.
export { attributePlanSize, type AttributeImportPlan } from "./attributeBundle";
export { listBundleAttributes, planBundleAttributes, applyAttributePlan } from "./attributeBundleService";
