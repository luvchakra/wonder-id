import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/tenant/session";
import { ArrowUpRight } from "lucide-react";
import { GUIDE_CATEGORIES, GUIDE_SECTIONS, sectionsByCategory } from "@/modules/ui/help/content";
import { RELEASE_NOTES, type ReleaseNote } from "@/modules/ui/help/releaseNotes";
import { HelpAssistant } from "@/modules/ui/help/HelpAssistant";
import { BrandName } from "@/modules/ui/BrandContext";
import { getBrand } from "@/modules/platform-admin/brandSettings";
import { withBrandName } from "@/modules/ui/brandResolve";
import { brandNode } from "@/modules/ui/brandNode";

export async function generateMetadata() {
  const { name } = await getBrand();
  return { title: "Help", description: `User guide, FAQ and help assistant for ${name}.` };
}

/**
 * The user guide and FAQ, reachable from the account menu's "Get Help".
 *
 * Content lives in `modules/ui/help/content.ts` rather than in this page so
 * the help assistant retrieves against exactly what is rendered here — one
 * source, so an answer can never link to a section that isn't on the page.
 *
 * Needs a session (owner request, 2026-10-16), checked here as well as in
 * the layout: a client-side navigation can fetch the page without its
 * layout. No module permission: it is product documentation with no
 * customer data.
 */

/** "16 Oct 2026" from a section's YYYY-MM-DD date, independent of the server's time zone. */
function lastUpdated(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export default async function HelpPage() {
  const [user, brand] = await Promise.all([getSessionUser(), getBrand()]);
  if (!user) redirect("/sign-in?next=%2Fhelp");
  // The guide is written with the built-in name; show the configured one (Platform Admin › Branding).
  const t = (value: string) => withBrandName(value, brand);
  const faq = sectionsByCategory("FAQ");
  const guideCategories = GUIDE_CATEGORIES.filter((c) => c !== "FAQ");

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold tracking-[-0.01em] text-foreground">Get Help</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          How <BrandName /> governs people, applications, access and AI agents, how to set it up, and
          answers to the questions that come up most. Ask the assistant below, or browse the guide.
        </p>
      </header>

      <HelpAssistant />

      {/* Release notes (owner request, 2026-10-19): the latest release in full, earlier ones folded. */}
      <section aria-labelledby="release-notes" className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <h2 id="release-notes" className="scroll-mt-20 text-sm font-semibold text-foreground">
          Release notes
        </h2>
        {RELEASE_NOTES.length ? <Release note={RELEASE_NOTES[0]} /> : <p className="mt-2 text-sm text-muted-foreground">No releases yet.</p>}
        {RELEASE_NOTES.length > 1 ? (
          <details className="mt-4 border-t border-border pt-3">
            <summary className="cursor-pointer text-sm font-medium text-foreground">Earlier releases</summary>
            <div className="mt-3 space-y-5">
              {RELEASE_NOTES.slice(1).map((n) => (
                <Release key={n.id} note={n} />
              ))}
            </div>
          </details>
        ) : null}
      </section>

      <nav aria-label="Guide contents" className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <h2 className="text-sm font-semibold text-foreground">Contents</h2>
        <ul className="mt-3 grid gap-x-6 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
          <li className="min-w-0">
            <a href="#release-notes" className="flex items-baseline gap-2 text-sm text-muted-foreground hover:text-foreground">
              <span className="shrink-0 text-xs uppercase tracking-wide text-muted-foreground/70">News</span>
              <span className="truncate text-foreground">Release notes</span>
            </a>
          </li>
          {GUIDE_SECTIONS.map((s) => (
            <li key={s.id} className="min-w-0">
              <a
                href={`#${s.id}`}
                className="flex items-baseline gap-2 text-sm text-muted-foreground hover:text-foreground"
              >
                <span className="shrink-0 text-xs uppercase tracking-wide text-muted-foreground/70">
                  {s.category}
                </span>
                <span className="truncate text-foreground">{t(s.title)}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {guideCategories.map((category) => {
        const sections = sectionsByCategory(category);
        if (sections.length === 0) return null;
        return (
          <section key={category} className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {category}
            </h2>
            <div className="space-y-3">
              {sections.map((s) => (
                <article
                  key={s.id}
                  id={s.id}
                  className="scroll-mt-20 rounded-xl border border-border bg-card p-4 sm:p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-semibold text-foreground">{t(s.title)}</h3>
                    {s.href && (
                      <Link
                        href={s.href}
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        Open in app
                        <ArrowUpRight className="size-3.5" aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{t(s.summary)}</p>
                  <div className="mt-3 space-y-2">
                    {s.body.map((paragraph, i) => (
                      <p key={i} className="text-sm leading-relaxed text-foreground">
                        {t(paragraph)}
                      </p>
                    ))}
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground">Last updated {lastUpdated(s.updated)}</p>
                </article>
              ))}
            </div>
          </section>
        );
      })}

      <section className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Frequently asked
        </h2>
        <div className="space-y-3">
          {faq.map((s) => (
            <article
              key={s.id}
              id={s.id}
              className="scroll-mt-20 rounded-xl border border-border bg-card p-4 sm:p-5"
            >
              <h3 className="text-base font-semibold text-foreground">{t(s.title)}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{t(s.summary)}</p>
              <div className="mt-3 space-y-2">
                {s.body.map((paragraph, i) => (
                  <p key={i} className="text-sm leading-relaxed text-foreground">
                    {t(paragraph)}
                  </p>
                ))}
              </div>
              <p className="mt-3 text-xs text-muted-foreground">Last updated {lastUpdated(s.updated)}</p>
            </article>
          ))}
        </div>
      </section>

      {/* The one contact route the product already has: the landing page's
          "Email us" link. As there, the address is only in the mailto: href,
          never printed, so it can't be read straight off the page text. */}
      <section aria-labelledby="still-need-help" className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <h2 id="still-need-help" className="text-sm font-semibold text-foreground">
          Still need help?
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          For access, roles and sign-in questions, start with your organization&rsquo;s administrator. To reach the <BrandName /> team,{" "}
          <a href={`mailto:${brand.supportEmail}`} className="font-medium text-primary hover:underline">
            email the <BrandName /> team
          </a>
          , or send{" "}
          <Link href="/feedback?from=/help" className="font-medium text-primary hover:underline">
            feedback or a complaint
          </Link>
          .
        </p>
      </section>
    </div>
  );
}

/** One release: its date and live version, then each feature linked to the section that explains it. */
function Release({ note }: { note: ReleaseNote }) {
  return (
    <div id={note.id} className="mt-3 scroll-mt-20">
      <p className="text-sm font-medium text-foreground">
        {lastUpdated(note.date)} <span className="text-xs font-normal text-muted-foreground">· version {note.commit}</span>
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">{brandNode(note.summary)}</p>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {note.highlights.map((h) => (
          <li key={h.label} className="min-w-0">
            <a href={`#${h.section}`} className="text-sm font-medium text-primary hover:underline">
              {h.label}
            </a>
            <p className="mt-0.5 text-xs text-muted-foreground">{brandNode(h.note)}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
