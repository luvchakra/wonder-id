import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Bot,
  ClipboardCheck,
  Cpu,
  FileLock2,
  Handshake,
  History,
  Inbox,
  KeyRound,
  Lock,
  Mail,
  Network,
  ServerCog,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  Users,
} from "lucide-react";
import { BrowserFrame, FreeUntilNotice, LinkButton, WonderIDLogo, PhoneFrame } from "@/modules/ui";
import directoryDesktopDark from "@/assets/product/directory-desktop-dark.png";
import directoryDesktopLight from "@/assets/product/directory-desktop-light.png";
import identitiesDesktopDark from "@/assets/product/identities-desktop-dark.png";
import identitiesDesktopLight from "@/assets/product/identities-desktop-light.png";
import identitiesMobileDark from "@/assets/product/identities-mobile-dark.png";
import identitiesMobileLight from "@/assets/product/identities-mobile-light.png";
import policiesDesktopDark from "@/assets/product/policies-desktop-dark.png";
import policiesDesktopLight from "@/assets/product/policies-desktop-light.png";
import rolesDesktopDark from "@/assets/product/roles-desktop-dark.png";
import rolesDesktopLight from "@/assets/product/roles-desktop-light.png";
import usersDesktopDark from "@/assets/product/users-desktop-dark.png";
import usersDesktopLight from "@/assets/product/users-desktop-light.png";
import { PLAN_DEFAULTS } from "@/modules/platform-admin/service";
import { listPublicPrices } from "@/modules/billing/service";
import { Pricing, type PublicPrice } from "./Pricing";
import { FREE_UNTIL_LABEL, isFreePeriod } from "@/modules/billing/freePeriod";
import { getAccessGate } from "@/lib/auth/accessGate";
import { SignUpLink } from "./SignUpLink";
import { listCareerJobs } from "@/modules/careers/wonderjobs";
import { JobList } from "@/app/careers/JobList";
import { BrandName } from "@/modules/ui/BrandContext";
import { brandNode } from "@/modules/ui/brandNode";
import { withBrandName } from "@/modules/ui/brandResolve";
import { getBrand } from "@/modules/platform-admin/brandSettings";

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBrand();
  return {
    title: { absolute: `${brand.name} · Identity governance for people, partners, machines and AI agents` },
    // The one page search engines may index (app/robots.ts); the root layout
    // marks every other page noindex.
    robots: { index: true, follow: true },
    description: withBrandName(
      "WonderID shows every person, partner, service account and AI agent that can reach your systems, who is responsible for each, and whether their access still makes sense. Requests, approvals, access reviews, risk alerts and a privileged password vault, with privacy tools and audit evidence built in.",
      brand,
    ),
  };
}

/**
 * Prices come from the billing catalogue (listPublicPrices) and are re-read
 * at most hourly, so a price a platform administrator changes reaches this
 * page within the hour without a deploy.
 */
export const revalidate = 3600;

/**
 * EXPERIENCE-P0-14 — the public landing page. Served at `/` for signed-out
 * visitors via a rewrite in proxy.ts, so the marketing page and the
 * authenticated Overview can share the root path without colliding as two
 * route-group `page.tsx` files.
 *
 * Copy rules (owner, 2026-12-27): compact, plain language, about the value to
 * the people who use it; not technical and not a sales pitch. Every claim maps
 * to something that works in production today (no sign-in providers that are
 * switched off, email notifications or AI summaries while those are off), names no
 * vendors, and describes control mappings as evidence for auditors, never as
 * a certification (CLAUDE.md §10 item 10; tests/architecture/landing-claims).
 *
 * Built from the locked design system's tokens and `modules/ui` primitives
 * (docs/design/UI-UX-DESIGN-RULES.md §5).
 */

