import "server-only";

/**
 * The published contract for the Operations Agent's module
 * (docs/plan/10-OPERATIONS-AGENT-BACKLOG.md). Other modules must import
 * from this file only — never query notifications/reports/
 * notification_preferences directly. `notify(event)` is the one function
 * every P0-listed trigger-producing module (Risk, Compliance, Identity,
 * Integration) is expected to call at the moment its own event occurs.
 */

export { listAuditLogs, exportAuditLogs, listObjectActivity, listObjectHistory } from "./audit";
export { toCsv } from "./csv";
export { emailDeliveryConfigured, sendPlatformEmail, sendTenantEmail, tenantEmailSender } from "./email";
export { reportCrash, reportJobFailures, platformAdminEmails, sendTestAlert } from "./crashAlerts";
export { publishEmailCatalogue } from "./portalEmails";
export { getPlatformSmtpSettings, savePlatformSmtpSettings, removePlatformSmtpSettings, sendPlatformSmtpTest, type PlatformSmtpView } from "./platformSmtp";
export { getSmtpSettings, saveSmtpSettings, removeSmtpSettings, sendSmtpTest, type SmtpSettingsView } from "./smtpSettings";
export { checkSmtpSettings, smtpTestRecipient, presetForHost, SMTP_DEFAULT_PORT, SMTP_PRESETS, type SmtpPreset, type SmtpSecurity, type SmtpSettingsInput } from "./smtpRules";
export { notify, wasRecentlyNotified, listNotifications, markNotificationRead, listNotificationPreferences, setNotificationPreference } from "./notifications";
export { search, maskRiskField } from "./search";
export {
  generateReport,
  generateAgentInventoryReport,
  generateOwnershipReport,
  generateAccessCertificationReport,
  generateRogueAgentReport,
  generateAccessViolationReport,
  generateRiskReport,
  generateAuditEvidenceReport,
  generatePolicyComplianceReport,
} from "./reports";
export { saveReportDefinition, listSavedReportDefinitions, type SaveReportDefinitionInput } from "./savedReports";
export { getJobStatusSummary } from "./jobs";
export { exportGovernanceEvidencePack } from "./evidencePackExport";
export { exportCampaignEvidencePackage } from "./campaignExport";
// OPERATIONS-P0-11 (D12): the shared rule runtime and its run log, used by every module's rule tables.
export { parseCondition, evaluate, references, validateCondition, RuleSyntaxError, REFERENCE_ROOTS, type Expr, type RuleContext } from "./rules/expression";
export {
  evaluateRules,
  simulateRules,
  validateRule,
  ruleReferences,
  sameRuleDefinition,
  EFFECT_CATALOGUE,
  type Rule,
  type RuleEffect,
  type RuleEvent,
  type RuleMode,
  type RuleScope,
  type RuleStatus,
  type RuleSubject,
  type EffectValue,
  type PlannedEffect,
  type RunLogEntry,
  type SimulationInput,
  type SimulationResult,
} from "./rules/runtime";
export { recordRuleRuns, listRuleRuns, type RuleRun, type RuleRunRecord, type RuleTable } from "./rules/runLog";
