import { readBrandAsset } from "@/modules/platform-admin/brandAssets";

// The logo and icon uploaded in Platform Admin › Branding (2026-12-25).
// Public, like the built-in artwork in public/brand/: the sign-in page and
// e-mails show them before anyone signs in, and proxy.ts skips /brand/.
// Only PNG, JPEG or WebP (checked on upload), sent with nosniff and a
// script-free CSP so a file can never run as a page. The ?v= version in
// every link changes on each upload, so caches can keep a copy.
export async function GET(_request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const asset = await readBrandAsset(kind);
  if (!asset) return new Response("Not found", { status: 404, headers: { "Cache-Control": "public, max-age=60" } });
  return new Response(new Uint8Array(asset.data), {
    headers: {
      "Content-Type": asset.contentType,
      "Content-Length": String(asset.data.length),
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "cross-origin",
    },
  });
}
