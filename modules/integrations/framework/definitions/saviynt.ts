import type { ConnectorDefinition } from "../types";

// Saviynt EIC v5: every list call is a POST with max/offset in the JSON body.
const page = { type: "offset", param: "offset", sizeParam: "max", size: 100, in: "body" } as const;
const post = (path: string) => ({ method: "POST" as const, path, body: {} });

// How the reads below name an entitlement and an account, so a change finds the same record.
const ENTITLEMENT_ID = ["entitlement_valuekey", "entitlementID", "entitlement_value", "id"];
const ACCOUNT_ID = ["name", "accountID", "id"];
// Saviynt answers 200 with errorCode "1" when it did not make a change.
const success = { path: "errorCode", equals: ["0", 0], message: ["message", "msg"] };
/** The security system of the endpoint an earlier lookup found (Saviynt's changes name both). */
const endpointLookup = (endpoint: string) => ({
  as: "endpoint",
  request: { method: "POST" as const, path: "/ECM/api/v5/getEndpoints", body: { endpointname: endpoint, max: 500, offset: 0 } },
  records: ["Endpoints", "endpoints", ""],
  match: [{ path: ["endpointname", "displayName"], equals: endpoint }],
  fields: { securitysystem: ["securitysystem", "securitySystem", "securitysystemname"] },
});

/**
 * Saviynt Enterprise Identity Cloud (API v5). Paths, methods and paging are
 * from Saviynt's API reference v24.2. Its response envelopes are not in that
 * reference, so each resource tries the documented list key first and then
 * a top-level list (`records`).
 *
 * Changes (1.1.0): Saviynt names an entitlement by security system,
 * endpoint, type and value, which WonderID does not keep, so each change
 * first reads them back (`lookup`) and is not sent unless exactly one
 * record matches. The change is Saviynt's own; whether Saviynt then
 * provisions it to the application depends on that endpoint's connector
 * there. The next sync verifies what Saviynt holds.
 */
export const saviynt: ConnectorDefinition = {
  schemaVersion: 1,
  key: "saviynt",
  version: "1.1.0",
  name: "Saviynt",
  vendor: "Saviynt",
  category: "identity_provider",
  description:
    "Identities, accounts, endpoints (applications), entitlements, entitlement assignments and security systems from Saviynt Enterprise Identity Cloud, through its v5 REST API. Can remove an entitlement from an account and suspend an account, once an administrator turns changes on.",
  documentationUrl: "https://docs.saviyntcloud.com/",
  driver: "http",
  settings: [{ key: "baseUrl", label: "Saviynt address", type: "url", required: true, help: "For example https://tenant.saviyntcloud.com" }],
  auth: {
    type: "bearer",
    token: "{secret.token}",
    fields: [{ key: "token", label: "API token", help: "From POST /ECM/api/login or /ECM/oauth/access_token, for an API user that can read; to make changes, one also allowed removeAccountToEntitlement and updateAccount" }],
  },
  test: { request: { method: "POST", path: "/ECM/api/v5/getSecuritySystems", body: { max: 1, offset: 0 } } },
  application: "Saviynt",
  rateLimitPerSecond: 5,
  resources: {
    identity: {
      request: post("/ECM/api/v5/getUser"),
      records: ["userlist", "userdetails", ""],
      pagination: page,
      fields: {
        externalId: { path: ["username", "id"] },
        username: "username",
        displayName: { path: ["displayname", "displayName"] },
        firstName: "firstname",
        lastName: "lastname",
        email: { path: "email", transform: ["lower"] },
        identityType: { value: "service_account" },
      },
    },
    account: {
      request: post("/ECM/api/v5/getAccounts"),
      records: ["Accountdetails", "accountdetails", ""],
      pagination: page,
      fields: {
        externalId: { path: ["name", "accountID", "id"] },
        username: "name",
        application: { path: ["endpoint", "endpointname"] },
        owner: "accountowner",
        entitlements: "entitlements",
      },
    },
    application: {
      request: post("/ECM/api/v5/getEndpoints"),
      records: ["Endpoints", "endpoints", ""],
      pagination: page,
      fields: {
        externalId: { path: ["endpointkey", "endpointname", "id"] },
        name: { path: ["endpointname", "displayName"] },
        category: "connectionType",
      },
    },
    entitlement: {
      request: post("/ECM/api/v5/getEntitlements"),
      records: ["Entitlementdetails", "entitlementdetails", ""],
      pagination: page,
      fields: {
        externalId: { path: ["entitlement_valuekey", "entitlementID", "entitlement_value", "id"] },
        name: { path: ["entitlement_value", "displayname"] },
        application: { path: ["endpoint", "endpointname"] },
        dataClassification: "dataclassification",
        privilegeLevel: { path: "privilegelevel", default: "standard" },
      },
    },
    access_grant: {
      request: post("/ECM/api/v5/getEntDetailsforUsers"),
      records: ["Entitlementdetails", "result", ""],
      pagination: page,
      fields: {
        externalId: { template: "{record.accountname}{record.username}:{record.entitlement_value}{record.entitlementname}" },
        accountExternalId: { path: ["accountname", "username"] },
        entitlementExternalId: { path: ["entitlement_value", "entitlementname"] },
        grantType: { path: "assignmenttype", default: "direct" },
      },
    },
    policy: {
      request: post("/ECM/api/v5/getSecuritySystems"),
      records: ["securitySystemDetails", "securitysystemdetails", ""],
      pagination: page,
      fields: {
        externalId: { path: ["systemname", "id"] },
        name: { path: ["systemname", "name"] },
        type: { value: "security_system" },
        description: "description",
      },
    },
  },
  write: {
    // Not repeatable: a second removal answers errorCode 1 ("has NO Entitlement"), so an unclear outcome is read first.
    revoke_access: {
      lookup: [
        {
          as: "entitlement",
          request: { method: "POST", path: "/ECM/api/v5/getEntitlements", body: { accountname: "{target.account}", max: 500, offset: 0 } },
          records: ["Entitlementdetails", "entitlementdetails", ""],
          match: [{ path: ENTITLEMENT_ID, equals: "{target.entitlement}" }],
          fields: { endpoint: "endpoint", type: ["entitlementType", "entitlementtype", "entitlementTypeName"], value: "entitlement_value" },
        },
        endpointLookup("{lookup.entitlement.endpoint}"),
      ],
      request: {
        method: "POST",
        path: "/ECM/api/v5/removeAccountToEntitlement",
        form: true,
        body: {
          securitysystem: "{lookup.endpoint.securitysystem}",
          endpoint: "{lookup.entitlement.endpoint}",
          accountname: "{target.account}",
          entitlementtype: "{lookup.entitlement.type}",
          entitlementvalue: "{lookup.entitlement.value}",
        },
      },
      success,
    },
    // Repeatable: it sets the account's status.
    disable_account: {
      repeatable: true,
      lookup: [
        {
          as: "account",
          request: { method: "POST", path: "/ECM/api/v5/getAccounts", body: { advsearchcriteria: { name: "{target.account}" }, max: 500, offset: 0 } },
          records: ["Accountdetails", "accountdetails", ""],
          match: [{ path: ACCOUNT_ID, equals: "{target.account}" }],
          fields: { endpoint: ["endpoint", "endpointname"] },
        },
        endpointLookup("{lookup.account.endpoint}"),
      ],
      request: {
        method: "POST",
        path: "/ECM/api/v5/updateAccount",
        body: { securitysystem: "{lookup.endpoint.securitysystem}", endpoint: "{lookup.account.endpoint}", name: "{target.account}", status: "Manually Suspended" },
      },
      success,
    },
  },
};
