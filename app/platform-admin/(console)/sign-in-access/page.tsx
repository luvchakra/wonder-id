import { readAccessGate } from "@/lib/auth/accessGate";
import { listWaitlist } from "@/lib/auth/waitlist";
import { listPilotAccess } from "@/lib/auth/pilotInvites";
import { PILOT_STATUS_LABEL } from "@/lib/auth/pilotInviteRules";
import { disablePilotInviteAction, removeWaitlistEntryAction } from "@/app/actions/platformAccess";
import { PilotInviteForm } from "./PilotInviteForm";
import { Button, Card, CardBody, CardHeader, StatusBadge, TableContainer, Td, Th, Thead, Tr } from "@/modules/ui";
import { PageHeading } from "@/app/platform-admin/PageHeading";
import { AccessGateForm } from "./AccessGateForm";

// See app/platform-admin/page.tsx for why this is forced.
export const dynamic = "force-dynamic";

/**
 * "Coming soon" for sign-up and sign-in (owner request, 28 Dec 2026). The
 * console layout gates this page to platform administrators; the action
 * re-checks. Platform administrators can always sign in, and sessions that
 * are already open are left as they are.
 */
export default async function PlatformSignInAccessPage() {
  const [gate, waitlist, pilots] = await Promise.all([readAccessGate().catch(() => null), listWaitlist().catch(() => null), listPilotAccess().catch(() => null)]);
  const when = (iso: string) => `${new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST`;
  const badge =
    gate === null ? (
      <StatusBadge tone="danger">Unavailable</StatusBadge>
    ) : gate.signUpOpen && gate.signInOpen ? (
      <StatusBadge tone="success">Open</StatusBadge>
    ) : (
      <StatusBadge tone="warning">Coming soon</StatusBadge>
    );
  return (
    <>
      <PageHeading title="Sign-up and sign-in" description="Show Coming soon until launch. Pilot users and platform administrators can always sign in and use the app." />
      <Card>
        <CardHeader title="Open to everyone" description={gate === null ? "The saved setting couldn't be read, so both stay open." : "Signed-in people stay signed in when you switch these off."} actions={badge} />
        <CardBody>{gate ? <AccessGateForm signUpOpen={gate.signUpOpen} signInOpen={gate.signInOpen} /> : null}</CardBody>
      </Card>
      <Card>
        <CardHeader title="Pilot invites" description="Whoever opens a link can sign up while sign-up is Coming soon, and becomes a pilot user who can also sign in." />
        <CardBody>
          <PilotInviteForm />
        </CardBody>
        {pilots === null ? (
          <CardBody>
            <p className="text-sm text-destructive">Unavailable: the invitations couldn&apos;t be read.</p>
          </CardBody>
        ) : pilots.invites.length > 0 ? (
          <TableContainer label="Pilot invite links" bare>
            <Thead>
              <tr>
                <Th>Name</Th>
                <Th>Used</Th>
                <Th>Ends</Th>
                <Th>Status</Th>
                <Th className="text-right">Switch off</Th>
              </tr>
            </Thead>
            <tbody>
              {pilots.invites.map((invite) => (
                <Tr key={invite.id}>
                  <Td className="break-words">{invite.label}</Td>
                  <Td className="whitespace-nowrap">{invite.maxUses === null ? invite.uses : `${invite.uses} of ${invite.maxUses}`}</Td>
                  <Td className="whitespace-nowrap">{invite.expiresAt ? when(invite.expiresAt) : "No end date"}</Td>
                  <Td>
                    <StatusBadge tone={invite.status === "on" ? "success" : "neutral"}>{PILOT_STATUS_LABEL[invite.status]}</StatusBadge>
                  </Td>
                  <Td className="text-right">
                    {invite.status === "off" ? null : (
                      <form action={disablePilotInviteAction}>
                        <input type="hidden" name="id" value={invite.id} />
                        <Button type="submit" size="sm" variant="ghost" aria-label={`Switch off ${invite.label}`}>
                          Switch off
                        </Button>
                      </form>
                    )}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </TableContainer>
        ) : null}
      </Card>
      <Card>
        <CardHeader title="Pilot users" description={pilots === null ? "Unavailable." : pilots.users.length === 0 ? "Nobody has joined through a pilot invite yet." : `${pilots.users.length} shown, newest first.`} />
        {pilots && pilots.users.length > 0 ? (
          <TableContainer label="Pilot users" bare>
            <Thead>
              <tr>
                <Th>Email</Th>
                <Th>Invite</Th>
                <Th>Joined</Th>
              </tr>
            </Thead>
            <tbody>
              {pilots.users.map((user) => (
                <Tr key={user.userId}>
                  <Td className="break-all">{user.email ?? "Unknown"}</Td>
                  <Td>{user.inviteLabel ?? "—"}</Td>
                  <Td className="whitespace-nowrap">{when(user.createdAt)}</Td>
                </Tr>
              ))}
            </tbody>
          </TableContainer>
        ) : null}
      </Card>
      <Card>
        <CardHeader
          title="Waitlist"
          description={
            waitlist === null
              ? "Unavailable: the list couldn't be read."
              : waitlist.total === 0
                ? "Nobody has joined yet. The form shows beside Coming soon on the sign-up and sign-in pages."
                : `${waitlist.total} ${waitlist.total === 1 ? "address" : "addresses"}${waitlist.total > waitlist.entries.length ? `, newest ${waitlist.entries.length} shown` : ""}.`
          }
        />
        {waitlist && waitlist.entries.length > 0 ? (
          <TableContainer label="Waitlist" bare>
            <Thead>
              <tr>
                <Th>Email</Th>
                <Th>Joined</Th>
                <Th className="text-right">Remove</Th>
              </tr>
            </Thead>
            <tbody>
              {waitlist.entries.map((entry) => (
                <Tr key={entry.email}>
                  <Td className="break-all">{entry.email}</Td>
                  <Td className="whitespace-nowrap">{when(entry.createdAt)}</Td>
                  <Td className="text-right">
                    <form action={removeWaitlistEntryAction}>
                      <input type="hidden" name="email" value={entry.email} />
                      <Button type="submit" size="sm" variant="ghost" aria-label={`Remove ${entry.email}`}>
                        Remove
                      </Button>
                    </form>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </TableContainer>
        ) : null}
      </Card>
    </>
  );
}
