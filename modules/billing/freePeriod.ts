/**
 * The free-use period the owner announced on 2026-12-25: WonderID is free
 * until 31 March 2027 and payment plans are published after that. On
 * 2026-12-26 the owner also asked for paid prices and paid checkout to be
 * hidden until then, so this one date drives the landing page's pricing,
 * the Billing page's plan picker, the free-period notice, and the server's
 * refusal to start a checkout. It ends at 23:59:59 India time on 31 March.
 */
export const FREE_UNTIL_LABEL = "31 March 2027";
export const FREE_UNTIL_ENDS_AT = Date.parse("2027-03-31T23:59:59+05:30");

export function isFreePeriod(now: number = Date.now()): boolean {
  return now <= FREE_UNTIL_ENDS_AT;
}
