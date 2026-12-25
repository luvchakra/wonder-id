"use client";

import { useActionState } from "react";
import { savePurgeSettingsAction, type TenantSettingState } from "@/app/actions/platform";
import type { PurgeSettings } from "@/modules/platform-admin/organizationDataRules";
import { Button, fieldInputClass, fieldLabelClass } from "@/modules/ui";
import { cn } from "@/lib/utils";

const INITIAL: TenantSettingState = { ok: false, message: null };

/** ID-26: how long a closed organization's data is kept, and whether deleting is on. */
export function PurgeSettingsForm({ settings }: { settings: PurgeSettings }) {
  const [state, action, pending] = useActionState(savePurgeSettingsAction, INITIAL);
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      <div>
        <label htmlFor="graceDays" className={fieldLabelClass}>
          Delete data this many days after closing
        </label>
        <input id="graceDays" name="graceDays" inputMode="numeric" placeholder="Not set" defaultValue={settings.graceDays ?? ""} className={fieldInputClass} />
        <p className="mt-1 text-xs text-muted-foreground">Audit records are always kept at least a year, and legal holds always win.</p>
      </div>
      <label className="flex items-center gap-2 self-center text-sm">
        <input type="checkbox" name="enabled" defaultChecked={settings.enabled} className="size-4" />
        Deleting is on
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        {state.message ? (
          <p role={state.ok ? "status" : "alert"} className={cn("text-xs", state.ok ? "text-success" : "text-destructive")}>
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
