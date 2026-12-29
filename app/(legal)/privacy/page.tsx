import type { Metadata } from "next";
import { LegalDocument, legalMetadata, type LegalSection } from "../LegalDocument";
import { memberSourceSavingOn } from "@/lib/auth/memberSource";

export async function generateMetadata(): Promise<Metadata> {
  return legalMetadata("Privacy Policy", "How WonderID collects, uses, shares and protects personal data, and the rights you have over it.", "/privacy");
}

const PRIVACY_UPDATED = "29 December 2026";

/**
 * Every statement here describes what the product does today (see the audit
 * log entry of 2026-12-24): the processors are the ones the code calls, the
 * cookies are the ones the app sets, the rights deadlines are those in
 * modules/privacy/rules.ts. Change the text when the behaviour changes.
 */
const SECTIONS: LegalSection[] = [
  {
    id: "who-we-are",
    heading: "Who we are and our role",
    paragraphs: [
      "WonderID is an identity governance and security service operated by WonderApps (wonderapps.biz). This policy explains how we handle personal data when you visit our website, create an account, use the service, or apply for a job with us.",
      "For data an organization puts into WonderID about its own people, accounts and systems (its workforce, partners, service accounts and AI agents), that organization is the controller and we process the data on its behalf and on its instructions. If your employer or another organization uses WonderID and you have a question about that data, contact that organization first; we will help them answer you.",
      "For your WonderID account itself, our website, billing and job applications, we are the controller.",
    ],
  },
  {
    id: "data-we-collect",
    heading: "The data we collect",
    bullets: [
      "Account data: your email address, your name if you give it, your password (stored only as a hash by our authentication provider), and the organizations you belong to and your roles in them. If you sign in with Google, Microsoft or LinkedIn, we receive your name and email address from that provider.",
      "Security data: sign-in times, IP address, device and browser details, multi-factor authentication status and an audit trail of security-relevant actions, used to protect accounts and detect abuse.",
      "Organization data: what an organization connects or imports, such as identities, accounts, entitlements, access requests, reviews, AI-agent activity and the records of its connected systems. Connector credentials are encrypted and never shown back in full.",
      "Billing data: the billing contact, company name, address and tax number (such as a GSTIN) needed for invoices. Card and bank details are entered only on the payment provider's own page; we never see or store them.",
      "Job applications: what you send through our careers page, such as your name, contact details, CV and answers.",
      "Messages you send us, for example by email.",
      "Waitlist: if you join the waitlist while sign-up is closed, your email address and when you joined. We use it only to tell you when WonderID opens, and never share it. Email us to have it removed.",
      "Feedback and complaints: what you send through the Feedback / complaints form, an email address to answer you at, and your account if you're signed in.",
    ],
  },
  {
    id: "how-we-use",
    heading: "How we use it",
    bullets: [
      "To provide the service: sign you in, run the features your organization uses, and keep each organization's data separate.",
      "To keep it secure: rate limits, fraud and abuse prevention, audit records and investigating incidents.",
      "To bill organizations and meet tax and accounting duties.",
      "To send service emails, such as sign-in links, approvals, review reminders and security notices. We do not send marketing email without consent.",
      "To run our business: our own staff see a list of accounts on a private internal dashboard, with each account's name, email address, organization, role, plan, status, sign-in method, sign-up and last-seen dates, and usage counts.",
      "To answer feedback and complaints and fix what they report. Each message, without your name or email address, becomes a ticket in the WonderApps team's own support system, stored in India (Mumbai) and seen only by our team. An AI tool may read it to help fix the problem.",
      "To consider job applications.",
      "To meet legal obligations and to establish or defend legal claims.",
    ],
    paragraphs: [
      "We do not sell personal data, and we do not use one organization's data for another organization, for advertising, or to train AI models.",
    ],
  },
  {
    id: "legal-bases",
    heading: "Legal bases",
    paragraphs: [
      "Where the GDPR or UK GDPR applies, we rely on: performance of our contract with you or your organization; our legitimate interests in running and securing the service; compliance with legal obligations; and your consent where we ask for it, which you can withdraw at any time. Under India's Digital Personal Data Protection Act, 2023 we process personal data for the purposes described here with your consent or for the legitimate uses the Act allows.",
    ],
  },
  {
    id: "ai-features",
    heading: "AI features",
    paragraphs: [
      "Some features use a large language model to draft summaries, answers or proposals. When you use one, the text it needs is sent to the AI provider configured for your organization (OpenAI or Google Gemini). AI output is always labelled and is only a proposal: decisions about access, risk, policy and remediation are made by deterministic rules and by people, never by the model alone.",
    ],
  },
  {
    id: "sharing",
    heading: "Who we share it with",
    paragraphs: [
      "We share personal data only with service providers who process it for us under contract, with the organization you belong to, or when the law requires it. Our providers are:",
    ],
    bullets: [
      "Supabase: database and authentication, hosted in Singapore.",
      "Vercel: application hosting, with processing in Singapore.",
      "Resend: delivery of service emails.",
      "Stripe and Razorpay: payments, on their own hosted pages.",
      "OpenAI or Google: AI features, when used (see above).",
      "Google, Microsoft and LinkedIn: only if you choose to sign in with them.",
      "WonderWorks: our hiring system, for job applications.",
    ],
  },
  {
    id: "transfers",
    heading: "International transfers",
    paragraphs: [
      "Our main processing location is Singapore. Where personal data moves out of the European Economic Area, the United Kingdom or India, we rely on the safeguards the law requires, such as the European Commission's standard contractual clauses in our providers' terms.",
    ],
  },
  {
    id: "retention",
    heading: "How long we keep it",
    paragraphs: [
      "Each organization sets retention periods for its own data in WonderID, and deletion runs daily; a legal hold stops it. Audit records are kept for at least one year, as Indian law requires, and up to seven years where an organization's plan keeps audit evidence for financial audits. Invoices and payment records are kept as long as tax law requires. Account data is kept while you have an account and deleted or pseudonymised afterwards, unless the law requires us to keep it. Waitlist addresses are kept until you ask us to remove them. The ticket's copy of a feedback message or complaint is deleted after 12 months. Our own copy is deleted when you delete your account, or sooner if you ask us.",
    ],
  },
  {
    id: "security",
    heading: "Security",
    bullets: [
      "Every organization's data is separated in the database by row-level security, checked on every request.",
      "Connection credentials and other secrets are encrypted with AES-256-GCM and never sent to the browser.",
      "All traffic is encrypted in transit (HTTPS with HSTS).",
      "The audit trail is tamper-evident: each record is chained to the one before it.",
      "Consequential actions, such as granting or removing access, need a person's approval unless the organization has turned on an approved automatic path.",
      "To report a suspected vulnerability, email connect@wonderapps.biz. Please report it privately, don't test against other customers' data, and don't degrade the service.",
    ],
    paragraphs: [
      "No system is perfectly secure. If a breach affects your personal data, we will notify the authorities and you as the law requires.",
    ],
  },
  {
    id: "your-rights",
    heading: "Your rights",
    paragraphs: [
      "Depending on where you live, you can ask to access, correct, delete or receive a copy of your personal data, object to or restrict some processing, withdraw consent, and nominate someone to act for you. You will not be treated differently for using these rights.",
      "If you are a member of an organization on WonderID, open My Privacy in the app to download your data, withdraw consent or raise a request. Otherwise email us using the link at the end of this page. We verify your identity before releasing or deleting anything, and answer within the legal deadline: one month under the GDPR (extendable by two months for complex requests, and we will tell you), 90 days under the DPDP Act, and 45 days under the CCPA (extendable once by 45 days).",
      "You can also complain to your data protection authority, or in India to the Data Protection Board of India, though we would like the chance to help first.",
    ],
  },
  {
    id: "cookies",
    heading: "Cookies",
    paragraphs: [
      "We use only cookies the service needs: the sign-in session cookies, and one that remembers whether you collapsed the sidebar. Your light or dark theme choice is kept in your browser's local storage. We use no advertising or third-party analytics cookies, so there is nothing to opt out of.",
    ],
  },
  {
    id: "children",
    heading: "Children",
    paragraphs: ["WonderID is a business service and is not meant for anyone under 18. We do not knowingly collect children's data."],
  },
  {
    id: "changes",
    heading: "Changes and contact",
    paragraphs: [
      "We will update this page when our practices change and change the date at the top; for significant changes we will also tell account holders by email or in the app.",
      "For questions, requests or grievances about privacy, email us using the link below.",
    ],
  },
];

/**
 * ID-55: shown exactly when saving is on (MEMBER_SOURCE_SAVING), so the page
 * never says less than the product does. Wording from the WonderApps
 * member-source spec; each part is true of lib/auth/memberSource*.ts.
 */
const MEMBER_SOURCE_SENTENCE =
  "When you create an account, we save what kind of place you came from (such as a search engine, a social network or one of our own links), the name of that link and the first page you opened. We use this only to see which of our posts and pages help people find us. Until you join, it stays in your browser tab. We don't use a cookie for it, we don't save your IP address with it, and it is deleted with your account.";

function sections(): LegalSection[] {
  if (!memberSourceSavingOn()) return SECTIONS;
  return SECTIONS.map((s) => (s.id === "data-we-collect" ? { ...s, bullets: [...(s.bullets ?? []), MEMBER_SOURCE_SENTENCE] } : s));
}

export default function PrivacyPage() {
  return (
    <LegalDocument
      title="Privacy Policy"
      updated={PRIVACY_UPDATED}
      intro="This policy explains what personal data WonderID collects, why, who we share it with, how long we keep it, and the rights you have."
      sections={sections()}
      other={{ href: "/terms", label: "Terms of Service" }}
    />
  );
}
