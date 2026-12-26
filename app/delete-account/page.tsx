import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/db/supabaseServer";
import { getAccountDeletionPlan } from "@/lib/auth/accountDeletion";
import { AuthShell, LinkButton } from "@/modules/ui";
import { DeleteAccountForm } from "./DeleteAccountForm";

export const metadata = { title: "Delete account" };
export const dynamic = "force-dynamic";

/**
 * Delete my account (owner request 2026-12-26). Reached from My privacy.
 * Says first what will happen, or why it can't yet; the action checks
 * everything again (lib/auth/accountDeletion.ts).
 */
export default async function DeleteAccountPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) redirect("/sign-in");

  const plan = await getAccountDeletionPlan(user.id);
  if (plan.blocker) {
    return (
      <AuthShell title="You can't delete your account yet" subtitle={plan.blocker.message} footer={null}>
        <LinkButton href="/" variant="outline" className="w-full">
          Back
        </LinkButton>
      </AuthShell>
    );
  }

  const hasPassword = (user.identities ?? []).some((i) => i.provider === "email");
  return (
    <AuthShell title="Delete your account" subtitle={`This deletes the sign-in account ${user.email}. It can't be undone.`} footer={null}>
      <DeleteAccountForm hasPassword={hasPassword} closes={plan.closes.map((c) => c.name)} />
    </AuthShell>
  );
}
