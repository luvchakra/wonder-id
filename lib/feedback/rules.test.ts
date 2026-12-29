import { describe, expect, it } from "vitest";
import { customerTicketsOn, handoverExpired, handoverOutcome, normalizeFeedbackPage, parseFeedback, ticketBody, HANDOVER_GIVE_UP_MS } from "./rules";

describe("parseFeedback", () => {
  it("accepts a complaint from a signed-out person with an address", () => {
    const r = parseFeedback({ kind: "complaint", message: "  It broke  ", email: " Ada@Example.com ", page: "/sign-in" }, null);
    expect(r).toEqual({ ok: true, value: { kind: "complaint", message: "It broke", email: "ada@example.com", page: "/sign-in" } });
  });

  it("signed in, uses the account's own address, never a typed one", () => {
    const r = parseFeedback({ kind: "feedback", message: "Nice", email: "someone-else@example.com" }, { email: "me@example.com" });
    expect(r.ok && r.value.email).toBe("me@example.com");
  });

  it("refuses an unknown kind, an empty or too-long message, and a signed-out message without an address", () => {
    expect(parseFeedback({ kind: "praise", message: "x", email: "a@b.co" }, null).ok).toBe(false);
    expect(parseFeedback({ kind: "feedback", message: "   ", email: "a@b.co" }, null).ok).toBe(false);
    expect(parseFeedback({ kind: "feedback", message: "x".repeat(4001), email: "a@b.co" }, null).ok).toBe(false);
    expect(parseFeedback({ kind: "feedback", message: "x", email: "not-an-address" }, null).ok).toBe(false);
  });

  it("keeps only a WonderID path as the page", () => {
    expect(normalizeFeedbackPage("/help")).toBe("/help");
    expect(normalizeFeedbackPage("https://evil.example/x")).toBeNull();
    expect(normalizeFeedbackPage("//evil.example")).toBeNull();
    expect(normalizeFeedbackPage("/a?b=<script>")).toBeNull();
  });
});

describe("ticketBody (customer-tickets spec v1)", () => {
  const row = { id: "9b2f6c1e-0000-4000-8000-000000000001", kind: "complaint" as const, message: "It broke", created_at: "2026-12-29T09:15:00+05:30", number: 7 };

  it("holds only the spec's fields, with no name, address or account", () => {
    const body = ticketBody(row, "id.wonderapps.biz");
    expect(Object.keys(body).sort()).toEqual(["at", "kind", "link", "ref", "text"]);
    expect(body).toEqual({ ref: row.id, kind: "complaint", text: "It broke", at: "2026-12-29T03:45:00.000Z", link: "https://id.wonderapps.biz/platform-admin/feedback/7" });
    expect(JSON.stringify(body)).not.toMatch(/@/);
  });

  it("the same message always gets the same ref", () => {
    expect(ticketBody(row, null).ref).toBe(ticketBody(row, null).ref);
  });

  it("leaves out the link when the main address is unknown, and shortens a long text with …", () => {
    const body = ticketBody({ ...row, message: "y".repeat(4500) }, null);
    expect(body.link).toBeUndefined();
    expect(body.text).toHaveLength(4000);
    expect(body.text.endsWith("…")).toBe(true);
  });
});

describe("handoverOutcome", () => {
  it("follows the spec's answers", () => {
    expect(handoverOutcome(200, { ok: true, ticket: "ID-12", created: true })).toEqual({ kind: "done", ticket: "ID-12" });
    expect(handoverOutcome(200, { ok: true, ticket: "ID-12", created: false })).toEqual({ kind: "done", ticket: "ID-12" });
    expect(handoverOutcome(200, { ok: false })).toEqual({ kind: "retry" });
    expect(handoverOutcome(400, null)).toEqual({ kind: "stop" });
    expect(handoverOutcome(413, null)).toEqual({ kind: "stop" });
    for (const status of [0, 401, 404, 429, 500, 503]) expect(handoverOutcome(status, null)).toEqual({ kind: "retry" });
  });

  it("gives up after seven days", () => {
    const at = "2026-12-01T00:00:00Z";
    expect(handoverExpired(at, new Date(at).getTime() + HANDOVER_GIVE_UP_MS - 1)).toBe(false);
    expect(handoverExpired(at, new Date(at).getTime() + HANDOVER_GIVE_UP_MS + 1)).toBe(true);
  });
});

describe("customerTicketsOn", () => {
  it("needs both the key and the switch, so a test site sends nothing", () => {
    expect(customerTicketsOn({})).toBe(false);
    expect(customerTicketsOn({ PORTAL_EMAIL_KEY: "k" })).toBe(false);
    expect(customerTicketsOn({ CUSTOMER_TICKETS_ON: "true" })).toBe(false);
    expect(customerTicketsOn({ PORTAL_EMAIL_KEY: "k", CUSTOMER_TICKETS_ON: "true" })).toBe(true);
  });
});
