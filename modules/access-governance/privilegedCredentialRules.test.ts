import { describe, expect, it } from "vitest";
import { assessPrivilegedCredentials, parsePostureView, postureOf, summarize, toVaultedCredential, type PrivilegedAccount, type VaultedCredential } from "./privilegedCredentialRules";

const NOW = new Date("2026-12-24T00:00:00Z");

const account = (id: string, name: string, app = "Finance DB", type: PrivilegedAccount["accountType"] = "privileged"): PrivilegedAccount => ({
  id,
  ref: 1,
  accountName: name,
  externalAccountRef: `ext-${name}`,
  accountType: type,
  applicationId: "app",
  applicationRef: 1,
  applicationNames: [app],
  identityId: null,
});

const cred = (over: Partial<VaultedCredential>): VaultedCredential => ({
  id: over.externalId ?? "c",
  integrationId: "i",
  externalId: "c",
  username: "root",
  application: "Finance DB",
  address: null,
  platform: null,
  safe: "Prod",
  managed: true,
  rotationStatus: "success",
  lastRotatedAt: "2026-12-01",
  lastVerifiedAt: null,
  lastUsedAt: null,
  ...over,
});

describe("ACCESS-P0-44 credential posture", () => {
  it("is worst first: not vaulted, failed, overdue, rotated by hand, healthy", () => {
    expect(postureOf(null, NOW, 90)).toBe("unvaulted");
    expect(postureOf(cred({ rotationStatus: "failure" }), NOW, 90)).toBe("rotation_failed");
    expect(postureOf(cred({ lastRotatedAt: "2026-08-01" }), NOW, 90)).toBe("rotation_overdue");
    expect(postureOf(cred({ lastRotatedAt: null }), NOW, 90)).toBe("rotation_overdue");
    expect(postureOf(cred({ rotationStatus: "due" }), NOW, 90)).toBe("rotation_overdue");
    expect(postureOf(cred({ managed: false }), NOW, 90)).toBe("manual_rotation");
    expect(postureOf(cred({ managed: null }), NOW, 90)).toBe("manual_rotation");
    expect(postureOf(cred({}), NOW, 90)).toBe("healthy");
  });
});

describe("ACCESS-P0-44 matching credentials to accounts", () => {
  it("matches by login and application or address, ignoring case", () => {
    const { postures, unmatched } = assessPrivilegedCredentials(
      [account("a1", "root"), account("a2", "sa", "db01.corp")],
      [cred({ externalId: "x1", username: "ROOT", application: "finance db" }), cred({ externalId: "x2", username: "sa", application: null, address: "DB01.corp" })],
      NOW,
      90,
    );
    expect(unmatched).toEqual([]);
    expect(postures.map((p) => [p.account.id, p.posture])).toEqual([
      ["a1", "healthy"],
      ["a2", "healthy"],
    ]);
  });

  it("never guesses: no match, or more than one, is listed as not in the inventory", () => {
    const { postures, unmatched } = assessPrivilegedCredentials(
      [account("a1", "admin", "App A"), account("a2", "admin", "App A")],
      [cred({ externalId: "x1", username: "admin", application: "App A" }), cred({ externalId: "x2", username: "other", application: "App A" })],
      NOW,
      90,
    );
    expect(unmatched.map((c) => c.externalId)).toEqual(["x1", "x2"]);
    expect(postures.every((p) => p.posture === "unvaulted")).toBe(true);
  });

  it("takes WonderID's own vault entries by account id", () => {
    const { postures } = assessPrivilegedCredentials([account("a1", "root")], [cred({ username: "anything", application: null, accountId: "a1", managed: false })], NOW, 90);
    expect(postures[0].posture).toBe("manual_rotation");
  });

  it("lets the best-kept copy speak when an account is vaulted twice", () => {
    const { postures } = assessPrivilegedCredentials([account("a1", "root")], [cred({ externalId: "x1", rotationStatus: "failure" }), cred({ externalId: "x2" })], NOW, 90);
    expect(postures[0].posture).toBe("healthy");
    expect(postures[0].credential?.externalId).toBe("x2");
  });

  it("counts each posture", () => {
    const { postures, unmatched } = assessPrivilegedCredentials([account("a1", "root"), account("a2", "svc", "Finance DB", "service")], [cred({})], NOW, 90);
    expect(summarize(postures, unmatched.length)).toMatchObject({ total: 2, healthy: 1, unvaulted: 1, unmatched: 0 });
  });
});

describe("ACCESS-P0-44 reading stored credentials", () => {
  it("reads imported fields defensively and drops a record with no login", () => {
    expect(toVaultedCredential({ id: "o", integrationId: "i", externalId: "e", normalized: { username: " root ", managed: "yes", rotationStatus: "FAILURE" } })).toMatchObject({
      username: "root",
      managed: null,
      rotationStatus: "failure",
    });
    expect(toVaultedCredential({ id: "o", integrationId: "i", externalId: "e", normalized: {} })).toBeNull();
  });
  it("falls back to all for an unknown view", () => {
    expect(parsePostureView("nope")).toBe("all");
    expect(parsePostureView("unvaulted")).toBe("unvaulted");
  });
});
