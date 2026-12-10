// Theme helpers for the prototype: which theme is stored, what the toggle switches to and says,
// and the tiny inline script that applies the light theme before first paint so there is no flash.

export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "hub-theme";

export function readStoredTheme(storage: Pick<Storage, "getItem"> | undefined): Theme {
  try {
    return storage?.getItem(THEME_STORAGE_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function nextTheme(current: Theme): Theme {
  return current === "dark" ? "light" : "dark";
}

export function toggleLabel(current: Theme): string {
  return current === "dark" ? "Switch to light theme" : "Switch to dark theme";
}

// Runs inline in <head>; must stay self-contained (no imports, no calls to the helpers above).
export const themeInitScript = `(function(){try{if(localStorage.getItem("hub-theme")==="light")document.documentElement.classList.add("light")}catch(e){}})()`;
