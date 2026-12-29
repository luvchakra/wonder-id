import { wonderIdBrand } from "./brand";
import { cn } from "@/lib/utils";
import { brandNode } from "./brandNode";
import { FREE_UNTIL_LABEL, isFreePeriod } from "@/modules/billing/freePeriod";

/**
 * The notice for the free-use period (owner, 2026-12-25): free until
 * 31 March 2027, payment plans published after that, feedback welcome.
 * The date lives in modules/billing/freePeriod.ts; the notice hides itself
 * once the period has ended.
 */
export { FREE_UNTIL_LABEL, isFreePeriod };
/** The Feedback / complaints form (owner request, 2026-12-29), open signed in or not. */
export const FEEDBACK_HREF = "/feedback";

export function freePeriodText(name: string = wonderIdBrand.name) {
  return {
    headline: `${name} is free to use until ${FREE_UNTIL_LABEL}.`,
    detail: "Payment plans will be published after that. Until then, use it, enjoy it and tell us what you think.",
  };
}

/**
 * One quiet line (owner, 2026-12-26: "keep this free message subtle, not in
 * the middle of pages"). It sits in page footers: the landing page, the
 * sign-in and sign-up screens, and the foot of Billing.
 */
export function FreeUntilNotice({ className, now }: { className?: string; now?: number }) {
  if (!isFreePeriod(now)) return null;
  const { headline, detail } = freePeriodText();
  return (
    <p role="note" aria-label="Free to use" className={cn("text-xs leading-relaxed text-muted-foreground", className)}>
      {brandNode(headline)} {detail}{" "}
      <a href={FEEDBACK_HREF} className="underline underline-offset-2 hover:text-foreground">
        Feedback / complaints
      </a>
    </p>
  );
}
