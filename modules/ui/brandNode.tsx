import { BrandText } from "./BrandContext";

/**
 * A shared component's text prop, shown with the configured product name
 * when it was written with the built-in one ("WonderID"). Other values
 * pass through untouched, so this costs nothing where the name is absent.
 * Works in server and client components alike.
 */
export function brandNode<T extends React.ReactNode>(value: T): T | React.ReactElement {
  return typeof value === "string" && value.includes("WonderID") ? <BrandText>{value}</BrandText> : value;
}
