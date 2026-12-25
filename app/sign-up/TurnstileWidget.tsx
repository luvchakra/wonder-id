"use client";

import { useEffect, useRef } from "react";
import Script from "next/script";

/**
 * ID-27: Cloudflare Turnstile on the sign-up form. Rendered only when
 * NEXT_PUBLIC_TURNSTILE_SITE_KEY is set; the server checks the token
 * (lib/security/turnstile.ts). `resetKey` changes after a failed attempt,
 * since a token is accepted once.
 */
type TurnstileApi = {
  render: (el: HTMLElement, opts: { sitekey: string; callback: (t: string) => void; "expired-callback": () => void; "error-callback": () => void }) => string;
  remove: (id: string) => void;
};

export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

export function TurnstileWidget({ onToken, resetKey }: { onToken: (token: string | null) => void; resetKey: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const onTokenRef = useRef(onToken);
  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    let id: string | null = null;
    let cancelled = false;
    function mount() {
      const api = (window as unknown as { turnstile?: TurnstileApi }).turnstile;
      if (cancelled || !api || !ref.current) return false;
      id = api.render(ref.current, {
        sitekey: TURNSTILE_SITE_KEY,
        callback: (t) => onTokenRef.current(t),
        "expired-callback": () => onTokenRef.current(null),
        "error-callback": () => onTokenRef.current(null),
      });
      return true;
    }
    const timer = mount() ? null : window.setInterval(() => mount() && timer !== null && window.clearInterval(timer), 200);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
      const api = (window as unknown as { turnstile?: TurnstileApi }).turnstile;
      if (id && api) api.remove(id);
      onTokenRef.current(null);
    };
  }, [resetKey]);

  return (
    <>
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive" />
      <div ref={ref} className="min-h-[65px]" />
    </>
  );
}