const IDENTITY_TYPES = [
  {
    icon: UserRound,
    kind: "Human",
    title: "Workforce",
    examples: "Employees · contractors · interns",
    body: "Brought in from your HR and directory systems. Joiners get the right access, movers lose what they no longer need, and leavers are removed everywhere.",
  },
  {
    icon: Handshake,
    kind: "Human",
    title: "External identities",
    examples: "Partners · vendors · customers",
    body: "Each one has an internal person responsible for it, and is reviewed like an employee, so access ends when the relationship does.",
  },
  {
    icon: ServerCog,
    kind: "Non-human",
    title: "Machine identities",
    examples: "Service accounts · workloads · API keys",
    body: "Linked to the application they run, given an owner, and flagged when nobody owns them or they have gone unused.",
  },
  {
    icon: Bot,
    kind: "Non-human",
    title: "AI agents",
    examples: "Agents · copilots · tools",
    body: "Each agent has an approved job: what it may use and do. You see what it actually does, and can stop it in one step.",
  },
] as const;

/** What people get from the product; each one is a working area of the app. */
const BENEFITS = [
  {
    icon: Users,
    title: "Know who and what has access",
    body: "One list of people, partners, service accounts and AI agents from the systems you already run, each with a person responsible for it.",
  },
  {
    icon: Inbox,
    title: "Access that is asked for and approved",
    body: "People request what they need from a catalog. The right people approve it, nobody approves their own request, and access can end on a set date.",
  },
  {
    icon: ClipboardCheck,
    title: "Access reviews without spreadsheets",
    body: "Each reviewer gets exactly what to check. Every keep or remove decision is saved with what the reviewer saw at the time.",
  },
  {
    icon: ShieldAlert,
    title: "Risky access caught early",
    body: "Accounts left behind by leavers, service accounts nobody owns and access beyond what someone needs are flagged with the reason and a suggested fix.",
  },
  {
    icon: KeyRound,
    title: "Privileged passwords under control",
    body: "Keep admin passwords in an encrypted vault. Someone sees one only after another person approves, for a short time, and every use is recorded.",
  },
  {
    icon: History,
    title: "Audit evidence on hand",
    body: "Every change, approval and review is recorded in a trail nobody can quietly edit, ready to export when your auditors ask.",
  },
] as const;

const TRUST = [
  {
    icon: Lock,
    title: "Your data stays yours",
    body: "Each organization's records are kept apart by the database itself, on every read and write.",
  },
  {
    icon: Cpu,
    title: "People decide, not AI",
    body: "Access decisions, risk scores and fixes follow rules you can read. Important changes wait for a person to approve them.",
  },
  {
    icon: Network,
    title: "Read-only until you say so",
    body: "Connections start by reading. Nothing is changed in your systems unless you allow it and someone approves.",
  },
  {
    icon: KeyRound,
    title: "Secrets kept secret",
    body: "Passwords and keys are encrypted and never shown in the browser or written to logs.",
  },
  {
    icon: ShieldCheck,
    title: "Secure sign-in",
    body: "Sign in with email or Google, add an authenticator app, and sign out of every device at once.",
  },
  {
    icon: FileLock2,
    title: "Privacy built in",
    body: "Handle GDPR and India DPDP requests within their deadlines, record consent, and track breaches against the legal clocks.",
  },
] as const;

/**
 * Hero compliance chips. Each one names something the product does, so none
 * reads as a certification or attestation WonderID holds (CLAUDE.md §10 #10).
 */
const COMPLIANCE_HIGHLIGHTS = [
  "GDPR and DPDP privacy tools",
  "SOX, SOC 2 and ISO 27001 evidence",
  "Tamper-evident audit trail",
] as const;

const AGENT_VIEW = [
  {
    key: "Approved (SHOULD)",
    tone: "text-info",
    dot: "bg-info",
    q: "What it is meant to do",
    value: "Finance reports · read only",
  },
  {
    key: "Effective Access (CAN)",
    tone: "text-warning",
    dot: "bg-warning",
    q: "What its access allows",
    value: "Finance data · customer database",
  },
  {
    key: "Observed (DID)",
    tone: "text-destructive",
    dot: "bg-destructive",
    q: "What it actually did",
    value: "Read the customer database at 03:14",
  },
] as const;

