import type { ConnectorDefinition } from "../types";

/**
 * ACCESS-P0-44 — CyberArk Privilege Cloud: the privileged accounts its vault
 * holds, and whether and when the vault rotated and verified each one.
 * Read only. It lists accounts (GET /PasswordVault/API/Accounts), which
 * returns their properties and never their passwords; WonderID never asks
 * for a secret and never retrieves one.
 */
export const cyberark: ConnectorDefinition = {
  schemaVersion: 1,
  key: "cyberark-privilege-cloud",
  version: "1.0.0",
  name: "CyberArk Privilege Cloud",
  vendor: "CyberArk",
  category: "secrets",
  description:
    "The privileged accounts CyberArk vaults: which system and login each protects, its safe and platform, whether CyberArk rotates it, and when it last rotated and verified it. Never reads a password.",
  documentationUrl: "https://docs.cyberark.com/privilege-cloud-shared-services/latest/en/content/webservices/getaccounts.htm",
  driver: "http",
  settings: [
    { key: "baseUrl", label: "Privilege Cloud address", type: "url", required: true, help: "For example https://example.privilegecloud.cyberark.cloud" },
    { key: "tokenUrl", label: "Identity token address", type: "url", required: true, help: "For example https://abc1234.id.cyberark.cloud/oauth2/platformtoken" },
  ],
  auth: {
    type: "oauth2_client_credentials",
    tokenUrl: "{settings.tokenUrl}",
    clientId: "{secret.clientId}",
    clientSecret: "{secret.clientSecret}",
    fields: [
      {
        key: "clientId",
        label: "Service user",
        help: "A CyberArk Identity service user (OAuth2 confidential client) that is a member of the safes to review with List accounts only, never Retrieve or Use",
      },
      { key: "clientSecret", label: "Service user password" },
    ],
  },
  test: { request: { path: "/PasswordVault/API/Accounts", query: { limit: "1" } } },
  rateLimitPerSecond: 10,
  resources: {
    credential: {
      request: { path: "/PasswordVault/API/Accounts" },
      records: "value",
      total: "count",
      pagination: { type: "offset", param: "offset", sizeParam: "limit", size: 1000 },
      fields: {
        externalId: "id",
        username: "userName",
        address: "address",
        platform: "platformId",
        safe: "safeName",
        managed: "secretManagement.automaticManagementEnabled",
        rotationStatus: { path: "secretManagement.status", transform: ["lower"] },
        lastRotatedAt: { path: "secretManagement.lastModifiedTime", transform: ["date"] },
        lastVerifiedAt: { path: "secretManagement.lastVerifiedTime", transform: ["date"] },
      },
    },
  },
};
