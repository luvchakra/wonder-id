import { MarketingChrome } from "@/app/welcome/MarketingChrome";

/** WonderID's Terms of Service and Privacy Policy: public, signed out, in the landing page's frame. */
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return <MarketingChrome page="legal">{children}</MarketingChrome>;
}
