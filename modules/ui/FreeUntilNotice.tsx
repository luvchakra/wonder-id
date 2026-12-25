import { Gift } from "lucide-react";
import { wonderIdBrand } from "./brand";
import { cn } from "@/lib/utils";
import { brandNode } from "./brandNode";

/**
 * The free-use period announced by the owner on 2026-12-25: the product is
 * free until 31 March 2027, payment plans are published after that, and
 * feedback is welcome meanwhile. One place for the date and the words, so
 * the landing page, sign-up and Billing never disagree. The notice hides
 * itself once the period has ended (end of 31 March 2027, India time).
 */
export const FREE_UNTIL_LABEL = "31 March 2027";
export const FREE_UNTIL_ENDS_AT = Date.parse("2027-03-31T23:59:59+05:30");
export const FEEDBACK_MAILTO = "mailto:connect@wonderapps.biz?subject=WonderID%20feedback";

export function isFreePeriod(now: number = Date.now()) {
  return now <= FREE_UNTIL_ENDS_AT;
}

export function freePeriodText(name: string = wonderIdBrand.name) {
  return {
    headline: `${name} is free to use until ${FREE_UNTIL_LABEL}.`,
    detail: "Payment plans will be published after that. Until then, use it, enjoy it and tell us what you think.",
  };
}

export function FreeUntilNotice({ className, compact = false, now }: { className?: string; compact?: boolean; now?: number }) {
  if (!isFreePeriod(now)) return null;
  const { headline, detail } = freePeriodText();
  return (
    <div
      role="note"
      aria-label="Free to use"
      className={cn(
        "flex items-start gap-2.5 rounded-lg border border-primary/30 bg-primary/10 text-left text-foreground",
        compact ? "px-3 py-2 text-xs" : "px-4 py-3 text-sm",
        className,
      )}
    >
      <Gift className={cn("mt-0.5 shrink-0 text-primary", compact ? "size-3.5" : "size-4")} aria-hidden="true" />
      <p className="leading-relaxed">
        <span className="font-semibold">{brandNode(headline)}</span> {detail}{" "}
        <a href={FEEDBACK_MAILTO} className="font-medium text-primary underline-offset-2 hover:underline">
          Send feedback
        </a>
      </p>
    </div>
  );
}
