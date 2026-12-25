import "server-only";

/**
 * The published contract for the Platform Agent's module
 * (docs/plan/09-PLATFORM-AGENT-BACKLOG.md). Other modules must import from
 * this file only — never query platform_tenants/subscriptions/
 * feature_flags/platform_audit_logs directly. `isFeatureEnabled()` is the
 * one function every other module is expected to call.
 */

export {
  createTenant,
  createTenantEnvironment,
  testTenantIds,
  removeTenantEnvironment,
  organizationOwners,
  setTenantNotes,
  removeOrganization,
  renameTenantSlug,
  setTenantEnvironment,
  ADDABLE_ENVIRONMENTS,
  listTenants,
  getTenant,
  suspendTenant,
  activateTenant,
  decommissionTenant,
  type CreateTenantInput,
} from "./tenants";
export { createSubscription, changePlan, getSubscription, updateSubscriptionStatus, PLAN_DEFAULTS } from "./subscriptions";
export { isFeatureEnabled, getFeatureFlags, requireFeature, resolveFlags, listFlagCatalog, listTenantFlagOverrides, setFeatureFlag } from "./featureFlags";
export { grantPlatformAdmin, revokePlatformAdmin, listPlatformAdmins } from "./admins";
export { getBranding, updateBranding, type UpdateBrandingInput } from "./branding";
export { getBrand } from "./brandSettings";
export { saveBrandAsset, removeBrandAsset } from "./brandAssets";
export { getPlatformHealth } from "./health";
export { getWonderappsDashboardAccess, setWonderappsDashboardAccess } from "./wonderappsAccess";
export { checkUsageLimit, getUsageSummary, classifyUsage, type UsageResource, type UsageCheck } from "./usage";
export { updateFeatureFlagDefault } from "./featureFlags";
export { listConfigVersions, rollbackConfigVersion, type ConfigType, type ConfigVersion } from "./configRollback";
export { writePlatformAudit } from "./auditLog";
export { getCareersConnection, saveCareersConnection, removeCareersConnection, resolveCareersCredentials, CAREERS_KEY_PATTERN, type CareersConnection } from "./careersConnection";
export { createAnnouncement, endAnnouncement, listAnnouncements, getActiveAnnouncements, type CreateAnnouncementInput, type PlatformAnnouncement, type AnnouncementScope, type AnnouncementType } from "./announcements";
export { getAiProviderConfig, setAiProviderConfig, resolveAiProviderKey, type SetAiProviderConfigInput } from "./aiProviderConfig";
export { getOrganizationProfile, saveOrganizationProfile, renameOrganization } from "./organizationProfile";
export { USER_BASE_SIZES, INDUSTRIES, type OrganizationProfile } from "./organizationProfileRules";
export { getEnvironmentStats, type EnvironmentStats } from "./environmentStats";
export { setOrganizationPlan, inheritOrganizationPlan, organizationTenantIds } from "./organizationPlan";
