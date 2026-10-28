"use client";
import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "./api-client";
import { getSupabaseBrowserClient } from "../auth/supabase-browser";
import { resourceForScope, type ApiResourceState } from "./api-resource-state";

export function useApiResource<T>(path: string, ownerId: string) {
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  const [state, setState] = useState<ApiResourceState<T>>({
    path,
    ownerId,
    data: null,
    error: "",
  });
  useEffect(() => {
    let active = true;
    let request: AbortController | undefined;
    const load = () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setState((current) => ({
        ...resourceForScope(current, path, ownerId),
        error: "",
      }));
      void apiRequest<T>(path, { signal: controller.signal })
        .then((data) => {
          if (active && !controller.signal.aborted)
            setState({ path, ownerId, data, error: "" });
        })
        .catch((error: unknown) => {
          if (active && !controller.signal.aborted)
            setState((current) => ({
              ...resourceForScope(current, path, ownerId),
              error:
                error instanceof Error
                  ? error.message
                  : "Não foi possível carregar.",
            }));
        });
    };
    load();
    const supabase = getSupabaseBrowserClient();
    // supabase-js re-emits SIGNED_IN when the tab regains focus; only a
    // different user (or a sign-out) should clear the data.
    const subscription = supabase?.auth.onAuthStateChange((event, session) => {
      const nextUserId = session?.user.id ?? null;
      if (
        event === "SIGNED_OUT" ||
        (event === "SIGNED_IN" && nextUserId !== ownerId)
      ) {
        request?.abort();
        setState({ path, ownerId: nextUserId, data: null, error: "" });
      }
    });
    return () => {
      active = false;
      request?.abort();
      subscription?.data.subscription.unsubscribe();
    };
  }, [path, ownerId, revision]);
  return {
    ...resourceForScope(state, path, ownerId),
    reload,
  };
}
