import { useCallback, useEffect, useState } from "react";

export type ThemeMode = "dark" | "light";

const STORAGE_KEY = "neto-theme";

function readInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "dark";
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored === "light" || stored === "dark") return stored;
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

/**
 * Applies theme cleanly with transition suppression (per better-ui)
 * so switching Dark <-> Light snaps instantly without cross-fading smears.
 */
function applyThemeMode(next: ThemeMode, suppressTransitions: boolean) {
  const root = document.documentElement;
  let styleEl: HTMLStyleElement | null = null;

  if (suppressTransitions) {
    styleEl = document.createElement("style");
    styleEl.textContent = "*, *::before, *::after { transition: none !important; }";
    document.head.appendChild(styleEl);
  }

  if (next === "dark") {
    root.classList.add("dark");
    root.style.colorScheme = "dark";
  } else {
    root.classList.remove("dark");
    root.style.colorScheme = "light";
  }

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", next === "dark" ? "#090A0D" : "#F8FAFC");
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // ignore storage errors in private browsing
  }

  if (styleEl) {
    // Force reflow then remove on next animation frame
    void window.getComputedStyle(root).opacity;
    requestAnimationFrame(() => {
      styleEl?.remove();
    });
  }
}

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeMode>(readInitialTheme);

  useEffect(() => {
    applyThemeMode(theme, false);
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    applyThemeMode(next, true);
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: ThemeMode = prev === "dark" ? "light" : "dark";
      applyThemeMode(next, true);
      return next;
    });
  }, []);

  return { theme, setTheme, toggleTheme };
}
