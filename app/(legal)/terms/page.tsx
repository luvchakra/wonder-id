import type { Metadata } from "next";
import { LegalDocument, type LegalSection } from "../LegalDocument";

export const metadata: Metadata = {
  title: { absolute: "Terms of Service · WonderID" },
  description: "The terms that apply when you or your organization use WonderID.",
  robots: { index: true, follow: true },
  alternates: { canonical: "/terms" },
};

const TERMS_UPDATED = "24 December 2026";

const SECTIONS: LegalSection[] = [
  {
    id: "agreement",
    heading: "These terms",
    paragraphs: [
      "These terms are an agreement between WonderApps (\"we\", \"us\") and you, and the organization you use WonderID for (together, \"you\"). By creating an account or using WonderID you accept them. If you accept for an organization, you confirm you may bind it.",
      "If your organization has signed a separate agreement with us, that agreement wins where the two differ. Our Privacy Policy explains how we handle personal data and forms part of these terms.",
    ],
  },
  {
    id: "service",
    heading: "The service",
    paragraphs: [
      "WonderID is an identity governance and security service for people, external users, machine identities and AI agents. It reads from the systems you connect, shows who has what access and why, and helps you review, request, approve and remove access.",
      "WonderID is not an identity provider, a privileged access vault, a secrets vault or a security operations platform. Your identity provider, HR and directory systems remain the source of truth for what they own. WonderID gives you control mappings and evidence; it does not certify that you comply with any law or standard.",
      "We may improve and change the service. If we remove a feature you pay for in a way that materially reduces it, we will tell you in advance.",
    ],
  },
  {
    id: "accounts",
    heading: "Accounts and administrators",
    bullets: [
      "You must give accurate details, keep your sign-in credentials secret and tell us about any unauthorized use. You must be at least 18.",
      "Your organization's administrators decide who can join, what roles they have and what is connected. They can see and manage members' activity within the organization.",
      "You are responsible for what happens under your organization's accounts, including the access decisions your people approve in WonderID.",
    ],
  },
  {
    id: "your-data",
    heading: "Your data",
    paragraphs: [
      "You keep all rights in the data you or your connected systems put into WonderID. You give us the rights we need to host, process and display it to provide and secure the service, and for nothing else. We never use one organization's data for another organization or to train AI models.",
      "You confirm you have the right to connect your systems and to share the data you bring, including any notices and consents your people need. Connections are read-only unless you turn on changes for them, and changes to access that need approval run only after a person approves them.",
      "Export what you need before you close your organization; email us if you need help. After it closes we delete or pseudonymise your data under its retention settings, except what the law requires us to keep, such as audit records and invoices.",
    ],
  },
  {
    id: "ai",
    heading: "AI features",
    paragraphs: [
      "AI features draft summaries, answers and proposals. Their output is labelled, can be wrong, and is never by itself the decision to grant, remove or approve anything. Review it before you act on it.",
    ],
  },
  {
    id: "acceptable-use",
    heading: "Acceptable use",
    paragraphs: ["You must not:"],
    bullets: [
      "try to reach another organization's data, or test our security without our written permission (report issues as described in our security.txt);",
      "disrupt or overload the service, or get around its limits or access controls;",
      "copy, reverse engineer, scrape or resell the service, or use it to build a competing product;",
      "use it to break the law or anyone's rights, or connect systems you are not authorized to connect.",
    ],
  },
  {
    id: "fees",
    heading: "Plans, fees and taxes",
    bullets: [
      "The Free plan costs nothing and has the limits shown on our pricing. Paid plans are billed in advance, monthly or yearly, at the price shown when you buy, through Stripe or Razorpay.",
      "Prices state whether they include tax. We add the taxes the law requires, such as GST, and issue tax invoices.",
      "Subscriptions renew until cancelled. Cancelling stops the next renewal; fees already paid are not refunded unless the law or a separate agreement says so.",
      "If payment fails, we may suspend paid features after telling you.",
    ],
  },
  {
    id: "suspension",
    heading: "Suspension and ending",
    paragraphs: [
      "You can stop using WonderID and close your organization at any time. We may suspend or end access if you seriously breach these terms, fail to pay, or if the law requires it. Where we can, we will warn you first and give you time to fix the problem and export your data.",
    ],
  },
  {
    id: "confidentiality",
    heading: "Confidentiality and security",
    paragraphs: [
      "Each of us will keep the other's non-public information confidential and use it only for this agreement. We protect your data with the measures described in our Privacy Policy, including separating each organization's data, encrypting secrets and keeping a tamper-evident audit trail.",
    ],
  },
  {
    id: "warranties",
    heading: "Warranties and liability",
    paragraphs: [
      "We will provide the service with reasonable skill and care. Otherwise, to the extent the law allows, it is provided \"as is\", without other warranties, including fitness for a particular purpose.",
      "To the extent the law allows, neither of us is liable for indirect or consequential loss, or loss of profits, revenue or data, and each party's total liability under these terms is limited to the fees you paid us in the 12 months before the claim. These limits do not apply to fraud, to liability that cannot be limited by law, or to your payment obligations.",
    ],
  },
  {
    id: "changes",
    heading: "Changes to these terms",
    paragraphs: [
      "We may update these terms and will change the date at the top. For significant changes we will tell account holders by email or in the app at least 30 days before they take effect. If you keep using WonderID after that, the new terms apply.",
    ],
  },
  {
    id: "law",
    heading: "Governing law",
    paragraphs: [
      "These terms are governed by the laws of India. Before going to court, we will each try in good faith to settle a dispute by talking to each other.",
    ],
  },
];

export default function TermsPage() {
  return (
    <LegalDocument
      title="Terms of Service"
      updated={TERMS_UPDATED}
      intro="These terms set out how you and your organization may use WonderID, and what each of us is responsible for."
      sections={SECTIONS}
      other={{ href: "/privacy", label: "Privacy Policy" }}
    />
  );
}
