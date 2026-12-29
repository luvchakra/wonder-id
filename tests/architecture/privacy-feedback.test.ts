import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The privacy policy covers Feedback / complaints as the owner approved it
 * (29 Dec 2026): what is collected, the WonderApps ticket with no name or
 * address, where it is stored, AI help, and how long each copy is kept.
 */
const policy = readFileSync("app/(legal)/privacy/page.tsx", "utf8");

describe("privacy policy: Feedback / complaints", () => {
  it("says what is collected, where it goes and how long it is kept", () => {
    expect(policy).toContain("Feedback and complaints: what you send through the Feedback / complaints form");
    expect(policy).toContain("without your name or email address, becomes a ticket in the WonderApps team's own support system, stored in India (Mumbai)");
    expect(policy).toContain("An AI tool may read it to help fix the problem.");
    expect(policy).toContain("The ticket's copy of a feedback message or complaint is deleted after 12 months.");
  });
});