const STEPS = [
  {
    n: "01",
    title: "Connect what you already use",
    body: "Bring in people from HR and your directory, and accounts and access from your applications. Nothing is changed in them.",
  },
  {
    n: "02",
    title: "Give everything an owner",
    body: "Every person, partner, service account and AI agent gets someone responsible for it, and every agent an approved job.",
  },
  {
    n: "03",
    title: "Review and fix",
    body: "Run access reviews, act on risk alerts and approve fixes. WonderID keeps the record of who decided what.",
  },
] as const;

const PRODUCT_SHOTS = [
  {
    light: directoryDesktopLight,
    dark: directoryDesktopDark,
    alt: "All identities in one table: people, external partners, AI agents and a privileged service account, each with its type, status, owner and department.",
    title: "Every identity, one directory",
    body: "People, partners, service accounts and AI agents side by side, each with a status and an owner.",
  },
  {
    light: usersDesktopLight,
    dark: usersDesktopDark,
    alt: "The Users screen: four people with their job titles, roles, status and last activity, filterable by status, role and group.",
    title: "People and their roles",
    body: "Invite, suspend and remove people. Each person's page shows every permission they hold and where it comes from.",
  },
  {
    light: rolesDesktopLight,
    dark: rolesDesktopDark,
    alt: "The Roles screen: a custom Finance Reviewer role above fifteen system roles, each with its permission and holder counts.",
    title: "Roles you can reason about",
    body: "Ready-made roles for common jobs, or build your own. Assignments can be limited in scope and time.",
  },
  {
    light: policiesDesktopLight,
    dark: policiesDesktopDark,
    alt: "The Authorization policies screen with a policy denying agent deletion in production.",
    title: "Policies that override any role",
    body: "Block an action, or require approval for it, everywhere or in one environment, with an emergency exception.",
  },
] as const;

function GridBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 -z-10 [mask-image:radial-gradient(70%_60%_at_50%_0%,black,transparent)]"
      style={{
        backgroundImage:
          "linear-gradient(to right, var(--border) 1px, transparent 1px), linear-gradient(to bottom, var(--border) 1px, transparent 1px)",
        backgroundSize: "56px 56px",
      }}
    />
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="font-mono text-xs font-medium uppercase tracking-[0.18em] text-primary">{children}</p>
  );
}

function SectionHead({ label, title, children }: { label: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="max-w-2xl">
      <SectionLabel>{label}</SectionLabel>
      <h2 className="mt-3 text-2xl font-semibold tracking-[-0.02em] text-foreground sm:text-3xl">{title}</h2>
      {children ? <p className="mt-4 text-base leading-relaxed text-muted-foreground">{children}</p> : null}
    </div>
  );
}

async function loadPrices(): Promise<PublicPrice[] | null> {
  try {
    return (await listPublicPrices()).map(({ plan, interval, currency, unitAmount, taxBehavior }) => ({ plan, interval, currency, unitAmount, taxBehavior }));
  } catch (err) {
    // No catalogue, no numbers: the section then says "contact us" rather than guessing.
    console.error("landing: price catalogue unavailable:", err instanceof Error ? err.message : err);
    return null;
  }
}

