import { describe, expect, it } from "vitest";
import { decideMemberSource, parseMemberSource } from "./memberSourceRules";

const decide = (search: string, referrer = "", pathname = "/welcome") => decideMemberSource({ search, referrer, pathname, pageHost: "id.wonderapps.biz" });

describe("decideMemberSource (ID-55, spec §3)", () => {
  it("a valid utm_source wins over the referrer, with its tags", () => {
    expect(decide("?utm_source=youtube&utm_medium=video&utm_campaign=ww-p1", "https://www.google.com/")).toEqual({ source: "youtube", medium: "video", campaign: "ww-p1", landing: "/welcome" });
  });
  it("a tagged link then Google sign-in: the tag, never `google` from the sign-in page", () => {
    expect(decide("?utm_source=instagram&utm_medium=story&utm_campaign=a1", "https://accounts.google.com/").source).toBe("instagram");
  });
  it("an unfamiliar tag is `other`; ig and fb are Instagram and Facebook", () => {
    expect(decide("?utm_source=newsletter-x").source).toBe("other");
    expect(decide("?utm_source=ig").source).toBe("instagram");
    expect(decide("?utm_source=fb").source).toBe("facebook");
  });
  it("link_in_bio is the profile link", () => {
    expect(decide("?utm_source=ig&utm_medium=social&utm_content=link_in_bio")).toMatchObject({ source: "instagram", medium: "profile", campaign: "bio" });
  });
  it("a Google search page is `google`; typing the address is `direct`", () => {
    expect(decide("", "https://www.google.com/").source).toBe("google");
    expect(decide("", "").source).toBe("direct");
  });
  it("groups referrers as wonderapps.biz does", () => {
    expect(decide("", "https://chatgpt.com/").source).toBe("ai");
    expect(decide("", "https://duckduckgo.com/").source).toBe("search");
    expect(decide("", "https://m.youtube.com/").source).toBe("youtube");
    expect(decide("", "https://t.co/abc").source).toBe("x");
    expect(decide("", "https://wonderapps.biz/merge-pdf")).toMatchObject({ source: "wonderapps", medium: "ad", campaign: "" });
    expect(decide("", "https://www.wonderapps.biz/")).toMatchObject({ source: "wonderapps", medium: "ad" });
    expect(decide("", "https://works.wonderapps.biz/jobs")).toMatchObject({ source: "wonderapps", medium: "", campaign: "" });
    expect(decide("?utm_source=wonderapps&utm_medium=ad&utm_campaign=home-forms", "https://wonderapps.biz/")).toMatchObject({ medium: "ad", campaign: "home-forms" });
    expect(decide("", "https://news.example.org/").source).toBe("other");
  });
  it("the app's own addresses, sign-in and payment pages are never a source", () => {
    for (const r of ["https://id.wonderapps.biz/", "https://acme.id.wonderapps.biz/x", "https://accounts.google.com/", "https://abc.supabase.co/auth", "https://checkout.stripe.com/"]) {
      expect(decide("", r).source).toBe("direct");
    }
  });
  it("tags with capitals, spaces, 100 characters or an email address are not saved", () => {
    expect(decide("?utm_source=YouTube").source).toBe("direct");
    expect(decide("?utm_source=youtube&utm_medium=Video&utm_campaign=my%20campaign")).toMatchObject({ medium: "", campaign: "" });
    expect(decide(`?utm_source=youtube&utm_campaign=${"a".repeat(100)}`).campaign).toBe("");
    expect(decide("?utm_source=email&utm_campaign=ada%40example.com").campaign).toBe("");
  });
  it("landing is a public page, anything else `other`, never a query", () => {
    expect(decide("?utm_source=youtube&id=42", "", "/").landing).toBe("/");
    expect(decide("", "", "/access/requests/42").landing).toBe("other");
  });
});

describe("parseMemberSource (the server trusts nothing else)", () => {
  it("accepts a valid record", () => {
    expect(parseMemberSource({ source: "youtube", medium: "video", campaign: "ww-p1", landing: "/welcome" })).toEqual({ source: "youtube", medium: "video", campaign: "ww-p1", landing: "/welcome" });
  });
  it("refuses an unknown source and `unknown` itself", () => {
    expect(parseMemberSource({ source: "evil" })).toBeNull();
    expect(parseMemberSource({ source: "unknown" })).toBeNull();
    expect(parseMemberSource(null)).toBeNull();
    expect(parseMemberSource("youtube")).toBeNull();
  });
  it("empties tags and landings that break the rules", () => {
    expect(parseMemberSource({ source: "email", medium: "Invite", campaign: "a@b.com", landing: "/sign-up?x=1" })).toEqual({ source: "email", medium: "", campaign: "", landing: "" });
  });
});
