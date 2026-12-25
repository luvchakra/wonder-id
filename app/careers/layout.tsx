import type { Metadata } from "next";
import { MarketingChrome } from "@/app/welcome/MarketingChrome";
import { getBrand } from "@/modules/platform-admin/brandSettings";

export async function generateMetadata(): Promise<Metadata> {
  const { name } = await getBrand();
  return {
    title: { absolute: `Careers · ${name}` },
    description: `Open positions at ${name}: help govern every identity — people, partners, machines and AI agents.`,
    robots: { index: true, follow: true },
  };
}

/** WonderID's careers pages: public, signed out, in the landing page's frame. */
export default function CareersLayout({ children }: { children: React.ReactNode }) {
  return <MarketingChrome page="careers">{children}</MarketingChrome>;
}
