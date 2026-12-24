import type { Instrumentation } from "next";

/**
 * Crash alerts by email (ticket HUB-03): every request that crashes on the
 * server (a page, a route handler, a server action or the proxy) is passed to
 * reportCrash(), which emails the platform administrators once per distinct
 * crash per day, in production only. Errors in the browser are not seen here.
 */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportCrash } = await import("@/modules/operations/service");
  await reportCrash(err, { routePath: context.routePath, routeType: context.routeType, method: request.method });
};
