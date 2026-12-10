// Sun/moon button that switches between the dark (default) and light theme and remembers the choice.
// It reads the real <html> class after mounting, so its label never contradicts what is on screen.
"use client";

import { useEffect, useState } from "react";
import { THEME_STORAGE_KEY, nextTheme, toggleLabel, type Theme } from "@/lib/theme";
import { MoonIcon, SunIcon } from "./icons";

export function ThemeToggle({ className = "" }: { className?: string }) {
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    setTheme(document.documentElement.classList.contains("light") ? "light" : "dark");
  }, []);

  function toggle() {
    const current: Theme = document.documentElement.classList.contains("light") ? "light" : "dark";
    const next = nextTheme(current);
    document.documentElement.classList.toggle("light", next === "light");
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Storage blocked: the switch still works until the page reloads.
    }
    setTheme(next);
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={theme ? toggleLabel(theme) : "Switch theme"}
      title={theme ? toggleLabel(theme) : "Switch theme"}
      className={`inline-flex size-11 flex-none items-center justify-center rounded-full border border-control text-ink-soft hover:bg-rail hover:text-ink ${className}`}
    >
      {theme === "light" ? <MoonIcon /> : <SunIcon />}
    </button>
  );
}
