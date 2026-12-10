// Theme helpers for the dashboard: what the toggle switches to and says, which theme <html> shows,
// and the tiny inline script that applies the light theme before first paint so there is no flash.

export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "hub-theme";

export function nextTheme(current: Theme): Theme {
  return current === "dark" ? "light" : "dark";
}

export function toggleLabel(current: Theme): string {
  return current === "dark" ? "Switch to light theme" : "Switch to dark theme";
}

/** The theme on screen, read from the <html> element's class. */
export function themeOf(root: { classList: { contains(name: string): boolean } }): Theme {
  return root.classList.contains("light") ? "light" : "dark";
}

// Runs inline in <head>; must stay self-contained (no imports, no calls to the helpers above).
export const themeInitScript = `(function(){try{if(localStorage.getItem("hub-theme")==="light")document.documentElement.classList.add("light")}catch(e){}})()`;
