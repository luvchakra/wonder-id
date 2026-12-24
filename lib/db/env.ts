function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(
      `Missing required environment variable: ${name}. Copy .env.local.example to .env.local and fill it in.`,
    );
  }
  return value;
}

export function getSupabaseUrl(): string {
  return required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL);
}

export function getSupabasePublishableKey(): string {
  return required(
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );
}

/**
 * Server-only. Throws if evaluated in a context bundled to the client.
 * `window` is never defined in Node/edge server runtimes, so this is a
 * reliable guard against accidental client-bundle inclusion.
 */
export function getSupabaseServiceRoleKey(): string {
  if (typeof window !== "undefined") {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY must never be read from client code.",
    );
  }
  return required(
    "SUPABASE_SERVICE_ROLE_KEY",
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
}

export function getSecretEncryptionKey(): string {
  if (typeof window !== "undefined") {
    throw new Error("SECRET_ENCRYPTION_KEY must never be read from client code.");
  }
  return required("SECRET_ENCRYPTION_KEY", process.env.SECRET_ENCRYPTION_KEY);
}

/**
 * PLATFORM-P0-05.2's platform-wide default OpenAI key. Deliberately does
 * NOT use `required()` — unlike the vars above, this one is legitimately
 * optional: a deployment may run BYOK-only, with every tenant supplying its
 * own key and no platform-wide fallback configured at all.
 */
/**
 * OPERATIONS-P0-02.1's email channel (resolved 2026-09-16: Resend). Both
 * deliberately optional, same shape as `getPlatformOpenAiApiKey()` — a
 * deployment may run in-app-only with neither set, degrading gracefully
 * rather than crashing.
 */
export function getResendApiKey(): string | null {
  if (typeof window !== "undefined") {
    throw new Error("RESEND_API_KEY must never be read from client code.");
  }
  return process.env.RESEND_API_KEY || null;
}

export function getResendFromEmail(): string | null {
  if (typeof window !== "undefined") {
    throw new Error("RESEND_FROM_EMAIL must never be read from client code.");
  }
  return process.env.RESEND_FROM_EMAIL || null;
}

export function getPlatformOpenAiApiKey(): string | null {
  if (typeof window !== "undefined") {
    throw new Error("PLATFORM_OPENAI_API_KEY must never be read from client code.");
  }
  return process.env.PLATFORM_OPENAI_API_KEY || null;
}

/**
 * Same deliberate optionality as `getPlatformOpenAiApiKey()` above — a
 * deployment may run BYOK-only for Gemini too, or not offer Gemini at all.
 */
export function getPlatformGeminiApiKey(): string | null {
  if (typeof window !== "undefined") {
    throw new Error("PLATFORM_GEMINI_API_KEY must never be read from client code.");
  }
  return process.env.PLATFORM_GEMINI_API_KEY || null;
}

/**
 * Non-throwing reads of the two public Supabase variables, for the one
 * caller that must survive their absence: proxy.ts runs before every
 * route, so a throw there turns a missing variable into a 500 on every
 * URL — including the public marketing page, which needs no database at
 * all. Application code keeps using the throwing getters above; a missing
 * variable should fail loudly where a real session is actually required.
 */
export function getOptionalSupabaseUrl(): string | null {
  return process.env.NEXT_PUBLIC_SUPABASE_URL || null;
}

export function getOptionalSupabasePublishableKey(): string | null {
  return process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || null;
}

/**
 * WonderID's own outgoing mail server (owner decision 2026-12-24: GoDaddy
 * email), used for an organization that has not set up its own. Host, user
 * name, password and From are required; port and security default to SSL on
 * 465. Server-only: the password never leaves the server.
 */
export function getPlatformSmtp(): { host: string; port: number; security: "ssl" | "starttls"; username: string; password: string; from: string } | null {
  if (typeof window !== "undefined") {
    throw new Error("PLATFORM_SMTP_* must never be read from client code.");
  }
  const host = process.env.PLATFORM_SMTP_HOST?.trim();
  const username = process.env.PLATFORM_SMTP_USERNAME?.trim();
  const password = process.env.PLATFORM_SMTP_PASSWORD;
  const from = process.env.PLATFORM_SMTP_FROM?.trim();
  if (!host || !username || !password || !from) return null;
  const security = process.env.PLATFORM_SMTP_SECURITY?.trim().toLowerCase() === "starttls" ? "starttls" : "ssl";
  const port = Number(process.env.PLATFORM_SMTP_PORT) || (security === "ssl" ? 465 : 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port, security, username, password, from };
}
