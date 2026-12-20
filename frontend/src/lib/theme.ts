import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

const KEY = "shaadi-seating.theme";
const listeners = new Set<() => void>();
let chosen: Theme | null | undefined;

function choice(): Theme | null {
  if (chosen === undefined) {
    try {
      const saved = localStorage.getItem(KEY);
      chosen = saved === "light" || saved === "dark" ? saved : null;
    } catch {
      chosen = null;
    }
  }
  return chosen;
}

/** What the visitor chose, or else what their device uses. */
export function currentTheme(): Theme {
  return choice() ?? (window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light");
}

function show() {
  document.documentElement.dataset.theme = currentTheme();
  for (const tell of listeners) tell();
}

/** Called once, before the first page is drawn, so nobody sees a flash of the wrong theme. */
export function startTheme() {
  show();
  window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener("change", show);
}

export function setTheme(theme: Theme) {
  chosen = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // Storage is blocked. The choice lasts until the page closes.
  }
  show();
}

export function useTheme(): Theme {
  return useSyncExternalStore((tell) => {
    listeners.add(tell);
    return () => listeners.delete(tell);
  }, currentTheme);
}
