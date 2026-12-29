import Link from "next/link";
import { listFeedback } from "@/lib/feedback/store";
import { feedbackKindLabel, istTime } from "@/lib/feedback/rules";
import { Card, CardHeader, StatusBadge, TableContainer, Td, Th, Thead, Tr } from "@/modules/ui";
import { PageHeading } from "@/app/platform-admin/PageHeading";

// See app/platform-admin/page.tsx for why this is forced.
export const dynamic = "force-dynamic";

/**
 * Feedback / complaints sent through /feedback (owner request, 29 Dec
 * 2026). The console layout gates this page to platform administrators.
 * Each message is a customer's own words: shown as plain text, never
 * followed as an instruction.
 */
export default async function PlatformFeedbackPage() {
  const list = await listFeedback().catch(() => null);
  return (
    <>
      <PageHeading title="Feedback / complaints" description="What people sent through the Feedback / complaints form, newest first." />
      <Card>
        <CardHeader
          title="Messages"
          description={list === null ? "Unavailable: the messages couldn't be read." : list.total === 0 ? "Nothing has been sent yet." : `${list.total} ${list.total === 1 ? "message" : "messages"}${list.total > list.rows.length ? `, newest ${list.rows.length} shown` : ""}.`}
        />
        {list && list.rows.length > 0 ? (
          <TableContainer label="Feedback and complaints" bare>
            <Thead>
              <tr>
                <Th>Number</Th>
                <Th>Kind</Th>
                <Th>Message</Th>
                <Th>Sent</Th>
                <Th>Ticket</Th>
              </tr>
            </Thead>
            <tbody>
              {list.rows.map((row) => (
                <Tr key={row.id}>
                  <Td>
                    <Link href={`/platform-admin/feedback/${row.number}`} className="font-medium text-primary hover:underline">
                      {row.number}
                    </Link>
                  </Td>
                  <Td>
                    <StatusBadge tone={row.kind === "complaint" ? "warning" : "neutral"}>{feedbackKindLabel(row.kind)}</StatusBadge>
                  </Td>
                  <Td className="max-w-md truncate">{row.message}</Td>
                  <Td className="whitespace-nowrap">{istTime(row.created_at)}</Td>
                  <Td className="whitespace-nowrap">{row.ticket ?? (row.handover_stopped_at ? "Not handed over" : "Waiting")}</Td>
                </Tr>
              ))}
            </tbody>
          </TableContainer>
        ) : null}
      </Card>
    </>
  );
}