export default async function WelcomePage() {
  const freePeriod = isFreePeriod();
  const [prices, jobs, brand, gate] = await Promise.all([freePeriod ? Promise.resolve(null) : loadPrices(), listCareerJobs(), getBrand(), getAccessGate()]);
  const signUpSoon = !gate.signUpOpen;
  // Careers shows here only when there are open positions; /careers explains
  // an unavailable or empty list itself.
  const openJobs = jobs.state === "ok" && jobs.data.length > 0;
  return (
    <>
      {/* ---------------------------------------------------------- hero */}
      <section className="relative overflow-hidden border-b border-border">
        <GridBackdrop />
        <div className="mx-auto max-w-5xl px-4 pb-20 pt-16 text-center sm:px-6 sm:pb-24 sm:pt-24">
          <SectionLabel>Identity governance</SectionLabel>

          <h1 className="mx-auto mt-5 max-w-4xl text-balance text-[2.25rem] font-semibold leading-[1.05] tracking-[-0.03em] text-foreground sm:text-5xl lg:text-6xl">
            Govern every identity.{" "}
            <span className="block text-primary">Verify every access.</span>
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-pretty text-base leading-relaxed text-muted-foreground sm:text-lg">
            <BrandName /> shows every person, partner, service account and AI agent that can reach
            your systems, who is responsible for each, and whether their access still makes sense.
            Fix what doesn&rsquo;t, and keep a record your auditors can trust.
          </p>

          <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <SignUpLink comingSoon={signUpSoon} size="lg" className="w-full rounded-full px-7 sm:w-auto">
              Get started
            </SignUpLink>
            <LinkButton
              href="/sign-in"
              size="lg"
              variant="outline"
              className="w-full rounded-full px-7 sm:w-auto"
            >
              Sign in
            </LinkButton>
          </div>

          {signUpSoon ? (
            <p className="mt-4 text-sm">
              <Link href="/sign-up" className="font-medium text-primary hover:underline">
                Join the waitlist
              </Link>
            </p>
          ) : null}

          <p className="mt-6 text-sm text-muted-foreground">
            Starts read-only. Your sign-in, HR and directory systems stay in charge of what they own.
          </p>

          <ul aria-label="Identities governed" className="mx-auto mt-8 flex max-w-3xl flex-wrap justify-center gap-2">
            {IDENTITY_TYPES.map(({ icon: Icon, title, kind }) => (
              <li key={title} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-foreground">
                <Icon className="size-3.5 text-primary" aria-hidden="true" />
                {title}
                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">{kind}</span>
              </li>
            ))}
          </ul>

          <ul aria-label="Compliance capabilities" className="mx-auto mt-3 flex max-w-3xl flex-wrap justify-center gap-2">
            {COMPLIANCE_HIGHLIGHTS.map((label) => (
              <li key={label} className="rounded-full border border-border bg-card px-3 py-1 font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                {label}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ------------------------------------------------ product shot */}
      <section className="relative border-b border-border bg-card/40">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="relative -mt-10 pb-16 sm:-mt-14 sm:pb-20">
            <BrowserFrame
              light={identitiesDesktopLight}
              dark={identitiesDesktopDark}
              alt="The WonderID Identities overview for Northwind Financial: 21 identities — 11 people, 2 external, 3 machine identities and 5 AI agents — with accountability gaps and machine identities by kind."
              priority
              sizes="(min-width: 1280px) 1100px, 100vw"
            />
            {/* The phone tucks into the corner on large screens and sits
                beneath the browser on small ones, so neither is ever cropped. */}
            <div className="mt-6 flex justify-center lg:mt-0 lg:absolute lg:-bottom-4 lg:-right-6 lg:block">
              <PhoneFrame
                light={identitiesMobileLight}
                dark={identitiesMobileDark}
                alt="The same Identities overview on a phone, with the identity counts stacked two across."
                className="w-40 sm:w-48 lg:w-[220px]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------ benefits */}
      <section id="benefits" className="border-b border-border">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <SectionHead label="What you get" title="Less time chasing access. More confidence in it.">
            The questions your security team and auditors ask, answered in one place.
          </SectionHead>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {BENEFITS.map(({ icon: Icon, title, body }) => (
              <div key={title} className="rounded-xl border border-border bg-card p-5 shadow-[var(--shadow-sm)]">
                <span className="inline-flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                  <Icon className="size-[18px]" aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-base font-semibold text-foreground">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------- human and non-human identities */}
      <section id="identities" className="border-b border-border bg-card/40">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <SectionHead label="Every kind of identity" title="People and machines, governed the same way.">
            Service accounts and AI agents now hold as much access as people. They get the same
            owners, approvals, reviews and records, so you don&rsquo;t need a separate tool for each.
          </SectionHead>

          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {IDENTITY_TYPES.map(({ icon: Icon, kind, title, examples, body }) => (
              <div key={title} className="flex flex-col rounded-xl border border-border bg-card p-5 shadow-[var(--shadow-sm)]">
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                    <Icon className="size-[18px]" aria-hidden="true" />
                  </span>
                  <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    {kind}
                  </span>
                </div>
                <h3 className="mt-4 text-base font-semibold text-foreground">{title}</h3>
                <p className="mt-1 font-mono text-[11px] text-primary">{examples}</p>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------- SHOULD / CAN / DID */}
      <section id="agents" className="border-b border-border">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <SectionHead label="AI agents" title="Keep AI agents to the job you gave them.">
            For each agent, <BrandName /> puts three answers side by side. When they disagree, you
            get an alert with the evidence and a suggested fix, and a person decides.
          </SectionHead>

          <div className="mt-10 grid gap-px overflow-hidden rounded-xl border border-border bg-border md:grid-cols-3">
            {AGENT_VIEW.map((col) => (
              <div key={col.key} className="flex flex-col bg-card p-6">
                <div className="flex items-center gap-2">
                  <span className={`size-1.5 rounded-full ${col.dot}`} aria-hidden="true" />
                  <span className={`font-mono text-xs font-semibold uppercase tracking-[0.18em] ${col.tone}`}>
                    {col.key}
                  </span>
                </div>
                <p className="mt-3 text-base font-medium text-foreground">{col.q}</p>
                <p className="mt-4 break-words rounded-md border border-border bg-muted/60 px-3 py-2 font-mono text-xs leading-relaxed text-muted-foreground">
                  {col.value}
                </p>
              </div>
            ))}
          </div>

          <p className="mt-6 max-w-3xl border-l-2 border-destructive/40 pl-4 text-base leading-relaxed text-foreground">
            Here the agent could reach customer data it was never approved for, and used it.{" "}
            <BrandName /> flags it as critical and recommends removing that access. For agents that
            send their actions through <BrandName />, you can block anything unapproved, or stop the
            agent in one step.
          </p>
        </div>
      </section>

      {/* --------------------------------------------- inside the product */}
      <section id="product" className="border-b border-border bg-card/40">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <SectionHead label="Inside the product" title="Clear screens for the people who answer for access." />
          <div className="mt-10 grid gap-x-8 gap-y-12 lg:grid-cols-2">
            {PRODUCT_SHOTS.map((shot) => (
              <div key={shot.title}>
                <BrowserFrame light={shot.light} dark={shot.dark} alt={shot.alt} sizes="(min-width: 1024px) 50vw, 100vw" />
                <h3 className="mt-5 text-base font-semibold text-foreground">{shot.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{brandNode(shot.body)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------- security & privacy */}
      <section id="trust" className="border-b border-border">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <SectionHead label="Security and privacy" title="Built to be trusted with who can reach what." />

          <div className="mt-10 grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
            {TRUST.map(({ icon: Icon, title, body }) => (
              <div key={title} className="bg-card p-6">
                <Icon className="size-5 text-primary" aria-hidden="true" />
                <h3 className="mt-3 text-base font-semibold text-foreground">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
              </div>
            ))}
          </div>

          <p className="mt-6 max-w-3xl text-sm leading-relaxed text-muted-foreground">
            Reviews, approvals and audit records can be mapped to frameworks such as SOX, SOC 2,
            ISO/IEC 27001 and NIST. These are frameworks you report on, not certifications or attestations
            that <BrandName /> holds; your auditors decide compliance.
          </p>
        </div>
      </section>

      {/* ----------------------------------------------------- how it works */}
      <section id="how-it-works" className="border-b border-border bg-card/40">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <SectionHead label="How it works" title="Three steps to access you can explain." />
          <ol className="mt-10 grid gap-px overflow-hidden rounded-xl border border-border bg-border md:grid-cols-3">
            {STEPS.map((step) => (
              <li key={step.n} className="bg-card p-6">
                <span className="font-mono text-xs font-semibold tracking-[0.18em] text-primary">{step.n}</span>
                <h3 className="mt-3 text-base font-semibold text-foreground">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{brandNode(step.body)}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* --------------------------------------------------------- pricing */}
      <section id="pricing" className="border-b border-border">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <SectionHead label="Pricing" title={freePeriod ? `Free until ${FREE_UNTIL_LABEL}.` : "Start free. Pay as you grow."}>
            {freePeriod
              ? "Use the whole product free while we gather feedback. Payment plans will be published after that."
              : "Every plan has the whole product. Choose by how many people, agents and integrations you govern, and how long you need to keep audit history."}
          </SectionHead>
          <Pricing prices={prices} limits={PLAN_DEFAULTS} freePeriod={freePeriod} signUpSoon={signUpSoon} />
        </div>
      </section>

      {/* --------------------------------------------------------- careers */}
      {/* Positions are posted in WonderWorks (modules/careers) and re-read at most every five minutes. */}
      {openJobs && (
        <section id="careers" className="scroll-mt-16 border-b border-border bg-card/40">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <SectionHead label="Careers" title="Open positions." />
              {jobs.data.length > 4 && (
                <Link href="/careers" className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary hover:underline">
                  All {jobs.data.length} positions <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              )}
            </div>
            <div className="mt-10">
              <JobList result={jobs} limit={4} />
            </div>
          </div>
        </section>
      )}

      {/* ----------------------------------------------------- closing CTA */}
      <section className="relative overflow-hidden">
        <GridBackdrop />
        <div className="mx-auto max-w-3xl px-4 py-20 text-center sm:px-6 sm:py-24">
          <ShieldCheck className="mx-auto size-8 text-primary" aria-hidden="true" />
          <h2 className="mt-5 text-balance text-2xl font-semibold tracking-[-0.02em] text-foreground sm:text-4xl">
            Know who and what has access, and whether it still should.
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-muted-foreground">
            Create your organization, invite your team and connect your first system.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <SignUpLink comingSoon={signUpSoon} size="lg" className="w-full rounded-full px-7 sm:w-auto">
              Get started
              <ArrowRight className="size-4" aria-hidden="true" />
            </SignUpLink>
            <LinkButton
              href="/sign-in"
              size="lg"
              variant="outline"
              className="w-full rounded-full px-7 sm:w-auto"
            >
              Sign in
            </LinkButton>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------- footer */}
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <WonderIDLogo size={26} />
          <p className="text-sm text-muted-foreground">Govern every identity. Verify every access.</p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm">
            <Link href="/sign-in" className="text-muted-foreground hover:text-foreground">
              Sign in
            </Link>
            {signUpSoon ? null : (
              <Link href="/sign-up" className="text-muted-foreground hover:text-foreground">
                Get started
              </Link>
            )}
            <Link href="/careers" className="text-muted-foreground hover:text-foreground">
              Careers
            </Link>
            <Link href="/terms" className="text-muted-foreground hover:text-foreground">
              Terms
            </Link>
            <Link href="/privacy" className="text-muted-foreground hover:text-foreground">
              Privacy
            </Link>
            {/* The address itself is deliberately never printed on the page —
                the mailto: link is the only place it lives, so it can't be
                scraped straight off the rendered HTML. */}
            <LinkButton
              href={`mailto:${brand.supportEmail}`}
              variant="outline"
              size="sm"
              className="rounded-full"
            >
              <Mail className="size-3.5" aria-hidden="true" />
              Email us
            </LinkButton>
          </div>
        </div>
        <FreeUntilNotice className="mx-auto max-w-6xl px-4 pb-6 sm:px-6" />
      </footer>
    </>
  );
}
