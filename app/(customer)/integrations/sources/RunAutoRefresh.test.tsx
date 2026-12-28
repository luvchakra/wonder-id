// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("@/app/actions/identitySources", () => ({
  createIdentitySourceAction: vi.fn(),
  resolveCorrelationAction: vi.fn(),
  runIntegrationImportAction: vi.fn(),
  updateIdentitySourceAction: vi.fn(),
}));

import { RunAutoRefresh } from "./SourceForms";

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
}

describe("run status auto-refresh", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    refresh.mockReset();
    setVisibility("visible");
  });
  afterEach(() => vi.useRealTimers());

  it("refreshes every 5 seconds while a run is active, and stops after 2 minutes", () => {
    render(<RunAutoRefresh active />);
    vi.advanceTimersByTime(5000);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(115_000);
    expect(refresh).toHaveBeenCalledTimes(23);
    vi.advanceTimersByTime(60_000);
    expect(refresh).toHaveBeenCalledTimes(23);
  });

  it("does not refresh while the tab is hidden", () => {
    setVisibility("hidden");
    render(<RunAutoRefresh active />);
    vi.advanceTimersByTime(30_000);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("does nothing when no run is active", () => {
    render(<RunAutoRefresh active={false} />);
    vi.advanceTimersByTime(30_000);
    expect(refresh).not.toHaveBeenCalled();
  });
});
