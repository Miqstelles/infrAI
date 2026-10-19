"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { typingDelay } from "../../lib/chat-opening";

/** Holds a scripted reply back for a moment, so it reads like it was typed. */
export function useTyping() {
  const [typing, setTyping] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const stop = useCallback(() => {
    window.clearTimeout(timer.current);
    setTyping(false);
  }, []);

  const type = useCallback((reply: string) => {
    window.clearTimeout(timer.current);
    setTyping(true);
    timer.current = window.setTimeout(
      () => setTyping(false),
      typingDelay(reply),
    );
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return { typing, type, stop };
}
