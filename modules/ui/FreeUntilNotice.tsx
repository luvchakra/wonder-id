import { Gift } from "lucide-react";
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
export const FEEDBACK_MAILTO = "mailto:connect@wonderapps.biz?subject=WonderID%20feedback";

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
