// @vitest-environment node
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

vi.mock("server-only", () => ({}));

import { EMAIL_CATALOGUE, PORTAL_EMAILS_URL, portalRecipients, publishEmailCatalogue } from "./portalEmails";

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
const ownAdmins = vi.fn(async () => ["admin@example.com"]);

describe("WonderApps portal email recipients", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("PORTAL_EMAIL_KEY", "k".repeat(43));
    fetchMock.mockReset();
    ownAdmins.mockClear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("sends to exactly the addresses the portal answers, asking once with the bearer key", async () => {
    fetchMock.mockResolvedValue(json({ ok: true, to: ["owner@example.com", " ops@example.com "] }));
    expect(await portalRecipients("crash-alert", ownAdmins)).toEqual(["owner@example.com", "ops@example.com"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(PORTAL_EMAILS_URL);
    expect(init.headers.Authorization).toBe(`Bearer ${"k".repeat(43)}`);
    expect(JSON.parse(init.body)).toEqual({ send: "crash-alert" });
    expect(ownAdmins).not.toHaveBeenCalled();
  });

  it("an empty answer means switched off: nobody is emailed", async () => {
    fetchMock.mockResolvedValue(json({ ok: true, to: [] }));
    expect(await portalRecipients("job-failure", ownAdmins)).toEqual([]);
    expect(ownAdmins).not.toHaveBeenCalled();
  });

  it("falls back to WonderID's own recipients on an error, a timeout, a bad answer or no key", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "x" }, 500));
    expect(await portalRecipients("crash-alert", ownAdmins)).toEqual(["admin@example.com"]);
    fetchMock.mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"));
    expect(await portalRecipients("crash-alert", ownAdmins)).toEqual(["admin@example.com"]);
    fetchMock.mockResolvedValueOnce(json({ ok: true, to: ["not an address"] }));
    expect(await portalRecipients("crash-alert", ownAdmins)).toEqual(["admin@example.com"]);
    fetchMock.mockResolvedValueOnce(json({ ok: false }));
    expect(await portalRecipients("crash-alert", ownAdmins)).toEqual(["admin@example.com"]);
    vi.stubEnv("PORTAL_EMAIL_KEY", "");
    fetchMock.mockClear();
    expect(await portalRecipients("crash-alert", ownAdmins)).toEqual(["admin@example.com"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("gives up after 4 seconds", async () => {
    fetchMock.mockResolvedValue(json({ ok: true, to: [] }));
    await portalRecipients("crash-alert", ownAdmins);
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("publishes the catalogue with the alerts' present recipients; fixed rows carry no recipients", async () => {
    fetchMock.mockResolvedValue(json({ ok: true }));
    expect(await publishEmailCatalogue(ownAdmins)).toBe("published");
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.emails).toHaveLength(EMAIL_CATALOGUE.length);
    const crash = body.emails.find((e: { id: string }) => e.id === "crash-alert");
    expect(crash).toMatchObject({ category: "alerts", to: ["admin@example.com"] });
    const account = body.emails.find((e: { id: string }) => e.id === "account-emails");
    expect(account.fixed).toBe("Goes to the address of the account");
    expect(account.to).toBeUndefined();
    expect(body.emails.find((e: { id: string }) => e.id === "test-email")).toMatchObject({ category: "copies", fixed: expect.any(String) });
  });

  it("does not publish without a key, and reports a refused publish as failed", async () => {
    vi.stubEnv("PORTAL_EMAIL_KEY", "");
    expect(await publishEmailCatalogue(ownAdmins)).toBe("not_configured");
    vi.stubEnv("PORTAL_EMAIL_KEY", "k".repeat(43));
    fetchMock.mockResolvedValue(json({}, 401));
    expect(await publishEmailCatalogue(ownAdmins)).toBe("failed");
  });
});
