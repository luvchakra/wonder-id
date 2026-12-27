import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => void fn() }));

let userRow: { created_at: string } | null;
let memberships: { invited_at: string | null; auth_method: string | null; account_type: string | null }[];
let upsertError: { message: string } | null;
let throwOnRead = false;
const upsert = vi.fn();
const del = vi.fn();

vi.mock("@/lib/db/supabaseServer", () => ({
  supabaseServiceRole: () => ({
    from: (table: string) => {
      if (throwOnRead) throw new Error("database unreachable");
      if (table === "users") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: userRow, error: null }) }) }) };
      if (table === "tenant_memberships") return { select: () => ({ eq: () => ({ limit: async () => ({ data: memberships, error: null }) }) }) };
      return {
        upsert: async (row: unknown, opts: unknown) => {
          upsert(row, opts);
          return { error: upsertError };
        },
        delete: () => ({ eq: async (_c: string, id: string) => (del(id), { error: null }) }),
      };
    },
  }),
}));

const { recordMemberSource, deleteMemberSource } = await import("./memberSource");
const fresh = () => ({ created_at: new Date(Date.now() - 60_000).toISOString() });
const sent = { source: "youtube", medium: "video", campaign: "ww-p1", landing: "/welcome" };

describe("recordMemberSource (ID-55)", () => {
  beforeEach(() => {
    process.env.MEMBER_SOURCE_SAVING = "on";
    userRow = fresh();
    memberships = [];
    upsertError = null;
    throwOnRead = false;
    upsert.mockReset();
    del.mockReset();
  });

  it("is off unless switched on: nothing written", async () => {
    delete process.env.MEMBER_SOURCE_SAVING;
    expect(await recordMemberSource("u1", sent)).toBe("skipped");
    expect(upsert).not.toHaveBeenCalled();
  });

  it("writes a checked record once (a later write is ignored, never an update)", async () => {
    expect(await recordMemberSource("u1", sent)).toBe("saved");
    expect(upsert).toHaveBeenCalledWith({ user_id: "u1", ...sent }, { onConflict: "user_id", ignoreDuplicates: true });
  });

  it("an account older than 24 hours keeps no new record (signing in again through another link)", async () => {
    userRow = { created_at: new Date(Date.now() - 25 * 3600_000).toISOString() };
    expect(await recordMemberSource("u1", sent)).toBe("skipped");
    expect(upsert).not.toHaveBeenCalled();
  });

  it("someone an organization invited is `share`, whatever the tags say", async () => {
    memberships = [{ invited_at: new Date().toISOString(), auth_method: null, account_type: "human" }];
    await recordMemberSource("u1", sent);
    expect(upsert.mock.calls[0][0]).toEqual({ user_id: "u1", source: "share", medium: "", campaign: "", landing: "/welcome" });
  });

  it("an invitation sent with no browser values is `share`", async () => {
    await recordMemberSource("u1", null, { addedByOrganization: true });
    expect(upsert.mock.calls[0][0]).toMatchObject({ source: "share" });
  });

  it("automation accounts and unchecked values are never written", async () => {
    expect(await recordMemberSource("u1", { source: "made-up" })).toBe("skipped");
    memberships = [{ invited_at: "x", auth_method: null, account_type: "automation" }];
    expect(await recordMemberSource("u1", sent)).toBe("skipped");
    expect(upsert).not.toHaveBeenCalled();
  });

  it("a failure never throws: the member is just `unknown`", async () => {
    upsertError = { message: "boom" };
    expect(await recordMemberSource("u1", sent)).toBe("skipped");
    throwOnRead = true;
    await expect(recordMemberSource("u1", sent)).resolves.toBe("skipped");
  });

  it("deleteMemberSource removes the person's row", async () => {
    expect(await deleteMemberSource("u1")).toBe(true);
    expect(del).toHaveBeenCalledWith("u1");
  });
});
