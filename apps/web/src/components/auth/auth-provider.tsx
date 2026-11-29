"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import type { Session, User } from "@supabase/supabase-js";
import { getSupabaseBrowserClient } from "../../infrastructure/auth/supabase-browser";

export type AuthStatus =
  "loading" | "signed-in" | "signed-out" | "unconfigured";

type AuthState = Readonly<{
  status: AuthStatus;
  session: Session | null;
}>;

const AuthContext = createContext<AuthState>({
  status: "loading",
  session: null,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    status: "loading",
    session: null,
  });

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setState({ status: "unconfigured", session: null });
      return;
    }
    let active = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setState({
        status: data.session ? "signed-in" : "signed-out",
        session: data.session,
      });
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setState({ status: session ? "signed-in" : "signed-out", session });
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  return useContext(AuthContext);
}

/**
 * Returns the session for protected screens and sends visitors without one to
 * the login screen, preserving the page they tried to open.
 */
export function useRequiredSession(): Session | null {
  const { status, session } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === "signed-out" || status === "unconfigured") {
      const search = window.location.search;
      router.replace(
        `/login?next=${encodeURIComponent(`${pathname}${search}`)}`,
      );
    }
  }, [pathname, router, status]);

  return status === "signed-in" ? session : null;
}

export async function signOut() {
  await getSupabaseBrowserClient()?.auth.signOut();
}

function metadataString(user: User, key: string): string {
  const value = user.user_metadata?.[key];
  return typeof value === "string" ? value.trim() : "";
}

export function githubAvatarUrl(user: User): string | undefined {
  const identity = user.identities?.find(
    ({ provider }) => provider === "github",
  );
  const metadata =
    user.app_metadata.provider === "github" ? user.user_metadata : undefined;
  const profile = identity?.identity_data;
  const avatarId = [profile?.avatar_url, metadata?.avatar_url]
    .map((value: unknown) =>
      typeof value === "string"
        ? value.match(
            /^https:\/\/avatars\.githubusercontent\.com\/u\/([1-9]\d{0,19})(?:\?|$)/,
          )?.[1]
        : undefined,
    )
    .find(Boolean);
  const githubId = [
    avatarId,
    profile?.provider_id,
    identity?.id,
    metadata?.provider_id,
  ].find(
    (value: unknown): value is string =>
      typeof value === "string" && /^[1-9]\d{0,19}$/.test(value),
  );
  return githubId
    ? `https://avatars.githubusercontent.com/u/${githubId}?s=80`
    : undefined;
}

export function displayName(user: User | undefined | null): string {
  if (!user) return "";
  const name =
    metadataString(user, "full_name") ||
    metadataString(user, "name") ||
    metadataString(user, "user_name");
  if (name) return name;
  const local = (user.email ?? "").split("@")[0] ?? "";
  return local ? local.charAt(0).toUpperCase() + local.slice(1) : "Você";
}

export function firstName(user: User | undefined | null): string {
  return displayName(user).split(/\s+/)[0] ?? "";
}

export function initials(user: User | undefined | null): string {
  const words = displayName(user)
    .split(/[\s._-]+/)
    .filter(Boolean);
  const letters =
    words.length > 1
      ? `${words[0]!.charAt(0)}${words[words.length - 1]!.charAt(0)}`
      : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase() || "IA";
}
