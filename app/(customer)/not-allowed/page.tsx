import Link from "next/link";
import { EmptyState } from "@/modules/ui";

// A member opened a page their roles don't allow (lib/rbac/requirePagePermission.ts).
export const metadata = { title: "Not allowed" };

export default function NotAllowedPage() {
  return (
    <EmptyState
      title="You don't have access to that page"
      description="Your roles in this organization don't include it. An administrator can give you access."
      action={
        <Link href="/" className="text-sm text-primary hover:underline">
          Go to the home page
        </Link>
      }
    />
  );
}
