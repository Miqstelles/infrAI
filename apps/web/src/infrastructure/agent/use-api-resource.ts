"use client";
import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "./api-client";
import { getSupabaseBrowserClient } from "../auth/supabase-browser";

export function useApiResource<T>(path: string) {
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  const [state, setState] = useState<{
    path: string;
    data: T | null;
    error: string;
  }>({ path, data: null, error: "" });
  useEffect(() => {
    let active = true;
    let request: AbortController | undefined;
    const load = () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setState({ path, data: null, error: "" });
      void apiRequest<T>(path, { signal: controller.signal })
        .then((data) => {
          if (active && !controller.signal.aborted)
            setState({ path, data, error: "" });
        })
        .catch((error: unknown) => {
          if (active && !controller.signal.aborted)
            setState({
              path,
              data: null,
              error:
                error instanceof Error
                  ? error.message
                  : "Não foi possível carregar.",
            });
        });
    };
    load();
    const supabase = getSupabaseBrowserClient();
    // supabase-js re-emits SIGNED_IN when the tab regains focus; only a
    // different user (or a sign-out) should reload the data.
    let userId: string | null | undefined;
    void supabase?.auth.getSession().then(({ data }) => {
      userId ??= data.session?.user.id ?? null;
    });
    const subscription = supabase?.auth.onAuthStateChange((event, session) => {
      const nextUserId = session?.user.id ?? null;
      if (event === "SIGNED_IN" && nextUserId === userId) return;
      userId = nextUserId;
      if (event === "SIGNED_OUT" || event === "SIGNED_IN") {
        request?.abort();
        setState({ path, data: null, error: "" });
        queueMicrotask(() => {
          if (active) load();
        });
      }
    });
    return () => {
      active = false;
      request?.abort();
      subscription?.data.subscription.unsubscribe();
    };
  }, [path, revision]);
  return {
    ...(state.path === path ? state : { path, data: null, error: "" }),
    reload,
  };
}
