import { Button, LinkButton } from "@/modules/ui";

type Props = { comingSoon: boolean; children: React.ReactNode; className?: string } & Pick<React.ComponentProps<typeof LinkButton>, "variant" | "size">;

/**
 * A "Get started" button on the public pages. While sign-up is "Coming soon"
 * (Platform admin › Sign-up and sign-in) it is a greyed-out button saying so.
 */
export function SignUpLink({ comingSoon, children, className, variant, size }: Props) {
  if (comingSoon) {
    return (
      <Button type="button" disabled variant={variant} size={size} className={className}>
        Coming soon
      </Button>
    );
  }
  return (
    <LinkButton href="/sign-up" variant={variant} size={size} className={className}>
      {children}
    </LinkButton>
  );
}
