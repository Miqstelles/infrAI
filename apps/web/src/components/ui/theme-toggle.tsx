"use client";

import { Moon, Sun } from "lucide-react";
import { toggleTheme, useTheme } from "./theme";

export function ThemeToggle({ size = "md" }: { size?: "md" | "sm" }) {
  const theme = useTheme();
  const label = theme === "dark" ? "Usar tema claro" : "Usar tema escuro";
  return (
    <button
      type="button"
      className={size === "sm" ? "icon-btn icon-btn-sm" : "icon-btn"}
      onClick={toggleTheme}
      title="Alternar tema"
      aria-label={label}
    >
      {theme === "dark" ? (
        <Sun size={16} aria-hidden="true" />
      ) : (
        <Moon size={16} aria-hidden="true" />
      )}
    </button>
  );
}
