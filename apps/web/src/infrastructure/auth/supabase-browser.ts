import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let browserClient: SupabaseClient | undefined;

export function getSupabasePublicConfig(): {
  url: string;
  publishableKey: string;
} | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !publishableKey) return null;
  return { url, publishableKey };
}

export function getSupabaseBrowserClient(): SupabaseClient | null {
  const config = getSupabasePublicConfig();
  if (!config) return null;

  browserClient ??= createClient(config.url, config.publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });

  return browserClient;
}

/**
 * Reads the public Auth settings to know whether an OAuth provider is enabled,
 * so the interface never sends the user to a provider error page.
 */
export async function isOAuthProviderEnabled(
  provider: "github",
): Promise<boolean | null> {
  const config = getSupabasePublicConfig();
  if (!config) return null;
  try {
    const response = await fetch(
      `${config.url.replace(/\/$/, "")}/auth/v1/settings`,
      { headers: { apikey: config.publishableKey } },
    );
    if (!response.ok) return null;
    const settings = (await response.json()) as {
      external?: Record<string, boolean>;
    };
    return settings.external?.[provider] === true;
  } catch {
    return null;
  }
}
