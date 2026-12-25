// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { FreeUntilNotice, freePeriodText, isFreePeriod } from "./FreeUntilNotice";

describe("FreeUntilNotice", () => {
  it("says the product is free until 31 March 2027, with plans after and a feedback link", () => {
    render(<FreeUntilNotice now={Date.parse("2026-12-25T12:00:00Z")} />);
    const note = screen.getByRole("note", { name: "Free to use" });
    expect(note).toHaveTextContent("WonderID is free to use until 31 March 2027.");
    expect(note).toHaveTextContent("Payment plans will be published after that.");
    expect(screen.getByRole("link", { name: "Send feedback" })).toHaveAttribute("href", expect.stringContaining("mailto:connect@wonderapps.biz"));
  });

  it("still shows on the last day, India time, and hides after it", () => {
    expect(isFreePeriod(Date.parse("2027-03-31T23:59:00+05:30"))).toBe(true);
    expect(isFreePeriod(Date.parse("2027-04-01T00:00:00+05:30"))).toBe(false);
    const { container } = render(<FreeUntilNotice now={Date.parse("2027-04-02T00:00:00Z")} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("uses the product name it is given, not a fixed one", () => {
    expect(freePeriodText("Acme ID").headline).toBe("Acme ID is free to use until 31 March 2027.");
  });
});
