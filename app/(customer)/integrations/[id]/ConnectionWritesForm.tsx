import { PendingSubmitButton } from "@/modules/ui";
import { setConnectionWritesAction } from "@/app/actions/connectorFiles";
import type { ConnectionWrites } from "@/modules/integrations/service";

const OPERATION: Record<string, string> = { revoke_access: "remove access", disable_account: "disable accounts", grant_access: "add access", create_account: "create accounts" };

/**
 * INTEGRATION-P0-13 (decision D3): whether this connection makes approved
 * changes in the system itself. Off by default; only what the connection
 * type supports. Turning it on or off needs integration.update. A type that
 * makes no changes says it is read only.
 */
export function ConnectionWritesForm({ integrationId, writes, canEdit }: { integrationId: string; writes: ConnectionWrites; canEdit: boolean }) {
  const ops = writes.supported.map((op) => OPERATION[op] ?? op);
  const what = ops.length > 1 ? `${ops.slice(0, -1).join(", ")} and ${ops.at(-1)}` : (ops[0] ?? "");
  // A read-only type says so, rather than leaving people to wonder why removals stay manual.
  if (!ops.length) return <p className="text-sm text-foreground">Read only: this connection type can&apos;t change access. Approved removals become tasks for a person to do in the system.</p>;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-foreground">
        {writes.enabled ? `On: approved requests to ${what} are carried out here, then verified by the next sync.` : `Off: approved changes are tasks for a person. This connection can ${what}.`}
      </p>
      {canEdit ? (
        <form action={setConnectionWritesAction.bind(null, integrationId)}>
          <input type="hidden" name="enabled" value={writes.enabled ? "false" : "true"} />
          <PendingSubmitButton variant={writes.enabled ? "outline" : "secondary"} pendingLabel="Saving…">
            {writes.enabled ? "Turn off" : "Turn on"}
          </PendingSubmitButton>
        </form>
      ) : null}
    </div>
  );
}
