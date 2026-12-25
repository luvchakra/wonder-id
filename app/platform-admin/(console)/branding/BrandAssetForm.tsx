"use client";

import { useActionState } from "react";
import Image from "next/image";
import { brandAssetAction, type BrandingState } from "@/app/actions/platformBranding";
import type { BrandAsset } from "@/modules/ui/brand";
import { Button, fieldInputClass } from "@/modules/ui";
import { cn } from "@/lib/utils";

const INITIAL: BrandingState = { ok: false, message: null };

/** One uploadable image: what shows now, a file picker, and Remove when an upload replaces the built-in one. */
export function BrandAssetForm({ kind, label, help, current, custom, dark }: { kind: string; label: string; help: string; current: BrandAsset; custom: boolean; dark?: boolean }) {
  const [state, action, pending] = useActionState(brandAssetAction, INITIAL);
  const height = kind === "icon" ? 40 : 32;
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-[12rem_1fr] sm:items-center">
      <input type="hidden" name="kind" value={kind} />
      <div>
        <p className="text-sm font-medium text-foreground">{label}</p>
        <p className="text-xs text-muted-foreground">{custom ? "Uploaded" : "Built-in"} · {help}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span className={cn("flex h-14 min-w-24 items-center justify-center rounded-md border border-border px-3", dark ? "bg-brand-navy" : "bg-white")}>
          <Image src={current.src} alt={`Current ${label.toLowerCase()}`} width={Math.round((current.width / current.height) * height)} height={height} unoptimized style={{ height, width: "auto", maxWidth: 200 }} />
        </span>
        <input name="file" type="file" accept="image/png,image/jpeg,image/webp" aria-label={`New ${label.toLowerCase()}`} className={cn(fieldInputClass, "max-w-64 py-1.5")} />
        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          {pending ? "Saving…" : "Upload"}
        </Button>
        {custom ? (
          <Button type="submit" size="sm" variant="ghost" name="remove" value="1" disabled={pending}>
            Remove
          </Button>
        ) : null}
        {state.message ? (
          <p role={state.ok ? "status" : "alert"} className={cn("text-xs", state.ok ? "text-success" : "text-destructive")}>
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
