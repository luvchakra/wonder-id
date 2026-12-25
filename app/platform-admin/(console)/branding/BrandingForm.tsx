"use client";

import { useActionState, useState } from "react";
import { updateBrandingAction, type BrandingState } from "@/app/actions/platformBranding";
import type { PlatformBranding } from "@/lib/shared/types/platform";
import { Button, fieldInputClass, fieldLabelClass } from "@/modules/ui";
import { defaultBrand } from "@/modules/ui/brandResolve";
import { cn } from "@/lib/utils";

const INITIAL: BrandingState = { ok: false, message: null };
const HEX = /^#[0-9a-fA-F]{6}$/;

type TextKey = "productName" | "tagline" | "statement" | "descriptor" | "companyName" | "supportEmail" | "defaultEmailSender";
type ColorKey = "colorPrimary" | "colorAccent" | "colorSecondary" | "colorNavy";

const TEXT: { key: TextKey; label: string; builtIn: string; max: number; type?: string; help?: string }[] = [
  { key: "productName", label: "Product name", builtIn: defaultBrand.name, max: 40, help: "Shown in every page title, the menu, sign-in and emails." },
  { key: "tagline", label: "Tagline", builtIn: defaultBrand.tagline, max: 120 },
  { key: "statement", label: "Statement", builtIn: defaultBrand.statement, max: 160 },
  { key: "descriptor", label: "Descriptor", builtIn: defaultBrand.descriptor, max: 80, help: "Follows the name in the browser tab on pages without their own title." },
  { key: "companyName", label: "Company name", builtIn: defaultBrand.companyName, max: 120, help: "Who provides the service, on the Terms and Privacy pages." },
  { key: "supportEmail", label: "Support email", builtIn: defaultBrand.supportEmail, max: 254, type: "email" },
  { key: "defaultEmailSender", label: "Email sender name", builtIn: "The mail server's own", max: 80, help: "The name emails are sent as." },
];

const COLORS: { key: ColorKey; label: string; builtIn: string; help: string }[] = [
  { key: "colorPrimary", label: "Primary", builtIn: defaultBrand.colors.blue, help: "Buttons, links, focus and the active menu item." },
  { key: "colorAccent", label: "Accent", builtIn: defaultBrand.colors.sky, help: "Charts and highlights." },
  { key: "colorSecondary", label: "Second accent", builtIn: defaultBrand.colors.violet, help: "Charts and highlights." },
  { key: "colorNavy", label: "Dark", builtIn: defaultBrand.colors.navy, help: "Dark brand surfaces." },
];

function ColorField({ name, label, builtIn, help, initial }: { name: ColorKey; label: string; builtIn: string; help: string; initial: string | null }) {
  const [value, setValue] = useState(initial ?? "");
  const shown = HEX.test(value) ? value : builtIn;
  return (
    <div>
      <label htmlFor={name} className={fieldLabelClass}>
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`Pick the ${label.toLowerCase()} colour`}
          value={shown.toLowerCase()}
          onChange={(e) => setValue(e.target.value)}
          className="h-9 w-11 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-1"
        />
        <input id={name} name={name} value={value} onChange={(e) => setValue(e.target.value.trim())} placeholder={builtIn.toUpperCase()} maxLength={7} className={fieldInputClass} />
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{help}</p>
    </div>
  );
}

/** The brand's words, contact details and colours. A blank field uses the built-in value shown in it. */
export function BrandingForm({ branding }: { branding: PlatformBranding }) {
  const [state, action, pending] = useActionState(updateBrandingAction, INITIAL);
  return (
    <form action={action} className="grid gap-6">
      <div className="grid gap-4 sm:grid-cols-2">
        {TEXT.map((f) => (
          <div key={f.key}>
            <label htmlFor={f.key} className={fieldLabelClass}>
              {f.label}
            </label>
            <input id={f.key} name={f.key} type={f.type ?? "text"} maxLength={f.max} defaultValue={branding[f.key] ?? ""} placeholder={f.builtIn} className={fieldInputClass} />
            {f.help ? <p className="mt-1 text-xs text-muted-foreground">{f.help}</p> : null}
          </div>
        ))}
      </div>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-foreground">Colours</legend>
        {COLORS.map((c) => (
          <ColorField key={c.key} name={c.key} label={c.label} builtIn={c.builtIn} help={c.help} initial={branding[c.key]} />
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        {state.message ? (
          <p role={state.ok ? "status" : "alert"} className={cn("text-xs", state.ok ? "text-success" : "text-destructive")}>
            {state.message}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">Leave a field empty to use the built-in value.</p>
        )}
      </div>
    </form>
  );
}
