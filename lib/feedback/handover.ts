import "server-only";

import { baseAppHost } from "@/lib/tenant/host";
import { postCustomerTicket } from "@/modules/operations/portalEmails";
import { customerTicketsOn, handoverExpired, handoverOutcome, ticketBody } from "./rules";
import { feedbackDueForForget, feedbackDueForHandover, markForgetSent, markHandedOver, markHandoverStopped, type FeedbackRow } from "./store";

/**
 * Hands Feedback / complaints messages to the WonderApps portal as customer
 * tickets (spec v1). The person never waits for it: the form saves first,
 * then calls handOverFeedback() in after(); the daily portal-emails job
 * calls retryFeedbackHandovers(). Off unless customerTicketsOn(). Never throws.
 */

/** One message. True when the portal now holds it. */
export async function handOverFeedback(row: FeedbackRow, now = Date.now()): Promise<"done" | "stopped" | "later" | "off"> {
  if (!customerTicketsOn()) return "off";
  try {
    const { status, json } = await postCustomerTicket(ticketBody(row, baseAppHost()));
    const outcome = handoverOutcome(status, json);
    if (outcome.kind === "done") {
      await markHandedOver(row.id, outcome.ticket);
      return "done";
    }
    if (outcome.kind === "stop") {
      // Malformed for the portal: sending it again as it is won't help. Logged by id only, never the text.
      console.error("customer ticket refused", { id: row.id, status });
      await markHandoverStopped(row.id);
      return "stopped";
    }
    if (status === 401) console.error("customer ticket: the portal refused the key", { id: row.id });
    if (handoverExpired(row.created_at, now)) {
      await markHandoverStopped(row.id);
      return "stopped";
    }
    return "later";
  } catch (err) {
    console.error("customer ticket: not recorded", { id: row.id, err: err instanceof Error ? err.message : "unknown" });
    return "later";
  }
}

export type HandoverRun = { handedOver: number; stopped: number; waiting: number; forgotten: number; off: boolean };

/** The daily retry: messages not yet handed over, then forgets still owed. */
export async function retryFeedbackHandovers(now = Date.now()): Promise<HandoverRun> {
  const run: HandoverRun = { handedOver: 0, stopped: 0, waiting: 0, forgotten: 0, off: !customerTicketsOn() };
  if (run.off) return run;
  try {
    for (const row of await feedbackDueForHandover()) {
      // In order, one at a time: the portal allows 40 an hour per app.
      const result = await handOverFeedback(row, now);
      if (result === "done") run.handedOver++;
      else if (result === "stopped") run.stopped++;
      else run.waiting++;
    }
    for (const { id } of await feedbackDueForForget()) {
      const { status, json } = await postCustomerTicket({ forget: id });
      if (status === 200 && (json as { ok?: unknown } | null)?.ok === true) {
        await markForgetSent(id);
        run.forgotten++;
      }
    }
  } catch (err) {
    console.error("customer tickets: retry stopped", { err: err instanceof Error ? err.message : "unknown" });
  }
  return run;
}
