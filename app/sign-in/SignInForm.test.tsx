// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/db/supabaseBrowser", () => ({ supabaseBrowser: () => ({ auth: {} }) }));
vi.mock("@/app/actions/auth", () => ({ signInAction: vi.fn() }));

import { SignInFormBoundary } from "./SignInForm";

const base = { google: true, azure: false, linkedin_oidc: false };

describe("sign-in: the SSO button", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("is not shown while SAML is off in Supabase Auth (it needs a paid plan, so it is not coming soon)", () => {
    render(<SignInFormBoundary tenant={null} providers={{ ...base, sso: false }} />);
    expect(screen.queryByRole("button", { name: /SSO/ })).toBeNull();
    // Microsoft and LinkedIn stay visible but disabled until their keys are added.
    expect(screen.getByRole("button", { name: "Sign in with Microsoft, not available yet" })).toBeDisabled();
  });

  it("is shown and usable once SAML is on", () => {
    render(<SignInFormBoundary tenant={null} providers={{ ...base, sso: true }} />);
    expect(screen.getByRole("button", { name: "Sign in with SSO" })).toBeEnabled();
  });

  it("is shown when the settings could not be read, so an unknown answer never hides a working method", () => {
    render(<SignInFormBoundary tenant={null} providers={null} />);
    expect(screen.getByRole("button", { name: "Sign in with SSO" })).toBeEnabled();
  });
});
