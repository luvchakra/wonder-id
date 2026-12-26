"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { decideMemberSource, isPublicLanding, parseMemberSource, type MemberSource } from "@/lib/auth/memberSourceRules";

/**
 * ID-55 — where a new member came from, held in this browser tab only
 * (sessionStorage; no cookie, no localStorage) until they join.
 *
 * - On the first public page of a visit, decides the source once, if the
 *   tab has none yet. A page behind sign-in never starts one: arriving
 *   there straight from a sign-in provider says nothing about the visit.
 * - On the onboarding page a new account reaches right after its first
 *   sign-in (a Google or other social sign-up in the same tab), sends it
 *   once and forgets it. The server
 *   decides whether it is kept. Email sign-up sends it with the form.
 */
const KEY = "wonderid.member-source";

export function readHeldMemberSource(): MemberSource | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    return raw ? parseMemberSource(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function forgetHeldMemberSource(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: nothing held */
  }
}

export function MemberSourceCapture({ on }: { on: boolean }) {
  const pathname = usePathname();
  useEffect(() => {
    if (!on) return;
    try {
      const held = readHeldMemberSource();
      if (isPublicLanding(pathname)) {
        if (held) return;
        const value = decideMemberSource({ search: window.location.search, referrer: document.referrer, pathname, pageHost: window.location.hostname });
        window.sessionStorage.setItem(KEY, JSON.stringify(value));
        return;
      }
      // A new account always passes through /onboarding/start right after its first sign-in.
      if (!held || !pathname.startsWith("/onboarding")) return;
      forgetHeldMemberSource();
      void fetch("/api/v1/users/me/source", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(held), keepalive: true, credentials: "same-origin" }).catch(() => undefined);
    } catch {
      /* never in the way of the page */
    }
  }, [on, pathname]);
  return null;
}
