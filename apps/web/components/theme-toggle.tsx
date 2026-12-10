// Sun/moon button that switches between the dark (default) and light theme and remembers the choice.
// Every toggle on the page follows the <html> class, so two toggles always agree and icons never flash.
"use client";

import { useSyncExternalStore } from "react";
import { THEME_STORAGE_KEY, nextTheme, themeOf, toggleLabel, type Theme } from "@/lib/theme";
import { MoonIcon, SunIcon } from "./icons";

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

const currentTheme = (): Theme => themeOf(document.documentElement);
const serverTheme = (): Theme | null => null;

export function ThemeToggle({ className = "" }: { className?: string }) {
  const theme = useSyncExternalStore<Theme | null>(subscribe, currentTheme, serverTheme);
  const label = theme ? toggleLabel(theme) : "Switch theme";

  function toggle() {
    const next = nextTheme(currentTheme());
    document.documentElement.classList.toggle("light", next === "light");
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Storage blocked: the switch still works until the page reloads.
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      title={label}
      className={`inline-flex size-11 flex-none items-center justify-center rounded-full border border-control text-ink-soft hover:bg-rail hover:text-ink ${className}`}
    >
      <span className="contents light:hidden">
        <SunIcon />
      </span>
      <span className="hidden light:contents">
        <MoonIcon />
      </span>
    </button>
  );
}
