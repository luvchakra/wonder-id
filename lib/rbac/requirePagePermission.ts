import "server-only";

import { redirect } from "next/navigation";
import { ApiError, type TenantContext } from "@/lib/shared/types/foundation";
import { requirePermission } from "./requirePermission";

/** Where a page sends a member who lacks its permission. */
export const NOT_ALLOWED_PATH = "/not-allowed";

/**
 * requirePermission() for a page. A member without the permission is sent to
 * a page that says so, instead of the page crashing into "Something went
 * wrong" (a 403 thrown from a Server Component). The refusal is still
 * audited by requirePermission(). Every other error, including 401, is
 * thrown on unchanged, so each page's own handling still applies.
 */
export async function requirePagePermission(permission: string): Promise<TenantContext> {
  try {
    return await requirePermission(permission);
  } catch (err) {
    if (err instanceof ApiError && err.status === 403 && err.code === "FORBIDDEN") redirect(NOT_ALLOWED_PATH);
    throw err;
  }
}
