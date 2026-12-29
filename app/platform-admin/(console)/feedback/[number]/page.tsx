import Link from "next/link";
import { notFound } from "next/navigation";
import { getFeedbackByNumber } from "@/lib/feedback/store";
import { feedbackKindLabel, istTime } from "@/lib/feedback/rules";
import { Card, CardBody, CardHeader, StatusBadge } from "@/modules/ui";
import { PageHeading } from "@/app/platform-admin/PageHeading";

// See app/platform-admin/page.tsx for why this is forced.
export const dynamic = "force-dynamic";

/**
 * One Feedback / complaints message: the page the WonderApps customer ticket
 * links to (spec v1 `link`), behind the console's platform-administrator
 * gate. The message is a customer's own words, shown as plain text.
 */
export default async function PlatformFeedbackMessagePage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  if (!/^\d{1,15}$/.test(number)) notFound();
  const row = await getFeedbackByNumber(Number(number));
  if (!row) notFound();
  const ticket = row.ticket ?? (row.handover_stopped_at ? "Not handed over" : "Waiting to be handed over");
  return (
    <>
      <PageHeading title={`${feedbackKindLabel(row.kind)} ${row.number}`} description={`Sent ${istTime(row.created_at)}${row.page ? ` from ${row.page}` : ""}.`} />
      <Card>
        <CardHeader title="Message" actions={<StatusBadge tone={row.kind === "complaint" ? "warning" : "neutral"}>{feedbackKindLabel(row.kind)}</StatusBadge>} />
        <CardBody>
          <p className="whitespace-pre-wrap break-words text-sm text-foreground">{row.message}</p>
          <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted-foreground">Answer to</dt>
            <dd className="break-all">{row.email ? <a href={`mailto:${row.email}`} className="text-primary hover:underline">{row.email}</a> : row.forgotten_at ? "Removed: the account was deleted" : "No address"}</dd>
            <dt className="text-muted-foreground">Signed in</dt>
            <dd>{row.user_id ? "Yes" : "No"}</dd>
            <dt className="text-muted-foreground">Customer ticket</dt>
            <dd>{ticket}</dd>
          </dl>
          <p className="mt-4 text-sm">
            <Link href="/platform-admin/feedback" className="text-primary hover:underline">
              All feedback and complaints
            </Link>
          </p>
        </CardBody>
      </Card>
    </>
  );
}
