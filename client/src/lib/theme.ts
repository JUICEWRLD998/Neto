import { useCallback, useEffect, useState } from "react";

export type ThemeMode = "dark" | "light";

const STORAGE_KEY = "neto-theme";

function readInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "dark";
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    // ignore storage errors
  }
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function applyThemeToDom(mode: ThemeMode, suppressTransitions: boolean) {
  const root = document.documentElement;
  let styleEl: HTMLStyleElement | null = null;

  if (suppressTransitions) {
    styleEl = document.createElement("style");
    styleEl.textContent = "*, *::before, *::after { transition: none !important; }";
    document.head.appendChild(styleEl);
  }

  root.dataset.theme = mode;
  if (mode === "dark") {
    root.classList.add("dark");
    root.style.colorScheme = "dark";
  } else {
    root.classList.remove("dark");
    root.style.colorScheme = "light";
  }

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", mode === "dark" ? "#090A0D" : "#F8FAFC");
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // ignore
  }

  if (styleEl) {
    void window.getComputedStyle(root).opacity;
    requestAnimationFrame(() => {
      styleEl?.remove();
    });
  }
}

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeMode>(readInitialTheme);

  useEffect(() => {
    applyThemeToDom(theme, false);
  }, [theme]);

  const setTheme = useCallback((next: ThemeMode) => {
    applyThemeToDom(next, true);
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    const next: ThemeMode = theme === "dark" ? "light" : "dark";
    applyThemeToDom(next, true);
    setThemeState(next);
  }, [theme]);

  return { theme, setTheme, toggleTheme };
}
