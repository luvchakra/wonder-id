import { describe, expect, it } from "vitest";
import { accountDeletedEmail } from "./accountEmails";
import { brandEmail } from "@/modules/operations/emailBrand";
import { defaultBrand } from "@/modules/ui/brandResolve";

describe("accountDeletedEmail", () => {
  it("tells the person their account is gone, with the support address from Branding", () => {
    const e = brandEmail(accountDeletedEmail("a@example.com", 0), defaultBrand);
    expect(e.to).toBe("a@example.com");
    expect(e.subject).toBe("Your WonderID account has been deleted");
    expect(e.text).toContain(`contact support at ${defaultBrand.supportEmail} straight away`);
    expect(e.text).not.toContain("closed at the same time");
    expect(e.text).not.toContain("{{");
  });

  it("says when an organization closed with it", () => {
    expect(accountDeletedEmail("a@example.com", 1).text).toContain("The organization only you belonged to was closed");
    expect(accountDeletedEmail("a@example.com", 2).text).toContain("The 2 organizations only you belonged to were closed");
  });

  it("drops the placeholder cleanly when no support address is given", () => {
    const e = brandEmail(accountDeletedEmail("a@example.com", 0), { name: "WonderID", tagline: defaultBrand.tagline });
    expect(e.text).toContain("contact support straight away");
  });
});
