import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { post, store } = vi.hoisted(() => ({
  post: vi.fn(),
  store: {
    markHandedOver: vi.fn<(...a: unknown[]) => Promise<void>>(async () => {}),
    markHandoverStopped: vi.fn<(...a: unknown[]) => Promise<void>>(async () => {}),
    markForgetSent: vi.fn<(...a: unknown[]) => Promise<void>>(async () => {}),
    feedbackDueForHandover: vi.fn(async () => [] as unknown[]),
    feedbackDueForForget: vi.fn(async () => [] as { id: string }[]),
  },
}));
vi.mock("@/modules/operations/portalEmails", () => ({ postCustomerTicket: (body: unknown) => post(body) }));
vi.mock("./store", () => store);

import { handOverFeedback, retryFeedbackHandovers } from "./handover";
import type { FeedbackRow } from "./store";

const row: FeedbackRow = {
  id: "9b2f6c1e-0000-4000-8000-000000000001",
  number: 3,
  kind: "complaint",
  message: "It broke",
  email: "ada@example.com",
  user_id: null,
  page: "/sign-in",
  created_at: new Date().toISOString(),
  ticket: null,
  handed_over_at: null,
  handover_stopped_at: null,
  forgotten_at: null,
};

beforeEach(() => {
  vi.stubEnv("PORTAL_EMAIL_KEY", "test-key");
  vi.stubEnv("CUSTOMER_TICKETS_ON", "true");
  vi.stubEnv("BASE_APP_HOST", "id.wonderapps.biz");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("handOverFeedback", () => {
  it("a test site (no key or switch) sends nothing", async () => {
    vi.stubEnv("CUSTOMER_TICKETS_ON", "");
    expect(await handOverFeedback(row)).toBe("off");
    expect(post).not.toHaveBeenCalled();
  });

  it("stores the ticket number when the portal takes it, and sends no name or address", async () => {
    post.mockResolvedValueOnce({ status: 200, json: { ok: true, ticket: "ID-9", created: true } });
    expect(await handOverFeedback(row)).toBe("done");
    expect(store.markHandedOver).toHaveBeenCalledWith(row.id, "ID-9");
    const body = post.mock.calls[0][0];
    expect(Object.keys(body).sort()).toEqual(["at", "kind", "link", "ref", "text"]);
    expect(JSON.stringify(body)).not.toContain("ada@example.com");
  });

  it("portal down: the message waits, and the next try sends the same ref", async () => {
    post.mockResolvedValueOnce({ status: 0, json: null });
    expect(await handOverFeedback(row)).toBe("later");
    expect(store.markHandedOver).not.toHaveBeenCalled();
    expect(store.markHandoverStopped).not.toHaveBeenCalled();

    store.feedbackDueForHandover.mockResolvedValueOnce([row]);
    post.mockResolvedValueOnce({ status: 200, json: { ok: true, ticket: "ID-9", created: true } });
    expect(await retryFeedbackHandovers()).toMatchObject({ handedOver: 1, stopped: 0, waiting: 0 });
    expect(post.mock.calls[0][0].ref).toBe(post.mock.calls[1][0].ref);
  });

  it("a refused (400) message is not sent again", async () => {
    post.mockResolvedValueOnce({ status: 400, json: null });
    expect(await handOverFeedback(row)).toBe("stopped");
    expect(store.markHandoverStopped).toHaveBeenCalledWith(row.id);
  });

  it("stops after seven days without success", async () => {
    post.mockResolvedValueOnce({ status: 503, json: null });
    const old = { ...row, created_at: new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString() };
    expect(await handOverFeedback(old)).toBe("stopped");
  });

  it("never throws when the store fails", async () => {
    post.mockResolvedValueOnce({ status: 200, json: { ok: true, ticket: "ID-9" } });
    store.markHandedOver.mockRejectedValueOnce(new Error("db down"));
    expect(await handOverFeedback(row)).toBe("later");
  });
});

describe("retryFeedbackHandovers", () => {
  it("tells the portal to forget a deleted account's handed-over message", async () => {
    store.feedbackDueForForget.mockResolvedValueOnce([{ id: row.id }]);
    post.mockResolvedValueOnce({ status: 200, json: { ok: true, found: true } });
    expect(await retryFeedbackHandovers()).toMatchObject({ forgotten: 1 });
    expect(post).toHaveBeenCalledWith({ forget: row.id });
    expect(store.markForgetSent).toHaveBeenCalledWith(row.id);
  });

  it("is off without the switch", async () => {
    vi.stubEnv("PORTAL_EMAIL_KEY", "");
    expect(await retryFeedbackHandovers()).toMatchObject({ off: true });
    expect(store.feedbackDueForHandover).not.toHaveBeenCalled();
  });
});
