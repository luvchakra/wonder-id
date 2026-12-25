import Link from "next/link";
import { getBrand } from "@/modules/platform-admin/brandSettings";
import { DEFAULT_COMPANY_NAME, withBrandName, type Brand } from "@/modules/ui/brandResolve";

export type LegalSection = {
  /** Anchor id, so a section can be linked (`/privacy#cookies`). */
  id: string;
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
};

/** The contact address for legal and privacy questions; the same one security.txt and the landing page use. */
export const LEGAL_CONTACT = "connect@wonderapps.biz";

/** Legal text written with the built-in names, shown with the product and company names from Platform Admin › Branding. */
export function legalText(value: string, brand: Brand): string {
  const named = withBrandName(value, brand);
  return brand.companyName === DEFAULT_COMPANY_NAME ? named : named.replace(/\bWonderApps\b/g, () => brand.companyName);
}

/** A legal page's title and description, with the configured product name. */
export async function legalMetadata(title: string, description: string, path: string) {
  const brand = await getBrand();
  return {
    title: { absolute: `${title} · ${brand.name}` },
    description: legalText(description, brand),
    robots: { index: true, follow: true },
    alternates: { canonical: path },
  };
}

/**
 * One legal document (Terms or Privacy): a title, the date it last changed,
 * a contents list and numbered sections. Static, signed out, no tenant
 * context: it must render for anyone.
 */
export async function LegalDocument({
  title,
  updated,
  intro,
  sections,
  other,
}: {
  title: string;
  /** Human-readable date the text last changed, e.g. "24 December 2026". */
  updated: string;
  intro: string;
  sections: LegalSection[];
  /** The companion document, linked at the end. */
  other: { href: string; label: string };
}) {
  const brand = await getBrand();
  const t = (value: string) => legalText(value, brand);
  return (
    <section className="border-b border-border">
      <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 sm:py-20">
        <p className="font-mono text-xs font-medium uppercase tracking-[0.18em] text-primary">Legal</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-[-0.02em] text-foreground sm:text-4xl">{title}</h1>
        <p className="mt-3 text-sm text-muted-foreground">Last updated {updated}</p>
        <p className="mt-6 text-base leading-relaxed text-muted-foreground">{t(intro)}</p>

        <nav aria-label="Contents" className="mt-8 rounded-xl border border-border bg-card p-5">
          <ol className="grid gap-1.5 text-sm sm:grid-cols-2">
            {sections.map((s, i) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="text-muted-foreground hover:text-foreground hover:underline">
                  {i + 1}. {s.heading}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="mt-10 space-y-10">
          {sections.map((s, i) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`} className="scroll-mt-24">
              <h2 id={`${s.id}-h`} className="text-lg font-semibold text-foreground">
                {i + 1}. {s.heading}
              </h2>
              {s.paragraphs?.map((p) => (
                <p key={p} className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  {t(p)}
                </p>
              ))}
              {s.bullets ? (
                <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
                  {s.bullets.map((b) => (
                    <li key={b}>{t(b)}</li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}
        </div>

        <p className="mt-12 border-t border-border pt-6 text-sm text-muted-foreground">
          Questions:{" "}
          <a href={`mailto:${brand.supportEmail}`} className="font-medium text-primary hover:underline">
            email us
          </a>
          . See also the{" "}
          <Link href={other.href} className="font-medium text-primary hover:underline">
            {other.label}
          </Link>
          .
        </p>
      </div>
    </section>
  );
}
