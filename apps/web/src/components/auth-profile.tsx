"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Session } from "@supabase/supabase-js";
import { LogIn, LogOut } from "lucide-react";
import { getSupabaseBrowserClient } from "../infrastructure/auth/supabase-browser";

function getInitials(email: string): string {
  return email.slice(0, 2).toUpperCase();
}

export function AuthProfile() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const email = session?.user.email ?? "";
  const label = useMemo(() => email.split("@")[0] || "Workspace", [email]);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setReady(true);
      return;
    }

    let active = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setReady(true);
    });

    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      setReady(true);
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  if (!ready) {
    return (
      <div
        className="profile-chip profile-loading"
        aria-label="Verificando sessão"
      />
    );
  }

  if (!session) {
    return (
      <Link className="profile-chip profile-login" href="/login">
        <span className="profile-avatar" aria-hidden="true">
          <LogIn size={15} />
        </span>
        <span>
          <strong>Entrar</strong>
          <small>Acessar seu workspace</small>
        </span>
      </Link>
    );
  }

  async function signOut() {
    await getSupabaseBrowserClient()?.auth.signOut();
  }

  return (
    <div className="profile-chip">
      <span className="profile-avatar" aria-hidden="true">
        {getInitials(email)}
      </span>
      <span>
        <strong>{label}</strong>
        <small>{email}</small>
      </span>
      <button type="button" onClick={signOut} aria-label="Sair da conta">
        <LogOut size={14} />
      </button>
    </div>
  );
}
